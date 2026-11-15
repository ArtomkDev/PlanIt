const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');

function load(relative) {
  const filename = path.resolve(__dirname, '..', relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = mod.require.bind(mod);
  mod.require = request => request.startsWith('.')
    ? load(path.relative(path.resolve(__dirname, '..'), path.resolve(path.dirname(filename), path.extname(request) ? request : request + '.js')))
    : originalRequire(request);
  mod._compile(babel.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code, filename);
  return mod.exports;
}
const { buildWeekGrid, getWeekGridDayIndexes, getWeekGridRowTime } = load('src/utils/scheduleWeekGrid.js');
const { createLessonMoveCheck, createLessonSwapCheck, moveScheduleLesson, swapScheduleLessons } = load('src/utils/scheduleLessonMove.js');

const slot = (subjectId, slotNumber) => ({ subjectId, timeMode: 'slot', slotNumber });
const custom = (subjectId, startTime, endTime) => ({ subjectId, timeMode: 'custom', startTime, endTime });
const week = (week1 = [], week2 = []) => ({ week1, week2 });
const makeSchedule = (days) => ({
  start_time: '08:30', duration: 80, breaks: [15], repeat: 2, starting_week: '2026-11-02T00:00:00',
  schedule: Array.from({ length: 7 }, (_, index) => days[index] || week()),
});
const cellSubjects = (grid) => grid.rows.map(row => [row.number ?? `${row.start}-${row.end}`, ...row.cells.map(cell => cell.map(lesson => lesson.subjectId).join('+') || '-')]);

test('a week shows Monday to Friday and the cycle week that the dates fall into', () => {
  const schedule = makeSchedule({
    0: week([slot('math', 1)], [slot('physics', 1), slot('code', 2)]),
    2: week([slot('db', 3)], [slot('db', 3)]),
  });
  const secondWeek = buildWeekGrid(schedule, new Date(2026, 10, 12));
  assert.equal(secondWeek.weekStart.getDate(), 9);
  assert.deepEqual(secondWeek.days.map(day => day.date.getDate()), [9, 10, 11, 12, 13]);
  assert.deepEqual(cellSubjects(secondWeek), [
    [1, 'physics', '-', '-', '-', '-'],
    [2, 'code', '-', '-', '-', '-'],
    [3, '-', '-', 'db', '-', '-'],
  ]);
  assert.deepEqual(secondWeek.rows.map(row => [row.start, row.end]), [['08:30', '09:50'], ['10:05', '11:25'], ['11:40', '13:00']]);

  const firstWeek = buildWeekGrid(schedule, new Date(2026, 10, 2));
  assert.deepEqual(cellSubjects(firstWeek), [
    [1, 'math', '-', '-', '-', '-'],
    [2, '-', '-', '-', '-', '-'],
    [3, '-', '-', 'db', '-', '-'],
  ], 'rows used by any week of the cycle stay so the grid does not jump between weeks');
});

test('weekends appear only when the cycle has classes on them', () => {
  assert.deepEqual(getWeekGridDayIndexes(makeSchedule({ 0: week([slot('math', 1)]) })), [0, 1, 2, 3, 4]);
  assert.deepEqual(getWeekGridDayIndexes(makeSchedule({ 5: week([], [slot('math', 1)]) })), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(getWeekGridDayIndexes(makeSchedule({ 6: week([slot('math', 1)]) })), [0, 1, 2, 3, 4, 6]);
});

test('custom times get their own row in time order, even when they match a numbered slot', () => {
  const schedule = makeSchedule({
    0: week([slot('math', 1), custom('lab', '12:00', '13:30')], []),
    1: week([custom('english', '10:05', '11:25'), slot('code', 2)], []),
  });
  const grid = buildWeekGrid(schedule, new Date(2026, 10, 2));
  assert.deepEqual(cellSubjects(grid), [
    [1, 'math', '-', '-', '-', '-'],
    [2, '-', 'code', '-', '-', '-'],
    ['10:05-11:25', '-', 'english', '-', '-', '-'],
    ['12:00-13:30', 'lab', '-', '-', '-', '-'],
  ]);
  assert.equal(grid.rows[3].key, 'time:12:00/13:30');
});

test('a week without classes reports it so the screen can show one message', () => {
  const grid = buildWeekGrid(makeSchedule({}), new Date(2026, 10, 9));
  assert.equal(grid.hasLessons, false);
  assert.deepEqual(grid.rows, []);
  assert.equal(grid.days.length, 5);
});

test('moving a class between cycle weeks preserves the other occurrence and moves linked tasks', () => {
  const series = { id: 'series', mode: 'all', weeks: [1, 2] };
  const lesson = { ...slot('math', 1), recurrence: series, links: ['course'] };
  const schedule = {
    ...makeSchedule({ 0: week([lesson], [lesson]) }),
    id: 'school',
    tasks: [
      { id: 'moved', lessonRef: { scheduleId: 'school', subjectId: 'math', seriesId: 'series', dayIndex: 0, weekKey: 'week1', date: '2026-11-16', lessonIndex: 0 } },
      { id: 'unchanged', lessonRef: { scheduleId: 'school', subjectId: 'math', seriesId: 'series', dayIndex: 0, weekKey: 'week2', date: '2026-11-09', lessonIndex: 0 } },
    ],
  };
  const date = new Date(2026, 10, 2);
  const source = { date, lesson: buildWeekGrid(schedule, date).days[0].lessons[0] };
  const moved = moveScheduleLesson(schedule, source, new Date(2026, 10, 10), { slotNumber: 2 }, 'new-series');
  assert.deepEqual(moved.schedule[0].week1, []);
  assert.deepEqual(moved.schedule[0].week2[0].recurrence.weeks, [2]);
  assert.deepEqual(moved.schedule[1].week2[0].links, ['course']);
  assert.deepEqual(moved.tasks[0].lessonRef, {
    scheduleId: 'school', subjectId: 'math', seriesId: 'new-series', dayIndex: 1, weekKey: 'week2', date: '2026-11-24',
    lessonIndex: 0, start: '10:05', end: '11:25',
  });
  assert.deepEqual(moved.tasks[1], schedule.tasks[1]);
});

test('moving onto an overlapping class or from a stale source keeps the schedule intact', () => {
  const schedule = makeSchedule({
    0: week([slot('math', 1)]),
    1: week([custom('lab', '09:30', '10:30')]),
  });
  const date = new Date(2026, 10, 2);
  const source = { date, lesson: buildWeekGrid(schedule, date).days[0].lessons[0] };
  assert.equal(moveScheduleLesson(schedule, source, new Date(2026, 10, 3), { slotNumber: 2 }, 'new-series'), schedule);
  const edited = makeSchedule({ 0: week([{ ...slot('math', 1), room: 'B12' }]) });
  assert.equal(moveScheduleLesson(edited, source, new Date(2026, 10, 3), { slotNumber: 2 }, 'new-series'), edited);
});

test('a row stands for its slot or its own time, and an empty cell under another class of that day is blocked', () => {
  const schedule = makeSchedule({
    0: week([slot('math', 1), custom('lab', '10:30', '11:00')]),
    1: week([custom('english', '10:05', '11:25')]),
    2: week([slot('code', 2)]),
  });
  const grid = buildWeekGrid(schedule, new Date(2026, 10, 2));
  const rows = Object.fromEntries(grid.rows.map(row => [row.key, row]));
  assert.deepEqual(getWeekGridRowTime(rows['slot:2']), { slotNumber: 2 });
  assert.deepEqual(getWeekGridRowTime(rows['time:10:30/11:00']), { startTime: '10:30', endTime: '11:00' });
  assert.deepEqual(rows['slot:2'].blocked.slice(0, 3), [true, true, false], 'slot 2 overlaps the Monday lab and the Tuesday English class');
  assert.deepEqual(rows['time:10:05/11:25'].blocked.slice(0, 3), [true, false, true], 'a filled cell is not blocked');
  assert.deepEqual(rows['slot:1'].blocked.slice(0, 2), [false, false]);
});

test('a class at its own time keeps that time on another day; a slot row puts it into the slot', () => {
  const schedule = makeSchedule({ 0: week([custom('lab', '12:00', '13:30')]) });
  const date = new Date(2026, 10, 2);
  const source = { date, lesson: buildWeekGrid(schedule, date).days[0].lessons[0] };
  const kept = moveScheduleLesson(schedule, source, new Date(2026, 10, 4), { startTime: '12:00', endTime: '13:30' }, 'kept');
  assert.deepEqual(kept.schedule[0].week1, []);
  const [moved] = kept.schedule[2].week1;
  assert.deepEqual([moved.subjectId, moved.timeMode, moved.startTime, moved.endTime, moved.slotNumber], ['lab', 'custom', '12:00', '13:30', undefined]);
  const intoSlot = moveScheduleLesson(schedule, source, new Date(2026, 10, 4), { slotNumber: 2 }, 'slot');
  const [slotted] = intoSlot.schedule[2].week1;
  assert.deepEqual([slotted.timeMode, slotted.slotNumber, slotted.startTime, slotted.endTime], ['slot', 2, undefined, undefined]);
  const backToItsDay = moveScheduleLesson(schedule, source, date, { slotNumber: 3 }, 'same-day');
  assert.equal(backToItsDay.schedule[0].week1[0].slotNumber, 3, 'its own day can move it into a slot');
});

test('a slot class moved into an own-time row takes that time', () => {
  const schedule = makeSchedule({ 0: week([slot('math', 1)]), 1: week([custom('lab', '15:00', '16:00')]) });
  const date = new Date(2026, 10, 2);
  const source = { date, lesson: buildWeekGrid(schedule, date).days[0].lessons[0] };
  const moved = moveScheduleLesson(schedule, source, new Date(2026, 10, 5), { startTime: '15:00', endTime: '16:00' }, 'timed');
  const [lesson] = moved.schedule[3].week1;
  assert.deepEqual([lesson.timeMode, lesson.startTime, lesson.endTime, lesson.slotNumber], ['custom', '15:00', '16:00', undefined]);
});

test('drop targets: its own place, free targets and targets that would overlap another class', () => {
  const schedule = makeSchedule({
    0: week([slot('math', 1), custom('lab', '12:00', '13:30')]),
    1: week([custom('english', '10:05', '11:25')]),
  });
  const date = new Date(2026, 10, 2);
  const [, lab] = buildWeekGrid(schedule, date).days[0].lessons;
  const check = createLessonMoveCheck(schedule, { date, lesson: lab });
  const tuesday = new Date(2026, 10, 3);
  assert.equal(check(date, { startTime: '12:00', endTime: '13:30' }), 'source');
  assert.equal(check(date, { slotNumber: 1 }), 'blocked', 'math already takes slot 1 on Monday');
  assert.equal(check(tuesday, { startTime: '12:00', endTime: '13:30' }), 'available');
  assert.equal(check(tuesday, { slotNumber: 2 }), 'blocked', 'slot 2 overlaps the Tuesday English class');
  assert.equal(check(tuesday, { slotNumber: 99 }), 'blocked', 'a slot the schedule does not have');
  const stale = createLessonMoveCheck(makeSchedule({}), { date, lesson: lab });
  assert.equal(stale(tuesday, { slotNumber: 1 }), 'blocked', 'a class that is no longer there cannot move');
});

test('two classes trade places and times, on one day or two, and their tasks follow them', () => {
  const schedule = {
    ...makeSchedule({ 0: week([slot('math', 1), slot('code', 3)]), 1: week([slot('db', 2)]) }),
    id: 'school',
    tasks: [
      { id: 'math-task', lessonRef: { scheduleId: 'school', subjectId: 'math', dayIndex: 0, weekKey: 'week1', date: '2026-11-02', lessonIndex: 0 } },
      { id: 'db-task', lessonRef: { scheduleId: 'school', subjectId: 'db', dayIndex: 1, weekKey: 'week1', date: '2026-11-03', lessonIndex: 0 } },
    ],
  };
  const date = new Date(2026, 10, 2);
  const grid = buildWeekGrid(schedule, date);
  const math = { date: grid.days[0].date, lesson: grid.days[0].lessons[0] };
  const code = { date: grid.days[0].date, lesson: grid.days[0].lessons[1] };
  const db = { date: grid.days[1].date, lesson: grid.days[1].lessons[0] };

  const sameDay = swapScheduleLessons(schedule, math, code, 'a', 'b');
  assert.deepEqual(cellSubjects(buildWeekGrid(sameDay, date)).map(row => row.slice(0, 3)), [[1, 'code', '-'], [2, '-', 'db'], [3, 'math', '-']]);

  const apart = swapScheduleLessons(schedule, math, db, 'a', 'b');
  const apartGrid = buildWeekGrid(apart, date);
  assert.equal(apartGrid.days[0].lessons.map(lesson => lesson.subjectId + lesson.slotNumber).join(), 'db1,code3');
  assert.equal(apartGrid.days[1].lessons.map(lesson => lesson.subjectId + lesson.slotNumber).join(), 'math2');
  assert.equal(apart.tasks[0].lessonRef.dayIndex, 1);
  assert.equal(apart.tasks[0].lessonRef.date, '2026-11-03');
  assert.equal(apart.tasks[1].lessonRef.dayIndex, 0);
  assert.equal(apart.tasks[1].lessonRef.date, '2026-11-02');
  assert.equal(createLessonSwapCheck(schedule, math)(db), true);
  assert.equal(createLessonSwapCheck(schedule, math)({ ...db, lesson: { ...db.lesson, subjectId: 'gone' } }), false);
});

test('a schedule with its own slot list offers slots below the last and grows when a class lands in one', () => {
  const schedule = {
    ...makeSchedule({ 0: week([slot('math', 1), slot('code', 2)]) }),
    slotDurations: [80, 80], breaks: [10],
  };
  const date = new Date(2026, 10, 2);
  const grid = buildWeekGrid(schedule, date);
  assert.deepEqual(grid.rows.map(row => row.number), [1, 2]);
  assert.deepEqual(grid.spareRows.map(row => [row.number, row.start, row.end]).slice(0, 2), [[3, '11:30', '12:50'], [4, '13:00', '14:20']]);

  const source = { date: grid.days[0].date, lesson: grid.days[0].lessons[0] };
  assert.equal(createLessonMoveCheck(schedule, source)(grid.days[1].date, { slotNumber: 4 }), 'available');
  const moved = moveScheduleLesson(schedule, source, grid.days[1].date, { slotNumber: 4 }, 'low');
  assert.equal(moved.slotDurations.length, 4);
  const after = buildWeekGrid(moved, date);
  assert.deepEqual(cellSubjects(after).map(row => row.slice(0, 3)), [[1, '-', '-'], [2, 'code', '-'], [3, '-', '-'], [4, '-', 'math']]);
  assert.equal(moveScheduleLesson(schedule, source, grid.days[1].date, { slotNumber: 2 }, 'in').slotDurations.length, 2);
});
