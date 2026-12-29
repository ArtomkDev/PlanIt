import {
  buildLessonTimes,
  buildScheduleSlots,
  extendScheduleSlots,
  formatMinutesToTime,
  SPARE_SLOT_LIMIT,
  calculateScheduleWeek,
  getLessonSlotNumber,
  getLessonSubjectId,
  getScheduleDayIndex,
  getScheduleDayLessons,
  getScheduleWeekNumbers,
  isLessonTimeFull,
  normalizeScheduleRepeat,
  normalizeScheduleTiming,
  parseTimeToMinutes,
} from "./scheduleTime";
import {
  applyLessonRecurrence,
  buildLessonRanges,
  getLessonRange,
  getLessonSeriesContext,
  getLessonSeriesId,
  rangesOverlap,
} from "./lessonRecurrence";
import { deleteScheduleLesson } from "./scheduleDeletion";
import { hasScheduleDataChanged } from "./scheduleDataFingerprint";
import { createLessonRefForDate } from "./taskLessonLinking";

const DAY_MS = 86400000;
export const LESSON_EDIT_COLLECTIONS = ['subjects', 'teachers', 'links', 'gradients'];
// Restore referenced entities together with the classes and tasks that use them.
const MOVE_FIELDS = ['schedule', 'dateLessons', 'tasks', 'start_time', 'duration', 'slotDurations', 'breaks', ...LESSON_EDIT_COLLECTIONS];

export const haveLessonsChanged = (before, after) => MOVE_FIELDS.some(field => hasScheduleDataChanged(before[field], after[field]));

const sameCycle = (source, draft) => source?.id === draft?.id && source?.repeat === draft?.repeat
  && !hasScheduleDataChanged(source?.starting_week, draft?.starting_week);

// ScheduleProvider resolves legacy lesson positions before passing a draft to the updater.
export const isLessonDraftCurrent = (source, draft) => Boolean(source && draft && !draft.isDeleted && !draft.liveCode
  && (source === draft || (sameCycle(source, draft) && !haveLessonsChanged(normalizeScheduleTiming(source), draft))));

export const canUndoLessonMove = (schedule, change) => Boolean(schedule && change && sameCycle(change.after, schedule)
  && !haveLessonsChanged(schedule, change.after));

export const undoLessonMove = (schedule, change) => {
  if (!canUndoLessonMove(schedule, change)) return schedule;
  const restored = { ...schedule };
  for (const field of MOVE_FIELDS) {
    if (change.before[field] === change.after[field]) continue;
    if (change.before[field] === undefined) delete restored[field];
    else restored[field] = change.before[field];
  }
  return restored;
};

const getScheduleSlots = (schedule) => buildScheduleSlots(
  schedule?.start_time || "08:30",
  Number(schedule?.duration) || 45,
  schedule?.breaks,
  schedule?.slotDurations,
);

const buildSlotMap = (slots) => new Map(slots.map((slot) => [slot.number, slot]));

// A target is one of the schedule's slots ({ slotNumber }) or an own time ({ startTime, endTime }); `first` puts the class
// ahead of the ones that start at the same time.
const resolveTargetTime = (schedule, target, slotMap) => {
  if (target?.slotNumber != null) {
    const slot = slotMap
      ? slotMap.get(target.slotNumber)
      : getScheduleSlots(schedule).find((item) => item.number === target.slotNumber);
    return slot && { fields: { timeMode: "slot", slotNumber: slot.number }, timeInfo: slot };
  }
  const { startTime, endTime } = target || {};
  const start = parseTimeToMinutes(startTime), end = parseTimeToMinutes(endTime);
  return start !== null && end !== null && end > start
    ? { fields: { timeMode: "custom", startTime, endTime }, timeInfo: { start: startTime, end: endTime } }
    : null;
};

const isSamePlace = (card, time) => (time.fields.timeMode === "slot"
  ? card.slotNumber === time.fields.slotNumber
  : card.slotNumber == null && card.timeInfo.start === time.timeInfo.start && card.timeInfo.end === time.timeInfo.end);

const isMoveSource = (move, dayIndex, weekNumber, time) => (
  dayIndex === move.dayIndex && weekNumber === move.weekNumber && isSamePlace(move.sourceCard, time)
);

