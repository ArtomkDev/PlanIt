import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { CalendarBlank, PencilSimple } from 'phosphor-react-native';
import AppButton from '../../../../components/ui/AppButton';
import AppTextInput from '../../../../components/ui/AppTextInput';
import IconButton from '../../../../components/ui/IconButton';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { SPACE, TYPE } from '../../../../config/uiTokens';
import { useTimeFormat } from '../../../../context/TimeFormatContext';
import { classKey } from '../../../../utils/assistantClasses';
import { t } from '../../../../utils/i18n';
import { normalizeScheduleRepeat } from '../../../../utils/scheduleTime';
import { formatOccurrenceDayLabel } from '../../../../utils/taskLessonLinking';
import AssistantClassIcon, { classAppearance, classIcon, classIconProps } from './AssistantClassIcon';

const actions = {
  addClass: 'add_class', moveClass: 'move_class', changeTime: 'change_time', changeRoom: 'change_room', shiftClass: 'shift_class',
};

function ScopeSwitch({ row, schedule, lang, themeColors, update }) {
  const copy = (key, params) => t('task_assistant.' + key, lang, params);
  const cycle = normalizeScheduleRepeat(schedule.repeat) > 1 && row.operation !== 'addClass' && row.week;
  const options = [['once', copy('scope_once')], ['regular', cycle ? copy('scope_cycle', { week: row.week }) : copy('scope_weekly')]];
  return <View style={styles.line} accessibilityRole="radiogroup">
    {options.map(([scope, label]) => <AppButton key={scope} themeColors={themeColors} label={label}
      variant={row.scope === scope ? 'primary' : 'secondary'} accessibilityRole="radio"
      accessibilityState={{ checked: row.scope === scope }} onPress={() => update({ scope })} />)}
  </View>;
}

