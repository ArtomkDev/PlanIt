import { t, getLocale } from './i18n';

import {
  buildLessonOccurrences,
  buildLessonTimes,
  buildScheduleSlots,
  calculateScheduleWeek,
  formatLocalDateKey as getLocalISODate,
  getLessonData,
  getLessonSubjectId,
  getScheduleDateLessons,
  getScheduleDayIndex,
  getScheduleDayLessons,
  getScheduleWeekNumbers,
  normalizeScheduleDate,
  parseCalendarDateInput,
  scheduleDayAtOffset,
} from "./scheduleTime";

export const TASK_AUTO_LINK_MODES = {
  OFF: "off",
  SELECTED: "selected",
  NEXT_SAME: "nextSame",
};

export const TASK_AUTO_LINK_MODE_VALUES = [
  TASK_AUTO_LINK_MODES.SELECTED,
  TASK_AUTO_LINK_MODES.NEXT_SAME,
];

const LEGACY_TASK_AUTO_LINK_MODES = {
  today: TASK_AUTO_LINK_MODES.SELECTED,
  next: TASK_AUTO_LINK_MODES.NEXT_SAME,
};

export const uniqueIds = (value) => (
  [...new Set((Array.isArray(value) ? value : [value]).filter(Boolean))]
);

export const getTaskAutoLinkMode = (schedule) => {
  const mode = schedule?.taskAutoLinkMode;
  if (mode === TASK_AUTO_LINK_MODES.OFF) return TASK_AUTO_LINK_MODES.SELECTED;
  if (TASK_AUTO_LINK_MODE_VALUES.includes(mode)) return mode;
  if (LEGACY_TASK_AUTO_LINK_MODES[mode]) return LEGACY_TASK_AUTO_LINK_MODES[mode];
  return TASK_AUTO_LINK_MODES.NEXT_SAME;
};

export { getLocalISODate };

const parseLocalDate = (value) => {
  if (!value) return null;
  const date = parseCalendarDateInput(value);
  if (Number.isNaN(date.getTime())) return null;
  date.setHours(0, 0, 0, 0);
  return date;
};

const getLessonContextSubjectId = (lesson) => (
  lesson?.subjectId
  || lesson?.data?.subjectId
  || getLessonSubjectId(lesson?.lesson)
  || getLessonSubjectId(lesson?.data)
  || getLessonSubjectId(lesson)
);

const getLessonContextData = (lesson) => (
  lesson?.data || getLessonData(lesson?.lesson) || getLessonData(lesson)
);

export const normalizeLessonRef = (value, fallbackScheduleId = null) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  const next = {};
  const scheduleId = value.scheduleId || fallbackScheduleId;
  if (scheduleId) next.scheduleId = String(scheduleId);
  if (value.subjectId) next.subjectId = String(value.subjectId);
  if (value.seriesId) next.seriesId = String(value.seriesId);
  if (value.date) next.date = String(value.date);
  if (value.weekKey) next.weekKey = String(value.weekKey);
  if (value.start) next.start = String(value.start);
  if (value.end) next.end = String(value.end);

  if (value.dayIndex !== undefined && value.dayIndex !== null) {
    const dayIndex = Number(value.dayIndex);
    if (Number.isInteger(dayIndex)) next.dayIndex = dayIndex;
  }

  if (value.lessonIndex !== undefined && value.lessonIndex !== null) {
    const lessonIndex = Number(value.lessonIndex);
    if (Number.isInteger(lessonIndex)) next.lessonIndex = lessonIndex;
  }

  const hasLessonDetails = Boolean(
    next.date
    || next.weekKey
    || next.start
    || next.end
    || next.dayIndex !== undefined
    || next.lessonIndex !== undefined
  );

  return next.scheduleId && hasLessonDetails ? next : null;
};

