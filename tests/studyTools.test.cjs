const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;
const compiled = new Map();
function load(relative, mocks = {}) {
  const file = path.resolve(__dirname, '../src', relative);
  const filename = fs.existsSync(file + '.jsx') ? file + '.jsx' : require.resolve(file);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name === 'expo-crypto') return { randomUUID };
    return name.startsWith('.') ? load(path.resolve(path.dirname(filename), name), mocks) : original(name);
  };
  if (!compiled.has(filename)) compiled.set(filename, babel.transformFileSync(filename).code);
  mod._compile(compiled.get(filename), filename);
  return mod.exports;
}

const now = new Date(2026, 11, 16, 12, 15).getTime();
const { taskDetails, savedTaskDetails, templateDraft, nextTaskDate, repeatTask } = load('utils/taskDetails');
const { focusShare, startFocus, changeFocus, currentFocusRun, focusPhase, focusArchive } = load('utils/focusTimer');
const { getTaskDeadline, buildTaskViewRows } = load('utils/taskViewFilter');
const { studyReport } = load('utils/studyReport');
const sample = {
  id: 'task', subjectId: 'db', text: 'Lab', updatedAt: 10, template: true,
  lessonRef: { date: '2026-12-16', start: '12:00' },
  subtasks: [{ id: 'step', title: 'Run', completed: true }], repeatDays: 7,
  priority: 'high', difficulty: 'hard', estimatedMinutes: 35, actualMinutes: 10,
  tags: ['group'], category: 'Lab', reminderMinutes: [15, 60],
};

function actionsFor(tasks, isPremium = true, schedule, global) {
  let data = { global, schedules: [{ id: 'school', ...schedule, tasks }] };
  const actions = load('hooks/useTaskActions', {
    react: { useCallback: callback => callback },
    '../context/ScheduleProvider': { useScheduleActions: () => ({ setData: update => { data = update(data); } }) },
    '../services/attachmentService': { normalizeAttachmentDraftList: value => value || [] },
  }).default({ isPremium });
  return { ...actions, tasks: () => data.schedules[0].tasks };
}

test('task details survive private backups, while templates lose progress and personal attachments', () => {
  const fields = taskDetails(sample);
  const { createScheduleBackup } = load('utils/scheduleValidation');
  const schedule = { id: 'school', name: 'Study', repeat: 1, schedule: [{}], subjects: [{ id: 'db', name: 'Databases' }],
    tasks: [{ ...sample, completed: true, completedAt: now - 100 }] };
  const backup = createScheduleBackup(schedule, now);
  assert.deepEqual(taskDetails(backup.tasks[0]), fields);
  assert.equal(backup.tasks[0].completedAt, now - 100);
  assert.deepEqual(savedTaskDetails({ ...sample, tags: 'group, , group', estimatedMinutes: '35',
    reminderMinutes: [-5, 60, 15, 60] }), fields);
  const draft = templateDraft({ ...sample, attachments: ['private'] });
  assert.equal(draft.subtasks[0].completed, false);
  for (const field of ['attachments', 'lessonRef', 'actualMinutes', 'id', 'template']) assert.equal(field in draft, false);
  assert.equal(nextTaskDate(schedule, sample, now).date, '2026-12-17');
});

