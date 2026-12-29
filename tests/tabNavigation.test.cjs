const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const { setTestTimeZone } = require('./testTimeZone.cjs');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');
const layoutMetrics = require('../src/config/layoutMetrics.js');
const { StudyBackgroundContext } = require('../src/context/StudyBackgroundContext.js');

global.IS_REACT_ACT_ENVIRONMENT = true;
const formatBadge = count => count > 99 ? '99+' : String(count);
const filename = path.resolve(__dirname, '../src/navigation/PlanItTabBar.jsx');
const code = babel.transformFileSync(filename, {
  configFile: false, babelrc: false,
  plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
}).code;

function loadNavigationMetrics(platform) {
  const filename = path.resolve(__dirname, '../src/navigation/navigationMetrics.js');
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.require = name => ({
    'expo-constants': { __esModule: true, default: {}, ExecutionEnvironment: { StoreClient: 'storeClient' } },
    'react-native': { Platform: { OS: platform, Version: '26.1' } },
  })[name];
  loaded._compile(babel.transformFileSync(filename, {
    configFile: false, babelrc: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code, filename);
  return loaded.exports;
}

function loadTabSceneTransition() {
  const filename = path.resolve(__dirname, '../src/navigation/tabSceneTransition.js');
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.require = name => ({
    'react-native': { Easing: { bezier: (...points) => ({ bezier: points }) } },
    '../config/motion': require('../src/config/motion.js'),
  })[name];
  loaded._compile(babel.transformFileSync(filename, {
    configFile: false, babelrc: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code, filename);
  return loaded.exports;
}

const tabSceneTransition = loadTabSceneTransition();
const transitionOf = options => {
  if (options.animation === 'none') return 'none';
  if (options.sceneStyleInterpolator === tabSceneTransition.BOTTOM_BAR_TAB_TRANSITION.sceneStyleInterpolator) return 'bottom bar';
  if (options.sceneStyleInterpolator === tabSceneTransition.SIDEBAR_TAB_TRANSITION.sceneStyleInterpolator) return 'sidebar';
  if (options.sceneStyleInterpolator === tabSceneTransition.BOTTOM_BAR_PHOTO_TAB_TRANSITION.sceneStyleInterpolator) return 'bottom bar over photo';
  if (options.sceneStyleInterpolator === tabSceneTransition.SIDEBAR_PHOTO_TAB_TRANSITION.sceneStyleInterpolator) return 'sidebar over photo';
  return options.animation;
};

async function mountBar(t, platform = 'android', style = 'classic', { width = 375, labels = true, assistant = false } = {}) {
  const keyboard = {};
  const timers = new Map(), idle = new Map(), animations = [], calls = [];
  let sequence = 0, reduced = false, prevented = false;
  const schedule = (map, callback, delay) => { const id = ++sequence; map.set(id, { callback, delay }); return id; };
  t.mock.method(global, 'setTimeout', (callback, delay) => schedule(timers, callback, delay));
  t.mock.method(global, 'clearTimeout', id => timers.delete(id));
  const oldIdle = global.requestIdleCallback, oldCancel = global.cancelIdleCallback;
  global.requestIdleCallback = callback => schedule(idle, callback);
  global.cancelIdleCallback = id => idle.delete(id);
  let state = {
    key: 'tabs', index: 0, preloadedRouteKeys: [],
    routes: [
      { name: 'ScheduleTab', key: 'schedule' },
      { name: 'TasksTab', key: 'tasks', params: { filter: 'study' } },
      ...(assistant ? [{ name: 'AssistantTab', key: 'ai' }] : []),
      { name: 'SettingsTab', key: 'settings' },
    ],
  };
  const navigation = {
    getState: () => state,
    preload: (name, params) => {
      calls.push(['preload', name, params]);
      state = { ...state, preloadedRouteKeys: [...state.preloadedRouteKeys, state.routes.find(route => route.name === name).key] };
    },
    emit: event => { calls.push(['emit', event]); return { defaultPrevented: prevented }; },
    navigate: (name, params) => calls.push(['navigate', name, params]),
  };
  class Value {
    constructor(value) { this.value = value; }
    stopAnimation() {}
    setValue(value) { this.value = value; }
    interpolate() { return this.value; }
  }
  const colors = { accentTextColor: '#00bcd4', accentColor: '#00bcd4', textColor2: '#999', backgroundColor2: '#222', borderColor: '#333' };
  const mocks = {
    react: React,
    'react-native': {
      Animated: {
        View: 'AnimatedView', Value, multiply: () => 1,
        timing: (value, config) => ({ start() { animations.push(config); value.setValue(config.toValue); }, stop() {} }),
      },
      Easing: { out: fn => fn, cubic: value => value ** 3 },
      Keyboard: { isVisible: () => false, addListener: (name, fn) => { keyboard[name] = fn; return { remove() {} }; } },
      Platform: { OS: platform, select: values => values[platform] ?? values.default }, Pressable: 'Pressable', View: 'View', Text: 'Text',
      StyleSheet: { create: value => value },
    },
    '../context/ScheduleProvider': { useScheduleData: () => ({ global: { theme: ['dark', 'cyan'], navigationLabels: labels, navigationStyle: style } }) },
    'phosphor-react-native': { Plus: 'Plus' },
    '../components/ui/IconButton': 'IconButton',
    '../config/uiTokens': require('../src/config/uiTokens'),
    '../config/themes': { __esModule: true, default: { getColors: () => colors } },
    '../components/ui/AppBlur': 'Blur',
    '../components/ui/AppGlass': 'AppGlass',
    '../components/ui/MenuItem': { formatBadge },
    './navigationMetrics': loadNavigationMetrics(platform),
    '../utils/haptics': { triggerHaptic: event => calls.push(['haptic', event]) },
    '../hooks/useReducedMotionPreference': { __esModule: true, default: () => reduced },
    '../hooks/useWindowClass': { __esModule: true, default: () => ({ width }) },
  };
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.require = name => { assert.ok(name in mocks, name); return mocks[name]; };
  loaded._compile(code, filename);
  const Bar = loaded.exports.default;
  const descriptors = Object.fromEntries(state.routes.map(route => [route.key, { options: { tabBarLabel: route.name } }]));
  const element = () => React.createElement(Bar, { state, descriptors, navigation, insets: { bottom: 20, left: 0, right: 0 },
    createLabel: 'Add', onCreate: () => calls.push(['create']) });
  let tree;
  await act(async () => { tree = create(element()); });
  t.after(async () => {
    await act(async () => tree.unmount());
    if (oldIdle === undefined) delete global.requestIdleCallback;
    else global.requestIdleCallback = oldIdle;
    if (oldCancel === undefined) delete global.cancelIdleCallback;
    else global.cancelIdleCallback = oldCancel;
  });
  const run = async map => {
    const [id, entry] = map.entries().next().value || [];
    assert.ok(entry, 'a scheduled callback exists');
    map.delete(id);
    await act(async () => entry.callback({ timeRemaining: () => 50 }));
  };
  return {
    tree, calls, animations, timers, idle, keyboard,
    button: index => tree.root.findAllByType('Pressable')[index],
    runTimer: () => run(timers), runIdle: () => run(idle),
    prevent: value => { prevented = value; },
    async focus(index) { state = { ...state, index }; await act(async () => tree.update(element())); },
    async reduceMotion() { reduced = true; await act(async () => tree.update(element())); },
    async setTaskBadge(count) {
      Object.assign(descriptors.tasks.options, {
        tabBarBadge: count, tabBarAccessibilityLabel: count ? `Tasks, Open: ${count}` : 'Tasks',
      });
      await act(async () => tree.update(element()));
    },
  };
}

test('the Tasks tab updates its numeric badge and accessible name as the count changes', async t => {
  const bar = await mountBar(t);
  const text = index => bar.button(index).findAllByType('Text').map(node => node.props.children);
  await bar.setTaskBadge(104);
  assert.deepEqual(text(1), ['99+', 'TasksTab']);
  assert.equal(bar.button(1).props.accessibilityLabel, 'Tasks, Open: 104');
  assert.deepEqual(text(0), ['ScheduleTab']);
  await bar.setTaskBadge(0);
  assert.deepEqual(text(1), ['TasksTab']);
  assert.equal(bar.button(1).props.accessibilityLabel, 'Tasks');
});

test('tabs respond on touch down and dispatch navigation before secondary feedback', async t => {
  const bar = await mountBar(t);
  assert.equal(bar.animations.length, 0, 'initial tabs do not animate from their existing state');
  await act(async () => bar.button(1).props.onPressIn());
  assert.deepEqual(bar.animations.at(-1), { toValue: 0.96, duration: 80, useNativeDriver: true });
  await act(async () => bar.button(1).props.onPressOut());
  assert.equal(bar.calls.length, 0, 'cancelled touches cannot navigate');
  await act(async () => bar.button(1).props.onPress());
  assert.deepEqual(bar.calls.map(call => call[0]), ['emit', 'navigate', 'haptic']);
  assert.deepEqual(bar.calls[1], ['navigate', 'TasksTab', { filter: 'study' }]);
  await bar.focus(1);
  assert.equal(bar.button(1).props.accessibilityState.selected, true);
  assert.equal(bar.animations.filter(animation => animation.duration === 160).length, 2);
  await bar.reduceMotion();
  const count = bar.animations.length;
  await act(async () => bar.button(2).props.onPressIn());
  await act(async () => bar.button(2).props.onPressOut());
  assert.equal(bar.animations.length, count);
});

test('prevented presses, reselection and long presses retain navigation event semantics', async t => {
  const bar = await mountBar(t);
  bar.prevent(true);
  await act(async () => bar.button(1).props.onPress());
  assert.equal(bar.calls.filter(call => call[0] === 'navigate').length, 0);
  bar.prevent(false);
  await act(async () => bar.button(0).props.onPress());
  assert.equal(bar.calls.filter(call => call[0] === 'navigate').length, 0);
  await act(async () => bar.button(1).props.onLongPress());
  assert.deepEqual(bar.calls.at(-1), ['emit', { type: 'tabLongPress', target: 'tasks' }]);
});

test('Android warms only inactive destinations in idle time without changing the selected route', async t => {
  const bar = await mountBar(t);
  assert.equal([...bar.timers.values()][0].delay, 500);
  assert.equal(bar.calls.length, 0);
  await bar.runTimer();
  await bar.runIdle();
  assert.deepEqual(bar.calls[0], ['preload', 'TasksTab', { filter: 'study' }]);
  assert.equal(bar.button(0).props.accessibilityState.selected, true);
  await bar.runTimer();
  await bar.runIdle();
  assert.deepEqual(bar.calls[1], ['preload', 'SettingsTab', undefined]);
  assert.equal(bar.timers.size, 0);
  assert.equal(bar.idle.size, 0);
  assert.equal(bar.calls.filter(call => call[0] === 'navigate').length, 0);
});

test('preloading rechecks the active route and cancels outstanding idle work on unmount', async t => {
  const bar = await mountBar(t);
  await bar.focus(1);
  await bar.runTimer();
  await bar.runIdle();
  assert.equal(bar.calls.length, 0, 'the user already opened the queued destination');
  await bar.runTimer();
  const pending = [...bar.idle.values()][0].callback;
  await act(async () => bar.tree.unmount());
  assert.equal(bar.idle.size, 0);
  await act(async () => pending());
  assert.equal(bar.calls.length, 0);
});

for (const platform of ['ios', 'web']) {
  test(`${platform} retains its current screen-loading policy`, async t => {
    const bar = await mountBar(t, platform);
    assert.equal(bar.timers.size, 0);
    assert.equal(bar.idle.size, 0);
  });
}

// The schedule's own fades (view switch, move bar) finish as soon as they start.
class ScheduleAnimatedValue {
  constructor(value) { this.value = value; }
  setValue(value) { this.value = value; }
  interpolate(config) { return { from: this, ...config }; }
}
const scheduleNative = {
  View: 'View', Text: 'Text', ScrollView: 'ScrollView', TouchableOpacity: 'Button', StyleSheet: { create: value => value },
  Platform: { OS: 'ios', select: values => values.ios ?? values.default },
  AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
  Easing: { bezier: (...points) => points },
  Animated: {
    View: 'FadeView', Value: ScheduleAnimatedValue,
    timing: (value, config) => ({ start: callback => { value.setValue(config.toValue); callback?.({ finished: true }); }, stop() {} }),
  },
};
function compileStrict(relative, mocks) {
  const filename = path.resolve(__dirname, '..', relative);
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.require = name => { assert.ok(name in mocks, name); return mocks[name]; };
  loaded._compile(babel.transformFileSync(filename, {
    configFile: false, babelrc: false,
    plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
  }).code, filename);
  return loaded.exports;
}
const motion = require('../src/config/motion.js');
const scheduleTime = require('../src/utils/scheduleTime.js');
const scheduleGrid = compileStrict('src/utils/scheduleWeekGrid.js', { './scheduleTime': scheduleTime });
const scheduleDates = compileStrict('src/context/ScheduleDateContext.jsx', { react: React });
const presence = compileStrict('src/hooks/usePresence.js', { react: React, 'react-native': scheduleNative, '../config/motion': motion });
const isLatestChange = (schedule, change) => !!change && schedule === change.after;
const lessonChanges = compileStrict('src/pages/Schedule/useLessonChanges.js', { react: React,
  '../../utils/scheduleAttachments': require('../src/utils/scheduleAttachments.js'), '../../utils/scheduleLessonMove': {
  canUndoLessonMove: isLatestChange, haveLessonsChanged: (before, after) => before !== after,
  undoLessonMove: (schedule, change) => (isLatestChange(schedule, change) ? change.before : schedule),
} });

async function mountSchedule(t, initialData = {}, initialIntent, {
  strictMode = false, gridReads,
  placement = 'bottom', windowClass = 'compact', width = 1366, preferredScheduleView = 'week', reduceMotion = false, movePlan, seriesWeeks = [1, 2], sharedWeeks = [], copyPlan, confirms = false,
} = {}) {
  let focused = true, headerRenders = 0, calendarRenders = 0;
  const listeners = new Set();
  const data = { schedule: { id: 'current' }, schedules: [], isLoading: false, isDevicePrefsReady: true,
    global: { theme: ['dark', 'cyan'] }, lang: 'uk', ...initialData };
  const selections = [], params = [], moves = [], lessonMoves = [], taskToggles = [];
  const frames = new Map();
  let frameId = 0;
  const originalRequestFrame = global.requestAnimationFrame;
  const originalCancelFrame = global.cancelAnimationFrame;
  global.requestAnimationFrame = callback => { frames.set(++frameId, callback); return frameId; };
  global.cancelAnimationFrame = id => frames.delete(id);
  const navListeners = new Map();
  const navigation = {
    setParams: value => params.push(value),
    addListener: (event, callback) => {
      if (!navListeners.has(event)) navListeners.set(event, new Set());
      navListeners.get(event).add(callback);
      return () => navListeners.get(event)?.delete(callback);
    },
  };
  let route = { params: { lessonViewIntent: initialIntent } };
  const setGlobalDraft = update => selections.push(update({}));
  const shared = { value: 0 };
  const deletions = [], confirmations = [], alerts = [], lessonSwaps = [], pastes = [];
  let shortcuts = null;
  let scheduleDate;
  function CalendarProbe() {
    scheduleDate = scheduleDates.useScheduleDate();
    return null;
  }
  const filename = path.resolve(__dirname, '../src/pages/Schedule/Schedule.jsx');
  const mocks = {
    react: React,
    'react-native': scheduleNative,
    '../../components/ui/GlassHeaderLayout': ({ backdrop, children }) => React.createElement('View', null, backdrop, children),
    '../../hooks/usePresence': presence,
    '../../hooks/useReducedMotionPreference': { __esModule: true, default: () => reduceMotion },
    '../../config/motion': motion,
    '../../config/uiTokens': require('../src/config/uiTokens.js'),
    '@react-navigation/native': { useIsFocused: () => React.useSyncExternalStore(
      listener => { listeners.add(listener); return () => listeners.delete(listener); }, () => focused,
    ) },
    'react-native-reanimated': {
      __esModule: true, default: { View: 'AnimatedView' },
      useSharedValue: initial => React.useRef({ value: initial }).current,
      useAnimatedStyle: callback => callback(), interpolateColor: () => '#111',
    },
    'phosphor-react-native': { Plus: 'Plus', CheckSquare: 'CheckSquare', Copy: 'Copy', Info: 'Info', PencilSimple: 'PencilSimple', Trash: 'Trash' },
    '../../utils/idGenerator': { generateId: () => 'moved-class' },
    '../../utils/lessonRecurrence': { getLessonSeriesContext: () => ({ selection: { weeks: seriesWeeks } }) },
    '../../utils/scheduleLessonMove': {
      isLessonDraftCurrent: (current, draft) => current === draft,
      planLessonCopy: () => ({ weeks: seriesWeeks, sharedWeeks, ...copyPlan }),
      pickLessonCopy: (_schedule, { lesson }) => ({ lesson: { subjectId: lesson.subjectId }, mode: 'all', weeks: seriesWeeks, week: 1 }),
      pasteLessonCopy: (schedule, ...args) => {
        if (copyPlan?.seriesFull && args[4] === 'series') return schedule;
        pastes.push(args);
        return { ...schedule, pasted: true };
      },
      moveScheduleLesson: (schedule, ...args) => { lessonMoves.push(args); return { ...schedule, moved: true }; },
      swapScheduleLessons: (schedule, ...args) => { lessonSwaps.push(args); return { ...schedule, swapped: true }; },
      planLessonMove: () => movePlan || { status: 'available', context: { selection: { weeks: seriesWeeks } }, entries: [] } },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 24, bottom: 20, left: 0, right: 0 }) },
    './useScheduleShortcuts': { __esModule: true, default: options => { shortcuts = options; } },
    '../../context/KeyBindingsContext': { useKeyBindings: () => ({ viewDay: 'D', viewWeek: 'W', viewCycle: 'C' }) },
    '../../config/keyBindings': { KEY_BINDING_ACTIONS: [] },
    './useWeekEditMode': { __esModule: true, default: () => {
      const [editing, setEditing] = React.useState(false);
      return { editing, locked: editing, toggle: () => setEditing(value => !value), open: () => setEditing(true) };
    } },
    './useLessonChanges': lessonChanges,
    './components/WeekEditButton': { __esModule: true, default: 'WeekEditButton' },
    './components/WeekEditBar': { __esModule: true, default: 'WeekEditBar' },
    './components/LessonChangeBar': { __esModule: true, default: 'LessonChangeBar' },
    '../../components/ui/ContextMenu': 'ContextMenu',
    '../../context/BottomSheetPresentationContext': { useBottomSheetPresentation: () => ({ hasPresentedSheets: false }) },
    '../../context/ScheduleDateContext': scheduleDates,
    '../../context/AppDialogContext': { useAppDialog: () => ({ alert: options => { alerts.push(options); },
      confirm: async options => { confirmations.push(options); return confirms; } }) },
    '../../hooks/useLessonDeletion': { __esModule: true, default: () => async (...args) => { deletions.push(args); return true; } },
    '../../utils/oneTimeClasses': {
      hasOneTimeDay: schedule => !!schedule.dateLessons?.length,
      restoreRegularDay: schedule => ({ ...schedule, dateLessons: [] }),
    },
    '../Settings/AccountAccessContext': { useAccountAccess: () => ({ isPremium: data.isPremium }) },
    '../../hooks/useTaskActions': { __esModule: true, default: ({ isPremium }) => ({
      toggleCompleted: entry => taskToggles.push({ isPremium, ...entry }),
    }) },
    './components/Header': { __esModule: true, default: props => { headerRenders++; return React.createElement('Header', props); } },
    './components/WeekStrip': 'Weeks', './components/DayPager': React.forwardRef((props, ref) => {
      React.useImperativeHandle(ref, () => ({ navigateToDate: (...args) => moves.push(args) }));
      return React.createElement('Pager', props);
    }), './components/DaySchedule': 'Day',
    './components/LessonViewer': 'Viewer', '../../components/ui/AppBlur': 'Blur',
    '../../components/ui/EdgeGradientScrim': { __esModule: true, default: 'EdgeGradientScrim', HEADER_FADE_EXTENT: 48 },
    '../../context/StudyBackgroundContext': { StudyBackgroundContext },
    '../../navigation/navigationMetrics': { usesFloatingBottomNavigation: () => false, getFloatingActionGap: () => 16, usesNativeTabBar: () => false },
    '../../components/CalendarSheet/CalendarSheet': { __esModule: true, default: () => { calendarRenders++; return React.createElement('Calendar'); } },
    '../../context/TimeFormatContext': require('../src/context/TimeFormatContext.js'),
    '../../context/DayScheduleProvider': { DayScheduleProvider: 'DayProvider' },
    '../../context/NotificationDrawerContext': { useNotificationDrawer: () => ({ drawerProgress: shared }) },
    '../../context/ScheduleProvider': {
      useScheduleData: () => data, useScheduleActions: () => ({ setGlobalDraft, setScheduleDraft: update => { data.schedule = update(data.schedule); } }),
      useScheduleLayout: () => {
        const [view, setPreferredScheduleView] = React.useState(preferredScheduleView);
        const [weekZoom, setWeekZoom] = React.useState(100);
        return { tabBarHeight: 80, preferredScheduleView: view, setPreferredScheduleView, weekZoom, setWeekZoom };
      },
    },
    '../../hooks/useNowTick': { NowTickProvider: ({ enabled, children }) => React.createElement('Clock', { enabled }, children) },
    '../../utils/plannerClock': require('../src/utils/plannerClock.js'),
    '../../hooks/useNavigationPlacement': { __esModule: true, default: () => placement },
    '../../hooks/useWindowClass': { __esModule: true, default: () => ({ width, windowClass, isShort: false }) },
    './components/DaySummaryPanel': 'DaySummaryPanel',
    './components/WeekGrid': {
      __esModule: true, default: 'WeekGrid', getWeekGridDayWidth: (width, dayCount) => (width - 120) / dayCount,
    },
    '../../components/ui/TabSwitcher': 'TabSwitcher',
    './components/LessonEditor': { __esModule: true, default: 'Editor' },
    '../../../functions/src/livePermissions.cjs': require('../functions/src/livePermissions.cjs'),
    './components/LessonMoveSheet': { __esModule: true, default: 'MoveSheet' },
    '../../utils/scheduleWeekGrid': { buildWeekGrid: (_schedule, weekStart) => ({
      weekStart,
      days: Array.from({ length: 6 }, (_, dayIndex) => ({
        date: new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + dayIndex), dayIndex, lessons: [],
      })),
      rows: [], hasLessons: false,
    }), getWeekGridDayIndexes: schedule => schedule?.weekDays || [0, 1, 2, 3, 4, 5],
    buildCycleGrids: scheduleGrid.buildCycleGrids },
    '../../config/themes': { __esModule: true, default: require('../src/config/themes.js').default },
    '../../utils/scheduleTime': { prepareScheduleDays: () => () => ({ timeline: [], cards: [] }), buildLessonTimes: () => [],
      isLessonTimeFull: scheduleTime.isLessonTimeFull, MAX_CONCURRENT_LESSONS: scheduleTime.MAX_CONCURRENT_LESSONS,
      getScheduleTimeZone: scheduleTime.getScheduleTimeZone,
      getLessonSubjectId: scheduleTime.getLessonSubjectId,
      getScheduleDayLessons: (schedule, date) => schedule?.dayLessons?.[date.getDay()] || [],
      getLastMondayDate: date => new Date(date.getFullYear(), date.getMonth(), date.getDate() - (date.getDay() + 6) % 7),
      calculateScheduleWeek: () => 1, normalizeScheduleRepeat: repeat => repeat || 1,
      getScheduleWeekNumbers: repeat => Array.from({ length: repeat }, (_, index) => index + 1),
      getScheduleDayIndex: scheduleTime.getScheduleDayIndex, getInitialScheduleDate: (_schedule, now) => now },
    '../../utils/taskLessonLinking': {
      normalizeLessonRef: ref => ref,
      resolveOccurrenceFromLessonRef: (schedule, ref) => schedule.occurrences?.[ref.lessonIndex],
      createLessonRefForDate: (schedule, lesson) => lesson && ({ scheduleId: schedule.id, lessonIndex: lesson.index }),
      getLocalISODate: date => date.toISOString().slice(0, 10),
    }, '../../utils/haptics': { triggerHaptic() {} }, '../../utils/i18n': { t: key => key },
    '../../config/layoutMetrics': { ...layoutMetrics, getScheduleHeaderHeight: () => 100 },
    './dayNavigation': require('../src/pages/Schedule/dayNavigation.js'),
  };
  if (gridReads) {
    mocks['../../utils/scheduleWeekGrid'] = scheduleGrid;
    mocks['../../utils/taskLessonLinking'].getLocalISODate = scheduleTime.formatLocalDateKey;
    mocks['../../utils/scheduleTime'] = { ...scheduleTime, prepareScheduleDays: schedule => {
      gridReads.preparations = (gridReads.preparations || 0) + 1;
      const prepared = scheduleTime.prepareScheduleDays(schedule);
      return (date, week) => { gridReads.dates.push(+date); return prepared(date, week); };
    } };
    const dayWidth = mocks['./components/WeekGrid'].getWeekGridDayWidth;
    mocks['./components/WeekGrid'].getWeekGridDayWidth = (width, count) => {
      gridReads.columns = count;
      return dayWidth(width, count);
    };
  }
  if (data.schedule?.liveCode) {
    const time = require('../src/utils/scheduleTime.js');
    const i18n = require('../src/utils/i18n.js');
    mocks['./components/LiveScheduleNotice'] = compileStrict('src/pages/Schedule/components/LiveScheduleNotice.jsx', {
      react: React, 'react-native': scheduleNative, '@react-navigation/native': mocks['@react-navigation/native'],
      '../../../config/motion': motion, '../../../context/TimeFormatContext': mocks['../../context/TimeFormatContext'],
      '../../../hooks/usePresence': presence, '../../../utils/i18n': i18n, '../../../utils/scheduleTime': time,
      '../../../utils/liveScheduleData': require('../src/utils/liveScheduleData.js'),
      '../../../utils/scheduleDataFingerprint': require('../src/utils/scheduleDataFingerprint.js'),
      '../../../utils/scheduleDisplay': compileStrict('src/utils/scheduleDisplay.js', { './i18n': i18n }),
      './LessonChangeBar': mocks['./components/LessonChangeBar'],
    });
    mocks['../../utils/scheduleTime'].prepareScheduleDays = time.prepareScheduleDays;
    if (data.schedule.schedule) {
      mocks['../../utils/taskLessonLinking'] = compileStrict('src/utils/taskLessonLinking.js', {
        './scheduleTime': time, './i18n': i18n,
      });
    }
  }
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.require = name => { assert.ok(name in mocks, name); return mocks[name]; };
  loaded._compile(babel.transformFileSync(filename, {
    configFile: false, babelrc: false,
    plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
  }).code, filename);
  let tree;
  const element = () => React.createElement(strictMode ? React.StrictMode : React.Fragment, null,
    React.createElement(scheduleDates.ScheduleDateProvider, null,
      React.createElement(CalendarProbe),
      React.createElement(StudyBackgroundContext.Provider, { value: !!data.hasBackground },
        React.createElement(loaded.exports.default, { navigation, route }))));
  await act(async () => { tree = create(element()); });
  t.after(async () => {
    await act(async () => tree.unmount());
    global.requestAnimationFrame = originalRequestFrame;
    global.cancelAnimationFrame = originalCancelFrame;
  });
  return {
    tree, data, selections, params, moves, lessonMoves, lessonSwaps, pastes, deletions, confirmations, alerts, taskToggles,
    get scheduleDate() { return scheduleDate; },
    resize: async layout => {
      ({ width, placement, windowClass } = layout);
      await act(async () => tree.update(element()));
    },
    shortcut: async name => { let handled; await act(async () => { handled = shortcuts.onShortcut(name); }); return handled; },
    shortcutOptions: () => shortcuts,
    counts: () => ({ headerRenders, calendarRenders }),
    focus: async value => {
      await act(async () => {
        focused = value;
        listeners.forEach(listener => listener());
        if (!value) navListeners.get('blur')?.forEach(listener => listener());
      });
    },
    update: async changes => { Object.assign(data, changes); await act(async () => tree.update(element())); },
    intent: async value => { route = { params: { lessonViewIntent: value } }; await act(async () => tree.update(element())); },
    routeParams: async value => { route = { params: value }; await act(async () => tree.update(element())); },
    frame: async () => { const callbacks = [...frames.values()]; frames.clear(); await act(async () => callbacks.forEach(callback => callback())); },
    frames,
  };
}

