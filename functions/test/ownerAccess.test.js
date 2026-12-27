import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import test from 'node:test';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { retirePublicId } from '../src/accountAccess.js';
import { configureOwner, handleOwnerAccess, ownerStage } from '../src/ownerAccess.js';

const apps = { web: 'web', ios: 'ios', android: 'android', fingerprints: [Array(32).fill('0A').join(':')] };
const origin = 'https://planit.example.org';
const ownId = 'AAAA-2222';
const targetId = 'BBBB-3333';
const ownerPath = '_internalAdministration/owner';
const userPath = '_internalAccounts/user';
const sha = value => createHash('sha256').update(value).digest();
const encode = value => Buffer.from(value).toString('base64url');

function testAuthenticator() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' });
  const cose = isoCBOR.encode(new Map([[1, 2], [3, -7], [-1, 1],
    [-2, Buffer.from(x, 'base64url')], [-3, Buffer.from(y, 'base64url')]]));
  const raw = randomBytes(32);
  return (options, userVerified = true, clientOrigin = origin, clientData = {}) => {
    const create = !!options.user;
    const client = Buffer.from(JSON.stringify({
      type: create ? 'webauthn.create' : 'webauthn.get', origin: clientOrigin, challenge: options.challenge, ...clientData,
    }));
    const flags = (create ? 0x41 : 1) | (userVerified ? 4 : 0);
    const header = Buffer.concat([sha(new URL(origin).hostname), Buffer.from([flags, 0, 0, 0, 0])]);
    const response = { clientDataJSON: encode(client) };
    if (create) {
      const auth = Buffer.concat([header, Buffer.alloc(17), Buffer.of(raw.length), raw, cose]);
      response.attestationObject = encode(isoCBOR.encode(new Map([
        ['fmt', 'none'], ['authData', auth], ['attStmt', new Map()],
      ])));
    } else {
      response.authenticatorData = encode(header);
      response.signature = encode(sign('sha256', Buffer.concat([header, sha(client)]), privateKey));
    }
    return { id: encode(raw), rawId: encode(raw), type: 'public-key', response };
  };
}

function fixture() {
  const data = new Map();
  for (const [uid, publicId] of [['owner', ownId], ['user', targetId]]) {
    data.set('_internalAccounts/' + uid, { publicId });
    data.set('_internalPublicIds/' + publicId, { uid });
  }
  const db = {
    doc: key => key,
    collection: name => ({
      doc: id => name + '/' + id,
      orderBy: (field, direction) => ({ limit: count => ({ name, field, direction, count }) }),
    }),
    runTransaction: async callback => {
      const next = structuredClone(data);
      let written = false;
      const write = (path, record) => { written = true; next.set(path, record); };
      const result = await callback({
        get: async path => {
          assert.equal(written, false, 'Firestore requires reads before writes');
          if (path.name === '_internalOwnerAudit') {
            assert.equal(path.field, 'at');
            assert.equal(path.direction, 'desc');
            const docs = [...next].filter(([key]) => key.startsWith(path.name + '/')).reverse()
              .slice(0, path.count).map(([key, value]) => ({ id: key.split('/')[1], data: () => value }));
            return { docs };
          }
          return { exists: next.has(path), data: () => structuredClone(next.get(path)) };
        },
        set: (path, record, options) => write(path, options?.merge ? { ...next.get(path), ...record } : record),
        create: (path, record) => { assert(!next.has(path)); write(path, record); },
        delete: path => { written = true; next.delete(path); },
        update: (path, patch) => {
          const record = next.get(path);
          for (const [key, value] of Object.entries(patch)) {
            if (key.startsWith('entitlements.')) (record.entitlements ??= {})[key.split('.')[1]] = value;
            else record[key] = value;
          }
          write(path, record);
        },
      });
      data.clear();
      for (const [key, value] of next) data.set(key, value);
      return result;
    },
  };
  const identity = {
    uid: 'owner', email_verified: true, firebase: { sign_in_provider: 'password' }, auth_time: Math.floor(Date.now() / 1000),
  };
  const bucket = {
    removed: [],
    tokens: {},
    file: path => ({
      delete: async () => { bucket.removed.push(path); },
      setMetadata: async ({ metadata }) => { bucket.tokens[path] = metadata.firebaseStorageDownloadTokens; },
      download: async () => { throw new Error('offline'); },
    }),
  };
  const call = async (body, claims = {}, headers = {}) => {
    const response = { status(code) { this.code = code; return this; }, json(value) { return { code: this.code ?? 200, ...value }; } };
    const request = { body, headers, get: name => ({ Origin: origin, Authorization: 'Bearer owner-token', 'X-Firebase-AppCheck': 'fresh', ...headers })[name] };
    return handleOwnerAccess(request, response, { db, bucket, origin, apps, salt: 'test',
      verifyIdentity: async () => ({ ...identity, ...claims }),
      verifyApp: async token => ({ appId: token === 'fresh' ? apps.web : token, alreadyConsumed: token === 'used' }),
    });
  };
  const authenticator = testAuthenticator();
  let ticket;
  const finish = credential => call({ action: 'finish', credential, ticket });
  const open = async () => {
    const result = await finish(authenticator((await call({ action: 'unlock' })).options));
    assert.equal(result.code, 200);
    ticket = result.ticket;
    return ticket;
  };
  const prepare = () => configureOwner(db, ownId, 'prepare', 'owner');
  const enroll = async () => {
    await prepare();
    const registration = authenticator((await call({ action: 'register' })).options);
    assert.equal((await finish(registration)).registered, true);
    const attestation = sha(registration.response.attestationObject).toString('hex').slice(0, 32);
    assert.equal(data.get(ownerPath).fingerprint, undefined);
    await assert.rejects(configureOwner(db, ownId, 'activate', attestation));
    const assertion = authenticator((await call({ action: 'confirmKey' })).options);
    assert.equal((await finish(assertion)).registered, true);
    return sha(assertion.response.signature).toString('hex').slice(0, 32);
  };
  const activate = async () => configureOwner(db, ownId, 'activate', await enroll());
  const action = async (action, publicId = targetId, parameters = {}) => {
    if (!ticket) await open();
    const first = await call({ action, publicId, ticket, ...parameters });
    return first.options ? finish(authenticator(first.options)) : first;
  };
  return { db, data, bucket, call, finish, prepare, enroll, activate, open, action, authenticator };
}

