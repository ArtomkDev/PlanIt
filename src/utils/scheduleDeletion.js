import { deleteLessonRecurrence } from "./lessonRecurrence";
import { getScheduleDateLessons, materializeScheduleLessons } from "./scheduleTime";
import { detachRemovedDateLessons } from "./taskLessonLinking";

const removeIdFromList = (value, id) => {
  if (!Array.isArray(value)) return value;
  const next = value.filter((itemId) => itemId !== id);
  return next.length > 0 ? next : undefined;
};

const removeEntityReferencesFromLesson = (lesson, collection, id) => {
  if (!lesson) return lesson;
  if (typeof lesson !== "object") {
    return collection === "subjects" && String(lesson) === String(id)
      ? { subjectDeleted: true }
      : lesson;
  }

  const next = { ...lesson };

  if (collection === "subjects" && next.subjectId === id) {
    delete next.subjectId;
    next.subjectDeleted = true;
  }

  if (collection === "teachers" || collection === "links") {
    const legacyField = collection === "teachers" ? "teacher" : "link";
    const removedLegacy = next[legacyField] === id;
    if (removedLegacy) delete next[legacyField];
    // Only an absent class list inherits the subject's defaults.
    const ids = removeIdFromList(next[collection], id);
    if (ids) next[collection] = ids;
    else if (removedLegacy || Array.isArray(next[collection])) next[collection] = [];
    else delete next[collection];
  }

  if (collection === "gradients" && next.gradient === id) {
    delete next.gradient;
  }

  return next;
};

const removeEntityReferencesFromSubject = (subject, collection, id) => {
  if (!subject || typeof subject !== "object") return subject;

  const next = { ...subject };

  if (collection === "teachers") {
    if (next.teacher === id) delete next.teacher;
    const teachers = removeIdFromList(next.teachers, id);
    if (teachers) next.teachers = teachers;
    else delete next.teachers;
  }

  if (collection === "links") {
    if (next.link === id) delete next.link;
    const links = removeIdFromList(next.links, id);
    if (links) next.links = links;
    else delete next.links;
  }

  if (collection === "gradients" && next.colorGradient === id) {
    delete next.colorGradient;
    if (next.typeColor === "gradient") delete next.typeColor;
  }

  return next;
};

export const removeScheduleEntity = (schedule, collection, id) => {
  if (!schedule || !id || !["subjects", "teachers", "links", "gradients"].includes(collection)) {
    return schedule;
  }

  const next = {
    ...schedule,
    [collection]: Array.isArray(schedule[collection])
      ? schedule[collection].filter((item) => item?.id !== id)
      : [],
  };

  if (Array.isArray(schedule.schedule)) {
    next.schedule = schedule.schedule.map((day) => {
      if (!day || typeof day !== "object") return day;
      return Object.fromEntries(
        Object.entries(day).map(([weekKey, lessons]) => [
          weekKey,
          Array.isArray(lessons)
            ? lessons.map((lesson) => removeEntityReferencesFromLesson(lesson, collection, id))
            : lessons,
        ]),
      );
    });
  }

  if (Array.isArray(schedule.dateLessons)) {
    next.dateLessons = schedule.dateLessons.map((entry) => (Array.isArray(entry?.lessons) ? {
      ...entry, lessons: entry.lessons.map((lesson) => removeEntityReferencesFromLesson(lesson, collection, id)),
    } : entry));
  }

  if (Array.isArray(schedule.subjects)) {
    next.subjects = next.subjects.map((subject) => (
      removeEntityReferencesFromSubject(subject, collection, id)
    ));
  }

  if (Array.isArray(schedule.tasks)) {
    next.tasks = schedule.tasks.map((task) => {
      if (!task || typeof task !== "object") return task;

      let nextTask = task;

      if (collection === "subjects") {
        const subjectMatches = task.subjectId === id;
        const lessonSubjectMatches = task.lessonRef?.subjectId === id;
        if (subjectMatches || lessonSubjectMatches) {
          nextTask = { ...task };
          if (subjectMatches) nextTask.subjectId = null;
          if (lessonSubjectMatches) {
            nextTask.lessonRef = { ...task.lessonRef };
            delete nextTask.lessonRef.subjectId;
          }
        }
      }

      if (collection === "links") {
        const links = removeIdFromList(task.links, id);
        if (links !== task.links) {
          nextTask = { ...nextTask, links: links || [] };
        }
      }

      return nextTask;
    });
  }

  return next;
};

