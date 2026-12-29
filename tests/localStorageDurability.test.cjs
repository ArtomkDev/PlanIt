const assert = require('node:assert/strict');
const test = require('node:test');
const { loadStorageModule, makeStorage } = require('./localScheduleStorage.cjs');

const makeData = (name, modified = 1) => ({
  global: { lastModified: modified, lastSynced: 0 },
  schedules: [{ id: 'one', name, lastModified: modified, lastSynced: 0 }],
});

test('interrupted primary write is recovered from the write-ahead journal', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  await storage.saveLocalSchedule(makeData('first', 1), 'user-1');

  fake.failNextSet.add('user_schedule_user-1');
  await assert.rejects(
    () => storage.saveLocalSchedule(makeData('second', 2), 'user-1'),
    (error) => error.code === 'test/write-failed',
  );

  const recovered = await storage.getLocalSchedule('user-1');
  assert.equal(recovered.schedules[0].name, 'second');
  assert.equal(fake.values.has('user_schedule_user-1.pending'), false);
});

test('corrupt primary data is recovered from the verified mirror', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  await storage.saveLocalSchedule(makeData('durable', 3), 'user-2');
  fake.values.set('user_schedule_user-2', 'not-valid-json');

  const recovered = await storage.getLocalSchedule('user-2');
  assert.equal(recovered.schedules[0].name, 'durable');
  assert.deepEqual(
    JSON.parse(fake.values.get('user_schedule_user-2')),
    { ...recovered, _localScopeOwner: 'user:user-2' },
  );
});

test('malformed schedule entries in the journal and primary fall back to the verified mirror', async () => {
  const fake = makeStorage();
  const data = makeData('Intact');
  await loadStorageModule(fake).saveLocalSchedule(data);
  const corrupt = JSON.stringify({ ...data, schedules: [null] });
  fake.values.set('guest_schedule.pending', corrupt);
  fake.values.set('guest_schedule', corrupt);

  const restarted = loadStorageModule(fake);
  assert.deepEqual(await restarted.getLocalSchedule(), data);
  assert.equal(fake.values.get('guest_schedule'), fake.values.get('guest_schedule.mirror'));
});

test('a failed local write is reported to the caller instead of being swallowed', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  fake.failNextSet.add('guest_schedule.pending');
  await assert.rejects(
    () => storage.saveLocalSchedule(makeData('guest'), null),
    (error) => error.code === 'test/write-failed',
  );
});

test('recovery snapshots retain a bounded history of pre-merge states', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  for (let index = 0; index < 7; index += 1) {
    await storage.saveScheduleRecoverySnapshot(
      makeData(`snapshot-${index}`, index),
      'user-3',
      `reason-${index}`,
    );
  }

  const snapshots = await storage.getScheduleRecoverySnapshots('user-3');
  assert.equal(snapshots.length, 5);
  assert.equal(snapshots[0].data.schedules[0].name, 'snapshot-6');
  assert.equal(snapshots[4].data.schedules[0].name, 'snapshot-2');
});

test('recovery history is the final fallback when every journal slot is corrupt', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  await storage.saveScheduleRecoverySnapshot(makeData('last-known-good', 9), 'user-5', 'test');
  for (const suffix of ['', '.pending', '.mirror', '.backup']) {
    fake.values.set(`user_schedule_user-5${suffix}`, 'corrupt-json');
  }

  const recovered = await storage.getLocalSchedule('user-5');
  assert.equal(recovered.schedules[0].name, 'last-known-good');
});

test('clearing account data removes primary, journal, mirror, backup, and recovery slots', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  await storage.saveLocalSchedule(makeData('private'), 'user-4');
  await storage.saveScheduleRecoverySnapshot(makeData('private'), 'user-4', 'test');
  await storage.clearLocalSchedule('user-4', { throwOnError: true });

  assert.equal(
    [...fake.values.keys()].some((key) => key.startsWith('user_schedule_user-4')),
    false,
  );
});

test('local schedule storage is plain readable JSON without a compression prefix', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  const original = makeData('readable', 12);

  await storage.saveLocalSchedule(original, 'user-readable');
  const raw = fake.values.get('user_schedule_user-readable');

  assert.equal(raw.startsWith('PZ1:'), false);
  assert.deepEqual(
    JSON.parse(raw),
    { ...original, _localScopeOwner: 'user:user-readable' },
  );
});

