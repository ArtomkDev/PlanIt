import { MAX_ATTACHMENTS_PER_ENTITY } from '../../shared/attachmentLimits.cjs';
import { hasScheduleDataChanged as changed } from './scheduleDataFingerprint.js';
import {
  findScheduleTimingConflict, getLessonSubjectId, getScheduleDayLessons, MAX_LESSON_SLOTS, MAX_ONE_TIME_DAYS,
} from './scheduleTime.js';

const CONFLICT = Symbol('conflict');
const timing = ['starting_week', 'repeat', 'start_time', 'duration', 'slotDurations', 'breaks'];
const catalogs = ['subjects', 'teachers', 'links', 'gradients'];
const listLimits = {
  subjects: 500, teachers: 500, links: 500, gradients: 250, tasks: 2000, completedOwnerTasks: 2000,
  attachments: MAX_ATTACHMENTS_PER_ENTITY, dateLessons: MAX_ONE_TIME_DAYS,
};
const placement = ['id', 'recurrence', 'slotNumber', 'timeMode', 'startTime', 'endTime'];
const asList = value => Array.isArray(value) ? value : [];
const own = (item, key) => Object.hasOwn(item, key) ? item[key] : undefined;

function mergeValue(base, local, cloud, combine) {
  if (local === base || local === cloud) return cloud;
  if (cloud === base) return local;
  if (!changed(local, cloud) || !changed(local, base)) return cloud;
  if (!changed(cloud, base)) return local;
  return combine ? combine(base, local, cloud) : CONFLICT;
}

function mergeFields(base, local, cloud, combine = () => CONFLICT) {
  if ([base, local, cloud].some(item => !item || typeof item !== 'object' || Array.isArray(item))) return CONFLICT;
  const fields = [];
  for (const key of new Set([...Object.keys(local), ...Object.keys(cloud)])) {
    const value = mergeValue(own(base, key), own(local, key), own(cloud, key), (before, left, right) =>
      combine(key, before, left, right));
    if (value === CONFLICT) return CONFLICT;
    if (value !== undefined) fields.push([key, value]);
  }
  return Object.fromEntries(fields);
}

function indexList(key, items) {
  if (!Array.isArray(items)) return null;
  const byId = new Map();
  for (const item of items) {
    const id = key === 'dateLessons' ? item?.date
      : key === 'attachmentDeletionQueue' ? item?.storagePath
      : item?.id || item?.fileId || item?.libraryId;
    if (typeof id !== 'string' || !id || byId.has(id)) return null;
    byId.set(id, item);
  }
  return byId;
}

// Keep the order of surviving items. Insert additions next to the following
// common item, even if the other device reordered the list.
function mergeOrder(base, local, cloud) {
  const shared = id => local.has(id) && cloud.has(id);
  const original = [...base.keys()].filter(shared);
  const localOrder = [...local.keys()].filter(id => base.has(id) && shared(id));
  const cloudOrder = [...cloud.keys()].filter(id => base.has(id) && shared(id));
  const reordered = changed(original, localOrder);
  if (reordered && changed(original, cloudOrder) && changed(localOrder, cloudOrder)) return CONFLICT;

  const [primary, secondary] = reordered ? [local, cloud] : [cloud, local];
  const before = new Map();
  let pending = [];
  for (const id of secondary.keys()) {
    if (primary.has(id)) {
      if (pending.length) before.set(id, pending);
      pending = [];
    } else pending.push(id);
  }
  const result = [];
  for (const id of primary.keys()) {
    if (before.has(id)) result.push(...before.get(id));
    result.push(id);
  }
  return [...result, ...pending];
}

function mergeItemField(key, base, local, cloud) {
  if (key === 'updatedAt' && Number.isFinite(local) && Number.isFinite(cloud)) return Math.max(local, cloud);
  if (key === 'attachments') return mergeList(key, base, local, cloud);
  return CONFLICT;
}

function fileDetails(file) {
  if (!file) return undefined;
  const { updatedAt: _timestamp, imagePreview: _thumbnail, ...details } = file;
  return details;
}

// Two taps can record different device times for the same check. Keep the
// confirmed time only when the deadline, repeat and all other fields agree.
function sameCompletion(key, base, local, cloud) {
  const checked = key === 'tasks' && base && !base.completed && local?.completed && cloud?.completed;
  const marked = key === 'completedOwnerTasks' && !base;
  if ((!checked && !marked) || !Number.isFinite(local?.completedAt) || !Number.isFinite(cloud?.completedAt)) return false;
  const { completedAt: _localTime, updatedAt: _localUpdate, ...left } = local;
  const { completedAt: _cloudTime, updatedAt: _cloudUpdate, ...right } = cloud;
  return !changed(left, right);
}