const buildDayData = (schedule, lessons, slots) => {
  if (!Array.isArray(lessons) || lessons.length === 0) return { cards: [], ranges: [] };
  const lessonTimes = buildLessonTimes(
    schedule?.start_time || "08:30",
    Number(schedule?.duration) || 45,
    Array.isArray(schedule?.breaks) ? schedule.breaks : [],
    lessons,
    schedule?.slotDurations,
  );
  const cards = new Array(lessons.length);
  const ranges = new Array(lessons.length);
  for (let index = 0; index < lessons.length; index += 1) {
    const item = lessons[index];
    const timeInfo = lessonTimes[index];
    if (!item || !timeInfo?.start || !timeInfo?.end) {
      cards[index] = null;
      ranges[index] = null;
      continue;
    }
    const range = getLessonRange(timeInfo);
    ranges[index] = range;
    cards[index] = range.startMinutes === null || range.endMinutes === null
      ? null
      : {
        subjectId: getLessonSubjectId(item),
        index,
        timeInfo,
        slotNumber: getLessonSlotNumber(item, timeInfo, slots),
        data: typeof item === "object" ? item : {},
      };
  }
  return { cards, ranges };
};

const createDayDataLookup = (schedule, slots = getScheduleSlots(schedule)) => {
  const cache = new Map();
  return (dayIndex, weekNumber) => {
    const key = `${dayIndex}:${weekNumber}`;
    if (cache.has(key)) return cache.get(key);
    const lessons = schedule?.schedule?.[dayIndex]?.[`week${weekNumber}`];
    const data = buildDayData(schedule, lessons, slots);
    cache.set(key, data);
    return data;
  };
};

const getSourceCard = (getDayData, schedule, { date, lesson }) => {
  if (!lesson || !Number.isInteger(lesson.index) || lesson.index < 0) return null;
  const dayIndex = getScheduleDayIndex(date);
  if (!Number.isInteger(dayIndex)) return null;
  const weekNumber = calculateScheduleWeek(schedule, date);
  const card = getDayData(dayIndex, weekNumber).cards[lesson.index];
  return card
    && card.subjectId === lesson.subjectId
    && (card.data === lesson.data || !hasScheduleDataChanged(card.data, lesson.data))
    ? card
    : null;
};

// The class leaves its place once; every target is then checked against the day it would join.
const prepareMove = (
  schedule,
  source,
  slots = getScheduleSlots(schedule),
  getDayData = createDayDataLookup(schedule, slots),
) => {
  if (!schedule || !source?.lesson) return null;
  const sourceCard = getSourceCard(getDayData, schedule, source);
  if (!sourceCard) return null;
  const { date, lesson } = source;
  const dayIndex = getScheduleDayIndex(date);
  const weekNumber = calculateScheduleWeek(schedule, date);
  const withoutSource = deleteScheduleLesson(schedule, dayIndex, `week${weekNumber}`, lesson.index);
  if (withoutSource === schedule) return null;
  const { recurrence, startTime, endTime, timeMode, slotNumber, ...data } = sourceCard.data;
  return { schedule, dayIndex, weekNumber, sourceCard, withoutSource, data };
};

const planPlacement = (move, targetDate, target, id, conflictAction, slotMap) => {
  const time = resolveTargetTime(move.schedule, target, slotMap);
  if (!time) return { status: "blocked" };
  const dayIndex = getScheduleDayIndex(targetDate);
  if (!Number.isInteger(dayIndex)) return { status: "blocked" };
  const weekNumber = calculateScheduleWeek(move.schedule, targetDate);
  if (isMoveSource(move, dayIndex, weekNumber, time)) {
    return { status: "source" };
  }
  const placement = {
    dayIndex,
    weekNumber,
    lesson: { ...move.data, ...(move.sourceCard.subjectId && { subjectId: move.sourceCard.subjectId }), ...time.fields },
    selection: { id, mode: "selected", weeks: [weekNumber] },
    conflictAction,
    placeFirst: !!target.first,
  };
  return conflictAction !== 'overlap' && applyLessonRecurrence(move.withoutSource, { ...placement, preview: true }).conflicts.length
    ? { status: "blocked" }
    : { status: "available", placement, time };
};

// Each grown slot shares the expanded layout unless a legacy class can resolve differently as slots are added.
const hasLegacySlotTiming = (schedule, slotCount) => schedule.schedule?.some((day) => (
  getScheduleWeekNumbers(schedule.repeat).some((week) => day?.[`week${week}`]?.some((lesson) => (
    lesson && (lesson.timeMode === "slot"
      ? !(Number.isInteger(lesson.slotNumber) && lesson.slotNumber >= 1 && lesson.slotNumber <= slotCount)
      : lesson.timeMode !== "custom" || !lesson.startTime || !lesson.endTime)
  )))
));

