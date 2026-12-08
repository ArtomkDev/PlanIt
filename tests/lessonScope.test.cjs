const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;
const root = path.resolve(__dirname, '..');
const compiled = new Map();
function load(relative, mocks = {}) {
  const filename = path.resolve(root, relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (name in mocks) return mocks[name];
    if (name === 'expo-crypto') return require('node:crypto');
    if (!name.startsWith('.')) return original(name);
    const target = path.resolve(path.dirname(filename), name);
    const file = [target, target + '.js', target + '.jsx'].find(item => fs.existsSync(item) && fs.statSync(item).isFile());
    return load(path.relative(root, file), mocks);
  };
  if (!compiled.has(filename)) compiled.set(filename, babel.transformFileSync(filename).code);
  mod._compile(compiled.get(filename), filename);
  return mod.exports;
}
const i18n = load('src/utils/i18n.js');
const time = load('src/utils/scheduleTime.js');
const themeColors = load('src/config/themes.js').default.getColors('light', 'blue');
const tr = key => i18n.t(key, 'en');
const host = name => props => React.createElement(name, props, props.children);
const mocks = {
  'react-native': { Text: 'Text', View: 'View', Platform: { OS: 'web' }, StyleSheet: { create: value => value, hairlineWidth: 1 } },
  'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
  'phosphor-react-native': new Proxy({}, { get: (_, name) => name }),
  '../../../components/ui/SettingsKit/SettingsGroup': host('Group'),
  '../../../components/ui/SettingsKit/SettingsRow': 'Row',
  '../../../components/ui/BottomSheet': { __esModule: true, default: host('Sheet'), SheetScrollView: host('Scroll') },
  '../../../components/ui/CloseButton': 'CloseButton',
  '../../../components/ui/AppButton': 'Button',
  '../../../components/ui/AppDateTimePicker': 'Picker',
  '../../../components/ui/WebTimePicker': 'WebTimePicker',
  '../../../components/ui/TabSwitcher': 'Tabs',
  '../../../hooks/useWindowClass': { __esModule: true, default: () => ({ windowClass: 'compact', supportsWideLayout: true }) },
  '../../../components/CalendarSheet/CalendarSheet': 'Calendar',
};
const makeSchedule = () => ({
  id: 'main', repeat: 2, starting_week: '2026-11-02T00:00:00', start_time: '08:30', duration: 45,
  slotDurations: [45, 45], breaks: [10], subjects: [{ id: 'math', name: 'Math' }],
  schedule: [{ week1: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }], week2: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }] }, { week1: [], week2: [] }],
});

test('scope choices name the cycle week and actual series weeks and expose radio states', async t => {
  const Component = load('src/pages/Schedule/components/LessonScopeSelector.jsx', mocks).default;
  const choices = [];
  let tree;
  await act(async () => { tree = create(React.createElement(Component, { lang: 'en', themeColors, weekNumber: 2, weeks: [1, 2, 4], scope: 'week', onChange: value => choices.push(value) })); });
  t.after(async () => act(async () => tree.unmount()));
  const rows = tree.root.findAllByType('Row');
  assert.deepEqual(rows.map(row => row.props.label), ['Only cycle week 2', 'Entire series · weeks 1, 2, 4']);
  assert.deepEqual(rows.map(row => row.props['aria-checked']), [true, false]);
  assert.ok(tree.root.findAllByType('Text').some(node => node.props.children === tr('schedule.scope.cycle_hint')));
  await act(async () => rows[1].props.onPress());
  assert.deepEqual(choices, ['series']);
});

