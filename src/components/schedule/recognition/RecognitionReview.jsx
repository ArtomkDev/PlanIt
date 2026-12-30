import React, { useMemo, useState } from 'react';
import { Image, Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  ArrowCounterClockwise, ArrowLeft, BookOpen, CalendarBlank, CaretRight, Clock, Images, PencilSimple, Plus, WarningCircle,
} from 'phosphor-react-native';
import { useScheduleData } from '../../../context/ScheduleProvider';
import { useTimeFormat } from '../../../context/TimeFormatContext';
import { getIconComponent } from '../../../config/subjectIcons';
import { RADIUS, TYPE } from '../../../config/uiTokens';
import useAppTheme from '../../../hooks/useAppTheme';
import { getLocale, t } from '../../../utils/i18n';
import {
  canPreviewRecognition, groupRecognizedSubjects, hasValidRecognitionWeeks, inspectRecognition, missingRecognitionCells,
} from '../../../utils/scheduleRecognition';
import { recognizedSubjectStyles, subjectKey } from '../../../utils/recognizedSubjectStyle';
import AppButton, { getInteractionStyle } from '../../ui/AppButton';
import GradientBackground from '../../ui/GradientBackground';
import IconButton from '../../ui/IconButton';
import SettingsGroup from '../../ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../ui/SettingsKit/SettingsRow';
import { ClassEditor, ScheduleEditor, SubjectEditor } from './RecognitionEditors';
import RecognitionTiming from './RecognitionTiming';

function SubjectMark({ appearance }) {
  const Icon = getIconComponent(appearance?.icon) || BookOpen;
  return <GradientBackground gradient={appearance?.gradient} style={styles.subjectIcon}>
    <Icon size={21} weight="bold" color="#fff" />
  </GradientBackground>;
}

function ReviewRow({ label, detail, icon, warning, alert, onPress, colors, testID }) {
  return <Pressable accessibilityRole="button" testID={testID}
    accessibilityLabel={[label, detail, warning].filter(Boolean).join(', ')} onPress={onPress}
    style={({ hovered, pressed }) => [styles.reviewRow,
      getInteractionStyle({ hovered, pressed, hoverColor: colors.hoverColor })]}>
    {icon}
    <View style={styles.description}>
      <Text style={[styles.rowTitle, { color: warning ? colors.dangerColor : colors.textColor }]}>{label}</Text>
      {!!detail && <Text style={[TYPE.caption, { color: colors.textColor2 }]}>{detail}</Text>}
      {!!warning && <Text accessibilityRole={alert ? 'alert' : undefined} accessibilityLiveRegion="polite"
        style={[TYPE.caption, { color: colors.dangerColor }]}>{warning}</Text>}
    </View>
    {warning && <WarningCircle color={colors.dangerColor} size={20} weight="bold" />}
    <CaretRight color={colors.textColor3} size={16} weight="bold" />
  </Pressable>;
}

