const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');
const layoutMetrics = require('../src/config/layoutMetrics.js');

global.IS_REACT_ACT_ENVIRONMENT = true;
const formatBadge = count => count > 99 ? '99+' : String(count);
const filename = path.resolve(__dirname, '../src/navigation/PlanItTabBar.jsx');
const code = babel.transformFileSync(filename, {
  configFile: false, babelrc: false,
  plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
}).code;

async function mountBar(t, platform = 'android', style = 'classic') {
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
      Keyboard: { isVisible: () => false, addListener: () => ({ remove() {} }) },
      Platform: { OS: platform, select: values => values[platform] ?? values.default }, Pressable: 'Pressable', View: 'View', Text: 'Text',
      StyleSheet: { create: value => value },
    },
    '../context/ScheduleProvider': { useScheduleData: () => ({ global: { theme: ['dark', 'cyan'] } }) },
    '../config/themes': { __esModule: true, default: { getColors: () => colors } },
    '../components/ui/AppBlur': 'Blur',
    '../components/ui/AppGlass': 'AppGlass',
    '../components/ui/MenuItem': { formatBadge },
    './navigationMetrics': {
      LIQUID_GLASS_NAVIGATION_STYLE: 'liquidGlass',
      resolveNavigationStyle: () => style,
      NAVIGATION_METRICS: {
        classic: { heightWithLabels: 64, heightIconsOnly: 52, iconSize: 24, indicator: { width: 30, height: 3, radius: 2 } },
        floating: { placement: 'floating', heightWithLabels: 58, heightIconsOnly: 52, bottomGap: 10, radius: 29, iconSize: 22,
          indicator: { width: '82%', heightWithLabels: 42, heightIconsOnly: 38 } },
      },
    },
    '../utils/haptics': { triggerHaptic: event => calls.push(['haptic', event]) },
    '../hooks/useReducedMotionPreference': { __esModule: true, default: () => reduced },
  };
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.require = name => { assert.ok(name in mocks, name); return mocks[name]; };
  loaded._compile(code, filename);
  const Bar = loaded.exports.default;
  const descriptors = Object.fromEntries(state.routes.map(route => [route.key, { options: { tabBarLabel: route.name } }]));
  const element = () => React.createElement(Bar, { state, descriptors, navigation, insets: { bottom: 20 } });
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
    tree, calls, animations, timers, idle,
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
const presence = compileStrict('src/hooks/usePresence.js', { react: React, 'react-native': scheduleNative, '../config/motion': motion });

