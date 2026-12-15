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

export function buildLiveClasses(schedule, { lang = "en", is24Hour, now = new Date(), notificationPreferences }) {
  const clock = getTimeFormat(is24Hour);
  const name = notificationPreferences?.hybrid?.enabled === true ? getScheduleDisplayName(schedule, lang) : null;
  const from = new Date(now);
  // A class that began yesterday can still be running after midnight.
  from.setDate(from.getDate() - 1);
  const occurrences = buildLessonOccurrences(schedule, {
    from, includePast: true, horizonDays: LOCAL_NOTIFICATION_HORIZON_DAYS + 1,
  });
  const gradients = new Map();
  const classes = [];
  for (const { startAt, endAt, lessonIndex, lessonData, subjectId, subject, timeInfo } of occurrences) {
    if (classes.length === MAX_LOCAL_NOTIFICATIONS) break;
    if (!endAt || endAt <= now || endAt <= startAt) continue;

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
    classes.push({
      start: startAt.getTime(),
      end: endAt.getTime(),
      subject: String(lessonData.name || subject.name || t("common.class", lang)).slice(0, 120),
      icon: typeof subject.icon === "string" && /^[a-z0-9_]{1,32}$/.test(subject.icon) ? subject.icon : undefined,
      detail: [clock.range(timeInfo.start, timeInfo.end, "–"), location, name].filter(Boolean).join(" · ").slice(0, 120),
      color,
      gradient: gradients.get(gradient),
      url: createWidgetLessonUrl({ targetDateStr: startAt.toISOString(), lessonIndex }, schedule.id),
    });
  }
  return {
    classes,
    channel: NOTIFICATION_TYPE_CONFIG[NOTIFICATION_TYPES.LIVE_CLASS].channel.id,
    timeLeft: t("widget.time_left", lang),
    ended: t("settings.notifications.types.live_class.ended", lang),
  };
}
