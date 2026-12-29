const assert = require('node:assert/strict');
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
  const filename = path.resolve(__dirname, '..', relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (name in mocks) return mocks[name];
    if (!name.startsWith('.')) return original(name);
    const target = path.resolve(path.dirname(filename), name);
    const resolved = [target, target + '.js', target + '.jsx'].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
    return load(path.relative(path.resolve(__dirname, '..'), resolved), mocks);
  };
  if (!compiled.has(filename)) {
    compiled.set(filename, babel.transformFileSync(filename, {
      configFile: false, babelrc: false,
      plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
    }).code);
  }
  mod._compile(compiled.get(filename), filename);
  return mod.exports;
}

const flatten = style => Object.assign({}, ...[].concat(style).flat(Infinity).filter(Boolean));
const stub = name => ({ __esModule: true, default: name });
const reactNative = {
  StyleSheet: { create: value => value, hairlineWidth: 1 },
  Text: 'Text', View: 'View', TouchableOpacity: 'TouchableOpacity', Pressable: 'Pressable',
  Platform: { OS: 'android' },
  useWindowDimensions: () => ({ width: 1440, height: 900 }),
  useColorScheme: () => 'light',
  PanResponder: { create: () => ({ panHandlers: {} }) },
  Animated: {
    Value: class { setValue() {} }, View: 'AnimatedView',
    parallel: () => ({ start() {} }), timing: () => ({}), spring: () => ({}),
  },
};
const icons = Object.fromEntries([
  'ArrowCounterClockwise', 'CalendarDots', 'CaretDown', 'CaretLeft', 'CaretRight', 'CaretUp', 'Check', 'CheckSquare',
  'DownloadSimple', 'GearSix', 'Plus', 'PlusCircle', 'Scan', 'ShareNetwork', 'SlidersHorizontal', 'Square',
].map(name => [name, name]));
const state = {
  usesDialogs: true,
  schedules: [
    { id: 'math', name: 'Math', color: '#336699', icon: 'book' },
    { id: 'art', name: 'Art', color: '#993366', icon: 'brush' },
  ],
  drafts: [],
};
const shared = {
  'react-native': reactNative,
  'phosphor-react-native': icons,
  'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
};
const scheduleData = () => ({ global: { theme: ['light', 'blue'], currentScheduleId: 'math' },
  schedules: state.schedules, publishedScheduleIds: state.publishedScheduleIds, lang: 'en' });
const utils = {
  haptics: { triggerHaptic() {} },
  i18n: { t: key => key },
  display: load('src/utils/scheduleDisplay.js'),
  colors: {
    resolveScheduleColor: item => item.color,
    scheduleColorWithAlpha: (color, alpha) => `${color}@${alpha}`,
  },
};
const presentation = { useBottomSheetPresentation: () => ({ usesDialogs: state.usesDialogs }) };

// The real row, to read the style a caller's overrides leave behind.
const Pressable = React.forwardRef(function Pressable({ style, children, ...props }, ref) {
  const pointer = { hovered: false, focused: false, pressed: false };
  return React.createElement('Pressable', {
    ref, ...props, style: typeof style === 'function' ? style(pointer) : style,
  }, typeof children === 'function' ? children(pointer) : children);
});
const realMenuItem = () => load('src/components/ui/MenuItem.jsx', {
  'react-native': { ...reactNative, Pressable },
  'react-native-reanimated': { View: 'AnimatedView' },
});

const { default: themes, getTextOnAccent } = load('src/config/themes.js');
const colors = themes.getColors('light', 'blue');

async function mount(t, element) {
  let tree;
  await act(async () => { tree = create(element); });
  t.after(() => act(async () => tree.unmount()));
  return tree;
}
const rows = tree => tree.root.findAllByType('MenuItem');

