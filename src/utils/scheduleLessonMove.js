import {
  buildScheduleSlots,
  extendScheduleSlots,
  SPARE_SLOT_LIMIT,
  calculateScheduleWeek,
  getScheduleDayIndex,
  getScheduleDayLessons,
  parseTimeToMinutes,
  prepareScheduleDays,
} from "./scheduleTime";
import { applyLessonRecurrence, getLessonSeriesContext, getLessonSeriesId } from "./lessonRecurrence";
import { deleteScheduleLesson } from "./scheduleDeletion";
import { hasScheduleDataChanged } from "./scheduleDataFingerprint";
import { createLessonRefForDate } from "./taskLessonLinking";

const DAY_MS = 86400000;
const MOVE_FIELDS = ['schedule', 'tasks', 'slotDurations', 'breaks'];

export const canUndoLessonMove = (schedule, change) => Boolean(change && schedule?.id === change.after.id
  && MOVE_FIELDS.every(field => !hasScheduleDataChanged(schedule[field], change.after[field])));

export const undoLessonMove = (schedule, change) => {
  if (!canUndoLessonMove(schedule, change)) return schedule;
  const restored = { ...schedule };
  for (const field of MOVE_FIELDS) {
    if (change.before[field] === undefined) delete restored[field];
    else restored[field] = change.before[field];
  }
  return restored;
};

