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
    if (name.endsWith('/ui/AccountAvatar')) return { __esModule: true, default: 'AccountAvatar' };
    if (!name.startsWith('.') || name.endsWith('.json')) return original(name);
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
const SectionList = (props) => {
  const sections = Array.isArray(props.sections) ? props.sections : [];
  const empty = sections.length === 0
    ? (typeof props.ListEmptyComponent === 'function' ? React.createElement(props.ListEmptyComponent) : props.ListEmptyComponent)
    : null;
  return React.createElement(
    'SectionList',
    props,
    empty || sections.map((section, sectionIndex) => (
      React.createElement(
        React.Fragment,
        { key: section.key ?? section.day ?? sectionIndex },
        props.renderSectionHeader?.({ section }),
        (section.data || []).map((item, index) => (
          React.createElement(
            React.Fragment,
            { key: props.keyExtractor ? props.keyExtractor(item, index) : index },
            props.renderItem({ item, index, section }),
            index < section.data.length - 1 && props.ItemSeparatorComponent
              ? React.createElement(props.ItemSeparatorComponent)
              : null,
          )
        )),
      )
    )),
  );
};
const reactNative = {
  View: 'View', Text: 'Text', ScrollView: 'ScrollView', SectionList, TouchableOpacity: 'Touchable', BackHandler: { addEventListener: () => ({ remove() {} }) },
  StyleSheet: { create: value => value, absoluteFill: {}, hairlineWidth: 1 }, Platform: { OS: 'android' }, UIManager: {},
  LayoutAnimation: { configureNext() {} },
};

const conflict = (extra = {}) => ({
  id: 'a', kind: 'schedule', reason: 'diverged',
  local: { name: 'Group A', schedule: [], subjects: [], lastModified: 2 },
  cloud: { name: 'Group A', schedule: [], subjects: [], lastModified: 1 },
  ...extra,
});

