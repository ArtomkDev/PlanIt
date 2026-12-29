const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;

const pointer = { hovered: false, pressed: false };
const Pressable = React.forwardRef(function Pressable({ style, children, ...props }, ref) {
  return React.createElement('Pressable', {
    ref, ...props, style: typeof style === 'function' ? style(pointer) : style,
  }, typeof children === 'function' ? children(pointer) : children);
});

// A shared value is a plain box and every timing is kept as data, so a test reads what the sidebar scheduled.
const sharedValues = [];
const reanimated = {
  View: 'AnimatedView',
  Easing: { bezier: (...points) => ({ points }) },
  useSharedValue: initial => {
    const ref = React.useRef(null);
    if (!ref.current) {
      ref.current = { value: initial };
      sharedValues.push(ref.current);
    }
    return ref.current;
  },
  useAnimatedStyle: factory => factory(),
  withDelay: (delay, animation) => ({ delay, ...animation }),
  withTiming: (to, { duration }) => ({ to, duration }),
};

const environment = {
  reduceMotion: false,
  height: 900,
  preferences: [],
  place: {
    user: { uid: 'u1' }, guest: false, global: { theme: ['light', 'blue'] }, schedule: { id: 's1', name: 'Group' }, schedules: [], lang: 'en',
  },
};

const mocks = {
  'react-native': {
    Platform: { OS: 'web', isPad: false },
    Pressable, ScrollView: 'ScrollView', Text: 'Text', View: 'View',
    StyleSheet: { create: value => value, hairlineWidth: 1 },
  },
  'react-native-reanimated': reanimated,
  'phosphor-react-native': {
    Bell: 'Bell', CaretUpDown: 'CaretUpDown', SidebarSimple: 'SidebarSimple', SignIn: 'SignIn',
    CaretLeft: 'CaretLeft', CaretRight: 'CaretRight', ShareNetwork: 'ShareNetwork',
  },
  '../context/ScheduleProvider': {
    useScheduleData: () => environment.place,
    useScheduleActions: () => ({ setGlobalDraft: update => { environment.place.global = update(environment.place.global); } }),
    useScheduleLayout: () => ({ setSidebarPreference: value => environment.preferences.push(value) }),
  },
  '../context/BottomSheetPresentationContext': { useBottomSheetPresentation: () => ({ hasPresentedSheets: false }) },
  '../context/ScheduleDateContext': { useScheduleDate: () => ({ visibleDate: new Date(2026, 10, 12), requestDate() {} }) },
  '../context/TaskScheduleFilterContext': { useTaskScheduleFilter: () => null },
  '../components/ScheduleIcon': { __esModule: true, default: 'ScheduleIcon' },
  '../components/ui/IconButton': {
    __esModule: true,
    default: props => React.createElement('Pressable', props),
  },
  '../components/ui/PlanItWordmark': { __esModule: true, default: 'Wordmark' },
  '../components/modals/ImportScheduleModal': { __esModule: true, default: 'ImportScheduleModal' },
  '../pages/Schedule/components/SchedulePickerSheet': { __esModule: true, default: 'Picker' },
  '../components/ui/AccountAvatar': { CurrentAccountIcon: 'CurrentAccountIcon' },
  '../hooks/useCoarsePointer': { __esModule: true, default: () => false },
  '../hooks/useNotifications': { __esModule: true, default: () => ({ unreadCount: 2 }) },
  '../hooks/useReducedMotionPreference': { __esModule: true, default: () => environment.reduceMotion },
  '../hooks/useWindowClass': {
    __esModule: true, default: () => ({ windowClass: 'large', supportsWideLayout: true, height: environment.height }),
  },
  './navigationMetrics': { getNavigationPlacement: () => 'sidebar' },
  '../../context/ScheduleProvider': { useScheduleData: () => environment.place },
  '../../utils/i18n': { t: key => key === 'locale' ? 'en-US' : key },
  '../utils/scheduleColors': { resolveScheduleColor: () => '#336699', scheduleColorWithAlpha: color => color },
  '../utils/i18n': { t: key => key === 'locale' ? 'en-US' : key },
};

const compiled = new Map();
function load(relative) {
  const filename = path.resolve(__dirname, '..', relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (name in mocks) return mocks[name];
    if (!name.startsWith('.')) return original(name);
    const target = path.resolve(path.dirname(filename), name);
    const resolved = [target, target + '.js', target + '.jsx'].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
    return load(path.relative(path.resolve(__dirname, '..'), resolved));
  };
  if (!compiled.has(filename)) {
    compiled.set(filename, babel.transformFileSync(filename, {
      configFile: false, babelrc: false,
      plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
    }).code);
  }
  mod._compile(compiled.get(filename), filename);
  return mod.exports;
}

