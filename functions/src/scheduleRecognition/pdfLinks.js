import contract from './contract.cjs';

const { dayOf, isClassLink } = contract;
const LINK_ANNOTATION = 2;
const URI_ACTION = 3;
const HIDDEN_FLAGS = 1 | 2 | 32; // Invisible, hidden, or excluded from screen display.
const MAX_URI_BYTES = 1025; // Includes the trailing NUL.

// The pinned PDFium wrapper exposes annotations and bounds through its WASM bindings.
function annotations({ module: pdf, pageIdx, documentIdx }, buffer, count) {
  const links = [];
  const decoder = new TextDecoder();
  for (let index = 0; index < count; index++) {
    const annotation = pdf._FPDFPage_GetAnnot(pageIdx, index);
    if (!annotation) continue;
    try {
      if (pdf._FPDFAnnot_GetSubtype(annotation) !== LINK_ANNOTATION
        || pdf._FPDFAnnot_GetFlags(annotation) & HIDDEN_FLAGS) continue;
      const link = pdf._FPDFAnnot_GetLink(annotation);
      const action = link && pdf._FPDFLink_GetAction(link);
      if (!action || pdf._FPDFAction_GetType(action) !== URI_ACTION) continue;
      const length = pdf._FPDFAction_GetURIPath(documentIdx, action, buffer, MAX_URI_BYTES);
      if (length <= 1 || length > MAX_URI_BYTES) continue;
      const url = decoder.decode(pdf.HEAPU8.subarray(buffer, buffer + length - 1));
      if (!isClassLink(url) || !pdf._FPDFAnnot_GetRect(annotation, buffer)) continue;
      const [left, top, right, bottom] = pdf.HEAPF32.subarray(buffer / 4, buffer / 4 + 4);
      if (right > left && top > bottom) links.push({ left, right, top, bottom, url });
    } finally {
      pdf._FPDFPage_CloseAnnot(annotation);
    }
  }
  return links;
}

function pageLines(page, buffer, links, rules) {
  const pdf = page.module;
  const spans = [];
  for (const object of page.objects()) {
    const line = object.type === 'path' && pdf._FPDFPath_CountSegments(object.objectIdx) === 2;
    if (!line && (object.type !== 'text' || [3, 7].includes(pdf._FPDFTextObj_GetTextRenderMode(object.objectIdx)))) continue;
    if (!pdf._FPDFPageObj_GetBounds(object.objectIdx, buffer, buffer + 4, buffer + 8, buffer + 12)) continue;
    const [left, bottom, right, top] = pdf.HEAPF32.subarray(buffer / 4, buffer / 4 + 4);
    if (line) {
      if (right - left > 15 && top - bottom < 4) rules.push({ left, right, y: (bottom + top) / 2 });
      continue;
    }
    const size = pdf._FPDFTextObj_GetFontSize(object.objectIdx, buffer) ? pdf.HEAPF32[buffer / 4] : 0;
    const text = object.getText().trim().slice(0, 500);
    if (!text || !(right > left && top > bottom)) continue;
    const y = (bottom + top) / 2;
    const targets = new Set();
    for (const link of links) {
      if (y < link.bottom || y > link.top) continue;
      const overlap = Math.min(right, link.right) - Math.max(left, link.left);
      if (overlap > Math.min(2, (right - left) / 2)) targets.add(link.url);
      if (targets.size > 1) break;
    }
    spans.push({ left, right, y, text, targets, size });
  }
  const lines = [];
  for (const span of spans.sort((a, b) => b.y - a.y)) {
    const last = lines.at(-1);
    if (last && last.y - span.y < 5) last.spans.push(span);
    else lines.push({ y: span.y, spans: [span] });
  }
  return lines.map(line => line.spans.sort((a, b) => a.left - b.left));
}

const clock = /(?:^|\s)([01]?\d|2[0-3]):([0-5]\d)(?!\d)/;
const period = /^(\d{1,2})[.)](?:\s|$)/;
const words = spans => spans.map(span => span.text).join(' ');
const targets = spans => new Set(spans.flatMap(span => [...span.targets]));
function startTime(text) {
  const time = text.match(clock);
  return time ? time[1].padStart(2, '0') + ':' + time[2] : null;
}

