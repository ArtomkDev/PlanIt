import { t, getLocale, normalizeLanguage } from '../utils/i18n';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules, Platform } from 'react-native';
import tinycolor from 'tinycolor2';
import { parseRealSchedule } from './scheduleCore';
import { normalizeGradientStops } from '../utils/gradientColors';
import { formatDurationLabel } from '../utils/scheduleDisplay';
import { isSyncEntityDirty } from '../utils/scheduleSync';
import { getTimeFormat } from '../utils/timeFormat';
import {
  createDateAtTime, formatCalendarDate, getInitialScheduleDate, normalizeScheduleDate,
} from '../utils/scheduleTime';

export const SCHEDULE_WIDGET_NAME = 'ScheduleWidget';
export const WIDGET_SELECTED_SCHEDULE_ID_KEY = 'widget_selected_schedule_id';

const SCHEDULE_KEY = 'widget_active_schedule';
const OFFSET_KEY = 'widget_date_offset';
const CLOCK_KEY = 'widget_24_hour';
const LANGUAGE_KEY = 'widget_language';
const INTENT_KEY = 'widget_intent';
const SNAPSHOT_FORMAT = 'planit/widget/v1';
export const WIDGET_CLOUD_CHECK_KEY = 'widget_cloud_check';
const BOUNDARY_GRACE_MS = 750;
const DAY_MS = 24 * 60 * 60 * 1000;
const NAVIGATION_CACHE_DAYS = 14;
const WIDGET_DETAIL_LIMIT = 128;

let storageQueue = Promise.resolve();

const runStorageMutation = (task) => {
  const result = storageQueue.then(task, task);
  storageQueue = result.catch(() => {});
  return result;
};

const normalizeOffset = (value) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : 0;
};

const decodeWidgetSnapshot = (raw) => {
  try {
    const cached = raw ? JSON.parse(raw) : null;
    return cached?.format === SNAPSHOT_FORMAT ? cached : { schedule: cached, userId: null };
  } catch (_) {
    return { schedule: null, userId: null };
  }
};

const getNextLocalMidnight = (now) => {
  const midnight = new Date(now);
  midnight.setDate(midnight.getDate() + 1);
  midnight.setHours(0, 0, 0, 0);
  return midnight.getTime();
};

// Android caches a month of single-line previews, including the row text used by TalkBack.
const detailPreview = (details) => {
  if (details.length <= WIDGET_DETAIL_LIMIT) return details;
  const characters = Array.from(details);
  return characters.length <= WIDGET_DETAIL_LIMIT
    ? details : characters.slice(0, WIDGET_DETAIL_LIMIT - 1).join('') + '…';
};

const stripeGradient = (gradient) => {
  const stops = normalizeGradientStops(gradient);
  return stops.length > 1
    ? stops.map(({ color, position }) => ({ color: tinycolor(color).toHexString(), position })) : undefined;
};

// The day the app's schedule opens on, as a number of days from today.
function getHomeOffset(schedule, presentation, now) {
  const autoSelect = presentation?.autoSelectDay !== false;
  if (!schedule || !autoSelect) return 0;
  const today = normalizeScheduleDate(now);
  let home = getInitialScheduleDate(schedule, now);
  const block = presentation?.study?.find(item => item.end > now);
  if (block && block.start < home) home = normalizeScheduleDate(new Date(Math.max(block.start, now)));
  return Math.round((home - today) / DAY_MS);
}

function widgetDateFormats(lang) {
  const locale = getLocale(lang);
  return {
    weekday: new Intl.DateTimeFormat(locale, { weekday: 'short' }),
    date: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' }),
  };
}

