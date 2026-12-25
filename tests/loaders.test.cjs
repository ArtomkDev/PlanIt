const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;

function load(source, mocks = {}) {
  const filename = path.resolve(__dirname, '../src', source);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.require = name => Object.hasOwn(mocks, name) ? mocks[name] : require(name);
  mod._compile(babel.transformFileSync(filename).code, filename);
  return mod.exports;
}

const shape = load('components/ui/blymShape.js');
const numbers = d => d.match(/-?\d+(?:\.\d+)?/g).map(Number);
const points = d => numbers(d).reduce((list, value, i) => (i % 2 ? list.at(-1).push(value) : list.push([value]), list), []);

function loaderMocks({ reduced = false } = {}) {
  const runs = [];
  return { runs, mocks: {
    'react-native': { View: 'View', StyleSheet: { absoluteFill: {} } },
    'react-native-svg': { __esModule: true, default: 'Svg', Path: 'Path' },
    'react-native-reanimated': {
      __esModule: true, default: { View: 'AnimatedView' }, createAnimatedComponent: () => 'AnimatedPath',
      Easing: { linear: 'linear' }, useSharedValue: value => React.useRef({ value }).current,
      useDerivedValue: read => ({ get value() { return read(); } }), useAnimatedProps: read => read, useAnimatedStyle: read => read,
      withTiming: value => value, withDelay: (_, value) => value, cancelAnimation: () => runs.push('stop'),
      withRepeat: () => { runs.push('loop'); return 0; },
    },
    '../../hooks/useReducedMotionPreference': () => reduced,
    './blymShape': shape,
  } };
}

test('Blym folds from the drawn outline into a round ball', () => {
  const body = shape.foldable(shape.blymBody);
  const open = points(shape.foldedPath(body, 0));
  for (const vertex of [[18, -8], [13, 15], [6, 17], [-9, 17], [-19, -2], [-15, -9]]) {
    assert.ok(open.some(([x, y]) => x === vertex[0] && y === vertex[1]), `outline keeps ${vertex}`);
  }
  const ball = points(shape.foldedPath(body, 1));
  ball.filter((_, i) => i % 2 === 0).forEach(([x, y]) => assert.ok(Math.abs(Math.hypot(x, y) - 15) < 0.02));
  const [x, y] = points(shape.foldedPath(body, 0, 2, 90, 5, 7))[0];
  assert.deepEqual([x, y], [25, -5]);
});

test('the shaded edge stays below Blym through the whole spin', () => {
  const { blymSpin, blymShade } = load('components/ui/BlymLoader.jsx', loaderMocks().mocks);
  let turned = 0;
  for (let ms = 0; ms < 1700; ms += 5) {
    const { turn, fold } = blymSpin(ms);
    const shade = blymShade(turn);
    const tilt = Math.abs(((turn + 180) % 360 + 360) % 360 - 180);
    assert.ok(shade.x >= 0 && shade.y >= 0 && fold >= 0 && fold <= 1);
    if (tilt < 20) continue;
    turned += 1;
    assert.deepEqual([shade.x, shade.y], [0.9, 3], `${ms} ms: the edge must not follow the turn`);
  }
  assert.ok(turned > 50);
  assert.deepEqual(blymShade(360), { x: 0, y: 0, edgeScale: 1 });
  const [first, last] = [blymSpin(0), blymSpin(1700)];
  assert.deepEqual([first.fold, first.scale, first.eyes, first.turn % 360], [last.fold, last.scale, last.eyes, last.turn % 360]);
});

test('Blym smiles only when the wait is over', async t => {
  const { runs, mocks } = loaderMocks();
  const BlymLoader = load('components/ui/BlymLoader.jsx', mocks).default;
  let tree;
  await act(async () => { tree = create(React.createElement(BlymLoader)); });
  t.after(() => act(async () => tree.unmount()));
  const eyes = () => tree.root.findAllByType('AnimatedPath').at(-1).props.animatedProps().d;
  assert.deepEqual(runs, ['loop']);
  assert.equal(eyes(), shape.blymEyes.open);
  await act(async () => tree.update(React.createElement(BlymLoader, { done: true })));
  assert.equal(eyes(), shape.blymEyes.joy);
  assert.equal(runs.filter(run => run === 'loop').length, 1);
});

