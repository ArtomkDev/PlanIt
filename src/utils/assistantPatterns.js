import tinycolor from 'tinycolor2';

// Deep shade, midtone, highlight and paper. Each pair is drawn over the whole card.
const colors = {
  orange: ['#842c09', '#c3490c', '#ff862f', '#ffedcc'],
  amber: ['#673313', '#a85c14', '#edaf32', '#fff3bf'],
  green: ['#0c432b', '#167643', '#64be78', '#e2f7c4'],
  mint: ['#12453f', '#197b67', '#64d9b3', '#dbffeb'],
  teal: ['#063c4e', '#067574', '#38bbb8', '#caffed'],
  sky: ['#083664', '#196ba1', '#67c1ff', '#e2f6ff'],
  blue: ['#152b68', '#2d57b3', '#7aafff', '#e0edff'],
  indigo: ['#201e5c', '#4a46a4', '#9e9bff', '#ecebff'],
  violet: ['#3a1f64', '#773ca1', '#c190ff', '#f7e6ff'],
  pink: ['#661945', '#ad3163', '#ff92bf', '#ffe3ec'],
  red: ['#68162e', '#b82836', '#ff8570', '#ffe4d9'],
  brown: ['#47251d', '#935332', '#cd9160', '#fbe6c9'],
  gray: ['#262d3e', '#586078', '#98a5bd', '#f1f4fa'],
  black: ['#090909', '#202020', '#454545', '#686868'],
  white: ['#b4bdd0', '#d8e0ef', '#f2f5ff', '#ffffff'],
};

// Subject families set rhythm, placement and gradient direction, even for a shared motif.
const subjects = [
  // icons, motif, palette, scale adjustment, horizontal and vertical offset, light direction
  ['angle math_ops', 'diamonds', 'blue', 12, 0, 0, 32],
  ['math calc radical pi', 'checks', 'red', 0, 8, 6, 28],
  ['graph money', 'steps', 'green', -10, 4, -6, 145],
  ['physics energy', 'rings', 'indigo', 18, 12, -8, 132],
  ['chemistry', 'honeycomb', 'teal', 6, 0, -3, 45],
  ['nature micro', 'sprigs', 'green', 8, -8, 4, 124],
  ['health_science', 'crosses', 'mint', 0, -5, 6, 52],
  ['code binary terminal laptop', 'steps', 'indigo', -8, 6, 0, 22],
  ['cpu', 'diamonds', 'indigo', 6, 0, 4, 45],
  ['data', 'weave', 'teal', -8, 0, -6, 90],
  ['network ai', 'honeycomb', 'violet', 4, 12, 8, 34],
  ['map sea', 'waves', 'sky', 16, 0, 8, 115],
  ['history law', 'arches', 'amber', 14, 0, 9, 64],
  ['lang write', 'squiggles', 'pink', 8, 7, 3, 15],
  ['open_book books', 'stripes', 'brown', 4, 0, 6, 82],
  ['music', 'waves', 'violet', -6, 4, 2, 20],
  ['gym run', 'zigzag', 'orange', 14, 8, -5, 155],
  ['art draw', 'petals', 'pink', 18, -8, -2, 120],
  ['film idea', 'stars', 'indigo', 20, -4, 8, 138],
  ['people', 'bubbles', 'sky', 2, 3, 8, 65],
  ['puzzle work', 'tiles', 'blue', 8, 0, 0, 40],
];
const byIcon = new Map(subjects.flatMap(([icons, ...design]) => icons.split(' ').map(icon => [icon, design])));
const defaults = ['dots', null, 0, 0, 0, 25];

// Upright grids stay aligned. Finer motifs need more room than broad shapes.
const placement = {
  waves: [126, 354], dots: [100, 0], arches: [132, 0], squiggles: [135, 348],
  checks: [145, 0], rings: [138, 0], petals: [124, 15], zigzag: [139, 352],
  stars: [108, 9], stripes: [160, 334], crosses: [112, 12], diamonds: [134, 0],
  scales: [132, 0], confetti: [112, 0], weave: [146, 0], honeycomb: [158, 0],
  tiles: [136, 0], bubbles: [128, 6], steps: [136, 0], sprigs: [116, 350],
};