test('the schedule reveals its shared backdrop only when enabled for this tab', async t => {
  const screen = await mountSchedule(t, { global: { theme: ['dark', 'dusk'] } });
  const background = () => Object.assign({}, ...screen.tree.root.findByType('Clock').children[0].props.style).backgroundColor;
  assert.equal(background(), '#111');
  await screen.update({ hasBackground: true });
  assert.equal(background(), undefined);
  await screen.update({ hasBackground: false });
  assert.equal(background(), '#111');
});

test('a create request from the bottom bar opens a new class once and clears itself', async t => {
  const screen = await mountSchedule(t);
  assert.equal(screen.tree.root.findAllByType('Editor').length, 0);
  await screen.routeParams({ createRequest: 1 });
  assert.deepEqual(screen.params.at(-1), { createRequest: undefined });
  assert.equal(screen.tree.root.findByType('Editor').props.lesson.index, null);
});

test('an existing class keeps its original day for edits and deletion when the pager moves', async t => {
  const screen = await mountSchedule(t);
  const pager = () => screen.tree.root.findByType('Pager').props;
  const original = new Date(2026, 11, 16);
  const lesson = { index: 1, subjectId: 'math' };
  await act(async () => pager().onDateChange(original));
  await act(async () => pager().renderDay(original, true, false, true).props.openViewer(lesson, original));
  const viewer = screen.tree.root.findByType('Viewer');
  await act(async () => viewer.props.onEdit(lesson));
  await act(async () => new Promise(resolve => setTimeout(resolve, 120)));
  await act(async () => pager().onDateChange(new Date(2026, 11, 17)));
  const editor = screen.tree.root.findByType('Editor');
  assert.equal(editor.parent.props.date.toDateString(), original.toDateString());
  await act(async () => editor.props.onDelete());
  assert.deepEqual(screen.deletions[0].slice(0, 3), [lesson, 2, 1]);
});

test('a changed class cannot open in the delayed editor or be deleted from an older editor', async t => {
  const screen = await mountSchedule(t);
  const date = new Date(2026, 11, 16);
  const lesson = { index: 1, subjectId: 'math' };
  const open = async () => {
    const pager = screen.tree.root.findByType('Pager').props;
    await act(async () => pager.renderDay(date, true, false, true).props.openViewer(lesson, date));
    await act(async () => screen.tree.root.findByType('Viewer').props.onEdit(lesson));
  };
  const waitForEditor = () => act(async () => new Promise(resolve => setTimeout(resolve, 125)));
  await open();
  await screen.update({ schedule: { ...screen.data.schedule, version: 10, schedule: [{ week1: ['art'] }] } });
  await waitForEditor();
  assert.equal(screen.tree.root.findAllByType('Editor').length, 0);
  assert.equal(screen.alerts.at(-1).message, 'schedule.scope.changed');
  await open();
  await waitForEditor();
  await screen.update({ schedule: { ...screen.data.schedule, version: 11, dateLessons: [{ date: '2026-12-16', lessons: [] }] } });
  await act(async () => screen.tree.root.findByType('Editor').props.onDelete());
  assert.equal(screen.deletions.length, 0);
  assert.deepEqual(screen.alerts.map(alert => alert.message), ['schedule.scope.changed', 'schedule.scope.changed']);
});

test('restoring a one-time day checks the confirmed draft and can be undone', async t => {
  let answer;
  const original = { id: 'current', dateLessons: [{ date: '2026-12-16', lessons: ['math'] }] };
  const screen = await mountSchedule(t, { schedule: original }, undefined, {
    confirms: new Promise(resolve => { answer = resolve; }),
  });
  const date = new Date(2026, 11, 16);
  const restore = () => screen.tree.root.findByType('Pager').props.renderDay(date, true, false, true).props.onRestoreDay(date);
  const pending = restore();
  const refreshed = { ...original, dateLessons: [{ date: '2026-12-16', lessons: ['art'] }] };
  await screen.update({ schedule: refreshed });
  await act(async () => { answer(true); await pending; });
  assert.equal(screen.data.schedule, refreshed);
  assert.equal(screen.alerts.at(-1).message, 'schedule.one_time.changed');
  assert.equal(await screen.shortcut('undo'), false);
  await act(async () => restore());
  assert.deepEqual(screen.data.schedule.dateLessons, []);
  assert.equal(await screen.shortcut('undo'), true);
  assert.equal(screen.data.schedule, refreshed);
});

test('closing an unsaved editor never puts a synchronized change into the undo history', async t => {
  const screen = await mountSchedule(t);
  await screen.routeParams({ createRequest: 1 });
  await screen.routeParams({});
  const synced = { id: 'current', version: 20, schedule: [{ week1: ['art'] }] };
  await screen.update({ schedule: synced });
  await act(async () => screen.tree.root.findByType('Editor').props.onClose());
  assert.equal(await screen.shortcut('undo'), false);
  assert.equal(screen.data.schedule, synced);
});

test('a new class follows the day until chosen, and an editor cannot carry over to a different schedule', async t => {
  const screen = await mountSchedule(t);
  await screen.routeParams({ createRequest: 1 });
  await screen.routeParams({});
  const nextDay = new Date(2026, 11, 17);
  await act(async () => screen.tree.root.findByType('Pager').props.onDateChange(nextDay));
  assert.equal(screen.tree.root.findByType('Editor').parent.props.date.toDateString(), nextDay.toDateString());
  await screen.update({ schedule: { id: 'another' } });
  assert.equal(screen.tree.root.findAllByType('Editor').length, 0);
  await screen.update({ schedule: { id: 'current' } });
  assert.equal(screen.tree.root.findAllByType('Editor').length, 0);
});

test('tab focus updates the schedule clock without rendering the schedule header and calendar again', async t => {
  const screen = await mountSchedule(t);
  for (const value of [false, true, false, true]) {
    await screen.focus(value);
    assert.equal(screen.tree.root.findByType('Clock').props.enabled, value);
    assert.deepEqual(screen.counts(), { headerRenders: 1, calendarRenders: 1 });
  }
});

function mockScheduleAppState(t) {
  const listeners = new Set();
  const initial = scheduleNative.AppState.currentState;
  t.after(() => { scheduleNative.AppState.currentState = initial; });
  t.mock.method(scheduleNative.AppState, 'addEventListener', (_, listener) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  });
  const setState = state => act(async () => {
    scheduleNative.AppState.currentState = state;
    for (const listener of [...listeners]) listener(state);
  });
  return { listeners, setState };
}

test('the schedule home day wakes at midnight and pauses when hidden or in the background', async t => {
  let time = +new Date(2026, 8, 25, 23, 59, 56);
  const timers = new Map();
  t.mock.method(Date, 'now', () => time);
  for (const type of ['Timeout', 'Interval']) {
    t.mock.method(global, 'set' + type, (fn, delay) => { timers.set(fn, delay); return fn; });
    t.mock.method(global, 'clear' + type, fn => timers.delete(fn));
  }
  const { setState, listeners } = mockScheduleAppState(t);
  const screen = await mountSchedule(t, { global: { autoSelectLessonDay: false } });
  const header = () => screen.tree.root.findByType('Header').props;
  const strip = () => screen.tree.root.findByType('Weeks').props.today;
  const initialDay = strip();
  assert.equal(header().showsToday, true);
  assert.deepEqual([...timers.values()], [4000]);
  await screen.focus(false);
  assert.equal(timers.size, 0);
  time += 1000;
  await screen.focus(true);
  assert.deepEqual([...timers.values()], [3000]);
  await setState('background');
  assert.equal(timers.size, 0);
  time += 60000;
  await setState('active');
  assert.equal(header().currentDate.getDate(), 25);
  assert.equal(header().showsToday, false);
  assert.equal(strip(), initialDay + 1);
  assert.deepEqual([...timers.values()], [3000]);
  await screen.focus(false);
  time = +new Date(2026, 8, 26, 23, 59, 59);
  await screen.focus(true);
  assert.deepEqual([...timers.values()], [1000]);
  time += 1000;
  const [wake] = timers.keys();
  timers.delete(wake);
  await act(async () => wake());
  assert.equal(strip(), initialDay + 2);
  assert.deepEqual([...timers.values()], [60000]);
  await act(async () => screen.tree.unmount());
  assert.equal(timers.size, 0);
  assert.equal(listeners.size, 0);
});

test('a widget opening a class before tab focus takes priority over a pending resume', async t => {
  const { setState } = mockScheduleAppState(t);
  const today = new Date(2026, 9, 28);
  t.mock.method(Date, 'now', () => +today);
  const schedule = { id: 'school', occurrences: [{ subjectId: 'math', lessonIndex: 0 }] };
  const screen = await mountSchedule(t, { schedule, schedules: [schedule] });
  const resume = async () => {
    await screen.focus(false);
    await setState('background');
    await setState('active');
  };
  await resume();
  await screen.intent({ requestId: 'widget', scheduleId: 'school', lessonRef: { date: '2026-10-30', lessonIndex: 0 } });
  await screen.focus(true);
  await screen.frame();
  assert.deepEqual(screen.moves.map(([date]) => date), [new Date(2026, 9, 30)]);
  await resume();
  await screen.focus(true);
  assert.equal(screen.moves.length, 2);
  assert.deepEqual(screen.moves[1][0], today);
});

test('leaving the Schedule tab closes open class details, move sheet, and context menu', async t => {
  const screen = await mountSchedule(t, {}, undefined, { placement: 'sidebar', windowClass: 'large' });
  const grid = () => screen.tree.root.findByType('WeekGrid');
  const wednesday = grid().props.grid.days[2].date;
  const lesson = { index: 2, subjectId: 'math', subject: { name: 'Math' } };

  await act(async () => grid().props.onLessonMenu(wednesday, lesson, { x: 400, y: 200, width: 0, height: 0 }));
  assert.equal(screen.tree.root.findByType('ContextMenu').props.visible, true);
  await screen.focus(false);
  assert.equal(screen.tree.root.findByType('ContextMenu').props.visible, false);

  await screen.focus(true);
  await act(async () => grid().props.onLessonPress(wednesday, lesson));
  const panel = () => screen.tree.root.findAllByType('Viewer').find(viewer => viewer.props.presentation === 'panel');
  assert.equal(panel().props.visible, true);
  await screen.focus(false);
  assert.equal(panel().props.visible, false);

  await screen.focus(true);
  await act(async () => grid().props.onLessonPress(wednesday, lesson));
  await act(async () => panel().props.onMove());
  assert.equal(screen.tree.root.findAllByType('MoveSheet').length, 1);
  await screen.focus(false);
  assert.equal(screen.tree.root.findAllByType('MoveSheet').length, 0);
  assert.equal(panel().props.visible, false, 'blur closes move sheet without reopening the viewer');

  // Day view modal viewer on wide desktop also closes on blur.
  await screen.focus(true);
  assert.equal(await screen.shortcut('day'), true);
  await act(async () => screen.tree.root.findByType('DaySummaryPanel').props.onLessonPress(lesson));
  const modalViewer = () => screen.tree.root.findAllByType('Viewer').find(viewer => !viewer.props.presentation);
  assert.equal(modalViewer().props.visible, true);
  await screen.focus(false);
  assert.equal(modalViewer().props.visible, false);
});

