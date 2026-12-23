import React, { useEffect, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { CheckSquare, ListChecks, Plus, Square, Timer, X } from "phosphor-react-native";
import AppButton from "../../../components/ui/AppButton";
import AppSwitch from "../../../components/ui/AppSwitch";
import AppTextInput from "../../../components/ui/AppTextInput";
import IconButton from "../../../components/ui/IconButton";
import TabSwitcher from "../../../components/ui/TabSwitcher";
import SettingsGroup from "../../../components/ui/SettingsKit/SettingsGroup";
import SettingsRow from "../../../components/ui/SettingsKit/SettingsRow";
import { NOTIFICATION_TYPES } from "../../../config/notificationTypes";
import { useScheduleData } from "../../../context/ScheduleProvider";
import { getNotificationPermission, requestNotificationPermission } from "../../../services/notificationService";
import { generateId } from "../../../utils/idGenerator";
import { t } from "../../../utils/i18n";
import { getNotificationSchedules, isNotificationTypeEnabled } from "../../../utils/notificationPreferences";
import { formatDurationLabel } from "../../../utils/scheduleDisplay";
import { DIFFICULTIES, PRIORITIES, REMINDER_MINUTES, REPEAT_DAYS } from "../../../utils/taskDetails";
import { getTaskDeadline } from "../../../utils/taskViewFilter";
import FocusPanel from "./FocusPanel";

function TaskReminders({ isPremium, lessonRef, offsets, onChange, lang, themeColors }) {
  const { global, schedule, schedules } = useScheduleData();
  const preferences = global?.notificationPreferences;
  const enabled = isNotificationTypeEnabled(preferences, NOTIFICATION_TYPES.TASK_REMINDER);
  const included = getNotificationSchedules(schedule, schedules, preferences)
    .some(item => item.id === lessonRef?.scheduleId);
  const [permission, setPermission] = useState(null);
  const deadline = getTaskDeadline({ lessonRef });
  const passed = minutes => deadline - minutes * 60000 <= Date.now();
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
    if (native && !passed(minutes) && permission !== "granted" && permission !== "denied") {
      request();
    }
  };
  let hint;
  if (!enabled) hint = "study.reminders_off";
  else if (!included) hint = "study.schedule_muted";
  else if (offsets.some(passed)) hint = "study.reminder_passed";
  else if (permission === "denied") hint = "settings.notifications.permission_denied";
  else if (permission === "error" || permission === "unsupported") hint = "settings.notifications.permission_desc";
  else if (Platform.OS === "web") hint = "settings.notifications.web_hint";
  return <SettingsGroup title={t("study.remind", lang)} themeColors={themeColors}>
    {!isPremium && <SettingsRow label={t("study.one_reminder", lang)} themeColors={themeColors} />}
    {REMINDER_MINUTES.map(minutes => {
      const selected = offsets.includes(minutes);
      return <SettingsRow key={minutes} themeColors={themeColors}
        label={formatDurationLabel(minutes, lang)} showCaret={false} accessibilityRole="checkbox"
        disabled={!isPremium && !selected && offsets.length > 1} accessibilityState={{ checked: selected }} icon={selected ? CheckSquare : Square}
        onPress={() => toggle(minutes)} />;
    })}
    {!!offsets.length && hint && <SettingsRow label={t(hint, lang)} themeColors={themeColors} />}
    {!!offsets.length && native && permission === "undetermined" && (
      <SettingsRow label={t("settings.notifications.allow", lang)}
        desc={t("settings.notifications.permission_desc", lang)} onPress={request} themeColors={themeColors} />
    )}
  </SettingsGroup>;
}

