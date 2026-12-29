import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import vm from 'node:vm';
import { scheduleChannels, syncMessage } from '../src/scheduleSync.js';
import { sendDevicePush } from '../src/devicePush.js';
import { eventOrder } from '../src/widgetSync.js';

const userId = 'user';
const sub = { scheduleId: 'a', version: 1, settingsVersion: 3, lessons: true, live: true, summary: true };
const android = {
  platform: 'Android', status: 'active', expoPushToken: 'ExpoPushToken[one]', scheduleSync: sub,
  widgetScheduleId: 'a', widgetPushToken: 'native',
};
const ios = { platform: 'iOS', status: 'active', expoPushToken: 'ExponentPushToken[two]', scheduleSync: sub };
const lesson = slot => ({ schedule: [{ week1: [slot] }] });
const all = ['widget', 'lessons', 'summary', 'live'];
const source = readFileSync(new URL('../src/scheduleSync.js', import.meta.url), 'utf8');

function harness(devices = []) {
  const records = new Map();
  const tasks = new Map();
  const messages = [], native = [], widgets = [], liveChecks = [];
  const snapshot = path => {
    const value = records.get(path);
    return { exists: !!value, data: () => value };
  };
  const doc = path => ({
    path,
    delete: () => records.delete(path),
    update: ({ sent }) => {
      const stored = records.get(path);
      stored.sent = [...new Set([...(stored.sent || []), sent])];
    },
  });
  const db = {
    doc,
    collection: path => ({
      doc: id => doc(path + '/' + id),
      where: (...args) => {
        assert.equal(path, 'users/user/devices');
        assert.deepEqual(args, ['status', '==', 'active']);
        return { select: (...fields) => {
          assert.deepEqual(fields, ['platform', 'scheduleSync', 'widgetScheduleId', 'widgetPushToken', 'expoPushToken']);
          return { get: () => ({ docs: devices.filter(d => d.status === 'active').map(d => ({ id: 'installation123456', data: () => d })) }) };
        } };
      },
    }),
    runTransaction: callback => callback({
      getAll: (...refs) => refs.map(ref => snapshot(ref.path)),
      set: (ref, value) => records.set(ref.path, value),
    }),
  };
  const trigger = (options, run) => ({ options, run });
  const env = {
    Date, AbortSignal, createHash, isDeepStrictEqual, eventOrder, enqueues: 0,
    onDocumentWritten: trigger, onTaskDispatched: trigger,
    getFirestore: () => db, FieldValue: { arrayUnion: x => x }, Timestamp: { fromMillis: x => x },
    getFunctions: () => ({
      taskQueue: name => {
        assert.equal(name, 'locations/europe-west1/functions/dispatchScheduleSync');
        return { enqueue(data, { id, scheduleTime }) {
          env.enqueues++;
          if (env.failQueue) throw new Error('queue unavailable');
          assert.equal(id, data.key);
          if (tasks.has(id)) throw Object.assign(new Error(), { code: 'functions/task-already-exists' });
          tasks.set(id, { data, scheduleTime });
        } };
      },
    }),
    enqueueLiveCheck: async (...args) => liveChecks.push(args),
    deliverAndroidWidgets: (...args) => native.push(args),
    deliverIosWidgets: (...args) => widgets.push(args),
    sendDevicePush: (snapshot, payload) => sendDevicePush(snapshot, payload, async (_, options) => {
      const message = JSON.parse(options.body);
      messages.push(message);
      if (message.to === env.failToken) return { ok: false, status: 503 };
      return { ok: true, json: () => ({ data: { status: 'ok' } }) };
    }),
  };
  const { schedules, settings, worker } = vm.runInNewContext(
    source.replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '')
    + '\n({ schedules: syncScheduleWidgets, settings: syncScheduleSettings, worker: dispatchScheduleSync })', env);
  const edit = (id, scheduleId, after, before = {}, age = 0) => (scheduleId ? schedules : settings).run({
    id, time: new Date(Date.now() - age).toISOString(), params: { userId, scheduleId },
    data: { before: { data: () => before }, after: { data: () => after } },
  });
  return { env, edit, records, tasks, messages, native, widgets, liveChecks, schedules, settings, worker,
    run: (index = 0) => worker.run([...tasks.values()][index]) };
}

