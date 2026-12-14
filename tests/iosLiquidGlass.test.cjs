const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');
const tinycolor = require('tinycolor2');

global.IS_REACT_ACT_ENVIRONMENT = true;
const root = path.resolve(__dirname, '..');

function loadStrict(relative, mocks) {
  const filename = path.resolve(root, relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = (name) => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    return original(name);
  };
  const code = babel.transformFileSync(filename, {
    configFile: false,
    babelrc: false,
    plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
  }).code;
  mod._compile(code, filename);
  return mod.exports;
}

const themes = loadStrict('src/config/themes.js', {}).default;
const gradientColors = loadStrict('src/utils/gradientColors.js', {});

function loadIosGlass({ os = 'ios', version = '26.0', nativeModule = null, glassPkg = null } = {}) {
  const mod = loadStrict('src/utils/iosGlass.js', {
    'react-native': { Platform: { OS: os, Version: version } },
    expo: { requireOptionalNativeModule: (name) => (name === 'ExpoGlassEffect' ? nativeModule : null) },
    'expo-glass-effect': glassPkg || {},
    './gradientColors': gradientColors,
  });
  mod.__resetIOSGlassCacheForTests();
  return mod;
}

test('iosGlass detects native Liquid Glass only when binary and iOS 26 API both support it', () => {
  const existingDevClient = loadIosGlass({ os: 'ios', version: '26.0', nativeModule: null });
  assert.equal(existingDevClient.isNativeLiquidGlassSupported(), false);
  assert.equal(existingDevClient.resolveGlassMaterialMode({ platform: 'ios', blurEnabled: true, reduceTransparency: false }), 'blur-glass');

  const olderIos = loadIosGlass({
    os: 'ios',
    version: '18.5',
    nativeModule: { isLiquidGlassAvailable: false, isGlassEffectAPIAvailable: false },
  });
  assert.equal(olderIos.isNativeLiquidGlassSupported(), false);
  assert.equal(olderIos.resolveGlassMaterialMode({ platform: 'ios', blurEnabled: true, reduceTransparency: false }), 'blur-glass');

  const ios26WithGlass = loadIosGlass({
    os: 'ios',
    version: '26.1',
    nativeModule: { isLiquidGlassAvailable: true, isGlassEffectAPIAvailable: true },
    glassPkg: { GlassView: 'GlassView', GlassContainer: 'GlassContainer' },
  });
  assert.equal(ios26WithGlass.isNativeLiquidGlassSupported(), true);
  assert.equal(ios26WithGlass.resolveGlassMaterialMode({ platform: 'ios', blurEnabled: true, reduceTransparency: false }), 'native-glass');
  assert.equal(ios26WithGlass.resolveGlassMaterialMode({ platform: 'ios', blurEnabled: true, liquidGlassEnabled: false, reduceTransparency: false }), 'blur-glass', 'Liquid Glass can be disabled while keeping blur active');
  assert.equal(ios26WithGlass.resolveGlassMaterialMode({ platform: 'ios', blurEnabled: false, liquidGlassEnabled: true, reduceTransparency: false }), 'solid', 'disabling blur turns off Liquid Glass too');
  assert.equal(ios26WithGlass.resolveGlassMaterialMode({ platform: 'ios', blurEnabled: true, reduceTransparency: true }), 'native-glass', 'iOS 26 UIGlassEffect handles system transparency settings natively');
  assert.equal(ios26WithGlass.resolveGlassMaterialMode({ platform: 'ios', blurEnabled: true, reduceTransparency: false, allowNativeGlass: false }), 'blur-glass');
  assert.equal(ios26WithGlass.resolveGlassMaterialMode({ platform: 'ios', blurEnabled: true, reduceTransparency: true, allowNativeGlass: false }), 'solid');
  assert.equal(ios26WithGlass.resolveGlassMaterialMode({ platform: 'ios', blurEnabled: false, reduceTransparency: false }), 'solid');
  assert.equal(olderIos.resolveGlassMaterialMode({ platform: 'ios', blurEnabled: true, reduceTransparency: true }), 'solid');
  assert.equal(ios26WithGlass.resolveGlassMaterialMode({ platform: 'android', blurEnabled: true, reduceTransparency: false }), 'solid');
  assert.equal(ios26WithGlass.resolveGlassMaterialMode({ platform: 'web', blurEnabled: true, reduceTransparency: false }), 'web-glass');
});