async function mountSchedule(t, initialData = {}, initialIntent, {
  placement = 'bottom', windowClass = 'compact', width = 1366, preferredScheduleView = 'week', reduceMotion = false, movePlan,
} = {}) {
  let focused = true, headerRenders = 0, calendarRenders = 0;
  const listeners = new Set();
  const data = { schedule: { id: 'current' }, schedules: [], isLoading: false, isDevicePrefsReady: true,
    global: { theme: ['dark', 'cyan'] }, lang: 'uk', ...initialData };
  const selections = [], params = [], moves = [], lessonMoves = [];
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
  const deletions = [], confirmations = [];
  let shortcuts = null;
  const scheduleDate = { visibleDate: null, request: null, setVisibleDate: date => { scheduleDate.visibleDate = date; } };
  const filename = path.resolve(__dirname, '../src/pages/Schedule/Schedule.jsx');
  const mocks = {
    react: React,
    'react-native': scheduleNative,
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
    'phosphor-react-native': { Plus: 'Plus', CheckSquare: 'CheckSquare', Info: 'Info', PencilSimple: 'PencilSimple', Trash: 'Trash' },
    '../../utils/idGenerator': { generateId: () => 'moved-class' },
    '../../utils/scheduleLessonMove': { canUndoLessonMove: () => false,
      moveScheduleLesson: (schedule, ...args) => { lessonMoves.push(args); return { ...schedule, moved: true }; },
      planLessonMove: () => movePlan || { status: 'available', context: { selection: { weeks: [1, 2] } } } },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 24, bottom: 20, left: 0, right: 0 }) },
    'expo-linking': { getInitialURL: async () => null, addEventListener: () => ({ remove() {} }) },
    './useScheduleShortcuts': { __esModule: true, default: options => { shortcuts = options; } },
    '../../context/KeyBindingsContext': { useKeyBindings: () => ({ viewDay: 'D', viewWeek: 'W', viewCycle: 'C' }) },
    '../../config/keyBindings': { KEY_BINDING_ACTIONS: [] },
    './useWeekEditMode': { __esModule: true, default: () => ({ editing: false, locked: false, toggle() {} }) },
    './components/WeekEditButton': { __esModule: true, default: 'WeekEditButton', WeekEditHint: 'WeekEditHint' },
    '../../components/ui/ContextMenu': 'ContextMenu',
    '../../components/ui/AppButton': 'AppButton',
    '../../context/BottomSheetPresentationContext': { useBottomSheetPresentation: () => ({ hasPresentedSheets: false }) },
    '../../context/ScheduleDateContext': { useScheduleDate: () => scheduleDate },
    '../../context/AppDialogContext': { useAppDialog: () => ({ confirm: async options => { confirmations.push(options); return false; } }) },
    '../../hooks/useLessonDeletion': { __esModule: true, default: () => async (...args) => { deletions.push(args); return true; } },
    '../../hooks/useTaskActions': { __esModule: true, default: () => ({}) },
    './components/Header': { __esModule: true, default: props => { headerRenders++; return React.createElement('Header', props); } },
    './components/WeekStrip': 'Weeks', './components/DayPager': React.forwardRef((props, ref) => {
      React.useImperativeHandle(ref, () => ({ navigateToDate: (...args) => moves.push(args) }));
      return React.createElement('Pager', props);
    }), './components/DaySchedule': 'Day',
    './components/LessonViewer': 'Viewer', '../../components/ui/AppBlur': 'Blur',
    '../../components/ui/EdgeGradientScrim': { __esModule: true, default: 'EdgeGradientScrim', HEADER_FADE_EXTENT: 48 },
    '../../components/ui/FloatingActionButton': 'FloatingActionButton',
    '../../navigation/navigationMetrics': { usesFloatingBottomNavigation: () => false, getFloatingActionGap: () => 16, usesNativeCreateButton: () => false },
    '../../components/CalendarSheet/CalendarSheet': { __esModule: true, default: () => { calendarRenders++; return React.createElement('Calendar'); } },
    '../../context/TimeFormatContext': require('../src/context/TimeFormatContext.js'),
    '../../context/DayScheduleProvider': { DayScheduleProvider: 'DayProvider' },
    '../../context/NotificationDrawerContext': { useNotificationDrawer: () => ({ drawerProgress: shared }) },
    '../../context/ScheduleProvider': {
      useScheduleData: () => data, useScheduleActions: () => ({ setGlobalDraft, setScheduleDraft: update => { data.schedule = update(data.schedule); } }),
      useScheduleLayout: () => {
        const [view, setPreferredScheduleView] = React.useState(preferredScheduleView);
        return { tabBarHeight: 80, preferredScheduleView: view, setPreferredScheduleView };
      },
    },
    '../../hooks/useNowTick': { NowTickProvider: ({ enabled, children }) => React.createElement('Clock', { enabled }, children) },
    '../../hooks/useNavigationPlacement': { __esModule: true, default: () => placement },
    '../../hooks/useWindowClass': { __esModule: true, default: () => ({ width, windowClass, isShort: false }) },
    './components/DaySummaryPanel': 'DaySummaryPanel',
    './components/WeekGrid': {
      __esModule: true, default: 'WeekGrid', getWeekGridDayWidth: (width, dayCount) => (width - 120) / dayCount,
    },
    '../../components/ui/TabSwitcher': 'TabSwitcher',
    './components/LessonEditor': { __esModule: true, default: 'Editor' },
    './components/LessonMoveSheet': { __esModule: true, default: 'MoveSheet' },
    '../../utils/scheduleWeekGrid': { buildWeekGrid: (_schedule, weekStart) => ({
      weekStart,
      days: Array.from({ length: 6 }, (_, dayIndex) => ({
        date: new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + dayIndex), dayIndex, lessons: [],
      })),
      rows: [], hasLessons: false,
    }), getWeekGridDayIndexes: schedule => schedule?.weekDays || [0, 1, 2, 3, 4, 5],
    getCycleWeekStart: (_schedule, week, start) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + (week - 1) * 7) },
    '../../config/themes': { __esModule: true, default: { getColors: () => ({ backgroundColor: '#111', backgroundColor2: '#222' }) } },
    '../../utils/scheduleTime': { prepareScheduleDays: () => () => ({}), buildLessonTimes: () => [],
      getScheduleDayLessons: (schedule, date) => schedule?.dayLessons?.[date.getDay()] || [],
      getLastMondayDate: date => new Date(date.getFullYear(), date.getMonth(), date.getDate() - (date.getDay() + 6) % 7),
      calculateScheduleWeek: () => 1, normalizeScheduleRepeat: repeat => repeat || 1,
      getScheduleWeekNumbers: repeat => Array.from({ length: repeat }, (_, index) => index + 1),
      getScheduleDayIndex: date => (date.getDay() + 6) % 7, getInitialScheduleDate: (_schedule, now) => now },
    '../../utils/taskLessonLinking': {
      normalizeLessonRef: ref => ref,
      resolveOccurrenceFromLessonRef: (schedule, ref) => schedule.occurrences?.[ref.lessonIndex],
      createLessonRefForDate: () => null,
    }, '../../utils/haptics': { triggerHaptic() {} }, '../../utils/i18n': { t: key => key },
    '../../config/layoutMetrics': { ...layoutMetrics, getScheduleHeaderHeight: () => 100 },
    './dayNavigation': { normalizeCalendarDate: date => new Date(date), getCalendarDayNumber: () => 1, getCalendarDayKey: date => date.toDateString() },
  };
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.require = name => { assert.ok(name in mocks, name); return mocks[name]; };
  loaded._compile(babel.transformFileSync(filename, {
    configFile: false, babelrc: false,
    plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
  }).code, filename);
  let tree;
  const element = () => React.createElement(loaded.exports.default, { navigation, route });
  await act(async () => { tree = create(element()); });
  t.after(async () => {
    await act(async () => tree.unmount());
    global.requestAnimationFrame = originalRequestFrame;
    global.cancelAnimationFrame = originalCancelFrame;
  });
  return {
    tree, data, selections, params, moves, lessonMoves, deletions, confirmations, scheduleDate,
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

test('a create request from the native tab bar opens a new class once and clears itself', async t => {
  const screen = await mountSchedule(t);
  assert.equal(screen.tree.root.findAllByType('Editor').length, 0);
  await screen.routeParams({ createRequest: 1 });
  assert.deepEqual(screen.params.at(-1), { createRequest: undefined });
  assert.equal(screen.tree.root.findByType('Editor').props.lesson.index, null);
});

test('tab focus updates the schedule clock without rendering the schedule header and calendar again', async t => {
  const screen = await mountSchedule(t);
  for (const value of [false, true, false, true]) {
    await screen.focus(value);
    assert.equal(screen.tree.root.findByType('Clock').props.enabled, value);
    assert.deepEqual(screen.counts(), { headerRenders: 1, calendarRenders: 1 });
  }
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

test('the Cycle shortcut selects all weeks when the schedule and layout support it', async t => {
  const screen = await mountSchedule(t, { schedule: { id: 'current', repeat: 2 } }, undefined,
    { placement: 'sidebar', windowClass: 'xlarge', width: 1760 });
  assert.equal(await screen.shortcut('cycle'), true);
  assert.equal(screen.tree.root.findByType('Header').props.viewSwitch.props.activeTab, 'cycle');
  assert.equal(screen.tree.root.findAllByType('WeekGrid').length, 2);
  await screen.resize({ placement: 'sidebar', windowClass: 'large', width: 1300 });
  assert.equal(await screen.shortcut('cycle'), false);
  assert.equal(screen.tree.root.findAllByType('WeekGrid').length, 1);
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

test('details closed by another day keep the class they showed while they leave', async t => {
  // Each weekday has its own first class; the panel must not pick up the next day's one as it closes.
  const schedule = { id: 'current', dayLessons: { 3: ['math'], 4: ['physics'] } };
  const screen = await mountSchedule(t, { schedule }, undefined, { placement: 'sidebar', windowClass: 'large' });
  const grid = () => screen.tree.root.findByType('WeekGrid');
  const panel = () => screen.tree.root.findAllByType('Viewer').find(viewer => viewer.props.presentation === 'panel');
  const wednesday = grid().props.grid.days[2].date;
  await act(async () => grid().props.onLessonPress(wednesday, { index: 0, subjectId: 'math' }));
  assert.equal(panel().props.lesson.subjectId, 'math');

  screen.scheduleDate.request = { id: 1, date: new Date(wednesday.getFullYear(), wednesday.getMonth(), wednesday.getDate() + 1) };
  await screen.update({});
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
});

for (const movePlan of [
  { status: 'available', context: { selection: { weeks: [1] } } },
  { status: 'available', context: { selection: { weeks: [1, 2] } } },
  { status: 'blocked', canOverlap: true },
]) {
test(`a dropped class ${movePlan.status === 'available' && movePlan.context.selection.weeks.length === 1 ? 'moves directly when no choice is needed' : 'asks for the scope or conflict decision'}`, async t => {
  const screen = await mountSchedule(t, {}, undefined, { placement: 'sidebar', windowClass: 'large', movePlan });
  const grid = screen.tree.root.findByType('WeekGrid');
  const source = { date: grid.props.grid.days[0].date, lesson: { index: 0, subjectId: 'math' } };
  const targetDate = grid.props.grid.days[1].date, target = { slotNumber: 2 };
  await act(async () => grid.props.onLessonDrop(source, targetDate, target));
  const immediate = movePlan.status === 'available' && movePlan.context.selection.weeks.length === 1;
  assert.equal(screen.tree.root.findAllByType('MoveSheet').length, immediate ? 0 : 1);
  assert.equal(screen.lessonMoves.length, immediate ? 1 : 0);
  if (immediate) assert.deepEqual(screen.lessonMoves[0], [source, targetDate, target, 'moved-class', 'week', undefined]);
});
}

test('swapping classes confirms the affected cycle weeks before changing the schedule', async t => {
  const screen = await mountSchedule(t, {}, undefined, { placement: 'sidebar', windowClass: 'large' });
  const grid = screen.tree.root.findByType('WeekGrid');
  const first = { date: grid.props.grid.days[0].date, lesson: { subjectId: 'math', timeInfo: { start: '08:30', end: '09:15' } } };
  const second = { date: grid.props.grid.days[1].date, lesson: { subjectId: 'physics', timeInfo: { start: '09:25', end: '10:10' } } };
  await act(async () => grid.props.onLessonSwap(first, second));
  assert.equal(screen.confirmations.length, 1);
  assert.equal(screen.confirmations[0].title, 'schedule.scope.swap_title');
  assert.ok(screen.confirmations[0].message.includes('schedule.scope.swap_hint'));
  assert.deepEqual(screen.data.schedule, { id: 'current' });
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
  assert.deepEqual(menu().items.map(item => item.key), ['open', 'edit', 'move', 'task', 'delete']);
  assert.equal(menu().items.find(item => item.key === 'delete').destructive, true);

  const { items } = menu();
  await act(async () => { menu().onClose(); items.find(item => item.key === 'open').onPress(); });
  assert.equal(menu().visible, false);
  const panel = () => screen.tree.root.findAllByType('Viewer').find(viewer => viewer.props.presentation === 'panel');
  assert.equal(panel().props.lesson.index, 2);

  await act(async () => items.find(item => item.key === 'delete').onPress());
  assert.equal(screen.deletions.length, 1);
  assert.equal(screen.deletions[0][0], lesson);
  assert.deepEqual(screen.deletions[0].slice(1), [2, 1], 'Wednesday of week 1');
  assert.equal(panel().props.visible, false, 'a deleted class closes its details');
  await act(async () => panel().props.onPanelExited());
  assert.equal(panel(), undefined);

  await act(async () => grid().props.onLessonPress(wednesday, lesson));
  assert.equal(await screen.shortcut('edit'), true);
  await act(async () => new Promise(resolve => setTimeout(resolve, 120)));
  assert.equal(screen.tree.root.findByType('Editor').props.lesson.index, 2);
  assert.equal(panel().props.visible, false, 'the editor replaces the details');
});

test('the sidebar calendar follows the shown day and opens each requested day once', async t => {
  const screen = await mountSchedule(t, {}, undefined, { placement: 'sidebar', windowClass: 'large' });
  const header = () => screen.tree.root.findByType('Header');
  assert.equal(screen.scheduleDate.visibleDate.toDateString(), header().props.currentDate.toDateString());

  const target = new Date(2027, 0, 13);
  screen.scheduleDate.request = { id: 1, date: target };
  await screen.update({});
  assert.equal(header().props.currentDate.toDateString(), target.toDateString());
  assert.equal(screen.scheduleDate.visibleDate.toDateString(), target.toDateString());

  await act(async () => header().props.onNext());
  await screen.update({});
  assert.equal(header().props.currentDate.toDateString(), new Date(2027, 0, 20).toDateString(), 'an old request is not replayed');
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

async function mountNavigator(t, platform = 'android', { placement = 'bottom' } = {}) {
  const filename = path.resolve(__dirname, '../src/navigation/TabNavigator.jsx');
  const data = { global: { theme: ['dark', 'cyan'] }, lang: 'uk', isLoading: false };
  const environment = {
    insets: { top: 24, bottom: 20, left: 0, right: 0 },
    colors: { backgroundColor: '#111', backgroundColorTabNavigator: '#222' },
    placement, navigationStyle: 'classic', pendingTaskCount: 2, isPreferencesLoaded: false,
    windowClass: placement === 'bottom' ? 'compact' : 'large',
    reduceMotion: false,
  };
  const tabBarHeights = [];
  const visibilityChanges = [];
  const animations = [];
  let inboxImports = 0, inboxMounts = 0;
  const Inbox = props => {
    const [identity] = React.useState(() => ++inboxMounts);
    return React.createElement('Inbox', { ...props, identity });
  };
  const onNotificationsVisibilityChange = value => visibilityChanges.push(value);
  const mocks = {
    react: React,
    '@react-navigation/bottom-tabs': { createBottomTabNavigator: () => ({ Navigator: 'Tabs', Screen: 'Tab' }) },
    '@react-navigation/bottom-tabs/unstable': { createNativeBottomTabNavigator: () => ({ Navigator: 'NativeTabs', Screen: 'NativeTab' }) },
    '@react-navigation/native-stack': { createNativeStackNavigator: () => ({ Navigator: 'Stack', Screen: 'StackScreen' }) },
    'react-native': {
      View: 'View', TouchableOpacity: 'Button', Platform: { OS: platform },
      StyleSheet: { create: value => value }, PanResponder: { create: handlers => ({ panHandlers: { onMoveShouldSetResponder: handlers.onMoveShouldSetPanResponder } }) },
      useWindowDimensions: () => ({ width: 360 }),
    },
    'phosphor-react-native': {},
    'react-native-safe-area-context': { useSafeAreaInsets: () => environment.insets },
    'react-native-reanimated': {
      __esModule: true, default: { View: 'AnimatedView' },
      useSharedValue: initial => React.useRef({ value: initial }).current,
      useAnimatedStyle: callback => callback(), interpolate: () => 0,
      Easing: { bezier: () => value => value },
      cancelAnimation() {},
      withTiming: (value, options, complete) => {
        animations.push({ value, complete });
        return value;
      },
      runOnJS: callback => callback,
    },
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
    '../hooks/useNavigationPlacement': { __esModule: true, default: () => environment.placement },
    '../hooks/useWindowClass': { __esModule: true, default: () => ({ supportsWideLayout: environment.placement !== 'bottom', windowClass: environment.windowClass }) },
    './navigationMetrics': { usesNativeTabBar: () => environment.navigationStyle === 'liquid-glass', usesNativeCreateButton: () => environment.nativeCreateButton === true },
    '../config/layoutMetrics': layoutMetrics,
    '../utils/i18n': { t: key => key }, '../utils/haptics': { triggerHaptic() {} },
    '../utils/displayCornerRadius': { getDisplayCornerRadius: () => null },
    '../services/appIconService': { supportsAppIcons: false },
    '../pages/Schedule/Schedule': 'Schedule',
    '../pages/Settings/SettingsLayer': { default: 'SettingsLayer' },
    '../hooks/useGuestSignIn': () => async () => {},
    '../layouts/SettingsPresentationContext': require('../src/layouts/SettingsPresentationContext.js'),
    '../pages/Schedule/components/NotificationInboxPanel': { __esModule: true, default: Inbox },
    '../hooks/useReducedMotionPreference': { __esModule: true, default: () => environment.reduceMotion },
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
  const element = () => React.createElement(loaded.exports.default, { screenProps: {}, onNotificationsVisibilityChange });
  let tabs;
  await act(async () => { tabs = create(element()); });
  t.after(async () => act(async () => tabs.unmount()));
  return {
    tabs,
    visibilityChanges,
    animations,
    tabBarHeights,
    inboxCounts: () => ({ imports: inboxImports, mounts: inboxMounts }),
    async update(next) {
      Object.assign(environment, next);
      await act(async () => tabs.update(element()));
    },
  };
}

test('widget and schedule entry defer the inbox until first use and retain it across drawer closes', async t => {
  const { tabs, inboxCounts, animations } = await mountNavigator(t);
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
  await act(async () => animations.at(-1).complete(true));
  await act(async () => drawer().openNotifications());
  assert.equal(tabs.root.findByType('Inbox').props.identity, identity, 'reopening preserves scroll and expanded notification state');
  assert.equal(inboxCounts().mounts, 1);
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

test('notification drawer hides banners until its closing animation finishes, including interrupted closes', async t => {
  const { tabs, visibilityChanges, animations } = await mountNavigator(t);
  const drawer = () => tabs.root.findByType('Drawer').props.value;
  await act(async () => drawer().openNotifications());
  assert.deepEqual(visibilityChanges, [true]);
  await act(async () => animations.at(-1).complete(true));
  assert.deepEqual(visibilityChanges, [true]);
  await act(async () => drawer().closeNotifications());
  const closing = animations.at(-1);
  assert.deepEqual(visibilityChanges, [true]);
  await act(async () => drawer().openNotifications());
  await act(async () => closing.complete(false));
  assert.deepEqual(visibilityChanges, [true, true]);
  await act(async () => drawer().closeNotifications());
  await act(async () => animations.at(-1).complete(true));
  assert.deepEqual(visibilityChanges, [true, true, false]);
  await act(async () => tabs.unmount());
  assert.equal(visibilityChanges.at(-1), false);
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
  assert.equal(style.marginBottom, 30);
  assert.equal(style.height, 58);
});

test('native iOS create button asks the current tab to create and falls back to the schedule', async t => {
  const { tabs, update } = await mountNavigator(t, 'ios');
  await update({ navigationStyle: 'liquid-glass' });
  const createTab = () => tabs.root.findAllByType('NativeTab').find(tab => tab.props.name === 'CreateTab');
  assert.equal(createTab(), undefined);

  await update({ nativeCreateButton: true });
  assert.equal(createTab().props.options.tabBarSystemItem, 'search');
  assert.equal(createTab().props.options.tabBarRole, 'prominent');
  assert.equal(createTab().props.options.tabBarSelectionEnabled, false);
  assert.deepEqual(createTab().props.options.tabBarIcon({ focused: false }), { type: 'sfSymbol', name: 'plus' });

  const press = (current) => {
    const calls = [];
    const routes = [{ name: 'ScheduleTab' }, { name: 'TasksTab' }, { name: 'SettingsTab' }];
    createTab().props.listeners({ navigation: {
      getState: () => ({ routes, index: routes.findIndex(route => route.name === current) }),
      navigate: (name, params) => calls.push([name, typeof params.createRequest]),
    } }).tabPress();
    return calls;
  };
  assert.deepEqual(press('ScheduleTab'), [['ScheduleTab', 'number']]);
  assert.deepEqual(press('TasksTab'), [['TasksTab', 'number']]);
  assert.deepEqual(press('SettingsTab'), [['ScheduleTab', 'number']]);
});

test('native iOS prepares pending tasks in the background only once saved filters are ready', async t => {
  const { tabs, update } = await mountNavigator(t, 'ios');
  await update({ navigationStyle: 'liquid-glass' });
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

test('hidden tabs detach without freezing while settings screens stay live under pushed pages', async t => {
  const { tabs } = await mountNavigator(t);
  const navigator = tabs.root.findByType('Tabs');
  assert.equal(navigator.props.detachInactiveScreens, true);
  assert.equal(tabOptions(navigator).freezeOnBlur, false);
  assert.equal(tabOptions(navigator).animation, 'none');
  const Settings = tabs.root.findAllByType('Tab').find(tab => tab.props.name === 'SettingsTab').props.component;
  let settings;
  await act(async () => { settings = create(React.createElement(Settings)); });
  t.after(async () => act(async () => settings.unmount()));
  assert.equal(settings.root.findByType('Stack').props.screenOptions.freezeOnBlur, false);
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
  const filename = path.resolve(__dirname, '../src/navigation/navigationMetrics.js');
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.require = name => ({
    'expo-constants': { __esModule: true, default: {}, ExecutionEnvironment: {} },
    'react-native': { Platform: { OS: 'web' } },
  })[name];
  loaded._compile(babel.transformFileSync(filename, {
    configFile: false, babelrc: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code, filename);
  const { getNavigationPlacement } = loaded.exports;
  const classes = ['compact', 'medium', 'expanded', 'large', 'xlarge'];
  assert.deepEqual(classes.map(windowClass => getNavigationPlacement(windowClass, true)), ['bottom', 'rail', 'rail', 'sidebar', 'sidebar']);
  assert.equal(getNavigationPlacement('large', true, 'collapsed'), 'rail');
  assert.equal(getNavigationPlacement('medium', true, 'expanded'), 'sidebar');
  assert.equal(getNavigationPlacement('compact', true, 'expanded'), 'bottom');
  assert.equal(getNavigationPlacement('large', false, 'expanded'), 'bottom', 'a phone turned sideways keeps its bottom bar');
  assert.deepEqual(classes.map(windowClass => getNavigationPlacement(windowClass, false)), classes.map(() => 'bottom'));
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

test('wide windows fade between tabs, except around the settings dialog that keeps a tab visible behind it', async t => {
  const { tabs, update } = await mountNavigator(t, 'web', { placement: 'sidebar' });
  const navigator = () => tabs.root.findByType('Tabs');
  const routes = [{ key: 's', name: 'ScheduleTab' }, { key: 't', name: 'TasksTab' }, { key: 'x', name: 'SettingsTab' }];
  const stateAt = index => ({ index, routes, history: [] });
  const animation = (index, name = 'ScheduleTab') => navigator().props.screenOptions({ route: { name }, navigation: { getState: () => stateAt(index) } }).animation;
  const focus = name => navigator().props.screenListeners({ route: { name } }).focus();
  assert.equal(animation(0), 'fade');
  assert.equal(animation(1, 'TasksTab'), 'fade');
  assert.equal(animation(2, 'ScheduleTab'), 'none', 'the tab behind the open dialog is never faded out');
  assert.equal(animation(2, 'SettingsTab'), 'none');
  focus('SettingsTab');
  assert.equal(animation(0), 'none', 'closing the dialog returns to that tab without a fade from blank');
  focus('ScheduleTab');
  assert.equal(animation(1, 'TasksTab'), 'fade');
  await update({ reduceMotion: true });
  assert.equal(animation(1, 'TasksTab'), 'none');
  await update({ reduceMotion: false, placement: 'bottom', windowClass: 'compact' });
  assert.equal(animation(1, 'TasksTab'), 'none', 'phones keep instant tab switches');
});

test('without a settings dialog, switching to and from the full-screen settings fades too', async t => {
  const { tabs, update } = await mountNavigator(t, 'web', { placement: 'rail' });
  await update({ windowClass: 'medium' });
  const navigator = tabs.root.findByType('Tabs');
  const routes = [{ key: 's', name: 'ScheduleTab' }, { key: 'x', name: 'SettingsTab' }];
  const animation = (index, name) => navigator.props.screenOptions({ route: { name }, navigation: { getState: () => ({ index, routes, history: [] }) } }).animation;
  navigator.props.screenListeners({ route: { name: 'SettingsTab' } }).focus();
  assert.equal(animation(1, 'SettingsTab'), 'fade');
  assert.equal(animation(0, 'ScheduleTab'), 'fade');
});

test('side navigation replaces the bottom bar and opens notifications beside it instead of moving the app', async t => {
  const { tabs, update, tabBarHeights, visibilityChanges, inboxCounts } = await mountNavigator(t, 'web', { placement: 'sidebar' });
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
  assert.deepEqual(visibilityChanges, [true]);

  await update({ placement: 'bottom' });
  assert.equal(tabOptions(navigator()).tabBarPosition, 'bottom');
  assert.equal(tabBar().type, 'Bar');
  assert.equal(tabs.root.findAllByType('Popover').length, 0);
  assert.deepEqual(visibilityChanges, [true, false], 'a popover left open closes when the layout changes');
});

for (const platform of ['ios', 'web']) {
  test(`${platform} retains its existing system navigation background`, async t => {
    const { tabs } = await mountNavigator(t, platform);
    assert.equal(tabs.root.findAllByProps({ testID: 'system-navigation-background' }).length, 0);
  });
}
