import { isVisibleSubjectIcon } from '../config/subjectIconPacks.cjs';
import tinycolor from 'tinycolor2';
import { getClassArtwork } from '../config/classPictures';
import themes from '../config/themes';
import { t } from '../utils/i18n';
import { getGradientColor } from '../utils/gradientColors';
import { getLessonColors } from '../utils/scheduleColors';
import { formatLessonLocation } from '../utils/scheduleDisplay';
import {
  normalizeScheduleRepeat, calculateScheduleWeek, getScheduleDayIndex,
  buildLessonTimes, buildScheduleSlots, getLessonSlotNumber, buildDayTimeline, getScheduleDayLessons,
} from '../utils/scheduleTime';

const DEFAULT_WIDGET_COLOR = '#0A84FF';

export const formatTime = (mins) => {
  const wrapped = ((Math.floor(mins) % 1440) + 1440) % 1440;
  return `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`;
};

const resolveWidgetHexColor = (rawColor, fallback = DEFAULT_WIDGET_COLOR) => {
  const color = Array.isArray(rawColor) ? rawColor[0] : rawColor;
  if (!color || typeof color !== 'string') return fallback;
  const mapped = themes.accentColors?.[color] || color;
  const parsed = tinycolor(mapped);
  return parsed.isValid() ? parsed.toHexString().toUpperCase() : fallback;
};

export const getWidgetLessonPaint = (scheduleData, lessonData, subjectId, subjectObj) => {
  const override = resolveWidgetHexColor(lessonData.color, null);
  if (override) return { color: override, gradient: null };

  const lessonGradient = typeof lessonData.gradient === 'string' || typeof lessonData.gradient === 'number'
    ? scheduleData.gradients?.find(gradient => gradient.id === lessonData.gradient)
    : lessonData.gradient;
  const gradientColor = getGradientColor(lessonGradient);
  if (gradientColor) return { color: resolveWidgetHexColor(gradientColor), gradient: lessonGradient };

  // Only the saved background palette goes to the widget, never the drawing or motif.
  const artwork = getClassArtwork(subjectObj, true);
  if (artwork) {
    const fill = artwork.pattern?.base ?? artwork.colors;
    return {
      color: resolveWidgetHexColor(artwork.colors[0]),
      gradient: artwork.colors.length > 1 ? fill : null,
    };
  }

  const { subjectColor, activeGrad } = getLessonColors(
    { subjectId }, scheduleData, resolveWidgetHexColor(subjectObj.color),
  );
  return { color: resolveWidgetHexColor(subjectColor), gradient: activeGrad };
};

const parseTime = (value, fallback) => {
  if (typeof value !== 'string') return fallback;
  const match = /^(\d{1,2}):(\d{1,2})$/.exec(value.trim());
  if (!match) return fallback;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return fallback;
  return hours * 60 + minutes;
};

const createBoundaryTimestamp = (date, minutes) => {
  const boundary = new Date(date);
  boundary.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  return boundary.getTime();
};