export function buildScheduleWidgetModel({
  schedule,
  presentation,
  dateOffset = 0,
  homeOffset = 0,
  lang = 'en',
  is24Hour,
  now: nowInput = new Date(),
}, formats = widgetDateFormats(lang)) {
  // All calculations share one immutable clock snapshot, preventing minute-boundary races.
  const now = new Date(nowInput);
  const clock = getTimeFormat(is24Hour);
  const normalizedOffset = normalizeOffset(dateOffset);
  const targetDate = new Date(now);
  targetDate.setDate(targetDate.getDate() + normalizedOffset);

  const {
    items,
    currentWeekNum,
    totalWeeks,
    nextTransitionAt,
  } = parseRealSchedule(schedule, targetDate, normalizedOffset, now, lang, { includeGradients: true });
  const remaining = normalizedOffset === 0 ? items.filter(item => item.type !== 'lesson' || item.minutesLeft > 0) : items;
  // Once the day is over, keep the full day available for review.
  const agenda = remaining.length ? remaining : items;

  const headerText = normalizedOffset === 0
    ? t('common.today', lang)
    : normalizedOffset === 1
      ? t('common.tomorrow', lang)
      : formats.weekday.format(targetDate);
  const dateLabel = formats.date.format(targetDate);
  const dateInfo = totalWeeks > 1
    ? `${dateLabel} • ${t('common.week', lang, { week: currentWeekNum })}`
    : dateLabel;

  const isHomeDay = normalizedOffset === homeOffset;
  const nextTask = isHomeDay && schedule
    ? presentation?.study?.find(block => block.end > now) : null;
  const rows = agenda.map(item => ({
    type: item.type,
    lessonIndex: item.lessonIndex,
    isFree: item.isFree,
    startTime: item.startTime,
    endTime: item.endTime,
    isCurrent: item.isCurrent,
    color: item.color,
    gradient: stripeGradient(item.gradient),
    title: item.type === 'lesson'
      ? `${item.slotNumber ? `${item.slotNumber}. ` : ''}${item.subject}`
      : `${t(item.isFree ? 'schedule.day_schedule.free_time' : 'schedule.day_schedule.break', lang)} · ${formatDurationLabel(item.duration, lang)}`,
    subtitle: [clock.range(item.startTime, item.endTime, ' - '), item.type === 'lesson' && detailPreview(item.details)]
      .filter(Boolean).join(' • '),
  }));
  if (nextTask) {
    const isCurrent = nextTask.start <= now;
    // A future task should not separate the current class, break and next class.
    const nextClass = rows.findIndex((item, index) => index > 0 && item.type === 'lesson');
    const position = !isCurrent && rows[0]?.isCurrent ? Math.max(1, nextClass + 1) : 0;
    rows.splice(position, 0, {
      type: 'task', title: nextTask.title,
      subtitle: t('weekly_planner.widget_title', lang) + ' · ' + clock.dateTime(nextTask.start, getLocale(lang)),
      isCurrent, color: '#27A38C',
    });
  }
  const upcoming = normalizedOffset === 0
    ? remaining.find(item => item.type === 'lesson' && !item.isCurrent) : null;
  const startsAt = upcoming && createDateAtTime(targetDate, upcoming.startTime)?.getTime();
  const smallPreview = upcoming && startsAt > now.getTime() ? {
    type: 'lesson',
    lessonIndex: upcoming.lessonIndex,
    color: upcoming.color,
    gradient: stripeGradient(upcoming.gradient),
    title: upcoming.subject,
    subtitle: clock.range(upcoming.startTime, upcoming.endTime, '–'),
    startsAt,
    startsIn: t('widget.starts_in', lang),
  } : undefined;
  const refreshCandidates = schedule
    ? [nextTransitionAt, getNextLocalMidnight(now), nextTask?.start, nextTask?.end].filter(
      (timestamp) => Number.isFinite(timestamp) && timestamp > now.getTime(),
    )
    : [];
  const nextRefreshAt = refreshCandidates.length > 0
    ? Math.min(...refreshCandidates) + BOUNDARY_GRACE_MS
    : null;

  return {
    lang: normalizeLanguage(lang),
    hasSchedule: Boolean(schedule),
    scheduleId: schedule?.id || null,
    widgetStyle: presentation?.style,
    smallPreview,
    items: rows,
    labels: {
      assistant: presentation?.assistant,
      chooseSchedule: t('widget.choose_schedule', lang),
      openSettings: t('widget.open_settings', lang),
      noClasses: t('schedule.day_schedule.no_classes', lang),
      today: t('common.today', lang),
      previous: t('common.previous', lang),
      next: t('common.next', lang),
      now: t('widget.now', lang),
    },
    headerText,
    dateInfo,
    isTodayActive: isHomeDay,
    targetDateStr: formatCalendarDate(targetDate),
    targetDateIso: targetDate.toISOString(),
    nextRefreshAt,
  };
}

