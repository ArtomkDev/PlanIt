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

function harness({ status = 'active', deleted = false, results = [200], sandbox = true } = {}) {
  const session = { login: 500, pushToken: '1234', sandbox: true, authTime: 10, expiresAt: stamp(Date.now() + 60000) };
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
        assert.deepEqual([name, key, op, value], ['_internalWidgetSessions', 'scheduleIds', 'array-contains', 'college']);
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
    onDocumentWritten: (_, handler) => handler,
    getFirestore: () => ({
      doc: path => path === 'users/alex' ? user : path,
      getAll: async (...refs) => {
        assert.deepEqual(refs, ['deleted_accounts/alex', 'account_security/alex', 'devices/phone']);
        return [{ exists: deleted }, { data: () => ({}) }, { data: () => ({ status, lastLogin: stamp(500), platform: 'iOS' }) }];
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
    '\nglobalThis.handler = syncIosScheduleWidgets;', context);
  return {
    session, sent,
    invoke: (time = new Date().toISOString()) => context.handler({
      id: 'event-1', time, params: { userId: 'alex', scheduleId: 'college' },
    }),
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

test('a permanent rejection or stale retry cannot keep the push trigger running', async () => {
  const stale = harness();
  await stale.invoke(new Date(Date.now() - 16 * 60000).toISOString());
  assert.equal(stale.sent.length, 0);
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
