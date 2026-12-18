import { getLocalDayKey, getTaskDeadline, parseTaskDayDate } from "./taskViewFilter";

const shift = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

export function studyReport(entries, sessions, now = Date.now(), weekOffset = 0) {
  const today = parseTaskDayDate(now);
  const monday = shift(today, weekOffset * 7 - (today.getDay() + 6) % 7);
  const previous = shift(monday, -7);
  const next = shift(monday, 7);
  const weekKey = getLocalDayKey(monday);
  const month = new Date(today.getFullYear(), today.getMonth(), 1);
  const monthLength = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  const days = Array.from({ length: 7 }, (_, index) => ({
    date: shift(monday, index), due: 0, minutes: 0, completed: 0, remaining: 0,
  }));
  const daysByKey = new Map(days.map(day => [getLocalDayKey(day.date), day]));
  const calendar = Array.from({ length: monthLength }, (_, index) => ({ date: shift(month, index), count: 0 }));
  const subjects = new Map();
  const subjectStats = (scheduleId, subjectId) => {
    const key = JSON.stringify([scheduleId, subjectId || null]);
    if (!subjects.has(key)) subjects.set(key, {
      key, scheduleId, subjectId, open: 0, estimate: 0, manual: 0, duration: 0,
    });
    return subjects.get(key);
  };
  let completedToday = 0, completedMonth = 0, completedWeek = 0, completedPrevious = 0;
  let onTime = 0, late = 0, overdue = 0, manual = 0, duration = 0, weekDuration = 0;
  for (const { scheduleId, task } of entries) {
    if (task.isDeleted) continue;
    const subject = subjectStats(scheduleId, task.subjectId);
    const minutes = Number(task.estimatedMinutes) || 0;
    const actual = Number(task.actualMinutes) || 0;
    const dueDay = daysByKey.get(task.lessonRef?.date);
    const deadline = task.completed && Number.isFinite(task.completedDeadline)
      ? task.completedDeadline : getTaskDeadline(task);
    subject.manual += actual;
    manual += actual;
    if (dueDay) {
      dueDay.due++;
      dueDay.minutes += minutes;
      if (!task.completed) dueDay.remaining += minutes;
    }
    if (!task.completed) {
      subject.open++;
      subject.estimate += minutes;
      if (deadline <= now) overdue++;
      continue;
    }
    // Old tasks have no completion timestamp. Editing one must never rewrite past results.
    const at = task.completedAt;
    if (!Number.isFinite(at) || at <= 0 || at > now) continue;
    if (Number.isFinite(deadline)) {
      if (at < deadline) onTime++;
      else late++;
    }
    if (at >= today) completedToday++;
    if (at >= month) {
      completedMonth++;
      calendar[new Date(at).getDate() - 1].count++;
    }
    if (at >= monday && at < next) {
      completedWeek++;
      daysByKey.get(getLocalDayKey(new Date(at))).completed++;
    } else if (at >= previous && at < monday) completedPrevious++;
  }
  for (const session of sessions) {
    subjectStats(session.scheduleId, session.subjectId).duration += session.duration;
    duration += session.duration;
    if (session.week === weekKey || (session.end >= monday && session.end < next)) weekDuration += session.duration;
  }
  const busiest = [...days].sort((a, b) => b.minutes - a.minutes || b.due - a.due)[0];
  const upcoming = days.filter(day => day.date >= today);
  const heaviest = upcoming.sort((a, b) => b.remaining - a.remaining || b.due - a.due)[0];
  const lightest = upcoming.filter(day => day.date < heaviest.date)
    .sort((a, b) => a.remaining - b.remaining || a.due - b.due)[0];
  const suggest = lightest && heaviest.remaining >= lightest.remaining + 30
    ? { target: lightest.date, source: heaviest.date, minutes: Math.floor((heaviest.remaining - lightest.remaining) / 2) }
    : null;
  return {
    days, calendar, completedToday, completedWeek, completedMonth, completedPrevious, overdue, late,
    onTimeRate: onTime + late ? Math.round(onTime * 100 / (onTime + late)) : null,
    totalMinutes: manual + Math.round(duration / 60000), focusMinutes: Math.round(duration / 60000),
    undatedTime: sessions.some(session => session.week === null),
    weekMinutes: Math.round(weekDuration / 60000), busiest: busiest.due ? busiest : null, suggest,
    subjects: [...subjects.values()].sort((a, b) => b.estimate - a.estimate || b.open - a.open),
  };
}
