import React, { useEffect, useMemo, useRef, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { Pause, Play, Stop } from "phosphor-react-native";
import AppButton from "../../../components/ui/AppButton";
import AppTextInput from "../../../components/ui/AppTextInput";
import SettingsGroup from "../../../components/ui/SettingsKit/SettingsGroup";
import SettingsRow from "../../../components/ui/SettingsKit/SettingsRow";
import { dateToTimeString } from "../../../components/ui/TimeFieldPicker";
import { getReadableTextColor } from "../../../config/themes";
import { useScheduleActions, useScheduleData } from "../../../context/ScheduleProvider";
import { useTimeFormat } from "../../../context/TimeFormatContext";
import { requestNotificationPermission } from "../../../services/notificationService";
import { changeFocus, currentFocusRun, focusHistory, focusPhase, focusShare, startFocus } from "../../../utils/focusTimer";
import { generateId } from "../../../utils/idGenerator";
import { getLocale, t } from "../../../utils/i18n";
import { formatDurationLabel } from "../../../utils/scheduleDisplay";
import FocusRing from "./FocusRing";

function countdown(ms) {
  const seconds = Math.ceil(ms / 1000);
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, "0")).join(":");
}

export default function FocusPanel({ themeColors, task, scheduleId, showHistory = false }) {
  const { global, schedules, lang } = useScheduleData();
  const { setData } = useScheduleActions();
  const clock = useTimeFormat();
  const focus = global.focus;
  const run = currentFocusRun(focus);
  const [work, setWork] = useState(String(focus?.work ?? 25));
  const [rest, setRest] = useState(String(focus?.rest ?? 5));
  const active = useRef(false);
  const [pending, setPending] = useState(false);
  const [permission, setPermission] = useState(null);
  const [limit, setLimit] = useState(10);
  const [now, setNow] = useState(Date.now);
  const phase = focusPhase(run, now);
  const history = useMemo(() => focusHistory(focus), [focus?.history]);
  const taskTime = useMemo(() => task && history.filter(item => item.taskId === task.id && item.scheduleId === scheduleId)
    .reduce((sum, item) => sum + item.duration, 0), [task?.id, history, scheduleId]);
  const name = item => {
    const schedule = schedules.find(value => value.id === item.scheduleId);
    return schedule?.tasks?.find(value => value.id === item.taskId)?.text
      || schedule?.subjects?.find(value => value.id === item.subjectId)?.name;
  };
  const runName = phase && name(run);
  // The ring is a shape, so it needs 3:1 and can stay closer to the accent than text does.
  const ringColor = phase?.resting ? themeColors.textColor2 : getReadableTextColor(themeColors.accentColor,
    [themeColors.backgroundColor, themeColors.backgroundColor2], themeColors.textColor, 3);
  const hours = phase && !run.pausedAt && (phase.resting ? [run.workEnd, run.end] : [run.start, run.workEnd])
    .map(at => dateToTimeString(new Date(at)));

  useEffect(() => {
    if (!run) return;
    setNow(Date.now());
    if (run.pausedAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [run?.id, run?.pausedAt]);

  const update = action => {
    const at = Date.now();
    setNow(at);
    setData(data => {
      if (!data) return data;
      const current = data.global.focus;
      const latest = currentFocusRun(current);
      if (action === "start") {
        if (latest) return data;
        const next = startFocus({ work: Number(work), rest: Number(rest), id: generateId(), scheduleId, task }, at);
        if (!next) return data;
        return { ...data, global: { ...data.global, focus: {
          ...current, work: Number(work), rest: Number(rest), run: next,
        } } };
      }
      if (!latest || latest.id !== run?.id) return data;
      return { ...data, global: { ...data.global, focus: changeFocus(current, action, at) } };
    });
  };

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  const start = async () => {
    if (Platform.OS !== "web") {
      setPending(true);
      const result = await requestNotificationPermission().catch(() => ({ status: "denied" }));
      if (!active.current) return;
      setPending(false);
      setPermission(result.status);
    }
    update("start");
  };

  const input = (label, value, onChange) => (
    <SettingsRow label={label} themeColors={themeColors} rightContent={
      <AppTextInput accessibilityLabel={label} value={value} keyboardType="number-pad" maxLength={3}
        style={[styles.input, { backgroundColor: themeColors.backgroundColor3 }]}
        onChangeText={text => onChange(text.replace(/\D/g, ""))} />
    } />
  );

  return <>
    <SettingsGroup title={t("study.focus", lang)} themeColors={themeColors}>
      <View style={styles.timer}>
        <FocusRing stage={phase && `${run.id}-${phase.resting}`} share={phase ? focusShare(focus, phase) : 0}
          paused={!!run?.pausedAt} trackColor={themeColors.backgroundColor3}
          color={ringColor}>
          <Text style={[styles.caption, { color: phase?.resting ? themeColors.textColor2 : themeColors.accentTextColor }]}>
            {t(phase?.resting ? "study.rest" : "study.work", lang)}
          </Text>
          <Text numberOfLines={1} style={[styles.time, { color: themeColors.textColor }]}>
            {countdown(phase ? phase.remaining : Number(work) * 60000)}
          </Text>
          <Text style={[styles.caption, { color: themeColors.textColor2 }]}>{hours ? clock.range(...hours) : ""}</Text>
        </FocusRing>
        {!!runName && <Text numberOfLines={2} style={[styles.center, { color: themeColors.textColor }]}>{runName}</Text>}
        {phase && <View style={styles.actions}>
          <AppButton icon={run.pausedAt ? Play : Pause} label={t(run.pausedAt ? "study.resume" : "study.pause", lang)}
            themeColors={themeColors} onPress={() => update(run.pausedAt ? "resume" : "pause")} />
          <AppButton icon={Stop} label={t("study.stop", lang)} variant="tinted"
            themeColors={themeColors} onPress={() => update("stop")} />
        </View>}
      </View>
      {!phase && <>
        {input(t("study.work_length", lang), work, setWork)}
        {input(t("study.rest_length", lang), rest, setRest)}
        <View style={styles.start}>
          <AppButton icon={Play} label={t("study.start", lang)} themeColors={themeColors}
            disabled={!!run || !Number(work) || !Number(rest) || Number(work) > 180 || Number(rest) > 60}
            onPress={start} loading={pending} fullWidth />
        </View>
      </>}
      {!!taskTime && <SettingsRow themeColors={themeColors} label={t("study.focus_time", lang)}
        value={formatDurationLabel(Math.round(taskTime / 60000), lang)} />}
      {phase && permission === "denied" && <SettingsRow themeColors={themeColors}
        label={t("settings.notifications.permission_denied", lang)} />}
    </SettingsGroup>
    {showHistory && <SettingsGroup title={t("study.history", lang)} themeColors={themeColors}>
      {!history.length && <SettingsRow themeColors={themeColors} label={t("study.no_history", lang)} />}
      {history.slice(0, limit).map(item => <SettingsRow key={item.id} themeColors={themeColors}
        label={name(item) || t("study.focus", lang)} desc={new Date(item.start).toLocaleString(getLocale(lang), { dateStyle: "medium", timeStyle: "short" })}
        value={countdown(item.duration)} />)}
      {history.length > limit && <SettingsRow label={t("study.more", lang)} themeColors={themeColors}
        onPress={() => setLimit(limit + 20)} />}
    </SettingsGroup>}
  </>;
}

const styles = StyleSheet.create({
  timer: { padding: 20, alignItems: "center", gap: 16 },
  center: { textAlign: "center", fontSize: 16, fontWeight: "600" },
  caption: { minHeight: 20, fontSize: 14, lineHeight: 20, fontWeight: "600", fontVariant: ["tabular-nums"] },
  time: { fontSize: 44, lineHeight: 54, fontVariant: ["tabular-nums"], fontWeight: "700" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 10, justifyContent: "center" },
  input: { width: 72, textAlign: "center", fontSize: 16, borderRadius: 10, padding: 10 },
  start: { padding: 12 },
});
