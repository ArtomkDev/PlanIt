const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const { setTestTimeZone } = require('./testTimeZone.cjs');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;
global.__DEV__ = false;
const root = path.resolve(__dirname, '..');

// The card's background counts the card's renders: LessonCardPure renders it exactly once each time.
let renders = 0;
let appScheme = 'light';
let tickNow = null;
function loadComponent(file, mocks) {
  const filename = path.join(root, file);
  const code = babel.transformSync(fs.readFileSync(filename, 'utf8'), { filename, presets: ['babel-preset-expo'] }).code;
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = loaded.require.bind(loaded);
  loaded.require = name => (name in mocks ? mocks[name] : original(name));
  loaded._compile(code, filename);
  return loaded.exports;
}

function loadLessonCard() {
  const mocks = {
    '../dayTimelineLayout': { DAY_CARD_HEIGHT: 90 },
    './useActivityTransition': { __esModule: true, default: () => ({ activeOpacity: 0, inactiveOpacity: 1 }) },
    '../../../components/ClassPicture': { __esModule: true, default: 'ClassPicture' },
    './CardIcon': { __esModule: true, default: 'CardIcon' },
    'react-native-reanimated': {
      createAnimatedComponent: component => component,
      Easing: { linear: value => value },
      useAnimatedProps: read => ({ read }),
      useAnimatedReaction() {},
      useSharedValue: initial => React.useRef({ value: initial }).current,
      runOnJS: callback => callback,
      withTiming: target => target,
      withDelay: (_delay, animation) => animation,
      cancelAnimation() {},
    },
    'react-native': {
      StyleSheet: { create: x => x, absoluteFill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } },
      Text: 'Text', View: 'View', TouchableOpacity: 'TouchableOpacity',
      Animated: { View: 'AnimatedView', Value: class { constructor(value) { this.value = value; } } },
      Platform: { OS: 'web', select: options => options.web ?? options.default },
    },
    'react-native-svg': { __esModule: true, default: 'Svg', Defs: 'Defs', G: 'G', Use: 'Use', LinearGradient: 'LinearGradient', Mask: 'Mask', Rect: 'Rect', Stop: 'Stop' },
    '../../../components/SubjectPattern': { __esModule: true, default: 'SubjectPattern' },
    '../../../components/ui/GradientBackground': {
      __esModule: true,
      default: props => { renders += 1; return React.createElement('GradientBackground', props, props.children); },
    },
    '../../../context/ScheduleProvider': { useScheduleData: () => ({}) },
    '../../../context/DayScheduleProvider': { useDaySchedule: () => ({}) },
    '../../../hooks/useNowTick': { useNowTick: () => tickNow },
    '../../../hooks/useAppTheme': { __esModule: true, default: () => ({
      colorScheme: appScheme, colors: { radius: appScheme === 'dark' ? 12 : 20 },
    }) },
    '../../../hooks/useReducedMotionPreference': { __esModule: true, default: () => false },
    '../../../config/themes': { __esModule: true, default: { accentColors: {} } },
    '../../../config/subjectIcons': { getIconComponent: () => 'PatternIcon' },
    '../../../utils/haptics': { triggerHaptic() {} },
    '../../../utils/i18n': { t: key => key },
    '../../../utils/scheduleDisplay': { formatDurationLabel: minutes => `${minutes} min`, formatLessonLocation: (building, room) => [building, room].map(value => String(value ?? '').trim()).filter(Boolean).join(', ') },
    '../../../utils/scheduleColors': { getLessonColors: () => ({ subjectColor: '#999', activeGrad: null }) },
    '../../../utils/gradientColors': {
      colorWithAlpha: color => color, getGradientColor: (_, color) => color, getGradientColors: () => [],
      getReadableForeground: () => '#111', isLightForeground: () => false,
      resolveValidColor: (color, fallback) => color ?? fallback,
    },
  };
  return loadComponent('src/pages/Schedule/components/LessonCard.jsx', mocks);
}

const { default: LessonCard, LessonCardPure } = loadLessonCard();
const schedule = { subjects: [{ id: 'math', name: 'Mathematics', room: '204' }], teachers: [], gradients: [] };
const lesson = { subjectId: 'math', timeInfo: { start: '08:30', end: '09:50' } };

