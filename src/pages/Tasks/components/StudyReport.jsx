import React, { useMemo, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { CaretLeft, CaretRight } from "phosphor-react-native";
import SubjectMark from "../../../components/SubjectMark";
import IconButton from "../../../components/ui/IconButton";
import ProgressBar from "../../../components/ui/ProgressBar";
import SettingsGroup from "../../../components/ui/SettingsKit/SettingsGroup";
import SettingsRow from "../../../components/ui/SettingsKit/SettingsRow";
import { RADIUS, SPACE, TYPE } from "../../../config/uiTokens";
import { useScheduleData } from "../../../context/ScheduleProvider";
import { colorWithAlpha } from "../../../utils/gradientColors";
import { getLocale, t } from "../../../utils/i18n";
import { getLessonColors } from "../../../utils/scheduleColors";
import { formatDurationLabel, getScheduleDisplayName } from "../../../utils/scheduleDisplay";
import { focusArchive, focusHistory } from "../../../utils/focusTimer";
import { nextWeekSuggestion } from "../../../utils/weeklyPlanner";
import { withStartingWeekFallback } from "../../../utils/scheduleRecordMerge";
import { studyReport } from "../../../utils/studyReport";
import WorkloadChart from "./WorkloadChart";

// One, two, and three or more completed tasks in a day.
const CALENDAR_TINTS = [0.16, 0.28, 0.42];

// A duration stays on one line, so a wrapped hint never splits "10 хв".
const formatTime = (minutes, lang) => formatDurationLabel(minutes, lang).replace(/ /g, "\u00a0");

// The digits lead and the words around them step back: "1 год 20 хв", "75%".
function Figure({ text, color }) {
  return <Text style={[TYPE.display, { color }]}>
    {String(text).split(/(\d+)/).map((part, index) => (index % 2 ? part : <Text key={index} style={styles.unit}>{part}</Text>))}
  </Text>;
}

function Stats({ items, themeColors, surface }) {
  return <View style={[styles.stats, surface]}>
    {items.map(({ label, value, hint }) => <View key={label} style={styles.stat}>
      <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>{label}</Text>
      <Figure text={value} color={themeColors.textColor} />
      {!!hint && <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>{hint}</Text>}
    </View>)}
  </View>;
}

function SubjectLoad({ item, peak, schedule, showSchedule, themeColors, lang, surface }) {
  const subject = schedule?.subjects?.find(value => value.id === item.subjectId);
  const name = subject?.name || t("tasks.no_subject", lang);
  const color = subject ? getLessonColors({ subjectId: subject.id }, schedule).subjectColor : themeColors.textColor2;
  const weekMinutes = Math.round(item.week / 60000);
  const previousMinutes = Math.round(item.previous / 60000);
  const total = item.manual + Math.round(item.duration / 60000);
  const facts = [
    item.open
      ? [t("study.subject_left", lang, { count: item.open }), item.estimate > 0 && formatTime(item.estimate, lang)].filter(Boolean).join(" · ")
      : t("tasks.all_done_title", lang),
    weekMinutes > 0 && t("study.focus_week", lang, { time: formatTime(weekMinutes, lang) }),
    previousMinutes > 0 && t("study.compare", lang, { previous: formatTime(previousMinutes, lang) }),
    total !== weekMinutes && `${t("study.total", lang)} · ${formatTime(total, lang)}`,
  ].filter(Boolean);
  return <View style={[styles.subject, surface]}>
    <SubjectMark subject={subject} schedule={schedule} />
    <View style={styles.subjectBody}>
      <Text style={[TYPE.subtitle, { color: themeColors.textColor }]}>
        {showSchedule ? `${name} · ${getScheduleDisplayName(schedule, lang)}` : name}
      </Text>
      {item.estimate > 0 && <ProgressBar value={item.estimate / peak} color={color} trackColor={colorWithAlpha(color, 0.2)}
        height={6} style={styles.load} />}
      {facts.map(fact => <Text key={fact} style={[TYPE.caption, { color: themeColors.textColor2 }]}>{fact}</Text>)}
    </View>
  </View>;
}

export default function StudyReport({ isPremium, entries, schedules, themeColors, lang, deadlineClock = Date.now() }) {
  const { global, schedules: allSchedules } = useScheduleData();
  const [selectedWeek, setWeek] = useState(0);
  const week = isPremium ? selectedWeek : 0;
  const report = useMemo(() => {
    const ids = new Set(schedules.map(schedule => schedule.id));
    const sessions = [...focusHistory(global.focus), ...focusArchive(global.focus)].filter(item => ids.has(item.scheduleId));
    return studyReport(entries, sessions, deadlineClock, week, global.weeklyPlan);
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
    return nextWeekSuggestion(sources, saved, new Set(schedules.map(item => item.id)), deadlineClock);
  }, [isPremium, week, allSchedules, schedules, global.weeklyPlan, global.starting_week, deadlineClock]);
  const { days, calendar, busiest } = report;
  const locale = getLocale(lang);
  const shortDate = day => day.toLocaleDateString(locale, { day: "numeric", month: "short" });
  const duration = minutes => formatTime(minutes, lang);
  const offset = (calendar[0].date.getDay() + 6) % 7;
  // Android groups have no surface of their own: every row brings one.
  const surface = Platform.OS === "android" && {
    backgroundColor: themeColors.backgroundColor2, borderRadius: themeColors.radius ?? 12, marginBottom: 6,
  };
  const overdue = { label: t("study.overdue", lang), value: report.overdue };
  if (!isPremium) return <SettingsGroup themeColors={themeColors} title={t("study.weekly", lang)}>
    <Stats themeColors={themeColors} surface={surface} items={[
      { label: t("study.done", lang), value: report.completedWeek },
      { label: t("study.focus_time", lang), value: duration(report.weekMinutes) },
      overdue,
    ]} />
  </SettingsGroup>;
  const compare = previous => t("study.compare", lang, { previous });
  const today = new Date(deadlineClock).toDateString();
  const peakLoad = Math.max(...report.subjects.map(item => item.estimate));
  const caption = [TYPE.caption, { color: themeColors.textColor2 }];
  return <>
    <SettingsGroup themeColors={themeColors} title={t("study.weekly", lang)}>
      <View style={[styles.period, surface]}>
        <IconButton icon={CaretLeft} themeColors={themeColors} accessibilityLabel={t("study.earlier", lang)}
          onPress={() => setWeek(week - 1)} />
        <Text style={[styles.week, { color: themeColors.textColor }]}>
          {shortDate(days[0].date)} – {shortDate(days[6].date)}
        </Text>
        <IconButton icon={CaretRight} themeColors={themeColors} accessibilityLabel={t("study.later", lang)}
          disabled={week === 0} onPress={() => setWeek(week + 1)} />
      </View>
      <Stats themeColors={themeColors} surface={surface} items={[
        { label: t("study.done", lang), value: report.completedWeek, hint: compare(report.completedPrevious) },
        { label: t("study.focus_time", lang), value: duration(report.weekMinutes),
          hint: week < 0 && report.undatedTime ? t("study.older_weeks", lang) : compare(duration(report.previousMinutes)) },
      ]} />
      <View style={surface}>
        <WorkloadChart days={days} busiest={busiest} today={today} themeColors={themeColors} lang={lang} />
      </View>
      {week === 0 && <SettingsRow themeColors={themeColors} label={t("study.suggestion", lang)}
        desc={suggestion ? t("study.next_week", lang, {
          task: suggestion.task.text, date: new Date(suggestion.start).toLocaleString(locale, {
            day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
          }), time: duration((suggestion.end - suggestion.start) / 60000),
        }) : t(report.overdue ? "study.catch_up" : "study.add_estimates", lang)} />}
    </SettingsGroup>

    <SettingsGroup title={t("study.summary", lang)} themeColors={themeColors}>
      {report.onTimeRate !== null && <View style={[styles.punctual, surface]}>
        <Text style={caption}>{t("study.punctual", lang)}</Text>
        <Figure text={`${report.onTimeRate}%`} color={themeColors.textColor} />
        <ProgressBar value={report.onTimeRate / 100} color={themeColors.accentTextColor}
          trackColor={colorWithAlpha(themeColors.accentTextColor, 0.2)} height={6} style={styles.load} />
        {report.late > 0 && <Text style={caption}>{t("study.late", lang, { count: report.late })}</Text>}
      </View>}
      <Stats themeColors={themeColors} surface={surface} items={[
        { label: t("study.today", lang), value: report.completedToday },
        { label: t("study.month", lang), value: report.completedMonth },
        overdue,
        { label: t("study.total", lang), value: duration(report.totalMinutes),
          hint: report.focusMinutes !== report.totalMinutes && `${t("study.focus_time", lang)} · ${duration(report.focusMinutes)}` },
      ]} />
    </SettingsGroup>
    <SettingsGroup title={t("study.calendar", lang)} themeColors={themeColors}>
      <View style={[styles.calendar, surface]}>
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
              <View style={[styles.tile, {
                backgroundColor: count
                  ? colorWithAlpha(themeColors.accentColor, CALENDAR_TINTS[Math.min(count, CALENDAR_TINTS.length) - 1])
                  : themeColors.backgroundColor3,
                borderColor: date.toDateString() === today ? themeColors.accentTextColor : "transparent",
              }]}>
                <Text style={{ color: themeColors.textColor }}>{date.getDate()}</Text>
                <Text style={[styles.count, { color: themeColors.textColor }]}>{count || " "}</Text>
              </View>
            </View>
          ))}
        </View>
      </View>
    </SettingsGroup>
    <SettingsGroup title={t("study.by_subject", lang)} themeColors={themeColors}>
      {!report.subjects.length && <SettingsRow label={t("tasks.empty_title", lang)} themeColors={themeColors} />}
      {report.subjects.map(item => <SubjectLoad key={item.key} item={item} peak={peakLoad} surface={surface}
        schedule={schedules.find(value => value.id === item.scheduleId)} showSchedule={schedules.length > 1}
        themeColors={themeColors} lang={lang} />)}
    </SettingsGroup>
  </>;
}

const styles = StyleSheet.create({
  period: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 8 },
  week: { fontWeight: "600", fontSize: 16, textAlign: "center" },
  stats: { flexDirection: "row", flexWrap: "wrap", padding: SPACE.lg, gap: SPACE.lg },
  stat: { flexGrow: 1, flexBasis: "40%", gap: 2 },
  unit: { fontSize: 15, fontWeight: "600" },
  punctual: { padding: SPACE.lg, gap: 2 },
  load: { marginVertical: 6 },
  calendar: { padding: 10, gap: 12 },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  cell: { width: "14.28%", alignItems: "center", padding: 2 },
  tile: { width: "100%", paddingVertical: 5, alignItems: "center", borderRadius: RADIUS.small, borderWidth: 1.5 },
  count: { fontSize: 12, fontWeight: "700" },
  subject: { flexDirection: "row", gap: SPACE.md, padding: SPACE.lg },
  subjectBody: { flex: 1, minWidth: 0 },
});
