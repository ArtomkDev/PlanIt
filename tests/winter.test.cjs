const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');
const { isWinterSeason } = require('../src/config/winter.js');

global.IS_REACT_ACT_ENVIRONMENT = true;

// Use the app transform here: worklets capture their dependencies when the module loads.
function load(file, mocks = {}) {
  const filename = path.resolve(__dirname, '..', file);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = key => key in mocks ? mocks[key] : original(key);
  mod._compile(babel.transformFileSync(filename, {
    caller: { name: 'metro', bundler: 'metro', platform: 'android', isDev: true },
  }).code, filename);
  return mod.exports;
}

const snowfall = load('src/components/snow/snowfall.js');
const { flakeCount, createSnowfall, resizeSnowfall, advanceSnowfall, refreshEdge } = snowfall;

test('winter uses local calendar boundaries, including leap day, and honors the release switch', () => {
  const summer = new Date(2028, 6, 1);
  const winter = new Date(2027, 11, 1);
  assert.equal(isWinterSeason(new Date(2027, 10, 30, 23, 59), 'auto'), false);
  assert.equal(isWinterSeason(winter, 'auto'), true);
  assert.equal(isWinterSeason(new Date(2028, 0, 1), 'auto'), true);
  assert.equal(isWinterSeason(new Date(2028, 1, 29, 23, 59), 'auto'), true);
  assert.equal(isWinterSeason(new Date(2028, 2, 1), 'auto'), false);
  assert.equal(isWinterSeason(summer, 'on'), true);
  assert.equal(isWinterSeason(winter, 'off'), false);
  assert.equal(isWinterSeason(winter, 'unknown'), false);
});

test('season changes at midnight and on returning to the app, with no timer while hidden', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: +new Date(2027, 10, 30, 23, 59, 59) });
  let onChange;
  const AppState = {
    currentState: 'active',
    addEventListener(_, handler) {
      onChange = handler;
      return { remove() { onChange = null; } };
    },
  };
  const useWinterSeason = load('src/hooks/useWinterSeason.js', {
    'react-native': { AppState }, '../config/winter': { winterMode: 'auto', isWinterSeason: date => isWinterSeason(date, 'auto') },
  }).default;
  let tree, available;
  function Probe() { available = useWinterSeason(); return null; }
  await act(async () => { tree = create(React.createElement(Probe)); });
  assert.equal(available, false);
  await act(async () => t.mock.timers.tick(1000));
  assert.equal(available, true);
  AppState.currentState = 'background';
  onChange();
  await act(async () => t.mock.timers.tick(94 * 86400000));
  assert.equal(available, true);
  AppState.currentState = 'active';
  await act(async () => onChange());
  assert.equal(available, false);
  await act(async () => tree.unmount());
  assert.equal(onChange, null);
});

test('preset follows device capacity independently of the available screen area', t => {
  const Platform = { OS: 'android' };
  const light = (totalMemory) => load('src/utils/devicePerformance.js', {
    'react-native': { Platform }, 'expo-device': { totalMemory },
  }).prefersLightweightSnow();
  const gb = 1024 ** 3;
  assert.equal(light(4 * gb), true);
  assert.equal(light(8 * gb), false);
  Platform.OS = 'ios';
  assert.equal(light(3 * gb), true);
  assert.equal(light(6 * gb), false);
  Platform.OS = 'web';
  t.mock.getter(global, 'navigator', () => ({ hardwareConcurrency: 2 }));
  assert.equal(light(null), true);
  t.mock.getter(global, 'navigator', () => ({ hardwareConcurrency: 8, deviceMemory: 2 }));
  assert.equal(light(null), true);
  t.mock.getter(global, 'navigator', () => ({ hardwareConcurrency: 8 }));
  assert.equal(light(null), false);
  const count = flakeCount(390, 840);
  assert.equal(count, flakeCount(840, 390));
  assert.ok(count < flakeCount(1400, 900));
  assert.ok(count <= 14);
  assert.ok(flakeCount(4000, 2200) <= 24);
});

