const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const { setTestTimeZone } = require('./testTimeZone.cjs');

function load(relative) {
  const filename = path.resolve(__dirname, '..', relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = mod.require.bind(mod);
  mod.require = request => {
    if (request === 'expo-crypto') return require('node:crypto');
    return request.startsWith('.')
      ? load(path.relative(path.resolve(__dirname, '..'), path.resolve(path.dirname(filename), path.extname(request) ? request : request + '.js')))
      : originalRequire(request);
  };
  mod._compile(babel.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code, filename);
  return mod.exports;
}
const {
  buildCycleGrids, buildWeekGrid, getCycleWeekStart, getWeekGridDayIndexes, getWeekGridRowTime,
  showAllWeekGridDays, suggestWeekGridOwnTime, timesOverlap,
} = load('src/utils/scheduleWeekGrid.js');
const { prepareScheduleDays } = load('src/utils/scheduleTime.js');
const { canUndoLessonMove, undoLessonMove, createLessonMoveCheck, createLessonSwapCheck, moveScheduleLesson, planLessonMove, swapScheduleLessons } = load('src/utils/scheduleLessonMove.js');

const slot = (subjectId, slotNumber) => ({ subjectId, timeMode: 'slot', slotNumber });
const custom = (subjectId, startTime, endTime) => ({ subjectId, timeMode: 'custom', startTime, endTime });
const week = (week1 = [], week2 = []) => ({ week1, week2 });
const makeSchedule = (days) => ({
  start_time: '08:30', duration: 80, breaks: [15], repeat: 2, starting_week: '2026-11-02T00:00:00',
  schedule: Array.from({ length: 7 }, (_, index) => days[index] || week()),
});
const cellSubjects = (grid) => grid.rows.map(row => [row.number ?? `${row.start}-${row.end}`, ...row.cells.map(cell => cell.map(lesson => lesson.subjectId).join('+') || '-')]);

const recurringMoveSchedule = () => {
  const recurrence = { id: 'math-series', mode: 'all', weeks: [1, 2] };
  const schedule = makeSchedule({ 0: week(
    [{ ...slot('math', 1), room: '203', recurrence }], [{ ...slot('math', 1), room: '305', recurrence }],
  ) });
  schedule.id = 'main';
  schedule.tasks = [1, 2].map((week, index) => ({ id: `task-${week}`, text: 'Read', lessonRef: {
    scheduleId: 'main', dayIndex: 0, weekKey: `week${week}`, lessonIndex: 0, subjectId: 'math', seriesId: recurrence.id,
    date: `2026-11-${index === 0 ? '02' : '09'}`,
  } }));
  return schedule;
};

test('moving a series preserves each week’s local data and moves all linked tasks', () => {
  const schedule = recurringMoveSchedule();
  const date = new Date(2026, 10, 2), targetDate = new Date(2026, 10, 3);
  const source = { date, lesson: buildWeekGrid(schedule, date).days[0].lessons[0] };
  const before = JSON.stringify(schedule);
  const plan = planLessonMove(schedule, source, targetDate, { slotNumber: 2 }, 'series');
  assert.equal(plan.status, 'available');
  assert.deepEqual(plan.entries.map(entry => entry.placement.weekNumber), [1, 2]);
  const moved = moveScheduleLesson(schedule, source, targetDate, { slotNumber: 2 }, 'moved-series', 'series');
  assert.deepEqual(moved.schedule[0].week1, []);
  assert.deepEqual(moved.schedule[0].week2, []);
  assert.equal(moved.schedule[1].week1[0].room, '203');
  assert.equal(moved.schedule[1].week2[0].room, '305');
  assert.equal(moved.schedule[1].week1[0].recurrence.id, moved.schedule[1].week2[0].recurrence.id);
  assert.deepEqual(moved.tasks.map(task => task.lessonRef.date), ['2026-11-03', '2026-11-10']);
  assert.ok(moved.tasks.every(task => task.lessonRef.seriesId === 'moved-series' && task.lessonRef.dayIndex === 1));
  assert.equal(JSON.stringify(schedule), before);
});

test('a conflict in another cycle week blocks the entire series move', () => {
  const schedule = recurringMoveSchedule();
  schedule.schedule[1].week2 = [slot('physics', 2)];
  const date = new Date(2026, 10, 2), targetDate = new Date(2026, 10, 3);
  const source = { date, lesson: buildWeekGrid(schedule, date).days[0].lessons[0] };
  assert.equal(planLessonMove(schedule, source, targetDate, { slotNumber: 2 }, 'week').status, 'available');
  const plan = planLessonMove(schedule, source, targetDate, { slotNumber: 2 }, 'series');
  assert.deepEqual(plan.entries.filter(entry => entry.blocked).map(entry => entry.week), [2]);
  assert.equal(moveScheduleLesson(schedule, source, targetDate, { slotNumber: 2 }, 'moved', 'series'), schedule);
});

test('a move across the cycle boundary rotates weeks without treating source members as conflicts', () => {
  const schedule = recurringMoveSchedule();
  const date = new Date(2026, 10, 2);
  const source = { date, lesson: buildWeekGrid(schedule, date).days[0].lessons[0] };
  const moved = moveScheduleLesson(schedule, source, new Date(2026, 10, 9), { slotNumber: 1 }, 'rotated', 'series');
  assert.notEqual(moved, schedule);
  assert.equal(moved.schedule[0].week1[0].room, '305');
  assert.equal(moved.schedule[0].week2[0].room, '203');
  assert.deepEqual(moved.tasks.map(task => task.lessonRef.weekKey), ['week2', 'week1']);
  assert.deepEqual(moved.tasks.map(task => task.lessonRef.date), ['2026-11-09', '2026-11-16']);
});

for (const scope of ['week', 'series']) {
test(`moving ${scope} with explicit overlap keeps occupied classes, their series and all task links`, () => {
  const schedule = recurringMoveSchedule();
  const recurrence = { id: 'physics-series', mode: 'all', weeks: [1, 2] };
  for (const week of [1, 2]) {
    schedule.schedule[1][`week${week}`] = [{ ...slot('physics', 2), room: `P${week}`, recurrence }];
    schedule.tasks.push({ id: `physics-${week}`, lessonRef: {
      scheduleId: 'main', dayIndex: 1, weekKey: `week${week}`, lessonIndex: 0, subjectId: 'physics', seriesId: recurrence.id,
      date: week === 1 ? '2026-11-03' : '2026-11-10',
    } });
  }
  const date = new Date(2026, 10, 2), targetDate = new Date(2026, 10, 3);
  const source = { date, lesson: buildWeekGrid(schedule, date).days[0].lessons[0] };
  const before = JSON.stringify(schedule);
  const plan = planLessonMove(schedule, source, targetDate, { slotNumber: 2 }, scope);
  assert.equal(plan.status, 'blocked');
  assert.equal(plan.canOverlap, true);
  assert.equal(moveScheduleLesson(schedule, source, targetDate, { slotNumber: 2 }, 'moved', scope), schedule);
  const moved = moveScheduleLesson(schedule, source, targetDate, { slotNumber: 2 }, 'moved', scope, 'overlap');
  for (const week of [1, 2]) {
    const classes = moved.schedule[1][`week${week}`];
    const physics = classes.find(item => item.subjectId === 'physics');
    assert.equal(physics.room, `P${week}`);
    assert.deepEqual(physics.recurrence, recurrence);
    assert.equal(classes.length, scope === 'series' || week === 1 ? 2 : 1);
    const mathTask = moved.tasks.find(task => task.id === `task-${week}`);
    assert.equal(mathTask.lessonRef.dayIndex, scope === 'series' || week === 1 ? 1 : 0);
    const physicsTask = moved.tasks.find(task => task.id === `physics-${week}`);
    assert.equal(classes[physicsTask.lessonRef.lessonIndex].subjectId, 'physics');
    assert.equal(physicsTask.lessonRef.seriesId, 'physics-series');
  }
  assert.deepEqual(moved.tasks.slice(0, 2).map(task => task.lessonRef.date), scope === 'series' ? ['2026-11-03', '2026-11-10'] : ['2026-11-03', '2026-11-09']);
  assert.equal(JSON.stringify(schedule), before);
});
}

test('explicit overlap preserves selected classes at partly overlapping custom times', () => {
  const schedule = recurringMoveSchedule();
  const recurrence = { id: 'lab', mode: 'selected', weeks: [2] };
  schedule.schedule[1].week2 = [{ ...custom('lab', '10:30', '11:00'), recurrence }];
  const date = new Date(2026, 10, 2), targetDate = new Date(2026, 10, 3);
  const source = { date, lesson: buildWeekGrid(schedule, date).days[0].lessons[0] };
  const moved = moveScheduleLesson(schedule, source, targetDate, { slotNumber: 2 }, 'moved', 'series', 'overlap');
  assert.equal(moved.schedule[1].week1.length, 1);
  assert.equal(moved.schedule[1].week2.length, 2);
  assert.deepEqual(moved.schedule[1].week2.find(item => item.subjectId === 'lab'), schedule.schedule[1].week2[0]);
  assert.equal(moved.schedule[1].week2.find(item => item.subjectId === 'math').room, '305');
});

test('move anyway cannot bypass stale sources, missing slots or the original place', () => {
  const schedule = recurringMoveSchedule(), date = new Date(2026, 10, 2);
  const source = { date, lesson: buildWeekGrid(schedule, date).days[0].lessons[0] };
  for (const scope of ['week', 'series']) {
    assert.equal(moveScheduleLesson(schedule, source, date, { slotNumber: 1 }, 'moved', scope, 'overlap'), schedule);
    assert.equal(moveScheduleLesson(schedule, source, date, { slotNumber: 99 }, 'moved', scope, 'overlap'), schedule);
    for (const target of [{ startTime: '25:00', endTime: '26:00' }, { startTime: '12:00', endTime: '12:00' }, { startTime: '13:00', endTime: '12:00' }]) {
      assert.equal(moveScheduleLesson(schedule, source, date, target, 'moved', scope, 'overlap'), schedule);
      assert.equal(planLessonMove(schedule, source, date, target, scope).reason, 'time');
    }
    const stale = { ...source, lesson: { ...source.lesson, data: { ...source.lesson.data, room: 'old' } } };
    assert.equal(moveScheduleLesson(schedule, stale, date, { slotNumber: 2 }, 'moved', scope, 'overlap'), schedule);
    assert.equal(planLessonMove(schedule, stale, date, { slotNumber: 2 }, scope).canOverlap, undefined);
  }
});

test('a week shows Monday to Saturday and the cycle week that the dates fall into', () => {
  const schedule = makeSchedule({
    0: week([slot('math', 1)], [slot('physics', 1), slot('code', 2)]),
    2: week([slot('db', 3)], [slot('db', 3)]),
  });
  const secondWeek = buildWeekGrid(schedule, new Date(2026, 10, 12));
  assert.equal(secondWeek.weekStart.getDate(), 9);
  assert.deepEqual(secondWeek.days.map(day => day.date.getDate()), [9, 10, 11, 12, 13, 14]);
  assert.deepEqual(cellSubjects(secondWeek), [
    [1, 'physics', '-', '-', '-', '-', '-'],
    [2, 'code', '-', '-', '-', '-', '-'],
    [3, '-', '-', 'db', '-', '-', '-'],
  ]);
  assert.deepEqual(secondWeek.rows.map(row => [row.start, row.end]), [['08:30', '09:50'], ['10:05', '11:25'], ['11:40', '13:00']]);

  const firstWeek = buildWeekGrid(schedule, new Date(2026, 10, 2));
  assert.deepEqual(cellSubjects(firstWeek), [
    [1, 'math', '-', '-', '-', '-', '-'],
    [2, '-', '-', '-', '-', '-', '-'],
    [3, '-', '-', 'db', '-', '-', '-'],
  ], 'rows used by any week of the cycle stay so the grid does not jump between weeks');
});

test('Saturday always has a column and Sunday appears once it has classes', () => {
  assert.deepEqual(getWeekGridDayIndexes(makeSchedule({ 0: week([slot('math', 1)]) })), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(getWeekGridDayIndexes(makeSchedule({ 5: week([], [slot('math', 1)]) })), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(getWeekGridDayIndexes(makeSchedule({ 6: week([slot('math', 1)]) })), [0, 1, 2, 3, 4, 5, 6]);
  const schedule = { ...makeSchedule({}), dateLessons: [{ date: '2026-11-08', lessons: [slot('lab', 6)] }] };
  const options = { fitWeek: true, minSlots: 4 };
  const grid = buildWeekGrid(schedule, new Date(2026, 10, 2), undefined, options);
  assert.equal(grid.rows[5].cells[6][0].subjectId, 'lab');
  assert.equal(buildWeekGrid(schedule, new Date(2026, 10, 9), undefined, options).days.length, 6);
});

const ownSubjects = (grid) => grid.rows.map(row => [row.key, ...row.own.map(lessons => lessons.map(lesson => lesson.subjectId).join('+') || '-')]);

test('custom times add no rows: a class is drawn from the row it starts in, even when it matches a numbered slot', () => {
  const schedule = makeSchedule({
    0: week([slot('math', 1), custom('lab', '12:00', '13:30')], []),
    1: week([custom('english', '10:05', '11:25'), slot('code', 2)], []),
  });
  const grid = buildWeekGrid(schedule, new Date(2026, 10, 2));
  assert.deepEqual(cellSubjects(grid), [
    [1, 'math', '-', '-', '-', '-', '-'],
    [2, '-', 'code', '-', '-', '-', '-'],
  ]);
  assert.deepEqual(ownSubjects(grid), [
    ['slot:1', '-', '-', '-', '-', '-', '-'],
    ['slot:2', 'lab', 'english', '-', '-', '-', '-'],
  ], 'one that starts after the last slot in use belongs to that last row');
});

test('a class before all the slots belongs to the first row, and a week without slots gets one row over its hours', () => {
  const early = buildWeekGrid(makeSchedule({ 0: week([custom('run', '07:00', '08:00'), slot('math', 1)]) }), new Date(2026, 10, 2));
  assert.deepEqual(ownSubjects(early)[0].slice(0, 2), ['slot:1', 'run']);
  const timed = buildWeekGrid(makeSchedule({ 0: week([custom('run', '07:00', '08:00')]), 2: week([custom('art', '16:00', '17:30')]) }), new Date(2026, 10, 2));
  assert.deepEqual(timed.rows.map(row => [row.key, row.number, row.start, row.end]), [['time', null, '07:00', '17:30']]);
  assert.deepEqual(ownSubjects(timed)[0].slice(0, 4), ['time', 'run', '-', 'art']);
});

test('every week of the cycle knows the hours the other ones use, so its slots do not move between weeks', () => {
  const schedule = makeSchedule({ 0: week([custom('lab', '16:00', '17:30'), slot('math', 1)]) });
  const [first, second] = [new Date(2026, 10, 2), new Date(2026, 10, 9)].map(date => buildWeekGrid(schedule, date));
  assert.equal(second.hasLessons, false);
  assert.deepEqual(second.ownTimes, [{ timeInfo: { start: '16:00', end: '17:30' } }]);
  assert.deepEqual(first.ownTimes, second.ownTimes);
});

test('a week without classes reports it so the screen can show one message', () => {
  const grid = buildWeekGrid(makeSchedule({}), new Date(2026, 10, 9));
  assert.equal(grid.hasLessons, false);
  assert.deepEqual(grid.rows, []);
  assert.equal(grid.days.length, 6);
});

test('a single week fits its own classes while cycle weeks keep the same slots and custom hours', () => {
  const schedule = {
    ...makeSchedule({ 0: week([slot('math', 2)], [slot('lab', 7), custom('art', '19:00', '20:00')]) }),
    slotDurations: Array(8).fill(60),
  };
  const dates = [new Date(2026, 10, 2), new Date(2026, 10, 9)];
  const [sparse, late] = dates.map(date => buildWeekGrid(schedule, date, undefined, { minSlots: 4, fitWeek: true }));
  assert.deepEqual(sparse.rows.map(row => row.number), [1, 2, 3, 4]);
  assert.deepEqual(sparse.ownTimes, []);
  assert.equal(sparse.configuredSpareCount, 4);
  assert.deepEqual(sparse.spareRows.slice(0, sparse.configuredSpareCount).map(row => row.number), [5, 6, 7, 8]);
  assert.equal(sparse.spareRows[sparse.configuredSpareCount].number, 9, 'the editor can still extend the schedule');
  assert.equal(late.rows.length, 7);
  assert.equal(late.rows[6].cells[0][0].subjectId, 'lab');
  assert.equal(late.configuredSpareCount, 1);
  for (const date of dates) {
    const cycle = buildWeekGrid(schedule, date, undefined, { minSlots: 4 });
    assert.equal(cycle.rows.length, 7);
    assert.deepEqual(cycle.ownTimes, [{ timeInfo: { start: '19:00', end: '20:00' } }]);
  }
});

test('a fitted week keeps custom classes beyond the visible slots and respects one-time changes', () => {
  const schedule = makeSchedule({ 0: week([custom('art', '15:00', '16:00')]) });
  schedule.dateLessons = [{ date: '2026-11-14', lessons: [slot('lab', 8)] }];
  const options = { minSlots: 4, fitWeek: true };
  const customOnly = buildWeekGrid(schedule, new Date(2026, 10, 2), undefined, options);
  assert.deepEqual(customOnly.rows.map(row => row.number), [1, 2, 3, 4]);
  assert.equal(customOnly.rows[3].own[0][0].subjectId, 'art');
  assert.equal(customOnly.spareRows[0].blocked[0], true, 'the class covers part of slot 5 when editing');
  const changed = buildWeekGrid(schedule, new Date(2026, 10, 9), undefined, options);
  assert.equal(changed.rows.length, 8);
  assert.equal(changed.rows[7].cells[5][0].subjectId, 'lab');
  const cycle = buildWeekGrid(schedule, new Date(2026, 10, 2), undefined, { minSlots: 4 });
  assert.equal(cycle.rows.length, 8, 'the other week of the same cycle lines up with the one-time class');
  const preview = buildWeekGrid(schedule, new Date(2026, 10, 2), undefined, { weekNumber: 1, minSlots: 4 });
  assert.equal(preview.rows.length, 4, 'an undated preview still uses the repeating schedule');
});

test('a cancellation in a cycle starting midweek cannot hide a slot on another date', () => {
  const schedule = {
    ...makeSchedule({ 2: week([], [slot('lab', 8), custom('tutor', '21:00', '21:45')]) }),
    starting_week: '2026-10-28',
    dateLessons: [{ date: '2026-11-11', lessons: [] }],
  };
  const first = buildWeekGrid(schedule, new Date(2026, 10, 2), undefined, { minSlots: 4 });
  assert.equal(first.rows.length, 8);
  assert.equal(first.rows[7].cells[2][0].subjectId, 'lab');
  assert.deepEqual(first.ownTimes, [{ timeInfo: { start: '21:00', end: '21:45' } }]);
  const second = buildWeekGrid(schedule, new Date(2026, 10, 9), undefined, { minSlots: 4 });
  assert.equal(second.rows.length, 8);
  assert.deepEqual(second.days[2].lessons, []);
  assert.deepEqual(second.ownTimes, first.ownTimes);

  const cancelled = { ...schedule, dateLessons: [{ date: '2026-11-04', lessons: [] }] };
  assert.equal(buildWeekGrid(cancelled, new Date(2026, 10, 2)).rows.length, 0);
  const preview = buildWeekGrid(cancelled, new Date(2026, 10, 2), undefined, { weekNumber: 2 });
  assert.equal(preview.rows[7].cells[2][0].subjectId, 'lab');
});

test('side-by-side weeks prepare each shown date once and match independent grids across cancellations and empty Sundays', () => {
  const schedule = {
    ...makeSchedule({ 0: week([slot('math', 2)], [slot('art', 1)]), 3: week([custom('lab', '09:00', '10:35')]) }),
    dateLessons: [
      { date: '2026-11-02', lessons: [] },
      { date: '2026-11-15', lessons: [slot('physics', 8)] },
    ],
  };
  const reference = new Date(2026, 10, 11);
  const prepared = prepareScheduleDays(schedule);
  const visits = [];
  const grids = buildCycleGrids(schedule, reference, (date, week) => {
    visits.push(+date);
    return prepared(date, week);
  }, 4);
  assert.deepEqual(grids.map(({ week, grid }) => [week, grid.days.length, grid.rows.length]), [[1, 6, 8], [2, 7, 8]]);
  assert.equal(visits.length, new Set(visits).size);
  assert.deepEqual(visits, grids.flatMap(({ grid }) => grid.days.map(day => +day.date)));
  for (const { week, grid } of grids) {
    const monday = getCycleWeekStart(schedule, week, reference);
    assert.deepEqual(grid, buildWeekGrid(schedule, monday, prepared, { minSlots: 4 }));
    const preview = buildWeekGrid(schedule, monday, prepared, { weekNumber: week, minSlots: 4 });
    assert.equal(preview.days.length, 6);
    assert.equal(preview.rows.length, 4);
    assert.equal(preview.days[0].lessons[0].subjectId, week === 1 ? 'math' : 'art');
  }
  assert.deepEqual(grids[0].grid.days[0].lessons, []);
  assert.equal(grids[1].grid.rows[7].cells[6][0].subjectId, 'physics');
  const later = buildCycleGrids(schedule, new Date(2026, 10, 16), prepared, 4);
  assert.deepEqual(later.map(({ grid }) => [grid.days.length, grid.rows.length]), [[6, 4], [6, 4]]);
  assert.equal(later[0].grid.days[0].lessons[0].subjectId, 'math');
});

test('a skipped Monday midnight does not shift other columns, hidden days or adjacent cycle weeks', t => {
  setTestTimeZone(t, 'Asia/Tehran');
  const schedule = { ...makeSchedule({ 1: week([slot('math', 1)]) }), starting_week: '2021-03-22' };
  const monday = new Date(2021, 2, 22);
  const grid = showAllWeekGridDays(buildWeekGrid(schedule, monday));
  assert.equal(grid.days[6].added, true);
  assert.equal(grid.days[0].date.getHours(), 1);
  assert.deepEqual(grid.days.map(day => day.date), Array.from({ length: 7 }, (_, index) => new Date(2021, 2, 22 + index)));
  assert.deepEqual(getCycleWeekStart(schedule, 2, monday), new Date(2021, 2, 29));
  assert.deepEqual(getCycleWeekStart(schedule, 1, new Date(2021, 2, 29)), monday);
});

test('week grid conflicts use strict boundaries and preserve same-day overnight overlaps', () => {
  const night = { start: '23:00', end: '00:15' };
  const late = { start: '22:45', end: '23:05' };
  const morning = { start: '00:10', end: '01:30' };
  assert.equal(timesOverlap(night, late), true);
  assert.equal(timesOverlap(late, night), true);
  assert.equal(timesOverlap(night, morning), false);
  assert.equal(timesOverlap(night, { start: '21:15', end: '23:00' }), false);
  assert.equal(timesOverlap(late, { start: '23:05', end: '23:15' }), false);
});

test('an empty week keeps its first slots without inventing extra ones for a short schedule', () => {
  const options = { minSlots: 4, fitWeek: true };
  const date = new Date(2026, 10, 2);
  const empty = buildWeekGrid(makeSchedule({}), date, undefined, options);
  assert.equal(empty.hasLessons, false);
  assert.deepEqual(empty.rows.map(row => row.number), [1, 2, 3, 4]);
  const short = buildWeekGrid({ ...makeSchedule({}), slotDurations: [45, 60] }, date, undefined, options);
  assert.deepEqual(short.rows.map(row => row.number), [1, 2]);
  assert.equal(short.configuredSpareCount, 0);
  assert.equal(short.spareRows[0].number, 3);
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

test('a row stands for its slot, and an empty cell under another class of that day is blocked', () => {
  const schedule = makeSchedule({
    0: week([slot('math', 1), custom('lab', '10:30', '11:00')]),
    1: week([custom('english', '10:05', '11:25')]),
    2: week([slot('code', 2)]),
  });
  const grid = buildWeekGrid(schedule, new Date(2026, 10, 2));
  const rows = Object.fromEntries(grid.rows.map(row => [row.key, row]));
  assert.deepEqual(getWeekGridRowTime(rows['slot:2']), { slotNumber: 2 });
  assert.deepEqual(getWeekGridRowTime({ number: null, start: '10:30', end: '11:00' }), { startTime: '10:30', endTime: '11:00' });
  assert.deepEqual(rows['slot:2'].blocked.slice(0, 3), [true, true, false], 'slot 2 overlaps the Monday lab and the Tuesday English class');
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

test('the slot after the last that fits is offered past 23:59 only when the day runs out', () => {
  const late = { ...makeSchedule({ 0: week([slot('math', 1)]) }), start_time: '20:00', slotDurations: [80, 80], breaks: [10] };
  const grid = buildWeekGrid(late, new Date(2026, 10, 2));
  assert.deepEqual(grid.spareRows.map(row => row.number), [2]);
  assert.deepEqual([grid.pastDayEndRow.number, grid.pastDayEndRow.start, grid.pastDayEndRow.end, grid.pastDayEndRow.pastDayEnd], [3, '23:00', '00:20', true]);
  const evening = { ...late, start_time: '17:00' };
  const roomy = buildWeekGrid(evening, new Date(2026, 10, 2));
  assert.deepEqual(roomy.spareRows.map(row => row.number), [2, 3, 4]);
  assert.equal(roomy.pastDayEndRow.number, 5, 'after the spare slots that still fit');
  assert.equal(buildWeekGrid({ ...late, start_time: '08:30' }, new Date(2026, 10, 2)).pastDayEndRow, null, 'a day with room left has none');
  const source = { date: grid.days[0].date, lesson: grid.days[0].lessons[0] };
  assert.equal(createLessonMoveCheck(late, source)(grid.days[1].date, { slotNumber: 3 }), 'blocked');
  const legacy = buildWeekGrid(makeSchedule({ 0: week([slot('math', 1)]) }), new Date(2026, 10, 2));
  assert.deepEqual([legacy.spareRows.at(-1).number, legacy.spareRows.at(-1).end], [9, '22:30'], 'a schedule without its own slot list');
  assert.deepEqual([legacy.pastDayEndRow.number, legacy.pastDayEndRow.start, legacy.pastDayEndRow.end], [10, '22:45', '00:05']);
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

test('opening the week up adds the days without classes in their place, with empty cells, and keeps every class', () => {
  const schedule = makeSchedule({ 0: week([slot('math', 1)]), 6: week([custom('art', '10:00', '11:00')]) });
  const grid = buildWeekGrid(schedule, new Date(2026, 10, 2), undefined, { dayIndexes: [0, 1, 2, 3, 4, 6] });
  assert.deepEqual(grid.days.map(day => day.dayIndex), [0, 1, 2, 3, 4, 6]);
  const all = showAllWeekGridDays(grid);
  assert.deepEqual(all.days.map(day => day.dayIndex), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(all.days.map(day => !!day.added), [false, false, false, false, false, true, false]);
  assert.equal(all.days[5].date.getDate(), 7, 'Saturday of that week');
  const [first] = all.rows;
  assert.deepEqual(first.cells.map(cell => cell.length), [1, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(first.own.map(lessons => lessons.length), [0, 0, 0, 0, 0, 0, 1], 'Sunday keeps its class after the new Saturday');
  assert.equal(first.blocked[5], false);
  assert.equal(all.spareRows.every(row => row.cells.length === 7), true);
  assert.equal(showAllWeekGridDays(all), all, 'a full week stays as it is');
});

test('a class at a time of its own is first offered after the last class of the day, as long as the first slot', () => {
  const schedule = makeSchedule({ 0: week([slot('math', 1), custom('lab', '12:00', '13:30')]) });
  const grid = buildWeekGrid(schedule, new Date(2026, 10, 2));
  assert.deepEqual(suggestWeekGridOwnTime(grid, 0), { start: '13:40', end: '15:00' });
  assert.deepEqual(suggestWeekGridOwnTime(grid, 1), { start: '08:30', end: '09:50' }, 'a free day starts at the first slot');
  const late = { ...grid, days: [{ ...grid.days[0], lessons: [{ timeInfo: { start: '22:00', end: '23:30' } }] }] };
  assert.deepEqual(suggestWeekGridOwnTime(late, 0), { start: '22:39', end: '23:59' }, 'never past 23:59');
});


test('undo restores a moved series and linked task dates while preserving unrelated edits', () => {
  const before = recurringMoveSchedule();
  const date = new Date(2026, 10, 2);
  const source = { date, lesson: buildWeekGrid(before, date).days[0].lessons[0] };
  const after = moveScheduleLesson(before, source, new Date(2026, 10, 3), { slotNumber: 2 }, 'move', 'series');
  const change = { before, after };
  assert.notEqual(after, before);
  const current = JSON.parse(JSON.stringify({ ...after, name: 'Renamed', lastModified: 123 }));
  assert.equal(canUndoLessonMove(current, change), true);
  const restored = undoLessonMove(current, change);
  assert.deepEqual(restored.schedule, before.schedule);
  assert.deepEqual(restored.tasks, before.tasks);
  assert.deepEqual(restored.slotDurations, before.slotDurations);
  assert.deepEqual(restored.breaks, before.breaks);
  assert.equal(restored.name, 'Renamed');
  assert.equal(restored.lastModified, 123);
  for (const edited of [{ ...current, id: 'other' }, { ...current, tasks: [...current.tasks, { id: 'new', text: 'New task' }] },
    { ...current, breaks: [20] }, { ...current, schedule: [] }]) {
    assert.equal(canUndoLessonMove(edited, change), false);
    assert.equal(undoLessonMove(edited, change), edited);
  }
});
