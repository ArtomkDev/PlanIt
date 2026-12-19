import React, { useCallback, useEffect, useRef, useState } from "react";
import { Animated as NativeAnimated, Platform, StyleSheet, Text, View, TouchableOpacity, ScrollView, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { Easing, FadeIn, FadeOut, LinearTransition } from "react-native-reanimated";
import { useScheduleData, useScheduleLayout } from "../../../context/ScheduleProvider";
import LessonCard from "./LessonCard";
import BreakCard from "./BreakCard";
import { buildDayTimeline, createDateAtTime } from "../../../utils/scheduleTime";
import { useNowTick } from "../../../hooks/useNowTick";
import useScrollEdgeBlur from "../../../hooks/useScrollEdgeBlur";
import EdgeGradientScrim, { HEADER_FADE_EXTENT } from "../../../components/ui/EdgeGradientScrim";
import { usesFloatingBottomNavigation } from "../../../navigation/navigationMetrics";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";
import { isLowEndDevice } from "../../../utils/devicePerformance";
import themes from "../../../config/themes";
import { t } from "../../../utils/i18n";
import { APP_HEADER_CONTENT_GAP, getDayColumnMaxWidth, getScheduleHeaderHeight, getTabBarHeight } from "../../../config/layoutMetrics";
import { triggerHaptic } from "../../../utils/haptics";
import { CalendarStar } from "phosphor-react-native";
import AppButton from "../../../components/ui/AppButton";

const timelineTransition = LinearTransition.duration(220).easing(Easing.out(Easing.cubic));
const gapEnter = FadeIn.duration(180);
const gapExit = FadeOut.duration(140);
const GAP_PREVIEW_DURATION = 5000;
const CONTENT_PADDING = 16;
// Low-end devices never animate the timeline, so they skip the Reanimated wrapper cost per row.
const TimelineRow = isLowEndDevice ? View : Animated.View;

export default function DaySchedule({ 
  targetDate, 
  dayData,
  decorationsReady,
  moving,
  onLessonPress, 
  onLessonLongPress, 
  onEmptyPress,
  onRestoreDay,
  headerHeight,
}) {
  const { schedule, global, lang } = useScheduleData();
  const { tabBarHeight } = useScheduleLayout();
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: screenHeight } = useWindowDimensions();
  
  const [mode, accent] = global?.theme || ["light", "blue"];
  const themeColors = themes.getColors(mode, accent);

  const safeTabBarHeight = getTabBarHeight(tabBarHeight, insets.bottom);
  const resolvedHeaderHeight = headerHeight ?? getScheduleHeaderHeight(insets.top);
  const isIosPhone = Platform.OS === "ios" && resolvedHeaderHeight > 0;
  const Scroll = isIosPhone ? NativeAnimated.ScrollView : ScrollView;
  const edges = useScrollEdgeBlur({
    enabled: isIosPhone && global?.blur !== false, topGap: APP_HEADER_CONTENT_GAP,
  });
  // The long-press area can extend well past the last card on short days.
  const { onContentSizeChange, ...scrollProps } = edges?.scrollProps ?? {};
  const bounds = useRef({});
  const measureTimeline = (key, value) => {
    bounds.current[key] = value;
    const { start, end } = bounds.current;
    if (start != null && end != null) onContentSizeChange(0, start + end);
  };

  const PlannedWork = global?.weeklyPlan?.blocks?.length ? require("./PlannedWork").default : null;
  const timeline = dayData.timeline || buildDayTimeline(schedule, dayData.lessons || []);
  const firstLessonIndex = timeline.findIndex((entry) => entry.type === "lesson");
  const now =useNowTick(targetDate, timeline.some((entry) => entry.type !== "lesson"), 60000);
  const reduceMotion = useReducedMotionPreference() || isLowEndDevice;
  const nowTime = now?.getTime() ?? Date.now();
  // Before the first class only today's countdown matters; another day simply starts with its first class.
  const isTargetToday = targetDate.toDateString() === new Date(nowTime).toDateString();
  const showsGap = (index) => index > firstLessonIndex || isTargetToday;
  const visibleGapIndex = timeline.findIndex((entry, index) => entry.type !== "lesson" && showsGap(index)
    && createDateAtTime(targetDate, entry.end)?.getTime() > nowTime);
  const lastLessonEnd = timeline.reduce((latest, entry) => {
    if (entry.type !== "lesson") return latest;
    const start = createDateAtTime(targetDate, entry.lesson.timeInfo.start);
    const end = createDateAtTime(targetDate, entry.lesson.timeInfo.end);
    if (!start || !end) return latest;
    if (end < start) end.setDate(end.getDate() + 1);
    return Math.max(latest, end.getTime());
  }, 0);
  const dayCompleted = lastLessonEnd > 0 && nowTime >= lastLessonEnd;
  const collapsedGapIndex = visibleGapIndex >= 0 ? visibleGapIndex : dayCompleted
    ? timeline.findIndex((entry, index) => entry.type !== "lesson" && index > firstLessonIndex)
    : -1;
  const [previewGaps, setPreviewGaps] = useState(false);
  const previewTimeout = useRef(null);
  useEffect(() => {
    setPreviewGaps(false);
    return () => clearTimeout(previewTimeout.current);
  }, [targetDate.getTime(), schedule?.id]);

  const showAllGaps = previewGaps;
  const toggleGaps = useCallback(() => {
    clearTimeout(previewTimeout.current);
    if (showAllGaps) {
      setPreviewGaps(false);
      return;
    }
    setPreviewGaps(true);
    previewTimeout.current = setTimeout(() => setPreviewGaps(false), GAP_PREVIEW_DURATION);
  }, [showAllGaps]);

  const handleEmptyLongPress = () => {
    triggerHaptic("longPress");
    onEmptyPress?.();
  };

  const list = (
    <Scroll
      {...scrollProps}
      contentContainerStyle={[styles.scrollContent, {
        maxWidth: getDayColumnMaxWidth(windowWidth), paddingTop: resolvedHeaderHeight + APP_HEADER_CONTENT_GAP,
      }]}
      showsVerticalScrollIndicator={false}
      overScrollMode="always"
    >
      {PlannedWork && <PlannedWork date={targetDate} themeColors={themeColors} />}
      {dayData.oneTime && <OneTimeDayNotice themeColors={themeColors} lang={lang}
        onRestore={onRestoreDay && (() => onRestoreDay(targetDate))} />}
      <TouchableOpacity
        accessible={false}
        activeOpacity={1}
        style={{ minHeight: screenHeight * 0.6 }}
        onLayout={edges && (event => measureTimeline("start", event.nativeEvent.layout.y))}
        onLongPress={onEmptyPress ? handleEmptyLongPress : undefined}
        delayLongPress={500}
      >
        {timeline.length > 0 ? (
          timeline.map((entry, index) => entry.type === "lesson" ? (
            <TimelineRow key={'lesson-' + entry.lesson.index} layout={reduceMotion ? undefined : timelineTransition}>
              <LessonCard
                lesson={entry.lesson}
                firstOfDay={index === firstLessonIndex}
                decorationsReady={decorationsReady}
                moving={moving}
                onPress={onLessonPress}
                onLongPress={onLessonLongPress}
              />
            </TimelineRow>
          ) : showAllGaps || index === collapsedGapIndex ? (
            <TimelineRow key={`gap-${entry.start}-${entry.end}`} collapsable={false}
              layout={reduceMotion ? undefined : timelineTransition}
              entering={reduceMotion ? undefined : gapEnter} exiting={reduceMotion ? undefined : gapExit}>
              <BreakCard interval={entry} previousLesson={timeline[index - 1]?.lesson} schedule={schedule}
                onPress={toggleGaps} expanded={showAllGaps}
                targetDate={targetDate} themeColors={themeColors} lang={lang} blurEnabled={global?.blur ?? true} />
            </TimelineRow>
          ) : null)
        ) : (
          <View style={styles.emptyContainer}>
            <Text style={[styles.noData, {color: themeColors.textColor2}]}>
              {t(schedule?.liveCode && !schedule.version ? 'schedule.loading' : 'schedule.day_schedule.no_classes', lang)}
            </Text>
            {!!onEmptyPress && <TouchableOpacity accessibilityRole="button" accessibilityLabel={t('schedule.lesson_editor.new_lesson', lang)} onPress={handleEmptyLongPress}
              style={[styles.addButton, { backgroundColor: themeColors.accentColor }]}>
              <Text style={[styles.hint, { color: themeColors.textOnAccent }]}>{t('schedule.lesson_editor.new_lesson', lang)}</Text>
            </TouchableOpacity>}
          </View>
        )}

        <View style={{ height: safeTabBarHeight }} onLayout={edges && (event => {
          const { y, height } = event.nativeEvent.layout;
          measureTimeline("end", y + height);
        })} />
      </TouchableOpacity>
    </Scroll>
  );

  if (!isIosPhone) return list;
  return (
    <>
      {list}
      {edges && <EdgeGradientScrim edge="top" color={themeColors.backgroundColor}
        height={resolvedHeaderHeight + HEADER_FADE_EXTENT} intensity="header" blurOpacity={edges.top} />}
      {usesFloatingBottomNavigation(global?.navigationStyle) && (
        <EdgeGradientScrim edge="bottom" color={themeColors.backgroundColor}
          navigation={{ settings: global, bottomInset: insets.bottom }}
          height={safeTabBarHeight + 18} intensity="subtle" blurOpacity={edges?.bottom} />
      )}
    </>
  );
}

