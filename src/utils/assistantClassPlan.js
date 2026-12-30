import { MAX_CLASS_SHIFT_MINUTES, MAX_SUBJECT_LENGTH } from '../../shared/taskAssistantContract.cjs';
import { applyLessonEdit } from './lessonRecurrence';
import { hasOneTimeDay, planOneTimeClass, setOneTimeDay } from './oneTimeClasses';
import { moveScheduleLesson, planLessonMove } from './scheduleLessonMove';
import { getNextSubjectColor } from './scheduleColors';
import {
  addMinutes, buildLessonOccurrences, calculateScheduleWeek, formatLocalDateKey, getDurationMinutes,
  getLessonTimeRange, getScheduleDayIndex, getScheduleDayLessons, getScheduleWeekNumbers, materializeScheduleLessons,
  normalizeScheduleDate, parseTimeToMinutes, timesOverlap,
} from './scheduleTime';

export function occurrences(schedule, date, subjectId) {
  return buildLessonOccurrences(schedule, { from: date, horizonDays: 1, includePast: true, subjectId });
}

export function classKey(item) {
  return JSON.stringify([item.subjectId, item.seriesId, item.timeInfo.start, item.timeInfo.end, item.lessonIndex]);
}

export const sameName = (left, right) => left?.trim().toLowerCase() === right?.trim().toLowerCase();

// Sorting by time would renumber lessons linked to other members’ private tasks.
function appendLiveClass(schedule, dayIndex, lesson, recurrence) {
  const grid = [...schedule.schedule];
  while (grid.length <= dayIndex) grid.push({});
  const day = { ...grid[dayIndex] };
  for (const week of recurrence.weeks) {
    const key = 'week' + week;
    const lessons = day[key] || [];
    if (lessons.length >= 40) return null;
    day[key] = [...lessons, { ...lesson, recurrence }];
  }
  grid[dayIndex] = day;
  return { ...schedule, schedule: grid };
}

