import { scheduleFileSharing } from "../../shared/sharedFileRefs.cjs";
import { getLocale, t } from "./i18n";
import { calculateScheduleWeek, createDateAtTime, normalizeScheduleRepeat, parseTimeToMinutes, scheduleDayAtOffset } from "./scheduleTime";
import { formatOccurrenceDayLabel, normalizeLessonRef } from "./taskLessonLinking";

export const TODAY_MARKER_KEY = "today-marker";
export const NO_SUBJECT_FILTER_KEY = "__none__";

export const TASK_STATUS_OPTIONS = Object.freeze(["all", "open", "completed"]);
export const TASK_TIMEFRAME_OPTIONS = Object.freeze(["all", "today", "upcoming", "past"]);
export const TASK_SORT_OPTIONS = Object.freeze([
  "date_asc",
  "date_desc",
  "urgency",
  "created_desc",
  "created_asc",
  "subject_asc",
]);
export const TASK_GROUP_OPTIONS = Object.freeze(["date", "subject", "schedule", "none"]);

export const DEFAULT_TASK_VIEW_PREFERENCES = Object.freeze({
  status: "all",
  timeframe: "all",
  sortBy: "date_asc",
  groupBy: "date",
  completedAtBottom: false,
  subjectKeys: [],
  onlyWithAttachments: false,
  onlyWithLinks: false,
});

const normalizeOption = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);

export const normalizeStringArray = (value, limit = 100) => {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const next = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    next.push(trimmed);
    if (next.length >= limit) break;
  }
  return next;
};

export const normalizeTaskViewPreferences = (raw = {}) => {
  const source = raw && typeof raw === "object" ? raw : {};
  return {
    status: normalizeOption(source.status, TASK_STATUS_OPTIONS, DEFAULT_TASK_VIEW_PREFERENCES.status),
    timeframe: normalizeOption(source.timeframe, TASK_TIMEFRAME_OPTIONS, DEFAULT_TASK_VIEW_PREFERENCES.timeframe),
    sortBy: normalizeOption(source.sortBy, TASK_SORT_OPTIONS, DEFAULT_TASK_VIEW_PREFERENCES.sortBy),
    groupBy: normalizeOption(source.groupBy, TASK_GROUP_OPTIONS, DEFAULT_TASK_VIEW_PREFERENCES.groupBy),
    completedAtBottom: source.completedAtBottom === true,
    subjectKeys: normalizeStringArray(source.subjectKeys),
    onlyWithAttachments: source.onlyWithAttachments === true,
    onlyWithLinks: source.onlyWithLinks === true,
  };
};

export const getTaskSubjectFilterKey = (scheduleId, subjectId) => (
  subjectId ? `${scheduleId || ""}:${subjectId}` : NO_SUBJECT_FILTER_KEY
);

export const countActiveTaskViewOptions = (preferences = DEFAULT_TASK_VIEW_PREFERENCES) => {
  const prefs = normalizeTaskViewPreferences(preferences);
  let count = 0;
  if (prefs.timeframe !== DEFAULT_TASK_VIEW_PREFERENCES.timeframe) count += 1;
  if (prefs.sortBy !== DEFAULT_TASK_VIEW_PREFERENCES.sortBy) count += 1;
  if (prefs.groupBy !== DEFAULT_TASK_VIEW_PREFERENCES.groupBy) count += 1;
  if (prefs.completedAtBottom) count += 1;
  if (prefs.subjectKeys.length > 0) count += prefs.subjectKeys.length;
  if (prefs.onlyWithAttachments) count += 1;
  if (prefs.onlyWithLinks) count += 1;
  return count;
};

export const hasActiveTaskViewFilters = (preferences = DEFAULT_TASK_VIEW_PREFERENCES) => {
  const prefs = normalizeTaskViewPreferences(preferences);
  return (
    prefs.status !== DEFAULT_TASK_VIEW_PREFERENCES.status
    || prefs.timeframe !== DEFAULT_TASK_VIEW_PREFERENCES.timeframe
    || prefs.subjectKeys.length > 0
    || prefs.onlyWithAttachments
    || prefs.onlyWithLinks
  );
};

