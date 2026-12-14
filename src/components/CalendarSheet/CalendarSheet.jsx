import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
  PanResponder,
  Animated,
  Platform,
} from "react-native";
import { CaretDown, CaretLeft, CaretRight, CaretUp } from "phosphor-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import BottomSheet, { SheetScrollView } from "../ui/BottomSheet";
import CloseButton from "../ui/CloseButton";
import IconButton from "../ui/IconButton";
import AppButton from "../ui/AppButton";
import { getFittedSheetSnapPoints, getSafeBottomPadding, SHEET_HANDLE_HEIGHT } from "../../config/layoutMetrics";
import useAppTheme from "../../hooks/useAppTheme";
import { CONTROL_HEIGHT, RADIUS, SURFACE } from "../../config/uiTokens";
import { useScheduleData } from "../../context/ScheduleProvider";
import { useBottomSheetPresentation } from "../../context/BottomSheetPresentationContext";
import { triggerHaptic } from "../../utils/haptics";
import { t } from "../../utils/i18n";
import { getScheduleDayLessons } from "../../utils/scheduleTime";
import useReducedMotionPreference from "../../hooks/useReducedMotionPreference";
import CalendarGrid, { CALENDAR_GRID_HEIGHT } from "./CalendarGrid";
import { useCalendarLogic } from "./useCalendarLogic";

const HEADER_HEIGHT = 52;
const FOOTER_GAP = 12;
const FOOTER_HEIGHT = CONTROL_HEIGHT.lg;
const MONTH_KEYS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export default function CalendarSheet(props) {
  const isActive = Boolean(props.visible || props.embedded);
  const [stayMounted, setStayMounted] = useState(isActive);

  useEffect(() => {
    if (isActive) {
      setStayMounted(true);
      return undefined;
    }
    const timer = setTimeout(() => setStayMounted(false), 320);
    return () => clearTimeout(timer);
  }, [isActive]);

  if (!isActive && !stayMounted) return null;
  return <CalendarSheetContent {...props} />;
}

