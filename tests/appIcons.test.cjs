const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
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
    if (name.endsWith('/appIcons.cjs')) return { APP_ICONS, APP_ICON_PACKS };
    if (name.endsWith('.png')) return require.resolve(path.resolve(path.dirname(filename), name));
    assert.ok(name in mocks, name);
    return mocks[name];
  };
  mod._compile(babel.transformFileSync(filename, {
    configFile: false, babelrc: false,
    plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
  }).code, filename);
  return mod.exports;
}

function setup(os, enabled = true) {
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
    expo: { requireOptionalNativeModule: () => enabled ? native : null },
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
  lang = 'uk',
  reduceMotion = false,
  isFocused = true,
  appState = { currentState: 'active', addEventListener() {} },
  animSpy = null,
}) {
  const locale = require('../src/locales/' + lang + '.js').default;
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
    View: 'View', StyleSheet: { create: styles => styles, hairlineWidth: 1, absoluteFill },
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
    Check: IconMock('Check'),
    CompassTool: IconMock('CompassTool'),
    FlowerLotus: IconMock('FlowerLotus'),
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
    G: 'G',
    Defs: 'Defs',
    Line: 'Line',
    LinearGradient: 'SvgLinearGradient',
    Path: 'Path',
    Stop: 'Stop',
  };
  const iconPackShowcase = load('../src/pages/Settings/components/preferences/IconPackShowcase.jsx', {
    react: React,
    'react-native': reactNativeMock,
    'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
    'phosphor-react-native': phosphorMock,
    'react-native-svg': svgMock,
    '../../../../config/uiTokens': uiTokensMock,
  });
  const winterShowcase = load('../src/pages/Settings/components/preferences/WinterIconShowcase.jsx', {
    react: React,
    'react-native': reactNativeMock,
    'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
    'phosphor-react-native': phosphorMock,
    'react-native-svg': svgMock,
    '../../../../config/uiTokens': uiTokensMock,
    './IconPackShowcase': iconPackShowcase,
  });

  return load('../src/pages/Settings/components/preferences/AppIconSettings.jsx', {
    react: React,
    'react-native': reactNativeMock,
    '@react-navigation/native': { useIsFocused: () => isFocused },
    'expo-linear-gradient': {
      LinearGradient: 'LinearGradient',
    },
    'phosphor-react-native': phosphorMock,
    './IconPackShowcase': iconPackShowcase,
    './WinterIconShowcase': winterShowcase,
    '../../../../layouts/SettingsScreenLayout': 'Layout',
    '../../../../components/ui/SelectionButton': 'SelectionButton',
    '../../../../context/ScheduleProvider': { useScheduleData: () => ({ lang }) },
    '../../../../context/AppDialogContext': { useAppDialog: () => dialog },
    '../../../../hooks/useAppTheme': () => ({ colors: { accentColor: '#2563EB', textOnAccent: '#FFFFFF' }, colorScheme }),
    '../../../../hooks/useReducedMotionPreference': () => reduceMotion,
    '../../../../config/uiTokens': uiTokensMock,
    '../../../../services/appIconService': service,
    '../../../../utils/haptics': { triggerHaptic() {} },
    '../../../../utils/i18n': { t: key => key.split('.').reduce((item, segment) => item[segment], locale) },
  }).default;
}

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
  const unsupported = setup('web', false).service;
  assert.equal(unsupported.supportsAppIcons, false);
  assert.equal(unsupported.getAppIconId(), 'classic');
});

