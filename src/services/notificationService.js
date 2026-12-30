import { orbitEnabled } from '../config/storeEdition.cjs';
import { ORBIT_GIFT_UPDATES_PATH, validGiftDays, validOrbitGiftId } from '../../shared/orbitGiftContract.cjs';
import { getTimeFormat } from "../utils/timeFormat";
import { NativeModules, Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { isRunningInExpoGo, requireOptionalNativeModule } from "expo";
import {
  addDoc,
  collection,
  deleteField,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";

import { auth, db } from "../config/firebase";
import {
  DAILY_SUMMARY_DAYS,
  LOCAL_NOTIFICATION_HORIZON_DAYS,
  LOCAL_NOTIFICATION_TYPES,
  MAX_LOCAL_NOTIFICATIONS,
  NOTIFICATION_TYPE_CONFIG,
  NOTIFICATION_TYPES,
} from "../config/notificationTypes";
import { t, normalizeLanguage } from "../utils/i18n";
import {
  buildLessonOccurrences, createDateAtTime, formatLocalDateKey, getOccurrenceDisplayTimes,
  getScheduleTimeZone, scheduleDayAtOffset, timestampToMs,
} from "../utils/scheduleTime";
import { formatDurationLabel, getScheduleDisplayName } from "../utils/scheduleDisplay";
import {
  getDailySummarySettings,
  getHybridSettings,
  getNotificationSchedules,
  isNotificationTypeEnabled,
} from "../utils/notificationPreferences";
import {
  normalizeScheduleReminder,
  normalizeSubjectReminder,
} from "../utils/reminderSettings";
import { lessonReminderContent } from "./lessonReminder";

const NOTIFICATION_SOUND = "planit.wav";
const LOCAL_NOTIFICATION_STORAGE_KEY = "planit_local_notifications_v1";
const LEGACY_LESSON_REMINDER_STORAGE_KEY = "planit_lesson_reminders_v1";
const EXPO_PUSH_SEND_ENDPOINT = "https://exp.host/--/api/v2/push/send";
const EXPO_PUSH_TIMEOUT_MS = 4500;
export const NOTIFICATION_RETENTION_DAYS = 90;
export const NOTIFICATION_INBOX_LIMIT = 100;
const NOTIFICATION_WRITE_BATCH_LIMIT = 450;
const EXPO_PUSH_MESSAGE_BATCH_LIMIT = 100;
const ACTIVE_DEVICE_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;
const ACCOUNT_DEVICES_URL = "planit://settings/devices";
const DAY_MS = 24 * 60 * 60 * 1000;
export const NOTIFICATION_FEED_LOOKBACK_DAYS = 7;
const NOTIFICATION_FEED_STORAGE_KEY = "planit_notification_feed_v1";
const NOTIFICATION_FEED_LIMIT = 200;
const isExpoGo = isRunningInExpoGo();
const Notifications = Platform.OS !== "web" && !isExpoGo
  ? require("expo-notifications")
  : null;
const unsupportedNotificationStatus = isExpoGo
  ? "unsupported_expo_go"
  : "unsupported";
const dateTriggerType = Notifications?.SchedulableTriggerInputTypes?.DATE || "date";

const liveClassModule = !Notifications ? null : Platform.OS === "ios"
  ? requireOptionalNativeModule?.("PlanItWidget")
  : NativeModules?.ScheduleWidget;

function classPushScope(userId) {
  const project = process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;
  if (Platform.OS === "ios" && project && userId && liveClassModule?.configureClassPush) {
    return liveClassModule.accountScope(project, userId);
  }
}

const syncLiveClasses = async (schedules, options, scope) => {
  if (!liveClassModule?.syncLiveClasses) return null;
  if (!schedules?.length) return liveClassModule.syncLiveClasses(null);

  const { buildLivePlan } = require("./liveClass");
  const plan = buildLivePlan(schedules, { ...options, now: new Date(getNowMs(options.now)) });
  return liveClassModule.syncLiveClasses(JSON.stringify({ ...plan, scope, sound: NOTIFICATION_SOUND }));
};

let configuredChannelLanguage = null;
const configuredChannelIds = new Map();
let launchNotificationUrl;
let launchResponseKey = null;
let localNotificationQueue = Promise.resolve();
let classPushRevision = 0;
let pendingUnregistration = null;
let notificationFeed = null;
let pendingFeedClears = 0;
const notificationFeedListeners = new Set();

const runLocalNotificationOperation = (operation) => {
  const result = localNotificationQueue.then(operation);
  localNotificationQueue = result.catch(() => {});
  return result;
};

const isCurrentAccount = (userId) => !!auth.currentUser?.emailVerified && userId === auth.currentUser.uid;
const belongsToCurrentAccount = (data) => {
  if (!data) return true;
  if (data.type === NOTIFICATION_TYPES.ACCOUNT_LOGIN || data.type === NOTIFICATION_TYPES.SCHEDULE_ACCESS
    || data.type === NOTIFICATION_TYPES.ORBIT_GIFT || data.userId) return isCurrentAccount(data.userId);
  return true;
};

if (Notifications?.setNotificationHandler) {
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const data = notification.request.content.data;
      const visible = data?.type !== 'widget_schedule_changed' && data?.type !== 'schedule_sync'
        && data?.type !== 'account_login_sync' && data?.type !== 'schedule_access_sync'
        && data?.type !== 'orbit_gift_sync' && belongsToCurrentAccount(data);
      return {
        shouldShowBanner: visible,
        shouldShowList: visible,
        shouldPlaySound: visible,
        shouldSetBadge: false,
      };
    },
  });
}

const notificationsCollection = (userId) => collection(db, "users", userId, "notifications");
const devicesCollection = (userId) => collection(db, "users", userId, "devices");

const nowTimestamp = () => Timestamp.now();
const notificationWriteTimestamp = (localTimestamp) => (
  typeof serverTimestamp === "function" ? serverTimestamp() : localTimestamp ?? nowTimestamp()
);
const boundedText = (value, fallback, maxLength) => {
  const normalized = typeof value === "string" && value.trim() ? value.trim() : fallback;
  return String(normalized || "").slice(0, maxLength);
};

const isActiveDevice = (device = {}, now = Date.now()) => {
  if (device.status !== "active") return false;
  const lastSeenAt = timestampToMs(device.lastSeenAt)
    || timestampToMs(device.lastLogin)
    || 0;
  return lastSeenAt <= 0 || now - lastSeenAt < ACTIVE_DEVICE_MAX_AGE_MS;
};

const withTimeout = (promise, timeoutMs, label) => {
  let timeoutId;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(`${label}_timeout`)), timeoutMs);
  });

  return Promise.race([promise, timeoutPromise])
    .finally(() => clearTimeout(timeoutId));
};

const getPermissionGranted = (settings) => (
  !!settings?.granted
  || (settings?.ios?.status != null && (
    settings.ios.status === Notifications?.IosAuthorizationStatus?.PROVISIONAL
    || settings.ios.status === Notifications?.IosAuthorizationStatus?.AUTHORIZED
  ))
);

const toPermissionState = (settings) => {
  if (getPermissionGranted(settings)) return { status: "granted", canAskAgain: true };
  return {
    status: settings?.status === "undetermined" ? "undetermined" : "denied",
    canAskAgain: settings?.canAskAgain !== false,
  };
};

const requestNativePermissions = () => (
  Platform.OS === "ios"
    ? Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowBadge: false, allowSound: true },
    })
    : Notifications.requestPermissionsAsync()
);

// "unsupported" means the platform cannot show PlanIt notifications here (web, Expo Go).
export const getNotificationPermission = async () => {
  if (!Notifications) return { status: "unsupported", canAskAgain: false };
  return toPermissionState(await Notifications.getPermissionsAsync());
};

export const requestNotificationPermission = async () => {
  if (!Notifications) return { status: "unsupported", canAskAgain: false };
  const current = await Notifications.getPermissionsAsync();
  if (getPermissionGranted(current)) return toPermissionState(current);
  return toPermissionState(await requestNativePermissions());
};