const createMoveCheckContext = (schedule, source, slots = getScheduleSlots(schedule)) => {
  const move = prepareMove(schedule, source, slots);
  if (!move) return null;
  return {
    move,
    slotMap: buildSlotMap(slots),
    getDayData: createDayDataLookup(move.withoutSource, slots),
  };
};

// Returns (targetDate, target) => "source" | "available" | "blocked", so a grid can mark every target of one drag.
export const createLessonMoveCheck = (original, source) => {
  if (!original || !source?.lesson) return () => "blocked";
  const baseSlots = getScheduleSlots(original);
  const base = createMoveCheckContext(original, source, baseSlots);
  if (!base) return () => "blocked";

  const slotCount = Array.isArray(original.slotDurations) ? original.slotDurations.length : 0;
  const expanded = slotCount > 0 ? extendScheduleSlots(original, slotCount + SPARE_SLOT_LIMIT) : original;
  const hasExpanded = expanded !== original;
  const expandedSlots = hasExpanded ? getScheduleSlots(expanded) : null;
  const expandedSlotMap = expandedSlots ? buildSlotMap(expandedSlots) : null;
  const maxExpandedSlot = expandedSlots ? expandedSlots.length : 0;
  const hasLegacyTiming = hasExpanded && hasLegacySlotTiming(original, slotCount);
  const canReuseBaseForSpare = hasExpanded
    && !hasLegacyTiming
    && baseSlots.length === slotCount
    && baseSlots.every((slot, index) => expandedSlots[index]?.start === slot.start && expandedSlots[index]?.end === slot.end);
  const reusedSpareContext = canReuseBaseForSpare
    ? { move: base.move, slotMap: expandedSlotMap, getDayData: base.getDayData }
    : null;

  let expandedContext;
  const legacySpareContexts = hasLegacyTiming ? new Map() : null;

  const getContextForTarget = (target) => {
    const slotNumber = target?.slotNumber;
    if (!hasExpanded || slotNumber == null || slotNumber <= slotCount || slotNumber > maxExpandedSlot) {
      return base;
    }
    if (reusedSpareContext) return reusedSpareContext;
    if (hasLegacyTiming && slotNumber < maxExpandedSlot) {
      if (!legacySpareContexts.has(slotNumber)) {
        const grown = extendScheduleSlots(original, slotNumber);
        legacySpareContexts.set(slotNumber, createMoveCheckContext(grown, source));
      }
      return legacySpareContexts.get(slotNumber);
    }
    if (expandedContext === undefined) {
      expandedContext = createMoveCheckContext(expanded, source, expandedSlots);
    }
    return expandedContext;
  };

  return (targetDate, target) => {
    const context = getContextForTarget(target);
    if (!context) return "blocked";
    const { move, slotMap, getDayData } = context;
    const time = resolveTargetTime(move.schedule, target, slotMap);
    const dayIndex = getScheduleDayIndex(targetDate);
    if (!time || !Number.isInteger(dayIndex)) return "blocked";
    const weekNumber = calculateScheduleWeek(move.schedule, targetDate);
    if (isMoveSource(move, dayIndex, weekNumber, time)) return "source";
    const range = getLessonRange(time.timeInfo);
    return getDayData(dayIndex, weekNumber).ranges.some((occupied) => rangesOverlap(range, occupied))
      ? "blocked" : "available";
  };
};

// A class's tasks follow it: the ones its removal cleared are linked again to the place it took.
const relinkMovedTasks = (moved, schedule, withoutSource, { source, targetDate, destination }) => {
  if (!Array.isArray(moved.tasks) || !Array.isArray(schedule.tasks)) return moved;
  const dayOffset = Math.round((targetDate - source.date) / DAY_MS);
  return {
    ...moved,
    tasks: moved.tasks.map((task, index) => {
      const sourceRef = schedule.tasks[index]?.lessonRef;
      if (!sourceRef || withoutSource.tasks[index]?.lessonRef) return task;
      const refDate = new Date(`${String(sourceRef.date).slice(0, 10)}T00:00:00`);
      if (!Number.isFinite(+refDate)) {
        return { ...task, lessonRef: createLessonRefForDate(moved, destination, targetDate) };
      }
      refDate.setDate(refDate.getDate() + dayOffset);
      return { ...task, lessonRef: createLessonRefForDate(moved, destination, refDate) };
    }),
  };
};

