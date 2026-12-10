const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;

function loadMenu(platform) {
  const filename = path.resolve(__dirname, '../src/components/ui/ContextMenu.jsx');
  const mod = new Module(filename, module);
  mod.filename = filename;
  const mocks = {
    react: React,
    'react-native': {
      Platform: { OS: platform }, ScrollView: 'ScrollView', View: 'View', StyleSheet: { create: value => value },
    },
    '../../config/uiTokens': require('../src/config/uiTokens.js'),
    './MenuItem': 'MenuItem',
    './Popover': ({ children, ...props }) => React.createElement('Popover', props, children({ height: props.height })),
  };
  mod.require = name => {
    assert.ok(name in mocks, name);
    return mocks[name];
  };
  mod._compile(babel.transformFileSync(filename, {
    configFile: false, babelrc: false,
    plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
  }).code, filename);
  return mod.exports.default;
}

async function renderMenu(t, platform) {
  const ContextMenu = loadMenu(platform);
  const events = [];
  const items = ['open', 'delete'].map(key => ({
    key, label: key, destructive: key === 'delete', onPress: () => events.push(key),
  }));
  const props = {
    visible: true, anchor: { x: 10, y: 20, width: 0, height: 0 }, items,
    onClose: () => events.push('close'),
    themeColors: { textColor: '#fff' }, accessibilityLabel: 'Math',
  };
  let tree;
  await act(async () => { tree = create(React.createElement(ContextMenu, props)); });
  t.after(async () => act(async () => tree.unmount()));
  return {
    tree, events, popover: () => tree.root.findByType('Popover').props,
    items: () => tree.root.findAllByType('MenuItem'),
    // Like the week grid, the owner clears the menu as soon as it closes.
    clear: () => act(async () => tree.update(React.createElement(ContextMenu, {
      ...props, visible: false, anchor: undefined, items: [], accessibilityLabel: undefined,
    }))),
  };
}

test('the menu is sized to its items, uses the narrow popover width and is labelled as a menu', async t => {
  const menu = await renderMenu(t, 'web');
  assert.equal(menu.popover().height, 2 * 44 + 12);
  assert.equal(menu.popover().width, 240);
  assert.equal('animated' in menu.popover(), false, 'it animates like every popover');
  assert.deepEqual(menu.popover().anchor, { x: 10, y: 20, width: 0, height: 0 });
  const list = menu.tree.root.findByProps({ role: 'menu' });
  assert.equal(list.props['aria-label'], 'Math');
  assert.deepEqual(menu.items().map(item => item.props.accessibilityRole), ['menuitem', 'menuitem'], 'arrow keys find the items by role');
  assert.deepEqual(menu.items().map(item => item.props.label), ['open', 'delete']);
  assert.deepEqual(menu.items().map(item => !!item.props.danger), [false, true], 'only the destructive action is danger');
  assert.equal(menu.items()[1].props.themeColors, menu.tree.root.findByType('Popover').props.themeColors);
});

test('on web the chosen action waits until the menu has closed and returned focus', async t => {
  const menu = await renderMenu(t, 'web');
  await act(async () => menu.items()[1].props.onPress());
  assert.deepEqual(menu.events, ['close']);
  await act(async () => menu.popover().onDismiss());
  assert.deepEqual(menu.events, ['close', 'delete']);
  await act(async () => menu.popover().onDismiss());
  assert.deepEqual(menu.events, ['close', 'delete'], 'a dismissal without a choice runs nothing');
});

test('a closing menu keeps its items while it fades out and ignores a second choice', async t => {
  const menu = await renderMenu(t, 'web');
  await act(async () => menu.items()[0].props.onPress());
  await menu.clear();
  assert.equal(menu.popover().visible, false);
  assert.equal(menu.popover().height, 2 * 44 + 12);
  assert.equal(menu.popover().accessibilityLabel, 'Math');
  const items = menu.items();
  assert.equal(items.length, 2);
  await act(async () => items[1].props.onPress());
  await act(async () => menu.popover().onDismiss());
  assert.deepEqual(menu.events, ['close', 'open'], 'only the first choice runs, once the menu has closed');
});

test('an item draws its icon in the row color and an item without one has none', async t => {
  const ContextMenu = loadMenu('web');
  const items = [
    { key: 'open', label: 'open', icon: 'OpenIcon', onPress() {} },
    { key: 'plain', label: 'plain', onPress() {} },
  ];
  let tree;
  await act(async () => {
    tree = create(React.createElement(ContextMenu, {
      visible: true, anchor: { x: 0, y: 0, width: 0, height: 0 }, items, onClose() {}, themeColors: {},
    }));
  });
  t.after(async () => act(async () => tree.unmount()));
  const [withIcon, withoutIcon] = tree.root.findAllByType('MenuItem');
  const rendered = withIcon.props.renderIcon({ color: '#abc', size: 20 });
  assert.equal(rendered.type, 'OpenIcon');
  assert.deepEqual([rendered.props.color, rendered.props.size], ['#abc', 20]);
  assert.equal(withoutIcon.props.renderIcon, undefined);
});

test('on native the chosen action runs right away', async t => {
  const menu = await renderMenu(t, 'android');
  await act(async () => menu.items()[0].props.onPress());
  assert.deepEqual(menu.events, ['close', 'open']);
});