const ensureNativeNotificationPermissions = async ({ request = false } = {}) => {
  if (Platform.OS === "web") {
    return { granted: true, status: "unsupported" };
  }
  if (!Notifications) {
    return { granted: false, status: unsupportedNotificationStatus };
  }

  try {
    const current = await Notifications.getPermissionsAsync();
    if (getPermissionGranted(current)) {
      return { granted: true, status: current.status };
    }

    if (!request) {
      return { granted: false, status: current.status };
    }

    const next = await requestNativePermissions();
    return { granted: getPermissionGranted(next), status: next.status };
  } catch (error) {
    return { granted: false, status: "error", error };
  }
};

export const getCurrentDevicePushRegistration = async ({ request = false, devicePushToken, isCurrent } = {}) => {
  if (Platform.OS === "web" || !Notifications) return null;

  const permission = await ensureNativeNotificationPermissions({ request });
  const registration = {
    pushPermissionStatus: permission.status || "unknown",
    pushTokenPlatform: Platform.OS,
    pushTokenUpdatedAt: serverTimestamp(),
  };

  if (!permission.granted) {
    return {
      ...registration,
      expoPushToken: null,
    };
  }

  try {
    if (pendingUnregistration) {
      await withTimeout(pendingUnregistration, EXPO_PUSH_TIMEOUT_MS, "push_unregister");
      devicePushToken = undefined;
    }
    if (isCurrent && !isCurrent()) return null;
    const projectId = getExpoProjectId();
    const token = await withTimeout(
      Notifications.getExpoPushTokenAsync({ projectId, devicePushToken }),
      EXPO_PUSH_TIMEOUT_MS,
      "expo_push_token"
    );

    return {
      ...registration,
      expoPushToken: token?.data || null,
      pushTokenError: deleteField(),
    };
  } catch (error) {
    return {
      ...registration,
      expoPushToken: null,
      pushTokenError: boundedText(error?.code || error?.message, "token_error", 160),
    };
  }
};

export const syncDevicePushRegistration = async (userId, deviceId, options = {}) => {
  const user = auth.currentUser;
  const isCurrent = () => auth.currentUser === user && (options.isCurrent?.() ?? true);
  if (!isCurrentAccount(userId) || !deviceId || !isCurrent()) return null;

  const deviceRef = doc(db, "users", userId, "devices", deviceId);
  const registration = await getCurrentDevicePushRegistration(options);
  if (!registration || !isCurrent()) return null;

  return runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(deviceRef);
    if (!isCurrent()) return null;
    if (!snapshot.exists() || !isActiveDevice(snapshot.data())) {
      const error = new Error("Cannot register push notifications for an inactive device.");
      error.code = "device/revoked";
      throw error;
    }
    transaction.update(deviceRef, registration);
    return registration;
  });
};

// Channels are created up front so each type is listed in the system settings before it first fires.
const ensureAndroidChannels = async (lang) => {
  if (Platform.OS !== "android" || !Notifications) return;

  const language = normalizeLanguage(lang);
  if (configuredChannelLanguage === language) return;

  await Promise.all(Object.entries(NOTIFICATION_TYPE_CONFIG).map(async ([type, { channel }]) => {
    const importance = Notifications.AndroidImportance[channel.importance];
    const silent = channel.silent === true;
    if (channel.retiredId) await Notifications.deleteNotificationChannelAsync(channel.retiredId);
    const name = t(channel.nameKey, language);
    // Android freezes channel sounds at creation. Keep customized and muted channels in use.
    const previous = channel.legacyId && await Notifications.getNotificationChannelAsync(channel.legacyId);
    const customized = previous && (previous.sound !== "default" || previous.importance !== importance
      || !previous.enableVibrate || previous.bypassDnd);
    if (customized) {
      // Updating the existing channel name keeps its system-managed settings.
      if (previous.name !== name) {
        await Notifications.setNotificationChannelAsync(channel.legacyId, {
          name, importance: previous.importance, description: previous.description,
        });
      }
      configuredChannelIds.set(type, channel.legacyId);
      return;
    }
    await Notifications.setNotificationChannelAsync(channel.id, {
      name,
      importance,
      sound: silent ? null : NOTIFICATION_SOUND,
      enableVibrate: !silent,
      vibrationPattern: silent ? null : [0, 250, 250, 250],
    });
    configuredChannelIds.set(type, channel.id);
  }));
  configuredChannelLanguage = language;
};

const getChannelId = (type) => configuredChannelIds.get(type) || NOTIFICATION_TYPE_CONFIG[type]?.channel.id;

const dispatchLocalNotification = (request, userId) => Notifications.scheduleNotificationAsync({
  identifier: request.identifier,
  content: {
    ...request.content,
    sound: NOTIFICATION_SOUND,
    data: { type: request.type, ...request.content.data, ...(userId && { userId }) },
  },
  trigger: Platform.OS === "android"
    ? { ...request.trigger, channelId: getChannelId(request.type) }
    : request.trigger,
});

// The two interval alerts belong to the timer, independent of schedule refreshes.
export const syncFocusNotifications = (run, lang) => runLocalNotificationOperation(async () => {
  if (!Notifications) return "unsupported";
  const cancel = () => cancelNotificationIds(["focus-work", "focus-rest"]);
  if (!run || run.pausedAt || run.end <= Date.now()) {
    const results = await Promise.allSettled([cancel(), liveClassModule?.syncFocus?.(null)]);
    const failure = results.find(result => result.status === "rejected");
    if (failure) throw failure.reason;
    return "idle";
  }
  await cancel();
  await ensureAndroidChannels(lang);
  const permission = await getNotificationPermission();
  const content = {
    start: run.start, workEnd: run.workEnd, end: run.end,
    channel: getChannelId(NOTIFICATION_TYPES.TASK_REMINDER),
    work: t("study.focus", lang), rest: t("study.rest", lang),
    finished: t("study.rest_done", lang),
  };
  if (liveClassModule?.syncFocus) {
    // Live Activities can remain available when ordinary alerts are disabled, and vice versa.
    await liveClassModule.syncFocus(JSON.stringify(content)).catch(error => {
      console.warn("Focus indicator unavailable", error?.code || error?.message);
    });
  }
  if (permission.status !== "granted") return permission.status;
  try {
    for (const [id, time, title] of [
      ["focus-work", run.workEnd, t("study.work_done", lang)],
      ["focus-rest", run.end, t("study.rest_done", lang)],
    ]) {
      if (time <= Date.now()) continue;
      await Notifications.scheduleNotificationAsync({
        identifier: id,
        content: { title, sound: NOTIFICATION_SOUND, data: { type: "focus", url: "planit://tasks?focus=1" } },
        trigger: { type: dateTriggerType, date: new Date(time),
          ...(Platform.OS === "android" && { channelId: content.channel }) },
      });
    }
  } catch (error) {
    // The foreground fallback handles both intervals if the OS accepted only one.
    await cancel();
    throw error;
  }
  return permission.status;
});

const getNotificationResponseUrl = (response) => {
  if (
    response?.actionIdentifier
    && response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER
  ) {
    return null;
  }
  const data = response?.notification?.request?.content?.data;
  if (!belongsToCurrentAccount(data)) return null;
  const url = data?.url;
  return typeof url === "string" && url.startsWith("planit://") ? url : null;
};

const getNotificationResponseKey = (response) => (
  `${response?.notification?.request?.identifier}:${response?.notification?.date}`
);

// Read once per process: the native response outlives the launch it belongs to.
export const getLaunchNotificationUrl = () => {
  if (launchNotificationUrl !== undefined) return launchNotificationUrl;
  const response = Notifications?.getLastNotificationResponse?.() || null;
  launchNotificationUrl = getNotificationResponseUrl(response);
  if (launchNotificationUrl) {
    launchResponseKey = getNotificationResponseKey(response);
    Notifications.clearLastNotificationResponse?.();
  }
  return launchNotificationUrl;
};

// A cold start through a tap is also reported to new listeners; the launch URL already covers it.
export const subscribeToNotificationUrls = (listener) => {
  if (!Notifications) return () => {};

  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    const url = getNotificationResponseUrl(response);
    if (url && getNotificationResponseKey(response) !== launchResponseKey) listener(url);
  });
  return () => subscription.remove();
};

const parseRecords = (raw) => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.schedules && typeof parsed.schedules === "object" && !Array.isArray(parsed.schedules)) {
      return { schedules: parsed.schedules, sync: parsed.sync };
    }
  } catch (error) {}
  return null;
};

