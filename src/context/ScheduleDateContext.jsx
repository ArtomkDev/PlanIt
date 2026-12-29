import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';

const ScheduleDateContext = createContext(null);

// The calendar and inbox can request a day before the schedule tab has mounted.
export function ScheduleDateProvider({ children }) {
  const [visibleDate, setVisibleDate] = useState(null);
  const [request, setRequest] = useState(null);
  const requestDate = useCallback((date, scheduleId, fromScheduleId) => {
    if (scheduleId) setRequest({ date, scheduleId, fromScheduleId });
  }, []);
  const finishRequest = useCallback((handled) => {
    setRequest(current => current === handled ? null : current);
  }, []);
  const value = useMemo(() => ({ visibleDate, setVisibleDate, request, requestDate, finishRequest }),
    [finishRequest, request, requestDate, visibleDate]);
  return <ScheduleDateContext.Provider value={value}>{children}</ScheduleDateContext.Provider>;
}

export const useScheduleDate = () => useContext(ScheduleDateContext);
