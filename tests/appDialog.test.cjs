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
  mod.require = name => Object.hasOwn(mocks, name) ? mocks[name] : original(name);
  if (!compiled.has(filename)) compiled.set(filename, babel.transformFileSync(filename).code);
  mod._compile(compiled.get(filename), filename);
  return mod.exports;
}

const i18n = load('src/utils/i18n.js');
const themes = load('src/config/themes.js').default;

// Animations finish as soon as they start unless the test holds them to finish by hand.
function animatedMock(manual) {
  const running = [];
  class Value {
    constructor(value) { this.value = value; }
    setValue(value) { this.value = value; }
    interpolate(config) { return { from: this, ...config }; }
  }
  const timing = (value, config) => ({
    start(callback) {
      const animation = { config, finish: () => { value.setValue(config.toValue); callback?.({ finished: true }); } };
      if (manual) running.push(animation);
      else animation.finish();
    },
    stop() {},
  });
  return { Animated: { View: 'AnimatedView', Value, timing }, Easing: { bezier: (...points) => points }, running };
}

async function mountDialogs(t, {
  platform = 'android', theme = ['light', 'blue'], reduceMotion = false, lang = 'uk', manualAnimations = false,
} = {}) {
  const { Animated, Easing, running } = animatedMock(manualAnimations);
  const alerts = [], sheets = [];
  const native = {
    Alert: { alert: (title, message, buttons, options) => alerts.push({ title, message, buttons, options }) },
    ActionSheetIOS: { showActionSheetWithOptions: (options, select) => sheets.push({ options, select }) },
    View: 'View', Text: 'Text', Pressable: 'Pressable', ScrollView: 'ScrollView', KeyboardAvoidingView: 'KeyboardAvoidingView', Animated, Easing,
    Modal: ({ children, ...props }) => React.createElement('Modal', props, props.visible ? children : null),
    Platform: { OS: platform, select: values => values[platform] ?? values.default },
    StyleSheet: { create: value => value, hairlineWidth: 1, absoluteFill: { position: 'absolute' } },
    useColorScheme: () => 'light',
  };
  const AppDialog = load(platform === 'ios' ? 'src/components/ui/AppDialog.ios.jsx' : 'src/components/ui/AppDialog.jsx', {
    'react-native': native,
    '../../hooks/usePresence': load('src/hooks/usePresence.js', { 'react-native': native }),
    './DialogCard': load('src/components/ui/DialogCard.jsx', { 'react-native': native }),
  });
  const { AppDialogProvider, useAppDialog, useIsAppDialogVisible } = load('src/context/AppDialogContext.jsx', {
    'react-native': native,
    '../components/ui/AppDialog': AppDialog,
    '../config/themes': { __esModule: true, default: themes },
    '../hooks/useReducedMotionPreference': { __esModule: true, default: () => reduceMotion },
    '../utils/i18n': i18n,
    './ScheduleProvider': { useScheduleData: () => ({ global: { theme }, lang }) },
  });
  const state = {};
  function Probe() {
    state.dialog = useAppDialog();
    state.visible = useIsAppDialogVisible();
    return null;
  }
  const focused = [];
  let tree;
  await act(async () => {
    tree = create(
      React.createElement(AppDialogProvider, null, React.createElement(Probe)),
      { createNodeMock: element => ({ focus: () => focused.push(element.props.accessibilityLabel) }) },
    );
  });
  t.after(async () => act(async () => tree.unmount()));
  const modal = () => tree.root.findByType('Modal');
  const buttons = () => tree.root.findAll(node => node.type === 'Pressable' && node.props.accessibilityRole === 'button');
  return {
    state, focused, modal, buttons, running, alerts, sheets,
    modals: () => tree.root.findAllByType('Modal'),
    labels: () => buttons().map(node => node.props.accessibilityLabel),
    press: label => act(async () => buttons().find(node => node.props.accessibilityLabel === label).props.onPress()),
    dismiss: () => act(async () => modal().props.onRequestClose()),
    backdrop: () => tree.root.findByProps({ testID: 'app-dialog-backdrop' }).findByType('Pressable'),
    tapBackdrop: () => act(async () => tree.root.findByProps({ testID: 'app-dialog-backdrop' }).props.onPress()),
    card: () => tree.root.findByProps({ testID: 'app-dialog' }),
    surface: () => flatten(tree.root.findByProps({ testID: 'app-dialog' }).findByType('AnimatedView').props.style),
    scrim: () => flatten(tree.root.findByProps({ testID: 'app-dialog-backdrop' }).findByType('AnimatedView').props.style),
  };
}