const getPlacedDestination = (schedule, move, targetDate, time, id) => {
  const index = getScheduleDayLessons(schedule, targetDate).findIndex((item) => getLessonSeriesId(item) === id);
  return index < 0 ? null : {
    index, subjectId: move.sourceCard.subjectId, data: { recurrence: { id } }, timeInfo: time.timeInfo,
  };
};

export function moveScheduleLesson(original, source, targetDate, target, id, scope = 'week', conflictAction) {
  if (scope === 'series') {
    const plan = planLessonMove(original, source, targetDate, target, scope);
    if (plan.status !== 'available' && !(plan.canOverlap && conflictAction === 'overlap')) return original;
    return placeLessonSeries(plan, plan.withoutSource, id, conflictAction) || original;
  }
  // A slot below the last one is added to the schedule when a class lands in it.
  const schedule = extendScheduleSlots(original, target?.slotNumber);
  const move = prepareMove(schedule, source);
  if (!move) return original;
  const plan = planPlacement(move, targetDate, target, id, conflictAction);
  if (plan.status !== "available") return original;

  const moved = applyLessonRecurrence(move.withoutSource, plan.placement);
  if (moved === move.withoutSource) return original;
  const destination = getPlacedDestination(moved, move, targetDate, plan.time, id);
  if (!destination) return original;
  return relinkMovedTasks(moved, schedule, move.withoutSource, { source, targetDate, destination });
}

export const planLessonMove = (original, source, targetDate, target, scope = 'week') => {
  const schedule = extendScheduleSlots(original, target?.slotNumber);
  const slots = getScheduleSlots(schedule);
  const slotMap = buildSlotMap(slots);
  const getOriginalDay = createDayDataLookup(schedule, slots);
  const move = prepareMove(schedule, source, slots, getOriginalDay);
  if (!move) return { status: 'blocked', entries: [] };
  const time = resolveTargetTime(schedule, target, slotMap);
  if (!time) return { status: 'blocked', entries: [], reason: 'time' };
  const context = getLessonSeriesContext(schedule, move.dayIndex, move.weekNumber, source.lesson.index);
  const weeks = scope === 'series' ? context.selection.weeks : [move.weekNumber];
  const dayOffset = Math.round((targetDate - source.date) / DAY_MS);
  if (dayOffset % (7 * normalizeScheduleRepeat(schedule.repeat)) === 0 && isSamePlace(move.sourceCard, time)) {
    return { status: 'source', entries: [] };
  }
  const withoutSource = scope === 'series'
    ? deleteScheduleLesson(schedule, move.dayIndex, `week${move.weekNumber}`, source.lesson.index, 'series')
    : move.withoutSource;
  const entries = weeks.map(week => {
    const date = new Date(source.date);
    date.setDate(date.getDate() + (week - move.weekNumber) * 7);
    const destinationDate = new Date(date);
    destinationDate.setDate(destinationDate.getDate() + dayOffset);
    const member = context.members.find(item => item.week === week);
    const card = member
      ? getOriginalDay(getScheduleDayIndex(date), calculateScheduleWeek(schedule, date)).cards[member.index]
      : move.sourceCard;
    const { recurrence, startTime, endTime, timeMode, slotNumber, ...data } = card.data;
    const placement = {
      dayIndex: getScheduleDayIndex(destinationDate), weekNumber: calculateScheduleWeek(schedule, destinationDate),
      lesson: { ...data, ...(card.subjectId && { subjectId: card.subjectId }), ...time.fields },
      selection: { mode: 'selected', weeks: [calculateScheduleWeek(schedule, destinationDate)] },
      placeFirst: !!target.first,
    };
    const preview = applyLessonRecurrence(withoutSource, { ...placement, preview: true });
    return {
      week, date, targetDate: destinationDate, card, placement,
      blocked: preview.conflicts.length > 0, conflicts: preview.conflicts, timeFull: preview.timeFull,
    };
  });
  const blocked = entries.some(entry => entry.blocked);
  const timeFull = entries.some(entry => entry.timeFull);
  let swapPartner = null;
  if (scope === 'week' && entries.length === 1 && entries[0].conflicts.length === 1) {
    const conflict = entries[0].conflicts[0];
    const targetDayIndex = getScheduleDayIndex(targetDate);
    const targetWeekNumber = calculateScheduleWeek(schedule, targetDate);
    const getWithoutSourceDay = createDayDataLookup(withoutSource, slots);
    const conflictCard = getWithoutSourceDay(targetDayIndex, targetWeekNumber).cards[conflict.index];
    const conflictBaseData = conflictCard ? stripMoveTimingFields(conflictCard.data) : null;
    const sameSourceDay = targetDayIndex === move.dayIndex && targetWeekNumber === move.weekNumber;
    const targetCards = getOriginalDay(targetDayIndex, targetWeekNumber).cards;
    const partnerCard = conflictCard ? targetCards.find((card) => (
      card
      && (!sameSourceDay || card.index !== source.lesson.index)
      && card.subjectId === conflictCard.subjectId
      && card.slotNumber === conflictCard.slotNumber
      && card.timeInfo?.start === conflictCard.timeInfo?.start
      && card.timeInfo?.end === conflictCard.timeInfo?.end
      && !hasScheduleDataChanged(stripMoveTimingFields(card.data), conflictBaseData)
    )) : null;
    if (partnerCard && createLessonSwapCheck(schedule, source)({ date: targetDate, lesson: partnerCard })) {
      swapPartner = { date: targetDate, lesson: partnerCard };
    }
  }
  return {
    status: blocked ? 'blocked' : 'available', canOverlap: blocked && !timeFull, ...(timeFull && { reason: 'full' }),
    swapPartner, entries, withoutSource, schedule, time, context, dayOffset,
  };
};