function schedulePicker(props, realRows = false, platform = 'android', widget = null, recognition = false) {
  const Sheet = load('src/pages/Schedule/components/SchedulePickerSheet.jsx', {
    ...shared,
    '../../../config/scheduleRecognition': { showScheduleRecognition: recognition },
    'react-native': { ...reactNative, Platform: { OS: platform, Version: '17.0' } },
    expo: { requireOptionalNativeModule: name => name === 'PlanItWidget' ? widget : null },
    '../../../components/ui/BottomSheet': { __esModule: true, default: 'BottomSheet', SheetScrollView: 'SheetScrollView' },
    '../../../components/ui/CloseButton': stub('CloseButton'),
    '../../../components/ui/IconButton': stub('IconButton'),
    '../../../components/ui/MenuItem': realRows ? realMenuItem() : stub('MenuItem'),
    '../../../components/ScheduleIcon': stub('ScheduleIcon'),
    '../../../context/BottomSheetPresentationContext': presentation,
    '../../../context/ScheduleProvider': {
      useScheduleData: scheduleData,
      useScheduleActions: () => ({ setGlobalDraft: update => state.drafts.push(update({ currentScheduleId: 'math' })) }),
    },
    '../../../utils/haptics': utils.haptics,
    '../../../utils/i18n': utils.i18n,
    '../../../utils/scheduleDisplay': utils.display,
    '../../../utils/scheduleColors': utils.colors,
  }).default;
  return React.createElement(Sheet, { visible: true, onClose() {}, ...props });
}

test('both pickers distinguish sharing from following without changing the visible names', async t => {
  const previous = state.schedules;
  t.after(() => { state.schedules = previous; delete state.publishedScheduleIds; });
  state.schedules = [previous[0], { ...previous[1], liveCode: 'LIVE', version: 2 }];
  state.publishedScheduleIds = new Set(['math', 'art']);
  for (const usesDialogs of [true, false]) {
    state.usesDialogs = usesDialogs;
    const tree = await mount(t, schedulePicker({ anchorRef: { current: {} } }, true));
    if (usesDialogs) assert.equal(tree.root.findByType('BottomSheet').props.popoverWidth, 420);
    const text = tree.root.findAllByType('Text').map(node => node.props.children);
    assert.equal(text.filter(value => value === 'Live').length, 1);
    assert.equal(text.filter(value => value === 'Sharing').length, 1);
    assert.ok(text.includes('Math'));
    assert.ok(!text.includes('Sharing live · Math'));
    assert.ok(tree.root.findAllByProps({ accessibilityLabel: 'Sharing live · Math' }).length);
    assert.ok(text.includes('Art'));
    assert.ok(!text.includes('Live · Art'));
    assert.ok(tree.root.findAllByProps({ accessibilityLabel: 'Live · Art' }).length);
  }
});

test('the schedule switcher popover is 360 wide and lists its schedules as menu rows', async t => {
  state.usesDialogs = true;
  state.drafts.length = 0;
  const closes = [];
  const edits = [];
  const tree = await mount(t, schedulePicker({
    anchorRef: { current: {} }, onClose: () => closes.push('close'), onEditSchedule: id => edits.push(id),
    onAddSchedule() {}, onManageSchedules() {},
  }));
  const sheet = tree.root.findByType('BottomSheet').props;
  assert.equal(sheet.popoverWidth, 360);
  assert.equal(sheet.backgroundColor, colors.backgroundColor2);
  assert.equal(tree.root.findAllByType('CloseButton').length, 0, 'a popover has no close button');

  const [math, art, add, manage] = rows(tree);
  assert.deepEqual([math, art].map(row => row.props.accessibilityRole), ['radio', 'radio']);
  assert.deepEqual([math, art].map(row => row.props.accessibilityState.checked), [true, false]);
  assert.equal(flatten(math.props.style).backgroundColor, '#336699@0.14', 'the shown schedule is tinted in its own color');
  assert.equal(flatten(art.props.style).backgroundColor, undefined);
  assert.deepEqual([add.props.accent, manage.props.accent], [true, undefined]);
  assert.deepEqual([add.props.label, manage.props.label], ['settings.schedule_switcher.create_schedule', 'schedule.header.manage_schedules']);

  const gears = tree.root.findAllByType('IconButton');
  assert.equal(gears.length, 2);
  assert.equal(gears[1].props.accessibilityLabel, 'schedule.header.schedule_settings');
  gears[1].props.onPress();
  assert.deepEqual(edits, ['art']);

  await act(async () => art.props.onPress());
  assert.deepEqual(state.drafts, [{ currentScheduleId: 'art' }], 'choosing a schedule still saves it');
  assert.deepEqual(closes, ['close']);
});

