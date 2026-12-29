const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const babel = require("@babel/core");

const compileCommonJsModule = (filePath, mocks = {}) => {
  const source = fs.readFileSync(filePath, "utf8");
  const transformed = babel.transformSync(source, {
    filename: filePath,
    plugins: ["@babel/plugin-transform-modules-commonjs"],
  }).code;
  const testModule = new Module(filePath, module);
  testModule.filename = filePath;
  testModule.paths = Module._nodeModulePaths(path.dirname(filePath));
  const originalRequire = testModule.require.bind(testModule);
  testModule.require = (request) => mocks[request] ?? originalRequire(request);
  testModule._compile(transformed, filePath);
  return testModule.exports;
};

const recurrence = compileCommonJsModule(
  path.resolve(__dirname, "../src/utils/lessonRecurrence.js"),
  { "./idGenerator": { generateId: require("node:crypto").randomUUID } },
);
const taskLessonLinking = compileCommonJsModule(
  path.resolve(__dirname, "../src/utils/taskLessonLinking.js"),
);

const createSchedule = (repeat = 2) => ({
  id: "schedule-1",
  repeat,
  start_time: "08:30",
  duration: 80,
  breaks: [10],
  schedule: Array.from({ length: 7 }, () => Object.fromEntries(
    Array.from({ length: repeat }, (_, index) => [`week${index + 1}`, []]),
  )),
  tasks: [],
});

const lesson = (subjectId, startTime = "08:30", endTime = "09:50") => ({
  subjectId,
  startTime,
  endTime,
  defaultStartTime: startTime,
  defaultEndTime: endTime,
});

test("returns no task lesson options for a nonpositive limit", () => {
  const schedule = createSchedule(1);
  schedule.schedule[0].week1 = [lesson("math"), lesson("physics", "10:00", "11:20")];
  const options = { from: new Date(2026, 8, 21), horizonDays: 1 };

  assert.equal(taskLessonLinking.buildTaskLessonOptions(schedule, options).length, 2);
  assert.deepEqual(taskLessonLinking.buildTaskLessonOptions(schedule, { ...options, maxOccurrences: -1 }), []);
  assert.deepEqual(taskLessonLinking.buildTaskLessonOptions(schedule, { ...options, maxOccurrences: 0 }), []);
  assert.equal(taskLessonLinking.getLocalISODate(" 2026-09-21 "), "2026-09-21");
});

const slotSchedule = () => ({ ...createSchedule(), duration: 45, slotDurations: [45, 45, 45, 45], breaks: [10, 10, 10] });
const batchOptions = overrides => ({
  dayIndex: 0, weekNumber: 1, lessonIndex: null,
  lesson: { subjectId: 'math', timeMode: 'slot', slotNumber: 3, room: '203' },
  slotNumbers: [3, 1, 3], selection: { mode: 'all' }, ...overrides,
});

test('three classes can share a time, but a fourth cannot be added even with explicit overlap', () => {
  const base = slotSchedule();
  const options = batchOptions({ slotNumbers: [3], conflictActions: { 3: 'overlap' } });
  let schedule = base;
  for (let count = 1; count <= 3; count++) {
    schedule = recurrence.applyLessonEdit(schedule, options);
    assert.equal(schedule.schedule[0].week1.length, count);
    assert.equal(schedule.schedule[0].week2.length, count);
  }
  assert.equal(recurrence.applyLessonEdit(schedule, { ...options, preview: true }).timeFull, true);
  assert.equal(recurrence.applyLessonEdit(schedule, options), schedule);
  assert.equal(recurrence.applyLessonRecurrence(schedule, { ...options, conflictAction: 'overlap' }), schedule);
  assert.equal(recurrence.applyLessonRecurrence(schedule, options), schedule);
  assert.equal(recurrence.applyLessonEdit(schedule, { ...options, slotNumbers: [1, 3] }), schedule);
  const replaced = recurrence.applyLessonEdit(schedule, { ...options, conflictActions: { 3: 'replace' } });
  assert.equal(replaced.schedule[0].week1.length, 1);
  assert.equal(replaced.schedule[0].week2.length, 1);
});

test('the limit counts simultaneous classes per week, ignoring gaps and touching endpoints', () => {
  const schedule = slotSchedule();
  const custom = (startTime, endTime) => ({ subjectId: 'lab', timeMode: 'custom', startTime, endTime });
  schedule.schedule[0].week2 = [
    custom('09:00', '10:30'), null, custom('10:10', '11:00'), custom('08:00', '10:10'),
  ];
  const options = batchOptions({ lesson: custom('08:30', '11:15'), conflictAction: 'overlap' });
  const added = recurrence.applyLessonEdit(schedule, options);
  assert.equal(added.schedule[0].week2.filter(Boolean).length, 4);
  schedule.schedule[0].week2[2] = custom('10:09', '11:00');
  assert.equal(recurrence.applyLessonEdit(schedule, { ...options, preview: true }).timeFull, true);
  assert.equal(recurrence.applyLessonEdit(schedule, options), schedule);
  const currentOnly = recurrence.applyLessonEdit(schedule, { ...options, selection: { mode: 'selected', weeks: [1] } });
  assert.equal(currentOnly.schedule[0].week1.length, 1);
  assert.equal(currentOnly.schedule[0].week2.filter(Boolean).length, 3);
});

test('editing class details keeps every class in a full or previously overfilled slot', () => {
  for (const count of [3, 4]) {
    const schedule = slotSchedule();
    schedule.schedule[0].week1 = Array.from({ length: count }, (_, i) => ({
      subjectId: 'lab' + i, timeMode: 'slot', slotNumber: 3,
    }));
    const options = batchOptions({ lessonIndex: 0, editScope: 'week', slotNumbers: [3], conflictActions: { 3: 'overlap' } });
    assert.equal(recurrence.applyLessonEdit(schedule, { ...options, preview: true }).timeFull, false);
    const edited = recurrence.applyLessonEdit(schedule, options);
    assert.equal(edited.schedule[0].week1.length, count);
    assert.equal(edited.schedule[0].week1.find(item => item.subjectId === 'math').room, '203');
  }
});

