import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../src/widgetSync.js', import.meta.url), 'utf8');

const timestamp = ms => ({ toMillis: () => ms });

const loadTrigger = ({ devices = [], responses, deleting = false, rotateToken = false, supportSelect = false,
  now = Date.now(), checkpoint: initialCheckpoint } = {}) => {
  let handler, options;
  const sent = [];
  const cleared = [];
  const cleanupBatches = [];
  const selectedFields = [];
  let checkpoint = initialCheckpoint;
  let checkpointWrites = 0;
  let messagingCalls = 0;
  let transactionQueue = Promise.resolve();
  const snapshots = devices.map((device, index) => ({
    id: `device-${index}`, ref: `device-${index}`, data: () => device,
  }));
  const project = (device, fields) => {
    if (!fields) return device;
    const projected = {};
    for (const field of fields) {
      if (Object.hasOwn(device, field)) projected[field] = device[field];
    }
    return projected;
  };
  const deletedAccountRef = { get: async () => ({ exists: deleting }) };
  const checkpointRef = { get: async () => {
    const data = checkpoint;
    return { data: () => data };
  } };
  const get = async ref => typeof ref !== 'string' ? ref.get() : ({
    data: () => rotateToken ? { widgetPushToken: 'rotated' } : snapshots.find(snapshot => snapshot.ref === ref)?.data(),
  });
  const db = {
    doc: path => {
      if (path === 'deleted_accounts/user-1') return deletedAccountRef;
      assert.equal(path, 'users/user-1/_internalWidgetSync/schedule-1');
      return checkpointRef;
    },
    collection: path => ({ where: (field, operator, value) => {
      assert.equal(path, 'users/user-1/devices');
      assert.deepEqual([field, operator, value], ['status', '==', 'active']);
      const execute = async (fields = null) => ({
        docs: snapshots
          .filter(snapshot => snapshot.data().status === 'active')
          .map(snapshot => ({ ...snapshot, data: () => project(snapshot.data(), fields) })),
      });
      const query = { get: () => execute() };
      if (supportSelect) {
        query.select = (...fields) => {
          selectedFields.push(fields);
          return { get: () => execute(fields) };
        };
      }
      return query;
    } }),
    runTransaction(callback) {
      const run = transactionQueue.then(() => callback({
        get,
        getAll: (...refs) => {
          if (typeof refs[0] === 'string') cleanupBatches.push(refs.length);
          return Promise.all(refs.map(get));
        },
        update: (ref, patch) => {
          if (ref === checkpointRef) {
            assert.ok(checkpoint);
            checkpoint = { ...checkpoint, ...patch };
            if (patch.lease === 'deleted') delete checkpoint.lease;
            if (patch.deliveries) checkpointWrites += 1;
            return;
          }
          cleared.push([ref, patch]);
          delete snapshots.find(snapshot => snapshot.ref === ref).data().widgetPushToken;
        },
        set: (ref, data) => {
          assert.equal(ref, checkpointRef);
          checkpoint = data;
        },
        delete: ref => {
          assert.equal(ref, checkpointRef);
          checkpoint = undefined;
        },
      }));
      transactionQueue = run.catch(() => {});
      return run;
    },
  };
  const context = vm.createContext({
    createHash, randomUUID, Date: { now: () => now },
    getFirestore: () => db,
    getMessaging: () => {
      messagingCalls += 1;
      return { sendEach: async messages => {
        assert.ok(messages.length <= 500);
        sent.push(...messages);
        return { responses: typeof responses === 'function'
          ? await responses(messages) : responses || messages.map(() => ({ success: true })) };
      } };
    },
    FieldValue: { delete: () => 'deleted' },
    Timestamp: { fromMillis: timestamp },
    onDocumentWritten: (config, callback) => { options = config; handler = callback; },
  });
  vm.runInContext(source.replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, ''), context);
  return {
    sent, cleared, options, selectedFields, cleanupBatches,
    messagingCalls: () => messagingCalls,
    checkpointWrites: () => checkpointWrites,
    checkpoint: () => checkpoint,
    advanceClock: ms => { now += ms; },
    invoke: (after = { version: 4 }, { id = 'event-4', time = '2026-10-01T00:00:00Z' } = {}) => handler({
      id, time,
      params: { userId: 'user-1', scheduleId: 'schedule-1' },
      data: { before: { data: () => ({ version: 3 }) }, after: { data: () => after } },
    }),
  };
};

const device = (extra = {}) => ({
  status: 'active', platform: 'Android', widgetScheduleId: 'schedule-1', widgetPushToken: 'token-1', ...extra,
});

