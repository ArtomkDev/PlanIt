import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
import tinycolor from "tinycolor2";
import { ArrowCounterClockwise, Bell, CaretDown, CaretLeft, CaretRight, Plus } from "phosphor-react-native";
import { useNavigation } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import themes from "../../../config/themes";
import { useScheduleData } from "../../../context/ScheduleProvider";
import { useKeyBindings } from "../../../context/KeyBindingsContext";
import { useNotificationDrawer } from "../../../context/NotificationDrawerContext";
import { t } from "../../../utils/i18n";
import { triggerHaptic } from "../../../utils/haptics";
import { getScheduleListLabels } from "../../../utils/scheduleDisplay";
import {
  resolveScheduleColor,
  scheduleColorWithAlpha,
} from "../../../utils/scheduleColors";
import useNotifications from "../../../hooks/useNotifications";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";
import useWindowClass from "../../../hooks/useWindowClass";
import ScheduleIcon from "../../../components/ScheduleIcon";
import { PublishedScheduleMark } from "../../../components/schedule/LiveScheduleBadge";
import AppButton from "../../../components/ui/AppButton";
import AppGlass, { AppGlassGroup } from "../../../components/ui/AppGlass";
import AppToolbar from "../../../components/ui/AppToolbar";
import IconButton from "../../../components/ui/IconButton";
import { RADIUS } from "../../../config/uiTokens";
import SchedulePickerSheet from "./SchedulePickerSheet";

