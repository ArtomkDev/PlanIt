const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_MINUTES = 24 * 60;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export const MAX_SCHEDULE_WEEKS = 12;
export const MAX_ONE_TIME_DAYS = 60;
export const MAX_LESSON_SLOTS = 48;
export const MAX_CONCURRENT_LESSONS = 3;

export const getScheduleTimeZone = (now = Date.now(), horizonDays = MAX_SCHEDULE_WEEKS * 7) => {
  try {
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone) return zone;
  } catch {
    // Older native runtimes may not expose the system zone name.
  }
  // Two zones may agree at both ends of a cycle but change clocks on different dates.
  const offsets = [];
  const days = Number.isFinite(horizonDays) ? Math.max(0, Math.ceil(horizonDays)) : MAX_SCHEDULE_WEEKS * 7;
  for (let day = 0; day <= days; day++) offsets.push(new Date(Number(now) + day * DAY_MS).getTimezoneOffset());
  return offsets.join(",");
};

export const normalizeScheduleRepeat = (value) => Math.min(
  MAX_SCHEDULE_WEEKS,
  Math.max(1, Math.round(Number(value) || 1)),
);

export const getScheduleWeekNumbers = (value) => (
  Array.from({ length: normalizeScheduleRepeat(value) }, (_, index) => index + 1)
);

export const parseTimeToMinutes = (timeStr) => {
  if (!timeStr || typeof timeStr !== "string" || !TIME_RE.test(timeStr)) return null;
  const [hours, minutes] = timeStr.split(":").map(Number);
  return hours * 60 + minutes;
};

export const formatMinutesToTime = (minutes) => {
  const totalMinutes = ((Math.round(Number(minutes) || 0) % (24 * 60)) + (24 * 60)) % (24 * 60);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
};

export const addMinutes = (timeStr, minsToAdd) => {
  const minutes = parseTimeToMinutes(timeStr);
  if (minutes === null) return null;
  return formatMinutesToTime(minutes + (Number(minsToAdd) || 0));
};

export const getDurationMinutes = (start, end) => {
  const startMinutes = parseTimeToMinutes(start);
  const endMinutes = parseTimeToMinutes(end);
  if (startMinutes === null || endMinutes === null) return null;

  let diff = endMinutes - startMinutes;
  if (diff < 0) diff += 24 * 60;
  return diff;
};

// Both classes start on the same day. An overnight class ends after every HH:mm start on that day.
const startsBeforeEnd = (left, right) => right.end < right.start || left.start < right.end;
export const timesOverlap = (left, right) => startsBeforeEnd(left, right) && startsBeforeEnd(right, left);

// A long class can cross several successive classes without sharing time with all of them at once.
export const isLessonTimeFull = (candidate, occupied) => {
  if (!candidate || occupied.length < MAX_CONCURRENT_LESSONS) return false;
  const overlaps = occupied.filter(time => time && time.start !== time.end && timesOverlap(time, candidate));
  if (overlaps.length < MAX_CONCURRENT_LESSONS) return false;
  overlaps.sort((a, b) => a.start.localeCompare(b.start));
  let active = [];
  for (const time of overlaps) {
    active = active.filter(other => startsBeforeEnd(time, other));
    active.push(time);
    if (active.length >= MAX_CONCURRENT_LESSONS) return true;
  }
  return false;
};

export const getBreakDuration = (breaksArray, index) => {
  if (!Array.isArray(breaksArray) || breaksArray.length === 0) return 0;
  return Number(breaksArray[index % breaksArray.length]) || 0;
};

const isMinutesInRange = (value, minimum) => !(typeof value === "string" && !value.trim())
  && Number.isInteger(Number(value)) && Number(value) >= minimum && Number(value) <= 600;

// Lays out an explicit slot list, including slots that end after 23:59, so an editor can point at what does not fit.
// Times stop after the first length or break that is out of range.
export const describeScheduleSlots = (startTime, breaks = [], slotDurations = []) => {
  let cursor = parseTimeToMinutes(startTime);
  return slotDurations.map((duration, index) => {
    const gap = breaks?.[index] ?? 0;
    const durationValid = isMinutesInRange(duration, 1);
    const breakValid = isMinutesInRange(gap, 0);
    if (cursor === null || !durationValid) {
      cursor = null;
      return { number: index + 1, start: null, end: null, overflow: false, durationValid, breakValid };
    }
    const startMinutes = cursor;
    const endMinutes = cursor + Number(duration);
    cursor = breakValid ? endMinutes + Number(gap) : null;
    return {
      number: index + 1, start: formatMinutesToTime(startMinutes), end: formatMinutesToTime(endMinutes),
      startMinutes, endMinutes, overflow: endMinutes >= DAY_MINUTES, durationValid, breakValid,
    };
  });
};

