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

async function mountInbox(t, { compact = false, unread = true, markAll = async () => {} } = {}) {
  const calls = { markAll: [], read: [] };
  const notification = {
    id: 'n1', type: 'other', title: 'New sign-in', message: 'A device signed in', readAt: unread ? null : 1,
    deviceName: 'Laptop', platform: 'Web', ipAddress: '1.2.3.4', createdAt: 0,
  };
  const Component = load('src/pages/Schedule/components/NotificationInboxPanel.jsx', {
    'react-native': reactNative,
    'phosphor-react-native': new Proxy({}, { get: (_, key) => key }),
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 20, bottom: 0, left: 0, right: 0 }) },
    '../../../context/NotificationDrawerContext': { useNotificationDrawer: () => ({ drawerContentInset: 10 }) },
    '../../../context/ScheduleProvider': { useScheduleData: () => ({ user: { uid: 'user' }, global: { theme: ['light', 'blue'] }, lang: 'uk' }) },
    '../../../hooks/useNotifications': () => ({ notifications: [notification], unreadCount: unread ? 1 : 0, loading: false }),
    '../../../hooks/useReducedMotionPreference': () => true,
    '../../../components/ui/MorphingLoader': 'Loader',
    '../../../utils/i18n': { t: key => key, getLocale: () => 'uk', formatText: text => text },
    '../../../utils/haptics': { triggerHaptic() {} },
    '../../../services/notificationService': {
      NOTIFICATION_TYPES: { ACCOUNT_LOGIN: 'account_login' },
      markAllNotificationsAsRead: async (...args) => { calls.markAll.push(args); await markAll(); },
      markNotificationAsRead: async (...args) => { calls.read.push(args); },
    },
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Component, { compact })); });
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
  const button = () => tree.root.findByType('IconButton');
  assert.deepEqual([button().props.variant, button().props.accessibilityLabel, button().props.loading], ['tinted', 'settings.notifications.mark_all_read', false]);
  assert.equal(button().props.themeColors.accentColor, colors.accentColor);

  await act(async () => { button().props.onPress(); });
  assert.equal(button().props.loading, true);
  await act(async () => { button().props.onPress(); });
  assert.deepEqual(calls.markAll, [['user']]);
  await act(async () => { finish(); });
  assert.equal(button().props.loading, false);

  const none = await mountInbox(t, { compact: true, unread: false });
  assert.equal(none.tree.root.findAllByType('IconButton').length, 0);
});

test('opening a notification still expands it and marks it read, with badge text on the accent color', async t => {
  const { tree, calls } = await mountInbox(t);
  const card = () => tree.root.findAllByType('Touchable')[0];
  assert.equal(card().props.accessibilityState.expanded, false);
  await act(async () => card().props.onPress());
  assert.equal(card().props.accessibilityState.expanded, true);
  assert.deepEqual(calls.read, [['user', 'n1']]);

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
