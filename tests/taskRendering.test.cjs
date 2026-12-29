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
const root = path.resolve(__dirname, '..');
const compiled = new Map();
function load(filename, mocks) {
  const resolved = require.resolve(filename);
  const mod = new Module(resolved, module);
  mod.filename = resolved;
  mod.paths = Module._nodeModulePaths(path.dirname(resolved));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (name in mocks) return mocks[name];
    if (!name.startsWith('.')) return original(name);
    const target = path.resolve(path.dirname(resolved), name);
    const source = [target, target + '.js', target + '.jsx'].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
    return load(source, mocks);
  };
  if (!compiled.has(resolved)) compiled.set(resolved, babel.transformFileSync(resolved).code);
  mod._compile(compiled.get(resolved), resolved);
  return mod.exports;
}

// Reanimated layout animations as plain records: `FadeIn.duration(180).easing(curve)` keeps { duration, easing }.
const motionBuilder = (name, config = {}) => ({
  name, config,
  duration: duration => motionBuilder(name, { ...config, duration }),
  easing: easing => motionBuilder(name, { ...config, easing }),
});
const PANEL_WIDTHS = { view: { large: 360, xlarge: 400 }, editor: { large: 440, xlarge: 480 } };
const i18n = load(path.join(root, 'src/utils/i18n.js'), {});

async function mountTasks(t, platform = 'android', {
  placement = 'bottom', otherSchedules = [], width = 1440, windowClass = 'large', reduceMotion = false, taskCount = 3, taskList,
  links = [], createNodeMock, deferAnimations = false, scheduleFields, scheduleTime, openImagePreview = () => {}, viewPreferences,
  assistantEnabled = false, selectedIds, isPremium = false, isPreferencesLoaded = true,
  coarsePointer = platform !== 'web', plannerClock,
} = {}) {
  const layout = { placement, width, windowClass };
  const dialog = { alert: async () => {} };
  let patternRenders = 0, savedData, updateCount = 0, focused = true, listRenders = 0;
  const animations = [], scrolls = [], exits = [], selections = [];
  const PatternIcon = props => { patternRenders++; return React.createElement('PatternIcon', props); };
  const schedule = {
    id: 'schedule', name: 'Study', repeat: 1, schedule: [], links, ...scheduleFields,
    subjects: [{ id: 'math', name: 'Math', color: '#3456ab', icon: 'math' }],
    tasks: taskList || Array.from({ length: taskCount }, (_, index) => ({ id: `task-${index}`, text: `Task ${index}`, subjectId: 'math', createdAt: 3 - index })),
  };
  const data = { schedule, premiumAppearance: isPremium, schedules: [schedule, ...otherSchedules], global: { currentScheduleId: schedule.id, theme: ['light', 'blue'] }, lang: 'uk' };
  const actions = { setData: update => { updateCount++; savedData = update(data); } };
  class Value {
    constructor(value) { this.value = value; }
    setValue(value) { this.value = value; }
    interpolate(config) { return { source: this, ...config }; }
    stopAnimation() { this.animation?.stop(); }
  }
  const FlatList = React.memo(React.forwardRef((props, ref) => {
    listRenders++;
    React.useImperativeHandle(ref, () => ({
      scrollToIndex: target => scrolls.push(target.index), scrollToOffset() {},
    }), []);
    return React.createElement('List', props, props.data.map(item => React.cloneElement(props.renderItem({ item }), { key: item.key })));
  }));
  // Reanimated reads `exiting` from the props a row has when it unmounts.
  class RowMotion extends React.Component {
    componentWillUnmount() { if (this.props.exiting) exits.push(this.props.exiting); }
    render() { return React.createElement('RowMotion', this.props); }
  }
  const mocks = {
    ...(plannerClock && { '../../utils/plannerClock': plannerClock }),
    '../Settings/AccountAccessContext': { useAccountAccess: () => ({ isPremium }) },
    ...(scheduleTime && { './scheduleTime': scheduleTime }),
    'react-native-reanimated': {
      __esModule: true,
      default: { View: RowMotion, FlatList },
      Easing: { bezier: (...points) => points, out: curve => curve, cubic: 'cubic' },
      FadeIn: motionBuilder('FadeIn'), FadeOut: motionBuilder('FadeOut'), LinearTransition: motionBuilder('LinearTransition'),
      useSharedValue: initial => React.useState(() => ({ value: initial }))[0],
      useAnimatedStyle: style => style(), runOnJS: fn => fn, withTiming: value => value, withSpring: value => value,
    },
    'react-native-gesture-handler': {
      Gesture: { Pan: () => new Proxy({}, { get: (_, key, chain) => () => chain }) },
      GestureDetector: props => props.children,
    },
    '../../context/BottomSheetPresentationContext': { useBottomSheetPresentation: () => ({ hasPresentedSheets: false }) },
    '../../components/ui/AppToolbar': { __esModule: true, default: props => React.createElement('Toolbar', props, props.title, props.right) },
    '../../../components/ui/ContextMenu': props => props.visible ? React.createElement('PlanningMenu', props) : null,
    '../../../config/scheduleRecognition': { taskAssistantEnabled: assistantEnabled },
    '../../components/ui/AppButton': { __esModule: true, default: props => React.createElement('AppButton', props), getInteractionStyle: ({ hovered }) => (hovered ? { hovered: true } : null), WEB_TRANSITION: null },
    '../../components/ui/MorphingLoader': 'Loader',
    '../../components/ui/IconButton': { __esModule: true, default: props => React.createElement('Button', props) },
    '../../components/ui/SidePanel': {
      __esModule: true,
      default: props => React.createElement('SidePanel', props, props.children),
      getSidePanelWidth: (kind, panelWindowClass) => PANEL_WIDTHS[kind][panelWindowClass === 'xlarge' ? 'xlarge' : 'large'],
    },
    'react-native': {
      View: 'View', Text: 'Text', TouchableOpacity: 'Button', Pressable: 'Pressable', FlatList,
      StyleSheet: { create: value => value, hairlineWidth: 1 },
      Platform: { OS: platform, select: value => value[platform] || value.default },
      Animated: {
        Value, View: 'AnimatedView', FlatList,
        timing(value, options) {
          const animation = { ...options, value };
          let onEnd;
          return {
            start(callback) {
              animations.push(animation);
              if (deferAnimations) {
                value.animation = this;
                onEnd = callback;
                return;
              }
              value.setValue(options.toValue);
              callback?.({ finished: true });
            },
            stop() {
              if (value.animation !== this) return;
              value.animation = null;
              animation.stopped = true;
              onEnd?.({ finished: false });
            },
          };
        },
      },
      Easing: { out: fn => fn, cubic: value => value ** 3 },
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 24, bottom: 20, left: 0, right: 0 }) },
    '@react-navigation/native': { useIsFocused: () => focused },
    'react-native-svg': { __esModule: true, default: 'Svg', Defs: 'Defs', G: 'G', Use: 'Use',
      Path: 'Path', Circle: 'Circle', Ellipse: 'Ellipse', Rect: 'Rect', LinearGradient: 'LinearGradient', RadialGradient: 'RadialGradient', Stop: 'Stop' },
    'phosphor-react-native': new Proxy({}, { get: (_, name) => name }),
    '../../context/ScheduleProvider': { useScheduleData: () => data, useOptionalScheduleData: () => data, useScheduleActions: () => actions, useScheduleLayout: () => ({ tabBarHeight: 80 }) },
    '../context/ScheduleProvider': { useScheduleActions: () => actions },
    '../../context/TaskScheduleFilterContext': { useTaskScheduleFilter: () => ({
      selectedIds: selectedIds ?? [schedule.id], setSelectedIds: ids => selections.push(ids), viewPreferences, isPreferencesLoaded,
    }) },
    '../../context/AttachmentImagePreviewContext': { useAttachmentImagePreview: () => ({ openImagePreview }) },
    '../../context/AppDialogContext': { useAppDialog: () => dialog },
    '../../config/subjectIcons': { getIconComponent: () => PatternIcon },
    '../../hooks/useReducedMotionPreference': () => reduceMotion,
    '../../hooks/useCoarsePointer': () => coarsePointer,
    '../../hooks/useNavigationPlacement': { __esModule: true, default: () => layout.placement },
    '../../hooks/useWindowClass': { __esModule: true, default: () => ({ width: layout.width, windowClass: layout.windowClass, isShort: false }) },
    '../../utils/haptics': { triggerHaptic() {} },
    '../../services/attachmentService': {
      createAttachmentResolver: () => value => value || [],
      normalizeAttachmentDraftList: value => value || [],
      formatFileSize: () => '',
      isImageAttachment: attachment => attachment.mimeType?.startsWith('image/'),
    },
    '../services/attachmentService': { normalizeAttachmentDraftList: value => value || [], deleteLocalAttachmentCaches: async () => {} },
    '../../components/ui/AppBlur': 'Blur',
    '../../components/ui/BlymPose': 'BlymPose',
    '../../components/ui/ProgressBar': 'ProgressBar',
    './components/SwipeToComplete': 'SwipeToComplete',
    '../../components/ui/AppGlass': {
      __esModule: true,
      default: ({ children, style }) => React.createElement('AppGlass', { style }, children),
      AppGlassGroup: ({ children, style }) => React.createElement('AppGlassGroup', { style }, children),
    },
    '../../components/ui/EdgeGradientScrim': { __esModule: true, default: 'Scrim', HEADER_FADE_EXTENT: 48 },
    '../../navigation/navigationMetrics': { usesFloatingBottomNavigation: () => platform === 'ios', usesNativeTabBar: () => false },
    '../../components/ui/AppTextInput': 'QuickInput',
    '../../components/ui/Popover': 'Popover',
    '../../components/ui/GradientBackground': 'Gradient',
    '../../components/SubjectPattern': 'SubjectPattern',
    '../../components/ScheduleIcon': 'ScheduleIcon',
    '../Schedule/components/LessonViewer': 'Viewer',
    './components/TaskEditor': { __esModule: true, default: 'Editor' },
    './components/StudySheet': { __esModule: true, default: 'StudySheet' },
    './components/TaskScheduleFilterSheet': 'Filter',
    '../../utils/idGenerator': { generateId: () => 'quick-task' },
  };
  mocks['../../hooks/useScrollEdgeBlur'] = load(path.join(root, 'src/hooks/useScrollEdgeBlur.js'), {
    'react-native': { Platform: { OS: platform }, Animated: require('react-native-web').Animated },
  });
  mocks['../../../components/ui/AppButton'] = mocks['../../components/ui/AppButton'];
  mocks['../../../components/ui/IconButton'] = mocks['../../components/ui/IconButton'];
  const Tasks = load(path.join(root, 'src/pages/Tasks/Tasks.jsx'), mocks).default;
  const clearedParams = [];
  const destinations = [];
  const navigation = {
    setParams: params => clearedParams.push(params),
    navigate: (...args) => destinations.push(args),
    isFocused: () => focused,
  };
  let route;
  const screen = () => React.createElement(Tasks, { navigation, route });
  let tree;
  await act(async () => { tree = create(screen(), { createNodeMock }); });
  t.after(async () => act(async () => tree.unmount()));
  return {
    tree, animations, scrolls, exits, patternRenders: () => patternRenders, savedSchedule: () => savedData.schedules[0],
    savedData: () => savedData, updateCount: () => updateCount, clearedParams, destinations, selections,
    async routeParams(params) {
      route = { params };
      await act(async () => tree.update(screen()));
    },
    async restoreFilter(ids) {
      selectedIds = ids;
      isPreferencesLoaded = true;
      await act(async () => tree.update(screen()));
    },
    async requestTask(createTaskIntent) {
      route = { params: { createTaskIntent } };
      await act(async () => tree.update(screen()));
    },
    listRenders: () => listRenders,
    async focus(next) {
      focused = next;
      await act(async () => tree.update(screen()));
    },
    async refreshSchedules(changes = {}) {
      data.schedules = data.schedules.map(schedule => ({ ...schedule, ...changes }));
      data.schedule = data.schedules[0];
      await act(async () => tree.update(screen()));
    },
    async resize(nextLayout) {
      Object.assign(layout, nextLayout);
      await act(async () => tree.update(screen()));
    },
    async applySavedSchedule() {
      data.schedule = savedData.schedules[0];
      data.schedules = savedData.schedules;
      await act(async () => tree.update(screen()));
    },
  };
}

test('iOS task navigation has no material over empty space, including after resizing', async t => {
  const { tree, listRenders } = await mountTasks(t, 'ios');
  const list = () => tree.root.findByType('List').props;
  const edges = () => tree.root.findAllByType('Scrim').map(node => node.props.blurOpacity?.__getValue());
  const resize = height => act(async () => list().onLayout({ nativeEvent: { layout: { height } } }));
  await act(async () => list().onContentSizeChange(390, 720));
  await resize(850);
  assert.deepEqual(edges(), [0, 0]);
  await resize(500);
  assert.deepEqual(edges(), [0, 1]);
  const before = listRenders();
  list().onScroll({ nativeEvent: { contentOffset: { y: 220 } } });
  assert.deepEqual(edges(), [1, 0]);
  assert.equal(listRenders(), before);
  await resize(850);
  assert.deepEqual(edges(), [0, 0]);
});

