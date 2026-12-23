import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Plus, Trash } from 'phosphor-react-native';
import { RADIUS, TYPE } from '../../../config/uiTokens';
import { useScheduleData } from '../../../context/ScheduleProvider';
import useAppTheme from '../../../hooks/useAppTheme';
import { t } from '../../../utils/i18n';
import { buildScheduleSlots, createScheduleTimingDraft, MAX_LESSON_SLOTS } from '../../../utils/scheduleTime';
import { completeRecognitionTimes, recognitionDurationIssue } from '../../../utils/scheduleRecognition';
import ScheduleTimeEditor from '../../ScheduleTimeEditor';
import AppButton from '../../ui/AppButton';
import AppTextInput from '../../ui/AppTextInput';
import IconButton from '../../ui/IconButton';

export default function RecognitionTiming({ draft, issues, needsDuration, onChange, onDone }) {
  const { lang } = useScheduleData();
  const { colors, mode } = useAppTheme();
  const [minutes, setMinutes] = useState('');
  const [template, setTemplate] = useState(null);
  const copy = key => t('recognition.' + key, lang);
  const updateSlots = slots => onChange({ ...draft, slots });
  const button = { themeColors: colors, variant: 'secondary', fullWidth: true };
  const text = [TYPE.body, { color: colors.textColor2 }];
  const surface = [styles.surface, { backgroundColor: colors.backgroundColor2 }];
  const input = [styles.input, { backgroundColor: colors.backgroundColor3, color: colors.textColor }];
  const durationIssue = needsDuration && recognitionDurationIssue(draft, Number(minutes));
  const allBlank = draft.slots.every(slot => !slot.start && !slot.end);

  if (template) {
    const proposed = buildScheduleSlots(template.start_time, template.duration, template.breaks, template.slotDurations);
    return <View style={styles.stack}>
      <Text style={text}>{copy('suggestion')}</Text>
      <ScheduleTimeEditor lang={lang} mode={mode} themeColors={colors} value={template} onChange={setTemplate} />
      <AppButton {...button} variant="primary" label={copy('use_bells')}
        disabled={!proposed?.length || proposed.length < draft.slots.length}
        onPress={() => { updateSlots(proposed); setTemplate(null); }} />
      <AppButton {...button} label={t('common.cancel', lang)} onPress={() => setTemplate(null)} />
    </View>;
  }

  const showTemplate = () => {
    const defaults = createScheduleTimingDraft();
    const count = Math.max(draft.slots.length, 1);
    setTemplate({ ...defaults, slotDurations: Array(count).fill(defaults.duration), breaks: Array(count - 1).fill(defaults.breaks[0]) });
  };
  const timeInput = (slot, field) => {
    const label = t('share.preview_slot', lang, { number: slot.number }) + ', ' + copy(field);
    return <AppTextInput accessibilityLabel={label} value={slot[field] || ''} maxLength={5}
      onChangeText={value => updateSlots(draft.slots.map(item => item === slot ? { ...slot, [field]: value } : item))}
      placeholder={copy('time_placeholder')} style={[input, styles.time]} />;
  };

  return <View style={styles.stack}>
    {needsDuration && <View style={surface}>
      <Text style={[TYPE.subtitle, { color: colors.textColor }]}>{copy('missing_ends')}</Text>
      <Text style={text}>{copy('duration_hint')}</Text>
      <AppTextInput value={minutes} onChangeText={value => setMinutes(value.replace(/[^0-9]/g, ''))}
        maxLength={3} keyboardType="number-pad" inputMode="numeric" accessibilityLabel={copy('duration')}
        placeholder={copy('duration')} style={input} />
      {!!minutes && !!durationIssue && <Text accessibilityRole="alert" style={{ color: colors.dangerColor }}>{copy(durationIssue)}</Text>}
      <AppButton {...button} variant="primary" disabled={!!durationIssue} label={copy('apply_duration')}
        onPress={() => { onChange(completeRecognitionTimes(draft, Number(minutes))); onDone(); }} />
    </View>}
    {!!draft.slots.length && <>
      <AppButton {...button} label={copy('template')} onPress={showTemplate} />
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
          {!allBlank && issues.has('slot' + index) &&
            <Text style={{ color: colors.dangerColor }}>{copy(issues.get('slot' + index))}</Text>}
        </View>)}
      </View>
      {draft.slots.length < MAX_LESSON_SLOTS && <AppButton {...button} icon={Plus} variant="ghost" label={copy('add_slot')}
        onPress={() => updateSlots([...draft.slots, { number: draft.slots.length + 1 }])} />}
      <AppButton {...button} variant={needsDuration ? 'secondary' : 'primary'} label={t('common.done', lang)} onPress={onDone} />
    </>}
  </View>;
}

const styles = StyleSheet.create({
  stack: { gap: 12 },
  surface: { gap: 10, padding: 14, borderRadius: RADIUS.card },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  column: { flex: 1, textAlign: 'center' },
  number: { width: 23, textAlign: 'center' },
  slot: { gap: 4 },
  input: { minHeight: 44, borderRadius: RADIUS.control, paddingHorizontal: 10, fontSize: 16 },
  time: { flex: 1, minWidth: 0, textAlign: 'center', fontVariant: ['tabular-nums'] },
});