async function mountConflict(t, { wide = true, resolve = async () => true, item = conflict() } = {}) {
  const alerts = [];
  const Component = load('src/pages/SyncConflict/SyncConflictScreen.jsx', {
    'react-native': reactNative,
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    'phosphor-react-native': new Proxy({}, { get: (_, key) => key }),
    '../../hooks/useAppTheme': () => ({ colors }),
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
      conflictQueue: [item], lang: 'uk',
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

test('a close request leaves the mandatory conflict dialog open', async t => {
  const { tree, resolutions } = await mountConflict(t);
  const sheet = tree.root.findByType('Sheet');
  await act(async () => sheet.props.onRequestClose());

  assert.equal(tree.root.findByType('Sheet'), sheet);
  assert.deepEqual(resolutions, []);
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

test('a phone shows the conflict as a full-screen overlay with the same shared buttons and compact copy details', async t => {
  const { tree, resolutions } = await mountConflict(t, { wide: false });
  assert.equal(tree.root.findAllByType('Sheet').length, 0);
  assert.equal(tree.root.findAll(node => node.type === 'Text' && node.props.accessibilityRole === 'header').length, 0);
  const details = tree.root.findAllByType('Text').map(node => node.props.children);
  assert.ok(details.includes('sync_conflict.in_cloud'));
  assert.equal(details.filter(value => value === 'sync_conflict.modified').length, 2);
  const buttons = tree.root.findAllByType('AppButton');
  assert.equal(buttons.length, 3);
  assert.ok(buttons.every(button => flat(button.parent.props.style).flexBasis === undefined), 'stacked, not a wrapping row');
  await act(async () => { buttons[0].props.onPress(); });
  assert.deepEqual(resolutions, [['a', 'local']]);
});

test('deletion choices explicitly identify the copy that will also be deleted', async t => {
  for (const side of ['local', 'cloud']) {
    const item = conflict();
    item[side].isDeleted = true;
    const { tree } = await mountConflict(t, { wide: false, item });
    const buttons = tree.root.findAllByType('AppButton');
    const notes = tree.root.findAllByType('Text').map(node => node.props.children);
    assert.equal(buttons[side === 'local' ? 0 : 1].props.label, `sync_conflict.${side}_deleted`);
    assert.ok(notes.includes(side === 'local' ? 'sync_conflict.delete_cloud_schedule' : 'sync_conflict.delete_local_schedule'));
  }
});

async function mountInbox(t, { platform = 'android', compact = false, unread = true, loading = false, markAll = async () => {}, notifications } = {}) {
  const calls = { markAll: [], read: [], navigate: [], dates: [], links: [], images: [], closed: 0 };
  let lang = 'uk';
  const items = notifications || [{
    id: 'n1', source: 'account', type: 'account_login', readAt: unread ? null : 1,
    deviceName: 'Laptop', platform: 'Web', ipAddress: '1.2.3.4', createdAt: Date.now(),
  }];
  const Component = load('src/pages/Schedule/components/NotificationInboxPanel.jsx', {
    'react-native': { ...reactNative, Platform: { OS: platform }, Animated: { SectionList }, Pressable: 'Pressable',
      Image: 'Image', Linking: { openURL: async url => { calls.links.push(url); } } },
    '../services/announcementService': { loadAnnouncementImage: async id => { calls.images.push(id); return '/9j/AAAA'; } },
    'react-native-reanimated': { __esModule: true, default: { View: 'AnimatedView' } },
    ...(platform === 'ios' && { '../../../hooks/useScrollEdgeBlur': () => ({ top: 1, bottom: 1 }) }),
    '../../../components/ui/BlymPose': 'BlymPose',
    'phosphor-react-native': new Proxy({}, { get: (_, key) => key }),
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 20, bottom: 0, left: 0, right: 0 }) },
    '@react-navigation/native': { useNavigation: () => ({ navigate: (...args) => calls.navigate.push(args) }) },
    '../../../context/NotificationDrawerContext': { useNotificationDrawer: () => ({ drawerContentInset: 10 }) },
    '../../../context/ScheduleDateContext': { useScheduleDate: () => ({ requestDate: (...args) => calls.dates.push(args) }) },
    '../../../context/ScheduleProvider': {
      useScheduleData: () => ({ global: { theme: ['light', 'blue'], currentScheduleId: 'current' }, lang,
        schedules: [{ id: 'current' }, { id: 'other' }, { id: 's1' }] }),
      useScheduleActions: () => ({ setGlobalDraft: update => { calls.selected = update({}).currentScheduleId; } }),
    },
    '../../../services/notificationService': {
      buildAccessRequestContent: item => ({ title: 'Access', body: item.displayName }),
    },
    '../../../hooks/useNotifications': () => ({
      notifications: items,
      unreadCount: items.filter(item => !item.readAt).length,
      loading,
      hasAccount: true,
      markRead: async (item) => { calls.read.push(item.id); },
      markAllRead: async () => { calls.markAll.push(true); await markAll(); },
    }),
    '../../../hooks/useReducedMotionPreference': () => true,
    '../../../components/ui/EdgeGradientScrim': { __esModule: true, default: 'EdgeGradientScrim', HEADER_FADE_EXTENT: 48 },
    '../../../components/ui/AppGlass': 'Glass',
    '../../../components/ui/MorphingLoader': 'Loader',
    '../../../components/ui/TabSwitcher': 'Tabs',
    '../../../utils/i18n': { t: key => key, getLocale: () => 'uk' },
    '../../../utils/haptics': { triggerHaptic() {} },
  }).default;
  let tree;
  const render = props => React.createElement(Component, { compact, onClose: () => { calls.closed += 1; }, ...props });
  await act(async () => { tree = create(render()); });
  t.after(async () => act(async () => tree.unmount()));
  const title = () => tree.root.findAll(node => node.type === 'Text' && node.props.children === 'settings.menu.notifications.title')[0];
  const topBar = () => title().parent.parent;
  const update = props => act(async () => tree.update(render(props)));
  return { tree, calls, title, topBar, update, setLanguage: next => { lang = next; return update(); } };
}

test('a published announcement follows the UI language even after reading, without reopening a link or reloading the image', async t => {
  const item = { source: 'system', id: 'announcement', createdAt: Date.now(), link: 'website', hasImage: true, translations: {
    uk: { title: 'Оновлення розкладу', body: 'Почнемо вранці.', alt: 'Календар' },
    en: { title: 'Schedule update', body: 'Starting in the morning.', alt: 'Calendar' },
  } };
  const { tree, calls, setLanguage, update } = await mountInbox(t, { compact: true, notifications: [item] });
  const card = () => tree.root.findByType('Touchable');
  const tabs = id => act(async () => tree.root.findByType('Tabs').props.onTabPress(id));
  assert.equal(tree.root.findByType('SectionList').props.sections[0].key, 'system');
  assert.match(card().props.accessibilityLabel, /Оновлення розкладу/);
  assert.deepEqual(calls.images, []);
  await tabs('unread');
  await act(async () => card().props.onPress());
  assert.deepEqual(calls.read, [item.id]);
  assert.deepEqual(calls.images, [item.id]);
  assert.deepEqual(calls.links, []);
  assert.equal(tree.root.findByType('Image').props.accessibilityLabel, 'Календар');
  item.readAt = Date.now();
  await setLanguage('en');
  assert.equal(card().props.accessibilityState.expanded, true);
  assert.match(card().props.accessibilityLabel, /Schedule update\. Starting in the morning/);
  assert.equal(tree.root.findByType('Image').props.accessibilityLabel, 'Calendar');
  assert.deepEqual(calls.images, [item.id]);
  await act(async () => tree.root.findByType('AppButton').props.onPress());
  assert.deepEqual(calls.links, ['https://planitflow.com/en']);
  await act(async () => card().props.onPress());
  await update();
  assert.equal(tree.root.findAllByType('Touchable').length, 0);
  await tabs('classes');
  assert.equal(tree.root.findAllByType('Touchable').length, 0);
  await tabs('account');
  assert.equal(tree.root.findAllByType('Touchable').length, 0);
  await tabs('all');
  assert.equal(card().props.accessibilityState.expanded, false);
});

test('announcement actions resolve to fixed platform destinations, with no generic URL fallback', async t => {
  for (const [platform, link, expected] of [
    ['ios', 'store', 'https://apps.apple.com/app/id6844766017'],
    ['android', 'store', 'https://play.google.com/store/apps/details?id=com.artomk.planit'],
    ['web', 'store', 'https://planitflow.com/uk'],
    ['web', 'privacy', 'https://planitflow.com/uk/wiki/privacy'],
    ['ios', 'https://example.org', null],
  ]) {
    const copy = { title: 'New', body: 'Coming soon' };
    const { tree, calls } = await mountInbox(t, { platform, notifications: [
      { source: 'system', id: 'notice', link, createdAt: Date.now(), translations: { en: copy } },
    ] });
    await act(async () => tree.root.findByType('Touchable').props.onPress());
    assert.deepEqual(calls.links, []);
    if (!expected) assert.equal(tree.root.findAllByType('AppButton').length, 0);
    else {
      await act(async () => tree.root.findByType('AppButton').props.onPress());
      assert.deepEqual(calls.links, [expected]);
    }
  }
});

test('iOS keeps the inbox controls on glass when the drawer moves and settles', async t => {
  const { tree, update, calls } = await mountInbox(t, { platform: 'ios' });
  const sort = () => tree.root.findByType('Pressable').findByType('Glass');
  const settings = () => tree.root.findByProps({ accessibilityLabel: 'settings.notifications.settings_title' });
  const surface = sort();
  const edges = tree.root.findAllByType('EdgeGradientScrim');
  assert.equal(edges.length, 2);
  await update({ listMotionStyle: { opacity: 0.5, filter: [{ blur: 12 }] } });
  assert.equal(settings().props.variant, 'glass');
  assert.equal(sort(), surface);
  assert.deepEqual(tree.root.findAllByType('EdgeGradientScrim'), edges, 'the edge blur stays mounted during the slide');
  const animated = tree.root.findByType('AnimatedView');
  assert.equal(flat(animated.props.style).opacity, 0.5);
  assert.equal(animated.findAllByType('SectionList').length, 1);
  assert.equal(animated.findAllByType('IconButton').length, 0);
  assert.equal(animated.findAllByType('Glass').length, 0);
  await update({ listMotionStyle: { opacity: 1, filter: [] } });
  assert.equal(tree.root.findAllByType('EdgeGradientScrim').length, 2);
  assert.equal(settings().props.variant, 'glass');
  assert.equal(sort(), surface);
  await act(async () => tree.root.findByType('Pressable').props.onPress());
  assert.equal(sort().findByType('Text').props.children, 'settings.notifications.sort_oldest');
  await act(async () => settings().props.onPress());
  assert.equal(calls.navigate[0][1].params.screen, 'NotificationsScreen');
});

test('the compact inbox takes the shared title role and 16px side spacing, the drawer keeps its own', async t => {
  const compact = await mountInbox(t, { compact: true });
  assert.deepEqual(
    [flat(compact.title().props.style).fontSize, flat(compact.title().props.style).fontWeight, flat(compact.title().props.style).lineHeight],
    [tokens.TYPE.title.fontSize, tokens.TYPE.title.fontWeight, tokens.TYPE.title.lineHeight],
  );
  const bar = flat(compact.topBar().props.style);
  assert.deepEqual([bar.paddingLeft, bar.paddingRight, bar.paddingTop], [tokens.SPACE.lg, tokens.SPACE.lg, tokens.SPACE.md]);
  const list = compact.tree.root.findByType('SectionList');
  assert.equal(list.props.stickySectionHeadersEnabled, false);
  const content = flat(list.props.contentContainerStyle);
  assert.deepEqual([content.paddingLeft, content.paddingRight], [tokens.SPACE.lg, tokens.SPACE.lg], 'the title lines up with the cards');

  const drawer = await mountInbox(t, { compact: false });
  assert.equal(flat(drawer.title().props.style).fontSize, 20);
  assert.equal(flat(drawer.topBar().props.style).paddingLeft, 10 + 24 + 4);
});

test('marking everything read matches the settings button and still marks only once at a time', async t => {
  let finish;
  const { tree, calls } = await mountInbox(t, { compact: true, markAll: () => new Promise(done => { finish = done; }) });
  const button = () => tree.root.findAllByType('IconButton').find(node => node.props.accessibilityLabel === 'settings.notifications.mark_all_read');
  const settingsButton = tree.root.findAllByType('IconButton').find(node => node.props.accessibilityLabel === 'settings.notifications.settings_title');
  assert.deepEqual([button().props.variant, button().props.accessibilityLabel, button().props.loading], [settingsButton.props.variant, 'settings.notifications.mark_all_read', false]);
  assert.equal(button().props.color, colors.accentTextColor);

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
  const nowDate = new Date();
  const now = nowDate.getTime();
  const yesterday = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() - 1, 12, 0).getTime();
  const threeDaysAgo = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() - 3, 12, 0).getTime();
  const notifications = [
    { id: 'r1', source: 'local', type: 'lesson_reminder', createdAt: now, readAt: null,
      data: { scheduleId: 's1', startAt: new Date(now + 15 * 60000).toISOString(), lessonIndex: 2, subject: 'Physics', start: '10:00', end: '11:30', location: '204' } },
    { id: 'd1', source: 'local', type: 'daily_summary', createdAt: yesterday, readAt: 1,
      data: { scheduleId: 'other', scheduleName: 'College', date: '2026-11-24', count: 2, start: '08:30', end: '11:45', subject: 'Algebra' } },
    { id: 'a1', source: 'account', type: 'account_login', createdAt: threeDaysAgo, readAt: null, deviceName: 'Laptop', platform: 'Web' },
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
  assert.equal(calls.selected, 'other');
  assert.match(tree.root.findAllByType('Touchable')[0].props.accessibilityLabel, /College/);
  assert.deepEqual(calls.dates, [[new Date(2026, 10, 24), 'other', 'current']]);
});

test('a delivered class reminder keeps the same calendar day as its link after a time zone change', async t => {
  const { setTestTimeZone } = require('./testTimeZone.cjs');
  setTestTimeZone(t, 'America/Los_Angeles');
  const { createWidgetLessonUrl } = load('src/widgets/widgetLinking.js');
  const lessonRef = { scheduleId: 's1', lessonIndex: 2, date: '2026-09-07' };
  const url = createWidgetLessonUrl({ targetDateStr: lessonRef.date, lessonIndex: 2 }, 's1');
  const data = { scheduleId: 's1', lessonIndex: 2, subject: 'Physics', startAt: '2026-09-07T05:30:00.000Z', url };
  const notifications = [{ id: 'class', source: 'local', type: 'lesson_reminder', createdAt: Date.now(), data }];
  const { tree, calls } = await mountInbox(t, { notifications });
  const press = tree.root.findByType('Touchable').props.onPress;
  await act(async () => press());
  await act(async () => press());
  const intents = calls.navigate.map(([, { params }]) => params.lessonViewIntent);
  assert.deepEqual(intents.map(intent => intent.lessonRef), [lessonRef, lessonRef]);
  assert.notEqual(intents[0].requestId, intents[1].requestId);
});

test('the inbox falls back to the recorded start for unrelated links and ignores invalid reminder data', async t => {
  const { createWidgetLessonUrl } = load('src/widgets/widgetLinking.js');
  const link = (id, index) => createWidgetLessonUrl({ targetDateStr: '2026-09-06', lessonIndex: index }, id);
  const fallbackCases = [
    {}, { url: link('other', 2) }, { url: link('s1', 1) },
    { url: link('s1', 2).replace('planit://widget', 'https://example.com') },
    { url: 'planit://widget/lesson?lessonViewIntent=invalid' },
  ];
  const invalidCases = [{ startAt: 'bad' }, { lessonIndex: -1 }, { lessonIndex: '2' }];
  const notifications = [...fallbackCases, ...invalidCases].map((data, index) => ({
    id: String(index), source: 'local', type: 'lesson_reminder', createdAt: Date.now(),
    data: { scheduleId: 's1', lessonIndex: 2, startAt: new Date(2026, 8, 7, 8, 30).toISOString(), subject: 'Class ' + index, ...data },
  }));
  const { tree, calls } = await mountInbox(t, { notifications });
  for (const [index, item] of notifications.entries()) {
    const card = tree.root.findAllByType('Touchable').find(row => row.props.accessibilityLabel.startsWith(item.data.subject));
    await act(async () => card.props.onPress());
    const { screen, params } = calls.navigate.at(-1)[1];
    assert.equal(screen, 'ScheduleTab');
    assert.deepEqual(params?.lessonViewIntent?.lessonRef, index < fallbackCases.length
      ? { scheduleId: 's1', lessonIndex: 2, date: '2026-09-07' } : undefined, item.id);
  }
});

test('notification settings use the changes bar in wide settings dialogs and auto-save on phones', async t => {
  const { t: translate } = load('src/utils/i18n.js');
  const loadIndicator = name => load(require.resolve(`phosphor-react-native/src/icons/${name}`), {
    '../lib/icon-base': 'Indicator',
    [`../defs/${name}`]: {},
  });
  const indicators = { ...loadIndicator('Circle'), ...loadIndicator('CheckCircle') };
  const mountNotifications = async (dialog, schedule = null) => {
    const registrations = [];
    const globalDrafts = [];
    let currentPreferences = {};
    let preventRemoveEnabled = false;
    const Screen = load('src/pages/Settings/components/NotificationsScreen.jsx', {
      'react-native': { ...reactNative, Pressable: 'Choice', Platform: { OS: 'ios' } },
      './ui/AppTextInput': 'Input',
      '../utils/haptics': { triggerHaptic() {} },
      'phosphor-react-native': indicators,
      '@react-navigation/native': {
        useNavigation: () => ({ navigate() {} }),
        useFocusEffect: effect => React.useEffect(effect, [effect]),
        usePreventRemove: (enabled) => { preventRemoveEnabled = enabled; },
      },
      '../../../layouts/SettingsScreenLayout': props => React.createElement('View', null, props.children),
      '../../../layouts/SettingsPresentationContext': { useSettingsPresentation: () => ({
        embedded: dialog,
        dialog,
        registerUnsavedChanges: (actions) => { registrations.push(actions); return () => registrations.push(null); },
        warnUnsavedChanges() {},
      }) },
      '../../../components/ui/AppSwitch': 'Switch',
      '../../../components/ui/AppDateTimePicker': 'Picker',
      '../../../components/ui/TabSwitcher': 'Tabs',
      '../../../components/ui/SettingsKit/SettingsGroup': props => React.createElement('View', null, props.children),
      '../../../components/ui/SettingsKit/SettingsRow': props => React.createElement('Row', props, props.rightContent),
      '../../../context/ScheduleProvider': {
        useScheduleData: () => ({ global: { theme: ['light', 'blue'], notificationPreferences: currentPreferences }, lang: 'uk', schedule,
          schedules: schedule ? [schedule, { id: 's2', name: 'College' }] : [] }),
        useScheduleActions: () => ({ setGlobalDraft: update => {
          const next = update({ notificationPreferences: currentPreferences });
          currentPreferences = next.notificationPreferences;
          globalDrafts.push(next);
          tree?.update(React.createElement(Screen));
        } }),
      },
      '../../../hooks/useAppTheme': () => ({ colors }),
      '../../../hooks/useNotificationAccess': () => ({ permission: { status: 'granted' }, enableNotifications: async () => true, openSystemSettings() {} }),
      '../../../utils/i18n': {
        t: (key, ...args) => key.startsWith('settings.notifications.local_') ? translate(key, ...args) : key,
      },
      '../../../utils/haptics': { triggerHaptic() {} },
    }).default;
    let tree;
    await act(async () => { tree = create(React.createElement(Screen)); });
    t.after(async () => act(async () => tree.unmount()));
    return {
      registrations,
      globalDrafts,
      coverageHint: () => tree.root.findAllByType('Text')
        .map(node => [].concat(node.props.children).join(''))
        .find(text => text.includes('для вибраного розкладу')),
      hybridTabs: () => tree.root.findAllByType('Tabs').find(node => node.props.tabs[0].id === 'all'),
      preventRemove: () => preventRemoveEnabled,
      choice: label => tree.root.findAllByType('Choice').find(node => node.props.accessibilityLabel === label),
      minutes: () => tree.root.findByType('Input'),
      row: label => tree.root.findAllByType('Row').find(node => node.props.label === label),
    };
  };

  const desktop = await mountNotifications(true);
  assert.equal(desktop.row('settings.notifications.types.daily_summary.title').props.accessibilityState.checked, true);
  await act(async () => desktop.row('settings.notifications.types.daily_summary.title').props.onPress());
  assert.equal(desktop.globalDrafts.length, 0, 'in the desktop dialog a toggle waits for the changes bar');
  assert.equal(desktop.row('settings.notifications.types.daily_summary.title').props.accessibilityState.checked, false);
  assert.equal(desktop.preventRemove(), true);
  const actions = desktop.registrations.at(-1);
  assert.ok(actions?.save);

  await act(async () => actions.save());
  assert.deepEqual(desktop.globalDrafts, [{ notificationPreferences: { pushByType: { daily_summary: false } } }]);

  await act(async () => desktop.row('settings.notifications.types.lesson_reminder.title').props.onPress());
  await act(async () => desktop.row('settings.notifications.types.lesson_reminder.title').props.onPress());
  assert.equal(desktop.registrations.at(-1), null, 'undoing the only change clears the bar');
  assert.equal(desktop.globalDrafts.length, 1);

  assert.equal(desktop.coverageHint(), undefined);
  const defaultTime = 'settings.notifications.default_reminder_time';
  assert.equal(desktop.row(defaultTime).props.value, 'за 5 хв');
  await act(async () => desktop.row(defaultTime).props.onPress());
  await act(async () => desktop.choice('за 10 хв').props.onPress());
  assert.equal(desktop.globalDrafts.length, 1);
  assert.equal(desktop.row(defaultTime).props.value, 'за 10 хв');
  await act(async () => desktop.registrations.at(-1).reset());
  assert.equal(desktop.row(defaultTime).props.value, 'за 5 хв');
  await act(async () => desktop.choice('за 15 хв').props.onPress());
  await act(async () => desktop.registrations.at(-1).save());
  assert.deepEqual(desktop.globalDrafts.at(-1).notificationPreferences, {
    pushByType: { daily_summary: false }, defaultReminderMinutes: 15,
  });
  const phone = await mountNotifications(false, { id: 's1', name: 'School' });
  assert.match(phone.coverageHint(), /до 60 сповіщень.*на наступний 21 день/);
  await act(async () => phone.row('settings.notifications.types.daily_summary.title').props.onPress());
  assert.deepEqual(phone.globalDrafts, [{ notificationPreferences: { pushByType: { daily_summary: false } } }], 'on phones notification toggles auto-save immediately');
  assert.equal(phone.registrations.length, 0);
  assert.equal(phone.preventRemove(), false);

  await act(async () => phone.row(defaultTime).props.onPress());
  await act(async () => phone.choice(translate('common.custom', 'uk')).props.onPress());
  assert.equal(phone.minutes().props.value, '5');
  assert.equal(phone.globalDrafts.length, 1, 'opening the custom field does not reschedule classes');
  await act(async () => phone.minutes().props.onChangeText('5'));
  await act(async () => phone.minutes().props.onChangeText('52'));
  assert.equal(phone.row('settings.notifications.reminder_time').props.value, 'Авто (за 52 хв)');
  assert.deepEqual(phone.globalDrafts.at(-1).notificationPreferences, {
    pushByType: { daily_summary: false }, defaultReminderMinutes: 52,
  });

  await act(async () => phone.row('settings.notifications.types.daily_summary.title').props.onPress());
  await act(async () => phone.row('settings.notifications.types.lesson_reminder.title').props.onPress());
  assert.match(phone.coverageHint(), /до 60 сповіщень/, 'the daily overview uses the same scheduling limit');
  await act(async () => phone.row('settings.notifications.types.daily_summary.title').props.onPress());
  assert.equal(phone.coverageHint(), undefined);

  const hybrid = 'settings.notifications.hybrid_title';
  const picker = await mountNotifications(false, { id: 's1', name: 'School' });
  assert.equal(picker.row(hybrid).props.accessibilityState.checked, false);
  assert.equal(picker.hybridTabs(), undefined);
  await act(async () => picker.row(hybrid).props.onPress());
  assert.equal(picker.hybridTabs().props.activeTab, 'all');
  assert.equal(picker.coverageHint(), undefined);
  await act(async () => picker.hybridTabs().props.onTabPress('selected'));
  assert.deepEqual(picker.globalDrafts.at(-1).notificationPreferences.hybrid.scheduleIds, []);
  assert.equal(picker.row('School').props.accessibilityState.checked, false);
  assert.equal(picker.row('School').props.desc, 'settings.notifications.hybrid_active');
  assert.equal(picker.row('School').findByType('Indicator').props.name, 'circle');
  assert.ok(picker.row('settings.notifications.reminder_time'));
  assert.equal(picker.row('College').props.accessibilityRole, 'checkbox');
  await act(async () => picker.row('College').props.onPress());
  assert.equal(picker.row('College').findByType('Indicator').props.name, 'check-circle');
  await act(async () => picker.row('School').props.onPress());
  assert.deepEqual(picker.globalDrafts.at(-1).notificationPreferences.hybrid.scheduleIds, ['s1', 's2']);
  await act(async () => picker.row('School').props.onPress());
  assert.deepEqual(picker.globalDrafts.at(-1).notificationPreferences.hybrid, {
    enabled: true, mode: 'selected', scheduleIds: ['s2'],
  });
  await act(async () => picker.row(hybrid).props.onPress());
  assert.equal(picker.row('College'), undefined);
  await act(async () => picker.row(hybrid).props.onPress());
  assert.equal(picker.row('College').props.accessibilityState.checked, true);
  assert.equal(picker.row('School').props.accessibilityState.checked, false);

  const wide = await mountNotifications(true, { id: 's1', name: 'School' });
  await act(async () => wide.row(hybrid).props.onPress());
  assert.equal(wide.globalDrafts.length, 0);
  await act(async () => wide.registrations.at(-1).reset());
  assert.equal(wide.hybridTabs(), undefined);
  await act(async () => wide.row(hybrid).props.onPress());
  await act(async () => wide.registrations.at(-1).save());
  assert.equal(wide.globalDrafts.at(-1).notificationPreferences.hybrid.mode, 'all');
});

test('expanding one notification card keeps sibling cards memoized', async t => {
  const now = Date.now();
  const notifications = [
    { id: 'a1', source: 'account', type: 'account_login', createdAt: now, readAt: null, deviceName: 'Laptop', platform: 'Web', ipAddress: '1.1.1.1' },
    { id: 'a2', source: 'account', type: 'account_login', createdAt: now - 60000, readAt: 1, deviceName: 'Phone', platform: 'iOS', ipAddress: '2.2.2.2' },
  ];
  const { tree } = await mountInbox(t, { compact: true, notifications });
  const cards = () => tree.root.findAllByType('Touchable');
  const secondPressBefore = cards()[1].props.onPress;

  await act(async () => cards()[0].props.onPress());
  assert.equal(cards()[0].props.accessibilityState.expanded, true);
  assert.equal(cards()[0].props['aria-expanded'], true);
  assert.equal(cards()[1].props.accessibilityState.expanded, false);
  assert.equal(cards()[1].props['aria-expanded'], false);
  assert.equal(cards()[1].props.onPress, secondPressBefore, 'unaffected sibling card stays memoized');
});

test('the virtualized inbox renders loading and empty states and keeps non-sticky day sections', async t => {
  const loadingInbox = await mountInbox(t, { compact: true, loading: true, notifications: [] });
  assert.equal(loadingInbox.tree.root.findAllByType('Loader').length, 1);
  assert.equal(loadingInbox.tree.root.findAllByType('Touchable').length, 0);
  const loadingStyle = flat(loadingInbox.tree.root.findByType('SectionList').props.contentContainerStyle);
  assert.equal(loadingStyle.flexGrow, 1);
  assert.equal(loadingStyle.justifyContent, 'center');

  const emptyInbox = await mountInbox(t, { compact: true, loading: false, notifications: [] });
  assert.ok(emptyInbox.tree.root.findAllByType('Text').some(node => node.props.children === 'settings.notifications.empty'));
  const emptyStyle = flat(emptyInbox.tree.root.findByType('SectionList').props.contentContainerStyle);
  assert.equal(emptyStyle.flexGrow, 1);
  assert.equal(emptyStyle.justifyContent, 'center');
  assert.equal(emptyInbox.tree.root.findByType('BlymPose').props.mood, 'sleeping');
  await act(async () => emptyInbox.tree.root.findByType('Tabs').props.onTabPress('unread'));
  assert.ok(emptyInbox.tree.root.findAllByType('Text').some(node => node.props.children === 'settings.notifications.empty_unread'));

  const nowDate = new Date();
  const yesterday = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() - 1, 12, 0).getTime();
  const grouped = await mountInbox(t, {
    compact: true,
    notifications: [
      { id: 't1', source: 'local', type: 'lesson_reminder', createdAt: nowDate.getTime(), readAt: null, data: { subject: 'Math', start: '09:00' } },
      { id: 'y1', source: 'local', type: 'lesson_reminder', createdAt: yesterday, readAt: 1, data: { subject: 'History', start: '11:00' } },
    ],
  });
  const list = grouped.tree.root.findByType('SectionList');
  assert.equal(list.props.stickySectionHeadersEnabled, false);
  assert.ok(list.props.windowSize > 0);
  assert.equal(flat(list.props.contentContainerStyle).flexGrow, undefined);
  assert.deepEqual(list.props.sections.map(section => section.key), list.props.sections.map(section => String(section.day)));
  const sectionHeaders = grouped.tree.root.findAll(node => node.type === 'Text' && node.props.accessibilityRole === 'header').slice(1);
  assert.equal(flat(sectionHeaders[0].props.style).marginTop, undefined);
  assert.equal(flat(sectionHeaders[1].props.style).marginTop, tokens.SPACE.lg);
});