test('every switcher row keeps the shared 44 px height and radius, so the popover is not shorter than it should be', async t => {
  state.usesDialogs = true;
  const tree = await mount(t, schedulePicker({
    anchorRef: { current: {} }, onEditSchedule() {}, onAddSchedule() {}, onManageSchedules() {},
  }, true));
  const sheet = tree.root.findByType('BottomSheet').props;
  assert.equal(sheet.popoverWidth, 360);
  const pressables = tree.root.findAllByType('Pressable');
  assert.equal(pressables.length, 4, 'two schedules, create and manage');
  for (const row of pressables) {
    const style = flatten(row.props.style);
    assert.equal(style.minHeight, 44);
    assert.equal(style.borderRadius, 10);
    assert.equal(style.height, undefined);
    assert.equal(style.paddingVertical, undefined, 'a caller cannot squeeze the row');
  }
});

test('the iPhone picker explains pinning only for installed widgets and remembers dismissal', async t => {
  let dismissed = false;
  const widget = {
    shouldShowScheduleTip: async () => !dismissed,
    dismissScheduleTip: () => { dismissed = true; },
  };
  const tip = tree => tree.root.findAllByType('Text').some(item => item.props.children === 'widget.schedule_steps');
  const tree = await mount(t, schedulePicker({}, false, 'ios', widget));
  assert.ok(tip(tree));
  const ok = tree.root.findAllByType('Text').find(item => item.props.children === 'common.ok');
  await act(async () => ok.parent.props.onPress());
  assert.equal(dismissed, true);
  assert.equal(tip(tree), false);
  assert.equal(tip(await mount(t, schedulePicker({}, false, 'ios', widget))), false);
  dismissed = false;
  assert.equal(tip(await mount(t, schedulePicker({}, false, 'ios'))), false);
  assert.equal(tip(await mount(t, schedulePicker({}, false, 'android', widget))), false);
  const original = state.schedules;
  try {
    state.schedules = original.slice(0, 1);
    assert.equal(tip(await mount(t, schedulePicker({}, false, 'ios', widget))), false);
  } finally {
    state.schedules = original;
  }
});

test('the iPhone picker places Close on the right of the floating header', async t => {
  state.usesDialogs = false;
  const tree = await mount(t, schedulePicker({ onClose() {} }, false, 'ios'));
  const header = await mount(t, tree.root.findByType('BottomSheet').props.header);
  const close = header.root.findByType('CloseButton');
  assert.equal(flatten(close.parent.props.style).flexDirection, 'row');
  assert.equal(close.parent.children.at(-1), close);
  assert.equal(flatten(header.root.findByProps({ accessibilityRole: 'header' }).props.style).fontSize, 20);
});

test('on a phone the switcher is a sheet with the shared close button and the widget picker keeps its copy', async t => {
  state.usesDialogs = false;
  const closes = [];
  const tree = await mount(t, schedulePicker({ variant: 'widget', onClose: () => closes.push('close'), onAddSchedule() {} }));
  assert.equal(rows(tree).length, 0);
  const close = tree.root.findByType('CloseButton');
  assert.equal(close.props.accessibilityLabel, 'common.close');
  assert.equal(flatten(close.parent.props.style).flexDirection, 'row');
  assert.equal(close.parent.children.at(-1), close);
  assert.equal(close.props.themeColors.backgroundColor2, colors.backgroundColor2);
  close.props.onPress();
  assert.deepEqual(closes, ['close']);
  const texts = tree.root.findAllByType('Text').map(node => node.props.children);
  assert.ok(texts.includes('schedule.header.widget_schedule') && texts.includes('schedule.header.widget_hint'));
});

test('Space selects a schedule in the compact web switcher', async t => {
  state.usesDialogs = false;
  state.drafts = [];
  const tree = await mount(t, schedulePicker({}, false, 'web'));
  const choice = tree.root.findAllByType('Pressable').find(node => node.props.accessibilityLabel === 'Art');
  assert.equal(choice.props.accessibilityRole, 'radio');
  assert.equal(choice.props['aria-checked'], false);
  let prevented = false;
  await act(async () => choice.props.onKeyDown({ key: ' ', preventDefault() { prevented = true; }, stopPropagation() {} }));
  assert.equal(prevented, true);
  assert.deepEqual(state.drafts, [{ currentScheduleId: 'art' }]);
});