const placeLessonSeries = (plan, schedule, id, conflictAction) => {
  const ids = new Set();
  let moved = schedule;
  for (const entry of plan.entries) {
    const memberId = `${id}-${entry.week}`;
    ids.add(memberId);
    const next = applyLessonRecurrence(moved, {
      ...entry.placement, selection: { ...entry.placement.selection, id: memberId }, conflictAction,
    });
    if (next === moved) return null;
    moved = next;
  }
  const weeks = plan.entries.map(entry => entry.placement.weekNumber).sort((a, b) => a - b);
  const recurrence = { id, mode: plan.context.selection.mode, weeks };
  moved = { ...moved, schedule: moved.schedule.map(day => Object.fromEntries(Object.entries(day || {}).map(([key, lessons]) => [
    key, Array.isArray(lessons) ? lessons.map(lesson => ids.has(getLessonSeriesId(lesson)) ? { ...lesson, recurrence } : lesson) : lessons,
  ]))) };
  if (!Array.isArray(plan.schedule.tasks)) return moved;
  return { ...moved, tasks: moved.tasks.map((task, index) => {
    const ref = plan.schedule.tasks[index]?.lessonRef;
    if (!ref || plan.withoutSource.tasks[index]?.lessonRef) return task;
    const entry = plan.entries.find(item => `week${item.week}` === ref.weekKey);
    if (!entry) return task;
    const destination = getPlacedDestination(moved, { sourceCard: entry.card }, entry.targetDate, plan.time, id);
    if (!destination) return task;
    const date = new Date(`${String(ref.date).slice(0, 10)}T00:00:00`);
    if (Number.isNaN(+date)) return task;
    date.setDate(date.getDate() + plan.dayOffset);
    return { ...task, lessonRef: createLessonRefForDate(moved, destination, date) };
  }) };
};

const stripMoveTimingFields = (data) => {
  const { recurrence, startTime, endTime, timeMode, slotNumber, ...rest } = data || {};
  return rest;
};

const findMatchedSecondCardIndex = (cards, secondCard, secondBaseData) => cards.findIndex((card) => (
  card
  && card.subjectId === secondCard.subjectId
  && !hasScheduleDataChanged(stripMoveTimingFields(card.data), secondBaseData)
  && card.timeInfo?.start === secondCard.timeInfo?.start
  && card.timeInfo?.end === secondCard.timeInfo?.end
));