test('access decisions open the shared schedule for the requester', async t => {
  for (const decision of ['approved', 'declined']) {
    const code = 'B'.repeat(26);
    const { tree, calls } = await mountInbox(t, { notifications: [{
      id: 'answer', type: 'schedule_access', code, decision, source: 'account', createdAt: Date.now(),
    }] });
    await act(async () => tree.root.findAllByType('Touchable')[0].props.onPress());
    assert.deepEqual(calls.read, ['answer']);
    assert.deepEqual(calls.navigate, [['SharedSchedule', { code }]]);
    assert.equal(calls.closed, 1);
  }
});

test('opening an access request marks it read and opens the matching share for review', async t => {
  const code = 'A'.repeat(26);
  const { tree, calls } = await mountInbox(t, { notifications: [{
    id: 'request', type: 'schedule_access', code, displayName: 'Назар', comment: 'КН-21', source: 'account', createdAt: Date.now(),
  }] });
  const card = tree.root.findAllByType('Touchable')[0];
  assert.match(card.props.accessibilityLabel, /Назар/);
  assert.match(card.props.accessibilityLabel, /КН-21/);
  assert.equal(tree.root.findByType('AccountAvatar').props.name, 'Назар');
  await act(async () => card.props.onPress());
  assert.deepEqual(calls.read, ['request']);
  assert.deepEqual(calls.navigate, [['Tabs', { screen: 'SettingsTab', params: {
    screen: 'SharedScheduleDetails', initial: false, params: { code },
  } }]]);
});
