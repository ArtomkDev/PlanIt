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
const clock = load('src/hooks/useNowTick.js', {
  react: React,
  '../utils/plannerClock': require('../src/utils/plannerClock.js'),
  'react-native': { AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
});
const WeekGridModule = load('src/pages/Schedule/components/WeekGrid.jsx', {
  react: React,
  'react-native': reactNative,
  'phosphor-react-native': { Plus: 'Plus', Prohibit: 'Prohibit' },
  '../../../context/TimeFormatContext': timeContext,
  '../../../context/SnowEdgeContext': require('../src/context/SnowEdgeContext.js'),
  './LessonCard': {
    __esModule: true, default: 'LessonCard',
    getLessonCardRadius: (compact, style, radius) => radius ?? (style === 'plain' ? 6 : compact ? 14 : 18),
  },
  '../../../utils/timeLayout': loadPure('src/utils/timeLayout.js'),
  '../../../context/DayScheduleProvider': { DayScheduleProvider: ({ children }) => children },
  '../../../hooks/useNowTick': clock,
  '../../../utils/plannerClock': require('../src/utils/plannerClock.js'),
  '../../../hooks/useReducedMotionPreference': { __esModule: true, default: () => reducedMotion },
  '../../../config/motion': load('src/config/motion.js', {}),
  '../../../utils/scheduleTime': loadPure('src/utils/scheduleTime.js'),
  '../../../utils/scheduleWeekGrid': loadPure('src/utils/scheduleWeekGrid.js'),
  '../../../utils/scheduleDisplay': { formatDurationLabel: minutes => `${minutes} min` },
  '../weekGridLayout': loadPure('src/pages/Schedule/weekGridLayout.js'),
  './LessonDragLayer': dragLayer,
  './TimeRangePopover': { __esModule: true, default: 'TimeRangePopover' },
  '../../../utils/i18n': { t: (key, _lang, params) => (key === 'locale' ? 'uk-UA' : params?.number ?? key) },
});
const WeekGrid = WeekGridModule.default;

const monday = new Date(2026, 10, 9);
const tuesday = new Date(2026, 10, 10);
const lesson = { index: 0, subjectId: 'math', slotNumber: 1, timeInfo: { start: '08:30', end: '09:50' } };
const slotRow = (number, start, end, extra) => ({
  key: `slot:${number}`, number, start, end, cells: [[], []], own: [[], []], blocked: [false, false], ...extra,
});
const spareRow = (number, start, end) => slotRow(number, start, end, { spare: true, own: undefined });
const grid = {
  weekStart: monday,
  hasLessons: true,
  days: [{ date: monday, dayIndex: 0, lessons: [] }, { date: tuesday, dayIndex: 1, lessons: [lesson] }],
  rows: [slotRow(1, '08:30', '09:50', { cells: [[], [lesson]] })],
};
// Monday also has a class at a time of its own, drawn from the second slot, where it starts.
const timed = { index: 1, subjectId: 'lab', slotNumber: null, timeInfo: { start: '12:00', end: '13:30' } };
const timedGrid = {
  ...grid,
  days: [{ ...grid.days[0], lessons: [timed] }, grid.days[1]],
  rows: [...grid.rows, slotRow(2, '12:00', '13:20', { own: [[timed], []], blocked: [true, false] })],
};
const themeColors = { accentColor: '#0ac', backgroundColor: '#111', backgroundColor2: '#222', textColor: '#fff', textColor2: '#aaa' };

// The scroll view holds the day headers and one view with the rows, which starts with the marks beside them.
const rowsViewOf = tree => tree.root.findByType('ScrollView').props.children[1];
const gridRowsOf = tree => rowsViewOf(tree).props.children[1];
const heightOf = row => row.props.style.flat(Infinity).find(style => style?.height).height;
const placeOf = view => Object.assign({}, ...view.props.style.flat(Infinity).filter(Boolean));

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

test('changing the clock separates AM and PM on short rows without moving the week', async t => {
  const slots = [...grid.rows, slotRow(2, '11:50', '12:10'), slotRow(3, '12:30', '13:50')];
  const week = React.createElement(WeekGrid, { grid: { ...grid, rows: slots }, themeColors, lang: 'uk' });
  const render = is24Hour => React.createElement(timeContext.TimeFormatContext.Provider, { value: getTimeFormat(is24Hour) }, week);
  let tree;
  await act(async () => { tree = create(render(true)); });
  t.after(async () => act(async () => tree.unmount()));
  const labels = () => tree.root.findAllByType('Text').map(node => node.props.children);
  const heights = gridRowsOf(tree).map(heightOf);
  assert.ok(labels().includes('11:50–12:10'));
  await act(async () => tree.update(render(false)));
  assert.ok(labels().includes('11:50 AM'));
  assert.ok(labels().includes('12:10 PM'));
  assert.deepEqual(gridRowsOf(tree).map(heightOf), heights);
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
  const [height] = gridRowsOf(grid.tree).map(heightOf);
  await layout(840, 800);
  assert.ok(gridRowsOf(grid.tree).map(heightOf)[0] > height, 'a new height still lays the rows out');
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
  const rendered = await renderGrid(t, { grid: { ...grid, rows: [...grid.rows, slotRow(2, '10:00', '11:20')] } });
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

test('a class at a time of its own covers its hours, and its times stand beside the grid when no slot names them', async t => {
  const long = { index: 1, subjectId: 'lab', slotNumber: null, timeInfo: { start: '09:00', end: '13:00' } };
  const rendered = await renderGrid(t, { grid: {
    ...grid,
    days: [{ ...grid.days[0], lessons: [long] }, grid.days[1]],
    rows: [slotRow(1, '08:30', '09:50', { cells: [[], [lesson]], own: [[long], []], blocked: [true, false] }), slotRow(2, '10:10', '11:30', { blocked: [true, false] })],
  } });
  const cards = () => rendered.tree.root.findAll(node => node.type === 'View' && node.props.dataSet?.planitGridCard);
  const [longCard, slotCard] = cards().map(placeOf);
  const [first, second] = gridRowsOf(rendered.tree).map(heightOf);
  assert.equal(slotCard.top, 0);
  assert.equal(slotCard.bottom, 0, 'a class as long as its slot fills the cell');
  assert.ok(longCard.top > 0 && longCard.top < first, 'the class starts inside the first slot');
  assert.ok(longCard.top + longCard.height > first + second, 'and ends below the second one');
  assert.ok(longCard.height > slotCard.height || longCard.height > first * 2, 'four hours are taller than one slot');
  const texts = rendered.tree.root.findAllByType('Text').map(node => node.props.children);
  assert.ok(texts.includes('13:00'), 'no slot ends at 13:00, so the grid names it');
  const [firstRow, secondRow] = gridRowsOf(rendered.tree).map(row => placeOf(row).zIndex);
  assert.ok(firstRow > secondRow, 'the class is drawn over the rows below the one it starts in');
});

test('free hours nobody uses fold away with their length', async t => {
  const rendered = await renderGrid(t, { grid: timedGrid });
  const texts = rendered.tree.root.findAllByType('Text').map(node => node.props.children);
  assert.ok(texts.includes('130 min'), 'from 09:50 to 12:00');
});

test('weeks of one cycle share a scale, so they line up side by side', async t => {
  const viewport = { nativeEvent: { layout: { width: 1200, height: 700 } } };
  const heightWith = async ownTimes => {
    const rendered = await renderGrid(t, { grid: { ...grid, ownTimes } });
    await act(async () => rendered.tree.root.findByType('ScrollView').props.onLayout(viewport));
    return heightOf(gridRowsOf(rendered.tree)[0]);
  };
  const evening = { timeInfo: { start: '11:00', end: '17:30' } };
  const own = await renderGrid(t, { grid: { ...grid, ownTimes: [evening], days: [{ ...grid.days[0], lessons: [{ ...timed, ...evening }] }, grid.days[1]] } });
  await act(async () => own.tree.root.findByType('ScrollView').props.onLayout(viewport));
  assert.equal(await heightWith([evening]), heightOf(gridRowsOf(own.tree)[0]));
  assert.ok(await heightWith([]) > await heightWith([evening]), 'without that class the slot would be taller');
});

test('two classes at one time stand side by side, each a card of its own', async t => {
  const pair = [
    { index: 0, subjectId: 'math', slotNumber: 1, timeInfo: { start: '08:30', end: '09:50' } },
    { index: 1, subjectId: 'art', slotNumber: 1, timeInfo: { start: '08:30', end: '09:50' } },
  ];
  const rendered = await renderGrid(t, { grid: {
    ...grid, days: [{ ...grid.days[0], lessons: pair }, { ...grid.days[1], lessons: [] }],
    rows: [slotRow(1, '08:30', '09:50', { cells: [pair, []] })],
  } });
  const cards = rendered.tree.root.findAll(node => node.type === 'View' && node.props.dataSet?.planitGridCard);
  assert.deepEqual(cards.map(placeOf).map(({ left, right }) => [left, right]), [[0, '50%'], ['50%', 0]]);
  assert.deepEqual(rendered.tree.root.findAllByType('LessonCard').map(node => node.props.narrow), [true, true]);

  const focused = [];
  const elements = pair.map((_, index) => ({ focus: () => focused.push(index), closest: () => ({}) }));
  const [cell] = rendered.tree.root.findAll(node => node.type === 'View' && node.props.onKeyDown);
  const press = (key, target, code = key) => act(async () => cell.props.onKeyDown({
    defaultPrevented: false, shiftKey: false, key, nativeEvent: { code }, preventDefault() {},
    currentTarget: { querySelectorAll: () => elements }, target,
  }));
  await press('ArrowRight', elements[0]);
  assert.deepEqual(focused, [1], 'the arrow passes the second class before the next day');
  await press('e', elements[1], 'KeyE');
  assert.deepEqual(rendered.calls.map(([name, , item]) => [name, item]), [['edit', pair[1]]], 'a key acts on the focused class');
});

test('a free cell under another class of that day cannot take a new one', async t => {
  const rendered = await renderGrid(t, { grid: timedGrid });
  const empty = rendered.tree.root.findAll(node => node.type === 'Pressable' && /^schedule\.lesson_editor\.new_lesson,/.test(node.props.accessibilityLabel || ''));
  assert.deepEqual(empty.map(node => node.props.accessibilityLabel.split(', ').at(-1)), ['08:30', '12:00'], 'Monday 08:30 and Tuesday 12:00');
  const cells = rendered.tree.root.findAll(node => node.type === 'View' && node.props.onKeyDown);
  const pressN = cell => act(async () => cell.props.onKeyDown({ defaultPrevented: false, shiftKey: false, key: 'n', nativeEvent: { code: 'KeyN' },
    preventDefault() {}, currentTarget: { querySelectorAll: () => [] }, target: null }));
  await pressN(cells[2]);
  assert.deepEqual(rendered.calls, []);
  await pressN(cells[3]);
  assert.deepEqual(rendered.calls.map(([name, date, slot]) => [name, date.getDate(), slot]), [['add', 10, 2]]);
});

test('only the current week follows the class clock, through the start and end of a custom class', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: +new Date(2026, 10, 9, 11, 59) });
  const render = (props = {}) => React.createElement(clock.NowTickProvider, { activeDate: monday },
    React.createElement(WeekGrid, { grid: timedGrid, themeColors, lang: 'uk', ...props }));
  let tree;
  await act(async () => { tree = create(render()); });
  t.after(async () => act(async () => tree.unmount()));
  const progress = () => tree.root.findAll(node => node.type === 'View' && node.props.accessibilityRole === 'progressbar')[0];
  assert.equal(progress(), undefined);
  await act(async () => t.mock.timers.tick(60000));
  assert.equal(progress().props['aria-valuemin'], 0);
  assert.equal(progress().props['aria-valuemax'], 90);
  assert.equal(progress().props['aria-valuenow'], 0);
  assert.equal(progress().props['aria-valuetext'], '0 min');
  await act(async () => t.mock.timers.tick(15 * 60000));
  assert.equal(progress().props['aria-valuenow'], 15);
  assert.equal(progress().props['aria-valuetext'], '15 min');
  await act(async () => tree.update(render({ embedded: true })));
  assert.equal(progress(), undefined, 'previews do not show live progress');
  await act(async () => tree.update(render({ grid: { ...timedGrid, days: timedGrid.days.map(day => ({
    ...day, date: new Date(+day.date + 7 * 86400000),
  })) } })));
  assert.equal(progress(), undefined, 'the same timetable in another week');
  await act(async () => tree.update(render()));
  assert.equal(progress().props['aria-valuenow'], 15);
  await act(async () => t.mock.timers.tick(75 * 60000));
  assert.equal(progress(), undefined);
});

