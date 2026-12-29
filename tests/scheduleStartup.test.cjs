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
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = mod.require.bind(mod);
  mod.require = name => name in mocks ? mocks[name] : originalRequire(name);
  mod._compile(babel.transformFileSync(filename).code, filename);
  return mod.exports;
}
const time = load('src/utils/scheduleTime.js');
const date = (day, hour = 0, minute = 0) => new Date(2026, 8, day, hour, minute);
const lesson = { subjectId: 'math', startTime: '09:00', endTime: '10:00' };
const fixture = () => ({
  id: 'schedule', repeat: 2, starting_week: date(21).toISOString(),
  start_time: '08:30', duration: 45, breaks: [10],
  schedule: Array.from({ length: 7 }, () => ({ week1: [], week2: [] })),
});

test('keeps today before, during, and between lessons; advances at the exact end', () => {
  const s = fixture();
  s.schedule[4].week1 = [lesson, { ...lesson, startTime: '12:00', endTime: '13:00' }];
  s.schedule[0].week2 = [lesson];
  for (const [hour, minute] of [[8, 0], [9, 30], [11, 0], [12, 59]]) {
    assert.equal(+time.getInitialScheduleDate(s, date(25, hour, minute)), +date(25));
  }
  assert.equal(+time.getInitialScheduleDate(s, date(25, 13)), +date(28));
});

test('skips weekends and empty weeks, including a full twelve-week cycle', () => {
  const s = fixture();
  s.schedule[0].week1 = [lesson];
  assert.equal(+time.getInitialScheduleDate(s, date(25, 18)), +date(35));
  s.repeat = 12;
  s.schedule[0].week12 = [lesson];
  s.schedule[0].week1 = [];
  const expected = date(21);
  expected.setDate(expected.getDate() + 77);
  assert.equal(+time.getInitialScheduleDate(s, date(21, 18)), +expected);
});

test('cancelled dates do not hide the next class after a complete cycle', () => {
  const s = fixture();
  s.schedule[0].week1 = [lesson];
  s.dateLessons = [
    { date: '2026-10-05', lessons: [] },
    { date: '2026-10-19', lessons: [null] },
  ];
  const evening = date(21, 18);
  assert.equal(+time.getInitialScheduleDate(s, evening), +new Date(2026, 10, 2));
  s.schedule[1].week1 = [lesson];
  assert.equal(+time.getInitialScheduleDate(s, evening), +date(22));
  s.dateLessons.push({ date: '2026-09-22', lessons: [] });
  assert.equal(+time.getInitialScheduleDate(s, evening), +new Date(2026, 9, 6));
});

test('automatic selection skips a future class entirely inside a clock gap and subsequent cancellations', t => {
  setTestTimeZone(t, 'Europe/Kyiv');
  const s = { ...fixture(), repeat: 1, starting_week: '2026-03-26' };
  const skipped = { ...lesson, startTime: '03:15', endTime: '03:45' };
  const saturday = new Date(2026, 2, 28, 18);
  s.schedule[6].week1 = [skipped];
  s.dateLessons = [{ date: '2026-04-05', lessons: [] }];
  assert.equal(+time.getInitialScheduleDate(s, saturday), +new Date(2026, 3, 12));
  s.schedule[0].week1 = [lesson];
  s.dateLessons.push({ date: '2026-03-29', lessons: [skipped] });
  assert.equal(+time.getInitialScheduleDate(s, saturday), +new Date(2026, 2, 30));
  s.dateLessons[1].lessons.push(lesson);
  assert.equal(+time.getInitialScheduleDate(s, saturday), +new Date(2026, 2, 29));
});