// A target is one of the schedule's slots ({ slotNumber }) or an own time ({ startTime, endTime }).
const resolveTargetTime = (schedule, target) => {
  if (target?.slotNumber != null) {
    const slot = buildScheduleSlots(schedule.start_time, schedule.duration, schedule.breaks, schedule.slotDurations)
      .find((item) => item.number === target.slotNumber);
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

// The class leaves its place once; every target is then checked against the day it would join.
const prepareMove = (schedule, { date, lesson }) => {
  const sourceCard = prepareScheduleDays(schedule)(date).cards[lesson.index];
  if (!sourceCard || sourceCard.subjectId !== lesson.subjectId || hasScheduleDataChanged(sourceCard.data, lesson.data)) return null;
  const dayIndex = getScheduleDayIndex(date);
  const weekNumber = calculateScheduleWeek(schedule, date);
  const withoutSource = deleteScheduleLesson(schedule, dayIndex, `week${weekNumber}`, lesson.index);
  if (withoutSource === schedule) return null;
  const { recurrence, startTime, endTime, timeMode, slotNumber, ...data } = sourceCard.data;
  return { schedule, dayIndex, weekNumber, sourceCard, withoutSource, data };
};

const planPlacement = (move, targetDate, target, id, conflictAction) => {
  const time = resolveTargetTime(move.schedule, target);
  if (!time) return { status: "blocked" };
  const dayIndex = getScheduleDayIndex(targetDate);
  const weekNumber = calculateScheduleWeek(move.schedule, targetDate);
  if (dayIndex === move.dayIndex && weekNumber === move.weekNumber && isSamePlace(move.sourceCard, time)) {
    return { status: "source" };
  }
  const placement = {
    dayIndex,
    weekNumber,
    lesson: { ...move.data, ...(move.sourceCard.subjectId && { subjectId: move.sourceCard.subjectId }), ...time.fields },
    selection: { id, mode: "selected", weeks: [weekNumber] },
    conflictAction,
  };
  return conflictAction !== 'overlap' && applyLessonRecurrence(move.withoutSource, { ...placement, preview: true }).conflicts.length
    ? { status: "blocked" }
    : { status: "available", placement, time };
};

// Returns (targetDate, target) => "source" | "available" | "blocked", so a grid can mark every target of one drag.
export const createLessonMoveCheck = (schedule, source) => {
  const move = prepareMove(extendScheduleSlots(schedule, (schedule.slotDurations?.length || 0) + SPARE_SLOT_LIMIT), source);
  return (targetDate, target) => (move ? planPlacement(move, targetDate, target, "preview").status : "blocked");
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
  if (scope === 'series') return moveLessonSeries(original, source, targetDate, target, id, conflictAction);
  // A slot below the last one is added to the schedule when a class lands in it.
  const schedule = extendScheduleSlots(original, target?.slotNumber);
  const move = prepareMove(schedule, source);
  if (!move) return original;
  const plan = planPlacement(move, targetDate, target, id, conflictAction);
  if (plan.status !== "available") return original;

  const moved = applyLessonRecurrence(move.withoutSource, plan.placement);
  const destination = getPlacedDestination(moved, move, targetDate, plan.time, id);
  if (!destination) return original;
  return relinkMovedTasks(moved, schedule, move.withoutSource, { source, targetDate, destination });
}

export const planLessonMove = (original, source, targetDate, target, scope = 'week') => {
  const schedule = extendScheduleSlots(original, target?.slotNumber);
  const move = prepareMove(schedule, source);
  if (!move) return { status: 'blocked', entries: [] };
  const time = resolveTargetTime(schedule, target);
  if (!time) return { status: 'blocked', entries: [], reason: 'time' };
  const context = getLessonSeriesContext(schedule, move.dayIndex, move.weekNumber, source.lesson.index);
  const weeks = scope === 'series' ? context.selection.weeks : [move.weekNumber];
  const dayOffset = Math.round((targetDate - source.date) / DAY_MS);
  if (dayOffset % (7 * Number(schedule.repeat || 1)) === 0 && isSamePlace(move.sourceCard, time)) {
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
    const card = member ? prepareScheduleDays(schedule)(date).cards[member.index] : move.sourceCard;
    const { recurrence, startTime, endTime, timeMode, slotNumber, ...data } = card.data;
    const placement = {
      dayIndex: getScheduleDayIndex(destinationDate), weekNumber: calculateScheduleWeek(schedule, destinationDate),
      lesson: { ...data, ...(card.subjectId && { subjectId: card.subjectId }), ...time.fields },
      selection: { mode: 'selected', weeks: [calculateScheduleWeek(schedule, destinationDate)] },
    };
    const blocked = applyLessonRecurrence(withoutSource, { ...placement, preview: true }).conflicts.length > 0;
    return { week, date, targetDate: destinationDate, card, placement, blocked };
  });
  const canOverlap = entries.some(entry => entry.blocked);
  return { status: canOverlap ? 'blocked' : 'available', canOverlap, entries, withoutSource, schedule, time, context };
};

const moveLessonSeries = (original, source, targetDate, target, id, conflictAction) => {
  const plan = planLessonMove(original, source, targetDate, target, 'series');
  if (plan.status !== 'available' && !(plan.canOverlap && conflictAction === 'overlap')) return original;
  const ids = plan.entries.map(entry => `${id}-${entry.week}`);
  let moved = plan.entries.reduce((current, entry, index) => applyLessonRecurrence(current, {
    ...entry.placement, selection: { ...entry.placement.selection, id: ids[index] }, conflictAction,
  }), plan.withoutSource);
  const weeks = plan.entries.map(entry => entry.placement.weekNumber).sort((a, b) => a - b);
  const recurrence = { id, mode: plan.context.selection.mode, weeks };
  moved = { ...moved, schedule: moved.schedule.map(day => Object.fromEntries(Object.entries(day || {}).map(([key, lessons]) => [
    key, Array.isArray(lessons) ? lessons.map(lesson => ids.includes(getLessonSeriesId(lesson)) ? { ...lesson, recurrence } : lesson) : lessons,
  ]))) };
  if (!Array.isArray(original.tasks)) return moved;
  const dayOffset = Math.round((targetDate - source.date) / DAY_MS);
  return { ...moved, tasks: moved.tasks.map((task, index) => {
    const ref = original.tasks[index]?.lessonRef;
    if (!ref || plan.withoutSource.tasks[index]?.lessonRef) return task;
    const entry = plan.entries.find(item => `week${item.week}` === ref.weekKey);
    if (!entry) return task;
    const destination = getPlacedDestination(moved, { sourceCard: entry.card }, entry.targetDate, plan.time, id);
    if (!destination) return task;
    const date = new Date(`${String(ref.date).slice(0, 10)}T00:00:00`);
    if (Number.isNaN(+date)) return task;
    date.setDate(date.getDate() + dayOffset);
    return { ...task, lessonRef: createLessonRefForDate(moved, destination, date) };
  }) };
};

const getCardTime = (card) => (card.slotNumber != null
  ? { slotNumber: card.slotNumber }
  : { startTime: card.timeInfo.start, endTime: card.timeInfo.end });

// Both classes leave their places, then each takes the other's time and day; null when either cannot.
const planSwap = (schedule, first, second, firstId, secondId) => {
  const firstMove = prepareMove(schedule, first);
  const secondCard = prepareMove(schedule, second)?.sourceCard;
  if (!firstMove || !secondCard) return null;
  const secondPlace = prepareScheduleDays(firstMove.withoutSource)(second.date).cards.findIndex((card) => (
    card.subjectId === secondCard.subjectId && !hasScheduleDataChanged(card.data, secondCard.data)
      && card.timeInfo.start === secondCard.timeInfo.start && card.timeInfo.end === secondCard.timeInfo.end
  ));
  const secondMove = secondPlace < 0 ? null : prepareMove(firstMove.withoutSource, {
    date: second.date, lesson: { index: secondPlace, subjectId: secondCard.subjectId, data: secondCard.data },
  });
  if (!secondMove) return null;

  const firstPlan = planPlacement({ ...firstMove, withoutSource: secondMove.withoutSource }, second.date, getCardTime(secondCard), firstId);
  if (firstPlan.status !== "available") return null;
  const afterFirst = applyLessonRecurrence(secondMove.withoutSource, firstPlan.placement);
  const secondPlan = planPlacement({ ...secondMove, withoutSource: afterFirst }, first.date, getCardTime(firstMove.sourceCard), secondId);
  if (secondPlan.status !== "available") return null;
  const swapped = applyLessonRecurrence(afterFirst, secondPlan.placement);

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

// Two classes trade places; returns the schedule unchanged when they cannot.
export const swapScheduleLessons = (schedule, first, second, firstId, secondId) => (
  planSwap(schedule, first, second, firstId, secondId) || schedule
);

// Returns (second) => whether the dragged class and `second` ({ date, lesson }) can trade places.
export const createLessonSwapCheck = (schedule, first) => (second) => (
  planSwap(schedule, first, second, "preview-first", "preview-second") !== null
);