const readLocalNotificationState = async () => (
  parseRecords(await AsyncStorage.getItem(LOCAL_NOTIFICATION_STORAGE_KEY))
  || parseRecords(await AsyncStorage.getItem(LEGACY_LESSON_REMINDER_STORAGE_KEY))
  || { schedules: {} }
);

export const readReminderSync = async () => (await readLocalNotificationState()).sync;

const configureReminderRefresh = async (sync) => {
  if (!Notifications || !requireOptionalNativeModule?.('ExpoBackgroundTask')) return;
  const sub = sync?.subscription;
  const enabled = !!sub && !sync.removed && (sub.lessons || sub.live || sub.summary || sub.tasks);
  await require('../widgets/widgetPushTask').setReminderRefreshEnabled(enabled);
};

const writeLocalNotificationState = async (state) => {
  await AsyncStorage.setItem(
    LOCAL_NOTIFICATION_STORAGE_KEY,
    JSON.stringify({
      schedules: state.schedules || {},
      sync: state.sync,
      updatedAt: Date.now(),
    })
  );
  await configureReminderRefresh(state.sync);
};

const getTrackedRecords = (state, scheduleId) => (
  (Array.isArray(state.schedules?.[scheduleId]) ? state.schedules[scheduleId] : [])
    .map((record) => (typeof record === "string" ? { id: record } : record))
    .filter((record) => record?.id)
);

// The app can be terminated between scheduling with the OS and saving the index.
const getPendingScheduleNotifications = async (scheduleId) => {
  if (!Notifications) return [];
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  return scheduled.filter((notification) => (
    LOCAL_NOTIFICATION_TYPES.includes(notification.content?.data?.type)
    && (!scheduleId || notification.content?.data?.scheduleId === scheduleId)
  ));
};

const cancelNotificationIds = async (ids) => {
  if (!Notifications || ids.length === 0) return;
  const results = await Promise.allSettled(
    ids.map((id) => Notifications.cancelScheduledNotificationAsync(id))
  );
  const failure = results.find((result) => result.status === "rejected");
  if (failure) throw failure.reason;
};

export const clearAllLocalNotifications = ({ unregisterPush = false } = {}) => {
  launchNotificationUrl = null;
  // Start before any queued local work so a fast sign-in cannot lose its new token.
  if (unregisterPush && !pendingUnregistration && !auth.currentUser?.emailVerified
    && Notifications?.unregisterForNotificationsAsync) {
    pendingUnregistration = Notifications.unregisterForNotificationsAsync()
      .catch(error => console.warn("Push unregistration failed", error?.code || error?.name))
      .finally(() => { pendingUnregistration = null; });
  }
  pendingFeedClears += 1;
  publishNotificationFeed(emptyNotificationFeed());
  return runLocalNotificationOperation(async () => {
    const failures = [];

    try {
      if (Notifications) {
        classPushRevision++;
        const notificationResults = await Promise.allSettled([
          syncLiveClasses(null),
          liveClassModule?.syncFocus?.(null),
          configureReminderRefresh(null),
          Notifications.cancelAllScheduledNotificationsAsync(),
          Notifications.dismissAllNotificationsAsync(),
          Promise.resolve().then(() => Notifications.clearLastNotificationResponse?.()),
        ]);
        notificationResults.forEach((result) => {
          if (result.status === "rejected") failures.push(result.reason);
        });
      }

      await AsyncStorage.multiRemove([
        LOCAL_NOTIFICATION_STORAGE_KEY,
        LEGACY_LESSON_REMINDER_STORAGE_KEY,
        NOTIFICATION_FEED_STORAGE_KEY,
      ]);
    } catch (error) {
      failures.push(error);
    } finally {
      pendingFeedClears -= 1;
      publishNotificationFeed(emptyNotificationFeed());
    }

    if (failures.length > 0) {
      const error = new Error("Local notification cleanup failed.");
      error.code = "account-deletion/local-notification-cleanup-failed";
      error.cause = failures[0];
      throw error;
    }
  });
};

const getExpoProjectId = () => (
  Constants.easConfig?.projectId
  || Constants.expoConfig?.extra?.eas?.projectId
  || null
);

const isExpoPushToken = (token) => (
  typeof token === "string"
  && /^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$/.test(token)
);

export function buildAccessRequestContent(notification, lang) {
  const schedule = notification.scheduleName || t("share.open_title", lang);
  const name = [notification.displayName, notification.publicId].filter(Boolean).join(" · ");
  if (notification.edit === true) {
    if (notification.decision === "declined" || notification.decision === "revoked") return {
      title: t(notification.decision === "declined" ? "share.collaboration.events.denyEdit" : "share.collaboration.events.revokeEdit", lang),
      body: t("settings.notifications.edit_view_only_message", lang, { schedule }),
    };
    if (notification.decision === "approved") return {
      title: t("share.collaboration.events.grantEdit", lang),
      body: t("settings.notifications.edit_approved_message", lang, { schedule }),
    };
    return {
      title: t("share.collaboration.events.requestEdit", lang),
      body: t("settings.notifications.edit_request_message", lang, { name, schedule }),
    };
  }
  if (notification.decision === "approved") return {
    title: t("settings.notifications.access_approved", lang),
    body: t("settings.notifications.access_approved_message", lang, { schedule }),
  };
  if (notification.decision === "declined") return {
    title: t("settings.notifications.access_declined", lang),
    body: t("settings.notifications.access_declined_message", lang, { code: notification.code.slice(-6) }),
  };
  return {
    title: t("settings.notifications.types.schedule_access.title", lang),
    body: t("settings.notifications.access_request_message", lang, { name, schedule }),
  };
}

const buildAccountLoginContent = (notification = {}, lang = "en") => {
  const deviceName = notification.deviceName || t("settings.device_screen.unknown_device", lang);
  return {
    title: t("settings.notifications.types.account_login.title", lang),
    body: t("settings.notifications.account_login_message", lang, { deviceName }),
  };
};

const sendExpoPushMessages = async (messages) => {
  const validMessages = (Array.isArray(messages) ? messages : [messages]).filter(Boolean);
  if (validMessages.length === 0) return { sent: 0, tickets: [] };

  const tickets = [];
  for (let offset = 0; offset < validMessages.length; offset += EXPO_PUSH_MESSAGE_BATCH_LIMIT) {
    const messageBatch = validMessages.slice(offset, offset + EXPO_PUSH_MESSAGE_BATCH_LIMIT);
    const response = await withTimeout(
      fetch(EXPO_PUSH_SEND_ENDPOINT, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(messageBatch.length === 1 ? messageBatch[0] : messageBatch),
      }),
      EXPO_PUSH_TIMEOUT_MS,
      "expo_push_send"
    );

    if (!response.ok) {
      throw new Error(`expo_push_send_failed:${response.status}`);
    }

    const payload = await response.json().catch(() => ({}));
    const batchTickets = Array.isArray(payload?.data)
      ? payload.data
      : payload?.data
        ? [payload.data]
        : [];
    tickets.push(...batchTickets);
  }

  return { sent: validMessages.length, tickets };
};

const getSubjectName = (occurrence, lang) => occurrence.subject?.name || t("common.class", lang);

const createLocalRequest = (type, identifier, fireAt, content, scheduleName) => {
  if (scheduleName) {
    content.body = [content.body, scheduleName].join(" · ");
    content.data.scheduleName = scheduleName;
  }
  const fireAtIso = fireAt.toISOString();
  return {
    type,
    identifier,
    content,
    trigger: { type: dateTriggerType, date: fireAt },
    // Any change to what the user would see forces the OS notification to be replaced.
    key: JSON.stringify([
      content.title, content.body, fireAtIso, content.data.url || null,
      NOTIFICATION_SOUND, content.interruptionLevel,
    ]),
    fireAt: fireAtIso,
  };
};