for (const blocked of [false, true]) {
test(`move form ${blocked ? 'offers an explicit move anyway when another week is occupied' : 'previews all weeks and submits one action'}`, async t => {
  const schedule = makeSchedule();
  if (blocked) schedule.schedule[1].week2 = [{ subjectId: 'physics', timeMode: 'slot', slotNumber: 2 }];
  const date = new Date(2026, 10, 2);
  const source = { date, lesson: time.prepareScheduleDays(schedule)(date).cards[0] };
  const moves = [];
  const Component = load('src/pages/Schedule/components/LessonMoveSheet.jsx', { ...mocks, './LessonScopeSelector': 'ScopeSelector', './WeekdayChoice': 'WeekdayChoice' }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Component, { draft: { source }, schedule, themeColors, lang: 'en', onClose() {}, onMove: (...args) => moves.push(args) })); });
  t.after(async () => act(async () => tree.unmount()));
  const submit = () => tree.root.findByType('Button');
  assert.equal(submit().props.disabled, true);
  await act(async () => tree.root.findAllByType('Row').find(row => row.props.label === tr('schedule.scope.date')).props.onPress());
  await act(async () => tree.root.findByType('Calendar').props.onDateSelect(new Date(2026, 10, 3)));
  await act(async () => tree.root.findAllByType('Row').find(row => row.props.label === tr('schedule.scope.time')).props.onPress());
  await act(async () => tree.root.findAllByType('Row').find(row => row.props.label.startsWith('Slot 2')).props.onPress());
  await act(async () => tree.root.findByType('ScopeSelector').props.onChange('series'));
  assert.equal(submit().props.disabled, false);
  assert.equal(submit().props.label, tr(blocked ? 'schedule.scope.move_anyway' : 'schedule.lesson_viewer.move'));
  const preview = tree.root.findAllByType('Text').filter(node => [node.props.children].flat(Infinity).join('').includes(' → '));
  assert.equal(preview.length, 2);
  if (blocked) assert.ok(tree.root.findAllByType('Text').some(node => node.props.children === tr('schedule.scope.move_overlap_hint')));
  await act(async () => { submit().props.onPress(); submit().props.onPress(); });
  assert.equal(moves.length, 1);
  assert.equal(moves[0][3], 'series');
  assert.equal(moves[0][4], blocked ? 'overlap' : undefined);
});
}

for (const target of [{ slotNumber: 3 }, { startTime: '12:00', endTime: '13:00' }]) {
test(`a dropped class shows its prefilled ${target.slotNumber ? 'new slot' : 'custom time'}`, async t => {
  const schedule = makeSchedule(), date = new Date(2026, 10, 2);
  const source = { date, lesson: time.prepareScheduleDays(schedule)(date).cards[0] };
  const Component = load('src/pages/Schedule/components/LessonMoveSheet.jsx', { ...mocks, './LessonScopeSelector': 'ScopeSelector', './WeekdayChoice': 'WeekdayChoice' }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Component, { draft: { source, date: new Date(2026, 10, 3), target }, schedule, themeColors, lang: 'en', onClose() {}, onMove() {} })); });
  t.after(async () => act(async () => tree.unmount()));
  if (target.slotNumber) {
    const row = tree.root.findAllByType('Row').find(row => row.props.label === tr('schedule.scope.time'));
    assert.match(row.props.value, /^Slot 3/);
  } else {
    assert.equal(tree.root.findByType('Tabs').props.activeTab, 'custom');
    assert.deepEqual(tree.root.findAllByType('WebTimePicker').map(picker => picker.props.value), ['12:00', '13:00']);
  }
  assert.equal(tree.root.findByType('Button').props.disabled, false);
  assert.ok(!tree.root.findAllByType('Text').some(node => typeof node.props.children === 'string' && node.props.children.includes('—')));
});
}

