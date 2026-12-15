const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;

// Pure modules load with their own relative imports.
function loadPure(relative) {
  const filename = path.resolve(__dirname, '..', relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => name.startsWith('.')
    ? loadPure(path.relative(path.resolve(__dirname, '..'), path.resolve(path.dirname(filename), name + '.js')))
    : original(name);
  mod._compile(babel.transformFileSync(filename, {
    configFile: false, babelrc: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code, filename);
  return mod.exports;
}

function load(relative, mocks) {
  const filename = path.resolve(__dirname, '..', relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.require = name => {
    assert.ok(name in mocks, name);
    return mocks[name];
  };
  mod._compile(babel.transformFileSync(filename, {
    configFile: false, babelrc: false,
    plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
  }).code, filename);
  return mod.exports;
}

const timeContext = require('../src/context/TimeFormatContext.js');
const { getTimeFormat } = require('../src/utils/timeFormat.js');
const animations = [];
class AnimatedValue {
  constructor(value) { this.value = value; }
  setValue(value) { this.value = value; }
}
const reactNative = {
  Animated: {
    View: 'AnimatedView',
    Value: AnimatedValue,
    timing: (value, config) => ({ value, config }),
    parallel: (items) => {
      const animation = { items, running: false, start() { this.running = true; }, stop() { this.running = false; } };
      animations.push(animation);
      return animation;
    },
  },
  Easing: { bezier: (...points) => points },
  Platform: { OS: 'web', select: values => values.web ?? values.default },
  Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', TouchableOpacity: 'Button', View: 'View',
  StyleSheet: { create: value => value, absoluteFill: {}, hairlineWidth: 1 },
};

// The grid listens on the window for the key that opens the week up for editing.
const windowListeners = new Map();
global.window = {
  addEventListener: (type, listener) => windowListeners.set(type, listener),
  removeEventListener: (type, listener) => { if (windowListeners.get(type) === listener) windowListeners.delete(type); },
};

let reducedMotion = false;
// The drag layer's own gestures are covered in lessonDragLayer.test.cjs; here it only shows what the grid gives it.
const dragLayer = {
  LessonDragArea: function LessonDragArea({ children }) { return React.createElement('DragArea', null, children); },
  DraggableLesson: function DraggableLesson({ children, style }) { return React.createElement('Draggable', { style }, children); },
};
const WeekGridModule = load('src/pages/Schedule/components/WeekGrid.jsx', {
  react: React,
  'react-native': reactNative,
  'phosphor-react-native': { Plus: 'Plus', Prohibit: 'Prohibit' },
  '../../../context/TimeFormatContext': timeContext,
  './LessonCard': 'LessonCard',
  '../../../context/DayScheduleProvider': { DayScheduleProvider: ({ children }) => children },
  '../../../hooks/useReducedMotionPreference': { __esModule: true, default: () => reducedMotion },
  '../../../config/motion': load('src/config/motion.js', {}),
  '../../../utils/scheduleWeekGrid': loadPure('src/utils/scheduleWeekGrid.js'),
  '../weekGridLayout': loadPure('src/pages/Schedule/weekGridLayout.js'),
  './LessonDragLayer': dragLayer,
  './TimeRangePopover': { __esModule: true, default: 'TimeRangePopover' },
  '../../../utils/i18n': { t: (key, _lang, params) => (key === 'locale' ? 'uk-UA' : params?.number ?? key) },
});
const WeekGrid = WeekGridModule.default;

const monday = new Date(2026, 10, 9);
const tuesday = new Date(2026, 10, 10);
const lesson = { index: 0, subjectId: 'math' };
const grid = {
  weekStart: monday,
  hasLessons: true,
  days: [{ date: monday, dayIndex: 0 }, { date: tuesday, dayIndex: 1 }],
  rows: [{ key: '08:30/09:50', number: 1, start: '08:30', end: '09:50', cells: [[], [lesson]], blocked: [false, false] }],
};
const timed = { index: 1, subjectId: 'lab' };
const timedRow = { key: 'time:12:00/13:30', number: null, start: '12:00', end: '13:30', cells: [[timed], []], blocked: [false, false] };
const timedGrid = { ...grid, rows: [...grid.rows, timedRow] };
const themeColors = { accentColor: '#0ac', backgroundColor: '#111', backgroundColor2: '#222', textColor: '#fff', textColor2: '#aaa' };

async function renderGrid(t, props = {}) {
  const calls = [];
  const record = name => (...args) => calls.push([name, ...args]);
  let tree;
  const element = (extra = {}) => React.createElement(WeekGrid, {
    grid, themeColors, lang: 'uk',
    onLessonPress: record('open'), onLessonEdit: record('edit'), onLessonMenu: record('menu'),
    onAddLesson: record('add'), onDayPress: record('day'),
    ...props, ...extra,
  });
  await act(async () => { tree = create(element()); });
  t.after(async () => act(async () => tree.unmount()));
  const card = () => tree.root.findByType('LessonCard');
  // The card sits in WeekLessonCard, inside the slot that carries the outline.
  return { tree, calls, card, slot: () => card().parent.parent, update: (extra) => act(async () => tree.update(element(extra))) };
}

test('day columns keep their share of the width left after the time column and gaps', () => {
  assert.equal(WeekGridModule.getWeekGridDayWidth(0, 0), 0);
  assert.equal(WeekGridModule.getWeekGridDayWidth(828, 6), (828 - 24 - 84 - 36) / 6);
});

test('rows at their own time share the height like slots, up to a cap that grows with the window', () => {
  const slots = [{ number: 1 }, { number: 2 }, { number: 3 }, { number: 4 }];
  const custom = [{ number: null }, { number: undefined }];
  assert.deepEqual(WeekGridModule.getWeekGridRowHeights(900, [...custom, ...slots]), [131, 131, 131, 131, 131, 131],
    'a 03:00 class gets the same row as a slot');
  assert.deepEqual(WeekGridModule.getWeekGridRowHeights(700, slots), [140, 140, 140, 140], 'four rows stop at the cap');
  assert.deepEqual(WeekGridModule.getWeekGridRowHeights(1080, slots), [216, 216, 216, 216], 'a 1080 px window raises the cap');
  assert.deepEqual(WeekGridModule.getWeekGridRowHeights(900, custom), [180, 180], 'a week of only custom times fills the space');
  assert.deepEqual(WeekGridModule.getWeekGridRowHeights(0, slots), [64, 64, 64, 64]);
});

test('the first click opens the class at once and the second click of the same burst opens the editor', async t => {
  const grid = await renderGrid(t);
  const selected = { ...lesson, subject: { name: 'Math' } };
  const calls = () => grid.calls.map(([name, date]) => [name, date.getDate()]);
  await act(async () => grid.card().props.onPress(selected, { nativeEvent: { detail: 1 } }));
  assert.deepEqual(calls(), [['open', 10]], 'the details start without waiting for a possible second click');
  await act(async () => grid.card().props.onPress(selected, { nativeEvent: { detail: 2 } }));
  await act(async () => grid.card().props.onPress(selected, { nativeEvent: { detail: 3 } }));
  assert.deepEqual(calls(), [['open', 10], ['edit', 10]],
    'the double click edits although the panel has started; a third click of the burst adds nothing');
  await act(async () => grid.card().props.onLongPress(selected));
  await act(async () => grid.card().props.onPress(selected));
  assert.deepEqual(calls().slice(2), [['edit', 10], ['open', 10]], 'a long press edits, a keyboard press opens');
});

test('the second click edits the class the first one opened, wherever the pushed grid moved it', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const grid = await renderGrid(t, { grid: timedGrid });
  const cardOf = item => grid.tree.root.findAllByType('LessonCard').find(node => node.props.lesson === item);
  const freeSlot = () => grid.tree.root.findAll(node => node.type === 'Pressable'
    && /^schedule\.lesson_editor\.new_lesson,.*08:30$/.test(node.props.accessibilityLabel || ''))[0];
  const calls = () => grid.calls.map(([name, date, item]) => [name, date.getDate(), item.subjectId ?? item]);
  const click = (target, item, detail) => act(async () => target.props.onPress(item, { nativeEvent: { detail } }));

  await click(cardOf(lesson), lesson, 1);
  await click(cardOf(timed), timed, 2);
  assert.deepEqual(calls(), [['open', 10, 'math'], ['edit', 10, 'math']], 'a card that moved under the pointer');

  await click(cardOf(lesson), lesson, 1);
  await act(async () => freeSlot().props.onPress({ nativeEvent: { detail: 2 } }));
  await act(async () => freeSlot().props.onPress({ nativeEvent: { detail: 3 } }));
  assert.deepEqual(calls().slice(2), [['open', 10, 'math'], ['edit', 10, 'math']], 'a free slot that moved under it');

  await click(cardOf(lesson), lesson, 1);
  t.mock.timers.tick(1500);
  await click(cardOf(timed), timed, 2);
  assert.deepEqual(calls().slice(4), [['open', 10, 'math'], ['edit', 9, 'lab']], 'a first click from long ago is not reused');

  await act(async () => freeSlot().props.onPress({ nativeEvent: { detail: 1 } }));
  assert.equal(calls().at(-1)[0], 'add', 'a single click on a free slot still adds a class');
});

test('a grid pushed narrower by a panel renders none of its cards again', async t => {
  const grid = await renderGrid(t);
  const scroll = () => grid.tree.root.findAll(node => node.type === 'ScrollView' && node.props.onLayout)[0];
  const layout = (width, height) => act(async () => scroll().props.onLayout({ nativeEvent: { layout: { width, height } } }));
  await layout(1200, 700);
  // A card renders a new press handler each time it renders, so an unchanged handler means no render.
  const handler = grid.card().props.onPress;
  for (const width of [1150, 1000, 840]) await layout(width, 700);
  assert.equal(grid.card().props.onPress, handler, 'the column narrows without a render');
  const rowsOf = height => {
    const rowHeight = WeekGridModule.getWeekGridRowHeights(height, grid.tree.root.findByType(WeekGrid).props.grid.rows)[0];
    return grid.tree.root.findAll(node => node.type === 'View'
      && Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean)).height === rowHeight);
  };
  assert.equal(rowsOf(700).length, 1);
  await layout(840, 800);
  assert.equal(rowsOf(800).length, 1, 'a new height still lays the rows out');
});

test('a right click opens the menu at the pointer, a keyboard menu event opens it beside the card', async t => {
  const grid = await renderGrid(t);
  const rect = { left: 300, top: 100, right: 420, bottom: 200, width: 120, height: 100 };
  const contextMenu = (clientX, clientY) => {
    let prevented = false;
    grid.slot().props.onContextMenu({
      preventDefault: () => { prevented = true; },
      currentTarget: { getBoundingClientRect: () => rect },
      nativeEvent: { clientX, clientY },
    });
    return prevented;
  };
  await act(async () => assert.equal(contextMenu(350, 150), true, 'the browser menu stays closed'));
  await act(async () => contextMenu(0, 0));
  assert.deepEqual(grid.calls.map(([name, date, item, anchor]) => [name, date.getDate(), item, anchor]), [
    ['menu', 10, lesson, { x: 350, y: 150, width: 0, height: 0 }],
    ['menu', 10, lesson, { x: 300, y: 100, width: 120, height: 100 }],
  ]);
});

test('another week slides in from its side and fades in, or appears at once with reduced motion', async t => {
  const frame = (tree) => tree.root.findAll(node => node.type === 'AnimatedView')[0].props.style.at(-1);
  const rendered = await renderGrid(t);
  assert.deepEqual([frame(rendered.tree).opacity.value, frame(rendered.tree).transform[0].translateX.value], [1, 0], 'the first week appears in place');
  const step = async (weekStart) => act(async () => rendered.tree.update(React.createElement(WeekGrid, {
    grid: { ...grid, weekStart }, themeColors, lang: 'uk', onLessonPress() {}, onAddLesson() {},
  })));
  const count = animations.length;
  await step(new Date(2026, 10, 16));
  assert.deepEqual([frame(rendered.tree).opacity.value, frame(rendered.tree).transform[0].translateX.value], [0, 24]);
  const animation = animations.at(-1);
  assert.equal(animations.length, count + 1);
  assert.ok(animation.running);
  assert.deepEqual(animation.items.map(item => [item.config.toValue, item.config.duration]), [[0, 180], [1, 180]]);
  await step(new Date(2026, 10, 2));
  assert.equal(animation.running, false, 'a newer step replaces the running one');
  assert.equal(frame(rendered.tree).transform[0].translateX.value, -24, 'an earlier week comes from the left');
  reducedMotion = true;
  try {
    const still = await renderGrid(t);
    const before = animations.length;
    await act(async () => still.tree.update(React.createElement(WeekGrid, {
      grid: { ...grid, weekStart: new Date(2026, 10, 16) }, themeColors, lang: 'uk', onLessonPress() {}, onAddLesson() {},
    })));
    assert.equal(animations.length, before);
    assert.deepEqual([frame(still.tree).opacity.value, frame(still.tree).transform[0].translateX.value], [1, 0]);
  } finally { reducedMotion = false; }
});

test('another render of the grid leaves an unchanged card alone and its press reaches the newest handler', async t => {
  const rendered = await renderGrid(t);
  const press = rendered.card().props.onPress;
  const opened = [];
  await act(async () => rendered.tree.update(React.createElement(WeekGrid, {
    grid, themeColors, lang: 'uk', onLessonPress: (date, item) => opened.push([date.getDate(), item]), onAddLesson() {},
    onLessonEdit() {},
  })));
  assert.equal(rendered.card().props.onPress, press, 'the card did not render again');
  await act(async () => rendered.card().props.onPress(lesson, { nativeEvent: { detail: 0 } }));
  assert.deepEqual(opened, [[10, lesson]]);
  assert.deepEqual(rendered.calls, []);
});

test('only the class shown in the details panel is outlined', async t => {
  const outlined = await renderGrid(t, { selectedLesson: { date: new Date(2026, 10, 10, 15), index: 0 } });
  assert.equal(outlined.slot().props.style[1].outlineColor, '#0ac');
  const otherDay = await renderGrid(t, { selectedLesson: { date: monday, index: 0 } });
  assert.equal(otherDay.slot().props.style[1], false);
});

test('an empty slot adds a class to its own day and slot', async t => {
  const grid = await renderGrid(t);
  const empty = grid.tree.root.findAll(node => node.type === 'Pressable' && /^schedule\.lesson_editor\.new_lesson,/.test(node.props.accessibilityLabel || ''));
  assert.equal(empty.length, 1);
  await act(async () => empty[0].props.onPress());
  assert.deepEqual(grid.calls.map(([name, date, slot]) => [name, date.getDate(), slot]), [['add', 9, 1]]);
});

test('an idle free cell plus has at least 3:1 contrast in each theme', async t => {
  const themes = loadPure('src/config/themes.js').default;
  const tinycolor = require('tinycolor2');
  const secondSlot = { ...grid.rows[0], key: 'slot:2', number: 2, start: '10:00', end: '11:20', cells: [[], []] };
  const rendered = await renderGrid(t, { grid: { ...grid, rows: [...grid.rows, secondSlot] } });
  for (const mode of ['light', 'dark', 'oled']) {
    const colors = themes.getColors(mode);
    await rendered.update({ themeColors: colors });
    const icons = rendered.tree.root.findAllByType('Pressable')
      .filter(node => /^schedule\.lesson_editor\.new_lesson,/.test(node.props.accessibilityLabel || ''))
      .map(node => node.props.children({ hovered: false, focused: false }));
    assert.equal(icons.length, 3);
    for (const icon of icons) {
      assert.equal(icon.type, 'Plus');
      assert.ok(tinycolor.readability(icon.props.color, colors.backgroundColor) >= 3, mode);
    }
  }
});

test('a row at its own time is labelled and its free cells add a class at that time', async t => {
  const rendered = await renderGrid(t, { grid: timedGrid });
  const texts = rendered.tree.root.findAllByType('Text').map(node => node.props.children);
  assert.ok(texts.includes('share.preview_custom_time'));
  const empty = () => rendered.tree.root.findAll(node => node.type === 'Pressable' && /^schedule\.lesson_editor\.new_lesson,/.test(node.props.accessibilityLabel || ''));
  assert.deepEqual(empty().map(node => node.props.accessibilityLabel.split(', ').at(-1)), ['08:30', '12:00']);
  await act(async () => empty()[1].props.onPress());
  const cells = rendered.tree.root.findAll(node => node.type === 'View' && node.props.onKeyDown);
  const keyN = { defaultPrevented: false, shiftKey: false, key: 'n', nativeEvent: { code: 'KeyN' }, preventDefault() {},
    currentTarget: { querySelectorAll: () => [] }, target: null };
  await act(async () => cells[3].props.onKeyDown(keyN));
  assert.deepEqual(rendered.calls.map(([name, date, slot, time]) => [name, date.getDate(), slot, time]), [
    ['add', 10, null, { start: '12:00', end: '13:30' }],
    ['add', 10, null, { start: '12:00', end: '13:30' }],
  ]);
});

test('a free cell under another class of that day cannot take a new one', async t => {
  const blockedGrid = { ...timedGrid, rows: [grid.rows[0], { ...timedRow, blocked: [false, true] }] };
  const rendered = await renderGrid(t, { grid: blockedGrid });
  const empty = rendered.tree.root.findAll(node => node.type === 'Pressable' && /^schedule\.lesson_editor\.new_lesson,/.test(node.props.accessibilityLabel || ''));
  assert.deepEqual(empty.map(node => node.props.accessibilityLabel.split(', ').at(-1)), ['08:30']);
  const cells = rendered.tree.root.findAll(node => node.type === 'View' && node.props.onKeyDown);
  await act(async () => cells[3].props.onKeyDown({ defaultPrevented: false, shiftKey: false, key: 'n', nativeEvent: { code: 'KeyN' },
    preventDefault() {}, currentTarget: { querySelectorAll: () => [] }, target: null }));
  assert.deepEqual(rendered.calls, []);
});

test('moving from the menu marks free and blocked cells and shows where the class would land', async t => {
  const moves = [], checks = [];
  const getLessonMoveCheck = source => (date, target) => {
    checks.push([source.lesson.subjectId, date.getDate(), target]);
    return target.slotNumber === 1 ? 'blocked' : 'available';
  };
  const rendered = await renderGrid(t, {
    grid: timedGrid, movingLesson: { date: monday, lesson: timed }, getLessonMoveCheck,
    onLessonDrop: (...args) => moves.push(args),
  });
  assert.deepEqual(checks, [['lab', 9, { slotNumber: 1 }], ['lab', 10, { startTime: '12:00', endTime: '13:30' }]]);
  const targets = rendered.tree.root.findAll(node => node.type === 'Pressable' && /^schedule\.week_grid\.move_here,/.test(node.props.accessibilityLabel || ''));
  assert.equal(targets.length, 1, 'only the free cell is a target');
  const blocked = rendered.tree.root.findAll(node => node.type === 'View' && Array.isArray(node.props.style) && node.props.style.some(style => style?.opacity === 0.35));
  assert.equal(blocked.length, 1, 'the blocked cell is marked and cannot be focused');
  let ghost;
  await act(async () => { ghost = create(targets[0].props.children({ hovered: true, focused: false })); });
  assert.ok(ghost.root.findAll(node => node.type === 'Text').some(node => node.props.children === '12:00 – 13:30'), 'the ghost shows the time');
  await act(async () => targets[0].props.onPress());
  assert.deepEqual(moves, [[{ date: monday, lesson: timed }, tuesday, { startTime: '12:00', endTime: '13:30' }]]);
});

test('a drag opens the week up: every free cell of all seven days lights up, with a cell at its own time above and a slot past 23:59 below', async t => {
  const pastDayEndRow = { key: 'past:3', number: 3, start: '23:00', end: '00:20', pastDayEnd: true, cells: [[], []] };
  const rendered = await renderGrid(t, {
    grid: { ...timedGrid, spareRows: [], pastDayEndRow }, getLessonMoveCheck: () => () => 'available', onLessonDrop() {},
  });
  const area = () => rendered.tree.root.findByType(dragLayer.LessonDragArea).props;
  const targets = () => rendered.tree.root.findAll(node => node.type === 'Pressable' && /^schedule.week_grid.move_here,/.test(node.props.accessibilityLabel || ''));
  const source = { date: monday, lesson: timed };
  assert.equal(targets().length, 0);
  await act(async () => area().scrollProps.onLayout({ nativeEvent: { layout: { height: 360 } } }));
  assert.equal(area().rowHeights.length, 2, 'the added rows are hidden until a drag');
  assert.equal(area().dayCount, 2);
  const fits = (heights) => 52 + 12 * 2 + heights.reduce((sum, height) => sum + height + 6, 0) <= 360;

  const dropZones = () => rendered.tree.root.findAll(node => node.type === 'View' && node.props.testID === 'week-drop-zone');
  // As in the drag layer, the lift reports the row under the pointer, the class's own and last row, before the grid renders again.
  await act(async () => { const props = area(); props.onDragChange(true, source); props.onHoverRow(1); });
  assert.equal(area().dayCount, 7, 'the days without classes join');
  assert.equal(area().rowHeights.length, 4, 'a cell at its own time above, the slot past the day below');
  // Seven cells at their own time, and the free cells of slot 1 and of the timed row on all seven days.
  assert.equal(dropZones().length, 7 + 6 + 6, 'every free cell shows it takes the class');
  assert.equal(targets().length, 0, 'the drag layer draws the target, so the cells are not buttons');
  // The pointer passes over the cells during a drag; hovering one must not render a ghost without a moving class.
  for (const pressable of rendered.tree.root.findAll(node => node.type === 'Pressable' && typeof node.props.children === 'function')) {
    await act(async () => { create(React.createElement(React.Fragment, null, pressable.props.children({ hovered: true, focused: false }))); });
  }
  assert.ok(fits(area().rowHeights), 'the rows make room, so the slot past the day is in view without scrolling');
  assert.equal(area().getTarget(source, 0, 6), 'available', 'any day takes the class at a time of its own');
  assert.equal(area().getTarget(source, 3, 0), 'outside');
  assert.equal(area().getTarget(source, 3, 6), 'outside');
  assert.deepEqual(area().getTargetHint({ status: 'outside', rowIndex: 3, column: 0 }),
    { title: 3, message: 'schedule.week_grid.past_day_end' }, 'the title names the slot');
  assert.equal(area().getTargetHint({ status: 'blocked', rowIndex: 1, column: 0 }), null);
  assert.equal(rendered.tree.root.findAllByType('Prohibit').length, 7, 'every day marks the slot as closed');

  // Reaching the end of a week without spare slots keeps the slot past 23:59, also when the pointer moves onto it.
  await act(async () => area().onHoverRow(2));
  await act(async () => area().onHoverRow(3));
  assert.equal(area().rowHeights.length, 4, 'the slot past the day stays');
  assert.equal(area().getTarget(source, 3, 0), 'outside');

  await act(async () => area().onDragChange(false, source));
  assert.equal(dropZones().length, 0, 'the cells stop taking the class at once');
  // The extras leave the way they came, then the grid lets them go.
  await act(async () => new Promise(resolve => setTimeout(resolve, 500)));
  assert.equal(area().rowHeights.length, 2);
  assert.equal(area().dayCount, 2);
});

test('a drag held at the bottom shows the spare slots one by one and then the slot past 23:59', async t => {
  const spare = number => ({ key: `slot:${number}`, number, start: `1${number}:00`, end: `1${number}:45`, spare: true, cells: [[], []] });
  const pastDayEndRow = { key: 'past:5', number: 5, start: '23:00', end: '00:20', pastDayEnd: true, cells: [[], []] };
  const rendered = await renderGrid(t, {
    grid: { ...timedGrid, spareRows: [spare(3), spare(4)], pastDayEndRow }, getLessonMoveCheck: () => () => 'available', onLessonDrop() {},
  });
  const area = () => rendered.tree.root.findByType(dragLayer.LessonDragArea).props;
  await act(async () => area().onDragChange(true, { date: monday, lesson: timed }));
  assert.equal(area().rowHeights.length, 4, 'the cell at its own time and one spare slot at first');
  await act(async () => area().onReachEnd());
  assert.equal(area().rowHeights.length, 6, 'the last spare slot brings the slot past the day');
  await act(async () => area().onReachEnd());
  assert.equal(area().rowHeights.length, 6);
  assert.equal(area().getTarget({ date: monday, lesson: timed }, 5, 0), 'outside');
});

test('a class dropped on the cell at a time of its own asks for its start and end, and moves only once they are free', async t => {
  const moves = [];
  const check = (date, target) => (target.startTime === '12:30' ? 'blocked' : 'available');
  const rendered = await renderGrid(t, {
    grid: { ...timedGrid, days: timedGrid.days.map(day => ({ ...day, lessons: [] })) },
    getLessonMoveCheck: () => check, onLessonDrop: (...args) => moves.push(args),
  });
  const area = () => rendered.tree.root.findByType(dragLayer.LessonDragArea).props;
  const popover = () => rendered.tree.root.findAllByType('TimeRangePopover')[0];
  const source = { date: monday, lesson: timed };
  await act(async () => area().onDragChange(true, source));
  await act(async () => { const props = area(); props.onDragChange(false, source); props.onDrop(source, 0, 1); });
  assert.deepEqual(moves, [], 'nothing moves before the time is chosen');
  const request = popover().props.request;
  assert.equal(request.title, 'share.preview_custom_time');
  assert.equal(request.confirmLabel, 'schedule.week_grid.move_confirm');
  assert.deepEqual([request.start, request.end], ['08:30', '09:50'], 'a first guess as long as the first slot');
  assert.equal(request.validate('12:30', '13:00'), 'schedule.week_grid.own_time_taken');
  assert.equal(request.validate('14:00', '15:00'), null);
  assert.equal(area().rowHeights.length, 3, 'the week stays open while the time is chosen');
  await act(async () => popover().props.onConfirm({ start: '14:00', end: '15:00' }));
  assert.deepEqual(moves, [[source, tuesday, { startTime: '14:00', endTime: '15:00' }]]);
  assert.equal(popover().props.request, null, 'the question closes and fades out');
  // The extras leave the way they came, then the grid lets them go.
  await act(async () => new Promise(resolve => setTimeout(resolve, 500)));
  assert.equal(area().rowHeights.length, 2);
});

function loadTimeRangePopover(windowClass) {
  const scheduleTime = loadPure('src/utils/scheduleTime.js');
  const uiTokens = loadPure('src/config/uiTokens.js');
  const i18n = { t: key => key };
  const { TimePeriod, WebTimeChoices } = load('src/components/ui/WebTimePicker.jsx', {
    '../../context/TimeFormatContext': timeContext,
    react: React,
    'phosphor-react-native': { Clock: 'Clock', PencilSimple: 'PencilSimple' },
    '../../config/uiTokens': uiTokens,
    '../../utils/scheduleTime': scheduleTime,
    '../../utils/i18n': i18n,
  });
  return load('src/pages/Schedule/components/TimeRangePopover.jsx', {
    react: React,
    'react-native': reactNative,
    '../../../components/ui/AppButton': 'AppButton',
    '../../../components/ui/AppTextInput': 'AppTextInput',
    '../../../components/ui/Popover': 'Popover',
    '../../../components/ui/TabSwitcher': 'TabSwitcher',
    '../../../context/TimeFormatContext': timeContext,
    '../../../components/ui/WebTimePicker': { __esModule: true, default: 'WebTimePicker', TimePeriod, WebTimeChoices },
    '../../../config/layoutMetrics': loadPure('src/config/layoutMetrics.js'),
    '../../../config/uiTokens': uiTokens,
    '../../../hooks/useWindowClass': { default: () => ({ windowClass }), __esModule: true },
    '../../../utils/scheduleTime': scheduleTime,
    '../../../utils/i18n': i18n,
  }).default;
}

test('a custom start proposes an end one slot later until the end is chosen manually', async t => {
  const TimeRangePopover = loadTimeRangePopover('medium');
  const { suggestWeekGridOwnTime } = loadPure('src/utils/scheduleWeekGrid.js');
  const request = {
    ...suggestWeekGridOwnTime(grid, 0),
    title: 'Custom time', confirmLabel: 'Add class',
    validate: (start, end) => start === '17:00' && end === '18:20' ? 'Overlap' : null,
  };
  const confirmed = [];
  const render = (request) => React.createElement(TimeRangePopover, {
    request, themeColors, lang: 'en', onConfirm: range => confirmed.push(range), onClose() {},
  });
  let tree;
  await act(async () => { tree = create(render(request)); });
  t.after(async () => act(async () => tree.unmount()));
  const field = part => tree.root.findAllByType('WebTimePicker').find(node => node.props.label.endsWith('.' + part));
  const change = (part, value) => act(async () => field(part).props.onChange(value));
  const submit = () => tree.root.findAllByType('AppButton').find(node => node.props.label === 'Add class');
  assert.equal(tree.root.findAllByType('fieldset').length, 0, 'compact fields open the original picker');

  await change('start', '16:30');
  assert.equal(field('end').props.value, '17:50');
  await act(async () => submit().props.onPress());
  assert.deepEqual(confirmed, [{ start: '16:30', end: '17:50' }]);

  await change('start', '17:00');
  assert.equal(field('end').props.value, '18:20');
  assert.equal(submit().props.disabled, true, 'the suggested range is checked for overlaps');
  await change('start', '22:39');
  assert.equal(field('end').props.value, '23:59');
  await change('start', '22:40');
  assert.equal(field('end').props.value, '');
  assert.equal(submit().props.disabled, true);
  await change('end', '23:35');
  await change('start', '22:30');
  assert.equal(field('end').props.value, '23:35');
  assert.equal(submit().props.disabled, false);

  await act(async () => tree.update(render(null)));
  await act(async () => tree.update(render({ ...request, end: '09:15' })));
  await change('start', '16:30');
  assert.equal(field('end').props.value, '17:15', 'a new request uses its own slot duration');
});

test('a wide time popover accepts quick keyboard entry, shows the new end, and submits without a second picker', async t => {
  const TimeRangePopover = loadTimeRangePopover('expanded');
  const request = { start: '08:30', end: '09:50', title: 'Custom time', confirmLabel: 'Move class' };
  const confirmed = [];
  let tree;
  await act(async () => { tree = create(React.createElement(TimeRangePopover, {
    request, themeColors, lang: 'en', onConfirm: range => confirmed.push(range), onClose() {},
  })); });
  t.after(async () => act(async () => tree.unmount()));
  const fields = () => tree.root.findAllByType('AppTextInput');
  const start = () => fields()[0].props;
  const end = () => fields()[1].props;
  assert.equal(tree.root.findAllByType('WebTimePicker').length, 0);
  assert.match(start().accessibilityLabel, /\.start$/);
  assert.equal(start().selectTextOnFocus, true);

  for (const text of ['6', '64', '643']) await act(async () => start().onChangeText(text));
  assert.equal(start().value, '06:43');
  assert.equal(end().value, '08:03');
  await act(async () => end().onBlur());
  await act(async () => start().onChangeText('642'));
  assert.equal(end().value, '08:02', 'tabbing across the suggestion does not turn it into a manual end');

  for (const text of ['1', '12', '123', '1230']) await act(async () => start().onChangeText(text));
  assert.equal(start().value, '12:30');
  assert.equal(end().value, '13:50');
  await act(async () => start().onChangeText('25:10'));
  assert.equal(start()['aria-invalid'], true);
  await act(async () => start().onSubmitEditing());
  assert.deepEqual(confirmed, []);

  await act(async () => start().onChangeText('123'));
  await act(async () => start().onBlur());
  assert.equal(start().value, '01:23');
  await act(async () => end().onChangeText('2:59'));
  assert.equal(end().value, '02:59');
  await act(async () => end().onSubmitEditing());
  assert.deepEqual(confirmed, [{ start: '01:23', end: '02:59' }]);
});

test('12-hour input crosses noon and submits canonical times with a separate period per field', async t => {
  const Popover = loadTimeRangePopover('expanded');
  const confirmed = [];
  let tree;
  await act(async () => {
    tree = create(React.createElement(timeContext.TimeFormatContext.Provider, { value: getTimeFormat(false) },
      React.createElement(Popover, {
        request: { start: '11:30', end: '12:15', title: 'Custom time', confirmLabel: 'Move class' },
        themeColors, lang: 'en', onConfirm: value => confirmed.push(value), onClose() {},
      })));
  });
  t.after(async () => act(async () => tree.unmount()));
  const fields = () => tree.root.findAllByType('AppTextInput').map(node => node.props);
  const periods = () => tree.root.findAllByType('select').map(node => node.props);
  assert.deepEqual(fields().map(field => field.value), ['11:30', '12:15']);
  assert.deepEqual(periods().map(field => field.value), ['AM', 'PM']);
  assert.equal(tree.root.findAllByType('fieldset')[0].findAllByType('input').length, 12);
  await act(async () => fields()[0].onChangeText('00:05'));
  assert.equal(fields()[0]['aria-invalid'], true);
  await act(async () => fields()[0].onChangeText('01:05'));
  await act(async () => periods()[0].onChange({ target: { value: 'PM' } }));
  assert.equal(fields()[1].value, '01:50');
  await act(async () => fields()[1].onSubmitEditing());
  assert.deepEqual(confirmed, [{ start: '13:05', end: '13:50' }]);
});

test('the wide popover switches the quick choice grid and keyboard focus together', async t => {
  const TimeRangePopover = loadTimeRangePopover('expanded');
  const request = { start: '08:30', end: '09:50', title: 'Custom time', confirmLabel: 'Add class' };
  const focusCalls = [];
  let tree;
  await act(async () => { tree = create(React.createElement(TimeRangePopover, {
    request, themeColors, lang: 'en', onConfirm() {}, onClose() {},
  }), {
    createNodeMock: element => element.type === 'AppTextInput'
      ? { focus: options => focusCalls.push([element.props.accessibilityLabel.split('.').at(-1), options]) }
      : null,
  }); });
  t.after(async () => act(async () => tree.unmount()));
  const tabs = () => tree.root.findByType('TabSwitcher').props;
  const fields = () => tree.root.findAllByType('AppTextInput').map(node => node.props);
  const radios = part => tree.root.findAllByType('fieldset').find(node => node.props['data-part'] === part).findAllByType('input');
  const choose = (part, label) => act(async () => radios(part).find(item =>
    item.parent.findByType('span').props.children === label).props.onChange());

  assert.equal(tabs().activeTab, 'start');
  assert.deepEqual([radios('hours').length, radios('minutes').length], [24, 12]);
  assert.equal(radios('hours')[8].props.checked, true);
  await choose('hours', '06');
  await choose('minutes', '45');
  assert.deepEqual(fields().map(field => field.value), ['06:45', '08:05']);

  await act(async () => tabs().onTabPress('end'));
  assert.equal(tabs().activeTab, 'end');
  assert.deepEqual(focusCalls, [['end', { preventScroll: true }]]);
  await choose('minutes', '25');
  assert.deepEqual(fields().map(field => field.value), ['06:45', '08:25']);
  await act(async () => tabs().onTabPress('start'));
  assert.equal(tabs().activeTab, 'start');
  assert.deepEqual(focusCalls.at(-1), ['start', { preventScroll: true }]);
  await choose('hours', '07');
  assert.deepEqual(fields().map(field => field.value), ['07:45', '08:25']);
  await act(async () => fields()[1].onFocus());
  assert.equal(tabs().activeTab, 'end', 'focusing a field directly still changes the grid target');
});

test('editing opens the week up for adding a class anywhere, the extras a step quieter, and closes it again', async t => {
  const spare = { key: 'slot:2', number: 2, start: '10:00', end: '11:20', spare: true, cells: [[], []] };
  const visibleEnds = [];
  const rendered = await renderGrid(t, {
    grid: { ...grid, days: grid.days.map(day => ({ ...day, lessons: [] })), spareRows: [spare] },
    onVisibleEndDateChange: date => visibleEnds.push(date),
  });
  const editCells = () => rendered.tree.root.findAll(node => node.type === 'Pressable' && node.props.accessibilityLabel?.startsWith('schedule.lesson_editor.new_lesson,'));
  const headers = () => rendered.tree.root.findAll(node => node.props.dataSet?.planitAppear === 'column' && node.props.accessibilityLabel);
  // The scroll view holds the day headers and then one child per row.
  const gridRows = () => rendered.tree.root.findByType('ScrollView').props.children.slice(1);
  const styleOf = node => Object.assign({}, ...[].concat(typeof node.props.style === 'function' ? node.props.style({}) : node.props.style).flat(Infinity).filter(Boolean));

  await rendered.update({ editing: true });
  assert.equal(gridRows().length, 3, 'a cell at its own time, the slot and a spare slot');
  assert.deepEqual(gridRows().map(row => row.props.dataSet.planitAppear ?? null), ['row', null, 'row'], 'the added rows grow in');
  assert.equal(headers().length, 5, 'Wednesday to Sunday widen in');
  assert.equal(visibleEnds.at(-1).getDay(), 0, 'the reported range ends on Sunday');
  assert.equal(editCells().length, 7 + 6 + 7, 'every free cell adds a class');
  const cell = label => editCells().find(node => node.props.accessibilityLabel.endsWith(label));
  const monday = editCells().find(node => node.props.accessibilityLabel.includes(', 0') && node.props.accessibilityLabel.endsWith(', 08:30'));
  assert.equal(styleOf(monday).opacity, undefined, 'a day of the week keeps its colour');
  const sunday = editCells().filter(node => node.props.accessibilityLabel.endsWith(', 08:30')).at(-1);
  assert.equal(styleOf(sunday).opacity, 0.5, 'an added day is quieter');
  assert.equal(styleOf(cell(', share.preview_custom_time')).opacity, 0.5, 'so is the cell at a time of its own');
  const callsBefore = rendered.calls.length;
  await act(async () => cell(', 10:00').props.onPress({ nativeEvent: { detail: 1 } }));
  assert.equal(rendered.calls.length, callsBefore, 'a click while the week still reshapes is ignored');
  await act(async () => new Promise(resolve => setTimeout(resolve, 500)));
  await act(async () => cell(', 10:00').props.onPress({ nativeEvent: { detail: 1 } }));
  assert.deepEqual(rendered.calls.at(-1).slice(0, 3), ['add', grid.days[0].date, 2], 'a spare slot is added as itself');

  await act(async () => cell(', share.preview_custom_time').props.onPress({ nativeEvent: { detail: 1 } }));
  const popover = () => rendered.tree.root.findAllByType('TimeRangePopover')[0];
  assert.equal(popover().props.request.confirmLabel, 'schedule.week_grid.add_confirm');
  await rendered.update({ editing: false });
  assert.ok(popover().props.request, 'leaving editing keeps the question open');
  await act(async () => popover().props.onConfirm({ start: '18:00', end: '19:00' }));
  assert.deepEqual(rendered.calls.at(-1), ['add', grid.days[0].date, null, { start: '18:00', end: '19:00' }]);
  // The extras leave the way they came, then the grid lets them go.
  await act(async () => new Promise(resolve => setTimeout(resolve, 500)));
  assert.equal(gridRows().length, 1, 'the week closes again');
  assert.equal(visibleEnds.at(-1), tuesday, 'the reported range returns to the original final column');
});

test('editing a single slot fills the measured viewport and keeps the added rows until closing finishes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const spares = Array.from({ length: 6 }, (_, index) => ({
    key: `slot:${index + 2}`, number: index + 2, start: `${10 + index}:00`, end: `${10 + index}:45`,
    spare: true, cells: [[], []],
  }));
  const rendered = await renderGrid(t, { grid: { ...grid, spareRows: spares } });
  const scroll = () => rendered.tree.root.findByType('ScrollView');
  const rows = () => scroll().props.children.slice(1);
  assert.equal(rows().length, 1);
  await rendered.update({ editing: true });
  await act(async () => scroll().props.onLayout({ nativeEvent: { layout: { height: 900 } } }));
  assert.equal(rows().length, 5, 'the own-time row, the existing slot and three spare slots fill the window');
  const heights = rows().map(row => row.props.style.flat(Infinity).find(style => style?.height).height);
  assert.ok(52 + 24 + heights.reduce((sum, height) => sum + height + 6, 0) >= 895, 'no unused space below the cells');
  await act(async () => t.mock.timers.tick(600));
  const lastCell = rendered.tree.root.findAll(node => node.type === 'Pressable'
    && node.props.accessibilityLabel?.startsWith('schedule.lesson_editor.new_lesson,')
    && node.props.accessibilityLabel.endsWith(', 12:00'))[0];
  await act(async () => lastCell.props.onPress({ nativeEvent: { detail: 1 } }));
  assert.deepEqual(rendered.calls.at(-1).slice(0, 3), ['add', monday, 4], 'a filler cell adds its actual slot');

  await rendered.update({ editing: false });
  assert.equal(rows().length, 5, 'all added rows stay for their closing animation');
  await act(async () => t.mock.timers.tick(600));
  assert.equal(rows().length, 1, 'viewing returns to the original slot');
  await rendered.update({ editing: true });
  assert.equal(rows().length, 5, 'reopening fills the viewport again');
});

