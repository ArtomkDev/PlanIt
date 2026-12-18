import { dayOf, isClassLink, unsafeLabel, blockedInstruction as blocked } from '../../../functions/src/scheduleRecognition/contract.cjs';

const timePattern = /(?<!\d)([01]?\d|2[0-3])[:.](\d{2})(?:\s*[-–—−‑~]?\s*([01]?\d|2[0-3])[:.](\d{2}))?(?!\d)/;
const weekPattern = /(?:тиждень|week)\s*([abав]|\d{1,2})|(\d{1,2}|[abав])[\s-]*(?:й\s*)?(?:тиждень|week)|перший тиждень|другий тиждень|чисельник|знаменник|непарний|парний|odd week|even week/iu;
const assignment = /(?:домашн|завдання|д\s*\/\s*з|дз(?!\p{L})|homework|assignment|deadline|due date)/iu;

function getWeek(value) {
  const match = value.match(weekPattern);
  if (!match) return null;
  const code = match[1] || match[2] || match[0];
  if (/^\d+$/.test(code)) return Number(code) || null;
  return /^(?:b|в|другий|знаменник|парний|even)/i.test(code) ? 2 : 1;
}

// Keep column positions even when some days have no class in this period.
function imageLines(words) {
  const lines = [];
  for (const word of words.sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1))) {
    const center = (word.y0 + word.y1) / 2;
    const last = lines.at(-1);
    if (!last || center - last.y > Math.max(7, (word.y1 - word.y0) * 0.65)) {
      lines.push({ y: center, words: [word] });
    } else last.words.push(word);
  }
  let columns;
  return lines.map(line => {
    const row = line.words.sort((a, b) => a.x0 - b.x0);
    const headers = row.filter(word => dayOf(word.text));
    if (headers.length >= 2) {
      columns = headers.map(word => (word.x0 + word.x1) / 2);
      return ['Time', ...headers.map(word => word.text)];
    }
    if (!columns) return [row.map(word => word.text).join(' ')];
    const cells = Array(columns.length + 1).fill('');
    for (const word of row) {
      const x = (word.x0 + word.x1) / 2;
      let i = columns.findIndex((center, j) => j === columns.length - 1 || x < (center + columns[j + 1]) / 2) + 1;
      if (x < columns[0] - (columns[1] - columns[0]) / 2 || timePattern.test(word.text)) i = 0;
      cells[i] += ' ' + word.text;
    }
    return cells.map(cell => cell.trim());
  });
}

function readTime(text) {
  const match = text.match(timePattern);
  if (!match) return null;
  return { start: match[1].padStart(2, '0') + ':' + match[2],
    end: match[3] ? match[3].padStart(2, '0') + ':' + match[4] : null };
}

