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

const themes = require('../src/config/themes.js').default;
const { CONTROL_HEIGHT, PRESSED_OPACITY, RADIUS } = require('../src/config/uiTokens.js');

const MODES = ['light', 'dark', 'oled'];
const ACCENTS = ['blue', 'red', 'pastelYellow', '#C00060'];
const flat = style => Object.assign({}, ...[].concat(style).flat(Infinity).filter(Boolean));

function mount(os = 'ios', language = 'uk') {
  const haptics = [];
  const native = {
    Platform: { OS: os },
    StyleSheet: { create: styles => styles, hairlineWidth: 1, absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 } },
    View: 'View',
    Text: 'Text',
    Pressable: React.forwardRef((props, ref) => {
      if (ref) ref.current = 'pressable';
      return React.createElement('Pressable', props, props.children);
    }),
  };
  const mocks = {
    'react-native': native,
    './MorphingLoader': 'Loader',
    './AppGlass': { __esModule: true, default: props => React.createElement('AppGlass', props, props.children) },
    '../../utils/haptics': { triggerHaptic: name => haptics.push(name) },
    '../../context/ScheduleProvider': { useScheduleData: () => ({ lang: language }) },
    'phosphor-react-native': { X: 'CloseIcon' },
  };
  return {
    haptics,
    AppButton: load('src/components/ui/AppButton.jsx', mocks),
    IconButton: load('src/components/ui/IconButton.jsx', mocks).default,
    CloseButton: load('src/components/ui/CloseButton.jsx', mocks).default,
  };
}

async function render(t, element) {
  let tree;
  await act(async () => { tree = create(element); });
  t.after(async () => act(async () => tree.unmount()));
  return tree;
}

test('every variant takes its colors from the theme in every mode', () => {
  const { getButtonColors } = mount().AppButton;
  for (const mode of MODES) {
    for (const accent of ACCENTS) {
      const colors = themes.getColors(mode, accent);
      const label = `${mode}/${accent}`;
      assert.deepEqual(getButtonColors('primary', colors), { background: colors.accentColor, text: colors.textOnAccent, filled: true }, label);
      assert.deepEqual(getButtonColors('secondary', colors), { background: colors.backgroundColor3, text: colors.textColor, filled: false }, label);
      assert.deepEqual(getButtonColors('ghost', colors), { background: 'transparent', text: colors.accentTextColor, filled: false }, label);
      assert.deepEqual(getButtonColors('danger', colors), { background: colors.dangerFill, text: colors.onDanger, filled: true }, label);
      assert.deepEqual(getButtonColors('dangerSoft', colors), { background: colors.dangerSoft, text: colors.dangerColor, filled: false }, label);
      assert.deepEqual(getButtonColors('unknown', colors), getButtonColors('primary', colors), `${label}: unknown falls back to primary`);
    }
  }
});

test('sizes follow the control height tokens', () => {
  const { BUTTON_SIZES } = mount().AppButton;
  assert.deepEqual(BUTTON_SIZES.md, { minHeight: CONTROL_HEIGHT.md, paddingHorizontal: 16, iconSize: 18, text: { fontSize: 14, fontWeight: '600', lineHeight: 20 } });
  assert.deepEqual(BUTTON_SIZES.lg, { minHeight: CONTROL_HEIGHT.lg, paddingHorizontal: 20, iconSize: 20, text: { fontSize: 16, fontWeight: '600', lineHeight: 22 } });
  assert.equal(CONTROL_HEIGHT.md, 44);
  assert.equal(CONTROL_HEIGHT.lg, 52);
});

test('interaction states: disabled wins, then pressed, then hover; filled surfaces dim and others get a tint', () => {
  const { getInteractionStyle } = mount().AppButton;
  const hoverColor = 'rgba(0,0,0,0.06)';
  assert.deepEqual(getInteractionStyle({ disabled: true, pressed: true, hovered: true, hoverColor }), { opacity: 0.45 });
  assert.deepEqual(getInteractionStyle({ pressed: true, hovered: true, hoverColor }), { opacity: PRESSED_OPACITY });
  assert.deepEqual(getInteractionStyle({ hovered: true, filled: true, hoverColor }), { opacity: 0.9 });
  assert.deepEqual(getInteractionStyle({ hovered: true, hoverColor }), { backgroundImage: `linear-gradient(${hoverColor}, ${hoverColor})` });
  assert.equal(getInteractionStyle({ hoverColor }), null);
});

