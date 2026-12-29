const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');

const firestorePath = path.resolve(__dirname, '../src/config/firestore.js');

const makeFakes = (initialDocuments = []) => {
  const documents = new Map(initialDocuments.map(({ path: documentPath, data }) => [documentPath, data]));
  const storageObjects = new Set();
  const commits = [];
  const snapshotListeners = new Map();
  let transactionFailure = null;
  let afterCollectionRead = null;
  const doc = (_db, ...segments) => ({ path: segments.join('/'), kind: 'doc' });
  const collection = (_db, ...segments) => ({ path: segments.join('/'), kind: 'collection' });
  const snapshotFor = (reference) => {
    const data = documents.get(reference.path);
    return {
      exists: () => data !== undefined,
      data: () => data,
      id: reference.path.split('/').at(-1),
      ref: reference,
    };
  };
  const collectionSnapshotFor = (reference) => {
    const prefix = `${reference.path}/`;
    const docs = [...documents.entries()]
      .filter(([documentPath]) => {
        if (!documentPath.startsWith(prefix)) return false;
        return !documentPath.slice(prefix.length).includes('/');
      })
      .map(([documentPath]) => snapshotFor({ path: documentPath, kind: 'doc' }));
    return { docs, empty: docs.length === 0, metadata: {} };
  };
  const runTransaction = async (_db, operation) => {
    if (transactionFailure) throw transactionFailure;
    const staged = [];
    const transaction = {
      async get(reference) {
        return snapshotFor(reference);
      },
      set(reference, value, options) {
        staged.push({ reference, value, options });
      },
      update(reference, value) {
        const resolved = Object.fromEntries(Object.entries(value).map(([key, field]) => [
          key, field?.__serverTimestamp ? Date.now() : field,
        ]));
        staged.push({ reference, value: resolved, options: { merge: true } });
      },
      delete(reference) {
        staged.push({ reference, deleted: true });
      },
    };
    const result = await operation(transaction);
    commits.push(...staged);
    staged.forEach(({ reference, value, options, deleted }) => {
      if (deleted) {
        documents.delete(reference.path);
      } else if (options?.merge && documents.has(reference.path)) {
        documents.set(reference.path, { ...documents.get(reference.path), ...value });
      } else {
        documents.set(reference.path, value);
      }
    });
    return result;
  };

  return {
    documents,
    commits,
    get listenerCount() { return [...snapshotListeners.values()].flat().length; },
    storageObjects,
    storageApi: {
      ref: (_storage, location) => location,
      getMetadata: async location => {
        if (!storageObjects.has(location)) throw Object.assign(new Error('File not found'), { code: 'storage/object-not-found' });
        return { size: 3 };
      },
    },
    emitDocument(documentPath, data, metadata = {}) {
      if (data === undefined) documents.delete(documentPath);
      else documents.set(documentPath, data);
      const key = `doc:${documentPath}`;
      (snapshotListeners.get(key) || []).forEach(({ next }) => next({
        ...snapshotFor({ path: documentPath, kind: 'doc' }),
        metadata: {
          fromCache: false,
          hasPendingWrites: false,
          ...metadata,
        },
      }));
    },
    emitCollection(collectionPath, items, metadata = {}, changes = []) {
      const key = `collection:${collectionPath}`;
      const docs = items.map(({ id, data }) => ({
        id,
        ref: { path: `${collectionPath}/${id}`, kind: 'doc' },
        data: () => data,
      }));
      (snapshotListeners.get(key) || []).forEach(({ next }) => next({
        docs,
        docChanges: () => changes.map(change => ({ ...change, doc: docs[change.newIndex] })),
        empty: docs.length === 0,
        metadata: {
          fromCache: false,
          hasPendingWrites: false,
          ...metadata,
        },
      }));
    },
    setTransactionFailure(error) {
      transactionFailure = error;
    },
    setAfterCollectionRead(callback) {
      afterCollectionRead = callback;
    },
    api: {
      collection,
      doc,
      getDoc: async (reference) => snapshotFor(reference),
      getDocFromServer: async (reference) => snapshotFor(reference),
      getDocs: async (reference) => collectionSnapshotFor(reference),
      getDocsFromServer: async (reference) => {
        const snapshot = collectionSnapshotFor(reference);
        afterCollectionRead?.(reference);
        return snapshot;
      },
      onSnapshot: (reference, ...args) => {
        const callbacks = args.filter((argument) => typeof argument === 'function');
        const listener = { next: callbacks[0], error: callbacks[1] };
        const key = `${reference.kind}:${reference.path}`;
        const listeners = snapshotListeners.get(key) || [];
        listeners.push(listener);
        snapshotListeners.set(key, listeners);
        return () => {
          snapshotListeners.set(
            key,
            (snapshotListeners.get(key) || []).filter((item) => item !== listener),
          );
        };
      },
      query: (reference) => reference,
      runTransaction,
      serverTimestamp: () => ({ __serverTimestamp: true }),
      setDoc: async (reference, value) => documents.set(reference.path, value),
      updateDoc: async (reference, value) => {
        if (!documents.has(reference.path)) {
          const error = new Error(`Document does not exist: ${reference.path}`);
          error.code = 'not-found';
          throw error;
        }
        const resolved = Object.fromEntries(Object.entries(value).map(([key, item]) => [
          key, item?.__serverTimestamp ? Date.now() : item,
        ]));
        documents.set(reference.path, { ...documents.get(reference.path), ...resolved });
      },
      waitForPendingWrites: async () => {},
      where: () => ({}),
      writeBatch: () => {
        const writes = [];
        return {
          delete(reference) { writes.push(() => documents.delete(reference.path)); },
          set(reference, value) { writes.push(() => documents.set(reference.path, { ...documents.get(reference.path), ...value })); },
          async commit() { writes.forEach(write => write()); },
        };
      },
    },
  };
};

