import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Clock, Flag } from 'phosphor-react-native';
import AppButton from '../../../../components/ui/AppButton';
import AppSwitch from '../../../../components/ui/AppSwitch';
import AppTextInput from '../../../../components/ui/AppTextInput';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import SettingsSelectionRow from '../../../../components/ui/SettingsKit/SettingsSelectionRow';
import { SPACE, TYPE } from '../../../../config/uiTokens';
import { useTimeFormat } from '../../../../context/TimeFormatContext';
import { t } from '../../../../utils/i18n';
import { formatDurationLabel } from '../../../../utils/scheduleDisplay';
import { PRIORITIES } from '../../../../utils/taskDetails';
import { findDraftTargets, selectDraftTarget } from '../../../../utils/taskDraftReview';
import { formatLessonRefLabel } from '../../../../utils/taskLessonLinking';

export function DraftTarget({ row, update, schedule, lang, themeColors }) {
  const clock = useTimeFormat();
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState(row.target);
  const [limit, setLimit] = useState(10);
  const open = expanded || row.stale;
  const options = open ? findDraftTargets(schedule.tasks || [], query) : [];
  const hint = task => {
    const subjectId = task.subjectId || task.lessonRef?.subjectId;
    const subject = schedule.subjects?.find(item => item.id === subjectId);
    const ref = task.lessonRef && { scheduleId: schedule.id, ...task.lessonRef };
    return [subject?.name || subject?.fullName, formatLessonRefLabel(ref, lang, clock)].filter(Boolean).join(' · ');
  };
  const copy = key => t('task_assistant.' + key, lang);
  return <>
    <SettingsRow label={copy(row.operation)} themeColors={themeColors}
      desc={row.original ? [row.original.text, hint(row.original)].filter(Boolean).join(' · ') : copy('choose_target')}
      accessibilityState={{ expanded: open }} onPress={() => setExpanded(!expanded)} />
    {open && <View style={styles.stack}>
      {row.targetId && row.stale && <Text accessibilityRole="alert" style={[TYPE.caption, { color: themeColors.dangerColor }]}>
        {copy(row.repeatedTarget ? 'target_repeated' : 'target_changed')}
      </Text>}
      <AppTextInput placeholder={copy('choose_target')} accessibilityLabel={copy('choose_target')}
        value={query} onChangeText={value => { setQuery(value); setLimit(10); }} style={styles.input} maxLength={200} />
      {options.slice(0, limit).map(task => <SettingsSelectionRow key={task.id} label={task.text} themeColors={themeColors}
        hint={hint(task)}
        isSelected={!row.stale && task.id === row.targetId} onPress={() => {
          update(selectDraftTarget(row, task));
          setExpanded(false);
        }} />)}
      {options.length > limit && <AppButton themeColors={themeColors} variant="ghost" label={copy('more_matches')}
        onPress={() => setLimit(limit + 10)} />}
      {!options.length && <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>
        {copy('missing_target')}
      </Text>}
    </View>}
  </>;
}

export function DraftSwitch({ label, desc, themeColors, value, onValueChange, disabled }) {
  return <SettingsRow {...{ label, desc, themeColors }} showCaret={false}
    rightContent={<AppSwitch {...{ value, onValueChange, themeColors, disabled }} accessibilityLabel={label} />} />;
}

export function DraftEstimate({ row, update, lang, themeColors }) {
  const [expanded, setExpanded] = useState(false);
  const copy = (key, values) => t('task_assistant.' + key, lang, values);
  return <>
    <SettingsRow themeColors={themeColors} icon={Clock}
      label={copy('estimate', { duration: formatDurationLabel(row.estimatedMinutes, lang) })} desc={copy('priority_' + row.priority)}
      accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)} />
    {expanded && <View style={styles.buttons}>
      {[15, 30, 45, 60, 90, 120, 180, 240].map(minutes => <AppButton key={minutes} themeColors={themeColors}
        label={formatDurationLabel(minutes, lang)} variant={minutes === row.estimatedMinutes ? 'primary' : 'secondary'}
        onPress={() => update({ estimatedMinutes: minutes })} />)}
      {PRIORITIES.map(priority => <AppButton key={priority} themeColors={themeColors}
        label={copy('priority_' + priority)} icon={Flag} variant={priority === row.priority ? 'primary' : 'secondary'}
        onPress={() => update({ priority })} />)}
    </View>}
    {row.subtasks.length > 0 && <DraftSwitch label={copy('steps')} value={row.includeSteps} themeColors={themeColors}
      onValueChange={includeSteps => update({ includeSteps })} desc={row.subtasks.map(title => '• ' + title).join('\n')} />}
  </>;
}

const styles = StyleSheet.create({
  stack: { gap: SPACE.sm },
  input: { ...TYPE.body, minHeight: 44 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm },
});