async function mountCard(t, props) {
  let tree;
  await act(async () => { tree = create(React.createElement(LessonCardPure, { lesson, schedule, lang: 'en', ...props })); });
  t.after(async () => act(async () => tree.unmount()));
  const background = () => tree.root.findByType('GradientBackground');
  return {
    tree,
    layout: (width, height) => act(async () => background().props.onLayout({ nativeEvent: { layout: { width, height } } })),
  };
}

test('a week card follows its height only, so a grid narrowing beside a panel does not render it', async t => {
  const card = await mountCard(t, { compact: true });
  await card.layout(180, 120);
  const settled = renders;
  for (const width of [170, 150, 132, 120]) await card.layout(width, 120);
  assert.equal(renders, settled, 'no render while its column narrows');
  await card.layout(120, 80);
  assert.equal(renders, settled + 1, 'a lower row lays its title and footer out again');
});

const flatten = style => (Array.isArray(style) ? Object.assign({}, ...style.flat(Infinity).filter(Boolean)) : style || {});
const withTeacher = {
  subjects: [{ id: 'math', name: 'Mathematics', room: '204', teacher: 'ada' }],
  teachers: [{ id: 'ada', name: 'Ada Lovelace' }],
  gradients: [],
};

test('a week card gives the title the room first, then stacks the teacher and the room at the bottom', async t => {
  const card = await mountCard(t, { compact: true, schedule: withTeacher });
  const title = () => card.tree.root.find(node => node.type === 'Text' && node.props.children === 'Mathematics');
  const footer = () => {
    const teacher = card.tree.root.findAll(node => node.type === 'Text' && node.props.children === 'Ada Lovelace');
    return teacher.length ? flatten(teacher[0].parent.parent.props.style) : null;
  };

  await card.layout(180, 168);
  assert.equal(footer().flexDirection, 'column', 'a tall card puts the teacher and the room on lines of their own');
  assert.equal(footer().marginTop, 'auto', 'they sit at the bottom of the card');
  assert.equal(title().props.numberOfLines, 6, 'the title may take every line left above them');

  await card.layout(180, 80);
  assert.equal(footer().flexDirection, 'row', 'a lower card keeps them side by side');
  assert.equal(title().props.numberOfLines, 2);

  await card.layout(180, 50);
  assert.equal(footer(), null, 'a row too low for them shows the title alone');
  assert.equal(title().props.numberOfLines, 2);
});

test('a week card has the day card colours: the full subject gradient and its readable text', async t => {
  const card = await mountCard(t, { compact: true });
  const background = card.tree.root.findByType('GradientBackground');
  assert.equal(background.props.gradientOpacity, undefined);
  assert.equal(background.props.fallbackColor, '#999');
  assert.equal(flatten(background.props.style).borderWidth, undefined, 'no frame around the colour');
  const title = card.tree.root.find(node => node.type === 'Text' && node.props.children === 'Mathematics');
  assert.equal(flatten(title.props.style).color, '#111');
});

test('a tall day card keeps the teacher and the room side by side', async t => {
  const card = await mountCard(t, { compact: false, decorationsReady: false, schedule: withTeacher });
  await card.layout(360, 200);
  const teacher = card.tree.root.find(node => node.type === 'Text' && node.props.children === 'Ada Lovelace');
  assert.equal(flatten(teacher.parent.parent.props.style).flexDirection, 'row');
});

test('a day card still follows its width, which its background pattern fills', async t => {
  const card = await mountCard(t, { compact: false, decorationsReady: false });
  await card.layout(360, 120);
  const settled = renders;
  await card.layout(320, 120);
  assert.equal(renders, settled + 1);
});

