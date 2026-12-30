import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Platform } from 'react-native';
import TextInput from './ui/AppTextInput';
import DateTimePicker from './ui/AppDateTimePicker';
import { dateToTimeString, timeStringToDate } from './ui/TimeFieldPicker';
import WebTimePicker from './ui/WebTimePicker';
import { ArrowCounterClockwise, Clock, Hourglass, Plus, Minus, Trash, WarningCircle } from 'phosphor-react-native';
import AppButton from './ui/AppButton';
import IconButton from './ui/IconButton';
import SettingsGroup from './ui/SettingsKit/SettingsGroup';
import SettingsRow from './ui/SettingsKit/SettingsRow';
import TabSwitcher from './ui/TabSwitcher';
import { CONTROL_HEIGHT, RADIUS } from '../config/uiTokens';
import { useTimeFormat } from '../context/TimeFormatContext';
import { t } from '../utils/i18n';
import { appendScheduleSlot, createScheduleTimingDraft, describeScheduleSlots, formatMinutesToTime, MAX_LESSON_SLOTS, parseTimeToMinutes, updateScheduleSlotTime } from '../utils/scheduleTime';
import { triggerHaptic } from '../utils/haptics';

const DAY_MINUTES = 24 * 60;
const STEP_MINUTES = 5;
const MAX_MINUTES = 600;
// From this list width a slot fits on one line: number, start and end, and its length.
const ONE_LINE_WIDTH = 460;
export const DURATION_PRESETS = [45, 60, 80, 90];
const BREAK_PRESETS = [0, 5, 10, 15, 20];
const isWeb = Platform.OS === 'web';

const isInRange = (number, minimum) => String(number ?? '').trim() !== '' && Number.isInteger(Number(number))
  && Number(number) >= minimum && Number(number) <= MAX_MINUTES;