test('closing the week plays the opening backwards: the extras fade and give their room back, then go', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const spare = { key: 'slot:2', number: 2, start: '10:00', end: '11:20', spare: true, cells: [[], []] };
  const rendered = await renderGrid(t, { grid: { ...grid, days: grid.days.map(day => ({ ...day, lessons: [] })), spareRows: [spare] } });
  const rows = () => rendered.tree.root.findByType('ScrollView').props.children.slice(1);
  const scroll = () => rendered.tree.root.findByType('ScrollView');
  await act(async () => scroll().props.onLayout({ nativeEvent: { layout: { height: 360 } } }));
  await rendered.update({ editing: true });
  await act(async () => t.mock.timers.tick(600));
  const openHeights = rows().map(row => [].concat(row.props.style).flat(Infinity).find(style => style?.height)?.height);

  await rendered.update({ editing: false });
  assert.deepEqual(rows().map(row => row.props.dataSet?.planitAppear ?? null), ['row-out', null, 'row-out'], 'the extra rows leave');
  assert.deepEqual(rows().map(row => row.props.pointerEvents ?? null), ['none', null, 'none'], 'and take no clicks on their way out');
  const heights = rows().map(row => [].concat(row.props.style).flat(Infinity).find(style => style?.height)?.height);
  assert.equal(heights[0], openHeights[0], 'a leaving row shrinks from the height it had');
  assert.ok(heights[1] > openHeights[1], 'the row that stays already takes the room it will have');
  const leavingHeaders = rendered.tree.root.findAll(node => node.props.dataSet?.planitAppear === 'column-out' && node.props.accessibilityLabel);
  assert.equal(leavingHeaders.length, 5, 'the added days leave too');
  assert.ok(String(scroll().props.contentContainerStyle.flat(Infinity).find(style => style?.['--planit-grid-gap'])['--planit-grid-gap']).endsWith('px'),
    'the gap they give back is known to the styles');
  await act(async () => t.mock.timers.tick(480));
  assert.equal(rows().length, 1, 'then they are gone');
  assert.equal(rendered.tree.root.findAll(node => node.props.dataSet?.planitAppear === 'column-out').length, 0);

  await rendered.update({ editing: true });
  await rendered.update({ editing: false });
  await rendered.update({ editing: true });
  assert.deepEqual(rows().map(row => row.props.dataSet?.planitAppear ?? null), ['row', null, 'row'], 'opening again mid-close brings them back');
});

