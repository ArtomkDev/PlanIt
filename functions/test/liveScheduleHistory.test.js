import assert from 'node:assert/strict';
import test from 'node:test';
import { FieldValue } from 'firebase-admin/firestore';
import { applyLiveCatalog } from '../src/liveClassCatalog.js';
import {
  backupBeforeEdit, liveHistory, liveRevisionRef, logLiveChange, purgeLiveHistory,
} from '../src/liveScheduleHistory.js';
import { validators } from './liveValidators.js';

function harness(sharedFields = []) {
  const records = new Map();
  let counter = 0;
  const doc = path => ({
    path, id: path.split('/').at(-1), collection: name => collection(path + '/' + name),
  });
  const snapshot = ref => ({
    id: ref.id, exists: records.has(ref.path), data: () => structuredClone(records.get(ref.path)),
  });
  const collection = path => ({
    path,
    doc: (id = String(++counter).padStart(20, '0')) => doc(path + '/' + id),
    orderBy(field, direction) {
      assert.equal(field, 'at');
      assert.equal(direction, 'desc');
      let docs = [...records.keys()].filter(key => key.startsWith(path + '/')).map(key => snapshot(doc(key)))
        .sort((a, b) => b.data().at - a.data().at || b.id.localeCompare(a.id));
      return {
        startAfter(last) {
          docs = docs.slice(docs.findIndex(item => item.id === last.id) + 1);
          return this;
        },
        limit: size => ({ docs: docs.slice(0, size) }),
      };
    },
  });
  const ref = doc('users/alex/schedules/main');
  const source = {
    id: 'main', name: 'College', version: 1, repeat: 1,
    subjects: [{ id: 'a', name: 'Algebra' }, { id: 'b', name: 'Biology' }],
    teachers: [{ id: 't' }], gradients: [{ id: 'g' }],
    schedule: [{ week1: [{ subjectId: 'a', teachers: ['t'], gradient: 'g', room: '100' }] }],
  };
  const context = { ref, source, code: 'first', actor: 'public-id', owner: false, member: { editAccess: 'editor' } };
  const run = async (operation, options) => {
    const writes = [];
    const tx = {
      async get(query) {
        assert.equal(writes.length, 0, 'transaction reads must precede all writes');
        return query.docs ? query : snapshot(query);
      },
      create(item, value) {
        assert.ok(!records.has(item.path), 'existing events and snapshots cannot be overwritten');
        tx.set(item, value);
      },
      set(item, value, { merge } = {}) {
        writes.push(() => records.set(item.path, { ...(merge && records.get(item.path)), ...structuredClone(value) }));
      },
      delete: item => writes.push(() => records.delete(item.path)),
      update(item, value) {
        assert.equal(item.path, ref.path);
        assert.deepEqual(Object.keys(value).sort(), ['dateLessons', 'lastModified', 'schedule', 'version', ...sharedFields].sort());
        writes.push(() => {
          for (const [key, field] of Object.entries(value)) {
            if (field === FieldValue.delete()) delete source[key];
            else source[key] = structuredClone(field);
          }
        });
      },
    };
    const result = await operation({ ...context, ...options, tx });
    for (const write of writes) write();
    return result;
  };
  const act = (action, fields, options) => run(liveHistory, {
    ...options, body: { action, sourceVersion: source.version, ...fields },
  });
  return { act, run, records, ref, source, context };
}

const owner = { owner: true, actor: 'owner' };

async function editCatalog({ source, run, context }, edit) {
  const next = applyLiveCatalog(source, edit, context.member, validators, 'updateClass');
  const updated = { ...next, version: source.version + 1 };
  const backupId = await run(backupBeforeEdit, { updated, validators });
  Object.assign(source, updated);
  await run(logLiveChange, { action: 'updateClass', version: source.version, revision: true });
  return backupId;
}

