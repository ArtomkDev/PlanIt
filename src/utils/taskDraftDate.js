import { formatLocalDateKey } from './scheduleTime.js';

const weekdays = [
  /^(?:sunday|неділ(?:я|ю|і)|воскресенье)$/u,
  /^(?:monday|понеділ(?:ок|ка|ку)|понедельник)$/u,
  /^(?:tuesday|вівтор(?:ок|ка|ку)|вторник)$/u,
  /^(?:wednesday|серед(?:а|у|и|і)|сред[ау])$/u,
  /^(?:thursday|четвер(?:г[ау]?)?)$/u,
  /^(?:friday|п['’ʼ]ятниц(?:я|ю|і|и)|пятниц[ау])$/u,
  /^(?:saturday|субот(?:а|у|и|і)|суббот[ау])$/u,
];

const months = [
  ['січня', 'january', 'jan'], ['лютого', 'february', 'feb'], ['березня', 'march', 'mar'],
  ['квітня', 'april', 'apr'], ['травня', 'may'], ['червня', 'june', 'jun'],
  ['липня', 'july', 'jul'], ['серпня', 'august', 'aug'], ['вересня', 'september', 'sep', 'sept'],
  ['жовтня', 'october', 'oct'], ['листопада', 'november', 'nov'], ['грудня', 'december', 'dec'],
];
const monthToken = '(' + months.flat().join('|') + ')\\.?';
const dayToken = '(\\d{1,2})(?:st|nd|rd|th|-го)?';
const namedDate = new RegExp('(?:^|[^\\p{L}\\d])(?:' + dayToken + '\\s+(?:of\\s+)?' + monthToken + '|' + monthToken + '\\s+' + dayToken
  + ')(?:,?\\s+(\\d{4})(?:\\s*(?:року|р\\.))?)?(?![\\p{L}\\d])', 'gu');
const counts = { a: 1, one: 1, один: 1, two: 2, два: 2, three: 3, три: 3, four: 4, чотири: 4, five: 5, "п'ять": 5,
  six: 6, шість: 6, seven: 7, сім: 7 };
const relativeDate = /(?:^|[^\p{L}\d])(?:in|через)\s+(?:(\d+|[\p{L}']+)\s+)?(days?|weeks?|день|дні|днів|тиждень|тижні|тижнів)(?!\p{L})/gu;

const normalize = text => text.toLowerCase().replace(/[’ʼ]/gu, "'")
  .replace(/завтрашн(?:ю|я|ій(?:\s+день)?|є)(?!\p{L})/gu, 'завтра').replace(/\btomorrow's\b/g, 'tomorrow');

export function hasOnlyDateAndTime(text) {
  const words = normalize(text).replace(namedDate, ' ').replace(relativeDate, ' ').match(/[\p{L}']+/gu) || [];
  return words.every(word => weekdays.some(pattern => pattern.test(word))
    || /^(?:today|tomorrow|day|after|at|on|by|the|сьогодні|сегодня|завтра|післязавтра|послезавтра|у|в|во|о|об|на|до)$/u.test(word));
}

const calendarDate = (year, month, day) => {
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
};

// Null means no deadline, undefined means a date needs clarification before linking.
export function getTaskDraftDate(text, today) {
  const baseMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today);
  const base = baseMatch && calendarDate(...baseMatch.slice(1).map(Number));
  if (!base || typeof text !== 'string') return undefined;
  const input = normalize(text);
  const dates = [];
  let invalid = false;
  const addOffset = (offset) => {
    const date = new Date(base);
    date.setDate(date.getDate() + offset);
    if (date.getFullYear() <= 9999) dates.push(formatLocalDateKey(date));
    else invalid = true;
  };
  const addDate = (year, month, day, index) => {
    const earlier = month < base.getMonth() + 1 || (month === base.getMonth() + 1 && day < base.getDate());
    const forward = year == null && earlier && (hasOnlyDateAndTime(input)
      || /(?:^|\s)(?:до|на|by|due|on|for|to)\s*$/u.test(input.slice(0, index)));
    const date = calendarDate(year ?? base.getFullYear() + (forward ? 1 : 0), month, day);
    if (date) dates.push(formatLocalDateKey(date));
    else invalid = true;
  };

  for (const match of input.matchAll(/(?:^|[^\d.])(\d{4})-(\d{2})-(\d{2})(?!\d)/g)) {
    addDate(Number(match[1]), Number(match[2]), Number(match[3]));
  }
  // Exercise and section numbers like "№ 3.12" should not become due dates.
  for (const match of input.matchAll(/(^|[^\d.])(\d{1,2})\.(\d{2})(?:\.(\d{4}))?(?!\d|\.\d)/g)) {
    const before = input.slice(0, match.index + match[1].length);
    if (/(?:№|§|вправ[ауи]|розділ|пункт|exercise|chapter|section)\s*$/u.test(before)) continue;
    addDate(match[4] ? Number(match[4]) : null, Number(match[3]), Number(match[2]), before.length);
  }
  for (const match of input.matchAll(namedDate)) {
    const number = months.findIndex(names => names.includes(match[2] || match[3])) + 1;
    addDate(match[5] ? Number(match[5]) : null, number, Number(match[1] || match[4]), match.index);
  }
  for (const match of input.matchAll(relativeDate)) {
    const [, quantity, unit] = match;
    const count = quantity ? counts[quantity] ?? Number(quantity) : /^(?:день|тиждень)$/u.test(unit) ? 1 : NaN;
    const rest = input.slice(match.index + match[0].length);
    if (!Number.isSafeInteger(count) || /^\s+(?:після|від|after|from)\s/u.test(rest)) return undefined;
    addOffset(count * (/^(?:week|тиж)/u.test(unit) ? 7 : 1));
  }
  const words = input.match(/[\p{L}'’ʼ]+/gu) || [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (word === 'day' && words[i + 1] === 'after' && words[i + 2] === 'tomorrow') {
      addOffset(2);
      i += 2;
    } else if (word === 'післязавтра' || word === 'послезавтра') addOffset(2);
    else if (word === 'tomorrow' || word === 'завтра') addOffset(1);
    else if (word === 'today' || word === 'сьогодні' || word === 'сегодня') addOffset(0);
    else {
      const weekday = weekdays.findIndex((pattern) => pattern.test(word));
      if ((weekday >= 0 || /^(?:week|тиждень|тижн\p{L}*)$/u.test(word))
        && /^(?:next|last|previous|(?:наступн|минул|следующ|прошл)\p{L}*)$/u.test(words[i - 1])) return undefined;
      if (weekday >= 0) addOffset((weekday - base.getDay() + 7) % 7);
    }
  }
  if (invalid || new Set(dates).size > 1) return undefined;
  return dates[0] ?? null;
}