function mergeList(key, base, local, cloud) {
  const original = indexList(key, base === undefined ? [] : base);
  const left = indexList(key, local);
  const right = indexList(key, cloud);
  if (!original || !left || !right) return CONFLICT;
  // The library is sorted for display. Attachment order within a class or a
  // task, on the other hand, is explicitly chosen by the user.
  const order = key === 'fileLibrary' ? new Set([...left.keys(), ...right.keys()]) : mergeOrder(original, left, right);
  if (order === CONFLICT) return CONFLICT;
  const result = [];
  for (const id of order) {
    const item = mergeValue(original.get(id), left.get(id), right.get(id), (before, a, b) => {
      if (key === 'fileLibrary') {
        const localFile = fileDetails(a), cloudFile = fileDetails(b);
        if (!changed(localFile, cloudFile) || !changed(localFile, fileDetails(before))) return b;
        if (!changed(cloudFile, fileDetails(before))) return a;
        return CONFLICT;
      }
      if (sameCompletion(key, before, a, b)) return b;
      if (key === 'tasks' && !before && a && b) {
        const { updatedAt: _leftTime, ...leftTask } = a;
        const { updatedAt: _rightTime, ...rightTask } = b;
        return changed(leftTask, rightTask) ? CONFLICT : b;
      }
      // An item removed on one device and edited on the other needs a choice.
      if (!before || !a || !b) return CONFLICT;
      if (key === 'dateLessons') return mergeFields(before, a, b, mergeWeek);
      if (key !== 'tasks' && key !== 'subjects') return CONFLICT;
      return mergeFields(before, a, b, mergeItemField);
    });
    if (item === CONFLICT) return CONFLICT;
    if (item !== undefined) result.push(item);
  }
  if (result.length > listLimits[key]) return CONFLICT;
  if (key === 'dateLessons') result.sort((a, b) => a.date.localeCompare(b.date));
  return result;
}

const samePlacement = (before, after) => before === after || (!!before && !!after
  && getLessonSubjectId(before) === getLessonSubjectId(after)
  && placement.every(key => !changed(before[key], after[key])));

function mergeClass(before, local, cloud) {
  if (!samePlacement(before, local) || !samePlacement(before, cloud)) return CONFLICT;
  return mergeFields(before, local, cloud, mergeItemField);
}

// Insertions shift indices. Only align by slot when each slot holds a single
// class and neither editor moved or removed any of the original classes.
function mergeAddedSlots(base, local, cloud) {
  const lists = [base, local, cloud].map(items => new Map(items.map(item => [item?.slotNumber, item])));
  const [original, left, right] = lists;
  if ([base, local, cloud].some((items, i) => items.length !== lists[i].size || items.some(item =>
    item?.timeMode !== 'slot' || !Number.isInteger(item.slotNumber)
    || item.slotNumber < 1 || item.slotNumber > MAX_LESSON_SLOTS))) return CONFLICT;
  for (const [slot, item] of original) {
    if (!samePlacement(item, left.get(slot)) || !samePlacement(item, right.get(slot))) return CONFLICT;
  }
  const slots = new Set([...left.keys(), ...right.keys()]);
  const lessons = [];
  for (const slot of [...slots].sort((a, b) => a - b)) {
    const item = mergeValue(original.get(slot), left.get(slot), right.get(slot), mergeClass);
    if (item === CONFLICT) return CONFLICT;
    lessons.push(item);
  }
  return lessons;
}

function mergeWeek(key, base = [], local, cloud) {
  if (!(key === 'lessons' || /^week\d+$/.test(key)) || ![base, local, cloud].every(Array.isArray)) return CONFLICT;
  if (base.length !== local.length || base.length !== cloud.length) return mergeAddedSlots(base, local, cloud);
  const lessons = [];
  for (let index = 0; index < base.length; index++) {
    const lesson = mergeValue(base[index], local[index], cloud[index], mergeClass);
    if (lesson === CONFLICT) return CONFLICT;
    lessons.push(lesson);
  }
  return lessons;
}

function mergeGrid(base, local, cloud) {
  if (![base, local, cloud].every(Array.isArray)) return CONFLICT;
  const days = [];
  for (let index = 0; index < Math.max(local.length, cloud.length); index++) {
    const day = mergeValue(base[index], local[index], cloud[index], (before, a, b) => {
      if (!a || !b) return CONFLICT;
      return mergeFields(before || {}, a, b, mergeWeek);
    });
    if (day === CONFLICT || day === undefined) return CONFLICT;
    days.push(day);
  }
  return days;
}

function mergeScheduleField(key, base, local, cloud) {
  if (key === 'schedule') return mergeGrid(base, local, cloud);
  if (key === 'tasks' || key === 'links' || key === 'completedOwnerTasks') {
    return mergeList(key, base, local === undefined ? [] : local, cloud === undefined ? [] : cloud);
  }
  if (Object.hasOwn(listLimits, key)) return mergeList(key, base, local, cloud);
  return CONFLICT;
}

function mergeGlobalField(key, base, local, cloud) {
  // Each device keeps its own selection. The cloud value is a fallback on first sign-in.
  if (key === 'currentScheduleId') return cloud;
  if (key === 'fileLibrary' || key === 'attachmentDeletionQueue') return mergeList(key, base, local, cloud);
  if (key === 'notificationPreferences') return mergeFields(base || {}, local, cloud);
  if (key === 'appearance') {
    return mergeFields(base || {}, local, cloud, (field, before, left, right) => {
      if (field !== 'screenBackgrounds' && field !== 'backgroundStyle') return CONFLICT;
      // A screen's photo and its source must stay together.
      return mergeFields(before || {}, left, right);
    });
  }
  return CONFLICT;
}