test('on a phone the switcher offers importing a schedule by code alongside adding a new one', async t => {
  state.usesDialogs = false;
  const events = [];
  const tree = await mount(t, schedulePicker({
    onClose: () => events.push('close'),
    onAddSchedule: () => events.push('add'),
    onImportSchedule: source => events.push(source),
  }));
  const buttons = tree.root.findAllByType('TouchableOpacity');
  const importButton = buttons.find(node => node.props.accessibilityLabel === 'share.import_new');
  assert.ok(importButton, 'phone switcher sheet should expose the import-by-code action');
  assert.ok(!buttons.some(node => node.props.accessibilityLabel === 'recognition.add_schedule'));
  await act(async () => importButton.props.onPress());
  assert.deepEqual(events, ['close', 'code']);
});

test('phone and desktop pickers close before opening the selected schedule source', async t => {
  for (const popover of [false, true]) {
    state.usesDialogs = popover;
    const events = [];
    const tree = await mount(t, schedulePicker({
      anchorRef: { current: {} }, onAddSchedule() {},
      onClose: () => events.push('close'), onImportSchedule: source => events.push(source),
    }, false, popover ? 'web' : 'android', null, true));
    const action = key => popover ? rows(tree).find(row => row.props.label === key)
      : tree.root.findByProps({ accessibilityLabel: key });
    await act(async () => action('recognition.add_schedule').props.onPress());
    await act(async () => action('share.import_new').props.onPress());
    assert.deepEqual(events, ['close', 'recognition', 'close', 'code']);
  }
});

function taskFilter(props) {
  const Sheet = load('src/pages/Tasks/components/TaskScheduleFilterSheet.jsx', {
    ...shared,
    '../../../components/ui/BottomSheet': { __esModule: true, default: 'BottomSheet', SheetScrollView: 'SheetScrollView' },
    '../../../components/ui/CloseButton': stub('CloseButton'),
    '../../../components/ui/MenuItem': stub('MenuItem'),
    '../../../components/ui/Popover': stub('Popover'),
    '../../../components/ScheduleIcon': stub('ScheduleIcon'),
    '../../../context/ScheduleProvider': { useScheduleData: scheduleData },
    '../../../utils/haptics': utils.haptics,
    '../../../utils/i18n': utils.i18n,
    '../../../utils/scheduleDisplay': utils.display,
    '../../../utils/scheduleColors': utils.colors,
    '../../../utils/taskLessonLinking': { uniqueIds: ids => [...new Set(ids)] },
  }).default;
  return React.createElement(Sheet, { visible: true, onClose() {}, selectedIds: ['math'], activeScheduleId: 'math', ...props });
}

test('the task filter popover is 360 wide, sized to its rows, and toggles schedules from menu rows', async t => {
  const changes = [];
  const tree = await mount(t, taskFilter({ presentation: 'popover', anchorRef: { current: {} }, onChange: ids => changes.push(ids) }));
  const popover = tree.root.findByType('Popover').props;
  assert.equal(popover.width, 360);
  assert.equal(popover.height, 12 + 50 + 48 + 2 * 46, 'padding, actions, note and two 44 px rows');

  const [math, art] = rows(tree);
  assert.deepEqual([math, art].map(row => row.props.accessibilityRole), ['checkbox', 'checkbox']);
  assert.deepEqual([math, art].map(row => row.props['aria-checked']), [true, false]);
  assert.equal(math.props.children.type, 'CheckSquare');
  assert.equal(art.props.children.type, 'Square');
  await act(async () => art.props.onPress());
  assert.deepEqual(changes, [['math', 'art']]);
  await act(async () => math.props.onPress());
  assert.deepEqual(changes[1], ['math'], 'unchecking the last schedule falls back to the active one');
});

test('the popover height never passes 440, and the inline list uses the same rows without actions', async t => {
  state.schedules = Array.from({ length: 12 }, (_, index) => ({ id: `s${index}`, name: `S${index}`, color: '#336699' }));
  const popover = await mount(t, taskFilter({ presentation: 'popover', anchorRef: { current: {} }, onChange() {} }));
  assert.equal(popover.root.findByType('Popover').props.height, 440);

  const inline = await mount(t, taskFilter({ presentation: 'inline', onChange() {} }));
  assert.equal(rows(inline).length, 12);
  assert.equal(inline.root.findAllByType('TouchableOpacity').length, 0, 'no All and Clear actions inline');
  state.schedules = [
    { id: 'math', name: 'Math', color: '#336699', icon: 'book' },
    { id: 'art', name: 'Art', color: '#993366', icon: 'brush' },
  ];
});