test('custom time validates its range, preserves drafts between modes and submits the chosen time', async t => {
  const schedule = makeSchedule(), date = new Date(2026, 10, 2), moves = [];
  const source = { date, lesson: time.prepareScheduleDays(schedule)(date).cards[0] };
  const Component = load('src/pages/Schedule/components/LessonMoveSheet.jsx', { ...mocks, './LessonScopeSelector': 'ScopeSelector', './WeekdayChoice': 'WeekdayChoice' }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Component, { draft: { source }, schedule, themeColors, lang: 'en', onClose() {}, onMove: (...args) => moves.push(args) })); });
  t.after(async () => act(async () => tree.unmount()));
  const tabs = () => tree.root.findByType('Tabs');
  const button = () => tree.root.findByType('Button');
  const pickers = () => tree.root.findAllByType('WebTimePicker');
  const setTime = async (field, value) => act(async () => {
    pickers().find(picker => picker.props.label === tr(`schedule.main_screen.${field}`)).props.onChange(value);
  });
  await act(async () => tabs().props.onTabPress('custom'));
  assert.equal(button().props.disabled, false, 'custom time can detach a class from its numbered slot');
  await setTime('start_time', '12:00');
  assert.equal(button().props.disabled, true, 'end precedes start');
  assert.ok(pickers().every(picker => picker.props.invalid));
  assert.ok(tree.root.findAllByType('Text').some(node => node.props.children === tr('schedule.lesson_editor.invalid_time')));
  await setTime('end_time', '13:00');
  assert.equal(button().props.disabled, false);
  assert.ok(pickers().every(picker => !picker.props.invalid));
  await act(async () => tabs().props.onTabPress('slot'));
  assert.equal(button().props.disabled, true);
  await act(async () => tabs().props.onTabPress('custom'));
  assert.deepEqual(pickers().map(picker => picker.props.value), ['12:00', '13:00']);
  await act(async () => button().props.onPress());
  assert.deepEqual(moves[0][2], { startTime: '12:00', endTime: '13:00' });
});

for (const platform of ['android', 'ios']) {
test(`${platform} uses the native picker for custom move times`, async t => {
  const schedule = makeSchedule(), date = new Date(2026, 10, 2);
  const source = { date, lesson: time.prepareScheduleDays(schedule)(date).cards[0] };
  const Component = load('src/pages/Schedule/components/LessonMoveSheet.jsx', { ...mocks, './LessonScopeSelector': 'ScopeSelector', './WeekdayChoice': 'WeekdayChoice',
    'react-native': { ...mocks['react-native'], Platform: { OS: platform } },
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Component, { draft: { source }, schedule, themeColors, lang: 'en', onClose() {}, onMove() {} })); });
  t.after(async () => act(async () => tree.unmount()));
  await act(async () => tree.root.findByType('Tabs').props.onTabPress('custom'));
  await act(async () => tree.root.findAllByType('Row').find(row => row.props.label === tr('schedule.main_screen.end_time')).props.onPress());
  const selected = new Date(2026, 10, 2, 10, 35);
  await act(async () => tree.root.findByType('Picker').props.onChange({ type: 'set' }, selected));
  const row = tree.root.findAllByType('Row').find(row => row.props.label === tr('schedule.main_screen.end_time'));
  assert.equal(row.props.value, '10:35');
  assert.equal(tree.root.findAllByType('Picker').length, platform === 'android' ? 0 : 1);
});
}

test('the wide form keeps its preview in a separate column and hides a redundant scope choice', async t => {
  const schedule = makeSchedule(), date = new Date(2026, 10, 2);
  schedule.repeat = 1;
  const source = { date, lesson: time.prepareScheduleDays(schedule)(date).cards[0] };
  const Component = load('src/pages/Schedule/components/LessonMoveSheet.jsx', { ...mocks, './LessonScopeSelector': 'ScopeSelector', './WeekdayChoice': 'WeekdayChoice',
    '../../../hooks/useWindowClass': { __esModule: true, default: () => ({ windowClass: 'expanded', supportsWideLayout: true }) },
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Component, { draft: { source }, schedule, themeColors, lang: 'en', onClose() {}, onMove() {} })); });
  t.after(async () => act(async () => tree.unmount()));
  assert.equal(tree.root.findAllByType('ScopeSelector').length, 0);
  assert.equal(tree.root.findAllByType('Scroll').length, 2);
  const preview = tree.root.findAllByType('Scroll').find(node => node.props.testID === 'lesson-move-preview');
  assert.equal(preview.findByType('Group').props.title, tr('schedule.scope.preview'));
  assert.equal(tree.root.findByType('Sheet').props.maxWidth, 1240);
});

