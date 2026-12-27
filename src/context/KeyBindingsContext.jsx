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
  const bindingsRef = useRef(bindings);
  useLayoutEffect(() => {
    bindingsRef.current = bindings;
  });
  const [registrations] = useState(() => new Set());

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return undefined;
    let pending = null;
    let pendingAt = 0;
    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.isComposing) return;
      const chord = getEventChord(event);
      if (!chord || keepsOwnKeys(event.target, chord)) return;
      // Hidden tabs stay mounted. Exclude their keys before matching, including sequence prefixes.
      const active = [...registrations].reverse()
        .filter(({ navigation }) => navigation?.isFocused?.() !== false)
        .map(({ handlers }) => handlers.current);
      const entries = [];
      active.forEach(handlers => Object.keys(handlers).forEach((id) => {
        const keys = bindingsRef.current[id];
        if (keys && !entries.some(entry => entry.id === id)) entries.push({ id, keys });
      }));
      const result = matchShortcut(entries, chord, Date.now() - pendingAt < SEQUENCE_TIMEOUT ? pending : null);
      pending = event.repeat ? null : result.pending;
      pendingAt = pending ? Date.now() : 0;
      if (pending) {
        event.preventDefault();
        return;
      }
      if (!result.action || (event.repeat && !getKeyBindingAction(result.action)?.repeats)) return;
      const handled = active.some(handlers => handlers[result.action] && handlers[result.action]() !== false);
      if (handled) event.preventDefault();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [registrations]);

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