export const hasActiveTaskViewCustomization = (preferences = DEFAULT_TASK_VIEW_PREFERENCES) => (
  hasActiveTaskViewFilters(preferences) || countActiveTaskViewOptions(preferences) > 0
);

export const parseTaskTimestamp = (value) => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
};

export const parseTaskDayDate = (value) => {
  if (!value) return null;
  const date = typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)
    ? new Date(`${value.slice(0, 10)}T00:00:00`)
    : new Date(value);

  if (Number.isNaN(date.getTime())) return null;
  date.setHours(0, 0, 0, 0);
  return date;
};

export const getTaskDeadline = (task) => {
  const day = parseTaskDayDate(task?.lessonRef?.date);
  if (!day) return Infinity;
  const start = createDateAtTime(day, task.lessonRef.start);
  // Date-only tasks can still be done until the end of that day.
  return start ? start.getTime() : scheduleDayAtOffset(day, 1).getTime();
};

const urgency = (task) => {
  const deadline = getTaskDeadline(task);
  const priorityHours = task.priority === "high" ? 24 : task.priority === "low" ? -12 : 0;
  return (Number.isFinite(deadline) ? deadline : Number.MAX_SAFE_INTEGER)
    - (priorityHours * 60 + (Number(task.estimatedMinutes) || 0)) * 60000;
};