test('undo restores only the edited shared fields and an owner can reverse it without exposing private records', async () => {
  const env = harness(['subjects', 'teachers', 'gradients', 'start_time', 'duration', 'slotDurations', 'breaks']);
  const { act, source, records, ref } = env;
  source.subjects[0] = { id: 'a', name: 'Algebra', room: '109', note: 'private', attachments: ['private'] };
  source.teachers = [{ id: 't', name: 'Rosa', contacts: ['private'] }];
  source.gradients = [{ id: 'g', colors: ['#aaaaaa'] }];
  source.schedule[0].week1[0].note = 'private lesson';
  const before = structuredClone(source);
  const backupId = await editCatalog(env, {
    catalog: {
      subjects: [{ id: 'a', name: 'Math', teacher: 'new', typeColor: 'gradient', colorGradient: 'blue' }],
      teachers: [{ id: 't', name: 'Rose' }, { id: 'new', name: 'Alex' }],
      gradients: [{ id: 'g', colors: ['#bbbbbb'] }, { id: 'blue', colors: ['#0000ff'] }],
    },
    timing: { start_time: '09:00', duration: 55, slotDurations: [55], breaks: [] },
  });
  const snapshot = records.get(ref.path + '/liveHistory/first/backups/' + backupId);
  assert.equal(snapshot.changes.length, 6);
  assert.doesNotMatch(JSON.stringify(snapshot), /private|Biology/);
  assert.doesNotMatch(JSON.stringify(await act('collaboration')), /private|Math|Rose|Alex/);
  source.subjects[0].note = 'new private note';
  source.subjects[0].icon = 'book';
  source.teachers[0].contacts = ['new private number'];
  const edited = structuredClone(source);
  await act('restoreBackup', { backupId });
  assert.deepEqual(source.subjects, [{ ...before.subjects[0], note: 'new private note', icon: 'book' }, before.subjects[1]]);
  assert.deepEqual(source.teachers, [{ id: 't', name: 'Rosa', contacts: ['new private number'] }]);
  assert.deepEqual(source.gradients, before.gradients);
  assert.deepEqual(source.schedule, before.schedule);
  for (const key of ['start_time', 'duration', 'slotDurations', 'breaks']) assert.ok(!Object.hasOwn(source, key));
  const undo = (await act('collaboration')).backups[0];
  await act('restoreBackup', { backupId: undo.id }, owner);
  for (const key of ['subjects', 'teachers', 'gradients', 'start_time', 'duration', 'slotDurations', 'breaks', 'schedule']) {
    assert.deepEqual(source[key], edited[key]);
  }
  assert.doesNotMatch(JSON.stringify([...records.values()]), /private/);
});

test('a catalog rollback fails atomically if newer edits, private data or task references would be lost', async () => {
  for (const mutate of [
    s => { s.subjects[0].name = 'Another name'; },
    s => { s.subjects.at(-1).note = 'private'; },
    s => { s.teachers.at(-1).contacts = ['private']; },
    s => { s.subjects[1].teacher = 'new'; },
    s => { s.tasks = [{ subjectId: 'c' }]; },
    s => { s.tasks = [{ lessonRef: { subjectId: 'c' } }]; },
    s => { s.start_time = '08:00'; },
  ]) {
    const env = harness();
    const { act, source, records } = env;
    const backupId = await editCatalog(env, {
      catalog: {
        subjects: [{ id: 'a', name: 'Math' }, { id: 'c', name: 'Chemistry' }],
        teachers: [{ id: 'new', name: 'Alex' }],
      },
      timing: { start_time: '09:00', duration: 55, slotDurations: [55], breaks: [] },
    });
    mutate(source);
    source.version++;
    const before = structuredClone({ source, records });
    await assert.rejects(act('restoreBackup', { backupId }, owner), /backup_unavailable/);
    assert.deepEqual({ source, records }, before);
  }
});

test('shared backups preserve private data and restore only the timetable, with an undo checkpoint', async () => {
  const { act, records, ref, source } = harness();
  const lesson = source.schedule[0].week1[0];
  lesson.attachments = [{ fileId: 'private file' }];
  lesson.note = 'private note';
  source.tasks = [{ text: 'private task', lessonRef: { dayIndex: 0, weekKey: 'week1', lessonIndex: 0 } }];
  const { backupId } = await act('createBackup', { actor: 'owner', schedule: [] });
  assert.equal((await act('createBackup')).backupId, backupId);
  const page = await act('collaboration');
  assert.equal(page.backups.length, 1);
  assert.equal(page.events.length, 1);
  assert.equal(page.events[0].actor, 'public-id');
  assert.deepEqual(Object.keys(page.backups[0]).sort(), ['actor', 'at', 'automatic', 'canRestore', 'id', 'version']);
  assert.equal(page.backups[0].canRestore, false);
  assert.equal((await act('collaboration', {}, owner)).backups[0].canRestore, true);
  assert.doesNotMatch(JSON.stringify([...records.values()]), /private/);
  assert.doesNotMatch(JSON.stringify(page), /Algebra|College/);

  lesson.room = '200';
  lesson.note = 'updated';
  lesson.attachments = [{ fileId: 'new' }];
  lesson.links = ['local'];
  source.name = 'New name';
  source.version++;
  source.dateLessons = [{ date: '2026-12-29', lessons: [null, { subjectId: 'b' }] }];
  const before = structuredClone(source);
  const result = await act('restoreBackup', { backupId }, owner);
  assert.equal(result.sourceVersion, 3);
  assert.deepEqual(source.schedule[0].week1[0], { ...lesson, room: '100' });
  assert.deepEqual(source.dateLessons, []);
  assert.equal(source.name, before.name);
  assert.deepEqual(source.tasks, before.tasks);
  const event = records.get(liveRevisionRef(ref, 'first', 3).path);
  assert.equal(event.action, 'restoreBackup');
  assert.equal(event.target, '1');
  assert.equal(event.actor, 'owner');
  const undo = (await act('collaboration')).backups[0];
  assert.ok(undo.automatic);
  assert.equal(undo.version, 2);
  await act('restoreBackup', { backupId: undo.id }, owner);
  assert.deepEqual(source.schedule, before.schedule);
  assert.deepEqual(source.dateLessons, before.dateLessons);
});

