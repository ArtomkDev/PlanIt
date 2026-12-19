import assert from 'node:assert/strict';
import test from 'node:test';
import { updateAttachmentGrant } from '../src/attachmentQuota.js';

const MIB = 1024 * 1024;
const prefix = 'users/user/attachments/';
const identity = { uid: 'user', email_verified: true, auth_time: 100 };
const path = id => prefix + id + '/revision/Лекція 1.pdf';

function setup(entitlements, files = []) {
  const security = 'account_security/user';
  const records = new Map([['_internalAccounts/user', { entitlements }]]);
  const db = {
    doc: name => name,
    runTransaction: callback => callback({
      get: async name => ({ exists: records.has(name), data: () => records.get(name) }),
      create(name, value) {
        assert.equal(records.has(name), false);
        records.set(name, value);
      },
      update(name, patch) {
        assert.ok(records.has(name));
        records.set(name, { ...records.get(name), ...patch });
      },
    }),
  };
  const bucket = {
    async getFiles(query) {
      assert.equal(query.prefix, prefix);
      const index = query.pageToken || 0;
      const next = files.length > index + 1 ? { ...query, pageToken: index + 1 } : null;
      return [files.slice(index, index + 1), next];
    },
  };
  const reserve = (id, size) => updateAttachmentGrant(db, bucket, identity, { action: 'reserve', path: path(id), size });
  const release = id => updateAttachmentGrant(db, bucket, identity, { action: 'release', path: path(id) });
  const pending = () => records.get(security)?.uploads ?? {};
  return { db, bucket, records, pending, reserve, release, security };
}

test('legacy files, concurrent reservations, and completed uploads consume the free quota exactly once', async () => {
  const files = [{ name: prefix + 'legacy', size: String(13 * MIB) }];
  const { records, pending, reserve, release, security } = setup({}, files);
  records.set(security, { minAuthTime: 98, restrictedUntil: 1 });
  assert.deepEqual(await reserve('a', 6 * MIB), { ok: true });
  assert.equal((await reserve('b', MIB + 1)).error, 'storage_limit_reached');
  files.push({ name: path('a'), size: String(6 * MIB) });
  assert.deepEqual(await reserve('b', MIB), { ok: true });
  assert.equal(Object.keys(pending()).length, 1);
  assert.match(Object.keys(pending())[0], /^[A-F0-9]{64}$/);
  assert.equal((await reserve('c', 1)).error, 'storage_limit_reached');
  await release('b');
  await release('b');
  assert.deepEqual(records.get(security), { minAuthTime: 98, restrictedUntil: 1, uploads: {} });
  assert.deepEqual(await reserve('old.id', MIB), { ok: true });
});

test('a retried upload does not reserve its size twice, extend its grant or bypass the pending limit', async t => {
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { reserve, pending } = setup({});
  for (let i = 0; i < 20; i++) assert.deepEqual(await reserve(String(i), MIB), { ok: true });
  const before = structuredClone(pending());
  Date.now.mock.mockImplementation(() => now + 1000);
  assert.deepEqual(await reserve('0', MIB), { ok: true });
  assert.deepEqual(await reserve('0', MIB - 1), { error: 'invalid_request' });
  assert.deepEqual(await reserve('extra', 1), { error: 'storage_limit_reached', limit: 20 * MIB });
  assert.deepEqual(pending(), before);
});

test('a previously granted retry must fit the current allowance after a refund', async () => {
  const rights = { subscriptionUntil: Date.now() + 60000 };
  const { reserve, pending } = setup(rights, [{ name: prefix + 'legacy', size: 20 * MIB }]);
  assert.deepEqual(await reserve('retry', MIB), { ok: true });
  rights.subscriptionUntil = 0;
  assert.deepEqual(await reserve('retry', MIB), { error: 'storage_limit_reached', limit: 20 * MIB });
  assert.deepEqual(pending(), {});
});

test('premium storage grants up to 500 MiB including pending files, with a 20 MiB per-file ceiling', async () => {
  const until = Date.now() + 30000;
  for (const entitlements of [{ subscriptionUntil: until }, { trialUntil: until }, { manualPremiumUntil: 'lifetime' }]) {
    const files = [{ name: prefix + 'existing', size: String(480 * MIB) }];
    const { reserve, pending } = setup(entitlements, files);
    assert.equal((await reserve('big', 20 * MIB + 1)).error, 'invalid_request');
    assert.deepEqual(await reserve('last', 20 * MIB), { ok: true });
    assert.deepEqual(await reserve('more', 1), { error: 'storage_limit_reached', limit: 500 * MIB });
    if (!entitlements.manualPremiumUntil) assert.equal(Object.values(pending())[0].until, until);
  }
});

test('expiry preserves existing files and allows new uploads once capacity is available again', async () => {
  const files = [{ name: prefix + 'legacy', size: String(250 * MIB) }];
  const { records, security, reserve } = setup({ subscriptionUntil: Date.now() - 1 }, files);
  records.set(security, { minAuthTime: 0, uploads: { stale: { until: 1, size: MIB } } });
  assert.deepEqual(await reserve('new', 1), { error: 'storage_limit_reached', limit: 20 * MIB });
  assert.equal(files.length, 1);
  files.pop();
  assert.deepEqual(await reserve('new', 20 * MIB), { ok: true });
  assert.equal(records.get(security).uploads.stale, undefined);
});

test('unverified, restricted, revoked and deleted accounts cannot reserve uploads', async () => {
  const { records, security, reserve, db, bucket } = setup({ manualPremiumUntil: 'lifetime' });
  const request = { action: 'reserve', path: path('a'), size: 1 };
  assert.equal((await updateAttachmentGrant(db, bucket, { ...identity, email_verified: false }, request)).error, 'email_unverified');
  assert.equal((await updateAttachmentGrant(db, bucket, identity, { ...request, path: 'users/other/attachments/a/b/c' })).error, 'invalid_request');
  assert.equal((await reserve('..', 1)).error, 'invalid_request');
  for (const size of [NaN, 0, -1, '42', 1.5]) assert.equal((await reserve('a', size)).error, 'invalid_request');
  records.set(security, { minAuthTime: 0, restrictedUntil: Date.now() + 60000 });
  assert.equal((await reserve('a', 1)).error, 'storage_unauthorized');
  records.set(security, { minAuthTime: 101 });
  assert.equal((await reserve('a', 1)).error, 'auth_required');
  records.delete(security);
  records.set('deleted_accounts/user', {});
  assert.equal((await reserve('a', 1)).error, 'auth_required');
  assert.equal(records.has(security), false);
});

test('a denied upload after Premium expires retires the grants for completed objects', async () => {
  const files = [];
  const rights = { subscriptionUntil: Date.now() + 60000 };
  const { reserve, pending } = setup(rights, files);
  for (const id of ['a', 'b']) assert.equal((await reserve(id, 11 * MIB)).ok, true);
  files.push(...['a', 'b'].map(id => ({ name: path(id), size: 11 * MIB })));
  rights.subscriptionUntil = 0;
  assert.equal((await reserve('more', 1)).error, 'storage_limit_reached');
  assert.deepEqual(pending(), {});
  files.pop();
  assert.equal((await reserve('more', 9 * MIB)).ok, true);
});