function profile(name, icon) {
  if (/теорія ігор|game theory/i.test(name)) return byIcon.get('puzzle');
  if (/інтернет речей|internet of things/i.test(name)) return byIcon.get('network');
  if (/архітектур.*комп|computer architecture/i.test(name)) return byIcon.get('cpu');
  if (/астроном|космос|astronomy|astrophysics/i.test(name)) return ['stars', 'indigo', 4, 10, 4, 128];
  if (/еколог|ботан|ecology|botany/i.test(name)) return byIcon.get('nature');
  if (/мікробіол|microbiology/i.test(name)) return ['bubbles', 'mint', 8, 5, -6, 40];
  if (/геометр|geometry/i.test(name)) return byIcon.get('angle');
  if (/хімі|chemistry/i.test(name)) return byIcon.get('chemistry');
  if (/фізик|physics/i.test(name)) return byIcon.get('physics');
  return byIcon.get(icon) || defaults;
}

// Two named colors are separate layers. Keep the neutrals neutral and the hue saturated.
function pairedStops(color, mode) {
  const [deep, mid, bright, paper] = colors[color];
  if (color === 'black') return [deep, mid];
  if (color === 'white') return [paper, bright];
  if (mode === 'soft') return [bright, tinycolor.mix(bright, paper, 45).toHexString()];
  if (color === 'red') return ['#be1421', '#db222b'];
  return [mid, tinycolor.mix(mid, bright, 55).toHexString()];
}

function paint(palette, accent, mode, fill, angle) {
  const bg = colors[palette];
  const dark = mode === 'dark';
  const mix = (a, b, amount) => tinycolor.mix(a, b, amount).toHexString();
  const pair = (first, last, direction) => fill === 'solid'
    ? { colors: [first], angle: 0 } : { colors: [first, last], angle: direction };
  if (accent && accent !== palette) {
    return {
      base: pair(...pairedStops(palette, mode), angle),
      ink: pair(...pairedStops(accent, mode), (angle + 90) % 360),
    };
  }
  const soft = mode === 'soft';
  const base = dark ? [bg[0], mix(bg[0], bg[1], 68)] : [bg[3], mix(bg[3], bg[2], soft ? 22 : 48)];
  const detail = dark ? [bg[1], mix(bg[1], bg[2], 25)] : [bg[2], mix(bg[2], bg[3], 36)];
  if (soft) detail[0] = mix(bg[2], bg[3], 52);
  return { base: pair(...base, angle), ink: pair(...detail, (angle + 90) % 360) };
}

// Start with the subject's hue, pair nearby hues within each gradient and contrast the two layers.
// Least-used colors get first pick so the whole palette appears before a color is used again.
const hues = Object.fromEntries(Object.entries(colors).map(([key, shades]) => [key, tinycolor(shades[2]).toHsl().h]));

function colorDistance(a, b) {
  if (a === b) return 0;
  if (['black', 'white', 'gray'].includes(a) || ['black', 'white', 'gray'].includes(b)) return 150;
  const delta = Math.abs(hues[a] - hues[b]);
  return Math.min(delta, 360 - delta);
}

function distributePalette(palette, anchor) {
  const { colors: names, count, uses, fill } = palette;
  const size = fill === 'solid' ? 2 : Math.min(names.length, Math.max(4, Math.ceil(names.length / count)));
  const remaining = [...names];
  const take = (target, direction) => {
    const score = name => (uses.get(name) ?? 0) * 360 + direction * colorDistance(target, name);
    const best = remaining.reduce((a, b) => score(a) <= score(b) ? a : b);
    remaining.splice(remaining.indexOf(best), 1);
    uses.set(best, (uses.get(best) ?? 0) + 1);
    return best;
  };
  const base = [take(anchor, 1)];
  while (base.length < Math.ceil(size / 2)) base.push(take(base.at(-1), 1));
  const ink = [take(base[0], -1)];
  while (remaining.length && ink.length < Math.floor(size / 2)) ink.push(take(ink.at(-1), 1));
  return { base, ink };
}

