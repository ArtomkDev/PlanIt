import { resolveLiveReference } from './liveSchedules.js';
import { createHash } from 'node:crypto';
import { getFirestore } from 'firebase-admin/firestore';
import { getFunctions } from 'firebase-admin/functions';
import { activeWidgetDevice, sessionRefs } from './iosWidgetCloud.js';
import { sendClassPush } from './iosWidgetPush.js';

const notificationSound = 'planit.wav';
const activityLifetime = 8 * 60 * 60 * 1000;
const hash = value => createHash('sha256').update(value).digest('hex');
const validHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const validToken = value => typeof value === 'string' && /^(?:[a-f0-9]{2}){16,512}$/.test(value);
const validCard = card => card === undefined || (!!card && validHash(card.id)
  && (card.activityId === undefined || validHash(card.activityId))
  && Number.isSafeInteger(card.start) && Number.isSafeInteger(card.end)
  && (card.startedAt === undefined || (Number.isSafeInteger(card.startedAt) && card.startedAt > 0 && card.startedAt < card.end))
  && card.start > 0 && card.start < card.end && (card.token === undefined || validToken(card.token))
  && Object.keys(card).every(key => ['id', 'activityId', 'startedAt', 'start', 'end', 'token'].includes(key)));

export function validLiveRegistration(live) {
  if (live?.enabled === false) return Object.keys(live).length === 1;
  if (live?.reminders !== undefined && (!Array.isArray(live.reminders) || live.reminders.length > 64
    || !live.reminders.every(validHash))) return false;
  if (live?.enabled !== true || (live.startToken === undefined ? !live.reminders : !validToken(live.startToken))
    || !validCard(live.current) || !validCard(live.pending)
    || typeof live.sandbox !== 'boolean' || typeof live.inputToken !== 'boolean'
    || typeof live.is24Hour !== 'boolean' || !['uk', 'en'].includes(live.lang)
    || typeof live.zone !== 'string' || live.zone.length > 64
    || typeof live.scheduleId !== 'string' || !/^[^/]{1,128}$/.test(live.scheduleId)
    || !Object.keys(live).every(k => ['enabled', 'startToken', 'current', 'pending', 'sandbox', 'inputToken',
      'is24Hour', 'zone', 'lang', 'scheduleId', 'reminders'].includes(k))) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: live.zone });
    return true;
  } catch {
    return false;
  }
}

export async function enqueueLiveCheck(userId, deviceId, wake = null) {
  const queue = getFunctions().taskQueue('locations/europe-west1/functions/dispatchScheduleSync');
  // Never put tokens or lesson details in Cloud Tasks. Resolve them at delivery time.
  await queue.enqueue({ userId, deviceId, wake }, wake ? { scheduleTime: new Date(wake) } : {});
}

function payload(event, state, now, { scope, inputToken, alert } = {}) {
  const timestamp = Math.floor(now / 1000);
  const aps = { timestamp, event, 'content-state': state };
  if (event === 'end') {
    aps['dismissal-date'] = timestamp - 1;
  } else {
    aps['stale-date'] = Math.floor(state.lesson.end / 1000);
  }
  if (event === 'start') {
    aps['attributes-type'] = 'ClassActivityAttributes';
    aps.attributes = { scope, startedAt: now };
    if (inputToken) aps['input-push-token'] = 1;
  }
  if (event === 'start' || alert) {
    aps.alert = { title: state.lesson.subject, body: state.lesson.detail };
    // A break replaces the class that just ended. Only a class start plays the chime.
    if (state.lesson.kind !== 'break') aps.alert.sound = notificationSound;
  }
  if (Buffer.byteLength(JSON.stringify({ aps })) > 4096) {
    const { gradient, ...lesson } = state.lesson;
    aps['content-state'] = { ...state, lesson };
    if (aps.alert) delete aps.alert.body;
  }
  if (Buffer.byteLength(JSON.stringify({ aps })) > 4096) throw new Error('Live Activity exceeds the APNs limit');
  return aps;
}

const matches = (a, b) => !!a && !!b && a.id === b.id && a.start === b.start;