// `slotLessons` counts the saved classes in each slot number. Removing slots that hold any asks `confirm` first.
// `section` renders only the day overview or only the slot settings, for screens that place the overview elsewhere.
export default function ScheduleTimeEditor({
  value, onChange, themeColors, lang, mode = 'light', title, slotLessons = {}, confirm, active = true, slotNumber, section = 'all',
}) {
  const clock = useTimeFormat();
  const [bulkExpanded, setBulkExpanded] = useState(false);
  const [picker, setPicker] = useState(null);
  const [timeError, setTimeError] = useState(null);
  const [listWidth, setListWidth] = useState(0);
  const described = describeScheduleSlots(value.start_time, value.breaks, value.slotDurations);
  // While a length or break is out of range no time can be edited, so none is shown.
  const fieldsValid = described.every((slot) => slot.durationValid && slot.breakValid);
  const layout = fieldsValid ? described : described.map(({ number }) => ({ number, start: null, end: null, overflow: false }));
  const count = layout.length;
  const singleSlot = Number.isInteger(slotNumber);
  const oneLine = listWidth >= ONE_LINE_WIDTH + (clock.is24Hour ? 0 : 60);
  const overflow = layout.filter((slot) => slot.overflow);
  const fittingCount = count - overflow.length;
  const canTrim = !singleSlot && overflow.length > 0 && fittingCount >= 1;
  const nextTiming = !singleSlot && count < MAX_LESSON_SLOTS ? appendScheduleSlot(value) : null;
  const nextSlot = nextTiming ? describeScheduleSlots(nextTiming.start_time, nextTiming.breaks, nextTiming.slotDurations).at(-1) : null;
  const uniformDuration = value.slotDurations.every((duration) => Number(duration) === Number(value.slotDurations[0]));
  const uniformBreak = value.breaks.every((gap) => Number(gap) === Number(value.breaks[0]));
  const defaults = createScheduleTimingDraft();
  const isDefault = value.start_time === defaults.start_time
    && value.slotDurations.map(Number).join() === defaults.slotDurations.join()
    && value.breaks.map(Number).join() === defaults.breaks.join();
  const limit = clock.time('23:59');
  const copy = (key, params) => t(`settings.schedule_editor.timing.${key}`, lang, { limit, ...params });
  const minutes = t('schedule.main_screen.minutes', lang);
  const nextDay = copy('next_day');
  const errorColor = themeColors.dangerColor;

  useEffect(() => {
    if (!active) setPicker(null);
  }, [active]);

  const commit = (next) => {
    setTimeError(null);
    onChange(next);
  };
  const setDuration = (text, index) => {
    setPicker(null);
    const numeric = text.replace(/[^0-9]/g, '').slice(0, 3);
    commit(index === undefined
      ? { ...value, duration: numeric, slotDurations: value.slotDurations.map(() => numeric) }
      : { ...value, duration: index === 0 ? numeric : value.duration, slotDurations: value.slotDurations.map((duration, i) => i === index ? numeric : duration) });
  };
  const setBreak = (text, index) => {
    setPicker(null);
    const numeric = text.replace(/[^0-9]/g, '').slice(0, 3);
    commit({ ...value, breaks: value.breaks.map((gap, i) => index === undefined || i === index ? numeric : gap) });
  };
  const openPicker = (index, field, header = false) => {
    const time = index === 0 && field === 'start' ? value.start_time : layout[index]?.[field];
    if (!time) return;
    triggerHaptic('selection');
    setTimeError(null);
    setPicker({ index, field, time, header });
  };
  const explainRejectedTime = (index, field, time) => {
    const picked = parseTimeToMinutes(time);
    const slot = layout[index];
    const previous = layout[index - 1];
    if (field === 'end' && slot?.start && slot.startMinutes < DAY_MINUTES && picked <= slot.startMinutes) return copy('end_before_start');
    if (field === 'start' && previous?.end && previous.endMinutes < DAY_MINUTES && picked < previous.endMinutes) {
      return copy('start_before_previous', { time: clock.time(previous.end) });
    }
    return copy('time_overflow');
  };
  const applyTime = (index, field, time) => {
    const next = updateScheduleSlotTime(value, index, field, time);
    if (!next) return explainRejectedTime(index, field, time);
    commit(next);
    return null;
  };
  const commitTime = (time) => {
    const message = applyTime(picker.index, picker.field, time);
    if (message) setTimeError({ ...picker, message });
    return !message;
  };
  const addSlot = () => {
    if (!nextTiming) return;
    triggerHaptic('selection');
    setPicker(null);
    commit({ ...value, ...nextTiming });
  };
  // Resolves whether the slots after `keep` may go: at once when they hold no classes, otherwise when confirmed.
  const confirmRemoval = async (keep) => {
    const from = keep + 1;
    const lessons = layout.slice(keep).reduce((total, slot) => total + (slotLessons[slot.number] || 0), 0);
    if (!lessons) return true;
    return !!(await confirm?.({
      title: from === count ? copy('remove_title_one', { number: from }) : copy('remove_title_many', { from, to: count }),
      message: copy(from === count ? 'remove_lessons_one' : 'remove_lessons_many', { count: lessons }),
      confirmLabel: t('common.delete', lang),
      destructive: true,
    }));
  };
  const keepSlots = async (keep) => {
    if (keep < 1 || keep >= count) return;
    setPicker(null);
    if (!(await confirmRemoval(keep))) return;
    triggerHaptic('selection');
    commit({ ...value, slotDurations: value.slotDurations.slice(0, keep), breaks: value.breaks.slice(0, keep - 1) });
  };
  const resetSlots = async () => {
    setPicker(null);
    if (!(await confirmRemoval(defaults.slotDurations.length))) return;
    triggerHaptic('selection');
    commit({ ...value, ...defaults });
  };

  const numberInput = (label, number, onChangeText) => (
    <TextInput
      accessibilityLabel={label}
      style={[styles.numberInput, { color: themeColors.textColor }]}
      value={String(number ?? '')}
      onChangeText={onChangeText}
      keyboardType="number-pad"
      inputMode="numeric"
      returnKeyType="done"
      maxLength={3}
      selectTextOnFocus
    />
  );
  // Steps snap to whole multiples of five minutes, so 47 goes to 45 or 50.
  const stepper = ({ label, number, minimum, onSet }) => {
    const valid = isInRange(number, minimum);
    const current = valid ? Number(number) : minimum;
    const down = Math.max(minimum, Math.ceil(current / STEP_MINUTES) * STEP_MINUTES - STEP_MINUTES);
    const up = Math.min(MAX_MINUTES, Math.floor(current / STEP_MINUTES) * STEP_MINUTES + STEP_MINUTES);
    return (
      <View style={styles.stepperField}>
        <View style={[styles.stepper, { backgroundColor: themeColors.backgroundColor, borderColor: valid ? themeColors.borderColor : errorColor }]}>
          <IconButton icon={Minus} size={CONTROL_HEIGHT.md} iconSize={16} themeColors={themeColors} haptic="selection"
            accessibilityLabel={copy('step_down', { label })} disabled={valid && current <= minimum} onPress={() => onSet(String(down))} />
          {numberInput(label, number, onSet)}
          <Text style={[styles.unit, { color: themeColors.textColor2 }]}>{minutes}</Text>
          <IconButton icon={Plus} size={CONTROL_HEIGHT.md} iconSize={16} themeColors={themeColors} haptic="selection"
            accessibilityLabel={copy('step_up', { label })} disabled={valid && current >= MAX_MINUTES} onPress={() => onSet(String(up))} />
        </View>
        {!valid && <Text accessibilityRole="alert" accessibilityLiveRegion="polite"
          style={[styles.fieldError, { color: errorColor }]}>{copy(minimum ? 'duration_range' : 'break_range')}</Text>}
      </View>
    );
  };

  const renderPickerActions = () => (
    <View style={styles.pickerActions}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={t('common.done', lang)}
        style={styles.textButton} onPress={() => { if (commitTime(picker.time)) setPicker(null); }}>
        <Text style={[styles.buttonText, { color: themeColors.accentTextColor }]}>{t('common.done', lang)}</Text>
      </TouchableOpacity>
    </View>
  );
  const renderPicker = (index, field, header = false) => {
    if (!active || picker?.index !== index || picker.field !== field || picker.header !== header) return null;
    const date = timeStringToDate(picker.time);
    if (Platform.OS === 'android') return (
      <DateTimePicker
        value={date} mode="time"
        positiveButton={{ textColor: themeColors.accentColor }}
        negativeButton={{ textColor: themeColors.textColor2 }}
        onChange={(event, selected) => {
          const time = dateToTimeString(selected);
          if (event.type === 'set' && time !== null) commitTime(time);
          setPicker(null);
        }}
      />
    );
    return (
      <View style={[styles.picker, header && styles.inset]}>
        <DateTimePicker value={date} mode="time" display="spinner"
          themeVariant={mode === 'dark' || mode === 'oled' ? 'dark' : 'light'}
          textColor={themeColors.textColor} style={styles.iosPicker}
          onChange={(_, selected) => {
            const time = dateToTimeString(selected);
            if (time !== null && commitTime(time)) setPicker({ ...picker, time });
          }} />
        {renderPickerActions()}
      </View>
    );
  };
  const renderTimeError = (index, header = false) => timeError?.index === index && timeError.header === header ? (
    <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.error, header && styles.inset, { color: errorColor }]}>{timeError.message}</Text>
  ) : null;

  const timed = layout.filter((slot) => slot.start);
  const complete = timed.length === count && count > 0;
  const lastEnd = timed.at(-1)?.endMinutes;
  const rangeText = complete ? `${clock.range(timed[0].start, timed.at(-1).end, '–')}${lastEnd >= DAY_MINUTES ? ` ${nextDay}` : ''}` : '—';

  const renderTimeline = () => {
    if (!timed.length) return null;
    const from = Math.floor(timed[0].startMinutes / 60) * 60;
    const to = Math.max(from + 60, Math.ceil(lastEnd / 60) * 60);
    const position = (point) => `${((point - from) / (to - from)) * 100}%`;
    const size = (start, end) => `${Math.max(0.6, ((end - start) / (to - from)) * 100)}%`;
    const pastMidnight = to > DAY_MINUTES;
    return (
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={[styles.track, { backgroundColor: themeColors.backgroundColor }]}>
          {pastMidnight && <View style={[styles.trackZone, { left: position(DAY_MINUTES), width: size(DAY_MINUTES, to), backgroundColor: themeColors.dangerSoft }]} />}
          {timed.map((slot) => (
            <View key={slot.number} style={[styles.trackSlot, {
              left: position(slot.startMinutes), width: size(slot.startMinutes, slot.endMinutes),
              borderColor: themeColors.backgroundColor2,
              backgroundColor: slot.overflow ? errorColor : themeColors.accentColor,
              opacity: singleSlot && slot.number !== slotNumber ? 0.3 : 1,
            }]} />
          ))}
          {pastMidnight && <View style={[styles.midnight, { left: position(DAY_MINUTES), backgroundColor: errorColor }]} />}
        </View>
        <View style={styles.trackLabels}>
          <Text style={[styles.trackLabel, { color: themeColors.textColor2 }]}>{clock.time(formatMinutesToTime(from))}</Text>
          <Text style={[styles.trackLabel, { color: pastMidnight ? errorColor : themeColors.textColor2 }]}>
            {to === DAY_MINUTES && clock.is24Hour ? '24:00' : clock.time(formatMinutesToTime(to))}{to > DAY_MINUTES ? ` ${nextDay}` : ''}
          </Text>
        </View>
      </View>
    );
  };

  const overview = (
    <View style={[styles.card, section === 'all' && styles.overview, { backgroundColor: themeColors.backgroundColor2, borderColor: overflow.length ? errorColor : themeColors.borderColor }]}>
      <View style={styles.overviewHeading}>
        <Text style={[styles.range, { color: overflow.length ? errorColor : themeColors.textColor }]}>{rangeText}</Text>
        <Text style={[styles.meta, { color: themeColors.textColor2 }]}>{copy('slots', { count })}</Text>
      </View>
      {renderTimeline()}
      {overflow.length > 0 && (
        <View style={styles.notice}>
          <WarningCircle size={20} color={errorColor} weight="fill" />
          <View style={styles.noticeText}>
            <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.noticeTitle, { color: errorColor }]}>
              {overflow.length === 1 ? copy('overflow_one', { number: overflow[0].number })
                : copy('overflow_many', { from: overflow[0].number, to: overflow.at(-1).number })}
            </Text>
            <Text style={[styles.meta, { color: themeColors.textColor2 }]}>{copy('overflow_hint')}</Text>
          </View>
        </View>
      )}
      {canTrim && <AppButton variant="dangerSoft" icon={Trash} label={copy('trim', { count: overflow.length })}
        themeColors={themeColors} onPress={() => keepSlots(fittingCount)} />}
    </View>
  );

  const renderSlot = (slot, index) => {
    const outside = slot.overflow;
    const badge = (
      <View accessible accessibilityLabel={copy('slot', { number: slot.number })}
        style={[styles.badge, { backgroundColor: outside ? themeColors.dangerSoft : themeColors.accentSoft }]}>
        <Text style={[styles.badgeText, { color: outside ? errorColor : themeColors.accentTextColor }]}>{slot.number}</Text>
      </View>
    );
    const times = (
      <View style={styles.times}>
        {['start', 'end'].map((field) => {
          const time = clock.time(slot[field]);
          const shown = time ? `${time}${slot[`${field}Minutes`] >= DAY_MINUTES ? ` ${nextDay}` : ''}` : '—';
          const open = picker?.index === index && picker.field === field && !picker.header;
          const button = (onPress, expanded) => (
            <TouchableOpacity accessibilityRole="button"
              accessibilityLabel={copy('slot_time', { number: slot.number, field: copy(field), time: shown })}
              disabled={!slot.start} accessibilityState={{ disabled: !slot.start, expanded }} aria-disabled={!slot.start} aria-expanded={expanded}
              style={[styles.timeButton, {
                borderColor: expanded ? themeColors.accentColor : outside ? errorColor : themeColors.borderColor,
                backgroundColor: themeColors.backgroundColor, opacity: slot.start ? 1 : 0.5,
              }]}
              onPress={onPress} activeOpacity={0.7}>
              <Text style={[styles.time, { color: outside ? errorColor : themeColors.textColor }]}>{time || '—'}</Text>
              {slot[`${field}Minutes`] >= DAY_MINUTES && <Text style={[styles.nextDay, { color: errorColor }]}>{nextDay}</Text>}
            </TouchableOpacity>
          );
          return (
            <React.Fragment key={field}>
              {field === 'end' && <Text style={[styles.dash, { color: themeColors.textColor2 }]}>–</Text>}
              {isWeb && active ? (
                <WebTimePicker label={copy(field)} value={slot[field]} lang={lang} themeColors={themeColors}
                  onChange={(time) => applyTime(index, field, time)} renderTrigger={button} />
              ) : button(isWeb ? undefined : () => openPicker(index, field), open)}
            </React.Fragment>
          );
        })}
      </View>
    );
    const length = stepper({
      label: copy('slot_duration', { number: slot.number }), number: value.slotDurations[index], minimum: 1,
      onSet: (text) => setDuration(text, index),
    });
    const remove = !singleSlot && index === count - 1 && (
      <IconButton icon={Trash} size={CONTROL_HEIGHT.compact} iconSize={18} themeColors={themeColors}
        iconColor={count > 1 ? themeColors.textColor2 : undefined}
        accessibilityLabel={copy('remove')} disabled={count <= 1} onPress={() => keepSlots(count - 1)} />
    );
    const lessons = slotLessons[slot.number] > 0 && (
      <Text style={[styles.meta, { color: themeColors.textColor2 }]} numberOfLines={1}>{copy('slot_lessons', { count: slotLessons[slot.number] })}</Text>
    );
    return (
      <View style={[styles.card, { backgroundColor: themeColors.backgroundColor2, borderColor: outside ? errorColor : themeColors.borderColor }]}>
        {oneLine ? (
          <View style={styles.row}>
            {badge}
            {times}
            {lessons}
            <View style={styles.spacer} />
            {length}
            {remove}
          </View>
        ) : (
          <>
            <View style={styles.row}>
              {badge}
              {lessons}
              <View style={styles.spacer} />
              {remove}
            </View>
            <View style={[styles.row, styles.wrapRow]}>
              {times}
              <View style={styles.spacer} />
              {length}
            </View>
          </>
        )}
        {renderPicker(index, 'start')}
        {renderPicker(index, 'end')}
        {renderTimeError(index)}
      </View>
    );
  };

  const renderBreak = (slot, index) => (
    <View style={[styles.breakRow, styles.wrapRow]}>
      <View style={[styles.connector, { backgroundColor: themeColors.borderColor }]} />
      <View style={styles.breakText}>
        <Text style={[styles.breakLabel, { color: themeColors.textColor2 }]}>{t('schedule.day_schedule.break', lang)}</Text>
        <Text style={[styles.meta, { color: themeColors.textColor2 }]}>{clock.time(slot.end) || '—'} → {clock.time(layout[index + 1]?.start) || '—'}</Text>
      </View>
      {stepper({ label: copy('break_after', { number: slot.number }), number: value.breaks[index], minimum: 0, onSet: (text) => setBreak(text, index) })}
    </View>
  );

  if (section === 'overview') return overview;

  const startLabel = t('settings.menu.start_time.title', lang);
  const startRow = (onPress, expanded) => (
    <SettingsRow label={startLabel} value={clock.time(value.start_time)} icon={Clock} themeColors={themeColors}
      onPress={onPress} accessibilityState={expanded === undefined ? undefined : { expanded }} />
  );
  return (
    <View style={styles.container}>
      {!singleSlot && (
        <SettingsGroup title={title} themeColors={themeColors} headerRight={!isDefault && (
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={copy('reset')} accessibilityHint={copy('reset_hint')}
            onPress={resetSlots} style={styles.resetButton} activeOpacity={0.7}>
            <ArrowCounterClockwise size={16} color={themeColors.accentTextColor} weight="bold" />
            <Text style={[styles.buttonText, { color: themeColors.accentTextColor }]}>{t('common.reset', lang)}</Text>
          </TouchableOpacity>
        )}>
          {isWeb && active ? (
            <WebTimePicker label={startLabel} value={value.start_time} lang={lang} themeColors={themeColors}
              onChange={(time) => applyTime(0, 'start', time)} renderTrigger={startRow} />
          ) : startRow(isWeb ? undefined : () => openPicker(0, 'start', true))}
          {renderPicker(0, 'start', true)}
          {renderTimeError(0, true)}
          <SettingsRow label={t('settings.menu.duration.title', lang)}
            desc={copy('bulk_hint')} value={uniformDuration ? `${value.slotDurations[0]} ${minutes}` : copy('different')}
            valuePosition="below"
            icon={Hourglass} themeColors={themeColors} onPress={() => setBulkExpanded(!bulkExpanded)}
            accessibilityState={{ expanded: bulkExpanded }} aria-expanded={bulkExpanded} />
          {bulkExpanded && (
            <View style={styles.bulk}>
              <Text style={[styles.label, { color: themeColors.textColor }]}>{copy('all_durations')}</Text>
              <TabSwitcher tabs={DURATION_PRESETS.map((duration) => ({ id: String(duration), label: String(duration) }))}
                activeTab={uniformDuration ? String(value.slotDurations[0]) : ''}
                onTabPress={(duration) => setDuration(duration)} themeColors={themeColors}
                containerBackgroundColor={themeColors.backgroundColor} containerBorderColor={themeColors.borderColor} />
              <View style={styles.bulkInput}>
                {stepper({ label: copy('all_durations'), number: value.duration, minimum: 1, onSet: (text) => setDuration(text) })}
              </View>
              {count > 1 && <>
                <Text style={[styles.label, { color: themeColors.textColor }]}>{copy('all_breaks')}</Text>
                <TabSwitcher tabs={BREAK_PRESETS.map((gap) => ({ id: String(gap), label: String(gap) }))}
                  activeTab={uniformBreak ? String(value.breaks[0]) : ''}
                  onTabPress={(gap) => setBreak(gap)} themeColors={themeColors}
                  containerBackgroundColor={themeColors.backgroundColor} containerBorderColor={themeColors.borderColor} />
                <View style={styles.bulkInput}>
                  {stepper({ label: copy('all_breaks'), number: value.breaks[0], minimum: 0, onSet: (text) => setBreak(text) })}
                </View>
              </>}
            </View>
          )}
        </SettingsGroup>
      )}

      {section === 'all' && overview}
      <Text style={[styles.hint, { color: themeColors.textColor2 }]}>{copy('hint')}</Text>
      <View onLayout={(event) => setListWidth(event.nativeEvent.layout.width)}>
        {layout.map((slot, index) => (!singleSlot || index === slotNumber - 1) && (
          <View key={slot.number}>
            {renderSlot(slot, index)}
            {index < count - 1 && renderBreak(slot, index)}
          </View>
        ))}
      </View>
      {!singleSlot && (
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={copy('add')}
          accessibilityHint={nextSlot ? clock.range(nextSlot.start, nextSlot.end, '–') : undefined}
          disabled={!nextSlot} accessibilityState={{ disabled: !nextSlot }} aria-disabled={!nextSlot} onPress={addSlot} activeOpacity={0.7}
          style={[styles.addSlot, { borderColor: nextSlot ? themeColors.accentColor : themeColors.borderColor }]}>
          <Plus size={20} color={nextSlot ? themeColors.accentTextColor : themeColors.textColor2} />
          <View style={styles.addText}>
            <Text style={[styles.label, { color: nextSlot ? themeColors.accentTextColor : themeColors.textColor2 }]}>{copy('add')}</Text>
            <Text style={[styles.meta, { color: themeColors.textColor2 }]}>
              {nextSlot ? clock.range(nextSlot.start, nextSlot.end, '–') : count >= MAX_LESSON_SLOTS ? copy('add_limit', { count: MAX_LESSON_SLOTS }) : copy('add_no_room')}
            </Text>
          </View>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { width: '100%' },
  bulk: { padding: 16, gap: 10 },
  bulkInput: { alignItems: 'flex-end' },
  label: { fontSize: 14, fontWeight: '600' },
  meta: { fontSize: 13, lineHeight: 18 },
  hint: { fontSize: 13, lineHeight: 19, marginVertical: 10 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: RADIUS.surface, padding: 12, gap: 10 },
  overview: { marginTop: 0 },
  overviewHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  range: { fontSize: 22, fontWeight: '700', fontVariant: ['tabular-nums'] },
  track: { height: 14, borderRadius: RADIUS.pill, overflow: 'hidden' },
  trackZone: { position: 'absolute', top: 0, bottom: 0 },
  trackSlot: { position: 'absolute', top: 0, bottom: 0, borderRightWidth: 1 },
  midnight: { position: 'absolute', top: 0, bottom: 0, width: 2 },
  trackLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
  trackLabel: { fontSize: 12, fontVariant: ['tabular-nums'] },
  notice: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  noticeText: { flex: 1, gap: 2 },
  noticeTitle: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  wrapRow: { flexWrap: 'wrap' },
  spacer: { flexGrow: 1 },
  badge: { width: 32, height: 32, borderRadius: RADIUS.small, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  times: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dash: { fontSize: 16 },
  timeButton: { minWidth: 68, minHeight: CONTROL_HEIGHT.md, borderRadius: RADIUS.control, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  time: { fontSize: 17, fontWeight: '600', fontVariant: ['tabular-nums'] },
  nextDay: { fontSize: 11, fontWeight: '600', lineHeight: 14 },
  stepperField: { alignItems: 'flex-end' },
  stepper: { flexDirection: 'row', alignItems: 'center', minHeight: CONTROL_HEIGHT.md, borderWidth: StyleSheet.hairlineWidth, borderRadius: RADIUS.control, paddingHorizontal: 4 },
  numberInput: { width: 40, fontSize: 16, fontWeight: '600', textAlign: 'center', paddingVertical: 8, fontVariant: ['tabular-nums'] },
  unit: { fontSize: 13, marginRight: 2 },
  breakRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, paddingLeft: 27, paddingRight: 12 },
  connector: { position: 'absolute', left: 27, top: 0, bottom: 0, width: 2, borderRadius: 1 },
  breakText: { flexGrow: 1, flexShrink: 1, paddingLeft: 14, gap: 2 },
  breakLabel: { fontSize: 14, fontWeight: '600' },
  addSlot: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, marginTop: 10, marginBottom: 12, paddingHorizontal: 14, paddingVertical: 10, borderWidth: 1, borderStyle: 'dashed', borderRadius: RADIUS.surface },
  addText: { flex: 1, gap: 2 },
  picker: { paddingTop: 4 },
  inset: { paddingHorizontal: 16, paddingBottom: 10 },
  iosPicker: { height: 160, width: '100%' },
  pickerActions: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8 },
  // The negative margin keeps the touch target without making the group header taller than its title.
  resetButton: { minHeight: 32, marginVertical: -8, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 4 },
  textButton: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' },
  buttonText: { fontSize: 14, fontWeight: '600' },
  error: { fontSize: 14, lineHeight: 20 },
  fieldError: { fontSize: 12, lineHeight: 18, marginTop: 4 },
});
