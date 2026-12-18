import { buildLessonOccurrences, createDateAtTime, formatLocalDateKey, normalizeScheduleDate, parseTimeToMinutes } from './scheduleTime';
import { createTaskLessonRefresher } from './taskLessonLinking';
import { getTaskDeadline } from './taskViewFilter';

const MINUTE = 60_000;
const STEP = 15;
const MAX_BLOCK = 60;

const priorityRank = { high: 2, normal: 1, low: 0 };
const difficultyRank = { hard: 2, normal: 1, easy: 0 };

function compareTasks(a, b) {
  return a.deadline - b.deadline
    || (priorityRank[b.task?.priority] ?? 1) - (priorityRank[a.task?.priority] ?? 1)
    || (difficultyRank[b.task?.difficulty] ?? 1) - (difficultyRank[a.task?.difficulty] ?? 1);
}

export function estimatedWorkMinutes(task) {
  const estimate = Number(task.estimatedMinutes);
  const fallback = task.difficulty === 'hard' ? 90 : task.difficulty === 'easy' ? 30 : 45;
  return estimate > 0 ? Math.min(480, Math.ceil(estimate / STEP) * STEP) : fallback;
}

export function getPlannerTasks(schedules) {
  const tasks = [];
  for (const schedule of schedules) {
    if (!schedule?.id || schedule.isDeleted || !Array.isArray(schedule.tasks)) continue;
    const refresh = createTaskLessonRefresher(schedule);
    for (const original of schedule.tasks) {
      if (!original?.id || original.completed || original.isDeleted) continue;
      const task = refresh(original);
      const deadline = getTaskDeadline(task);
      tasks.push({ key: JSON.stringify([schedule.id, task.id]), task, schedule, deadline });
    }
  }
  return tasks.sort(compareTasks);
}

export function getUnplannedTasks({ blocks, durations, scheduleIds }, entries) {
  const planned = new Map();
  for (const { key, start, end } of blocks) {
    planned.set(key, (planned.get(key) ?? 0) + (end - start) / MINUTE);
  }
  const unplanned = [];
  for (const [key, entry] of entries) {
    if (scheduleIds && !scheduleIds.includes(entry.schedule.id)) continue;
    const estimate = durations?.[key];
    const allocated = planned.get(key) ?? 0;
    if (estimate == null) {
      // Added since saving, or absent from a legacy plan without estimates.
      if (!planned.has(key)) unplanned.push({ key, minutes: null });
    } else if (estimate > allocated) {
      unplanned.push({ key, minutes: estimate - allocated });
    }
  }
  return unplanned;
}

function getScheduleClasses(schedules, from, horizonDays) {
  return schedules.filter(schedule => !schedule?.isDeleted).flatMap(schedule =>
    buildLessonOccurrences(schedule, { from, horizonDays, includePast: true })
      .filter(({ startAt, endAt }) => endAt && endAt > startAt)
  ).sort((a, b) => a.startAt - b.startAt);
}

export function getPlanBlocksWithStatus(schedules, blocks, entries, now = Date.now()) {
  const classesByDay = new Map();
  return blocks.map(block => {
    const { key, start, end } = block;
    if (block.done) return { ...block, status: 'done' };
    if (end <= now) return { ...block, status: 'ended' };
    if (end > entries.get(key).deadline) return { ...block, status: 'deadline_conflict' };

    const date = normalizeScheduleDate(start);
    const day = date.getTime();
    if (!classesByDay.has(day)) {
      // Include classes that run past midnight and blocks shifted to a different time zone.
      date.setDate(date.getDate() - 1);
      classesByDay.set(day, getScheduleClasses(schedules, date, 3));
    }
    const conflict = classesByDay.get(day).some(({ startAt, endAt }) => startAt < end && endAt > start);
    return { ...block, status: conflict ? 'class_conflict' : null };
  });
}

export function plannerDates(weekStart) {
  const first = normalizeScheduleDate(weekStart);
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(first);
    day.setDate(day.getDate() + index);
    return day;
  });
}

// A nonexistent local time should stop at the spring transition, not drift an hour later.
function availabilityTime(date, time) {
  const value = createDateAtTime(date, time);
  if (!value) return null;
  const requested = parseTimeToMinutes(time);
  if (value.getHours() * 60 + value.getMinutes() > requested) {
    const offset = value.getTimezoneOffset();
    while (value > date && new Date(value.getTime() - MINUTE).getTimezoneOffset() === offset) {
      value.setTime(value.getTime() - MINUTE);
    }
  }
  return value;
}

// The time picker can only select the first occurrence of a repeated wall-clock minute.
function repeatedHour(from, to) {
  const offset = from.getTimezoneOffset();
  const repeat = to.getTimezoneOffset() - offset;
  if (repeat <= 0) return [];
  let first = from.getTime();
  let last = to.getTime();
  while (last - first > 1) {
    const middle = first + Math.floor((last - first) / 2);
    if (new Date(middle).getTimezoneOffset() === offset) first = middle;
    else last = middle;
  }
  return [{ startAt: new Date(last - 1), endAt: new Date(last + repeat * MINUTE) }];
}