function OneTimeDayNotice({ themeColors, lang, onRestore }) {
  return (
    <View style={[styles.oneTime, { backgroundColor: themeColors.backgroundColor2, borderColor: themeColors.borderColor }]}>
      <CalendarStar size={20} weight="duotone" color={themeColors.accentTextColor} />
      <Text style={[styles.oneTimeText, { color: themeColors.textColor }]}>{t("schedule.one_time.notice", lang)}</Text>
      {onRestore && <AppButton themeColors={themeColors} variant="ghost" label={t("schedule.one_time.restore", lang)}
        onPress={onRestore} />}
    </View>
  );
}

const styles = StyleSheet.create({
  oneTime: {
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 12,
    paddingLeft: 14, paddingRight: 4, paddingVertical: 4, minHeight: 48, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth,
  },
  oneTimeText: { flex: 1, minWidth: 140, fontSize: 14, lineHeight: 20 },
  scrollContent: {
    width: '100%',
    alignSelf: 'center',
    padding: CONTENT_PADDING,
  },
  emptyContainer: {
    marginTop: 80,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noData: {
    fontSize: 20,
    fontWeight: '600',
    marginBottom: 8,
  },
  hint: {
    fontSize: 14,
    textAlign: 'center',
  },
  addButton: { minHeight: 44, paddingHorizontal: 20, paddingVertical: 12, borderRadius: 14, marginTop: 8 },
});