const buildClassRequests = (schedule, options, { lessons: includeLessons, summary, pendingReminders }) => {
  if (!schedule?.id || (!includeLessons && !summary)) return [];

  const {
    now = new Date(),
    lang = "en",
    horizonDays = LOCAL_NOTIFICATION_HORIZON_DAYS,
    notificationPreferences,
  } = options;
  const nowDate = new Date(now);
  const nowMs = Number.isNaN(nowDate.getTime()) ? Date.now() : nowDate.getTime();
  const from = new Date(nowMs);
  const daily = summary && getDailySummarySettings(notificationPreferences);
  const dayOffset = daily?.day === DAILY_SUMMARY_DAYS.TOMORROW ? 1 : 0;
  const occurrences = buildLessonOccurrences(schedule, {
    from,
    horizonDays: dayOffset ? horizonDays + dayOffset : horizonDays,
    includePast: summary,
  });
  if (!occurrences.length) return [];

  // Tomorrow's overview needs one more calendar day than the reminders.
  const reminderEnd = includeLessons && dayOffset ? scheduleDayAtOffset(from, Math.ceil(horizonDays)) : null;
  const clock = getTimeFormat(options.is24Hour);
  const requests = [];
  const scheduleReminder = includeLessons && normalizeScheduleReminder(schedule.reminder, notificationPreferences);
  const lessonsByDay = summary ? new Map() : null;
  for (const occurrence of occurrences) {
    if (lessonsByDay) {
      const date = occurrence.date.getTime();
      if (!lessonsByDay.has(date)) lessonsByDay.set(date, []);
      lessonsByDay.get(date).push(occurrence);
    }
    if (!includeLessons || (reminderEnd && occurrence.date >= reminderEnd)) continue;
    const reminder = normalizeSubjectReminder(occurrence.subject?.reminder) || scheduleReminder;
    if (!reminder.enabled) continue;

    const fireAt = new Date(occurrence.startAt.getTime() - reminder.minutesBefore * 60 * 1000);
    if (fireAt.getTime() <= nowMs) continue;

    const create = () => {
      const { identifier, content } = lessonReminderContent(schedule.id, occurrence, reminder, clock, lang);
      return createLocalRequest(NOTIFICATION_TYPES.LESSON_REMINDER, identifier, fireAt, content, options.scheduleName);
    };
    if (pendingReminders) pendingReminders.push({ fireAt, create });
    else requests.push(create());
  }

  if (!lessonsByDay) return requests;
  const titleKey = dayOffset ? "schedule.reminders.summary_tomorrow" : "schedule.reminders.summary_today";
  lessonsByDay.forEach((lessons) => {
    const first = lessons[0];
    const fireAt = createDateAtTime(scheduleDayAtOffset(first.date, -dayOffset), daily.time);
    if (!fireAt || fireAt.getTime() <= nowMs) return;
    const dateKey = formatLocalDateKey(first.date);
    const last = lessons.reduce((latest, lesson) => (
      (lesson.endAt || lesson.startAt) > (latest.endAt || latest.startAt) ? lesson : latest
    ));
    const lastTime = getOccurrenceDisplayTimes(last);
    const summaryFacts = {
      start: getOccurrenceDisplayTimes(first).start,
      end: lastTime.end || lastTime.start,
      subject: getSubjectName(first, lang),
    };

    requests.push(createLocalRequest(
      NOTIFICATION_TYPES.DAILY_SUMMARY,
      `daily-summary-${encodeURIComponent(schedule.id)}-${dateKey}`,
      fireAt,
      {
        title: t(titleKey, lang, { count: lessons.length }),
        body: t("schedule.reminders.summary_body", lang, {
          ...summaryFacts, start: clock.time(summaryFacts.start), end: clock.time(summaryFacts.end),
        }),
        data: { scheduleId: schedule.id, date: dateKey, count: lessons.length, ...summaryFacts },
      },
      options.scheduleName,
    ));
  });

  return requests;
};

export const buildLessonReminderRequests = (schedule, options = {}) => (
  buildClassRequests(schedule, options, { lessons: true, summary: false })
);

export const buildDailySummaryRequests = (schedule, options = {}) => (
  buildClassRequests(schedule, options, { lessons: false, summary: true })
);

export const buildPlannerRequests = (schedules, options = {}) => {
  const plan = orbitEnabled && options.weeklyPlan;
  if (plan?.options?.remind !== true) return [];
  const { getStudyBlocks } = require("../utils/weeklyPlanner");
  const now = getNowMs(options.now);
  const lang = options.lang || "en";
  const title = t("weekly_planner.reminder_title", lang);
  return schedules.filter(schedule => !schedule.isDeleted).flatMap(schedule => getStudyBlocks(schedule, plan)
    .filter(block => block.start > now)
    .map(({ task, start, end }) => {
      const body = boundedText(task.text, t("tasks.empty_text", lang), 140);
      const data = { scheduleId: schedule.id, taskId: task.id, title, body, start, end, url: "planit://tasks" };
      return createLocalRequest(NOTIFICATION_TYPES.TASK_REMINDER,
        `planned-work-${encodeURIComponent(schedule.id)}-${start}`, new Date(start), { title, body, data });
    }));
};

const buildTaskReminderRequests = (schedule, options) => {
  if (!schedule.tasks?.some(task => task?.reminderMinutes?.length)) return [];
  const { getTaskDeadline } = require("../utils/taskViewFilter");
  const { createTaskLessonRefresher } = require("../utils/taskLessonLinking");
  const { REMINDER_MINUTES } = require("../utils/taskDetails");
  const refresh = createTaskLessonRefresher(schedule);
  const now = getNowMs(options.now);
  const horizon = now + (options.horizonDays ?? LOCAL_NOTIFICATION_HORIZON_DAYS) * DAY_MS;
  const lang = options.lang || "en";
  const requests = [];
  for (const task of schedule.tasks) {
    if (!task?.id || task.completed || task.isDeleted || !Array.isArray(task.reminderMinutes)) continue;
    const deadline = getTaskDeadline(refresh(task));
    for (const minutes of REMINDER_MINUTES) {
      if (!task.reminderMinutes.includes(minutes) || (!orbitEnabled && minutes !== task.reminderMinutes[0])) continue;
      const fireAt = deadline - minutes * 60000;
      if (fireAt <= now || fireAt > horizon) continue;
      const title = t("study.deadline", lang, { duration: formatDurationLabel(minutes, lang) });
      const body = boundedText(task.text, "", 140);
      const data = { title, body, scheduleId: schedule.id, taskId: task.id, url: "planit://tasks" };
      requests.push(createLocalRequest(
        NOTIFICATION_TYPES.TASK_REMINDER,
        `task-${encodeURIComponent(JSON.stringify([schedule.id, task.id]))}-${fireAt}`,
        new Date(fireAt), { title, body, data }, options.scheduleName,
      ));
    }
  }
  return requests;
};

const buildRequests = (schedules, options, hybrid) => {
  const preferences = options.notificationPreferences;
  const lessons = isNotificationTypeEnabled(preferences, NOTIFICATION_TYPES.LESSON_REMINDER);
  const summary = isNotificationTypeEnabled(preferences, NOTIFICATION_TYPES.DAILY_SUMMARY);
  const tasks = isNotificationTypeEnabled(preferences, NOTIFICATION_TYPES.TASK_REMINDER);
  const limit = options.maxNotifications ?? MAX_LOCAL_NOTIFICATIONS;
  if (limit === 0) return { candidates: [], limit };
  const pendingReminders = [];
  const requests = [];
  if (tasks) {
    requests.push(...buildPlannerRequests(options.schedules || schedules, options));
  }
  for (const item of schedules) {
    const scoped = hybrid.enabled ? { ...options, scheduleName: getScheduleDisplayName(item, options.lang) } : options;
    requests.push(...buildClassRequests(item, scoped, { lessons, summary, pendingReminders }));
    if (tasks) {
      requests.push(...buildTaskReminderRequests(item, scoped));
    }
  }

  // Format only the earliest reminders, including every tie for the final identifier sort.
  let cutoff;
  if (pendingReminders.length > limit) {
    pendingReminders.sort((a, b) => a.fireAt - b.fireAt);
    cutoff = pendingReminders[limit - 1]?.fireAt;
  }
  for (const item of pendingReminders) {
    if (cutoff && item.fireAt > cutoff) break;
    requests.push(item.create());
  }
  requests.sort((left, right) => left.trigger.date - right.trigger.date || left.identifier.localeCompare(right.identifier));
  return { candidates: requests, limit };
};

export const buildScheduleNotificationRequests = (schedule, options = {}) => {
  const schedules = getNotificationSchedules(schedule, options.schedules || [schedule], options.notificationPreferences);
  const { candidates, limit } = buildRequests(schedules, options, getHybridSettings(options.notificationPreferences));
  return candidates.slice(0, limit);
};

