const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');

const srcRoot = path.resolve(__dirname, '../src');
const originalLoader = Module._extensions['.js'];
const originalModuleLoad = Module._load;
let generatedId = 0;
Module._load = (request, parent, isMain) => {
  if (request === 'expo-crypto') {
    return { randomUUID: () => `test-id-${generatedId += 1}` };
  }
  return originalModuleLoad(request, parent, isMain);
};
Module._extensions['.js'] = (targetModule, filename) => {
  if (!filename.startsWith(srcRoot)) return originalLoader(targetModule, filename);
  const source = fs.readFileSync(filename, 'utf8');
  const transformed = babel.transformSync(source, {
    filename,
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code;
  targetModule._compile(transformed, filename);
};

const { createScheduleBackup, sanitizeSharedSchedule, sanitizeImportedSchedule, sanitizeSharedScheduleForPreview } = require('../src/utils/scheduleValidation.js');
Module._extensions['.js'] = originalLoader;
Module._load = originalModuleLoad;

const baseSchedule = {
  name: 'Contacts',
  repeat: 1,
  duration: 45,
  breaks: [],
  start_time: '08:30',
  starting_week: '2026-08-24T00:00:00.000Z',
  subjects: [],
  gradients: [],
  schedule: [],
};

test('sharing preserves individual slot lengths, zero gaps and lesson bindings', () => {
  const input = { ...baseSchedule, subjects: [{ id: 'math', name: 'Math' }], slotDurations: [45, 60, 80], breaks: [0, 20],
    schedule: [{ week1: [null, 'math', { subjectId: 'math', timeMode: 'slot', slotNumber: 3 }] }] };
  const shared = sanitizeSharedSchedule(input);
  assert.deepEqual(shared.slotDurations, [45, 60, 80]);
  assert.deepEqual(shared.breaks, [0, 20]);
  assert.deepEqual(shared.schedule[0].week1.map(lesson => lesson.slotNumber), [2, 3]);
  assert.deepEqual(sanitizeSharedSchedule(shared), shared);
});

test('sharing refuses an empty or overnight slot template instead of changing lesson times', () => {
  for (const slotDurations of [[], [600, 600]]) {
    assert.throws(() => sanitizeSharedSchedule({ ...baseSchedule, slotDurations }), /invalid_shared_schedule/);
  }
});

test('the shared payload, including flexible timing and an icon, fits the Firestore field whitelist', () => {
  const payload = sanitizeSharedSchedule({ ...baseSchedule, slotDurations: [45, 60], breaks: [0], icon: 'CalendarBlank', color: '#0A84FF' });
  const rules = fs.readFileSync(path.resolve(__dirname, '../firestore.rules'), 'utf8');
  const scheduleRule = rules.slice(rules.indexOf('function validScheduleData'), rules.indexOf('function validVersionFields'));
  const whitelist = scheduleRule.match(/data\.keys\(\)\.hasOnly\(\[([\s\S]*?)\]\)/)[1];
  const allowed = new Set([...whitelist.matchAll(/"([^"]+)"/g)].map(match => match[1]));
  assert.deepEqual(Object.keys(payload).filter(key => !allowed.has(key)), []);
});

test('public sharing excludes teacher contacts and whitelists appearance fields', () => {
  const result = sanitizeSharedSchedule({
    ...baseSchedule,
    teachers: [{
      id: 'teacher-1',
      name: 'Teacher',
      icon: 'chat',
      color: '#123ABC',
      contacts: [{
        id: 'contact-1',
        type: 'telegram',
        value: '@planit_test',
        icon: 'untrusted-icon',
        color: '#DB2777',
      }],
    }],
    links: [{
      id: 'link-1',
      name: 'Meet',
      type: 'teams',
      url: 'https://teams.microsoft.com/l/meetup-join/1',
      icon: 'instagram',
      color: '#2563EB',
    }],
  });

  assert.equal(result.teachers[0].contacts, undefined);
  assert.equal(result.teachers[0].icon, 'chat');
  assert.equal(result.teachers[0].color, '#123ABC');
  assert.equal(result.links[0].type, 'meeting');
  assert.equal(result.links[0].icon, 'instagram');
  assert.equal(result.links[0].color, '#2563EB');
});

test('public snapshots omit contact fields without deleting them from the source or a legacy import', () => {
  const source = { ...baseSchedule, subjects: [{ id: 'math', name: 'Math' }], teachers: [{
    id: 'teacher', name: 'Teacher', email: 'teacher@example.com', phone: '+380501234567',
    contacts: [{ id: 'contact', type: 'telegram', value: '@planit_test' }],
  }], tasks: [{ title: 'Private task' }], attachments: [{ url: 'https://example.com/private-file' }] };
  const original = JSON.stringify(source);
  for (const sanitize of [sanitizeSharedSchedule, sanitizeSharedScheduleForPreview]) {
    const safe = sanitize(source);
    assert.equal(safe.teachers[0].name, 'Teacher');
    for (const field of ['email', 'phone', 'contacts']) assert.equal(safe.teachers[0][field], undefined);
    assert.equal(safe.tasks, undefined);
    assert.equal(safe.attachments, undefined);
  }
  const imported = sanitizeImportedSchedule(source);
  assert.equal(imported.teachers[0].email, 'teacher@example.com');
  assert.ok(imported.teachers[0].contacts.some(contact => contact.url === 'https://t.me/planit_test'));
  assert.equal(JSON.stringify(source), original);
});

test('shared schedules preserve an optional schedule icon', () => {
  const withIcon = sanitizeSharedSchedule({
    ...baseSchedule,
    icon: 'date',
  });
  const withoutIcon = sanitizeSharedSchedule(baseSchedule);

  assert.equal(withIcon.icon, 'date');
  assert.equal(Object.prototype.hasOwnProperty.call(withoutIcon, 'icon'), false);
});

test('shared schedule removes contacts and destinations with unsafe schemes', () => {
  const result = sanitizeSharedSchedule({
    ...baseSchedule,
    teachers: [{
      id: 'teacher-1',
      name: 'Teacher',
      contacts: [{ id: 'contact-1', type: 'website', value: 'javascript:alert(1)' }],
    }],
    links: [{ id: 'link-1', name: 'Unsafe', type: 'website', url: 'file:///private/file' }],
  });

  assert.equal(result.teachers[0].contacts, undefined);
  assert.equal(result.links[0].url, undefined);
});

test('shared schedules preserve lesson slots whose subject was deleted', () => {
  const result = sanitizeSharedSchedule({
    ...baseSchedule,
    schedule: [{
      week1: [
        { subjectDeleted: true, startTime: '08:30', endTime: '09:15' },
      ],
    }],
  });

  assert.deepEqual(result.schedule[0].week1, [{
    subjectDeleted: true,
    timeMode: 'slot',
    slotNumber: 1,
  }]);
});

test('shared schedules detach missing subjects without deleting lesson slots', () => {
  const result = sanitizeSharedSchedule({
    ...baseSchedule,
    subjects: [{ id: 'physics', name: 'Physics' }],
    schedule: [{
      week1: [
        { subjectId: 'deleted-subject', startTime: '08:30' },
        { subjectId: 'physics', startTime: '09:30' },
      ],
    }],
  });

  assert.equal(result.schedule[0].week1.length, 2);
  assert.deepEqual(result.schedule[0].week1[0], {
    subjectDeleted: true,
    timeMode: 'slot',
    slotNumber: 1,
  });
  assert.equal(result.schedule[0].week1[1].subjectId, 'physics');
});

test('shared schedules preserve safe lesson recurrence metadata', () => {
  const result = sanitizeSharedSchedule({
    ...baseSchedule,
    repeat: 2,
    subjects: [{ id: 'math', name: 'Math' }],
    schedule: [{
      week1: [{
        subjectId: 'math',
        recurrence: {
          id: 'series-1',
          mode: 'all',
          weeks: [2, 1, 13, 1],
          overrides: ['series-base', '', 'series-base'],
        },
      }],
      week2: [],
    }],
  });

  assert.deepEqual(result.schedule[0].week1[0].recurrence, {
    id: 'series-1',
    mode: 'all',
    weeks: [1, 2],
    overrides: ['series-base'],
  });
});

test('sharing and reimporting sparse schedules preserves slot numbers and custom times', () => {
  const result = sanitizeSharedSchedule({ ...baseSchedule, schedule: [{ week1: [null, null, 'math',
    { subjectId: 'math', timeMode: 'custom', startTime: '15:10', endTime: '15:50' },
  ] }] });
  assert.equal(result.schedule[0].week1[0].slotNumber, 3);
  assert.equal(result.schedule[0].week1[0].timeMode, 'slot');
  assert.equal(result.schedule[0].week1[1].startTime, '15:10');
  assert.equal(result.schedule[0].week1[1].timeMode, 'custom');
  assert.deepEqual(sanitizeSharedSchedule(result).schedule, result.schedule);
});


test('backup round trip preserves cycle timing, task dates and links without file attachments', () => {
  const input = { ...baseSchedule, id: 'original', repeat: 2, taskAutoLinkMode: 'selected', slotDurations: [50, 80], breaks: [0],
    subjects: [{ id: 'math', name: 'Математика', fullName: 'Вища математика', room: '203', attachments: [{ id: 'private-file' }] }],
    links: [{ id: 'course', name: 'Курс', url: 'https://example.org' }],
    schedule: [{ week1: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 2, recurrence: { id: 'series', mode: 'all', weeks: [1, 2] } }],
      week2: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 2, recurrence: { id: 'series', mode: 'all', weeks: [1, 2] } }] }],
    tasks: [{ id: 'task', text: 'Підготувати звіт', subjectId: 'math', completed: true, createdAt: 100, updatedAt: 120, links: ['course'],
      attachments: [{ id: 'private-task-file' }], lessonRef: { scheduleId: 'original', subjectId: 'math', date: '2026-08-24', weekKey: 'week1', dayIndex: 0,
        lessonIndex: 0, seriesId: 'series', start: '08:30', end: '09:15' } }],
  };
  const before = JSON.stringify(input);
  const backup = createScheduleBackup(input, 200);
  const restored = sanitizeImportedSchedule(JSON.parse(JSON.stringify(backup)), 200);
  assert.equal(JSON.stringify(input), before);
  assert.notEqual(restored.id, input.id);
  assert.deepEqual(restored.schedule, backup.schedule);
  assert.deepEqual(restored.slotDurations, [50, 80]);
  assert.deepEqual(restored.breaks, [0]);
  assert.equal(restored.repeat, 2);
  assert.equal(restored.subjects[0].fullName, 'Вища математика');
  assert.equal(restored.taskAutoLinkMode, 'selected');
  assert.notEqual(restored.tasks[0].id, 'task');
  assert.equal(restored.tasks[0].text, 'Підготувати звіт');
  assert.equal(restored.tasks[0].completed, true);
  assert.deepEqual(restored.tasks[0].links, ['course']);
  assert.equal(restored.tasks[0].lessonRef.scheduleId, restored.id);
  assert.equal(restored.tasks[0].lessonRef.date, '2026-08-24');
  assert.equal(restored.tasks[0].lessonRef.start, '09:20');
  assert.equal(restored.tasks[0].lessonRef.end, '10:40');
  assert.doesNotMatch(JSON.stringify(backup), /private-file|private-task-file|attachments/);
});