for (const choice of [null, 'occurrence', 'series']) {
test(`deleting legacy repeating classes ${choice || 'can be cancelled'} uses explicit week scopes`, async t => {
  const schedule = makeSchedule();
  const calls = [], saved = [];
  let remove;
  const useDeletion = load('src/hooks/useLessonDeletion.js', {
    '../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'en', schedule }), useScheduleActions: () => ({ setScheduleDraft: update => saved.push(update(schedule)) }) },
    '../context/AppDialogContext': { useAppDialog: () => ({ choose: async options => { calls.push(options); return choice; } }) },
    '../services/attachmentService': { deleteLocalAttachmentCaches: async () => {} },
    '../utils/haptics': { triggerHaptic() {} },
  }).default;
  function Harness() { remove = useDeletion(); return null; }
  let tree;
  await act(async () => { tree = create(React.createElement(Harness)); });
  t.after(async () => act(async () => tree.unmount()));
  await act(async () => remove({ index: 0, subjectId: 'math', data: schedule.schedule[0].week1[0] }, 0, 1));
  assert.equal(calls[0].title, 'Delete class “Math”?');
  assert.deepEqual(calls[0].options.map(option => option.label), ['Delete in cycle week 1', 'Delete series · weeks 1, 2']);
  assert.equal(saved.length, choice ? 1 : 0);
  if (choice) {
    assert.deepEqual(saved[0].schedule[0].week1, []);
    assert.equal(saved[0].schedule[0].week2.length, choice === 'series' ? 0 : 1);
  }
});
}

test('move sheet offers keyboard-accessible swap when the destination has a single eligible class in week scope', async t => {
  const schedule = makeSchedule();
  schedule.subjects.push({ id: 'physics', name: 'Physics' });
  schedule.schedule[1].week1 = [{ subjectId: 'physics', timeMode: 'slot', slotNumber: 2 }];
  const monday = new Date(2026, 10, 2);
  const tuesday = new Date(2026, 10, 3);
  const source = { date: monday, lesson: time.prepareScheduleDays(schedule)(monday).cards[0] };
  const swaps = [];
  let acceptSwap = false;
  const Component = load('src/pages/Schedule/components/LessonMoveSheet.jsx', { ...mocks, './LessonScopeSelector': 'ScopeSelector', './WeekdayChoice': 'WeekdayChoice' }).default;
  let tree;
  await act(async () => {
    tree = create(React.createElement(Component, {
      draft: { source, date: tuesday, target: { slotNumber: 2 } },
      schedule, themeColors, lang: 'en', onClose() {}, onMove() {},
      onSwap: async (first, second) => { swaps.push([first, second]); return acceptSwap; },
    }));
  });
  t.after(async () => act(async () => tree.unmount()));

  const buttons = () => tree.root.findAllByType('Button');
  assert.deepEqual(buttons().map(node => node.props.label), [tr('schedule.scope.move_anyway'), tr('schedule.lesson_editor.slot_swap')]);

  // Cancelling the swap confirmation re-enables the buttons.
  await act(async () => buttons()[1].props.onPress());
  assert.equal(swaps.length, 1);
  assert.equal(swaps[0][1].lesson.subjectId, 'physics');
  assert.equal(buttons()[1].props.disabled, false);

  // Confirming the swap succeeds and locks duplicate presses.
  acceptSwap = true;
  await act(async () => buttons()[1].props.onPress());
  assert.equal(swaps.length, 2);
  assert.equal(buttons()[1].props.disabled, true);

  // Switching to series scope hides Swap and falls back to Move anyway.
  await act(async () => tree.root.findByType('ScopeSelector').props.onChange('series'));
  assert.deepEqual(buttons().map(node => node.props.label), [tr('schedule.scope.move_anyway')]);
});

