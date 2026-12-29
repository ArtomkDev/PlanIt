import assert from 'node:assert/strict';
import test from 'node:test';
import { applyLiveCatalog, validLiveClassRefs } from '../src/liveClassCatalog.js';
import { validators } from './liveValidators.js';

const member = (...editPermissions) => ({ editAccess: 'editor', editPermissions });
const editor = { editAccess: 'editor' };
const timing = { start_time: '09:00', duration: 50, slotDurations: [50, 60], breaks: [15] };
const pattern = {
  kind: 'waves', zoom: 100, rotation: 0, x: 0, y: 0,
  base: { colors: ['#000000'], angle: 0 }, ink: { colors: ['#ffffff'], angle: 0 },
};
const apply = (source, edit, access = editor, action = 'updateClass') =>
  applyLiveCatalog(source, edit, access, validators, action);
const project = source => validators.projectLiveSchedule(source, 'preview', false);

function fixture() {
  return {
    subjects: [
      { id: 'math', name: 'Math', shortName: 'M', room: '204', teacher: 'ada', teachers: ['ada'],
        typeColor: 'gradient', colorGradient: 'sun', note: 'private', reminder: 20, links: ['link'], attachments: ['file'] },
      { id: 'bio', name: 'Biology' },
    ],
    teachers: [{ id: 'ada', name: 'Ada', shortName: 'A', email: 'private', phone: 'private', contacts: ['private'] }],
    gradients: [{ id: 'sun', colors: ['#ffaa00'], privateKey: 'keep' }],
    start_time: '08:30', duration: 45, breaks: [5],
    schedule: [{ week1: ['math', { subjectId: 'bio', note: 'private' }] }],
    dateLessons: [{ date: '2026-12-28', lessons: [null, { subjectId: 'math', attachments: ['file'] }] }],
    tasks: [{ text: 'private task' }],
  };
}

test('a live catalog edit replaces only shared fields, clears removed values and preserves private records', () => {
  const source = fixture();
  const before = structuredClone(source);
  const catalog = {
    subjects: [{ id: 'math', name: 'Algebra', typeColor: 'color', color: '#ccddff', icon: 'book', pattern }],
    teachers: [{ id: 'ada', name: 'Ada Lovelace', color: '#123456', icon: 'user' }],
    gradients: [{ id: 'sun', type: 'radial', angle: 60, colors: [{ color: '#112233', position: 0.5 }] }],
  };
  const result = apply(source, { catalog }, member('updateClass'));
  assert.deepEqual(source, before);
  assert.deepEqual(result.subjects, [
    { ...catalog.subjects[0], note: 'private', reminder: 20, links: ['link'], attachments: ['file'] },
    source.subjects[1],
  ]);
  assert.deepEqual(result.teachers[0], { id: 'ada', name: 'Ada Lovelace', color: '#123456',
    email: 'private', phone: 'private', contacts: ['private'] });
  assert.deepEqual(result.gradients[0], { ...catalog.gradients[0], privateKey: 'keep' });
  assert.equal(result.tasks, source.tasks);
  assert.equal(result.schedule, source.schedule);
  assert.equal(apply(result, { catalog }), result);
  assert.doesNotMatch(JSON.stringify(project(result)), /private/);

  const legacy = { ...source, subjects: [{ id: 'math', name: 'Math', teacher: 'ada', note: 'private' }] };
  const subjects = [{ id: 'math', name: 'Math', teachers: ['ada'] }];
  const migrated = apply(legacy, { catalog: { subjects } });
  assert.deepEqual(migrated.subjects, [{ ...subjects[0], note: 'private' }]);
});

test('new catalog entries resolve within one add request, without granting access to existing records', () => {
  const source = fixture();
  const addOnly = member('addClass');
  const entry = { id: 'physics', name: 'Physics', teacher: 'max', typeColor: 'gradient', colorGradient: 'blue' };
  const catalog = {
    subjects: [entry], teachers: [{ id: 'max', name: 'Max' }], gradients: [{ id: 'blue', colors: ['#0000ff'] }],
  };
  const result = apply(source, { catalog }, addOnly, 'addClass');
  assert.deepEqual(result.subjects.at(-1), { ...entry, teachers: ['max'] });
  assert.deepEqual(result.teachers.at(-1), { id: 'max', name: 'Max', icon: 'user', color: '#6366F1' });
  assert.deepEqual(result.gradients.at(-1), { ...catalog.gradients[0], type: 'linear', angle: 90 });
  assert.equal(apply(source, { catalog }, addOnly), null);
  assert.equal(apply(source, { catalog }, member('changeTime')), null);
  assert.equal(apply(source, { catalog: { ...catalog, subjects: [entry, { id: 'math', name: 'Changed' }] } },
    addOnly, 'addClass'), null);
  assert.equal(apply(source, { catalog, timing }, member('updateClass')), null);
  assert.equal(source.subjects.length, 2);
});

