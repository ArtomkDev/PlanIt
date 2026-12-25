const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;
const filename = path.resolve(__dirname, '../src/pages/Tasks/components/SwipeToComplete.jsx');

async function mount(t, props = {}) {
  const pan = { limits: {} };
  const settling = [];
  const haptics = [];
  let toggles = 0;
  const chain = new Proxy({}, { get: (_, name) => value => {
    if (name.startsWith('on')) pan[name] = value;
    else pan.limits[name] = value;
    return chain;
  } });
  const mocks = {
    'react-native': { View: 'View', StyleSheet: { create: value => value } },
    'react-native-gesture-handler': { Gesture: { Pan: () => chain }, GestureDetector: ({ children }) => children },
    'react-native-reanimated': {
      __esModule: true, default: { View: 'Moving' }, createAnimatedComponent: component => component,
      Easing: { bezier: () => null }, runOnJS: fn => fn,
      useSharedValue: initial => React.useState(() => ({ value: initial }))[0],
      useAnimatedStyle: read => read, useAnimatedProps: read => read,
      withTiming: (value, options, done) => { settling.push(done); return value; },
    },
    'react-native-svg': { __esModule: true, default: 'Svg', Path: 'Path' },
    '../../../hooks/useReducedMotionPreference': () => false,
    '../../../utils/haptics': { triggerHaptic: name => haptics.push(name) },
  };
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (name in mocks) return mocks[name];
    if (name === '../../../config/motion') {
      return { CURVES: { standard: [] }, DURATION: { slow: 240 }, motionDuration: value => value };
    }
    return original(name);
  };
  mod._compile(babel.transformFileSync(filename).code, filename);

  const swiping = { current: false };
  const element = extra => React.createElement(mod.exports.default, {
    completed: false, swiping, gap: 8, themeColors: { accentSoft: '#eee', accentTextColor: '#06c' },
    onToggle: () => { toggles += 1; }, ...props, ...extra,
  }, React.createElement('Card'));
  let tree;
  await act(async () => { tree = create(element()); });
  t.after(async () => act(async () => tree.unmount()));
  const drag = async (distance, success = true) => {
    await act(async () => pan.onStart());
    await act(async () => pan.onUpdate({ translationX: distance }));
    const drawn = tree.root.findAllByType('Path').map(node => node.props.animatedProps())[0];
    await act(async () => pan.onEnd({}, success));
    return drawn;
  };
  return {
    tree, pan, swiping, haptics, drag, toggles: () => toggles,
    render: extra => act(async () => tree.update(element(extra))),
    settle: () => act(async () => settling.at(-1)(true)),
    marks: () => tree.root.findAllByType('Path').length,
  };
}

test('only a drag to the right starts the swipe, so the list keeps scrolling', async t => {
  const { pan, marks } = await mount(t);
  assert.ok(pan.limits.activeOffsetX > 0);
  assert.ok(pan.limits.failOffsetX < 0);
  assert.deepEqual(pan.limits.failOffsetY, [-pan.limits.activeOffsetX, pan.limits.activeOffsetX]);
  assert.equal(marks(), 0, 'a resting card mounts no drawing');
});

test('a short drag draws part of the check and changes nothing', async t => {
  const swipe = await mount(t);
  const drawn = await swipe.drag(46);
  assert.ok(drawn.strokeDashoffset > 0);
  assert.equal(swipe.toggles(), 0);
  assert.deepEqual(swipe.haptics, []);
  assert.equal(swipe.swiping.current, true, 'the card stays deaf to presses until it is back');
  await swipe.settle();
  assert.equal(swipe.swiping.current, false);
  assert.equal(swipe.marks(), 0);
});

test('a drag that finishes the check toggles the task once, with one tick on the way', async t => {
  const swipe = await mount(t);
  const drawn = await swipe.drag(140);
  assert.equal(drawn.strokeDashoffset, 0);
  assert.equal(swipe.toggles(), 1);
  assert.deepEqual(swipe.haptics, ['selection']);
  await swipe.render({ completed: true });
  assert.equal(swipe.marks(), 1, 'the check stays drawn while the card returns');
});

test('a completed task gives its check back, and an interrupted drag is not a decision', async t => {
  const swipe = await mount(t, { completed: true });
  assert.equal((await swipe.drag(140)).opacity, 0, 'the check is taken away');
  assert.equal(swipe.toggles(), 1);
  await swipe.settle();
  await swipe.drag(140, false);
  assert.equal(swipe.toggles(), 1);
});
