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

let reducedMotion = false;
// The drag layer's own gestures are covered in lessonDragLayer.test.cjs; here it only shows what the grid gives it.
const dragLayer = {
  LessonDragArea: function LessonDragArea({ children }) { return React.createElement('DragArea', null, children); },
  DraggableLesson: function DraggableLesson({ children, style }) { return React.createElement('Draggable', { style }, children); },
};
const WeekGridModule = load('src/pages/Schedule/components/WeekGrid.jsx', {
  react: React,
  'react-native': reactNative,
  'phosphor-react-native': { Plus: 'Plus' },
  './LessonCard': 'LessonCard',
  '../../../context/DayScheduleProvider': { DayScheduleProvider: ({ children }) => children },
  '../../../hooks/useReducedMotionPreference': { __esModule: true, default: () => reducedMotion },
  '../../../config/motion': load('src/config/motion.js', {}),
  '../../../utils/scheduleWeekGrid': loadPure('src/utils/scheduleWeekGrid.js'),
  '../weekGridLayout': loadPure('src/pages/Schedule/weekGridLayout.js'),
  './LessonDragLayer': dragLayer,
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
  await act(async () => {
    tree = create(React.createElement(WeekGrid, {
      grid, themeColors, lang: 'uk',
      onLessonPress: record('open'), onLessonEdit: record('edit'), onLessonMenu: record('menu'),
      onAddLesson: record('add'), onDayPress: record('day'),
      ...props,
    }));
  });
  t.after(async () => act(async () => tree.unmount()));
  const card = () => tree.root.findByType('LessonCard');
  // The card sits in WeekLessonCard, inside the slot that carries the outline.
  return { tree, calls, card, slot: () => card().parent.parent };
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
    const children = React.Children.toArray(props.onLessonDrop ? scroller.children : scroller.children);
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
