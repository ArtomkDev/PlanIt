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
const compiled = new Map();
function load(relative, mocks) {
  const filename = path.join(root, relative);
  if (!compiled.has(filename)) {
    compiled.set(filename, babel.transformSync(fs.readFileSync(filename, 'utf8'), {
      filename, presets: ['babel-preset-expo'],
    }).code);
  }
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = loaded.require.bind(loaded);
  loaded.require = (name) => name in mocks ? mocks[name] : originalRequire(name);
  loaded._compile(compiled.get(filename), filename);
  return loaded.exports;
}

const THEME = { borderColor: '#2D2D33', scrimColor: 'rgba(0,0,0,0.5)' };

function runtime({
  banner = false, reduceMotion = false, platform = 'web', isPad = false, width = 390, height = 844, screen, insets = { top: 24, bottom: 16 }, manualAnimations = false, openingSheet = false, sheetMotion,
} = {}) {
  const modals = new Map();
  const nodes = new Map();
  const backHandlers = new Set();
  const keys = new Set();
  const keyboardListeners = new Map();
  const keyboard = { dismissed: 0, focused: null };
  // Dialog animations finish as soon as they start unless the test finishes them by hand.
  const animations = [];
  class AnimatedValue {
    constructor(value) { this.value = value; }
    setValue(value) { this.value = value; }
    interpolate(config) { return { from: this, ...config }; }
  }
  const Animated = {
    View: 'AnimatedView',
    Value: AnimatedValue,
    timing: (value, config) => ({
      start(callback) {
        const animation = { config, finish: () => { value.setValue(config.toValue); callback?.({ finished: true }); } };
        if (manualAnimations) animations.push(animation);
        else animation.finish();
      },
      stop() {},
    }),
  };
  const originalDocument = global.document;
  const originalFrame = global.requestAnimationFrame, originalCancelFrame = global.cancelAnimationFrame;
  const frames = new Map();
  let frameId = 0;
  global.requestAnimationFrame = callback => { frames.set(++frameId, callback); return frameId; };
  global.cancelAnimationFrame = id => frames.delete(id);
  global.document = {
    addEventListener: (_, fn) => keys.add(fn),
    removeEventListener: (_, fn) => keys.delete(fn),
  };
  const reanimated = {
    __esModule: true,
    default: { View: 'AnimatedScene' },
    ReduceMotion: { Always: 'always', System: 'system' },
    useSharedValue: (initial) => React.useRef({ value: initial }).current,
    useAnimatedStyle: (read) => ({ read }),
  };
  // Like react-native-web, the dialog modal reports onDismiss once it hides after being shown.
  function DialogModal(props) {
    const wasVisible = React.useRef(props.visible);
    React.useEffect(() => {
      if (wasVisible.current && !props.visible) props.onDismiss?.();
      wasVisible.current = props.visible;
    }, [props.visible]);
    return React.createElement('DialogModal', props, props.visible ? props.children : null);
  }
  const native = {
    View: 'View', ScrollView: 'ScrollView', FlatList: 'FlatList', Pressable: 'Pressable', Modal: DialogModal,
    TextInput: { State: { currentlyFocusedInput: () => keyboard.focused } },
    Animated, Easing: { bezier: (...points) => points },
    StyleSheet: {
      create: (styles) => styles, absoluteFill: { position: 'absolute' }, hairlineWidth: 1,
      flatten: (style) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean)),
    },
    Platform: { OS: platform, isPad, select: (values) => values[platform] || values.default },
    useWindowDimensions: () => ({ width, height }),
    Dimensions: { get: () => screen || { width, height } },
    Keyboard: {
      dismiss: () => { keyboard.dismissed++; },
      addListener: (event, fn) => {
        const set = keyboardListeners.get(event) || new Set();
        set.add(fn);
        keyboardListeners.set(event, set);
        return { remove: () => set.delete(fn) };
      },
    },
    BackHandler: {
      addEventListener: (_, fn) => {
        backHandlers.add(fn);
        return { remove: () => backHandlers.delete(fn) };
      },
    },
  };
  const gorhom = {
    ANIMATION_SOURCE: { KEYBOARD: 'keyboard' },
    BottomSheetModalProvider: ({ children }) => children,
    BottomSheetBackdrop: 'Backdrop',
    BottomSheetHandle: 'Handle',
    useBottomSheetSpringConfigs: (config) => config,
    useBottomSheetGestureHandlers: () => ({
      handlePanGestureHandler: { handleOnStart: 'start', handleOnChange: 'change', handleOnEnd: 'end', handleOnFinalize: 'finalize' },
    }),
    useBottomSheetInternal: sheetMotion && (() => ({
      animatedPosition: { get: () => sheetMotion.position },
      animatedDetentsState: { get: () => sheetMotion.detents },
      animatedAnimationState: { get: () => ({ source: sheetMotion.source }) },
      isInTemporaryPosition: { get: () => sheetMotion.temporary },
    })),
    BottomSheetModal: React.forwardRef((props, ref) => {
      const instance = React.useRef(null);
      if (!instance.current) {
        instance.current = {
          presents: 0, dismisses: 0,
          present() { this.presents++; },
          snaps: [],
          snapToIndex(index) { this.snaps.push(index); },
          dismiss() { this.dismisses++; if (openingSheet && this.dismisses === 2) this.props.onDismiss(); },
        };
      }
      instance.current.props = props;
      modals.set(props.children.props.testID || props.name, instance.current);
      React.useImperativeHandle(ref, () => instance.current);
      return React.createElement('Modal', props, props.children);
    }),
  };
  const panCalls = [];
  const pan = new Proxy({}, { get: (_, method) => (...args) => { panCalls.push([method, ...args]); return pan; } });
  const mocks = {
    'react-native': native,
    'react-native-gesture-handler': {
      Gesture: { Pan: () => pan },
      GestureDetector: ({ gesture, children }) => React.createElement('GestureDetector', { gesture }, children),
      GestureHandlerRootView: 'View',
    },
    './AppBlur': { BlurSurface: 'BlurSurface' },
    'react-native-reanimated': reanimated,
    '@gorhom/bottom-sheet': gorhom,
    'react-native-safe-area-context': { useSafeAreaInsets: () => insets },
    'expo-status-bar': { StatusBar: 'StatusBar' },
  };
  const provider = load('src/context/BottomSheetPresentationContext.jsx', {
    ...mocks, '../hooks/useReducedMotionPreference': () => reduceMotion,
    '../hooks/useWindowClass': load('src/hooks/useWindowClass.js', {
      'react-native': native, 'react-native-safe-area-context': { useSafeAreaFrame: native.useWindowDimensions },
    }),
  });
  const presence = load('src/hooks/usePresence.js', { 'react-native': native });
  const sheetModule = load('src/components/ui/BottomSheet.jsx', {
    ...mocks,
    'react-native-safe-area-context': { useSafeAreaInsets: () => banner ? { ...insets, top: 0 } : insets },
    '../../context/BottomSheetPresentationContext': provider,
    '../../context/ScheduleProvider': { useScheduleTheme: () => ({ lang: 'uk' }) },
    '../../utils/i18n': load('src/utils/i18n.js', {}),
    '../../hooks/useAppTheme': () => ({ colors: THEME }),
    '../../hooks/usePresence': presence,
    '../../hooks/useReducedMotionPreference': () => reduceMotion,
    '../../hooks/useKeyboardInset': load('src/hooks/useKeyboardInset.js', { 'react-native': native }),
    './AppTextInput': load('src/components/ui/AppTextInput.jsx', { 'react-native': native, '../../hooks/useAppTheme': () => ({ colors: THEME }) }),
    './EdgeGradientScrim': { __esModule: true, default: 'EdgeGradientScrim', HEADER_FADE_EXTENT: 48 },
    './DialogCard': load('src/components/ui/DialogCard.jsx', { 'react-native': native }),
    './Popover': load('src/components/ui/Popover.jsx', {
      '../../context/BottomSheetPresentationContext': provider,
      react: React, 'react-native': native, '../../hooks/usePresence': presence,
      'react-native-safe-area-context': { SafeAreaInsetsContext: React.createContext(insets) },
      '../../hooks/useReducedMotionPreference': () => reduceMotion,
    }),
  });
  const Sheet = sheetModule.default;
  let renderer;
  let presentation;
  let renderedSheets = [];
  function Observer() {
    presentation = provider.useBottomSheetPresentation();
    return null;
  }
  return {
    modals,
    panCalls,
    keyboard,
    SheetScrollView: sheetModule.SheetScrollView,
    SheetFlatList: sheetModule.SheetFlatList,
    root: () => renderer.root,
    modalNames: () => renderer.root.findAllByType('Modal').map(node => node.props.name),
    nodes,
    animations,
    dialogs: () => renderer.root.findAllByType('DialogModal'),
    async resize(next) {
      width = next.width ?? width;
      height = next.height ?? height;
      await this.render(renderedSheets);
    },
    async render(sheets) {
      renderedSheets = sheets;
      const tree = React.createElement(provider.BottomSheetPresentationProvider, null,
        React.createElement(Observer),
        sheets.map((props) => React.createElement(Sheet, { key: props.testID, ...props })));
      await act(async () => {
        if (renderer) renderer.update(tree);
        else renderer = create(tree, {
          createNodeMock: (element) => {
            const key = element.props.testID;
            if (!key) return null;
            if (!nodes.has(key)) nodes.set(key, {});
            return nodes.get(key);
          },
        });
      });
    },
    scene: () => renderer.root.findByType('AnimatedScene').props,
    presentation: () => presentation,
    async frame() {
      const pending = [...frames.values()]; frames.clear();
      await act(async () => pending.forEach(callback => callback()));
    },
    style: () => renderer.root.findByType('AnimatedScene').props.style[1].read(),
    async dismiss(name) {
      const modal = modals.get(name);
      modal.props.animatedIndex.value = -1;
      await act(async () => modal.props.onDismiss());
    },
    async escape() {
      const event = { key: 'Escape', defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      await act(async () => {
        for (const fn of [...keys]) fn(event);
      });
    },
    async back() {
      await act(async () => {
        for (const fn of [...backHandlers].reverse()) if (fn()) break;
      });
    },
    async emitKeyboard(event, payload = {}) {
      await act(async () => {
        for (const fn of [...(keyboardListeners.get(event) || [])]) fn(payload);
      });
    },
    root: () => renderer.root,
    async cleanup() {
      await act(async () => renderer?.unmount());
      global.document = originalDocument;
      global.requestAnimationFrame = originalFrame;
      global.cancelAnimationFrame = originalCancelFrame;
      assert.equal(keys.size, 0);
      assert.equal(backHandlers.size, 0);
    },
  };
}

