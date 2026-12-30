import TabSwitcher from "../../../../../components/ui/TabSwitcher";
import SubjectAppearance from '../ui/SubjectAppearance';
import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, View, Text, Platform, TouchableOpacity } from "react-native";
import TextInput from '../../../../../components/ui/AppTextInput';
import { SheetScrollView } from "../../../../../components/ui/BottomSheet";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import DateTimePicker from '../../../../../components/ui/AppDateTimePicker';
import { dateToTimeString, timeStringToDate } from '../../../../../components/ui/TimeFieldPicker';
import SelectionButton from '../../../../../components/ui/SelectionButton';
import WebTimePicker from '../../../../../components/ui/WebTimePicker';
import {
  BookOpen,
  User,
  Link as LinkIcon,
  Clock,
  Bell,
  Plus,
  PencilSimple,
  CalendarDots,
  CheckSquare,
  Square,
  RadioButton,
  CircleIcon,
  Trash,
} from "phosphor-react-native";
import AppSwitch from "../../../../../components/ui/AppSwitch";
import WeekdayChoice from "../../WeekdayChoice";

import SettingsGroup from "../ui/Group";
import SettingRowEditAction from "../ui/SettingRow";
import SettingsRow from "../../../../../components/ui/SettingsKit/SettingsRow";
import AttachmentManager from "../../../../../components/attachments/AttachmentManager";

import AppButton from "../../../../../components/ui/AppButton";
import IconButton from "../../../../../components/ui/IconButton";
import { CONTROL_HEIGHT, RADIUS, SPACE } from "../../../../../config/uiTokens";
import { getSettingsColumnStyle } from "../../../../../config/layoutMetrics";
import { useBottomSheetSurface } from "../../../../../context/BottomSheetSurfaceContext";
import { useTimeFormat } from "../../../../../context/TimeFormatContext";
import { useScheduleData } from "../../../../../context/ScheduleProvider";
import { useAppDialog } from "../../../../../context/AppDialogContext";
import { t, formatText as interpolate } from "../../../../../utils/i18n";
import { triggerHaptic } from "../../../../../utils/haptics";
import {
  CUSTOM_REMINDER_FALLBACK_MINUTES,
  REMINDER_PRESET_MINUTES,
  clampReminderMinutes,
  getReminderSelectionId,
  resolveEffectiveReminder,
  normalizeSubjectReminder,
} from "../../../../../utils/reminderSettings";
import { formatDurationLabel, formatLessonLocation, formatReminderTime } from "../../../../../utils/scheduleDisplay";
import { NOTIFICATION_TYPES } from "../../../../../config/notificationTypes";
import useNotificationAccess from "../../../../../hooks/useNotificationAccess";
import {
  getDurationMinutes,
  getScheduleWeekNumbers,
  MAX_CONCURRENT_LESSONS,
} from "../../../../../utils/scheduleTime";

// Common class types, offered as one-tap choices beside the free text.
const CLASS_TYPE_PAIRS = [["lecture", "practice"], ["lab", "seminar"]];

