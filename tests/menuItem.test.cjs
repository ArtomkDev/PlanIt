const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;

// A Pressable that resolves its style and children for the pointer state a test picks.
const pointer = { hovered: false, focused: false, pressed: false };
const Pressable = React.forwardRef(function Pressable({ style, children, ...props }, ref) {
  return React.createElement('Pressable', { ref, ...props, style: style(pointer) }, children(pointer));
});

const mocks = {
  'react-native': {
    Pressable, Text: 'Text', View: 'View', StyleSheet: { create: value => value, hairlineWidth: 1 },
    Platform: { OS: 'android' },
  },
  'react-native-reanimated': { View: 'AnimatedView' },
};

const compiled = new Map();
function load(relative) {
  const filename = path.resolve(__dirname, '..', relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (name in mocks) return mocks[name];
    if (!name.startsWith('.')) return original(name);
    const target = path.resolve(path.dirname(filename), name);
    const resolved = [target, target + '.js', target + '.jsx'].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
    return load(path.relative(path.resolve(__dirname, '..'), resolved));
  };
  if (!compiled.has(filename)) {
    compiled.set(filename, babel.transformFileSync(filename, {
      configFile: false, babelrc: false,
      plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
    }).code);
  }
  mod._compile(compiled.get(filename), filename);
  return mod.exports;
}

const themes = load('src/config/themes.js').default;
const { PRESSED_OPACITY, TYPE } = load('src/config/uiTokens.js');
const { default: MenuItem, formatBadge, getMenuItemColors } = load('src/components/ui/MenuItem.jsx');
const { default: SectionLabel } = load('src/components/ui/SectionLabel.jsx');

const flatten = style => Object.assign({}, ...[].concat(style).flat(Infinity).filter(Boolean));
async function render(element) {
  let tree;
  await act(async () => { tree = create(element, { createNodeMock: () => ({ focus() {} }) }); });
  return tree;
}
const icon = ({ color, size, selected }) => React.createElement('Icon', { color, size, selected });
const labels = tree => tree.root.findAllByType('Text').map(node => node.props.children);

for (const mode of ['light', 'dark']) {
  test(`${mode}: an item tints its background for hover and press and its text for selection and danger`, async () => {
    const colors = themes.getColors(mode, 'blue');
    assert.deepEqual(getMenuItemColors(colors), {
      backgroundColor: 'transparent', iconColor: colors.textColor2, labelColor: colors.textColor, opacity: 1,
    });
    assert.equal(getMenuItemColors(colors, { hovered: true }).backgroundColor, colors.hoverColor);
    assert.equal(getMenuItemColors(colors, { pressed: true }).backgroundColor, colors.pressedColor);
    assert.equal(getMenuItemColors(colors, { hovered: true, pressed: true }).backgroundColor, colors.pressedColor);

    const selected = getMenuItemColors(colors, { selected: true });
    assert.equal(selected.backgroundColor, colors.accentSoft);
    assert.equal(selected.iconColor, colors.accentTextColor, 'the icon takes the same accent as the label');
    assert.equal(selected.labelColor, colors.accentTextColor);
    assert.equal(getMenuItemColors(colors, { selected: true, hovered: true }).backgroundColor, colors.accentSoft);
    assert.equal(getMenuItemColors(colors, { selected: true, pressed: true }).opacity, PRESSED_OPACITY);
    assert.equal(getMenuItemColors(colors, { pressed: true }).opacity, 1, 'an unselected item shows the press in its background');

    const danger = getMenuItemColors(colors, { danger: true });
    assert.equal(danger.iconColor, colors.dangerColor);
    assert.equal(danger.labelColor, colors.dangerColor);
    assert.equal(getMenuItemColors(colors, { danger: true, selected: true }).labelColor, colors.accentTextColor);
  });
}

test('a count badge reads 99+ past 99', async () => {
  assert.deepEqual([1, 99, 100, 250].map(formatBadge), ['1', '99', '99+', '99+']);
});

test('a sidebar tab is a 44 px row with a 20 px icon, a label and a count', async () => {
  const colors = themes.getColors('light', 'blue');
  const presses = [];
  const tree = await render(React.createElement(MenuItem, {
    label: 'Tasks', shortcut: 'G T', accessibilityRole: 'tab', selected: true, badge: 120, themeColors: colors,
    renderIcon: icon, onPress: () => presses.push('tasks'),
  }));
  const item = tree.root.findByType('Pressable');
  assert.equal(item.props.accessibilityRole, 'tab');
  assert.equal(item.props['aria-selected'], true);
  assert.equal(item.props['aria-keyshortcuts'], 'G T');
  assert.equal(item.props.accessibilityLabel, 'Tasks, 99+');
  assert.equal(item.props['aria-current'], undefined);
  const style = flatten(item.props.style);
  assert.deepEqual([style.minHeight, style.borderRadius, style.gap, style.backgroundColor], [44, 10, 10, colors.accentSoft]);
  assert.equal(style.minWidth, undefined);
  const iconProps = tree.root.findByType('Icon').props;
  assert.deepEqual([iconProps.size, iconProps.color, iconProps.selected], [20, colors.accentTextColor, true]);
  assert.deepEqual(labels(tree), ['Tasks', '99+']);
  const label = tree.root.findAllByType('Text')[0];
  assert.deepEqual([flatten(label.props.style).fontSize, flatten(label.props.style).fontWeight], [TYPE.label.fontSize, TYPE.label.fontWeight]);
  act(() => item.props.onPress());
  assert.deepEqual(presses, ['tasks']);
});