test('legacy lesson navigation resolves only real classes and consumes each request once', async t => {
  const lesson = { id: 'physics', subjectId: 'electromagnetism' };
  const schedule = { id: 'school', schedule: [{ week1: [{ subject: 'physics' }] }, { week1: [lesson] }] };
  const intent = { requestId: 'first', legacyLessonId: 'physics' };
  const screen = await mountSchedule(t, { schedule, isLoading: true }, intent);
  const viewer = () => screen.tree.root.findByType('Viewer').props;
  await screen.update({ isLoading: false });
  assert.deepEqual(screen.params, [{ lessonViewIntent: undefined }]);
  assert.equal(viewer().visible, true);
  assert.equal(viewer().lesson, lesson, 'an exact class id wins over an earlier subject match');
  await act(async () => viewer().onClose());
  await screen.intent(intent);
  assert.equal(viewer().visible, false);
  await screen.intent({ requestId: 'missing', legacyLessonId: 'foreign' });
  assert.equal(viewer().visible, false);
  await screen.update({ schedule: { id: 'other', schedule: [{ week1: [{ id: 'foreign' }] }] } });
  assert.equal(viewer().visible, false, 'an unresolved link cannot open after a schedule switch');
  await screen.update({ schedule });
  await screen.intent({ requestId: 'repeat', legacyLessonId: 'electromagnetism' });
  assert.equal(viewer().visible, true);
  assert.equal(viewer().lesson, lesson);
});

test('a legacy link to a one-time class opens its actual day and slot', async t => {
  const lesson = { id: 'extra-class', subjectId: 'history' };
  const schedule = { id: 'school', liveCode: 'LIVE', version: 1, schedule: [],
    dateLessons: [{ date: '2027-01-13', lessons: [null, lesson] }] };
  const screen = await mountSchedule(t, { schedule }, { requestId: 'once', legacyLessonId: lesson.id });
  await screen.frame();
  const viewer = screen.tree.root.findByType('Viewer').props;
  assert.equal(viewer.visible, true);
  assert.equal(viewer.lesson.subjectId, 'history');
  assert.equal(viewer.lesson.index, 1);
  assert.equal(screen.tree.root.findByType('Header').props.currentDate.toDateString(), new Date(2027, 0, 13).toDateString());
});

test('lesson navigation waits for data, switches schedules once and commits the day before presenting the viewer', async t => {
  const intent = { requestId: 'widget-1', scheduleId: 'widget-schedule', lessonRef: { scheduleId: 'widget-schedule', date: '2026-10-30', lessonIndex: 1 } };
  const screen = await mountSchedule(t, { isLoading: true }, intent);
  const viewer = () => screen.tree.root.findByType('Viewer').props;
  assert.equal(screen.tree.root.findAllByType('Viewer').length, 0);
  assert.deepEqual(screen.params, []);
  const target = { id: 'widget-schedule', occurrences: [null, { subjectId: 'physics', lessonIndex: 1, lessonData: { room: '301' } }] };
  await screen.update({ isLoading: false, schedule: { id: 'other' }, schedules: [{ id: 'other' }, target] });
  assert.deepEqual(screen.params, [{ lessonViewIntent: undefined }]);
  assert.deepEqual(screen.selections, [{ currentScheduleId: 'widget-schedule' }]);
  await screen.update({ schedule: { id: 'other' } });
  assert.equal(screen.selections.length, 1);
  await screen.update({ schedule: target });
  assert.equal(viewer().visible, false);
  assert.equal(viewer().lesson.subjectId, 'physics');
  assert.equal(viewer().lesson.index, 1);
  assert.equal(screen.tree.root.findByType('Header').props.currentDate.toDateString(), new Date(2026, 9, 30).toDateString());
  assert.equal(screen.tree.root.findByType('Pager').props.date.toDateString(), new Date(2026, 9, 30).toDateString());
  assert.equal(screen.moves[0][1].animated, false);
  await screen.frame();
  assert.equal(viewer().visible, true);
  await act(async () => viewer().onClose());
  await screen.intent({ ...intent, requestId: 'widget-2' });
  await screen.frame();
  assert.equal(viewer().visible, true, 'the same row can be opened again after closing the viewer');
});

test('a newer lesson request replaces an unpresented viewer and unmount cancels its frame', async t => {
  const schedule = { id: 'active', occurrences: [
    { subjectId: 'math', lessonIndex: 0 }, { subjectId: 'physics', lessonIndex: 1 },
  ] };
  const screen = await mountSchedule(t, { schedule, schedules: [schedule] });
  for (const lessonIndex of [0, 1]) {
    await screen.intent({ requestId: `request-${lessonIndex}`, scheduleId: 'active', lessonRef: { date: '2026-10-30', lessonIndex } });
  }
  assert.equal(screen.frames.size, 1);
  assert.equal(screen.tree.root.findByType('Viewer').props.lesson.subjectId, 'physics');
  await act(async () => screen.tree.unmount());
  assert.equal(screen.frames.size, 0);
});

test('wide windows show the week grid, move by weeks and add a class into the chosen day and slot', async t => {
  const screen = await mountSchedule(t, {}, undefined, { placement: 'sidebar', windowClass: 'large' });
  const grid = () => screen.tree.root.findByType('WeekGrid');
  const header = () => screen.tree.root.findByType('Header');
  assert.equal(screen.tree.root.findAllByType('Pager').length, 0, 'the day pager is replaced by the week');
  assert.equal(screen.tree.root.findAllByType('Weeks').length, 0);
  assert.ok(header().props.title);
  assert.equal(header().props.viewSwitch.props.activeTab, 'week');

  const start = grid().props.grid.weekStart.getTime();
  await act(async () => header().props.onNext());
  assert.equal(grid().props.grid.weekStart.getTime() - start, 7 * 24 * 60 * 60 * 1000);

  const wednesday = new Date(2026, 10, 11);
  await act(async () => grid().props.onAddLesson(wednesday, 4));
  const editor = screen.tree.root.findByType('Editor');
  assert.equal(editor.props.lesson.slotNumber, 4);
  assert.equal(editor.parent.props.date.toDateString(), wednesday.toDateString());

  await act(async () => grid().props.onDayPress(wednesday));
  assert.equal(screen.tree.root.findAllByType('WeekGrid').length, 0);
  assert.equal(screen.tree.root.findAllByType('Pager').length, 1);
  assert.equal(header().props.viewSwitch.props.activeTab, 'day');
});

test('the week title uses the visible final column and returns to Saturday when the extra column closes', async t => {
  const { tree } = await mountSchedule(t, {}, undefined, { placement: 'sidebar', windowClass: 'large' });
  const header = () => tree.root.findByType('Header').props.title;
  const { grid, onVisibleEndDateChange } = tree.root.findByType('WeekGrid').props;
  const saturday = grid.days.at(-1).date;
  const sunday = new Date(saturday);
  sunday.setDate(saturday.getDate() + 1);
  const baseTitle = header();
  await act(async () => onVisibleEndDateChange(sunday));
  assert.notEqual(header(), baseTitle);
  assert.ok(header().split(' – ').at(-1).includes(String(sunday.getDate())));
  await act(async () => onVisibleEndDateChange(saturday));
  assert.equal(header(), baseTitle);
});

test('week zoom shortcuts adjust row height within its limits and leave the day alone', async t => {
  const screen = await mountSchedule(t, {}, undefined, { placement: 'sidebar', windowClass: 'large' });
  const zoom = () => screen.tree.root.findByType('WeekGrid').props.zoom;
  assert.equal(zoom(), 100);
  assert.equal(await screen.shortcut('weekZoomIn'), true);
  assert.equal(zoom(), 110);
  for (let i = 0; i < 10; i++) await screen.shortcut('weekZoomIn');
  assert.equal(zoom(), 200);
  assert.equal(screen.tree.root.findByType('WeekEditBar').props.canZoomIn, false);
  assert.equal(await screen.shortcut('weekZoomReset'), true);
  assert.equal(zoom(), 100);
  assert.equal(await screen.shortcut('weekZoomOut'), true);
  assert.equal(zoom(), 90);
  for (let i = 0; i < 4; i++) await screen.shortcut('weekZoomOut');
  assert.equal(zoom(), 60);
  assert.equal(screen.tree.root.findByType('WeekEditBar').props.canZoomOut, false);
  await screen.shortcut('day');
  for (const action of ['weekZoomIn', 'weekZoomOut', 'weekZoomReset']) assert.equal(await screen.shortcut(action), false);
  await screen.shortcut('week');
  assert.equal(zoom(), 60);
});

test('the Cycle shortcut selects all weeks when the schedule and layout support it', async t => {
  const screen = await mountSchedule(t, { schedule: { id: 'current', repeat: 2 } }, undefined,
    { placement: 'sidebar', windowClass: 'xlarge', width: 1760 });
  assert.equal(await screen.shortcut('cycle'), true);
  assert.equal(screen.tree.root.findByType('Header').props.viewSwitch.props.activeTab, 'cycle');
  assert.equal(screen.tree.root.findAllByType('WeekGrid').length, 2);
  await act(async () => screen.tree.root.findAllByType('WeekGrid')[1].props.onZoom(1));
  assert.deepEqual(screen.tree.root.findAllByType('WeekGrid').map(grid => grid.props.zoom), [110, 110]);
  await screen.resize({ placement: 'sidebar', windowClass: 'large', width: 1300 });
  assert.equal(await screen.shortcut('cycle'), false);
  assert.equal(screen.tree.root.findAllByType('WeekGrid').length, 1);
});

test('the cycle reuses the selected week for the inspector across dated Sundays, other cycles and resume', async t => {
  const { setState } = mockScheduleAppState(t);
  let now = +new Date(2026, 10, 9, 7);
  t.mock.method(Date, 'now', () => now);
  const lesson = { subjectId: 'math', timeMode: 'slot', slotNumber: 1 };
  const schedule = {
    id: 'current', starting_week: '2026-11-02', repeat: 2,
    schedule: [{ week1: [lesson], week2: [lesson] }],
    dateLessons: [{ date: '2026-11-15', lessons: [lesson] }],
  };
  const gridReads = { dates: [] };
  const screen = await mountSchedule(t, { schedule }, undefined, {
    placement: 'sidebar', windowClass: 'xlarge', width: 1760, gridReads,
  });
  const grids = () => screen.tree.root.findAllByType('WeekGrid').map(node => node.props.grid);
  const check = (columns, firstMonday) => {
    const visible = grids();
    assert.equal(gridReads.columns, columns);
    assert.deepEqual(visible[0].weekStart, firstMonday);
    assert.deepEqual(gridReads.dates.splice(0), visible.flatMap(grid => grid.days.map(day => +day.date)));
  };
  check(7, new Date(2026, 10, 9));
  await screen.shortcut('cycle');
  check(7, new Date(2026, 10, 2));
  assert.equal(grids()[1].days[6].lessons[0].subjectId, 'math');
  await act(async () => screen.scheduleDate.requestDate(new Date(2026, 10, 2), schedule.id));
  check(6, new Date(2026, 10, 2));
  await act(async () => screen.tree.root.findByType('Header').props.onNext());
  check(6, new Date(2026, 10, 16));
  assert.deepEqual(grids().map(grid => grid.days.length), [6, 6]);
  await setState('background');
  now = +new Date(2026, 10, 15, 7);
  await setState('active');
  check(7, new Date(2026, 10, 2));
  assert.deepEqual(screen.scheduleDate.visibleDate, new Date(2026, 10, 15));
  await screen.resize({ placement: 'sidebar', windowClass: 'large', width: 1300 });
  check(7, new Date(2026, 10, 9));
});

test('resuming in a zone with the same current offset rebuilds later weeks across a different DST boundary', async t => {
  setTestTimeZone(t, 'America/New_York');
  t.mock.method(Date, 'now', () => Date.parse('2026-03-02T15:00:00Z'));
  const { setState } = mockScheduleAppState(t);
  const lesson = subjectId => ({ subjectId, timeMode: 'slot', slotNumber: 1 });
  const schedule = {
    id: 'school', starting_week: '2026-03-02', repeat: 2, start_time: '19:00', duration: 45,
    schedule: [{ week1: [lesson('math')], week2: [lesson('art')] }],
    dateLessons: [{ date: '2026-03-09', lessons: [lesson('physics')] }],
  };
  const gridReads = { dates: [] };
  const screen = await mountSchedule(t, { schedule }, undefined, {
    placement: 'sidebar', windowClass: 'xlarge', width: 1760, preferredScheduleView: 'cycle', gridReads,
  });
  const second = () => screen.tree.root.findAllByType('WeekGrid')[1].props.grid;
  for (const zone of ['America/Lima', 'America/New_York']) {
    const previous = second();
    await setState('background');
    process.env.TZ = zone;
    await setState('active');
    assert.deepEqual(second().days[0].date, new Date(2026, 2, 9));
    assert.equal(second().days[0].lessons[0].subjectId, 'physics');
    assert.notEqual(second(), previous);
  }
  const previous = second();
  await setState('background');
  await setState('active');
  assert.equal(second(), previous);
  assert.equal(gridReads.preparations, 1);
});

test('a manual Monday and its open editor stay on Monday after moving west and back', async t => {
  setTestTimeZone(t, 'America/New_York');
  t.mock.method(Date, 'now', () => Date.parse('2026-11-02T14:00:00Z'));
  const { setState } = mockScheduleAppState(t);
  const lesson = { subjectId: 'math', timeMode: 'slot', slotNumber: 1 };
  const schedule = {
    id: 'school', starting_week: '2026-11-02', repeat: 2,
    schedule: Array.from({ length: 7 }, () => ({ week1: [lesson] })),
  };
  const screen = await mountSchedule(t, { schedule, global: { autoSelectLessonDay: false } }, undefined, {
    placement: 'sidebar', windowClass: 'large', gridReads: { dates: [] },
  });
  const grid = () => screen.tree.root.findByType('WeekGrid').props;
  await act(async () => grid().onAddLesson(new Date(2026, 10, 2), 2));
  for (const zone of ['America/Los_Angeles', 'America/New_York']) {
    await setState('background');
    process.env.TZ = zone;
    await setState('active');
    const monday = new Date(2026, 10, 2);
    assert.deepEqual(screen.scheduleDate.visibleDate, monday);
    assert.deepEqual(grid().grid.weekStart, monday);
    assert.deepEqual(grid().grid.days[6].date, new Date(2026, 10, 8));
    assert.equal(screen.tree.root.findByType('Header').props.showsToday, true);
    assert.deepEqual(screen.tree.root.findByType('Editor').parent.props.date, monday);
  }
});

test('a widget and a calendar request survive a change of zone before the pager regains focus', async t => {
  setTestTimeZone(t, 'America/New_York');
  t.mock.method(Date, 'now', () => Date.parse('2026-11-02T14:00:00Z'));
  const { setState } = mockScheduleAppState(t);
  const schedule = { id: 'school', occurrences: [{ subjectId: 'math', lessonIndex: 0 }] };
  const screen = await mountSchedule(t, { schedule, schedules: [schedule] });
  const pagerDate = () => screen.tree.root.findByType('Pager').props.date;
  await screen.focus(false);
  await setState('background');
  process.env.TZ = 'America/Los_Angeles';
  await setState('active');
  await screen.intent({ requestId: 'widget', scheduleId: schedule.id, lessonRef: { date: '2026-11-04', lessonIndex: 0 } });
  await screen.focus(true);
  await screen.frame();
  assert.deepEqual(pagerDate(), new Date(2026, 10, 4));
  await screen.focus(false);
  await setState('background');
  process.env.TZ = 'America/New_York';
  await setState('active');
  await act(async () => screen.scheduleDate.requestDate(new Date(2026, 10, 6), schedule.id));
  await screen.focus(true);
  assert.deepEqual(pagerDate(), new Date(2026, 10, 6));
});

test('task badges and display edits update without preparing the timetable again', async t => {
  const monday = new Date(2026, 10, 2);
  t.mock.method(Date, 'now', () => +monday);
  const lesson = { subjectId: 'math', timeMode: 'slot', slotNumber: 1 };
  const schedule = {
    id: 'current', name: 'School', starting_week: '2026-11-02', repeat: 2,
    subjects: [{ id: 'math', name: 'Math' }], schedule: [{ week1: [lesson], week2: [lesson] }],
  };
  const tasks = [{ id: 'homework', lessonRef: { scheduleId: 'current', date: '2026-11-02', lessonIndex: 0 } }];
  const gridReads = { dates: [] };
  const screen = await mountSchedule(t, { schedule }, undefined, {
    placement: 'sidebar', windowClass: 'xlarge', width: 1760, preferredScheduleView: 'cycle', gridReads,
  });
  const grids = () => screen.tree.root.findAllByType('WeekGrid').map(node => node.props);
  const [first, second] = grids();
  const count = () => grids()[0].getLessonTaskCount(first.grid.days[0].lessons[0], monday);
  assert.equal(count(), 0);
  gridReads.dates.length = 0;
  await screen.update({ schedule: { ...schedule, tasks } });
  assert.equal(count(), 1);
  const renamed = { ...schedule, tasks, name: 'College', subjects: [{ id: 'math', name: 'Algebra' }] };
  await screen.update({ schedule: renamed, global: { theme: ['light', 'blue'] } });
  assert.equal(screen.tree.root.findByType('WeekEditBar').props.schedule, renamed);
  assert.notEqual(grids()[0].themeColors.backgroundColor, first.themeColors.backgroundColor);
  assert.equal(grids()[0].grid, first.grid);
  assert.equal(grids()[1].grid, second.grid);
  assert.deepEqual(gridReads.dates, []);
  await screen.shortcut('week');
  const week = grids()[0].grid;
  await screen.update({ schedule });
  assert.equal(grids()[0].grid, week);
  assert.equal(count(), 0);
  await screen.shortcut('day');
  const page = () => screen.tree.root.findByType('Pager').props.renderDay(monday, true, false, true).props;
  const day = page().dayData;
  await screen.update({ schedule: renamed });
  assert.equal(page().dayData, day);
  assert.equal(page().getLessonTaskCount(day.cards[0], monday), 1);
  assert.equal(gridReads.preparations, 1);
  await screen.update({ schedule: { ...renamed, id: 'other' } });
  assert.notEqual(page().dayData, day);
  assert.equal(page().getLessonTaskCount(day.cards[0], monday), 0);
  assert.equal(gridReads.preparations, 2);
});

