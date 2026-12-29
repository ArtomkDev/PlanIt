import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { importPKCS8, jwtVerify, SignJWT } from 'jose';
import { activeWidgetDevice } from '../src/iosWidgetCloud.js';

const source = readFileSync(new URL('../src/iosWidgetPush.js', import.meta.url), 'utf8');
const stamp = value => ({ toMillis: () => value });
const keys = new Map();
function makeKey(keyId) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  keys.set(keyId, publicKey);
  return { keyId, privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }) };
}
const sandboxKey = makeKey('dev');
const productionKey = makeKey('prod');

async function verifySignature(message, keyId) {
  const jwt = message.headers.authorization.replace(/^bearer /, '');
  const verified = await jwtVerify(jwt, keys.get(keyId), { issuer: 'team', algorithms: ['ES256'] });
  assert.equal(verified.protectedHeader.kid, keyId);
  assert.ok(verified.payload.iat > Date.now() / 1000 - 60);
}

function harness({ status = 'active', deleted = false, results = [200], sandbox = true, scheduleSync } = {}) {
  const session = { login: 500, scheduleIds: ['college'], pushToken: '1234', sandbox: true, authTime: 10, expiresAt: stamp(Date.now() + 60000) };
  const sent = [];
  const snapshot = {
    id: 'phone', updateTime: 1, data: () => session,
    ref: { update: async (patch, condition) => {
      assert.equal(condition.lastUpdateTime, 1);
      Object.assign(session, patch);
    } },
  };
  const user = {
    collection: name => ({
      doc: id => name + '/' + id,
      where: (key, op, value) => {
        assert.deepEqual([name, key, op, value], ['_internalWidgetSessions', 'scheduleIds', 'array-contains-any', ['college']]);
        return { get: async () => ({ docs: [snapshot] }) };
      },
    }),
  };
  const context = vm.createContext({
    activeWidgetDevice, setTimeout, clearTimeout,
    importPKCS8, SignJWT,
    process: { env: { WIDGET_APNS: JSON.stringify({
      teamId: 'team', sandbox: sandbox && sandboxKey, production: productionKey,
    }) } },
    FieldValue: { delete: () => null },
    getFirestore: () => ({
      doc: path => path === 'users/alex' ? user : path,
      getAll: async (...refs) => {
        assert.deepEqual(refs, ['deleted_accounts/alex', 'account_security/alex', 'devices/phone']);
        return [{ exists: deleted }, { data: () => ({}) }, { data: () => ({ status, lastLogin: stamp(500), platform: 'iOS', scheduleSync }) }];
      },
    }),
    connect: host => {
      const client = new EventEmitter();
      client.close = () => queueMicrotask(() => client.emit('close'));
      client.request = headers => {
        const stream = new EventEmitter();
        stream.setEncoding = () => {};
        stream.end = body => {
          sent.push({ host, headers, body });
          const code = results.shift();
          stream.emit('response', { ':status': code });
          if (code === 400) stream.emit('data', '{"reason":"BadDeviceToken"}');
          stream.emit('end');
        };
        return stream;
      };
      return client;
    },
  });
  vm.runInContext(source.replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '') +
    '\nglobalThis.handler = deliverIosWidgets; globalThis.live = sendClassPush;', context);
  return {
    session, sent, live: context.live,
    invoke: () => context.handler('alex', [{ id: 'college', version: 3 }], 'event-1'),
  };
}

test('APNs invalidation carries no schedule, collapses changes and skips a delivered event', async () => {
  const h = harness();
  await h.invoke();
  await h.invoke();
  assert.equal(h.sent.length, 1);
  const { host, headers, body } = h.sent[0];
  assert.equal(host, 'https://api.sandbox.push.apple.com');
  assert.equal(headers['apns-push-type'], 'widgets');
  assert.equal(headers['apns-topic'], 'com.artomk.planit.push-type.widgets');
  assert.equal(headers['apns-collapse-id'], 'planit-agenda');
  assert.deepEqual(JSON.parse(body), { aps: { 'content-changed': true } });
});

test('revoked devices and deleted accounts never receive pushes', async () => {
  for (const settings of [{ status: 'revoked' }, { deleted: true }]) {
    const h = harness(settings);
    await h.invoke();
    assert.equal(h.sent.length, 0);
  }
});

test('an applied version skips only the widget that follows the active schedule', async () => {
  const current = harness({ scheduleSync: { scheduleId: 'college', version: 3 } });
  await current.invoke();
  assert.equal(current.sent.length, 0);
  const pinned = harness({ scheduleSync: { scheduleId: 'other', version: 4 } });
  await pinned.invoke();
  assert.equal(pinned.sent.length, 1);
});

test('a permanent rejection cannot keep the push trigger running', async () => {
  const forbidden = harness({ results: [403] });
  await forbidden.invoke();
  assert.equal(forbidden.sent.length, 1);
  assert.ok(forbidden.session.pushToken);
});

test('distribution signatures fall back to production, invalid tokens expire and transient errors retry', async () => {
  const signed = harness({ results: [400, 200] });
  await signed.invoke();
  assert.equal(signed.sent[1].host, 'https://api.push.apple.com');
  await verifySignature(signed.sent[0], 'dev');
  await verifySignature(signed.sent[1], 'prod');
  assert.equal(signed.session.sandbox, false);
  const production = harness({ sandbox: false });
  await production.invoke();
  assert.equal(production.sent[0].host, 'https://api.push.apple.com');
  await verifySignature(production.sent[0], 'prod');
  const invalid = harness({ results: [410] });
  await invalid.invoke();
  assert.equal(invalid.session.pushToken, null);
  const transient = harness({ results: [503, 200] });
  await assert.rejects(transient.invoke(), /503/);
  await transient.invoke();
  assert.equal(transient.session.lastPushId, 'event-1');
});

test('ActivityKit uses its own APNs topic and retries a production-signed development token once', async () => {
  const h = harness({ results: [400, 200] });
  const aps = { event: 'start', timestamp: 100, 'stale-date': 300 };
  assert.equal(await h.live('abc', true, aps), true);
  assert.deepEqual(h.sent.map(m => m.host), ['https://api.sandbox.push.apple.com', 'https://api.push.apple.com']);
  const message = h.sent[1];
  assert.equal(message.headers['apns-topic'], 'com.artomk.planit.push-type.liveactivity');
  assert.equal(message.headers['apns-push-type'], 'liveactivity');
  assert.equal(message.headers['apns-priority'], '10');
  assert.equal(message.headers['apns-expiration'], '220');
  assert.deepEqual(JSON.parse(message.body), { aps });
});

test('class and break transitions get immediate delivery while ordinary edits stay low priority', async () => {
  const h = harness({ results: [200, 200, 200] });
  const update = { event: 'update', timestamp: 100, 'stale-date': 700 };
  for (const lesson of [{ kind: 'break' }, {}]) {
    await h.live('abc', true, { ...update, 'content-state': { lesson } });
  }
  await h.live('abc', true, { ...update, 'content-state': { lesson: {} }, alert: { sound: 'planit.wav' } });
  assert.deepEqual(h.sent.map(m => m.headers['apns-priority']), ['10', '5', '10']);
  assert.equal(JSON.parse(h.sent[0].body).aps.alert, undefined);
});
