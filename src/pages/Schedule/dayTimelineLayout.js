import { getDurationMinutes, parseTimeToMinutes } from "../../utils/scheduleTime";
import { buildTimeAxis, getAxisTop, layoutLanes } from "../../utils/timeLayout";

// The day list's measures. A class of the schedule's usual length keeps the usual card, a clearly shorter or longer one
// gets a slightly lower or taller card: the list shows the difference and stays a list, the time says the rest.
export const DAY_CARD_HEIGHT = 90;
export const SHORT_CARD_HEIGHT = 72;
export const LONG_CARD_HEIGHT = 116;
const SHORT_SHARE = 0.75;
const LONG_SHARE = 1.25;
// Beside another class a card is half as wide, so a usual one needs a little more to keep its place under the title.
const OVERLAP_CARD_HEIGHT = 100;
// How much time alone adds beside other classes: enough to see which one starts first and which one ends last.
const OVERLAP_STEP = 24;
// More classes at once than this would leave no room for their names, so the list shows them one under another.
const MAX_LANES = 3;

export const getUsualClassMinutes = (schedule) => {
  const durations = (schedule?.slotDurations || []).map(Number).filter((minutes) => minutes > 0)
    .sort((left, right) => left - right);
  return durations[Math.floor((durations.length - 1) / 2)] || Number(schedule?.duration) || 45;
};

export const getDayCardHeight = (timeInfo, usualMinutes) => {
  const share = getDurationMinutes(timeInfo?.start, timeInfo?.end) / usualMinutes;
  if (!(share > 0) || (share > SHORT_SHARE && share < LONG_SHARE)) return DAY_CARD_HEIGHT;
  return share < 1 ? SHORT_CARD_HEIGHT : LONG_CARD_HEIGHT;
};

// Runs of classes that overlap in time, by the timeline index of their first class. Each class is
// { lesson, start, end, lane, span, lanes }.
export const getOverlapGroups = (timeline) => {
  const groups = new Map();
  let from = 0;
  let run = [];
  const close = () => {
    if (run.length > 1) {
      const lanes = layoutLanes(run);
      if (lanes[0].lanes <= MAX_LANES) groups.set(from, run.map((range, index) => ({ ...range, ...lanes[index] })));
    }
    run = [];
  };
  timeline.forEach((entry, index) => {
    const start = entry.type === "lesson" ? parseTimeToMinutes(entry.lesson.timeInfo.start) : null;
    const end = start === null ? null : start + getDurationMinutes(entry.lesson.timeInfo.start, entry.lesson.timeInfo.end);
    if (start === null || run.length && start >= Math.max(...run.map((range) => range.end))) close();
    if (start === null) return;
    if (!run.length) from = index;
    run.push({ lesson: entry.lesson, start, end });
  });
  close();
  return groups;
};

// Overlapping classes share one stretch of time side by side: each starts and ends where it does beside the others, and
// the group is only as tall as their cards need.
export const getOverlapGroupLayout = (group, usualMinutes, gap) => {
  const axis = buildTimeAxis({
    slots: [], scale: OVERLAP_STEP / usualMinutes,
    classes: group.map(({ lesson, start, end }) => {
      const height = getDayCardHeight(lesson.timeInfo, usualMinutes);
      return { start, end, min: (height === DAY_CARD_HEIGHT ? OVERLAP_CARD_HEIGHT : height) + gap };
    }),
  });
  return {
    height: axis.height,
    places: group.map(({ lesson, start, end, lane, span, lanes }) => {
      const top = getAxisTop(axis, start);
      return { lesson, top, height: getAxisTop(axis, end, "end") - top - gap, left: lane / lanes, width: span / lanes, lanes };
    }),
  };
};
