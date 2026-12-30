import React, { useMemo } from "react";
import { Animated, Platform, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { BlurView } from "expo-blur";
import tinycolor from "tinycolor2";
import GradientBackground from "../../../components/ui/GradientBackground";
import { useTimeFormat } from "../../../context/TimeFormatContext";
import { SnowEdge } from "../../../context/SnowEdgeContext";
import { t } from "../../../utils/i18n";
import { formatDurationLabel } from "../../../utils/scheduleDisplay";
import { useNowTick } from "../../../hooks/useNowTick";
import useReduceTransparencyPreference from "../../../hooks/useReduceTransparencyPreference";
import { getLessonTimeRange } from "../../../utils/scheduleTime";
import { getLessonColors } from "../../../utils/scheduleColors";
import { normalizeGradientStops } from "../../../utils/gradientColors";
import useActivityTransition from "./useActivityTransition";
import CardIcon from "./CardIcon";

export default function BreakCard({ interval, previousLesson, schedule, targetDate, themeColors, lang, blurEnabled = true, onPress, expanded = false }) {
  const reduceTransparency = useReduceTransparencyPreference();
  const clock = useTimeFormat();
  const bounds = useMemo(() => getLessonTimeRange(targetDate, interval), [targetDate, interval]);
  const start = bounds.start?.getTime();
  const end = bounds.end?.getTime();
  const minuteNow = useNowTick(targetDate, !!targetDate, 60000);
  const minuteMs = minuteNow ? minuteNow.getTime() : 0;
  const needsSecondPrecision = !!minuteMs && Number.isFinite(start) && Number.isFinite(end)
    && minuteMs + 60000 >= start && minuteMs < end;
  const secondNow = useNowTick(targetDate, !!targetDate && needsSecondPrecision, 1000);
  const now = needsSecondPrecision ? secondNow : minuteNow;
  const active = !!now && now >= start && now < end;
  const appearance = useMemo(() => {
    const { subjectColor, activeGrad } = getLessonColors(previousLesson, schedule,
      previousLesson ? undefined : themeColors.accentColor);
    const darken = (color, amount) => tinycolor.mix(color, '#000000', amount).toRgbString();
    const shadeGradient = (amount) => activeGrad ? {
      ...activeGrad,
      colors: normalizeGradientStops(activeGrad).map((stop) => ({ ...stop, color: darken(stop.color, amount) })),
    } : null;
    return { border: darken(subjectColor, 15), fill: darken(subjectColor, 65),
      borderGradient: shadeGradient(15), fillGradient: shadeGradient(65) };
  }, [previousLesson, schedule, themeColors.accentColor]);
  const { activeOpacity, inactiveOpacity } = useActivityTransition(active);
  const seconds = active ? Math.max(0, Math.ceil((end - now) / 1000)) : 0;
  const elapsed = active ? (now - start) / (end - start) : 1;
  const countdown = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  const duration = formatDurationLabel(start != null && end != null ? (end - start) / 60000 : interval.duration, lang);
  const renderContent = (highlighted) => {
    const foreground = highlighted ? '#FFFFFF' : themeColors.textColor;
    const muted = highlighted ? 'rgba(255,255,255,0.78)' : themeColors.textColor2;
    return <View style={styles.row}>
      <View style={styles.label}>
        <CardIcon name={highlighted ? "timer" : "coffee"} size={15} color={muted} />
        <Text style={[styles.title, { color: foreground }]}>
          {t(interval.type === 'free' ? 'schedule.day_schedule.free_time' : 'schedule.day_schedule.break', lang)}
        </Text>
      </View>
      <Text numberOfLines={1} testID={highlighted === active ? 'schedule-gap-duration' : undefined}
        accessibilityLabel={highlighted ? t('common.remaining_time', lang, { time: countdown }) : duration}
        style={[styles.duration, { color: muted }]}>{highlighted ? countdown : duration}</Text>
      <Text style={[styles.time, { color: muted }]}>{clock.range(interval.start, interval.end)}</Text>
    </View>;
  };
  return (
    <TouchableOpacity style={[styles.outline, { backgroundColor: themeColors.backgroundColor2 }]} testID="schedule-gap"
      onPress={onPress} activeOpacity={0.8} accessibilityRole="button"
      hitSlop={{ top: 4, bottom: 4 }} accessibilityState={{ expanded }} aria-expanded={expanded}
      accessibilityLabel={`${t(interval.type === 'free' ? 'schedule.day_schedule.free_time' : 'schedule.day_schedule.break', lang)}, ${clock.range(interval.start, interval.end)}, ${duration}`}
      accessibilityHint={t(expanded ? 'schedule.day_schedule.hide_other_breaks' : 'schedule.day_schedule.show_all_breaks', lang)}>
      <SnowEdge inset={14} inside />
      <Animated.View style={{ opacity: inactiveOpacity }}
        aria-hidden={active} accessibilityElementsHidden={active} importantForAccessibility={active ? 'no-hide-descendants' : 'auto'}>
        {renderContent(false)}
      </Animated.View>
      <Animated.View pointerEvents="none" testID="schedule-gap-active"
        aria-hidden={!active} accessibilityElementsHidden={!active} importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
        style={[styles.activeLayer, { opacity: activeOpacity }]}>
        <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
          style={StyleSheet.absoluteFill}>
          <GradientBackground gradient={appearance.borderGradient} fallbackColor={appearance.border} style={styles.activeOutline}>
            <View style={styles.backgroundClip}>
              <GradientBackground gradient={appearance.fillGradient} fallbackColor={appearance.fill}
                style={[styles.softBackground, blurEnabled && styles.backgroundBlur]} />
              {blurEnabled && !reduceTransparency && Platform.OS === 'ios' && <BlurView intensity={35} tint="systemUltraThinMaterialDark" style={StyleSheet.absoluteFill} />}
              <View testID="schedule-gap-elapsed" style={[styles.elapsed, { width: `${elapsed * 100}%` }]} />
            </View>
          </GradientBackground>
        </View>
        {renderContent(true)}
      </Animated.View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  outline: { position: 'relative', marginHorizontal: 12, marginBottom: 8, padding: 1, borderRadius: 14, overflow: 'hidden' },
  activeLayer: { ...StyleSheet.absoluteFill, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(255,255,255,0.24)' },
  activeOutline: { flex: 1, padding: 1, borderRadius: 14 },
  backgroundClip: { flex: 1, borderRadius: 13, overflow: 'hidden' },
  softBackground: { position: 'absolute', top: -18, right: -18, bottom: -18, left: -18 },
  backgroundBlur: Platform.select({ web: { filter: 'blur(16px)' }, android: { filter: [{ blur: 16 }] }, default: {} }),
  elapsed: { position: 'absolute', top: 0, bottom: 0, left: 0, backgroundColor: 'rgba(255,255,255,0.1)' },
  row: { minHeight: 36, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 13, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 4 },
  label: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  title: { fontSize: 13, lineHeight: 18, fontWeight: '600', flexShrink: 1 },
  duration: { fontSize: 13, lineHeight: 18, minWidth: 48, fontVariant: ['tabular-nums'] },
  time: { fontSize: 13, lineHeight: 18, marginLeft: 'auto', fontVariant: ['tabular-nums'] },
});