test('only a matching UID and console-pinned passkey can activate one owner', async () => {
  const { db, data, call, enroll } = fixture();
  await assert.rejects(configureOwner(db, ownId, 'prepare', 'user'));
  assert.equal((await call({ action: 'register' })).code, 403);
  const fingerprint = await enroll();
  assert.equal(ownerStage(data.get(ownerPath), 'owner', ownId), 'pending');
  assert.equal(ownerStage(data.get(ownerPath), 'user', ownId), null);
  await assert.rejects(configureOwner(db, targetId, 'prepare', 'user'));
  await assert.rejects(configureOwner(db, ownId, 'activate', 'wrong'));
  await assert.rejects(configureOwner(db, ownId, 'activate', fingerprint, Date.now() + 1000000));
  assert.equal((await call({ action: 'unlock' })).code, 403);
  await configureOwner(db, ownId, 'activate', fingerprint);
  assert.equal(ownerStage(data.get(ownerPath), 'owner', ownId), 'active');
  assert.equal((await call({ action: 'register' })).code, 403);
  await retirePublicId(db, 'owner');
  assert(!data.has(ownerPath));
});

test('non-owner, restored, unverified, revoked and untrusted clients never receive a challenge', async () => {
  const { data, call, activate } = fixture();
  await activate();
  const request = { action: 'unlock' };
  for (const claims of [
    { uid: 'user' }, { email_verified: false }, { email_verified: 'true' }, { restoreAuthTime: 1 },
    { firebase: { sign_in_provider: 'custom' } }, { firebase: { sign_in_provider: 'anonymous' } },
    { firebase: { sign_in_provider: 'password', tenant: 'another' } }, { firebase: undefined },
  ]) {
    assert.equal((await call(request, claims)).code, 403);
  }
  for (const headers of [{ Origin: 'https://elsewhere.example' }, { 'X-Firebase-AppCheck': '' }, { 'X-Firebase-AppCheck': 'used' }]) {
    assert.equal((await call(request, {}, headers)).code, 403);
  }
  for (const body of [{ action: 'delete', publicId: targetId }, { ...request, uid: 'owner' },
    { ...request, publicId: [targetId] }, { ...request, admin: true }, { ...request, publicId: '../path' }]) {
    assert.equal((await call(body)).code, 400);
  }
  data.set('account_security/owner', { restrictedUntil: Date.now() + 60_000 });
  assert.equal((await call(request)).code, 403);
  data.set('account_security/owner', { minAuthTime: Math.floor(Date.now() / 1000) + 60 });
  assert.equal((await call(request)).code, 403);
  assert.equal(data.get(ownerPath).pending, undefined);
});

test('a reviewed ID, live challenge and verified signature are mandatory even after console activation', async () => {
  const { data, db, call, finish, authenticator, activate, open, action } = fixture();
  await activate();
  const get = () => call({ action: 'unlock' });
  const { options } = await get();
  assert.equal((await finish(authenticator(options, false))).code, 403);
  assert.equal(data.get(ownerPath).pending, undefined);
  assert.equal((await finish(authenticator(options))).code, 403);
  const second = (await get()).options;
  assert.equal((await finish(testAuthenticator()(second))).code, 403);
  const third = (await get()).options;
  data.get(ownerPath).pending.expiresAt = Date.now() - 1;
  assert.equal((await finish(authenticator(third))).code, 403);
  const ticket = await open();
  assert.equal((await action('grant')).code, 409);
  assert.equal((await action('status')).status.unlimited, false);
  assert.equal((await action('grant', ownId)).code, 409);
  const grant = await call({ action: 'grant', publicId: targetId, ticket });
  await configureOwner(db, ownId, 'disable');
  assert.equal((await finish(authenticator(grant.options))).code, 403);
  assert.equal(data.get(userPath).entitlements, undefined);
});

