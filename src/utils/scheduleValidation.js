import { MAX_ATTACHMENTS_PER_ENTITY } from "../../shared/attachmentLimits.cjs";
import { validSharedFileKey } from "../../shared/sharedFileRefs.cjs";
import { cleanPattern } from "../config/classPatterns.js";
import { getClassPicture } from "../config/classPictures";
import { taskDetails } from "./taskDetails";
import { generateId } from "./idGenerator";
import { buildTaskLessonOptions, createLessonRefFromOccurrence, createLessonRefResolver, createTaskDateRef, getLocalISODate, getTaskAutoLinkMode, normalizeLessonRef } from './taskLessonLinking';
import { normalizeReminder } from "./reminderSettings";
import { MAX_ONE_TIME_DAYS } from "./oneTimeClasses";
import {
  MAX_SCHEDULE_WEEKS,
  MAX_LESSON_SLOTS,
  buildScheduleSlots,
  formatCalendarDate,
  getScheduleWeekNumbers,
  materializeScheduleLessons,
  normalizeScheduleRepeat,
  parseScheduleCycleStart,
} from "./scheduleTime";
import {
  getContactTypeColor,
  getLinkOpenUrl,
  getTeacherContactOpenUrl,
  inferLinkIconId,
  normalizeContactIcon,
  normalizeLinkType,
  normalizeTeacherContactType,
} from "./contactData";

const LIMITS = {
  name: 80,
  shortName: 32,
  note: 500,
  url: 2048,
  room: 80,
  building: 80,
  phone: 40,
  email: 120,
  contactLabel: 80,
  contactValue: 2048,
  teacherContacts: 16,
  color: 32,
  icon: 48,
  subjects: 250,
  teachers: 250,
  links: 250,
  gradients: 100,
  days: 7,
  weeks: MAX_SCHEDULE_WEEKS,
  lessonsPerWeek: 40,
  breaks: MAX_LESSON_SLOTS - 1,
  gradientStops: 8,
};

const WEEK_KEY_RE = /^week([1-9]\d*)$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const HEX_RE = /^#?[0-9a-fA-F]{3,8}$/;

const isPlainObject = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const isSupportedWeekKey = (value) => {
  const match = String(value || "").match(WEEK_KEY_RE);
  return !!match && Number(match[1]) <= LIMITS.weeks;
};

const clampNumber = (value, min, max, fallback) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
};

const cleanString = (value, maxLength, fallback = "") => {
  if (value === undefined || value === null) return fallback;
  const raw = String(value);
  const bounded = raw.length > maxLength * 4 ? raw.slice(0, maxLength * 4) : raw;
  const clean = bounded.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return clean.slice(0, maxLength);
};

const cleanId = (value) => {
  const clean = cleanString(value, 96);
  return clean || undefined;
};

const cleanOptionalString = (value, maxLength) => {
  const clean = cleanString(value, maxLength);
  return clean || undefined;
};

const cleanTime = (value) => {
  const clean = cleanString(value, 5);
  return TIME_RE.test(clean) ? clean : undefined;
};

const cleanColor = (value) => {
  const clean = cleanString(value, LIMITS.color);
  if (!clean) return undefined;
  if (HEX_RE.test(clean)) return clean.startsWith("#") ? clean : `#${clean}`;
  if (/^[a-zA-Z0-9_-]{1,32}$/.test(clean)) return clean;
  return undefined;
};

const cleanIdArray = (value, maxItems = 20) => {
  if (value === undefined || value === null) return undefined;
  const stack = Array.isArray(value) ? value.slice(0, maxItems * 4).reverse() : [value];
  const result = [];
  const seen = new Set();
  let inspected = 0;

  while (stack.length > 0 && result.length < maxItems && inspected < maxItems * 20) {
    const item = stack.pop();
    inspected += 1;

    if (Array.isArray(item)) {
      const limit = Math.min(item.length, maxItems * 4);
      for (let index = limit - 1; index >= 0; index -= 1) {
        stack.push(item[index]);
      }
      continue;
    }

    const id = cleanId(item);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }

  return result.length > 0 ? result : undefined;
};