const COMPACT_SCHEDULE_BUTTON_SIZE = 44;
const SCHEDULE_ICON_SIZE = 24;
const SCHEDULE_ICON_GAP = 8;
const SCHEDULE_BUTTON_HORIZONTAL_PADDING = 10;
const SCHEDULE_BUTTON_BORDER_WIDTH = 1;
const SCHEDULE_GLASS_TINT_ALPHA = 0.3;
const SCHEDULE_SOLID_TINT_PERCENT = 16;
const DATE_ACTION_BUTTON_SIZE = 38;
const IOS_DATE_ACTION_BUTTON_SIZE = 40;
const DATE_ACTION_GAP = 4;
const IOS_DATE_ACTION_GAP = 8;
const IOS_DATE_TO_ACTIONS_GAP = 10;
const DATE_CARET_WIDTH = 18;
const DATE_ACTIONS_MARGIN = 10;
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
  const { global: globalSettings, schedule, publishedScheduleIds, lang } = useScheduleData();
  const keyBindings = useKeyBindings();
  const { openNotifications, drawerProgress } = useNotificationDrawer();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowClass();
  const [schedulePickerVisible, setSchedulePickerVisible] = useState(false);
  const [importMode, setImportMode] = useState(null);
  const reduceMotion = useReducedMotionPreference();
  const resetIconPress = useRef(new Animated.Value(0)).current;
  const bellPulse = useRef(new Animated.Value(0)).current;
  const seenUnreadIdsRef = useRef(new Set());
  const didLoadNotificationsRef = useRef(false);
  const topRowRef = useRef(null);
  const [topRowWidth, setTopRowWidth] = useState(0);
  // The layout event comes after the turned screen is already drawn, so the schedule name would appear a moment later.
  useLayoutEffect(() => {
    const width = topRowRef.current?.getBoundingClientRect?.().width;
    if (width > 0) setTopRowWidth(Math.floor(width));
  }, [windowWidth, insets.left, insets.right]);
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
  const isIos = Platform.OS === "ios";
  const scheduleButtonColorStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      drawerProgress?.value ?? 0,
      [0, 1],
      [themeColors.backgroundColor2, themeColors.backgroundColor]
    ),
  }));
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

  const { buttonTitle: scheduleName, label: scheduleLabel, published } = getScheduleListLabels(
    schedule, lang, publishedScheduleIds, t("common.schedule", lang),
  );
  const measuredScheduleNameWidth = scheduleNameMeasurement.value === scheduleName
    ? scheduleNameMeasurement.width
    : 0;
  const measuredDateTextWidth = dateTextMeasurement.value === formattedDate
    ? dateTextMeasurement.width
    : 0;
  const dateActionCount = (notificationsEnabled ? 1 : 0) + 1;
  const actionButtonSize = isIos ? IOS_DATE_ACTION_BUTTON_SIZE : DATE_ACTION_BUTTON_SIZE;
  const actionGap = isIos ? IOS_DATE_ACTION_GAP : DATE_ACTION_GAP;
  const dateToActionsGap = isIos ? IOS_DATE_TO_ACTIONS_GAP : DATE_ACTION_GAP;
  const fixedDateActionsWidth = (
    dateActionCount * actionButtonSize
    + Math.max(0, dateActionCount - 1) * actionGap
    + dateToActionsGap
    + DATE_CARET_WIDTH
  );
  const availableScheduleWidth = Math.max(
    COMPACT_SCHEDULE_BUTTON_SIZE,
    topRowWidth
      - DATE_ACTIONS_MARGIN
      - fixedDateActionsWidth
      - measuredDateTextWidth,
  );
  const expandedScheduleWidth = (
    measuredScheduleNameWidth
    + SCHEDULE_ICON_SIZE
    + SCHEDULE_ICON_GAP
    + SCHEDULE_BUTTON_HORIZONTAL_PADDING * 2
    + SCHEDULE_BUTTON_BORDER_WIDTH * 2
  );
  // Show the schedule name only when it fits in full; otherwise fall back to the schedule icon alone.
  const isScheduleCompact = (
    topRowWidth === 0
    || measuredDateTextWidth === 0
    || measuredScheduleNameWidth === 0
    || expandedScheduleWidth > availableScheduleWidth
  );

  const animateResetIcon = (pressed) => {
    if (isToday) return;
    if (reduceMotion) {
      resetIconPress.setValue(0);
      return;
    }
    resetIconPress.stopAnimation();
    Animated.spring(resetIconPress, {
      toValue: pressed ? 1 : 0,
      speed: 32,
      bounciness: pressed ? 0 : 4,
      useNativeDriver: Platform.OS !== "web",
    }).start();
  };

  const resetIconRotate = resetIconPress.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "-32deg"],
  });
  const resetIconScale = resetIconPress.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 0.82],
  });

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
      .filter((notification) => !notification.readAt && notification.source !== "system")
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
        right={(!!viewSwitch || !!onAddLesson || !!editToggle) && (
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

  const ImportScheduleModal = importMode
    ? require("../../../components/modals/ImportScheduleModal").default
    : null;

  return (
    <>
      <View style={[styles.header, isIos && styles.iosHeader, { paddingTop: Math.max(insets.top, 8) + 2 }]}>
        <View
          ref={topRowRef}
          style={styles.topRow}
          onLayout={(event) => setTopRowWidth(Math.floor(event.nativeEvent.layout.width))}
        >
          <ScaleTouchable
            accessibilityRole="button"
            accessibilityLabel={`${t("schedule.header.switch_schedule", lang)}: ${scheduleLabel}`}
            accessibilityHint={t("schedule.header.long_press_hint", lang)}
            onPress={openSchedulePicker}
            onLongPress={() => openScheduleSettings()}
            delayLongPress={450}
            style={[
              styles.scheduleButton,
              {
                backgroundColor: isIos || isScheduleCompact
                  ? "transparent"
                  : themeColors.backgroundColor2,
                borderColor: isIos || isScheduleCompact
                  ? "transparent"
                  : themeColors.borderColor,
                maxWidth: availableScheduleWidth,
              },
              isIos && styles.iosScheduleButtonOuter,
              isScheduleCompact && styles.scheduleButtonCompact,
            ]}
          >
            {isIos ? (
              <AppGlass
                variant="control"
                interactive
                borderRadius={20}
                tintColor={scheduleColorWithAlpha(scheduleColor, SCHEDULE_GLASS_TINT_ALPHA)}
                solidColor={tinycolor
                  .mix(themeColors.backgroundColor2, scheduleColor, SCHEDULE_SOLID_TINT_PERCENT)
                  .toHexString()}
                themeColors={themeColors}
                mode={mode}
                style={isScheduleCompact ? styles.iosCompactScheduleGlass : styles.iosScheduleGlass}
              >
                <ScheduleIcon
                  icon={schedule?.icon}
                  name={scheduleName}
                  size={isScheduleCompact ? 28 : SCHEDULE_ICON_SIZE}
                  iconSize={isScheduleCompact ? 20 : 15}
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
              </AppGlass>
            ) : (
              <>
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
              </>
            )}
            {published && <PublishedScheduleMark themeColors={themeColors} />}
          </ScaleTouchable>

          <View style={[styles.dateActions, isIos && styles.iosDateActions]}>
              <TouchableOpacity
                ref={calendarAnchorRef}
                accessibilityRole="button"
                accessibilityLabel={t("schedule.header.open_calendar", lang)}
                onPress={openCalendar}
                activeOpacity={0.68}
                style={styles.dateButton}
              >
                <View style={styles.dateTitle}>
                  {/* Android never grows a text back after shrinking it to fit, so the date starts over
                      when the schedule name makes room for it. */}
                  <Text
                    key={isScheduleCompact ? "compact" : "full"}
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

              <AppGlassGroup spacing={IOS_DATE_ACTION_GAP} style={[styles.actionGroup, isIos && styles.iosActionGroup]}>
                {notificationsEnabled && (
                  <ScaleTouchable
                    accessibilityRole="button"
                    accessibilityLabel={t("schedule.header.open_notifications", lang)}
                    hitSlop={{ left: 3, right: 3 }}
                    onPress={openNotificationInbox}
                    style={[styles.iconButton, isIos && styles.iosIconButton]}
                  >
                    {isIos ? (
                      <AppGlass
                        variant="control"
                        interactive
                        borderRadius={20}
                        themeColors={themeColors}
                        mode={mode}
                        style={styles.iosActionCapsule}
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
                              styles.iosNotificationDot,
                              {
                                backgroundColor: themeColors.accentColor,
                                borderColor: themeColors.backgroundColor2,
                              },
                            ]}
                          />
                        )}
                      </AppGlass>
                    ) : (
                      <>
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
                      </>
                    )}
                  </ScaleTouchable>
                )}

                <ScaleTouchable
                  accessibilityRole="button"
                  accessibilityLabel={t("common.today", lang)}
                  accessibilityState={{ disabled: isToday }}
                  disabled={isToday}
                  hitSlop={{ left: 3, right: 3 }}
                  onPressIn={() => animateResetIcon(true)}
                  onPressOut={() => animateResetIcon(false)}
                  onPress={() => {
                    animateResetIcon(false);
                    triggerHaptic("success");
                    onTodayPress?.();
                  }}
                  style={[
                    styles.iconButton,
                    isIos && styles.iosIconButton,
                    !isIos && { opacity: isToday ? 0.45 : 1 },
                  ]}
                >
                  {isIos ? (
                    <AppGlass
                      variant="control"
                      interactive={!isToday}
                      borderRadius={20}
                      themeColors={themeColors}
                      mode={mode}
                      style={styles.iosActionCapsule}
                    >
                      <Animated.View
                        style={{
                          opacity: isToday ? 0.42 : 1,
                          transform: [
                            { rotate: resetIconRotate },
                            { scale: resetIconScale },
                          ],
                        }}
                      >
                        <ArrowCounterClockwise
                          size={17}
                          color={
                            isToday ? themeColors.textColor2 : themeColors.accentTextColor
                          }
                          weight="bold"
                        />
                      </Animated.View>
                    </AppGlass>
                  ) : (
                    <Animated.View
                      style={{
                        transform: [
                          { rotate: resetIconRotate },
                          { scale: resetIconScale },
                        ],
                      }}
                    >
                      <ArrowCounterClockwise
                        size={17}
                        color={
                          isToday ? themeColors.textColor2 : themeColors.accentTextColor
                        }
                        weight="bold"
                      />
                    </Animated.View>
                  )}
                </ScaleTouchable>
              </AppGlassGroup>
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
      </View>

      <SchedulePickerSheet
        visible={schedulePickerVisible}
        onClose={() => setSchedulePickerVisible(false)}
        onEditSchedule={openScheduleSettings}
        onAddSchedule={openNewSchedule}
        onImportSchedule={setImportMode}
      />
      {!!ImportScheduleModal && (
        <ImportScheduleModal visible={!!importMode} initialRecognition={importMode === "recognition"}
          onBackToPicker={() => setSchedulePickerVisible(true)}
          onClose={() => setImportMode(null)} />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: 12,
    paddingBottom: 5,
  },
  iosHeader: {
    paddingBottom: 8,
  },
  topRow: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    position: "relative",
  },
  scheduleButton: {
    flexShrink: 0,
    minHeight: 44,
    borderRadius: 14,
    borderWidth: SCHEDULE_BUTTON_BORDER_WIDTH,
    paddingHorizontal: SCHEDULE_BUTTON_HORIZONTAL_PADDING,
    flexDirection: "row",
    alignItems: "center",
    overflow: "hidden",
  },
  iosScheduleButtonOuter: {
    borderWidth: 0,
    paddingHorizontal: 0,
    borderRadius: 22,
    overflow: "visible",
  },
  iosScheduleGlass: {
    minHeight: 40,
    paddingHorizontal: SCHEDULE_BUTTON_HORIZONTAL_PADDING,
    flexDirection: "row",
    alignItems: "center",
  },
  iosCompactScheduleGlass: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  actionGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: DATE_ACTION_GAP,
  },
  iosActionGroup: {
    gap: IOS_DATE_ACTION_GAP,
  },
  iosActionCapsule: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  iosNotificationDot: {
    top: 7,
    right: 7,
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
    marginRight: SCHEDULE_ICON_GAP,
  },
  scheduleName: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: "700",
  },
  dateActions: {
    flex: 1,
    minWidth: 0,
    marginLeft: DATE_ACTIONS_MARGIN,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: DATE_ACTION_GAP,
  },
  iosDateActions: {
    gap: IOS_DATE_TO_ACTIONS_GAP,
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
    flexShrink: 1,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: "800",
    letterSpacing: 0,
    textAlign: "right",
  },
  dateTitle: {
    maxWidth: "100%",
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  iconButton: {
    width: DATE_ACTION_BUTTON_SIZE,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  iosIconButton: {
    width: IOS_DATE_ACTION_BUTTON_SIZE,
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