test('iosGlass maps Apple system materials and surface tokens across Light, Dark, and OLED modes', () => {
  const iosGlass = loadIosGlass();
  assert.equal(iosGlass.getIOSBlurTint('light', 'chrome'), 'systemChromeMaterialLight');
  assert.equal(iosGlass.getIOSBlurTint('dark', 'chrome'), 'systemChromeMaterialDark');
  assert.equal(iosGlass.getIOSBlurTint('oled', 'thin'), 'systemThinMaterialDark');
  assert.equal(iosGlass.getIOSBlurTint('light', 'ultraThin'), 'systemUltraThinMaterialLight');

  for (const mode of ['light', 'dark', 'oled']) {
    const colors = themes.getColors(mode, 'blue');
    const tokens = iosGlass.getGlassSurfaceTokens({ themeColors: colors, mode, variant: 'control' });
    assert.equal(tokens.colorScheme, mode === 'light' ? 'light' : 'dark');
    assert.ok(tinycolor(tokens.veilColor).isValid(), `${mode} veilColor`);
    assert.ok(tinycolor(tokens.rimColor).isValid(), `${mode} rimColor`);
  }
  assert.equal(
    iosGlass.getGlassSurfaceTokens({ themeColors: themes.getColors('dark', 'blue'), mode: 'dark', rawMode: 'system', variant: 'control' }).colorScheme,
    'auto',
    'system theme lets UIKit track iOS appearance natively',
  );
});

test('AppGlass selects native GlassView, iOS BlurView, or solid View according to capability and accessibility', async (t) => {
  async function mountGlass({ os = 'ios', blur = true, reduceTransparency = false, nativeSupported = false, props = {} }) {
    const iosGlass = loadIosGlass({
      os,
      version: nativeSupported ? '26.1' : '18.4',
      nativeModule: nativeSupported ? { isLiquidGlassAvailable: true, isGlassEffectAPIAvailable: true } : null,
      glassPkg: nativeSupported ? { GlassView: 'NativeGlassView', GlassContainer: 'NativeGlassContainer' } : null,
    });
    const colors = themes.getColors('dark', 'blue');
    const { default: AppGlass, AppGlassGroup } = loadStrict('src/components/ui/AppGlass.jsx', {
      react: React,
      'react-native': {
        Platform: { OS: os },
        StyleSheet: { create: (v) => v, absoluteFill: { position: 'absolute' }, hairlineWidth: 1 },
        View: 'View',
      },
      'expo-blur': { BlurView: 'BlurView' },
      'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
      '../../context/ScheduleProvider': { useScheduleData: () => ({ global: { blur, theme: ['dark', 'blue'] } }) },
      '../../hooks/useAppTheme': { __esModule: true, default: () => ({ mode: 'dark', colors, colorScheme: 'dark' }) },
      '../../hooks/useReduceTransparencyPreference': { __esModule: true, default: () => reduceTransparency },
      '../../utils/iosGlass': iosGlass,
    });

    let tree;
    await act(async () => {
      tree = create(
        React.createElement(
          AppGlassGroup,
          { spacing: 6 },
          React.createElement(AppGlass, { interactive: true, variant: 'control', ...props }, React.createElement('Child')),
        ),
      );
    });
    t.after(async () => act(async () => tree.unmount()));
    return tree;
  }

  const nativeTree = await mountGlass({ nativeSupported: true, props: { elevated: true } });
  assert.equal(nativeTree.root.findAllByType('NativeGlassContainer').length, 1);
  const glass = nativeTree.root.findByType('NativeGlassView');
  assert.equal(glass.props.isInteractive, true);
  assert.equal(glass.props.colorScheme, 'dark');
  assert.equal(glass.props.glassEffectStyle, 'regular');
  const nativeStyle = Object.assign({}, ...glass.props.style.flat().filter(Boolean));
  assert.equal(nativeStyle.shadowOpacity, undefined);
  assert.equal(nativeStyle.backgroundColor, undefined);
  assert.equal(nativeTree.root.findAllByType('BlurView').length, 0);

  const blurTree = await mountGlass({ nativeSupported: false });
  assert.equal(blurTree.root.findAllByType('NativeGlassView').length, 0);
  const blur = blurTree.root.findByType('BlurView');
  assert.equal(blur.props.tint, 'systemUltraThinMaterialDark');
  assert.equal(blurTree.root.findAllByType('LinearGradient').length, 0, 'no synthetic linear gradient glare over native iOS blur');

  const reducedLegacyTree = await mountGlass({ nativeSupported: false, reduceTransparency: true });
  assert.equal(reducedLegacyTree.root.findAllByType('NativeGlassView').length, 0);
  assert.equal(reducedLegacyTree.root.findAllByType('BlurView').length, 0);
  const solidHost = reducedLegacyTree.root.findAllByType('View')[0];
  const flatSolidHost = Object.assign({}, ...[].concat(solidHost.props.style).flat(Infinity).filter(Boolean));
  assert.notEqual(flatSolidHost.overflow, 'hidden', 'solid AppGlass outer host stays unclipped so iOS shadows are preserved');

  const blurOffTree = await mountGlass({ nativeSupported: true, blur: false });
  assert.equal(blurOffTree.root.findAllByType('NativeGlassView').length, 0);
  assert.equal(blurOffTree.root.findAllByType('BlurView').length, 0);

  const androidTree = await mountGlass({ os: 'android', nativeSupported: true });
  assert.equal(androidTree.root.findAllByType('NativeGlassView').length, 0);
  assert.equal(androidTree.root.findAllByType('BlurView').length, 0);

  const darkColors = themes.getColors('dark', 'cyan');
  const iosGlass = loadIosGlass();
  const controlTokens = iosGlass.getGlassSurfaceTokens({
    themeColors: darkColors,
    mode: 'dark',
    variant: 'control',
    tintColor: darkColors.accentColor,
  });
  assert.equal(controlTokens.solidBackground, darkColors.backgroundColor2, 'tinted control glass keeps legible surface background in solid fallback');
  assert.ok(tinycolor.readability(darkColors.accentTextColor, controlTokens.solidBackground) >= 4.5);
});