test('only relevant changes wake each consumer', () => {
  const first = lesson({ subjectId: 'math', startTime: '08:30' });
  assert.deepEqual(scheduleChannels(first, { ...first, tasks: [1], version: 3 }), []);
  assert.deepEqual(scheduleChannels(first, lesson({ subjectId: 'math', startTime: '10:00' })), all);
  assert.deepEqual(scheduleChannels(first, lesson(null)), all);
  assert.deepEqual(scheduleChannels(first, undefined), all);
  assert.deepEqual(scheduleChannels(first, { ...first, isDeleted: true }), all);
  assert.deepEqual(scheduleChannels(lesson({}), lesson({ room: 'B' })), ['widget', 'lessons', 'live']);
  assert.deepEqual(scheduleChannels(lesson({}), lesson({ gradient: 'blue' })), ['widget', 'live']);
  for (const artwork of [{ picture: 'hideAndSeek' }, { pattern: { base: { colors: ['#241D42'] } } }]) {
    const plain = { subjects: [{ id: 'os', color: 'green' }] };
    const covered = { subjects: [{ ...plain.subjects[0], ...artwork }] };
    assert.deepEqual(scheduleChannels(plain, covered), ['widget', 'live']);
    assert.deepEqual(scheduleChannels(covered, plain), ['widget', 'live']);
  }
  assert.deepEqual(scheduleChannels({ subjects: [{}] }, { subjects: [{ reminder: { enabled: false } }] }), ['lessons']);
  assert.deepEqual(scheduleChannels({}, { reminder: { minutesBefore: 5 } }), ['lessons']);
  assert.deepEqual(scheduleChannels({}, { name: 'new' }), ['widget', 'label']);
});

test('task notifications follow explicit reminder edits without sending task content', async () => {
  const task = { id: 'report', text: 'private', lessonRef: { date: '2026-12-18' }, reminderMinutes: [60] };
  const before = { tasks: [task] };
  assert.deepEqual(scheduleChannels({}, { tasks: [{ id: 'ordinary', text: 'note' }] }), []);
  assert.deepEqual(scheduleChannels(before, { tasks: [{ ...task, priority: 'high' }] }), []);
  assert.deepEqual(scheduleChannels(before, { tasks: [{ ...task, completed: true }] }), ['tasks']);
  assert.deepEqual(scheduleChannels(before, { ...before, duration: 45 }), [...all, 'tasks']);
  assert.deepEqual(scheduleChannels(before, { tasks: [] }), ['tasks']);
  const receiver = { ...ios, scheduleSync: { ...sub, tasks: true } };
  const h = harness([android, receiver]);
  await h.edit('1', 'a', { ...before, version: 4 });
  await h.run();
  assert.equal(h.messages.length, 1);
  assert.equal(h.messages[0].to, ios.expoPushToken);
  assert.deepEqual(h.messages[0].data, { type: 'schedule_sync', userId, scheduleId: 'a', version: 4 });
  assert.equal(h.liveChecks.length, 0);
});

test('changes in opted-in work blocks wake registered devices while saved copies stay silent', async () => {
  const receiver = { ...ios, scheduleSync: { ...sub, tasks: true } };
  const h = harness([android, receiver]);
  const block = { key: 'private', start: 1, end: 2 };
  const plan = { options: { remind: true }, blocks: [block] };
  const withPlan = { weeklyPlan: plan, version: 4 };
  await h.edit('copies', null, { ...withPlan, weeklyPlan: { ...plan, copies: [plan] } }, withPlan);
  await h.edit('off', null, { weeklyPlan: { ...plan, options: { remind: false } } });
  assert.equal(h.tasks.size, 0);
  await h.edit('on', null, withPlan);
  await h.edit('done', null, { weeklyPlan: { ...plan, blocks: [{ ...block, done: true }] }, version: 5 }, withPlan);
  await h.run();
  assert.equal(h.messages.length, 1);
  assert.deepEqual(h.messages[0].data, { type: 'schedule_sync', userId, scheduleId: 'a', version: 0, settingsVersion: 5 });
  assert.equal(h.liveChecks.length, 0);
  assert.equal(h.widgets.length, 0);
  assert.doesNotMatch(JSON.stringify([...h.records.values()]), /private/);
});