test('remaps Tuesday task links with missing or invalid day indexes using their dates', () => {
  const schedule = slotSchedule();
  schedule.schedule[1].week1 = [{ subjectId: 'math', timeMode: 'slot', slotNumber: 2 }];
  schedule.tasks = [null, '', undefined, 7, '1'].map(dayIndex => ({
    lessonRef: { scheduleId: schedule.id, dayIndex, date: '2026-09-22', weekKey: 'week1', lessonIndex: 0 },
  }));
  const edited = recurrence.applyLessonRecurrence(schedule, {
    dayIndex: 1, weekNumber: 1, lessonIndex: null,
    lesson: { subjectId: 'physics', timeMode: 'slot', slotNumber: 1 },
    selection: { mode: 'selected', weeks: [1] },
  });

  assert.equal(edited.schedule[1].week1[1].subjectId, 'math');
  assert.deepEqual(edited.tasks.map(task => task.lessonRef.lessonIndex), [1, 1, 1, 1, 1]);
});

test('editing only one cycle week forks its series, leaves other weeks and keeps task links', () => {
  const schedule = recurrence.applyLessonSlotSelection(slotSchedule(), batchOptions({ slotNumbers: [3] }));
  const selection = schedule.schedule[0].week1[0].recurrence;
  schedule.tasks = [1, 2].map(week => ({ id: `task-${week}`, lessonRef: {
    scheduleId: schedule.id, dayIndex: 0, weekKey: `week${week}`, lessonIndex: 0, seriesId: selection.id, subjectId: 'math',
  } }));
  const before = JSON.stringify(schedule);
  const result = recurrence.applyLessonEdit(schedule, batchOptions({ lessonIndex: 0, slotNumbers: [3],
    editScope: 'week', editId: 'week-one', selection, previousSelection: selection,
    lesson: { subjectId: 'math', timeMode: 'slot', slotNumber: 3, room: '305' },
  }));
  assert.equal(result.schedule[0].week1[0].room, '305');
  assert.equal(result.schedule[0].week1[0].recurrence.id, 'week-one');
  assert.equal(result.schedule[0].week2[0].room, '203');
  assert.equal(result.schedule[0].week2[0].recurrence.id, selection.id);
  assert.deepEqual(result.schedule[0].week2[0].recurrence.weeks, [2]);
  assert.equal(result.tasks[0].lessonRef.seriesId, 'week-one');
  assert.equal(result.tasks[1].lessonRef.seriesId, selection.id);
  assert.equal(JSON.stringify(schedule), before);
});

test('changing a series time preserves the other weeks’ untouched details', () => {
  const schedule = slotSchedule();
  const selection = { id: 'math-series', mode: 'all', weeks: [1, 2] };
  schedule.schedule[0] = { week1: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1, room: '203', recurrence: selection }],
    week2: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1, room: '305', recurrence: selection }] };
  const result = recurrence.applyLessonEdit(schedule, batchOptions({ lessonIndex: 0, slotNumbers: [3], editScope: 'series',
    lesson: { subjectId: 'math', timeMode: 'slot', slotNumber: 3, room: '203' }, selection, previousSelection: selection, unchangedFields: ['room'] }));
  assert.deepEqual([result.schedule[0].week1[0].slotNumber, result.schedule[0].week2[0].slotNumber], [3, 3]);
  assert.deepEqual([result.schedule[0].week1[0].room, result.schedule[0].week2[0].room], ['203', '305']);
});

test('editing the whole series changes its selected weeks without adding classes in other weeks', () => {
  const schedule = recurrence.applyLessonSlotSelection({ ...slotSchedule(), repeat: 4 }, batchOptions({ slotNumbers: [3], selection: { mode: 'selected', weeks: [1, 3] } }));
  const selection = schedule.schedule[0].week1[0].recurrence;
  const result = recurrence.applyLessonEdit(schedule, batchOptions({ lessonIndex: 0, slotNumbers: [3],
    editScope: 'series', selection, previousSelection: selection,
    lesson: { subjectId: 'math', timeMode: 'slot', slotNumber: 3, room: '305' },
  }));
  assert.equal(result.schedule[0].week1[0].room, '305');
  assert.equal(result.schedule[0].week3[0].room, '305');
  assert.deepEqual(result.schedule[0].week2, []);
  assert.deepEqual(result.schedule[0].week4, []);
});

test('legacy weekly copies can be edited for one week or deleted as a series without deleting another period', () => {
  const schedule = slotSchedule();
  for (const week of ['week1', 'week2']) schedule.schedule[0][week] = [
    { subjectId: 'math', timeMode: 'slot', slotNumber: 1, room: '203' },
    { subjectId: 'math', timeMode: 'slot', slotNumber: 2, room: '203' },
  ];
  const context = recurrence.getLessonSeriesContext(schedule, 0, 1, 0);
  assert.deepEqual(context.selection.weeks, [1, 2]);
  const edited = recurrence.applyLessonEdit(schedule, batchOptions({ lessonIndex: 0, slotNumbers: [1], editScope: 'week', editId: 'edited',
    selection: context.selection, previousSelection: context.selection,
    lesson: { subjectId: 'math', timeMode: 'slot', slotNumber: 1, room: '305' },
  }));
  assert.equal(edited.schedule[0].week1[0].room, '305');
  assert.equal(edited.schedule[0].week2[0].room, '203');
  const deleted = recurrence.deleteLessonRecurrence(schedule, { dayIndex: 0, weekNumber: 1, lessonIndex: 0, scope: 'series' });
  assert.deepEqual(deleted.schedule[0].week1.map(item => item.slotNumber), [2]);
  assert.deepEqual(deleted.schedule[0].week2.map(item => item.slotNumber), [2]);
});