test('assistant updates preserve task data, completion deadlines and the single repeat successor', () => {
  for (const premium of [true, false]) {
    const api = actionsFor([sample], premium);
    const edit = (time, changes, version = api.tasks()[0].updatedAt) => api.addTasks('school', [], [{
      id: sample.id, text: sample.text, updatedAt: time, previousUpdatedAt: version, changes,
    }]);
    assert.equal(edit(now, { priority: 'low', completed: true, estimatedMinutes: 80 }), true);
    const [finished] = api.tasks();
    assert.equal(finished.priority, 'low');
    assert.equal(finished.estimatedMinutes, 80);
    assert.equal(finished.completedAt, now);
    assert.equal(finished.completedDeadline, new Date(2026, 11, 16, 12).getTime());
    assert.equal(finished.subtasks, sample.subtasks);
    assert.equal(finished.lessonRef, sample.lessonRef);
    assert.equal(finished.difficulty, 'hard');
    assert.equal(edit(now + 1, { completed: false }, sample.updatedAt), false);
    assert.equal(edit(now + 1, { completed: false }), true);
    assert.equal(api.tasks()[0].completedAt, undefined);
    assert.equal(api.tasks()[0].completedDeadline, undefined);
    assert.equal(edit(now + 2, { completed: true }), true);
    assert.equal(api.tasks().length, premium ? 2 : 1);
    if (premium) assert.equal(api.tasks()[1].priority, 'low');
    assert.equal(edit(now + 3, { difficulty: 'easy' }), premium);
    assert.equal(api.tasks()[0].difficulty, premium ? 'easy' : 'hard');
  }
});

test('recurrence writes a single clean successor even after reopening, and stays off on Free', t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  for (const isPremium of [true, false]) {
    const api = actionsFor([sample], isPremium);
    const toggle = () => api.toggleCompleted({ task: sample, scheduleId: 'school' });
    toggle();
    assert.equal(api.tasks()[0].completedAt, now);
    toggle();
    assert.equal(api.tasks()[0].completedAt, undefined);
    toggle();
    assert.equal(api.tasks().length, isPremium ? 2 : 1);
    if (isPremium) {
      const [original, copy] = api.tasks();
      assert.equal(original.nextTaskId, copy.id);
      assert.equal(copy.lessonRef.date, '2026-12-23');
      assert.equal(copy.subtasks[0].completed, false);
      assert.equal(copy.actualMinutes, undefined);
      assert.equal(copy.createdAt, now);
    }
  }
});

test('missed repeats stay on their weekly cycle and follow a class moved to a different time', () => {
  const schedule = {
    id: 'school', repeat: 1, starting_week: '2026-12-14',
    schedule: [{}, {}, { week1: [
      { subjectId: 'db', timeMode: 'custom', startTime: '12:00', endTime: '13:00', recurrence: { id: 'lecture' } },
      { subjectId: 'db', timeMode: 'custom', startTime: '13:00', endTime: '14:00', recurrence: { id: 'lab' } },
    ] }],
  };
  const previous = { ...sample, lessonRef: { date: '2026-11-04', start: '12:00', seriesId: 'lab' } };
  const upcoming = repeatTask(schedule, previous, now, 'next').lessonRef;
  assert.equal(upcoming.date, '2026-12-16');
  assert.equal(upcoming.start, '13:00');
  assert.equal(upcoming.seriesId, 'lab');
  const atClassStart = new Date(2026, 11, 16, 13).getTime();
  const after = repeatTask(schedule, previous, atClassStart, 'other').lessonRef;
  assert.equal(after.date, '2026-12-23');
  assert.equal(after.seriesId, 'lab');
  const dated = { ...sample, repeatDays: 14, lessonRef: { date: '2026-11-04' } };
  assert.equal(repeatTask(schedule, dated, now, 'date').lessonRef.date, '2026-12-16');
  assert.equal(repeatTask(schedule, dated, now + 86400000, 'date').lessonRef.date, '2026-12-30');
});

test('bulk edits and completion use the current class and global week anchor', t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const schedule = { repeat: 2, schedule: [{}, {}, { week2: [
    { subjectId: 'db', timeMode: 'custom', startTime: '10:00', endTime: '11:00', recurrence: { id: 'lab' } },
  ] }] };
  const task = { ...sample, lessonRef: { ...sample.lessonRef, start: '14:00', seriesId: 'lab' } };
  const api = actionsFor([task], true, schedule, { starting_week: '2026-12-07' });
  const row = { scheduleId: 'school', task };
  const before = new Date(2026, 11, 16, 10).getTime();
  assert.equal(api.editTasks([row], (timetable, updated) => {
    assert.equal(timetable.starting_week, '2026-12-07');
    return getTaskDeadline(updated) === before ? { priority: 'normal' } : null;
  }), true);
  api.toggleCompleted(row);
  assert.equal(api.tasks()[0].completedDeadline, before);
});

