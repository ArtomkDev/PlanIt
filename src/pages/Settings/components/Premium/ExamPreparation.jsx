import React, { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import CalendarSheet from '../../../../components/CalendarSheet/CalendarSheet';
import AppButton from '../../../../components/ui/AppButton';
import AppSwitch from '../../../../components/ui/AppSwitch';
import AppTextInput from '../../../../components/ui/AppTextInput';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import useTaskActions from '../../../../hooks/useTaskActions';
import SettingsScreenLayout from '../../../../layouts/SettingsScreenLayout';
import { examPreparation } from '../../../../utils/examPreparation';
import { getLocale, t } from '../../../../utils/i18n';
import { generateId } from '../../../../utils/idGenerator';
import { formatDurationLabel, getScheduleDisplayName } from '../../../../utils/scheduleDisplay';
import { normalizeScheduleDate } from '../../../../utils/scheduleTime';
import { createTaskDateRef } from '../../../../utils/taskLessonLinking';

export default function ExamPreparation({ schedules, themeColors, lang, onClose }) {
  const { addTasks } = useTaskActions();
  const saved = useRef(false);
  const [id, setId] = useState(schedules[0]?.id);
  const [subjectId, setSubject] = useState(null);
  const [date, setDate] = useState(() => {
    const day = normalizeScheduleDate();
    day.setDate(day.getDate() + 21);
    return day;
  });
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [time, setTime] = useState('45');
  const [buffer, setBuffer] = useState(true);
  const [error, setError] = useState(false);
  const schedule = schedules.find(item => item.id === id);
  const subjects = schedule?.subjects?.filter(item => !item.isDeleted) ?? [];
  const copy = (key, params) => t('weekly_planner.' + key, lang, params);
  const label = day => normalizeScheduleDate(day).toLocaleDateString(getLocale(lang), { day: 'numeric', month: 'short' });
  const settings = { date, topics: text.split('\n').map(line => line.trim()).filter(Boolean), minutes: Number(time), buffer };
  const stages = examPreparation(settings);
  const title = stage => stage.kind === 'study' ? stage.topic : copy(stage.kind, { topic: stage.topic });
  const valid = schedule && (!subjectId || subjects.some(subject => subject.id === subjectId)) && stages.length > 0;
  const submit = () => {
    if (saved.current || !valid) return;
    const now = Date.now();
    if (JSON.stringify(examPreparation(settings, now)) !== JSON.stringify(stages)) return setError(true);
    const tasks = stages.map(stage => ({
      id: generateId(), text: title(stage), subjectId, lessonRef: createTaskDateRef(id, stage.due, subjectId),
      studyFrom: stage.from, estimatedMinutes: stage.minutes, completed: false, createdAt: now, updatedAt: now,
    }));
    saved.current = addTasks(id, tasks);
    if (saved.current) onClose();
    else setError(true);
  };
  return <SettingsScreenLayout title={copy('exam')} contentContainerStyle={styles.form}>
    <SettingsGroup title={copy('exam_date')} themeColors={themeColors}>
      <SettingsRow themeColors={themeColors} label={label(date)} desc={copy('exam_range')} onPress={() => setOpen(true)} />
      <SettingsRow themeColors={themeColors} label={copy('buffer')} rightContent={<AppSwitch themeColors={themeColors}
        value={buffer} onValueChange={setBuffer} accessibilityLabel={copy('buffer')} />} />
    </SettingsGroup>
    <SettingsGroup themeColors={themeColors} title={t('common.schedule_name', lang)}>
      {schedules.map(item => <SettingsRow key={item.id} themeColors={themeColors} label={getScheduleDisplayName(item, lang)}
        accessibilityRole="radio" accessibilityState={{ checked: item.id === id }} value={item.id === id ? '✓' : ''}
        onPress={() => { setId(item.id); setSubject(null); }} />)}
    </SettingsGroup>
    {!!subjects.length && <SettingsGroup themeColors={themeColors}>
      {subjects.map(item => <SettingsRow key={item.id} themeColors={themeColors} label={item.name}
        accessibilityRole="radio" accessibilityState={{ checked: item.id === subjectId }} value={item.id === subjectId ? '✓' : ''}
        onPress={() => setSubject(subjectId === item.id ? null : item.id)} />)}
    </SettingsGroup>}
    <View style={styles.fields}>
      <Text style={{ color: themeColors.textColor }}>{copy('topics')}</Text>
      <AppTextInput accessibilityLabel={copy('topics')} value={text} multiline style={[styles.field, styles.topics,
        { backgroundColor: themeColors.backgroundColor3 }]} onChangeText={setText} maxLength={6030} />
      <Text style={{ color: themeColors.textColor }}>{copy('per_topic')}</Text>
      <AppTextInput accessibilityLabel={copy('per_topic')} value={time} maxLength={3} keyboardType="number-pad"
        style={[styles.field, { backgroundColor: themeColors.backgroundColor3 }]} onChangeText={value => setTime(value.replace(/\D/g, ''))} />
    </View>
    {!!stages.length && <SettingsGroup title={copy('milestones')} themeColors={themeColors}>
      {stages.map((stage, index) => <SettingsRow key={index} themeColors={themeColors} label={title(stage)}
        desc={label(stage.from) + ' – ' + label(stage.due)} value={formatDurationLabel(stage.minutes, lang)} />)}
    </SettingsGroup>}
    {error && <Text accessibilityRole="alert" style={{ color: themeColors.dangerColor }}>{t('tasks.errors.save_failed', lang)}</Text>}
    <AppButton themeColors={themeColors} label={copy('add_stages')} disabled={!valid} onPress={submit} />
    <AppButton themeColors={themeColors} variant="ghost" label={t('common.cancel', lang)} onPress={onClose} />
    <CalendarSheet visible={open} currentDate={date} customSchedule={schedule} onClose={() => setOpen(false)}
      onDateSelect={value => { setDate(normalizeScheduleDate(value)); setOpen(false); }} />
  </SettingsScreenLayout>;
}

const styles = StyleSheet.create({
  form: { paddingHorizontal: 16 },
  fields: { gap: 8, marginBottom: 16 },
  field: { padding: 12, borderRadius: 10, fontSize: 16 },
  topics: { minHeight: 100, textAlignVertical: 'top' },
});