test('guest and account stores remain isolated on the same device', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  await storage.saveLocalSchedule(makeData('guest'), null);
  await storage.saveLocalSchedule(makeData('account-a'), 'account-a');
  await storage.saveLocalSchedule(makeData('account-b'), 'account-b');

  assert.equal((await storage.getLocalSchedule(null)).schedules[0].name, 'guest');
  assert.equal((await storage.getLocalSchedule('account-a')).schedules[0].name, 'account-a');
  assert.equal((await storage.getLocalSchedule('account-b')).schedules[0].name, 'account-b');
});

test('a payload marked for another account is never returned from the current scope', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  fake.values.set('user_schedule_account-b', JSON.stringify({
    ...makeData('private-a'),
    _localScopeOwner: 'user:account-a',
  }));
  fake.values.set('guest_schedule', JSON.stringify({
    ...makeData('private-b'),
    _localScopeOwner: 'user:account-b',
  }));

  await assert.rejects(storage.getLocalSchedule('account-b'), { code: 'local-storage/corrupt-data' });
  await assert.rejects(storage.getLocalSchedule(null), { code: 'local-storage/corrupt-data' });
});

test('legacy unmarked data remains readable only from the key where it already lives', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  fake.values.set('guest_schedule', JSON.stringify(makeData('legacy-guest')));

  const legacy = await storage.getLocalSchedule(null);
  assert.equal(legacy.schedules[0].name, 'legacy-guest');
  assert.equal(await storage.getLocalSchedule('another-account'), null);
});

test('old compressed local values are not migrated by the plain JSON store', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  fake.values.set('user_schedule_old-user', 'PZ1:old-compressed-value');

  await assert.rejects(storage.getLocalSchedule('old-user'), { code: 'local-storage/corrupt-data' });
  assert.equal(fake.values.get('user_schedule_old-user'), 'PZ1:old-compressed-value');
});

const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};

test('overlapping writes cannot interleave the journal or replace the latest draft', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  const entered = deferred();
  const release = deferred();
  const originalSet = fake.api.setItem;
  fake.api.setItem = async (key, value) => {
    if (key === 'guest_schedule' && JSON.parse(value).schedules[0].name === 'older') {
      entered.resolve();
      await release.promise;
    }
    return originalSet(key, value);
  };

  const older = storage.saveLocalSchedule(makeData('older', 1));
  await entered.promise;
  const newer = storage.saveLocalSchedule(makeData('newer', 2));
  await new Promise(resolve => setImmediate(resolve));
  release.resolve();
  const results = await Promise.allSettled([older, newer]);

  assert.ok(results.every(result => result.status === 'fulfilled'));
  assert.equal((await storage.getLocalSchedule()).schedules[0].name, 'newer');
  assert.equal(fake.values.has('guest_schedule.pending'), false);
  assert.equal(JSON.parse(fake.values.get('guest_schedule.backup')).schedules[0].name, 'older');
});

test('a read waits for the in-flight journal before returning or repairing data', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  await storage.saveLocalSchedule(makeData('old'));
  const entered = deferred();
  const release = deferred();
  const originalSet = fake.api.setItem;
  fake.api.setItem = async (key, value) => {
    if (key === 'guest_schedule.pending') {
      entered.resolve();
      await release.promise;
    }
    return originalSet(key, value);
  };
  const saving = storage.saveLocalSchedule(makeData('new', 2));
  await entered.promise;
  const reading = storage.getLocalSchedule();
  await new Promise(resolve => setImmediate(resolve));
  release.resolve();
  await saving;
  assert.equal((await reading).schedules[0].name, 'new');
});

test('clearing storage waits for earlier writes so deleted account data cannot reappear', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  const entered = deferred();
  const release = deferred();
  const originalSet = fake.api.setItem;
  fake.api.setItem = async (key, value) => {
    if (key === 'user_schedule_deleted') {
      entered.resolve();
      await release.promise;
    }
    return originalSet(key, value);
  };
  const saving = storage.saveLocalSchedule(makeData('private'), 'deleted');
  await entered.promise;
  const clearing = storage.clearLocalSchedule('deleted', { throwOnError: true });
  await new Promise(resolve => setImmediate(resolve));
  release.resolve();
  await Promise.allSettled([saving, clearing]);
  assert.equal(await storage.getLocalSchedule('deleted'), null);
});