test('individual changes preserve unrelated state, reject self-lockout and respect the daily cap', async () => {
  const { data, activate, action } = fixture();
  await activate();
  data.set('account_security/user', { minAuthTime: 42 });
  assert.equal((await action('status', ownId)).code, 200);
  assert.equal((await action('restrict', ownId)).code, 403);
  assert.equal((await action('status')).code, 200);
  assert.equal((await action('grant')).status.unlimited, true);
  assert.equal((await action('revoke')).status.unlimited, false);
  assert.ok((await action('bonus')).status.bonusUntil > Date.now());
  assert.equal((await action('removeBonus')).status.bonusUntil, 0);
  assert.ok((await action('restrict')).status.restrictedUntil > Date.now());
  assert.equal((await action('restore')).status.restrictedUntil, 0);
  assert.equal(data.get('account_security/user').minAuthTime, 42);
  assert.equal(data.get(ownerPath).history.length, 6);
  data.get(ownerPath).attempts = [];
  data.get(ownerPath).history = Array(10).fill({ action: 'grant', at: Date.now() });
  assert.equal((await action('grant')).code, 429);
  assert.equal(data.get(userPath).entitlements.unlimitedRecognition, false);
});

test('reported photos are reviewed, removed and blocked only through signed owner changes', async () => {
  const { data, bucket, activate, action } = fixture();
  await activate();
  const path = 'avatars/user/00000000-0000-4000-8000-000000000000.jpg';
  const url = 'https://firebasestorage.googleapis.com/v0/b/test/o/x?alt=media&token=old';
  data.set('_internalAvatars/user', { path, url, hidden: true, reporters: ['a', 'b', 'c'], reportCount: 3 });
  assert.equal((await action('removeAvatar')).code, 409);
  const { status } = await action('status');
  assert.deepEqual([status.avatarPhoto, status.avatarHidden, status.avatarReports, status.avatarBlocked], [true, true, 3, false]);
  assert.equal(status.avatarPreview, '');
  assert.equal((await action('unblockAvatar')).code, 403);
  await action('status');
  const restored = await action('dismissAvatarReports');
  assert.equal(restored.status.avatarHidden, false);
  assert.equal(data.get('account_profiles/user').photoURL, url.replace('old', bucket.tokens[path]));
  assert.equal((await action('blockAvatar')).status.avatarBlocked, true);
  assert.deepEqual(bucket.removed, [path]);
  assert.deepEqual(data.get('account_profiles/user'), { photoURL: '', avatarBlocked: true });
  assert.equal((await action('unblockAvatar')).status.avatarBlocked, false);
  assert.deepEqual(data.get('_internalAccounts/user').accessHistory.map(entry => entry.action),
    ['dismissAvatarReports', 'blockAvatar', 'unblockAvatar']);
});

test('manual Premium can be set, extended, made permanent, replaced and revoked independently', async t => {
  const now = 1800000000000;
  t.mock.method(Date, 'now', () => now);
  const { data, activate, action } = fixture();
  await activate();
  const rights = { unlimitedRecognition: true, futurePurchase: 'untouched' };
  data.get(userPath).entitlements = { ...rights };
  const premium = (actionName, days) => action(actionName, targetId, { days });
  assert.equal((await premium('setPremium', 7)).code, 409);
  assert.equal((await action('status')).status.premiumUntil, 0);
  assert.equal((await premium('setPremium', 7)).status.premiumUntil, now + 7 * 86400000);
  assert.equal(data.get(userPath).manualStartedAt, now);
  const welcome = data.get(userPath).orbitWelcome.id;
  assert.ok(welcome);
  assert.equal((await premium('extendPremium', 30)).status.premiumUntil, now + 37 * 86400000);
  assert.equal((await action('lifetime')).status.premiumUntil, 'lifetime');
  assert.equal(data.get(userPath).orbitWelcome.id, welcome);
  assert.equal((await premium('extendPremium', 1)).code, 409);
  assert.equal((await premium('setPremium', 1)).status.premiumUntil, now + 86400000);
  const result = (await action('removePremium')).status;
  assert.equal(result.premiumUntil, 0);
  assert.equal(data.get(userPath).manualStartedAt, null);
  assert.equal(result.unlimited, true);
  assert.deepEqual(result.history.map(item => item.action),
    ['removePremium', 'setPremium', 'lifetime', 'extendPremium', 'setPremium']);
  assert.equal(result.history[3].days, 30);
  assert.deepEqual(data.get(userPath).entitlements, { ...rights, manualPremiumUntil: 0 });
  assert.deepEqual(data.get('account_security/user'), { minAuthTime: 0, accessRevision: 5 });
});

