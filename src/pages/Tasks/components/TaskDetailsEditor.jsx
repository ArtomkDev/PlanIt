import { orbitEnabled } from '../../../config/storeEdition.cjs';
import React, { useEffect, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { Check, CheckSquare, Plus, Square, Timer, X } from "phosphor-react-native";
import AppSwitch from "../../../components/ui/AppSwitch";
import AppTextInput from "../../../components/ui/AppTextInput";
import IconButton from "../../../components/ui/IconButton";
import SelectionButton from "../../../components/ui/SelectionButton";
import TabSwitcher from "../../../components/ui/TabSwitcher";
import SettingsGroup from "../../../components/ui/SettingsKit/SettingsGroup";
import SettingsRow from "../../../components/ui/SettingsKit/SettingsRow";
import { NOTIFICATION_TYPES } from "../../../config/notificationTypes";
import { CONTROL_HEIGHT, RADIUS, TYPE } from "../../../config/uiTokens";
import { useScheduleData } from "../../../context/ScheduleProvider";
import { getNotificationPermission, requestNotificationPermission } from "../../../services/notificationService";
import { generateId } from "../../../utils/idGenerator";
import { triggerHaptic } from "../../../utils/haptics";
import { t } from "../../../utils/i18n";
import { getNotificationSchedules, isNotificationTypeEnabled } from "../../../utils/notificationPreferences";
import { plannerNow } from "../../../utils/plannerClock";
import { formatDurationLabel } from "../../../utils/scheduleDisplay";
import { DIFFICULTIES, PRIORITIES, REMINDER_MINUTES, REPEAT_DAYS } from "../../../utils/taskDetails";
import { getTaskDeadline } from "../../../utils/taskViewFilter";
import FocusPanel from "./FocusPanel";

const REMINDER_GROUPS = [
  REMINDER_MINUTES.filter(minutes => minutes < 1440),
  REMINDER_MINUTES.filter(minutes => minutes >= 1440),
];

function TaskChoice({ role, selected, disabled = false, label, onPress, themeColors }) {
  const color = selected ? themeColors.textOnAccent : themeColors.textColor;
  return (
    <SelectionButton
      accessibilityRole={role}
      accessibilityState={{ checked: selected, disabled }}
      aria-checked={selected}
      aria-disabled={disabled}
      accessibilityLabel={label}
      disabled={disabled}
      onPress={() => {
        triggerHaptic("selection");
        onPress();
      }}
      dataSet={!selected && !disabled ? { planitHover: "row" } : undefined}
      style={[
        styles.option,
        role === "radio" && styles.repeatOption,
        { backgroundColor: selected ? themeColors.accentColor : themeColors.backgroundColor3 },
        disabled && styles.disabled,
      ]}
    >
      {selected && <Check size={14} color={color} weight="bold" />}
      <Text style={[styles.optionLabel, { color }]}>{label}</Text>
    </SelectionButton>
  );
}

export function TaskReminders({ isPremium, lessonRef, offsets = [], onChange, lang, themeColors }) {
  const { global, schedule, schedules } = useScheduleData();
  const preferences = global?.notificationPreferences;
  const enabled = isNotificationTypeEnabled(preferences, NOTIFICATION_TYPES.TASK_REMINDER);
  const included = getNotificationSchedules(schedule, schedules, preferences)
    .some(item => item.id === lessonRef?.scheduleId);
  const [permission, setPermission] = useState(null);
  const deadline = getTaskDeadline({ lessonRef });
  const reminderAt = minutes => deadline - minutes * 60000;
  const native = Platform.OS !== "web" && enabled && included;
  useEffect(() => {
    if (!native) return;
    let current = true;
    getNotificationPermission().then(result => {
      if (current) setPermission(existing => existing || result.status);
    }).catch(() => {
      if (current) setPermission(existing => existing || "error");
    });
    return () => { current = false; };
  }, [native]);
  const request = () => requestNotificationPermission().then(result => setPermission(result.status))
    .catch(() => setPermission("error"));
  const toggle = minutes => {
    if (offsets.includes(minutes)) {
      onChange(offsets.filter(value => value !== minutes));
      return;
    }
    if (!isPremium && offsets.length > 1) return;
    onChange(isPremium ? [...offsets, minutes] : [minutes]);
    if (native && reminderAt(minutes) > Date.now() && permission !== "granted" && permission !== "denied") {
      request();
    }
  };
  let hint;
  if (!enabled) hint = "study.reminders_off";
  else if (!included) hint = "study.schedule_muted";
  else if (offsets.some(minutes => reminderAt(minutes) <= plannerNow())) hint = "study.reminder_passed";
  else if (permission === "denied") hint = "settings.notifications.permission_denied";
  else if (permission === "error" || permission === "unsupported") hint = "settings.notifications.permission_desc";
  else if (Platform.OS === "web") hint = "settings.notifications.web_hint";
  return <SettingsGroup title={t("study.remind", lang)} themeColors={themeColors}>
    <View style={styles.field}>
      <View style={styles.choices}>
        {REMINDER_GROUPS.map(group => (
          <View key={group[0]} style={[styles.reminderGroup, { flexBasis: 74 * group.length, flexGrow: group.length }]}>
            {group.map(minutes => {
              const selected = offsets.includes(minutes);
              return <TaskChoice key={minutes} role="checkbox" themeColors={themeColors}
                label={formatDurationLabel(minutes, lang)} selected={selected}
                disabled={!isPremium && !selected && offsets.length > 1}
                onPress={() => toggle(minutes)} />;
            })}
          </View>
        ))}
      </View>
      {orbitEnabled && !isPremium && <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>
        {t(offsets.length > 1 ? "study.one_reminder" : "study.reminder_limit", lang)}
      </Text>}
    </View>
    {!!offsets.length && hint && <SettingsRow label={t(hint, lang)} themeColors={themeColors} />}
    {!!offsets.length && native && permission === "undetermined" && (
      <SettingsRow label={t("settings.notifications.allow", lang)}
        desc={t("settings.notifications.permission_desc", lang)} onPress={request} themeColors={themeColors} />
    )}
  </SettingsGroup>;
}

export function TaskChecklist({ subtasks = [], onChange, lang, themeColors }) {
  const canAdd = subtasks.length < 100 && subtasks.every(item => item.title.trim());
  const addStep = () => {
    if (canAdd) onChange([...subtasks, { id: generateId(), title: "", completed: false }]);
  };
  const editStep = (id, patch) => onChange(subtasks.map(item => item.id === id ? { ...item, ...patch } : item));
  return (
    <SettingsGroup title={subtasks.length ? t("study.checklist", lang) : undefined} themeColors={themeColors}>
      {subtasks.map((item, index) => <View key={item.id} style={styles.subtask}>
        <IconButton themeColors={themeColors} icon={item.completed ? CheckSquare : Square}
          iconColor={item.completed ? themeColors.accentTextColor : themeColors.textColor2}
          accessibilityLabel={t(item.completed ? "study.uncheck" : "study.check", lang, { title: item.title })}
          onPress={() => editStep(item.id, { completed: !item.completed })} />
        <AppTextInput value={item.title} maxLength={500} autoFocus={!item.title}
          accessibilityLabel={t("study.step", lang, { index: index + 1 })}
          placeholder={t("study.step", lang, { index: index + 1 })}
          onChangeText={title => editStep(item.id, { title })}
          onSubmitEditing={index === subtasks.length - 1 ? addStep : undefined}
          style={[styles.step, item.completed && { textDecorationLine: "line-through", color: themeColors.textColor2 }]} />
        <IconButton themeColors={themeColors} icon={X} iconColor={themeColors.textColor2}
          accessibilityLabel={t("study.remove", lang, { title: item.title })}
          onPress={() => onChange(subtasks.filter(step => step.id !== item.id))} />
      </View>)}
      <SettingsRow themeColors={themeColors} label={t("study.add_step", lang)} icon={Plus}
        showCaret={false} disabled={!canAdd} onPress={addStep} />
    </SettingsGroup>
  );
}

export default function TaskDetailsEditor({ isPremium, task, scheduleId, details, onChange, lang, themeColors }) {
  const [focus, setFocus] = useState(false);
  const update = patch => onChange({ ...details, ...patch });
  const field = (key, label, maxLength, numeric = false) => (
    <View style={styles.inputField}>
      <Text style={[styles.label, { color: themeColors.textColor }]}>{label}</Text>
      <View dataSet={{ planitField: "true" }} style={[styles.inputWrap, { backgroundColor: themeColors.backgroundColor3 }]}>
        <AppTextInput accessibilityLabel={label} maxLength={maxLength}
          keyboardType={numeric ? "number-pad" : "default"}
          value={Array.isArray(details[key]) ? details[key].join(", ") : String(details[key] ?? "")}
          onChangeText={value => update({ [key]: numeric ? value.replace(/\D/g, "") : value })}
          style={styles.input} />
      </View>
    </View>
  );
  const choice = (key, items) => (
    <View style={styles.field}>
      <Text style={[styles.label, { color: themeColors.textColor }]}>{t(`study.${key}`, lang)}</Text>
      <TabSwitcher themeColors={themeColors} style={styles.switcher}
        tabs={items.map(id => ({ id, label: t(`study.${key}_${id}`, lang) }))}
        activeTab={details[key] || "normal"} onTabPress={value => update({ [key]: value })} />
    </View>
  );
  const templateLabel = t("study.template", lang);
  return <>
    <SettingsGroup title={t("study.details", lang)} themeColors={themeColors}>
      {choice("priority", PRIORITIES)}
      {isPremium && choice("difficulty", DIFFICULTIES)}
      <View style={[styles.field, styles.inputRow]}>
        {field("estimatedMinutes", t("study.estimate", lang), 5, true)}
        {isPremium && field("actualMinutes", t("study.manual_time", lang), 5, true)}
      </View>
      {isPremium && <View style={[styles.field, styles.inputRow]}>
        {field("category", t("study.category", lang), 80)}
        {field("tags", t("study.tags", lang), 400)}
      </View>}
    </SettingsGroup>
    {isPremium && <SettingsGroup title={t("study.repeat", lang)} themeColors={themeColors}>
      <View style={[styles.field, styles.choices]} accessibilityRole="radiogroup" accessibilityLabel={t("study.repeat", lang)}>
        {REPEAT_DAYS.map(days => <TaskChoice key={days} role="radio" themeColors={themeColors}
          selected={(details.repeatDays ?? 0) === days}
          label={t(`study.repeat_${days}`, lang)} onPress={() => update({ repeatDays: days })} />)}
      </View>
      <SettingsRow themeColors={themeColors} label={templateLabel} rightContent={
        <AppSwitch themeColors={themeColors} accessibilityLabel={templateLabel}
          value={!!details.template} onValueChange={template => update({ template })} />
      } />
    </SettingsGroup>}
    {task?.id && !task.completed && <SettingsGroup themeColors={themeColors}>
      <SettingsRow themeColors={themeColors} icon={Timer}
        label={t("study.focus", lang)} accessibilityState={{ expanded: focus }} onPress={() => setFocus(!focus)} />
    </SettingsGroup>}
    {focus && task?.id && !task.completed && <FocusPanel themeColors={themeColors} task={task} scheduleId={scheduleId} />}
  </>;
}

const styles = StyleSheet.create({
  subtask: { flexDirection: "row", alignItems: "center", padding: 6, gap: 6 },
  step: { flex: 1, minWidth: 0, fontSize: 16, paddingVertical: 10 },
  field: { padding: 12, gap: 8 },
  inputRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end" },
  inputField: { flexGrow: 1, flexShrink: 1, flexBasis: 136, minWidth: 0, gap: 8 },
  inputWrap: { borderRadius: RADIUS.control },
  input: { minHeight: CONTROL_HEIGHT.md, minWidth: 0, fontSize: 16, paddingHorizontal: 12, paddingVertical: 10 },
  label: { fontSize: 15, fontWeight: "500" },
  switcher: { marginBottom: 0 },
  choices: { flexDirection: "row", gap: 6, flexWrap: "wrap" },
  reminderGroup: { flexDirection: "row", gap: 6, flexShrink: 1 },
  option: {
    minHeight: CONTROL_HEIGHT.md, borderRadius: RADIUS.control, flexGrow: 1, flexBasis: 0,
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, padding: 4,
  },
  repeatOption: { flexBasis: "46%" },
  optionLabel: { ...TYPE.label, flexShrink: 1, textAlign: "center" },
  disabled: { opacity: 0.45 },
});