test('a week card being resized keeps its layout on every frame and takes its final size once the resize ends', async t => {
  let tree;
  const resizeGate = { active: false, listeners: new Set() };
  await act(async () => { tree = create(React.createElement(LessonCardPure, { lesson, schedule: withTeacher, lang: 'en', compact: true, resizeGate })); });
  t.after(async () => act(async () => tree.unmount()));
  const layout = (width, height) => act(async () => tree.root.findByType('GradientBackground').props.onLayout({ nativeEvent: { layout: { width, height } } }));
  const footer = () => {
    const teacher = tree.root.findAll(node => node.type === 'Text' && node.props.children === 'Ada Lovelace');
    return teacher.length ? flatten(teacher[0].parent.parent.props.style) : null;
  };

  await layout(180, 168);
  assert.equal(footer().flexDirection, 'column');
  const settled = renders;
  resizeGate.active = true;
  for (const height of [150, 130, 110, 90, 80]) await layout(180, height);
  assert.equal(renders, settled, 'no render as the resize starts or on any of its frames');
  assert.equal(footer().flexDirection, 'column', 'it keeps the layout it had');
  resizeGate.active = false;
  await act(async () => resizeGate.listeners.forEach(release => release()));
  assert.equal(footer().flexDirection, 'row', 'then takes the final size at once');
  const released = renders;
  await act(async () => resizeGate.listeners.forEach(release => release()));
  assert.equal(renders, released, 'a card with nothing held back does not render again');
  await act(async () => tree.unmount());
  assert.equal(resizeGate.listeners.size, 0, 'an unmounted card stops listening');
});

test('a week card that appears in the middle of a resize is measured at once', async t => {
  let tree;
  const resizeGate = { active: true, listeners: new Set() };
  await act(async () => { tree = create(React.createElement(LessonCardPure, { lesson, schedule: withTeacher, lang: 'en', compact: true, resizeGate })); });
  t.after(async () => act(async () => tree.unmount()));
  await act(async () => tree.root.findByType('GradientBackground').props.onLayout({ nativeEvent: { layout: { width: 180, height: 80 } } }));
  const teacher = tree.root.findAll(node => node.type === 'Text' && node.props.children === 'Ada Lovelace');
  assert.equal(flatten(teacher[0].parent.parent.props.style).flexDirection, 'row');
});

test('short week rows hide decorative icons but keep the chosen picture when the panel opens', async t => {
  const subject = { ...schedule.subjects[0], picture: 'hideAndSeek' };
  const card = await mountCard(t, {
    compact: true, decorationsReady: false, schedule: { ...schedule, subjects: [subject] },
  });
  for (const width of [210, 148]) {
    await card.layout(width, 76);
    const art = card.tree.root.findByType('ClassPicture');
    assert.equal(art.props.picture.id, 'hideAndSeek');
    assert.deepEqual(art.props.size, { width, height: 76 });
    assert.equal(card.tree.root.findAllByType('PatternIcon').length, 0);
  }
});

test('full-bleed pictures follow the actual aspect ratio, with 50 free and 53 total', async t => {
  const { CLASS_PICTURE_PACKS, CLASS_PICTURES, getClassPicture } = require('../src/config/classPictures.js');
  assert.equal(new Set(CLASS_PICTURES.map(item => item.id)).size, 53);
  assert.equal(CLASS_PICTURES.filter(item => getClassPicture(item.id, false)).length, 50);
  assert.equal(CLASS_PICTURES.filter(item => getClassPicture(item.id, true)).length, 53);
  assert.deepEqual(CLASS_PICTURE_PACKS.slice(5).map(pack => pack.pictures.length), [6, 6, 6, 6, 6]);
  const characters = CLASS_PICTURE_PACKS.find(pack => pack.id === 'characters');
  assert.equal(characters.pictures.length, 10);
  for (const picture of characters.pictures) assert.equal(getClassPicture(picture.id, false), picture);
  for (const id of ['hideAndSeek', 'loop', 'paperBoat', 'frog', 'sakura', 'honeybee', 'koi', 'fox', 'rocket', 'headphones']) {
    assert.equal(getClassPicture(id, false).id, id);
  }
  for (const id of ['jellyfish', 'vinyl', 'flyingSaucer']) {
    assert.equal(getClassPicture(id, false), undefined);
    assert.equal(getClassPicture(id, true).id, id);
  }
  assert.equal(getClassPicture('https://example.org/art.png', true), undefined);
  const illustrated = picture => ({ ...schedule, subjects: [{ ...schedule.subjects[0], picture }] });
  const card = await mountCard(t, { schedule: illustrated('paperBoat'), compact: true });
  for (const [width, height] of [[300, 100], [108, 144], [80, 144]]) {
    await card.layout(width, height);
    const art = card.tree.root.findByType('ClassPicture');
    assert.deepEqual(art.props.size, { width, height });
    assert.equal(art.parent.props.pointerEvents, 'none');
    assert.equal(art.parent.props.style[0].position, 'absolute');
    assert.equal(card.tree.root.findAllByType('PatternIcon').length, 0);
    assert.equal(flatten(card.tree.root.findByProps({ children: 'Mathematics' }).props.style).color, '#FFFFFF');
  }
  const character = await mountCard(t, { schedule: illustrated('plumSketch') });
  const drawing = character.tree.root.findByType('ClassPicture');
  assert.equal(drawing.props.picture.id, 'plumSketch');
  assert.equal(drawing.props.hasTimeBadge, true);
  const retired = await mountCard(t, { schedule: illustrated('dunes-amber'), premiumAppearance: true });
  assert.equal(retired.tree.root.findAllByType('ClassPicture').length, 0);
  const premium = illustrated('jellyfish');
  const locked = await mountCard(t, { schedule: premium });
  await locked.layout(360, 98);
  assert.equal(locked.tree.root.findAllByType('ClassPicture').length, 0);
  const compact = await mountCard(t, { schedule: premium, compact: true });
  await compact.layout(180, 112);
  await compact.layout(104, 112);
  await act(async () => compact.tree.update(React.createElement(LessonCardPure, {
    lesson, lang: 'en', compact: true, schedule: premium, premiumAppearance: true,
  })));
  assert.deepEqual(compact.tree.root.findByType('ClassPicture').props.size, { width: 104, height: 112 });
  const unlocked = await mountCard(t, { schedule: premium, premiumAppearance: true });
  await unlocked.layout(360, 98);
  assert.equal(unlocked.tree.root.findByType('ClassPicture').props.picture.id, 'jellyfish');
});