test('editors can only undo their own latest class edit and cannot chain restores', async () => {
  const { act, run, source } = harness();
  const manual = await act('createBackup');
  const backupId = await run(backupBeforeEdit);
  source.version++;
  source.schedule[0].week1[0].room = '200';
  await assert.rejects(act('restoreBackup', { backupId }), /backup_unavailable/);
  await run(logLiveChange, { action: 'updateClass', version: source.version, revision: true });
  const secondEditor = { actor: 'someone-else' };
  assert.equal((await act('collaboration', {}, secondEditor)).backups[0].canRestore, false);
  await assert.rejects(act('restoreBackup', { backupId, actor: 'public-id' }, secondEditor), /backup_unavailable/);
  await assert.rejects(act('restoreBackup', { backupId: manual.backupId }), /backup_unavailable/);
  const limited = { member: { editAccess: 'editor', editPermissions: ['history'] } };
  assert.equal((await act('collaboration', {}, limited)).backups[0].canRestore, false);
  assert.equal(await act('restoreBackup', { backupId }, limited), null);
  assert.equal(await act('createBackup', {}, limited), null);
  assert.equal(await act('collaboration', {}, { member: { editAccess: 'editor', editPermissions: ['addClass'] } }), null);
  assert.equal((await act('collaboration')).backups[0].canRestore, true);
  await act('restoreBackup', { backupId });
  assert.equal(source.schedule[0].week1[0].room, '100');
  const page = await act('collaboration');
  assert.ok(page.backups.every(item => !item.canRestore));
  await assert.rejects(act('restoreBackup', { backupId: page.backups[0].id }), /backup_unavailable/);

  const previous = await run(backupBeforeEdit);
  source.version++;
  await run(logLiveChange, { action: 'deleteClass', version: source.version, revision: true });
  source.version++;
  await assert.rejects(act('restoreBackup', { backupId: previous }), /backup_unavailable/);
});

test('restoration fails closed for missing references and linked classes that would be lost', async () => {
  for (const change of [
    s => { s.subjects[0].name = 'History'; },
    s => { s.subjects.shift(); },
    s => { s.teachers = []; },
    s => { s.gradients = []; },
    s => { s.repeat = 2; },
    s => { s.schedule[0].week1.push({ subjectId: 'b', attachments: ['file'] }); },
    s => { s.dateLessons = [{ date: '2026-12-28', lessons: [{ subjectId: 'b', note: 'keep' }] }]; },
    s => {
      s.schedule[0].week1[0].subjectId = 'b';
      s.tasks = [{ lessonRef: { dayIndex: 0, weekKey: 'week1', lessonIndex: 0 } }];
    },
    s => {
      s.schedule[0].week1[0].recurrence = { id: 'series' };
      s.tasks = [{ lessonRef: { dayIndex: 0, weekKey: 'week1', seriesId: 'series' } }];
    },
  ]) {
    const { act, records, source } = harness();
    const { backupId } = await act('createBackup');
    change(source);
    source.version++;
    const before = structuredClone({ source, records });
    await assert.rejects(act('restoreBackup', { backupId }, owner), /backup_unavailable/);
    assert.deepEqual({ source, records }, before);
  }
});

