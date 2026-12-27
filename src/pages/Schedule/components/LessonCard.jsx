import React, { useState, useMemo, useEffect, useLayoutEffect, useRef, useCallback, useId } from "react";
import { StyleSheet, Text, TouchableOpacity, View, Animated, Platform } from "react-native";
import Svg, { Defs, G, Use, LinearGradient, Mask, Rect, Stop } from "react-native-svg";
import { cancelAnimation, createAnimatedComponent, Easing, runOnJS, useAnimatedProps, useAnimatedReaction, useSharedValue, withDelay, withTiming } from "react-native-reanimated";
import { useTimeFormat } from "../../../context/TimeFormatContext";
import { useScheduleData } from "../../../context/ScheduleProvider";
import { useDaySchedule } from "../../../context/DayScheduleProvider";
import { SnowEdge } from "../../../context/SnowEdgeContext";
import { useNowTick } from "../../../hooks/useNowTick";
import useAppTheme from "../../../hooks/useAppTheme";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";
import GradientBackground from "../../../components/ui/GradientBackground";
import SubjectPattern from "../../../components/SubjectPattern";
import { getIconComponent } from "../../../config/subjectIcons";
import { triggerHaptic } from "../../../utils/haptics";
import { t } from "../../../utils/i18n";
import { formatDurationLabel, formatLessonLocation } from "../../../utils/scheduleDisplay";
import { getLessonColors } from "../../../utils/scheduleColors";
import { getDurationMinutes } from "../../../utils/scheduleTime";
import { DAY_CARD_HEIGHT } from "../dayTimelineLayout";
import useActivityTransition from "./useActivityTransition";
import { getClassArtwork } from "../../../config/classPictures";
import ClassPicture from "../../../components/ClassPicture";
import CardIcon from "./CardIcon";
import {
  colorWithAlpha,
  getGradientColors,
  getReadableForeground,
  isLightForeground,
  subdueColor,
  subdueGradient,
} from "../../../utils/gradientColors";

const ICON_SIZE = 18;
const PATTERN_ICON_OPACITY = 0.2;
const PAST_SURFACE_BLEND = 0.42;
const PAST_PATTERN_OPACITY_SCALE = 0.65;
const CARD_BORDER_RADIUS = 18;
const COMPACT_BORDER_RADIUS = 14;
export const getLessonCardRadius = (compact, cardStyle, cardRadius) =>
  cardRadius ?? (cardStyle === 'plain' ? 6 : compact ? COMPACT_BORDER_RADIUS : CARD_BORDER_RADIUS);
const CARD_PRESS_SLOP = 12;
const COMPACT_TITLE_LINE_HEIGHT = 18;
const COMPACT_PADDING = 7;
const COMPACT_GAP = 4;
const COMPACT_FOOTER_HEIGHT = 16;
// A lower week card keeps its title only, with the start time beside it when the card has a time of its own.
const COMPACT_LOW_HEIGHT = 56;
const COMPACT_LOW_PADDING = 4;
// From this height a card's own time fits under the title along with the place, which leaves the top row to the type.
const COMPACT_TIME_ROW_HEIGHT = 124;
const NARROW_PADDING = 6;
const NARROW_TITLE_SIZE = 12;
const NARROW_TITLE_LINE_HEIGHT = 16;
// Below this width the times of a narrow card do not fit on one line, so it says only when the class starts.
const NARROW_RANGE_WIDTH = 82;
const CHIP_HEIGHT = 20;
const ACTIVE_TIME_ROW_HEIGHT = 2 * (COMPACT_PADDING + CHIP_HEIGHT + COMPACT_GAP) + COMPACT_TITLE_LINE_HEIGHT;
// A week card larger than this base grows its text and chips in proportion, up to the cap.
const SCALE_BASE_WIDTH = 230;
const SCALE_BASE_HEIGHT = 90;
const MAX_CONTENT_SCALE = 1.5;
// Two pattern columns: a week card's pattern only grows in these steps, so a column narrowing beside a panel keeps it.
const PATTERN_WIDTH_STEP = 92;
const PATTERN_REVEAL_DURATION = 1000;
const PATTERN_CARD_STAGGER = 180;
const PATTERN_WAVE_SOFTNESS = 0.8;
const AnimatedWaveGradient = createAnimatedComponent(LinearGradient);
// The development-only screenshot switch; release bundles drop the require together with the dead branch.
const useDevActiveLessonTimeLeft = __DEV__
  ? require('../../../config/development/screenshotMode').useDevActiveLessonTimeLeft
  : () => null;

const getPatternPositions = (width, height) => {
  if (width < 52 || height < 52) return [];
  const columns = Math.floor((width - 52) / 46) + 1;
  const rows = Math.floor((height - 52) / 38) + 1;
  const positions = [];
  for (let row = 0; row < rows; row += 1) {
    const count = Math.max(1, columns - row % 2);
    const top = (height - (rows - 1) * 38 - ICON_SIZE) / 2 + row * 38;
    const start = (width - (count - 1) * 46 - ICON_SIZE) / 2;
    for (let column = 0; column < count; column += 1) {
      positions.push({
        key: `${row}-${column}`,
        left: start + column * 46,
        top,
        angle: (row + column) % 2 ? 8 : -8,
      });
    }
  }
  return positions;
};

