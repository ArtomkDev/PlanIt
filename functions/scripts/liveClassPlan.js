// Bundled at deploy time with the same occurrence, formatting and color logic as the app.
import { buildLivePlan } from '../../src/services/liveClass.js';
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
  const dayMs = 86400000;
  const offsets = new Map();
  const skipped = new Map();
  const offsetAt = day => {
    if (!offsets.has(day)) offsets.set(day, wallTime(day * dayMs) - day * dayMs);
    return offsets.get(day);
  };
  const instant = local => {
    // The surrounding UTC days cover every phone offset. Only resolve individual
    // minutes near a clock change, preferring the earlier occurrence of a repeated hour.
    const day = Math.floor(local / dayMs);
    const candidate = local - offsetAt(day - 1);
    const adjusted = local - offsetAt(day + 2);
    if (candidate === adjusted || wallTime(candidate) === local) return candidate;
    if (wallTime(adjusted) === local) return adjusted;

    // Neither offset can represent this minute. Match the first valid minute on the phone.
    let low = Math.floor(Math.min(candidate, adjusted) / 60000);
    let high = Math.ceil(Math.max(candidate, adjusted) / 60000);
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      if (wallTime(middle * 60000) < local) low = middle;
      else high = middle;
    }
    const resolved = high * 60000;
    skipped.set(local, new Date(wallTime(resolved)));
    return resolved;
  };
  return { wallTime, instant, localDate: date => skipped.get(date.getTime()) ?? date };
}

export function liveClassPlan(schedules, preferences, live, now) {
  const options = { lang: live.lang, is24Hour: live.is24Hour, notificationPreferences: preferences,
    now: new Date(now), deviceClock: deviceClock(live.zone) };
  const plan = buildLivePlan(schedules, options);
  const { classes } = plan;
  // Use the same ordering as ClassActivityScheduler, independent of Firestore document order.
  const lesson = classes.filter(item => item.start <= now)
    .sort((a, b) => b.start - a.start || a.end - b.end || (a.url < b.url ? -1 : a.url > b.url ? 1 : 0))[0];
  const wake = classes.reduce((next, item) => item.start > now ? Math.min(next, item.start) : next,
    lesson?.end ?? Infinity);
  if (!lesson) return Number.isFinite(wake) ? { wake } : {};
  const timeLeft = lesson.kind === 'break' ? plan.startsIn : plan.timeLeft;
  return { current: { lesson, timeLeft, ended: plan.ended }, wake };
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
      if (occurrence.endAt && clock.instant(occurrence.endAt.getTime()) <= start) continue;
      const { identifier, content } = lessonReminderContent(schedule.id, occurrence, reminder, format, live.lang, new Date(start), clock);
      candidates.push({ identifier, fireAt, start, title: content.title,
        body: [content.body, name].filter(Boolean).join(' · '), url: content.data.url });
    }
  }
  return candidates;
}