test('planning from an empty list opens the selected week from the menu without a second assistant button', async t => {
  for (const platform of ['ios', 'android', 'web']) {
    const { tree, destinations, focus } = await mountTasks(t, platform, {
      placement: platform === 'web' ? 'sidebar' : 'bottom', assistantEnabled: true,
      taskCount: 0, otherSchedules: [{ id: 'studio', name: 'Design', tasks: [] }], selectedIds: ['studio'],
    });
    const button = platform === 'web'
      ? tree.root.findByProps({ label: 'Планування' })
      : tree.root.findAllByType('Button').find(node => node.props.accessibilityLabel === 'Планування та навчання');
    await act(async () => button.props.onPress());
    const week = tree.root.findByType("PlanningMenu").props.items[0];
    week.onPress();
    assert.deepEqual(destinations, [['SettingsTab', {
      screen: 'WeeklyPlanner', initial: false, params: { fromTasks: true, scheduleIds: ['studio'] },
    }]]);
    await focus(false);
    week.onPress();
    assert.equal(destinations.length, 1);
    await focus(true);
    assert.equal(tree.root.findAllByType('PlanningMenu').length, 0);
  }
});

test('the study menu keeps all filtered schedules, excludes AI and closes on blur', async t => {
  const ids = ['evening', 'studio'];
  const { tree, destinations, focus } = await mountTasks(t, 'ios', {
    assistantEnabled: true, isPremium: true, selectedIds: ids, otherSchedules: ids.map(id => ({ id, name: id, tasks: [] })),
  });
  const button = tree.root.findAllByType('Button').find(node => node.props.accessibilityLabel === 'Планування та навчання');
  await act(async () => button.props.onPress());
  const items = tree.root.findByType('PlanningMenu').props.items;
  assert.deepEqual(items.map(item => item.key), ['week', 'focus', 'report', 'duplicate', 'bulk']);
  items[0].onPress();
  assert.deepEqual(destinations[0][1].params, { fromTasks: true, scheduleIds: ids });
  await focus(false);
  await focus(true);
  assert.equal(tree.root.findAllByType('PlanningMenu').length, 0);
});

test('Free includes planning, focus, report and duplication without the assistant', async t => {
  const { tree, destinations } = await mountTasks(t);
  await act(async () => tree.root.findAllByType('Button').find(node => node.props.accessibilityLabel === 'Планування та навчання').props.onPress());
  const menu = tree.root.findByType('PlanningMenu').props;
  assert.deepEqual(menu.items.map(item => item.key), ['week', 'focus', 'report', 'duplicate']);
  menu.items[0].onPress();
  await act(async () => menu.onClose());
  assert.deepEqual(destinations, [['SettingsTab', {
    screen: 'WeeklyPlanner', initial: false, params: { fromTasks: true },
  }]]);
  assert.equal(tree.root.findAllByType('PlanningMenu').length, 0);
});

test('a create-task request survives a schedule refresh while the discard prompt is open', async t => {
  const tasks = await mountTasks(t, 'web', { placement: 'sidebar' });
  await act(async () => tasks.tree.root.findAllByType('Gradient')[0].props.onPress());
  const editor = () => tasks.tree.root.findByType('Editor');
  const original = editor().props.task;
  const decision = Promise.withResolvers();
  let prompts = 0;
  editor().props.onLeaveGuardChange(() => { prompts++; return decision.promise; });

  await tasks.requestTask({ requestId: 1, scheduleId: 'schedule', subjectId: 'math', linkIds: ['class-link'] });
  await tasks.refreshSchedules();
  assert.equal(prompts, 1);
  assert.equal(editor().props.task, original);
  assert.deepEqual(tasks.clearedParams, []);

  await act(async () => decision.resolve(true));
  assert.deepEqual(editor().props.task, { subjectId: 'math', text: '', links: ['class-link'] });
  assert.equal(editor().props.sourceSchedule.id, 'schedule');
  assert.deepEqual(tasks.clearedParams, [{ createTaskIntent: undefined }]);
  await tasks.refreshSchedules();
  assert.equal(tasks.clearedParams.length, 1);
});

test('a phone task request targets the live subscription even when only another schedule is selected', async t => {
  const live = { id: 'live', liveCode: 'LIVE', version: 1, includeTasks: false, tasks: [] };
  const tasks = await mountTasks(t, 'ios', { otherSchedules: [live], selectedIds: ['schedule'] });
  await tasks.requestTask({ requestId: 1, scheduleId: live.id });
  const editor = tasks.tree.root.findByType('Editor').props;
  assert.equal(editor.presentation, 'sheet');
  assert.equal(editor.sourceSchedule.id, live.id);
  assert.deepEqual(tasks.selections, [], 'opening the sheet leaves the filter unchanged until save');
  await act(async () => editor.onSave({ scheduleId: live.id, task: { id: 'mine', text: 'My task' } }));
  assert.equal(tasks.savedData().schedules[1].tasks[0].text, 'My task');
  assert.equal(tasks.savedSchedule().tasks.some(task => task.id === 'mine'), false);
});

test('a copied task with the same ID in another schedule cannot silently replace the open draft or receive a move', async t => {
  const source = { id: 'shared', text: 'Original', createdAt: 2 };
  const copy = { ...source, text: 'Separate assignment', createdAt: 1 };
  const tasks = await mountTasks(t, 'web', {
    placement: 'sidebar', selectedIds: ['schedule', 'copy'], taskList: [source],
    otherSchedules: [{ id: 'copy', name: 'Copy', tasks: [copy] }],
  });
  const open = index => act(async () => tasks.tree.root.findAllByType('Gradient')[index].props.onPress());
  const editor = () => tasks.tree.root.findByType('Editor').props;
  await open(0);
  assert.equal(editor().sourceSchedule.id, 'schedule');
  const refuse = t.mock.fn(async () => false);
  editor().onLeaveGuardChange(refuse);
  await open(1);
  assert.equal(refuse.mock.callCount(), 1);
  assert.equal(editor().sourceSchedule.id, 'schedule');
  assert.throws(() => editor().onSave({ scheduleId: 'copy', task: source, originalTask: source }), /task_changed/);
  assert.equal(tasks.savedData(), undefined);
  assert.equal(editor().sourceSchedule.tasks[0].text, 'Original');
  editor().onLeaveGuardChange(async () => true);
  await open(1);
  assert.equal(editor().sourceSchedule.id, 'copy');
  assert.equal(editor().task.text, 'Separate assignment');
  editor().onLeaveGuardChange(refuse);
  await open(0);
  assert.equal(refuse.mock.callCount(), 2);
  assert.equal(editor().sourceSchedule.id, 'copy');
  assert.equal(editor().task.text, 'Separate assignment');
});

test('moving a task cannot import concurrent source links or overwrite the destination links', async t => {
  const task = { id: 'shared', text: 'Original', links: ['source-link'] };
  const link = { id: 'docs', name: 'Current' };
  const tasks = await mountTasks(t, 'web', {
    placement: 'sidebar', taskList: [task], otherSchedules: [{ id: 'copy', name: 'Copy', links: [link], tasks: [] }],
  });
  await act(async () => tasks.tree.root.findAllByType('Gradient')[0].props.onPress());
  const { onSave } = tasks.tree.root.findByType('Editor').props;
  const move = { scheduleId: 'copy', task: { ...task, links: ['docs'] }, originalTask: task };
  assert.throws(() => onSave({ ...move, originalTask: { ...task, links: [] } }), /task_changed/);
  assert.throws(() => onSave({ ...move, originalLinks: [{ ...link, name: 'Old' }], links: [{ ...link, name: 'Edit' }] }), /task_changed/);
  assert.equal(tasks.savedData(), undefined);
  assert.equal(onSave({ ...move, originalLinks: [link], links: [link] }), true);
  const [source, destination] = tasks.savedData().schedules;
  assert.deepEqual(source.tasks, []);
  assert.deepEqual(destination.tasks[0].links, ['docs']);
  assert.deepEqual(destination.links, [link]);
});

test('resizing between panel and sheet keeps the current task editor mounted', async t => {
  const tasks = await mountTasks(t, 'web', { placement: 'sidebar' });
  await act(async () => tasks.tree.root.findAllByType('Gradient')[0].props.onPress());
  const editor = tasks.tree.root.findByType('Editor');
  assert.equal(editor.props.presentation, 'panel');

  await tasks.resize({ placement: 'bottom', width: 390, windowClass: 'compact' });
  assert.equal(tasks.tree.root.findByType('Editor'), editor);
  assert.equal(editor.props.presentation, 'sheet');
  assert.equal(editor.props.visible, true);

  await tasks.resize({ placement: 'sidebar', width: 1440, windowClass: 'large' });
  assert.equal(tasks.tree.root.findByType('Editor'), editor);
  assert.equal(editor.props.presentation, 'panel');
  assert.equal(editor.props.task.id, 'task-0');
});

test('task decorations reuse one icon per card and opening the editor preserves mounted card content', async t => {
  const tasks = await mountTasks(t, 'ios');
  const cards = () => tasks.tree.root.findAllByType('Gradient');
  assert.equal(cards().length, 3);
  await act(async () => {
    for (const card of cards()) measureTaskPattern(card, 360, 180);
  });
  assert.equal(tasks.tree.root.findAllByType('PatternIcon').length, 3);
  assert.ok(tasks.tree.root.findAllByType('Use').length > 30);
  const patterns = tasks.tree.root.findAllByType('G').map(node => node.props.id);
  assert.equal(new Set(patterns).size, 3);
  const renders = tasks.patternRenders();
  await act(async () => cards()[0].props.onPress());
  assert.equal(tasks.tree.root.findByType('Editor').props.task.id, 'task-0');
  assert.equal(tasks.patternRenders(), renders);
  await act(async () => tasks.tree.root.findByType('Editor').props.onClose());
  assert.equal(tasks.tree.root.findAllByType('Editor').length, 0);
  assert.equal(tasks.patternRenders(), renders);
});

test('switching tasks or opening a new one respects the current editor leave decision', async t => {
  const tasks = await mountTasks(t, 'web', { placement: 'sidebar' });
  const cards = () => tasks.tree.root.findAllByType('Gradient');
  const editor = () => tasks.tree.root.findByType('Editor');
  await act(async () => cards()[0].props.onPress());
  editor().props.onLeaveGuardChange(async () => false);
  await act(async () => cards()[1].props.onPress());
  assert.equal(editor().props.task.id, 'task-0');
  const input = tasks.tree.root.findByType('QuickInput');
  await act(async () => input.props.onChangeText('New draft'));
  const details = () => tasks.tree.root.findAllByType('AppButton').find(node => node.props.label === i18n.t('tasks.desktop.quick_add_details', 'uk'));
  await act(async () => details().props.onPress());
  assert.equal(editor().props.task.id, 'task-0');
  assert.equal(tasks.tree.root.findByType('QuickInput').props.value, 'New draft');
  editor().props.onLeaveGuardChange(async () => true);
  await act(async () => details().props.onPress());
  assert.equal(editor().props.task.text, 'New draft');
  assert.equal(tasks.tree.root.findByType('QuickInput').props.value, '');
  assert.ok(tasks.tree.root.findAllByType('Text').some(node => node.props.children === i18n.t('tasks.desktop.quick_add_context', 'uk')));
});

test('tasks follow the linked subject picture, including existing and completed tasks', async t => {
  const tasks = await mountTasks(t, 'ios', { taskList: [
    { id: 'task', subjectId: 'math', text: 'Read' },
    { id: 'done', completed: true, text: 'Write', lessonRef: { subjectId: 'math', scheduleId: 'schedule', date: '2026-12-30' } },
  ] });
  const subjects = picture => [{ id: 'math', name: 'Math', picture, color: '#ffffff', icon: 'math' }];
  await tasks.refreshSchedules({ subjects: subjects('paperBoat') });
  const cards = tasks.tree.root.findAllByType('Gradient');
  assert.equal(cards.length, 2);
  for (const card of cards) {
    assert.equal(card.props.fallbackColor, '#092739');
    const svg = card.findByType('Svg');
    assert.equal(svg.props.width, '100%');
    assert.equal(svg.props.height, '100%');
    assert.ok(svg.findAllByType('Path').length > 0);
    assert.equal(card.findAllByType('Use').length, 0);
  }
  const ids = tasks.tree.root.findAllByType('LinearGradient').map(node => node.props.id);
  assert.equal(new Set(ids).size, 4);
  await tasks.refreshSchedules({ subjects: subjects('jellyfish') });
  assert.equal(tasks.tree.root.findAllByType('Svg').length, 0);
  assert.equal(cards[0].props.fallbackColor, '#ffffff');
});

test('all picture packs render on linked task cards with distinct SVG gradients', async t => {
  const { CLASS_PICTURES } = require('../src/config/classPictures.js');
  const tasks = await mountTasks(t, 'web', { isPremium: true, taskCount: 1 });
  for (const { id } of CLASS_PICTURES) {
    await tasks.refreshSchedules({ subjects: [{ id: 'math', name: 'Math', picture: id }] });
    const svg = tasks.tree.root.findByType('Svg');
    const gradients = ['LinearGradient', 'RadialGradient'].flatMap(type => svg.findAllByType(type).map(node => node.props.id));
    for (const node of svg.findAll(node => node.props.fill?.startsWith?.('url(#'))) {
      assert.ok(gradients.includes(node.props.fill.slice(5, -1)), id);
    }
    assert.equal(new Set(gradients).size, gradients.length, id);
    assert.ok(svg.findAllByType('Path').some(node => node.props.d), id);
  }
});

test('Orbit pictures replace the icon pattern on Android task cards', async t => {
  const tasks = await mountTasks(t, 'android', { isPremium: true, taskCount: 1 });
  await tasks.refreshSchedules({ subjects: [{ id: 'math', name: 'Math', picture: 'jellyfish', icon: 'math' }] });
  assert.equal(tasks.tree.root.findAllByType('SubjectPattern').length, 0);
  assert.equal(tasks.tree.root.findAllByType('Svg').length, 1);
});

test('beside the sidebar task cards look as on a phone: the subject colour and its icon pattern', async t => {
  const tasks = await mountTasks(t, 'web', { placement: 'sidebar' });
  const cards = tasks.tree.root.findAllByType('Gradient');
  await act(async () => {
    for (const card of cards) measureTaskPattern(card, 420, 160);
  });
  assert.ok(cards.every(card => card.props.fallbackColor === '#3456ab'));
  assert.equal(tasks.tree.root.findAllByType('PatternIcon').length, 3);
});

