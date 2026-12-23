const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;
global.__DEV__ = false;
const root = path.resolve(__dirname, '..');

// The card's background counts the card's renders: LessonCardPure renders it exactly once each time.
let renders = 0;
function loadLessonCard() {
  const filename = path.join(root, 'src/pages/Schedule/components/LessonCard.jsx');
  const code = babel.transformSync(fs.readFileSync(filename, 'utf8'), { filename, presets: ['babel-preset-expo'] }).code;
  const mocks = {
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
    '../../../hooks/useNowTick': { useNowTick: () => null },
    '../../../hooks/useSystemThemeColors': { __esModule: true, default: () => ({ isDark: false }) },
    '../../../hooks/useReducedMotionPreference': { __esModule: true, default: () => false },
    '../../../config/themes': { __esModule: true, default: { accentColors: {} } },
    '../../../config/subjectIcons': { getIconComponent: () => 'PatternIcon' },
    '../../../utils/haptics': { triggerHaptic() {} },
    '../../../utils/i18n': { t: key => key },
    '../../../utils/scheduleDisplay': { formatLessonLocation: (building, room) => [building, room].map(value => String(value ?? '').trim()).filter(Boolean).join(', ') },
    '../../../utils/scheduleColors': { getLessonColors: () => ({ subjectColor: '#999', activeGrad: null }) },
    '../../../utils/gradientColors': {
      colorWithAlpha: color => color, getGradientColor: (_, color) => color, getGradientColors: () => [],
      getReadableForeground: () => '#111', isLightForeground: () => false,
      resolveValidColor: (color, fallback) => color ?? fallback,
    },
  };
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = loaded.require.bind(loaded);
  loaded.require = name => (name in mocks ? mocks[name] : original(name));
  loaded._compile(code, filename);
  return loaded.exports.LessonCardPure;
}

const LessonCardPure = loadLessonCard();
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
    assert.equal(art.props.ratio, width / 76);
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
    assert.equal(art.props.ratio, width / height);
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
  assert.equal(compact.tree.root.findByType('ClassPicture').props.ratio, 104 / 112);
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
    assert.equal(background.props.ratio, width / height);
    assert.equal(card.tree.root.findAllByType('SubjectPattern').length, 0);
  }
});