test('planLessonMove selects the matching slot when the destination day has identical classes of the same subject', () => {
  const schedule = makeSchedule();
  schedule.subjects.push({ id: 'physics', name: 'Physics' });
  schedule.schedule[1].week1 = [
    { subjectId: 'physics', timeMode: 'slot', slotNumber: 1 },
    { subjectId: 'physics', timeMode: 'slot', slotNumber: 2 },
  ];
  const monday = new Date(2026, 10, 2);
  const tuesday = new Date(2026, 10, 3);
  const source = { date: monday, lesson: time.prepareScheduleDays(schedule)(monday).cards[0] };
  const { planLessonMove } = load('src/utils/scheduleLessonMove.js');
  const plan = planLessonMove(schedule, source, tuesday, { slotNumber: 2 }, 'week');
  assert.equal(plan.swapPartner?.lesson.subjectId, 'physics');
  assert.equal(plan.swapPartner?.lesson.slotNumber, 2);
  assert.equal(plan.swapPartner?.lesson.index, 1);
});

test('createLessonMoveCheck matches moveScheduleLesson across slots, custom times, spare slots, incomplete breaks, restored overrides, and invalid targets', () => {
  const { createLessonMoveCheck, moveScheduleLesson } = load('src/utils/scheduleLessonMove.js');
  const recurrence = load('src/utils/lessonRecurrence.js');
  const monday = new Date(2026, 10, 2);
  const tuesday = new Date(2026, 10, 3);
  const wednesday = new Date(2026, 10, 4);
  const thursday = new Date(2026, 10, 5);
  const fullWeek = (days) => ({
    id: 'main',
    repeat: 2,
    starting_week: '2026-11-02T00:00:00',
    start_time: '08:30',
    duration: 45,
    slotDurations: [45, 45, 45],
    breaks: [10, 10],
    schedule: Array.from({ length: 7 }, (_, index) => days[index] || { week1: [], week2: [] }),
  });

  const assertMoveEquivalent = (schedule, check, source, targetDate, target, expected) => {
    assert.equal(check(targetDate, target), expected);
    const moved = moveScheduleLesson(schedule, source, targetDate, target, 'move-eq-id');
    assert.equal(moved !== schedule, expected === 'available');
  };

  // Standard slots, custom times, overlapping slots, spare slots, and invalid targets.
  const standard = fullWeek({
    0: { week1: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }, { subjectId: 'lab', timeMode: 'custom', startTime: '12:00', endTime: '13:00' }], week2: [] },
    1: { week1: [{ subjectId: 'phys', timeMode: 'custom', startTime: '09:30', endTime: '10:30' }], week2: [] },
  });
  const mathSource = { date: monday, lesson: time.prepareScheduleDays(standard)(monday).cards[0] };
  const standardCheck = createLessonMoveCheck(standard, mathSource);
  assertMoveEquivalent(standard, standardCheck, mathSource, monday, { slotNumber: 1 }, 'source');
  assertMoveEquivalent(standard, standardCheck, mathSource, monday, { slotNumber: 2 }, 'available');
  assertMoveEquivalent(standard, standardCheck, mathSource, monday, { startTime: '12:30', endTime: '13:15' }, 'blocked');
  assertMoveEquivalent(standard, standardCheck, mathSource, tuesday, { slotNumber: 2 }, 'blocked');
  assertMoveEquivalent(standard, standardCheck, mathSource, tuesday, { slotNumber: 3 }, 'blocked');
  assertMoveEquivalent(standard, standardCheck, mathSource, tuesday, { slotNumber: 4 }, 'available');
  assertMoveEquivalent(standard, standardCheck, mathSource, tuesday, { startTime: '14:00', endTime: '15:00' }, 'available');
  assertMoveEquivalent(standard, standardCheck, mathSource, tuesday, { slotNumber: 99 }, 'blocked');
  assertMoveEquivalent(standard, standardCheck, mathSource, tuesday, { startTime: '15:00', endTime: '14:00' }, 'blocked');
  assertMoveEquivalent(standard, standardCheck, mathSource, new Date('invalid'), { slotNumber: 2 }, 'blocked');
  assert.equal(createLessonMoveCheck(standard, { date: monday, lesson: { ...mathSource.lesson, subjectId: 'stale' } })(tuesday, { slotNumber: 1 }), 'blocked');

  // Incomplete breaks list: original slot 3 is 10:10-10:55, while growing slot 4 fills breaks[1]=10 so slot 3 shifts to 10:20-11:05 and slot 4 is 11:15-12:00.
  const incompleteBreaks = {
    ...fullWeek({
      0: { week1: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }], week2: [] },
      1: { week1: [{ subjectId: 'custom-gap', timeMode: 'custom', startTime: '10:58', endTime: '11:10' }], week2: [] },
      2: { week1: [{ subjectId: 'custom-spare', timeMode: 'custom', startTime: '11:10', endTime: '11:20' }], week2: [] },
    }),
    breaks: [10],
  };
  const breaksSource = { date: monday, lesson: time.prepareScheduleDays(incompleteBreaks)(monday).cards[0] };
  const breaksCheck = createLessonMoveCheck(incompleteBreaks, breaksSource);
  assertMoveEquivalent(incompleteBreaks, breaksCheck, breaksSource, tuesday, { slotNumber: 3 }, 'available');
  assertMoveEquivalent(incompleteBreaks, breaksCheck, breaksSource, wednesday, { slotNumber: 4 }, 'blocked');
  assertMoveEquivalent(incompleteBreaks, breaksCheck, breaksSource, thursday, { slotNumber: 4 }, 'available');

  // Hidden weekly recurring class restored when the overriding class is removed.
  const withWeekly = recurrence.applyLessonRecurrence(fullWeek({}), {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: null,
    lesson: { subjectId: 'math', timeMode: 'slot', slotNumber: 1 },
    selection: { id: 'weekly-math', mode: 'all', weeks: [1, 2] },
  });
  const withOverride = recurrence.applyLessonRecurrence(withWeekly, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: null,
    lesson: { subjectId: 'physics', timeMode: 'slot', slotNumber: 1 },
    selection: { id: 'override-phys', mode: 'selected', weeks: [1] },
  });
  const overrideSource = { date: monday, lesson: time.prepareScheduleDays(withOverride)(monday).cards[0] };
  const overrideCheck = createLessonMoveCheck(withOverride, overrideSource);
  assertMoveEquivalent(withOverride, overrideCheck, overrideSource, monday, { slotNumber: 1 }, 'source');
  assertMoveEquivalent(withOverride, overrideCheck, overrideSource, monday, { startTime: '08:40', endTime: '09:00' }, 'blocked');
  assertMoveEquivalent(withOverride, overrideCheck, overrideSource, monday, { slotNumber: 2 }, 'available');
});