test('while the week changes shape its cards keep their size and its rows ease, then both settle', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const rendered = await renderGrid(t, { grid: { ...grid, days: grid.days.map(day => ({ ...day, lessons: [] })) } });
  const card = () => rendered.tree.root.findByType('LessonCard');
  const easing = () => rendered.tree.root.findByType('ScrollView').props.children.slice(1)
    .filter(row => row.props.dataSet?.planitGridRow === 'resizing').length;
  const gate = card().props.resizeGate;
  assert.equal(gate.active, false);
  assert.equal(easing(), 0, 'a window resize is followed at once');
  await rendered.update({ editing: true });
  assert.equal(card().props.resizeGate, gate, 'the cards hear of a reshape through one gate, not a prop that renders them');
  assert.equal(gate.active, true, 'cards keep their size while the week opens up');
  assert.equal(easing(), 2, 'every row eases to its new height');
  await act(async () => t.mock.timers.tick(539));
  assert.equal(gate.active, true);
  await act(async () => t.mock.timers.tick(1));
  assert.equal(gate.active, false, 'then each takes its final size once');
  assert.equal(easing(), 0);
  await rendered.update({ editing: false });
  assert.equal(gate.active, true, 'closing the week is a change of shape too');
});

test('the renders that finish opening the week leave its cells alone', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let cellRenders = 0;
  const rendered = await renderGrid(t, { getLessonTaskCount: () => { cellRenders += 1; return 0; } });
  await rendered.update({ editing: true });
  const opened = cellRenders;
  assert.ok(opened > 0, 'opening moves the class one row down');
  await act(async () => t.mock.timers.tick(600));
  assert.equal(cellRenders, opened, 'settling and the end of the resize render no cell');
  await rendered.update({ editing: true, themeColors });
  assert.equal(cellRenders, opened, 'nor does the screen rendering again around the grid');
  await rendered.update({ editing: false });
  assert.equal(cellRenders, opened, 'closing leaves the class alone while the extras leave');
});

