import { getTimeFormat } from "../utils/timeFormat";
import { Platform, Share } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { buildScheduleExport, getScheduleExportRows, getScheduleExportContent, getScheduleExportCombinedRows, isScheduleExportRowTime, scheduleExportToCalendar, scheduleExportToCsv, scheduleExportToText } from "../utils/scheduleExport";
import { createScheduleSpreadsheet } from "../utils/scheduleSpreadsheet";
import { t } from "../utils/i18n";
import { generateId } from "../utils/idGenerator";
import { downloadWebFile, shareLocalFile, SHARED_FILE_CACHE_DIR } from "./fileSharingService";
import { exportSchedulePdf } from "./schedulePdfService";
import { DOCUMENT_BRAND_NAME, getDocumentBranding } from "../config/documentBranding";
import { createScheduleBackup } from '../utils/scheduleValidation';

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const createScheduleWordDocument = async (document) => {
  const { Document, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, HeadingLevel, Packer,
    ExternalHyperlink, Footer, PageNumber, TableLayoutType, BorderStyle, ImageRun, TabStopType } = await import("docx");
  const { settings } = document;
  const clock = getTimeFormat(settings.is24Hour);
  const brand = settings.showBranding ? getDocumentBranding(settings.color) : null;
  const { horizontal, top, bottom } = settings.margins;
  const accent = settings.color ? "176B78" : "303030";
  const fontSize = settings.fontSize * 2;
  const paragraph = (value, options = {}, run = {}) => new Paragraph({
    children: String(value).split("\n").map((line, index) => new TextRun({ text: line, ...(index ? { break: 1 } : {}), ...run,
      ...(!settings.color && run.color ? { color: run.color === "172536" ? "222222" : "555555" } : {}) })),
    spacing: { after: 40 }, ...options,
  });
  const lessonContent = (lesson, row = lesson, spaced = false) => [
    paragraph(`${settings.showNumbers && lesson.number ? lesson.number + ". " : ""}${lesson.title}`,
      spaced ? { spacing: { before: 160, after: 40 } } : {}, { bold: true }),
    ...(isScheduleExportRowTime(row, lesson) ? [] : [paragraph(lesson.time, {}, { bold: true, color: accent, size: fontSize - 2 })]),
    ...(lesson.type ? [paragraph(lesson.type, {}, { italics: true, color: "46566A", size: fontSize - 2 })] : []),
    ...(lesson.location ? [paragraph(`${t("share.location", document.lang)}: ${lesson.location}`, {}, { color: "46566A", size: fontSize - 2 })] : []),
    ...(lesson.teacher ? [paragraph(lesson.teacher, {}, { color: "46566A", size: fontSize - 2 })] : []),
    ...(lesson.note ? [paragraph(lesson.note)] : []),
    ...lesson.links.map((link) => new Paragraph({ spacing: { before: 60, after: 60 }, children: [new ExternalHyperlink({
      link: link.url, children: [new TextRun({ text: link.display, style: "Hyperlink", color: accent, underline: {}, size: fontSize - 2 })],
    })] })),
  ];
  const gridContent = ({ lessons, continued }, row) => [
    ...continued.flatMap((lesson) => [
      paragraph(lesson.title, {}, { color: "46566A" }),
      paragraph(t("share.until", document.lang, { time: clock.time(lesson.end) }), {}, { color: accent, size: fontSize - 2 }),
    ]),
    ...lessons.flatMap((lesson, index) => lessonContent(lesson, row, index + continued.length > 0)),
    ...(lessons.length || continued.length ? [] : [paragraph("—", {}, { color: "637184" })]),
  ];
  const cell = (children, header = false, time = false, rowSpan = 1) => new TableCell({
    children, rowSpan, margins: { top: settings.density === "compact" ? 90 : settings.density === "large" ? 150 : 120,
      bottom: settings.density === "compact" ? 90 : settings.density === "large" ? 150 : 120, left: 110, right: 110 },
    ...(header || time ? { shading: { fill: header ? settings.color ? "EAF3F5" : "EEEEEE" : settings.color ? "F5F7F9" : "F5F5F5" } } : {}),
  });
  const timeCell = (start, end, rowSpan = 1) => cell([
    paragraph(clock.time(start), {}, { bold: true, size: 20 }), paragraph(clock.time(end), {}, { color: "637184", size: 20 }),
  ], false, true, rowSpan);
  const contentWidth = Math.round((settings.width - horizontal * 2) * 20);
  const border = { style: BorderStyle.SINGLE, size: 4, color: settings.color ? "D9E1E8" : "DDDDDD" };
  const table = (widths, rows) => new Table({
    width: { size: contentWidth, type: WidthType.DXA }, layout: TableLayoutType.FIXED, columnWidths: widths,
    borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border }, rows,
  });
  const { sections, emptyWeeksSummary } = getScheduleExportContent(document);
  const meta = [document.author, document.cycleStart].filter(Boolean).join(" · ");
  const children = [];
  const appendMasthead = (newPage) => {
    children.push(new Paragraph({ children: [
      new TextRun({ text: t("common.schedule", document.lang).toLocaleUpperCase(document.lang), size: 16, color: settings.color ? "637184" : "555555" }),
      ...(brand ? [new TextRun({ text: "\t" }), new ImageRun({ type: "png", data: brand.image,
        transformation: { width: brand.width * 96 / 72, height: brand.height * 96 / 72 },
        altText: { name: brand.name, title: brand.name, description: brand.name },
      })] : [])],
      tabStops: [{ type: TabStopType.RIGHT, position: contentWidth }],
      border: { bottom: { color: settings.color ? "D9E1E8" : "DDDDDD", size: 4, style: BorderStyle.SINGLE, space: 4 } },
      pageBreakBefore: newPage, keepNext: true, spacing: { after: 100 },
    }));
    children.push(paragraph(document.title, { heading: HeadingLevel.TITLE, keepNext: true }, { color: "172536", size: 44, bold: true }));
    if (meta) children.push(paragraph(meta, { keepNext: true, spacing: { after: 160 } }, { color: "536174", size: 18 }));
  };
  appendMasthead(false);
  if (emptyWeeksSummary) {
    children.push(paragraph(emptyWeeksSummary, { keepNext: sections.length > 0 || !!document.weekCalendar, spacing: { after: 140 } }, { color: "536174" }));
  }
  sections.forEach((week, weekIndex) => {
    if (weekIndex) appendMasthead(true);
    children.push(paragraph(week.title, { heading: HeadingLevel.HEADING_1, keepNext: true, spacing: { before: 120, after: settings.showClassCount ? 40 : 160 } }, { color: "172536", size: 30, bold: true }));
    if (settings.showClassCount) {
      const count = week.days.reduce((sum, day) => sum + day.lessons.length, 0);
      children.push(paragraph(t("share.lesson_count", document.lang, { count }), { keepNext: true, spacing: { after: 140 } }, { color: "637184", size: 18 }));
    }
    if (week.weeks) {
      const rows = getScheduleExportCombinedRows(week);
      const timeWidth = 1200;
      const weekWidth = 840;
      const dayWidth = Math.floor((contentWidth - timeWidth - weekWidth) / week.days.length);
      const widths = [timeWidth, weekWidth, ...week.days.map((_, index) => index === week.days.length - 1 ? contentWidth - timeWidth - weekWidth - dayWidth * index : dayWidth)];
      children.push(table(widths, [
        new TableRow({ tableHeader: true, children: [document.columns[0], t("share.week_column", document.lang), ...week.days.map(day => day.title)]
          .map(title => cell([paragraph(title, {}, { bold: true, size: 18 })], true)) }),
        ...rows.map(row => new TableRow({ cantSplit: !row.cells.some(item => item.lessons.some(lesson => lesson.note.length > 600)), children: [
          ...(row.timeRowSpan ? [timeCell(row.start, row.end, row.timeRowSpan)] : []),
          cell([paragraph(row.weeks.join(", "), { alignment: "center" }, { bold: true, size: 18, color: accent })], true),
          ...row.cells.filter(item => item.rowSpan).map(item => cell(gridContent(item, row), false, false, item.rowSpan)),
        ] })),
      ]));
    } else if (settings.layout !== "agenda") {
      const rows = getScheduleExportRows(week);
      const timeWidth = 1400;
      const dayWidth = Math.floor((contentWidth - timeWidth) / week.days.length);
      const widths = [timeWidth, ...week.days.map((_, index) => index === week.days.length - 1 ? contentWidth - timeWidth - dayWidth * index : dayWidth)];
      children.push(table(widths, [
        new TableRow({ tableHeader: true, children: [week.title + "\n" + document.columns[0], ...week.days.map((day) => day.title)]
          .map((title) => cell([paragraph(title, {}, { bold: true, size: 19 })], true)) }),
        ...rows.map((row) => new TableRow({ cantSplit: !row.cells.some((item) => item.lessons.some((lesson) => lesson.note.length > 600)), children: [timeCell(row.start, row.end),
          ...row.cells.map((item) => cell(gridContent(item, row))),
        ] })),
      ]));
    } else {
      week.days.forEach((day) => {
        if (!settings.showEmptyDays && !day.lessons.length) return;
        children.push(paragraph(day.title, { heading: HeadingLevel.HEADING_2, keepNext: true, spacing: { before: 220, after: 100 } }, { size: 24, color: accent, bold: true }));
        if (!day.lessons.length) { children.push(paragraph(document.empty)); return; }
        children.push(table([1800, contentWidth - 1800], [
          new TableRow({ tableHeader: true, children: [document.columns[0], day.title + " · " + week.title].map((title) => cell([paragraph(title, {}, { bold: true, size: 19 })], true)) }),
          ...day.lessons.map((lesson) => new TableRow({ cantSplit: lesson.note.length <= 600,
          children: [timeCell(lesson.start, lesson.end), cell(lessonContent(lesson))],
        }))]));
      });
    }
  });
  if (document.weekCalendar) {
    const calendar = document.weekCalendar;
    const separatePage = sections.length > 0;
    children.push(
      paragraph(calendar.title, { pageBreakBefore: separatePage, heading: HeadingLevel.HEADING_1, keepNext: true }, { size: 36, bold: true, color: "172536" }),
      ...(separatePage ? [paragraph(document.title, { keepNext: true }, { size: 24, bold: true })] : []),
      paragraph(calendar.period, { keepNext: true }, { size: 20, color: accent }),
      paragraph(calendar.description, { keepNext: true, spacing: { after: 160 } }, { size: 18, color: "536174" }),
      ...(calendar.selectionNote ? [paragraph(calendar.selectionNote, { keepNext: true }, { size: 18, color: "536174" })] : []),
      table([800, contentWidth - 3400, 2600], [
        new TableRow({ tableHeader: true, children: calendar.columns.map(title => cell([paragraph(title, {}, { bold: true, size: 19 })], true)) }),
        ...calendar.rows.map(row => new TableRow({ cantSplit: true, children: [
          cell([paragraph(row.number, {}, { color: "637184" })]), cell([paragraph(row.period)]),
          cell([paragraph(row.weekTitle, {}, { bold: true, color: accent })]),
        ] })),
      ]),
    );
  }
  // docx swaps the base page dimensions when landscape is selected.
  const file = new Document({
    ...(brand ? { creator: DOCUMENT_BRAND_NAME } : {}), title: document.title,
    styles: { default: { document: { run: { font: "Arial", size: fontSize, color: settings.color ? "172536" : "222222", language: { value: document.lang === "uk" ? "uk-UA" : "en-US" } },
      paragraph: { spacing: { after: 60 } } } } },
    sections: [{ properties: { page: { size: {
      width: Math.round(Math.min(settings.width, settings.height) * 20),
      height: Math.round(Math.max(settings.width, settings.height) * 20), orientation: settings.orientation,
    },
      margin: { top: top * 20, bottom: bottom * 20, left: horizontal * 20, right: horizontal * 20, footer: 260 } } },
      footers: { default: new Footer({ children: [new Paragraph({ children: [
        new TextRun({ text: `${document.title}    `, size: 16, color: settings.color ? "637184" : "555555" }),
        new TextRun({ children: [PageNumber.CURRENT, " / ", PageNumber.TOTAL_PAGES], size: 16, color: settings.color ? "637184" : "555555" }),
      ] })] }) }, children }],
  });
  return Packer.toBase64String(file);
};

