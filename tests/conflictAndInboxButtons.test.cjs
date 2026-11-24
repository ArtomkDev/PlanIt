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
const compiled = new Map();

function load(relative, mocks = {}) {
  const filename = path.resolve(root, relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (name in mocks) return mocks[name];
    if (name.endsWith('/ui/AppButton')) return 'AppButton';
    if (name.endsWith('/ui/IconButton')) return 'IconButton';
    if (!name.startsWith('.')) return original(name);
    const target = path.resolve(path.dirname(filename), name);
    const resolved = [target, target + '.js', target + '.jsx'].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
    return load(path.relative(root, resolved), mocks);
  };
  if (!compiled.has(filename)) compiled.set(filename, babel.transformFileSync(filename).code);
  mod._compile(compiled.get(filename), filename);
  return mod.exports;
}

const themes = load('src/config/themes.js').default;
const tokens = load('src/config/uiTokens.js');
const colors = themes.getColors('light', 'blue');
const flat = style => Object.assign({}, ...[].concat(style).flat(Infinity).filter(Boolean));
const settle = () => act(async () => { await new Promise(resolve => setImmediate(resolve)); });
const withChildren = name => props => React.createElement(name, props, props.header, props.children);
const reactNative = {
  View: 'View', Text: 'Text', ScrollView: 'ScrollView', TouchableOpacity: 'Touchable', BackHandler: { addEventListener: () => ({ remove() {} }) },
  StyleSheet: { create: value => value, absoluteFill: {}, hairlineWidth: 1 }, Platform: { OS: 'android' }, UIManager: {},
  LayoutAnimation: { configureNext() {} },
};

const conflict = (extra = {}) => ({
  id: 'a', kind: 'schedule', reason: 'diverged',
  local: { name: 'Group A', schedule: [], subjects: [], lastModified: 2 },
  cloud: { name: 'Group A', schedule: [], subjects: [], lastModified: 1 },
  ...extra,
});

async function mountConflict(t, { wide = true, resolve = async () => true } = {}) {
  const alerts = [];
  const Component = load('src/pages/SyncConflict/SyncConflictScreen.jsx', {
    'react-native': reactNative,
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    'phosphor-react-native': new Proxy({}, { get: (_, key) => key }),
    '../../hooks/useSystemThemeColors': () => ({ colors }),
    '../../components/ui/AppBlur': 'Blur',
    '../../components/ui/BottomSheet': { __esModule: true, default: withChildren('Sheet'), SheetScrollView: 'Scroll' },
    '../../hooks/useWindowClass': () => ({ windowClass: wide ? 'large' : 'compact', isShort: false, supportsWideLayout: true }),
    '../../utils/scheduleDataFingerprint': { hasScheduleDataChanged: (a, b) => a !== b },
    '../../utils/i18n': { t: key => key },
    '../../context/AppDialogContext': { useAppDialog: () => ({ alert: options => alerts.push(options) }) },
  }).default;
  const resolutions = [];
  let tree;
  await act(async () => {
    tree = create(React.createElement(Component, {
      conflictQueue: [conflict()], lang: 'uk',
      handleResolveConflict: (...args) => { resolutions.push(args); return resolve(...args); },
    }));
  });
  t.after(async () => act(async () => tree.unmount()));
  return { tree, alerts, resolutions };
}

