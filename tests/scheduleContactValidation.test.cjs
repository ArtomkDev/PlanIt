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

const {
  createScheduleBackup, projectLiveSchedule, sanitizeSharedSchedule, sanitizeImportedSchedule, sanitizeSharedScheduleForPreview,
} = require('../src/utils/scheduleValidation.js');
const { planOneTimeClass } = require('../src/utils/oneTimeClasses.js');
const { getScheduleDayLessons } = require('../src/utils/scheduleTime.js');
const { buildScheduleExport, getScheduleExportCalendarRange } = require('../src/utils/scheduleExport.js');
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

test('schedule formats keep custom subject colors and discard legacy gradient names', () => {
  const colors = [{ color: '#123456', position: 0 }, { color: '#654321', position: 1 }];
  const input = {
    ...baseSchedule,
    id: 'source',
    subjects: [{ id: 'math', name: 'Math', color: '#1a2b3c', typeColor: 'color' }],
    gradients: [{ id: 'gradient-1', name: 'Old label', type: 'linear', angle: 90, colors }],
  };
  for (const result of [sanitizeSharedSchedule(input), createScheduleBackup(input), sanitizeImportedSchedule(input)]) {
    assert.equal(result.subjects[0].color, '#1a2b3c');
    assert.deepEqual(result.gradients.map(({ name, colors }) => ({ name, colors })), [{ name: undefined, colors }]);
  }
});

test('class backgrounds round-trip as preset IDs and respect the sharing settings', () => {
  const { CLASS_PICTURE_PACKS } = require('../src/config/classPictures.js');
  const pictures = CLASS_PICTURE_PACKS.flatMap(pack => pack.pictures);
  const input = { ...baseSchedule, id: 'source', subjects: [
    { id: 'math', name: 'Math', picture: 'peaks-polar' },
    { id: 'music', name: 'Music', picture: 'forest-rose' },
    { id: 'art', name: 'Art', picture: 'paperBoat' },
    { id: 'science', name: 'Science', picture: 'vinyl' },
    { id: 'other', name: 'Other', picture: 'https://example.org/image.png' },
    ...pictures.map(({ id }) => ({ id, name: id, picture: id })),
  ] };
  for (const result of [sanitizeSharedSchedule(input), sanitizeImportedSchedule(createScheduleBackup(input))]) {
    assert.deepEqual(result.subjects.map(subject => subject.picture), [
      undefined, undefined, 'paperBoat', 'vinyl', undefined, ...pictures.map(item => item.id),
    ]);
  }
  const plain = sanitizeSharedSchedule(input, { shareGradients: false });
  assert.ok(plain.subjects.every(subject => !Object.hasOwn(subject, 'picture')));
});

