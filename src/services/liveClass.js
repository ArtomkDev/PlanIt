import { isVisibleSubjectIcon } from '../config/subjectIconPacks.cjs';
import { getTimeFormat } from "../utils/timeFormat";
import { buildLessonOccurrences, getOccurrenceDisplayTimes } from "../utils/scheduleTime";
import { formatLessonLocation, getScheduleDisplayName } from "../utils/scheduleDisplay";
import { t } from "../utils/i18n";
import {
  LOCAL_NOTIFICATION_HORIZON_DAYS,
  MAX_LOCAL_NOTIFICATIONS,
  NOTIFICATION_TYPES,
  NOTIFICATION_TYPE_CONFIG,
} from "../config/notificationTypes";
import { getWidgetLessonPaint } from "../widgets/scheduleCore";
import { getWidgetGradient } from "../widgets/widgetCycle";
import { createWidgetLessonUrl } from "../widgets/widgetLinking";

// Cards for the classes of all given schedules, with a `break` card between two classes of the same day.
export function buildLivePlan(schedules, { lang = "en", is24Hour, now = new Date(), notificationPreferences, deviceClock }) {
  const clock = getTimeFormat(is24Hour);
  const hybrid = notificationPreferences?.hybrid?.enabled === true;
  const from = new Date(deviceClock ? deviceClock.wallTime(now.getTime()) : now);
  const instant = date => deviceClock ? deviceClock.instant(date.getTime()) : date.getTime();
  // A class that began yesterday can still be running after midnight.
  from.setDate(from.getDate() - 1);
  const gradients = new Map();

  const lessonUrl = (schedule, { startAt, lessonIndex }, kind) => createWidgetLessonUrl({
    targetDateStr: startAt.toISOString(), lessonIndex, ...(kind && { kind }),
  }, schedule.id);

  const card = (schedule, occurrence, start, end, kind) => {
    const { lessonData, subjectId, subject } = occurrence;
    const timeInfo = getOccurrenceDisplayTimes(occurrence, deviceClock);
    const { color, gradient } = getWidgetLessonPaint(schedule, lessonData, subjectId, subject, { preferArtwork: true });
    if (gradient && !gradients.has(gradient)) {
      const display = getWidgetGradient(gradient);
      // ActivityKit limits the entire payload to 4 KB.
      if (display?.stops.length > 24) {
        const stops = display.stops;
        display.stops = Array.from({ length: 24 }, (_, i) => stops[Math.round(i * (stops.length - 1) / 23)]);
      }
      gradients.set(gradient, display);
    }
    const location = formatLessonLocation(
      lessonData.building ?? subject.building, lessonData.room ?? subject.room, lang,
    ) || lessonData.cabinet || subject.cabinet;
    const name = hybrid ? getScheduleDisplayName(schedule, lang) : null;
    return {
      ...(kind && { kind }),
      start, end,
      subject: String(lessonData.name || subject.name || t("common.class", lang)).slice(0, 120),
      icon: typeof subject.icon === "string" && isVisibleSubjectIcon(subject.icon) && /^[a-z0-9_]{1,32}$/.test(subject.icon) ? subject.icon : undefined,
      detail: [clock.range(timeInfo.start, timeInfo.end, "–"), location, name].filter(Boolean).join(" · ").slice(0, 120),
      color,
      gradient: gradients.get(gradient),
      url: lessonUrl(schedule, occurrence, kind),
    };
  };

  const lessons = schedules.flatMap(schedule => buildLessonOccurrences(schedule, {
    from, includePast: true, horizonDays: LOCAL_NOTIFICATION_HORIZON_DAYS + 1,
  }).filter(({ endAt }) => endAt).map(occurrence => ({
    schedule, occurrence, start: instant(occurrence.startAt), end: instant(occurrence.endAt),
  })))
    // A skipped hour can erase a class or make two different local starts coincide.
    .filter(({ start, end }) => end > start)
    .sort((a, b) => {
      const order = a.start - b.start || a.end - b.end;
      if (order) return order;
      // The same class must own the preceding break regardless of device or Firestore order.
      const left = lessonUrl(a.schedule, a.occurrence);
      const right = lessonUrl(b.schedule, b.occurrence);
      return left < right ? -1 : left > right ? 1 : 0;
    });

  const classes = [];
  let latest = null;
  for (const { schedule, occurrence, start, end } of lessons) {
    if (classes.length >= MAX_LOCAL_NOTIFICATIONS) break;
    const day = occurrence.date.getTime();
    if (latest && start > latest.end && start > now && latest.day === day) {
      // The break leads to the next class: its name, colors and link.
      classes.push(card(schedule, occurrence, latest.end, start, "break"));
    }
    if (!latest || end > latest.end) latest = { day, end };
    if (end > now) classes.push(card(schedule, occurrence, start, end));
  }

  return {
    classes: classes.slice(0, MAX_LOCAL_NOTIFICATIONS),
    channel: NOTIFICATION_TYPE_CONFIG[NOTIFICATION_TYPES.LIVE_CLASS].channel.id,
    timeLeft: t("widget.time_left", lang),
    startsIn: t("widget.starts_in", lang),
    ended: t("settings.notifications.types.live_class.ended", lang),
  };
}