test('a one-time class can be the next day even without a recurring class', () => {
  const s = fixture();
  s.dateLessons = [
    { date: '2027-06-14', lessons: [lesson] },
    { date: '2026-09-21', lessons: [lesson] },
    { date: '2026-09-22', lessons: [null] },
    { date: '2026-09-31', lessons: [lesson] },
    { date: '2027-04-02', lessons: [lesson] },
  ];
  assert.equal(+time.getInitialScheduleDate(s, date(21, 9)), +date(21));
  assert.equal(+time.getInitialScheduleDate(s, date(21, 10)), +new Date(2027, 3, 2));
  s.schedule[0].week1 = [lesson];
  assert.equal(+time.getInitialScheduleDate(s, date(21, 10)), +date(35));
  s.dateLessons.push({ date: '2026-09-26', lessons: [lesson] });
  assert.equal(+time.getInitialScheduleDate(s, date(21, 10)), +date(26));
});

test('uses custom and slot times, ignores empty placeholders, handles overnight lessons', () => {
  const s = fixture();
  s.slotDurations = [45, 80];
  s.schedule[0].week1 = [null, { subjectId: 'math', timeMode: 'slot', slotNumber: 2 }];
  assert.equal(+time.getInitialScheduleDate(s, date(21, 10)), +date(21));
  assert.equal(+time.getInitialScheduleDate(s, date(21, 11)), +date(35));
  s.schedule[0].week1 = [{ ...lesson, startTime: '23:00', endTime: '00:30' }];
  assert.equal(+time.getInitialScheduleDate(s, date(21, 23, 59)), +date(21));
});

test('disabled and empty schedules fall back to today without mutating inputs', () => {
  const s = fixture();
  s.schedule[0].week2 = [lesson];
  const before = JSON.stringify(s), now = date(25, 18);
  assert.equal(+time.getInitialScheduleDate(s, now, false), +date(25));
  assert.equal(+now, +date(25, 18));
  assert.equal(JSON.stringify(s), before);
  assert.equal(+time.getInitialScheduleDate(fixture(), now), +date(25));
});

test('calendar search keeps the correct week across daylight saving and year boundaries', () => {
  const s = fixture();
  s.starting_week = new Date(2026, 2, 23).toISOString();
  s.schedule[0].week2 = [lesson];
  assert.equal(+time.getInitialScheduleDate(s, new Date(2026, 2, 27, 18)), +new Date(2026, 2, 30));
  s.starting_week = new Date(2026, 11, 28).toISOString();
  assert.equal(+time.getInitialScheduleDate(s, new Date(2027, 0, 1, 18)), +new Date(2027, 0, 4));
});

test('a skipped midnight does not shift the start of other schedule days', t => {
  setTestTimeZone(t, 'America/Santiago');
  const sunday = new Date(2026, 8, 6, 18);
  const monday = new Date(2026, 8, 7);
  const s = { ...fixture(), repeat: 1 };
  s.schedule[0].week1 = [lesson];
  assert.equal(+time.getLastMondayDate(sunday), +new Date(2026, 7, 31));
  assert.equal(+time.getInitialScheduleDate(s, sunday), +monday);
  const [next] = time.buildLessonOccurrences(s, { from: sunday, horizonDays: 2 });
  assert.equal(+next.date, +monday);
  assert.equal(next.startAt.getHours(), 9);
});

test('invalid minute counts never produce invalid dates or wrap to the previous day', () => {
  for (const value of [null, undefined, '30', -1, 2.5, Infinity, NaN, Number.MAX_SAFE_INTEGER]) {
    assert.equal(time.createDateAtMinute(date(21), value), null);
  }
  assert.equal(+time.createDateAtMinute(date(21, 15), 1440 + 30), +date(22, 0, 30));
  assert.equal(time.createDateAtTime(date(21), '24:00'), null);
});