test('concurrent recovery snapshots preserve both versions', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  await Promise.all([
    storage.saveScheduleRecoverySnapshot(makeData('first'), 'user-history'),
    storage.saveScheduleRecoverySnapshot(makeData('second'), 'user-history'),
  ]);
  assert.deepEqual(
    (await storage.getScheduleRecoverySnapshots('user-history')).map(item => item.data.schedules[0].name),
    ['second', 'first'],
  );
});

test('a failed operation does not block later saves or another account', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  fake.failNextSet.add('guest_schedule.pending');
  const failed = storage.saveLocalSchedule(makeData('fails'));
  const saved = storage.saveLocalSchedule(makeData('survives'));
  await assert.rejects(failed);
  await saved;
  await storage.saveLocalSchedule(makeData('other-account'), 'other');
  assert.equal((await storage.getLocalSchedule()).schedules[0].name, 'survives');
  assert.equal((await storage.getLocalSchedule('other')).schedules[0].name, 'other-account');
});

test('queued drafts keep their original values and respect reads across delayed web locks', async t => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  const gates = [deferred(), deferred()];
  let requests = 0;
  const locks = {
    async request(key, run) {
      assert.equal(key, 'planit:guest_schedule');
      await gates[requests++]?.promise;
      return run();
    },
  };
  t.mock.getter(global, 'navigator', () => ({ locks }));
  fake.failNextSet.add('guest_schedule.pending');
  const first = storage.saveLocalSchedule(makeData('fails'));
  const queued = storage.saveLocalSchedule(makeData('queued'), null, first);
  const draft = makeData('submitted');
  const replacement = storage.saveLocalSchedule(draft, null, queued);
  assert.equal(queued, replacement);
  draft.schedules[0].name = 'mutated';
  const reading = storage.getLocalSchedule();
  const last = storage.saveLocalSchedule(makeData('after read'), null, replacement);
  assert.notEqual(replacement, last);
  gates[0].resolve();
  await assert.rejects(first, { code: 'test/write-failed' });
  gates[1].resolve();
  assert.equal((await reading).schedules[0].name, 'submitted');
  await last;
  assert.equal((await storage.getLocalSchedule()).schedules[0].name, 'after read');
  assert.equal(requests, 5);
});

test('unrecoverable local corruption is reported without creating an empty replacement', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  fake.values.set('guest_schedule', '{broken');
  await assert.rejects(storage.getLocalSchedule(), { code: 'local-storage/corrupt-data' });
  assert.equal(fake.values.get('guest_schedule'), '{broken');
});

test('an invalid draft cannot overwrite any slot of a valid local schedule', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  await storage.saveLocalSchedule(makeData('valid'));
  const before = [...fake.values.entries()];
  for (const draft of [
    { global: 'invalid', schedules: [] },
    { global: {}, schedules: [null] },
    { global: {}, schedules: new Array(1) },
    { global: {}, schedules: [{ toJSON: () => null }] },
  ]) {
    await assert.rejects(storage.saveLocalSchedule(draft), { code: 'local-storage/invalid-data' });
    assert.deepEqual([...fake.values.entries()], before);
  }
});

test('device preferences always return an object without rewriting malformed storage', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  for (const raw of ['null', 'false', '[1]', '"invalid"', '{broken']) {
    fake.values.set('app_device_settings', raw);
    assert.deepEqual(await storage.getDevicePrefs(), {});
    assert.equal(fake.values.get('app_device_settings'), raw);
  }
  const prefs = { is24Hour: false, theme: ['dark', 'blue'] };
  await storage.saveDevicePrefs(prefs);
  assert.deepEqual(await storage.getDevicePrefs(), prefs);
});

test('account deletion rejects late autosave and unmount backups after clearing private data', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  await storage.saveLocalSchedule(makeData('private'), 'deleted');
  const clearing = storage.clearLocalSchedule('deleted', { throwOnError: true, preventWrites: true });
  const lateWrite = storage.saveLocalSchedule(makeData('late private backup'), 'deleted');
  await clearing;
  await assert.rejects(lateWrite, { code: 'local-storage/account-deleted' });
  await assert.rejects(storage.saveScheduleRecoverySnapshot(makeData('late recovery'), 'deleted'), { code: 'local-storage/account-deleted' });
  assert.equal(await storage.getLocalSchedule('deleted'), null);
  assert.equal(fake.values.size, 0);
  await storage.saveLocalSchedule(makeData('guest'));
  await storage.saveLocalSchedule(makeData('other'), 'other-account');
});