const countOverflow = (layout) => layout.filter((slot) => slot.overflow).length;

export const buildScheduleSlots = (startTime, duration, breaks = [], slotDurations) => {
  let start = parseTimeToMinutes(startTime);
  const length = Number(duration);
  if (start === null) return [];
  const slots = [];
  if (Array.isArray(slotDurations)) {
    if (!slotDurations.length || slotDurations.length > MAX_LESSON_SLOTS) return [];
    const layout = describeScheduleSlots(startTime, breaks, slotDurations);
    return layout.every((slot) => slot.start && slot.breakValid && !slot.overflow)
      ? layout.map((slot) => ({ number: slot.number, start: slot.start, end: slot.end })) : [];
  }
  if (!Number.isFinite(length) || length <= 0) return [];
  while (slots.length < MAX_LESSON_SLOTS && start + length < 24 * 60) {
    slots.push({ number: slots.length + 1, start: formatMinutesToTime(start), end: formatMinutesToTime(start + length) });
    start += length + Math.max(0, getBreakDuration(breaks, slots.length - 1));
  }
  return slots;
};

// How many slots below the last one a dragged class can reach in a schedule with its own slot list.
export const SPARE_SLOT_LIMIT = 6;
const DEFAULT_SLOT_BREAK = 10;

// A schedule with an explicit slot list grows by slots like its last one, after the same break, until it has `total`.
// A schedule that derives its slots from one duration already has them, and one that cannot grow is returned as is.
const getGrowthBreak = (breaks) => {
  const gap = Number(breaks[breaks.length - 1]);
  return Number.isInteger(gap) && gap >= 0 ? gap : DEFAULT_SLOT_BREAK;
};

// One more slot like the last one, after `gap`; earlier missing breaks take that gap too.
const growSlotList = (slotDurations, breaks, gap) => {
  const last = slotDurations.length - 1;
  const nextBreaks = [...breaks];
  nextBreaks[last] = nextBreaks[last] ?? gap;
  for (let index = 0; index < last; index += 1) nextBreaks[index] = nextBreaks[index] ?? nextBreaks[last];
  return { slotDurations: [...slotDurations, slotDurations[last]], breaks: nextBreaks };
};

export const extendScheduleSlots = (schedule, total) => {
  const wanted = Math.min(Number(total) || 0, MAX_LESSON_SLOTS);
  if (!Array.isArray(schedule?.slotDurations) || schedule.slotDurations.length >= wanted) return schedule;
  const gap = getGrowthBreak(schedule.breaks || []);
  let slotDurations = schedule.slotDurations;
  let breaks = schedule.breaks || [];
  while (slotDurations.length < wanted) {
    const grown = growSlotList(slotDurations, breaks, gap);
    if (buildScheduleSlots(schedule.start_time, schedule.duration, grown.breaks, grown.slotDurations).length < grown.slotDurations.length) break;
    breaks = grown.breaks;
    slotDurations = grown.slotDurations;
  }
  return slotDurations === schedule.slotDurations ? schedule : { ...schedule, slotDurations, breaks };
};

// The slot that would come next when it no longer fits the day, so a grid can show why the schedule cannot grow.
// A schedule without its own slot list repeats one duration with its breaks until the day ends.
export const getSlotPastDayEnd = (schedule) => {
  const breaks = schedule?.breaks || [];
  if (!Array.isArray(schedule?.slotDurations)) {
    const duration = Number(schedule?.duration) || 45;
    const slots = buildScheduleSlots(schedule?.start_time || "08:30", duration, breaks);
    if (!slots.length || slots.length >= MAX_LESSON_SLOTS) return null;
    const startMinutes = parseTimeToMinutes(slots.at(-1).end) + Math.max(0, getBreakDuration(breaks, slots.length - 1));
    const endMinutes = startMinutes + duration;
    return endMinutes < DAY_MINUTES ? null : {
      number: slots.length + 1, start: formatMinutesToTime(startMinutes), end: formatMinutesToTime(endMinutes),
      startMinutes, endMinutes, overflow: true,
    };
  }
  if (!schedule.slotDurations.length || schedule.slotDurations.length >= MAX_LESSON_SLOTS) return null;
  const grown = growSlotList(schedule.slotDurations, breaks, getGrowthBreak(breaks));
  const slot = describeScheduleSlots(schedule.start_time, grown.breaks, grown.slotDurations).at(-1);
  return slot?.overflow ? slot : null;
};