test('background follows the drag, clamps overshoot, and restores after dismissal', async (t) => {
  const app = runtime();
  t.after(() => app.cleanup());
  await app.render([{ testID: 'editor' }]);
  assert.equal(app.presentation().hasPresentedSheets, true);
  const index = app.modals.get('editor').props.animatedIndex;
  assert.equal(app.style().transform[1].scale, 1);
  assert.equal(app.scene().pointerEvents, 'none');
  assert.equal(app.scene().inert, true);
  index.value = -0.5;
  assert.equal(app.style().transform[1].scale, 0.97);
  assert.equal(app.style().borderRadius, 14);
  index.value = 1.2;
  assert.equal(app.style().transform[1].scale, 0.94);
  index.value = -2;
  assert.equal(app.style().transform[1].scale, 1);
  await app.dismiss('editor');
  assert.equal(app.presentation().hasPresentedSheets, false);
  assert.equal(app.scene().pointerEvents, 'auto');
  assert.equal(app.scene().accessibilityElementsHidden, false);
  assert.equal(app.scene().inert, false);
});

test('dragging above the highest stop reveals more sheet content at the bottom', async (t) => {
  const motion = { position: 40, detents: {} };
  const app = runtime({ platform: 'ios', sheetMotion: motion });
  t.after(() => app.cleanup());
  await app.render([{ testID: 'editor' }]);
  const viewport = app.root().findByType('Modal').findByType('AnimatedScene');
  const viewportMargin = () => viewport.props.style[1].read().marginBottom;

  assert.equal(viewportMargin(), 0, 'detents have yet to be measured');
  assert.equal(viewport.findByProps({ testID: 'editor' }).type, 'View');
  motion.detents = { detents: [320, 72], highestDetentPosition: 72 };
  assert.equal(viewportMargin(), -32, 'the content grows by the distance pulled beyond the highest stop');
  motion.position = 72;
  assert.equal(viewportMargin(), 0, 'the viewport returns to its regular height at the highest stop');
  motion.position = 200;
  assert.equal(viewportMargin(), 128, 'the viewport shrinks between stops');
  motion.position = 780;
  assert.equal(viewportMargin(), 248, 'dragging down to dismiss keeps the lowest stop’s viewport height');

  motion.detents = { detents: [72], highestDetentPosition: 72 };
  motion.position = 40;
  assert.equal(viewportMargin(), -32, 'single-stop sheets also reveal more content');
  motion.position = 780;
  assert.equal(viewportMargin(), 0, 'single-stop sheets keep their content height while closing');

  motion.position = 0;
  motion.temporary = true;
  assert.equal(viewportMargin(), 0, 'the keyboard can lift the sheet without expanding the viewport');
  motion.temporary = false;
  motion.source = 'keyboard';
  assert.equal(viewportMargin(), 0, 'the viewport does not expand during keyboard restoration');
});

test('closing or unmounting a nested sheet keeps the underlying sheet depth', async (t) => {
  const app = runtime();
  t.after(() => app.cleanup());
  await app.render([{ testID: 'editor' }, { testID: 'calendar' }]);
  app.modals.get('editor').props.animatedIndex.value = 1;
  app.modals.get('calendar').props.animatedIndex.value = -0.8;
  assert.equal(app.style().transform[1].scale, 0.94);
  await app.dismiss('calendar');
  assert.equal(app.presentation().hasPresentedSheets, true);
  assert.equal(app.style().transform[1].scale, 0.94);
  await app.render([]);
  assert.equal(app.presentation().hasPresentedSheets, false);
  assert.equal(app.style().transform[1].scale, 1);
  assert.equal(app.scene().pointerEvents, 'auto');
});

test('hidden sheets never dismiss an unpresented modal; controlled reopen waits for dismissal', async (t) => {
  const app = runtime();
  t.after(() => app.cleanup());
  let closes = 0;
  const props = { testID: 'editor', onClose: () => closes++ };
  await app.render([{ ...props, visible: false }]);
  const modal = app.modals.get('editor');
  assert.equal(modal.dismisses, 0);
  assert.equal(app.scene().pointerEvents, 'auto');
  await app.render([{ ...props, visible: true }]);
  await app.render([{ ...props, visible: false }]);
  await app.render([{ ...props, visible: true }]);
  assert.equal(modal.presents, 1);
  assert.equal(modal.dismisses, 1);
  await app.dismiss('editor');
  assert.equal(modal.presents, 2);
  assert.equal(closes, 0);
  assert.equal(app.scene().pointerEvents, 'none');
});