test('restoring a private backup relinks a recurring task to its imported successor', () => {
  const { createScheduleBackup, sanitizeImportedSchedule } = load('utils/scheduleValidation');
  const schedule = {
    id: 'school', name: 'Study', repeat: 1, schedule: [{}], subjects: [{ id: 'db', name: 'Databases' }],
    tasks: [{ ...sample, nextTaskId: 'next', completed: true }, { ...sample, id: 'next' }],
  };
  const backup = createScheduleBackup(schedule, now);
  const restored = sanitizeImportedSchedule(backup, now);
  assert.notEqual(restored.tasks[1].id, 'next');
  assert.equal(restored.tasks[0].nextTaskId, restored.tasks[1].id);
  assert.equal(restored.tasks[1].nextTaskId, undefined);
});

test('bulk changes and assistant undo reject a stale batch without partial writes', () => {
  const other = { id: 'second', text: 'Quiz', updatedAt: 11 };
  const tasks = [sample, other];
  const rows = tasks.map(task => ({ scheduleId: 'school', task }));
  const api = actionsFor(tasks);
  const patch = () => ({ priority: 'low' });
  assert.equal(actionsFor(tasks, false).editTasks(rows, patch), false);
  assert.equal(api.editTasks([...rows, { scheduleId: 'missing', task: sample }], patch), false);
  assert.equal(api.tasks(), tasks);
  assert.equal(api.editTasks(rows, patch), true);
  assert.deepEqual(api.tasks().map(item => item.priority), ['low', 'low']);
  assert.equal(api.editTasks(rows, patch), false);
  assert.equal(api.undoTaskBatch('school', tasks), false);
  assert.equal(api.tasks().length, 2);
  assert.equal(api.undoTaskBatch('school', api.tasks()), true);
  assert.deepEqual(api.tasks(), []);
  assert.equal(actionsFor([{ ...sample, attachments: ['private'] }]).undoTaskBatch('school', [sample]), false);
});

test('urgency considers priority, time needed, completion and end-of-day deadlines', () => {
  const entries = [
    { ...sample, id: 'low', priority: 'low' },
    { ...sample, id: 'long', estimatedMinutes: 60 },
    { ...sample, id: 'done', completed: true, estimatedMinutes: 120 },
    sample,
  ].map(task => ({ task, scheduleId: 'school' }));
  assert.equal(getTaskDeadline({ lessonRef: { date: '2026-12-16' } }), new Date(2026, 11, 17).getTime());
  assert.equal(getTaskDeadline(sample), now - 15 * 60000);
  const rows = buildTaskViewRows(entries, { groupBy: 'none', sortBy: 'urgency' });
  assert.deepEqual(rows.map(row => row.entry.task.id), ['long', 'task', 'low', 'done']);
});

