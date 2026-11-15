import {
  buildScheduleSlots,
  extendScheduleSlots,
  SPARE_SLOT_LIMIT,
  calculateScheduleWeek,
  getScheduleDayIndex,
  getScheduleDayLessons,
  prepareScheduleDays,
} from "./scheduleTime";
import { applyLessonRecurrence, getLessonSeriesId } from "./lessonRecurrence";
import { deleteScheduleLesson } from "./scheduleDeletion";
import { hasScheduleDataChanged } from "./scheduleDataFingerprint";
import { createLessonRefForDate } from "./taskLessonLinking";

const DAY_MS = 86400000;

// A target is one of the schedule's slots ({ slotNumber }) or an own time ({ startTime, endTime }).
const resolveTargetTime = (schedule, target) => {
  if (target?.slotNumber != null) {
    const slot = buildScheduleSlots(schedule.start_time, schedule.duration, schedule.breaks, schedule.slotDurations)
      .find((item) => item.number === target.slotNumber);
    return slot && { fields: { timeMode: "slot", slotNumber: slot.number }, timeInfo: slot };
  }
  const { startTime, endTime } = target || {};
  return startTime && endTime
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

const planPlacement = (move, targetDate, target, id) => {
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
  };
  return applyLessonRecurrence(move.withoutSource, { ...placement, preview: true }).conflicts.length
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

export function moveScheduleLesson(original, source, targetDate, target, id) {
  // A slot below the last one is added to the schedule when a class lands in it.
  const schedule = extendScheduleSlots(original, target?.slotNumber);
  const move = prepareMove(schedule, source);
  if (!move) return original;
  const plan = planPlacement(move, targetDate, target, id);
  if (plan.status !== "available") return original;

  const moved = applyLessonRecurrence(move.withoutSource, plan.placement);
  const destination = getPlacedDestination(moved, move, targetDate, plan.time, id);
  if (!destination) return original;
  return relinkMovedTasks(moved, schedule, move.withoutSource, { source, targetDate, destination });
}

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
