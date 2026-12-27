const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;

function load(relative, mocks) {
  const filename = path.resolve(__dirname, '..', relative);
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
  return mod.exports;
}

const keyBindings = load('src/config/keyBindings.js', {});
const keyShortcuts = load('src/utils/keyShortcuts.js', { '../config/keyBindings': keyBindings });
const {
  findKeyBindingConflicts, getEventChord, isReservedShortcut, keepsOwnKeys, matchShortcut, resolveKeyBindings, splitShortcut,
  toAriaKeyShortcuts,
} = keyShortcuts;
const { getTipPosition } = load('src/components/ui/HoverTip.web.jsx', {
  react: React,
  'react-dom': { createPortal: node => node },
  'react-native': { StyleSheet: { create: styles => styles }, Text: 'Text', View: 'View' },
  '../../config/motion': { cssTransition: () => '' },
  '../../config/uiTokens': { RADIUS: { small: 8 }, SPACE: { sm: 8 } },
  '../../utils/gradientColors': { colorWithAlpha: color => color },
  '../../utils/keyShortcuts': { splitShortcut },
});

test('shortcuts split into chords and sequences, and the plus key stays a key', () => {
  assert.deepEqual(splitShortcut('Ctrl+Enter'), [['Ctrl', 'Enter']]);
  assert.deepEqual(splitShortcut('G S'), [['G'], ['S']]);
  assert.deepEqual(splitShortcut('Ctrl+\\'), [['Ctrl', '\\']]);
  assert.deepEqual(splitShortcut('Ctrl++'), [['Ctrl', '+']]);
  assert.deepEqual(splitShortcut(undefined), []);
});

test('aria-keyshortcuts gets key names, while a sequence is announced as written', () => {
  assert.equal(toAriaKeyShortcuts('Ctrl+Enter'), 'Control+Enter');
  assert.equal(toAriaKeyShortcuts('←'), 'ArrowLeft');
  assert.equal(toAriaKeyShortcuts('Esc'), 'Escape');
  assert.equal(toAriaKeyShortcuts('G T'), 'G T');
  assert.equal(toAriaKeyShortcuts(undefined), undefined);
});

test('a tooltip centers under its control, stays inside the window and flips above near the bottom', () => {
  const windowSize = { width: 1000, height: 800 };
  const size = { width: 100, height: 30 };
  assert.deepEqual(getTipPosition({ left: 450, top: 10, width: 100, height: 40, bottom: 50 }, size, windowSize), { left: 450, top: 56 });
  assert.equal(getTipPosition({ left: 970, top: 10, width: 30, height: 40, bottom: 50 }, size, windowSize).left, 892);
  assert.equal(getTipPosition({ left: 0, top: 10, width: 30, height: 40, bottom: 50 }, size, windowSize).left, 8);
  assert.equal(getTipPosition({ left: 450, top: 750, width: 100, height: 40, bottom: 790 }, size, windowSize).top, 714);
});

const press = (code, fields = {}) => ({ code, key: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...fields });
const entriesOf = bindings => Object.entries(bindings).filter(([, keys]) => keys).map(([id, keys]) => ({ id, keys }));

test('a key press is named by its physical key and its modifiers, in one order, and Command counts as Ctrl', () => {
  assert.equal(getEventChord(press('KeyT', { key: 'е' })), 'T');
  assert.equal(getEventChord(press('KeyK', { ctrlKey: true, shiftKey: true, altKey: true })), 'Ctrl+Alt+Shift+K');
  assert.equal(getEventChord(press('Comma', { metaKey: true })), 'Ctrl+,');
  assert.equal(getEventChord(press('Backslash', { ctrlKey: true })), 'Ctrl+\\');
  assert.equal(getEventChord(press('Slash', { key: '?', shiftKey: true })), 'Shift+/');
  assert.equal(getEventChord(press('ArrowLeft')), '←');
  assert.equal(getEventChord(press('Escape')), 'Esc');
  assert.equal(getEventChord(press('Digit1')), '1');
  assert.equal(getEventChord(press('F2')), 'F2');
  assert.equal(getEventChord(press('ShiftLeft', { key: 'Shift', shiftKey: true })), null, 'a modifier alone');
  assert.equal(getEventChord(press('', { key: ',', ctrlKey: true })), 'Ctrl+,', 'a press without a physical key');
  assert.equal(getEventChord(press('', { key: 't' })), 'T');
  assert.equal(getEventChord(press('', { key: 'е' })), null);
  assert.equal(getEventChord(press('')), null);
});