test('a failed mirror deletion cannot restore the removed account on a queued or repeated read', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  const primary = 'user_schedule_deleted';
  const privateData = makeData('private');
  await storage.saveLocalSchedule(privateData, 'deleted');
  await storage.saveLocalSchedule(makeData('other'), 'other');
  await storage.saveLocalSchedule(makeData('guest'));
  const remove = fake.api.removeItem;
  fake.api.removeItem = async key => {
    if (key === primary + '.mirror') throw new Error('Mirror unavailable');
    await remove(key);
  };

  const options = { throwOnError: true, preventWrites: true };
  const clearing = storage.clearLocalSchedule('deleted', options);
  const queuedRead = storage.getLocalSchedule('deleted');
  await assert.rejects(clearing, /Mirror unavailable/);
  assert.equal(await queuedRead, null);
  assert.deepEqual(await storage.getLocalSchedule('other'), makeData('other'));
  assert.deepEqual(await storage.getLocalSchedule(), makeData('guest'));
  assert.equal(await storage.getLocalSchedule('deleted'), null);
  assert.equal(fake.values.has(primary), false);
  assert.deepEqual(await storage.getLocalScheduleCopies('deleted'), [privateData]);

  fake.api.removeItem = remove;
  await storage.clearLocalSchedule('deleted', options);
  assert.deepEqual(await storage.getLocalScheduleCopies('deleted'), []);
});

test('large Unicode schedules and recovery history survive restarts without oversized SQLite rows', async () => {
  const fake = makeStorage();
  const originalSet = fake.api.setItem;
  fake.api.setItem = async (key, value) => {
    assert.ok(Buffer.byteLength(value, 'utf8') < 900000, 'each value must fit safely in the Android cursor window');
    return originalSet(key, value);
  };
  const storage = loadStorageModule(fake);
  const large = makeData('Large');
  large.schedules[0].notes = 'я'.repeat(1200000);
  const largeSecond = { ...large, global: { ...large.global, lastModified: 2 } };
  await storage.saveLocalSchedule(large, 'large');
  await storage.saveScheduleRecoverySnapshot(large, 'large', 'first');
  await storage.saveScheduleRecoverySnapshot(largeSecond, 'large', 'second');
  const restarted = loadStorageModule(fake);
  assert.deepEqual(await restarted.getLocalSchedule('large'), large);
  assert.equal((await restarted.getScheduleRecoverySnapshots('large')).length, 2);
  fake.values.set('user_schedule_large.pending.chunks.orphan.0', 'interrupted bytes');
  await restarted.clearLocalSchedule('large', { throwOnError: true });
  assert.equal(fake.values.size, 0);
});

test('an interrupted large primary write is recovered from complete journal chunks', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  await storage.saveLocalSchedule(makeData('Original'), 'large');
  const large = makeData('New large draft');
  large.schedules[0].notes = 'x'.repeat(600000);
  fake.failNextSet.add('user_schedule_large');
  await assert.rejects(storage.saveLocalSchedule(large, 'large'));
  assert.deepEqual(await storage.getLocalSchedule('large'), large);
  assert.equal([...fake.values.keys()].some(key => key.startsWith('user_schedule_large.pending')), false);
});

test('chunk boundaries preserve emoji through the native UTF-8 storage bridge', async () => {
  const fake = makeStorage();
  const originalSet = fake.api.setItem;
  fake.api.setItem = (key, value) => originalSet(key, Buffer.from(value, 'utf8').toString('utf8'));
  const storage = loadStorageModule(fake);
  for (const prefix of ['', 'x']) {
    const large = makeData('Emoji');
    large.schedules[0].notes = prefix + '📚'.repeat(300000);
    await storage.saveLocalSchedule(large, 'emoji');
    await storage.saveScheduleRecoverySnapshot(large, 'emoji');
    const restarted = loadStorageModule(fake);
    assert.equal((await restarted.getLocalSchedule('emoji')).schedules[0].notes, large.schedules[0].notes);
    assert.equal((await restarted.getScheduleRecoverySnapshots('emoji'))[0].data.schedules[0].notes, large.schedules[0].notes);
  }
});

