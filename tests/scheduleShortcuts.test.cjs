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
const context = load('src/context/KeyBindingsContext.jsx', {
  react: React, 'react-native': { Platform: { OS: 'web' } }, '../utils/keyShortcuts': keyShortcuts,
});
const { default: useScheduleShortcuts, SCHEDULE_SHORTCUTS } = load('src/pages/Schedule/useScheduleShortcuts.js', {
  react: React, '../../context/KeyBindingsContext': context,
});

// One document for the provider's listener; every press reports whether the app took it.
function setUpDocument() {
  const listeners = new Set();
  global.document = {
    defaultView: new EventTarget(),
    addEventListener: (type, listener) => type === 'keydown' && listeners.add(listener),
    removeEventListener: (type, listener) => listeners.delete(listener),
  };
  return (code, fields = {}) => {
    const event = {
      code, key: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false,
      defaultPrevented: false, target: { tagName: 'BODY', closest: () => null }, ...fields,
      preventDefault() { event.defaultPrevented = true; },
    };
    listeners.forEach(listener => listener(event));
    return event.defaultPrevented;
  };
}

let activeDocumentMounts = 0;
let originalDocument;

async function mount(t, { overrides, focused = true, withTasks = false } = {}) {
  if (activeDocumentMounts === 0) originalDocument = global.document;
  activeDocumentMounts += 1;
  const releaseDocument = () => {
    activeDocumentMounts -= 1;
    if (activeDocumentMounts === 0) {
      if (originalDocument === undefined) delete global.document;
      else global.document = originalDocument;
    }
  };
  const press = setUpDocument();
  const seen = [];
  const navigation = { isFocused: () => focused };
  const tasksNavigation = { isFocused: () => !focused };
  function Screen() {
    useScheduleShortcuts({ navigation, enabled: true, onShortcut: name => { seen.push(name); return name !== 'edit'; } });
    context.useShortcutHandlers({ newTask: () => seen.push('task') }, withTasks, tasksNavigation);
    context.useShortcutHandlers({ goTasks: () => seen.push('goTasks') });
    return null;
  }
  let tree;
  try {
    await act(async () => {
      tree = create(React.createElement(context.KeyBindingsProvider, { overrides }, React.createElement(Screen)));
    });
  } catch (error) {
    releaseDocument();
    throw error;
  }
  t.after(async () => {
    try {
      await act(async () => tree.unmount());
    } finally {
      releaseDocument();
    }
  });
  return { press, seen, focusSchedule: value => { focused = value; } };
}

test('every schedule action the user can bind reaches the schedule under its own name', () => {
  const scheduleActions = keyBindings.KEY_BINDING_ACTIONS.filter(action => action.scope === 'schedule').map(action => action.id);
  assert.deepEqual(Object.keys(SCHEDULE_SHORTCUTS).sort(), scheduleActions.sort());
});

test('letters follow the physical key, so the Ukrainian layout triggers the same shortcuts', async (t) => {
  const { press, seen } = await mount(t);
  for (const [code, key] of [['KeyT', 'е'], ['KeyD', 'в'], ['KeyW', 'ц'], ['KeyC', 'с'], ['KeyN', 'т']]) press(code, { key });
  assert.deepEqual(seen, ['today', 'day', 'week', 'cycle', 'new']);
  assert.equal(press('KeyX', { key: 'ч' }), false);
});

test('arrows move by period, Escape closes the details panel and Shift+/ shows the shortcuts', async (t) => {
  const { press, seen } = await mount(t);
  press('ArrowLeft');
  press('ArrowRight', { repeat: true });
  press('Escape');
  press('Slash', { key: '?', shiftKey: true });
  assert.equal(press('ArrowUp'), false);
  assert.deepEqual(seen, ['previous', 'next', 'close', 'help']);
});

test('Alt with = and - adjusts row height repeatedly, and Alt+0 resets it once', async t => {
  const { press, seen } = await mount(t);
  for (const code of ['Equal', 'Minus', 'Digit0']) {
    assert.equal(press(code, { ctrlKey: true }), false, 'the browser keeps its own zoom keys');
    assert.equal(press(code, { altKey: true }), true);
    assert.equal(press(code, { altKey: true, repeat: true }), code !== 'Digit0');
  }
  assert.deepEqual(seen, ['weekZoomIn', 'weekZoomIn', 'weekZoomOut', 'weekZoomOut', 'weekZoomReset']);
});