test('EdgeGradientScrim renders seamless multi-stop gradients on iOS only', async (t) => {
  const loadScrim = (os, reduced = false) => loadStrict('src/components/ui/EdgeGradientScrim.jsx', {
    react: React,
    '../../hooks/useReduceTransparencyPreference': { __esModule: true, default: () => reduced },
    'react-native': {
      Platform: { OS: os },
      StyleSheet: { create: (v) => v, absoluteFill: { position: 'absolute' } },
      View: 'View',
    },
    'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
    '../../utils/gradientColors': gradientColors,
  });

  const iosScrim = loadScrim('ios');
  const headerStops = iosScrim.getEdgeScrimStops('#121214', 'top', 'header');
  const bottomStops = iosScrim.getEdgeScrimStops('#121214', 'bottom', 'medium');
  assert.equal(headerStops.length, 12);
  assert.equal(tinycolor(headerStops[0]).getAlpha(), 1);
  assert.equal(tinycolor(headerStops.at(-1)).getAlpha(), 0);
  assert.equal(tinycolor(bottomStops[0]).getAlpha(), 0);
  assert.ok(tinycolor(bottomStops.at(-1)).getAlpha() > 0.9);

  let iosTree;
  await act(async () => {
    iosTree = create(React.createElement(iosScrim.default, { edge: 'top', color: '#121214', height: 150, intensity: 'header' }));
  });
  t.after(async () => act(async () => iosTree.unmount()));
  const wrapper = iosTree.root.findByType('View');
  assert.equal(wrapper.props.pointerEvents, 'none');
  assert.equal(wrapper.props.accessibilityElementsHidden, true);
  assert.equal(iosTree.root.findByType('LinearGradient').props.colors.length, 12);
  const gradient = () => iosTree.root.findByType('LinearGradient').props;
  const alphaAt = position => tinycolor(gradient().colors[gradient().locations.indexOf(position)]).getAlpha();
  assert.equal(alphaAt(0), 1);
  assert.equal(alphaAt(1), 0);
  assert.ok(alphaAt(0.52) >= 0.75, 'the plain title stays legible');
  assert.ok(alphaAt(0.7) < 0.5, 'glass controls see the content below them');
  const reducedScrim = loadScrim('ios', true);
  await act(async () => iosTree.update(React.createElement(reducedScrim.default, { edge: 'top', color: '#121214', intensity: 'header' })));
  assert.deepEqual(gradient().colors, headerStops, 'Reduce Transparency keeps the stronger background');
  await act(async () => iosTree.update(React.createElement(iosScrim.default, { edge: 'bottom', color: '#121214', intensity: 'subtle' })));
  assert.equal(alphaAt(0), 0);
  assert.equal(alphaAt(1), 0.5);

  const androidScrim = loadScrim('android');
  let androidTree;
  await act(async () => {
    androidTree = create(React.createElement(androidScrim.default, { edge: 'bottom', color: '#121214', height: 80 }));
  });
  t.after(async () => act(async () => androidTree.unmount()));
  assert.equal(androidTree.toJSON(), null);
});

