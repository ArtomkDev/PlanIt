const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const { setTestTimeZone } = require('./testTimeZone.cjs');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;

function load(relative, mocks = {}) {
  const filename = path.resolve(__dirname, '..', relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.require = name => {
    assert.ok(name in mocks, name);
    return mocks[name];
  };
  mod._compile(babel.transformFileSync(filename, {
    configFile: false, babelrc: false,
    plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
  }).code, filename);
  return mod.exports;
}

const scheduleTime = load('src/utils/scheduleTime.js');
let now = null;
const panelModule = load('src/pages/Schedule/components/DaySummaryPanel.jsx', {
  react: React,
  'react-native': {
    Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', View: 'View',
    StyleSheet: { create: value => value, hairlineWidth: 1 },
  },
  'phosphor-react-native': { CheckSquare: 'CheckSquare', Square: 'Square' },
  '../../../components/ui/SelectionButton': load('src/components/ui/SelectionButton.jsx', {
    react: React, 'react-native': { Pressable: 'Pressable', Platform: { OS: 'web' } },
  }),
  '../../../components/ui/SidePanel': { __esModule: true, default: 'SidePanel' },
  '../../../config/themes': { getReadableTextColor: (color) => color },
  '../../../config/uiTokens': load('src/config/uiTokens.js', {}),
  '../../../context/TimeFormatContext': require('../src/context/TimeFormatContext.js'),
  '../../../hooks/useNowTick': { useNowTick: () => now },
  '../../../utils/plannerClock': require('../src/utils/plannerClock.js'),
  '../../../utils/scheduleTime': scheduleTime,
  '../../../utils/scheduleColors': { getLessonColors: () => ({ subjectColor: '#2458ad' }) },
  '../../../utils/scheduleDisplay': { formatDurationLabel: (minutes) => `${minutes} schedule.main_screen.minutes`, formatLessonLocation: (...parts) => parts.slice(0, 2).filter(Boolean).join(', ') },
  '../../../utils/i18n': {
    t: (key, _lang, params) => (key === 'locale' ? 'uk-UA' : params ? `${key}${JSON.stringify(params)}` : key),
  },
});
const { default: DaySummaryPanel, getDayFocus } = panelModule;

const lesson = (index, start, end, subjectId = 'math', data = {}) => ({ subjectId, index, timeInfo: { start, end }, data });
const tuesday = new Date(2026, 10, 10);
const at = (hour, minute = 0) => new Date(2026, 10, 10, hour, minute).getTime();
const lessons = [lesson(0, '08:30', '09:50'), lesson(1, '10:00', '11:20'), lesson(3, '13:10', '14:30', 'arch')];

test('today shows the class in progress, then the next one, then that the day is over', () => {
  assert.deepEqual(getDayFocus(tuesday, lessons, at(9)), { lesson: lessons[0], state: 'now', minutes: 50 });
  assert.deepEqual(getDayFocus(tuesday, lessons, at(9, 55)), { lesson: lessons[1], state: 'next', minutes: 5 });
  assert.deepEqual(getDayFocus(tuesday, lessons, at(11, 30)), { lesson: lessons[2], state: 'next', minutes: 100 });
  assert.deepEqual(getDayFocus(tuesday, lessons, at(15)), { state: 'done' });
  assert.equal(getDayFocus(tuesday, [], at(9)), null);
});

test('another day shows its first class', () => {
  assert.deepEqual(getDayFocus(tuesday, lessons, new Date(2026, 10, 9, 12).getTime()), { lesson: lessons[0], state: 'first' });
});

test('the day focus stops at the real end of a class across a skipped hour or midnight', t => {
  setTestTimeZone(t, 'Europe/Kyiv');
  const date = new Date(2026, 2, 29);
  const spring = lesson(0, '03:30', '04:15');
  assert.deepEqual(getDayFocus(date, [spring], new Date(2026, 2, 29, 4, 5).getTime()),
    { lesson: spring, state: 'now', minutes: 10 });
  assert.deepEqual(getDayFocus(date, [spring], new Date(2026, 2, 29, 4, 15).getTime()), { state: 'done' });
  assert.deepEqual(getDayFocus(date, [lesson(1, '03:10', '03:40')], date.getTime()), { state: 'done' });
  process.env.TZ = 'America/Santiago';
  const overnight = lesson(0, '23:40', '01:10');
  assert.deepEqual(getDayFocus(new Date(2026, 8, 5), [overnight], new Date(2026, 8, 5, 23, 50).getTime()),
    { lesson: overnight, state: 'now', minutes: 20 });
});

test('the day panel counts the repeated hour as available time', async t => {
  setTestTimeZone(t, 'Europe/Kyiv');
  const dayData = { timeline: [
    { type: 'lesson', lesson: lesson(0, '02:00', '02:45') },
    { type: 'free', start: '02:45', end: '04:15', duration: 90 },
    { type: 'lesson', lesson: lesson(1, '04:15', '04:45') },
  ] };
  let tree;
  await act(async () => {
    tree = create(React.createElement(DaySummaryPanel, {
      date: new Date(2026, 9, 25), dayData, schedule: {}, themeColors: {}, lang: 'uk', getRelatedTasks: () => [],
    }));
  });
  t.after(() => act(async () => tree.unmount()));
  assert.ok(tree.root.findAllByType('Text').some(node => node.props.children === '150 schedule.main_screen.minutes'));
});

test('the day ends with its longest class, not with the last one to start', async t => {
  const long = { ...lessons[0], timeInfo: { start: '09:00', end: '15:00' } };
  const inside = { ...lessons[1], timeInfo: { start: '10:00', end: '11:20' } };
  let tree;
  await act(async () => { tree = create(React.createElement(DaySummaryPanel, {
    date: new Date(2026, 9, 6), dayData: { timeline: [{ type: 'lesson', lesson: long }, { type: 'lesson', lesson: inside }] },
    schedule: { subjects: [] }, themeColors: {}, lang: 'uk', getRelatedTasks: () => [], onLessonPress() {},
  })); });
  t.after(async () => act(async () => tree.unmount()));
  assert.match(tree.root.findByType('SidePanel').props.title, /09:00 – 15:00/);
});

test('the panel sums up the day, its free time and the tasks of its classes', async t => {
  const schedule = { subjects: [{ id: 'math', name: 'Математика', room: '301' }, { id: 'arch', name: 'Архітектура' }] };
  const dayData = { timeline: [
    { type: 'lesson', lesson: lessons[0] },
    { type: 'break', start: '09:50', end: '10:00', duration: 10 },
    { type: 'lesson', lesson: lessons[1] },
    { type: 'free', start: '11:20', end: '13:10', duration: 110, missingSlots: [3] },
    { type: 'lesson', lesson: lessons[2] },
  ] };
  const getRelatedTasks = (item) => item.index === 3
    ? [{ id: 'done', text: 'Звіт', completed: true }, { id: 'open', text: 'Підготуватися' }]
    : [];
  const opened = [], toggled = [];
  let tree;
  await act(async () => {
    tree = create(React.createElement(DaySummaryPanel, {
      date: new Date(2026, 9, 6), dayData, schedule, themeColors: {}, lang: 'uk', getRelatedTasks,
      onLessonPress: item => opened.push(item.index),
      onToggleTask: task => toggled.push(task.id),
    }));
  });
  t.after(async () => act(async () => tree.unmount()));
  const text = tree.root.findAllByType('Text').map(node => [node.props.children].flat().join('')).join('\n');
  const panel = tree.root.findByType('SidePanel').props;
  assert.match(panel.title, /schedule\.day_panel\.classes\{"count":3\} · 08:30 – 14:30/, 'the summary heads the panel');
  assert.deepEqual([panel.role, panel.accessibilityLabel, panel.contentKey], ['complementary', 'schedule.day_panel.label', new Date(2026, 9, 6).toDateString()]);
  assert.doesNotMatch(text, /day_panel\.classes/, 'the title is not repeated in the body');
  assert.match(text, /schedule\.day_panel\.first/);
  assert.match(text, /Математика/);
  assert.match(text, /08:30 – 09:50 · 301/);
  assert.match(text, /11:20 – 13:10/);
  assert.doesNotMatch(text, /09:50 – 10:00/, 'short breaks are not free time');
  const checks = tree.root.findAllByType('Pressable').filter(row => row.props.accessibilityRole === 'checkbox');
  assert.deepEqual(checks.map(row => row.props['aria-checked']), [false, true]);
  assert.match(checks[0].props.accessibilityLabel, /Архітектура.*Підготуватися/);
  await act(async () => checks[0].props.onKeyDown({ key: ' ', preventDefault() {}, stopPropagation() {} }));
  await act(async () => checks[1].props.onPress());
  assert.deepEqual(toggled, ['open', 'done']);
  assert.deepEqual(opened, [], 'completing tasks leaves the day in view');
  const tasks = tree.root.findAllByType('Pressable').filter(row => row.props.accessibilityHint === 'schedule.lesson_viewer.go_to_lesson');
  assert.deepEqual(tasks.map(node => node.findAllByType('Text')[0].props.children), ['Підготуватися', 'Звіт'], 'open tasks come first');
  await act(async () => tasks[0].props.onPress());
  assert.deepEqual(opened, [3]);
  assert.deepEqual(toggled, ['open', 'done'], 'opening the class keeps completion unchanged');
});

test('below a tablet day the summary stays in the page with its own heading', async t => {
  let tree;
  await act(async () => {
    tree = create(React.createElement(DaySummaryPanel, {
      date: tuesday, dayData: { timeline: [] }, schedule: { subjects: [] }, themeColors: {}, lang: 'uk',
      getRelatedTasks: () => [], onLessonPress() {}, placement: 'below', contentMaxWidth: 720,
    }));
  });
  t.after(async () => act(async () => tree.unmount()));
  assert.equal(tree.root.findAllByType('SidePanel').length, 0);
  const heading = tree.root.findAll(node => node.type === 'Text' && node.props.accessibilityRole === 'header');
  assert.deepEqual(heading.map(node => node.props.children), ['schedule.day_schedule.no_classes']);
  assert.equal(tree.root.findByProps({ role: 'complementary' }).props['aria-label'], 'schedule.day_panel.label');
});