for (const platform of ['web', 'android']) {
test(platform + ' closing sheet content cannot take focus back while it animates out', async (t) => {
  const app = runtime({ platform });
  t.after(() => app.cleanup());
  await app.render([{ testID: 'viewer' }]);
  assert.equal(app.nodes.get('viewer').inert, undefined);
  await app.render([{ testID: 'viewer', visible: false }]);
  assert.equal(app.modals.get('viewer').dismisses, 1);
  assert.equal(app.nodes.get('viewer').inert, platform === 'web' ? true : undefined);
});
}

test('Escape closes only the top sheet even when lower listeners were registered later', async (t) => {
  const app = runtime();
  t.after(() => app.cleanup());
  await app.render([{ testID: 'editor', onMinimize() {} }, { testID: 'calendar' }]);
  await app.render([{ testID: 'editor', onMinimize() {} }, { testID: 'calendar' }]);
  await app.escape();
  await app.escape();
  assert.equal(app.modals.get('calendar').dismisses, 1);
  assert.equal(app.modals.get('editor').dismisses, 0);
  await app.dismiss('calendar');
  await app.escape();
  assert.equal(app.modals.get('editor').dismisses, 1);
});

test('a guarded dialog routes Escape and backdrop presses to the editor', async (t) => {
  const app = runtime({ width: 1280 });
  t.after(() => app.cleanup());
  const ref = React.createRef();
  let requests = 0;
  let closed = 0;
  await app.render([{ testID: 'editor', ref, onRequestClose: () => requests++, onClose: () => closed++ }]);
  await app.escape();
  const backdrop = app.dialogs()[0].findByProps({ testID: 'editor-backdrop' });
  await act(async () => backdrop.props.onPress());
  assert.equal(requests, 2);
  assert.equal(closed, 0);
  await act(async () => ref.current.close());
  assert.equal(closed, 1);
});

test('a guarded Android sheet blocks swipe dismissal and routes back and backdrop presses to the editor', async (t) => {
  const app = runtime({ platform: 'android' });
  t.after(() => app.cleanup());
  let requests = 0;
  await app.render([{ testID: 'editor', onRequestClose: () => requests++ }]);
  const modal = app.modals.get('editor');
  assert.equal(modal.props.enablePanDownToClose, false);
  const backdrop = modal.props.backdropComponent({});
  assert.equal(backdrop.props.pressBehavior, 'none');
  await act(async () => backdrop.props.children.props.onPress());
  await app.back();
  assert.equal(requests, 2);
  assert.equal(modal.dismisses, 0);
});

test('Android back minimizes the top editor and imperative close preserves its close callback', async (t) => {
  const app = runtime({ platform: 'android' });
  t.after(() => app.cleanup());
  const ref = React.createRef();
  let minimized = 0;
  let closed = 0;
  const props = { testID: 'editor', ref, onMinimize: () => minimized++, onClose: () => closed++ };
  await app.render([props]);
  await app.back();
  await app.dismiss('editor');
  assert.equal(minimized, 1);
  assert.equal(closed, 0);
  await app.render([{ ...props, visible: false }]);
  await app.render([props]);
  await act(async () => ref.current.close());
  await app.dismiss('editor');
  assert.equal(closed, 1);
  assert.equal(minimized, 1);
});

test('reduced motion disables spatial effects while keeping modal interaction isolation', async (t) => {
  const app = runtime({ reduceMotion: true });
  t.after(() => app.cleanup());
  await app.render([{ testID: 'editor' }]);
  const modal = app.modals.get('editor');
  modal.props.animatedIndex.value = 1;
  assert.equal(modal.props.overrideReduceMotion, 'always');
  assert.equal(app.style().transform[1].scale, 1);
  assert.equal(app.style().borderRadius, 0);
  assert.equal(app.scene().pointerEvents, 'none');
});

test('the header belongs to the drag handle on phones', async (t) => {
  const app = runtime();
  t.after(() => app.cleanup());
  const header = React.createElement('EditorHeader');
  await app.render([{ testID: 'editor', header }]);
  const modal = app.modals.get('editor');
  assert.ok(modal.props.handleComponent({}).props.children.includes(header));
  assert.equal(modal.props.enablePanDownToClose, true);
  assert.equal(app.dialogs().length, 0);
});

test('a floating header lies over the content on a blurred surface and still drags the sheet', async (t) => {
  const app = runtime({ platform: 'ios', sheetMotion: { position: 0, detents: [0], source: null, temporary: false } });
  t.after(() => app.cleanup());
  const header = React.createElement('EditorHeader');
  const children = React.createElement(React.Fragment, null,
    React.createElement(app.SheetScrollView, {
      underHeader: true, testID: 'form', contentContainerStyle: { padding: 16 }, scrollIndicatorInsets: { bottom: 84 },
    }),
    React.createElement(app.SheetFlatList, { underHeader: true, testID: 'subjects', contentContainerStyle: { paddingTop: 12 } }),
    React.createElement(app.SheetScrollView, { testID: 'plain' }));
  await app.render([{ testID: 'editor', header, floatingHeader: true, children }]);
  assert.equal(app.root().findByType('Modal').props.handleComponent, null);
  const floating = app.root().findAll(node => node.type === 'View' && node.props.onLayout).at(-1);
  assert.ok(floating.findByType('EditorHeader'));
  const edge = app.root().findByType('EdgeGradientScrim');
  const grabber = floating.findByProps({ accessibilityRole: 'adjustable' });
  assert.equal(grabber.props.accessibilityLabel, 'Висота панелі');
  assert.equal(grabber.props.accessibilityValue.text, '2 з 2');
  const modal = [...app.modals.values()][0];
  await act(async () => grabber.props.onPress());
  assert.deepEqual(modal.snaps, [0]);
  await act(async () => modal.props.onChange(0));
  assert.equal(grabber.props.accessibilityValue.text, '1 з 2');
  const adjust = actionName => grabber.props.onAccessibilityAction({ nativeEvent: { actionName } });
  await act(async () => { adjust('decrement'); adjust('increment'); });
  assert.deepEqual(modal.snaps, [0, 1], 'VoiceOver adjusts the height without dismissing the sheet');
  assert.deepEqual([edge.props.edge, edge.props.intensity, edge.props.height], ['top', 'header', 44 + 48],
    'the header fades into the content like the settings header');
  assert.equal(edge.parent.props.pointerEvents, 'none');
  assert.equal(app.root().findAllByType('BlurSurface').length, 0, 'no blur of its own on iOS');
  const corners = Object.assign({}, ...floating.props.style.flat(Infinity).filter(Boolean));
  assert.deepEqual([corners.overflow, corners.borderTopLeftRadius, corners.borderTopRightRadius, corners.borderCurve], ['hidden', 34, 34, 'continuous'],
    'the blurred header is clipped to the sheet corners, not the drag handle ones');
  assert.deepEqual(app.panCalls.filter(([method]) => method.startsWith('on')).slice(0, 4).map(([method, handler]) => [method, handler]),
    [['onStart', 'start'], ['onChange', 'change'], ['onEnd', 'end'], ['onFinalize', 'finalize']]);
  await act(async () => floating.props.onLayout({ nativeEvent: { layout: { height: 120.4 } } }));
  const content = app.root().findAll(node => node.type === 'View' && node.props.testID === 'editor')[0];
  assert.equal(content.props.style[1].paddingTop, 121, 'content that does not opt in starts below the header');
  const contentCorners = Object.assign({}, ...content.props.style.flat(Infinity).filter(Boolean));
  assert.deepEqual([contentCorners.overflow, contentCorners.borderTopLeftRadius, contentCorners.borderTopRightRadius], ['hidden', 34, 34],
    'content reaching the sheet top is clipped to its rounded corners');
  const flatten = style => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
  const form = app.root().findAll(node => node.type === 'ScrollView' && node.props.testID === 'form')[0];
  assert.equal(flatten(form.parent.props.style).marginTop, -121, 'on iOS the frame around the scroll view takes its layout');
  assert.equal(flatten(form.props.style).marginTop, undefined);
  assert.equal(form.props.contentContainerStyle[1].paddingTop, 137);
  assert.deepEqual(form.props.scrollIndicatorInsets, { top: 121, bottom: 84 });
  const subjects = app.root().findByType('FlatList');
  assert.equal(flatten(subjects.parent.props.style).marginTop, -121);
  assert.equal(subjects.props.contentContainerStyle[1].paddingTop, 133);
  assert.deepEqual(subjects.props.scrollIndicatorInsets, { top: 121 });
  const plain = app.root().findAll(node => node.type === 'ScrollView' && node.props.testID === 'plain')[0];
  assert.equal(plain.props.scrollIndicatorInsets, undefined);

  const softEdges = (node) => node.parent.findAll(child => child.type === 'EdgeGradientScrim').map(child => child.props.edge);
  assert.deepEqual(softEdges(plain), [], 'content that fits shows no fade');
  await act(async () => {
    plain.props.onLayout({ nativeEvent: { layout: { height: 300 } } });
    plain.props.onContentSizeChange(320, 900);
  });
  assert.deepEqual(softEdges(plain), ['bottom'], 'more content below fades out at the bottom');
  await act(async () => plain.props.onScroll({ nativeEvent: { contentOffset: { y: 200 } } }));
  assert.deepEqual(softEdges(plain), ['top', 'bottom']);
  await act(async () => plain.props.onScroll({ nativeEvent: { contentOffset: { y: 600 } } }));
  assert.deepEqual(softEdges(plain), ['top']);
  const fade = plain.parent.findByType('EdgeGradientScrim');
  assert.deepEqual([fade.props.color, fade.props.intensity], ['#fff', 'tail'], 'the fade uses the sheet colour');
  await act(async () => form.props.onScroll({ nativeEvent: { contentOffset: { y: 200 } } }));
  assert.deepEqual(softEdges(form), [], 'under a floating header the header blur covers the top');
});