test('a row that becomes too low for patterns drops them only after the week has settled', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const spare = { key: 'slot:2', number: 2, start: '10:00', end: '11:20', spare: true, cells: [[], []] };
  const rendered = await renderGrid(t, { grid: { ...grid, days: grid.days.map(day => ({ ...day, lessons: [] })), spareRows: [spare] } });
  const card = () => rendered.tree.root.findByType('LessonCard');
  await act(async () => rendered.tree.root.findByType('ScrollView').props.onLayout({ nativeEvent: { layout: { height: 360 } } }));
  assert.equal(card().props.decorationsReady, true);
  await rendered.update({ editing: true });
  assert.equal(card().props.decorationsReady, true, 'kept while the rows move');
  await act(async () => t.mock.timers.tick(540));
  assert.equal(card().props.decorationsReady, false, 'the lower row drops them once settled');
});

test('while the week opens up for a drag no cell takes the class, and the drag layer is told', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const rendered = await renderGrid(t, { grid: timedGrid, getLessonMoveCheck: () => () => 'available', onLessonDrop() {} });
  const area = () => rendered.tree.root.findByType(dragLayer.LessonDragArea).props;
  assert.equal(area().settling, false);
  await act(async () => area().onDragChange(true, { date: monday, lesson: timed }));
  assert.equal(area().settling, true, 'the week is still changing shape');
  await act(async () => t.mock.timers.tick(479));
  assert.equal(area().settling, true);
  await act(async () => t.mock.timers.tick(1));
  assert.equal(area().settling, false, 'it settles once its rows and days have moved');
});

