import {
  buildTaskLessonOptions, createLessonRefFromOccurrence, createTaskDateRef,
} from "./taskLessonLinking";
import { createDateAtTime } from "./scheduleTime";

export const PRIORITIES = ["low", "normal", "high"];
export const DIFFICULTIES = ["easy", "normal", "hard"];
export const REPEAT_DAYS = [0, 1, 7, 14];
export const REMINDER_MINUTES = [15, 60, 180, 1440, 2880];

const clean = (value, max) => typeof value === "string" ? value.replace(/\0/g, "").trim().slice(0, max) : "";

export function taskDetails(task) {
  const details = {};
  if (typeof task?.studyFrom === "string" && /^\d{4}-\d{2}-\d{2}$/.test(task.studyFrom)) details.studyFrom = task.studyFrom;
  if (PRIORITIES.includes(task?.priority)) details.priority = task.priority;
  if (DIFFICULTIES.includes(task?.difficulty)) details.difficulty = task.difficulty;
  for (const key of ["estimatedMinutes", "actualMinutes"]) {
    if (Number.isInteger(task?.[key]) && task[key] >= 0 && task[key] <= 99999) details[key] = task[key];
  }
  if (REPEAT_DAYS.includes(task?.repeatDays)) details.repeatDays = task.repeatDays;
  if (typeof task?.template === "boolean") details.template = task.template;
  if (typeof task?.category === "string") details.category = clean(task.category, 80);
  if (Array.isArray(task?.tags)) {
    details.tags = [...new Set(task.tags.map(tag => clean(tag, 40)).filter(Boolean))].slice(0, 20);
  }
  if (Array.isArray(task?.reminderMinutes)) {
    details.reminderMinutes = REMINDER_MINUTES.filter(value => task.reminderMinutes.includes(value));
  }
  if (Array.isArray(task?.subtasks)) {
    const ids = new Set();
    details.subtasks = task.subtasks.slice(0, 100).flatMap(item => {
      const id = clean(item?.id, 128);
      const title = clean(item?.title, 500);
      if (!id || !title || ids.has(id)) return [];
      ids.add(id);
      return [{ id, title, completed: item.completed === true }];
    });
  }
  return details;
}

export function savedTaskDetails(draft, isPremium = true, original) {
  const details = { ...draft };
  if (typeof draft.tags === "string") details.tags = draft.tags.split(",");
  for (const key of ["estimatedMinutes", "actualMinutes"]) {
    if (typeof draft[key] === "string") details[key] = Number(draft[key]);
  }
  const saved = taskDetails(details);
  if (isPremium) return saved;
  const basic = {};
  for (const key of ["priority", "estimatedMinutes", "subtasks"]) {
    if (key in saved) basic[key] = saved[key];
  }
  if (saved.reminderMinutes) {
    const existing = original?.id ? taskDetails(original).reminderMinutes || [] : [];
    basic.reminderMinutes = saved.reminderMinutes.length <= 1
      ? saved.reminderMinutes : saved.reminderMinutes.filter(value => existing.includes(value));
  }
  return basic;
}

export function templateDraft(task, isPremium = true) {
  const details = savedTaskDetails(task, isPremium);
  delete details.studyFrom;
  delete details.actualMinutes;
  delete details.template;
  if (details.subtasks) details.subtasks = details.subtasks.map(item => ({ ...item, completed: false }));
  return { ...details, text: task.text, subjectId: task.subjectId || null, links: task.links || [] };
}

export function nextTaskDate(schedule, task, now) {
  const occurrence = task.subjectId && buildTaskLessonOptions(schedule, {
    from: new Date(now), subjectId: task.subjectId, maxOccurrences: 1, includePast: false,
  })[0];
  if (occurrence) return createLessonRefFromOccurrence(schedule, occurrence);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  return createTaskDateRef(schedule.id, tomorrow, task.subjectId);
}

export function repeatTask(schedule, task, now, id) {
  const date = new Date(`${task.lessonRef?.date}T00:00:00`);
  if (Number.isNaN(date.getTime())) date.setTime(now);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + task.repeatDays);
  if (date < now) {
    // Skip missed occurrences without moving a weekly task to another weekday.
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const days = Math.round((today - date) / 86400000);
    date.setDate(date.getDate() + Math.ceil(days / task.repeatDays) * task.repeatDays);
  }
  const { seriesId, start } = task.lessonRef || {};
  const matchingClass = () => task.subjectId && (seriesId || start) && buildTaskLessonOptions(schedule, {
    from: date, subjectId: task.subjectId, horizonDays: 1,
  }).find(item => seriesId ? item.seriesId === seriesId : item.timeInfo.start === start);
  let match = matchingClass();
  // A late completion can land on today's date after the next class already began.
  const startsAt = match?.startAt || createDateAtTime(date, start);
  if (startsAt && startsAt.getTime() <= now) {
    date.setDate(date.getDate() + task.repeatDays);
    match = matchingClass();
  }
  const lessonRef = match ? createLessonRefFromOccurrence(schedule, match)
    : createTaskDateRef(schedule.id, date, task.subjectId);
  return {
    ...templateDraft(task), id, lessonRef, completed: false, createdAt: now, updatedAt: now,
  };
}
