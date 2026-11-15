import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { useScheduleData } from './ScheduleProvider';
import { uniqueIds } from '../utils/taskLessonLinking';

const TaskScheduleFilterContext = createContext(null);

const normalizeSelection = (ids, schedules, activeId) => {
  const validIds = new Set(schedules.map(schedule => schedule?.id).filter(Boolean));
  const selection = uniqueIds(ids).filter(id => validIds.has(id));
  if (selection.length) return selection;
  if (validIds.has(activeId)) return [activeId];
  return [...validIds].slice(0, 1);
};

export function TaskScheduleFilterProvider({ children }) {
  const { global, schedule, schedules } = useScheduleData();
  const activeScheduleId = global?.currentScheduleId || schedule?.id;
  const [selection, setSelection] = useState([]);
  const selectedIds = useMemo(() => normalizeSelection(selection, schedules, activeScheduleId), [activeScheduleId, schedules, selection]);
  const setSelectedIds = useCallback(ids => {
    const next = normalizeSelection(ids, schedules, activeScheduleId);
    setSelection(previous => previous.length === next.length && previous.every((id, index) => id === next[index])
      ? previous : next);
  }, [activeScheduleId, schedules]);
  const value = useMemo(() => ({ selectedIds, setSelectedIds, activeScheduleId }), [activeScheduleId, selectedIds, setSelectedIds]);
  return <TaskScheduleFilterContext.Provider value={value}>{children}</TaskScheduleFilterContext.Provider>;
}

export const useTaskScheduleFilter = () => useContext(TaskScheduleFilterContext);