test('on a phone the filter is a sheet with the shared close button and card rows', async t => {
  const tree = await mount(t, taskFilter({ presentation: 'sheet', onChange() {} }));
  assert.equal(rows(tree).length, 0);
  assert.equal(tree.root.findAllByType('CloseButton').length, 1);
  assert.equal(tree.root.findByType('BottomSheet').props.testID, 'task-schedule-filter-sheet');
  assert.equal(tree.root.findAllByProps({ accessibilityRole: 'checkbox' }).length, 2);
});

test('a selected pastel schedule uses a contrasting icon in the task filter sheet', async t => {
  const [math, art] = state.schedules;
  state.schedules = [{ ...math, color: '#ffe2f2' }, art];
  t.after(() => { state.schedules = [math, art]; });
  const tree = await mount(t, taskFilter({ presentation: 'sheet', onChange() {} }));
  const [selected, unselected] = tree.root.findAllByType('ScheduleIcon');
  assert.equal(selected.props.backgroundColor, '#ffe2f2');
  assert.equal(selected.props.color, getTextOnAccent('#ffe2f2'));
  assert.notEqual(selected.props.color, '#fff');
  assert.equal(unselected.props.color, art.color);
});

function iconPicker(props) {
  const Sheet = load('src/components/ScheduleIconPickerSheet.jsx', {
    ...shared,
    './ScheduleIcon': stub('ScheduleIcon'),
    './ui/BottomSheet': { __esModule: true, default: 'BottomSheet', SheetScrollView: 'SheetScrollView' },
    './ui/AppIconPickerGrid': stub('Grid'),
    './ui/CloseButton': stub('CloseButton'),
    '../context/BottomSheetPresentationContext': presentation,
    '../utils/haptics': utils.haptics,
    '../utils/i18n': utils.i18n,
    '../utils/scheduleColors': utils.colors,
  }).default;
  return React.createElement(Sheet, {
    visible: true, onClose() {}, onSelect() {}, themeColors: colors, lang: 'en', scheduleName: 'Math', scheduleColor: '#336699', ...props,
  });
}

test('the icon picker takes the popover surface color next to its anchor and the page color on a phone', async t => {
  state.usesDialogs = true;
  const popover = await mount(t, iconPicker({ anchorRef: { current: {} } }));
  const popoverSheet = popover.root.findByType('BottomSheet').props;
  assert.equal(popoverSheet.backgroundColor, colors.backgroundColor2);
  assert.equal(popoverSheet.popoverWidth, 420);
  assert.equal(popover.root.findAllByType('CloseButton').length, 0);

  state.usesDialogs = false;
  const phone = await mount(t, iconPicker({}));
  assert.equal(phone.root.findByType('BottomSheet').props.backgroundColor, colors.backgroundColor);
  assert.equal(phone.root.findAllByType('CloseButton').length, 1);
});

function calendar(props, native = reactNative, fixedTime = null) {
  const { default: Sheet } = load('src/components/CalendarSheet/CalendarSheet.jsx', {
    ...shared,
    'react-native': native,
    '../ui/BottomSheet': { __esModule: true, default: 'BottomSheet', SheetScrollView: 'SheetScrollView' },
    '../ui/CloseButton': stub('CloseButton'),
    '../ui/IconButton': stub('IconButton'),
    '../../context/ScheduleProvider': { useScheduleData: () => ({ ...scheduleData(), schedule: {} }) },
    '../../utils/plannerClock': { usePlannerClock: () => fixedTime },
    '../context/ScheduleProvider': { useScheduleData: scheduleData },
    '../ui/AppButton': stub('AppButton'),
    '../../context/BottomSheetPresentationContext': presentation,
    '../../utils/haptics': utils.haptics,
    '../../utils/i18n': { t: key => key === 'locale' ? 'en-US' : key },
    '../../hooks/useReducedMotionPreference': { __esModule: true, default: () => false },
  });
  return React.createElement(Sheet, {
    visible: true, onClose() {}, onDateSelect() {}, currentDate: new Date(2026, 10, 12), ...props,
  });
}