test('a pattern replaces the subject icon texture at day and week aspect ratios', async t => {
  const { DEFAULT_PATTERN } = require('../src/config/classPatterns.js');
  const subject = { ...schedule.subjects[0], pattern: DEFAULT_PATTERN, icon: 'math' };
  for (const [width, height, compact] of [[352, 100, false], [94, 130, true]]) {
    const card = await mountCard(t, { schedule: { ...schedule, subjects: [subject] }, compact });
    await card.layout(width, height);
    const background = card.tree.root.findByType('ClassPicture');
    assert.deepEqual(background.props.picture.pattern, DEFAULT_PATTERN);
    assert.deepEqual(background.props.size, { width, height });
    assert.equal(card.tree.root.findAllByType('SubjectPattern').length, 0);
  }
});

test('a larger card repeats the same pattern at the selected zoom in both directions', async t => {
  const { Resvg } = require('@resvg/resvg-js');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { DEFAULT_PATTERN } = require('../src/config/classPatterns.js');
  const svg = { __esModule: true, default: 'svg', Rect: 'rect', Path: 'path', Defs: 'defs', LinearGradient: 'linearGradient', Stop: 'stop' };
  const Picture = loadComponent('src/components/ClassPicture.jsx', {
    'react-native': {}, 'react-native-svg': svg, './ClassIllustrations': {},
    './CardPattern': loadComponent('src/components/CardPattern.jsx', { 'react-native-svg': svg }),
  }).default;
  const pattern = {
    ...DEFAULT_PATTERN, kind: 'sprigs', zoom: 125, x: -13, y: 9, ink: { colors: ['#bb0033'], angle: 0 },
  };
  const subject = { ...schedule.subjects[0], pattern };
  const card = await mountCard(t, { compact: true, schedule: { ...schedule, subjects: [subject] } });
  const draw = async (width, height) => {
    await card.layout(width, height);
    const props = card.tree.root.findByType('ClassPicture').props;
    const markup = renderToStaticMarkup(React.createElement('svg', { xmlns: 'http://www.w3.org/2000/svg', width, height },
      React.createElement(Picture, props)));
    return new Resvg(markup).render().pixels;
  };
  // At 125% a 40-unit tile spans 50 pixels. Odd tile counts keep the same centre alignment.
  const step = 50;
  const rowBytes = step * 4;
  const tile = await draw(step, step);
  assert.ok(tile.includes(0xbb), 'the tile contains the leaves');
  for (const [width, height] of [[150, 150], [150, 250], [550, 50], [50, 550]]) {
    const pixels = await draw(width, height);
    for (let y = 0; y < height; y++) {
      const row = (y % step) * rowBytes;
      const expected = tile.subarray(row, row + rowBytes);
      for (let x = 0; x < width; x += step) {
        const offset = (y * width + x) * 4;
        assert.ok(pixels.subarray(offset, offset + rowBytes).equals(expected), `${width}×${height} at ${x},${y}`);
      }
    }
  }
});

