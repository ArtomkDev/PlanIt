import * as Notifications from 'expo-notifications';
import { requireOptionalNativeModule } from 'expo';
import { AppRegistry, Platform } from 'react-native';
import { syncWidgetFromCloud, syncWidgetPushSubscription } from './widgetSync';

const PUSH_TASK = 'planit-widget-cloud-update';
const REFRESH_TASK = 'planit-schedule-refresh';

function pushData(data) {
  if (!data?.dataString) return data;
  try {
    return JSON.parse(data.dataString);
  } catch {
    return null;
  }
}

if (requireOptionalNativeModule('ExpoTaskManager')) {
  const TaskManager = require('expo-task-manager');
  if (Platform.OS === 'android') {
    // Keep Expo's no-op pending so Android timers run until TaskService finishes it.
    AppRegistry.registerHeadlessTask('expo-task-manager', () => () => new Promise(() => {}));
  }
  TaskManager.defineTask(PUSH_TASK, async ({ data, error }) => {
    if (error) return;
    const payload = pushData(data?.data);
    if (typeof payload?.userId !== 'string') return;
    const { type, userId, scheduleId, version } = payload;
    const accountAlert = type === 'account_login_sync' || type === 'schedule_access_sync' || type === 'orbit_gift_sync';
    if (type === 'widget_schedule_changed' && typeof scheduleId === 'string') {
      await syncWidgetFromCloud({ force: true, userId, scheduleId, version });
    } else if (accountAlert
      || (type === 'schedule_sync' && (typeof scheduleId === 'string' || typeof payload.widgetId === 'string'))) {
      const result = Notifications.BackgroundNotificationTaskResult;
      try {
        const updated = accountAlert
          ? await require('../services/notificationService').presentAccountNotification(payload)
          : await require('../services/scheduleRefresh').refreshBackgroundSchedule(payload);
        return updated ? result?.NewData : result?.NoData;
      } catch (failure) {
        console.warn('Background notification failed:', type, failure?.code || failure?.name);
        return result?.Failed;
      }
    }
  });

  Notifications.registerTaskAsync(PUSH_TASK).catch(error => {
    console.warn('Schedule background push registration failed:', error?.code);
  });

  if (requireOptionalNativeModule('ExpoBackgroundTask')) {
    const Background = require('expo-background-task');
    TaskManager.defineTask(REFRESH_TASK, async ({ error }) => {
      if (error) return Background.BackgroundTaskResult.Failed;
      try {
        await require('../services/scheduleRefresh').refreshBackgroundSchedule();
        return Background.BackgroundTaskResult.Success;
      } catch (failure) {
        console.warn('Schedule background refresh failed:', failure?.code);
        return Background.BackgroundTaskResult.Failed;
      }
    });
  }
}

let periodicEnabled;

export async function setReminderRefreshEnabled(enabled) {
  if (periodicEnabled === enabled || !requireOptionalNativeModule('ExpoBackgroundTask')) return;
  try {
    const TaskManager = require('expo-task-manager');
    const Background = require('expo-background-task');
    if (await TaskManager.isTaskRegisteredAsync(REFRESH_TASK) !== enabled) {
      if (enabled) await Background.registerTaskAsync(REFRESH_TASK, { minimumInterval: 360 });
      else await Background.unregisterTaskAsync(REFRESH_TASK);
    }
    periodicEnabled = enabled;
  } catch (error) {
    console.warn('Schedule background refresh registration failed:', error?.code);
  }
}

Notifications.addPushTokenListener(devicePushToken => {
  if (!devicePushToken?.data) return;
  if (Platform.OS === 'android') syncWidgetPushSubscription(devicePushToken);
  const user = require('../config/firebase').auth.currentUser;
  if (user?.emailVerified) {
    require('../utils/deviceService').refreshCurrentDevicePushRegistration(user.uid, { devicePushToken })
      .catch(error => console.warn('Schedule push token refresh failed:', error?.code));
  }
});
