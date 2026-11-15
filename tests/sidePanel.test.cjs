const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;

// Timings wait for the test to finish them, like a frame-driven animation would.
function loadPanel({ reduceMotion = false, platform = 'android' } = {}) {
  const timings = [];
  const initialValues = [];
  const sharedValues = [];
  const mocks = {
    react: React,
    'react-native': {
      Platform: { OS: platform, select: values => values[platform] ?? values.default },
      StyleSheet: { create: value => value, hairlineWidth: 1 }, Text: 'Text', View: 'View',
    },
    'react-native-reanimated': {
      __esModule: true,
      default: { View: 'AnimatedView' },
      Easing: { bezier: (...points) => points },
      useSharedValue: initial => {
        const ref = React.useRef(null);
        if (!ref.current) {
          initialValues.push(initial);
          ref.current = { value: initial };
          sharedValues.push(ref.current);
        }
        return ref.current;
      },
      useAnimatedStyle: read => ({ read }),
      withTiming: (toValue, config, callback) => {
        timings.push({ toValue, config, callback });
        return toValue;
      },
      runOnJS: fn => fn,
    },
    './CloseButton': 'CloseButton',
    '../../hooks/useReducedMotionPreference': { __esModule: true, default: () => reduceMotion },
    '../../config/layoutMetrics': require('../src/config/layoutMetrics.js'),
    '../../config/motion': require('../src/config/motion.js'),
    '../../config/uiTokens': require('../src/config/uiTokens.js'),
  };
  const filename = path.resolve(__dirname, '../src/components/ui/SidePanel.jsx');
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
  return { ...mod.exports, timings, initialValues, sharedValues };
}

const themeColors = { backgroundColor: '#121214', backgroundColor2: '#1E1E22', borderColor: '#2D2D33', textColor: '#FFFFFF' };
const flatten = style => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));

async function mount(t, props, options) {
  const panel = loadPanel(options);
  const element = next => React.createElement(panel.default, { themeColors, title: 'Math', ...next },
    React.createElement('Body'));
  let tree;
  await act(async () => { tree = create(element(props)); });
  t.after(async () => act(async () => tree.unmount()));
  return {
    ...panel,
    root: () => tree.root,
    update: next => act(async () => tree.update(element({ ...props, ...next }))),
    frame: () => tree.root.findAllByType('AnimatedView')[0],
    finish: index => act(async () => panel.timings[index].callback?.(true)),
  };
}

test('the body has the page colour under the panel bars, so cards inside keep a shade of their own', async t => {
  const panel = await mount(t, { visible: true, windowClass: 'large', footer: React.createElement('Footer') });
  assert.equal(flatten(panel.frame().props.style).backgroundColor, '#1E1E22', 'the header and footer bars');
  const body = panel.root().findByType('Body').parent;
  assert.equal(flatten(body.props.style).backgroundColor, '#121214');
});

test('panels take the width of their kind and window class', () => {
  const { getSidePanelWidth } = loadPanel();
  assert.deepEqual(
    [getSidePanelWidth('view', 'large'), getSidePanelWidth('view', 'xlarge'), getSidePanelWidth('editor', 'large'), getSidePanelWidth('editor', 'xlarge')],
    [360, 400, 440, 480],
  );
});

// What the frame and its content animate at a given progress of the panel's single shared value.
const animatedAt = (panel, progress) => {
  panel.sharedValues[0].value = progress;
  const [frame, content] = panel.frame().findAll(node => node.type === 'AnimatedView');
  return [flatten(frame.props.style).read(), flatten(content.props.style).read()];
};

test('a docked panel pushes the canvas: one value widens its column and brings its full-width content in with it', async t => {
  const docked = await mount(t, { visible: true, appear: true, windowClass: 'xlarge' });
  const frame = flatten(docked.frame().props.style);
  assert.deepEqual([frame.borderLeftWidth, frame.backgroundColor, frame.position], [1, '#1E1E22', undefined],
    'in the row, so the canvas beside it gives up the width');
  const content = docked.frame().findAll(node => node.type === 'AnimatedView')[1];
  assert.equal(flatten(content.props.style).width, 400, 'the content is laid out once, at full width, from the start');
  assert.equal(docked.initialValues[0], 0, 'it starts closed');
  assert.deepEqual(animatedAt(docked, 0), [{ width: 0, opacity: 0 }, { opacity: 1 }]);
  const rounded = styles => styles.map(style => Object.fromEntries(Object.entries(style).map(([key, value]) => [key, Math.round(value * 1000) / 1000])));
  assert.deepEqual(rounded(animatedAt(docked, 1 / 6)), [{ width: 66.667, opacity: 0.5 }, { opacity: 1 }],
    'the column and the panel move from the same value; the panel is opaque after the first third');
  assert.deepEqual(animatedAt(docked, 0.5), [{ width: 200, opacity: 1 }, { opacity: 1 }]);
  assert.deepEqual(animatedAt(docked, 1), [{ width: 400, opacity: 1 }, { opacity: 1 }]);

  const part = await mount(t, { visible: true, windowClass: 'xlarge' });
  assert.equal(part.initialValues[0], 1, 'a panel that is part of the view is simply there');

  const floating = await mount(t, { visible: true, mode: 'floating', windowClass: 'large' }, { platform: 'web' });
  const style = flatten(floating.frame().props.style);
  assert.deepEqual([style.position, style.top, style.right, style.bottom, style.width], ['absolute', 12, 12, 12, 360]);
  assert.deepEqual([style.borderRadius, style.boxShadow], [18, '0 12px 32px rgba(0,0,0,.24)']);
  assert.deepEqual(animatedAt(floating, 0.5), [{ opacity: 0.5, transform: [{ translateX: 12 }] }, { opacity: 1 }],
    'a floating panel fades and shifts over a canvas that keeps its size');
});

