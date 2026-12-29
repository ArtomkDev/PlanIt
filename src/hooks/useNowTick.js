import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { AppState } from "react-native";
import { usePlannerClock } from "../utils/plannerClock";

const NowTickContext = createContext(null);
const DAY_MS = 24 * 60 * 60 * 1000;

const startOfDay = (date) => {
  if (!date) return null;
  const normalized = new Date(date);
  if (Number.isNaN(normalized.getTime())) return null;
  normalized.setHours(0, 0, 0, 0);
  return normalized;
};

export const isTimerRelevantDate = (targetDate, nowValue = new Date()) => {
  const target = startOfDay(targetDate);
  const today = startOfDay(nowValue);
  if (!target || !today) return false;

  const diffDays = Math.round((today.getTime() - target.getTime()) / DAY_MS);
  return diffDays === 0 || diffDays === 1;
};

const MINUTE_MS = 60 * 1000;

const createNowTickStore = (initialTime) => {
  let nowMs = initialTime ?? Date.now();
  let activeDay = 0;
  let intervalId = null;
  let alignTimeoutId = null;
  let currentIntervalMs = 0;
  let running = false;
  const listeners = new Map();

  const getDesiredIntervalMs = () => {
    let desired = 0;
    for (const { day, precision } of listeners.values()) {
      if (day !== activeDay) continue;
      if (precision < MINUTE_MS) return 1000;
      desired = MINUTE_MS;
    }
    return desired;
  };

  const clearTimers = () => {
    if (alignTimeoutId !== null) {
      clearTimeout(alignTimeoutId);
      alignTimeoutId = null;
    }
    if (intervalId !== null) {
      clearInterval(intervalId);
      intervalId = null;
    }
    currentIntervalMs = 0;
  };

  const notify = () => {
    const previous = nowMs;
    nowMs = Date.now();
    listeners.forEach(({ day, precision }, listener) => {
      if (day === activeDay && Math.floor(previous / precision) !== Math.floor(nowMs / precision)) listener();
    });
  };

  const syncTimer = () => {
    const desired = running ? getDesiredIntervalMs() : 0;
    if (currentIntervalMs === desired) return;
    clearTimers();
    if (!desired) return;
    currentIntervalMs = desired;
    notify();
    const delayToBoundary = desired - (nowMs % desired);
    if (delayToBoundary === desired) {
      intervalId = setInterval(notify, desired);
      return;
    }
    alignTimeoutId = setTimeout(() => {
      alignTimeoutId = null;
      if (!running || currentIntervalMs !== desired) return;
      intervalId = setInterval(notify, desired);
      notify();
    }, delayToBoundary);
  };

  return {
    getSnapshot: () => nowMs,
    getActiveDay: () => activeDay,
    // The active day lives in the store rather than in context, so moving between
    // days re-renders only the consumers whose timer turns on or off.
    setActiveDay: (day) => {
      if (day === activeDay) return;
      const previous = activeDay;
      activeDay = day;
      if (running) {
        nowMs = Date.now();
        syncTimer();
      }
      listeners.forEach((entry, listener) => {
        if (entry.day === previous || entry.day === day) listener();
      });
    },
    subscribe: (listener, day, precision) => {
      listeners.set(listener, { day, precision });
      if (day === activeDay) syncTimer();
      return () => {
        listeners.delete(listener);
        if (day === activeDay) syncTimer();
      };
    },
    start: () => {
      if (running) return;
      running = true;
      syncTimer();
    },
    stop: () => {
      running = false;
      clearTimers();
    },
  };
};

export function NowTickProvider({ activeDate, enabled = true, children }) {
  const fixedTime = usePlannerClock();
  const store = useMemo(() => createNowTickStore(fixedTime), [fixedTime]);
  const [appActive, setAppActive] = useState(() => (
    AppState.currentState !== 'background' && AppState.currentState !== 'inactive'
  ));

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setAppActive(state === 'active'));
    return () => subscription.remove();
  }, []);

  const activeDay = isTimerRelevantDate(activeDate, fixedTime ?? Date.now()) ? startOfDay(activeDate)?.getTime() : 0;
  const shouldRun = fixedTime == null && enabled && appActive && activeDay !== 0;

  useLayoutEffect(() => {
    store.setActiveDay(activeDay);
  }, [activeDay, store]);

  useEffect(() => {
    if (shouldRun) store.start();
    return store.stop;
  }, [shouldRun, store]);

  const contextValue = useMemo(() => ({ store }), [store]);

  return (
    <NowTickContext.Provider value={contextValue}>
      {children}
    </NowTickContext.Provider>
  );
}

export function useNowTick(targetDate, enabled = true, precisionMs = 1000) {
  const store = useContext(NowTickContext)?.store;
  const targetDay = startOfDay(targetDate)?.getTime() ?? 0;
  const shouldSubscribe = !!store && !!enabled && targetDay !== 0;

  const subscribe = useMemo(() => {
    if (!shouldSubscribe) return () => () => {};
    return (listener) => store.subscribe(listener, targetDay, precisionMs);
  }, [shouldSubscribe, store, targetDay, precisionMs]);

  // The provider only activates a day that is timer-relevant, so matching it is enough.
  const getSnapshot = useMemo(() => {
    if (!shouldSubscribe) return () => 0;
    return () => (store.getActiveDay() === targetDay
      ? Math.floor(store.getSnapshot() / precisionMs) * precisionMs
      : 0);
  }, [shouldSubscribe, store, targetDay, precisionMs]);

  const nowMs = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return nowMs ? new Date(nowMs) : null;
}