test('returning to Tasks and acknowledging an unchanged schedule keep the same list and scroll target', async t => {
  for (const platform of ['android', 'ios']) {
    const tasks = await mountTasks(t, platform);
    const list = () => tasks.tree.root.findByType('List');
    const initial = list().props.data;
    const renders = tasks.listRenders();
    await tasks.focus(false);
    await tasks.refreshSchedules({ version: 4, baseVersion: 4, lastModified: 30, lastSynced: 30 });
    await tasks.focus(true);
    assert.equal(list().props.data, initial);
    assert.equal(tasks.listRenders(), renders);
    assert.equal(list().props.removeClippedSubviews, false);
    await tasks.focus(false);
    await tasks.refreshSchedules({ tasks: [{ id: 'incoming', text: 'From another device' }] });
    await tasks.focus(true);
    assert.deepEqual(list().props.data.filter(row => row.type === 'task').map(row => row.entry.task.id), ['incoming']);
    await act(async () => tasks.tree.root.findByType('Gradient').props.onPress());
    const editor = () => tasks.tree.root.findByType('Editor').props;
    assert.equal(editor().sourceSchedule.tasks[0].id, 'incoming');
    await tasks.focus(false);
    assert.equal(editor().visible, false);
    await tasks.focus(true);
    assert.equal(editor().visible, true);
  }
});

test('checking a task reuses its siblings and editing a sibling sees the latest schedule', async t => {
  const tasks = await mountTasks(t);
  const entries = () => tasks.tree.root.findByType('List').props.data.filter(row => row.type === 'task').map(row => row.entry);
  const before = entries();
  const checkbox = tasks.tree.root.findAllByType('Pressable').find(button => button.props.accessibilityRole === 'checkbox');
  await act(async () => checkbox.props.onPress({ stopPropagation() {} }));
  await tasks.applySavedSchedule();
  const after = entries();
  assert.equal(after[0].task.completed, true);
  assert.equal(after[1], before[1]);
  assert.equal(after[2], before[2]);
  await act(async () => tasks.tree.root.findAllByType('Gradient')[1].props.onPress());
  assert.equal(tasks.tree.root.findByType('Editor').props.sourceSchedule.tasks[0].completed, true);
  await tasks.refreshSchedules({ subjects: [{ id: 'math', name: 'Changed subject' }] });
  assert.equal(entries()[1].subject.name, 'Changed subject');
});

test('a task checkbox forwards its own entry to the schedule update', async t => {
  const tasks = await mountTasks(t);
  const checkbox = tasks.tree.root.findAllByType('Pressable').find(button => button.props.accessibilityRole === 'checkbox');
  await act(async () => checkbox.props.onPress({ stopPropagation() {} }));
  assert.equal(tasks.savedSchedule().tasks[0].completed, true);
  assert.equal(tasks.savedSchedule().tasks[1].completed, undefined);
  assert.equal(tasks.savedSchedule().tasks[2].completed, undefined);
});

test('a followed schedule marks the owner’s tasks apart from the follower’s own and checks either privately', async t => {
  const tasks = await mountTasks(t, 'android', {
    scheduleFields: { liveCode: 'LIVE' + 'F'.repeat(28) },
    taskList: [
      { id: 'owner', text: 'Owner task', subjectId: 'math', createdAt: 2, fromLiveOwner: true },
      { id: 'mine', text: 'My task', subjectId: 'math', createdAt: 1 },
    ],
  });
  const labels = tasks.tree.root.findAllByType('Text').map(node => node.props.children);
  assert.equal(labels.filter(label => label === 'Від власника').length, 1);
  assert.equal(labels.filter(label => label === 'Лише для вас').length, 1);
  const checkbox = label => tasks.tree.root.findAllByType('Pressable')
    .find(button => button.props.accessibilityRole === 'checkbox' && button.props.accessibilityLabel === `Math: ${label}`);
  assert.notEqual(checkbox('Owner task').props.disabled, true);
  await act(async () => checkbox('Owner task').props.onPress({ stopPropagation() {} }));
  assert.deepEqual(tasks.savedSchedule().completedOwnerTasks.map(entry => entry.id), ['owner']);
  assert.equal(tasks.savedSchedule().tasks.find(task => task.id === 'owner').completed, undefined, 'the owner’s task itself is unchanged');
  await act(async () => checkbox('My task').props.onPress({ stopPropagation() {} }));
  assert.equal(tasks.savedSchedule().tasks.find(task => task.id === 'mine').completed, true);
});

test('deleted shared tasks keep their private status in a searchable read-only tab', async t => {
  const fullText = 'Read the chapter and answer all questions. '.repeat(10).trim();
  for (const platform of ['android', 'ios', 'web']) {
    const tasks = await mountTasks(t, platform, {
      placement: platform === 'web' ? 'sidebar' : 'bottom', width: platform === 'web' ? 1440 : 320,
      taskList: [{ id: 'mine', text: 'Personal task' }],
      scheduleFields: { liveCode: 'LIVE', version: 2, removedOwnerTasks: [
        { id: 'a', text: fullText, subjectName: 'History', date: '2026-09-14', completed: true },
        { id: 'b', text: 'Write a report', completed: false },
      ] },
    });
    const { root } = tasks.tree;
    const tabs = () => root.findAllByType('Pressable').filter(node => node.props.accessibilityRole === 'tab');
    const list = () => root.findByType('List');
    const texts = () => list().findAllByType('Text').map(node => node.props.children);
    assert.deepEqual(tabs().map(tab => tab.props.accessibilityLabel), ['Усі, 1', 'Активні, 1', 'Виконані, 0', 'Видалені, 2']);
    assert.equal(texts().includes(fullText), false);
    await act(async () => tabs()[3].props.onPress());
    assert.equal(tabs()[3].props.accessibilityState.selected, true);
    assert.deepEqual(list().props.data.map(row => row.type), ['removed', 'removed']);
    assert.equal(list().findAllByType('Pressable').length, 0);
    assert.equal(list().findAllByType('SwipeToComplete').length, 0);
    assert.ok(texts().includes(fullText));
    assert.equal(texts().filter(value => value === 'Видалено власником').length, 2);
    const labels = list().findAllByType('View').filter(node => node.props.accessible).map(node => node.props.accessibilityLabel);
    assert.match(labels[0], /Виконано.*Study · History · 14 .*2026/);
    assert.equal(labels[1], 'Write a report, Не виконано, Видалено власником, Наживо · Study');
    await act(async () => root.findAllByType('Button').find(node => node.props.accessibilityLabel === 'Пошук завдань').props.onPress());
    const input = () => root.findAllByType('QuickInput').find(node => node.props.returnKeyType === 'search');
    await act(async () => input().props.onChangeText('history study'));
    assert.deepEqual(list().props.data.map(row => row.entry.task.id), ['a']);
    assert.equal(tabs()[3].props.accessibilityLabel, 'Видалені, 1');
    await act(async () => input().props.onChangeText('missing'));
    assert.equal(tabs()[3].props.accessibilityLabel, 'Видалені, 0');
    assert.ok(root.findAllByType('Text').some(node => node.props.children === 'Завдань не знайдено'));
    await act(async () => input().props.onChangeText(''));
    await act(async () => tabs()[0].props.onPress());
    assert.ok(texts().includes('Personal task'));
    assert.equal(tasks.updateCount(), 0);
  }
});

test('deleted tasks stay available after the last active task disappears and follow schedule selection', async t => {
  const tasks = await mountTasks(t, 'android', {
    selectedIds: ['shared'], otherSchedules: [{ id: 'shared', liveCode: 'LIVE', version: 2, tasks: [],
      removedOwnerTasks: [{ id: 'old', text: 'Old task', completed: true }] }],
  });
  const tabs = () => tasks.tree.root.findAllByType('Pressable').filter(node => node.props.accessibilityRole === 'tab');
  assert.ok(tasks.tree.root.findAllByType('Text').some(node => node.props.children === i18n.t('tasks.removed_hint', 'uk')));
  await act(async () => tabs()[3].props.onPress());
  assert.equal(tasks.tree.root.findByType('List').props.data[0].entry.task.text, 'Old task');
  await tasks.restoreFilter(['schedule']);
  assert.equal(tabs().length, 3);
  assert.equal(tabs()[0].props.accessibilityState.selected, true);
  assert.equal(tasks.tree.root.findByType('List').props.data.some(row => row.type === 'removed'), false);
  await tasks.restoreFilter(['schedule', 'shared']);
  assert.equal(tabs()[0].props.accessibilityState.selected, true);
  assert.equal(tabs()[3].props.accessibilityLabel, 'Видалені, 1');
});

const flattenStyle = style => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));

test('a day header counts the finished tasks of its day in every status', async t => {
  const lessonRef = { date: '2026-12-08', dayIndex: 1, lessonIndex: 0 };
  const { tree } = await mountTasks(t, 'web', { taskList: [
    { id: 'open', text: 'Open task', lessonRef }, { id: 'done', text: 'Done task', completed: true, lessonRef },
    { id: 'alone', text: 'Single task', lessonRef: { ...lessonRef, date: '2026-12-09' } },
  ] });
  const progress = () => tree.root.findAll(node => node.type === 'Text' && /^Виконано/.test(node.props.accessibilityLabel || '')).map(node => node.props.children);
  assert.deepEqual(progress(), ['1 з 2'], 'a day with one task needs no counter');
  assert.equal(tree.root.findByType('ProgressBar').props.value, 0.5);
  const open = tree.root.findAllByType('Pressable').filter(node => node.props.accessibilityRole === 'tab')[1];
  await act(async () => open.props.onPress());
  assert.deepEqual(progress(), ['1 з 2']);
});

test('a finger can swipe a task done, a mouse keeps the checkbox, and a swipe never opens the task', async t => {
  const phone = await mountTasks(t);
  const swipe = phone.tree.root.findAllByType('SwipeToComplete')[0];
  const card = swipe.findByType('Gradient');
  const editorOpen = () => phone.tree.root.findAll(node => node.type === 'Editor' && node.props.visible).length > 0;
  swipe.props.swiping.current = true;
  await act(async () => card.props.onPress());
  assert.equal(editorOpen(), false, 'the press that ends a swipe is ignored');
  await act(async () => swipe.props.onToggle());
  assert.equal(phone.savedSchedule().tasks[0].completed, true);
  swipe.props.swiping.current = false;
  await act(async () => card.props.onPress());
  assert.equal(editorOpen(), true);

  const desktop = await mountTasks(t, 'web');
  assert.equal(desktop.tree.root.findAllByType('SwipeToComplete').length, 0);
});

test('the status filter shows open tasks and can restore completed cards', async t => {
  const { tree } = await mountTasks(t, 'web', { taskList: [
    { id: 'open', text: 'Open task', createdAt: 2 },
    { id: 'done', text: 'Done task', createdAt: 1, completed: true },
  ] });
  const filter = () => tree.root.findAllByType('Pressable').filter(node => node.props.accessibilityRole === 'tab');
  const tasks = () => tree.root.findByType('List').props.data.filter(row => row.type === 'task').map(row => row.entry.task.id);
  assert.deepEqual(tasks(), ['open', 'done']);
  await act(async () => filter()[1].props.onPress());
  assert.equal(filter()[1].props.accessibilityState.selected, true);
  assert.deepEqual(tasks(), ['open']);
  const card = tree.root.findByType('Gradient');
  const checkbox = card.findByProps({ accessibilityRole: 'checkbox' });
  assert.equal(flattenStyle(checkbox.props.style({ pressed: false })).alignSelf, 'center');
  assert.equal(flattenStyle(getTaskDetails(card, false).props.style).marginTop, undefined);
  await act(async () => filter()[0].props.onPress());
  assert.deepEqual(tasks(), ['open', 'done']);
});

const getTaskCard = tasks => tasks.tree.root.findByType('Gradient');
const getTaskDetails = (card, completed) => card.findByProps({
  accessibilityElementsHidden: completed,
  importantForAccessibility: completed ? 'no-hide-descendants' : 'auto',
});
const getOverlayOpacity = card => flattenStyle(card.findAllByType('AnimatedView')
  .find(node => flattenStyle(node.props.style).backgroundColor === '#000').props.style).opacity;
const getTaskPattern = card => card.findAllByType('View')
  .find(node => node.props.accessibilityElementsHidden && node.props.onLayout);
const measureTaskPattern = (card, width, height) => {
  getTaskPattern(card).props.onLayout({ nativeEvent: { layout: { width, height } } });
};
const toggleTask = async tasks => {
  const checkbox = getTaskCard(tasks).findByProps({ accessibilityRole: 'checkbox' });
  await act(async () => checkbox.props.onPress());
  await tasks.applySavedSchedule();
};

