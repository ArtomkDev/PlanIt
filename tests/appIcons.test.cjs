const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');
const { APP_ICONS, APP_ICON_PACKS } = require('../src/config/appIcons.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;
global.__DEV__ = false;

function load(file, mocks) {
  const filename = require.resolve(file);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.require = name => {
    if (name.endsWith('/appIconPreviews')) return load('../src/config/appIconPreviews.js', mocks);
    if (name === './orbitIconVectors') return load('../src/config/orbitIconVectors.js', {});
    if (name === './orbitIconPreviews') {
      const native = ['ios', 'android'].includes(mocks['react-native']?.Platform.OS);
      return load(`../src/config/orbitIconPreviews${native ? '.native' : ''}.js`, {});
    }
    if (name.endsWith('/appIcons.cjs')) return { APP_ICONS, APP_ICON_PACKS };
    if (/\.(png|svg)$/.test(name)) return require.resolve(path.resolve(path.dirname(filename), name));
    assert.ok(name in mocks, name);
    return mocks[name];
  };
  mod._compile(babel.transformFileSync(filename, {
    configFile: false, babelrc: false,
    plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
  }).code, filename);
  return mod.exports;
}

function setup(os, enabled = true, moduleName = 'ExpoAlternateAppIcons', nativeApplicationVersion = '0.3.2') {
  let active = null;
  const listeners = new Set();
  const calls = [];
  const errors = [];
  const appState = {
    currentState: 'active',
    addEventListener(event, listener) {
      assert.equal(event, 'change');
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
  };
  const native = {
    supportsAlternateIcons: true,
    getAppIconName: () => active,
    setAlternateAppIcon: async name => {
      calls.push(name);
      active = name;
    },
  };
  const service = load('../src/services/appIconService.js', {
    expo: { requireOptionalNativeModule(name) {
      if (name === 'ExpoApplication') return { nativeApplicationVersion };
      return enabled && name === moduleName ? native : null;
    } },
    'react-native': { Platform: { OS: os }, AppState: appState },
    '../utils/analytics/crashlytics': { logCrashlyticsError: (error, context) => errors.push({ error, context }) },
  });
  return { service, calls, listeners, native, errors, appState, change: state => Promise.all([...listeners].map(fn => fn(state))) };
}

function loadScreen({
  os,
  service,
  dialog,
  colorScheme = 'light',
  accent = 'blue',
  dimensions = { width: 390, height: 844, fontScale: 1 },
  lang = 'uk',
  access = { isPremium: false },
  user = null,
  isOnline = true,
  taskAssistantEnabled = true,
  requestTaskAssistant,
  reduceMotion = false,
  isFocused = true,
  dismissSheet = onClose => onClose(),
  usePreventRemove = () => {},
  appState = { currentState: 'active', addEventListener() {} },
  animSpy = null,
  motionModule = null,
  visiblePacks = APP_ICON_PACKS,
}) {
  const locale = require('../src/locales/' + lang + '.js').default;
  const colors = require('../src/config/themes.js').default.getColors(colorScheme, accent);
  const useAppTheme = () => ({ colorScheme, colors });
  const IconMock = name => props => React.createElement(name, props);
  const absoluteFill = { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 };
  class MockAnimatedValue {
    constructor(initial) {
      this.value = initial;
    }
    setValue(next) {
      this.value = next;
    }
    stopAnimation(callback) {
      callback(this.value);
    }
    interpolate(config) {
      for (let i = 1; i < config.inputRange.length; i += 1) {
        assert.ok(
          config.inputRange[i] > config.inputRange[i - 1],
          `Non-monotonic inputRange: ${JSON.stringify(config.inputRange)}`,
        );
      }
      return { ...config, value: this };
    }
  }
  const reactNativeMock = {
    useWindowDimensions: () => dimensions,
    AppState: appState,
    Animated: {
      View: 'AnimatedView',
      Value: MockAnimatedValue,
      timing: (value, config) => {
        const timing = {
          value, config,
          start: callback => { timing.complete = callback; },
          stop: () => timing.complete?.({ finished: false }),
        };
        animSpy?.timings.push(timing);
        return timing;
      },
      spring: (value, config) => {
        animSpy?.springs.push({ value, config });
        return { value, config, start: () => {} };
      },
      parallel: animations => ({
        start: () => animSpy?.parallels.push(animations),
      }),
      loop: animation => ({
        start: () => animSpy?.starts.push(animation),
        stop: () => animSpy?.stops.push(animation),
      }),
    },
    Easing: { linear: 'linear' },
    Image: 'Image', Platform: { OS: os }, Pressable: 'Pressable', Text: 'Text',
    View: 'View', StyleSheet: {
      create: styles => styles, hairlineWidth: 1, absoluteFill,
      flatten: style => Object.assign({}, ...[style].flat()),
    },
  };
  const uiTokensMock = {
    CONTROL_HEIGHT: { md: 44 },
    PRESSED_OPACITY: 0.72,
    RADIUS: { card: 14, surface: 18, pill: 999 },
    SHADOW: { raised: { web: 'none', native: {} } },
    SPACE: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 },
    TYPE: { title: {}, subtitle: {}, section: {} },
  };
  const phosphorMock = {
    CalendarDots: IconMock('CalendarDots'),
    CheckSquare: IconMock('CheckSquare'),
    Cloud: IconMock('Cloud'),
    Prohibit: IconMock('Prohibit'),
    Timer: IconMock('Timer'),
    Check: IconMock('Check'),
    LockSimple: IconMock('LockSimple'),
    CompassTool: IconMock('CompassTool'),
    Drop: IconMock('Drop'),
    FlowerLotus: IconMock('FlowerLotus'),
    Mountains: IconMock('Mountains'),
    Moon: IconMock('Moon'),
    Palette: IconMock('Palette'),
    Planet: IconMock('Planet'),
    Snowflake: IconMock('Snowflake'),
    Sparkle: IconMock('Sparkle'),
    StarFour: IconMock('StarFour'),
    Sun: IconMock('Sun'),
  };
  const svgMock = {
    __esModule: true,
    default: 'Svg',
    Circle: 'Circle',
    Ellipse: 'Ellipse',
    G: 'G',
    Defs: 'Defs',
    Line: 'Line',
    LinearGradient: 'SvgLinearGradient',
    RadialGradient: 'SvgRadialGradient',
    Path: 'Path',
    Stop: 'Stop',
  };
  const motion = load('../src/pages/Settings/ambientMotion.native.js', {
    react: React,
    expo: {
      requireOptionalNativeModule: name => name === 'PlanItIconMotion' ? motionModule : null,
      requireNativeView: name => {
        assert.equal(name, 'PlanItIconMotion');
        return 'MotionView';
      },
    },
    'react-native': reactNativeMock,
  });
  const ambientClocks = load('../src/pages/Settings/useAmbientClocks.js', {
    react: React, 'react-native': reactNativeMock, './ambientMotion': motion,
  });
  const iconPackShowcase = load('../src/pages/Settings/components/preferences/IconPackShowcase.jsx', {
    react: React,
    '../../ambientMotion': motion,
    '../../useAmbientClocks': ambientClocks,
    'react-native': reactNativeMock,
    'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
    'phosphor-react-native': phosphorMock,
    'react-native-svg': svgMock,
    '../../../../config/uiTokens': uiTokensMock,
  });
  const gemstoneShowcase = load('../src/pages/Settings/components/preferences/GemstoneShowcase.jsx', {
    react: React,
    '../../ambientMotion': motion,
    '../../useAmbientClocks': ambientClocks,
    'react-native': reactNativeMock,
    'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
    'react-native-svg': svgMock,
    './IconPackShowcase': iconPackShowcase,
  });
  const glassShowcase = load('../src/pages/Settings/components/preferences/LiquidGlassShowcase.jsx', {
    react: React,
    '../../ambientMotion': motion,
    '../../useAmbientClocks': ambientClocks,
    'react-native': reactNativeMock,
    'react-native-svg': svgMock,
    './IconPackShowcase': iconPackShowcase,
  });
  const microworldsShowcase = load('../src/pages/Settings/components/preferences/MicroworldsShowcase.jsx', {
    react: React,
    '../../ambientMotion': motion,
    '../../useAmbientClocks': ambientClocks,
    'react-native': reactNativeMock,
    'react-native-svg': svgMock,
    './IconPackShowcase': iconPackShowcase,
  });
  const BottomSheet = React.forwardRef(({ header, headerBackground, children, ...props }, ref) => {
    React.useImperativeHandle(ref, () => ({ close: () => dismissSheet(props.onClose) }));
    return props.visible && React.createElement('BottomSheet', props, headerBackground, header, children);
  });
  const orbitIconSheet = load('../src/pages/Settings/components/preferences/OrbitIconSheet.jsx', {
    'expo-image': { Image: 'Image' },
    react: React,
    'react-native': reactNativeMock,
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 44, bottom: 34 }) },
    'react-native-svg': svgMock,
    'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
    'phosphor-react-native': phosphorMock,
    '../../../../components/ui/AppButton': 'Button',
    '../../../../components/ui/BottomSheet': { __esModule: true, default: BottomSheet, SheetScrollView: 'SheetScrollView' },
    '../../../../components/ui/CloseButton': 'CloseButton',
    '../../../../hooks/useAppTheme': useAppTheme,
    '../../AccountAccessContext': { useAccountAccess: () => access },
    '../../../../context/ScheduleProvider': { useScheduleData: () => ({ user }), useScheduleSync: () => ({ isOnline }) },
    '../../../../services/taskAssistantService': {
      COMMAND_LIMITS: require('../functions/src/taskAssistantContract.cjs').COMMAND_LIMITS,
      taskAssistantEnabled, requestTaskAssistant,
    },
    '../../../../config/layoutMetrics': require('../src/config/layoutMetrics.js'),
    '../../../../config/uiTokens': require('../src/config/uiTokens.js'),
    '../../../../context/BottomSheetPresentationContext': { useBottomSheetPresentation: () => ({ usesDialogs: false }) },
    '../../../../utils/i18n': require('../src/utils/i18n.js'),
  });
  const winterShowcase = load('../src/pages/Settings/components/preferences/WinterIconShowcase.jsx', {
    react: React,
    '../../ambientMotion': motion,
    '../../useAmbientClocks': ambientClocks,
    'react-native': reactNativeMock,
    'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
    'phosphor-react-native': phosphorMock,
    'react-native-svg': svgMock,
    '../../../../config/uiTokens': uiTokensMock,
    './IconPackShowcase': iconPackShowcase,
    '../../../../config/themes': require('../src/config/themes.js'),
  });

  function Layout({ children, listProps }) {
    const { data, renderItem, keyExtractor, onViewableItemsChanged, ListFooterComponent } = listProps;
    React.useEffect(() => {
      const visible = data.filter(row => row.some(pack => visiblePacks.includes(pack)));
      onViewableItemsChanged?.({ viewableItems: visible.map(item => ({ item })) });
    }, [data, onViewableItemsChanged]);
    return React.createElement('Layout', { listProps }, children,
      data.map((item, index) => React.cloneElement(renderItem({ item, index }), { key: keyExtractor(item) })),
      ListFooterComponent);
  }

  return load('../src/pages/Settings/components/preferences/AppIconSettings.jsx', {
    'expo-image': { Image: 'Image' },
    react: React,
    'react-native': reactNativeMock,
    '@react-navigation/native': { useIsFocused: () => isFocused, usePreventRemove },
    'react-native-screens': { FullWindowOverlay: 'FullWindowOverlay' },
    'expo-linear-gradient': {
      LinearGradient: 'LinearGradient',
    },
    'phosphor-react-native': phosphorMock,
    '../../ambientMotion': motion,
    '../../useAmbientClocks': ambientClocks,
    './IconPackShowcase': iconPackShowcase,
    './GemstoneShowcase': gemstoneShowcase,
    './LiquidGlassShowcase': glassShowcase,
    './MicroworldsShowcase': microworldsShowcase,
    './OrbitIconSheet': orbitIconSheet,
    './WinterIconShowcase': winterShowcase,
    '../../../../layouts/SettingsScreenLayout': Layout,
    '../../../../components/ui/AppGlass': 'AppGlass',
    '../../../../components/ui/BlymLoader': 'BlymLoader',
    '../../AccountAccessContext': { useAccountAccess: () => access },
    '../../../../components/ui/SelectionButton': 'SelectionButton',
    '../../../../components/ui/TabSwitcher': 'TabSwitcher',
    '../../../../context/ScheduleProvider': { useScheduleData: () => ({ lang }) },
    '../../../../context/AppDialogContext': { useAppDialog: () => dialog },
    '../../../../hooks/useAppTheme': useAppTheme,
    '../../../../hooks/useReducedMotionPreference': () => reduceMotion,
    '../../../../config/uiTokens': uiTokensMock,
    '../../../../services/appIconService': service,
    '../../../../utils/haptics': { triggerHaptic() {} },
    '../../../../utils/i18n': { t: key => key.split('.').reduce((item, segment) => item[segment], locale) },
  }).default;
}