export const buildLessonTimes = (startTime, duration, breaks, daySchedule, slotDurations, preparedSlots) => {
  if (!startTime || !duration || !Array.isArray(daySchedule) || !daySchedule.length) return [];

  const times = [];
  const slots = preparedSlots ?? buildScheduleSlots(startTime, duration, breaks, slotDurations);
  let currentStart = startTime;

  for (let index = 0; index < daySchedule.length; index += 1) {
    const item = daySchedule[index];
    const isInstance = typeof item === "object" && item !== null;
    const customStart = isInstance ? item.startTime : null;
    const customEnd = isInstance ? item.endTime : null;

    const slot = item?.timeMode === "slot" ? slots.find((entry) => entry.number === item.slotNumber)
      : Array.isArray(slotDurations) && !item?.timeMode && !customStart && !customEnd ? slots[index] : null;
    const actualStart = slot?.start || customStart || currentStart;
    const actualEnd = slot?.end || customEnd || addMinutes(actualStart, duration);

    times.push({ start: actualStart, end: actualEnd });

    currentStart = addMinutes(actualEnd, getBreakDuration(breaks, slot ? slot.number - 1 : index));
  }

  return times;
};

export const getLessonSlotNumber = (lesson, time, slots) => {
  if (lesson?.timeMode === "custom") return null;
  if (lesson?.timeMode === "slot") return slots.find((slot) => slot.number === lesson.slotNumber)?.number ?? null;
  return slots.find((slot) => slot.start === time?.start && slot.end === time?.end)?.number ?? null;
};

export const createScheduleTimingDraft = (schedule) => {
  const start_time = schedule?.start_time || "08:30";
  const duration = Number(schedule?.duration) || (schedule ? 45 : 80);
  const slots = schedule ? buildScheduleSlots(start_time, duration, schedule.breaks, schedule.slotDurations) : [];
  const breaks = schedule ? schedule.breaks || [] : [10];
  const slotDurations = slots.length ? slots.map((slot) => getDurationMinutes(slot.start, slot.end))
    : Array.from({ length: 6 }, () => duration);
  return {
    start_time,
    duration: slotDurations[0],
    slotDurations,
    breaks: slotDurations.slice(1).map((_, index) => schedule?.slotDurations
      ? Number(schedule.breaks?.[index] ?? 0) : Math.max(0, getBreakDuration(breaks, index))),
  };
};

export const appendScheduleSlot = (schedule) => {
  const slots = buildScheduleSlots(schedule.start_time, schedule.duration, schedule.breaks, schedule.slotDurations);
  if (!slots.length || slots.length >= MAX_LESSON_SLOTS) return null;
  const timing = createScheduleTimingDraft(schedule);
  const next = {
    ...timing,
    slotDurations: [...timing.slotDurations, timing.slotDurations.at(-1)],
    breaks: [...timing.breaks, timing.breaks.at(-1) ?? 10],
  };
  return buildScheduleSlots(next.start_time, next.duration, next.breaks, next.slotDurations).length ? next : null;
};

// An edit is kept when every slot stays in range and no more slots end after 23:59 than before,
// so a draft that already runs past midnight can be repaired one step at a time.
export const updateScheduleSlotTime = (timing, index, field, time) => {
  const before = describeScheduleSlots(timing.start_time, timing.breaks, timing.slotDurations);
  const minutes = parseTimeToMinutes(time);
  if (minutes === null || !timing.slotDurations?.[index]) return null;
  const next = { ...timing, breaks: [...timing.breaks], slotDurations: [...timing.slotDurations] };
  if (index === 0 && field === "start") next.start_time = time;
  else if (!before[index]?.start) return null;
  else if (field === "start") {
    next.breaks[index - 1] = minutes - before[index - 1].endMinutes;
  } else if (field === "end") {
    next.slotDurations[index] = minutes - before[index].startMinutes;
    if (index === 0) next.duration = next.slotDurations[0];
  } else return null;
  const after = describeScheduleSlots(next.start_time, next.breaks, next.slotDurations);
  return after.every((slot) => slot.start && slot.breakValid) && countOverflow(after) <= countOverflow(before) ? next : null;
};

// Resolve legacy positions before filtering or reordering so other lessons never move in time.
export const materializeScheduleLessons = (schedule, lessons, preparedSlots) => {
  if (!lessons.length) return [];
  const start = schedule?.start_time || "08:30";
  const duration = Number(schedule?.duration) || 45;
  const breaks = schedule?.breaks || [];
  const slots = preparedSlots ?? buildScheduleSlots(start, duration, breaks, schedule?.slotDurations);
  const times = buildLessonTimes(start, duration, breaks, lessons, schedule?.slotDurations, slots);
  return lessons.map((lesson, index) => {
    if (!lesson) return lesson;
    const data = typeof lesson === "object" ? lesson : { subjectId: String(lesson) };
    const time = times[index];
    const slotNumber = getLessonSlotNumber(data, time, slots);
    const next = { ...data, timeMode: slotNumber ? "slot" : "custom" };
    delete next.defaultStartTime;
    delete next.defaultEndTime;
    if (slotNumber) {
      next.slotNumber = slotNumber;
      delete next.startTime;
      delete next.endTime;
    } else {
      delete next.slotNumber;
      next.startTime = time.start;
      next.endTime = time.end;
    }
    return next;
  });
};

