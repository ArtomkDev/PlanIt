const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;

function loadPure(relative) {
  const filename = path.resolve(__dirname, '..', relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.require = (name) => loadPure(path.relative(path.resolve(__dirname, '..'), path.resolve(path.dirname(filename), `${name}.js`)));
  mod._compile(babel.transformFileSync(filename, {
    configFile: false, babelrc: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code, filename);
  return mod.exports;
}

// Timings run when the test says so; until then a value already holds its target, as the card does on its way.
// With deferJS, runOnJS queues its calls the way a separate UI thread does, so the test can deliver them late
// or out of order.
function createRuntime({ coarse = false, reduced = false, deferJS = false } = {}) {
  const pending = [];
  const jsQueue = [];
  const scrolls = [];
  const gestures = new Map();
  const detectorRenders = [];
  const haptics = [];
  const frames = [];
  const reanimated = {
    __esModule: true,
    default: { View: 'AnimatedView', ScrollView: 'AnimatedScroll' },
    Easing: { bezier: () => (value) => value },
    runOnJS: (fn) => (deferJS ? (...args) => jsQueue.push(() => fn(...args)) : fn),
    scrollTo: (_ref, x, y) => scrolls.push(y),
    useAnimatedRef: () => React.useRef(null),
    useAnimatedScrollHandler: (handler) => handler,
    useAnimatedStyle: (fn) => ({ readStyle: fn }),
    useFrameCallback: (callback) => {
      const ref = React.useRef(null);
      if (!ref.current) {
        ref.current = { active: false, setActive(value) { this.active = value; } };
        frames.push(ref.current);
      }
      ref.current.callback = callback;
      return ref.current;
    },
    useSharedValue: (initial) => React.useRef({ value: initial }).current,
    // A spring holds its target at once, like a timing the test has not run yet.
    withSpring: (target) => target,
    withTiming: (target, config, callback) => {
      pending.push({ config, callback });
      return target;
    },
  };
  const gestureHandler = {
    Gesture: {
      Pan: () => {
        const pan = { callbacks: {}, config: {} };
        for (const name of ['onStart', 'onUpdate', 'onFinalize']) pan[name] = (callback) => { pan.callbacks[name] = callback; return pan; };
        pan.activateAfterLongPress = (value) => { pan.config.longPress = value; return pan; };
        pan.minDistance = (value) => { pan.config.minDistance = value; return pan; };
        return pan;
      },
    },
    GestureDetector: ({ gesture, children }) => {
      detectorRenders.push(gesture);
      return React.createElement('Detector', { gesture }, children);
    },
  };
  const filename = path.resolve(__dirname, '../src/pages/Schedule/components/LessonDragLayer.jsx');
  const mocks = {
    react: React,
    'react-native': { Platform: { OS: 'web' }, StyleSheet: { create: (value) => value, absoluteFill: {} }, Text: 'Text', View: 'View' },
    'react-native-gesture-handler': gestureHandler,
    'react-native-reanimated': reanimated,
    'phosphor-react-native': { Prohibit: 'Prohibit', Plus: 'Plus', ArrowsLeftRight: 'ArrowsLeftRight' },
    '../../../hooks/useCoarsePointer': { __esModule: true, default: () => coarse },
    '../../../hooks/useReducedMotionPreference': { __esModule: true, default: () => reduced },
    '../../../utils/haptics': { triggerHaptic: (name) => haptics.push(name) },
    '../../../config/motion': loadPure('src/config/motion.js'),
    '../../../config/uiTokens': loadPure('src/config/uiTokens.js'),
    '../../../utils/scheduleTime': loadPure('src/utils/scheduleTime.js'),
    '../../../utils/timeLayout': loadPure('src/utils/timeLayout.js'),
    '../weekGridLayout': loadPure('src/pages/Schedule/weekGridLayout.js'),
  };
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.require = (name) => {
    assert.ok(name in mocks, name);
    return mocks[name];
  };
  mod._compile(babel.transformFileSync(filename, {
    configFile: false, babelrc: false,
    plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
  }).code, filename);
  return {
    ...mod.exports, pending, scrolls, gestures, detectorRenders, haptics, frames, jsQueue,
    flushJS({ reverse = false } = {}) {
      const calls = jsQueue.splice(0);
      (reverse ? calls.reverse() : calls).forEach((call) => call());
    },
    finishAnimations() {
      const callbacks = pending.splice(0).map((item) => item.callback).filter(Boolean);
      callbacks.forEach((callback) => callback(true));
    },
  };
}

const monday = new Date(2026, 10, 9);
const themeColors = { accentColor: '#0ac', accentSubtle: '#0ac1', dangerColor: '#c00', dangerSoft: '#c001', borderColor: '#333' };

// Two slots of 100 minutes from 08:00, one pixel a minute, right under the day headers.
const makeLayout = (rowHeights) => ({
  rowHeights, rowGaps: [0, 0], tail: 0, axisTop: 58, edges: [480, 580, 680],
  axis: { minutes: [480, 580, 580, 680], tops: [0, 100, 106, 206], folds: [], height: 206, scale: 1 },
});

async function mountArea(t, runtime, {
  statuses = {}, rowHeights = [100, 100], getTargetHint, getTargetPlace, onReachEnd, includeNeighbor = false, place, areaProps = {},
  lesson = { index: 0, subjectId: 'math', slotNumber: 1, timeInfo: { start: '08:00', end: '09:40' } },
} = {}) {
  const listeners = new Map();
  global.window = {
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: (type) => listeners.delete(type),
  };
  global.document = {
    hidden: false,
    body: { style: { cursor: '' } },
    addEventListener: (type, listener) => listeners.set(`document:${type}`, listener),
    removeEventListener: (type) => listeners.delete(`document:${type}`),
  };
  const areaListeners = new Map();
  const drops = [], changes = [], asked = [], stretches = [], edgePresses = [];
  const props = {
    layout: makeLayout(rowHeights), dayCount: 2, themeColors, getTargetHint, getTargetPlace, onReachEnd,
    getTarget: (source, rowIndex, column, start, over) => {
      asked.push([rowIndex, column, ...(start === undefined ? [] : [start]), ...(over ? [over] : [])]);
      return statuses[`${rowIndex}:${column}`] ?? (rowIndex === 0 && column === 0 ? 'source' : 'available');
    },
    onDrop: (source, rowIndex, column, start, over) => drops.push([
      source, rowIndex, column, ...(start === undefined ? [] : [start]), ...(over ? [over] : []),
    ]),
    onStretch: (source, start, end) => stretches.push([source.lesson, start, end]),
    onDragChange: (active, source) => changes.push([active, source?.lesson]),
    renderCard: (source) => React.createElement('Card', { lesson: source.lesson }),
    renderTime: (_source, time) => React.createElement('Ghost', { time }),
    scrollProps: { onLayout() {} },
    ...areaProps,
  };
  const element = () => React.createElement(runtime.LessonDragArea, props,
    React.createElement(runtime.DraggableLesson, { dragKey: '0:0', date: monday, lesson, rowIndex: 0, column: 0, place, onEdgePress: () => edgePresses.push(true) },
      React.createElement('Lesson')),
    includeNeighbor && React.createElement(runtime.DraggableLesson,
      { dragKey: '1:0', date: monday, lesson, rowIndex: 0, column: 1 },
      React.createElement('NeighborLesson')));
  let tree;
  // Host views answer contains() like DOM nodes: only the 'inside' marker lies inside the grid.
  await act(async () => { tree = create(element(), { createNodeMock: () => ({
    contains: (node) => node === 'inside', getBoundingClientRect: () => ({ left: 0, top: 0 }),
    addEventListener: (type, listener) => areaListeners.set(type, listener), removeEventListener: (type) => areaListeners.delete(type),
  }) }); });
  // The globals stay: a test may mount two areas, and each unmount removes its own window listeners.
  t.after(async () => act(async () => tree.unmount()));
  await act(async () => tree.root.findByType('AnimatedScroll').props.onLayout({ nativeEvent: { layout: { width: 400, height: 600 } } }));
  const gesture = () => tree.root.findAllByType('Detector')[0].props.gesture;
  const card = () => tree.root.findAll((node) => node.props.testID === 'lesson-drag-card')[0];
  const target = () => tree.root.findAll((node) => node.props.testID === 'lesson-drop-target')[0];
  const style = (node) => node.props.style.at(-1).readStyle();
  const edge = (side) => tree.root.findAll((node) => node.props.testID === `lesson-edge-${side}`)[0];
  return {
    tree, drops, changes, asked, stretches, edgePresses, lesson, listeners, areaListeners, gesture, card, target, style, edge,
    find: (testID) => tree.root.findAll((node) => node.props.testID === testID)[0],
    async update(changes) {
      Object.assign(props, changes);
      await act(async () => tree.update(element()));
    },
    async settle(value) {
      props.settling = value;
      await act(async () => tree.update(element()));
    },
    start: (point = { x: 10, y: 10 }) => act(async () => gesture().callbacks.onStart(point)),
    move: (translationX, translationY = 0) => act(async () => gesture().callbacks.onUpdate({ translationX, translationY })),
    release: (event = {}) => act(async () => gesture().callbacks.onFinalize(event, true)),
  };
}

test('a mouse lifts a card after a short move; a finger lifts it after a hold', async (t) => {
  const mouse = await mountArea(t, createRuntime());
  assert.deepEqual(mouse.gesture().config, { minDistance: 6 });
  const touch = await mountArea(t, createRuntime({ coarse: true }));
  assert.deepEqual(touch.gesture().config, { longPress: 300 });
});

test('only the dragged lesson wrapper renders when a drag starts and ends', async (t) => {
  const runtime = createRuntime();
  const area = await mountArea(t, runtime, { includeNeighbor: true });
  // Each card has a detector of its own and one for each of its two edges.
  assert.equal(area.tree.root.findAllByType('Detector').length, 6);
  const own = area.tree.root.findAllByType('Detector').slice(0, 3).map((node) => node.props.gesture);
  runtime.detectorRenders.length = 0;

  await area.start();
  assert.deepEqual(runtime.detectorRenders, own);
  assert.ok(area.card());

  await area.release();
  await act(async () => runtime.finishAnimations());
  assert.deepEqual(runtime.detectorRenders, [...own, ...own]);
  assert.equal(area.card(), undefined);
});

test('the lifted card follows the pointer, sticks into a free cell it is over, and that cell shows the time it would take', async (t) => {
  const runtime = createRuntime();
  const area = await mountArea(t, runtime);
  assert.equal(area.card(), undefined);
  await area.start();
  assert.deepEqual(area.changes, [[true, area.lesson]]);
  const lessonView = () => area.tree.root.findByType('Lesson').parent;
  assert.deepEqual(lessonView().props.style[1], { opacity: 0 }, 'the pressed card stays mounted, only hidden');
  assert.equal(area.tree.root.findAll((node) => node.props.style?.[0]?.borderStyle === 'dashed').length, 1, 'its cell keeps an outline');
  assert.deepEqual(area.card().findByType('Card').props.lesson, area.lesson);
  const columns = { first: 12 + 84 + 6, dayWidth: (400 - 24 - 84 - 12) / 2 };
  assert.deepEqual(area.style(area.card()).transform.slice(0, 2), [{ translateX: columns.first }, { translateY: 58 }]);
  await area.move(150, 20);
  const cell = { x: columns.first + columns.dayWidth + 6, y: 58 };
  const drawnIn = (free, inCell) => free + (inCell - free) * 0.85;
  const card = area.style(area.card());
  assert.deepEqual(card.transform.slice(0, 2), [{ translateX: drawnIn(columns.first + 150, cell.x) }, { translateY: drawnIn(78, cell.y) }],
    'drawn into the cell, leaning a little towards the pointer');
  assert.deepEqual([card.width, card.height, card.opacity.toFixed(2)], [columns.dayWidth, 100, '0.92'], 'it takes the size of the cell and turns nearly solid');
  assert.deepEqual(card.transform.slice(2), [{ scale: 1 }, { rotate: '0deg' }], 'it lies flat in the cell');
  assert.deepEqual(area.asked, [[0, 0], [0, 1]], 'the lift checks its own cell, then only a change of cell asks the grid');
  assert.deepEqual(area.style(area.target()).transform.slice(0, 2), [{ translateX: cell.x }, { translateY: cell.y }]);
  const mark = () => area.tree.root.findAll((node) => node.props.testID === 'lesson-drop-target-mark')[0];
  assert.equal(mark().findAllByType('Ghost').length, 1, 'the time it would take sits above the card');
  assert.equal(global.document.body.style.cursor, 'grabbing');
  await area.release();
  assert.equal(area.drops.length, 0, 'the class moves once the card has landed');
  assert.ok(runtime.pending.some((item) => item.config.duration === 180), 'it lands over 180 ms');
  await act(async () => runtime.finishAnimations());
  assert.deepEqual(area.drops, [[{ date: monday, lesson: area.lesson }, 0, 1]]);
  assert.deepEqual(area.changes.at(-1), [false, area.lesson]);
  assert.equal(area.card(), undefined);
  assert.equal(lessonView().props.style[1], false);
  assert.equal(global.document.body.style.cursor, '');
});

test('a card leaves a cell it stuck to for one that refuses it and leans into a fast move', async (t) => {
  const runtime = createRuntime();
  const area = await mountArea(t, runtime, { statuses: { '1:1': 'blocked' } });
  const [frame] = runtime.frames;
  await area.start();
  await area.move(150, 20);
  assert.equal(area.style(area.card()).opacity.toFixed(2), '0.92');
  await area.move(150, 110);
  const card = area.style(area.card());
  assert.deepEqual(card.transform.slice(0, 2), [{ translateX: 12 + 84 + 6 + 150 }, { translateY: 58 + 110 }], 'free again, under the pointer');
  assert.deepEqual([card.width, card.opacity], [(400 - 24 - 84 - 12) / 2, 0.5]);
  await act(async () => frame.callback({ timestamp: 1 }));
  assert.ok(parseFloat(area.style(area.card()).transform[3].rotate) > -1, 'moving right, it leans to the right');
  await area.move(150, 110);
  for (let step = 0; step < 60; step += 1) await act(async () => frame.callback({ timestamp: 2 + step }));
  assert.ok(Math.abs(parseFloat(area.style(area.card()).transform[3].rotate) + 2) < 0.1, 'and straightens when it stops');
  await area.release();
  await act(async () => runtime.finishAnimations());
});

test('while the week reshapes no cell takes the card, and after it only a deliberate move aims again', async (t) => {
  const runtime = createRuntime();
  const area = await mountArea(t, runtime);
  const [frame] = runtime.frames;
  await area.start();
  await area.settle(true);
  await area.move(150, 20);
  assert.equal(area.target(), undefined, 'the cells are still moving');
  await area.settle(false);
  await act(async () => frame.callback({ timestamp: 1 }));
  assert.equal(area.target(), undefined, 'a card held still does not fall into the cell now under it');
  await area.move(156, 24);
  assert.equal(area.target(), undefined, 'a small tremor is not a move');
  await area.release();
  await act(async () => runtime.finishAnimations());
  assert.deepEqual(area.drops, [], 'released there, it goes back');

  await area.start();
  await area.settle(true);
  await area.settle(false);
  await area.move(150, 20);
  assert.ok(area.target(), 'a real move aims again');
  await area.release();
  await act(async () => runtime.finishAnimations());
  assert.deepEqual(area.drops.map(([, rowIndex, column]) => [rowIndex, column]), [[0, 1]]);
});

for (const status of ['blocked', 'full']) {
test(`a ${status} cell is marked as such and a release there puts the card back`, async (t) => {
  const runtime = createRuntime();
  const area = await mountArea(t, runtime, { statuses: { '1:1': status } });
  await area.start();
  await area.move(150, 110);
  assert.equal(area.tree.root.findAll((node) => node.props.testID === 'lesson-drop-target-mark')[0].findAllByType('Prohibit').length, 1,
    'the mark sits above the lifted card');
  assert.equal(area.target().findAllByType('Ghost').length, 0);
  assert.equal(global.document.body.style.cursor, 'not-allowed');
  await area.release();
  assert.ok(runtime.pending.some((item) => item.config.duration === 120), 'it returns over 120 ms');
  assert.deepEqual(area.style(area.card()).transform.slice(0, 2), [{ translateX: 12 + 84 + 6 }, { translateY: 58 }]);
  await act(async () => runtime.finishAnimations());
  assert.deepEqual(area.drops, []);
  assert.equal(area.card(), undefined);
});
}

test('the limit hint fits below a full slot at the top of the grid', async t => {
  const area = await mountArea(t, createRuntime(), {
    statuses: { '0:1': 'full' },
    getTargetHint: target => target.status === 'full' ? { title: 'Full', message: 'Choose another time.' } : null,
  });
  await area.start();
  await area.move(150, 20);
  const hint = area.find('lesson-drop-hint');
  await act(async () => hint.props.onLayout({ nativeEvent: { layout: { height: 88 } } }));
  const bottom = area.style(hint.parent).transform[0].translateY - hint.props.style[0].bottom;
  assert.ok(bottom - 88 >= 58 + 100);
  assert.ok(bottom <= 600);
});

test('a slot past the end of the day refuses the card like a blocked cell and explains why right above it', async (t) => {
  const runtime = createRuntime();
  const area = await mountArea(t, runtime, {
    statuses: { '1:1': 'outside' },
    getTargetHint: (target) => (target.status === 'outside' ? { title: 'Slot 3 does not fit', message: 'It would end at 00:20.' } : null),
  });
  const hint = () => area.tree.root.findAll((node) => node.props.testID === 'lesson-drop-hint')[0];
  await area.start();
  assert.equal(hint(), undefined);
  await area.move(150, 110);
  assert.deepEqual(hint().findAllByType('Text').map((node) => node.props.children), ['Slot 3 does not fit', 'It would end at 00:20.']);
  assert.equal(hint().props.accessibilityRole, 'alert');
  assert.equal(area.tree.root.findAll((node) => node.props.testID === 'lesson-drop-target-mark')[0].findAllByType('Prohibit').length, 1);
  assert.equal(global.document.body.style.cursor, 'not-allowed');
  await area.release();
  await act(async () => runtime.finishAnimations());
  assert.deepEqual(area.drops, []);
  assert.equal(hint(), undefined);
});

test('Escape and a release over its own cell or outside the days return the card without moving the class', async (t) => {
  const runtime = createRuntime();
  const area = await mountArea(t, runtime);
  await area.start();
  await area.move(150);
  await act(async () => area.listeners.get('keydown')({ key: 'Escape', preventDefault() {}, stopPropagation() {} }));
  await area.move(160);
  await act(async () => runtime.finishAnimations());
  assert.deepEqual(area.drops, []);
  await area.start();
  await area.move(-200);
  assert.equal(area.target(), undefined, 'outside the days there is no target');
  await area.release();
  await act(async () => runtime.finishAnimations());
  await area.start();
  await area.move(5, 5);
  await area.release();
  await act(async () => runtime.finishAnimations());
  assert.deepEqual(area.drops, []);
});

test('with reduced motion the card lands and returns at once', async (t) => {
  const runtime = createRuntime({ reduced: true });
  const area = await mountArea(t, runtime);
  await area.start();
  await area.move(150);
  await area.release();
  assert.equal(runtime.pending.length, 0);
  assert.equal(area.drops.length, 1);
});

test('near the bottom edge the week scrolls under the card, which stays under the pointer', async (t) => {
  const runtime = createRuntime();
  // Over a cell that refuses it the card is not drawn in, so it stays under the pointer.
  const area = await mountArea(t, runtime, { rowHeights: [400, 400], statuses: { '1:0': 'blocked' } });
  const [frame] = runtime.frames;
  assert.equal(frame.active, false, 'nothing runs every frame while no card is lifted');
  await area.start();
  assert.equal(frame.active, true);
  await area.move(0, 300);
  await act(async () => frame.callback());
  assert.deepEqual(runtime.scrolls, [], 'the middle of the week does not scroll');
  await area.move(0, 540);
  await act(async () => frame.callback());
  assert.equal(runtime.scrolls.length, 1);
  assert.ok(runtime.scrolls[0] > 0);
  assert.deepEqual(area.style(area.card()).transform[1], { translateY: 58 + 540 });
  await area.release();
  assert.equal(frame.active, false);
});

test('held at the bottom of the week or below it, even outside the window, the week keeps growing and its last row stays the target', async (t) => {
  const runtime = createRuntime();
  let reached = 0;
  const area = await mountArea(t, runtime, { onReachEnd: () => { reached += 1; } });
  const [frame] = runtime.frames;
  await area.start();
  await area.move(150, 30);
  await act(async () => frame.callback({ timestamp: 1000 }));
  assert.equal(reached, 0, 'the middle of the week does not grow');
  await area.move(150, 900);
  await act(async () => frame.callback({ timestamp: 2000 }));
  await act(async () => frame.callback({ timestamp: 2100 }));
  assert.equal(reached, 1, 'not more often than the interval');
  await act(async () => frame.callback({ timestamp: 2300 }));
  assert.equal(reached, 2, 'it keeps growing while the pointer rests there');
  assert.ok(area.target(), 'below the week the last row is the target');
  await area.release();
  await act(async () => runtime.finishAnimations());
  assert.deepEqual(area.drops.map(([, rowIndex, column]) => [rowIndex, column]), [[1, 1]], 'a release there lands in the last row');
});

test('a flick that activates and ends in one frame, with no update between, still lands where it was released', async (t) => {
  const runtime = createRuntime();
  const area = await mountArea(t, runtime);
  await area.start();
  await area.release({ translationX: 150, translationY: 20 });
  assert.ok(runtime.pending.some((item) => item.config.duration === 180));
  await act(async () => runtime.finishAnimations());
  assert.deepEqual(area.drops, [[{ date: monday, lesson: area.lesson }, 0, 1]]);
  assert.equal(area.card(), undefined);
});

test('a release that reaches JS before the lift still lands, and the next card can be lifted', async (t) => {
  const runtime = createRuntime({ deferJS: true });
  const area = await mountArea(t, runtime);
  await area.start();
  await area.release({ translationX: 150, translationY: 20 });
  assert.equal(area.card(), undefined, 'React has not seen the lift yet');
  await act(async () => runtime.flushJS({ reverse: true }));
  await act(async () => runtime.flushJS());
  await act(async () => runtime.finishAnimations());
  await act(async () => runtime.flushJS());
  assert.deepEqual(area.drops, [[{ date: monday, lesson: area.lesson }, 0, 1]]);
  assert.equal(area.card(), undefined);
  await area.start();
  await act(async () => runtime.flushJS());
  assert.ok(area.card(), 'the drag ended, so a new one starts');
});

test('a drag whose end never arrives is ended by the next pointer release and called off when the window loses focus', async (t) => {
  const runtime = createRuntime();
  const area = await mountArea(t, runtime);
  await area.start();
  await area.move(150, 20);
  await act(async () => {
    area.listeners.get('pointerup')();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await act(async () => runtime.finishAnimations());
  assert.deepEqual(area.drops, [[{ date: monday, lesson: area.lesson }, 0, 1]], 'the release lands it on the free cell under it');
  await area.start();
  await area.move(150, 20);
  await act(async () => area.listeners.get('blur')());
  await act(async () => runtime.finishAnimations());
  assert.equal(area.drops.length, 1, 'leaving the window puts the card back');
  assert.equal(area.card(), undefined);
});

test('a lift that reaches JS after the drag was called off lifts nothing', async (t) => {
  const runtime = createRuntime({ deferJS: true });
  const area = await mountArea(t, runtime);
  await area.start();
  await act(async () => area.listeners.get('blur')());
  await act(async () => runtime.flushJS());
  assert.equal(area.card(), undefined);
  assert.deepEqual(area.changes, []);
  await area.start();
  await act(async () => runtime.flushJS());
  assert.ok(area.card(), 'nothing is left half-lifted');
});

test('a landing whose animation never reports back still ends once its time is up', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const runtime = createRuntime();
  const area = await mountArea(t, runtime);
  await area.start();
  await area.move(150, 20);
  await area.release();
  assert.ok(area.card(), 'the card is on its way');
  await act(async () => t.mock.timers.tick(180 + 120));
  assert.deepEqual(area.drops, [[{ date: monday, lesson: area.lesson }, 0, 1]]);
  assert.equal(area.card(), undefined);
  await act(async () => runtime.finishAnimations());
  assert.equal(area.drops.length, 1, 'a late animation callback does not drop the class twice');
});

test('Escape ends a landing at once and is left to dialogs when no card is lifted', async (t) => {
  const runtime = createRuntime();
  const area = await mountArea(t, runtime);
  const escape = () => {
    const event = { key: 'Escape', prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
    area.listeners.get('keydown')?.(event);
    return event;
  };
  await area.start();
  await area.move(150, 20);
  await act(async () => escape());
  assert.ok(area.card(), 'the first Escape sends the card back');
  await act(async () => escape());
  assert.equal(area.card(), undefined, 'a second Escape ends the return without waiting for the animation');
  assert.deepEqual(area.drops, []);
  assert.equal(global.document.body.style.cursor, '');
  assert.equal(area.listeners.get('keydown'), undefined, 'without a lifted card Escape reaches the dialog');
});

test('focus moving out of the grid, as a dialog takes it, or a hidden page calls the drag off', async (t) => {
  const runtime = createRuntime();
  const area = await mountArea(t, runtime);
  await area.start();
  await area.move(150, 20);
  const animations = runtime.pending.length;
  await act(async () => area.listeners.get('focusin')({ target: 'inside' }));
  assert.equal(runtime.pending.length, animations, 'focus inside the grid changes nothing');
  assert.ok(area.card());
  await act(async () => area.listeners.get('focusin')({ target: 'dialog' }));
  await act(async () => runtime.finishAnimations());
  assert.equal(area.card(), undefined);
  await area.start();
  await area.move(150, 20);
  global.document.hidden = true;
  await act(async () => area.listeners.get('document:visibilitychange')());
  global.document.hidden = false;
  await act(async () => runtime.finishAnimations());
  assert.equal(area.card(), undefined);
  assert.deepEqual(area.drops, []);
});

const freeLesson = { index: 0, subjectId: 'math', slotNumber: null, timeInfo: { start: '08:20', end: '09:20' } };

test('a class at a time of its own keeps its length and takes the time its top edge is at, near a slot edge that edge', async (t) => {
  const runtime = createRuntime();
  const place = { top: 20, height: 60, left: 0, right: 0 };
  const area = await mountArea(t, runtime, {
    lesson: freeLesson, place,
    getTargetPlace: (_source, _rowIndex, _column, start) => ({ top: start - 480, height: 60, left: 0, right: 0, rowIndex: 0 }),
  });
  await area.start({ x: 10, y: 10 });
  assert.deepEqual(area.asked, [[null, 0, 500]], 'it lifts off where it stands');
  await area.move(150, 12);
  assert.deepEqual(area.asked.at(-1), [null, 1, 510], 'five-minute steps');
  await area.move(150, 23);
  assert.deepEqual(area.asked.at(-1), [null, 1, 520], 'its end takes the end of the slot');
  assert.equal(area.style(area.target()).height, 60);
  assert.deepEqual(area.tree.root.findAllByType('Ghost')[0].props.time.start, 520);
  await area.release();
  await act(async () => runtime.finishAnimations());
  assert.deepEqual(area.drops, [[{ date: monday, lesson: freeLesson }, null, 1, 520]]);
});

test('a cell another class takes part of still takes the card, in the part of the column left for it', async (t) => {
  const runtime = createRuntime();
  const area = await mountArea(t, runtime, {
    statuses: { '0:1': 'beside' }, getTargetPlace: (_source, rowIndex) => ({ rowIndex, top: 0, height: 100, left: 0.5, right: 0 }),
  });
  const dayWidth = (400 - 24 - 84 - 12) / 2;
  await area.start();
  await area.move(150, 20);
  const target = area.style(area.target());
  assert.deepEqual([target.transform[0].translateX, target.width], [12 + 84 + 6 + dayWidth + 6 + dayWidth / 2 + 2, dayWidth / 2 - 2]);
  assert.equal(area.tree.root.findAllByType('Ghost').length, 1);
  assert.equal(global.document.body.style.cursor, 'grabbing');
  await area.release();
  await act(async () => runtime.finishAnimations());
  assert.deepEqual(area.drops, [[{ date: monday, lesson: area.lesson }, 0, 1]]);
});

test('a mouse stretches a class by its edge; Escape and a release where it began leave it as it was', async (t) => {
  const runtime = createRuntime();
  const area = await mountArea(t, runtime);
  const gesture = (side) => area.edge(side).parent.props.gesture.callbacks;
  const stretched = () => area.tree.root.findAll((node) => node.props.testID === 'lesson-stretch-card')[0];
  await act(async () => gesture('end').onStart({}));
  assert.equal(area.card(), undefined, 'the class is not lifted');
  assert.equal(global.document.body.style.cursor, 'ns-resize');
  await act(async () => gesture('end').onUpdate({ translationX: 0, translationY: 48 }));
  const card = area.style(stretched());
  assert.deepEqual([card.height, card.transform[1]], [146, { translateY: 58 }], 'only its lower edge moves, to a five-minute step');
  await act(async () => gesture('end').onFinalize({}));
  assert.deepEqual(area.stretches, [[area.lesson, 480, 620]]);
  assert.equal(stretched(), undefined);

  await act(async () => gesture('start').onStart({}));
  await act(async () => gesture('start').onUpdate({ translationX: 0, translationY: 30 }));
  await act(async () => area.listeners.get('keydown')({ key: 'Escape', preventDefault() {}, stopPropagation() {} }));
  await act(async () => gesture('start').onFinalize({}));
  await act(async () => gesture('start').onStart({}));
  await act(async () => gesture('start').onUpdate({ translationX: 0, translationY: 1 }));
  await act(async () => gesture('start').onFinalize({}));
  assert.equal(area.stretches.length, 1);
  area.edge('start').props.onClick();
  assert.equal(area.edgePresses.length, 1, 'a plain click on the edge still opens the class');

  const touch = await mountArea(t, createRuntime({ coarse: true }));
  assert.equal(touch.edge('end'), undefined, 'a finger would catch the edge instead of the card');
});

// Tuesday, 140 pixels wide from x 248, has a class in its first slot, drawn there with these cards.
const tuesdayCards = [[], [{ key: '1:0', index: 0, start: 480, top: 58, height: 100, left: 0, right: 0 }]];

test('over another class the pointer picks its middle to trade places or a side to stand beside it', async (t) => {
  const runtime = createRuntime();
  const partner = { date: monday, lesson: { index: 0, subjectId: 'art' }, place: { rowIndex: 0, top: 0, height: 100, left: 0, right: 0 },
    destination: { rowIndex: 0, top: 0, height: 60, left: 0, right: 0 }, traded: { index: 0, subjectId: 'art', slotNumber: null } };
  const area = await mountArea(t, runtime, { includeNeighbor: true, areaProps: {
    cards: tuesdayCards, getSwapPartner: () => partner,
    getTarget: (_source, rowIndex, column, start, over) => {
      area.asked.push([rowIndex, column, over]);
      return !over ? 'available' : over.zone === 'over' ? 'swap' : 'beside';
    },
  } });
  await area.start({ x: 10, y: 10 });
  await area.move(156, 20);
  assert.deepEqual(area.asked.at(-1), [0, 1, { index: 0, zone: 'before' }], 'ten pixels into the class');
  assert.equal(area.find('lesson-swap-partner'), undefined);
  await area.move(206, 20);
  assert.deepEqual(area.asked.at(-1), [0, 1, { index: 0, zone: 'over' }]);
  const shown = area.find('lesson-swap-partner');
  assert.equal(shown.findByType('Card').props.lesson, partner.traded);
  assert.deepEqual([shown.props.style[1].height, area.style(shown).transform], [60, [{ translateX: 102 }, { translateY: 58 }]],
    'the other class already stands where it would go');
  const isAway = () => area.tree.root.findByType('NeighborLesson').parent.props.style[1] !== false;
  assert.equal(isAway(), true, 'and is gone from its own place');
  await area.move(276, 20);
  assert.deepEqual(area.asked.at(-1), [0, 1, { index: 0, zone: 'after' }]);
  assert.equal(isAway(), false);
  await area.release();
  await act(async () => runtime.finishAnimations());
  assert.deepEqual(area.drops, [[{ date: monday, lesson: area.lesson }, 0, 1, { index: 0, zone: 'after' }]]);

  await area.start({ x: 10, y: 10 });
  await area.move(206, 130);
  assert.deepEqual(area.asked.at(-1), [1, 1, undefined], 'below the class its slot is free');
  await area.release();
  await act(async () => runtime.finishAnimations());
});

test('a class at a time of its own starts with the class it is held over', async (t) => {
  const runtime = createRuntime();
  const area = await mountArea(t, runtime, {
    lesson: freeLesson, place: { top: 20, height: 60, left: 0, right: 0 }, areaProps: { cards: tuesdayCards },
    getTargetPlace: (_source, _rowIndex, _column, start) => ({ top: start - 480, height: 60, left: 0, right: 0, rowIndex: 0 }),
  });
  await area.start({ x: 10, y: 10 });
  await area.move(156, 40);
  assert.deepEqual(area.asked.at(-1), [null, 1, 480, { index: 0, zone: 'before' }]);
  await area.release();
  await act(async () => runtime.finishAnimations());
  assert.deepEqual(area.drops[0].slice(1), [null, 1, 480, { index: 0, zone: 'before' }]);
});

test('Ctrl held during a drag leaves the class in place and drops a copy of it', async (t) => {
  const runtime = createRuntime();
  const area = await mountArea(t, runtime, { areaProps: { copies: true, cards: [[{ key: '0:0', index: 0, start: 480, top: 58, height: 100, left: 0, right: 0 }], []] } });
  const press = (type, event) => act(async () => area.listeners.get(type)({ key: 'Control', ctrlKey: type === 'keydown', preventDefault() {}, ...event }));
  await area.start();
  await area.move(150, 20);
  await press('keydown');
  assert.ok(area.find('lesson-copy-badge'));
  assert.equal(area.tree.root.findByType('Lesson').parent.props.style[1], false, 'the class itself is back');
  assert.equal(global.document.body.style.cursor, 'copy');
  await press('keyup');
  assert.equal(area.find('lesson-copy-badge'), undefined);
  await press('keydown');
  await area.move(60, 20);
  assert.deepEqual(area.asked.at(-1), [0, 0, { index: 0, zone: 'over' }], 'a copy can stand beside its own class');
  await area.move(150, 20);
  await area.release();
  await act(async () => runtime.finishAnimations());
  assert.deepEqual(area.drops, [[{ date: monday, lesson: area.lesson, copy: true }, 0, 1]]);

  const readOnly = await mountArea(t, createRuntime());
  await readOnly.start();
  await act(async () => readOnly.listeners.get('keydown')({ key: 'Control', ctrlKey: true, preventDefault() {} }));
  assert.equal(readOnly.find('lesson-copy-badge'), undefined, 'without copies the key does nothing');
});

test('a subject dragged in from outside the week lands in a cell and leaves nothing behind otherwise', async (t) => {
  const runtime = createRuntime();
  const incoming = { lesson: { index: null, subjectId: 'math', slotNumber: null }, copy: { lesson: { subjectId: 'math' } } };
  const area = await mountArea(t, runtime);
  assert.equal(area.areaListeners.has('dragover'), false);
  await area.update({ incoming });
  const carry = async (type, clientX, clientY, extra) => {
    const event = { clientX, clientY, dataTransfer: {}, preventDefault() { this.taken = true; }, ...extra };
    await act(async () => area.areaListeners.get(type)(event));
    return event;
  };
  const over = await carry('dragover', 60, 100);
  assert.deepEqual([over.taken, over.dataTransfer.dropEffect], [true, 'copy']);
  assert.equal(area.style(area.card()).opacity, 0, 'the browser draws the subject until a cell takes it');
  await carry('dragover', 300, 200);
  assert.deepEqual(area.asked.at(-1), [1, 1]);
  assert.equal(area.style(area.card()).opacity.toFixed(2), '0.92');
  await carry('dragleave', 500, 200, { relatedTarget: 'outside' });
  assert.equal(area.card(), undefined, 'it has no place to fly back to');
  assert.deepEqual(area.drops, []);

  await carry('dragover', 300, 200);
  await carry('dragleave', 300, 210, { relatedTarget: 'inside' });
  await carry('drop', 300, 200);
  await act(async () => runtime.finishAnimations());
  assert.deepEqual(area.drops, [[incoming, 1, 1]]);
});

test('a mouse drawn over free cells marks a stretch of the day for a new class', async (t) => {
  const sweeps = [];
  const area = await mountArea(t, createRuntime(), { areaProps: {
    getSweep: (column, from, to) => (column === 1 ? { start: 480 + 100 * Math.min(from, to), end: 580 + 100 * Math.max(from, to) } : null),
    onSweep: (...marked) => sweeps.push(marked),
  } });
  global.document.body.style.userSelect = '';
  const free = { closest: () => null };
  const pointer = (type, clientX, clientY, extra) => act(async () => area.areaListeners.get(`pointer${type}`)({
    button: 0, buttons: 1, pointerType: 'mouse', target: free, clientX, clientY, ...extra,
  }));
  await pointer('down', 300, 100);
  await pointer('move', 300, 120);
  assert.equal(area.find('lesson-sweep'), undefined, 'within one cell it is still a click');
  await pointer('move', 300, 200);
  const marked = area.find('lesson-sweep');
  assert.deepEqual([marked.props.style[1].top, marked.props.style[1].height], [58, 206]);
  assert.deepEqual(marked.findByType('Ghost').props.time, { start: 480, end: 680 });
  assert.equal(global.document.body.style.userSelect, 'none');
  await pointer('up', 300, 200);
  assert.deepEqual(sweeps, [[1, 0, 1]]);
  assert.equal(area.find('lesson-sweep'), undefined);
  assert.equal(global.document.body.style.userSelect, '');

  await pointer('down', 300, 100);
  await pointer('move', 300, 200);
  await act(async () => area.listeners.get('document:keydown')({ key: 'Escape', preventDefault() {}, stopPropagation() {} }));
  await pointer('up', 300, 200);
  for (const [x, y, extra] of [[60, 100], [300, 100, { target: { closest: () => ({}) } }], [300, 100, { pointerType: 'touch' }], [300, 20]]) {
    await pointer('down', x, y, extra);
    await pointer('move', x, 200);
    await pointer('up', x, 200);
  }
  assert.equal(sweeps.length, 1, 'Escape, a refused cell, a class, a finger and the day headers mark nothing');
});