test('gifted Orbit days wait for paid access to end and lifetime access leaves renewal intact', async t => {
  const now = 1800000000000;
  const day = 86400000;
  t.mock.method(Date, 'now', () => now);
  const { data, activate, action } = fixture();
  await activate();
  const subscriptionUntil = now + 20 * day;
  const paid = { subscriptionUntil, subscriptionStore: 'play_store', renewing: true };
  data.get(userPath).entitlements = { ...paid };
  const grant = (name, days) => action(name, targetId, { days });
  assert.equal((await action('status')).status.premiumUntil, 0);
  assert.equal((await grant('setPremium', 30)).status.premiumUntil, subscriptionUntil + 30 * day);
  assert.equal(data.get(userPath).manualStartedAt, subscriptionUntil);
  assert.deepEqual(data.get(userPath).entitlements, { ...paid, manualPremiumUntil: subscriptionUntil + 30 * day });
  assert.equal((await grant('extendPremium', 7)).status.premiumUntil, subscriptionUntil + 37 * day);
  assert.equal((await grant('setPremium', 5)).status.premiumUntil, subscriptionUntil + 5 * day);
  assert.equal((await action('lifetime')).status.premiumUntil, 'lifetime');
  assert.equal(data.get(userPath).manualStartedAt, now);
  assert.deepEqual(data.get(userPath).entitlements, { ...paid, manualPremiumUntil: 'lifetime' });
  assert.equal((await action('removePremium')).status.premiumUntil, 0);
  assert.equal(data.get(userPath).manualStartedAt, null);
  assert.deepEqual(data.get(userPath).entitlements, { ...paid, manualPremiumUntil: 0 });
  assert.equal(data.get(userPath).orbitWelcome, undefined);
});

test('remaining paid time with renewal off does not count toward the Orbit grant limit', async t => {
  const now = 1800000000000;
  const day = 86400000;
  t.mock.method(Date, 'now', () => now);
  const { data, activate, action } = fixture();
  await activate();
  const subscriptionUntil = now + 10 * day;
  const paid = { subscriptionUntil, subscriptionStore: 'paddle', renewing: false };
  data.get(userPath).entitlements = { ...paid };
  await action('status');
  const grant = await action('setPremium', targetId, { days: 36499 });
  assert.equal(grant.status.premiumUntil, subscriptionUntil + 36499 * day);
  const extend = () => action('extendPremium', targetId, { days: 1 });
  assert.equal((await extend()).status.premiumUntil, subscriptionUntil + 36500 * day);
  assert.equal((await extend()).error, 'premium_duration');
  assert.equal(data.get(userPath).manualStartedAt, subscriptionUntil);
  assert.deepEqual(data.get(userPath).entitlements, { ...paid, manualPremiumUntil: subscriptionUntil + 36500 * day });
});

test('durations are validated and bound to the signed operation, and concurrent or expired grants require review', async t => {
  let now = 1800000000000;
  t.mock.method(Date, 'now', () => now);
  const { data, activate, open, call, authenticator, finish, action } = fixture();
  await activate();
  const grant = { action: 'setPremium', publicId: targetId, ticket: await open() };
  for (const days of [undefined, null, 0, -1, 0.5, 36501, 'lifetime', '30', true]) {
    assert.equal((await call({ ...grant, days })).code, 400);
  }
  assert.equal((await call({ ...grant, action: 'lifetime', days: 7 })).code, 400);
  assert.equal((await call({ ...grant, days: 2 }, { uid: 'user' })).code, 403);
  await action('status');
  const credential = authenticator((await call({ ...grant, days: 2 })).options);
  assert.equal((await call({ action: 'finish', days: 30, credential, ticket: grant.ticket })).code, 400);
  assert.equal((await finish(credential)).status.premiumUntil, now + 2 * 86400000);
  const remove = authenticator((await call({ action: 'removePremium', publicId: targetId, ticket: grant.ticket })).options);
  data.get(userPath).entitlements.manualPremiumUntil = now + 500;
  assert.equal((await finish(remove)).error, 'review_required');
  await action('status');
  now += 500;
  assert.equal((await action('extendPremium', targetId, { days: 7 })).error, 'review_required');
  assert.equal((await action('status')).status.premiumUntil, 0);
});

test('a custom daily bonus is bounded, recorded and cannot stack', async () => {
  const { action, activate, data } = fixture();
  await activate();
  await action('status');
  for (const count of [0, -1, 11, '3', 1.1]) assert.equal((await action('bonus', targetId, { count })).code, 400);
  const { status } = await action('bonus', targetId, { count: 8 });
  assert.equal(status.bonusCount, 8);
  assert.equal(status.history[0].count, 8);
  assert.equal((await action('bonus')).code, 403);
  assert.equal(data.get(userPath).entitlements.recognitionBonusCount, 8);
  assert.equal((await action('removeBonus')).status.bonusCount, 0);
});