test('identifiers cannot cross share boundaries and only the owner can delete snapshots', async () => {
  const { act, run, source, records, ref } = harness();
  const { backupId } = await act('createBackup');
  const other = { code: 'second' };
  assert.deepEqual(await act('collaboration', {}, other), { sourceVersion: 1, events: [], backups: [] });
  await assert.rejects(act('restoreBackup', { backupId }, other), /not_found/);
  await assert.rejects(act('deleteBackup', { backupId: '../first/backups/' + backupId }, owner), /not_found/);
  await assert.rejects(act('deleteBackup', { backupId, owner: true }), /not_found/);
  source.version++;
  for (const action of ['createBackup', 'restoreBackup', 'deleteBackup']) {
    await assert.rejects(act(action, { backupId, sourceVersion: 1 }, owner), /stale_version/);
  }
  const automatic = await run(backupBeforeEdit);
  await assert.rejects(act('deleteBackup', { backupId: automatic }), /not_found/);
  for (const id of [backupId, automatic]) {
    await act('deleteBackup', { backupId: id }, owner);
    assert.ok(!records.has(ref.path + '/liveHistory/first/backups/' + id));
    await assert.rejects(act('restoreBackup', { backupId: id }), /not_found/);
  }
  const page = await act('collaboration');
  assert.equal(page.backups.length, 0);
  assert.equal(page.events.filter(item => item.action === 'deleteBackup' && item.actor === 'owner').length, 2);
});

test('heavy editing keeps the baseline and manual snapshots, with reserved owner capacity', async () => {
  const { run, act, source, records } = harness();
  for (let version = 1; version <= 50; version++) {
    source.version = version;
    await run(backupBeforeEdit);
    if (version <= 15) await act('createBackup');
  }
  await assert.rejects(act('createBackup'), /limit_reached/);
  for (let i = 0; i < 5; i++) {
    await act('createBackup', {}, owner);
    source.version++;
  }
  await assert.rejects(act('createBackup', {}, owner), /limit_reached/);
  const { backups } = await act('collaboration');
  assert.equal(backups.filter(item => !item.automatic).length, 20);
  const automatic = backups.filter(item => item.automatic);
  assert.equal(automatic.length, 25);
  assert.equal(automatic.at(-1).version, 1);
  assert.equal(automatic.at(-2).version, 27);
  assert.equal([...records.keys()].filter(key => key.includes('/backups/')).length, backups.length);
});

test('audit pages retain revision identity and class location, even with tied timestamps', async () => {
  const { act, run, ref, records } = harness();
  for (let version = 1; version <= 32; version++) {
    await run(logLiveChange, {
      version, action: 'updateClass', revision: true, dayIndex: 0, week: 2, date: '2026-12-28', detail: 'Algebra',
    });
    records.get(liveRevisionRef(ref, 'first', version).path).at = 1000;
  }
  const first = await act('collaboration');
  const second = await act('collaboration', { cursor: first.nextCursor });
  assert.equal(first.events.length, 30);
  assert.equal(second.events.length, 2);
  assert.equal(new Set([...first.events, ...second.events].map(event => event.id)).size, 32);
  assert.ok(!second.nextCursor);
  assert.deepEqual(first.events[0], {
    id: 'v9', version: 9, actor: 'public-id', action: 'updateClass', at: 1000, dayIndex: 0, week: 2,
    date: '2026-12-28', detail: 'Algebra',
  });
  await assert.rejects(act('collaboration', { cursor: '../outside' }), /not_found/);
  await assert.rejects(act('collaboration', { cursor: first.nextCursor }, { code: 'other' }), /not_found/);
  const counts = { added: 2, changed: 1, removed: 0 };
  await run(logLiveChange, { version: 33, action: 'updateSchedule', revision: true, counts });
  assert.deepEqual((await act('collaboration')).events[0].counts, counts);
});

test('a delayed schedule deletion cleans only prior shares, including those without backups', async () => {
  const { records, ref, run } = harness();
  await run(logLiveChange, { action: 'grantEdit', target: 'public-id', ...owner });
  assert.ok(records.has(ref.path + '/liveHistory/first'));
  const deleted = [];
  const db = { recursiveDelete: item => deleted.push(item) };
  const docs = [
    { ref: 'first', createTime: { toMillis: () => 100 } },
    { ref: 'second', createTime: { toMillis: () => 300 } },
  ];
  const schedule = {
    collection(name) {
      assert.equal(name, 'liveHistory');
      return { select: () => ({ get: () => ({ docs }) }) };
    },
  };
  await purgeLiveHistory(db, schedule, { toMillis: () => 200 });
  assert.deepEqual(deleted, ['first']);
});
