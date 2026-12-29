import { getTimeFormat } from "./timeFormat";
import {
  buildDayTimeline, buildScheduleSlots, calculateScheduleWeek, formatLocalDateKey, getLastMondayDate,
  getLessonTimeRange, getScheduleDayIndex, getScheduleWeekNumbers, parseScheduleCycleStart, parseTimeToMinutes,
} from "./scheduleTime";
import { createCalendarFile } from "./calendarFile";
import { getLinkOpenUrl } from "./contactData";
import { getLocale, normalizeLanguage, t } from "./i18n";
import { getDocumentBranding } from "../config/documentBranding";
import { getScheduleDisplayName } from "./scheduleDisplay";

const text = (value) => typeof value === "string" ? value.trim() : "";
const asList = (value) => Array.isArray(value) ? value : value ? [value] : [];
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));
const capitalize = (value) => value.charAt(0).toLocaleUpperCase() + value.slice(1);

export const SCHEDULE_EXPORT_DEFAULTS = {
  layout: "combined", paper: "a4", orientation: "auto", density: "comfortable", color: "accent",
  linkStyle: "label", csvSeparator: "comma", shareLocations: true, shareTypes: true,
  showEmptyDays: false, showNumbers: true, showCycleStart: true,
  includeWeekCalendar: false, showBranding: true, showClassCount: true, margins: "standard",
  shareTeachers: true, shareLinks: true, shareNotes: false, shareAuthorName: false,
};

export const SCHEDULE_EXPORT_CHOICES = {
  layout: ["combined", "grid", "agenda"],
  paper: ["a4", "letter"],
  orientation: ["auto", "landscape", "portrait"],
  density: ["compact", "comfortable", "large"],
  margins: ["narrow", "standard", "wide"],
  color: ["accent", "mono"],
  linkStyle: ["label", "full"],
  csvSeparator: ["comma", "semicolon", "tab"],
};

const PAGE_MARGINS = {
  narrow: { horizontal: 22, top: 18, bottom: 22 },
  standard: { horizontal: 34, top: 28, bottom: 32 },
  wide: { horizontal: 48, top: 40, bottom: 44 },
};

export const SCHEDULE_EXPORT_CALENDAR_PRESETS = ["4", "8", "16", "26", "custom"];