test('iOS task edit, completion, linked class and attachment have independent controls', async t => {
  const date = '2026-12-07';
  const attachment = { id: 'photo', name: 'Notes.png', mimeType: 'image/png' };
  const opened = [];
  const tasks = await mountTasks(t, 'ios', {
    scheduleFields: {
      starting_week: date,
      schedule: [{ week1: [{ subjectId: 'math', timeMode: 'custom', startTime: '09:00', endTime: '09:45' }] }],
    },
    taskList: [{
      id: 'read', text: 'Read', subjectId: 'math', attachments: [attachment],
      lessonRef: { scheduleId: 'schedule', date, lessonIndex: 0 },
    }],
    openImagePreview: ({ attachment }) => opened.push(attachment.id),
  });
  const card = () => getTaskCard(tasks);
  const edit = () => card().findByProps({ accessibilityLabel: 'Редагувати завдання «Read»' });
  const byButtonLabel = label => card().findAllByType('Button').find(({ props }) => props.accessibilityLabel === label);
  assert.equal(card().props.accessible, false);
  assert.equal(edit().props.accessibilityRole, 'button');
  assert.equal(edit().props.accessible, true);
  assert.ok(card().findByProps({ accessibilityRole: 'checkbox' }));

  await act(async () => byButtonLabel('Відкрити пов’язане заняття о 09:00 – 09:45').props.onPress());
  const viewer = tasks.tree.root.findByType('Viewer');
  await act(async () => viewer.props.onClose());
  const attachmentLabel = `${i18n.t('attachments.open', 'uk')}: ${attachment.name}`;
  await act(async () => byButtonLabel(attachmentLabel).props.onPress());
  assert.deepEqual(opened, ['photo']);
  assert.equal(tasks.tree.root.findAllByType('Editor').length, 0);

  await toggleTask(tasks);
  assert.equal(card().findByProps({ accessibilityRole: 'checkbox' }).props.accessibilityState.checked, true);
  assert.equal(getTaskDetails(card(), true).props.accessibilityElementsHidden, true);
  let stopped = false;
  await act(async () => edit().props.onPress({ stopPropagation: () => { stopped = true; } }));
  assert.equal(stopped, true);
  assert.equal(tasks.tree.root.findByType('Editor').props.task.id, 'read');
});

test('an empty mobile task list exposes a single named Add task action', async t => {
  const { tree } = await mountTasks(t, 'ios', { taskCount: 0 });
  const action = tree.root.findAllByType('AppButton').find(node => node.props.label === 'Додати завдання');
  assert.ok(action);
  assert.equal(tree.root.findAllByType('Button').filter(node => node.props.accessibilityLabel === action.props.label).length, 0);
  await act(async () => action.props.onPress());
  assert.equal(tree.root.findByType('Editor').props.sourceSchedule.id, 'schedule');
});

test('the checkbox keeps its box and grows the check into it', async t => {
  const tasks = await mountTasks(t, 'web', { taskCount: 1, deferAnimations: true });
  const icon = type => getTaskCard(tasks).findByType(type);
  const check = () => flattenStyle(icon('CheckSquare').parent.props.style);
  const box = icon('Square').props;
  const { opacity, transform: [{ scale }] } = check();
  assert.equal(opacity.source, getOverlayOpacity(getTaskCard(tasks)).source, 'one value drives the card and its check');
  assert.deepEqual([opacity.source.value, opacity.outputRange[0], scale.outputRange.at(-1)], [0, 0, 1]);
  await toggleTask(tasks);
  assert.equal(tasks.animations.length, 1);
  assert.equal(icon('Square').props.color, box.color, 'the box stays while the check lands');
});

test('finishing the last active task shows a glad Blym, and other empty lists keep their icon', async t => {
  const done = [{ id: 'read', text: 'Read', completed: true }];
  const moods = tasks => tasks.tree.root.findAllByType('BlymPose').map(({ props }) => props.mood);
  assert.deepEqual(moods(await mountTasks(t, 'ios', { taskList: done, viewPreferences: { status: 'open' } })), ['joy']);
  assert.deepEqual(moods(await mountTasks(t, 'ios', { taskCount: 0 })), []);
});

test('completion commits card layout immediately and only animates visual feedback', async t => {
  for (const platform of ['android', 'web']) {
    const tasks = await mountTasks(t, platform, { taskCount: 1, deferAnimations: true });
    const card = () => getTaskCard(tasks);
    const cardDimensions = () => {
      const { minHeight, paddingVertical } = flattenStyle(card().props.style);
      return [minHeight, paddingVertical];
    };
    const detailsDimensions = completed => {
      const { maxHeight, marginTop } = flattenStyle(getTaskDetails(card(), completed).props.style);
      return [maxHeight, marginTop];
    };
    const overlay = getOverlayOpacity(card());
    assert.equal(tasks.animations.length, 0, 'mounting leaves the card at its final state');
    assert.deepEqual(cardDimensions(), [104, 12]);
    assert.deepEqual(detailsDimensions(false), [220, 8]);

    await toggleTask(tasks);
    const feedback = tasks.animations.filter(animation => animation.value === overlay.source);
    assert.equal(feedback.length, 1);
    assert.equal(feedback[0].useNativeDriver, platform !== 'web');
    assert.equal(feedback[0].toValue, 1);
    assert.equal(overlay.source.value, 0, 'the fade is still pending');
    assert.deepEqual(cardDimensions(), [56, 10]);
    assert.deepEqual(detailsDimensions(true), [0, 0]);
    assert.equal(getTaskDetails(card(), true).props.pointerEvents, 'none');
    assert.equal(getTaskPattern(card()), undefined);
    const iconStyle = flattenStyle(card().findByType('PatternIcon').parent.parent.props.style);
    assert.deepEqual([iconStyle.width, iconStyle.marginRight], [24, 8]);

    await toggleTask(tasks);
    assert.equal(feedback[0].stopped, true);
    const reopening = tasks.animations.filter(animation => animation.value === overlay.source).at(-1);
    assert.equal(reopening.toValue, 0);
    assert.deepEqual(cardDimensions(), [104, 12]);
    assert.deepEqual(detailsDimensions(false), [220, 8]);
    await act(async () => tasks.tree.unmount());
    assert.equal(reopening.stopped, true, 'unmount stops the active fade');
  }
});

test('task decorations update only when expanded pattern dimensions change', async t => {
  const tasks = await mountTasks(t, 'ios', { taskCount: 1, deferAnimations: true });
  const card = () => getTaskCard(tasks);
  const patternSize = () => card().findAllByType('Svg').map(({ props }) => [props.width, props.height]);

  const measure = (width, height) => act(async () => measureTaskPattern(card(), width, height));
  const cardStyle = card().props.style;
  await measure(360, 104);
  assert.deepEqual(patternSize(), [[360, 132]]);
  assert.equal(card().props.style, cardStyle);
  const renders = tasks.patternRenders();
  await measure(360.2, 125);
  await measure(359.8, 132.3);
  assert.equal(tasks.patternRenders(), renders);

  await toggleTask(tasks);
  assert.deepEqual(patternSize(), []);
  assert.equal(getTaskPattern(card()), undefined);

  await toggleTask(tasks);
  await measure(392, 176);
  assert.deepEqual(patternSize(), [[392, 176]]);
  await measure(392, 196);
  assert.deepEqual(patternSize(), [[392, 196]]);
});

test('reduced motion applies completion and reopening without starting an animation', async t => {
  const tasks = await mountTasks(t, 'web', {
    reduceMotion: true,
    taskList: [{ id: 'task', text: 'Read', subjectId: 'math', completed: true }],
  });
  const card = () => getTaskCard(tasks);
  const check = () => flattenStyle(card().findByType('CheckSquare').parent.props.style);
  assert.equal(flattenStyle(card().props.style).minHeight, 56);
  assert.equal(getOverlayOpacity(card()), 0.68);
  assert.deepEqual([check().opacity, check().transform], [1, undefined]);

  await toggleTask(tasks);
  assert.equal(flattenStyle(card().props.style).minHeight, 104);
  assert.equal(getOverlayOpacity(card()), 0);
  assert.equal(check().opacity, 0);
  await act(async () => measureTaskPattern(card(), 360, 104));
  assert.equal(card().findAllByType('Svg').length, 1);

  await toggleTask(tasks);
  assert.equal(flattenStyle(card().props.style).minHeight, 56);
  assert.equal(getOverlayOpacity(card()), 0.68);
  assert.equal(check().opacity, 1);
  assert.equal(tasks.animations.length, 0);
});