test('wide web windows show sheets as centered dialogs over a still page', async (t) => {
  const app = runtime({ width: 1440, height: 900 });
  t.after(() => app.cleanup());
  const flatten = style => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
  const header = React.createElement('EditorHeader');
  let minimized = 0;
  await app.render([{
    testID: 'editor', header, accessibilityLabel: 'Нове заняття', snapPoints: ['62%', '92%'], initialSnapIndex: 1, maxWidth: 800,
    onMinimize: () => minimized++,
  }]);
  assert.equal(app.modals.get('editor').presents, 0, 'the bottom sheet stays unpresented');
  const [dialog] = app.dialogs();
  assert.equal(dialog.props.visible, true);
  assert.equal(dialog.props['aria-label'], 'Нове заняття', 'the modal itself is the labelled dialog');
  assert.equal(dialog.findAll(node => node.props.role === 'dialog').length, 0, 'no unlabelled dialog nested inside');
  const card = dialog.findByProps({ testID: 'editor-dialog' });
  assert.deepEqual([flatten(card.props.style).width, flatten(card.props.style).height], [800, 900 * 0.92 - 44 + 16]);
  const surface = flatten(card.findByType('AnimatedView').props.style);
  assert.deepEqual(
    [surface.borderRadius, surface.borderWidth, surface.borderColor, surface.boxShadow, surface.maxHeight],
    [18, 1, THEME.borderColor, '0 24px 64px rgba(0,0,0,.36)', 920],
  );
  const scrim = dialog.findByProps({ testID: 'editor-backdrop' }).findByType('AnimatedView');
  assert.equal(flatten(scrim.props.style).backgroundColor, THEME.scrimColor, 'dialogs use the shared scrim, not the sheet backdrop');
  assert.ok(card.findByType('EditorHeader'));
  assert.equal(card.findByProps({ testID: 'editor' }).type, 'View');
  assert.equal(app.style().transform[1].scale, 1, 'the page behind keeps its size');
  assert.equal(app.scene().inert, true);

  await act(async () => dialog.findByProps({ testID: 'editor-backdrop' }).props.onPress());
  assert.equal(app.dialogs().length, 0);
  assert.equal(minimized, 1, 'the backdrop minimizes an editor like the sheet backdrop does');
  assert.equal(app.presentation().hasPresentedSheets, false);
  assert.equal(app.scene().inert, false);
});

test('a sheet opened from a control becomes a popover at that control on wide screens', async (t) => {
  const app = runtime({ width: 1440, height: 900 });
  t.after(() => app.cleanup());
  const flatten = style => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
  const pending = [];
  const anchorRef = { current: { measureInWindow: callback => pending.push(callback) } };
  await app.render([{ testID: 'calendar', snapPoints: [640], initialSnapIndex: 0, maxWidth: 680, anchorRef, popoverWidth: 420 }]);
  const [dialog] = app.dialogs();
  assert.equal(dialog.findAllByProps({ testID: 'calendar-dialog' }).length, 0, 'the card waits for the anchor position');

  await act(async () => pending.shift()(360, 20, 250, 40));
  const card = dialog.findByProps({ testID: 'calendar-dialog' });
  const style = flatten(card.props.style);
  assert.deepEqual([style.position, style.left, style.top, style.width, style.maxHeight], ['absolute', 360, 68, 420, 640 - 44 + 16]);
  assert.deepEqual([style.borderRadius, style.borderColor, style.boxShadow], [18, THEME.borderColor, '0 12px 32px rgba(0,0,0,.24)']);
  assert.equal(style.transformOrigin, 'left top', 'it grows from the anchor below-left of it');
  const backdrop = dialog.findByProps({ testID: 'calendar-backdrop' });
  assert.equal(flatten(backdrop.findByType('AnimatedView').props.style).backgroundColor, 'transparent');

  await act(async () => dialog.findByProps({ testID: 'calendar-backdrop' }).props.onPress());
  assert.equal(app.dialogs().length, 0, 'a click outside closes the popover');
});

test('a wide editor dialog fills the available width up to the shared card limit', async (t) => {
  const app = runtime({ width: 1024, height: 900 });
  t.after(() => app.cleanup());
  await app.render([{ testID: 'editor', maxWidth: 600, wideDialog: true }]);
  const width = () => {
    const [dialog] = app.dialogs();
    const root = dialog.findAllByType('View')[0];
    const card = dialog.findByProps({ testID: 'editor-dialog' }).findByType('AnimatedView');
    const style = Object.assign({}, ...card.props.style.flat(Infinity).filter(Boolean));
    return [root.props.style.padding, style.width, style.maxWidth];
  };
  assert.deepEqual(width(), [24, '100%', 1240]);

  await app.resize({ width: 2765 });
  assert.deepEqual(width(), [24, '100%', 1240]);
});

test('a closing dialog leaves the stack before its fade so focus can return to the opener', async (t) => {
  const app = runtime({ width: 1440, height: 900 });
  t.after(() => app.cleanup());
  await app.render([{ testID: 'picker' }]);
  await app.render([{ testID: 'picker', visible: false }]);
  assert.equal(app.presentation().hasPresentedSheets, false);
  assert.equal(app.scene().inert, false);
});

