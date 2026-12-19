const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');

function loadModule(relative, mocks) {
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

// Animations wait to be finished by the test.
const animations = [];
class AnimatedValue {
  constructor(value) { this.value = value; }
  setValue(value) { this.value = value; }
  interpolate(config) { return { from: this, ...config }; }
}
const native = {
  Modal: 'Modal', Pressable: 'Pressable', View: 'View', useWindowDimensions: () => ({ width: 1440, height: 900 }),
  Platform: { OS: 'web', select: values => values.web ?? values.default },
  StyleSheet: { create: value => value, absoluteFill: {}, hairlineWidth: 1 },
  Easing: { bezier: (...points) => points },
  Animated: {
    View: 'AnimatedView',
    Value: AnimatedValue,
    timing: (value, config) => ({
      start: callback => animations.push({ config, finish: () => { value.setValue(config.toValue); callback({ finished: true }); } }),
      stop() {},
    }),
  },
};
const React = require('react');
const motion = require('../src/config/motion.js');
const { default: Popover, getPopoverFrame, getPopoverMotion } = loadModule('src/components/ui/Popover.jsx', {
  react: React,
  'react-native': native,
  'react-native-safe-area-context': { SafeAreaInsetsContext: React.createContext(null) },
  '../../context/BottomSheetPresentationContext': { usePresentationInsets: () => undefined },
  '../../config/motion': motion,
  '../../config/uiTokens': require('../src/config/uiTokens.js'),
  '../../hooks/usePresence': loadModule('src/hooks/usePresence.js', { react: React, 'react-native': native, '../config/motion': motion }),
  '../../hooks/useReducedMotionPreference': { __esModule: true, default: () => false },
});
const windowSize = { width: 1440, height: 900 };
const size = { width: 380, height: 560 };

test('iPhone popovers keep glass at full opacity, respect safe areas and support VoiceOver escape', async t => {
  const { act, create } = require('react-test-renderer');
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const ios = { ...native, Platform: { OS: 'ios', select: values => values.ios ?? values.default },
    useWindowDimensions: () => ({ width: 390, height: 844 }) };
  const { default: IOSPopover } = loadModule('src/components/ui/Popover.jsx', {
    react: React, 'react-native': ios,
    'react-native-safe-area-context': { SafeAreaInsetsContext: React.createContext({ top: 0, bottom: 34, left: 0, right: 0 }) },
    '../../context/BottomSheetPresentationContext': { usePresentationInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) },
    '../../config/motion': motion, '../../config/uiTokens': require('../src/config/uiTokens.js'),
    '../../hooks/usePresence': { __esModule: true, default: () => ({ mounted: true, progress: new AnimatedValue(0) }) },
    '../../hooks/useReducedMotionPreference': { __esModule: true, default: () => false },
    './AppGlass': { __esModule: true, default: 'AppGlass' },
  });
  let closed = false, tree;
  await act(async () => {
    tree = create(React.createElement(IOSPopover, {
      visible: true, anchor: { x: 140, y: 5, width: 42, height: 42 }, width: 390, height: 844,
      onClose() { closed = true; }, themeColors: {},
    }));
  });
  t.after(async () => act(async () => tree.unmount()));
  const surface = tree.root.findByProps({ testID: 'popover' });
  const style = Object.assign({}, ...surface.props.style);
  assert.equal(style.opacity, 1);
  assert.equal(style.top, 71);
  assert.equal(style.top + style.height, 798);
  assert.equal(surface.props.accessibilityViewIsModal, true);
  assert.notEqual(tree.root.findByType('AppGlass').props.allowNativeGlass, false);
  surface.props.onAccessibilityEscape();
  assert.equal(closed, true);
});

test('a popover from a low sidebar item opens upward and ends level with the item', () => {
  const bell = { x: 12, y: 780, width: 232, height: 44 };
  assert.deepEqual(getPopoverFrame(bell, size, windowSize), { left: 252, top: 264, width: 380, height: 560 });
});

test('a popover from a high item opens downward and shrinks to the space below it', () => {
  const chip = { x: 12, width: 48, height: 48 };
  assert.deepEqual(getPopoverFrame({ ...chip, y: 300 }, size, windowSize), { left: 68, top: 300, width: 380, height: 560 });
  assert.deepEqual(getPopoverFrame({ ...chip, y: 420 }, size, windowSize), { left: 68, top: 420, width: 380, height: 468 });
});

test('a settings row opens its popover before the row, then after it, then below it', () => {
  const picker = { width: 340, height: 460 };
  const row = { x: 380, y: 160, width: 460, height: 56 };
  assert.deepEqual(getPopoverFrame(row, picker, windowSize, 'start'), { left: 32, top: 160, width: 340, height: 460 });
  assert.equal(getPopoverFrame({ ...row, x: 300 }, picker, windowSize, 'start').left, 300 + 460 + 8, 'no room before it');
  const wideRow = { x: 300, y: 160, width: 900, height: 56 };
  assert.deepEqual(getPopoverFrame(wideRow, picker, windowSize, 'start'), { left: 300, top: 224, width: 340, height: 460 });
});