test('Space on the task checkbox updates the task once without activating its card', async t => {
  const tasks = await mountTasks(t, 'web', { placement: 'sidebar' });
  const checkbox = tasks.tree.root.findAllByType('Pressable').find(button => button.props.accessibilityRole === 'checkbox');
  const event = { key: ' ', preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
  await act(async () => checkbox.props.onKeyDown(event));
  assert.equal(tasks.savedSchedule().tasks[0].completed, true);
  assert.equal(event.defaultPrevented, true);
  await act(async () => checkbox.props.onKeyDown({ ...event, defaultPrevented: false, repeat: true }));
  assert.equal(tasks.updateCount(), 1);
  assert.equal(tasks.tree.root.findAllByType('Editor').length, 0);
});

test('Android tasks use the shared cached image pattern without mounting SVG decorations', async t => {
  const tasks = await mountTasks(t, 'android');
  const patterns = tasks.tree.root.findAllByType('SubjectPattern');
  assert.equal(patterns.length, 3);
  assert.ok(patterns.every(({ props }) => props.icon === 'math' && props.width === undefined && props.height === undefined));
  const patternProps = patterns.map(pattern => pattern.props);
  await act(async () => {
    for (const card of tasks.tree.root.findAllByType('Gradient')) {
      measureTaskPattern(card, 360, 180);
    }
  });
  patterns.forEach((pattern, index) => assert.equal(pattern.props, patternProps[index]));
  assert.equal(tasks.patternRenders(), 0);
  assert.equal(tasks.tree.root.findAllByType('Svg').length, 0);
  await act(async () => tasks.tree.root.findAllByType('Gradient')[0].props.onPress());
  assert.equal(tasks.tree.root.findByType('Editor').props.task.id, 'task-0');
});

test('a task requested from the bar waits for the saved filter and opens only once', async t => {
  const phone = await mountTasks(t, 'ios', {
    isPreferencesLoaded: false, otherSchedules: [{ id: 'studio', name: 'Design', tasks: [] }],
  });
  await phone.routeParams({ createRequest: 123 });
  assert.equal(phone.tree.root.findAllByType('Editor').length, 0);
  assert.deepEqual(phone.clearedParams, []);
  await phone.restoreFilter(['studio']);
  assert.equal(phone.tree.root.findByType('Editor').props.sourceSchedule.id, 'studio');
  await phone.refreshSchedules();
  assert.deepEqual(phone.clearedParams, [{ createRequest: undefined }]);
});

test('a new task stays in the selected schedules on both layouts, preferring the active one if included', async t => {
  for (const placement of ['bottom', 'sidebar']) {
    for (const selectedIds of [['b', 'c'], ['b', 'schedule']]) {
      const tasks = await mountTasks(t, 'web', {
        placement, selectedIds, otherSchedules: [{ id: 'b', tasks: [] }, { id: 'c', tasks: [] }],
      });
      await tasks.routeParams({ createRequest: 1 });
      assert.equal(tasks.tree.root.findByType('Editor').props.sourceSchedule.id, selectedIds.includes('schedule') ? 'schedule' : 'b');
    }
  }
});

test('search narrows the status counts and clears without losing the status or quick draft', async t => {
  for (const placement of ['bottom', 'sidebar']) {
    const { tree } = await mountTasks(t, placement === 'bottom' ? 'ios' : 'web', {
      placement, taskList: [
        { id: 'one', text: 'Read', subjectId: 'math', subtasks: [{ title: 'Chapter one' }] },
        { id: 'two', text: 'Read', completed: true, subjectId: 'math' },
        { id: 'three', text: 'Write' },
      ],
    });
    const button = key => tree.root.findAllByType('Button').find(node => node.props.accessibilityLabel === i18n.t(key, 'uk'));
    const tabs = () => tree.root.findAllByType('Pressable').filter(node => node.props.accessibilityRole === 'tab');
    const ids = () => tree.root.findByType('List').props.data.filter(row => row.entry).map(row => row.entry.task.id);
    const search = () => tree.root.findAllByType('QuickInput').find(node => node.props.returnKeyType === 'search');
    const type = text => act(async () => search().props.onChangeText(text));
    if (placement === 'sidebar') await act(async () => tree.root.findByType('QuickInput').props.onChangeText('Draft'));
    await act(async () => button('tasks.search').props.onPress());
    await type('read MATH');
    assert.deepEqual(tabs().map(tab => tab.props.accessibilityLabel), ['Усі, 2', 'Активні, 1', 'Виконані, 1']);
    await act(async () => tabs()[1].props.onPress());
    await type('chapter');
    assert.deepEqual(ids(), ['one']);
    await type('missing');
    assert.ok(tree.root.findAllByType('Text').some(node => node.props.children === 'Завдань не знайдено'));
    assert.equal(tree.root.findAllByType('BlymPose').length, 0);
    await act(async () => button('tasks.clear_search').props.onPress());
    assert.equal(search().props.value, '');
    assert.deepEqual(ids(), ['one', 'three']);
    await type('math');
    await act(async () => button('tasks.close_search').props.onPress());
    assert.equal(search(), undefined);
    assert.deepEqual(ids(), ['one', 'three']);
    if (placement === 'sidebar') assert.equal(tree.root.findByType('QuickInput').props.value, 'Draft');
  }
});

test('phones create tasks from the bottom bar and side navigation uses quick add and a filter popover', async t => {
  const flatten = style => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
  const addButtons = tree => tree.root.findAllByType('Button').filter(button => button.props.accessibilityLabel === 'Додати завдання');
  const phone = await mountTasks(t, 'web');
  assert.equal(addButtons(phone.tree).length, 0, 'no second plus above the bottom bar');
  await phone.routeParams({ createRequest: 123 });
  assert.deepEqual(phone.clearedParams, [{ createRequest: undefined }]);
  assert.equal(phone.tree.root.findByType('Editor').props.sourceSchedule.id, 'schedule');
  assert.equal(phone.tree.root.findByType('Filter').props.presentation, 'sheet');

  const single = await mountTasks(t, 'web', { placement: 'sidebar' });
  assert.equal(single.tree.root.findByType('Toolbar').findAllByType('Pressable').length, 0, 'one schedule needs no schedule filter');

  const desktop = await mountTasks(t, 'web', { placement: 'sidebar', otherSchedules: [{ id: 'other', tasks: [] }] });
  assert.equal(addButtons(desktop.tree).length, 0, 'the quick-add field is the only way in, so no second plus');
  assert.equal(desktop.tree.root.findAllByType('QuickInput').length, 1);
  const filter = desktop.tree.root.findByType('Filter');
  assert.equal(filter.props.presentation, 'popover');

  // The wide header is the shared toolbar: the title on the left and the schedule filter on the right.
  const toolbar = desktop.tree.root.findByType('Toolbar');
  assert.deepEqual([toolbar.props.title, toolbar.props.topInset], ['Завдання', 24]);
  assert.equal(toolbar.props.meta, undefined, 'counts stay in the interactive status filter without repeating in the toolbar');
  const filterButton = toolbar.findByType('Pressable');
  assert.ok(filterButton.props.accessibilityLabel.startsWith('Фільтр розкладів'));
  const filterStyle = flatten(filterButton.props.style({ hovered: true, pressed: false }));
  assert.deepEqual([filterStyle.height, filterStyle.borderRadius, filterStyle.hovered], [44, 10, true]);
  await act(async () => filterButton.props.onPress());
  assert.equal(desktop.tree.root.findByType('Filter').props.visible, true);

  const quickAdd = desktop.tree.root.findByType('QuickInput').parent;
  assert.deepEqual([flatten(quickAdd.props.style).height, flatten(quickAdd.props.style).borderRadius], [44, 10], 'the field is exactly one control tall, border included');
  assert.equal(flatten(quickAdd.props.style).minHeight, undefined);
  assert.deepEqual(quickAdd.props.dataSet, { planitField: 'true' }, 'the focus ring is drawn around the whole field');
  assert.equal(flatten(desktop.tree.root.findByType('QuickInput').props.style).outlineStyle, 'none', 'the bare input draws no ring of its own');
  assert.equal(flatten(desktop.tree.root.findByType('QuickInput').props.style).alignSelf, 'stretch');
  const submit = quickAdd.findByType('Button');
  assert.deepEqual([submit.props.icon, submit.props.disabled], ['Plus', true], 'the plus is the shared icon button');
  assert.equal(submit.props.size, 36, 'the plus sits inside the field with room around it');
});

test('quick add creates a task in the filtered schedule and Shift+Enter transfers text to the panel', async t => {
  const tasks = await mountTasks(t, 'web', { placement: 'sidebar' });
  const quickInput = () => tasks.tree.root.findByType('QuickInput');
  const type = async text => act(async () => quickInput().props.onChangeText(text));
  const enter = async shiftKey => act(async () => quickInput().props.onKeyPress({
    nativeEvent: { key: 'Enter', shiftKey }, preventDefault() {},
  }));

  await type('  Read chapter  ');
  await enter(false);
  const added = tasks.savedSchedule().tasks.find(task => task.id === 'quick-task');
  assert.equal(added.text, 'Read chapter');
  assert.equal(added.lessonRef.scheduleId, 'schedule');
  assert.match(added.lessonRef.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(tasks.tree.root.findAllByType('Editor').length, 0);
  await tasks.applySavedSchedule();

  await type('Read the next chapter');
  await enter(true);
  const editor = tasks.tree.root.findByType('Editor');
  assert.equal(editor.props.presentation, 'panel');
  assert.equal(editor.props.task.text, 'Read the next chapter');
  assert.equal(tasks.savedSchedule().tasks.length, 4);
});

test('quick add shows a first personal task on a live schedule with owner tasks disabled', async t => {
  const tasks = await mountTasks(t, 'web', {
    placement: 'sidebar', taskCount: 0,
    scheduleFields: { liveCode: 'LIVE', version: 3, editAccess: 'editor', includeTasks: false, allowTasks: false },
  });
  const input = () => tasks.tree.root.findByType('QuickInput').props;
  await act(async () => input().onChangeText('Personal reminder'));
  await act(async () => input().onKeyPress({ nativeEvent: { key: 'Enter' }, preventDefault() {} }));
  const [task] = tasks.savedSchedule().tasks;
  assert.equal(task.text, 'Personal reminder');
  assert.equal(task.lessonRef.scheduleId, 'schedule');
  assert.equal(task.lessonRef.lessonIndex, undefined);
  await tasks.applySavedSchedule();
  const rows = tasks.tree.root.findByType('List').props.data.filter(row => row.type === 'task');
  assert.deepEqual(rows.map(row => row.entry.task.id), [task.id]);
  assert.ok(tasks.tree.root.findAllByType('Text').some(node => node.props.children === 'Лише для вас'));
});

test('a linked edit keeps a task completion change made while its panel was open', async t => {
  const tasks = await mountTasks(t, 'web', { placement: 'sidebar' });
  await act(async () => tasks.tree.root.findAllByType('Gradient')[0].props.onPress());
  const card = tasks.tree.root.findAllByType('View').find(view => view.props.dataSet?.planitTaskCard);
  const target = {};
  await act(async () => card.props.onKeyDown({ key: ' ', target, currentTarget: target, preventDefault() {} }));
  await tasks.applySavedSchedule();
  const editor = tasks.tree.root.findByType('Editor');
  const lessonRef = { scheduleId: 'schedule', subjectId: 'math', date: '2026-11-10', lessonIndex: 0 };
  await act(async () => editor.props.onSave({
    scheduleId: 'schedule', task: { ...editor.props.task, completed: false, lessonRef },
  }));
  assert.equal(tasks.savedSchedule().tasks[0].completed, true);
  assert.equal(tasks.savedSchedule().tasks[0].lessonRef.lessonIndex, 0);
});

test('web task details use a real resource link and return focus to the card before going inert', async t => {
  const focus = [];
  const linkNode = {};
  const details = {
    ownerDocument: { activeElement: linkNode },
    contains: target => target === linkNode,
    set inert(value) { if (value) assert.deepEqual(focus, [{ preventScroll: true }]); this.isInert = value; },
  };
  const tasks = await mountTasks(t, 'web', {
    placement: 'sidebar', reduceMotion: true,
    taskList: [{ id: 'task', text: 'Read', subjectId: 'math', links: ['article'] }],
    links: [{ id: 'article', name: 'Article', url: 'https://example.com/article' }],
    createNodeMock(node) {
      if (node.props.dataSet?.planitTaskCard) return { focus: options => focus.push(options) };
      if (node.props.pointerEvents === 'auto') return details;
      return null;
    },
  });
  const card = tasks.tree.root.findAllByType('View').find(view => view.props.dataSet?.planitTaskCard);
  const link = card.findByProps({ accessibilityRole: 'link' });
  assert.equal(link.props.href, 'https://example.com/article');
  assert.equal(details.isInert, false);

  const event = { key: ' ', target: linkNode, currentTarget: {}, preventDefault() { this.defaultPrevented = true; } };
  await act(async () => card.props.onKeyDown(event));
  assert.equal(event.defaultPrevented, undefined);
  assert.equal(tasks.updateCount(), 0);
  const checkbox = card.findByProps({ accessibilityRole: 'checkbox' });
  await act(async () => checkbox.props.onPress());
  await tasks.applySavedSchedule();
  assert.equal(details.isInert, true);
  await toggleTask(tasks);
  assert.equal(details.isInert, false);
});

test('moving a task writes both schedules together and keeps the original if the destination disappeared', async t => {
  const tasks = await mountTasks(t, 'web', { placement: 'sidebar', otherSchedules: [{ id: 'other', tasks: [] }] });
  await act(async () => tasks.tree.root.findAllByType('Gradient')[0].props.onPress());
  const editor = tasks.tree.root.findByType('Editor');
  const task = editor.props.task;

  assert.equal(editor.props.onSave({ scheduleId: 'missing', task }), false);
  assert.equal(tasks.savedSchedule().tasks[0].id, task.id);
  const updates = tasks.updateCount();
  assert.equal(editor.props.onSave({ scheduleId: 'other', task }), true);
  assert.equal(tasks.updateCount(), updates + 1);
  assert.ok(!tasks.savedSchedule().tasks.some(item => item.id === task.id));
  assert.equal(tasks.savedData().schedules[1].tasks[0].id, task.id);
});

const pickMotion = motion => motion && { name: motion.name, ...motion.config };

test('a large window docks the editor in place of an empty panel and swaps the two by fading the content', async t => {
  const tasks = await mountTasks(t, 'web', { placement: 'sidebar' });
  const panels = () => tasks.tree.root.findAllByType('SidePanel');
  const editors = () => tasks.tree.root.findAllByType('Editor');
  const [empty] = panels();
  assert.deepEqual(
    [empty.props.kind, empty.props.mode, empty.props.windowClass, empty.props.appear, empty.props.footer, empty.props.title],
    ['editor', 'docked', 'large', 'content', undefined, undefined],
    'an empty docked panel without a header or footer',
  );
  assert.equal(editors().length, 0);

  await act(async () => tasks.tree.root.findAllByType('Gradient')[0].props.onPress());
  const editor = editors()[0].props;
  assert.deepEqual(
    [editor.presentation, editor.panelMode, editor.windowClass, editor.visible, editor.appear, editor.canFocus, editor.task.id],
    ['panel', 'docked', 'large', true, 'content', true, 'task-0'],
  );
  assert.equal(panels().length, 0, 'the editor takes the empty panel\'s place');

  await act(async () => editor.onClose());
  assert.equal(editors().length, 0, 'a docked editor gives its place back at once instead of collapsing');
  assert.equal(panels().length, 1);
});

test('without tasks the list keeps the whole width instead of an empty panel asking to select one', async t => {
  const tasks = await mountTasks(t, 'web', { placement: 'sidebar', taskCount: 0 });
  assert.equal(tasks.tree.root.findAllByType('SidePanel').length, 0);
});

test('a narrower window floats the editor, which slides away with its task before it unmounts', async t => {
  for (const layout of [
    { placement: 'rail', width: 1024, windowClass: 'expanded' },
    { placement: 'sidebar', width: 1150, windowClass: 'large' },
  ]) {
    const tasks = await mountTasks(t, 'web', layout);
    const editors = () => tasks.tree.root.findAllByType('Editor');
    assert.equal(tasks.tree.root.findAllByType('SidePanel').length, 0, `${layout.width}: no empty panel over the list`);
    await act(async () => tasks.tree.root.findAllByType('Gradient')[1].props.onPress());
    assert.deepEqual([editors()[0].props.panelMode, editors()[0].props.appear], ['floating', true], `${layout.width}`);

    await act(async () => editors()[0].props.onClose());
    assert.deepEqual([editors()[0].props.visible, editors()[0].props.task.id], [false, 'task-1'], 'it leaves with its task');
    await act(async () => editors()[0].props.onExited());
    assert.equal(editors().length, 0);
  }
});

test('the wide list fades new tasks in and removed ones out while the rest slide; phones and reduced motion stay still', async t => {
  const tasks = await mountTasks(t, 'web', { placement: 'sidebar' });
  const motionRows = node => node.findAll(child => child.type === 'RowMotion' && 'exiting' in child.props);
  const rows = () => motionRows(tasks.tree.root);
  assert.deepEqual(pickMotion(tasks.tree.root.findByType('List').props.itemLayoutAnimation),
    { name: 'LinearTransition', duration: 180, easing: [0.2, 0, 0, 1] });
  assert.ok(rows().length >= 3);
  assert.ok(rows().every(row => row.props.entering === undefined), 'tasks already shown do not fade in');
  assert.ok(rows().every(row => !row.props.exiting), 'a row that only scrolls out of the rendered part does not fade');

  const quickInput = tasks.tree.root.findByType('QuickInput');
  await act(async () => quickInput.props.onChangeText('Read chapter'));
  await act(async () => tasks.tree.root.findByType('QuickInput').props.onKeyPress({ nativeEvent: { key: 'Enter' }, preventDefault() {} }));
  await tasks.applySavedSchedule();
  const fresh = rows().filter(row => row.props.entering);
  assert.ok(fresh.some(row => row.findAll(node => node.props.entry?.task?.id === 'quick-task').length > 0), 'the new task fades in');
  assert.ok(fresh.every(row => !row.findAll(node => node.props.entry?.task?.id === 'task-0').length), 'older tasks do not');
  assert.deepEqual(pickMotion(fresh[0].props.entering), { name: 'FadeIn', duration: 180, easing: [0, 0, 0, 1] });

  const removed = tasks.savedSchedule().tasks.filter(task => task.id !== 'task-0');
  tasks.exits.length = 0;
  await tasks.refreshSchedules({ tasks: removed });
  assert.deepEqual(tasks.exits.map(pickMotion), [{ name: 'FadeOut', duration: 120, easing: [0.3, 0, 1, 1] }], 'only the removed task fades out');
  assert.equal(tasks.tree.root.findByType('List').props.data.filter(row => row.type === 'task').length, removed.length);
  assert.ok(rows().every(row => !row.props.exiting));

  const tablet = await mountTasks(t, 'ios', { placement: 'sidebar' });
  assert.ok(motionRows(tablet.tree.root).every(row => row.props.exiting), 'native lists keep the fade ready');

  for (const options of [{}, { placement: 'sidebar', reduceMotion: true }]) {
    const still = await mountTasks(t, 'web', options);
    assert.equal(motionRows(still.tree.root).length, 0, JSON.stringify(options));
    assert.equal(still.tree.root.findByType('List').props.itemLayoutAnimation, undefined, JSON.stringify(options));
  }
});

test('the linked class preview keeps its popover mounted so it can fade out', async t => {
  const desktop = await mountTasks(t, 'web', { placement: 'sidebar' });
  const popover = desktop.tree.root.findByType('Popover');
  assert.equal(popover.props.visible, false);
  assert.equal(popover.props.children, null);
  assert.equal(popover.props.width, PANEL_WIDTHS.view.large, 'the popover is as wide as the class panel in it');
  const phone = await mountTasks(t, 'web');
  assert.equal(phone.tree.root.findAllByType('Popover').length, 0);
});


test('today filters and card dates roll over at local midnight, including completed tasks', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: new Date(2026, 11, 15, 23, 59).getTime() });
  const taskList = ['2026-12-15', '2026-12-16'].map(date => ({
    id: date, text: date, completed: true, lessonRef: { date, scheduleId: 'schedule' },
  }));
  const tasks = await mountTasks(t, 'web', { taskList, viewPreferences: { groupBy: 'none', timeframe: 'today' } });
  const texts = () => getTaskCard(tasks).findAllByType('Text').map(node => node.props.children);
  assert.ok(texts().includes('Сьогодні'));
  assert.ok(texts().includes('2026-12-15'));
  await act(async () => t.mock.timers.tick(60010));
  assert.ok(texts().includes('Сьогодні'));
  assert.ok(texts().includes('2026-12-16'));
});