test('the calendar highlights and opens the same fixed local day', async t => {
  const fixed = new Date(2026, 9, 26, 9, 22);
  const selected = [];
  const tree = await mount(t, calendar({
    currentDate: new Date(2026, 9, 29), onDateSelect: value => selected.push(value),
  }, reactNative, +fixed));
  const highlighted = tree.root.findAllByType('TouchableOpacity').filter(day => day.props['aria-current'] === 'date');
  assert.deepEqual(highlighted.map(day => day.props.accessibilityLabel), ['Monday, October 26']);
  tree.root.findByType('AppButton').props.onPress();
  assert.deepEqual(selected, [fixed]);
});

test('web calendar dates use the full column as a touch target and keep the highlight compact', async t => {
  state.usesDialogs = false;
  const animations = [];
  const web = {
    ...reactNative, Platform: { OS: 'web' },
    Animated: {
      ...reactNative.Animated,
      timing: (_, options) => { animations.push(options); return {}; },
    },
  };
  const date = new Date(2026, 10, 12);
  const selected = [];
  const tree = await mount(t, calendar({ currentDate: date, onDateSelect: value => selected.push(value) }, web));
  const days = tree.root.findByType('SheetScrollView').findAllByType('TouchableOpacity');
  assert.equal(days.length, 42);
  const button = days.find(day => day.props.accessibilityState.selected);
  assert.equal(flatten(button.props.style).flex, 1);
  assert.ok(flatten(button.props.style).minHeight >= 44);
  assert.equal(flatten(button.findAllByType('View')[0].props.style).maxWidth, 42);
  button.props.onPress();
  assert.deepEqual(selected, [date]);
  tree.root.findAllByType('IconButton')[1].props.onPress();
  assert.ok(animations.length > 0 && animations.every(animation => animation.useNativeDriver === false));
});

test('the calendar popover is 420 wide and steps months with full-size glass buttons', async t => {
  state.usesDialogs = true;
  const tree = await mount(t, calendar({ anchorRef: { current: {} } }));
  assert.equal(tree.root.findByType('BottomSheet').props.popoverWidth, 420);
  assert.equal(tree.root.findAllByType('CloseButton').length, 0);
  const arrows = tree.root.findAllByType('IconButton');
  assert.deepEqual(arrows.map(button => button.props.accessibilityLabel), [
    'schedule.calendar.previous_month', 'schedule.calendar.next_month',
  ]);
  assert.ok(arrows.every(button => button.props.variant === 'glass' && button.props.size === 52));
});

test('on a short phone only the calendar grid scrolls, with month and year controls always reachable', async t => {
  state.usesDialogs = false;
  const tree = await mount(t, calendar({
    customSchedule: { repeat: 2, starting_week: '2026-11-02', schedule: [{ week1: [{ subjectId: 'math' }] }] },
  }, { ...reactNative, useWindowDimensions: () => ({ width: 568, height: 320 }) }));
  const sheet = tree.root.findByType('BottomSheet');
  const scroll = sheet.findByType('SheetScrollView');
  assert.deepEqual(sheet.props.snapPoints, [300]);
  assert.equal(scroll.findAllByType('IconButton').length, 0);
  assert.equal(scroll.findAllByType('AppButton').length, 0);
  assert.equal(sheet.findByType('AppButton').props.label, 'common.today');
  const days = scroll.findAllByType('TouchableOpacity');
  const monday = days.find(day => day.props.accessibilityLabel === 'Monday, November 2');
  const tuesday = days.find(day => day.props.accessibilityLabel === 'Tuesday, November 3');
  assert.equal(monday.findAllByType('View').length, 2);
  assert.equal(tuesday.findAllByType('View').length, 1);
  const title = sheet.findAllByType('TouchableOpacity')[0];
  await act(async () => title.props.onPress());
  assert.equal(scroll.findAllByType('TouchableOpacity').length, 12);
  const arrows = sheet.findAllByType('IconButton');
  assert.deepEqual(arrows.map(button => button.props.accessibilityLabel), [
    'schedule.calendar.previous_year', 'schedule.calendar.next_year',
  ]);
  await act(async () => arrows[1].props.onPress());
  assert.equal(title.props.accessibilityLabel, '2027');
  await act(async () => scroll.findAllByType('TouchableOpacity')[0].props.onPress());
  assert.equal(title.props.accessibilityLabel, 'common.months.jan 2027');
  assert.equal(scroll.findAllByType('TouchableOpacity').length, 42);
});

