import { orbitEnabled } from '../config/storeEdition.cjs';
import { AppState, Platform } from 'react-native';
import { auth } from '../config/firebase';
import { getBackgroundSchedulesFromServer, getGlobalSettingsFromServer, getWidgetScheduleFromServer } from '../config/firestore';
import { getDevicePrefs, getLocalSchedule } from '../utils/storage';
import { getHybridSettings, getNotificationScheduleIds, getNotificationSchedules } from '../utils/notificationPreferences';
import { isSyncEntityDirty } from '../utils/scheduleSync';
import { syncWidgetFromCloud, withBackgroundTimeout } from '../widgets/widgetSync';
import { cancelScheduleNotifications, readReminderSync, reconcileScheduleNotifications } from './notificationService';

let refreshQueue = Promise.resolve();

function isBackgroundSession(user) {
  return user?.emailVerified && auth.currentUser === user && AppState.currentState !== 'active';
}

function needsRefresh(previous, signal) {
  const sub = previous.subscription;
  if (!signal) return sub.lessons || sub.live || sub.summary || sub.tasks;
  if (signal.settingsVersion > sub.settingsVersion) return true;
  const id = signal.scheduleId;
  if (!id) return false;
  if (id === sub.scheduleId) return previous.incomplete || signal.version > sub.version;
  if (!sub.versions || (!sub.allSchedules && !Object.hasOwn(sub.versions, id))) return false;
  return previous.incomplete || signal.version > (sub.versions[id] || 0);
}

async function reminderPlan(user, signal) {
  const previous = await readReminderSync();
  if (!isBackgroundSession(user) || !previous?.subscription?.scheduleId || previous.userId !== user.uid || previous.dirty
    || !needsRefresh(previous, signal)) return;
  const sub = previous.subscription;
  const id = sub.scheduleId;
  const [local, prefs] = await Promise.all([getLocalSchedule(user.uid), getDevicePrefs()]);
  const draft = local?.schedules?.find(schedule => schedule.id === id);
  if (!isBackgroundSession(user) || !draft || draft.isDeleted || isSyncEntityDirty(local.global)
    || (prefs.currentScheduleId || local.global?.currentScheduleId) !== id) return;

  const settings = await withBackgroundTimeout(getGlobalSettingsFromServer(user.uid));
  if (settings.version < Math.max(sub.settingsVersion, local.global?.version || 0)) return;
  const weeklyPlan = orbitEnabled ? settings.weeklyPlan : undefined;
  const hybrid = getHybridSettings(settings.notificationPreferences);
  const drafts = getNotificationSchedules(draft, local.schedules, settings.notificationPreferences, weeklyPlan);
  if (drafts.some(isSyncEntityDirty)) return;
  const ids = getNotificationScheduleIds(id, hybrid, weeklyPlan);
  const isCurrent = async () => {
    const latest = await readReminderSync();
    return isBackgroundSession(user) && JSON.stringify(latest) === JSON.stringify(previous);
  };
  if (!await isCurrent()) return;
  return { previous, id, ids, settings, weeklyPlan, hybrid, drafts, isCurrent };
}

async function refreshReminders(plan) {
  const { previous, id, settings, weeklyPlan, hybrid, drafts, isCurrent, batch } = plan;
  const sub = previous.subscription;
  const removeReminders = async scheduleId => {
    const result = await cancelScheduleNotifications(scheduleId, { isCurrent, removed: true });
    return result?.status !== 'stale';
  };
  let schedules;
  try {
    schedules = await batch;
  } catch (error) {
    if (error.code !== 'device/revoked') throw error;
    return removeReminders(null);
  }
  if (!await isCurrent()) return;
  const active = schedules.find(schedule => schedule.id === id);
  if (!active && !hybrid.enabled) return removeReminders(sub.versions ? null : id);
  const localVersions = new Map(drafts.map(item => [item.id, item.version || 0]));
  const remoteOnlyIds = [];
  for (const schedule of schedules) {
    const applied = sub.versions?.[schedule.id] ?? (schedule.id === id ? sub.version : 0);
    if (schedule.version < Math.max(applied, localVersions.get(schedule.id) || 0)) return;
    if (!localVersions.delete(schedule.id)) remoteOnlyIds.push(schedule.id);
  }
  if (Platform.OS === 'ios' && active && active.version > sub.version) {
    try {
      require('../widgets/iosWidget').publishCloudCycle(active, previous.userId, previous.lang);
    } catch (error) {
      console.warn('Widget cycle update failed:', error?.code);
    }
  }
  // Keep the device's subscription ID if its active schedule was deleted remotely.
  const result = await reconcileScheduleNotifications(active || { id }, {
    schedules, weeklyPlan, userId: previous.userId, settingsVersion: settings.version, isCurrent,
    lang: previous.lang, is24Hour: previous.is24Hour, notificationPreferences: settings.notificationPreferences,
    missingVersions: Object.fromEntries(localVersions), remoteOnlyIds,
  });
  if (result.status === 'failed') throw new Error('Reminder scheduling failed');
  return result.status !== 'stale';
}

async function refresh(signal) {
  if (AppState.currentState === 'active') return;
  await withBackgroundTimeout(auth.authStateReady(), 5000);
  const user = auth.currentUser;
  if (!isBackgroundSession(user) || (signal && user.uid !== signal.userId)) return;

  // A pinned widget can use the same read even if it follows a non-active schedule.
  const plan = reminderPlan(user, signal).then(value => {
    if (!value) return null;
    const batch = withBackgroundTimeout(getBackgroundSchedulesFromServer(user.uid, value.ids ? [...value.ids] : null));
    return { ...value, batch };
  });
  const work = [plan.then(value => value && refreshReminders(value))];
  if (Platform.OS === 'android' && signal?.widgetId) {
    work.push(syncWidgetFromCloud({
      force: true, userId: user.uid, scheduleId: signal.widgetId, version: signal.widgetVersion,
      readSchedule: async (uid, id) => {
        const source = await plan.catch(() => null);
        if (uid !== user.uid || auth.currentUser !== user) throw new Error('Schedule session changed');
        if (source && (source.ids === null || source.ids.has(id))) {
          return (await source.batch).find(item => item.id === id) || null;
        }
        return getWidgetScheduleFromServer(uid, id);
      },
    }));
  }
  const results = await Promise.allSettled(work);
  const failure = results.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
  return results.some(result => result.value);
}

export function refreshBackgroundSchedule(signal) {
  const task = refreshQueue.then(() => refresh(signal));
  refreshQueue = task.catch(() => {});
  return task;
}