test('a dialog animates its card and scrim and stays up until the card has left', async (t) => {
  const app = runtime({ width: 1440, height: 900, manualAnimations: true });
  t.after(() => app.cleanup());
  const flatten = style => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
  const ref = React.createRef();
  let closed = 0;
  await app.render([{ testID: 'editor', ref, onClose: () => closed++ }]);
  const [enter] = app.animations.splice(0);
  assert.deepEqual([enter.config.toValue, enter.config.duration, enter.config.easing], [1, 240, [0, 0, 0, 1]]);
  const card = () => flatten(app.dialogs()[0].findByProps({ testID: 'editor-dialog' }).props.style);
  const [shift, scale] = card().transform;
  assert.deepEqual([shift.translateY.outputRange, scale.scale.outputRange], [[8, 0], [0.97, 1]]);
  await act(async () => enter.finish());

  await act(async () => ref.current.close());
  assert.deepEqual(app.dialogs().map(dialog => dialog.props.visible), [true], 'the modal stays up while the card leaves');
  assert.equal(app.presentation().hasPresentedSheets, false, 'the page is interactive again');
  assert.equal(app.nodes.get('editor').inert, true, 'the closing content cannot take focus');
  assert.equal(closed, 0);
  const [exit] = app.animations.splice(0);
  assert.deepEqual([exit.config.toValue, exit.config.duration, exit.config.easing], [0, 160, [0.3, 0, 1, 1]]);
  await act(async () => exit.finish());
  assert.equal(app.dialogs().length, 0);
  assert.equal(closed, 1);
});

test('a popover sheet enters from its anchor and leaves with a fade only', async (t) => {
  const app = runtime({ width: 1440, height: 900, manualAnimations: true });
  t.after(() => app.cleanup());
  const flatten = style => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
  const anchorRef = { current: { measureInWindow: callback => callback(12, 700, 232, 44) } };
  await app.render([{ testID: 'switcher', snapPoints: [480], initialSnapIndex: 0, anchorRef, popoverWidth: 360, popoverPlacement: 'beside' }]);
  const card = () => flatten(app.dialogs()[0].findByProps({ testID: 'switcher-dialog' }).props.style);
  assert.deepEqual([card().transformOrigin, card().bottom], ['left bottom', 900 - 744], 'it opens upward, level with the item');
  assert.equal(card().width, 360, 'the layout width is the requested one; only the entrance scale makes it measure 346 mid-flight');
  assert.deepEqual(card().transform.map(step => Object.values(step)[0].outputRange), [[-4, 0], [0, 0], [0.96, 1]]);
  const [enter] = app.animations.splice(0);
  assert.deepEqual([enter.config.duration, enter.config.easing], [180, [0, 0, 0, 1]]);
  await act(async () => enter.finish());

  await app.render([{ testID: 'switcher', visible: false, snapPoints: [480], initialSnapIndex: 0, anchorRef, popoverWidth: 360 }]);
  assert.equal(card().transform, undefined, 'it leaves without moving');
  assert.equal(card().opacity.value, 1);
  const [exit] = app.animations.splice(0);
  assert.deepEqual([exit.config.duration, exit.config.easing], [120, [0.3, 0, 1, 1]]);
  await act(async () => exit.finish());
  assert.equal(app.dialogs().length, 0);
});

for (const platform of ['web', 'android']) {
test(platform + ' dialogs finish closing even before their anchor was measured', async (t) => {
  const app = runtime({ platform, width: 1280, height: 800 });
  t.after(() => app.cleanup());
  const anchorRef = { current: { measureInWindow() {} } };
  let closes = 0;
  await app.render([{ testID: 'calendar', anchorRef, onClose: () => closes++ }]);
  assert.equal(app.dialogs().length, 1);
  await app.render([{ testID: 'calendar', anchorRef, onClose: () => closes++, visible: false }]);
  assert.equal(app.dialogs().length, 0);
  assert.equal(app.presentation().hasPresentedSheets, false);
  assert.equal(closes, 0, 'a controlled close does not report back to its owner');
});
}

test('Android tablet dialogs close without a native dismissal event', async (t) => {
  const app = runtime({ platform: 'android', width: 1280, height: 800 });
  t.after(() => app.cleanup());
  const ref = React.createRef();
  let closed = 0;
  await app.render([{ testID: 'editor', ref, onClose: () => closed++ }]);
  assert.equal(app.dialogs()[0].props.onDismiss, undefined);
  await act(async () => ref.current.close());
  assert.equal(app.dialogs().length, 0);
  assert.equal(closed, 1);
  await app.render([{ testID: 'editor', ref, onClose: () => closed++, visible: false }]);
  await app.render([{ testID: 'editor', ref, onClose: () => closed++ }]);
  assert.deepEqual(app.dialogs().map(dialog => dialog.props.visible), [true], 'it can open again');
});

test('a dialog takes focus when it opens and gives it back to its opener when it closes', async (t) => {
  const app = runtime({ width: 1440, height: 900 });
  t.after(() => app.cleanup());
  const focusCalls = [];
  const opener = { isConnected: true, focus: options => focusCalls.push(['opener', options]) };
  app.nodes.set('picker-dialog', { focus: options => focusCalls.push(['dialog', options]), contains: () => false });
  global.document.activeElement = opener;
  await app.render([{ testID: 'picker' }]);
  assert.deepEqual(focusCalls, [['dialog', { preventScroll: true }]]);
  global.document.activeElement = null;
  await app.render([{ testID: 'picker', visible: false }]);
  assert.deepEqual(focusCalls, [['dialog', { preventScroll: true }], ['opener', { preventScroll: true }]]);
});

test('a dialog with a field to start in focuses that field instead of itself', async (t) => {
  const app = runtime({ width: 1440, height: 900 });
  t.after(() => app.cleanup());
  const focusCalls = [];
  app.nodes.set('import-dialog', { focus: options => focusCalls.push(['dialog', options]), contains: () => false });
  const initialFocusRef = { current: { focus: options => focusCalls.push(['field', options]) } };
  global.document.activeElement = null;
  await app.render([{ testID: 'import', initialFocusRef }]);
  assert.deepEqual(focusCalls, [['field', { preventScroll: true }]]);
});

test('Escape closes only the top dialog of a stack', async (t) => {
  const app = runtime({ width: 1440, height: 900 });
  t.after(() => app.cleanup());
  let editorMinimized = 0;
  let calendarClosed = 0;
  const sheets = [
    { testID: 'editor', onMinimize: () => editorMinimized++ },
    { testID: 'calendar', onClose: () => calendarClosed++ },
  ];
  await app.render(sheets);
  await app.render(sheets);
  await app.escape();
  assert.equal(calendarClosed, 1);
  assert.equal(editorMinimized, 0);
  assert.deepEqual(app.dialogs().map(dialog => dialog.props.visible), [true]);
  await app.escape();
  assert.equal(editorMinimized, 1);
});

test('web, iPad and Android tablets use dialogs when there is room; compact windows and phones use sheets', async (t) => {
  const cases = [
    [{ width: 599 }, false],
    [{ width: 600 }, true],
    [{ width: 1440, height: 519 }, false],
    [{ width: 1440, height: 520 }, true],
    [{ width: 1024, platform: 'ios' }, false],
    [{ width: 1024, platform: 'ios', isPad: true }, true],
    [{ width: 390, platform: 'ios', isPad: true }, false],
    [{ width: 1280, height: 800, platform: 'android' }, true],
    [{ width: 900, height: 600, platform: 'android', screen: { width: 900, height: 412 } }, false],
    [{ width: 500, height: 800, platform: 'android', screen: { width: 1280, height: 800 } }, false],
  ];
  for (const [options, dialog] of cases) {
    const app = runtime(options);
    try {
      await app.render([{ testID: 'sheet' }]);
      assert.equal(app.presentation().usesDialogs, dialog, JSON.stringify(options));
      assert.equal(app.dialogs().length, dialog ? 1 : 0, JSON.stringify(options));
      assert.equal(app.modals.get('sheet').presents, dialog ? 0 : 1, JSON.stringify(options));
    } finally {
      await app.cleanup();
    }
  }
});

