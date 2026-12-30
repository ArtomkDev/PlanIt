import {
  buildScheduleSlots,
  calculateScheduleWeek,
  getLastMondayDate,
  extendScheduleSlots,
  formatMinutesToTime,
  getDurationMinutes,
  getScheduleDateLessons,
  parseTimeToMinutes,
  SPARE_SLOT_LIMIT,
  getScheduleWeekNumbers,
  getSlotPastDayEnd,
  prepareScheduleDays,
  scheduleDayAtOffset,
  timesOverlap,
} from "./scheduleTime";

export { timesOverlap };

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

// Saturday always has a column, as many schedules use it; Sunday only once it has classes.
export const getWeekGridDayIndexes = (schedule, dateInWeek) => {
  const days = [0, 1, 2, 3, 4, SATURDAY_INDEX];
  if (hasLessonsOnDay(schedule, SUNDAY_INDEX)) days.push(SUNDAY_INDEX);
  else if (dateInWeek && schedule?.dateLessons?.length) {
    const sunday = scheduleDayAtOffset(getLastMondayDate(dateInWeek), SUNDAY_INDEX);
    if (getScheduleDateLessons(schedule, sunday)?.some(Boolean)) days.push(SUNDAY_INDEX);
  }
  return days;
};

// The time a row stands for: one of the schedule's slots, or the hours of a week that uses none of them.
export const getWeekGridRowTime = (row) => (row.number != null
  ? { slotNumber: row.number }
  : { startTime: row.start, endTime: row.end });

// A week with classes at their own times only and no slot in use still needs a row to draw them from.
const createTimeRow = (days) => {
  const times = days.flatMap((day) => day.lessons.map((lesson) => lesson.timeInfo));
  const start = times.map((time) => time.start).sort()[0];
  const end = times.map((time) => time.end).sort().at(-1);
  return { key: "time", number: null, start, end: end > start ? end : "23:59", cells: days.map(() => []), own: days.map(() => []) };
};

export const getCycleWeekStart = (schedule, week, referenceDate = new Date()) => {
  const start = getLastMondayDate(referenceDate);
  return scheduleDayAtOffset(start, (week - calculateScheduleWeek(schedule, start)) * 7);
};

const readWeek = (
  schedule, weekStart, getPreparedDay, weekNumber,
  dayIndexes = getWeekGridDayIndexes(schedule, weekNumber == null ? weekStart : null),
) => {
  const days = dayIndexes.map((dayIndex) => {
    const date = scheduleDayAtOffset(weekStart, dayIndex);
    const lessons = getPreparedDay(date, weekNumber).timeline.filter((entry) => entry.type === "lesson").map((entry) => entry.lesson);
    return { date, dayIndex, lessons };
  });
  return { weekStart, days };
};

// Side-by-side weeks share their last slot and custom times, including changes on individual dates.
// A preview of a numbered week uses the repeating timetable alone.
const readCycle = (schedule, dateInWeek, getPreparedDay, preview) => {
  let lastSlotNumber = 0;
  const ownTimes = [];
  const cycleStart = getCycleWeekStart(schedule, 1, dateInWeek);
  const weeks = getScheduleWeekNumbers(schedule?.repeat).map((week) => {
    const start = scheduleDayAtOffset(cycleStart, (week - 1) * 7);
    const current = readWeek(schedule, start, getPreparedDay, preview ? week : undefined);
    for (const day of current.days) {
      for (const lesson of day.lessons) {
        if (lesson.slotNumber == null) ownTimes.push({ timeInfo: lesson.timeInfo });
        else lastSlotNumber = Math.max(lastSlotNumber, lesson.slotNumber);
      }
    }
    return { week, ...current };
  });
  return { weeks, lastSlotNumber, ownTimes };
};

const getGridSlots = (schedule) => {
  const slots = getSlots(schedule);
  const extended = extendScheduleSlots(schedule, slots.length + SPARE_SLOT_LIMIT);
  return {
    slots,
    extendedSlots: extended === schedule ? slots : getSlots(extended),
    pastDayEnd: getSlotPastDayEnd(extended),
  };
};

