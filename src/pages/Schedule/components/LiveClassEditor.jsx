import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Check, Trash } from 'phosphor-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import AppButton from '../../../components/ui/AppButton';
import AppTextInput from '../../../components/ui/AppTextInput';
import BottomSheet, { SheetScrollView } from '../../../components/ui/BottomSheet';
import CloseButton from '../../../components/ui/CloseButton';
import SettingsGroup from '../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../components/ui/SettingsKit/SettingsRow';
import { getSafeBottomPadding } from '../../../config/layoutMetrics';
import { SHEET_HEADER, SURFACE, TYPE } from '../../../config/uiTokens';
import { useAppDialog } from '../../../context/AppDialogContext';
import { useTimeFormat } from '../../../context/TimeFormatContext';
import { getLocale, t } from '../../../utils/i18n';
import {
  addMinutes, buildLessonTimes, buildScheduleSlots, calculateScheduleWeek, extendScheduleSlots, formatLocalDateKey,
  getLessonSubjectId, getScheduleDateLessons, getScheduleDayIndex, getScheduleDayLessons, parseTimeToMinutes,
} from '../../../utils/scheduleTime';
import { timesOverlap } from '../../../utils/scheduleWeekGrid';
import ClassTimeFields from './ClassTimeFields';

const details = { room: 'common.room', building: 'common.building', type: 'common.class_type' };
const errorKeys = ['stale_version', 'protected_class', 'limit_reached', 'not_found', 'forbidden', 'invalid_class', 'app_check'];

function prepareDraft({ liveSchedule: source, date, lesson }) {
  const day = getScheduleDayLessons(source, date);
  const { start_time: start = '08:30', duration = 45, breaks = [], slotDurations } = source;
  const times = buildLessonTimes(start, duration, breaks, day, slotDurations);
  const occupied = times.filter((_, index) => day[index] && index !== lesson.index);
  let time = times[lesson.index] || lesson.customTime;
  if (!time) {
    const extended = extendScheduleSlots(source, lesson.slotNumber || day.length + 1);
    const slots = buildScheduleSlots(start, duration, extended.breaks, extended.slotDurations);
    time = slots.find(slot => slot.number === lesson.slotNumber)
      || slots.find(slot => !occupied.some(item => timesOverlap(item, slot))) || slots[0];
  }
  const initial = {
    subjectId: lesson.subjectId, startTime: time?.start || start, endTime: time?.end || addMinutes(start, duration),
  };
  for (const key of Object.keys(details)) initial[key] = String(day[lesson.index]?.[key] ?? '').trim();
  const target = {
    dayIndex: getScheduleDayIndex(date), week: calculateScheduleWeek(source, date),
    ...(getScheduleDateLessons(source, date) && { date: formatLocalDateKey(date) }),
    ...(Number.isInteger(lesson.index) && { index: lesson.index }),
  };
  // A double click can span a refresh that put another class in the first click's position.
  const replaced = target.index != null && (getLessonSubjectId(day[target.index]) !== lesson.subjectId
    || (lesson.timeInfo && (lesson.timeInfo.start !== initial.startTime || lesson.timeInfo.end !== initial.endTime)));
  return { initial, target, occupied, replaced };
}

