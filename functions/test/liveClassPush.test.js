import { strict as assert } from 'node:assert';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { classDelivery, reminderDelivery, sendClassActions, validLiveRegistration } from '../src/liveClassPush.js';

const now = 1800000000000;
const lesson = { start: now - 60000, end: now + 3600000, url: 'planit://lesson', subject: 'Бази даних',
  icon: 'music', color: '#223344', detail: '10:00–11:20', gradient: { angle: 20, radial: false, stops: [] } };
const card = { id: createHash('sha256').update(lesson.url).digest('hex'), start: lesson.start, end: lesson.end };
const live = { startToken: 'start', inputToken: true };
const state = { lesson, timeLeft: 'До кінця', ended: 'Заняття завершилося' };

test('a missing subscription or a newer registration prevents a stale worker from ending the activity', async () => {
  const sent = [];
  const session = { keyHash: 'key', authTime: 1, live: { enabled: true, scheduleId: 'school',
    current: { ...card, token: 'active' } } };
  const device = {};
  let registrationVersion = 0;
  const stored = {
    data: () => session,
    ref: { update: patch => {
      Object.assign(session, patch);
      return { writeTime: 1 };
    } },
  };
  const installation = { ref: {}, data: () => device, updateTime: { isEqual: () => true } };
  const db = {
    projectId: 'test',
    getAll: first => first === installation.ref
      ? [installation, { updateTime: { isEqual: version => version === registrationVersion } }]
      : [stored, installation, { exists: false }, { data: () => ({}) }],
    runTransaction: run => run({ get: () => stored, update: (_, patch) => Object.assign(session, patch) }),
  };
  const source = readFileSync(new URL('../src/liveClassPush.js', import.meta.url), 'utf8');
  const check = vm.runInNewContext(source.replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '') + '\ncheckLiveClass', {
    Buffer, createHash, Date: { now: () => now }, getFirestore: () => db, sessionRefs: () => [stored.ref, installation.ref],
    activeWidgetDevice: () => true, sendClassPush: async (token, _, aps) => sent.push([token, aps.event]),
  });
  const run = () => check({ userId: 'student', deviceId: 'installation123456' });
  await run();
  assert.equal(session.liveLease, undefined);
  device.scheduleSync = { scheduleId: 'school', live: false };
  await assert.rejects(run(), /subscription changed/);
  assert.equal(session.liveLease, 0);
  assert.deepEqual(sent, []);
  registrationVersion = 1;
  await run();
  assert.deepEqual(sent, [['active', 'end']]);
});

test('start, rotate token, edit and end keep a single Live Activity and match Swift ContentState', () => {
  const first = classDelivery(live, null, state, now, 'scope');
  assert.equal(first.actions.length, 1);
  const { aps, token } = first.actions[0];
  assert.equal(token, 'start');
  assert.equal(aps.event, 'start');
  assert.equal(aps['attributes-type'], 'ClassActivityAttributes');
  assert.equal(aps['input-push-token'], 1);
  assert.equal(aps.attributes.scope, 'scope');
  assert.equal(aps.attributes.startedAt, now);
  assert.deepEqual(aps['content-state'], state);
  assert.equal(aps['stale-date'], lesson.end / 1000);
  assert.equal(aps.alert.title, lesson.subject);
  assert.equal(aps.alert.sound, 'planit.wav');
  assert.equal(classDelivery(live, first.receipt, state, now).actions.length, 0);
  const edited = { ...state, lesson: { ...lesson, subject: 'Змінено', end: lesson.end + 60000 } };
  const waiting = classDelivery(live, first.receipt, edited, now);
  assert.equal(waiting.actions.length, 0);
  const registered = { ...live, current: { ...card, token: 'rotated' } };
  const update = classDelivery(registered, waiting.receipt, edited, now);
  assert.equal(update.actions[0].token, 'rotated');
  assert.equal(update.actions[0].aps.event, 'update');
  assert.equal(update.actions[0].aps['content-state'].lesson.subject, 'Змінено');
  assert.equal(update.actions[0].aps.alert, undefined);
  const end = classDelivery(registered, update.receipt, null, now);
  assert.equal(end.actions[0].aps.event, 'end');
  assert.equal(end.actions[0].aps.alert, undefined);
  assert.ok(end.actions[0].aps['dismissal-date'] < now / 1000);
  assert.equal(classDelivery(registered, end.receipt, null, now).actions.length, 0);
});