export default function RecognitionReview({ draft, original, onReset, fromAI, onChange, onPreview, sources, scrollToTop, exampleOnly, notice, allowRefine, cloud, reused, children }) {
  const { lang } = useScheduleData();
  const { colors } = useAppTheme();
  const clock = useTimeFormat();
  const { issues, rows, slots, needsDuration, classCount, countMismatch } = useMemo(() => inspectRecognition(draft), [draft]);
  const [page, setPage] = useState({ view: 'overview' });
  const missing = missingRecognitionCells(draft);
  const subjects = useMemo(() => groupRecognizedSubjects(rows, draft.slots, issues), [rows, draft.slots, issues]);
  const appearances = useMemo(() => recognizedSubjectStyles(draft, rows), [draft, rows]);
  const copy = (key, params) => t('recognition.' + key, lang, params);
  const countLabel = count => t('share.lesson_count', lang, { count });
  const weekLabel = week => t('common.week', lang, { week });
  const subject = subjects.find(item => item.key === page.subjectKey);
  const subjectName = item => item.name || copy('unnamed');
  const mark = item => <SubjectMark appearance={appearances.get(subjectKey(item.name))} />;
  const muted = [TYPE.body, { color: colors.textColor2 }];
  const surface = [styles.surface, { backgroundColor: colors.backgroundColor2 }];
  const button = { themeColors: colors, variant: 'secondary' };
  const navigate = (view, options) => {
    Keyboard.dismiss();
    setPage({ view, ...options });
    scrollToTop();
  };
  const overview = () => navigate('overview');
  const showClasses = () => navigate('classes');
  const openSubject = item => navigate('subject', { subjectKey: item.key });
  const back = () => {
    if (subject && page.view !== 'subject') openSubject(subject);
    else if (page.view === 'subject' || page.view === 'class') showClasses();
    else overview();
  };
  const heading = (label, action, icon) => <View style={styles.heading}>
    <IconButton themeColors={colors} icon={ArrowLeft} onPress={back} accessibilityLabel={t('common.back', lang)} />
    {icon}
    <Text accessibilityRole="header" style={[TYPE.title, styles.flex, { color: colors.textColor }]}>{label}</Text>
    {action}
  </View>;
  const addClass = () => navigate('class', { subjectKey: subject?.key });
  const addButton = <AppButton {...button} icon={Plus} label={copy('add_class')} onPress={addClass}
    disabled={issues.has('group')} variant="ghost" />;

  if (page.view === 'original') return <View style={styles.stack}>
    {heading(copy('original'))}
    {sources.filter(file => file.photo).map((file, index) =>
      <Image key={file.uri + index} source={{ uri: file.uri }} resizeMode="contain" style={styles.photo} />)}
  </View>;

  if (page.view === 'schedule') return <View style={styles.stack}>
    {heading(copy('settings'))}
    <ScheduleEditor draft={draft} issues={issues} onChange={onChange} onDone={overview} />
  </View>;

  if (page.view === 'timing') return <View style={styles.stack}>
    {heading(copy('bells'))}
    <RecognitionTiming draft={draft} original={original} fromAI={fromAI} issues={issues} slots={slots} rows={rows} needsDuration={needsDuration} onChange={onChange}
      onDone={next => {
        overview();
        if (!notice && canPreviewRecognition(next)) onPreview(next);
      }} />
  </View>;

  if (page.view === 'class') {
    const row = page.row;
    const save = next => {
      let lessons;
      if (!row) lessons = [...draft.lessons, next];
      else if (!next) lessons = draft.lessons.filter(item => item !== row);
      else lessons = draft.lessons.map(item => item === row ? next : item);
      onChange({ ...draft, lessons });
      if (subject && ((next && subjectKey(next.subject) === subjectKey(subject.name)) || subject.rows.length > 1)) {
        openSubject(subject);
      } else showClasses();
    };
    return <View style={styles.stack}>
      {heading(row ? t('schedule.lesson_editor.edit', lang) : copy('add_class'))}
      <ClassEditor initial={page.cell} sources={allowRefine ? sources : []} cloud={cloud} draft={draft} row={row} subject={subject} onSave={save} />
    </View>;
  }

  if (page.view === 'editSubject' && subject) return <View style={styles.stack}>
    {heading(copy('subject_settings'))}
    <SubjectEditor subject={subject} appearance={appearances.get(subjectKey(subject.name))}
      draft={draft} onChange={onChange} onDone={showClasses} />
  </View>;

  if (subject) {
    const ordered = [...subject.rows].sort((a, b) => Number(issues.has(b.key)) - Number(issues.has(a.key)));
    const days = [...new Set(ordered.map(row => row.day))];
    const { teacher } = subject;
    const edit = <IconButton themeColors={colors} icon={PencilSimple} accessibilityLabel={copy('subject_settings')}
      onPress={() => navigate('editSubject', { subjectKey: subject.key })} />;
    return <View>
      {heading(subjectName(subject), edit, mark(subject))}
      <Text style={[muted, styles.meta]}>{[countLabel(subject.count), teacher].filter(Boolean).join(' · ')}</Text>
      {days.map(day => {
        const dayName = day ? new Date(2024, 0, day).toLocaleDateString(getLocale(lang), { weekday: 'long' }) : copy('missing_day');
        return <SettingsGroup key={day || 0} title={dayName} themeColors={colors}>
          {ordered.filter(row => row.day === day).map(row => {
            const range = row.slot ? draft.slots[row.slot - 1] : row;
            const time = range?.start && (range.end ? clock.range(range.start, range.end) : clock.time(range.start));
            const label = [time, row.slot && t('share.preview_slot', lang, { number: row.slot })].filter(Boolean).join(' · ') || copy('missing_time');
            const everyWeek = row.weeks.length === draft.repeat && hasValidRecognitionWeeks(row, draft.repeat);
            const weeks = draft.repeat > 1 && (everyWeek
              ? t('schedule.lesson_editor.repeat_every_week', lang) : row.weeks.map(weekLabel).join(', '));
            const detail = [weeks, row.type, !teacher && row.teacher, row.building, row.room, row.link].filter(Boolean).join(' · ');
            const warning = issues.get(row.key);
            const hint = warning && copy(warning);
            const value = hint === label ? null : hint;
            return <SettingsRow key={row.key} themeColors={colors} label={label} desc={detail}
              value={value} valuePosition="below" danger={!!warning}
              accessibilityLabel={[dayName, label, detail, value].filter(Boolean).join(', ')}
              onPress={() => navigate('class', { subjectKey: subject.key, row })} />;
          })}
        </SettingsGroup>;
      })}
      {addButton}
      <AppButton {...button} fullWidth label={copy('to_subjects')} onPress={showClasses} />
    </View>;
  }

  const summarizeIssues = problems => {
    if (!problems.length) return null;
    if (problems.every(problem => problem === problems[0])) return copy(problems[0]);
    return copy('issues', { count: problems.length });
  };
  const classSummary = [
    countLabel(classCount), t('settings.schedule_switcher.subject_count', lang, { count: subjects.length }),
  ];
  const linkCount = new Set(rows.map(row => row.link).filter(Boolean)).size;
  if (linkCount) classSummary.push(copy('link_count', { count: linkCount }));
  const mismatch = countMismatch && copy('count_mismatch', { expected: countLabel(draft.printedClassCount), actual: classCount });
  const classWarning = mismatch || (missing.length ? copy('check_cells') : null)
    || summarizeIssues(subjects.flatMap(item => item.problems))
    || (issues.has('empty') && !issues.has('group') ? copy('empty') : null);

  if (page.view === 'classes') {
    const ordered = [...subjects].sort((a, b) => Number(!!b.problems.length) - Number(!!a.problems.length));
    return <View style={styles.stack}>
      {heading(copy('classes'))}
      {!!mismatch && <Text accessibilityRole="alert" style={{ color: colors.dangerColor }}>{mismatch}</Text>}
      {!!missing.length && <SettingsGroup title={copy('check_cells')} themeColors={colors}>
        {missing.map(cell => <SettingsRow key={[cell.day, cell.slot, ...cell.weeks].join('-')} themeColors={colors}
          label={new Date(2024, 0, cell.day).toLocaleDateString(getLocale(lang), { weekday: 'long' })
            + ' · ' + t('share.preview_slot', lang, { number: cell.slot })}
          desc={cell.weeks.map(weekLabel).join(', ')}
          onPress={() => navigate('class', { cell })} />)}
      </SettingsGroup>}
      {!!subjects.length && <View style={surface}>
        {ordered.map((item, index) => <View key={item.key}>
          {index > 0 && <View style={[styles.separator, { backgroundColor: colors.borderColor }]} />}
          <ReviewRow testID={'recognized-subject-' + index} colors={colors} label={subjectName(item)}
            detail={countLabel(item.count)} icon={mark(item)}
            warning={summarizeIssues(item.problems)}
            onPress={() => openSubject(item)} />
        </View>)}
      </View>}
      {addButton}
      <AppButton {...button} fullWidth label={t('common.done', lang)} onPress={overview} />
    </View>;
  }

  const settingsIssue = issues.get('group') || issues.get('name') || issues.get('repeat') || issues.get('cycle');
  const timeProblems = slots.map((_, index) => issues.get('slot' + index)).filter(Boolean);
  if (needsDuration && !timeProblems.includes('missing_ends')) timeProblems.push('missing_ends');
  const timingWarning = slots.length && draft.slots.every(slot => !slot.start && !slot.end)
    ? copy('missing_bells') : needsDuration && timeProblems.every(issue => issue === 'missing_ends')
      ? copy('missing_duration') : summarizeIssues(timeProblems);
  const timeSummary = slots.length && [
    t('settings.schedule_editor.timing.slots', lang, { count: slots.length }),
    slots.every(Boolean) && clock.range(slots[0].start, slots.at(-1).end),
  ].filter(Boolean).join(' · ');
  const blocks = [
    { view: 'schedule', Icon: CalendarBlank, label: copy(issues.has('group') ? 'group' : 'settings'), warning: settingsIssue && copy(settingsIssue),
      detail: [draft.name.trim(), draft.group, t('share.week_calendar_weeks', lang, { count: draft.repeat })].filter(Boolean).join(' · ') },
    (slots.length || needsDuration) && { view: 'timing', Icon: Clock, label: copy('bells'), warning: timingWarning,
      detail: timeSummary || null },
    !issues.has('group') && { view: 'classes', Icon: BookOpen, label: copy('classes'), warning: classWarning,
      detail: classSummary.join(' · ') },
  ].filter(Boolean).sort((a, b) => Number(!!b.warning) - Number(!!a.warning));

  return <View style={styles.stack}>
    <View style={styles.heading}>
      <Text style={[TYPE.title, styles.flex, { color: colors.textColor }]} accessibilityRole="header">
        {copy('review_title')}
      </Text>
      {sources.some(file => file.photo) && <IconButton themeColors={colors} icon={Images} accessibilityLabel={copy('show_photo')}
        tooltip={copy('show_photo')} onPress={() => navigate('original')} />}
    </View>
    <Text style={muted}>{copy(exampleOnly ? 'example_notice' : fromAI ? 'ai_warning' : 'verify')}</Text>
    {blocks.map(({ view, label, Icon, detail, warning }) => (
      <View key={view} style={[surface, !!warning && [styles.warning, { borderColor: colors.dangerColor }]]}>
        <ReviewRow testID={view === 'timing' ? 'recognition-times' : 'recognition-' + view}
          colors={colors} label={label} detail={detail} warning={warning} alert={view === 'classes' && !!mismatch}
          icon={<View style={[styles.subjectIcon, { backgroundColor: warning ? colors.dangerSoft : colors.accentSoft }]}>
            <Icon size={22} color={warning ? colors.dangerColor : colors.accentTextColor} />
          </View>}
          onPress={() => navigate(view)} />
      </View>
    ))}
    {draft.dated && <Text style={muted}>{copy('dated')}</Text>}
    {draft.unmatchedLinks && <Text style={muted}>{copy('unmatched_links')}</Text>}
    {!countMismatch && draft.partial && <Text style={muted}>{copy('partial')}</Text>}
    {notice}
    <AppButton themeColors={colors} fullWidth size="lg" label={copy('preview')} onPress={() => onPreview(draft)} disabled={!!issues.size} />
    {original && draft !== original && <AppButton {...button} fullWidth icon={ArrowCounterClockwise}
      label={copy('restore')} onPress={onReset} />}
    {reused && <Text style={muted}>{copy('reused')}</Text>}
    {children}
  </View>;
}

const styles = StyleSheet.create({
  stack: { gap: 12 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  reviewRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, paddingHorizontal: 14, gap: 12 },
  flex: { flex: 1, minWidth: 0 },
  description: { flex: 1, minWidth: 0, gap: 2 },
  rowTitle: { fontSize: 15, fontWeight: '600', lineHeight: 20 },
  meta: { marginTop: 6, marginBottom: 20, paddingHorizontal: 4 },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: 64 },
  surface: { borderRadius: RADIUS.card, overflow: 'hidden' },
  warning: { borderWidth: 1 },
  subjectIcon: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 11 },
  photo: { width: '100%', height: 480 },
});
