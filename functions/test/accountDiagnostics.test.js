import assert from 'node:assert/strict';
import test from 'node:test';
import { handleAccountDiagnostics, readSharedDiagnostics } from '../src/accountDiagnostics.js';

const path = '_internalDiagnostics/author';
const entry = { at: 1_800_000_000_000, level: 'error', message: 'Failed for person@example.org: Bearer secret' };
const share = { action: 'share', platform: 'android', version: '1.2.3', entries: [entry] };
const status = { action: 'status' };
const remove = { action: 'remove' };

function fixture() {
  const data = new Map();
  const tx = {
    get: async key => ({ exists: data.has(key), data: () => data.get(key) }),
    set: (key, value) => data.set(key, value),
    delete: key => data.delete(key),
  };
  const db = { doc: key => key, runTransaction: callback => callback(tx) };
  const call = (body, uid = 'author') => {
    const response = {
      set(key, value) { this[key] = value; },
      status(code) { this.code = code; return this; },
      json(value) { return { code: this.code ?? 200, ...value }; },
    };
    return handleAccountDiagnostics({ body }, response, {
      db, verifyAccount: async () => ({ identity: { uid, auth_time: 100, email_verified: true } }),
    });
  };
  return { data, call, read: () => readSharedDiagnostics(db, tx, 'author') };
}

test('a share is sanitized on the server, replaced per account and expires before TTL cleanup', async t => {
  const { data, call, read } = fixture();
  let now = entry.at;
  t.mock.method(Date, 'now', () => now);
  const expiresAt = now + 86_400_000;
  assert.deepEqual(await call(share), { code: 200, expiresAt });
  assert.deepEqual(await call(status), { code: 200, expiresAt });
  assert.deepEqual(await call(status, 'other'), { code: 200, expiresAt: 0 });
  assert.deepEqual(await call(remove, 'other'), { code: 200, expiresAt: 0 });
  const record = data.get(path);
  assert.equal(record.expiresAt.getTime(), expiresAt);
  assert.deepEqual(record.entries, [{ ...entry, message: 'Failed for [REDACTED_EMAIL]: Bearer [REDACTED]' }]);
  assert.doesNotMatch(JSON.stringify(record), /person|secret/);
  now += 30_000;
  const next = { at: now, level: 'warn', message: 'Offline' };
  await call({ ...share, entries: [next] });
  assert.equal(data.size, 1);
  assert.deepEqual((await read()).entries, [next]);
  const deadline = now + 86_400_000;
  data.get(path).expiresAt = { toMillis: () => deadline };
  now = deadline;
  assert.equal(await read(), null);
  assert.deepEqual(await call(status), { code: 200, expiresAt: 0 });
  await call(remove);
  assert.equal(data.size, 0);
});

test('revocation erases the snapshot immediately without resetting the share cooldown', async t => {
  const { data, call, read } = fixture();
  let now = entry.at;
  t.mock.method(Date, 'now', () => now);
  await call(share);
  assert.equal((await call(share)).code, 429);
  assert.deepEqual(await call(remove), { code: 200, expiresAt: 0 });
  assert.deepEqual(data.get(path), { sharedAt: now, expiresAt: new Date(now + 30_000) });
  assert.equal(await read(), null);
  assert.deepEqual(await call(status), { code: 200, expiresAt: 0 });
  assert.equal((await call(share)).code, 429);
  now += 30_000;
  assert.equal((await call(share)).code, 200);
});

test('a transaction rechecks deletion, session revocation and account restrictions before writing', async () => {
  const { data, call } = fixture();
  data.set('deleted_accounts/author', {});
  assert.equal((await call(share)).code, 401);
  data.delete('deleted_accounts/author');
  data.set('account_security/author', { minAuthTime: 101 });
  assert.equal((await call(share)).code, 401);
  assert.equal(data.has(path), false);
  data.set('account_security/author', { minAuthTime: 100 });
  assert.equal((await call(share)).code, 200);
  data.set('account_security/author', { restrictedUntil: Date.now() + 60_000 });
  assert.equal((await call(share)).code, 403);
  assert.deepEqual(await call(remove), { code: 200, expiresAt: 0 });
  assert.equal(data.get(path).entries, undefined);
});

test('only bounded one-line warnings and errors and the exact action fields are accepted', async () => {
  const { data, call } = fixture();
  const invalid = [
    {}, { ...status, publicId: 'AAAA-2222' }, { ...remove, uid: 'other' }, { ...share, uid: 'other' },
    { ...share, expiresAt: 1 }, { ...share, platform: 'unknown' }, { ...share, version: 'x'.repeat(49) },
    { ...share, version: '1\u202e' }, { ...share, entries: [] }, { ...share, entries: Array(51).fill(entry) },
  ];
  for (const patch of [
    { at: 1.5 }, { at: 0 }, { level: 'info' }, { stack: 'trace' }, { message: ' ' }, { message: 'x'.repeat(501) },
    { message: 'error\nother' }, { message: 'error\u0085' }, { message: 'error\u202e' },
    { message: 'error at log (secret.js:1:2)' }, { message: 'at async write (private/file.js:2:3)' },
    { message: 'log@http://example.org/app.js:1:2' },
  ]) invalid.push({ ...share, entries: [{ ...entry, ...patch }] });
  for (const body of invalid) assert.equal((await call(body)).code, 400);
  assert.equal(data.size, 0);
  const longest = { ...entry, message: 'я'.repeat(500) };
  assert.equal((await call({ ...share, entries: Array(50).fill(longest), version: 'x'.repeat(48) })).code, 200);
});
