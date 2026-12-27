import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useScheduleData } from './ScheduleProvider';
import { uniqueIds } from '../utils/taskLessonLinking';
import {
  DEFAULT_TASK_VIEW_PREFERENCES,
  normalizeTaskViewPreferences,
} from '../utils/taskViewFilter';
import {
  loadTaskViewPreferences,
  saveTaskViewPreferences,
} from '../services/taskViewPreferences';

const TaskScheduleFilterContext = createContext(null);

const normalizeSelection = (ids, schedules, activeId) => {
  const validIds = new Set(schedules.map(schedule => schedule?.id).filter(Boolean));
  const selection = uniqueIds(ids).filter(id => validIds.has(id));
  if (selection.length) return selection;
  if (validIds.has(activeId)) return [activeId];
  return [...validIds].slice(0, 1);
};

const areSameIds = (left, right) => (
  left.length === right.length && left.every((id, index) => id === right[index])
);

const areSamePreferences = (left, right) => (
  left.status === right.status
  && left.timeframe === right.timeframe
  && left.sortBy === right.sortBy
  && left.groupBy === right.groupBy
  && left.completedAtBottom === right.completedAtBottom
  && left.onlyWithAttachments === right.onlyWithAttachments
  && left.onlyWithLinks === right.onlyWithLinks
  && areSameIds(left.subjectKeys, right.subjectKeys)
);

export function TaskScheduleFilterProvider({ children }) {
  const data = useScheduleData();
  const { user, global, schedule, schedules } = data;
  const previewId = typeof __DEV__ !== 'undefined' && __DEV__ && data.contentPreview && schedule?.id;
  const userId = user?.uid || null;
  const activeScheduleId = global?.currentScheduleId || schedule?.id;
  const [selection, setSelection] = useState([]);
  const [viewPreferences, setViewPreferences] = useState(() => ({ ...DEFAULT_TASK_VIEW_PREFERENCES }));
  const [isPreferencesLoaded, setIsPreferencesLoaded] = useState(false);

  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const preferencesRef = useRef(viewPreferences);
  preferencesRef.current = viewPreferences;
  const scopeRevisionRef = useRef(0);
  const mutatedInScopeRef = useRef(false);

  useEffect(() => {
    const revision = scopeRevisionRef.current + 1;
    scopeRevisionRef.current = revision;
    mutatedInScopeRef.current = false;
    if (previewId) {
      setSelection([]);
      setViewPreferences(DEFAULT_TASK_VIEW_PREFERENCES);
      setIsPreferencesLoaded(true);
      return;
    }
    setIsPreferencesLoaded(false);

    let active = true;
    loadTaskViewPreferences(userId)
      .then((saved) => {
        if (!active || scopeRevisionRef.current !== revision) return;
        if (!mutatedInScopeRef.current) {
          setSelection(saved.selectedScheduleIds);
          setViewPreferences(normalizeTaskViewPreferences(saved));
        }
        setIsPreferencesLoaded(true);
      })
      .catch(() => {
        if (!active || scopeRevisionRef.current !== revision) return;
        setIsPreferencesLoaded(true);
      });

    return () => {
      active = false;
    };
  }, [userId, previewId]);

  const persistSnapshot = useCallback((nextSelection, nextPreferences) => {
    if (previewId) return;
    saveTaskViewPreferences(userId, {
      selectedScheduleIds: nextSelection,
      ...nextPreferences,
    }).catch(() => {});
  }, [userId, previewId]);

  const selectedIds = useMemo(
    () => normalizeSelection(selection, schedules, activeScheduleId),
    [activeScheduleId, schedules, selection],
  );

  const pendingTaskCount = useMemo(() => {
    const selected = new Set(selectedIds);
    return schedules.reduce((count, item) => count + (selected.has(item?.id) && Array.isArray(item.tasks)
      ? item.tasks.filter((task) => task && task.completed !== true).length
      : 0), 0);
  }, [schedules, selectedIds]);

  const setSelectedIds = useCallback((ids) => {
    const next = normalizeSelection(ids, schedules, activeScheduleId);
    if (areSameIds(selectionRef.current, next)) return;
    mutatedInScopeRef.current = true;
    selectionRef.current = next;
    setSelection(next);
    persistSnapshot(next, preferencesRef.current);
  }, [activeScheduleId, persistSnapshot, schedules]);

  const updateViewPreferences = useCallback((patch) => {
    const current = preferencesRef.current;
    const rawNext = typeof patch === 'function' ? patch(current) : { ...current, ...patch };
    const next = normalizeTaskViewPreferences(rawNext);
    if (areSamePreferences(current, next)) return;
    mutatedInScopeRef.current = true;
    preferencesRef.current = next;
    setViewPreferences(next);
    persistSnapshot(selectionRef.current, next);
  }, [persistSnapshot]);

  const resetViewPreferences = useCallback(() => {
    const next = { ...DEFAULT_TASK_VIEW_PREFERENCES };
    if (areSamePreferences(preferencesRef.current, next)) return;
    mutatedInScopeRef.current = true;
    preferencesRef.current = next;
    setViewPreferences(next);
    persistSnapshot(selectionRef.current, next);
  }, [persistSnapshot]);

  const value = useMemo(() => ({
    selectedIds,
    setSelectedIds,
    activeScheduleId,
    pendingTaskCount,
    viewPreferences,
    updateViewPreferences,
    resetViewPreferences,
    isPreferencesLoaded,
  }), [
    activeScheduleId,
    isPreferencesLoaded,
    pendingTaskCount,
    resetViewPreferences,
    selectedIds,
    setSelectedIds,
    updateViewPreferences,
    viewPreferences,
  ]);

  return <TaskScheduleFilterContext.Provider value={value}>{children}</TaskScheduleFilterContext.Provider>;
}

export const useTaskScheduleFilter = () => useContext(TaskScheduleFilterContext);