test('a day card takes the app theme, not the theme of the system', async t => {
  t.after(() => { appScheme = 'light'; });
  for (const scheme of ['light', 'dark']) {
    appScheme = scheme;
    let tree;
    await act(async () => { tree = create(React.createElement(LessonCard, { lesson })); });
    assert.equal(tree.root.findAllByProps({ lesson, isDark: scheme === 'dark' }).length, 1, scheme);
    assert.equal(flatten(tree.root.findByType('GradientBackground').props.style).borderRadius, scheme === 'dark' ? 12 : 20);
    await act(async () => tree.unmount());
  }
});

test('the place chip shrinks into the width the teacher leaves, and a place alone may use the whole row', async t => {
  const card = await mountCard(t, { schedule: withTeacher });
  const chip = label => flatten(card.tree.root.find(node => node.type === 'Text' && node.props.children === label).parent.props.style);
  assert.deepEqual([chip('204').maxWidth, chip('204').flexShrink], ['100%', 1]);
  assert.deepEqual([chip('Ada Lovelace').maxWidth, chip('Ada Lovelace').flexShrink], ['55%', undefined]);
});

test('the countdown fills up with the part of the class that has passed', async t => {
  const targetDate = new Date(2026, 11, 25);
  t.after(() => { tickNow = null; });
  for (const [hour, minute, width] of [[8, 30, '0%'], [9, 10, '50%'], [9, 30, '75%']]) {
    tickNow = new Date(2026, 11, 25, hour, minute).getTime();
    const card = await mountCard(t, { targetDate });
    assert.equal(flatten(card.tree.root.findByProps({ testID: 'lesson-elapsed' }).props.style).width, width);
  }
  tickNow = new Date(2026, 11, 25, 8, 0).getTime();
  const later = await mountCard(t, { targetDate });
  assert.equal(later.tree.root.findAllByProps({ testID: 'lesson-elapsed' }).length, 0);
});

test('the card uses elapsed minutes across a gap and does not start twice when the clock goes back', async t => {
  setTestTimeZone(t, 'Europe/Kyiv');
  t.after(() => { tickNow = null; });
  tickNow = Date.parse('2026-03-29T04:00:00+03:00');
  const card = await mountCard(t, { targetDate: new Date(2026, 2, 29),
    lesson: { ...lesson, timeInfo: { start: '02:45', end: '04:15' } } });
  assert.equal(flatten(card.tree.root.findByProps({ testID: 'lesson-elapsed' }).props.style).width, '50%');
  tickNow = Date.parse('2026-10-25T03:25:00+02:00');
  const over = await mountCard(t, { targetDate: new Date(2026, 9, 25),
    lesson: { ...lesson, timeInfo: { start: '03:15', end: '03:45' } } });
  assert.equal(over.tree.root.findAllByProps({ testID: 'lesson-elapsed' }).length, 0);
});

test('the countdown of a week card takes only its own width, so the class type stays readable', async t => {
  const now = { ...lesson, data: { type: 'Seminar' }, timeInfo: { start: '08:30', end: '09:50' } };
  const props = { lesson: now, targetDate: new Date(2026, 11, 25) };
  tickNow = new Date(2026, 11, 25, 9, 0).getTime();
  t.after(() => { tickNow = null; });
  const rangeIcons = card => card.tree.root.findAllByProps({ name: 'clock' }).length;
  const pill = card => flatten(card.tree.root.findByProps({ name: 'hourglass' }).parent.props.style);
  const week = await mountCard(t, { ...props, compact: true });
  assert.equal(rangeIcons(week), 0);
  assert.equal(pill(week).position, 'relative');
  const day = await mountCard(t, props);
  assert.equal(rangeIcons(day), 1);
  assert.equal(pill(day).position, 'absolute', 'a day card swaps the range for the countdown in place');
});

const textOf = (card, testID) => card.tree.root.findAllByProps({ testID })
  .filter(node => typeof node.type === 'string').map(node => (node.type === 'Text' ? node : node.findByType('Text')).props.children);
const texts = card => card.tree.root.findAllByType('Text').map(node => node.props.children);

