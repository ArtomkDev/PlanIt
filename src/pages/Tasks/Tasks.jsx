import { orbitEnabled } from '../../config/storeEdition.cjs';
import React, { useCallback, useDeferredValue, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Easing,
  FlatList,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useIsFocused } from "@react-navigation/native";
import { SnowEdge } from "../../context/SnowEdgeContext";
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  CalendarDots,
  CaretDown,
  CheckSquare,
  Clock,
  ClipboardText,
  Faders,
  Link as LinkIcon,
  LockSimple,
  MagnifyingGlass,
  Paperclip,
  Plus,
  ShareNetwork,
  Square,
  X,
} from "phosphor-react-native";
import tinycolor from "tinycolor2";
import Svg, { Defs, G, Use } from "react-native-svg";
import Reanimated, {
  Easing as ReanimatedEasing, FadeIn, FadeOut, LinearTransition, useAnimatedStyle, useSharedValue, withTiming,
} from "react-native-reanimated";

import { ClassPictureBackground } from "../../components/ClassPicture";
import { getClassArtwork } from "../../config/classPictures";
import AppBlur from "../../components/ui/AppBlur";
import BlymPose from "../../components/ui/BlymPose";
import AppButton, { getInteractionStyle, WEB_TRANSITION } from "../../components/ui/AppButton";
import GlassHeaderLayout from "../../components/ui/GlassHeaderLayout";
import AppGlass, { AppGlassGroup } from "../../components/ui/AppGlass";
import TabSwitcher from "../../components/ui/TabSwitcher";
import AppTextInput from "../../components/ui/AppTextInput";
import AppToolbar from "../../components/ui/AppToolbar";
import EdgeGradientScrim, { HEADER_FADE_EXTENT } from "../../components/ui/EdgeGradientScrim";
import GradientBackground from "../../components/ui/GradientBackground";
import IconButton from "../../components/ui/IconButton";
import MorphingLoader from "../../components/ui/MorphingLoader";
import ProgressBar from "../../components/ui/ProgressBar";
import SelectionButton from "../../components/ui/SelectionButton";
import Popover from "../../components/ui/Popover";
import SidePanel, { getSidePanelWidth } from "../../components/ui/SidePanel";
import { usesFloatingBottomNavigation, usesNativeTabBar } from "../../navigation/navigationMetrics";
import SubjectPattern from "../../components/SubjectPattern";
import ScheduleIcon from "../../components/ScheduleIcon";
import LessonViewer from "../Schedule/components/LessonViewer";
import { useAttachmentImagePreview } from "../../context/AttachmentImagePreviewContext";
import { useAppDialog } from "../../context/AppDialogContext";
import { useBottomSheetPresentation } from "../../context/BottomSheetPresentationContext";
import { useShortcutHandlers } from "../../context/KeyBindingsContext";
import { hasSyncContentChanged } from "../../utils/scheduleSync";
import { useTimeFormat } from "../../context/TimeFormatContext";
import { useScheduleData, useScheduleLayout } from "../../context/ScheduleProvider";
import themes, { getReadableTextColor } from "../../config/themes";
import { getIconComponent } from "../../config/subjectIcons";
import { getLocale, t } from "../../utils/i18n";
import { formatDurationLabel, getScheduleDisplayName } from "../../utils/scheduleDisplay";
import { isLiveOwnerTask } from "../../utils/liveScheduleData";
import { keepStillOnResize } from "../../utils/layoutTransition";
import { usePlannerClock } from "../../utils/plannerClock";
import { resolveScheduleColor, scheduleColorWithAlpha } from "../../utils/scheduleColors";
import {
  getGradientColor,
  getGradientColors,
  getReadableForeground,
  isLightForeground,
} from "../../utils/gradientColors";
import { addScheduleRecordToMap } from "../../utils/scheduleRecordMerge";
import {
  createTaskDateRef,
  formatOccurrenceDayLabel,
  normalizeLessonRef,
  resolveOccurrenceFromLessonRef,
  createTaskLessonRefresher,
  uniqueIds,
} from "../../utils/taskLessonLinking";
import { getLinkOpenUrl } from "../../utils/contactData";
import {
  buildTaskViewRows,
  countActiveTaskViewOptions,
  DEFAULT_TASK_VIEW_PREFERENCES,
  filterTaskEntries,
  getTaskSubjectFilterKey,
  hasActiveTaskViewFilters,
  getTaskDeadline,
  NO_SUBJECT_FILTER_KEY,
  normalizeTaskViewPreferences,
  parseTaskDayDate,
  parseTaskTimestamp,
  searchTaskEntries,
} from "../../utils/taskViewFilter";
import {
  APP_HEADER_CONTENT_GAP,
  getAppHeaderTopInset,
  getTabBarHeight,
  isWindowAtLeast,
  RAIL_WIDTH,
  READING_MAX_WIDTH,
  SIDEBAR_WIDTH,
} from "../../config/layoutMetrics";
import { CURVES, DURATION, EXIT_DURATION } from "../../config/motion";
import { CONTROL_HEIGHT, RADIUS, SPACE, TYPE } from "../../config/uiTokens";
import PlanningButton from "./components/PlanningButton";
import SwipeToComplete from "./components/SwipeToComplete";
import TaskScheduleFilterSheet from "./components/TaskScheduleFilterSheet";
import { triggerHaptic } from "../../utils/haptics";
import useAttachmentOpening from "../../hooks/useAttachmentOpening";
import useCoarsePointer from "../../hooks/useCoarsePointer";
import useReducedMotionPreference from "../../hooks/useReducedMotionPreference";
import useScrollEdgeBlur from "../../hooks/useScrollEdgeBlur";
import useNavigationPlacement from "../../hooks/useNavigationPlacement";
import useWindowClass from "../../hooks/useWindowClass";
import { useAccountAccess } from "../Settings/AccountAccessContext";
import { templateDraft } from "../../utils/taskDetails";
import useTaskActions from "../../hooks/useTaskActions";
import { useTaskScheduleFilter } from "../../context/TaskScheduleFilterContext";
import { generateId } from "../../utils/idGenerator";
import { StudyBackgroundContext } from "../../context/StudyBackgroundContext";
import {
  formatFileSize,
  isImageAttachment,
  openAttachment,
  createAttachmentResolver,
} from "../../services/attachmentService";

// Beside a docked editor the list keeps at least this width; a narrower canvas gets a floating editor instead.
const MIN_DOCKED_LIST_WIDTH = 480;
const TASK_ICON_CELL_SIZE = 46;
const TASK_ICON_SIZE = 22;
const TASK_ICON_PATTERN_MIN_HEIGHT = 132;
const TASKS_TITLE_SIZE = 32;
const TASKS_TITLE_LINE_HEIGHT = 38;
const TASKS_HEADER_TOP_PADDING = 10;
const TASKS_HEADER_BOTTOM_PADDING = 12;
const TASKS_HEADER_GAP = 12;
const HEADER_ACTION_GAP = 8;
const TASKS_STATUS_FILTER_GAP = 12;
const TASKS_STATUS_FILTER_HEIGHT = CONTROL_HEIGHT?.md ?? 44;
const TASKS_CONTENT_PADDING = 16;
const TASKS_BOTTOM_GAP = 24;
const FILTER_BUTTON_MIN_EXPANDED_WIDTH = 112;
const FILTER_BUTTON_MAX_WIDTH = 240;
const FILTER_BUTTON_HEIGHT = 44;
// Icon, gap, a two-digit count and the side padding of the active view-options button.
const VIEW_OPTIONS_ACTIVE_WIDTH = 58;
const FILTER_BUTTON_PADDING_LEFT = 8;
const FILTER_BUTTON_PADDING_RIGHT = 10;
const FILTER_BUTTON_CONTENT_GAP = 7;
const FILTER_ICON_SIZE = 30;
const FILTER_CARET_SIZE = 15;
const focusTaskCard = (node) => {
  node.focus({ preventScroll: true });
  node.scrollIntoView({ block: "nearest" });
};
const TASK_CARD_GAP = 8;
// How long the list has to keep its size before it stops returning to the today marker.
const FOLLOW_TODAY_MS = 400;
const TASK_CARD_EXPANDED_MIN_HEIGHT = 104;
const TASK_CARD_COLLAPSED_MIN_HEIGHT = 56;
const TASK_CARD_EXPANDED_PADDING_VERTICAL = 12;
const TASK_CARD_COLLAPSED_PADDING_VERTICAL = 10;
const TASK_DETAILS_TOP_GAP = 8;
// White stays visible on every subject colour, like the countdown on the current class.
const OVERDUE_CHIP_COLOR = "#FFFFFF";
const COMPLETED_CARD_OVERLAY_OPACITY = 0.68;
const taskIconPatternCache = new Map();
const MAX_TASK_ICON_PATTERN_CACHE = 40;

const getTaskIconPatternPositions = (width, height) => {
  const key = `${width}_${height}`;
  if (taskIconPatternCache.has(key)) return taskIconPatternCache.get(key);

  const positions = [];
  const startX = (width % TASK_ICON_CELL_SIZE) / 2 - TASK_ICON_CELL_SIZE;
  const startY = (height % TASK_ICON_CELL_SIZE) / 2 - TASK_ICON_CELL_SIZE;

  let row = 0;
  for (let y = startY; y < height; y += TASK_ICON_CELL_SIZE) {
    let column = 0;
    for (let x = startX; x < width; x += TASK_ICON_CELL_SIZE) {
      if ((row + column) % 2 === 0) {
        const top = y + (TASK_ICON_CELL_SIZE - TASK_ICON_SIZE) / 2;
        const left = x + (TASK_ICON_CELL_SIZE - TASK_ICON_SIZE) / 2;

        if (
          left + TASK_ICON_SIZE > 0
          && left < width
          && top + TASK_ICON_SIZE > 0
          && top < height
        ) {
          positions.push({ top, left, key: `${row}-${column}` });
        }
      }
      column += 1;
    }
    row += 1;
  }

  if (taskIconPatternCache.size >= MAX_TASK_ICON_PATTERN_CACHE) {
    taskIconPatternCache.clear();
  }
  taskIconPatternCache.set(key, positions);
  return positions;
};

const sortTaskEntriesNewestFirst = (left, right) => (
  parseTaskTimestamp(right?.task?.createdAt) - parseTaskTimestamp(left?.task?.createdAt)
);

const getDimmedCardColor = (color, opacity = COMPLETED_CARD_OVERLAY_OPACITY) => {
  const parsed = tinycolor(color);
  if (!parsed.isValid()) return color;
  return tinycolor.mix(parsed, "#000", opacity * 100).toHexString();
};

const getDimmedGradientForText = (gradient, opacity = COMPLETED_CARD_OVERLAY_OPACITY) => {
  const colors = getGradientColors(gradient);
  return colors.length > 0
    ? { colors: colors.map((color) => getDimmedCardColor(color, opacity)) }
    : gradient;
};

const getTaskTextColor = (backgroundColor, gradient, fallback) => {
  const gradientColors = getGradientColors(gradient);
  return getReadableForeground(
    gradientColors.length > 0 ? gradient : backgroundColor,
    fallback,
  );
};

const withAlpha = (color, alpha) => tinycolor(color).setAlpha(alpha).toRgbString();

function EmptyState({ icon: Icon = ClipboardText, mood, title, description, themeColors, topInset, actionLabel, onAction }) {
  return (
    <View style={[styles.emptyContainer, { paddingTop: topInset }]}>
      {mood ? <BlymPose mood={mood} style={styles.emptyPose} /> : (
        <View style={[styles.emptyIcon, { backgroundColor: themeColors.accentColor + "18" }]}>
          <Icon size={34} color={themeColors.accentTextColor} weight="duotone" />
        </View>
      )}
      <Text style={[styles.emptyTitle, { color: themeColors.textColor }]}>{title}</Text>
      <Text style={[styles.emptyDescription, { color: themeColors.textColor2 }]}>{description}</Text>
      {!!actionLabel && !!onAction && (
        <AppButton
          variant="secondary"
          label={actionLabel}
          themeColors={themeColors}
          onPress={onAction}
          style={styles.emptyActionButton}
        />
      )}
    </View>
  );
}

const TaskSectionHeader = React.memo(function TaskSectionHeader({ title, subtitle, weekLabel, done, total, color, themeColors, lang }) {
  // The week pill sits on two tints of the header colour; its label must stay readable on them.
  const weekPillBackground = tinycolor.mix(tinycolor.mix(themeColors.backgroundColor, color, 10), color, 16).toHexString();
  const weekTextColor = getReadableTextColor(color, [weekPillBackground], themeColors.textColor);

  return (
    <View style={styles.sectionHeaderWrap}>
      <View
        style={[
          styles.sectionHeader,
          {
            backgroundColor: scheduleColorWithAlpha(color, 0.10),
            borderColor: scheduleColorWithAlpha(color, 0.18),
          },
        ]}
      >
        <View style={[styles.sectionAccent, { backgroundColor: color }]} />
        <View style={styles.sectionTextBlock}>
          <Text style={[styles.sectionTitle, { color: themeColors.textColor }]} numberOfLines={1}>
            {title}
          </Text>
          {!!subtitle && (
            <Text style={[styles.sectionSubtitle, { color: themeColors.textColor2 }]} numberOfLines={1}>
              {subtitle}
            </Text>
          )}
        </View>
        <View style={styles.sectionTrailing}>
          {!!weekLabel && (
            <View style={[styles.sectionWeekPill, { backgroundColor: scheduleColorWithAlpha(color, 0.16) }]}>
              <Text style={[styles.sectionWeekText, { color: weekTextColor }]} numberOfLines={1}>
                {weekLabel}
              </Text>
            </View>
          )}
          {total > 1 && (
            <View style={styles.sectionProgress}>
              <ProgressBar value={done / total} color={color} trackColor={scheduleColorWithAlpha(color, 0.24)} style={styles.sectionProgressBar} />
              <Text accessibilityLabel={t("tasks.progress_label", lang, { done, total })}
                style={[styles.sectionProgressText, { color: themeColors.textColor2 }]}>
                {t("tasks.progress", lang, { done, total })}
              </Text>
            </View>
          )}
        </View>
      </View>
    </View>
  );
});

const TaskTodayMarker = React.memo(function TaskTodayMarker({ label, themeColors }) {
  if (!label) return <View style={styles.todayMarkerAnchor} />;
  return (
    <View style={styles.todayMarkerWrap}>
      <View style={[styles.todayMarkerLine, { backgroundColor: themeColors.borderColor }]} />
      <View
        style={[
          styles.todayMarkerPill,
          {
            backgroundColor: scheduleColorWithAlpha(themeColors.accentColor, 0.18),
            borderColor: scheduleColorWithAlpha(themeColors.accentColor, 0.36),
          },
        ]}
      >
        <CalendarDots size={15} color={themeColors.accentTextColor} weight="bold" />
        <Text style={[styles.todayMarkerText, { color: themeColors.accentTextColor }]} numberOfLines={1}>
          {label}
        </Text>
      </View>
      <View style={[styles.todayMarkerLine, { backgroundColor: themeColors.borderColor }]} />
    </View>
  );
});

