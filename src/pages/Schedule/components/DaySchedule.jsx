import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Animated as NativeAnimated, Platform, StyleSheet, Text, View, TouchableOpacity, ScrollView } from "react-native";
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { Easing, FadeIn, FadeOut, LinearTransition } from "react-native-reanimated";
import { useScheduleData, useScheduleLayout } from "../../../context/ScheduleProvider";
import LessonCard from "./LessonCard";
import BreakCard from "./BreakCard";
import { buildDayTimeline, createDateAtTime } from "../../../utils/scheduleTime";
import { getDayCardHeight, getOverlapGroupLayout, getOverlapGroups, getUsualClassMinutes } from "../dayTimelineLayout";
import { useNowTick } from "../../../hooks/useNowTick";
import { plannerNow } from "../../../utils/plannerClock";
import useScrollEdgeBlur from "../../../hooks/useScrollEdgeBlur";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";
import useWindowClass from "../../../hooks/useWindowClass";
import { isLowEndDevice } from "../../../utils/devicePerformance";
import { keepStillOnResize } from "../../../utils/layoutTransition";
import themes from "../../../config/themes";
import { t } from "../../../utils/i18n";
import { APP_HEADER_CONTENT_GAP, getDayColumnMaxWidth, getScheduleHeaderHeight, getTabBarHeight } from "../../../config/layoutMetrics";
import { triggerHaptic } from "../../../utils/haptics";
import { CalendarStar } from "phosphor-react-native";
import AppButton from "../../../components/ui/AppButton";
import BlymPose from "../../../components/ui/BlymPose";

const timelineTransition = keepStillOnResize(LinearTransition.duration(220).easing(Easing.out(Easing.cubic)));
const gapEnter = FadeIn.duration(180);
const gapExit = FadeOut.duration(140);
const GAP_PREVIEW_DURATION = 5000;
const CONTENT_PADDING = 16;
const CARD_GAP = 8;
// Low-end devices never animate the timeline, so they skip the Reanimated wrapper cost per row.
const TimelineRow = isLowEndDevice ? View : Animated.View;

export default function DaySchedule({ 
  targetDate, 
  dayData,
  getLessonTaskCount,
  decorationsReady,
  moving,
  onLessonPress, 
  onLessonLongPress, 
  onEmptyPress,
  onRestoreDay,
  headerHeight,
  onActiveEdges,
  poseActive,
}) {
  const { schedule, global, lang } = useScheduleData();
  const { tabBarHeight } = useScheduleLayout();
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: screenHeight } = useWindowClass();
  
  const [mode, accent] = global?.theme || ["light", "blue"];
  const themeColors = themes.getColors(mode, accent);

  const safeTabBarHeight = getTabBarHeight(tabBarHeight, insets.bottom);
  const resolvedHeaderHeight = headerHeight ?? getScheduleHeaderHeight(insets.top);
  const isIosPhone = Platform.OS === "ios" && resolvedHeaderHeight > 0;
  const Scroll = isIosPhone ? NativeAnimated.ScrollView : ScrollView;
  const edges = useScrollEdgeBlur({
    enabled: isIosPhone && global?.blur !== false, topGap: APP_HEADER_CONTENT_GAP,
  });
  useLayoutEffect(() => {
    onActiveEdges?.(edges);
  }, [edges, onActiveEdges]);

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
  const usualMinutes = getUsualClassMinutes(schedule);
  const overlapGroups = useMemo(() => getOverlapGroups(timeline), [timeline]);
  const groupedLessons = useMemo(() => new Set([...overlapGroups.values()].flatMap((group) => (
    group.slice(1).map(({ lesson }) => lesson)
  ))), [overlapGroups]);
  const firstLessonIndex = timeline.findIndex((entry) => entry.type === "lesson");
  const now = useNowTick(targetDate, timeline.some((entry) => entry.type !== "lesson"), 60000);
  const reduceMotion = useReducedMotionPreference() || isLowEndDevice;
  const nowTime = now?.getTime() ?? plannerNow();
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

  const loading = schedule?.liveCode && !schedule.version;
  const handleEmptyLongPress = () => {
    triggerHaptic("longPress");
    onEmptyPress?.();
  };

  return (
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
          timeline.map((entry, index) => groupedLessons.has(entry.lesson) ? null : entry.type === "lesson" ? (
            <TimelineRow key={'lesson-' + entry.lesson.index} layout={reduceMotion ? undefined : timelineTransition}>
              {overlapGroups.has(index) ? (
                <OverlapGroup group={overlapGroups.get(index)} usualMinutes={usualMinutes} first={index === firstLessonIndex}
                  targetDate={targetDate} getLessonTaskCount={getLessonTaskCount}
                  decorationsReady={decorationsReady} moving={moving}
                  onLessonPress={onLessonPress} onLessonLongPress={onLessonLongPress} />
              ) : <LessonCard
                lesson={entry.lesson}
                taskCount={getLessonTaskCount?.(entry.lesson, targetDate)}
                dayHeight={getDayCardHeight(entry.lesson.timeInfo, usualMinutes)}
                firstOfDay={index === firstLessonIndex}
                decorationsReady={decorationsReady}
                moving={moving}
                onPress={onLessonPress}
                onLongPress={onLessonLongPress}
              />}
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
            {!loading && <BlymPose mood="sleeping" active={poseActive} style={styles.emptyPose} />}
            <Text style={[styles.noData, {color: themeColors.textColor2}]}>
              {t(loading ? 'schedule.loading' : 'schedule.day_schedule.no_classes', lang)}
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
}

// Classes that overlap stand side by side, each beside the time it shares with the others.
function OverlapGroup({ group, targetDate, getLessonTaskCount, usualMinutes, first, decorationsReady, moving, onLessonPress, onLessonLongPress }) {
  const { height, places } = useMemo(() => getOverlapGroupLayout(group, usualMinutes, CARD_GAP), [group, usualMinutes]);
  return (
    <View testID="overlap-group" style={{ height }}>
      {places.map(({ lesson, lanes, left, width, ...place }, index) => (
        <View key={lesson.index} style={[styles.overlapCard, place, {
          left: `${left * 100}%`, width: `${width * 100}%`,
          paddingLeft: left > 0 ? CARD_GAP / 2 : 0, paddingRight: left + width < 1 ? CARD_GAP / 2 : 0,
        }]}>
          <LessonCard lesson={lesson} compact showTime narrow={lanes > 2} firstOfDay={first && index === 0}
            taskCount={getLessonTaskCount?.(lesson, targetDate)}
            decorationsReady={decorationsReady} moving={moving} onPress={onLessonPress} onLongPress={onLessonLongPress} />
        </View>
      ))}
    </View>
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
  overlapCard: { position: 'absolute' },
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
    marginTop: 64,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyPose: { marginBottom: 12 },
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