test('the skipped spring hour never turns a short class into an overnight class', t => {
  setTestTimeZone(t, 'Europe/Kyiv');
  const s = { ...fixture(), repeat: 1 };
  s.schedule[6].week1 = [{ ...lesson, startTime: '03:30', endTime: '04:15' }];
  const sunday = new Date(2026, 2, 29);
  const [item] = time.buildLessonOccurrences(s, { from: sunday, horizonDays: 1 });
  assert.equal(+item.startAt, +new Date(2026, 2, 29, 4));
  assert.equal(+item.endAt, +new Date(2026, 2, 29, 4, 15));
  assert.equal(+time.getInitialScheduleDate(s, new Date(2026, 2, 29, 4, 15)), +new Date(2026, 3, 5));
  s.schedule[6].week1 = [{ ...lesson, startTime: '03:00', endTime: '03:45' }];
  assert.deepEqual(time.buildLessonOccurrences(s, { from: sunday, horizonDays: 1 }), []);
  assert.equal(+time.getInitialScheduleDate(s, sunday), +new Date(2026, 3, 5));
});

test('overnight end times belong to the destination day and both clock changes respect valid local times', t => {
  setTestTimeZone(t, 'America/Santiago');
  const s = { ...fixture(), repeat: 1 };
  for (const [zone, from, startTime, endTime, minutes] of [
    ['America/Santiago', '2026-09-06', '23:40', '00:40', 60],
    ['America/New_York', '2026-03-08', '01:30', '03:15', 45],
    ['America/New_York', '2026-11-01', '01:30', '02:15', 105],
    ['America/New_York', '2026-03-01', '23:40', '00:40', 60],
  ]) {
    process.env.TZ = zone;
    s.schedule[6].week1 = [{ ...lesson, startTime, endTime }];
    const [item] = time.buildLessonOccurrences(s, { from, horizonDays: 1 });
    assert.equal((item.endAt - item.startAt) / 60000, minutes, from);
  }
});

