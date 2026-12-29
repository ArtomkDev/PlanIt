import tinycolor from 'tinycolor2';
import { createPerceptualGradientStops } from '../utils/gradientColors';
import { getLocale, t } from '../utils/i18n';
import { getScheduleDisplayName } from '../utils/scheduleDisplay';
import {
  formatCalendarDate, normalizeScheduleRepeat, parseScheduleCycleStart, parseTimeToMinutes,
} from '../utils/scheduleTime';
import { parseRealSchedule } from './scheduleCore';

export function getWidgetGradient(gradient) {
  const stops = createPerceptualGradientStops(gradient);
  if (stops.length < 2) return undefined;
  const angle = Number(gradient.angle);
  return {
    radial: gradient.type === 'radial' || gradient.type === 'radial-gradient',
    angle: Number.isFinite(angle) ? ((angle % 360) + 360) % 360 : 0,
    stops: stops.map(({ color, position }) => ({
      color: tinycolor(color).toHexString().toUpperCase(),
      position,
    })),
  };
}

export function buildWidgetCycle(schedule, lang) {
  // Use a stable calendar anchor so an unchanged cycle survives app restarts.
  const start = parseScheduleCycleStart(schedule.starting_week);
  const anchor = start || new Date(2001, 0, 1);
  const dayCount = start ? normalizeScheduleRepeat(schedule.repeat) * 7 : 7;
  // Share the display stops across repeated classes without copying editor metadata.
  const gradients = [];
  const gradientIndices = new Map();
  function gradientIndex(gradient) {
    if (gradientIndices.has(gradient)) return gradientIndices.get(gradient);
    const display = getWidgetGradient(gradient);
    if (!display) return undefined;
    const index = gradients.length;
    gradients.push(display);
    gradientIndices.set(gradient, index);
    return index;
  }

  function projectDay(source, date) {
    const { items, intervals = [] } = parseRealSchedule(source, date, null, date, lang, { includeGradients: true });
    const freeBefore = new Map(intervals.filter(gap => gap.type === 'free')
      .map(gap => [gap.end, parseTimeToMinutes(gap.start)]));
    return items.filter(item => item.type === 'lesson').map(item => ({
      index: item.lessonIndex,
      subject: String(item.subject),
      ...(typeof item.icon === 'string' && item.icon ? { icon: item.icon } : {}),
      location: String(item.location),
      color: item.color,
      ...(freeBefore.has(item.startTime) && { freeFrom: freeBefore.get(item.startTime) }),
      ...(item.gradient ? { gradientIndex: gradientIndex(item.gradient) } : {}),
      start: parseTimeToMinutes(item.startTime),
      end: parseTimeToMinutes(item.endTime),
    }));
  }

  // One-time changes, including empty days, must never become part of the repeating cycle.
  const { dateLessons: overrides, ...recurring } = schedule;
  const days = Array.from({ length: dayCount }, (_, offset) => {
    const date = new Date(anchor);
    date.setDate(date.getDate() + offset);
    return projectDay(recurring, date);
  });
  const dateLessons = {};
  for (const entry of Array.isArray(overrides) ? overrides : []) {
    if (!Array.isArray(entry?.lessons) || typeof entry.date !== 'string' || dateLessons[entry.date]) continue;
    const date = parseScheduleCycleStart(entry.date);
    if (date && formatCalendarDate(date) === entry.date) dateLessons[entry.date] = projectDay(schedule, date);
  }
  return {
    scheduleId: schedule.id,
    name: getScheduleDisplayName(schedule, lang),
    anchor: formatCalendarDate(anchor),
    days,
    ...(Object.keys(dateLessons).length ? { dateLessons } : {}),
    ...(gradients.length ? { gradients } : {}),
    locale: getLocale(lang),
    labels: {
      now: t('widget.now', lang),
      timeLeft: t('widget.time_left', lang),
      startsIn: t('widget.starts_in', lang),
      next: t('widget.up_next', lang),
      tomorrow: t('common.tomorrow', lang),
      empty: t('schedule.day_schedule.no_classes', lang),
    },
  };
}