test('saved bindings keep only changes: custom keys win, null leaves an action without keys, fixed keys stay', () => {
  const defaults = resolveKeyBindings();
  assert.equal(defaults.goTasks, 'G T');
  assert.equal(defaults.toggleSidebar, 'Ctrl+\\');
  const custom = resolveKeyBindings({ today: 'Ctrl+Alt+T', newClass: null, closePanel: 'X', viewDay: 'A B C', viewWeek: 42 });
  assert.equal(custom.today, 'Ctrl+Alt+T');
  assert.equal(custom.newClass, null);
  assert.equal(custom.closePanel, 'Esc');
  assert.equal(custom.viewDay, 'D', 'more than two steps is not a shortcut');
  assert.equal(custom.viewWeek, 'W');
});

test('a sequence waits for its next step, and a step that continues nothing runs on its own', () => {
  const entries = entriesOf(resolveKeyBindings());
  assert.deepEqual(matchShortcut(entries, 'G'), { action: null, pending: 'G' });
  assert.deepEqual(matchShortcut(entries, 'T', 'G'), { action: 'goTasks', pending: null }, 'not today');
  assert.deepEqual(matchShortcut(entries, 'W', 'G'), { action: 'viewWeek', pending: null });
  assert.deepEqual(matchShortcut(entries, 'T'), { action: 'today', pending: null });
  assert.deepEqual(matchShortcut(entries, 'Ctrl+T'), { action: null, pending: null });
  assert.deepEqual(matchShortcut(entries, 'Shift+T'), { action: null, pending: null });
  const rebound = entriesOf(resolveKeyBindings({ today: 'Ctrl+Shift+Y', goTasks: 'Q' }));
  assert.equal(matchShortcut(rebound, 'T').action, null);
  assert.equal(matchShortcut(rebound, 'Ctrl+Shift+Y').action, 'today');
  assert.equal(matchShortcut(rebound, 'Q').action, 'goTasks');
});

test('keys clash where both actions work, and a first step clashes with the sequence it starts', () => {
  const bindings = resolveKeyBindings();
  const conflicts = (id, keys) => findKeyBindingConflicts(bindings, id, keys).map(action => action.id);
  assert.deepEqual(conflicts('today', 'W'), ['viewWeek']);
  assert.deepEqual(conflicts('newTask', 'T'), [], 'tasks and schedule are never shown together');
  assert.deepEqual(conflicts('newTask', 'Ctrl+,'), ['openSettings'], 'app actions work on every tab');
  assert.deepEqual(conflicts('today', 'G'), ['goSchedule', 'goTasks']);
  assert.deepEqual(conflicts('openSettings', 'N'), ['newClass', 'newTask']);
  assert.deepEqual(conflicts('goSchedule', 'T X'), ['today']);
  assert.deepEqual(conflicts('today', 'T'), [], 'its own keys');
  assert.deepEqual(conflicts('today', 'Ctrl+Alt+T'), []);
});

