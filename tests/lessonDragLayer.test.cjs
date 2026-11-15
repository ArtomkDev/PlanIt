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
    GestureDetector: ({ gesture, children }) => React.createElement('Detector', { gesture }, children),
  };
  const filename = path.resolve(__dirname, '../src/pages/Schedule/components/LessonDragLayer.jsx');
  const mocks = {
    react: React,
    'react-native': { Platform: { OS: 'web' }, StyleSheet: { create: (value) => value, absoluteFill: {} }, View: 'View' },
    'react-native-gesture-handler': gestureHandler,
    'react-native-reanimated': reanimated,
    'phosphor-react-native': { Prohibit: 'Prohibit', ArrowsLeftRight: 'ArrowsLeftRight' },
    '../../../hooks/useCoarsePointer': { __esModule: true, default: () => coarse },
    '../../../hooks/useReducedMotionPreference': { __esModule: true, default: () => reduced },
    '../../../utils/haptics': { triggerHaptic: (name) => haptics.push(name) },
    '../../../config/motion': loadPure('src/config/motion.js'),
    '../../../config/uiTokens': loadPure('src/config/uiTokens.js'),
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
    ...mod.exports, pending, scrolls, gestures, haptics, frames, jsQueue,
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

async function mountArea(t, runtime, { statuses = {}, rowHeights = [100, 100] } = {}) {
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
  const drops = [], changes = [], asked = [];
  const lesson = { index: 0, subjectId: 'math' };
  const props = {
    rowHeights, dayCount: 2, themeColors,
    getTarget: (source, rowIndex, column) => {
      asked.push([rowIndex, column]);
      return statuses[`${rowIndex}:${column}`] ?? (rowIndex === 0 && column === 0 ? 'source' : 'available');
    },
    onDrop: (...args) => drops.push(args),
    onDragChange: (active, source) => changes.push([active, source?.lesson]),
    renderCard: (source) => React.createElement('Card', { lesson: source.lesson }),
    renderGhost: () => React.createElement('Ghost'),
    scrollProps: { onLayout() {} },
  };
  const element = () => React.createElement(runtime.LessonDragArea, props,
    React.createElement(runtime.DraggableLesson, { dragKey: '0:0', date: monday, lesson, rowIndex: 0, column: 0, index: 0, count: 1 },
      React.createElement('Lesson')));
  let tree;
  // Host views answer contains() like DOM nodes: only the 'inside' marker lies inside the grid.
  await act(async () => { tree = create(element(), { createNodeMock: () => ({ contains: (node) => node === 'inside' }) }); });
  // The globals stay: a test may mount two areas, and each unmount removes its own window listeners.
  t.after(async () => act(async () => tree.unmount()));
  await act(async () => tree.root.findByType('AnimatedScroll').props.onLayout({ nativeEvent: { layout: { width: 400, height: 600 } } }));
  const gesture = () => tree.root.findByType('Detector').props.gesture;
  const card = () => tree.root.findAll((node) => node.props.testID === 'lesson-drag-card')[0];
  const target = () => tree.root.findAll((node) => node.props.testID === 'lesson-drop-target')[0];
  const style = (node) => node.props.style.at(-1).readStyle();
  return {
    tree, drops, changes, asked, lesson, listeners, gesture, card, target, style,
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

test('the lifted card follows the pointer, its cell keeps an outline, and a free cell gets the ghost', async (t) => {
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
  assert.deepEqual(area.style(area.card()).transform.slice(0, 2), [{ translateX: columns.first + 150 }, { translateY: 78 }]);
  assert.deepEqual(area.asked, [[0, 0], [0, 1]], 'the lift checks its own cell, then only a change of cell asks the grid');
  assert.equal(area.target().props.style[1].left, columns.first + columns.dayWidth + 6);
  assert.equal(area.target().findAllByType('Ghost').length, 1);
  assert.equal(global.document.body.style.cursor, 'grabbing');
  await area.release();
  assert.equal(area.drops.length, 0, 'the class moves once the card has landed');
  assert.ok(runtime.pending.some((item) => item.config.duration === 240), 'it lands over 240 ms');
  await act(async () => runtime.finishAnimations());
  assert.deepEqual(area.drops, [[{ date: monday, lesson: area.lesson }, 0, 1]]);
  assert.deepEqual(area.changes.at(-1), [false, area.lesson]);
  assert.equal(area.card(), undefined);
  assert.equal(lessonView().props.style[1], false);
  assert.equal(global.document.body.style.cursor, '');
});

test('a blocked cell is marked as such and a release there puts the card back', async (t) => {
  const runtime = createRuntime();
  const area = await mountArea(t, runtime, { statuses: { '1:1': 'blocked' } });
  await area.start();
  await area.move(150, 110);
  assert.equal(area.tree.root.findAll((node) => node.props.testID === 'lesson-drop-target-mark')[0].findAllByType('Prohibit').length, 1,
    'the mark sits above the lifted card');
  assert.equal(area.target().findAllByType('Ghost').length, 0);
  assert.equal(global.document.body.style.cursor, 'not-allowed');
  await area.release();
  assert.ok(runtime.pending.some((item) => item.config.duration === 180), 'it returns over 180 ms');
  assert.deepEqual(area.style(area.card()).transform.slice(0, 2), [{ translateX: 12 + 84 + 6 }, { translateY: 58 }]);
  await act(async () => runtime.finishAnimations());
  assert.deepEqual(area.drops, []);
  assert.equal(area.card(), undefined);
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
  const area = await mountArea(t, runtime, { rowHeights: [400, 400] });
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

test('a flick that activates and ends in one frame, with no update between, still lands where it was released', async (t) => {
  const runtime = createRuntime();
  const area = await mountArea(t, runtime);
  await area.start();
  await area.release({ translationX: 150, translationY: 20 });
  assert.ok(runtime.pending.some((item) => item.config.duration === 240));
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
  await act(async () => t.mock.timers.tick(240 + 120));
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