// Where two classes stand after they trade places. Slots are traded as they are; otherwise each class keeps its length.
// On one day the earlier place keeps its start and the later one its end, so the free time between them stays.
// null when they share time on that day.
const getSwapTargets = (slots, firstCard, secondCard, sameDay) => {
  if (firstCard.slotNumber != null && secondCard.slotNumber != null) {
    return sameDay && firstCard.slotNumber === secondCard.slotNumber ? null
      : { first: { slotNumber: secondCard.slotNumber }, second: { slotNumber: firstCard.slotNumber } };
  }
  const first = getLessonRange(firstCard.timeInfo);
  const second = getLessonRange(secondCard.timeInfo);
  if (sameDay && rangesOverlap(first, second)) return null;
  const placeAt = (place, { startMinutes, endMinutes }, keepsEnd) => {
    const length = endMinutes - startMinutes;
    const start = keepsEnd ? place.endMinutes - length : place.startMinutes;
    const time = { start: formatMinutesToTime(start), end: formatMinutesToTime(start + length) };
    const slot = slots.find((item) => item.start === time.start && item.end === time.end);
    return slot ? { slotNumber: slot.number } : { startTime: time.start, endTime: time.end };
  };
  return {
    first: placeAt(second, first, sameDay && second.startMinutes > first.startMinutes),
    second: placeAt(first, second, sameDay && first.startMinutes > second.startMinutes),
  };
};

const isSameDay = (left, right) => new Date(left).toDateString() === new Date(right).toDateString();

// The same for two shown classes ({ date, lesson }), so a grid can show the trade before it is made.
export const getLessonSwapTargets = (schedule, first, second) => {
  const targets = getSwapTargets(getScheduleSlots(schedule), first.lesson, second.lesson, isSameDay(first.date, second.date));
  return targets && resolveTargetTime(schedule, targets.first) && resolveTargetTime(schedule, targets.second) ? targets : null;
};

// Both classes leave their places, then each takes the other's place; null when either cannot.
const planSwap = (schedule, first, second, firstId, secondId, conflictAction) => {
  const slots = getScheduleSlots(schedule);
  const slotMap = buildSlotMap(slots);
  const getOriginalDay = createDayDataLookup(schedule, slots);
  const firstMove = prepareMove(schedule, first, slots, getOriginalDay);
  const secondCard = getSourceCard(getOriginalDay, schedule, second);
  if (!firstMove || !secondCard) return null;
  const secondDayIndex = getScheduleDayIndex(second.date);
  const secondWeekNumber = calculateScheduleWeek(schedule, second.date);
  const secondBaseData = stripMoveTimingFields(secondCard.data);
  const getAfterFirstDay = createDayDataLookup(firstMove.withoutSource, slots);
  const afterFirstCards = getAfterFirstDay(secondDayIndex, secondWeekNumber).cards;
  const secondPlace = findMatchedSecondCardIndex(afterFirstCards, secondCard, secondBaseData);
  const matchedSecondCard = secondPlace >= 0 ? afterFirstCards[secondPlace] : null;
  const secondMove = !matchedSecondCard ? null : prepareMove(firstMove.withoutSource, {
    date: second.date, lesson: { index: secondPlace, subjectId: matchedSecondCard.subjectId, data: matchedSecondCard.data },
  }, slots, getAfterFirstDay);
  if (!secondMove) return null;
  const targets = getSwapTargets(slots, firstMove.sourceCard, secondCard,
    secondDayIndex === firstMove.dayIndex && secondWeekNumber === firstMove.weekNumber);
  if (!targets) return null;

  const firstPlan = planPlacement({ ...firstMove, withoutSource: secondMove.withoutSource }, second.date, targets.first, firstId, conflictAction, slotMap);
  if (firstPlan.status !== "available") return null;
  const afterFirst = applyLessonRecurrence(secondMove.withoutSource, firstPlan.placement);
  if (afterFirst === secondMove.withoutSource) return null;
  const secondPlan = planPlacement({ ...secondMove, withoutSource: afterFirst }, first.date, targets.second, secondId, conflictAction, slotMap);
  if (secondPlan.status !== "available") return null;
  const swapped = applyLessonRecurrence(afterFirst, secondPlan.placement);
  if (swapped === afterFirst) return null;

  const firstDestination = getPlacedDestination(swapped, firstMove, second.date, firstPlan.time, firstId);
  const secondDestination = getPlacedDestination(swapped, secondMove, first.date, secondPlan.time, secondId);
  if (!firstDestination || !secondDestination) return null;
  const withFirstTasks = relinkMovedTasks(swapped, schedule, firstMove.withoutSource, {
    source: first, targetDate: second.date, destination: firstDestination,
  });
  return relinkMovedTasks(withFirstTasks, firstMove.withoutSource, secondMove.withoutSource, {
    source: second, targetDate: first.date, destination: secondDestination,
  });
};