test('invalid tokens are cleaned in bounded transactions', async () => {
  const trigger = loadTrigger({
    devices: Array.from({ length: 45 }, (_, index) => device({ widgetPushToken: `token-${index}` })),
    responses: messages => messages.map(() => ({
      success: false,
      error: { code: 'messaging/registration-token-not-registered' },
    })),
  });
  await trigger.invoke();
  assert.equal(trigger.options.maxInstances, 10);
  assert.deepEqual(trigger.cleanupBatches, [20, 20, 5]);
  assert.equal(trigger.cleared.length, 45);
});

test('schedule triggers send data-only, collapsible invalidations only to relevant active Android widgets', async () => {
  const trigger = loadTrigger({ devices: [
    device(), device({ status: 'revoked' }), device({ platform: 'ios' }),
    device({ widgetScheduleId: 'another' }), device({ widgetPushToken: null }),
  ] });
  await trigger.invoke();
  assert.equal(trigger.options.document, 'users/{userId}/schedules/{scheduleId}');
  assert.equal(trigger.options.retry, true);
  assert.equal(trigger.sent.length, 1);
  const message = trigger.sent[0];
  assert.deepEqual(JSON.parse(JSON.stringify(message.data)), {
    type: 'widget_schedule_changed', userId: 'user-1', scheduleId: 'schedule-1', version: '4',
  });
  assert.equal(message.notification, undefined);
  assert.equal(message.android.priority, 'normal');
  assert.equal(message.android.collapseKey, 'planit-widget-sync');
});

test('Android platform matching supports stored OS names and legacy lowercase values', async () => {
  const trigger = loadTrigger({ devices: [
    device(), device({ platform: 'android', widgetPushToken: 'legacy-token' }),
    device({ platform: 'iOS' }), device({ platform: 'Web' }), device({ platform: null }),
  ] });
  await trigger.invoke();
  assert.deepEqual(trigger.sent.map(message => message.token), ['token-1', 'legacy-token']);
});

test('physical deletion invalidates the displayed schedule and account cleanup sends no pushes', async () => {
  const trigger = loadTrigger({ devices: [device()] });
  await trigger.invoke(null);
  assert.equal(trigger.sent.at(-1).data.version, '4');
  const deleting = loadTrigger({ devices: [device()], deleting: true });
  await deleting.invoke();
  assert.equal(deleting.sent.length, 0);
});

test('invalid push tokens are removed without deleting rotated tokens or reviving devices', async () => {
  for (const code of ['messaging/registration-token-not-registered', 'messaging/mismatched-credential', 'messaging/invalid-argument']) {
    const expired = loadTrigger({ devices: [device()], responses: [{ success: false, error: { code } }] });
    await expired.invoke();
    assert.equal(expired.cleared.length, 1);
    assert.equal(expired.cleared[0][1].widgetPushToken, 'deleted');
    assert.equal(expired.cleared[0][1].status, undefined);
  }
  const responses = [{ success: false, error: { code: 'messaging/registration-token-not-registered' } }];
  const rotated = loadTrigger({ devices: [device()], responses, rotateToken: true });
  await rotated.invoke();
  assert.equal(rotated.cleared.length, 0);
});

test('transient FCM failures fail the event so Firebase can retry delivery', async () => {
  const failure = Object.assign(new Error('Unavailable'), { code: 'messaging/server-unavailable' });
  const trigger = loadTrigger({ devices: [device()], responses: [{ success: false, error: failure }] });
  await assert.rejects(trigger.invoke(), failure);
  assert.equal(trigger.checkpoint().lease, undefined);
});

test('concurrent invocations of the same event only send one push', async () => {
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  let calls = 0;
  const trigger = loadTrigger({ devices: [device()], responses: async () => {
    if (++calls === 1) {
      started.resolve();
      await finish.promise;
    }
    return [{ success: true }];
  } });
  const first = trigger.invoke();
  await started.promise;
  try {
    await assert.rejects(trigger.invoke(), /already in progress/);
    assert.equal(trigger.sent.length, 1);
  } finally {
    finish.resolve();
    await first;
  }
  await trigger.invoke();
  assert.equal(trigger.sent.length, 1);
});

test('a retry can take over an expired lease left by an interrupted invocation', async () => {
  const trigger = loadTrigger({ devices: [device()], now: 1_000,
    checkpoint: { deliveries: {}, expiresAt: timestamp(900_000), lease: { id: 'interrupted', expiresAt: 2_000 } },
  });
  await assert.rejects(trigger.invoke(), /already in progress/);
  assert.equal(trigger.sent.length, 0);
  trigger.advanceClock(1_000);
  await trigger.invoke();
  assert.equal(trigger.sent.length, 1);
  assert.equal(trigger.checkpoint().lease, undefined);
});