test('weekly report uses local calendar boundaries, counts timed completions and excludes missing timestamps', () => {
  const entries = [
    { ...sample, completed: true, completedAt: now },
    { ...sample, completed: true, completedAt: now - 7 * 86400000 },
    { ...sample, completed: true, updatedAt: now },
    sample,
    { ...sample, estimatedMinutes: 120, lessonRef: { date: '2026-12-19' } },
  ].map(task => ({ task, scheduleId: 'school' }));
  const report = studyReport(entries, [{ end: now, duration: 120000, scheduleId: 'school', subjectId: 'db' }], now);
  assert.equal(report.overdue, 1);
  assert.equal(report.late, 1);
  assert.equal(report.onTimeRate, 50);
  assert.equal(report.completedToday, 1);
  assert.equal(report.completedWeek, 1);
  assert.equal(report.completedPrevious, 1);
  assert.equal(report.completedMonth, 2);
  assert.equal(report.calendar[15].count, 1);
  assert.equal(report.totalMinutes, 52);
  assert.equal(report.focusMinutes, 2);
  assert.equal(report.previousMinutes, 0);
  assert.equal(studyReport([], [{ end: now - 7 * 86400000, duration: 5 * minute, scheduleId: 'school' }], now).previousMinutes, 5);
  assert.equal(report.subjects[0].open, 2);
  assert.equal(report.busiest, null);
  assert.equal(report.days[2].due, 4);
  assert.equal(studyReport([], [], now).onTimeRate, null);
  const key = JSON.stringify(['school', sample.id]);
  const future = studyReport([entries.at(-1)], [], now, 0, {
    durations: { [key]: 90 }, blocks: [{ key, start: now, end: now + 60 * minute }],
  });
  assert.equal(future.subjects[0].estimate, 90);
  assert.equal(future.busiest.date.getDate(), 16);
  assert.equal(future.days[2].minutes, 60);
  assert.equal(future.days[5].minutes, 0);
  assert.equal(future.days[5].due, 1);
  const partial = studyReport([entries.at(-1)], [], now, 0, {
    durations: { [key]: 90 }, confirmed: { [key]: { minutes: 80 } },
    blocks: [{ key, done: true, start: now - 60 * minute, end: now }],
  });
  assert.equal(partial.subjects[0].estimate, 20);
  assert.equal(partial.days[2].minutes, 60);
});

test('date-only deadlines expire at local midnight, including across a new month and week', () => {
  const midnight = new Date(2027, 1, 1).getTime();
  const task = { ...sample, lessonRef: { date: '2027-01-31' }, completed: true };
  const report = studyReport([midnight - 1, midnight].map(completedAt => ({
    scheduleId: 'school', task: { ...task, completedAt },
  })), [], midnight);
  assert.equal(report.completedToday, 1);
  assert.equal(report.completedWeek, 1);
  assert.equal(report.completedPrevious, 1);
  assert.equal(report.completedMonth, 1);
  assert.equal(report.calendar[0].count, 1);
  assert.equal(report.late, 1);
  assert.equal(report.onTimeRate, 50);
});

const options = { work: 25, rest: 5, id: 'focus', task: sample, scheduleId: 'school' };
const minute = 60000;

test('older focus records feed weekly and subject totals without retaining task IDs or timestamps', () => {
  const history = Array.from({ length: 1000 }, (_, index) => ({
    id: String(index), scheduleId: 'school', subjectId: 'db', taskId: 'private',
    start: now - (index + 1) * minute, end: now - index * minute, duration: minute,
  }));
  const run = startFocus(options, now);
  const finished = changeFocus({ history, run }, 'stop', now + minute);
  assert.equal(finished.history.length, 1000);
  assert.equal(history.length, 1000);
  assert.deepEqual(finished.archive, [{ scheduleId: 'school', subjectId: 'db', week: '2026-12-14', duration: minute }]);
  const again = changeFocus({ ...finished, run: { ...run, id: 'second' } }, 'stop', now + minute);
  assert.equal(again.archive.length, 1);
  assert.equal(again.archive[0].duration, 2 * minute);
  const report = studyReport([], [...again.history, ...focusArchive(again)], now + minute);
  assert.equal(report.totalMinutes, 1002);
  assert.equal(report.weekMinutes, 1002);
  assert.equal(report.subjects[0].duration, 1002 * minute);
  assert.deepEqual(focusArchive({ archive: [{ week: ['2026-12-16'], duration: minute }] }), []);
});

