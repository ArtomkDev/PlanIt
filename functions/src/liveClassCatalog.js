import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { canEditLiveSchedule } from './livePermissions.cjs';

const text = z.string().min(1).regex(/^[^\p{Cc}\u202a-\u202e\u2066-\u2069]+$/u);
const id = text.max(96);
const named = {
  id, name: text.max(80), shortName: text.max(32).optional(),
  icon: text.max(48).optional(), color: text.max(32).optional(),
};
const subject = z.strictObject({
  ...named, fullName: text.max(80).optional(), type: text.max(80).optional(),
  room: text.max(80).optional(), building: text.max(80).optional(),
  teacher: id.optional(), teachers: z.array(id).max(20).optional(),
  typeColor: z.enum(['color', 'gradient']).optional(), colorGradient: id.optional(),
  picture: id.optional(), pattern: z.unknown().optional(),
});
const stop = z.union([text.max(32), z.strictObject({ color: text.max(32), position: z.number().min(0).max(1) })]);
const gradient = z.strictObject({
  id, type: z.enum(['linear', 'radial']).optional(), angle: z.number().min(0).max(360).optional(),
  colors: z.array(stop).min(1).max(8),
});
const catalog = z.strictObject({
  subjects: z.array(subject).min(1).max(250).optional(),
  teachers: z.array(z.strictObject(named)).min(1).max(250).optional(),
  gradients: z.array(gradient).min(1).max(100).optional(),
});
const duration = z.int().min(1).max(600);
const timing = z.strictObject({
  start_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), duration,
  slotDurations: z.array(duration).min(1), breaks: z.array(z.int().min(0).max(600)),
});

function requireValid(condition) {
  if (!condition) throw new Error('invalid_class');
}

export function validLiveClassRefs(lesson, visible, source) {
  const unique = (items, value) => Array.isArray(items) && items.filter(item => item?.id === value).length === 1;
  const exists = (kind, value) => typeof value === 'string' && !!value
    && unique(visible[kind], value) && unique(source[kind], value);
  const { subjectId, teacher, teachers, gradient } = lesson;
  return exists('subjects', subjectId)
    && (teacher == null || exists('teachers', teacher))
    && (teachers == null || (Array.isArray(teachers) && teachers.length <= 20
      && new Set(teachers).size === teachers.length && teachers.every(value => exists('teachers', value))))
    && (gradient == null || exists('gradients', gradient));
}

export function projectLiveCatalog({ subjects, teachers, gradients }, validators) {
  return validators.projectLiveSchedule({ subjects, teachers, gradients }, 'preview', false);
}

function mergeCatalog(source, values, member, validators, action) {
  const parsed = catalog.safeParse(values);
  requireValid(parsed.success && Object.keys(parsed.data).length);
  const previous = projectLiveCatalog(source, validators);
  const next = { ...source };
  const changes = [];
  for (const [kind, records] of Object.entries(parsed.data)) {
    const items = source[kind] ?? [];
    if (!Array.isArray(items) || previous[kind].length !== items.length
      || items.some((item, index) => item?.id !== previous[kind][index].id)
      || new Set(items.map(item => item.id)).size !== items.length) throw new Error('protected_class');
    requireValid(new Set(records.map(item => item.id)).size === records.length);
    next[kind] = items.slice();
    for (const item of records) {
      const index = items.findIndex(entry => entry.id === item.id);
      if (!canEditLiveSchedule(member, 'updateClass')
        && !(index < 0 && action === 'addClass' && canEditLiveSchedule(member, 'addClass'))) return null;
      const position = index < 0 ? next[kind].length : index;
      next[kind][position] = item;
      changes.push({ kind, position, item });
    }
  }

  // Use the actual public projection to reject truncation, invalid references and
  // unrecognized nested fields. It may supply defaults the client omitted.
  const visible = projectLiveCatalog(next, validators);
  for (const { kind, position, item } of changes) {
    const projected = visible[kind][position];
    requireValid(projected && Object.keys(item).every(key => Object.hasOwn(projected, key)
      && isDeepStrictEqual(item[key], projected[key])));
    if (kind === 'subjects') {
      requireValid((item.typeColor !== 'gradient' || item.colorGradient)
        && validLiveClassRefs({ ...item, subjectId: item.id, gradient: item.colorGradient }, visible, next));
    }
    const before = previous[kind][position];
    if (!before) {
      next[kind][position] = projected;
      continue;
    }
    const merged = { ...source[kind][position] };
    for (const key of Object.keys({ ...before, ...projected })) {
      if (isDeepStrictEqual(before[key], projected[key])) continue;
      if (Object.hasOwn(projected, key)) merged[key] = projected[key];
      else delete merged[key];
    }
    // In legacy records the projected list may have come entirely from the singular field.
    if (before.teacher && !projected.teacher && projected.teachers) merged.teachers = projected.teachers;
    next[kind][position] = merged;
  }
  for (const kind of Object.keys(parsed.data)) {
    if (isDeepStrictEqual(source[kind], next[kind])) next[kind] = source[kind];
  }
  return Object.keys(parsed.data).every(kind => next[kind] === source[kind]) ? source : next;
}

export function applyLiveCatalog(source, edit, member, validators, action = edit.action) {
  const next = edit.catalog === undefined ? source : mergeCatalog(source, edit.catalog, member, validators, action);
  if (!next || edit.timing === undefined) return next;
  if (!canEditLiveSchedule(member, 'changeTime')) return null;
  const parsed = timing.safeParse(edit.timing);
  requireValid(parsed.success);
  const { start_time, duration, slotDurations, breaks } = parsed.data;
  requireValid(duration === slotDurations[0] && breaks.length === slotDurations.length - 1
    && validators.buildScheduleSlots(start_time, duration, breaks, slotDurations).length === slotDurations.length);
  if (Object.entries(parsed.data).every(([key, value]) => isDeepStrictEqual(next[key], value))) return next;

  // Resolve implicit slots against the old timetable before changing its hours.
  const resolved = validators.normalizeScheduleTiming(next);
  const exceedsSlots = lessons => Array.isArray(lessons) && lessons.some(lesson =>
    lesson?.timeMode === 'slot' && lesson.slotNumber > slotDurations.length);
  requireValid(!resolved.schedule.some(day => Object.values(day || {}).some(exceedsSlots))
    && !resolved.dateLessons?.some(entry => exceedsSlots(entry?.lessons)));
  return { ...resolved, ...parsed.data };
}
