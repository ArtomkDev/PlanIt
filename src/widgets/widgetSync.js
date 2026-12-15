import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { isSyncEntityDirty } from '../utils/scheduleSync';
import {
  applyWidgetCloudSchedule,
  readWidgetState,
  WIDGET_CLOUD_CHECK_KEY,
} from './widgetCore';
import { getScheduleWidgetInfos, refreshScheduleWidgets } from './widgetRenderer';

const CHECK_THROTTLE_MS = 60_000;
const REQUEST_TIMEOUT_MS = 12_000;
let syncInFlight = null;
let subscriptionQueue = Promise.resolve();
let lastPushRegistration = null;

export const withBackgroundTimeout = async (operation, duration = REQUEST_TIMEOUT_MS) => {
  let timer;
  try {
    return await Promise.race([
      operation,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error('Schedule background request timed out.');
          error.code = 'schedule/timeout';
          reject(error);
        }, duration);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};

export const syncWidgetPushSubscription = async (devicePushToken) => {
  const operation = subscriptionQueue.catch(() => {}).then(async () => {
    const widgets = await getScheduleWidgetInfos();
    if (!widgets) return;
    const state = await readWidgetState();
    if (state.failed) return;
    const { auth } = require('../config/firebase');
    await withBackgroundTimeout(auth.authStateReady());
    const targetUserId = state.userId || auth.currentUser?.uid || null;
    if (!targetUserId || auth.currentUser?.uid !== targetUserId || !auth.currentUser.emailVerified) return;

    const scheduleId = widgets.length > 0 && state.userId === targetUserId ? state.schedule?.id || null : null;
    const Notifications = require('expo-notifications');
    const token = scheduleId
      ? devicePushToken || await withBackgroundTimeout(Notifications.getDevicePushTokenAsync(), 4500)
      : null;
    const latest = await readWidgetState();
    if (latest.failed || latest.snapshot !== state.snapshot) return;
    const key = JSON.stringify([targetUserId, scheduleId, token?.data || null]);
    const elapsed = Date.now() - Number(lastPushRegistration?.at);
    if (lastPushRegistration?.key === key && elapsed >= 0 && elapsed < 60 * 60 * 1000) return;
    const { syncWidgetPushRegistration } = require('../utils/deviceService');
    if (await syncWidgetPushRegistration(targetUserId, scheduleId, token?.data || null)) {
      lastPushRegistration = { key, at: Date.now() };
    }
  });
  subscriptionQueue = operation.catch((error) => {
    console.warn('Widget push registration failed:', error?.code || error?.message);
  });
  return withBackgroundTimeout(subscriptionQueue).catch((error) => {
    console.warn('Widget push subscription timed out:', error?.code || error?.message);
  });
};

const refreshFromCloud = async ({ force, userId, scheduleId, version, readSchedule }) => {
  const state = await readWidgetState();
  if (!state.userId || !state.schedule?.id) return false;
  if (userId && userId !== state.userId) return false;
  if (scheduleId && scheduleId !== state.schedule.id) return false;
  if (version && Number(state.schedule.version) >= Number(version)) return false;

  const checkKey = `${state.userId}/${state.schedule.id}`;
  const raw = await AsyncStorage.getItem(WIDGET_CLOUD_CHECK_KEY);
  let last = null;
  try {
    last = JSON.parse(raw || 'null');
  } catch (_) {
    await AsyncStorage.removeItem(WIDGET_CLOUD_CHECK_KEY);
  }
  const FAILURE_BACKOFF_MS = 5 * 1000;
  const requestedVersion = Number(version) || 0;
  const elapsed = Date.now() - Number(last?.at);
  const throttleWindow = last?.failed ? FAILURE_BACKOFF_MS : CHECK_THROTTLE_MS;
  const duplicatePush = requestedVersion > 0 && Number(last?.requestedVersion) >= requestedVersion;
  if (last?.key === checkKey && elapsed >= 0 && elapsed < throttleWindow
    && (!force || duplicatePush)) return false;

  // Firebase stays lazy: navigation and cached widget rendering never wait for it.
  const { auth } = require('../config/firebase');
  let schedule = null;
  let revoked = false;
  try {
    await withBackgroundTimeout(auth.authStateReady());
    const currentUser = auth.currentUser;
    revoked = currentUser?.uid !== state.userId || !currentUser?.emailVerified;
    if (currentUser?.uid === state.userId && currentUser.emailVerified) {
      const { getWidgetScheduleFromServer } = require('../config/firestore');
      try {
        schedule = await withBackgroundTimeout((readSchedule || getWidgetScheduleFromServer)(state.userId, state.schedule.id));
      } catch (error) {
        if (error?.code !== 'device/revoked') throw error;
        revoked = true;
      }
      if (auth.currentUser !== currentUser) return false;
    }
  } catch (error) {
    await AsyncStorage.setItem(WIDGET_CLOUD_CHECK_KEY, JSON.stringify({
      key: checkKey, at: Date.now(), requestedVersion, failed: true,
    })).catch(() => {});
    throw error;
  }

  await AsyncStorage.setItem(WIDGET_CLOUD_CHECK_KEY, JSON.stringify({
    key: checkKey, at: Date.now(), requestedVersion, failed: false,
  }));

  if (isSyncEntityDirty(state.schedule) && !revoked) return false;
  if (schedule && Number(schedule.version) <= (Number(state.schedule.version) || 0)) return false;
  const changed = await applyWidgetCloudSchedule(state, schedule);
  if (changed) {
    await refreshScheduleWidgets();
    if (!schedule) syncWidgetPushSubscription().catch(() => {});
  }
  return changed;
};

export const syncWidgetFromCloud = async (options = {}) => {
  if (Platform.OS !== 'android') return false;
  while (syncInFlight) {
    await syncInFlight;
    if (!options.force) return false;
  }
  syncInFlight = refreshFromCloud(options)
    .catch((error) => {
      // Offline and timeout failures leave the last usable widget snapshot intact.
      console.warn('Widget cloud refresh failed:', error?.code || error?.message);
      return false;
    })
    .finally(() => { syncInFlight = null; });
  return syncInFlight;
};
