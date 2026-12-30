import { getLocalISODate } from '../utils/taskLessonLinking';

let requestSequence = 0;

function parseTargetDate(value) {
  if (typeof value !== 'string') return undefined;
  const input = value.trim();
  const calendarDay = /^\d{4}-\d{2}-\d{2}$/.test(input);
  const date = new Date(calendarDay ? `${input}T00:00:00Z` : input);
  if (Number.isNaN(date.getTime())) return undefined;
  if (!calendarDay) return getLocalISODate(date);
  return date.toISOString().slice(0, 10) === input ? input : undefined;
}

export function createWidgetLessonUrl(data, scheduleId) {
  return `planit://widget/lesson?lessonViewIntent=${encodeURIComponent(JSON.stringify({
    ...data,
    scheduleId: data?.scheduleId || scheduleId,
    targetDateStr: parseTargetDate(data?.targetDateStr) ?? data?.targetDateStr,
  }))}`;
}

export function parseWidgetLessonIntent(value) {
  let data;
  try {
    data = JSON.parse(value);
  } catch (_) {
    return undefined;
  }

  if (!data || typeof data.scheduleId !== 'string' || !data.scheduleId
    || !Number.isInteger(data.lessonIndex) || data.lessonIndex < 0) return undefined;

  const date = parseTargetDate(data.targetDateStr);
  if (!date) return undefined;

  return {
    requestId: `widget-${Date.now()}-${++requestSequence}`,
    scheduleId: data.scheduleId,
    lessonRef: {
      scheduleId: data.scheduleId,
      date,
      lessonIndex: data.lessonIndex,
    },
  };
}
