import { useCallback, useEffect, useMemo, useState } from "react";
import { getScheduleAttachmentLists } from "../../utils/scheduleAttachments";
import { canUndoLessonMove, haveLessonsChanged, undoLessonMove } from "../../utils/scheduleLessonMove";

const HISTORY_LIMIT = 50;
const EMPTY = { done: [], undone: [] };
const reversed = ({ before, after, redoFiles }) => ({ before: after, after: before, requiredFiles: redoFiles });
const filesAvailable = (change, library) => !change?.requiredFiles?.length || change.requiredFiles.every(file =>
  library?.some(item => file.cacheKey ? item?.cacheKey === file.cacheKey : item?.id === file.id));

const libraryIds = schedule => {
  const ids = new Set();
  for (const list of getScheduleAttachmentLists(schedule)) {
    for (const file of list) {
      const id = file?.fileId || file?.libraryId;
      if (id) ids.add(id);
    }
  }
  return ids;
};
const addedFiles = (target, current) => [...target].filter(id => !current.has(id)).map(id => ({ id }));

// A file can be deleted from the library while its last reference is absent from the schedule.
const withFileRequirements = change => {
  const before = libraryIds(change.before);
  const after = libraryIds(change.after);
  return { ...change, requiredFiles: addedFiles(before, after), redoFiles: addedFiles(after, before) };
};

// The changes made to the classes on this screen, undone and made again one by one for as long as nothing else has
// changed the classes since. A change made with `make` keeps its `run(schedule, scope)`, so it can be `remake`d for
// other weeks; one made elsewhere (the editor, a deletion) is only `record`ed. `onChange` hears of each of them.
export default function useLessonChanges(schedule, setScheduleDraft, onChange, { fileLibrary, getDraftData } = {}) {
  const [history, setHistory] = useState(EMPTY);
  const [recorded, setRecorded] = useState(null);
  const { done, undone } = history;
  const scheduleId = schedule?.id;
  useEffect(() => {
    setHistory(EMPTY);
    setRecorded(null);
  }, [scheduleId]);

  const add = (edit) => {
    const change = edit.requiredFiles ? edit : withFileRequirements(edit);
    setHistory((current) => ({ done: [...current.done, change].slice(-HISTORY_LIMIT), undone: [] }));
    onChange?.(change);
  };
  const last = done.at(-1);
  const next = undone.at(-1);
  const reverse = useMemo(() => next && reversed(next), [next]);
  const canUndo = useMemo(() => canUndoLessonMove(schedule, last) && filesAvailable(last, fileLibrary), [last, schedule, fileLibrary]);
  const canRedo = useMemo(() => canUndoLessonMove(schedule, reverse) && filesAvailable(reverse, fileLibrary), [reverse, schedule, fileLibrary]);
  const stillAvailable = change => !change.requiredFiles?.length || filesAvailable(change, getDraftData?.()?.global?.fileLibrary);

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
    if (!canUndo || !last.run || !stillAvailable(last)) return false;
    let change = null;
    setScheduleDraft((previous) => {
      const before = undoLessonMove(previous, last);
      const after = before === previous ? previous : last.run(before, scope);
      if (after === before || before === previous) return previous;
      change = withFileRequirements({ ...last, scope, before, after });
      return after;
    });
    if (change) {
      setHistory((current) => ({ done: [...current.done.slice(0, -1), change], undone: [] }));
      onChange?.(change);
    }
    return !!change;
  };

  const applyHistory = (change) => {
    if (!stillAvailable(change)) return false;
    let applied = false;
    setScheduleDraft((previous) => {
      const restored = undoLessonMove(previous, change);
      applied = restored !== previous;
      return restored;
    });
    return applied;
  };
  const undo = () => {
    if (!canUndo || !applyHistory(last)) return false;
    setHistory({ done: done.slice(0, -1), undone: [...undone, last] });
    return true;
  };
  const redo = () => {
    if (!canRedo || !applyHistory(reverse)) return false;
    setHistory({ done: [...done, next], undone: undone.slice(0, -1) });
    return true;
  };

  // The change shows in the schedule a render later than it was asked for.
  useEffect(() => {
    if (!recorded || !schedule || schedule === recorded.before) return;
    setRecorded(null);
    if (recorded.after && !canUndoLessonMove(schedule, recorded)) return;
    if (schedule.id === recorded.before.id && haveLessonsChanged(recorded.before, schedule)) add({ ...recorded, after: schedule });
  }, [recorded, schedule]);
  const record = useCallback((before, info) => setRecorded({ ...info, before }), []);

  return { last: canUndo ? last : null, canUndo, canRedo, make, remake, undo, redo, record };
}