test('a free slot highlights its whole interval on hover and keyboard focus, then restores the open class', async t => {
  const rendered = await renderGrid(t, { grid: timedGrid, selectedLesson: { date: monday, index: timed.index } });
  const cells = rendered.tree.root.findAll(node => node.type === 'View' && node.props.onKeyDown);
  const slot = cells[3];
  const times = () => rendered.tree.root.findByProps({ testID: 'week-time-guide' }).findAllByType('Text').map(text => text.props.children);
  const band = () => placeOf(rendered.tree.root.findByProps({ testID: 'week-time-band' }));
  const custom = band();
  await act(async () => slot.props.onMouseEnter());
  assert.deepEqual(times(), ['12:00', '13:20']);
  assert.equal(band().top, custom.top);
  assert.ok(band().height < custom.height);
  assert.ok(band().left <= 0 && band().right === 0, 'the band reaches both sides of the grid');
  await act(async () => slot.props.onMouseLeave());
  assert.deepEqual(times(), ['12:00', '13:30']);
  await act(async () => slot.props.onFocus({ currentTarget: { querySelectorAll: () => [] }, target: null }));
  assert.deepEqual(times(), ['12:00', '13:20']);
  await act(async () => slot.props.onBlur());
  assert.deepEqual(times(), ['12:00', '13:30']);
  await act(async () => {
    slot.props.onFocus({ currentTarget: { querySelectorAll: () => [] }, target: null });
    cells[0].props.onMouseEnter();
    slot.props.onBlur();
  });
  assert.deepEqual(times(), ['08:30', '09:50'], 'blurring the old cell leaves the new hover alone');
});