const parseCalendarDate = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00`);
  return !Number.isNaN(date.getTime()) && formatLocalDateKey(date) === value ? date : null;
};

export const getSavedScheduleExportOptions = (saved) => {
  const options = {};
  for (const [key, defaultValue] of Object.entries(SCHEDULE_EXPORT_DEFAULTS)) {
    const value = saved?.[key];
    if (typeof defaultValue === "boolean" ? typeof value === "boolean" : SCHEDULE_EXPORT_CHOICES[key].includes(value)) {
      options[key] = value;
    }
  }
  if (SCHEDULE_EXPORT_CALENDAR_PRESETS.includes(saved?.calendarPreset)) options.calendarPreset = saved.calendarPreset;
  if (parseCalendarDate(saved?.calendarFrom)) options.calendarFrom = saved.calendarFrom;
  if (parseCalendarDate(saved?.calendarTo)) options.calendarTo = saved.calendarTo;
  if (Array.isArray(saved?.selectedWeeks)) options.selectedWeeks = saved.selectedWeeks.filter(Number.isInteger);
  return options;
};

export const getScheduleExportCalendarRange = (schedule, weeks = 16, from, upcoming = false) => {
  const anchor = parseScheduleCycleStart(schedule?.starting_week);
  const start = (from instanceof Date && !Number.isNaN(from.getTime()) ? from : parseCalendarDate(from))
    || (upcoming && !(anchor > new Date()) ? new Date() : anchor) || getLastMondayDate();
  const end = new Date(start);
  end.setDate(end.getDate() + weeks * 7 - 1);
  return { calendarFrom: formatLocalDateKey(start), calendarTo: formatLocalDateKey(end) };
};

export const parseScheduleExportRange = (schedule, options) => {
  const defaults = getScheduleExportCalendarRange(schedule);
  const from = parseCalendarDate(options.calendarFrom ?? defaults.calendarFrom);
  const to = parseCalendarDate(options.calendarTo ?? defaults.calendarTo);
  const span = from && to ? Math.round((to - from) / 86400000) : -1;
  if (span < 0 || span >= 366) throw new Error("invalid_week_calendar_range");
  const anchor = parseScheduleCycleStart(schedule?.starting_week);
  if (!anchor && getScheduleWeekNumbers(schedule?.repeat).length > 1) throw new Error("week_calendar_missing_anchor");
  return { from, to, anchor };
};

export const buildScheduleWeekCalendar = (schedule, language, options = {}) => {
  if (!options.includeWeekCalendar) return null;
  const { from, to, anchor } = parseScheduleExportRange(schedule, options);
  if (!anchor) throw new Error("week_calendar_missing_anchor");
  const lang = normalizeLanguage(language);
  const dateFormat = new Intl.DateTimeFormat(getLocale(lang), { day: "2-digit", month: "short", year: "numeric" });
  const rows = [];
  for (let date = new Date(from); date <= to; date.setDate(date.getDate() + 1)) {
    if (!rows.length || date.getDay() === anchor.getDay()) {
      const week = calculateScheduleWeek(schedule, date);
      rows.push({ number: rows.length + 1, from: formatLocalDateKey(date), to: formatLocalDateKey(date), week, weekTitle: t("common.week", lang, { week }) });
    } else rows[rows.length - 1].to = formatLocalDateKey(date);
  }
  rows.forEach(row => { row.period = `${dateFormat.format(parseCalendarDate(row.from))} — ${dateFormat.format(parseCalendarDate(row.to))}`; });
  const cycleDate = new Intl.DateTimeFormat(getLocale(lang), { dateStyle: "long" }).format(anchor);
  return {
    title: t("share.week_calendar_title", lang),
    period: `${dateFormat.format(from)} — ${dateFormat.format(to)}`,
    description: t("share.week_calendar_basis", lang, { date: cycleDate, count: getScheduleWeekNumbers(schedule.repeat).length }),
    selectionNote: Array.isArray(options.selectedWeeks) && getScheduleWeekNumbers(schedule.repeat).some(week => !options.selectedWeeks.includes(week))
      ? t("share.week_calendar_selection_note", lang) : "",
    columns: [t("share.week_calendar_number", lang), t("share.week_calendar_period", lang), t("share.week_calendar_cycle", lang)],
    rows,
  };
};

export const getScheduleExportSettings = (overrides = {}) => {
  const options = { ...SCHEDULE_EXPORT_DEFAULTS, ...overrides };
  const layout = ["agenda", "combined"].includes(options.layout) ? options.layout : "grid";
  const orientation = ["portrait", "landscape"].includes(options.orientation)
    ? options.orientation : layout === "agenda" ? "portrait" : "landscape";
  const paper = options.paper === "letter" ? "letter" : "a4";
  const dimensions = paper === "letter" ? [612, 792] : [595.28, 841.89];
  const density = ["compact", "large"].includes(options.density) ? options.density : "comfortable";
  return {
    layout, orientation, paper, density, is24Hour: options.is24Hour !== false,
    margins: PAGE_MARGINS[SCHEDULE_EXPORT_CHOICES.margins.includes(options.margins) ? options.margins : "standard"],
    fontSize: density === "compact" ? 9 : density === "large" ? 12 : 10,
    width: dimensions[orientation === "landscape" ? 1 : 0],
    height: dimensions[orientation === "landscape" ? 0 : 1],
    color: options.color !== "mono", fullUrls: options.linkStyle === "full",
    showNumbers: options.showNumbers !== false, showEmptyDays: options.showEmptyDays === true,
    showBranding: options.showBranding !== false, showClassCount: options.showClassCount !== false,
    csvSeparator: options.csvSeparator === "semicolon" ? ";" : options.csvSeparator === "tab" ? "\t" : ",",
  };
};

export const buildScheduleExport = (schedule, language, options = {}) => {
  if (!schedule || typeof schedule !== "object" || Array.isArray(schedule)
    || (schedule.schedule != null && !Array.isArray(schedule.schedule))) throw new Error("invalid_schedule");
  const lang = normalizeLanguage(language);
  const settings = getScheduleExportSettings(options);
  const clock = getTimeFormat(settings.is24Hour);
  const grid = schedule.schedule || [];
  const subjects = new Map((schedule.subjects || []).map((item) => [item.id, item]));
  const teachers = new Map((schedule.teachers || []).map((item) => [item.id, item]));
  const links = new Map((schedule.links || []).map((item) => [item.id, item]));
  const weekday = new Intl.DateTimeFormat(getLocale(lang), { weekday: "long", timeZone: "UTC" });
  const startDate = parseScheduleCycleStart(schedule.starting_week);
  const cycleStart = options.showCycleStart !== false && startDate
    ? t("share.cycle_start", lang, { date: new Intl.DateTimeFormat(getLocale(lang), { dateStyle: "long" }).format(startDate) }) : "";
  const weekNumbers = getScheduleWeekNumbers(schedule.repeat).filter((week) => (
    !Array.isArray(options.selectedWeeks) || options.selectedWeeks.includes(week)
  ));
  if (!weekNumbers.length) throw new Error("no_export_weeks");
  const slots = buildScheduleSlots(schedule.start_time || "08:30", Number(schedule.duration) || 45, schedule.breaks, schedule.slotDurations);
  const calendarPositions = new Map();
  const describeLessons = (lessons, oneTime = false) => {
    const classes = buildDayTimeline(schedule, Array.isArray(lessons) ? lessons : [], undefined, slots)
      .filter((entry) => entry.type === "lesson");
    // Keep source positions only when one-time edits could change a parallel class's UID.
    const keepPositions = oneTime ? calendarPositions.size > 0 : schedule.dateLessons?.length;
    return classes.map(({ lesson }, index) => {
      const subject = subjects.get(lesson.subjectId) || {};
      const instance = lesson.data;
      const teacherIds = asList(instance.teachers ?? instance.teacher ?? subject.teachers ?? subject.teacher);
      const linkIds = asList(instance.links ?? instance.link ?? subject.links ?? subject.link);
      const lessonLinks = options.shareLinks !== false ? linkIds.flatMap((id) => {
        const link = links.get(id);
        const url = link && getLinkOpenUrl(link);
        if (!url || !/^https?:\/\//i.test(url)) return [];
        let host;
        try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { return []; }
        const label = text(link.label || link.name) || (host === "zoom.us" || host.endsWith(".zoom.us") ? "Zoom" : host);
        return [{ url, label, display: settings.fullUrls ? url : label }];
      }) : [];
      const typeValue = text(instance.type ?? subject.type);
      const typeKey = "schedule.lesson_types." + typeValue;
      const translatedType = typeValue ? t(typeKey, lang) : "";
      const type = options.shareTypes !== false ? translatedType === typeKey ? typeValue : translatedType : "";
      const location = options.shareLocations !== false
        ? [text(instance.building ?? subject.building), text(instance.room ?? subject.room)].filter(Boolean).join(", ") : "";
      const teacher = options.shareTeachers !== false ? teacherIds.map((id) => text(teachers.get(id)?.name)).filter(Boolean).join(", ") : "";
      const note = options.shareNotes === true ? text(instance.note ?? subject.note) : "";
      const item = {
        start: lesson.timeInfo.start, end: lesson.timeInfo.end,
        time: clock.range(lesson.timeInfo.start, lesson.timeInfo.end), number: lesson.slotNumber,
        title: text(subject.name) || t("common.subject", lang), icon: text(subject.icon),
        type, location, teacher, note, links: lessonLinks,
        details: [type, location, teacher, note].filter(Boolean),
      };
      if (keepPositions && (oneTime || item.start === classes[index - 1]?.lesson.timeInfo.start
        || item.start === classes[index + 1]?.lesson.timeInfo.start)) {
        calendarPositions.set(item, `${lesson.index}:${lesson.subjectId}`);
      }
      return item;
    });
  };
  const weeks = weekNumbers.map((week) => ({
    number: week, title: t("common.week", lang, { week }),
    days: Array.from({ length: 7 }, (_, dayIndex) => ({
      index: dayIndex,
      title: capitalize(weekday.format(new Date(Date.UTC(2024, 0, 1 + dayIndex)))),
      lessons: describeLessons(grid[dayIndex]?.[`week${week}`]),
    })),
  }));
  const activeDays = new Set(weeks.flatMap((week) => week.days.filter((day) => day.lessons.length).map((day) => day.index)));
  if (!settings.showEmptyDays && activeDays.size) weeks.forEach((week) => { week.days = week.days.filter((day) => activeDays.has(day.index)); });
  const oneTimeDays = new Map();
  for (const entry of Array.isArray(schedule.dateLessons) ? schedule.dateLessons : []) {
    if (Array.isArray(entry?.lessons) && !oneTimeDays.has(entry.date)) {
      oneTimeDays.set(entry.date, describeLessons(entry.lessons, true));
    }
  }
  const excludedColumns = { lesson_number: !settings.showNumbers, lesson_type: options.shareTypes === false,
    location: options.shareLocations === false, teacher: options.shareTeachers === false,
    links: options.shareLinks === false, notes: options.shareNotes !== true };
  return {
    title: getScheduleDisplayName(schedule, lang, t("common.schedule", lang)),
    author: options.shareAuthorName ? text(options.authorName) : "",
    cycleStart, lang, settings, weeks, empty: t("share.no_classes", lang),
    oneTimeDays, calendarPositions,
    weekCalendar: buildScheduleWeekCalendar(schedule, lang, options),
    columns: [t("share.time", lang), t("common.subject", lang), t("share.details", lang)],
    csvColumns: ["week_column", "day", "start", "end", "lesson_number", "subject", "lesson_type", "location", "teacher", "links", "notes"]
      .filter((key) => !excludedColumns[key]).map((key) => ({ key, title: t("share." + key, lang) })),
  };
};

const getMinuteRange = ({ start, end }) => {
  const from = parseTimeToMinutes(start) ?? 0;
  const to = parseTimeToMinutes(end) ?? from;
  return { from, to: to < from ? to + 24 * 60 : Math.max(to, from + 1) };
};

const overlaps = (left, right) => left.from < right.to && right.from < left.to;

// The rows of a grid never overlap: slots come first, then the times of other classes where no row is yet. A class that
// matches no single row, longer than a slot or at a time of its own, stands in the first row it takes up; in the
// others it is only `continued`, so none of them looks free.
export const getScheduleExportRows = (week) => {
  const times = new Map();
  week.days.forEach((day) => day.lessons.forEach((lesson) => {
    const known = times.get(lesson.time);
    times.set(lesson.time, { time: lesson.time, start: lesson.start, end: lesson.end, range: getMinuteRange(lesson), slot: !!(known?.slot || lesson.number) });
  }));
  const rows = [];
  [...times.values()].sort((a, b) => b.slot - a.slot || a.range.to - b.range.to || b.range.from - a.range.from)
    .forEach((time) => { if (!rows.some((row) => overlaps(row.range, time.range))) rows.push(time); });
  rows.sort((a, b) => a.range.from - b.range.from);
  const days = week.days.map((day) => day.lessons.map((lesson) => {
    const range = getMinuteRange(lesson);
    return { lesson, rows: rows.filter((row) => overlaps(row.range, range)) };
  }));
  return rows.map((row) => ({
    time: row.time, start: row.start, end: row.end,
    cells: days.map((lessons) => ({
      lessons: lessons.filter((item) => item.rows[0] === row).map((item) => item.lesson),
      continued: lessons.filter((item) => item.rows.indexOf(row) > 0).map((item) => item.lesson),
    })),
  }));
};

export const isScheduleExportRowTime = (row, lesson) => row.start === lesson.start && row.end === lesson.end;

export const getScheduleExportContent = (document) => {
  const populatedWeeks = [];
  const emptyWeeks = [];
  for (const week of document.weeks) {
    if (week.days.some(day => day.lessons.length)) populatedWeeks.push(week);
    else emptyWeeks.push(week.number);
  }
  const emptyWeeksSummary = emptyWeeks.length
    ? t("share.empty_weeks_summary", document.lang, { count: emptyWeeks.length, weeks: emptyWeeks.join(", ") }) : "";
  if (document.settings.layout !== "combined") return { sections: populatedWeeks, emptyWeeksSummary };
  const sections = [];
  for (let index = 0; index < populatedWeeks.length; index += 2) {
    const weeks = populatedWeeks.slice(index, index + 2);
    if (weeks.length === 1) { sections.push(weeks[0]); continue; }
    sections.push({
      title: t("share.week_pair", document.lang, { first: weeks[0].number, second: weeks[1].number }),
      weeks,
      days: weeks[0].days.map(day => ({ ...day, lessons: weeks.flatMap(week => week.days.find(item => item.index === day.index)?.lessons || []) })),
    });
  }
  return { sections, emptyWeeksSummary };
};

export const getScheduleExportCombinedRows = (section) => getScheduleExportRows(section).flatMap(row => {
  const cells = section.days.map((day, dayIndex) => {
    const variants = section.weeks.map(week => {
      const lessons = week.days.find(item => item.index === day.index)?.lessons || [];
      const ofWeek = lesson => lessons.includes(lesson);
      const cell = row.cells[dayIndex];
      return { lessons: cell.lessons.filter(ofWeek), continued: cell.continued.filter(ofWeek) };
    });
    return { variants, shared: JSON.stringify(variants[0]) === JSON.stringify(variants[1]) };
  });
  const split = cells.some(cell => !cell.shared);
  return (split ? section.weeks : section.weeks.slice(0, 1)).map((week, index) => ({
    start: row.start, end: row.end,
    weeks: split ? [week.number] : section.weeks.map(item => item.number),
    timeRowSpan: index ? 0 : split ? 2 : 1,
    cells: cells.map(cell => ({
      rowSpan: split && cell.shared ? index ? 0 : 2 : 1,
      shared: cell.shared,
      ...(cell.shared && index ? { lessons: [], continued: [] } : cell.variants[index]),
    })),
  }));
});

export const getScheduleExportRecords = (document) => document.weeks.flatMap((week) => week.days.flatMap((day) => day.lessons.map((lesson) => ({
  week_column: week.number, day: day.title, start: lesson.start, end: lesson.end,
  lesson_number: lesson.number || "", subject: lesson.title, lesson_type: lesson.type,
  location: lesson.location, teacher: lesson.teacher, links: lesson.links, notes: lesson.note,
}))));

export const scheduleExportToText = (document) => [
  document.title, document.author, document.cycleStart,
  ...document.weeks.flatMap((week) => ["", week.title, ...week.days.flatMap((day) => (
    !document.settings.showEmptyDays && !day.lessons.length ? [] : ["", day.title,
      ...(day.lessons.length ? day.lessons.map((lesson) => [
        `${document.settings.showNumbers && lesson.number ? lesson.number + ". " : ""}${lesson.time} · ${lesson.title}`,
        ...lesson.details.map((detail) => `  ${detail}`), ...lesson.links.map((link) => `  ${link.label}: ${link.url}`),
      ].join("\n")) : [document.empty]),
    ]
  )), ...(!week.days.some((day) => day.lessons.length) && !document.settings.showEmptyDays ? [document.empty] : [])]),
].filter((line) => line !== undefined && line !== null).join("\n");

export const scheduleExportToCsv = (document) => {
  const clock = getTimeFormat(document.settings.is24Hour);
  const cell = (value) => {
    const safe = /^[\s\uFEFF]*[=+@\-]/.test(value) ? `'${value}` : value;
    return `"${String(safe).replace(/"/g, '""')}"`;
  };
  const rows = [document.csvColumns.map((column) => column.title)];
  getScheduleExportRecords(document).forEach((record) => rows.push(document.csvColumns.map((column) => (
    column.key === "start" || column.key === "end" ? clock.time(record[column.key])
      : column.key === "links" ? record.links.map((link) => link.url).join("\n") : record[column.key]
  ))));
  return "\uFEFF" + rows.map((row) => row.map(cell).join(document.settings.csvSeparator)).join("\r\n");
};