test('web keeps the picker, sidebar and tab in sync across reloads, theme and Orbit changes', async t => {
  const stored = new Map();
  const events = new Map();
  const link = { href: '/favicon.ico', rel: 'icon' };
  const previous = { window: global.window, document: global.document };
  global.window = {
    localStorage: { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) },
    addEventListener: (name, listener) => events.set(name, listener),
    removeEventListener: (name, listener) => { if (events.get(name) === listener) events.delete(name); },
  };
  global.document = { querySelector: selector => selector === 'link[rel="icon"]' ? link : null };
  t.after(() => Object.assign(global, previous));

  const service = load('../src/services/appIconService.web.js', {});
  assert.equal(service.supportsAppIcons, true);
  await assert.rejects(service.setAppIcon('missing', true), /Unavailable/);
  await assert.rejects(service.setAppIcon('jade'), /Unavailable/);
  await service.setAppIcon('ivory');
  const access = { isPremium: false };
  const restored = load('../src/services/appIconService.web.js', {});
  const useWebAppIcon = load('../src/hooks/useWebAppIcon.js', {
    react: React,
    'expo-asset': { Asset: { fromModule: source => ({ uri: path.basename(source) }) } },
    '../services/appIconService': restored,
    '../pages/Settings/AccountAccessContext': { useAccountAccess: () => access },
  });
  const alerts = [];
  const Screen = loadScreen({ os: 'web', service: restored, access, colorScheme: 'dark',
    dialog: { alert: options => alerts.push(options) }, reduceMotion: true });
  function App({ scheme }) {
    const uri = useWebAppIcon.default(scheme);
    return React.createElement('Sidebar', { uri }, React.createElement(Screen));
  }
  const render = scheme => React.createElement(App, { scheme });
  let tree;
  await act(async () => { tree = create(render('light')); });
  const tile = id => tree.root.findByProps({ testID: 'app-icon-' + id });
  const check = (id, image) => {
    assert.equal(tile(id).props.accessibilityState.checked, true);
    assert.equal(tree.root.findByType('Sidebar').props.uri, image);
    assert.equal(link.href, id === 'classic' ? '/favicon.ico' : image);
  };
  check('ivory', 'ivory.png');
  await act(async () => tree.update(render('dark')));
  check('ivory', 'ivory-dark.png');
  assert.equal(path.basename(tree.root.findByProps({ testID: 'app-icon-hero-preview' }).props.source), 'ivory-dark.png');
  await act(async () => tile('sunset').props.onPress());
  check('sunset', 'sunset.png');
  await act(async () => tile('jade').props.onPress());
  check('sunset', 'sunset.png');
  access.isPremium = true;
  await act(async () => tree.update(render('dark')));
  await act(async () => tile('jade').props.onPress());
  check('jade', 'jade-dark.svg');
  access.isPremium = false;
  await act(async () => tree.update(render('dark')));
  check('jade', 'jade-dark.svg');
  assert.equal(load('../src/services/appIconService.web.js', {}).getAppIconId(), 'jade');
  await assert.rejects(restored.setAppIcon('sapphire'), /Unavailable/);
  await act(async () => tile('ivory').props.onPress());
  check('ivory', 'ivory-dark.png');
  await assert.rejects(restored.setAppIcon('jade'), /Unavailable/);
  check('ivory', 'ivory-dark.png');
  const [key] = stored.keys();
  stored.set(key, 'neon');
  await act(async () => events.get('storage')({ key }));
  check('neon', 'neon.png');
  stored.clear();
  await act(async () => events.get('storage')({ key: null }));
  check('classic', 'classic.png');
  window.localStorage.setItem = () => { throw new Error('Storage blocked'); };
  await act(async () => tile('sunset').props.onPress());
  assert.equal(alerts[0].message, require('../src/locales/uk.js').default.settings.app_icon_screen.error);
  check('classic', 'classic.png');
  await act(async () => tree.unmount());
  assert.equal(events.size, 0);
});

test('Expo links one app icon module per platform and keeps the Android launcher library', () => {
  const cli = require.resolve('expo-modules-autolinking/bin/expo-modules-autolinking');
  const icons = platform => JSON.parse(execFileSync(process.execPath, [cli, 'resolve', '--platform', platform, '--json'], {
    cwd: path.join(__dirname, '..'), encoding: 'utf8',
  })).modules.filter(item => ['planit-app-icon', 'expo-alternate-app-icons'].includes(item.packageName));
  const apple = icons('apple');
  assert.deepEqual(apple.map(item => item.packageName), ['planit-app-icon']);
  assert.equal(apple[0].modules[0].class, 'PlanItAppIconModule');
  assert.deepEqual(icons('android').map(item => item.packageName), ['expo-alternate-app-icons']);
});

test('old iOS clients cannot submit unregistered Orbit icons from Metro to UIKit', async () => {
  const legacy = setup('ios', true, 'ExpoAlternateAppIcons', '0.3.0');
  for (const icon of APP_ICONS.filter(icon => icon.premium)) {
    await assert.rejects(legacy.service.setAppIcon(icon.id, true), { code: 'ERR_ICON_MISSING' });
  }
  await legacy.service.setAppIcon('sunset');
  assert.deepEqual(legacy.calls, ['Sunset']);
  const updated = setup('ios', true, 'PlanItAppIcon', '0.3.0');
  await updated.service.setAppIcon('jade', true);
  assert.deepEqual(updated.calls, ['Jade']);
});

test('iOS does not issue another system alert while a request is pending or the new name is propagating', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { service, native, calls } = setup('ios', true, 'PlanItAppIcon');
  const apply = native.setAlternateAppIcon;
  let finish;
  let requests = 0;
  native.setAlternateAppIcon = name => new Promise(resolve => {
    requests++;
    finish = () => {
      resolve();
      setTimeout(() => apply(name), 950);
    };
  });
  const switching = service.setAppIcon('jade', true);
  await assert.rejects(service.setAppIcon('sunset'), /already in progress/);
  finish();
  await new Promise(setImmediate);
  await assert.rejects(service.setAppIcon('aurora'), /already in progress/);
  for (let i = 0; i < 4; i++) {
    await new Promise(setImmediate);
    t.mock.timers.tick(250);
  }
  await switching;
  assert.equal(requests, 1);
  assert.deepEqual(calls, ['Jade']);
});

test('persistent iOS error 35 gives device recovery guidance and retains the original icon', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { service, native, errors } = setup('ios', true, 'PlanItAppIcon');
  let attempts = 0;
  native.setAlternateAppIcon = async () => {
    attempts++;
    throw Object.assign(new Error('Busy'), { code: 'NSPOSIXErrorDomain:35' });
  };
  const alerts = [];
  const Screen = loadScreen({ os: 'ios', service, dialog: { alert: options => alerts.push(options) } });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  const tile = id => tree.root.findByProps({ testID: 'app-icon-' + id });
  await act(async () => { tile('sunset').props.onPress(); });
  await act(async () => t.mock.timers.tick(500));
  await act(async () => t.mock.timers.tick(250));
  assert.equal(attempts, 2);
  assert.equal(errors.length, 1);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].message, require('../src/locales/uk.js').default.settings.app_icon_screen.ios_busy);
  assert.equal(tile('classic').props.accessibilityState.checked, true);
  assert.equal(tree.root.findAllByType('FullWindowOverlay').length, 0);
  await act(async () => tree.unmount());
});

test('the iOS bridge retries only transient native failures and keeps the actual system code', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { service, native, calls, errors } = setup('ios', true, 'PlanItAppIcon');
  const apply = native.setAlternateAppIcon;
  const transient = ['ERR_ICON_INACTIVE', 'NSPOSIXErrorDomain:35'];
  native.setAlternateAppIcon = async name => {
    if (transient.length) throw Object.assign(new Error('Busy'), { code: transient.shift() });
    await apply(name);
  };
  await assert.rejects(service.setAppIcon('jade'), /Unavailable/);
  const switching = service.setAppIcon('jade', true);
  for (const delay of [500, 1000]) {
    await new Promise(setImmediate);
    t.mock.timers.tick(delay);
  }
  await switching;
  await service.setAppIcon('classic');
  assert.deepEqual(calls, ['Jade', null]);
  for (const code of ['ERR_ICON_MISSING', 'NSCocoaErrorDomain:35', 'ERR_UNEXPECTED']) {
    let attempts = 0;
    native.setAlternateAppIcon = async () => {
      attempts++;
      throw Object.assign(new Error('Unavailable'), { code });
    };
    await assert.rejects(service.setAppIcon('aurora'), { code });
    assert.equal(attempts, 1);
    assert.equal(errors.at(-1).error.code, code);
    assert.equal(service.getAppIconId(), 'classic');
  }
});

test('iOS switches immediately, restores the primary icon and propagates errors', async () => {
  const { service, native, calls, listeners } = setup('ios');
  await service.setAppIcon('bauble');
  assert.equal(service.getAppIconId(), 'bauble');
  await service.setAppIcon('classic');
  assert.deepEqual(calls, ['Bauble', null]);
  assert.equal(listeners.size, 0);
  native.setAlternateAppIcon = async () => { throw new Error('Unavailable'); };
  await assert.rejects(service.setAppIcon('santa'), /Unavailable/);
  assert.equal(service.getAppIconId(), 'classic');
  const unsupported = setup('ios', false).service;
  assert.equal(unsupported.supportsAppIcons, false);
  assert.equal(unsupported.getAppIconId(), 'classic');
});

test('iOS retries a rejected system request and checks the actual icon before retrying', async () => {
  const { service, native, calls, errors } = setup('ios');
  const apply = native.setAlternateAppIcon;
  const busy = Object.assign(new Error('Resource temporarily unavailable'), { code: 'ERR_UNEXPECTED' });
  let attempts = 0;
  native.setAlternateAppIcon = async name => {
    attempts += 1;
    if (attempts === 1) throw busy;
    await apply(name);
  };
  await service.setAppIcon('cobalt');
  assert.equal(attempts, 2);
  assert.equal(service.getAppIconId(), 'cobalt');

  native.setAlternateAppIcon = async name => {
    await apply(name);
    throw busy;
  };
  await service.setAppIcon('classic');
  assert.equal(service.getAppIconId(), 'classic');
  assert.deepEqual(calls, ['Cobalt', null]);
  assert.deepEqual(errors, []);
});

