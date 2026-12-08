import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { isRunningInExpoGo } from "expo";
import {
  addDoc,
  collection,
  deleteField,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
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

import { db } from "../config/firebase";
import {
  DAILY_SUMMARY_DAYS,
  LOCAL_NOTIFICATION_TYPES,
  NOTIFICATION_TYPE_CONFIG,
  NOTIFICATION_TYPES,
} from "../config/notificationTypes";
import { t, normalizeLanguage } from "../utils/i18n";
import { buildLessonOccurrences, formatLocalDateKey, timestampToMs } from "../utils/scheduleTime";
import { formatDurationLabel, formatLessonLocation } from "../utils/scheduleDisplay";
import {
  getDailySummarySettings,
  isNotificationTypeEnabled,
} from "../utils/notificationPreferences";
import {
  normalizeScheduleReminder,
  normalizeSubjectReminder,
} from "../utils/reminderSettings";
import { createWidgetLessonUrl } from "../widgets/widgetLinking";

const LOCAL_NOTIFICATION_STORAGE_KEY = "planit_local_notifications_v1";
const LEGACY_LESSON_REMINDER_STORAGE_KEY = "planit_lesson_reminders_v1";
const EXPO_PUSH_SEND_ENDPOINT = "https://exp.host/--/api/v2/push/send";
const EXPO_PUSH_TIMEOUT_MS = 4500;
const LOCAL_NOTIFICATION_HORIZON_DAYS = 21;
// iOS keeps at most 64 pending notifications per app; the rest are silently dropped.
const MAX_LOCAL_NOTIFICATIONS = 60;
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

let configuredChannelLanguage = null;
let launchNotificationUrl;
let launchResponseKey = null;
let localNotificationQueue = Promise.resolve();
let notificationFeed = null;
let pendingFeedClears = 0;
const notificationFeedListeners = new Set();

const runLocalNotificationOperation = (operation) => {
  const result = localNotificationQueue.then(operation);
  localNotificationQueue = result.catch(() => {});
  return result;
};

if (Notifications?.setNotificationHandler) {
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const visible = notification.request.content.data?.type !== 'widget_schedule_changed';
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
  if ((device.status || "active") !== "active") return false;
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
  || settings?.ios?.status === Notifications?.IosAuthorizationStatus?.PROVISIONAL
  || settings?.ios?.status === Notifications?.IosAuthorizationStatus?.AUTHORIZED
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

export const getCurrentDevicePushRegistration = async ({ request = false } = {}) => {
  if (Platform.OS === "web" || !Notifications) return null;

  const permission = await ensureNativeNotificationPermissions({ request });
  const registration = {
    pushPermissionStatus: permission.status || "unknown",
    pushTokenPlatform: Platform.OS,
    pushTokenUpdatedAt: nowTimestamp(),
  };

  if (!permission.granted) {
    return {
      ...registration,
      expoPushToken: null,
    };
  }

  try {
    const projectId = getExpoProjectId();
    const token = await withTimeout(
      Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined),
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
  if (!userId || !deviceId) return null;

  const deviceRef = doc(db, "users", userId, "devices", deviceId);
  const deviceSnap = await getDoc(deviceRef);
  if (!deviceSnap.exists() || !isActiveDevice(deviceSnap.data())) {
    const error = new Error("Cannot register push notifications for an inactive device.");
    error.code = "device/revoked";
    throw error;
  }

  const registration = await getCurrentDevicePushRegistration(options);
  if (!registration) return null;

  await updateDoc(deviceRef, registration);
  return registration;
};

// Channels are created up front so each type is listed in the system settings before it first fires.
const ensureAndroidChannels = async (lang) => {
  if (Platform.OS !== "android" || !Notifications) return;

  const language = normalizeLanguage(lang);
  if (configuredChannelLanguage === language) return;

  await Promise.all(Object.values(NOTIFICATION_TYPE_CONFIG).map(({ channel }) => (
    Notifications.setNotificationChannelAsync(channel.id, {
      name: t(channel.nameKey, language),
      importance: Notifications.AndroidImportance[channel.importance],
      sound: "default",
      vibrationPattern: [0, 250, 250, 250],
    })
  )));
  configuredChannelLanguage = language;
};

const getChannelId = (type) => NOTIFICATION_TYPE_CONFIG[type]?.channel.id;

const dispatchLocalNotification = (request) => Notifications.scheduleNotificationAsync({
  identifier: request.identifier,
  content: {
    ...request.content,
    sound: "default",
    data: { type: request.type, ...request.content.data },
  },
  trigger: Platform.OS === "android"
    ? { ...request.trigger, channelId: getChannelId(request.type) }
    : request.trigger,
});

const getNotificationResponseUrl = (response) => {
  if (
    response?.actionIdentifier
    && response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER
  ) {
    return null;
  }
  const url = response?.notification?.request?.content?.data?.url;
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
      return { schedules: parsed.schedules };
    }
  } catch (error) {}
  return null;
};

const readLocalNotificationState = async () => (
  parseRecords(await AsyncStorage.getItem(LOCAL_NOTIFICATION_STORAGE_KEY))
  || parseRecords(await AsyncStorage.getItem(LEGACY_LESSON_REMINDER_STORAGE_KEY))
  || { schedules: {} }
);

const writeLocalNotificationState = async (state) => {
  await AsyncStorage.setItem(
    LOCAL_NOTIFICATION_STORAGE_KEY,
    JSON.stringify({
      schedules: state.schedules || {},
      updatedAt: Date.now(),
    })
  );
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
    && notification.content?.data?.scheduleId === scheduleId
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

const saveScheduleRecords = async (scheduleId, records) => {
  const state = await readLocalNotificationState();

  if (records.length > 0) {
    state.schedules[scheduleId] = records;
  } else {
    delete state.schedules[scheduleId];
  }

  await writeLocalNotificationState(state);
};

export const clearAllLocalNotifications = () => {
  pendingFeedClears += 1;
  publishNotificationFeed(emptyNotificationFeed());
  return runLocalNotificationOperation(async () => {
    const failures = [];

    try {
      if (Notifications) {
        const notificationResults = await Promise.allSettled([
          Notifications.cancelAllScheduledNotificationsAsync(),
          Notifications.dismissAllNotificationsAsync(),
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

const safeIdentifierPart = (value) => (
  String(value || "unknown")
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 64)
);

const getExpoProjectId = () => (
  Constants.easConfig?.projectId
  || Constants.expoConfig?.extra?.eas?.projectId
  || null
);

const isExpoPushToken = (token) => (
  typeof token === "string"
  && /^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$/.test(token)
);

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

const getTimeRange = (start, end) => (end ? `${start}–${end}` : start);

const createLocalRequest = (type, identifier, fireAt, content) => {
  const fireAtIso = fireAt.toISOString();
  return {
    type,
    identifier,
    content,
    trigger: { type: dateTriggerType, date: fireAt },
    // Any change to what the user would see forces the OS notification to be replaced.
    key: JSON.stringify([content.title, content.body, fireAtIso, content.data.url || null]),
    fireAt: fireAtIso,
  };
};

export const buildLessonReminderRequests = (schedule, options = {}) => {
  if (!schedule?.id) return [];

  const {
    now = new Date(),
    lang = "en",
    horizonDays = LOCAL_NOTIFICATION_HORIZON_DAYS,
  } = options;

  const nowDate = new Date(now);
  const nowMs = Number.isNaN(nowDate.getTime()) ? Date.now() : nowDate.getTime();
  const scheduleReminder = normalizeScheduleReminder(schedule.reminder);
  const occurrences = buildLessonOccurrences(schedule, {
    from: new Date(nowMs),
    horizonDays,
    includePast: false,
  });

  const requests = [];

  for (const occurrence of occurrences) {
    const reminder = normalizeSubjectReminder(occurrence.subject?.reminder) || scheduleReminder;
    if (!reminder.enabled) continue;

    const fireAt = new Date(occurrence.startAt.getTime() - reminder.minutesBefore * 60 * 1000);
    if (fireAt.getTime() <= nowMs + 1000) continue;

    const subject = getSubjectName(occurrence, lang);
    const title = reminder.minutesBefore > 0
      ? t("schedule.reminders.notification_title", lang, {
        subject,
        duration: formatDurationLabel(reminder.minutesBefore, lang),
      })
      : t("schedule.reminders.notification_title_now", lang, { subject });
    const location = formatLessonLocation(
      occurrence.lessonData?.building || occurrence.subject?.building,
      occurrence.lessonData?.room || occurrence.subject?.room,
      lang,
    );
    const body = [
      getTimeRange(occurrence.timeInfo.start, occurrence.timeInfo.end),
      location,
    ].filter(Boolean).join(" · ");
    const identifier = [
      "lesson-reminder",
      safeIdentifierPart(schedule.id),
      occurrence.startAt.toISOString().replace(/[^0-9]/g, "").slice(0, 12),
      occurrence.dayIndex,
      occurrence.lessonIndex,
      safeIdentifierPart(occurrence.subjectId),
      reminder.minutesBefore,
    ].join("-");

    requests.push(createLocalRequest(NOTIFICATION_TYPES.LESSON_REMINDER, identifier, fireAt, {
      title,
      body,
      data: {
        scheduleId: schedule.id,
        subjectId: occurrence.subjectId,
        lessonIndex: occurrence.lessonIndex,
        dayIndex: occurrence.dayIndex,
        weekKey: occurrence.weekKey,
        startAt: occurrence.startAt.toISOString(),
        subject,
        start: occurrence.timeInfo.start,
        end: occurrence.timeInfo.end || null,
        location,
        url: createWidgetLessonUrl({
          targetDateStr: occurrence.startAt.toISOString(),
          lessonIndex: occurrence.lessonIndex,
        }, schedule.id),
      },
    }));
  }

  return requests;
};

export const buildDailySummaryRequests = (schedule, options = {}) => {
  if (!schedule?.id) return [];

  const {
    now = new Date(),
    lang = "en",
    horizonDays = LOCAL_NOTIFICATION_HORIZON_DAYS,
    notificationPreferences,
  } = options;

  const nowDate = new Date(now);
  const nowMs = Number.isNaN(nowDate.getTime()) ? Date.now() : nowDate.getTime();
  const { time, day } = getDailySummarySettings(notificationPreferences);
  const [hours, minutes] = time.split(":").map(Number);
  const dayOffset = day === DAILY_SUMMARY_DAYS.TOMORROW ? 1 : 0;
  const titleKey = day === DAILY_SUMMARY_DAYS.TOMORROW
    ? "schedule.reminders.summary_tomorrow"
    : "schedule.reminders.summary_today";

  const lessonsByDay = new Map();
  buildLessonOccurrences(schedule, {
    from: new Date(nowMs),
    horizonDays: horizonDays + dayOffset,
    includePast: true,
  }).forEach((occurrence) => {
    const dateKey = formatLocalDateKey(occurrence.date);
    if (!lessonsByDay.has(dateKey)) lessonsByDay.set(dateKey, []);
    lessonsByDay.get(dateKey).push(occurrence);
  });

  const requests = [];
  lessonsByDay.forEach((lessons, dateKey) => {
    const fireAt = new Date(lessons[0].date);
    fireAt.setDate(fireAt.getDate() - dayOffset);
    fireAt.setHours(hours, minutes, 0, 0);
    if (fireAt.getTime() <= nowMs + 1000) return;

    const first = lessons[0];
    const last = lessons.reduce((latest, lesson) => (
      (lesson.endAt || lesson.startAt) > (latest.endAt || latest.startAt) ? lesson : latest
    ));
    const summaryFacts = {
      start: first.timeInfo.start,
      end: last.timeInfo.end || last.timeInfo.start,
      subject: getSubjectName(first, lang),
    };

    requests.push(createLocalRequest(
      NOTIFICATION_TYPES.DAILY_SUMMARY,
      `daily-summary-${safeIdentifierPart(schedule.id)}-${dateKey}`,
      fireAt,
      {
        title: t(titleKey, lang, { count: lessons.length }),
        body: t("schedule.reminders.summary_body", lang, summaryFacts),
        data: { scheduleId: schedule.id, date: dateKey, count: lessons.length, ...summaryFacts },
      },
    ));
  });

  return requests;
};

export const buildScheduleNotificationRequests = (schedule, options = {}) => {
  const preferences = options.notificationPreferences;
  const maxNotifications = options.maxNotifications ?? MAX_LOCAL_NOTIFICATIONS;
  const requests = [
    ...(isNotificationTypeEnabled(preferences, NOTIFICATION_TYPES.LESSON_REMINDER)
      ? buildLessonReminderRequests(schedule, options)
      : []),
    ...(isNotificationTypeEnabled(preferences, NOTIFICATION_TYPES.DAILY_SUMMARY)
      ? buildDailySummaryRequests(schedule, options)
      : []),
  ];

  return requests
    .sort((left, right) => left.trigger.date.getTime() - right.trigger.date.getTime())
    .slice(0, maxNotifications);
};

const emptyNotificationFeed = () => ({ upcoming: [], delivered: [] });

const readNotificationFeed = async () => {
  if (notificationFeed) return notificationFeed;
  try {
    const parsed = JSON.parse(await AsyncStorage.getItem(NOTIFICATION_FEED_STORAGE_KEY));
    notificationFeed = {
      upcoming: Array.isArray(parsed?.upcoming) ? parsed.upcoming : [],
      delivered: Array.isArray(parsed?.delivered) ? parsed.delivered : [],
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
// `upcoming` holds what the active schedule will announce next.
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

export const markLocalNotificationsRead = (ids) => runLocalNotificationOperation(async () => {
  const readAt = Date.now();
  const feed = await readNotificationFeed();
  await writeNotificationFeed({
    ...feed,
    delivered: feed.delivered.map((item) => (ids.includes(item.id) && !item.readAt ? { ...item, readAt } : item)),
  });
});

const cancelScheduleNotificationsNow = async (scheduleId) => {
  if (!scheduleId) return { canceled: 0 };

  const feed = deliverDueNotifications(await readNotificationFeed(), Date.now());
  await writeNotificationFeed({
    ...feed,
    upcoming: feed.upcoming.filter((item) => item.data?.scheduleId !== scheduleId),
  });

  const state = await readLocalNotificationState();
  const pending = await getPendingScheduleNotifications(scheduleId);
  const ids = [...new Set([
    ...getTrackedRecords(state, scheduleId).map((record) => record.id),
    ...pending.map((notification) => notification.identifier),
  ])];

  await cancelNotificationIds(ids);
  delete state.schedules[scheduleId];
  await writeLocalNotificationState(state);

  try {
    await AsyncStorage.removeItem(LEGACY_LESSON_REMINDER_STORAGE_KEY);
  } catch (error) {}

  return { canceled: ids.length };
};

export const cancelScheduleNotifications = (scheduleId) => (
  runLocalNotificationOperation(() => cancelScheduleNotificationsNow(scheduleId))
);

// Brings the OS queue in line with the schedule: unchanged notifications stay, stale ones are
// canceled and only new or edited ones are scheduled, so reminders never disappear mid-sync.
export const reconcileScheduleNotifications = (schedule, options = {}) => runLocalNotificationOperation(async () => {
  if (!schedule?.id) return { scheduled: 0, canceled: 0, status: "missing_schedule" };

  const requests = buildScheduleNotificationRequests(schedule, options);
  // The center follows the same requests on every platform, including web and devices without permission.
  await writeNotificationFeed({
    ...deliverDueNotifications(await readNotificationFeed(), getNowMs(options.now)),
    upcoming: requests.map(toFeedItem),
  });
  if (!Notifications) return { scheduled: 0, canceled: 0, status: unsupportedNotificationStatus };

  const permission = requests.length > 0
    ? await ensureNativeNotificationPermissions()
    : null;
  if (permission?.error) throw permission.error;

  await ensureAndroidChannels(options.lang);

  const desired = permission?.granted ? requests : [];
  const state = await readLocalNotificationState();
  const trackedKeys = new Map(
    getTrackedRecords(state, schedule.id).map((record) => [record.id, record.key])
  );
  const pendingIds = new Set(
    (await getPendingScheduleNotifications(schedule.id)).map((notification) => notification.identifier)
  );
  const isCurrent = (request) => (
    pendingIds.has(request.identifier) && trackedKeys.get(request.identifier) === request.key
  );
  const keptIds = new Set(desired.filter(isCurrent).map((request) => request.identifier));
  const staleIds = [...new Set([...trackedKeys.keys(), ...pendingIds])]
    .filter((id) => !keptIds.has(id));

  await cancelNotificationIds(staleIds);

  const records = [];
  const addedIds = [];
  for (const request of desired) {
    if (!keptIds.has(request.identifier)) {
      try {
        await dispatchLocalNotification(request);
        addedIds.push(request.identifier);
      } catch (error) {
        continue;
      }
    }
    records.push({
      id: request.identifier,
      type: request.type,
      key: request.key,
      fireAt: request.fireAt,
    });
  }

  try {
    await saveScheduleRecords(schedule.id, records);
  } catch (error) {
    await Promise.allSettled(addedIds.map((id) => Notifications.cancelScheduledNotificationAsync(id)));
    throw error;
  }

  const status = records.length > 0
    ? "scheduled"
    : requests.length === 0
      ? "no_notifications"
      : permission?.granted ? "failed" : "permission_denied";

  return { scheduled: records.length, added: addedIds.length, canceled: staleIds.length, status };
});

const sendAccountLoginPushToOtherDevices = async (userId, notification, options = {}) => {
  if (!userId || !notification?.id) return { sent: 0, status: "missing_notification" };

  const sourceDeviceId = options.sourceDeviceId || notification.deviceId || null;
  const sourceExpoPushToken = options.sourceExpoPushToken || null;

  if (!isNotificationTypeEnabled(options.notificationPreferences, NOTIFICATION_TYPES.ACCOUNT_LOGIN)) {
    return { sent: 0, status: "disabled_by_preference" };
  }

  try {
    const devicesSnap = await getDocs(devicesCollection(userId));
    const messages = [];
    const targets = [];
    const seenTokens = new Set();
    const createdAt = timestampToMs(notification.createdAt);

    devicesSnap.docs.forEach((deviceSnap) => {
      if (sourceDeviceId && deviceSnap.id === sourceDeviceId) return;

      const device = deviceSnap.data() || {};
      if (!isActiveDevice(device)) return;
      const token = device.expoPushToken;
      if (sourceExpoPushToken && token === sourceExpoPushToken) return;
      if (!isExpoPushToken(token) || seenTokens.has(token)) return;

      const content = buildAccountLoginContent(notification, normalizeLanguage(device.language));
      seenTokens.add(token);
      targets.push({ ref: deviceSnap.ref, token });
      messages.push({
        to: token,
        sound: "default",
        priority: "high",
        channelId: getChannelId(NOTIFICATION_TYPES.ACCOUNT_LOGIN),
        title: content.title,
        body: content.body,
        data: {
          type: NOTIFICATION_TYPES.ACCOUNT_LOGIN,
          notificationId: notification.id,
          deviceId: notification.deviceId || null,
          createdAt: createdAt === null ? null : new Date(createdAt).toISOString(),
          url: ACCOUNT_DEVICES_URL,
        },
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

  return onSnapshot(
    notificationsQuery,
    (snapshot) => {
      const notifications = snapshot.docs.map((docSnap) => ({
        id: docSnap.id,
        ...docSnap.data(),
      }));
      callback(notifications);
    },
    (error) => {
      console.error(error);
      callback([]);
    }
  );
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