test('AppBlur respects iOS Reduce Transparency and Apple system material tints', async (t) => {
  const mountBlur = async ({ reduceTransparency = false, material = 'header', tint }) => {
    const iosGlass = loadIosGlass();
    const AppBlur = loadStrict('src/components/ui/AppBlur.jsx', {
      react: React,
      'react-native': {
        Platform: { OS: 'ios' },
        StyleSheet: { absoluteFill: { position: 'absolute' } },
        useColorScheme: () => 'dark',
      },
      'react-native-reanimated': {
        __esModule: true,
        default: { View: 'AnimatedView' },
        interpolateColor: (_p, _r, colors) => colors[0],
        useAnimatedStyle: (fn) => fn(),
      },
      'expo-blur': { BlurView: 'BlurView' },
      '@react-navigation/native': { useNavigationState: (selector) => selector({ index: 0, routes: [{ name: 'ScheduleTab' }] }) },
      '../../context/ScheduleProvider': { useScheduleData: () => ({ global: { blur: true, theme: ['oled', 'blue'] } }) },
      '../../config/themes': { __esModule: true, default: themes },
      '../../hooks/useReduceTransparencyPreference': { __esModule: true, default: () => reduceTransparency },
      '../../utils/iosGlass': iosGlass,
    }).default;
    let tree;
    await act(async () => { tree = create(React.createElement(AppBlur, { material, tint, pointerEvents: 'none' })); });
    t.after(async () => act(async () => tree.unmount()));
    return tree;
  };

  const blurred = await mountBlur({ reduceTransparency: false, material: 'chrome' });
  assert.equal(blurred.root.findByType('BlurView').props.tint, 'systemChromeMaterialDark');
  assert.equal(blurred.root.findByType('BlurView').props.pointerEvents, 'none');

  const customTint = await mountBlur({ reduceTransparency: false, tint: 'light' });
  assert.equal(customTint.root.findByType('BlurView').props.tint, 'light');

  const solid = await mountBlur({ reduceTransparency: true });
  assert.equal(solid.root.findAllByType('BlurView').length, 0);
  assert.equal(solid.root.findByType('AnimatedView').props.pointerEvents, 'none');
});

test('usesFloatingBottomNavigation distinguishes floating and native Liquid Glass bars from attached styles', () => {
  const loadMetrics = (osVersion, nativeGlassAvailable = null) => loadStrict('src/navigation/navigationMetrics.js', {
    'react-native': { Platform: { OS: 'ios', Version: osVersion } },
    expo: {
      requireOptionalNativeModule: (name) => (
        name === 'ExpoGlassEffect' && nativeGlassAvailable !== null
          ? { isLiquidGlassAvailable: nativeGlassAvailable }
          : null
      ),
    },
    'expo-constants': {
      __esModule: true,
      default: { executionEnvironment: 'standalone' },
      ExecutionEnvironment: { StoreClient: 'storeClient' },
    },
  });

  const ios26 = loadMetrics('26.0');
  assert.equal(ios26.usesFloatingBottomNavigation('liquidGlass'), true);
  assert.equal(ios26.usesFloatingBottomNavigation('floating'), true);
  assert.equal(ios26.usesFloatingBottomNavigation('classic'), false);
  assert.equal(ios26.usesFloatingBottomNavigation('dot'), false);
  assert.deepEqual(ios26.getAvailableNavigationStyleKeys(), ['classic', 'floating', 'dot', 'liquidGlass']);

  const ios26Compat = loadMetrics('26.0', false);
  assert.equal(ios26Compat.isLiquidGlassNavigationSupported(), false, 'hides Liquid Glass when system compatibility mode disables it');
  assert.deepEqual(ios26Compat.getAvailableNavigationStyleKeys(), ['classic', 'floating', 'dot']);

  const ios18 = loadMetrics('18.2');
  assert.equal(ios18.usesFloatingBottomNavigation('liquidGlass'), false, 'older iOS falls back to classic');
  assert.deepEqual(ios18.getAvailableNavigationStyleKeys(), ['classic', 'floating', 'dot']);
  assert.equal(ios18.usesFloatingBottomNavigation('floating'), true);

  assert.equal(ios26.getFloatingActionGap({ navigationStyle: 'liquidGlass' }), 0, 'native bar height already includes the gap');
  assert.equal(ios26.getFloatingActionGap({ navigationStyle: 'liquidGlass', liquidGlass: false }), 16, 'custom bar replaces the native one');
  assert.equal(ios26.getFloatingActionGap({ navigationStyle: 'liquidGlass', blur: false }), 16);
  assert.equal(ios26.getFloatingActionGap({ navigationStyle: 'floating' }), 16);
  assert.equal(ios18.getFloatingActionGap({ navigationStyle: 'liquidGlass' }), 16);

  assert.equal(ios26.usesNativeCreateButton({ navigationStyle: 'liquidGlass' }), true);
  assert.equal(ios26.usesNativeCreateButton({ navigationStyle: 'liquidGlass', liquidGlass: false }), false);
  assert.equal(ios26.usesNativeCreateButton({ navigationStyle: 'floating' }), false);
  assert.equal(loadMetrics('27.0').usesNativeCreateButton({ navigationStyle: 'liquidGlass' }), true, 'iOS 27 detaches the prominent tab');
  assert.equal(ios18.usesNativeCreateButton({ navigationStyle: 'liquidGlass' }), false);

  // First launch on an iOS 26+ iPhone defaults to Liquid Glass even when cloud synced an Android/Web style.
  assert.equal(ios26.resolveInitialDeviceNavigationStyle('floating'), 'liquidGlass');
  assert.equal(ios26.resolveInitialDeviceNavigationStyle('classic'), 'liquidGlass');
  assert.equal(ios26.resolveInitialDeviceNavigationStyle(undefined), 'liquidGlass');
  assert.equal(ios26.resolveCloudNavigationStyle('liquidGlass', 'floating'), 'floating', 'saving liquidGlass on iPhone keeps Android/Web choice in cloud');
  assert.equal(ios26.resolveCloudNavigationStyle('dot', 'floating'), 'dot');
  assert.equal(ios18.resolveInitialDeviceNavigationStyle('floating'), 'floating', 'older iOS inherits synced cross-platform preference');
});

