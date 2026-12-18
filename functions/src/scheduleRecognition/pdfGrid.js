import contract from './contract.cjs';

const { dayOf, unsafeLabel, blockedInstruction, RecognitionError } = contract;
const words = spans => spans.map(span => span.text).join(' ');
const period = /^(\d{1,2})[.)]\s+/;
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const months = [
  'січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
];

export function printedClassCount(text) {
  const heading = /^(?:Тиждень \d{1,2}|Тижні \d{1,2} і \d{1,2}|Week \d{1,2}|Weeks \d{1,2} and \d{1,2})\s+(\d{1,4}) (?:заняття|занять|class|classes)\s+(?=(?:Час|Time)\s)/gimu;
  let count = 0;
  for (const match of text.matchAll(heading)) count += Number(match[1]);
  return count;
}

function anchor(text) {
  const match = text.match(/(?:початок циклу|відлік циклу|cycle starts):\s*(?:(\d{1,2}) (\p{L}+)|(\p{L}+) (\d{1,2}),?) (\d{4})/iu);
  if (!match) return null;
  const month = months.indexOf((match[2] || match[3]).toLowerCase()) % 12;
  const date = Number(match[1] || match[4]);
  const monday = new Date(Date.UTC(Number(match[5]), month, date));
  return month >= 0 && monday.getUTCDate() === date && monday.getUTCDay() === 1
    ? monday.toISOString().slice(0, 10) : null;
}

// A merged cell spans every week label between its own horizontal edges.
// Adjacent columns can have a divider at a different height.
function bounds(rules, span) {
  let top = Infinity;
  let bottom = -Infinity;
  for (const rule of rules) {
    if (rule.left > span.left || rule.right < span.left) continue;
    if (rule.y > span.y) top = Math.min(top, rule.y);
    if (rule.y < span.y) bottom = Math.max(bottom, rule.y);
  }
  if (Number.isFinite(top - bottom)) return { top, bottom };
}