const flatten = style => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));

test('iOS presents each queued dialog once and preserves action roles and results in UIKit', async t => {
  const ui = await mountDialogs(t, { platform: 'ios', theme: ['oled', 'blue'], lang: 'en' });
  const confirm = { title: 'Delete?', message: 'This cannot be undone.', confirmLabel: 'Delete', destructive: true };
  let first, choice, last;
  await act(async () => { first = ui.state.dialog.confirm(confirm); });
  await act(async () => {
    assert.equal(ui.state.dialog.confirm(confirm), first);
    choice = ui.state.dialog.choose({ title: 'Changes', options: [
      { label: 'Save', primary: true, value: 'save' },
      { label: 'Discard', destructive: true, value: 'discard' },
    ] });
    last = ui.state.dialog.alert({ title: 'Done' });
  });
  assert.equal(ui.alerts.length, 1);
  assert.equal(ui.sheets.length, 0);
  assert.equal(ui.modals().length, 0);
  const alert = ui.alerts[0];
  assert.equal(alert.options.userInterfaceStyle, 'dark');
  assert.equal(alert.message, confirm.message);
  assert.deepEqual(alert.buttons.map(b => b.style), ['cancel', 'destructive']);
  await act(async () => alert.buttons[0].onPress());
  assert.equal(await first, false);
  assert.equal(ui.sheets.length, 1);
  const sheet = ui.sheets[0];
  assert.deepEqual(sheet.options.options, ['Cancel', 'Save', 'Discard']);
  assert.equal(sheet.options.cancelButtonIndex, 0);
  assert.deepEqual(sheet.options.destructiveButtonIndex, [2]);
  await act(async () => sheet.select(1));
  assert.equal(await choice, 'save');
  assert.equal(ui.alerts.length, 2);
  await act(async () => ui.alerts[1].buttons[0].onPress());
  assert.equal(await last, undefined);
  assert.equal(ui.state.visible, false);
});

test('confirmations resolve from the chosen button and every dismissal path cancels', async t => {
  const ui = await mountDialogs(t);
  let result;
  await act(async () => {
    result = ui.state.dialog.confirm({ title: 'Вийти?', message: 'Підтвердіть вихід', confirmLabel: 'Вийти', destructive: true });
  });
  assert.equal(ui.state.visible, true);
  assert.equal(ui.modal().props.visible, true);
  assert.equal(ui.card().props.role, 'alertdialog');
  assert.equal(ui.card().props.accessibilityViewIsModal, true);
  assert.deepEqual(ui.labels(), [i18n.t('common.cancel', 'uk'), 'Вийти']);
  const destructive = ui.buttons()[1];
  assert.equal(flatten(destructive.props.style({ pressed: false })).backgroundColor, themes.getColors('light', 'blue').dangerFill);
  await ui.press('Вийти');
  assert.equal(await result, true);
  assert.equal(ui.state.visible, false);
  assert.equal(ui.modal().props.visible, false);

  for (const close of [ui.dismiss, ui.tapBackdrop]) {
    await act(async () => { result = ui.state.dialog.confirm({ title: 'Видалити?', confirmLabel: 'Видалити' }); });
    await close();
    assert.equal(await result, false);
  }
});

