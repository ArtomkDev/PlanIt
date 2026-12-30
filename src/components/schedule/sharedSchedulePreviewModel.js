import {
  buildLessonTimes, buildScheduleSlots, calculateScheduleWeek, formatLocalDateKey, getInitialScheduleDate,
  getLessonSubjectId, getLessonTimeRange, getScheduleDayIndex, getScheduleDayLessons,
  normalizeScheduleDate, scheduleDayAtOffset,
} from '../../utils/scheduleTime';
import { buildScheduleExport } from '../../utils/scheduleExport';
import { hasScheduleDataChanged } from '../../utils/scheduleDataFingerprint';

const dayLessonTimes = (schedule, date) => {
  const lessons = getScheduleDayLessons(schedule, date);
  const times = buildLessonTimes(schedule?.start_time || '08:30', schedule?.duration || 45,
    schedule?.breaks || [], lessons, schedule?.slotDurations);
  return lessons.flatMap((lesson, index) => {
    if (!getLessonSubjectId(lesson) && lesson?.subjectDeleted !== true) return [];
    const { start, end } = getLessonTimeRange(date, times[index]);
    return start && end > start ? [{ start, end }] : [];
  });
};

const selectDate = (schedule, date) => ({ week: String(calculateScheduleWeek(schedule, date)), day: getScheduleDayIndex(date), date });

const daysFromToday = (now, start, count) => {
  const today = normalizeScheduleDate(now);
  return Array.from({ length: count }, (_, index) => scheduleDayAtOffset(today, start + index));
};

const hasUnfinishedLesson = (schedule, date, now) => dayLessonTimes(schedule, date).some(({ end }) => end > now);

const ongoingOvernightDay = (schedule, now) => {
  const [previous] = daysFromToday(now, -1, 1);
  return dayLessonTimes(schedule, previous).some(({ start, end }) => start <= now && end > now) ? previous : null;
};

export const getSharedSchedulePreviewSelection = (schedule, now = new Date()) => {
  const overnight = ongoingOvernightDay(schedule, now);
  if (overnight) return selectDate(schedule, overnight);
  const dayIndex = getScheduleDayIndex(now);
  const upcoming = daysFromToday(now, 0, 7 - dayIndex).find(date => hasUnfinishedLesson(schedule, date, now));
  if (upcoming) return selectDate(schedule, upcoming);
  // An empty week is part of the author's cycle, so it is shown rather than skipped. Only after this
  // week's lessons have ended does the preview move on, and then by one week at most.
  if (!daysFromToday(now, -dayIndex, 7).some(date => dayLessonTimes(schedule, date).length)) return selectDate(schedule, normalizeScheduleDate(now));
  const nextWeek = daysFromToday(now, 7 - dayIndex, 7);
  return selectDate(schedule, nextWeek.find(date => dayLessonTimes(schedule, date).length) || nextWeek[0]);
};

// A numbered week shows the regular grid. A one-time day can still contain unchanged copies of its cards.
export const getSharedSchedulePreviewLiveLessons = (schedule, document, now = new Date()) => {
  let current = null;
  for (const offset of [-1, 0, 1]) {
    const candidate = scheduleDayAtOffset(now, offset);
    const date = offset === 1 ? getInitialScheduleDate(schedule, candidate) : candidate;
    const { week, day } = selectDate(schedule, date);
    const regular = document.weeks.find(item => String(item.number) === week)?.days.find(item => item.index === day)?.lessons || [];
    const lessons = document.oneTimeDays.get(formatLocalDateKey(date)) ?? regular;
    // Exported classes are already in start-time order.
    for (const lesson of lessons) {
      const { start, end } = getLessonTimeRange(date, lesson);
      if (!start || !end || end <= start || end <= now || (current && start <= now)) continue;
      let card = lesson;
      if (lessons !== regular) {
        const matches = regular.filter(item => item.start === lesson.start && !hasScheduleDataChanged(item, lesson));
        card = matches.length === 1 ? matches[0] : null;
      }
      const item = { week, day, date, lesson: card || lesson, hasCard: !!card, start, end };
      if (start > now) return { current, next: item };
      current = item;
    }
  }
  return { current, next: null };
};

const PAGE_WIDTH = 1280;
const FIVE_DAY_COLUMNS = 5;
const EXTRA_COLUMN_WIDTH = 200;

// A Saturday or Sunday column widens the page by one column so cards keep the width of a five-day week
// instead of wrapping every title; up to five columns keep the 1280px width of planitflow.com.
export const getSharedSchedulePreviewPageWidth = (schedule) => {
  const { weeks } = buildScheduleExport(schedule, 'en');
  // Without classes the export keeps all seven days, but the preview then shows only an empty message.
  if (!weeks.some(week => week.days.some(day => day.lessons.length))) return PAGE_WIDTH;
  const columns = Math.max(...weeks.map(week => week.days.length));
  return PAGE_WIDTH + Math.max(0, columns - FIVE_DAY_COLUMNS) * EXTRA_COLUMN_WIDTH;
};

export const getSharedSchedulePreviewRefreshAt = (schedule, now = new Date()) => {
  const tomorrow = scheduleDayAtOffset(now, 1);
  const previous = scheduleDayAtOffset(now, -1);
  const ends = [...dayLessonTimes(schedule, previous), ...dayLessonTimes(schedule, now)]
    .map(({ end }) => end.getTime()).filter(end => end > now.getTime());
  return Math.min(tomorrow.getTime(), ...ends);
};

// One row for each time a class has, so classes that overlap follow one another.
const getTimeRows = (week) => {
  const times = new Map();
  week.days.forEach(day => day.lessons.forEach(({ time, start, end }) => times.set(time, { time, start, end })));
  return [...times.values()].sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end))
    .map(row => ({ ...row, cells: week.days.map(day => day.lessons.filter(lesson => lesson.time === row.time)) }));
};

export const getSharedSchedulePreviewRows = (schedule, week) => {
  const slots = buildScheduleSlots(schedule?.start_time || '08:30', schedule?.duration || 45,
    schedule?.breaks || [], schedule?.slotDurations);
  const occupied = getTimeRows(week);
  if (!occupied.length) return [];
  const latestStart = occupied[occupied.length - 1].start;
  // A slot that a longer class already covers is not free, so it gets no empty row.
  const isCovered = slot => occupied.some(row => row.start < slot.end && slot.start < row.end);
  const isUsed = slot => occupied.some(row => row.start === slot.start && row.end === slot.end);
  const rows = new Map(slots.filter(slot => slot.start <= latestStart && (isUsed(slot) || !isCovered(slot))).map(slot => [
    slot.start + '/' + slot.end, { key: 'slot:' + slot.number, ...slot, cells: week.days.map(() => []) },
  ]));
  occupied.forEach(row => {
    const key = row.start + '/' + row.end;
    rows.set(key, { ...row, key: rows.get(key)?.key || 'time:' + key,
      number: rows.get(key)?.number ?? row.cells.flat().find(lesson => lesson.number)?.number ?? null });
  });
  return [...rows.values()].sort((left, right) => left.start.localeCompare(right.start) || left.end.localeCompare(right.end));
};