function getTimerState(startStr, endStr, targetDate, nowValue) {
  if (!startStr || !endStr || !targetDate || !nowValue) return { isActive: false };
  const now = new Date(nowValue);
  const target = new Date(targetDate);
  target.setHours(0, 0, 0, 0);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  
  const diffDays = Math.round((today.getTime() - target.getTime()) / (1000 * 60 * 60 * 24));
  
  if (diffDays !== 0 && diffDays !== 1) return { isActive: false, isPast: diffDays > 0 };
  
  const [sH, sM] = startStr.split(":").map(Number);
  const [eH, eM] = endStr.split(":").map(Number);
  
  let startMins = sH * 60 + sM;
  let endMins = eH * 60 + eM;
  if (endMins < startMins) endMins += 24 * 60;
  
  let currentMins = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  
  if (diffDays === 1) {
     if (startMins >= 12 * 60 && currentMins < 12 * 60) {
         currentMins += 24 * 60;
     } else {
         return { isActive: false, isPast: true };
     }
  }
  
  if (currentMins >= startMins && currentMins < endMins) {
     return { isActive: true, minutesLeft: Math.ceil(endMins - currentMins) };
  }
  return { isActive: false, isPast: diffDays === 0 && currentMins >= endMins };
}

function useLessonData(lesson, schedule, isDark, isSubdued, premiumAppearance) {
  return useMemo(() => {
    const { subjects = [], teachers = [] } = schedule || {};
    const subject = subjects.find((s) => s.id === lesson?.subjectId) || {};
    const instanceData = lesson?.data || {};

    const teacherId = instanceData.teachers !== undefined
      ? instanceData.teachers?.[0]
      : (instanceData.teacher ?? subject.teachers?.[0] ?? subject.teacher);
    const teacher = teachers.find((t) => t.id === teacherId) || {};
    
    const picture = getClassArtwork(subject, premiumAppearance);
    const { subjectColor, activeGrad } = getLessonColors(lesson, schedule);
    const pastSurface = isDark ? '#121214' : '#F2F4F7';
    const displayColor = isSubdued && typeof subdueColor === 'function'
      ? subdueColor(subjectColor, pastSurface, PAST_SURFACE_BLEND)
      : subjectColor;
    const displayGrad = isSubdued && activeGrad && typeof subdueGradient === 'function'
      ? subdueGradient(activeGrad, pastSurface, PAST_SURFACE_BLEND)
      : activeGrad;

    const hasRenderableGradient = getGradientColors(displayGrad).length > 0;
    const contentColor = getReadableForeground(
      hasRenderableGradient ? displayGrad : displayColor,
      isDark ? '#ffffff' : '#111827',
    );

    return {
      subject,
      teacher,
      displayType: instanceData.type ?? subject.type,
      displayRoom: instanceData.room ?? subject.room,
      displayBuilding: instanceData.building ?? subject.building,
      MainIcon: getIconComponent(subject.icon),
      picture,
      activeGrad: picture ? null : displayGrad,
      subjectColor: picture ? picture.colors[0] : displayColor,
      contentColor: picture ? picture.foreground || '#FFFFFF' : contentColor,
      activePillText: '#111827',
    };
  }, [lesson, schedule, isDark, isSubdued, premiumAppearance]);
}

const ActiveHighlight = React.memo(({ opacity, isDark, radius }) => (
  <Animated.View
    pointerEvents="none"
    accessible={false}
    accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants"
    testID="lesson-active-outline"
    style={[styles.activeOutline, {
      borderColor: isDark ? 'rgba(255,255,255,0.95)' : 'rgba(0,0,0,0.6)',
      borderRadius: radius - 1,
      opacity,
    }]}
  />
));