test('every timing and lesson input refreshes the visible week', async t => {
  t.mock.method(Date, 'now', () => +new Date(2026, 10, 2));
  const lesson = subjectId => ({ subjectId, timeMode: 'slot', slotNumber: 1 });
  const schedule = {
    id: 'school', starting_week: '2026-11-02', repeat: 2, start_time: '08:30', duration: 45,
    schedule: [{ week1: [lesson('math')], week2: [lesson('art')] }],
  };
  const gridReads = { dates: [] };
  const screen = await mountSchedule(t, { schedule }, undefined, { placement: 'sidebar', windowClass: 'large', gridReads });
  const change = async patch => {
    const before = gridReads.preparations;
    await screen.update({ schedule: { ...screen.data.schedule, ...patch } });
    assert.equal(gridReads.preparations, before + 1);
    return screen.tree.root.findByType('WeekGrid').props.grid;
  };
  assert.equal((await change({ start_time: '07:45' })).rows[0].start, '07:45');
  assert.equal((await change({ duration: 35 })).rows[0].end, '08:20');
  assert.equal((await change({ breaks: [10] })).rows[1].start, '08:30');
  assert.equal((await change({ slotDurations: [40, 35] })).rows[1].start, '08:35');
  assert.equal((await change({ starting_week: '2026-10-26' })).days[0].lessons[0].subjectId, 'art');
  assert.equal((await change({ repeat: 1 })).days[0].lessons[0].subjectId, 'math');
  assert.equal((await change({ schedule: [{ week1: [lesson('lab')] }] })).days[0].lessons[0].subjectId, 'lab');
  const sunday = await change({ dateLessons: [{ date: '2026-11-08', lessons: [lesson('physics')] }] });
  assert.equal(sunday.days[6].lessons[0].subjectId, 'physics');
});

test('class details open in a panel beside the week, docked only while day columns stay wide enough', async t => {
  const screen = await mountSchedule(t, {}, undefined, { placement: 'sidebar', windowClass: 'large' });
  const grid = () => screen.tree.root.findByType('WeekGrid');
  const viewers = () => screen.tree.root.findAllByType('Viewer');
  const panel = () => viewers().find(viewer => viewer.props.presentation === 'panel');
  // The panel slides away with its last class, then leaves the tree once its exit has ended.
  const finishPanelExit = () => act(async () => panel().props.onPanelExited());
  const wednesday = grid().props.grid.days[2].date;
  assert.equal(panel(), undefined, 'no panel before a class is chosen');

  await act(async () => grid().props.onLessonPress(wednesday, { index: 1, subjectId: 'math' }));
  assert.equal(panel().props.lesson.index, 1);
  assert.equal(panel().props.visible, true);
  assert.equal(panel().props.windowClass, 'large');
  assert.equal(viewers().find(viewer => !viewer.props.presentation).props.visible, false, 'no sheet covers the week');
  assert.equal(grid().props.selectedLesson.index, 1);
  assert.equal(grid().props.selectedLesson.date.toDateString(), wednesday.toDateString());

  assert.equal(panel().props.panelMode, 'floating', 'at 1366 px the panel floats instead of collapsing the sidebar');
  await screen.resize({ width: 1024, placement: 'rail', windowClass: 'expanded' });
  assert.equal(panel().props.panelMode, 'floating');
  await screen.resize({ width: 390, placement: 'bottom', windowClass: 'compact' });
  assert.equal(panel(), undefined);
  assert.equal(viewers().find(viewer => !viewer.props.presentation).props.visible, true);
  assert.equal(viewers().find(viewer => !viewer.props.presentation).props.lesson.index, 1);
  await screen.resize({ width: 1440, placement: 'sidebar', windowClass: 'large' });
  assert.equal(panel().props.lesson.index, 1);
  assert.equal(panel().props.panelMode, 'docked', 'the panel docks once the days stay wide enough');

  assert.equal(await screen.shortcut('close'), true);
  assert.deepEqual([panel().props.visible, panel().props.lesson.index], [false, 1], 'it leaves with the class it showed');
  assert.equal(grid().props.selectedLesson, null);
  await finishPanelExit();
  assert.equal(panel(), undefined);
  assert.equal(await screen.shortcut('close'), false, 'Escape is left alone without a panel');

  await act(async () => grid().props.onLessonPress(wednesday, { index: 1, subjectId: 'math' }));
  await act(async () => screen.tree.root.findByType('Header').props.onNext());
  assert.equal(panel().props.visible, false, 'another week closes the details of this one');
  await finishPanelExit();
  assert.equal(panel(), undefined);
});

test('all linked tasks use the same completion action in the week, phone sheet and day summary', async t => {
  const tasks = Array.from({ length: 4 }, (_, index) => ({
    id: String(index), text: `Task ${index}`, lessonRef: { lessonIndex: 2 }, fromLiveOwner: index === 1,
  }));
  const schedule = { id: 'study', liveCode: 'live', tasks: [...tasks, { id: 'other', lessonRef: { lessonIndex: 0 } }] };
  const screen = await mountSchedule(t, { schedule, isPremium: true }, undefined, largeWindow);
  const grid = screen.tree.root.findByType('WeekGrid').props;
  const lesson = { index: 2, subjectId: 'math' };
  const date = grid.grid.days[2].date;
  await act(async () => grid.onLessonPress(date, lesson));
  const viewer = () => screen.tree.root.findAllByType('Viewer').find(row => row.props.visible).props;
  assert.equal(viewer().readOnly, true, 'following a schedule leaves class editing disabled');
  assert.deepEqual(viewer().relatedTasks, tasks);
  await act(async () => viewer().onToggleTask(tasks[3]));
  await screen.resize({ placement: 'bottom', windowClass: 'compact', width: 390 });
  assert.deepEqual(viewer().relatedTasks, tasks);
  const day = screen.tree.root.findByType('Pager').props.renderDay(date, true, false, true);
  assert.equal(day.props.getLessonTaskCount(lesson, date), tasks.length);
  await act(async () => viewer().onToggleTask(tasks[1]));
  await act(async () => viewer().onClose());
  await screen.resize({ ...largeWindow, width: 1440 });
  await screen.shortcut('day');
  const summary = screen.tree.root.findByType('DaySummaryPanel').props;
  await act(async () => summary.onToggleTask(tasks[0]));
  assert.deepEqual(screen.taskToggles, [tasks[3], tasks[1], tasks[0]].map(task => ({ isPremium: true, scheduleId: 'study', task })));
});

test('details closed by another day keep the class they showed while they leave', async t => {
  // Each weekday has its own first class; the panel must not pick up the next day's one as it closes.
  const schedule = { id: 'current', dayLessons: { 3: ['math'], 4: ['physics'] } };
  const screen = await mountSchedule(t, { schedule }, undefined, { placement: 'sidebar', windowClass: 'large' });
  const grid = () => screen.tree.root.findByType('WeekGrid');
  const panel = () => screen.tree.root.findAllByType('Viewer').find(viewer => viewer.props.presentation === 'panel');
  const wednesday = grid().props.grid.days[2].date;
  await act(async () => grid().props.onLessonPress(wednesday, { index: 0, subjectId: 'math' }));
  assert.equal(panel().props.lesson.subjectId, 'math');

  const thursday = new Date(wednesday.getFullYear(), wednesday.getMonth(), wednesday.getDate() + 1);
  await act(async () => screen.scheduleDate.requestDate(thursday, schedule.id));
  assert.deepEqual([panel().props.visible, panel().props.lesson.subjectId], [false, 'math']);
});

test('choosing a class to move opens the destination and scope form, and Escape cancels it', async t => {
  const screen = await mountSchedule(t, {}, undefined, { placement: 'sidebar', windowClass: 'large' });
  const grid = () => screen.tree.root.findByType('WeekGrid');
  const sheets = () => screen.tree.root.findAllByType('MoveSheet');
  const wednesday = grid().props.grid.days[2].date;
  const lesson = { index: 2, subjectId: 'math', subject: { name: 'Math' } };
  assert.equal(sheets().length, 0);

  await act(async () => grid().props.onLessonPress(wednesday, lesson));
  const panel = screen.tree.root.findAllByType('Viewer').find(viewer => viewer.props.presentation === 'panel');
  await act(async () => panel.props.onMove());
  assert.equal(sheets().length, 1);
  assert.equal(sheets()[0].props.draft.source.lesson, lesson);
  assert.equal(typeof sheets()[0].props.onMove, 'function');

  assert.equal(await screen.shortcut('close'), true, 'Escape cancels the move first');
  assert.equal(sheets().length, 0);
  assert.equal(panel.props.visible, true, 'cancelling a move from the details returns there');
});

const largeWindow = { placement: 'sidebar', windowClass: 'large' };
const changeBar = screen => screen.tree.root.findAllByType('LessonChangeBar')[0]?.props;

test('a live editor uses the ordinary class editor and loses the form on revocation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const live = { id: 'group', liveCode: 'LIVE', version: 1, sourceVersion: 10, schedule: [], repeat: 1 };
  const screen = await mountSchedule(t, { schedule: live }, undefined, largeWindow);
  const grid = () => screen.tree.root.findByType('WeekGrid').props;
  const editor = () => screen.tree.root.findAllByType('Editor')[0]?.props;
  const date = grid().grid.days[2].date;
  for (const schedule of [live, { ...live, editAccess: 'editor', version: 0 }]) {
    await screen.update({ schedule });
    assert.equal(grid().onLessonEdit, undefined);
    assert.equal(grid().onAddLesson, undefined);
    assert.equal(await screen.shortcut('new'), false);
    await screen.routeParams({ createRequest: 1 });
    await screen.routeParams({});
    assert.equal(editor(), undefined);
  }
  const authorized = { ...live, editAccess: 'editor', dayLessons: { [date.getDay()]: [null, null, 'math'] } };
  await screen.update({ schedule: authorized });
  for (const name of ['onLessonDelete', 'onLessonMenu', 'onLessonDrop', 'onLessonSwap', 'onLessonResize', 'onLessonAdd']) {
    assert.equal(grid()[name], undefined, name);
  }
  for (const name of ['undo', 'redo', 'copy', 'paste']) assert.equal(await screen.shortcut(name), false);
  await act(async () => grid().onAddLesson(date, 2));
  assert.equal(editor().lesson.slotNumber, 2);
  assert.equal(screen.tree.root.findByType('Editor').parent.props.date, date);
  assert.deepEqual(editor().initialEditTarget, { type: 'subject' });
  await screen.update({ schedule: { ...authorized, sourceVersion: 11 } });
  assert.equal(editor().liveSchedule, authorized, 'the form retains the exact revision it opened on');
  assert.equal(screen.data.schedule.sourceVersion, 11);
  await screen.update({ schedule: live });
  assert.equal(editor(), undefined);
  assert.equal(screen.tree.root.findAllByType('Editor').length, 0);

  await screen.update({ schedule: authorized });
  await act(async () => grid().onLessonEdit(date, { index: 2, subjectId: 'chemistry' }));
  await act(async () => t.mock.timers.tick(100));
  assert.equal(editor(), undefined, 'a replaced class cannot be edited from a stale card');
  assert.equal(screen.alerts.length, 1);
  await act(async () => grid().onLessonEdit(date, { index: 2, subjectId: 'math' }));
  await act(async () => t.mock.timers.tick(100));
  assert.equal(editor().lesson.index, 2);
  assert.equal(typeof editor().onDelete, 'function');
  await screen.update({ schedule: { ...authorized, sourceVersion: 11 } });
  await act(async () => editor().onDelete());
  assert.equal(screen.deletions.length, 0);
  assert.equal(screen.alerts.length, 2);
  await act(async () => editor().onClose());
  await screen.resize({ placement: 'bottom', windowClass: 'compact', width: 390 });
  const day = () => screen.tree.root.findByType('Pager').props.renderDay(date, true, false, true).props;
  assert.equal(day().onRestoreDay, undefined);
  assert.equal(typeof day().openEditor, 'function');
  await act(async () => day().handleAddLesson());
  assert.equal(editor().lesson.index, null);
  await screen.update({ schedule: live });
  assert.equal(day().handleAddLesson, undefined);
  assert.equal(day().openEditor, undefined);
  assert.equal(editor(), undefined);
});

test('live access changes update creation, editing and open drafts independently', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const live = { id: 'group', liveCode: 'LIVE', version: 1, sourceVersion: 10, schedule: [], repeat: 1, editAccess: 'editor' };
  const screen = await mountSchedule(t, { schedule: live }, undefined, largeWindow);
  const grid = () => screen.tree.root.findByType('WeekGrid').props;
  const editor = () => screen.tree.root.findAllByType('Editor')[0]?.props;
  live.dayLessons = { [grid().grid.days[0].date.getDay()]: ['math'] };
  const allow = (...editPermissions) => screen.update({ schedule: { ...live, editPermissions } });
  await allow('addClass');
  assert.equal(grid().onLessonEdit, undefined);
  assert.equal(typeof grid().onAddLesson, 'function');
  assert.equal(await screen.shortcut('new'), true);
  assert.equal(editor().lesson.index, null);
  await allow('changeTime');
  assert.equal(editor(), undefined);
  assert.equal(grid().onAddLesson, undefined);
  assert.equal(await screen.shortcut('new'), false);
  await screen.routeParams({ createRequest: 2 });
  assert.equal(editor(), undefined);
  await act(async () => grid().onLessonEdit(grid().grid.days[0].date, { index: 0, subjectId: 'math' }));
  await act(async () => t.mock.timers.tick(100));
  assert.equal(editor().lesson.index, 0);
  assert.equal(editor().onDelete, undefined);
  await allow('history');
  assert.equal(editor(), undefined);
  assert.equal(grid().onLessonEdit, undefined);
  assert.equal(grid().onAddLesson, undefined);
});

test('a private task follows its live series when a new class takes its old position', async t => {
  const math = { subjectId: 'math', recurrence: { id: 'series' }, startTime: '09:00', endTime: '09:45' };
  const art = { subjectId: 'art', startTime: '08:00', endTime: '08:45' };
  const live = {
    id: 'group', liveCode: 'LIVE', version: 1, sourceVersion: 1, repeat: 1,
    schedule: [null, null, { week1: [math] }], subjects: [{ id: 'math', name: 'Math' }, { id: 'art', name: 'Art' }],
  };
  const screen = await mountSchedule(t, { schedule: live }, undefined, largeWindow);
  const grid = () => screen.tree.root.findByType('WeekGrid').props;
  const date = grid().grid.days[2].date;
  const task = { id: 'homework', text: 'Practice', lessonRef: {
    scheduleId: live.id, lessonIndex: 0, date: scheduleTime.formatLocalDateKey(date),
    subjectId: 'math', seriesId: 'series', dayIndex: 2, weekKey: 'week1',
  } };
  const update = (sourceVersion, lessons) => screen.update({ schedule: {
    ...live, sourceVersion, tasks: [task], schedule: [null, null, { week1: lessons }],
  } });
  await update(2, [math]);
  assert.equal(grid().getLessonTaskCount({ index: 0 }, date), 1);
  await update(3, [art, math]);
  assert.equal(grid().getLessonTaskCount({ index: 0 }, date), 0);
  assert.equal(grid().getLessonTaskCount({ index: 1 }, date), 1);
  await act(async () => grid().onLessonPress(date, { index: 1, subjectId: 'math', data: math }));
  assert.deepEqual(screen.tree.root.findAllByType('Viewer').find(row => row.props.visible).props.relatedTasks, [task]);
  await update(4, [art]);
  assert.equal(grid().getLessonTaskCount({ index: 0 }, date), 0);
  assert.equal(task.lessonRef.lessonIndex, 0, 'reading the schedule never mutates a private task');
});

test('the open live week announces class changes, refreshes its inspector and closes deleted details', async t => {
  const live = {
    id: 'group', liveCode: 'LIVE', sourceVersion: 1, version: 1, schedule: [],
    subjects: [{ id: 'math', name: 'Math' }], repeat: 1,
  };
  const screen = await mountSchedule(t, { schedule: live }, undefined, largeWindow);
  const timing = t.mock.method(scheduleNative.Animated, 'timing');
  assert.equal(changeBar(screen), undefined);
  const change = (sourceVersion, lessons) => screen.update({ schedule: { ...live, sourceVersion,
    schedule: [null, null, { week1: lessons }] } });
  const math = { subjectId: 'math', startTime: '09:00', endTime: '09:45', room: '5' };
  await change(2, [math]);
  assert.equal(changeBar(screen).text, 'Заняття додано');
  assert.match(changeBar(screen).note, /Math · .* · 09:00–09:45/);
  assert.equal(changeBar(screen).style.bottom, 16);
  assert.equal(timing.mock.calls.at(-1).arguments[1].useNativeDriver, true);
  const grid = screen.tree.root.findByType('WeekGrid').props;
  await act(async () => grid.onLessonPress(grid.grid.days[2].date, { subjectId: 'math', data: math, index: 0 }));
  const panel = () => screen.tree.root.findAllByType('Viewer').find(row => row.props.presentation === 'panel').props;
  assert.equal(panel().lesson.data.room, '5');
  await change(3, [{ ...math, room: '8' }]);
  assert.equal(panel().lesson.data.room, '8');
  assert.equal(changeBar(screen).text, 'Заняття змінено');
  assert.match(changeBar(screen).note, /ауд\. 8/);
  await change(4, []);
  assert.equal(panel().visible, false);
  assert.equal(changeBar(screen).text, 'Заняття видалено');
  assert.match(changeBar(screen).note, /Math/);
  assert.equal(changeBar(screen).onUndo, undefined);
  await screen.focus(false);
  await change(5, [math]);
  await screen.focus(true);
  assert.equal(changeBar(screen), undefined, 'returning to the tab never replays an update');
  await change(6, [math, math, math]);
  assert.equal(changeBar(screen).text, 'Розклад оновлено');
  await screen.update({ schedule: { ...live, id: 'other', sourceVersion: 7 } });
  assert.equal(changeBar(screen), undefined);
});

test('live task notices ignore hydration, personal edits and hidden revisions, and honor reduced motion', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const listeners = new Set();
  t.mock.method(scheduleNative.AppState, 'addEventListener', (_, callback) => {
    listeners.add(callback);
    return { remove: () => listeners.delete(callback) };
  });
  const state = value => act(async () => { for (const callback of [...listeners]) callback(value); });
  const live = { id: 'group', liveCode: 'LIVE', sourceVersion: 1, version: 0, schedule: [] };
  const screen = await mountSchedule(t, { schedule: live, lang: 'en' }, undefined, { reduceMotion: true });
  const timing = t.mock.method(scheduleNative.Animated, 'timing');
  const owner = { id: 'owner', text: 'Read chapter 2', fromLiveOwner: true };
  const change = (sourceVersion, tasks) => screen.update({ schedule: { ...live, version: sourceVersion, sourceVersion, tasks } });
  await change(2, [owner]);
  await change(2, [{ ...owner, completed: true }, { id: 'mine', text: 'Personal' }]);
  await change(3, [{ ...owner, updatedAt: 500 }]);
  assert.equal(changeBar(screen), undefined);
  await change(4, []);
  assert.equal(changeBar(screen).text, 'The owner deleted a task');
  assert.equal(changeBar(screen).note, owner.text);
  assert.equal(timing.mock.calls.length, 0);
  await act(async () => t.mock.timers.tick(3500));
  await change(5, [owner]);
  await act(async () => t.mock.timers.tick(2000));
  assert.equal(changeBar(screen).text, 'The owner added a task', 'a new update replaces the old one and renews the timer');
  await act(async () => t.mock.timers.tick(3000));
  assert.equal(changeBar(screen), undefined);
  await state('background');
  await change(6, []);
  await state('active');
  assert.equal(changeBar(screen), undefined);
  await change(7, [owner]);
  assert.equal(changeBar(screen).note, owner.text);
  await change(8, [{ ...owner, text: 'Read chapter 3' }]);
  assert.equal(changeBar(screen).text, 'The owner updated a task');
  assert.equal(changeBar(screen).note, 'Read chapter 3');
  await screen.update({ schedule: { ...screen.data.schedule, sourceVersion: 9,
    dateLessons: [{ date: '2026-11-23', lessons: [{ subjectId: 'math', startTime: '11:00' }] }] } });
  assert.equal(changeBar(screen).text, 'Class added');
  assert.match(changeBar(screen).note, /23.*11:00/);
});