// Keep the heading and all wrapped link fragments in the same timetable cell.
function meetingHints(lines) {
  const hints = [];
  let columns = [];
  const flush = column => {
    for (const url of column.urls) {
      hints.push({ day: column.day, slot: column.slot, start: column.start, text: column.text, url });
    }
    column.urls.clear();
    column.text = '';
  };
  for (const line of lines) {
    const days = line.filter(span => dayOf(span.text));
    if (days.length >= 2 && days.length <= 7) {
      columns.forEach(flush);
      columns = days.map((header, i) => ({
        day: dayOf(header.text), left: header.left - 6, right: (days[i + 1]?.left ?? Infinity) - 6,
        text: '', urls: new Set(),
      }));
      continue;
    }
    if (!columns.length) {
      const text = words(line);
      const day = dayOf(text.split(/\s/)[0]);
      for (const url of targets(line)) {
        hints.push({ day, start: startTime(text), text: text.slice(0, 500), url });
      }
      continue;
    }
    const start = startTime(words(line.filter(span => span.right < columns[0].left)));
    for (const column of columns) {
      const spans = line.filter(span => span.left >= column.left && span.left < column.right);
      const text = words(spans);
      const number = Number(text.match(period)?.[1]);
      // The closing bell may be on its own line inside a numbered slot.
      if (number || (start && !column.slot) || /^[—–-]$/.test(text)) {
        flush(column);
        column.slot = number || null;
        column.start = start;
      }
      if (!text) continue;
      column.text = (column.text + ' ' + text).trim().slice(0, 500);
      for (const url of targets(spans)) column.urls.add(url);
    }
  }
  columns.forEach(flush);
  return hints;
}

export function readPdfLayout(page) {
  const empty = { hints: [], lines: [], rules: [] };
  const { module: pdf, pageIdx } = page;
  const count = pdf._FPDFPage_GetAnnotCount(pageIdx);
  if (count > 1500 || page.getObjectCount() > 6000) return empty;
  const buffer = pdf.wasmExports.malloc(MAX_URI_BYTES);
  if (!buffer) return empty;
  try {
    const links = annotations(page, buffer, count);
    const rules = [];
    const lines = pageLines(page, buffer, links, rules);
    return { rules, lines, hints: links.length ? meetingHints(lines) : [] };
  } finally {
    pdf.wasmExports.free(buffer);
  }
}

const normalize = value => (value || '').toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim();

export function attachPdfLinks(draft, hints) {
  if (!hints?.length) return draft;
  const starts = new Map(draft.slots.map(slot => [slot.number, slot.start]));
  const candidates = draft.lessons.map(row => ({
    row, name: normalize(row.subject), start: row.start || starts.get(row.slot),
  }));
  const byLesson = new Map();
  let unmatched = false;
  for (const hint of hints) {
    if (!isClassLink(hint.url)) continue;
    const label = normalize(hint.text.replace(period, ''));
    const matches = candidates.filter(({ row, name, start }) => {
      if (hint.weeks && !row.weeks.every(week => hint.weeks.includes(week))) return false;
      if (!name || (hint.day && hint.day !== row.day)) return false;
      if (hint.slot && row.slot && hint.slot !== row.slot) return false;
      if (hint.start && start && hint.start !== start) return false;
      if ((' ' + label + ' ').includes(' ' + name + ' ')) return true;
      // A long wrapped title may have a transcription error after its first words.
      const anchored = hint.day && ((hint.slot && row.slot) || (hint.start && start));
      return anchored && name.length >= 16 && label.startsWith(name.slice(0, 16));
    });
    if (matches.length !== 1) {
      unmatched = true;
      continue;
    }
    const { row } = matches[0];
    if (!byLesson.has(row)) byLesson.set(row, new Set());
    byLesson.get(row).add(hint.url);
  }
  const lessons = draft.lessons.map(row => {
    const urls = byLesson.get(row);
    if (!urls) return row;
    if (urls.size !== 1 || (row.link && !urls.has(row.link))) {
      unmatched = true;
      return row;
    }
    return { ...row, link: [...urls][0] };
  });
  return { ...draft, lessons, ...(unmatched && { unmatchedLinks: true }) };
}