function getFreeDays(schedules, options, now, reserved) {
  const { weekStart, hours, busy = [], daysOff, breakMinutes } = options;
  const yesterday = normalizeScheduleDate(weekStart ?? now);
  yesterday.setDate(yesterday.getDate() - 1);
  const pause = breakMinutes * MINUTE;
  const unavailable = [
    ...getScheduleClasses(schedules, yesterday, 8),
    ...reserved.map(block => ({
      startAt: new Date(block.start - pause), endAt: new Date(block.end + pause),
    })),
  ];

  const days = [];
  for (let offset = 1; offset <= 7; offset += 1) {
    const date = new Date(yesterday);
    date.setDate(date.getDate() + offset);
    if (daysOff.includes(date.getDay())) continue;
    const { start, end } = hours?.[date.getDay()] ?? options;
    const from = availabilityTime(date, start);
    const to = availabilityTime(date, end);
    if (!from || !to || from >= to || to <= now) continue;

    const personal = busy.filter(item => item.day === date.getDay()).map(item => ({
      startAt: availabilityTime(date, item.start), endAt: availabilityTime(date, item.end),
    }));
    const intervals = [...unavailable, ...personal, ...repeatedHour(from, to)]
      .filter(item => item.endAt > item.startAt).sort((a, b) => a.startAt - b.startAt);
    const gaps = [];
    let cursor = Math.max(from.getTime(), Math.ceil(now / (5 * MINUTE)) * 5 * MINUTE);
    for (const { startAt, endAt } of intervals) {
      if (startAt >= to) break;
      if (endAt <= cursor) continue;
      if (startAt > cursor) gaps.push({ start: cursor, end: startAt.getTime() });
      cursor = endAt.getTime();
    }
    if (cursor < to) gaps.push({ start: cursor, end: to.getTime() });
    const key = formatLocalDateKey(date);
    const used = reserved.reduce((total, block) =>
      formatLocalDateKey(block.start) === key ? total + (block.end - block.start) / MINUTE : total, 0);
    if (gaps.length) days.push({ gaps, key, used });
  }
  return days;
}

export function buildWeeklyPlan(schedules, tasks, options, now = new Date(), reserved = []) {
  const days = getFreeDays(schedules, options, now, reserved);
  const blocks = [...reserved];
  const allocated = new Map();
  for (const { key, start, end } of reserved) {
    allocated.set(key, (allocated.get(key) ?? 0) + (end - start) / MINUTE);
  }
  const unplanned = [];
  // Give earlier deadlines first choice and spread long tasks across the least busy days.
  for (const { key, deadline, minutes } of [...tasks].sort(compareTasks)) {
    let remaining = minutes - (allocated.get(key) ?? 0);
    while (remaining >= STEP) {
      let best;
      for (const day of days) {
        if (day.used + STEP > options.dailyLimit || (best && best.day.used <= day.used)) continue;
        const duration = Math.min(remaining, MAX_BLOCK, options.dailyLimit - day.used);
        const fit = length => day.gaps.find(item => item.start + length * MINUTE <= Math.min(item.end, deadline));
        const gap = fit(duration) ?? fit(STEP);
        if (!gap) continue;
        const available = Math.floor((Math.min(gap.end, deadline) - gap.start) / (STEP * MINUTE)) * STEP;
        best = { day, gap, duration: Math.min(available, duration) };
      }
      if (!best) break;
      const { day, gap, duration } = best;
      const start = gap.start;
      const end = start + duration * MINUTE;
      blocks.push({ key, start, end });
      const pause = options.breakMinutes * MINUTE;
      // A late block can also occupy the first minutes of the next day, and vice versa.
      for (const adjacent of days) {
        for (const interval of adjacent.gaps) {
          if (interval.start >= start) interval.start = Math.max(interval.start, end + pause);
          else interval.end = Math.min(interval.end, start - pause);
        }
      }
      day.used += duration;
      remaining -= duration;
    }
    if (remaining > 0) unplanned.push({ key, minutes: remaining });
  }
  blocks.sort((a, b) => a.start - b.start);
  return { blocks, unplanned };
}

function fitsBlock(days, block, dailyLimit) {
  const { start, end } = block;
  const key = formatLocalDateKey(start);
  const day = days.find(item => item.key === key);
  return day && day.used + (end - start) / MINUTE <= dailyLimit
    && day.gaps.some(gap => gap.start <= start && gap.end >= end);
}

