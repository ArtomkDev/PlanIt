import tinycolor from 'tinycolor2';
import { PATTERN_LIMITS } from '../../functions/src/classPatternContract.cjs';
import { getReadableForeground } from '../utils/gradientColors.js';

// A user can put the entire named palette on one layer. Keep imported gradients bounded.
export const MAX_PATTERN_STOPS = 16;

// Each tile starts at (0, 0). Strokes that cross an edge meet the next tile at the same tangent.
export const PATTERN_TILE = 40;
const dot = (x, y, r) => `m${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0zm${r - x} ${-y}`;
export const PATTERN_MOTIFS = {
  waves: { line: 5, d: 'm0 10c10 -14 10 -14 20 0s10 14 20 0m-40 20c10 -14 10 -14 20 0s10 14 20 0' },
  dots: { d: dot(10, 10, 5) + dot(30, 30, 5) },
  arches: { line: 3, d: 'm3 36v-13a17 17 0 0 1 34 0v13m-6 0v-13a11 11 0 0 0 -22 0v13m6 0v-13a5 5 0 0 1 10 0v13' },
  squiggles: { line: 4, d: 'm5 16c-2 -13 17 -14 13 -3s17 8 16 -6m-29 22q4 -8 9 0t9 0t10 0' },
  checks: { d: 'm0 0h20v20h-20zm20 20h20v20h-20z' },
  rings: { line: 4, d: dot(20, 20, 14) + dot(20, 20, 5) },
  petals: { d: 'm20 15c-17 -23 -23 17 -5 5c-23 17 17 23 5 5c17 23 23 -17 5 -5c23 -17 -17 -23 -5 -5z' },
  zigzag: { line: 5, d: 'm0 14l20 -10 20 10m-40 20l20 -10 20 10' },
  stars: { d: 'm20 1q2 17 19 19q-17 2 -19 19q-2 -17 -19 -19q17 -2 19 -19z' },
  stripes: { d: 'm0 4h40v9h-40zm0 20h40v3h-40z' },
  crosses: { d: 'm14 4h12v10h10v12h-10v10h-12v-10h-10v-12h10z' },
  diamonds: { line: 3, d: 'm0 20l20 -20 20 20 -20 20zm13 0l7 -7 7 7 -7 7z' },
  scales: { line: 3, d: 'm0 0q20 40 40 0m-60 20q20 40 40 0' },
  confetti: { line: 4, d: 'm5 13l6 -8m8 5l6 4m9 2l1 -7m-27 21l4 1m8 2l3 -9m8 6l4 5' },
  weave: { d: 'm2 2h25v9h-25zm27 0h9v25h-9zm-16 27h25v9h-25zm-11 -16h9v25h-9z' },
  honeycomb: { line: 2.5, d: 'm0 7l10 -7 10 7v13l-10 7 -10 -7zm20 0l10 -7 10 7v13l-10 7 -10 -7zm-10 20l10 -7 10 7v13l-10 7 -10 -7zm-20 0l10 -7 10 7v13l-10 7 -10 -7z' },
  tiles: { d: 'm0 0h20q0 20 -20 20zm40 0v20q-20 0 -20 -20zm0 40h-20q0 -20 20 -20zm-40 0v-20q20 0 20 20z' },
  bubbles: { line: 2.5, d: dot(14, 15, 10) + dot(27, 29, 6) + dot(31, 8, 3) },
  steps: { line: 5, d: 'm0 0h20v20h20v20m-50 -30h20v20h20v20' },
  sprigs: { d: 'm20 34q-17 -4 -17 -15q15 0 17 15q2 -15 17 -15q0 11 -17 15zm0 -11q-11 -9 0 -21q11 12 0 21z' },
};

export const PATTERN_KINDS = Object.keys(PATTERN_MOTIFS);

export { PATTERN_LIMITS };

export const CENTERED_PATTERN = { zoom: 100, rotation: 0, x: 0, y: 0 };
export const DEFAULT_PATTERN = {
  kind: 'waves',
  ...CENTERED_PATTERN,
  base: { colors: ['#000000'], angle: 0 },
  ink: { colors: ['#ffffff'], angle: 0 },
};

function cleanFill(fill) {
  const colors = fill?.colors;
  if (!Array.isArray(colors) || colors.length < 1 || colors.length > MAX_PATTERN_STOPS) return;
  for (const value of colors) {
    if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) return;
  }
  if (colors.length > 1 && (!Number.isInteger(fill.angle) || fill.angle < 0 || fill.angle >= 360)) return;
  return { colors: colors.map(color => color.toLowerCase()), angle: colors.length > 1 ? fill.angle : 0 };
}

// Schedules contain the design itself, never an account-specific reference or an SVG string.
export function cleanPattern(value) {
  if (!PATTERN_KINDS.includes(value?.kind)) return;
  const base = cleanFill(value.base);
  const ink = cleanFill(value.ink);
  if (!base || !ink) return;
  for (const [field, [min, max]] of Object.entries(PATTERN_LIMITS)) {
    if (!Number.isInteger(value[field]) || value[field] < min || value[field] > max) return;
  }
  const { kind, zoom, rotation, x, y } = value;
  return { kind, zoom, rotation, x, y, base, ink };
}

export function savedPatterns(values) {
  if (!Array.isArray(values)) return [];
  return values.map(cleanPattern).filter(Boolean);
}

export function patternKey(pattern) {
  return JSON.stringify(cleanPattern(pattern));
}

export function toggleSavedPattern(values, pattern) {
  const saved = savedPatterns(values);
  const key = patternKey(pattern);
  if (!key) return saved;
  const remaining = saved.filter(item => patternKey(item) !== key);
  return remaining.length < saved.length ? remaining : [cleanPattern(pattern), ...saved];
}

// Keep the chosen colours intact when they already support one text colour.
export function patternContrast({ base, ink }) {
  const dark = '#111827';
  if (getReadableForeground(base) === dark && getReadableForeground(ink) === dark) {
    return { foreground: dark, shade: 0 };
  }
  let shade = 0;
  for (const color of [...base.colors, ...ink.colors]) {
    while (shade < 60 && tinycolor.readability(tinycolor.mix(color, '#000000', shade), '#ffffff') < 4.5) {
      shade += 5;
    }
  }
  return { foreground: '#ffffff', shade: shade / 100 };
}