test('restoring an app shortcut names all affected actions and only clears them together after confirmation', async t => {
  const bindings = resolveKeyBindings({ goSchedule: 'Y', newClass: 'G S', newTask: 'G S', today: 'A' });
  let confirmed = false;
  const confirm = t.mock.fn(async () => confirmed);
  const saves = [];
  const Screen = load('src/pages/Settings/components/preferences/KeyboardShortcutsSettings.jsx', {
    react: React,
    'react-native': { View: 'View', Text: 'Text', Pressable: 'Pressable', StyleSheet: { create: styles => styles } },
    'phosphor-react-native': { ArrowCounterClockwise: 'Reset', X: 'Clear' },
    '../../../../layouts/SettingsScreenLayout': 'Layout',
    '../../../../components/ui/SettingsKit/SettingsGroup': 'Group',
    '../../../../components/ui/AppButton': 'AppButton',
    '../../../../components/ui/IconButton': 'IconButton',
    '../../../../components/ui/HoverTip': { KeyCaps: 'KeyCaps' },
    '../../../../context/AppDialogContext': { useAppDialog: () => ({ confirm }) },
    '../../../../context/KeyBindingsContext': { useKeyBindings: () => bindings },
    '../../../../context/ScheduleProvider': {
      useScheduleData: () => ({ lang: 'en' }),
      useScheduleActions: () => ({ setGlobalDraft: update => saves.push(update({}).keyBindings) }),
    },
    '../../../../config/keyBindings': keyBindings,
    '../../../../config/themes': { getColors: () => ({}) },
    '../../../../config/uiTokens': { CONTROL_HEIGHT: {}, RADIUS: {}, SPACE: {}, TYPE: {} },
    '../../../../utils/keyShortcuts': keyShortcuts,
    '../../../../utils/i18n': require('../src/utils/i18n.js'),
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  t.after(() => act(async () => tree.unmount()));
  const reset = tree.root.findByProps({ accessibilityLabel: 'Restore default keys for “Go to schedule”' });
  await act(async () => reset.props.onPress());
  const [prompt] = confirm.mock.calls[0].arguments;
  assert.equal(prompt.title, 'Reassign G S?');
  assert.equal(prompt.message, 'These actions will lose their shortcuts\nAdd class\nAdd task');
  assert.deepEqual(saves, []);
  confirmed = true;
  await act(async () => reset.props.onPress());
  assert.deepEqual(saves, [{ today: 'A', newClass: null, newTask: null }]);
  assert.equal(matchShortcut(entriesOf(resolveKeyBindings(saves[0])), 'S', 'G').action, 'goSchedule');
});

test('keys the browser or the page needs cannot be assigned', () => {
  for (const keys of ['Ctrl+W', 'Ctrl+C', 'Tab', 'Enter', 'Space', 'Esc', 'G Ctrl+T']) assert.equal(isReservedShortcut(keys), true, keys);
  for (const keys of ['T', 'Ctrl+K', 'G S', 'Shift+/']) assert.equal(isReservedShortcut(keys), false, keys);
});

test('focus left on the sidebar or a button keeps the shortcuts, while fields keep typing keys and dialogs keep all', () => {
  const element = (tagName, inside = null) => ({ tagName, isContentEditable: false, closest: () => inside });
  assert.equal(keepsOwnKeys(null, 'T'), false);
  assert.equal(keepsOwnKeys(element('BODY'), 'T'), false);
  assert.equal(keepsOwnKeys(element('DIV'), 'T'), false, 'a sidebar tab that was just clicked');
  assert.equal(keepsOwnKeys(element('BUTTON'), 'T'), false);
  assert.equal(keepsOwnKeys(element('INPUT'), 'T'), true);
  assert.equal(keepsOwnKeys(element('TEXTAREA'), 'Shift+/'), true);
  assert.equal(keepsOwnKeys({ ...element('DIV'), isContentEditable: true }), true);
  assert.equal(keepsOwnKeys(element('INPUT'), 'Ctrl+\\'), false, 'Ctrl combinations still reach the app from a field');
  for (const chord of ['Ctrl+Z', 'Ctrl+Shift+Z', 'Ctrl+C', 'Ctrl+V']) {
    assert.equal(keepsOwnKeys(element('TEXTAREA'), chord), true, `${chord} edits the text of a field`);
    assert.equal(keepsOwnKeys(element('BODY'), chord), false);
  }
  assert.equal(keepsOwnKeys(element('BUTTON', {}), 'Ctrl+\\'), true, 'a button inside a dialog or a menu');
});