const shareScheduleFile = async (content, name, mimeType, uti, binary = false) => {
  if (!(await Sharing.isAvailableAsync())) throw new Error('sharing_unavailable');
  if (!SHARED_FILE_CACHE_DIR) throw new Error('cache_unavailable');
  const directory = `${SHARED_FILE_CACHE_DIR}${Date.now()}-${generateId()}/`;
  try {
    await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
    const uri = directory + name;
    await FileSystem.writeAsStringAsync(uri, content, { encoding: binary ? FileSystem.EncodingType.Base64 : FileSystem.EncodingType.UTF8 });
    await shareLocalFile({ uri, name, mimeType, uti });
  } finally {
    await FileSystem.deleteAsync(directory, { idempotent: true });
  }
};

export const exportSchedule = async (schedule, format, lang, options = {}) => {
  if (!["pdf", "docx", "xlsx", "csv", "ics", "text", "json"].includes(format)) throw new Error("unsupported_export_format");
  if (format === 'json') {
    const backup = createScheduleBackup(schedule);
    const content = JSON.stringify(backup, null, 2);
    const name = `PlanIt-${backup.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 80)}.json`;
    if (Platform.OS === 'web') {
      downloadWebFile(content, name, 'application/json');
      return;
    }
    await shareScheduleFile(content, name, 'application/json', 'public.json');
    return;
  }
  const document = buildScheduleExport(schedule, lang, options);
  if (format === "text") {
    const message = scheduleExportToText(document);
    if (Platform.OS === "web") {
      downloadWebFile(message, `PlanIt-${document.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 80)}.txt`, "text/plain;charset=utf-8");
    } else await Share.share({ message, title: document.title });
    return;
  }
  const prefix = document.settings.showBranding || format === "csv" || format === "ics" ? "PlanIt-" : "";
  const safeBaseName = document.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/^\.+/, "_").slice(0, 80) || "schedule";
  const fileName = `${prefix}${safeBaseName}.${format}`;
  if (format === "pdf") {
    await exportSchedulePdf(document, fileName);
    return;
  }
  if (format === "ics") {
    await exportPlanCalendar(scheduleExportToCalendar(schedule, document, options), fileName);
    return;
  }
  if (Platform.OS !== "web" && !(await Sharing.isAvailableAsync())) throw new Error("sharing_unavailable");
  const content = format === "docx" ? await createScheduleWordDocument(document)
    : format === "xlsx" ? await createScheduleSpreadsheet(document) : scheduleExportToCsv(document);
  const binaryFormat = format === "docx" || format === "xlsx";
  const mimeType = format === "docx" ? DOCX_MIME : format === "xlsx" ? XLSX_MIME : "text/csv";
  if (Platform.OS === "web") {
    const bytes = binaryFormat ? Uint8Array.from(atob(content), (char) => char.charCodeAt(0)) : content;
    downloadWebFile(bytes, fileName, mimeType);
    return;
  }
  await shareScheduleFile(content, fileName, mimeType, format === 'docx' ? 'org.openxmlformats.wordprocessingml.document'
    : format === 'xlsx' ? 'org.openxmlformats.spreadsheetml.sheet' : 'public.comma-separated-values-text', binaryFormat);
};

export const exportPlanCalendar = async (content, name = 'PlanIt.ics') => {
  if (Platform.OS === 'web') {
    downloadWebFile(content, name, 'text/calendar;charset=utf-8');
    return;
  }
  await shareScheduleFile(content, name, 'text/calendar', 'com.apple.ical.ics');
};

export async function openPlanEvent(title, start, end) {
  if (Platform.OS === 'android') {
    const { startActivityAsync } = require('expo-intent-launcher');
    await startActivityAsync('android.intent.action.INSERT', {
      data: 'content://com.android.calendar/events',
      extra: { title, beginTime: start, endTime: end },
    });
    return true;
  }
  if (Platform.OS === 'ios') {
    const module = require('expo').requireOptionalNativeModule('PlanItWidget');
    return await module?.openCalendarEvent?.(title, start, end) === true;
  }
  return false;
}