test('changing the planner clock updates task groups and deadlines without changing save timestamps', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: new Date(2026, 11, 15, 11).getTime() });
  const plannerClock = load(path.join(root, 'src/config/development/screenshotMode.js'), {
    '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
  });
  const taskList = ['2026-10-26', '2026-10-27'].map(date => ({
    id: date, text: date, lessonRef: { date, scheduleId: 'schedule', start: '10:00' },
  }));
  const tasks = await mountTasks(t, 'web', { placement: 'sidebar', taskList, plannerClock });
  const dates = () => tasks.tree.root.findByType('List').props.data
    .filter(row => row.type === 'daySeparator').map(row => row.meta.dateLabel);
  const overdue = () => tasks.tree.root.findAllByType('Text').filter(node => node.props.children === 'Прострочено').length;
  const freeze = hour => act(async () => plannerClock.setScreenshotOptions({ frozenAt: new Date(2026, 9, 26, hour).getTime() }));
  assert.equal(overdue(), 2);
  await freeze(9);
  assert.deepEqual(dates(), ['Сьогодні', 'Завтра']);
  assert.equal(overdue(), 0);
  await act(async () => t.mock.timers.tick(3600001));
  assert.equal(overdue(), 0);
  await freeze(11);
  assert.equal(overdue(), 1);
  const quickInput = () => tasks.tree.root.findByType('QuickInput');
  await act(async () => quickInput().props.onChangeText('Review notes'));
  await act(async () => quickInput().props.onKeyPress({ nativeEvent: { key: 'Enter' }, preventDefault() {} }));
  const added = tasks.savedSchedule().tasks.find(task => task.id === 'quick-task');
  assert.equal(added.lessonRef.date, '2026-10-26');
  assert.equal(added.createdAt, Date.now());
  assert.equal(added.updatedAt, Date.now());
  await act(async () => plannerClock.resetScreenshotOptions());
  assert.equal(overdue(), 2);
  assert.ok(!dates().includes('Сьогодні'));
});

test('date groups run from past to future with Today between them', async t => {
  const day = offset => {
    const date = new Date(); date.setDate(date.getDate() + offset);
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  };
  const tasks = await mountTasks(t, 'web', { taskList: [2, -1, 1].map(offset => ({
    id: String(offset), text: 'Task ' + offset, subjectId: 'math', lessonRef: { scheduleId: 'schedule', date: day(offset) },
  })) });
  const rows = tasks.tree.root.findByType('List').props.data;
  assert.deepEqual(rows.filter(row => row.type === 'task').map(row => row.entry.task.id), ['-1', '1', '2']);
  assert.ok(rows.findIndex(row => row.type === 'task' && row.entry.task.id === '-1') < rows.findIndex(row => row.type === 'todayMarker'));
  assert.ok(rows.findIndex(row => row.type === 'todayMarker') < rows.findIndex(row => row.type === 'task' && row.entry.task.id === '1'));
});

test('the list opens at Today and stays there until it settles or someone uses it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const taskList = Array.from({ length: 12 }, (_, index) => {
    const date = new Date(); date.setDate(date.getDate() + index - 10);
    const day = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
    return { id: 'task-' + index, text: 'Task ' + index, subjectId: 'math', completed: index < 10, lessonRef: { scheduleId: 'schedule', date: day } };
  });
  const wide = { placement: 'sidebar', taskList };
  for (const [platform, options, input] of [
    ['web', wide, 'onWheel'], ['web', wide, 'onKeyDown'], ['web', { ...wide, reduceMotion: true }, 'onMouseDown'],
    ['web', { taskList }, 'onTouchStart'], ['android', { taskList }, 'onTouchStart'], ['ios', { taskList }, 'onTouchStart'],
  ]) {
    const name = `${platform} ${input}`;
    const tick = ms => act(async () => t.mock.timers.tick(ms));
    const open = async () => {
      const { tree, scrolls } = await mountTasks(t, platform, options);
      const list = () => tree.root.findByType('List').props;
      const today = list().data.findIndex(row => row.type === 'todayMarker');
      assert.ok(today > 8, name);
      assert.equal(list().initialNumToRender, platform === 'web' ? today + 8 : 8, name);
      await tick(120);
      assert.deepEqual(scrolls.splice(0), [today], name);
      const grow = async height => {
        await act(async () => list().onContentSizeChange(390, height));
        return scrolls.splice(0);
      };
      return { list, today, scrolls, grow };
    };

    const settled = await open();
    for (const height of [1200, 2400]) {
      await tick(300);
      assert.deepEqual(await settled.grow(height), [settled.today], `${name}: rows are still getting their heights`);
    }
    await tick(400);
    assert.deepEqual(await settled.grow(2600), [], `${name}: a settled list is left alone`);

    const used = await open();
    await act(async () => used.list().onScrollToIndexFailed({ index: used.today, averageItemLength: 70 }));
    await act(async () => used.list()[input]());
    assert.deepEqual(await used.grow(2400), [], `${name}: scrolling is not pulled back`);
    await tick(500);
    assert.deepEqual(used.scrolls, [], `${name}: nor by a pending retry`);
  }
});

const weeklyMath = () => ({
  id: 'study', starting_week: '2026-12-14', repeat: 1, start_time: '08:30', duration: 45,
  subjects: [{ id: 'math', name: 'Math' }, { id: 'bio', name: 'Biology' }],
  schedule: [{ week1: [{ subjectId: 'math', recurrence: { id: 'math-series', mode: 'all', weeks: [1] } }] }],
});

test('a task can select a subject taught only on a one-time day without counting copied classes twice', () => {
  const { planOneTimeClass } = load(path.join(root, 'src/utils/oneTimeClasses.js'), {});
  const { buildScheduleLessonGroups } = load(path.join(root, 'src/utils/taskLessonLinking.js'), {});
  const { createTaskDraftResolver } = load(path.join(root, 'src/utils/taskDraftLinking.js'), {});
  const now = new Date(2026, 11, 14);
  const date = '2026-12-21';
  const schedule = planOneTimeClass(weeklyMath(), {
    operation: 'addClass', date, lesson: { subjectId: 'bio' }, start: '10:00', end: '11:00',
  }, now);
  const groups = buildScheduleLessonGroups(schedule);
  assert.deepEqual(groups.map(group => [group.subjectId, group.occurrenceCount]), [['bio', 1], ['math', 1]]);
  assert.deepEqual(buildScheduleLessonGroups(schedule, 'bio'), [groups[0]]);
  assert.equal(groups[0].positions[0].timeInfo.start, '10:00');
  const resolve = createTaskDraftResolver(schedule, now);
  for (const draft of [{ text: 'Biology' }, { text: 'Read chapter', chosenSubjectId: 'bio' }]) {
    const { fields } = resolve({ ...draft, date });
    assert.equal(fields.subjectId, 'bio');
    assert.equal(fields.lessonRef.date, date);
    assert.equal(fields.lessonRef.start, '10:00');
  }
});

test('moving a class to another occurrence of the same series keeps both task deadlines distinct', t => {
  const scheduleTime = load(path.join(root, 'src/utils/scheduleTime.js'), {});
  const build = t.mock.method(scheduleTime, 'buildLessonOccurrences');
  const { planOneTimeClass } = load(path.join(root, 'src/utils/oneTimeClasses.js'), { './scheduleTime': scheduleTime });
  const linking = load(path.join(root, 'src/utils/taskLessonLinking.js'), {});
  const schedule = weeklyMath();
  const now = new Date(2026, 11, 14);
  const tasks = linking.buildTaskLessonOptions(schedule, { from: now, horizonDays: 8 }).map((item, index) => ({
    id: String(index), lessonRef: linking.createLessonRefFromOccurrence(schedule, item),
  }));
  const moved = planOneTimeClass({ ...schedule, tasks }, {
    operation: 'moveClass', fromDate: '2026-12-14', date: '2026-12-21', lessonIndex: 0, start: '10:00', end: '11:00',
  }, now);
  assert.equal(build.mock.callCount(), 2, 'only the source and destination days need class times');
  assert.deepEqual(moved.tasks.map(task => task.lessonRef.start), ['10:00', '08:30']);
  assert.equal(linking.refreshTaskLessonRef(moved, moved.tasks[0]), moved.tasks[0]);
  assert.equal(linking.refreshScheduleTaskRefs(moved), moved);
  const [later, earlier] = moved.tasks.map(task => task.lessonRef);
  assert.equal(linking.areLessonRefsSame(earlier, later, moved), false);
  assert.equal(linking.areLessonRefsSame(later, later, moved), true);
  const legacy = { ...later, seriesId: undefined };
  assert.equal(linking.areLessonRefsSame(legacy, later, moved), true);
  assert.equal(linking.areLessonRefsSame(legacy, earlier, moved), false);
  assert.deepEqual(linking.refreshTaskLessonRef(moved, { lessonRef: legacy }).lessonRef, later);
  const source = linking.resolveOccurrenceFromLessonRef(moved, earlier);
  const next = linking.findNextSameLessonOccurrence(moved, source, source.date, now);
  assert.deepEqual(linking.createLessonRefFromOccurrence(moved, next), later);
  const retimed = planOneTimeClass(moved, {
    operation: 'moveClass', fromDate: later.date, date: later.date, lessonIndex: later.lessonIndex, start: '12:00', end: '13:00',
  }, now);
  assert.deepEqual(retimed.tasks.map(task => task.lessonRef.start), ['12:00', '08:30']);
});

test('moving or retiming a one-time class preserves the original completion statistics', () => {
  const { planOneTimeClass } = load(path.join(root, 'src/utils/oneTimeClasses.js'), {});
  const { markScheduleDataDirty, isSyncEntityDirty } = load(path.join(root, 'src/utils/scheduleSync.js'), {});
  const { studyReport } = load(path.join(root, 'src/utils/studyReport.js'), {});
  const linking = load(path.join(root, 'src/utils/taskLessonLinking.js'), {});
  const schedule = weeklyMath();
  const now = new Date(2026, 11, 14, 12);
  const [original] = linking.buildTaskLessonOptions(schedule, { from: now, horizonDays: 1 });
  const lessonRef = linking.createLessonRefFromOccurrence(schedule, original);
  const completedAt = new Date(2026, 11, 14, 9).getTime();
  const earlierDeadline = new Date(2026, 11, 14, 8).getTime();
  const done = { id: 'done', completed: true, completedAt, updatedAt: completedAt, lessonRef };
  schedule.tasks = [done, { ...done, id: 'saved', completedDeadline: earlierDeadline },
    { id: 'open', completed: false, lessonRef }];
  const statistics = source => {
    const entries = source.tasks.map(linking.createTaskLessonRefresher(source)).map(task => ({ scheduleId: source.id, task }));
    const { late, onTimeRate } = studyReport(entries, [], now.getTime());
    return { late, onTimeRate };
  };
  assert.deepEqual(statistics(schedule), { late: 2, onTimeRate: 0 });
  for (const [operation, date] of [['moveClass', '2026-12-15'], ['shiftClass', lessonRef.date]]) {
    const next = planOneTimeClass(schedule, {
      operation, date, fromDate: lessonRef.date, lessonIndex: 0, start: '10:00', end: '11:00',
    }, now);
    const synced = markScheduleDataDirty({ schedules: [schedule] }, { schedules: [next] }, now.getTime()).schedules[0];
    assert.equal(isSyncEntityDirty(synced), true);
    assert.deepEqual(statistics(synced), statistics(schedule));
    assert.deepEqual(synced.tasks.map(task => task.completedDeadline), [original.startAt.getTime(), earlierDeadline, undefined]);
    assert.ok(synced.tasks.every(task => task.lessonRef.date === date && task.lessonRef.start === '10:00'));
    assert.equal(synced.tasks[0].completedAt, completedAt);
    assert.equal(synced.tasks[0].updatedAt, completedAt);
  }
  assert.equal(done.completedDeadline, undefined);
  assert.equal(done.lessonRef.start, '08:30');
});

const doubledMathDay = linking => {
  const schedule = weeklyMath();
  const date = '2026-12-21';
  const [original] = schedule.schedule[0].week1;
  schedule.dateLessons = [{ date, lessons: [original,
    { ...original, timeMode: 'custom', startTime: '10:00', endTime: '11:00' }] }];
  schedule.tasks = linking.buildTaskLessonOptions(schedule, { from: date, horizonDays: 1 }).map((item, index) => ({
    id: String(index), subjectId: 'math', completed: true, completedAt: new Date(2026, 11, 21, 9).getTime(),
    lessonRef: linking.createLessonRefFromOccurrence(schedule, item),
  }));
  return schedule;
};

