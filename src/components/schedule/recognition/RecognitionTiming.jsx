import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Plus, Trash } from 'phosphor-react-native';
import { RADIUS, TYPE } from '../../../config/uiTokens';
import { useScheduleData } from '../../../context/ScheduleProvider';
import { useTimeFormat } from '../../../context/TimeFormatContext';
import useAppTheme from '../../../hooks/useAppTheme';
import { t } from '../../../utils/i18n';
import { buildScheduleSlots, createScheduleTimingDraft, MAX_LESSON_SLOTS } from '../../../utils/scheduleTime';
import { completeRecognitionTimes, recognitionDurationIssue, recognitionSlotTiming } from '../../../utils/scheduleRecognition';
import ScheduleTimeEditor, { DURATION_PRESETS } from '../../ScheduleTimeEditor';
import AppButton from '../../ui/AppButton';
import AppTextInput from '../../ui/AppTextInput';
import IconButton from '../../ui/IconButton';

function timingTemplate(slots, firstStart) {
  if (slots.every(Boolean)) return recognitionSlotTiming(slots);
  const defaults = createScheduleTimingDraft();
  const count = slots.length;
  return {
    ...defaults, start_time: firstStart || defaults.start_time,
    slotDurations: Array(count).fill(defaults.duration), breaks: Array(count - 1).fill(defaults.breaks[0]),
  };
}