// Month on top, days in the middle, and the controls a thumb reaches most at the bottom:
// previous, today (or skip), next. A swipe across the days turns the month too.
function CalendarSheetContent({
  visible,
  onClose,
  onSkip,
  skipLabel,
  onDateSelect,
  currentDate,
  customSchedule,
  embedded = false,
  anchorRef,
}) {
  const { schedule: activeSchedule, lang } = useScheduleData();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { usesDialogs } = useBottomSheetPresentation();
  const popover = !embedded && usesDialogs && !!anchorRef;
  const [isMonthPickerOpen, setIsMonthPickerOpen] = useState(false);

  const { colors: themeColors } = useAppTheme();
  const reduceMotion = useReducedMotionPreference();
  const effectiveSchedule = customSchedule || activeSchedule;

  const {
    viewDate,
    calendarDays,
    weekDayNames,
    nextMonth,
    prevMonth,
    getWeekNumber,
    setMonth,
    setYear,
    showDate,
  } = useCalendarLogic(currentDate, effectiveSchedule);

  useEffect(() => {
    if (visible) setIsMonthPickerOpen(false);
  }, [visible]);

  const hasClassesOn = useCallback(
    (date) => getScheduleDayLessons(effectiveSchedule, date).some(Boolean),
    [effectiveSchedule]
  );

  const slideOpacity = useRef(new Animated.Value(1)).current;
  const slideTranslateX = useRef(new Animated.Value(0)).current;
  const isAnimating = useRef(false);

  useEffect(() => {
    if (!isAnimating.current) return;
    if (reduceMotion) {
      slideOpacity.setValue(1);
      slideTranslateX.setValue(0);
      isAnimating.current = false;
      return;
    }
    requestAnimationFrame(() => {
      Animated.parallel([
        Animated.timing(slideOpacity, {
          toValue: 1,
          duration: 150,
          useNativeDriver: Platform.OS !== "web",
        }),
        Animated.spring(slideTranslateX, {
          toValue: 0,
          speed: 24,
          bounciness: 4,
          useNativeDriver: Platform.OS !== "web",
        }),
      ]).start(() => {
        isAnimating.current = false;
      });
    });
  }, [reduceMotion, slideOpacity, slideTranslateX, viewDate]);

  const today = useMemo(() => new Date(), []);
  const isTodaySelected =
    currentDate.getFullYear() === today.getFullYear() &&
    currentDate.getMonth() === today.getMonth() &&
    currentDate.getDate() === today.getDate();
  const isShowingTodayMonth =
    viewDate.getFullYear() === today.getFullYear() && viewDate.getMonth() === today.getMonth();

  const monthNames = useMemo(() => MONTH_KEYS.map((key) => t(`common.months.${key}`, lang)), [lang]);
  const title = isMonthPickerOpen
    ? String(viewDate.getFullYear())
    : `${monthNames[viewDate.getMonth()]} ${viewDate.getFullYear()}`;

  const selectDate = useCallback((date) => {
    triggerHaptic("success");
    onDateSelect(date);
    onClose();
  }, [onDateSelect, onClose]);

  const goToToday = useCallback(() => {
    if (!isTodaySelected) {
      selectDate(new Date());
      return;
    }
    triggerHaptic("selection");
    setIsMonthPickerOpen(false);
    showDate(today);
  }, [isTodaySelected, selectDate, showDate, today]);

  const closeSheet = useCallback(() => {
    triggerHaptic("sheetClose");
    onClose();
  }, [onClose]);

  const skipDate = useCallback(() => {
    triggerHaptic("selection");
    onSkip?.();
    onClose();
  }, [onSkip, onClose]);

  const changeMonth = useCallback((direction) => {
    if (isAnimating.current) return;
    triggerHaptic("swipe");

    if (reduceMotion) {
      if (direction === 1) nextMonth();
      else prevMonth();
      return;
    }

    isAnimating.current = true;
    Animated.parallel([
      Animated.timing(slideOpacity, {
        toValue: 0,
        duration: 120,
        useNativeDriver: Platform.OS !== "web",
      }),
      Animated.timing(slideTranslateX, {
        toValue: direction * -35,
        duration: 150,
        useNativeDriver: Platform.OS !== "web",
      }),
    ]).start(() => {
      slideTranslateX.setValue(direction * 35);
      if (direction === 1) nextMonth();
      else prevMonth();
    });
  }, [nextMonth, prevMonth, reduceMotion, slideOpacity, slideTranslateX]);

  const step = useCallback((direction) => {
    if (isMonthPickerOpen) {
      triggerHaptic("selection");
      setYear(viewDate.getFullYear() + direction);
      return;
    }
    changeMonth(direction);
  }, [changeMonth, isMonthPickerOpen, setYear, viewDate]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (evt, gestureState) =>
          Math.abs(gestureState.dx) > 15 && Math.abs(gestureState.dx) > Math.abs(gestureState.dy),
        onPanResponderRelease: (evt, gestureState) => {
          if (gestureState.dx > 40) changeMonth(-1);
          else if (gestureState.dx < -40) changeMonth(1);
        },
      }),
    [changeMonth]
  );

  const bottomPadding = embedded || popover ? 0 : getSafeBottomPadding(insets.bottom, 16, 12);
  const contentHeight = HEADER_HEIGHT + CALENDAR_GRID_HEIGHT + FOOTER_GAP + FOOTER_HEIGHT;
  const phoneSizing = useMemo(() => getFittedSheetSnapPoints({
    contentHeight: SHEET_HANDLE_HEIGHT + contentHeight + bottomPadding,
    windowHeight: height,
    topInset: insets.top,
    minHeight: 360,
    initialMaxRatio: 1,
  }), [bottomPadding, contentHeight, height, insets.top]);
  const snapPoints = useMemo(
    () => (popover ? [Math.min(height * 0.58, 450), Math.min(height * 0.82, 640)] : phoneSizing.snapPoints),
    [height, phoneSizing.snapPoints, popover]
  );
  const initialSnapIndex = popover ? 1 : phoneSizing.initialSnapIndex;
  const CalendarBody = embedded ? View : SheetScrollView;

  const stepButton = (direction) => (
    <IconButton
      icon={direction < 0 ? CaretLeft : CaretRight}
      iconSize={20}
      iconWeight="bold"
      variant="glass"
      size={FOOTER_HEIGHT}
      themeColors={themeColors}
      accessibilityLabel={t(
        isMonthPickerOpen
          ? direction < 0 ? "schedule.calendar.previous_year" : "schedule.calendar.next_year"
          : direction < 0 ? "schedule.calendar.previous_month" : "schedule.calendar.next_month",
        lang
      )}
      onPress={() => step(direction)}
      style={styles.stepButton}
    />
  );

  const content = (
    <>
      <View style={[styles.header, popover && styles.popoverHeader, Platform.OS === "ios" && !embedded && !popover && styles.iosHeader]}>
        {embedded && (
          <IconButton
            icon={CaretLeft}
            iconSize={20}
            iconWeight="bold"
            themeColors={themeColors}
            accessibilityLabel={t("common.back", lang)}
            onPress={closeSheet}
          />
        )}

        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityState={{ expanded: isMonthPickerOpen }} aria-expanded={isMonthPickerOpen}
          onPress={() => {
            triggerHaptic(isMonthPickerOpen ? "sheetClose" : "open");
            setIsMonthPickerOpen((value) => !value);
          }}
          activeOpacity={0.7}
          style={[
            styles.titleButton,
            popover && styles.titleButtonFlush,
            !embedded && !popover && { backgroundColor: themeColors.backgroundColor3 },
            isMonthPickerOpen && { backgroundColor: themeColors.accentColorLight },
          ]}
        >
          <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.title, { color: themeColors.textColor }]}>
            {title}
          </Text>
          {isMonthPickerOpen ? (
            <CaretUp size={16} color={themeColors.accentTextColor} weight="bold" />
          ) : (
            <CaretDown size={16} color={themeColors.accentTextColor} weight="bold" />
          )}
        </TouchableOpacity>

        {!embedded && !popover && (
          <CloseButton
            variant="glass"
            size={CONTROL_HEIGHT.md}
            themeColors={themeColors}
            accessibilityLabel={t("common.close", lang)}
            onPress={closeSheet}
            style={styles.closeButton}
          />
        )}
      </View>

      <CalendarBody {...(!embedded ? { showsVerticalScrollIndicator: false } : null)}>
        <View style={styles.body}>
          {isMonthPickerOpen ? (
            <View style={styles.monthsGrid}>
              {monthNames.map((name, index) => {
                const isSelected = index === viewDate.getMonth();
                const isCurrent = index === today.getMonth() && viewDate.getFullYear() === today.getFullYear();
                return (
                  <TouchableOpacity
                    key={name}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }} aria-selected={isSelected}
                    accessibilityLabel={`${name} ${viewDate.getFullYear()}`}
                    onPress={() => {
                      triggerHaptic(isSelected ? "selection" : "success");
                      setMonth(index);
                      setIsMonthPickerOpen(false);
                    }}
                    activeOpacity={0.72}
                    style={[
                      styles.monthItem,
                      {
                        backgroundColor: isSelected ? themeColors.accentColor : themeColors.backgroundColor3,
                      },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      style={[
                        styles.monthItemText,
                        {
                          color: isSelected
                            ? themeColors.textOnAccent
                            : isCurrent ? themeColors.accentTextColor : themeColors.textColor,
                        },
                      ]}
                    >
                      {name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          ) : (
            <Animated.View
              style={{ opacity: slideOpacity, transform: [{ translateX: slideTranslateX }] }}
              {...panResponder.panHandlers}
            >
              <CalendarGrid
                days={calendarDays}
                weekDayNames={weekDayNames}
                getWeekNumber={getWeekNumber}
                hasClassesOn={hasClassesOn}
                currentSelectedDate={currentDate}
                weekLabel={t("schedule.calendar.week_short", lang)}
                onSelectDate={selectDate}
              />
            </Animated.View>
          )}
        </View>
      </CalendarBody>

      <View style={[styles.footer, { marginBottom: bottomPadding }]}>
        {stepButton(-1)}
        <AppButton
          label={onSkip ? skipLabel || t("common.skip", lang) : t("common.today", lang)}
          themeColors={themeColors}
          variant="secondary"
          size="lg"
          disabled={!onSkip && isTodaySelected && isShowingTodayMonth && !isMonthPickerOpen}
          onPress={onSkip ? skipDate : goToToday}
          style={styles.footerAction}
        />
        {stepButton(1)}
      </View>
    </>
  );

  if (embedded) return visible ? <View style={styles.sheetContent}>{content}</View> : null;
  return (
    <BottomSheet visible={visible} onClose={onClose} snapPoints={snapPoints} initialSnapIndex={initialSnapIndex} maxWidth={520}
      anchorRef={anchorRef} popoverWidth={SURFACE.popoverWidth.lg}
      backgroundColor={themeColors.backgroundColor2} handleColor={themeColors.textColor3}
      accessibilityLabel={t("schedule.calendar.title", lang)} closeAccessibilityLabel={t("common.close", lang)}
      testID="calendar-sheet" contentStyle={popover ? styles.popoverContent : styles.sheetContent}>
      {content}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  popoverContent: { padding: 10, flexBasis: "auto", flexShrink: 1, minHeight: 0 },
  sheetContent: { width: "100%", maxWidth: 552, alignSelf: "center", paddingHorizontal: 16 },
  header: {
    height: HEADER_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  popoverHeader: { height: CONTROL_HEIGHT.md },
  titleButton: {
    flexShrink: 1,
    minHeight: CONTROL_HEIGHT.md,
    borderRadius: RADIUS.button,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  // Lines the month name up with the first column instead of the button's padding.
  titleButtonFlush: { marginLeft: -10 },
  title: {
    flexShrink: 1,
    fontSize: 20,
    fontWeight: "800",
    letterSpacing: 0,
  },
  iosHeader: { flexDirection: "row-reverse", justifyContent: "flex-end", gap: 12 },
  closeButton: { marginLeft: Platform.OS === "ios" ? 0 : "auto" },
  body: { height: CALENDAR_GRID_HEIGHT, justifyContent: "center" },
  monthsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  monthItem: {
    flexBasis: "30%",
    flexGrow: 1,
    height: 68,
    borderRadius: RADIUS.card,
    paddingHorizontal: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  monthItemText: {
    fontSize: 15,
    fontWeight: "700",
  },
  footer: {
    height: FOOTER_HEIGHT,
    marginTop: FOOTER_GAP,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  stepButton: { borderRadius: RADIUS.button },
  footerAction: { flex: 1, borderRadius: RADIUS.button },
});
