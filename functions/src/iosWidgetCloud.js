import { resolveLiveReference } from './liveSchedules.js';
import { createHash, timingSafeEqual } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { onRequest } from 'firebase-functions/v2/https';
import { guardAccountRequest, hasValidSessionTime } from './httpUtils.js';

const SESSION_MS = 90 * 86400000;
const hashPattern = /^[a-f0-9]{64}$/;
const validId = value => typeof value === 'string' && /^[^/\x00-\x1f]{1,128}$/u.test(value)
  && value !== '.' && value !== '..' && !/^__.*__$/.test(value);

const deviceLogin = device => device?.lastLogin?.toMillis() || device?.createdAt?.toMillis();
export const activeWidgetDevice = (device, session) => device?.status === 'active'
  && ['ios', 'ipados'].includes(device.platform?.toLowerCase())
  && !!deviceLogin(device) && deviceLogin(device) === session?.login
  && session.expiresAt?.toMillis() > Date.now();

export function sessionRefs(db, uid, deviceId) {
  return [
    db.doc('users/' + uid + '/_internalWidgetSessions/' + deviceId),
    db.doc('users/' + uid + '/devices/' + deviceId),
    db.doc('deleted_accounts/' + uid),
    db.doc('account_security/' + uid),
  ];
}

async function register(db, token, body, res) {
  if (typeof body.keyHash !== 'string' || !hashPattern.test(body.keyHash)) {
    return res.status(400).json({ error: 'invalid_key' });
  }
  let identity;
  try {
    identity = await getAuth().verifyIdToken(token, true);
  } catch {
    return res.status(401).json({ error: 'unauthenticated' });
  }
  if (!identity.email_verified || !validId(identity.uid)) return res.status(403).json({ error: 'forbidden' });
  const refs = sessionRefs(db, identity.uid, body.deviceId);
  const accepted = await db.runTransaction(async tx => {
    const [stored, device, deleted, security] = await tx.getAll(...refs);
    const session = {
      keyHash: body.keyHash,
      login: deviceLogin(device.data()),
      authTime: Math.min(identity.auth_time, identity.restoreAuthTime ?? identity.auth_time),
      expiresAt: Timestamp.fromMillis(Date.now() + SESSION_MS),
    };
    if (deleted.exists || !hasValidSessionTime(identity, security.data()?.minAuthTime)
      || !activeWidgetDevice(device.data(), session)) return false;
    const previous = stored.data();
    const renew = previous?.keyHash === body.keyHash && previous.login === session.login;
    tx.set(refs[0], session, { merge: renew });
    return true;
  });
  return accepted ? res.json({ registered: true }) : res.status(403).json({ error: 'device_unavailable' });
}

function validSubscription(subscription) {
  return subscription && typeof subscription.token === 'string'
    && /^[a-f0-9]{32,512}$/.test(subscription.token) && subscription.token.length % 2 === 0
    && typeof subscription.sandbox === 'boolean'
    && Array.isArray(subscription.scheduleIds) && subscription.scheduleIds.length <= 64
    && subscription.scheduleIds.every(validId);
}