// Moving west can put an overview back in the future. The local inbox records due times,
// so only skip a repeat if the OS confirms it was shown to this account.
const excludePresentedSummaries = async (candidates, delivered, userId) => {
  if (!userId || !delivered.length || !Notifications?.getPresentedNotificationsAsync) return candidates;
  const past = new Set(delivered.filter(item => item.type === NOTIFICATION_TYPES.DAILY_SUMMARY).map(item => item.id));
  if (!past.size || !candidates.some(item => past.has(item.identifier))) return candidates;

  let presented;
  try {
    presented = await Notifications.getPresentedNotificationsAsync();
  } catch {
    return candidates;
  }
  const shown = new Set();
  for (const { request } of presented) {
    const data = request.content?.data;
    if (data?.type === NOTIFICATION_TYPES.DAILY_SUMMARY && data.userId === userId && past.has(request.identifier)) {
      shown.add(request.identifier);
    }
  }
  return shown.size ? candidates.filter(item => !shown.has(item.identifier)) : candidates;
};

const emptyNotificationFeed = () => ({ upcoming: [], delivered: [] });

const readNotificationFeed = async () => {
  if (notificationFeed) return notificationFeed;
  try {
    const parsed = JSON.parse(await AsyncStorage.getItem(NOTIFICATION_FEED_STORAGE_KEY));
    notificationFeed = {
      upcoming: Array.isArray(parsed?.upcoming) ? parsed.upcoming : [],
      delivered: Array.isArray(parsed?.delivered) ? parsed.delivered : [],
      ...(parsed?.announcementReads && { announcementReads: parsed.announcementReads }),
    };
  } catch (error) {
    notificationFeed = emptyNotificationFeed();
  }
  return notificationFeed;
};

const publishNotificationFeed = (feed) => {
  notificationFeed = feed;
  // Operations ahead of a queued clear can still finish writing the previous account's feed.
  const visibleFeed = pendingFeedClears ? emptyNotificationFeed() : feed;
  notificationFeedListeners.forEach((listener) => listener(visibleFeed));
};

const writeNotificationFeed = async (feed) => {
  publishNotificationFeed(feed);
  await AsyncStorage.setItem(NOTIFICATION_FEED_STORAGE_KEY, JSON.stringify(feed));
};

// An upcoming notification enters the center only once its time comes, exactly as it was scheduled; later edits of
// the schedule never rewrite or invent the past. Old entries fall off after the lookback.
const deliverDueNotifications = (feed, nowMs) => {
  const known = new Set(feed.delivered.map((item) => item.id));
  const due = feed.upcoming
    .filter((item) => item.createdAt <= nowMs && !known.has(item.id))
    .map((item) => ({ ...item, readAt: null }));
  const oldest = nowMs - NOTIFICATION_FEED_LOOKBACK_DAYS * DAY_MS;
  return {
    ...feed,
    upcoming: feed.upcoming.filter((item) => item.createdAt > nowMs),
    delivered: [...due, ...feed.delivered]
      .filter((item) => item.createdAt > oldest)
      .sort((left, right) => right.createdAt - left.createdAt)
      .slice(0, NOTIFICATION_FEED_LIMIT),
  };
};

const toFeedItem = (request) => ({
  id: request.identifier,
  type: request.type,
  createdAt: request.trigger.date.getTime(),
  data: request.content.data,
});

const getNowMs = (now) => {
  const ms = new Date(now ?? Date.now()).getTime();
  return Number.isNaN(ms) ? Date.now() : ms;
};

// The schedule notifications the notification center lists, kept on this device: `delivered` is history,
// `upcoming` holds what the selected schedules will announce next.
export const subscribeToNotificationFeed = (listener) => {
  let active = true;
  notificationFeedListeners.add(listener);
  runLocalNotificationOperation(async () => {
    if (!active || pendingFeedClears) return;
    const feed = await readNotificationFeed();
    if (active && !pendingFeedClears) listener(feed);
  }).catch(console.error);
  return () => {
    active = false;
    notificationFeedListeners.delete(listener);
  };
};

export const refreshNotificationFeed = ({ now } = {}) => runLocalNotificationOperation(async () => {
  const feed = await readNotificationFeed();
  const next = deliverDueNotifications(feed, getNowMs(now));
  if (next.upcoming.length !== feed.upcoming.length || next.delivered.length !== feed.delivered.length) {
    await writeNotificationFeed(next);
  }
  return next;
});

export const markLocalNotificationsRead = (ids, announcementIds = []) => runLocalNotificationOperation(async () => {
  const readAt = Date.now();
  const feed = await readNotificationFeed();
  const reads = { ...feed.announcementReads };
  for (const id of announcementIds) reads[id] = readAt;
  await writeNotificationFeed({
    ...feed,
    ...(announcementIds.length && { announcementReads: Object.fromEntries(Object.entries(reads).slice(-NOTIFICATION_INBOX_LIMIT)) }),
    delivered: feed.delivered.map((item) => (ids.includes(item.id) && !item.readAt ? { ...item, readAt } : item)),
  });
});

const cancelScheduleNotificationsNow = async (scheduleId, removed, snapshot) => {
  const [state, feed, pending] = await snapshot;
  const all = !scheduleId;
  const current = deliverDueNotifications(feed, Date.now());
  await writeNotificationFeed({
    ...current,
    upcoming: all ? [] : current.upcoming.filter((item) => item.data?.scheduleId !== scheduleId),
  });

  const ids = [...new Set([
    ...(all ? Object.keys(state.schedules) : [scheduleId]).flatMap(id => getTrackedRecords(state, id).map(record => record.id)),
    ...pending.map((notification) => notification.identifier),
  ])];

  await cancelNotificationIds(ids);
  if (all) state.schedules = {};
  else delete state.schedules[scheduleId];
  if (state.sync && (all || state.sync.subscription?.scheduleId === scheduleId)) {
    if (removed) state.sync.removed = true;
    else delete state.sync;
  }
  await writeLocalNotificationState(state);

  try {
    await AsyncStorage.removeItem(LEGACY_LESSON_REMINDER_STORAGE_KEY);
  } catch (error) {}

  return { canceled: ids.length };
};

export const cancelScheduleNotifications = (scheduleId, { isCurrent, removed } = {}) => (
  runLocalNotificationOperation(async () => {
    if (isCurrent && !await isCurrent()) return { canceled: 0, status: "stale" };
    const snapshot = Promise.all([
      readLocalNotificationState(), readNotificationFeed(), getPendingScheduleNotifications(scheduleId),
    ]);
    if (isCurrent) {
      // Recheck after the reads, but handle their failures independently of live cleanup below.
      await Promise.allSettled([snapshot]);
      if (!await isCurrent()) return { canceled: 0, status: "stale" };
    }
    classPushRevision++;
    const [reminders, live] = await Promise.allSettled([
      cancelScheduleNotificationsNow(scheduleId, removed, snapshot),
      syncLiveClasses(null),
    ]);
    if (reminders.status === "rejected") throw reminders.reason;
    if (live.status === "rejected") throw live.reason;
    return reminders.value;
  })
);