test('an open sheet reopens as a dialog when the window grows, and back when it shrinks', async (t) => {
  const app = runtime({ width: 390 });
  t.after(() => app.cleanup());
  let closes = 0;
  await app.render([{ testID: 'calendar', onClose: () => closes++ }]);
  const modal = app.modals.get('calendar');
  assert.equal(modal.presents, 1);

  await app.resize({ width: 1200 });
  assert.equal(modal.dismisses, 1);
  await app.dismiss('calendar');
  assert.deepEqual(app.dialogs().map(dialog => dialog.props.visible), [true]);
  assert.equal(app.presentation().hasPresentedSheets, true);

  await app.resize({ width: 390 });
  assert.equal(app.dialogs().length, 0);
  assert.notEqual(app.modals.get('calendar'), modal, 'the old sheet portal is removed when the dialog opens');
  assert.equal(app.modals.get('calendar').presents, 1);
  assert.equal(closes, 0, 'switching presentation never closes the sheet for its owner');
});


test('custom header background is opt-in and leaves the drag handle and editor header intact', async (t) => {
  const app = runtime();
  t.after(() => app.cleanup());
  const header = React.createElement('ViewerHeader');
  const background = React.createElement('GradientBackground');
  await app.render([{ testID: 'viewer', header, headerBackground: background, handleColor: '#fff' }]);
  const custom = app.modals.get('viewer').props.handleComponent({});
  assert.equal(custom.props.children[0].props.pointerEvents, 'none');
  assert.equal(custom.props.children[0].props.children, background);
  assert.equal(custom.props.children[1].props.indicatorStyle[1].backgroundColor, '#fff');
  assert.ok(custom.props.children.includes(header));
  await app.render([{ testID: 'editor', header }]);
  const standard = app.modals.get('editor').props.handleComponent({});
  assert.equal(standard.props.children[0], undefined);
  assert.equal(standard.props.children[1].props.style.height, 44);
  assert.ok(standard.props.children.includes(header));
});


for (const platform of ['web', 'android', 'ios']) {
test(platform + ' sheet exposes form controls instead of grouping the entire form as a slider', async t => {
  const app = runtime({ platform });
  t.after(() => app.cleanup());
  await app.render([{ testID: 'editor', accessibilityLabel: 'Lesson editor' }]);
  const props = app.modals.get('editor').props;
  assert.equal(props.accessible, false);
  assert.equal(props.accessibilityRole, null);
  assert.equal(props.children.props.role, platform === 'web' ? 'dialog' : undefined);
  assert.equal(props.children.props['aria-modal'], platform === 'web' ? true : undefined);
  assert.equal(props.children.props.accessibilityLabel, 'Lesson editor');
});
}


test('a phone sheet reopens with focus enabled and leaves no inert page after resizing', async t => {
  const app = runtime();
  t.after(() => app.cleanup());
  let closes = 0;
  const props = { testID: 'viewer', onClose: () => closes++ };
  await app.render([props]);
  await app.render([{ ...props, visible: false }]);
  assert.equal(app.nodes.get('viewer').inert, true);
  await app.dismiss('viewer');
  await app.render([props]);
  assert.equal(app.nodes.get('viewer').inert, false);
  await app.resize({ width: 1200 });
  await app.dismiss('viewer');
  await app.render([{ ...props, visible: false }]);
  assert.equal(app.scene().inert, false);
  assert.equal(app.presentation().hasPresentedSheets, false);
  assert.equal(closes, 0, 'controlled changes never notify a second close');
});


test('a dismissed sheet cannot register itself again after its owner unmounts during a resize', async t => {
  const app = runtime();
  t.after(() => app.cleanup());
  await app.render([{ testID: 'task-preview' }]);
  await app.resize({ width: 768 });
  assert.equal(app.modals.get('task-preview').dismisses, 1);
  await app.render([]);
  assert.equal(app.scene().inert, false);
  await app.dismiss('task-preview');
  assert.equal(app.presentation().hasPresentedSheets, false);
  assert.equal(app.scene().inert, false);
  assert.equal(app.dialogs().length, 0);
});


test('resizing before the opening sheet mounts replaces it without waiting for its dismissal callback', async t => {
  const app = runtime({ openingSheet: true });
  t.after(() => app.cleanup());
  await app.render([{ testID: 'viewer' }]);
  await app.resize({ width: 768 });
  assert.equal(app.modals.get('viewer').dismisses, 1);
  assert.equal(app.dialogs().length, 1);
  await app.frame();
  assert.equal(app.modals.get('viewer').dismisses, 1);
  assert.equal(app.dialogs().length, 1, 'the visible class reopens as a dialog');
  await app.render([{ testID: 'viewer', visible: false }]);
  assert.equal(app.presentation().hasPresentedSheets, false);
  assert.equal(app.scene().inert, false);
});


test('a sheet that is closing when the window resizes finishes closing instead of staying on screen', async t => {
  const app = runtime();
  t.after(() => app.cleanup());
  let closes = 0;
  await app.render([{ testID: 'editor', onClose: () => closes++ }]);
  const closingModal = app.modals.get('editor');
  await app.escape();
  assert.equal(closingModal.dismisses, 1);
  await app.resize({ height: 1024 });
  assert.equal(closes, 1);
  assert.equal(app.presentation().hasPresentedSheets, false);
  assert.notEqual(app.modals.get('editor'), closingModal, 'the stalled Gorhom modal is replaced');
  assert.equal(app.modals.get('editor').presents, 0);
  assert.equal(app.scene().inert, false);
});

test('two viewers with the same test ID own different Gorhom portals', async t => {
  const app = runtime();
  t.after(() => app.cleanup());
  await app.render([{ key: 'task-preview', testID: 'viewer' }, { key: 'schedule-viewer', testID: 'viewer' }]);
  assert.equal(app.modalNames().length, 2);
  assert.equal(new Set(app.modalNames()).size, 2);
});


test('updating an open sheet does not present it again when Gorhom renews its imperative handle', async t => {
  const app = runtime();
  t.after(() => app.cleanup());
  await app.render([{ testID: 'editor' }]);
  await app.render([{ testID: 'editor', header: React.createElement('Text', null, 'Updated') }]);
  assert.equal(app.modals.get('editor').presents, 1);
});


test('a late dismissal from the old phone portal cannot close its new dialog', async t => {
  const app = runtime();
  t.after(() => app.cleanup());
  let closed = 0;
  await app.render([{ testID: 'editor', onClose: () => closed++ }]);
  await app.resize({ width: 768 });
  await app.dismiss('editor');
  assert.equal(app.dialogs().length, 1);
  await app.dismiss('editor');
  assert.equal(closed, 0);
  assert.equal(app.presentation().hasPresentedSheets, true);
  assert.equal(app.scene().inert, true);
  assert.equal(app.dialogs().length, 1);
});


test('closing before a phone sheet has mounted restores the page after the pending frame', async t => {
  const app = runtime({ openingSheet: true });
  t.after(() => app.cleanup());
  await app.render([{ testID: 'viewer' }]);
  await app.render([{ testID: 'viewer', visible: false }]);
  await app.frame();
  assert.equal(app.presentation().hasPresentedSheets, false);
  assert.equal(app.scene().inert, false);
});

