import TabSwitcher from "../../../../../components/ui/TabSwitcher";
import React, { useEffect, useState } from "react";
import { StyleSheet, View, Text, Platform, TouchableOpacity } from "react-native";
import TextInput from '../../../../../components/ui/AppTextInput';
import { SheetScrollView } from "../../../../../components/ui/BottomSheet";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import DateTimePicker from '../../../../../components/ui/AppDateTimePicker';
import {
  BookOpen,
  Tag,
  Buildings,
  MapPin,
  User,
  Link as LinkIcon,
  Palette,
  Image as ImageIcon,
  Clock,
  Bell,
  Plus,
  PencilSimple,
  CalendarDots,
  Trash,
} from "phosphor-react-native";

import SettingsGroup from "../ui/Group";
import SettingsRow from "../ui/SettingRow";
import AttachmentManager from "../../../../../components/attachments/AttachmentManager";

import AppButton from "../../../../../components/ui/AppButton";
import GradientBackground from "../../../../../components/ui/GradientBackground";
import IconButton from "../../../../../components/ui/IconButton";
import themes from "../../../../../config/themes";
import { CONTROL_HEIGHT, RADIUS, SPACE } from "../../../../../config/uiTokens";
import { getSettingsColumnStyle } from "../../../../../config/layoutMetrics";
import { getIconComponent } from "../../../../../config/subjectIcons";
import { useScheduleData } from "../../../../../context/ScheduleProvider";
import { useAppDialog } from "../../../../../context/AppDialogContext";
import { t, formatText as interpolate } from "../../../../../utils/i18n";
import { triggerHaptic } from "../../../../../utils/haptics";
import {
  CUSTOM_REMINDER_FALLBACK_MINUTES,
  REMINDER_PRESET_MINUTES,
  clampReminderMinutes,
  getReminderSelectionId,
  normalizeScheduleReminder,
  normalizeSubjectReminder,
} from "../../../../../utils/reminderSettings";
import {
  NOTIFICATION_TYPES,
  ensureNotificationPushPermissionsForType,
} from "../../../../../services/notificationService";
import {
  getDurationMinutes,
  getScheduleWeekNumbers,
} from "../../../../../utils/scheduleTime";