const QuickTaskBar = React.memo(function QuickTaskBar({
  quickLabel,
  lang,
  themeColors,
  showScheduleChip,
  scheduleIcon,
  scheduleName,
  scheduleColor,
  onSubmit,
}) {
  const [quickText, setQuickText] = useState("");
  const submit = async (openEditor = false) => {
    const trimmed = quickText.trim();
    if (!trimmed && !openEditor) return;
    if (await onSubmit(trimmed, openEditor)) {
      setQuickText("");
    }
  };

  return (
    <>
      <View dataSet={{ planitField: "true" }} style={[styles.quickAdd, {
        height: CONTROL_HEIGHT.md,
        borderRadius: RADIUS.control,
        borderColor: themeColors.borderColor,
        backgroundColor: themeColors.backgroundColor2,
      }]}>
        <AppTextInput
          value={quickText}
          onChangeText={setQuickText}
          placeholder={t("tasks.desktop.quick_add_placeholder", lang)}
          accessibilityLabel={quickLabel}
          accessibilityHint={t("tasks.desktop.quick_add_hint", lang)}
          style={styles.quickInput}
          onKeyPress={(event) => {
            const key = event.nativeEvent;
            if (key.key !== "Enter" || key.isComposing || event.isComposing || key.repeat) return;
            event.preventDefault();
            submit(event.shiftKey || key.shiftKey);
          }}
        />
        {/* Several selected schedules make the target less obvious, so the field names it. */}
        {showScheduleChip && (
          <View style={[styles.quickSchedule, { backgroundColor: scheduleColorWithAlpha(scheduleColor, 0.14) }]}>
            <ScheduleIcon icon={scheduleIcon} name={scheduleName} size={18} iconSize={11}
              backgroundColor="transparent" color={scheduleColor} />
            <Text numberOfLines={1} style={[styles.quickScheduleText, { color: themeColors.textColor2 }]}>
              {scheduleName}
            </Text>
          </View>
        )}
        <IconButton icon={Plus} iconWeight="bold" themeColors={themeColors} iconColor={themeColors.accentTextColor}
          size={CONTROL_HEIGHT.compact} style={{ marginRight: SPACE.xs, borderRadius: RADIUS.small }}
          disabled={!quickText.trim()} onPress={() => submit(false)} shortcut="Enter"
          accessibilityLabel={t("tasks.desktop.quick_add_action", lang)} />
      </View>
      <View style={styles.quickContext}>
        <Text style={{ color: themeColors.textColor2, fontSize: 13 }}>{t('tasks.desktop.quick_add_context', lang)}</Text>
        <AppButton variant="ghost" label={t('tasks.desktop.quick_add_details', lang)} themeColors={themeColors}
          shortcut="Shift+Enter" onPress={() => submit(true)} />
      </View>
    </>
  );
});

const TaskIconPattern = React.memo(({ Icon, icon, color }) => {
  const isAndroid = Platform.OS === "android";
  const [patternSize, setPatternSize] = useState({ width: 0, height: 0 });
  const measuredPatternSize = useRef(patternSize);
  const { width, height } = patternSize;
  const id = useId();
  const patternId = `task-pattern-${id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const positions = useMemo(() => {
    if (isAndroid || width <= 0) return [];
    return getTaskIconPatternPositions(width, height);
  }, [height, isAndroid, width]);

  const handlePatternLayout = useCallback(({ nativeEvent: { layout } }) => {
    if (isAndroid) return;
    const width = Math.round(layout.width);
    const measuredHeight = Math.round(layout.height);
    if (width <= 0 || measuredHeight <= 0) return;
    const height = Math.max(TASK_ICON_PATTERN_MIN_HEIGHT, measuredHeight);
    const previous = measuredPatternSize.current;
    if (previous.width === width && previous.height === height) return;

    const next = { width, height };
    measuredPatternSize.current = next;
    setPatternSize(next);
  }, [isAndroid]);

  return (
    <View
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      collapsable={false}
      onLayout={handlePatternLayout}
      style={styles.cardIconPattern}
    >
      {isAndroid ? (
        <SubjectPattern icon={icon} color={color} />
      ) : width > 0 && (
        <Svg width={width} height={height}>
          <Defs>
            <G id={patternId}>
              <Icon size={TASK_ICON_SIZE} color={color} weight="regular" />
            </G>
          </Defs>
          {positions.map((position) => (
            <Use key={position.key} href={`#${patternId}`}
              transform={`translate(${position.left} ${position.top}) rotate(-12 ${TASK_ICON_SIZE / 2} ${TASK_ICON_SIZE / 2})`} />
          ))}
        </Svg>
      )}
    </View>
  );
});

// The box stays in place and the check grows into it, driven by the same value that dims the card.
function TaskCheckboxIcon({ completed, progress, checkedColor, uncheckedColor, reduceMotion }) {
  return (
    <View pointerEvents="none" style={styles.checkboxIcon}>
      <Square size={30} color={uncheckedColor} />
      <Animated.View
        style={[
          styles.checkboxCheck,
          reduceMotion ? { opacity: completed ? 1 : 0 } : {
            opacity: progress.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }),
            transform: [{ scale: progress.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0.5, 1.14, 1] }) }],
          },
        ]}
      >
        <CheckSquare size={30} color={checkedColor} weight="fill" />
      </Animated.View>
    </View>
  );
}