test('expired checkpoints are pruned without targets, including on schedule deletion', async () => {
  for (const after of [{ version: 4 }, null]) {
    const registration = device();
    const now = 1_000;
    const trigger = loadTrigger({ devices: [registration], now });
    await trigger.invoke(null);
    const expiration = trigger.checkpoint().expiresAt.toMillis();
    assert.ok(expiration > now + 24 * 60 * 60 * 1000);

    registration.status = 'revoked';
    await trigger.invoke(after);
    assert.ok(trigger.checkpoint(), 'keep receipts while Firebase can retry');
    trigger.advanceClock(expiration - now);
    await trigger.invoke(after);
    assert.equal(trigger.checkpoint(), undefined);
    assert.equal(trigger.sent.length, 1);
  }
});

test('a partial failure still cleans invalid tokens and sends later batches, then retries only the missed targets', async () => {
  const failure = Object.assign(new Error('Unavailable'), { code: 'messaging/server-unavailable' });
  const invalid = { success: false, error: { code: 'messaging/registration-token-not-registered' } };
  let failing = true;
  const trigger = loadTrigger({
    supportSelect: true,
    devices: Array.from({ length: 502 }, (_, index) => device({ widgetPushToken: `token-${index}` })),
    responses: messages => messages.map(({ token }) => {
      if (token === 'token-1' || token === 'token-500') return invalid;
      if (failing && token === 'token-0') return { success: false, error: failure };
      return { success: true };
    }),
  });
  await assert.rejects(trigger.invoke(), failure);
  assert.equal(trigger.sent.length, 502);
  assert.deepEqual(trigger.cleared.map(([ref]) => ref), ['device-1', 'device-500']);
  assert.equal(trigger.checkpointWrites(), 2);

  failing = false;
  await trigger.invoke();
  await trigger.invoke();
  assert.deepEqual(trigger.sent.slice(502).map(({ token }) => token), ['token-0']);
  assert.equal(trigger.checkpointWrites(), 3);
});

test('a later invalidation supersedes an older retry while rotated tokens can receive the current event', async () => {
  const registration = device();
  const trigger = loadTrigger({ devices: [registration] });
  const latest = { id: 'event-5', time: '2026-10-01T00:00:00.000001Z' };
  await trigger.invoke({ version: 5 }, latest);
  await trigger.invoke();
  assert.deepEqual(trigger.sent.map(({ data }) => data.version), ['5']);

  registration.widgetPushToken = 'rotated';
  await trigger.invoke({ version: 5 }, latest);
  assert.deepEqual(trigger.sent.map(({ token }) => token), ['token-1', 'rotated']);
});

test('a rejected multicast batch does not stop later batches from being checkpointed', async () => {
  const failure = new Error('FCM request failed');
  let rejectFirstBatch = true;
  const trigger = loadTrigger({
    devices: Array.from({ length: 501 }, (_, index) => device({ widgetPushToken: `token-${index}` })),
    responses: messages => {
      if (rejectFirstBatch && messages[0].token === 'token-0') throw failure;
      return messages.map(() => ({ success: true }));
    },
  });
  await assert.rejects(trigger.invoke(), failure);
  assert.equal(trigger.sent.length, 501);
  assert.equal(trigger.checkpointWrites(), 1);
  rejectFirstBatch = false;
  await trigger.invoke();
  assert.deepEqual(trigger.sent.slice(501).map(({ token }) => token),
    Array.from({ length: 500 }, (_, index) => `token-${index}`));
});

test('FCM fanout stays within the 500-message batch limit', async () => {
  const trigger = loadTrigger({ devices: Array.from({ length: 501 }, (_, index) => device({ widgetPushToken: `token-${index}` })) });
  await trigger.invoke();
  assert.equal(trigger.sent.length, 501);
});

test('device queries project only widget fields when select is supported and skip messaging with no targets', async () => {
  const trigger = loadTrigger({
    supportSelect: true,
    devices: [
      device({ lastIpAddress: '203.0.113.1', expoPushToken: 'expo-token', brand: 'Pixel' }),
      device({ platform: 'iOS' }),
    ],
  });
  await trigger.invoke();
  assert.deepEqual(trigger.selectedFields, [['platform', 'widgetScheduleId', 'widgetPushToken']]);
  assert.equal(trigger.sent.length, 1);
  assert.equal(trigger.sent[0].token, 'token-1');

  const noTargets = loadTrigger({
    supportSelect: true,
    devices: [device({ widgetScheduleId: 'other-schedule' })],
  });
  await noTargets.invoke();
  assert.equal(noTargets.sent.length, 0);
  assert.equal(noTargets.messagingCalls(), 0);
});