test('only the originally registered key can replace a lost fingerprint, and console activation remains mandatory', async () => {
  const { db, data, call, finish, enroll, authenticator, action } = fixture();
  const original = await enroll();
  const { options } = await call({ action: 'confirmKey' });
  assert.equal((await finish(testAuthenticator()(options))).code, 403);
  assert.equal(data.get(ownerPath).fingerprint, original);
  const proof = authenticator((await call({ action: 'confirmKey' })).options);
  assert.deepEqual(await finish(proof), { code: 200, registered: true });
  assert.equal((await finish(proof)).code, 403);
  assert.equal((await call({ action: 'unlock' })).code, 403);
  await assert.rejects(configureOwner(db, ownId, 'activate', original));
  await configureOwner(db, ownId, 'activate', sha(proof.response.signature).toString('hex').slice(0, 32));
  assert.equal((await call({ action: 'confirmKey' })).code, 403);
  assert.equal((await action('status')).code, 200);
});

test('a ticket permits lookups on the same client, while changes still require fresh signatures', async () => {
  const { activate, data, call, finish, authenticator } = fixture();
  await activate();
  const open = async () => finish(authenticator((await call({ action: 'unlock' })).options));
  const { ticket } = await open();
  assert.equal(ticket.length, 43);
  assert(!JSON.stringify(data.get(ownerPath)).includes(ticket));
  const lookup = { action: 'status', publicId: targetId, ticket };
  assert.equal((await call(lookup)).status.publicId, targetId);
  assert.equal((await call({ action: 'status', publicId: targetId })).code, 400);
  assert.equal((await call({ action: 'lifetime', publicId: targetId })).code, 400);
  const change = await call({ ...lookup, action: 'lifetime' });
  assert.ok(change.options);
  assert.equal(data.get(userPath).entitlements, undefined);
  assert.equal((await call(lookup, { auth_time: 1 })).error, 'recent_sign_in');
  assert.equal((await call(lookup, {}, { Authorization: 'Bearer other-token' })).error, 'locked');
  assert.equal((await call(lookup, {}, { Origin: undefined, 'X-Firebase-AppCheck': 'ios' })).error, 'locked');
  await open();
  assert.equal((await call(lookup)).error, 'locked');
  assert.equal((await call({ action: 'finish', ticket, credential: authenticator(change.options) })).code, 403);
  const last = await open();
  data.get(ownerPath).lookup.expiresAt = Date.now();
  assert.equal((await call({ ...lookup, ticket: last.ticket })).error, 'locked');
});

test('the same verified token and ticket must authorize the reviewed change all the way through commit', async () => {
  const { activate, data, call, action, open, authenticator } = fixture();
  await activate();
  const ticket = await open();
  await action('status');
  const grant = { action: 'grant', publicId: targetId, ticket };
  const other = { Authorization: 'Bearer second-token' };
  assert.equal((await call(grant, {}, other)).error, 'locked');
  const { options } = await call(grant);
  const saved = JSON.stringify(data.get(ownerPath));
  assert.ok(!saved.includes(ticket));
  assert.ok(!saved.includes('owner-token'));
  const credential = authenticator(options);
  const finish = { action: 'finish', credential, ticket };
  assert.equal((await call(finish, {}, other)).error, 'verification');
  assert.equal((await call({ action: 'finish', credential })).error, 'locked');
  assert.equal((await call({ ...finish, ticket: encode(randomBytes(32)) })).error, 'locked');
  assert.equal(data.get(userPath).entitlements, undefined);
  assert.equal((await call(finish)).status.unlimited, true);
  assert.equal((await call(finish)).code, 403);
  assert.equal(data.get(userPath).accessHistory.length, 1);
});

test('locking invalidates pending writes and lookups, and a late lock cannot close a newer session', async () => {
  const { activate, data, call, action, open, authenticator } = fixture();
  await activate();
  const ticket = await open();
  await action('status');
  const { options } = await call({ action: 'grant', publicId: targetId, ticket });
  const lock = { action: 'lock', ticket };
  assert.equal((await call(lock)).locked, true);
  for (const key of ['lookup', 'pending', 'review']) assert.equal(data.get(ownerPath)[key], undefined);
  assert.equal((await call({ action: 'finish', credential: authenticator(options), ticket })).code, 403);
  assert.equal((await action('status')).error, 'locked');
  await open();
  assert.equal((await call(lock)).error, 'locked');
  assert.equal((await action('status')).status.unlimited, false);
});