export default function TaskDetailsEditor({ isPremium, task, scheduleId, lessonRef, details, onChange, lang, themeColors }) {
  const [expanded, setExpanded] = useState(!!details.subtasks?.length);
  const [focus, setFocus] = useState(false);
  const { subtasks = [], reminderMinutes = [] } = details;
  const update = patch => onChange({ ...details, ...patch });
  const field = (key, label, maxLength, numeric = false) => (
    <View style={styles.field}>
      <Text style={[styles.label, { color: themeColors.textColor }]}>{label}</Text>
      <AppTextInput accessibilityLabel={label} maxLength={maxLength}
        keyboardType={numeric ? "number-pad" : "default"}
        value={Array.isArray(details[key]) ? details[key].join(", ") : String(details[key] ?? "")}
        onChangeText={value => update({ [key]: numeric ? value.replace(/\D/g, "") : value })}
        style={[styles.input, { backgroundColor: themeColors.backgroundColor3 }]} />
    </View>
  );
  const choice = (key, items) => (
    <View style={styles.field}>
      <Text style={[styles.label, { color: themeColors.textColor }]}>{t(`study.${key}`, lang)}</Text>
      <TabSwitcher themeColors={themeColors}
        tabs={items.map(id => ({ id, label: t(`study.${key}_${id}`, lang) }))}
        activeTab={details[key] || "normal"} onTabPress={value => update({ [key]: value })} />
    </View>
  );
  const editSubtask = (id, patch) => update({
    subtasks: subtasks.map(item => item.id === id ? { ...item, ...patch } : item),
  });
  const templateLabel = t("study.template", lang);
  return <>
    <SettingsGroup themeColors={themeColors}>
      {task?.id && !task.completed && <SettingsRow themeColors={themeColors} icon={Timer}
        label={t("study.focus", lang)} accessibilityState={{ expanded: focus }} onPress={() => setFocus(!focus)} />}
      <SettingsRow themeColors={themeColors} icon={ListChecks} label={t("study.details", lang)}
        accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)} />
    </SettingsGroup>
    {focus && task?.id && !task.completed && <FocusPanel themeColors={themeColors} task={task} scheduleId={scheduleId} />}
    {expanded && <>
      <SettingsGroup title={t("study.checklist", lang)} themeColors={themeColors}>
        {subtasks.map((item, index) => <View key={item.id} style={styles.subtask}>
          <IconButton themeColors={themeColors} icon={item.completed ? CheckSquare : Square}
            accessibilityLabel={t(item.completed ? "study.uncheck" : "study.check", lang, { title: item.title })}
            onPress={() => editSubtask(item.id, { completed: !item.completed })} />
          <AppTextInput value={item.title} maxLength={500} autoFocus={!item.title}
            accessibilityLabel={t("study.step", lang, { index: index + 1 })}
            onChangeText={title => editSubtask(item.id, { title })}
            style={[styles.step, { textDecorationLine: item.completed ? "line-through" : "none" }]} />
          <IconButton themeColors={themeColors} icon={X} accessibilityLabel={t("study.remove", lang, { title: item.title })}
            onPress={() => update({ subtasks: subtasks.filter(step => step.id !== item.id) })} />
        </View>)}
        <SettingsRow themeColors={themeColors} label={t("study.add_step", lang)} icon={Plus} showCaret={false}
          disabled={subtasks.length >= 100 || subtasks.some(item => !item.title.trim())}
          onPress={() => update({ subtasks: [...subtasks, { id: generateId(), title: "", completed: false }] })} />
      </SettingsGroup>
      <SettingsGroup themeColors={themeColors}>
        {choice("priority", PRIORITIES)}
        {isPremium && choice("difficulty", DIFFICULTIES)}
        {field("estimatedMinutes", t("study.estimate", lang), 5, true)}
        {isPremium && field("actualMinutes", t("study.manual_time", lang), 5, true)}
        {isPremium && field("category", t("study.category", lang), 80)}
        {isPremium && field("tags", t("study.tags", lang), 400)}
      </SettingsGroup>
      {isPremium && <SettingsGroup title={t("study.repeat", lang)} themeColors={themeColors}>
        <View style={styles.choices}>
          {REPEAT_DAYS.map(days => <AppButton key={days} size="sm" themeColors={themeColors}
            variant={(details.repeatDays ?? 0) === days ? "primary" : "tinted"}
            label={t(`study.repeat_${days}`, lang)} onPress={() => update({ repeatDays: days })} />)}
        </View>
        <SettingsRow themeColors={themeColors} label={templateLabel} rightContent={
          <AppSwitch themeColors={themeColors} accessibilityLabel={templateLabel}
            value={!!details.template} onValueChange={template => update({ template })} />
        } />
      </SettingsGroup>}
      <TaskReminders isPremium={isPremium} lessonRef={lessonRef} offsets={reminderMinutes} onChange={value => update({ reminderMinutes: value })}
        lang={lang} themeColors={themeColors} />
    </>}
  </>;
}

const styles = StyleSheet.create({
  subtask: { flexDirection: "row", alignItems: "center", padding: 6, gap: 6 },
  step: { flex: 1, fontSize: 16, paddingVertical: 10 },
  field: { padding: 12, gap: 8 },
  input: { fontSize: 16, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 10 },
  label: { fontSize: 15, fontWeight: "500" },
  choices: { flexDirection: "row", gap: 8, flexWrap: "wrap", padding: 12 },
});
