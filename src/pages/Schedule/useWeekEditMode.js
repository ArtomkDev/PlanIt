import { useCallback, useEffect, useState } from "react";

// Wait before opening so Shift+Tab can keep its normal action.
export const WEEK_EDIT_KEY = "Shift";
const HOLD = 160;

const isTyping = (target) => !!target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName || "");

// The button keeps editing open; releasing the edit key on its own closes either mode.
// `enabled` is false where there is no week grid to open up.
export default function useWeekEditMode(enabled) {
  const [held, setHeld] = useState(false);
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    if (!enabled) setLocked(false);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return undefined;
    let timer = null;
    let standalone = false;
    const cancel = () => {
      clearTimeout(timer);
      timer = null;
    };
    const release = () => {
      cancel();
      standalone = false;
      setHeld(false);
    };
    const handleKeyDown = (event) => {
      if (event.key !== WEEK_EDIT_KEY) {
        cancel();
        standalone = false;
        return;
      }
      if (event.repeat || event.ctrlKey || event.altKey || event.metaKey || isTyping(event.target)) return;
      cancel();
      standalone = true;
      timer = setTimeout(() => setHeld(true), HOLD);
    };
    const handleKeyUp = (event) => {
      if (event.key !== WEEK_EDIT_KEY) return;
      if (standalone) setLocked(false);
      release();
    };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", release);
    return () => {
      release();
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", release);
    };
  }, [enabled]);

  const toggle = useCallback(() => setLocked((value) => !value), []);
  const open = useCallback(() => setLocked(true), []);
  return { editing: enabled && (held || locked), locked: enabled && locked, toggle, open };
}