export async function readWidgetState() {
  await storageQueue.catch(() => {});

  try {
    const entries = await AsyncStorage.multiGet([
      SCHEDULE_KEY, OFFSET_KEY, LANGUAGE_KEY, CLOCK_KEY, WIDGET_SELECTED_SCHEDULE_ID_KEY,
    ]);
    const values = Object.fromEntries(entries);
    const rawSchedule = values[SCHEDULE_KEY];
    const snapshot = decodeWidgetSnapshot(rawSchedule);
    const legacyOffset = normalizeOffset(values[OFFSET_KEY]);
    const navigation = Platform.OS === 'android' && NativeModules.ScheduleWidget?.getNavigationState
      ? await NativeModules.ScheduleWidget.getNavigationState(legacyOffset)
      : null;

    return {
      schedule: snapshot.schedule,
      presentation: snapshot.presentation,
      userId: snapshot.userId || null,
      snapshot: rawSchedule,
      selectedScheduleId: values[WIDGET_SELECTED_SCHEDULE_ID_KEY] || null,
      dateOffset: navigation?.dateOffset ?? legacyOffset,
      nativeCacheGeneration: navigation?.cacheGeneration,
      lang: normalizeLanguage(values[LANGUAGE_KEY]),
      is24Hour: values[CLOCK_KEY] !== 'false',
    };
  } catch (_) {
    return { failed: true, schedule: null, dateOffset: 0, lang: 'en' };
  }
}

export function buildScheduleWidgetSnapshot({ now: nowInput = new Date(), ...state }) {
  const now = new Date(nowInput);
  // The stored offset counts from the home day, so Today follows it once today's classes end.
  const offset = normalizeOffset(state.dateOffset);
  const homeOffset = getHomeOffset(state.schedule, state.presentation, now);
  const offsets = new Set([0, offset]);
  if (state.schedule) {
    for (let day = offset - NAVIGATION_CACHE_DAYS; day <= offset + NAVIGATION_CACHE_DAYS; day++) {
      offsets.add(day);
    }
  }
  const dayModels = {};
  const formats = widgetDateFormats(state.lang);
  for (const dateOffset of offsets) {
    dayModels[dateOffset] = buildScheduleWidgetModel({
      ...state, dateOffset: homeOffset + dateOffset, homeOffset, now,
    }, formats);
  }
  const boundaries = [dayModels[0].nextRefreshAt, dayModels[offset].nextRefreshAt]
    .filter(Number.isFinite);
  const nextRefreshAt = boundaries.length ? Math.min(...boundaries) : null;
  return {
    ...dayModels[offset],
    nextRefreshAt,
    dateOffset: offset,
    dayModels,
    baseDate: formatCalendarDate(now),
    utcOffsetMinutes: -now.getTimezoneOffset(),
    cacheExpiresAt: nextRefreshAt,
    cacheGeneration: state.nativeCacheGeneration,
  };
}

export async function getScheduleWidgetSnapshot(now = new Date(), state) {
  const resolved = state || await readWidgetState();
  if (resolved?.failed) return null;
  return buildScheduleWidgetSnapshot({ ...resolved, now });
}

const configureCloudSync = (schedule, userId) => {
  if (Platform.OS === 'android') {
    NativeModules.WidgetUpdateScheduler?.setCloudSyncEnabled?.(Boolean(userId && schedule?.id));
  }
};

export function persistWidgetSchedule(schedule, lang = 'en', userId = null, is24Hour = true, presentation) {
  return runStorageMutation(async () => {
    await AsyncStorage.setItem(LANGUAGE_KEY, normalizeLanguage(lang));
    await AsyncStorage.setItem(CLOCK_KEY, String(is24Hour));
    if (!schedule) {
      await AsyncStorage.multiRemove([SCHEDULE_KEY, OFFSET_KEY]);
      configureCloudSync(null, userId);
      if (Platform.OS === 'android') await NativeModules.ScheduleWidget?.clearCache();
      return;
    }

    const existing = await AsyncStorage.getItem(SCHEDULE_KEY);
    const previous = decodeWidgetSnapshot(existing);
    if (previous.userId === userId
      && previous.schedule?.id === schedule.id
      && Number(previous.schedule?.version) > (Number(schedule.version) || 0)
      && !isSyncEntityDirty(schedule)) {
      schedule = previous.schedule;
    }
    const serialized = JSON.stringify({ format: SNAPSHOT_FORMAT, schedule, userId, presentation });
    if (existing !== serialized) {
      await AsyncStorage.setItem(SCHEDULE_KEY, serialized);
    }
    configureCloudSync(schedule, userId);
  });
}

