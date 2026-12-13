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

function load(relative, mocks = {}) {
  const filename = path.resolve(root, relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (name in mocks) return mocks[name];
    if (!name.startsWith('.')) return original(name);
    const target = path.resolve(path.dirname(filename), name);
    const resolved = [target, target + '.js', target + '.jsx'].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
    return load(path.relative(root, resolved), mocks);
  };
  if (!compiled.has(filename)) compiled.set(filename, babel.transformFileSync(filename).code);
  mod._compile(compiled.get(filename), filename);
  return mod.exports;
}

const themes = load('src/config/themes.js').default;
const { SURFACE } = load('src/config/uiTokens.js');
const presentationModule = load('src/layouts/SettingsPresentationContext.js');
const colors = themes.getColors('light', 'blue');
const flat = style => Object.assign({}, ...[].concat(style).flat(Infinity).filter(Boolean));

// The shared dialog pieces are mocked as plain hosts, so the tests read what the settings code asks of them.
const dialogSurface = {
  __esModule: true,
  default: props => React.createElement('DialogCard', props),
  DIALOG_WINDOW_MARGIN: 24,
  DialogScrim: 'Scrim',
  getDialogMotionStyle: (progress, reduceMotion) => ({ motion: progress, reduced: reduceMotion }),
};

function animatedNative(timings, os = 'web') {
  class Value {
    constructor(value) { this.value = value; this.sets = []; }
    setValue(value) { this.value = value; this.sets.push(value); }
    stopAnimation() {}
  }
  return {
    Animated: {
      View: 'AnimatedView',
      ScrollView: 'Scroll',
      Value,
      event: () => () => {},
      timing: (value, config) => ({ start() { timings.push({ value, ...config }); }, stop() {} }),
    },
    Easing: { bezier: () => value => value },
    KeyboardAvoidingView: 'Keyboard',
    Modal: 'Modal',
    Platform: { OS: os },
    Pressable: 'Pressable',
    ScrollView: 'ScrollView',
    StyleSheet: { create: styles => styles, absoluteFill: {}, hairlineWidth: 1 },
    Text: 'Text',
    View: 'View',
    useWindowDimensions: () => ({ width: 1400, height: 900 }),
  };
}