test('empty backups restore and unknown versions are rejected', () => {
  const backup = createScheduleBackup({ id: 'empty', name: 'Порожній', repeat: 1 }, 200);
  const restored = sanitizeImportedSchedule(backup, 200);
  assert.deepEqual(restored.tasks, []);
  assert.deepEqual(restored.schedule, []);
  assert.throws(() => sanitizeImportedSchedule({ ...backup, planitBackupVersion: 2 }), /invalid_shared_schedule/);
});

test('backup sanitization remaps compacted lesson indices and never links foreign or missing classes', () => {
  const input = { ...baseSchedule, id: 'source', subjects: [{ id: 'math', name: 'Math' }], schedule: [{ week1: [null, 'math'] }],
    tasks: [
      { id: 'valid', text: 'Valid', subjectId: 'math', lessonRef: { scheduleId: 'source', date: '2026-08-24', weekKey: 'week1', dayIndex: 0, lessonIndex: 1 } },
      { id: 'missing', text: 'Missing', lessonRef: { scheduleId: 'source', date: '2026-08-24', lessonIndex: 4 } },
      { id: 'foreign', text: 'Foreign', lessonRef: { scheduleId: 'other', date: '2026-08-24', lessonIndex: 1 } },
      { id: 'invalid', text: 'Invalid date', lessonRef: { scheduleId: 'source', date: '2026-02-31', lessonIndex: 1 } },
    ],
  };
  const restored = sanitizeImportedSchedule(createScheduleBackup(input));
  assert.equal(restored.tasks[0].lessonRef.lessonIndex, 0);
  assert.equal(restored.tasks[0].lessonRef.start, '09:15');
  assert.equal(restored.tasks[1].lessonRef.date, '2026-08-24');
  assert.equal(restored.tasks[1].lessonRef.lessonIndex, undefined);
  assert.equal(restored.tasks[2].lessonRef, undefined);
  assert.equal(restored.tasks[3].lessonRef, undefined);
});