// Brings the OS queue in line with the schedule: unchanged notifications stay, stale ones are
// canceled and only new or edited ones are scheduled, so reminders never disappear mid-sync.
export const reconcileScheduleNotifications = (schedule, options = {}) => runLocalNotificationOperation(async () => {
  if (!schedule?.id) return { scheduled: 0, canceled: 0, status: "missing_schedule" };
  const user = options.userId && auth.currentUser;
  const sessionEnded = () => pendingFeedClears > 0
    || (!!options.userId && (auth.currentUser !== user || !isCurrentAccount(options.userId)));
  if ((options.isCurrent && !await options.isCurrent()) || sessionEnded()) return { status: 'stale' };
  const state = Notifications ? await readLocalNotificationState() : null;
  const hybrid = getHybridSettings(options.notificationPreferences);
  const schedules = getNotificationSchedules(schedule, options.schedules || [schedule], options.notificationPreferences);
  const previous = state?.sync;
  const last = previous?.subscription;
  // A cold start may read an older local draft before the Firestore listener catches up.
  if (options.userId && previous?.userId === options.userId && last && !options.dirty) {
    const stale = schedules.some(item => {
      const version = last.versions?.[item.id] ?? (last.scheduleId === item.id ? last.version : 0);
      return version > (item.version || 0) || (previous.removed && version === item.version)
        || (!options.isCurrent && previous.missingVersions?.[item.id] >= (item.version || 0));
    });
    const missingNewSource = !options.isCurrent && previous.remoteOnlyIds?.some(id =>
      !options.schedules?.some(item => item.id === id));
    if (stale || missingNewSource || last.settingsVersion > (options.settingsVersion || 0)) return { status: "stale" };
  }

  const now = getNowMs(options.now);
  const horizonDays = options.horizonDays ?? LOCAL_NOTIFICATION_HORIZON_DAYS;
  const originalZone = getScheduleTimeZone(now, horizonDays);
  const build = () => buildRequests(schedules, { ...options, now }, hybrid);
  const { candidates, limit } = build();
  const liveEnabled = !!liveClassModule?.syncLiveClasses
    && isNotificationTypeEnabled(options.notificationPreferences, NOTIFICATION_TYPES.LIVE_CLASS);
  // The provider owns the full queue. A single-schedule caller can still update its own records.
  const fullQueue = !!options.schedules || !!options.userId;
  const permission = Notifications && (candidates.length > 0 || liveEnabled || options.userId)
    ? await ensureNativeNotificationPermissions()
    : null;
  let nativeError = permission?.error;
  let pending;
  if (Notifications && !nativeError) {
    try {
      await ensureAndroidChannels(options.lang);
      pending = await getPendingScheduleNotifications(fullQueue ? null : schedule.id);
    } catch (error) {
      nativeError = error;
    }
  }
  const feed = deliverDueNotifications(await readNotificationFeed(), now);
  // Permission and OS reads may outlive a background refresh. Check before changing any plan.
  const currentRequests = async items => {
    const available = permission?.granted && !nativeError && !sessionEnded()
      ? await excludePresentedSummaries(items, feed.delivered, options.userId)
      : items;
    if (options.isCurrent && !await options.isCurrent()) return null;
    return available;
  };
  let available = await currentRequests(candidates);
  if (!available || sessionEnded()) return { status: 'stale' };
  const zone = getScheduleTimeZone(now, horizonDays);
  if (zone !== originalZone) {
    available = await currentRequests(build().candidates);
    if (!available || sessionEnded() || getScheduleTimeZone(now, horizonDays) !== zone) return { status: 'stale' };
  }
  const requests = available.slice(0, limit);
  const nextFeed = {
    ...feed,
    upcoming: requests.map(toFeedItem),
  };
  if (!Notifications || nativeError) {
    await writeNotificationFeed(nextFeed);
    if (nativeError) throw nativeError;
    return { scheduled: 0, canceled: 0, status: unsupportedNotificationStatus };
  }

  const pushRevision = ++classPushRevision;
  let scope;
  let scheduledStart;
  try {
    scope = classPushScope(options.userId);
    // A new activity token must not let the previous cloud plan end a local edit or a different schedule.
    if (scope && previous?.userId === options.userId && last?.live
      && (options.dirty || last.scheduleId !== schedule.id)) {
      await liveClassModule.configureClassPush(scope, schedule.id, options.lang || "en", options.is24Hour !== false, false);
    }
    scheduledStart = await syncLiveClasses(permission?.granted && liveEnabled ? schedules : null, options, scope);
  } catch (error) {
    console.warn('Live class scheduling failed', error?.code || error?.name);
  }

  // A scheduled iOS Live Activity includes a mandatory start alert. Keep advance reminders.
  const desired = permission?.granted ? requests.filter(({ content, fireAt }) => (
    !scheduledStart || content.data.url !== scheduledStart || content.data.startAt !== fireAt
  )) : [];
  const trackedIds = fullQueue ? Object.keys(state.schedules) : [schedule.id];
  const trackedKeys = new Map(trackedIds.flatMap(id => getTrackedRecords(state, id).map(record => [record.id, record.key])));
  const pendingIds = new Set(pending.map(notification => notification.identifier));
  const deliveryKey = (request) => (options.userId || "")
    + (Platform.OS === "android" ? getChannelId(request.type) : "") + request.key;
  const isCurrent = (request) => (
    pendingIds.has(request.identifier) && trackedKeys.get(request.identifier) === deliveryKey(request)
  );
  const keptIds = new Set(desired.filter(isCurrent).map((request) => request.identifier));
  const staleIds = [...new Set([...trackedKeys.keys(), ...pendingIds])]
    .filter((id) => !keptIds.has(id));

  if (sessionEnded()) return { status: 'stale' };
  await cancelNotificationIds(staleIds);

  const records = new Map();
  let complete = true;
  const addedIds = [];
  for (const request of desired) {
    if (sessionEnded()) break;
    if (!keptIds.has(request.identifier)) {
      // Keep imminent alarms in the OS queue. Only check for elapsed time before adding a new one.
      if (request.trigger.date.getTime() <= getNowMs(options.now)) continue;
      try {
        await dispatchLocalNotification(request, options.userId);
        addedIds.push(request.identifier);
      } catch (error) {
        complete = false;
        continue;
      }
    }
    const id = request.content.data.scheduleId;
    if (!records.has(id)) records.set(id, []);
    records.get(id).push({
      id: request.identifier,
      type: request.type,
      key: deliveryKey(request),
      fireAt: request.fireAt,
    });
  }

  if (sessionEnded()) {
    await cancelNotificationIds(addedIds);
    return { status: 'stale' };
  }
  const enabled = type => !!permission?.granted && isNotificationTypeEnabled(options.notificationPreferences, type);
  const scheduled = keptIds.size + addedIds.length;
  const versions = hybrid.enabled ? Object.fromEntries([
    ...(hybrid.mode === "selected" ? hybrid.scheduleIds.map(id => [id, 0]) : []),
    ...schedules.map(item => [item.id, Number(item.version) || 0]),
  ]) : null;
  const sync = options.userId ? {
    incomplete: !complete,
    missingVersions: options.missingVersions, remoteOnlyIds: options.remoteOnlyIds,
    userId: options.userId, lang: options.lang, is24Hour: options.is24Hour, dirty: !!options.dirty,
    subscription: {
      scheduleId: schedule.id, version: versions ? versions[schedule.id] || 0 : Number(schedule.version) || 0,
      ...(versions && { versions, allSchedules: hybrid.mode === "all" }),
      settingsVersion: options.settingsVersion || 0,
      lessons: enabled(NOTIFICATION_TYPES.LESSON_REMINDER), summary: enabled(NOTIFICATION_TYPES.DAILY_SUMMARY),
      tasks: enabled(NOTIFICATION_TYPES.TASK_REMINDER),
      live: !!permission?.granted && liveEnabled,
    },
  } : undefined;
  try {
    await writeNotificationFeed(nextFeed);
    for (const id of trackedIds) delete state.schedules[id];
    await writeLocalNotificationState({ schedules: { ...state.schedules, ...Object.fromEntries(records) }, sync });
  } catch (error) {
    await Promise.allSettled(addedIds.map((id) => Notifications.cancelScheduledNotificationAsync(id)));
    throw error;
  }

  if (sync && !sync.dirty && complete && options.online !== false) {
    const { syncScheduleSubscription } = require('../utils/deviceService');
    const registration = syncScheduleSubscription(sync.userId, sync.subscription)
      .then(async () => {
        if (scope) {
          // A slow Firestore acknowledgement can arrive after a switch or sign-out.
          const latest = await readReminderSync();
          if (pushRevision !== classPushRevision || !isCurrentAccount(sync.userId) || latest?.userId !== sync.userId || latest.dirty
            || JSON.stringify(latest.subscription) !== JSON.stringify(sync.subscription)) return;
          return liveClassModule.configureClassPush(scope, schedule.id, sync.lang || "en",
            sync.is24Hour !== false, sync.subscription.live);
        }
      })
      .catch(error => console.warn('Schedule subscription failed', error?.code || error?.message));
    if (options.isCurrent) {
      // Bound the background task, while still allowing a late write to register ActivityKit.
      await withTimeout(registration, 4000, 'schedule_sync')
        .catch(() => console.warn('Schedule registration still pending'));
    }
  }
  const status = !complete ? "failed" : scheduled > 0 || scheduledStart
    ? "scheduled"
    : requests.length === 0
      ? "no_notifications"
      : permission?.granted ? "failed" : "permission_denied";

  return { scheduled, added: addedIds.length, canceled: staleIds.length, status };
});

