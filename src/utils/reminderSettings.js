export const REMINDER_PRESET_MINUTES = [5, 10, 15, 30, 60];
export const REMINDER_MINUTES_MIN = 0;
export const REMINDER_MINUTES_MAX = 1440;
export const DEFAULT_REMINDER_MINUTES = 5;
export const CUSTOM_REMINDER_FALLBACK_MINUTES = 45;

export const clampReminderMinutes = (value, fallback = DEFAULT_REMINDER_MINUTES) => {
  if (
    value === null
    || value === undefined
    || typeof value === "boolean"
    || (typeof value === "string" && !value.trim())
  ) {
    return fallback;
  }
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(REMINDER_MINUTES_MAX, Math.max(REMINDER_MINUTES_MIN, Math.round(number)));
};

const isReminderObject = (value) => (
  value && typeof value === "object" && !Array.isArray(value)
);

export const normalizeReminder = (value, options = {}) => {
  if (!isReminderObject(value)) return undefined;

  const enabled = value.enabled === true || value.enabled === "true";
  const disabled = value.enabled === false || value.enabled === "false";

  if (enabled) {
    return {
      enabled: true,
      minutesBefore: clampReminderMinutes(
        value.minutesBefore,
        options.enabledFallbackMinutes ?? DEFAULT_REMINDER_MINUTES
      ),
    };
  }

  if (disabled) {
    return { enabled: false };
  }

  return undefined;
};

export const getDefaultReminder = (preferences) => ({
  enabled: true,
  minutesBefore: clampReminderMinutes(preferences?.defaultReminderMinutes),
});

// A missing schedule reminder means Auto. Resolve it only for display or delivery.
export const normalizeScheduleReminder = (value, preferences) => (
  normalizeReminder(value) || getDefaultReminder(preferences)
);

export const normalizeSubjectReminder = (value) => normalizeReminder(value);

export const resolveEffectiveReminder = (scheduleReminder, subjectReminder, preferences) => (
  normalizeSubjectReminder(subjectReminder) || normalizeScheduleReminder(scheduleReminder, preferences)
);

export const getReminderSelectionId = (reminder, inheritId = "default") => {
  const normalized = normalizeSubjectReminder(reminder);
  if (!normalized) return inheritId;
  if (!normalized.enabled) return "off";
  if (REMINDER_PRESET_MINUTES.includes(normalized.minutesBefore)) {
    return String(normalized.minutesBefore);
  }
  return "custom";
};