test('focus totals stay bounded without crediting work to a different schedule', () => {
  const run = startFocus(options, now);
  const history = Array.from({ length: 1000 }, (_, index) => ({
    id: String(index), scheduleId: 'school', subjectId: 'db', start: now - minute, end: now, duration: minute,
  }));
  for (const groupBy of ['week', 'subject', 'schedule']) {
    const archive = Array.from({ length: 128 }, (_, index) => ({
      scheduleId: groupBy === 'schedule' ? String(index) : 'college',
      subjectId: groupBy === 'subject' ? String(index) : 'lab',
      week: new Date(Date.UTC(2023, 0, 2 + index * 7)).toISOString().slice(0, 10), duration: minute,
    }));
    const result = changeFocus({ history, archive, run }, 'stop', now + minute);
    assert.equal(result.archive.length, 128);
    assert.deepEqual(result.archive.filter(item => item.scheduleId === 'school'),
      [{ scheduleId: 'school', subjectId: 'db', week: '2026-12-14', duration: minute }]);
    const sum = result.archive.reduce((total, item) => total + item.duration, 0);
    assert.equal(sum, (groupBy === 'schedule' ? 128 : 129) * minute);
    if (groupBy !== 'schedule') {
      const merged = result.archive.find(item => item.week === null);
      assert.equal(merged.scheduleId, 'college');
      assert.equal(merged.subjectId, groupBy === 'subject' ? null : 'lab');
      assert.equal(merged.duration, 2 * minute);
    }
  }
});
test('a paused break keeps the logged work and resumes with only rest time left', () => {
  const run = startFocus(options, now);
  assert.equal(currentFocusRun({ run: { ...run, pausedAt: run.end } }), null);
  assert.equal(currentFocusRun({ run: { ...run, pausedMs: 25 * minute } }), null);
  assert.equal(currentFocusRun({ run: { ...run, pausedMs: 5 * minute, pausedAt: now + minute } }), null);
  const paused = changeFocus({ run }, 'pause', now + 27 * minute);
  assert.equal(paused.history[0].duration, 25 * minute);
  const nextDay = now + 24 * 60 * minute;
  const resumed = changeFocus(paused, 'resume', nextDay);
  assert.equal(currentFocusRun(resumed).workEnd, run.workEnd);
  assert.deepEqual(focusPhase(resumed.run, nextDay), { resting: true, remaining: 3 * minute });
  const done = changeFocus(resumed, 'tick', nextDay + 3 * minute);
  assert.equal(done.run, null);
  assert.deepEqual(done.history, paused.history);
});
test('the focus ring shows what is left of the work and of a break that was paused', () => {
  const run = startFocus(options, now);
  const share = (focus, at) => focusShare(focus, focusPhase(focus.run, at));
  const focus = { work: 25, rest: 5, run };
  assert.equal(share(focus, now), 1);
  assert.equal(share(focus, now + 10 * minute), 0.6);
  const worked = changeFocus(changeFocus(focus, 'pause', now + 10 * minute), 'resume', now + 40 * minute);
  assert.equal(share(worked, now + 40 * minute), 0.6);
  assert.equal(share(focus, now + 25 * minute), 1);
  const rested = changeFocus(changeFocus(focus, 'pause', now + 27 * minute), 'resume', now + 60 * minute);
  assert.equal(share(rested, now + 60 * minute), 0.6);
  assert.equal(share({ run }, now + 27 * minute), 0.6, 'a run without saved settings uses its own times');
});
test('focus timer excludes pauses and break time, handles suspended JS and never logs the same run twice', () => {
  assert.equal(startFocus({ ...options, work: 0 }, now), null);
  assert.equal(startFocus({ ...options, rest: 61 }, now), null);
  const run = startFocus(options, now);
  assert.equal(currentFocusRun({ run: { ...run, workEnd: now - 1 } }), null);
  const paused = changeFocus({ run }, 'pause', now + 2 * minute);
  assert.equal(focusPhase(paused.run, now + 60 * minute).remaining, 23 * minute);
  const resumed = changeFocus(paused, 'resume', now + 12 * minute);
  assert.equal(focusPhase(resumed.run, now + 35 * minute).resting, true);
  const resting = changeFocus(resumed, 'tick', now + 36 * minute);
  assert.equal(resting.history[0].duration, 25 * minute);
  assert.equal(resting.history[0].subjectId, 'db');
  const finished = changeFocus(resting, 'tick', now + 45 * minute);
  assert.equal(finished.history.length, 1);
  assert.equal(finished.run, null);
  assert.equal(changeFocus({ run }, 'tick', now + 86400000).history[0].duration, 25 * minute);
  assert.equal(changeFocus(paused, 'stop', now + 10 * minute).history[0].duration, 2 * minute);
});