const compileModule = (filePath, mocks = new Map()) => {
  const source = fs.readFileSync(filePath, 'utf8');
  const transformed = babel.transformSync(source, {
    filename: filePath,
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code;
  const testModule = new Module(filePath, module);
  testModule.filename = filePath;
  testModule.paths = Module._nodeModulePaths(path.dirname(filePath));
  const originalRequire = testModule.require.bind(testModule);
  testModule.require = (request) => (
    mocks.has(request) ? mocks.get(request) : originalRequire(request)
  );
  testModule._compile(transformed, filePath);
  return testModule.exports;
};

const scheduleSync = compileModule(path.resolve(__dirname, '../src/utils/scheduleSync.js'), new Map([
  ['./scheduleDisplay', compileModule(path.resolve(__dirname, '../src/utils/scheduleDisplay.js'))],
]));

const loadFirestore = (fakes) => {
  const mocks = new Map([
    ['firebase/firestore', fakes.api],
    ['firebase/storage', fakes.storageApi],
    ['./firebase', { db: { name: 'test-db' } }],
    ['./createDefaultData', { __esModule: true, default: () => ({ global: {}, schedules: [] }) }],
    ['../services/accountDeletionService', { deleteAllUserCloudData: async () => ({}) }],
    ['../utils/analytics/crashlytics', { logCrashlyticsError: () => {} }],
    ['../utils/deviceService', { getDeviceId: async () => 'device-1' }],
    ['../utils/scheduleDataFingerprint', require('../src/utils/scheduleDataFingerprint.js')],
    ['../utils/scheduleSync', scheduleSync],
  ]);
  return compileModule(firestorePath, mocks);
};

const flushAsyncWork = async (turns = 3) => {
  for (let index = 0; index < turns; index += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

test('widget reads fetch only the selected server document and reject revoked device sessions', async () => {
  const fakes = makeFakes([
    { path: 'users/user-1/devices/device-1', data: { status: 'active' } },
    { path: 'users/user-1/schedules/selected', data: { version: 4, lastModified: 10, name: 'Remote lesson' } },
  ]);
  const firestore = loadFirestore(fakes);
  const paths = [];
  const read = fakes.api.getDocFromServer;
  fakes.api.getDocFromServer = async ref => { paths.push(ref.path); return read(ref); };
  const schedule = await firestore.getWidgetScheduleFromServer('user-1', 'selected');
  assert.equal(schedule.id, 'selected');
  assert.equal(schedule.lastSynced, 10);
  assert.deepEqual(paths.sort(), ['users/user-1/devices/device-1', 'users/user-1/schedules/selected']);
  fakes.documents.set('users/user-1/schedules/selected', { version: 5, lastModified: 11, isDeleted: true });
  assert.equal(await firestore.getWidgetScheduleFromServer('user-1', 'selected'), null);
  assert.equal(await firestore.getWidgetScheduleFromServer('user-1', 'missing'), null);
  fakes.documents.set('users/user-1/devices/device-1', { status: 'revoked' });
  await assert.rejects(firestore.getWidgetScheduleFromServer('user-1', 'selected'), { code: 'device/revoked' });
});

for (const read of ['getSchedule', 'getScheduleFromServer']) {
  test(`${read} starts independent settings and schedule reads together`, async () => {
    const fakes = makeFakes();
    const suffix = read === 'getScheduleFromServer' ? 'FromServer' : '';
    let release, collectionStarted = false;
    const settings = new Promise(resolve => { release = resolve; });
    fakes.api[`getDoc${suffix}`] = () => settings;
    fakes.api[`getDocs${suffix}`] = async () => { collectionStarted = true; return { docs: [] }; };
    const firestore = loadFirestore(fakes);
    const reading = firestore[read]('user-1');
    await flushAsyncWork();
    const startedBeforeSettingsFinished = collectionStarted;
    release({ exists: () => false });
    await reading;
    assert.equal(startedBeforeSettingsFinished, true);
  });
}

test('a stalled device heartbeat cannot hold an acknowledged schedule commit open', async () => {
  const fakes = makeFakes();
  let release, completed = false;
  const heartbeat = new Promise(resolve => { release = resolve; });
  fakes.api.updateDoc = () => heartbeat;
  const firestore = loadFirestore(fakes);
  const saving = firestore.saveSchedule('user-1', {
    schedules: [{ id: 'new', name: 'Durable', version: 0, lastModified: 2, lastSynced: 0 }],
  }, true).then(result => { completed = true; return result; });
  await flushAsyncWork();
  const completedBeforeHeartbeat = completed;
  release();
  const committed = await saving;
  assert.equal(completedBeforeHeartbeat, true);
  assert.equal(committed.schedules[0].name, 'Durable');
});

test('a failed save reports the network error without queuing a device heartbeat', async () => {
  const fakes = makeFakes();
  const failure = Object.assign(new Error('Offline'), { code: 'unavailable' });
  fakes.setTransactionFailure(failure);
  let heartbeats = 0;
  fakes.api.updateDoc = async () => { heartbeats++; };
  const firestore = loadFirestore(fakes);
  await assert.rejects(firestore.saveSchedule('user-1', { schedules: [{ id: 'new' }] }), { code: 'unavailable' });
  assert.equal(heartbeats, 0);
});

test('an open third device applies realtime snapshots in server order', async () => {
  const fakes = makeFakes();
  const firestore = loadFirestore(fakes);
  const events = [];
  let releaseVersion11;
  const version11Gate = new Promise((resolve) => {
    releaseVersion11 = resolve;
  });

  const unsubscribe = firestore.subscribeToSchedule('user-live', async (payload) => {
    const version = payload.schedules[0]?.version || 0;
    events.push(`start:${version}`);
    if (version === 11) await version11Gate;
    events.push(`end:${version}`);
  });

  fakes.emitDocument('users/user-live/global/settings', {
    version: 1,
    lastModified: 10,
  });
  fakes.emitCollection('users/user-live/schedules', [{
    id: 'main',
    data: { version: 11, lastModified: 110, name: 'First winner' },
  }]);
  await flushAsyncWork();

  fakes.emitCollection('users/user-live/schedules', [{
    id: 'main',
    data: { version: 12, lastModified: 120, name: 'Conflict choice' },
  }], {}, [{ type: 'modified', oldIndex: 0, newIndex: 0 }]);
  await flushAsyncWork();
  assert.deepEqual(events, ['start:11']);

  releaseVersion11();
  await flushAsyncWork(5);
  assert.deepEqual(events, [
    'start:11',
    'end:11',
    'start:12',
    'end:12',
  ]);
  unsubscribe();
});

test('realtime updates decode only changed documents and preserve previous deliveries', async () => {
  const fakes = makeFakes();
  const firestore = loadFirestore(fakes);
  const deliveries = [];
  const errors = [];
  const unsubscribe = firestore.subscribeToSchedule('delta', (data, cached, meta) => {
    deliveries.push({ data, cached, meta });
  }, error => errors.push(error));
  const path = 'users/delta/schedules';
  const item = id => ({ id, data: { name: id, version: 1, lastModified: 10 } });
  fakes.emitDocument('users/delta/global/settings', { version: 1, lastModified: 10 });
  fakes.emitCollection(path, [item('a'), item('b'), item('c')], { fromCache: true });
  const untouched = { id: 'b', data: { get name() { throw new Error('Unexpected document decode'); } } };
  fakes.emitCollection(path, [item('a'), untouched, item('c')]);
  fakes.emitCollection(path, [untouched, { id: 'c', data: { name: 'edited', version: 2, lastModified: 20 } }, item('d')], {}, [
    { type: 'removed', oldIndex: 0, newIndex: -1 },
    { type: 'modified', oldIndex: 1, newIndex: 1 },
    { type: 'added', oldIndex: -1, newIndex: 2 },
  ]);
  fakes.emitDocument('users/delta/global/settings', { version: 2, lastModified: 20 });
  await flushAsyncWork(6);
  unsubscribe();
  assert.deepEqual(errors, []);
  assert.equal(deliveries.length, 4);
  const [cached, confirmed, changed, settings] = deliveries;
  assert.equal(cached.cached, true);
  assert.equal(confirmed.meta.hasDataChanged, false);
  assert.equal(confirmed.data.schedules, cached.data.schedules);
  assert.deepEqual(cached.data.schedules.map(row => row.name), ['a', 'b', 'c']);
  assert.deepEqual(changed.data.schedules.map(row => row.name), ['b', 'edited', 'd']);
  assert.equal(changed.data.schedules[0], cached.data.schedules[1]);
  assert.equal(settings.data.schedules, changed.data.schedules);
});

test('server acknowledgement is delivered after a pending snapshot with identical data', async () => {
  const fakes = makeFakes();
  const firestore = loadFirestore(fakes);
  const deliveries = [];
  const unsubscribe = firestore.subscribeToSchedule('user-pending', async (_payload, _cache, metadata) => {
    deliveries.push(metadata);
  });

  fakes.emitDocument('users/user-pending/global/settings', {
    version: 1,
    lastModified: 10,
  });
  const items = [{
    id: 'main',
    data: { version: 12, lastModified: 120, name: 'Resolved' },
  }];
  fakes.emitCollection(
    'users/user-pending/schedules',
    items,
    { hasPendingWrites: true },
  );
  await flushAsyncWork();
  fakes.emitCollection(
    'users/user-pending/schedules',
    items,
    { hasPendingWrites: false },
  );
  await flushAsyncWork();

  assert.equal(deliveries.length, 2);
  assert.equal(deliveries[0].hasPendingWrites, true);
  assert.equal(deliveries[1].hasPendingWrites, false);
  assert.equal(deliveries[1].hasDataChanged, false);
  assert.equal(deliveries[1].pendingStateChanged, true);
  unsubscribe();
});

test('transaction increments the authoritative version and acknowledges only after commit', async () => {
  const fakes = makeFakes([{
    path: 'users/user-1/schedules/schedule-1',
    data: { version: 3, lastModified: 100 },
  }]);
  const firestore = loadFirestore(fakes);
  const result = await firestore.saveSchedule('user-1', {
    schedules: [{
      id: 'schedule-1',
      name: 'Offline edit',
      subjects: [{ id: 'math', name: 'Mathematics', note: undefined }],
      schedule: [{ week1: [{ subjectId: 'math' }] }],
      version: 3,
      baseVersion: 3,
      lastModified: 150,
      lastSynced: 100,
    }],
  }, true);

  assert.deepEqual(result.schedules[0].subjects, [{ id: 'math', name: 'Mathematics' }]);
  assert.equal(result.schedules[0].version, 4);
  assert.equal(result.schedules[0].baseVersion, 4);
  assert.equal(result.schedules[0].lastSynced, result.committedAt);
  assert.equal(fakes.documents.get('users/user-1/schedules/schedule-1').name, 'Offline edit');
  assert.equal(fakes.documents.get('users/user-1/schedules/schedule-1').version, 4);
  assert.equal(fakes.documents.get('users/user-1/schedules/schedule-1').id, undefined);
  assert.equal(fakes.documents.get('users/user-1/schedules/schedule-1').baseVersion, undefined);
  assert.equal(fakes.documents.get('users/user-1/schedules/schedule-1').lastSynced, undefined);
  assert.equal(fakes.documents.get('users/user-1/schedules/schedule-1')._p, undefined);
  assert.deepEqual(
    fakes.documents.get('users/user-1/schedules/schedule-1').subjects,
    [{ id: 'math', name: 'Mathematics' }],
  );
  assert.equal(
    fakes.documents.get('users/user-1/schedules/schedule-1').schedule[0].week1[0].subjectId,
    'math',
  );
});

test('a task edit uploads only the changed list and version fields while acknowledging the whole schedule', async () => {
  const path = 'users/patch/schedules/main';
  const initial = {
    version: 3, lastModified: 100, name: 'School',
    tasks: [{ id: 'homework', text: 'Read', completed: false }],
    subjects: [{ id: 'math', name: 'Math' }],
    schedule: [{ week1: [{ subjectId: 'math' }] }],
  };
  const fakes = makeFakes([{ path, data: initial }]);
  const firestore = loadFirestore(fakes);
  const edited = { ...structuredClone(initial), id: 'main', baseVersion: 3, lastSynced: 100 };
  edited.tasks[0].completed = true;
  const result = await firestore.saveSchedule('patch', { schedules: [edited] }, true);
  assert.equal(fakes.commits.length, 1);
  const [write] = fakes.commits;
  assert.equal(write.options.merge, true);
  assert.deepEqual(Object.keys(write.value).sort(), ['lastModified', 'tasks', 'version']);
  assert.deepEqual(fakes.documents.get(path), { ...initial, tasks: edited.tasks, version: 4, lastModified: result.committedAt });
  assert.deepEqual(result.schedules[0].schedule, initial.schedule);
  assert.equal(result.schedules[0].lastSynced, result.committedAt);
});

test('a follower uploads only their own tasks beside a subscription the server has since updated', async () => {
  const path = 'users/follower/schedules/live-1';
  const liveCode = 'LIVE' + 'A'.repeat(28);
  const stored = { version: 6, lastModified: 500, liveCode, includeTasks: true, allowTasks: true, sourceVersion: 9,
    editAccess: 'editor', editPermissions: ['changeTime'] };
  const fakes = makeFakes([{ path, data: stored }]);
  const firestore = loadFirestore(fakes);
  const tasks = [{ id: 'mine', text: 'Read', completed: false }];
  const draft = {
    id: 'live-1', liveCode, includeTasks: true, allowTasks: true, sourceVersion: 7, version: 4, baseVersion: 4,
    editAccess: 'editor', editPermissions: ['addClass', 'deleteClass'],
    lastModified: 600, lastSynced: 400, tasks, liveCache: { name: 'Group' },
  };
  const result = await firestore.saveSchedule('follower', { schedules: [draft] }, true);
  assert.deepEqual(Object.keys(fakes.commits[0].value).sort(), ['lastModified', 'tasks', 'version']);
  assert.deepEqual(fakes.documents.get(path), { ...stored, tasks, version: 7, lastModified: result.committedAt });
  assert.equal(result.schedules[0].sourceVersion, 9, 'the server fields come from the stored subscription');
  assert.deepEqual(result.schedules[0].editPermissions, ['changeTime'], 'a private task cannot restore older permissions');
  assert.equal(result.schedules[0].liveCache, undefined);

  const ended = makeFakes([{ path, data: { version: 8, lastModified: 700, isDeleted: true } }]);
  const removed = await loadFirestore(ended).saveSchedule('follower', { schedules: [draft] }, true);
  assert.equal(ended.commits.length, 0, 'an ended subscription is not written again');
  assert.equal(removed.schedules[0].isDeleted, true);
});

test('a follower syncs only a short private completion record and keeps the full history on device', async () => {
  const { getLiveScheduleView, setLiveOwnerTaskCompleted } = require('../src/utils/liveScheduleData.js');
  const path = 'users/follower/schedules/live-1';
  const stored = { version: 1, lastModified: 100, liveCode: 'LIVE' + 'B'.repeat(28), includeTasks: true, sourceVersion: 2 };
  const fakes = makeFakes([{ path, data: stored }]);
  const task = { id: 'shared', text: 'Read '.repeat(50), lessonRef: { date: '2026-12-20' }, subtasks: [{ title: 'Part one' }] };
  const liveCache = { sourceVersion: 2, tasks: [task], removedOwnerTasks: [{ id: 'old', text: 'Deleted' }] };
  const draft = setLiveOwnerTaskCompleted({ ...stored, id: 'live-1', liveCache, lastModified: 200 }, task,
    { completed: true, completedAt: 150, completedDeadline: 175 });
  const result = await loadFirestore(fakes).saveSchedule('follower', { schedules: [draft] }, true);
  assert.deepEqual(Object.keys(fakes.commits[0].value).sort(), ['completedOwnerTasks', 'lastModified', 'version']);
  const [record] = fakes.documents.get(path).completedOwnerTasks;
  assert.deepEqual(record, {
    id: task.id, text: task.text.slice(0, 95) + '…', date: '2026-12-20',
    sourceVersion: 2, completedAt: 150, completedDeadline: 175,
  });
  const otherDevice = getLiveScheduleView({ ...result.schedules[0], sourceVersion: 3, liveCache: { sourceVersion: 3, tasks: [] } });
  assert.equal(otherDevice.removedOwnerTasks.length, 1);
  assert.equal(otherDevice.removedOwnerTasks[0].completed, true);
  assert.equal(otherDevice.removedOwnerTasks[0].text, record.text);
});

test('removing a field or using a literal dotted key preserves document replacement semantics', async () => {
  const path = 'users/replace/schedules/main';
  for (const extra of [{}, { 'detail.key': 'updated', color: 'blue' }]) {
    const fakes = makeFakes([{ path, data: { version: 1, lastModified: 10, color: 'blue' } }]);
    const firestore = loadFirestore(fakes);
    await firestore.saveSchedule('replace', { schedules: [{ id: 'main', version: 1, lastModified: 20, ...extra }] });
    assert.equal(fakes.commits[0].options, undefined);
    const stored = fakes.documents.get(path);
    assert.equal(stored.color, extra.color);
    assert.equal(stored['detail.key'], extra['detail.key']);
    assert.equal(stored.version, 2);
  }
});

test('a zero base rejects a colliding document even with a stale nonzero version', async () => {
  const path = 'users/collision/schedules/main';
  const fakes = makeFakes([{ path, data: { version: 1, name: 'Cloud', lastModified: 1 } }]);
  const firestore = loadFirestore(fakes);
  await assert.rejects(firestore.saveSchedule('collision', {
    schedules: [{ id: 'main', version: 1, baseVersion: 0, lastSynced: 0, name: 'Local' }],
  }), { code: 'sync/conflict' });
  assert.equal(fakes.documents.get(path).name, 'Cloud');
});

test('a version conflict takes precedence over attachment validation of the stale draft', async () => {
  const fakes = makeFakes([{
    path: 'users/stale/global/settings', data: { version: 4, lastModified: 200, fileLibrary: [] },
  }]);
  const firestore = loadFirestore(fakes);
  await assert.rejects(firestore.saveSchedule('stale', {
    global: { version: 3, lastModified: 220, fileLibrary: [{ storagePath: 'users/stale/attachments/missing' }] },
  }), { code: 'sync/conflict' });
  assert.equal(fakes.commits.length, 0);
});

test('stale device cannot overwrite a newer cloud version', async () => {
  const fakes = makeFakes([{
    path: 'users/user-2/schedules/schedule-1',
    data: { version: 5, lastModified: 200, name: 'New cloud value' },
  }]);
  const firestore = loadFirestore(fakes);

  await assert.rejects(
    () => firestore.saveSchedule('user-2', {
      schedules: [{
        id: 'schedule-1',
        name: 'Stale offline value',
        version: 4,
        baseVersion: 4,
        lastModified: 300,
        lastSynced: 100,
      }],
    }, true),
    (error) => error.code === 'sync/conflict',
  );
  assert.equal(
    fakes.documents.get('users/user-2/schedules/schedule-1').name,
    'New cloud value',
  );
});

test('a successful save stays clean when the device clock moves backwards', async () => {
  const fakes = makeFakes();
  const firestore = loadFirestore(fakes);
  const future = Date.now() + 86400000;
  const result = await firestore.saveSchedule('clock-user', {
    global: { version: 0, baseVersion: 0, lastModified: future, lastSynced: 0 },
    schedules: [{ id: 'main', version: 0, baseVersion: 0, lastModified: future + 1, lastSynced: 0 }],
  }, true);
  assert.ok(result.global.lastSynced >= result.global.lastModified);
  assert.ok(result.schedules[0].lastSynced >= result.schedules[0].lastModified);
});

test('committing missing cloud settings clears the temporary missing-document marker', async () => {
  const fakes = makeFakes();
  const firestore = loadFirestore(fakes);
  const result = await firestore.saveSchedule('missing-global', {
    global: { version: 0, baseVersion: 0, lastModified: 10, lastSynced: 0, _cloudMissing: true },
  }, true);
  assert.equal('_cloudMissing' in result.global, false);
  assert.equal('_cloudMissing' in fakes.documents.get('users/missing-global/global/settings'), false);
});

test('an unsupported realtime cloud schema reaches the error handler without replacing data', async () => {
  const fakes = makeFakes();
  const firestore = loadFirestore(fakes);
  const errors = [], deliveries = [];
  const unsubscribe = firestore.subscribeToSchedule('schema-user', payload => deliveries.push(payload), error => errors.push(error));
  assert.equal(fakes.listenerCount, 2);
  assert.doesNotThrow(() => fakes.emitDocument('users/schema-user/global/settings', { _c: 'old-format', _p: 'data' }));
  fakes.emitCollection('users/schema-user/schedules', []);
  await flushAsyncWork();
  assert.equal(errors[0]?.code, 'sync/unsupported-cloud-schema');
  assert.equal(deliveries.length, 0);
  assert.equal(fakes.listenerCount, 0);
  unsubscribe();
});

test('a failed schedule listener releases the settings listener and reports the failure once', () => {
  const fakes = makeFakes();
  const listen = fakes.api.onSnapshot;
  let fail;
  fakes.api.onSnapshot = (ref, options, next, error) => {
    const stop = listen(ref, options, next, error);
    if (ref.kind === 'collection') fail = reason => { stop(); error(reason); };
    return stop;
  };
  const firestore = loadFirestore(fakes);
  const errors = [];
  const unsubscribe = firestore.subscribeToSchedule('failed', () => {}, error => errors.push(error));
  const denied = Object.assign(new Error('Access denied'), { code: 'permission-denied' });
  fail(denied);
  assert.equal(fakes.listenerCount, 0);
  fail(denied);
  unsubscribe();
  assert.deepEqual(errors, [denied]);
});

test('a failure while registering the second listener releases the first', () => {
  const fakes = makeFakes();
  const listen = fakes.api.onSnapshot;
  const failure = new Error('Failed to start the schedule listener');
  fakes.api.onSnapshot = (ref, ...args) => {
    if (ref.kind === 'collection') throw failure;
    return listen(ref, ...args);
  };
  const firestore = loadFirestore(fakes);
  const errors = [];
  const unsubscribe = firestore.subscribeToSchedule('partial', () => {}, error => errors.push(error));
  assert.deepEqual(errors, [failure]);
  assert.equal(fakes.listenerCount, 0);
  unsubscribe();
});

test('a delivery that rejects after unsubscribing cannot surface a stale error', async () => {
  const fakes = makeFakes();
  const firestore = loadFirestore(fakes);
  const errors = [];
  const delivery = Promise.withResolvers();
  const started = Promise.withResolvers();
  const unsubscribe = firestore.subscribeToSchedule('old', () => {
    started.resolve();
    return delivery.promise;
  }, error => errors.push(error));
  fakes.emitDocument('users/old/global/settings', { version: 1, lastModified: 10 });
  fakes.emitCollection('users/old/schedules', []);
  await started.promise;
  unsubscribe();
  delivery.reject(new Error('Unable to apply an old snapshot'));
  await flushAsyncWork();
  assert.deepEqual(errors, []);
});

test('missing cloud document is a conflict for a previously synced active schedule', async () => {
  const fakes = makeFakes();
  const firestore = loadFirestore(fakes);
  await assert.rejects(
    () => firestore.saveSchedule('user-3', {
      schedules: [{
        id: 'schedule-1',
        name: 'Returning device copy',
        version: 3,
        baseVersion: 3,
        lastModified: 200,
        lastSynced: 100,
      }],
    }, true),
    (error) => error.code === 'sync/conflict',
  );
  assert.equal(fakes.documents.has('users/user-3/schedules/schedule-1'), false);
});

test('never-synced schedule can be safely created without overwriting another id', async () => {
  const fakes = makeFakes();
  const firestore = loadFirestore(fakes);
  const result = await firestore.saveSchedule('user-4', {
    schedules: [{
      id: 'new-id',
      name: 'New offline schedule',
      version: 0,
      baseVersion: 0,
      lastModified: 20,
      lastSynced: 0,
    }],
  }, true);
  assert.equal(result.schedules[0].version, 1);
  assert.equal(fakes.documents.get('users/user-4/schedules/new-id').version, 1);
});

test('compressed cloud documents are rejected instead of migrated', async () => {
  const fakes = makeFakes([{
    path: 'users/user-legacy/schedules/legacy-id',
    data: { _c: 'planit.lz.v1', _p: 'old-payload', version: 1, lastModified: 10 },
  }]);
  const firestore = loadFirestore(fakes);
  await assert.rejects(
    () => firestore.saveSchedule('user-legacy', {
      schedules: [{
        id: 'legacy-id',
        name: 'No automatic migration',
        version: 1,
        baseVersion: 1,
        lastModified: 20,
        lastSynced: 10,
      }],
    }, true),
    (error) => error.code === 'sync/unsupported-cloud-schema',
  );
  assert.equal(fakes.documents.get('users/user-legacy/schedules/legacy-id')._p, 'old-payload');
});

test('a schedule conflict reports independent write failures and committed schedules', async () => {
  const fakes = makeFakes([
    {
      path: 'users/user-independent/schedules/a',
      data: { version: 5, lastModified: 500, name: 'Newer A' },
    },
    {
      path: 'users/user-independent/schedules/b',
      data: { version: 2, lastModified: 200, name: 'Old B' },
    },
  ]);
  const failedWrite = new Error('Network unavailable for schedule C');
  const runTransaction = fakes.api.runTransaction;
  fakes.api.runTransaction = (db, operation) => runTransaction(db, transaction => operation({
    ...transaction,
    get(reference) {
      if (reference.path.endsWith('/schedules/c')) throw failedWrite;
      return transaction.get(reference);
    },
  }));
  const firestore = loadFirestore(fakes);

  await assert.rejects(
    () => firestore.saveSchedule('user-independent', {
      schedules: [
        { id: 'a', name: 'Stale A', version: 4, baseVersion: 4, lastModified: 600, lastSynced: 400 },
        { id: 'b', name: 'Updated B', version: 2, baseVersion: 2, lastModified: 300, lastSynced: 200 },
        { id: 'c', name: 'New C' },
      ],
    }, true),
    (error) => {
      assert.equal(error.code, 'sync/conflict');
      assert.equal(error.committed.schedules.length, 1);
      assert.equal(error.committed.schedules[0].id, 'b');
      assert.deepEqual(error.failures, [failedWrite]);
      return true;
    },
  );

  assert.equal(fakes.documents.get('users/user-independent/schedules/a').name, 'Newer A');
  assert.equal(fakes.documents.get('users/user-independent/schedules/b').name, 'Updated B');
  assert.equal(fakes.documents.get('users/user-independent/schedules/b').version, 3);
});

test('a global settings conflict does not block an independent schedule save', async () => {
  const fakes = makeFakes([
    {
      path: 'users/user-global-independent/global/settings',
      data: { version: 4, lastModified: 400, language: 'uk' },
    },
    {
      path: 'users/user-global-independent/schedules/main',
      data: { version: 1, lastModified: 100, name: 'Before' },
    },
  ]);
  const firestore = loadFirestore(fakes);

  await assert.rejects(
    () => firestore.saveSchedule('user-global-independent', {
      global: { version: 3, baseVersion: 3, lastModified: 500, lastSynced: 300, language: 'en' },
      schedules: [{ id: 'main', version: 1, baseVersion: 1, lastModified: 200, lastSynced: 100, name: 'After' }],
    }, true),
    (error) => {
      assert.equal(error.code, 'sync/conflict');
      assert.equal(error.committed.global, null);
      assert.equal(error.committed.schedules[0].id, 'main');
      return true;
    },
  );

  assert.equal(fakes.documents.get('users/user-global-independent/global/settings').language, 'uk');
  assert.equal(fakes.documents.get('users/user-global-independent/schedules/main').name, 'After');
});

test('an attachment deletion intent commits only with the schedule changes that remove its references', async () => {
  const globalPath = 'users/owner/global/settings';
  const schedulePath = 'users/owner/schedules/main';
  const storagePath = 'users/owner/attachments/file/first/document.pdf';
  const file = { id: 'file', storagePath };
  const global = { version: 1, lastModified: 100, fileLibrary: [file] };
  const schedule = { version: 2, lastModified: 200, tasks: [{ attachments: [{ fileId: file.id }] }] };
  const fakes = makeFakes([{ path: globalPath, data: global }, { path: schedulePath, data: schedule }]);
  const firestore = loadFirestore(fakes);
  const draft = {
    global: { ...global, fileLibrary: [], attachmentDeletionQueue: [{ storagePath, fileId: file.id }] },
    schedules: [{ id: 'main', version: 1, lastModified: 300, tasks: [] }],
  };

  await assert.rejects(firestore.saveSchedule('owner', draft, true), error => {
    assert.equal(error.code, 'sync/conflict');
    assert.equal(error.committed.global, null);
    assert.deepEqual(error.committed.schedules, []);
    return true;
  });
  assert.deepEqual(fakes.documents.get(globalPath), global);
  assert.deepEqual(fakes.documents.get(schedulePath), schedule);

  draft.schedules[0].version = 2;
  const committed = await firestore.saveSchedule('owner', draft, true);
  assert.equal(committed.global.version, 2);
  assert.equal(committed.schedules[0].version, 3);
  assert.deepEqual(fakes.documents.get(globalPath).attachmentDeletionQueue, draft.global.attachmentDeletionQueue);
  assert.deepEqual(fakes.documents.get(schedulePath).tasks, []);
});

test('only deleting a missing schedule skips checking unpublished attachment references', async t => {
  const path = 'users/owner/schedules/draft';
  const storagePath = 'users/owner/attachments/file/new/note.pdf';
  const fakes = makeFakes();
  const metadata = t.mock.method(fakes.storageApi, 'getMetadata');
  const firestore = loadFirestore(fakes);
  const remove = (baseVersion) => firestore.saveSchedule('owner', {
    schedules: [{
      id: 'draft', version: baseVersion, baseVersion, lastModified: 250, isDeleted: true, deletedAt: 250,
      tasks: [{ attachments: [{ storagePath }] }],
    }],
  }, true);

  const result = await remove(0);
  assert.ok(result.schedules[0].lastSynced >= 250);
  assert.equal(result.schedules[0].version, 0);
  assert.equal(fakes.documents.has(path), false);
  assert.equal(metadata.mock.callCount(), 0);

  const existing = { version: 3, lastModified: 200, tasks: [{ attachments: [{ fileId: 'old' }] }] };
  fakes.documents.set(path, existing);
  await assert.rejects(remove(2), { code: 'sync/conflict' });
  assert.equal(metadata.mock.callCount(), 0);
  await assert.rejects(remove(3), { code: 'sync/attachment-unavailable' });
  assert.equal(metadata.mock.callCount(), 1);
  assert.deepEqual(fakes.documents.get(path), existing);
  fakes.storageObjects.add(storagePath);
  await remove(3);
  assert.equal(fakes.documents.get(path).isDeleted, true);
  assert.equal(fakes.documents.get(path).version, 4);
});

test('a stale device cannot add a reference to an attachment being removed or already unavailable', async () => {
  const globalPath = 'users/owner/global/settings';
  const schedulePath = 'users/owner/schedules/main';
  const storagePath = 'users/owner/attachments/file/first/document.pdf';
  const schedule = { version: 1, lastModified: 100, tasks: [] };
  const fakes = makeFakes([
    { path: globalPath, data: { version: 2, lastModified: 200, attachmentDeletionQueue: [{ fileId: 'file', storagePath }] } },
    { path: schedulePath, data: schedule },
  ]);
  const firestore = loadFirestore(fakes);
  const saveReference = (attachment) => firestore.saveSchedule('owner', {
    schedules: [{ id: 'main', ...schedule, tasks: [{ attachments: [attachment] }] }],
  }, true);

  fakes.storageObjects.add(storagePath);
  await assert.rejects(saveReference({ fileId: 'file', storagePath }), { code: 'sync/attachment-unavailable' });
  await assert.rejects(saveReference({ fileId: 'file' }), { code: 'sync/attachment-unavailable' });
  fakes.storageObjects.delete(storagePath);
  fakes.documents.set(globalPath, { version: 3, lastModified: 300, attachmentDeletionQueue: [] });
  await assert.rejects(saveReference({ fileId: 'file', storagePath }), { code: 'sync/attachment-unavailable' });
  fakes.documents.set(globalPath, { version: 4, lastModified: 400, fileLibrary: [{ id: 'file', storagePath }] });
  await assert.rejects(saveReference({ fileId: 'file' }), { code: 'sync/attachment-unavailable' });
  assert.deepEqual(fakes.documents.get(schedulePath), schedule);
});

test('a new attachment and its schedule reference commit together once the cloud bytes exist', async () => {
  const globalPath = 'users/owner/global/settings';
  const schedulePath = 'users/owner/schedules/main';
  const storagePath = 'users/owner/attachments/file/new/document.pdf';
  const global = { version: 1, lastModified: 100, fileLibrary: [] };
  const schedule = { version: 1, lastModified: 100, tasks: [] };
  const fakes = makeFakes([
    { path: globalPath, data: global },
    { path: schedulePath, data: schedule },
  ]);
  const firestore = loadFirestore(fakes);
  const draft = {
    global: { ...global, fileLibrary: [{ id: 'file', storagePath }] },
    schedules: [{ ...schedule, id: 'main', tasks: [{ attachments: [{ fileId: 'file' }] }] }],
  };

  await assert.rejects(firestore.saveSchedule('owner', draft, true), { code: 'sync/attachment-unavailable' });
  assert.deepEqual(fakes.documents.get(globalPath), global);
  assert.deepEqual(fakes.documents.get(schedulePath), schedule);

  fakes.storageObjects.add(storagePath);
  const result = await firestore.saveSchedule('owner', draft, true);
  assert.equal(result.global.version, 2);
  assert.equal(result.schedules[0].version, 2);
});

test('unrelated edits preserve pre-existing references from legacy schedules', async () => {
  const schedulePath = 'users/owner/schedules/main';
  const tasks = [{ attachments: [{ fileId: 'older-reference' }] }];
  const schedule = { version: 1, lastModified: 100, tasks };
  const fakes = makeFakes([{ path: schedulePath, data: schedule }]);
  const firestore = loadFirestore(fakes);
  await firestore.saveSchedule('owner', {
    schedules: [{ ...schedule, id: 'main', name: 'New name' }],
  }, true);
  assert.deepEqual(fakes.documents.get(schedulePath).tasks, tasks);
  assert.equal(fakes.documents.get(schedulePath).name, 'New name');
  await assert.rejects(firestore.saveSchedule('owner', {
    schedules: [{ id: 'main', version: 2, lastModified: 200, tasks: [...tasks, ...tasks] }],
  }, true), { code: 'sync/attachment-unavailable' });
});

test('network and permission errors are rethrown instead of reported as success', async () => {
  const fakes = makeFakes();
  const networkError = new Error('permission denied');
  networkError.code = 'permission-denied';
  fakes.setTransactionFailure(networkError);
  const firestore = loadFirestore(fakes);
  await assert.rejects(
    () => firestore.saveSchedule('user-5', {
      schedules: [{ id: 'new-id', version: 0, baseVersion: 0, lastModified: 1, lastSynced: 0 }],
    }, true),
    (error) => error.code === 'permission-denied',
  );
});

test('account reset uses authoritative cloud versions and returns a fully deleted snapshot', async () => {
  const fakes = makeFakes([
    {
      path: 'users/user-reset/global/settings',
      data: {
        version: 4,
        lastModified: 400,
        currentScheduleId: 'main',
        language: 'uk',
      },
    },
    {
      path: 'users/user-reset/schedules/main',
      data: { version: 9, lastModified: 900, name: 'Newest cloud copy' },
    },
    {
      path: 'users/user-reset/schedules/already-deleted',
      data: {
        version: 3,
        lastModified: 300,
        deletedAt: 300,
        isDeleted: true,
      },
    },
  ]);
  const firestore = loadFirestore(fakes);

  const result = await firestore.resetUserSchedules('user-reset');

  assert.equal(result.global.currentScheduleId, null);
  assert.equal(result.global.language, 'uk');
  assert.equal(result.global.version, 5);
  assert.equal(result.schedules.length, 2);
  assert.equal(result.schedules.every((schedule) => schedule.isDeleted), true);
  assert.equal(result.schedules.find((schedule) => schedule.id === 'main').version, 10);
  assert.equal(
    fakes.documents.get('users/user-reset/schedules/main').isDeleted,
    true,
  );
  assert.equal(
    fakes.documents.get('users/user-reset/schedules/already-deleted').version,
    3,
  );
});

test('tombstones survive the minimum retention window even when every device is ahead', () => {
  const firestore = loadFirestore(makeFakes());
  const day = 24 * 60 * 60 * 1000;
  const now = 200 * day;
  assert.equal(firestore.isTombstoneSafeToDelete({
    isDeleted: true,
    deletedAt: now - day,
  }, now, now), false);
  assert.equal(firestore.isTombstoneSafeToDelete({
    isDeleted: true,
    deletedAt: now - 100 * day,
    deletionCommittedAt: now - day,
  }, now, now), false);
});

test('old tombstones are deleted only after the conservative device watermark', () => {
  const firestore = loadFirestore(makeFakes());
  const day = 24 * 60 * 60 * 1000;
  const now = 200 * day;
  const deletedAt = now - 100 * day;
  assert.equal(firestore.isTombstoneSafeToDelete({
    isDeleted: true,
    deletedAt,
  }, deletedAt - 1, now), false);
  assert.equal(firestore.isTombstoneSafeToDelete({
    isDeleted: true,
    deletedAt,
  }, deletedAt + 10 * 60 * 1000, now), true);
});

test('cleanup cannot delete a schedule restored by another device after the tombstone scan', async () => {
  const now = Date.now();
  const old = now - 100 * 86400000;
  const schedulePath = 'users/cleanup-user/schedules/restored';
  const fakes = makeFakes([
    { path: 'users/cleanup-user/devices/device-1', data: { status: 'active' } },
    { path: 'users/cleanup-user/global/settings', data: { version: 1, lastModified: 1, watermark: now, watermarkUpdatedAt: now } },
    { path: schedulePath, data: { version: 3, lastModified: old, deletedAt: old, isDeleted: true } },
    { path: 'users/cleanup-user/schedules/expired', data: { version: 2, lastModified: old, deletedAt: old, deletionCommittedAt: old, isDeleted: true } },
  ]);
  fakes.setAfterCollectionRead(reference => {
    if (reference.path === 'users/cleanup-user/schedules') {
      fakes.documents.set(schedulePath, { version: 4, lastModified: now, name: 'Restored by another device', isDeleted: false });
    }
  });
  const firestore = loadFirestore(fakes);
  await firestore.updateDeviceSyncTimeAndCleanUp('cleanup-user', { force: true });
  assert.equal(fakes.documents.get(schedulePath)?.name, 'Restored by another device');
  assert.equal(fakes.documents.has('users/cleanup-user/schedules/expired'), false);
});

test('cleanup limits concurrent transactions and starts legacy tombstone versions at one', async () => {
  const old = Date.now() - 100 * 86400000;
  const tombstones = Array.from({ length: 25 }, (_, index) => ({
    path: `users/owner/schedules/old-${index}`,
    data: { isDeleted: true, deletedAt: old, lastModified: old, ...(index === 0 ? {} : { version: 7 }) },
  }));
  const fakes = makeFakes([
    { path: 'users/owner/devices/device-1', data: { status: 'active' } },
    ...tombstones,
  ]);
  let inFlight = 0;
  let peak = 0;
  const runTransaction = fakes.api.runTransaction;
  fakes.api.runTransaction = async (...args) => {
    peak = Math.max(peak, ++inFlight);
    try {
      return await runTransaction(...args);
    } finally {
      inFlight--;
    }
  };
  await loadFirestore(fakes).updateDeviceSyncTimeAndCleanUp('owner', { force: true });

  assert.equal(peak, 10);
  for (const [index, { path: documentPath }] of tombstones.entries()) {
    const stored = fakes.documents.get(documentPath);
    assert.equal(stored.version, index === 0 ? 1 : 8);
    assert.ok(stored.deletionCommittedAt > old);
  }
});

test('cleanup uses the live device watermark and waits for a recently active unsynced device', async () => {
  const now = Date.now();
  const deletedAt = now - 100 * 86400000;
  const schedulePath = 'users/owner/schedules/deleted';
  const otherDevice = 'users/owner/devices/other-device';
  const fakes = makeFakes([
    { path: 'users/owner/devices/device-1', data: { status: 'active' } },
    { path: otherDevice, data: { status: 'active', lastSeenAt: now - 60000 } },
    { path: 'users/owner/global/settings', data: { version: 1, watermark: now, watermarkUpdatedAt: now } },
    { path: schedulePath, data: { version: 1, isDeleted: true, deletedAt, deletionCommittedAt: deletedAt } },
  ]);
  const firestore = loadFirestore(fakes);
  await firestore.updateDeviceSyncTimeAndCleanUp('owner', { force: true });
  assert.equal(fakes.documents.has(schedulePath), true);

  fakes.documents.set(otherDevice, { ...fakes.documents.get(otherDevice), lastSyncTime: now - 1000 });
  await firestore.updateDeviceSyncTimeAndCleanUp('owner', { force: true });
  assert.equal(fakes.documents.has(schedulePath), false);
});

test('delayed maintenance cannot advance a device watermark without a new snapshot', async t => {
  let now = Date.now();
  let scheduled;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(global, 'setTimeout', callback => { scheduled = callback; return 1; });
  const devicePath = 'users/owner/devices/device-1';
  const fakes = makeFakes([{ path: devicePath, data: { status: 'active' } }]);
  const firestore = loadFirestore(fakes);
  await firestore.updateDeviceSyncTimeAndCleanUp('owner', { force: true });
  now += 1000;
  await firestore.updateDeviceSyncTimeAndCleanUp('owner');
  const lastSyncTime = fakes.documents.get(devicePath).lastSyncTime;
  assert.equal(lastSyncTime, now);

  now += 30 * 60 * 1000;
  scheduled();
  await flushAsyncWork();
  assert.equal(fakes.documents.get(devicePath).lastSyncTime, lastSyncTime);
});

test('unsubscribing releases the delayed maintenance timer and rejects late callbacks', async t => {
  const timers = [], cleared = [];
  t.mock.method(global, 'setTimeout', callback => { timers.push(callback); return timers.length; });
  t.mock.method(global, 'clearTimeout', id => cleared.push(id));
  const fakes = makeFakes([
    { path: 'users/old/devices/device-1', data: { status: 'active' } },
    { path: 'users/old/global/settings', data: { version: 1, watermark: Date.now(), watermarkUpdatedAt: Date.now() } },
  ]);
  let writes = 0;
  const update = fakes.api.updateDoc;
  fakes.api.updateDoc = (...args) => { writes++; return update(...args); };
  const firestore = loadFirestore(fakes);
  const unsubscribe = firestore.subscribeToSchedule('old', () => {});
  await firestore.updateDeviceSyncTimeAndCleanUp('old', { force: true });
  await firestore.updateDeviceSyncTimeAndCleanUp('old');
  assert.equal(timers.length, 1);
  const completedWrites = writes;
  unsubscribe();
  assert.deepEqual(cleared, [1]);
  timers[0]();
  await flushAsyncWork();
  assert.equal(writes, completedWrites);
});

test('security rules do not leave a broad user-subtree write bypass', () => {
  const rules = fs.readFileSync(path.resolve(__dirname, '../firestore.rules'), 'utf8');
  assert.doesNotMatch(rules, /match \/users\/\{userId\}\/\{document=\*\*\}/);
  assert.match(rules, /request\.resource\.data\.version == resource\.data\.version \+ 1/);
  assert.match(rules, /match \/users\/\{userId\}\/schedules\/\{scheduleId\}/);
  assert.doesNotMatch(rules, /planit\.lz\.v1/);
  assert.doesNotMatch(rules, /isLegacyEncodingMigration/);
});

test('manual reads cannot treat cached or pending snapshots as authoritative deletions', async () => {
  for (const method of ['getDocFromServer', 'getDocsFromServer']) {
    for (const metadata of [{ fromCache: true }, { hasPendingWrites: true }]) {
      const fakes = makeFakes();
      const read = fakes.api[method];
      fakes.api[method] = async ref => ({ ...await read(ref), metadata });
      const firestore = loadFirestore(fakes);
      await assert.rejects(firestore.getScheduleFromServer('pending'), { code: 'unavailable' });
    }
  }
});

test('background reads validate the device once and distinguish all schedules from an empty selection', async () => {
  const fakes = makeFakes([
    { path: 'users/user-1/devices/device-1', data: { status: 'active' } },
    ...['one', 'two', 'three'].map(id => ({
      path: 'users/user-1/schedules/' + id, data: { version: 2, lastModified: 10, isDeleted: id === 'three' },
    })),
  ]);
  const paths = [];
  const read = fakes.api.getDocFromServer;
  fakes.api.getDocFromServer = ref => { paths.push(ref.path); return read(ref); };
  const { getBackgroundSchedulesFromServer } = loadFirestore(fakes);
  const ids = async selection => (await getBackgroundSchedulesFromServer('user-1', selection)).map(item => item.id);
  assert.deepEqual(await ids(['two', 'three']), ['two']);
  assert.deepEqual(paths, ['users/user-1/devices/device-1', 'users/user-1/schedules/two', 'users/user-1/schedules/three']);
  assert.deepEqual(await ids([]), []);
  assert.deepEqual(await ids(null), ['one', 'two']);
  fakes.documents.set('users/user-1/devices/device-1', { status: 'revoked' });
  await assert.rejects(ids(null), { code: 'device/revoked' });
});