test('an unapproved conflict cannot leave behind a split series', () => {
  const schedule = recurrence.applyLessonSlotSelection(slotSchedule(), batchOptions({ slotNumbers: [1] }));
  schedule.schedule[0].week1.push({ subjectId: 'physics', timeMode: 'slot', slotNumber: 2 });
  const selection = schedule.schedule[0].week1[0].recurrence;
  assert.equal(recurrence.applyLessonEdit(schedule, batchOptions({ lessonIndex: 0, slotNumbers: [2], editScope: 'week', editId: 'split',
    selection, previousSelection: selection, lesson: { subjectId: 'math', timeMode: 'slot', slotNumber: 2 },
  })), schedule);
});

test('editing an existing override keeps the covered weekly class without another replacement prompt', () => {
  const weekly = recurrence.applyLessonSlotSelection(slotSchedule(), batchOptions({ slotNumbers: [1] }));
  const schedule = recurrence.applyLessonRecurrence(weekly, {
    dayIndex: 0, weekNumber: 1, lessonIndex: null,
    lesson: { subjectId: 'physics', timeMode: 'slot', slotNumber: 1 },
    selection: { mode: 'selected', weeks: [1] },
  });
  const selection = schedule.schedule[0].week1[0].recurrence;
  const options = batchOptions({ lessonIndex: 0, slotNumbers: [1], editScope: 'week', editId: 'split', selection, previousSelection: selection,
    lesson: { subjectId: 'physics', timeMode: 'slot', slotNumber: 1, room: '305' },
  });
  assert.deepEqual(recurrence.applyLessonEdit(schedule, { ...options, preview: true }).conflicts, []);
  const edited = recurrence.applyLessonEdit(schedule, options);
  assert.equal(edited.schedule[0].week1[0].room, '305');
  assert.equal(edited.schedule[0].week2[0].subjectId, 'math');
  const restored = recurrence.deleteLessonRecurrence(edited, { dayIndex: 0, weekNumber: 1, lessonIndex: 0, scope: 'occurrence' });
  assert.equal(restored.schedule[0].week1[0].subjectId, 'math');
});

test('multiple slots create separate weekly series without changing the lesson data format', () => {
  const schedule = slotSchedule();
  const before = JSON.stringify(schedule);
  const result = recurrence.applyLessonSlotSelection(schedule, batchOptions());
  for (const week of ['week1', 'week2']) {
    assert.deepEqual(result.schedule[0][week].map(item => item.slotNumber), [1, 3]);
    assert.ok(result.schedule[0][week].every(item => item.room === '203' && !('slotNumbers' in item)));
  }
  const [first, third] = result.schedule[0].week1;
  assert.notEqual(first.recurrence.id, third.recurrence.id);
  assert.equal(first.recurrence.id, result.schedule[0].week2[0].recurrence.id);
  assert.equal(third.recurrence.id, result.schedule[0].week2[1].recurrence.id);
  assert.equal(JSON.stringify(schedule), before);
});

test('editing a class and adding another slot retains the original series and task link', () => {
  const schedule = recurrence.applyLessonSlotSelection(slotSchedule(), batchOptions({ slotNumbers: [3] }));
  const original = schedule.schedule[0].week1[0];
  schedule.tasks = [{ id: 'task', lessonRef: { scheduleId: schedule.id, date: '2026-11-23', dayIndex: 0, weekKey: 'week1', lessonIndex: 0, subjectId: 'math', seriesId: original.recurrence.id } }];
  const result = recurrence.applyLessonSlotSelection(schedule, batchOptions({
    lessonIndex: 0, slotNumbers: [3, 1],
    selection: original.recurrence, previousSelection: original.recurrence,
  }));
  assert.equal(result.schedule[0].week1[1].recurrence.id, original.recurrence.id);
  assert.equal(result.tasks[0].lessonRef.seriesId, original.recurrence.id);
  assert.equal(result.tasks[0].lessonRef.lessonIndex, 1);
  const edited = recurrence.applyLessonRecurrence(result, {
    dayIndex: 0, weekNumber: 1, lessonIndex: 1,
    lesson: { ...result.schedule[0].week1[1], room: '305' },
    selection: original.recurrence, previousSelection: original.recurrence,
  });
  assert.deepEqual(edited.schedule[0].week1.map(item => item.room), ['203', '305']);
});

test('an unconfirmed occupied slot blocks the entire selection and replacement affects only selected weeks', () => {
  const schedule = recurrence.applyLessonSlotSelection(slotSchedule(), batchOptions({ slotNumbers: [2] }));
  const options = batchOptions({ slotNumbers: [1, 2], lesson: { subjectId: 'physics', timeMode: 'slot' }, selection: { mode: 'selected', weeks: [2] } });
  assert.equal(recurrence.applyLessonSlotSelection(schedule, options), schedule);
  const result = recurrence.applyLessonSlotSelection(schedule, { ...options, conflictActions: { 2: 'replace' } });
  assert.deepEqual(result.schedule[0].week1.map(item => item.subjectId), ['math']);
  assert.deepEqual(result.schedule[0].week2.map(item => [item.subjectId, item.slotNumber]), [['physics', 1], ['physics', 2]]);
});

test('a class placed beside another one keeps both, in every selected week', () => {
  const schedule = recurrence.applyLessonSlotSelection(slotSchedule(), batchOptions({ slotNumbers: [2] }));
  const options = batchOptions({ slotNumbers: [1, 2], lesson: { subjectId: 'physics', timeMode: 'slot' }, selection: { mode: 'selected', weeks: [2] } });
  const result = recurrence.applyLessonSlotSelection(schedule, { ...options, conflictActions: { 2: 'overlap' } });
  assert.deepEqual(result.schedule[0].week1.map(item => item.subjectId), ['math']);
  assert.deepEqual(result.schedule[0].week2.map(item => [item.subjectId, item.slotNumber]).sort(), [['math', 2], ['physics', 1], ['physics', 2]]);
});