test('Shift keeps button-opened editing active until release, while shortcuts leave the button mode alone', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const useWeekEditMode = loadPure('src/pages/Schedule/useWeekEditMode.js').default;
  let state;
  let enabled = true;
  function Probe() {
    state = useWeekEditMode(enabled);
    return null;
  }
  let tree;
  await act(async () => { tree = create(React.createElement(Probe)); });
  t.after(async () => act(async () => tree.unmount()));
  const press = (key, type = 'keydown', extra = {}) => act(async () => windowListeners.get(type)({ key, repeat: false, target: {}, ...extra }));

  await press('Shift');
  await press('Tab');
  await act(async () => t.mock.timers.tick(500));
  assert.equal(state.editing, false, 'Shift+Tab is a shortcut');
  await press('Shift', 'keyup');
  await press('Shift', 'keydown', { target: { tagName: 'INPUT' } });
  await act(async () => t.mock.timers.tick(500));
  assert.equal(state.editing, false, 'not while typing');

  await press('Shift');
  await act(async () => t.mock.timers.tick(200));
  assert.deepEqual([state.editing, state.locked], [true, false]);
  await press('Shift', 'keyup');
  assert.equal(state.editing, false, 'letting go closes it');

  await act(async () => state.toggle());
  assert.deepEqual([state.editing, state.locked], [true, true], 'the button opens it without a key');
  await press('Shift');
  await act(async () => t.mock.timers.tick(100));
  assert.deepEqual([state.editing, state.locked], [true, true], 'pressing Shift keeps editing open');
  await press('Shift', 'keyup');
  assert.deepEqual([state.editing, state.locked], [false, false], 'releasing even a short standalone press closes editing');

  await act(async () => state.toggle());
  await press('Shift');
  await act(async () => t.mock.timers.tick(200));
  assert.deepEqual([state.editing, state.locked], [true, true], 'holding Shift keeps button-opened editing active');
  await press('Shift', 'keydown', { repeat: true });
  assert.equal(state.editing, true, 'key repeat keeps editing active');
  await press('Shift', 'keyup');
  assert.deepEqual([state.editing, state.locked], [false, false], 'releasing Shift also switches the button off');

  await act(async () => state.toggle());
  await press('Shift');
  await press('Tab');
  await act(async () => t.mock.timers.tick(200));
  await press('Shift', 'keyup');
  assert.deepEqual([state.editing, state.locked], [true, true], 'Shift+Tab preserves button-opened editing');
  await press('Shift', 'keydown', { target: { tagName: 'INPUT' } });
  await act(async () => t.mock.timers.tick(200));
  await press('Shift', 'keyup');
  assert.equal(state.editing, true, 'typing with Shift preserves button-opened editing');

  await press('Shift');
  await act(async () => t.mock.timers.tick(200));
  assert.equal(state.editing, true);
  await act(async () => windowListeners.get('blur')());
  await press('Shift', 'keyup');
  assert.equal(state.editing, true, 'a release after losing window focus leaves the button mode alone');
  await act(async () => state.toggle());
  assert.equal(state.editing, false, 'pressing the button again closes it');

  await act(async () => state.toggle());
  enabled = false;
  await act(async () => tree.update(React.createElement(Probe)));
  assert.equal(state.editing, false, 'without a week to open up there is nothing to edit');
});
test('a drag asks the grid about each cell and drops into a slot or an own time; its click does not open the class', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const moves = [];
  const getLessonMoveCheck = source => (date, target) => (source.lesson === timed && target.slotNumber === 1 ? 'blocked' : 'available');
  const rendered = await renderGrid(t, { grid: timedGrid, getLessonMoveCheck, onLessonDrop: (...args) => moves.push(args) });
  const area = rendered.tree.root.findByType(dragLayer.LessonDragArea).props;
  assert.equal(rendered.tree.root.findAllByType(dragLayer.DraggableLesson).length, 2);
  const source = { date: monday, lesson: timed };
  await act(async () => area.onDragChange(true, source));
  assert.equal(area.getTarget(source, 1, 0), 'source');
  assert.equal(area.getTarget(source, 0, 1), 'blocked', 'a cell with another class');
  assert.equal(area.getTarget(source, 0, 0), 'blocked', 'what the check rejects');
  assert.equal(area.getTarget(source, 1, 1), 'available');
  area.onDrop(source, 1, 1);
  area.onDrop(source, 0, 0);
  assert.deepEqual(moves, [
    [source, tuesday, { startTime: '12:00', endTime: '13:30' }],
    [source, monday, { slotNumber: 1 }],
  ]);
  let ghost;
  await act(async () => { ghost = create(React.createElement(React.Fragment, null, area.renderGhost(source, 1, 1))); });
  assert.ok(ghost.root.findAll(node => node.type === 'Text').some(node => node.props.children === '12:00 – 13:30'));
  await act(async () => area.onDragChange(false, source));
  const mathCard = () => rendered.tree.root.findAllByType('LessonCard').find(node => node.props.lesson === lesson);
  await act(async () => mathCard().props.onPress(lesson, { nativeEvent: { detail: 0 } }));
  assert.deepEqual(rendered.calls, [], 'the release of a drag is not a click');
  t.mock.timers.tick(400);
  await act(async () => mathCard().props.onPress(lesson, { nativeEvent: { detail: 0 } }));
  assert.deepEqual(rendered.calls.map(([name]) => name), ['open']);
  assert.equal(rendered.tree.root.findAllByType('ScrollView').length, 0, 'the drag area owns the scrolling grid');
});