test('both layers of the time band follow the right edge of the card, including a theme radius', async t => {
  const rendered = await renderGrid(t, { selectedLesson: { date: tuesday, index: lesson.index } });
  const checkCorners = radius => {
    const band = placeOf(rendered.tree.root.findByProps({ testID: 'week-time-band' }));
    const outline = rendered.tree.root.findAll(node => node.type === 'View' && Array.isArray(node.props.style)
      && placeOf(node).borderColor === themeColors.accentColor && placeOf(node).borderTopWidth === 1 && placeOf(node).right === 0);
    assert.equal(outline.length, 1);
    for (const layer of [band, placeOf(outline[0])]) {
      assert.equal(layer.borderTopRightRadius, radius);
      assert.equal(layer.borderBottomRightRadius, radius);
      assert.equal(layer.height, heightOf(gridRowsOf(rendered.tree)[0]));
    }
    assert.equal(placeOf(rendered.slot()).borderRadius, radius);
  };
  checkCorners(14);
  await rendered.update({ cardStyle: 'plain' });
  checkCorners(6);
  await rendered.update({ themeColors: { ...themeColors, radius: 20 }, zoom: 140 });
  checkCorners(20);
});

test('only Alt and a vertical wheel over the grid change its row height', async t => {
  const changes = [];
  let handleWheel;
  const frame = {
    addEventListener(type, listener, options) {
      assert.equal(type, 'wheel');
      assert.equal(options.passive, false);
      handleWheel = listener;
    },
    removeEventListener(type, listener) { if (handleWheel === listener) handleWheel = undefined; },
  };
  const element = extra => React.createElement(WeekGrid, {
    grid, themeColors, lang: 'uk', onZoom: step => changes.push(step), ...extra,
  });
  let tree;
  await act(async () => { tree = create(element(), { createNodeMock: () => frame }); });
  t.after(async () => act(async () => tree.unmount()));
  const wheel = extra => {
    let prevented = false;
    handleWheel({ altKey: true, deltaY: -100, timeStamp: 100, preventDefault() { prevented = true; }, ...extra });
    return prevented;
  };
  for (const keys of [{ altKey: false }, { ctrlKey: true }, { shiftKey: true }, { metaKey: true }, { deltaY: 0 }]) {
    assert.equal(wheel(keys), false);
  }
  assert.equal(wheel({}), true);
  wheel({ deltaY: 3, deltaMode: 1 });
  wheel({ deltaY: -20 });
  assert.deepEqual(changes, [1, -1]);
  wheel({ deltaY: -20 });
  assert.deepEqual(changes, [1, -1, 1]);
  const originalHeight = heightOf(gridRowsOf(tree)[0]);
  await act(async () => tree.update(element({ zoom: 150 })));
  assert.equal(heightOf(gridRowsOf(tree)[0]), originalHeight * 1.5);
  await act(async () => tree.update(element({ embedded: true })));
  assert.equal(handleWheel, undefined);
});

test('the class under the pointer shows its times on the scale, and the open one does while no other is pointed at', async t => {
  const rendered = await renderGrid(t, { grid: timedGrid });
  const guide = () => rendered.tree.root.findAll(node => node.type === 'View' && node.props.testID === 'week-time-guide')[0];
  const times = () => guide()?.findAllByType('Text').map(node => node.props.children);
  const card = rendered.tree.root.findAll(node => node.type === 'View' && node.props.dataSet?.planitGridCard)
    .find(node => node.findByType('LessonCard').props.lesson === timed);
  assert.equal(guide(), undefined);
  await act(async () => card.props.onMouseEnter());
  assert.deepEqual(times(), [timed.timeInfo.start, timed.timeInfo.end]);
  await act(async () => card.props.onMouseLeave());
  assert.equal(guide(), undefined);

  await act(async () => rendered.update({ selectedLesson: { date: monday, index: timed.index } }));
  assert.deepEqual(times(), [timed.timeInfo.start, timed.timeInfo.end]);
  await act(async () => rendered.update({ movingLesson: { date: monday, lesson: timed }, onLessonDrop() {} }));
  assert.equal(guide(), undefined, 'a class being moved shows the time it would take instead');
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
  assert.deepEqual(checks, [['lab', 9, { slotNumber: 1 }], ['lab', 9, { slotNumber: 2 }], ['lab', 10, { slotNumber: 2 }]]);
  const targets = rendered.tree.root.findAll(node => node.type === 'Pressable' && /^schedule\.week_grid\.move_here,/.test(node.props.accessibilityLabel || ''));
  assert.equal(targets.length, 2, 'only the free cells are targets');
  const blocked = rendered.tree.root.findAll(node => node.type === 'View' && Array.isArray(node.props.style)
    && [['opacity', 0.35], ['borderStyle', 'dashed']].every(([key, value]) => node.props.style.some(style => style?.[key] === value)));
  assert.equal(blocked.length, 1, 'the blocked cell is marked and cannot be focused');
  let ghost;
  await act(async () => { ghost = create(targets[1].props.children({ hovered: true, focused: false })); });
  assert.ok(ghost.root.findAll(node => node.type === 'Text').some(node => node.props.children === '12:00 – 13:20'), 'the ghost shows the time');
  await act(async () => targets[1].props.onPress());
  assert.deepEqual(moves, [[{ date: monday, lesson: timed }, tuesday, { slotNumber: 2 }]]);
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
  await act(async () => area().scrollProps.onLayout({ nativeEvent: { layout: { height: 700 } } }));
  assert.equal(area().layout.rowHeights.length, 2, 'the added rows are hidden until a drag');
  assert.equal(area().dayCount, 2);

  const dropZones = () => rendered.tree.root.findAll(node => node.type === 'View' && node.props.testID === 'week-drop-zone');
  // As in the drag layer, the lift reports the row under the pointer, the class's own and last row, before the grid renders again.
  await act(async () => { const props = area(); props.onDragChange(true, source); props.onHoverRow(1); });
  assert.equal(area().dayCount, 7, 'the days without classes join');
  assert.equal(area().layout.rowHeights.length, 4, 'a cell at its own time above, the slot past the day below');
  // Seven cells at a time of their own, the free cells of slot 1 and slot 2 on all seven days.
  assert.equal(dropZones().length, 7 + 6 + 7, 'every free cell shows it takes the class');
  assert.equal(targets().length, 0, 'the drag layer draws the target, so the cells are not buttons');
  // The pointer passes over the cells during a drag; hovering one must not render a ghost without a moving class.
  for (const pressable of rendered.tree.root.findAll(node => node.type === 'Pressable' && typeof node.props.children === 'function')) {
    await act(async () => { create(React.createElement(React.Fragment, null, pressable.props.children({ hovered: true, focused: false }))); });
  }
  const { rowTops, rowHeights } = area().layout;
  assert.ok(rowTops.at(-1) + rowHeights.at(-1) + 12 <= 700, 'the rows make room, so the slot past the day is in view without scrolling');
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
  assert.equal(area().layout.rowHeights.length, 4, 'the slot past the day stays');
  assert.equal(area().getTarget(source, 3, 0), 'outside');

  await act(async () => area().onDragChange(false, source));
  assert.equal(dropZones().length, 0, 'the cells stop taking the class at once');
  // The extras leave the way they came, then the grid lets them go.
  await act(async () => new Promise(resolve => setTimeout(resolve, 500)));
  assert.equal(area().layout.rowHeights.length, 2);
  assert.equal(area().dayCount, 2);
});