test('an active or scheduled local card suppresses remote start, a reschedule ends the old one first', () => {
  for (const slot of ['current', 'pending']) {
    const local = { ...live, [slot]: card };
    assert.equal(classDelivery(local, null, state, now).actions.length, 0);
  }
  const shifted = { ...state, lesson: { ...lesson, start: now } };
  const result = classDelivery({ ...live, current: { ...card, token: 'old' } }, null, shifted, now);
  assert.deepEqual(result.actions.map(a => a.aps.event), ['end', 'start']);
});

test('a break starts silently and becomes the next class with a single chime on the same activity', () => {
  const pause = { ...state, lesson: { ...lesson, kind: 'break', url: 'planit://break' }, timeLeft: 'Через' };
  const { actions, receipt } = classDelivery(live, null, pause, now, 'scope');
  assert.equal(actions[0].aps.event, 'start');
  assert.equal(actions[0].aps.alert.title, lesson.subject);
  assert.equal(actions[0].aps.alert.sound, undefined);
  assert.equal(actions[0].aps['content-state'].lesson.kind, 'break');
  const breakCard = { id: receipt.card.id, start: lesson.start, end: lesson.end, token: 'break' };
  const started = { ...state, lesson: { ...lesson, start: lesson.end, end: lesson.end + 3600000 } };
  const handoff = classDelivery({ ...live, current: breakCard }, receipt, started, lesson.end, 'scope');
  assert.deepEqual(handoff.actions.map(a => [a.token, a.aps.event]), [['break', 'update']]);
  assert.equal(handoff.actions[0].aps.alert.sound, 'planit.wav');
  assert.equal(handoff.actions[0].aps['stale-date'], started.lesson.end / 1000);
  assert.deepEqual(handoff.actions[0].aps['content-state'], started);
  const retry = classDelivery({ ...live, current: breakCard }, handoff.receipt, started, lesson.end + 1000);
  assert.deepEqual(retry.actions, []);
  const edit = classDelivery({ ...live, current: breakCard }, retry.receipt,
    { ...started, lesson: { ...started.lesson, subject: 'Нова назва' } }, lesson.end + 2000);
  assert.equal(edit.actions[0].aps.event, 'update');
  assert.equal(edit.actions[0].aps.alert, undefined);
});

test('a scheduled iOS class keeps its own token and start alert when the break ends', () => {
  const pause = { ...state, lesson: { ...lesson, kind: 'break', url: 'planit://break',
    start: lesson.start - 600000, end: lesson.start } };
  const phone = { ...live,
    current: { id: createHash('sha256').update(pause.lesson.url).digest('hex'), activityId: 'aa'.repeat(32),
      start: pause.lesson.start, end: pause.lesson.end, token: 'break' },
    pending: { ...card, activityId: 'bb'.repeat(32), token: 'scheduled' },
  };
  const before = classDelivery(phone, null, pause, lesson.start - 1000);
  const handoff = classDelivery(phone, before.receipt, state, lesson.start);
  assert.deepEqual(handoff.actions.map(a => [a.token, a.aps.event, a.aps.alert]), [
    ['break', 'end', undefined], ['scheduled', 'update', undefined],
  ]);
  assert.equal(handoff.receipt.card.activityId, phone.pending.activityId);
  const current = { ...live, current: phone.pending };
  const confirmed = classDelivery(current, handoff.receipt, state, now);
  assert.deepEqual(confirmed.actions, []);
  const finished = classDelivery(current, confirmed.receipt, null, lesson.end);
  assert.deepEqual(finished.actions.map(a => [a.token, a.aps.event]), [['scheduled', 'end']]);
});

test('delayed snapshots cannot end a token already showing a break or the next class', () => {
  const pause = { ...state, lesson: { ...lesson, kind: 'break', url: 'planit://break',
    start: lesson.end, end: lesson.end + 600000 } };
  const next = { ...state, lesson: { ...lesson, url: 'planit://next',
    start: pause.lesson.end, end: pause.lesson.end + 3600000 } };
  const phone = { ...live, current: { ...card, token: 'one' } };
  const before = classDelivery(phone, null, state, now);
  const changed = classDelivery(phone, before.receipt, pause, lesson.end);
  const registered = { ...live, current: { id: changed.receipt.card.id, start: pause.lesson.start,
    end: pause.lesson.end, token: 'one' } };
  const acknowledged = classDelivery(registered, changed.receipt, pause, lesson.end + 1000);
  for (const initial of [changed, acknowledged, classDelivery(registered, before.receipt, pause, lesson.end)]) {
    let receipt = initial.receipt;
    for (const snapshot of [live, phone, registered, phone]) {
      const retry = classDelivery(snapshot, receipt, pause, lesson.end + 2000);
      assert.deepEqual(retry.actions, []);
      receipt = retry.receipt;
    }
    const started = classDelivery(phone, receipt, next, next.lesson.start);
    assert.deepEqual(started.actions.map(a => [a.token, a.aps.event]), [['one', 'update']]);
    assert.equal(started.actions[0].aps.alert.sound, 'planit.wav');
    for (const snapshot of [registered, phone]) {
      assert.deepEqual(classDelivery(snapshot, started.receipt, next, next.lesson.start + 1000).actions, []);
    }
    const ended = classDelivery(phone, started.receipt, null, next.lesson.end);
    assert.deepEqual(ended.actions.map(a => [a.token, a.aps.event]), [['one', 'end']]);
  }
});