export const getLocalDayKey = (date) => (
  [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-")
);

const formatTaskCardDate = (value, lang) => {
  if (!value) return "";
  const date = typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)
    ? new Date(`${value.slice(0, 10)}T00:00:00`)
    : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(getLocale(lang), {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
};

const getLessonRefWeekNumber = (lessonRef) => {
  const match = String(lessonRef?.weekKey || "").match(/^week(\d+)$/);
  if (!match) return null;
  const weekNumber = Number(match[1]);
  return Number.isFinite(weekNumber) && weekNumber > 0 ? weekNumber : null;
};

const getActiveScheduleSortRank = (scheduleId, activeScheduleId) => (
  scheduleId && activeScheduleId && scheduleId === activeScheduleId ? 0 : 1
);

const compareText = (left, right, locale) => (
  String(left || "").localeCompare(String(right || ""), locale, { sensitivity: "base" })
);

const getEntryMeta = (entry, entryIndex, sortBy) => {
  const lessonRef = normalizeLessonRef(entry?.task?.lessonRef, entry?.scheduleId);
  const createdAt = parseTaskTimestamp(entry?.task?.createdAt);
  const lessonDate = lessonRef?.date || entry?.task?.lessonRef?.date;
  const date = parseTaskDayDate(lessonDate || createdAt);
  const completed = entry?.task?.completed === true;
  // A subject group names one schedule, even when its tasks have no subject.
  const subjectKey = getTaskSubjectFilterKey(entry?.scheduleId, entry?.subject?.id || NO_SUBJECT_FILTER_KEY);

  return {
    entry,
    entryIndex,
    urgency: sortBy === "urgency" ? urgency(entry.task) : 0,
    lessonRef,
    createdAt,
    date,
    dayTime: date?.getTime() ?? 0,
    start: parseTimeToMinutes(lessonRef?.start) ?? Number.POSITIVE_INFINITY,
    completed,
    subjectKey,
    subjectName: entry?.subject?.name || "",
  };
};

const normalizeSearchText = text => text.toLowerCase().replace(/[’ʼ]/g, "'");

export const searchTaskEntries = (entries, query) => {
  const search = normalizeSearchText(query.trim());
  if (!search) return entries;
  const terms = search.split(/\s+/);
  return entries.filter(({ task, subject, scheduleName, attachments, links }) => {
    const text = normalizeSearchText([
      task?.text, subject?.name, scheduleName, task?.category,
      Array.isArray(task?.tags) ? task.tags.map(tag => `#${tag}`).join(" ") : "",
      Array.isArray(task?.subtasks) ? task.subtasks.map(step => step?.title).join(" ") : "",
      attachments?.map(file => file?.name).join(" "),
      links?.map(link => link?.name).join(" "),
    ].join(" "));
    return terms.every(term => text.includes(term));
  });
};

export const filterTaskEntries = (
  entries = [],
  preferences = DEFAULT_TASK_VIEW_PREFERENCES,
  { today = new Date(), includeStatus = true } = {},
) => {
  const prefs = normalizeTaskViewPreferences(preferences);
  const todayDate = parseTaskDayDate(today) || parseTaskDayDate(new Date());
  const todaySortTime = todayDate.getTime();
  const allowedSubjects = prefs.subjectKeys.length > 0 ? new Set(prefs.subjectKeys) : null;

  return entries.filter((entry) => {
    const completed = entry?.task?.completed === true;
    if (includeStatus) {
      if (prefs.status === "open" && completed) return false;
      if (prefs.status === "completed" && !completed) return false;
    }

    if (prefs.onlyWithAttachments && !entry?.attachments?.length
      && !(scheduleFileSharing.enabled && entry?.sourceSchedule?.sharedFileCode && entry?.task?.sharedFileKeys?.length)) return false;
    if (prefs.onlyWithLinks && !(entry?.links?.length > 0)) return false;

    if (allowedSubjects) {
      const key = getTaskSubjectFilterKey(entry?.scheduleId, entry?.subject?.id);
      if (!allowedSubjects.has(key)) return false;
    }

    if (prefs.timeframe !== "all") {
      const lessonRef = normalizeLessonRef(entry?.task?.lessonRef, entry?.scheduleId);
      const createdAt = parseTaskTimestamp(entry?.task?.createdAt);
      const date = parseTaskDayDate(lessonRef?.date || entry?.task?.lessonRef?.date || createdAt);
      if (!date) return false;
      const dayTime = date.getTime();
      if (prefs.timeframe === "today" && dayTime !== todaySortTime) return false;
      if (prefs.timeframe === "upcoming" && dayTime < todaySortTime) return false;
      if (prefs.timeframe === "past" && dayTime >= todaySortTime) return false;
    }

    return true;
  });
};

const matchesStatus = (item, status) => status === "all" || item.completed === (status === "completed");

const compareItems = (left, right, prefs, locale) => {
  if (prefs.completedAtBottom && left.completed !== right.completed) {
    return left.completed ? 1 : -1;
  }

  switch (prefs.sortBy) {
    case "urgency":
      return Number(left.completed) - Number(right.completed)
        || left.urgency - right.urgency
        || right.createdAt - left.createdAt
        || left.entryIndex - right.entryIndex;
    case "date_desc":
      return (
        right.dayTime - left.dayTime
        || left.start - right.start
        || right.createdAt - left.createdAt
        || left.entryIndex - right.entryIndex
      );
    case "created_desc":
      return (
        right.createdAt - left.createdAt
        || left.dayTime - right.dayTime
        || left.entryIndex - right.entryIndex
      );
    case "created_asc":
      return (
        left.createdAt - right.createdAt
        || left.dayTime - right.dayTime
        || left.entryIndex - right.entryIndex
      );
    case "subject_asc": {
      const leftHasSubject = left.subjectName ? 0 : 1;
      const rightHasSubject = right.subjectName ? 0 : 1;
      return (
        leftHasSubject - rightHasSubject
        || compareText(left.subjectName, right.subjectName, locale)
        || left.dayTime - right.dayTime
        || left.start - right.start
        || right.createdAt - left.createdAt
        || left.entryIndex - right.entryIndex
      );
    }
    case "date_asc":
    default:
      return (
        left.dayTime - right.dayTime
        || left.start - right.start
        || right.createdAt - left.createdAt
        || left.entryIndex - right.entryIndex
      );
  }
};

const buildDateGroupedRows = (items, prefs, { lang, activeScheduleId, todaySortTime, locale, status }) => {
  const rows = [];
  const groups = [];
  const groupByKey = new Map();
  const dateLabelsByTime = new Map();
  const untitled = t("common.untitled", lang);
  const unknownDate = t("settings.device_screen.unknown_date", lang);

  items.forEach((item) => {
    const { entry, lessonRef, date, entryIndex } = item;
    const scheduleName = entry?.scheduleName || untitled;
    const scheduleId = lessonRef?.scheduleId || entry?.scheduleId || "__schedule__";
    const repeatWeeks = normalizeScheduleRepeat(entry?.sourceSchedule?.repeat);
    const refWeekNumber = getLessonRefWeekNumber(lessonRef);
    const calculatedWeekNumber = date && repeatWeeks > 1
      ? calculateScheduleWeek(entry?.sourceSchedule, date)
      : null;
    const weekNumber = refWeekNumber || calculatedWeekNumber;
    const showWeek = Number.isFinite(weekNumber) && weekNumber > 0 && (
      repeatWeeks > 1 || weekNumber > 1
    );
    const weekKey = showWeek ? `week${weekNumber}` : "week:none";
    const dayKey = date ? getLocalDayKey(date) : "__unknown__";
    const key = `group:${dayKey}:${scheduleId}:${weekKey}`;

    let group = groupByKey.get(key);
    if (!group) {
      let dateLabel = date ? dateLabelsByTime.get(item.dayTime) : unknownDate;
      if (dateLabel === undefined) {
        dateLabel = formatOccurrenceDayLabel(date, lang, todaySortTime) || formatTaskCardDate(date, lang);
        dateLabelsByTime.set(item.dayTime, dateLabel);
      }
      group = {
        key,
        meta: {
          key,
          scheduleId,
          scheduleName,
          scheduleColor: entry?.scheduleColor,
          sortTime: item.dayTime,
          weekLabel: showWeek ? t("common.week", lang, { week: String(weekNumber) }) : "",
          weekNumber: showWeek ? weekNumber : null,
          dateLabel,
          done: 0,
          total: 0,
        },
        firstIndex: entryIndex,
        items: [],
      };
      groupByKey.set(key, group);
      groups.push(group);
    }
    group.meta.total += 1;
    if (item.completed) group.meta.done += 1;
    if (matchesStatus(item, status)) group.items.push(item);
  });

  const isDateDescending = prefs.sortBy === "date_desc";
  const showTodayMarker = prefs.sortBy === "date_asc" || prefs.sortBy === "date_desc";
  let todayMarkerInserted = false;
  const pushTodayMarker = (beforeToday = false) => {
    if (!showTodayMarker || todayMarkerInserted) return;
    rows.push({
      type: "todayMarker",
      key: TODAY_MARKER_KEY,
      label: beforeToday ? null : t("common.today", lang),
      sortTime: todaySortTime,
    });
    todayMarkerInserted = true;
  };

  groups
    .filter(group => group.items.length)
    .sort((left, right) => {
      const dateDiff = isDateDescending
        ? right.meta.sortTime - left.meta.sortTime
        : left.meta.sortTime - right.meta.sortTime;
      return (
        dateDiff
        || getActiveScheduleSortRank(left.meta.scheduleId, activeScheduleId)
          - getActiveScheduleSortRank(right.meta.scheduleId, activeScheduleId)
        || compareText(left.meta.scheduleName, right.meta.scheduleName, locale)
        || (left.meta.weekNumber || 0) - (right.meta.weekNumber || 0)
        || left.firstIndex - right.firstIndex
      );
    })
    .forEach((group) => {
      if (showTodayMarker && !todayMarkerInserted) {
        const passedToday = isDateDescending
          ? group.meta.sortTime <= todaySortTime
          : group.meta.sortTime >= todaySortTime;
        if (passedToday) pushTodayMarker(group.meta.sortTime === todaySortTime);
      }

      rows.push({
        type: "daySeparator",
        key: `separator:${group.key}`,
        meta: group.meta,
      });

      group.items
        .sort((left, right) => compareItems(left, right, prefs, locale))
        .forEach(({ entry }, itemIndex) => {
          rows.push({
            type: "task",
            key: `task:${group.key}:${entry.scheduleId}:${entry.task?.id || itemIndex}`,
            entry,
          });
        });
    });

  pushTodayMarker();
  return rows;
};

const buildCategoryGroupedRows = (items, prefs, { lang, activeScheduleId, locale, status }) => {
  const rows = [];
  const groups = [];
  const groupByKey = new Map();
  const untitled = t("common.untitled", lang);
  const noSubjectLabel = t("tasks.editor.no_subject", lang);

  items.forEach((item) => {
    const { entry, entryIndex } = item;
    const isSubjectGroup = prefs.groupBy === "subject";
    const key = isSubjectGroup
      ? `subject:${item.subjectKey}`
      : `schedule:${entry?.scheduleId || "__schedule__"}`;

    let group = groupByKey.get(key);
    if (!group) {
      const scheduleName = entry?.scheduleName || untitled;
      group = {
        key,
        hasSubject: isSubjectGroup ? !!entry?.subject?.name : true,
        scheduleId: entry?.scheduleId || "__schedule__",
        title: isSubjectGroup ? (entry?.subject?.name || noSubjectLabel) : scheduleName,
        subtitle: isSubjectGroup ? scheduleName : "",
        accentColor: isSubjectGroup
          ? (entry?.subject?.color || entry?.scheduleColor)
          : entry?.scheduleColor,
        icon: isSubjectGroup ? entry?.subject?.icon : null,
        done: 0,
        total: 0,
        firstIndex: entryIndex,
        items: [],
      };
      groupByKey.set(key, group);
      groups.push(group);
    }
    group.total += 1;
    if (item.completed) group.done += 1;
    if (matchesStatus(item, status)) group.items.push(item);
  });

  groups
    .filter(group => group.items.length)
    .sort((left, right) => {
      if (prefs.groupBy === "schedule") {
        return (
          getActiveScheduleSortRank(left.scheduleId, activeScheduleId)
            - getActiveScheduleSortRank(right.scheduleId, activeScheduleId)
          || compareText(left.title, right.title, locale)
          || left.firstIndex - right.firstIndex
        );
      }
      const leftRank = left.hasSubject ? 0 : 1;
      const rightRank = right.hasSubject ? 0 : 1;
      return (
        leftRank - rightRank
        || compareText(left.title, right.title, locale)
        || compareText(left.subtitle, right.subtitle, locale)
        || left.firstIndex - right.firstIndex
      );
    })
    .forEach((group) => {
      rows.push({
        type: "groupHeader",
        key: `group:${group.key}`,
        meta: {
          key: group.key,
          title: group.title,
          subtitle: group.subtitle,
          accentColor: group.accentColor,
          done: group.done,
          total: group.total,
        },
      });
      group.items
        .sort((left, right) => compareItems(left, right, prefs, locale))
        .forEach(({ entry }, itemIndex) => {
          rows.push({
            type: "task",
            key: `task:${group.key}:${entry.scheduleId}:${entry.task?.id || itemIndex}`,
            entry,
          });
        });
    });

  return rows;
};

// `status` picks the tasks that get a row; group headers count the other ones too.
export const buildTaskViewRows = (
  entries = [],
  preferences = DEFAULT_TASK_VIEW_PREFERENCES,
  { lang = "uk", activeScheduleId = null, today = new Date(), status = "all" } = {},
) => {
  const prefs = normalizeTaskViewPreferences(preferences);
  const locale = getLocale(lang);
  const todayDate = parseTaskDayDate(today) || parseTaskDayDate(new Date());
  const todaySortTime = todayDate.getTime();
  const items = entries.map((entry, index) => getEntryMeta(entry, index, prefs.sortBy));
  if (!items.some(item => matchesStatus(item, status))) return [];

  if (prefs.groupBy === "none") {
    return items
      .filter(item => matchesStatus(item, status))
      .sort((left, right) => compareItems(left, right, prefs, locale))
      .map(({ entry }, itemIndex) => ({
        type: "task",
        key: `task:flat:${entry.scheduleId}:${entry.task?.id || itemIndex}`,
        entry,
      }));
  }

  if (prefs.groupBy === "subject" || prefs.groupBy === "schedule") {
    return buildCategoryGroupedRows(items, prefs, { lang, activeScheduleId, locale, status });
  }

  return buildDateGroupedRows(items, prefs, { lang, activeScheduleId, todaySortTime, locale, status });
};