function readClass(value) {
  const label = value.split(assignment)[0].trim();
  const link = label.match(/https?:\/\/\S+/i)?.[0];
  let text = label.replace(/https?:\/\/\S+/ig, '').replace(weekPattern, '').replace(timePattern, '');
  const room = text.match(/(?:ауд(?:иторія)?|каб(?:інет)?|кімн|room|rm)[.: ]+\s*([\wа-яіїє-]+)/iu);
  if (room) text = text.replace(room[0], '');
  const teacher = text.match(/(?:викладач|вчитель|учитель|teacher|лектор|викл)[.: ]+\s*([^,;|]+)/iu)
    || text.match(/([\p{Lu}][\p{L}’'-]+\s+\p{Lu}\.\s*\p{Lu}\.)/u);
  if (teacher) text = text.replace(teacher[0], '');
  const subject = text.replace(/^[\d\s№.:,;|\-–—]+|[\s.,;:|\-–—]+$/g, '').trim();
  if (!/\p{L}{2}/u.test(subject) || /[<>{}@\\=]|www\.|(?:\d[ ()+-]*){8}/i.test(subject)
    || /^(?:break|перерва|час|time|предмет|subject|обід|lunch)$/i.test(subject)) return null;
  return {
    subject: subject.slice(0, 80), teacher: teacher?.[1].trim().slice(0, 80), room: room?.[1].slice(0, 80),
    link: isClassLink(link) ? link : null, uncertain: subject.length > 80 || !!link && !isClassLink(link),
  };
}

const fullTeacher = /^(?:\p{Lu}[\p{L}’'-]+\s+){2}\p{Lu}[\p{L}’'-]+(?:вич|вна|іч|івна)$/u;
const surname = /^\p{Lu}[\p{Ll}’'-]{3,}$/u;

function readCalendarDay(text) {
  const match = text?.match(/^(\d{2})[./](\d{2})[./](\d{4})$/);
  if (!match) return null;
  const iso = [match[3], match[2], match[1]].join('-');
  const date = new Date(iso + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return null;
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() - day + 1);
  return { day, monday: date.toISOString().slice(0, 10) };
}

function readMergedDays(page) {
  const lessons = [];
  const lecturers = page.days.some(day => day.rows.some(row => fullTeacher.test(row.name)));
  let partial = false;
  let firstMonday;
  for (const section of page.days) {
    const date = readCalendarDay(section.date);
    const printed = dayOf(section.weekday);
    const day = printed || date?.day;
    if (date) firstMonday ||= date.monday;
    const conflict = date && ((printed && printed !== date.day) || firstMonday !== date.monday);
    let pending = [];
    const finish = teacher => {
      const title = pending.map(item => item.name).filter(Boolean).join(' ');
      const details = readClass(title);
      if (!details || !day) {
        partial = true;
      } else {
        for (const row of pending) {
          lessons.push({ ...details, teacher: teacher || details.teacher, type: row.type, day, weeks: [],
            ...row.timing, uncertain: Boolean(details.uncertain || conflict || (lecturers && !teacher)) });
        }
      }
      pending = [];
    };
    for (const row of section.rows) {
      if (blocked.test(row.name) || blocked.test(row.type)) throw new Error('rejected');
      const timing = readTime(row.time.replace(/^(\d{1,2})(\d{2})$/, '$1:$2'));
      if (!timing) {
        if (row.name || row.type) partial = true;
        continue;
      }
      const isTeacher = lecturers && pending.length && (fullTeacher.test(row.name) || surname.test(row.name));
      if (!lecturers && pending.length && row.name) finish();
      const type = /^(?:лек|пр|лаб|сем|lecture|practice|lab|seminar)\.?$/i.test(row.type) ? row.type : null;
      pending.push({ timing, type, name: isTeacher ? '' : row.name });
      if (isTeacher) finish(row.name);
    }
    if (pending.length) finish();
  }
  return { lessons, partial, firstMonday };
}

export function parseTimetable(pages) {
  const lessons = [];
  const slots = new Map();
  let repeat = 1;
  let partial = false;
  let firstMonday;
  let name;
  for (const page of pages) {
    if (page.days) {
      const table = readMergedDays(page);
      const group = page.title?.match(/(\p{Lu}{2,6}-\p{Ll})\s*(\d{1,3}\s+\p{Ll}{1,4})$/u);
      if (group) name ||= group[1] + ' ' + group[2];
      if (table.partial || (firstMonday && table.firstMonday !== firstMonday)) partial = true;
      firstMonday ||= table.firstMonday;
      lessons.push(...table.lessons);
      if (lessons.length > 150) throw new Error('size');
      continue;
    }
    const lines = typeof page === 'string'
      ? page.split(/\r?\n/).map(line => line.replace(/^\s*\|/, '').split(/[|\t]/).map(cell => cell.trim()))
      : imageLines(page);
    let day = null;
    let week = null;
    let columns;
    let labels;
    for (const cells of lines) {
      const line = cells.join(' ').trim();
      if (!line) continue;
      if (blocked.test(line)) throw new Error('rejected');
      if (line.length > 2000 || /\b\d{1,2}[./]\d{1,2}[./]\d{4}\b/.test(line)) {
        partial = true;
        continue;
      }
      const days = cells.map(dayOf);
      if (days.filter(Boolean).length >= 2) {
        columns = days;
        continue;
      }
      const subjectIndex = cells.findIndex(cell => /^(?:предмет|дисципліна|заняття|subject|class)$/i.test(cell));
      if (subjectIndex >= 0 && cells.length > 1) {
        labels = { subjectIndex, teacher: cells.findIndex(cell => /викладач|учитель|teacher/i.test(cell)),
          room: cells.findIndex(cell => /каб|ауд|room/i.test(cell)) };
        columns = null;
        continue;
      }
      const header = line.split(/\s/)[0];
      const firstDay = dayOf(header);
      const currentWeek = getWeek(line);
      if (currentWeek > 12) throw new Error('size');
      const timing = readTime(line);
      const body = firstDay ? line.slice(header.length).trim() : line;
      if (firstDay) day = firstDay;
      if (currentWeek && !timing && !/\d+[.)]/.test(body)) {
        week = currentWeek;
        repeat = Math.max(repeat, week);
        continue;
      }
      const number = Number(body.match(/^№?\s*(\d{1,2})(?:[.)]|\s+|$)(?!\d{2}\b)/)?.[1]);
      const slot = number >= 1 && number <= 48 ? number : null;
      if (!timing && !slot) continue;
      if (assignment.test(body.split(timePattern)[0])) continue;
      if (slot && timing && !slots.has(slot)) slots.set(slot, { number: slot, ...timing });
      const add = (text, weekday) => {
        const details = readClass(text);
        if (!details) return;
        if (!weekday) {
          partial = true;
          return;
        }
        if (labels) {
          details.teacher ||= cells[labels.teacher]?.slice(0, 80);
          details.room ||= cells[labels.room]?.slice(0, 80);
        }
        const explicit = getWeek(text) || (!columns && currentWeek) || week;
        repeat = Math.max(repeat, explicit || 1);
        const useSlot = slot && (!timing || (slots.get(slot).start === timing.start && slots.get(slot).end === timing.end));
        lessons.push({ ...details, day: weekday, weeks: explicit ? [explicit] : [], slot: useSlot ? slot : null,
          ...(!useSlot && timing) });
        if (lessons.length > 150 || repeat > 12) throw new Error('size');
      };
      if (columns) {
        if (cells.length !== columns.length) partial = true;
        columns.forEach((weekday, i) => { if (weekday && cells[i]) add(cells[i], weekday); });
      } else add(labels ? cells[labels.subjectIndex] || '' : body, day);
    }
  }
  if (!lessons.length) throw new Error('not_schedule');
  for (const lesson of lessons) {
    if ([lesson.subject, lesson.teacher, lesson.room, lesson.type].some(unsafeLabel)) throw new Error('rejected');
    if (!lesson.weeks.length) lesson.weeks = Array.from({ length: repeat }, (_, i) => i + 1);
  }
  return { status: partial ? 'partial' : 'complete', name, repeat, firstMonday, dated: !!firstMonday,
    lessons, slots: [...slots.values()] };
}