export async function handleWidgetRequest(req, res) {
  const body = req.body;
  const token = req.get('Authorization')?.match(/^Bearer (\S+)$/)?.[1];
  if (!token) return res.status(401).json({ error: 'unauthenticated' });
  if (typeof body.deviceId !== 'string' || !/^[a-zA-Z0-9_-]{16,96}$/.test(body.deviceId)) {
    return res.status(400).json({ error: 'invalid_device' });
  }
  const db = getFirestore();
  if (body.action === 'register') return register(db, token, body, res);

  const read = body.action === 'read';
  const live = body.action === 'live';
  const updatePush = body.subscription !== undefined;
  if (!validId(body.uid) || (!read && !live && body.action !== 'subscribe')
    || (read && (!validId(body.scheduleId) || !Number.isSafeInteger(body.version) || body.version < 1))
    || (!read && !live && !updatePush) || (live && updatePush) || (updatePush && !validSubscription(body.subscription))) {
    return res.status(400).json({ error: 'invalid_request' });
  }
  if (!/^[A-Za-z0-9+/]{43}=$/.test(token)) return res.status(401).json({ error: 'invalid_key' });
  const refs = sessionRefs(db, body.uid, body.deviceId);
  const [stored, device, deleted, security] = await db.getAll(...refs);
  const session = stored.data();
  const digest = createHash('sha256').update(token).digest();
  if (!session || !hashPattern.test(session.keyHash) || !timingSafeEqual(digest, Buffer.from(session.keyHash, 'hex'))) {
    return res.status(401).json({ error: 'invalid_key' });
  }
  if (deleted.exists || !activeWidgetDevice(device.data(), session)
    || session.authTime < (security.data()?.minAuthTime || 0)) {
    return res.status(403).json({ error: 'revoked' });
  }
  const user = await getAuth().getUser(body.uid).catch(error => {
    if (error.code === 'auth/user-not-found') return null;
    throw error;
  });
  if (!user?.emailVerified || user.disabled || session.authTime * 1000 < Date.parse(user.tokensValidAfterTime)) {
    return res.status(403).json({ error: 'revoked' });
  }

  if (live) {
    const { validLiveRegistration, enqueueLiveCheck } = await import('./liveClassPush.js');
    if (!validLiveRegistration(body.live)) return res.status(400).json({ error: 'invalid_activity' });
    await db.runTransaction(async tx => {
      const [latest] = await tx.getAll(refs[0]);
      if (latest.data()?.keyHash !== session.keyHash || latest.data()?.login !== session.login) {
        throw new Error('Device login changed');
      }
      tx.update(refs[0], { live: body.live });
    });
    if (body.live.enabled) await enqueueLiveCheck(body.uid, body.deviceId);
    return res.json({ subscribed: body.live.enabled });
  }

  if (updatePush) {
    const { token: pushToken, sandbox, scheduleIds } = body.subscription;
    const ids = [...new Set(scheduleIds)].sort();
    if (pushToken !== session.pushToken
        || JSON.stringify(ids) !== JSON.stringify(session.scheduleIds)) {
      // A delayed request cannot attach an old push token to a new login.
      const preferSandbox = pushToken === session.pushToken ? session.sandbox : sandbox;
      await refs[0].update({ pushToken, sandbox: preferSandbox, scheduleIds: ids }, { lastUpdateTime: stored.updateTime })
        .catch(error => { if (error.code !== 9 && error.code !== 5) throw error; });
    }
  }
  if (!read) return res.json({ subscribed: true });

  const snapshot = await db.doc('users/' + body.uid + '/schedules/' + body.scheduleId).get();
  const raw = snapshot.data();
  const schedule = raw?.liveCode ? await resolveLiveReference(db, body.uid, { ...raw, id: body.scheduleId }) : raw;
  if (!schedule || schedule.isDeleted) {
    return res.json({ deleted: true, version: Math.max(body.version, Number(schedule?.version) || 0) });
  }
  if (schedule._c || schedule._p || !Number.isSafeInteger(schedule.version)) {
    return res.status(409).json({ error: 'unsupported_schedule' });
  }
  if (schedule.version <= body.version) return res.json({ version: schedule.version });
  // The predeploy step bundles the same display-only projection used by the iOS app.
  const { buildWidgetCycle } = await import('../lib/widgetCycle.mjs');
  const cycle = buildWidgetCycle({ ...schedule, id: body.scheduleId }, body.lang === 'uk' ? 'uk' : 'en');
  return res.json({ version: schedule.version, cycle });
}

export const iosWidgetCloud = onRequest({
  region: 'europe-west1', memory: '256MiB', timeoutSeconds: 15, maxInstances: 10,
}, guardAccountRequest(async (req, res) => {
  try {
    return await handleWidgetRequest(req, res);
  } catch (error) {
    console.error('Widget cloud request failed', error.code || error.name);
    return res.status(503).json({ error: 'unavailable' });
  }
}));