test('iOS verifies the selected icon even when UIKit resolves before the change or reports a busy resource', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { service, native, calls } = setup('ios');
  const apply = native.setAlternateAppIcon;
  let attempts = 0;
  native.setAlternateAppIcon = async name => {
    if (++attempts === 1) throw Object.assign(new Error('Busy'), { code: 35 });
    if (attempts === 2) return;
    setTimeout(() => apply(name), 125);
  };
  const switching = service.setAppIcon('evergreen');
  for (const delay of [500, 250, 1000, 250]) {
    await new Promise(setImmediate);
    t.mock.timers.tick(delay);
  }
  await switching;
  assert.equal(attempts, 3);
  assert.deepEqual(calls, ['Evergreen']);
  assert.equal(service.getAppIconId(), 'evergreen');
});

test('iOS recovers when the icon alert is busy for longer than half a second', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { service, native, calls, errors, appState } = setup('ios');
  await service.setAppIcon('biolum');
  const apply = native.setAlternateAppIcon;
  let attempts = 0;
  native.setAlternateAppIcon = async name => {
    if (++attempts <= 2) {
      throw Object.assign(new Error('Ресурс тимчасово недоступний'), { code: 'ERR_UNEXPECTED' });
    }
    await apply(name);
  };
  const switching = service.setAppIcon('evergreen');
  await new Promise(setImmediate);
  t.mock.timers.tick(500);
  await new Promise(setImmediate);
  assert.equal(attempts, 2);
  appState.currentState = 'inactive';
  t.mock.timers.tick(1000);
  await new Promise(setImmediate);
  assert.equal(attempts, 2);
  assert.equal(service.getAppIconId(), 'biolum');
  appState.currentState = 'active';
  t.mock.timers.tick(2000);
  await switching;
  assert.equal(service.getAppIconId(), 'evergreen');
  assert.deepEqual(calls, ['Biolum', 'Evergreen']);
  assert.deepEqual(errors, []);
});

test('iOS preserves retries while inactive and verifies a delayed change after the last rejection', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { service, native, appState, errors, calls } = setup('ios');
  const apply = native.setAlternateAppIcon;
  let attempts = 0;
  native.setAlternateAppIcon = async name => {
    if (++attempts === 4) setTimeout(() => apply(name), 150);
    throw Object.assign(new Error('Busy'), { code: 35 });
  };
  const switching = service.setAppIcon('jade', true);
  appState.currentState = 'inactive';
  const tick = async ms => {
    await new Promise(setImmediate);
    t.mock.timers.tick(ms);
  };
  for (const delay of [500, 1000, 2000, 2000]) await tick(delay);
  assert.equal(attempts, 1);
  appState.currentState = 'active';
  for (const delay of [250, 1000, 1999]) await tick(delay);
  assert.equal(attempts, 3);
  await tick(1);
  assert.equal(attempts, 4);
  await tick(250);
  await switching;
  assert.deepEqual(calls, ['Jade']);
  assert.deepEqual(errors, []);
});

test('iOS stops retrying in the background and reports a persistent failure only once', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { service, native, appState, errors } = setup('ios');
  const failure = Object.assign(new Error('Resource temporarily unavailable'), { code: 'ERR_UNEXPECTED' });
  let attempts = 0;
  native.setAlternateAppIcon = async () => {
    attempts += 1;
    throw failure;
  };
  const failed = assert.rejects(service.setAppIcon('aurora'), failure);
  for (const delay of [500, 1000, 2000, 250]) {
    await new Promise(setImmediate);
    t.mock.timers.tick(delay);
  }
  await failed;
  assert.equal(attempts, 4);
  assert.deepEqual(errors, [{ error: failure, context: 'app-icon-switch' }]);
  const switching = service.setAppIcon('ivory');
  appState.currentState = 'background';
  const stopped = assert.rejects(switching, failure);
  await new Promise(setImmediate);
  t.mock.timers.tick(500);
  await stopped;
  assert.equal(attempts, 5);
  assert.equal(service.getAppIconId(), 'classic');
});

test('account changes cancel only a queued Premium icon before the Android launcher changes', async () => {
  const { service, change, calls, listeners } = setup('android');
  await service.setAppIcon('jade', true);
  service.cancelPendingPremiumIcon();
  assert.equal(listeners.size, 0);
  assert.equal(service.getAppIconId(), 'classic');
  await change('background');
  assert.deepEqual(calls, []);
  await service.setAppIcon('polaris');
  service.cancelPendingPremiumIcon();
  await change('background');
  assert.deepEqual(calls, ['Polaris']);
});

test('Android queues only the last choice, supports cancellation and resets via null', async () => {
  const { service, change, calls, listeners } = setup('android');
  await service.setAppIcon('snowcap');
  await service.setAppIcon('polaris');
  assert.equal(listeners.size, 1);
  assert.equal(service.getAppIconId(), 'polaris');
  await change('inactive');
  assert.deepEqual(calls, []);
  await change('background');
  assert.deepEqual(calls, ['Polaris']);
  await service.setAppIcon('evergreen');
  await service.setAppIcon('polaris');
  assert.equal(listeners.size, 0);
  await service.setAppIcon('classic');
  assert.equal(service.getAppIconId(), 'classic');
  await change('background');
  assert.deepEqual(calls, ['Polaris', null]);
  assert.equal(listeners.size, 0);
});

test('Android keeps one full set of alternate icon layers and a 48dp legacy fallback', async t => {
  const { compactLauncherIcons } = require('../plugins/withAlternateAppIcons');
  const res = fs.mkdtempSync(path.join(os.tmpdir(), 'planit-mipmaps-'));
  t.after(() => fs.rmSync(res, { recursive: true, force: true }));
  const icons = [{ name: 'Jade', android: { backgroundImage: 'jade-background.png' } }];
  const png = fs.readFileSync(path.join(__dirname, '../assets/app-icons/jade-monochrome.png'));
  const layers = ['foreground', 'background', 'monochrome'].map(layer => `ic_launcher_${layer}_jade.png`);
  const smaller = ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi'];
  const folder = density => path.join(res, 'mipmap-' + density);
  for (const density of [...smaller, 'xxxhdpi']) {
    fs.mkdirSync(folder(density));
    for (const file of ['ic_launcher.png', 'ic_launcher_jade.png', ...layers]) {
      fs.writeFileSync(path.join(folder(density), file), png);
    }
  }
  const largest = folder('xxxhdpi');
  const mask = path.join(largest, layers[2]);
  fs.unlinkSync(mask);
  await assert.rejects(compactLauncherIcons(res, icons), /ic_launcher_monochrome_jade/);
  assert.ok(fs.existsSync(path.join(folder('mdpi'), layers[2])));
  fs.writeFileSync(mask, png);
  for (let pass = 0; pass < 2; pass++) {
    await compactLauncherIcons(res, icons);
    for (const density of smaller) assert.deepEqual(fs.readdirSync(folder(density)), ['ic_launcher.png']);
    for (const file of layers) assert.deepEqual(fs.readFileSync(path.join(largest, file)), png);
    const legacy = fs.readFileSync(path.join(largest, 'ic_launcher_jade.png'));
    assert.equal(legacy.readUInt32BE(16), 192);
    assert.equal(legacy.readUInt32BE(20), 192);
  }
});

test('Android prebuild binds each launcher alias to its notification mask and installs one Expo receiver', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'planit-icons-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const config = require('../plugins/withAlternateAppIcons')({ android: { package: 'com.example.planit' } }, []);
  const aliases = APP_ICONS.map(({ nativeName, id }) => ({
    $: {
      'android:name': '.MainActivity' + (nativeName || 'Default'),
      'android:targetActivity': '.MainActivity',
      'android:exported': 'true',
      ...(nativeName && { 'android:icon': '@mipmap/ic_launcher_' + id }),
    },
    'intent-filter': [{
      action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
      category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
    }],
  }));
  const app = { $: { 'android:name': '.MainApplication' }, 'activity-alias': aliases };
  const input = {
    ...config, modRequest: { platformProjectRoot: root }, modResults: { manifest: { application: [app] } },
  };
  for (let pass = 0; pass < 2; pass++) {
    await config.mods.android.manifest(input);
    await config.mods.android.finalized(input);
  }
  assert.equal(aliases[0]['meta-data'], undefined);
  for (const [index, alias] of aliases.entries()) {
    if (!index) continue;
    assert.deepEqual(alias['meta-data'], [{ $: {
      'android:name': 'planit.notificationIcon',
      'android:resource': '@mipmap/ic_launcher_monochrome_' + APP_ICONS[index].id,
    } }]);
  }
  app['activity-alias'] = aliases.filter(alias => alias.$['android:name'] !== '.MainActivityFuji');
  await assert.rejects(config.mods.android.manifest(input), /Missing Android launcher alias .MainActivityFuji/);
  assert.equal(app.receiver.length, 1);
  const [receiver] = app.receiver;
  assert.equal(receiver.$['android:name'], '.PlanItNotifications');
  assert.equal(receiver.$['android:exported'], 'false');
  assert.equal(receiver['intent-filter'][0].action[0].$['android:name'], 'expo.modules.notifications.NOTIFICATION_EVENT');
  assert.ok(Number(receiver['intent-filter'][0].$['android:priority']) > -1);
  const source = fs.readFileSync(path.join(root, 'app/src/main/java/com/example/planit/PlanItNotifications.kt'), 'utf8');
  assert.match(source, /^package com\.example\.planit/);
  assert.match(source, /Intent.CATEGORY_LAUNCHER/);
  assert.match(source, /resolveActivity\(intent, PackageManager.GET_META_DATA\)/);
  assert.match(source, /setSmallIcon\(mask\(activity\)\)/);
  assert.match(source, /setLargeIcon\(Icon.createWithResource\(context, icon\)\)/);
});

test('iOS prebuild rejects an incomplete app target and keeps alternate icons out of extensions', async () => {
  const config = require('../plugins/withAlternateAppIcons')({}, []);
  const names = APP_ICONS.map(icon => icon.nativeName).filter(Boolean);
  const key = 'ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES';
  const app = { isa: 'XCBuildConfiguration', name: 'Release', buildSettings: { [key]: names } };
  const widget = { ...app, buildSettings: { [key]: names } };
  const project = {
    pbxNativeTargetSection: () => ({ planit: { productType: 'com.apple.product-type.application', buildConfigurationList: 'configs' } }),
    pbxXCConfigurationList: () => ({ configs: { buildConfigurations: [{ value: 'app' }] } }),
    pbxXCBuildConfigurationSection: () => ({ app, widget }),
  };
  const run = () => config.mods.ios.xcodeproj({ ...config, modRequest: {}, modResults: project });
  await run();
  assert.equal(app.buildSettings.ASSETCATALOG_COMPILER_INCLUDE_ALL_APPICON_ASSETS, 'YES');
  assert.equal(widget.buildSettings[key], undefined);
  app.buildSettings[key] = names.filter(name => name !== 'Fuji');
  await assert.rejects(run(), /Missing iOS alternate icon Fuji in Release/);
});

test('all packs render with themed winter block, matching previews and revert after a silent Android failure', async () => {
  const { service, change, native } = setup('android');
  const alerts = [];
  const dialog = { alert: options => alerts.push(options) };
  const locale = require('../src/locales/uk.js').default;
  const Screen = loadScreen({ os: 'android', service, dialog });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  const tile = id => tree.root.findByProps({ testID: 'app-icon-' + id });
  for (const packId of ['standard', 'craft', 'worlds', 'art', 'gems', 'glass', 'microworlds']) {
    assert.ok(tree.root.findByProps({ testID: `app-icon-pack-card-${packId}` }), packId);
  }
  assert.ok(tree.root.findByProps({ testID: 'app-icon-winter-card' }));
  assert.equal(tree.root.findAllByProps({ testID: 'app-icon-catalog-preview' }).length, 0);
  // Android redraws vector previews whenever a decoration moves above them.
  for (const { id } of APP_ICONS) {
    assert.equal(path.basename(tile(id).findByType('Image').props.source), id + '.png');
  }
  native.setAlternateAppIcon = async name => name;
  await act(async () => tile('santa').props.onPress());
  assert.equal(tree.root.findAllByType('FullWindowOverlay').length, 0);
  assert.equal(tile('santa').props.accessibilityState.checked, true);
  await act(async () => { await change('background'); });
  assert.equal(tile('classic').props.accessibilityState.checked, true);
  assert.equal(tile('santa').props.accessibilityState.checked, false);
  assert.equal(alerts[0].message, locale.settings.app_icon_screen.error);
  await act(async () => tree.unmount());
});