const matchesSeriesPosition = (schedule, ref, other, candidates) => {
  if (ref.seriesId !== other.seriesId) return false;
  if (ref.lessonIndex != null && ref.lessonIndex === other.lessonIndex) return true;
  // A one-time move can put two classes from the same series on one date.
  const lessons = getScheduleDayLessons(schedule, ref.date);
  if ((lessons[ref.lessonIndex] === null || lessons[other.lessonIndex] === null)
    && getScheduleDateLessons(schedule, ref.date)) return false;
  if (lessons.filter(lesson => lesson?.recurrence?.id === ref.seriesId).length <= 1) return true;
  if (ref.lessonIndex != null && other.lessonIndex != null) return false;
  if (!ref.start || ref.start !== (other.start || other.timeInfo?.start)) return false;
  const occurrences = candidates || buildDayOccurrences(schedule, ref.date);
  return occurrences.filter(item => item.seriesId === ref.seriesId && item.timeInfo.start === ref.start).length === 1;
};

export const areLessonRefsSame = (left, right, schedule) => {
  const leftRef = normalizeLessonRef(left);
  const rightRef = normalizeLessonRef(right);
  if (!leftRef || !rightRef) return false;

  return (
    leftRef.scheduleId === rightRef.scheduleId
    && leftRef.date === rightRef.date
    && leftRef.weekKey === rightRef.weekKey
    && (leftRef.seriesId && rightRef.seriesId
      ? matchesSeriesPosition(schedule, leftRef, rightRef)
      : Number(leftRef.lessonIndex) === Number(rightRef.lessonIndex))
  );
};

