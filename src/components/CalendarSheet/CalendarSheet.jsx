import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
  PanResponder,
  Animated,
} from "react-native";
import {
  ArrowCounterClockwise,
  CaretDown,
  CaretLeft,
  CaretRight,
  CaretUp,
} from "phosphor-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import BottomSheet, { SheetScrollView } from "../ui/BottomSheet";
import CloseButton from "../ui/CloseButton";
import IconButton from "../ui/IconButton";
import themes from "../../config/themes";
import { CONTROL_HEIGHT, SURFACE } from "../../config/uiTokens";
import { useScheduleData } from "../../context/ScheduleProvider";
import { useBottomSheetPresentation } from "../../context/BottomSheetPresentationContext";
import { triggerHaptic } from "../../utils/haptics";
import { t } from "../../utils/i18n";
import useReducedMotionPreference from "../../hooks/useReducedMotionPreference";
import CalendarGrid from "./CalendarGrid";
import { useCalendarLogic } from "./useCalendarLogic";

export default function CalendarSheet({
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
  const { global, schedule: activeSchedule, lang } = useScheduleData();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { usesDialogs } = useBottomSheetPresentation();
  const popover = !embedded && usesDialogs && !!anchorRef;
  const [isMonthPickerOpen, setIsMonthPickerOpen] = useState(false);

  const [mode, accent] = global?.theme || ["light", "blue"];
  const themeColors = themes.getColors(mode, accent);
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
  } = useCalendarLogic(currentDate, effectiveSchedule);

  useEffect(() => {
    if (visible) setIsMonthPickerOpen(false);
  }, [visible]);

  const slideOpacity = useRef(new Animated.Value(1)).current;
  const slideTranslateX = useRef(new Animated.Value(0)).current;
  const isAnimating = useRef(false);

  useEffect(() => {
    if (isAnimating.current) {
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
            useNativeDriver: true,
          }),
          Animated.spring(slideTranslateX, {
            toValue: 0,
            speed: 24,
            bounciness: 4,
            useNativeDriver: true,
          }),
        ]).start(() => {
          isAnimating.current = false;
        });
      });
    }
  }, [reduceMotion, slideOpacity, slideTranslateX, viewDate]);

  const isTodaySelected = useMemo(() => {
    const today = new Date();
    return (
      currentDate.getFullYear() === today.getFullYear() &&
      currentDate.getMonth() === today.getMonth() &&
      currentDate.getDate() === today.getDate()
    );
  }, [currentDate]);

  const monthNames = useMemo(
    () => [
      t("common.months.jan", lang),
      t("common.months.feb", lang),
      t("common.months.mar", lang),
      t("common.months.apr", lang),
      t("common.months.may", lang),
      t("common.months.jun", lang),
      t("common.months.jul", lang),
      t("common.months.aug", lang),
      t("common.months.sep", lang),
      t("common.months.oct", lang),
      t("common.months.nov", lang),
      t("common.months.dec", lang),
    ],
    [lang]
  );

  const selectedDateLabel = useMemo(
    () =>
      currentDate.toLocaleDateString(t("locale", lang), {
        weekday: "long",
        day: "numeric",
        month: "long",
      }),
    [currentDate, lang]
  );

  const selectDate = (date) => {
    triggerHaptic("success");
    onDateSelect(date);
    onClose();
  };

  const selectToday = () => selectDate(new Date());

  const closeSheet = () => {
    triggerHaptic("sheetClose");
    onClose();
  };

  const skipDate = () => {
    triggerHaptic("selection");
    onSkip?.();
    onClose();
  };

  const handleAnimatedMonthChange = (direction) => {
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
        useNativeDriver: true,
      }),
      Animated.timing(slideTranslateX, {
        toValue: direction * -35,
        duration: 150,
        useNativeDriver: true,
      }),
    ]).start(() => {
      slideTranslateX.setValue(direction * 35);
      if (direction === 1) nextMonth();
      else prevMonth();
    });
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (evt, gestureState) => {
          return (
            Math.abs(gestureState.dx) > 15 &&
            Math.abs(gestureState.dx) > Math.abs(gestureState.dy)
          );
        },
        onPanResponderRelease: (evt, gestureState) => {
          if (gestureState.dx > 40) {
            handleAnimatedMonthChange(-1);
          } else if (gestureState.dx < -40) {
            handleAnimatedMonthChange(1);
          }
        },
      }),
    [handleAnimatedMonthChange]
  );

  const snapPoints = [Math.min(height * 0.58, 450), Math.min(height * 0.82, 640)];
  const dateActionLabel = onSkip ? skipLabel || t("common.skip", lang) : t("common.today", lang);
  const dateActionDisabled = !onSkip && isTodaySelected;
  const dateActionColor = dateActionDisabled ? themeColors.textColor3 : themeColors.accentTextColor;
  const dateAction = (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={dateActionLabel}
      accessibilityState={onSkip ? undefined : { disabled: dateActionDisabled }}
      disabled={dateActionDisabled}
      onPress={onSkip ? skipDate : selectToday}
      activeOpacity={0.7}
      style={[
        styles.todayButton,
        !popover && { backgroundColor: dateActionDisabled ? themeColors.backgroundColor3 : themeColors.accentColorLight },
      ]}
    >
      {!onSkip && !popover && <ArrowCounterClockwise size={17} color={dateActionColor} weight="bold" />}
      <Text style={[styles.todayText, { color: dateActionColor }]}>{dateActionLabel}</Text>
    </TouchableOpacity>
  );
  const CalendarBody = popover ? SheetScrollView : View;

  const content = (
    <>
      {!popover && <View style={styles.sheetHeader}>
        {embedded ? (
          <IconButton
            icon={CaretLeft}
            iconSize={20}
            iconWeight="bold"
            themeColors={themeColors}
            accessibilityLabel={t("common.back", lang)}
            onPress={closeSheet}
          />
        ) : (
          <CloseButton
            themeColors={themeColors}
            accessibilityLabel={t("common.close", lang)}
            onPress={closeSheet}
          />
        )}

        <View style={styles.headerCopy}>
          <Text style={[styles.sheetTitle, { color: themeColors.textColor }]}>
            {t("schedule.calendar.title", lang)}
          </Text>
          <Text
            numberOfLines={1}
            style={[styles.selectedDate, { color: themeColors.textColor2 }]}
          >
            {selectedDateLabel}
          </Text>
        </View>

        {dateAction}
      </View>}

      <View style={[styles.monthNavigation, popover && styles.popoverMonthNavigation]}>
        <IconButton
          icon={CaretLeft}
          iconSize={20}
          iconWeight="bold"
          iconColor={themeColors.textColor}
          themeColors={themeColors}
          accessibilityLabel={t("schedule.calendar.previous_month", lang)}
          onPress={() => handleAnimatedMonthChange(-1)}
          style={{ backgroundColor: themeColors.backgroundColor4 }}
        />

        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={monthNames[viewDate.getMonth()] + " " + viewDate.getFullYear()}
          accessibilityState={{ expanded: isMonthPickerOpen }} aria-expanded={isMonthPickerOpen}
          onPress={() => {
            triggerHaptic(isMonthPickerOpen ? "sheetClose" : "open");
            setIsMonthPickerOpen((value) => !value);
          }}
          activeOpacity={0.7}
          style={[
            styles.monthTitleButton,
            {
              backgroundColor: isMonthPickerOpen
                ? themeColors.accentColorLight
                : "transparent",
            },
          ]}
        >
          <Text style={[styles.monthTitle, { color: themeColors.textColor }]}>
            {monthNames[viewDate.getMonth()]} {viewDate.getFullYear()}
          </Text>
          {isMonthPickerOpen ? (
            <CaretUp size={17} color={themeColors.accentTextColor} weight="bold" />
          ) : (
            <CaretDown size={17} color={themeColors.accentTextColor} weight="bold" />
          )}
        </TouchableOpacity>

        <IconButton
          icon={CaretRight}
          iconSize={20}
          iconWeight="bold"
          iconColor={themeColors.textColor}
          themeColors={themeColors}
          accessibilityLabel={t("schedule.calendar.next_month", lang)}
          onPress={() => handleAnimatedMonthChange(1)}
          style={{ backgroundColor: themeColors.backgroundColor4 }}
        />
        {popover && dateAction}
      </View>

      <CalendarBody style={popover ? styles.popoverBody : styles.content}>
        {isMonthPickerOpen ? (
          <View style={styles.pickerContainer}>
            <View style={styles.yearNavigation}>
              <IconButton
                icon={CaretLeft}
                iconSize={20}
                iconWeight="bold"
                iconColor={themeColors.textColor}
                themeColors={themeColors}
                accessibilityLabel={t("schedule.calendar.previous_year", lang)}
                onPress={() => {
                  triggerHaptic("selection");
                  setYear(viewDate.getFullYear() - 1);
                }}
                style={{ backgroundColor: themeColors.backgroundColor4 }}
              />

              <Text style={[styles.yearTitle, { color: themeColors.textColor }]}>
                {viewDate.getFullYear()}
              </Text>

              <IconButton
                icon={CaretRight}
                iconSize={20}
                iconWeight="bold"
                iconColor={themeColors.textColor}
                themeColors={themeColors}
                accessibilityLabel={t("schedule.calendar.next_year", lang)}
                onPress={() => {
                  triggerHaptic("selection");
                  setYear(viewDate.getFullYear() + 1);
                }}
                style={{ backgroundColor: themeColors.backgroundColor4 }}
              />
            </View>

            <View style={styles.monthsGrid}>
              {monthNames.map((name, index) => {
                const isSelected = index === viewDate.getMonth();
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
                        backgroundColor: isSelected
                          ? themeColors.accentColor
                          : themeColors.backgroundColor4,
                        borderColor: isSelected
                          ? themeColors.accentColor
                          : themeColors.borderColor,
                      },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      style={[
                        styles.monthItemText,
                        { color: isSelected ? themeColors.textOnAccent : themeColors.textColor },
                      ]}
                    >
                      {name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        ) : (
          <Animated.View
            style={[
              styles.gridWrapper,
              {
                opacity: slideOpacity,
                transform: [{ translateX: slideTranslateX }],
              },
            ]}
            {...panResponder.panHandlers}
          >
            <CalendarGrid
              days={calendarDays}
              weekDayNames={weekDayNames}
              getWeekNumber={getWeekNumber}
              currentSelectedDate={currentDate}
              weekLabel={t("schedule.calendar.week_short", lang)}
              onSelectDate={selectDate}
            />
          </Animated.View>
        )}
      </CalendarBody>
    </>
  );
  if (embedded) return visible ? <View style={styles.sheetContent}>{content}</View> : null;
  return (
    <BottomSheet visible={visible} onClose={onClose} snapPoints={snapPoints} initialSnapIndex={1} maxWidth={680}
      anchorRef={anchorRef} popoverWidth={SURFACE.popoverWidth.lg}
      backgroundColor={themeColors.backgroundColor2} handleColor={themeColors.textColor3}
      accessibilityLabel={t("schedule.calendar.title", lang)} closeAccessibilityLabel={t("common.close", lang)}
      testID="calendar-sheet" contentStyle={popover ? styles.popoverContent : [styles.sheetContent, { paddingBottom: Math.max(insets.bottom, 12) }]}>
      {content}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  popoverContent: { padding: 6, flexBasis: "auto", flexShrink: 1, minHeight: 0 },
  popoverBody: { flexGrow: 1, flexShrink: 1, minHeight: 0 },
  popoverMonthNavigation: { height: 44, marginTop: 0 },
  sheetContent: {
    paddingHorizontal: 14,
  },
  sheetHeader: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
  },
  headerCopy: {
    flex: 1,
    minWidth: 0,
    alignItems: "center",
    paddingHorizontal: 8,
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: "800",
  },
  selectedDate: {
    maxWidth: "100%",
    marginTop: 2,
    fontSize: 11,
    fontWeight: "600",
  },
  todayButton: {
    minHeight: 36,
    borderRadius: 18,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  todayText: {
    fontSize: 12,
    fontWeight: "800",
  },
  monthNavigation: {
    height: 58,
    flexDirection: "row",
    alignItems: "center",
    marginTop: 8,
  },
  monthTitleButton: {
    flex: 1,
    minHeight: CONTROL_HEIGHT.md,
    borderRadius: 14,
    marginHorizontal: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
  },
  monthTitle: {
    fontSize: 18,
    fontWeight: "800",
    letterSpacing: 0,
  },
  content: {
    flex: 1,
  },
  pickerContainer: {
    flex: 1,
    paddingTop: 8,
  },
  gridWrapper: {
    flex: 1,
    paddingTop: 8,
  },
  yearNavigation: {
    height: 54,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 18,
  },
  yearTitle: {
    width: 120,
    textAlign: "center",
    fontSize: 25,
    fontWeight: "800",
  },
  monthsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 10,
  },
  monthItem: {
    width: "31.5%",
    minHeight: 48,
    borderRadius: 15,
    borderWidth: 1,
    paddingHorizontal: 5,
    alignItems: "center",
    justifyContent: "center",
  },
  monthItemText: {
    fontSize: 14,
    fontWeight: "700",
  },
});