test('a drag held at the bottom shows the spare slots one by one and then the slot past 23:59', async t => {
  const spare = number => spareRow(number, `1${number + 1}:00`, `1${number + 1}:45`);
  const pastDayEndRow = { key: 'past:5', number: 5, start: '23:00', end: '00:20', pastDayEnd: true, cells: [[], []] };
  const rendered = await renderGrid(t, {
    grid: { ...timedGrid, spareRows: [spare(3), spare(4)], pastDayEndRow }, getLessonMoveCheck: () => () => 'available', onLessonDrop() {},
  });
  const area = () => rendered.tree.root.findByType(dragLayer.LessonDragArea).props;
  await act(async () => area().onDragChange(true, { date: monday, lesson: timed }));
  assert.equal(area().layout.rowHeights.length, 4, 'the cell at its own time and one spare slot at first');
  await act(async () => area().onReachEnd());
  assert.equal(area().layout.rowHeights.length, 6, 'the last spare slot brings the slot past the day');
  await act(async () => area().onReachEnd());
  assert.equal(area().layout.rowHeights.length, 6);
  assert.equal(area().getTarget({ date: monday, lesson: timed }, 5, 0), 'outside');
});

test('a class dropped on the cell at a time of its own asks for its start and end, and says when another class has them', async t => {
  const moves = [];
  const rendered = await renderGrid(t, {
    grid: timedGrid, getLessonMoveCheck: () => () => 'available', onLessonDrop: (...args) => moves.push(args),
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
  assert.deepEqual([request.start, request.end], ['10:00', '11:20'], 'a first guess after the last class, as long as the first slot');
  assert.equal(request.getNote('09:00', '10:00'), 'schedule.week_grid.own_time_taken');
  assert.equal(request.getNote('14:00', '15:00'), null);
  assert.equal(area().layout.rowHeights.length, 3, 'the week stays open while the time is chosen');
  await act(async () => popover().props.onConfirm({ start: '09:00', end: '10:00' }));
  assert.deepEqual(moves, [[source, tuesday, { startTime: '09:00', endTime: '10:00' }, { beside: true }]], 'the classes then stand side by side');
  assert.equal(popover().props.request, null, 'the question closes and fades out');
  // The extras leave the way they came, then the grid lets them go.
  await act(async () => new Promise(resolve => setTimeout(resolve, 500)));
  assert.equal(area().layout.rowHeights.length, 2);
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
    getNote: (start, end) => start === '17:00' && end === '18:20' ? 'Overlap' : null,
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
  const notes = () => tree.root.findAllByType('Text').filter(node => node.props.children === 'Overlap');
  assert.equal(notes().length, 1, 'an overlap is named');
  assert.equal(submit().props.disabled, false, 'and may still be chosen');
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
  const spare = spareRow(2, '10:00', '11:20');
  const visibleEnds = [];
  const rendered = await renderGrid(t, {
    grid: { ...grid, spareRows: [spare] },
    onVisibleEndDateChange: date => visibleEnds.push(date),
  });
  const editCells = () => rendered.tree.root.findAll(node => node.type === 'Pressable' && node.props.accessibilityLabel?.startsWith('schedule.lesson_editor.new_lesson,'));
  const headers = () => rendered.tree.root.findAll(node => node.props.dataSet?.planitAppear === 'column' && node.props.accessibilityLabel);
  const gridRows = () => gridRowsOf(rendered.tree);
  const styleOf = node => Object.assign({}, ...[].concat(typeof node.props.style === 'function' ? node.props.style({}) : node.props.style).flat(Infinity).filter(Boolean));

  await rendered.update({ editing: true });
  assert.equal(gridRows().length, 3, 'a cell at its own time, the slot and a spare slot');
  assert.deepEqual(gridRows().map(row => row.props.dataSet?.planitAppear ?? null), ['row', null, 'row'], 'the added rows grow in');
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
  assert.deepEqual(rendered.calls.at(-1), ['add', grid.days[0].date, null, { start: '18:00', end: '19:00' }, { beside: true }]);
  // The extras leave the way they came, then the grid lets them go.
  await act(async () => new Promise(resolve => setTimeout(resolve, 500)));
  assert.equal(gridRows().length, 1, 'the week closes again');
  assert.equal(visibleEnds.at(-1), tuesday, 'the reported range returns to the original final column');
});

test('editing reveals configured slots even when the viewport is too short for them', async t => {
  const spareRows = Array.from({ length: 10 }, (_, index) => spareRow(index + 2, `${10 + index}:00`, `${10 + index}:45`));
  const rendered = await renderGrid(t, { grid: { ...grid, spareRows, configuredSpareCount: 9 } });
  await act(async () => rendered.tree.root.findByType('ScrollView').props.onLayout({ nativeEvent: { layout: { height: 480 } } }));
  assert.equal(gridRowsOf(rendered.tree).length, 1);
  await rendered.update({ editing: true });
  assert.equal(gridRowsOf(rendered.tree).length, 11, 'custom time and ten configured slots');
  assert.equal(gridRowsOf(rendered.tree).at(-1).key, 'slot:10');
});

test('editing a single slot fills the measured viewport and keeps the added rows until closing finishes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const spares = Array.from({ length: 6 }, (_, index) => spareRow(index + 2, `${10 + index}:00`, `${10 + index}:45`));
  const rendered = await renderGrid(t, { grid: { ...grid, spareRows: spares } });
  const scroll = () => rendered.tree.root.findByType('ScrollView');
  const rows = () => gridRowsOf(rendered.tree);
  assert.equal(rows().length, 1);
  await rendered.update({ editing: true });
  await act(async () => scroll().props.onLayout({ nativeEvent: { layout: { height: 900 } } }));
  assert.equal(rows().length, 7, 'the own-time row, the existing slot and five spare slots fill the window');
  const filled = rows().reduce((bottom, row) => bottom + 6 + placeOf(row).marginTop + heightOf(row), 52);
  assert.ok(filled + 12 >= 895, 'no unused space below the cells');
  await act(async () => t.mock.timers.tick(600));
  const lastCell = rendered.tree.root.findAll(node => node.type === 'Pressable'
    && node.props.accessibilityLabel?.startsWith('schedule.lesson_editor.new_lesson,')
    && node.props.accessibilityLabel.endsWith(', 12:00'))[0];
  await act(async () => lastCell.props.onPress({ nativeEvent: { detail: 1 } }));
  assert.deepEqual(rendered.calls.at(-1).slice(0, 3), ['add', monday, 4], 'a filler cell adds its actual slot');

  await rendered.update({ editing: false });
  assert.equal(rows().length, 7, 'all added rows stay for their closing animation');
  await act(async () => t.mock.timers.tick(600));
  assert.equal(rows().length, 1, 'viewing returns to the original slot');
  await rendered.update({ editing: true });
  assert.equal(rows().length, 7, 'reopening fills the viewport again');
});

test('closing the week plays the opening backwards: the extras fade and give their room back, then go', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const spare = spareRow(2, '10:00', '11:20');
  const rendered = await renderGrid(t, { grid: { ...grid, spareRows: [spare] } });
  const rows = () => gridRowsOf(rendered.tree);
  const scroll = () => rendered.tree.root.findByType('ScrollView');
  await act(async () => scroll().props.onLayout({ nativeEvent: { layout: { height: 360 } } }));
  await rendered.update({ editing: true });
  await act(async () => t.mock.timers.tick(600));
  const openHeights = rows().map(heightOf);

  await rendered.update({ editing: false });
  assert.deepEqual(rows().map(row => row.props.dataSet?.planitAppear ?? null), ['row-out', null, 'row-out'], 'the extra rows leave');
  assert.deepEqual(rows().map(row => row.props.pointerEvents ?? null), ['none', null, 'none'], 'and take no clicks on their way out');
  const heights = rows().map(heightOf);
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
  const rendered = await renderGrid(t, { grid: grid });
  const card = () => rendered.tree.root.findByType('LessonCard');
  const easing = () => rowsViewOf(rendered.tree).props.dataSet?.planitGridRows === 'resizing';
  const gate = card().props.resizeGate;
  assert.equal(gate.active, false);
  assert.equal(easing(), false, 'a window resize is followed at once');
  await rendered.update({ editing: true });
  assert.equal(card().props.resizeGate, gate, 'the cards hear of a reshape through one gate, not a prop that renders them');
  assert.equal(gate.active, true, 'cards keep their size while the week opens up');
  assert.equal(easing(), true, 'the rows ease to their new height');
  await act(async () => t.mock.timers.tick(539));
  assert.equal(gate.active, true);
  await act(async () => t.mock.timers.tick(1));
  assert.equal(gate.active, false, 'then each takes its final size once');
  assert.equal(easing(), false);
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
  const spare = spareRow(2, '10:00', '11:20');
  const rendered = await renderGrid(t, { grid: { ...grid, spareRows: [spare] } });
  const card = () => rendered.tree.root.findByType('LessonCard');
  await act(async () => rendered.tree.root.findByType('ScrollView').props.onLayout({ nativeEvent: { layout: { height: 300 } } }));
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
test('a drag asks the grid about each cell and drops into a slot; its click does not open the class', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const moves = [];
  const getLessonMoveCheck = () => (date, target) => (target.slotNumber === 2 && date === monday ? 'blocked' : 'available');
  const rendered = await renderGrid(t, { grid: timedGrid, getLessonMoveCheck, onLessonDrop: (...args) => moves.push(args) });
  const area = () => rendered.tree.root.findByType(dragLayer.LessonDragArea).props;
  assert.equal(rendered.tree.root.findAllByType(dragLayer.DraggableLesson).length, 2);
  const source = { date: tuesday, lesson };
  await act(async () => area().onDragChange(true, source));
  assert.equal(area().getTarget(source, 1, 1), 'source');
  assert.equal(area().getTarget(source, 1, 0), 'available');
  assert.equal(area().getTarget(source, 2, 0), 'beside', 'the class shares the time with the one already there');
  const place = area().getTargetPlace(source, 2, 0, undefined, 'beside');
  assert.deepEqual([place.rowIndex, place.left, place.right], [2, 0.5, 0], 'it is shown where it would stand');
  let ghost;
  await act(async () => { ghost = create(React.createElement(React.Fragment, null, area().renderTime(source, { rowIndex: 2, column: 0 }))); });
  assert.ok(ghost.root.findAll(node => node.type === 'Text').some(node => node.props.children === '12:00 – 13:20'));
  await act(async () => { const props = area(); props.onDragChange(false, source); props.onDrop(source, 2, 0); });
  assert.deepEqual(moves, [[source, monday, { slotNumber: 2 }, { beside: true }]]);
  const mathCard = () => rendered.tree.root.findAllByType('LessonCard').find(node => node.props.lesson === lesson);
  await act(async () => mathCard().props.onPress(lesson, { nativeEvent: { detail: 0 } }));
  assert.deepEqual(rendered.calls, [], 'the release of a drag is not a click');
  t.mock.timers.tick(400);
  await act(async () => mathCard().props.onPress(lesson, { nativeEvent: { detail: 0 } }));
  assert.deepEqual(rendered.calls.map(([name]) => name), ['open']);
  assert.equal(rendered.tree.root.findAllByType('ScrollView').length, 0, 'the drag area owns the scrolling grid');
});

test('a class at a time of its own keeps its length while dragged and joins a slot on its exact time', async t => {
  const moves = [];
  const checks = [];
  const getLessonMoveCheck = () => (date, target) => { checks.push([date.getDate(), target]); return 'available'; };
  const slotLong = { ...timed, timeInfo: { start: '15:00', end: '16:20' } };
  const rendered = await renderGrid(t, {
    grid: { ...timedGrid, days: [{ ...timedGrid.days[0], lessons: [slotLong] }, timedGrid.days[1]],
      rows: [grid.rows[0], slotRow(2, '12:00', '13:20', { own: [[slotLong], []] })] },
    getLessonMoveCheck, onLessonDrop: (...args) => moves.push(args),
  });
  const area = () => rendered.tree.root.findByType(dragLayer.LessonDragArea).props;
  const source = { date: monday, lesson: slotLong };
  await act(async () => area().onDragChange(true, source));
  checks.length = 0;
  assert.equal(area().getTarget(source, null, 1, 10 * 60 + 15), 'available');
  assert.deepEqual(checks, [[10, { startTime: '10:15', endTime: '11:35' }]]);
  area().onDrop(source, null, 1, 10 * 60 + 15);
  area().onDrop(source, null, 1, 12 * 60);
  assert.deepEqual(moves.map(([, , target]) => target), [{ startTime: '10:15', endTime: '11:35' }, { slotNumber: 2 }]);
});

const art = { index: 0, subjectId: 'art', slotNumber: 1, timeInfo: { start: '08:30', end: '09:50' } };
const artGrid = { ...grid, days: [{ ...grid.days[0], lessons: [art] }, grid.days[1]], rows: [slotRow(1, '08:30', '09:50', { cells: [[art], [lesson]] })] };

test('a class dropped on the middle of another one trades places with it, on a side it stands beside it', async t => {
  const swaps = [], moves = [];
  const rendered = await renderGrid(t, {
    grid: artGrid, getLessonMoveCheck: () => () => 'blocked',
    getLessonSwapTargets: () => ({ first: { slotNumber: 1 }, second: { startTime: '10:00', endTime: '11:00' } }),
    onLessonDrop: (...args) => moves.push(args), onLessonSwap: (...args) => swaps.push(args),
  });
  const area = () => rendered.tree.root.findByType(dragLayer.LessonDragArea).props;
  assert.deepEqual(area().cards.map(cards => cards.map(({ key, index, start, left, right }) => ({ key, index, start, left, right }))), [
    [{ key: '0:0', index: 0, start: 510, left: 0, right: 0 }], [{ key: '1:0', index: 0, start: 510, left: 0, right: 0 }],
  ]);
  const source = { date: tuesday, lesson };
  const over = zone => ({ index: 0, zone });
  await act(async () => area().onDragChange(true, source));
  assert.equal(area().getTarget(source, 1, 0, undefined, over('over')), 'swap');
  const partner = area().getSwapPartner(source, 0, over('over'));
  assert.deepEqual([partner.lesson, partner.target.left, partner.target.right], [art, 0, 0]);
  assert.ok(partner.destination.top > 0, 'the other class goes to the later time it would get');
  assert.deepEqual([partner.traded.slotNumber, partner.traded.timeInfo], [null, { start: '10:00', end: '11:00' }]);
  for (const [zone, left, right] of [['before', 0, 0.5], ['after', 0.5, 0]]) {
    assert.equal(area().getTarget(source, 1, 0, undefined, over(zone)), 'beside');
    const place = area().getTargetPlace(source, 1, 0, undefined, 'beside', over(zone));
    assert.deepEqual([place.left, place.right], [left, right], zone);
  }
  const drop = zone => act(async () => {
    const props = area();
    props.onDragChange(false, source);
    props.onDrop(source, 1, 0, undefined, over(zone));
  });
  await drop('over');
  assert.deepEqual(swaps, [[source, { date: monday, lesson: art }]]);
  assert.deepEqual(moves, []);
  await drop('before');
  await drop('after');
  assert.deepEqual(moves, [
    [source, monday, { slotNumber: 1, first: true }, { beside: true }],
    [source, monday, { slotNumber: 1 }, { beside: true }],
  ]);
  assert.equal(swaps.length, 1);
});

test('classes that cannot trade places share the time instead', async t => {
  const rendered = await renderGrid(t, {
    grid: artGrid, getLessonMoveCheck: () => () => 'blocked', getLessonSwapTargets: () => null, onLessonDrop() {}, onLessonSwap() {},
  });
  const area = () => rendered.tree.root.findByType(dragLayer.LessonDragArea).props;
  const source = { date: tuesday, lesson };
  await act(async () => area().onDragChange(true, source));
  assert.equal(area().getTarget(source, 1, 0, undefined, { index: 0, zone: 'over' }), 'beside');
});

test('a class dragged beside one at a time of its own starts with it', async t => {
  const moves = [], added = [];
  const rendered = await renderGrid(t, { grid: timedGrid, getLessonMoveCheck: () => () => 'blocked',
    onLessonDrop: (...args) => moves.push(args), onLessonAdd: (...args) => added.push(args) });
  const area = () => rendered.tree.root.findByType(dragLayer.LessonDragArea).props;
  const source = { date: tuesday, lesson };
  await act(async () => area().onDragChange(true, source));
  await act(async () => area().onDrop(source, 1, 0, undefined, { index: 1, zone: 'after' }));
  assert.deepEqual(moves, [[source, monday, { slotNumber: 2 }, { beside: true }]], 'from 12:00 it takes the hours of the second slot');
  const subject = { lesson: { index: null, subjectId: 'art', slotNumber: null }, copy: { lesson: { subjectId: 'art' } } };
  await act(async () => area().onDrop(subject, 2, 0, undefined, { index: 1, zone: 'before' }));
  assert.deepEqual(added, [[subject, monday, { startTime: '12:00', endTime: '13:30', first: true }]], 'a subject has no length yet and takes that of the class');
});

test('the fourth simultaneous class is refused for new classes, copies and moves, while swaps still fit', async t => {
  const lab = { ...timed, timeInfo: { start: '09:00', end: '10:30' } };
  const english = { ...art, index: 2, subjectId: 'english' };
  const rendered = await renderGrid(t, {
    grid: {
      ...artGrid, days: [{ ...artGrid.days[0], lessons: [art, english, lab] }, grid.days[1]],
      rows: [slotRow(1, '08:30', '09:50', { cells: [[art, english], [lesson]], own: [[lab], []] })],
    },
    getLessonMoveCheck: () => () => 'blocked',
    getLessonSwapTargets: () => ({ first: { slotNumber: 1 }, second: { slotNumber: 1 } }),
    onLessonDrop() {}, onLessonAdd() {}, onLessonSwap() {},
  });
  const area = () => rendered.tree.root.findByType(dragLayer.LessonDragArea).props;
  const source = { date: tuesday, lesson };
  await act(async () => area().onDragChange(true, source));
  const side = { index: 0, zone: 'after' };
  assert.equal(area().getTarget(source, 1, 0, undefined, side), 'full');
  assert.equal(area().getTarget(source, 1, 0, undefined, { index: 0, zone: 'over' }), 'swap');
  const added = { lesson: { subjectId: 'music', slotNumber: null }, copy: { lesson: { subjectId: 'music' } } };
  assert.equal(area().getTarget(added, 1, 0, undefined, side), 'full');
  assert.deepEqual(area().getTargetHint({ status: 'full' }), {
    title: 'schedule.scope.time_full_title', message: 'schedule.scope.time_full',
  });

  const own = { date: monday, lesson: lab };
  await act(async () => area().onDragChange(true, own));
  assert.equal(area().getTarget(own, null, 0, 9 * 60 + 5), 'beside', 'moving the class frees its old time');
  const copy = { ...own, copy: true };
  assert.equal(area().getTarget(copy, null, 0, 9 * 60 + 5), 'full', 'copying keeps the original');
  assert.equal(area().getTarget(copy, null, 0, 9 * 60 + 50), 'beside', 'the two slot classes have ended');
  await act(async () => area().onDrop(copy, 0, 0));
  const { request } = rendered.tree.root.findByType('TimeRangePopover').props;
  assert.equal(request.getNote('09:05', '10:35'), 'schedule.scope.time_full');
});

test('a swap cannot extend a longer class into a time with three classes', async t => {
  const busy = [1, 2, 3].map(index => ({ ...lesson, index, slotNumber: 2, timeInfo: { start: '09:50', end: '11:10' } }));
  const rendered = await renderGrid(t, {
    grid: {
      ...timedGrid, days: [timedGrid.days[0], { ...grid.days[1], lessons: [lesson, ...busy] }],
      rows: [grid.rows[0], slotRow(2, '09:50', '11:10', { cells: [[], busy] }), slotRow(3, '12:00', '13:20', { own: [[timed], []] })],
    },
    getLessonMoveCheck: () => () => 'blocked',
    getLessonSwapTargets: () => ({ first: { slotNumber: 3 }, second: { startTime: '08:30', endTime: '10:00' } }),
    onLessonDrop() {}, onLessonSwap() {},
  });
  const area = () => rendered.tree.root.findByType(dragLayer.LessonDragArea).props;
  const source = { date: tuesday, lesson };
  await act(async () => area().onDragChange(true, source));
  assert.equal(area().getTarget(source, 3, 0, undefined, { index: 1, zone: 'over' }), 'full');
});

test('a copy can stand beside its own class and never trades places', async t => {
  const added = [], moves = [];
  const rendered = await renderGrid(t, {
    grid: artGrid, getLessonMoveCheck: () => () => 'blocked', getLessonSwapTargets: () => ({ first: { slotNumber: 1 }, second: { slotNumber: 1 } }),
    onLessonDrop: (...args) => moves.push(args), onLessonAdd: (...args) => added.push(args),
  });
  const area = () => rendered.tree.root.findByType(dragLayer.LessonDragArea).props;
  assert.equal(area().copies, true);
  const source = { date: tuesday, lesson, copy: true };
  await act(async () => area().onDragChange(true, source));
  assert.equal(area().getTarget(source, 1, 0, undefined, { index: 0, zone: 'over' }), 'beside');
  assert.equal(area().getTarget(source, 1, 1, undefined, { index: 0, zone: 'after' }), 'beside');
  assert.equal(area().getTargetPlace(source, 1, 1, undefined, 'beside', { index: 0, zone: 'after' }).left, 0.5);
  await act(async () => area().onDrop(source, 1, 1, undefined, { index: 0, zone: 'before' }));
  assert.deepEqual([added, moves], [[[source, tuesday, { slotNumber: 1, first: true }]], []]);
});

test('a picked subject fills the free cells that are clicked or drawn over', async t => {
  const added = [];
  const brush = { lesson: { index: null, subjectId: 'math', slotNumber: null, data: {} }, copy: { lesson: { subjectId: 'math' } } };
  const rendered = await renderGrid(t, {
    grid: { ...grid, rows: [...grid.rows, slotRow(2, '10:00', '11:20')] }, brush, editing: true,
    onLessonDrop() {}, onLessonAdd: (...args) => added.push(args),
  });
  await act(async () => rendered.update({}));
  const slot = () => rendered.tree.root.findAllByType('Pressable').find(node => /10:00/.test(node.props.accessibilityLabel || ''));
  await act(async () => new Promise(resolve => setTimeout(resolve, 260)));
  await act(async () => slot().props.onPress({ nativeEvent: { detail: 1 } }));
  assert.deepEqual(added, [[brush, monday, { slotNumber: 2 }]]);
  await rendered.update({ brush: { date: monday, lesson: timed, copy: { lesson: { subjectId: 'lab' } } } });
  let ghost;
  await act(async () => { ghost = create(React.createElement(React.Fragment, null, slot().props.children({ hovered: true }))); });
  assert.ok(ghost.root.findAllByType('Text').some(node => node.props.children === '10:00 – 11:30'), 'a copied class keeps its length and the cell says so');
  await act(async () => slot().props.onPress({ nativeEvent: { detail: 1 } }));
  assert.deepEqual(added.pop()[2], { startTime: '10:00', endTime: '11:30' });
  await rendered.update({ brush });
  const area = () => rendered.tree.root.findByType(dragLayer.LessonDragArea).props;
  const rows = [1, 2];
  assert.deepEqual(area().getSweep(0, ...rows), { start: 510, end: 680 }, 'from the start of the first slot to the end of the last');
  assert.equal(area().getSweep(0, 0, 1), null, 'the cell at a time of its own has no hours');
  await act(async () => area().onSweep(0, ...rows));
  assert.deepEqual(added[1], [brush, monday, { startTime: '08:30', endTime: '11:20' }]);
  await rendered.update({ brush: null });
  await act(async () => area().onSweep(0, 2, 1));
  assert.deepEqual(rendered.calls.at(-1), ['add', monday, null, { start: '08:30', end: '11:20' }, { beside: true }], 'without one the editor asks for the subject');
});

test('Alt with the arrows moves a class by slots and days, and with Shift moves its end', async t => {
  const moves = [], resized = [];
  const rows = [grid.rows[0], slotRow(2, '10:00', '11:20', { own: [[timed], []] })];
  const rendered = await renderGrid(t, {
    grid: { ...grid, days: [{ ...grid.days[0], lessons: [timed] }, grid.days[1]], rows },
    onLessonDrop: (...args) => moves.push(args), onLessonResize: (...args) => resized.push(args),
  });
  const cells = rendered.tree.root.findAll(node => node.type === 'View' && node.props.onKeyDown);
  const press = (cell, key, extra) => {
    const button = {};
    let prevented = false;
    cell.props.onKeyDown({
      key, altKey: true, nativeEvent: {}, target: button, currentTarget: { querySelectorAll: () => [button] },
      preventDefault() { prevented = true; }, ...extra,
    });
    return prevented;
  };
  const [, mathCell, timedCell] = cells;
  assert.equal(press(mathCell, 'ArrowDown'), true);
  press(mathCell, 'ArrowLeft');
  press(mathCell, 'ArrowUp');
  press(mathCell, 'ArrowRight');
  assert.deepEqual(moves, [
    [{ date: tuesday, lesson }, tuesday, { slotNumber: 2 }, { beside: true }],
    [{ date: tuesday, lesson }, monday, { slotNumber: 1 }, { beside: true }],
  ], 'there is no slot above the first one and no day after the last one');
  press(timedCell, 'ArrowDown');
  assert.deepEqual(moves[2].slice(1, 3), [monday, { startTime: '12:15', endTime: '13:45' }], 'a class at a time of its own goes in steps');
  press(timedCell, 'ArrowUp', { shiftKey: true });
  press(mathCell, 'ArrowDown', { shiftKey: true });
  assert.deepEqual(resized, [
    [{ date: monday, lesson: timed }, { startTime: '12:00', endTime: '13:15' }],
    [{ date: tuesday, lesson }, { startTime: '08:30', endTime: '10:05' }],
  ]);
  assert.equal(press(mathCell, 'n'), false);
});

test('the grid reports the class or the free cell under the mouse, so it can be copied and pasted there', async t => {
  const points = [], added = [];
  const rendered = await renderGrid(t, { onLessonDrop() {}, onPoint: point => points.push(point), onLessonAdd: (...args) => added.push(args) });
  const [mondayCell, tuesdayCell] = rendered.tree.root.findAll(node => node.type === 'View' && node.props.onMouseEnter && node.props.onKeyDown);
  await act(async () => tuesdayCell.props.onMouseEnter());
  const { pointer } = rendered.tree.root.findByType(dragLayer.DraggableLesson).props;
  await act(async () => pointer.onMouseEnter());
  assert.deepEqual([points[1].date, points[1].lesson], [tuesday, lesson]);
  await act(async () => { pointer.onMouseLeave(); tuesdayCell.props.onMouseLeave(); });
  assert.equal(points.at(-1), null);
  await act(async () => mondayCell.props.onMouseEnter());
  const copied = { date: tuesday, lesson, copy: { lesson: { subjectId: 'math' } } };
  points.at(-1).place(copied);
  assert.deepEqual(added, [[copied, monday, { slotNumber: 1 }]]);
});

test('a custom class below the last slot receives pasted classes at its own time', async t => {
  const points = [], added = [];
  const rendered = await renderGrid(t, {
    grid: { ...timedGrid, rows: [{ ...grid.rows[0], own: [[timed], []] }] },
    onPoint: point => points.push(point), onLessonAdd: (...args) => added.push(args),
  });
  const [cell] = rendered.tree.root.findAll(node => node.type === 'View' && node.props.onKeyDown);
  const target = { closest: () => ({}) };
  const event = { currentTarget: { querySelectorAll: () => [target] }, target };
  await act(async () => cell.props.onFocus(event));
  const copied = { date: tuesday, lesson, copy: { lesson: { subjectId: 'math' } } };
  points.at(-1).place(copied);
  assert.deepEqual(added, [[copied, monday, { startTime: '12:00', endTime: '13:20' }]]);
  await act(async () => cell.props.onKeyDown({ ...event, key: 'n', nativeEvent: { code: 'KeyN' }, preventDefault() {} }));
  assert.deepEqual(rendered.calls, [], 'the free slot above the card is not focused');
});

test('a class stretched by its edge takes a time of its own, or the slot whose time it now has', async t => {
  const resized = [];
  const rendered = await renderGrid(t, {
    grid: timedGrid, getLessonMoveCheck: () => () => 'available', onLessonDrop() {}, onLessonResize: (...args) => resized.push(args),
  });
  const area = () => rendered.tree.root.findByType(dragLayer.LessonDragArea).props;
  const slotSource = { date: tuesday, lesson };
  const ownSource = { date: monday, lesson: timed };
  await act(async () => area().onStretch(slotSource, 8 * 60 + 30, 11 * 60));
  await act(async () => area().onStretch(ownSource, 12 * 60, 13 * 60 + 20));
  await act(async () => area().onStretch(ownSource, 12 * 60, 13 * 60 + 30));
  assert.deepEqual(resized, [
    [slotSource, { startTime: '08:30', endTime: '11:00' }],
    [ownSource, { slotNumber: 2 }],
  ], 'an edge put back where it was changes nothing');
});

test('where cards can be dragged a long press does not edit; double click still does', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const rendered = await renderGrid(t, { getLessonMoveCheck: () => () => 'available', onLessonDrop() {} });
  assert.equal(rendered.card().props.onLongPress, undefined);
  await act(async () => rendered.card().props.onPress(lesson, { nativeEvent: { detail: 2 } }));
  assert.deepEqual(rendered.calls.map(([name]) => name), ['edit']);
});