test('where cards can be dragged a long press does not edit; double click still does', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const rendered = await renderGrid(t, { getLessonMoveCheck: () => () => 'available', onLessonDrop() {} });
  assert.equal(rendered.card().props.onLongPress, undefined);
  await act(async () => rendered.card().props.onPress(lesson, { nativeEvent: { detail: 2 } }));
  assert.deepEqual(rendered.calls.map(([name]) => name), ['edit']);
});

test('only the day headers stick; every row is its own child of the scrolling grid, so rows keep their gap', async t => {
  for (const props of [{}, { getLessonMoveCheck: () => () => 'available', onLessonDrop() {} }]) {
    const rendered = await renderGrid(t, { grid: timedGrid, ...props });
    const scroller = props.onLessonDrop
      ? rendered.tree.root.findByType(dragLayer.LessonDragArea).props
      : rendered.tree.root.findByType('ScrollView').props;
    const children = React.Children.toArray(scroller.children);
    assert.equal(children.length, 1 + timedGrid.rows.length, 'the headers and each row');
    assert.ok(children[0].props.style.some(style => style?.height === 52), 'the first child is the day headers');
    assert.deepEqual((scroller.scrollProps || scroller).stickyHeaderIndices, [0]);
  }
});

test('previews and grids without moving keep a plain scroll view and no drag layer', async t => {
  const rendered = await renderGrid(t);
  assert.equal(rendered.tree.root.findAllByType(dragLayer.LessonDragArea).length, 0);
  assert.equal(rendered.tree.root.findAllByType('ScrollView').length, 1);
});