export function reviewClass(schedule, draft) {
  const adding = draft.operation === 'addClass';
  const subjects = schedule.subjects || [];
  const subject = subjects.find(item => item.id === draft.subjectId);
  const name = draft.newName?.trim();
  const create = adding && draft.createSubject;
  const validDate = !!draft.date && formatLocalDateKey(normalizeScheduleDate(draft.date)) === draft.date;
  const week = validDate && calculateScheduleWeek(schedule, draft.date);
  const moving = draft.operation === 'moveClass';
  const changingRoom = draft.operation === 'changeRoom';
  const shifting = draft.operation === 'shiftClass';
  const originalDate = moving ? draft.fromDate : draft.date;
  const validSource = originalDate && formatLocalDateKey(normalizeScheduleDate(originalDate)) === originalDate;
  const options = !adding && validSource && subject ? occurrences(schedule, originalDate, subject.id) : [];
  const target = options.find(item => classKey(item) === draft.targetKey);
  const duration = target ? getDurationMinutes(target.timeInfo.start, target.timeInfo.end) : Number(schedule.duration) || 45;
  const shift = shifting && /^[+-]?\d{1,3}$/.test(draft.shiftMinutes) ? Number(draft.shiftMinutes) : 0;
  const start = shifting || changingRoom ? addMinutes(target?.timeInfo.start, shift)
    : draft.start ?? (moving ? target?.timeInfo.start : null);
  const end = shifting || changingRoom ? addMinutes(target?.timeInfo.end, shift)
    : draft.end ?? (start ? addMinutes(start, duration) : null);
  const scope = draft.scope === 'regular' ? 'regular' : 'once';
  const row = { ...draft, subject, options, target, start, end, week, scope };
  const blocked = hint => ({ ...row, hint, blocked: true });
  if (create ? !name : !subject) return blocked('class_subject');
  if (create && subjects.some(item => item.name?.trim().toLowerCase() === name.toLowerCase())) return blocked('existing_subject');
  if (!validDate || !validSource) return blocked('check_date');
  if (!adding && !target) return blocked(draft.targetKey ? 'class_changed' : options.length ? 'choose_time' : 'no_class');
  if (scope === 'regular' && (hasOneTimeDay(schedule, originalDate) || (moving && hasOneTimeDay(schedule, draft.date)))) {
    return blocked('regular_override');
  }
  if (changingRoom) {
    const room = draft.room?.trim();
    if (!room || room.length > 80) return blocked('class_room');
    if (room === (target.lessonData.room ?? subject.room)) return blocked('same_room');
    // A room edit leaves time slots, series IDs and linked tasks in place.
    const lessons = [...getScheduleDayLessons(schedule, draft.date)];
    lessons[target.lessonIndex] = { ...target.lessonData, subjectId: subject.id, room };
    if (scope === 'once') {
      const next = setOneTimeDay(schedule, draft.date, lessons);
      return next === schedule ? blocked('one_time_limit') : { ...row, next };
    }
    const grid = [...schedule.schedule];
    grid[target.dayIndex] = { ...grid[target.dayIndex], [target.weekKey]: lessons };
    return { ...row, next: { ...schedule, schedule: grid } };
  }
  if (shifting) {
    if (!shift || Math.abs(shift) > MAX_CLASS_SHIFT_MINUTES) return blocked('invalid_shift');
    const shiftedStart = parseTimeToMinutes(target.timeInfo.start) + shift;
    if (shiftedStart < 0 || shiftedStart + duration >= 24 * 60) return blocked('class_time');
  }
  if (parseTimeToMinutes(start) === null || parseTimeToMinutes(end) === null || end <= start) return blocked('class_time');
  if (scope === 'once') {
    const range = getLessonTimeRange(draft.date, { start, end });
    if (range.end <= range.start) return blocked('class_time_skipped');
    if (moving && formatLocalDateKey(target.date) === draft.date) return blocked('same_date');
    if (!moving && target && start === target.timeInfo.start && end === target.timeInfo.end) return blocked('same_time');
    if ((adding || moving) && getScheduleDayLessons(schedule, draft.date).length >= 40) return blocked('class_limit');
    const lesson = adding && {
      subjectId: create ? draft.id : subject.id, ...(draft.room?.trim() && { room: draft.room.trim() }),
    };
    const next = planOneTimeClass(schedule, {
      operation: draft.operation, date: draft.date, fromDate: originalDate, lessonIndex: target?.lessonIndex, lesson, start, end,
    });
    if (!next) return blocked('class_conflict');
    if (next === schedule) return blocked('one_time_limit');
    if (create) next.subjects = [...subjects, { id: draft.id, name, color: getNextSubjectColor(subjects), typeColor: 'color' }];
    return { ...row, next };
  }
  if (schedule.liveCode && target && !moving) {
    // Keep the source index and recurrence ID used by other members' private tasks.
    if (start === target.timeInfo.start && end === target.timeInfo.end) return blocked('same_time');
    if (occurrences(schedule, draft.date).some(item => item.lessonIndex !== target.lessonIndex
      && timesOverlap({ start, end }, item.timeInfo))) return blocked('class_conflict');
    const lessons = materializeScheduleLessons(schedule, getScheduleDayLessons(schedule, draft.date));
    const lesson = { ...lessons[target.lessonIndex], timeMode: 'custom', startTime: start, endTime: end };
    delete lesson.slotNumber;
    lessons[target.lessonIndex] = lesson;
    const grid = [...schedule.schedule];
    grid[target.dayIndex] = { ...grid[target.dayIndex], [target.weekKey]: lessons };
    return { ...row, next: { ...schedule, schedule: grid } };
  }
  if (moving || shifting) {
    if (moving && week === target.weekNumber && getScheduleDayIndex(draft.date) === target.dayIndex) return blocked('same_day');
    if (moving && getScheduleDayLessons(schedule, draft.date).length >= 40) return blocked('class_limit');
    // Only date overrides support a gap where the class used to be. Removing a
    // middle item from the week would renumber other members' linked classes.
    if (schedule.liveCode && target.lessonIndex !== getScheduleDayLessons(schedule, originalDate).length - 1) {
      return blocked('live_move_once');
    }
    const source = { date: target.date, lesson: { index: target.lessonIndex, subjectId: target.subjectId, data: target.lessonData } };
    const slot = target.lessonData.timeMode === 'slot' && start === target.timeInfo.start && end === target.timeInfo.end;
    const destination = normalizeScheduleDate(draft.date);
    const time = slot ? { slotNumber: target.lessonData.slotNumber } : { startTime: start, endTime: end };
    if (schedule.liveCode) {
      const plan = planLessonMove(schedule, source, destination, time);
      if (plan.status !== 'available') return blocked('class_conflict');
      const [{ card, placement }] = plan.entries;
      if (card.index !== target.lessonIndex || placement.weekNumber !== week
        || placement.dayIndex !== getScheduleDayIndex(destination)) return blocked('class_changed');
      // Removing a week also updates the remaining members of the series on that weekday.
      const next = appendLiveClass(plan.withoutSource, placement.dayIndex, placement.lesson, { ...placement.selection, id: draft.id });
      return next ? { ...row, next } : blocked('class_limit');
    }
    const next = moveScheduleLesson(schedule, source, destination, time, draft.id);
    return next === schedule ? blocked('class_conflict') : { ...row, next };
  }
  if (target && start === target.timeInfo.start && end === target.timeInfo.end) return blocked('same_time');
  if (adding && getScheduleDayLessons(schedule, draft.date).length >= 40) return blocked('class_limit');

  const lesson = {
    ...target?.lessonData, subjectId: create ? draft.id : subject.id,
    timeMode: 'custom', startTime: start, endTime: end,
  };
  delete lesson.slotNumber;
  if (adding && draft.room?.trim()) lesson.room = draft.room.trim();
  // A regular new class repeats every week; a regular change keeps to its own week of the cycle.
  const selection = adding
    ? { id: draft.id, mode: 'all', weeks: getScheduleWeekNumbers(schedule.repeat) }
    : { id: draft.id, mode: 'selected', weeks: [week] };
  const placement = {
    dayIndex: getScheduleDayIndex(draft.date), weekNumber: week, lessonIndex: target?.lessonIndex,
    lesson, editScope: target ? 'week' : undefined, editId: draft.id, selection,
  };
  const preview = applyLessonEdit(schedule, { ...placement, preview: true });
  if (preview.conflicts.length || preview.timeFull) return blocked('class_conflict');
  const next = schedule.liveCode && adding
    ? appendLiveClass(schedule, placement.dayIndex, lesson, selection)
    : applyLessonEdit(schedule, placement);
  if (!next) return blocked('class_limit');
  if (next === schedule) return blocked('class_changed');
  if (create) next.subjects = [...subjects, { id: draft.id, name, color: getNextSubjectColor(subjects), typeColor: 'color' }];
  return { ...row, next };
}

export function reviewRename(schedule, draft) {
  const subjects = schedule.subjects || [];
  const subject = subjects.find(item => item.id === draft.subjectId);
  const name = draft.newName?.trim() || '';
  const row = { ...draft, subject, newName: draft.newName ?? '' };
  if (!subject) return { ...row, hint: 'class_subject', blocked: true };
  if (!name || name.length > MAX_SUBJECT_LENGTH) return { ...row, hint: 'class_name', blocked: true };
  if (name === subject.name) return { ...row, hint: 'same_name', blocked: true };
  if (subjects.some(item => item.id !== subject.id && sameName(item.name, name))) {
    return { ...row, hint: 'existing_subject', blocked: true };
  }
  return { ...row, next: { ...schedule, subjects: subjects.map(item => item.id === subject.id ? { ...item, name } : item) } };
}
