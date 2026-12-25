import React, { useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { CalendarBlank, Check } from 'phosphor-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import BottomSheet, { SheetScrollView } from '../../../components/ui/BottomSheet';
import CloseButton from '../../../components/ui/CloseButton';
import AppButton from '../../../components/ui/AppButton';
import AppDateTimePicker from '../../../components/ui/AppDateTimePicker';
import { dateToTimeString, timeStringToDate } from '../../../components/ui/TimeFieldPicker';
import WebTimePicker from '../../../components/ui/WebTimePicker';
import TabSwitcher from '../../../components/ui/TabSwitcher';
import SettingsGroup from '../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../components/ui/SettingsKit/SettingsRow';
import CalendarSheet from '../../../components/CalendarSheet/CalendarSheet';
import { buildScheduleSlots, calculateScheduleWeek, extendScheduleSlots, getScheduleDayIndex, normalizeScheduleRepeat } from '../../../utils/scheduleTime';
import { getLessonSeriesContext } from '../../../utils/lessonRecurrence';
import { planLessonMove } from '../../../utils/scheduleLessonMove';
import { useTimeFormat } from '../../../context/TimeFormatContext';
import { t } from '../../../utils/i18n';
import useWindowClass from '../../../hooks/useWindowClass';
import { getFittedSheetSnapPoints, getSafeBottomPadding, isWindowAtLeast, SHEET_HANDLE_HEIGHT } from '../../../config/layoutMetrics';
import { SHEET_HEADER, SURFACE } from '../../../config/uiTokens';
import LessonScopeSelector from './LessonScopeSelector';
import WeekdayChoice from './WeekdayChoice';

export default function LessonMoveSheet({ draft, schedule, themeColors, lang, onClose, onMove, onSwap }) {
  const clock = useTimeFormat();
  const { source } = draft;
  const [date, setDate] = useState(draft.date || source.date);
  const originalTarget = source.lesson.slotNumber != null ? { slotNumber: source.lesson.slotNumber }
    : { startTime: source.lesson.timeInfo.start, endTime: source.lesson.timeInfo.end };
  const initialTarget = draft.target || originalTarget;
  const [timeMode, setTimeMode] = useState(initialTarget.slotNumber != null ? 'slot' : 'custom');
  const [slotNumber, setSlotNumber] = useState(initialTarget.slotNumber || source.lesson.slotNumber || 1);
  const [customTime, setCustomTime] = useState({
    startTime: initialTarget.startTime || source.lesson.timeInfo.start,
    endTime: initialTarget.endTime || source.lesson.timeInfo.end,
  });
  const [pickerField, setPickerField] = useState(null);
  const target = useMemo(() => timeMode === 'slot' ? { slotNumber } : customTime, [customTime, slotNumber, timeMode]);
  const [scope, setScope] = useState('week');
  const [calendarVisible, setCalendarVisible] = useState(false);
  const [slotsVisible, setSlotsVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const insets = useSafeAreaInsets();
  const { height: windowHeight, windowClass, supportsWideLayout } = useWindowClass();
  const split = supportsWideLayout && isWindowAtLeast(windowClass, 'expanded');
  const submissionStarted = useRef(false);
  const weekNumber = calculateScheduleWeek(schedule, source.date);
  // With one week there is no cycle to speak of: the class just moves to another day or time.
  const cycle = normalizeScheduleRepeat(schedule.repeat) > 1;
  const context = useMemo(() => getLessonSeriesContext(schedule, getScheduleDayIndex(source.date), weekNumber, source.lesson.index), [schedule, source, weekNumber]);
  const slotSchedule = extendScheduleSlots(schedule, target.slotNumber);
  const slots = buildScheduleSlots(slotSchedule.start_time, slotSchedule.duration, slotSchedule.breaks, slotSchedule.slotDurations);
  const plan = useMemo(() => planLessonMove(schedule, source, date, target, scope), [date, schedule, scope, source, target]);
  const targetTime = target.slotNumber != null ? slots.find(slot => slot.number === target.slotNumber)
    : { start: target.startTime, end: target.endTime };
  const dateLabel = `${date.toLocaleDateString(t('locale', lang), { weekday: 'long' })} · ${t('common.week', lang, { week: calculateScheduleWeek(schedule, date) })}`;
  // A class already dropped beside another one is not asked again whether they should trade places.
  const canSwap = Boolean(onSwap && plan.swapPartner && !draft.beside);
  const submit = () => {
    if (submissionStarted.current || (plan.status !== 'available' && !plan.canOverlap)) return;
    submissionStarted.current = true;
    setSubmitting(true);
    if (onMove(source, date, target, scope, plan.canOverlap ? 'overlap' : undefined) === false) {
      submissionStarted.current = false;
      setSubmitting(false);
    }
  };
  const submitSwap = async () => {
    if (submissionStarted.current || !canSwap) return;
    submissionStarted.current = true;
    setSubmitting(true);
    try {
      if (await onSwap(source, plan.swapPartner) === false) {
        submissionStarted.current = false;
        setSubmitting(false);
      }
    } catch {
      submissionStarted.current = false;
      setSubmitting(false);
    }
  };
  const choices = slots.map(slot => ({ slotNumber: slot.number, label: `${t('schedule.lesson_editor.slot_number', lang, { number: slot.number })} · ${clock.range(slot.start, slot.end)}` }));
  const selectedChoice = choices.find(choice => choice.slotNumber === slotNumber);
  const timeError = plan.reason === 'time' && timeMode === 'custom';
  const renderCustomField = field => {
    const label = t(field === 'startTime' ? 'schedule.main_screen.start_time' : 'schedule.main_screen.end_time', lang);
    const value = customTime[field];
    if (Platform.OS === 'web') return <View key={field} style={styles.timeField}>
      <Text style={{ color: themeColors.textColor2, fontSize: 13 }}>{label}</Text>
      <WebTimePicker label={label} value={value} lang={lang} themeColors={themeColors} invalid={timeError}
        onChange={(time) => setCustomTime(previous => ({ ...previous, [field]: time }))} />
    </View>;
    return <View key={field}>
      <SettingsRow label={label} value={clock.time(value)} onPress={() => setPickerField(pickerField === field ? null : field)} themeColors={themeColors} />
      {pickerField === field && <AppDateTimePicker value={timeStringToDate(value)} mode="time" display={Platform.OS === 'ios' ? 'spinner' : 'default'}
        style={{ height: 160 }} onChange={(event, selected) => {
          if (Platform.OS === 'android') setPickerField(null);
          const time = dateToTimeString(selected);
          if (time !== null && event.type !== 'dismissed' && (Platform.OS !== 'android' || event.type === 'set')) {
            setCustomTime(previous => ({ ...previous, [field]: time }));
          }
        }} />}
    </View>;
  };
  const preview = <SettingsGroup title={t('schedule.scope.preview', lang)} themeColors={themeColors}>
    {plan.entries.map(entry => <Text key={entry.week} style={[styles.previewLine, { color: entry.blocked ? themeColors.dangerColor : themeColors.textColor }]}>
      {entry.blocked ? `${t('schedule.scope.overlap', lang)} · ` : ''}
      {t(cycle ? 'schedule.scope.move_line' : 'schedule.scope.move_line_single', lang, { week: entry.week, day: entry.date.toLocaleDateString(t('locale', lang), { weekday: 'short' }),
        from: clock.range(entry.card.timeInfo.start, entry.card.timeInfo.end, '–'), targetWeek: entry.placement.weekNumber,
        targetDay: entry.targetDate.toLocaleDateString(t('locale', lang), { weekday: 'short' }), to: clock.range(targetTime?.start, targetTime?.end, '–') || '—' })}
    </Text>)}
    {plan.status !== 'available' && !timeError && <Text accessibilityLiveRegion="polite" style={[styles.message, { color: themeColors.textColor2 }]}>
      {t(plan.canOverlap ? 'schedule.scope.move_overlap_hint' : plan.status === 'source' ? 'schedule.scope.same_place' : 'schedule.scope.move_blocked', lang)}
    </Text>}
  </SettingsGroup>;
  const footerBottomPadding = split ? 16 : getSafeBottomPadding(insets.bottom, 16, 10);
  const phoneSizing = getFittedSheetSnapPoints({
    contentHeight: SHEET_HANDLE_HEIGHT + 472 + (context.selection.weeks.length > 1 ? 86 : cycle ? 44 : 0) + (slotsVisible ? 200 : 0) + (pickerField ? 170 : 0) + footerBottomPadding,
    windowHeight,
    topInset: insets.top,
    minHeight: 420,
    initialMaxRatio: 1,
    alwaysExpandable: true,
  });
  return <>
    <BottomSheet visible onClose={onClose}
      snapPoints={split ? ['48%', '90%'] : phoneSizing.snapPoints}
      initialSnapIndex={split ? 1 : phoneSizing.initialSnapIndex}
      maxWidth={split ? SURFACE.dialogWidth.xl : SURFACE.dialogWidth.lg}
      backgroundColor={themeColors.backgroundColor2} handleColor={themeColors.textColor3} accessibilityLabel={t('schedule.scope.move_title', lang)}
      header={<View style={[SHEET_HEADER.row, { padding: 16 }]}>
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '600', color: themeColors.textColor }}>{t('schedule.scope.move_title', lang)}</Text>
          <Text style={{ color: themeColors.textColor2, marginTop: 4 }}>{schedule.subjects?.find(subject => subject.id === source.lesson.subjectId)?.name}</Text>
        </View>
        <CloseButton themeColors={themeColors} onPress={onClose} />
      </View>}
      floatingHeader={Platform.OS === 'ios'}>
      <View style={[styles.body, split && styles.columns]}>
      <SheetScrollView underHeader style={styles.column} contentContainerStyle={styles.scrollContent}>
        {context.selection.weeks.length > 1 && <LessonScopeSelector weekNumber={weekNumber} weeks={context.selection.weeks} scope={scope} onChange={setScope} themeColors={themeColors} lang={lang} />}
        <SettingsGroup title={t('schedule.scope.destination', lang)} themeColors={themeColors}>
          <WeekdayChoice date={date} onChange={setDate} label={t('schedule.lesson_editor.day', lang)} themeColors={themeColors} lang={lang} style={styles.days} />
          {cycle && <SettingsRow label={t('schedule.scope.date', lang)} value={dateLabel} icon={CalendarBlank} onPress={() => setCalendarVisible(true)} themeColors={themeColors} />}
          <View style={{ padding: 12 }}>
            <TabSwitcher tabs={[{ id: 'slot', label: t('schedule.lesson_editor.time_default', lang) }, { id: 'custom', label: t('schedule.lesson_editor.time_custom', lang) }]}
              activeTab={timeMode} themeColors={themeColors} style={styles.timeMode} onTabPress={mode => { setTimeMode(mode); setSlotsVisible(false); setPickerField(null); }} />
          </View>
          {timeMode === 'slot' ? <>
          <SettingsRow label={t('schedule.scope.time', lang)} value={selectedChoice?.label} valuePosition="below" accessibilityState={{ expanded: slotsVisible }}
            onPress={() => setSlotsVisible(value => !value)} themeColors={themeColors} />
          {slotsVisible && choices.map(choice => {
            const checked = slotNumber === choice.slotNumber;
            return <SettingsRow key={choice.slotNumber} label={choice.label} themeColors={themeColors} showCaret={false}
              accessibilityRole="radio" accessibilityState={{ checked }} aria-checked={checked} onPress={() => { setSlotNumber(choice.slotNumber); setSlotsVisible(false); }}
              rightContent={checked ? <Check size={22} color={themeColors.accentTextColor} /> : undefined} />;
          })}
          </> : <View style={Platform.OS === 'web' ? styles.timeFields : undefined}>
            {['startTime', 'endTime'].map(renderCustomField)}
          </View>}
          {timeError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.message, { color: themeColors.dangerColor }]}>
            {t('schedule.lesson_editor.invalid_time', lang)}
          </Text>}
        </SettingsGroup>
        {!split && preview}
      </SheetScrollView>
      {split && <SheetScrollView underHeader testID="lesson-move-preview" style={[styles.column, { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: themeColors.borderColor }]}
        contentContainerStyle={styles.scrollContent}>{preview}</SheetScrollView>}
      </View>
      <View style={[styles.footer, { paddingBottom: footerBottomPadding, borderTopColor: themeColors.borderColor }]}>
        {/* The scope choice above already explains the cycle. */}
        {cycle && context.selection.weeks.length <= 1 && <Text style={[styles.cycleHint, { color: themeColors.textColor2 }]}>{t('schedule.scope.cycle_hint', lang)}</Text>}
        {canSwap ? (
          <View style={[styles.footerActions, split && styles.wideActions]}>
            <AppButton
              variant="secondary"
              label={t('schedule.lesson_editor.place_beside', lang)}
              themeColors={themeColors}
              style={styles.footerActionButton}
              disabled={submitting}
              onPress={submit}
            />
            <AppButton
              label={t('schedule.lesson_editor.slot_swap', lang)}
              themeColors={themeColors}
              style={styles.footerActionButton}
              disabled={submitting}
              onPress={submitSwap}
            />
          </View>
        ) : (
          <AppButton fullWidth={!split} label={t(plan.canOverlap ? 'schedule.lesson_editor.place_beside' : 'schedule.lesson_viewer.move', lang)} themeColors={themeColors}
            style={split ? styles.wideAction : undefined} disabled={(plan.status !== 'available' && !plan.canOverlap) || submitting} onPress={submit} />
        )}
      </View>
    </BottomSheet>
    {calendarVisible && <CalendarSheet visible currentDate={date} customSchedule={schedule} onClose={() => setCalendarVisible(false)}
      onDateSelect={value => { setDate(value); setCalendarVisible(false); }} />}
  </>;
}

const styles = StyleSheet.create({
  body: { flex: 1, minHeight: 0 },
  columns: { flexDirection: 'row' },
  column: { flex: 1, minWidth: 0 },
  scrollContent: { padding: 16, paddingBottom: 24 },
  days: { padding: 12 },
  timeMode: { marginBottom: 0 },
  timeFields: { flexDirection: 'row', gap: 12, padding: 12 },
  timeField: { flex: 1, minWidth: 0, gap: 6 },
  previewLine: { padding: 16, fontSize: 14, lineHeight: 21 },
  message: { padding: 12, fontSize: 14, lineHeight: 20 },
  footer: { padding: 16, borderTopWidth: Platform.OS === 'ios' ? 0 : 1, alignItems: 'flex-end' },
  footerActions: { flexDirection: 'row', gap: 10, alignSelf: 'stretch' },
  wideActions: { alignSelf: 'flex-end', minWidth: 320 },
  footerActionButton: { flex: 1 },
  cycleHint: { alignSelf: 'stretch', fontSize: 13, lineHeight: 18, marginBottom: 8 },
  wideAction: { minWidth: 260, alignSelf: 'flex-end' },
});
