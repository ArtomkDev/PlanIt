// Bundled at deploy time with the same occurrence, formatting and color logic as the app.
import { buildLiveClasses } from '../../src/services/liveClass.js';
import { lessonReminderContent } from '../../src/services/lessonReminder.js';
import { buildLessonOccurrences } from '../../src/utils/scheduleTime.js';
import { resolveEffectiveReminder } from '../../src/utils/reminderSettings.js';
import { getTimeFormat } from '../../src/utils/timeFormat.js';
import { getScheduleDisplayName } from '../../src/utils/scheduleDisplay.js';
import { getHybridSettings, getNotificationScheduleIds, isNotificationTypeEnabled } from '../../src/utils/notificationPreferences.js';
import { LOCAL_NOTIFICATION_HORIZON_DAYS, NOTIFICATION_TYPES } from '../../src/config/notificationTypes.js';

export function liveScheduleIds(activeId, preferences) {
  if (!isNotificationTypeEnabled(preferences, NOTIFICATION_TYPES.LIVE_CLASS)) return new Set();
  return getNotificationScheduleIds(activeId, getHybridSettings(preferences));
}

// Project the phone's calendar onto the worker's clock without changing process.env.TZ
// (concurrent requests on the same instance may have different time zones).
function deviceClock(timeZone) {
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
  });
  const wallTime = ms => {
    const parts = Object.fromEntries(format.formatToParts(ms).map(p => [p.type, Number(p.value)]));
    return new Date(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second, ms % 1000).getTime();
  };
  const instant = local => {
    // Match Date's earlier offset for an ambiguous fall hour and advance through a spring gap.
    const before = local - 43200000;
    const candidate = local - (wallTime(before) - before);
    const delta = local - wallTime(candidate);
    return delta && wallTime(candidate + delta) === local ? candidate + delta : candidate;
  };
  return { wallTime, instant };
}

export function liveClassPlan(schedules, preferences, live, now) {
  const clock = deviceClock(live.zone);
  const options = { lang: live.lang, is24Hour: live.is24Hour, notificationPreferences: preferences,
    now: new Date(clock.wallTime(now)) };
  const plans = schedules.map(schedule => buildLiveClasses(schedule, options));
  const classes = plans.flatMap(plan => plan.classes).map(lesson => ({
    ...lesson, start: clock.instant(lesson.start), end: clock.instant(lesson.end),
  })).filter(item => item.end > now && item.start < item.end);
  // Use the same ordering as ClassActivityScheduler, independent of Firestore document order.
  const lesson = classes.filter(item => item.start <= now)
    .sort((a, b) => b.start - a.start || a.end - b.end || (a.url < b.url ? -1 : a.url > b.url ? 1 : 0))[0];
  const wake = classes.reduce((next, item) => item.start > now ? Math.min(next, item.start) : next,
    lesson?.end ?? Infinity);
  if (!lesson) return Number.isFinite(wake) ? { wake } : {};
  return { current: { lesson, timeLeft: plans[0].timeLeft, ended: plans[0].ended }, wake };
}

// Only bridge edits the device hasn't acknowledged. At-start alerts belong to ActivityKit.
export function missingReminderCandidates(schedules, settings, sub, live, now) {
  const prefs = settings?.notificationPreferences;
  if (!sub.lessons || !live.reminders || !isNotificationTypeEnabled(prefs, NOTIFICATION_TYPES.LESSON_REMINDER)) return [];
  const clock = deviceClock(live.zone);
  const from = new Date(clock.wallTime(now));
  const format = getTimeFormat(live.is24Hour);
  const candidates = [];
  for (const schedule of schedules) {
    const version = schedule.id === sub.scheduleId ? sub.version : sub.versions?.[schedule.id] ?? 0;
    if (schedule.version <= version && !(settings?.version > sub.settingsVersion)) continue;
    const name = prefs?.hybrid?.enabled ? getScheduleDisplayName(schedule, live.lang) : null;
    for (const occurrence of buildLessonOccurrences(schedule, { from, horizonDays: LOCAL_NOTIFICATION_HORIZON_DAYS })) {
      const reminder = resolveEffectiveReminder(schedule.reminder, occurrence.subject.reminder, prefs);
      if (!reminder.enabled || !reminder.minutesBefore) continue;
      const start = clock.instant(occurrence.startAt.getTime());
      const fireAt = start - reminder.minutesBefore * 60000;
      if (fireAt < now - 30000 || start <= now) continue;
      const { identifier, content } = lessonReminderContent(schedule.id, occurrence, reminder, format, live.lang, new Date(start));
      candidates.push({ identifier, fireAt, start, title: content.title,
        body: [content.body, name].filter(Boolean).join(' · '), url: content.data.url });
    }
  }
  return candidates;
}
