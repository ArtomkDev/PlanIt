import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Check } from 'phosphor-react-native';
import { icons, tones } from '../../../../functions/src/scheduleRecognition/contract.cjs';
import { getIconComponent } from '../../../config/subjectIcons';
import { useScheduleData } from '../../../context/ScheduleProvider';
import { RADIUS, TYPE } from '../../../config/uiTokens';
import useAppTheme from '../../../hooks/useAppTheme';
import { getLocale, t } from '../../../utils/i18n';
import { generateId } from '../../../utils/idGenerator';
import { getLastMondayISODate, getScheduleWeekNumbers } from '../../../utils/scheduleTime';
import { hasValidRecognitionWeeks, inspectRecognition, mondayForCycleWeek, recognitionGroups } from '../../../utils/scheduleRecognition';
import { recognizedSubjectStyle, subjectKey } from '../../../utils/recognizedSubjectStyle';
import ScheduleCycleEditor from '../../ScheduleCycleEditor';
import AppButton from '../../ui/AppButton';
import AppIconPickerGrid from '../../ui/AppIconPickerGrid';
import AppTextInput from '../../ui/AppTextInput';
import GradientBackground from '../../ui/GradientBackground';
import SelectionButton from '../../ui/SelectionButton';

function Field({ label, value, update, maxLength = 80 }) {
  const { colors } = useAppTheme();
  return <View style={styles.field}>
    <Text style={[TYPE.caption, { color: colors.textColor2 }]}>{label}</Text>
    <AppTextInput accessibilityLabel={label} value={value || ''} onChangeText={update} maxLength={maxLength}
      style={[styles.input, { backgroundColor: colors.backgroundColor3, color: colors.textColor }]} />
  </View>;
}

function Choice({ label, selected, onPress, style }) {
  const { colors } = useAppTheme();
  return <AppButton themeColors={colors} aria-pressed={selected} aria-selected={selected} style={style}
    variant={selected ? 'primary' : 'secondary'} label={label} onPress={onPress} />;
}

function subjectFields(previous, name) {
  return {
    subject: name.trim(),
    ...(subjectKey(previous) !== subjectKey(name) && { icon: null, tone: null }),
  };
}

export function SubjectEditor({ subject, appearance, draft, onChange, onDone }) {
  const { lang } = useScheduleData();
  const { colors } = useAppTheme();
  const [name, setName] = useState(subject.name || '');
  const [teacher, setTeacher] = useState(subject.teacher);
  const [overrides, setOverrides] = useState({});
  const [pickingIcon, setPickingIcon] = useState(false);
  const fields = { ...appearance, ...subjectFields(subject.name, name), ...overrides };
  const { icon, tone } = recognizedSubjectStyle(fields, draft.styleSeed);
  const save = () => {
    const lessons = draft.lessons.map(row => {
      if (!subject.rows.includes(row)) return row;
      return { ...row, subject: name.trim(), icon, tone, ...(teacher !== null && { teacher: teacher.trim() }) };
    });
    onChange({ ...draft, lessons });
    onDone();
  };
  return <View style={styles.stack}>
    <Text style={[TYPE.body, { color: colors.textColor2 }]}>{t('recognition.all_subject_classes', lang)}</Text>
    <Field label={t('common.subject_name', lang)} value={name} update={setName} />
    {teacher !== null && <Field label={t('schedule.main_screen.teacher', lang)} value={teacher} update={setTeacher} />}
    <Text style={[TYPE.caption, { color: colors.textColor2 }]}>{t('schedule.lesson_editor.gradient_tab', lang)}</Text>
    <View style={styles.palette}>
      {tones.map(color => {
        const selected = tone === color;
        const { gradient } = recognizedSubjectStyle({ subject: name, tone: color }, draft.styleSeed);
        return <SelectionButton key={color} accessibilityRole="radio" accessibilityState={{ checked: selected }}
          accessibilityLabel={t('settings.theme_screen.colors.' + color, lang)} aria-checked={selected}
          style={[styles.ring, { borderColor: selected ? colors.accentColor : 'transparent' }]}
          onPress={() => setOverrides({ ...overrides, tone: color })}>
          <GradientBackground gradient={gradient} style={styles.swatch}>
            {selected && <Check size={19} weight="bold" color="#fff" />}
          </GradientBackground>
        </SelectionButton>;
      })}
    </View>
    <AppButton themeColors={colors} fullWidth icon={getIconComponent(icon)} variant="secondary"
      label={t('schedule.lesson_editor.choose_icon', lang)} aria-expanded={pickingIcon}
      onPress={() => setPickingIcon(!pickingIcon)} />
    {pickingIcon && <AppIconPickerGrid iconKeys={icons} showNone={false} selectedIcon={icon} themeColors={colors}
      onSelect={icon => { setOverrides({ ...overrides, icon }); setPickingIcon(false); }} />}
    <AppButton themeColors={colors} fullWidth disabled={!name.trim()} label={t('common.save', lang)} onPress={save} />
  </View>;
}

