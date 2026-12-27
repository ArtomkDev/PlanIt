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

const headerLayout = loadStrict('src/components/ui/GlassHeaderLayout.jsx', {
  react: React, 'react-native': { View: 'HeaderFrame' },
});
const contourModule = { supportsContourMask: true, supportsBlurStartY: true, supportsBlurEndY: true, supportsGlassInset: true };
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
  async function mountGlass({ os = 'ios', blur = true, reduceTransparency = false, nativeSupported = false, header = false, props = {} }) {
    const iosGlass = loadIosGlass({
      os,
      version: nativeSupported ? '26.1' : '18.4',
      nativeModule: nativeSupported ? { isLiquidGlassAvailable: true, isGlassEffectAPIAvailable: true } : null,
      glassPkg: nativeSupported ? { GlassView: 'NativeGlassView', GlassContainer: 'NativeGlassContainer' } : null,
    });
    const colors = themes.getColors('dark', 'blue');
    const { default: AppGlass, AppGlassGroup } = loadStrict('src/components/ui/AppGlass.jsx', {
      './GlassHeaderLayout': headerLayout,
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
          headerLayout.HeaderControls.Provider, { value: header ? () => {} : null },
          React.createElement(AppGlassGroup, { spacing: 6 },
            React.createElement(AppGlass, { interactive: true, variant: 'control', ...props }, React.createElement('Child'))),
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

  const headerTree = await mountGlass({ nativeSupported: true, header: true });
  assert.equal(headerTree.root.findAllByType('NativeGlassContainer').length, 0, 'a container must not cut out the gaps');
  assert.equal(typeof headerTree.root.findByType('NativeGlassView').props.onLayout, 'function');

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

function swiftUI(expoUI, components, modifiers) {
  return loadStrict('src/utils/swiftUI.ios.js', {
    expo: { requireOptionalNativeModule: name => name === 'ExpoUI' ? expoUI : null },
    '@expo/ui/swift-ui': components,
    '@expo/ui/swift-ui/modifiers': modifiers,
  });
}

function rasterize(svgInstance) {
  const { Resvg } = require('@resvg/resvg-js');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { width } = svgInstance.props;
  const svg = React.createElement('svg', { xmlns: 'http://www.w3.org/2000/svg', ...svgInstance.props, style: undefined });
  const { pixels } = new Resvg(renderToStaticMarkup(svg)).render();
  return (x, y) => pixels.slice(4 * (y * width + x), 4 * (y * width + x) + 4);
}

// Draws the SwiftUI blur mask the scrim builds and reads back the alpha that luminanceToAlpha produces.
function rasterizeBlurMask(root, width, height) {
  const stack = root.findByType('MaskContent').findByType('ZStack');
  assert.equal(stack.props.alignment, 'topLeading');
  assert.deepEqual(stack.props.modifiers, ['luminanceToAlpha']);
  const { colors, startPoint, endPoint } = stack.findByType('Rectangle').props.modifiers[0];
  const holes = stack.findAllByType('RoundedRectangle').map(node => {
    const [fill, { frame }, { offset }] = node.props.modifiers;
    assert.equal(fill, '#000000');
    return `<rect x="${offset.x}" y="${offset.y}" width="${frame.width}" height="${frame.height}"
      rx="${node.props.cornerRadius}" fill="#000"/>`;
  }).join('');
  return renderMask(width, height, startPoint.y * height, endPoint.y * height, colors, holes);
}

function legacyPasses(root, count) {
  const passes = root.findAllByType('EdgeBlurView').map(node => node.props);
  assert.equal(passes.length, count);
  const outer = passes.at(-1);
  assert.ok(Math.abs(Math.hypot(...passes.map(pass => pass.radius)) - 20) < 1e-6, 'preserve the maximum radius');
  for (const pass of passes) {
    assert.equal(pass.edge, outer.edge);
    assert.deepEqual(pass.holes, outer.holes, 'all passes cut out exactly the same glass');
    assert.deepEqual(pass.style, outer.style);
    if (pass !== outer) assert.ok(pass.radius < outer.radius);
    assert.equal(pass.layers, 1, 'no intermediate band finishes inside the transition');
    assert.equal(pass.detectGlass, false, 'disable automatic cutouts even in builds without capability flags');
  }
  return passes;
}

// Model overlapping five-stop masks in clients with the bitmap filter.
function rasterizeLegacyMask(root, width, height, count) {
  const passes = legacyPasses(root, count);
  const { edge, holes, style } = passes[0];
  assert.equal(style.position, 'absolute');
  assert.equal(style.insetInlineStart, 0, 'keep the vertical start prop from shifting the view horizontally');
  assert.equal(style.insetInlineEnd, 0);
  assert.deepEqual(root.findAll(node => ['Host', 'LinearGradient', 'svg'].includes(node.type)), []);
  const cutouts = holes.map(({ x, y, width, height, radius }) =>
    `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="#000"/>`).join('');
  const end = edge === 'top' ? 0 : height;
  const masks = passes.map(({ start }) => renderMask(width, height, start, end,
    ['#000', '#2E2E2E', '#737373', '#BDBDBD', '#FFF'], cutouts));
  return (x, y) => Math.hypot(...masks.map((mask, i) => mask(x, y) * passes[i].radius)) / 20;
}

function renderMask(width, height, startY, endY, colors, holes) {
  const { Resvg } = require('@resvg/resvg-js');
  const stops = colors.map((color, i) => `<stop offset="${i / (colors.length - 1)}" stop-color="${color}"/>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs><linearGradient id="ramp" gradientUnits="userSpaceOnUse" x1="0" x2="0"
      y1="${startY}" y2="${endY}">${stops}</linearGradient></defs>
    <rect width="${width}" height="${height}" fill="url(#ramp)"/>${holes}</svg>`;
  const { pixels } = new Resvg(svg).render();
  return (x, y) => pixels[4 * (y * width + x)];
}

const studyBackgroundContext = loadStrict('src/context/StudyBackgroundContext.js', { react: React });

function loadScrim(os, reduced = false, expoUI = {}, edgeBlur = null, liquidGlass = os === 'ios') {
  const Mask = Object.assign(({ children }) => React.createElement('Mask', null, children), { Content: 'MaskContent' });
  return loadStrict('src/components/ui/EdgeGradientScrim.jsx', {
    './GlassHeaderLayout': headerLayout,
    react: React,
    '../../utils/swiftUI': swiftUI(expoUI, {
      Host: 'Host', Mask, Rectangle: 'Rectangle', RoundedRectangle: 'RoundedRectangle', ZStack: 'ZStack',
    }, {
      foregroundStyle: style => style, overlay: ({ color }) => ({ overlay: color }),
      frame: frame => ({ frame }), offset: offset => ({ offset }), luminanceToAlpha: () => 'luminanceToAlpha',
    }),
    '../../hooks/useReduceTransparencyPreference': { __esModule: true, default: () => reduced },
    '../../context/StudyBackgroundContext': studyBackgroundContext,
    expo: {
      requireOptionalNativeModule: name => name === 'PlanItEdgeBlur' ? edgeBlur : null,
      requireNativeView: name => {
        assert.equal(name, 'PlanItEdgeBlur');
        return 'EdgeBlurView';
      },
    },
    'react-native': {
      Platform: { OS: os },
      Animated: { View: 'AnimatedView' },
      StyleSheet: { create: (v) => v, absoluteFill: { position: 'absolute' } },
      View: 'View',
    },
    'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
    'react-native-svg': {
      __esModule: true, default: 'svg', Defs: 'defs', LinearGradient: 'linearGradient', Path: 'path', Stop: 'stop',
      Mask: 'mask', Rect: 'rect', Use: 'use',
    },
    '../../navigation/navigationMetrics': loadStrict('src/navigation/navigationMetrics.js', {
      'react-native': { Platform: { OS: os, Version: '26.0' } },
      'expo-constants': { __esModule: true, default: {}, ExecutionEnvironment: { StoreClient: 'storeClient' } },
      expo: { requireOptionalNativeModule: () => null },
    }),
    '../../utils/gradientColors': gradientColors,
    '../../utils/iosGlass': { isIOSLiquidGlassRuntimeSupported: () => liquidGlass },
  });
}

test('EdgeGradientScrim renders seamless multi-stop gradients on iOS only', async (t) => {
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

test('navigation blur fades inward on both edges and preserves plain gradients when unavailable', async t => {
  let tree;
  const render = async (component, edge, color, blur = true) => {
    const element = React.createElement(component, {
      edge, color, blurOpacity: blur ? 0.5 : undefined, iosOnly: false,
      intensity: edge === 'top' ? 'header' : 'subtle', height: edge === 'top' ? 188 : 116,
    });
    await act(async () => {
      if (tree) tree.update(element);
      else tree = create(element);
    });
  };
  t.after(async () => act(async () => tree.unmount()));
  const ios = loadScrim('ios').default;
  for (const [side, start, color, scheme] of [
    ['top', 0, '#121214', 'dark'], ['bottom', 1, '#121214', 'dark'],
    ['bottom', 1, '#000000', 'dark'], ['bottom', 1, '#fff', 'light'],
  ]) {
    await render(ios, side, color);
    const host = tree.root.findByType('Host');
    assert.equal(host.props.pointerEvents, 'none');
    assert.equal(host.props.colorScheme, scheme);
    const { height, opacity } = tree.root.findByType('AnimatedView').props.style.at(-1);
    assert.equal(opacity, 0.5);
    assert.equal(height, side === 'top' ? 152 : 110);
    assert.equal(tree.root.findByType('LinearGradient').props.style.opacity, undefined);
    const [[surface, tint], [mask]] = host.findAllByType('Rectangle').map(node => node.props.modifiers);
    assert.deepEqual(surface, { type: 'material', material: 'ultraThin' });
    if (scheme === 'light') assert.equal(tint, undefined);
    else {
      const correction = tinycolor(tint.overlay);
      assert.equal(correction.toHexString(), '#000000');
      const channel = tinycolor(color).toRgb().g;
      const corrected = (channel + 22) * (1 - correction.getAlpha());
      assert.ok(Math.abs(corrected - channel) < (channel ? 1 : 3));
    }
    assert.equal(mask.type, 'linearGradient');
    assert.equal(Math.round(Math.abs(mask.startPoint.y - mask.endPoint.y) * height), 32);
    assert.equal(mask.endPoint.y, 1 - start);
    const alpha = mask.colors.map(value => tinycolor(value).getAlpha());
    assert.equal(alpha[0], 1);
    assert.equal(alpha.at(-1), 0);
    assert.ok(alpha.every((value, i) => i === 0 || value <= alpha[i - 1]));
  }
  for (const [component, enabled] of [
    [ios, false], [loadScrim('ios', true).default, true], [loadScrim('ios', false, null).default, true],
    [loadScrim('android').default, true], [loadScrim('web').default, true],
  ]) {
    await render(component, 'top', '#121214', enabled);
    assert.equal(tree.root.findAllByType('Host').length, 0);
    assert.equal(tree.root.findAllByType('LinearGradient').length, 1);
  }
});

test('over a background photo the edges blur the photo instead of painting it with the theme colour', async t => {
  let tree;
  const render = async (component, overPhoto, props) => {
    const element = React.createElement(studyBackgroundContext.StudyBackgroundContext.Provider, { value: overPhoto },
      React.createElement(component, { color: '#121214', blurOpacity: 1, ...props }));
    await act(async () => {
      if (tree) tree.update(element);
      else tree = create(element);
    });
    const view = tree.root.findAllByType('View')[0];
    if (view.props.onLayout) await act(async () => view.props.onLayout({ nativeEvent: { layout: { width: 428 } } }));
  };
  t.after(async () => act(async () => tree.unmount()));
  const header = { edge: 'top', height: 150, intensity: 'header' };
  const bottom = {
    edge: 'bottom', height: 116, intensity: 'subtle',
    navigation: { settings: { navigationStyle: 'liquidGlass' }, bottomInset: 34 },
  };
  const paint = () => tree.root.findAll(node => node.type === 'LinearGradient' || node.type === 'svg');
  const topAlpha = () => tinycolor(tree.root.findByType('LinearGradient').props.colors[0]).getAlpha();
  const materialTint = () => tree.root.findAllByType('Rectangle')[0].props.modifiers[1];
  const ios = loadScrim('ios').default;
  await render(ios, false, header);
  assert.equal(topAlpha(), 1);
  assert.ok(materialTint(), 'over the plain background the material is matched to the theme colour');
  await render(ios, true, header);
  assert.deepEqual(paint(), [], 'no theme colour over the photo under the status bar');
  assert.equal(materialTint(), undefined, 'the glass blurs the photo in its own colours');
  const native = loadScrim('ios', false, {}, {}).default;
  await render(native, false, bottom);
  assert.equal(tree.root.findAllByType('Host').length, 0);
  assert.deepEqual(paint(), [], 'native glass has no second tint under the lens');
  await render(native, true, bottom);
  assert.deepEqual(paint(), [], 'no theme colour over the photo around the tabs');
  legacyPasses(tree.root, 4);
  await render(ios, true, { ...header, blurOpacity: undefined });
  assert.equal(topAlpha(), 0.45, 'without a blur a light tint keeps the edge legible');
  await render(loadScrim('ios', true).default, true, header);
  assert.equal(topAlpha(), 1, 'Reduce Transparency keeps the solid header');
});

test('Liquid Glass never paints a substitute when the filter or scroll data is unavailable', async t => {
  const header = { edge: 'top', intensity: 'header', headerGlass: [] };
  const tabs = { navigation: { settings: { navigationStyle: 'liquidGlass' }, bottomInset: 34 } };
  for (const [module, blurOpacity] of [[null, 1], [contourModule, undefined]]) {
    const Scrim = loadScrim('ios', false, {}, module).default;
    for (const props of [header, tabs]) {
      let tree;
      await act(async () => {
        tree = create(React.createElement(Scrim, { color: '#121214', height: 150, blurOpacity, ...props }));
      });
      t.after(async () => act(async () => tree.unmount()));
      assert.equal(tree.toJSON(), null);
    }
  }
});

test('older clients start at the top of the bottom controls and leave their cutouts fixed', async t => {
  const Scrim = loadScrim('ios', false, {}, {}).default;
  let tree;
  t.after(async () => act(async () => tree.unmount()));
  async function render(width, height, options = {}) {
    const navigation = { settings: { navigationStyle: 'liquidGlass' }, bottomInset: 34, ...options };
    const element = React.createElement(Scrim, { height, navigation, color: '#121214', intensity: 'subtle', blurOpacity: 1 });
    await act(async () => { if (tree) tree.update(element); else tree = create(element); });
    await act(async () => tree.root.findByType('View').props.onLayout({ nativeEvent: { layout: { width } } }));
    const layer = tree.root.findByType('AnimatedView');
    if (navigation.settings.navigationStyle === 'liquidGlass') return rasterizeLegacyMask(tree.root, width, height, 4);
    assert.ok(layer.findByType('Host'));
    assert.equal(layer.findAllByType('svg').length, 1);
    assert.equal(tree.root.findAllByType('LinearGradient').length, 0);
    assert.equal(tree.root.findAllByType('RNHost').length, 0, 'a hosted view cannot act as a SwiftUI mask');
    return rasterizeBlurMask(tree.root, width, height);
  }
  const tabs = await render(428, 116);
  assert.equal(tabs(341, 32), 0);
  assert.ok(tabs(341, 34) > 0, 'the fade starts at the top of the gap');
  assert.equal(tabs(200, 60), 0);
  assert.equal(tabs(376, 60), 0);
  assert.ok(tabs(10, 65) > 0);
  assert.ok(tabs(341, 65) > 0);
  assert.ok(tabs(341, 80) > tabs(341, 65));
  assert.equal(tabs(200, 90), 0, 'the content under the tabs stays sharp');
  assert.equal(tabs(376, 90), 0, 'the content under the plus stays sharp');
  for (const x of [200, 376]) {
    assert.equal(tabs(x, 93), 0, 'the interior remains clear right up to the rim');
    assert.ok(tabs(x, 94) >= tabs(10, 94) - 2, 'the last point of the rim receives the outside blur');
  }
  assert.ok(Math.abs(tabs(341, 90) - tabs(10, 90)) <= 2, 'the gap between the controls blurs like the edges');
  // The gap widens toward the home indicator on the 591 × 1280 reference screenshots.
  const scale = 591 / 428;
  for (const [screenY, left, right] of [[1220, 463, 479], [1230, 459, 483], [1240, 451, 492]]) {
    const y = Math.floor(116 - (1280 - screenY) / scale);
    for (const x of [left - 4, left + 4, right - 4, right + 4]) {
      const alpha = tabs(Math.floor(x / scale), y);
      assert.equal(alpha, x > left && x < right ? tabs(10, y) : 0, `gap at ${x}, ${screenY}`);
    }
  }
  const edge = [...Array(428).keys()].find(x => x > 200 && tabs(x, 90) > 0);
  assert.ok(tabs(edge + 2, 90) >= tabs(10, 90) - 2, 'content blurs as soon as it leaves the glass');
  for (const x of [10, 341]) {
    for (let y = 33; y < 116; y++) {
      const step = tabs(x, y) - tabs(x, y - 1);
      assert.ok(step >= -1 && step <= 24, `abrupt opacity change at ${x}, ${y}: ${step}`);
    }
    assert.ok(tabs(x, 115) >= 250 && tabs(x, 115) < 255, 'little sharp detail remains at the bottom');
  }
  assert.ok(tabs(10, 95) < tabs(10, 100) && tabs(10, 100) < tabs(10, 110), 'the blur builds up toward the edge');
  const chat = await render(428, 146, {
    composer: { bottom: 91, height: 48, inset: 21, maxWidth: 720, radius: 24 },
  });
  assert.equal(chat(10, 6), 0);
  assert.ok(chat(10, 8) > 0);
  assert.equal(chat(200, 30), 0);
  assert.ok(chat(10, 45) > 0);
  assert.equal(chat(200, 45), 0, 'native input');
  assert.equal(chat(200, 53), 0);
  assert.equal(chat(200, 54), chat(10, 54), 'no sharp strip along the bottom of the input');
  assert.ok(chat(200, 60) > 0, 'the gap between input and tabs blurs');
  assert.equal(chat(200, 75), 0);
  assert.equal(chat(376, 100), 0);
  const typing = await render(390, 108, {
    showTabs: false, composer: { bottom: 8, height: 100, inset: 16, maxWidth: 720, radius: 30 },
  });
  assert.ok(typing(4, 1) > 0 && typing(4, 1) < typing(4, 41));
  assert.equal(typing(180, 49), 0);
  assert.equal(typing(180, 90), 0);
  assert.equal(typing(180, 98), 0);
  assert.equal(typing(180, 99), typing(4, 99));
  assert.ok(typing(180, 104) > 70 && typing(180, 104) < typing(180, 107), 'the strip below the input blurs');
  const compact = await render(320, 80, {
    settings: { navigationStyle: 'floating', navigationLabels: false }, bottomInset: 0,
  });
  assert.equal(compact(2, 17), 0);
  assert.ok(compact(2, 19) > 0);
  assert.equal(compact(256, 43), compact(2, 43), 'the gap is already blurred halfway down');
  assert.equal(compact(200, 43), 0);
  assert.equal(compact(286, 43), 0);
  assert.ok(compact(2, 69) < compact(2, 70));
  assert.equal(compact(2, 70), compact(2, 79), 'the entire bottom margin has maximum blur');
  assert.ok(compact(256, 56) > 0);
  assert.equal(compact(286, 64), 0);
});

test('header controls use local frames, including a moved group, a resized row, removed controls and a scaled app', async t => {
  const Scrim = loadScrim('ios', false, {}, contourModule).default;
  const frame = { x: 37, y: 15, width: 428, height: 157 };
  const button = { x: 365, y: 67, width: 40, height: 40 };
  const row = { x: 49, y: 118, width: 404, height: 48 };
  // getBoundingClientRect would report the scale of a transformed ancestor.
  const scaled = rect => ({ x: rect.x * 0.975, y: rect.y * 0.975, width: rect.width * 0.975, height: rect.height * 0.975 });
  const element = rect => ({
    rect,
    offsetHeight: rect.height,
    getBoundingClientRect: () => scaled(rect),
    measureLayout: (header, onSuccess) => onSuccess(rect.x - header.rect.x, rect.y - header.rect.y, rect.width, rect.height),
  });
  function Control({ radius }) {
    return React.createElement('Control', { onLayout: headerLayout.useHeaderGlass(radius) });
  }
  const header = showRow => React.createElement(headerLayout.default, {
    enabled: true,
    backdrop: React.createElement(Scrim, {
      edge: 'top', color: '#121214', height: 205, headerTop: 52, intensity: 'header', blurOpacity: 1,
    }),
  }, React.createElement(Control, { radius: 20 }), showRow && React.createElement(Control, { radius: 18 }));
  let tree;
  await act(async () => { tree = create(header(true), { createNodeMock: () => element(frame) }); });
  t.after(async () => act(async () => tree.unmount()));
  const [action, strip] = tree.root.findAllByType('Control');
  await act(async () => {
    action.props.onLayout({ currentTarget: element(button) });
    strip.props.onLayout({ currentTarget: element(row) });
  });
  const blur = () => tree.root.findByType('EdgeBlurView').props;
  assert.equal(blur().glassInset, 1, 'native code applies the inset once to the original frames');
  assert.equal(blur().detectGlass, false, 'no extra cutouts for the enclosing group or scrolling cards');
  assert.deepEqual(blur().holes, [
    { x: 328, y: 52, width: 40, height: 40, radius: 20 },
    { x: 12, y: 103, width: 404, height: 48, radius: 18 },
  ]);
  assert.deepEqual([blur().blurStartY, blur().blurEndY], [157, 104.5]);
  button.x -= 48;
  row.height = 54;
  await act(async () => strip.props.onLayout({ currentTarget: element(row) }));
  assert.equal(blur().holes[0].x, 280);
  assert.equal(blur().holes[1].height, 54);
  assert.deepEqual([blur().blurStartY, blur().blurEndY], [157, 104.5]);
  await act(async () => tree.update(header(false)));
  assert.equal(blur().holes.length, 1);
  assert.deepEqual([blur().blurStartY, blur().blurEndY], [157, 104.5], 'moving controls never shifts the header fade');
});

const assistantGlass = [
  { x: 12, y: 55, width: 172, height: 44, radius: 22 },
  { x: 244, y: 55, width: 172, height: 44, radius: 22 },
];

test('the Dev Client with the old bitmap filter uses the measured glass contours on all four headers', async t => {
  const Scrim = loadScrim('ios', false, {}, {}).default;
  let tree;
  t.after(async () => act(async () => tree.unmount()));
  async function draw(holes, barHeight = 157) {
    const view = React.createElement(Scrim, {
      edge: 'top', color: '#121214', height: 205, intensity: 'header', blurOpacity: 1,
      headerGlass: holes, barHeight,
    });
    await act(async () => { if (tree) tree.update(view); else tree = create(view); });
    return rasterizeLegacyMask(tree.root, 428, barHeight + 12, 2);
  }
  const schedule = await draw([
    { x: 14, y: 52, width: 40, height: 40, radius: 20 },
    { x: 328, y: 52, width: 40, height: 40, radius: 20 },
    { x: 376, y: 52, width: 40, height: 40, radius: 20 },
    { x: 12, y: 103, width: 404, height: 48, radius: 18 },
  ]);
  assert.equal(schedule(34, 72), 0);
  assert.equal(schedule(14, 72), schedule(2, 72));
  assert.equal(schedule(16, 72), 0);
  assert.equal(schedule(348, 72), 0);
  assert.equal(schedule(396, 72), 0);
  assert.ok(schedule(372, 72) > 0);
  assert.equal(schedule(372, 72), schedule(2, 72));
  assert.equal(schedule(214, 110), 0);
  assert.equal(schedule(214, 103), schedule(2, 103));
  assert.equal(schedule(214, 104), 0);
  assert.ok(schedule(13, 104) > 0, 'the rounded corner of the week strip stays outside the glass');
  assert.ok(schedule(2, 135) > 0);
  assert.equal(schedule(214, 135), 0);
  assert.ok(schedule(2, 155) > 0);
  assert.equal(schedule(2, 157), 0);
  const tasks = await draw([
    { x: 187, y: 57, width: 44, height: 44, radius: 22 },
    { x: 239, y: 57, width: 121, height: 44, radius: 22 },
    { x: 368, y: 57, width: 44, height: 44, radius: 22 },
    { x: 16, y: 113, width: 396, height: 32, radius: 16 },
  ]);
  assert.equal(tasks(270, 79), 0);
  assert.equal(tasks(235, 79), tasks(100, 79));
  assert.ok(tasks(100, 79) > 0);
  assert.ok(tasks(200, 107) > 0);
  assert.equal(tasks(200, 117), 0);
  assert.ok(tasks(2, 137) > 0);
  assert.equal(tasks(200, 137), 0);
  assert.ok(tasks(2, 155) > 0);
  assert.equal(tasks(2, 157), 0);
  const chat = await draw(assistantGlass, 99);
  for (const x of [98, 330]) {
    assert.ok(chat(x, 54) > 0);
    assert.equal(chat(x, 55), chat(2, 55), 'blur covers the rim');
    assert.equal(chat(x, 56), 0);
    assert.equal(chat(x, 77), 0, 'the schedule and action lenses both see sharp content');
    assert.equal(chat(x, 97), 0);
  }
  assert.ok(chat(13, 56) > 0 && chat(245, 56) > 0, 'the rounded corners stay outside both lenses');
  assert.ok(chat(214, 77) > 0);
  assert.equal(chat(214, 77), chat(4, 77), 'the gap blurs just like the outside margin');
  assert.ok(chat(214, 97) > 0);
  assert.equal(chat(214, 99), 0);
  const settings = await draw([], 107);
  for (const x of [0, 12, 105, 214, 427]) {
    assert.equal(settings(x, 24), settings(0, 24));
    assert.ok(settings(x, 24) > settings(x, 60));
    assert.ok(settings(x, 105) > 0);
    assert.equal(settings(x, 107), 0);
  }
});

// A single Gaussian layer fades over its entire remaining distance. Compare the
// combined variance against a linear target radius, including the old quarter boundaries.
function checkContourRamp(root, end) {
  const passes = legacyPasses(root, 4);
  const soft = passes[0];
  let previous = 0;
  for (let i = 0; i <= 256; i++) {
    const t = i / 256;
    const y = soft.start + t * (end - soft.start);
    const radius = pass => pass.radius * Math.sqrt(Math.max(0, (y - pass.start) / (end - pass.start)));
    const fraction = Math.hypot(...passes.map(radius)) / 20;
    assert.ok(Math.abs(fraction - t) < 0.07, `radius at ${t}: ${fraction}`);
    if (i > 0) assert.ok(fraction > previous && fraction - previous <= 1 / 32);
    previous = fraction;
  }
  return soft;
}

test('the December 19 Dev Client exposes no capability flags and still suppresses text outside both capsules', async t => {
  const Scrim = loadScrim('ios', false, {}, {}).default;
  let tree;
  await act(async () => {
    tree = create(React.createElement(Scrim, {
      height: 116, color: '#121214', intensity: 'subtle', blurOpacity: 1,
      navigation: { settings: { navigationStyle: 'liquidGlass' }, bottomInset: 34 },
    }));
  });
  t.after(async () => act(async () => tree.unmount()));
  await act(async () => tree.root.findByType('View').props.onLayout({ nativeEvent: { layout: { width: 428 } } }));
  const blur = checkContourRamp(tree.root, 116);
  const sharp = legacyPasses(tree.root, 4).reduce((fraction, pass) =>
    fraction * (1 - (95 - pass.start) / (116 - pass.start)), 1);
  assert.ok(sharp < 0.01, 'less than 1% of the sharp image remains below the tabs');
  assert.equal(blur.detectGlass, false);
  assert.equal(blur.start, 33);
  assert.equal('blurEndY' in blur, false);
  assert.equal('glassInset' in blur, false);
  assert.deepEqual(blur.holes, [
    { x: 22, y: 34, width: 314, height: 60, radius: 30 },
    { x: 346, y: 34, width: 60, height: 60, radius: 30 },
  ]);
});

test('Dev Client without blurEndY suppresses sharp text just below the glass while preserving the cutouts', async t => {
  const Scrim = loadScrim('ios', false, {}, { ...contourModule, supportsBlurEndY: false }).default;
  let tree;
  t.after(async () => act(async () => tree.unmount()));
  for (const bottomInset of [34, 8]) {
    const height = 116;
    const element = React.createElement(Scrim, {
      height, color: '#121214', intensity: 'subtle', blurOpacity: 1,
      navigation: { settings: { navigationStyle: 'liquidGlass' }, bottomInset },
    });
    await act(async () => { if (tree) tree.update(element); else tree = create(element); });
    await act(async () => tree.root.findByType('View').props.onLayout({ nativeEvent: { layout: { width: 428 } } }));
    const blur = tree.root.findByType('EdgeBlurView').props;
    assert.equal('blurEndY' in blur, false);
    assert.equal(blur.radius, 20);
    assert.equal(blur.glassInset, 1);
    assert.equal(blur.detectGlass, true);
    assert.equal(blur.holes.length, 2);
    const bottom = height - Math.min(21, bottomInset);
    assert.equal(blur.blurStartY, bottom - 62);
    assert.ok(blur.holes.every(hole => hole.y === blur.blurStartY && hole.y + hole.height === bottom));
    const tAtBar = (bottom - blur.blurStartY) / (height - blur.blurStartY);
    const sharp = layers => (1 - tAtBar ** 2) ** layers;
    assert.ok(sharp(blur.layers) < 0.01);
    assert.ok(blur.layers === 3 || sharp(blur.layers - 1) >= 0.01, 'avoid unnecessary passes');
  }
});

test('the native variable blur replaces the paint and the material around the glass', async t => {
  const Scrim = loadScrim('ios', false, {}, contourModule).default;
  let tree;
  t.after(async () => act(async () => tree.unmount()));
  for (const overPhoto of [false, true]) {
    const element = React.createElement(studyBackgroundContext.StudyBackgroundContext.Provider, { value: overPhoto },
      React.createElement(Scrim, {
        height: 116, color: '#121214', intensity: 'subtle', blurOpacity: 1,
        navigation: { settings: { navigationStyle: 'liquidGlass' }, bottomInset: 34 },
      }));
    await act(async () => { if (tree) tree.update(element); else tree = create(element); });
    await act(async () => tree.root.findAllByType('View')[0].props.onLayout({ nativeEvent: { layout: { width: 428 } } }));
    const layer = tree.root.findByType('AnimatedView');
    const blur = layer.findByType('EdgeBlurView');
    assert.equal(layer.children.length, 1, 'no theme colour and no material beside the blur');
    assert.deepEqual(tree.root.findAll(node => ['svg', 'Host', 'LinearGradient'].includes(node.type)), []);
    assert.ok(blur.props.radius >= 16);
    assert.equal('start' in blur.props, false);
    assert.equal(blur.props.glassInset, 1);
    assert.equal(blur.props.detectGlass, true);
    assert.equal(blur.props.holes[1].width, 62, 'UIKit receives the full control for matching before inset');
    assert.equal(blur.props.blurStartY, 33);
    assert.equal(blur.props.blurEndY, 95);
    assert.equal('layers' in blur.props, false, 'native endpoints need no extra layers');
    assert.equal(blur.props.holes.length, 2, 'the tabs and the plus');
    for (const hole of blur.props.holes) {
      assert.ok(hole.y + hole.height <= 116 && hole.radius <= hole.height / 2);
      assert.equal(hole.y, blur.props.blurStartY);
      assert.equal(hole.y + hole.height, blur.props.blurEndY);
    }
  }
});

test('the assistant ramp follows the input and tabs when the keyboard opens', async t => {
  const Scrim = loadScrim('ios', false, {}, contourModule).default;
  let tree;
  t.after(async () => act(async () => tree.unmount()));
  const render = async (height, showTabs, composer) => {
    const element = React.createElement(Scrim, {
      height, color: '#121214', intensity: 'subtle', blurOpacity: 1,
      navigation: { settings: { navigationStyle: 'liquidGlass' }, bottomInset: 34, showTabs, composer },
    });
    await act(async () => { if (tree) tree.update(element); else tree = create(element); });
    await act(async () => tree.root.findByType('View').props.onLayout({ nativeEvent: { layout: { width: 428 } } }));
    return tree.root.findByType('EdgeBlurView').props;
  };
  const docked = await render(146, true, { bottom: 91, height: 48, inset: 21, maxWidth: 720, radius: 24 });
  assert.deepEqual([docked.blurStartY, docked.blurEndY], [7, 125]);
  assert.deepEqual(docked.holes.map(hole => [hole.y, hole.height]), [[63, 62], [63, 62], [7, 48]]);
  const typing = await render(108, false, { bottom: 8, height: 100, inset: 16, maxWidth: 720, radius: 30 });
  assert.deepEqual([typing.blurStartY, typing.blurEndY], [0, 100]);
  assert.deepEqual(typing.holes, [{ x: 16, y: 0, width: 396, height: 100, radius: 30 }]);
});

test('an edge without a glass bar blurs like the bars only when it asks to', async t => {
  let tree;
  t.after(async () => act(async () => tree.unmount()));
  const render = async (Scrim, props) => {
    const element = React.createElement(Scrim, {
      edge: 'bottom', color: '#121214', height: 70, intensity: 'subtle', blurOpacity: 1, ...props,
    });
    await act(async () => { if (tree) tree.update(element); else tree = create(element); });
  };
  const Native = loadScrim('ios', false, {}, contourModule).default;
  await render(Native, { nativeBlur: true });
  const blur = tree.root.findByType('EdgeBlurView');
  assert.deepEqual({ edge: blur.props.edge, start: blur.props.blurStartY, holes: blur.props.holes },
    { edge: 'bottom', start: 0, holes: [] }, 'the blur grows over the whole edge toward the screen edge');
  assert.deepEqual(tree.root.findAll(node => ['LinearGradient', 'Host'].includes(node.type)), []);
  await render(Native, {});
  assert.equal(tree.root.findAllByType('EdgeBlurView').length, 0, 'other edges keep the material');
  assert.equal(tree.root.findAllByType('Host').length, 1);
  await render(loadScrim('ios', false, {}, contourModule, false).default, { nativeBlur: true });
  assert.equal(tree.root.findAllByType('EdgeBlurView').length, 0, 'before Liquid Glass the edge keeps the material');
});

test('the full header sets the ramp even with plain content below the last glass row or no glass', async t => {
  let tree;
  t.after(async () => act(async () => tree.unmount()));
  const Native = loadScrim('ios', false, {}, contourModule).default;
  const render = async props => {
    const element = React.createElement(Native, {
      edge: 'top', color: '#121214', intensity: 'header', height: 188, barHeight: 150, blurOpacity: 1,
      headerGlass: [{ x: 300, y: 40, width: 44, height: 44, radius: 22 }], ...props,
    });
    await act(async () => { if (tree) tree.update(element); else tree = create(element); });
  };
  await render({});
  const range = () => {
    const { blurStartY, blurEndY } = tree.root.findByType('EdgeBlurView').props;
    return [blurStartY, blurEndY];
  };
  assert.deepEqual(range(), [150, 0]);
  await render({ headerTop: 40 });
  assert.deepEqual(range(), [150, 95]);
  await render({ headerTop: 47, headerGlass: [], barHeight: 107 });
  assert.deepEqual(range(), [107, 77], 'full blur from the middle of the settings title row');
});

test('header blur reaches full strength halfway up each panel, independent of safe area and cutouts', async t => {
  const Native = loadScrim('ios', false, {}, contourModule).default;
  const Legacy = loadScrim('ios', false, {}, {}).default;
  let tree;
  t.after(async () => act(async () => tree.unmount()));
  for (const [name, headerTop, barHeight, midpoint, headerGlass] of [
    ['assistant', 55, 99, 77, assistantGlass],
    ['compact assistant', 8, 52, 30, [
      { x: 12, y: 8, width: 186, height: 44, radius: 22 },
      { x: 206, y: 8, width: 172, height: 44, radius: 22 },
    ]],
    ['schedule', 52, 157, 104.5, [{ x: 12, y: 103, width: 404, height: 48, radius: 18 }]],
    ['tasks', 47, 157, 102, [{ x: 16, y: 113, width: 396, height: 32, radius: 16 }]],
    ['inbox', 55, 193, 124, [{ x: 80, y: 142, width: 112, height: 36, radius: 18 }]],
    ['settings', 47, 107, 77, []],
    ['landscape settings', 0, 60, 30, []],
  ]) {
    const render = async Component => {
      const element = React.createElement(Component, {
        edge: 'top', color: '#121214', intensity: 'header', height: barHeight + 48,
        headerTop, headerGlass, blurOpacity: 1,
      });
      await act(async () => { if (tree) tree.update(element); else tree = create(element); });
      return tree.root.findAllByType('EdgeBlurView').map(node => node.props);
    };
    const [blur] = await render(Native);
    assert.deepEqual([blur.blurStartY, blur.blurEndY], [barHeight, midpoint], name);
    assert.deepEqual(blur.holes, headerGlass, name);
    assert.equal(blur.detectGlass, false);
    const [soft, outer] = await render(Legacy);
    assert.equal(soft.start, barHeight);
    assert.ok(outer.start <= soft.start && outer.layers >= 2 && outer.layers <= 8);
    assert.ok(Math.abs(outer.start * (1 - 1 / outer.layers) - midpoint) < 1e-6, name);
    assert.deepEqual(soft.holes, outer.holes, name);
    assert.equal(soft.holes.length, headerGlass.length);
    assert.equal(outer.detectGlass, false);
    assert.ok(Math.abs(Math.hypot(soft.radius, outer.radius) - 20) < 1e-6);
  }
});

test('each screen header blurs natively around its own glass instead of painting the theme colour', async t => {
  let tree;
  t.after(async () => act(async () => tree.unmount()));
  const render = async (Scrim, props) => {
    const element = React.createElement(Scrim, { edge: 'top', color: '#121214', intensity: 'header', ...props });
    await act(async () => { if (tree) tree.update(element); else tree = create(element); });
  };
  const Native = loadScrim('ios', false, {}, contourModule).default;
  await render(Native, { height: 188, blurOpacity: 1 });
  const blur = tree.root.findByType('EdgeBlurView');
  assert.equal(blur.props.glassInset, 0, 'headers without explicit glass masks are unchanged');
  assert.deepEqual(
    { edge: blur.props.edge, start: blur.props.blurStartY, holes: blur.props.holes },
    { edge: 'top', start: 140, holes: [] },
    'the native view finds the header glass itself and starts no lower than the header');
  assert.ok(blur.props.radius >= 16);
  assert.deepEqual(tree.root.findAll(node => ['LinearGradient', 'Host'].includes(node.type)), []);
  await render(Native, { height: 188, barHeight: 120, blurOpacity: 1 });
  assert.equal(tree.root.findByType('EdgeBlurView').props.blurStartY, 120);
  const previous = loadScrim('ios', false, {}, { supportsBlurStartY: true, supportsGlassInset: true }).default;
  await render(previous, { height: 155, headerTop: 47, headerGlass: [], blurOpacity: 1 });
  const previousBlur = tree.root.findByType('EdgeBlurView').props;
  assert.equal(previousBlur.blurStartY, 107);
  assert.equal('blurEndY' in previousBlur, false);
  await render(Native, { height: 188 });
  assert.equal(tree.root.findAllByType('EdgeBlurView').length, 0, 'headers without a blur keep their fade');
  assert.equal(tree.root.findAllByType('LinearGradient').length, 1);
  await render(loadScrim('ios').default, { height: 188, blurOpacity: 1 });
  assert.equal(tree.root.findAllByType('Host').length, 1, 'unscoped headers keep the SwiftUI material');
  await render(loadScrim('ios', false, {}, { supportsContourMask: true }).default,
    { height: 188, blurOpacity: 1, headerGlass: [], headerTop: 47 });
  const [soft, outer] = tree.root.findAllByType('EdgeBlurView').map(node => node.props);
  assert.equal(soft.start, 140);
  assert.equal(soft.style.insetInlineStart, 0);
  assert.equal(soft.detectGlass, false);
  assert.equal(outer.start * (1 - 1 / outer.layers), 93.5);
  await render(loadScrim('ios', false, {}, contourModule, false).default, { height: 188, blurOpacity: 1 });
  assert.equal(tree.root.findAllByType('EdgeBlurView').length, 0, 'iOS without Liquid Glass keeps the material');
  assert.equal(tree.root.findAllByType('Host').length, 1);
  await render(loadScrim('ios', false, {}, null, false).default, { height: 155, headerTop: 47, blurOpacity: 1 });
  const mask = tree.root.findByType('MaskContent').findByType('Rectangle').props.modifiers[0];
  assert.deepEqual([mask.startPoint.y, mask.endPoint.y], [77 / 119, 107 / 119]);
});

test('the custom floating backdrop fades content outside the glass and leaves it for the lens inside', async t => {
  const Scrim = loadScrim('ios').default;
  const navigation = { settings: { navigationStyle: 'floating' }, bottomInset: 11 };
  const height = 116;
  let tree;
  t.after(async () => act(async () => tree.unmount()));
  for (const color of ['#101226', '#121214', '#000000', '#f2f4f7']) {
    const view = opacity => React.createElement(Scrim, {
      navigation, color, height, intensity: 'subtle', blurOpacity: opacity,
    });
    await act(async () => { if (tree) tree.update(view(0)); else tree = create(view(0)); });
    await act(async () => tree.root.findByType('View').props.onLayout({ nativeEvent: { layout: { width: 428 } } }));
    const layer = () => tree.root.findByType('AnimatedView');
    assert.equal(layer().props.style.at(-1).opacity, 0, 'the entire effect disappears at rest');
    await act(async () => tree.update(view(1)));
    const stops = layer().children[0].findAllByType('stop');
    assert.ok(stops.every(stop => /^#[0-9a-f]{6}$/.test(stop.props.stopColor)), 'iOS ignores the alpha of an rgba stopColor');
    const pixel = rasterize(layer().children[0].findByType('svg'));
    const opacityAt = (x, y) => pixel(x, y)[3] / 255;
    const expected = tinycolor(color).toRgb();
    const [r, g, b] = Array.from(pixel(10, 110).slice(0, 3), channel => channel * 255 / pixel(10, 110)[3]);
    assert.ok([r - expected.r, g - expected.g, b - expected.b].every(d => Math.abs(d) <= 3), 'the tint is the theme colour');
    const contrast = (x, y) => {
      const fade = foreground => tinycolor.mix(foreground, color, 100 * opacityAt(x, y));
      return tinycolor.readability(fade('#fff'), fade('#07636b'));
    };
    assert.ok(contrast(10, 15) > 6, 'the visible class stays legible above the bar');
    assert.ok(contrast(10, 90) < 1.2, 'content beside the glass recedes');
    const inside = opacityAt(200, 90);
    assert.ok(inside > 0.2 && inside < 0.32, 'the lens refracts the content under a light tint');
    assert.ok(contrast(200, 90) > 2, 'the refracted content keeps its contrast');
    for (let y = 1; y < height; y++) {
      const step = opacityAt(10, y) - opacityAt(10, y - 1);
      assert.ok(step >= -0.01 && step < 0.05, 'no abrupt horizontal strip');
    }
  }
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
  const loadMetrics = (osVersion, nativeGlassAvailable = null, taskAssistantEnabled = false) => loadStrict('src/navigation/navigationMetrics.js', {
    '../config/scheduleRecognition': { taskAssistantEnabled },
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
  const chat = loadMetrics('26.0', true, true);
  assert.equal(chat.usesNativeTabBar({ navigationStyle: 'liquidGlass' }), true, 'the AI tab keeps native glass');
  assert.equal(chat.usesFloatingBottomNavigation('liquidGlass'), true);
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

  assert.equal(ios26.usesNativeTabBar({ navigationStyle: 'liquidGlass' }), true);
  assert.equal(ios26.usesNativeTabBar({ navigationStyle: 'liquidGlass', liquidGlass: false }), false);
  assert.equal(ios26.usesNativeTabBar({ navigationStyle: 'floating' }), false);
  assert.equal(loadMetrics('27.0').usesNativeTabBar({ navigationStyle: 'liquidGlass' }), true, 'iOS 27 detaches the prominent tab');
  assert.equal(ios18.usesNativeTabBar({ navigationStyle: 'liquidGlass' }), false);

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
      '../config/scheduleRecognition': { taskAssistantEnabled: false },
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
        useWindowDimensions: () => ({ width: 320 }),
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
      '../../../../config/scheduleRecognition': { taskAssistantEnabled: true },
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

  assert.equal(bothOn.tree.root.findAllByType('Plus').length, 4, 'all four previews include the action');
  assert.equal(bothOn.tree.root.findAllByType('Sparkle').length, 4, 'the previews include AI when enabled');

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
        Text: 'Text',
        View: 'View',
      },
      'react-native-gesture-handler': {
        GestureDetector: ({ gesture, children }) => {
          panHandlers = gesture;
          return children;
        },
        Gesture: {
          Pan: () => {
            const gesture = { config: {} };
            for (const option of ['runOnJS', 'enabled', 'minDistance', 'shouldCancelWhenOutside']) {
              gesture[option] = (value) => { gesture.config[option] = value; return gesture; };
            }
            for (const event of ['onBegin', 'onUpdate', 'onFinalize']) {
              gesture[event] = (callback) => { gesture[event.slice(2).toLowerCase()] = callback; return gesture; };
            }
            return gesture;
          },
        },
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

  assert.deepEqual(iosGlass.getPan().config, { runOnJS: true, enabled: true, minDistance: 0, shouldCancelWhenOutside: false },
    'the drag starts natively on the first movement, before a swipe-back can take it');
  await act(async () => iosGlass.getPan().begin({ x: 150 }));
  assert.equal(iosGlass.interactions.at(-1), true);
  const glassThumb = iosGlass.tree.root.findByType('AppGlass');
  assert.equal(glassThumb.props.glassStyle, 'clear', 'active drag morphs into clear Liquid Glass lens');
  assert.equal(glassThumb.props.interactive, true);
  assert.equal(flatten(glassThumb.props.style).width, 54);
  assert.equal(flatten(glassThumb.props.style).height, 32);

  await act(async () => iosGlass.getPan().update({ x: 200 }));
  await act(async () => iosGlass.getPan().finalize());
  assert.equal(iosGlass.interactions.at(-1), false);
  assert.equal(iosGlass.tree.root.findAllByType('AppGlass').length, 0);
  assert.ok(iosGlass.values.length >= 1);

  // iOS with Liquid Glass OFF: identical 38x24 white pill both at rest and while dragging (no glass lens).
  const iosNoGlass = await mountSlider({ os: 'ios', blur: true, liquidGlass: false });
  await act(async () => iosNoGlass.getPan().begin({ x: 150 }));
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
    './GlassHeaderLayout': headerLayout,
    react: React,
    'react-native': { StyleSheet: { create: (v) => v }, View: 'View' },
    '../../utils/iosGlass': { isIOSLiquidGlassRuntimeSupported: () => runtime },
    '../../utils/swiftUI': swiftUI(expoUI, { Host: 'Host', Picker: 'Picker', Text: 'SwiftText' }, {
      pickerStyle: (style) => ({ pickerStyle: style }),
      tag: (value) => ({ tag: value }),
      controlSize: (size) => ({ controlSize: size }),
      glassEffect: (params) => ({ glassEffect: params }),
      accessibilityLabel: (label) => ({ accessibilityLabel: label }),
    }),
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
  assert.equal(host.props.ignoreSafeArea, 'all', 'the inline picker uses the parent layout for safe area spacing');
  assert.equal(host.props.style, false);
  await act(async () => host.props.onLayoutContent({ nativeEvent: { width: 98, height: 36 } }));
  assert.deepEqual(tree.root.findByType('Host').props.style, { minHeight: 36 }, 'the measured height survives a host that loses its native size');
  const wrapper = tree.root.findByType('View');
  assert.deepEqual(wrapper.props.style.at(-1), { width: 98 });
  assert.equal(wrapper.props.onStartShouldSetResponder(), true, 'the control owns its touches');
  assert.equal(wrapper.props.onResponderTerminationRequest(), false, 'a parent swipe cannot take a drag across segments');
  const picker = tree.root.findByType('Picker');
  assert.equal(picker.props.selection, '0');
  assert.deepEqual(picker.props.modifiers, [
    { pickerStyle: 'segmented' },
    { controlSize: 'large' },
    { glassEffect: { glass: { variant: 'regular' }, shape: 'capsule' } },
  ], 'the track is glass at rest, not only while the selection is dragged');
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

test('the inbox cover starts opaque, clears through a far and a near blur and leaves nothing at rest', async () => {
  const lerp = (x, [a, b], [c, d]) => c + (d - c) * Math.min(1, Math.max(0, (x - a) / (b - a)));
  const { default: FocusReveal } = loadStrict('src/components/ui/FocusReveal.jsx', {
    react: React,
    'react-native': { View: 'View', StyleSheet: { create: value => value, absoluteFill: {} } },
    'react-native-reanimated': {
      __esModule: true, default: { View: 'AnimatedView' }, Extrapolation: { CLAMP: 'clamp' },
      interpolate: lerp, useAnimatedStyle: style => style(),
    },
    '../../utils/iosGlass': { isIOSLiquidGlassRuntimeSupported: () => true },
    './EdgeGradientScrim': { loadEdgeBlur: () => ({ View: 'EdgeBlur', supportsBlurEndY: true }) },
  });
  const opacities = async value => {
    let tree;
    await act(async () => { tree = create(React.createElement(FocusReveal, { progress: { value }, color: '#111', blurs: true })); });
    assert.equal(tree.root.findByType('View').props.pointerEvents, 'none');
    const result = tree.root.findAllByType('AnimatedView').map(view => Object.assign({}, ...view.props.style).opacity);
    await act(async () => tree.unmount());
    return result;
  };
  assert.deepEqual(await opacities(0), [0, 0, 1]);
  assert.deepEqual(await opacities(1), [0, 0, 0]);
  const [far, near, veil] = await opacities(0.9);
  assert.ok(far > 0 && far < near && veil < 0.5, 'the strong blur leaves before the light one');
});