test('a sheet that learns its height while open moves to the new height once', async (t) => {
  const app = runtime();
  t.after(() => app.cleanup());
  await app.render([{ testID: 'viewer', visible: true, snapPoints: [585] }]);
  await app.frame();
  const modal = app.modals.get('viewer');
  assert.deepEqual(modal.snaps, [], 'opening is left to the modal');
  await app.render([{ testID: 'viewer', visible: true, snapPoints: [629] }]);
  await app.frame();
  assert.deepEqual(modal.snaps, [0]);
  await app.render([{ testID: 'viewer', visible: true, snapPoints: [629] }]);
  await app.frame();
  assert.deepEqual(modal.snaps, [0], 'an unchanged height does not move the sheet');
});

test('AppTextInput selects BottomSheetTextInput inside a native sheet and TextInput in dialogs or web', async (t) => {
  const surfaceContext = load('src/context/BottomSheetSurfaceContext.js', {});
  const runCase = async ({ platform, presentation }) => {
    const Input = load('src/components/ui/AppTextInput.jsx', {
      'react-native': { Platform: { OS: platform }, TextInput: 'PlainTextInput' },
      '@gorhom/bottom-sheet': { BottomSheetTextInput: 'SheetTextInput' },
      '../../context/BottomSheetSurfaceContext': surfaceContext,
      '../../hooks/useAppTheme': () => ({
        colorScheme: 'dark',
        colors: { textColor: '#fff', textColor2: '#999', accentColor: '#e11d48' },
      }),
    }).default;
    let tree;
    await act(async () => {
      tree = create(
        React.createElement(
          surfaceContext.BottomSheetSurfaceContext.Provider,
          { value: { presentation, keyboardOpen: false, keyboardHeight: 0 } },
          React.createElement(Input, { value: 'Math' }),
        ),
      );
    });
    t.after(async () => act(async () => tree.unmount()));
    return tree.root.children[0].type;
  };

  assert.equal(await runCase({ platform: 'ios', presentation: 'sheet' }), 'SheetTextInput');
  assert.equal(await runCase({ platform: 'android', presentation: 'sheet' }), 'SheetTextInput');
  assert.equal(await runCase({ platform: 'ios', presentation: 'dialog' }), 'PlainTextInput');
  assert.equal(await runCase({ platform: 'web', presentation: 'sheet' }), 'PlainTextInput');
  assert.equal(await runCase({ platform: 'ios', presentation: null }), 'PlainTextInput');
});

test('a user-expanded multi-stop sheet keeps its expanded index on snap-point updates and honors intentional index switches', async (t) => {
  const app = runtime({ platform: 'ios', width: 390, height: 852 });
  t.after(() => app.cleanup());
  await app.render([{ testID: 'picker', visible: true, snapPoints: [520, 740], initialSnapIndex: 0 }]);
  await app.frame();
  const modal = app.modals.get('picker');
  await act(async () => modal.props.onChange(1));

  await app.render([{ testID: 'picker', visible: true, snapPoints: [540, 750], initialSnapIndex: 0 }]);
  await app.frame();
  assert.deepEqual(modal.snaps, [1], 'updating snap points preserves the user-selected expanded stop');

  await app.render([{ testID: 'picker', visible: true, snapPoints: [420], initialSnapIndex: 0 }]);
  await app.frame();
  assert.deepEqual(modal.snaps, [1, 0], 'shrinking to one stop clamps cleanly');

  await app.render([{ testID: 'picker', visible: true, snapPoints: ['62%', '92%'], initialSnapIndex: 1 }]);
  await app.frame();
  assert.deepEqual(modal.snaps, [1, 0, 1], 'changing initialSnapIndex moves to the new opening stop');
});

test('keyboard resize keeps Android tablet dialogs mounted and lifts iPad dialogs above the keyboard', async (t) => {
  const tablet = runtime({ platform: 'android', width: 1280, height: 800, screen: { width: 1280, height: 800 } });
  t.after(() => tablet.cleanup());
  await tablet.render([{ testID: 'editor', visible: true, snapPoints: ['86%'] }]);
  assert.equal(tablet.dialogs().length, 1);
  await tablet.emitKeyboard('keyboardDidShow', { endCoordinates: { height: 340 } });
  await tablet.resize({ height: 460 });
  assert.equal(tablet.dialogs().length, 1, 'an IME height drop does not tear down a tablet dialog into a sheet');
  await tablet.emitKeyboard('keyboardDidHide');

  const ipad = runtime({ platform: 'ios', isPad: true, width: 1024, height: 768 });
  t.after(() => ipad.cleanup());
  await ipad.render([{ testID: 'ipad-editor', visible: true, snapPoints: ['86%'] }]);
  const beforeCard = ipad.root().findByProps({ testID: 'ipad-editor-dialog' });
  const beforeHeight = Object.assign({}, ...[].concat(beforeCard.props.style).flat(Infinity).filter(Boolean)).height;
  await ipad.emitKeyboard('keyboardWillShow', { endCoordinates: { height: 320 } });
  const afterCard = ipad.root().findByProps({ testID: 'ipad-editor-dialog' });
  const afterHeight = Object.assign({}, ...[].concat(afterCard.props.style).flat(Infinity).filter(Boolean)).height;
  assert.ok(afterHeight < beforeHeight, 'iPad dialog shrinks to stay above the keyboard');
});

test('an Android sheet rises above a keyboard drawn over the window and stays there while its content changes', async (t) => {
  const app = runtime({ platform: 'android' });
  t.after(() => app.cleanup());
  await app.render([{ testID: 'import', visible: true, snapPoints: [420] }]);
  await app.frame();
  const modal = app.modals.get('import');
  assert.equal(modal.props.android_keyboardInputMode, 'adjustPan', 'the window never shrinks, so Gorhom has to move the sheet');
  assert.equal(app.keyboard.dismissed, 1, 'a keyboard left open by the page closes before the sheet opens');
  await app.emitKeyboard('keyboardDidShow', { endCoordinates: { screenY: 508, height: 304 } });
  await app.render([{ testID: 'import', visible: true, snapPoints: [460] }]);
  await app.frame();
  assert.deepEqual(modal.snaps, [], 'an error under the field does not drop the sheet behind the keyboard');
  await app.emitKeyboard('keyboardDidHide');
  await app.render([{ testID: 'import', visible: true, snapPoints: [420] }]);
  await app.frame();
  assert.deepEqual(modal.snaps, [0]);
});

test('an Android tablet dialog shrinks to the part of the window above the keyboard', async (t) => {
  const app = runtime({ platform: 'android', width: 1280, height: 800 });
  t.after(() => app.cleanup());
  await app.render([{ testID: 'editor', visible: true, snapPoints: ['86%'] }]);
  const flatten = style => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
  const card = () => app.root().findByProps({ testID: 'editor-dialog' });
  const root = () => app.dialogs()[0].findAllByType('View')[0];
  const before = flatten(card().props.style).height;
  await app.emitKeyboard('keyboardDidShow', { endCoordinates: { screenY: 440, height: 312 } });
  const { height } = flatten(card().props.style);
  const { paddingTop = 24, paddingBottom } = flatten(root().props.style);
  assert.ok(height < before);
  assert.equal(paddingBottom, 360 + 24, 'the card is centred above the keyboard and the navigation bar under it');
  assert.ok(height <= 800 - paddingTop - paddingBottom);
  await app.emitKeyboard('keyboardDidHide');
  assert.equal(flatten(card().props.style).height, before);
});