function hasRemovedReference(base, next) {
  const removed = {};
  for (const key of catalogs) {
    const retained = new Set(asList(next[key]).map(item => item?.id));
    removed[key] = new Set(asList(base[key]).map(item => item?.id).filter(id => id && !retained.has(id)));
  }
  if (!catalogs.some(key => removed[key].size)) return false;
  const referencesRemoved = item => item && (
    removed.subjects.has(getLessonSubjectId(item)) || removed.subjects.has(item.lessonRef?.subjectId)
    || removed.teachers.has(item.teacher) || asList(item.teachers).some(id => removed.teachers.has(id))
    || removed.links.has(item.link) || asList(item.links).some(id => removed.links.has(id))
    || removed.gradients.has(item.gradient) || removed.gradients.has(item.colorGradient)
  );
  return asList(next.subjects).some(referencesRemoved) || asList(next.tasks).some(referencesRemoved)
    || asList(next.schedule).some(day => Object.values(day || {}).some(week => Array.isArray(week) && week.some(referencesRemoved)))
    || asList(next.dateLessons).some(day => asList(day?.lessons).some(referencesRemoved));
}

// Two moves from the same position can look like one deletion and two
// unrelated additions. Without a stable class id we cannot pick a destination.
function movedOnBothDevices(base, local, cloud) {
  const retained = (lesson, items, index) => samePlacement(lesson, items?.[index])
    || (lesson.timeMode === 'slot' && asList(items).some(item => samePlacement(lesson, item)));
  const moved = (before, left, right) => asList(before).some((lesson, index) =>
    lesson && !retained(lesson, left, index) && !retained(lesson, right, index));
  if (asList(base.schedule).some((day, index) => Object.entries(day || {}).some(([week, lessons]) =>
    moved(lessons, local.schedule?.[index]?.[week], cloud.schedule?.[index]?.[week])))) return true;
  const dates = new Set([...asList(local.dateLessons), ...asList(cloud.dateLessons)].map(day => day?.date));
  for (const date of dates) {
    if (date && moved(getScheduleDayLessons(base, date), getScheduleDayLessons(local, date),
      getScheduleDayLessons(cloud, date))) return true;
  }
  return false;
}

function breaksNewTaskLink(base, before, next) {
  const lessonAt = (item, ref) => (ref.date
    ? getScheduleDayLessons(item, ref.date)
    : item.schedule?.[ref.dayIndex]?.[ref.weekKey])?.[ref.lessonIndex];
  const original = new Map(asList(base.tasks).map(task => [task?.id, task?.lessonRef]));
  const edits = new Map(asList(before.tasks).map(task => [task?.id, task?.lessonRef]));
  return asList(next.tasks).some(task => {
    const ref = task?.lessonRef;
    if (ref?.lessonIndex == null || !changed(original.get(task.id), ref) || changed(edits.get(task.id), ref)) return false;
    const lesson = lessonAt(before, ref);
    return lesson && !samePlacement(lesson, lessonAt(next, ref));
  });
}

// Merge only from a known common version. Unknown fields are atomic, including
// deletions, and no wall-clock timestamp selects a winner.
export function mergeSyncFields(kind, base, local, cloud) {
  if (!base || base.isDeleted || local.isDeleted || cloud.isDeleted) return null;
  if (kind === 'global') {
    const result = mergeFields(base, local, cloud, mergeGlobalField);
    if (result === CONFLICT) return null;
    const queued = new Set(asList(result.attachmentDeletionQueue).map(file => file?.storagePath));
    return asList(result.fileLibrary).some(file => file?.storagePath && queued.has(file.storagePath)) ? null : result;
  }

  const localTiming = timing.some(key => changed(base[key], local[key]));
  const cloudTiming = timing.some(key => changed(base[key], cloud[key]));
  const localGrid = changed(base.schedule, local.schedule) || changed(base.dateLessons, local.dateLessons);
  const cloudGrid = changed(base.schedule, cloud.schedule) || changed(base.dateLessons, cloud.dateLessons);
  const differentGrid = changed(local.schedule, cloud.schedule) || changed(local.dateLessons, cloud.dateLessons);
  if (timing.some(key => changed(local[key], cloud[key]))
    && ((localTiming && cloudGrid) || (cloudTiming && localGrid) || (localTiming && cloudTiming))) return null;

  const result = mergeFields(base, local, cloud, mergeScheduleField);
  if (result === CONFLICT || hasRemovedReference(base, result)) return null;
  if (differentGrid && localGrid && cloudGrid && (movedOnBothDevices(base, local, cloud)
    || findScheduleTimingConflict(base, result))) return null;
  if (differentGrid && ((localGrid && breaksNewTaskLink(base, cloud, result))
    || (cloudGrid && breaksNewTaskLink(base, local, result)))) return null;
  return result;
}