function studySheetMocks() {
  const host = name => props => React.createElement(name, props, props.children);
  return {
    'react-native': { Text: 'Text', View: 'View', StyleSheet: { create: value => value }, Platform: { OS: 'web' } },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
    'phosphor-react-native': new Proxy({}, { get: (_, key) => key }),
    '../../../components/ui/AppButton': host('Button'),
    '../../../components/ui/IconButton': host('Icon'),
    '../../../components/ui/AppTextInput': host('Input'),
    '../../../components/ui/CloseButton': host('Close'),
    '../../../components/ui/SettingsKit/SettingsRow': host('Row'),
    '../../../components/ui/SettingsKit/SettingsGroup': host('Group'),
    '../../../components/ui/TimeFieldPicker': { dateToTimeString: date => date.toTimeString().slice(0, 5) },
    './FocusRing': host('Ring'),
    './WorkloadChart': host('Chart'),
    '../../../components/SubjectMark': host('Mark'),
    '../../../components/ui/ProgressBar': host('Bar'),
    '../../../components/ui/BottomSheet': { __esModule: true, default: host('Sheet'), SheetScrollView: host('Scroll') },
    '../../../services/notificationService': {},
  };
}

test('bulk edits only target personal tasks on a followed schedule, while shared tasks can still be copied', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { getLiveScheduleView } = load('utils/liveScheduleData');
  const mine = { id: 'mine', text: 'Report', updatedAt: 10, lessonRef: { date: '2026-12-15' } };
  const shared = { ...mine, id: 'shared', text: 'Read chapter', subtasks: [{ id: 'step', title: 'Outline' }] };
  const schedule = { id: 'school', liveCode: 'LIVE', liveCache: { tasks: [shared] }, tasks: [mine] };
  const api = actionsFor(schedule.tasks, true, schedule);
  const sourceSchedule = getLiveScheduleView(schedule);
  const [owner, personal] = sourceSchedule.tasks.map(task => ({ task, scheduleId: schedule.id, sourceSchedule }));
  const Sheet = load('pages/Tasks/components/StudySheet', {
    ...studySheetMocks(),
    './FocusPanel': 'FocusPanel',
    './StudyReport': 'StudyReport',
    '../../../context/AppDialogContext': { useAppDialog: () => ({ confirm: async () => true }) },
  }).default;
  const themeColors = load('config/themes').default.getColors('light', 'blue');
  let tree, copied;
  const render = async (page, entries) => act(async () => {
    const element = React.createElement(Sheet, {
      page, entries, isPremium: true, themeColors, lang: 'en', onEdit: api.editTasks,
      onTemplate: entry => { copied = entry; }, onClose() {},
    });
    if (tree) tree.update(element);
    else tree = create(element);
  });
  const press = label => act(async () => tree.root.findByProps({ label }).props.onPress());
  const search = value => act(async () => tree.root.findByType('Input').props.onChangeText(value));
  const labels = () => tree.root.findAllByType('Row').map(row => row.props.label);
  await render('bulk', [owner, personal]);
  t.after(async () => act(async () => tree.unmount()));
  assert.deepEqual(labels(), ['Move 1 overdue task', mine.text]);
  await search('Read');
  assert.equal(tree.root.findByProps({ label: 'Select all' }).props.disabled, true);
  await search('');
  await press('Select all');
  await press('High');
  assert.equal(api.tasks()[0].priority, 'high');
  await render('bulk', [owner, { ...personal, task: api.tasks()[0] }]);
  await press('Move 1 overdue task');
  assert.equal(api.tasks()[0].lessonRef.date, '2026-12-17');
  assert.equal(shared.priority, undefined);
  assert.equal(shared.lessonRef.date, '2026-12-15');

  await render('duplicate', [owner, personal]);
  assert.equal(tree.root.findAllByType('Button').length, 0);
  await search('outline read');
  assert.deepEqual(labels(), [shared.text]);
  await press(shared.text);
  assert.equal(copied, owner);

  await render('bulk', [owner]);
  assert.deepEqual(labels(), ['Only tasks from schedule owners are available. Duplicate a task to edit your own copy.']);
  assert.equal(tree.root.findAllByType('Button').length, 0);
  await render('bulk', []);
  assert.deepEqual(labels(), ['No tasks yet']);
});