test('an iPhone sheet scrolls to the focused field when the keyboard shortens it', async (t) => {
  const app = runtime({ platform: 'ios' });
  t.after(() => app.cleanup());
  const scrolls = [];
  const content = {};
  app.nodes.set('form', { getInnerViewRef: () => content, scrollTo: options => scrolls.push(options) });
  const outer = React.createRef();
  const children = React.createElement(app.SheetScrollView, { testID: 'form', ref: outer });
  await app.render([{ testID: 'editor', children }]);
  assert.equal(outer.current, app.nodes.get('form'), 'the caller keeps its own ref');
  const form = () => app.root().findByType('ScrollView').props;
  const layout = height => act(async () => form().onLayout({ nativeEvent: { layout: { height } } }));
  app.keyboard.focused = { measureLayout: (relative, onSuccess) => relative === content && onSuccess(0, 500, 300, 44) };
  await layout(700);
  assert.deepEqual(scrolls, []);
  await layout(340);
  assert.deepEqual(scrolls, [{ y: 220, animated: false }]);
  await act(async () => form().onScroll({ nativeEvent: { contentOffset: { y: 220 } } }));
  await layout(700);
  assert.equal(scrolls.length, 1, 'closing the keyboard leaves the scroll position alone');
});

test('scaled background clears the status bar on every iOS and Android device and switches to a light status bar', async (t) => {
  const devices = [
    { name: 'iPhone Dynamic Island', platform: 'ios', width: 393, height: 852, insets: { top: 59, bottom: 34 }, expectedTop: 59 },
    { name: 'iPhone Notch', platform: 'ios', width: 390, height: 844, insets: { top: 47, bottom: 34 }, expectedTop: 47 },
    { name: 'iPhone SE', platform: 'ios', width: 375, height: 667, insets: { top: 20, bottom: 0 }, expectedTop: 20 },
    { name: 'Android punch-hole', platform: 'android', width: 412, height: 915, insets: { top: 34, bottom: 24 }, expectedTop: 34 },
    { name: 'Android 3-button nav', platform: 'android', width: 412, height: 840, stageHeight: 792, insets: { top: 28, bottom: 0 }, expectedTop: 28 },
    { name: 'Compact web', platform: 'web', width: 390, height: 844, insets: { top: 0, bottom: 0 }, expectedTop: 8 },
  ];

  for (const device of devices) {
    const app = runtime({
      platform: device.platform,
      width: device.width,
      height: device.height,
      insets: device.insets,
    });
    try {
      await app.render([{ testID: 'calendar' }]);
      if (device.stageHeight) {
        const stage = app.root().findAllByType('View').find(node => typeof node.props.onLayout === 'function');
        await act(async () => stage.props.onLayout({ nativeEvent: { layout: { height: device.stageHeight } } }));
      }
      const modal = app.modals.get('calendar');
      modal.props.animatedIndex.value = 0;
      const style = app.style();
      const translateY = style.transform[0].translateY;
      const scale = style.transform[1].scale;
      const effectiveHeight = device.stageHeight || device.height;
      const actualTop = (effectiveHeight * (1 - scale)) / 2 + translateY;
      assert.ok(
        Math.abs(actualTop - device.expectedTop) < 0.01,
        `${device.name}: expected top ${device.expectedTop}, got ${actualTop}`,
      );
      assert.equal(modal.props.topInset - device.expectedTop, 12, `${device.name}: keeps a 12 px stacked peek above the sheet`);
      const statusBars = app.root().findAllByType('StatusBar');
      assert.equal(statusBars.length, device.platform === 'web' ? 0 : 1, `${device.name}: light status bar on native phones`);
      if (statusBars.length) assert.equal(statusBars[0].props.style, 'light');
    } finally {
      await app.cleanup();
    }
  }
});

test('a banner can consume the screen inset without shifting full-window sheets into the status bar', async t => {
  const app = runtime({ platform: 'ios', banner: true, height: 852, insets: { top: 59, bottom: 34 } });
  t.after(() => app.cleanup());
  await app.render([{ testID: 'editor', visible: true, snapPoints: [440, 832] }]);
  const modal = app.modals.get('editor');
  assert.equal(modal.props.topInset, 71);
  assert.deepEqual(modal.props.snapPoints, [440, 781]);
  assert.equal(modal.props.enableOverDrag, false);
});

test('growing snapPoints retries snapToIndex on the next frame if Gorhom detents have not updated yet', async (t) => {
  const app = runtime({ platform: 'ios', width: 393, height: 852, insets: { top: 59, bottom: 34 } });
  t.after(() => app.cleanup());
  await app.render([{ testID: 'editor', visible: true, snapPoints: ['62%', '100%'], initialSnapIndex: 1 }]);
  const modal = app.modals.get('editor');
  assert.equal(modal.props.index, 1, 'a fresh editor opens at the expanded stop');
  await app.render([{ testID: 'editor', visible: true, snapPoints: [364], initialSnapIndex: 0 }]);
  assert.equal(modal.props.index, 0, 'the opening prop clamps when the second stop disappears');
  await app.frame();
  modal.snaps.length = 0;
  let failOnce = true;
  const originalSnap = modal.snapToIndex.bind(modal);
  modal.snapToIndex = (index) => {
    if (failOnce && index > 0) {
      failOnce = false;
      throw new Error("'index' was provided but out of the provided snap points range! expected value to be between -1, 0");
    }
    originalSnap(index);
  };

  await app.render([{ testID: 'editor', visible: true, snapPoints: ['62%', '100%'], initialSnapIndex: 1 }]);
  assert.equal(modal.props.index, 0, 'the opening prop cannot jump ahead of Gorhom’s detents');
  await app.frame();
  assert.deepEqual(modal.snaps, [], 'first frame absorbs the transient Gorhom detents lag');
  await app.frame();
  assert.deepEqual(modal.snaps, [1], 'next frame snaps cleanly once detents reflect the new stop count');
});

test('getSafeBottomPadding clears home indicators and gesture bars without bloating 0-inset devices', () => {
  const { getSafeBottomPadding } = load('src/config/layoutMetrics.js', {});
  assert.equal(getSafeBottomPadding(0, 16, 10), 16, '0-inset devices keep clean base padding');
  assert.equal(getSafeBottomPadding(24, 16, 10), 34, 'Android gesture bar gets 10 px breathing room');
  assert.equal(getSafeBottomPadding(34, 16, 10), 44, 'iPhone Home Indicator gets 10 px breathing room above the 34 px safe zone');
  assert.equal(getSafeBottomPadding(48, 16, 10), 58, 'Android 3-button nav bar stays clear');
  assert.equal(getSafeBottomPadding(34, 20, 16), 50, 'scrollable lists rest comfortably above the safe zone');
});

test('a sheet opens high enough for content that fits within the phone safe area', () => {
  const { getFittedSheetSnapPoints } = load('src/config/layoutMetrics.js', {});
  const size = { windowHeight: 844, topInset: 48 };
  assert.deepEqual(getFittedSheetSnapPoints({ ...size, contentHeight: 640, alwaysExpandable: true }), {
    snapPoints: [640, 784], initialSnapIndex: 0,
  });
  assert.deepEqual(getFittedSheetSnapPoints({ ...size, contentHeight: 763.2, alwaysExpandable: true }), {
    snapPoints: [764], initialSnapIndex: 0,
  });
  assert.deepEqual(getFittedSheetSnapPoints({ ...size, contentHeight: 900, initialMaxRatio: 1 }), {
    snapPoints: [784], initialSnapIndex: 0,
  });
  assert.deepEqual(getFittedSheetSnapPoints({ windowHeight: 240, topInset: 24, contentHeight: 500 }), {
    snapPoints: [204], initialSnapIndex: 0,
  });
});