async function mountLayer(t, initial = {}) {
  const timings = [];
  const closed = [];
  const env = {
    windowClass: 'large', focused: true, mounted: true, reduceMotion: false, embedded: true, route: 'Theme', ...initial,
  };
  const progress = { progress: true };
  const navigation = {
    getState: () => ({ key: 'tabs', history: [] }),
    dispatch: action => closed.push(action),
    navigate: name => closed.push(name),
  };
  const Layer = load('src/pages/Settings/SettingsLayer.jsx', {
    'react-native': animatedNative(timings, env.platform || 'ios'),
    '@react-navigation/native': {
      CommonActions: { goBack: () => ({ type: 'GO_BACK' }) },
      useIsFocused: () => env.focused,
      useNavigationState: select => select({ routes: [{ key: 'settings', state: { index: 0, routes: [{ name: env.route }] } }] }),
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
    'phosphor-react-native': { CaretLeft: 'CaretLeft' },
    '../../hooks/useReducedMotionPreference': () => env.reduceMotion,
    '../../hooks/usePresence': () => ({ mounted: env.mounted, closing: !env.focused, progress }),
    '../../hooks/useWindowClass': () => ({ windowClass: env.windowClass }),
    '../../context/AppDialogContext': { useIsAppDialogVisible: () => false },
    '../../context/AttachmentImagePreviewContext': { useAttachmentImagePreview: () => ({ isImagePreviewOpen: false }) },
    '../../context/BottomSheetPresentationContext': { useBottomSheetPresentation: () => ({ hasPresentedSheets: false }) },
    '../../context/ScheduleProvider': { useScheduleLayout: () => ({ tabBarHeight: 0 }) },
    '../../components/ui/AppButton': 'AppButton',
    '../../components/ui/CloseButton': 'CloseButton',
    '../../components/ui/DialogCard': dialogSurface,
    '../../components/ui/MenuItem': 'MenuItem',
    '../../components/ui/MorphingLoader': 'Loader',
    '../../components/ui/SectionLabel': 'Section',
    '../../utils/i18n': { t: key => key },
    './components/UnsavedChangesBar': 'Bar',
    './useSettingsSections': () => ({
      sections: [{ title: 'General', data: [{ screen: 'Theme', label: 'Theme', icon: 'Icon' }] }],
      isLoggingOut: false, themeColors: colors, lang: 'en',
    }),
  }).default;
  const element = () => React.createElement(Layer, {
    navigation, route: { key: 'settings' }, screenProps: {}, themeColors: colors, embedded: env.embedded,
  }, React.createElement('Page'));
  let tree;
  await act(async () => { tree = create(element()); });
  t.after(async () => act(async () => tree.unmount()));
  return {
    tree, timings, closed, progress,
    async update(next) { Object.assign(env, next); await act(async () => tree.update(element())); },
  };
}

test('the settings dialog sits on the shared surface with the shared scrim and motion', async t => {
  const ui = await mountLayer(t);
  const modal = ui.tree.root.findByType('Modal');
  assert.equal(modal.props.visible, true);
  assert.equal(modal.props.animationType, 'none', 'the card animates itself, so the Modal must not fade too');
  const scrim = ui.tree.root.findByType('Scrim');
  assert.equal(scrim.props.color, colors.scrimColor);
  assert.equal(scrim.props.progress, ui.progress);
  const card = ui.tree.root.findByType('DialogCard');
  assert.equal(card.props.surface, true);
  assert.equal(card.props.dataSet.planitSettings, 'true');
  const style = flat(card.props.style);
  assert.equal(style.backgroundColor, colors.backgroundColor);
  assert.equal(style.borderColor, colors.borderColor);
  assert.equal(style.motion, ui.progress);
  assert.equal(style.borderRadius, undefined, 'the radius, border width, shadow and height cap come from the surface');
  assert.equal(style.boxShadow, undefined);
  assert.equal(style.maxHeight, undefined);
  assert.equal(ui.tree.root.findAllByType('CloseButton').length, 1);
  await act(async () => scrim.props.onPress());
  assert.deepEqual(ui.closed, ['ScheduleTab']);
});

test('the dialog stays mounted until the exit motion ends and follows reduced motion', async t => {
  const ui = await mountLayer(t);
  await ui.update({ focused: false, mounted: true });
  assert.equal(ui.tree.root.findByType('Modal').props.visible, true);
  await ui.update({ mounted: false });
  assert.equal(ui.tree.root.findByType('Modal').props.visible, false);
  await ui.update({ focused: true, mounted: true, reduceMotion: true });
  assert.equal(flat(ui.tree.root.findByType('DialogCard').props.style).reduced, true);
});

test('narrower windows show the settings as a page without a dialog', async t => {
  const ui = await mountLayer(t, { windowClass: 'medium' });
  assert.equal(ui.tree.root.findAllByType('Modal').length, 0);
  const page = ui.tree.root.findByType('DialogCard');
  assert.equal(page.props.surface, false);
  assert.equal(page.props.wide, false);
  assert.equal(page.props.dataSet, undefined);
  assert.equal(ui.tree.root.findAllByType('Page').length, 1);
  assert.equal(ui.tree.root.findAllByType('MenuItem').length, 1);
  assert.equal(ui.tree.root.findAllByType('Bar').length, 0, 'narrow settings omit the unsaved-changes bar');
});

test('on web Escape closes Settings only after the native time picker dialog closes', async t => {
  const originalDocument = global.document;
  let keydown;
  let pickerOpen = true;
  global.document = {
    addEventListener(type, listener) { if (type === 'keydown') keydown = listener; },
    removeEventListener() {},
    querySelector(selector) { return selector === 'dialog[open]' && pickerOpen ? {} : null; },
  };
  const ui = await mountLayer(t, { platform: 'web' });
  t.after(() => { global.document = originalDocument; });
  const escape = { key: 'Escape', preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
  await act(async () => keydown(escape));
  assert.equal(escape.defaultPrevented, undefined);
  assert.deepEqual(ui.closed, []);
  pickerOpen = false;
  await act(async () => keydown(escape));
  assert.equal(escape.defaultPrevented, true);
  assert.deepEqual(ui.closed, ['ScheduleTab']);
});

test('switching sections fades the new page in once, never for the account forms', async t => {
  const ui = await mountLayer(t);
  assert.equal(ui.timings.length, 0, 'the first page does not fade');
  await ui.update({ route: 'Language' });
  assert.equal(ui.timings.length, 1);
  assert.equal(ui.timings[0].toValue, 1);
  assert.equal(ui.timings[0].duration, 120);
  assert.deepEqual(ui.timings[0].value.sets, [0]);
  await ui.update({ route: 'AccountSettings' });
  assert.equal(ui.timings.length, 2);
  await ui.update({ route: 'ChangeName' });
  await ui.update({ route: 'AccountSettings' });
  assert.equal(ui.timings.length, 2, 'opening and closing a form leaves the page alone');
  await ui.update({ route: 'ChangePassword' });
  await ui.update({ route: 'ChangeEmail' });
  assert.equal(ui.timings.length, 2);
  await ui.update({ route: 'Theme', reduceMotion: true });
  assert.equal(ui.timings.length, 2, 'reduced motion switches instantly');
});

async function mountScreenLayout(t, initial = {}) {
  const env = { focused: true, mounted: true, embedded: true, route: 'ChangeName', reduceMotion: false, ...initial };
  const calls = [];
  const progress = { progress: true };
  const navigation = { popTo: name => calls.push(['popTo', name]), canGoBack: () => true, goBack() {} };
  const Layout = load('src/layouts/SettingsScreenLayout.jsx', {
    'react-native': { ...animatedNative([]), useColorScheme: () => env.systemScheme || 'light' },
    'expo-status-bar': { StatusBar: 'StatusBar' },
    '@react-navigation/native': { useIsFocused: () => env.focused, useNavigation: () => navigation, useRoute: () => ({ name: env.route }) },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    '../context/ScheduleProvider': { useScheduleData: () => ({ global: { theme: ['system', 'blue'] }, lang: 'en' }), useScheduleLayout: () => ({ tabBarHeight: 0 }) },
    '../components/ui/SettingsHeader': props => React.createElement('Header', props),
    '../components/ui/EdgeGradientScrim': { __esModule: true, default: 'EdgeGradientScrim', HEADER_FADE_EXTENT: 48 },
    '../components/ui/DialogCard': dialogSurface,
    '../navigation/navigationMetrics': { usesFloatingBottomNavigation: () => false },
    '../hooks/useReducedMotionPreference': () => env.reduceMotion,
    '../hooks/usePresence': () => ({ mounted: env.mounted, progress }),
    '../hooks/useSettingsScreenEnter': () => ({}),
    './SettingsPresentationContext': { ...presentationModule, useSettingsPresentation: () => ({ embedded: env.embedded }) },
  }).default;
  const element = () => React.createElement(Layout, null, React.createElement('Form'));
  let tree;
  await act(async () => { tree = create(element()); });
  t.after(async () => act(async () => tree.unmount()));
  return {
    tree, calls, progress,
    async update(next) { Object.assign(env, next); await act(async () => tree.update(element())); },
  };
}

test('settings status bar follows the resolved system appearance', async t => {
  const ui = await mountScreenLayout(t, { embedded: false, systemScheme: 'light' });
  assert.equal(ui.tree.root.findByType('StatusBar').props.style, 'dark');
  await ui.update({ systemScheme: 'dark' });
  assert.equal(ui.tree.root.findByType('StatusBar').props.style, 'light');
});

test('an account form opens on the shared dialog surface without a second scrim', async t => {
  const ui = await mountScreenLayout(t);
  const modal = ui.tree.root.findByType('Modal');
  assert.equal(modal.props.visible, true);
  assert.equal(modal.props.animationType, 'none');
  assert.equal(ui.tree.root.findAllByType('Scrim').length, 0, 'the settings dialog underneath already dims the app');
  const card = ui.tree.root.findByType('DialogCard');
  assert.equal(card.props.surface, true);
  assert.equal(card.props.wide, false);
  const style = flat(card.props.style);
  assert.equal(style.maxWidth, SURFACE.dialogWidth.md);
  assert.equal(style.maxWidth, 560);
  assert.equal(style.width, '100%');
  assert.equal(style.motion, ui.progress);
  assert.equal(style.backgroundColor, colors.backgroundColor);
  assert.equal(style.borderColor, colors.borderColor);
  assert.equal(style.borderRadius, undefined);
  assert.equal(ui.tree.root.findAllByType('Form').length, 1);
  assert.equal(ui.tree.root.findByType('Header').props.onBack !== undefined, true);
  await act(async () => modal.props.onRequestClose());
  await act(async () => ui.tree.root.findByType('Header').props.onBack());
  assert.deepEqual(ui.calls, [['popTo', 'AccountSettings'], ['popTo', 'AccountSettings']]);
});

test('the form dialog stays mounted through its exit motion', async t => {
  const ui = await mountScreenLayout(t);
  await ui.update({ mounted: false });
  assert.equal(ui.tree.root.findByType('Modal').props.visible, false);
});

test('other settings pages and phones keep their layout without a dialog', async t => {
  const page = await mountScreenLayout(t, { route: 'Theme' });
  assert.equal(page.tree.root.findAllByType('Modal').length, 0);
  assert.equal(page.tree.root.findAllByType('Form').length, 1);
  const phone = await mountScreenLayout(t, { embedded: false });
  assert.equal(phone.tree.root.findAllByType('Modal').length, 0, 'narrow screens show the form as a full page');
  assert.equal(phone.tree.root.findAllByType('Scrim').length, 0);
  assert.equal(phone.tree.root.findByType('Header').props.onBack, undefined);
});

async function mountHeader(t, props = {}, navigationOverrides = {}) {
  const calls = [];
  const navigation = { canGoBack: () => true, goBack: () => calls.push('goBack'), ...navigationOverrides };
  const native = animatedNative([]);
  const Header = load('src/components/ui/SettingsHeader.jsx', {
    'react-native': {
      ...native,
      TouchableOpacity: 'Touchable',
      Animated: { ...native.Animated, Text: 'AnimatedText', multiply: first => first, add: first => first },
    },
    '@react-navigation/native': { useNavigation: () => navigation },
    'phosphor-react-native': { CaretLeft: 'CaretLeft' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0 }) },
    './AppBlur': 'Blur',
    './AppButton': 'AppButton',
    './AppGlass': 'AppGlass',
    './AppToolbar': props => React.createElement('Toolbar', props, props.left, props.right),
    './EdgeGradientScrim': { __esModule: true, default: 'EdgeGradientScrim', HEADER_FADE_EXTENT: 48 },
    '../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'en' }) },
    '../../hooks/useAppTheme': () => ({ colors }),
    '../../utils/haptics': { triggerHaptic: name => calls.push(name) },
    '../../hooks/useReducedMotionPreference': () => false,
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Header, { embedded: true, title: 'Theme', ...props })); });
  t.after(async () => act(async () => tree.unmount()));
  return { tree, calls, toolbar: () => tree.root.findByType('Toolbar') };
}