test('a panel opened by its owner pushes in, leaves with its content and reports the end of its exit once', async t => {
  let exits = 0;
  const panel = await mount(t, { visible: true, appear: true, onExited: () => { exits += 1; } });
  assert.equal(panel.root().findAllByType('Body').length, 1, 'its content is there before the motion starts');
  assert.deepEqual([panel.timings[0].toValue, panel.timings[0].config.duration, panel.timings[0].config.easing],
    [1, 240, [0.2, 0, 0, 1]]);

  await panel.update({ visible: false });
  const exit = panel.timings.at(-1);
  assert.deepEqual([exit.toValue, exit.config.duration, exit.config.easing], [0, 180, [0.2, 0, 0, 1]],
    'closing mirrors the push a little faster');
  assert.equal(panel.frame().props.pointerEvents, 'none');
  assert.equal(panel.frame().findAllByType('Body').length, 1, 'the closing panel keeps its content');
  await panel.finish(panel.timings.length - 1);
  assert.equal(exits, 1);
  assert.equal(panel.frame(), undefined);
});

test('a panel that mounts closed reports no exit, and reduced motion opens and closes at once', async t => {
  let exits = 0;
  const closed = await mount(t, { visible: false, onExited: () => { exits += 1; } });
  await closed.finish(0);
  assert.equal(exits, 0);
  assert.equal(closed.frame(), undefined);

  const reduced = await mount(t, { visible: true, appear: true }, { reduceMotion: true });
  assert.equal(reduced.timings[0].config.duration, 0);
  await reduced.update({ visible: false });
  assert.equal(reduced.timings.at(-1).config.duration, 0, 'reduced motion opens and closes the column at once');

  const floating = await mount(t, { visible: true, appear: true, mode: 'floating' });
  assert.deepEqual([floating.timings[0].config.duration, floating.timings[0].config.easing], [240, [0, 0, 0, 1]]);
  await floating.update({ visible: false });
  assert.deepEqual([floating.timings.at(-1).config.duration, floating.timings.at(-1).config.easing], [160, [0.3, 0, 1, 1]]);
});

test('a long title takes up to three lines, as in the lesson sheet, and the header grows with its controls at the top', async t => {
  const { BAR_HEIGHT } = require('../src/config/layoutMetrics.js');
  const { CONTROL_HEIGHT } = require('../src/config/uiTokens.js');
  const panel = await mount(t, { visible: true, onClose() {}, title: 'Основи національного спротиву та цивільного захисту' });
  const title = panel.root().findAll(node => node.type === 'Text' && node.props.accessibilityRole === 'header')[0];
  assert.equal(title.props.numberOfLines, 3);
  const header = flatten(title.parent.parent.props.style);
  assert.deepEqual([header.minHeight, header.height, header.alignItems], [BAR_HEIGHT, undefined, 'flex-start']);
  assert.equal(header.paddingVertical, (BAR_HEIGHT - CONTROL_HEIGHT.md) / 2, 'a one-line title still centers in 60 px');
  assert.deepEqual([flatten(title.parent.props.style).minHeight, flatten(title.parent.props.style).justifyContent],
    [CONTROL_HEIGHT.md, 'center']);
});

test('a panel that takes another one\'s place keeps its frame and fades its content in', async t => {
  const onKeyDown = () => {};
  const panel = await mount(t, { visible: true, appear: 'content', onKeyDown });
  assert.deepEqual(panel.initialValues.slice(0, 2), [1, 0], 'the frame is open, the content starts hidden');
  const fade = panel.timings.find(timing => timing.config.duration === 120);
  assert.equal(fade?.toValue, 1);
  assert.equal(panel.frame().props.onKeyDown, onKeyDown, 'shortcuts reach the focused panel itself');
});

test('other content in an open panel fades in place for 120 ms', async t => {
  const panel = await mount(t, { visible: true, contentKey: 'monday:1' });
  const before = panel.timings.length;
  await panel.update({ contentKey: 'monday:2' });
  const fade = panel.timings.slice(before).find(timing => timing.config.duration === 120);
  assert.ok(fade, 'the content fades in');
  assert.equal(fade.toValue, 1);
});

test('footer buttons sit as far below the line above as above the panel edge', async t => {
  const { BAR_HEIGHT } = require('../src/config/layoutMetrics.js');
  const { CONTROL_HEIGHT } = require('../src/config/uiTokens.js');
  const ui = await mount(t, { visible: true, windowClass: 'large', footer: React.createElement('Buttons'), bottomInset: 20 });
  const footer = flatten(ui.root().findAllByType('View').find(node => flatten(node.props.style).borderTopWidth).props.style);
  assert.equal(footer.height, BAR_HEIGHT + 20);
  assert.equal(footer.paddingBottom, 20);
  // AppButton aligns itself to the start, so the footer positions its controls with padding rather than centering them.
  assert.equal(footer.alignItems, 'flex-start');
  const above = footer.borderTopWidth + footer.paddingTop;
  const below = footer.height - footer.paddingBottom - above - CONTROL_HEIGHT.md;
  assert.equal(above, below, 'a 44 px control has equal space above and below');
  assert.equal(above, (BAR_HEIGHT - CONTROL_HEIGHT.md) / 2);
});
