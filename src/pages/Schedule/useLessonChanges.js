import { useCallback, useEffect, useMemo, useState } from "react";
import { canUndoLessonMove, haveLessonsChanged, undoLessonMove } from "../../utils/scheduleLessonMove";

const HISTORY_LIMIT = 50;
const EMPTY = { done: [], undone: [] };
const reversed = ({ before, after }) => ({ before: after, after: before });

// The changes made to the classes on this screen, undone and made again one by one for as long as nothing else has
// changed the classes since. A change made with `make` keeps its `run(schedule, scope)`, so it can be `remake`d for
// other weeks; one made elsewhere (the editor, a deletion) is only `record`ed. `onChange` hears of each of them.
export default function useLessonChanges(schedule, setScheduleDraft, onChange) {
  const [history, setHistory] = useState(EMPTY);
  const [recorded, setRecorded] = useState(null);
  const { done, undone } = history;
  const scheduleId = schedule?.id;
  useEffect(() => {
    setHistory(EMPTY);
    setRecorded(null);
  }, [scheduleId]);

  const add = (change) => {
    setHistory((current) => ({ done: [...current.done, change].slice(-HISTORY_LIMIT), undone: [] }));
    onChange?.(change);
  };
  const last = done.at(-1);
  const next = undone.at(-1);
  const canUndo = useMemo(() => canUndoLessonMove(schedule, last), [last, schedule]);
  const canRedo = useMemo(() => !!next && canUndoLessonMove(schedule, reversed(next)), [next, schedule]);

  const make = (run, info = {}) => {
    let change = null;
    setScheduleDraft((previous) => {
      if (previous.id !== scheduleId) return previous;
      const after = run(previous, info.scope);
      change = after === previous ? null : { ...info, run, before: previous, after };
      return after;
    });
    if (change) add(change);
    return !!change;
  };

  const remake = (scope) => {
    let change = null;
    setScheduleDraft((previous) => {
      const before = undoLessonMove(previous, last);
      const after = before === previous ? previous : last.run(before, scope);
      if (after === before || before === previous) return previous;
      change = { ...last, scope, before, after };
      return after;
    });
    if (change) {
      setHistory((current) => ({ done: [...current.done.slice(0, -1), change], undone: [] }));
      onChange?.(change);
    }
    return !!change;
  };

  const undo = () => {
    if (!canUndo) return false;
    setScheduleDraft((previous) => undoLessonMove(previous, last));
    setHistory({ done: done.slice(0, -1), undone: [...undone, last] });
    return true;
  };
  const redo = () => {
    if (!canRedo) return false;
    setScheduleDraft((previous) => undoLessonMove(previous, reversed(next)));
    setHistory({ done: [...done, next], undone: undone.slice(0, -1) });
    return true;
  };

  // The change shows in the schedule a render later than it was asked for.
  useEffect(() => {
    if (!recorded || !schedule || schedule === recorded.before) return;
    setRecorded(null);
    if (schedule.id === recorded.before.id && haveLessonsChanged(recorded.before, schedule)) add({ ...recorded, after: schedule });
  }, [recorded, schedule]);
  const record = useCallback((before, info) => setRecorded({ ...info, before }), []);

  return { last: canUndo ? last : null, canUndo, canRedo, make, remake, undo, redo, record };
}