test('AppButton is a labelled button with the medium size, press feedback and optional haptics', async t => {
  const colors = themes.getColors('light', 'blue');
  const presses = [];
  const ui = mount('ios');
  const AppButton = ui.AppButton.default;
  const tree = await render(t, React.createElement(AppButton, {
    label: 'Save', themeColors: colors, onPress: () => presses.push('save'), testID: 'save',
  }));
  const button = tree.root.findByType('Pressable');
  assert.equal(button.props.accessibilityRole, 'button');
  assert.equal(button.props.accessibilityLabel, 'Save');
  assert.deepEqual(button.props.accessibilityState, { disabled: false, busy: false });
  assert.equal(button.props.testID, 'save');
  const resting = flat(button.props.style({}));
  assert.equal(resting.minHeight, 44);
  assert.equal(resting.paddingHorizontal, 16);
  assert.equal(resting.borderRadius, RADIUS.button);
  assert.equal(resting.backgroundColor, colors.accentColor);
  assert.equal(resting.alignSelf, 'flex-start');
  assert.equal(flat(button.props.style({ pressed: true })).opacity, PRESSED_OPACITY);
  assert.equal(flat(button.props.style({ hovered: true })).opacity, 0.9);
  await act(async () => button.props.onPress());
  assert.deepEqual(presses, ['save']);
  assert.deepEqual(ui.haptics, []);
});

test('AppButton variants, large size, icon, full width, accessibility label and haptic', async t => {
  const colors = themes.getColors('dark', 'red');
  const ui = mount('ios');
  const AppButton = ui.AppButton.default;
  const tree = await render(t, React.createElement(AppButton, {
    label: 'Delete', variant: 'dangerSoft', size: 'lg', icon: 'TrashIcon', fullWidth: true, haptic: 'warning',
    accessibilityLabel: 'Delete schedule', accessibilityLiveRegion: 'polite', themeColors: colors, onPress() {},
  }));
  const button = tree.root.findByType('Pressable');
  const resting = flat(button.props.style({}));
  assert.equal(button.props.accessibilityLabel, 'Delete schedule');
  assert.equal(button.props.accessibilityLiveRegion, 'polite', 'extra props reach the pressable');
  assert.equal(button.props.accessibilityRole, 'button', 'extra props cannot replace the role');
  assert.equal(resting.minHeight, 52);
  assert.equal(resting.paddingHorizontal, 20);
  assert.equal(resting.backgroundColor, colors.dangerSoft);
  assert.equal(resting.alignSelf, 'stretch');
  const icon = tree.root.findByType('TrashIcon');
  assert.equal(icon.props.size, 20);
  assert.equal(icon.props.color, colors.dangerColor);
  assert.equal(flat(button.props.style({ hovered: true })).backgroundImage, `linear-gradient(${colors.hoverColor}, ${colors.hoverColor})`);
  await act(async () => button.props.onPress());
  assert.deepEqual(ui.haptics, ['warning']);
});

test('a disabled AppButton dims and reports its state; a loading one keeps its size and blocks presses', async t => {
  const colors = themes.getColors('light', 'blue');
  const AppButton = mount().AppButton.default;
  const disabled = await render(t, React.createElement(AppButton, { label: 'Save', themeColors: colors, disabled: true }));
  const off = disabled.root.findByType('Pressable');
  assert.equal(off.props.disabled, true);
  assert.deepEqual(off.props.accessibilityState, { disabled: true, busy: false });
  assert.equal(flat(off.props.style({ hovered: true })).opacity, 0.45);

  const loading = await render(t, React.createElement(AppButton, { label: 'Save', themeColors: colors, loading: true }));
  const busy = loading.root.findByType('Pressable');
  assert.equal(busy.props.disabled, true);
  assert.deepEqual(busy.props.accessibilityState, { disabled: true, busy: true });
  assert.equal(loading.root.findAllByType('Loader').length, 1);
  assert.equal(loading.root.findAllByType('Text').length, 1, 'the label stays in the layout so the width does not jump');
  assert.equal(flat(busy.props.style({ hovered: true })).opacity, undefined);
  assert.equal(disabled.root.findAllByType('Loader').length, 0);
});

