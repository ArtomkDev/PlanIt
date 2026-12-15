import tinycolor from 'tinycolor2';
import themes from '../config/themes';
import { t } from '../utils/i18n';
import { getGradientColor } from '../utils/gradientColors';
import { getLessonColors } from '../utils/scheduleColors';
import { formatLessonLocation } from '../utils/scheduleDisplay';
import {
  normalizeScheduleRepeat, calculateScheduleWeek, getScheduleDayIndex,
  buildLessonTimes, buildScheduleSlots, getLessonSlotNumber, buildDayTimeline,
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
  const lessonGradient = typeof lessonData.gradient === 'string' || typeof lessonData.gradient === 'number'
    ? scheduleData.gradients?.find(gradient => gradient.id === lessonData.gradient)
    : lessonData.gradient;
  const { subjectColor, activeGrad } = getLessonColors(
    { subjectId }, scheduleData, resolveWidgetHexColor(subjectObj.color),
  );
  const override = resolveWidgetHexColor(lessonData.color, null);
  const gradientColor = getGradientColor(lessonGradient);
  const gradient = gradientColor ? lessonGradient : activeGrad;
  const color = override || resolveWidgetHexColor(gradientColor || subjectColor);
  return { color, gradient: override ? null : gradient };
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

    const weekKey = `week${currentWeekNum}`;
    const dayObj = scheduleData.schedule[dayIndex] || {};
    const rawLessons = Array.isArray(dayObj[weekKey]) ? dayObj[weekKey] : [];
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

    let targetBreakIndex = -1;
    if (isToday) {
      for (let i = 0; i < timeline.length; i++) {
        if (!timeline[i].isLesson) continue;

        let nextLesson = null;
        for (let j = i + 1; j < timeline.length; j++) {
          if (timeline[j].isLesson) { nextLesson = timeline[j]; break; }
        }

        if (nextLesson) {
          const realBreakStart = timeline[i].actualEnd;
          const realBreakEnd = nextLesson.actualStart;
          if (realBreakEnd <= realBreakStart) continue;
          if (nowMins >= realBreakStart && nowMins < realBreakEnd) {
            targetBreakIndex = i;
            break;
          } else if (nowMins < realBreakStart && targetBreakIndex === -1) {
            targetBreakIndex = i;
          }
        }
      }
    }

    const items = [];
    const normalizedTimingSchedule = { ...scheduleData, start_time: formatTime(baseMins), duration };
    const intervals = buildDayTimeline(normalizedTimingSchedule, rawLessons, lessonTimes).filter((entry) => entry.type !== 'lesson');
    const firstLesson = timeline.find((entry) => entry.isLesson);
    const leading = firstLesson && intervals.find((entry) => entry.end === formatTime(firstLesson.actualStart));
    if (leading && isToday && nowMins < parseTime(leading.end, 0)) {
      items.push({ type: 'break', isFree: true, startTime: leading.start, endTime: leading.end,
        duration: leading.duration, color: DEFAULT_WIDGET_COLOR, isCurrent: nowMins >= parseTime(leading.start, 0) });
    }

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

      const isCurrentLesson = isToday && nowMins >= tInfo.actualStart && nowMins < tInfo.actualEnd;
      const minutesLeft = Math.ceil(tInfo.actualEnd - nowMins);

      items.push({
        type: 'lesson',
        id: lessonData.id || subjectId || `slot-${dayIndex}-${i}`,
        dayIndex,
        lessonIndex: tInfo.lessonIndex,
        slotNumber: tInfo.slotNumber,
        subject: lessonData.name || subjectObj.name || t('common.class', lang),
        icon: lessonData.icon || subjectObj.icon || undefined,
        location,
        details: detailsArray.join(' • ') || t('widget.no_details', lang),
        color,
        ...(includeGradients && gradient ? { gradient } : {}),
        startTime: formatTime(tInfo.actualStart),
        endTime: formatTime(tInfo.actualEnd),
        isCurrent: isCurrentLesson,
        minutesLeft: minutesLeft > 0 ? minutesLeft : 0,
      });

      if (i === targetBreakIndex) {
        let nextLesson = null;
        for (let j = i + 1; j < timeline.length; j++) {
          if (timeline[j].isLesson) { nextLesson = timeline[j]; break; }
        }

        if (nextLesson) {
          const realBreakStart = tInfo.actualEnd;
          const realBreakEnd = nextLesson.actualStart;
          const realBreakDuration = realBreakEnd - realBreakStart;

          if (realBreakDuration > 0) {
            items.push({
              type: 'break',
              isFree: intervals.some((entry) => entry.type === 'free' && entry.start === formatTime(realBreakStart) && entry.end === formatTime(realBreakEnd)),
              startTime: formatTime(realBreakStart),
              endTime: formatTime(realBreakEnd),
              duration: realBreakDuration,
              color,
              isCurrent: isToday && nowMins >= realBreakStart && nowMins < realBreakEnd,
            });
          }
        }
      }
    }

    const leadingStart = leading ? parseTime(leading.start, null) : null;
    const nextBoundaryMinutes = isToday
      ? [
        ...(leadingStart !== null ? [leadingStart] : []),
        ...timeline
          .filter(({ isLesson }) => isLesson)
          .flatMap(({ actualStart, actualEnd }) => [actualStart, actualEnd]),
      ]
        .filter((minutes) => minutes > nowMins)
        .sort((left, right) => left - right)[0]
      : undefined;

    return {
      items,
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