function palettePaint(palette, anchor, mode, angle) {
  const { base, ink } = palette.base ? palette : distributePalette(palette, anchor);
  const dark = mode === 'dark' || base.includes('black') || ink.includes('black');
  const layer = (names, detail, direction) => {
    const stops = names.map(name => {
      if (name === 'black' || name === 'white') return pairedStops(name, mode)[0];
      const [, mid, bright, paper] = colors[name];
      if (dark) return detail ? bright : mid;
      if (mode === 'soft') return pairedStops(name, mode)[detail ? 0 : 1];
      return detail ? bright : tinycolor.mix(bright, paper, 50).toHexString();
    });
    if (palette.fill === 'solid') return { colors: [stops[0]], angle: 0 };
    if (stops.length === 1) {
      const shade = names[0] === 'black' ? '#444444' : names[0] === 'white' ? '#d8e0ef' : '#ffffff';
      stops.push(tinycolor.mix(stops[0], shade, 32).toHexString());
    }
    return { colors: stops, angle: direction };
  };
  return { base: layer(base, false, angle), ink: layer(ink, true, (angle + 90) % 360) };
}

// Related motifs in preference order. Reuse a family with a different composition
// once the suitable options are exhausted, or when the user picked one specific shape.
const families = [
  ['steps', 'weave', 'checks', 'diamonds', 'tiles', 'honeycomb', 'stripes', 'crosses'],
  ['rings', 'bubbles', 'stars', 'dots', 'honeycomb', 'confetti'],
  ['sprigs', 'petals', 'scales', 'bubbles', 'waves'],
  ['waves', 'zigzag', 'stripes', 'squiggles', 'arches', 'scales'],
];

function chooseKind(preferred, motif, used) {
  if (!used.has(preferred)) return preferred;
  const related = families.find(group => group.includes(motif)) ?? [];
  const choices = [preferred, motif, ...related, 'dots', 'stripes', 'tiles'];
  return choices.reduce((best, kind) => (used.get(kind) ?? 0) < (used.get(best) ?? 0) ? kind : best);
}

export function assistantPattern(input, icon, { wishes, autoKind, used = new Map(), palette: shared } = {}) {
  const request = { ...input.pattern, ...wishes };
  const [motif, color, adjust, x, y, angle] = profile(input.subject, icon);
  const kind = request.kind && !autoKind ? request.kind : chooseKind(request.kind ?? motif, motif, used);
  const repeat = used.get(kind) ?? 0;
  used.set(kind, repeat + 1);
  const tone = Object.hasOwn(colors, input.tone) ? input.tone : 'blue';
  const palette = request.palette ?? color ?? tone;
  const [zoom, rotation] = placement[kind];
  const mode = request.mode ?? (['indigo', 'violet', 'brown', 'teal', 'black'].includes(palette) ? 'dark' : 'light');
  const direction = (angle + 67 * repeat) % 360;
  const anchor = shared?.colors.includes(request.palette) ? request.palette : color ?? palette;
  const style = shared ? palettePaint(shared, anchor, request.mode, direction)
    : paint(palette, request.accent, mode, request.fill, direction);
  // Preserve exact designs in older drafts with a fixed layout and no prompt to infer intent.
  if (repeat && !shared && (wishes || request.zoom == null || request.x == null || request.y == null)) {
    const shade = repeat % 2 ? '#000000' : '#ffffff';
    const strength = [10, 22, 18, 12][repeat % 4];
    style.ink.colors = style.ink.colors.map(stop => tinycolor.mix(stop, shade, strength).toHexString());
  }
  return {
    kind, zoom: request.zoom ?? zoom + adjust + [0, 30, -24, 16, -12][repeat % 5],
    rotation: request.rotation ?? rotation,
    // Stagger each axis within half a tile. The phases do not repeat within a 40-class request.
    x: request.x ?? x + (repeat * 13 + 20) % 41 - 20,
    y: request.y ?? y + (repeat * 11 + 18) % 37 - 18,
    ...style,
  };
}