const PlanItSidebar = load('src/navigation/PlanItSidebar.jsx').default;
const { RAIL_WIDTH, SIDEBAR_WIDTH } = load('src/config/layoutMetrics.js');

const flatten = style => Object.assign({}, ...[].concat(style).flat(Infinity).filter(Boolean));
const icon = () => React.createElement('Icon');
const routes = ['ScheduleTab', 'TasksTab', 'SettingsTab'].map(name => ({ key: `${name}-key`, name }));
const props = {
  state: { routes, index: 0 },
  descriptors: Object.fromEntries(routes.map(route => [route.key, { options: { title: route.name, tabBarIcon: icon } }])),
  navigation: { emit: () => ({ defaultPrevented: false }), navigate() {} },
  insets: { left: 0, top: 0, bottom: 0 },
  notificationsAnchorRef: React.createRef(),
  onOpenNotifications() {},
};

const clocks = new WeakSet();

async function mount(t, variant) {
  sharedValues.length = 0;
  environment.preferences.length = 0;
  environment.reduceMotion = false;
  if (!clocks.has(t)) {
    clocks.add(t);
    t.mock.timers.enable({ apis: ['setTimeout'] });
  }
  let tree;
  let mounted = true;
  await act(async () => { tree = create(React.createElement(PlanItSidebar, { ...props, variant })); });
  t.after(() => mounted && act(async () => tree.unmount()));
  const view = {
    tree,
    unmount: () => act(async () => { mounted = false; tree.unmount(); }),
    update: variant => act(async () => tree.update(React.createElement(PlanItSidebar, { ...props, variant }))),
    tick: ms => act(async () => t.mock.timers.tick(ms)),
    root: () => tree.root.findAll(node => node.type === 'AnimatedView' && flatten(node.props.style).paddingTop !== undefined)[0],
    // Visible labels only: rail tooltips name the buttons too.
    labels: () => {
      const tooltipTexts = new Set(view.tooltips().flatMap(tooltip => tooltip.findAllByType('Text')));
      return tree.root.findAllByType('Text').filter(node => !tooltipTexts.has(node)).map(node => node.props.children);
    },
    wordmarks: () => tree.root.findAllByType('Wordmark').length,
    button: label => tree.root.findAll(node => node.type === 'Pressable' && node.props.accessibilityLabel === label)[0],
    tooltips: () => tree.root.findAll(node => node.type === 'AnimatedView' && node.props['aria-hidden'] === true),
  };
  return view;
}

test('the sidebar can return from either import source and switch to the other one', async t => {
  const sidebar = await mount(t, 'sidebar');
  const picker = () => sidebar.tree.root.findByType('Picker').props;
  const modal = () => sidebar.tree.root.findByType('ImportScheduleModal').props;
  await act(async () => sidebar.button('schedule.header.switch_schedule: Group').props.onPress());
  for (const mode of ['recognition', 'code']) {
    assert.equal(picker().visible, true);
    await act(async () => { picker().onClose(); picker().onImportSchedule(mode); });
    assert.equal(picker().visible, false);
    assert.equal(modal().visible, true);
    assert.equal(modal().initialRecognition, mode === 'recognition');
    await act(async () => { modal().onClose(); modal().onBackToPicker(); });
    assert.equal(modal().visible, false);
    assert.equal(picker().visible, true);
  }
});

test('the current schedule shows when sharing starts and stops in the sidebar and rail', async t => {
  t.after(() => { delete environment.place.publishedScheduleIds; });
  for (const variant of ['sidebar', 'rail']) {
    const view = await mount(t, variant);
    const mark = () => view.tree.root.findAllByType('ShareNetwork');
    assert.equal(mark().length, 0);
    environment.place.publishedScheduleIds = new Set(['s1']);
    await view.update(variant);
    assert.equal(mark().length, 1);
    assert.ok(view.button('schedule.header.switch_schedule: Sharing live · Group'));
    environment.place.publishedScheduleIds = new Set();
    await view.update(variant);
    assert.equal(mark().length, 0);
    assert.ok(view.button('schedule.header.switch_schedule: Group'));
  }
});