test('a missing large primary chunk recovers from the complete mirror', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  const large = makeData('Mirror copy');
  large.schedules[0].notes = 'x'.repeat(600000);
  await storage.saveLocalSchedule(large, 'large');
  const descriptor = JSON.parse(fake.values.get('user_schedule_large'));
  fake.values.delete(`user_schedule_large.chunks.${descriptor.id}.0`);
  assert.deepEqual(await storage.getLocalSchedule('large'), large);
});

test('saving overwrites a primary with a missing chunk without replacing the rollback copy', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  const large = makeData('Chunked primary', 2);
  large.schedules[0].notes = 'x'.repeat(600000);
  await storage.saveLocalSchedule(makeData('Rollback'), 'large');
  await storage.saveLocalSchedule(large, 'large');

  const key = 'user_schedule_large';
  const backup = fake.values.get(`${key}.backup`);
  const { id } = JSON.parse(fake.values.get(key));
  fake.values.delete(`${key}.chunks.${id}.0`);
  const replacement = makeData('Replacement', 3);
  await storage.saveLocalSchedule(replacement, 'large');

  assert.deepEqual(await storage.getLocalSchedule('large'), replacement);
  assert.equal(fake.values.get(`${key}.backup`), backup);
  assert.equal([...fake.values.keys()].some(slot => slot.startsWith(`${key}.chunks.${id}.`)), false);
});

test('saving a recovery snapshot replaces history with a missing chunk', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  const large = makeData('Chunked recovery');
  large.schedules[0].notes = 'x'.repeat(600000);
  await storage.saveScheduleRecoverySnapshot(large, 'large');

  const key = 'user_schedule_large.recovery';
  const { id } = JSON.parse(fake.values.get(key));
  fake.values.delete(`${key}.chunks.${id}.0`);
  const replacement = makeData('Before reset', 2);
  await storage.saveScheduleRecoverySnapshot(replacement, 'large', 'before-reset');

  const snapshots = await storage.getScheduleRecoverySnapshots('large');
  assert.deepEqual(snapshots.map(({ reason, data }) => ({ reason, data })), [
    { reason: 'before-reset', data: replacement },
  ]);
  assert.equal([...fake.values.keys()].some(slot => slot.startsWith(`${key}.chunks.${id}.`)), false);
});

test('new saves replace legacy rows that cannot be read until overwritten', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  const oversized = 'unreadable legacy row';
  fake.values.set('user_schedule_legacy', oversized);
  fake.values.set('user_schedule_legacy.recovery', oversized);
  const getItem = fake.api.getItem;
  fake.api.getItem = async (key) => {
    const value = await getItem(key);
    if (value === oversized) throw new Error('Oversized legacy row');
    return value;
  };

  const replacement = makeData('Replacement');
  await storage.saveLocalSchedule(replacement, 'legacy');
  await storage.saveScheduleRecoverySnapshot(replacement, 'legacy');

  assert.deepEqual(await storage.getLocalSchedule('legacy'), replacement);
  assert.deepEqual((await storage.getScheduleRecoverySnapshots('legacy'))[0].data, replacement);
});

test('unreadable optional recovery history does not block a healthy primary schedule', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  await storage.saveLocalSchedule(makeData('Healthy'), 'healthy');
  const originalGet = fake.api.getItem;
  fake.api.getItem = key => {
    if (key.endsWith('.recovery')) throw new Error('Oversized legacy history');
    return originalGet(key);
  };
  assert.equal((await storage.getLocalSchedule('healthy')).schedules[0].name, 'Healthy');
});

test('a failed deletion waits for every in-flight removal before the next save can start', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  await storage.saveLocalSchedule(makeData('Original'));
  let releaseMirror, mirrorEntered;
  const waiting = new Promise(resolve => { releaseMirror = resolve; });
  const entered = new Promise(resolve => { mirrorEntered = resolve; });
  const originalRemove = fake.api.removeItem;
  let failPrimary = true, delayMirror = true;
  fake.api.removeItem = async key => {
    if (key === 'guest_schedule' && failPrimary) { failPrimary = false; throw new Error('Delete failed'); }
    if (key === 'guest_schedule.mirror' && delayMirror) { delayMirror = false; mirrorEntered(); await waiting; }
    return originalRemove(key);
  };
  const clearing = storage.clearLocalSchedule(null, { throwOnError: true });
  const rejected = assert.rejects(clearing, /Delete failed/);
  let settled = false;
  clearing.then(() => { settled = true; }, () => { settled = true; });
  await entered;
  const saving = storage.saveLocalSchedule(makeData('New draft'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false);
  releaseMirror();
  await rejected;
  await saving;
  assert.equal((await storage.getLocalSchedule()).schedules[0].name, 'New draft');
});

