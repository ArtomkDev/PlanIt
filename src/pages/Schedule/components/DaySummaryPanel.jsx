import React, { useMemo } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { CheckSquare, Square } from "phosphor-react-native";

import SidePanel from "../../../components/ui/SidePanel";
import SelectionButton from "../../../components/ui/SelectionButton";
import { getReadableTextColor } from "../../../config/themes";
import { SPACE, TYPE } from "../../../config/uiTokens";
import { useNowTick } from "../../../hooks/useNowTick";
import { plannerNow } from "../../../utils/plannerClock";
import { getLessonTimeRange } from "../../../utils/scheduleTime";
import { getLessonColors } from "../../../utils/scheduleColors";
import { useTimeFormat } from "../../../context/TimeFormatContext";
import { t } from "../../../utils/i18n";
import { formatDurationLabel, formatLessonLocation } from "../../../utils/scheduleDisplay";

// Further away, the start time on the card says enough.
const COUNTDOWN_LIMIT_MINUTES = 120;

// Today: the class in progress or the next one. Other days: the first class.
export const getDayFocus = (date, lessons, now) => {
  if (!lessons.length) return null;
  const isToday = date.toDateString() === new Date(now).toDateString();
  if (!isToday) return { lesson: lessons[0], state: "first" };
  for (const lesson of lessons) {
    const { start, end } = getLessonTimeRange(date, lesson.timeInfo);
    if (!start || !end || end <= start || now >= end) continue;
    return now >= start
      ? { lesson, state: "now", minutes: Math.ceil((end - now) / 60000) }
      : { lesson, state: "next", minutes: Math.ceil((start - now) / 60000) };
  }
  return { state: "done" };
};