test('failed write verification closes the panel and cannot be retried with the same signed challenge', async () => {
  const { activate, data, call, action, open, authenticator } = fixture();
  await activate();
  const ticket = await open();
  await action('status');
  const { options } = await call({ action: 'grant', publicId: targetId, ticket });
  const finish = credential => call({ action: 'finish', credential, ticket });
  assert.equal((await finish(authenticator(options, false))).error, 'verification');
  assert.equal((await finish(authenticator(options))).code, 403);
  assert.equal((await action('status')).error, 'locked');
  assert.equal(data.get(userPath).entitlements, undefined);
  assert.equal(data.get(ownerPath).review, undefined);
});

test('failed passkey attempts share the rolling challenge limit', async t => {
  let now = 1800000000000;
  t.mock.method(Date, 'now', () => now);
  const { activate, call, finish, authenticator } = fixture();
  await activate();
  for (let i = 0; i < 10; i++) {
    const { options } = await call({ action: 'unlock' });
    assert.equal((await finish(authenticator(options, false))).error, 'verification');
  }
  assert.equal((await call({ action: 'unlock' })).code, 429);
  now += 60_000;
  assert.ok((await call({ action: 'unlock' })).options);
});

test('sign-in expiry bounds the ticket, review and signature even if the panel opened late', async t => {
  let now = 1800000000000;
  t.mock.method(Date, 'now', () => now);
  const { activate, data, call, open, action, authenticator } = fixture();
  await activate();
  const deadline = now + 300000;
  assert.equal((await call({ action: 'unlock' }, { auth_time: now / 1000 + 1 })).code, 401);
  now = deadline - 1000;
  const ticket = await open();
  assert.equal(data.get(ownerPath).lookup.expiresAt, deadline);
  assert.equal((await action('status')).status.reviewUntil, deadline);
  const grant = await call({ action: 'grant', publicId: targetId, ticket });
  assert.equal(data.get(ownerPath).pending.expiresAt, deadline);
  now = deadline;
  assert.equal((await call({ action: 'finish', ticket, credential: authenticator(grant.options) })).code, 401);
  assert.equal((await action('status')).code, 401);
  assert.equal((await call({ action: 'unlock' })).code, 401);
  assert.equal(data.get(userPath).entitlements, undefined);
});

test('unexpected frame origins, a mismatched user handle and invalid signatures consume their challenge', async () => {
  const { activate, data, call, finish, authenticator } = fixture();
  await activate();
  const handle = data.get(ownerPath).key.userHandle;
  assert.ok(handle);
  const get = async () => (await call({ action: 'unlock' })).options;
  for (const client of [{ crossOrigin: true }, { topOrigin: origin }, { topOrigin: '' }]) {
    const options = await get();
    assert.equal((await finish(authenticator(options, true, origin, client))).error, 'verification');
    assert.equal((await finish(authenticator(options))).code, 403);
  }
  for (const change of [{ userHandle: 'other' }, { signature: encode(randomBytes(64)) }]) {
    const options = await get();
    const credential = authenticator(options);
    Object.assign(credential.response, change);
    assert.equal((await finish(credential)).error, 'verification');
    assert.equal(data.get(ownerPath).pending, undefined);
    assert.equal((await finish(authenticator(options))).code, 403);
  }
  const valid = authenticator(await get());
  valid.response.userHandle = handle;
  assert.ok((await finish(valid)).ticket);
});

test('native passkeys bind the project app, signing origin and challenge to the same client', async () => {
  const { activate, call, authenticator } = fixture();
  await activate();
  const android = 'android:apk-key-hash:' + Buffer.alloc(32, 10).toString('base64url');
  const native = (appId, body) => call(body, {}, { Origin: undefined, 'X-Firebase-AppCheck': appId });
  const unlock = { action: 'unlock' };
  for (const app of ['fresh', 'unregistered']) assert.equal((await native(app, unlock)).code, 403);
  assert.equal((await call(unlock, {}, { 'X-Firebase-AppCheck': 'ios' })).code, 403);
  for (const [app, client] of [['ios', origin], ['android', android]]) {
    const challenge = async value => {
      const { options } = await native(app, unlock);
      return { action: 'finish', credential: authenticator(options, true, value) };
    };
    const invalid = await challenge(app === 'ios' ? android : origin);
    assert.equal((await call(invalid)).code, 403);
    assert.equal((await native(app, invalid)).code, 403);
    assert.equal((await native(app, await challenge(android + 'x'))).code, 403);
    const { ticket } = await native(app, await challenge(client));
    assert.ok(ticket);
    assert.equal((await native(app, { action: 'status', ticket, publicId: targetId })).status.publicId, targetId);
    const change = await native(app, { action: 'setPremium', publicId: targetId, ticket, days: 40 });
    const result = await native(app, { action: 'finish', ticket, credential: authenticator(change.options, true, client) });
    assert.ok(result.status.premiumUntil > Date.now());
  }
});

