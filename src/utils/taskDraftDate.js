import { formatLocalDateKey } from './scheduleTime.js';

const weekdays = [
  /^(?:sunday|неділ(?:я|ю|і))$/u,
  /^(?:monday|понеділ(?:ок|ка|ку))$/u,
  /^(?:tuesday|вівтор(?:ок|ка|ку))$/u,
  /^(?:wednesday|серед(?:а|у|и|і))$/u,
  /^(?:thursday|четвер(?:га|гу)?)$/u,
  /^(?:friday|п['’ʼ]ятниц(?:я|ю|і|и))$/u,
  /^(?:saturday|субот(?:а|у|и|і))$/u,
];

export function hasOnlyDateAndTime(text) {
  const words = text.toLowerCase().match(/[\p{L}'’ʼ]+/gu) || [];
  return words.every(word => weekdays.some(pattern => pattern.test(word))
    || /^(?:today|tomorrow|day|after|at|on|by|the|сьогодні|завтра|післязавтра|послезавтра|у|в|о|об|на|до)$/u.test(word));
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
  const input = text.toLowerCase().replace(/завтрашній\s+день/gu, 'завтра');
  const dates = [];
  let invalid = false;
  const addOffset = (offset) => {
    const date = new Date(base);
    date.setDate(date.getDate() + offset);
    dates.push(formatLocalDateKey(date));
  };
  const addDate = (year, month, day) => {
    const date = calendarDate(year, month, day);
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
    addDate(match[4] ? Number(match[4]) : base.getFullYear(), Number(match[3]), Number(match[2]));
  }
  const words = input.match(/[\p{L}'’ʼ]+/gu) || [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (word === 'day' && words[i + 1] === 'after' && words[i + 2] === 'tomorrow') {
      addOffset(2);
      i += 2;
    } else if (word === 'післязавтра' || word === 'послезавтра') addOffset(2);
    else if (word === 'tomorrow' || word === 'завтра') addOffset(1);
    else if (word === 'today' || word === 'сьогодні') addOffset(0);
    else {
      const weekday = weekdays.findIndex((pattern) => pattern.test(word));
      if ((weekday >= 0 || /^(?:week|тиждень|тижн\p{L}*)$/u.test(word))
        && /^(?:next|last|previous|(?:наступн|минул)\p{L}*)$/u.test(words[i - 1])) return undefined;
      if (weekday >= 0) addOffset((weekday - base.getDay() + 7) % 7);
    }
  }
  if (invalid || new Set(dates).size > 1) return undefined;
  return dates[0] ?? null;
}
