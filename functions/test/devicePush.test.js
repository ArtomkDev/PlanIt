import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { detachStalePushTokens, notifyScheduleAccess } from '../src/devicePush.js';

const token = 'ExpoPushToken[phone]';
const active = { status: 'active', expoPushToken: token, pushTokenUpdatedAt: Timestamp.fromMillis(200) };

function registrations() {
  const docs = [], writes = [];
  const db = {
    collectionGroup(name) {
      assert.equal(name, 'devices');
      return { where: (...args) => {
        assert.deepEqual(args, ['expoPushToken', '==', token]);
        return 'matches';
      } };
    },
    runTransaction: callback => callback({
      get: query => {
        assert.equal(query, 'matches');
        return { docs: docs.filter(doc => doc.data().expoPushToken === token) };
      },
      update: (ref, patch) => writes.push({ path: ref.path, patch }),
    }),
  };
  const add = (path, time, device = active) => {
    const snapshot = { ref: { path, firestore: db }, updateTime: Timestamp.fromMillis(time), data: () => device };
    docs.push(snapshot);
    return snapshot;
  };
  const run = (after, previous) => detachStalePushTokens.run({ data: { before: { data: () => previous }, after } });
  return { docs, writes, add, run };
}

test('reusing an Expo token detaches older registrations across accounts and installations only', async () => {
  const { writes, add, run } = registrations();
  add('users/test/devices/phone', 100);
  add('users/personal/devices/old-id', 120);
  add('users/test/devices/tablet', 110, { ...active, expoPushToken: 'ExpoPushToken[tablet]' });
  add('other/example/devices/phone', 90);
  const current = add('users/personal/devices/phone', 200);
  await run(current, { ...active, pushTokenUpdatedAt: Timestamp.fromMillis(150) });
  assert.deepEqual(writes.map(write => write.path), ['users/test/devices/phone', 'users/personal/devices/old-id']);
  for (const { patch } of writes) {
    assert.deepEqual(patch, {
      expoPushToken: FieldValue.delete(), pushTokenError: 'TokenReassigned', pushTokenUpdatedAt: FieldValue.serverTimestamp(),
    });
  }
});

test('a delayed or unrelated device event cannot detach a later registration', async () => {
  const { docs, writes, add, run } = registrations();
  const earlier = add('users/first/devices/phone', 100);
  const later = add('users/second/devices/phone', 200);
  await run(earlier);
  await run(later, active);
  await run(add('users/old/devices/phone', 300, { status: 'revoked' }), active);
  docs.splice(docs.indexOf(later), 1);
  await run(later);
  assert.deepEqual(writes, []);
});

test('access requests send only lookup keys and skip duplicate, disabled and resolved deliveries', async t => {
  const messages = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://exp.host/--/api/v2/push/send');
    messages.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ data: { status: 'ok' } }) };
  });
  const params = { userId: 'owner', notificationId: 'n'.repeat(20) };
  const preferences = { schedule_access: false };
  const request = { type: 'schedule_access', code: 'private', displayName: 'Reader',
    createdAt: Timestamp.now(), expiresAt: Timestamp.fromMillis(Date.now() + 60000) };
  const db = {
    doc: path => path,
    getAll: async () => [{ data: () => request },
      { data: () => ({ notificationPreferences: { pushByType: preferences } }) }, { exists: false }],
    collection: path => {
      assert.equal(path, 'users/owner/devices');
      return { where: (...args) => {
        assert.deepEqual(args, ['status', '==', 'active']);
        return { get: async () => ({ docs: [active, active, {}].map(device => ({ data: () => device })) }) };
      } };
    },
  };
  const ref = { firestore: db, update: async patch => {
    const receipt = createHash('sha256').update(token).digest('hex');
    assert.deepEqual(patch.sent, FieldValue.arrayUnion(receipt));
    request.sent = [receipt];
  } };
  const run = () => notifyScheduleAccess.run({ params, data: { ref, data: () => request } });
  await run();
  assert.equal(messages.length, 0);
  preferences.schedule_access = true;
  await run();
  await run();
  assert.equal(messages.length, 1);
  assert.deepEqual(messages[0].data, { type: 'schedule_access_sync', ...params });
  assert.equal(messages[0].contentAvailable, true);
  request.sent = [];
  request.readAt = Timestamp.now();
  await run();
  assert.equal(messages.length, 1);
});