// frameStyle lets a week card fill itself with a pattern wider than it; the frame centres and clips it.
const BackgroundPattern = React.memo(({ MainIcon, color, width, height, order, moving, reveal = true, frameStyle, subdued = false }) => {
  const id = useId();
  const patternId = `lesson-pattern-${id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const positions = useMemo(() => getPatternPositions(width, height), [width, height]);
  const reduceMotion = useReducedMotionPreference();
  const skipReveal = !reveal || reduceMotion || Platform.OS === 'android';
  const progress = useSharedValue(skipReveal ? 1 : 0);
  const [revealed, setRevealed] = useState(skipReveal);
  const finishReveal = useCallback(() => setRevealed(true), []);
  useAnimatedReaction(
    () => moving?.value ?? false,
    (isMoving) => {
      if (!isMoving) return;
      cancelAnimation(progress);
      progress.value = 1;
      runOnJS(finishReveal)();
    },
  );
  const gradientId = `${patternId}-gradient`;
  const maskId = `${patternId}-mask`;
  const waveProps = useAnimatedProps(() => {
    const start = progress.value * (1 + PATTERN_WAVE_SOFTNESS) - PATTERN_WAVE_SOFTNESS;
    return {
      x1: `${(1 - start) * 100}%`,
      y1: `${start * 100}%`,
      x2: `${(1 - start - PATTERN_WAVE_SOFTNESS) * 100}%`,
      y2: `${(start + PATTERN_WAVE_SOFTNESS) * 100}%`,
    };
  });
  useEffect(() => {
    if (revealed || skipReveal || moving?.value) {
      progress.value = 1;
      setRevealed(true);
      return;
    }
    progress.value = withDelay(
      Math.max(0, order) * PATTERN_CARD_STAGGER,
      withTiming(1, { duration: PATTERN_REVEAL_DURATION, easing: Easing.linear }, (finished) => {
        if (finished) runOnJS(finishReveal)();
      }),
    );
    return () => cancelAnimation(progress);
  }, [finishReveal, moving, progress, skipReveal, order, revealed]);
  const iconColor = colorWithAlpha(color, PATTERN_ICON_OPACITY, color);

  return (
    <View
      style={[styles.patternLayer, frameStyle || { width, height }, subdued && { opacity: PAST_PATTERN_OPACITY_SCALE }]}
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      collapsable={false}
    >
      <Svg width={width} height={height}>
        <Defs>
          <G id={patternId}>
            <MainIcon size={ICON_SIZE} color={iconColor} weight="regular" />
          </G>
          {!revealed && <AnimatedWaveGradient id={gradientId} gradientUnits="objectBoundingBox" animatedProps={waveProps}>
            <Stop offset="0%" stopColor="white" stopOpacity={1} />
            <Stop offset="25%" stopColor="white" stopOpacity={0.84} />
            <Stop offset="50%" stopColor="white" stopOpacity={0.5} />
            <Stop offset="75%" stopColor="white" stopOpacity={0.16} />
            <Stop offset="100%" stopColor="white" stopOpacity={0} />
          </AnimatedWaveGradient>}
          {!revealed && <Mask id={maskId} maskUnits="userSpaceOnUse" x={0} y={0} width={width} height={height}>
            <Rect x={0} y={0} width={width} height={height} fill={`url(#${gradientId})`} />
          </Mask>}
        </Defs>
        <G mask={revealed ? undefined : `url(#${maskId})`}>
          {positions.map(({ key, left, top, angle }) => (
            <Use
              key={key}
              href={`#${patternId}`}
              transform={`translate(${left} ${top}) rotate(${angle} ${ICON_SIZE / 2} ${ICON_SIZE / 2})`}
            />
          ))}
        </G>
      </Svg>
    </View>
  );
});

// Whole minutes match the day panel and cannot be misread as the class time.
const LessonCountdown = React.memo(({ timeInfo, targetDate, enabled, lang, color, fixedTimeLeft }) => {
  const now = useNowTick(targetDate, enabled && !fixedTimeLeft, 60000);
  const { minutesLeft = 0 } = getTimerState(timeInfo?.start, timeInfo?.end, targetDate, now);
  const time = `${fixedTimeLeft ?? minutesLeft} ${t("schedule.main_screen.minutes", lang)}`;
  return (
    <Text accessibilityLabel={t("common.remaining_time", lang, { time })} style={[styles.timeText, { color }]} numberOfLines={1}>
      {t("common.time_left_short", lang, { time })}
    </Text>
  );
});