test('alerts and multi-option choices resolve once, queue in order, and ignore duplicates', async t => {
  const ui = await mountDialogs(t, { lang: 'en' });
  let first, duplicate, second, choice;
  await act(async () => {
    first = ui.state.dialog.alert({ title: 'Error', message: 'Could not open the link' });
    duplicate = ui.state.dialog.alert({ title: 'Error', message: 'Could not open the link' });
    second = ui.state.dialog.alert({ title: 'Error', message: 'Could not open the file', buttonLabel: 'Close' });
  });
  assert.equal(first, duplicate);
  assert.deepEqual(ui.labels(), [i18n.t('common.ok', 'en')]);
  await ui.press(i18n.t('common.ok', 'en'));
  assert.equal(await first, undefined);
  assert.equal(ui.state.visible, true);
  assert.deepEqual(ui.labels(), ['Close']);
  await ui.dismiss();
  assert.equal(await second, undefined);
  assert.equal(ui.state.visible, false);

  await act(async () => {
    choice = ui.state.dialog.choose({
      title: 'Delete lesson',
      options: [{ value: 'occurrence', label: 'Only this one' }, { value: 'series', label: 'Whole series', destructive: true }],
    });
  });
  assert.deepEqual(ui.labels(), ['Only this one', 'Whole series', i18n.t('common.cancel', 'en')]);
  await ui.press('Whole series');
  assert.equal(await choice, 'series');
  await act(async () => { choice = ui.state.dialog.choose({ title: 'Delete lesson', options: [{ value: 'occurrence', label: 'Only this one' }] }); });
  await ui.dismiss();
  assert.equal(await choice, null);
});

test('the dialog uses the shared surface, scrim and theme, and reduced motion drops the scale and shift', async t => {
  const dark = await mountDialogs(t, { theme: ['dark', 'green'], reduceMotion: true });
  await act(async () => { dark.state.dialog.confirm({ title: 'Save?', confirmLabel: 'Save' }); });
  const colors = themes.getColors('dark', 'green');
  const surface = dark.surface();
  assert.equal(surface.backgroundColor, colors.backgroundColor2);
  assert.equal(surface.borderColor, colors.borderColor);
  assert.deepEqual([surface.borderRadius, surface.borderWidth, surface.maxWidth, surface.elevation], [18, 1, 400, 24]);
  assert.equal(dark.scrim().backgroundColor, colors.scrimColor);
  assert.equal(flatten(dark.buttons()[1].props.style({ pressed: false })).backgroundColor, colors.accentColor);
  assert.equal(dark.modal().props.animationType, 'none', 'the dialog animates itself instead of the modal fade');
  assert.equal(surface.transform, undefined);
  assert.equal(surface.opacity.value, 1);

  const light = await mountDialogs(t);
  await act(async () => { light.state.dialog.alert({ title: 'Done' }); });
  assert.equal(light.surface().backgroundColor, themes.getColors('light', 'blue').backgroundColor2);
  assert.equal(light.modal().props.animationType, 'none');
  const [shift, scale] = light.surface().transform;
  assert.deepEqual([shift.translateY.outputRange, scale.scale.outputRange], [[8, 0], [0.97, 1]]);
});

test('the dialog enters and leaves with its own animation and stays up until it has left', async t => {
  const ui = await mountDialogs(t, { manualAnimations: true });
  let result;
  await act(async () => { result = ui.state.dialog.confirm({ title: 'Delete?', confirmLabel: 'Delete', destructive: true }); });
  const [enter] = ui.running.splice(0);
  assert.deepEqual([enter.config.toValue, enter.config.duration, enter.config.easing], [1, 240, [0, 0, 0, 1]]);
  assert.equal(ui.surface().opacity, ui.scrim().opacity, 'the scrim and the card share one progress');
  await act(async () => enter.finish());

  await ui.press('Delete');
  assert.equal(await result, true);
  assert.equal(ui.state.visible, false);
  assert.equal(ui.modal().props.visible, true, 'the modal stays up while the card leaves');
  assert.deepEqual(ui.labels(), [i18n.t('common.cancel', 'uk'), 'Delete'], 'the closing dialog keeps its content');
  const [exit] = ui.running.splice(0);
  assert.deepEqual([exit.config.toValue, exit.config.duration, exit.config.easing], [0, 160, [0.3, 0, 1, 1]]);
  await act(async () => exit.finish());
  assert.equal(ui.modal().props.visible, false);
});