test('consecutive classes reuse a card until the next interval would exceed the ActivityKit lifetime', () => {
  const phone = { ...live, current: { ...card, token: 'one' } };
  const first = classDelivery(phone, null, state, now);
  const second = { ...state, lesson: { ...lesson, url: 'planit://second', start: lesson.end,
    end: lesson.start + 8 * 3600000 } };
  const updated = classDelivery(phone, first.receipt, second, lesson.end);
  assert.deepEqual(updated.actions.map(a => [a.token, a.aps.event]), [['one', 'update']]);
  const third = { ...state, lesson: { ...lesson, url: 'planit://third', start: second.lesson.end,
    end: second.lesson.end + 600000 } };
  const replaced = classDelivery(phone, updated.receipt, third, third.lesson.start);
  assert.deepEqual(replaced.actions.map(a => [a.token, a.aps.event]), [['one', 'end'], ['start', 'start']]);
});

test('opening the app near the end of a long gap starts the eight-hour clock at actual presentation', () => {
  const activity = { ...card, start: now - 10 * 3600000, end: now, startedAt: now - 60000, token: 'late' };
  const next = { ...state, lesson: { ...lesson, start: now, url: 'planit://evening' } };
  const result = classDelivery({ ...live, current: activity }, null, next, now);
  assert.deepEqual(result.actions.map(a => [a.token, a.aps.event]), [['late', 'update']]);
  assert.equal(result.receipt.card.startedAt, activity.startedAt);
});

test('rotating an update token does not turn a delayed interval into a different activity', () => {
  const activityId = 'ca'.repeat(32);
  const pause = { ...state, lesson: { ...lesson, kind: 'break', url: 'planit://break',
    start: lesson.end, end: lesson.end + 600000 } };
  const original = { ...live, current: { ...card, activityId, token: 'one' } };
  const before = classDelivery(original, null, state, now);
  const updated = { ...live, current: { activityId, id: createHash('sha256').update(pause.lesson.url).digest('hex'),
    start: pause.lesson.start, end: pause.lesson.end, token: 'two' } };
  const native = classDelivery(updated, before.receipt, pause, lesson.end);
  const late = { ...live, current: { ...card, activityId, token: 'three' } };
  assert.deepEqual(classDelivery(late, native.receipt, pause, lesson.end + 2000).actions, []);
  const other = { ...live, current: { ...late.current, activityId: 'ab'.repeat(32) } };
  assert.deepEqual(classDelivery(other, native.receipt, pause, lesson.end + 2000).actions.map(a => a.aps.event), ['end']);
});

test('a break updates the existing class without dismissing it, including delayed phone registration', () => {
  const pause = { ...state, lesson: { ...lesson, kind: 'break', url: 'planit://break',
    start: lesson.end, end: lesson.end + 600000 }, timeLeft: 'Через' };
  const next = { ...state, lesson: { ...lesson, url: 'planit://next',
    start: pause.lesson.end, end: pause.lesson.end + 3600000 } };
  const token = 'current-class';
  const phone = { ...live, current: { ...card, token }, pending: {
    id: createHash('sha256').update(next.lesson.url).digest('hex'), start: next.lesson.start, end: next.lesson.end,
  } };
  const before = classDelivery(phone, null, state, now);
  const change = classDelivery(phone, before.receipt, pause, lesson.end, 'scope');
  assert.deepEqual(change.actions.map(a => [a.token, a.aps.event]), [[token, 'update']]);
  assert.equal(change.actions[0].aps.alert, undefined);
  assert.equal(change.actions[0].aps['stale-date'], next.lesson.start / 1000);
  assert.deepEqual(change.actions[0].aps['content-state'], pause);
  assert.equal(change.actions[0].fallback.token, live.startToken);
  assert.equal(change.actions[0].fallback.aps.event, 'start');
  assert.equal(change.actions[0].fallback.aps.alert.sound, undefined);
  const repeated = classDelivery(phone, change.receipt, pause, lesson.end + 3000);
  assert.deepEqual(repeated.actions, []);
  const waiting = classDelivery({ ...phone, current: card }, repeated.receipt, pause, lesson.end + 3500);
  assert.deepEqual(waiting.actions, []);
  const rotated = { ...phone, current: { ...card, token: 'rotated' } };
  assert.deepEqual(classDelivery(rotated, waiting.receipt, pause, lesson.end + 4000).actions, []);
  const registered = { ...phone, current: { id: change.receipt.card.id, start: pause.lesson.start,
    end: pause.lesson.end, token } };
  assert.deepEqual(classDelivery(registered, repeated.receipt, pause, lesson.end + 5000).actions, []);
  for (const registration of [phone, registered]) {
    const started = classDelivery(registration, repeated.receipt, next, next.lesson.start);
    assert.deepEqual(started.actions.map(a => [a.token, a.aps.event]), [[token, 'end']]);
  }
  const withoutStartToken = classDelivery({ current: phone.current }, before.receipt, pause, lesson.end);
  assert.deepEqual(withoutStartToken.actions.map(a => a.aps.event), ['update']);
  assert.equal(withoutStartToken.actions[0].fallback, undefined);
});