test('empty, missing and invalid slots cannot partially save a batch', () => {
  const schedule = slotSchedule();
  for (const slotNumbers of [[], [1, 0], [1, 5], [1, NaN]]) {
    assert.equal(recurrence.applyLessonSlotSelection(schedule, batchOptions({ slotNumbers })), schedule);
  }
});

test('swapping is available for one selected slot and cannot move a conflict into another selected slot', () => {
  const schedule = recurrence.applyLessonSlotSelection(slotSchedule(), batchOptions({ slotNumbers: [2] }));
  const options = batchOptions({ slotNumbers: [2], lesson: { subjectId: 'physics', timeMode: 'slot' },
    conflictActions: { 2: 'swap' }, swapTiming: { timeMode: 'slot', slotNumber: 1 } });
  assert.equal(recurrence.applyLessonSlotSelection(schedule, { ...options, slotNumbers: [2, 1] }), schedule);
  const result = recurrence.applyLessonSlotSelection(schedule, options);
  assert.deepEqual(result.schedule[0].week1.map(item => [item.subjectId, item.slotNumber]), [['math', 1], ['physics', 2]]);
});

test("new lessons repeat every week by default", () => {
  const schedule = createSchedule();
  const selection = recurrence.getLessonRecurrenceSelection(
    schedule,
    0,
    1,
    { index: null, data: {} },
  );

  assert.equal(selection.mode, "all");
  assert.deepEqual(selection.weeks, [1, 2]);
});

test("recognizes matching legacy duplicates as one weekly series", () => {
  const schedule = createSchedule();
  schedule.schedule[0].week1 = [lesson("math")];
  schedule.schedule[0].week2 = [lesson("math")];

  const selection = recurrence.getLessonRecurrenceSelection(
    schedule,
    0,
    1,
    { index: 0, data: schedule.schedule[0].week1[0] },
  );

  assert.equal(selection.mode, "all");
  assert.deepEqual(selection.weeks, [1, 2]);
});

test("saves one weekly lesson into every cycle week with one series id", () => {
  const schedule = createSchedule();
  const result = recurrence.applyLessonRecurrence(schedule, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: null,
    lesson: lesson("math"),
    selection: { mode: "all", weeks: [1, 2] },
    previousSelection: { mode: "all", weeks: [1, 2] },
  });

  assert.equal(result.schedule[0].week1.length, 1);
  assert.equal(result.schedule[0].week2.length, 1);
  const firstId = result.schedule[0].week1[0].recurrence.id;
  assert.ok(firstId);
  assert.equal(result.schedule[0].week2[0].recurrence.id, firstId);
  assert.equal(result.schedule[0].week1[0].recurrence.mode, "all");
});

test("a selected-week lesson overrides a weekly lesson and restores it when deleted", () => {
  const schedule = createSchedule();
  const withWeekly = recurrence.applyLessonRecurrence(schedule, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: null,
    lesson: lesson("math"),
    selection: { mode: "all", weeks: [1, 2] },
    previousSelection: { mode: "all", weeks: [1, 2] },
  });
  const weeklyId = withWeekly.schedule[0].week1[0].recurrence.id;

  const withOverride = recurrence.applyLessonRecurrence(withWeekly, {
    dayIndex: 0,
    weekNumber: 2,
    lessonIndex: null,
    lesson: lesson("physics"),
    selection: { mode: "selected", weeks: [2] },
    previousSelection: { mode: "selected", weeks: [2] },
  });

  assert.equal(withOverride.schedule[0].week1[0].subjectId, "math");
  assert.equal(withOverride.schedule[0].week2.length, 1);
  assert.equal(withOverride.schedule[0].week2[0].subjectId, "physics");
  assert.deepEqual(withOverride.schedule[0].week2[0].recurrence.overrides, [weeklyId]);

  const restored = recurrence.deleteLessonRecurrence(withOverride, {
    dayIndex: 0,
    weekNumber: 2,
    lessonIndex: 0,
    scope: "series",
  });

  assert.equal(restored.schedule[0].week2.length, 1);
  assert.equal(restored.schedule[0].week2[0].subjectId, "math");
  assert.equal(restored.schedule[0].week2[0].recurrence.id, weeklyId);
});

test("editing a weekly series updates every visible member without removing an override", () => {
  const schedule = createSchedule();
  const withWeekly = recurrence.applyLessonRecurrence(schedule, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: null,
    lesson: lesson("math"),
    selection: { mode: "all", weeks: [1, 2] },
    previousSelection: { mode: "all", weeks: [1, 2] },
  });
  const weeklyId = withWeekly.schedule[0].week1[0].recurrence.id;
  const withOverride = recurrence.applyLessonRecurrence(withWeekly, {
    dayIndex: 0,
    weekNumber: 2,
    lessonIndex: null,
    lesson: lesson("physics"),
    selection: { mode: "selected", weeks: [2] },
    previousSelection: { mode: "selected", weeks: [2] },
  });

  const edited = recurrence.applyLessonRecurrence(withOverride, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: 0,
    lesson: { ...lesson("math"), room: "204" },
    selection: { id: weeklyId, mode: "all", weeks: [1, 2] },
    previousSelection: { id: weeklyId, mode: "all", weeks: [1, 2] },
  });

  assert.equal(edited.schedule[0].week1[0].room, "204");
  assert.equal(edited.schedule[0].week2.length, 1);
  assert.equal(edited.schedule[0].week2[0].subjectId, "physics");
  assert.ok(edited.schedule[0].week2[0].recurrence.overrides.includes(weeklyId));
});

