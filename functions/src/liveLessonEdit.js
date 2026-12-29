import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { applyLiveCatalog, projectLiveCatalog, validLiveClassRefs } from './liveClassCatalog.js';
import { canEditLiveSchedule } from './livePermissions.cjs';

const id = z.string().min(1).max(96).regex(/^[^\p{Cc}\u202a-\u202e\u2066-\u2069]+$/u);
const label = z.string().max(80).regex(/^[^\p{Cc}\u202a-\u202e\u2066-\u2069]*$/u).trim();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const slot = z.int().positive();
const unique = list => new Set(list).size === list.length;
const details = {
  room: label.optional(), building: label.optional(), type: label.optional(),
  teacher: id.optional(), teachers: z.array(id).max(20).refine(unique).optional(),
  color: z.string().regex(/^(?:#[a-f\d]{3,8}|[a-z\d_-]{1,32})$/i).optional(), gradient: id.optional(),
};
const sharedFields = ['subjectId', ...Object.keys(details)];
const timeFields = ['timeMode', 'slotNumber', 'startTime', 'endTime'];
const publicFields = new Set([...sharedFields, ...timeFields, 'recurrence']);
const placement = z.discriminatedUnion('timeMode', [
  z.strictObject({ subjectId: id, ...details, timeMode: z.literal('slot'), slotNumber: slot }),
  z.strictObject({ subjectId: id, ...details, timeMode: z.literal('custom'), startTime: time, endTime: time }),
]);
export const lessonEdit = z.strictObject({
  lesson: placement.optional(),
  editScope: z.enum(['week', 'series']).optional(),
  selection: z.strictObject({ mode: z.enum(['selected', 'all']),
    weeks: z.array(z.int().min(1).max(12)).min(1).max(12).refine(unique) }).optional(),
  slotNumbers: z.array(slot).min(1).max(40).refine(unique).optional(),
  conflictActions: z.record(z.string().regex(/^[1-9]\d?$/), z.enum(['overlap', 'swap', 'replace'])).optional(),
  conflictAction: z.literal('overlap').optional(),
  unchangedFields: z.array(z.enum(Object.keys(details))).max(Object.keys(details).length).refine(unique).optional(),
  catalog: z.unknown().optional(),
  timing: z.unknown().optional(),
});

const invalid = () => { throw new Error('invalid_class'); };
const protect = () => { throw new Error('protected_class'); };
const hasPrivateData = lesson => Object.keys(lesson).some(key => !publicFields.has(key));
const differs = (a, b, fields) => fields.some(field => !isDeepStrictEqual(a[field], b[field]));
const getList = (schedule, { date, dayIndex, week }) => date
  ? schedule.dateLessons.find(item => item?.date === date).lessons : schedule.schedule[dayIndex]?.['week' + week] || [];

function protectRemoval(schedule, { date, dayIndex, week, index }, lesson) {
  if (hasPrivateData(lesson)) protect();
  for (const task of schedule.tasks || []) {
    const ref = task?.lessonRef;
    if (!ref || (date && ref.date !== date) || (ref.dayIndex != null && Number(ref.dayIndex) !== dayIndex)
      || (ref.weekKey && ref.weekKey !== 'week' + week)) continue;
    if (ref.seriesId && lesson.recurrence?.id === ref.seriesId) protect();
    if (ref.lessonIndex != null && Number(ref.lessonIndex) === index) protect();
  }
}

// The client sees only a projection. Keep each occurrence's private data on that occurrence,
// including when the editor changes a whole series or adds extra slots.
function mergeLesson(schedule, position, placed, can) {
  const { lesson: original, projected } = position;
  if (projected.subjectId !== placed.subjectId && can('updateClass')) protectRemoval(schedule, position, original);
  if (differs(original, placed, timeFields) && !can('changeTime')) return null;
  const result = { ...original };
  const fields = can('updateClass') ? [...sharedFields.filter(key => !isDeepStrictEqual(projected[key], placed[key])), ...timeFields] : timeFields;
  for (const key of fields) {
    if (placed[key] === undefined) delete result[key];
    else result[key] = placed[key];
  }
  if (placed.recurrence) result.recurrence = placed.recurrence;
  return result;
}

function checkPlacement(schedule, visible, operation, validators) {
  const { edit, action, week } = operation;
  const { lesson, selection, slotNumbers, conflictActions, conflictAction } = edit;
  const catalog = edit.catalog ? projectLiveCatalog(schedule, validators) : visible;
  if (!validLiveClassRefs(lesson, catalog, schedule)) invalid();
  if (selection?.weeks.some(number => number > visible.repeat)) invalid();
  if (lesson.timeMode === 'custom') {
    if (lesson.startTime >= lesson.endTime || slotNumbers || Object.keys(conflictActions || {}).length) invalid();
  } else {
    const timing = edit.timing || visible;
    const slots = validators.buildScheduleSlots(timing.start_time, timing.duration, timing.breaks, timing.slotDurations);
    const numbers = slotNumbers || [lesson.slotNumber];
    if (!numbers.includes(lesson.slotNumber) || numbers.some(number => number > slots.length) || conflictAction) invalid();
    for (const [number, resolution] of Object.entries(conflictActions || {})) {
      if (!numbers.includes(Number(number)) || (resolution === 'swap' && (numbers.length !== 1 || action !== 'updateClass'))) invalid();
    }
  }
  if (operation.date && (edit.editScope === 'series' || (selection && !isDeepStrictEqual(selection.weeks, [week])))) invalid();
}

// Date overrides keep stable array positions, including holes. Only the weekly template uses series.
function editDate(schedule, visible, operation, can, validators) {
  const { date, index, action, edit } = operation;
  const { materializeScheduleLessons, buildLessonRanges, rangesOverlap, isLessonTimeFull } = validators;
  const lessons = materializeScheduleLessons(schedule, getList(schedule, operation));
  const original = lessons[index];
  if (original) lessons[index] = null;
  if (action === 'deleteClass') protectRemoval(schedule, operation, original);
  else {
    const candidates = edit.slotNumbers?.map(slotNumber => ({ ...edit.lesson, slotNumber })) || [edit.lesson];
    for (const [i, candidate] of candidates.entries()) {
      const range = buildLessonRanges(schedule, [candidate])[0];
      const ranges = buildLessonRanges(schedule, lessons);
      const conflicts = ranges.flatMap((time, j) => lessons[j] && rangesOverlap(range, time) ? [j] : []);
      const resolution = edit.conflictActions?.[candidate.slotNumber] || edit.conflictAction;
      if (conflicts.length) {
        if (resolution === 'replace') {
          for (const j of conflicts) {
            protectRemoval(schedule, { ...operation, index: j }, lessons[j]);
            lessons[j] = null;
          }
        } else if (resolution === 'swap') {
          const [j] = conflicts;
          const [swap] = buildLessonRanges(schedule, [original]);
          if (conflicts.length !== 1 || rangesOverlap(range, swap)
            || ranges.some((time, k) => k !== j && lessons[k] && rangesOverlap(time, swap))) invalid();
          for (const key of timeFields) {
            if (original[key] === undefined) delete lessons[j][key];
            else lessons[j][key] = original[key];
          }
        } else if (resolution !== 'overlap' || isLessonTimeFull(range, ranges.filter((_, j) => lessons[j]))) invalid();
      }
      if (original && !i) {
        lessons[index] = mergeLesson(schedule, { ...operation, lesson: original, projected: getList(visible, operation)[index] }, candidate, can);
        if (!lessons[index]) return null;
      } else lessons.push(candidate);
    }
  }
  if (lessons.length > 40) throw new Error('limit_reached');
  return { ...schedule, dateLessons: schedule.dateLessons.map(item => item?.date === date ? { ...item, lessons } : item) };
}

// The recurrence engine can reorder, replace and restore classes from other weeks.
// A symbol survives its object spreads without participating in the legacy series signature.
const origin = Symbol('source occurrence');

function editWeekly(schedule, visible, operation, can, validators, placedSeriesIds) {
  const { dayIndex, week, index, action, edit } = operation;
  const { applyLessonEdit, deleteScheduleLesson, getLessonSeriesContext, getLessonSeriesId, materializeScheduleLessons } = validators;
  const grid = [...schedule.schedule];
  while (grid.length <= dayIndex) grid.push({});
  const day = { ...grid[dayIndex] };
  grid[dayIndex] = day;
  const pending = new Set();
  for (let w = 1; w <= visible.repeat; w++) {
    const key = 'week' + w;
    const list = day[key] || [];
    const projected = visible.schedule[dayIndex]?.[key] || [];
    if (!Array.isArray(list) || list.length !== projected.length) protect();
    const resolved = materializeScheduleLessons(schedule, list);
    day[key] = list.map((item, i) => {
      const ref = { index: i, week: w, dayIndex, lesson: resolved[i], projected: projected[i] };
      pending.add(ref);
      return { ...(typeof item === 'object' ? item : { subjectId: String(item) }), [origin]: ref };
    });
  }
  const source = { ...schedule, schedule: grid, start_time: schedule.start_time || visible.start_time,
    duration: schedule.duration || visible.duration };
  const context = index != null && getLessonSeriesContext(source, dayIndex, week, index);
  const series = edit.editScope === 'series';
  const members = new Map(context ? context.members.filter(item => series || item.week === week)
    .map(item => [item.week, item.lesson[origin]]) : []);
  if (index != null && members.get(week)?.index !== index) protect();
  if (series && context && edit.selection && !isDeepStrictEqual(edit.selection.weeks, context.selection.weeks)) protect();
  let next;
  if (action === 'deleteClass') {
    next = deleteScheduleLesson(source, dayIndex, 'week' + week, index, series ? 'series' : 'occurrence');
  } else {
    const options = {
      dayIndex, weekNumber: week, lessonIndex: index, lesson: edit.lesson,
      selection: context ? context.selection : edit.selection || { mode: 'selected', weeks: [week] },
      previousSelection: context?.selection, swapTiming: members.get(week)?.lesson,
      editScope: context ? edit.editScope || 'week' : undefined, unchangedFields: edit.unchangedFields,
      slotNumbers: edit.slotNumbers, conflictActions: edit.conflictActions, conflictAction: edit.conflictAction, placedSeriesIds,
    };
    if (edit.lesson.timeMode === 'custom') {
      const preview = applyLessonEdit(source, { ...options, preview: true });
      if (preview.timeFull || (preview.conflicts.length && !edit.conflictAction)) invalid();
    }
    next = applyLessonEdit(source, options);
    if (!placedSeriesIds.size) invalid();
  }
  if (!next || next === source) invalid();
  const primary = placedSeriesIds.values().next().value;
  const changed = next.schedule[dayIndex];
  for (let w = 1; w <= visible.repeat; w++) {
    const list = changed['week' + w] || [];
    if (list.length > 40) throw new Error('limit_reached');
    for (const [i, item] of list.entries()) {
      const { [origin]: previous, ...lesson } = item;
      const member = primary && getLessonSeriesId(lesson) === primary && members.get(w);
      if (member) {
        list[i] = mergeLesson(schedule, member, lesson, can);
        if (!list[i]) return null;
        pending.delete(member);
      } else {
        if (!previous || previous.week !== w) {
          if (!can('addClass')) return null;
          if (hasPrivateData(lesson)) protect();
        } else pending.delete(previous);
        list[i] = lesson;
      }
      if (list[i].recurrence && list[i].recurrence.overrides === undefined) delete list[i].recurrence.overrides;
    }
  }
  for (const removed of pending) {
    if (!can('deleteClass')) return null;
    protectRemoval(schedule, removed, removed.lesson);
  }
  if (!next.schedule.some(item => Object.values(item || {}).some(list => Array.isArray(list) && list.some(Boolean)))) protect();
  if (schedule.tasks?.some((task, i) => task?.lessonRef && !next.tasks[i]?.lessonRef)) protect();
  return { ...schedule, schedule: next.schedule, tasks: next.tasks };
}

const editableFields = ['schedule', 'dateLessons', 'subjects', 'teachers', 'gradients', 'start_time', 'duration',
  'breaks', 'slotDurations', 'tasks'];

export function applyLiveLessonEdit(source, visible, operation, member, validators) {
  const { action, edit, index, date } = operation;
  const can = key => canEditLiveSchedule(member, key);
  const current = getList(visible, operation);
  const original = current[index];
  if (edit.lesson && original && !can('updateClass') && differs(original, edit.lesson, sharedFields)) return null;
  const schedule = applyLiveCatalog(source, edit, member, validators, action);
  if (!schedule) return null;
  const placed = new Set();
  let updated = schedule;
  if (edit.lesson || action === 'deleteClass') {
    if (edit.lesson) checkPlacement(schedule, visible, operation, validators);
    updated = date ? editDate(schedule, visible, operation, can, validators)
      : editWeekly(schedule, visible, operation, can, validators, placed);
    if (!updated) return null;
  }
  if (edit.timing && validators.findScheduleTimingConflict(source, updated,
    item => placed.has(validators.getLessonSeriesId(item)))) invalid();
  const patch = Object.fromEntries(editableFields.filter(key => !isDeepStrictEqual(source[key], updated[key]))
    .map(key => [key, updated[key]]));
  if (!Object.keys(patch).length) invalid();
  return { patch };
}