test('cancelling a move from the week menu does not reopen an unrelated class', async t => {
  const screen = await mountSchedule(t, {}, undefined, largeWindow);
  const grid = () => screen.tree.root.findByType('WeekGrid').props;
  const date = grid().grid.days[2].date;
  await act(async () => grid().onLessonPress(date, { index: 1, subjectId: 'math' }));
  await screen.shortcut('close');
  const lesson = { index: 2, subjectId: 'history' };
  await act(async () => grid().onLessonMenu(date, lesson, {}));
  const menu = screen.tree.root.findByType('ContextMenu').props;
  await act(async () => { menu.onClose(); menu.items.find(item => item.key === 'move').onPress(); });
  const move = screen.tree.root.findByType('MoveSheet').props;
  assert.equal(move.draft.source.lesson, lesson);
  await act(async () => move.onClose());
  assert.equal(grid().selectedLesson, null);
});

test('a successful swap from class details closes the move and the old class', async t => {
  const screen = await mountSchedule(t, {}, undefined, { ...largeWindow, confirms: true });
  const grid = () => screen.tree.root.findByType('WeekGrid').props;
  const source = { date: grid().grid.days[0].date, lesson: { index: 0, subjectId: 'math', timeInfo: { start: '08:30', end: '09:15' } } };
  const target = { date: grid().grid.days[1].date, lesson: { index: 1, subjectId: 'art', timeInfo: { start: '10:30', end: '11:15' } } };
  await act(async () => grid().onLessonPress(source.date, source.lesson));
  await act(async () => screen.tree.root.findByProps({ presentation: 'panel' }).props.onMove());
  await act(async () => screen.tree.root.findByType('MoveSheet').props.onSwap(source, target));
  assert.equal(screen.lessonSwaps.length, 1);
  assert.equal(screen.tree.root.findAllByType('MoveSheet').length, 0);
  assert.equal(grid().selectedLesson, null);
});

test('a dropped class moves at once, and the bar over the week changes its weeks or puts it back', async t => {
  for (const seriesWeeks of [[1], [1, 2]]) {
    const screen = await mountSchedule(t, {}, undefined, { ...largeWindow, seriesWeeks });
    const grid = screen.tree.root.findByType('WeekGrid');
    const source = { date: grid.props.grid.days[0].date, lesson: { index: 0, subjectId: 'math' } };
    const targetDate = grid.props.grid.days[1].date, target = { slotNumber: 2 };
    await act(async () => grid.props.onLessonDrop(source, targetDate, target));
    assert.deepEqual(screen.lessonMoves, [[source, targetDate, target, 'moved-class', 'week', undefined]]);
    assert.equal(screen.tree.root.findAllByType('MoveSheet').length, 0);
    assert.equal(screen.data.schedule.moved, true);
    assert.equal(changeBar(screen).text, 'schedule.scope.moved');
    if (seriesWeeks.length === 1) {
      assert.equal(changeBar(screen).scopes, null, 'a class of one week has nothing to choose');
      continue;
    }
    assert.deepEqual([changeBar(screen).scopes.map(({ id }) => id), changeBar(screen).scope], [['week', 'series'], 'week']);
    await act(async () => changeBar(screen).onScopeChange('series'));
    assert.deepEqual(screen.lessonMoves[1], [source, targetDate, target, 'moved-class', 'series', 'overlap']);
    assert.equal(changeBar(screen).scope, 'series');

    await act(async () => changeBar(screen).onUndo());
    assert.deepEqual(screen.data.schedule, { id: 'current' }, 'one undo takes both steps back');
    assert.equal(changeBar(screen), undefined);

    await act(async () => screen.tree.root.findByType('WeekGrid').props.onLessonDrop(source, targetDate, target));
    assert.equal(screen.lessonMoves.at(-1)[4], 'series', 'the chosen weeks are kept for the next change');
    await act(async () => screen.tree.root.findByType('WeekGrid').props.onDragStart());
    assert.equal(changeBar(screen), undefined, 'the next drag needs the room the bar takes');
    assert.equal(await screen.shortcut('undo'), true, 'the change can still be undone');
  }
});

test('a time another class has is only asked about when the week did not show the two together', async t => {
  const movePlan = { status: 'blocked', canOverlap: true, context: { selection: { weeks: [1, 2] } }, entries: [] };
  const drop = async options => {
    const screen = await mountSchedule(t, {}, undefined, { ...largeWindow, movePlan });
    const grid = screen.tree.root.findByType('WeekGrid');
    const source = { date: grid.props.grid.days[0].date, lesson: { index: 0, subjectId: 'math' } };
    const date = grid.props.grid.days[1].date, target = { startTime: '09:00', endTime: '13:00' };
    await act(async () => grid.props.onLessonDrop(source, date, target, options));
    return { screen, source, date, target, sheets: screen.tree.root.findAllByType('MoveSheet') };
  };
  const asked = await drop(undefined);
  assert.deepEqual([asked.sheets.length, asked.screen.lessonMoves.length], [1, 0]);
  const beside = await drop({ beside: true });
  assert.equal(beside.sheets.length, 0);
  assert.deepEqual(beside.screen.lessonMoves, [[beside.source, beside.date, beside.target, 'moved-class', 'week', 'overlap']]);
});

test('a class dropped on the middle of another one trades places with it at once', async t => {
  const screen = await mountSchedule(t, {}, undefined, largeWindow);
  const grid = screen.tree.root.findByType('WeekGrid');
  const first = { date: grid.props.grid.days[0].date, lesson: { subjectId: 'math', timeInfo: { start: '08:30', end: '09:15' } } };
  const second = { date: grid.props.grid.days[1].date, lesson: { subjectId: 'physics', timeInfo: { start: '09:25', end: '10:10' } } };
  await act(async () => grid.props.onLessonSwap(first, second));
  assert.deepEqual(screen.lessonSwaps, [[first, second, 'moved-class', 'moved-class', 'week', 'overlap']]);
  assert.equal(screen.confirmations.length, 0, 'the drop already said what to do');
  assert.equal(changeBar(screen).text, 'schedule.scope.swapped');
  await act(async () => changeBar(screen).onScopeChange('series'));
  assert.deepEqual(screen.lessonSwaps[1].slice(4), ['series', 'overlap']);
  assert.equal(await screen.shortcut('undo'), true);
  assert.deepEqual(screen.data.schedule, { id: 'current' });
});

test('a stretched class changes in its own week until the bar says every week', async t => {
  const target = { startTime: '08:30', endTime: '11:00' };
  const screen = await mountSchedule(t, {}, undefined, largeWindow);
  const grid = screen.tree.root.findByType('WeekGrid');
  const source = { date: grid.props.grid.days[0].date, lesson: { index: 0, subjectId: 'math' } };
  await act(async () => grid.props.onLessonResize(source, target));
  assert.deepEqual(screen.lessonMoves, [[source, source.date, target, 'moved-class', 'week', undefined]]);
  assert.equal(changeBar(screen).text, 'schedule.scope.resized');
  await act(async () => changeBar(screen).onScopeChange('series'));
  assert.equal(screen.lessonMoves[1][4], 'series');
});

test('the weeks that already have a class at the new time are named when a whole series moves', async t => {
  const movePlan = { status: 'available', context: { selection: { weeks: [1, 2] } }, entries: [{ week: 1 }, { week: 2, blocked: true }] };
  const screen = await mountSchedule(t, {}, undefined, { ...largeWindow, movePlan });
  const grid = screen.tree.root.findByType('WeekGrid');
  const source = { date: grid.props.grid.days[0].date, lesson: { index: 0, subjectId: 'math' } };
  await act(async () => grid.props.onLessonDrop(source, grid.props.grid.days[1].date, { slotNumber: 2 }));
  assert.equal(changeBar(screen).note, null, 'this week shows its own classes');
  await act(async () => changeBar(screen).onScopeChange('series'));
  assert.equal(changeBar(screen).note, 'schedule.scope.shared_weeks');
});

test('a full time refuses a copy and a full week in a series leaves the single-week change intact', async t => {
  for (const timeFull of [true, false]) {
    const screen = await mountSchedule(t, {}, undefined, {
      ...largeWindow, sharedWeeks: [2], copyPlan: { timeFull, seriesFull: true },
    });
    const grid = screen.tree.root.findByType('WeekGrid').props;
    const source = { lesson: { index: null, subjectId: 'math' }, copy: { lesson: { subjectId: 'math' } } };
    await act(async () => grid.onLessonAdd(source, grid.grid.days[1].date, { slotNumber: 2 }));
    if (!timeFull) {
      await act(async () => changeBar(screen).onScopeChange('series'));
      assert.equal(changeBar(screen).scope, 'week');
    }
    assert.equal(screen.pastes.length, timeFull ? 0 : 1);
    assert.equal(screen.alerts.at(-1).message, 'schedule.scope.time_full');
  }
});

test('a new class keeps to the shown week when another one is taken, until all weeks are asked for', async t => {
  const screen = await mountSchedule(t, {}, undefined, { ...largeWindow, sharedWeeks: [2] });
  const grid = screen.tree.root.findByType('WeekGrid').props;
  const source = { lesson: { index: null, subjectId: 'math' }, copy: { lesson: { subjectId: 'math' } } };
  await act(async () => grid.onLessonAdd(source, grid.grid.days[1].date, { slotNumber: 2 }));
  assert.equal(screen.pastes[0][4], 'week');
  assert.deepEqual([changeBar(screen).scope, changeBar(screen).note], ['week', null]);
  await act(async () => changeBar(screen).onScopeChange('series'));
  assert.equal(screen.pastes[1][4], 'series');
  assert.equal(changeBar(screen).note, 'schedule.scope.shared_weeks');
});

test('changes are undone and made again with the keys, one by one', async t => {
  const screen = await mountSchedule(t, {}, undefined, largeWindow);
  const grid = () => screen.tree.root.findByType('WeekGrid').props;
  const bar = () => screen.tree.root.findByType('WeekEditBar').props;
  const source = { date: grid().grid.days[0].date, lesson: { index: 0, subjectId: 'math' } };
  assert.deepEqual([await screen.shortcut('undo'), await screen.shortcut('redo')], [false, false]);
  await act(async () => grid().onLessonDrop(source, source.date, { slotNumber: 2 }));
  const moved = screen.data.schedule;
  await act(async () => grid().onLessonDrop(source, source.date, { slotNumber: 3 }));
  assert.deepEqual([bar().canUndo, bar().canRedo], [true, false]);
  assert.equal(await screen.shortcut('undo'), true);
  assert.equal(screen.data.schedule, moved);
  assert.equal(await screen.shortcut('undo'), true);
  assert.deepEqual(screen.data.schedule, { id: 'current' });
  assert.deepEqual([bar().canUndo, bar().canRedo], [false, true]);
  assert.equal(await screen.shortcut('redo'), true);
  assert.equal(screen.data.schedule, moved);
  await screen.update({ schedule: { id: 'current', edited: true } });
  assert.deepEqual([await screen.shortcut('undo'), await screen.shortcut('redo')], [false, false], 'a later change from elsewhere is not lost');
});

test('subjects and copied classes are placed from the week, with the pointer or the keys', async t => {
  scheduleNative.Platform.OS = 'web';
  global.window = {};
  t.after(() => { scheduleNative.Platform.OS = 'ios'; delete global.window; });
  const screen = await mountSchedule(t, {}, undefined, largeWindow);
  const grid = () => screen.tree.root.findByType('WeekGrid').props;
  const bar = () => screen.tree.root.findByType('WeekEditBar').props;
  const [monday, tuesday] = grid().grid.days.map(day => day.date);

  await act(async () => screen.tree.root.findByType('Header').props.editToggle.props.onPress());
  assert.equal(bar().shown, true);
  await act(async () => bar().onPick('math'));
  assert.equal(bar().pickedSubjectId, 'math');
  await act(async () => grid().onLessonAdd(grid().brush, tuesday, { slotNumber: 3 }));
  assert.deepEqual(screen.pastes[0], [grid().brush.copy, tuesday, { slotNumber: 3 }, 'moved-class', 'series']);
  assert.equal(changeBar(screen).text, 'schedule.scope.added');
  assert.equal(await screen.shortcut('close'), true, 'Escape puts the subject back');
  assert.equal(grid().brush, null);

  const lesson = { index: 2, subjectId: 'math', subject: { name: 'Math' } };
  assert.equal(await screen.shortcut('copy'), false, 'no class to copy');
  assert.equal(await screen.shortcut('paste'), false);
  await act(async () => grid().onPoint({ date: monday, lesson, place() {} }));
  global.window = { getSelection: () => ({ toString: () => 'text' }) };
  assert.equal(await screen.shortcut('copy'), false, 'selected text stays with the browser');
  global.window = {};
  assert.equal(await screen.shortcut('copy'), true);
  assert.equal(changeBar(screen).text, 'schedule.scope.copy_ready');
  assert.equal(changeBar(screen).onUndo, undefined, 'copying changes nothing yet');
  const placed = [];
  await act(async () => grid().onPoint({ date: tuesday, lesson: null, place: source => placed.push(source) }));
  assert.equal(await screen.shortcut('paste'), true);
  assert.deepEqual([placed[0].date, placed[0].lesson], [monday, lesson]);
  await act(async () => grid().onLessonAdd(placed[0], tuesday, { slotNumber: 4 }));
  assert.equal(changeBar(screen).text, 'schedule.scope.copied');
  await act(async () => grid().onLessonAdd({ date: monday, lesson, copy: true }, tuesday, { slotNumber: 5 }));
  assert.deepEqual(screen.pastes[2][0], placed[0].copy, 'a class dragged with Ctrl is copied as it is now');

  await act(async () => screen.tree.root.findByType('Header').props.editToggle.props.onPress());
  assert.equal(grid().editing, false);
  await act(async () => grid().onLessonMenu(monday, lesson, { x: 0, y: 0, width: 0, height: 0 }));
  await act(async () => screen.tree.root.findByType('ContextMenu').props.items.find(({ key }) => key === 'copy').onPress());
  assert.deepEqual([grid().editing, grid().brush.date, grid().brush.lesson], [true, monday, lesson], 'the week opens to place the copy');
});

test('the week keyboard and context menu reach every class action', async t => {
  const screen = await mountSchedule(t, {}, undefined, { placement: 'sidebar', windowClass: 'large' });
  const grid = () => screen.tree.root.findByType('WeekGrid');
  const menu = () => screen.tree.root.findByType('ContextMenu').props;
  const wednesday = grid().props.grid.days[2].date;
  const lesson = { index: 2, subjectId: 'math', subject: { name: 'Math' } };
  assert.equal(screen.shortcutOptions().enabled, true);

  const start = grid().props.grid.weekStart.getTime();
  assert.equal(await screen.shortcut('next'), true);
  assert.equal(grid().props.grid.weekStart.getTime() - start, 7 * 24 * 60 * 60 * 1000);
  assert.equal(await screen.shortcut('today'), true);
  assert.equal(await screen.shortcut('day'), true);
  assert.equal(screen.tree.root.findAllByType('Pager').length, 1);
  assert.equal(await screen.shortcut('week'), true);
  assert.equal(screen.tree.root.findAllByType('WeekGrid').length, 1);
  assert.equal(await screen.shortcut('edit'), false, 'nothing to edit without a selected class');

  await act(async () => grid().props.onLessonMenu(wednesday, lesson, { x: 400, y: 200, width: 0, height: 0 }));
  assert.equal(menu().visible, true);
  assert.deepEqual(menu().anchor, { x: 400, y: 200, width: 0, height: 0 });
  assert.equal(menu().accessibilityLabel, 'Math');
  assert.deepEqual(menu().items.map(item => item.key), ['open', 'edit', 'beside', 'move', 'task', 'delete'], 'copying needs a mouse or keys');
  assert.equal(menu().items.find(item => item.key === 'delete').destructive, true);

  const { items } = menu();
  await act(async () => { menu().onClose(); items.find(item => item.key === 'open').onPress(); });
  assert.equal(menu().visible, false);
  const panel = () => screen.tree.root.findAllByType('Viewer').find(viewer => viewer.props.presentation === 'panel');
  assert.equal(panel().props.lesson.index, 2);

  await act(async () => items.find(item => item.key === 'delete').onPress());
  assert.equal(screen.deletions.length, 1);
  assert.equal(screen.deletions[0][0], lesson);
  assert.deepEqual(screen.deletions[0].slice(1, 3), [2, 1], 'Wednesday of week 1');
  assert.equal(screen.deletions[0][3].getDay(), 3, 'the date lets a one-time day remove only its own class');
  assert.equal(panel().props.visible, false, 'a deleted class closes its details');
  await act(async () => panel().props.onPanelExited());
  assert.equal(panel(), undefined);

  await act(async () => grid().props.onLessonPress(wednesday, lesson));
  assert.equal(await screen.shortcut('edit'), true);
  await act(async () => new Promise(resolve => setTimeout(resolve, 120)));
  assert.equal(screen.tree.root.findByType('Editor').props.lesson.index, 2);
  assert.equal(panel().props.visible, false, 'the editor replaces the details');
});

test('the menu adds a class beside the chosen one, in its slot or at its own time', async t => {
  const screen = await mountSchedule(t, {}, undefined, { placement: 'sidebar', windowClass: 'large' });
  const grid = () => screen.tree.root.findByType('WeekGrid');
  const wednesday = grid().props.grid.days[2].date;
  const addBeside = async lesson => {
    await act(async () => grid().props.onLessonMenu(wednesday, lesson, { x: 0, y: 0, width: 0, height: 0 }));
    const item = screen.tree.root.findByType('ContextMenu').props.items.find(({ key }) => key === 'beside');
    await act(async () => item.onPress());
    const { slotNumber, customTime, beside } = screen.tree.root.findByType('Editor').props.lesson;
    return { slotNumber, customTime, beside };
  };
  const timeInfo = { start: '09:00', end: '13:00' };
  assert.deepEqual(await addBeside({ index: 2, subjectId: 'math', slotNumber: 2, timeInfo }), { slotNumber: 2, customTime: undefined, beside: true });
  assert.deepEqual(await addBeside({ index: 2, subjectId: 'math', slotNumber: null, timeInfo }), { slotNumber: null, customTime: timeInfo, beside: true });
});

test('the sidebar calendar follows the shown day and opens each requested day once', async t => {
  const screen = await mountSchedule(t, {}, undefined, { placement: 'sidebar', windowClass: 'large' });
  const header = () => screen.tree.root.findByType('Header');
  assert.equal(screen.scheduleDate.visibleDate.toDateString(), header().props.currentDate.toDateString());

  const target = new Date(2027, 0, 13);
  await act(async () => screen.scheduleDate.requestDate(target, screen.data.schedule.id));
  assert.equal(header().props.currentDate.toDateString(), target.toDateString());
  assert.equal(screen.scheduleDate.visibleDate.toDateString(), target.toDateString());

  await act(async () => header().props.onNext());
  await screen.update({});
  assert.equal(header().props.currentDate.toDateString(), new Date(2027, 0, 20).toDateString(), 'an old request is not replayed');
});