test("deleting one occurrence narrows the remaining series weeks", () => {
  const schedule = createSchedule();
  const recurring = recurrence.applyLessonRecurrence(schedule, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: null,
    lesson: lesson("math"),
    selection: { mode: "all", weeks: [1, 2] },
    previousSelection: { mode: "all", weeks: [1, 2] },
  });

  const result = recurrence.deleteLessonRecurrence(recurring, {
    dayIndex: 0,
    weekNumber: 2,
    lessonIndex: 0,
    scope: "occurrence",
  });

  assert.equal(result.schedule[0].week2.length, 0);
  assert.equal(result.schedule[0].week1[0].recurrence.mode, "selected");
  assert.deepEqual(result.schedule[0].week1[0].recurrence.weeks, [1]);
});
test("moving an override restores the weekly lesson in its original slot", () => {
  const schedule = createSchedule();
  const withWeekly = recurrence.applyLessonRecurrence(schedule, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: null,
    lesson: lesson("math"),
    selection: { mode: "all", weeks: [1, 2] },
    previousSelection: { mode: "all", weeks: [1, 2] },
  });
  const withOverride = recurrence.applyLessonRecurrence(withWeekly, {
    dayIndex: 0,
    weekNumber: 2,
    lessonIndex: null,
    lesson: lesson("physics"),
    selection: { mode: "selected", weeks: [2] },
    previousSelection: { mode: "selected", weeks: [2] },
  });
  const override = withOverride.schedule[0].week2[0];

  const moved = recurrence.applyLessonRecurrence(withOverride, {
    dayIndex: 0,
    weekNumber: 2,
    lessonIndex: 0,
    lesson: lesson("physics", "10:00", "11:20"),
    selection: { ...override.recurrence },
    previousSelection: { ...override.recurrence },
  });

  assert.deepEqual(
    moved.schedule[0].week2.map((item) => item.subjectId),
    ["math", "physics"],
  );
  assert.equal(moved.schedule[0].week2[1].recurrence.overrides, undefined);
});

test("moving the weekly series clears a stale override marker", () => {
  const schedule = createSchedule();
  const withWeekly = recurrence.applyLessonRecurrence(schedule, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: null,
    lesson: lesson("math"),
    selection: { mode: "all", weeks: [1, 2] },
    previousSelection: { mode: "all", weeks: [1, 2] },
  });
  const weeklyId = withWeekly.schedule[0].week1[0].recurrence.id;
  const withOverride = recurrence.applyLessonRecurrence(withWeekly, {
    dayIndex: 0,
    weekNumber: 2,
    lessonIndex: null,
    lesson: lesson("physics"),
    selection: { mode: "selected", weeks: [2] },
    previousSelection: { mode: "selected", weeks: [2] },
  });

  const moved = recurrence.applyLessonRecurrence(withOverride, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: 0,
    lesson: lesson("math", "10:00", "11:20"),
    selection: { id: weeklyId, mode: "all", weeks: [1, 2] },
    previousSelection: { id: weeklyId, mode: "all", weeks: [1, 2] },
  });

  assert.deepEqual(
    moved.schedule[0].week2.map((item) => item.subjectId),
    ["physics", "math"],
  );
  assert.equal(moved.schedule[0].week2[0].recurrence.overrides, undefined);
});

test("supports selected overrides in a four-week schedule", () => {
  const schedule = createSchedule(4);
  const withWeekly = recurrence.applyLessonRecurrence(schedule, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: null,
    lesson: lesson("math"),
    selection: { mode: "all", weeks: [1, 2, 3, 4] },
    previousSelection: { mode: "all", weeks: [1, 2, 3, 4] },
  });
  const weeklyId = withWeekly.schedule[0].week1[0].recurrence.id;

  const withOverride = recurrence.applyLessonRecurrence(withWeekly, {
    dayIndex: 0,
    weekNumber: 2,
    lessonIndex: null,
    lesson: lesson("physics"),
    selection: { mode: "selected", weeks: [2, 4] },
    previousSelection: { mode: "selected", weeks: [2, 4] },
  });

  assert.deepEqual(
    [1, 2, 3, 4].map((week) => withOverride.schedule[0][`week${week}`][0].subjectId),
    ["math", "physics", "math", "physics"],
  );
  assert.deepEqual(withOverride.schedule[0].week2[0].recurrence.overrides, [weeklyId]);
  assert.deepEqual(withOverride.schedule[0].week4[0].recurrence.overrides, [weeklyId]);

  const edited = recurrence.applyLessonRecurrence(withOverride, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: 0,
    lesson: { ...lesson("math"), room: "204" },
    selection: { id: weeklyId, mode: "all", weeks: [1, 2, 3, 4] },
    previousSelection: { id: weeklyId, mode: "all", weeks: [1, 2, 3, 4] },
  });

  assert.equal(edited.schedule[0].week1[0].room, "204");
  assert.equal(edited.schedule[0].week3[0].room, "204");
  assert.equal(edited.schedule[0].week2[0].subjectId, "physics");
  assert.equal(edited.schedule[0].week4[0].subjectId, "physics");
});

test("expanding the cycle carries weekly series into new weeks", () => {
  const schedule = createSchedule(2);
  const recurring = recurrence.applyLessonRecurrence(schedule, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: null,
    lesson: lesson("math"),
    selection: { mode: "all", weeks: [1, 2] },
    previousSelection: { mode: "all", weeks: [1, 2] },
  });

  const result = recurrence.reconcileScheduleRepeat(
    { ...recurring, repeat: 4 },
    2,
  );

  assert.deepEqual(
    [1, 2, 3, 4].map((week) => result.schedule[0][`week${week}`][0].subjectId),
    ["math", "math", "math", "math"],
  );
  assert.deepEqual(result.schedule[0].week4[0].recurrence.weeks, [1, 2, 3, 4]);
});