// compact fills a week grid cell: the row already shows the slot number and time, so only a class at a time of its own
// shows it (`showTime`). `narrow` is a card that shares its column with another one.
// A day card is `dayHeight` tall, by the length of its class: a low one keeps the place beside its title, a tall one
// also says how long the class is.
// While its `resizeGate` (see WeekGrid) is active the card is being animated to a new size: it keeps its measured
// size, so neither its text nor its pattern renders again on every frame, and takes the final size once the gate opens.
export const LessonCardPure = React.memo(({
  lesson, schedule, lang, targetDate, isDark, onPress, onLongPress, decorationsReady = true, moving,
  firstOfDay = false, compact = false, showTime = false, narrow = false, taskCount = 0, resizeGate, cardStyle, cardRadius,
  premiumAppearance, dayHeight = DAY_CARD_HEIGHT,
}) => {
  const clock = useTimeFormat();
  const timerNow = useNowTick(targetDate, !!targetDate && !!lesson?.timeInfo?.start && !!lesson?.timeInfo?.end, 60000);
  const [cardSize, setCardSize] = useState({ width: 0, height: 0 });
  const [contentScale, setContentScale] = useState(1);
  const [startOnly, setStartOnly] = useState(false);
  const pressOrigin = useRef(null);
  const { isActive: isActiveNow, isPast, minutesLeft } = useMemo(
    () => getTimerState(lesson?.timeInfo?.start, lesson?.timeInfo?.end, targetDate, timerNow),
    [lesson?.timeInfo?.start, lesson?.timeInfo?.end, targetDate, timerNow]
  );
  const demoTimeLeft = useDevActiveLessonTimeLeft();
  const fixedTimeLeft = firstOfDay ? demoTimeLeft : null;
  const isActive = isActiveNow || !!fixedTimeLeft;
  const isSubdued = isPast && !isActive;

  const {
    subject, teacher, displayType, displayRoom, displayBuilding, MainIcon, activeGrad,
    subjectColor, contentColor, activePillText, picture,
  } = useLessonData(lesson, schedule, isDark, isSubdued, premiumAppearance);
  const teacherName = teacher?.name?.trim();
  const footerItems = (teacherName ? 1 : 0) + (displayRoom || displayBuilding ? 1 : 0);

  const { activeOpacity, inactiveOpacity } = useActivityTransition(isActive);
  // Only the current lesson needs its countdown pill; it stays mounted afterwards so it can fade out.
  const [countdownMounted, setCountdownMounted] = useState(isActive);
  if (isActive && !countdownMounted) setCountdownMounted(true);
  const low = compact && cardSize.height > 0 && cardSize.height < COMPACT_LOW_HEIGHT;
  const shortDay = !compact && dayHeight < DAY_CARD_HEIGHT;
  const longDay = !compact && dayHeight > DAY_CARD_HEIGHT;
  const timeRange = clock.range(lesson?.timeInfo?.start, lesson?.timeInfo?.end, compact ? '–' : undefined);
  // The countdown needs the header to itself on a short card with custom hours.
  const timeBelowTitle = compact && showTime && cardSize.height >= (isActive ? ACTIVE_TIME_ROW_HEIGHT : COMPACT_TIME_ROW_HEIGHT);
  const timeInHeader = compact && showTime && !timeBelowTitle && !isActive;
  const singleLine = low || (compact && showTime && isActive && !timeBelowTitle);
  // The top row of a narrow card holds one of the two: the time or the countdown, else the type and the tasks.
  const topRowTaken = narrow && (timeInHeader || isActive);
  const showsType = !!displayType && !topRowTaken;
  const taskLabel = taskCount > 0 && !topRowTaken ? t('tasks.count', lang, { count: taskCount }) : null;
  const hasHeader = !low && (showsType || !!taskLabel || countdownMounted || timeInHeader);
  // Give the title two lines whenever they fit, before using the remaining height for the teacher and place.
  const scale = compact ? contentScale : 1;
  const titleLineHeight = narrow ? NARROW_TITLE_LINE_HEIGHT : Math.round(COMPACT_TITLE_LINE_HEIGHT * scale);
  const compactGap = Math.round(COMPACT_GAP * scale);
  const compactPadding = low ? COMPACT_LOW_PADDING : Math.round(COMPACT_PADDING * scale);
  const footerHeight = Math.round(COMPACT_FOOTER_HEIGHT * scale);
  const chipSpace = Math.round(CHIP_HEIGHT * scale) + compactGap;
  const compactBody = cardSize.height - 2 * compactPadding - (hasHeader ? chipSpace : 0) - (timeBelowTitle ? chipSpace : 0);
  const footerSpace = (lines) => lines * (footerHeight + compactGap);
  const preferredTitleLines = compactBody >= 2 * titleLineHeight ? 2 : 1;
  const compactFooterLines = !compact || !footerItems ? 0
    : cardSize.height === 0 ? 1
      : compactBody >= 2 * titleLineHeight + footerSpace(footerItems) ? footerItems
        : compactBody >= preferredTitleLines * titleLineHeight + footerSpace(1) ? 1 : 0;
  const titleLines = compact
    ? Math.max(1, Math.floor((compactBody - footerSpace(compactFooterLines)) / titleLineHeight))
    : 1;
  // Week-card text and chips grow with a roomy card, so a big card on a wide screen is not a small label on a poster.
  const scaled = compact && scale > 1;
  const compactContentStyle = compact && (scaled || low || narrow) && {
    paddingVertical: compactPadding, paddingHorizontal: narrow ? NARROW_PADDING : Math.round(10 * scale), gap: compactGap,
  };
  const compactTitleStyle = compact && { fontSize: narrow ? NARROW_TITLE_SIZE : Math.round(14 * scale), lineHeight: titleLineHeight };
  const chipMinHeight = scaled && { minHeight: Math.round(CHIP_HEIGHT * scale) };
  const chipTextStyle = scaled && { fontSize: Math.round(11 * scale), lineHeight: Math.round(14 * scale) };
  const typeTextStyle = scaled && { fontSize: Math.round(9 * scale), lineHeight: Math.round(14 * scale) };
  const footerTextStyle = compact && { fontSize: Math.round(10 * scale), lineHeight: footerHeight - 2 };
  const iconSize = Math.round(11 * scale);

  const handlePressIn = (event) => {
    const { pageX, pageY, identifier } = event.nativeEvent;
    pressOrigin.current = { pageX, pageY, identifier };
  };

  const handlePress = (event) => {
    const origin = pressOrigin.current;
    const point = event?.nativeEvent;
    pressOrigin.current = null;
    // Android can deliver a responder press after a pan that activated late.
    if (Platform.OS === 'android' && origin && point && origin.identifier === point.identifier
      && (Math.abs(point.pageX - origin.pageX) > CARD_PRESS_SLOP
        || Math.abs(point.pageY - origin.pageY) > CARD_PRESS_SLOP)) return;
    triggerHaptic("open");
    onPress?.({ ...lesson, subject, teacher, displayType, displayRoom, displayBuilding }, event);
  };

  const handleLongPress = () => {
    triggerHaptic("longPress");
    onLongPress?.({ ...lesson, subject, teacher });
  };

  // A week card's pattern is centred in its frame and only grows, so a column narrowing beside a panel renders no card
  // again; its lines and footer follow its height. A day card's pattern is laid out for its exact width.
  const cardRef = useRef(null);
  const pendingLayout = useRef(null);
  const measured = useRef(null);
  const applyCardLayout = useCallback(({ width, height }) => {
    measured.current = { width, height };
    if (compact) {
      const next = Math.min(MAX_CONTENT_SCALE, Math.max(1, Math.min(width / SCALE_BASE_WIDTH, height / SCALE_BASE_HEIGHT)));
      setContentScale(Math.round(next * 10) / 10);
      setStartOnly(width < NARROW_RANGE_WIDTH);
    }
    setCardSize((previous) => {
      const next = compact && !picture
        ? { width: Math.max(previous.width, Math.ceil(width / PATTERN_WIDTH_STEP) * PATTERN_WIDTH_STEP), height: Math.floor(height) }
        : { width: Math.round(width), height: Math.round(height) };
      return previous.width === next.width && previous.height === next.height ? previous : next;
    });
  }, [compact, picture]);
  useLayoutEffect(() => {
    // Web onLayout fires after paint. Measure a week card before its first frame, so its text and footer do not jump.
    // The grid sizes its rows in that same commit, which also turns their decorations on.
    if (Platform.OS !== 'web' || !compact || resizeGate?.active) return;
    const { offsetWidth: width, offsetHeight: height } = cardRef.current ?? {};
    if (width > 0 && height > 0) applyCardLayout({ width, height });
  }, [compact, decorationsReady, resizeGate, applyCardLayout]);
  useEffect(() => {
    // Unlocking or selecting a picture can change the sizing rule without a new layout event.
    if (picture && measured.current) applyCardLayout(measured.current);
  }, [picture, applyCardLayout]);
  const handleCardLayout = useCallback((event) => {
    const { width, height } = event.nativeEvent.layout;
    if (width <= 0 || height <= 0) return;
    // A card that appears mid-resize takes its first size at once, so it is not left without its pattern.
    if (resizeGate?.active && measured.current) {
      pendingLayout.current = { width, height };
      return;
    }
    pendingLayout.current = null;
    applyCardLayout({ width, height });
  }, [applyCardLayout, resizeGate]);
  useEffect(() => {
    if (!resizeGate) return undefined;
    const release = () => {
      if (!pendingLayout.current) return;
      applyCardLayout(pendingLayout.current);
      pendingLayout.current = null;
    };
    resizeGate.listeners.add(release);
    return () => resizeGate.listeners.delete(release);
  }, [applyCardLayout, resizeGate]);

  // A class that has just ended keeps its countdown full while it fades out.
  const elapsed = isActive
    ? 1 - (fixedTimeLeft ?? minutesLeft) / getDurationMinutes(lesson?.timeInfo?.start, lesson?.timeInfo?.end)
    : 1;
  // Week cards are day cards made smaller: the same gradient, pattern, chips and readable text.
  const activePillBg = '#ffffff';
  const usesLightContent = isLightForeground(contentColor);
  const mutedContentColor = colorWithAlpha(contentColor, 0.86, contentColor);
  const chipBackground = picture && usesLightContent ? 'rgba(0,0,0,0.55)' : usesLightContent ? 'rgba(0,0,0,0.25)' : 'rgba(255,255,255,0.24)';
  const subtleChipBackground = picture && usesLightContent ? 'rgba(0,0,0,0.46)' : usesLightContent ? 'rgba(0,0,0,0.16)' : 'rgba(255,255,255,0.18)';
  const titleShadowStyle = usesLightContent
    ? null
    : Platform.select({ web: { textShadow: 'none' }, default: { textShadowColor: 'transparent' } });
  // An Android day card's pattern fills the card by itself, so mounting a day costs no measure-and-render-again pass.
  const measuresCard = compact || Platform.OS !== 'android';
  const patternOpacity = isSubdued ? PATTERN_ICON_OPACITY * PAST_PATTERN_OPACITY_SCALE : PATTERN_ICON_OPACITY;
  const radius = getLessonCardRadius(compact, cardStyle, cardRadius);
  const patterned = !picture && decorationsReady && cardStyle !== 'plain';
  const androidPattern = patterned && Platform.OS === 'android' && <SubjectPattern
    icon={subject.icon}
    color={contentColor}
    opacity={patternOpacity}
    width={compact ? cardSize.width : undefined}
    height={compact ? cardSize.height : undefined}
  />;

  const ownTime = <View testID="lesson-own-time" style={[styles.timeContainer, styles.ownTime, chipMinHeight, narrow && styles.narrowChip, { backgroundColor: chipBackground }]}>
    <Text style={[styles.timeText, chipTextStyle, narrow && styles.narrowTime, { color: contentColor }]} numberOfLines={1}>
      {narrow && startOnly ? clock.time(lesson?.timeInfo?.start) : timeRange}
    </Text>
  </View>;
  const place = !!(displayRoom || displayBuilding) && (
    <View style={[styles.footerItem, styles.placeItem, compact && styles.compactFooterItem, narrow && styles.narrowChip, { backgroundColor: subtleChipBackground }]}>
      {!narrow && <View style={styles.iconFixedContainer}>
          <CardIcon name="map-pin" size={iconSize} color={mutedContentColor} />
      </View>}
      <Text style={[styles.footerText, compact && styles.compactFooterText, footerTextStyle, { color: mutedContentColor }]} numberOfLines={1}>
          {formatLessonLocation(displayBuilding, displayRoom, lang)}
      </Text>
    </View>
  );

  return (
    <GradientBackground
      ref={cardRef}
      component={onPress ? TouchableOpacity : View}
      accessibilityRole={onPress ? "button" : undefined}
      gradient={activeGrad}
      fallbackColor={subjectColor}
      style={[styles.cardContainer, compact ? styles.compactCard : { minHeight: dayHeight },
        cardStyle === 'framed' && { borderWidth: 2, borderColor: contentColor },
        { borderRadius: radius }]}
      activeOpacity={0.85}
      onPress={onPress ? handlePress : undefined}
      onPressIn={onPress ? handlePressIn : undefined}
      onLongPress={onLongPress ? handleLongPress : undefined}
      onLayout={measuresCard ? handleCardLayout : undefined}
      delayLongPress={300}
    >
      <SnowEdge inset={radius} top={cardStyle === 'framed' ? -2 : 0} />
      {picture && (
        <View pointerEvents="none" accessible={false} onLayout={measuresCard ? undefined : handleCardLayout}
          style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}>
          <ClassPicture picture={picture} size={cardSize}
            hasTimeBadge={!compact || countdownMounted} subdued={isSubdued} />
        </View>
      )}
      {compact && androidPattern
        ? <View pointerEvents="none" style={[styles.patternLayer, styles.compactPatternFrame]}>{androidPattern}</View>
        : androidPattern}
      {patterned && Platform.OS !== 'android' && MainIcon && cardSize.width > 0 && cardSize.height > 0 && <BackgroundPattern
        MainIcon={MainIcon}
        color={contentColor}
        subdued={isSubdued}
        width={cardSize.width}
        height={cardSize.height}
        order={lesson?.index ?? 0}
        moving={moving}
        reveal={!compact}
        frameStyle={compact ? styles.compactPatternFrame : undefined}
      />}

      <ActiveHighlight opacity={activeOpacity} isDark={isDark} radius={radius} />

      <View style={[styles.cardContent, longDay && styles.longContent, compact && styles.compactContent, compactContentStyle]}>
        {(!compact || hasHeader) && <View style={[styles.headerRow, compact && styles.compactRow]}>
          {!compact && lesson?.slotNumber != null && lesson?.data?.timeMode !== 'custom' && <View testID="lesson-slot-number" style={[styles.timeContainer, styles.numberBadge, { backgroundColor: chipBackground }]}>
            <Text accessibilityLabel={t('schedule.lesson_editor.slot_number', lang, { number: lesson.slotNumber })} style={[styles.timeText, { color: contentColor }]}>
              {lesson.slotNumber}
            </Text>
          </View>}

          {timeInHeader && ownTime}
          {showsType && (
            <View testID="lesson-type" style={[styles.timeContainer, styles.typeBadge, chipMinHeight, { backgroundColor: chipBackground }]}>
              <Text style={[styles.typeText, typeTextStyle, { color: contentColor }]} numberOfLines={1}>{displayType}</Text>
            </View>
          )}
          {!!taskLabel && (
            <View style={[styles.timeContainer, !compact && styles.typeBadge, chipMinHeight, { backgroundColor: chipBackground }]}>
              <Text
                accessibilityLabel={taskLabel}
                numberOfLines={1}
                style={[styles.timeText, chipTextStyle, { color: contentColor }]}
              >
                {compact ? taskCount : taskLabel}
              </Text>
            </View>
          )}

          {(!compact || countdownMounted) && <View style={[styles.timeContainer, styles.timePill, chipMinHeight, { backgroundColor: chipBackground }, compact && styles.compactTimePill]}>
            {!compact && <Animated.View style={[styles.timeRow, { opacity: inactiveOpacity }]}
              accessibilityElementsHidden={isActive} importantForAccessibility={isActive ? 'no-hide-descendants' : 'auto'}>
              <CardIcon name="clock" size={iconSize} color={contentColor} />
              <Text style={[styles.timeText, chipTextStyle, { color: contentColor }]}>
                {timeRange ? `${timeRange}${longDay ? ` · ${formatDurationLabel(getDurationMinutes(lesson.timeInfo.start, lesson.timeInfo.end), lang)}` : ''}` : "—"}
              </Text>
            </Animated.View>}
            {countdownMounted && <Animated.View pointerEvents="none"
              accessibilityElementsHidden={!isActive} importantForAccessibility={isActive ? 'auto' : 'no-hide-descendants'}
              style={[styles.activeTimePill, compact && styles.compactActivePill, styles.timeRow, { opacity: activeOpacity, backgroundColor: activePillBg }]}>
              <View testID="lesson-elapsed" style={[styles.elapsed, { width: `${elapsed * 100}%` }]} />
              <CardIcon name="hourglass" size={iconSize} color={activePillText} />
              <LessonCountdown timeInfo={lesson?.timeInfo} targetDate={targetDate} enabled={isActive} lang={lang} color={activePillText} fixedTimeLeft={fixedTimeLeft} />
            </Animated.View>}
          </View>}
        </View>}

        <View style={compact ? singleLine && [styles.lowRow, styles.lowCompactRow, { height: titleLineHeight }] : [styles.mainInfo, shortDay && styles.lowRow]}>
          <Text
            style={[styles.subjectTitle, compact && styles.compactTitle, compactTitleStyle, (singleLine || shortDay) && styles.lowTitle, { color: contentColor }, titleShadowStyle]}
            numberOfLines={titleLines}
          >
            {subject?.name || t('schedule.lesson_editor.subject_not_selected', lang)}
          </Text>
          {singleLine && showTime && !narrow && <Text testID="lesson-own-time" style={[styles.timeText, { color: mutedContentColor }]} numberOfLines={1}>
            {clock.time(lesson?.timeInfo?.start)}
          </Text>}
          {shortDay && place}
        </View>
        {timeBelowTitle && ownTime}

        {(compact ? compactFooterLines > 0 : !shortDay) && <View style={[styles.footerRow, longDay && styles.longFooter, compact && styles.compactFooter, compactFooterLines > 1 && styles.compactFooterStack]}>
          {/* With one line for both, a narrow card keeps the place. */}
          {!!teacherName && !(narrow && compactFooterLines < footerItems) && (
            <View style={[styles.footerItem, compact && styles.compactFooterItem, narrow && styles.narrowChip, { backgroundColor: subtleChipBackground }]}>
              {!narrow && <View style={styles.iconFixedContainer}>
                  <CardIcon name="user" size={iconSize} color={mutedContentColor} />
              </View>}
              <Text style={[styles.footerText, compact && styles.compactFooterText, footerTextStyle, { color: mutedContentColor }]} numberOfLines={1}>{teacherName}</Text>
            </View>
          )}

          {place}
        </View>}
      </View>
    </GradientBackground>
  );
});

