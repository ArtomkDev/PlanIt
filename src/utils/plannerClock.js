// Sync, authentication and elapsed timers always use device time.
export const plannerNow = typeof __DEV__ !== 'undefined' && __DEV__
  ? require('../config/development/screenshotMode').plannerNow
  : () => Date.now();

export const usePlannerClock = typeof __DEV__ !== 'undefined' && __DEV__
  ? require('../config/development/screenshotMode').usePlannerClock
  : () => null;