test('createLessonSwapCheck matches swapScheduleLessons across same-day, custom-time, overlapping, restored-override, series-week, memoized, and invalid targets', () => {
  const { createLessonSwapCheck, swapScheduleLessons } = load('src/utils/scheduleLessonMove.js');
  const recurrence = load('src/utils/lessonRecurrence.js');
  const monday = new Date(2026, 10, 2);
  const tuesday = new Date(2026, 10, 3);
  const nextMonday = new Date(2026, 10, 9);

  const base = {
    id: 'main',
    repeat: 2,
    starting_week: '2026-11-02T00:00:00',
    start_time: '08:30',
    duration: 45,
    slotDurations: [45, 45, 45, 45],
    breaks: [10, 10, 10],
    schedule: Array.from({ length: 7 }, () => ({ week1: [], week2: [] })),
  };
  base.schedule[0].week1 = [
    { subjectId: 'math', timeMode: 'slot', slotNumber: 1, recurrence: { id: 'math-s', mode: 'all', weeks: [1, 2] } },
    { subjectId: 'code', timeMode: 'slot', slotNumber: 3 },
    { subjectId: 'early-lab', timeMode: 'custom', startTime: '13:00', endTime: '14:30' },
    { subjectId: 'late-lab', timeMode: 'custom', startTime: '14:00', endTime: '15:30' },
    { subjectId: 'evening-lab', timeMode: 'custom', startTime: '16:00', endTime: '17:00' },
  ];
  base.schedule[0].week2 = [
    { subjectId: 'math', timeMode: 'slot', slotNumber: 1, recurrence: { id: 'math-s', mode: 'all', weeks: [1, 2] } },
  ];
  base.schedule[1].week1 = [
    { subjectId: 'bio', timeMode: 'slot', slotNumber: 2 },
    { subjectId: 'art', timeMode: 'custom', startTime: '09:00', endTime: '10:00' },
    { subjectId: 'hist', timeMode: 'slot', slotNumber: 4 },
  ];

  const getCard = (schedule, date, index) => ({ date, lesson: time.prepareScheduleDays(schedule)(date).cards[index] });
  const assertSwapEquivalent = (schedule, check, first, second, expected) => {
    assert.equal(check(second), expected);
    assert.equal(check(second), expected, 'memoized hover call returns identical result');
    const swapped = swapScheduleLessons(schedule, first, second, 'swap-first', 'swap-second');
    assert.equal(swapped !== schedule, expected);
  };

  const math = getCard(base, monday, 0);
  const code = getCard(base, monday, 1);
  const earlyLab = getCard(base, monday, 2);
  const lateLab = getCard(base, monday, 3);
  const eveningLab = getCard(base, monday, 4);
  const mathWeek2 = getCard(base, nextMonday, 0);
  const bio = getCard(base, tuesday, 0);
  const art = getCard(base, tuesday, 1);
  const hist = getCard(base, tuesday, 2);

  const mathCheck = createLessonSwapCheck(base, math);
  assertSwapEquivalent(base, mathCheck, math, code, true);
  assertSwapEquivalent(base, mathCheck, math, mathWeek2, true);
  assertSwapEquivalent(base, mathCheck, math, hist, true);
  assertSwapEquivalent(base, mathCheck, math, bio, false);
  assertSwapEquivalent(base, mathCheck, math, art, false);
  assertSwapEquivalent(base, mathCheck, math, math, false);
  assert.equal(mathCheck({ ...code, lesson: { ...code.lesson, data: { ...code.lesson.data, room: 'stale' } } }), false);
  assert.equal(mathCheck({ date: new Date('invalid'), lesson: code.lesson }), false);
  assert.equal(mathCheck(null), false);

  // Same-day overlapping custom-time classes cannot trade places; non-overlapping custom <-> slot swaps succeed.
  const labCheck = createLessonSwapCheck(base, earlyLab);
  assertSwapEquivalent(base, labCheck, earlyLab, lateLab, false);
  assertSwapEquivalent(base, labCheck, earlyLab, code, false);
  const eveningCheck = createLessonSwapCheck(base, eveningLab);
  assertSwapEquivalent(base, eveningCheck, eveningLab, code, true);
  assertSwapEquivalent(base, eveningCheck, eveningLab, hist, true);

  // Swapping when removing either first or second restores a hidden weekly class is blocked.
  const withWeekly = recurrence.applyLessonRecurrence({
    ...base,
    schedule: Array.from({ length: 7 }, () => ({ week1: [], week2: [] })),
  }, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: null,
    lesson: { subjectId: 'math', timeMode: 'slot', slotNumber: 1 },
    selection: { id: 'weekly-math', mode: 'all', weeks: [1, 2] },
  });
  const withOverride = recurrence.applyLessonRecurrence(withWeekly, {
    dayIndex: 0,
    weekNumber: 1,
    lessonIndex: null,
    lesson: { subjectId: 'physics', timeMode: 'slot', slotNumber: 1 },
    selection: { id: 'override-phys', mode: 'selected', weeks: [1] },
  });
  withOverride.schedule[1].week1 = [{ subjectId: 'chem', timeMode: 'slot', slotNumber: 2 }];

  const overridePhys = getCard(withOverride, monday, 0);
  const chem = getCard(withOverride, tuesday, 0);
  assertSwapEquivalent(withOverride, createLessonSwapCheck(withOverride, overridePhys), overridePhys, chem, false);
  assertSwapEquivalent(withOverride, createLessonSwapCheck(withOverride, chem), chem, overridePhys, false);
});