// A schedule can already have one-time classes before its first recurring week.
const hasScheduleDays = schedule => Array.isArray(schedule?.schedule) || Array.isArray(schedule?.dateLessons);

export const normalizeScheduleTiming = (schedule) => {
  if (!hasScheduleDays(schedule)) return schedule;
  const slots = buildScheduleSlots(schedule.start_time || "08:30", Number(schedule.duration) || 45, schedule.breaks, schedule.slotDurations);
  const resolved = lesson => {
    if (!lesson) return true;
    if (typeof lesson !== "object" || "defaultStartTime" in lesson || "defaultEndTime" in lesson) return false;
    if (lesson.timeMode === "slot") {
      return Number.isInteger(lesson.slotNumber) && lesson.slotNumber > 0 && lesson.slotNumber <= slots.length
        && !("startTime" in lesson) && !("endTime" in lesson);
    }
    return lesson.timeMode === "custom" && lesson.startTime && lesson.endTime && !("slotNumber" in lesson);
  };
  // Timing is normalized before and after a draft edit. Unchanged weeks can keep their lesson objects.
  let grid = Array.isArray(schedule.schedule) ? schedule.schedule : [];
  grid.forEach((day, index) => {
    let next = day && typeof day === "object" && !Array.isArray(day) ? day : { ...day };
    for (const [key, lessons] of Object.entries(next)) {
      if (!/^week\d+$/.test(key) || !Array.isArray(lessons) || lessons.every(resolved)) continue;
      if (next === day) next = { ...day };
      next[key] = materializeScheduleLessons(schedule, lessons, slots);
    }
    if (next === day) return;
    if (grid === schedule.schedule) grid = grid.slice();
    grid[index] = next;
  });
  let dateLessons = schedule.dateLessons;
  if (Array.isArray(dateLessons)) {
    schedule.dateLessons.forEach((entry, index) => {
      if (!Array.isArray(entry?.lessons) || !entry.lessons.some(lesson => lesson && !lesson.timeMode)) return;
      if (dateLessons === schedule.dateLessons) dateLessons = dateLessons.slice();
      dateLessons[index] = { ...entry, lessons: materializeScheduleLessons(schedule, entry.lessons, slots) };
    });
  }
  if (grid === schedule.schedule && dateLessons === schedule.dateLessons) return schedule;
  return { ...schedule, schedule: grid, ...(dateLessons !== schedule.dateLessons && { dateLessons }) };
};

// The first two classes that a change of slot times makes overlap. Classes that already stood side by side may stay so,
// and `isPlaced(lesson)` leaves out a class whose own time was checked, or accepted beside another one, separately.
export const findScheduleTimingConflict = (original, updated, isPlaced = () => false) => {
  const timesFor = schedule => {
    const start = schedule?.start_time || "08:30";
    const duration = Number(schedule?.duration) > 0 ? Number(schedule.duration) : 45;
    const slots = buildScheduleSlots(start, duration, schedule?.breaks, schedule?.slotDurations);
    return lessons => buildLessonTimes(start, duration, schedule?.breaks, lessons, schedule?.slotDurations, slots)
      .map(time => {
        const from = parseTimeToMinutes(time.start);
        const to = parseTimeToMinutes(time.end);
        if (from === null || to === null) return null;
        return { start: from, end: to < from ? to + DAY_MINUTES : to };
      });
  };
  const beforeTimes = timesFor(original);
  const afterTimes = timesFor(updated);
  const overlap = (first, second) => first && second
    && Math.max(first.start, second.start) < Math.min(first.end, second.end);
  const findOverlap = (originalLessons, lessons, skip) => {
    if (!Array.isArray(lessons) || lessons.length < 2) return null;
    const times = beforeTimes(originalLessons);
    // Inserting or removing a class shifts positions in the weekly template.
    const before = lessons.map((lesson, index) => {
      if (originalLessons[index] === lesson) return times[index];
      const position = originalLessons.indexOf(lesson);
      return times[position >= 0 ? position : index];
    });
    const after = afterTimes(lessons);
    const included = lessons.map(lesson => lesson && !skip?.(lesson));
    for (let index = 0; index < lessons.length; index += 1) {
      if (!included[index]) continue;
      for (let other = index + 1; other < lessons.length; other += 1) {
        if (included[other] && overlap(after[index], after[other]) && !overlap(before[index], before[other])) {
          return {
            start: formatMinutesToTime(Math.max(after[index].start, after[other].start)),
            end: formatMinutesToTime(Math.min(after[index].end, after[other].end)),
          };
        }
      }
    }
    return null;
  };
  for (const [dayIndex, day] of (updated.schedule || []).entries()) {
    for (const week of getScheduleWeekNumbers(updated.repeat)) {
      const key = `week${week}`;
      const conflict = findOverlap(original?.schedule?.[dayIndex]?.[key] || [], day?.[key], isPlaced);
      if (conflict) return { dayIndex, week, ...conflict };
    }
  }
  // Changing a series does not imply consent to overlap the separate copy on a single date.
  if (Array.isArray(updated.dateLessons)) {
    for (const entry of updated.dateLessons) {
      const date = entry?.date;
      if (!date) continue;
      const conflict = findOverlap(getScheduleDateLessons(original, date) || [], entry.lessons);
      if (conflict) return { date, dayIndex: getScheduleDayIndex(date), week: calculateScheduleWeek(updated, date), ...conflict };
    }
  }
  return null;
};

