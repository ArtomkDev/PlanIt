import { strict as assert } from 'node:assert';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { classDelivery, reminderDelivery, validLiveRegistration } from '../src/liveClassPush.js';

const now = 1800000000000;
const lesson = { start: now - 60000, end: now + 3600000, url: 'planit://lesson', subject: 'Бази даних',
  icon: 'music', color: '#223344', detail: '10:00–11:20', gradient: { angle: 20, radial: false, stops: [] } };
const card = { id: createHash('sha256').update(lesson.url).digest('hex'), start: lesson.start, end: lesson.end };
const live = { startToken: 'start', inputToken: true };
const state = { lesson, timeLeft: 'До кінця', ended: 'Заняття завершилося' };

test('start, rotate token, edit and end keep a single Live Activity and match Swift ContentState', () => {
  const first = classDelivery(live, null, state, now, 'scope');
  assert.equal(first.actions.length, 1);
  const { aps, token } = first.actions[0];
  assert.equal(token, 'start');
  assert.equal(aps.event, 'start');
  assert.equal(aps['attributes-type'], 'ClassActivityAttributes');
  assert.equal(aps['input-push-token'], 1);
  assert.equal(aps.attributes.scope, 'scope');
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

test('a break card starts without the class chime and its end hands off to the class', () => {
  const pause = { ...state, lesson: { ...lesson, kind: 'break', url: 'planit://break' }, timeLeft: 'Через' };
  const { actions, receipt } = classDelivery(live, null, pause, now, 'scope');
  assert.equal(actions[0].aps.event, 'start');
  assert.equal(actions[0].aps.alert.title, lesson.subject);
  assert.equal(actions[0].aps.alert.sound, undefined);
  assert.equal(actions[0].aps['content-state'].lesson.kind, 'break');
  const breakCard = { id: receipt.card.id, start: lesson.start, end: lesson.end, token: 'break' };
  const started = { ...state, lesson: { ...lesson, start: lesson.end, end: lesson.end + 3600000 } };
  const handoff = classDelivery({ ...live, current: breakCard }, receipt, started, lesson.end, 'scope');
  assert.deepEqual(handoff.actions.map(a => a.aps.event), ['end', 'start']);
  assert.equal(handoff.actions[1].aps.alert.sound, 'planit.wav');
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
  for (const reminders of [null, {}, ['abc'], Array(65).fill(card.id)]) {
    assert.equal(validLiveRegistration({ ...base, reminders }), false);
  }
});