// Moving one of several simultaneous classes leaves a hole in the one-time day.
// Reserve its UID suffix so a sibling cannot take over the removed calendar event.
const parallelClassNumbers = (regular, override, positions, date) => {
  const groups = new Map();
  for (const lesson of regular) {
    if (!positions.has(lesson)) continue;
    const { start, end } = getLessonTimeRange(date, lesson);
    if (!start || !end || end <= start) continue;
    if (!groups.has(lesson.start)) groups.set(lesson.start, []);
    groups.get(lesson.start).push(positions.get(lesson));
  }
  return override.map(lesson => {
    const group = groups.get(lesson.start);
    if (!group || group.length < 2) return undefined;
    const position = positions.get(lesson);
    const number = group.indexOf(position);
    return number < 0 ? group.push(position) - 1 : number;
  });
};

// Every class is its own UTC event, so clock changes, one-time days and cycles of any length need no recurrence rules.
export const scheduleExportToCalendar = (schedule, document, options = {}) => {
  const { from, to } = parseScheduleExportRange(schedule, options);
  const events = [];
  const weeks = new Map(document.weeks.map(week => [week.number, week]));
  for (let date = new Date(from); date <= to; date.setDate(date.getDate() + 1)) {
    const week = weeks.get(calculateScheduleWeek(schedule, date));
    if (!week) continue;
    const key = formatLocalDateKey(date);
    const dayIndex = getScheduleDayIndex(date);
    const regular = week.days.find((day) => day.index === dayIndex)?.lessons;
    const override = document.oneTimeDays.get(key);
    const lessons = override ?? regular;
    if (!lessons?.length) continue;
    const numbers = override && regular?.some(item => document.calendarPositions.has(item))
      ? parallelClassNumbers(regular, override, document.calendarPositions, date) : null;
    const starts = new Map();
    for (let index = 0; index < lessons.length; index += 1) {
      const lesson = lessons[index];
      const { start, end } = getLessonTimeRange(date, lesson);
      if (!start || !end || end <= start) continue;
      // The same class keeps its ID in the next file, so an import can recognize it.
      const parallel = numbers?.[index] ?? starts.get(lesson.start) ?? 0;
      starts.set(lesson.start, parallel + 1);
      events.push({
        uid: `planit-${schedule.id}-${key}-${lesson.start.replace(":", "")}${parallel ? `-${parallel}` : ""}`, start, end,
        title: [lesson.title, lesson.type].filter(Boolean).join(" · "), location: lesson.location,
        description: [lesson.teacher, lesson.note, ...lesson.links.map((link) => `${link.label}: ${link.url}`)].filter(Boolean).join("\n"),
      });
    }
  }
  if (!events.length) throw new Error("no_calendar_classes");
  return createCalendarFile("Schedule", events);
};