test('a summary requested before the schedule mounts opens once, even after a remount', async t => {
  const screen = await mountSchedule(t, { isLoading: true }, undefined, { strictMode: true });
  const target = new Date(2027, 0, 13);
  await act(async () => screen.scheduleDate.requestDate(target, 'current'));
  await screen.update({ isLoading: false });
  assert.deepEqual(screen.moves, [[target, { animated: true }]]);
  await screen.update({ isLoading: true });
  await screen.update({ isLoading: false });
  assert.equal(screen.moves.length, 1);
});

test('a newer summary survives an old acknowledgement and waits for its own schedule', async t => {
  const schedules = [{ id: 'current' }, { id: 'other' }, { id: 'third' }];
  const screen = await mountSchedule(t, { isLoading: true, schedules });
  const target = new Date(2027, 0, 13);
  await act(async () => screen.scheduleDate.requestDate(new Date(2027, 0, 12), 'current'));
  const old = screen.scheduleDate.request;
  await act(async () => {
    screen.scheduleDate.requestDate(target, 'other', 'current');
    screen.scheduleDate.finishRequest(old);
  });
  await screen.update({ isLoading: false });
  assert.deepEqual(screen.moves, [], 'the old schedule is still visible');
  await screen.update({ schedule: schedules[1] });
  assert.deepEqual(screen.moves, [[target, { animated: true }]]);
  await act(async () => screen.scheduleDate.requestDate(new Date(2027, 0, 14), 'current', 'other'));
  await screen.update({ schedule: schedules[2] });
  await screen.update({ schedule: schedules[0] });
  assert.equal(screen.moves.length, 1, 'a different selection cancels the previous request');
  await act(async () => screen.scheduleDate.requestDate(target, 'other', 'current'));
  await screen.update({ schedules: [schedules[0]] });
  assert.equal(screen.scheduleDate.request, null, 'a deleted destination cancels the pending switch');
  await screen.update({ schedules, schedule: schedules[1] });
  assert.equal(screen.moves.length, 1);
});

test('the day view on large windows gets a summary panel that opens the classes it lists', async t => {
  const screen = await mountSchedule(t, {}, undefined, { placement: 'sidebar', windowClass: 'large' });
  assert.equal(screen.tree.root.findAllByType('DaySummaryPanel').length, 0, 'the week has its own details panel');
  assert.equal(await screen.shortcut('day'), true);
  const panel = screen.tree.root.findByType('DaySummaryPanel');
  assert.equal(panel.props.date.toDateString(), screen.tree.root.findByType('Header').props.currentDate.toDateString());
  await act(async () => panel.props.onLessonPress({ index: 2, subjectId: 'math' }));
  const sheet = screen.tree.root.findAllByType('Viewer').find(viewer => !viewer.props.presentation);
  assert.equal(sheet.props.visible, true);
  assert.equal(sheet.props.lesson.index, 2);

  for (const layout of [{ placement: 'rail', windowClass: 'medium' }, {}]) {
    const narrow = await mountSchedule(t, {}, undefined, layout);
    assert.equal(narrow.tree.root.findAllByType('DaySummaryPanel').length, 0, JSON.stringify(layout));
  }
});

test('medium windows and phones keep the day pager without a week switch', async t => {
  for (const layout of [{ placement: 'rail', windowClass: 'medium', width: 834 }, {}]) {
    const screen = await mountSchedule(t, {}, undefined, layout);
    assert.equal(screen.tree.root.findAllByType('WeekGrid').length, 0, JSON.stringify(layout));
    assert.equal(screen.tree.root.findAllByType('Pager').length, 1, JSON.stringify(layout));
    // The phone header has no switch prop at all; the toolbar gets an empty one.
    assert.equal(screen.tree.root.findByType('Header').props.viewSwitch ?? null, null, JSON.stringify(layout));
  }
});

test('a medium window offers the week when a five-day schedule still fits beside the rail', async t => {
  const screen = await mountSchedule(t, { schedule: { id: 'current', weekDays: [0, 1, 2, 3, 4] } }, undefined,
    { placement: 'rail', windowClass: 'medium', width: 834 });
  assert.equal(screen.tree.root.findAllByType('WeekGrid').length, 1);
  assert.notEqual(screen.tree.root.findAllByType('Header')[0].props.viewSwitch, null);
  await screen.resize({ placement: 'sidebar', windowClass: 'medium', width: 834 });
  assert.equal(screen.tree.root.findAllByType('WeekGrid').length, 0);
  assert.equal(screen.tree.root.findByType('Header').props.viewSwitch, null);
  await screen.resize({ placement: 'rail', windowClass: 'medium', width: 834 });
  assert.equal(screen.tree.root.findAllByType('WeekGrid').length, 1, 'the preferred view comes back when it fits');
});

test('lesson navigation safely ignores removed schedules and missing lesson slots', async t => {
  const schedule = { id: 'active' };
  const screen = await mountSchedule(t, { schedule, schedules: [schedule] });
  for (const scheduleId of ['removed', 'active']) {
    await screen.intent({ requestId: scheduleId, scheduleId, lessonRef: { scheduleId, date: '2026-10-30', lessonIndex: 99 } });
    assert.equal(screen.tree.root.findByType('Viewer').props.visible, false);
  }
  assert.equal(screen.selections.length, 0);
});

async function mountNavigator(t, platform = 'android', { placement = 'bottom', assistant = true, focusBlur = false, supportsAppIcons = false, orbitEnabled = true } = {}) {
  const choose = t.mock.fn(async () => null);
  const filename = path.resolve(__dirname, '../src/navigation/TabNavigator.jsx');
  const data = { global: { theme: ['dark', 'cyan'], navigationStyle: 'classic' }, lang: 'uk', isLoading: false };
  const environment = {
    insets: { top: 24, bottom: 20, left: 0, right: 0 },
    colors: { backgroundColor: '#111', backgroundColorTabNavigator: '#222' },
    placement, navigationStyle: 'classic', pendingTaskCount: 2, isPreferencesLoaded: false,
    windowClass: placement === 'bottom' ? 'compact' : 'large',
    reduceMotion: false,
  };
  const tabBarHeights = [];
  const popoverVisibilityChanges = [];
  const animations = [];
  let inboxImports = 0, inboxMounts = 0;
  const Inbox = props => {
    const [identity] = React.useState(() => ++inboxMounts);
    return React.createElement('Inbox', { ...props, identity });
  };
  const onNotificationsPopoverVisibilityChange = value => popoverVisibilityChanges.push(value);
  const mocks = {
    react: React,
    '@react-navigation/bottom-tabs': { createBottomTabNavigator: () => ({ Navigator: 'Tabs', Screen: 'Tab' }) },
    '@react-navigation/bottom-tabs/unstable': { createNativeBottomTabNavigator: () => ({ Navigator: 'NativeTabs', Screen: 'NativeTab' }) },
    '@react-navigation/native-stack': { createNativeStackNavigator: () => ({ Navigator: 'Stack', Screen: 'StackScreen' }) },
    '@react-navigation/native': {
      ThemeProvider: ({ value, children }) => React.createElement('NavigationTheme', { value }, children),
      useTheme: () => ({ dark: true, colors: { background: '#111', card: '#222' } }),
      useIsFocused: () => true,
    },
    '../utils/studyBackground': require('../src/utils/studyBackground.js'),
    '../components/StudyBackground': { StudyBackdrop: 'StudyBackdrop' },
    '../components/snow/SnowScene': { default: 'SnowScene' },
    '../context/StudyBackgroundContext': { StudyBackgroundContext },
    'react-native': {
      View: 'View', TouchableOpacity: 'Button', Platform: { OS: platform },
      StyleSheet: { create: value => value }, PanResponder: { create: handlers => ({ panHandlers: { onMoveShouldSetResponder: handlers.onMoveShouldSetPanResponder } }) },
    },
    'phosphor-react-native': {},
    'react-native-safe-area-context': { useSafeAreaInsets: () => environment.insets },
    'react-native-reanimated': {
      __esModule: true, default: { View: 'AnimatedView' },
      useSharedValue: initial => React.useRef({ value: initial }).current,
      useAnimatedStyle: callback => callback(), interpolate: () => 0,
      Extrapolation: { CLAMP: 'clamp' },
      Easing: { bezier: () => value => value },
      cancelAnimation() {},
      runOnJS: callback => callback,
      useAnimatedReaction() {},
      withTiming: value => {
        animations.push(value);
        return value;
      },
    },
    '../config/storeEdition.cjs': { orbitEnabled },
    '../config/scheduleRecognition': { taskAssistantEnabled: assistant },
    '../../functions/src/livePermissions.cjs': require('../functions/src/livePermissions.cjs'),
    '../context/AppDialogContext': { useAppDialog: () => ({ choose }) },
    '../config/themes': { __esModule: true, default: { getColors: () => environment.colors } },
    '../context/ScheduleProvider': {
      useScheduleData: () => data, useScheduleLayout: () => ({ tabBarHeight: 80, setTabBarHeight: height => tabBarHeights.push(height) }),
    },
    '../context/NotificationDrawerContext': { NotificationDrawerProvider: 'Drawer' },
    '../context/TaskScheduleFilterContext': {
      TaskScheduleFilterProvider: ({ children }) => children,
      useTaskScheduleFilter: () => environment,
    },
    '../context/ScheduleDateContext': { ScheduleDateProvider: ({ children }) => children },
    '../components/ui/MorphingLoader': 'Loader', './PlanItTabBar': 'Bar', './PlanItSidebar': 'Sidebar',
    '../components/ui/MenuItem': { formatBadge },
    '../components/ui/Popover': 'Popover',
    '../components/ErrorBoundary': { ScreenErrorBoundary: 'ScreenErrorBoundary' }, '../components/DeferredWindow': 'DeferredWindow',
    '../components/ui/FocusReveal': { __esModule: true, default: 'FocusReveal', supportsFocusBlur: () => focusBlur },
    '../hooks/useNavigationPlacement': { __esModule: true, default: () => environment.placement },
    '../hooks/useWindowClass': { __esModule: true, default: () => ({ width: 360, supportsWideLayout: environment.placement !== 'bottom', windowClass: environment.windowClass }) },
    './navigationMetrics': loadNavigationMetrics(platform),
    './tabSceneTransition': tabSceneTransition,
    '../config/layoutMetrics': layoutMetrics,
    '../utils/i18n': { t: key => key }, '../utils/haptics': { triggerHaptic() {} },
    '../utils/displayCornerRadius': { getDisplayCornerRadius: () => null },
    '../services/appIconService': { supportsAppIcons },
    '../pages/Schedule/Schedule': 'Schedule',
    '../pages/Assistant/Assistant': { default: 'Assistant' },
    '../services/assistantDictation': { watchAssistantTab: (index, callback) => {
      environment.watch?.(index, callback);
    } },
    '../pages/Settings/SettingsLayer': { default: 'SettingsLayer' },
    '../pages/Settings/components/preferences/LanguageSettings': { default: 'LanguageSettings' },
    '../pages/Settings/components/preferences/NavigationSettings': { default: 'NavigationSettings' },
    '../pages/Settings/components/preferences/GeneralSettings': { default: 'GeneralSettings' },
    '../hooks/useGuestSignIn': () => async () => {},
    '../layouts/SettingsPresentationContext': require('../src/layouts/SettingsPresentationContext.js'),
    '../pages/Schedule/components/NotificationInboxPanel': { __esModule: true, default: Inbox },
    '../hooks/useReducedMotionPreference': { __esModule: true, default: () => environment.reduceMotion },
    '../hooks/useReduceTransparencyPreference': { __esModule: true, default: () => false },
  };
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.require = name => {
    assert.ok(name in mocks, name);
    if (name === '../pages/Schedule/components/NotificationInboxPanel') inboxImports++;
    return mocks[name];
  };
  loaded._compile(babel.transformFileSync(filename, {
    configFile: false, babelrc: false,
    plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
  }).code, filename);
  const element = () => React.createElement(loaded.exports.default, {
    screenProps: { assistantPending: environment.assistantPending }, onNotificationsPopoverVisibilityChange, starting: environment.starting,
  });
  let tabs;
  await act(async () => { tabs = create(element()); });
  t.after(async () => act(async () => tabs.unmount()));
  return {
    tabs, choose, data,
    popoverVisibilityChanges,
    animations,
    tabBarHeights,
    inboxCounts: () => ({ imports: inboxImports, mounts: inboxMounts }),
    async update(next) {
      Object.assign(environment, next);
      data.accentPreview = environment.accentPreview;
      data.global.navigationStyle = environment.navigationStyle;
      data.global.navigationLabels = environment.labels;
      data.global.navigationAnimations = environment.navigationAnimations;
      await act(async () => tabs.update(element()));
    },
  };
}

test('widget and schedule entry defer the inbox until first use and retain it across drawer closes', async t => {
  const { tabs, inboxCounts } = await mountNavigator(t);
  const drawer = () => tabs.root.findByType('Drawer').props.value;
  const responders = () => tabs.root.findAllByType('View').filter(view => view.props.onMoveShouldSetResponder);
  assert.deepEqual(inboxCounts(), { imports: 0, mounts: 0 });
  assert.equal(tabs.root.findAllByType('Inbox').length, 0);
  assert.equal(responders().length, 0);
  await act(async () => drawer().openNotifications());
  const identity = tabs.root.findByType('Inbox').props.identity;
  assert.equal(inboxCounts().mounts, 1);
  assert.ok(inboxCounts().imports > 0);
  assert.equal(responders().length, 1);
  await act(async () => drawer().closeNotifications());
  assert.equal(tabs.root.findByType('Inbox').props.identity, identity, 'closing animation retains its content');
  assert.equal(responders().length, 0, 'hidden content must not intercept schedule gestures');
  await act(async () => drawer().openNotifications());
  assert.equal(tabs.root.findByType('Inbox').props.identity, identity, 'reopening preserves scroll and expanded notification state');
  assert.equal(inboxCounts().mounts, 1);
});

test('the iOS drawer keeps the glass header outside the fading and blurred list', async t => {
  const { tabs, update } = await mountNavigator(t, 'ios');
  const drawer = tabs.root.findByType('Drawer').props.value;
  await act(async () => drawer.openNotifications());
  for (const progress of [0.25, 1]) {
    drawer.drawerProgress.value = progress;
    await update({});
    const layer = tabs.root.findByType('Drawer').findAllByType('AnimatedView').find(view => view.findAllByType('Inbox').length);
    const style = Object.assign({}, ...layer.props.style);
    assert.equal(style.opacity, undefined);
    assert.equal(style.filter, undefined);
    assert.equal(style.transform, undefined, 'the inbox must reach the screen edges during the slide');
    const { listMotionStyle } = layer.findByType('Inbox').props;
    assert.equal(listMotionStyle.filter.length, progress === 1 ? 0 : 1);
  }
});

test('the iOS drawer blurs the whole inbox under one cover instead of filtering its list', async t => {
  const { tabs, update } = await mountNavigator(t, 'ios', { focusBlur: true });
  const drawer = tabs.root.findByType('Drawer').props.value;
  assert.equal(tabs.root.findAllByType('FocusReveal').length, 0);
  await act(async () => drawer.openNotifications());
  drawer.drawerProgress.value = 0.5;
  await update({});
  const cover = tabs.root.findByType('FocusReveal');
  assert.equal(cover.props.blurs, true);
  assert.equal(cover.props.progress, drawer.drawerProgress);
  assert.deepEqual(tabs.root.findByType('Inbox').props.listMotionStyle.filter, []);
});

test('focusing Settings closes the notification drawer and its sidebar popover', async t => {
  const { tabs, update } = await mountNavigator(t, 'web');
  const drawer = () => tabs.root.findByType('Drawer').props.value;
  const navigator = () => tabs.root.findByType('Tabs').props;
  const openSettings = () => navigator().screenListeners({ route: { name: 'SettingsTab' } }).focus();
  await act(async () => drawer().openNotifications());
  assert.equal(drawer().isNotificationsOpen, true);
  await act(async () => openSettings());
  assert.equal(drawer().isNotificationsOpen, false);
  await update({ placement: 'sidebar', windowClass: 'large' });
  const sidebar = navigator().tabBar({ state: { routes: [], index: 0 }, descriptors: {}, navigation: {} });
  await act(async () => sidebar.props.onOpenNotifications());
  assert.equal(tabs.root.findByType('Popover').props.visible, true);
  await act(async () => openSettings());
  assert.equal(tabs.root.findByType('Popover').props.visible, false);
});

test('notification drawer animates without sending a popover event that would hide the banner', async t => {
  const { tabs, popoverVisibilityChanges, animations } = await mountNavigator(t);
  const drawer = () => tabs.root.findByType('Drawer').props.value;
  await act(async () => drawer().openNotifications());
  await act(async () => drawer().closeNotifications());
  await act(async () => drawer().openNotifications());
  await act(async () => drawer().closeNotifications());
  assert.deepEqual(animations, [1, 0, 1, 0]);
  assert.deepEqual(popoverVisibilityChanges, []);
});

// Tab options depend on the navigation state (the settings dialog hides the tabs it does not sit on).
const tabOptions = (navigator, name = 'ScheduleTab') => navigator.props.screenOptions({
  route: { name },
  navigation: { getState: () => ({ index: 0, routes: [{ key: 'schedule', name: 'ScheduleTab' }], history: [] }) },
});

test('the iOS fallback for native tabs keeps a floating bar when glass is disabled', async t => {
  const { tree } = await mountBar(t, 'ios', 'liquidGlass');
  const surface = tree.root.findByType('AppGlass');
  const style = Object.assign({}, ...surface.props.style);
  assert.equal(surface.props.borderRadius, 29);
  const root = Object.assign({}, ...surface.parent.props.style);
  assert.equal(root.paddingBottom, 30);
  assert.equal(root.flexDirection, 'row');
  const plus = tree.root.findByType('IconButton');
  assert.ok(plus.parent === surface.parent);
  assert.equal(plus.props.size, style.height);
  assert.equal(plus.props.variant, 'glass');
  assert.equal(style.height, 58);
});

test('four tabs fit beside the create button with hidden labels and hide together for the keyboard', async t => {
  const { tree, keyboard, calls } = await mountBar(t, 'android', 'floating', { width: 320, labels: false, assistant: true });
  const plus = () => tree.root.findByType('IconButton');
  const buttons = tree.root.findAllByType('Pressable');
  assert.equal(buttons.length, 4);
  assert.equal(tree.root.findAllByType('Text').length, 0);
  assert.equal(buttons[2].props.accessibilityLabel, 'AssistantTab');
  assert.equal(buttons[2].props.delayLongPress, 350);
  assert.equal(plus().props.size, 52);
  assert.equal(plus().props.accessibilityLabel, 'Add');
  const root = Object.assign({}, ...plus().parent.props.style);
  const padding = loadNavigationMetrics('android').NAVIGATION_METRICS.floating.rowPaddingHorizontal;
  const available = 320 - root.paddingLeft - root.paddingRight - root.gap - plus().props.size - padding * 2;
  assert.ok(available >= 4 * 44);
  for (const tab of buttons) assert.equal(tab.props.style.minWidth, 0);
  plus().props.onPress();
  assert.deepEqual(calls, [['create']]);
  await act(async () => keyboard.keyboardDidShow());
  assert.equal(tree.toJSON(), null);
  await act(async () => keyboard.keyboardDidHide());
  assert.equal(plus().props.size, 52);
});

