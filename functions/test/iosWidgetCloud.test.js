import assert from 'node:assert/strict';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { validLiveRegistration } from '../src/liveClassPush.js';
import { guardAccountRequest, hasValidSessionTime } from '../src/httpUtils.js';

const source = readFileSync(new URL('../src/iosWidgetCloud.js', import.meta.url), 'utf8');
const deviceId = 'installation-12345678';
const devicePath = 'users/alex/devices/' + deviceId;
const sessionPath = 'users/alex/_internalWidgetSessions/' + deviceId;
const schedulePath = 'users/alex/schedules/college';
const token = randomBytes(32).toString('base64');
const keyHash = createHash('sha256').update(token).digest('hex');
const identity = { uid: 'alex', email_verified: true, auth_time: 1000 };
const stamp = value => ({ toMillis: () => value });

function harness() {
  const device = { status: 'active', platform: 'iOS', lastLogin: stamp(1000000) };
  const user = { emailVerified: true, tokensValidAfterTime: new Date(900000).toUTCString() };
  const docs = new Map([[devicePath, device], [schedulePath, {
    version: 3, name: 'College', schedule: [], notes: 'private', attachments: ['private'],
  }]]);
  const db = {
    doc: path => ({
      path, get: async () => ({ data: () => docs.get(path), exists: docs.has(path), updateTime: 1 }),
      update: async (value, options) => {
        assert.equal(options.lastUpdateTime, 1);
        docs.set(path, { ...docs.get(path), ...value });
      },
    }),
    getAll: (...refs) => Promise.all(refs.map(ref => ref.get())),
    runTransaction: async operation => operation({
      getAll: db.getAll,
      update: (ref, patch) => docs.set(ref.path, { ...docs.get(ref.path), ...patch }),
      set: (ref, value, { merge }) => docs.set(ref.path, { ...(merge ? docs.get(ref.path) : {}), ...value }),
    }),
  };
  const jobs = [];
  const context = vm.createContext({
    livePush: { validLiveRegistration, enqueueLiveCheck: (...args) => jobs.push(args) },
    Buffer, timingSafeEqual, createHash, guardAccountRequest, hasValidSessionTime,
    getFirestore: () => db, Timestamp: { fromMillis: stamp },
    getAuth: () => ({
      verifyIdToken: async (value, checkRevoked) => {
        assert.equal(checkRevoked, true);
        if (value !== 'firebase-login') throw new Error('invalid');
        return identity;
      },
      getUser: async uid => { assert.equal(uid, 'alex'); return user; },
    }),
    onRequest: (_, handler) => handler,
    projection: { buildWidgetCycle: (schedule, lang) => ({ scheduleId: schedule.id, name: schedule.name, lang }) },
  });
  vm.runInContext(source.replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '')
    .replace("await import('./liveClassPush.js')", 'livePush')
    .replace("await import('../lib/widgetCycle.mjs')", 'projection') + '\nglobalThis.handle = iosWidgetCloud;', context);

  async function request(options = {}, credential = token) {
    const req = {
      method: 'POST', headers: { 'content-type': 'application/json' },
      get: () => 'Bearer ' + credential,
      body: { action: 'read', uid: 'alex', deviceId, scheduleId: 'college', version: 2, lang: 'uk', ...options },
    };
    const res = {
      code: 200, set() {}, status(code) { this.code = code; return this; },
      json(data) { this.data = JSON.parse(JSON.stringify(data)); return this; },
    };
    await context.handle(req, res);
    return res;
  }
  const register = (credential = 'firebase-login', overrides = {}) =>
    request({ action: 'register', keyHash, ...overrides }, credential);
  return { docs, user, device, register, request, jobs };
}

