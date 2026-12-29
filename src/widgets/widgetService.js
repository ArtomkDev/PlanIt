import { Platform } from 'react-native';
import {
  clearWidgetData,
  getWidgetSelectedScheduleId as readSelectedScheduleId,
  persistWidgetSchedule,
  readWidgetState,
  setWidgetSelectedScheduleId as writeSelectedScheduleId,
} from './widgetCore';
import { refreshScheduleWidgets } from './widgetRenderer';
import { syncWidgetPushSubscription as syncAndroidSubscription } from './widgetSync';

export const syncWidgetPushSubscription = () => Platform.OS === 'ios'
  ? require('./iosWidget').syncWidgetAccess()
  : syncAndroidSubscription();

const NO_PENDING_SCHEDULE = Symbol('no-pending-widget-schedule');
const SYNC_DEBOUNCE_MS = 100;

let syncDebounceTimer = null;
let pendingSchedule = NO_PENDING_SCHEDULE;
let operationQueue = Promise.resolve();

const enqueueOperation = (operation) => {
  const result = operationQueue.then(operation, operation);
  operationQueue = result.catch(() => {});
  return result;
};

const flushPendingSchedule = () => {
  syncDebounceTimer = null;
  if (pendingSchedule === NO_PENDING_SCHEDULE) return;

  const { schedule, lang, userId, is24Hour, presentation } = pendingSchedule;
  pendingSchedule = NO_PENDING_SCHEDULE;
  enqueueOperation(async () => {
    try {
      await persistWidgetSchedule(schedule, lang, userId, is24Hour, presentation);
      if (Platform.OS === 'android') {
        await refreshScheduleWidgets();
        syncWidgetPushSubscription();
      }
    } catch (error) {
      console.error('Widget sync error:', error);
    }
  });
};

export const syncScheduleToWidget = (schedule, lang = 'en', userId = null, schedules, is24Hour, presentation) => {
  if (Platform.OS === 'ios') {
    try {
      require('./iosWidget').publishWidgetSchedule(schedule, lang, schedules, userId, is24Hour, presentation);
    } catch (error) {
      console.warn('Widget update failed:', error?.message);
    }
    return;
  }
  pendingSchedule = { schedule, lang, userId, is24Hour, presentation };
  if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
  syncDebounceTimer = setTimeout(flushPendingSchedule, SYNC_DEBOUNCE_MS);
};

export const getWidgetSelectedScheduleId = readSelectedScheduleId;

export const setWidgetSelectedScheduleId = async (scheduleId) => {
  try {
    await writeSelectedScheduleId(scheduleId);
  } catch (error) {
    console.error('Widget schedule selection error:', error);
  }
};

export const clearWidgetScheduleData = async ({ keepUserId } = {}) => {
  if (Platform.OS === 'ios') {
    require('./iosWidget').publishWidgetSchedule(null);
    return;
  }
  // A failed startup read can keep the current account's snapshot, including a queued update.
  if (keepUserId !== undefined && pendingSchedule !== NO_PENDING_SCHEDULE && pendingSchedule.userId === keepUserId) return;
  pendingSchedule = NO_PENDING_SCHEDULE;
  if (syncDebounceTimer) {
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
  }

  await enqueueOperation(async () => {
    if (keepUserId !== undefined) {
      const cached = await readWidgetState();
      if (cached.userId === keepUserId && cached.schedule?.id && !cached.schedule.isDeleted) return;
    }
    await clearWidgetData();
    if (Platform.OS === 'android') await refreshScheduleWidgets();
  });
};