test("shrinking the cycle removes stale weeks and narrows selected series", () => {
  const schedule = createSchedule(4);
  const selected = recurrence.applyLessonRecurrence(schedule, {
    dayIndex: 0,
    weekNumber: 2,
    lessonIndex: null,
    lesson: lesson("physics"),
    selection: { mode: "selected", weeks: [2, 4] },
    previousSelection: { mode: "selected", weeks: [2, 4] },
  });
  selected.tasks = [{
    id: "week-4-task",
    lessonRef: {
      scheduleId: selected.id,
      dayIndex: 0,
      weekKey: "week4",
      lessonIndex: 0,
      seriesId: selected.schedule[0].week4[0].recurrence.id,
    },
  }];

  const result = recurrence.reconcileScheduleRepeat(
    { ...selected, repeat: 2 },
    4,
  );

  assert.deepEqual(Object.keys(result.schedule[0]), ["week1", "week2"]);
  assert.deepEqual(result.schedule[0].week2[0].recurrence.weeks, [2]);
  assert.equal(result.tasks[0].lessonRef, undefined);
});

test("upgrades legacy primitive duplicates to one series without losing task links", () => {
  const schedule = createSchedule();
  schedule.schedule[0].week1 = ["math"];
  schedule.schedule[0].week2 = ["math"];
  schedule.tasks = [{
    id: "legacy-task",
    lessonRef: {
      scheduleId: schedule.id,
      dayIndex: 0,
      weekKey: "week2",
      lessonIndex: 0,
    },
  }];
  const editorLesson = { index: 0, subjectId: "math", data: {} };
  const selection = recurrence.getLessonRecurrenceSelection(schedule, 0, 1, editorLesson);

  assert.equal(selection.mode, "all");
  assert.deepEqual(selection.weeks, [1, 2]);

  const result = recurrence.applyLessonRecurrence(schedule, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: 0,
    lesson: { ...lesson("math"), room: "204" },
    selection,
    previousSelection: selection,
  });

  const seriesId = result.schedule[0].week1[0].recurrence.id;
  assert.equal(result.schedule[0].week2[0].recurrence.id, seriesId);
  assert.equal(result.tasks[0].lessonRef.seriesId, seriesId);
  assert.equal(result.tasks[0].lessonRef.lessonIndex, 0);
});

test("editing one legacy slot preserves a second identical slot", () => {
  const schedule = createSchedule();
  schedule.schedule[0].week1 = [lesson("math"), lesson("math")];
  schedule.schedule[0].week2 = [lesson("math"), lesson("math")];
  const editorLesson = { index: 0, subjectId: "math", data: schedule.schedule[0].week1[0] };
  const selection = recurrence.getLessonRecurrenceSelection(schedule, 0, 1, editorLesson);

  const result = recurrence.applyLessonRecurrence(schedule, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: 0,
    lesson: { ...lesson("math"), room: "204" },
    selection,
    previousSelection: selection,
  });

  ["week1", "week2"].forEach((weekKey) => {
    assert.equal(result.schedule[0][weekKey].length, 2);
    assert.equal(
      result.schedule[0][weekKey].filter((item) => item.room === "204").length,
      1,
    );
  });
});

test("a legacy weekly override preserves task links outside the replaced week", () => {
  const schedule = createSchedule();
  schedule.schedule[0].week1 = [lesson("math")];
  schedule.schedule[0].week2 = [lesson("math")];
  schedule.tasks = [
    {
      id: "week-1-task",
      lessonRef: {
        scheduleId: schedule.id,
        dayIndex: 0,
        weekKey: "week1",
        lessonIndex: 0,
      },
    },
    {
      id: "week-2-task",
      lessonRef: {
        scheduleId: schedule.id,
        dayIndex: 0,
        weekKey: "week2",
        lessonIndex: 0,
      },
    },
  ];

  const result = recurrence.applyLessonRecurrence(schedule, {
    dayIndex: 0,
    weekNumber: 2,
    lessonIndex: null,
    lesson: lesson("physics"),
    selection: { mode: "selected", weeks: [2] },
    previousSelection: { mode: "selected", weeks: [2] },
  });

  assert.equal(result.schedule[0].week1[0].subjectId, "math");
  assert.ok(result.tasks[0].lessonRef.seriesId);
  assert.equal(result.tasks[0].lessonRef.lessonIndex, 0);
  assert.equal(result.tasks[1].lessonRef, undefined);
});

test("caps malformed repeat counts at twelve weeks", () => {
  const schedule = createSchedule(12);
  schedule.repeat = 99;
  const selection = recurrence.getLessonRecurrenceSelection(
    schedule,
    0,
    1,
    { index: null, data: {} },
  );

  assert.equal(selection.weeks.length, 12);
  assert.equal(selection.weeks.at(-1), 12);
});

test("different series at the same occurrence index are not the same task reference", () => {
  const base = {
    scheduleId: "schedule-1",
    date: "2026-09-21",
    weekKey: "week2",
    dayIndex: 0,
    lessonIndex: 0,
  };

  assert.equal(taskLessonLinking.areLessonRefsSame(
    { ...base, seriesId: "series-a" },
    { ...base, seriesId: "series-b" },
  ), false);
  assert.equal(taskLessonLinking.areLessonRefsSame(
    { ...base, seriesId: "series-a" },
    { ...base, seriesId: "series-a", lessonIndex: 3 },
  ), true);
  assert.equal(taskLessonLinking.areLessonRefsSame(
    base,
    { ...base, seriesId: "series-a" },
  ), true);
});


test('task lesson times follow slot changes after persistence without changing the task content', () => {
  const schedule = { ...slotSchedule(), starting_week: '2026-11-02T00:00:00',
    schedule: [{ week1: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }], week2: [] }],
    tasks: [{ id: 'task', text: 'Зробити вправу', completed: false, lessonRef: { scheduleId: 'schedule-1', subjectId: 'math',
      date: '2026-11-02', weekKey: 'week1', dayIndex: 0, lessonIndex: 0, start: '08:30', end: '09:15' } }],
  };
  const original = JSON.stringify(schedule);
  const changed = JSON.parse(JSON.stringify({ ...schedule, start_time: '09:01', slotDurations: [90, 45] }));
  const result = taskLessonLinking.refreshScheduleTaskRefs(changed);
  assert.equal(result.tasks[0].lessonRef.start, '09:01');
  assert.equal(result.tasks[0].lessonRef.end, '10:31');
  assert.equal(result.tasks[0].text, 'Зробити вправу');
  assert.equal(result.tasks[0].completed, false);
  assert.equal(JSON.stringify(schedule), original);
  assert.equal(taskLessonLinking.refreshScheduleTaskRefs(result), result);
  assert.equal(taskLessonLinking.refreshTaskLessonRef(changed, { text: 'Date only', lessonRef: { scheduleId: changed.id, date: '2026-11-02' } }).text, 'Date only');
  const foreign = { ...schedule.tasks[0], lessonRef: { ...schedule.tasks[0].lessonRef, scheduleId: 'other' } };
  assert.equal(taskLessonLinking.refreshTaskLessonRef(changed, foreign), foreign);
});