test('only an invalid update token triggers a silent replacement for the break', async () => {
  const pause = { ...state, lesson: { ...lesson, kind: 'break', url: 'planit://break',
    start: lesson.end, end: lesson.end + 600000 } };
  const phone = { ...live, current: { ...card, token: 'class' } };
  const change = classDelivery(phone, null, pause, lesson.end, 'scope');
  const sent = [];
  const deliver = result => sendClassActions(change, true, async (token, sandbox, aps) => {
    sent.push([token, sandbox, aps.event]);
    if (result instanceof Error) throw result;
    return result || token === live.startToken;
  });
  await assert.rejects(deliver(new Error('timeout')), /timeout/);
  assert.deepEqual(sent.splice(0), [['class', true, 'update']]);
  await deliver(true);
  assert.deepEqual(sent.splice(0), [['class', true, 'update']]);
  await deliver(false);
  assert.deepEqual(sent, [['class', true, 'update'], ['start', true, 'start']]);
  assert.equal(change.receipt.card.continued, undefined);
  assert.deepEqual(classDelivery(phone, change.receipt, pause, lesson.end + 3000).actions, []);
});

test('a rejected transition can recover when the start token arrives later', async () => {
  const pause = { ...state, lesson: { ...lesson, kind: 'break', url: 'planit://break',
    start: lesson.end, end: lesson.end + 600000 } };
  const phone = { current: { ...card, token: 'expired' } };
  const change = classDelivery(phone, null, pause, lesson.end);
  await sendClassActions(change, false, async () => false);
  const waiting = classDelivery(phone, change.receipt, pause, lesson.end + 1000);
  assert.deepEqual(waiting.actions, []);
  const retry = classDelivery({ ...phone, ...live }, waiting.receipt, pause, lesson.end + 2000);
  assert.deepEqual(retry.actions.map(a => [a.token, a.aps.event]), [['start', 'start']]);
  assert.equal(retry.actions[0].aps.alert.sound, undefined);
  assert.deepEqual(classDelivery({ ...phone, ...live }, retry.receipt, pause, lesson.end + 3000).actions, []);
});

test('a late class token cannot overwrite a separately started break', () => {
  const pause = { ...state, lesson: { ...lesson, kind: 'break', url: 'planit://break',
    start: lesson.end, end: lesson.end + 600000 } };
  const started = classDelivery(live, null, pause, lesson.end, 'scope');
  const phone = { ...live, current: { ...card, token: 'old' } };
  const late = classDelivery(phone, started.receipt, pause, lesson.end + 2000);
  assert.deepEqual(late.actions.map(a => [a.token, a.aps.event]), [['old', 'end']]);
  assert.deepEqual(classDelivery(phone, late.receipt, pause, lesson.end + 3000).actions, []);
});

test('a rejected edit waits for a rotated token without starting the same activity again', async () => {
  const phone = { ...live, current: { ...card, token: 'first', activityId: 'ab'.repeat(32) } };
  const pause = { ...state, lesson: { ...lesson, kind: 'break', url: 'planit://break',
    start: lesson.end, end: lesson.end + 600000 } };
  const transition = classDelivery(phone, null, pause, lesson.end);
  const edit = { ...pause, lesson: { ...pause.lesson, color: '#241D42' } };
  const changed = classDelivery(phone, transition.receipt, edit, lesson.end + 1000);
  const sent = [];
  await sendClassActions(changed, false, async (token, _, aps) => {
    sent.push([token, aps.event]);
    return false;
  });
  assert.deepEqual(sent, [['first', 'update']]);
  const waiting = classDelivery(phone, changed.receipt, edit, lesson.end + 2000);
  assert.deepEqual(waiting.actions, []);
  const rotated = { ...phone, current: { ...phone.current, token: 'second' } };
  const retry = classDelivery(rotated, waiting.receipt, edit, lesson.end + 3000);
  assert.deepEqual(retry.actions.map(a => [a.token, a.aps.event]), [['second', 'update']]);
  assert.equal(retry.actions[0].aps.alert, undefined);
});

