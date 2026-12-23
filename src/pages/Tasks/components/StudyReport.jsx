import React, { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { CaretLeft, CaretRight } from "phosphor-react-native";
import IconButton from "../../../components/ui/IconButton";
import SettingsGroup from "../../../components/ui/SettingsKit/SettingsGroup";
import SettingsRow from "../../../components/ui/SettingsKit/SettingsRow";
import { useScheduleData } from "../../../context/ScheduleProvider";
import { getLocale, t } from "../../../utils/i18n";
import { formatDurationLabel, getScheduleDisplayName } from "../../../utils/scheduleDisplay";
import { focusArchive, focusHistory } from "../../../utils/focusTimer";
import { nextWeekSuggestion } from "../../../utils/weeklyPlanner";
import { withStartingWeekFallback } from "../../../utils/scheduleRecordMerge";
import { studyReport } from "../../../utils/studyReport";

export default function StudyReport({ isPremium, entries, schedules, themeColors, lang, deadlineClock }) {
  const { global, schedules: allSchedules } = useScheduleData();
  const [selectedWeek, setWeek] = useState(0);
  const week = isPremium ? selectedWeek : 0;
  const report = useMemo(() => {
    const ids = new Set(schedules.map(schedule => schedule.id));
    const sessions = [...focusHistory(global.focus), ...focusArchive(global.focus)].filter(item => ids.has(item.scheduleId));
    return studyReport(entries, sessions, Date.now(), week, global.weeklyPlan);
  }, [entries, schedules, global.weeklyPlan, global.focus?.history, global.focus?.archive, week, deadlineClock]);
  const suggestion = useMemo(() => {
    if (!isPremium || week !== 0 || !global.weeklyPlan?.options) return null;
    const { normalizeWeeklyPlan } = require("../../../services/weeklyPlanStorage");
    let saved;
    try {
      saved = normalizeWeeklyPlan(global.weeklyPlan);
    } catch {
      return null;
    }
    const sources = (allSchedules || schedules).map(item => withStartingWeekFallback(item, global));
    return nextWeekSuggestion(sources, saved, new Set(schedules.map(item => item.id)));
  }, [isPremium, week, allSchedules, schedules, global.weeklyPlan, global.starting_week, deadlineClock]);
  const { days, calendar, busiest } = report;
  const locale = getLocale(lang);
  const shortDate = day => day.toLocaleDateString(locale, { day: "numeric", month: "short" });
  const duration = minutes => formatDurationLabel(minutes, lang);
  const delta = report.completedWeek - report.completedPrevious;
  const offset = (calendar[0].date.getDay() + 6) % 7;
  const peak = Math.max(1, ...days.map(day => day.minutes));
  if (!isPremium) return <SettingsGroup themeColors={themeColors} title={t("study.weekly", lang)}>
    <SettingsRow themeColors={themeColors} label={t("study.done", lang)} value={String(report.completedWeek)} />
    <SettingsRow themeColors={themeColors} label={t("study.focus_time", lang)} value={duration(report.weekMinutes)} />
    <SettingsRow themeColors={themeColors} label={t("study.overdue", lang)} value={String(report.overdue)} />
  </SettingsGroup>;
  const metrics = [
    ["today", report.completedToday], ["month", report.completedMonth],
    ["punctual", report.onTimeRate === null ? "—" : `${report.onTimeRate}%`],
    ["overdue", report.overdue], ["late", report.late],
    ["total", duration(report.totalMinutes)], ["focus_time", duration(report.focusMinutes)],
  ];
  const caption = [styles.caption, { color: themeColors.textColor2 }];
  return <>
    <SettingsGroup themeColors={themeColors} title={t("study.weekly", lang)}>
      <View style={styles.period}>
        <IconButton icon={CaretLeft} themeColors={themeColors} accessibilityLabel={t("study.earlier", lang)}
          onPress={() => setWeek(week - 1)} />
        <Text style={[styles.week, { color: themeColors.textColor }]}>
          {shortDate(days[0].date)} – {shortDate(days[6].date)}
        </Text>
        <IconButton icon={CaretRight} themeColors={themeColors} accessibilityLabel={t("study.later", lang)}
          disabled={week === 0} onPress={() => setWeek(week + 1)} />
      </View>
      <SettingsRow themeColors={themeColors} label={t("study.done", lang)} value={String(report.completedWeek)}
        desc={t("study.compare", lang, { previous: report.completedPrevious, change: delta > 0 ? `+${delta}` : delta })} />
      <SettingsRow themeColors={themeColors} label={t("study.focus_time", lang)} value={duration(report.weekMinutes)}
        desc={week < 0 && report.undatedTime ? t("study.older_weeks", lang) : undefined} />
      <View style={styles.chart}>
        <Text style={caption}>{t("study.workload", lang)}</Text>
        <View style={styles.row}>
          {days.map(day => {
            const label = day.date.toLocaleDateString(locale, { weekday: "short" });
            const subtitle = t("study.day_label", lang, { date: shortDate(day.date), count: day.due });
            return <View key={day.date.getTime()} style={styles.barColumn} accessible
              accessibilityLabel={`${subtitle}, ${duration(day.minutes)}`}>
              <Text style={caption}>{day.due}</Text>
              <View style={[styles.bar, {
                height: 4 + 58 * day.minutes / peak,
                backgroundColor: day.minutes ? themeColors.accentColor : themeColors.borderColor,
              }]} />
              <Text style={caption}>{label}</Text>
            </View>;
          })}
        </View>
      </View>
      {busiest && <SettingsRow themeColors={themeColors} label={t("study.busiest", lang)}
        value={shortDate(busiest.date)} desc={duration(busiest.minutes)} />}
      {week === 0 && <SettingsRow themeColors={themeColors} label={t("study.suggestion", lang)}
        desc={suggestion ? t("study.next_week", lang, {
          task: suggestion.task.text, date: new Date(suggestion.start).toLocaleString(locale, {
            day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
          }), time: duration((suggestion.end - suggestion.start) / 60000),
        }) : t(report.overdue ? "study.catch_up" : "study.add_estimates", lang)} />}
    </SettingsGroup>

    <SettingsGroup title={t("study.summary", lang)} themeColors={themeColors}>
      {metrics.map(([key, value]) => <SettingsRow key={key} label={t(`study.${key}`, lang)} value={String(value)}
        themeColors={themeColors} />)}
    </SettingsGroup>
    <SettingsGroup title={t("study.calendar", lang)} themeColors={themeColors}>
      <View style={styles.calendar}>
        <Text style={[styles.week, { color: themeColors.textColor }]}>
          {calendar[0].date.toLocaleDateString(locale, { month: "long", year: "numeric" })}
        </Text>
        <View style={styles.grid}>
          {days.map(day => <View key={day.date.getTime()} style={styles.cell}>
            <Text style={caption}>{day.date.toLocaleDateString(locale, { weekday: "short" })}</Text>
          </View>)}
          {Array.from({ length: offset }, (_, i) => <View key={`gap${i}`} style={styles.cell} />)}
          {calendar.map(({ date, count }) => (
            <View key={date.getTime()} style={styles.cell} accessible
              accessibilityLabel={t("study.calendar_day", lang, { date: shortDate(date), count })}>
              <View style={[styles.tile, { backgroundColor: count ? themeColors.accentSoft : themeColors.backgroundColor3 }]}>
                <Text style={{ color: themeColors.textColor }}>{date.getDate()}</Text>
                <Text style={[styles.count, { color: themeColors.accentTextColor }]}>{count || " "}</Text>
              </View>
            </View>
          ))}
        </View>
      </View>
    </SettingsGroup>
    <SettingsGroup title={t("study.by_subject", lang)} themeColors={themeColors}>
      {!report.subjects.length && <SettingsRow label={t("tasks.empty_title", lang)} themeColors={themeColors} />}
      {report.subjects.map(item => {
        const schedule = schedules.find(value => value.id === item.scheduleId);
        const name = schedule?.subjects?.find(subject => subject.id === item.subjectId)?.name || t("tasks.no_subject", lang);
        const label = schedules.length > 1 ? `${name} · ${getScheduleDisplayName(schedule, lang)}` : name;
        return <SettingsRow key={item.key} label={label} themeColors={themeColors}
          valuePosition="below" value={t("study.trend", lang, {
            current: duration(Math.round(item.week / 60000)), previous: duration(Math.round(item.previous / 60000)),
          })}
          desc={t("study.subject_time", lang, {
            count: item.open, estimate: duration(item.estimate), focused: duration(Math.round(item.duration / 60000)),
            total: duration(item.manual + Math.round(item.duration / 60000)),
          })} />;
      })}
    </SettingsGroup>
  </>;
}

const styles = StyleSheet.create({
  period: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 8 },
  week: { fontWeight: "600", fontSize: 16, textAlign: "center" },
  row: { flexDirection: "row", alignItems: "flex-end" },
  chart: { padding: 14, gap: 12 },
  caption: { fontSize: 13 },
  barColumn: { flex: 1, alignItems: "center", gap: 4 },
  bar: { width: "60%", borderRadius: 6 },
  calendar: { padding: 10, gap: 12 },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  cell: { width: "14.28%", alignItems: "center", padding: 2 },
  tile: { width: "100%", paddingVertical: 6, alignItems: "center", borderRadius: 8 },
  count: { fontSize: 12, fontWeight: "700" },
});
