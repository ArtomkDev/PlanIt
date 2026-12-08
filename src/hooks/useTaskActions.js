import { useCallback } from 'react';
import { useScheduleActions } from '../context/ScheduleProvider';
import { deleteLocalAttachmentCaches, normalizeAttachmentDraftList } from '../services/attachmentService';
import { normalizeLessonRef, uniqueIds } from '../utils/taskLessonLinking';

export default function useTaskActions() {
  const { setData } = useScheduleActions();
  const updateSchedules = useCallback((update) => {
    setData((previous) => {
      if (!previous) return previous;
      const schedules = previous.schedules.map(update);
      return schedules.some((schedule, index) => schedule !== previous.schedules[index])
        ? { ...previous, schedules } : previous;
    });
  }, [setData]);

  const saveTask = useCallback(({ scheduleId, task, links }, previousScheduleId = null) => {
    if (!scheduleId || !task?.id) return false;
    const attachments = normalizeAttachmentDraftList(task.attachments);
    const lessonRef = normalizeLessonRef(task.lessonRef, scheduleId);
    const draft = { ...task, links: uniqueIds(task.links), attachments, lessonRef };
    let saved = false;

    // The destination and source change together when the class belongs to another schedule.
    setData((previous) => {
      if (!previous?.schedules.some(schedule => schedule.id === scheduleId)) return previous;
      const sourceTask = previousScheduleId && previous.schedules.find(schedule => schedule.id === previousScheduleId)
        ?.tasks?.find(item => item?.id === task.id);
      if (previousScheduleId && !sourceTask) return previous;
      saved = true;
      const completed = sourceTask ? sourceTask.completed === true : draft.completed;
      return {
        ...previous,
        schedules: previous.schedules.map(schedule => {
          if (schedule.id === scheduleId) {
            const tasks = [...(schedule.tasks || [])];
            const index = tasks.findIndex(item => item?.id === task.id);
            const entry = { ...tasks[index], ...draft, completed };
            if (!attachments.length) delete entry.attachments;
            if (!lessonRef) delete entry.lessonRef;
            if (index < 0) tasks.push(entry);
            else tasks[index] = entry;
            return { ...schedule, links: Array.isArray(links) ? links : schedule.links, tasks };
          }
          if (schedule.id === previousScheduleId) {
            return { ...schedule, tasks: (schedule.tasks || []).filter(item => item?.id !== task.id) };
          }
          return schedule;
        }),
      };
    });
    return saved;
  }, [setData]);

  const toggleCompleted = useCallback(({ scheduleId, task }) => {
    if (!task?.id) return;
    const now = Date.now();
    updateSchedules(schedule => {
      if (schedule.id !== scheduleId || !schedule.tasks?.some(item => item?.id === task.id)) return schedule;
      return {
        ...schedule,
        tasks: schedule.tasks.map(item => item?.id === task.id
          ? { ...item, completed: item.completed !== true, updatedAt: now } : item),
      };
    });
  }, [updateSchedules]);

  const deleteTask = useCallback((scheduleId, task) => {
    if (!scheduleId || !task?.id) return;
    let removedTask;
    updateSchedules(schedule => {
      if (schedule.id !== scheduleId) return schedule;
      removedTask = schedule.tasks?.find(item => item?.id === task.id);
      if (!removedTask) return schedule;
      return { ...schedule, tasks: schedule.tasks.filter(item => item?.id !== task.id) };
    });
    const attachments = normalizeAttachmentDraftList(removedTask?.attachments)
      .filter(attachment => !attachment.fileId && !attachment.libraryId);
    if (attachments.length) deleteLocalAttachmentCaches(attachments).catch(() => {});
  }, [updateSchedules]);

  return { saveTask, toggleCompleted, deleteTask };
}
