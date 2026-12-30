import {
  buildLessonTimes, buildScheduleSlots, formatLocalDateKey, getLessonSubjectId, getScheduleWeekNumbers,
  normalizeScheduleDate, parseScheduleCycleStart,
} from './scheduleTime';
import { getTaskDeadline } from './taskViewFilter';
import { createLessonRefResolver, normalizeLessonRef } from './taskLessonLinking';

const nameKey = name => name?.trim().replace(/\s+/g, ' ').toLowerCase();
const position = ({ weekKey, dayIndex, lessonIndex }) => [weekKey, dayIndex, lessonIndex].join('/');
const sameTime = (a, b) => a.dayIndex === b.dayIndex && a.start === b.start && a.end === b.end;
const subjectWeek = row => row.week + '/' + row.name;
const classTime = row => JSON.stringify([row.name, row.week, row.dayIndex, row.start, row.end]);

function collect(schedule) {
  const subjects = new Map(schedule.subjects.map(item => [item.id, item]));
  const weeks = getScheduleWeekNumbers(schedule.repeat);
  const startTime = schedule.start_time || '08:30';
  const duration = schedule.duration || 45;
  const breaks = schedule.breaks || [];
  const slots = buildScheduleSlots(startTime, duration, breaks, schedule.slotDurations);
  const rows = [];
  schedule.schedule.forEach((day, dayIndex) => {
    for (const week of weeks) {
      const weekKey = 'week' + week;
      const lessons = day?.[weekKey] || [];
      const times = buildLessonTimes(startTime, duration, breaks, lessons, schedule.slotDurations, slots);
      lessons.forEach((lesson, lessonIndex) => {
        if (!lesson) return;
        const subject = subjects.get(getLessonSubjectId(lesson));
        const { start, end } = times[lessonIndex];
        rows.push({ dayIndex, weekKey, week, lessonIndex, lesson, subject, name: nameKey(subject?.name), start, end });
      });
    }
  });
  return rows;
}