test('Orbit members require an unlocked owner session and a valid public cursor', async () => {
  const { call, activate, open } = fixture();
  await activate();
  assert.equal((await call({ action: 'members' })).code, 400);
  const request = { action: 'members', ticket: await open() };
  assert.equal((await call(request, { uid: 'user' })).code, 403);
  assert.equal((await call({ ...request, cursor: { source: 'other', publicId: targetId } })).code, 400);
  assert.equal((await call({ ...request, cursor: { source: 'manual', publicId: 'private-uid' } })).code, 400);
  assert.equal((await call(request, {}, { Authorization: 'Bearer other-session' })).error, 'locked');
  await call({ ...request, action: 'lock' });
  assert.equal((await call(request)).error, 'locked');
});

test('assistant limits require an unlocked owner and signed challenge bound to the exact settings', async () => {
  const { data, call, activate, open, finish, authenticator } = fixture();
  const settings = '_internalTaskAssistant/settings';
  data.set(settings, { enabled: false });
  await activate();
  assert.equal((await call({ action: 'metrics' })).code, 400);
  const ticket = await open();
  const body = { action: 'setLimits', free: 2, premium: 24, dailyLimitMicros: 250000, ticket };
  assert.equal((await call({ ...body, free: 0 })).code, 400);
  assert.equal((await call({ ...body, premium: 101 })).code, 400);
  assert.equal((await call({ ...body, dailyLimitMicros: -1 })).code, 400);
  const challenge = await call(body);
  assert.deepEqual(data.get(settings), { enabled: false });
  const credential = authenticator(challenge.options);
  assert.equal((await call({ action: 'finish', credential, ticket, free: 10 })).code, 400);
  assert.equal((await finish(credential)).updated, true);
  assert.deepEqual(data.get(settings).limits, { free: 2, premium: 24 });
  assert.equal(data.get(settings).enabled, false);
  assert.equal(data.get(settings).dailyLimitMicros, 250000);
  assert.equal((await finish(credential)).code, 403);
});

test('account quota reset is Dev-only and leaves project budget and other users untouched', async t => {
  const { assistantAccountKey } = await import('../src/premiumMetrics.js');
  const saved = process.env.GCLOUD_PROJECT;
  t.after(() => {
    if (saved === undefined) delete process.env.GCLOUD_PROJECT;
    else process.env.GCLOUD_PROJECT = saved;
  });
  for (const project of ['planit-hub', 'planitflow-dev']) {
    process.env.GCLOUD_PROJECT = project;
    const { data, activate, action } = fixture();
    await activate();
    const key = '_internalTaskAssistant/' + assistantAccountKey('user', 'test');
    const budget = '_internalTaskAssistant/budget';
    data.set(key, { premium: { used: 25 } });
    data.set(budget, { used: 90 });
    await action('status');
    assert.equal((await action('resetAssistant')).code, project === 'planitflow-dev' ? 200 : 403);
    assert.equal(data.has(key), project !== 'planitflow-dev');
    assert.deepEqual(data.get(budget), { used: 90 });
  }
});

const auditEntries = data => [...data].filter(([path]) => path.startsWith('_internalOwnerAudit/')).map(([, entry]) => entry);

test('owner audit links challenges to changes, uses verified identity and excludes secrets and injected fields', async () => {
  const { activate, open, call, data, authenticator } = fixture();
  await activate();
  const ticket = await open();
  const client = {
    deviceId: 'installation-00001', os: 'iOS', osVersion: '26', osBuild: '23A', version: '0.3.2',
    model: 'iPhone\n15', build: '9', uid: 'fake', platform: 'android', ip: 'fake', token: 'secret',
  };
  const headers = {
    'x-forwarded-for': '192.0.2.2, 203.0.113.7', 'X-PlanIt-Client': encodeURIComponent(JSON.stringify(client)),
    'User-Agent': 'test-agent',
  };
  assert.equal((await call({ action: 'status', publicId: targetId, ticket }, {}, headers)).code, 200);
  const { options } = await call({ action: 'setPremium', days: 7, publicId: targetId, ticket });
  const credential = authenticator(options);
  const result = await call({ action: 'finish', ticket, credential }, {}, headers);
  assert.equal(result.code, 200);
  const entries = auditEntries(data);
  const entry = entries.at(-1);
  assert.equal(entry.action, 'setPremium');
  assert.equal(entry.outcome, 'success');
  assert.equal(entry.days, 7);
  assert.equal(entry.before.premiumUntil, 0);
  assert.equal(entry.after.premiumUntil, result.status.premiumUntil);
  assert.equal(entry.publicId, targetId);
  assert.equal(entry.ownerId, ownId);
  assert.equal(entry.uid, 'owner');
  assert.equal(entry.ip, '203.0.113.7');
  assert.equal(entry.platform, 'web');
  assert.equal(entry.client.model, 'iPhone15');
  assert.equal(entry.client.osBuild, '23A');
  assert.equal(entry.client.build, '9');
  assert.equal(entry.client.deviceId, client.deviceId);
  assert.equal(entry.startedBy, entries.at(-2).requestId);
  assert.equal(entries.at(-2).outcome, 'challenge');
  assert.equal(entry.sessionId, entries.at(-3).sessionId);
  assert.equal(entries.at(-3).action, 'status');
  for (const secret of [ticket, 'owner-token', credential.id, credential.response.signature, options.challenge,
    'secret', 'fake', data.get(ownerPath).lookup.binding, data.get(ownerPath).key.publicKey]) {
    assert.ok(!JSON.stringify(entries).includes(secret));
  }
});