test('the embedded page header is the shared toolbar with a labelled back button', async t => {
  const right = React.createElement('Save');
  const ui = await mountHeader(t, { parentTitle: 'Account', contentMaxWidth: 720, rightButton: right, onBack: undefined });
  const toolbar = ui.toolbar();
  assert.equal(toolbar.props.title, 'Theme');
  assert.equal(toolbar.props.right, right);
  assert.equal(ui.tree.root.findAllByType('Save').length, 1);
  const style = flat(toolbar.props.style);
  assert.equal(style.maxWidth, 720);
  assert.equal(style.width, '100%');
  assert.equal(style.borderBottomWidth, 0, 'the line under the bar spans the page, so the bar draws none');
  const back = ui.tree.root.findByType('AppButton');
  assert.equal(back.props.variant, 'ghost');
  assert.equal(back.props.label, 'Account');
  assert.equal(back.props.accessibilityLabel, 'Back');
  await act(async () => back.props.onPress());
  assert.deepEqual(ui.calls, ['navigateBack', 'goBack']);
});

test('the back button runs a page override and is hidden at the top of a section', async t => {
  const calls = [];
  const custom = await mountHeader(t, { parentTitle: 'Schedules', onBack: () => calls.push('custom') });
  await act(async () => custom.tree.root.findByType('AppButton').props.onPress());
  assert.deepEqual(calls, ['custom']);
  assert.deepEqual(custom.calls, ['navigateBack']);
  const root = await mountHeader(t, {});
  assert.equal(root.toolbar().props.left, undefined);
  assert.equal(root.tree.root.findAllByType('AppButton').length, 0);
  const first = await mountHeader(t, { parentTitle: 'Account' }, { canGoBack: () => false });
  assert.equal(first.toolbar().props.left, undefined);
  const withoutWidth = await mountHeader(t, { contentMaxWidth: undefined });
  assert.equal(flat(withoutWidth.toolbar().props.style).maxWidth, undefined);
});

