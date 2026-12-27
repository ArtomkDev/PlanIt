import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { backupBeforeEdit, liveUsageRef, logLiveChange } from './liveScheduleHistory.js';

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const label = z.string().max(80).regex(/^[^\p{Cc}\u202a-\u202e\u2066-\u2069]*$/u).trim();
const fields = z.strictObject({
  subjectId: z.string().min(1).max(96),
  startTime: time,
  endTime: time,
  room: label.optional(),
  building: label.optional(),
  type: label.optional(),
});
const position = {
  dayIndex: z.int().min(0).max(6),
  week: z.int().min(1).max(12),
  date: z.iso.date().optional(),
};
const index = z.int().min(0).max(39);
const change = z.discriminatedUnion('action', [
  z.strictObject({ ...position, action: z.literal('addClass'), values: fields }),
  z.strictObject({ ...position, action: z.literal('updateClass'), index, values: fields.partial() }),
  z.strictObject({ ...position, action: z.literal('deleteClass'), index }),
]);

const plainFields = new Set(['subjectId', 'timeMode', 'slotNumber', 'startTime', 'endTime',
  'defaultStartTime', 'defaultEndTime', 'type', 'room', 'building']);

function protectedClass(source, visible, lessons, { index, dayIndex, week, date, action }) {
  // Followers can have private tasks keyed to a later index. Only date overrides support holes.
  if (action === 'deleteClass' && !date) {
    if (index !== lessons.length - 1) return true;
    const classes = visible.schedule.flatMap(day => Object.values(day)).flat();
    if (classes.length <= 1) return true;
  }
  if (Object.keys(lessons[index]).some(key => !plainFields.has(key))) return true;
  return source.tasks?.some(task => {
    const ref = task?.lessonRef;
    if (!ref || (date && ref.date !== date)) return false;
    if (ref.dayIndex != null && Number(ref.dayIndex) !== dayIndex) return false;
    if (ref.weekKey && ref.weekKey !== 'week' + week) return false;
    if (ref.lessonIndex == null) return !!ref.seriesId;
    return Number(ref.lessonIndex) === index;
  });
}

function chargeEdit(usage, action) {
  const now = Date.now();
  const recent = (usage?.recent || []).filter(at => at > now - 60000);
  if (recent.length >= 12) throw new Error('limit_reached');
  recent.push(now);
  if (action === 'deleteClass') return { recent };

  const day = Math.floor(now / 86400000);
  const edits = (usage?.day === day ? usage.edits : 0) + 1;
  if (edits > 60) throw new Error('limit_reached');
  return { day, edits, recent };
}

function classLabel(subjects, lesson, time) {
  const subject = subjects.find(item => item.id === lesson.subjectId);
  return [subject?.name, time.start + '–' + time.end, lesson.building || subject?.building,
    lesson.room || subject?.room, lesson.type || subject?.type].filter(Boolean).join(' · ');
}

export async function editLiveClass({ tx, ref, source, actor, body, includeTasks }) {
  const { code, sourceVersion, ...input } = body;
  if (sourceVersion !== source.version) throw new Error('stale_version');
  const parsed = change.safeParse(input);
  if (!parsed.success) throw new Error('invalid_class');
  const { action, dayIndex, week, index, date, values } = parsed.data;
  const { projectLiveSchedule, materializeScheduleLessons, buildLessonTimes,
    calculateScheduleWeek, getScheduleDayIndex } = await import('../lib/scheduleValidation.mjs');
  const visible = projectLiveSchedule(source, 'preview', false);
  if (week > visible.repeat || (date && (getScheduleDayIndex(date) !== dayIndex
    || calculateScheduleWeek(visible, date) !== week))) throw new Error('invalid_class');
  const key = 'week' + week;
  const overrides = date && source.dateLessons?.filter(item => item?.date === date);
  if (date && overrides?.length !== 1) throw new Error('invalid_class');
  const day = source.schedule[dayIndex];
  const raw = date ? overrides[0].lessons : day?.[key] ?? [];
  const projected = date ? visible.dateLessons?.find(item => item.date === date)?.lessons : visible.schedule[dayIndex]?.[key] ?? [];
  // An index in a filtered or truncated projection cannot safely address the source array.
  if (!Array.isArray(raw) || projected?.length !== raw.length || (index != null && !projected[index]?.subjectId)) {
    throw new Error('protected_class');
  }
  if (values?.subjectId && (!visible.subjects.some(item => item.id === values.subjectId)
    || !source.subjects.some(item => item?.id === values.subjectId))) throw new Error('invalid_class');
  if (values && ('startTime' in values || 'endTime' in values)
    && !(values.startTime && values.endTime && values.startTime < values.endTime)) throw new Error('invalid_class');
  if (action === 'addClass' && raw.length >= 40) throw new Error('limit_reached');
  const lessons = materializeScheduleLessons(source, raw);
  const original = lessons[index];
  if (original && (action === 'deleteClass' || (values.subjectId && values.subjectId !== original.subjectId))
    && protectedClass(source, visible, lessons, parsed.data)) throw new Error('protected_class');
  const times = buildLessonTimes(source.start_time || '08:30', Number(source.duration) || 45,
    source.breaks || [], lessons, source.slotDurations);
  const before = original && classLabel(visible.subjects, original, times[index]);
  let detail = before;
  if (action === 'deleteClass') {
    if (date) lessons[index] = null;
    else lessons.splice(index, 1);
  } else {
    const lesson = { ...original };
    if (values.startTime) {
      if (times.some((time, i) => i !== index && lessons[i] && values.startTime < time.end && values.endTime > time.start)) {
        throw new Error('invalid_class');
      }
      lesson.timeMode = 'custom';
      delete lesson.slotNumber;
    }
    for (const [field, value] of Object.entries(values)) {
      if (value) lesson[field] = value;
      else delete lesson[field];
    }
    if (isDeepStrictEqual(lesson, original)) throw new Error('invalid_class');
    const after = classLabel(visible.subjects, lesson, values.startTime
      ? { start: values.startTime, end: values.endTime } : times[index]);
    detail = before ? before + ' → ' + after : after;
    lessons[index ?? lessons.length] = lesson;
  }

  // Keep untouched owner data as-is unless a change would move later legacy classes in time.
  const shiftTiming = (action === 'updateClass' && values.startTime) || (action === 'deleteClass' && date);
  for (let i = 0; i < Math.min(raw.length, lessons.length); i++) {
    if (i === index) continue;
    if (!shiftTiming || i < index) lessons[i] = raw[i];
  }

  const patch = {};
  if (date) {
    patch.dateLessons = source.dateLessons.map(item => item === overrides[0] ? { ...item, lessons } : item);
  } else {
    patch.schedule = source.schedule.slice();
    while (patch.schedule.length <= dayIndex) patch.schedule.push({});
    patch.schedule[dayIndex] = { ...day, [key]: lessons };
  }
  const usageRef = liveUsageRef(ref, code, actor);
  const usage = chargeEdit((await tx.get(usageRef)).data(), action);
  const version = source.version + 1;
  await backupBeforeEdit({ tx, ref, source, code, actor });
  tx.set(usageRef, usage, { merge: true });
  tx.update(ref, { ...patch, version, lastModified: Date.now() });
  logLiveChange({ tx, ref, code, actor, action, version, detail, dayIndex, week, date, revision: true });
  const scheduleData = projectLiveSchedule({ ...source, ...patch, version }, 'preview', includeTasks);
  return { updated: true, sourceVersion: version, scheduleData };
}
