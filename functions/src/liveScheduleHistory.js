import { isDeepStrictEqual } from 'node:util';

const pageSize = 30;
const manualLimit = 20;
const editorLimit = 15;
const automaticLimit = 25;
const history = (ref, code) => ref.collection('liveHistory').doc(code);

// Limits must survive unfollowing, joining again and changing task preferences.
export const liveUsageRef = (ref, code, actor) => history(ref, code).collection('usage').doc(actor);

export async function purgeLiveHistory(db, ref, deletedAt) {
  // The deletion trigger can arrive after a new schedule has reused this ID.
  const { docs } = await ref.collection('liveHistory').select().get();
  for (const doc of docs) {
    if (doc.createTime.toMillis() < deletedAt.toMillis()) await db.recursiveDelete(doc.ref);
  }
}

// Delegated writes and the owner's schedule trigger describe the same revision.
export function liveRevisionRef(ref, code, version) {
  return history(ref, code).collection('events').doc('v' + version);
}

export function logLiveChange({ tx, ref, code, actor, action, target, version, detail, dayIndex, week, date, counts, revision, at = Date.now() }) {
  const index = history(ref, code);
  const doc = revision ? liveRevisionRef(ref, code, version) : index.collection('events').doc();
  const event = { at, actor, action };
  if (target) event.target = target;
  if (version != null) event.version = version;
  if (detail) event.detail = detail;
  if (dayIndex != null) event.dayIndex = dayIndex;
  if (week != null) event.week = week;
  if (date) event.date = date;
  if (counts) event.counts = counts;
  // A share with only audit entries must still be discoverable during deletion.
  tx.set(index, { lastEventAt: event.at }, { merge: true });
  tx.create(doc, event);
}

async function auditPage(tx, index, cursor) {
  const events = index.collection('events');
  let query = events.orderBy('at', 'desc');
  if (cursor != null) {
    if (typeof cursor !== 'string' || !/^(?:v\d{1,16}|[a-zA-Z\d]{20})$/.test(cursor)) throw new Error('not_found');
    const last = await tx.get(events.doc(cursor));
    if (!last.exists) throw new Error('not_found');
    query = query.startAfter(last);
  }
  const { docs } = await tx.get(query.limit(pageSize + 1));
  const items = docs.slice(0, pageSize).map(doc => ({ id: doc.id, ...doc.data() }));
  return { events: items, ...(docs.length > pageSize && { nextCursor: items.at(-1).id }) };
}

const timingFields = ['repeat', 'starting_week', 'start_time', 'duration', 'breaks', 'slotDurations'];
const classFields = new Set([
  'id', 'subject', 'subjectId', 'subjectDeleted', 'type', 'room', 'building', 'teacher', 'teachers',
  'recurrence', 'timeMode', 'slotNumber', 'startTime', 'endTime', 'defaultStartTime', 'defaultEndTime',
  'color', 'gradient',
]);

function compatible(condition) {
  if (!condition) throw new Error('backup_unavailable');
}

function subjectId(lesson) {
  return typeof lesson === 'object' ? lesson?.subjectId || lesson?.subject || lesson?.id : lesson;
}

function mapTimetable(source, transform) {
  function list(lessons, key) {
    compatible(Array.isArray(lessons));
    return lessons.map((lesson, i) => lesson == null ? null : transform(lesson, key + '/' + i));
  }
  const schedule = source.schedule.map((day, i) => Object.fromEntries(
    Object.entries(day || {}).map(([week, lessons]) => {
      compatible(/^week\d+$/.test(week));
      return [week, list(lessons, i + '/' + week)];
    }),
  ));
  compatible(source.dateLessons == null || Array.isArray(source.dateLessons));
  const dates = new Set();
  const dateLessons = (source.dateLessons || []).map(entry => {
    compatible(typeof entry?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(entry.date)
      && Object.keys(entry).length === 2 && !dates.has(entry.date));
    dates.add(entry.date);
    return { date: entry.date, lessons: list(entry.lessons, entry.date) };
  });
  return { schedule, dateLessons };
}

// Store the timetable only. Notes, links, attachments and other private fields
// come from the current class on restore, never from an old copy.
function timetableSnapshot(source) {
  const timing = Object.fromEntries(timingFields.filter(key => source[key] !== undefined).map(key => [key, source[key]]));
  const used = new Set();
  const timetable = mapTimetable(source, lesson => {
    used.add(subjectId(lesson));
    if (typeof lesson !== 'object') return lesson;
    return Object.fromEntries(Object.entries(lesson).filter(([key]) => classFields.has(key)));
  });
  const subjects = (source.subjects || []).filter(item => item?.id && used.has(item.id))
    .map(item => ({ id: item.id, name: item.name ?? '' }));
  return { ...timetable, subjects, timing, version: source.version };
}

function regularClass(timetable, ref) {
  const lessons = timetable.schedule[ref.dayIndex]?.[ref.weekKey];
  return ref.seriesId ? lessons?.find(item => item?.recurrence?.id === ref.seriesId) : lessons?.[ref.lessonIndex];
}

function sameClass(a, b) {
  return !!a === !!b && subjectId(a) === subjectId(b) && a?.recurrence?.id === b?.recurrence?.id;
}