test('reading the audit is itself audited, requires the current owner ticket and cannot modify events', async () => {
  const { activate, open, call, data, db } = fixture();
  await activate();
  const ticket = await open();
  const read = { action: 'audit', ticket };
  assert.equal((await call({ action: 'audit' })).code, 400);
  assert.equal((await call(read, { uid: 'user' })).code, 403);
  assert.equal((await call({ ...read, cursor: '../owner' })).code, 400);
  assert.equal((await call({ ...read, action: 'deleteAudit' })).code, 400);
  const records = auditEntries(data);
  const { audit } = await call(read);
  assert.ok(audit.items.some(item => item.uid === 'user' && item.outcome === 'denied'));
  assert.equal(auditEntries(data).at(-1).action, 'audit');
  assert.equal(auditEntries(data).at(-1).outcome, 'success');
  await assert.rejects(configureOwner(db, targetId, 'prepare', 'user'));
  assert.equal((await call({ action: 'lock', ticket })).code, 200);
  assert.equal((await call(read)).error, 'locked');
  await configureOwner(db, ownId, 'disable');
  await configureOwner(db, targetId, 'prepare', 'user');
  assert.equal((await call(read)).code, 403);
  assert.equal((await call(read, { uid: 'user' })).code, 403);
  await retirePublicId(db, 'user');
  assert.equal(auditEntries(data).at(-1).action, 'retire');
  assert.deepEqual(auditEntries(data).slice(0, records.length), records);
});

test('an audit write failure rolls back a signed entitlement change', async t => {
  const { activate, open, call, data, db, action, authenticator } = fixture();
  await activate();
  const ticket = await open();
  await action('status');
  const { options } = await call({ action: 'grant', ticket, publicId: targetId });
  const transaction = db.runTransaction;
  t.mock.method(db, 'runTransaction', callback => transaction(tx => callback({
    ...tx, create: (key, record) => {
      if (key.startsWith('_internalOwnerAudit/') && record.outcome === 'success') throw new Error('offline');
      tx.create(key, record);
    },
  })));
  const result = await call({ action: 'finish', ticket, credential: authenticator(options) });
  assert.equal(result.code, 503);
  assert.equal(data.get(userPath).entitlements, undefined);
  assert.equal(data.get(userPath).accessHistory, undefined);
  assert.equal(auditEntries(data).at(-1).outcome, 'failure');
});

test('failed passkey responses retain intent and native platform without trusting client metadata', async () => {
  const { activate, call, data, authenticator } = fixture();
  await activate();
  const headers = { Origin: undefined, 'X-Firebase-AppCheck': 'ios', 'X-PlanIt-Client': '%invalid' };
  const { options } = await call({ action: 'unlock' }, {}, headers);
  const result = await call({ action: 'finish', credential: authenticator(options, false) }, {}, headers);
  assert.equal(result.code, 403);
  const event = auditEntries(data).at(-1);
  assert.equal(event.action, 'unlock');
  assert.equal(event.reason, 'verification');
  assert.equal(event.platform, 'ios');
  assert.deepEqual(event.client, {});
  assert.equal(event.outcome, 'denied');
});

test('a second unlock replaces the session, and a list in flight cannot outlive that binding', async () => {
  const { activate, db, data, open, call } = fixture();
  await activate();
  const first = await open();
  const second = await open();
  assert.equal((await call({ action: 'audit', ticket: first })).error, 'locked');
  const request = { action: 'avatarReports', ticket: second };
  let invalidate = false;
  db.collection = name => {
    assert.equal(name, '_internalAvatars');
    const query = {
      where: () => query, orderBy: () => query, limit: () => query,
      get: async () => {
        if (invalidate) await configureOwner(db, ownId, 'disable');
        return { docs: [] };
      },
    };
    return query;
  };
  assert.deepEqual((await call(request)).avatarReports, []);
  assert.deepEqual(auditEntries(data).slice(-2).map(entry => entry.outcome), ['authorized', 'success']);
  invalidate = true;
  const result = await call(request);
  assert.equal(result.code, 403);
  assert.equal(result.avatarReports, undefined);
  assert.equal(auditEntries(data).at(-1).outcome, 'postFailure');
});
