import { useState, useMemo, useCallback, useEffect } from 'react';
import { useScheduleData } from '../../context/ScheduleProvider';
import { t } from '../../utils/i18n';
import { usePlannerClock } from '../../utils/plannerClock';
import { calculateScheduleWeek, normalizeScheduleRepeat } from '../../utils/scheduleTime';

const MONTH_VIEW_CELLS = 42;
// 2 January 2023 was a Monday; the schedule's days run Monday to Sunday everywhere else in the app.
const FIRST_MONDAY = new Date(2023, 0, 2);

export function useCalendarLogic(initialDate, schedule) {
  const { lang } = useScheduleData();
  const today = new Date(usePlannerClock() ?? Date.now());

  const initialTime = initialDate ? new Date(initialDate).getTime() : NaN;
  const [viewDate, setViewDate] = useState(() => (Number.isFinite(initialTime) ? new Date(initialTime) : today));

  useEffect(() => {
    if (Number.isFinite(initialTime)) {
      setViewDate(new Date(initialTime));
    }
  }, [initialTime]);

  const totalWeeks = normalizeScheduleRepeat(schedule?.repeat);
  const startingWeek = schedule?.starting_week;

  const calendarDays = useMemo(() => {
    const year = viewDate.getFullYear();
    const month = viewDate.getMonth();
    const leadingDays = (new Date(year, month, 1).getDay() + 6) % 7;
    return Array.from({ length: MONTH_VIEW_CELLS }, (_, index) => {
      const date = new Date(year, month, 1 - leadingDays + index);
      return { date, isCurrentMonth: date.getMonth() === month };
    });
  }, [viewDate]);

  const getWeekNumber = useCallback((date) => (
    totalWeeks > 1 ? calculateScheduleWeek({ repeat: totalWeeks, starting_week: startingWeek }, date) : null
  ), [startingWeek, totalWeeks]);

  const nextMonth = useCallback(() => setViewDate(date => new Date(date.getFullYear(), date.getMonth() + 1, 1)), []);
  const prevMonth = useCallback(() => setViewDate(date => new Date(date.getFullYear(), date.getMonth() - 1, 1)), []);
  const setMonth = useCallback((monthIndex) => setViewDate(date => new Date(date.getFullYear(), monthIndex, 1)), []);
  const setYear = useCallback((year) => setViewDate(date => new Date(year, date.getMonth(), 1)), []);
  const showDate = useCallback((date) => setViewDate(new Date(date.getFullYear(), date.getMonth(), 1)), []);

  const weekDayNames = useMemo(() => {
    const locale = t('locale', lang);
    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date(FIRST_MONDAY);
      date.setDate(FIRST_MONDAY.getDate() + index);
      const dayStr = date.toLocaleDateString(locale, { weekday: 'short' });
      return dayStr.charAt(0).toUpperCase() + dayStr.slice(1);
    });
  }, [lang]);

  return {
    today,
    viewDate,
    calendarDays,
    weekDayNames,
    getWeekNumber,
    nextMonth,
    prevMonth,
    setMonth,
    setYear,
    showDate,
  };
}