test('the phone header keeps its title symmetrically centered regardless of left or right controls', async t => {
  const ui = await mountHeader(t, { embedded: false, title: 'About PlanIt', rightButton: undefined });
  const titleContainer = () => ui.tree.root.findAllByType('View').find(node => node.props.pointerEvents === 'none');
  const styleBefore = flat(titleContainer().props.style);
  assert.equal(styleBefore.position, 'absolute');
  assert.equal(styleBefore.left, styleBefore.right, 'back-only header balances left and right insets');
  assert.equal(styleBefore.left, 56);

  const right = React.createElement('Save');
  const withWideRight = await mountHeader(t, { embedded: false, title: 'Schedule', rightButton: right });
  const slots = withWideRight.tree.root.findAllByType('View').filter(node => typeof node.props.onLayout === 'function');
  assert.equal(slots.length, 2);
  await act(async () => slots[1].props.onLayout({ nativeEvent: { layout: { width: 92 } } }));
  const wideTitle = withWideRight.tree.root.findAllByType('View').find(node => node.props.pointerEvents === 'none');
  const wideStyle = flat(wideTitle.props.style);
  assert.equal(wideStyle.left, wideStyle.right, 'a wider right action keeps the title centered without overlap');
  assert.equal(wideStyle.left, 104);
});