test('identical consecutive recovery snapshots are deduplicated while distinct states are kept', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  const first = makeData('alpha', 1);
  const second = makeData('beta', 2);

  await storage.saveScheduleRecoverySnapshot(first, 'user-dedup', 'sync');
  await storage.saveScheduleRecoverySnapshot(first, 'user-dedup', 'before-cloud-save');
  await storage.saveScheduleRecoverySnapshot(second, 'user-dedup', 'sync');
  await storage.saveScheduleRecoverySnapshot(second, 'user-dedup', 'sync');
  await storage.saveScheduleRecoverySnapshot(first, 'user-dedup', 'revert');

  const snapshots = await storage.getScheduleRecoverySnapshots('user-dedup');
  assert.deepEqual(snapshots.map((item) => item.data.schedules[0].name), ['alpha', 'beta', 'alpha']);
});

test('orphaned chunk keys are swept while every referenced generation and other scopes remain intact', async () => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);

  const first = makeData('First large', 1);
  first.schedules[0].notes = 'a'.repeat(400000);
  const second = makeData('Second large', 2);
  second.schedules[0].notes = 'b'.repeat(400000);
  const recoveryOnly = makeData('Recovery large', 3);
  recoveryOnly.schedules[0].notes = 'c'.repeat(400000);
  const otherUser = makeData('Other user', 1);
  otherUser.schedules[0].notes = 'd'.repeat(400000);

  await storage.saveLocalSchedule(first, 'sweep-user');
  await storage.saveLocalSchedule(second, 'sweep-user');
  await storage.saveScheduleRecoverySnapshot(recoveryOnly, 'sweep-user', 'backup');
  await storage.saveLocalSchedule(otherUser, 'other-user');

  const referencedKeys = [];
  for (const suffix of ['', '.mirror', '.backup', '.recovery']) {
    const slotKey = `user_schedule_sweep-user${suffix}`;
    const descriptor = JSON.parse(fake.values.get(slotKey));
    for (let i = 0; i < descriptor.count; i += 1) {
      referencedKeys.push(`${slotKey}.chunks.${descriptor.id}.${i}`);
    }
  }
  assert.ok(referencedKeys.length > 0);

  // Inject orphaned chunks across slots plus an unrelated user's orphan.
  const orphanKeys = [
    'user_schedule_sweep-user.chunks.orphan-gen.0',
    'user_schedule_sweep-user.pending.chunks.orphan-pending.0',
    'user_schedule_sweep-user.backup.chunks.orphan-backup.0',
    'user_schedule_sweep-user.mirror.chunks.orphan-mirror.0',
    'user_schedule_sweep-user.recovery.chunks.orphan-recovery.0',
  ];
  for (const key of orphanKeys) fake.values.set(key, 'stale-chunk');
  fake.values.set('user_schedule_other-user.chunks.other-orphan.0', 'other-scope-chunk');

  // Startup read sweeps orphans for sweep-user only while preserving all referenced chunks.
  const loaded = await storage.getLocalSchedule('sweep-user');
  assert.equal(loaded.schedules[0].name, 'Second large');
  for (const key of orphanKeys) assert.equal(fake.values.has(key), false, `expected orphan ${key} to be swept`);
  for (const key of referencedKeys) assert.equal(fake.values.has(key), true, `expected referenced ${key} to stay intact`);
  assert.equal(fake.values.has('user_schedule_other-user.chunks.other-orphan.0'), true);
  assert.equal((await storage.getScheduleRecoverySnapshots('sweep-user'))[0].data.schedules[0].name, 'Recovery large');

  // Re-inject an orphan and verify saveLocalSchedule also sweeps under the scope lock.
  fake.values.set('user_schedule_sweep-user.pending.chunks.crashed.0', 'stale');
  const third = makeData('Third large', 4);
  third.schedules[0].notes = 'e'.repeat(400000);
  await storage.saveLocalSchedule(third, 'sweep-user');
  assert.equal(fake.values.has('user_schedule_sweep-user.pending.chunks.crashed.0'), false);
  assert.equal((await storage.getLocalSchedule('sweep-user')).schedules[0].name, 'Third large');
});