export const formatScheduleConflictDay = ({ date, dayIndex }, lang) => date
  ? parseCalendarDateInput(date).toLocaleDateString(lang, { day: "numeric", month: "long", year: "numeric" })
  : new Date(2024, 0, 1 + dayIndex).toLocaleDateString(lang, { weekday: "long" });

export const buildDayTimeline = (schedule, lessons, lessonTimes, preparedSlots) => {
  if (!lessons.length) return [];
  const start = schedule?.start_time || "08:30";
  const duration = Number(schedule?.duration) || 45;
  const breaks = schedule?.breaks || [];
  const hasExplicitSlots = Array.isArray(schedule?.slotDurations);
  const slots = preparedSlots ?? buildScheduleSlots(start, duration, breaks, schedule?.slotDurations);
  const times = lessonTimes || buildLessonTimes(start, duration, breaks, lessons, schedule?.slotDurations, slots);
  const cards = lessons.flatMap((item, index) => !item || !times[index]?.start || !times[index]?.end ? [] : [{
    subjectId: getLessonSubjectId(item), index, timeInfo: times[index],
    slotNumber: getLessonSlotNumber(item, times[index], slots),
    data: typeof item === "object" ? item : {},
  }]).sort((left, right) => (left.timeInfo.start || "").localeCompare(right.timeInfo.start || "") || left.index - right.index);
  const timeline = [];
  const parsedStart = parseTimeToMinutes(start);
  const firstCardStart = parseTimeToMinutes(cards[0]?.timeInfo?.start);
  let cursor = Math.min(
    parsedStart ?? Number.POSITIVE_INFINITY,
    firstCardStart ?? Number.POSITIVE_INFINITY,
  );
  let previousCard = null;
  for (const card of cards) {
    const from = parseTimeToMinutes(card.timeInfo.start);
    const to = parseTimeToMinutes(card.timeInfo.end);
    if (from === null || to === null) continue;
    if (Number.isFinite(cursor) && from > cursor) {
      const gapStart = formatMinutesToTime(cursor);
      const missingSlots = slots.filter((slot) => slot.start >= gapStart && slot.end <= card.timeInfo.start)
        .map((slot) => slot.number);
      const breakIndex = previousCard ? (previousCard.slotNumber || previousCard.index + 1) - 1 : 0;
      const expectedBreak = hasExplicitSlots
        ? (Number(breaks?.[breakIndex]) || 0)
        : getBreakDuration(breaks, breakIndex);
      timeline.push({
        type: !previousCard || missingSlots.length || from - cursor > expectedBreak ? "free" : "break",
        start: gapStart, end: card.timeInfo.start,
        duration: from - cursor, missingSlots,
      });
    }
    timeline.push({ type: "lesson", lesson: card });
    const end = to < from ? to + 24 * 60 : to;
    if (!Number.isFinite(cursor) || end >= cursor) previousCard = card;
    cursor = Number.isFinite(cursor) ? Math.max(cursor, end) : end;
  }
  return timeline;
};

export const timestampToMs = (value) => {
  let timestamp;
  if (typeof value === "number") timestamp = value;
  else if (typeof value === "string" && value.trim()) {
    const numeric = Number(value);
    timestamp = Number.isNaN(numeric) ? Date.parse(value) : numeric;
  } else if (value instanceof Date) timestamp = value.getTime();
  else if (typeof value?.toMillis === "function") timestamp = value.toMillis();
  else if (typeof value?.seconds === "number") timestamp = value.seconds * 1000;

  return Number.isFinite(timestamp) && Math.abs(timestamp) <= 8.64e15 ? timestamp : null;
};

