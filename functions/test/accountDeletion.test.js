import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { diagnosticsRef } from '../src/accountDiagnostics.js';

const source = readFileSync(new URL('../src/accountDeletion.js', import.meta.url), 'utf8')
  .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');

const setup = (receiptId) => {
  const calls = [];
  const state = { serverManaged: true, receiptId };
  const written = new Map();
  const uid = 'test-owner';
  let storageUnavailable = false;
  const db = {
    doc: (path) => ({
      path,
      get: async () => ({ data: () => state }),
      delete: async () => { calls.push(path); },
      set: async (data) => { written.set(path, data); },
      update: async (patch) => { Object.assign(state, patch); },
    }),
    recursiveDelete: async ({ path }) => { calls.push(path); },
    collectionGroup: (path) => {
      assert.equal(path, 'liveMembers');
      return db.collection(path);
    },
    collection: (path) => ({
      where: (_, operator, value) => ({
        limit: () => ({
          get: async () => {
            assert.equal(operator, '==');
            assert.equal(value, uid);
            return { empty: true };
          },
        }),
      }),
    }),
  };
  const context = vm.createContext({
    diagnosticsRef,
    retirePublicId: async (database, id) => {
      assert.equal(database, db);
      calls.push('retire:' + id);
    },
    deleteAccountAvatar: async (database, id) => {
      assert.equal(database, db);
      calls.push('avatar:' + id);
    },
    getFirestore: () => db,
    getAuth: () => ({
      revokeRefreshTokens: async (userId) => calls.push(`revoke:${userId}`),
      deleteUser: async (userId) => calls.push(`delete:${userId}`),
    }),
    getStorage: () => ({ bucket: () => ({ deleteFiles: async ({ prefix }) => {
      calls.push(prefix);
      if (storageUnavailable) throw new Error('Storage unavailable');
    } }) }),
    FieldValue: { serverTimestamp: () => 'completed' },
    Timestamp: { fromMillis: (time) => time },
    onDocumentCreated: (_options, handler) => handler,
  });
  const handle = vm.runInContext(source + '\ncompleteAccountDeletion', context);
  return {
    state, calls, uid, written,
    run: (serverManaged = true) => handle({ params: { uid }, data: { data: () => ({ serverManaged }) } }),
    setStorageUnavailable: (value) => { storageUnavailable = value; },
  };
};

test('managed account deletion is retryable and preserves Auth until cloud data is removed', async () => {
  const { run, calls, state, uid, setStorageUnavailable } = setup();
  setStorageUnavailable(true);
  await assert.rejects(run(), /Storage unavailable/);
  assert.equal(calls[0], `revoke:${uid}`);
  assert.ok(!calls.includes(`delete:${uid}`));
  assert.equal(state.completedAt, undefined);

  setStorageUnavailable(false);
  await run();
  assert.ok(calls.includes(`users/${uid}/attachments/`));
  assert.ok(calls.includes('avatar:' + uid));
  assert.ok(calls.includes('_internalDiagnostics/' + uid));
  assert.ok(calls.includes(`users/${uid}`));
  assert.ok(calls.includes('retire:' + uid));
  assert.ok(calls.lastIndexOf(`delete:${uid}`) > calls.lastIndexOf(`users/${uid}/attachments/`));
  assert.equal(state.completedAt, 'completed');
  const completedCalls = calls.length;
  await run();
  assert.equal(calls.length, completedCalls);
});

test('markers from older app versions retain their client cleanup workflow', async () => {
  const { run, calls, uid } = setup();
  await run(false);
  assert.deepEqual(calls, ['_internalDiagnostics/' + uid, 'avatar:' + uid, 'retire:' + uid]);
});

test('the receipt remains available for local cleanup after Auth and data are gone', async () => {
  const receiptId = '8c5b0314-755e-4d4f-97d0-2ff726575d95';
  const { run, written, state } = setup(receiptId);
  const start = Date.now();
  await run();
  const receipt = written.get('account_deletion_receipts/' + receiptId);
  assert.equal(receipt.accepted, true);
  const retention = 400 * 24 * 60 * 60 * 1000;
  assert.ok(receipt.expiresAt >= start + retention);
  assert.ok(receipt.expiresAt <= Date.now() + retention);
  assert.deepEqual(Object.keys(receipt).sort(), ['accepted', 'expiresAt']);
  assert.equal(state.completedAt, 'completed');
});

test('accountDeletion runtime dependency @google-cloud/storage is declared and resolvable', async () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(pkg.dependencies?.['@google-cloud/storage'], '@google-cloud/storage must be a direct dependency');
  const storageModule = await import('@google-cloud/storage');
  assert.equal(typeof storageModule.Storage, 'function');
});