export function classDelivery(live, previous, current, now, scope) {
  const lesson = current?.lesson;
  const desired = lesson && { id: hash(lesson.url), start: lesson.start, end: lesson.end, digest: hash(JSON.stringify(current)) };
  const prior = previous?.card;
  const delivered = matches(prior, desired);
  const ended = [];
  const available = [];
  for (const card of [live.current, live.pending]) {
    if (!card || card.start > now) continue;
    const key = card.token && hash(card.token);
    if (key && previous?.ended?.includes(key)) ended.push(key);
    else available.push(card);
  }
  const local = available.find(card => matches(card, desired));
  // Content and token changes arrive separately. The same activity may still report an earlier interval.
  const sameActivity = card => {
    if (card.activityId && prior?.activityId) return card.activityId === prior.activityId;
    return matches(prior, card) || matches(prior?.continued, card)
      || (card.token && prior?.tokenHash === hash(card.token));
  };
  const startedAt = card => card.startedAt
    ?? (sameActivity(card) ? prior.startedAt ?? prior.continued?.start ?? prior.start : card.start);
  const continuing = !local && lesson && available.find(card => {
    if (!card.token) return false;
    if (delivered) return sameActivity(card);
    const adjacent = card.end === lesson.start || (prior?.end === lesson.start && sameActivity(card));
    return adjacent && lesson.end - startedAt(card) <= activityLifetime;
  });
  const target = local || continuing;
  const actions = [];
  // A delayed token can arrive after the class was removed or rescheduled.
  for (const card of available) {
    if (!card.token || card.token === target?.token || matches(card, desired)) continue;
    if (card.activityId && card.activityId === target?.activityId) continue;
    ended.push(hash(card.token));
    const final = { lesson: { start: card.start, end: card.end, subject: '', detail: '', color: '#333333', url: 'planit://' },
      timeLeft: '', ended: '' };
    actions.push({ token: card.token, aps: payload('end', final, now) });
  }
  if (!desired) return { actions, receipt: { ended } };
  if (target) desired.startedAt = startedAt(target);
  else if (delivered && prior.startedAt) desired.startedAt = prior.startedAt;
  const activityId = target?.activityId || (delivered && prior.activityId);
  if (activityId) desired.activityId = activityId;
  else if (target?.token) desired.tokenHash = hash(target.token);
  else if (delivered && prior.tokenHash) desired.tokenHash = prior.tokenHash;
  if (continuing) desired.continued = { id: continuing.id, start: continuing.start };
  else if (delivered && prior.continued) desired.continued = prior.continued;
  const start = () => ({ token: live.startToken, aps: payload('start', current, now, { scope, inputToken: live.inputToken }) });
  if (!target && !delivered) {
    if (!live.startToken) return { actions, receipt: { ended } };
    desired.startedAt = now;
    actions.push(start());
  } else if (target?.token && prior?.digest !== desired.digest) {
    const transition = !!continuing && !delivered;
    const alert = transition && lesson.kind !== 'break';
    const action = { token: target.token, transition, aps: payload('update', current, now, { alert }) };
    if (transition && live.startToken) action.fallback = start();
    actions.push(action);
  }
  // If an edit beats token registration, retry the update when the token arrives.
  if (!target?.token && (delivered || target)) desired.digest = delivered ? prior.digest : null;
  return { actions, receipt: { card: desired, ended } };
}

export async function sendClassActions({ actions, receipt }, sandbox, send = sendClassPush) {
  for (const { token, aps, transition, fallback } of actions) {
    if (await send(token, sandbox, aps)) continue;
    // Only a permanent rejection allows a replacement. Transient failures retry the same update.
    if (aps.event === 'update') {
      receipt.ended.push(hash(token));
      if (!transition) {
        // Retry an edit on a rotated token without requesting another activity.
        receipt.card.digest = null;
      } else if (fallback && await send(fallback.token, sandbox, fallback.aps)) {
        const { id, start, end, digest } = receipt.card;
        receipt.card = { id, start, end, digest, startedAt: fallback.aps.attributes.startedAt };
        continue;
      } else {
        delete receipt.card;
      }
    } else if (aps.event === 'start') {
      delete receipt.card;
    }
    console.warn('ActivityKit token unavailable', aps.event);
  }
}

async function readPlan(db, uid, sub, live, now) {
  if (!sub?.live) return {};
  const { liveScheduleIds, liveClassPlan, missingReminderCandidates } = await import('../lib/liveClassPlan.mjs');
  const user = db.doc('users/' + uid);
  const settings = (await user.collection('global').doc('settings').get()).data();
  const prefs = settings?.notificationPreferences;
  const ids = liveScheduleIds(sub.scheduleId, prefs);
  if (ids?.size === 0) return {};
  const schedules = user.collection('schedules');
  const docs = ids ? await db.getAll(...[...ids].map(id => schedules.doc(id))) : (await schedules.get()).docs;
  const sources = (await Promise.all(docs.filter(doc => doc.exists)
    .map(doc => resolveLiveReference(db, uid, { ...doc.data(), id: doc.id }))))
    .filter(item => item && !item.isDeleted && !item._c && !item._p);
  const plan = liveClassPlan(sources, prefs, live, now);
  plan.reminders = missingReminderCandidates(sources, settings, sub, live, now);
  if (!plan.wake && sources.length) plan.wake = now + 7 * 86400000;
  return plan;
}