test('iOS keeps the previous selection on failure and only shows native details in development', async () => {
  const { service, native } = setup('ios');
  const alerts = [];
  const dialog = { alert: options => alerts.push(options) };
  const message = require('../src/locales/uk.js').default.settings.app_icon_screen.error;
  const Screen = loadScreen({ os: 'ios', service, dialog });
  const apply = native.setAlternateAppIcon;
  native.setAlternateAppIcon = async () => {
    throw Object.assign(new Error('Unavailable'), { code: 'ERR_ICON' });
  };
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  const tile = id => tree.root.findByProps({ testID: 'app-icon-' + id });
  try {
    await act(async () => tile('sunset').props.onPress());
    assert.equal(alerts[0].message, message);
    assert.equal(tile('classic').props.accessibilityState.checked, true);
    global.__DEV__ = true;
    await act(async () => tile('sunset').props.onPress());
    assert.equal(alerts[1].message, `${message}\n\nERR_ICON · Unavailable`);
    native.setAlternateAppIcon = apply;
    await act(async () => tile('sunset').props.onPress());
    assert.equal(tile('sunset').props.accessibilityState.checked, true);
    assert.equal(alerts.length, 2);
  } finally {
    global.__DEV__ = false;
    await act(async () => tree.unmount());
  }
});

test('the iOS appearance switcher previews light and dark icons without changing the native icon or its registered name', async () => {
  const { service, calls } = setup('ios');
  const dialog = { alert() {} };
  const Screen = loadScreen({ os: 'ios', service, dialog, colorScheme: 'light' });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  const tile = id => tree.root.findByProps({ testID: 'app-icon-' + id });
  assert.equal(path.basename(tile('notebook').findByType('Image').props.source), 'notebook.png');
  assert.equal(path.basename(tile('sakura').findByType('Image').props.source), 'sakura.png');
  assert.equal(path.basename(tile('bauble').findByType('Image').props.source), 'bauble.png');
  const preview = tree.root.findByProps({ testID: 'app-icon-catalog-preview' });
  const switcher = preview.findByType('TabSwitcher');
  const hero = tree.root.findByProps({ testID: 'app-icon-hero-preview' });
  assert.equal(switcher.props.style.minHeight, 44, 'the list header reserves space before the native control is measured');
  assert.deepEqual(switcher.props.tabs, [
    { id: 'light', label: 'Світла' },
    { id: 'dark', label: 'Темна' },
  ]);
  assert.equal(switcher.props.activeTab, 'light');
  assert.equal(service.getAppIconId(), 'classic');
  assert.equal(path.basename(hero.props.source), 'classic.png');
  await act(async () => switcher.props.onTabPress('dark'));
  assert.equal(switcher.props.activeTab, 'dark');
  assert.equal(path.basename(hero.props.source), 'classic.png');
  assert.equal(path.basename(tile('notebook').findByType('Image').props.source), 'notebook-dark.png');
  assert.equal(path.basename(tile('sakura').findByType('Image').props.source), 'sakura-dark.png');
  assert.equal(path.basename(tile('bauble').findByType('Image').props.source), 'bauble-dark.png');
  assert.equal(path.basename(tile('classic').findByType('Image').props.source), 'classic.png');
  assert.deepEqual(calls, []);
  await act(async () => tile('notebook').props.onPress());
  await act(async () => tile('polaris').props.onPress());
  assert.equal(switcher.props.activeTab, 'dark');
  assert.equal(path.basename(hero.props.source), 'polaris.png');
  await act(async () => switcher.props.onTabPress('light'));
  assert.equal(switcher.props.activeTab, 'light');
  assert.equal(path.basename(hero.props.source), 'polaris.png');
  assert.equal(path.basename(tile('notebook').findByType('Image').props.source), 'notebook.png');
  assert.equal(service.getAppIconId(), 'polaris');
  assert.deepEqual(calls, ['Notebook', 'Polaris']);
  await act(async () => tile('notebook').props.onPress());
  await act(async () => tile('classic').props.onPress());
  assert.deepEqual(calls, ['Notebook', 'Polaris', 'Notebook', null]);
  await act(async () => tree.unmount());
});

test('two iOS taps before the screen rerenders cannot submit competing system alerts', async () => {
  const { service, calls } = setup('ios');
  const Screen = loadScreen({ os: 'ios', service, dialog: { alert: assert.fail } });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  const tile = id => tree.root.findByProps({ testID: 'app-icon-' + id });
  await act(async () => {
    await Promise.all([tile('polaris').props.onPress(), tile('ivory').props.onPress()]);
  });
  assert.deepEqual(calls, ['Polaris']);
  await act(async () => tile('ivory').props.onPress());
  assert.deepEqual(calls, ['Polaris', 'Ivory']);
  await act(async () => tree.unmount());
});

test('iOS blocks the whole window and back navigation from the first tap through a retry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { service, native } = setup('ios');
  const apply = native.setAlternateAppIcon;
  let finish;
  let blocked;
  const Screen = loadScreen({
    os: 'ios', service, dialog: { alert: assert.fail },
    usePreventRemove: value => { blocked = value; },
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  const tile = id => tree.root.findByProps({ testID: 'app-icon-' + id });
  const overlays = () => tree.root.findAllByType('FullWindowOverlay');
  assert.equal(overlays().length, 0);
  assert.equal(blocked, false);
  native.setAlternateAppIcon = async () => {
    throw Object.assign(new Error('Busy'), { code: 'ERR_UNEXPECTED' });
  };
  let switching;
  await act(async () => { switching = tile('evergreen').props.onPress(); });
  assert.equal(blocked, true);
  assert.equal(tile('santa').props.disabled, true);
  assert.equal(tree.root.findByType('Layout').findAllByType('FullWindowOverlay').length, 0);
  const progress = tree.root.findByType('FullWindowOverlay').findByProps({ accessibilityRole: 'progressbar' });
  assert.equal(progress.props.pointerEvents, 'box-only');
  const { position, left, top, right, bottom } = progress.props.style[0];
  assert.deepEqual([position, left, top, right, bottom], ['absolute', 0, 0, 0, 0]);
  assert.equal(progress.props.accessibilityLabel, 'Змінюємо іконку…');
  const glass = progress.findByType('AppGlass');
  assert.equal(glass.props.style.width, glass.props.style.minHeight);
  assert.ok(glass.props.style.width > 0 && glass.props.borderRadius > 0);
  assert.equal(glass.props.style.backgroundColor, undefined);
  assert.deepEqual(glass.findByType('Text').children, ['Змінюємо іконку…']);
  assert.equal(glass.findAllByType('BlymLoader').length, 1);
  native.setAlternateAppIcon = name => new Promise(resolve => { finish = () => resolve(apply(name)); });
  await act(async () => t.mock.timers.tick(500));
  assert.equal(overlays().length, 1);
  await act(async () => { finish(); await switching; });
  assert.equal(overlays().length, 0);
  assert.equal(blocked, false);
  assert.equal(tile('evergreen').props.accessibilityState.checked, true);
  await act(async () => tree.unmount());
});

test('a stalled iOS icon request cannot lock the app indefinitely or report a late error twice', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { service, native } = setup('ios');
  const alerts = [];
  let rejectRequest;
  native.setAlternateAppIcon = () => new Promise((_, reject) => { rejectRequest = reject; });
  const Screen = loadScreen({ os: 'ios', service, lang: 'en', dialog: { alert: options => alerts.push(options) } });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  const tile = id => tree.root.findByProps({ testID: 'app-icon-' + id });
  await act(async () => { tile('evergreen').props.onPress(); });
  assert.deepEqual(tree.root.findByType('FullWindowOverlay').findByType('Text').children, ['Changing app icon…']);
  await act(async () => t.mock.timers.tick(10000));
  assert.equal(tree.root.findAllByType('FullWindowOverlay').length, 0);
  assert.equal(alerts.length, 1);
  assert.equal(tile('classic').props.accessibilityState.checked, true);
  assert.equal(tile('evergreen').props.disabled, false);
  await act(async () => { rejectRequest(new Error('Delayed failure')); });
  assert.equal(alerts.length, 1);
  await act(async () => tree.unmount());
});

test('leaving icon settings or backgrounding iOS cancels a retry without a stale alert', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const leave of ['background', 'unmount']) {
    const { service, native, appState, change, calls, listeners, errors } = setup('ios');
    const apply = native.setAlternateAppIcon;
    const alerts = [];
    const Screen = loadScreen({ os: 'ios', service, appState, dialog: { alert: message => alerts.push(message) } });
    let tree;
    await act(async () => { tree = create(React.createElement(Screen)); });
    native.setAlternateAppIcon = async () => {
      throw Object.assign(new Error('Resource temporarily unavailable'), { code: 'ERR_UNEXPECTED' });
    };
    let switching;
    await act(async () => {
      switching = tree.root.findByProps({ testID: 'app-icon-evergreen' }).props.onPress();
    });
    native.setAlternateAppIcon = apply;
    if (leave === 'background') {
      await act(async () => { await change('background'); await change('active'); });
      assert.equal(tree.root.findAllByType('FullWindowOverlay').length, 0);
      const next = tree.root.findByProps({ testID: 'app-icon-santa' });
      assert.equal(next.props.disabled, false);
      await act(async () => next.props.onPress());
    } else {
      await act(async () => tree.unmount());
    }
    await act(async () => {
      t.mock.timers.tick(500);
      await switching;
    });
    assert.deepEqual(calls, leave === 'background' ? ['Santa'] : []);
    assert.deepEqual(alerts, []);
    assert.deepEqual(errors, []);
    if (leave === 'background') await act(async () => tree.unmount());
    assert.equal(listeners.size, 0);
  }
});

test('the icon catalog batches previews and attaches decoration only to visible packs', async () => {
  const { service, native } = setup('android');
  let reads = 0;
  native.getAppIconName = () => { reads++; return 'Santa'; };
  const spy = { timings: [], springs: [], parallels: [], starts: [], stops: [] };
  const Screen = loadScreen({ os: 'android', service, animSpy: spy, visiblePacks: APP_ICON_PACKS.slice(0, 2) });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  const list = tree.root.findByType('Layout').props.listProps;
  assert.equal(list.initialNumToRender, 2);
  assert.equal(list.maxToRenderPerBatch, 1);
  const has = testID => tree.root.findAll(node => typeof node.type === 'string' && node.props.testID === testID).length > 0;
  const show = (...ids) => act(async () => list.onViewableItemsChanged({
    viewableItems: list.data.filter(row => row.some(pack => ids.includes(pack.id))).map(item => ({ item })),
  }));
  assert.equal(reads, 1);
  assert.ok(has('hero-winter-landscape'));
  assert.ok(has('pack-particles-front-standard'));
  assert.ok(!has('scenery-orbit-gems') && !has('winter-snow-back') && !has('winter-cap-santa'));
  assert.ok(!has('scenery-glass') && !has('glass-current'));
  assert.ok(!has('scenery-microworlds'));
  await show('gems', 'glass', 'microworlds', 'winter');
  assert.ok(has('scenery-microworlds'));
  assert.equal(tree.root.findByProps({ testID: 'app-icon-fuji' }).findAllByType('AnimatedView').length, 1);
  assert.ok(has('scenery-glass') && has('glass-current'));
  assert.equal(tree.root.findByProps({ testID: 'app-icon-prism' }).findAllByType('AnimatedView').length, 1);
  assert.ok(!has('pack-particles-front-standard') && !has('scenery-compass-craft'));
  assert.ok(!has('hero-particles-front'));
  assert.ok(has('scenery-orbit-gems') && has('winter-snow-back') && has('winter-cap-santa'));
  assert.equal(tree.root.findByProps({ testID: 'app-icon-jade' }).findAllByType('AnimatedView').length, 1);
  await show('standard');
  assert.ok(!has('scenery-glass') && !has('glass-current'));
  assert.equal(tree.root.findByProps({ testID: 'app-icon-prism' }).findAllByType('AnimatedView').length, 0);
  assert.ok(has('pack-particles-front-standard') && !has('winter-snow-back'));
  assert.ok(has('hero-particles-front'));
  assert.equal(tree.root.findByProps({ testID: 'app-icon-jade' }).findAllByType('AnimatedView').length, 0);
  assert.equal(tree.root.findByProps({ testID: 'app-icon-santa' }).props.accessibilityState.checked, true);
  assert.equal(reads, 1);
  assert.equal(spy.starts.length, 3);
  await act(async () => tree.unmount());
  assert.equal(spy.stops.length, 3);
});