// Shown beside the day on wide screens, where the day column leaves room for a summary.
// "side" docks a SidePanel beside the day on wide windows; "below" fills the empty lower half of a tablet in portrait.
export default function DaySummaryPanel({
  date, dayData, schedule, themeColors, lang, getRelatedTasks, onToggleTask, onLessonPress, placement = "side", contentMaxWidth,
  visible = true, windowClass,
}) {
  const clock = useTimeFormat();
  const timeline = dayData?.timeline || [];
  const lessons = useMemo(() => timeline.filter((entry) => entry.type === "lesson").map((entry) => entry.lesson), [timeline]);
  // The day ends with its longest class, which is not always the one that starts last.
  const lastEnd = useMemo(() => lessons.reduce((latest, lesson) => {
    const { start, end } = getLessonTimeRange(date, lesson.timeInfo);
    return start && end > start && end > latest.at ? { at: end, time: lesson.timeInfo.end } : latest;
  }, { at: 0 }).time, [date, lessons]);
  const now = new Date(plannerNow());
  const isToday = date.toDateString() === now.toDateString();
  // As in the day itself, time before the first class counts only today.
  const freeTime = useMemo(() => {
    const firstLessonIndex = timeline.findIndex((entry) => entry.type === "lesson");
    return timeline.flatMap((entry, index) => {
      if (entry.type !== "free" || (!isToday && index <= firstLessonIndex)) return [];
      const { start, end } = getLessonTimeRange(date, entry);
      return start && end > start ? [{ ...entry, duration: (end - start) / 60000 }] : [];
    });
  }, [date, timeline, isToday]);
  const tick = useNowTick(date, isToday && lessons.length > 0, 60000);
  const focus = getDayFocus(date, lessons, (tick ?? now).getTime());
  const subjects = useMemo(
    () => new Map((schedule?.subjects || []).map((subject) => [subject.id, subject])),
    [schedule?.subjects],
  );
  const tasks = lessons
    .flatMap((lesson) => getRelatedTasks(lesson, date).map((task) => ({ task, lesson })))
    .sort((left, right) => Number(!!left.task?.completed) - Number(!!right.task?.completed));
  const minutesLabel = t("schedule.main_screen.minutes", lang);

  const renderFocus = () => {
    const { lesson, state, minutes } = focus;
    const subject = subjects.get(lesson.subjectId) || {};
    const { subjectColor } = getLessonColors(lesson, schedule, themeColors.accentColor);
    const room = formatLessonLocation(lesson.data?.building ?? subject.building, lesson.data?.room ?? subject.room, lang);
    const time = `${minutes} ${minutesLabel}`;
    const detail = state === "now" ? t("common.remaining_time", lang, { time })
      : state === "next" && minutes <= COUNTDOWN_LIMIT_MINUTES ? t("schedule.day_panel.starts_in", lang, { time })
        : null;
    const focusLabelColor = getReadableTextColor(
      subjectColor,
      [themeColors.backgroundColor2, themeColors.backgroundColor3],
      themeColors.textColor,
    );
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => onLessonPress(lesson)}
        style={({ hovered }) => [
          styles.focusCard,
          { borderLeftColor: subjectColor, backgroundColor: hovered ? themeColors.backgroundColor3 : themeColors.backgroundColor2 },
        ]}
      >
        <Text style={[styles.focusLabel, { color: focusLabelColor }]}>{t(`schedule.day_panel.${state}`, lang)}</Text>
        <Text style={[styles.focusTitle, { color: themeColors.textColor }]} numberOfLines={2}>
          {subject.name || t("common.untitled", lang)}
        </Text>
        <Text style={[styles.focusMeta, { color: themeColors.textColor2 }]}>
          {[lesson.timeInfo?.start && clock.range(lesson.timeInfo.start, lesson.timeInfo.end), room].filter(Boolean).join(" · ")}
        </Text>
        {!!detail && <Text style={[styles.focusDetail, { color: themeColors.textColor }]}>{detail}</Text>}
      </Pressable>
    );
  };

  // The toolbar already names the day, so the panel opens with what the day holds.
  const title = lessons.length
    ? `${t("schedule.day_panel.classes", lang, { count: lessons.length })} · ${clock.range(lessons[0].timeInfo.start, lastEnd)}`
    : t("schedule.day_schedule.no_classes", lang);
  const below = placement === "below";
  const content = (
    <ScrollView contentContainerStyle={[styles.content, below && [styles.contentBelow, { maxWidth: contentMaxWidth }]]}>
      {below && <Text accessibilityRole="header" style={[styles.title, { color: themeColors.textColor }]}>{title}</Text>}

      {focus?.lesson && renderFocus()}
      {focus?.state === "done" && (
        <Text style={[styles.note, { color: themeColors.textColor2 }]}>{t("schedule.day_panel.day_done", lang)}</Text>
      )}

      {freeTime.length > 0 && (
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: themeColors.textColor2 }]}>{t("schedule.day_schedule.free_time", lang)}</Text>
          {freeTime.map((interval) => (
            <View key={`${interval.start}-${interval.end}`} style={styles.row}>
              <Text style={[styles.rowText, { color: themeColors.textColor }]}>{clock.range(interval.start, interval.end)}</Text>
              <Text style={[styles.rowMeta, { color: themeColors.textColor2 }]}>{formatDurationLabel(interval.duration, lang)}</Text>
            </View>
          ))}
        </View>
      )}

      {tasks.length > 0 && (
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: themeColors.textColor2 }]}>{t("schedule.day_panel.tasks", lang)}</Text>
          {tasks.map(({ task, lesson }, index) => {
            const completed = !!task.completed;
            const Icon = completed ? CheckSquare : Square;
            const title = task.text || t("tasks.empty_text", lang);
            const subject = subjects.get(lesson.subjectId)?.name || t("common.untitled", lang);
            return (
              <View key={task.id || index} style={styles.taskRow}>
                <SelectionButton
                  accessibilityLabel={`${subject}: ${title}`}
                  accessibilityState={{ checked: completed }} aria-checked={completed}
                  disabled={!task.id}
                  onPress={() => onToggleTask(task)}
                  style={styles.taskCheckbox}
                >
                  <Icon size={22} color={completed ? themeColors.accentTextColor : themeColors.textColor2}
                    weight={completed ? "fill" : "regular"} />
                </SelectionButton>
                <Pressable
                  accessibilityRole="button"
                  accessibilityHint={t("schedule.lesson_viewer.go_to_lesson", lang)}
                  onPress={() => onLessonPress(lesson)}
                  style={({ hovered }) => [styles.taskText, hovered && { backgroundColor: themeColors.hoverColor }]}
                >
                  <Text numberOfLines={2} style={[styles.rowText, {
                    color: completed ? themeColors.textColor2 : themeColors.textColor,
                    textDecorationLine: completed ? "line-through" : "none",
                  }]}>
                    {title}
                  </Text>
                  <Text numberOfLines={1} style={[styles.rowMeta, { color: themeColors.textColor2 }]}>{subject}</Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      )}
    </ScrollView>
  );

  if (!below) {
    return (
      <SidePanel visible={visible} windowClass={windowClass} themeColors={themeColors} title={title}
        contentKey={date.toDateString()} role="complementary" accessibilityLabel={t("schedule.day_panel.label", lang)}>
        {content}
      </SidePanel>
    );
  }
  return (
    <View
      role="complementary"
      aria-label={t("schedule.day_panel.label", lang)}
      style={[styles.panelBelow, { borderColor: themeColors.borderColor, backgroundColor: themeColors.backgroundColor }]}
    >
      {content}
    </View>
  );
}

const styles = StyleSheet.create({
  panelBelow: { maxHeight: "40%", borderTopWidth: StyleSheet.hairlineWidth },
  contentBelow: { width: "100%", alignSelf: "center" },
  content: { padding: SPACE.lg, gap: SPACE.lg },
  title: TYPE.title,
  focusCard: { borderLeftWidth: 4, borderRadius: 14, padding: 14, gap: 4 },
  focusLabel: { fontSize: 12, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.4 },
  focusTitle: { fontSize: 17, fontWeight: "700" },
  focusMeta: { fontSize: 13, fontWeight: "500" },
  focusDetail: { fontSize: 14, fontWeight: "700", marginTop: 4 },
  note: { fontSize: 14 },
  section: { gap: 6 },
  sectionTitle: { fontSize: 12, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.4 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 32 },
  rowText: { fontSize: 14, fontWeight: "600" },
  rowMeta: { fontSize: 12, fontWeight: "500" },
  taskRow: { flexDirection: "row", alignItems: "center" },
  taskCheckbox: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  taskText: { flex: 1, minWidth: 0, minHeight: 44, gap: 2, padding: 6, borderRadius: 10 },
});