test('the wide conflict dialog uses the large dialog width and three shared buttons with their consequences beside them', async t => {
  const { tree } = await mountConflict(t);
  assert.equal(tree.root.findByType('Sheet').props.maxWidth, tokens.SURFACE.dialogWidth.lg);

  const buttons = tree.root.findAllByType('AppButton');
  assert.deepEqual(buttons.map(button => button.props.label), ['sync_conflict.this_device', 'sync_conflict.cloud_copy', 'sync_conflict.keep_both']);
  assert.deepEqual(buttons.map(button => button.props.variant), ['primary', 'secondary', 'ghost']);
  assert.deepEqual(buttons.map(button => button.props.haptic), ['success', 'warning', 'success']);
  for (const button of buttons) {
    assert.deepEqual([button.props.size, button.props.fullWidth, button.props.disabled, button.props.themeColors], ['lg', true, false, colors]);
  }
  const notes = tree.root.findAllByType('Text').map(node => node.props.children);
  for (const key of ['sync_conflict.overwrite_cloud', 'sync_conflict.delete_local', 'sync_conflict.create_duplicate']) assert.ok(notes.includes(key), key);

  const wideActions = tree.root.findAll(node => node.type === 'View' && flat(node.props.style).flexWrap === 'wrap');
  assert.equal(wideActions.length, 1, 'the choices stay in one wrapping row');
  const actionStyle = node => flat(node.parent.props.style);
  assert.ok(buttons.every(button => actionStyle(button).flexBasis === 180));

  const labels = tree.root.findAll(node => node.type === 'Text' && node.props.accessibilityRole === 'header').map(node => node.props.children);
  assert.deepEqual(labels, ['sync_conflict.this_device', 'sync_conflict.in_cloud']);
  const title = tree.root.findAll(node => node.type === 'Text' && node.props.children === 'sync_conflict.title')[0];
  assert.deepEqual([flat(title.props.style).fontSize, flat(title.props.style).fontWeight], [tokens.TYPE.title.fontSize, tokens.TYPE.title.fontWeight]);
});

test('a conflict choice is resolved once, locks every choice meanwhile and reports a failure in the danger color', async t => {
  let finish;
  const { tree, alerts, resolutions } = await mountConflict(t, { resolve: () => new Promise(done => { finish = done; }) });
  const button = index => tree.root.findAllByType('AppButton')[index];

  await act(async () => { button(1).props.onPress(); });
  assert.deepEqual(resolutions, [['a', 'cloud']]);
  assert.deepEqual(tree.root.findAllByType('AppButton').map(item => item.props.disabled), [true, true, true]);
  await act(async () => { button(0).props.onPress(); });
  assert.equal(resolutions.length, 1);

  await act(async () => { finish(false); });
  await settle();
  assert.deepEqual(tree.root.findAllByType('AppButton').map(item => item.props.disabled), [false, false, false]);
  assert.equal(alerts.length, 1);
  const failure = tree.root.findAll(node => node.type === 'Text' && node.props.accessibilityRole === 'alert')[0];
  assert.equal(flat(failure.props.style).color, colors.dangerColor);

  await act(async () => { button(2).props.onPress(); });
  assert.deepEqual(resolutions.at(-1), ['a', 'both']);
  await act(async () => { finish(true); });
});

test('a phone shows the conflict as a full-screen overlay with the same shared buttons and no comparison', async t => {
  const { tree, resolutions } = await mountConflict(t, { wide: false });
  assert.equal(tree.root.findAllByType('Sheet').length, 0);
  assert.equal(tree.root.findAll(node => node.type === 'Text' && node.props.accessibilityRole === 'header').length, 0);
  const buttons = tree.root.findAllByType('AppButton');
  assert.equal(buttons.length, 3);
  assert.ok(buttons.every(button => flat(button.parent.props.style).flexBasis === undefined), 'stacked, not a wrapping row');
  await act(async () => { buttons[0].props.onPress(); });
  assert.deepEqual(resolutions, [['a', 'local']]);
});

