import { useCallback } from 'react';
import { useScheduleActions } from '../context/ScheduleProvider';
import { deleteLocalAttachmentCaches, normalizeAttachmentDraftList, upsertAttachmentLibraryFiles } from '../services/attachmentService';
import { getTaskDeadline } from '../utils/taskViewFilter';
import { REPEAT_DAYS, repeatTask } from '../utils/taskDetails';
import { createTaskLessonRefresher, normalizeLessonRef, refreshTaskLessonRef, uniqueIds } from '../utils/taskLessonLinking';
import { withStartingWeekFallback } from '../utils/scheduleRecordMerge';
import { hasScheduleDataChanged } from '../utils/scheduleDataFingerprint';
import { getLiveScheduleView, isLiveOwnerTask, LIVE_OWN_FIELDS, setLiveOwnerTaskCompleted, withLiveOwnFields } from '../utils/liveScheduleData';

function taskEntry(scheduleId, task, previous) {
  const entry = { ...previous, ...task, links: uniqueIds(task.links) };
  const attachments = normalizeAttachmentDraftList(task.attachments);
  const lessonRef = normalizeLessonRef(task.lessonRef, scheduleId);
  if (attachments.length) entry.attachments = attachments;
  else delete entry.attachments;
  if (lessonRef) entry.lessonRef = lessonRef;
  else delete entry.lessonRef;
  return entry;
}

function currentTask(schedule, global, task) {
  const view = schedule.liveCache ? getLiveScheduleView(schedule) : schedule;
  return refreshTaskLessonRef(withStartingWeekFallback(view, global), task);
}

function preserveCompletedDeadline(entry, previous, global, source, destination = source) {
  let deadline = previous.completedDeadline;
  if (previous.completed && !Number.isFinite(deadline) && previous.lessonRef) {
    const due = getTaskDeadline(currentTask(source, global, previous));
    if (Number.isFinite(due) && due !== getTaskDeadline(currentTask(destination, global, entry))) {
      deadline = due;
    }
  }
  if (Number.isFinite(deadline)) entry.completedDeadline = deadline;
  else delete entry.completedDeadline;
}

// Completion is applied from the current task. Keep newer files and links unless the editor changed them too.
function applyTaskEdit(task, original, current, moving) {
  if (!original || !current || original === current) return task;
  const next = { ...task };
  for (const key of new Set([...Object.keys(original), ...Object.keys(current)])) {
    if (['updatedAt', 'completed', 'completedAt', 'completedDeadline', 'nextTaskId'].includes(key)) continue;
    if (!hasScheduleDataChanged(original[key], current[key])) continue;
    const canKeepCurrent = key === 'attachments' || (key === 'links' && !moving);
    if (!canKeepCurrent || hasScheduleDataChanged(original[key] || [], task[key] || [])) {
      throw new Error('task_changed');
    }
    if (current[key]) next[key] = current[key];
    else delete next[key];
  }
  return next;
}

function applyLinkEdits(schedule, original, links, selected) {
  if (!Array.isArray(links)) return schedule.links;
  if (!original) return links;
  if (selected.length) {
    const available = new Set((schedule.links || []).map(link => link.id));
    if (schedule.liveCode) schedule.liveCache?.links?.forEach(link => available.add(link.id));
    if (selected.some(id => !available.has(id) && original.some(link => link.id === id))) throw new Error('task_changed');
  }
  if (!hasScheduleDataChanged(original, links)) return schedule.links;
  const before = new Map(original.map(link => [link.id, link]));
  const current = new Map((schedule.links || []).map(link => [link.id, link]));
  for (const link of links) {
    const base = before.get(link.id);
    if (!hasScheduleDataChanged(base, link)) continue;
    if (hasScheduleDataChanged(base, current.get(link.id))) throw new Error('task_changed');
    current.set(link.id, link);
  }
  return [...current.values()];
}

// On a followed schedule an update sees the owner's timetable but changes only the follower's own tasks and links.
function updateSchedule(schedule, global, update) {
  if (!schedule.liveCode) return update(schedule, global);
  const own = { ...getLiveScheduleView(schedule), tasks: schedule.tasks || [], links: schedule.links };
  const next = update(own, global);
  if (next === own || Object.keys({ ...own, ...next })
    .some(key => !LIVE_OWN_FIELDS.includes(key) && next[key] !== own[key])) return schedule;
  return withLiveOwnFields(schedule, next);
}