for (const style of ['classic', 'dot']) {
  test(`the ${style} bar gives the action a middle slot as wide as a tab, above the system inset`, async t => {
    for (const assistant of [true, false]) {
      const { tree, calls } = await mountBar(t, 'android', style, { width: 320, assistant });
      const plus = tree.root.findByType('IconButton');
      const slot = plus.parent;
      const row = slot.parent;
      assert.equal(row.children.length, assistant ? 5 : 4);
      assert.equal(row.children.indexOf(slot), 2);
      assert.equal(slot.props.style, tree.root.findAllByType('Pressable')[0].props.style);
      const button = Object.assign({}, ...plus.props.style.filter(Boolean));
      const { rowPaddingHorizontal, heightIconsOnly } = loadNavigationMetrics('android').NAVIGATION_METRICS[style];
      assert.ok(button.width < (320 - rowPaddingHorizontal * 2) / row.children.length);
      assert.ok(plus.props.size < heightIconsOnly);
      const clipStyle = Object.assign({}, ...row.parent.props.style.flat().filter(Boolean));
      assert.equal(clipStyle.paddingBottom, 20);
      plus.props.onPress();
      assert.deepEqual(calls, [['create']]);
    }
  });
}

test('native iOS keeps the detached create button with AI and routes each action without selecting it', async t => {
  const { tabs, update, choose } = await mountNavigator(t, 'ios');
  await update({ navigationStyle: 'liquidGlass' });
  const createTab = () => tabs.root.findAllByType('NativeTab').find(tab => tab.props.name === 'CreateTab');
  assert.deepEqual(tabs.root.findAllByType('NativeTab').map(node => node.props.name),
    ['ScheduleTab', 'TasksTab', 'AssistantTab', 'SettingsTab', 'CreateTab']);
  assert.equal(createTab().props.options.tabBarSystemItem, 'search');
  assert.equal(createTab().props.options.tabBarRole, 'prominent');
  assert.equal(createTab().props.options.tabBarSelectionEnabled, false);
  assert.deepEqual(createTab().props.options.tabBarIcon({ focused: false }), { type: 'sfSymbol', name: 'plus' });

  const press = async (current) => {
    const calls = [];
    const routes = tabs.root.findAllByType('NativeTab').map(tab => tab.props);
    await createTab().props.listeners({ navigation: {
      getState: () => ({ routes, index: routes.findIndex(route => route.name === current) }),
      navigate: (name, params) => calls.push([name, typeof params.createRequest]),
    } }).tabPress();
    return calls;
  };
  assert.deepEqual(await press('ScheduleTab'), [['ScheduleTab', 'number']]);
  assert.deepEqual(await press('TasksTab'), [['TasksTab', 'number']]);
  assert.deepEqual(await press('AssistantTab'), [['AssistantTab', 'number']]);
  assert.equal(choose.mock.callCount(), 0);
  assert.deepEqual(await press('SettingsTab'), [], 'cancelling the choice cannot open an editor');
  choose.mock.mockImplementation(async ({ options }) => options[1].value);
  assert.deepEqual(await press('SettingsTab'), [['TasksTab', 'number']]);
  choose.mock.mockImplementation(async ({ options }) => {
    assert.deepEqual(options[2], { label: 'task_assistant.new_ai_chat', value: 'AssistantTab' });
    return options[2].value;
  });
  assert.deepEqual(await press('SettingsTab'), [['AssistantTab', 'number']]);
  await update({ accentPreview: 'red' });
  assert.deepEqual(await press('SettingsTab'), []);
  assert.equal(choose.mock.callCount(), 3);
});

test('the schedule create button opens a private task on the subscription when class creation is unavailable', async t => {
  const { tabs, data, update } = await mountNavigator(t, 'android');
  const state = { routes: [{ name: 'ScheduleTab' }], index: 0 };
  const navigate = t.mock.fn();
  const bar = () => tabs.root.findByType('Tabs').props.tabBar({ state, navigation: { navigate, getState: () => state } }).props;
  data.schedule = { id: 'group', liveCode: 'LIVE', version: 1, editAccess: 'editor', editPermissions: ['changeTime'] };
  await update({});
  assert.equal(bar().createLabel, 'tasks.add_task');
  await bar().onCreate();
  const [tab, { createTaskIntent }] = navigate.mock.calls[0].arguments;
  assert.equal(tab, 'TasksTab');
  assert.equal(createTaskIntent.scheduleId, 'group');
  assert.equal(typeof createTaskIntent.requestId, 'number');
  data.schedule = { ...data.schedule, editPermissions: ['addClass'] };
  await update({});
  assert.equal(bar().createLabel, 'schedule.lesson_editor.new_lesson');
});

test('custom bars offer the same creation flow, including the active screen’s accessible label', async t => {
  const { tabs, choose, update } = await mountNavigator(t, 'android');
  const routes = tabs.root.findAllByType('Tab').map(tab => tab.props);
  const navigate = t.mock.fn();
  const bar = index => {
    const state = { routes, index };
    return tabs.root.findByType('Tabs').props.tabBar({ state, navigation: { navigate, getState: () => state } }).props;
  };
  assert.equal(bar(0).createLabel, 'schedule.lesson_editor.new_lesson');
  assert.equal(bar(1).createLabel, 'tasks.add_task');
  assert.equal(bar(2).createLabel, 'task_assistant.new_chat');
  await bar(0).onCreate();
  await bar(1).onCreate();
  await bar(2).onCreate();
  assert.equal(choose.mock.callCount(), 0);
  choose.mock.mockImplementation(async ({ options }) => options[0].value);
  await bar(3).onCreate();
  assert.deepEqual(navigate.mock.calls.map(({ arguments: [name, params] }) => [name, typeof params.createRequest]),
    [['ScheduleTab', 'number'], ['TasksTab', 'number'], ['AssistantTab', 'number'], ['ScheduleTab', 'number']]);
  const params = { fromTasks: true, scheduleId: 'studio' };
  routes[3] = { ...routes[3], state: { index: 1, routes: [{ name: 'Premium' }, { name: 'TaskAssistant', params }] } };
  assert.equal(bar(3).createLabel, 'task_assistant.new_chat');
  await bar(3).onCreate();
  const [tab, action] = navigate.mock.calls.at(-1).arguments;
  assert.equal(tab, 'SettingsTab');
  assert.equal(action.screen, 'TaskAssistant');
  assert.equal(typeof action.params.createRequest, 'number');
  assert.deepEqual(action.params, { ...params, createRequest: action.params.createRequest });
  assert.equal(choose.mock.callCount(), 1);
  await update({ accentPreview: 'red' });
  assert.equal(bar(3).onCreate, undefined);
});

test('native AI lets iOS select the tab once and uses the global schedule despite pending results or task filters', async t => {
  const { tabs, update } = await mountNavigator(t, 'ios');
  await update({ navigationStyle: 'liquidGlass', assistantPending: { studio: 105 }, activeScheduleId: 'school', selectedIds: ['club'] });
  const ai = () => tabs.root.findAllByType('NativeTab').find(tab => tab.props.name === 'AssistantTab').props;
  assert.deepEqual(ai().options.tabBarIcon({ focused: true }), { type: 'sfSymbol', name: 'sparkles' });
  assert.equal(ai().options.tabBarBadge, '99+');
  assert.equal(ai().options.tabBarSelectionEnabled, true);
  assert.equal(ai().options.bottomAccessory, undefined, 'UIKit would fade the accessory in on a tab switch');
  assert.equal(tabs.root.findByProps({ name: 'SettingsTab' }).props.options.bottomAccessory, undefined);
  const route = { name: 'AssistantTab', params: { scheduleId: 'widget' } };
  const navigation = { isFocused: () => false, navigate: t.mock.fn() };
  const listeners = () => ai().listeners({ navigation, route });
  const press = () => act(async () => listeners().tabPress({ data: { origin: 'native' } }));
  const entry = (current = route) => ai().children({ navigation, route: current }).props.tabParams;
  const focus = name => act(async () => tabs.root.findByType('NativeTabs').props.screenListeners({ route: { name } }).focus());
  await press();
  await focus('AssistantTab');
  assert.deepEqual(entry(), { scheduleId: undefined });
  assert.deepEqual(ai().children({ navigation, route }).props.assistantPending, { studio: 105 });
  await update({ assistantPending: {} });
  navigation.isFocused = () => true;
  await press();
  assert.equal(entry().scheduleId, undefined, 'a repeated tap keeps the open chat');
  const createChat = t.mock.fn();
  await tabs.root.findByProps({ name: 'CreateTab' }).props.listeners({ navigation: {
    getState: () => ({ index: 0, routes: [route] }), navigate: createChat,
  } }).tabPress();
  const [target, params] = createChat.mock.calls[0].arguments;
  assert.equal(target, 'AssistantTab');
  assert.equal(params.scheduleId, undefined);
  assert.equal(typeof params.createRequest, 'number');
  assert.equal(entry({ ...route, params: { scheduleId: 'office' } }), null, 'a new link overrides the tap while AI is open');

  await act(async () => listeners().blur());
  assert.equal(entry(), null, 'a link can supply its own schedule after leaving AI');
  navigation.isFocused = () => false;
  await focus('TasksTab');
  await press();
  assert.equal(entry().scheduleId, undefined, 'task filters cannot redirect the assistant');
  await act(async () => listeners().blur());
  await focus('ScheduleTab');
  await press();
  assert.deepEqual(entry(), { scheduleId: undefined }, 'a regular tap ignores stale widget params');
  await act(async () => listeners().blur());
  route.params = undefined;
  await press();
  assert.equal(entry(), null, 'a plain tap on the current schedule needs no override');
  await update({ labels: false, assistantPending: {}, accentPreview: 'red' });
  assert.equal(ai().options.tabBarBadge, undefined);
  assert.equal(ai().options.tabBarSelectionEnabled, false);
  assert.ok(tabs.root.findAllByType('NativeTab').every(tab => tab.props.options.tabBarLabel === ''));
  await press();
  assert.equal(entry(), null);
  assert.equal(navigation.navigate.mock.callCount(), 0);
});

test('holding the native glass AI tab targets the open chat and never a stale widget schedule', async t => {
  const { tabs, update } = await mountNavigator(t, 'ios');
  const watch = t.mock.fn();
  await update({ watch, navigationStyle: 'liquidGlass', assistantPending: { studio: 1 } });
  const route = { key: 'ai', name: 'AssistantTab', params: { scheduleId: 'widget' } };
  const navigation = { navigate: t.mock.fn(), isFocused: () => false };
  const listeners = () => tabs.root.findByProps({ name: 'AssistantTab' }).props.listeners({ navigation, route });
  const emit = event => {
    assert.deepEqual(event, { type: 'tabLongPress', target: 'ai' });
    listeners().tabLongPress();
  };
  const { layout } = tabs.root.findByType('NativeTabs').props;
  let wrapper;
  await act(async () => {
    wrapper = create(layout({ navigation: { emit }, state: { routes: [{}, {}, route, {}] }, children: 'tabs' }));
  });
  t.after(() => act(async () => wrapper.unmount()));
  const [index, hold] = watch.mock.calls[0].arguments;
  assert.equal(index, 2);
  hold();
  assert.equal(navigation.navigate.mock.calls[0].arguments[1].scheduleId, undefined);
  await act(async () => listeners().tabPress());
  navigation.isFocused = () => true;
  hold();
  const [name, params] = navigation.navigate.mock.calls[1].arguments;
  assert.equal(name, 'AssistantTab');
  assert.equal(params.scheduleId, undefined);
  assert.equal(typeof params.voiceRequest, 'number');
  route.params = { scheduleId: 'office' };
  hold();
  assert.equal(navigation.navigate.mock.calls[2].arguments[1].scheduleId, 'office', 'an explicit chat stays active');
  await update({ accentPreview: 'red' });
  hold();
  assert.equal(navigation.navigate.mock.callCount(), 3);
});

test('without AI the native bar retains three destinations and the create action', async t => {
  const { tabs, update, choose } = await mountNavigator(t, 'ios', { assistant: false });
  await update({ navigationStyle: 'liquidGlass' });
  assert.deepEqual(tabs.root.findAllByType('NativeTab').map(node => node.props.name),
    ['ScheduleTab', 'TasksTab', 'SettingsTab', 'CreateTab']);
  await tabs.root.findByProps({ name: 'CreateTab' }).props.listeners({ navigation: {
    getState: () => ({ index: 0, routes: [{ name: 'SettingsTab' }] }),
  } }).tabPress();
  assert.deepEqual(choose.mock.calls[0].arguments[0].options.map(option => option.value), ['ScheduleTab', 'TasksTab']);
});

test('native iOS prepares pending tasks in the background only once saved filters are ready', async t => {
  const { tabs, update } = await mountNavigator(t, 'ios');
  await update({ navigationStyle: 'liquidGlass' });
  const taskTab = () => tabs.root.findAllByType('NativeTab').find(tab => tab.props.name === 'TasksTab');
  assert.equal(taskTab().props.options.lazy, true);
  await update({ isPreferencesLoaded: true });
  assert.equal(taskTab().props.options.lazy, false);
  await update({ pendingTaskCount: 0 });
  assert.equal(taskTab().props.options.lazy, true);
  assert.equal(tabs.root.findByType('NativeTabs').props.screenOptions.lazy, true);
  assert.ok('tabBarBadgeStyle' in tabs.root.findByType('NativeTabs').props.screenOptions, 'badge colour must not depend on the selected tab');
  assert.equal(taskTab().props.options.tabBarBadgeStyle, undefined);
});

test('the app icon picker is restricted to supported native launchers', async t => {
  for (const [platform, placement] of [
    ['web', 'bottom'], ['web', 'rail'], ['web', 'sidebar'], ['ios', 'sidebar'], ['android', 'bottom'],
  ]) {
    const { tabs } = await mountNavigator(t, platform, { placement, supportsAppIcons: true });
    const Settings = tabs.root.findByProps({ name: 'SettingsTab' }).props.component;
    let settings;
    await act(async () => { settings = create(React.createElement(Settings)); });
    t.after(async () => act(async () => settings.unmount()));
    const screens = settings.root.findAllByProps({ name: 'AppIcon' });
    assert.equal(screens.length, platform === 'web' ? 0 : 1, `${platform} ${placement}`);
    if (platform !== 'web') assert.equal(typeof screens[0].props.getComponent, 'function');
  }
});

test('language and navigation links show the full General page when the window widens', async t => {
  const { tabs, update } = await mountNavigator(t, 'web');
  const Settings = tabs.root.findByProps({ name: 'SettingsTab' }).props.component;
  let settings;
  await act(async () => { settings = create(React.createElement(Settings)); });
  t.after(async () => act(async () => settings.unmount()));
  const page = name => settings.root.findByProps({ name }).props.getComponent();
  for (const placement of ['bottom', 'rail', 'sidebar', 'bottom']) {
    await update({ placement });
    await act(async () => settings.update(React.createElement(Settings)));
    assert.equal(page('Language'), placement === 'bottom' ? 'LanguageSettings' : page('General'));
    assert.equal(page('Navigation'), placement === 'bottom' ? 'NavigationSettings' : page('General'));
  }
});

test('hidden tabs detach without freezing while settings screens stay live under pushed pages', async t => {
  const { tabs } = await mountNavigator(t);
  const navigator = tabs.root.findByType('Tabs');
  assert.equal(navigator.props.detachInactiveScreens, true);
  assert.equal(tabOptions(navigator).freezeOnBlur, false);
  assert.equal(transitionOf(tabOptions(navigator)), 'bottom bar');
  const Settings = tabs.root.findAllByType('Tab').find(tab => tab.props.name === 'SettingsTab').props.component;
  let settings;
  await act(async () => { settings = create(React.createElement(Settings)); });
  t.after(async () => act(async () => settings.unmount()));
  assert.equal(settings.root.findByType('Stack').props.screenOptions.freezeOnBlur, false);
  assert.equal(settings.root.findAllByProps({ name: 'AppIcon' }).length, 0, 'unsupported Android clients hide the launcher picker');
});

test('Android keeps system navigation covered outside the transformed shell as insets and themes change', async t => {
  const { tabs, update } = await mountNavigator(t);
  const flattenStyle = styles => Object.assign({}, ...styles.flat(Infinity).filter(Boolean));
  for (const bottom of [48, 24, 16.5, 0, 48]) {
    await update({ insets: { top: 24, bottom, left: 0, right: 0 } });
    const background = tabs.root.findByProps({ testID: 'system-navigation-background' });
    const style = flattenStyle(background.props.style);
    assert.equal(style.height, bottom);
    assert.equal(style.bottom, 0);
    assert.equal(style.left, 0);
    assert.equal(style.right, 0);
    assert.equal(style.backgroundColor, '#222');
    assert.equal(background.props.pointerEvents, 'none');
    const shell = background.parent.findAllByType('AnimatedView')[0];
    assert.equal(shell.parent, background.parent, 'the system bar is a sibling of the animated shell');
    assert.ok(style.zIndex > flattenStyle(shell.props.style).zIndex);
  }
  await update({ colors: { backgroundColor: '#f2f4f7', backgroundColorTabNavigator: '#fff' } });
  assert.equal(flattenStyle(tabs.root.findByProps({ testID: 'system-navigation-background' }).props.style).backgroundColor, '#fff');
  await update({ colors: { backgroundColor: '#000', backgroundColorTabNavigator: '#000' } });
  assert.equal(flattenStyle(tabs.root.findByProps({ testID: 'system-navigation-background' }).props.style).backgroundColor, '#000');
});

test('large-screen devices get a rail from the medium class and a sidebar from large; phones keep the bottom bar', () => {
  const { getNavigationPlacement } = loadNavigationMetrics('web');
  const classes = ['compact', 'medium', 'expanded', 'large', 'xlarge'];
  assert.deepEqual(classes.map(windowClass => getNavigationPlacement(windowClass, true)), ['bottom', 'rail', 'rail', 'sidebar', 'sidebar']);
  assert.equal(getNavigationPlacement('large', true, 'collapsed'), 'rail');
  assert.equal(getNavigationPlacement('medium', true, 'expanded'), 'sidebar');
  assert.equal(getNavigationPlacement('compact', true, 'expanded'), 'bottom');
  assert.equal(getNavigationPlacement('large', false, 'expanded'), 'bottom', 'a phone turned sideways keeps its bottom bar');
  assert.deepEqual(classes.map(windowClass => getNavigationPlacement(windowClass, false)), classes.map(() => 'bottom'));
});

test('browser Back can return from a planning tool to Tasks even with the bottom bar', async t => {
  const web = await mountNavigator(t, 'web', { placement: 'bottom' });
  const android = await mountNavigator(t, 'android', { placement: 'bottom' });
  assert.equal(web.tabs.root.findByType('Tabs').props.backBehavior, 'history');
  assert.equal(android.tabs.root.findByType('Tabs').props.backBehavior, 'firstRoute');
});