function currentPlanningWindow(options, now) {
  if (!options.weekStart) return options;
  const lastDay = plannerDates(options.weekStart).reverse().find(day => !options.daysOff.includes(day.getDay()));
  if (!lastDay || availabilityTime(lastDay, options.hours?.[lastDay.getDay()]?.end ?? options.end) > now) return options;

  // After the last study day, missed work should already appear next week, even before the weekend ends.
  const first = normalizeScheduleDate(now);
  if (first.getTime() === lastDay.getTime()) first.setDate(first.getDate() + 1);
  return { ...options, weekStart: formatLocalDateKey(first) };
}

// A manual move reserves its new time across future automatic replans.
export function movePlanBlock(schedules, plan, block, start, entries, now = Date.now()) {
  if (!Number.isSafeInteger(start) || block.done || block.pinned || !entries.has(block.key) || !plan.blocks.includes(block)) return null;
  const moved = { ...block, start, end: start + block.end - block.start, pinned: true };
  if (start < now || moved.end > entries.get(block.key).deadline) return null;
  const other = plan.blocks.filter(item => item !== block && entries.has(item.key));
  const days = getFreeDays(schedules, plan.options, now, other);
  if (!fitsBlock(days, moved, plan.options.dailyLimit)) return null;
  return plan.blocks.map(item => item === block ? moved : item).sort((a, b) => a.start - b.start);
}

export function getReservedPlanBlocks(schedules, blocks, entries, options, now) {
  const fixed = [];
  const active = [];
  for (const block of blocks) {
    if (!entries.has(block.key)) continue;
    if (block.pinned || block.done) fixed.push(block);
    else if (block.start <= now && block.end > now && block.end <= entries.get(block.key).deadline) active.push(block);
  }
  // Preserve ongoing work only while the whole interval still fits the day and its reservations.
  if (active.length) {
    const days = getFreeDays(schedules, options, normalizeScheduleDate(now), fixed);
    const ongoing = active.find(block => fitsBlock(days, block, options.dailyLimit));
    if (ongoing) fixed.push(ongoing);
  }
  return fixed;
}

export function replanWeek(schedules, plan, now = Date.now()) {
  if (!plan?.options?.auto || !plan.durations) return plan;
  const entries = new Map(getPlannerTasks(schedules).map(entry => [entry.key, entry]));
  const durations = { ...plan.durations };
  const tasks = [];
  for (const entry of entries.values()) {
    if (plan.scheduleIds && !plan.scheduleIds.includes(entry.schedule.id)) continue;
    const minutes = durations[entry.key] ?? estimatedWorkMinutes(entry.task);
    durations[entry.key] = minutes;
    tasks.push({ ...entry, minutes });
  }
  if (!tasks.length) return plan;

  const options = currentPlanningWindow(plan.options, now);
  const inactive = plan.blocks.filter(block => !entries.has(block.key));
  const fixed = getReservedPlanBlocks(schedules, plan.blocks, entries, options, now);
  // A changed deadline or newly urgent task may need time occupied by a valid lower-priority block.
  const { blocks } = buildWeeklyPlan(schedules, tasks, options, now, fixed);
  const next = [...blocks, ...inactive].sort((a, b) => a.start - b.start);
  const unchanged = next.length === plan.blocks.length && next.every((block, index) => {
    const saved = plan.blocks[index];
    return block.key === saved.key && block.start === saved.start && block.end === saved.end
      && !!block.pinned === !!saved.pinned && !!block.done === !!saved.done;
  });
  if (unchanged && Object.keys(durations).length === Object.keys(plan.durations).length) return plan;
  return { ...plan, options, blocks: next, durations };
}

export function getPlanProgress(schedules, plan) {
  const tasks = new Map();
  for (const schedule of schedules) {
    if (schedule?.isDeleted || !Array.isArray(schedule?.tasks)) continue;
    for (const task of schedule.tasks) {
      if (task?.id && !task.isDeleted) tasks.set(JSON.stringify([schedule.id, task.id]), task.completed);
    }
  }
  let planned = 0;
  let done = 0;
  for (const block of plan.blocks) {
    if (!tasks.has(block.key)) continue;
    const minutes = (block.end - block.start) / MINUTE;
    planned += minutes;
    if (block.done || tasks.get(block.key)) done += minutes;
  }
  return { planned, done };
}

export function getStudyBlocks(schedule, plan) {
  if (!schedule?.id || schedule.isDeleted || !Array.isArray(schedule.tasks) || !Array.isArray(plan?.blocks)) return [];
  const tasks = new Map();
  for (const task of schedule.tasks) {
    if (task?.id && !task.isDeleted && !task.completed) tasks.set(JSON.stringify([schedule.id, task.id]), task);
  }
  return plan.blocks.filter(block => !block?.done && tasks.has(block?.key)
    && Number.isSafeInteger(block.start) && Number.isSafeInteger(block.end) && block.end > block.start
    && block.end < 8.64e15 && block.start > -8.64e15)
    .map(block => ({ ...block, task: tasks.get(block.key) }));
}
