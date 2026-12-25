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
const load = (relative, mocks) => {
  const filename = path.join(root, relative);
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = loaded.require.bind(loaded);
  loaded.require = name => name in mocks ? mocks[name] : originalRequire(name);
  loaded._compile(babel.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, presets: ['babel-preset-expo'],
  }).code, filename);
  return loaded.exports;
};

const portrait = { frame: { x: 0, y: 0, width: 411, height: 914 }, insets: { top: 40, bottom: 24, left: 0, right: 0 } };
const landscape = { frame: { x: 0, y: 0, width: 914, height: 411 }, insets: { top: 24, bottom: 24, left: 40, right: 0 } };

const mountWindow = async (t, platform) => {
  const SafeAreaFrameContext = React.createContext(null);
  const SafeAreaInsetsContext = React.createContext(null);
  const DeferredWindow = load('src/components/DeferredWindow.jsx', {
    'react-native': { Platform: { OS: platform }, StyleSheet: { create: value => value }, View: 'View' },
    'react-native-safe-area-context': { SafeAreaFrameContext, SafeAreaInsetsContext },
  }).default;
  const renders = [];
  const Page = React.memo(({ name }) => {
    renders.push([name, React.useContext(SafeAreaFrameContext).width, React.useContext(SafeAreaInsetsContext).left]);
    return React.createElement('Page', { name });
  });
  const pages = { open: React.createElement(Page, { name: 'open' }), hidden: React.createElement(Page, { name: 'hidden' }) };
  const App = ({ size, shown = 'open' }) => React.createElement(SafeAreaFrameContext.Provider, { value: size.frame },
    React.createElement(SafeAreaInsetsContext.Provider, { value: size.insets },
      ['open', 'hidden'].map(name => React.createElement(DeferredWindow, { key: name, hidden: name !== shown }, pages[name]))));
  let tree;
  await act(async () => { tree = create(React.createElement(App, { size: portrait })); });
  t.after(async () => act(async () => tree.unmount()));
  const box = name => tree.root.findAllByType('View')
    .find(node => !node.props.onLayout && node.findAllByType('Page').some(page => page.props.name === name));
  return {
    tree, renders,
    size: name => {
      const { width, height } = Object.assign({}, ...box(name).props.style.filter(Boolean));
      return [width, height];
    },
    layout: ({ frame: { width, height } }) => act(async () => tree.root.findAll(node => node.props.onLayout)
      .forEach(node => node.props.onLayout({ nativeEvent: { layout: { width, height } } }))),
    show: (size, shown) => act(async () => tree.update(React.createElement(App, { size, shown }))),
  };
};

test('the open screen turns first and hidden ones follow in a later render', async t => {
  const view = await mountWindow(t, 'android');
  view.renders.length = 0;
  await view.show(landscape);
  assert.deepEqual(view.renders, [['open', 914, 40], ['hidden', 914, 40]]);
  assert.equal(view.renders.filter(([, width]) => width === 411).length, 0, 'no screen renders twice for one turn');
});

test('Android keeps a hidden screen at its last size while the window is laid out again', async t => {
  const view = await mountWindow(t, 'android');
  assert.deepEqual(view.size('hidden'), ['100%', '100%'], 'a screen that was never measured fills its place');
  await view.layout(portrait);
  assert.deepEqual(view.size('hidden'), [411, 914]);
  assert.deepEqual(view.size('open'), ['100%', '100%'], 'the open screen follows the window natively');
  await view.show(landscape);
  assert.deepEqual(view.size('hidden'), [411, 914]);
  await view.layout(landscape);
  assert.deepEqual(view.size('hidden'), [914, 411]);
  await view.show(landscape, 'hidden');
  assert.deepEqual(view.size('hidden'), ['100%', '100%']);
  assert.deepEqual(view.size('open'), [914, 411]);
});

test('other platforms get no extra views around their screens', async t => {
  for (const platform of ['ios', 'web']) {
    const view = await mountWindow(t, platform);
    assert.equal(view.tree.root.findAllByType('View').length, 0);
  }
});

test('Android takes the window size from the event that carries the insets', () => {
  const useSize = platform => load('src/hooks/useWindowClass.js', {
    'react-native': {
      Platform: { OS: platform }, Dimensions: { get: () => ({ width: 411, height: 914 }) },
      useWindowDimensions: () => ({ width: 411, height: 914 }),
    },
    'react-native-safe-area-context': { useSafeAreaFrame: () => landscape.frame },
  }).default();
  assert.deepEqual([useSize('android').width, useSize('android').height, useSize('android').isShort], [914, 411, true]);
  for (const platform of ['ios', 'web']) assert.deepEqual([useSize(platform).width, useSize(platform).height], [411, 914]);
});

test('rows slide to a new place but take a new width at once', () => {
  const { keepStillOnResize } = load('src/utils/layoutTransition.js', {
    'react-native': { Platform: { OS: 'android' } },
    'react-native-reanimated': { withTiming: (value, config) => ({ value, ...config }) },
  });
  const slide = { initialValues: { originY: 0 }, animations: { originY: 'slide' } };
  const animate = keepStillOnResize({ build: () => () => slide }).build();
  const values = { currentOriginX: 0, currentOriginY: 0, currentWidth: 379, currentHeight: 80, targetOriginX: 0, targetOriginY: 90, targetWidth: 379, targetHeight: 120 };
  assert.equal(animate(values), slide);
  const turned = animate({ ...values, targetWidth: 800 });
  assert.deepEqual(turned.initialValues, { originX: 0, originY: 90, width: 800, height: 120 });
  for (const [key, value] of Object.entries(turned.initialValues)) assert.deepEqual(turned.animations[key], { value, duration: 0 });

  const web = { build: () => 'css' };
  const unchanged = load('src/utils/layoutTransition.js', {
    'react-native': { Platform: { OS: 'web' } }, 'react-native-reanimated': {},
  }).keepStillOnResize(web);
  assert.equal(unchanged, web);
  assert.equal(unchanged.build(), 'css');
});
