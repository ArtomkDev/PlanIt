const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;
const sourceRoot = path.resolve(__dirname, '../src');
function load(relative, mocks) {
  const filename = path.join(sourceRoot, relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => Object.hasOwn(mocks, name) ? mocks[name] : original(name);
  mod._compile(babel.transformFileSync(filename).code, filename);
  return mod.exports;
}

const flat = style => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));

// The window stays 844 tall while the keyboard is open, as it does in the edge-to-edge app.
async function mountView(t, { os, bottom = 844, enabled }) {
  const listeners = {};
  const view = { bottom };
  let metrics = null;
  const animated = [];
  const native = {
    View: 'View',
    Platform: { OS: os },
    Dimensions: { get: () => ({ width: 390, height: 844 }) },
    Keyboard: {
      isVisible: () => !!metrics,
      metrics: () => metrics,
      scheduleLayoutAnimation: event => animated.push(event.duration),
      addListener: (name, listener) => {
        listeners[name] = listener;
        return { remove() { delete listeners[name]; } };
      },
    },
  };
  const KeyboardAvoidingView = load('components/ui/KeyboardAvoidingView.jsx', {
    'react-native': native, '../../hooks/useKeyboardInset': load('hooks/useKeyboardInset.js', { 'react-native': native }),
  }).default;
  let tree;
  await act(async () => {
    tree = create(React.createElement(KeyboardAvoidingView, { style: { flex: 1 }, enabled }, 'Form'), {
      createNodeMock: () => ({ getBoundingClientRect: () => ({ bottom: view.bottom }) }),
    });
  });
  t.after(async () => {
    await act(async () => tree.unmount());
    assert.deepEqual(Object.keys(listeners), []);
  });
  const props = () => tree.root.findByType('View').props;
  return {
    listeners, animated,
    padding: () => flat(props().style).paddingBottom ?? 0,
    show: coordinates => act(async () => {
      metrics = coordinates;
      listeners[os === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow']({ duration: 250, endCoordinates: coordinates });
    }),
    hide: () => act(async () => {
      metrics = null;
      listeners[os === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide']({ duration: 250 });
    }),
    move: next => act(async () => { view.bottom = next; props().onLayout(); }),
  };
}

test('an Android form clears a keyboard drawn over the edge-to-edge window', async t => {
  const form = await mountView(t, { os: 'android' });
  assert.equal(form.padding(), 0);
  // The reported height leaves out the 32 px navigation bar under the keyboard.
  await form.show({ screenY: 508, height: 304 });
  assert.equal(form.padding(), 336);
  await form.show({ screenY: 450, height: 362 });
  assert.equal(form.padding(), 394, 'a taller keyboard, such as emoji, moves the form further');
  await form.hide();
  assert.equal(form.padding(), 0);
});

test('an Android view that ends above the window bottom gives up only the covered part', async t => {
  const panel = await mountView(t, { os: 'android', bottom: 700 });
  await panel.show({ screenY: 508, height: 304 });
  assert.equal(panel.padding(), 192);
  await panel.move(500);
  assert.equal(panel.padding(), 0, 'a view already above the keyboard needs no room');
});

test('an iPhone form moves together with the keyboard', async t => {
  const form = await mountView(t, { os: 'ios' });
  await form.show({ screenY: 508, height: 336 });
  assert.equal(form.padding(), 336);
  await form.show({ screenY: 0, height: 300 });
  assert.equal(form.padding(), 300, 'Prefer Cross-Fade Transitions reports no position');
  await form.hide();
  assert.equal(form.padding(), 0);
  assert.deepEqual(form.animated, [250, 250, 250]);
});

test('a view inside something that already rises ignores the keyboard, and so does the web', async t => {
  assert.deepEqual((await mountView(t, { os: 'android', enabled: false })).listeners, {});
  assert.deepEqual((await mountView(t, { os: 'web' })).listeners, {});
});

test('a focused field below a shortened scroll view is scrolled back into view', () => {
  let focused = null;
  const { revealFocusedField } = load('components/ui/AppTextInput.jsx', {
    'react-native': { Platform: { OS: 'ios' }, TextInput: { State: { currentlyFocusedInput: () => focused } } },
    '../../context/BottomSheetSurfaceContext': {}, '../../hooks/useAppTheme': {},
  });
  const content = {};
  const scrolls = [];
  const scroll = { getInnerViewRef: () => content, scrollTo: options => scrolls.push(options) };
  const field = (top, height, inside = true) => ({
    measureLayout(relative, onSuccess, onFail) {
      assert.equal(relative, content);
      if (inside) onSuccess(16, top, 300, height);
      else onFail();
    },
  });
  revealFocusedField(scroll, 0, 300);
  focused = field(500, 44);
  revealFocusedField(scroll, 100, 300);
  assert.deepEqual(scrolls, [{ y: 260, animated: false }]);
  revealFocusedField(scroll, 300, 300);
  focused = field(500, 44, false);
  revealFocusedField(scroll, 0, 300);
  revealFocusedField(null, 0, 300);
  assert.equal(scrolls.length, 1, 'a visible field and a field of another view stay where they are');
});

test('screens use the shared keyboard view, which also works on Android', () => {
  const violations = fs.readdirSync(sourceRoot, { recursive: true })
    .filter(name => /\.jsx?$/.test(name))
    .filter(name => /import\s*\{[^}]*\bKeyboardAvoidingView\b[^}]*\}\s*from\s*['"]react-native['"]/.test(fs.readFileSync(path.join(sourceRoot, name), 'utf8')));
  assert.deepEqual(violations, []);
});
