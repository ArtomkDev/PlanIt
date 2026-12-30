import {
  DAILY_SUMMARY_DAYS,
  DEFAULT_DAILY_SUMMARY,
  NOTIFICATION_TYPE_CONFIG,
  NOTIFICATION_TYPES,
} from "../config/notificationTypes";
import { getDefaultReminder } from "./reminderSettings";

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const ALERTS_WITH_LEGACY_DEFAULT = [NOTIFICATION_TYPES.LIVE_CLASS, NOTIFICATION_TYPES.DAILY_SUMMARY, NOTIFICATION_TYPES.TASK_REMINDER];

const asObject = (value) => (
  value && typeof value === "object" && !Array.isArray(value) ? value : {}
);

export const isNotificationTypeEnabled = (preferences, type) => {
  const choices = asObject(preferences).pushByType;
  if (type === NOTIFICATION_TYPES.SCHEDULE_ACCESS && choices?.schedule_access == null
    && choices?.account_login === false && choices?.lesson_reminder === false) return false;
  // Keep class alerts off for people who opted out before these defaults changed.
  const value = choices?.[type] ?? (ALERTS_WITH_LEGACY_DEFAULT.includes(type)
    ? choices?.[NOTIFICATION_TYPES.LESSON_REMINDER] : undefined);
  if (value === undefined || value === null) {
    return NOTIFICATION_TYPE_CONFIG[type]?.defaultEnabled === true;
  }
  return value === true;
};

export const hasEnabledNotificationType = (preferences, platform) => (
  Object.entries(NOTIFICATION_TYPE_CONFIG).some(([type, config]) =>
    (!config.androidOnly || platform === "android") && isNotificationTypeEnabled(preferences, type))
);

export const setNotificationTypeEnabled = (preferences, type, enabled) => {
  const current = asObject(preferences);
  const pushByType = { ...asObject(current.pushByType), [type]: enabled === true };
  if (type === NOTIFICATION_TYPES.LESSON_REMINDER) {
    for (const alert of ALERTS_WITH_LEGACY_DEFAULT) {
      const wasEnabled = isNotificationTypeEnabled(current, alert);
      if (wasEnabled !== pushByType[type]) pushByType[alert] = wasEnabled;
    }
  }
  const access = NOTIFICATION_TYPES.SCHEDULE_ACCESS;
  if (type !== access && isNotificationTypeEnabled(current, access) !== isNotificationTypeEnabled({ pushByType }, access)) {
    pushByType[access] = isNotificationTypeEnabled(current, access);
  }
  return { ...current, pushByType };
};

export const getDailySummarySettings = (preferences) => {
  const stored = asObject(asObject(preferences).dailySummary);
  return {
    time: TIME_PATTERN.test(stored.time) ? stored.time : DEFAULT_DAILY_SUMMARY.time,
    day: Object.values(DAILY_SUMMARY_DAYS).includes(stored.day) ? stored.day : DEFAULT_DAILY_SUMMARY.day,
  };
};

export const getHybridSettings = (preferences) => {
  const hybrid = asObject(preferences?.hybrid);
  const ids = Array.isArray(hybrid.scheduleIds) ? hybrid.scheduleIds : [];
  return {
    enabled: hybrid.enabled === true,
    mode: hybrid.mode === "selected" ? "selected" : "all",
    scheduleIds: [...new Set(ids.filter(id => typeof id === "string" && id && !id.includes("/")))].sort(),
  };
};

export const setHybridSettings = (preferences, patch) => {
  const current = asObject(preferences);
  const hybrid = { ...getHybridSettings(current), ...patch };
  return { ...current, hybrid: getHybridSettings({ hybrid }) };
};

// The active schedule belongs to this device. Only explicit selections sync across devices.
export const getNotificationScheduleIds = (activeId, hybrid, weeklyPlan) => {
  if (hybrid.enabled && hybrid.mode === "all") return null;
  const ids = new Set(hybrid.enabled ? hybrid.scheduleIds : []);
  if (activeId) ids.add(activeId);
  // A plan from another device can reference a schedule not in the local cache yet.
  if (weeklyPlan?.options?.remind === true && Array.isArray(weeklyPlan.blocks)) {
    const now = Date.now();
    for (const block of weeklyPlan.blocks) {
      if (block?.done || !(block?.start > now) || typeof block.key !== 'string') continue;
      let pair;
      try {
        pair = JSON.parse(block.key);
      } catch {
        continue;
      }
      if (!Array.isArray(pair) || pair.length !== 2) continue;
      const [id] = pair;
      if (typeof id === 'string' && id && id.length <= 128 && !id.includes('/')) ids.add(id);
    }
  }
  return ids;
};

export const getNotificationSchedules = (active, schedules, preferences, weeklyPlan) => {
  const hybrid = getHybridSettings(preferences);
  const ids = getNotificationScheduleIds(active?.id, hybrid, weeklyPlan);
  const sources = hybrid.enabled || weeklyPlan?.options?.remind === true ? schedules : [active];
  return sources.filter(item => item?.id && !item.isDeleted && (!ids || ids.has(item.id)));
};

// Compares what the preferences mean, so a stored default and a missing value count as the same choice.
export const areNotificationPreferencesEqual = (left, right) => (
  Object.keys(NOTIFICATION_TYPE_CONFIG).every((type) => (
    isNotificationTypeEnabled(left, type) === isNotificationTypeEnabled(right, type)
  ))
  && getDefaultReminder(left).minutesBefore === getDefaultReminder(right).minutesBefore
  && JSON.stringify(getHybridSettings(left)) === JSON.stringify(getHybridSettings(right))
  && JSON.stringify(getDailySummarySettings(left)) === JSON.stringify(getDailySummarySettings(right))
);

export const setDailySummarySettings = (preferences, patch) => {
  const current = asObject(preferences);
  return {
    ...current,
    dailySummary: getDailySummarySettings({ dailySummary: { ...getDailySummarySettings(current), ...patch } }),
  };
};