const getTaskLessonDayIndex = (lessonRef) => {
  if (
    lessonRef?.dayIndex !== undefined
    && lessonRef?.dayIndex !== null
    && Number.isInteger(Number(lessonRef.dayIndex))
  ) {
    return Number(lessonRef.dayIndex);
  }
  if (!lessonRef?.date) return null;

  const date = new Date(`${String(lessonRef.date).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  return (date.getDay() + 6) % 7;
};

const updateTaskAfterLessonDeletion = (task, schedule, dayIndex, weekKey, lessonIndex) => {
  const lessonRef = task?.lessonRef;
  if (!lessonRef || typeof lessonRef !== "object") return task;
  if (schedule.id && lessonRef.scheduleId && lessonRef.scheduleId !== schedule.id) return task;
  if (lessonRef.weekKey && lessonRef.weekKey !== weekKey) return task;

  const referenceDayIndex = getTaskLessonDayIndex(lessonRef);
  if (referenceDayIndex === null || referenceDayIndex !== dayIndex) return task;
  if (lessonRef.date && getScheduleDateLessons(schedule, lessonRef.date)) return task;

  const referenceIndex = Number(lessonRef.lessonIndex);
  if (!Number.isInteger(referenceIndex)) return task;

  if (referenceIndex === lessonIndex) {
    const next = { ...task };
    delete next.lessonRef;
    return next;
  }

  if (referenceIndex > lessonIndex) {
    return {
      ...task,
      lessonRef: {
        ...lessonRef,
        lessonIndex: referenceIndex - 1,
      },
    };
  }

  return task;
};

const findLessonAfterSlot = (schedule, slotCount) => {
  for (const [dayIndex, day] of schedule.schedule.entries()) {
    for (const [weekKey, lessons] of Object.entries(day || {})) {
      if (!/^week\d+$/.test(weekKey) || !Array.isArray(lessons)) continue;
      const lessonIndex = lessons.findIndex((lesson) => lesson?.timeMode === "slot" && lesson.slotNumber > slotCount);
      if (lessonIndex >= 0) return { dayIndex, weekKey, lessonIndex };
    }
  }
  return null;
};

// Deletes every class placed after slot `slotCount`, one occurrence at a time so series, overrides and task links stay consistent.
// Pass the schedule with the timing those classes were placed in, before its slots are removed.
export const deleteLessonsAfterSlot = (schedule, slotCount) => {
  if (!Array.isArray(schedule?.schedule)) return schedule;
  const countLessons = (source) => source.schedule.reduce((total, day) => total + Object.entries(day || {})
    .reduce((sum, [key, lessons]) => sum + (/^week\d+$/.test(key) && Array.isArray(lessons) ? lessons.length : 0), 0), 0);
  let next = schedule;
  // Restoring an override can bring back a class that was hidden behind the deleted one, so allow a second pass per class.
  for (let remaining = countLessons(schedule) * 2; remaining > 0; remaining -= 1) {
    const target = findLessonAfterSlot(next, slotCount);
    if (!target) break;
    next = deleteScheduleLesson(next, target.dayIndex, target.weekKey, target.lessonIndex, "occurrence");
  }
  if (!Array.isArray(next.dateLessons)) return next;
  const removedDates = new Set();
  const removed = lesson => lesson?.timeMode === "slot" && lesson.slotNumber > slotCount;
  const dateLessons = next.dateLessons.map(entry => {
    if (!Array.isArray(entry?.lessons) || !entry.lessons.some(removed)) return entry;
    removedDates.add(entry.date);
    // Keep empty positions so tasks on the same date keep their original indexes.
    return { ...entry, lessons: entry.lessons.map(lesson => removed(lesson) ? null : lesson) };
  });
  return removedDates.size ? detachRemovedDateLessons(next, { ...next, dateLessons }, removedDates) : next;
};

export const deleteScheduleLesson = (schedule, dayIndex, weekKey, lessonIndex, scope = "occurrence") => {
  const weekMatch = String(weekKey || "").match(/^week(\d+)$/);
  const recurringResult = weekMatch
    ? deleteLessonRecurrence(schedule, {
      dayIndex,
      weekNumber: Number(weekMatch[1]),
      lessonIndex,
      scope,
    })
    : null;
  if (recurringResult) return recurringResult;

  const lessons = schedule?.schedule?.[dayIndex]?.[weekKey];
  if (!Array.isArray(lessons) || !Number.isInteger(lessonIndex) || lessonIndex < 0 || lessonIndex >= lessons.length) {
    return schedule;
  }

  const nextLessons = materializeScheduleLessons(schedule, lessons).filter((_, index) => index !== lessonIndex);
  const nextGrid = [...schedule.schedule];
  nextGrid[dayIndex] = {
    ...nextGrid[dayIndex],
    [weekKey]: nextLessons,
  };

  const next = {
    ...schedule,
    schedule: nextGrid,
  };

  if (Array.isArray(schedule.tasks)) {
    next.tasks = schedule.tasks.map((task) => (
      updateTaskAfterLessonDeletion(task, schedule, dayIndex, weekKey, lessonIndex)
    ));
  }

  return next;
};
