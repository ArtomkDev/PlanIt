import React, { useEffect } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from "react-native-reanimated";
import { useHoverTip } from "../../../components/ui/HoverTip";
import { CURVES } from "../../../config/motion";
import { RADIUS, SPACE, TYPE } from "../../../config/uiTokens";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";
import { getLocale, t } from "../../../utils/i18n";
import { formatDurationLabel } from "../../../utils/scheduleDisplay";
import { getLocalDayKey } from "../../../utils/taskViewFilter";

const PLOT_HEIGHT = 88;
const GROW_MS = 420;
const GROW_STAGGER = 30;
const curve = Easing.bezier(...CURVES.standard);

function Bar({ share, order, color }) {
  const reduceMotion = useReducedMotionPreference();
  const grown = useSharedValue(reduceMotion ? share : 0);
  useEffect(() => {
    grown.value = reduceMotion ? share
      : withDelay(order * GROW_STAGGER, withTiming(share, { duration: GROW_MS, easing: curve }));
  }, [grown, order, reduceMotion, share]);
  const size = useAnimatedStyle(() => ({ height: grown.value * PLOT_HEIGHT }));
  return <Animated.View style={[styles.bar, { backgroundColor: color }, share > 0 && styles.shortestBar, size]} />;
}

function Day({ day, order, share, showValue, today, themeColors, lang }) {
  const locale = getLocale(lang);
  const time = formatDurationLabel(day.minutes, lang);
  const summary = t("study.day_label", lang, {
    date: day.date.toLocaleDateString(locale, { day: "numeric", month: "short" }), count: day.due,
  });
  const { hoverProps, tip } = useHoverTip({ label: time, description: summary, themeColors });
  return (
    <View {...hoverProps} style={styles.day} accessible accessibilityLabel={`${summary}, ${time}`}>
      <View style={styles.plot}>
        {showValue && <View style={styles.value}>
          <Text numberOfLines={1} style={[TYPE.caption, styles.valueText, { color: themeColors.textColor }]}>{time}</Text>
        </View>}
        <Bar share={share} order={order} color={themeColors.accentTextColor} />
      </View>
      <View style={[styles.baseline, { backgroundColor: themeColors.borderColor }]} />
      <Text style={[TYPE.caption, today && styles.today, { color: today ? themeColors.textColor : themeColors.textColor2 }]}>
        {day.date.toLocaleDateString(locale, { weekday: "short" })}
      </Text>
      <View style={[styles.due, !!day.due && { backgroundColor: themeColors.backgroundColor3 }]}>
        {!!day.due && <Text style={[styles.dueText, { color: themeColors.textColor }]}>{day.due}</Text>}
      </View>
      {tip}
    </View>
  );
}

// Planned time for each day of the week. Only the busiest day carries its value; the rest are in the tooltip and the
// screen reader label. The number under a weekday is how many tasks are due then.
export default function WorkloadChart({ days, busiest, themeColors, lang }) {
  const peak = Math.max(1, ...days.map(day => day.minutes));
  const todayKey = getLocalDayKey(new Date());
  const hasDeadlines = days.some(day => day.due);
  return (
    <View style={styles.chart}>
      <View style={styles.legend}>
        <Text style={[TYPE.caption, styles.title, { color: themeColors.textColor2 }]}>{t("study.workload", lang)}</Text>
        {hasDeadlines && <>
          <View style={[styles.key, { backgroundColor: themeColors.backgroundColor3 }]} />
          <Text style={[TYPE.caption, { color: themeColors.textColor2 }]}>{t("study.deadlines", lang)}</Text>
        </>}
      </View>
      <View style={styles.days}>
        {days.map((day, index) => <Day key={index} day={day} order={index} share={day.minutes / peak} showValue={day === busiest}
          today={getLocalDayKey(day.date) === todayKey} themeColors={themeColors} lang={lang} />)}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  chart: { padding: SPACE.lg, gap: SPACE.md },
  legend: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { flex: 1 },
  key: { width: 14, height: 14, borderRadius: RADIUS.pill },
  days: { flexDirection: "row" },
  day: { flex: 1, alignItems: "center" },
  // The label of the tallest bar needs a line above the plot.
  plot: { alignSelf: "stretch", height: PLOT_HEIGHT + 22, alignItems: "center", justifyContent: "flex-end" },
  // Wider than its column, so a duration keeps one line over a narrow day.
  value: { width: 96, marginBottom: 4 },
  valueText: { textAlign: "center", fontWeight: "600" },
  bar: { width: 24, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  shortestBar: { minHeight: 4 },
  baseline: { alignSelf: "stretch", height: StyleSheet.hairlineWidth, marginBottom: 6 },
  today: { fontWeight: "700" },
  due: { minWidth: 22, height: 22, marginTop: 4, paddingHorizontal: 6, borderRadius: RADIUS.pill, alignItems: "center", justifyContent: "center" },
  dueText: { fontSize: 12, lineHeight: 16, fontWeight: "700", fontVariant: ["tabular-nums"] },
});
