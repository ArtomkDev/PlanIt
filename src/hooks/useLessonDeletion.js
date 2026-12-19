import { useCallback } from "react";
import { useAppDialog } from "../context/AppDialogContext";
import { useScheduleActions, useScheduleData } from "../context/ScheduleProvider";
import { deleteLocalAttachmentCaches } from "../services/attachmentService";
import { triggerHaptic } from "../utils/haptics";
import { t } from "../utils/i18n";
import { deleteScheduleLesson } from "../utils/scheduleDeletion";
import { getLessonSeriesContext } from '../utils/lessonRecurrence';
import { setOneTimeDay } from '../utils/oneTimeClasses';
import { getScheduleDateLessons } from '../utils/scheduleTime';

// Confirms and deletes one class. A repeating class asks whether to remove this week only or the whole series.
// On a date with one-time changes only that date's class is removed.
export default function useLessonDeletion() {
  const { lang, schedule } = useScheduleData();
  const { setScheduleDraft } = useScheduleActions();
  const dialog = useAppDialog();

  return useCallback(async (lesson, dayIndex, weekNumber, date) => {
    const data = lesson?.data || {};
    const name = schedule?.subjects?.find(subject => subject.id === lesson.subjectId)?.name || lesson.subjectName || '';
    const title = t('schedule.scope.delete_title', lang, { name });
    // Cycle grids show regular classes for real dates, so only a class taken from that date's list is one-time.
    if (date && lesson?.data && getScheduleDateLessons(schedule, date)?.[lesson.index] === lesson.data) {
      triggerHaptic("warning");
      if (!await dialog.confirm({
        title, message: t('schedule.scope.delete_hint', lang), confirmLabel: t('common.delete', lang), destructive: true,
      })) return false;
      triggerHaptic("success");
      // The emptied place keeps the positions of the other classes that tasks link to.
      setScheduleDraft((prev) => {
        const lessons = getScheduleDateLessons(prev, date);
        return lessons?.[lesson.index] === lesson.data
          ? setOneTimeDay(prev, date, lessons.map((item, index) => index === lesson.index ? null : item)) : prev;
      });
      return true;
    }
    const { selection } = getLessonSeriesContext(schedule, dayIndex, weekNumber, lesson.index);
    const recurrenceWeeks = selection.weeks;
    const isRepeating = recurrenceWeeks.length > 1;
    const message = `${t('schedule.scope.cycle_hint', lang)}\n\n${t('schedule.scope.delete_hint', lang)}`;

    triggerHaptic("warning");
    let scope = null;
    if (isRepeating) {
      scope = await dialog.choose({
        title,
        message,
        options: [
          { value: "occurrence", label: t('schedule.scope.delete_week', lang, { week: weekNumber }), destructive: true },
          { value: "series", label: t('schedule.scope.delete_series', lang, { weeks: recurrenceWeeks.join(', ') }), destructive: true },
        ],
      });
    } else if (await dialog.confirm({
      title,
      message,
      confirmLabel: t('schedule.scope.delete_week', lang, { week: weekNumber }),
      destructive: true,
    })) {
      scope = "occurrence";
    }
    if (!scope) return false;

    triggerHaptic("success");
    setScheduleDraft((prev) => deleteScheduleLesson(prev, dayIndex, `week${weekNumber}`, lesson.index, scope));
    // Removing one week of a series keeps the files the other weeks still use.
    // Library files (those with fileId/libraryId) are owned by fileLibrary and must not be evicted here.
    if (scope === "series" || !isRepeating) {
      const standaloneAttachments = (Array.isArray(data.attachments) ? data.attachments : [])
        .filter((attachment) => attachment && !attachment.fileId && !attachment.libraryId);
      if (standaloneAttachments.length > 0) {
        deleteLocalAttachmentCaches(standaloneAttachments).catch(() => {});
      }
    }
    return true;
  }, [dialog, lang, schedule, setScheduleDraft]);
}
