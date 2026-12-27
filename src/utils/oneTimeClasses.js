import {
  buildLessonOccurrences, buildLessonTimes, formatLocalDateKey, getScheduleDateLessons, getScheduleDayLessons,
  materializeScheduleLessons, normalizeScheduleDate, parseTimeToMinutes,
} from './scheduleTime';
import { createLessonRefFromOccurrence, createLessonRefResolver } from './taskLessonLinking';

export const MAX_ONE_TIME_DAYS = 60;
// Past days stay a week so tasks linked to their classes still resolve.
const KEEP_PAST_DAYS = 7;

export const hasOneTimeDay = (schedule, date) => !!getScheduleDateLessons(schedule, date);

export function setOneTimeDay(schedule, date, lessons, now = new Date()) {
  const key = formatLocalDateKey(date);
  const oldest = normalizeScheduleDate(now);
  oldest.setDate(oldest.getDate() - KEEP_PAST_DAYS);
  const cutoff = formatLocalDateKey(oldest);
  const kept = (Array.isArray(schedule.dateLessons) ? schedule.dateLessons : [])
    .filter(entry => entry?.date !== key && entry?.date >= cutoff && Array.isArray(entry.lessons));
  const dateLessons = lessons ? [...kept, { date: key, lessons }] : kept;
  dateLessons.sort((left, right) => left.date.localeCompare(right.date));
  // An empty list stays so a merge with an older copy cannot bring removed days back.
  return { ...schedule, dateLessons: dateLessons.slice(-MAX_ONE_TIME_DAYS) };
}

export const restoreRegularDay = (schedule, date) => setOneTimeDay(schedule, date, null);

const dayLessons = (schedule, date) => materializeScheduleLessons(schedule, getScheduleDayLessons(schedule, date));

function overlaps(schedule, lessons, start, end) {
  const from = parseTimeToMinutes(start);
  const to = parseTimeToMinutes(end);
  const times = buildLessonTimes(schedule.start_time || '08:30', Number(schedule.duration) || 45, schedule.breaks || [],
    lessons, schedule.slotDurations);
  return lessons.some((lesson, index) => {
    if (!lesson) return false;
    const lessonStart = parseTimeToMinutes(times[index]?.start);
    const lessonEnd = parseTimeToMinutes(times[index]?.end);
    return lessonStart !== null && lessonEnd !== null && from < lessonEnd && lessonStart < to;
  });
}

const timed = (lesson, start, end) => {
  const next = { ...lesson, timeMode: 'custom', startTime: start, endTime: end };
  delete next.slotNumber;
  return next;
};

function followMovedClass(before, after, sourceDate, lessonIndex, date, placed) {
  if (!Array.isArray(before.tasks) || !before.tasks.length) return after;
  const resolve = createLessonRefResolver(before);
  const sourceKey = formatLocalDateKey(sourceDate);
  const target = buildLessonOccurrences(after, { from: date, horizonDays: 1, includePast: true })
    .find(occurrence => occurrence.lessonData === placed);
  const ref = target && createLessonRefFromOccurrence(after, target);
  if (!ref) return after;
  const tasks = before.tasks.map(task => {
    const occurrence = task?.lessonRef && resolve(task.lessonRef);
    return occurrence && occurrence.lessonIndex === lessonIndex && formatLocalDateKey(occurrence.date) === sourceKey
      ? { ...task, lessonRef: { ...task.lessonRef, ...ref } } : task;
  });
  return tasks.some((task, index) => task !== before.tasks[index]) ? { ...after, tasks } : after;
}

// Applies a class change to single dates only. Returns null when it overlaps another class.
// A moved class leaves an empty place so other classes on that date keep their positions for linked tasks.
export function planOneTimeClass(schedule, { operation, date, fromDate, lessonIndex, lesson, start, end }, now) {
  if (operation === 'addClass') {
    const lessons = dayLessons(schedule, date);
    if (overlaps(schedule, lessons, start, end)) return null;
    return setOneTimeDay(schedule, date, [...lessons, timed(lesson, start, end)], now);
  }
  const sourceDate = operation === 'moveClass' ? fromDate : date;
  const source = dayLessons(schedule, sourceDate);
  if (!source[lessonIndex]) return null;
  const placed = timed(source[lessonIndex], start, end);
  const remaining = source.map((item, index) => index === lessonIndex ? null : item);
  if (formatLocalDateKey(sourceDate) === formatLocalDateKey(date)) {
    if (overlaps(schedule, remaining, start, end)) return null;
    const next = setOneTimeDay(schedule, date, source.map((item, index) => index === lessonIndex ? placed : item), now);
    return followMovedClass(schedule, next, sourceDate, lessonIndex, date, placed);
  }
  const destination = dayLessons(schedule, date);
  if (overlaps(schedule, destination, start, end)) return null;
  const next = setOneTimeDay(setOneTimeDay(schedule, sourceDate, remaining, now), date, [...destination, placed], now);
  return followMovedClass(schedule, next, sourceDate, lessonIndex, date, placed);
}
