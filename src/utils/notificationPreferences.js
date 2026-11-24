import {
  DAILY_SUMMARY_DAYS,
  DEFAULT_DAILY_SUMMARY,
  NOTIFICATION_TYPE_CONFIG,
} from "../config/notificationTypes";

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

const asObject = (value) => (
  value && typeof value === "object" && !Array.isArray(value) ? value : {}
);

export const isNotificationTypeEnabled = (preferences, type) => {
  const value = asObject(preferences).pushByType?.[type];
  if (value === undefined || value === null) {
    return NOTIFICATION_TYPE_CONFIG[type]?.defaultEnabled === true;
  }
  return value === true;
};

export const hasEnabledNotificationType = (preferences) => (
  Object.keys(NOTIFICATION_TYPE_CONFIG).some((type) => isNotificationTypeEnabled(preferences, type))
);

export const setNotificationTypeEnabled = (preferences, type, enabled) => {
  const current = asObject(preferences);
  return {
    ...current,
    pushByType: {
      ...asObject(current.pushByType),
      [type]: enabled === true,
    },
  };
};

export const getDailySummarySettings = (preferences) => {
  const stored = asObject(asObject(preferences).dailySummary);
  return {
    time: TIME_PATTERN.test(stored.time) ? stored.time : DEFAULT_DAILY_SUMMARY.time,
    day: Object.values(DAILY_SUMMARY_DAYS).includes(stored.day) ? stored.day : DEFAULT_DAILY_SUMMARY.day,
  };
};

// Compares what the preferences mean, so a stored default and a missing value count as the same choice.
export const areNotificationPreferencesEqual = (left, right) => (
  Object.keys(NOTIFICATION_TYPE_CONFIG).every((type) => (
    isNotificationTypeEnabled(left, type) === isNotificationTypeEnabled(right, type)
  ))
  && JSON.stringify(getDailySummarySettings(left)) === JSON.stringify(getDailySummarySettings(right))
);

export const setDailySummarySettings = (preferences, patch) => {
  const current = asObject(preferences);
  return {
    ...current,
    dailySummary: getDailySummarySettings({ dailySummary: { ...getDailySummarySettings(current), ...patch } }),
  };
};