test('NavigationSettings shows a blur/Liquid Glass disabled notice with a Theme link when Liquid Glass is available', async (t) => {
  const mountNavSettings = async ({ osVersion = '26.1', blur = false, liquidGlass = true }) => {
    const navigated = [];
    const metrics = loadStrict('src/navigation/navigationMetrics.js', {
      'react-native': { Platform: { OS: 'ios', Version: osVersion } },
      expo: { requireOptionalNativeModule: () => null },
      'expo-constants': {
        __esModule: true,
        default: { executionEnvironment: 'standalone' },
        ExecutionEnvironment: { StoreClient: 'storeClient' },
      },
    });
    const NavigationSettings = loadStrict('src/pages/Settings/components/preferences/NavigationSettings.jsx', {
      react: React,
      'react-native': {
        Platform: { OS: 'ios', select: (v) => v.ios ?? v.default },
        StyleSheet: { create: (v) => v, hairlineWidth: 1 },
        View: 'View',
        Text: 'Text',
        TouchableOpacity: 'TouchableOpacity',
        Pressable: 'Pressable',
      },
      '@react-navigation/native': { useNavigation: () => ({ navigate: (route) => navigated.push(route) }) },
      'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
      'phosphor-react-native': new Proxy({}, { get: (_, name) => name }),
      '../../../../layouts/SettingsScreenLayout': ({ children }) => React.createElement('Layout', null, children),
      '../../../../components/ui/AppGlass': ({ children }) => React.createElement('AppGlass', null, children),
      '../../../../components/ui/AppSwitch': 'AppSwitch',
      '../../../../components/ui/SectionLabel': 'SectionLabel',
      '../../../../context/ScheduleProvider': {
        useScheduleData: () => ({ global: { theme: ['dark', 'blue'], blur, liquidGlass, navigationStyle: 'liquidGlass' }, lang: 'uk' }),
        useScheduleActions: () => ({ setGlobalDraft() {} }),
        useScheduleLayout: () => ({ sidebarPreference: 'auto', setSidebarPreference() {} }),
      },
      '../../../../layouts/SettingsPresentationContext': { useSettingsPresentation: () => ({ embedded: false }) },
      '../../../../components/ui/SettingsKit/SettingsGroup': 'SettingsGroup',
      '../../../../components/ui/SettingsKit/SettingsRow': 'SettingsRow',
      '../../../../config/themes': { __esModule: true, default: themes },
      '../../../../utils/i18n': { t: (key) => key },
      '../../../../navigation/navigationMetrics': metrics,
      '../../../../utils/haptics': { triggerHaptic() {} },
    }).default;
    let tree;
    await act(async () => { tree = create(React.createElement(NavigationSettings)); });
    t.after(async () => act(async () => tree.unmount()));
    return { tree, navigated };
  };

  const blurOff = await mountNavSettings({ osVersion: '26.1', blur: false, liquidGlass: false });
  assert.equal(blurOff.tree.root.findAllByProps({ testID: 'liquid-glass-blur-notice' }).length, 1);
  assert.ok(blurOff.tree.root.findByProps({ testID: 'liquid-glass-blur-notice' }).findAllByType('Text').some((n) => n.props.children === 'settings.navigation_screen.blur_disabled_notice'));
  await act(async () => blurOff.tree.root.findByProps({ testID: 'liquid-glass-open-theme' }).props.onPress());
  assert.deepEqual(blurOff.navigated, ['Theme']);

  const glassOffBlurOn = await mountNavSettings({ osVersion: '26.1', blur: true, liquidGlass: false });
  assert.equal(glassOffBlurOn.tree.root.findAllByProps({ testID: 'liquid-glass-blur-notice' }).length, 1);
  assert.ok(glassOffBlurOn.tree.root.findByProps({ testID: 'liquid-glass-blur-notice' }).findAllByType('Text').some((n) => n.props.children === 'settings.navigation_screen.liquid_glass_disabled_notice'));

  const bothOn = await mountNavSettings({ osVersion: '26.1', blur: true, liquidGlass: true });
  assert.equal(bothOn.tree.root.findAllByProps({ testID: 'liquid-glass-blur-notice' }).length, 0);

  const olderIos = await mountNavSettings({ osVersion: '18.4', blur: false });
  assert.equal(olderIos.tree.root.findAllByProps({ testID: 'liquid-glass-blur-notice' }).length, 0);
});