async function restoreTimetable(source, saved) {
  compatible(timingFields.every(key => isDeepStrictEqual(source[key], saved.timing[key])));
  const subjects = new Map((source.subjects || []).map(item => [item?.id, item?.name ?? '']));
  compatible(saved.subjects.every(item => subjects.get(item.id) === item.name));
  const teachers = new Set((source.teachers || []).map(item => item?.id));
  const gradients = new Set((source.gradients || []).map(item => item?.id));
  const privateClasses = new Map();
  mapTimetable(source, (lesson, key) => {
    if (typeof lesson !== 'object') return;
    const fields = Object.entries(lesson).filter(([field]) => !classFields.has(field));
    if (fields.length) privateClasses.set(key, { lesson, fields });
  });
  const restored = mapTimetable(saved, (lesson, key) => {
    const id = subjectId(lesson);
    compatible(id ? subjects.has(id) : lesson.subjectDeleted);
    if (lesson.teacher) compatible(teachers.has(lesson.teacher));
    if (lesson.teachers) compatible(Array.isArray(lesson.teachers) && lesson.teachers.every(value => teachers.has(value)));
    if (lesson.gradient) compatible(gradients.has(lesson.gradient));
    const current = privateClasses.get(key);
    if (!current) return lesson;
    compatible(sameClass(current.lesson, lesson));
    privateClasses.delete(key);
    return { ...(typeof lesson === 'object' ? lesson : { subjectId: id }), ...Object.fromEntries(current.fields) };
  });
  compatible(!privateClasses.size);
  let before, after;
  for (const task of source.tasks || []) {
    const ref = task?.lessonRef;
    if (!ref?.seriesId && ref?.lessonIndex == null) continue;
    if (!ref.date) {
      compatible(sameClass(regularClass(source, ref), regularClass(restored, ref)));
      continue;
    }
    if (!before) {
      const { createLessonRefResolver } = await import('../lib/scheduleValidation.mjs');
      before = createLessonRefResolver(source);
      after = createLessonRefResolver({ ...source, ...restored });
    }
    const current = before(ref);
    const next = after(ref);
    compatible(!!current === !!next && current?.subjectId === next?.subjectId && current?.seriesId === next?.seriesId);
  }
  return restored;
}

function checkpoint({ tx, source, actor, owner }, index, backups, automatic) {
  const { version } = source;
  const previous = backups.find(item => item.automatic === automatic && item.version === version);
  if (previous) return previous.id;
  const selected = backups.filter(item => item.automatic === automatic);
  const snapshots = index.collection('backups');
  if (automatic && selected.length >= automaticLimit) {
    // Keep the first checkpoint even if someone cycles through every recent revision.
    const expired = selected.at(-2);
    backups = backups.filter(item => item.id !== expired.id);
    tx.delete(snapshots.doc(expired.id));
  } else if (!automatic && (selected.length >= manualLimit
    || (!owner && selected.filter(item => item.actor !== 'owner').length >= editorLimit))) {
    throw new Error('limit_reached');
  }
  const doc = snapshots.doc();
  const entry = { id: doc.id, at: Date.now(), actor, version, automatic };
  tx.create(doc, timetableSnapshot(source));
  tx.set(index, { backups: [entry, ...backups] });
  return entry.id;
}

export async function backupBeforeEdit({ tx, ref, source, code, actor }) {
  const index = history(ref, code);
  const backups = (await tx.get(index)).data()?.backups || [];
  return checkpoint({ tx, source, actor }, index, backups, true);
}

async function undoableEdit({ tx, ref, source, code, actor }, backups) {
  const previous = backups.find(item => item.automatic && item.actor === actor && item.version === source.version - 1);
  if (!previous) return;
  // A restore also makes a checkpoint. Only a class edit can be undone by its editor.
  const event = (await tx.get(liveRevisionRef(ref, code, source.version))).data();
  if (event?.actor === actor && ['addClass', 'updateClass', 'deleteClass'].includes(event.action)) return previous;
}

export async function liveHistory(context) {
  const { tx, ref, source, code, actor, owner, body } = context;
  const { action, backupId, cursor } = body;
  if (action === 'deleteBackup' && !owner) throw new Error('not_found');
  const index = history(ref, code);
  const backups = (await tx.get(index)).data()?.backups || [];
  const sourceVersion = source.version;
  if (action === 'collaboration') {
    const undo = !owner && await undoableEdit(context, backups);
    return {
      sourceVersion,
      backups: backups.map(item => ({ ...item, canRestore: owner || item === undo })),
      ...await auditPage(tx, index, cursor),
    };
  }
  if (body.sourceVersion !== sourceVersion) throw new Error('stale_version');
  if (action === 'createBackup') {
    const id = checkpoint(context, index, backups, false);
    if (!backups.some(item => item.id === id)) {
      logLiveChange({ tx, ref, code, actor, action, version: sourceVersion });
    }
    return { updated: true, sourceVersion, backupId: id };
  }

  const entry = backups.find(item => item.id === backupId);
  if (!entry) throw new Error('not_found');
  const doc = index.collection('backups').doc(entry.id);
  if (action === 'deleteBackup') {
    tx.delete(doc);
    tx.set(index, { backups: backups.filter(item => item.id !== entry.id) });
    logLiveChange({ tx, ref, code, actor, action, version: entry.version });
    return { updated: true, sourceVersion, backupId };
  }
  if (action !== 'restoreBackup') throw new Error('not_found');
  if (!owner && entry !== await undoableEdit(context, backups)) throw new Error('backup_unavailable');
  const saved = (await tx.get(doc)).data();
  if (!saved || saved.version !== entry.version) throw new Error('backup_unavailable');
  const timetable = await restoreTimetable(source, saved);
  checkpoint(context, index, backups, true);
  const version = sourceVersion + 1;
  tx.update(ref, { ...timetable, version, lastModified: Date.now() });
  logLiveChange({ tx, ref, code, actor, action, target: String(entry.version), version, revision: true });
  return { updated: true, sourceVersion: version, backupId };
}
