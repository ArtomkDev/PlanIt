import { getLastMondayISODate } from "./scheduleTime";

const MINUTE = 60000;
const HISTORY_LIMIT = 1000;
const ARCHIVE_LIMIT = 128;

export function startFocus({ work, rest, id, scheduleId, task }, now) {
  if (!id || !Number.isInteger(work) || work < 1 || work > 180
    || !Number.isInteger(rest) || rest < 1 || rest > 60) return null;
  return {
    id, scheduleId: scheduleId || null, taskId: task?.id || null, subjectId: task?.subjectId || null,
    start: now, workEnd: now + work * MINUTE, end: now + (work + rest) * MINUTE,
    pausedMs: 0, pausedAt: null,
  };
}

export function focusPhase(run, now) {
  if (!run) return null;
  const at = Math.max(run.start + run.pausedMs, run.pausedAt ?? now);
  if (at >= run.end) return null;
  const resting = at >= run.workEnd;
  return { resting, remaining: (resting ? run.end : run.workEnd) - at };
}

// The part of the current work or break still ahead, from 1 to 0.
export function focusShare(focus, phase) {
  const { run, rest } = focus;
  // A pause during the break moves only the end, so the run alone cannot tell how long the break was meant to be.
  const length = phase.resting ? rest * MINUTE || run.end - run.workEnd : run.workEnd - run.start - run.pausedMs;
  return Math.min(1, phase.remaining / length);
}

export function changeFocus(focus, action, now) {
  const run = focus?.run;
  if (!run) return focus;
  const phase = focusPhase(run, now);
  if (phase && action === "pause" && !run.pausedAt) {
    const pausedAt = Math.max(now, run.start + run.pausedMs);
    const paused = { ...focus, run: { ...run, pausedAt } };
    return phase.resting && !run.logged ? changeFocus(paused, "tick", now) : paused;
  }
  if (phase && action === "resume" && run.pausedAt) {
    const elapsed = Math.max(0, now - run.pausedAt);
    return { ...focus, run: {
      ...run, pausedAt: null, pausedMs: run.pausedMs + (phase.resting ? 0 : elapsed),
      workEnd: run.workEnd + (phase.resting ? 0 : elapsed), end: run.end + elapsed,
    } };
  }
  const stopped = action === "stop" || !phase;
  if (!stopped && (!phase.resting || run.logged)) return focus;
  const end = Math.min(run.pausedAt ?? now, run.workEnd);
  const duration = Math.max(0, end - run.start - run.pausedMs);
  const history = focusHistory(focus);
  const record = {
    id: run.id, scheduleId: run.scheduleId ?? null, taskId: run.taskId ?? null, subjectId: run.subjectId ?? null,
    start: run.start, end, duration,
  };
  const next = { ...focus, run: stopped ? null : { ...run, logged: true }, history };
  if (run.logged || !duration || history.some(item => item.id === run.id)) return next;
  history.unshift(record);
  if (history.length > HISTORY_LIMIT) next.archive = archiveInterval(focusArchive(focus), history.pop());
  return next;
}

export function focusHistory(focus) {
  if (!Array.isArray(focus?.history)) return [];
  return focus.history.filter(item => typeof item?.id === "string"
    && Number.isSafeInteger(item.start) && Number.isSafeInteger(item.end) && item.end > item.start
    && Number.isSafeInteger(item.duration) && item.duration > 0 && item.duration <= item.end - item.start)
    .slice(0, HISTORY_LIMIT);
}

export function focusArchive(focus) {
  if (!Array.isArray(focus?.archive)) return [];
  return focus.archive.slice(0, ARCHIVE_LIMIT).filter(item =>
    Number.isSafeInteger(item?.duration) && item.duration > 0
    && (item.week === null || (typeof item.week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.week))));
}

function archiveInterval(archive, interval) {
  const { scheduleId = null, subjectId = null, duration } = interval;
  const week = getLastMondayISODate(interval.end);
  const group = archive.find(item => item.scheduleId === scheduleId && item.subjectId === subjectId && item.week === week);
  if (group) return archive.map(item => item === group ? { ...group, duration: group.duration + duration } : item);
  archive.push({ scheduleId, subjectId, week, duration });
  if (archive.length <= ARCHIVE_LIMIT) return archive;

  // Coarsen old weeks first, then subjects. Never move time between schedules.
  archive.sort((left, right) => (left.week || "").localeCompare(right.week || ""));
  for (const bySubject of [true, false]) {
    const first = new Map();
    for (const [index, item] of archive.entries()) {
      const key = bySubject ? JSON.stringify([item.scheduleId, item.subjectId]) : item.scheduleId;
      if (!first.has(key)) {
        first.set(key, index);
        continue;
      }
      const previous = first.get(key);
      archive[previous] = {
        scheduleId: item.scheduleId, subjectId: bySubject ? item.subjectId : null,
        week: null, duration: archive[previous].duration + item.duration,
      };
      archive.splice(index, 1);
      return archive;
    }
  }
  return archive.slice(-ARCHIVE_LIMIT);
}

// Synced data can come from an older app. Never pass an inverted interval to ActivityKit.
export function currentFocusRun(focus) {
  const run = focus?.run;
  return typeof run?.id === "string" && run.id && [run.start, run.workEnd, run.end, run.pausedMs].every(Number.isSafeInteger)
    && run.start > 0 && run.end > run.workEnd && run.end <= 8640000000000000
    && run.pausedMs >= 0 && run.workEnd - run.start - run.pausedMs >= MINUTE
    && run.workEnd - run.start - run.pausedMs <= 180 * MINUTE
    && (run.pausedAt == null || (Number.isSafeInteger(run.pausedAt)
      && run.pausedAt >= run.start + run.pausedMs && run.pausedAt < run.end)) ? run : null;
}