test('a task launches focus with its subject and the report, timer and bulk sheets render', async t => {
  const schedule = { id: 'school', tasks: [sample], subjects: [{ id: 'db', name: 'DB' }] };
  let data = { global: {}, lang: 'en', schedules: [schedule] };
  const themeColors = load('config/themes').default.getColors('dark', 'blue');
  const mocks = {
    ...studySheetMocks(),
    '../../../context/ScheduleProvider': {
      useScheduleData: () => data,
      useScheduleActions: () => ({ setData: fn => { data = fn(data); } }),
    },
    '../../../context/AppDialogContext': { useAppDialog: () => ({}) },
  };
  const Panel = load('pages/Tasks/components/FocusPanel', mocks).default;
  const Sheet = load('pages/Tasks/components/StudySheet', mocks).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Panel, { themeColors, task: sample, scheduleId: 'school' })); });
  t.after(async () => act(async () => tree.unmount()));
  const ring = () => tree.root.findByType('Ring');
  const ringText = () => ring().findAllByType('Text').map(node => node.props.children);
  assert.deepEqual([ring().props.stage, ring().props.share], [null, 0]);
  assert.deepEqual(ringText(), ['Work', '25:00', '']);
  const track = ring();
  await act(async () => tree.root.findByProps({ label: 'Start timer' }).props.onPress());
  await act(async () => tree.update(React.createElement(Panel, { themeColors, task: sample, scheduleId: 'school' })));
  const { run } = data.global.focus;
  assert.equal(run.taskId, sample.id);
  assert.equal(run.subjectId, sample.subjectId);
  assert.equal(ring(), track, 'the same ring turns from the setup into the timer');
  assert.equal(ring().props.stage, `${run.id}-false`);
  assert.ok(ring().props.share > 0.99);
  assert.match(ringText()[2], /^\d\d:\d\d – \d\d:\d\d$/);
  await act(async () => tree.root.findByProps({ label: 'Pause' }).props.onPress());
  await act(async () => tree.update(React.createElement(Panel, { themeColors, task: sample, scheduleId: 'school' })));
  assert.equal(ring().props.paused, true);
  assert.equal(ringText()[2], '', 'a paused timer has no known end');
  for (const page of ['focus', 'report', 'bulk']) {
    const props = { page, isPremium: true, themeColors, lang: 'en', entries: [{ task: sample, scheduleId: 'school' }], schedules: [schedule] };
    await act(async () => tree.update(React.createElement(Sheet, props)));
    assert.equal(tree.root.findAllByType('Sheet').length, 1);
    assert.ok(tree.root.findAllByType('Row').length > 0);
  }

  const text = () => tree.root.findAll(node => node.type === 'Text' && node.parent.type !== 'Text').map(node => [node.props.children].flat(Infinity)
    .map(part => (typeof part === 'object' ? part?.props.children : part)).join(''));
  const report = async isPremium => act(async () => tree.update(React.createElement(Sheet, {
    page: 'report', isPremium, themeColors, lang: 'en', entries: [{ task: sample, scheduleId: 'school' }], schedules: [schedule],
  })));
  await report(false);
  assert.deepEqual(text(), ['Completed', '0', 'Focus time', '0\u00a0min', 'Overdue', '1'], 'Free keeps its three figures');
  await report(true);
  assert.equal(tree.root.findAllByType('Chart').length, 1);
  assert.ok(text().includes('1 open task · 35\u00a0min'));
  assert.equal(tree.root.findByType('Bar').props.value, 1, 'the largest load fills its bar');
  assert.ok(!text().some(value => value.startsWith('Completed on time')), 'no share before a task with a deadline is done');
});