export default function LessonEditorMainScreen({
  themeColors,
  scrollOffsetRef,
  split,
  changesOverlay,
  onDelete,
  selectedSubjectId,
  currentSubject,
  gradients,
  setActivePicker,
  onDirectEdit,
  onEditSubjectColor,
  getLabel,
  scopes,
  onScopeChange,
  getValueLabel,
  getArrayData,
  instanceData,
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
  recurrenceSelection,
  onRecurrenceChange,
  scheduleRepeat,
  currentWeekNumber,
  onClearSubject,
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
  attachmentStorageLimitBytes,
  enableFileDrop,
}) {
  const { global, lang } = useScheduleData();
  const dialog = useAppDialog();
  const insets = useSafeAreaInsets();
  const [expandedField, setExpandedField] = useState(null);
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
  const scheduleDefaultReminder = normalizeScheduleReminder(scheduleReminder);
  const subjectReminder = normalizeSubjectReminder(currentSubject?.reminder);
  const reminderSelectionId = currentSubject?.reminder === undefined
    ? "default"
    : getReminderSelectionId(currentSubject.reminder);

  useEffect(() => {
    if (subjectReminder?.enabled && !REMINDER_PRESET_MINUTES.includes(subjectReminder.minutesBefore)) {
      setCustomSubjectReminderMinutes(String(subjectReminder.minutesBefore));
    }
  }, [currentSubject?.id, subjectReminder?.enabled, subjectReminder?.minutesBefore]);

  // An occupied slot asks for a decision in the shared dialog. Replacing removes the lessons in that slot when saving.
  useEffect(() => {
    if (!slotConflict) return undefined;
    let active = true;
    const subjects = [...new Set((slotConflict.conflicts || []).map(item => safeGetLabel('subject', item.lesson.subjectId)))].filter(Boolean).join(', ');
    dialog.choose({
      title: t('schedule.lesson_editor.slot_occupied_title', lang, { number: slotConflict.slotNumber }),
      message: [subjects, t('schedule.lesson_editor.slot_occupied_hint', lang), !slotConflict.canSwap && t('schedule.lesson_editor.slot_swap_unavailable', lang)]
        .filter(Boolean).join('\n\n'),
      options: [
        { label: t('schedule.lesson_editor.slot_replace', lang), value: 'replace', destructive: true },
        ...(slotConflict.canSwap ? [{ label: t('schedule.lesson_editor.slot_swap', lang), value: 'swap' }] : []),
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
    const allWeeksSelected = weeks.length === repeatWeeks.length;
    onRecurrenceChange?.({
      ...recurrenceSelection,
      mode: allWeeksSelected ? "all" : "selected",
      weeks: allWeeksSelected ? repeatWeeks : weeks,
    });
  };

  const formatReminderValue = (reminder) => {
    const normalized = normalizeScheduleReminder(reminder);
    if (!normalized.enabled) return t('schedule.reminders.off', lang);
    return interpolate(t('schedule.reminders.before_minutes', lang), {
      minutes: normalized.minutesBefore,
    });
  };

  const formatSubjectReminderValue = () => {
    if (reminderSelectionId === "default") {
      return interpolate(t('schedule.reminders.default_with_value', lang), {
        value: formatReminderValue(scheduleDefaultReminder),
      });
    }

    if (reminderSelectionId === "off") return t('schedule.reminders.off', lang);

    return formatReminderValue(subjectReminder);
  };

  const ensureReminderPermission = async () => {
    const permission = await ensureNotificationPushPermissionsForType(
      NOTIFICATION_TYPES.LESSON_REMINDER,
      {
        request: true,
        notificationPreferences: global?.notificationPreferences,
      }
    );
    if (permission.disabledByPreference) return true;
    if (!permission.granted && permission.status !== "unsupported") {
      dialog.alert({ title: t('common.warning', lang), message: t('schedule.reminders.permission_denied', lang) });
      return false;
    }
    return true;
  };

  const handleSubjectReminderSelection = async (selection) => {
    if (!onSubjectReminderChange) return;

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

    const canEnable = await ensureReminderPermission();
    if (!canEnable) {
      triggerHaptic("warning");
      return;
    }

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
        {val || "—"}
    </Text>
  );

  const renderTimePicker = (field, currentValue) => {
    const timeValue = currentValue || "08:00";
    const [hours, minutes] = timeValue.split(":").map(Number);
    const date = new Date();
    date.setHours(isNaN(hours) ? 8 : hours, isNaN(minutes) ? 0 : minutes, 0, 0);

    if (Platform.OS === 'android') {
        return (
            <DateTimePicker
                value={date}
                mode="time"
                is24Hour={true}
                positiveButton={{ textColor: themeColors.accentColor }}
                negativeButton={{ textColor: themeColors.textColor2 }}
                onChange={(event, selectedDate) => {
                    setExpandedField(null);
                    if (event.type === 'set' && selectedDate) {
                        const hh = String(selectedDate.getHours()).padStart(2, '0');
                        const mm = String(selectedDate.getMinutes()).padStart(2, '0');
                        onTimeChange(field, `${hh}:${mm}`);
                    }
                }}
            />
        );
    }

    return (
        <View style={[styles.timePickerContainer, { backgroundColor: themeColors.backgroundColor2, borderTopColor: themeColors.borderColor }]}>
            {Platform.OS !== 'web' ? (
                <DateTimePicker
                    value={date}
                    mode="time"
                    is24Hour={true}
                    display="spinner"
                    onChange={(event, selectedDate) => {
                        if (selectedDate) {
                            const hh = String(selectedDate.getHours()).padStart(2, '0');
                            const mm = String(selectedDate.getMinutes()).padStart(2, '0');
                            onTimeChange(field, `${hh}:${mm}`);
                        }
                    }}
                    textColor={themeColors.textColor}
                    style={{ height: 160, width: '100%' }}
                />
            ) : (
                <View style={{ padding: 20 }}>
                    {React.createElement('input', {
                        type: 'time',
                        'aria-label': t(field === 'startTime' ? 'schedule.main_screen.start_time' : 'schedule.main_screen.end_time', lang),
                        value: timeValue,
                        onChange: (e) => onTimeChange(field, e.target.value),
                        style: { fontSize: 18, padding: 8, borderRadius: 8, border: `1px solid ${themeColors.borderColor}`, backgroundColor: themeColors.backgroundColor, color: themeColors.textColor }
                    })}
                </View>
            )}
        </View>
    );
  };

  const renderIconValue = () => {
    if (!currentSubject.icon) {
      return <Text style={{ color: themeColors.textColor2, fontSize: 16 }}>{t('schedule.main_screen.none', lang)}</Text>;
    }
    const IconCmp = getIconComponent(currentSubject.icon);
    return IconCmp ? (
      <IconCmp size={20} color={themeColors.textColor2} weight="regular" />
    ) : (
      <Text style={{ color: themeColors.textColor2, fontSize: 16 }}>{t('schedule.main_screen.none', lang)}</Text>
    );
  };

  const cardGradient = currentSubject?.typeColor === "gradient"
    ? gradients.find(item => item.id === currentSubject?.colorGradient) : null;
  const cardColor = themes.accentColors[currentSubject?.color] || currentSubject?.color || themes.accentColors.grey;
  const scrollContent = [styles.scrollContent, getSettingsColumnStyle(split), {
    paddingBottom: Math.max(changesOverlay ? 104 : 24, insets.bottom + 16),
  }];
  const subjectSettings = (
    <SettingsGroup title={t('common.subject', lang)} themeColors={themeColors} onReset={selectedSubjectId ? onClearSubject : undefined}>
      <SettingsRow
        label={t('common.subject_name', lang)}
        value={safeGetLabel("subject", selectedSubjectId) || t('schedule.lesson_editor.not_selected', lang)}
        onPress={() => setActivePicker("subject")}
        themeColors={themeColors}
        icon={BookOpen}
      />
    </SettingsGroup>
  );
  const deleteSettings = onDelete && (
    <SettingsGroup title={t('settings.sections.danger_zone', lang)} themeColors={themeColors}>
      <SettingsRow label={t('schedule.lesson_editor.delete_class', lang)} icon={Trash} danger showCaret={false}
        themeColors={themeColors} onPress={onDelete} skipHaptic />
    </SettingsGroup>
  );

  if (!selectedSubjectId) {
    return (
      <SheetScrollView
        style={styles.content}
        contentContainerStyle={scrollContent}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        bounces={false}
        overScrollMode="never"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.introduction}>
          <BookOpen size={36} color={themeColors.accentTextColor} />
          <Text style={[styles.introTitle, { color: themeColors.textColor }]}>{t('schedule.lesson_editor.start_with_subject', lang)}</Text>
          <Text style={[styles.introText, { color: themeColors.textColor2 }]}>{t('schedule.lesson_editor.start_with_subject_hint', lang)}</Text>
        </View>
        {subjectSettings}
        {deleteSettings}
      </SheetScrollView>
    );
  }

  const { array: teachersArr } = getArrayData("teachers", "people");
  const { array: linksArr } = getArrayData("links", "materials");

  const timeSettings = (
    <>
      <SettingsGroup
        themeColors={themeColors}
        title={t('schedule.main_screen.time', lang)}
        onReset={isTimeModified ? () => {
            setExpandedField(null);
            onTimeModeChange("slot");
        } : null}
      >
        <View style={{ paddingHorizontal: 12, paddingTop: 8 }}>
          <TabSwitcher themeColors={themeColors} activeTab={customTime ? 'custom' : 'default'}
            tabs={[{ id: 'default', label: t('schedule.lesson_editor.time_default', lang) }, { id: 'custom', label: t('schedule.lesson_editor.time_custom', lang) }]}
            onTabPress={mode => {
              onTimeModeChange(mode === 'custom' ? 'custom' : 'slot');
              setExpandedField(null);
            }} />
        </View>
        {customTime ? <View>
        <SettingsRow
          label={t('schedule.main_screen.start_time', lang)}
          rightContent={renderTimeValue(currentStart, isTimeModified)}
          onPress={() => toggleExpand("startTime")}
          themeColors={themeColors}
          icon={Clock}
        />
        {expandedField === "startTime" && renderTimePicker("startTime", currentStart)}

        <SettingsRow
          label={t('schedule.main_screen.end_time', lang)}
          rightContent={renderTimeValue(currentEnd, isTimeModified)}
          onPress={() => toggleExpand("endTime")}
          themeColors={themeColors}
          icon={Clock}
        />
        {expandedField === "endTime" && renderTimePicker("endTime", currentEnd)}

        <View style={styles.durationContainer}>
          <Text style={[styles.durationText, { color: themeColors.textColor }]}>
            {duration ? `${duration} ${t('schedule.main_screen.minutes', lang)}` : "—"}
          </Text>
        </View>
        </View> : <View style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 4 }}>
          {timeSlots.length > 0 && timeSlots.every((slot) => slot.occupied) && (
            <Text accessibilityLiveRegion="polite" style={[styles.slotHint, { color: themeColors.textColor2 }]}>
              {t('schedule.lesson_editor.slots_full', lang, { count: timeSlots.length })}
            </Text>
          )}
          <View style={styles.slotGrid}>
            {timeSlots.map((slot) => (
              <View key={slot.number}
                style={[styles.slotOption, { borderColor: instanceData.slotNumber === slot.number ? themeColors.accentColor : themeColors.borderColor, backgroundColor: slot.occupied ? themeColors.borderColor : themeColors.backgroundColor2 }]}>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={`${t('schedule.lesson_editor.slot_number', lang, { number: slot.number })}, ${slot.start} – ${slot.end}${slot.occupied ? ', ' + t('schedule.lesson_editor.slot_occupied', lang) : ''}`}
                accessibilityHint={t(Platform.OS === 'web' ? 'schedule.lesson_editor.slot_edit_hint_pointer' : 'schedule.lesson_editor.slot_edit_hint', lang)}
                accessibilityState={{ selected: instanceData.slotNumber === slot.number }}
                onPress={() => onSlotChange(slot.number)}
                onLongPress={() => onEditSlot(slot.number)}
                style={styles.slotSelect}
              >
                <Text style={{ color: instanceData.slotNumber === slot.number ? themeColors.accentTextColor : themeColors.textColor, fontWeight: '600', paddingRight: 26 }}>{t('schedule.lesson_editor.slot_number', lang, { number: slot.number })}</Text>
                <Text style={{ color: themeColors.textColor2, fontSize: 12 }}>{slot.start} – {slot.end}</Text>
                {slot.occupied && <Text style={{ color: themeColors.textColor2, fontSize: 12 }}>{t('schedule.lesson_editor.slot_occupied', lang)}</Text>}
              </TouchableOpacity>
              <IconButton icon={PencilSimple} iconSize={16} iconColor={themeColors.accentTextColor} themeColors={themeColors}
                accessibilityLabel={t('schedule.lesson_editor.slot_edit', lang, { number: slot.number })}
                onPress={() => onEditSlot(slot.number)} style={styles.slotEdit} />
              </View>
            ))}
          </View>
          <Text style={[styles.slotHint, { color: themeColors.textColor2 }]}>{t(Platform.OS === 'web' ? 'schedule.lesson_editor.slot_edit_hint_pointer' : 'schedule.lesson_editor.slot_edit_hint', lang)}</Text>
          {nextSlot ? <TouchableOpacity accessibilityRole="button"
            accessibilityLabel={`${t('schedule.lesson_editor.slot_add', lang, { number: nextSlot.number })}, ${nextSlot.start} – ${nextSlot.end}`}
            onPress={onAddSlot} activeOpacity={0.7}
            style={[styles.addSlot, { borderColor: themeColors.accentColor }]}>
            <Plus size={20} color={themeColors.accentTextColor} />
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={{ color: themeColors.accentTextColor, fontWeight: '600' }}>{t('schedule.lesson_editor.slot_add', lang, { number: nextSlot.number })}</Text>
              <Text style={{ color: themeColors.textColor2 }}>{nextSlot.start} – {nextSlot.end}</Text>
            </View>
          </TouchableOpacity> : <Text style={[styles.slotHint, { color: themeColors.textColor2 }]}>{t('schedule.lesson_editor.slot_add_unavailable', lang)}</Text>}
          {nextSlot && <Text style={[styles.slotHint, { color: themeColors.textColor2 }]}>{t('schedule.lesson_editor.slot_add_hint', lang)}</Text>}
          <Text style={{ color: themeColors.textColor, fontSize: 15, fontWeight: '600' }}>{instanceData.slotNumber ? `${currentStart || '—'} – ${currentEnd || '—'}${duration ? ' · ' + duration + ' ' + t('schedule.main_screen.minutes', lang) : ''}` : t('schedule.lesson_editor.slot_choose_or_add', lang)}</Text>
          <Text style={{ color: themeColors.textColor2, fontSize: 12, lineHeight: 17 }}>{t('schedule.lesson_editor.time_default_hint', lang)}</Text>
        </View>}
      </SettingsGroup>

      <SettingsGroup
        themeColors={themeColors}
        title={t('schedule.lesson_editor.repeat_group', lang)}
      >
        <SettingsRow
          label={t('schedule.lesson_editor.repeat_label', lang)}
          value={recurrenceValue}
          desc={t('schedule.lesson_editor.repeat_hint', lang)}
          onPress={repeatCount > 1 ? () => toggleExpand("recurrence") : undefined}
          themeColors={themeColors}
          icon={CalendarDots}
          showCaret={repeatCount > 1}
          accessibilityState={{ expanded: expandedField === "recurrence" }}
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
                  <TouchableOpacity
                    key={option.id}
                    style={[
                      styles.reminderChoice,
                      {
                        backgroundColor: selected ? themeColors.accentColor : themeColors.backgroundColor,
                        borderColor: selected ? themeColors.accentColor : themeColors.borderColor,
                      },
                    ]}
                    onPress={() => updateRecurrenceMode(option.id)}
                    activeOpacity={0.75}
                    accessibilityRole="radio"
                    accessibilityLabel={option.label}
                    accessibilityState={{ selected, checked: selected }}
                  >
                    <Text style={[styles.reminderChoiceText, { color: selected ? themeColors.textOnAccent : themeColors.textColor }]}>
                      {option.label}
                    </Text>
                  </TouchableOpacity>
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
                    const label = interpolate(t('common.week', lang), { week });
                    return (
                      <TouchableOpacity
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
                        activeOpacity={0.75}
                        accessibilityRole="checkbox"
                        accessibilityLabel={label}
                        accessibilityState={{ checked: selected }}
                      >
                        <Text style={[styles.reminderChoiceText, { color: selected ? themeColors.textOnAccent : themeColors.textColor }]}>
                          {week}
                        </Text>
                      </TouchableOpacity>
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
      </SettingsGroup>

    </>
  );

  const detailsSettings = (
    <>
      <SettingsGroup
        themeColors={themeColors}
        title={t('common.class_type', lang)}
        showScopeToggle scope={scopes.type} onScopeChange={(scope) => onScopeChange('type', scope)}
      >
        <SettingsRow
          label={t('common.class_type', lang)}
          value={getValueLabel("type", "type", "type")}
          onPress={() => setActivePicker("type")}
          themeColors={themeColors}
          icon={Tag}
        />
      </SettingsGroup>

      <SettingsGroup
        themeColors={themeColors}
        title={t('schedule.main_screen.location', lang)}
        showScopeToggle scope={scopes.location} onScopeChange={(scope) => onScopeChange('location', scope)}
      >
        <SettingsRow
          label={t('common.building', lang)}
          value={getValueLabel("building", "text", "location")}
          onPress={() => setActivePicker("building")}
          themeColors={themeColors}
          icon={Buildings}
        />
        <SettingsRow
          label={t('common.room', lang)}
          value={getValueLabel("room", "text", "location")}
          onPress={() => setActivePicker("room")}
          themeColors={themeColors}
          icon={MapPin}
        />
      </SettingsGroup>

      <SettingsGroup
        themeColors={themeColors}
        title={t('schedule.main_screen.people', lang)}
        showScopeToggle scope={scopes.people} onScopeChange={(scope) => onScopeChange('people', scope)} onAdd={() => setActivePicker('teacher', teachersArr.length)}
      >
        {teachersArr.length === 0 ? (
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
                return (
                  <SettingsRow
                      key={`teacher-${id}`}
                      label={`${t('schedule.main_screen.teacher', lang)} ${index + 1}`}
                      value={safeGetLabel("teacher", id)}
                      onPress={() => setActivePicker("teacher", index)}
                      onEdit={() => onDirectEdit("teacher", id, index)}
                      themeColors={themeColors}
                      icon={visual?.icon || User}
                      iconColor={visual?.color || themeColors.accentColor}
                      iconBgColor={visual?.color ? visual.color + "15" : undefined}
                      iconWeight="bold"
                  />
                );
            })
        )}
      </SettingsGroup>

      <SettingsGroup
        themeColors={themeColors}
        title={t('schedule.main_screen.materials', lang)}
        showScopeToggle scope={scopes.materials} onScopeChange={(scope) => onScopeChange('materials', scope)} onAdd={() => setActivePicker('link', linksArr.length)}
      >
        {linksArr.length === 0 ? (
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
                return (
                  <SettingsRow
                      key={`link-${id}`}
                      label={`${t('common.link', lang)} ${index + 1}`}
                      value={safeGetLabel("link", id)}
                      onPress={() => setActivePicker("link", index)}
                      onEdit={() => onDirectEdit("link", id, index)}
                      themeColors={themeColors}
                      icon={visual?.icon || LinkIcon}
                      iconColor={visual?.color || themeColors.accentColor}
                      iconBgColor={visual?.color ? visual.color + "15" : undefined}
                      iconWeight="bold"
                  />
                );
            })
        )}
      </SettingsGroup>

      <SettingsGroup
        themeColors={themeColors}
        title={t('attachments.title', lang)}
        showScopeToggle scope={scopes.attachments} onScopeChange={(scope) => onScopeChange('attachments', scope)}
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
          storageLimitBytes={attachmentStorageLimitBytes}
          themeColors={themeColors}
          lang={lang}
        />
      </SettingsGroup>

    </>
  );

  const preferencesSettings = (
    <>
      <SettingsGroup
        themeColors={themeColors}
        title={t('schedule.reminders.title', lang)}
      >
        <SettingsRow
          label={t('schedule.reminders.mode', lang)}
          value={formatSubjectReminderValue()}
          onPress={() => toggleExpand("reminder")}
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
                  <TouchableOpacity
                    key={option.id}
                    style={[
                      styles.reminderChoice,
                      {
                        backgroundColor: selected ? themeColors.accentColor : themeColors.backgroundColor,
                        borderColor: selected ? themeColors.accentColor : themeColors.borderColor,
                      },
                    ]}
                    onPress={() => handleSubjectReminderSelection(option.id)}
                    activeOpacity={0.75}
                    accessibilityRole="radio"
                    accessibilityLabel={option.label}
                    accessibilityState={{ selected, checked: selected }}
                  >
                    <Text style={[styles.reminderChoiceText, { color: selected ? themeColors.textOnAccent : themeColors.textColor }]}>
                      {option.label}
                    </Text>
                  </TouchableOpacity>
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

      <SettingsGroup
        themeColors={themeColors}
        title={t("settings.sections.appearance", lang)}
      >
        <SettingsRow
          label={t('common.card_color', lang)}
          rightContent={<GradientBackground gradient={cardGradient} fallbackColor={cardColor} style={styles.colorPreview} />}
          onPress={onEditSubjectColor}
          themeColors={themeColors}
          icon={Palette}
        />
        <SettingsRow
          label={t('schedule.main_screen.subject_icon', lang)}
          rightContent={renderIconValue()}
          onPress={() => setActivePicker("icon")}
          themeColors={themeColors}
          icon={ImageIcon}
        />
      </SettingsGroup>
    </>
  );

  return (
    <SheetScrollView
      style={styles.content}
      contentContainerStyle={scrollContent}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
      bounces={false}
      overScrollMode="never"
      automaticallyAdjustKeyboardInsets
      contentOffset={{ x: 0, y: scrollOffsetRef?.current || 0 }}
      onScroll={(event) => { if (scrollOffsetRef) scrollOffsetRef.current = event.nativeEvent.contentOffset.y; }}
      scrollEventThrottle={32}
    >
      {split ? (
        <View style={styles.columns}>
          <View style={styles.column}>{subjectSettings}{detailsSettings}{deleteSettings}</View>
          <View style={styles.column}>{timeSettings}{preferencesSettings}</View>
        </View>
      ) : <>{subjectSettings}{timeSettings}{detailsSettings}{preferencesSettings}{deleteSettings}</>}
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  slotGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 12 },
  slotOption: { flexBasis: '45%', flexGrow: 1, minWidth: 0, borderWidth: 1, borderRadius: 12 },
  slotSelect: { minHeight: 64, padding: 10, gap: 4 },
  slotEdit: { position: 'absolute', top: 0, right: 0 },
  addSlot: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, padding: 12, borderWidth: 1, borderRadius: 12 },
  slotHint: { fontSize: 13, lineHeight: 18, paddingVertical: 4 },
  content: { flex: 1 },
  introduction: { alignItems: 'center', padding: 24, gap: 12, marginBottom: 16 },
  introTitle: { fontSize: 21, lineHeight: 28, fontWeight: '600', textAlign: 'center' },
  introText: { fontSize: 15, lineHeight: 22, textAlign: 'center' },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  columns: { flexDirection: 'row', alignItems: 'flex-start', gap: 20 },
  column: { flex: 1, minWidth: 0 },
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
  colorPreview: {
    width: 34,
    height: 34,
    borderRadius: 8,
  },
  emptyAction: { margin: SPACE.sm },
});