export function ClassEditor({ draft, row, subject, onSave, initial, sources, cloud }) {
  const { lang } = useScheduleData();
  const { colors } = useAppTheme();
  const weeks = getScheduleWeekNumbers(draft.repeat);
  const [value, setValue] = useState(() => {
    if (row) return weeks.length > 1 ? row : { ...row, weeks };
    return {
      key: generateId(), group: draft.group, weeks, day: 1, slot: null, subject: subject?.name || '',
      teacher: subject?.teacher, ...initial,
    };
  });
  const problem = useMemo(() => {
    if (!row) return;
    const lessons = draft.lessons.map(item => item === row ? { ...value, link: value.link?.trim() } : item);
    const issue = inspectRecognition({ ...draft, lessons }).issues.get(row.key);
    return issue === 'uncertain' ? 'confirm_class' : issue;
  }, [draft, row, value]);
  const canRead = sources?.some(source => source.photo || source.type === 'application/pdf');
  const FragmentReader = canRead && require('./RecognitionFragment').default;
  const change = patch => setValue(current => ({ ...current, ...patch }));
  const field = (key, label, maxLength) => <Field label={t(label, lang)} value={value[key]} maxLength={maxLength}
    update={text => change({ [key]: text })} />;
  const caption = [TYPE.caption, { color: colors.textColor2 }];
  const save = () => onSave({
    ...value, ...subjectFields(row?.subject, value.subject),
    link: value.link?.trim(), uncertain: false,
  });
  return <View style={styles.stack}>
    {!!problem && <Text style={{ color: colors.dangerColor }}>{t('recognition.' + problem, lang)}</Text>}
    {!!FragmentReader && <FragmentReader sources={sources} value={value} onChange={change} cloud={cloud} />}
    {field('subject', 'common.subject')}
    <Text style={caption}>{t('schedule.lesson_editor.day', lang)}</Text>
    <View style={styles.weekdays}>
      {Array.from({ length: 7 }, (_, index) => <Choice key={index} style={styles.weekday}
        label={new Date(2024, 0, index + 1).toLocaleDateString(getLocale(lang), { weekday: 'short' })}
        selected={value.day === index + 1} onPress={() => change({ day: index + 1 })} />)}
    </View>
    {weeks.length > 1 && <>
      <Text style={caption}>{t('schedule.lesson_editor.repeat_choose_weeks', lang)}</Text>
      <View style={styles.wrap}>
        {weeks.map(week => <Choice key={week} label={t('common.week', lang, { week })} selected={value.weeks.includes(week)}
          onPress={() => {
            const selected = value.weeks.filter(item => weeks.includes(item));
            change({ weeks: selected.includes(week) ? selected.filter(item => item !== week) : [...selected, week] });
          }} />)}
      </View>
    </>}
    {!!draft.slots.length && <>
      <Text style={caption}>{t('recognition.bells', lang)}</Text>
      <View style={styles.wrap}>
        {draft.slots.map(({ number }) => <Choice key={number} label={t('share.preview_slot', lang, { number })}
          selected={value.slot === number} onPress={() => change({ slot: number, start: null, end: null })} />)}
        <Choice label={t('share.preview_custom_time', lang)} selected={!value.slot}
          onPress={() => {
            const slot = draft.slots[value.slot - 1];
            if (value.start || value.end) change({ slot: null });
            else if (slot) change({ slot: null, start: slot.start, end: slot.end });
          }} />
      </View>
    </>}
    {(!value.slot || value.start || value.end) && <View style={styles.line}>
      <Field label={t('recognition.start', lang)} value={value.start} update={start => change({ start, slot: null })} maxLength={5} />
      <Field label={t('recognition.end', lang)} value={value.end} update={end => change({ end, slot: null })} maxLength={5} />
    </View>}
    {field('teacher', 'schedule.main_screen.teacher')}
    <View style={styles.line}>
      {field('room', 'common.room')}
      {field('building', 'common.building')}
    </View>
    {field('link', 'common.link', 1024)}
    {field('type', 'common.class_type')}
    <AppButton themeColors={colors} fullWidth label={t('common.done', lang)} onPress={save}
      disabled={!value.subject?.trim() || !value.day || !hasValidRecognitionWeeks(value, draft.repeat)} />
    {row && <AppButton themeColors={colors} variant="dangerSoft" fullWidth label={t('common.delete', lang)} onPress={() => onSave(null)} />}
  </View>;
}

