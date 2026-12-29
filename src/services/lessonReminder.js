import { t } from "../utils/i18n";
import { getOccurrenceDisplayTimes } from "../utils/scheduleTime";
import { formatDurationLabel, formatLessonLocation } from "../utils/scheduleDisplay";
import { createWidgetLessonUrl } from "../widgets/widgetLinking";

const safeIdentifierPart = (value) => (
  String(value || "unknown")
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 64)
);

// The cloud occurrence uses the phone’s calendar date, but the identifier needs the UTC instant.
export function lessonReminderContent(scheduleId, occurrence, reminder, clock, lang, startAt = occurrence.startAt, deviceClock) {
  const times = getOccurrenceDisplayTimes(occurrence, deviceClock);
  const subject = occurrence.subject?.name || t("common.class", lang);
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
    clock.range(times.start, times.end, "–"),
    location,
  ].filter(Boolean).join(" · ");
  const identifier = [
    "lesson-reminder",
    encodeURIComponent(scheduleId),
    startAt.toISOString().replace(/[^0-9]/g, "").slice(0, 12),
    occurrence.dayIndex,
    occurrence.lessonIndex,
    safeIdentifierPart(occurrence.subjectId),
    reminder.minutesBefore,
  ].join("-");
  const content = {
    title,
    body,
    data: {
      scheduleId,
      subjectId: occurrence.subjectId,
      lessonIndex: occurrence.lessonIndex,
      dayIndex: occurrence.dayIndex,
      weekKey: occurrence.weekKey,
      startAt: startAt.toISOString(),
      subject,
      start: times.start,
      end: times.end || null,
      location,
      url: createWidgetLessonUrl({
        targetDateStr: occurrence.startAt.toISOString(),
        lessonIndex: occurrence.lessonIndex,
      }, scheduleId),
    },
  };
  return { identifier, content };
}