test('skip applied revisions, disabled consumers, unrelated schedules and missing registrations', () => {
  const changes = [{ id: 'a', version: 2, channels: all }];
  assert.equal(syncMessage(userId, android, [{ ...changes[0], version: 1 }]), null);
  assert.equal(syncMessage(userId, ios, [{ ...changes[0], id: 'b' }]), null);
  assert.equal(syncMessage(userId, { ...android, scheduleSync: null }, changes), null);
  const off = { ...ios, scheduleSync: { ...sub, live: false, lessons: false, summary: false } };
  assert.equal(syncMessage(userId, off, changes), null);
  assert.equal(syncMessage(userId, off, [{ id: null, version: 4 }]).data.settingsVersion, 4);
  assert.equal(syncMessage(userId, ios, [{ ...changes[0], channels: ['widget'] }]), null);
});

test('coalesces retries, settings and edits to distinct pinned schedules into a single silent push', async () => {
  const h = harness([{ ...android, widgetScheduleId: 'b' }, { ...ios, status: 'revoked' }]);
  assert.equal(h.schedules.options.document, 'users/{userId}/schedules/{scheduleId}');
  assert.equal(h.schedules.options.retry, true);
  assert.equal(h.schedules.options.maxInstances, 10);
  assert.equal(h.settings.options.document, 'users/{userId}/global/settings');
  assert.equal(h.worker.options.invoker, 'private');
  assert.deepEqual([...h.worker.options.secrets], ['WIDGET_APNS']);
  const start = Date.now();
  await h.edit('1', 'a', { duration: 45, version: 3 });
  await h.edit('2', 'a', { reminder: {}, version: 2 });
  await h.edit('3', 'b', { name: 'private', version: 4 });
  await h.edit('4', null, { notificationPreferences: { defaultReminderMinutes: 2 }, version: 8 });
  await h.edit('4', null, { notificationPreferences: { defaultReminderMinutes: 2 }, version: 8 });
  assert.equal(h.tasks.size, 1);
  assert.equal(h.env.enqueues, 1);
  const time = [...h.tasks.values()][0].scheduleTime.getTime();
  assert.ok(time >= start + 15000 && time <= Date.now() + 15000);
  await h.run();
  await h.run();
  await h.edit('1', 'a', { duration: 45, version: 3 });
  assert.equal(h.tasks.size, 1);
  assert.equal(h.records.get('users/user/_internalScheduleSync/pending').key, undefined);
  assert.equal(h.native.length, 0);
  assert.equal(h.widgets.length, 0);
  assert.deepEqual(h.messages, [{ to: android.expoPushToken, priority: 'normal', ttl: 3600, contentAvailable: true,
    data: { type: 'schedule_sync', userId, scheduleId: 'a', version: 3, settingsVersion: 8, widgetId: 'b', widgetVersion: 4 } }]);
});

test('a retried Firestore event repairs an interrupted enqueue without losing later changes', async () => {
  const h = harness([android]);
  h.env.failQueue = true;
  const first = () => h.edit('1', 'a', { duration: 45, version: 2 });
  await assert.rejects(first(), /queue unavailable/);
  await h.edit('2', 'a', { name: 'changed', version: 3 });
  h.env.failQueue = false;
  await first();
  await first();
  assert.equal(h.tasks.size, 1);
  await h.run();
  assert.equal(h.messages.length, 1);
  assert.equal(h.messages[0].data.version, 3);
});

test('failed delivery retries outstanding tokens while newer edits have their own batch', async () => {
  const h = harness([android, ios]);
  await h.edit('1', 'a', undefined, { version: 5 });
  h.env.failToken = ios.expoPushToken;
  await assert.rejects(h.run(), /503/);
  await h.edit('2', 'a', { version: 7, duration: 50 });
  assert.equal(h.tasks.size, 2);
  h.env.failToken = null;
  await h.run();
  assert.deepEqual(h.messages.map(m => m.to), [android.expoPushToken, ios.expoPushToken, ios.expoPushToken]);
  assert.equal(h.messages[2].data.version, 6);
  assert.equal(h.widgets[0][2], h.widgets[1][2]);
  await h.run(1);
  assert.equal(h.messages[3].data.version, 7);
  assert.notEqual(h.widgets[1][2], h.widgets[2][2]);
});