test('on web the safe action receives initial focus', async t => {
  const frames = [];
  const originalRaf = global.requestAnimationFrame;
  const originalCancelRaf = global.cancelAnimationFrame;
  const restore = () => {
    if (originalRaf === undefined) delete global.requestAnimationFrame;
    else global.requestAnimationFrame = originalRaf;
    if (originalCancelRaf === undefined) delete global.cancelAnimationFrame;
    else global.cancelAnimationFrame = originalCancelRaf;
  };
  global.requestAnimationFrame = callback => frames.push(callback);
  global.cancelAnimationFrame = () => {};
  let ui;
  try {
    ui = await mountDialogs(t, { platform: 'web' });
  } catch (error) {
    restore();
    throw error;
  }
  t.after(restore);
  await act(async () => { ui.state.dialog.confirm({ title: 'Sign out?', confirmLabel: 'Sign out', destructive: true }); });
  frames.forEach(callback => callback());
  assert.deepEqual(ui.focused, [i18n.t('common.cancel', 'uk')]);
});

test('on web the dialog mounts a new modal layer each time it opens', async t => {
  const originalRaf = global.requestAnimationFrame;
  const originalCancelRaf = global.cancelAnimationFrame;
  const restore = () => {
    if (originalRaf === undefined) delete global.requestAnimationFrame;
    else global.requestAnimationFrame = originalRaf;
    if (originalCancelRaf === undefined) delete global.cancelAnimationFrame;
    else global.cancelAnimationFrame = originalCancelRaf;
  };
  global.requestAnimationFrame = () => 0;
  global.cancelAnimationFrame = () => {};
  let ui;
  try {
    ui = await mountDialogs(t, { platform: 'web' });
  } catch (error) {
    restore();
    throw error;
  }
  t.after(restore);
  await act(async () => { ui.state.dialog.confirm({ title: 'Не зберігати?', confirmLabel: 'Не зберігати', destructive: true }); });
  assert.equal(ui.modal().props.visible, true);
  await ui.press('Не зберігати');
  assert.equal(ui.modals().length, 0, 'a closed dialog leaves no layer behind that later sheets would cover');
  await act(async () => { ui.state.dialog.alert({ title: 'Готово' }); });
  assert.equal(ui.modal().props.visible, true);
});

test('on web Escape closes the dialog before a sheet underneath can take the same key', async t => {
  const listeners = [];
  const originalDocument = global.document;
  const originalRaf = global.requestAnimationFrame;
  const originalCancelRaf = global.cancelAnimationFrame;
  const restore = () => {
    global.document = originalDocument;
    if (originalRaf === undefined) delete global.requestAnimationFrame;
    else global.requestAnimationFrame = originalRaf;
    if (originalCancelRaf === undefined) delete global.cancelAnimationFrame;
    else global.cancelAnimationFrame = originalCancelRaf;
  };
  global.document = {
    addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }),
    removeEventListener: (type, fn) => {
      const index = listeners.findIndex(listener => listener.type === type && listener.fn === fn);
      if (index !== -1) listeners.splice(index, 1);
    },
  };
  global.requestAnimationFrame = () => 0;
  global.cancelAnimationFrame = () => {};
  let ui;
  try {
    ui = await mountDialogs(t, { platform: 'web' });
  } catch (error) {
    restore();
    throw error;
  }
  t.after(restore);
  let result;
  await act(async () => { result = ui.state.dialog.confirm({ title: 'Не зберігати?', confirmLabel: 'Не зберігати', destructive: true }); });
  assert.equal(ui.backdrop().props.tabIndex, -1);
  assert.equal(ui.backdrop().props['aria-hidden'], true);
  assert.equal(ui.modal().props.onRequestClose, undefined, 'a key release cannot also close the next queued dialog');
  const [escape] = listeners.filter(listener => listener.type === 'keydown');
  assert.equal(escape.capture, true);
  const event = { key: 'Escape', defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  await act(async () => escape.fn(event));
  assert.equal(event.defaultPrevented, true);
  assert.equal(await result, false);
  assert.equal(listeners.filter(listener => listener.type === 'keydown').length, 0);
});


test('only the shared iOS dialog can present system alerts and action sheets', () => {
  const offenders = [];
  const visit = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (/\.(js|jsx)$/.test(entry.name) && /\bAlert\.alert\(|ActionSheetIOS\.showActionSheetWithOptions\(|window\.(confirm|alert)\(/.test(fs.readFileSync(file, 'utf8'))) {
        offenders.push(path.relative(root, file));
      }
    }
  };
  visit(path.join(root, 'src'));
  assert.deepEqual(offenders, [path.join('src', 'components', 'ui', 'AppDialog.ios.jsx')]);
});