export default function ClassChangeDraft({ row, schedule, lang, themeColors, update, pickDate, remove }) {
  const clock = useTimeFormat();
  const [editing, setEditing] = useState(() => !!row.blocked);
  const [choosing, setChoosing] = useState(false);
  const [query, setQuery] = useState('');
  const copy = (key, params) => t('task_assistant.' + key, lang, params);
  const adding = row.operation === 'addClass';
  const moving = row.operation === 'moveClass';
  const changingRoom = row.operation === 'changeRoom';
  const shifting = row.operation === 'shiftClass';
  const expanded = choosing || (!row.subject && !row.createSubject);
  const appearance = classAppearance(row.subject, schedule);
  const primary = { color: themeColors.textColor };
  const caption = [TYPE.caption, { color: themeColors.textColor2 }];
  const input = (field, label, length, time = false) => <View style={styles.input} key={field}>
    <Text style={caption}>{label}</Text>
    <AppTextInput value={String(row[field] ?? '')} maxLength={length} accessibilityLabel={label}
      placeholder={time ? '00:00' : undefined} style={[TYPE.body, styles.field, { backgroundColor: themeColors.backgroundColor }]}
      onChangeText={value => {
        const text = time && /^(?:\d{4}|[3-9]\d{2})$/.test(value) ? value.slice(0, -2).padStart(2, '0') + ':' + value.slice(-2) : value;
        update({ [field]: field === 'shiftMinutes' ? text.replace(/^−/, '-') : text });
      }} />
  </View>;
  const choose = subjectId => {
    update({ subjectId, createSubject: !subjectId, targetKey: null });
    setChoosing(false);
    setQuery('');
  };
  const action = copy(actions[row.operation]);
  const previousRoom = row.target?.lessonData.room ?? row.subject?.room;
  if (!editing && !row.blocked) {
    const original = row.target && [formatOccurrenceDayLabel(row.target.date, lang),
      clock.range(row.target.timeInfo.start, row.target.timeInfo.end), changingRoom && previousRoom].filter(Boolean).join(' · ');
    const destination = [formatOccurrenceDayLabel(row.date, lang), clock.range(row.start, row.end),
      (adding || changingRoom) && row.room].filter(Boolean).join(' · ');
    return <>
      <View style={styles.line}>
        <AssistantClassIcon appearance={appearance} themeColors={themeColors} />
        <Text style={[TYPE.subtitle, styles.input, primary]}>{row.createSubject ? row.newName : row.subject.name}</Text>
        <IconButton icon={PencilSimple} themeColors={themeColors} accessibilityLabel={t('schedule.lesson_editor.edit', lang)}
          onPress={() => setEditing(true)} />
        {remove}
      </View>
      <Text style={caption}>{action}</Text>
      {original && <Text style={[TYPE.body, { color: themeColors.textColor2 }]}>{original}</Text>}
      <Text style={[TYPE.body, primary]}>{original ? '→ ' : ''}{destination}</Text>
      <ScopeSwitch {...{ row, schedule, lang, themeColors, update }} />
    </>;
  }
  return <>
    <View style={styles.line}>
      <Text style={[TYPE.subtitle, styles.input, primary]}>{action}</Text>
      {remove}
    </View>
    <Text style={caption}>{row.text}</Text>
    <SettingsRow themeColors={themeColors} {...classIconProps(appearance, themeColors)} label={row.subject?.name || t('common.subject', lang)}
      value={t('common.change', lang)} accessibilityState={{ expanded }} onPress={() => setChoosing(!choosing)} />
    {expanded && <>
      {(schedule.subjects?.length || 0) > 8 && <AppTextInput accessibilityLabel={t('common.subject', lang)}
        placeholder={t('common.subject', lang)} value={query} onChangeText={setQuery} style={[TYPE.body, styles.field]} />}
      <View style={styles.line}>
        {schedule.subjects?.filter(item => item.name.toLowerCase().includes(query.trim().toLowerCase())).map(item =>
          <AppButton key={item.id} themeColors={themeColors} label={item.name} variant="tinted"
            icon={classIcon(item)} onPress={() => choose(item.id)} />)}
        {adding && <AppButton themeColors={themeColors} label={t('schedule.lesson_editor.new_subject', lang)}
          variant="secondary" onPress={() => choose(null)} />}
      </View>
    </>}
    {row.createSubject && input('newName', t('common.subject_name', lang), 80)}
    {moving && <>
      <Text style={caption}>{copy('from_date')}</Text>
      <AppButton themeColors={themeColors} variant="secondary" icon={CalendarBlank} onPress={() => pickDate('fromDate')}
        label={row.fromDate ? formatOccurrenceDayLabel(row.fromDate, lang) : copy('class_date')} />
      <Text style={caption}>{copy('to_date')}</Text>
    </>}
    <AppButton themeColors={themeColors} variant="secondary" icon={CalendarBlank} onPress={() => pickDate('date')}
      label={row.date ? formatOccurrenceDayLabel(row.date, lang) : copy('class_date')} />
    {!!row.week && <ScopeSwitch {...{ row, schedule, lang, themeColors, update }} />}
    {!!row.options.length && (row.options.length > 1 || !row.target) && <>
      <Text style={caption}>{copy('previous_time')}</Text>
      <View style={styles.line}>
        {row.options.map(item => <AppButton key={classKey(item)} themeColors={themeColors}
          variant={item === row.target ? 'primary' : 'secondary'} label={clock.range(item.timeInfo.start, item.timeInfo.end)}
          onPress={() => update({ targetKey: classKey(item) })} />)}
      </View>
    </>}
    {shifting && input('shiftMinutes', copy('shift_minutes'), 4)}
    {(shifting || changingRoom) && row.target && <Text style={[TYPE.body, primary]}>
      {clock.range(row.target.timeInfo.start, row.target.timeInfo.end)}
      {shifting && !row.blocked && ' → ' + clock.range(row.start, row.end)}
      {changingRoom && !!previousRoom && ' · ' + previousRoom}
    </Text>}
    {!shifting && !changingRoom && <View style={styles.line}>
      {input('start', t('recognition.start', lang), 5, true)}
      {input('end', t('recognition.end', lang), 5, true)}
    </View>}
    {(adding || changingRoom) && input('room', t('common.room', lang), 80)}
    {row.hint && <Text accessibilityLiveRegion="polite" style={[TYPE.body, { color: themeColors.dangerColor }]}>
      {copy(row.hint)}
    </Text>}
  </>;
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm, alignItems: 'center' },
  input: { flexGrow: 1, flexShrink: 1, minWidth: 100 },
  field: { minHeight: 44, borderRadius: SPACE.sm, paddingHorizontal: SPACE.sm },
});