test('startup mounts header and pager only after hydration, already on the chosen day', async t => {
  const RealDate = Date;
  t.mock.method(global, 'Date', class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [2026, 8, 25, 18])); }
  });
  const s = fixture();
  s.schedule[0].week2 = [lesson];
  let state = { isLoading: true, isDevicePrefsReady: false, schedule: null, global: {} };
  let fixedTime = null;
  const seen = [], listeners = new Set();
  class AnimatedValue {
    constructor(value) { this.value = value; }
    setValue(value) { this.value = value; }
    interpolate(config) { return config; }
  }
  const native = { StyleSheet: { create: value => value }, View: 'View', Text: 'Text', ScrollView: 'ScrollView', TouchableOpacity: 'Button',
    Platform: { OS: 'ios', select: values => values.ios ?? values.default },
    Animated: { View: 'FadeView', Value: AnimatedValue, timing: () => ({ start() {}, stop() {} }) },
    Easing: { bezier: () => value => value },
    AppState: { currentState: 'active', addEventListener: (_, fn) => { listeners.add(fn); return { remove: () => listeners.delete(fn) }; } } };
  const mocks = {
    'react-native': native,
    '../../hooks/usePresence': load('src/hooks/usePresence.js', { 'react-native': native }),
    '../../hooks/useReducedMotionPreference': { __esModule: true, default: () => false },
    'react-native-reanimated': { __esModule: true, default: { View: 'AnimatedView' },
      useSharedValue: value => React.useRef({ value }).current, useAnimatedStyle: () => ({}) },
    'phosphor-react-native': { Plus: 'Plus' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '@react-navigation/native': { useIsFocused: () => true },
    'expo-linking': { getInitialURL: async () => null, addEventListener: () => ({ remove() {} }) },
    '../../context/ScheduleProvider': { useScheduleData: () => state, useScheduleActions: () => ({}), useScheduleLayout: () => ({}) },
    '../../context/NotificationDrawerContext': { useNotificationDrawer: () => ({}) },
    '../../context/DayScheduleProvider': { DayScheduleProvider: ({ children }) => children },
    '../../hooks/useNowTick': { NowTickProvider: ({ children }) => children },
    '../../hooks/useNavigationPlacement': { __esModule: true, default: () => 'bottom' },
    '../../hooks/useWindowClass': { __esModule: true, default: () => ({ windowClass: 'compact', isShort: false }) },
    '../../utils/idGenerator': { generateId: () => 'moved-class' },
    '../../utils/scheduleLessonMove': { moveScheduleLesson: () => {} },
    '../../utils/lessonRecurrence': {},
    '../../utils/scheduleWeekGrid': { buildWeekGrid: () => null, getWeekGridDayIndexes: () => [0, 1, 2, 3, 4] },
    './components/WeekGrid': Object.assign(() => null, { getWeekGridDayWidth: () => 0 }), '../../components/ui/TabSwitcher': () => null,
    './components/DaySummaryPanel': () => null,
    './useScheduleShortcuts': { __esModule: true, default: () => {} },
    '../../context/KeyBindingsContext': { useKeyBindings: () => ({ viewDay: 'D', viewWeek: 'W', viewCycle: 'C' }) },
    '../../config/keyBindings': { KEY_BINDING_ACTIONS: [] },
    './useWeekEditMode': { __esModule: true, default: () => ({ editing: false, locked: false, toggle() {}, open() {} }) },
    './useLessonChanges': { __esModule: true, default: () => ({ last: null }) },
    './components/WeekEditButton': { __esModule: true, default: 'WeekEditButton' },
    './components/WeekEditBar': { __esModule: true, default: 'WeekEditBar' },
    './components/LessonChangeBar': { __esModule: true, default: 'LessonChangeBar' },
    '../../components/ui/ContextMenu': () => null,
    '../../context/BottomSheetPresentationContext': { useBottomSheetPresentation: () => ({ hasPresentedSheets: false }) },
    '../../context/ScheduleDateContext': { useScheduleDate: () => null },
    '../../components/ui/GlassHeaderLayout': load('src/components/ui/GlassHeaderLayout.jsx', { 'react-native': { View: 'View' } }),
    '../../context/AppDialogContext': { useAppDialog: () => ({}) },
    '../../hooks/useLessonDeletion': { __esModule: true, default: () => async () => false },
    '../../hooks/useTaskActions': { __esModule: true, default: () => ({}) },
    '../Settings/AccountAccessContext': { useAccountAccess: () => ({ isPremium: false }) },
    '../../config/themes': { __esModule: true, default: { getColors: () => ({}) } },
    '../../utils/scheduleTime': time,
    '../../utils/plannerClock': { plannerNow: () => fixedTime ?? +new Date(), usePlannerClock: () => fixedTime },
    '../../utils/oneTimeClasses': { hasOneTimeDay: () => false, restoreRegularDay: schedule => schedule },
    '../../utils/taskLessonLinking': {
      normalizeLessonRef: ref => ref,
      resolveOccurrenceFromLessonRef: () => ({ subjectId: 'math', lessonIndex: 0 }),
    },
    '../../utils/haptics': { triggerHaptic() {} },
    '../../utils/i18n': { t: key => key },
    '../../navigation/navigationMetrics': { usesFloatingBottomNavigation: () => false, getFloatingActionGap: () => 16, usesNativeTabBar: () => false },
    './components/Header': props => { seen.push(+props.currentDate); return React.createElement('Header', props); },
    './components/DayPager': props => React.createElement('Pager', props),
  };
  for (const name of ['./components/WeekStrip', './components/DaySchedule', './components/LessonViewer', '../../components/CalendarSheet/CalendarSheet', '../../components/ui/AppBlur', '../../components/ui/EdgeGradientScrim']) mocks[name] = Object.assign(() => null, { HEADER_FADE_EXTENT: 48 });
  const Schedule = load('src/pages/Schedule/Schedule.jsx', mocks).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Schedule)); });
  t.after(async () => act(async () => tree.unmount()));
  assert.deepEqual(seen, []);
  state = { ...state, isDevicePrefsReady: true };
  await act(async () => tree.update(React.createElement(Schedule)));
  assert.deepEqual(seen, []);
  state = { ...state, isLoading: false, schedule: s };
  await act(async () => tree.update(React.createElement(Schedule)));
  assert.ok(seen.length > 0);
  assert.ok(seen.every(value => value === +date(28)));
  assert.equal(+tree.root.findByType('Pager').props.date, +date(28));
  await act(async () => tree.root.findByType('Pager').props.onDateChange(date(29)));
  state = { ...state, schedule: { ...s, name: 'Synced' } };
  await act(async () => tree.update(React.createElement(Schedule)));
  assert.equal(+tree.root.findByType('Pager').props.date, +date(29), 'sync must preserve manual navigation');
  assert.equal(tree.root.findByType('Header').props.showsToday, false);
  await act(async () => tree.root.findByType('Header').props.onTodayPress());
  assert.equal(+tree.root.findByType('Pager').props.date, +date(28), 'Today returns to the next class day, not the calendar date');
  assert.equal(tree.root.findByType('Header').props.showsToday, true);
  await act(async () => tree.root.findByType('Pager').props.onDateChange(date(25)));
  assert.equal(tree.root.findByType('Header').props.showsToday, false, 'today without classes left is not the home day');
  await act(async () => tree.root.findByType('Pager').props.onDateChange(date(29)));
  await act(async () => { for (const fn of listeners) { fn('background'); fn('active'); } });
  assert.equal(+tree.root.findByType('Pager').props.date, +date(28));

  const frames = [];
  global.requestAnimationFrame = callback => frames.push(callback);
  global.cancelAnimationFrame = () => {};
  t.after(() => { delete global.requestAnimationFrame; delete global.cancelAnimationFrame; });
  const setAppState = async next => {
    native.AppState.currentState = next;
    await act(async () => { for (const fn of [...listeners]) fn(next); });
  };
  await setAppState('background');
  await act(async () => tree.update(React.createElement(Schedule, { route: { params: { lessonViewIntent: {
    requestId: 'widget-1', scheduleId: state.schedule.id, lessonRef: { scheduleId: state.schedule.id, date: '2026-09-29', lessonIndex: 0 },
  } } } })));
  await setAppState('active');
  await act(async () => frames.splice(0).forEach(callback => callback()));
  assert.equal(+tree.root.findByType('Pager').props.date, +date(29), 'resuming keeps the day of the class opened from the widget');
  await setAppState('background');
  await setAppState('active');
  assert.equal(+tree.root.findByType('Pager').props.date, +date(28), 'the next resume selects the day again');
  fixedTime = +new Date(2026, 9, 26, 18);
  await act(async () => tree.update(React.createElement(Schedule)));
  assert.equal(+tree.root.findByType('Pager').props.date, +new Date(2026, 9, 26), 'a fixed date stays selected after classes end');
  assert.equal(tree.root.findByType('Header').props.showsToday, true);
  await act(async () => tree.root.findByType('Pager').props.onDateChange(date(29)));
  await act(async () => tree.root.findByType('Header').props.onTodayPress());
  assert.equal(+tree.root.findByType('Pager').props.date, +new Date(2026, 9, 26));
  fixedTime = null;
  await act(async () => tree.update(React.createElement(Schedule)));
  assert.equal(+tree.root.findByType('Pager').props.date, +date(28), 'restoring the device clock resumes next-class selection');
  state = { ...state, global: { autoSelectLessonDay: false } };
  await act(async () => tree.update(React.createElement(Schedule)));
  await act(async () => tree.root.findByType('Pager').props.onDateChange(date(29)));
  await act(async () => { for (const fn of listeners) { fn('background'); fn('active'); } });
  assert.equal(+tree.root.findByType('Pager').props.date, +date(29));
  await act(async () => tree.root.findByType('Header').props.onTodayPress());
  assert.equal(+tree.root.findByType('Pager').props.date, +date(25), 'with auto-select off Today opens today');
  await act(async () => tree.unmount());
  seen.length = 0;
  await act(async () => { tree = create(React.createElement(Schedule)); });
  assert.ok(seen.length > 0, 'disabled startup must render the pager at least once');
  assert.ok(seen.every(value => value === +date(25)), 'disabled startup opens today immediately');
});