test('on a phone the calendar header has the shared close button, or a back button when embedded', async t => {
  state.usesDialogs = false;
  const closes = [];
  const sheet = await mount(t, calendar({ onClose: () => closes.push('close') }, { ...reactNative, Platform: { OS: 'ios' } }));
  const close = sheet.root.findByType('CloseButton');
  assert.equal(flatten(close.parent.props.style).flexDirection, 'row');
  assert.equal(close.parent.children.at(-1), close);
  assert.equal(flatten(close.props.style).marginLeft, 'auto');
  close.props.onPress();
  assert.deepEqual(closes, ['close']);
  assert.equal(close.props.accessibilityLabel, 'common.close');

  const embedded = await mount(t, calendar({ embedded: true, onClose: () => closes.push('back') }));
  assert.equal(embedded.root.findAllByType('CloseButton').length, 0);
  const back = embedded.root.findAllByType('IconButton').find(button => button.props.accessibilityLabel === 'common.back');
  back.props.onPress();
  assert.deepEqual(closes, ['close', 'back']);
});

test('phone schedule picker and task filter grow beyond the old 560/580 px caps and expose expansion for long lists', async t => {
  state.usesDialogs = false;
  const previousSchedules = state.schedules;
  t.after(() => { state.schedules = previousSchedules; });

  state.schedules = Array.from({ length: 2 }, (_, i) => ({ id: `s${i}`, name: `Schedule ${i}`, color: '#336699' }));
  const shortPicker = await mount(t, schedulePicker({ onAddSchedule() {}, onImportSchedule() {} }));
  const shortStops = shortPicker.root.findByType('BottomSheet').props.snapPoints;
  assert.equal(shortStops.length, 1);
  assert.ok(shortStops[0] < 520, 'a short list fits tightly');

  state.schedules = Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, name: `Schedule ${i}`, color: '#336699' }));
  const mediumPicker = await mount(t, schedulePicker({ onAddSchedule() {}, onImportSchedule() {} }));
  const mediumStops = mediumPicker.root.findByType('BottomSheet').props.snapPoints;
  assert.ok(Math.max(...mediumStops) > 650, 'six schedules grow taller than the old 560 px cap');

  state.schedules = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, name: `Schedule ${i}`, color: '#336699' }));
  const longPicker = await mount(t, schedulePicker({ onAddSchedule() {}, onImportSchedule() {} }));
  const longPickerProps = longPicker.root.findByType('BottomSheet').props;
  assert.equal(longPickerProps.snapPoints.length, 2, 'overflowing lists offer an initial stop and an expanded stop');
  assert.equal(longPickerProps.initialSnapIndex, 0);
  assert.ok(longPickerProps.snapPoints[1] > 700);

  const longFilter = await mount(t, taskFilter({ presentation: 'sheet', onChange() {} }));
  const longFilterProps = longFilter.root.findByType('BottomSheet').props;
  assert.equal(longFilterProps.snapPoints.length, 2);
  assert.equal(longFilterProps.initialSnapIndex, 0);
  assert.ok(longFilterProps.snapPoints[1] > 700, 'task filter expands past the old 580 px cap');
});

test('phone picker sheets scroll edge-to-edge instead of clipping above the bottom safe area', async t => {
  state.usesDialogs = false;
  const switcher = await mount(t, schedulePicker({ onAddSchedule() {} }));
  assert.equal(flatten(switcher.root.findByType('BottomSheet').props.contentStyle).paddingBottom, undefined);
  assert.ok(flatten(switcher.root.findByType('SheetScrollView').props.contentContainerStyle).paddingBottom >= 20);

  const filter = await mount(t, taskFilter({ presentation: 'sheet', onChange() {} }));
  assert.equal(flatten(filter.root.findByType('BottomSheet').props.contentStyle).paddingBottom, undefined);
  assert.ok(flatten(filter.root.findByType('SheetScrollView').props.contentContainerStyle).paddingBottom >= 20);

  const icons = await mount(t, iconPicker({}));
  assert.equal(icons.root.findByType('BottomSheet').props.contentStyle, undefined);
  assert.ok(flatten(icons.root.findByType('SheetScrollView').props.contentContainerStyle).paddingBottom >= 20);
});