test('native icon motion preserves every curve, including mixed clocks, and pauses the whole catalog together', async () => {
  const { service, appState, change, listeners } = setup('ios');
  const spy = { timings: [], springs: [], parallels: [], starts: [], stops: [] };
  const Fallback = loadScreen({ os: 'ios', service, animSpy: spy });
  let tree;
  await act(async () => { tree = create(React.createElement(Fallback)); });
  const durations = new Map(spy.starts.map(({ value, config }) => [value, config.duration]));
  const expected = tree.root.findAllByType('AnimatedView').map(node => {
    const { opacity, transform = [] } = Object.assign({}, ...[node.props.style].flat());
    return Object.entries(Object.assign({ opacity }, ...transform))
      .filter(([, curve]) => durations.has(curve?.value))
      .map(([property, { inputRange, outputRange, value }]) => ({
        property, duration: durations.get(value), inputRange,
        outputRange: property === 'rotate' ? outputRange.map(parseFloat) : outputRange,
      }));
  }).filter(tracks => tracks.length);
  await act(async () => tree.unmount());

  let now = 1000;
  const motionModule = { now: () => now };
  // Android redraws every SVG that returns after a detach, so newer clients keep the cards attached.
  for (const [os, skipsOffscreen] of [['ios'], ['android'], ['android', true]]) {
    motionModule.skipsOffscreen = skipsOffscreen;
    const Screen = loadScreen({ os, service, motionModule, appState, animSpy: spy });
    await act(async () => { tree = create(React.createElement(Screen)); });
    const { listProps } = tree.root.findByType('Layout').props;
    assert.equal(listProps.removeClippedSubviews, !skipsOffscreen);
    assert.equal(listProps.windowSize, undefined, 'cards stay mounted while scrolling');
    assert.equal(listProps.onViewableItemsChanged, undefined);
    const views = tree.root.findAllByType('MotionView');
    assert.deepEqual(views.map(view => view.props.tracks), expected);
    assert.equal(spy.starts.length, 3);
    const start = now;
    assert.ok(views.every(view => view.props.playback.running && view.props.playback.time === start));
    now += 2300;
    await act(async () => change('inactive'));
    now += 500;
    await act(async () => change('background'));
    assert.ok(views.every(view => !view.props.playback.running && view.props.playback.time === 2300));
    now += 9000;
    await act(async () => change('active'));
    assert.ok(views.every(view => view.props.playback.running && view.props.playback.time === now - 2300));
    await act(async () => tree.unmount());
    assert.equal(listeners.size, 0);
  }

  const Calm = loadScreen({ os: 'ios', service, motionModule, reduceMotion: true });
  await act(async () => { tree = create(React.createElement(Calm)); });
  const views = tree.root.findAllByType('MotionView');
  assert.ok(views.length > 0);
  assert.ok(views.every(view => !view.props.playback.running && view.props.playback.time === 0));
  await act(async () => tree.unmount());
});

test('all packs and hero card share 3 native-driver loops, animate dual-layer particles and respond interactively', async () => {
  const { service } = setup('ios');
  await service.setAppIcon('bauble');
  const spy = { timings: [], springs: [], parallels: [], starts: [], stops: [] };
  const Screen = loadScreen({ os: 'ios', service, dialog: { alert() {} }, colorScheme: 'dark', animSpy: spy });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });

  const heroCard = tree.root.findByProps({ testID: 'app-icon-hero-card' });
  const winterCard = tree.root.findByProps({ testID: 'app-icon-winter-card' });
  assert.equal(heroCard.type, 'View');
  assert.equal(tree.root.findByType('TabSwitcher').props.activeTab, 'dark');
  assert.equal(winterCard.type, 'View');

  // Hero card adapts to the active pack and renders dual-layer ambient particles + winter snow roof & drifts.
  assert.ok(heroCard.find(node => node.type === 'View' && node.props.testID === 'hero-pack-backdrop-winter'));
  assert.ok(heroCard.find(node => node.type === 'View' && node.props.testID === 'hero-winter-landscape'));
  assert.ok(tree.root.find(node => node.type === 'View' && node.props.testID === 'hero-winter-roof-cap'));
  assert.ok(heroCard.find(node => node.type === 'View' && node.props.testID === 'hero-particles-back'));
  assert.ok(heroCard.find(node => node.type === 'View' && node.props.testID === 'hero-particles-front'));

  // Tapping the hero icon triggers an interactive spring + ripple burst.
  await act(async () => {
    heroCard.findByProps({ testID: 'app-icon-hero-trigger' }).props.onPress();
  });
  assert.equal(spy.parallels.length, 1);
  assert.equal(spy.springs.length, 1);

  // Switching to an icon in another pack updates the hero card theme, clears winter snow roof, and triggers a burst.
  await act(async () => {
    tree.root.findByProps({ testID: 'app-icon-sakura' }).props.onPress();
  });
  assert.ok(heroCard.find(node => node.type === 'View' && node.props.testID === 'hero-pack-backdrop-worlds'));
  assert.equal(tree.root.findAll(node => node.type === 'View' && node.props.testID === 'hero-winter-roof-cap').length, 0);
  assert.equal(spy.parallels.length, 2);

  // Every non-winter pack renders dual-layer particles behind and over its icons.
  for (const packId of ['standard', 'craft', 'worlds', 'art', 'gems', 'glass', 'microworlds']) {
    const card = tree.root.findByProps({ testID: `app-icon-pack-card-${packId}` });
    const back = card.find(node => node.type === 'View' && node.props.testID === `pack-particles-back-${packId}`);
    const front = card.find(node => node.type === 'View' && node.props.testID === `pack-particles-front-${packId}`);
    assert.equal(back.props.pointerEvents, 'none');
    assert.equal(front.props.pointerEvents, 'none');
    assert.equal(back.props.style[0].position, 'absolute');
    assert.equal(front.props.style[0].position, 'absolute');
    assert.ok(back.findAllByType('AnimatedView').length >= 5);
    assert.ok(front.findAllByType('AnimatedView').length >= 3);
  }

  const backSnow = winterCard.find(node => node.type === 'View' && node.props.testID === 'winter-snow-back');
  const frontSnow = winterCard.find(node => node.type === 'View' && node.props.testID === 'winter-snow-front');
  assert.equal(backSnow.props.pointerEvents, 'none');
  assert.equal(frontSnow.props.pointerEvents, 'none');
  assert.equal(backSnow.props.style[0].position, 'absolute');
  assert.equal(frontSnow.props.style[0].position, 'absolute');
  assert.ok(backSnow.findAllByType('AnimatedView').length >= 10);
  assert.ok(frontSnow.findAllByType('AnimatedView').length >= 8);

  // The hero and all packs share three native-driver loops.
  assert.equal(spy.starts.length, 3);
  for (const timing of spy.timings) {
    assert.equal(timing.config.useNativeDriver, true);
  }

  // Each pack has its own animated scenery.
  for (const sceneryId of [
    'scenery-orbit-standard',
    'scenery-compass-craft',
    'scenery-branch-worlds',
    'scenery-prism-art',
    'scenery-orbit-gems',
    'scenery-glass',
    'scenery-microworlds',
    'glass-current',
    'winter-watermark-spin',
  ]) {
    const matches = tree.root.findAll(node => node.type === 'AnimatedView' && node.props.testID === sceneryId);
    assert.ok(matches.length >= 1, sceneryId);
  }

  // The winter block itself wears a sculpted snow roof cap above the card border.
  const roofCap = tree.root.find(node => node.type === 'View' && node.props.testID === 'winter-card-roof-cap');
  assert.equal(roofCap.props.pointerEvents, 'none');
  assert.equal(roofCap.props.style.position, 'absolute');

  // Each winter icon gets its own bespoke cap positioned absolutely over the icon frame.
  for (const id of ['evergreen', 'snowcap', 'santa', 'bauble', 'polaris', 'gingerbread', 'cocoa', 'frost']) {
    const cap = winterCard.find(node => node.type === 'View' && node.props.testID === `winter-cap-${id}`);
    assert.ok(cap, id);
    assert.equal(cap.props.style.position, 'absolute', id + ' cap position');
  }

  await act(async () => {
    winterCard.props.onLayout({ nativeEvent: { layout: { width: 360, height: 340 } } });
    heroCard.props.onLayout({ nativeEvent: { layout: { width: 360, height: 152 } } });
  });

  const gradients = tree.root.findAllByType('LinearGradient');
  assert.ok(gradients.length >= 10);
  for (const gradient of gradients) {
    assert.equal(gradient.props.pointerEvents, 'none');
    assert.equal(gradient.children.length, 0);
  }

  // Every SVG across all packs must use explicit numeric dimensions (never percentage strings).
  const svgs = tree.root.findAllByType('Svg');
  assert.ok(svgs.length >= 11);
  for (const svg of svgs) {
    assert.equal(typeof svg.props.width, 'number');
    assert.equal(typeof svg.props.height, 'number');
    assert.ok(svg.props.width > 0 && svg.props.height > 0);
  }

  assert.equal(path.basename(heroCard.findByProps({ testID: 'app-icon-hero-preview' }).props.source), 'sakura-dark.png');
  for (const relPath of [
    '../src/pages/Settings/components/preferences/AppIconSettings.jsx',
    '../src/pages/Settings/components/preferences/IconPackShowcase.jsx',
    '../src/pages/Settings/components/preferences/GemstoneShowcase.jsx',
    '../src/pages/Settings/components/preferences/LiquidGlassShowcase.jsx',
    '../src/pages/Settings/components/preferences/MicroworldsShowcase.jsx',
    '../src/pages/Settings/components/preferences/WinterIconShowcase.jsx',
  ]) {
    const screenSource = fs.readFileSync(path.join(__dirname, relPath), 'utf8');
    assert.doesNotMatch(screenSource, /width="100%"|height="100%"/);
    assert.doesNotMatch(screenSource, /GradientBackground/);
    assert.doesNotMatch(screenSource, /absoluteFillObject/);
  }

  await act(async () => tree.unmount());
  assert.equal(spy.stops.length, 3);

  // Reduced motion keeps every card calm without starting the animation loops or hero burst.
  const reducedSpy = { timings: [], springs: [], parallels: [], starts: [], stops: [] };
  const CalmScreen = loadScreen({
    os: 'ios',
    service,
    dialog: { alert() {} },
    colorScheme: 'light',
    reduceMotion: true,
    animSpy: reducedSpy,
  });
  await act(async () => { tree = create(React.createElement(CalmScreen)); });
  assert.equal(reducedSpy.starts.length, 0);
  await act(async () => {
    tree.root.findByProps({ testID: 'app-icon-hero-trigger' }).props.onPress();
    tree.root.findByProps({ testID: 'app-icon-jade' }).props.onPress();
  });
  assert.equal(reducedSpy.parallels.length, 0);
  assert.equal(reducedSpy.timings.length, 0);
  assert.equal(tree.root.findByProps({ testID: 'app-icon-jade' }).findAllByType('AnimatedView').length, 0);
  assert.ok(tree.root.findByProps({ testID: 'scenery-orbit-gems' }));
  assert.ok(tree.root.findByProps({ testID: 'scenery-glass' }));
  assert.ok(tree.root.findByProps({ testID: 'scenery-microworlds' }));
  assert.equal(tree.root.findByProps({ testID: 'app-icon-fuji' }).findAllByType('AnimatedView').length, 0);
  assert.equal(tree.root.findByProps({ testID: 'app-icon-prism' }).findAllByType('AnimatedView').length, 0);
  assert.ok(tree.root.findByProps({ testID: 'app-icon-premium-preview' }));
  await act(async () => tree.unmount());
});