const TaskCard = React.memo(function TaskCard({
  entry,
  themeColors,
  themeMode,
  lang,
  reduceMotion,
  onPress,
  onToggle,
  onLinkedLessonPress,
  registerCard,
  onCardKeyDown,
  rowKey,
  cardStyle,
  picture,
  contextLabel,
  deadlineWarning,
  overdue,
  selected,
  swipeable,
}) {
  const { task, subject, links, attachments, scheduleId, scheduleColor } = entry;
  const activeGradient = picture ? null : entry.activeGradient;
  const lessonAnchorRef = useRef(null);
  const cardRef = useRef(null);
  const swiping = useRef(false);
  const detailsRef = useRef(null);
  const setCardRef = useCallback(node => {
    cardRef.current = node;
    registerCard?.(rowKey, node);
  }, [registerCard, rowKey]);
  const completed = task?.completed === true;
  const previousCompleted = useRef(completed);
  const { openImagePreview } = useAttachmentImagePreview();
  const { openingIds, trackOpening } = useAttachmentOpening();
  const dialog = useAppDialog();
  const completionProgress = useRef(new Animated.Value(completed ? 1 : 0)).current;
  const normalizedLessonRef = normalizeLessonRef(task?.lessonRef, scheduleId);
  const clock = useTimeFormat();
  const lessonTimeLabel = clock.range(normalizedLessonRef?.start, normalizedLessonRef?.end);
  const canOpenLinkedLesson = Boolean(
    onLinkedLessonPress
    && normalizedLessonRef?.date
    && normalizedLessonRef.lessonIndex !== undefined
    && normalizedLessonRef.lessonIndex !== null
  );
  const isIos = Platform.OS === "ios";
  const subjectColor = picture?.colors[0] || themes.accentColors[subject?.color] || subject?.color;
  const cardColor = activeGradient
    ? getGradientColor(activeGradient) || subjectColor || scheduleColor || themeColors.accentColor
    : subjectColor || scheduleColor || themeColors.backgroundColor2;
  const isDarkTheme = themeMode === "dark" || themeMode === "oled";
  const textCardColor = completed ? getDimmedCardColor(cardColor) : cardColor;
  const textGradient = completed ? getDimmedGradientForText(activeGradient) : activeGradient;
  const textOnCard = picture ? picture.foreground || "#FFFFFF" : getTaskTextColor(textCardColor, textGradient, isDarkTheme ? "#fff" : "#111827");
  const deadlineColor = overdue ? themes.light.dangerColor : textOnCard;
  const usesLightText = isLightForeground(textOnCard);
  const mutedTextOnCard = withAlpha(textOnCard, 0.82);
  const chipBackground = picture && usesLightText ? "rgba(0,0,0,0.55)" : withAlpha(textOnCard, usesLightText ? 0.17 : 0.13);
  const borderColor = usesLightText
    ? (completed ? "rgba(255,255,255,0.32)" : "rgba(255,255,255,0.24)")
    : (completed ? "rgba(17,24,39,0.26)" : "rgba(17,24,39,0.18)");
  const subjectLabel = subject?.name || t("tasks.no_subject", lang);
  const taskText = task?.text?.trim() || t("tasks.empty_text", lang);
  const details = !completed && task && [
    task.priority === "high" && t("study.priority_high", lang),
    task.estimatedMinutes > 0 && formatDurationLabel(task.estimatedMinutes, lang),
    Array.isArray(task.subtasks) && task.subtasks.length && `${task.subtasks.filter(step => step?.completed).length}/${task.subtasks.length}`,
    task.category,
    ...(orbitEnabled && Array.isArray(task.tags) ? task.tags.map(tag => `#${tag}`) : []),
  ].filter(Boolean).join(" · ");
  const SubjectIcon = getIconComponent(subject?.icon);
  const CompletedSubjectIcon = SubjectIcon || ClipboardText;
  const showPattern = Boolean(!picture && SubjectIcon && !completed && cardStyle !== 'plain');
  // Without a subject the task text itself leads, instead of a bold "No subject".
  const titleLabel = completed ? taskText : subject ? subjectLabel : null;
  const hasMeta = !!(titleLabel || lessonTimeLabel);
  const iconPatternOpacity = usesLightText ? 0.18 : 0.07;
  const textShadowStyle = usesLightText
    ? null
    : Platform.select({ web: { textShadow: "none" }, default: { textShadowColor: "transparent" } });
  const overlayOpacity = reduceMotion
    ? (completed ? COMPLETED_CARD_OVERLAY_OPACITY : 0)
    : completionProgress.interpolate({
      inputRange: [0, 1],
      outputRange: [0, COMPLETED_CARD_OVERLAY_OPACITY],
    });

  useLayoutEffect(() => {
    if (Platform.OS !== "web" || !detailsRef.current) return;
    const details = detailsRef.current;
    // The browser can drop focus when a focused element's ancestor becomes inert.
    if (completed && details.contains(details.ownerDocument.activeElement)) {
      cardRef.current?.focus({ preventScroll: true });
    }
    details.inert = completed;
  }, [completed]);

  useEffect(() => {
    const completionChanged = previousCompleted.current !== completed;
    previousCompleted.current = completed;
    const target = completed ? 1 : 0;

    if (reduceMotion) {
      completionProgress.setValue(target);
      return;
    }
    if (!completionChanged) return;

    const animation = Animated.timing(completionProgress, {
      toValue: target,
      duration: DURATION.base,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    return () => animation.stop();
  }, [completed, completionProgress, reduceMotion]);

  const handleLinkPress = async (link) => {
    if (!link?.url) return;
    try {
      const supported = await Linking.canOpenURL(link.url);
      if (supported) {
        triggerHaptic("open");
        await Linking.openURL(link.url);
      } else {
        triggerHaptic("error");
        dialog.alert({ title: t("common.error", lang), message: t("tasks.errors.link_open_failed", lang) });
      }
    } catch (error) {
      triggerHaptic("error");
      console.warn("Could not open task link", error);
      dialog.alert({ title: t("common.error", lang), message: t("tasks.errors.link_open_failed", lang) });
    }
  };

  const handleAttachmentPress = async (attachment) => {
    try {
      triggerHaptic("open");
      if (isImageAttachment(attachment)) {
        openImagePreview({
          attachment,
          attachments,
          themeColors,
          lang,
        });
        return;
      }
      await trackOpening(attachment.id, () => openAttachment(attachment, { lang }));
    } catch (error) {
      triggerHaptic("error");
      dialog.alert({ title: t("common.error", lang), message: t("attachments.errors.open_failed", lang) });
    }
  };

  const handleCardPress = () => {
    if (swiping.current) return;
    triggerHaptic("open");
    onPress?.(entry);
  };

  const handleToggle = (event) => {
    event?.stopPropagation?.();
    triggerHaptic(completed ? "selection" : "success");
    onToggle?.(entry);
  };

  const handleLinkedLessonPress = (event) => {
    event?.stopPropagation?.();
    triggerHaptic("open");
    onLinkedLessonPress?.(entry, lessonAnchorRef);
  };

  // On a followed schedule the owner's tasks can only be checked off, privately; the follower's own are private too.
  const ownerTask = isLiveOwnerTask(entry.sourceSchedule, task);
  const SharedScheduleFiles = entry.sourceSchedule?.sharedFileCode && task.sharedFileKeys?.length && !entry.removed
    ? require("../../components/attachments/SharedScheduleFiles").default : null;
  const OwnershipIcon = ownerTask ? ShareNetwork : LockSimple;
  const iosEditProps = isIos && !ownerTask ? {
    accessible: true,
    accessibilityRole: "button",
    accessibilityLabel: t("tasks.edit_named_task", lang, { task: taskText }),
    onPress: (event) => {
      event?.stopPropagation?.();
      handleCardPress();
    },
  } : null;

  const surface = (
    <GradientBackground
      component={TouchableOpacity}
      gradient={activeGradient}
      fallbackColor={cardColor}
      activeOpacity={0.86}
      onPress={handleCardPress}
      accessible={isIos ? false : undefined}
      tabIndex={Platform.OS === "web" ? -1 : undefined}
      style={[
        styles.card,
        themeColors.radius != null ? { borderRadius: themeColors.radius } : cardStyle === 'plain' && { borderRadius: 6 },
        cardStyle === 'framed' && { borderWidth: 2, borderColor: textOnCard },
        completed && styles.completedCard,
        selected && { outlineColor: themeColors.accentColor, outlineWidth: 2, outlineStyle: "solid", outlineOffset: 2 },
      ]}
    >
      <SnowEdge inset={themeColors.radius ?? (cardStyle === 'plain' ? 6 : 18)} inside />
      {picture && <ClassPictureBackground picture={picture} fullWidthText />}
      {showPattern && (
        <TaskIconPattern
          Icon={SubjectIcon}
          icon={subject?.icon}
          color={withAlpha(textOnCard, iconPatternOpacity)}
        />
      )}
      <Animated.View
        pointerEvents="none"
        style={[styles.completedCardOverlay, { opacity: overlayOpacity }]}
      />
      <View
        pointerEvents="none"
        style={[styles.cardHighlight, { borderColor }]}
      />

      <SelectionButton
        onPress={handleToggle}
        hitSlop={10}
        style={[styles.checkboxButton, !hasMeta && styles.centeredCheckbox]}
        accessibilityLabel={`${subjectLabel}: ${taskText}`}
        accessibilityState={{ checked: completed }} aria-checked={completed}
      >
        <TaskCheckboxIcon
          completed={completed}
          progress={completionProgress}
          checkedColor={textOnCard}
          uncheckedColor={mutedTextOnCard}
          reduceMotion={reduceMotion}
        />
      </SelectionButton>

      <View style={styles.cardBody}>
        {hasMeta && <View style={[styles.metaRow, completed && styles.completedMetaRow]}>
          <View style={styles.subjectTitleRow}>
            {completed && (
              <View
                pointerEvents="none"
                style={styles.completedSubjectIcon}
              >
                <CompletedSubjectIcon size={22} color={textOnCard} weight="bold" />
              </View>
            )}
            {!!titleLabel && (
              <Text
                {...(completed ? iosEditProps : null)}
                style={[
                  styles.subjectName,
                  { color: textOnCard },
                  styles.subjectNameSingle,
                  completed && styles.completedTitle,
                  textShadowStyle,
                ]}
                numberOfLines={completed ? 2 : 1}
              >
                {titleLabel}
              </Text>
            )}
          </View>

          {!!lessonTimeLabel && (
            <TouchableOpacity
              ref={lessonAnchorRef}
              activeOpacity={0.72}
              accessibilityRole="button"
              accessibilityLabel={isIos && canOpenLinkedLesson
                ? t("tasks.open_linked_class", lang, { time: lessonTimeLabel })
                : lessonTimeLabel}
              accessibilityState={{ disabled: !canOpenLinkedLesson }} aria-disabled={!canOpenLinkedLesson}
              disabled={!canOpenLinkedLesson}
              onPress={(event) => {
                handleLinkedLessonPress(event);
              }}
              hitSlop={8}
              style={[
                styles.lessonTimeButton,
                completed && styles.completedTimeButton,
                { opacity: canOpenLinkedLesson ? 1 : 0.78 },
              ]}
            >
              <View style={[styles.lessonTimeChip, !completed && { backgroundColor: chipBackground, paddingHorizontal: 8 }]}>
                <Clock size={13} color={textOnCard} weight="bold" style={styles.lessonTimeIcon} />
                <Text style={[styles.lessonTimeText, { color: textOnCard }]} numberOfLines={2}>
                  {/* A narrow card breaks the range at its dash, not before AM or PM. */}
                  {lessonTimeLabel.replace(/ (?=[AP]M)/g, "\u00a0")}
                </Text>
              </View>
            </TouchableOpacity>
          )}
        </View>}

        {!!contextLabel && (
          <Text style={[styles.taskContext, { color: mutedTextOnCard }, completed && styles.completedContext]}
            numberOfLines={2}>{contextLabel}</Text>
        )}
        <View
          ref={Platform.OS === "web" ? detailsRef : undefined}
          style={[styles.cardDetails, (hasMeta || !!contextLabel) && !completed && styles.cardDetailsSpacing, completed && styles.completedCardDetails]}
          pointerEvents={completed ? "none" : "auto"}
          accessibilityElementsHidden={completed}
          importantForAccessibility={completed ? "no-hide-descendants" : "auto"}
        >
          <Text
            {...(!completed ? iosEditProps : null)}
            style={[
              styles.taskText,
              { color: textOnCard },
              textShadowStyle,
            ]}
          >
            {task?.text || t("tasks.empty_text", lang)}
          </Text>

          {(!!deadlineWarning || !!details) && (
            <View style={styles.detailsRow}>
              {!!deadlineWarning && (
                <View style={[styles.deadlineChip, { backgroundColor: overdue ? OVERDUE_CHIP_COLOR : chipBackground }]}>
                  <Clock size={12} color={deadlineColor} weight="bold" />
                  <Text style={[styles.lessonTimeText, { color: deadlineColor }]}>{deadlineWarning}</Text>
                </View>
              )}
              {!!details && <Text style={[styles.lessonTimeText, { color: mutedTextOnCard }]}>{details}</Text>}
            </View>
          )}
          {!!entry.sourceSchedule?.liveCode && (
            <View style={styles.linksWrap}>
              <View style={styles.linkTarget}>
                <View style={[styles.linkChip, { backgroundColor: chipBackground }]}>
                  <OwnershipIcon size={14} color={textOnCard} weight="bold" />
                  <Text style={[styles.linkText, { color: textOnCard }]} numberOfLines={1}>
                    {t(ownerTask ? "tasks.live_owner_task" : "tasks.live_own_task", lang)}
                  </Text>
                </View>
              </View>
            </View>
          )}
          {links.length > 0 && (
            <View style={styles.linksWrap}>
              {links.map((link) => {
                const href = Platform.OS === "web" ? getLinkOpenUrl(link) || undefined : undefined;
                return (
                  <TouchableOpacity
                    key={link.id}
                    accessibilityRole={Platform.OS === "web" && !href ? "button" : "link"}
                    accessibilityLabel={link.name || t('common.link', lang)}
                    activeOpacity={0.75}
                    href={href}
                    hrefAttrs={href ? { target: "_blank", rel: "noopener noreferrer" } : undefined}
                    onPress={href ? undefined : (event) => {
                      event?.stopPropagation?.();
                      handleLinkPress(link);
                    }}
                    style={styles.linkTarget}
                  >
                    <View style={[styles.linkChip, { backgroundColor: chipBackground }]}>
                      <LinkIcon size={14} color={textOnCard} weight="bold" />
                      <Text style={[styles.linkText, { color: textOnCard }]} numberOfLines={1}>
                        {link.name || t("common.link", lang)}
                      </Text>
                      <ArrowUpRight size={13} color={mutedTextOnCard} weight="bold" />
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          {SharedScheduleFiles && <SharedScheduleFiles code={entry.sourceSchedule.sharedFileCode} fileKeys={task.sharedFileKeys}
            themeColors={themeColors} lang={lang} />}
          {attachments.length > 0 && (
            <View style={styles.linksWrap}>
              {attachments.map((attachment) => {
                const opening = openingIds.includes(attachment.id);
                return <TouchableOpacity
                  key={attachment.id}
                  accessibilityRole="button"
                  accessibilityState={{ busy: opening }} aria-busy={opening}
                  accessibilityLabel={`${t('attachments.open', lang)}: ${attachment.name || t('attachments.file', lang)}`}
                  activeOpacity={0.75}
                  onPress={(event) => {
                    event?.stopPropagation?.();
                    handleAttachmentPress(attachment);
                  }}
                  style={styles.linkTarget}
                >
                  <View style={[styles.linkChip, { backgroundColor: chipBackground }]}>
                    {opening ? <MorphingLoader size={14} color={textOnCard} style={styles.chipLoader} />
                      : <Paperclip size={14} color={textOnCard} weight="bold" />}
                    <Text style={[styles.linkText, { color: textOnCard }]} numberOfLines={1}>
                      {[attachment.name, formatFileSize(attachment.size, lang)].filter(Boolean).join(" - ")}
                    </Text>
                    <ArrowUpRight size={13} color={mutedTextOnCard} weight="bold" />
                  </View>
                </TouchableOpacity>;
              })}
            </View>
          )}
        </View>
      </View>
    </GradientBackground>
  );

  const card = swipeable ? (
    <SwipeToComplete completed={completed} swiping={swiping} onToggle={handleToggle} themeColors={themeColors}
      gap={Platform.OS === "web" ? 0 : TASK_CARD_GAP}>
      {surface}
    </SwipeToComplete>
  ) : surface;

  if (Platform.OS !== "web") return card;

  return (
    <View
      ref={setCardRef}
      style={styles.cardFrame}
      accessibilityRole="group"
      accessibilityLabel={taskText}
      tabIndex={onCardKeyDown ? 0 : -1}
      dataSet={{ planitTaskCard: "true" }}
      aria-keyshortcuts={onCardKeyDown ? "Enter Space Delete ArrowUp ArrowDown" : undefined}
      onKeyDown={onCardKeyDown ? (event) => {
        if (event.currentTarget === event.target) onCardKeyDown(event, entry, rowKey);
      } : undefined}
    >
      {card}
    </View>
  );
});

const taskRowKey = (row) => row.key;

function RemovedTaskCard({ entry, themeColors, lang }) {
  const { task, scheduleName } = entry;
  const StatusIcon = task.completed ? CheckSquare : Square;
  const statusColor = task.completed ? themeColors.accentTextColor : themeColors.textColor2;
  const date = parseTaskDayDate(task.date)?.toLocaleDateString(getLocale(lang), {
    day: "numeric", month: "short", year: "numeric",
  });
  const status = t(task.completed ? "study.done" : "tasks.not_completed", lang);
  const removedLabel = t("tasks.removed_by_owner", lang);
  const title = task.text || t("tasks.empty_text", lang);
  const context = [scheduleName, task.subjectName, date].filter(Boolean).join(" · ");
  return (
    <View accessible accessibilityLabel={[title, status, removedLabel, context].join(", ")}
      style={[styles.cardFrame, styles.removedCard, {
        backgroundColor: themeColors.backgroundColor2, borderColor: themeColors.borderColor,
      }]}>
      <View style={styles.removedMeta}>
        <View style={styles.removedStatus}>
          <StatusIcon size={18} color={statusColor} weight="bold" />
          <Text style={[styles.statusLabel, { color: statusColor }]}>{status}</Text>
        </View>
        <Text style={[styles.taskContext, { color: themeColors.textColor2 }]}>{removedLabel}</Text>
      </View>
      <Text style={[TYPE.subtitle, { color: themeColors.textColor }]}>{title}</Text>
      <Text style={[styles.taskContext, { color: themeColors.textColor2 }]}>{context}</Text>
    </View>
  );
}

function buildScheduleTaskEntries(schedule, view, previous) {
  // A sibling edit replaces the task array. Keep the other rows independent
  // of it and look up the full current schedule when opening a task or class.
  const { tasks, removedOwnerTasks, ...details } = schedule;
  const reuse = previous && !hasSyncContentChanged(previous.sourceSchedule, details);
  if (reuse && previous.tasks === tasks && previous.removedOwnerTasks === removedOwnerTasks) return previous;
  const sourceSchedule = reuse ? previous.sourceSchedule : details;

  const { lang, accentColor, resolveAttachments } = view;
  const scheduleName = getScheduleDisplayName(schedule, lang);
  const scheduleColor = resolveScheduleColor(schedule, accentColor);
  const indexById = items => new Map((Array.isArray(items) ? items : [])
    .filter(item => item?.id).map(item => [item.id, item]));
  const subjects = indexById(schedule.subjects);
  const links = indexById(schedule.links);
  const gradients = indexById(schedule.gradients);
  const byTask = new Map();
  const refresh = createTaskLessonRefresher(schedule);
  const entries = (Array.isArray(tasks) ? tasks : []).map(original => {
    let entry = reuse && previous.byTask.get(original);
    if (!entry) {
      const task = refresh(original);
      const subjectId = task?.subjectId || task?.lessonRef?.subjectId;
      const subject = subjectId ? subjects.get(subjectId) : null;
      entry = {
        task,
        scheduleId: schedule.id,
        scheduleName,
        scheduleColor,
        subject,
        links: uniqueIds(task?.links).map(id => links.get(id)).filter(Boolean),
        attachments: resolveAttachments(task?.attachments),
        sourceSchedule,
        activeGradient: subject?.typeColor === "gradient" && subject.colorGradient
          ? gradients.get(subject.colorGradient) || null : null,
      };
    }
    byTask.set(original, entry);
    return entry;
  });
  const removed = schedule.liveCode && Array.isArray(removedOwnerTasks) ? removedOwnerTasks.map(task => ({
    task, scheduleName, scheduleId: schedule.id, subject: { name: task.subjectName },
  })) : [];
  return { sourceSchedule, tasks, entries, byTask, removedOwnerTasks, removed };
}

function useStatusListFade(status, enabled) {
  const opacity = useSharedValue(1);
  const shownStatus = useRef(status);
  useLayoutEffect(() => {
    if (shownStatus.current === status) return;
    shownStatus.current = status;
    if (!enabled) return;
    opacity.value = 0;
    opacity.value = withTiming(1, { duration: DURATION.base, easing: ReanimatedEasing.bezier(...CURVES.enter) });
  }, [enabled, opacity, status]);
  return useAnimatedStyle(() => ({ opacity: opacity.value }));
}

// FlatList also unmounts rows that are far off screen, and on web fading those moves the scroll position.
// Rows that leave the list stay in it for one more render, the only one where `leaving` lets them fade.
function useLeavingRows(rows, enabled) {
  const [listed, setListed] = useState(rows);
  useLayoutEffect(() => {
    if (enabled) setListed(rows);
  }, [enabled, rows]);
  return enabled ? { rows: listed, leaving: listed !== rows } : { rows, leaving: true };
}

function TaskEditor({ visible, ...props }) {
  const isFocused = useIsFocused();
  const Editor = require("./components/TaskEditor").default;
  return <Editor {...props} visible={visible && (props.presentation === "panel" || isFocused)} />;
}

export default function Tasks({ route, navigation }) {
  const { global, schedule, schedules, lang, premiumAppearance } = useScheduleData();
  const { isPremium, loading: accessLoading } = useAccountAccess();
  const { saveTask, toggleCompleted, deleteTask, editTasks } = useTaskActions({ isPremium });
  const [studyPage, setStudyPage] = useState(null);
  const dialog = useAppDialog();
  const { tabBarHeight } = useScheduleLayout();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotionPreference();
  const swipeable = useCoarsePointer();

  const [mode, accent] = global?.theme || ["light", "blue"];
  const themeColors = useMemo(() => themes.getColors(mode, accent), [mode, accent]);
  const safeTabBarHeight = getTabBarHeight(tabBarHeight, insets.bottom);
  const navigationPlacement = useNavigationPlacement();
  const sideNavigation = navigationPlacement !== 'bottom';
  const { width, windowClass, isShort } = useWindowClass();
  const { hasPresentedSheets } = useBottomSheetPresentation();
  const panelEditor = sideNavigation && windowClass !== "medium" && !isShort;
  const canvasWidth = width - (insets.left || 0) - (insets.right || 0)
    - (navigationPlacement === "sidebar" ? SIDEBAR_WIDTH : RAIL_WIDTH);
  const dockedEditor = panelEditor && isWindowAtLeast(windowClass, "large")
    && canvasWidth - getSidePanelWidth("editor", windowClass) >= MIN_DOCKED_LIST_WIDTH;
  const activeScheduleId = global?.currentScheduleId || schedule?.id || null;
  const fallbackScheduleId = activeScheduleId || schedules?.[0]?.id || null;

  const [editorVisible, setEditorVisible] = useState(false);
  const [editingEntry, setEditingEntry] = useState(null);
  const [draftTask, setDraftTask] = useState(null);
  const [draftSession, setDraftSession] = useState(0);
  const [draftScheduleId, setDraftScheduleId] = useState(null);
  const [linkedLessonPreview, setLinkedLessonPreview] = useState(null);
  const [filterVisible, setFilterVisible] = useState(false);
  const [viewOptionsVisible, setViewOptionsVisible] = useState(false);
  const [removedSelected, setRemovedSelected] = useState(false);
  const [searchText, setSearchText] = useState(null);
  const searchInput = useRef(null);
  const searchButton = useRef(null);
  const restoreSearchFocus = useRef(false);
  const searching = searchText !== null;
  const searchQuery = useDeferredValue(searchText?.trim() || "");
  useLayoutEffect(() => {
    if (!searching && restoreSearchFocus.current) {
      searchButton.current?.focus({ preventScroll: true });
      restoreSearchFocus.current = false;
    }
  }, [searching]);
  const filterButtonRef = useRef(null);
  const [headerRowWidth, setHeaderRowWidth] = useState(0);
  const [titleWidth, setTitleWidth] = useState(0);
  const headerTopInset = getAppHeaderTopInset(insets.top);
  const taskFilterContext = useTaskScheduleFilter();
  const normalizedSelectedScheduleIds = taskFilterContext?.selectedIds || [];
  const setSelectedSchedules = taskFilterContext?.setSelectedIds;
  const [localViewPreferences, setLocalViewPreferences] = useState(() => ({ ...DEFAULT_TASK_VIEW_PREFERENCES }));
  const rawViewPreferences = taskFilterContext?.viewPreferences || localViewPreferences;
  const updateViewPreferences = useCallback((patch) => {
    if (taskFilterContext?.updateViewPreferences) {
      taskFilterContext.updateViewPreferences(patch);
      return;
    }
    setLocalViewPreferences((current) => normalizeTaskViewPreferences(
      typeof patch === "function" ? patch(current) : { ...current, ...patch },
    ));
  }, [taskFilterContext]);
  const resetViewPreferences = useCallback(() => {
    if (taskFilterContext?.resetViewPreferences) {
      taskFilterContext.resetViewPreferences();
      return;
    }
    setLocalViewPreferences({ ...DEFAULT_TASK_VIEW_PREFERENCES });
  }, [taskFilterContext]);
  const editorOpener = useRef(null);
  const shownLessonPreviewRef = useRef(null);
  const cardNodes = useRef(new Map());
  const pendingCardFocus = useRef(null);
  const handledCreateIntentRef = useRef(null);
  const pendingCreateIntentRef = useRef(null);
  const listRef = useRef(null);
  const scrollRetryTimerRef = useRef(null);
  const scrolledClockRef = useRef();
  const followTodayTimerRef = useRef(null);
  const createTaskIntent = route?.params?.createTaskIntent;
  const createTaskRequestId = createTaskIntent?.requestId;

  const startingWeek = global?.starting_week;
  const scheduleById = useMemo(() => {
    const map = new Map();
    const fallback = { starting_week: startingWeek };
    for (const item of schedules) addScheduleRecordToMap(map, item, fallback);
    if (schedule && map.get(schedule.id) !== schedule) addScheduleRecordToMap(map, schedule, fallback);
    return map;
  }, [startingWeek, schedule, schedules]);

  const scheduleByIdRef = useRef(scheduleById);
  useLayoutEffect(() => { scheduleByIdRef.current = scheduleById; }, [scheduleById]);

  const selectedSchedules = useMemo(() => (
    normalizedSelectedScheduleIds.map(id => scheduleById.get(id)).filter(Boolean)
  ), [normalizedSelectedScheduleIds, scheduleById]);

  const singleSelectedSchedule = selectedSchedules.length === 1 ? selectedSchedules[0] : null;
  const newTaskSchedule = selectedSchedules.find(item => item.id === activeScheduleId)
    || selectedSchedules[0] || scheduleById.get(activeScheduleId);
  const draftSourceSchedule = draftScheduleId ? scheduleById.get(draftScheduleId) : null;
  const editorSourceSchedule = editingEntry
    ? scheduleById.get(editingEntry.scheduleId) || editingEntry.sourceSchedule
    : (draftSourceSchedule || newTaskSchedule);

  const taskView = useMemo(() => ({
    lang,
    accentColor: themeColors.accentColor,
    resolveAttachments: createAttachmentResolver(global?.fileLibrary),
  }), [global?.fileLibrary, lang, themeColors.accentColor]);
  const previousTasks = useRef(null);
  const taskData = useMemo(() => {
    const previous = previousTasks.current;
    const cached = previous?.view === taskView ? previous.bySchedule : null;
    const bySchedule = new Map();
    for (const item of selectedSchedules) {
      bySchedule.set(item.id, buildScheduleTaskEntries(item, taskView, cached?.get(item.id)));
    }
    const groups = Array.from(bySchedule.values());
    if (cached && groups.length === previous.groups.length && groups.every((group, i) => group === previous.groups[i])) {
      return previous;
    }
    const flatTasks = groups.flatMap(group => group.entries).sort(sortTaskEntriesNewestFirst);
    return { view: taskView, bySchedule, groups, flatTasks, removed: groups.flatMap(group => group.removed) };
  }, [selectedSchedules, taskView]);
  useLayoutEffect(() => { previousTasks.current = taskData; }, [taskData]);
  const { flatTasks, removed } = taskData;
  const hasRemoved = removed.length > 0;
  const showingRemoved = hasRemoved && removedSelected;
  useEffect(() => {
    if (!hasRemoved) setRemovedSelected(false);
  }, [hasRemoved]);
  const frozenTime = usePlannerClock();
  const [deadlineClock, refreshDeadlines] = useState(Date.now);
  const warnings = useMemo(() => {
    const labels = new Map();
    const now = frozenTime ?? Date.now();
    let next = flatTasks.length || studyPage === "report" ? new Date(now).setHours(24, 0, 0, 0) : Infinity;
    for (const { task } of flatTasks) {
      if (!task || task.completed) continue;
      const deadline = getTaskDeadline(task);
      if (deadline <= now) labels.set(task, { label: t("study.overdue", lang), overdue: true });
      else if (deadline - now <= 86400000) {
        labels.set(task, { label: t("study.soon", lang), overdue: false });
        next = Math.min(next, deadline);
      } else next = Math.min(next, deadline - 86400000);
    }
    return { labels, next, now, today: new Date(now).setHours(0, 0, 0, 0) };
  }, [deadlineClock, flatTasks, frozenTime, lang, studyPage]);
  useEffect(() => {
    if (frozenTime != null || !Number.isFinite(warnings?.next)) return;
    const timer = setTimeout(() => refreshDeadlines(Date.now()), Math.min(2 ** 31 - 1, warnings.next - Date.now() + 10));
    return () => clearTimeout(timer);
  }, [frozenTime, warnings]);

  const subjectOptions = useMemo(() => {
    const byKey = new Map();
    let hasUnassigned = false;
    const multipleSchedules = selectedSchedules.length > 1;

    flatTasks.forEach((entry) => {
      if (!entry?.subject?.id) {
        hasUnassigned = true;
        return;
      }
      const key = getTaskSubjectFilterKey(entry.scheduleId, entry.subject.id);
      if (byKey.has(key)) return;
      const baseName = entry.subject.name || t("tasks.editor.no_subject", lang);
      byKey.set(key, {
        key,
        name: baseName,
        label: multipleSchedules ? `${baseName} · ${entry.scheduleName}` : baseName,
        icon: entry.subject.icon || null,
        color: entry.subject.color || entry.scheduleColor || null,
      });
    });

    const sorted = Array.from(byKey.values()).sort((left, right) => left.label.localeCompare(right.label));
    if (hasUnassigned) {
      sorted.push({
        key: NO_SUBJECT_FILTER_KEY,
        name: t("tasks.editor.no_subject", lang),
        label: t("tasks.editor.no_subject", lang),
        icon: null,
        color: null,
      });
    }
    return sorted;
  }, [flatTasks, lang, selectedSchedules.length]);

  const subjectOptionByKey = useMemo(
    () => new Map(subjectOptions.map((option) => [option.key, option])),
    [subjectOptions],
  );

  // With one schedule there is nothing to choose between, so the header neither offers it nor mentions it.
  const showScheduleFilter = schedules.length > 1;
  const effectiveViewPreferences = useMemo(() => {
    const normalized = normalizeTaskViewPreferences(rawViewPreferences);
    const validSubjectKeys = normalized.subjectKeys.filter((key) => subjectOptionByKey.has(key));
    return {
      ...normalized,
      groupBy: !showScheduleFilter && normalized.groupBy === "schedule" ? "date" : normalized.groupBy,
      subjectKeys: validSubjectKeys,
    };
  }, [rawViewPreferences, showScheduleFilter, subjectOptionByKey]);

  // The list follows a status switch a render later, so the switcher answers the press at once.
  const selectedStatus = showingRemoved ? "removed" : effectiveViewPreferences.status;
  const listStatus = useDeferredValue(selectedStatus);
  const filteredRemoved = useMemo(() => searchTaskEntries(removed, searchQuery), [removed, searchQuery]);
  const filteredTasks = useMemo(
    () => filterTaskEntries(flatTasks, effectiveViewPreferences, { today: warnings.today, includeStatus: false }),
    [effectiveViewPreferences, flatTasks, warnings.today],
  );
  const baseFilteredTasks = useMemo(() => searchTaskEntries(filteredTasks, searchQuery), [filteredTasks, searchQuery]);
  const allStatusCount = baseFilteredTasks.length;
  const openStatusCount = useMemo(
    () => baseFilteredTasks.filter((entry) => entry?.task?.completed !== true).length,
    [baseFilteredTasks],
  );
  const completedStatusCount = allStatusCount - openStatusCount;

  const visibleTasks = useMemo(() => {
    if (listStatus === "open") {
      return baseFilteredTasks.filter((entry) => entry?.task?.completed !== true);
    }
    if (listStatus === "completed") {
      return baseFilteredTasks.filter((entry) => entry?.task?.completed === true);
    }
    return baseFilteredTasks;
  }, [baseFilteredTasks, listStatus]);

  const taskRows = useMemo(
    () => listStatus === "removed"
      ? filteredRemoved.map(entry => ({ type: "removed", key: `removed:${entry.scheduleId}:${entry.task.id}`, entry }))
      : buildTaskViewRows(baseFilteredTasks, effectiveViewPreferences, { lang, activeScheduleId, status: listStatus, today: warnings.today }),
    [activeScheduleId, baseFilteredTasks, effectiveViewPreferences, filteredRemoved, lang, listStatus, warnings.today],
  );

  // The wide list shows what changes in it: a new task fades in, a removed one fades out and the rest slide into place.
  // A row fades in only when it was not in the list shown before, never because it scrolled into view.
  const rowMotion = useMemo(() => (sideNavigation && !reduceMotion ? {
    enter: FadeIn.duration(DURATION.base).easing(ReanimatedEasing.bezier(...CURVES.enter)),
    exit: FadeOut.duration(EXIT_DURATION.base).easing(ReanimatedEasing.bezier(...CURVES.exit)),
    layout: keepStillOnResize(LinearTransition.duration(DURATION.base).easing(ReanimatedEasing.bezier(...CURVES.standard))),
  } : null), [reduceMotion, sideNavigation]);
  const shownRowKeys = useRef(null);
  const freshRowKeys = useMemo(() => {
    const shown = shownRowKeys.current;
    return new Set(shown ? taskRows.filter((row) => !shown.has(row.key)).map((row) => row.key) : []);
  }, [taskRows]);
  useEffect(() => {
    shownRowKeys.current = new Set(taskRows.map((row) => row.key));
  }, [taskRows]);

  const { rows: listedRows, leaving: rowsLeaving } = useLeavingRows(taskRows, !!rowMotion && Platform.OS === "web");

  // The phone list has no row motion, so the tasks of another status fade in instead of replacing the list at once.
  const listFadeStyle = useStatusListFade(listStatus, !rowMotion && !reduceMotion);

  const todayMarkerIndex = useMemo(() => (
    taskRows.findIndex((row) => row.type === "todayMarker")
  ), [taskRows]);

  const showStatusFilter = flatTasks.length > 0 || hasRemoved;
  const showViewOptions = flatTasks.length > 0 && !showingRemoved;
  const activeViewOptionsCount = countActiveTaskViewOptions(effectiveViewPreferences);

  const [iosHeaderHeight, setIosHeaderHeight] = useState(0);
  const estimatedHeaderHeight = headerTopInset
    + TASKS_HEADER_TOP_PADDING
    + FILTER_BUTTON_HEIGHT
    + (showStatusFilter ? TASKS_STATUS_FILTER_GAP + TASKS_STATUS_FILTER_HEIGHT : 0)
    + TASKS_HEADER_BOTTOM_PADDING;
  const phoneHeaderHeight = iosHeaderHeight || estimatedHeaderHeight;

  const selectedCountLabel = useMemo(() => {
    if (singleSelectedSchedule) {
      return getScheduleDisplayName(singleSelectedSchedule, lang);
    }
    return t("tasks.filter.selected_count", lang, { count: String(normalizedSelectedScheduleIds.length) });
  }, [lang, normalizedSelectedScheduleIds.length, singleSelectedSchedule]);

  const filterColor = singleSelectedSchedule
    ? resolveScheduleColor(singleSelectedSchedule, themeColors.accentColor)
    : themeColors.accentColor;

  const navigateToScheduleLesson = useCallback((scheduleId, lessonRef) => {
    const lessonViewIntent = {
      requestId: Date.now(),
      scheduleId,
      lessonRef,
    };
    const tabNavigation = typeof navigation?.jumpTo === "function"
      ? navigation
      : navigation?.getParent?.();

    if (typeof tabNavigation?.jumpTo === "function") {
      tabNavigation.jumpTo("ScheduleTab", { lessonViewIntent });
      return;
    }

    navigation?.navigate("ScheduleTab", { lessonViewIntent });
  }, [navigation]);

  const taskLeaveGuard = useRef(null);
  const registerTaskLeaveGuard = useCallback(guard => { taskLeaveGuard.current = guard; }, []);
  const openNewTask = useCallback(async (text = "", template = null) => {
    if (!newTaskSchedule) return;
    if (editorVisible && taskLeaveGuard.current && !(await taskLeaveGuard.current())) return;
    if (sideNavigation && typeof document !== "undefined") editorOpener.current = document.activeElement;
    triggerHaptic("open");
    setEditingEntry(null);
    setDraftTask(template ? templateDraft(template.task, isPremium) : text ? { text } : null);
    setDraftSession(previous => previous + 1);
    setDraftScheduleId(template?.scheduleId || newTaskSchedule.id);
    setEditorVisible(true);
    return true;
  }, [editorVisible, isPremium, newTaskSchedule, sideNavigation]);

  const createRequest = route?.params?.createRequest;
  const canCreateTask = !!newTaskSchedule && taskFilterContext?.isPreferencesLoaded !== false;
  const openRequestedTask = useEffectEvent(openNewTask);
  useEffect(() => {
    if (!createRequest || !canCreateTask) return;
    navigation?.setParams?.({ createRequest: undefined });
    openRequestedTask();
  }, [canCreateTask, createRequest, navigation]);

  const submitQuickTask = useCallback(async (text, openEditor = false) => {
    if ((!text && !openEditor) || !newTaskSchedule) return false;
    if (openEditor) {
      if (!(await openNewTask(text))) return false;
    } else {
      const now = Date.now();
      const saved = saveTask({
        scheduleId: newTaskSchedule.id,
        task: { id: generateId(), text, lessonRef: createTaskDateRef(newTaskSchedule.id, new Date(frozenTime ?? now)),
          completed: false, createdAt: now, updatedAt: now },
      });
      if (!saved) {
        dialog.alert({ title: t("common.error", lang), message: t("tasks.errors.save_failed", lang) });
        return false;
      }
      triggerHaptic("success");
    }
    return true;
  }, [dialog, frozenTime, lang, newTaskSchedule, openNewTask, saveTask]);

  useShortcutHandlers({ newTask: () => openNewTask() }, sideNavigation && canCreateTask && !editorVisible, navigation);

  const openTask = useCallback(async (entry) => {
    if (isLiveOwnerTask(entry.sourceSchedule, entry.task)) {
      dialog.alert({ title: entry.scheduleName, message: [entry.task.text, ...(entry.task.subtasks || [])
        .map(step => (step.completed ? '✓ ' : '– ') + step.title)].join('\n') });
      return;
    }
    if (editorVisible && (editingEntry?.scheduleId !== entry.scheduleId || editingEntry?.task?.id !== entry.task.id)
      && taskLeaveGuard.current && !(await taskLeaveGuard.current())) return;
    if (sideNavigation && typeof document !== "undefined") editorOpener.current = document.activeElement;
    setEditingEntry({ ...entry, sourceSchedule: scheduleByIdRef.current.get(entry.scheduleId) });
    setDraftTask(null);
    setDraftScheduleId(null);
    setEditorVisible(true);
  }, [dialog, editingEntry?.scheduleId, editingEntry?.task?.id, editorVisible, sideNavigation]);

  const clearEditor = useCallback(() => {
    setEditingEntry(null);
    setDraftTask(null);
    setDraftScheduleId(null);
  }, []);

  const closeEditor = useCallback(() => {
    setEditorVisible(false);
    // A floating panel keeps its task while it slides away and clears it once it has left (onExited).
    if (!panelEditor || dockedEditor) clearEditor();
    const opener = editorOpener.current;
    editorOpener.current = null;
    if (opener && typeof document !== "undefined") {
      requestAnimationFrame(() => {
        if (opener.isConnected && document.activeElement === document.body) opener.focus({ preventScroll: true });
      });
    }
  }, [clearEditor, dockedEditor, panelEditor]);

  useEffect(() => {
    if (!panelEditor && !editorVisible) clearEditor();
  }, [clearEditor, editorVisible, panelEditor]);

  const finishCreateTaskIntent = useEffectEvent((targetScheduleId, canOpen) => {
    const targetSchedule = scheduleById.get(targetScheduleId);
    if (canOpen && targetSchedule?.id) {
      const lessonRef = normalizeLessonRef(createTaskIntent.lessonRef, targetSchedule.id);
      if (!targetSchedule.liveCode) setSelectedSchedules([targetSchedule.id]);
      setDraftScheduleId(targetSchedule.id);
      setDraftTask({
        subjectId: createTaskIntent.subjectId || null,
        text: "",
        links: uniqueIds(createTaskIntent.linkIds),
        ...(lessonRef ? { lessonRef } : {}),
      });
      setDraftSession(previous => previous + 1);
      setEditingEntry(null);
      setFilterVisible(false);
      setEditorVisible(true);
    }
    handledCreateIntentRef.current = createTaskRequestId;
    navigation?.setParams?.({ createTaskIntent: undefined });
  });

  useLayoutEffect(() => () => {
    pendingCreateIntentRef.current = null;
  }, [createTaskRequestId]);

  useEffect(() => {
    if (!createTaskRequestId || handledCreateIntentRef.current === createTaskRequestId
      || pendingCreateIntentRef.current || !schedules.length) return;

    const targetScheduleId = createTaskIntent.scheduleId || fallbackScheduleId;
    const request = Symbol();
    pendingCreateIntentRef.current = request;
    (async () => {
      const canOpen = scheduleById.has(targetScheduleId)
        && (!editorVisible || !taskLeaveGuard.current || await taskLeaveGuard.current());
      if (pendingCreateIntentRef.current !== request) return;
      pendingCreateIntentRef.current = null;
      finishCreateTaskIntent(targetScheduleId, canOpen);
    })();
  }, [createTaskIntent, createTaskRequestId, editorVisible, fallbackScheduleId, scheduleById, schedules.length]);

  const scrollToTodayMarker = useCallback((animated = false) => {
    if (todayMarkerIndex < 0 || !listRef.current) return;

    try {
      listRef.current.scrollToIndex({
        index: todayMarkerIndex,
        animated,
        viewPosition: 0.18,
        viewOffset: sideNavigation ? 0 : Math.round(phoneHeaderHeight * 0.65),
      });
    } catch (error) {
      // FlatList can briefly reject scrollToIndex before it measures enough rows.
    }
  }, [phoneHeaderHeight, sideNavigation, todayMarkerIndex]);

  // The first scroll runs before the rows around the marker have their real heights,
  // so it repeats until the list stops changing size or someone starts using it.
  const stopFollowingToday = useCallback(() => {
    clearTimeout(scrollRetryTimerRef.current);
    clearTimeout(followTodayTimerRef.current);
    followTodayTimerRef.current = null;
  }, []);
  const followToday = useCallback(() => {
    clearTimeout(followTodayTimerRef.current);
    followTodayTimerRef.current = setTimeout(stopFollowingToday, FOLLOW_TODAY_MS);
    scrollToTodayMarker(false);
  }, [scrollToTodayMarker, stopFollowingToday]);

  useEffect(() => {
    if (searchQuery || scrolledClockRef.current === frozenTime || flatTasks.length === 0 || todayMarkerIndex < 0) return undefined;

    const timer = setTimeout(() => {
      scrolledClockRef.current = frozenTime;
      followToday();
    }, 120);

    return () => clearTimeout(timer);
  }, [flatTasks.length, followToday, frozenTime, todayMarkerIndex, searchQuery]);

  useLayoutEffect(() => {
    if (!searchQuery) return;
    stopFollowingToday();
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [searchQuery, stopFollowingToday]);

  useEffect(() => stopFollowingToday, [stopFollowingToday]);

  const handleScrollToIndexFailed = useCallback((info) => {
    if (!listRef.current || (info?.index !== todayMarkerIndex && !pendingCardFocus.current)) return;

    const estimatedOffset = Math.max(0, (info.averageItemLength || 74) * info.index);
    listRef.current.scrollToOffset({ offset: estimatedOffset, animated: false });
    if (pendingCardFocus.current) return;

    clearTimeout(scrollRetryTimerRef.current);
    scrollRetryTimerRef.current = setTimeout(followToday, 80);
  }, [followToday, todayMarkerIndex]);

  const openLinkedLesson = useCallback((entry, anchorRef) => {
    const lessonRef = normalizeLessonRef(entry?.task?.lessonRef, entry?.scheduleId);
    if (!lessonRef?.date || lessonRef.lessonIndex === undefined || lessonRef.lessonIndex === null) return;

    const targetScheduleId = lessonRef.scheduleId || entry?.scheduleId;
    const sourceSchedule = scheduleByIdRef.current.get(entry.scheduleId);
    const occurrence = resolveOccurrenceFromLessonRef(sourceSchedule, lessonRef);
    const sourceDate = parseTaskDayDate(lessonRef.date);

    if (!sourceSchedule?.id || !occurrence || !sourceDate) {
      navigateToScheduleLesson(targetScheduleId, lessonRef);
      return;
    }

    setLinkedLessonPreview({
      entry,
      anchorRef,
      lessonRef,
      scheduleId: targetScheduleId,
      sourceSchedule,
      sourceDate,
      lesson: {
        subjectId: occurrence.subjectId,
        index: occurrence.lessonIndex,
        timeInfo: occurrence.timeInfo,
        data: occurrence.lessonData,
        lesson: occurrence.lesson,
      },
    });
  }, [navigateToScheduleLesson]);

  const goToLinkedLesson = useCallback(() => {
    const preview = linkedLessonPreview;
    if (!preview?.lessonRef) return;

    setLinkedLessonPreview(null);
    navigateToScheduleLesson(preview.scheduleId, preview.lessonRef);
  }, [linkedLessonPreview, navigateToScheduleLesson]);

  const registerCard = useCallback((key, node) => {
    if (!node) {
      cardNodes.current.delete(key);
      return;
    }
    cardNodes.current.set(key, node);
    if (pendingCardFocus.current === key) {
      pendingCardFocus.current = null;
      requestAnimationFrame(() => { if (node.isConnected) focusTaskCard(node); });
    }
  }, []);

  const taskRowsRef = useRef(taskRows);
  taskRowsRef.current = taskRows;
  const editingEntryRef = useRef(editingEntry);
  editingEntryRef.current = editingEntry;

  const handleCardKeyDown = useCallback(async (event, entry, rowKey) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const { key } = event;
    if (!["ArrowUp", "ArrowDown", "Enter", " ", "Delete"].includes(key)) return;
    if (isLiveOwnerTask(entry.sourceSchedule, entry.task) && key === "Delete") return;
    event.preventDefault();
    if (key === "ArrowUp" || key === "ArrowDown") {
      const rows = taskRowsRef.current;
      const step = key === "ArrowDown" ? 1 : -1;
      const index = rows.findIndex(row => row.key === rowKey);
      for (let next = index + step; next >= 0 && next < rows.length; next += step) {
        if (rows[next].type !== "task") continue;
        const nextKey = rows[next].key;
        const node = cardNodes.current.get(nextKey);
        if (node) focusTaskCard(node);
        else {
          pendingCardFocus.current = nextKey;
          listRef.current?.scrollToIndex({ index: next, animated: false, viewPosition: 0.5 });
        }
        break;
      }
    } else if (!event.repeat && key === "Enter") {
      openTask(entry);
    } else if (!event.repeat && key === " ") {
      toggleCompleted(entry);
    } else if (!event.repeat && key === "Delete") {
      const confirmed = await dialog.confirm({ title: t("common.warning", lang),
        message: t("tasks.editor.delete_confirm", lang), confirmLabel: t("common.delete", lang), destructive: true });
      if (confirmed) {
        deleteTask(entry.scheduleId, entry.task);
        const activeEntry = editingEntryRef.current;
        if (activeEntry?.scheduleId === entry.scheduleId && activeEntry?.task?.id === entry.task.id) closeEditor();
      }
    }
  }, [closeEditor, deleteTask, dialog, lang, openTask, toggleCompleted]);

  const cardKeyHandler = sideNavigation ? handleCardKeyDown : undefined;
  const showTaskDate = effectiveViewPreferences.groupBy !== "date";
  const showTaskSchedule = effectiveViewPreferences.groupBy === "none" && selectedSchedules.length > 1;
  const renderRow = useCallback((item) => {
    if (item.type === "removed") {
      return <RemovedTaskCard entry={item.entry} themeColors={themeColors} lang={lang} />;
    }

    if (item.type === "todayMarker") {
      return <TaskTodayMarker label={item.label} themeColors={themeColors} />;
    }

    if (item.type === "daySeparator") {
      const { dateLabel, scheduleName, scheduleColor, weekLabel, done, total } = item.meta;
      return <TaskSectionHeader title={dateLabel} subtitle={scheduleName} weekLabel={weekLabel} done={done} total={total}
        color={scheduleColor || themeColors.accentColor} themeColors={themeColors} lang={lang} />;
    }

    if (item.type === "groupHeader") {
      const { title, subtitle, accentColor, done, total } = item.meta;
      return <TaskSectionHeader title={title} subtitle={subtitle} done={done} total={total}
        color={themes.accentColors[accentColor] || accentColor || themeColors.accentColor} themeColors={themeColors} lang={lang} />;
    }

    const entry = item.entry;
    const deadline = warnings?.labels.get(entry.task);
    const contextLabel = [
      showTaskDate && formatOccurrenceDayLabel(entry.task?.lessonRef?.date, lang, warnings.today),
      showTaskSchedule && entry.scheduleName,
    ].filter(Boolean).join(" · ");
    return (
      <TaskCard
        entry={entry}
        themeColors={themeColors}
        themeMode={mode}
        lang={lang}
        reduceMotion={reduceMotion}
        onPress={openTask}
        onToggle={toggleCompleted}
        onLinkedLessonPress={openLinkedLesson}
        rowKey={item.key}
        cardStyle={global?.appearance?.task}
        swipeable={swipeable}
        picture={getClassArtwork(entry.subject, premiumAppearance)}
        contextLabel={contextLabel}
        deadlineWarning={deadline?.label}
        overdue={deadline?.overdue}
        selected={panelEditor && editorVisible && editingEntry?.scheduleId === entry.scheduleId && editingEntry?.task?.id === entry.task?.id}
        registerCard={sideNavigation ? registerCard : undefined}
        onCardKeyDown={cardKeyHandler}
      />
    );
  }, [editingEntry, editorVisible, global?.appearance?.task, premiumAppearance, warnings, cardKeyHandler, lang, mode, openLinkedLesson, openTask, panelEditor,
    reduceMotion, registerCard, showTaskDate, showTaskSchedule, sideNavigation, swipeable, themeColors, toggleCompleted]);

  const renderTask = useCallback(({ item }) => (rowMotion ? (
    <Reanimated.View entering={freshRowKeys.has(item.key) ? rowMotion.enter : undefined} exiting={rowsLeaving ? rowMotion.exit : undefined}>
      {renderRow(item)}
    </Reanimated.View>
  ) : renderRow(item)), [freshRowKeys, renderRow, rowMotion, rowsLeaving]);

  const activeOptionChips = useMemo(() => {
    const chips = [];
    if (effectiveViewPreferences.timeframe !== DEFAULT_TASK_VIEW_PREFERENCES.timeframe) {
      chips.push({
        key: `timeframe:${effectiveViewPreferences.timeframe}`,
        label: t(`tasks.view.timeframe_${effectiveViewPreferences.timeframe}`, lang),
        onRemove: () => updateViewPreferences({ timeframe: DEFAULT_TASK_VIEW_PREFERENCES.timeframe }),
      });
    }
    if (effectiveViewPreferences.sortBy !== DEFAULT_TASK_VIEW_PREFERENCES.sortBy) {
      chips.push({
        key: `sort:${effectiveViewPreferences.sortBy}`,
        label: t(`tasks.view.sort_${effectiveViewPreferences.sortBy}`, lang),
        onRemove: () => updateViewPreferences({ sortBy: DEFAULT_TASK_VIEW_PREFERENCES.sortBy }),
      });
    }
    if (effectiveViewPreferences.groupBy !== DEFAULT_TASK_VIEW_PREFERENCES.groupBy) {
      chips.push({
        key: `group:${effectiveViewPreferences.groupBy}`,
        label: t(`tasks.view.group_${effectiveViewPreferences.groupBy}`, lang),
        onRemove: () => updateViewPreferences({ groupBy: DEFAULT_TASK_VIEW_PREFERENCES.groupBy }),
      });
    }
    if (effectiveViewPreferences.completedAtBottom) {
      chips.push({
        key: "completedAtBottom",
        label: t("tasks.view.completed_at_bottom", lang),
        onRemove: () => updateViewPreferences({ completedAtBottom: false }),
      });
    }
    if (effectiveViewPreferences.onlyWithAttachments) {
      chips.push({
        key: "onlyWithAttachments",
        label: t("tasks.view.only_with_attachments", lang),
        onRemove: () => updateViewPreferences({ onlyWithAttachments: false }),
      });
    }
    if (effectiveViewPreferences.onlyWithLinks) {
      chips.push({
        key: "onlyWithLinks",
        label: t("tasks.view.only_with_links", lang),
        onRemove: () => updateViewPreferences({ onlyWithLinks: false }),
      });
    }
    effectiveViewPreferences.subjectKeys.forEach((subjectKey) => {
      const option = subjectOptionByKey.get(subjectKey);
      if (!option) return;
      chips.push({
        key: `subject:${subjectKey}`,
        label: option.name,
        onRemove: () => updateViewPreferences((current) => ({
          ...current,
          subjectKeys: current.subjectKeys.filter((item) => item !== subjectKey),
        })),
      });
    });
    return chips;
  }, [effectiveViewPreferences, lang, subjectOptionByKey, updateViewPreferences]);

  const activeChipsStrip = useMemo(() => activeOptionChips.length > 0 ? (
    <View style={styles.activeChipsWrap}>
      {activeOptionChips.map((chip) => (
        <Pressable
          key={chip.key}
          accessibilityRole="button"
          accessibilityLabel={t("tasks.view.remove_filter", lang, { label: chip.label })}
          onPress={() => {
            triggerHaptic("toggleOff");
            chip.onRemove();
          }}
          style={({ hovered, pressed }) => [
            styles.activeChip,
            {
              backgroundColor: themeColors.accentSoft,
              borderColor: scheduleColorWithAlpha(themeColors.accentColor, 0.36),
            },
            WEB_TRANSITION,
            getInteractionStyle({ hovered, pressed, hoverColor: themeColors.hoverColor }),
          ]}
        >
          <Text style={[styles.activeChipText, { color: themeColors.accentTextColor }]} numberOfLines={1}>
            {chip.label}
          </Text>
          <X size={12} color={themeColors.accentTextColor} weight="bold" />
        </Pressable>
      ))}
      {activeOptionChips.length > 1 && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("tasks.view.reset_filters", lang)}
          onPress={() => {
            triggerHaptic("warning");
            resetViewPreferences();
          }}
          style={({ hovered, pressed }) => [
            styles.activeChip,
            {
              backgroundColor: themeColors.backgroundColor2,
              borderColor: themeColors.borderColor,
            },
            WEB_TRANSITION,
            getInteractionStyle({ hovered, pressed, hoverColor: themeColors.hoverColor }),
          ]}
        >
          <Text style={[styles.activeChipText, { color: themeColors.textColor2 }]} numberOfLines={1}>
            {t("tasks.view.reset", lang)}
          </Text>
        </Pressable>
      )}
    </View>
  ) : null, [activeOptionChips, lang, resetViewPreferences, themeColors]);

  const listContentStyle = useMemo(() => [
    styles.listContent,
    {
      paddingTop: sideNavigation ? 4 : phoneHeaderHeight + APP_HEADER_CONTENT_GAP,
      paddingBottom: safeTabBarHeight + TASKS_BOTTOM_GAP,
    },
  ], [sideNavigation, phoneHeaderHeight, safeTabBarHeight]);

  const isIosPhone = Platform.OS === "ios" && !sideNavigation;
  const useIosEdgeHeader = isIosPhone && (global?.blur ?? true);
  const edges = useScrollEdgeBlur({
    enabled: useIosEdgeHeader && taskRows.length > 0, topGap: APP_HEADER_CONTENT_GAP, bottomGap: TASKS_BOTTOM_GAP,
  });
  const handleContentSizeChange = useCallback((width, height) => {
    edges?.scrollProps.onContentSizeChange(width, height);
    if (followTodayTimerRef.current) followToday();
  }, [edges, followToday]);

  const clearSearch = () => {
    setSearchText("");
    searchInput.current?.focus();
  };
  const closeSearch = () => {
    restoreSearchFocus.current = Platform.OS === "web";
    setSearchText(null);
  };

  const renderContent = () => {
    if (!schedules.length) {
      return (
        <EmptyState
          icon={BookOpen}
          title={t("tasks.no_schedule_title", lang)}
          description={t("tasks.no_schedule_desc", lang)}
          themeColors={themeColors}
          topInset={sideNavigation ? 0 : phoneHeaderHeight}
        />
      );
    }

    if (flatTasks.length === 0 && listStatus !== "removed" && !searchQuery) {
      return (
        <EmptyState
          title={t("tasks.empty_title", lang)}
          description={t(hasRemoved ? "tasks.removed_hint" : "tasks.empty_desc", lang)}
          themeColors={themeColors}
          topInset={sideNavigation ? 0 : phoneHeaderHeight}
          actionLabel={t("tasks.add_task", lang)}
          onAction={newTaskSchedule ? () => openNewTask() : undefined}
        />
      );
    }

    if (taskRows.length === 0) {
      if (searchQuery) {
        return (
          <EmptyState
            icon={MagnifyingGlass}
            title={t("tasks.search_empty", lang)}
            description={t("tasks.search_hint", lang)}
            themeColors={themeColors}
            topInset={sideNavigation ? 0 : phoneHeaderHeight}
            actionLabel={t("tasks.clear_search", lang)}
            onAction={clearSearch}
          />
        );
      }
      const onlyOpenStatusFilter = listStatus === "open"
        && activeViewOptionsCount === 0;
      const filtered = hasActiveTaskViewFilters(effectiveViewPreferences);
      return (
        <EmptyState
          icon={Faders}
          mood={onlyOpenStatusFilter ? "joy" : undefined}
          title={t(onlyOpenStatusFilter ? "tasks.all_done_title" : "tasks.filtered_empty_title", lang)}
          description={t(onlyOpenStatusFilter ? "tasks.all_done_desc" : "tasks.filtered_empty_desc", lang)}
          themeColors={themeColors}
          topInset={sideNavigation ? 0 : phoneHeaderHeight}
          actionLabel={filtered && !onlyOpenStatusFilter ? t("tasks.view.reset_filters", lang) : undefined}
          onAction={filtered && !onlyOpenStatusFilter ? () => {
            triggerHaptic("warning");
            resetViewPreferences();
          } : undefined}
        />
      );
    }

    // FlatList can't scroll past the rows it has measured. On web the first render reaches the marker,
    // otherwise the list visibly runs through every past day on its way there.
    const opensAtToday = Platform.OS === "web" && !searchQuery && scrolledClockRef.current !== frozenTime && todayMarkerIndex > 0;
    const TaskList = rowMotion ? Reanimated.FlatList : isIosPhone ? Animated.FlatList : FlatList;
    return (
      <TaskList
        ref={listRef}
        {...edges?.scrollProps}
        {...(rowMotion && { itemLayoutAnimation: rowMotion.layout })}
        {...(Platform.OS === "web" && { onWheel: stopFollowingToday, onMouseDown: stopFollowingToday, onKeyDown: stopFollowingToday })}
        onTouchStart={stopFollowingToday}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onContentSizeChange={handleContentSizeChange}
        data={listedRows}
        ListHeaderComponent={listStatus === "removed" ? null : activeChipsStrip}
        renderItem={renderTask}
        keyExtractor={taskRowKey}
        removeClippedSubviews={false}
        initialNumToRender={opensAtToday ? todayMarkerIndex + 8 : 8}
        maxToRenderPerBatch={5}
        windowSize={7}
        onScrollToIndexFailed={handleScrollToIndexFailed}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={listContentStyle}
      />
    );
  };

  // A floating editor stays mounted with its task until its exit ends.
  const editorMounted = editorVisible || !!(editingEntry || draftTask || draftScheduleId);
  const TaskViewOptionsSheet = viewOptionsVisible ? require('./components/TaskViewOptionsSheet').default : null;
  const tasksTitle = t("common.tasks", lang);
  const viewOptionsActive = activeViewOptionsCount > 0;
  const viewOptionsWidth = viewOptionsActive ? VIEW_OPTIONS_ACTIVE_WIDTH : FILTER_BUTTON_HEIGHT;
  const tightHeader = width < 370 && showStatusFilter && showScheduleFilter;
  const actionGap = tightHeader ? SPACE.xs : HEADER_ACTION_GAP;
  const titleSpace = headerRowWidth - (tightHeader ? SPACE.xs : TASKS_HEADER_GAP) - FILTER_BUTTON_HEIGHT
    - (showStatusFilter ? FILTER_BUTTON_HEIGHT + actionGap : 0)
    - (showViewOptions ? viewOptionsWidth + actionGap : 0)
    - (showScheduleFilter ? FILTER_BUTTON_HEIGHT + actionGap : 0);
  const measured = !sideNavigation && headerRowWidth > 0 && titleWidth > 0;
  const isFilterCompact = sideNavigation ? canvasWidth < 600
    : searching || (measured && titleSpace - titleWidth + FILTER_BUTTON_HEIGHT < FILTER_BUTTON_MIN_EXPANDED_WIDTH);
  const titleSize = measured && titleSpace < titleWidth
    ? Math.max(16, Math.floor(TASKS_TITLE_SIZE * titleSpace / titleWidth))
    : TASKS_TITLE_SIZE;
  const StudySheet = studyPage && (studyPage !== "bulk" || isPremium) ? require("./components/StudySheet").default : null;
  const openStudy = async page => {
    if (editorVisible && taskLeaveGuard.current && !(await taskLeaveGuard.current())) return;
    if (editorVisible) closeEditor();
    setStudyPage(page);
  };
  const focusRequest = route?.params?.focus;
  const studyRequest = route?.params?.study;
  const openRequestedStudy = useEffectEvent(openStudy);
  useEffect(() => {
    if (accessLoading || (focusRequest !== "1" && !studyRequest)) return;
    const requested = focusRequest === "1" ? "focus" : studyRequest;
    navigation?.setParams?.({ focus: undefined, study: undefined });
    if (["focus", "report", "duplicate"].includes(requested) || (isPremium && requested === "bulk")) openRequestedStudy(requested);
  }, [focusRequest, studyRequest, accessLoading, isPremium, navigation]);

  const planningButton = (
    <PlanningButton
      onStudy={openStudy} isPremium={isPremium}
      timerActive={!!global?.focus?.run}
      lang={lang}
      themeColors={themeColors}
      navigation={navigation}
      scheduleIds={selectedSchedules.length > 0 && selectedSchedules.length < schedules.length
        ? selectedSchedules.map(item => item.id) : undefined}
      wide={sideNavigation}
    />
  );
  const searchLabel = t("tasks.search", lang);
  const searchAction = showStatusFilter && !searching && (
    <IconButton ref={searchButton} icon={MagnifyingGlass} iconWeight="bold" themeColors={themeColors}
      variant={isIosPhone ? "glass" : "plain"} accessibilityLabel={searchLabel} tooltip={searchLabel}
      onPress={() => setSearchText("")} />
  );
  const searchField = searching && (
    <View dataSet={{ planitField: "true" }} style={[styles.searchField, {
      backgroundColor: themeColors.backgroundColor2, borderColor: themeColors.borderColor,
    }]}>
      <IconButton icon={ArrowLeft} themeColors={themeColors} accessibilityLabel={t("tasks.close_search", lang)}
        onPress={closeSearch} />
      <AppTextInput
        ref={searchInput}
        autoFocus
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        accessibilityLabel={searchLabel}
        placeholder={searchLabel}
        value={searchText}
        onChangeText={setSearchText}
        onKeyPress={event => {
          if (event.nativeEvent.key !== "Escape" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          closeSearch();
        }}
        style={[styles.quickInput, styles.searchInput]}
      />
      {!!searchText && <IconButton icon={X} iconSize={18} themeColors={themeColors}
        accessibilityLabel={t("tasks.clear_search", lang)} onPress={clearSearch} />}
    </View>
  );
  const openViewOptions = () => {
    triggerHaptic("open");
    setViewOptionsVisible(true);
  };
  const viewOptionsAccessibilityLabel = viewOptionsActive
    ? `${t("tasks.view.title", lang)}: ${activeViewOptionsCount}`
    : t("tasks.view.title", lang);
  // The count sits inside the button, so nothing hangs past its edge or disappears into an accent fill.
  const viewOptionsContent = (
    <>
      <Faders size={19} color={viewOptionsActive ? themeColors.accentTextColor : themeColors.textColor} weight="bold" />
      {viewOptionsActive && (
        <View style={[styles.viewOptionsCount, { backgroundColor: themeColors.accentColor }]}>
          <Text style={[styles.viewOptionsCountText, { color: themeColors.textOnAccent }]}>
            {activeViewOptionsCount}
          </Text>
        </View>
      )}
    </>
  );
  const statusFilter = showStatusFilter && (
    <TabSwitcher
      tabs={[
        { id: "all", count: allStatusCount },
        { id: "open", count: openStatusCount },
        { id: "completed", count: completedStatusCount },
        ...(hasRemoved ? [{ id: "removed", count: filteredRemoved.length }] : []),
      ].map(({ id, count }) => {
        const label = t(`tasks.status_filter.${id}`, lang);
        return hasRemoved && !sideNavigation && width < 420
          ? { id, label, accessibilityLabel: `${label}, ${count}` }
          : { id, label, count };
      })}
      activeTab={selectedStatus}
      onTabPress={(status) => {
        setRemovedSelected(status === "removed");
        if (status !== "removed") updateViewPreferences({ status });
      }}
      themeColors={themeColors}
      containerBorderColor={themeColors.borderColor}
      size="toolbar"
      style={sideNavigation ? styles.statusFilterDesktop : styles.statusFilterPhone}
    />
  );
  const quickScheduleName = newTaskSchedule ? getScheduleDisplayName(newTaskSchedule, lang) : "";
  const quickScheduleColor = newTaskSchedule ? resolveScheduleColor(newTaskSchedule, themeColors.accentColor) : themeColors.accentColor;
  const quickLabel = newTaskSchedule && t("tasks.desktop.quick_add", lang, { schedule: quickScheduleName });
  const showEditor = editorMounted && !!editorSourceSchedule;
  // The popover keeps showing its class while it fades out.
  if (linkedLessonPreview) shownLessonPreviewRef.current = linkedLessonPreview;
  const preview = linkedLessonPreview || (sideNavigation ? shownLessonPreviewRef.current : null);
  const lessonPreview = preview && (
    <LessonViewer
      visible
      presentation={sideNavigation ? "panel" : "sheet"}
      windowClass={windowClass}
      lesson={preview.lesson}
      relatedTasks={preview.entry?.task ? [preview.entry.task] : []}
      sourceSchedule={preview.sourceSchedule}
      sourceDate={preview.sourceDate}
      readOnly
      onClose={() => setLinkedLessonPreview(null)}
      onGoToLesson={goToLinkedLesson}
    />
  );
  const openFilter = () => {
    triggerHaptic("open");
    setFilterVisible(true);
  };
  const filterAccessibilityLabel = `${t("tasks.filter.title", lang)}: ${selectedCountLabel}`;
  const filterContent = (
    <>
      {singleSelectedSchedule ? (
        <ScheduleIcon
          icon={singleSelectedSchedule.icon}
          name={selectedCountLabel}
          size={FILTER_ICON_SIZE}
          iconSize={18}
          backgroundColor={scheduleColorWithAlpha(filterColor, 0.16)}
          color={filterColor}
        />
      ) : (
        <View style={[styles.filterIcon, { backgroundColor: scheduleColorWithAlpha(filterColor, 0.16) }]}>
          <CalendarDots size={18} color={filterColor} weight="bold" />
        </View>
      )}
      {!isFilterCompact && (
        <>
          <Text style={[styles.filterLabel, { color: themeColors.textColor }]} numberOfLines={1}>
            {selectedCountLabel}
          </Text>
          <CaretDown size={FILTER_CARET_SIZE} color={themeColors.textColor2} weight="bold" />
        </>
      )}
    </>
  );

  const phoneHeader = !sideNavigation && (
    <GlassHeaderLayout
      enabled={useIosEdgeHeader && global?.liquidGlass !== false}
      testID="tasks-phone-header"
      style={[
        styles.headerContainer,
        useIosEdgeHeader && styles.iosHeaderContainer,
        { height: phoneHeaderHeight, borderBottomColor: themeColors.borderColor },
      ]}
      backdrop={useIosEdgeHeader ? (
        <EdgeGradientScrim
          edge="top"
          color={themeColors.backgroundColor}
          height={phoneHeaderHeight + HEADER_FADE_EXTENT}
          headerTop={headerTopInset}
          intensity="header"
          blurOpacity={edges?.top}
        />
      ) : (
        <AppBlur
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
          material="header"
          intensity={50}
        />
      )}
    >
      <View
        style={[styles.header, { paddingTop: headerTopInset + TASKS_HEADER_TOP_PADDING }]}
        onLayout={isIosPhone ? event => setIosHeaderHeight(Math.ceil(event.nativeEvent.layout.height)) : undefined}
      >
        <View
          style={[styles.headerRow, tightHeader && styles.tightHeader]}
          onLayout={(event) => {
            const nextWidth = Math.round(event.nativeEvent.layout.width);
            setHeaderRowWidth((currentWidth) => (currentWidth === nextWidth ? currentWidth : nextWidth));
          }}
        >
          {searchField || <View style={[styles.headerCopy, showScheduleFilter && !isFilterCompact && { minWidth: titleWidth }]}>
            <Text style={[styles.title, { fontSize: titleSize, color: themeColors.textColor }]} numberOfLines={1}>
              {tasksTitle}
            </Text>
          </View>}

          <AppGlassGroup spacing={actionGap} style={[styles.headerActions, { gap: actionGap }]}>
            {searchAction}
            {!searching && planningButton}
            {showScheduleFilter && (isIosPhone ? (
              <Pressable
                ref={filterButtonRef}
                onPress={openFilter}
                accessibilityRole="button"
                accessibilityLabel={filterAccessibilityLabel}
                style={({ pressed }) => [styles.iosFilterPressable, !reduceMotion && pressed && styles.iosGlassPressed]}
              >
                <AppGlass
                  variant="control"
                  interactive
                  borderRadius={22}
                  themeColors={themeColors}
                  mode={mode}
                  style={[styles.filterButton, styles.iosFilterGlass, isFilterCompact && styles.compactFilter]}
                >
                  {filterContent}
                </AppGlass>
              </Pressable>
            ) : (
              <TouchableOpacity
                ref={filterButtonRef}
                activeOpacity={0.78}
                onPress={openFilter}
                style={[
                  styles.filterButton,
                  isFilterCompact && styles.compactFilter,
                  {
                    backgroundColor: themeColors.backgroundColor2,
                    borderColor: themeColors.borderColor,
                  },
                ]}
                accessibilityRole="button"
                accessibilityLabel={filterAccessibilityLabel}
              >
                {filterContent}
              </TouchableOpacity>
            ))}

            {showViewOptions && (isIosPhone ? (
              <Pressable
                onPress={openViewOptions}
                accessibilityRole="button"
                accessibilityLabel={viewOptionsAccessibilityLabel}
                style={({ pressed }) => [styles.iosViewOptionsPressable, !reduceMotion && pressed && styles.iosGlassPressed]}
              >
                <AppGlass
                  variant="control"
                  interactive
                  borderRadius={22}
                  solidColor={viewOptionsActive ? themeColors.accentSoft : themeColors.backgroundColor2}
                  solidBorderColor={viewOptionsActive
                    ? scheduleColorWithAlpha(themeColors.accentColor, 0.45)
                    : themeColors.borderColor}
                  themeColors={themeColors}
                  mode={mode}
                  style={[
                    styles.viewOptionsIconButton,
                    viewOptionsActive && styles.viewOptionsActiveButton,
                    styles.iosViewOptionsGlass,
                  ]}
                >
                  {viewOptionsContent}
                </AppGlass>
              </Pressable>
            ) : (
              <TouchableOpacity
                activeOpacity={0.78}
                onPress={openViewOptions}
                style={[
                  styles.viewOptionsIconButton,
                  viewOptionsActive && styles.viewOptionsActiveButton,
                  {
                    backgroundColor: viewOptionsActive ? themeColors.accentSoft : themeColors.backgroundColor2,
                    borderColor: viewOptionsActive
                      ? scheduleColorWithAlpha(themeColors.accentColor, 0.45)
                      : themeColors.borderColor,
                  },
                ]}
                accessibilityRole="button"
                accessibilityLabel={viewOptionsAccessibilityLabel}
              >
                {viewOptionsContent}
              </TouchableOpacity>
            ))}
          </AppGlassGroup>
        </View>
        {statusFilter}
      </View>
      <View
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.measurementLayer}
      >
        <Text
          numberOfLines={1}
          onLayout={(event) => {
            const nextWidth = Math.ceil(event.nativeEvent.layout.width);
            if (nextWidth > 0) {
              setTitleWidth((currentWidth) => (currentWidth === nextWidth ? currentWidth : nextWidth));
            }
          }}
          style={[styles.title, styles.measurementText]}
        >
          {tasksTitle}
        </Text>
      </View>
    </GlassHeaderLayout>
  );

  const hasBackground = React.useContext(StudyBackgroundContext);
  return (
    <View style={[styles.container, !hasBackground && { backgroundColor: themeColors.backgroundColor }, { paddingLeft: insets.left, paddingRight: insets.right }]}>
      <View style={{ flex: 1 }}>
      {sideNavigation && (
        <AppToolbar
          themeColors={themeColors}
          topInset={insets.top}
          title={searchField || tasksTitle}
          right={(
            <>
              {searchAction}
              {planningButton}
              {showScheduleFilter && (
                <Pressable
                  ref={filterButtonRef}
                  onPress={openFilter}
                  accessibilityRole="button"
                  accessibilityLabel={filterAccessibilityLabel}
                  style={({ hovered, pressed }) => [
                    styles.filterButton,
                    isFilterCompact && styles.compactFilter,
                    {
                      height: CONTROL_HEIGHT.md,
                      borderRadius: RADIUS.control,
                      backgroundColor: themeColors.backgroundColor2,
                      borderColor: themeColors.borderColor,
                    },
                    WEB_TRANSITION,
                    getInteractionStyle({ hovered, pressed, hoverColor: themeColors.hoverColor }),
                  ]}
                >
                  {filterContent}
                </Pressable>
              )}
            </>
          )}
        />
      )}

      {!isIosPhone && phoneHeader}

      <View style={styles.workspace}>
        <View style={[styles.content, sideNavigation && styles.desktopList]}>
          {sideNavigation && quickLabel && (
            <QuickTaskBar
              quickLabel={quickLabel}
              lang={lang}
              themeColors={themeColors}
              showScheduleChip={selectedSchedules.length > 1}
              scheduleIcon={newTaskSchedule.icon}
              scheduleName={quickScheduleName}
              scheduleColor={quickScheduleColor}
              onSubmit={submitQuickTask}
            />
          )}
          {sideNavigation && statusFilter && (
            <View style={styles.desktopStatusRow}>
              {statusFilter}
              {showViewOptions && <Pressable
                onPress={openViewOptions}
                accessibilityRole="button"
                accessibilityLabel={viewOptionsAccessibilityLabel}
                style={({ hovered, pressed }) => [
                  styles.desktopViewOptionsButton,
                  {
                    backgroundColor: activeViewOptionsCount > 0 ? themeColors.accentSoft : themeColors.backgroundColor2,
                    borderColor: activeViewOptionsCount > 0
                      ? scheduleColorWithAlpha(themeColors.accentColor, 0.45)
                      : themeColors.borderColor,
                  },
                  WEB_TRANSITION,
                  activeViewOptionsCount === 0
                    && getInteractionStyle({ hovered, pressed, hoverColor: themeColors.hoverColor }),
                ]}
              >
                <Faders
                  size={16}
                  color={activeViewOptionsCount > 0 ? themeColors.accentTextColor : themeColors.textColor2}
                  weight="bold"
                />
                <Text
                  style={[
                    styles.statusLabel,
                    { color: activeViewOptionsCount > 0 ? themeColors.accentTextColor : themeColors.textColor },
                  ]}
                >
                  {t("tasks.view.button", lang)}
                </Text>
                {activeViewOptionsCount > 0 && (
                  <View style={[styles.statusCountBadge, { backgroundColor: scheduleColorWithAlpha(themeColors.accentColor, 0.22) }]}>
                    <Text style={[styles.statusCountText, { color: themeColors.accentTextColor }]}>
                      {activeViewOptionsCount}
                    </Text>
                  </View>
                )}
              </Pressable>}
            </View>
          )}
          <Reanimated.View style={[styles.listFade, listFadeStyle]}>
            <SnowEdge viewport top={sideNavigation ? 0 : phoneHeaderHeight} />
            {renderContent()}
          </Reanimated.View>
        </View>
        {showEditor && (
          <TaskEditor
            key={draftSession}
            onLeaveGuardChange={registerTaskLeaveGuard}
            presentation={panelEditor ? "panel" : "sheet"}
            panelMode={dockedEditor ? "docked" : "floating"}
            windowClass={windowClass}
            visible={editorVisible}
            appear={dockedEditor ? "content" : true}
            onExited={clearEditor}
            canFocus={!hasPresentedSheets}
            minimizedBottomInset={safeTabBarHeight}
            minimizedInTabBar={usesNativeTabBar(global)}
            task={editingEntry?.task || draftTask || null}
            sourceSchedule={editorSourceSchedule}
            selectedScheduleIds={normalizedSelectedScheduleIds}
            onSave={(payload) => saveTask(payload, editingEntry?.scheduleId)}
            onDelete={deleteTask}
            onClose={closeEditor}
          />
        )}
        {!showEditor && dockedEditor && !!newTaskSchedule && showViewOptions && (
          <SidePanel kind="editor" mode="docked" windowClass={windowClass} themeColors={themeColors} appear="content" role="note">
            <View style={styles.editorPlaceholder}>
              <ClipboardText size={32} color={themeColors.textColor3} />
              <Text style={[styles.editorHint, { color: themeColors.textColor2 }]}>{t("tasks.desktop.editor_empty", lang)}</Text>
            </View>
          </SidePanel>
        )}
      </View>

      {/* On iOS, render the floating phone header after the list so blur/glass samples live scrolling cards. */}
      {isIosPhone && phoneHeader}

      {isIosPhone && usesFloatingBottomNavigation(global?.navigationStyle) && (
        <EdgeGradientScrim
          edge="bottom"
          color={themeColors.backgroundColor}
          height={safeTabBarHeight + 18}
          intensity="subtle"
          blurOpacity={edges?.bottom}
          navigation={{ settings: global, bottomInset: insets.bottom }}
          style={styles.bottomEdgeScrim}
        />
      )}

      {sideNavigation ? (
        <Popover visible={!!linkedLessonPreview} anchorRef={preview?.anchorRef} width={Math.min(width - 24, getSidePanelWidth("view", windowClass))} height={500}
          onClose={() => setLinkedLessonPreview(null)} themeColors={themeColors} accessibilityLabel={t("common.class", lang)}>
          {lessonPreview && <View style={styles.lessonPreview}>{lessonPreview}</View>}
        </Popover>
      ) : lessonPreview}

      <TaskScheduleFilterSheet
        visible={filterVisible}
        presentation={sideNavigation ? "popover" : "sheet"}
        anchorRef={filterButtonRef}
        onClose={() => setFilterVisible(false)}
        selectedIds={normalizedSelectedScheduleIds}
        onChange={setSelectedSchedules}
        activeScheduleId={activeScheduleId}
      />

      {StudySheet && <StudySheet isPremium={isPremium} page={studyPage} entries={flatTasks} schedules={selectedSchedules} deadlineClock={warnings.now}
        lang={lang} themeColors={themeColors} scheduleId={newTaskSchedule?.id} onEdit={editTasks}
        onTemplate={entry => { setStudyPage(null); openNewTask("", entry); }}
        onClose={() => setStudyPage(null)} />}

      {!!TaskViewOptionsSheet && (
        <TaskViewOptionsSheet
          visible={viewOptionsVisible}
          onClose={() => setViewOptionsVisible(false)}
          preferences={effectiveViewPreferences}
          onUpdate={updateViewPreferences}
          onReset={resetViewPreferences}
          subjectOptions={subjectOptions}
          showScheduleGroup={showScheduleFilter}
          visibleCount={visibleTasks.length}
          totalCount={flatTasks.length}
          themeColors={themeColors}
          lang={lang}
        />
      )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  searchField: {
    flex: 1, minWidth: 0, maxWidth: 480, height: CONTROL_HEIGHT.md,
    flexDirection: "row", alignItems: "center", borderWidth: StyleSheet.hairlineWidth, borderRadius: RADIUS.control,
  },
  searchInput: { paddingHorizontal: 0, fontSize: 16 },
  quickContext: { width: '100%', maxWidth: READING_MAX_WIDTH, alignSelf: 'center', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 },
  workspace: { flex: 1, minHeight: 0, flexDirection: "row" },
  desktopList: { minWidth: 0, minHeight: 0, paddingTop: 12 },
  desktopStatusRow: {
    alignSelf: "center",
    width: "100%",
    maxWidth: READING_MAX_WIDTH,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginBottom: 12,
  },
  desktopViewOptionsButton: {
    height: TASKS_STATUS_FILTER_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 1,
    minWidth: 0,
  },
  viewOptionsIconButton: {
    width: FILTER_BUTTON_HEIGHT,
    height: FILTER_BUTTON_HEIGHT,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  viewOptionsActiveButton: {
    width: "auto",
    minWidth: VIEW_OPTIONS_ACTIVE_WIDTH,
    flexDirection: "row",
    gap: SPACE.xs,
    paddingHorizontal: 6,
  },
  viewOptionsCount: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 5,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  viewOptionsCountText: {
    fontSize: 10,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  activeChipsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 10,
  },
  activeChip: {
    minHeight: 32,
    maxWidth: "100%",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  activeChipText: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: "700",
  },
  emptyActionButton: {
    alignSelf: "center",
    marginTop: 16,
  },
  statusFilterPhone: {
    width: "100%",
    marginTop: TASKS_STATUS_FILTER_GAP,
  },
  statusFilterDesktop: {
    width: 368,
    maxWidth: "100%",
  },
  statusLabel: {
    fontSize: 13,
    fontWeight: "700",
    flexShrink: 1,
  },
  statusCountBadge: {
    minWidth: 22,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  statusCountText: {
    fontSize: 12,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  quickAdd: { alignSelf: "center", width: "100%", maxWidth: READING_MAX_WIDTH, flexDirection: "row",
    alignItems: "center", borderWidth: StyleSheet.hairlineWidth, marginBottom: 8 },
  // The ring around the whole field comes from WebThemeStyles, so the bare input draws none.
  quickInput: { flex: 1, minWidth: 0, alignSelf: "stretch", paddingHorizontal: 12, fontSize: 14,
    ...Platform.select({ web: { outlineStyle: "none" } }) },
  quickSchedule: { flexShrink: 1, maxWidth: "40%", alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 4,
    paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  quickScheduleText: { flexShrink: 1, minWidth: 0, fontSize: 12, fontWeight: "600" },
  editorPlaceholder: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 12 },
  editorHint: { fontSize: 14, textAlign: "center" },
  container: {
    flex: 1,
  },
  headerContainer: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  iosHeaderContainer: {
    borderBottomWidth: 0,
    overflow: "visible",
  },
  iosFilterPressable: {
    flexShrink: 1,
    minWidth: 0,
    maxWidth: FILTER_BUTTON_MAX_WIDTH,
  },
  iosViewOptionsPressable: {
    flexShrink: 0,
  },
  iosFilterGlass: {
    maxWidth: "100%",
    borderWidth: 0,
    borderRadius: 22,
  },
  iosViewOptionsGlass: {
    borderWidth: 0,
    borderRadius: 22,
  },
  iosGlassPressed: {
    transform: [{ scale: 0.96 }],
  },
  bottomEdgeScrim: {
    zIndex: 8,
  },
  header: {
    width: "100%",
    // The list sits inside the padded content area, so the header column adds that padding to stay aligned.
    maxWidth: READING_MAX_WIDTH + TASKS_CONTENT_PADDING * 2,
    alignSelf: "center",
    paddingHorizontal: TASKS_CONTENT_PADDING,
    paddingBottom: TASKS_HEADER_BOTTOM_PADDING,
  },
  headerRow: {
    ...(Platform.OS === "ios" ? { minHeight: FILTER_BUTTON_HEIGHT } : { height: FILTER_BUTTON_HEIGHT }),
    flexDirection: "row",
    alignItems: "center",
    gap: TASKS_HEADER_GAP,
  },
  tightHeader: { gap: SPACE.xs, marginHorizontal: -6 },
  headerCopy: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    justifyContent: "center",
  },
  title: {
    fontSize: TASKS_TITLE_SIZE,
    lineHeight: TASKS_TITLE_LINE_HEIGHT,
    fontWeight: "800",
    letterSpacing: 0,
  },
  filterButton: {
    flexShrink: 1,
    minWidth: 0,
    minHeight: FILTER_BUTTON_HEIGHT,
    maxWidth: FILTER_BUTTON_MAX_WIDTH,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingLeft: FILTER_BUTTON_PADDING_LEFT,
    paddingRight: FILTER_BUTTON_PADDING_RIGHT,
    flexDirection: "row",
    alignItems: "center",
    gap: FILTER_BUTTON_CONTENT_GAP,
  },
  compactFilter: {
    width: FILTER_BUTTON_HEIGHT,
    flexShrink: 0,
    paddingLeft: 0,
    paddingRight: 0,
    justifyContent: "center",
  },
  filterIcon: {
    width: FILTER_ICON_SIZE,
    height: FILTER_ICON_SIZE,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  filterLabel: {
    flexShrink: 1,
    minWidth: 0,
    fontSize: 13,
    fontWeight: "800",
  },
  measurementLayer: {
    position: "absolute",
    top: 0,
    left: 0,
    opacity: 0,
    alignItems: "flex-start",
  },
  measurementText: {
    flexShrink: 0,
    alignSelf: "flex-start",
  },
  content: {
    flex: 1,
    paddingHorizontal: TASKS_CONTENT_PADDING,
  },
  listFade: {
    flex: 1,
    minHeight: 0,
  },
  listContent: {
    width: "100%",
    maxWidth: READING_MAX_WIDTH,
    alignSelf: "center",
    paddingTop: 4,
  },
  sectionHeaderWrap: {
    minHeight: 54,
    marginTop: 10,
    marginBottom: 8,
    justifyContent: "center",
  },
  sectionHeader: {
    alignSelf: "stretch",
    minHeight: 50,
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
  },
  sectionAccent: {
    width: 4,
    height: 30,
    borderRadius: 2,
    marginRight: 10,
  },
  sectionTextBlock: {
    flex: 1,
    minWidth: 0,
    paddingRight: 8,
  },
  sectionTitle: {
    flexShrink: 1,
    fontSize: 13,
    lineHeight: 16,
    fontWeight: "900",
    letterSpacing: 0,
    textTransform: "uppercase",
  },
  sectionSubtitle: {
    marginTop: 2,
    fontSize: 12,
    lineHeight: 15,
    fontWeight: "800",
  },
  sectionTrailing: {
    flexShrink: 0,
    alignItems: "flex-end",
    gap: 6,
  },
  sectionProgress: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  sectionProgressBar: {
    width: 48,
  },
  sectionProgressText: {
    fontSize: 12,
    lineHeight: 15,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  sectionWeekPill: {
    minHeight: 24,
    maxWidth: 126,
    borderRadius: 8,
    paddingHorizontal: 8,
    justifyContent: "center",
    flexShrink: 0,
  },
  sectionWeekText: {
    fontSize: 11,
    lineHeight: 13,
    fontWeight: "900",
    letterSpacing: 0,
    textTransform: "uppercase",
  },
  todayMarkerAnchor: {
    height: 1,
  },
  todayMarkerWrap: {
    minHeight: 46,
    marginTop: 10,
    marginBottom: 12,
    flexDirection: "row",
    alignItems: "center",
  },
  todayMarkerLine: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    opacity: 0.8,
  },
  todayMarkerPill: {
    minHeight: 34,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 13,
    marginHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  todayMarkerText: {
    fontSize: 12,
    lineHeight: 15,
    fontWeight: "900",
    letterSpacing: 0,
    textTransform: "uppercase",
  },
  cardFrame: {
    borderRadius: 18,
    marginBottom: TASK_CARD_GAP,
  },
  removedCard: { paddingHorizontal: 14, paddingVertical: 12, borderWidth: StyleSheet.hairlineWidth, gap: 6 },
  removedMeta: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6 },
  removedStatus: { flexDirection: "row", alignItems: "center", gap: 5 },
  card: {
    flexDirection: "row",
    borderRadius: 18,
    ...(Platform.OS === "ios" ? { borderCurve: "continuous" } : null),
    minHeight: TASK_CARD_EXPANDED_MIN_HEIGHT,
    paddingHorizontal: 14,
    paddingVertical: TASK_CARD_EXPANDED_PADDING_VERTICAL,
    marginBottom: Platform.OS === "web" ? 0 : TASK_CARD_GAP,
    overflow: "hidden",
    position: "relative",
    ...Platform.select({
      web: { boxShadow: "0 4px 12px rgba(0,0,0,0.10)" },
      default: {
        shadowColor: "#000",
        shadowOpacity: 0.12,
        shadowRadius: 9,
        shadowOffset: { width: 0, height: 3 },
        elevation: 2,
      },
    }),
  },
  completedCard: {
    minHeight: TASK_CARD_COLLAPSED_MIN_HEIGHT,
    paddingVertical: TASK_CARD_COLLAPSED_PADDING_VERTICAL,
  },
  cardHighlight: {
    ...StyleSheet.absoluteFill,
    borderRadius: 18,
    borderWidth: 1.15,
    zIndex: 4,
  },
  cardIconPattern: {
    ...StyleSheet.absoluteFill,
    zIndex: 1,
  },
  completedCardOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "#000",
    zIndex: 2,
  },
  checkboxButton: {
    width: 44,
    height: 44,
    marginLeft: -5,
    marginRight: 3,
    alignSelf: "flex-start",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 3,
  },
  centeredCheckbox: { alignSelf: "center" },
  checkboxIcon: {
    width: 30,
    height: 30,
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxCheck: { position: "absolute" },
  cardBody: {
    flex: 1,
    zIndex: 3,
    justifyContent: "center",
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    columnGap: 8,
  },
  completedMetaRow: { flexDirection: 'column', alignItems: 'stretch', rowGap: 2 },
  subjectTitleRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
  },
  completedSubjectIcon: {
    width: 24,
    height: 24,
    marginRight: 8,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  subjectName: {
    fontSize: 14,
    fontWeight: "800",
    ...Platform.select({
      web: { textShadow: "0 1px 2px rgba(0,0,0,0.24)" },
      default: {
        textShadowColor: "rgba(0,0,0,0.24)",
        textShadowOffset: { width: 0, height: 1 },
        textShadowRadius: 2,
      },
    }),
  },
  subjectNameSingle: {
    flex: 1,
    minWidth: 0,
    fontSize: 15,
  },
  completedTitle: {
    fontWeight: "700",
    textDecorationLine: "line-through",
  },
  taskContext: { fontSize: 13, fontWeight: "600", marginTop: 2 },
  completedContext: { marginLeft: 32 },
  // The button keeps its 44 px target while only the chip inside is drawn.
  lessonTimeButton: {
    marginLeft: "auto",
    minHeight: 44,
    maxWidth: "55%",
    justifyContent: "center",
  },
  // Lines up with the title after the subject icon.
  completedTimeButton: { alignSelf: "flex-start", marginLeft: 32, minHeight: 24, maxWidth: "100%" },
  lessonTimeChip: {
    minHeight: 26,
    borderRadius: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  lessonTimeIcon: { flexShrink: 0 },
  lessonTimeText: {
    flexShrink: 1,
    fontSize: 12,
    lineHeight: 15,
    fontWeight: "900",
  },
  taskText: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: "700",
    ...Platform.select({
      web: { textShadow: "0 1px 2px rgba(0,0,0,0.22)" },
      default: {
        textShadowColor: "rgba(0,0,0,0.22)",
        textShadowOffset: { width: 0, height: 1 },
        textShadowRadius: 2,
      },
    }),
  },
  cardDetails: {
    overflow: "hidden",
    maxHeight: 220,
  },
  cardDetailsSpacing: { marginTop: TASK_DETAILS_TOP_GAP },
  completedCardDetails: {
    maxHeight: 0,
    marginTop: 0,
  },
  detailsRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8, rowGap: 4, marginTop: 8 },
  deadlineChip: { minHeight: 24, borderRadius: 8, paddingHorizontal: 8, flexDirection: "row", alignItems: "center", gap: 5 },
  // Each target reaches 6 px above and below its chip, so the margins count from the chip.
  linksWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: 8,
    marginTop: 4,
    marginBottom: -6,
  },
  linkTarget: { minHeight: 44, maxWidth: "100%", justifyContent: "center" },
  linkChip: {
    minHeight: 32,
    maxWidth: "100%",
    borderRadius: 10,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  // A docked panel takes its height from a row, so its text scrolls above the footer.
  lessonPreview: { flex: 1, flexDirection: "row" },
  // Takes the same width as the paperclip it replaces, so the chips do not rewrap.
  chipLoader: { marginHorizontal: -3 },
  linkText: {
    maxWidth: 190,
    fontSize: 13,
    fontWeight: "800",
  },
  emptyContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
    paddingBottom: 80,
  },
  emptyIcon: {
    width: 68,
    height: 68,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 18,
  },
  emptyPose: { marginBottom: 12 },
  emptyTitle: {
    fontSize: 20,
    fontWeight: "800",
    textAlign: "center",
    marginBottom: 8,
  },
  emptyDescription: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
  },
});