test('identical saves skip writes only with an empty journal and matching mirror', async t => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  const data = makeData('Verified');
  const key = 'user_schedule_cache';
  await storage.saveLocalSchedule(data, 'cache');
  const writes = t.mock.method(fake.api, 'setItem');
  await storage.saveLocalSchedule(data, 'cache');
  assert.equal(writes.mock.callCount(), 0);

  fake.values.set(key + '.mirror', 'corrupt');
  await storage.saveLocalSchedule(data, 'cache');
  assert.equal(fake.values.get(key + '.mirror'), fake.values.get(key));
  fake.values.set(key + '.pending', JSON.stringify(makeData('Interrupted')));
  await storage.saveLocalSchedule(data, 'cache');
  assert.equal(fake.values.has(key + '.pending'), false);
  assert.deepEqual(await storage.getLocalSchedule('cache'), data);
});

test('chunked saves batch the bridge calls and publish the descriptor only after all chunks succeed', async t => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  const previous = makeData('Previous');
  await storage.saveLocalSchedule(previous, 'batch');
  const large = makeData('Batch', 2);
  large.schedules[0].notes = 'x'.repeat(600000);
  const set = fake.api.multiSet;
  const batches = t.mock.method(fake.api, 'multiSet', async function (entries) {
    assert.equal(entries.length, 3);
    await this.setItem(...entries[0]);
    throw new Error('Partial batch');
  });
  await assert.rejects(storage.saveLocalSchedule(large, 'batch'), /Partial batch/);
  assert.equal(fake.values.has('user_schedule_batch.pending'), false);
  assert.equal([...fake.values.keys()].some(key => key.includes('.chunks.')), false);
  assert.deepEqual(await storage.getLocalSchedule('batch'), previous);
  batches.mock.mockImplementation(set);
  const gets = t.mock.method(fake.api, 'multiGet');
  await storage.saveLocalSchedule(large, 'batch');
  assert.equal(batches.mock.callCount(), 4);
  assert.equal(gets.mock.callCount(), 1);
  assert.deepEqual(await storage.getLocalSchedule('batch'), large);
  assert.equal(gets.mock.callCount(), 2);
});

test('saveLocalSchedule avoids redundant JSON.parse churn for verified writes', async (t) => {
  const fake = makeStorage();
  const storage = loadStorageModule(fake);
  const parseSpy = t.mock.method(JSON, 'parse');

  await storage.saveLocalSchedule(makeData('first', 1), 'perf-user');
  assert.equal(parseSpy.mock.callCount(), 0);

  await storage.saveLocalSchedule(makeData('second', 2), 'perf-user');
  assert.equal(parseSpy.mock.callCount(), 0);

  await storage.saveLocalSchedule(makeData('second', 2), 'perf-user');
  assert.equal(parseSpy.mock.callCount(), 0);
});

test('recognition history is bounded, serialized, account-scoped and cleared with local data', async () => {
  const memory = makeStorage();
  const storage = loadStorageModule(memory);
  const draft = { lessons: [{ subject: 'Physics', weeks: [1] }], slots: [] };
  const save = id => storage.saveRecognitionResult('user', { requestId: String(id), draft, files: ['private'] });
  await Promise.all(Array.from({ length: 13 }, (_, id) => save(id)));
  await save(12);
  const entries = await storage.getRecognitionHistory('user');
  assert.equal(entries.length, 10);
  assert.equal(entries[0].requestId, '12');
  assert.equal(entries.at(-1).requestId, '3');
  assert.equal(entries[0].files, undefined);
  assert.deepEqual(await storage.getRecognitionHistory('someone-else'), []);
  const partial = { ...draft, lessons: [{ subject: null, weeks: [] }] };
  await storage.saveRecognitionResult(null, { requestId: 'guest', draft: partial });
  assert.deepEqual((await storage.getRecognitionHistory(null))[0].draft, partial);
  await storage.clearLocalSchedule('user', { throwOnError: true, preventWrites: true });
  assert.deepEqual(await storage.getRecognitionHistory('user'), []);
  await assert.rejects(save(14), { code: 'local-storage/account-deleted' });
  assert.equal((await storage.getRecognitionHistory(null)).length, 1);
  await storage.clearLocalSchedule();
  assert.deepEqual(await storage.getRecognitionHistory(null), []);
});
