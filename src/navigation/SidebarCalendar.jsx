import React, { useMemo } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { CaretLeft, CaretRight } from 'phosphor-react-native';
import { useCalendarLogic } from '../components/CalendarSheet/useCalendarLogic';
import { t } from '../utils/i18n';

const sameDay = (left, right) => !!left && !!right
  && left.getFullYear() === right.getFullYear()
  && left.getMonth() === right.getMonth()
  && left.getDate() === right.getDate();

const capitalize = (value) => value.charAt(0).toUpperCase() + value.slice(1);

const WEEKS_IN_MONTH_VIEW = 6;
const ROW_GAP = 2;
const HEADER_MARGIN = 4;
const DAY_NAME_LINE_HEIGHT = 12;
const DAY_NAME_PADDING = 4;
const DAY_NAMES_HEIGHT = DAY_NAME_LINE_HEIGHT + 2 * DAY_NAME_PADDING;
// A finger needs 44 px for the arrows and 40 px rows; a mouse gets the tighter 32 px.
const TOUCH_SIZES = { dayHeight: 40, navSize: 44 };
const POINTER_SIZES = { dayHeight: 32, navSize: 32 };

const getSizes = (coarsePointer) => (coarsePointer ? TOUCH_SIZES : POINTER_SIZES);

export const getMonthCalendarHeight = (coarsePointer) => {
  const { dayHeight, navSize } = getSizes(coarsePointer);
  const rows = 2 + WEEKS_IN_MONTH_VIEW;
  return navSize + HEADER_MARGIN + DAY_NAMES_HEIGHT + WEEKS_IN_MONTH_VIEW * dayHeight + (rows - 1) * ROW_GAP;
};

// Month overview in the sidebar: the shown week is highlighted and a click opens that day in the schedule.
// A low window keeps only the shown week, and its arrows then step by week.
export default function SidebarCalendar({
  date, schedule, themeColors, lang, onSelectDate, compact = false, coarsePointer = false,
}) {
  const today = new Date();
  const { dayHeight, navSize } = getSizes(coarsePointer);
  const { viewDate, calendarDays, weekDayNames, getWeekNumber, nextMonth, prevMonth } = useCalendarLogic(date, schedule);
  const locale = t('locale', lang);
  const showWeekNumbers = getWeekNumber(today) !== null;
  const weeks = useMemo(() => {
    const rows = [];
    for (let index = 0; index < calendarDays.length; index += 7) rows.push(calendarDays.slice(index, index + 7));
    return rows;
  }, [calendarDays]);

  const navButtonStyle = ({ hovered }) => [
    styles.navButton,
    { width: navSize, height: navSize },
    hovered && { backgroundColor: themeColors.backgroundColor },
  ];
  const stepWeek = (step) => {
    const target = new Date(date);
    target.setDate(target.getDate() + step * 7);
    onSelectDate(target);
  };
  const visibleWeeks = compact ? weeks.filter((week) => week.some((day) => sameDay(day.date, date))) : weeks;
  const titleDate = compact ? date : viewDate;

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text accessibilityRole="header" aria-level={Platform.OS === 'web' ? 2 : undefined}
          numberOfLines={1} style={[styles.month, { color: themeColors.textColor }]}>
          {capitalize(titleDate.toLocaleDateString(locale, { month: 'long', year: 'numeric' }))}
        </Text>
        <Pressable accessibilityRole="button"
          accessibilityLabel={t(compact ? 'schedule.header.previous_week' : 'schedule.calendar.previous_month', lang)}
          onPress={compact ? () => stepWeek(-1) : prevMonth} style={navButtonStyle}>
          <CaretLeft size={14} color={themeColors.textColor2} weight="bold" />
        </Pressable>
        <Pressable accessibilityRole="button"
          accessibilityLabel={t(compact ? 'schedule.header.next_week' : 'schedule.calendar.next_month', lang)}
          onPress={compact ? () => stepWeek(1) : nextMonth} style={navButtonStyle}>
          <CaretRight size={14} color={themeColors.textColor2} weight="bold" />
        </Pressable>
      </View>

      <View style={styles.row}>
        {showWeekNumbers && <View style={styles.weekNumber} />}
        {weekDayNames.map((name, index) => (
          <Text key={`${name}-${index}`} style={[styles.dayName, { color: themeColors.textColor3 || themeColors.textColor2 }]}>
            {name.replace('.', '').slice(0, 2)}
          </Text>
        ))}
      </View>

      {visibleWeeks.map((week) => {
        const shownWeek = week.some((day) => sameDay(day.date, date));
        return (
          <View key={week[0].date.toDateString()}
            style={[styles.row, shownWeek && { backgroundColor: themeColors.accentColor + '1F' }]}>
            {showWeekNumbers && (
              <Text style={[styles.weekNumber, { color: themeColors.textColor3 || themeColors.textColor2 }]}>
                {getWeekNumber(week[0].date)}
              </Text>
            )}
            {week.map((day) => {
              const selected = sameDay(day.date, date);
              const isToday = sameDay(day.date, today);
              const color = selected ? themeColors.textOnAccent
                : isToday ? themeColors.accentTextColor
                  : day.isCurrentMonth ? themeColors.textColor : themeColors.textColor3 || themeColors.textColor2;
              return (
                <Pressable
                  key={day.date.toDateString()}
                  accessibilityRole="button"
                  accessibilityLabel={day.date.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}
                  aria-current={isToday ? 'date' : undefined}
                  aria-pressed={selected}
                  onPress={() => onSelectDate(day.date)}
                  style={({ hovered }) => [
                    styles.day,
                    { height: dayHeight },
                    selected ? { backgroundColor: themeColors.accentColor } : hovered && { backgroundColor: themeColors.backgroundColor },
                  ]}
                >
                  <Text style={[styles.dayText, { color, fontWeight: selected || isToday ? '800' : '600' }]}>
                    {day.date.getDate()}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: ROW_GAP },
  header: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingLeft: 6, marginBottom: HEADER_MARGIN },
  month: { flex: 1, minWidth: 0, fontSize: 13, fontWeight: '700' },
  navButton: { borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', borderRadius: 8 },
  weekNumber: { width: 18, fontSize: 9, fontWeight: '700', textAlign: 'center' },
  dayName: { flex: 1, minWidth: 0, textAlign: 'center', fontSize: 10, lineHeight: DAY_NAME_LINE_HEIGHT, fontWeight: '700', paddingVertical: DAY_NAME_PADDING },
  day: { flex: 1, minWidth: 0, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  dayText: { fontSize: 12, fontVariant: ['tabular-nums'] },
});