export const formatLocalDateKey = (value = new Date()) => {
  if (typeof value === "string") {
    const key = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(key)) return key;
  }
  const input = value instanceof Date ? value : new Date(value);
  const date = Number.isNaN(input.getTime()) ? new Date() : input;
  return [
    String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
};

export { formatLocalDateKey as formatCalendarDate };

export const parseCalendarDateInput = (dateInput) => {
  if (typeof dateInput === "string") {
    const value = dateInput.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const date = new Date(`${value}T00:00:00`);
      return formatLocalDateKey(date) === value ? date : new Date(NaN);
    }
  }
  return new Date(dateInput);
};

export const parseScheduleCycleStart = (value) => {
  if (!value) return null;
  let date = parseCalendarDateInput(value);

  // A serialized midnight can land on the previous evening west of UTC.
  if (
    typeof value === "string"
    && date.getTimezoneOffset() > 0 && date.getDate() !== date.getUTCDate()
    && date.getUTCMinutes() % 15 === 0 && date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0
  ) {
    const match = /^(\d{4}-\d{2}-\d{2})T.+(?:Z|\+00:00)$/i.exec(value.trim());
    if (match) date = parseCalendarDateInput(match[1]);
  }

  return Number.isNaN(date.getTime()) ? null : date;
};

export const normalizeScheduleDate = (dateInput = new Date()) => {
  const date = parseCalendarDateInput(dateInput);
  const normalized = Number.isNaN(date.getTime()) ? new Date() : date;
  normalized.setHours(0, 0, 0, 0);
  return normalized;
};

// The first hour on a daylight-saving transition day may be 01:00.
export const scheduleDayAtOffset = (date, offset) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);

export const getLastMondayDate = (dateInput = new Date()) => {
  const date = normalizeScheduleDate(dateInput);
  const daysSinceMonday = (date.getDay() + 6) % 7;
  return scheduleDayAtOffset(date, -daysSinceMonday);
};

export const getLastMondayISODate = (dateInput = new Date()) => (
  formatLocalDateKey(getLastMondayDate(dateInput))
);

export const getScheduleDayIndex = (dateInput = new Date()) => {
  const date = parseCalendarDateInput(dateInput);
  const day = date.getDay();
  return day === 0 ? 6 : day - 1;
};

export const calculateScheduleWeek = (schedule, dateInput = new Date()) => {
  const repeatWeeks = normalizeScheduleRepeat(schedule?.repeat);
  if (repeatWeeks <= 1) return 1;

  const parsedStart = parseScheduleCycleStart(schedule?.starting_week);
  if (!parsedStart) return 1;
  parsedStart.setHours(0, 0, 0, 0);
  const targetDate = normalizeScheduleDate(dateInput);
  const diffDays = Math.round((targetDate.getTime() - parsedStart.getTime()) / DAY_MS);
  let mod = Math.floor(diffDays / 7) % repeatWeeks;
  if (mod < 0) mod += repeatWeeks;
  return mod + 1;
};

// A one-time change replaces the cycle's classes on that date only.
export const getScheduleDateLessons = (schedule, dateInput = new Date()) => {
  const entries = schedule?.dateLessons;
  if (!Array.isArray(entries) || !entries.length) return null;
  const key = formatLocalDateKey(dateInput);
  const entry = entries.find((item) => item?.date === key);
  return Array.isArray(entry?.lessons) ? entry.lessons : null;
};

const getCycleLessons = (schedule, dayIndex, weekNumber) => {
  if (!Array.isArray(schedule?.schedule)) return [];
  const lessons = schedule.schedule[dayIndex]?.[`week${weekNumber}`];
  return Array.isArray(lessons) ? lessons : [];
};

export const getScheduleDayLessons = (schedule, dateInput = new Date()) => {
  if (!hasScheduleDays(schedule)) return [];
  return getScheduleDateLessons(schedule, dateInput)
    ?? getCycleLessons(schedule, getScheduleDayIndex(dateInput), calculateScheduleWeek(schedule, dateInput));
};

export const getLessonSubjectId = (lesson) => {
  if (lesson === undefined || lesson === null) return null;
  if (typeof lesson === "object") return lesson.subjectId || lesson.subject || lesson.id || null;
  return lesson;
};