test('malformed, private, ambiguous, truncated and dangling catalog inputs are rejected', () => {
  const source = fixture();
  const item = { id: 'math', name: 'Math' };
  const subject = fields => ({ subjects: [{ ...item, ...fields }] });
  for (const catalog of [
    null, {}, { links: ['private'] }, { subjects: [] }, { subjects: [item, item] },
    subject({ note: 'private' }), subject({ links: [] }), subject({ reminder: 10 }),
    subject({ name: ' ' }), subject({ name: 'x'.repeat(81) }), subject({ icon: 'a\u202eb' }),
    subject({ teacher: 'missing' }), subject({ teachers: ['ada', 'ada'] }),
    subject({ typeColor: 'gradient', colorGradient: 'missing' }), subject({ typeColor: 'gradient' }),
    subject({ picture: 'unknown' }), subject({ pattern: { ...pattern, svg: 'raw' } }),
    { teachers: [{ id: 'ada', name: 'Ada', contacts: [] }] },
    { teachers: [{ id: 'ada', name: 'Ada', color: 'unknown' }] },
    { gradients: [{ id: 'sun', colors: [{ color: '#ffffff', position: 2 }] }] },
    { gradients: [{ id: 'sun', colors: ['url(invalid)'] }] },
  ]) assert.throws(() => apply(source, { catalog }), /invalid_class/);
  for (const subjects of [[item, item], [item, {}], [{ ...item, id: ' math ' }]]) {
    assert.throws(() => apply({ ...source, subjects }, { catalog: subject({}) }), /protected_class/);
  }
  const subjects = Array.from({ length: 250 }, (_, i) => ({ ...item, id: String(i) }));
  assert.throws(() => apply({ ...source, subjects }, { catalog: subject({}) }), /invalid_class/);
});

test('class references must be unambiguous in the owner schedule and the live projection', () => {
  const source = fixture();
  const visible = project(source);
  const lesson = { subjectId: 'math', teacher: 'ada', teachers: ['ada'], gradient: 'sun' };
  assert.ok(validLiveClassRefs(lesson, visible, source));
  assert.ok(validLiveClassRefs({ subjectId: 'math', teachers: [] }, visible, source));
  for (const key of ['subjects', 'teachers', 'gradients']) {
    assert.equal(validLiveClassRefs(lesson, { ...visible, [key]: [] }, source), false);
    assert.equal(validLiveClassRefs(lesson, visible, { ...source, [key]: [] }), false);
    assert.equal(validLiveClassRefs(lesson, visible, { ...source, [key]: [...source[key], source[key][0]] }), false);
  }
  assert.equal(validLiveClassRefs({ ...lesson, teachers: ['ada', 'ada'] }, visible, source), false);
});

test('timing changes preserve implicit weekly slots, date overrides, private fields and custom times', () => {
  const source = fixture();
  const custom = { subjectId: 'math', timeMode: 'custom', startTime: '14:00', endTime: '15:00' };
  source.schedule[0].week1.push(custom);
  const next = apply(source, { timing }, member('changeTime'));
  assert.deepEqual(next.schedule[0].week1, [
    { subjectId: 'math', timeMode: 'slot', slotNumber: 1 },
    { subjectId: 'bio', timeMode: 'slot', slotNumber: 2, note: 'private' }, custom,
  ]);
  assert.deepEqual(next.dateLessons[0].lessons, [null,
    { subjectId: 'math', timeMode: 'slot', slotNumber: 2, attachments: ['file'] }]);
  assert.equal(source.schedule[0].week1[0], 'math');
  assert.equal(apply(next, { timing }), next);
  assert.equal(apply(source, { timing }, member('updateClass')), null);
});

test('timing changes reject malformed or overflowing slots and cannot strand a weekly or date class', () => {
  const source = fixture();
  const shortened = { ...timing, slotDurations: [50], breaks: [] };
  for (const value of [
    null, shortened, { ...timing, repeat: 3 }, { ...timing, start_time: '23:00' },
    { ...timing, duration: 10 }, { ...timing, breaks: [] }, { ...timing, breaks: [1.5] },
    { ...timing, slotDurations: [50, '10'] }, { ...timing, slotDurations: [50, 0] },
    { ...timing, duration: 1, slotDurations: Array(49).fill(1), breaks: Array(48).fill(0) },
  ]) assert.throws(() => apply(source, { timing: value }), /invalid_class/);
  assert.throws(() => apply({ ...source, dateLessons: [] }, { timing: shortened }), /invalid_class/);
  assert.throws(() => apply({ ...source, schedule: [] }, { timing: shortened }), /invalid_class/);
});