test('gemstone reflections travel across each row on a shared clock and reset out of sight', async () => {
  const { service } = setup('android');
  const spy = { timings: [], springs: [], parallels: [], starts: [], stops: [] };
  const Screen = loadScreen({ os: 'android', service, animSpy: spy });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  const gems = APP_ICON_PACKS.find(pack => pack.id === 'gems').icons;
  const clocks = new Set(spy.starts.map(animation => animation.value));
  let sweepClock;
  let lastPeak = 0;
  for (const { id } of gems) {
    const tile = tree.root.findByProps({ testID: 'app-icon-' + id });
    const sheen = tile.findByType('AnimatedView');
    const { opacity, transform } = Object.assign({}, ...sheen.props.style);
    const { translateX } = Object.assign({}, ...transform);
    sweepClock ??= translateX.value;
    assert.ok(clocks.has(sweepClock));
    assert.equal(translateX.value, sweepClock);
    assert.equal(opacity.value, sweepClock);
    const peak = opacity.inputRange[opacity.outputRange.indexOf(1)];
    assert.ok(peak > lastPeak);
    lastPeak = peak;
    assert.ok(translateX.outputRange[0] < 0 && translateX.outputRange.at(-2) > 0);
    assert.ok(translateX.inputRange.at(-2) >= opacity.inputRange.at(-2));
    assert.deepEqual(opacity.outputRange.slice(-2), [0, 0]);
  }
  await act(async () => tree.unmount());
});

test('Orbit grids and reflections follow the available web width when resized', async t => {
  const service = { getAppIconId: () => 'classic', subscribeAppIcon: () => () => {} };
  const Screen = loadScreen({ os: 'web', service, access: { isPremium: true } });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  t.after(() => act(async () => tree.unmount()));
  const hero = tree.root.findByProps({ testID: 'app-icon-hero-card' });
  const reflection = id => {
    const tile = tree.root.findByProps({ testID: 'app-icon-' + id });
    return Object.assign({}, ...tile.findByType('AnimatedView').props.style);
  };
  for (const width of [390, 999, 1000, 1320, 1319, 640]) {
    await act(async () => hero.props.onLayout({ nativeEvent: { layout: { width, height: 150 } } }));
    const wide = width >= 800;
    const { data } = tree.root.findByType('Layout').props.listProps;
    assert.deepEqual(data.flat(), APP_ICON_PACKS);
    assert.deepEqual(data.map(row => row.length), width >= 1320
      ? [2, 2, 2, 2] : width >= 1000 ? [2, 2, 1, 1, 1, 1] : [1, 1, 1, 1, 1, 1, 1, 1]);
    const grids = tree.root.findAllByProps({ accessibilityRole: 'radiogroup' });
    assert.equal(grids.length, APP_ICON_PACKS.length);
    for (const grid of grids) {
      assert.equal(Object.assign({}, ...grid.props.style).flexWrap, wide ? 'nowrap' : 'wrap');
    }
    // The fifth icon continues the wave on desktop and starts a new row on smaller screens.
    assert.equal(reflection('amethyst').opacity.inputRange[1], wide ? 0.06 + 4 * 0.038 : 0.06 + 0.5);
    assert.equal(reflection('lights').transform[0].translateX.outputRange[0], 3 * Math.sin(wide ? 4 * 0.88 : 2.4));
    const phase = wide ? 4 * 0.66 : 1.2;
    assert.equal(reflection('dew').transform[0].rotate.outputRange[0], (105 * Math.sin(-phase)) + 'deg');
  }
});

test('web decorations share browser time across scroll and pause, then cancel on unmount', async t => {
  const timeline = { currentTime: 100 };
  const original = global.document;
  global.document = { timeline };
  t.after(() => {
    if (original === undefined) delete global.document;
    else global.document = original;
  });
  const { createAmbientClocks, AmbientView } = load('../src/pages/Settings/ambientMotion.web.jsx', {
    react: React,
    'react-native': { View: 'View', StyleSheet: { create: styles => styles, flatten: style => style } },
  });
  const { clocks, update } = createAmbientClocks({ slow: 15600, fast: 6800 });
  const animations = [];
  const createNodeMock = () => {
    const element = {
      animate(frames, options) {
        const animation = { element, frames, options, pause() { this.paused = true; }, cancel() { this.cancelled = true; } };
        animations.push(animation);
        return animation;
      },
    };
    return element;
  };
  const style = {
    width: 40,
    opacity: clocks.fast.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, 1, 0] }),
    transform: [
      { translateY: clocks.fast.interpolate({ inputRange: [0, 1], outputRange: [-5, 5] }) },
      { scale: clocks.fast.interpolate({ inputRange: [0, 0.25, 1], outputRange: [1, 2, 1] }) },
      { rotate: clocks.slow.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) },
    ],
  };
  const card = key => React.createElement(AmbientView, { key, style }, 'petal');
  const playing = property => animations.filter(a => !a.cancelled && property in a.frames[0]);
  let tree;
  await act(async () => { tree = create(card('first'), { createNodeMock }); });
  assert.ok(animations.every(a => a.paused && a.currentTime === 0));
  update('active');
  assert.ok(animations.every(a => a.startTime === 100));

  // The compositor runs one transform animation per element, so every clock moves its own view.
  const [fade] = playing('opacity');
  assert.deepEqual(fade.frames, [{ offset: 0, opacity: 0 }, { offset: 0.5, opacity: 1 }, { offset: 1, opacity: 0 }]);
  const moves = playing('transform');
  const fast = moves.find(a => a.options.duration === 6800);
  const slow = moves.find(a => a.options.duration === 15600);
  assert.equal(animations.length, 3);
  assert.equal(fade.element, fast.element);
  assert.notEqual(slow.element, fast.element);
  assert.ok(animations.every(a => !a.options.composite && a.options.iterations === Infinity));
  // Moves on one clock share their key frames without changing either curve.
  assert.deepEqual(fast.frames, [
    { offset: 0, transform: 'translateY(-5px) scale(1)' },
    { offset: 0.25, transform: 'translateY(-2.5px) scale(2)' },
    { offset: 1, transform: 'translateY(5px) scale(1)' },
  ]);
  assert.deepEqual(slow.frames.map(frame => frame.transform), ['rotate(0deg)', 'rotate(360deg)']);
  const [outer, inner] = tree.root.findAllByType('View');
  assert.equal(outer.props.style.width, 40);
  assert.deepEqual(inner.children, ['petal']);

  timeline.currentTime = 400;
  update('background');
  await act(async () => tree.update(card('next')));
  assert.ok(animations.slice(0, 3).every(a => a.cancelled));
  assert.equal(animations.length, 6);
  assert.ok(animations.slice(3).every(a => a.paused && a.currentTime === 300));
  timeline.currentTime = 1400;
  update('active');
  assert.ok(animations.slice(3).every(a => a.startTime === 1100));
  await act(async () => tree.unmount());
  assert.ok(animations.every(a => a.cancelled));
});

test('ambient motion pauses in the background and resumes each clock at its original speed', async () => {
  const { service, appState, change, listeners } = setup('android');
  const spy = { timings: [], springs: [], parallels: [], starts: [], stops: [] };
  const Screen = loadScreen({ os: 'android', service, appState, animSpy: spy });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  assert.equal(spy.starts.length, 3);
  for (const { value, config } of spy.starts) {
    assert.equal(config.isInteraction, false);
    value.setValue(0.25);
  }

  await change('inactive');
  await change('background');
  assert.equal(spy.stops.length, 3);
  await change('active');
  await change('active');
  assert.equal(spy.timings.length, 6);
  const remaining = spy.timings.slice(3);
  for (const [i, timing] of remaining.entries()) {
    assert.equal(timing.value.value, 0.25);
    assert.equal(timing.config.duration, spy.starts[i].config.duration * 0.75);
    timing.complete({ finished: true });
  }
  assert.equal(spy.starts.length, 6);
  await change('background');
  await change('active');
  await act(async () => tree.unmount());
  assert.equal(listeners.size, 0);
  assert.equal(spy.stops.length, 9);
});

test('decorations close each loop and falling particles reset position and rotation only while hidden', async () => {
  const { service } = setup('ios');
  await service.setAppIcon('bauble');
  const spy = { timings: [], springs: [], parallels: [], starts: [], stops: [] };
  const Screen = loadScreen({ os: 'ios', service, animSpy: spy });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });

  const clocks = new Set(spy.starts.map(animation => animation.value));
  const decorations = tree.root.findAllByType('AnimatedView');
  let falling = 0;
  for (const node of decorations) {
    const { opacity, transform = [] } = Object.assign({}, ...[node.props.style].flat());
    for (const prop of [opacity, ...transform.flatMap(Object.values)]) {
      if (!clocks.has(prop?.value)) continue;
      const first = prop.outputRange[0];
      const last = prop.outputRange.at(-1);
      if (typeof first === 'string') {
        assert.equal(Math.abs(parseFloat(last) - parseFloat(first)) % 360, 0);
      } else {
        assert.equal(first, last);
      }
    }

    const { translateY, rotate } = Object.assign({}, ...transform);
    if (!translateY || !opacity || translateY.inputRange.length !== 4) continue;
    falling++;
    const [, before, after] = translateY.inputRange;
    assert.ok(translateY.outputRange[1] > 0 && translateY.outputRange[2] < 0);
    assert.ok(opacity.inputRange[2] < before && opacity.inputRange[3] > after);
    assert.deepEqual(opacity.outputRange.slice(2, 4), [0, 0]);
    if (rotate) assert.deepEqual(rotate.inputRange, translateY.inputRange);
  }
  assert.ok(falling >= 18);
  await act(async () => tree.unmount());
});