test('tab and layout changes keep the same animation until slow frames retire physics or snow is disabled', async () => {
  const prefs = { snowEnabled: true };
  let frame, listening = false, measurements = 0;
  const SnowScene = load('src/components/snow/SnowScene.jsx', {
    'react-native': {
      Platform: { OS: 'android' }, AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
      StyleSheet: { create: styles => styles }, View: 'View',
    },
    'expo-image': { Image: 'Image' },
    'expo-asset': {},
    '../../../assets/snow/near.png': 1, '../../../assets/snow/far.png': 2,
    '../../../assets/snow/near-light.png': 3, '../../../assets/snow/far-light.png': 4,
    'react-native-svg': { __esModule: true, default: 'Svg', Path: 'Path' },
    'react-native-reanimated': {
      View: 'Layer', Easing: { linear: v => v }, withTiming: v => v, withRepeat: v => v, cancelAnimation() {},
      useSharedValue: value => React.useRef({ value }).current, useAnimatedRef: React.useRef,
      createAnimatedComponent: component => component, useAnimatedProps: fn => fn(), useAnimatedStyle: fn => fn(),
      measure: () => { measurements++; return null; }, runOnJS: fn => fn,
      useFrameCallback: fn => React.useEffect(() => { frame = fn; return () => { frame = null; }; }, [fn]),
    },
    '../../context/ScheduleProvider': { useScheduleLayout: () => prefs },
    '@react-navigation/native': { useRoute: () => ({ name: 'ScheduleTab' }) },
    '../../hooks/useWinterSeason': () => true,
    '../../hooks/useAppTheme': () => ({ colorScheme: 'dark' }),
    '../../utils/devicePerformance': { prefersLightweightSnow: () => false },
    './snowfall': snowfall,
    './useSnowTilt': () => {
      React.useEffect(() => { listening = true; return () => { listening = false; }; }, []);
      return { value: 0 };
    },
  }).default;
  let tree;
  const screen = (tab = 'ScheduleTab') => React.createElement(SnowScene, { tab }, React.createElement(tab));
  await act(async () => { tree = create(screen()); });
  const overlay = tree.root.findByProps({ testID: 'snowfall' });
  assert.equal(overlay.props.pointerEvents, 'none');
  await act(async () => overlay.props.onLayout({ nativeEvent: { layout: { width: 390, height: 840 } } }));
  let timestamp = 0;
  const tick = ms => {
    timestamp += ms;
    frame({ timestamp, timeSinceFirstFrame: timestamp, timeSincePreviousFrame: ms });
  };
  const initialFrame = frame;
  const firstLayer = tree.root.findAllByType('Layer')[0];
  for (const tab of ['TasksTab', 'AssistantTab', 'ScheduleTab']) {
    await act(async () => tree.update(screen(tab)));
    assert.equal(tree.root.findByProps({ testID: 'snowfall' }), overlay);
    assert.equal(tree.root.findAllByType('Layer')[0], firstLayer);
    assert.equal(frame, initialFrame);
    tick(34);
  }
  await act(async () => overlay.props.onLayout({ nativeEvent: { layout: { width: 390, height: 500 } } }));
  assert.equal(tree.root.findAllByType('Layer')[0], firstLayer);
  tick(34);
  await act(async () => overlay.props.onLayout({ nativeEvent: { layout: { width: 390, height: 840 } } }));
  await act(async () => {
    for (let i = 0; i < 45; i++) tick(50);
    for (let i = 0; i < 100; i++) tick(16);
  });
  assert.equal(listening, true);
  assert.equal(tree.root.findAllByType('Svg').length, 0, 'no full-screen SVG repaints');
  assert.ok(measurements > 0 && measurements <= 13, 'tab changes refresh geometry without per-frame measurements');
  assert.equal(tree.root.findAllByType('Layer').length, 2 + flakeCount(390, 840));
  assert.equal(new Set(tree.root.findAllByType('Image').map(tile => tile.props.source)).size, 2);
  await act(async () => { for (let i = 0; i < 48; i++) tick(50); });
  assert.equal(frame, null);
  assert.equal(listening, false);
  assert.equal(tree.root.findAllByType('Layer').length, 2);
  assert.equal(tree.root.findAllByType('Layer')[0], firstLayer, 'retiring physics keeps the falling snow in flight');
  prefs.snowEnabled = false;
  await act(async () => tree.update(screen()));
  assert.equal(tree.root.findAllByProps({ testID: 'snowfall' }).length, 0);
  assert.equal(tree.root.findAllByType('ScheduleTab').length, 1);
  await act(async () => tree.unmount());
});

