import { formatLocalDateKey, normalizeScheduleDate } from './scheduleTime';

export function examPreparation({ date, topics, minutes, buffer }, now = Date.now()) {
  const start = normalizeScheduleDate(now);
  const end = normalizeScheduleDate(date);
  const days = Math.round((end - start) / 86400000);
  if (days < 14 || days > 42 || !Number.isInteger(minutes) || minutes < 15 || minutes > 480
    || !topics.length || topics.length > 30 || topics.some(item => !item.trim() || item.length > 200)) return [];
  const day = offset => formatLocalDateKey(new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset));
  const test = days - (buffer ? 2 : 1);
  const studyDays = test - 2;
  const stages = [];
  topics.forEach((topic, index) => {
    const from = Math.floor(index * studyDays / topics.length);
    const due = Math.max(from, Math.floor((index + 1) * studyDays / topics.length) - 1);
    stages.push({ topic, kind: 'study', minutes, from: day(from), due: day(due) });
    stages.push({ topic, kind: 'revision', minutes: 15, from: day(due + 1), due: day(due + 2) });
  });
  stages.push({ kind: 'practice', minutes: 45, from: day(test), due: day(test) });
  return stages.sort((a, b) => a.due.localeCompare(b.due));
}
