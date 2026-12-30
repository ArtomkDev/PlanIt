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
  buildLessonTimes, buildScheduleSlots, getLessonData, getLessonSubjectId, getLessonSlotNumber,
  buildDayTimeline, createDateAtMinute, getScheduleDayLessons, scheduleDayAtOffset,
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

export const getWidgetLessonPaint = (scheduleData, lessonData, subjectId, subjectObj, { preferArtwork = false } = {}) => {
  const artwork = getClassArtwork(subjectObj, true);
  if (!artwork || !preferArtwork) {
    const override = resolveWidgetHexColor(lessonData.color, null);
    if (override) return { color: override, gradient: null };

    const lessonGradient = typeof lessonData.gradient === 'string' || typeof lessonData.gradient === 'number'
      ? scheduleData.gradients?.find(gradient => gradient.id === lessonData.gradient)
      : lessonData.gradient;
    const gradientColor = getGradientColor(lessonGradient);
    if (gradientColor) return { color: resolveWidgetHexColor(gradientColor), gradient: lessonGradient };
  }

  // Only the saved background palette goes to the widget, never the drawing or motif.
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

export function parseRealSchedule(
  scheduleData, targetDate, dateOffset, nowInput = new Date(), lang = 'en', { includeGradients = false } = {},
) {
  if (!scheduleData || !scheduleData.schedule) {
    return { items: [], currentWeekNum: 1, totalWeeks: 1, nextTransitionAt: null };
  }

  try {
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
    const startTime = formatTime(baseMins);

    const isToday = dateOffset === 0;
    // Cached days need concrete times only across a forward jump, including overnight classes.
    // A null offset projects a reusable cycle and must keep the original wall times.
    const resolveTimes = isToday || (dateOffset !== null
      && scheduleDayAtOffset(targetDate, 2) - scheduleDayAtOffset(targetDate, 0) < 48 * 60 * 60 * 1000);
    const now = isToday ? new Date(nowInput).getTime() : null;
    let nextTransitionAt = null;
    // A local clock minute may occur twice or be skipped when the UTC offset changes.
    function boundary(minutes) {
      const date = createDateAtMinute(targetDate, minutes);
      const time = date.getTime();
      if (isToday && time > now && (nextTransitionAt === null || time < nextTransitionAt)) nextTransitionAt = time;
      return date;
    }
    function displayedMinutes(date, fallback) {
      if (date) return date.getHours() * 60 + date.getMinutes();
      return fallback;
    }

    const timeline = [];
    const slots = buildScheduleSlots(startTime, duration, breaks, scheduleData.slotDurations);
    const lessonTimes = buildLessonTimes(startTime, duration, breaks, rawLessons, scheduleData.slotDurations, slots);

    for (let i = 0; i < rawLessons.length; i++) {
      const item = rawLessons[i];
      if (!item) continue;
      const time = lessonTimes[i];
      const actualStart = parseTime(time?.start, baseMins);
      let actualEnd = parseTime(time?.end, actualStart + duration);
      if (actualEnd < actualStart) actualEnd += 24 * 60;
      const startsAt = resolveTimes ? boundary(actualStart) : null;
      const endsAt = resolveTimes ? boundary(actualEnd) : null;
      if (resolveTimes && endsAt <= startsAt) continue;
      timeline.push({
        actualStart, startTime: formatTime(displayedMinutes(startsAt, actualStart)),
        endTime: formatTime(displayedMinutes(endsAt, actualEnd)),
        subjectId: getLessonSubjectId(item), lessonData: getLessonData(item),
        lessonIndex: i, slotNumber: getLessonSlotNumber(item, time, slots),
        isCurrent: isToday && startsAt <= now && now < endsAt,
        minutesLeft: isToday ? Math.max(0, Math.ceil((endsAt - now) / 60000)) : 0,
      });
    }
    timeline.sort((left, right) => left.actualStart - right.actualStart || left.lessonIndex - right.lessonIndex);

    const items = [];
    const normalizedTimingSchedule = { ...scheduleData, start_time: startTime, duration };
    const intervals = buildDayTimeline(normalizedTimingSchedule, rawLessons, lessonTimes, slots)
      .filter((entry) => entry.type !== 'lesson');
    const showNext = isToday && timeline.some(entry => entry.isCurrent);
    let visibleGap;
    if (isToday) {
      for (const entry of intervals) {
        const start = boundary(parseTime(entry.start, 0));
        const end = boundary(parseTime(entry.end, 0));
        if (!visibleGap && end > start && end > now && (showNext || start <= now)) {
          visibleGap = { ...entry, start: formatTime(displayedMinutes(start)), duration: (end - start) / 60000 };
        }
      }
    }

    for (const tInfo of timeline) {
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

      if (visibleGap && visibleGap.end === formatTime(tInfo.actualStart)) {
        items.push({
          type: 'break',
          isFree: visibleGap.type === 'free',
          startTime: visibleGap.start,
          endTime: tInfo.startTime,
          duration: visibleGap.duration,
          color,
          isCurrent: !showNext,
        });
        visibleGap = null;
      }
      const icon = lessonData.icon || subjectObj.icon || undefined;
      items.push({
        type: 'lesson',
        id: lessonData.id || subjectId || `slot-${dayIndex}-${tInfo.lessonIndex}`,
        dayIndex,
        lessonIndex: tInfo.lessonIndex,
        slotNumber: tInfo.slotNumber,
        subject: lessonData.name || subjectObj.name || t('common.class', lang),
        icon: isVisibleSubjectIcon(icon) ? icon : undefined,
        location,
        details: detailsArray.join(' • ') || t('widget.no_details', lang),
        color,
        ...(includeGradients && gradient ? { gradient } : {}),
        startTime: tInfo.startTime,
        endTime: tInfo.endTime,
        isCurrent: tInfo.isCurrent,
        minutesLeft: tInfo.minutesLeft,
      });
    }

    return { items, intervals, currentWeekNum, totalWeeks, nextTransitionAt };
  } catch (_) {
    return { items: [], currentWeekNum: 1, totalWeeks: 1, nextTransitionAt: null };
  }
}
