import { useEffect, useLayoutEffect, useRef } from "react";
import { Platform } from "react-native";

// Physical keys, so the shortcuts also work with the Ukrainian layout.
const LETTER_SHORTCUTS = { KeyT: "today", KeyD: "day", KeyW: "week", KeyN: "new", KeyE: "edit" };

export const getScheduleShortcut = (event) => {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return null;
  if (event.key === "Escape") return "close";
  if (event.key === "?") return "help";
  if (event.shiftKey) return null;
  if (event.key === "ArrowLeft") return "previous";
  if (event.key === "ArrowRight") return "next";
  return LETTER_SHORTCUTS[event.code] || null;
};

const isTextEntry = (element) => (
  !!element && (element.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName))
);

// Web shortcuts while the schedule tab is shown and focus is on the screen itself, not in a dialog or a field.
// `onShortcut` returns true when it handled the key.
export default function useScheduleShortcuts({ containerRef, navigation, enabled, onShortcut }) {
  const handlerRef = useRef(onShortcut);
  useLayoutEffect(() => {
    handlerRef.current = onShortcut;
  });

  useEffect(() => {
    if (!enabled || Platform.OS !== "web") return undefined;
    const onKeyDown = (event) => {
      if (navigation?.isFocused?.() === false) return;
      const active = document.activeElement;
      if (active && active !== document.body && !containerRef.current?.contains(active)) return;
      if (isTextEntry(active)) return;
      const shortcut = getScheduleShortcut(event);
      if (shortcut && handlerRef.current(shortcut)) event.preventDefault();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [containerRef, enabled, navigation]);
}