export function parseRealSchedule(
  scheduleData, targetDate, dateOffset, nowInput = new Date(), lang = 'en', { includeGradients = false } = {},
) {
  if (!scheduleData || !scheduleData.schedule) {
    return { items: [], currentWeekNum: 1, totalWeeks: 1, nextTransitionAt: null };
  }

  try {
    const now = new Date(nowInput);
    const dayIndex = getScheduleDayIndex(targetDate);
    const currentWeekNum = calculateScheduleWeek(scheduleData, targetDate);
    const totalWeeks = normalizeScheduleRepeat(scheduleData.repeat);
    const rawLessons = getScheduleDayLessons(scheduleData, targetDate);
    if (!rawLessons.length) return { items: [], currentWeekNum, totalWeeks, nextTransitionAt: null };

    const subjects = scheduleData.subjects || [];
    const teachersList = scheduleData.teachers || [];
    const breaks = scheduleData.breaks || [];
    const parsedDuration = Number(scheduleData.duration);
    const duration = Number.isFinite(parsedDuration) && parsedDuration > 0
      ? parsedDuration
      : 45;

    const baseMins = parseTime(scheduleData.start_time, 8 * 60 + 30);

    const isToday = dateOffset === 0;
    const nowMins = now.getHours() * 60
      + now.getMinutes()
      + now.getSeconds() / 60
      + now.getMilliseconds() / 60000;

    const timeline = [];
    const lessonTimes = buildLessonTimes(formatTime(baseMins), duration, breaks, rawLessons, scheduleData.slotDurations);
    const slots = buildScheduleSlots(formatTime(baseMins), duration, breaks, scheduleData.slotDurations);

    for (let i = 0; i < rawLessons.length; i++) {
      const item = rawLessons[i];
      const time = lessonTimes[i];
      const actualStart = parseTime(time?.start, baseMins);
      let actualEnd = parseTime(time?.end, actualStart + duration);
      if (actualEnd < actualStart) actualEnd += 24 * 60;
      const lessonData = item && typeof item === 'object' ? item : {};
      const subjectId = item && typeof item === 'object' ? (item.subjectId || item.subject || item.id) : item;
      timeline.push({ item, isLesson: !!item, actualStart, actualEnd, subjectId, lessonData,
        lessonIndex: i, slotNumber: getLessonSlotNumber(item, time, slots) });
    }
    timeline.sort((left, right) => left.actualStart - right.actualStart || left.lessonIndex - right.lessonIndex);

    const items = [];
    const normalizedTimingSchedule = { ...scheduleData, start_time: formatTime(baseMins), duration };
    const intervals = buildDayTimeline(normalizedTimingSchedule, rawLessons, lessonTimes).filter((entry) => entry.type !== 'lesson');
    const inClass = entry => isToday && entry.isLesson && nowMins >= entry.actualStart && nowMins < entry.actualEnd;
    const showNext = timeline.some(inClass);
    let visibleGap = isToday && intervals.find(entry =>
      parseTime(entry.end, 0) > nowMins && (showNext || parseTime(entry.start, 0) <= nowMins));

    for (let i = 0; i < timeline.length; i++) {
      const tInfo = timeline[i];
      if (!tInfo.isLesson) continue;

      const { lessonData, subjectId } = tInfo;
      const subjectObj = subjects.find(s => s.id === subjectId) || {};

      const { color, gradient } = getWidgetLessonPaint(scheduleData, lessonData, subjectId, subjectObj);

      let teacherName = lessonData.teacherName || '';
      if (!teacherName) {
        let teacherIds;
        if (Array.isArray(lessonData.teachers)) {
          teacherIds = lessonData.teachers;
        } else if (lessonData.teacherId || lessonData.teacher) {
          const singleId = lessonData.teacherId || lessonData.teacher;
          const found = teachersList.find(t => t.id === singleId);
          if (found) teacherIds = [singleId];
          else if (!lessonData.teacherId && typeof lessonData.teacher === 'string') teacherName = lessonData.teacher;
        } else if (Array.isArray(subjectObj.teachers)) {
          teacherIds = subjectObj.teachers;
        } else if (subjectObj.teacher) {
          teacherIds = [subjectObj.teacher];
        }
        if (!teacherName && teacherIds?.length > 0) {
          teacherName = teacherIds
            .map(tId => teachersList.find(t => t.id === tId)?.name)
            .filter(Boolean)
            .join(', ');
        }
      }

      const location = formatLessonLocation(lessonData.building ?? subjectObj.building, lessonData.room ?? subjectObj.room, lang)
        || lessonData.cabinet || subjectObj.cabinet || '';
      const extraInfo = lessonData.note || lessonData.info || lessonData.notes || '';
      const detailsArray = [];
      if (location) detailsArray.push(location);
      if (teacherName) detailsArray.push(teacherName);
      if (extraInfo) detailsArray.push(extraInfo);

      const minutesLeft = Math.ceil(tInfo.actualEnd - nowMins);

      if (visibleGap && visibleGap.end === formatTime(tInfo.actualStart)) {
        items.push({
          type: 'break',
          isFree: visibleGap.type === 'free',
          startTime: visibleGap.start,
          endTime: visibleGap.end,
          duration: visibleGap.duration,
          color,
          isCurrent: !showNext,
        });
        visibleGap = null;
      }
      const icon = lessonData.icon || subjectObj.icon || undefined;
      items.push({
        type: 'lesson',
        id: lessonData.id || subjectId || `slot-${dayIndex}-${i}`,
        dayIndex,
        lessonIndex: tInfo.lessonIndex,
        slotNumber: tInfo.slotNumber,
        subject: lessonData.name || subjectObj.name || t('common.class', lang),
        icon: isVisibleSubjectIcon(icon) ? icon : undefined,
        location,
        details: detailsArray.join(' • ') || t('widget.no_details', lang),
        color,
        ...(includeGradients && gradient ? { gradient } : {}),
        startTime: formatTime(tInfo.actualStart),
        endTime: formatTime(tInfo.actualEnd),
        isCurrent: inClass(tInfo),
        minutesLeft: minutesLeft > 0 ? minutesLeft : 0,
      });
    }

    const nextBoundaryMinutes = isToday
      ? [
        ...intervals.map(entry => parseTime(entry.start, 0)),
        ...timeline
          .filter(({ isLesson }) => isLesson)
          .flatMap(({ actualStart, actualEnd }) => [actualStart, actualEnd]),
      ]
        .filter((minutes) => minutes > nowMins)
        .sort((left, right) => left - right)[0]
      : undefined;

    return {
      items,
      intervals,
      currentWeekNum,
      totalWeeks,
      nextTransitionAt: nextBoundaryMinutes === undefined
        ? null
        : createBoundaryTimestamp(targetDate, nextBoundaryMinutes),
    };
  } catch (_) {
    return { items: [], currentWeekNum: 1, totalWeeks: 1, nextTransitionAt: null };
  }
}