export const prepareScheduleDays = (schedule) => {
  const emptyDay = { lessons: [], cards: [], lessonTimes: [], timeline: [] };
  const prepared = new Map();
  const start = schedule?.start_time || "08:30";
  const duration = schedule?.duration || 45;
  const breaks = schedule?.breaks || [];
  const slots = buildScheduleSlots(start, duration, breaks, schedule?.slotDurations);
  const weeks = getScheduleWeekNumbers(schedule?.repeat);
  const oneTime = new Set(Array.isArray(schedule?.dateLessons) ? schedule.dateLessons.map((entry) => entry?.lessons) : []);
  const lists = [
    ...(schedule?.schedule ?? []).flatMap((day) => weeks.map((week) => day?.[`week${week}`])),
    ...oneTime,
  ];
  for (const lessons of lists) {
    if (!Array.isArray(lessons) || prepared.has(lessons)) continue;
    const lessonTimes = buildLessonTimes(start, duration, breaks, lessons, schedule.slotDurations, slots);
    const cards = lessons.map(() => null);
    const timeline = buildDayTimeline(schedule, lessons, lessonTimes, slots);
    for (const entry of timeline) {
      if (entry.type === "lesson") cards[entry.lesson.index] = entry.lesson;
    }
    prepared.set(lessons, { lessons, cards, lessonTimes, timeline, ...(oneTime.has(lessons) && { oneTime: true }) });
  }
  return (date, weekNumber) => {
    const lessons = weekNumber === undefined
      ? getScheduleDayLessons(schedule, date)
      : schedule?.schedule?.[getScheduleDayIndex(date)]?.[`week${weekNumber}`];
    return prepared.get(lessons) ?? emptyDay;
  };
};

export const getLessonData = (lesson) => (
  lesson && typeof lesson === "object" ? lesson : {}
);

export const createDateAtMinute = (dateInput, minutes) => {
  if (!Number.isInteger(minutes) || minutes < 0) return null;
  const date = normalizeScheduleDate(dateInput);
  if (!Number.isFinite(date.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0))) return null;
  // Clamp missing local times to the first valid minute after the clock change.
  const skipped = date.getHours() * 60 + date.getMinutes() - minutes % DAY_MINUTES;
  if (skipped > 0) {
    const offset = date.getTimezoneOffset();
    for (let step = 0; step < skipped; step += 1) {
      const previous = date.getTime() - 60000;
      if (new Date(previous).getTimezoneOffset() !== offset) break;
      date.setTime(previous);
    }
  }
  return date;
};

export const createDateAtTime = (dateInput, timeStr) => createDateAtMinute(dateInput, parseTimeToMinutes(timeStr));

export const getLessonTimeRange = (date, timeInfo) => {
  const start = parseTimeToMinutes(timeInfo?.start);
  const end = parseTimeToMinutes(timeInfo?.end);
  // Decide which day owns the end before resolving either time across a clock change.
  return {
    start: createDateAtMinute(date, start),
    end: createDateAtMinute(date, end !== null && end < start ? end + DAY_MINUTES : end),
  };
};

const hasLesson = (lesson) => Boolean(getLessonSubjectId(lesson)) || lesson?.subjectDeleted === true;

// Display resolved local minutes, while keeping the entered times for recurring classes and their links.
export const getOccurrenceDisplayTimes = ({ startAt, endAt, timeInfo }, deviceClock) => {
  const display = (date, time) => {
    if (!date || !time) return time;
    const local = deviceClock ? deviceClock.localDate(date) : date;
    return formatMinutesToTime(local.getHours() * 60 + local.getMinutes());
  };
  return { start: display(startAt, timeInfo.start), end: display(endAt, timeInfo.end) };
};

export const getInitialScheduleDate = (schedule, now = new Date(), autoSelect = true) => {
  const today = normalizeScheduleDate(now);
  if (!autoSelect || !hasScheduleDays(schedule)) return today;

  const hasRemainingLesson = (date, lessons) => {
    if (!lessons.length) return false;
    const times = buildLessonTimes(schedule.start_time || "08:30", schedule.duration || 45,
      schedule.breaks || [], lessons, schedule.slotDurations);
    return lessons.some((lesson, index) => {
      if (!hasLesson(lesson)) return false;
      const { start, end } = getLessonTimeRange(date, times[index]);
      return start && end > start && end.getTime() > now.getTime();
    });
  };
  if (hasRemainingLesson(today, getScheduleDayLessons(schedule, today))) return today;

  // Only a shortened day can lose a future class to a skipped local hour.
  const lostToClockChange = (date, lessons) => (
    scheduleDayAtOffset(date, 1) - date < DAY_MS && !hasRemainingLesson(date, lessons)
  );

  let next = null;
  const overrides = new Set();
  for (const entry of Array.isArray(schedule.dateLessons) ? schedule.dateLessons : []) {
    if (!Array.isArray(entry?.lessons) || typeof entry.date !== "string" || overrides.has(entry.date)) continue;
    const date = parseCalendarDateInput(entry.date);
    if (!(date > today) || formatLocalDateKey(date) !== entry.date) continue;
    overrides.add(entry.date);
    if ((!next || date < next) && entry.lessons.some(hasLesson) && !lostToClockChange(date, entry.lessons)) next = date;
  }

  // Each recurring day can skip whole cycles when a one-time change replaces it.
  const cycleDays = parseScheduleCycleStart(schedule.starting_week) ? normalizeScheduleRepeat(schedule.repeat) * 7 : 7;
  for (let offset = 1; offset <= cycleDays; offset += 1) {
    let date = scheduleDayAtOffset(today, offset);
    if (next && date >= next) break;
    const recurring = getCycleLessons(schedule, getScheduleDayIndex(date), calculateScheduleWeek(schedule, date));
    if (!recurring.some(hasLesson)) continue;
    while ((overrides.size && overrides.has(formatLocalDateKey(date))) || lostToClockChange(date, recurring)) {
      date = scheduleDayAtOffset(date, cycleDays);
    }
    if (!next || date < next) next = date;
  }
  return next ?? today;
};