test('choosing a schedule in the sidebar clears an assistant target from a widget or task filter', async t => {
  const original = environment.place.global;
  t.after(() => { environment.place.global = original; });
  const sidebar = await mount(t, 'sidebar');
  const assistant = { key: 'assistant', name: 'AssistantTab', params: { scheduleId: 'live', voiceRequest: 123 } };
  const navigate = t.mock.fn();
  const render = () => React.createElement(PlanItSidebar, {
    ...props, variant: 'sidebar', state: { routes: [...routes, assistant], index: routes.length },
    navigation: { ...props.navigation, navigate },
    descriptors: { ...props.descriptors, assistant: { options: { title: 'Assistant', tabBarIcon: icon } } },
  });
  await act(async () => sidebar.tree.update(render()));
  const picker = () => sidebar.tree.root.findByType('Picker').props;
  await act(async () => picker().onSelectSchedule('personal'));
  assert.equal(environment.place.global.currentScheduleId, 'personal');
  assert.deepEqual(navigate.mock.calls[0].arguments, ['AssistantTab', { scheduleId: undefined, voiceRequest: undefined }]);
  assistant.params = {};
  await act(async () => sidebar.tree.update(render()));
  assert.equal(picker().onSelectSchedule, undefined);
});

test('the sidebar and the rail share one layout, so icons stay where they are', async t => {
  const sidebar = await mount(t, 'sidebar');
  const rail = await mount(t, 'rail');
  const sidebarRoot = flatten(sidebar.root().props.style);
  const railRoot = flatten(rail.root().props.style);
  assert.deepEqual([sidebarRoot.width, railRoot.width], [SIDEBAR_WIDTH, RAIL_WIDTH]);
  assert.equal(sidebarRoot.paddingLeft, railRoot.paddingLeft);
  assert.equal(RAIL_WIDTH - railRoot.paddingLeft - railRoot.paddingRight, 44, 'a rail item is a 44 px square');

  assert.ok(sidebar.wordmarks() === 1 && rail.wordmarks() === 0);
  const appIcons = view => view.tree.root.findAll(node => node.props.dataSet?.planitAppIcon);
  assert.equal(appIcons(sidebar).length, 0, 'the expanded header keeps only the PlanIt wordmark beside the toggle');
  assert.equal(appIcons(rail).length, 0);
  for (const label of ['ScheduleTab', 'TasksTab', 'settings.menu.notifications.title', 'SettingsTab']) {
    assert.ok(sidebar.labels().includes(label), label);
  }
  assert.equal(rail.labels().includes('ScheduleTab'), false, 'the rail names its buttons in tooltips');
  assert.equal(rail.tooltips().length, 5, 'three tabs, notifications and account use rail tooltips');
  assert.equal(rail.button('main_layout.expand_sidebar').props.tooltip, 'main_layout.expand_sidebar');
  const scheduleTip = rail.tooltips().find(tooltip => tooltip.findByType('Text').props.children === 'ScheduleTab');
  assert.equal(scheduleTip.findAll(node => node.props.shortcut === 'G S').length, 1, 'the tooltip draws the keys apart from the name');
  assert.equal(sidebar.tooltips().length, 0);
  const tooltipTop = flatten(rail.tooltips()[0].props.style);
  assert.equal(tooltipTop.top + tooltipTop.height / 2, 22, 'the tooltip is centered on its 44 px item');
});

test('one fixed toggle keeps focus through a quick reversal and a completed collapse', async t => {
  const view = await mount(t, 'sidebar');
  const toggle = view.button('main_layout.collapse_sidebar');
  const press = () => act(async () => toggle.props.onPress());
  assert.equal(toggle.props['aria-expanded'], true);
  assert.equal(toggle.props.shortcut, 'Ctrl+\\');
  await press();
  await view.update('rail');
  assert.equal(view.button('main_layout.expand_sidebar'), toggle);
  assert.equal(toggle.props['aria-expanded'], false);
  await view.tick(30);
  await press();
  await view.update('sidebar');
  await view.tick(100);
  assert.equal(view.button('main_layout.collapse_sidebar'), toggle);
  assert.equal(view.wordmarks(), 1);
  await press();
  await view.update('rail');
  await view.tick(400);
  assert.equal(view.button('main_layout.expand_sidebar'), toggle);
  assert.equal(view.wordmarks(), 0);
  assert.deepEqual(environment.preferences, ['collapsed', 'auto', 'collapsed']);
});

test('a shorter window keeps the selected week after browsing another month and scrolls below the toggle', async t => {
  t.after(() => { environment.height = 900; });
  const view = await mount(t, 'sidebar');
  const days = () => view.tree.root.findAll(node => node.type === 'Pressable' && 'aria-pressed' in node.props);
  const selected = () => days().find(day => day.props['aria-pressed'])?.props.accessibilityLabel;
  const date = selected();
  assert.equal(days().length, 42);
  for (let i = 0; i < 2; i++) await act(async () => view.button('schedule.calendar.next_month').props.onPress());
  assert.equal(selected(), undefined);
  environment.height = 600;
  await view.update('sidebar');
  assert.equal(days().length, 7);
  assert.equal(selected(), date);
  environment.height = 360;
  await view.update('sidebar');
  const scroll = view.tree.root.findByType('ScrollView');
  assert.ok(scroll.findByProps({ accessibilityLabel: 'SettingsTab' }));
  assert.equal(scroll.findAllByProps({ accessibilityLabel: 'main_layout.collapse_sidebar' }).length, 0);
});

