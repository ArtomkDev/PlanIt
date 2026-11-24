import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Easing,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import Reanimated, { interpolateColor, useAnimatedStyle } from "react-native-reanimated";
import { Bell, CaretDown, CaretLeft, CaretRight, Plus } from "phosphor-react-native";
import { useNavigation } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import themes from "../../../config/themes";
import { useScheduleData } from "../../../context/ScheduleProvider";
import { useKeyBindings } from "../../../context/KeyBindingsContext";
import { useNotificationDrawer } from "../../../context/NotificationDrawerContext";
import { t } from "../../../utils/i18n";
import { triggerHaptic } from "../../../utils/haptics";
import { getScheduleDisplayName } from "../../../utils/scheduleDisplay";
import { calculateScheduleWeek, normalizeScheduleRepeat } from "../../../utils/scheduleTime";
import {
  resolveScheduleColor,
  scheduleColorWithAlpha,
} from "../../../utils/scheduleColors";
import useNotifications from "../../../hooks/useNotifications";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";
import ScheduleIcon from "../../../components/ScheduleIcon";
import AppButton from "../../../components/ui/AppButton";
import AppToolbar from "../../../components/ui/AppToolbar";
import IconButton from "../../../components/ui/IconButton";
import { RADIUS } from "../../../config/uiTokens";
import SchedulePickerSheet from "./SchedulePickerSheet";

const COMPACT_SCHEDULE_BUTTON_SIZE = 44;
const SCHEDULE_ICON_SIZE = 24;
const SCHEDULE_ICON_GAP = 8;
const SCHEDULE_BUTTON_HORIZONTAL_PADDING = 10;
const SCHEDULE_BUTTON_BORDER_WIDTH = 1;
const DATE_ACTION_BUTTON_SIZE = 44;
const DATE_ACTION_GAP = 6;
const DATE_CARET_WIDTH = 18;
const DATE_ACTIONS_MARGIN = 12;
const MIN_READABLE_DATE_TEXT_WIDTH = 96;
const MIN_DATE_FONT_SCALE = 0.8;

const isSameDay = (left, right) =>
  left.getFullYear() === right.getFullYear() &&
  left.getMonth() === right.getMonth() &&
  left.getDate() === right.getDate();

const AnimatedTouchable = Animated.createAnimatedComponent(TouchableOpacity);

function ScaleTouchable({ style, onPressIn, onPressOut, children, ...props }) {
  const scale = useRef(new Animated.Value(1)).current;
  const reduceMotion = useReducedMotionPreference();

  const animateTo = (value) => {
    if (reduceMotion) {
      scale.setValue(1);
      return;
    }
    Animated.spring(scale, {
      toValue: value,
      speed: 28,
      bounciness: 3,
      useNativeDriver: Platform.OS !== "web",
    }).start();
  };

  return (
    <AnimatedTouchable
      {...props}
      activeOpacity={1}
      onPressIn={(event) => {
        animateTo(0.96);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        animateTo(1);
        onPressOut?.(event);
      }}
      style={[style, { transform: [{ scale }] }]}
    >
      {children}
    </AnimatedTouchable>
  );
}

const STEP_LABELS = {
  day: ["schedule.header.previous_day", "schedule.header.next_day"],
  week: ["schedule.header.previous_week", "schedule.header.next_week"],
  cycle: ["schedule.header.previous_cycle", "schedule.header.next_cycle"],
};