test('sharing, backups, imports and exports preserve calendar cycle dates', () => {
  const originalTimeZone = process.env.TZ;
  try {
    process.env.TZ = 'America/Los_Angeles';
    for (const starting_week of ['2026-09-21', '2026-09-21T00:00:00.000Z']) {
      const input = { ...baseSchedule, id: 'source', repeat: 2, starting_week };
      const shared = sanitizeSharedSchedule(input);
      const backup = createScheduleBackup(input);

      assert.equal(shared.starting_week, '2026-09-21');
      assert.equal(sanitizeSharedScheduleForPreview(shared).starting_week, '2026-09-21');
      assert.equal(backup.starting_week, '2026-09-21');
      assert.equal(sanitizeImportedSchedule(backup).starting_week, '2026-09-21');
      assert.deepEqual(getScheduleExportCalendarRange(input, 2), {
        calendarFrom: '2026-09-21', calendarTo: '2026-10-04',
      });
      const document = buildScheduleExport(input, 'en', {
        includeWeekCalendar: true, calendarFrom: '2026-09-21', calendarTo: '2026-10-04',
      });
      assert.match(document.cycleStart, /September 21, 2026/);
      assert.deepEqual(document.weekCalendar.rows.map(({ from, to, week }) => [from, to, week]), [
        ['2026-09-21', '2026-09-27', 1],
        ['2026-09-28', '2026-10-04', 2],
      ]);
    }
  } finally {
    if (originalTimeZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimeZone;
  }
});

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

test('backups retain one-time cancellations, moved classes and task bindings at their new time', () => {
  const original = {
    ...baseSchedule, id: 'source', subjects: [{ id: 'math', name: 'Math' }],
    schedule: [{ week1: ['math'] }],
    dateLessons: [{ date: '2026-08-26', lessons: [null] }, { date: '2026-08-31', lessons: [] }],
    tasks: [{ id: 'report', text: 'Lab report', subjectId: 'math', lessonRef: {
      scheduleId: 'source', subjectId: 'math', dayIndex: 0, weekKey: 'week1', lessonIndex: 0, date: '2026-08-24',
    } }],
  };
  const changed = planOneTimeClass(original, {
    operation: 'moveClass', fromDate: '2026-08-24', date: '2026-08-26', lessonIndex: 0, start: '11:15', end: '12:30',
  }, new Date(2026, 7, 23));
  const before = JSON.stringify(changed);
  const backup = createScheduleBackup(changed);
  const restored = sanitizeImportedSchedule(JSON.parse(JSON.stringify(backup)));
  assert.equal(JSON.stringify(changed), before);
  assert.notEqual(restored.id, changed.id);
  for (const schedule of [backup, restored]) {
    assert.deepEqual(getScheduleDayLessons(schedule, '2026-08-24'), [null]);
    assert.deepEqual(getScheduleDayLessons(schedule, '2026-08-26'), [null, {
      subjectId: 'math', timeMode: 'custom', startTime: '11:15', endTime: '12:30',
    }]);
    assert.deepEqual(getScheduleDayLessons(schedule, '2026-08-31'), []);
    assert.equal(getScheduleDayLessons(schedule, '2026-09-07')[0].subjectId, 'math');
    assert.deepEqual(schedule.tasks[0].lessonRef, {
      scheduleId: schedule.id, subjectId: 'math', dayIndex: 2, weekKey: 'week1', lessonIndex: 1,
      date: '2026-08-26', start: '11:15', end: '12:30',
    });
  }
});

test('backups distinguish a moved class from the next class of the same series on that date', () => {
  const ref = { scheduleId: 'source', subjectId: 'math', seriesId: 'series', dayIndex: 0, weekKey: 'week1' };
  const original = {
    ...baseSchedule, id: 'source', subjects: [{ id: 'math', name: 'Math' }],
    schedule: [{ week1: [{ subjectId: 'math', recurrence: { id: 'series', mode: 'all', weeks: [1] } }] }],
    tasks: ['2026-08-24', '2026-08-31'].map(date => ({
      id: date, text: 'Report', subjectId: 'math', lessonRef: { ...ref, date, lessonIndex: 0 },
    })),
  };
  const moved = planOneTimeClass(original, {
    operation: 'moveClass', fromDate: '2026-08-24', date: '2026-08-31', lessonIndex: 0, start: '10:00', end: '11:00',
  }, new Date(2026, 7, 23));
  const source = { ...moved, tasks: [
    ...moved.tasks,
    { id: 'unknown', text: 'Unknown', subjectId: 'math', lessonRef: { ...ref, date: '2026-08-31' } },
    { id: 'missing', text: 'Missing', subjectId: 'math', lessonRef: { ...ref, date: '2026-08-31', lessonIndex: 9 } },
  ] };
  assert.deepEqual(source.tasks.slice(0, 2).map(task => task.lessonRef.lessonIndex), [1, 0]);
  const backup = createScheduleBackup(source);
  const restored = sanitizeImportedSchedule(JSON.parse(JSON.stringify(backup)));
  const live = projectLiveSchedule(source, 'shared', true);
  for (const schedule of [backup, restored, live]) {
    const common = { ...ref, scheduleId: schedule.id, date: '2026-08-31' };
    const dateOnly = { scheduleId: schedule.id, subjectId: 'math', date: '2026-08-31' };
    assert.deepEqual(schedule.tasks.map(task => task.lessonRef), [
      { ...common, lessonIndex: 1, start: '10:00', end: '11:00' },
      { ...common, lessonIndex: 0, start: '08:30', end: '09:15' },
      dateOnly, dateOnly,
    ]);
  }
});

test('date-only task refs retain valid deadline times without exposing private fields or reviving classes', () => {
  const times = [
    { start: '00:00', end: '00:45' }, { start: '23:59', end: '00:30' }, { start: '09:05', end: '10:60' },
    { start: '24:00', end: '11:00' }, { start: '09:05 private' }, { start: ['09:05'] }, { end: '10:00' },
    { start: '09:05', lessonIndex: 8 }, { start: '09:05', seriesId: 'gone' },
    { start: '09:05', scheduleId: 'foreign' }, { start: '09:05', date: '2026-02-30' },
  ];
  const source = {
    ...baseSchedule, id: 'source', subjects: [{ id: 'math', name: 'Math' }], schedule: [{ week1: ['math'] }],
    tasks: times.map((fields, index) => ({
      id: String(index), text: 'Report', subjectId: 'math', reminderMinutes: [15], actualMinutes: 30,
      attachments: [{ id: 'private-file' }],
      lessonRef: { scheduleId: 'source', date: '2026-08-24', note: 'private', ...fields },
    })),
  };
  const backup = createScheduleBackup(source);
  const restored = sanitizeImportedSchedule(JSON.parse(JSON.stringify(backup)));
  const live = projectLiveSchedule(source, 'shared', true);
  for (const result of [backup, restored, live]) {
    const date = { scheduleId: result.id, subjectId: 'math', date: '2026-08-24' };
    assert.deepEqual(result.tasks.map(task => task.lessonRef), [
      { ...date, start: '00:00', end: '00:45' }, { ...date, start: '23:59', end: '00:30' },
      { ...date, start: '09:05' }, date, date, date, date, date, date, undefined, undefined,
    ]);
  }
  assert.equal(sanitizeSharedSchedule(source).tasks, undefined);
  assert.equal(projectLiveSchedule(source, 'shared', false).tasks, undefined);
  assert.doesNotMatch(JSON.stringify(live.tasks), /private|attachments|reminderMinutes|actualMinutes/);
});

test('one-time classes in a personal backup use known references and omit private file data', () => {
  const input = {
    ...baseSchedule, id: 'source', subjects: [{ id: 'lab', name: 'Lab' }],
    teachers: [{ id: 'teacher', name: 'Ada' }],
    links: [{ id: 'course', name: 'Course', url: 'https://example.org/course' }],
    dateLessons: [
      { date: '2026-02-31', lessons: ['lab'] },
      { date: '2026-09-01', lessons: [null,
        { subjectId: 'lab', teachers: ['teacher', 'missing'], note: 'Lab notes', links: ['course', 'missing'],
          attachments: [{ id: 'private-file' }], privateData: 'private' },
        { subjectId: 'missing', teacher: 'unknown', gradient: 'missing' },
      ] },
    ],
  };
  const backup = createScheduleBackup(input);
  const restored = sanitizeImportedSchedule(JSON.parse(JSON.stringify(backup)));
  for (const result of [backup, restored, sanitizeImportedSchedule({ ...input, planitBackupVersion: 1 })]) {
    assert.equal(result.subjects[0].id, 'lab');
    assert.equal(result.teachers[0].id, 'teacher');
    assert.deepEqual(result.dateLessons, [{ date: '2026-09-01', lessons: [
      null, { subjectId: 'lab', teachers: ['teacher'], links: ['course'], note: 'Lab notes' }, { subjectDeleted: true, teachers: [] },
    ] }]);
  }
  assert.equal(sanitizeSharedSchedule(input).dateLessons, undefined);
  assert.equal(sanitizeImportedSchedule(input).dateLessons, undefined);
  const live = projectLiveSchedule(input, 'shared', false);
  assert.doesNotMatch(JSON.stringify(live.dateLessons), /private|attachments|links|note/);
});

test('explicitly cleared class teachers and links never revert to the subject defaults after import', () => {
  const lessons = [
    { subjectId: 'lab', teachers: [], links: [] },
    { subjectId: 'lab', teachers: ['missing'], links: ['missing'] },
    { subjectId: 'lab' },
  ];
  const input = {
    ...baseSchedule, id: 'source', subjects: [{ id: 'lab', name: 'Lab', teachers: ['ada'], links: ['course'] }],
    teachers: [{ id: 'ada', name: 'Ada' }], links: [{ id: 'course', name: 'Course', url: 'https://example.org/course' }],
    schedule: [{ week1: lessons }], dateLessons: [{ date: '2026-08-25', lessons }],
  };
  const restored = sanitizeImportedSchedule(createScheduleBackup(input));
  const document = buildScheduleExport(restored, 'en');
  for (const rows of [document.weeks[0].days[0].lessons, document.oneTimeDays.get('2026-08-25')]) {
    assert.deepEqual(rows.map(row => [row.teacher, row.links.length]), [['', 0], ['', 0], ['Ada', 1]]);
  }
  const shared = sanitizeSharedSchedule(input, { shareTeachers: false, shareLinks: false });
  assert.equal(shared.schedule[0].week1[0].teachers, undefined);
  assert.equal(shared.schedule[0].week1[0].links, undefined);
  const live = projectLiveSchedule(input, 'shared', false);
  assert.deepEqual(live.dateLessons[0].lessons[0].teachers, []);
  assert.equal(live.dateLessons[0].lessons[0].links, undefined);
});

test('empty backups restore and unknown versions are rejected', () => {
  const backup = createScheduleBackup({ id: 'empty', name: 'Порожній', repeat: 1 }, 200);
  const restored = sanitizeImportedSchedule(backup, 200);
  assert.deepEqual(restored.tasks, []);
  assert.deepEqual(restored.schedule, []);
  assert.equal(restored.dateLessons, undefined);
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

test('backup sanitization stays fast with oversized raw lesson arrays and 5000 linked tasks on repeated dates', () => {
  const oversizedWeek = [
    { subjectId: 'math', timeMode: 'slot', slotNumber: 1 },
    { subjectId: 'physics', timeMode: 'custom', startTime: '11:00', endTime: '11:45' },
    { subjectId: 'physics', timeMode: 'custom', startTime: '11:00', endTime: '11:45' },
    ...Array.from({ length: 397 }, () => ({ subjectId: 'math', timeMode: 'custom', startTime: '14:00', endTime: '14:45' })),
  ];
  const dates = ['2026-08-24', '2026-08-31', '2026-09-07'];
  const tasks = Array.from({ length: 5000 }, (_, index) => {
    const date = dates[index % dates.length];
    if (index === 0) {
      return { id: 'ambiguous', text: 'Ambiguous', subjectId: 'physics', lessonRef: { scheduleId: 'source', subjectId: 'physics', date, weekKey: 'week1', dayIndex: 0, lessonIndex: 1 } };
    }
    if (index === 1) {
      return { id: 'capped', text: 'Beyond cap', subjectId: 'math', lessonRef: { scheduleId: 'source', subjectId: 'math', date, weekKey: 'week1', dayIndex: 0, lessonIndex: 250 } };
    }
    return { id: `task-${index}`, text: `Task ${index}`, subjectId: 'math', lessonRef: { scheduleId: 'source', subjectId: 'math', date, weekKey: 'week1', dayIndex: 0, lessonIndex: 0 } };
  });

  const input = {
    ...baseSchedule,
    id: 'source',
    planitBackupVersion: 1,
    subjects: [{ id: 'math', name: 'Math' }, { id: 'physics', name: 'Physics' }],
    schedule: [{ week1: oversizedWeek }],
    tasks,
  };

  const startedAt = Date.now();
  const restored = sanitizeImportedSchedule(input, 500);
  const elapsedMs = Date.now() - startedAt;

  assert.equal(restored.tasks.length, 5000);
  assert.equal(restored.schedule[0].week1.length, 40);
  assert.equal(restored.tasks[0].lessonRef.date, '2026-08-24');
  assert.equal(restored.tasks[0].lessonRef.lessonIndex, undefined, 'duplicate subject/time match stays date-only');
  assert.equal(restored.tasks[1].lessonRef.date, '2026-08-31');
  assert.equal(restored.tasks[1].lessonRef.lessonIndex, undefined, 'lesson beyond cap stays date-only');
  assert.equal(restored.tasks[2].lessonRef.lessonIndex, 0);
  assert.equal(restored.tasks[2].lessonRef.start, '08:30');
  assert.ok(elapsedMs < 1500, `expected fast backup sanitization, took ${elapsedMs}ms`);
});

test('patterns round-trip without executable content or links to a private collection', () => {
  const { DEFAULT_PATTERN } = require('../src/config/classPatterns.js');
  const pattern = { ...DEFAULT_PATTERN, zoom: 225, x: -68, ink: { colors: ['#ffeeff', '#00ff00'], angle: 147 } };
  const input = { ...baseSchedule, id: 'source', subjects: [
    { id: 'a', name: 'Math', picture: 'rocket', pattern: { ...pattern, path: 'unexpected' } },
    ...[{ kind: 'unknown' }, { zoom: 0 }, { x: Infinity }, { rotation: 360 }, { y: '10' },
      { ink: { colors: ['url(#foo)'] } }, { base: { colors: ['#aaaaaa', '#111111'], angle: -1 } },
    ].map((change, i) => ({ id: 'b' + i, name: 'Art ' + i, pattern: { ...pattern, ...change } })),
  ] };
  for (const result of [sanitizeSharedSchedule(input), sanitizeImportedSchedule(createScheduleBackup(input))]) {
    assert.deepEqual(result.subjects[0].pattern, pattern);
    assert.equal(result.subjects[0].picture, undefined);
    assert.equal(result.subjects.length, 8);
    assert.ok(result.subjects.slice(1).every(subject => !subject.pattern));
  }
  assert.equal(sanitizeSharedSchedule(input, { shareGradients: false }).subjects[0].pattern, undefined);
});