export default function LiveClassEditor({ draft, schedule, themeColors, lang, onSubmit, onClose }) {
  const dialog = useAppDialog();
  const clock = useTimeFormat();
  const insets = useSafeAreaInsets();
  const [{ initial, target, occupied, replaced }] = useState(() => prepareDraft(draft));
  const [values, setValues] = useState(initial);
  const [pickerField, setPickerField] = useState(null);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const source = draft.liveSchedule;
  const editing = target.index != null;
  const subjects = source.subjects || [];
  const selected = subjects.find(subject => subject.id === values.subjectId);
  const [choosing, setChoosing] = useState(!editing);
  const stale = replaced || source.sourceVersion !== schedule.sourceVersion || error === 'stale_version';
  const blocked = stale || !subjects.length || error === 'not_found' || error === 'forbidden';
  // The role or revision can change while the delete confirmation is open.
  const canSubmit = useRef(false);
  useEffect(() => {
    canSubmit.current = !blocked;
    return () => { canSubmit.current = false; };
  }, [blocked]);
  const title = t(editing ? 'schedule.lesson_editor.edit' : 'schedule.lesson_editor.new_lesson', lang);
  const day = draft.date.toLocaleDateString(getLocale(lang), target.date
    ? { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' } : { weekday: 'long' });
  const scope = target.date ? t('schedule.live_edit.once', lang) : source.repeat > 1
    ? t('schedule.live_edit.cycle', lang, { week: target.week }) : t('schedule.lesson_editor.repeat_every_week', lang);
  const subtitle = [day, scope].join(' · ');

  const start = parseTimeToMinutes(values.startTime);
  const end = parseTimeToMinutes(values.endTime);
  const invalidTime = start == null || end == null || start >= end;
  const timeChanged = values.startTime !== initial.startTime || values.endTime !== initial.endTime;
  const overlap = !invalidTime && (!editing || timeChanged) && occupied.some(time =>
    timesOverlap(time, { start: values.startTime, end: values.endTime }));
  const changes = {};
  if (!editing || values.subjectId !== initial.subjectId) changes.subjectId = values.subjectId;
  if (!editing || timeChanged) {
    changes.startTime = values.startTime;
    changes.endTime = values.endTime;
  }
  for (const key of Object.keys(details)) {
    if (values[key].trim() !== initial[key]) changes[key] = values[key].trim();
  }
  const canSave = !!selected && !invalidTime && !overlap && Object.keys(changes).length > 0;
  const message = stale ? 'stale_version' : error || (!subjects.length && 'no_subjects');
  const change = (field, value) => {
    if (pending.current || blocked) return;
    setValues(previous => ({ ...previous, [field]: value }));
    setError(null);
  };
  const submit = async (remove = false) => {
    if (pending.current || blocked || (remove ? !editing : !canSave)) return;
    pending.current = true;
    try {
      if (remove && !await dialog.confirm({
        title: t('schedule.live_edit.delete', lang, {
          name: subjects.find(subject => subject.id === initial.subjectId)?.name || t('common.untitled', lang),
        }),
        message: [subtitle, clock.range(initial.startTime, initial.endTime)].join(' · '),
        confirmLabel: t('common.delete', lang),
        destructive: true,
      })) return;
      if (!canSubmit.current) return;
      setError(null);
      setSaving(true);
      await onSubmit(source, remove ? { ...target, action: 'deleteClass' } : {
        ...target, action: editing ? 'updateClass' : 'addClass', values: changes,
      });
      onClose();
    } catch (reason) {
      setError(errorKeys.includes(reason?.message) ? reason.message : 'failed');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  return <BottomSheet visible onClose={onClose} onRequestClose={saving ? () => {} : undefined}
    snapPoints={['90%']} maxWidth={SURFACE.dialogWidth.md} backgroundColor={themeColors.backgroundColor}
    handleColor={themeColors.textColor3} accessibilityLabel={title} closeAccessibilityLabel={t('common.close', lang)}
    header={<View style={[SHEET_HEADER.row, styles.header]}>
      <View style={styles.grow}>
        <Text accessibilityRole="header" style={[SHEET_HEADER.iosTitle, { color: themeColors.textColor }]}>{title}</Text>
        <Text style={[TYPE.body, { color: themeColors.textColor2 }]}>{subtitle}</Text>
      </View>
      <CloseButton themeColors={themeColors} onPress={onClose} disabled={saving} />
    </View>}>
    <SheetScrollView style={styles.grow} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <SettingsGroup themeColors={themeColors}>
        <SettingsRow label={t('common.subject', lang)} value={selected?.name} themeColors={themeColors}
          valuePosition="below" accessibilityState={{ expanded: choosing }} disabled={!subjects.length || saving || blocked}
          onPress={() => setChoosing(open => !open)} />
        {choosing && subjects.map(subject => {
          const checked = subject.id === selected?.id;
          return <SettingsRow key={subject.id} label={subject.name || t('common.untitled', lang)} themeColors={themeColors}
            accessibilityRole="radio" accessibilityState={{ checked }} showCaret={false} disabled={saving || blocked}
            rightContent={checked ? <Check size={22} color={themeColors.accentTextColor} /> : undefined}
            onPress={() => { change('subjectId', subject.id); setChoosing(false); }} />;
        })}
      </SettingsGroup>
      <SettingsGroup themeColors={themeColors}>
        {blocked ? <SettingsRow themeColors={themeColors} label={t('schedule.scope.time', lang)}
          value={clock.range(values.startTime, values.endTime)} /> : (
          <ClassTimeFields value={values} invalid={invalidTime || overlap} lang={lang} themeColors={themeColors}
            pickerField={pickerField} setPickerField={setPickerField} onChange={change} />
        )}
        {(invalidTime || overlap) && <Text accessibilityRole="alert" accessibilityLiveRegion="polite"
          style={[TYPE.body, styles.hint, { color: themeColors.dangerColor }]}>
          {t(invalidTime ? 'schedule.lesson_editor.invalid_time' : 'task_assistant.class_conflict', lang)}
        </Text>}
      </SettingsGroup>
      <SettingsGroup themeColors={themeColors}>
        {Object.entries(details).map(([field, label]) => <SettingsRow key={field} label={t(label, lang)} themeColors={themeColors}
          rightContent={<AppTextInput accessibilityLabel={t(label, lang)} value={values[field]}
            editable={!saving && !blocked} maxLength={80} placeholder={String(selected?.[field] ?? '')}
            style={styles.input} onChangeText={value => change(field, value)} />} />)}
      </SettingsGroup>
      {editing && <AppButton fullWidth variant="dangerSoft" icon={Trash} label={t('schedule.lesson_editor.delete_class', lang)}
        themeColors={themeColors} disabled={saving || blocked} onPress={() => submit(true)} />}
    </SheetScrollView>
    <View style={[styles.footer, { borderTopColor: themeColors.borderColor, paddingBottom: getSafeBottomPadding(insets.bottom, 16, 10) }]}>
      {!saving && !!message && <Text accessibilityRole="alert" accessibilityLiveRegion="polite"
        style={[TYPE.body, { color: themeColors.dangerColor }]}>
        {t(message === 'app_check' ? 'task_assistant.app_check' : `schedule.live_edit.${message}`, lang)}
      </Text>}
      {blocked && !saving ? <AppButton themeColors={themeColors} label={t('common.close', lang)} fullWidth onPress={onClose} />
        : <AppButton themeColors={themeColors} label={t(editing ? 'schedule.live_edit.save' : 'schedule.live_edit.add', lang)}
          fullWidth disabled={!canSave} loading={saving} onPress={() => submit()} />}
    </View>
  </BottomSheet>;
}

const styles = StyleSheet.create({
  header: { padding: 16 },
  grow: { flex: 1, minHeight: 0 },
  content: { paddingHorizontal: 16, paddingBottom: 16 },
  hint: { padding: 12 },
  input: { ...TYPE.body, width: 180, flexShrink: 1, textAlign: 'right', minHeight: 44 },
  footer: { gap: 12, padding: 16, borderTopWidth: StyleSheet.hairlineWidth },
});