test('wide windows open settings as a dialog over the tab it was opened from', async t => {
  const { tabs, update } = await mountNavigator(t, 'web', { placement: 'sidebar' });
  const navigator = () => tabs.root.findByType('Tabs');
  const routes = [{ key: 's', name: 'ScheduleTab' }, { key: 't', name: 'TasksTab' }, { key: 'x', name: 'SettingsTab' }];
  const state = { index: 2, routes, history: ['s', 't', 'x'].map(key => ({ type: 'route', key })) };
  const options = name => navigator().props.screenOptions({ route: { name }, navigation: { getState: () => state } });
  const sidebar = () => navigator().props.tabBar({ state, descriptors: {}, navigation: {} });
  const background = () => navigator().props.layout({ state, children: null });
  assert.deepEqual(options('SettingsTab').sceneStyle, { backgroundColor: 'transparent' });
  assert.equal(options('TasksTab').sceneStyle, undefined);
  assert.equal(options('TasksTab').lazy, false, 'the tab behind renders even when a link opened settings first');
  assert.deepEqual(options('ScheduleTab').sceneStyle, { display: 'none' });
  assert.equal(sidebar().props.hidden, false);
  assert.equal(sidebar().props.covered, true);
  assert.equal(background().props.inert, true, 'the backdrop tabs cannot receive web focus or pointer input');

  await update({ placement: 'rail', windowClass: 'medium' });
  assert.equal(options('TasksTab').sceneStyle, undefined, 'narrower windows keep the full-screen settings');
  assert.equal(options('TasksTab').lazy, true);
  assert.equal(sidebar().props.hidden, true);
  assert.equal(background().props.inert, false, 'full-screen settings stay interactive');
});

test('tabs transition along their bar, except around the settings dialog that keeps a tab visible behind it', async t => {
  const { tabs, update } = await mountNavigator(t, 'web', { placement: 'sidebar' });
  const navigator = () => tabs.root.findByType('Tabs');
  const routes = [{ key: 's', name: 'ScheduleTab' }, { key: 't', name: 'TasksTab' }, { key: 'x', name: 'SettingsTab' }];
  const stateAt = index => ({ index, routes, history: [] });
  const animation = (index, name = 'ScheduleTab') => transitionOf(navigator().props.screenOptions({ route: { name }, navigation: { getState: () => stateAt(index) } }));
  const focus = name => navigator().props.screenListeners({ route: { name } }).focus();
  assert.equal(animation(0), 'sidebar');
  assert.equal(animation(1, 'TasksTab'), 'sidebar');
  assert.equal(animation(2, 'ScheduleTab'), 'none', 'the tab behind the open dialog is never faded out');
  assert.equal(animation(2, 'SettingsTab'), 'none');
  focus('SettingsTab');
  assert.equal(animation(0), 'none', 'closing the dialog returns to that tab without a fade from blank');
  focus('ScheduleTab');
  assert.equal(animation(1, 'TasksTab'), 'sidebar');
  await update({ reduceMotion: true });
  assert.equal(animation(1, 'TasksTab'), 'none');
  await update({ reduceMotion: false, placement: 'bottom', windowClass: 'compact' });
  assert.equal(animation(1, 'TasksTab'), 'bottom bar', 'phones move between tabs too');
  await update({ navigationAnimations: false });
  assert.equal(animation(1, 'TasksTab'), 'none', 'turning navigation animations off switches tabs at once');
});

test('the tab transition covers the leaving tab before it fades and moves along the bar', () => {
  const interpolations = transition => {
    const configs = [];
    const progress = { interpolate: config => { configs.push(config); return config; } };
    const { sceneStyle } = transition.sceneStyleInterpolator({ current: { progress } });
    return { sceneStyle, at: (config, value) => {
      const { inputRange, outputRange } = config;
      const index = inputRange.findIndex((input, position) => value <= inputRange[position + 1] || position === inputRange.length - 2);
      const ratio = (value - inputRange[index]) / (inputRange[index + 1] - inputRange[index]);
      return outputRange[index] + ratio * (outputRange[index + 1] - outputRange[index]);
    } };
  };
  const { sceneStyle, at } = interpolations(tabSceneTransition.BOTTOM_BAR_TAB_TRANSITION);
  // Progress runs from ±1 to 0 for the entering tab and from 0 to ∓1 for the leaving one; the entering tab is drawn on top.
  for (const step of [0, 0.25, 0.5, 0.75, 1]) {
    const entering = at(sceneStyle.opacity, 1 - step);
    const leaving = at(sceneStyle.opacity, -step);
    assert.ok(entering === 1 || leaving === 1, `the background never shows through at ${step}`);
  }
  assert.equal(at(sceneStyle.opacity, 1), 0);
  assert.equal(at(sceneStyle.opacity, 0), 1);
  assert.ok(Object.hasOwn(sceneStyle.transform[0], 'translateX'));
  assert.ok(Object.hasOwn(interpolations(tabSceneTransition.SIDEBAR_TAB_TRANSITION).sceneStyle.transform[0], 'translateY'));
  assert.equal(tabSceneTransition.BOTTOM_BAR_TAB_TRANSITION.transitionSpec.animation, 'timing');
});

test('one snowfall spans the main tabs and stays behind the desktop settings dialog', async t => {
  for (const platform of ['ios', 'android', 'web']) {
    const placement = platform === 'web' ? 'sidebar' : 'bottom';
    const { tabs, update } = await mountNavigator(t, platform, { placement });
    if (platform === 'ios') await update({ navigationStyle: 'liquidGlass' });
    const scene = tabs.root.findByType('SnowScene');
    await update({ starting: true });
    assert.equal(scene.props.reduceMotion, platform === 'web');
    await update({ starting: false });
    assert.equal(scene.props.reduceMotion, false);
    const navigator = scene.findByType(platform === 'ios' ? 'NativeTabs' : 'Tabs');
    assert.equal(scene.props.tab, 'ScheduleTab');
    assert.deepEqual([scene.props.left, scene.props.bottom], placement === 'sidebar' ? [layoutMetrics.SIDEBAR_WIDTH, 0] : [0, 80]);
    for (const name of ['TasksTab', 'AssistantTab', 'SettingsTab', 'ScheduleTab']) {
      await act(async () => navigator.props.screenListeners({ route: { name } }).focus());
      assert.equal(tabs.root.findByType('SnowScene'), scene);
      assert.equal(scene.props.tab, name === 'SettingsTab' && placement === 'sidebar' ? 'AssistantTab' : name);
    }
  }
});

test('one Orbit landscape stays behind all four tabs and each tab can opt out', async t => {
  const themes = require('../src/config/themes.js').default;
  const screens = { ScheduleTab: 'schedule', TasksTab: 'tasks', AssistantTab: 'assistant', SettingsTab: 'settings' };
  const routes = Object.keys(screens).map(name => ({ name, key: name }));
  for (const platform of ['android', 'ios', 'web']) {
    const { tabs, data, update } = await mountNavigator(t, platform);
    data.global.theme = ['dark', 'dusk'];
    await update({ colors: themes.getColors(...data.global.theme), navigationStyle: 'liquidGlass' });
    const navigator = tabs.root.findByType(platform === 'ios' ? 'NativeTabs' : 'Tabs');
    const layer = tabs.root.findByType('StudyBackdrop');
    const layout = (route, children) => navigator.props.screenLayout({ route, children });
    const focus = route => act(async () => navigator.props.screenListeners({ route }).focus());
    assert.equal(tabs.root.findByType('NavigationTheme').props.value.colors.background, 'transparent');
    for (const [index, route] of routes.entries()) {
      await focus(route);
      assert.equal(tabs.root.findByType('StudyBackdrop'), layer);
      assert.deepEqual([layer.props.screen, layer.props.landscape], [screens[route.name], 'dusk']);
      assert.equal(layout(route).props.value, true);
      if (platform !== 'ios') {
        const options = navigator.props.screenOptions({ route, navigation: { getState: () => ({ index, routes }) } });
        assert.equal(transitionOf(options), 'bottom bar over photo');
      }
    }
    const settingsRoute = routes.at(-1);
    const Settings = tabs.root.findByProps({ name: settingsRoute.name }).props.component;
    const overview = () => layout(settingsRoute, React.createElement(Settings, { route: settingsRoute, navigation: {} }));
    let settings;
    await act(async () => { settings = create(overview()); });
    t.after(() => act(async () => settings.unmount()));
    assert.equal(settings.root.findByType('SettingsLayer').props.seeThrough, true);
    assert.equal(settings.root.findByProps({ name: 'SettingsOverview' }).props.options.contentStyle.backgroundColor, 'transparent');

    data.global.appearance = { screenBackgrounds: { settings: { source: 'none' }, assistant: { source: 'none' } } };
    await update({});
    await act(async () => settings.update(overview()));
    assert.equal(settings.root.findByType('SettingsLayer').props.seeThrough, false);
    assert.equal(settings.root.findByProps({ name: 'SettingsOverview' }).props.options, undefined);
    assert.deepEqual(routes.map(route => layout(route).props.value), [true, true, false, false]);
    await focus(routes[0]);
    data.global.theme = ['light', 'lagoon'];
    await update({ colors: themes.getColors(...data.global.theme) });
    assert.equal(tabs.root.findByType('StudyBackdrop'), layer);
    assert.deepEqual([layer.props.screen, layer.props.landscape], ['schedule', 'lagoon']);
    data.global.appearance = { screenBackgrounds: Object.fromEntries(Object.values(screens).map(name => [name, { source: 'none' }])) };
    await update({});
    assert.equal(tabs.root.findAllByType('StudyBackdrop').length, 0);
    assert.equal(tabs.root.findByType('NavigationTheme').props.value.colors.background, '#111');
  }
});

test('one background photo stays behind the tabs while only their interface switches', async t => {
  const { tabs, data, update } = await mountNavigator(t, 'web', { placement: 'sidebar' });
  const navigator = () => tabs.root.findByType('Tabs');
  const routes = [{ key: 's', name: 'ScheduleTab' }, { key: 't', name: 'TasksTab' }, { key: 'x', name: 'SettingsTab' }];
  const animation = (index, name) => transitionOf(navigator().props.screenOptions({ route: { name }, navigation: { getState: () => ({ index, routes, history: [] }) } }));
  const focus = name => act(async () => navigator().props.screenListeners({ route: { name } }).focus());
  const backdrop = () => tabs.root.findAllByType('StudyBackdrop')[0]?.props.screen;
  const sceneBackground = () => tabs.root.findByType('NavigationTheme').props.value.colors.background;
  assert.equal(backdrop(), undefined);
  assert.equal(sceneBackground(), '#111', 'without a photo the tabs keep their own background');
  assert.equal(animation(1, 'TasksTab'), 'sidebar');

  data.global.appearance = { background: 1, screenBackgrounds: { tasks: { source: 'none' } } };
  await update({});
  assert.equal(backdrop(), 'schedule');
  assert.equal(sceneBackground(), 'transparent', 'tabs let the shared photo through');
  assert.equal(animation(1, 'TasksTab'), 'sidebar over photo');
  const layer = tabs.root.findByType('StudyBackdrop');
  await focus('TasksTab');
  assert.equal(backdrop(), 'tasks');
  assert.equal(tabs.root.findByType('StudyBackdrop'), layer, 'switching tabs keeps the same photo layer');
  await focus('SettingsTab');
  assert.equal(backdrop(), 'tasks', 'the settings dialog leaves the photo of the tab behind it');
  await focus('ScheduleTab');
  assert.equal(backdrop(), 'schedule');
});

test('over a photo the leaving tab fades out before the next one fades in', () => {
  const at = ({ inputRange, outputRange }, value) => {
    const index = inputRange.findIndex((input, position) => value <= inputRange[position + 1] || position === inputRange.length - 2);
    const ratio = (value - inputRange[index]) / (inputRange[index + 1] - inputRange[index]);
    return outputRange[index] + ratio * (outputRange[index + 1] - outputRange[index]);
  };
  const progress = { interpolate: config => config };
  const { sceneStyle } = tabSceneTransition.BOTTOM_BAR_PHOTO_TAB_TRANSITION.sceneStyleInterpolator({ current: { progress } });
  for (const step of [0, 0.25, 0.5, 0.75, 1]) {
    const entering = at(sceneStyle.opacity, 1 - step);
    const leaving = at(sceneStyle.opacity, -step);
    assert.ok(entering === 0 || leaving === 0, `the two interfaces never overlap at ${step}`);
  }
  assert.equal(at(sceneStyle.opacity, 0), 1);
  assert.equal(at(sceneStyle.opacity, 1), 0);
  assert.ok(Object.hasOwn(sceneStyle.transform[0], 'translateX'));
  assert.ok(Object.hasOwn(tabSceneTransition.SIDEBAR_PHOTO_TAB_TRANSITION.sceneStyleInterpolator({ current: { progress } }).sceneStyle.transform[0], 'translateY'));
});

test('without a settings dialog, switching to and from the full-screen settings transitions too', async t => {
  const { tabs, update } = await mountNavigator(t, 'web', { placement: 'rail' });
  await update({ windowClass: 'medium' });
  const navigator = tabs.root.findByType('Tabs');
  const routes = [{ key: 's', name: 'ScheduleTab' }, { key: 'x', name: 'SettingsTab' }];
  const animation = (index, name) => navigator.props.screenOptions({ route: { name }, navigation: { getState: () => ({ index, routes, history: [] }) } });
  navigator.props.screenListeners({ route: { name: 'SettingsTab' } }).focus();
  assert.equal(transitionOf(animation(1, 'SettingsTab')), 'sidebar');
  assert.equal(transitionOf(animation(0, 'ScheduleTab')), 'sidebar');
});

test('side navigation replaces the bottom bar and opens notifications beside it instead of moving the app', async t => {
  const { tabs, update, tabBarHeights, popoverVisibilityChanges, inboxCounts } = await mountNavigator(t, 'web', { placement: 'sidebar' });
  const navigator = () => tabs.root.findByType('Tabs');
  const tabBar = () => navigator().props.tabBar({ state: { routes: [], index: 0 }, descriptors: {}, navigation: {} });
  assert.equal(tabOptions(navigator()).tabBarPosition, 'left');
  assert.equal(tabBar().type, 'Sidebar');
  assert.equal(tabBar().props.variant, 'sidebar');
  assert.equal(tabBarHeights.at(-1), 0, 'screens stop reserving space for a bottom bar');
  assert.equal(inboxCounts().imports, 0);

  await act(async () => tabBar().props.onOpenNotifications());
  const popover = tabs.root.findByType('Popover');
  assert.equal(popover.props.visible, true);
  assert.equal(popover.props.anchorRef, tabBar().props.notificationsAnchorRef);
  assert.equal(popover.findByType('Inbox').props.compact, true);
  assert.equal(tabs.root.findByType('Drawer').props.value.isNotificationsOpen, false, 'the drawer that moves the app stays closed');
  assert.deepEqual(popoverVisibilityChanges, [true]);

  await update({ placement: 'bottom' });
  assert.equal(tabOptions(navigator()).tabBarPosition, 'bottom');
  assert.equal(tabBar().type, 'Bar');
  assert.equal(tabs.root.findAllByType('Popover').length, 0);
  assert.deepEqual(popoverVisibilityChanges, [true, false], 'a popover left open closes when the layout changes');
});

for (const platform of ['ios', 'web']) {
  test(`${platform} retains its existing system navigation background`, async t => {
    const { tabs } = await mountNavigator(t, platform);
    assert.equal(tabs.root.findAllByProps({ testID: 'system-navigation-background' }).length, 0);
  });
}

test('iOS Free keeps the AI tab and account deletion but removes every Orbit route', async t => {
  for (const orbitEnabled of [false, true]) {
    const { tabs } = await mountNavigator(t, 'ios', { orbitEnabled });
    assert.ok(tabs.root.findAll(node => node.props.name === 'AssistantTab').length);
    const Settings = tabs.root.findAll(node => node.props.name === 'SettingsTab')[0].props.component;
    let settings;
    await act(async () => { settings = create(React.createElement(Settings, { route: {}, navigation: {} })); });
    const routes = settings.root.findAllByType('StackScreen').map(screen => screen.props.name);
    for (const name of ['AccountSettings', 'DeleteAccount', 'Theme']) assert.ok(routes.includes(name), name);
    for (const name of ['Premium', 'WeeklyPlanner', 'TaskAssistant', 'Administration']) {
      assert.equal(routes.includes(name), orbitEnabled, name);
    }
    await act(async () => settings.unmount());
  }
});

test('every tab and settings page has its own error screen', async t => {
  for (const platform of ['ios', 'android']) {
    const { tabs, update } = await mountNavigator(t, platform);
    await update({ navigationStyle: 'liquidGlass' });
    const navigator = tabs.root.findByType(platform === 'ios' ? 'NativeTabs' : 'Tabs');
    const boundary = layout => {
      let page;
      act(() => { page = create(layout); });
      return page.root.findByType('ScreenErrorBoundary').props;
    };
    const tab = boundary(navigator.props.screenLayout({ route: { name: 'TasksTab' }, children: 'page' }));
    assert.deepEqual([tab.name, tab.children], ['TasksTab', 'page']);
    const Settings = tabs.root.findAll(node => node.props.name === 'SettingsTab')[0].props.component;
    let settings;
    await act(async () => { settings = create(React.createElement(Settings, { route: {}, navigation: {} })); });
    const page = boundary(settings.root.findByType('Stack').props.screenLayout({ route: { name: 'Theme' }, children: 'page' }));
    assert.deepEqual([page.name, page.children], ['Theme', 'page']);
  }
});

test('the AI tab opens dictation only on a long press and targets the current schedule on entry', async t => {
  const { tabs } = await mountNavigator(t);
  const tab = tabs.root.findAllByType('Tab').find(node => node.props.name === 'AssistantTab').props;
  const calls = [];
  const route = { params: { scheduleId: 'widget' } };
  const navigation = { isFocused: () => false, navigate: (...args) => calls.push(args) };
  const listeners = tab.listeners({ route, navigation });
  assert.deepEqual(calls, []);
  listeners.tabLongPress();
  assert.equal(calls[0][0], 'AssistantTab');
  assert.equal(typeof calls[0][1].voiceRequest, 'number');
  assert.equal(calls[0][1].scheduleId, undefined);
  navigation.isFocused = () => true;
  listeners.tabLongPress();
  assert.equal(calls[1][1].scheduleId, 'widget');
});

test('AI passes pending results to chat while both tap and dictation follow the global schedule', async t => {
  const { tabs, update } = await mountNavigator(t);
  await update({ assistantPending: { studio: 2 }, activeScheduleId: 'school', selectedIds: ['evening', 'studio'] });
  const tab = tabs.root.findAllByType('Tab').find(node => node.props.name === 'AssistantTab').props;
  assert.equal(tab.options.tabBarBadge, 2);
  const navigation = { isFocused: () => false, navigate: t.mock.fn() };
  const route = { params: { scheduleId: 'widget', voiceRequest: 123, createRequest: 456 } };
  const actions = tab.listeners({ route, navigation });
  assert.deepEqual(tab.children({ route, navigation }).props.assistantPending, { studio: 2 });
  const event = { preventDefault: t.mock.fn() };
  actions.tabPress(event);
  assert.equal(event.preventDefault.mock.callCount(), 1);
  assert.deepEqual(navigation.navigate.mock.calls[0].arguments, ['AssistantTab', {}]);
  actions.tabLongPress();
  assert.equal(navigation.navigate.mock.calls[1].arguments[1].scheduleId, undefined);
  await act(async () => tabs.root.findByType('Tabs').props.screenListeners({ route: { name: 'TasksTab' } }).focus());
  actions.tabPress(event);
  actions.tabLongPress();
  assert.deepEqual(navigation.navigate.mock.calls[2].arguments, ['AssistantTab', {}]);
  assert.equal(navigation.navigate.mock.calls[3].arguments[1].scheduleId, undefined);
});