test('all icon packs have 4 or 8 icons, localized names, valid iOS variants and complete native assets', () => {
  const { isIosVariantsIcon } = require('expo-alternate-app-icons/plugin/build/utils');
  assert.equal(APP_ICON_PACKS.length, 8);
  assert.deepEqual(APP_ICON_PACKS.map(pack => pack.icons.length), [8, 4, 8, 4, 8, 8, 8, 8]);
  for (const pack of APP_ICON_PACKS) {
    assert.ok(pack.icons.length === 4 || pack.icons.length === 8, `${pack.id} must have 4 or 8 icons`);
  }
  assert.equal(APP_ICONS.length, 56);
  assert.equal(new Set(APP_ICONS.map(icon => icon.id)).size, APP_ICONS.length);
  assert.equal(new Set(APP_ICONS.map(icon => icon.nativeName)).size, APP_ICONS.length);
  for (const lang of ['uk', 'en']) {
    const labels = require('../src/locales/' + lang + '.js').default.settings.app_icon_screen;
    for (const pack of APP_ICON_PACKS) assert.ok(labels.packs[pack.id], pack.id);
    for (const { id } of APP_ICONS) assert.ok(labels.icons[id], id);
  }

  const readPng = relPath => fs.readFileSync(path.join(__dirname, '../assets/app-icons', relPath));
  const assertPng = (relPath, size, colorType) => {
    const png = readPng(relPath);
    assert.equal(png.readUInt32BE(16), size, relPath + ' width');
    assert.equal(png.readUInt32BE(20), size, relPath + ' height');
    assert.equal(png[25], colorType, relPath + ' colorType');
  };

  assertPng('classic-tinted.png', 1024, 2);

  for (const icon of APP_ICONS) {
    assert.ok(fs.existsSync(path.join(__dirname, '../assets/app-icons/preview', icon.id + '.png')), icon.id + ' preview');
    if (icon.hasDistinctDark) {
      assert.ok(fs.existsSync(path.join(__dirname, '../assets/app-icons/preview', icon.id + '-dark.png')), icon.id + ' dark preview');
      assertPng(icon.id + '-dark.png', 1024, 2);
    }
    if (!icon.nativeName) continue;
    assert.match(icon.nativeName, /^[A-Z][A-Za-z0-9]+$/);
    const variants = {
      light: `./assets/app-icons/${icon.id}.png`,
      dark: `./assets/app-icons/${icon.hasDistinctDark ? `${icon.id}-dark` : icon.id}.png`,
      tinted: `./assets/app-icons/${icon.id}-tinted.png`,
    };
    assert.equal(isIosVariantsIcon(variants), true, icon.id + ' iOS variants');
    assertPng(icon.id + '-tinted.png', 1024, 2);
    assertPng(icon.id + '-monochrome.png', 432, 6);
    if (icon.hasBackgroundImage) {
      assertPng(icon.id + '.png', 1024, 2);
      assertPng(icon.id + '-adaptive.png', 1024, 6);
      assertPng(icon.id + '-background.png', 432, 2);
    }
  }
});