// Remove both series before placing either one. A full slot still has room for the class taking its partner's place.
const swapLessonSeries = (schedule, first, second, firstId, secondId) => {
  const targets = getLessonSwapTargets(schedule, first, second);
  if (!targets) return null;
  const firstPlan = planLessonMove(schedule, first, second.date, targets.first, 'series');
  if (!firstPlan.entries.length) return null;
  const remaining = firstPlan.withoutSource;
  const { cards } = createDayDataLookup(remaining)(getScheduleDayIndex(second.date), calculateScheduleWeek(remaining, second.date));
  const lesson = cards[findMatchedSecondCardIndex(cards, second.lesson, stripMoveTimingFields(second.lesson.data))];
  if (!lesson) return null;
  const secondPlan = planLessonMove(remaining, { date: second.date, lesson }, first.date, targets.second, 'series');
  if (!secondPlan.entries.length) return null;
  const moved = placeLessonSeries(firstPlan, secondPlan.withoutSource, firstId, 'overlap');
  return moved && placeLessonSeries(secondPlan, moved, secondId, 'overlap');
};

// Two classes trade places; returns the schedule unchanged when they cannot. Other classes are in the way unless
// `conflictAction` is 'overlap'; trading whole series (`scope`) always places the classes beside them.
export const swapScheduleLessons = (schedule, first, second, firstId, secondId, scope = 'week', conflictAction) => (
  (scope === 'series'
    ? swapLessonSeries(schedule, first, second, firstId, secondId)
    : planSwap(schedule, first, second, firstId, secondId, conflictAction)) || schedule
);

// What a copy of a class needs, kept apart from the schedule so it can be pasted after the class itself has changed.
export const pickLessonCopy = (schedule, source) => {
  const { data, subjectId, index } = source.lesson;
  const week = calculateScheduleWeek(schedule, source.date);
  const repeats = getSourceCard(createDayDataLookup(schedule), schedule, source)
    ? getLessonSeriesContext(schedule, getScheduleDayIndex(source.date), week, index).selection : { mode: 'selected', weeks: [week] };
  return { lesson: { ...stripMoveTimingFields(data), ...(subjectId && { subjectId }) }, mode: repeats.mode, weeks: repeats.weeks, week };
};

// The cycle weeks a copy repeats in: the weeks of its class, moved along when it is pasted into another week.
export const getCopyWeeks = (schedule, copy, date) => {
  const repeat = normalizeScheduleRepeat(schedule.repeat);
  const shift = calculateScheduleWeek(schedule, date) - copy.week;
  return copy.weeks.map((week) => ((week - 1 + shift + repeat) % repeat) + 1).sort((left, right) => left - right);
};

// A copy can share time in the shown week even when it no longer fits in another week of its series.
export const planLessonCopy = (original, copy, date, target) => {
  const schedule = extendScheduleSlots(original, target?.slotNumber);
  const range = getLessonRange(resolveTargetTime(schedule, target)?.timeInfo);
  const dayIndex = getScheduleDayIndex(date);
  const getDayData = createDayDataLookup(schedule);
  const weeks = getCopyWeeks(schedule, copy, date);
  const currentWeek = calculateScheduleWeek(schedule, date);
  const sharedWeeks = weeks.filter((week) => week !== currentWeek
    && getDayData(dayIndex, week).ranges.some((occupied) => rangesOverlap(range, occupied)));
  const full = week => isLessonTimeFull(range, getDayData(dayIndex, week).ranges);
  return { weeks, sharedWeeks, timeFull: full(currentWeek), seriesFull: sharedWeeks.some(full) };
};

// Places a copy ({ lesson, mode, weeks, week }) beside any class already there.
export const pasteLessonCopy = (original, copy, date, target, id, scope = 'week') => {
  const schedule = extendScheduleSlots(original, target?.slotNumber);
  const time = resolveTargetTime(schedule, target);
  const dayIndex = getScheduleDayIndex(date);
  if (!time || !Number.isInteger(dayIndex)) return original;
  const weekNumber = calculateScheduleWeek(schedule, date);
  const pasted = applyLessonRecurrence(schedule, {
    dayIndex,
    weekNumber,
    lesson: { ...copy.lesson, ...time.fields },
    selection: scope === 'series'
      ? { id, mode: copy.mode, weeks: getCopyWeeks(schedule, copy, date) } : { id, mode: 'selected', weeks: [weekNumber] },
    conflictAction: 'overlap',
    placeFirst: !!target.first,
  });
  return pasted === schedule ? original : pasted;
};