const sendAccountLoginPushToOtherDevices = async (userId, notification, options = {}) => {
  if (!userId || !notification?.id) return { sent: 0, status: "missing_notification" };

  const sourceDeviceId = options.sourceDeviceId || notification.deviceId || null;
  const sourceExpoPushToken = options.sourceExpoPushToken || null;

  if (!isNotificationTypeEnabled(options.notificationPreferences, NOTIFICATION_TYPES.ACCOUNT_LOGIN)) {
    return { sent: 0, status: "disabled_by_preference" };
  }

  try {
    const devicesSnap = await getDocsFromServer(devicesCollection(userId));
    const messages = [];
    const targets = [];
    const seenTokens = new Set();

    devicesSnap.docs.forEach((deviceSnap) => {
      if (sourceDeviceId && deviceSnap.id === sourceDeviceId) return;

      const device = deviceSnap.data() || {};
      if (!isActiveDevice(device)) return;
      const token = device.expoPushToken;
      if (sourceExpoPushToken && token === sourceExpoPushToken) return;
      if (!isExpoPushToken(token) || seenTokens.has(token)) return;

      seenTokens.add(token);
      targets.push({ ref: deviceSnap.ref, token });
      // A visible remote alert bypasses the app when it is closed. Only send a lookup key.
      messages.push({
        to: token,
        contentAvailable: true,
        priority: device.pushTokenPlatform === "android" ? "high" : "normal",
        ttl: 3600,
        data: { type: "account_login_sync", userId, notificationId: notification.id },
      });
    });

    if (messages.length === 0) {
      return { sent: 0, status: "no_target_tokens" };
    }

    const result = await sendExpoPushMessages(messages);
    const invalidTargets = (result.tickets || [])
      .map((ticket, index) => (
        ticket?.status === "error" && ticket?.details?.error === "DeviceNotRegistered"
          ? targets[index]
          : null
      ))
      .filter(Boolean);

    for (const target of invalidTargets) {
      const clearPatch = {
        expoPushToken: deleteField(),
        pushTokenError: "DeviceNotRegistered",
        pushTokenUpdatedAt: nowTimestamp(),
      };
      if (typeof runTransaction === "function") {
        await runTransaction(db, async (transaction) => {
          const snap = await transaction.get(target.ref);
          if (!snap?.exists?.() || snap.data()?.expoPushToken !== target.token) return;
          transaction.update(target.ref, clearPatch);
        });
      } else {
        const snap = await getDoc(target.ref);
        if (snap?.exists?.() && snap.data()?.expoPushToken === target.token) {
          await updateDoc(target.ref, clearPatch);
        }
      }
    }
    return { ...result, status: "sent" };
  } catch (error) {
    return { sent: 0, status: "failed", error };
  }
};

const giftAlertsEnabled = snapshot =>
  isNotificationTypeEnabled(snapshot.data()?.notificationPreferences, NOTIFICATION_TYPES.ORBIT_GIFT);

// The offer, consent and device session may change during the lookup or in the local queue.
async function canStillDeliverOrbitGift(uid, account, deviceSnapshot, settingsSnapshot) {
  const [registration, preferences, security, board, permission] = await withTimeout(Promise.all([
    getDocFromServer(deviceSnapshot.ref),
    getDocFromServer(settingsSnapshot.ref),
    getDocFromServer(doc(db, "account_security", uid)),
    getDocFromServer(doc(db, ORBIT_GIFT_UPDATES_PATH)),
    Notifications.getPermissionsAsync(),
  ]), 4000, "orbit_gift_delivery");
  const current = registration.data();
  const initial = deviceSnapshot.data();
  const state = security.data();
  return getPermissionGranted(permission) && giftAlertsEnabled(preferences)
    && !(state?.restrictedUntil > Date.now()) && (state?.accessRevision ?? 0) === account.accessRevision
    && board.data()?.revision === account.giftRevision
    && isActiveDevice(current) && current.pushTokenPlatform === "android" && !current.pushTokenError
    && current.pushPermissionStatus === "granted" && current.expoPushToken === initial.expoPushToken
    && timestampToMs(current.lastLogin) === timestampToMs(initial.lastLogin);
}

async function presentOrbitGift(user, giftId, deviceSnapshot, settingsSnapshot) {
  const device = deviceSnapshot.data();
  if (!giftAlertsEnabled(settingsSnapshot)
    || !getPermissionGranted(await Notifications.getPermissionsAsync()) || auth.currentUser !== user) return false;

  // Only the verified account response can supply a gift, its reason and the deadline.
  const { requestAccountAccess } = require("./accountAccessService");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  let account;
  try {
    account = await requestAccountAccess(user.uid, controller.signal);
  } finally {
    clearTimeout(timer);
  }
  const gift = account.orbitGifts?.find(item => item.id === giftId);
  if (auth.currentUser !== user || account.restrictedUntil > Date.now()
    || !gift || !validGiftDays(gift.days) || !Number.isSafeInteger(gift.claimUntil)
    || !(gift.issuedAt >= timestampToMs(device.lastLogin)) || gift.claimUntil <= Date.now()) return false;

  const { describeOrbitGift, orbitGiftAlertsKey, orbitGiftReadsKey, parseOrbitGiftReceipts } = require("../utils/orbitGifts");
  const lang = normalizeLanguage(device.language || settingsSnapshot.data().language);
  const alertsKey = orbitGiftAlertsKey(user.uid);
  return runLocalNotificationOperation(async () => {
    const alerts = parseOrbitGiftReceipts(await AsyncStorage.getItem(alertsKey));
    if (alerts[giftId] || auth.currentUser !== user) return false;
    await ensureAndroidChannels(lang);
    if (!await canStillDeliverOrbitGift(user.uid, account, deviceSnapshot, settingsSnapshot)) return false;
    const reads = parseOrbitGiftReceipts(await AsyncStorage.getItem(orbitGiftReadsKey(user.uid)));
    if (auth.currentUser !== user || !user.emailVerified || pendingFeedClears || gift.claimUntil <= Date.now()
      || reads[giftId]) return false;
    const { title, reason, deadline } = describeOrbitGift(gift, lang);
    await dispatchLocalNotification({
      identifier: `orbit-gift-${giftId}`,
      type: NOTIFICATION_TYPES.ORBIT_GIFT,
      content: {
        title, body: [reason, deadline].join(" · "),
        data: { giftId, url: `planit://settings/orbit?giftId=${giftId}` },
      },
      trigger: null,
    }, user.uid);
    const recent = Object.fromEntries(Object.entries(alerts).filter(([, until]) => until > Date.now()));
    recent[giftId] = gift.claimUntil;
    if (auth.currentUser === user) await AsyncStorage.setItem(alertsKey, JSON.stringify(recent));
    return true;
  });
}