function setCompletion(task, completed, schedule, global, now, isPremium, additions) {
  if (completed === (task.completed === true)) return task;
  const next = { ...task, completed, updatedAt: now };
  if (!completed) {
    delete next.completedAt;
    delete next.completedDeadline;
    return next;
  }
  next.completedAt = now;
  const timetable = withStartingWeekFallback(schedule, global);
  const source = refreshTaskLessonRef(timetable, task);
  const deadline = getTaskDeadline(source);
  if (Number.isFinite(deadline)) next.completedDeadline = deadline;
  if (isPremium && task.repeatDays && REPEAT_DAYS.includes(task.repeatDays) && !task.nextTaskId) {
    next.nextTaskId = require('../utils/idGenerator').generateId();
    additions.push(repeatTask(timetable, source, now, next.nextTaskId));
  }
  return next;
}

export default function useTaskActions({ isPremium = false } = {}) {
  const { setData } = useScheduleActions();
  const updateSchedules = useCallback((update) => {
    let saved;
    setData((previous) => {
      if (!previous) return previous;
      const schedules = previous.schedules.map(schedule => updateSchedule(schedule, previous.global, update));
      if (!schedules.some((schedule, index) => schedule !== previous.schedules[index])) return previous;
      saved = { ...previous, schedules };
      return saved;
    });
    return saved;
  }, [setData]);

  const saveTask = useCallback(({ scheduleId, task, originalTask, links, originalLinks, returnData = false }, previousScheduleId = null) => {
    if (!scheduleId || !task?.id) return false;
    let saved = false;

    // The destination and source change together when the class belongs to another schedule.
    setData((previous) => {
      if (!previous?.schedules.some(schedule => schedule.id === scheduleId && !schedule.isDeleted)) return previous;
      const source = previousScheduleId && previous.schedules.find(schedule => schedule.id === previousScheduleId && !schedule.isDeleted);
      const sourceTask = source?.tasks?.find(item => item?.id === task.id);
      if (previousScheduleId && !sourceTask) return previous;
      const completed = sourceTask ? sourceTask.completed === true : task.completed;
      const current = sourceTask && originalTask && sourceTask !== originalTask
        ? currentTask(source, previous.global, sourceTask) : sourceTask;
      const moving = previousScheduleId && previousScheduleId !== scheduleId;
      const edited = applyTaskEdit(task, originalTask, current, moving);
      saved = {
        ...previous,
        schedules: previous.schedules.map(schedule => {
          if (schedule.id === scheduleId) {
            const tasks = [...(schedule.tasks || [])];
            const index = tasks.findIndex(item => item?.id === task.id);
            if (moving && (index >= 0 || (schedule.liveCode && schedule.liveCache?.tasks?.some(item => item?.id === task.id)))) {
              throw new Error('task_changed');
            }
            const entry = taskEntry(scheduleId, { ...edited, completed }, tasks[index]);
            delete entry.fromLiveOwner;
            if (sourceTask) {
              if (sourceTask.completedAt) entry.completedAt = sourceTask.completedAt;
              else delete entry.completedAt;
              preserveCompletedDeadline(entry, sourceTask, previous.global, source, schedule);
              if (sourceTask.nextTaskId) entry.nextTaskId = sourceTask.nextTaskId;
            }
            if (index < 0) tasks.push(entry);
            else tasks[index] = entry;
            return { ...schedule, links: applyLinkEdits(schedule, originalLinks, links, entry.links), tasks };
          }
          if (schedule.id === previousScheduleId) {
            return { ...schedule, tasks: (schedule.tasks || []).filter(item => item?.id !== task.id) };
          }
          return schedule;
        }),
      };
      return saved;
    });
    return returnData ? saved : !!saved;
  }, [setData]);

  // Files the new or edited items refer to join the file library in the same change.
  const addTasks = useCallback((scheduleId, tasks, edits = [], classPlan, files = []) => {
    if (!scheduleId || !Array.isArray(tasks) || (!tasks.length && !edits.length && !classPlan)
      || tasks.some(task => !task?.id || !task.text?.trim())) return false;
    const ids = new Set(tasks.map(task => task.id));
    const changes = new Map(edits.map(edit => [edit.id, edit]));
    if (ids.size !== tasks.length || changes.size !== edits.length) return false;

    let added = false;
    const update = (schedule, global) => {
      if (schedule.id !== scheduleId || schedule.isDeleted) return schedule;
      let destination = schedule;
      if (classPlan) {
        if (schedule.liveCode) return schedule;
        const { original, next, rows } = classPlan;
        const current = withStartingWeekFallback(schedule, global);
        if (!rows.length || rows.some(row => row.blocked) || original.id !== schedule.id
          || ['schedule', 'subjects', 'tasks', 'starting_week', 'duration', 'start_time', 'breaks', 'slotDurations', 'repeat',
            'gradients', 'dateLessons'].some(key => current[key] !== original[key])) return schedule;
        destination = { ...schedule, schedule: next.schedule, subjects: next.subjects, tasks: next.tasks,
          ...(rows.some(row => row.operation !== 'attachToClass') && { assistantClassEditAt: Date.now() }),
          ...(next.gradients && { gradients: next.gradients }), ...(next.dateLessons && { dateLessons: next.dateLessons }) };
      }
      const existing = destination.tasks || [];
      if (existing.some(task => ids.has(task?.id))) return schedule;
      // A restored draft must not overwrite a newer change or recreate a deleted task.
      if (edits.some(edit => {
        const current = existing.find(task => task?.id === edit.id);
        return !current || current.isDeleted || current.updatedAt !== edit.previousUpdatedAt || !edit.text?.trim()
          || (edit.changes?.difficulty != null && !isPremium);
      })) return schedule;
      const repeated = [];
      const updated = existing.map(task => {
        const edit = changes.get(task?.id);
        if (!edit) return task;
        const entry = { ...task, text: edit.text, updatedAt: edit.updatedAt };
        if (edit.attachments) entry.attachments = edit.attachments;
        if (edit.changes) {
          const { priority, difficulty, estimatedMinutes, completed } = edit.changes;
          if (priority != null) entry.priority = priority;
          if (difficulty != null) entry.difficulty = difficulty;
          if (estimatedMinutes != null) entry.estimatedMinutes = estimatedMinutes;
          if (typeof completed === 'boolean') {
            return setCompletion(entry, completed, destination, global, edit.updatedAt, isPremium, repeated);
          }
        }
        if (edit.fields) {
          entry.lessonRef = normalizeLessonRef(edit.fields.lessonRef, scheduleId);
          preserveCompletedDeadline(entry, task, global, destination);
          entry.links = uniqueIds(edit.fields.links);
          if (edit.fields.subjectId) entry.subjectId = edit.fields.subjectId;
          else delete entry.subjectId;
        }
        return entry;
      });
      const entries = tasks.map(task => taskEntry(scheduleId, task));
      added = true;
      return { ...destination, tasks: [...updated, ...entries, ...repeated] };
    };
    setData((previous) => {
      if (!previous) return previous;
      added = false;
      const schedules = previous.schedules.map(schedule => updateSchedule(schedule, previous.global, update));
      if (!added) return previous;
      return { ...previous, schedules, ...(files.length && { global: { ...previous.global,
        fileLibrary: upsertAttachmentLibraryFiles(previous.global?.fileLibrary, files), lastModified: Date.now() } }) };
    });
    return added;
  }, [setData, isPremium]);

  const undoTaskBatch = useCallback((scheduleId, batch) => {
    if (!scheduleId || !batch?.length || batch.some(item => !item?.id || !Number.isFinite(item.updatedAt))) return false;
    const expected = new Map(batch.map(item => [item.id, item.updatedAt]));
    if (expected.size !== batch.length) return false;
    let removed = false;
    updateSchedules(schedule => {
      if (schedule.id !== scheduleId || schedule.isDeleted) return schedule;
      const matches = (schedule.tasks || []).filter(item => expected.has(item?.id));
      if (matches.length !== batch.length || matches.some(item => item.updatedAt !== expected.get(item.id)
        || item.completed || item.attachments?.length)) return schedule;
      removed = true;
      return { ...schedule, tasks: schedule.tasks.filter(item => !expected.has(item?.id)) };
    });
    return removed;
  }, [updateSchedules]);

  // The follower checks an owner's task only for themselves; the owner's copy never changes.
  const toggleOwnerTask = useCallback((scheduleId, taskId, now) => {
    setData((previous) => {
      if (!previous) return previous;
      let changed = false;
      const schedules = previous.schedules.map(schedule => {
        if (schedule.id !== scheduleId || !schedule.liveCode || schedule.isDeleted) return schedule;
        const view = getLiveScheduleView(schedule);
        const current = view.tasks.find(item => item?.id === taskId && isLiveOwnerTask(view, item));
        if (!current) return schedule;
        changed = true;
        const completed = current.completed !== true;
        const deadline = completed
          ? getTaskDeadline(refreshTaskLessonRef(withStartingWeekFallback(view, previous.global), current)) : null;
        return setLiveOwnerTaskCompleted(schedule, current, { completed, completedAt: now, completedDeadline: deadline });
      });
      return changed ? { ...previous, schedules } : previous;
    });
  }, [setData]);

  const toggleCompleted = useCallback(({ scheduleId, task }) => {
    if (!task?.id) return;
    const now = Date.now();
    if (task.fromLiveOwner) {
      toggleOwnerTask(scheduleId, task.id, now);
      return;
    }
    updateSchedules((schedule, global) => {
      if (schedule.id !== scheduleId || schedule.isDeleted) return schedule;
      const index = (schedule.tasks || []).findIndex(item => item?.id === task.id);
      if (index < 0) return schedule;
      const tasks = [...schedule.tasks];
      const current = tasks[index];
      tasks[index] = setCompletion(current, current.completed !== true, schedule, global, now, isPremium, tasks);
      return { ...schedule, tasks };
    });
  }, [updateSchedules, isPremium, toggleOwnerTask]);

  const editTasks = useCallback((entries, patch) => {
    if (!isPremium || !entries.length) return false;
    const targets = new Map();
    for (const { scheduleId, task } of entries) {
      if (!targets.has(scheduleId)) targets.set(scheduleId, new Map());
      targets.get(scheduleId).set(task.id, task.updatedAt);
    }
    let saved = false;
    setData(previous => {
      if (!previous) return previous;
      const now = Date.now();
      let updated = 0;
      const schedules = previous.schedules.map(schedule => {
        const versions = targets.get(schedule.id);
        if (!versions || schedule.isDeleted) return schedule;
        return updateSchedule(schedule, previous.global, (target, global) => {
          const timetable = withStartingWeekFallback(target, global);
          const refresh = createTaskLessonRefresher(timetable);
          const tasks = (target.tasks || []).map(task => {
            if (!versions.has(task?.id) || versions.get(task.id) !== task.updatedAt) return task;
            const changes = patch(timetable, refresh(task), now);
            if (!changes) return task;
            updated++;
            return { ...task, ...changes, updatedAt: now };
          });
          return { ...target, tasks };
        });
      });
      saved = updated === entries.length;
      return saved ? { ...previous, schedules } : previous;
    });
    return saved;
  }, [isPremium, setData]);

  const deleteTask = useCallback((scheduleId, task) => {
    if (!scheduleId || !task?.id) return;
    let removedTask;
    const saved = updateSchedules(schedule => {
      if (schedule.id !== scheduleId || schedule.isDeleted) return schedule;
      removedTask = schedule.tasks?.find(item => item?.id === task.id);
      if (!removedTask) return schedule;
      return { ...schedule, tasks: schedule.tasks.filter(item => item?.id !== task.id) };
    });
    const attachments = normalizeAttachmentDraftList(removedTask?.attachments)
      .filter(attachment => !attachment.fileId && !attachment.libraryId);
    if (attachments.length && saved) {
      deleteLocalAttachmentCaches(attachments, {
        schedules: saved.schedules, fileLibrary: saved.global?.fileLibrary,
      }).catch(() => {});
    }
  }, [updateSchedules]);

  return { saveTask, addTasks, undoTaskBatch, editTasks, toggleCompleted, deleteTask };
}