test('AppSwitch matches iOS 26 capsule geometry and silences UIKit haptics when hapticsEnabled is false', async (t) => {
  const flatten = (style) => Object.assign({}, ...[].concat(style).flat(Infinity).filter(Boolean));
  const mountSwitch = async ({
    os = 'ios',
    version = '26.1',
    blur = true,
    liquidGlass = true,
    hapticsEnabled = true,
    props = {},
  }) => {
    const changed = [];
    const iosGlass = loadIosGlass({ os, version });
    const AppSwitch = loadStrict('src/components/ui/AppSwitch.jsx', {
      react: React,
      'react-native': {
        Platform: { OS: os, Version: version, select: (v) => v[os] ?? v.default },
        StyleSheet: { create: (v) => v, hairlineWidth: 1 },
        Animated: {
          Value: class {
            constructor(v) { this.value = v; }
            setValue(v) { this.value = v; }
            interpolate(cfg) { return cfg; }
          },
          View: 'AnimatedView',
          timing: () => ({ start() {}, stop() {} }),
          spring: () => ({ start() {}, stop() {} }),
        },
        Easing: { out: (f) => f, cubic: (v) => v },
        Pressable: 'Pressable',
        Switch: 'NativeSwitch',
        View: 'View',
      },
      '../../context/ScheduleProvider': { useOptionalScheduleData: () => ({ global: { blur, liquidGlass, hapticsEnabled } }) },
      '../../hooks/useReducedMotionPreference': { __esModule: true, default: () => false },
      '../../utils/iosGlass': iosGlass,
    }).default;
    const colors = themes.getColors('dark', 'cyan');
    let tree;
    await act(async () => {
      tree = create(React.createElement(AppSwitch, {
        value: true,
        themeColors: colors,
        accessibilityLabel: 'Toggle',
        onValueChange: (next) => changed.push(next),
        ...props,
      }));
    });
    t.after(async () => act(async () => tree.unmount()));
    return { tree, changed, colors };
  };

  // Even when a SettingsRow passes interactive={false}, native UISwitch stays press-and-draggable on iOS 26+.
  const ios26 = await mountSwitch({ os: 'ios', version: '26.1', props: { interactive: false } });
  const wrap = ios26.tree.root.findByType('View');
  assert.equal(wrap.props.pointerEvents, 'auto', 'native UISwitch stays directly touchable/draggable for Liquid Glass lensing');
  const nativeSw = ios26.tree.root.findByType('NativeSwitch');
  assert.equal(nativeSw.props.value, true);
  assert.equal(nativeSw.props.disabled, false);
  assert.deepEqual(nativeSw.props.trackColor, {
    false: ios26.colors.backgroundColor3,
    true: ios26.colors.accentColor,
  });
  assert.equal(nativeSw.props.ios_backgroundColor, undefined, 'avoid RN ios_backgroundColor box so iOS 26 keeps its native 63x28 capsule');
  assert.equal(nativeSw.props.thumbColor, undefined, 'thumbColor stays unset so iOS 26 preserves native Liquid Glass thumb');
  await act(async () => nativeSw.props.onValueChange(false));
  assert.deepEqual(ios26.changed, [false]);

  const glassOff = await mountSwitch({ os: 'ios', version: '26.1', blur: true, liquidGlass: false });
  assert.equal(glassOff.tree.root.findAllByType('NativeSwitch').length, 0);
  assert.equal(glassOff.tree.root.findAllByType('Pressable').length, 1);
  const [iosTrack, iosThumb] = glassOff.tree.root.findAllByType('AnimatedView');
  const flatIosTrack = flatten(iosTrack.props.style);
  const flatIosThumb = flatten(iosThumb.props.style);
  assert.equal(flatIosTrack.width, 63, 'iOS fallback matches native UISwitch width');
  assert.equal(flatIosTrack.height, 28, 'iOS fallback matches native UISwitch height');
  assert.equal(flatIosTrack.borderWidth, 0, 'iOS fallback keeps borderless native capsule');
  assert.equal(flatIosThumb.width, 38, 'iOS fallback matches wide oval pill thumb width');
  assert.equal(flatIosThumb.height, 24, 'iOS fallback matches pill thumb height');

  const hapticsOff = await mountSwitch({ os: 'ios', version: '26.1', blur: true, liquidGlass: true, hapticsEnabled: false });
  assert.equal(hapticsOff.tree.root.findAllByType('NativeSwitch').length, 0, 'disabling in-app haptics avoids UIKit UISwitch hardcoded vibration');
  const [silentTrack, silentThumb] = hapticsOff.tree.root.findAllByType('AnimatedView');
  assert.equal(flatten(silentTrack.props.style).width, 63);
  assert.equal(flatten(silentThumb.props.style).width, 38);

  const blurOff = await mountSwitch({ os: 'ios', version: '26.1', blur: false, liquidGlass: true });
  assert.equal(blurOff.tree.root.findAllByType('NativeSwitch').length, 0);

  const ios18 = await mountSwitch({ os: 'ios', version: '18.5' });
  assert.equal(ios18.tree.root.findAllByType('NativeSwitch').length, 0);
  assert.equal(ios18.tree.root.findAllByType('Pressable').length, 1);

  const android = await mountSwitch({ os: 'android', version: 35 });
  assert.equal(android.tree.root.findAllByType('NativeSwitch').length, 0);
  const [androidTrack, androidThumb] = android.tree.root.findAllByType('AnimatedView');
  assert.equal(flatten(androidTrack.props.style).width, 52, 'Android keeps existing switch dimensions');
  assert.equal(flatten(androidThumb.props.style).width, 26);
});