// With side navigation the schedule switcher and notifications live in the sidebar, and every view shares one
// AppToolbar: Today, the arrows, the title, the view switch and New class. The title opens the calendar only when
// the sidebar does not already show one (the caller then passes onTitlePress).
export default function Header({
  currentDate, onTodayPress, onTitlePress, sideNavigation = false, onAddLesson, addLessonLabel = false,
  title, onPrevious, onNext, stepUnit = "week", showsToday, viewSwitch, editToggle, calendarAnchorRef,
}) {
  const { global: globalSettings, schedule, lang } = useScheduleData();
  const keyBindings = useKeyBindings();
  const { openNotifications, drawerProgress } = useNotificationDrawer();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [schedulePickerVisible, setSchedulePickerVisible] = useState(false);
  const reduceMotion = useReducedMotionPreference();
  const bellPulse = useRef(new Animated.Value(0)).current;
  const seenUnreadIdsRef = useRef(new Set());
  const didLoadNotificationsRef = useRef(false);
  const [topRowWidth, setTopRowWidth] = useState(0);
  const [scheduleNameMeasurement, setScheduleNameMeasurement] = useState({
    value: null,
    width: 0,
  });
  const [dateTextMeasurement, setDateTextMeasurement] = useState({
    value: null,
    width: 0,
  });

  const [mode, accent] = globalSettings?.theme || ["light", "blue"];
  const themeColors = themes.getColors(mode, accent);
  const scheduleButtonColorStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      drawerProgress?.value ?? 0,
      [0, 1],
      [themeColors.backgroundColor2, themeColors.backgroundColor]
    ),
  }), [themeColors.backgroundColor, themeColors.backgroundColor2]);
  const scheduleColor = resolveScheduleColor(schedule, themeColors.accentColor);
  const locale = t("locale", lang);
  const isToday = showsToday ?? isSameDay(currentDate, new Date());
  const [previousLabelKey, nextLabelKey] = STEP_LABELS[stepUnit] || STEP_LABELS.week;
  // Schedule reminders reach the notification center without an account, so guests get the bell too.
  const notificationsEnabled = !sideNavigation;
  const {
    notifications,
    unreadCount,
    loading: notificationsLoading,
  } = useNotifications({ enabled: notificationsEnabled });

  const formattedDate = useMemo(() => {
    if (title) return title;
    const value = currentDate.toLocaleDateString(locale, {
      month: "long",
      year: "numeric",
    });
    return value.charAt(0).toUpperCase() + value.slice(1);
  }, [currentDate, locale, title]);

  const scheduleName = schedule
    ? getScheduleDisplayName(schedule, lang, t("common.schedule", lang))
    : t("common.schedule", lang);
  const measuredScheduleNameWidth = scheduleNameMeasurement.value === scheduleName
    ? scheduleNameMeasurement.width
    : 0;
  const measuredDateTextWidth = dateTextMeasurement.value === formattedDate
    ? dateTextMeasurement.width
    : 0;
  // The bell is one button; "Today" is a labelled chip that takes about two and shows only away from today.
  const dateActionCount = (notificationsEnabled ? 1 : 0) + (isToday ? 0 : 2);
  const fixedDateActionsWidth = (
    dateActionCount * DATE_ACTION_BUTTON_SIZE
    + dateActionCount * DATE_ACTION_GAP
    + DATE_CARET_WIDTH
  );
  // The web cannot shrink the date to fit, so there it keeps its full width.
  const reservedDateTextWidth = measuredDateTextWidth === 0 ? MIN_READABLE_DATE_TEXT_WIDTH
    : Platform.OS === "web" ? measuredDateTextWidth
    : Math.min(measuredDateTextWidth, Math.max(MIN_READABLE_DATE_TEXT_WIDTH, measuredDateTextWidth * MIN_DATE_FONT_SCALE));
  const availableScheduleWidth = Math.max(
    COMPACT_SCHEDULE_BUTTON_SIZE,
    topRowWidth
      - DATE_ACTIONS_MARGIN
      - fixedDateActionsWidth
      - reservedDateTextWidth,
  );
  const expandedScheduleWidth = (
    measuredScheduleNameWidth
    + SCHEDULE_ICON_SIZE
    + SCHEDULE_ICON_GAP
    + SCHEDULE_BUTTON_HORIZONTAL_PADDING * 2
    + SCHEDULE_BUTTON_BORDER_WIDTH * 2
  );
  const isScheduleCompact = (
    topRowWidth === 0
    || measuredScheduleNameWidth === 0
    || expandedScheduleWidth > availableScheduleWidth
  );

  const bellIconScale = bellPulse.interpolate({
    inputRange: [0, 0.25, 0.5, 0.75, 1],
    outputRange: [1, 1.18, 1, 1.12, 1],
  });
  const bellRingScale = bellPulse.interpolate({
    inputRange: [0, 0.7, 1],
    outputRange: [0.8, 1.55, 1.8],
  });
  const bellRingOpacity = bellPulse.interpolate({
    inputRange: [0, 0.18, 0.78, 1],
    outputRange: [0, 0.35, 0.16, 0],
  });

  useEffect(() => {
    if (!notificationsEnabled) {
      seenUnreadIdsRef.current = new Set();
      didLoadNotificationsRef.current = false;
      bellPulse.stopAnimation();
      bellPulse.setValue(0);
      return;
    }

    if (notificationsLoading) return;

    const unreadIds = notifications
      .filter((notification) => !notification.readAt)
      .map((notification) => notification.id);

    if (!didLoadNotificationsRef.current) {
      seenUnreadIdsRef.current = new Set(unreadIds);
      didLoadNotificationsRef.current = true;
      return;
    }

    const hasNewUnread = unreadIds.some((id) => !seenUnreadIdsRef.current.has(id));
    seenUnreadIdsRef.current = new Set(unreadIds);

    if (hasNewUnread) {
      triggerHaptic("notification", { key: "new-unread-notification" });
      bellPulse.stopAnimation();
      bellPulse.setValue(0);
      if (reduceMotion) {
        return;
      }
      Animated.timing(bellPulse, {
        toValue: 1,
        duration: 640,
        easing: Easing.out(Easing.quad),
        useNativeDriver: Platform.OS !== "web",
      }).start(() => bellPulse.setValue(0));
    }
  }, [bellPulse, notifications, notificationsEnabled, notificationsLoading, reduceMotion]);

  const openScheduleSettings = (scheduleId = schedule?.id) => {
    if (!scheduleId) return;
    triggerHaptic("longPress");
    setSchedulePickerVisible(false);
    navigation.navigate("SettingsTab", {
      screen: "ScheduleEditorScreen",
      initial: false,
      params: { scheduleId },
    });
  };

  const openNewSchedule = () => {
    triggerHaptic("open");
    setSchedulePickerVisible(false);
    navigation.navigate("SettingsTab", {
      screen: "ScheduleEditorScreen",
      initial: false,
      params: { isNew: true },
    });
  };

  const openNotificationInbox = () => {
    if (!notificationsEnabled) return;
    openNotifications();
  };

  const openSchedulePicker = () => {
    triggerHaptic("open");
    setSchedulePickerVisible(true);
  };

  const openCalendar = () => {
    triggerHaptic("open");
    onTitlePress?.();
  };

  if (sideNavigation) {
    const newLessonLabel = t("schedule.lesson_editor.new_lesson", lang);
    return (
      <AppToolbar
        themeColors={themeColors}
        topInset={insets.top}
        left={(
          <>
            <AppButton
              label={t("common.today", lang)}
              variant="secondary"
              themeColors={themeColors}
              disabled={isToday}
              haptic="success"
              shortcut={keyBindings.today}
              onPress={onTodayPress}
              style={styles.toolbarControl}
            />
            {!!onPrevious && (
              <IconButton icon={CaretLeft} iconSize={18} iconWeight="bold" themeColors={themeColors}
                accessibilityLabel={t(previousLabelKey, lang)} shortcut={keyBindings.previous} onPress={onPrevious} />
            )}
            {!!onNext && (
              <IconButton icon={CaretRight} iconSize={18} iconWeight="bold" themeColors={themeColors}
                accessibilityLabel={t(nextLabelKey, lang)} shortcut={keyBindings.next} onPress={onNext} />
            )}
          </>
        )}
        title={formattedDate}
        onTitlePress={onTitlePress ? openCalendar : undefined}
        titleRef={calendarAnchorRef}
        titleAccessibilityLabel={`${formattedDate}. ${t("schedule.header.open_calendar", lang)}`}
        right={(!!viewSwitch || !!onAddLesson) && (
          <>
            {editToggle}
            {viewSwitch}
            {!!onAddLesson && (addLessonLabel ? (
              <AppButton label={newLessonLabel} icon={Plus} themeColors={themeColors} shortcut={keyBindings.newClass} onPress={onAddLesson}
                style={styles.toolbarControl} />
            ) : (
              <IconButton icon={Plus} iconWeight="bold" themeColors={themeColors} accessibilityLabel={newLessonLabel}
                shortcut={keyBindings.newClass} onPress={onAddLesson} iconColor={themeColors.textOnAccent}
                style={{ backgroundColor: themeColors.accentColor }} />
            ))}
          </>
        )}
      />
    );
  }

  return (
    <>
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 8) + 2 }]}>
        <View
          style={styles.topRow}
          onLayout={(event) => {
            const nextWidth = Math.round(event.nativeEvent.layout.width);
            setTopRowWidth((currentWidth) => (
              currentWidth === nextWidth ? currentWidth : nextWidth
            ));
          }}
        >
          <ScaleTouchable
            accessibilityRole="button"
            accessibilityLabel={`${t("schedule.header.switch_schedule", lang)}: ${scheduleName}`}
            accessibilityHint={t("schedule.header.long_press_hint", lang)}
            onPress={openSchedulePicker}
            onLongPress={() => openScheduleSettings()}
            delayLongPress={450}
            style={[
              styles.scheduleButton,
              {
                backgroundColor: isScheduleCompact
                  ? "transparent"
                  : themeColors.backgroundColor2,
                borderColor: isScheduleCompact
                  ? "transparent"
                  : themeColors.borderColor,
                maxWidth: availableScheduleWidth,
              },
              isScheduleCompact && styles.scheduleButtonCompact,
            ]}
          >
            {!isScheduleCompact && (
              <Reanimated.View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  scheduleButtonColorStyle,
                ]}
              />
            )}
            <ScheduleIcon
              icon={schedule?.icon}
              name={scheduleName}
              size={isScheduleCompact ? COMPACT_SCHEDULE_BUTTON_SIZE : SCHEDULE_ICON_SIZE}
              iconSize={isScheduleCompact ? 26 : 15}
              backgroundColor={scheduleColorWithAlpha(scheduleColor, 0.16)}
              color={scheduleColor}
              style={!isScheduleCompact ? styles.scheduleIcon : undefined}
            />
            {!isScheduleCompact && (
              <Text
                numberOfLines={1}
                style={[styles.scheduleName, { color: themeColors.textColor }]}
              >
                {scheduleName}
              </Text>
            )}
          </ScaleTouchable>

          <View style={styles.dateActions}>
              <TouchableOpacity
                ref={calendarAnchorRef}
                accessibilityRole="button"
                accessibilityLabel={t("schedule.header.open_calendar", lang)}
                onPress={openCalendar}
                activeOpacity={0.68}
                style={styles.dateButton}
              >
                <View style={styles.dateTitle}>
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={MIN_DATE_FONT_SCALE}
                    style={[styles.dateText, { color: themeColors.textColor }]}
                  >
                    {formattedDate}
                  </Text>
                  <CaretDown size={14} color={themeColors.accentTextColor} weight="bold" />
                </View>
              </TouchableOpacity>

              {notificationsEnabled && (
                <ScaleTouchable
                  accessibilityRole="button"
                  accessibilityLabel={t("schedule.header.open_notifications", lang)}
                  onPress={openNotificationInbox}
                  style={styles.iconButton}
                >
                  <Animated.View
                    pointerEvents="none"
                    style={[
                      styles.notificationRing,
                      {
                        borderColor: themeColors.accentColor,
                        opacity: bellRingOpacity,
                        transform: [{ scale: bellRingScale }],
                      },
                    ]}
                  />
                  <Animated.View style={{ transform: [{ scale: bellIconScale }] }}>
                    <Bell
                      size={17}
                      color={themeColors.accentTextColor}
                      weight={unreadCount > 0 ? "fill" : "bold"}
                    />
                  </Animated.View>
                  {unreadCount > 0 && (
                    <View
                      style={[
                        styles.notificationDot,
                        {
                          backgroundColor: themeColors.accentColor,
                          borderColor: themeColors.backgroundColor,
                        },
                      ]}
                    />
                  )}
                </ScaleTouchable>
              )}

              {!isToday && (
                <ScaleTouchable
                  accessibilityRole="button"
                  accessibilityLabel={t("common.today", lang)}
                  onPress={() => {
                    triggerHaptic("success");
                    onTodayPress?.();
                  }}
                  style={[styles.todayChip, { backgroundColor: themeColors.accentColor + "1F" }]}
                >
                  <Text numberOfLines={1} style={[styles.todayText, { color: themeColors.accentTextColor }]}>
                    {t("common.today", lang)}
                  </Text>
                </ScaleTouchable>
              )}
          </View>

          <View
            pointerEvents="none"
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={styles.measurementLayer}
          >
            <Text
              key={`schedule-name-measurement:${scheduleName}`}
              numberOfLines={1}
              onLayout={(event) => {
                const nextWidth = Math.ceil(event.nativeEvent.layout.width);
                setScheduleNameMeasurement((currentMeasurement) => (
                  currentMeasurement.value === scheduleName
                  && currentMeasurement.width === nextWidth
                    ? currentMeasurement
                    : { value: scheduleName, width: nextWidth }
                ));
              }}
              style={[styles.scheduleName, styles.measurementText]}
            >
              {scheduleName}
            </Text>
            <Text
              key={`date-text-measurement:${formattedDate}`}
              numberOfLines={1}
              onLayout={(event) => {
                const nextWidth = Math.ceil(event.nativeEvent.layout.width);
                setDateTextMeasurement((currentMeasurement) => (
                  currentMeasurement.value === formattedDate
                  && currentMeasurement.width === nextWidth
                    ? currentMeasurement
                    : { value: formattedDate, width: nextWidth }
                ));
              }}
              style={[styles.dateText, styles.measurementText]}
            >
              {formattedDate}
            </Text>
          </View>
        </View>
        <View style={styles.scheduleContext}>
          {/* The name shows here only when the schedule button above has room for its icon alone. */}
          <Text numberOfLines={1} style={[styles.scheduleContextName, { color: themeColors.textColor2 }]}>{isScheduleCompact ? scheduleName : ''}</Text>
          {normalizeScheduleRepeat(schedule?.repeat) > 1 && (
            <Text style={{ color: themeColors.textColor2, fontSize: 12 }}>{t('schedule.header.cycle_week', lang, {
              week: calculateScheduleWeek(schedule, currentDate), total: normalizeScheduleRepeat(schedule?.repeat),
            })}</Text>
          )}
        </View>
      </View>

      <SchedulePickerSheet
        visible={schedulePickerVisible}
        onClose={() => setSchedulePickerVisible(false)}
        onEditSchedule={openScheduleSettings}
        onAddSchedule={openNewSchedule}
      />
    </>
  );
}

