import React, { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { CheckSquare, Copy, Square } from "phosphor-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import AppButton from "../../../components/ui/AppButton";
import AppTextInput from "../../../components/ui/AppTextInput";
import BottomSheet, { SheetScrollView } from "../../../components/ui/BottomSheet";
import CloseButton from "../../../components/ui/CloseButton";
import SettingsGroup from "../../../components/ui/SettingsKit/SettingsGroup";
import SettingsRow from "../../../components/ui/SettingsKit/SettingsRow";
import { useAppDialog } from "../../../context/AppDialogContext";
import { t } from "../../../utils/i18n";
import { isLiveOwnerTask } from "../../../utils/liveScheduleData";
import { usePlannerClock } from "../../../utils/plannerClock";
import { PRIORITIES, nextTaskDate } from "../../../utils/taskDetails";
import { getTaskDeadline, searchTaskEntries } from "../../../utils/taskViewFilter";
import FocusPanel from "./FocusPanel";
import StudyReport from "./StudyReport";

const taskKey = entry => JSON.stringify([entry.scheduleId, entry.task.id]);

function TaskSelection({ page, entries, themeColors, lang, onEdit, onTemplate, onClose }) {
  const duplicate = page === "duplicate";
  const frozenTime = usePlannerClock();
  const dialog = useAppDialog();
  const [selection, setSelection] = useState(new Set());
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [limit, setLimit] = useState(30);
  const choices = duplicate ? entries : entries.filter(entry => !isLiveOwnerTask(entry.sourceSchedule, entry.task));
  if (!choices.length) {
    return <SettingsGroup themeColors={themeColors}>
      <SettingsRow themeColors={themeColors} label={t(entries.length ? "study.bulk_read_only" : "tasks.empty_title", lang)} />
    </SettingsGroup>;
  }
  const selected = choices.filter(entry => selection.has(taskKey(entry)));
  const now = frozenTime ?? Date.now();
  const overdue = choices.filter(entry => !entry.task.completed && getTaskDeadline(entry.task) <= now);
  const templates = choices.filter(entry => entry.task.template);
  const filtered = searchTaskEntries(choices, search);
  const apply = async (targets, patch, message) => {
    if (!await dialog.confirm({ title: t("study.bulk", lang), message, confirmLabel: t("common.save", lang) })) return;
    if (onEdit(targets, patch)) onClose();
    else dialog.alert({ title: t("common.error", lang), message: t("tasks.errors.save_failed", lang) });
  };
  const update = patch => apply(selected, () => patch, t("study.confirm", lang, { count: selected.length }));
  const move = () => apply(overdue, (schedule, task, savedAt) => {
    const at = frozenTime ?? savedAt;
    return !task.completed && getTaskDeadline(task) <= at ? { lessonRef: nextTaskDate(schedule, task, at) } : null;
  }, t("study.reschedule_confirm", lang, { count: overdue.length }));
  const toggle = entry => {
    const next = new Set(selection);
    const key = taskKey(entry);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSelection(next);
  };
  return <>
    {!duplicate && !!overdue.length && <SettingsGroup themeColors={themeColors}>
      <SettingsRow themeColors={themeColors} label={t("study.reschedule", lang, { count: overdue.length })}
        desc={t("study.reschedule_hint", lang)} onPress={move} />
    </SettingsGroup>}
    {!duplicate && !!templates.length && <SettingsGroup themeColors={themeColors} title={t("study.templates", lang)}>
      {templates.map(entry => <SettingsRow key={taskKey(entry)} icon={Copy} themeColors={themeColors}
        label={entry.task.text} desc={entry.scheduleName} onPress={() => onTemplate(entry)} />)}
    </SettingsGroup>}
    <SettingsGroup title={duplicate ? undefined : t("study.selected", lang, { count: selected.length })} themeColors={themeColors}>
      <View style={styles.tools}>
        <AppTextInput accessibilityLabel={t("study.search", lang)} placeholder={t("study.search", lang)}
          style={[styles.input, { backgroundColor: themeColors.backgroundColor3 }]}
          value={search} onChangeText={text => { setSearch(text); setLimit(30); }} />
        {!duplicate && <View style={styles.row}>
          <AppButton label={t("study.select_all", lang)} variant="tinted" themeColors={themeColors}
            onPress={() => setSelection(new Set(filtered.map(taskKey)))} disabled={!filtered.length} />
          <AppButton label={t("study.clear", lang)} variant="ghost" themeColors={themeColors}
            onPress={() => setSelection(new Set())} disabled={!selected.length} />
        </View>}
        {!!selected.length && <>
          <Text style={{ color: themeColors.textColor }}>{t("study.priority", lang)}</Text>
          <View style={styles.row}>
            {PRIORITIES.map(priority => <AppButton key={priority} size="sm" label={t(`study.priority_${priority}`, lang)}
              themeColors={themeColors} variant="tinted" onPress={() => update({ priority })} />)}
          </View>
          <AppTextInput accessibilityLabel={t("study.category", lang)} placeholder={t("study.category", lang)}
            style={[styles.input, { backgroundColor: themeColors.backgroundColor3 }]}
            value={category} onChangeText={setCategory} maxLength={80} />
          <AppButton label={t("study.set_category", lang)} themeColors={themeColors} disabled={!category.trim()}
            onPress={() => update({ category: category.trim() })} />
        </>}
      </View>
      {filtered.slice(0, limit).map(entry => {
        const key = taskKey(entry);
        if (duplicate) return <SettingsRow key={key} themeColors={themeColors} label={entry.task.text}
          desc={entry.scheduleName} icon={Copy} onPress={() => onTemplate(entry)} />;
        const checked = selection.has(key);
        return <SettingsRow key={key} themeColors={themeColors} label={entry.task.text}
          desc={[entry.scheduleName, entry.subject?.name, entry.task.category].filter(Boolean).join(" · ")}
          accessibilityRole="checkbox" accessibilityState={{ checked }} icon={checked ? CheckSquare : Square}
          onPress={() => toggle(entry)} showCaret={false} />;
      })}
      {!filtered.length && <SettingsRow themeColors={themeColors} label={t("tasks.filtered_empty_title", lang)} />}
      {filtered.length > limit && <SettingsRow themeColors={themeColors} label={t("study.more", lang)}
        onPress={() => setLimit(limit + 30)} />}
    </SettingsGroup>
  </>;
}

export default function StudySheet(props) {
  const { page, themeColors, lang, onClose, scheduleId } = props;
  const { bottom } = useSafeAreaInsets();
  const label = t(`study.${page}`, lang);
  const close = t("common.close", lang);
  return <BottomSheet visible onClose={onClose} snapPoints={["90%"]} enableDynamicSizing={false}
    backgroundColor={themeColors.backgroundColor} borderColor={themeColors.borderColor}
    handleColor={themeColors.textColor3} dialogMaxWidth={580} accessibilityLabel={label}
    closeAccessibilityLabel={close}
    header={<View style={styles.header}>
      <Text accessibilityRole="header" style={[styles.title, { color: themeColors.textColor }]}>{label}</Text>
      <CloseButton themeColors={themeColors} accessibilityLabel={close} onPress={onClose} />
    </View>}>
    <SheetScrollView underHeader contentContainerStyle={[styles.scroll, { paddingBottom: bottom + 16 }]}
      keyboardShouldPersistTaps="handled">
      {page === "focus" && <FocusPanel themeColors={themeColors} scheduleId={scheduleId} showHistory />}
      {page === "report" && <StudyReport {...props} />}
      {(page === "duplicate" || (props.isPremium && page === "bulk")) && <TaskSelection key={page} {...props} />}
    </SheetScrollView>
  </BottomSheet>;
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 8 },
  title: { flex: 1, fontWeight: "700", fontSize: 19 },
  scroll: { padding: 16 },
  tools: { padding: 12, gap: 12 },
  input: { paddingHorizontal: 12, paddingVertical: 10, borderRadius: 10, fontSize: 16 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