test('AppSlider uses iOS 26 pill thumb at rest and clear Liquid Glass magnifying lens while dragging', async (t) => {
  const flatten = (style) => Object.assign({}, ...[].concat(style).flat(Infinity).filter(Boolean));
  const mountSlider = async ({ os = 'ios', blur = true, liquidGlass = true, props = {} } = {}) => {
    let panHandlers = null;
    const values = [];
    const interactions = [];
    const AppSlider = loadStrict('src/components/ui/AppSlider.jsx', {
      react: React,
      'react-native': {
        Platform: { OS: os },
        StyleSheet: { create: (v) => v, hairlineWidth: 1 },
        Animated: {
          Value: class {
            constructor(v) { this.value = v; }
            setValue(v) { this.value = v; }
          },
          View: 'AnimatedView',
          spring: () => ({ start() {}, stop() {} }),
        },
        PanResponder: {
          create: (cfg) => {
            panHandlers = cfg;
            return { panHandlers: {} };
          },
        },
        Text: 'Text',
        View: 'View',
      },
      '../../context/ScheduleProvider': { useOptionalScheduleData: () => ({ global: { blur, liquidGlass } }) },
      '../../hooks/useReducedMotionPreference': { __esModule: true, default: () => false },
      '../../utils/haptics': { triggerHaptic() {} },
      './AppGlass': 'AppGlass',
    }).default;

    const colors = themes.getColors('dark', 'pink');
    let tree;
    await act(async () => {
      tree = create(React.createElement(AppSlider, {
        testID: 'angle-slider',
        value: 90,
        min: 0,
        max: 359,
        scaleMax: 360,
        ticks: [0, 90, 180, 270],
        formatTickLabel: (v) => `${v}°`,
        themeColors: colors,
        onValueChange: (v) => values.push(v),
        onInteractionChange: (active) => interactions.push(active),
        ...props,
      }));
    });
    t.after(async () => act(async () => tree.unmount()));

    const rootView = tree.root.find((n) => n.type === 'View' && n.props.testID === 'angle-slider');
    await act(async () => rootView.props.onLayout({ nativeEvent: { layout: { width: 300 } } }));
    return { tree, getPan: () => panHandlers, values, interactions };
  };

  // iOS with Liquid Glass ON: 38x24 white pill at rest -> 54x32 clear AppGlass lens while dragging -> back to pill on release.
  const iosGlass = await mountSlider({ os: 'ios', blur: true, liquidGlass: true });
  const restPill = iosGlass.tree.root.findByProps({ testID: 'angle-slider-pill-thumb' });
  assert.equal(flatten(restPill.props.style).width, 38);
  assert.equal(flatten(restPill.props.style).height, 24);
  assert.equal(iosGlass.tree.root.findAllByType('AppGlass').length, 0, 'resting thumb stays clean solid white pill');

  await act(async () => iosGlass.getPan().onPanResponderGrant({ nativeEvent: { locationX: 150 } }));
  assert.equal(iosGlass.interactions.at(-1), true);
  const glassThumb = iosGlass.tree.root.findByType('AppGlass');
  assert.equal(glassThumb.props.glassStyle, 'clear', 'active drag morphs into clear Liquid Glass lens');
  assert.equal(glassThumb.props.interactive, true);
  assert.equal(flatten(glassThumb.props.style).width, 54);
  assert.equal(flatten(glassThumb.props.style).height, 32);

  await act(async () => iosGlass.getPan().onPanResponderRelease());
  assert.equal(iosGlass.interactions.at(-1), false);
  assert.equal(iosGlass.tree.root.findAllByType('AppGlass').length, 0);
  assert.ok(iosGlass.values.length >= 1);

  // iOS with Liquid Glass OFF: identical 38x24 white pill both at rest and while dragging (no glass lens).
  const iosNoGlass = await mountSlider({ os: 'ios', blur: true, liquidGlass: false });
  await act(async () => iosNoGlass.getPan().onPanResponderGrant({ nativeEvent: { locationX: 150 } }));
  assert.equal(iosNoGlass.tree.root.findAllByType('AppGlass').length, 0);
  assert.equal(flatten(iosNoGlass.tree.root.findByProps({ testID: 'angle-slider-pill-thumb' }).props.style).width, 38);

  // Android keeps existing 24x24 circular accent thumb.
  const android = await mountSlider({ os: 'android', blur: true, liquidGlass: true });
  assert.equal(android.tree.root.findAllByType('AppGlass').length, 0);
  assert.equal(android.tree.root.findAllByProps({ testID: 'angle-slider-pill-thumb' }).length, 0);
});