test('both loaders stand still with reduced motion, and the dots take the given color', async t => {
  for (const [file, props] of [['BlymLoader', {}], ['MorphingLoader', { size: 24, color: '#123456' }]]) {
    const { runs, mocks } = loaderMocks({ reduced: true });
    const Loader = load(`components/ui/${file}.jsx`, mocks).default;
    let tree;
    await act(async () => { tree = create(React.createElement(Loader, props)); });
    t.after(() => act(async () => tree.unmount()));
    assert.ok(!runs.includes('loop'), file);
    if (!props.color) continue;
    const dots = tree.root.findAllByType('AnimatedPath');
    assert.deepEqual(dots.map(dot => dot.props.fill), ['#123456', '#123456', '#123456']);
    assert.deepEqual(dots.map(dot => dot.props.animatedProps().opacity), [0.55, 0.55, 0.55]);
  }
});

test('a loading row keeps its content in place under the loader and takes no presses', async t => {
  const Row = load('components/ui/SettingsKit/SettingsRow.jsx', {
    'react-native': { View: 'View', Text: 'Text', TouchableOpacity: 'Touchable', Platform: { OS: 'android' }, StyleSheet: { create: value => value } },
    'phosphor-react-native': { CaretRight: 'Caret' }, '../../../utils/haptics': { triggerHaptic() {} },
    '../MorphingLoader': 'Loader', '../SelectionButton': { __esModule: true, default: 'Selection', isSelectionRole: () => false },
  }).default;
  const presses = [];
  const render = props => React.createElement(Row, {
    label: 'Row', themeColors: { textColor2: '#222222', dangerColor: '#dd0000' }, rightContent: React.createElement('Switch'),
    disabled: true, onPress: () => presses.push('press'), ...props,
  });
  let tree;
  await act(async () => { tree = create(render({ loading: true })); });
  t.after(() => act(async () => tree.unmount()));
  const row = () => tree.root.findByType('Touchable');
  const style = node => Object.assign({}, ...[].concat(node.props.style).filter(Boolean));
  assert.deepEqual(row().props.accessibilityState, { disabled: true, busy: true });
  assert.equal(style(row()).opacity, undefined, 'the row that is working is not dimmed');
  assert.equal(style(tree.root.findByType('Switch').parent).opacity, 0);
  assert.equal(tree.root.findByType('Loader').props.color, '#222222');
  await act(async () => row().props.onPress());
  assert.deepEqual(presses, []);

  await act(async () => tree.update(render({ loading: true, danger: true })));
  assert.equal(tree.root.findByType('Loader').props.color, '#dd0000');
  await act(async () => tree.update(render({ disabled: false })));
  assert.equal(tree.root.findAllByType('Loader').length, 0);
  await act(async () => row().props.onPress());
  assert.deepEqual(presses, ['press']);
});

test('a file shows its loader only once the download takes time, and a second tap does not start another', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const useAttachmentOpening = load('hooks/useAttachmentOpening.js').default;
  let hook, tree;
  const Probe = () => { hook = useAttachmentOpening(); return null; };
  await act(async () => { tree = create(React.createElement(Probe)); });
  const started = [], release = {};
  const open = id => hook.trackOpening(id, () => { started.push(id); return new Promise((done, fail) => { release[id] = { done, fail }; }); });

  let first, failed;
  await act(async () => { first = open('a'); open('a'); });
  assert.deepEqual(started, ['a']);
  assert.deepEqual(hook.openingIds, [], 'a cached file opens before the loader appears');
  await act(async () => t.mock.timers.tick(200));
  assert.deepEqual(hook.openingIds, ['a']);

  await act(async () => { failed = assert.rejects(open('b'), /offline/); });
  await act(async () => t.mock.timers.tick(200));
  assert.deepEqual(hook.openingIds, ['a', 'b'], 'another file can be opened meanwhile');
  await act(async () => { release.b.fail(new Error('offline')); await failed; });
  assert.deepEqual(hook.openingIds, ['a']);
  await act(async () => { release.a.done(); await first; });
  assert.deepEqual(hook.openingIds, []);

  await act(async () => { first = open('a'); });
  await act(async () => { release.a.done(); await first; t.mock.timers.tick(1000); });
  assert.deepEqual(hook.openingIds, []);
  await act(async () => { open('c'); });
  await act(async () => tree.unmount());
  t.mock.timers.tick(1000);
});

