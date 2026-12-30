import { t } from "./i18n";

export const DEFAULT_SCHEDULE_NAME_KEY = "common.default_schedule";

export const formatReminderTime = (reminder, lang) => {
  if (!reminder.enabled) return t("schedule.reminders.off", lang);
  return reminder.minutesBefore === 0
    ? t("schedule.reminders.at_start", lang)
    : t("schedule.reminders.before_minutes", lang, { minutes: reminder.minutesBefore });
};

export const formatAutoReminder = (defaultReminder, lang) => (
  t("schedule.reminders.auto_with_value", lang, { value: formatReminderTime(defaultReminder, lang) })
);

// Unnamed schedules store one of these and are displayed in the current UI language.
const DEFAULT_SCHEDULE_NAMES = new Set([
  "Основний розклад",
  "Main schedule",
  "Назва розкладу",
  "Schedule name",
]);

export const isDefaultScheduleName = (name) => (
  typeof name === "string" && DEFAULT_SCHEDULE_NAMES.has(name.trim())
);

// "45 хв" below an hour, "4 год 30 хв" from an hour on.
export const formatDurationLabel = (minutes, lang) => {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const minuteLabel = `${rest} ${t("schedule.main_screen.minutes", lang)}`;
  if (!hours) return minuteLabel;
  const hourLabel = `${hours} ${t("schedule.main_screen.hours", lang)}`;
  return rest ? `${hourLabel} ${minuteLabel}` : hourLabel;
};

// A bare number is labelled, so building 1 and room 204 do not read as 1204; typed words stay as they are.
// The room comes first: cards and widgets cut the end of a long place, and the building alone does not lead to a class.
export const formatLessonLocation = (building, room, lang) => [
  [room, "common.room_short"], [building, "common.building_short"],
].map(([value, key]) => {
  const text = String(value ?? "").trim();
  return /^\d/.test(text) ? t(key, lang, { value: text }) : text;
}).filter(Boolean).join(", ");

const getScheduleName = (
  schedule,
  lang,
  fallback = t("common.untitled", lang)
) => {
  const nameKey = typeof schedule?.nameKey === "string" ? schedule.nameKey.trim() : "";
  if (nameKey) return t(nameKey, lang);

  const name = typeof schedule?.name === "string" ? schedule.name.trim() : "";
  if (!name) return fallback;

  if (isDefaultScheduleName(name)) {
    return t(DEFAULT_SCHEDULE_NAME_KEY, lang);
  }

  return name;
};

export function getScheduleDisplayName(schedule, lang, fallback) {
  if (schedule?.liveCode && !schedule.version) return t('schedule.loading', lang);
  const name = getScheduleName(schedule, lang, fallback);
  return schedule?.liveCode ? t('share.live_label', lang, { name }) : name;
}

export function getScheduleListLabels(schedule, lang, publishedScheduleIds, fallback) {
  const buttonTitle = getScheduleDisplayName(schedule, lang, fallback);
  const name = schedule?.liveCode && schedule.version ? getScheduleName(schedule, lang, fallback) : buttonTitle;
  const published = !schedule?.liveCode && !!publishedScheduleIds?.has(schedule?.id);
  const label = published ? t('share.sharing_live_label', lang, { name }) : buttonTitle;
  return { name, label, buttonTitle, published };
}

export function getScheduleCopyName(schedule, existingSchedules, lang, { keepOriginalName = false } = {}) {
  const originalName = getScheduleName(schedule, lang);
  const names = new Set(existingSchedules.filter(item => !item.isDeleted)
    .map(item => getScheduleDisplayName(item, lang)));
  if (keepOriginalName && !names.has(originalName)) return originalName;

  const baseName = t('settings.schedule_switcher.copy_name', lang, { name: originalName });
  let name = baseName;
  let number = 2;
  while (names.has(name)) name = `${baseName} (${number++})`;
  return name;
}