test('a week card follows its compact, plain or custom theme radius', async t => {
  for (const [props, expected] of [[{}, 14], [{ cardStyle: 'plain' }, 6], [{ cardStyle: 'plain', cardRadius: 20 }, 20]]) {
    const card = await mountCard(t, { compact: true, ...props });
    assert.equal(flatten(card.tree.root.findByType('GradientBackground').props.style).borderRadius, expected);
  }
});

test('on a short active card the custom hours stay clear of the countdown', async t => {
  tickNow = new Date(2026, 11, 25, 9, 0).getTime();
  t.after(() => { tickNow = null; });
  const card = await mountCard(t, { targetDate: new Date(2026, 11, 25), compact: true, showTime: true });
  for (const [height, label] of [[98, '08:30–09:50'], [64, '08:30']]) {
    await card.layout(116, height);
    assert.deepEqual(textOf(card, 'lesson-own-time'), [label]);
    const header = card.tree.root.findByProps({ name: 'hourglass' }).parent.parent.parent;
    assert.equal(header.findAllByProps({ testID: 'lesson-own-time' }).length, 0);
  }
});

test('a class at its own time says it on every height it can have in the week', async t => {
  const own = { ...lesson, data: { type: 'Lab' }, timeInfo: { start: '09:00', end: '13:00' } };
  const card = await mountCard(t, { lesson: own, compact: true, showTime: true, schedule: withTeacher });
  await card.layout(180, 340);
  assert.deepEqual(textOf(card, 'lesson-own-time'), ['09:00–13:00']);
  assert.deepEqual(textOf(card, 'lesson-type'), ['Lab'], 'a tall card keeps the type in its top row');
  await card.layout(180, 40);
  assert.deepEqual(texts(card), ['Mathematics', '09:00'], 'a low one keeps the title and the start');

  const slotted = await mountCard(t, { lesson: own, compact: true });
  await slotted.layout(180, 340);
  assert.deepEqual(textOf(slotted, 'lesson-own-time'), [], 'the row already names the time of a slot');
});

test('a card that shares its column keeps the time and the place before the rest', async t => {
  const own = { ...lesson, data: { type: 'Lab' }, timeInfo: { start: '10:00', end: '11:20' } };
  const card = await mountCard(t, { lesson: own, compact: true, showTime: true, narrow: true, taskCount: 2, schedule: withTeacher });
  await card.layout(90, 100);
  assert.deepEqual(texts(card), ['10:00–11:20', 'Mathematics', '204']);
  await card.layout(70, 100);
  assert.deepEqual(textOf(card, 'lesson-own-time'), ['10:00'], 'both times do not fit there');
  await card.layout(90, 200);
  assert.deepEqual(texts(card), ['Lab', 2, 'Mathematics', '10:00–11:20', 'Ada Lovelace', '204'], 'a tall one has room for everything');
});

test('day cards distinguish the number of tasks from the slot number', async t => {
  const card = await mountCard(t, { lesson: { ...lesson, slotNumber: 2 }, taskCount: 4 });
  assert.deepEqual(textOf(card, 'lesson-slot-number'), [2]);
  assert.equal(card.tree.root.findByProps({ accessibilityLabel: 'tasks.count' }).props.children, 'tasks.count');
  const empty = await mountCard(t, { taskCount: 0 });
  assert.equal(empty.tree.root.findAllByProps({ accessibilityLabel: 'tasks.count' }).length, 0);
});

test('a day card shows how long its class is: a low one keeps the place by the title, a tall one names the length', async t => {
  const height = card => flatten(card.tree.root.findByType('GradientBackground').props.style).minHeight;
  const usual = await mountCard(t, { schedule: withTeacher });
  assert.equal(height(usual), 90);
  assert.ok(texts(usual).includes('08:30 – 09:50'));
  const short = await mountCard(t, { schedule: withTeacher, dayHeight: 64 });
  assert.equal(height(short), 64);
  assert.deepEqual(texts(short), ['08:30 – 09:50', 'Mathematics', '204']);
  const long = await mountCard(t, { schedule: withTeacher, dayHeight: 270 });
  assert.equal(height(long), 270);
  assert.ok(texts(long).includes('08:30 – 09:50 · 80 min'));
  assert.ok(texts(long).includes('Ada Lovelace'));
});