// Returns (second) => whether the dragged class and `second` ({ date, lesson }) can trade places.
export const createLessonSwapCheck = (schedule, first) => {
  if (!schedule || !first?.lesson) return () => false;
  const slots = getScheduleSlots(schedule);
  const slotMap = buildSlotMap(slots);
  const getOriginalDay = createDayDataLookup(schedule, slots);
  const firstMove = prepareMove(schedule, first, slots, getOriginalDay);
  if (!firstMove) return () => false;

  const getAfterFirstDayRaw = createDayDataLookup(firstMove.withoutSource, slots);
  const getAfterFirstDay = (dayIndex, weekNumber) => (
    dayIndex === firstMove.dayIndex
      ? getAfterFirstDayRaw(dayIndex, weekNumber)
      : getOriginalDay(dayIndex, weekNumber)
  );
  const firstDayAfterFirstRanges = getAfterFirstDay(firstMove.dayIndex, firstMove.weekNumber).ranges;
  const resultCache = new Map();

  return (second) => {
    if (!second?.lesson) return false;
    const secondDayIndex = getScheduleDayIndex(second.date);
    if (!Number.isInteger(secondDayIndex)) return false;
    const secondWeekNumber = calculateScheduleWeek(schedule, second.date);
    const secondCard = getSourceCard(getOriginalDay, schedule, second);
    if (!secondCard) return false;

    const cacheKey = `${secondDayIndex}:${secondWeekNumber}:${secondCard.index}:${secondCard.subjectId}:${secondCard.timeInfo?.start}:${secondCard.timeInfo?.end}`;
    if (resultCache.has(cacheKey)) return resultCache.get(cacheKey);

    const evaluate = () => {
      const sameDayWeek = secondDayIndex === firstMove.dayIndex && secondWeekNumber === firstMove.weekNumber;
      const targets = getSwapTargets(slots, firstMove.sourceCard, secondCard, sameDayWeek);
      const secondTime = targets && resolveTargetTime(schedule, targets.first, slotMap);
      const firstTime = targets && resolveTargetTime(schedule, targets.second, slotMap);
      if (!firstTime || !secondTime) return false;
      if (isMoveSource(firstMove, secondDayIndex, secondWeekNumber, secondTime)) return false;
      const firstRange = getLessonRange(firstTime.timeInfo);
      const afterFirstDay = getAfterFirstDay(secondDayIndex, secondWeekNumber);
      const secondBaseData = stripMoveTimingFields(secondCard.data);
      const secondPlace = findMatchedSecondCardIndex(afterFirstDay.cards, secondCard, secondBaseData);
      if (secondPlace < 0) return false;

      const matchedSecondCard = afterFirstDay.cards[secondPlace];
      if (sameDayWeek && isSamePlace(matchedSecondCard, firstTime)) return false;

      const secondRange = getLessonRange(secondTime.timeInfo);
      if (sameDayWeek && rangesOverlap(firstRange, secondRange)) return false;

      const hasOverrides = Boolean(matchedSecondCard.data?.recurrence?.overrides?.length);
      let secondDayRanges = afterFirstDay.ranges;
      let firstDayRanges = sameDayWeek ? afterFirstDay.ranges : firstDayAfterFirstRanges;

      if (hasOverrides) {
        const withoutBoth = deleteScheduleLesson(
          firstMove.withoutSource,
          secondDayIndex,
          `week${secondWeekNumber}`,
          secondPlace,
        );
        if (withoutBoth === firstMove.withoutSource) return false;
        const secondLessons = withoutBoth.schedule?.[secondDayIndex]?.[`week${secondWeekNumber}`];
        secondDayRanges = buildLessonRanges(withoutBoth, secondLessons).map((range, index) => (
          secondLessons?.[index] ? range : null
        ));
        if (sameDayWeek) firstDayRanges = secondDayRanges;
      }

      for (let index = 0; index < secondDayRanges.length; index += 1) {
        if (!hasOverrides && index === secondPlace) continue;
        if (rangesOverlap(secondRange, secondDayRanges[index])) return false;
      }

      for (let index = 0; index < firstDayRanges.length; index += 1) {
        if (!hasOverrides && sameDayWeek && index === secondPlace) continue;
        if (rangesOverlap(firstRange, firstDayRanges[index])) return false;
      }

      return true;
    };

    const eligible = evaluate();
    resultCache.set(cacheKey, eligible);
    return eligible;
  };
};