export default function LessonCard(props) {
  const { schedule, lang, global, premiumAppearance } = useScheduleData();
  const { currentDate } = useDaySchedule();
  const { colorScheme, colors } = useAppTheme();

  return <LessonCardPure {...props} premiumAppearance={premiumAppearance} cardStyle={global?.appearance?.lesson} cardRadius={colors?.radius}
    schedule={schedule} lang={lang} targetDate={currentDate} isDark={colorScheme === "dark"} />;
}

const styles = StyleSheet.create({
  activeOutline: {
    position: 'absolute',
    top: 1,
    right: 1,
    bottom: 1,
    left: 1,
    borderWidth: 2,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' } : null),
    zIndex: 10,
  },
  elapsed: { position: 'absolute', top: 0, bottom: 0, left: 0, backgroundColor: 'rgba(17,24,39,0.18)' },
  timePill: { marginLeft: 'auto', flexShrink: 0, justifyContent: 'center', overflow: 'hidden' },
  timeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3 },
  activeTimePill: { ...StyleSheet.absoluteFill, borderRadius: 6, paddingHorizontal: 6, overflow: 'hidden' },
  // The week row already shows the time, so a week card's pill is only as wide as its countdown.
  compactTimePill: { paddingHorizontal: 0, paddingVertical: 0, backgroundColor: 'transparent' },
  compactActivePill: { position: 'relative', alignSelf: 'stretch', paddingHorizontal: 5 },
  numberBadge: { minWidth: 24, flexShrink: 0, justifyContent: 'center' },
  cardContainer: {
    marginBottom: 8,
    position: 'relative',
    borderRadius: CARD_BORDER_RADIUS,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' } : null),
    ...Platform.select({
      web: { boxShadow: '0px 2px 4px rgba(0, 0, 0, 0.1)' },
      default: { shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.1, shadowRadius: 4, elevation: 3 }
    })
  },
  compactCard: {
    flex: 1,
    marginBottom: 0,
    minHeight: 0,
    borderRadius: COMPACT_BORDER_RADIUS,
  },
  compactContent: {
    paddingVertical: COMPACT_PADDING,
    paddingHorizontal: 10,
    justifyContent: 'flex-start',
    gap: COMPACT_GAP,
    overflow: 'hidden',
  },
  compactRow: { marginTop: 0, marginBottom: 0, gap: COMPACT_GAP },
  compactTitle: {
    fontSize: 14,
    lineHeight: COMPACT_TITLE_LINE_HEIGHT,
    // A long word in a narrow column breaks with a hyphen, in the page language, instead of anywhere.
    ...Platform.select({ web: { hyphens: 'auto' }, default: {} }),
  },
  ownTime: { alignSelf: 'flex-start', flexShrink: 0, maxWidth: '100%' },
  narrowChip: { paddingHorizontal: 4 },
  narrowTime: { fontSize: 10 },
  lowRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  // A start time that does not fit beside the title wraps out of sight, so neither of them is cut short for it.
  lowCompactRow: { flexWrap: 'wrap', overflow: 'hidden' },
  lowTitle: { flexShrink: 1, flexGrow: 1 },
  compactFooter: { marginTop: 'auto', gap: 3 },
  compactFooterStack: { flexDirection: 'column', alignItems: 'flex-start', gap: COMPACT_GAP },
  // Fills the card and centres a pattern laid out wider than it.
  compactPatternFrame: {
    right: 0,
    bottom: 0,
    borderRadius: COMPACT_BORDER_RADIUS,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compactFooterItem: {
    maxWidth: '100%',
    flexShrink: 1,
    paddingVertical: 1,
  },
  compactFooterText: { lineHeight: COMPACT_FOOTER_HEIGHT - 2 },
  patternLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    borderRadius: CARD_BORDER_RADIUS,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' } : null),
    overflow: 'hidden',
    zIndex: 1,
  },
  cardContent: { 
    paddingVertical: 10, 
    paddingHorizontal: 12,
    flex: 1, 
    justifyContent: 'space-between', 
    zIndex: 20 
  },
  headerRow: { 
    flexDirection: 'row', 
    gap: 6,
    justifyContent: 'space-between', 
    alignItems: 'center', 
    marginBottom: 2 
  },
  timeContainer: { 
    flexDirection: 'row', 
    alignItems: 'center', 
    minHeight: CHIP_HEIGHT,
    backgroundColor: 'rgba(0,0,0,0.35)', 
    paddingVertical: 2, 
    paddingHorizontal: 6, 
    borderRadius: 6 
  },
  iconFixedContainer: { 
    width: 12, 
    height: 12, 
    alignItems: 'center', 
    justifyContent: 'center', 
    marginRight: 3 
  },
  timeText: { 
    color: '#fff', 
    fontSize: 11, 
    lineHeight: 14,
    fontWeight: '700', 
    fontVariant: ['tabular-nums'] 
  },
  typeBadge: { 
    flexShrink: 1,
    minWidth: 0,
  },
  typeText: { 
    color: '#fff', 
    fontSize: 9,
    lineHeight: 14,
    fontWeight: '800', 
    textTransform: 'uppercase', 
    letterSpacing: 0.3 
  },
  mainInfo: { 
    marginVertical: 2,
  },
  subjectTitle: { 
    fontSize: 17, 
    fontWeight: '800', 
    color: '#fff', 
    ...Platform.select({ 
      web: { textShadow: '0px 1px 2px rgba(0,0,0,0.5)' }, 
      default: { textShadowColor: 'rgba(0,0,0,0.5)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 2 } 
    }) 
  },
  footerRow: { 
    flexDirection: 'row', 
    alignItems: 'center', 
    gap: 10,
    marginTop: 2 
  },
  footerItem: { 
    flexDirection: 'row', 
    alignItems: 'center', 
    backgroundColor: 'rgba(0,0,0,0.15)', 
    paddingHorizontal: 5, 
    paddingVertical: 2, 
    borderRadius: 5,
    maxWidth: '55%'
  },
  // A tall day card keeps its title by the time and its teacher and place at the bottom edge.
  longContent: { justifyContent: 'flex-start' },
  longFooter: { marginTop: 'auto' },
  // The place takes what the teacher leaves free.
  placeItem: { maxWidth: '100%', flexShrink: 1 },
  footerText: { 
    flexShrink: 1,
    color: 'rgba(255,255,255,0.9)', 
    fontSize: 10, 
    fontWeight: '600' 
  },
});