export function reminderDelivery(plan, device, session, now, userId) {
  const to = device.expoPushToken;
  const actions = [];
  let next = plan.wake || null;
  const sent = (session.liveReceipt?.reminders || []).filter(item => item.at >= now - 30000);
  if (userId && device.pushPermissionStatus === 'granted' && /^(Expo|Exponent)PushToken\[[\w-]+\]$/.test(to)) {
    const known = new Set([...(session.live.reminders || []), ...sent.map(item => item.id)]);
    for (const reminder of plan.reminders || []) {
      const id = hash(reminder.identifier);
      if (known.has(id)) continue;
      known.add(id);
      const at = reminder.fireAt;
      if (at > now) {
        next = Math.min(next ?? Infinity, at);
      } else if (at >= now - 30000 && reminder.start > now) {
        actions.push({ id, at, message: {
          to, priority: 'high', sound: notificationSound, ttl: Math.min(30, Math.ceil((reminder.start - now) / 1000)),
          title: reminder.title.slice(0, 180), body: reminder.body.slice(0, 240),
          data: { type: 'lesson_reminder', userId, url: reminder.url },
        } });
      }
    }
  }
  return { actions, sent, next };
}

export async function checkLiveClass({ userId, deviceId, wake }, sendSchedulePush) {
  if (typeof userId !== 'string' || !/^[^/]{1,128}$/.test(userId)
    || typeof deviceId !== 'string' || !/^[a-zA-Z0-9_-]{16,96}$/.test(deviceId)) throw new Error('Invalid device');
  const db = getFirestore();
  const refs = sessionRefs(db, userId, deviceId);
  const [stored, device, deleted, security] = await db.getAll(...refs);
  const session = stored.data();
  const live = session?.live;
  const sub = device.data()?.scheduleSync;
  if (!live?.enabled || deleted.exists || !activeWidgetDevice(device.data(), session)
    || device.data().pushTokenError === 'TokenReassigned'
    || session.authTime < (security.data()?.minAuthTime || 0) || (wake && wake !== session.liveWake)) return;

  // The subscription and ActivityKit registration arrive separately when switching schedules.
  if (sub?.scheduleId !== live.scheduleId) return;
  const now = Date.now();
  const plan = await readPlan(db, userId, sub, live, now);
  const scope = hash(db.projectId + '/' + userId);
  const { actions, receipt } = classDelivery(live, session.liveReceipt, plan.current, now, scope);
  const reminders = reminderDelivery(plan, device.data(), session, now, userId);
  const { next } = reminders;
  // Reserve this transition before sending. A concurrent schedule edit or token rotation
  // invalidates this snapshot, so a retry recomputes the plan rather than duplicating it.
  if (session.liveLease > now) throw new Error('Live Activity in progress');
  const lease = now + 45000;
  const reservation = await stored.ref.update({ liveLease: lease }, { lastUpdateTime: stored.updateTime });
  const finish = patch => db.runTransaction(async tx => {
    const latest = (await tx.get(stored.ref)).data();
    if (latest?.liveLease === lease && latest.keyHash === session.keyHash) {
      tx.update(stored.ref, { ...patch, liveLease: 0 });
    }
  });
  try {
    if (next && (session.liveWake !== next || wake === next)) await enqueueLiveCheck(userId, deviceId, next);
    if (reminders.actions.length || actions.length) {
      const [latest, registration] = await db.getAll(device.ref, stored.ref);
      if (!latest.updateTime?.isEqual(device.updateTime)
        || !registration.updateTime?.isEqual(reservation.writeTime)) throw new Error('Schedule subscription changed');
    }
    for (const { message, id, at } of reminders.actions) {
      await sendSchedulePush(device, message);
      reminders.sent.push({ id, at });
    }
    await sendClassActions({ actions, receipt }, live.sandbox);
    receipt.reminders = reminders.sent;
    await finish({ liveReceipt: receipt, liveWake: next });
  } catch (error) {
    await finish({ liveReceipt: { ...session.liveReceipt, reminders: reminders.sent } });
    throw error;
  }
}