test('only the day headers stick; the rows share one view below them', async t => {
  for (const props of [{}, { getLessonMoveCheck: () => () => 'available', onLessonDrop() {} }]) {
    const rendered = await renderGrid(t, { grid: timedGrid, ...props });
    const scroller = props.onLessonDrop
      ? rendered.tree.root.findByType(dragLayer.LessonDragArea).props
      : rendered.tree.root.findByType('ScrollView').props;
    const children = React.Children.toArray(scroller.children);
    assert.equal(children.length, 2, 'the headers and the rows');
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
  const spare = number => spareRow(number, `1${number}:00`, `1${number}:45`);
  const element = extra => React.createElement(WeekGrid, {
    grid: { ...grid, spareRows: [spare(2), spare(3), spare(4), spare(5), spare(6)] },
    themeColors, lang: 'uk', onAddLesson() {}, ...extra,
  });
  const frame = { top: 100, bottom: 700, left: 200, right: 1200, height: 600 };
  let tree;
  await act(async () => { tree = create(element(), { createNodeMock: () => ({ getBoundingClientRect: () => frame }) }); });
  t.after(async () => act(async () => tree.unmount()));
  const gridRows = () => gridRowsOf(tree);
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
  const spare = number => spareRow(number, `1${number}:00`, `1${number}:45`);
  const element = extra => React.createElement(WeekGrid, {
    grid: { ...grid, spareRows: [spare(2), spare(3), spare(4), spare(5)] },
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