test('web buttons animate color changes', () => {
  const { WEB_TRANSITION } = mount('web').AppButton;
  assert.match(WEB_TRANSITION.transition, /background-color 120ms .*opacity 120ms/);
  assert.equal(mount('ios').AppButton.WEB_TRANSITION, null);
});

test('web buttons disable the shared transition under the reduced-motion media query', async t => {
  const { WEB_TRANSITION } = mount('web').AppButton;
  const WebThemeStyles = load('src/components/ui/WebThemeStyles.web.jsx', {
    './WebTimePicker.css': {},
    '../../hooks/useWebAppIcon': () => '/classic.png',
    '../../hooks/useAppTheme': () => ({ colorScheme: 'light', colors: themes.getColors('light') }),
    '../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'en' }) },
  }).default;
  const originalDocument = global.document;
  global.document = { documentElement: {} };
  t.after(() => { global.document = originalDocument; });
  const tree = await render(t, React.createElement(WebThemeStyles));
  const css = tree.root.findByType('style').props.children;
  assert.match(WEB_TRANSITION.transition, /^var\(--planit-button-transition,/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*:root \{ --planit-button-transition: none; \}/);
});

test('icon button colors per variant', () => {
  const { getIconButtonColors } = load('src/components/ui/IconButton.jsx', {
    'react-native': { Platform: { OS: 'ios' }, StyleSheet: { create: styles => styles }, Pressable: 'Pressable', View: 'View' },
    './MorphingLoader': 'Loader',
    '../../utils/haptics': { triggerHaptic() {} },
  });
  for (const mode of MODES) {
    const colors = themes.getColors(mode, 'blue');
    assert.deepEqual(getIconButtonColors('plain', colors), { background: 'transparent', icon: colors.textColor, hover: colors.hoverColor }, mode);
    assert.deepEqual(getIconButtonColors('tinted', colors), { background: colors.accentSoft, icon: colors.accentTextColor, hover: colors.hoverColor }, mode);
    const onColor = getIconButtonColors('onColor', colors);
    assert.equal(onColor.icon, '#FFFFFF');
    assert.match(onColor.background, /^rgba\(255,255,255,0\.\d+\)$/);
  }
});

test('IconButton is a 44px labelled button that forwards its ref and extra props', async t => {
  const colors = themes.getColors('light', 'blue');
  const ui = mount('web');
  const ref = React.createRef();
  const presses = [];
  const tree = await render(t, React.createElement(ui.IconButton, {
    ref, icon: 'MenuIcon', accessibilityLabel: 'Menu', themeColors: colors, 'aria-keyshortcuts': 'M',
    accessibilityState: { expanded: true }, haptic: 'selection', onPress: () => presses.push('menu'),
  }));
  const button = tree.root.findByType('Pressable');
  assert.equal(ref.current, 'pressable');
  assert.equal(button.props.accessibilityLabel, 'Menu');
  assert.equal(button.props['aria-keyshortcuts'], 'M');
  assert.deepEqual(button.props.accessibilityState, { expanded: true, disabled: false, busy: false });
  const resting = flat(button.props.style({}));
  assert.equal(resting.width, 44);
  assert.equal(resting.height, 44);
  assert.equal(resting.borderRadius, RADIUS.control);
  assert.equal(resting.backgroundColor, 'transparent');
  assert.equal(flat(button.props.style({ hovered: true })).backgroundImage, `linear-gradient(${colors.hoverColor}, ${colors.hoverColor})`);
  assert.equal(flat(button.props.style({ pressed: true })).opacity, PRESSED_OPACITY);
  const icon = tree.root.findByType('MenuIcon');
  assert.equal(icon.props.size, 20);
  assert.equal(icon.props.color, colors.textColor);
  await act(async () => button.props.onPress());
  assert.deepEqual(presses, ['menu']);
  assert.deepEqual(ui.haptics, ['selection']);
});

test('IconButton honours size, icon overrides, disabled and loading', async t => {
  const colors = themes.getColors('dark', 'blue');
  const { IconButton } = mount();
  const big = await render(t, React.createElement(IconButton, {
    icon: 'StepIcon', accessibilityLabel: 'More', themeColors: colors, size: 56, iconSize: 26, iconWeight: 'bold',
    iconColor: '#123456', variant: 'tinted', disabled: true,
  }));
  const button = big.root.findByType('Pressable');
  assert.equal(flat(button.props.style({})).width, 56);
  assert.equal(flat(button.props.style({})).backgroundColor, colors.accentSoft);
  assert.equal(flat(button.props.style({ hovered: true })).opacity, 0.45);
  assert.equal(button.props.disabled, true);
  const icon = big.root.findByType('StepIcon');
  assert.deepEqual([icon.props.size, icon.props.weight, icon.props.color], [26, 'bold', '#123456']);

  const loading = await render(t, React.createElement(IconButton, { icon: 'StepIcon', accessibilityLabel: 'More', themeColors: colors, loading: true }));
  assert.equal(loading.root.findAllByType('StepIcon').length, 0);
  assert.equal(loading.root.findAllByType('Loader').length, 1);
  assert.deepEqual(loading.root.findByType('Pressable').props.accessibilityState, { disabled: true, busy: true });
});

test('CloseButton defaults to the localized close label and shows the Esc hint only on the web', async t => {
  const colors = themes.getColors('light', 'blue');
  const web = mount('web', 'uk');
  const ref = React.createRef();
  const withHint = await render(t, React.createElement(web.CloseButton, { ref, themeColors: colors, showEscHint: true, onPress() {} }));
  const button = withHint.root.findByType('Pressable');
  assert.equal(button.props.accessibilityLabel, 'Закрити');
  assert.equal(button.props['aria-keyshortcuts'], 'Escape');
  assert.equal(ref.current, 'pressable');
  assert.equal(withHint.root.findByType('CloseIcon').props.size, 18);
  assert.equal(withHint.root.findByType('CloseIcon').props.weight, 'bold');
  assert.equal(withHint.root.findByType('Text').props.children, 'Esc');

  const plain = await render(t, React.createElement(web.CloseButton, { themeColors: colors, accessibilityLabel: 'Dismiss' }));
  assert.equal(plain.root.findByType('Pressable').props.accessibilityLabel, 'Dismiss');
  assert.equal(plain.root.findAllByType('Text').length, 0);
  assert.equal(plain.root.findByType('Pressable').props['aria-keyshortcuts'], undefined);

  const native = mount('ios', 'en');
  const onNative = await render(t, React.createElement(native.CloseButton, { themeColors: colors, showEscHint: true }));
  assert.equal(onNative.root.findByType('Pressable').props.accessibilityLabel, 'Close');
  assert.equal(onNative.root.findAllByType('Text').length, 0);
});

test('iOS glass buttons keep full surface opacity and a 44 pt target for small icons', async t => {
  const ui = mount('ios');
  const props = { variant: 'glass', themeColors: themes.getColors('light', 'blue'), icon: 'PlusIcon', disabled: true };
  for (const Component of [ui.IconButton, ui.AppButton.default]) {
    const tree = await render(t, React.createElement(Component, { ...props, label: 'Add', size: Component === ui.IconButton ? 32 : 'md' }));
    const button = tree.root.findByType('Pressable');
    assert.equal(flat(button.props.style({ pressed: true })).opacity, undefined);
    assert.equal(tree.root.findByType('AppGlass').props.interactive, false);
    assert.equal(flat(tree.root.findByType('PlusIcon').parent.props.style).opacity, 0.45);
    if (Component === ui.IconButton) assert.equal(button.props.hitSlop, 6);
  }
});

test('the icon sits before the label by default and after it with iconPosition end', async t => {
  const colors = themes.getColors('light', 'blue');
  const AppButton = mount().AppButton.default;
  const order = async props => {
    const tree = await render(t, React.createElement(AppButton, { label: 'Next', icon: 'ArrowIcon', themeColors: colors, ...props }));
    return tree.root.findByType('Pressable').findAll(node => node.type === 'ArrowIcon' || node.type === 'Text')
      .map(node => node.type);
  };
  assert.deepEqual(await order({}), ['ArrowIcon', 'Text']);
  assert.deepEqual(await order({ iconPosition: 'start' }), ['ArrowIcon', 'Text']);
  assert.deepEqual(await order({ iconPosition: 'end' }), ['Text', 'ArrowIcon']);
});

const tinycolor = require('tinycolor2');
const withoutAlpha = value => tinycolor(value).setAlpha(1).toHexString();

test('a context color fills primary buttons with the most readable label', () => {
  const { getButtonColors } = mount().AppButton;
  const colors = themes.getColors('light', 'blue');
  const fills = [...Object.values(themes.accentColors), '#FFFFFF', '#000000', '#FFEB3B', '#1E3A8A'];
  for (const fill of fills) {
    const button = getButtonColors('primary', colors, fill);
    assert.equal(button.background, fill);
    assert.equal(button.filled, true);
    assert.ok(tinycolor.readability(button.text, fill) >= 4.5, `${fill}: ${button.text}`);
  }
  assert.equal(getButtonColors('primary', colors, '#FFFFFF').text, '#111827');
  assert.equal(getButtonColors('primary', colors, '#000000').text, '#ffffff');
  assert.deepEqual(getButtonColors('primary', colors), { background: colors.accentColor, text: colors.textOnAccent, filled: true });
});

test('a tinted button washes the context color over the surface and keeps the theme text readable', () => {
  const { getButtonColors } = mount().AppButton;
  for (const mode of MODES) {
    const colors = themes.getColors(mode, 'blue');
    for (const tint of Object.values(themes.accentColors)) {
      const button = getButtonColors('tinted', colors, tint);
      assert.equal(withoutAlpha(button.background), tinycolor(tint).toHexString());
      assert.ok(Math.abs(tinycolor(button.background).getAlpha() - 0.12) < 0.01);
      assert.ok(Math.abs(tinycolor(button.border).getAlpha() - 0.24) < 0.01);
      assert.equal(button.text, colors.textColor);
      assert.equal(button.icon, tint);
      assert.equal(button.filled, false);
      for (const surface of [colors.backgroundColor, colors.backgroundColor2]) {
        assert.ok(tinycolor.readability(button.text, tinycolor.mix(surface, tint, 12)) >= 4.5, `${mode} ${tint} on ${surface}`);
      }
    }
    const themed = getButtonColors('tinted', colors);
    assert.equal(themed.icon, colors.accentColor, 'without a color the tint follows the theme accent');
    assert.equal(getButtonColors('tinted', colors, 'not a color').background, colors.backgroundColor2, 'an invalid color falls back to the surface');
  }
});

test('a tinted AppButton draws the border and icon in the context color and takes the usual states', async t => {
  const colors = themes.getColors('dark', 'blue');
  const AppButton = mount().AppButton.default;
  const tree = await render(t, React.createElement(AppButton, {
    label: 'Other class', variant: 'tinted', color: '#E11D48', icon: 'ClockIcon', themeColors: colors, onPress() {},
  }));
  const button = tree.root.findByType('Pressable');
  const resting = flat(button.props.style({}));
  assert.equal(resting.borderWidth, 1);
  assert.ok(Math.abs(tinycolor(resting.borderColor).getAlpha() - 0.24) < 0.01);
  assert.ok(Math.abs(tinycolor(resting.backgroundColor).getAlpha() - 0.12) < 0.01);
  assert.equal(tree.root.findByType('ClockIcon').props.color, '#E11D48');
  assert.equal(tree.root.findByType('Text').props.style.at(-1).color, colors.textColor);
  assert.equal(flat(button.props.style({ hovered: true })).backgroundImage, `linear-gradient(${colors.hoverColor}, ${colors.hoverColor})`);
  assert.equal(flat(button.props.style({ pressed: true })).opacity, PRESSED_OPACITY);
  const filled = await render(t, React.createElement(AppButton, { label: 'Pick', color: '#E11D48', themeColors: colors }));
  const fill = filled.root.findByType('Pressable');
  assert.equal(flat(fill.props.style({})).backgroundColor, '#E11D48');
  assert.equal(flat(fill.props.style({})).borderWidth, undefined, 'a filled button has no border');
  assert.equal(flat(fill.props.style({ hovered: true })).opacity, 0.9);
});

test('IconButton takes a context color for the tinted wash and the plain icon', async t => {
  const colors = themes.getColors('light', 'blue');
  const { getIconButtonColors } = load('src/components/ui/IconButton.jsx', {
    'react-native': { Platform: { OS: 'ios' }, StyleSheet: { create: styles => styles, hairlineWidth: 1 }, Pressable: 'Pressable', View: 'View' },
    './MorphingLoader': 'Loader',
    '../../utils/haptics': { triggerHaptic() {} },
  });
  const tinted = getIconButtonColors('tinted', colors, '#0D9488');
  assert.equal(tinted.icon, '#0D9488');
  assert.ok(Math.abs(tinycolor(tinted.background).getAlpha() - 0.12) < 0.01);
  assert.ok(Math.abs(tinycolor(tinted.border).getAlpha() - 0.24) < 0.01);
  assert.equal(getIconButtonColors('plain', colors, '#0D9488').icon, '#0D9488');
  assert.deepEqual(getIconButtonColors('tinted', colors), { background: colors.accentSoft, icon: colors.accentTextColor, hover: colors.hoverColor });
  assert.equal(getIconButtonColors('plain', colors).icon, colors.textColor);
  const ui = mount('web');
  const tree = await render(t, React.createElement(ui.IconButton, { icon: 'Tag', accessibilityLabel: 'Tag', variant: 'tinted', color: '#0D9488', themeColors: colors }));
  const resting = flat(tree.root.findByType('Pressable').props.style({}));
  assert.equal(resting.borderWidth, 1);
  assert.equal(tree.root.findByType('Tag').props.color, '#0D9488');
});

test('AppButton and IconButton glass variant renders interactive iOS glass with scale press feedback and falls back cleanly off iOS', async t => {
  const colors = themes.getColors('dark', 'blue');
  const mountWithGlass = os => {
    const glassProps = [];
    const native = {
      Platform: { OS: os },
      StyleSheet: { create: styles => styles, hairlineWidth: 1, absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 } },
      View: 'View',
      Text: 'Text',
      Pressable: React.forwardRef((props, ref) => React.createElement('Pressable', { ...props, ref }, props.children)),
    };
    const mocks = {
      'react-native': native,
      './MorphingLoader': 'Loader',
      './AppGlass': { __esModule: true, default: props => { glassProps.push(props); return React.createElement('AppGlass', props); } },
      '../../utils/haptics': { triggerHaptic() {} },
      '../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'en' }) },
    };
    return {
      glassProps,
      AppButton: load('src/components/ui/AppButton.jsx', mocks).default,
      IconButton: load('src/components/ui/IconButton.jsx', mocks).default,
    };
  };

  const ios = mountWithGlass('ios');
  const btnTree = await render(t, React.createElement(ios.AppButton, { label: 'Filter', variant: 'glass', themeColors: colors, onPress() {} }));
  const btn = btnTree.root.findByType('Pressable');
  assert.equal(flat(btn.props.style({})).backgroundColor, 'transparent');
  assert.equal(flat(btn.props.style({})).borderRadius, RADIUS.pill);
  assert.deepEqual(flat(btn.props.style({ pressed: true })).transform, [{ scale: 0.97 }], 'glass press uses scale rather than dimming GlassView opacity');
  assert.equal(flat(btn.props.style({ pressed: true })).opacity, undefined);
  assert.equal(ios.glassProps[0].pointerEvents, 'auto', 'UIKit receives the touch for the interactive lens');
  assert.equal(ios.glassProps[0].interactive, true);

  const iconTree = await render(t, React.createElement(ios.IconButton, { icon: 'Gear', accessibilityLabel: 'Settings', variant: 'glass', themeColors: colors, onPress() {} }));
  const iconBtn = iconTree.root.findByType('Pressable');
  assert.equal(flat(iconBtn.props.style({})).backgroundColor, 'transparent');
  assert.deepEqual(flat(iconBtn.props.style({ pressed: true })).transform, [{ scale: 0.97 }]);
  assert.equal(flat(iconBtn.props.style({ pressed: true })).opacity, undefined);
  assert.equal(ios.glassProps[1].pointerEvents, 'auto');

  const android = mountWithGlass('android');
  const fallbackTree = await render(t, React.createElement(android.AppButton, { label: 'Filter', variant: 'glass', themeColors: colors, onPress() {} }));
  assert.equal(android.glassProps.length, 0);
  assert.equal(flat(fallbackTree.root.findByType('Pressable').props.style({})).backgroundColor, colors.backgroundColor3);
});