async function mountInbox(t, { compact = false, unread = true, markAll = async () => {}, notifications } = {}) {
  const calls = { markAll: [], read: [], navigate: [], dates: [], closed: 0 };
  const items = notifications || [{
    id: 'n1', source: 'account', type: 'account_login', readAt: unread ? null : 1,
    deviceName: 'Laptop', platform: 'Web', ipAddress: '1.2.3.4', createdAt: Date.now(),
  }];
  const Component = load('src/pages/Schedule/components/NotificationInboxPanel.jsx', {
    'react-native': { ...reactNative, Pressable: 'Pressable' },
    'phosphor-react-native': new Proxy({}, { get: (_, key) => key }),
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 20, bottom: 0, left: 0, right: 0 }) },
    '@react-navigation/native': { useNavigation: () => ({ navigate: (...args) => calls.navigate.push(args) }) },
    '../../../context/NotificationDrawerContext': { useNotificationDrawer: () => ({ drawerContentInset: 10 }) },
    '../../../context/ScheduleDateContext': { useScheduleDate: () => ({ requestDate: date => calls.dates.push(date) }) },
    '../../../context/ScheduleProvider': { useScheduleData: () => ({ global: { theme: ['light', 'blue'] }, lang: 'uk' }) },
    '../../../hooks/useNotifications': () => ({
      notifications: items,
      unreadCount: items.filter(item => !item.readAt).length,
      loading: false,
      hasAccount: true,
      markRead: async (item) => { calls.read.push(item.id); },
      markAllRead: async () => { calls.markAll.push(true); await markAll(); },
    }),
    '../../../hooks/useReducedMotionPreference': () => true,
    '../../../components/ui/MorphingLoader': 'Loader',
    '../../../components/ui/TabSwitcher': 'Tabs',
    '../../../utils/i18n': { t: key => key, getLocale: () => 'uk' },
    '../../../utils/haptics': { triggerHaptic() {} },
    '../../../utils/taskLessonLinking': { getLocalISODate: date => date.toISOString().slice(0, 10) },
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Component, { compact, onClose: () => { calls.closed += 1; } })); });
  t.after(async () => act(async () => tree.unmount()));
  const title = () => tree.root.findAll(node => node.type === 'Text' && node.props.children === 'settings.menu.notifications.title')[0];
  const topBar = () => title().parent.parent;
  return { tree, calls, title, topBar };
}

test('the compact inbox takes the shared title role and 16px side spacing, the drawer keeps its own', async t => {
  const compact = await mountInbox(t, { compact: true });
  assert.deepEqual(
    [flat(compact.title().props.style).fontSize, flat(compact.title().props.style).fontWeight, flat(compact.title().props.style).lineHeight],
    [tokens.TYPE.title.fontSize, tokens.TYPE.title.fontWeight, tokens.TYPE.title.lineHeight],
  );
  const bar = flat(compact.topBar().props.style);
  assert.deepEqual([bar.paddingLeft, bar.paddingRight, bar.paddingTop], [tokens.SPACE.lg, tokens.SPACE.lg, tokens.SPACE.md]);
  const content = flat(compact.tree.root.findByType('ScrollView').props.contentContainerStyle);
  assert.deepEqual([content.paddingLeft, content.paddingRight], [tokens.SPACE.lg, tokens.SPACE.lg], 'the title lines up with the cards');

  const drawer = await mountInbox(t, { compact: false });
  assert.equal(flat(drawer.title().props.style).fontSize, 28);
  assert.equal(flat(drawer.topBar().props.style).paddingLeft, 10 + 24 + 4);
});

test('marking everything read uses the shared tinted icon button and still marks only once at a time', async t => {
  let finish;
  const { tree, calls } = await mountInbox(t, { compact: true, markAll: () => new Promise(done => { finish = done; }) });
  const button = () => tree.root.findAllByType('IconButton').find(node => node.props.accessibilityLabel === 'settings.notifications.mark_all_read');
  assert.deepEqual([button().props.variant, button().props.accessibilityLabel, button().props.loading], ['tinted', 'settings.notifications.mark_all_read', false]);
  assert.equal(button().props.themeColors.accentColor, colors.accentColor);

  await act(async () => { button().props.onPress(); });
  assert.equal(button().props.loading, true);
  await act(async () => { button().props.onPress(); });
  assert.deepEqual(calls.markAll, [true]);
  await act(async () => { finish(); });
  assert.equal(button().props.loading, false);

  const none = await mountInbox(t, { compact: true, unread: false });
  assert.equal(none.tree.root.findAllByType('IconButton').filter(node => node.props.accessibilityLabel === 'settings.notifications.mark_all_read').length, 0);
});