export const buildLessonOccurrences = (schedule, options = {}) => {
  if (!hasScheduleDays(schedule)) return [];

  const {
    from = new Date(),
    horizonDays = 21,
    maxOccurrences = Number.POSITIVE_INFINITY,
    includePast = false,
    subjectId: filterSubjectId = null,
  } = options;

  if (maxOccurrences <= 0) return [];

  const fromDate = parseCalendarDateInput(from);
  const fromTime = Number.isNaN(fromDate.getTime()) ? Date.now() : fromDate.getTime();
  const startDate = normalizeScheduleDate(fromDate);
  const result = [];
  const duration = Number(schedule.duration) || 45;
  const startTime = schedule.start_time || "08:30";
  const breaks = Array.isArray(schedule.breaks) ? schedule.breaks : [];
  const subjects = Array.isArray(schedule.subjects) ? schedule.subjects : [];
  const subjectById = new Map();
  for (const subject of subjects) {
    if (subject && !subjectById.has(subject.id)) {
      subjectById.set(subject.id, subject);
    }
  }
  const hasSubjectFilter = filterSubjectId !== null && filterSubjectId !== undefined;
  const dayCache = new Map();
  let slots;

  for (let offset = 0; offset < horizonDays && result.length < maxOccurrences; offset += 1) {
    const date = scheduleDayAtOffset(startDate, offset);

    const dayIndex = getScheduleDayIndex(date);
    const weekNumber = calculateScheduleWeek(schedule, date);
    const weekKey = `week${weekNumber}`;
    const lessons = getScheduleDateLessons(schedule, date) ?? getCycleLessons(schedule, dayIndex, weekNumber);
    if (!lessons.length) continue;
    if (hasSubjectFilter && !lessons.some((lesson) => getLessonSubjectId(lesson) === filterSubjectId)) {
      continue;
    }

    let preparedDay = dayCache.get(lessons);
    if (!preparedDay) {
      slots ??= buildScheduleSlots(startTime, duration, breaks, schedule.slotDurations);
      const lessonTimes = buildLessonTimes(startTime, duration, breaks, lessons, schedule.slotDurations, slots);
      const orderedIndices = lessons.map((_, index) => index).sort((left, right) => (
        (lessonTimes[left]?.start || "").localeCompare(lessonTimes[right]?.start || "") || left - right
      ));
      preparedDay = { lessonTimes, orderedIndices };
      dayCache.set(lessons, preparedDay);
    }
    const { lessonTimes, orderedIndices } = preparedDay;

    for (const index of orderedIndices) {
      if (result.length >= maxOccurrences) break;
      const lesson = lessons[index];
      const subjectId = getLessonSubjectId(lesson);
      if (hasSubjectFilter && subjectId !== filterSubjectId) continue;
      const timeInfo = lessonTimes[index];
      if ((!subjectId && lesson?.subjectDeleted !== true) || !timeInfo?.start) continue;

      const { start: startAt, end: endAt } = getLessonTimeRange(date, timeInfo);
      if (!startAt || (endAt && endAt <= startAt)) continue;
      if (!includePast && startAt.getTime() <= fromTime) continue;

      const lessonData = getLessonData(lesson);
      result.push({
        date,
        startAt,
        endAt,
        dayIndex,
        weekKey,
        weekNumber,
        lessonIndex: index,
        lesson,
        lessonData,
        seriesId: lessonData?.recurrence?.id || null,
        subjectId,
        subject: subjectById.get(subjectId) || {},
        timeInfo,
      });
    }
  }

  return result.length > 1
    ? result.sort((left, right) => left.startAt.getTime() - right.startAt.getTime())
    : result;
};