test('the account item shows the signed-in account avatar in the sidebar and the rail', async t => {
  for (const variant of ['sidebar', 'rail']) {
    const view = await mount(t, variant);
    assert.equal(view.button('settings.menu.account_settings.title').findByType('CurrentAccountIcon').props.size, 20);
  }
});

test('collapsing keeps the labels until they have faded, then the width shrinks', async t => {
  const view = await mount(t, 'sidebar');
  const [progress, labels] = sharedValues;
  assert.deepEqual([progress.value, labels.value], [1, 1]);

  await act(async () => view.button('main_layout.collapse_sidebar').props.onPress());
  await view.update('rail');
  assert.deepEqual(labels.value, { delay: 0, to: 0, duration: 80 });
  assert.deepEqual(progress.value, { delay: 80, to: 0, duration: 240 });
  assert.equal(view.wordmarks(), 1, 'the sidebar layout stays while the labels fade');

  await view.tick(79);
  assert.equal(view.wordmarks(), 1);
  await view.tick(1);
  assert.equal(view.wordmarks(), 0);
  assert.equal(view.labels().includes('ScheduleTab'), false);
  assert.equal(environment.preferences.length, 1);
});

test('expanding grows the width at once and fades the labels in after 80 ms', async t => {
  const view = await mount(t, 'rail');
  const [progress, labels] = sharedValues;
  assert.deepEqual([progress.value, labels.value], [0, 0]);

  await act(async () => view.button('main_layout.expand_sidebar').props.onPress());
  await view.update('sidebar');
  assert.deepEqual(progress.value, { delay: 0, to: 1, duration: 240 });
  assert.deepEqual(labels.value, { delay: 80, to: 1, duration: 120 });
  assert.equal(view.wordmarks(), 1);
  assert.equal(view.tooltips().length, 0);
});

test('a layout change nobody clicked, such as a window resize, snaps without motion', async t => {
  const view = await mount(t, 'sidebar');
  const [progress, labels] = sharedValues;
  await view.update('rail');
  assert.deepEqual([progress.value, labels.value], [0, 0]);
  assert.equal(view.wordmarks(), 0, 'the layout switches in the same frame');
  await view.update('sidebar');
  assert.deepEqual([progress.value, labels.value], [1, 1]);
  assert.equal(view.wordmarks(), 1);
});

test('reduced motion switches at once even after a click', async t => {
  const view = await mount(t, 'sidebar');
  environment.reduceMotion = true;
  await view.update('sidebar');
  const [progress, labels] = sharedValues;
  await act(async () => view.button('main_layout.collapse_sidebar').props.onPress());
  await view.update('rail');
  assert.deepEqual([progress.value, labels.value], [0, 0]);
  assert.equal(view.wordmarks(), 0);
});

// A tooltip's shared value holds the timing it was last given; its target says whether it shows.
const targets = () => sharedValues.slice(2).map(value => (typeof value.value === 'number' ? value.value : value.value.to));

test('a rail tooltip waits 400 ms, then fades in; the next one is immediate', async t => {
  const view = await mount(t, 'rail');
  assert.ok(targets().every(target => target === 0), 'every tooltip starts hidden');

  const item = view.button('ScheduleTab');
  await act(async () => item.props.onHoverIn());
  await view.tick(399);
  assert.ok(targets().every(target => target === 0));
  await view.tick(1);
  assert.deepEqual(targets().filter(target => target === 1).length, 1);
  const shown = sharedValues.slice(2).find(value => value.value.to === 1);
  assert.equal(shown.value.duration, 120);

  await act(async () => item.props.onHoverOut());
  assert.ok(targets().every(target => target === 0), 'it fades out');
  assert.equal(shown.value.duration, 80);

  await act(async () => view.button('TasksTab').props.onHoverIn());
  assert.equal(targets().filter(target => target === 1).length, 1, 'the neighbour shows without a second wait');
});

test('leaving the rail with a tooltip pending shows nothing, and unmounting clears the timer', async t => {
  const view = await mount(t, 'rail');
  await act(async () => view.button('ScheduleTab').props.onHoverIn());
  await act(async () => view.root().props.onPointerLeave());
  await view.tick(1000);
  assert.ok(targets().every(target => target === 0));

  await act(async () => view.button('TasksTab').props.onHoverIn());
  await view.unmount();
  assert.doesNotThrow(() => t.mock.timers.tick(1000));
});