test('resizing the snowfall preserves drift, speed and the relative location of existing flakes', () => {
  const field = createSnowfall(390, 840);
  advanceSnowfall(field, 33, 1, []);
  const { wind, drift, time } = field;
  const { x, y, speed } = field.flakes[0];
  resizeSnowfall(field, 780, 420);
  assert.deepEqual([field.wind, field.drift, field.time], [wind, drift, time]);
  assert.deepEqual([field.flakes[0].x, field.flakes[0].y, field.flakes[0].speed], [x * 2, y / 2, speed]);
  resizeSnowfall(field, 1366, 900);
  assert.equal(field.flakes.length, flakeCount(1366, 900));
  resizeSnowfall(field, 320, 640);
  assert.equal(field.flakes.length, flakeCount(320, 640));
});

test('wind builds gradually, reverses with tilt and limits a long frame after a pause', () => {
  const field = createSnowfall(390, 840);
  const first = field.flakes[0];
  advanceSnowfall(field, 33, 1, []);
  assert.ok(field.wind > 0 && field.wind < 1);
  for (let i = 0; i < 35; i++) advanceSnowfall(field, 33, 1, []);
  assert.ok(first.vx > 0);
  for (let i = 0; i < 60; i++) advanceSnowfall(field, 33, -1, []);
  assert.ok(first.vx < 0);
  const time = field.time;
  advanceSnowfall(field, 12000, 0, []);
  assert.ok(field.time - time < 0.07);
  assert.ok(Number.isFinite(field.drift) && field.drift < 0);
  assert.ok(field.flakes.every(({ x, y }) => x >= -3 && y >= -3 && x <= 393 && y <= 843));
});

test('only distinct flakes settle, follow their card and melt without growing or merging', t => {
  t.mock.method(Math, 'random', () => 0.1);
  const flake = { x: 50, y: 99, speed: 50, phase: 0, vx: 0 };
  const field = { width: 200, height: 300, flakes: [flake], wind: 0, drift: 0, time: 0 };
  const edge = { x: 10, width: 80, y: 100, grains: [], path: { value: '' } };
  const drop = (x, visible = true) => {
    flake.x = x;
    flake.y = edge.y - 1;
    advanceSnowfall(field, 33, 0, [edge], () => visible);
  };
  drop(50, false);
  assert.equal(edge.grains.length, 0, 'a card that scrolled away cannot catch a flake');
  drop(50);
  assert.equal(flake.y, -3);
  const first = edge.path.value;
  assert.match(first, /^M40 [0-9.]+h0\.1$/);
  for (let i = 0; i < 15; i++) drop(51);
  assert.ok(flake.y > edge.y, 'a flake that cannot settle keeps falling');
  assert.equal(edge.grains.length, 1);
  assert.equal(edge.path.value, first);
  edge.y = 165;
  refreshEdge(edge, 80, 2, 0);
  assert.equal(edge.path.value, first, 'positions are local to the card');
  for (let x = 15; x < 90; x += 6) drop(x);
  assert.equal(edge.grains.length, 5);
  assert.equal(edge.path.value.split('M').length - 1, 5);
  assert.doesNotMatch(edge.path.value, /[qz]|NaN|Infinity/i);
  refreshEdge(edge, 80, 35, 0);
  assert.equal(edge.grains.length, 0);
  assert.equal(edge.path.value, '');
});

test('a resized edge never leaves deposits past the new corners', () => {
  const edge = { path: { value: '' } };
  for (const width of [380, 124, 32, 1024]) {
    refreshEdge(edge, width, 0, 0);
    assert.ok(edge.grains.length <= Math.min(20, Math.floor(width / 53)));
    for (const grain of edge.grains) {
      assert.ok(grain.x >= 1 && grain.x <= width - 1);
      assert.ok(grain.y >= 1 && grain.y <= 2);
      assert.ok(edge.grains.every(other => grain === other || Math.abs(grain.x - other.x) >= 4));
    }
  }
});