export default function RecognitionTiming({ draft, original, fromAI, issues, slots, rows, needsDuration, onChange, onDone }) {
  const { lang } = useScheduleData();
  const clock = useTimeFormat();
  const { colors, mode } = useAppTheme();
  const [minutes, setMinutes] = useState('');
  const allBlank = slots.length > 0 && draft.slots.every(slot => !slot.start && !slot.end);
  const [template, setTemplate] = useState(() => allBlank && !needsDuration ? timingTemplate(slots) : null);
  const [manual, setManual] = useState(() => !needsDuration || slots.some((slot, index) =>
    !slot && issues.get('slot' + index) !== 'missing_ends'));
  const copy = key => t('recognition.' + key, lang);
  const updateSlots = slots => onChange({ ...draft, slots });
  const button = { themeColors: colors, variant: 'secondary', fullWidth: true };
  const text = [TYPE.body, { color: colors.textColor2 }];
  const surface = [styles.surface, { backgroundColor: colors.backgroundColor2 }];
  const input = [styles.input, { backgroundColor: colors.backgroundColor3, color: colors.textColor }];
  const durationIssue = needsDuration && recognitionDurationIssue(draft, Number(minutes));
  const finish = next => {
    onChange(next);
    onDone(next);
  };
  const applyDuration = value => {
    const completed = completeRecognitionTimes(draft, Number(value));
    if (completed) finish(completed);
    else setMinutes(value);
  };

  if (template) {
    const proposed = buildScheduleSlots(template.start_time, template.duration, template.breaks, template.slotDurations);
    return <View style={styles.stack}>
      {slots.some(slot => !slot) && <Text style={text}>{copy('suggestion')}</Text>}
      <ScheduleTimeEditor lang={lang} mode={mode} themeColors={colors} value={template} onChange={setTemplate} />
      <AppButton {...button} variant="primary" label={copy('use_bells')}
        disabled={!proposed?.length || proposed.length < draft.slots.length}
        onPress={() => finish({ ...draft, slots: proposed })} />
      <AppButton {...button} label={t('common.cancel', lang)} onPress={() => setTemplate(null)} />
    </View>;
  }

  const timeInput = (slot, field) => {
    const label = t('share.preview_slot', lang, { number: slot.number }) + ', ' + copy(field);
    return <AppTextInput accessibilityLabel={label} value={slot[field] || ''} maxLength={5}
      onChangeText={value => updateSlots(draft.slots.map(item => item === slot ? { ...slot, [field]: value } : item))}
      placeholder={copy('time_placeholder')} style={[input, styles.time]} />;
  };

  const custom = rows.filter(row => !row.slot && !row.end);
  const firstProblem = draft.slots.findIndex((_, index) => issues.has('slot' + index) && issues.get('slot' + index) !== 'missing_ends');
  const hasRecognizedTime = (original || draft).slots.some(slot => slot.start || slot.end) || custom.some(row => row.start);
  const canRestore = original?.slots.some((slot, index) =>
    slot.start !== draft.slots[index]?.start || slot.end !== draft.slots[index]?.end);
  const describeTimes = values => values.filter(slot => slot.start).map(slot =>
    slot.end ? clock.range(slot.start, slot.end) : clock.time(slot.start)).join(' · ');
  const recognized = <View style={styles.slot}>
    <Text accessibilityRole="header" style={[TYPE.subtitle, { color: colors.textColor }]}>
      {copy(fromAI ? 'recognized_ai' : 'recognized')}
    </Text>
    <Text style={[TYPE.caption, { color: colors.textColor2 }]}>{copy(fromAI ? 'ai_warning' : 'verify')}</Text>
    {canRestore && <Text style={text}>{describeTimes(original.slots)}</Text>}
    {canRestore && <AppButton {...button} variant="ghost" label={copy('restore_times')}
      onPress={() => updateSlots([...original.slots, ...draft.slots.slice(original.slots.length)])} />}
  </View>;
  return <View style={styles.stack}>
    {firstProblem >= 0 && !allBlank && <Text accessibilityRole="alert" style={{ color: colors.dangerColor }}>
      {t('share.preview_slot', lang, { number: firstProblem + 1 }) + ' · ' + copy(issues.get('slot' + firstProblem))}
    </Text>}
    {needsDuration && <View style={surface}>
      <Text style={[TYPE.subtitle, { color: colors.textColor }]}>{copy('duration_hint')}</Text>
      <View style={styles.presets}>
        {DURATION_PRESETS.map(value => <AppButton key={value} themeColors={colors} variant="tinted"
          style={styles.preset} label={t('share.live_minutes', lang, { count: value })}
          onPress={() => applyDuration(String(value))} />)}
      </View>
      <AppTextInput value={minutes} onChangeText={value => setMinutes(value.replace(/[^0-9]/g, ''))}
        maxLength={3} keyboardType="number-pad" inputMode="numeric" accessibilityLabel={copy('duration')}
        returnKeyType="done" onSubmitEditing={() => applyDuration(minutes)}
        placeholder={copy('duration')} style={input} />
      {!!minutes && !!durationIssue && <Text accessibilityRole="alert" style={{ color: colors.dangerColor }}>{copy(durationIssue)}</Text>}
      <AppButton {...button} variant={minutes ? 'primary' : 'secondary'} disabled={!!durationIssue} label={copy('apply_duration')}
        onPress={() => applyDuration(minutes)} />
    </View>}
    {hasRecognizedTime && recognized}
    {!manual && !!slots.length ? <View style={surface}>
      <View style={styles.line}>
        <Text style={[TYPE.label, styles.flex, { color: colors.textColor }]}>
          {t('settings.schedule_editor.timing.slots', lang, { count: slots.length })}
        </Text>
        <AppButton {...button} fullWidth={false} variant="ghost" label={t('common.edit', lang)} onPress={() => setManual(true)} />
      </View>
      <Text style={text}>{describeTimes(draft.slots)}</Text>
    </View> : !!slots.length && <>
      <View style={surface}>
        <View style={styles.line}>
          <View style={styles.number} />
          <Text style={[styles.column, text]}>{t('settings.schedule_editor.timing.start', lang)}</Text>
          <Text style={[styles.column, text]}>{t('settings.schedule_editor.timing.end', lang)}</Text>
        </View>
        {draft.slots.map((slot, index) => <View key={slot.number} style={styles.slot}>
          <View style={styles.line}>
            <Text style={[styles.number, TYPE.label, { color: colors.textColor2 }]}>{slot.number}</Text>
            {timeInput(slot, 'start')}
            {timeInput(slot, 'end')}
            {index === draft.slots.length - 1 && !draft.lessons.some(row => row.slot === slot.number) &&
              <IconButton icon={Trash} themeColors={colors} iconColor={colors.dangerColor} accessibilityLabel={t('common.delete', lang)}
                onPress={() => updateSlots(draft.slots.slice(0, -1))} />}
          </View>
          {!allBlank && index !== firstProblem && issues.has('slot' + index) && issues.get('slot' + index) !== 'missing_ends' &&
            <Text style={{ color: colors.dangerColor }}>{copy(issues.get('slot' + index))}</Text>}
        </View>)}
      </View>
      <AppButton {...button} label={copy('template')} onPress={() => setTemplate(timingTemplate(slots, draft.slots[0]?.start))} />
      {draft.slots.length < MAX_LESSON_SLOTS && <AppButton {...button} icon={Plus} variant="ghost" label={copy('add_slot')}
        onPress={() => updateSlots([...draft.slots, { number: draft.slots.length + 1 }])} />}
      <AppButton {...button} variant={needsDuration ? 'secondary' : 'primary'} label={t('common.done', lang)} onPress={() => onDone(draft)} />
    </>}
    {!!custom.length && <View style={surface}>
      {custom.map(row => <View key={row.key} style={styles.slot}>
        <View style={styles.line}>
          <Text style={[styles.flex, text]}>{row.subject}</Text>
          <AppTextInput accessibilityLabel={[row.subject, copy('start')].join(', ')} value={row.start || ''} maxLength={5}
            onChangeText={start => onChange({ ...draft, lessons: draft.lessons.map(item => item === row ? { ...row, start } : item) })}
            placeholder={copy('time_placeholder')} style={[input, styles.time]} />
        </View>
        {['missing_time', 'start_format'].includes(issues.get(row.key)) &&
          <Text style={{ color: colors.dangerColor }}>{copy(issues.get(row.key))}</Text>}
      </View>)}
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  stack: { gap: 12 },
  surface: { gap: 10, padding: 14, borderRadius: RADIUS.card },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flex: { flex: 1 },
  presets: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  preset: { flexGrow: 1, flexBasis: '20%', minWidth: 54, paddingHorizontal: 3 },
  column: { flex: 1, textAlign: 'center' },
  number: { width: 23, textAlign: 'center' },
  slot: { gap: 4 },
  input: { minHeight: 44, borderRadius: RADIUS.control, paddingHorizontal: 10, fontSize: 16 },
  time: { flex: 1, minWidth: 0, textAlign: 'center', fontVariant: ['tabular-nums'] },
});
