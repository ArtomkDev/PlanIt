import { useCallback } from "react";
import { useAppDialog } from "../context/AppDialogContext";
import { useScheduleActions, useScheduleData } from "../context/ScheduleProvider";
import { deleteLocalAttachmentCaches, upsertAttachmentLibraryFiles } from "../services/attachmentService";
import { triggerHaptic } from "../utils/haptics";
import { t } from "../utils/i18n";
import { getLiveEditErrorKey } from "../utils/liveScheduleData";
import { deleteScheduleLesson } from "../utils/scheduleDeletion";
import { hasScheduleDataChanged } from "../utils/scheduleDataFingerprint";
import { isLessonDraftCurrent } from "../utils/scheduleLessonMove";
import { getLessonSeriesContext } from '../utils/lessonRecurrence';
import { setOneTimeDay } from '../utils/oneTimeClasses';
import { formatLocalDateKey, getLessonData, getLessonSubjectId, getScheduleDateLessons } from '../utils/scheduleTime';

// Confirms and deletes one class. A repeating class asks whether to remove this week only or the whole series.
// On a date with one-time changes only that date's class is removed.
export default function useLessonDeletion(onDeleted) {
  const { lang, schedule } = useScheduleData();
  const { setScheduleDraft, setGlobalDraft, editLiveClass } = useScheduleActions();
  const dialog = useAppDialog();

  return useCallback(async (lesson, dayIndex, weekNumber, date) => {
    const changed = () => {
      dialog.alert({ title: t('common.error', lang), message: t('schedule.scope.changed', lang) });
      return false;
    };
    const weekKey = `week${weekNumber}`;
    const oneTime = date && getScheduleDateLessons(schedule, date);
    const source = (oneTime || schedule?.schedule?.[dayIndex]?.[weekKey])?.[lesson?.index];
    if (!source || getLessonSubjectId(source) !== lesson.subjectId ||
        hasScheduleDataChanged(getLessonData(source), lesson.data || {})) return changed();
    const name = schedule?.subjects?.find(subject => subject.id === lesson.subjectId)?.name || lesson.subjectName || '';
    const title = t(schedule.liveCode ? 'schedule.live_edit.delete' : 'schedule.scope.delete_title', lang, { name });
    const series = oneTime ? null : getLessonSeriesContext(schedule, dayIndex, weekNumber, lesson.index);
    const recurrenceWeeks = series?.selection.weeks || [];
    const isRepeating = recurrenceWeeks.length > 1;
    const hint = t('schedule.scope.delete_hint', lang);
    const message = oneTime ? hint : `${t('schedule.scope.cycle_hint', lang)}\n\n${hint}`;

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
      confirmLabel: oneTime ? t('common.delete', lang) : t('schedule.scope.delete_week', lang, { week: weekNumber }),
      destructive: true,
    })) {
      scope = "occurrence";
    }
    if (!scope) return false;

    if (schedule.liveCode) {
      try {
        await editLiveClass(schedule, {
          action: 'deleteClass', dayIndex, week: weekNumber, index: lesson.index,
          ...(oneTime && { date: formatLocalDateKey(date) }),
          edit: { editScope: scope === 'series' ? 'series' : 'week' },
        });
      } catch (reason) {
        dialog.alert({ title: t('common.error', lang), message: t(getLiveEditErrorKey(reason), lang) });
        return false;
      }
      triggerHaptic("success");
      return true;
    }

    let before;
    const saved = setScheduleDraft((prev) => {
      // Sync may have replaced this position or another member of the series during confirmation.
      if (!isLessonDraftCurrent(schedule, prev)) return prev;
      const next = oneTime
        ? setOneTimeDay(prev, date, getScheduleDateLessons(prev, date).map((item, index) => index === lesson.index ? null : item))
        : deleteScheduleLesson(prev, dayIndex, weekKey, lesson.index, scope);
      if (next !== prev) before = prev;
      return next;
    });
    if (!before) return changed();
    triggerHaptic("success");
    if (saved?.schedules) {
      const removed = scope === "series" ? series.members.map(member => member.lesson) : [source];
      const attachments = removed.flatMap(item => Array.isArray(item?.attachments) ? item.attachments : []).filter(Boolean);
      const standalone = attachments.filter(file => !file.fileId && !file.libraryId);
      // Older schedules can hold the only copy of a local file directly on a class. Undo needs those bytes.
      const library = saved.global?.fileLibrary || [];
      const local = [];
      for (const file of standalone) {
        if (file.storageMode !== "local" || !file.id) continue;
        const sameFile = item => item?.id === file.id || (file.cacheKey && item?.cacheKey === file.cacheKey);
        if (!library.some(sameFile) && !local.some(sameFile)) local.push(file);
      }
      if (local.length) {
        setGlobalDraft(prev => ({ ...prev, fileLibrary: upsertAttachmentLibraryFiles(prev.fileLibrary, local) }));
      }
      const cached = standalone.filter(file => file.storageMode !== "local" && file.storagePath);
      if (cached.length && !oneTime && (scope === "series" || !isRepeating)) {
        deleteLocalAttachmentCaches(cached, {
          schedules: saved.schedules, fileLibrary: local.length ? [...library, ...local] : library,
        }).catch(() => {});
      }
      const after = saved.schedules.find(item => item.id === before.id);
      if (after && onDeleted) {
        const requiredFiles = attachments.flatMap(file => {
          const id = file.fileId || file.libraryId;
          if (id) return [{ id }];
          return file.storageMode === "local" && file.id ? [{ id: file.id, cacheKey: file.cacheKey }] : [];
        });
        onDeleted(before, { after, requiredFiles, text: t("schedule.scope.deleted", lang) });
      }
    }
    return true;
  }, [dialog, editLiveClass, lang, onDeleted, schedule, setGlobalDraft, setScheduleDraft]);
}
