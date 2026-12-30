import { useMemo, useState } from 'react';
import { createUniversityContentSchedule } from '../../config/development/universityContentSchedule';
import { selectContentLanguage, useScreenshotFlags } from '../../config/development/screenshotMode';
import { formatLocalDateKey, normalizeScheduleTiming } from '../../utils/scheduleTime';

const apply = (update, previous) => typeof update === 'function' ? update(previous) : update;
const unavailable = () => { throw new Error('temporary_schedule'); };

// Keep edits for the current take. The provider's storage, reminders and widget still use the real session.
function createPreview(lang, date, settings, setEdits) {
  const schedule = createUniversityContentSchedule(date, lang);
  // Unmounting an active FocusUpdates cancels its scheduled alerts.
  const focus = settings.focus?.run ? { ...settings.focus, history: [], archive: [] } : null;
  const initial = {
    global: {
      ...settings, language: lang, currentScheduleId: schedule.id,
      weeklyPlan: null, focus, fileLibrary: [],
    },
    schedules: [schedule],
  };
  // Task actions read the result of their updater before React commits the next render.
  let current = initial;
  const setData = (update, { persistLocally } = {}) => {
    if (persistLocally) return unavailable();
    const next = apply(update, current);
    if (next === current || !next?.schedules?.length) return;
    current = next;
    setEdits({ initial, data: next });
    return current;
  };
  const setGlobalDraft = update => {
    const global = apply(update, current.global);
    if (!global || global === current.global) return;
    if (global.language && global.language !== lang) return selectContentLanguage(global.language);
    setData({ ...current, global });
  };
  const setScheduleDraft = update => setData(previous => ({
    ...previous,
    schedules: previous.schedules.map(item => item.id === previous.global.currentScheduleId
      ? normalizeScheduleTiming(apply(update, item)) : item),
  }));
  const addSchedule = (item, { select, persistLocally } = {}) => {
    if (persistLocally) return unavailable();
    setData({ ...current, schedules: [...current.schedules, item] });
    if (select) setGlobalDraft(global => ({ ...global, currentScheduleId: item.id }));
  };
  const removeSchedule = id => {
    const schedules = current.schedules.filter(item => item.id !== id);
    if (!schedules.length) return;
    const global = current.global.currentScheduleId === id
      ? { ...current.global, currentScheduleId: schedules[0].id } : current.global;
    setData({ ...current, schedules, global });
  };
  return {
    initial,
    actions: {
      getDraftData: () => current,
      setData, setScheduleDraft, setGlobalDraft, addSchedule, removeSchedule,
      resetApplication: unavailable, deleteGuestSchedules: unavailable, restoreSchedule: unavailable,
      followSchedule: unavailable, unfollowSchedule: unavailable, copyLiveSchedule: unavailable,
    },
  };
}

export default function useContentPreview({ dataValue, actionsValue, themeValue }) {
  const { language, frozenAt } = useScreenshotFlags();
  const ready = (dataValue.guest || dataValue.user) && dataValue.isDevicePrefsReady && !dataValue.isLoading;
  const lang = ready ? language : null;
  const day = lang && formatLocalDateKey(frozenAt ?? Date.now());
  const [edits, setEdits] = useState(null);
  // Changing the time within a day keeps the same tasks, subjects and in-progress edits.
  const preview = useMemo(() => lang && createPreview(lang, frozenAt ?? Date.now(), dataValue.global, setEdits),
    [lang, day, dataValue.user?.uid]);

  return useMemo(() => {
    if (!preview) return { dataValue, actionsValue, themeValue };
    const { global, schedules } = edits?.initial === preview.initial ? edits.data : preview.initial;
    const schedule = schedules.find(item => item.id === global.currentScheduleId) || schedules[0];
    const [mode, savedAccent] = global.theme;
    const theme = [mode, dataValue.accentPreview ?? savedAccent];
    return {
      dataValue: {
        ...dataValue, lang, schedule, schedules, savedAccent, deletedSchedules: [], publishedScheduleIds: undefined, contentPreview: true,
        global: { ...global, theme, currentScheduleId: schedule.id },
      },
      actionsValue: { ...actionsValue, ...preview.actions },
      themeValue: { ...themeValue, theme, savedAccent, blur: global.blur, lang },
    };
  }, [dataValue, actionsValue, themeValue, lang, preview, edits]);
}