test('Orbit previews are free, switching requires Premium and all 32 existing icons remain free', async () => {
  const gems = ['opal', 'jade', 'garnet', 'sapphire', 'amethyst', 'citrine', 'aquamarine', 'tourmaline'];
  const glass = ['prism', 'crystal', 'breeze', 'petal', 'dew', 'honey', 'indigo', 'duet'];
  const microworlds = ['carpathians', 'dunes', 'tide', 'fuji', 'lights', 'metropolis', 'flight', 'jungle'];
  assert.deepEqual(APP_ICONS.filter(icon => icon.premium).map(icon => icon.id), [...gems, ...glass, ...microworlds]);
  assert.equal(APP_ICONS.filter(icon => !icon.premium).length, 32);
  const { service, calls } = setup('ios');
  await assert.rejects(service.setAppIcon('jade'), /Unavailable/);
  const routes = [];
  const Screen = loadScreen({ os: 'ios', service, lang: 'en' });
  const navigation = { navigate: route => routes.push(route) };
  let tree;
  await act(async () => { tree = create(React.createElement(Screen, { navigation })); });
  const tile = id => tree.root.findByProps({ testID: 'app-icon-' + id });
  const gemTint = testID => tree.root.findByProps({ testID }).findAllByType('Path')[0].props.fill;
  const balloonTint = testID => tree.root.findByProps({ testID }).findAllByType('Path')[1].props.fill;
  const glassTint = testID => tree.root.findByProps({ testID }).findByType('SvgRadialGradient').findAllByType('Stop')[1].props.stopColor;
  const tints = new Map();
  await act(async () => tile('jade').props.onPress());
  assert.equal(tile('jade').props.accessibilityRole, 'button');
  assert.equal(tile('classic').props.accessibilityState.checked, true);
  const sheet = () => tree.root.findByType('BottomSheet');
  const checkHeader = (id, tint) => {
    assert.match(tint, /^#[0-9A-F]{6}$/);
    assert.equal(sheet().findByType('Ellipse').props.stroke, tint);
    assert.deepEqual(sheet().findByType('LinearGradient').props.colors, [tint + '59', tint + '30', tint + '00']);
    tints.set(id, tint);
  };
  checkHeader('jade', '#20B79C');
  const preview = () => path.basename(sheet().findByProps({ testID: 'app-icon-premium-preview' }).props.source);
  assert.equal(preview(), 'jade.svg');
  const previews = () => sheet().findAllByType('Image').map(image => path.basename(image.props.source));
  assert.deepEqual(previews(), ['opal.svg', 'garnet.svg', 'jade.svg']);
  assert.equal(sheet().props.backgroundColor, '#FFFFFF');
  assert.equal(sheet().findByProps({ accessibilityRole: 'header' }).children[0], 'PlanIt Orbit');
  assert.equal(sheet().props.accessibilityLabel, 'PlanIt Orbit');
  assert.equal(sheet().findByType('Button').props.label, 'Get Orbit');
  const labels = sheet().findAllByType('Text').flatMap(node => node.children);
  assert.ok(labels.includes('Includes “Jade” and 23 more app icons'));
  assert.ok(labels.includes('Up to 25 AI responses per day · 18+'));
  assert.ok(labels.includes('Free includes up to 3 responses per day.'));
  assert.ok(!labels.includes('No banner ads'));
  assert.equal(tile('pack-card-gems').findAllByProps({ testID: 'app-icon-premium-preview' }).length, 0);
  await act(async () => sheet().findByType('CloseButton').props.onPress());
  assert.equal(tree.root.findAllByType('BottomSheet').length, 0);
  assert.equal(tile('jade').props.accessibilityState.selected, false);
  assert.equal(gemTint('scenery-orbit-gems'), tints.get('jade'));
  const switcher = tree.root.findByType('TabSwitcher');
  assert.deepEqual(switcher.props.tabs.map(tab => tab.label), ['Light', 'Dark']);
  await act(async () => switcher.props.onTabPress('dark'));
  await act(async () => tile('jade').props.onPress());
  assert.equal(preview(), 'jade-dark.svg');
  for (const id of gems) {
    await act(async () => sheet().props.onClose());
    await act(async () => tile(id).props.onPress());
    assert.equal(preview(), id + '-dark.svg');
    assert.equal(new Set(previews()).size, 3);
    assert.ok(previews().every(file => file.endsWith('-dark.svg')));
    assert.equal(tile(id).props.accessibilityState.selected, true);
    assert.equal(tile(id).props.accessibilityState.checked, undefined);
    checkHeader(id, gemTint('scenery-orbit-gems'));
  }
  assert.equal(new Set(tints.values()).size, gems.length);
  for (const [i, id] of glass.entries()) {
    await assert.rejects(service.setAppIcon(id), /Unavailable/);
    await act(async () => sheet().props.onClose());
    await act(async () => tile(id).props.onPress());
    assert.equal(tile(id).props.accessibilityRole, 'button');
    assert.equal(tile(id).props.accessibilityState.selected, true);
    assert.deepEqual(previews(), [glass.at(i - 1), glass[(i + 1) % glass.length], id].map(name => name + '-dark.svg'));
    checkHeader(id, glassTint('scenery-glass'));
    assert.equal(gemTint('scenery-orbit-gems'), tints.get('tourmaline'));
  }
  assert.equal(new Set(tints.values()).size, gems.length + glass.length);
  assert.ok(sheet().findAllByType('Text').some(node => node.children[0] === 'Includes “Duet” and 23 more app icons'));
  for (const [i, id] of microworlds.entries()) {
    await assert.rejects(service.setAppIcon(id), /Unavailable/);
    await act(async () => sheet().props.onClose());
    await act(async () => tile(id).props.onPress());
    assert.equal(tile(id).props.accessibilityRole, 'button');
    assert.equal(tile(id).props.accessibilityState.selected, true);
    assert.deepEqual(previews(), [microworlds.at(i - 1), microworlds[(i + 1) % microworlds.length], id].map(name => name + '-dark.svg'));
    checkHeader(id, balloonTint('scenery-microworlds'));
  }
  assert.equal(new Set(tints.values()).size, gems.length + glass.length + microworlds.length);
  assert.equal(tile('jade').props.accessibilityState.selected, false);
  assert.deepEqual(routes, []);
  await act(async () => sheet().findByType('Button').props.onPress());
  assert.equal(tree.root.findAllByType('BottomSheet').length, 0);
  assert.equal(glassTint('scenery-glass'), tints.get('duet'));
  assert.equal(tile('duet').props.accessibilityState.selected, false);
  const { data, onViewableItemsChanged } = tree.root.findByType('Layout').props.listProps;
  await act(async () => onViewableItemsChanged({ viewableItems: [{ item: data[0] }] }));
  assert.equal(tree.root.findAllByProps({ testID: 'scenery-glass' }).length, 0);
  const viewableItems = data.filter(row => row.some(pack => pack.premium)).map(item => ({ item }));
  await act(async () => onViewableItemsChanged({ viewableItems }));
  assert.equal(gemTint('scenery-orbit-gems'), tints.get('tourmaline'));
  assert.equal(glassTint('scenery-glass'), tints.get('duet'));
  assert.deepEqual(routes, ['Premium']);
  assert.deepEqual(calls, []);
  await act(async () => tree.unmount());

  const Unlocked = loadScreen({ os: 'ios', service, access: { isPremium: true } });
  await act(async () => { tree = create(React.createElement(Unlocked, { navigation })); });
  await act(async () => tile('jade').props.onPress());
  assert.equal(tree.root.findAllByType('BottomSheet').length, 0);
  assert.equal(tile('jade').props.accessibilityState.checked, true);
  assert.equal(gemTint('hero-orbit-gems'), tints.get('jade'));
  assert.deepEqual(calls, ['Jade']);
  await act(async () => tile('tourmaline').props.onPress());
  assert.equal(tile('tourmaline').props.accessibilityState.checked, true);
  assert.equal(gemTint('hero-orbit-gems'), tints.get('tourmaline'));
  assert.equal(gemTint('scenery-orbit-gems'), tints.get('tourmaline'));
  assert.deepEqual(calls, ['Jade', 'Tourmaline']);
  await act(async () => tile('dew').props.onPress());
  assert.equal(tree.root.findAllByType('BottomSheet').length, 0);
  assert.equal(tile('dew').props.accessibilityState.checked, true);
  assert.equal(path.basename(tile('hero-preview').props.source), 'dew.png');
  assert.equal(gemTint('scenery-orbit-gems'), tints.get('tourmaline'));
  assert.equal(glassTint('hero-glass'), glassTint('scenery-glass'));
  const dew = glassTint('hero-glass');
  await act(async () => tile('petal').props.onPress());
  assert.notEqual(glassTint('hero-glass'), dew);
  assert.equal(glassTint('hero-glass'), glassTint('scenery-glass'));
  assert.deepEqual(calls, ['Jade', 'Tourmaline', 'Dew', 'Petal']);
  await act(async () => tile('fuji').props.onPress());
  assert.equal(tile('fuji').props.accessibilityState.checked, true);
  assert.equal(balloonTint('hero-microworlds'), tints.get('fuji'));
  assert.equal(path.basename(tile('hero-preview').props.source), 'fuji.png');
  assert.equal(calls.at(-1), 'Fuji');
  await act(async () => tree.unmount());
});

test('each Microworlds icon uses its registered name on iOS and after backgrounding on Android', async () => {
  const ios = setup('ios', true, 'PlanItAppIcon');
  const android = setup('android');
  for (const { id, nativeName } of APP_ICON_PACKS.find(pack => pack.id === 'microworlds').icons) {
    await ios.service.setAppIcon(id, true);
    assert.equal(ios.calls.at(-1), nativeName);
    assert.equal(ios.service.getAppIconId(), id);
    await android.service.setAppIcon(id, true);
    assert.notEqual(android.native.getAppIconName(), nativeName);
    await android.change('background');
    assert.equal(android.native.getAppIconName(), nativeName);
    assert.equal(android.service.getAppIconId(), id);
  }
});

test('Android cancels a pending Liquid Glass icon on sign-out before the app goes into the background', async () => {
  const { service, calls, change } = setup('android');
  await service.setAppIcon('prism', true);
  assert.equal(service.getAppIconId(), 'prism');
  service.cancelPendingPremiumIcon();
  await change('background');
  assert.equal(service.getAppIconId(), 'classic');
  assert.deepEqual(calls, []);
  await service.setAppIcon('indigo', true);
  await change('background');
  assert.deepEqual(calls, ['Indigo']);
});

test('opening and closing Orbit keeps the same animation loops and only updates the previewed tile', async () => {
  const { service } = setup('ios');
  const spy = { timings: [], springs: [], parallels: [], starts: [], stops: [] };
  const Screen = loadScreen({ os: 'ios', service, animSpy: spy });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  const tileIds = new Set(APP_ICONS.map(icon => 'app-icon-' + icon.id));
  const tiles = () => tree.root.findAllByType('SelectionButton').map(node => node.props).filter(props => tileIds.has(props.testID));
  const running = spy.starts.length;
  assert.equal(running, 3);
  for (const id of ['app-icon-jade', 'app-icon-honey']) {
    const before = tiles();
    assert.equal(before.length, tileIds.size);
    const changed = () => tiles().filter((props, index) => props !== before[index]).map(props => props.testID);
    const selected = before.find(props => props.testID === id);
    await act(async () => selected.onPress());
    assert.deepEqual(changed(), [id]);
    assert.equal(spy.stops.length, 0);
    assert.equal(spy.timings.length, running);
    await act(async () => tree.root.findByType('BottomSheet').props.onClose());
    assert.deepEqual(changed(), [id]);
    assert.equal(spy.starts.length, running);
    assert.equal(spy.stops.length, 0);
  }
  await act(async () => tree.unmount());
  assert.equal(spy.stops.length, running);
});

test('the Orbit sheet explains the selected icon and benefits, then opens Premium only after dismissal', async () => {
  const { service, calls } = setup('android');
  const routes = [];
  let finishDismiss;
  const Screen = loadScreen({
    os: 'android', colorScheme: 'dark', accent: 'green', service, dismissSheet: close => { finishDismiss = close; },
  });
  const navigation = { navigate: route => routes.push(route) };
  let tree;
  await act(async () => { tree = create(React.createElement(Screen, { navigation })); });
  await act(async () => tree.root.findByProps({ testID: 'app-icon-sapphire' }).props.onPress());
  const sheet = tree.root.findByType('BottomSheet');
  assert.equal(sheet.props.backgroundColor, '#1E1E22');
  const colors = require('../src/config/themes.js').default.getColors('dark', 'green');
  assert.equal(sheet.findByType('Ellipse').props.stroke, '#487CF2');
  assert.deepEqual(sheet.findByType('LinearGradient').props.colors, ['#487CF259', '#487CF230', '#487CF200']);
  assert.equal(sheet.findByType('Cloud').props.color, colors.accentTextColor);
  assert.equal(path.basename(sheet.findByProps({ testID: 'app-icon-premium-preview' }).props.source), 'sapphire.svg');
  assert.equal(sheet.props.closeAccessibilityLabel, 'Закрити');
  const content = sheet.findByType('SheetScrollView');
  assert.deepEqual(content.findAllByType('Text').flatMap(node => node.children), [
    'PlanIt Orbit', '«Сапфір» і ще 23 іконки за підпискою',
    'До 25 відповідей ШІ на добу · 18+', 'Без підписки — до 3 відповідей на добу.',
    '500 МБ у хмарі', 'У 10 разів більше місця для файлів.',
    'Плани без обмежень', 'План на тиждень врахує зміни в розкладі.',
    'Серії завдань', 'Повтори, шаблони й групове редагування.',
    'Таймер фокусування', 'Запуск із блока плану й облік залишку часу.',
    'Власне оформлення', 'Теми, фони, стилі карток і віджетів.',
    'Без рекламних банерів',
  ]);
  assert.equal(content.findAllByType('Button').length, 0);
  const button = sheet.findByType('Button');
  assert.equal(button.props.label, 'Отримати Orbit');
  assert.equal(button.props.themeColors, colors);
  assert.equal(button.props.color, undefined);
  await act(async () => button.props.onPress());
  assert.deepEqual(routes, []);
  await act(async () => finishDismiss());
  assert.deepEqual(routes, ['Premium']);
  assert.equal(tree.root.findAllByType('BottomSheet').length, 0);
  assert.equal(service.getAppIconId(), 'classic');
  assert.deepEqual(calls, []);
  await act(async () => tree.unmount());
});

test('the Orbit preview leaves room for the benefits and subscription button with large text', async () => {
  const { service } = setup('ios');
  const dimensions = { width: 390, height: 844, fontScale: 1 };
  const Screen = loadScreen({ os: 'ios', service, dimensions, access: { account: { trialAvailable: true } } });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  await act(async () => tree.root.findByProps({ testID: 'app-icon-jade' }).props.onPress());
  const sheet = tree.root.findByType('BottomSheet');
  const regularHeight = sheet.props.snapPoints[0];
  dimensions.fontScale = 1.6;
  await act(async () => tree.update(React.createElement(Screen)));
  assert.ok(sheet.props.snapPoints[0] < regularHeight);
  const scroll = sheet.findByType('SheetScrollView');
  await act(async () => scroll.props.onContentSizeChange(390, 1100));
  const { getSheetUsableHeight } = require('../src/config/layoutMetrics.js');
  assert.deepEqual(sheet.props.snapPoints, [getSheetUsableHeight(dimensions.height, 44)]);
  assert.equal(scroll.findAllByType('Button').length, 0);
  assert.equal(sheet.findByType('Button').props.label, 'Спробувати безкоштовно');
  await act(async () => tree.unmount());
});

test('Orbit checks limits once for all previews without sending a command and offers a trial only when available', async () => {
  const { service } = setup('ios');
  const access = { account: { trialAvailable: true } };
  const requests = [];
  const Screen = loadScreen({
    os: 'ios', service, access, user: { uid: 'verified', emailVerified: true },
    requestTaskAssistant: async (...args) => {
      requests.push(args);
      return { quota: { limits: { premium: 40, free: 5 } } };
    },
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  assert.equal(requests.length, 1);
  assert.equal(tree.root.findAllByType('BottomSheet').length, 0);
  await act(async () => tree.root.findByProps({ testID: 'app-icon-jade' }).props.onPress());
  const sheet = tree.root.findByType('BottomSheet');
  const labels = () => tree.root.findByType('BottomSheet').findAllByType('Text').flatMap(node => node.children);
  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], 'verified');
  assert.equal(requests[0].length, 2);
  assert.ok(labels().includes('До 40 відповідей ШІ на добу · 18+'));
  assert.ok(labels().includes('Без підписки — до 5 відповідей на добу.'));
  assert.equal(sheet.findByType('Button').props.label, 'Спробувати безкоштовно');
  assert.ok(labels().includes('7 днів без картки й автоматичного продовження.'));
  access.purchasePending = true;
  await act(async () => tree.update(React.createElement(Screen)));
  assert.equal(sheet.findByType('Button').props.label, 'Отримати Orbit');
  assert.ok(!labels().some(text => text.includes('7 днів без картки')));
  await act(async () => sheet.props.onClose());
  await act(async () => tree.root.findByProps({ testID: 'app-icon-opal' }).props.onPress());
  assert.equal(requests.length, 1);
  assert.ok(labels().includes('До 40 відповідей ШІ на добу · 18+'));
  await act(async () => tree.unmount());
  assert.equal(requests[0][1].aborted, true);
});

test('a delayed quota response leaves the open Orbit offer unchanged and applies to the next preview', async () => {
  const { service } = setup('ios');
  let resolveQuota;
  const Screen = loadScreen({
    os: 'ios', service, user: { uid: 'verified', emailVerified: true },
    requestTaskAssistant: () => new Promise(resolve => { resolveQuota = resolve; }),
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  const open = () => act(async () => tree.root.findByProps({ testID: 'app-icon-tourmaline' }).props.onPress());
  const sheet = () => tree.root.findByType('BottomSheet');
  const labels = () => sheet().findAllByType('Text').flatMap(node => node.children);
  await open();
  const first = labels();
  assert.ok(first.includes('Щоденний ліміт відповідей ШІ · 18+'));
  assert.ok(first.includes('Без підписки ліміт оновлюється щодоби.'));
  await act(async () => resolveQuota({ quota: {} }));
  assert.deepEqual(labels(), first);
  await act(async () => sheet().props.onClose());
  await open();
  assert.ok(labels().includes('До 25 відповідей ШІ на добу · 18+'));
  assert.ok(labels().includes('Без підписки — до 3 відповідей на добу.'));
  await act(async () => tree.unmount());
});

test('Orbit skips the quota check when offline, unfocused, unverified or already subscribed', async () => {
  const { service } = setup('ios');
  let requests = 0;
  for (const options of [
    { isOnline: false },
    { isFocused: false },
    { user: { uid: 'unverified', emailVerified: false } },
    { access: { isPremium: true } },
  ]) {
    const Screen = loadScreen({
      os: 'ios', service, user: { uid: 'verified', emailVerified: true }, ...options,
      requestTaskAssistant: async () => { requests++; return { quota: {} }; },
    });
    let tree;
    await act(async () => { tree = create(React.createElement(Screen)); });
    assert.equal(requests, 0);
    await act(async () => tree.unmount());
  }
});

test('Orbit keeps the offer usable when the AI quota is unavailable or the assistant is disabled', async () => {
  const { service } = setup('android');
  for (const taskAssistantEnabled of [true, false]) {
    let requests = 0;
    const Screen = loadScreen({
      os: 'android', service, taskAssistantEnabled, user: { uid: 'verified', emailVerified: true },
      requestTaskAssistant: async () => { requests++; throw new Error('unavailable'); },
    });
    let tree;
    await act(async () => { tree = create(React.createElement(Screen)); });
    await act(async () => tree.root.findByProps({ testID: 'app-icon-opal' }).props.onPress());
    const sheet = tree.root.findByType('BottomSheet');
    const labels = sheet.findAllByType('Text').flatMap(node => node.children);
    assert.equal(requests, taskAssistantEnabled ? 1 : 0);
    assert.equal(labels.includes('Щоденний ліміт відповідей ШІ · 18+'), taskAssistantEnabled);
    assert.ok(!labels.includes('До 25 відповідей ШІ на добу · 18+'));
    assert.ok(labels.includes('Плани без обмежень'));
    assert.ok(labels.includes(taskAssistantEnabled ? 'Без підписки ліміт оновлюється щодоби.'
      : 'Без підписки — один план за 7 днів.'));
    assert.equal(sheet.findByType('Button').props.label, 'Отримати Orbit');
    await act(async () => tree.unmount());
  }
});

test('an access refresh drops the Orbit offer without changing the icon or reopening the sheet later', async () => {
  const { service, calls } = setup('ios');
  const access = { isPremium: false };
  const Screen = loadScreen({ os: 'ios', service, access });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  const jade = () => tree.root.findByProps({ testID: 'app-icon-jade' });
  await act(async () => jade().props.onPress());
  assert.ok(tree.root.findByType('BottomSheet'));
  access.isPremium = true;
  await act(async () => tree.update(React.createElement(Screen)));
  assert.equal(jade().props.accessibilityRole, 'radio');
  assert.equal(tree.root.findAllByType('BottomSheet').length, 0);
  access.isPremium = false;
  await act(async () => tree.update(React.createElement(Screen)));
  assert.equal(tree.root.findAllByType('BottomSheet').length, 0);
  assert.deepEqual(calls, []);
  await act(async () => tree.unmount());
});
