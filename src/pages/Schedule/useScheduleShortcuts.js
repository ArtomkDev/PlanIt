import { useLayoutEffect, useMemo, useRef } from "react";
import { useShortcutHandlers } from "../../context/KeyBindingsContext";

// Key binding actions by the name the schedule handles them under.
export const SCHEDULE_SHORTCUTS = Object.freeze({
  today: "today", previous: "previous", next: "next", viewDay: "day", viewWeek: "week", viewCycle: "cycle",
  weekZoomIn: "weekZoomIn", weekZoomOut: "weekZoomOut", weekZoomReset: "weekZoomReset",
  newClass: "new", editClass: "edit", undoChange: "undo", redoChange: "redo", copyClass: "copy", pasteClass: "paste",
  scheduleHelp: "help", closePanel: "close",
});

// Web shortcuts while the schedule tab is shown; the keys come from the user's bindings.
// `onShortcut` returns true when it handled the key.
export default function useScheduleShortcuts({ navigation, enabled, onShortcut }) {
  const handlerRef = useRef(onShortcut);
  useLayoutEffect(() => {
    handlerRef.current = onShortcut;
  });
  const handlers = useMemo(() => Object.fromEntries(Object.entries(SCHEDULE_SHORTCUTS).map(([action, shortcut]) => [
    action,
    () => handlerRef.current(shortcut) === true,
  ])), []);
  useShortcutHandlers(handlers, enabled, navigation);
}