export function ScheduleEditor({ draft, issues, onChange, onDone }) {
  const { lang } = useScheduleData();
  const { colors } = useAppTheme();
  const groups = recognitionGroups(draft);
  const patch = values => onChange({ ...draft, ...values });
  const done = () => {
    if (draft.confirmCycle) patch({ confirmCycle: false });
    onDone();
  };
  const problem = key => issues.has(key) && <Text style={{ color: colors.dangerColor }}>
    {t('recognition.' + issues.get(key), lang)}
  </Text>;
  return <View style={styles.stack}>
    <Field label={t('common.schedule_name', lang)} value={draft.name} update={name => patch({ name })} />
    {problem('name')}
    {!!groups.length && <>
      <Text style={[TYPE.label, { color: colors.textColor }]}>{t('recognition.group', lang)}</Text>
      <View style={styles.wrap}>{groups.map(group => <Choice key={group} label={group} selected={group === draft.group}
        onPress={() => patch({ group })} />)}</View>
      {problem('group')}
    </>}
    {problem('repeat')}
    {problem('cycle')}
    {issues.has('cycle') && <View style={styles.wrap}>
      {getScheduleWeekNumbers(draft.repeat).map(week => <Choice key={week} label={t('common.week', lang, { week })}
        selected={false} onPress={() => patch({ starting_week: mondayForCycleWeek(week) })} />)}
    </View>}
    <ScheduleCycleEditor lang={lang} themeColors={colors}
      value={{ repeat: draft.repeat, starting_week: draft.starting_week || (draft.repeat === 1 ? getLastMondayISODate() : null) }}
      onChange={value => {
        const repeat = Number(value.repeat);
        if (repeat === draft.repeat) {
          patch({ starting_week: getLastMondayISODate(value.starting_week) });
        } else {
          patch({ repeat, confirmCycle: false,
            lessons: draft.lessons.map(row => ({ ...row, weeks: repeat === 1 ? [1] : row.weeks.filter(week => week <= repeat) })) });
        }
      }} />
    <AppButton themeColors={colors} fullWidth label={t('common.done', lang)} onPress={done} />
  </View>;
}

const styles = StyleSheet.create({
  stack: { gap: 12 },
  line: { flexDirection: 'row', gap: 10 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  palette: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  ring: { flexGrow: 1, flexBasis: '22%', padding: 3, borderWidth: 2, borderRadius: RADIUS.card },
  swatch: { height: 36, borderRadius: RADIUS.control, alignItems: 'center', justifyContent: 'center' },
  weekdays: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  weekday: { flexGrow: 1, flexBasis: 36, paddingHorizontal: 3 },
  field: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 5 },
  input: { minHeight: 44, borderRadius: RADIUS.control, paddingHorizontal: 12, fontSize: 16 },
});
