import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';

const ScheduleDateContext = createContext(null);

// Lets the sidebar calendar follow the day the schedule shows and ask the schedule to open another one.
export function ScheduleDateProvider({ children }) {
  const [visibleDate, setVisibleDate] = useState(null);
  const [request, setRequest] = useState(null);
  const requestDate = useCallback((date) => {
    setRequest((previous) => ({ id: (previous?.id || 0) + 1, date }));
  }, []);
  const value = useMemo(() => ({ visibleDate, setVisibleDate, request, requestDate }), [request, requestDate, visibleDate]);
  return <ScheduleDateContext.Provider value={value}>{children}</ScheduleDateContext.Provider>;
}

export const useScheduleDate = () => useContext(ScheduleDateContext);