// A recognized schedule has new identifiers. Only unique matches may inherit local data.
export function reviewScheduleUpdate(current, incoming) {
  const changes = [];
  const blocked = reason => ({ changes, reason });
  if (!current || current.liveCode || incoming.liveCode || !Array.isArray(current.schedule)
    || !Array.isArray(incoming.schedule) || !current.subjects || !incoming.subjects
    || current.dateLessons?.length || incoming.dateLessons?.length
    || Number(current.repeat || 1) !== Number(incoming.repeat || 1)) return blocked('incompatible');
  if (Number(current.repeat) > 1) {
    const cycle = current.repeat * 7;
    const start = parseScheduleCycleStart(current.starting_week);
    const incomingStart = parseScheduleCycleStart(incoming.starting_week);
    if (!start || !incomingStart
      || Math.round((normalizeScheduleDate(start) - normalizeScheduleDate(incomingStart)) / 86400000) % cycle) {
      return blocked('incompatible');
    }
  }
  const before = collect(current);
  const after = collect(incoming);
  if (!after.length || [...before, ...after].some(row => !row.name || !row.start || !row.end)) return blocked('incompatible');
  const subjects = [...current.subjects];
  const byName = new Map(subjects.map(subject => [nameKey(subject.name), subject]));
  if (byName.size !== subjects.length || new Set(incoming.subjects.map(item => nameKey(item.name))).size !== incoming.subjects.length) {
    return blocked('ambiguous');
  }
  const times = new Map(after.map(row => [classTime(row), row]));
  if (times.size !== after.length) return blocked('ambiguous');
  const remaining = new Set(before);
  const mapping = new Map();
  const matched = new Map();
  for (const original of before) {
    const exact = times.get(classTime(original));
    if (!exact) continue;
    if (matched.has(exact)) return blocked('ambiguous');
    matched.set(exact, original);
    remaining.delete(original);
  }
  // Only a single unmatched pair in the same week can carry over notes and task links.
  const moves = new Map();
  for (const row of after) {
    if (matched.has(row)) continue;
    const key = subjectWeek(row);
    if (!moves.has(key)) moves.set(key, { candidates: [], alternatives: [] });
    moves.get(key).alternatives.push(row);
  }
  for (const row of remaining) moves.get(subjectWeek(row))?.candidates.push(row);
  for (const { candidates, alternatives } of moves.values()) {
    if (!candidates.length) continue;
    if (candidates.length !== 1 || alternatives.length !== 1) {
      changes.push({ kind: 'ambiguous', after: alternatives[0] });
      return blocked('ambiguous');
    }
    matched.set(alternatives[0], candidates[0]);
    remaining.delete(candidates[0]);
  }
  const schedule = incoming.schedule.map(day => Object.fromEntries(getScheduleWeekNumbers(incoming.repeat)
    .map(week => ['week' + week, (day?.['week' + week] || []).map(() => null)])));
  const series = new Map();
  for (const row of after) {
    const original = matched.get(row);
    let subject = byName.get(row.name);
    if (!subject) {
      if (subjects.some(item => item.id === row.subject.id)) return blocked('ambiguous');
      subject = { id: row.subject.id, name: row.subject.name };
      subjects.push(subject);
      byName.set(row.name, subject);
    }
    const data = original && typeof original.lesson === 'object' ? original.lesson : {};
    const keepSlot = original && sameTime(original, row) && data.timeMode === 'slot' && data.slotNumber;
    const lesson = { ...data, subjectId: subject.id };
    if (!keepSlot) {
      delete lesson.slotNumber;
      lesson.timeMode = 'custom';
      lesson.startTime = row.start;
      lesson.endTime = row.end;
    }
    for (const key of ['room', 'building', 'type']) {
      if (row.lesson[key]) lesson[key] = row.lesson[key];
    }
    if (original) {
      mapping.set(position(original), row);
      const location = ['room', 'building', 'type'].some(key => lesson[key] !== data[key]);
      if (!sameTime(original, row) || location) changes.push({ kind: 'moved', before: original, after: row });
    } else {
      changes.push({ kind: 'added', after: row });
    }
    schedule[row.dayIndex][row.weekKey][row.lessonIndex] = lesson;
    if (lesson.recurrence?.id) {
      const key = JSON.stringify([row.dayIndex, lesson.recurrence.id]);
      if (!series.has(key)) series.set(key, new Map());
      const members = series.get(key);
      if (members.has(row.week)) return blocked('ambiguous');
      members.set(row.week, lesson);
    }
  }
  // Series edits apply to the weeks on one weekday. A partial move can split a series.
  for (const members of series.values()) {
    const weeks = [...members.keys()];
    if (weeks.length === Number(current.repeat || 1)) continue;
    for (const lesson of members.values()) {
      lesson.recurrence = { ...lesson.recurrence, mode: 'selected', weeks };
    }
  }
  for (const row of remaining) changes.push({ kind: 'removed', before: row });
  if ([...remaining].some(row => row.lesson.attachments?.length || row.lesson.link || row.lesson.links?.length || row.lesson.notes
    || row.lesson.note || row.lesson.files?.length)) return blocked('linked');
  if (!changes.length) return blocked('unchanged');
  const resolve = createLessonRefResolver(current);
  const next = { ...current, subjects, schedule };
  const verify = createLessonRefResolver(next);
  const updatedAt = Date.now();
  let invalid = false;
  next.tasks = (current.tasks || []).map(task => {
    const ref = task.lessonRef;
    if (ref?.lessonIndex == null && !ref?.seriesId) return task;
    const occurrence = resolve(ref);
    const row = occurrence && mapping.get(position(occurrence));
    if (!row) {
      invalid = true;
      return task;
    }
    const date = normalizeScheduleDate(ref.date);
    date.setDate(date.getDate() + row.dayIndex - occurrence.dayIndex);
    const lessonRef = normalizeLessonRef({ ...ref, date: formatLocalDateKey(date), weekKey: row.weekKey,
      dayIndex: row.dayIndex, lessonIndex: row.lessonIndex, start: row.start, end: row.end }, current.id);
    const resolved = verify(lessonRef);
    if (!resolved || position(resolved) !== position(row)) invalid = true;
    if (Object.keys(lessonRef).every(key => lessonRef[key] === ref[key])) return task;
    const updated = { ...task, lessonRef, updatedAt };
    if (task.completed && !Number.isFinite(task.completedDeadline)) {
      const deadline = getTaskDeadline(task);
      if (Number.isFinite(deadline)) updated.completedDeadline = deadline;
    }
    return updated;
  });
  if (invalid) return blocked('linked');
  return { changes, next };
}