export const scheduleExportToHtml = (document) => {
  const { settings } = document;
  const clock = getTimeFormat(settings.is24Hour);
  const { sections, emptyWeeksSummary } = getScheduleExportContent(document);
  const brand = settings.showBranding ? getDocumentBranding(settings.color) : null;
  const lines = (value) => escapeHtml(value).replace(/\n/g, "<br>");
  const card = (lesson, row = lesson) => `<div class="lesson"><div class="subject">${settings.showNumbers && lesson.number ? `<span class="number">${lesson.number}</span> ` : ""}${lines(lesson.title)}</div>
${isScheduleExportRowTime(row, lesson) ? "" : `<div class="own-time">${escapeHtml(lesson.time)}</div>`}
${lesson.type ? `<div class="type">${lines(lesson.type)}</div>` : ""}
${lesson.location ? `<div class="detail">${escapeHtml(t("share.location", document.lang))}: ${lines(lesson.location)}</div>` : ""}
${lesson.teacher ? `<div class="detail">${lines(lesson.teacher)}</div>` : ""}
${lesson.note ? `<div class="note">${lines(lesson.note)}</div>` : ""}
${lesson.links.map((link) => `<a href="${escapeHtml(link.url)}">${lines(link.display)}</a>`).join("<br>")}</div>`;
  const gridCell = (cell, row) => [
    ...cell.continued.map((lesson) => `<div class="lesson continued"><div>${lines(lesson.title)}</div><div class="own-time">${escapeHtml(t("share.until", document.lang, { time: clock.time(lesson.end) }))}</div></div>`),
    ...cell.lessons.map((lesson) => card(lesson, row)),
  ].join("") || '<span class="dash">—</span>';
  const masthead = `<header><div class="brand"><span>${escapeHtml(t("common.schedule", document.lang))}</span>${brand ? `<img src="${brand.image}" alt="${brand.name}" width="${brand.width}" height="${brand.height}" style="width:${brand.width}pt;height:${brand.height}pt">` : ""}</div><h1>${lines(document.title)}</h1>
${document.author || document.cycleStart ? `<p class="meta">${[document.author, document.cycleStart].filter(Boolean).map(lines).join(" · ")}</p>` : ""}</header>`;
  const grid = (week) => {
    const rows = getScheduleExportRows(week);
    return `<table class="grid"><colgroup><col style="width:76pt">${week.days.map(() => "<col>").join("")}</colgroup><thead><tr><th scope="col"><small>${escapeHtml(week.title)}</small><br>${escapeHtml(document.columns[0])}</th>${week.days.map((day) => `<th scope="col">${escapeHtml(day.title)}</th>`).join("")}</tr></thead><tbody>
${rows.map((row) => `<tr><th scope="row" class="time">${clock.time(row.start)}<br><span>${clock.time(row.end)}</span></th>${row.cells.map((cell) => `<td>${gridCell(cell, row)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  };
  const combinedGrid = (section) => {
    const rows = getScheduleExportCombinedRows(section);
    return `<table class="grid combined"><colgroup><col style="width:64pt"><col style="width:58pt">${section.days.map(() => "<col>").join("")}</colgroup><thead><tr><th scope="col">${escapeHtml(document.columns[0])}</th><th scope="col">${escapeHtml(t("share.week_column", document.lang))}</th>${section.days.map(day => `<th scope="col">${escapeHtml(day.title)}</th>`).join("")}</tr></thead>
${rows.map(row => `${row.timeRowSpan ? '<tbody class="time-group">' : ""}<tr>${row.timeRowSpan ? `<th scope="row" rowspan="${row.timeRowSpan}" class="time">${clock.time(row.start)}<br><span>${clock.time(row.end)}</span></th>` : ""}<th scope="row" class="cycle-week">${row.weeks.join(", ")}</th>${row.cells.map(cell => cell.rowSpan ? `<td rowspan="${cell.rowSpan}" class="${!cell.shared ? "week-specific" : ""}">${gridCell(cell, row)}</td>` : "").join("")}</tr>${row.timeRowSpan === 2 ? "" : "</tbody>"}`).join("")}</table>`;
  };
  const agenda = (week) => week.days.map((day) => !settings.showEmptyDays && !day.lessons.length ? "" : `<section class="day">${day.lessons.length
    ? `<table class="agenda"><colgroup><col style="width:100pt"><col></colgroup><thead><tr><th colspan="2"><h3>${escapeHtml(day.title)}<span>${escapeHtml(week.title)} · ${lines(document.title)}</span></h3></th></tr></thead><tbody>${day.lessons.map((lesson) => `<tr><th scope="row" class="time">${clock.time(lesson.start)}<br><span>${clock.time(lesson.end)}</span></th><td>${card(lesson)}</td></tr>`).join("")}</tbody></table>`
    : `<h3>${escapeHtml(day.title)}</h3><p class="empty">${escapeHtml(document.empty)}</p>`}</section>`).join("");
  const summary = emptyWeeksSummary ? `<p class="empty-weeks">${escapeHtml(emptyWeeksSummary)}</p>` : "";
  const calendar = document.weekCalendar;
  const calendarHtml = calendar ? `<section class="week week-calendar">${masthead}${sections.length ? "" : summary}<h2>${escapeHtml(calendar.title)}</h2><p class="calendar-period">${escapeHtml(calendar.period)}</p><p class="meta">${escapeHtml(calendar.description)}</p>
${calendar.selectionNote ? `<p class="meta">${escapeHtml(calendar.selectionNote)}</p>` : ""}<table><colgroup><col style="width:36pt"><col><col style="width:120pt"></colgroup><thead><tr>${calendar.columns.map(title => `<th scope="col">${escapeHtml(title)}</th>`).join("")}</tr></thead><tbody>
${calendar.rows.map(row => `<tr><td>${row.number}</td><td>${escapeHtml(row.period)}</td><th scope="row" class="cycle-week ${row.week % 2 ? "cycle-odd" : ""}">${escapeHtml(row.weekTitle)}</th></tr>`).join("")}</tbody></table></section>` : "";
  const scheduleHtml = sections.map((week, index) => `<section class="week">${masthead}${index === 0 ? summary : ""}<div class="week-heading"><h2>${escapeHtml(week.title)}</h2>${settings.showClassCount ? `<span>${escapeHtml(t("share.lesson_count", document.lang, { count: week.days.reduce((sum, day) => sum + day.lessons.length, 0) }))}</span>` : ""}</div>
${week.weeks ? combinedGrid(week) : settings.layout !== "agenda" ? grid(week) : agenda(week)}</section>`).join("");
  const body = scheduleHtml + calendarHtml || `<section class="week">${masthead}${summary}</section>`;
  return `<!DOCTYPE html><html lang="${document.lang}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><title>${escapeHtml(document.title)}</title><style>
@page { size: ${settings.width}pt ${settings.height}pt; margin: ${settings.margins.top}pt ${settings.margins.horizontal}pt ${settings.margins.bottom}pt; }
* { box-sizing: border-box; } body { font: ${settings.fontSize}pt/1.35 Arial, sans-serif; color: #172536; margin: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
header { margin-bottom: 8pt; } .brand { display: flex; align-items: center; justify-content: space-between; font-size: 8pt; line-height: 1.2; border-bottom: .5pt solid ${settings.color ? "#D9E1E8" : "#DDD"}; padding-bottom: 4pt; margin-bottom: 5pt; }
.brand span { color: #637184; letter-spacing: 1pt; text-transform: uppercase; } h1 { color: #172536; font-size: 22pt; line-height: 1.15; margin: 5pt 0 4pt; overflow-wrap: anywhere; }
.meta { color: #536174; font-size: 8.5pt; margin: 4pt 0 0; } h2 { font-size: 14pt; line-height: 1.2; margin: 0 0 6pt; } h3 { font-size: 12pt; margin: 14pt 0 5pt; break-after: avoid; }
.empty-weeks { color: ${settings.color ? "#536174" : "#555"}; margin: 4pt 0 10pt; break-after: avoid; }
.week + .week { break-before: page; } .week-heading { display: flex; justify-content: space-between; align-items: baseline; gap: 16pt; } .week-heading span { font-size: 9pt; color: #637184; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; } th,td { vertical-align: top; text-align: left; border: .6pt solid #D9E1E8; padding: ${settings.density === "compact" ? 5 : settings.density === "large" ? 9 : 6}pt; overflow-wrap: anywhere; }
thead th { background: ${settings.color ? "#EAF3F5" : "#EEEEEE"}; font-weight: 700; font-size: 9.5pt; padding: 9pt 7pt; } thead { display: table-header-group; }
tr,.time-group { break-inside: avoid; } .time { background: #F5F7F9; font-size: 10pt; font-weight: 700; white-space: nowrap; font-variant-numeric: tabular-nums; } .time span { color: #637184; font-weight: 400; }
.week-specific { background: ${settings.color ? "#F3F8FA" : "#FAFAFA"}; }
.subject { font-weight: 700; line-height: 1.2; } .number { color: ${settings.color ? "#176B78" : "#4B4B4B"}; font-size: 8pt; } .detail,.type { font-size: .9em; color: #46566A; margin-top: 3pt; } .type { font-style: italic; }
.own-time { color: ${settings.color ? "#176B78" : "#333"}; font-size: .9em; font-weight: 700; margin-top: 3pt; font-variant-numeric: tabular-nums; } .continued { color: #46566A; } .continued .own-time { font-weight: 400; margin-top: 1pt; }
.lesson + .lesson { border-top: .6pt solid #D9E1E8; padding-top: 7pt; margin-top: 7pt; } .note { font-size: .9em; margin-top: 6pt; white-space: normal; } a { display: inline-block; color: ${settings.color ? "#086A85" : "#303030"}; text-decoration: underline; margin-top: 3pt; font-size: .9em; overflow-wrap: anywhere; }
.dash,.empty { color: #637184; } .dash { font-size: 12pt; } .agenda td,.agenda th { border-left: 0; border-right: 0; } .agenda thead th { background: white; border: 0; padding: 12pt 0 5pt; } .agenda h3 { margin: 0; display: flex; justify-content: space-between; align-items: baseline; gap: 12pt; } .agenda h3 span { font-size: 8pt; font-weight: 400; color: #637184; }
.calendar-period { font-size: 10pt; color: ${settings.color ? "#176B78" : "#333"}; margin: 5pt 0; } .week-calendar table { margin-top: 10pt; } .week-calendar th,.week-calendar td { padding: 4pt 6pt; font-size: ${settings.fontSize}pt; } .cycle-week { color: ${settings.color ? "#176B78" : "#333"}; background: ${settings.color ? "#F3F6F9" : "#F8F8F8"}; } .cycle-odd { background: ${settings.color ? "#EAF3F5" : "#EEE"}; }
${!settings.color ? "body,h1,h2,h3 { color: #222; } .meta,.detail,.continued,.type,.time span,.brand span,.empty,.dash,.week-heading span { color: #555; } .time { background: #F5F5F5; } th,td,.lesson + .lesson { border-color: #DDD; }" : ""}
</style></head><body>${body}</body></html>`;
};
