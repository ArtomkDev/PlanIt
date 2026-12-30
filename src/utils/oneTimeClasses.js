import {
  buildLessonOccurrences, buildLessonTimes, formatLocalDateKey, getLessonTimeRange, getScheduleDateLessons, getScheduleDayLessons,
  materializeScheduleLessons, MAX_ONE_TIME_DAYS, normalizeScheduleDate,
} from './scheduleTime';
import {
  createLessonRefFromOccurrence, createLessonRefResolver, detachRemovedDateLessons, replaceTaskLessonRef,
} from './taskLessonLinking';

export { MAX_ONE_TIME_DAYS };
// Past days stay a week so tasks linked to their classes still resolve.
const KEEP_PAST_DAYS = 7;

export const hasOneTimeDay = (schedule, date) => !!getScheduleDateLessons(schedule, date);

function replaceOneTimeDays(schedule, changes, now = new Date(), editedDates = new Set()) {
  const oldest = normalizeScheduleDate(now);
  oldest.setDate(oldest.getDate() - KEEP_PAST_DAYS);
  const cutoff = formatLocalDateKey(oldest);
  const expiredDates = new Set();
  const dateLessons = [];
  for (const entry of Array.isArray(schedule.dateLessons) ? schedule.dateLessons : []) {
    if (typeof entry?.date !== 'string' || !Array.isArray(entry.lessons) || changes.some(day => day.date === entry.date)) continue;
    if (!schedule.liveCode && entry.date < cutoff) expiredDates.add(entry.date);
    else dateLessons.push(entry);
  }
  for (const day of changes) if (day.lessons) dateLessons.push(day);
  // Both sides of a move must fit without silently dropping an earlier change.
  if (dateLessons.length > MAX_ONE_TIME_DAYS) return schedule;
  dateLessons.sort((left, right) => left.date.localeCompare(right.date));
  // An empty list stays so a merge with an older copy cannot bring removed days back.
  const updated = { ...schedule, schedule: schedule.schedule ?? [], dateLessons };
  return detachRemovedDateLessons(schedule, updated, editedDates, expiredDates);
}

export function setOneTimeDay(schedule, date, lessons, now) {
  const key = formatLocalDateKey(date);
  return replaceOneTimeDays(schedule, [{ date: key, lessons }], now, new Set([key]));
}

export const restoreRegularDay = (schedule, date) => setOneTimeDay(schedule, date, null);

const dayLessons = (schedule, date) => materializeScheduleLessons(schedule, getScheduleDayLessons(schedule, date));

function overlaps(schedule, date, lessons, proposed) {
  const times = buildLessonTimes(schedule.start_time || '08:30', Number(schedule.duration) || 45, schedule.breaks || [],
    lessons, schedule.slotDurations);
  return lessons.some((lesson, index) => {
    if (!lesson) return false;
    const { start, end } = getLessonTimeRange(date, times[index]);
    return start && end > start && proposed.start < end && start < proposed.end;
  });
}

const timed = (lesson, start, end) => {
  const next = { ...lesson, timeMode: 'custom', startTime: start, endTime: end };
  delete next.slotNumber;
  return next;
};

function followMovedClass(before, after, sourceDate, lessonIndex, date, placed) {
  if (before === after || !Array.isArray(after.tasks) || !after.tasks.length) return after;
  const resolve = createLessonRefResolver(before);
  const sourceKey = formatLocalDateKey(sourceDate);
  const target = buildLessonOccurrences(after, { from: date, horizonDays: 1, includePast: true })
    .find(occurrence => occurrence.lessonData === placed);
  const ref = target && createLessonRefFromOccurrence(after, target);
  if (!ref) return after;
  const tasks = after.tasks.map(task => {
    if (!task?.lessonRef?.date || formatLocalDateKey(task.lessonRef.date) !== sourceKey) return task;
    const occurrence = resolve(task.lessonRef);
    if (occurrence?.lessonIndex !== lessonIndex) return task;
    return replaceTaskLessonRef(task, occurrence, ref);
  });
  return tasks.some((task, index) => task !== after.tasks[index]) ? { ...after, tasks } : after;
}

// A conflict returns null. At the date limit the original schedule stays unchanged.
// A moved class leaves an empty place so other classes on that date keep their positions for linked tasks.
export function planOneTimeClass(schedule, { operation, date, fromDate, lessonIndex, lesson, start, end }, now) {
  const proposed = getLessonTimeRange(date, { start, end });
  if (!proposed.start || !(proposed.end > proposed.start)) return null;
  if (operation === 'addClass') {
    const lessons = dayLessons(schedule, date);
    if (overlaps(schedule, date, lessons, proposed)) return null;
    return setOneTimeDay(schedule, date, [...lessons, timed(lesson, start, end)], now);
  }
  const sourceDate = operation === 'moveClass' ? fromDate : date;
  const source = dayLessons(schedule, sourceDate);
  if (!source[lessonIndex]) return null;
  const placed = timed(source[lessonIndex], start, end);
  const remaining = source.map((item, index) => index === lessonIndex ? null : item);
  if (formatLocalDateKey(sourceDate) === formatLocalDateKey(date)) {
    if (overlaps(schedule, date, remaining, proposed)) return null;
    const next = setOneTimeDay(schedule, date, source.map((item, index) => index === lessonIndex ? placed : item), now);
    return followMovedClass(schedule, next, sourceDate, lessonIndex, date, placed);
  }
  const destination = dayLessons(schedule, date);
  if (overlaps(schedule, date, destination, proposed)) return null;
  const next = replaceOneTimeDays(schedule, [
    { date: formatLocalDateKey(sourceDate), lessons: remaining },
    { date: formatLocalDateKey(date), lessons: [...destination, placed] },
  ], now);
  return followMovedClass(schedule, next, sourceDate, lessonIndex, date, placed);
}