test('Ctrl+Z and its like undo, copy and paste classes, unless a field edits its text with them', async (t) => {
  const { press, seen } = await mount(t);
  press('KeyZ', { ctrlKey: true });
  press('KeyZ', { ctrlKey: true, shiftKey: true });
  press('KeyC', { ctrlKey: true });
  press('KeyV', { metaKey: true });
  assert.deepEqual(seen, ['undo', 'redo', 'copy', 'paste']);
  assert.equal(press('KeyZ', { ctrlKey: true, target: { tagName: 'INPUT', closest: () => null } }), false);
  press('KeyZ', { ctrlKey: true, repeat: true });
  press('KeyV', { ctrlKey: true, repeat: true });
  assert.deepEqual(seen.slice(4), ['undo'], 'held down, only undo goes on');
});

test('browser combinations, keys already handled, typing and a hidden tab are left alone', async (t) => {
  const { press, seen } = await mount(t);
  for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey']) assert.equal(press('KeyT', { [modifier]: true }), false, modifier);
  assert.equal(press('KeyT', { defaultPrevented: true }), true);
  assert.equal(press('KeyT', { target: { tagName: 'INPUT', closest: () => null } }), false);
  assert.equal(press('KeyT', { repeat: true }), false, 'holding a key runs it once');
  assert.equal(press('KeyE'), false, 'a shortcut the schedule could not use lets the key go');
  assert.deepEqual(seen, ['edit']);
  const hidden = await mount(t, { focused: false });
  assert.equal(hidden.press('KeyT'), false);
  assert.deepEqual(hidden.seen, []);
});

test('the same shortcut follows focus between mounted tabs, with app shortcuts on either tab', async t => {
  const { press, seen, focusSchedule } = await mount(t, { withTasks: true });
  press('KeyN');
  press('KeyG');
  press('KeyT');
  focusSchedule(false);
  press('KeyN');
  press('KeyG');
  press('KeyT');
  focusSchedule(true);
  press('KeyN');
  assert.deepEqual(seen, ['new', 'goTasks', 'task', 'goTasks', 'new']);
});

test('typing, composition, handled events and losing window focus interrupt a pending sequence', async t => {
  const { press, seen } = await mount(t);
  for (const fields of [
    { target: { tagName: 'INPUT' } }, { target: { closest: () => ({}) } },
    { isComposing: true }, { keyCode: 229 }, { defaultPrevented: true },
  ]) {
    press('KeyG');
    press('KeyT', fields);
    press('KeyT');
    assert.deepEqual(seen.splice(0), ['today']);
  }
  press('KeyG');
  document.defaultView.dispatchEvent(new Event('blur'));
  press('KeyT');
  assert.deepEqual(seen, ['today']);
});

test('a sequence can only finish an action available on both key presses', async t => {
  const { press, seen, focusSchedule } = await mount(t, {
    withTasks: true, overrides: { newClass: 'X T', newTask: 'X T' },
  });
  press('KeyX');
  focusSchedule(false);
  assert.equal(press('KeyT'), false, 'the tasks tab did not receive X');
  press('KeyX');
  focusSchedule(true);
  press('KeyT');
  assert.deepEqual(seen, ['today'], 'T still works on its own');
  press('KeyG');
  focusSchedule(false);
  press('KeyT');
  assert.deepEqual(seen, ['today', 'goTasks'], 'an app shortcut can span tabs');
});

test('a modifier on its own does not interrupt the next chord of a sequence', async t => {
  const { press, seen } = await mount(t, { overrides: { viewWeek: 'X Ctrl+K' } });
  press('KeyX');
  press('ControlLeft', { key: 'Control', ctrlKey: true });
  press('KeyK', { ctrlKey: true });
  assert.deepEqual(seen, ['week']);
});

test('a sequence on a hidden tab cannot delay a single key on the visible tab', async t => {
  const { press, seen, focusSchedule } = await mount(t, {
    withTasks: true, overrides: { newClass: 'N C' }, focused: false,
  });
  press('KeyN');
  focusSchedule(true);
  assert.equal(press('KeyN'), true);
  press('KeyC');
  assert.deepEqual(seen, ['task', 'new']);
});

test('the keys come from the saved bindings, and an action without keys never runs', async (t) => {
  const { press, seen } = await mount(t, { overrides: { today: 'Ctrl+Alt+T', newClass: null, viewWeek: 'X W' } });
  assert.equal(press('KeyT'), false);
  assert.equal(press('KeyN'), false);
  press('KeyT', { ctrlKey: true, altKey: true });
  assert.equal(press('KeyW'), false);
  assert.equal(press('KeyX'), true, 'the first step of a sequence waits');
  press('KeyW');
  assert.deepEqual(seen, ['today', 'week']);
});