function readCell(lines, number) {
  const title = [];
  const detail = [];
  const links = new Set();
  for (const line of lines) {
    const visible = line.filter(span => {
      for (const url of span.targets) links.add(url);
      return !span.targets.size;
    });
    if (!visible.length) continue;
    if (visible[0].size === number.size && !detail.length) title.push(words(visible));
    else detail.push(words(visible));
  }
  const subject = title.join(' ').replace(period, '').trim();
  if (!subject || !/\p{L}/u.test(subject) || blockedInstruction.test(subject) || subject.length > 80 || unsafeLabel(subject)
    || /(?:завдання|д\/з|homework|assignment|deadline)/iu.test(subject)) return null;
  const fullName = detail.join(' ').match(/(?:^| )((?:\p{Lu}[\p{L}'’ʼ-]+ ){2}\p{Lu}[\p{L}'’ʼ-]+(?:вич|вна|іч))$/u);
  const teacher = fullName?.[1] || detail.find(line => /^\p{Lu}[\p{L}'’ʼ-]+ (?:\p{Lu}\.\s*){1,2}$/u.test(line)) || null;
  const type = detail.join(' ').replace(teacher || '', '').trim();
  const recognized = /^(?:лекція|практична|лабораторна|семінар|консультація|відпрацювання пропущених занять|lecture|practice|lab|seminar|tutorial)$/iu.test(type);
  return {
    subject, teacher: teacher?.length > 80 ? null : teacher, type: recognized ? type : null,
    link: links.size === 1 ? [...links][0] : null, uncertain: (!!type && !recognized) || links.size > 1,
  };
}

export function readGridPage({ lines, rules }) {
  const header = lines.find(line => dayOf(line.at(-1).text) && line.filter(span => dayOf(span.text)).length >= 2);
  if (!header) return null;
  const days = header.filter(span => dayOf(span.text));
  const week = header.find(span => /^(?:тиждень|week)$/i.test(span.text));
  if (!week || !/^(час|time)$/i.test(header[0].text) || week.left >= days[0].left
    || new Set(days.map(span => dayOf(span.text))).size !== days.length) return null;

  const spans = lines.flat().filter(s => s.y < header[0].y);
  const times = spans.filter(s => s.left < week.left - 4 && clock.test(s.text));
  const labels = spans.filter(s => s.left >= week.left - 4 && s.right < days[0].left && /^\d{1,2},?$/.test(s.text));
  const numbers = spans.filter(s => s.left >= days[0].left - 4 && /^\d{1,2}[.)]$/.test(s.text));
  if (!numbers.length || numbers.length > 150 || times.length > 96 || labels.length > 576) return null;
  const rows = [];
  for (const number of numbers) {
    const column = days.findLastIndex(span => span.left <= number.left + 4);
    const left = days[column].left - 4;
    const right = (days[column + 1]?.left ?? Infinity) - 4;
    const cell = bounds(rules, number);
    const bell = bounds(rules, { left: header[0].left, y: number.y });
    if (!cell || !bell || Math.abs(left + 4 - number.left) > 4) return null;
    const weeks = labels.filter(s => s.y < cell.top && s.y > cell.bottom).map(s => parseInt(s.text, 10));
    const [start, end, extra] = times.filter(s => s.y < bell.top && s.y > bell.bottom).map(s => s.text);
    const slot = parseInt(number.text, 10);
    if (!weeks.length || weeks.some(n => n < 1 || n > 12) || new Set(weeks).size !== weeks.length
      || !start || !end || end <= start || extra || !slot || slot > 48) return null;
    const contents = lines.map(line => line.filter(s => s.left >= left && s.left < right
      && s.y < cell.top && s.y > cell.bottom)).filter(line => line.length);
    if (contents[0]?.[0] !== number) return null;
    const fields = readCell(contents, number);
    if (!fields) return null;
    rows.push({ ...fields, day: dayOf(days[column].text), weeks, slot, start, end });
  }
  return rows;
}

export function buildPdfGrid(rows, count, text) {
  if (!rows.length || rows.length > 150 || rows.reduce((n, row) => n + row.weeks.length, 0) !== count) return null;
  if (blockedInstruction.test(text)) throw new RecognitionError('rejected', 422);
  const slots = new Map();
  const positions = new Set();
  const lessons = [];
  for (const { start, end, ...row } of rows) {
    const previous = slots.get(row.slot);
    if (previous && (previous.start !== start || previous.end !== end)) return null;
    slots.set(row.slot, { number: row.slot, start, end });
    for (const week of row.weeks) {
      const key = [week, row.day, row.slot].join('/');
      if (positions.has(key)) return null;
      positions.add(key);
    }
    lessons.push(row);
  }
  const repeat = Math.max(...lessons.flatMap(row => row.weeks));
  const firstMonday = anchor(text);
  const ordered = [...slots.values()].sort((a, b) => a.number - b.number);
  if (ordered.some((slot, i) => i && slot.start < ordered[i - 1].end)) return null;
  const partial = (repeat > 1 && !firstMonday) || lessons.some(row => row.uncertain);
  return { lessons, slots: ordered, repeat, firstMonday, dated: false, printedClassCount: count,
    status: partial ? 'partial' : 'complete' };
}

function closeTitle(a, b) {
  if (a === b) return true;
  if (a.length !== b.length || a.length < 16) return false;
  let changes = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) changes++;
  return changes === 1;
}

const normalize = text => text?.toLowerCase().replace(/[^\p{L}\d]/gu, '');

export function verifiedCell(grid, row) {
  if (!grid || row.group || !row.subject || !row.weeks.length) return;
  const matches = grid.lessons.filter(cell => !cell.uncertain && cell.day === row.day && cell.slot === row.slot
    && row.weeks.every(w => cell.weeks.includes(w)) && normalize(cell.subject) === normalize(row.subject)
    && (!row.link || row.link === cell.link));
  if (matches.length === 1) return matches[0];
}

// Only extend a class across a verified merged cell. Never create a missing
// class, replace a different title or repair a conflicting row from a count.
export function verifyPdfGrid(draft, grid) {
  if (!grid || draft.lessons.some(row => row.group)) return draft;
  const slots = new Map(draft.slots.map(slot => [slot.number, slot]));
  const lessons = [...draft.lessons];
  const missing = [];
  let correctedLabels = false;
  let conflict = draft.repeat !== grid.repeat || (grid.firstMonday && draft.firstMonday !== grid.firstMonday);
  for (const cell of grid.lessons) {
    const matching = lessons.filter(row => row.day === cell.day && row.slot === cell.slot);
    // Trust a printed label over an OCR typo only in a unique, otherwise matching cell.
    const sameCell = matching.filter(row => row.weeks.some(w => cell.weeks.includes(w)));
    const candidate = sameCell[0];
    if (!cell.uncertain && sameCell.length === 1 && candidate.weeks.every(w => cell.weeks.includes(w))
      && candidate.subject && closeTitle(normalize(candidate.subject), normalize(cell.subject))
      && (!candidate.link || candidate.link === cell.link)
      && (candidate.subject !== cell.subject || cell.teacher !== candidate.teacher
        || (cell.type && cell.type !== candidate.type))) {
      const updated = { ...candidate, subject: cell.subject, teacher: cell.teacher,
        type: cell.type ?? candidate.type };
      lessons[lessons.indexOf(candidate)] = updated;
      matching[matching.indexOf(candidate)] = updated;
      correctedLabels = true;
    }
    const exact = matching.filter(row => normalize(row.subject) === normalize(cell.subject));
    const slot = slots.get(cell.slot);
    const time = grid.slots.find(item => item.number === cell.slot);
    if (slot?.start !== time.start || slot?.end !== time.end) conflict = true;
    const absent = cell.weeks.filter(week => !exact.some(row => row.weeks.includes(week)));
    const row = exact[0];
    if (row && ((cell.teacher && normalize(cell.teacher) !== normalize(row.teacher)) ||
      (cell.link && row.link && cell.link !== row.link))) conflict = true;
    if (!absent.length) continue;
    if (!conflict && !cell.uncertain && exact.length === 1 && !row.uncertain && row.weeks.length
      && row.weeks.every(w => cell.weeks.includes(w)) && !row.start && !row.end
      && !matching.some(item => item.weeks.some(w => absent.includes(w)))) {
      lessons[lessons.indexOf(row)] = { ...row, weeks: cell.weeks };
    } else {
      missing.push({ day: cell.day, slot: cell.slot, weeks: absent });
    }
  }
  if (lessons.some(row => row.weeks.some(week => !grid.lessons.some(cell => cell.day === row.day
    && cell.slot === row.slot && cell.weeks.includes(week) && normalize(row.subject) === normalize(cell.subject))))) {
    conflict = true;
  }
  return { ...draft, lessons, ...(correctedLabels && { correctedLabels }), ...(missing.length || conflict ? { status: 'partial' } : {}),
    ...(missing.length ? { missingCells: missing } : {}) };
}