test('older Android installations continue receiving native widget data', async () => {
  const h = harness([{ ...android, scheduleSync: undefined }]);
  await h.edit('1', 'a', { name: 'new', version: 2 });
  await h.run();
  assert.equal(h.messages.length, 0);
  assert.deepEqual(h.native[0].slice(0, 3), [userId, 'a', 2]);
});

test('unrelated preferences, stale events and deleted accounts create no tasks', async () => {
  const h = harness([android]);
  await h.edit('1', null, { notificationPreferences: { pushByType: { account_login: false } } });
  await h.edit('2', 'a', { name: 'old' }, {}, 16 * 60000);
  h.records.set('deleted_accounts/user', {});
  await h.edit('3', 'a', { name: 'new' });
  assert.equal(h.tasks.size, 0);
});

test('hybrid subscriptions wake once for a non-active schedule and follow new schedules only in all mode', () => {
  const selected = { ...sub, version: 0, versions: { b: 4, c: 3 }, allSchedules: false };
  const send = (changes, scheduleSync = selected) => syncMessage(userId, { ...ios, scheduleSync }, changes);
  const change = { id: 'b', version: 5, channels: all };
  const activeChange = { ...change, id: 'a' };
  assert.equal(send([activeChange]).data.scheduleId, 'a');
  assert.equal(send([activeChange], { ...selected, version: 5 }), null);
  assert.equal(send([activeChange], { ...selected, scheduleId: 'other' }), null);
  assert.equal(send([{ ...change, version: 4 }]), null);
  assert.equal(send([{ ...change, id: 'new' }]), null);
  assert.equal(send([{ ...change, id: 'new' }], { ...selected, allSchedules: true }).data.scheduleId, 'new');
  const combined = send([change, { ...change, id: 'c' }, { id: null, version: 7, channels: ['settings'] }]);
  assert.deepEqual(combined.data, { type: 'schedule_sync', userId, scheduleId: 'b', version: 5, settingsVersion: 7 });
  const label = { ...change, channels: ['label', 'widget'] };
  assert.equal(send([label]).data.version, 5);
  assert.equal(send([{ ...label, id: 'a' }], sub), null);
});

test('changing only the hybrid selection reaches a device on its previous subscription', async () => {
  const h = harness([ios]);
  await h.edit('hybrid', null, { version: 5, notificationPreferences: {
    hybrid: { enabled: true, mode: 'selected', scheduleIds: ['b'] },
  } });
  await h.run();
  assert.equal(h.messages.length, 1);
  assert.deepEqual(h.messages[0].data, { type: 'schedule_sync', userId, scheduleId: 'a', version: 0, settingsVersion: 5 });
});

test('iOS activity checks follow changed classes independently of silent push delivery', async () => {
  const h = harness([{ ...ios, expoPushToken: null }]);
  await h.edit('update', 'a', { ...lesson({ start: '13:05' }), version: 7 });
  await h.edit('second', 'a', { ...lesson({ start: '13:10' }), version: 8 });
  await h.run();
  assert.deepEqual(h.liveChecks, [['user', 'installation123456']]);
  assert.equal(h.messages.length, 0);
  await h.edit('unrelated', 'other', { ...lesson({ start: '13:05' }), version: 1 });
  await h.run(1);
  assert.equal(h.liveChecks.length, 1);
});

test('a reminder-only edit in a selected schedule also replans the iOS fallback', async () => {
  const h = harness([{ ...ios, scheduleSync: { ...sub, versions: { a: 1, extra: 2 } } }]);
  await h.edit('edit', 'extra', { reminder: { enabled: true, minutesBefore: 1 }, version: 3 });
  await h.run();
  assert.deepEqual(h.liveChecks, [['user', 'installation123456']]);
  assert.equal(h.messages.length, 1);
  assert.equal(h.messages[0].data.scheduleId, 'extra');
});
