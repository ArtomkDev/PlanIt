import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { CaretLeft, CaretRight } from 'phosphor-react-native';
import AppButton from '../../../../components/ui/AppButton';
import AppTextInput from '../../../../components/ui/AppTextInput';
import IconButton from '../../../../components/ui/IconButton';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import SettingsSelectionRow from '../../../../components/ui/SettingsKit/SettingsSelectionRow';
import { SPACE, TYPE } from '../../../../config/uiTokens';
import { useTimeFormat } from '../../../../context/TimeFormatContext';
import { t } from '../../../../utils/i18n';
import { getDraftClassChoices } from '../../../../utils/taskDraftLinking';
import { areLessonRefsSame, createLessonRefFromOccurrence, formatOccurrenceDayLabel } from '../../../../utils/taskLessonLinking';
import AssistantClassIcon, { classAppearance, classIcon, classIconProps } from './AssistantClassIcon';

const PAGE_SIZE = 8;

function ClassChoices({ schedule, lessonRef, subjectName, now, lang, themeColors, onChoose }) {
  const clock = useTimeFormat();
  const [showLater, setShowLater] = useState(false);
  const [page, setPage] = useState(0);
  const { date, subjectId } = lessonRef;
  const { day, upcoming, later } = useMemo(() => getDraftClassChoices(schedule, date, now, subjectId),
    [schedule, date, now, subjectId]);
  const total = Math.ceil((showLater ? later.length : day.length + upcoming.length) / PAGE_SIZE);
  const current = Math.min(page, Math.max(0, total - 1));
  const offset = current * PAGE_SIZE;
  const selectedDay = showLater ? [] : day.slice(offset, offset + PAGE_SIZE);
  const start = showLater ? offset : Math.max(0, offset - day.length);
  const future = (showLater ? later : upcoming).slice(start, start + PAGE_SIZE - selectedDay.length);
  const caption = [TYPE.caption, { color: themeColors.textColor2 }];
  const renderOption = item => {
    const ref = createLessonRefFromOccurrence(schedule, item);
    const name = item.subject.name || item.subject.fullName || item.lessonData.name || t('tasks.no_subject', lang);
    const time = clock.range(ref.start, ref.end);
    const dateLabel = formatOccurrenceDayLabel(ref.date, lang);
    const type = item.lessonData.type || item.subject.type;
    return <SettingsSelectionRow key={ref.date + ':' + ref.lessonIndex} themeColors={themeColors}
      leftContent={<AssistantClassIcon appearance={classAppearance(item.subject, schedule)} themeColors={themeColors} />}
      label={(showLater ? [dateLabel, time, type] : [name, time]).filter(Boolean).join(' · ')}
      hint={showLater ? null : [dateLabel, type].filter(Boolean).join(' · ')}
      isSelected={areLessonRefsSame(lessonRef, ref, schedule)} onPress={() => onChoose(ref)} />;
  };
  return <View style={styles.options}>
    <SettingsSelectionRow themeColors={themeColors} label={t('task_assistant.date_only', lang)}
      isSelected={!subjectId} onPress={() => onChoose(null)} />
    {later.length > 0 && <SettingsRow themeColors={themeColors}
      label={t('task_assistant.later_dates', lang, { subject: subjectName })}
      accessibilityState={{ expanded: showLater }}
      onPress={() => { setShowLater(!showLater); setPage(0); }} />}
    {total > 1 && <View style={styles.pages}>
      <IconButton themeColors={themeColors} icon={CaretLeft} disabled={current === 0}
        accessibilityLabel={t('task_assistant.previous_classes', lang)} onPress={() => setPage(current - 1)} />
      <Text style={caption} accessibilityLiveRegion="polite">
        {t('common.sheet_position', lang, { position: current + 1, total })}
      </Text>
      <IconButton themeColors={themeColors} icon={CaretRight} disabled={current === total - 1}
        accessibilityLabel={t('task_assistant.next_classes', lang)} onPress={() => setPage(current + 1)} />
    </View>}
    {selectedDay.map(renderOption)}
    {!showLater && future.length > 0 && <Text style={caption}>{t('tasks.editor.upcoming_occurrences', lang)}</Text>}
    {future.map(renderOption)}
  </View>;
}

export default function DraftClass({ schedule, link, now, lang, themeColors, expanded, onToggle, onChoose, onSubject, onAlias }) {
  const clock = useTimeFormat();
  const [alias, setAlias] = useState('');
  const { group, automatic, hint, fields: { lessonRef } } = link;
  const showSubjects = !!link.choices.length && (expanded || hint === 'several_subjects');
  const label = group?.label || t('task_assistant.choose_class', lang);
  const desc = hint ? t('task_assistant.' + hint, lang) : lessonRef.start
    ? [clock.range(lessonRef.start, lessonRef.end), link.type, automatic && t('task_assistant.auto', lang)].filter(Boolean).join(' · ')
    : null;
  return <>
    <SettingsRow themeColors={themeColors} label={label} desc={desc}
      {...classIconProps(classAppearance(group?.subject, schedule), themeColors)}
      accessibilityLabel={[label, desc].filter(Boolean).join(', ')}
      accessibilityState={{ expanded }} onPress={onToggle} />
    {showSubjects && <>
      <Text style={[TYPE.label, { color: themeColors.textColor }]}>{t('task_assistant.which_subject', lang)}</Text>
      <View style={styles.answers}>
        {link.choices.map(item => <AppButton key={item.subjectId} themeColors={themeColors} variant="tinted"
          icon={classIcon(item.subject)}
          label={item.label} onPress={() => onSubject(item.subjectId)} />)}
      </View>
    </>}
    {expanded && <ClassChoices key={lessonRef.date + ':' + lessonRef.subjectId} subjectName={label}
      {...{ schedule, lessonRef, now, lang, themeColors, onChoose }} />}
    {group && (expanded || !automatic) && <View style={styles.alias}>
      <AppTextInput accessibilityLabel={t('task_assistant.alias', lang)} placeholder={t('task_assistant.alias', lang)}
        maxLength={32} value={alias} onChangeText={setAlias} style={styles.input} />
      <AppButton themeColors={themeColors} variant="secondary" label={t('task_assistant.remember', lang)}
        disabled={!/\p{L}/u.test(alias) || alias.trim().length < 2}
        onPress={() => { onAlias({ name: alias.trim(), subjectId: group.subjectId }); setAlias(''); }} />
    </View>}
  </>;
}

const styles = StyleSheet.create({
  options: { gap: SPACE.sm },
  answers: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm },
  alias: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  input: { ...TYPE.body, minHeight: 44, flex: 1, minWidth: 0 },
  pages: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});