const layoutWeek = ({ weekStart, days }, { slots, extendedSlots, pastDayEnd }, cycle, minSlots, showAllSlots = false) => {
  const lastUsed = cycle?.lastSlotNumber ?? Math.max(0, ...days.flatMap((day) => day.lessons.map((lesson) => lesson.slotNumber || 0)));
  const lastSlotNumber = showAllSlots ? slots.length : Math.min(slots.length, Math.max(minSlots, lastUsed));
  const rows = slots.filter((slot) => slot.number <= lastSlotNumber).map((slot) => ({
    key: `slot:${slot.number}`, number: slot.number, start: slot.start, end: slot.end, cells: days.map(() => []), own: days.map(() => []),
  }));
  const hasLessons = days.some((day) => day.lessons.length > 0);
  if (!rows.length && hasLessons) rows.push(createTimeRow(days));
  // A class in a slot belongs to its cell. One at a time of its own is drawn from the row it starts in or after, or
  // from the first row when it starts before all of them, over as many rows as it covers.
  days.forEach((day, column) => {
    for (const lesson of day.lessons) {
      const slotRow = lesson.slotNumber == null ? null : rows.find((row) => row.number === lesson.slotNumber);
      if (slotRow) slotRow.cells[column].push(lesson);
      else (rows.filter((row) => row.start <= lesson.timeInfo.start).at(-1) || rows[0]).own[column].push(lesson);
    }
  });

  // The slots after the last one in use: a grid offers them while a class is dragged, so it can grow downwards.
  const spareRows = extendedSlots.filter((slot) => slot.number > lastSlotNumber).map((slot) => ({
    key: `slot:${slot.number}`, number: slot.number, start: slot.start, end: slot.end, spare: true, cells: days.map(() => []),
  }));
  // An empty cell is blocked when a class of that day at a time of its own takes part of it.
  for (const row of [...rows, ...spareRows]) {
    row.blocked = days.map((day, column) => !row.cells[column].length
      && day.lessons.some((lesson) => lesson.slotNumber == null && timesOverlap(lesson.timeInfo, row)));
  }
  // The first slot that would end after 23:59: a drag shows it as a row no class can enter, to explain why.
  return {
    weekStart,
    days,
    rows,
    spareRows,
    configuredSpareCount: slots.length - lastSlotNumber,
    pastDayEndRow: pastDayEnd && {
      key: `past:${pastDayEnd.number}`, number: pastDayEnd.number, start: pastDayEnd.start, end: pastDayEnd.end,
      pastDayEnd: true, cells: days.map(() => []),
    },
    ownTimes: cycle?.ownTimes || [],
    hasLessons,
  };
};

export const buildWeekGrid = (
  schedule, dateInWeek, getPreparedDay = prepareScheduleDays(schedule),
  { showAllSlots = false, minSlots = 0, fitWeek = false, weekNumber, dayIndexes } = {},
) => {
  const week = readWeek(schedule, getLastMondayDate(dateInWeek), getPreparedDay, weekNumber, dayIndexes);
  const cycle = fitWeek ? null : readCycle(schedule, week.weekStart, getPreparedDay, weekNumber != null);
  return layoutWeek(week, getGridSlots(schedule), cycle, minSlots, showAllSlots);
};

export const buildCycleGrids = (schedule, dateInWeek, getPreparedDay = prepareScheduleDays(schedule), minSlots = 0) => {
  const cycle = readCycle(schedule, dateInWeek, getPreparedDay, false);
  const slots = getGridSlots(schedule);
  return cycle.weeks.map((entry) => ({ week: entry.week, grid: layoutWeek(entry, slots, cycle, minSlots) }));
};

// Every day of the week, those without classes as empty columns, so a class can be added to or dropped on any of them.
export const showAllWeekGridDays = (grid) => {
  if (!grid || grid.days.length >= 7) return grid;
  const columnOf = new Map(grid.days.map((day, column) => [day.dayIndex, column]));
  const days = Array.from({ length: 7 }, (_, dayIndex) => {
    if (columnOf.has(dayIndex)) return grid.days[columnOf.get(dayIndex)];
    const date = scheduleDayAtOffset(grid.weekStart, dayIndex);
    return { date, dayIndex, lessons: [], added: true };
  });
  const widen = (row) => row && {
    ...row,
    cells: days.map((day) => (columnOf.has(day.dayIndex) ? row.cells[columnOf.get(day.dayIndex)] : [])),
    ...(row.own && { own: days.map((day) => (columnOf.has(day.dayIndex) ? row.own[columnOf.get(day.dayIndex)] : [])) }),
    ...(row.blocked && { blocked: days.map((day) => columnOf.has(day.dayIndex) && row.blocked[columnOf.get(day.dayIndex)]) }),
  };
  return {
    ...grid, days, rows: grid.rows.map(widen), spareRows: (grid.spareRows || []).map(widen), pastDayEndRow: widen(grid.pastDayEndRow),
  };
};

const OWN_TIME_GAP = 10;
const DEFAULT_OWN_TIME_LENGTH = 45;

// A first guess for a class at a time of its own on the day in `column`: as long as the schedule's first slot,
// a short break after the day's last class, or at the first slot on a free day, and never past 23:59.
export const suggestWeekGridOwnTime = (grid, column) => {
  const slot = [...grid.rows, ...(grid.spareRows || [])].find((row) => row.number != null);
  const length = (slot && getDurationMinutes(slot.start, slot.end)) || DEFAULT_OWN_TIME_LENGTH;
  const lastEnd = Math.max(-1, ...(grid.days[column].lessons || []).map((lesson) => parseTimeToMinutes(lesson.timeInfo?.end) ?? -1));
  const wanted = lastEnd >= 0 ? lastEnd + OWN_TIME_GAP : parseTimeToMinutes(slot?.start) ?? 8 * 60;
  const start = Math.max(0, Math.min(wanted, 24 * 60 - 1 - length));
  return { start: formatMinutesToTime(start), end: formatMinutesToTime(start + length) };
};
