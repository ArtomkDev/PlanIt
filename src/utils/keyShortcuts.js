import { KEY_BINDING_ACTIONS } from '../config/keyBindings';

const ARIA_KEY_NAMES = { Ctrl: 'Control', Esc: 'Escape', '←': 'ArrowLeft', '→': 'ArrowRight', '↑': 'ArrowUp', '↓': 'ArrowDown' };

// A shortcut as it is shown: "Ctrl+Enter" is a chord and "G S" a sequence. Each step is a list of keys.
export const splitShortcut = (shortcut) => (
  String(shortcut || '').split(' ').filter(Boolean).map(step => step.split(/\+(?!$)/))
);

// aria-keyshortcuts takes key names and has no sequences, so a sequence is announced as written.
export const toAriaKeyShortcuts = (shortcut) => {
  if (!shortcut) return undefined;
  const steps = splitShortcut(shortcut);
  if (steps.length > 1) return shortcut;
  return steps[0].map(key => ARIA_KEY_NAMES[key] || key).join('+');
};

const CODE_KEY_NAMES = {
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc', Enter: 'Enter', NumpadEnter: 'Enter',
  Space: 'Space', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert', Home: 'Home', End: 'End',
  PageUp: 'PageUp', PageDown: 'PageDown', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
  Backslash: '\\', IntlBackslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backquote: '`',
};

const KEY_NAMES = new Set(Object.values(CODE_KEY_NAMES));

// Keys are named by their physical place, so a shortcut works the same with the Ukrainian layout. A press without
// one, as some virtual keyboards send, falls back to the character when it is a Latin letter, digit or known key.
const getKeyName = (code = '', key = '') => {
  const letterOrDigit = /^(?:Key([A-Z])|Digit(\d)|Numpad(\d))$/.exec(code);
  if (letterOrDigit) return letterOrDigit[1] || letterOrDigit[2] || `Num${letterOrDigit[3]}`;
  if (/^F([1-9]|1\d|2[0-4])$/.test(code)) return code;
  if (code) return CODE_KEY_NAMES[code] || null;
  if (/^[a-z0-9]$/i.test(key)) return key.toUpperCase();
  const named = CODE_KEY_NAMES[key] || key;
  return KEY_NAMES.has(named) ? named : null;
};

// The chord a key press makes, written as a shortcut is shown: "Ctrl+Alt+Shift+K". Command on a Mac counts as Ctrl.
// A modifier pressed alone, or a key without a known place, makes none.
export const getEventChord = (event) => {
  const key = getKeyName(event?.code, event?.key);
  if (!key) return null;
  return [
    (event.ctrlKey || event.metaKey) && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', key,
  ].filter(Boolean).join('+');
};

const hasCommandModifier = (chord) => /^(Ctrl|Alt)\+/.test(chord);

// Undo, copy and the like belong to the text while a field has the focus.
const TEXT_CHORDS = /^Ctrl\+(Shift\+)?[ACVXYZ]$/;

const isTextEntry = (element) => (
  !!element && (element.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName))
);
const OWN_KEYS = '[role="dialog"], [role="alertdialog"], [role="menu"], [aria-modal="true"]';

// Dialogs and menus keep every key. A field keeps plain and Shift keys, so typing never runs a shortcut, and the keys
// that edit its text, while other Ctrl and Alt combinations still reach the app.
export const keepsOwnKeys = (element, chord = '') => (
  !!element?.closest?.(OWN_KEYS) || (isTextEntry(element) && (!hasCommandModifier(chord) || TEXT_CHORDS.test(chord)))
);

const isShortcut = (value) => typeof value === 'string' && [1, 2].includes(splitShortcut(value).length);

// Saved choices hold only what differs from the defaults: keys, or null for an action without any.
export const resolveKeyBindings = (overrides) => Object.fromEntries(KEY_BINDING_ACTIONS.map(({ id, defaultKeys, fixed }) => {
  const custom = fixed ? undefined : overrides?.[id];
  return [id, custom === null ? null : isShortcut(custom) ? custom : defaultKeys];
}));

export const getKeyBindingAction = (id) => KEY_BINDING_ACTIONS.find(action => action.id === id) || null;

// Keys the browser or the page itself needs: they move focus, press buttons, edit text or control the tab.
const RESERVED_CHORDS = new Set([
  'Tab', 'Shift+Tab', 'Enter', 'Shift+Enter', 'Space', 'Shift+Space', 'Esc',
  'Ctrl+A', 'Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+Z', 'Ctrl+Y', 'Ctrl+Shift+Z', 'Ctrl+F', 'Ctrl+P', 'Ctrl+S',
  'Ctrl+L', 'Ctrl+R', 'Ctrl+T', 'Ctrl+N', 'Ctrl+W', 'Ctrl+Q', 'Ctrl+Shift+T', 'Ctrl+Shift+N', 'Ctrl+Shift+W',
  'Ctrl+Shift+I', 'Ctrl+Shift+J', 'Ctrl+Tab', 'Ctrl+Shift+Tab', 'Ctrl+Shift+R', 'Alt+F4', 'F5', 'Ctrl+F5', 'F11', 'F12',
]);

export const isReservedShortcut = (keys) => String(keys || '').split(' ').some(chord => RESERVED_CHORDS.has(chord));

const scopesMeet = (left, right) => left === right || left === 'app' || right === 'app';
const startsSequence = (sequence, chord) => sequence.startsWith(`${chord} `);

// The action whose keys would clash with `keys` for `actionId`: the same keys where both work, or one being the first
// step of the other, which would leave the shorter one unreachable.
export const findKeyBindingConflict = (bindings, actionId, keys) => {
  const scope = getKeyBindingAction(actionId)?.scope;
  return KEY_BINDING_ACTIONS.find(({ id, scope: otherScope }) => {
    const other = bindings[id];
    if (id === actionId || !other || !scopesMeet(scope, otherScope)) return false;
    return other === keys || startsSequence(other, keys) || startsSequence(keys, other);
  })?.id || null;
};

export const SEQUENCE_TIMEOUT = 1500;

// One key press against the bindings that can run now (`entries` of { id, keys }). A press that starts a sequence
// waits for the next step; a step that continues nothing starts over, so "G" then "X" still runs what "X" does.
export const matchShortcut = (entries, chord, pending = null) => {
  if (pending) {
    const sequence = `${pending} ${chord}`;
    const hit = entries.find(entry => entry.keys === sequence);
    if (hit) return { action: hit.id, pending: null };
  }
  if (entries.some(entry => startsSequence(entry.keys, chord))) return { action: null, pending: chord };
  return { action: entries.find(entry => entry.keys === chord)?.id || null, pending: null };
};