const styles = StyleSheet.create({
  scheduleContext: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 2, minHeight: 20 },
  scheduleContextName: { flex: 1, minWidth: 0, fontSize: 12 },
  header: {
    paddingHorizontal: 12,
    paddingBottom: 5,
  },
  topRow: {
    minHeight: 32,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    position: "relative",
  },
  scheduleButton: {
    flexShrink: 0,
    minHeight: 44,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    overflow: "hidden",
  },
  scheduleButtonCompact: {
    width: COMPACT_SCHEDULE_BUTTON_SIZE,
    height: COMPACT_SCHEDULE_BUTTON_SIZE,
    borderRadius: 15,
    borderWidth: 0,
    paddingHorizontal: 0,
    justifyContent: "center",
  },
  scheduleIcon: {
    marginRight: 8,
  },
  scheduleName: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: "700",
  },
  dateActions: {
    flex: 1,
    minWidth: 0,
    marginLeft: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 6,
  },
  // The wide toolbar keeps every control at the same corner radius.
  toolbarControl: {
    borderRadius: RADIUS.control,
  },
  dateButton: {
    flexShrink: 1,
    minWidth: 0,
    minHeight: 44,
    justifyContent: "center",
    alignItems: "flex-end",
  },
  dateText: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: "800",
    letterSpacing: 0,
    textAlign: "right",
  },
  dateTitle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  todayChip: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  todayText: {
    fontSize: 13,
    fontWeight: "700",
  },
  iconButton: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  notificationRing: {
    position: "absolute",
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1.5,
  },
  notificationDot: {
    position: "absolute",
    top: 5,
    right: 5,
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.5,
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
});