export async function presentAccountNotification({ type, userId, notificationId, giftId }) {
  const gift = type === "orbit_gift_sync";
  if (!Notifications) return false;
  if (gift) {
    if (!orbitEnabled || Platform.OS !== "android" || !validOrbitGiftId(giftId)) return false;
  } else if (typeof notificationId !== "string" || !/^[a-zA-Z0-9]{20}$/.test(notificationId)) return false;
  await withTimeout(auth.authStateReady(), 5000, "auth");
  const user = auth.currentUser;
  if (!isCurrentAccount(userId)) return false;

  const { getDeviceId } = require("../utils/deviceService");
  const deviceId = await getDeviceId();
  if (auth.currentUser !== user) return false;
  const [deviceSnap, notificationSnap] = await withTimeout(Promise.all([
    getDocFromServer(doc(db, "users", userId, "devices", deviceId)),
    getDocFromServer(gift ? doc(db, "users", userId, "global", "settings")
      : doc(db, "users", userId, "notifications", notificationId)),
  ]), 10000, "account_notification");
  const device = deviceSnap.data();
  const loginTime = timestampToMs(device?.lastLogin);
  if (auth.currentUser !== user || !isActiveDevice(device) || !device.expoPushToken || !loginTime) return false;
  if (gift) return presentOrbitGift(user, giftId, deviceSnap, notificationSnap);
  const notification = notificationSnap.data();
  const accessRequest = notification?.type === NOTIFICATION_TYPES.SCHEDULE_ACCESS;
  if (accessRequest ? !/^[A-Z0-9]{26,32}$/.test(notification.code) : notification?.type !== NOTIFICATION_TYPES.ACCOUNT_LOGIN) return false;
  if (notification.deviceId === deviceId
    || notification.readAt || timestampToMs(notification.expiresAt) <= Date.now()
    || timestampToMs(notification.createdAt) < loginTime) return false;

  let requestName;
  if (accessRequest && !notification.decision) {
    const { changeLiveSchedule } = require("./liveScheduleService");
    try {
      const result = await withTimeout(changeLiveSchedule(userId, {
        action: "refreshMembers", code: notification.code, notificationIds: [notificationId],
      }), 5000, "request_profile");
      const profile = result.profiles.find(item => item.notificationId === notificationId);
      if (!profile) return false;
      requestName = profile.displayName;
    } catch (error) {
      if ([401, 403, 404].includes(error.status)) return false;
      // A transient network failure can still show the request by public ID.
      if (!notification.publicId) return false;
    }
  }
  const lang = normalizeLanguage(device.language);
  return runLocalNotificationOperation(async () => {
    await ensureAndroidChannels(lang);
    if (auth.currentUser !== user || !user.emailVerified || pendingFeedClears) return false;
    await dispatchLocalNotification({
      identifier: accessRequest ? `schedule-access-${notificationId}` : `account-login-${notificationId}`,
      type: notification.type,
      content: accessRequest ? {
        ...buildAccessRequestContent({ ...notification, displayName: requestName }, lang),
        data: { notificationId, url: notification.decision
          ? `planit://share/${notification.code}` : `planit://settings/shared/${notification.code}` },
      } : {
        ...buildAccountLoginContent(notification, lang),
        interruptionLevel: "time-sensitive",
        data: { notificationId, deviceId: notification.deviceId, url: ACCOUNT_DEVICES_URL },
      },
      trigger: null,
    }, userId);
    return true;
  });
}

export async function getUserNotificationContext(userId) {
  if (!userId) return { notificationPreferences: {}, language: "en" };

  try {
    const globalRef = doc(db, "users", userId, "global", "settings");
    const globalSnap = await getDoc(globalRef);
    if (!globalSnap.exists()) return { notificationPreferences: {}, language: "en" };

    const globalData = globalSnap.data() || {};

    return {
      notificationPreferences: globalData.notificationPreferences || {},
      language: globalData.language || "en",
    };
  } catch (error) {
    return { notificationPreferences: {}, language: "en" };
  }
}

export async function createLoginNotification(userId, loginInfo = {}) {
  if (!userId) return null;

  const context = (!loginInfo.notificationPreferences || !loginInfo.lang)
    ? await getUserNotificationContext(userId)
    : {};
  const lang = loginInfo.lang || context.language || "en";
  const notificationPreferences = loginInfo.notificationPreferences
    || context.notificationPreferences
    || {};
  const createdAt = nowTimestamp();
  const expiresAt = Timestamp.fromMillis(
    createdAt.toMillis() + NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60 * 1000
  );
  const rawDeviceName = !loginInfo.deviceName || loginInfo.deviceName === "Unknown Device"
    ? t("settings.device_screen.unknown_device", lang)
    : loginInfo.deviceName === "Web Browser"
      ? t("settings.device_screen.web_browser", lang)
    : loginInfo.deviceName;
  const rawPlatform = !loginInfo.platform || loginInfo.platform === "Unknown"
    ? t("settings.notifications.unknown_platform", lang)
    : loginInfo.platform;
  const rawIpAddress = !loginInfo.ipAddress || loginInfo.ipAddress === "Unknown IP"
    ? t("settings.notifications.unknown_ip", lang)
    : loginInfo.ipAddress;
  const deviceName = boundedText(rawDeviceName, "Unknown Device", 240);
  const platform = boundedText(rawPlatform, "Unknown", 40);
  const ipAddress = boundedText(rawIpAddress, "Unknown IP", 64);
  const localizedContent = buildAccountLoginContent({ deviceName }, lang);

  const payload = {
    type: NOTIFICATION_TYPES.ACCOUNT_LOGIN,
    title: boundedText(loginInfo.title || localizedContent.title, "PlanIt", 160),
    message: boundedText(loginInfo.message || localizedContent.body, "", 500),
    createdAt,
    expiresAt,
    readAt: null,
    deviceId: loginInfo.deviceId
      ? boundedText(loginInfo.deviceId, "", 96)
      : null,
    deviceName,
    platform,
    ipAddress,
    metadata: {
      brand: loginInfo.metadata?.brand
        ? boundedText(loginInfo.metadata.brand, "", 80)
        : null,
      model: loginInfo.metadata?.model
        ? boundedText(loginInfo.metadata.model, "", 120)
        : null,
    },
  };

  const notificationRef = await addDoc(notificationsCollection(userId), {
    ...payload,
    createdAt: notificationWriteTimestamp(createdAt),
  });
  const notification = { id: notificationRef.id, ...payload };

  await sendAccountLoginPushToOtherDevices(userId, notification, {
    notificationPreferences,
    sourceDeviceId: payload.deviceId,
    sourceExpoPushToken: loginInfo.sourceExpoPushToken,
  });

  return notification;
}

export function subscribeToNotifications(userId, callback) {
  if (!userId) return () => {};

  cleanupExpiredNotifications(userId).catch(() => {});

  const notificationsQuery = query(
    notificationsCollection(userId),
    orderBy("createdAt", "desc"),
    limit(NOTIFICATION_INBOX_LIMIT)
  );

  let profiles;
  const stop = onSnapshot(notificationsQuery, { includeMetadataChanges: true }, snapshot => {
    if (snapshot.metadata.fromCache) return;
    const items = snapshot.docs.map(docSnap => ({ id: docSnap.id, ...docSnap.data() }));
    if (!profiles && items.some(item => item.type === 'schedule_access' && item.publicId)) {
      const { memberProfileListener } = require('./liveScheduleService');
      profiles = memberProfileListener(userId, callback, () => {
        // The public ID and request controls remain available when the profile cannot be loaded.
        require('../utils/appLog').recordLog('warn', 'Could not load access request profiles');
      }, { notifications: true });
    }
    if (profiles) profiles.update(items);
    else callback(items);
  }, error => {
    profiles?.close();
    console.error(error);
    callback([]);
  });
  return () => { profiles?.close(); stop(); };
}

export async function markNotificationAsRead(userId, notificationId) {
  if (!userId || !notificationId) return;

  const notificationRef = doc(db, "users", userId, "notifications", notificationId);
  const batch = writeBatch(db);
  batch.update(notificationRef, { readAt: notificationWriteTimestamp() });
  await batch.commit();
}

export async function markAllNotificationsAsRead(userId) {
  if (!userId) return;

  while (true) {
    const unreadQuery = query(
      notificationsCollection(userId),
      where("readAt", "==", null),
      limit(NOTIFICATION_WRITE_BATCH_LIMIT)
    );
    const snapshot = await getDocs(unreadQuery);
    if (snapshot.empty) return;

    const batch = writeBatch(db);
    const readAt = notificationWriteTimestamp();
    snapshot.docs.forEach((docSnap) => batch.update(docSnap.ref, { readAt }));
    await batch.commit();
    if (snapshot.size < NOTIFICATION_WRITE_BATCH_LIMIT) return;
  }
}

export async function cleanupExpiredNotifications(userId, options = {}) {
  if (!userId) return 0;

  const maxBatches = Math.max(1, Math.min(Number(options.maxBatches) || 4, 20));
  let deleted = 0;

  for (let batchIndex = 0; batchIndex < maxBatches; batchIndex += 1) {
    const expiredQuery = query(
      notificationsCollection(userId),
      where("expiresAt", "<=", nowTimestamp()),
      limit(NOTIFICATION_WRITE_BATCH_LIMIT)
    );
    const snapshot = await getDocs(expiredQuery);
    if (snapshot.empty) break;

    const batch = writeBatch(db);
    snapshot.docs.forEach((docSnap) => batch.delete(docSnap.ref));
    await batch.commit();
    deleted += snapshot.size;
    if (snapshot.size < NOTIFICATION_WRITE_BATCH_LIMIT) break;
  }

  return deleted;
}

export async function deleteNotification(userId, notificationId) {
  if (!userId || !notificationId) return;

  await deleteDoc(doc(db, "users", userId, "notifications", notificationId));
}
