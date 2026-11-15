import {
  buildLessonTimes,
  buildScheduleSlots,
  calculateScheduleWeek,
  getLastMondayDate,
  extendScheduleSlots,
  getLessonSlotNumber,
  SPARE_SLOT_LIMIT,
  getScheduleWeekNumbers,
  prepareScheduleDays,
} from "./scheduleTime";

const SATURDAY_INDEX = 5;
const SUNDAY_INDEX = 6;

const getSlots = (schedule) => buildScheduleSlots(
  schedule?.start_time || "08:30", Number(schedule?.duration) || 45, schedule?.breaks || [], schedule?.slotDurations,
);

const getDayLessonLists = (schedule, dayIndex) => getScheduleWeekNumbers(schedule?.repeat)
  .map((week) => schedule?.schedule?.[dayIndex]?.[`week${week}`])
  .filter(Array.isArray);

const hasLessonsOnDay = (schedule, dayIndex) => (
  getDayLessonLists(schedule, dayIndex).some((lessons) => lessons.some(Boolean))
);

// The last slot any week of the cycle uses, so rows stay in place while moving between weeks.
const getLastUsedSlotNumber = (schedule, slots) => {
  let last = 0;
  for (let dayIndex = 0; dayIndex <= SUNDAY_INDEX; dayIndex += 1) {
    for (const lessons of getDayLessonLists(schedule, dayIndex)) {
      const times = buildLessonTimes(
        schedule.start_time || "08:30", Number(schedule.duration) || 45, schedule.breaks || [], lessons, schedule.slotDurations,
      );
      lessons.forEach((lesson, index) => {
        if (!lesson) return;
        last = Math.max(last, getLessonSlotNumber(lesson, times[index], slots) ?? 0);
      });
    }
  }
  return last;
};

export const getWeekGridDayIndexes = (schedule) => {
  const showSunday = hasLessonsOnDay(schedule, SUNDAY_INDEX);
  const showSaturday = hasLessonsOnDay(schedule, SATURDAY_INDEX);
  return [0, 1, 2, 3, 4, ...(showSaturday ? [SATURDAY_INDEX] : []), ...(showSunday ? [SUNDAY_INDEX] : [])];
};

const rowKey = (start, end) => `${start}/${end}`;

const overlaps = (left, right) => left.start < right.end && right.start < left.end;

// The time a row stands for: one of the schedule's slots or a class's own time.
export const getWeekGridRowTime = (row) => (row.number != null
  ? { slotNumber: row.number }
  : { startTime: row.start, endTime: row.end });

export const getCycleWeekStart = (schedule, week, referenceDate = new Date()) => {
  const start = getLastMondayDate(referenceDate);
  start.setDate(start.getDate() + (week - calculateScheduleWeek(schedule, start)) * 7);
  return start;
};

export const buildWeekGrid = (
  schedule, dateInWeek, getPreparedDay = prepareScheduleDays(schedule),
  { showAllSlots = false, dayIndexes = getWeekGridDayIndexes(schedule), weekNumber } = {},
) => {
  const weekStart = getLastMondayDate(dateInWeek);
  const days = dayIndexes.map((dayIndex) => {
    const date = new Date(weekStart);
    date.setDate(weekStart.getDate() + dayIndex);
    const lessons = getPreparedDay(date, weekNumber).timeline.filter((entry) => entry.type === "lesson").map((entry) => entry.lesson);
    return { date, dayIndex, lessons };
  });

  const slots = getSlots(schedule);
  const lastSlotNumber = showAllSlots ? slots.length : getLastUsedSlotNumber(schedule, slots);
  const rows = new Map(slots.filter((slot) => slot.number <= lastSlotNumber).map((slot) => [
    `slot:${slot.number}`,
    { key: `slot:${slot.number}`, number: slot.number, start: slot.start, end: slot.end, cells: days.map(() => []) },
  ]));

  days.forEach((day, column) => {
    for (const lesson of day.lessons) {
      const { start, end } = lesson.timeInfo;
      const key = lesson.slotNumber == null ? `time:${rowKey(start, end)}` : `slot:${lesson.slotNumber}`;
      if (!rows.has(key)) {
        rows.set(key, { key, number: lesson.slotNumber, start, end, cells: days.map(() => []) });
      }
      rows.get(key).cells[column].push(lesson);
    }
  });

  const sortedRows = [...rows.values()].sort((left, right) => left.start.localeCompare(right.start) || left.end.localeCompare(right.end));
  // The slots after the last one in use: a grid offers them while a class is dragged, so it can grow downwards.
  const spareRows = getSlots(extendScheduleSlots(schedule, slots.length + SPARE_SLOT_LIMIT))
    .filter((slot) => slot.number > lastSlotNumber && !rows.has(`slot:${slot.number}`)).map((slot) => ({
    key: `slot:${slot.number}`, number: slot.number, start: slot.start, end: slot.end, spare: true, cells: days.map(() => []),
  }));
  // A slot and an own time can overlap, so an empty cell is blocked when another class of that day takes part of it.
  for (const row of [...sortedRows, ...spareRows]) {
    row.blocked = days.map((day, column) => !row.cells[column].length
      && day.lessons.some((lesson) => overlaps(lesson.timeInfo, row)));
  }
  return {
    weekStart,
    days,
    rows: sortedRows,
    spareRows,
    hasLessons: days.some((day) => day.lessons.length > 0),
  };
};

