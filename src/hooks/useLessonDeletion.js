import { useCallback } from "react";
import { useAppDialog } from "../context/AppDialogContext";
import { useScheduleActions, useScheduleData } from "../context/ScheduleProvider";
import { deleteLocalAttachmentCaches } from "../services/attachmentService";
import { triggerHaptic } from "../utils/haptics";
import { t } from "../utils/i18n";
import { deleteScheduleLesson } from "../utils/scheduleDeletion";

// Confirms and deletes one class. A repeating class asks whether to remove this week only or the whole series.
export default function useLessonDeletion() {
  const { lang } = useScheduleData();
  const { setScheduleDraft } = useScheduleActions();
  const dialog = useAppDialog();

  return useCallback(async (lesson, dayIndex, weekNumber) => {
    const data = lesson?.data || {};
    const recurrenceWeeks = Array.isArray(data.recurrence?.weeks) ? data.recurrence.weeks : [];
    const isRepeating = !!data.recurrence?.id && recurrenceWeeks.length > 1;

    triggerHaptic("warning");
    let scope = null;
    if (isRepeating) {
      scope = await dialog.choose({
        title: t('common.warning', lang),
        message: t('schedule.lesson_editor.delete_series_confirm', lang),
        options: [
          { value: "occurrence", label: t('schedule.lesson_editor.delete_occurrence', lang) },
          { value: "series", label: t('schedule.lesson_editor.delete_series', lang), destructive: true },
        ],
      });
    } else if (await dialog.confirm({
      title: t('common.warning', lang),
      message: t('schedule.lesson_editor.delete_lesson_confirm', lang),
      confirmLabel: t('common.delete', lang),
      destructive: true,
    })) {
      scope = "occurrence";
    }
    if (!scope) return false;

    triggerHaptic("success");
    setScheduleDraft((prev) => deleteScheduleLesson(prev, dayIndex, `week${weekNumber}`, lesson.index, scope));
    // Removing one week of a series keeps the files the other weeks still use.
    if (scope === "series" || !isRepeating) {
      deleteLocalAttachmentCaches(data.attachments).catch(() => {});
    }
    return true;
  }, [dialog, lang, setScheduleDraft]);
}