test('registration uses verified Firebase identity and a server-only digest tied to one device login', async () => {
  const h = harness();
  assert.equal((await h.register('bad')).code, 401);
  assert.equal((await h.register('firebase-login', { deviceId: 'bad/path' })).code, 400);
  assert.equal((await h.register('firebase-login', { uid: 'someone-else' })).code, 200);
  assert.equal(h.docs.get(sessionPath).keyHash, keyHash);
  assert.ok(!JSON.stringify(h.docs.get(sessionPath)).includes(token));
  assert.equal((await h.request({}, randomBytes(32).toString('base64'))).code, 401);
  assert.equal((await h.request({ uid: 'other' })).code, 401);
  assert.equal((await h.request({ scheduleId: '../other' })).code, 400);
  h.device.status = 'revoked';
  assert.equal((await h.register()).code, 403);
});

test('the widget receives only the new cycle, handles unchanged versions and both kinds of deletion', async () => {
  const h = harness();
  await h.register();
  assert.deepEqual((await h.request()).data, {
    version: 3, cycle: { scheduleId: 'college', name: 'College', lang: 'uk' },
  });
  assert.deepEqual((await h.request({ version: 3 })).data, { version: 3 });
  h.docs.set(schedulePath, { version: 4, isDeleted: true });
  assert.deepEqual((await h.request()).data, { version: 4, deleted: true });
  h.docs.delete(schedulePath);
  assert.deepEqual((await h.request({ version: 4 })).data, { version: 4, deleted: true });
});

test('multiple pins, rotation and widget removal update only the registered device', async () => {
  const h = harness();
  await h.register();
  const subscription = { sandbox: true, token: 'ab'.repeat(32), scheduleIds: ['work', 'college', 'work'] };
  assert.equal((await h.request({ subscription })).code, 200);
  await h.register();
  assert.deepEqual(Array.from(h.docs.get(sessionPath).scheduleIds), ['college', 'work']);
  subscription.token = 'cd'.repeat(32);
  subscription.scheduleIds = [];
  assert.equal((await h.request({ action: 'subscribe', subscription })).code, 200);
  assert.equal(h.docs.get(sessionPath).pushToken, subscription.token);
  assert.equal(h.docs.get(sessionPath).scheduleIds.length, 0);
  subscription.token = 'bad/token';
  assert.equal((await h.request({ subscription })).code, 400);
});

test('old keys cannot read after a later login, expiry, revocation or account deletion', async () => {
  for (const invalidate of [
    h => { h.device.lastLogin = stamp(1000001); },
    h => { h.device.status = 'revoked'; },
    h => { h.user.disabled = true; },
    h => { h.user.tokensValidAfterTime = new Date(1010000).toUTCString(); },
    h => { h.docs.set('account_security/alex', { minAuthTime: 1001 }); },
    h => { h.docs.set('deleted_accounts/alex', {}); },
    h => { h.docs.get(sessionPath).expiresAt = stamp(1); },
  ]) {
    const h = harness();
    await h.register();
    invalidate(h);
    assert.equal((await h.request()).code, 403);
  }
});

test('ActivityKit registrations require the current session, validate tokens and enqueue no personal data', async () => {
  const h = harness();
  const live = { enabled: true, startToken: 'ab'.repeat(32), sandbox: false, inputToken: true, lang: 'uk',
    is24Hour: true, zone: 'Europe/Kyiv', scheduleId: 'college',
    current: { id: 'cd'.repeat(32), activityId: 'ef'.repeat(32), token: '12'.repeat(32),
      startedAt: 1800000000000, start: 1800003600000, end: 1800004200000 } };
  const send = patch => h.request({ action: 'live', live: { ...live, ...patch } });
  assert.equal((await send()).code, 401);
  await h.register();
  for (const invalid of [{ zone: 'invalid' }, { startToken: 'x' }, { content: 'untrusted' },
    { current: { token: 'invalid' } }, { scheduleId: 'bad/path' }]) assert.equal((await send(invalid)).code, 400);
  assert.equal((await send()).code, 200);
  assert.deepEqual(h.docs.get(sessionPath).live, live);
  assert.deepEqual(h.jobs, [['alex', deviceId]]);
  assert.equal((await h.request({ action: 'live', live: { enabled: false } })).code, 200);
  assert.equal(h.docs.get(sessionPath).live.startToken, undefined);
  h.device.status = 'revoked';
  assert.equal((await send()).code, 403);
  assert.equal(h.jobs.length, 1);
});
