import assert from 'node:assert/strict';
import test from 'node:test';
import { getOrCreateAccountAccess, manageRecognitionAccess, retirePublicId } from '../src/accountAccess.js';

function store() {
  const data = new Map();
  const db = {
    doc: path => path,
    runTransaction: callback => callback({
      get: async path => ({ exists: data.has(path), data: () => data.get(path) }),
      create: (path, value) => {
        assert.equal(data.has(path), false);
        data.set(path, value);
      },
      set: (path, value, options) => data.set(path, options?.merge ? { ...data.get(path), ...value } : value),
      update: (path, patch) => {
        const profile = data.get(path);
        profile.entitlements ??= {};
        profile.entitlements.unlimitedRecognition = patch['entitlements.unlimitedRecognition'];
      },
      delete: path => data.delete(path),
    }),
  };
  return { db, data };
}

test('collisions and retired IDs are skipped, including on retried deletion', async () => {
  const { db, data } = store();
  const ids = ['AAAA-2222', 'AAAA-2222', 'BBBB-3333', 'AAAA-2222', 'CCCC-4444'];
  const assign = async uid => (await getOrCreateAccountAccess(db, uid, () => ids.shift())).publicId;
  assert.equal(await assign('a'), 'AAAA-2222');
  assert.equal(await assign('a'), 'AAAA-2222');
  assert.equal(await assign('b'), 'BBBB-3333');
  assert.equal(data.get('_internalPublicIds/AAAA-2222').uid, 'a');
  data.set('deleted_accounts/a', {});
  await assert.rejects(assign('a'), /account_deleted/);
  await assert.rejects(manageRecognitionAccess(db, 'AAAA-2222', 'grant'), /inactive_account/);
  await retirePublicId(db, 'a');
  await retirePublicId(db, 'a');
  assert.equal(data.has('_internalAccounts/a'), false);
  assert.deepEqual(data.get('_internalPublicIds/AAAA-2222'), { retired: true });
  await assert.rejects(manageRecognitionAccess(db, 'AAAA-2222', 'grant'), /unknown_public_id/);
  assert.equal(await assign('c'), 'CCCC-4444');
});

test('access management requires a matching account and preserves unrelated rights', async () => {
  const { db, data } = store();
  data.set('_internalAccounts/user', { entitlements: { anotherFeature: true } });
  const { publicId: id } = await getOrCreateAccountAccess(db, 'user');
  const manage = action => manageRecognitionAccess(db, id, action);
  assert.equal(await manage('status'), false);
  assert.equal(await manage('grant'), true);
  assert.equal(await manage('status'), true);
  assert.equal(await manage('revoke'), false);
  assert.equal(await manage('status'), false);
  assert.equal(data.get('_internalAccounts/user').entitlements.anotherFeature, true);
  assert.throws(() => manage('invalid'), /invalid_arguments/);
  assert.throws(() => manageRecognitionAccess(db, 'user', 'grant'), /invalid_arguments/);
  data.set('_internalPublicIds/' + id, { uid: 'other' });
  await assert.rejects(manage('grant'), /inactive_account/);
});