test('synchronized focus ignores expired offline leases, clears local alerts on account switch and keeps timing after expiry', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: now + minute });
  const subscriptions = new Set();
  let data = {
    lang: 'en', user: { uid: 'first' },
    global: { focus: { run: startFocus(options, now) } },
  };
  let rights = { isPremium: true };
  const alerts = [];
  const messages = [];
  const setData = fn => { data = fn(data); };
  const dialog = { alert: value => messages.push(value) };
  const Updates = load('pages/Tasks/components/FocusUpdates', {
    'react-native': { Platform: { OS: 'web' }, AppState: {
      addEventListener: (_event, fn) => {
        subscriptions.add(fn);
        return { remove: () => subscriptions.delete(fn) };
      },
    } },
    '../../../context/AppDialogContext': { useAppDialog: () => dialog },
    '../../../context/ScheduleProvider': { useScheduleData: () => data, useScheduleActions: () => ({ setData }) },
    '../../../services/notificationService': {
      syncFocusNotifications: async run => { alerts.push(run?.id || null); return 'unsupported'; },
    },
    '../../Settings/AccountAccessContext': { useAccountAccess: () => rights },
  }).default;
  let tree;
  const render = async () => act(async () => {
    const element = React.createElement(Updates);
    if (tree) tree.update(element);
    else tree = create(element);
  });
  t.after(async () => act(async () => tree.unmount()));
  await render();
  assert.equal(alerts.at(-1), 'focus');
  rights = { isPremium: false, failed: true };
  await render();
  assert.equal(alerts.at(-1), 'focus');
  assert.equal(data.global.focus.run.id, 'focus');
  rights = { isPremium: true };
  await render();
  const previous = data;
  data = {
    lang: 'uk', user: { uid: 'second' },
    global: { focus: { run: startFocus({ ...options, id: 'other' }, now) } },
  };
  await render();
  assert.deepEqual(alerts.slice(-2), [null, 'other']);
  assert.equal(subscriptions.size, 1);
  assert.equal(previous.global.focus.run.id, 'focus');
  rights = { isPremium: false };
  await render();
  assert.equal(data.global.focus.run.id, 'other');
  assert.equal(alerts.at(-1), 'other');
  assert.deepEqual(messages, []);
  rights = { isPremium: true };
  data = previous;
  await render();
  t.mock.timers.setTime(now + 25 * minute);
  await act(async () => { for (const fn of subscriptions) fn('active'); });
  assert.equal(messages[0].message, 'Time for a break');
  await render();
  t.mock.timers.setTime(now + 30 * minute);
  await act(async () => { for (const fn of subscriptions) fn('active'); });
  assert.equal(messages[1].message, 'Break finished');
  assert.equal(data.global.focus.run, null);
  assert.equal(data.global.focus.history.length, 1);
  assert.equal(data.global.focus.history[0].duration, 25 * minute);
});

test('conflicting task edits never lose completion metadata or generate a second recurrence', t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const api = actionsFor([sample]);
  api.toggleCompleted({ scheduleId: 'school', task: sample });
  const saved = api.tasks()[0];
  assert.equal(saved.completedDeadline, now - 15 * minute);
  assert.equal(api.saveTask({ scheduleId: 'school', task: { ...sample, text: 'Updated' } }, 'school'), true);
  assert.equal(api.tasks()[0].completedAt, now);
  assert.equal(api.tasks()[0].completedDeadline, now - 15 * minute);
  assert.equal(api.tasks()[0].nextTaskId, saved.nextTaskId);
  const report = studyReport([{ scheduleId: 'school', task: {
    ...api.tasks()[0], lessonRef: { date: '2026-12-20' },
  } }], [], now);
  assert.equal(report.late, 1);
});
