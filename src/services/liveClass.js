import { isVisibleSubjectIcon } from '../config/subjectIconPacks.cjs';
import { getTimeFormat } from "../utils/timeFormat";
import { buildLessonOccurrences } from "../utils/scheduleTime";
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
export function buildLivePlan(schedules, { lang = "en", is24Hour, now = new Date(), notificationPreferences }) {
  const clock = getTimeFormat(is24Hour);
  const hybrid = notificationPreferences?.hybrid?.enabled === true;
  const from = new Date(now);
  // A class that began yesterday can still be running after midnight.
  from.setDate(from.getDate() - 1);
  const gradients = new Map();

  const lessonUrl = (schedule, { startAt, lessonIndex }, kind) => createWidgetLessonUrl({
    targetDateStr: startAt.toISOString(), lessonIndex, ...(kind && { kind }),
  }, schedule.id);

  const card = (schedule, occurrence, kind) => {
    const { startAt, endAt, lessonData, subjectId, subject, timeInfo } = occurrence;
    const { color, gradient } = getWidgetLessonPaint(schedule, lessonData, subjectId, subject);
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
      start: startAt.getTime(),
      end: endAt.getTime(),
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
  }).filter(({ startAt, endAt }) => endAt && endAt > startAt).map(occurrence => ({ schedule, occurrence })))
    .sort((a, b) => {
      const order = a.occurrence.startAt - b.occurrence.startAt || a.occurrence.endAt - b.occurrence.endAt;
      if (order) return order;
      // The same class must own the preceding break regardless of device or Firestore order.
      const left = lessonUrl(a.schedule, a.occurrence);
      const right = lessonUrl(b.schedule, b.occurrence);
      return left < right ? -1 : left > right ? 1 : 0;
    });

  const classes = [];
  let latest = null;
  for (const { schedule, occurrence } of lessons) {
    if (classes.length >= MAX_LOCAL_NOTIFICATIONS) break;
    const { startAt, endAt } = occurrence;
    if (latest && startAt > latest.endAt && startAt > now
      && latest.startAt.toDateString() === startAt.toDateString()) {
      // The break leads to the next class: its name, colors and link.
      classes.push({ ...card(schedule, occurrence, "break"), start: latest.endAt.getTime(), end: startAt.getTime() });
    }
    if (!latest || endAt > latest.endAt) latest = occurrence;
    if (endAt > now) classes.push(card(schedule, occurrence));
  }

  return {
    classes: classes.slice(0, MAX_LOCAL_NOTIFICATIONS),
    channel: NOTIFICATION_TYPE_CONFIG[NOTIFICATION_TYPES.LIVE_CLASS].channel.id,
    timeLeft: t("widget.time_left", lang),
    startsIn: t("widget.starts_in", lang),
    ended: t("settings.notifications.types.live_class.ended", lang),
  };
}