test('large gradients stay below the APNs budget and iOS 17 starts omit the iOS 18 field', () => {
  const large = { ...state, lesson: { ...lesson, gradient: { stops: Array(200).fill({ color: 'B800FF', position: 1 }) } } };
  const { aps } = classDelivery({ ...live, inputToken: false }, null, large, now, 'scope').actions[0];
  assert.equal(aps['input-push-token'], undefined);
  assert.equal(aps.alert.sound, 'planit.wav');
  assert.ok(Buffer.byteLength(JSON.stringify({ aps })) <= 4096);
  assert.equal(aps['content-state'].lesson.color, lesson.color);
});

test('a newer overlapping class replaces the old card and an ended token cannot suppress its return', () => {
  const old = { ...live, current: { ...card, token: 'old' } };
  const newer = { ...state, lesson: { ...lesson, start: now, url: 'planit://new', end: now + 60000 } };
  const switched = classDelivery(old, null, newer, now);
  assert.deepEqual(switched.actions.map(action => action.aps.event), ['end', 'start']);
  assert.equal(switched.actions[1].aps['content-state'].lesson.url, newer.lesson.url);
  const resumed = classDelivery(old, switched.receipt, state, newer.lesson.end);
  assert.deepEqual(resumed.actions.map(action => action.aps.event), ['start']);
  assert.equal(classDelivery({}, null, state, now).receipt.card, undefined);
});

test('only an unacknowledged advance reminder can wake the device or produce a fallback alert', () => {
  const session = { live: { reminders: [] } };
  const device = { expoPushToken: 'ExpoPushToken[device]', pushPermissionStatus: 'granted' };
  const reminder = { identifier: 'lesson-reminder-extra', fireAt: now, start: now + 60000,
    title: 'нова через 1 хв', body: '13:50–15:10 · абома', url: 'planit://extra' };
  const plan = { reminders: [reminder, reminder], wake: reminder.start };
  const run = time => reminderDelivery(plan, device, session, time, 'owner');
  assert.equal(reminderDelivery(plan, device, session, now).actions.length, 0);
  assert.equal(run(now - 100).next, now);
  assert.equal(run(now - 100).actions.length, 0);
  const { next, actions } = run(now);
  assert.equal(next, reminder.start);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].message.sound, 'planit.wav');
  assert.equal(actions[0].message.title, reminder.title);
  assert.equal(actions[0].message.data.url, reminder.url);
  assert.equal(actions[0].message.data.userId, 'owner');
  assert.equal(run(now + 31000).actions.length, 0);
  session.liveReceipt = { reminders: [{ id: actions[0].id, at: now }] };
  assert.equal(run(now + 1000).actions.length, 0);
  delete session.liveReceipt;
  session.live.reminders = [actions[0].id];
  assert.equal(run(now - 1000).next, reminder.start);
  assert.equal(run(now).actions.length, 0);
  session.live.reminders = [];
  device.pushPermissionStatus = 'denied';
  assert.equal(run(now).actions.length, 0);
});

test('queue hashes are bounded and permit registering while waiting for a push-to-start token', () => {
  const base = { enabled: true, sandbox: false, inputToken: true, lang: 'uk',
    is24Hour: true, zone: 'Europe/Kyiv', scheduleId: 'college' };
  assert.equal(validLiveRegistration(base), false);
  assert.ok(validLiveRegistration({ ...base, reminders: [card.id] }));
  assert.ok(validLiveRegistration({ ...base, reminders: [], current: card,
    pending: { ...card, activityId: 'ab'.repeat(32), startedAt: card.start } }));
  for (const startedAt of [-1, 1.5, null, card.end]) {
    assert.equal(validLiveRegistration({ ...base, reminders: [], current: { ...card, startedAt } }), false);
  }
  for (const activityId of ['raw-id', 'x'.repeat(64), null, 123]) {
    assert.equal(validLiveRegistration({ ...base, reminders: [], current: { ...card, activityId } }), false);
  }
  for (const reminders of [null, {}, ['abc'], Array(65).fill(card.id)]) {
    assert.equal(validLiveRegistration({ ...base, reminders }), false);
  }
});
