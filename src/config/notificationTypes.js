export const NOTIFICATION_TYPES = Object.freeze({
  SCHEDULE_ACCESS: "schedule_access",
  ACCOUNT_LOGIN: "account_login",
  ORBIT_GIFT: "orbit_gift",
  TASK_REMINDER: "task_reminder",
  LESSON_REMINDER: "lesson_reminder",
  LIVE_CLASS: "live_class",
  DAILY_SUMMARY: "daily_summary",
});

// Every notification PlanIt shows: whether it is on by default, and the Android channel it uses.
// Local types are scheduled on the device from the active schedule; the rest arrive as pushes.
export const NOTIFICATION_TYPE_CONFIG = Object.freeze({
  [NOTIFICATION_TYPES.TASK_REMINDER]: {
    defaultEnabled: true,
    local: true,
    channel: {
      id: "task-reminders-planit",
      nameKey: "settings.notifications.types.task_reminder.title",
      importance: "HIGH",
    },
  },
  [NOTIFICATION_TYPES.LESSON_REMINDER]: {
    defaultEnabled: true,
    local: true,
    channel: {
      id: "lesson-reminders-planit",
      legacyId: "lesson-reminders",
      nameKey: "settings.notifications.types.lesson_reminder.title",
      importance: "HIGH",
    },
  },
  [NOTIFICATION_TYPES.LIVE_CLASS]: {
    defaultEnabled: true,
    local: true,
    // Android hides LOW channels on many lock screens. Importance can't be raised on an existing channel.
    channel: {
      id: "live-class-card",
      retiredId: "live-class",
      nameKey: "settings.notifications.types.live_class.title",
      importance: "DEFAULT",
      silent: true,
    },
  },
  [NOTIFICATION_TYPES.DAILY_SUMMARY]: {
    defaultEnabled: true,
    local: true,
    channel: {
      id: "daily-summary-planit",
      legacyId: "daily-summary",
      nameKey: "settings.notifications.types.daily_summary.title",
      importance: "DEFAULT",
    },
  },
  [NOTIFICATION_TYPES.SCHEDULE_ACCESS]: {
    defaultEnabled: true,
    local: false,
    channel: {
      id: "schedule-access",
      nameKey: "settings.notifications.types.schedule_access.title",
      importance: "HIGH",
    },
  },
  [NOTIFICATION_TYPES.ACCOUNT_LOGIN]: {
    defaultEnabled: true,
    local: false,
    channel: {
      id: "account-security",
      nameKey: "settings.notifications.account_channel",
      importance: "HIGH",
    },
  },
  [NOTIFICATION_TYPES.ORBIT_GIFT]: {
    defaultEnabled: false,
    local: false,
    androidOnly: true,
    channel: {
      id: "orbit-gifts",
      nameKey: "settings.notifications.types.orbit_gift.title",
      importance: "DEFAULT",
    },
  },
});

export const LOCAL_NOTIFICATION_TYPES = Object.freeze(
  Object.keys(NOTIFICATION_TYPE_CONFIG).filter((type) => NOTIFICATION_TYPE_CONFIG[type].local)
);

export const LOCAL_NOTIFICATION_HORIZON_DAYS = 21;
// Stay below the 64 pending notifications iOS can keep per app.
export const MAX_LOCAL_NOTIFICATIONS = 60;

export const DAILY_SUMMARY_DAYS = Object.freeze({
  TODAY: "today",
  TOMORROW: "tomorrow",
});

export const DEFAULT_DAILY_SUMMARY = Object.freeze({
  time: "20:00",
  day: DAILY_SUMMARY_DAYS.TOMORROW,
});