test('narrowing a two-week series to week 1 does not overwrite an unrelated week-2 class at the destination slot', () => {
  const base = slotSchedule();
  base.schedule[0].week1 = [
    { subjectId: 'math', timeMode: 'slot', slotNumber: 1, room: '101', recurrence: { id: 'series-a', mode: 'selected', weeks: [1, 2] } },
  ];
  base.schedule[0].week2 = [
    { subjectId: 'math', timeMode: 'slot', slotNumber: 1, room: '102', recurrence: { id: 'series-a', mode: 'selected', weeks: [1, 2] } },
    { subjectId: 'math', timeMode: 'slot', slotNumber: 2, room: '205', recurrence: { id: 'series-b', mode: 'selected', weeks: [2] } },
  ];
  const edited = recurrence.applyLessonEdit(base, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: 0,
    lesson: { subjectId: 'math', timeMode: 'slot', slotNumber: 2, room: '101' },
    selection: { id: 'series-a', mode: 'selected', weeks: [1] },
    previousSelection: { id: 'series-a', mode: 'selected', weeks: [1, 2] },
    slotNumbers: [2],
    editScope: 'series',
    unchangedFields: ['room'],
  });
  assert.equal(edited.schedule[0].week1[0].room, '101');
  assert.equal(edited.schedule[0].week1[0].slotNumber, 2);
  assert.equal(edited.schedule[0].week2.length, 1);
  assert.equal(edited.schedule[0].week2[0].recurrence.id, 'series-b');
  assert.equal(edited.schedule[0].week2[0].room, '205', 'unrelated week-2 class keeps its own room');
});

test('swapping one occurrence of a multi-week series preserves its linked task and updates seriesId', () => {
  const base = slotSchedule();
  base.schedule[0].week1 = [
    { subjectId: 'math', timeMode: 'slot', slotNumber: 1, recurrence: { id: 'series-a', mode: 'selected', weeks: [1] } },
    { subjectId: 'physics', timeMode: 'slot', slotNumber: 2, recurrence: { id: 'series-b', mode: 'selected', weeks: [1, 2] } },
  ];
  base.schedule[0].week2 = [
    { subjectId: 'physics', timeMode: 'slot', slotNumber: 2, recurrence: { id: 'series-b', mode: 'selected', weeks: [1, 2] } },
  ];
  base.tasks = [
    {
      id: 'task-physics',
      text: 'Lab report',
      lessonRef: { scheduleId: 'schedule-1', dayIndex: 0, weekKey: 'week1', lessonIndex: 1, seriesId: 'series-b' },
    },
  ];
  const swapped = recurrence.applyLessonRecurrence(base, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: 0,
    lesson: { subjectId: 'math', timeMode: 'slot', slotNumber: 2 },
    selection: { id: 'series-a', mode: 'selected', weeks: [1] },
    previousSelection: { id: 'series-a', mode: 'selected', weeks: [1] },
    conflictAction: 'swap',
    swapTiming: { timeMode: 'slot', slotNumber: 1 },
  });
  const swappedPhysics = swapped.schedule[0].week1.find((item) => item.subjectId === 'physics');
  assert.ok(swappedPhysics);
  assert.equal(swappedPhysics.slotNumber, 1);
  assert.notEqual(swappedPhysics.recurrence.id, 'series-b');
  assert.ok(swapped.tasks[0].lessonRef, 'linked task must not lose its lessonRef on swap');
  assert.equal(swapped.tasks[0].lessonRef.seriesId, swappedPhysics.recurrence.id);
  assert.equal(swapped.schedule[0].week1[swapped.tasks[0].lessonRef.lessonIndex], swappedPhysics);
});

