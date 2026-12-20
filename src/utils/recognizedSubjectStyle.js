import tinycolor from 'tinycolor2';
import { icons, tones } from '../../functions/src/scheduleRecognition/contract.cjs';

const palettes = {
  red: ['#C12638', '#AC205C'], amber: ['#B8480E', '#A22850'],
  green: ['#167540', '#06655F'], teal: ['#08736E', '#075D8D'],
  blue: ['#1567AC', '#3741B1'], indigo: ['#424DC5', '#6332AB'],
  violet: ['#6E36BD', '#A12984'], pink: ['#AE256C', '#8E329D'],
};

const subjects = [
  [/баз[аи] даних|^бд$|databases?|\bsql\b/i, 'data', 'teal'],
  [/мереж|network/i, 'network', 'blue'],
  [/штучн.*інтелект|машинн.*навчан|^ші$|artificial intelligence|machine learning|^ai$/i, 'ai', 'violet'],
  [/операційн.*систем|operating systems?/i, 'terminal', 'indigo'],
  [/інформат|програмув|computer science|programming|coding/i, 'code', 'indigo'],
  [/статист|statistics/i, 'graph', 'green'],
  [/науков|дослідж|research/i, 'micro', 'indigo'],
  [/вимірю|метролог|measurement|instrumentation/i, 'energy', 'blue'],
  [/підприємниц|стартап|startup|entrepreneur/i, 'idea', 'amber'],
  [/моделюван|simulation|modell?ing/i, 'graph', 'green'],
  [/автоматиз|автоматик|automation|computer[- ]aided/i, 'cpu', 'violet'],
  [/оптиміз|optimi[sz]ation/i, 'calc', 'teal'],
  [/геометр|geometry/i, 'angle', 'red'],
  [/математ|алгебр|math|algebra|calculus/i, 'math', 'red'],
  [/фізичн.*культур|фізкульт|фізичн.*вихован|спорт|physical education|sports|^pe$/i, 'gym', 'amber'],
  [/фізик|physics|астроном|astronomy/i, 'physics', 'indigo'],
  [/хім|chemistry/i, 'chemistry', 'teal'],
  [/біолог|еколог|biology|ecology|science/i, 'nature', 'green'],
  [/географ|geography/i, 'map', 'teal'],
  [/історі|history/i, 'history', 'amber'],
  [/літератур|читання|literature|reading/i, 'open_book', 'violet'],
  [/мов[аи]|англ|україн|німецьк|француз|english|language|german|french|spanish/i, 'lang', 'pink'],
  [/computer|технологі/i, 'code', 'indigo'],
  [/музик|music/i, 'music', 'pink'],
  [/мистец|малюван|образотвор|дизайн|\bart\b|design/i, 'art', 'violet'],
  [/економ|фінанс|economics|finance/i, 'money', 'green'],
  [/правознав|право|\blaw\b/i, 'law', 'indigo'],
  [/медицин|анатом|здоров|health|anatomy/i, 'health_science', 'teal'],
];

export const subjectKey = name => name?.trim().replace(/\s+/g, ' ').toLowerCase() || '';

export function recognizedSubjectStyle(row, seed) {
  const key = subjectKey(row.subject);
  // One seed per import keeps the editor, every class and the preview consistent.
  let hash = seed;
  for (const char of key) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  const suggestion = subjects.find(([pattern]) => pattern.test(key));
  const icon = icons.includes(row.icon) ? row.icon : suggestion?.[1] || 'book';
  const tone = tones.includes(row.tone) ? row.tone : suggestion?.[2] || tones[hash % tones.length];
  const colors = palettes[tone].map((color, position) => ({
    color: tinycolor(color).spin(((hash >>> (position * 8)) % 17) - 8)
      .darken((hash >>> (16 + position * 4)) % 5).toHexString(),
    position,
  }));
  return { icon, tone, gradient: { colors, type: 'linear', angle: 105 + hash % 51 } };
}

export function recognizedSubjectStyles(draft, rows = draft.lessons) {
  const styles = new Map();
  for (const row of rows) {
    const key = subjectKey(row.subject);
    if (!key || styles.has(key)) continue;
    styles.set(key, recognizedSubjectStyle(row, draft.styleSeed));
  }
  return styles;
}