test('editing grows the week while the pointer is at its bottom edge or has left the window through it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0;
  Object.assign(global.window, {
    requestAnimationFrame: callback => setTimeout(() => callback(now += 16), 16),
    cancelAnimationFrame: clearTimeout,
    getComputedStyle: () => ({ overflowY: 'visible' }),
  });
  t.after(() => { delete global.window.requestAnimationFrame; delete global.window.cancelAnimationFrame; delete global.window.getComputedStyle; });
  const spare = number => ({ key: `slot:${number}`, number, start: `1${number}:00`, end: `1${number}:45`, spare: true, cells: [[], []] });
  const element = extra => React.createElement(WeekGrid, {
    grid: { ...grid, days: grid.days.map(day => ({ ...day, lessons: [] })), spareRows: [spare(2), spare(3), spare(4), spare(5)] },
    themeColors, lang: 'uk', onAddLesson() {}, ...extra,
  });
  const frame = { top: 100, bottom: 700, left: 200, right: 1200, height: 600 };
  let tree;
  await act(async () => { tree = create(element(), { createNodeMock: () => ({ getBoundingClientRect: () => frame }) }); });
  t.after(async () => act(async () => tree.unmount()));
  const gridRows = () => tree.root.findByType('ScrollView').props.children.slice(1);
  assert.equal(windowListeners.has('pointermove'), false, 'the pointer is watched only while editing');
  await act(async () => tree.update(element({ editing: true })));
  const rowsAtFirst = gridRows().length;
  const move = (clientX, clientY) => act(async () => windowListeners.get('pointermove')({ clientX, clientY }));
  // One frame at a time, as the browser would run them.
  const wait = async ms => {
    for (let elapsed = 0; elapsed < ms; elapsed += 16) await act(async () => t.mock.timers.tick(16));
  };

  await move(600, 400);
  await wait(1000);
  assert.equal(gridRows().length, rowsAtFirst, 'the middle of the week leaves it as it is');
  await move(100, 690);
  await wait(1000);
  assert.equal(gridRows().length, rowsAtFirst, 'the bottom of the sidebar is not the week');

  await move(600, 690);
  await wait(16);
  assert.equal(gridRows().length, rowsAtFirst + 1, 'the next slot comes in at once');
  await wait(100);
  assert.equal(gridRows().length, rowsAtFirst + 1, 'then one slot a moment');
  await move(600, 400);
  await wait(1000);
  assert.equal(gridRows().length, rowsAtFirst + 1, 'moving away stops the growth');

  await act(async () => windowListeners.get('mouseout')({ relatedTarget: null, clientX: 600, clientY: 699 }));
  await wait(1000);
  assert.equal(gridRows().length, rowsAtFirst + 2, 'leaving the window through the bottom shows every spare slot');

  await act(async () => tree.update(element({ editing: false })));
  assert.equal(windowListeners.has('pointermove'), false);
});