test('conflict preview, swap, replace, and override stay exact with many lessons on one day', () => {
  const slotCount = 24;
  const schedule = {
    ...createSchedule(2),
    start_time: '07:00',
    duration: 30,
    slotDurations: Array.from({ length: slotCount }, () => 30),
    breaks: Array.from({ length: slotCount - 1 }, () => 5),
  };
  const makeSeries = (index) => ({ id: `series-${index}`, mode: 'all', weeks: [1, 2] });
  const denseDay = Array.from({ length: 20 }, (_, index) => ({
    subjectId: `sub-${index + 1}`,
    timeMode: 'slot',
    slotNumber: index + 1,
    recurrence: makeSeries(index + 1),
  }));
  schedule.schedule[0].week1 = denseDay.map((item) => ({ ...item }));
  schedule.schedule[0].week2 = denseDay.map((item) => ({ ...item }));
  schedule.tasks = [
    {
      id: 'task-slot-10',
      lessonRef: { scheduleId: schedule.id, dayIndex: 0, weekKey: 'week1', lessonIndex: 9, seriesId: 'series-10' },
    },
    {
      id: 'task-slot-15',
      lessonRef: { scheduleId: schedule.id, dayIndex: 0, weekKey: 'week1', lessonIndex: 14, seriesId: 'series-15' },
    },
  ];

  // Preview single conflict on slot 10 with free swap target slot 22 vs occupied slot 5.
  const canSwapPreview = recurrence.applyLessonRecurrence(schedule, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: null,
    lesson: { subjectId: 'guest', timeMode: 'slot', slotNumber: 10 },
    selection: { mode: 'selected', weeks: [1] },
    swapTiming: { timeMode: 'slot', slotNumber: 22 },
    preview: true,
  });
  assert.equal(canSwapPreview.conflicts.length, 1);
  assert.equal(canSwapPreview.conflicts[0].lesson.subjectId, 'sub-10');
  assert.equal(canSwapPreview.canSwap, true);

  const blockedSwapPreview = recurrence.applyLessonRecurrence(schedule, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: null,
    lesson: { subjectId: 'guest', timeMode: 'slot', slotNumber: 10 },
    selection: { mode: 'selected', weeks: [1] },
    swapTiming: { timeMode: 'slot', slotNumber: 5 },
    preview: true,
  });
  assert.equal(blockedSwapPreview.conflicts.length, 1);
  assert.equal(blockedSwapPreview.canSwap, false);

  // Swap slot 10 to slot 22 and confirm series splitting, sorting, and task remapping.
  const swapped = recurrence.applyLessonRecurrence(schedule, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: null,
    lesson: { subjectId: 'guest', timeMode: 'slot', slotNumber: 10 },
    selection: { id: 'guest-series', mode: 'selected', weeks: [1] },
    conflictAction: 'swap',
    swapTiming: { timeMode: 'slot', slotNumber: 22 },
  });
  assert.equal(swapped.schedule[0].week1.length, 21);
  const movedSub10 = swapped.schedule[0].week1.find((item) => item.subjectId === 'sub-10');
  assert.equal(movedSub10.slotNumber, 22);
  assert.notEqual(movedSub10.recurrence.id, 'series-10');
  assert.equal(swapped.schedule[0].week1[swapped.tasks[0].lessonRef.lessonIndex], movedSub10);
  assert.equal(swapped.tasks[0].lessonRef.seriesId, movedSub10.recurrence.id);
  assert.equal(swapped.schedule[0].week1[swapped.tasks[1].lessonRef.lessonIndex].subjectId, 'sub-15');
  assert.deepEqual(swapped.schedule[0].week2.find((item) => item.subjectId === 'sub-10').recurrence.weeks, [2]);

  // Replace multiple overlapping slots at once with a long custom class (covers slots 3, 4, 5: 08:10-09:50).
  const replaced = recurrence.applyLessonRecurrence(schedule, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: null,
    lesson: { subjectId: 'workshop', timeMode: 'custom', startTime: '08:10', endTime: '09:50' },
    selection: { id: 'workshop-series', mode: 'selected', weeks: [1] },
    conflictAction: 'replace',
  });
  assert.equal(replaced.schedule[0].week1.length, 18);
  const workshop = replaced.schedule[0].week1.find((item) => item.subjectId === 'workshop');
  assert.deepEqual(workshop.recurrence.overrides, ['series-3', 'series-4', 'series-5']);
  assert.equal(replaced.schedule[0].week1[replaced.tasks[1].lessonRef.lessonIndex].subjectId, 'sub-15');

  // Default override mode on legacy unmaterialized dense day tags legacy conflicts and overrides them.
  const legacySchedule = {
    ...schedule,
    schedule: schedule.schedule.map((day, idx) => (idx === 0
      ? {
        week1: Array.from({ length: 16 }, (_, i) => ({ subjectId: `leg-${i + 1}` })),
        week2: Array.from({ length: 16 }, (_, i) => ({ subjectId: `leg-${i + 1}` })),
      }
      : day)),
  };
  const overridden = recurrence.applyLessonRecurrence(legacySchedule, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: null,
    lesson: { subjectId: 'override-slot-8', timeMode: 'slot', slotNumber: 8 },
    selection: { id: 'ov-8', mode: 'selected', weeks: [1] },
  });
  assert.equal(overridden.schedule[0].week1.length, 16);
  const placedOverride = overridden.schedule[0].week1.find((item) => item.subjectId === 'override-slot-8');
  assert.equal(placedOverride.recurrence.overrides.length, 1);
  const taggedWeek2 = overridden.schedule[0].week2[7];
  assert.equal(taggedWeek2.subjectId, 'leg-8');
  assert.equal(taggedWeek2.recurrence.id, placedOverride.recurrence.overrides[0]);
});

test("swapping two weekly classes across all weeks preserves the partner series when the cycle grows", () => {
  const schedule = createSchedule(2);
  schedule.schedule[0] = {
    week1: [
      { subjectId: "math", timeMode: "slot", slotNumber: 1, recurrence: { id: "math-all", mode: "all", weeks: [1, 2] } },
      { subjectId: "physics", timeMode: "slot", slotNumber: 2, recurrence: { id: "phys-all", mode: "all", weeks: [1, 2] } },
    ],
    week2: [
      { subjectId: "math", timeMode: "slot", slotNumber: 1, recurrence: { id: "math-all", mode: "all", weeks: [1, 2] } },
      { subjectId: "physics", timeMode: "slot", slotNumber: 2, recurrence: { id: "phys-all", mode: "all", weeks: [1, 2] } },
    ],
  };

  const swapped = recurrence.applyLessonRecurrence(schedule, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: 0,
    lesson: { subjectId: "math", timeMode: "slot", slotNumber: 2 },
    selection: { id: "math-all", mode: "all", weeks: [1, 2] },
    previousSelection: { id: "math-all", mode: "all", weeks: [1, 2] },
    conflictAction: "swap",
    swapTiming: { timeMode: "slot", slotNumber: 1 },
  });

  const expanded = recurrence.reconcileScheduleRepeat({ ...swapped, repeat: 3 }, 2);
  assert.deepEqual(
    expanded.schedule[0].week3.map((item) => [item.subjectId, item.slotNumber, item.recurrence.id, item.recurrence.mode]),
    [
      ["physics", 1, "phys-all", "all"],
      ["math", 2, "math-all", "all"],
    ],
  );
});
