import {
  buildLessonTimes,
  buildScheduleSlots,
  calculateScheduleWeek,
  getLastMondayDate,
  extendScheduleSlots,
  formatMinutesToTime,
  getDurationMinutes,
  getLessonSlotNumber,
  parseTimeToMinutes,
  SPARE_SLOT_LIMIT,
  getScheduleWeekNumbers,
  getSlotPastDayEnd,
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

// Saturday always has a column, as many schedules use it; Sunday only once it has classes.
export const getWeekGridDayIndexes = (schedule) => [
  0, 1, 2, 3, 4, SATURDAY_INDEX, ...(hasLessonsOnDay(schedule, SUNDAY_INDEX) ? [SUNDAY_INDEX] : []),
];

const rowKey = (start, end) => `${start}/${end}`;

const overlaps = (left, right) => {
  const leftStart = parseTimeToMinutes(left?.start);
  const leftEndRaw = parseTimeToMinutes(left?.end);
  const rightStart = parseTimeToMinutes(right?.start);
  const rightEndRaw = parseTimeToMinutes(right?.end);
  if (leftStart === null || leftEndRaw === null || rightStart === null || rightEndRaw === null) {
    return left.start < right.end && right.start < left.end;
  }
  const leftEnd = leftEndRaw < leftStart ? leftEndRaw + 1440 : leftEndRaw;
  const rightEnd = rightEndRaw < rightStart ? rightEndRaw + 1440 : rightEndRaw;
  return leftStart < rightEnd && rightStart < leftEnd;
};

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
  const extended = extendScheduleSlots(schedule, slots.length + SPARE_SLOT_LIMIT);
  const spareRows = getSlots(extended)
    .filter((slot) => slot.number > lastSlotNumber && !rows.has(`slot:${slot.number}`)).map((slot) => ({
    key: `slot:${slot.number}`, number: slot.number, start: slot.start, end: slot.end, spare: true, cells: days.map(() => []),
  }));
  // A slot and an own time can overlap, so an empty cell is blocked when another class of that day takes part of it.
  for (const row of [...sortedRows, ...spareRows]) {
    row.blocked = days.map((day, column) => !row.cells[column].length
      && day.lessons.some((lesson) => overlaps(lesson.timeInfo, row)));
  }
  // The first slot that would end after 23:59: a drag shows it as a row no class can enter, to explain why.
  const pastDayEnd = getSlotPastDayEnd(extended);
  return {
    weekStart,
    days,
    rows: sortedRows,
    spareRows,
    pastDayEndRow: pastDayEnd && {
      key: `past:${pastDayEnd.number}`, number: pastDayEnd.number, start: pastDayEnd.start, end: pastDayEnd.end,
      pastDayEnd: true, cells: days.map(() => []),
    },
    hasLessons: days.some((day) => day.lessons.length > 0),
  };
};


// Every day of the week, those without classes as empty columns, so a class can be added to or dropped on any of them.
export const showAllWeekGridDays = (grid) => {
  if (!grid || grid.days.length >= 7) return grid;
  const columnOf = new Map(grid.days.map((day, column) => [day.dayIndex, column]));
  const days = Array.from({ length: 7 }, (_, dayIndex) => {
    if (columnOf.has(dayIndex)) return grid.days[columnOf.get(dayIndex)];
    const date = new Date(grid.weekStart);
    date.setDate(grid.weekStart.getDate() + dayIndex);
    return { date, dayIndex, lessons: [], added: true };
  });
  const widen = (row) => row && {
    ...row,
    cells: days.map((day) => (columnOf.has(day.dayIndex) ? row.cells[columnOf.get(day.dayIndex)] : [])),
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