test('an unselected button reports no selection and marks the current page', async () => {
  const colors = themes.getColors('light', 'blue');
  const tree = await render(React.createElement(MenuItem, {
    label: 'General', current: 'page', themeColors: colors, renderIcon: icon, danger: true, disabled: true,
  }));
  const item = tree.root.findByType('Pressable');
  assert.equal(item.props.accessibilityRole, 'button');
  assert.equal(item.props['aria-selected'], undefined);
  assert.equal(item.props['aria-current'], 'page');
  assert.equal(item.props.disabled, true);
  assert.equal(item.props.accessibilityLabel, 'General');
  assert.equal(tree.root.findByType('Icon').props.color, colors.dangerColor);
});

test('the rail item drops its label, shows a dot for a count and carries its tooltip', async () => {
  const colors = themes.getColors('dark', 'blue');
  const tree = await render(React.createElement(MenuItem, {
    label: 'Notifications', iconOnly: true, badge: 3, themeColors: colors, renderIcon: icon,
  }, React.createElement('Tooltip')));
  assert.deepEqual(labels(tree), []);
  assert.equal(tree.root.findByType('Pressable').props.accessibilityLabel, 'Notifications, 3', 'the button is still named');
  assert.equal(flatten(tree.root.findByType('Pressable').props.style).minWidth, 44);
  const dots = tree.root.findAllByType('View').filter(node => flatten(node.props.style).width === 10);
  assert.equal(dots.length, 1);
  assert.equal(flatten(dots[0].props.style).backgroundColor, colors.accentColor);
  assert.equal(tree.root.findAllByType('Tooltip').length, 1);

  const plain = await render(React.createElement(MenuItem, { label: 'Account', iconOnly: true, themeColors: colors, renderIcon: icon }));
  assert.equal(plain.root.findAllByType('View').filter(node => flatten(node.props.style).width === 10).length, 0);
  const flagged = await render(React.createElement(MenuItem, { label: 'Inbox', dot: true, themeColors: colors, renderIcon: icon }));
  assert.equal(flagged.root.findAllByType('View').filter(node => flatten(node.props.style).width === 10).length, 1);
  assert.deepEqual(labels(flagged), ['Inbox']);
});

test('hover and press reach the background, and the ref reaches the pressable', async () => {
  const colors = themes.getColors('light', 'blue');
  const ref = React.createRef();
  const tree = await render(React.createElement(MenuItem, { ref, label: 'Settings', themeColors: colors, renderIcon: icon }));
  const background = () => flatten(tree.root.findByType('Pressable').props.style).backgroundColor;
  assert.equal(background(), 'transparent');
  pointer.hovered = true;
  await act(async () => tree.update(React.createElement(MenuItem, { ref, label: 'Settings', themeColors: colors, renderIcon: icon })));
  assert.equal(background(), colors.hoverColor);
  pointer.pressed = true;
  await act(async () => tree.update(React.createElement(MenuItem, { ref, label: 'Settings', themeColors: colors, renderIcon: icon })));
  assert.equal(background(), colors.pressedColor);
  pointer.hovered = pointer.pressed = false;
  assert.equal(typeof ref.current.focus, 'function', 'popover anchors and focus calls need the ref');
});

test('a section label is a quiet uppercase header', async () => {
  const colors = themes.getColors('light', 'blue');
  const tree = await render(React.createElement(SectionLabel, { themeColors: colors, style: { marginBottom: 4 } }, 'General'));
  const text = tree.root.findByType('Text');
  assert.equal(text.props.accessibilityRole, 'header');
  assert.equal(text.props.children, 'General');
  assert.deepEqual(flatten(text.props.style), { ...TYPE.section, color: colors.textColor2, marginBottom: 4 });
  assert.equal(TYPE.section.textTransform, 'uppercase');
  assert.equal(TYPE.section.letterSpacing, 0.4);
});

test('a primary action takes the accent without a selected background', () => {
  const colors = themes.getColors('light', 'blue');
  const accent = getMenuItemColors(colors, { accent: true });
  assert.deepEqual(accent, {
    backgroundColor: 'transparent', iconColor: colors.accentTextColor, labelColor: colors.accentTextColor, opacity: 1,
  });
  assert.equal(getMenuItemColors(colors, { accent: true, hovered: true }).backgroundColor, colors.hoverColor);
});

test('keyboard focus shows like hover, so arrowing through a menu leaves a mark', async () => {
  const colors = themes.getColors('light', 'blue');
  const tree = await render(React.createElement(MenuItem, {
    label: 'Open', accessibilityRole: 'menuitem', themeColors: colors, renderIcon: icon,
  }));
  pointer.focused = true;
  await act(async () => tree.update(React.createElement(MenuItem, {
    label: 'Open', accessibilityRole: 'menuitem', themeColors: colors, renderIcon: icon,
  })));
  pointer.focused = false;
  assert.equal(tree.root.findByType('Pressable').props.accessibilityRole, 'menuitem');
  assert.equal(flatten(tree.root.findByType('Pressable').props.style).backgroundColor, colors.hoverColor);
});

test('extra props reach the pressable and a row without an icon has no icon slot', async () => {
  const colors = themes.getColors('light', 'blue');
  const tree = await render(React.createElement(MenuItem, {
    label: 'Math', accessibilityRole: 'checkbox', accessibilityState: { checked: true }, 'aria-checked': true,
    themeColors: colors, style: { backgroundColor: '#123456' },
  }, React.createElement('Check')));
  const item = tree.root.findByType('Pressable');
  assert.deepEqual(item.props.accessibilityState, { checked: true });
  assert.equal(item.props['aria-checked'], true);
  assert.equal(flatten(item.props.style).backgroundColor, '#123456', 'a caller can tint its own row');
  assert.equal(tree.root.findAllByType('Icon').length, 0);
  assert.equal(tree.root.findAllByType('Check').length, 1, 'children end the row');
  assert.deepEqual(labels(tree), ['Math']);
});