test('iOS retries a rejected system request once and checks the actual icon before retrying', async () => {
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

test('iOS stops retrying in the background and reports a persistent failure only once', async () => {
  const { service, native, appState, errors } = setup('ios');
  const failure = Object.assign(new Error('Resource temporarily unavailable'), { code: 'ERR_UNEXPECTED' });
  let attempts = 0;
  native.setAlternateAppIcon = async () => {
    attempts += 1;
    throw failure;
  };
  await assert.rejects(service.setAppIcon('aurora'), failure);
  assert.equal(attempts, 2);
  assert.deepEqual(errors, [{ error: failure, context: 'app-icon-switch' }]);
  const switching = service.setAppIcon('ivory');
  appState.currentState = 'background';
  await assert.rejects(switching, failure);
  assert.equal(attempts, 3);
  assert.equal(service.getAppIconId(), 'classic');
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

test('all packs render with themed winter block, matching previews and revert after a silent Android failure', async () => {
  const { service, change, native } = setup('android');
  const alerts = [];
  const dialog = { alert: options => alerts.push(options) };
  const locale = require('../src/locales/uk.js').default;
  const Screen = loadScreen({ os: 'android', service, dialog });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  const tile = id => tree.root.findByProps({ testID: 'app-icon-' + id });
  for (const packId of ['standard', 'craft', 'worlds', 'art']) {
    assert.ok(tree.root.findByProps({ testID: `app-icon-pack-card-${packId}` }), packId);
  }
  assert.ok(tree.root.findByProps({ testID: 'app-icon-winter-card' }));
  assert.equal(tree.root.findAllByProps({ testID: 'app-icon-catalog-preview' }).length, 0);
  for (const { id } of APP_ICONS) {
    assert.equal(path.basename(tile(id).findByType('Image').props.source), id + '.png');
  }
  native.setAlternateAppIcon = async name => name;
  await act(async () => tile('santa').props.onPress());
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

test('iOS light/dark previews never change the native icon or its registered name', async () => {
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
  const light = preview.findByProps({ testID: 'app-icon-preview-light' });
  const dark = preview.findByProps({ testID: 'app-icon-preview-dark' });
  const hero = tree.root.findByProps({ testID: 'app-icon-hero-preview' });
  assert.equal(light.props.accessibilityLabel, 'Світла');
  assert.equal(dark.props.accessibilityLabel, 'Темна');
  assert.equal(light.props.accessibilityState.checked, true);
  assert.equal(service.getAppIconId(), 'classic');
  assert.equal(path.basename(hero.props.source), 'classic.png');
  await act(async () => dark.props.onPress());
  assert.equal(dark.props.accessibilityState.checked, true);
  assert.equal(path.basename(hero.props.source), 'classic.png');
  assert.equal(path.basename(tile('notebook').findByType('Image').props.source), 'notebook-dark.png');
  assert.equal(path.basename(tile('sakura').findByType('Image').props.source), 'sakura-dark.png');
  assert.equal(path.basename(tile('bauble').findByType('Image').props.source), 'bauble-dark.png');
  assert.equal(path.basename(tile('classic').findByType('Image').props.source), 'classic.png');
  assert.deepEqual(calls, []);
  await act(async () => tile('notebook').props.onPress());
  await act(async () => tile('polaris').props.onPress());
  assert.equal(dark.props.accessibilityState.checked, true);
  assert.equal(path.basename(hero.props.source), 'polaris.png');
  await act(async () => light.props.onPress());
  assert.equal(light.props.accessibilityState.checked, true);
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
  assert.equal(tree.root.findByProps({ testID: 'app-icon-preview-dark' }).props.accessibilityState.checked, true);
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
  for (const packId of ['standard', 'craft', 'worlds', 'art']) {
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

  // Only 3 shared native-driver loops drive the ENTIRE screen (Hero + all 5 themed packs + scenery).
  assert.equal(spy.starts.length, 3);
  for (const timing of spy.timings) {
    assert.equal(timing.config.useNativeDriver, true);
  }

  // Signature animated vector scenery is mounted on each pack card (orbit, compass, swaying branch, prism, spinning snowflake).
  for (const sceneryId of [
    'scenery-orbit-standard',
    'scenery-compass-craft',
    'scenery-branch-worlds',
    'scenery-prism-art',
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
  });
  assert.equal(reducedSpy.parallels.length, 0);
  await act(async () => tree.unmount());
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
  assert.equal(APP_ICON_PACKS.length, 5);
  assert.deepEqual(APP_ICON_PACKS.map(pack => pack.icons.length), [8, 4, 8, 4, 8]);
  for (const pack of APP_ICON_PACKS) {
    assert.ok(pack.icons.length === 4 || pack.icons.length === 8, `${pack.id} must have 4 or 8 icons`);
  }
  assert.equal(APP_ICONS.length, 32);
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