export default function LessonEditorMainScreen({
  themeColors,
  scrollOffsetRef,
  split,
  changesBarHeight = 0,
  onDelete,
  onKeyPress,
  selectedSubjectId,
  currentSubject,
  gradients,
  setActivePicker,
  onDirectEdit,
  onEditSubjectColor,
  onPickColor,
  sharedSubject,
  liveAccess,
  getLabel,
  scopes,
  onScopeChange,
  getScopedValue,
  onScopedFieldChange,
  getArrayData,
  instanceData,
  isEditing = false,
  selectedSlotNumbers = Number.isInteger(instanceData?.slotNumber) ? [instanceData.slotNumber] : [],
  defaultTime,
  onTimeChange,
  timeSlots = [],
  nextSlot,
  onAddSlot,
  onEditSlot,
  onSlotChange,
  slotConflict,
  onConflictResolution,
  onTimeModeChange,
  multipleSlots = false,
  onMultipleSlotsChange,
  slotRun,
  oneClass = false,
  onOneClassChange,
  placementDate,
  onDayChange,
  recurrenceSelection,
  onRecurrenceChange,
  scheduleRepeat,
  currentWeekNumber,
  scheduleReminder,
  onSubjectReminderChange,
  attachments,
  onAttachmentsChange,
  onRemoveStoredAttachment,
  onUploadedAttachments,
  onAttachmentUploadStateChange,
  attachmentUploadState,
  attachmentUserId,
  fileLibrary,
  getItemVisual,
  onFileLibraryChange,
  enableFileDrop,
}) {
  const clock = useTimeFormat();
  const { lang, global } = useScheduleData();
  const dialog = useAppDialog();
  const { enableNotifications } = useNotificationAccess();
  const reminderRequestId = useRef(0);
  useEffect(() => () => { reminderRequestId.current += 1; }, [selectedSubjectId]);
  const insets = useSafeAreaInsets();
  const { keyboardOpen } = useBottomSheetSurface();
  const footerInset = keyboardOpen ? 0 : changesBarHeight;
  const iosSettings = Platform.OS === 'ios';
  const [expandedField, setExpandedField] = useState(null);
  // The web ScrollView ignores contentOffset, so returning from a nested screen scrolls back once the form has laid out.
  const scrollRef = useRef(null);
  const scrollRestoredRef = useRef(Platform.OS !== "web");
  const restoreScroll = () => {
    if (scrollRestoredRef.current) return;
    scrollRestoredRef.current = true;
    if (scrollOffsetRef?.current) scrollRef.current?.scrollTo({ y: scrollOffsetRef.current, animated: false });
  };
  const [timeChoicesVisible, setTimeChoicesVisible] = useState(false);
  const customTime = instanceData?.timeMode === "custom";
  const [customSubjectReminderMinutes, setCustomSubjectReminderMinutes] = useState(String(CUSTOM_REMINDER_FALLBACK_MINUTES));

  const safeGetLabel = getLabel || ((type, val) => t('schedule.main_screen.not_defined', lang));

  const isCustomStart = instanceData?.startTime !== undefined;
  const isCustomEnd = instanceData?.endTime !== undefined;

  const currentStart = isCustomStart ? instanceData.startTime : defaultTime?.start;
  const currentEnd = isCustomEnd ? instanceData.endTime : defaultTime?.end;

  const isTimeModified = currentStart !== defaultTime?.start || currentEnd !== defaultTime?.end;

  const duration = getDurationMinutes(currentStart, currentEnd);
  const repeatWeeks = getScheduleWeekNumbers(scheduleRepeat);
  const repeatCount = repeatWeeks.length;
  const selectedRepeatWeeks = recurrenceSelection?.mode === "all"
    ? repeatWeeks
    : (recurrenceSelection?.weeks || []).filter((week) => repeatWeeks.includes(Number(week)));
  const recurrenceValue = recurrenceSelection?.mode === "all"
    ? t('schedule.lesson_editor.repeat_every_week', lang)
    : selectedRepeatWeeks.length <= 4
      ? t('schedule.lesson_editor.repeat_selected_weeks_value', lang, { weeks: selectedRepeatWeeks.join(", ") })
      : t('schedule.lesson_editor.repeat_selected_count', lang, { count: String(selectedRepeatWeeks.length) });
  const subjectReminder = normalizeSubjectReminder(currentSubject?.reminder);
  const reminderSelectionId = currentSubject?.reminder === undefined
    ? "default"
    : getReminderSelectionId(currentSubject.reminder);

  useEffect(() => {
    if (subjectReminder?.enabled && !REMINDER_PRESET_MINUTES.includes(subjectReminder.minutesBefore)) {
      setCustomSubjectReminderMinutes(String(subjectReminder.minutesBefore));
    }
  }, [currentSubject?.id, subjectReminder?.enabled, subjectReminder?.minutesBefore]);

  // An occupied slot asks for a decision in the shared dialog: both classes can keep the time, or one gives way when saving.
  useEffect(() => {
    if (!slotConflict) return undefined;
    let active = true;
    const { timeFull, canSwap, canReplace = true } = slotConflict;
    const subjects = [...new Set((slotConflict.conflicts || []).map(item => safeGetLabel('subject', item.lesson.subjectId)))].filter(Boolean).join(', ');
    const hint = timeFull ? t('schedule.scope.time_full', lang, { count: MAX_CONCURRENT_LESSONS })
      : t('schedule.lesson_editor.slot_occupied_hint', lang);
    const swapHint = isEditing && !timeFull && !canSwap && t('schedule.lesson_editor.slot_swap_unavailable', lang);
    if (timeFull && !canReplace && !canSwap) {
      dialog.alert({ title: t('schedule.scope.time_full_title', lang), message: hint });
      onConflictResolution('cancel');
      return;
    }
    dialog.choose({
      title: t('schedule.lesson_editor.slot_occupied_title', lang, { number: slotConflict.slotNumber }),
      message: [subjects, hint, swapHint].filter(Boolean).join('\n\n'),
      options: [
        ...(timeFull ? [] : [{ label: t('schedule.lesson_editor.place_beside', lang), value: 'overlap', primary: true }]),
        ...(canSwap ? [{ label: t('schedule.lesson_editor.slot_swap', lang), value: 'swap' }] : []),
        ...(canReplace ? [{ label: t(timeFull ? 'schedule.lesson_editor.slot_replace_all' : 'schedule.lesson_editor.slot_replace', lang), value: 'replace', destructive: true }] : []),
      ],
      cancelLabel: t('schedule.lesson_editor.slot_cancel', lang),
    }).then(action => { if (active) onConflictResolution(action || 'cancel'); });
    return () => { active = false; };
  }, [slotConflict]);

  const toggleExpand = (field) => {
    const isClosing = expandedField === field;
    triggerHaptic(isClosing ? "sheetClose" : "expand");
    setExpandedField(isClosing ? null : field);
  };

  const updateRecurrenceMode = (mode) => {
    triggerHaptic("selection");
    const selectedWeek = repeatWeeks.includes(Number(currentWeekNumber))
      ? Number(currentWeekNumber)
      : repeatWeeks[0];
    onRecurrenceChange?.({
      ...recurrenceSelection,
      mode,
      weeks: mode === "all"
        ? repeatWeeks
        : recurrenceSelection?.mode === "selected" && selectedRepeatWeeks.length > 0
          ? selectedRepeatWeeks
          : [selectedWeek],
    });
  };

  const toggleRecurrenceWeek = (week) => {
    const selected = selectedRepeatWeeks.includes(week);
    if (selected && selectedRepeatWeeks.length === 1) {
      triggerHaptic("error");
      return;
    }
    triggerHaptic("selection");
    const weeks = selected
      ? selectedRepeatWeeks.filter((item) => item !== week)
      : [...selectedRepeatWeeks, week].sort((left, right) => left - right);
    onRecurrenceChange?.({
      ...recurrenceSelection,
      mode: "selected",
      weeks,
    });
  };

  const formatSubjectReminderValue = () => {
    const reminder = resolveEffectiveReminder(scheduleReminder, subjectReminder, global?.notificationPreferences);
    const value = formatReminderTime(reminder, lang);
    return reminderSelectionId === "default"
      ? t('schedule.reminders.default_with_value', lang, { value })
      : value;
  };

  const handleSubjectReminderSelection = async (selection) => {
    if (!onSubjectReminderChange) return;
    const request = ++reminderRequestId.current;

    if (selection === "default") {
      triggerHaptic("selection");
      onSubjectReminderChange(undefined);
      return;
    }

    if (selection === "off") {
      triggerHaptic("toggleOff");
      onSubjectReminderChange({ enabled: false });
      return;
    }

    const allowed = await enableNotifications(NOTIFICATION_TYPES.LESSON_REMINDER);
    if (request !== reminderRequestId.current || !allowed) return;

    if (selection === "custom") {
      triggerHaptic("open");
      const minutes = clampReminderMinutes(customSubjectReminderMinutes, CUSTOM_REMINDER_FALLBACK_MINUTES);
      setCustomSubjectReminderMinutes(String(minutes));
      onSubjectReminderChange({ enabled: true, minutesBefore: minutes });
      return;
    }

    triggerHaptic("toggleOn");
    onSubjectReminderChange({
      enabled: true,
      minutesBefore: clampReminderMinutes(selection),
    });
  };

  const handleSubjectCustomReminderChange = (text) => {
    if (!onSubjectReminderChange) return;

    reminderRequestId.current += 1;
    const numericText = text.replace(/[^0-9]/g, '').slice(0, 4);
    const minutes = numericText === '' ? 0 : clampReminderMinutes(numericText, 0);
    const displayValue = numericText === '' ? '' : String(minutes);
    setCustomSubjectReminderMinutes(displayValue);
    onSubjectReminderChange({ enabled: true, minutesBefore: minutes });
  };

  const renderTimeValue = (val, isHighlight) => (
    <Text style={{
        fontSize: 16,
        color: isHighlight ? themeColors.textColor : themeColors.textColor2,
        fontWeight: isHighlight ? '600' : '400'
    }}>
        {clock.time(val) || "—"}
    </Text>
  );

  const renderTimePicker = (field, currentValue) => {
    const date = timeStringToDate(currentValue);

    if (Platform.OS === 'android') {
        return (
            <DateTimePicker
                value={date}
                mode="time"
                positiveButton={{ textColor: themeColors.accentColor }}
                negativeButton={{ textColor: themeColors.textColor2 }}
                onChange={(event, selectedDate) => {
                    setExpandedField(null);
                    const time = dateToTimeString(selectedDate);
                    if (event.type === 'set' && time !== null) onTimeChange(field, time);
                }}
            />
        );
    }

    return (
        <View style={[styles.timePickerContainer, { backgroundColor: themeColors.backgroundColor2, borderTopColor: themeColors.borderColor }]}>
            <DateTimePicker
                value={date}
                mode="time"
                display="spinner"
                onChange={(_, selectedDate) => {
                    const time = dateToTimeString(selectedDate);
                    if (time !== null) onTimeChange(field, time);
                }}
                textColor={themeColors.textColor}
                style={{ height: 160, width: '100%' }}
            />
        </View>
    );
  };

  const renderCustomTimeRow = (field, value) => {
    const label = t(field === 'startTime' ? 'schedule.main_screen.start_time' : 'schedule.main_screen.end_time', lang);
    const isWeb = Platform.OS === 'web';
    const row = (onPress, expanded) => (
      <SettingsRow label={label} rightContent={renderTimeValue(value, isTimeModified)}
        onPress={onPress} themeColors={themeColors} icon={Clock}
        accessibilityLabel={value ? `${label}, ${clock.time(value)}` : undefined}
        accessibilityState={expanded === undefined ? undefined : { expanded }} />
    );
    if (isWeb) return (
      <WebTimePicker label={label} value={value || '08:00'} lang={lang} themeColors={themeColors}
        onChange={(time) => { onTimeChange(field, time); }} renderTrigger={row} />
    );
    return (
      <>
        {row(() => toggleExpand(field), expandedField === field)}
        {expandedField === field && renderTimePicker(field, value)}
      </>
    );
  };

  const scrollContent = [styles.scrollContent, getSettingsColumnStyle(split), {
    paddingBottom: footerInset ? footerInset + SPACE.lg : Math.max(SPACE.xl, insets.bottom + SPACE.lg),
  }];
  const scrollStyle = [styles.content, footerInset > 0 && { marginBottom: -footerInset }];
  const scrollIndicatorInsets = footerInset ? { bottom: footerInset } : undefined;
  const editDetails = !liveAccess || liveAccess.details;
  const editSlots = !liveAccess || liveAccess.slots;
  const showScope = (isEditing || sharedSubject) && (!liveAccess || liveAccess.catalog);
  const { array: teachersArr } = getArrayData("teachers", "people");
  const { array: linksArr } = getArrayData("links", "materials");
  const subjectSettings = !editDetails || liveAccess?.subject === false ? (
    <SettingsGroup themeColors={themeColors}>
      <SettingsRow label={currentSubject.name || t('common.untitled', lang)} icon={BookOpen} themeColors={themeColors}
        value={editDetails ? t('schedule.lesson_editor.change_subject', lang) : [
          getScopedValue('type', 'type'),
          formatLessonLocation(getScopedValue('building', 'location'), getScopedValue('room', 'location'), lang),
          teachersArr.length > 0 && safeGetLabel('teacher', teachersArr),
        ].filter(Boolean).join(' · ')} valuePosition="below"
        onPress={editDetails ? () => setActivePicker('subject') : undefined} />
    </SettingsGroup>
  ) : (
    <SubjectAppearance subject={currentSubject} gradients={gradients} shared={showScope} live={!!liveAccess}
      themeColors={themeColors} openPicker={setActivePicker} onEditBackground={onEditSubjectColor} onPickColor={onPickColor} />
  );
  const deleteSettings = onDelete && (
    <SettingsGroup title={t('settings.sections.danger_zone', lang)} themeColors={themeColors}>
      <SettingsRow label={t('schedule.lesson_editor.delete_class', lang)} icon={Trash} danger showCaret={false}
        themeColors={themeColors} onPress={onDelete} skipHaptic />
    </SettingsGroup>
  );

  const SlotSelectedIcon = multipleSlots ? CheckSquare : RadioButton;
  const SlotIcon = multipleSlots ? Square : CircleIcon;

  const slotLabel = selectedSlotNumbers.length > 1
    ? t('schedule.lesson_editor.selected_slots', lang, { count: selectedSlotNumbers.length })
    : selectedSlotNumbers.length ? t('schedule.lesson_editor.slot_number', lang, { number: selectedSlotNumbers[0] })
      : t('schedule.lesson_editor.slot_choose_or_add', lang);
  const slotTime = selectedSlotNumbers.length > 1
    ? [...selectedSlotNumbers].sort((a, b) => a - b).join(', ')
    : clock.range(currentStart, currentEnd);
  const timeSettings = liveAccess?.time === false ? (
    <SettingsGroup themeColors={themeColors}>
      <SettingsRow themeColors={themeColors} icon={Clock} label={t('schedule.main_screen.time', lang)}
        value={clock.range(currentStart, currentEnd)} valuePosition="below" />
    </SettingsGroup>
  ) : (
    <>
      <SettingsGroup
        themeColors={themeColors}
        title={t('schedule.main_screen.time', lang)}
        onReset={isTimeModified ? () => {
            setExpandedField(null);
            onTimeModeChange("slot");
        } : null}
      >
        {onDayChange && placementDate && (
          <WeekdayChoice date={placementDate} onChange={onDayChange} label={t('schedule.lesson_editor.day', lang)}
            themeColors={themeColors} lang={lang} style={styles.dayChoice} />
        )}
        <View style={styles.timeMode}>
          <TabSwitcher themeColors={themeColors} style={styles.timeTabs} activeTab={customTime ? 'custom' : 'default'}
            tabs={[{ id: 'default', label: t('schedule.lesson_editor.time_default', lang) }, { id: 'custom', label: t('schedule.lesson_editor.time_custom', lang) }]}
            onTabPress={mode => {
              onTimeModeChange(mode === 'custom' ? 'custom' : 'slot');
              setExpandedField(null);
            }} />
        </View>
        {customTime ? <View>
        {renderCustomTimeRow('startTime', currentStart)}
        {renderCustomTimeRow('endTime', currentEnd)}

        <View style={styles.durationContainer}>
          <Text style={[styles.durationText, { color: themeColors.textColor }]}>
            {duration ? formatDurationLabel(duration, lang) : "—"}
          </Text>
        </View>
        </View> : <>
          <SettingsRow label={slotLabel} value={slotTime} valuePosition="below" icon={Clock} themeColors={themeColors}
            accessibilityLabel={[t('schedule.lesson_editor.choose_time', lang), slotLabel, slotTime].filter(Boolean).join(', ')}
            onPress={() => setTimeChoicesVisible(value => !value)} accessibilityState={{ expanded: timeChoicesVisible }} aria-expanded={timeChoicesVisible} />
          {timeChoicesVisible && <View style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 4 }}>
          {timeSlots.length > 0 && timeSlots.every((slot) => slot.occupied) && (
            <Text accessibilityLiveRegion="polite" style={[styles.slotHint, { color: themeColors.textColor2 }]}>
              {t('schedule.lesson_editor.slots_full', lang, { count: timeSlots.length })}
            </Text>
          )}
          <View style={styles.slotGrid}>
            {timeSlots.map((slot) => (
              <View key={slot.number}
                style={[styles.slotOption, { borderColor: selectedSlotNumbers.includes(slot.number) ? themeColors.accentColor : themeColors.borderColor, backgroundColor: slot.occupied ? themeColors.borderColor : themeColors.backgroundColor2 }]}>
              <SelectionButton
                accessibilityRole={multipleSlots ? "checkbox" : "radio"}
                accessibilityLabel={`${t('schedule.lesson_editor.slot_number', lang, { number: slot.number })}, ${clock.range(slot.start, slot.end)}${slot.occupied ? ', ' + t('schedule.lesson_editor.slot_occupied', lang) : ''}`}
                accessibilityHint={editSlots ? t(Platform.OS === 'web' ? 'schedule.lesson_editor.slot_edit_hint_pointer' : 'schedule.lesson_editor.slot_edit_hint', lang) : undefined}
                accessibilityState={{ checked: selectedSlotNumbers.includes(slot.number) }} aria-checked={selectedSlotNumbers.includes(slot.number)}
                onPress={() => onSlotChange(slot.number)}
                onLongPress={editSlots ? () => onEditSlot(slot.number) : undefined}
                style={styles.slotSelect}
              >
                <View style={styles.slotChoiceHeader}>
                  {selectedSlotNumbers.includes(slot.number)
                    ? <SlotSelectedIcon size={18} weight="fill" color={themeColors.accentTextColor} />
                    : <SlotIcon size={18} color={themeColors.textColor2} />}
                  <Text style={{ flex: 1, color: selectedSlotNumbers.includes(slot.number) ? themeColors.accentTextColor : themeColors.textColor, fontWeight: '600' }}>{t('schedule.lesson_editor.slot_number', lang, { number: slot.number })}</Text>
                </View>
                <Text style={{ color: themeColors.textColor2, fontSize: 12 }}>{clock.range(slot.start, slot.end)}</Text>
                {slot.occupied && <Text style={{ color: themeColors.textColor2, fontSize: 12 }}>{t('schedule.lesson_editor.slot_occupied', lang)}</Text>}
              </SelectionButton>
              {editSlots && <IconButton icon={PencilSimple} iconSize={16} iconColor={themeColors.accentTextColor} themeColors={themeColors}
                accessibilityLabel={t('schedule.lesson_editor.slot_edit', lang, { number: slot.number })}
                onPress={() => onEditSlot(slot.number)} style={styles.slotEdit} />}
              </View>
            ))}
          </View>
          {onMultipleSlotsChange && (
            <SettingsRow label={t('schedule.lesson_editor.multiple_slots', lang)}
              desc={multipleSlots && !(oneClass && slotRun) ? t('schedule.lesson_editor.multiple_slots_hint', lang) : undefined}
              themeColors={themeColors} showCaret={false} skipHaptic
              accessibilityRole="switch" accessibilityState={{ checked: multipleSlots }} aria-checked={multipleSlots}
              onPress={() => { triggerHaptic(multipleSlots ? "toggleOff" : "toggleOn"); onMultipleSlotsChange(!multipleSlots); }}
              rightContentPointerEvents="none"
              rightContent={<AppSwitch interactive={false} value={multipleSlots}
                onValueChange={(next) => { triggerHaptic(next ? "toggleOn" : "toggleOff"); onMultipleSlotsChange(next); }}
                themeColors={themeColors} />} />
          )}
          {multipleSlots && slotRun && (
            <SettingsRow label={t('schedule.lesson_editor.one_class', lang)}
              desc={oneClass ? `${clock.range(slotRun.start, slotRun.end)} · ${formatDurationLabel(getDurationMinutes(slotRun.start, slotRun.end), lang)}` : undefined}
              themeColors={themeColors} showCaret={false} skipHaptic
              accessibilityRole="switch" accessibilityState={{ checked: oneClass }} aria-checked={oneClass}
              onPress={() => { triggerHaptic(oneClass ? "toggleOff" : "toggleOn"); onOneClassChange(!oneClass); }}
              rightContentPointerEvents="none"
              rightContent={<AppSwitch interactive={false} value={oneClass}
                onValueChange={(next) => { triggerHaptic(next ? "toggleOn" : "toggleOff"); onOneClassChange(next); }}
                themeColors={themeColors} />} />
          )}
          {editSlots && <>
          <Text style={[styles.slotHint, { color: themeColors.textColor2 }]}>{t(Platform.OS === 'web' ? 'schedule.lesson_editor.slot_edit_hint_pointer' : 'schedule.lesson_editor.slot_edit_hint', lang)}</Text>
          {nextSlot ? <TouchableOpacity accessibilityRole="button"
            accessibilityLabel={`${t('schedule.lesson_editor.slot_add', lang, { number: nextSlot.number })}, ${clock.range(nextSlot.start, nextSlot.end)}`}
            onPress={onAddSlot} activeOpacity={0.7}
            style={[styles.addSlot, { borderColor: themeColors.accentColor }]}>
            <Plus size={20} color={themeColors.accentTextColor} />
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={{ color: themeColors.accentTextColor, fontWeight: '600' }}>{t('schedule.lesson_editor.slot_add', lang, { number: nextSlot.number })}</Text>
              <Text style={{ color: themeColors.textColor2 }}>{clock.range(nextSlot.start, nextSlot.end)}</Text>
            </View>
          </TouchableOpacity> : <Text style={[styles.slotHint, { color: themeColors.textColor2 }]}>{t('schedule.lesson_editor.slot_add_unavailable', lang)}</Text>}
          {nextSlot && <Text style={[styles.slotHint, { color: themeColors.textColor2 }]}>{t('schedule.lesson_editor.slot_add_hint', lang)}</Text>}
          </>}
          </View>}
        </>}
      </SettingsGroup>

      {!isEditing && repeatCount > 1 && <SettingsGroup
        themeColors={themeColors}
        title={t('schedule.lesson_editor.repeat_group', lang)}
      >
        <SettingsRow
          label={t('schedule.lesson_editor.repeat_label', lang)}
          valuePosition="below"
          value={recurrenceValue}
          onPress={repeatCount > 1 ? () => toggleExpand("recurrence") : undefined}
          themeColors={themeColors}
          icon={CalendarDots}
          showCaret={repeatCount > 1}
          accessibilityState={{ expanded: expandedField === "recurrence" }} aria-expanded={expandedField === "recurrence"}
        />

        {repeatCount > 1 && expandedField === "recurrence" && (
          <View style={styles.reminderOptions}>
            <View style={styles.reminderChoiceGrid}>
              {[
                { id: "all", label: t('schedule.lesson_editor.repeat_every_week', lang) },
                { id: "selected", label: t('schedule.lesson_editor.repeat_selected_weeks', lang) },
              ].map((option) => {
                const selected = recurrenceSelection?.mode === option.id;
                return (
                  <SelectionButton
                    key={option.id}
                    style={[
                      styles.reminderChoice,
                      {
                        backgroundColor: selected ? themeColors.accentColor : themeColors.backgroundColor,
                        borderColor: selected ? themeColors.accentColor : themeColors.borderColor,
                      },
                    ]}
                    onPress={() => updateRecurrenceMode(option.id)}
                    accessibilityRole="radio"
                    accessibilityLabel={option.label}
                    accessibilityState={{ selected, checked: selected }} aria-selected={selected} aria-checked={selected}
                  >
                    <Text style={[styles.reminderChoiceText, { color: selected ? themeColors.textOnAccent : themeColors.textColor }]}>
                      {option.label}
                    </Text>
                  </SelectionButton>
                );
              })}
            </View>

            {recurrenceSelection?.mode === "selected" && (
              <>
                <Text style={[styles.recurrenceHelp, { color: themeColors.textColor2 }]}>
                  {t('schedule.lesson_editor.repeat_choose_weeks', lang)}
                </Text>
                <View style={styles.reminderChoiceGrid}>
                  {repeatWeeks.map((week) => {
                    const selected = selectedRepeatWeeks.includes(week);
                    const current = week === Number(currentWeekNumber);
                    const label = interpolate(t('common.week', lang), { week }) + (current ? ' · ' + t('schedule.lesson_editor.current_week', lang) : '');
                    return (
                      <SelectionButton
                        key={week}
                        style={[
                          styles.reminderChoice,
                          styles.recurrenceWeekChoice,
                          {
                            backgroundColor: selected ? themeColors.accentColor : themeColors.backgroundColor,
                            borderColor: selected ? themeColors.accentColor : themeColors.borderColor,
                          },
                        ]}
                        onPress={() => toggleRecurrenceWeek(week)}
                        accessibilityRole="checkbox"
                        accessibilityLabel={label}
                        accessibilityState={{ checked: selected }} aria-checked={selected}
                      >
                        <Text style={[styles.reminderChoiceText, { color: selected ? themeColors.textOnAccent : themeColors.textColor }]}>
                          {current ? t('schedule.lesson_editor.week_now', lang, { week }) : week}
                        </Text>
                      </SelectionButton>
                    );
                  })}
                </View>
              </>
            )}

            <Text style={[styles.recurrenceHelp, { color: themeColors.textColor2 }]}>
              {t('schedule.lesson_editor.repeat_override_hint', lang)}
            </Text>
          </View>
        )}
      </SettingsGroup>}

    </>
  );

  const locationSettings = editDetails && (
    <SettingsGroup themeColors={themeColors} title={t('schedule.main_screen.location', lang)}
      showScopeToggle={showScope} scope={scopes.location} onScopeChange={scope => onScopeChange('location', scope)}>
      <View style={styles.locationFields}>
        {['building', 'room'].map(field => (
          <View key={field} style={styles.locationField}>
            <Text style={[styles.locationLabel, { color: themeColors.textColor2 }]}>{t(`common.${field}`, lang)}</Text>
            <TextInput accessibilityLabel={t(`common.${field}`, lang)} onKeyPress={onKeyPress}
              value={getScopedValue(field, 'location') || ''}
              onChangeText={value => onScopedFieldChange(field, 'location', value)} autoCorrect={false}
              placeholder={t(`schedule.lesson_editor.placeholder_${field}`, lang)} placeholderTextColor={themeColors.textColor3}
              style={[styles.fieldInput, { backgroundColor: themeColors.backgroundColor, borderColor: themeColors.borderColor }]} />
          </View>
        ))}
      </View>
    </SettingsGroup>
  );

  const typeSettings = editDetails && (
    <SettingsGroup
      themeColors={themeColors}
      title={t('common.class_type', lang)}
      showScopeToggle={showScope} scope={scopes.type} onScopeChange={(scope) => onScopeChange('type', scope)}
    >
      <View>
        <TextInput
          accessibilityLabel={t('common.class_type', lang)}
          onKeyPress={onKeyPress}
          value={getScopedValue('type', 'type') || ''}
          onChangeText={value => onScopedFieldChange('type', 'type', value)}
          autoCorrect={false}
          placeholder={t('schedule.lesson_editor.placeholder_type', lang)}
          placeholderTextColor={themeColors.textColor3}
          style={[styles.fieldInput, styles.typeInput, { backgroundColor: themeColors.backgroundColor, borderColor: themeColors.borderColor }]}
        />
        <View style={[styles.reminderChoiceGrid, styles.typeChoices]}>
          {CLASS_TYPE_PAIRS.map(pair => (
            <View key={pair[0]} style={styles.typePair}>
              {pair.map(key => {
                const label = t(`schedule.lesson_types.${key}`, lang);
                const selected = (getScopedValue('type', 'type') || '') === label;
                return (
                  <SelectionButton key={key} accessibilityRole="radio" accessibilityLabel={label}
                    accessibilityState={{ checked: selected }} aria-checked={selected}
                    onPress={() => { triggerHaptic("selection"); onScopedFieldChange('type', 'type', selected ? '' : label); }}
                    style={[styles.reminderChoice, styles.typeChoice, {
                      backgroundColor: selected ? themeColors.accentColor : themeColors.backgroundColor,
                      borderColor: selected ? themeColors.accentColor : themeColors.borderColor,
                    }]}>
                    <Text style={[styles.reminderChoiceText, styles.typeChoiceLabel,
                      { color: selected ? themeColors.textOnAccent : themeColors.textColor }]}>{label}</Text>
                  </SelectionButton>
                );
              })}
            </View>
          ))}
        </View>
      </View>
    </SettingsGroup>
  );

  const peopleSettings = editDetails && (
    <SettingsGroup
      themeColors={themeColors}
      title={t('schedule.main_screen.people', lang)}
      showScopeToggle={showScope} scope={scopes.people} onScopeChange={(scope) => onScopeChange('people', scope)} onAdd={!iosSettings && teachersArr.length ? () => setActivePicker('teacher', teachersArr.length) : undefined}
    >
      {teachersArr.length === 0 && !iosSettings ? (
         <AppButton
           variant="ghost"
           icon={Plus}
           label={t('schedule.lesson_editor.add_teacher', lang)}
           onPress={() => setActivePicker('teacher', teachersArr.length)}
           haptic="open"
           themeColors={themeColors}
           fullWidth
           style={styles.emptyAction}
         />
      ) : (
          teachersArr.map((id, index) => {
              const visual = getItemVisual?.("teacher", id);
              const label = teachersArr.length > 1 ? `${t('schedule.main_screen.teacher', lang)} ${index + 1}` : t('schedule.main_screen.teacher', lang);
              const value = safeGetLabel("teacher", id);
              return (
                <SettingsRow
                    key={`teacher-${id}`}
                    label={label}
                    value={value}
                    valuePosition="below"
                    onPress={() => setActivePicker("teacher", index)}
                    trailingAction={(!liveAccess || liveAccess.catalog) && <SettingRowEditAction label={value || label} themeColors={themeColors} onPress={() => onDirectEdit("teacher", id, index)} />}
                    themeColors={themeColors}
                    icon={visual?.icon || User}
                    iconColor={visual?.color || themeColors.accentColor}
                    iconBgColor={visual?.color ? visual.color + "15" : undefined}
                    iconWeight="bold"
                />
              );
          })
      )}
      {iosSettings && <SettingsRow label={t('schedule.lesson_editor.add_teacher', lang)} icon={Plus} showCaret={false}
        themeColors={themeColors} skipHaptic onPress={() => {
          triggerHaptic('open');
          setActivePicker('teacher', teachersArr.length);
        }} />}
    </SettingsGroup>
  );

  const materialsSettings = !liveAccess && (
    <SettingsGroup
      themeColors={themeColors}
      title={t('schedule.main_screen.materials', lang)}
      showScopeToggle={showScope} scope={scopes.materials} onScopeChange={(scope) => onScopeChange('materials', scope)} onAdd={!iosSettings && linksArr.length ? () => setActivePicker('link', linksArr.length) : undefined}
    >
      {linksArr.length === 0 && !iosSettings ? (
         <AppButton
           variant="ghost"
           icon={Plus}
           label={t('schedule.lesson_editor.add_link', lang)}
           onPress={() => setActivePicker('link', linksArr.length)}
           haptic="open"
           themeColors={themeColors}
           fullWidth
           style={styles.emptyAction}
         />
      ) : (
          linksArr.map((id, index) => {
              const visual = getItemVisual?.("link", id);
              const label = linksArr.length > 1 ? `${t('common.link', lang)} ${index + 1}` : t('common.link', lang);
              const value = safeGetLabel("link", id);
              return (
                <SettingsRow
                    key={`link-${id}`}
                    label={label}
                    value={value}
                    valuePosition="below"
                    onPress={() => setActivePicker("link", index)}
                    trailingAction={<SettingRowEditAction label={value || label} themeColors={themeColors} onPress={() => onDirectEdit("link", id, index)} />}
                    themeColors={themeColors}
                    icon={visual?.icon || LinkIcon}
                    iconColor={visual?.color || themeColors.accentColor}
                    iconBgColor={visual?.color ? visual.color + "15" : undefined}
                    iconWeight="bold"
                />
              );
          })
      )}
      {iosSettings && <SettingsRow label={t('schedule.lesson_editor.add_link', lang)} icon={Plus} showCaret={false}
        themeColors={themeColors} skipHaptic onPress={() => {
          triggerHaptic('open');
          setActivePicker('link', linksArr.length);
        }} />}
    </SettingsGroup>
  );

  const attachmentSettings = !liveAccess && (
    <SettingsGroup
      themeColors={themeColors}
      title={t('attachments.title', lang)}
      showScopeToggle={showScope} scope={scopes.attachments} onScopeChange={(scope) => onScopeChange('attachments', scope)}
    >
      <AttachmentManager
        enableFileDrop={enableFileDrop}
        attachments={attachments}
        onChange={onAttachmentsChange}
        onRemoveStoredAttachment={onRemoveStoredAttachment}
        onUploadedAttachments={onUploadedAttachments}
        onUploadStateChange={onAttachmentUploadStateChange}
        userId={attachmentUserId}
        disabled={attachmentUploadState?.uploading}
        uploadState={attachmentUploadState}
        fileLibrary={fileLibrary}
        onFileLibraryChange={onFileLibraryChange}
        themeColors={themeColors}
        lang={lang}
      />
    </SettingsGroup>
  );

  const reminderSettings = !liveAccess && (
    <SettingsGroup
      themeColors={themeColors}
      title={t('schedule.lesson_editor.scope_global', lang)}
    >
      <SettingsRow
        label={t('schedule.reminders.mode', lang)}
        valuePosition="below"
        value={formatSubjectReminderValue()}
        onPress={() => toggleExpand("reminder")}
        accessibilityState={{ expanded: expandedField === "reminder" }}
        themeColors={themeColors}
        icon={Bell}
      />

      {expandedField === "reminder" && (
        <View style={styles.reminderOptions}>
          <View style={styles.reminderChoiceGrid}>
            {[
              { id: "default", label: t('schedule.reminders.default', lang) },
              { id: "off", label: t('schedule.reminders.off', lang) },
              ...REMINDER_PRESET_MINUTES.map((minutesBefore) => ({
                id: String(minutesBefore),
                label: `${minutesBefore} ${t('schedule.main_screen.minutes', lang)}`,
              })),
              { id: "custom", label: t('common.custom', lang) },
            ].map((option) => {
              const selected = reminderSelectionId === option.id;
              return (
                <SelectionButton
                  key={option.id}
                  style={[
                    styles.reminderChoice,
                    {
                      backgroundColor: selected ? themeColors.accentColor : themeColors.backgroundColor,
                      borderColor: selected ? themeColors.accentColor : themeColors.borderColor,
                    },
                  ]}
                  onPress={() => handleSubjectReminderSelection(option.id)}
                  accessibilityRole="radio"
                  accessibilityLabel={option.label}
                  accessibilityState={{ selected, checked: selected }} aria-selected={selected} aria-checked={selected}
                >
                  <Text style={[styles.reminderChoiceText, { color: selected ? themeColors.textOnAccent : themeColors.textColor }]}>
                    {option.label}
                  </Text>
                </SelectionButton>
              );
            })}
          </View>

          {reminderSelectionId === "custom" && (
            <View style={[styles.reminderInputWrapper, { backgroundColor: themeColors.backgroundColor, borderColor: themeColors.accentColor }]}>
              <TextInput
                style={[styles.reminderInput, { color: themeColors.textColor }]}
                accessibilityLabel={t('schedule.reminders.custom_placeholder', lang)}
                value={customSubjectReminderMinutes}
                onChangeText={handleSubjectCustomReminderChange}
                placeholder={t('schedule.reminders.custom_placeholder', lang)}
                placeholderTextColor={themeColors.textColor2}
                keyboardType="number-pad"
                onKeyPress={onKeyPress}
                maxLength={4}
                returnKeyType="done"
              />
              <Text style={[styles.inputSuffix, { color: themeColors.textColor2 }]}>
                {t('schedule.main_screen.minutes', lang)}
              </Text>
            </View>
          )}
        </View>
      )}
    </SettingsGroup>
  );

  return (
    <SheetScrollView
      ref={scrollRef}
      underHeader
      style={scrollStyle}
      scrollIndicatorInsets={scrollIndicatorInsets}
      contentContainerStyle={scrollContent}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
      bounces={false}
      overScrollMode="never"
      automaticallyAdjustKeyboardInsets
      contentOffset={{ x: 0, y: scrollOffsetRef?.current || 0 }}
      onScroll={(event) => { if (scrollOffsetRef) scrollOffsetRef.current = event.nativeEvent.contentOffset.y; }}
      onContentSizeChange={restoreScroll}
      scrollEventThrottle={32}
    >
      {!selectedSubjectId ? timeSettings : split ? (
        <View style={styles.columnsRow}>
          <View style={styles.column}>
            {subjectSettings}
            {typeSettings}
            {peopleSettings}
            {materialsSettings}
          </View>
          <View style={styles.column}>
            {timeSettings}
            {locationSettings}
            {reminderSettings}
            {attachmentSettings}
          </View>
        </View>
      ) : (
        <View>
          {subjectSettings}
          {timeSettings}
          {typeSettings}
          {locationSettings}
          {reminderSettings}
          {peopleSettings}
          {materialsSettings}
          {attachmentSettings}
        </View>
      )}
      {deleteSettings}
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  dayChoice: { paddingHorizontal: SPACE.sm, paddingVertical: SPACE.sm, gap: SPACE.xs },
  timeMode: { padding: SPACE.sm },
  timeTabs: { marginBottom: 0 },
  slotGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 12 },
  slotOption: { flexBasis: '45%', flexGrow: 1, minWidth: 148, borderWidth: 1, borderRadius: 12 },
  slotSelect: { minHeight: 64, padding: 10, gap: 4 },
  slotChoiceHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingRight: 26 },
  slotEdit: { position: 'absolute', top: 0, right: 0 },
  addSlot: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, padding: 12, borderWidth: 1, borderRadius: 12 },
  slotHint: { fontSize: 13, lineHeight: 18, paddingVertical: 4 },
  content: { flex: 1 },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  columnsRow: { flexDirection: 'row', alignItems: 'flex-start', columnGap: 20 },
  column: { flex: 1, minWidth: 0 },
  locationFields: { flexDirection: 'row', gap: 12, padding: 12 },
  locationField: { flex: 1, minWidth: 0, gap: 6 },
  locationLabel: { fontSize: 13, fontWeight: '600' },
  fieldInput: { minHeight: 48, borderWidth: 1, borderRadius: RADIUS.control, paddingHorizontal: 12, fontSize: 16 },
  typeInput: { margin: 12 },
  typeChoices: { paddingHorizontal: 12, paddingBottom: 12 },
  typePair: { flexDirection: 'row', flexBasis: 216, flexGrow: 1, gap: SPACE.sm },
  typeChoice: { flex: 1, paddingHorizontal: SPACE.xs, paddingVertical: SPACE.xs },
  typeChoiceLabel: { textAlign: 'center' },
  recurrenceHelp: {
    fontSize: 13,
    lineHeight: 18,
    marginTop: 12,
  },
  recurrenceWeekChoice: {
    minWidth: 52,
  },
  timePickerContainer: {
    overflow: 'hidden',
    borderTopWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    paddingBottom: 16,
  },
  reminderOptions: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 16,
  },
  reminderChoiceGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  reminderChoice: {
    minWidth: 64,
    minHeight: CONTROL_HEIGHT.md,
    borderRadius: RADIUS.control,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  reminderChoiceText: {
    fontSize: 14,
    fontWeight: '700',
  },
  reminderInputWrapper: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    marginTop: 12,
  },
  reminderInput: {
    flex: 1,
    fontSize: 16,
    fontWeight: '600',
    paddingVertical: 0,
  },
  inputSuffix: {
    fontSize: 14,
    fontWeight: '600',
    marginLeft: 8,
  },
  durationContainer: {
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  durationText: {
    fontSize: 16,
    fontWeight: '600',
  },
  emptyAction: { margin: SPACE.sm },
});