test('a popover never leaves the window horizontally', () => {
  const anchor = { x: 1300, y: 100, width: 100, height: 40 };
  assert.equal(getPopoverFrame(anchor, size, windowSize).left, 1440 - 380 - 12);
  assert.equal(getPopoverFrame({ ...anchor, x: -50 }, { width: 1500, height: 100 }, windowSize).left, 12);
});

test('a popover grows from the side that faces its anchor', () => {
  const motion = (anchor, placement, popover = size) => getPopoverMotion(anchor, getPopoverFrame(anchor, popover, windowSize, placement));
  assert.deepEqual(motion({ x: 12, y: 780, width: 232, height: 44 }), { transformOrigin: 'left bottom', translateX: -4, translateY: 0 });
  assert.deepEqual(motion({ x: 12, y: 300, width: 48, height: 48 }), { transformOrigin: 'left top', translateX: -4, translateY: 0 });
  assert.deepEqual(
    motion({ x: 380, y: 160, width: 460, height: 56 }, 'start', { width: 340, height: 460 }),
    { transformOrigin: 'right top', translateX: 4, translateY: 0 },
  );
  assert.deepEqual(motion({ x: 360, y: 20, width: 250, height: 40 }, 'below'), { transformOrigin: 'left top', translateX: 0, translateY: -4 });
  assert.deepEqual(motion({ x: 360, y: 840, width: 250, height: 40 }, 'below'), { transformOrigin: 'left bottom', translateX: 0, translateY: 4 });
  assert.deepEqual(
    motion({ x: 1380, y: 20, width: 48, height: 40 }, 'below'),
    { transformOrigin: 'right top', translateX: 0, translateY: -4 },
    'a popover pushed left by the window edge grows from its right',
  );
  assert.deepEqual(motion({ x: 600, y: 700, width: 0, height: 0 }), { transformOrigin: 'left bottom', translateX: -4, translateY: 0 });
});

test('a pointer anchor places the popover without measuring, and the backdrop is not a tab stop', async t => {
  const { act, create } = require('react-test-renderer');
  global.IS_REACT_ACT_ENVIRONMENT = true;
  let measured = 0;
  const anchorRef = { current: { measureInWindow: () => { measured += 1; } } };
  let tree;
  await act(async () => {
    tree = create(React.createElement(Popover, {
      visible: true, anchor: { x: 600, y: 700, width: 0, height: 0 }, anchorRef, width: 232, height: 188,
      onClose() {}, onDismiss() {}, themeColors: { backgroundColor2: '#222', borderColor: '#333' },
    }));
  });
  t.after(async () => act(async () => tree.unmount()));
  animations.splice(0);
  assert.equal(measured, 0);
  const modal = tree.root.findByType('Modal').props;
  assert.equal(modal.animationType, 'none');
  assert.equal(typeof modal.onDismiss, 'function');
  const surface = tree.root.findByProps({ testID: 'popover' });
  assert.deepEqual(surface.props.style[1], { left: 608, top: 512, width: 232, height: 188 });
  const backdrop = tree.root.findByProps({ testID: 'popover-backdrop' });
  assert.equal(backdrop.type, 'View');
  assert.equal(typeof backdrop.props.onResponderRelease, 'function');
});

test('a popover fades out where it was after its owner clears the anchor, then hides its modal', async t => {
  const { act, create } = require('react-test-renderer');
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const flatten = style => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
  const props = { width: 232, height: 188, onClose() {}, themeColors: { backgroundColor2: '#222', borderColor: '#333' } };
  const anchor = { x: 600, y: 200, width: 0, height: 0 };
  let tree;
  animations.splice(0);
  await act(async () => { tree = create(React.createElement(Popover, { ...props, visible: true, anchor })); });
  t.after(async () => act(async () => tree.unmount()));
  const surface = () => flatten(tree.root.findByProps({ testID: 'popover' }).props.style);
  assert.deepEqual(
    [surface().borderRadius, surface().borderColor, surface().backgroundColor, surface().boxShadow],
    [18, '#333', '#222', '0 12px 32px rgba(0,0,0,.24)'],
  );
  assert.equal(surface().transformOrigin, 'left top');
  assert.deepEqual(surface().transform.map(step => Object.values(step)[0].outputRange), [[-4, 0], [0, 0], [0.96, 1]]);
  const [enter] = animations.splice(0);
  assert.deepEqual([enter.config.toValue, enter.config.duration, enter.config.easing], [1, 180, [0, 0, 0, 1]]);
  await act(async () => enter.finish());

  await act(async () => tree.update(React.createElement(Popover, { ...props, visible: false })));
  assert.equal(tree.root.findByType('Modal').props.visible, true);
  assert.deepEqual([surface().left, surface().top], [608, 200], 'it stays at the cleared anchor');
  assert.deepEqual([surface().transform, surface().pointerEvents], [undefined, 'none'], 'it only fades and ignores presses');
  const [exit] = animations.splice(0);
  assert.deepEqual([exit.config.toValue, exit.config.duration, exit.config.easing], [0, 120, [0.3, 0, 1, 1]]);
  await act(async () => exit.finish());
  assert.equal(tree.root.findByType('Modal').props.visible, false);
  assert.equal(tree.root.findAllByProps({ testID: 'popover' }).length, 0);
});