test('expiring one-time days preserves completion history while current tasks follow their own classes', () => {
  const { planOneTimeClass } = load(path.join(root, 'src/utils/oneTimeClasses.js'), {});
  const { studyReport } = load(path.join(root, 'src/utils/studyReport.js'), {});
  const linking = load(path.join(root, 'src/utils/taskLessonLinking.js'), {});
  const schedule = doubledMathDay(linking);
  const [regular, moved] = schedule.tasks;
  const now = new Date(2026, 11, 29, 12);
  const retained = { date: '2026-12-22', lessons: [{ subjectId: 'bio' }] };
  schedule.dateLessons.push(retained);
  const refFor = date => linking.createLessonRefFromOccurrence(schedule,
    linking.buildTaskLessonOptions(schedule, { from: date, horizonDays: 1 })[0]);
  const recent = { id: 'recent', lessonRef: refFor(retained.date) };
  const current = { id: 'current', lessonRef: refFor('2027-01-04') };
  const open = { id: 'open', subjectId: 'math', lessonRef: moved.lessonRef };
  schedule.tasks.push(recent, current, open);
  const onTimeRate = source => {
    const entries = source.tasks.map(linking.createTaskLessonRefresher(source)).map(task => ({ scheduleId: source.id, task }));
    return studyReport(entries, [], now.getTime()).onTimeRate;
  };
  assert.equal(onTimeRate(schedule), 50);
  for (const operation of ['addClass', 'moveClass', 'shiftClass']) {
    const date = operation === 'shiftClass' ? current.lessonRef.date : '2027-01-05';
    const next = planOneTimeClass(schedule, {
      operation, date, fromDate: current.lessonRef.date, lessonIndex: 0, lesson: { subjectId: 'bio' },
      start: '13:00', end: '14:00',
    }, now);
    assert.equal(next.dateLessons[0], retained, operation);
    assert.equal(onTimeRate(next), 50, operation);
    assert.equal(next.tasks[0], regular);
    assert.equal(next.tasks[1].completedDeadline, new Date(2026, 11, 21, 10).getTime());
    assert.equal(next.tasks[2], recent);
    const historical = { scheduleId: schedule.id, subjectId: 'math', date: '2026-12-21', start: '10:00', end: '11:00' };
    assert.deepEqual(next.tasks[1].lessonRef, historical);
    assert.deepEqual(next.tasks[4].lessonRef, historical);
    assert.equal(linking.refreshTaskLessonRef(next, next.tasks[4]), next.tasks[4]);
    assert.equal(linking.createLessonRefResolver(next)(historical), null);
    if (operation === 'addClass') assert.equal(next.tasks[3], current);
    else {
      assert.equal(next.tasks[3].lessonRef.date, date);
      assert.equal(next.tasks[3].lessonRef.start, '13:00');
    }
  }
  assert.equal(moved.completedDeadline, undefined);
  assert.equal(moved.lessonRef.start, '10:00');
});

test('cleanup keeps the actual past time of a shifted class and ignores unrelated days', t => {
  const scheduleTime = load(path.join(root, 'src/utils/scheduleTime.js'), {});
  const linking = load(path.join(root, 'src/utils/taskLessonLinking.js'), {});
  const { getTaskDeadline } = load(path.join(root, 'src/utils/taskViewFilter.js'), {});
  const { planOneTimeClass, setOneTimeDay } = load(path.join(root, 'src/utils/oneTimeClasses.js'), { './scheduleTime': scheduleTime });
  const date = '2026-12-21';
  const schedule = planOneTimeClass(weeklyMath(), {
    operation: 'shiftClass', date, lessonIndex: 0, start: '10:00', end: '11:00',
  }, new Date(2026, 11, 20));
  const [previous] = linking.buildTaskLessonOptions(schedule, { from: date, horizonDays: 1 });
  const lessonRef = linking.createLessonRefFromOccurrence(schedule, previous);
  schedule.dateLessons.push({ date: 123, lessons: [] });
  schedule.tasks = [{ id: 'late', lessonRef },
    ...linking.buildTaskLessonOptions(schedule, { from: '2026-12-28', horizonDays: 84 }).map((item, index) => ({
      id: String(index), lessonRef: linking.createLessonRefFromOccurrence(schedule, item),
    }))];
  const build = t.mock.method(scheduleTime, 'buildLessonOccurrences');
  const retained = setOneTimeDay(schedule, '2026-12-31', [], new Date(2026, 11, 28));
  assert.deepEqual(retained.dateLessons.map(day => day.date), [date, '2026-12-31']);
  assert.equal(retained.tasks, schedule.tasks);
  assert.equal(build.mock.callCount(), 0);
  const next = setOneTimeDay(retained, '2027-01-01', [], new Date(2026, 11, 29));
  assert.equal(build.mock.callCount(), 2);
  const [task] = next.tasks;
  assert.equal(getTaskDeadline(linking.refreshTaskLessonRef(next, task)), previous.startAt.getTime());
  assert.equal(task.lessonRef.seriesId, undefined);
  assert.equal(task.lessonRef.lessonIndex, undefined);
  assert.ok(next.tasks.slice(1).every((other, index) => other === schedule.tasks[index + 1]));
});

test('deleting one of two classes in the same series detaches only its own tasks', () => {
  const { setOneTimeDay } = load(path.join(root, 'src/utils/oneTimeClasses.js'), {});
  const linking = load(path.join(root, 'src/utils/taskLessonLinking.js'), {});
  const schedule = doubledMathDay(linking);
  const [{ date, lessons }] = schedule.dateLessons;
  const now = new Date(2026, 11, 21, 12);
  const [regular, moved] = schedule.tasks;
  const dateOnly = { id: 'date', lessonRef: { date, scheduleId: schedule.id } };
  const other = { ...regular, id: 'foreign', lessonRef: { ...regular.lessonRef, scheduleId: 'other' } };
  schedule.tasks.push(dateOnly, other);
  const deadlines = [new Date(2026, 11, 21, 8, 30), new Date(2026, 11, 21, 10)];
  for (const removed of [0, 1]) {
    const result = setOneTimeDay(schedule, date, lessons.map((lesson, i) => i === removed ? null : lesson), now);
    const task = result.tasks[removed];
    assert.equal(task.lessonRef, undefined);
    assert.equal(task.subjectId, 'math');
    assert.equal(task.completedDeadline, deadlines[removed].getTime());
    assert.equal(result.tasks[1 - removed], schedule.tasks[1 - removed]);
    assert.equal(result.tasks[2], dateOnly);
    assert.equal(result.tasks[3], other);
    assert.equal(linking.refreshScheduleTaskRefs(result), result);
  }
  const edited = setOneTimeDay(schedule, date, [{ ...lessons[0], room: '205' }, lessons[1]], now);
  assert.equal(edited.tasks, schedule.tasks);
  const replaced = setOneTimeDay(schedule, date, [{ ...lessons[0], subjectId: 'bio' }, lessons[1]], now);
  assert.equal(replaced.tasks, schedule.tasks);
  assert.equal(regular.lessonRef.start, '08:30');
  assert.equal(moved.lessonRef.start, '10:00');
});

test('restoring a regular day removes only one-time class links, including older refs without an index', () => {
  const { restoreRegularDay } = load(path.join(root, 'src/utils/oneTimeClasses.js'), {});
  const linking = load(path.join(root, 'src/utils/taskLessonLinking.js'), {});
  const schedule = doubledMathDay(linking);
  const [regular, moved] = schedule.tasks;
  const legacy = { ...moved, id: 'old', lessonRef: { ...moved.lessonRef, lessonIndex: undefined } };
  schedule.tasks.push(legacy);
  const result = restoreRegularDay(schedule, moved.lessonRef.date);
  assert.equal(result.tasks[0], regular);
  assert.equal(result.tasks[1].lessonRef, undefined);
  assert.equal(result.tasks[2].lessonRef, undefined);
  assert.equal(result.tasks[2].completedDeadline, new Date(2026, 11, 21, 10).getTime());
});

test('restoring a retimed class keeps the link and the deadline used when the task was completed', () => {
  const { planOneTimeClass, restoreRegularDay } = load(path.join(root, 'src/utils/oneTimeClasses.js'), {});
  const linking = load(path.join(root, 'src/utils/taskLessonLinking.js'), {});
  const date = '2026-12-21';
  const schedule = planOneTimeClass(weeklyMath(), {
    operation: 'shiftClass', date, lessonIndex: 0, start: '10:00', end: '11:00',
  }, new Date(2026, 11, 20));
  const [classAtTen] = linking.buildTaskLessonOptions(schedule, { from: date, horizonDays: 1 });
  const completedAt = new Date(2026, 11, 21, 9).getTime();
  schedule.tasks = [{ id: 'done', completed: true, completedAt,
    lessonRef: linking.createLessonRefFromOccurrence(schedule, classAtTen) }];
  const [restored] = restoreRegularDay(schedule, date).tasks;
  assert.equal(restored.lessonRef.start, '08:30');
  assert.equal(restored.completedDeadline, classAtTen.startAt.getTime());
  assert.equal(restored.completedAt, completedAt);
});

test('old refs with no position use the class time to disambiguate a series on a one-time day', () => {
  const linking = load(path.join(root, 'src/utils/taskLessonLinking.js'), {});
  const schedule = doubledMathDay(linking);
  const [regular, moved] = schedule.tasks.map(task => task.lessonRef);
  const old = { ...moved, lessonIndex: undefined };
  const ambiguous = { ...old, start: undefined, end: undefined };
  const resolve = linking.createLessonRefResolver(schedule);
  for (const lookup of [resolve, ref => linking.resolveOccurrenceFromLessonRef(schedule, ref)]) {
    assert.equal(lookup(old).lessonIndex, moved.lessonIndex);
    assert.equal(lookup(ambiguous), null);
  }
  assert.equal(linking.areLessonRefsSame(old, moved, schedule), true);
  assert.equal(linking.areLessonRefsSame(old, regular, schedule), false);
});

test('two classes of the same series at the same time require an explicit position', () => {
  const linking = load(path.join(root, 'src/utils/taskLessonLinking.js'), {});
  const schedule = doubledMathDay(linking);
  const [{ lessons }] = schedule.dateLessons;
  lessons[0] = { ...lessons[1] };
  const second = schedule.tasks[1].lessonRef;
  const first = { ...second, lessonIndex: 0 };
  const ambiguous = { ...second, lessonIndex: undefined };
  const resolve = linking.createLessonRefResolver(schedule);
  for (const lookup of [resolve, ref => linking.resolveOccurrenceFromLessonRef(schedule, ref)]) {
    assert.equal(lookup(ambiguous), null);
    assert.equal(lookup(first).lessonIndex, 0);
    assert.equal(lookup(second).lessonIndex, 1);
  }
  assert.equal(linking.areLessonRefsSame(ambiguous, first, schedule), false);
  assert.equal(linking.areLessonRefsSame(ambiguous, second, schedule), false);
});

test('restoring a regular class refreshes its position when its time stays the same', () => {
  const { restoreRegularDay } = load(path.join(root, 'src/utils/oneTimeClasses.js'), {});
  const linking = load(path.join(root, 'src/utils/taskLessonLinking.js'), {});
  const schedule = weeklyMath();
  const date = '2026-12-21';
  const [math] = schedule.schedule[0].week1;
  const bio = { subjectId: 'bio', timeMode: 'custom', startTime: '10:00', endTime: '11:00' };
  schedule.schedule[0].week1.push(bio);
  schedule.dateLessons = [{ date, lessons: [bio, { ...math, timeMode: 'slot', slotNumber: 1 }] }];
  const [original] = linking.buildTaskLessonOptions(schedule, { from: date, horizonDays: 1, subjectId: 'math' });
  assert.equal(original.lessonIndex, 1);
  schedule.tasks = [{ id: 'task', lessonRef: linking.createLessonRefFromOccurrence(schedule, original) }];
  const [restored] = restoreRegularDay(schedule, date).tasks;
  assert.equal(restored.lessonRef.lessonIndex, 0);
  assert.equal(restored.lessonRef.start, original.timeInfo.start);
});

test('older tasks follow a single recurring class after it moves to a different slot', () => {
  const linking = load(path.join(root, 'src/utils/taskLessonLinking.js'), {});
  const schedule = weeklyMath();
  const [original] = linking.buildTaskLessonOptions(schedule, { from: '2026-12-14', horizonDays: 1 });
  const ref = linking.createLessonRefFromOccurrence(schedule, original);
  schedule.schedule[0].week1.unshift({ subjectId: 'bio' });
  const current = linking.resolveOccurrenceFromLessonRef(schedule, ref);
  assert.equal(current.lessonIndex, 1);
  assert.deepEqual(linking.createLessonRefResolver(schedule)(ref), current);
  assert.equal(linking.areLessonRefsSame(ref, linking.createLessonRefFromOccurrence(schedule, current), schedule), true);
});

test('the task catalogue shares one set of slots across all twelve weeks', t => {
  const scheduleTime = load(path.join(root, 'src/utils/scheduleTime.js'), {});
  const slots = t.mock.method(scheduleTime, 'buildScheduleSlots');
  const linking = load(path.join(root, 'src/utils/taskLessonLinking.js'), { './scheduleTime': scheduleTime });
  const week = Array.from({ length: 12 }, (_, index) => [`week${index + 1}`, [
    { subjectId: 'math', timeMode: 'slot', slotNumber: 2 },
  ]]);
  const [group] = linking.buildScheduleLessonGroups({
    ...weeklyMath(), repeat: 12, schedule: Array.from({ length: 7 }, () => Object.fromEntries(week)),
    slotDurations: [55, 45], breaks: [10],
  });
  assert.equal(group.occurrenceCount, 84);
  assert.ok(group.positions.every(position => position.timeInfo.start === '09:35'));
  assert.equal(slots.mock.callCount(), 1);
});