// Shared values as plain records, so a test can read which animation each one was given.
function motionMocks({ reduced = false } = {}) {
  const values = [];
  const timing = (to, config = {}, done) => ({ to, ...config, done });
  return { values, mocks: {
    'react-native': { View: 'View', StyleSheet: { absoluteFill: {}, create: value => value } },
    'react-native-svg': { __esModule: true, default: 'Svg', G: 'G', Path: 'Path', Circle: 'Circle' },
    'react-native-reanimated': {
      __esModule: true, default: { View: 'AnimatedView' }, createAnimatedComponent: () => 'AnimatedCircle',
      Easing: { sin: 'sin', inOut: curve => curve, bezier: (...points) => points },
      useSharedValue: initial => {
        const ref = React.useRef(null);
        if (!ref.current) { ref.current = { value: initial }; values.push(ref.current); }
        return ref.current;
      },
      useAnimatedProps: read => read, useAnimatedStyle: read => read, cancelAnimation: value => { value.stopped = true; },
      withTiming: timing, withRepeat: (animation, times, reverse) => ({ ...animation, times, reverse }),
    },
    '../../hooks/useReducedMotionPreference': () => reduced,
    '../../../hooks/useReducedMotionPreference': () => reduced,
    '../../config/motion': load('config/motion.js'),
    '../../../config/motion': load('config/motion.js'),
    './blymShape': shape,
  } };
}

async function mountMotion(t, file, props, options) {
  const { values, mocks } = motionMocks(options);
  const Component = load(file, mocks).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Component, props)); });
  t.after(() => act(async () => tree.unmount()));
  return { tree, values, update: next => act(async () => tree.update(React.createElement(Component, { ...props, ...next }))) };
}

test('sleeping Blym breathes a limited number of times and stops when his day is hidden', async t => {
  const { tree, values: [offset], update } = await mountMotion(t, 'components/ui/BlymPose.jsx', { mood: 'sleeping' });
  const paths = tree.root.findAllByType('Path').map(node => node.props.d);
  assert.deepEqual(paths.slice(0, 3), [shape.blymEdge, shape.blymBody, shape.blymEyes.sleeping]);
  assert.ok(Number.isFinite(offset.value.times) && offset.value.times > 0 && offset.value.times % 2 === 0, 'ends on the drawn pose');
  await update({ active: false });
  assert.deepEqual([offset.value, offset.stopped], [0, true]);
});

test('glad Blym cheers once, and both moods stand in the drawn pose with reduced motion', async t => {
  const { values: [offset] } = await mountMotion(t, 'components/ui/BlymPose.jsx', { mood: 'joy' });
  assert.deepEqual([offset.value.to, offset.value.times], [0, undefined]);
  for (const mood of ['joy', 'sleeping']) {
    const still = await mountMotion(t, 'components/ui/BlymPose.jsx', { mood }, { reduced: true });
    assert.equal(still.values[0].value, 0);
    const [body, marks] = still.tree.root.findAllByType('AnimatedView').map(node => node.props.style[1]());
    assert.equal(body.transform[0].scale, 1);
    assert.equal(marks.opacity, 1);
  }
});

test('the focus ring sweeps open for a new stage, then only follows the clock', async t => {
  const file = 'pages/Tasks/components/FocusRing.jsx';
  const { tree, values: [from, to], update } = await mountMotion(t, file, { stage: null, share: 0 });
  const arc = () => tree.root.findByType('AnimatedCircle').props.animatedProps();
  assert.equal(arc().opacity, 0, 'an idle ring has no dot at the top');
  await update({ stage: 'a-false', share: 1 });
  assert.deepEqual([from.value, to.value.to], [0, 1]);
  to.value = 1;
  assert.deepEqual(arc(), { strokeDashoffset: 0, opacity: 1 });
  await update({ stage: 'a-false', share: 0.25 });
  assert.deepEqual([from.value, to.value], [0.75, 1]);
  await update({ stage: 'a-true', share: 1 });
  assert.deepEqual([from.value, to.value.to], [0, 1]);
  await update({ stage: null, share: 0 });
  assert.equal(from.value.to, 1, 'a stopped timer empties the ring');
});

test('the focus ring opens in place for a running timer and never sweeps with reduced motion', async t => {
  const file = 'pages/Tasks/components/FocusRing.jsx';
  const opened = await mountMotion(t, file, { stage: 'a-false', share: 0.5 });
  assert.deepEqual(opened.values.map(({ value }) => value), [0.5, 1]);
  const still = await mountMotion(t, file, { stage: null, share: 0 }, { reduced: true });
  await still.update({ stage: 'a-false', share: 1 });
  assert.deepEqual(still.values.map(({ value }) => value), [0, 1]);
  await still.update({ stage: null, share: 0 });
  assert.deepEqual(still.values.map(({ value }) => value), [1, 1]);
});