test('opening a notification still expands it and marks it read, with badge text on the accent color', async t => {
  const { tree, calls } = await mountInbox(t);
  const card = () => tree.root.findAllByType('Touchable')[0];
  assert.equal(card().props.accessibilityState.expanded, false);
  await act(async () => card().props.onPress());
  assert.equal(card().props.accessibilityState.expanded, true);
  assert.deepEqual(calls.read, ['n1']);

  const badge = tree.root.findAll(node => node.type === 'Text' && node.props.children === 1)[0];
  assert.equal(flat(badge.props.style).color, colors.textOnAccent);
});

// The cookie banner has its own website palette, whose white is the card surface rather than text on an accent.
test('the three windows keep red in the theme and the two app windows keep white text on textOnAccent', () => {
  for (const file of [
    'src/pages/SyncConflict/SyncConflictScreen.jsx', 'src/components/privacy/CookieConsentBanner.web.jsx',
    'src/pages/Schedule/components/NotificationInboxPanel.jsx',
  ]) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    if (!file.includes('CookieConsentBanner')) {
      assert.doesNotMatch(source, /['"]#(?:fff|ffffff)['"]|rgba\(255,\s?255,\s?255,\s?0\.7\)/i, `${file}: white text belongs to textOnAccent`);
    }
    assert.doesNotMatch(source, /#(?:FF3B30|DC2626|EF4444|FF4444|FF453A|E5484D|FF6B6B|B91C1C)\b/i, `${file}: red belongs to the theme`);
  }
});

test('the inbox groups by day, filters and reverses its order, and a class reminder opens that class', async t => {
  const day = 24 * 60 * 60 * 1000;
  const now = Date.now();
  const notifications = [
    { id: 'r1', source: 'local', type: 'lesson_reminder', createdAt: now, readAt: null,
      data: { scheduleId: 's1', startAt: new Date(now + 15 * 60000).toISOString(), lessonIndex: 2, subject: 'Physics', start: '10:00', end: '11:30', location: '204' } },
    { id: 'd1', source: 'local', type: 'daily_summary', createdAt: now - day, readAt: 1,
      data: { scheduleId: 's1', date: '2026-11-24', count: 2, start: '08:30', end: '11:45', subject: 'Algebra' } },
    { id: 'a1', source: 'account', type: 'account_login', createdAt: now - 3 * day, readAt: null, deviceName: 'Laptop', platform: 'Web' },
  ];
  const { tree, calls } = await mountInbox(t, { compact: true, notifications });
  const headers = () => tree.root.findAll(node => node.type === 'Text' && node.props.accessibilityRole === 'header').map(node => node.props.children);
  const cards = () => tree.root.findAllByType('Touchable').map(node => node.props.accessibilityLabel.split('. ')[0]);
  assert.deepEqual(headers().slice(1, 3), ['common.today', 'common.yesterday']);
  assert.deepEqual(cards(), ['Physics', 'schedule.reminders.summary_feed_title', 'settings.notifications.types.account_login.title']);
  assert.equal(tree.root.findAllByType('Touchable')[0].props.accessibilityLabel.split('. ')[1], '10:00–11:30 · 204', 'no stale "in 15 min"');

  await act(async () => tree.root.findByType('Pressable').props.onPress());
  assert.deepEqual(cards(), ['settings.notifications.types.account_login.title', 'schedule.reminders.summary_feed_title', 'Physics']);

  await act(async () => tree.root.findByType('Tabs').props.onTabPress('unread'));
  assert.deepEqual(cards(), ['settings.notifications.types.account_login.title', 'Physics']);
  await act(async () => tree.root.findByType('Tabs').props.onTabPress('classes'));
  assert.deepEqual(cards(), ['schedule.reminders.summary_feed_title', 'Physics']);

  await act(async () => tree.root.findAllByType('Touchable').find(node => node.props.accessibilityLabel.startsWith('Physics')).props.onPress());
  assert.deepEqual(calls.read, ['r1']);
  assert.equal(calls.closed, 1);
  const [route, { screen, params }] = calls.navigate[0];
  assert.deepEqual([route, screen], ['Tabs', 'ScheduleTab']);
  assert.deepEqual(params.lessonViewIntent.lessonRef.lessonIndex, 2);
  assert.equal(params.lessonViewIntent.scheduleId, 's1');

  await act(async () => tree.root.findAllByType('Touchable').find(node => node.props.accessibilityLabel.startsWith('schedule.reminders.summary_feed_title')).props.onPress());
  assert.equal(calls.dates.length, 1);
  assert.equal(calls.dates[0].getDate(), 24);
});

test('notification settings wait for the changes bar before saving anything', async t => {
  const registrations = [];
  const globalDrafts = [];
  const Screen = load('src/pages/Settings/components/NotificationsScreen.jsx', {
    'react-native': { ...reactNative, Platform: { OS: 'ios' } },
    'phosphor-react-native': new Proxy({}, { get: (_, key) => key }),
    '@react-navigation/native': {
      useNavigation: () => ({ navigate() {} }),
      useFocusEffect: effect => React.useEffect(effect, [effect]),
      usePreventRemove() {},
    },
    '../../../layouts/SettingsScreenLayout': props => React.createElement('View', null, props.children),
    '../../../layouts/SettingsPresentationContext': { useSettingsPresentation: () => ({
      embedded: false,
      registerUnsavedChanges: (actions) => { registrations.push(actions); return () => registrations.push(null); },
      warnUnsavedChanges() {},
    }) },
    '../../../components/ui/AppSwitch': 'Switch',
    '../../../components/ui/AppDateTimePicker': 'Picker',
    '../../../components/ui/TabSwitcher': 'Tabs',
    '../../../components/ui/SettingsKit/SettingsGroup': props => React.createElement('View', null, props.children),
    '../../../components/ui/SettingsKit/SettingsRow': 'Row',
    '../../../context/ScheduleProvider': {
      useScheduleData: () => ({ global: { theme: ['light', 'blue'], notificationPreferences: {} }, lang: 'uk', schedule: null }),
      useScheduleActions: () => ({ setGlobalDraft: update => globalDrafts.push(update({})) }),
    },
    '../../../hooks/useNotificationAccess': () => ({ permission: { status: 'granted' }, enableNotifications: async () => true, openSystemSettings() {} }),
    '../../../utils/i18n': { t: key => key },
    '../../../utils/haptics': { triggerHaptic() {} },
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  t.after(async () => act(async () => tree.unmount()));
  const row = label => tree.root.findAllByType('Row').find(node => node.props.label === label);

  await act(async () => row('settings.notifications.types.daily_summary.title').props.onPress());
  assert.equal(globalDrafts.length, 0, 'a toggle alone saves nothing');
  assert.equal(row('settings.notifications.types.daily_summary.title').props.accessibilityState.checked, true);
  const actions = registrations.at(-1);
  assert.ok(actions?.save);

  await act(async () => actions.save());
  assert.deepEqual(globalDrafts, [{ notificationPreferences: { pushByType: { daily_summary: true } } }]);

  await act(async () => row('settings.notifications.types.lesson_reminder.title').props.onPress());
  await act(async () => row('settings.notifications.types.lesson_reminder.title').props.onPress());
  assert.equal(registrations.at(-1), null, 'undoing the only change clears the bar');
  assert.equal(globalDrafts.length, 1);
});
