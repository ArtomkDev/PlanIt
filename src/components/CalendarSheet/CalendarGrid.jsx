import React, { useMemo } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";

import useAppTheme from "../../hooks/useAppTheme";
import { RADIUS } from "../../config/uiTokens";
import { useScheduleData } from "../../context/ScheduleProvider";
import { t } from "../../utils/i18n";

export const CALENDAR_WEEK_HEADER_HEIGHT = 32;
export const CALENDAR_ROW_HEIGHT = 48;
export const CALENDAR_GRID_HEIGHT = CALENDAR_WEEK_HEADER_HEIGHT + 6 * CALENDAR_ROW_HEIGHT;

const sameDay = (left, right) =>
  left.getFullYear() === right.getFullYear() &&
  left.getMonth() === right.getMonth() &&
  left.getDate() === right.getDate();

const dayLabelFormatters = new Map();
const formatDayLabel = (date, locale) => {
  if (typeof Intl !== "undefined" && typeof Intl.DateTimeFormat === "function") {
    let formatter = dayLabelFormatters.get(locale);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" });
      dayLabelFormatters.set(locale, formatter);
    }
    return formatter.format(date);
  }
  return date.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" });
};

const DayCell = React.memo(({ date, isCurrentMonth, isToday, isSelected, hasClasses, themeColors, onSelectDate, locale }) => {
  const dateLabel = useMemo(() => formatDayLabel(date, locale), [date, locale]);
  const textColor = isSelected
    ? themeColors.textOnAccent
    : isToday
      ? themeColors.accentTextColor
      : isCurrentMonth ? themeColors.textColor : themeColors.textColor3;

  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={dateLabel}
      accessibilityState={{ selected: isSelected }} aria-selected={isSelected}
      aria-current={isToday ? "date" : undefined}
      onPress={() => onSelectDate(date)}
      activeOpacity={0.6}
      style={styles.dayButton}
    >
      <View
        pointerEvents="none"
        style={[
          styles.dayFace,
          isSelected
            ? { backgroundColor: themeColors.accentColor }
            : isToday && { backgroundColor: themeColors.accentColorLight },
        ]}
      >
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          maxFontSizeMultiplier={1.3}
          style={[styles.dayText, (isToday || isSelected) && styles.dayTextStrong, { color: textColor }]}
        >
          {date.getDate()}
        </Text>
        {hasClasses && (
          <View
            style={[
              styles.classDot,
              {
                backgroundColor: isSelected ? themeColors.textOnAccent : themeColors.accentColor,
                opacity: isCurrentMonth || isSelected ? 1 : 0.45,
              },
            ]}
          />
        )}
      </View>
    </TouchableOpacity>
  );
});

export default function CalendarGrid({
  days,
  onSelectDate,
  currentSelectedDate,
  getWeekNumber,
  hasClassesOn,
  weekDayNames,
  weekLabel,
}) {
  const { lang } = useScheduleData();
  const { colors: themeColors } = useAppTheme();
  const today = useMemo(() => new Date(), []);
  const locale = t("locale", lang);
  const showWeekNumbers = getWeekNumber(today) !== null;

  const weeks = useMemo(() => {
    const result = [];
    for (let index = 0; index < days.length; index += 7) {
      result.push(days.slice(index, index + 7));
    }
    return result;
  }, [days]);

  return (
    <View>
      <View style={styles.weekHeader}>
        {showWeekNumbers && (
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[styles.weekColumn, styles.weekLabel, { color: themeColors.textColor3 }]}
          >
            {weekLabel}
          </Text>
        )}
        {weekDayNames.map((name, index) => (
          <Text
            key={`${name}-${index}`}
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[styles.dayName, { color: index > 4 ? themeColors.textColor3 : themeColors.textColor2 }]}
          >
            {name.replace(".", "")}
          </Text>
        ))}
      </View>

      {weeks.map((week) => (
        <View key={week[0].date.toDateString()} style={styles.weekRow}>
          {showWeekNumbers && (
            <View style={[styles.weekColumn, styles.weekBadge, { backgroundColor: themeColors.backgroundColor3 }]}>
              <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.weekNumber, { color: themeColors.textColor2 }]}>
                {getWeekNumber(week[0].date)}
              </Text>
            </View>
          )}
          {week.map((day) => (
            <DayCell
              key={day.date.toDateString()}
              date={day.date}
              isCurrentMonth={day.isCurrentMonth}
              isToday={sameDay(day.date, today)}
              isSelected={sameDay(day.date, currentSelectedDate)}
              hasClasses={hasClassesOn(day.date)}
              themeColors={themeColors}
              onSelectDate={onSelectDate}
              locale={locale}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  weekHeader: {
    height: CALENDAR_WEEK_HEADER_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
  },
  weekRow: {
    height: CALENDAR_ROW_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
  },
  weekColumn: {
    width: 28,
  },
  weekBadge: {
    height: 24,
    justifyContent: "center",
    borderRadius: RADIUS.small,
  },
  weekNumber: {
    textAlign: "center",
    fontSize: 11,
    includeFontPadding: false,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  weekLabel: {
    textAlign: "center",
    fontWeight: "700",
    fontSize: 10,
    textTransform: "uppercase",
  },
  dayName: {
    flex: 1,
    minWidth: 0,
    textAlign: "center",
    fontSize: 12,
    fontWeight: "700",
    textTransform: "uppercase",
  },
  dayButton: {
    flex: 1,
    minWidth: 0,
    minHeight: CALENDAR_ROW_HEIGHT,
    paddingHorizontal: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  dayFace: {
    width: "100%",
    maxWidth: 42,
    height: 42,
    borderRadius: RADIUS.card,
    paddingBottom: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  dayText: {
    fontSize: 16,
    lineHeight: 20,
    includeFontPadding: false,
    textAlign: "center",
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
  },
  dayTextStrong: {
    fontWeight: "800",
  },
  classDot: {
    position: "absolute",
    bottom: 4,
    width: 4,
    height: 4,
    borderRadius: 2,
  },
});