export const formatLessonRefDate = (lessonRef, lang = "en") => {
  const ref = normalizeLessonRef(lessonRef);
  if (!ref?.date) return "";

  const parsed = new Date(`${ref.date}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return ref.date;

  // "22 листопада" reads naturally; the short form gives "22 лист.".
  return parsed.toLocaleDateString(getLocale(lang), {
    day: "numeric",
    month: "long",
  });
};

export const formatLessonRefLabel = (lessonRef, lang, clock) => {
  const ref = normalizeLessonRef(lessonRef);
  if (!ref) return "";

  const parts = [];
  const dateLabel = formatLessonRefDate(ref, lang);
  if (dateLabel) parts.push(dateLabel);
  else if (ref.weekKey) parts.push(ref.weekKey);

  if (ref.start || ref.end) {
    parts.push(clock.range(ref.start, ref.end));
  }

  return parts.filter(Boolean).join(" · ");
};

export const formatOccurrenceDayLabel = (dateInput, lang = "en", todayInput = new Date()) => {
  const date = parseLocalDate(dateInput);
  if (!date) return "";

  const today = parseLocalDate(todayInput);
  const diffDays = today
    ? Math.round((date.getTime() - today.getTime()) / (24 * 60 * 60 * 1000))
    : null;

  if (diffDays === 0) return t("common.today", lang);
  if (diffDays === 1) return t("common.tomorrow", lang);
  if (diffDays === -1) return t("common.yesterday", lang);

  return date.toLocaleDateString(getLocale(lang), {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
};

export const createTaskDateRef = (scheduleId, date, subjectId = null) => normalizeLessonRef({
  scheduleId,
  subjectId,
  date: getLocalISODate(date || new Date()),
}, scheduleId);

export const createLessonRefForDate = (schedule, lesson, dateInput = new Date()) => {
  if (!schedule?.id || !lesson) return null;

  const dayIndex = getScheduleDayIndex(dateInput);
  const weekKey = `week${calculateScheduleWeek(schedule, dateInput)}`;
  const subjectId = getLessonContextSubjectId(lesson);

  return normalizeLessonRef({
    scheduleId: schedule.id,
    subjectId,
    seriesId: getLessonContextData(lesson)?.recurrence?.id,
    date: getLocalISODate(dateInput),
    dayIndex,
    weekKey,
    lessonIndex: Number.isInteger(lesson.index) ? lesson.index : null,
    start: lesson.timeInfo?.start,
    end: lesson.timeInfo?.end,
  }, schedule.id);
};

export const resolveLessonLinkIds = (schedule, lessonData = {}, subjectId = null) => {
  const subjects = Array.isArray(schedule?.subjects) ? schedule.subjects : [];
  const subject = subjects.find((item) => item?.id === subjectId) || null;
  const hasLocalLinks = lessonData?.links !== undefined;
  const subjectLinkIds = uniqueIds([
    ...(Array.isArray(subject?.links) ? subject.links : []),
    subject?.link,
  ]);
  const rawLinkIds = hasLocalLinks
    ? lessonData.links
    : uniqueIds([
      lessonData?.link,
      ...subjectLinkIds,
    ]);
  const availableLinkIds = new Set((Array.isArray(schedule?.links) ? schedule.links : [])
    .map((link) => link?.id)
    .filter(Boolean));

  return uniqueIds(rawLinkIds).filter((id) => availableLinkIds.has(id));
};

export const createLessonRefFromOccurrence = (schedule, occurrence) => {
  if (!schedule?.id || !occurrence) return null;

  return normalizeLessonRef({
    scheduleId: schedule.id,
    subjectId: occurrence.subjectId,
    seriesId: occurrence.seriesId,
    date: getLocalISODate(occurrence.date),
    dayIndex: occurrence.dayIndex,
    weekKey: occurrence.weekKey,
    lessonIndex: occurrence.lessonIndex,
    start: occurrence.timeInfo?.start,
    end: occurrence.timeInfo?.end,
  }, schedule.id);
};

export const createTaskDraftFromOccurrence = (schedule, occurrence) => {
  if (!schedule?.id || !occurrence) return null;

  const lessonRef = createLessonRefFromOccurrence(schedule, occurrence);
  if (!lessonRef) return null;

  return {
    subjectId: occurrence.subjectId || null,
    lessonRef,
    linkIds: resolveLessonLinkIds(schedule, occurrence.lessonData || {}, occurrence.subjectId),
  };
};

export const buildTaskLessonOptions = (schedule, options = {}) => {
  if (!schedule?.id || !Array.isArray(schedule.schedule)) return [];

  const {
    from = new Date(),
    horizonDays = 28,
    pastDays = 0,
    includePast = true,
    maxOccurrences = 120,
    subjectId: onlySubjectId,
  } = options;

  const limit = Number.isFinite(maxOccurrences) ? Math.trunc(maxOccurrences) : Number.POSITIVE_INFINITY;
  if (limit <= 0) return [];

  const startDate = includePast && pastDays > 0
    ? scheduleDayAtOffset(normalizeScheduleDate(from), -pastDays)
    : from;
  const days = Math.max(1, Number(horizonDays) + (includePast ? Number(pastDays) || 0 : 0));
  return buildLessonOccurrences(schedule, {
    from: startDate,
    horizonDays: days,
    maxOccurrences: limit,
    includePast,
    subjectId: onlySubjectId,
  });
};

const getOccurrenceRef = (schedule, lessonRef) => {
  const ref = normalizeLessonRef(lessonRef, schedule?.id);
  if (!schedule?.id || !ref?.date || ref.scheduleId !== schedule.id) return null;
  if (!ref.seriesId && ref.lessonIndex == null) return null;
  return ref;
};

const buildDayOccurrences = (schedule, date) => (
  buildTaskLessonOptions(schedule, {
    from: date,
    horizonDays: 1,
    includePast: true,
    maxOccurrences: Number.POSITIVE_INFINITY,
  })
);

const matchesOccurrencePosition = (schedule, ref, occurrence, candidates) => {
  if (ref.dayIndex !== undefined && occurrence.dayIndex !== ref.dayIndex) return false;
  // Moving the cycle start can change the week number for the same series on the same date.
  if (ref.seriesId) return matchesSeriesPosition(schedule, ref, occurrence, candidates);
  return occurrence.lessonIndex === ref.lessonIndex
    && (!ref.weekKey || occurrence.weekKey === ref.weekKey)
    && (!ref.subjectId || occurrence.subjectId === ref.subjectId);
};

export const resolveOccurrenceFromLessonRef = (schedule, lessonRef) => {
  const ref = getOccurrenceRef(schedule, lessonRef);
  if (!ref) return null;
  const date = parseLocalDate(ref.date);
  if (!date) return null;

  const day = buildDayOccurrences(schedule, date);
  return day.find(item => matchesOccurrencePosition(schedule, ref, item, day)) || null;
};

export const createLessonRefResolver = (schedule) => {
  const occurrencesByDate = new Map();
  return (lessonRef) => {
    const ref = getOccurrenceRef(schedule, lessonRef);
    if (!ref) return null;
    const date = parseLocalDate(ref.date);
    if (!date) return null;
    const dateKey = getLocalISODate(date);

    if (!occurrencesByDate.has(dateKey)) {
      const bySeriesId = new Map();
      const byLessonIndex = new Map();
      for (const occurrence of buildDayOccurrences(schedule, date)) {
        if (occurrence.seriesId) {
          if (!bySeriesId.has(occurrence.seriesId)) bySeriesId.set(occurrence.seriesId, []);
          bySeriesId.get(occurrence.seriesId).push(occurrence);
        }
        byLessonIndex.set(occurrence.lessonIndex, occurrence);
      }
      occurrencesByDate.set(dateKey, { bySeriesId, byLessonIndex });
    }

    const { bySeriesId, byLessonIndex } = occurrencesByDate.get(dateKey);
    const indexed = byLessonIndex.get(ref.lessonIndex);
    if (ref.seriesId && indexed?.seriesId !== ref.seriesId) {
      const series = bySeriesId.get(ref.seriesId);
      return series?.find(item => matchesOccurrencePosition(schedule, ref, item, series)) || null;
    }
    return indexed && matchesOccurrencePosition(schedule, ref, indexed) ? indexed : null;
  };
};

export const replaceTaskLessonRef = (task, previous, lessonRef) => {
  const updated = { ...task };
  if (lessonRef) updated.lessonRef = { ...task.lessonRef, ...lessonRef };
  else delete updated.lessonRef;
  if (task.completed && !Number.isFinite(task.completedDeadline)) {
    updated.completedDeadline = previous.startAt.getTime();
  }
  return updated;
};

export const detachRemovedDateLessons = (before, after, dates, expiredDates) => {
  if (before === after || !Array.isArray(after.tasks) || !after.tasks.length) return after;
  const affected = new Map();
  for (const date of dates) {
    const remaining = getScheduleDateLessons(after, date);
    if (!remaining || getScheduleDayLessons(before, date).some((lesson, index) => lesson && !remaining[index])) {
      affected.set(date, remaining);
    }
  }
  if (!affected.size && !expiredDates?.size) return after;

  const resolveBefore = createLessonRefResolver(before);
  const resolveAfter = createLessonRefResolver(after);
  const tasks = after.tasks.map(task => {
    const ref = task?.lessonRef;
    const expired = expiredDates?.has(ref?.date);
    if (!expired && !affected.has(ref?.date)) return task;
    const previous = resolveBefore(ref);
    if (!previous) return task;
    const remaining = affected.get(ref.date);
    if (remaining) {
      // One-time deletions leave an empty position. Other positions may have been edited.
      if (remaining[previous.lessonIndex]) return task;
    } else {
      const restored = resolveAfter(ref);
      if (restored && (!previous.seriesId || matchesSeriesPosition(before, previous, restored))) {
        const sameStart = previous.startAt.getTime() === restored.startAt.getTime();
        if (sameStart && (!expired || previous.timeInfo.end === restored.timeInfo.end)) {
          return updateTaskLessonRef(after, task, restored);
        }
        if (!expired) return replaceTaskLessonRef(task, previous, createLessonRefFromOccurrence(after, restored));
      }
    }
    const detached = replaceTaskLessonRef(task, previous, null);
    // Automatic cleanup must keep the actual deadline even after the exception disappears.
    if (expired) detached.lessonRef = {
      ...createTaskDateRef(after.id, previous.date, previous.subjectId),
      start: previous.timeInfo.start,
      end: previous.timeInfo.end,
    };
    return detached;
  });
  return tasks.some((task, index) => task !== after.tasks[index]) ? { ...after, tasks } : after;
};

const updateTaskLessonRef = (schedule, task, occurrence) => {
  if (!occurrence) return task;
  const lessonRef = { ...task.lessonRef, ...createLessonRefFromOccurrence(schedule, occurrence) };
  return Object.keys(lessonRef).every(key => lessonRef[key] === task.lessonRef[key])
    ? task : { ...task, lessonRef };
};

export const refreshTaskLessonRef = (schedule, task) => (
  updateTaskLessonRef(schedule, task, resolveOccurrenceFromLessonRef(schedule, task?.lessonRef))
);

export const createTaskLessonRefresher = (schedule) => {
  const resolve = createLessonRefResolver(schedule);
  return task => updateTaskLessonRef(schedule, task, resolve(task?.lessonRef));
};

export const refreshScheduleTaskRefs = (schedule) => {
  if (!Array.isArray(schedule?.tasks)) return schedule;
  const tasks = schedule.tasks.map(createTaskLessonRefresher(schedule));
  return tasks.every((task, index) => task === schedule.tasks[index]) ? schedule : { ...schedule, tasks };
};

export const resolveOccurrenceFromLessonContext = (schedule, lesson, dateInput = new Date()) => {
  if (!schedule?.id || !lesson) return null;
  if (lesson.startAt && lesson.date && lesson.lessonIndex !== undefined) return lesson;

  const lessonRef = createLessonRefForDate(schedule, lesson, dateInput);
  return resolveOccurrenceFromLessonRef(schedule, lessonRef);
};

const getLessonGroupSubjectId = (lessonGroup) => (
  typeof lessonGroup === "string" ? lessonGroup : lessonGroup?.subjectId
);

export const buildScheduleLessonGroups = (schedule, onlySubjectId = null) => {
  if (!schedule?.id || !Array.isArray(schedule.schedule)) return [];

  const subjects = Array.isArray(schedule.subjects) ? schedule.subjects : [];
  const subjectById = new Map(subjects.map((subject) => [subject?.id, subject]).filter(([id]) => !!id));
  const groupsBySubject = new Map();
  const duration = Number(schedule.duration) || 45;
  const startTime = schedule.start_time || "08:30";
  const breaks = Array.isArray(schedule.breaks) ? schedule.breaks : [];

  const activeWeekKeys = getScheduleWeekNumbers(schedule.repeat).map((week) => `week${week}`);
  const subjectKey = onlySubjectId == null ? null : String(onlySubjectId);

  let slots;
  const addDay = (lessons, dayIndex, weekKey, date, recurringSubjects) => {
    if (!Array.isArray(lessons)) return;
    let lessonTimes;
    lessons.forEach((lesson, lessonIndex) => {
      const subjectId = getLessonSubjectId(lesson);
      if (!subjectId) return;
      const key = String(subjectId);
      if ((subjectKey !== null && key !== subjectKey) || recurringSubjects?.has(key)) return;

      slots ??= buildScheduleSlots(startTime, duration, breaks, schedule.slotDurations);
      lessonTimes ??= buildLessonTimes(startTime, duration, breaks, lessons, schedule.slotDurations, slots);
      const subject = subjectById.get(subjectId) || {};
      const lessonData = getLessonData(lesson);

      if (!groupsBySubject.has(key)) {
        groupsBySubject.set(key, {
          key: `${schedule.id}:${key}`,
          scheduleId: schedule.id,
          subjectId,
          subject,
          label: subject.name || subject.fullName || lessonData.name || "",
          fullName: subject.fullName || "",
          lessonType: lessonData.type || subject.type || "",
          occurrenceCount: 0,
          positions: [],
        });
      }

      const group = groupsBySubject.get(key);
      group.occurrenceCount += 1;
      group.positions.push({
        dayIndex,
        weekKey,
        lessonIndex,
        ...(date && { date }),
        lessonData,
        timeInfo: lessonTimes[lessonIndex] || {},
      });
    });
  };

  schedule.schedule.forEach((day, dayIndex) => {
    activeWeekKeys.forEach(weekKey => addDay(day?.[weekKey], dayIndex, weekKey));
  });

  if (Array.isArray(schedule.dateLessons) && schedule.dateLessons.length) {
    // One-time days can contain copies of every regular class alongside the new subjects.
    const recurringSubjects = new Set(groupsBySubject.keys());
    for (const entry of schedule.dateLessons) {
      const date = parseLocalDate(entry?.date);
      if (!date) continue;
      addDay(entry.lessons, getScheduleDayIndex(date), `week${calculateScheduleWeek(schedule, date)}`, entry.date, recurringSubjects);
    }
  }

  const groups = Array.from(groupsBySubject.values());
  return groups.length < 2 ? groups : groups.sort((left, right) => (
    (left.label || left.fullName || "").localeCompare(right.label || right.fullName || "")
  ));
};

export const buildScheduleGroupedLessonCatalogue = (schedules, options = {}) => {
  const selectedScheduleIds = uniqueIds(options.selectedScheduleIds);
  const selectedOrder = new Map(selectedScheduleIds.map((id, index) => [id, index]));

  const scheduleRecords = (Array.isArray(schedules) ? schedules : [])
    .filter((item) => item?.id)
    .map((item, originalIndex) => ({
      schedule: item,
      scheduleId: item.id,
      selected: selectedOrder.has(item.id),
      selectedIndex: selectedOrder.has(item.id) ? selectedOrder.get(item.id) : Number.POSITIVE_INFINITY,
      originalIndex,
      lessonGroups: buildScheduleLessonGroups(item),
    }))
    .sort((left, right) => {
      if (left.selected !== right.selected) return left.selected ? -1 : 1;
      if (left.selected && right.selected) return left.selectedIndex - right.selectedIndex;
      return left.originalIndex - right.originalIndex;
    });

  return [
    {
      key: "selected",
      selected: true,
      schedules: scheduleRecords.filter((record) => record.selected),
    },
    {
      key: "other",
      selected: false,
      schedules: scheduleRecords.filter((record) => !record.selected),
    },
  ].filter((section) => section.schedules.length > 0);
};

export const listLessonGroupOccurrences = (schedule, lessonGroup, options = {}) => {
  const subjectId = getLessonGroupSubjectId(lessonGroup);
  if (!schedule?.id || !subjectId) return [];

  const {
    date,
    from = new Date(),
    horizonDays = 90,
    pastDays = 14,
    includePast = true,
    maxOccurrences = 240,
  } = options;

  const dateFilter = parseLocalDate(date);
  return dateFilter
    ? buildTaskLessonOptions(schedule, {
      from: dateFilter,
      horizonDays: 1,
      includePast: true,
      maxOccurrences,
      subjectId,
    })
    : buildTaskLessonOptions(schedule, {
      from,
      horizonDays,
      pastDays,
      includePast,
      maxOccurrences,
      subjectId,
    });
};

export const findNextLessonGroupOccurrence = (schedule, lessonGroup, fromInput = new Date()) => (
  listLessonGroupOccurrences(schedule, lessonGroup, {
    from: fromInput,
    horizonDays: 180,
    pastDays: 0,
    includePast: false,
    maxOccurrences: 1,
  })[0] || null
);

export const findAutoLessonGroupOccurrence = (schedule, lessonGroup, now = new Date()) => {
  if (!schedule?.id || !lessonGroup?.subjectId) return null;
  if (getTaskAutoLinkMode(schedule) === TASK_AUTO_LINK_MODES.SELECTED) {
    const today = listLessonGroupOccurrences(schedule, lessonGroup, {
      date: now,
      maxOccurrences: Number.POSITIVE_INFINITY,
    });
    if (today.length) return today.find(item => (item.endAt || item.startAt) >= now) || today[0];
  }
  return findNextLessonGroupOccurrence(schedule, lessonGroup, now);
};

export const findNextSameLessonOccurrence = (
  schedule,
  sourceLessonOrOccurrence,
  sourceDateInput = new Date(),
  nowInput = new Date(),
) => {
  if (!schedule?.id || !sourceLessonOrOccurrence) return null;

  const sourceOccurrence = resolveOccurrenceFromLessonContext(
    schedule,
    sourceLessonOrOccurrence,
    sourceDateInput,
  );
  const subjectId = sourceOccurrence?.subjectId || getLessonContextSubjectId(sourceLessonOrOccurrence);
  if (!subjectId) return null;

  const now = parseCalendarDateInput(nowInput);
  const safeNow = Number.isNaN(now.getTime()) ? new Date() : now;
  const sourceStart = sourceOccurrence?.startAt;
  const searchFrom = sourceStart?.getTime?.() > safeNow.getTime() ? sourceStart : safeNow;
  if (sourceOccurrence) return findNextLessonGroupOccurrence(schedule, subjectId, searchFrom);
  const sourceRef = createLessonRefForDate(schedule, sourceLessonOrOccurrence, sourceDateInput);
  return buildTaskLessonOptions(schedule, {
    from: searchFrom,
    horizonDays: 180,
    includePast: false,
    maxOccurrences: 2,
    subjectId,
  }).find(item => !areLessonRefsSame(sourceRef, createLessonRefFromOccurrence(schedule, item), schedule)) || null;
};

export const createTaskDraftFromLesson = (schedule, lesson, dateInput = new Date()) => {
  if (!schedule?.id || !lesson) return null;

  const occurrence = resolveOccurrenceFromLessonContext(schedule, lesson, dateInput);
  if (occurrence) return createTaskDraftFromOccurrence(schedule, occurrence);

  const subjectId = getLessonContextSubjectId(lesson);
  const lessonRef = createLessonRefForDate(schedule, lesson, dateInput);
  if (!lessonRef) return null;

  return {
    subjectId,
    lessonRef,
    linkIds: resolveLessonLinkIds(schedule, getLessonContextData(lesson), subjectId),
  };
};

export const createTaskDraftFromLessonContext = (
  schedule,
  lesson,
  dateInput = new Date(),
  // Subscriptions have no auto-link setting. Keep private tasks on the class the follower opened.
  mode = schedule?.liveCode ? TASK_AUTO_LINK_MODES.SELECTED : getTaskAutoLinkMode(schedule),
  nowInput = new Date(),
) => {
  if (!schedule?.id || !lesson) return null;

  const normalizedMode = getTaskAutoLinkMode({ taskAutoLinkMode: mode });
  const subjectId = getLessonContextSubjectId(lesson);
  const baseLinkIds = resolveLessonLinkIds(schedule, getLessonContextData(lesson), subjectId);

  const occurrence = normalizedMode === TASK_AUTO_LINK_MODES.NEXT_SAME
    ? findNextSameLessonOccurrence(schedule, lesson, dateInput, nowInput)
    : resolveOccurrenceFromLessonContext(schedule, lesson, dateInput);
  const occurrenceDraft = createTaskDraftFromOccurrence(schedule, occurrence);

  if (!occurrenceDraft?.lessonRef) {
    return {
      subjectId,
      linkIds: baseLinkIds,
    };
  }

  return {
    subjectId: occurrenceDraft.subjectId || subjectId,
    lessonRef: occurrenceDraft.lessonRef,
    linkIds: uniqueIds([...baseLinkIds, ...(occurrenceDraft.linkIds || [])]),
  };
};
