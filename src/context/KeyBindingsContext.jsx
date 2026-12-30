import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import {
  getEventChord, getKeyBindingAction, keepsOwnKeys, matchShortcut, resolveKeyBindings, SEQUENCE_TIMEOUT,
} from '../utils/keyShortcuts';

const DEFAULT_VALUE = { bindings: resolveKeyBindings(), register: () => () => {} };
const KeyBindingsContext = createContext(DEFAULT_VALUE);

// One listener runs every web shortcut, so a sequence such as "G T" is read across tabs and never also runs "T".
// Screens add the actions they can run with `useShortcutHandlers`; the most recent one goes first.
export function KeyBindingsProvider({ overrides, children }) {
  const bindings = useMemo(() => resolveKeyBindings(overrides), [overrides]);
  const [registrations] = useState(() => new Set());

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return undefined;
    const shortcuts = Object.fromEntries(Object.entries(bindings).map(([id, keys]) => [id, { id, keys }]));
    let pending = null;
    const cancelSequence = () => { pending = null; };
    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return cancelSequence();
      const chord = getEventChord(event);
      if (!chord) return;
      if (keepsOwnKeys(event.target, chord)) return cancelSequence();
      // Hidden tabs stay mounted. Exclude their keys before matching, including sequence prefixes.
      const active = [];
      const entries = [];
      for (const { navigation, handlers } of [...registrations].reverse()) {
        if (navigation?.isFocused?.() === false) continue;
        active.push(handlers.current);
        for (const id of Object.keys(handlers.current)) {
          const shortcut = shortcuts[id];
          if (shortcut?.keys) entries.push(shortcut);
        }
      }
      const previous = pending && Date.now() - pending.at < SEQUENCE_TIMEOUT ? pending : null;
      let result = matchShortcut(entries, chord, previous?.chord);
      // Two tabs can bind the same sequence to different actions.
      if (previous && result.action && !previous.entries.includes(shortcuts[result.action])) {
        result = matchShortcut(entries, chord);
      }
      if (result.pending && !event.repeat) {
        pending = { chord, entries, at: Date.now() };
        event.preventDefault();
        return;
      }
      cancelSequence();
      if (!result.action || (event.repeat && !getKeyBindingAction(result.action)?.repeats)) return;
      const handled = active.some(handlers => handlers[result.action] && handlers[result.action]() !== false);
      if (handled) event.preventDefault();
    };
    const page = document;
    page.addEventListener('keydown', onKeyDown);
    page.defaultView?.addEventListener('blur', cancelSequence);
    return () => {
      page.removeEventListener('keydown', onKeyDown);
      page.defaultView?.removeEventListener('blur', cancelSequence);
    };
  }, [bindings, registrations]);

  // Stays the same while the keys change, so a screen keeps its place in the order.
  const [register] = useState(() => (registration) => {
    registrations.add(registration);
    return () => registrations.delete(registration);
  });
  const value = useMemo(() => ({ bindings, register }), [bindings, register]);

  return <KeyBindingsContext.Provider value={value}>{children}</KeyBindingsContext.Provider>;
}

// Current keys by action id; null for an action left without keys.
export const useKeyBindings = () => useContext(KeyBindingsContext).bindings;

// `handlers` maps action ids to callbacks; one that returns false did not handle the key, which then goes on.
export function useShortcutHandlers(handlers, enabled = true, navigation) {
  const { register } = useContext(KeyBindingsContext);
  const handlersRef = useRef(handlers);
  useLayoutEffect(() => {
    handlersRef.current = handlers;
  });
  useEffect(() => {
    if (!enabled || Platform.OS !== 'web') return undefined;
    return register({ handlers: handlersRef, navigation });
  }, [enabled, navigation, register]);
}
