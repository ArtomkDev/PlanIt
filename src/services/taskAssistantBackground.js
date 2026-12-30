import { requireOptionalNativeModule } from 'expo';
import { AppState } from 'react-native';
import { taskAssistantEnabled } from '../config/scheduleRecognition';
import { readAiAgeHistory } from './aiAgeStorage';

const TASK = 'planit-assistant-delivery';
const available = requireOptionalNativeModule('ExpoTaskManager') && requireOptionalNativeModule('ExpoBackgroundTask');

async function deliverPending() {
  if (!taskAssistantEnabled) return false;
  const { auth } = require('../config/firebase');
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user?.emailVerified || !(await readAiAgeHistory(user.uid))[0]?.confirmed) return false;
  const { getLocalSchedule, getDevicePrefs } = require('../utils/storage');
  const { withStartingWeekFallback } = require('../utils/scheduleRecordMerge');
  const { assistantSession } = require('./taskAssistantStorage');
  const { canDeliverAssistantRequest, deliverNext } = require('./taskAssistantQueue');
  const [data, prefs] = await Promise.all([getLocalSchedule(user.uid), getDevicePrefs()]);
  const lang = prefs?.language || data?.global?.language;
  let remaining = false;
  const schedules = (data?.schedules || []).filter(item => !item.isDeleted && !item.liveCode)
    .map(item => withStartingWeekFallback(item, data.global));
  for (const schedule of schedules) {
    const store = assistantSession(user.uid, schedule.id);
    const release = store.subscribe(() => {});
    try {
      await store.loading;
      if (auth.currentUser !== user || AppState.currentState === 'active') return true;
      // Limit the work in one OS execution window. The same queue resumes in the app.
      await deliverNext(store, user.uid, schedule, lang, schedules, true);
      const { session, storageError } = store.snapshot();
      if (storageError || session.queue.some(item => (!item.error || item.retryAt)
        && canDeliverAssistantRequest(item, schedule, schedules))) remaining = true;
    } finally {
      release();
    }
  }
  return remaining;
}

if (available) {
  const Background = require('expo-background-task');
  require('expo-task-manager').defineTask(TASK, async ({ error }) => {
    if (error) return Background.BackgroundTaskResult.Failed;
    try {
      if (!await deliverPending()) await Background.unregisterTaskAsync(TASK);
      return Background.BackgroundTaskResult.Success;
    } catch {
      return Background.BackgroundTaskResult.Failed;
    }
  });
}

export async function scheduleAssistantDelivery() {
  if (!available) return;
  try {
    await require('expo-background-task').registerTaskAsync(TASK, { minimumInterval: 15 });
  } catch {
    // Foreground delivery remains available when background work is restricted.
  }
}