test('iOS switchers use the system segmented control when the build has @expo/ui', async (t) => {
  const pressed = [];
  const loadTabs = ({ expoUI = {}, runtime = true } = {}) => loadStrict('src/components/ui/NativeSegmentedTabs.ios.jsx', {
    react: React,
    'react-native': { StyleSheet: { create: (v) => v }, View: 'View' },
    expo: { requireOptionalNativeModule: (name) => (name === 'ExpoUI' ? expoUI : null) },
    '../../utils/iosGlass': { isIOSLiquidGlassRuntimeSupported: () => runtime },
    '@expo/ui/swift-ui': { Host: 'Host', Picker: 'Picker', Text: 'SwiftText' },
    '@expo/ui/swift-ui/modifiers': {
      pickerStyle: (style) => ({ pickerStyle: style }),
      tag: (value) => ({ tag: value }),
      controlSize: (size) => ({ controlSize: size }),
      accessibilityLabel: (label) => ({ accessibilityLabel: label }),
    },
  });

  assert.equal(loadTabs({ expoUI: null }).isNativeSegmentedTabsAvailable(), false, 'an older build without ExpoUI keeps the drawn switcher');
  assert.equal(loadTabs({ runtime: false }).isNativeSegmentedTabsAvailable(), false);
  const { default: NativeSegmentedTabs, isNativeSegmentedTabsAvailable } = loadTabs();
  assert.equal(isNativeSegmentedTabsAvailable(), true);

  const colors = themes.getColors('dark', 'blue');
  const tabs = [{ id: 0, label: 'All' }, { id: 'unread', label: 'Unread', count: 3, accessibilityLabel: 'Unread, 3' }];
  let tree;
  await act(async () => {
    tree = create(React.createElement(NativeSegmentedTabs, { tabs, activeTab: 0, onTabPress: (id) => pressed.push(id), themeColors: colors, style: { width: 98 } }));
  });
  t.after(async () => act(async () => tree.unmount()));
  const host = tree.root.findByType('Host');
  assert.equal(host.props.colorScheme, 'dark');
  const wrapper = tree.root.findByType('View');
  assert.deepEqual(wrapper.props.style.at(-1), { width: 98 });
  assert.equal(wrapper.props.onStartShouldSetResponder(), true, 'the control owns its touches');
  assert.equal(wrapper.props.onResponderTerminationRequest(), false, 'a parent swipe cannot take a drag across segments');
  const picker = tree.root.findByType('Picker');
  assert.equal(picker.props.selection, '0');
  assert.deepEqual(picker.props.modifiers, [{ pickerStyle: 'segmented' }, { controlSize: 'large' }]);
  const segments = tree.root.findAllByType('SwiftText');
  assert.deepEqual(segments.map((node) => node.props.children), ['All', 'Unread 3']);
  assert.deepEqual(segments[1].props.modifiers, [{ tag: 'unread' }, { accessibilityLabel: 'Unread, 3' }]);
  picker.props.onSelectionChange('unread');
  picker.props.onSelectionChange('0');
  picker.props.onSelectionChange('missing');
  assert.deepEqual(pressed, ['unread', 0], 'the original tab id comes back, number or string');

  await act(async () => tree.update(React.createElement(NativeSegmentedTabs, { tabs, activeTab: 'gone', onTabPress() {}, themeColors: themes.getColors('light', 'blue'), size: 'toolbar' })));
  assert.equal(tree.root.findByType('Picker').props.selection, null);
  assert.deepEqual(tree.root.findByType('Picker').props.modifiers[1], { controlSize: 'regular' });
  assert.equal(tree.root.findByType('Host').props.colorScheme, 'light');
});

test('the screen corner radius comes from the iPhone model and stays unknown elsewhere', () => {
  const radius = (os, modelId) => loadStrict('src/utils/displayCornerRadius.js', {
    'react-native': { Platform: { OS: os } },
    'expo-device': { modelId },
  }).getDisplayCornerRadius();
  assert.equal(radius('ios', 'iPhone17,1'), 62);
  assert.equal(radius('ios', 'iPhone15,4'), 55);
  assert.equal(radius('ios', 'iPhone14,7'), 142 / 3);
  assert.equal(radius('ios', 'iPhone10,3'), 39);
  assert.equal(radius('ios', 'iPhone99,1'), null, 'a model newer than the list keeps the previous rounding');
  assert.equal(radius('ios', 'arm64'), null, 'simulators report no model');
  assert.equal(radius('android', 'iPhone17,1'), null);
});