export function applyWidgetCloudSchedule(expected, schedule) {
  return runStorageMutation(async () => {
    const values = Object.fromEntries(await AsyncStorage.multiGet([
      SCHEDULE_KEY, WIDGET_SELECTED_SCHEDULE_ID_KEY,
    ]));
    // A foreground edit, account switch or schedule selection wins over an older request.
    if (values[SCHEDULE_KEY] !== expected.snapshot
      || (values[WIDGET_SELECTED_SCHEDULE_ID_KEY] || null) !== expected.selectedScheduleId) return false;

    if (schedule) {
      await AsyncStorage.setItem(SCHEDULE_KEY, JSON.stringify({
        format: SNAPSHOT_FORMAT, schedule, userId: expected.userId, presentation: expected.presentation,
      }));
    } else {
      await AsyncStorage.removeItem(SCHEDULE_KEY);
      if (Platform.OS === 'android') await NativeModules.ScheduleWidget?.clearCache();
    }
    configureCloudSync(schedule, expected.userId);
    return true;
  });
}

export function updateWidgetOffset(clickAction) {
  return runStorageMutation(async () => {
    if (Platform.OS === 'android' && NativeModules.ScheduleWidget?.updateDateOffset) {
      return NativeModules.ScheduleWidget.updateDateOffset(clickAction);
    }
    const rawOffset = await AsyncStorage.getItem(OFFSET_KEY);
    const current = normalizeOffset(rawOffset);
    const next = clickAction === 'PREV_DAY'
      ? current - 1
      : clickAction === 'NEXT_DAY'
        ? current + 1
        : clickAction === 'TODAY'
          ? 0
          : current;

    if (next !== current || rawOffset === null) {
      await AsyncStorage.setItem(OFFSET_KEY, String(next));
    }
    return next;
  });
}

export function recordWidgetIntent(action, data = {}) {
  return runStorageMutation(() => AsyncStorage.setItem(INTENT_KEY, JSON.stringify({
    action,
    data,
    timestamp: Date.now(),
  })));
}

export async function getWidgetSelectedScheduleId() {
  try {
    return await AsyncStorage.getItem(WIDGET_SELECTED_SCHEDULE_ID_KEY);
  } catch (_) {
    return null;
  }
}

export function setWidgetSelectedScheduleId(scheduleId) {
  return runStorageMutation(async () => {
    if (scheduleId) {
      await AsyncStorage.setItem(WIDGET_SELECTED_SCHEDULE_ID_KEY, scheduleId);
    } else {
      await AsyncStorage.removeItem(WIDGET_SELECTED_SCHEDULE_ID_KEY);
    }
  });
}

export function clearWidgetData() {
  return runStorageMutation(async () => {
    configureCloudSync(null, null);
    await AsyncStorage.multiRemove([
      SCHEDULE_KEY,
      OFFSET_KEY,
      INTENT_KEY,
      WIDGET_SELECTED_SCHEDULE_ID_KEY,
      LANGUAGE_KEY,
      CLOCK_KEY,
      WIDGET_CLOUD_CHECK_KEY,
    ]);
    if (Platform.OS === 'android') await NativeModules.ScheduleWidget?.clearCache?.();
  });
}

export function scheduleNextWidgetRefresh(
  nextRefreshAt,
  widgetName = SCHEDULE_WIDGET_NAME,
) {
  if (Platform.OS !== 'android') return;

  const scheduler = NativeModules.WidgetUpdateScheduler;
  if (!scheduler) return;

  if (Number.isFinite(nextRefreshAt)) {
    scheduler.schedule(widgetName, nextRefreshAt);
  } else {
    scheduler.cancel(widgetName);
  }
}

export function cancelWidgetRefresh(widgetName = SCHEDULE_WIDGET_NAME) {
  if (Platform.OS !== 'android') return;
  NativeModules.WidgetUpdateScheduler?.cancel(widgetName);
}