test('task class options use local calendar dates west of UTC', t => {
  const { buildTaskLessonOptions } = load(path.join(root, 'src/utils/taskLessonLinking.js'), {});
  setTestTimeZone(t, 'America/Los_Angeles');
  const search = (from, horizonDays) => buildTaskLessonOptions(weeklyMath(), {
    from, horizonDays, pastDays: 21, includePast: false, maxOccurrences: 1,
  }).map(item => item.startAt);
  const monday = new Date(2026, 11, 14, 8, 30);
  assert.deepEqual(search('2026-12-14', 1), [monday]);
  assert.deepEqual(search(monday, 7), []);
  assert.deepEqual(search(monday, 8), [new Date(2026, 11, 21, 8, 30)]);
});

test('date-only tasks expire at the next midnight even when their own day starts at 01:00', t => {
  const { getTaskDeadline } = load(path.join(root, 'src/utils/taskViewFilter.js'), {});
  setTestTimeZone(t, 'America/Santiago');
  const deadline = getTaskDeadline({ lessonRef: { date: '2026-09-06' } });
  assert.equal(deadline, new Date(2026, 8, 7).getTime());
});

test('linked tasks share one occurrence lookup and heading per date, ordered by class time and creation time', async t => {
  const scheduleTime = load(path.join(root, 'src/utils/scheduleTime.js'), {});
  const { getLocalISODate } = load(path.join(root, 'src/utils/taskLessonLinking.js'), {});
  const buildLessonOccurrences = t.mock.method(scheduleTime, 'buildLessonOccurrences');
  const dayFormatting = t.mock.method(Date.prototype, 'toLocaleDateString');
  const date = scheduleTime.getLastMondayDate();
  date.setDate(date.getDate() + 14);
  const monday = getLocalISODate(date);
  date.setDate(date.getDate() + 1);
  const tuesday = getLocalISODate(date);
  const makeTask = (id, date, createdAt, lessonIndex) => ({
    id, text: id, subjectId: 'math', createdAt,
    lessonRef: { scheduleId: 'schedule', date, lessonIndex, ...(lessonIndex != null && { start: '12:00' }) },
  });
  const customClass = (startTime, endTime) => ({ subjectId: 'math', timeMode: 'custom', startTime, endTime });
  const tasks = await mountTasks(t, 'web', {
    scheduleTime,
    scheduleFields: {
      starting_week: monday,
      schedule: [
        { week1: [customClass('09:00', '09:45'), customClass('10:00', '10:45')] },
        { week1: [customClass('11:00', '11:45')] },
      ],
    },
    taskList: [
      makeTask('later-class', monday, 5, 1),
      makeTask('earlier-class-older', monday, 1, 0),
      makeTask('date-only', monday, 6),
      makeTask('earlier-class-newer', monday, 4, 0),
      makeTask('next-day', tuesday, 3, 0),
    ],
  });
  const rows = tasks.tree.root.findByType('List').props.data;
  assert.deepEqual(
    rows.filter(row => row.type === 'task').map(({ entry: { task } }) => [task.id, task.lessonRef.start]),
    [['earlier-class-newer', '09:00'], ['earlier-class-older', '09:00'], ['later-class', '10:00'],
      ['date-only', undefined], ['next-day', '11:00']],
  );
  assert.equal(buildLessonOccurrences.mock.callCount(), 2);
  assert.equal(dayFormatting.mock.calls.filter(({ arguments: [, options] }) => options?.weekday === 'short').length, 2);
});

test('the desktop date and subject action opens a blank draft without entering text', async t => {
  const tasks = await mountTasks(t, 'web', { placement: 'sidebar' });
  const choose = tasks.tree.root.findAllByType('AppButton').find(node => node.props.label === 'Вибрати дату або предмет');
  assert.notEqual(choose.props.disabled, true);
  await act(async () => choose.props.onPress());
  const editor = tasks.tree.root.findByType('Editor');
  assert.equal(editor.props.task, null);
  assert.equal(editor.props.visible, true);
  assert.equal(editor.props.presentation, 'panel');
  assert.equal(tasks.updateCount(), 0);
});

test('phone header houses the status filter with list clearance, avoids duplicate counts, and keeps title height stable', async t => {
  const { tree } = await mountTasks(t, 'ios', {
    otherSchedules: [{ id: 'other', name: 'Other', tasks: [] }],
    taskList: [
      { id: 'open', text: 'Open task', createdAt: 2 },
      { id: 'done', text: 'Done task', createdAt: 1, completed: true },
    ],
  });
  const headerContainer = tree.root.findByProps({ testID: 'tasks-phone-header' });
  const headerHeight = flattenStyle(headerContainer.props.style).height;
  // topInset(24) + top(10) + row1(44) + gap(12) + filter(44) + bottom(12) = 146
  assert.equal(headerHeight, 146);

  const filterButtons = headerContainer.findAllByType('Pressable').filter(node => node.props.accessibilityRole === 'tab');
  assert.equal(filterButtons.length, 3, 'status filter lives inside the blurred phone header');
  assert.deepEqual(filterButtons.map(node => node.props.accessibilityLabel), ['Усі, 2', 'Активні, 1', 'Виконані, 1']);
  const scheduleFilterPressable = headerContainer
    .findAllByType('Pressable')
    .find(node => typeof node.props.accessibilityLabel === 'string' && node.props.accessibilityLabel.startsWith(i18n.t('tasks.filter.title', 'uk')));
  const viewOptionsPressable = headerContainer
    .findAllByType('Pressable')
    .find(node => typeof node.props.accessibilityLabel === 'string' && node.props.accessibilityLabel.startsWith(i18n.t('tasks.view.title', 'uk')));
  assert.ok(scheduleFilterPressable, 'iOS schedule selector renders in phone header');
  assert.ok(viewOptionsPressable, 'iOS view-options filter button renders in phone header');
  const schedulePressableStyle = flattenStyle(
    typeof scheduleFilterPressable.props.style === 'function'
      ? scheduleFilterPressable.props.style({ pressed: false })
      : scheduleFilterPressable.props.style,
  );
  const viewOptionsPressableStyle = flattenStyle(
    typeof viewOptionsPressable.props.style === 'function'
      ? viewOptionsPressable.props.style({ pressed: false })
      : viewOptionsPressable.props.style,
  );
  assert.equal(schedulePressableStyle.flexShrink, 1, 'schedule selector pill shrinks to keep the filter button visible');
  assert.equal(schedulePressableStyle.minWidth, 0);
  assert.equal(viewOptionsPressableStyle.flexShrink, 0, 'view-options filter button never shrinks off-screen');
  assert.equal(
    headerContainer.findAllByType('Text').some(node => String(node.props.children).includes('Не виконано:')),
    false,
    'no duplicate plain-text summary repeats the filter counts',
  );

  const listStyle = flattenStyle(tree.root.findByType('List').props.contentContainerStyle);
  assert.equal(listStyle.paddingTop, headerHeight + 10, 'list content starts below the glass header with breathing room');
  const content = headerContainer.findAll(node => node.type === 'View' && !node.props.testID && node.props.onLayout)[0];
  await act(async () => content.props.onLayout({ nativeEvent: { layout: { height: 174.5 } } }));
  assert.equal(flattenStyle(headerContainer.props.style).height, 175);
  assert.equal(flattenStyle(tree.root.findByType('List').props.contentContainerStyle).paddingTop, 185);

  // Filtering to open when all tasks are completed shows a clear empty state while keeping the filter accessible.
  const allDone = await mountTasks(t, 'ios', {
    taskList: [{ id: 'done', text: 'Done task', createdAt: 1, completed: true }],
  });
  const doneFilters = allDone.tree.root.findAllByType('Pressable').filter(node => node.props.accessibilityRole === 'tab');
  await act(async () => doneFilters[1].props.onPress());
  assert.equal(allDone.tree.root.findAllByType('List').length, 0);
  assert.ok(allDone.tree.root.findAllByType('Text').some(node => node.props.children === i18n.t('tasks.all_done_title', 'uk')));
  assert.equal(allDone.tree.root.findAllByType('Pressable').filter(node => node.props.accessibilityRole === 'tab').length, 3);
  await act(async () => doneFilters[2].props.onPress());
  assert.equal(allDone.tree.root.findByType('List').props.data.filter(row => row.type === 'task').length, 1);
});

test('active view options keep their count inside the phone filter button on every platform', async t => {
  for (const platform of ['ios', 'android']) {
    const { tree } = await mountTasks(t, platform, {
      viewPreferences: { onlyWithLinks: true, completedAtBottom: true },
    });
    const header = tree.root.findByProps({ testID: 'tasks-phone-header' });
    const button = header.findAll(node => typeof node.props.accessibilityLabel === 'string'
      && node.props.accessibilityLabel.startsWith(`${i18n.t('tasks.view.title', 'uk')}: `))[0];
    assert.ok(button, platform);
    const count = button.props.accessibilityLabel.split(': ')[1];
    const surface = platform === 'ios' ? button.findByType('AppGlass') : button;
    const surfaceStyle = flattenStyle(typeof surface.props.style === 'function' ? surface.props.style({ pressed: false }) : surface.props.style);
    assert.equal(surfaceStyle.flexDirection, 'row', `${platform}: the count sits beside the icon`);
    assert.ok(surface.findAll(node => node.type === 'Text' && String(node.props.children) === count).length > 0,
      `${platform}: the count renders inside the button surface`);
    assert.equal(button.findAll(node => flattenStyle(node.props.style).position === 'absolute').length, 0,
      `${platform}: nothing hangs off the button`);
  }
});

test('Premium exposes the focus timer, report and bulk editing with the assistant disabled', async t => {
  const { tree } = await mountTasks(t, 'ios', { isPremium: true, assistantEnabled: false });
  const button = tree.root.findAllByType('Button').find(node => node.props.accessibilityLabel === 'Планування та навчання');
  await act(async () => button.props.onPress());
  const menu = tree.root.findByType('PlanningMenu').props;
  assert.deepEqual(menu.items.map(item => item.key), ['week', 'focus', 'report', 'duplicate', 'bulk']);
});

test('study links respect the bulk editing entitlement, and timer notification links still work', async t => {
  const free = await mountTasks(t, 'ios');
  await free.routeParams({ study: 'bulk' });
  assert.equal(free.tree.root.findAllByType('StudySheet').length, 0);
  await free.routeParams({ study: 'report' });
  assert.equal(free.tree.root.findByType('StudySheet').props.isPremium, false);
  const paid = await mountTasks(t, 'ios', { isPremium: true });
  await paid.routeParams({ study: 'unknown' });
  assert.equal(paid.tree.root.findAllByType('StudySheet').length, 0);
  for (const params of [{ study: 'report' }, { study: 'bulk' }, { focus: '1' }]) {
    await paid.routeParams(params);
    assert.equal(paid.tree.root.findByType('StudySheet').props.page, params.study || 'focus');
    assert.deepEqual(paid.clearedParams.at(-1), { study: undefined, focus: undefined });
  }
});

test('the deadline warning advances to overdue without a task edit', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: new Date(2026, 11, 16, 8, 59).getTime() });
  const task = { id: 'task', text: 'Read', lessonRef: { scheduleId: 'schedule', date: '2026-12-16', start: '09:00' } };
  const { tree } = await mountTasks(t, 'ios', { isPremium: true, taskList: [task] });
  const labels = () => tree.root.findAllByType('Text').map(node => node.props.children);
  const chip = label => {
    const text = tree.root.findAllByType('Text').find(node => node.props.children === label);
    return [flattenStyle(text.parent.props.style).backgroundColor, flattenStyle(text.props.style).color];
  };
  assert.ok(labels().includes('До дедлайну менш як доба'));
  assert.notEqual(chip('До дедлайну менш як доба')[0], '#FFFFFF');
  await act(async () => t.mock.timers.tick(60010));
  assert.ok(labels().includes('Прострочено'));
  assert.deepEqual(chip('Прострочено'), ['#FFFFFF', '#B91C1C'], 'an overdue task stands out from the other chips');
});

test('all procedural backgrounds render on linked and completed tasks with independent gradients', async t => {
  const { DEFAULT_PATTERN, PATTERN_KINDS } = require('../src/config/classPatterns.js');
  const tasks = await mountTasks(t, 'android', { taskList: [
    { id: 'task', subjectId: 'math', text: 'Read' },
    { id: 'done', completed: true, text: 'Write', lessonRef: { subjectId: 'math', scheduleId: 'schedule', date: '2026-12-30' } },
  ] });
  const drawings = new Set();
  for (const kind of PATTERN_KINDS) {
    const pattern = { ...DEFAULT_PATTERN, kind, rotation: 310, zoom: 85, x: -10, y: 37,
      base: { colors: ['#112233', '#221144'], angle: 45 }, ink: { colors: ['#663399', '#445588'], angle: 120 } };
    await tasks.refreshSchedules({ subjects: [{ id: 'math', name: 'Math', icon: 'math', typeColor: 'gradient', pattern }] });
    const cards = tasks.tree.root.findAllByType('Gradient');
    assert.equal(cards.length, 2);
    const ids = new Set();
    for (const card of cards) {
      assert.equal(card.props.gradient, null);
      assert.equal(card.findAllByType('SubjectPattern').length, 0);
      const svg = card.findByType('Svg');
      const ink = svg.findByType('Path');
      assert.match(ink.props.transform, /rotate\(310\) scale\(0.85\)/);
      drawings.add(ink.props.d);
      for (const grad of svg.findAllByType('LinearGradient')) ids.add(grad.props.id);
      assert.ok(ids.has((ink.props.fill === 'none' ? ink.props.stroke : ink.props.fill).slice(5, -1)));
    }
    assert.equal(ids.size, 4);
  }
  assert.equal(drawings.size, PATTERN_KINDS.length);
});