const cleanUrl = (value) => {
  const clean = cleanOptionalString(value, LIMITS.url);
  if (!clean) return undefined;

  const protocolMatch = clean.match(/^([a-z][a-z0-9+.-]*):/i);
  if (!protocolMatch) return undefined;

  const protocol = protocolMatch[1].toLowerCase();

  if (protocol === "http" || protocol === "https") {
    if (!/^https?:\/\//i.test(clean)) return undefined;

    if (typeof URL === "function") {
      try {
        const parsed = new URL(clean);
        return parsed.protocol === "http:" || parsed.protocol === "https:"
          ? clean
          : undefined;
      } catch (error) {
        return undefined;
      }
    }

    return /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(clean) ? clean : undefined;
  }

  if (protocol === "mailto") {
    return /^mailto:[^\s]+$/i.test(clean) ? clean : undefined;
  }

  if (protocol === "tel") {
    return /^tel:[0-9a-z+().,;=%*#-]+$/i.test(clean) ? clean : undefined;
  }

  return undefined;
};

const cleanIsoDate = (value) => {
  const clean = cleanString(value, 40);
  return formatCalendarDate(parseScheduleCycleStart(clean) || new Date());
};

const pushIfDefined = (target, key, value) => {
  if (value !== undefined) target[key] = value;
};

const sanitizeTeacherContact = (contact) => {
  if (!isPlainObject(contact)) return null;
  const type = normalizeTeacherContactType(contact.type);
  const value = cleanOptionalString(contact.value || contact.url, LIMITS.contactValue);
  if (!value) return null;
  const url = getTeacherContactOpenUrl({ type, value });
  if (!url) return null;

  const result = {
    id: cleanId(contact.id) || generateId(),
    type,
    value,
    url,
    icon: normalizeContactIcon(contact.icon, type),
    color: cleanColor(contact.color) || getContactTypeColor(type),
  };

  pushIfDefined(result, "label", cleanOptionalString(contact.label, LIMITS.contactLabel));

  return result;
};
const sanitizeTeacher = (teacher, includeContacts = true) => {
  if (!isPlainObject(teacher)) return null;
  const id = cleanId(teacher.id);
  if (!id) return null;
  const teacherColor = cleanColor(teacher.color);

  const result = {
    id,
    name: cleanString(teacher.name, LIMITS.name, "Teacher"),
    icon: normalizeContactIcon(teacher.icon, "user"),
    color: /^#[0-9a-f]{6}$/i.test(teacherColor || "") ? teacherColor : "#6366F1",
  };

  pushIfDefined(result, "shortName", cleanOptionalString(teacher.shortName, LIMITS.shortName));
  if (!includeContacts) return result;
  pushIfDefined(result, "email", cleanOptionalString(teacher.email, LIMITS.email));
  pushIfDefined(result, "phone", cleanOptionalString(teacher.phone, LIMITS.phone));

  const contacts = Array.isArray(teacher.contacts)
    ? teacher.contacts.slice(0, LIMITS.teacherContacts).map(sanitizeTeacherContact).filter(Boolean)
    : [];

  const legacyPhone = cleanOptionalString(teacher.phone, LIMITS.phone);
  if (legacyPhone && !contacts.some((contact) => contact.type === "phone" && contact.value === legacyPhone)) {
    contacts.unshift({
      id: generateId(),
      type: "phone",
      value: legacyPhone,
      url: getTeacherContactOpenUrl({ type: "phone", value: legacyPhone }),
      icon: normalizeContactIcon(null, "phone"),
      color: getContactTypeColor("phone"),
    });
  }

  const legacyEmail = cleanOptionalString(teacher.email, LIMITS.email);
  if (legacyEmail && !contacts.some((contact) => contact.type === "email" && contact.value === legacyEmail)) {
    contacts.push({
      id: generateId(),
      type: "email",
      value: legacyEmail,
      url: getTeacherContactOpenUrl({ type: "email", value: legacyEmail }),
      icon: normalizeContactIcon(null, "email"),
      color: getContactTypeColor("email"),
    });
  }

  if (contacts.length > 0) {
    result.contacts = contacts.slice(0, LIMITS.teacherContacts);
    const primaryPhone = result.contacts.find((contact) => contact.type === "phone")?.value;
    const primaryEmail = result.contacts.find((contact) => contact.type === "email")?.value;
    pushIfDefined(result, "phone", cleanOptionalString(primaryPhone, LIMITS.phone));
    pushIfDefined(result, "email", cleanOptionalString(primaryEmail, LIMITS.email));
  }

  return result;
};

const sanitizeLink = (link) => {
  if (!isPlainObject(link)) return null;
  const id = cleanId(link.id);
  if (!id) return null;

  const type = normalizeLinkType(link.type, link.url);
  const url = getLinkOpenUrl({ type, url: link.url });
  const result = {
    id,
    name: cleanString(link.name, LIMITS.name, "Link"),
    type,
    icon: normalizeContactIcon(link.icon || inferLinkIconId(url, type), type),
    color: cleanColor(link.color) || getContactTypeColor(type),
  };

  pushIfDefined(result, "url", cleanUrl(url));

  return result;
};

const sanitizeGradientStop = (stop) => {
  if (typeof stop === "string") {
    const color = cleanColor(stop);
    return color || null;
  }

  if (!isPlainObject(stop)) return null;
  const color = cleanColor(stop.color);
  if (!color) return null;

  return {
    color,
    position: clampNumber(stop.position, 0, 1, 0),
  };
};

const sanitizeGradient = (gradient) => {
  if (!isPlainObject(gradient)) return null;
  const id = cleanId(gradient.id);
  if (!id) return null;

  const colors = Array.isArray(gradient.colors)
    ? gradient.colors.slice(0, LIMITS.gradientStops).map(sanitizeGradientStop).filter(Boolean)
    : [];

  if (colors.length === 0) return null;

  return {
    id,
    type: cleanString(gradient.type, 16, "linear") === "radial" ? "radial" : "linear",
    angle: clampNumber(gradient.angle, 0, 360, 90),
    colors,
  };
};

const sanitizeSubject = (subject, options) => {
  if (!isPlainObject(subject)) return null;
  const id = cleanId(subject.id);
  if (!id) return null;

  const result = {
    id,
    name: cleanString(subject.name, LIMITS.name, "Subject"),
  };

  pushIfDefined(result, "sharedFileKeys", options.projectFiles?.(subject));
  pushIfDefined(result, "shortName", cleanOptionalString(subject.shortName, LIMITS.shortName));
  pushIfDefined(result, "fullName", cleanOptionalString(subject.fullName, LIMITS.name));
  pushIfDefined(result, "type", cleanOptionalString(subject.type, LIMITS.name));
  pushIfDefined(result, "room", cleanOptionalString(subject.room, LIMITS.room));
  pushIfDefined(result, "building", cleanOptionalString(subject.building, LIMITS.building));
  pushIfDefined(result, "icon", cleanOptionalString(subject.icon, LIMITS.icon));
  pushIfDefined(result, "reminder", normalizeReminder(subject.reminder));

  if (options.shareTeachers !== false) {
    pushIfDefined(result, "teacher", cleanId(subject.teacher));
    pushIfDefined(result, "teachers", cleanIdArray(subject.teachers || subject.teacher, 20));
  }

  if (options.shareLinks !== false) {
    pushIfDefined(result, "link", cleanId(subject.link));
    pushIfDefined(result, "links", cleanIdArray(subject.links || subject.link, 20));
  }

  if (options.shareNotes !== false) {
    pushIfDefined(result, "note", cleanOptionalString(subject.note, LIMITS.note));
  }

  if (options.shareGradients !== false) {
    pushIfDefined(result, "color", cleanColor(subject.color));
    const pattern = cleanPattern(subject.pattern);
    if (pattern) result.pattern = pattern;
    else pushIfDefined(result, "picture", getClassPicture(subject.picture, true)?.id);
    pushIfDefined(result, "typeColor", cleanOptionalString(subject.typeColor, 16));
    pushIfDefined(result, "colorGradient", cleanId(subject.colorGradient));
  }

  return result;
};

const sanitizeLessonRecurrence = (value) => {
  if (!isPlainObject(value)) return undefined;
  const id = cleanId(value.id);
  if (!id) return undefined;

  const weeks = [...new Set((Array.isArray(value.weeks) ? value.weeks : [])
    .map(Number)
    .filter((week) => Number.isInteger(week) && week >= 1 && week <= LIMITS.weeks))]
    .sort((left, right) => left - right);
  const overrides = cleanIdArray(value.overrides, LIMITS.lessonsPerWeek);

  return {
    id,
    mode: value.mode === "all" ? "all" : "selected",
    weeks,
    ...(overrides ? { overrides } : {}),
  };
};

// An empty list overrides the subject's defaults. A missing list inherits them.
const cleanLessonIds = (list, legacy) => cleanIdArray(list || legacy) ?? (Array.isArray(list) ? [] : undefined);

const sanitizeLesson = (lesson, options) => {
  if (typeof lesson === "string" || typeof lesson === "number") {
    const subjectId = cleanId(lesson);
    return subjectId ? { subjectId } : null;
  }

  if (!isPlainObject(lesson)) return null;

  const subjectId = cleanId(lesson.subjectId || lesson.subject || lesson.id);
  const subjectDeleted = lesson.subjectDeleted === true;
  if (!subjectId && !subjectDeleted) return null;

  const result = {};
  if (subjectId) result.subjectId = subjectId;
  else result.subjectDeleted = true;

  pushIfDefined(result, "sharedFileKeys", options.projectFiles?.(lesson));
  pushIfDefined(result, "recurrence", sanitizeLessonRecurrence(lesson.recurrence));
  pushIfDefined(result, "type", cleanOptionalString(lesson.type, LIMITS.name));
  pushIfDefined(result, "room", cleanOptionalString(lesson.room, LIMITS.room));
  pushIfDefined(result, "building", cleanOptionalString(lesson.building, LIMITS.building));
  pushIfDefined(result, "startTime", cleanTime(lesson.startTime));
  if (lesson.timeMode === "slot" && Number.isInteger(lesson.slotNumber) && lesson.slotNumber >= 1 && lesson.slotNumber <= MAX_LESSON_SLOTS) {
    result.timeMode = "slot";
    result.slotNumber = lesson.slotNumber;
  } else if (lesson.timeMode === "custom") {
    result.timeMode = "custom";
  }
  pushIfDefined(result, "endTime", cleanTime(lesson.endTime));
  pushIfDefined(result, "defaultStartTime", cleanTime(lesson.defaultStartTime));
  pushIfDefined(result, "defaultEndTime", cleanTime(lesson.defaultEndTime));

  if (options.shareTeachers !== false) {
    pushIfDefined(result, "teacher", cleanId(lesson.teacher));
    pushIfDefined(result, "teachers", cleanLessonIds(lesson.teachers, lesson.teacher));
  }

  if (options.shareLinks !== false) {
    pushIfDefined(result, "link", cleanId(lesson.link));
    pushIfDefined(result, "links", cleanLessonIds(lesson.links, lesson.link));
  }

  if (options.shareNotes !== false) {
    pushIfDefined(result, "note", cleanOptionalString(lesson.note, LIMITS.note));
  }

  if (options.shareGradients !== false) {
    pushIfDefined(result, "color", cleanColor(lesson.color));
    pushIfDefined(result, "gradient", cleanId(lesson.gradient));
  }

  return result;
};

const sanitizeScheduleGrid = (scheduleGrid, options, timing) => {
  if (!Array.isArray(scheduleGrid)) return [];

  return scheduleGrid.slice(0, LIMITS.days).map((day) => {
    if (!isPlainObject(day)) return {};

    return Object.keys(day).reduce((acc, weekKey) => {
      if (!isSupportedWeekKey(weekKey) || !Array.isArray(day[weekKey])) return acc;

      const lessons = materializeScheduleLessons(timing, day[weekKey].slice(0, LIMITS.lessonsPerWeek))
        .map((lesson) => sanitizeLesson(lesson, options))
        .filter(Boolean);

      acc[weekKey] = lessons;
      return acc;
    }, {});
  });
};

const countLessons = (scheduleGrid) => {
  return scheduleGrid.reduce((total, day) => {
    if (!isPlainObject(day)) return total;

    return total + Object.values(day).reduce((dayTotal, lessons) => {
      return dayTotal + (Array.isArray(lessons) ? lessons.length : 0);
    }, 0);
  }, 0);
};

const sanitizeBreaks = (breaks) => {
  if (!Array.isArray(breaks)) return [];
  return breaks
    .slice(0, LIMITS.breaks)
    .map((value) => Math.round(clampNumber(value, 0, 600, 10)));
};

const getScheduleRefIds = (schedule) => ({
  subjectIds: new Set(schedule.subjects.map((item) => item.id)),
  teacherIds: new Set(schedule.teachers.map((item) => item.id)),
  linkIds: new Set(schedule.links.map((item) => item.id)),
  gradientIds: new Set(schedule.gradients.map((item) => item.id)),
});

const compactLessonRefs = (lesson, { subjectIds, teacherIds, linkIds, gradientIds }) => {
  if (!lesson) return null;
  if (lesson.subjectId && !subjectIds.has(lesson.subjectId)) {
    delete lesson.subjectId;
    lesson.subjectDeleted = true;
  }
  if (lesson.teacher && !teacherIds.has(lesson.teacher)) delete lesson.teacher;
  if (lesson.teachers) lesson.teachers = lesson.teachers.filter((id) => teacherIds.has(id));
  if (lesson.link && !linkIds.has(lesson.link)) delete lesson.link;
  if (lesson.links) lesson.links = lesson.links.filter((id) => linkIds.has(id));
  if (lesson.gradient && !gradientIds.has(lesson.gradient)) delete lesson.gradient;
  return lesson;
};

const compactRefs = (schedule) => {
  const ids = getScheduleRefIds(schedule);
  const { subjectIds, teacherIds, linkIds, gradientIds } = ids;

  schedule.subjects = schedule.subjects
    .filter((subject) => subjectIds.has(subject.id))
    .map((subject) => {
      const next = { ...subject };
      if (next.teacher && !teacherIds.has(next.teacher)) delete next.teacher;
      if (next.teachers) {
        next.teachers = next.teachers.filter((id) => teacherIds.has(id));
        if (next.teachers.length === 0) delete next.teachers;
      }
      if (next.link && !linkIds.has(next.link)) delete next.link;
      if (next.links) {
        next.links = next.links.filter((id) => linkIds.has(id));
        if (next.links.length === 0) delete next.links;
      }
      if (next.colorGradient && !gradientIds.has(next.colorGradient)) {
        delete next.colorGradient;
        if (next.typeColor === "gradient") delete next.typeColor;
      }
      return next;
    });

  schedule.schedule.forEach((day) => {
    for (const lessons of Object.values(day)) {
      for (const lesson of lessons) compactLessonRefs(lesson, ids);
    }
  });

  return schedule;
};

const sanitizeScheduleCore = (input, options = {}, metadata) => {
  if (!isPlainObject(input)) {
    throw new Error("invalid_shared_schedule");
  }

  const timing = {
    duration: Math.round(clampNumber(input.duration, 1, 600, 45)),
    breaks: sanitizeBreaks(input.breaks),
    start_time: cleanTime(input.start_time) || "08:30",
  };
  if (Array.isArray(input.slotDurations)) {
    timing.slotDurations = input.slotDurations.slice(0, MAX_LESSON_SLOTS)
      .map((value) => Math.round(clampNumber(value, 1, 600, timing.duration)));
    if (!buildScheduleSlots(timing.start_time, timing.duration, timing.breaks, timing.slotDurations).length) {
      throw new Error("invalid_shared_schedule");
    }
  }
  const scheduleGrid = sanitizeScheduleGrid(input.schedule, options, timing);

  if (metadata) {
    metadata.lessonRefsBeforeCompact = countLessons(scheduleGrid);
  }

  const schedule = {
    name: cleanString(input.name, LIMITS.name, "Imported schedule"),
    repeat: normalizeScheduleRepeat(input.repeat),
    ...timing,
    starting_week: cleanIsoDate(input.starting_week),
    subjects: Array.isArray(input.subjects)
      ? input.subjects.slice(0, LIMITS.subjects).map((item) => sanitizeSubject(item, options)).filter(Boolean)
      : [],
    teachers: options.shareTeachers === false || !Array.isArray(input.teachers)
      ? []
      : input.teachers.slice(0, LIMITS.teachers).map((teacher) => sanitizeTeacher(teacher, options.shareTeacherContacts !== false)).filter(Boolean),
    links: options.shareLinks === false || !Array.isArray(input.links)
      ? []
      : input.links.slice(0, LIMITS.links).map(sanitizeLink).filter(Boolean),
    gradients: options.shareGradients === false || !Array.isArray(input.gradients)
      ? []
      : input.gradients.slice(0, LIMITS.gradients).map(sanitizeGradient).filter(Boolean),
    schedule: scheduleGrid,
  };

  pushIfDefined(schedule, "reminder", normalizeReminder(input.reminder));
  pushIfDefined(schedule, "color", options.shareGradients === false ? undefined : cleanColor(input.color));
  pushIfDefined(schedule, "icon", cleanOptionalString(input.icon, LIMITS.icon));

  return compactRefs(schedule);
};

export const sanitizeSharedSchedule = (input, options = {}) => {
  return sanitizeScheduleCore(input, { ...options, shareTeacherContacts: false });
};

const assertImportShape = (input) => {
  if (!isPlainObject(input)) {
    throw new Error("invalid_shared_schedule");
  }

  if (!Array.isArray(input.schedule) || input.schedule.length > LIMITS.days) {
    throw new Error("invalid_shared_schedule");
  }

  const repeat = Number(input.repeat);
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > LIMITS.weeks) {
    throw new Error("invalid_shared_schedule");
  }

  if (!Array.isArray(input.subjects)) {
    throw new Error("invalid_shared_schedule");
  }
};

// Only a verified server response can bind a copy to an active file share.
// Raw imports, backups and subsequent exports omit these references.
const readSharedFileKeys = entity => Array.isArray(entity.sharedFileKeys)
  ? entity.sharedFileKeys.slice(0, MAX_ATTACHMENTS_PER_ENTITY).filter(validSharedFileKey)
  : undefined;

export const sanitizeSharedScheduleForPreview = (input, withSharedFiles = false) => {
  assertImportShape(input);
  return sanitizeScheduleCore(input, {
    shareTeacherContacts: false,
    projectFiles: withSharedFiles ? readSharedFileKeys : undefined,
  });
};

export const sanitizeImportedSchedule = (input, now = Date.now(), sharedFileCode) => {
  assertImportShape(input);
  if (input.planitBackupVersion !== undefined && input.planitBackupVersion !== 1) throw new Error('invalid_shared_schedule');

  const metadata = { lessonRefsBeforeCompact: 0 };
  const includeFiles = typeof sharedFileCode === "string" && /^[A-Z0-9]{26,32}$/.test(sharedFileCode)
    && input.planitBackupVersion === undefined;
  const sanitized = sanitizeScheduleCore(input, {
    projectFiles: includeFiles ? readSharedFileKeys : undefined,
    shareTeachers: true,
    shareLinks: true,
    shareNotes: true,
    shareGradients: true,
  }, metadata);

  const lessonCount = countLessons(sanitized.schedule);
  if (
    (input.planitBackupVersion !== 1 && sanitized.subjects.length === 0 && lessonCount === 0)
    || (metadata.lessonRefsBeforeCompact > 0 && lessonCount === 0)
  ) {
    throw new Error("invalid_shared_schedule");
  }

  const imported = {
    ...sanitized,
    ...(includeFiles && { sharedFileCode }),
    id: generateId(),
    isDeleted: false,
    version: 1,
    baseVersion: 1,
    lastModified: now,
    lastSynced: 0,
  };
  if (input.planitBackupVersion === 1) {
    addBackupFields(imported, input, now);
    const tasks = imported.tasks;
    const newIds = tasks.map(() => generateId());
    const byOriginalId = new Map(tasks.map((task, index) => [task.id, newIds[index]]));
    imported.tasks = tasks.map(({ nextTaskId, ...task }, index) => ({
      ...task, id: newIds[index],
      ...(byOriginalId.has(nextTaskId) && nextTaskId !== task.id ? { nextTaskId: byOriginalId.get(nextTaskId) } : {}),
    }));
  }
  return imported;
};

const indexBackupOccurrences = (schedule, date) => {
  const bySubject = new Map();
  for (const occurrence of buildTaskLessonOptions(schedule, { from: date, horizonDays: 1, includePast: true })) {
    const { subjectId, seriesId, timeInfo } = occurrence;
    if (!bySubject.has(subjectId)) bySubject.set(subjectId, { series: new Map(), times: new Map() });
    const { series, times } = bySubject.get(subjectId);
    const time = `${timeInfo.start}-${timeInfo.end}`;
    times.set(time, times.has(time) ? null : occurrence);
    if (seriesId) series.set(seriesId, series.has(seriesId) ? null : occurrence);
  }
  return bySubject;
};

const sanitizeBackupTasks = (tasks, schedule, now, source, projectFiles) => {
  if (!Array.isArray(tasks) || !tasks.length) return [];

  const subjectIds = new Set(schedule.subjects.map(subject => subject.id));
  const linkIds = new Set(schedule.links.map(link => link.id));
  const oneTimeDates = new Set(schedule.dateLessons?.map(entry => entry.date));
  const resolveOneTime = oneTimeDates.size ? createLessonRefResolver({ ...schedule, id: source.id }) : null;
  const weekKeys = getScheduleWeekNumbers(source.repeat).map(week => `week${week}`);
  const resolveSourceOccurrence = createLessonRefResolver({
    ...source,
    subjects: [],
    dateLessons: schedule.dateLessons,
    schedule: source.schedule.map(day => Object.fromEntries(weekKeys.flatMap(weekKey => (
      Array.isArray(day?.[weekKey]) ? [[weekKey, day[weekKey].slice(0, LIMITS.lessonsPerWeek)]] : []
    )))),
  });
  const occurrencesByDate = new Map();

  return tasks.slice(0, 5000).flatMap(task => {
    if (!isPlainObject(task) || task.isDeleted || typeof task.text !== 'string') return [];
    const text = task.text.slice(0, 10000).replace(/\u0000/g, '').trim();
    if (!text) return [];
    const subjectId = subjectIds.has(task.subjectId) ? task.subjectId : null;
    const rawRef = normalizeLessonRef(task.lessonRef, source.id);
    const date = rawRef?.date && new Date(`${rawRef.date}T00:00:00`);
    let lessonRef = null;
    if (rawRef && rawRef.scheduleId === source.id && /^\d{4}-\d{2}-\d{2}$/.test(rawRef.date || '')
      && !Number.isNaN(date.getTime()) && getLocalISODate(date) === rawRef.date) {
      lessonRef = createTaskDateRef(schedule.id, date, subjectId);
      const { start, end } = task.lessonRef;
      if (task.lessonRef.lessonIndex == null && task.lessonRef.seriesId == null && typeof start === 'string' && TIME_RE.test(start)) {
        lessonRef.start = start;
        if (typeof end === 'string' && TIME_RE.test(end)) lessonRef.end = end;
      }
      // One-time days keep their indices, so even two occurrences of the same series stay distinct.
      const usePosition = rawRef.lessonIndex != null && oneTimeDates.has(rawRef.date);
      const occurrence = usePosition ? resolveOneTime(rawRef) : resolveSourceOccurrence(rawRef);
      if (usePosition) {
        if (occurrence?.lessonIndex === rawRef.lessonIndex) lessonRef = createLessonRefFromOccurrence(schedule, occurrence);
      } else if (occurrence) {
        if (!occurrencesByDate.has(rawRef.date)) {
          occurrencesByDate.set(rawRef.date, indexBackupOccurrences(schedule, date));
        }
        const candidates = occurrencesByDate.get(rawRef.date).get(occurrence.subjectId);
        const { seriesId, timeInfo } = occurrence;
        const match = seriesId ? candidates?.series.get(seriesId)
          : typeof timeInfo.end === 'string' ? candidates?.times.get(`${timeInfo.start}-${timeInfo.end}`) : null;
        if (match) lessonRef = createLessonRefFromOccurrence(schedule, match);
      }
    }
    const sharedFileKeys = projectFiles?.(task);
    return [{
      id: cleanId(task.id) || generateId(), text, subjectId,
      ...(sharedFileKeys?.length && { sharedFileKeys }),
      completed: task.completed === true,
      ...taskDetails(task),
      ...(task.completed && Number.isSafeInteger(task.completedAt) && task.completedAt > 0 && task.completedAt <= now
        ? { completedAt: task.completedAt } : {}),
      ...(task.completed && Number.isSafeInteger(task.completedDeadline) && task.completedDeadline > 0
        ? { completedDeadline: task.completedDeadline } : {}),
      ...(cleanId(task.nextTaskId) ? { nextTaskId: cleanId(task.nextTaskId) } : {}),
      createdAt: clampNumber(task.createdAt, 0, now, now),
      updatedAt: clampNumber(task.updatedAt, 0, now, now),
      links: (cleanIdArray(task.links, 20) || []).filter(id => linkIds.has(id)),
      ...(lessonRef ? { lessonRef } : {}),
    }];
  });
};

const addBackupFields = (schedule, source, now) => {
  schedule.taskAutoLinkMode = getTaskAutoLinkMode(source);
  pushIfDefined(schedule, "dateLessons", sanitizeDateLessons(source.dateLessons, schedule));
  schedule.tasks = sanitizeBackupTasks(source.tasks, schedule, now, source);
};

export const createScheduleBackup = (input, now = Date.now()) => {
  if (!isPlainObject(input) || !cleanId(input.id)) throw new Error('invalid_shared_schedule');
  const source = { ...input, schedule: input.schedule ?? [], subjects: input.subjects ?? [] };
  assertImportShape(source);
  const schedule = { ...sanitizeScheduleCore(source), id: source.id, planitBackupVersion: 1 };
  addBackupFields(schedule, source, now);
  return schedule;
};

// One-time days keep empty places, which hold the positions of the other classes that day.
const sanitizeDateLessons = (entries, schedule, options = {}) => {
  if (!Array.isArray(entries)) return undefined;
  if (!entries.length) return [];
  const ids = getScheduleRefIds(schedule);
  return entries.slice(-MAX_ONE_TIME_DAYS).flatMap((entry) => {
    if (!isPlainObject(entry) || !Array.isArray(entry.lessons)
      || typeof entry.date !== "string" || cleanIsoDate(entry.date) !== entry.date) return [];
    const lessons = entry.lessons.slice(0, LIMITS.lessonsPerWeek)
      .map((lesson) => lesson ? compactLessonRefs(sanitizeLesson(lesson, options), ids) : null);
    return [{ date: entry.date, lessons }];
  });
};

// The Functions bundle uses the same calendar, slot and task calculations as the live view.
export {
  buildLessonTimes, buildScheduleSlots, calculateScheduleWeek, findScheduleTimingConflict,
  getScheduleDayIndex, isLessonTimeFull, materializeScheduleLessons, normalizeScheduleTiming,
} from "./scheduleTime";
export {
  applyLessonEdit, buildLessonRanges, getLessonSeriesContext, getLessonSeriesId, rangesOverlap,
} from "./lessonRecurrence";
export { deleteScheduleLesson } from "./scheduleDeletion";
export { reviewClass, reviewRename } from "./assistantClassPlan";
export { createLessonRefResolver };

// The live endpoint returns only this projection. Never send the source document to a follower.
export function projectLiveSchedule(source, id, includeTasks, projectFiles, includeTaskFiles = true) {
  const options = { shareLinks: false, shareNotes: false, projectFiles };
  const schedule = {
    ...sanitizeSharedSchedule(source, options),
    id,
  };
  pushIfDefined(schedule, "dateLessons", sanitizeDateLessons(source.dateLessons, schedule, options));
  delete schedule.reminder;
  for (const subject of schedule.subjects) delete subject.reminder;
  if (includeTasks) {
    const tasks = (source.tasks || []).filter(task => !task?.template);
    schedule.tasks = sanitizeBackupTasks(tasks, schedule, Date.now(), source, includeTaskFiles ? projectFiles : undefined).map(task => {
      const { reminderMinutes, actualMinutes, ...shared } = task;
      return shared;
    });
  }
  return schedule;
}
