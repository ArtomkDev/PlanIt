// Only these design choices cross the assistant boundary. The app draws the actual artwork.
const PATTERN_LIMITS = {
  zoom: [50, 250],
  rotation: [0, 359],
  x: [-100, 100],
  y: [-100, 100],
};

const motifs = {
  waves: /хвил|волны|\bwav(?:e|y)/iu,
  dots: /крап(?:к|оч)|горош|точк|\b(?:polka|dot)/iu,
  arches: /арки|арок|аркам|веселк|\barch(?:es)?\b/iu,
  squiggles: /каракул|загогул|завит|squiggl|doodl/iu,
  checks: /квадрат|шах(?:ів|ов|мат)|клітин|клеточ|\b(?:square|checker|checkered|chequer)/iu,
  rings: /кільц|кругл|кружеч|колами|\b(?:rings?|circles?|circular)\b/iu,
  petals: /пелюст|квітков|квітк|\b(?:floral|flower|petal)/iu,
  zigzag: /зигзаг|zig.?zag|chevron/iu,
  stars: /зіроч|зірк|зірок|(?:^|[^\p{L}])зорі(?!\p{L})|\bstars?\b/iu,
  stripes: /смуг|полоск|\bstripe/iu,
  crosses: /плюсик|хрестик|\bcrosses\b/iu,
  diamonds: /ромб|\bdiamond/iu,
  scales: /луск|\bscales\b/iu,
  confetti: /конфеті|confetti/iu,
  weave: /плетив|плетен|\b(?:weave|woven)/iu,
  honeycomb: /стільник|шестикут|сотами|hexago|honeycomb/iu,
  tiles: /мозаї|плитк|\b(?:mosaic|tiles)/iu,
  bubbles: /бульбаш|пухирц|\bbubble/iu,
  steps: /сходин|\b(?:stairs|steps)\b/iu,
  sprigs: /листоч|листям|гілоч|\b(?:leaves|leaf|sprig)/iu,
};
const palettes = {
  orange: /помаранч|оранж|апельсин|\borange/iu,
  amber: /бурштин|жовт|золот|\b(?:amber|yellow|gold)/iu,
  green: /зелен|смарагд|\b(?:green|emerald)/iu,
  mint: /м[’ʼ']?ятн|\bmint/iu,
  teal: /бірюз|\b(?:teal|turquoise)/iu,
  sky: /блакит|голуб|небес|\bsky\b/iu,
  blue: /син[іьяиює]|\bblue/iu,
  indigo: /індиго|\bindigo/iu,
  violet: /фіолет|бузков|лаванд|\b(?:violet|purple|lavender)/iu,
  pink: /рожев|розов|\bpink/iu,
  red: /червон|багрян|\bred\b/iu,
  brown: /коричнев|шоколадн|\bbrown/iu,
  black: /чорн|\bblack/iu,
  white: /біл(?:і|и|о|а|у)|\bwhite/iu,
  gray: /сір(?:і|и|о|а|у)|\bgr[ae]y/iu,
};
const patternOptions = {
  kind: Object.keys(motifs), palette: Object.keys(palettes), accent: Object.keys(palettes),
  mode: ['soft', 'light', 'dark'], fill: ['solid', 'gradient'],
};

function validPatternRequest(request) {
  return !!request && typeof request === 'object' && !Array.isArray(request)
    && Object.entries(request).every(([key, value]) => {
      if (Object.hasOwn(patternOptions, key)) return value === null || patternOptions[key].includes(value);
      if (!Object.hasOwn(PATTERN_LIMITS, key)) return false;
      const [min, max] = PATTERN_LIMITS[key];
      return value === null || (Number.isInteger(value) && value >= min && value <= max);
    });
}

const patternWord = /візерун|візерон|візорунк|узор|орнамент|патерн|паттерн|\bpatterns?\b|\bpatterned\b|\bmotifs?\b/iu;
const decoration = /прикра|оформ|розфарбу|картк|занят|розклад|предмет|зроби|підбери|\b(?:decorate|style|apply|background|cards?|classes|schedule|timetable)\b/iu;

function mentionsMotif(text) {
  return Object.values(motifs).some(re => re.test(text));
}

function mentionsPatterns(text) {
  return patternWord.test(text) || (decoration.test(text) && mentionsMotif(text));
}

function isPatternCommand(message) {
  if (!mentionsPatterns(message) || /(?:^|\s)(?:без|не|without|don’t|don't|no)\s/iu.test(message)) return false;
  if (/(?:завдання|домашн|вправа|вправу|homework|exercise|assignment|task\b)/iu.test(message)) return false;
  if (/(?:додай|додати)\s+(?:заняття|пару|урок)|\badd (?:a |the )?class\b/iu.test(message)) return false;
  return patternsOnly(message.split('\n').at(-1))
    || /прикра|укрась|оформ|розфарб|підбер|підбрати|зроби|додай|нанеси|\b(?:decorate|style|apply|add|choose|make|give|use)\b/iu.test(message)
    || /^(?:візерунки|узори|patterns?)(?:\s|$|[.!])/iu.test(message.trim());
}

function hasPatternDetails(message) {
  return mentionsMotif(message) || Object.values(palettes).some(re => re.test(message))
    || /[%°\d]|масштаб|поворот|градієнт|gradient|pastel|пастель|automatic|на свій смак|світл|темн|dark|light/iu.test(message);
}

function colorMentions(message) {
  const colors = [];
  for (const [color, re] of Object.entries(palettes)) {
    const match = re.exec(message);
    if (!match) continue;
    const start = match.index;
    const end = start + message.slice(start).match(/^[\p{L}’ʼ']+/u)[0].length;
    colors.push({ color, start, end });
  }
  return colors.sort((a, b) => a.start - b.start);
}

// Separate descriptions such as "red squares for math, blue waves for music" stay per class.
function patternColors(message) {
  const colors = colorMentions(message);
  if (colors.length === 1) return { palette: colors[0].color };
  if (colors.length !== 2) return {};
  const [first, second] = colors;
  const gap = message.slice(first.end, second.start).trim();
  if (/(?:^|\s)(?:для|for|except|крім|окрім)\s|[;\n]/iu.test(gap)) return {};
  const background = /^(?:фон\p{L}*|тл[оіау]|background|backdrop)(?!\p{L})/iu;
  const on = /(?:^|\s)(?:на|on)(?: a| the)?$/iu.test(gap);
  const adjacent = /^(?:[-‑–—+&/,]|і|й|та|з|and|with)?$/iu.test(gap);
  const firstBase = background.test(gap) || /(?:фон|тло|background)\s*[:–—-]?\s*$/iu.test(message.slice(0, first.start));
  const secondBase = on || background.test(message.slice(second.end).trim());
  if (!adjacent && !on && !firstBase && !secondBase) return {};
  const reverse = secondBase || (!firstBase && ['black', 'white'].includes(second.color));
  return reverse
    ? { palette: second.color, accent: first.color }
    : { palette: first.color, accent: second.color };
}

function sharedDesign(message) {
  return !/(?:^|\s)(?:не|крім|без|окрім|no|not|except|without)\s/iu.test(message)
    && (message.match(/(?:^|\s)(?:для|for)\s/giu) || []).length <= 1;
}

// Keep a schedule-wide palette local. Older servers and stored drafts still use two named fields.
function patternPalette(message) {
  if (!sharedDesign(message)) return null;
  const patternOnly = !/%|відсот|percent|малюн|картин|фотогра|pictures?|images?|зміша|mixed|однотонн|solid backgrounds?/iu.test(message);
  const mentions = colorMentions(message);
  if (!mentions.length) {
    const count = Number(message.match(/(?:^|\s)(\d{1,2})\s*(?:кольор|колір|colou?rs?)/iu)?.[1]);
    if (count >= 3 && count <= patternOptions.palette.length) {
      const sequence = ['blue', 'violet', 'orange', 'pink', 'amber', 'teal', 'mint', 'indigo', 'green',
        'red', 'sky', 'brown', 'gray', 'white', 'black'];
      return { colors: sequence.slice(0, count), fill: 'gradient', patternOnly };
    }
  }
  if (mentions.length < 3) return null;
  const colors = mentions.map(item => item.color);
  const gaps = mentions.map(({ start }, i) => message.slice(i ? mentions[i - 1].end : 0, start));
  if (gaps.slice(1).some(gap => /(?:^|\s)(?:для|for)\s/iu.test(gap))) return null;
  const split = gaps.findIndex((gap, i) => i > 0 && /фон|тл[оіау]|background|backdrop|(?:^|\s)(?:на|on)\s|візерун|узор|орнамент|pattern|motif|foreground|ink\b/iu.test(gap));
  const fill = /однотон|суцільн|\bsolid\b/iu.test(message) ? 'solid' : 'gradient';
  if (split < 1) return { colors, fill, patternOnly };
  const first = colors.slice(0, split);
  const second = colors.slice(split);
  const inkFirst = /фон|тл[оіау]|background|backdrop/iu.test(gaps[split])
    || /(?:^|\s)(?:на|on)(?: a| the)?\s*$/iu.test(gaps[split]);
  return { colors, fill, patternOnly, base: inkFirst ? second : first, ink: inkFirst ? first : second };
}

function patternWishes(message) {
  if (!sharedDesign(message) || /;/u.test(message)) return {};
  const kinds = Object.keys(motifs).filter(key => motifs[key].test(message));
  return { ...(kinds.length === 1 && { kind: kinds[0] }), ...patternColors(message) };
}

function patternsOnly(text) {
  return /^(?:(?:тільки|лише) візерунки|patterns only|only patterns)[.!]?$/iu.test(text.trim());
}

module.exports = { PATTERN_LIMITS, patternOptions, validPatternRequest, mentionsMotif, mentionsPatterns, isPatternCommand, patternWishes, patternPalette, hasPatternDetails, patternsOnly };