test('WeekLessonCard keeps memoized press handlers across task count updates', async t => {
  let count = 1;
  const rendered = await renderGrid(t, { getLessonTaskCount: () => count });
  const initialPress = rendered.card().props.onPress;
  const initialLongPress = rendered.card().props.onLongPress;
  assert.equal(rendered.card().props.taskCount, 1);

  count = 4;
  await rendered.update({ getLessonTaskCount: () => count });
  assert.equal(rendered.card().props.taskCount, 4);
  assert.equal(rendered.card().props.onPress, initialPress, 'onPress stays memoized when taskCount updates');
  assert.equal(rendered.card().props.onLongPress, initialLongPress, 'onLongPress stays memoized when taskCount updates');
});

test('web edit mode caches scroll container lookups and avoids redundant frame measurements', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0;
  let computedStyleCalls = 0;
  let rectCalls = 0;
  const scrollHost = { scrollTop: 0, scrollHeight: 1200, isConnected: true, parentElement: null };
  Object.assign(global.window, {
    requestAnimationFrame: callback => setTimeout(() => callback(now += 16), 16),
    cancelAnimationFrame: clearTimeout,
    getComputedStyle: () => {
      computedStyleCalls += 1;
      return { overflowY: 'auto' };
    },
  });
  t.after(() => { delete global.window.requestAnimationFrame; delete global.window.cancelAnimationFrame; delete global.window.getComputedStyle; });
  const spare = number => ({ key: `slot:${number}`, number, start: `1${number}:00`, end: `1${number}:45`, spare: true, cells: [[], []] });
  const element = extra => React.createElement(WeekGrid, {
    grid: { ...grid, days: grid.days.map(day => ({ ...day, lessons: [] })), spareRows: [spare(2), spare(3), spare(4), spare(5)] },
    themeColors, lang: 'uk', onAddLesson() {}, ...extra,
  });
  const frame = { top: 100, bottom: 700, left: 200, right: 1200, height: 600 };
  let tree;
  await act(async () => {
    tree = create(element(), {
      createNodeMock: () => ({
        parentElement: scrollHost,
        getBoundingClientRect: () => {
          rectCalls += 1;
          return frame;
        },
      }),
    });
  });
  t.after(async () => act(async () => tree.unmount()));

  await act(async () => tree.update(element({ editing: true })));
  const rectCallsAfterMount = rectCalls;
  const move = (clientX, clientY) => act(async () => windowListeners.get('pointermove')({ clientX, clientY }));

  for (let i = 0; i < 10; i += 1) await move(400 + i * 5, 300);
  assert.equal(rectCalls, rectCallsAfterMount, 'pointer moves reuse cached frame rect instead of measuring every event');

  await move(600, 690);
  for (let elapsed = 0; elapsed < 240; elapsed += 16) await act(async () => t.mock.timers.tick(16));
  assert.equal(computedStyleCalls, 1, 'scroll container is resolved once per edit session, not every rAF frame');
  assert.equal(scrollHost.scrollTop, 1200);
  await act(async () => tree.update(element({ editing: false })));
});
