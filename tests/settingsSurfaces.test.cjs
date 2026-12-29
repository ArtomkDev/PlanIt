const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;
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
const { SURFACE } = load('src/config/uiTokens.js');
const presentationModule = load('src/layouts/SettingsPresentationContext.js');
const colors = themes.getColors('light', 'blue');
const flat = style => Object.assign({}, ...[].concat(style).flat(Infinity).filter(Boolean));

async function mountDiagnostics(t, { user, postAccountRequest } = {}) {
  const log = load('src/utils/appLog.js');
  const hints = Promise.withResolvers();
  const copies = [];
  const Diagnostics = load('src/pages/Settings/components/Diagnostics.jsx', {
    'react-native': animatedNative([]),
    'phosphor-react-native': { Copy: 'Copy', Check: 'Check' },
    'expo-device': { osVersion: '10' },
    'expo-clipboard': { setStringAsync: async value => { copies.push(value); return true; } },
    '../../../utils/appInfo': { APP_VERSION: '0.3.11', PLATFORM_NAME: 'Web', BUILD: { number: 402 } },
    '../../../services/accountAccessService': { postAccountRequest },
    '../../../utils/appLog': log,
    '../../../utils/devicePresentation': { ...load('src/utils/devicePresentation.js'), getWindowsVersion: () => hints.promise },
    '../../../utils/deviceService': { getDeviceInfo: () => ({ platform: 'Web', name: 'Windows NT 10.0 Chrome/134' }) },
    '../../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'uk', user }) },
    '../../../hooks/useAppTheme': () => ({ colors }),
    '../../../layouts/SettingsScreenLayout': 'Screen',
    '../../../components/ui/SettingsKit/SettingsGroup': 'Group',
    '../../../components/ui/SettingsKit/SettingsRow': 'Row',
    '../../../components/ui/AppSwitch': 'Switch',
    '../../../components/ui/AppButton': 'Button',
  }).default;
  log.setDiagnosticAccount(user?.emailVerified ? user.uid : null);
  let tree;
  await act(async () => { tree = create(React.createElement(Diagnostics)); });
  t.after(async () => act(async () => tree.unmount()));
  const row = label => tree.root.findByProps({ label }).props;
  const press = label => act(async () => row(label).onPress());
  const messages = () => tree.root.findAllByType('Text').map(node => node.props.children);
  const switchUser = next => act(async () => {
    user = next;
    log.setDiagnosticAccount(next?.emailVerified ? next.uid : null);
    tree.update(React.createElement(Diagnostics));
  });
  return { tree, row, press, messages, switchUser, hints, log, copies };
}

test('diagnostics updates and copies the selected log, including entries outside the first page', async t => {
  const { row, press, messages, hints, log, copies, tree } = await mountDiagnostics(t);
  assert.equal(tree.root.findAllByType('Button').length, 0);
  assert.equal(row('Система').value.props.children, 'Windows');
  assert.ok(messages().includes('Записів немає.'));
  await act(async () => {
    hints.resolve('11');
    log.recordLog('error', 'AI assistant failed');
    for (let i = 0; i < 50; i++) log.recordLog('info', 'Sync', i);
  });
  assert.equal(row('Система').value.props.children, 'Windows 11');
  assert.ok(!messages().includes('AI assistant failed'));
  await press('Скопіювати все');
  assert.match(copies[0], /Система: Windows 11[\s\S]*error AI assistant failed[\s\S]*info Sync 49/);
  await press('Показати попередні записи');
  assert.ok(messages().includes('AI assistant failed'));
  await press('Лише помилки й попередження');
  assert.equal(row('Лише помилки й попередження').accessibilityState.checked, true);
  await act(async () => log.recordLog('warn', 'Network offline'));
  assert.ok(messages().indexOf('Network offline') < messages().indexOf('AI assistant failed'));
  assert.ok(!messages().includes('Sync 49'));
  await press('Скопіювати помилки й попередження');
  assert.match(copies[1], /error AI assistant failed[\s\S]*warn Network offline/);
  assert.doesNotMatch(copies[1], /Sync/);
});

test('sharing sends exactly the reviewed warnings and errors, then revokes only the server copy', async t => {
  const calls = [];
  const { log, press, row, messages, tree } = await mountDiagnostics(t, {
    user: { uid: 'member', emailVerified: true },
    postAccountRequest: async (uid, signal, endpoint, operation) => {
      calls.push({ uid, endpoint, operation });
      return { expiresAt: operation.action === 'share' ? Date.now() + 86400000 : 0 };
    },
  });
  await press('Переглянути перед надсиланням');
  assert.ok(messages().includes('У цьому сеансі ще немає помилок і попереджень.'));
  await act(async () => {
    log.recordLog('info', 'Local only');
    log.recordLog('warn', 'Offline');
    log.recordLog('error', 'Failed for person@example.org');
  });
  await press('Переглянути перед надсиланням');
  assert.ok(messages().includes('Failed for [REDACTED_EMAIL]'));
  assert.ok(!messages().includes('Local only'));
  await press('Скасувати');
  await press('Переглянути перед надсиланням');
  const entries = log.getDiagnosticEntries('member');
  await act(async () => log.recordLog('error', 'After preview'));
  assert.ok(!messages().includes('After preview'));
  assert.deepEqual(calls, [{ uid: 'member', endpoint: 'accountDiagnostics', operation: { action: 'status' } }]);
  await press('Надіслати журнал підтримці');
  assert.deepEqual(calls[1], { uid: 'member', endpoint: 'accountDiagnostics',
    operation: { action: 'share', version: '0.3.11', platform: 'web', entries } });
  assert.equal(row('Відкликати доступ до журналу').disabled, false);
  await press('Відкликати доступ до журналу');
  assert.deepEqual(calls[2].operation, { action: 'remove' });
  assert.equal(tree.root.findAllByProps({ label: 'Відкликати доступ до журналу' }).length, 0);
  assert.ok(messages().includes('After preview'));
});

test('diagnostic sharing survives a status retry, expires, and discards stale previews and responses on sign-out', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1700000000000 });
  const late = Promise.withResolvers();
  let attempts = 0, sending;
  const { log, press, row, tree, switchUser } = await mountDiagnostics(t, {
    user: { uid: 'member', emailVerified: true },
    postAccountRequest: async (uid, signal, endpoint, { action }) => {
      if (action === 'share') {
        sending = signal;
        return late.promise;
      }
      if (!attempts++) throw new Error('offline');
      return { expiresAt: uid === 'member' ? Date.now() + 1000 : 0 };
    },
  });
  await press('Спробувати ще раз');
  assert.ok(row('Відкликати доступ до журналу'));
  await act(async () => t.mock.timers.tick(1000));
  assert.equal(tree.root.findAllByProps({ label: 'Відкликати доступ до журналу' }).length, 0);
  await act(async () => log.recordLog('error', 'First account'));
  await press('Переглянути перед надсиланням');
  await act(async () => { row('Надіслати журнал підтримці').onPress(); });
  await switchUser({ uid: 'unverified', emailVerified: false });
  assert.ok(sending.aborted);
  assert.equal(tree.root.findAllByType('Button').length, 0);
  await switchUser({ uid: 'other', emailVerified: true });
  await act(async () => late.resolve({ expiresAt: Date.now() + 86400000 }));
  assert.equal(tree.root.findAllByProps({ label: 'Відкликати доступ до журналу' }).length, 0);
  await press('Переглянути перед надсиланням');
  assert.equal(tree.root.findAllByProps({ label: 'Надіслати журнал підтримці' }).length, 0);
});

test('an interrupted share checks the server copy without uploading again and lets the user retry revocation', async t => {
  const calls = [];
  let uploaded = false, removals = 0;
  const { log, press, tree } = await mountDiagnostics(t, {
    user: { uid: 'member', emailVerified: true },
    postAccountRequest: async (uid, signal, endpoint, { action }) => {
      calls.push(action);
      if (action === 'share') {
        uploaded = true;
        throw new Error('network');
      }
      if (action === 'remove') {
        if (!removals++) throw new Error('offline');
        uploaded = false;
      }
      return { expiresAt: uploaded ? Date.now() + 86400000 : 0 };
    },
  });
  await act(async () => log.recordLog('warn', 'Sync unavailable'));
  await press('Переглянути перед надсиланням');
  await press('Надіслати журнал підтримці');
  assert.match(tree.root.findByProps({ accessibilityRole: 'alert' }).props.children, /підтвердити надсилання/);
  await press('Скасувати');
  await press('Відкликати доступ до журналу');
  assert.match(tree.root.findByProps({ accessibilityRole: 'alert' }).props.children, /відкликати доступ/);
  await press('Відкликати доступ до журналу');
  assert.equal(uploaded, false);
  assert.deepEqual(calls, ['status', 'share', 'status', 'remove', 'remove']);
});

test('the public ID row retries with the signed-in identity and copies only the returned code', async t => {
  const auth = { currentUser: { uid: 'owner', getIdToken: async () => 'user-token' } };
  const calls = [];
  const copied = [];
  const firstResponse = Promise.withResolvers();
  t.mock.method(global, 'fetch', async (url, request) => {
    calls.push({ url, request });
    return calls.length === 1 ? firstResponse.promise : Response.json({ publicId: 'ABCD-2345' });
  });
  const access = load('src/pages/Settings/AccountAccessContext.jsx', {
    '@react-native-async-storage/async-storage': { getItem: async () => null, removeItem: async () => {} },
    'react-native': { Platform: { OS: 'web' }, AppState: { addEventListener: () => ({ remove() {} }) } },
    '../../context/ScheduleProvider': { useScheduleData: () => ({ user: auth.currentUser }), useScheduleSync: () => ({ isOnline: true }) },
    '../config/firebase': { app: { options: { projectId: 'demo-test' } }, auth },
  });
  const Row = load('src/pages/Settings/components/AccountSettings/components/PublicIdRow.jsx', {
    '../../../AccountAccessContext': access,
    'react-native': { Text: 'Text' }, 'phosphor-react-native': {},
    '../config/firebase': { app: { options: { projectId: 'demo-test' } }, auth },
    'expo-clipboard': { setStringAsync: async id => { copied.push(id); return copied.length > 1; } },
    '../../../../../components/ui/IconButton': 'Button',
    '../../../../../components/ui/SettingsKit/SettingsRow': 'Row',
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(access.AccountAccessProvider,
    { uid: 'owner', isOnline: true }, React.createElement(Row, { lang: 'uk', themeColors: colors }))); });
  t.after(async () => act(async () => tree.unmount()));
  const row = () => tree.root.findByType('Row').props;
  const press = () => act(async () => row().rightContent.props.onPress());
  assert.equal(row().valuePosition, 'below');
  assert.equal(row().value, '\u00a0');
  assert.equal(row().rightContent.props.loading, true);
  await act(async () => firstResponse.resolve(Response.json({}, { status: 503 })));
  assert.equal(row().desc, 'Не вдалося отримати ID. Повторіть спробу.');
  assert.equal(row().value, null);
  await press();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, 'https://europe-west1-demo-test.cloudfunctions.net/getAccountPublicId');
  assert.equal(calls[1].request.headers.Authorization, 'Bearer user-token');
  assert.equal(calls[1].request.body, '{}');
  assert.equal(row().value.props.children, 'ABCD-2345');
  assert.equal(row().rightContent.props.loading, false);
  assert.equal(row().value.props.selectable, true);
  await press();
  assert.equal(row().desc.props.children, 'Не вдалося скопіювати. Виділіть і скопіюйте ID вручну.');
  await press();
  assert.equal(row().desc.props.children, 'Скопійовано');
  assert.deepEqual(copied, ['ABCD-2345', 'ABCD-2345']);
});

// The shared dialog pieces are mocked as plain hosts, so the tests read what the settings code asks of them.
const dialogSurface = {
  __esModule: true,
  default: props => React.createElement('DialogCard', props),
  DIALOG_WINDOW_MARGIN: 24,
  DialogScrim: 'Scrim',
  getDialogMotionStyle: (progress, reduceMotion) => ({ motion: progress, reduced: reduceMotion }),
};

function animatedNative(timings, os = 'web') {
  class Value {
    constructor(value) { this.value = value; this.sets = []; }
    setValue(value) { this.value = value; this.sets.push(value); }
    stopAnimation() {}
  }
  return {
    Animated: {
      View: 'AnimatedView',
      ScrollView: 'Scroll',
      FlatList: 'FlatList',
      Value,
      event: () => () => {},
      timing: (value, config) => ({ start() { timings.push({ value, ...config }); }, stop() {} }),
    },
    Easing: { bezier: () => value => value },
    Modal: 'Modal',
    Platform: { OS: os },
    Pressable: 'Pressable',
    ScrollView: 'ScrollView',
    StyleSheet: { create: styles => styles, absoluteFill: {}, hairlineWidth: 1 },
    Text: 'Text',
    View: 'View',
    useWindowDimensions: () => ({ width: 1400, height: 900 }),
  };
}

async function mountLayer(t, initial = {}) {
  const timings = [];
  const closed = [];
  const env = {
    windowClass: 'large', focused: true, mounted: true, reduceMotion: false, embedded: true, route: 'Theme', ...initial,
  };
  const progress = { progress: true };
  const navigation = {
    getState: () => ({ key: 'tabs', history: [] }),
    dispatch: action => closed.push(action),
    navigate: name => closed.push(name),
  };
  const Layer = load('src/pages/Settings/SettingsLayer.jsx', {
    './AccountAccessContext': { useAccountAccess: () => ({ retry: () => {} }) },
    'react-native': animatedNative(timings, env.platform || 'ios'),
    '@react-navigation/native': {
      CommonActions: { goBack: () => ({ type: 'GO_BACK' }) },
      useIsFocused: () => env.focused,
      useNavigationState: select => select({ routes: [{ key: 'settings', state: { index: 0, routes: [{ name: env.route }] } }] }),
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
    'phosphor-react-native': { CaretLeft: 'CaretLeft' },
    '../../hooks/useReducedMotionPreference': () => env.reduceMotion,
    '../../hooks/usePresence': () => ({ mounted: env.mounted, closing: !env.focused, progress }),
    '../../hooks/useWindowClass': () => ({ windowClass: env.windowClass }),
    '../../context/AppDialogContext': { useIsAppDialogVisible: () => false },
    '../../context/AttachmentImagePreviewContext': { useAttachmentImagePreview: () => ({ isImagePreviewOpen: false }) },
    '../../context/BottomSheetPresentationContext': { useBottomSheetPresentation: () => ({ hasPresentedSheets: false }) },
    '../../context/ScheduleProvider': { useScheduleLayout: () => ({ tabBarHeight: 0 }) },
    '../../components/ui/AppButton': 'AppButton',
    '../../components/ui/CloseButton': 'CloseButton',
    '../../components/ui/DialogCard': dialogSurface,
    '../../components/ui/KeyboardAvoidingView': 'Keyboard',
    '../../components/ui/MenuItem': 'MenuItem',
    '../../components/ui/MorphingLoader': 'Loader',
    '../../components/ui/SectionLabel': 'Section',
    '../../utils/i18n': { t: key => key },
    './components/UnsavedChangesBar': 'Bar',
    './useSettingsSections': () => ({
      sections: [{ title: 'General', data: [{ screen: 'Theme', label: 'Theme', icon: 'Icon' }] }],
      isLoggingOut: false, themeColors: colors, lang: 'en',
    }),
  }).default;
  const element = () => React.createElement(Layer, {
    navigation, route: { key: 'settings' }, screenProps: {}, themeColors: colors, embedded: env.embedded,
  }, React.createElement('Page'));
  let tree;
  await act(async () => { tree = create(element()); });
  t.after(async () => act(async () => tree.unmount()));
  return {
    tree, timings, closed, progress,
    async update(next) { Object.assign(env, next); await act(async () => tree.update(element())); },
  };
}

test('General keeps the clock switch and its preview first on wide screens and available after resizing', async t => {
  const { getTimeFormat } = require('../src/utils/timeFormat.js');
  let embedded = true;
  let is24Hour = true;
  const schedule = {
    useScheduleData: () => ({ lang: 'uk', global: {} }),
    useScheduleActions: () => ({ setIs24Hour: value => { is24Hour = value; } }),
    useScheduleSync: () => ({ isDirty: false }),
  };
  const General = load('src/pages/Settings/components/preferences/GeneralSettings.jsx', {
    'react-native': animatedNative([]), 'phosphor-react-native': { Clock: 'Clock', Check: 'Check' },
    '../../../../layouts/SettingsScreenLayout': 'Page',
    '../../../../layouts/SettingsPresentationContext': { useSettingsPresentation: () => ({ embedded }) },
    '../../../../components/ui/SettingsKit/SettingsGroup': 'Group',
    '../../../../components/ui/SettingsKit/SettingsSelectionRow': 'SelectionRow',
    '../../../../context/ScheduleProvider': schedule, '../../context/ScheduleProvider': schedule,
    './NavigationSettings': { SidebarOptions: 'Sidebar' },
    './components/Premium/OrbitMotion': 'OrbitMenuIcon', '../../components/ui/AccountAvatar': {},
    '../../context/TimeFormatContext': { useTimeFormat: () => getTimeFormat(is24Hour) },
    '../../hooks/useReducedMotionPreference': () => false, '../../hooks/useWinterSeason': () => false,
    '../../config/scheduleRecognition': {}, '../../config/support': {}, '../../utils/scheduleDisplay': {},
    '../../components/ui/AppSwitch': 'Switch', '../MorphingLoader': 'Loader',
    '../../utils/haptics': { triggerHaptic() {} }, '../../../utils/haptics': {},
    '../../context/AdsContext': {}, '../../context/AppDialogContext': {}, './AccountAccessContext': {},
    '../../services/cookieConsentService': {}, '../../services/appIconService': {},
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(General)); });
  t.after(async () => act(async () => tree.unmount()));
  const clock = () => tree.root.findAllByType('Pressable')[0];
  const render = () => act(async () => tree.update(React.createElement(General)));
  assert.equal(tree.root.findAllByType('Group')[0].props.title, 'Мова й час');
  assert.equal(clock().props.accessibilityLabel, '24-годинний формат');
  assert.equal(clock().props['aria-checked'], true);
  clock().props.onPress();
  await render();
  assert.equal(clock().props['aria-checked'], false);
  assert.equal(clock().findByType('Switch').props.value, false);
  assert.ok(clock().findAllByType('Text').some(node => node.props.children === '1:30 PM'));
  embedded = false;
  await render();
  clock().props.onKeyDown({ key: ' ', preventDefault() {}, stopPropagation() {} });
  await render();
  assert.equal(clock().props['aria-checked'], true);
  assert.ok(clock().findAllByType('Text').some(node => node.props.children === '13:30'));
});

test('the settings dialog sits on the shared surface with the shared scrim and motion', async t => {
  const ui = await mountLayer(t);
  const modal = ui.tree.root.findByType('Modal');
  assert.equal(modal.props.visible, true);
  assert.equal(modal.props.animationType, 'none', 'the card animates itself, so the Modal must not fade too');
  const scrim = ui.tree.root.findByType('Scrim');
  assert.equal(scrim.props.color, colors.scrimColor);
  assert.equal(scrim.props.progress, ui.progress);
  const card = ui.tree.root.findByType('DialogCard');
  assert.equal(card.props.surface, true);
  assert.equal(card.props.dataSet.planitSettings, 'true');
  const style = flat(card.props.style);
  assert.equal(style.backgroundColor, colors.backgroundColor);
  assert.equal(style.borderColor, colors.borderColor);
  assert.equal(style.motion, ui.progress);
  assert.equal(style.borderRadius, undefined, 'the radius, border width, shadow and height cap come from the surface');
  assert.equal(style.boxShadow, undefined);
  assert.equal(style.maxHeight, undefined);
  assert.equal(ui.tree.root.findAllByType('CloseButton').length, 1);
  await act(async () => scrim.props.onPress());
  assert.deepEqual(ui.closed, ['ScheduleTab']);
});

test('the dialog stays mounted until the exit motion ends and follows reduced motion', async t => {
  const ui = await mountLayer(t);
  await ui.update({ focused: false, mounted: true });
  assert.equal(ui.tree.root.findByType('Modal').props.visible, true);
  await ui.update({ mounted: false });
  assert.equal(ui.tree.root.findByType('Modal').props.visible, false);
  await ui.update({ focused: true, mounted: true, reduceMotion: true });
  assert.equal(flat(ui.tree.root.findByType('DialogCard').props.style).reduced, true);
});

test('narrower windows show the settings as a page without a dialog', async t => {
  const ui = await mountLayer(t, { windowClass: 'medium' });
  assert.equal(ui.tree.root.findAllByType('Modal').length, 0);
  const page = ui.tree.root.findByType('DialogCard');
  assert.equal(page.props.surface, false);
  assert.equal(page.props.wide, false);
  assert.equal(page.props.dataSet, undefined);
  assert.equal(ui.tree.root.findAllByType('Page').length, 1);
  assert.equal(ui.tree.root.findAllByType('MenuItem').length, 1);
  assert.equal(ui.tree.root.findAllByType('Bar').length, 0, 'narrow settings omit the unsaved-changes bar');
});

test('web appearance and general preferences use the standard dialog width', async t => {
  const originalDocument = global.document;
  global.document = { addEventListener() {}, removeEventListener() {} };
  const ui = await mountLayer(t, { platform: 'web', route: 'General', windowClass: 'xlarge' });
  t.after(() => { global.document = originalDocument; });
  const maxWidth = () => flat(ui.tree.root.findByType('DialogCard').props.style).maxWidth;
  assert.equal(maxWidth(), undefined);
  await ui.update({ route: 'Theme' });
  assert.equal(maxWidth(), undefined);
});

test('on web Escape closes Settings only after the native time picker dialog closes', async t => {
  const originalDocument = global.document;
  let keydown;
  let pickerOpen = true;
  global.document = {
    addEventListener(type, listener) { if (type === 'keydown') keydown = listener; },
    removeEventListener() {},
    querySelector(selector) { return selector === 'dialog[open]' && pickerOpen ? {} : null; },
  };
  const ui = await mountLayer(t, { platform: 'web' });
  t.after(() => { global.document = originalDocument; });
  const escape = { key: 'Escape', preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
  await act(async () => keydown(escape));
  assert.equal(escape.defaultPrevented, undefined);
  assert.deepEqual(ui.closed, []);
  pickerOpen = false;
  await act(async () => keydown(escape));
  assert.equal(escape.defaultPrevented, true);
  assert.deepEqual(ui.closed, ['ScheduleTab']);
});

test('switching sections fades the new page in once, never for the account forms', async t => {
  const ui = await mountLayer(t);
  assert.equal(ui.timings.length, 0, 'the first page does not fade');
  await ui.update({ route: 'Language' });
  assert.equal(ui.timings.length, 1);
  assert.equal(ui.timings[0].toValue, 1);
  assert.equal(ui.timings[0].duration, 120);
  assert.deepEqual(ui.timings[0].value.sets, [0]);
  await ui.update({ route: 'AccountSettings' });
  assert.equal(ui.timings.length, 2);
  await ui.update({ route: 'ChangeName' });
  await ui.update({ route: 'AccountSettings' });
  assert.equal(ui.timings.length, 2, 'opening and closing a form leaves the page alone');
  await ui.update({ route: 'ChangePassword' });
  await ui.update({ route: 'ChangeEmail' });
  assert.equal(ui.timings.length, 2);
  await ui.update({ route: 'Theme', reduceMotion: true });
  assert.equal(ui.timings.length, 2, 'reduced motion switches instantly');
});

async function mountScreenLayout(t, initial = {}) {
  const env = { focused: true, mounted: true, embedded: true, route: 'ChangeName', reduceMotion: false, ...initial };
  const calls = [];
  const progress = { progress: true };
  const navigation = { popTo: name => calls.push(['popTo', name]), canGoBack: () => true, goBack() {} };
  const Layout = load('src/layouts/SettingsScreenLayout.jsx', {
    'react-native': { ...animatedNative([], env.platform), useColorScheme: () => env.systemScheme || 'light' },
    'expo-status-bar': { StatusBar: 'StatusBar' },
    '@react-navigation/native': { useIsFocused: () => env.focused, useNavigation: () => navigation, useRoute: () => ({ name: env.route }) },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    '../context/ScheduleProvider': {
      useScheduleData: () => ({ global: { theme: env.theme ?? ['system', 'blue'], appearance: env.appearance }, lang: 'en' }),
      useScheduleLayout: () => ({ tabBarHeight: 0 }),
    },
    '../components/StudyBackground': { default: 'StudyBackground' },
    '../components/ui/SettingsHeader': props => React.createElement('Header', props),
    '../components/ui/EdgeGradientScrim': { __esModule: true, default: 'EdgeGradientScrim', HEADER_FADE_EXTENT: 48 },
    '../components/ui/DialogCard': dialogSurface,
    '../components/ui/KeyboardAvoidingView': 'Keyboard',
    '../navigation/navigationMetrics': { usesFloatingBottomNavigation: () => false },
    '../hooks/useReducedMotionPreference': () => env.reduceMotion,
    '../hooks/usePresence': () => ({ mounted: env.mounted, progress }),
    '../hooks/useScrollEdgeBlur': () => null,
    '../hooks/useSettingsScreenEnter': () => ({}),
    './SettingsPresentationContext': { ...presentationModule, useSettingsPresentation: () => ({ embedded: env.embedded, dialog: env.dialog }) },
  }).default;
  const element = () => React.createElement(Layout, { listProps: env.listProps, coverHeader: env.coverHeader, panes: env.panes }, React.createElement('Form'));
  let tree;
  await act(async () => { tree = create(element()); });
  t.after(async () => act(async () => tree.unmount()));
  return {
    tree, calls, progress,
    async update(next) { Object.assign(env, next); await act(async () => tree.update(element())); },
  };
}

test('the assistant opened through settings keeps the assistant background preferences', async t => {
  const ui = await mountScreenLayout(t, {
    route: 'Theme', theme: ['dark', 'aurora'],
    appearance: { screenBackgrounds: { settings: { source: 'none' }, assistant: { opacity: 0.25 } } },
  });
  assert.equal(ui.tree.root.findAllByType('StudyBackground').length, 0);
  await ui.update({ route: 'TaskAssistant' });
  assert.deepEqual(ui.tree.root.findByType('StudyBackground').props,
    { landscape: 'aurora', opacity: 0.25, saturation: 1 });
  await ui.update({ embedded: false, route: 'Theme', appearance: {} });
  assert.equal(ui.tree.root.findByType('StudyBackground').props.landscape, 'aurora');
});

test('a settings list uses the page scroll container and keeps its header and footer', async t => {
  const listProps = { data: ['icons'], ListFooterComponent: React.createElement('Hint') };
  const ui = await mountScreenLayout(t, { route: 'AppIcon', listProps });
  const list = ui.tree.root.findByType('FlatList');
  assert.equal(ui.tree.root.findAllByType('Scroll').length, 0);
  assert.equal(list.props.ListHeaderComponent.type, 'Form');
  assert.equal(list.props.ListFooterComponent.type, 'Hint');
  assert.equal(list.props.data, listProps.data);
  assert.equal(typeof list.props.onScroll, 'function');
  await ui.update({ listProps: undefined });
  assert.equal(ui.tree.root.findByType('Scroll').findByType('Form').type, 'Form');
});

test('settings status bar follows the resolved system appearance', async t => {
  const ui = await mountScreenLayout(t, { embedded: false, systemScheme: 'light' });
  assert.equal(ui.tree.root.findByType('StatusBar').props.style, 'dark');
  await ui.update({ systemScheme: 'dark' });
  assert.equal(ui.tree.root.findByType('StatusBar').props.style, 'light');
});

test('a settings cover reaches the top edge and keeps its navigation visible', async t => {
  const coverHeader = { title: React.createElement('Wordmark'), backgroundColor: '#211D3C' };
  const ui = await mountScreenLayout(t, { route: 'Premium', embedded: false, coverHeader });
  const padding = () => flat(ui.tree.root.findByType('Scroll').props.contentContainerStyle).paddingTop;
  assert.equal(padding(), 0);
  assert.equal(ui.tree.root.findByType('StatusBar').props.style, 'light');
  assert.equal(ui.tree.root.findByType('Header').props.cover, coverHeader);
  await ui.update({ coverHeader: undefined });
  assert.equal(padding(), 80);
  assert.equal(ui.tree.root.findByType('StatusBar').props.style, 'dark');
  const scrollY = { interpolate: values => values };
  const header = await mountHeader(t, { embedded: false, cover: coverHeader, scrollY });
  const gradient = header.tree.root.findByType('HeaderGradient');
  const backdrop = flat(gradient.parent.props.style);
  assert.equal(backdrop.bottom, -48);
  assert.deepEqual(backdrop.opacity.inputRange, [0, 30, 60]);
  assert.equal(gradient.props.colors[0], coverHeader.backgroundColor);
  assert.match(gradient.props.colors.at(-1), /, 0\)$/);
  assert.ok(header.tree.root.findByType('Wordmark'));
  assert.equal(header.tree.root.findByType('CaretLeft').props.color, '#FFFFFF');
});

test('an account form opens on the shared dialog surface without a second scrim', async t => {
  const ui = await mountScreenLayout(t);
  const modal = ui.tree.root.findByType('Modal');
  assert.equal(modal.props.visible, true);
  assert.equal(modal.props.animationType, 'none');
  assert.equal(ui.tree.root.findAllByType('Scrim').length, 0, 'the settings dialog underneath already dims the app');
  const card = ui.tree.root.findByType('DialogCard');
  assert.equal(card.props.surface, true);
  assert.equal(card.props.wide, false);
  const style = flat(card.props.style);
  assert.equal(style.maxWidth, SURFACE.dialogWidth.md);
  assert.equal(style.maxWidth, 560);
  assert.equal(style.width, '100%');
  assert.equal(style.motion, ui.progress);
  assert.equal(style.backgroundColor, colors.backgroundColor);
  assert.equal(style.borderColor, colors.borderColor);
  assert.equal(style.borderRadius, undefined);
  assert.equal(ui.tree.root.findAllByType('Form').length, 1);
  assert.equal(ui.tree.root.findByType('Header').props.onBack !== undefined, true);
  await act(async () => modal.props.onRequestClose());
  await act(async () => ui.tree.root.findByType('Header').props.onBack());
  assert.deepEqual(ui.calls, [['popTo', 'AccountSettings'], ['popTo', 'AccountSettings']]);
});

test('the form dialog stays mounted through its exit motion', async t => {
  const ui = await mountScreenLayout(t);
  await ui.update({ mounted: false });
  assert.equal(ui.tree.root.findByType('Modal').props.visible, false);
});

test('other settings pages and phones keep their layout without a dialog', async t => {
  const page = await mountScreenLayout(t, { route: 'Theme' });
  assert.equal(page.tree.root.findAllByType('Modal').length, 0);
  assert.equal(page.tree.root.findAllByType('Form').length, 1);
  const phone = await mountScreenLayout(t, { embedded: false });
  assert.equal(phone.tree.root.findAllByType('Modal').length, 0, 'narrow screens show the form as a full page');
  assert.equal(phone.tree.root.findAllByType('Scrim').length, 0);
  assert.equal(phone.tree.root.findByType('Header').props.onBack, undefined);
});

test('settings forms make room for the keyboard once on every platform', async t => {
  const room = async env => {
    const { root } = (await mountScreenLayout(t, { route: 'ChangeName', embedded: false, ...env })).tree;
    return {
      lifted: root.findAllByType('Keyboard').map(view => view.props.enabled !== false),
      scrollInsets: root.findAllByType('Scroll').map(scroll => scroll.props.automaticallyAdjustKeyboardInsets),
    };
  };
  assert.deepEqual(await room({ platform: 'android' }), { lifted: [true], scrollInsets: [true] });
  assert.deepEqual(await room({ platform: 'ios' }), { lifted: [false], scrollInsets: [true] },
    'on iOS the scroll view follows the field itself');
  assert.deepEqual(await room({ platform: 'ios', panes: true }), { lifted: [true], scrollInsets: [] });
  assert.deepEqual(await room({ platform: 'android', embedded: true, dialog: true, route: 'FileLibrary' }),
    { lifted: [false], scrollInsets: [false] }, 'the settings dialog around the page rises instead');
  assert.deepEqual(await room({ platform: 'android', embedded: true, dialog: true }),
    { lifted: [true, false], scrollInsets: [false] }, 'an account form rises with its own dialog');
});

async function mountHeader(t, props = {}, navigationOverrides = {}) {
  const calls = [];
  const navigation = { canGoBack: () => true, goBack: () => calls.push('goBack'), ...navigationOverrides };
  const native = animatedNative([]);
  const Header = load('src/components/ui/SettingsHeader.jsx', {
    'expo-linear-gradient': { LinearGradient: 'HeaderGradient' },
    'react-native': {
      ...native,
      TouchableOpacity: 'Touchable',
      Animated: { ...native.Animated, Text: 'AnimatedText', multiply: first => first, add: first => first },
    },
    '@react-navigation/native': { useNavigation: () => navigation },
    'phosphor-react-native': { CaretLeft: 'CaretLeft' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0 }) },
    './AppBlur': 'Blur',
    './AppButton': 'AppButton',
    './AppGlass': 'AppGlass',
    './AppToolbar': props => React.createElement('Toolbar', props, props.left, props.right),
    './EdgeGradientScrim': { __esModule: true, default: 'EdgeGradientScrim', HEADER_FADE_EXTENT: 48 },
    '../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'en' }) },
    '../../hooks/useAppTheme': () => ({ colors }),
    '../../utils/haptics': { triggerHaptic: name => calls.push(name) },
    '../../hooks/useReducedMotionPreference': () => false,
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Header, { embedded: true, title: 'Theme', ...props })); });
  t.after(async () => act(async () => tree.unmount()));
  return { tree, calls, toolbar: () => tree.root.findByType('Toolbar') };
}

test('the embedded page header is the shared toolbar with a labelled back button', async t => {
  const right = React.createElement('Save');
  const ui = await mountHeader(t, { parentTitle: 'Account', contentMaxWidth: 720, rightButton: right, onBack: undefined });
  const toolbar = ui.toolbar();
  assert.equal(toolbar.props.title, 'Theme');
  assert.equal(toolbar.props.right, right);
  assert.equal(ui.tree.root.findAllByType('Save').length, 1);
  const style = flat(toolbar.props.style);
  assert.equal(style.maxWidth, 720);
  assert.equal(style.width, '100%');
  assert.equal(style.borderBottomWidth, 0, 'the line under the bar spans the page, so the bar draws none');
  const back = ui.tree.root.findByType('AppButton');
  assert.equal(back.props.variant, 'ghost');
  assert.equal(back.props.label, 'Account');
  assert.equal(back.props.accessibilityLabel, 'Back');
  await act(async () => back.props.onPress());
  assert.deepEqual(ui.calls, ['navigateBack', 'goBack']);
});

test('the back button runs a page override and is hidden at the top of a section', async t => {
  const calls = [];
  const custom = await mountHeader(t, { parentTitle: 'Schedules', onBack: () => calls.push('custom') });
  await act(async () => custom.tree.root.findByType('AppButton').props.onPress());
  assert.deepEqual(calls, ['custom']);
  assert.deepEqual(custom.calls, ['navigateBack']);
  const root = await mountHeader(t, {});
  assert.equal(root.toolbar().props.left, undefined);
  assert.equal(root.tree.root.findAllByType('AppButton').length, 0);
  const first = await mountHeader(t, { parentTitle: 'Account' }, { canGoBack: () => false });
  assert.equal(first.toolbar().props.left, undefined);
  const withoutWidth = await mountHeader(t, { contentMaxWidth: undefined });
  assert.equal(flat(withoutWidth.toolbar().props.style).maxWidth, undefined);
});

test('the phone header centers its title and gives a long one the free space beside the narrower control', async t => {
  const insets = tree => {
    const container = tree.root.findAllByType('View').find(node => node.props.pointerEvents === 'none');
    const { position, left, right } = flat(container.props.style);
    assert.equal(position, 'absolute');
    const [before, titles, after] = container.children.map(node => flat(node.props.style));
    assert.deepEqual([before.flexShrink, titles.flexShrink, after.flexShrink, titles.maxWidth], [1, 0, 1, '100%'], 'the spacers give way before the title is cut');
    return { left, right, centered: [left + before.width, right + after.width] };
  };
  const ui = await mountHeader(t, { embedded: false, title: 'About PlanIt', rightButton: undefined });
  assert.deepEqual(insets(ui.tree), { left: 56, right: 12, centered: [56, 56] });

  const right = React.createElement('Save');
  const withWideRight = await mountHeader(t, { embedded: false, title: 'Schedule', rightButton: right });
  const slots = withWideRight.tree.root.findAllByType('View').filter(node => typeof node.props.onLayout === 'function');
  assert.equal(slots.length, 2);
  await act(async () => slots[1].props.onLayout({ nativeEvent: { layout: { width: 92 } } }));
  assert.deepEqual(insets(withWideRight.tree), { left: 56, right: 104, centered: [104, 104] }, 'a wider right action is never overlapped');
});

test('administration opens with a passkey, confirms each change and clears the reviewed account on edit', async ctx => {
  let allow = false;
  const calls = [];
  const env = await mountOwnerSession(ctx, {
    confirm: async options => {
      assert.match(options.title, /BBBB-3333/);
      return allow;
    },
    action: async (uid, action, publicId, signal, { ticket, parameters }) => {
      calls.push({ uid, action, publicId, ticket, parameters });
      if (action === 'unlock') return { ticket: 'verified' };
      return { status: { publicId, unlimited: action === 'grant', restrictedUntil: 0, bonusUntil: 0 } };
    },
  });
  const { press, tree, input } = env;
  await env.open();
  assert.equal(calls[0].action, 'unlock');
  await input('bbbb3333');
  await press('Перевірити доступ');
  await press('Увімкнути безліміт ШІ');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], { uid: 'owner', action: 'status', publicId: 'BBBB-3333', ticket: 'verified', parameters: {} });
  allow = true;
  await press('Увімкнути безліміт ШІ');
  assert.deepEqual(calls[2], { uid: 'owner', action: 'grant', publicId: 'BBBB-3333', ticket: 'verified', parameters: {} });
  assert.equal(tree.root.findAllByProps({ label: 'Вимкнути безліміт ШІ' }).length, 1);
  await input('AAAA-2222');
  assert.deepEqual(tree.root.findAllByType('Button').map(node => node.props.label),
    ['Перевірити доступ', 'Очистити', 'Оголошення й сервіси ШІ', 'Журнал дій', 'Учасники Orbit', 'Показники Orbit', 'Показати фото зі скаргами']);
  await press('Перевірити доступ');
  assert.equal(tree.root.findAllByProps({ label: 'Призупинити зміни в хмарі на добу' }).length, 0);
});

test('owner reviews both languages, confirms a single immutable preview and can withdraw the announcement', async ctx => {
  const calls = [];
  const prompts = [];
  let allow = false;
  let draft;
  const env = await mountOwnerSession(ctx, {
    confirm: async options => { prompts.push(options); return allow; },
    action: async (uid, action, publicId, signal, { ticket, parameters }) => {
      if (action === 'unlock') return { ticket: 'verified' };
      assert.equal(ticket, 'verified');
      assert.equal(publicId, null);
      calls.push({ action, parameters });
      if (action === 'systemSettings') return { board: { enabled: true, items: [] },
        ai: { recognition: 'disabled', assistant: 'running' } };
      if (action === 'reviewAnnouncement') {
        draft = parameters.draft;
        return { preview: { id: 'reviewed', draft } };
      }
      if (action === 'pauseAi') return { ai: { assistant: 'paused' } };
      if (action === 'publishAnnouncement') return { board: { enabled: true,
        items: [{ ...draft, id: 'reviewed', expiresAt: Date.now() + 3600000 }] } };
      if (action === 'withdrawAnnouncement') return { board: { enabled: true, items: [] } };
      throw Error(action);
    },
  });
  const { press, tree } = env;
  await env.open();
  await press('Оголошення й сервіси ШІ');
  const assistantAction = () => tree.root.findByProps({ label: 'Помічник' }).props.rightContent.props;
  assert.equal(assistantAction().label, 'Призупинити');
  assert.equal(tree.root.findByProps({ label: 'Хмарне розпізнавання розкладу' }).props.rightContent, false);
  await act(async () => assistantAction().onPress());
  assert.equal(calls.length, 1);
  assert.equal(prompts.at(-1).message, 'Помічник');
  allow = true;
  await act(async () => assistantAction().onPress());
  assert.deepEqual(calls.at(-1), { action: 'pauseAi', parameters: { service: 'assistant' } });
  assert.equal(assistantAction().label, 'Відновити');
  await press('Нове оголошення');
  const change = (label, text) => act(async () => tree.root.findByProps({ accessibilityLabel: label }).props.onChangeText(text));
  const check = () => tree.root.findByProps({ label: 'Перевірити й переглянути' }).props;
  await change('Українська · Заголовок', ' Новини ');
  await change('Українська · Текст оголошення', 'Оновлення в середу.');
  assert.equal(check().disabled, true);
  await change('English · Заголовок', 'News');
  await change('English · Текст оголошення', 'https://example.org');
  assert.equal(check().disabled, true);
  await change('English · Текст оголошення', 'Update on Wednesday.');
  assert.equal(check().disabled, false);
  await press('Вебсайт PlanIt');
  await press('1 день');
  await press('Перевірити й переглянути');
  assert.equal(draft.translations.uk.title, 'Новини');
  assert.equal(draft.link, 'website');
  assert.equal(draft.days, 1);
  assert.ok(tree.root.findByProps({ children: 'Update on Wednesday.' }));
  assert.ok(tree.root.findByProps({ children: 'Оновлення в середу.' }));
  allow = false;
  await press('Опублікувати оголошення');
  assert.equal(calls.at(-1).action, 'reviewAnnouncement');
  assert.equal(prompts.at(-1).message, 'Новини\nNews');
  allow = true;
  await press('Опублікувати оголошення');
  assert.deepEqual(calls.at(-1), { action: 'publishAnnouncement', parameters: { announcementId: 'reviewed' } });
  await press('Новини');
  assert.ok(tree.root.findByProps({ children: 'Update on Wednesday.' }));
  assert.ok(tree.root.findByProps({ children: 'Оновлення в середу.' }));
  assert.equal(tree.root.findByProps({ label: 'Новини' }).props.accessibilityState.expanded, true);
  assert.equal(calls.at(-1).action, 'publishAnnouncement');
  await press('Відкликати оголошення');
  assert.deepEqual(calls.at(-1), { action: 'withdrawAnnouncement', parameters: { announcementId: 'reviewed' } });
  assert.equal(tree.root.findAllByProps({ label: 'Відкликати оголошення' }).length, 0);
  await env.background();
  assert.equal(tree.root.findAllByProps({ label: 'Нове оголошення' }).length, 0);
});

test('web images need translated descriptions, release local URLs and use the moderated preview until edited', async ctx => {
  const revoke = ctx.mock.method(URL, 'revokeObjectURL', () => {});
  const calls = [];
  const asset = { uri: 'blob:source', width: 1600, height: 900, mimeType: 'image/png' };
  const Editor = load('src/pages/Settings/components/Administration/AnnouncementEditor.jsx', {
    'react-native': { Platform: { OS: 'web' }, Image: 'Image', Text: 'Text', View: 'View', StyleSheet: { create: styles => styles } },
    '../services/announcementService': {},
    './ui/AppButton': 'Button',
    '../../../../components/ui/AppButton': 'Button',
    '../../../../components/ui/AppTextInput': 'Input',
    'expo-image-picker': { launchImageLibraryAsync: async () => ({ assets: [asset] }) },
    'expo-image-manipulator': { SaveFormat: { JPEG: 'jpeg' }, manipulateAsync: async (uri, actions, options) => {
      assert.equal(uri, asset.uri);
      assert.deepEqual(actions, [{ resize: { width: 960 } }]);
      assert.equal(options.format, 'jpeg');
      assert.equal(options.base64, true);
      return { uri: 'blob:jpeg', base64: '/9j/AAAA' };
    } },
  }).default;
  const { t } = load('src/utils/i18n.js');
  const copy = (key, params) => t('settings.account_settings.owner.' + key, 'en', params);
  const run = async (action, parameters) => {
    calls.push({ action, parameters });
    return { id: 'preview', draft: { ...parameters.draft, image: '/9j/BBBB' } };
  };
  let tree;
  await act(async () => { tree = create(React.createElement(Editor, { lang: 'en', themeColors: colors, run, copy })); });
  ctx.after(() => act(async () => tree.unmount()));
  const button = key => tree.root.findByProps({ label: copy(key) }).props;
  const input = (name, value) => act(async () => tree.root.findByProps({ accessibilityLabel: name }).props.onChangeText(value));
  for (const [lang, title, body] of [['Українська', 'Новини', 'У середу оновлення.'], ['English', 'News', 'An update on Wednesday.']]) {
    await input(lang + ' · ' + copy('announcement_title'), title);
    await input(lang + ' · ' + copy('announcement_body'), body);
  }
  assert.equal(button('reviewAnnouncement').disabled, false);
  await act(async () => button('add_announcement_image').onPress());
  assert.deepEqual(revoke.mock.calls.map(call => call.arguments[0]), ['blob:jpeg', 'blob:source']);
  await input('Українська · Image description', 'Календар');
  assert.equal(button('reviewAnnouncement').disabled, true);
  await input('English · Image description', 'Calendar');
  assert.equal(button('reviewAnnouncement').disabled, false);
  await act(async () => button('reviewAnnouncement').onPress());
  assert.equal(calls[0].parameters.draft.image, '/9j/AAAA');
  assert.equal(tree.root.findByType('Image').props.source.uri, 'data:image/jpeg;base64,/9j/BBBB');
  await act(async () => tree.root.findByProps({ label: 'Edit' }).props.onPress());
  assert.equal(tree.root.findAllByProps({ label: copy('publishAnnouncement') }).length, 0);
  await act(async () => button('remove_announcement_image').onPress());
  assert.equal(tree.root.findAllByType('Image').length, 0);
  asset.mimeType = 'image/svg+xml';
  await act(async () => button('add_announcement_image').onPress());
  assert.ok(tree.root.findByProps({ children: copy('announcement_image_invalid') }));
  assert.equal(calls.length, 1);
});

test('owner opens a shared log for the reviewed ID only, clears it on expiry and can leave during refresh', async ctx => {
  const late = Promise.withResolvers();
  let report = null, reading;
  const env = await mountOwnerSession(ctx, {
    action: async (uid, action, publicId, signal, { ticket }) => {
      if (action === 'unlock') return { ticket: 'verified' };
      if (action === 'status') return { status: { publicId } };
      if (action === 'audit') return { audit: { items: [] } };
      assert.equal(action, 'diagnostics');
      assert.equal(ticket, 'verified');
      assert.equal(publicId, 'BBBB-3333');
      reading = signal;
      return report === late ? late.promise : { publicId, diagnostics: report };
    },
  });
  const { tree, press, input } = env;
  const visible = props => tree.root.findAllByProps(props).length > 0;
  await env.open();
  await input('BBBB-3333');
  assert.equal(visible({ label: 'Журнал помилок' }), false);
  await press('Перевірити доступ');
  assert.equal(reading, undefined);
  await press('Журнал помилок');
  assert.ok(visible({ label: 'Немає доступного журналу.' }));
  const snapshot = { entries: [{ at: Date.now(), message: 'Request failed', level: 'error' }],
    platform: 'ios', version: '0.4.0', sharedAt: Date.now(), expiresAt: Date.now() + 1000 };
  report = snapshot;
  await press('Оновити журнал');
  assert.ok(visible({ label: 'iOS · 0.4.0' }));
  assert.ok(visible({ children: 'Request failed' }));
  await env.tick(1000);
  assert.equal(visible({ children: 'Request failed' }), false);
  report = { ...snapshot, expiresAt: Date.now() + 60000 };
  await press('Оновити журнал');
  await press('Згорнути журнал');
  assert.equal(visible({ children: 'Request failed' }), false);
  await press('Журнал помилок');
  await input('CCCC-4444');
  assert.equal(visible({ children: 'Request failed' }), false);
  await input('BBBB-3333');
  await press('Перевірити доступ');
  report = late;
  await act(async () => { tree.root.findByProps({ label: 'Журнал помилок' }).props.onPress(); });
  await press('Журнал дій');
  assert.equal(reading.aborted, true);
  await act(async () => late.resolve({ diagnostics: { ...snapshot, expiresAt: Date.now() + 60000 } }));
  assert.ok(visible({ label: 'У журналі ще немає записів.' }));
  assert.equal(visible({ children: 'Request failed' }), false);
});

test('the owner client rejects an unexpected account, malformed entries and invalid deadlines', async () => {
  const sharedAt = Date.now();
  const report = { entries: [{ at: sharedAt, level: 'warn', message: 'Offline' }],
    platform: 'web', version: '0.3.11', sharedAt, expiresAt: sharedAt + 86400000 };
  let result;
  const { authorizeAccountAction } = load('src/services/ownerAccessService.js', {
    './ownerPasskey': {}, 'expo-crypto': {},
    './accountAccessService': { requestAccountAccess: async () => result },
  });
  const publicId = 'BBBB-3333';
  const read = () => authorizeAccountAction('owner', 'diagnostics', publicId,
    new AbortController().signal, { ticket: 'verified' });
  result = { publicId, diagnostics: report };
  assert.deepEqual(await read(), result);
  for (result of [
    { publicId: 'CCCC-4444', diagnostics: report }, { publicId },
    { publicId, diagnostics: { ...report, entries: [{ ...report.entries[0], level: 'info' }] } },
    { publicId, diagnostics: { ...report, expiresAt: sharedAt + 86400001 } },
  ]) await assert.rejects(read(), /unavailable/);
});

test('a slow audit cannot block another section or overwrite a newer page when it finally responds', async ctx => {
  const audit = Promise.withResolvers();
  let signal;
  const env = await mountOwnerSession(ctx, {
    action: async (uid, action, publicId, request) => {
      if (action === 'unlock') return { ticket: 'verified' };
      if (action === 'audit') {
        signal = request;
        return audit.promise;
      }
      if (action === 'members') return { members: { checkedAt: Date.now(), items: [
        { publicId: 'BBBB-3333', terms: [{ source: 'manual', until: Date.now() + 60000 }] },
      ] } };
      assert.equal(action, 'avatarReports');
      return { avatarReports: [] };
    },
  });
  await env.open();
  const find = label => env.tree.root.findByProps({ label }).props;
  await act(async () => { find('Журнал дій').onPress(); });
  assert.equal(find('Журнал дій').loading, true);
  assert.equal(find('Учасники Orbit').disabled, false);
  assert.equal(env.tree.root.findByType('Input').props.editable, true);
  await env.press('Учасники Orbit');
  assert.equal(signal.aborted, true);
  await act(async () => audit.resolve({ audit: { items: [] } }));
  assert.match(find('BBBB-3333').desc, /Доступ надав адміністратор/);
  assert.equal(find('Журнал дій').loading, false);
  await env.press('Журнал дій');
  assert.equal(env.tree.root.findAllByProps({ label: 'BBBB-3333' }).length, 0);
  assert.ok(find('У журналі ще немає записів.'));
  await env.press('Показати фото зі скаргами');
  assert.equal(env.tree.root.findAllByProps({ label: 'У журналі ще немає записів.' }).length, 0);
  assert.equal(env.lockOwnerSession.mock.callCount(), 0);
});

test('a timed out read releases the controls even if the transport ignores abort, while writes stay exclusive', async ctx => {
  const slow = Promise.withResolvers();
  const write = Promise.withResolvers();
  let signal;
  const env = await mountOwnerSession(ctx, {
    confirm: async () => true,
    action: async (uid, action, publicId, request) => {
      if (action === 'unlock') return { ticket: 'verified' };
      if (action === 'audit') {
        signal = request;
        return slow.promise;
      }
      if (action === 'status') return { status: { publicId } };
      assert.equal(action, 'grant');
      return write.promise;
    },
  });
  await env.open();
  const find = label => env.tree.root.findByProps({ label }).props;
  await act(async () => { find('Журнал дій').onPress(); });
  await env.tick(35000);
  assert.equal(signal.aborted, true);
  assert.equal(find('Журнал дій').loading, false);
  assert.ok(env.tree.root.findByProps({ children: 'Не вдалося отримати дані. Спробуйте ще раз.' }));
  await env.input('BBBB-3333');
  await env.press('Перевірити доступ');
  await act(async () => { find('Увімкнути безліміт ШІ').onPress(); });
  await act(async () => slow.reject(new Error('locked')));
  assert.equal(find('Журнал дій').disabled, true);
  await act(async () => write.resolve({ status: { publicId: 'BBBB-3333', unlimited: true } }));
  assert.ok(find('Вимкнути безліміт ШІ'));
  assert.equal(find('Журнал дій').disabled, false);
  assert.equal(env.lockOwnerSession.mock.callCount(), 0);
});

test('the owner audit displays details on demand, pages without mutating anything and clears on background', async ctx => {
  const env = await mountOwnerSession(ctx, {
    confirm: async () => assert.fail('Read-only operation'),
    action: async (uid, action, publicId, signal, { ticket, parameters }) => {
      if (action === 'unlock') return { ticket: 'verified' };
      assert.equal(action, 'audit');
      assert.equal(ticket, 'verified');
      const at = Date.now();
      if (parameters.cursor) {
        assert.equal(parameters.cursor, 'first');
        return { audit: { items: [{ id: 'older', at, action: 'unlock', outcome: 'denied', source: 'app', reason: 'locked' }] } };
      }
      return { audit: { items: [{ id: 'first', at, action: 'grant', outcome: 'success', publicId: 'BBBB-3333',
        source: 'app', uid, platform: 'ios', client: { osBuild: '23A', model: 'iPhone', version: '0.3.2', build: '9' },
        before: { unlimited: false }, after: { unlimited: true }, ip: '203.0.113.1' }], next: 'first' } };
    },
  });
  const { press, tree } = env;
  const title = 'Увімкнути безліміт ШІ · BBBB-3333';
  await env.open();
  await press('Журнал дій');
  assert.match(tree.root.findByProps({ label: title }).props.desc, /Виконано · iOS/);
  await press(title);
  const details = tree.root.findByProps({ selectable: true }).props.children;
  for (const part of ['owner', 'iPhone', '23A', '0.3.2', '203.0.113.1', 'Ні → Так']) assert.ok(details.includes(part));
  await press('Наступна сторінка');
  assert.match(tree.root.findByProps({ label: 'Вхід в адмінку' }).props.desc, /Відмовлено/);
  await press('Попередня сторінка');
  assert.ok(tree.root.findByProps({ label: title }));
  await env.background();
  assert.equal(tree.root.findAllByProps({ label: title }).length, 0);
  assert.equal(tree.root.findAllByProps({ label: 'Журнал дій' }).length, 0);
  assert.equal(tree.root.findAllByProps({ selectable: true }).length, 0);
});

test('account requests report transport and response failures without sharing the request or response body', async ctx => {
  const user = { uid: 'reader', getIdToken: async () => 'private token' };
  const log = load('src/utils/appLog.js');
  const { postAccountRequest } = load('src/services/accountAccessService.js', {
    'react-native': { Platform: { OS: 'web' } },
    '../config/firebase': { app: { options: { projectId: 'demo-test' } }, auth: { currentUser: user } },
    '../utils/appLog': log,
  });
  const send = () => postAccountRequest(user.uid, new AbortController().signal, 'liveSchedules', { action: 'read', code: 'private' });
  const failure = new Error('private network detail');
  const fetch = ctx.mock.method(global, 'fetch', async () => { throw failure; });
  await assert.rejects(send(), error => error === failure);
  fetch.mock.mockImplementation(async () => Response.json({ error: 'private response' }, { status: 503 }));
  await assert.rejects(send(), { status: 503, message: 'private response' });
  fetch.mock.mockImplementation(async () => new Response('private invalid json'));
  await assert.rejects(send(), SyntaxError);
  assert.deepEqual(log.getLogEntries().map(({ level, message }) => [level, message]), [
    ['error', 'Request failed {endpoint: liveSchedules, stage: network, status: null}'],
    ['error', 'Request failed {endpoint: liveSchedules, stage: http, status: 503}'],
    ['error', 'Request failed {endpoint: liveSchedules, stage: response, status: 200}'],
  ]);
});

test('live collaboration sends a fresh App Check token for each protected request without device details', async ctx => {
  const user = { uid: 'reader', getIdToken: async () => 'token' };
  const fetch = ctx.mock.method(global, 'fetch', async () => ({ ok: true, json: async () => ({}) }));
  let tokens = 0;
  const { postAccountRequest } = load('src/services/accountAccessService.js', {
    'react-native': { Platform: { OS: 'web' } },
    '../config/firebase': { app: { options: { projectId: 'planitflow-dev' } }, auth: { currentUser: user } },
    './recognitionAppCheck': { getRecognitionToken: async () => 'attestation-' + ++tokens },
  });
  const send = action => postAccountRequest('reader', new AbortController().signal, 'liveSchedules', { action });
  await send('read');
  assert.equal(fetch.mock.calls[0].arguments[1].headers['X-Firebase-AppCheck'], undefined);
  for (const action of ['requestEdit', 'grantEdit', 'setEditPermissions', 'denyEdit', 'revokeEdit', 'addClass', 'updateClass', 'deleteClass',
    'collaboration', 'createBackup', 'restoreBackup', 'deleteBackup']) {
    await send(action);
    const { headers } = fetch.mock.calls.at(-1).arguments[1];
    assert.equal(headers['X-Firebase-AppCheck'], 'attestation-' + (fetch.mock.callCount() - 1));
    assert.equal(headers['X-PlanIt-Client'], undefined);
  }
  assert.equal(tokens, 12);
});

test('a rejected history token is replaced once, without retrying backup changes or other denials', async ctx => {
  const user = { uid: 'owner', getIdToken: async () => 'token' };
  let tokens = 0;
  const { changeLiveSchedule } = load('src/services/liveScheduleService.js', {
    'react-native': { Platform: { OS: 'web' } },
    'firebase/firestore': {},
    '../config/firebase': { app: { options: { projectId: 'demo-test' } }, auth: { currentUser: user } },
    './recognitionAppCheck': { getRecognitionToken: async () => 'verification-' + ++tokens },
  });
  const sent = [];
  let error = 'app_check';
  ctx.mock.method(global, 'fetch', async (_, { headers }) => {
    sent.push(headers['X-Firebase-AppCheck']);
    return sent.length === 2 ? Response.json({ events: [] }) : Response.json({ error }, { status: 403 });
  });
  const run = action => changeLiveSchedule(user.uid, { action });
  assert.deepEqual(await run('collaboration'), { events: [] });
  assert.deepEqual(sent, ['verification-1', 'verification-2']);
  await assert.rejects(run('collaboration'), /app_check/);
  assert.equal(sent.length, 4);
  await assert.rejects(run('restoreBackup'), /app_check/);
  assert.equal(sent.length, 5);
  error = 'forbidden';
  await assert.rejects(run('collaboration'), /forbidden/);
  assert.equal(sent.length, 6);
});

test('only live collaboration allows time for a slow App Check before sending one request', async ctx => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  const verification = Promise.withResolvers();
  const user = { uid: 'owner', getIdToken: async () => 'token' };
  const { changeLiveSchedule } = load('src/services/liveScheduleService.js', {
    'react-native': { Platform: { OS: 'web' } },
    'firebase/firestore': {},
    '../config/firebase': { app: { options: { projectId: 'demo-test' } }, auth: { currentUser: user } },
    './recognitionAppCheck': { getRecognitionToken: () => verification.promise },
  });
  const fetch = ctx.mock.method(global, 'fetch', async () => Response.json({ updated: true }));
  const pending = changeLiveSchedule(user.uid, { action: 'createBackup' });
  ctx.mock.timers.tick(42_000);
  assert.equal(fetch.mock.callCount(), 0);
  verification.resolve('attestation');
  assert.deepEqual(await pending, { updated: true });
  assert.equal(fetch.mock.calls[0].arguments[1].headers['X-Firebase-AppCheck'], 'attestation');

  user.getIdToken = () => new Promise(() => {});
  const read = assert.rejects(changeLiveSchedule(user.uid, { action: 'read' }), /request_aborted/);
  ctx.mock.timers.tick(15_000);
  await read;
  const history = assert.rejects(changeLiveSchedule(user.uid, { action: 'collaboration' }), /request_aborted/);
  ctx.mock.timers.tick(60_000);
  await history;
  assert.equal(fetch.mock.callCount(), 1);
});

test('only owner requests send device and native build information', async ctx => {
  const user = { uid: 'owner', getIdToken: async () => 'token' };
  const fetch = ctx.mock.method(global, 'fetch', async () => ({ ok: true, json: async () => ({ publicId: 'AAAA-2222' }) }));
  const { requestAccountAccess } = load('src/services/accountAccessService.js', {
    'react-native': { Platform: { OS: 'ios' } },
    '../config/firebase': { app: { options: { projectId: 'planitflow-dev' } }, auth: { currentUser: user } },
    './recognitionAppCheck': { getRecognitionToken: async () => 'app-check' },
    '../utils/deviceService': { getDeviceId: async () => 'installation-00001',
      getDeviceInfo: () => ({ brand: 'Apple', model: 'iPhone', platform: 'iOS' }) },
    'expo-device': { osName: 'iOS', osVersion: '26', osBuildId: '23A' },
    'expo-application': { nativeApplicationVersion: '0.3.2', nativeBuildVersion: '9' },
    'expo-constants': { default: {} },
  });
  const signal = new AbortController().signal;
  await requestAccountAccess('owner', signal);
  await requestAccountAccess('owner', signal, { action: 'unlock' });
  await requestAccountAccess('owner', signal, { action: 'reviewAnnouncement', ticket: 'test', draft: {} });
  const [endpoint, request] = fetch.mock.calls[2].arguments;
  assert.equal(endpoint, 'https://europe-west1-planitflow-dev.cloudfunctions.net/reviewAnnouncement');
  assert.equal(request.headers['X-Firebase-AppCheck'], 'app-check');
  assert.equal(request.headers.Authorization, 'Bearer token');
  const [regular, owner] = fetch.mock.calls.map(call => call.arguments[1].headers['X-PlanIt-Client']);
  assert.equal(regular, undefined);
  assert.deepEqual(JSON.parse(decodeURIComponent(owner)), {
    deviceId: 'installation-00001', brand: 'Apple', model: 'iPhone', os: 'iOS', osVersion: '26',
    osBuild: '23A', version: '0.3.2', build: '9',
  });
});

test('Orbit members show overlapping terms, open a reviewed ID and clear when locked', async ctx => {
  const next = { source: 'trial', publicId: 'CCCC-4444' };
  const avatarPreview = 'data:image/jpeg;base64,AA';
  const env = await mountOwnerSession(ctx, {
    action: async (uid, action, publicId, signal, { ticket, parameters }) => {
      if (action === 'unlock') return { ticket: 'verified' };
      assert.equal(ticket, 'verified');
      if (action === 'status') return { status: { publicId, premiumUntil: 0, avatarPreview, avatarPhoto: true,
        terms: [{ source: 'trial', until: Date.now() + 10000 }] } };
      assert.equal(action, 'members');
      const checkedAt = Date.now();
      if (parameters.cursor) {
        assert.deepEqual(parameters.cursor, next);
        return { members: { checkedAt, items: [{ publicId: 'CCCC-4444',
          terms: [{ source: 'trial', until: checkedAt + 10000 }] }] } };
      }
      return { members: { checkedAt, next, items: [{ publicId: 'BBBB-3333', avatarPreview, terms: [
        { source: 'subscription', store: 'play_store', startedAt: checkedAt - 10000, until: checkedAt + 10000 },
        { source: 'lifetime', startedAt: null, until: 'lifetime' },
      ] }] } };
    },
  });
  const { press, tree } = env;
  await env.open();
  await press('Учасники Orbit');
  const { desc, accessibilityLabel } = tree.root.findByProps({ label: 'BBBB-3333' }).props;
  assert.match(desc, /Передплата в Google Play\n.*2023.*\nДоступ надав адміністратор\nДата початку невідома – Безстроково/);
  assert.ok(accessibilityLabel.includes(desc));
  let avatar;
  const preview = label => tree.root.findByProps({ label }).props.leading;
  await act(async () => { avatar = create(preview('BBBB-3333')); });
  ctx.after(() => act(async () => avatar.unmount()));
  assert.equal(avatar.root.findByType('Image').props.source.uri, avatarPreview);
  assert.equal(avatar.root.findByType('Image').props.cachePolicy, 'none');
  await press('Наступна сторінка');
  await act(async () => avatar.update(preview('CCCC-4444')));
  assert.equal(avatar.root.findAllByType('Image').length, 0);
  assert.equal(avatar.root.findByType('Text').props.children, 'C');
  assert.match(tree.root.findByProps({ label: 'CCCC-4444' }).props.desc, /Пробний період/);
  await press('Попередня сторінка');
  assert.equal(tree.root.findByProps({ label: 'BBBB-3333' }).props.desc, desc);
  await press('Наступна сторінка');
  await press('CCCC-4444');
  assert.equal(tree.root.findAllByType('Input')[0].props.value, 'CCCC-4444');
  const account = tree.root.findByProps({ label: 'Доступ до Orbit' }).props;
  assert.equal(account.leading.props.uri, avatarPreview);
  assert.match(account.desc, /Пробний період/);
  await press('Учасники Orbit');
  await env.background();
  assert.equal(tree.root.findAllByProps({ label: 'BBBB-3333' }).length, 0);
});

test('personal assistant bonuses and unlimited access are confirmed separately from recognition', async ctx => {
  const changes = [];
  const prompts = [];
  const status = { publicId: 'BBBB-3333', unlimited: true, assistantUnlimited: false };
  const env = await mountOwnerSession(ctx, {
    confirm: async prompt => { prompts.push(prompt); return true; },
    action: async (uid, action, publicId, signal, { parameters }) => {
      if (action === 'unlock') return { ticket: 'verified' };
      assert.equal(publicId, status.publicId);
      if (action !== 'status') changes.push([action, parameters]);
      if (action === 'bonus') Object.assign(status, { assistantBonusUntil: Date.now() + 86400000, assistantBonusCount: parameters.count });
      if (action === 'removeBonus') status.assistantBonusUntil = 0;
      if (action === 'grant') status.assistantUnlimited = true;
      if (action === 'revoke') status.unlimited = false;
      return { status: { ...status } };
    },
  });
  const { press, tree } = env;
  await env.open();
  await env.input(status.publicId);
  await press('Перевірити доступ');
  await press('3');
  await press('Додати спроби на 24 години');
  assert.match(tree.root.findByProps({ label: 'Помічник' }).props.desc, /3 додаткові спроби/);
  await press('Забрати додаткові спроби');
  await press('Увімкнути безліміт ШІ');
  assert.equal(tree.root.findByProps({ label: 'Помічник' }).props.desc, 'Без ліміту');
  await press('Розпізнавання розкладу ШІ');
  await press('Вимкнути безліміт ШІ');
  assert.deepEqual(changes, [
    ['bonus', { service: 'assistant', count: 3 }], ['removeBonus', { service: 'assistant' }],
    ['grant', { service: 'assistant' }], ['revoke', {}],
  ]);
  assert.deepEqual(prompts.map(prompt => prompt.message), ['Помічник', 'Помічник', 'Помічник', 'Хмарне розпізнавання розкладу']);
  assert.equal(tree.root.findByProps({ label: 'Помічник' }).props.desc, 'Без ліміту');
  assert.equal(tree.root.findByProps({ label: 'Розпізнавання розкладу ШІ' }).props.desc, 'Стандартний ліміт ШІ');
});

test('a reported photo opens its account, and removing it needs a confirmed change', async ctx => {
  const calls = [];
  const confirms = [];
  const preview = 'data:image/jpeg;base64,AA';
  const env = await mountOwnerSession(ctx, {
    confirm: async options => {
      confirms.push(options);
      return true;
    },
    action: async (uid, action, publicId) => {
      calls.push({ action, publicId });
      if (action === 'unlock') return { ticket: 'verified' };
      if (action === 'avatarReports') return { avatarReports: [{ publicId: 'BBBB-3333', reports: 3, hidden: true, preview }] };
      const reviewed = action === 'status';
      return { status: { publicId, restrictedUntil: 0, bonusUntil: 0, avatarPhoto: reviewed, avatarHidden: reviewed,
        avatarReports: reviewed ? 3 : 0, avatarBlocked: false, ...(reviewed && { avatarPreview: preview }) } };
    },
  });
  const { press, tree } = env;
  await env.open();
  await press('Показати фото зі скаргами');
  assert.equal(confirms.length, 0);
  const report = tree.root.findAllByType('Row').find(row => row.props.label === 'BBBB-3333');
  assert.equal(report.props.desc, '3 скарги · Приховано до перевірки');
  assert.equal(report.props.leading.props.uri, preview);
  await act(async () => report.props.onPress());
  assert.deepEqual(calls.at(-1), { action: 'status', publicId: 'BBBB-3333' });
  const photo = () => tree.root.findAllByType('Row').find(row => row.props.label === 'Фото профілю').props;
  assert.equal(photo().desc, 'Приховано до перевірки · 3 скарги');
  assert.equal(photo().leading.props.uri, preview);
  await press('Видалити фото');
  assert.equal(confirms.at(-1).title, 'Видалити фото профілю BBBB-3333?');
  assert.equal(confirms.at(-1).destructive, true);
  assert.deepEqual(calls.at(-1), { action: 'removeAvatar', publicId: 'BBBB-3333' });
  assert.equal(photo().desc, 'Немає фото');
  assert.equal(tree.root.findAllByProps({ label: 'Видалити фото' }).length, 0);
});

test('registration and manual credential selection only show the fingerprint after a signed assertion', async ctx => {
  const { open, press, tree } = await mountOwnerSession(ctx, {
    stage: 'setup',
    action: async (uid, action) => {
      if (action === 'register') return { registered: true };
      assert.equal(action, 'confirmKey');
      return { fingerprint: 'a'.repeat(32) };
    },
  });
  await open();
  await press('Створити ключ адміністратора');
  assert.equal(tree.root.findAllByProps({ label: 'Скопіювати відбиток' }).length, 0);
  await press('Вибрати ключ вручну');
  assert.equal(tree.root.findByProps({ label: 'Вибрати ключ вручну' }).props.rightContent.props.value, true);
  await press('Підтвердити збережений ключ');
  assert.equal(tree.root.findAllByProps({ label: 'Скопіювати відбиток' }).length, 1);
});

async function mountOwnerSession(ctx, { age = 0, action = async () => ({ ticket: 'open' }),
  confirm, stage = 'active', save = async () => true, platform = 'web', hasPasskey = true } = {}) {
  const login = 1700000000000;
  ctx.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: login + age });
  const claims = { auth_time: login / 1000 };
  const user = { uid: 'owner', getIdTokenResult: async () => ({ claims }) };
  const auth = { currentUser: user };
  const storage = new Map();
  const browser = Object.assign(new EventTarget(), { sessionStorage: {
    getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  } });
  const location = { origin: 'https://planitflow-dev.firebaseapp.com' };
  const document = new EventTarget();
  let tree;
  ctx.after(() => act(async () => tree?.unmount()));
  for (const [name, value] of Object.entries({ window: browser, document, location })) {
    const previous = Object.getOwnPropertyDescriptor(global, name);
    Object.defineProperty(global, name, { value, configurable: true });
    ctx.after(() => {
      if (previous) Object.defineProperty(global, name, previous);
      else delete global[name];
    });
  }
  const alerts = [];
  const dialog = { confirm, alert: message => alerts.push(message) };
  const logout = ctx.mock.fn(save);
  const lockOwnerSession = ctx.mock.fn();
  const states = new Set();
  const openURL = ctx.mock.fn(async () => {});
  const native = {
    NativeModules: hasPasskey ? { Passkey: {} } : {}, Linking: { openURL },
    Platform: { OS: platform }, Text: 'Text', View: 'View', StyleSheet: { create: value => value },
    AppState: { addEventListener: (event, handler) => {
      states.add(handler);
      return { remove: () => states.delete(handler) };
    } },
  };
  const session = load('src/context/OwnerSessionContext.jsx', {
    'react-native': native,
    '@react-native-async-storage/async-storage': browser.sessionStorage,
    '../auth/authServices': { ACCOUNT_REAUTH_MAX_AGE_MS: 300000 },
    '../config/firebase': { auth },
    './AppDialogContext': { useAppDialog: () => dialog },
    './ScheduleProvider': { useScheduleActions: () => ({ safeLogout: logout }) },
  });
  const Panel = load('src/pages/Settings/components/Administration/OwnerPanel.jsx', {
    '../services/announcementService': {},
    './ui/AppButton': 'Button',
    'react-native': native,
    'phosphor-react-native': {}, 'expo-clipboard': {}, 'expo-image': { Image: 'Image' },
    '../../../../components/ui/BrandIcons': { OrbitIcon: 'Orbit' },
    '../../../../components/ui/AppSwitch': 'Switch',
    '../../../../config/firebase': { app: { options: { projectId: 'planitflow-dev' } } },
    '../../../../context/AppDialogContext': { useAppDialog: () => dialog },
    '../../../../context/OwnerSessionContext': session,
    '../../../../components/ui/SettingsKit/SettingsGroup': 'Group',
    '../../../../components/ui/SettingsKit/SettingsRow': 'Row',
    '../../../../components/ui/AppButton': 'Button',
    '../../../../components/ui/AppTextInput': 'Input',
    '../../../../services/ownerPasskey': platform === 'web' ? { getPasskeyIssue: () => null }
      : load('src/services/ownerPasskey.native.js', {
        'react-native': native, 'react-native-passkey': { Passkey: { isSupported: () => true } },
      }),
    '../../../../services/ownerAccessService': { authorizeAccountAction: action, lockOwnerSession },
  }).default;
  const view = (key, panel = true) => React.createElement(session.OwnerSessionProvider, { key, user, lang: 'uk' },
    panel && React.createElement(Panel, { uid: user.uid, ownId: 'AAAA-2222', stage, lang: 'uk', themeColors: colors }));
  await act(async () => { tree = create(view('first', false)); });
  const press = label => act(async () => tree.root.findByProps({ label }).props.onPress());
  return {
    auth, claims, alerts, document, storage, tree, browser, press, openURL,
    input: value => act(async () => tree.root.findAllByType('Input')[0].props.onChangeText(value)),
    foreground: () => act(async () => { for (const handler of states) handler('active'); }),
    background: () => act(async () => { for (const handler of states) handler('background'); }),
    lockOwnerSession,
    logouts: () => logout.mock.callCount(),
    tick: ms => act(async () => ctx.mock.timers.tick(ms)),
    open: () => act(async () => tree.update(view('first'))),
    closeSettings: () => act(async () => tree.update(view('first', false))),
    reload: () => act(async () => tree.update(view('reload', false))),
  };
}

test('only opening administration arms logout, measured from sign-in even after leaving settings and reloading', async ctx => {
  const env = await mountOwnerSession(ctx);
  await env.tick(240000);
  assert.equal(env.storage.size, 0);
  await env.open();
  await env.tick(30000);
  await env.closeSettings();
  await env.reload();
  await env.tick(29999);
  assert.equal(env.logouts(), 0);
  await env.tick(1);
  assert.equal(env.logouts(), 1);
  assert.equal(env.storage.size, 0);
});

test('an old ordinary session stays signed in until opening administration, then exits without prompting for a key', async ctx => {
  const env = await mountOwnerSession(ctx);
  await env.tick(301000);
  assert.equal(env.logouts(), 0);
  await env.open();
  assert.equal(env.logouts(), 1);
  assert.equal(env.tree.root.findAllByType('Input').length, 0);
});

for (const platform of ['ios', 'android']) {
  test(platform + ' without the passkey module offers an explicit fallback and never starts an admin session', async ctx => {
    const action = ctx.mock.fn();
    const env = await mountOwnerSession(ctx, { platform, action, hasPasskey: false });
    await env.open();
    assert.equal(action.mock.callCount(), 0);
    assert.equal(env.tree.root.findByType('Row').props.desc,
      'У цій збірці немає підтримки ключів доступу. Встановіть нову збірку PlanIt.');
    assert.equal(env.tree.root.findAllByType('Input').length, 0);
    assert.equal(env.openURL.mock.callCount(), 0);
    await env.press('Відкрити на сайті PlanIt');
    assert.deepEqual(env.openURL.mock.calls[0].arguments, ['https://planitflow-dev.firebaseapp.com/settings/admin']);
    assert.equal(env.storage.size, 0);
    await env.tick(301000);
    assert.equal(env.logouts(), 0);
  });

  test(platform + ' requests the passkey directly, remembers only logout time and checks it on resume', async ctx => {
    const action = ctx.mock.fn(async () => ({ ticket: 'memory-only' }));
    const env = await mountOwnerSession(ctx, { platform, action });
    await env.open();
    assert.equal(action.mock.callCount(), 1);
    assert.equal(action.mock.calls[0].arguments[1], 'unlock');
    assert.equal(env.tree.root.findAllByType('Input').length, 1);
    assert.deepEqual([...env.storage.values()], ['owner:1700000000000']);
    await env.reload();
    ctx.mock.timers.setTime(Date.now() + 301000);
    await env.foreground();
    assert.equal(env.logouts(), 1);
    assert.equal(env.storage.size, 0);
  });
}

test('blocked browser storage and closing the panel do not disable logout', async ctx => {
  const env = await mountOwnerSession(ctx, { age: 290000 });
  Object.defineProperty(env.browser, 'sessionStorage', { get() { throw new Error('blocked'); } });
  await env.open();
  assert.equal(env.tree.root.findAllByType('Input').length, 1);
  await env.closeSettings();
  assert.equal(env.tree.root.findAllByType('Input').length, 0);
  assert.deepEqual(env.lockOwnerSession.mock.calls[0].arguments, ['owner', 'open']);
  await env.tick(10000);
  assert.equal(env.logouts(), 1);
});

for (const platform of ['web', 'ios', 'android']) {
  test(platform + ' hides the reviewed account on background and requires a fresh passkey on return', async ctx => {
    let unlocks = 0;
    const env = await mountOwnerSession(ctx, {
      platform,
      action: async (uid, action, publicId) => action === 'unlock'
        ? { ticket: 'ticket-' + ++unlocks } : { status: { publicId, unlimited: true } },
    });
    await env.open();
    await env.input('BBBB-3333');
    await env.press('Перевірити доступ');
    assert.equal(env.tree.root.findAllByProps({ label: 'Вимкнути безліміт ШІ' }).length, 1);
    await env.background();
    await env.foreground();
    assert.equal(env.tree.root.findAllByType('Input').length, 0);
    assert.equal(env.tree.root.findAllByProps({ label: 'Вимкнути безліміт ШІ' }).length, 0);
    assert.equal(env.lockOwnerSession.mock.callCount(), 1);
    assert.deepEqual(env.lockOwnerSession.mock.calls[0].arguments, ['owner', 'ticket-1']);
    assert.equal(unlocks, 1);
    await env.press('Підтвердити ключем доступу');
    assert.equal(unlocks, 2);
    assert.equal(env.tree.root.findByType('Input').props.value, '');
    await env.closeSettings();
    assert.deepEqual(env.lockOwnerSession.mock.calls[1].arguments, ['owner', 'ticket-2']);
  });
}

test('a late lookup cannot reopen a panel locked in the background', async ctx => {
  let resolveLookup, signal;
  const env = await mountOwnerSession(ctx, {
    action: async (uid, action, publicId, request) => {
      if (action === 'unlock') return { ticket: 'open' };
      signal = request;
      return new Promise(resolve => { resolveLookup = () => resolve({ status: { publicId, unlimited: true } }); });
    },
  });
  await env.open();
  await env.input('BBBB-3333');
  await act(async () => { env.tree.root.findByProps({ label: 'Перевірити доступ' }).props.onPress(); });
  await env.background();
  assert.equal(signal.aborted, true);
  await act(async () => resolveLookup());
  await env.foreground();
  assert.equal(env.tree.root.findAllByType('Input').length, 0);
  assert.equal(env.tree.root.findAllByProps({ label: 'Вимкнути безліміт ШІ' }).length, 0);
});

test('the Android credential picker may briefly take over the foreground', async ctx => {
  let confirmKey;
  const env = await mountOwnerSession(ctx, {
    platform: 'android',
    action: async (uid, action, publicId, signal, { onPrompt }) => {
      onPrompt(true);
      await new Promise(resolve => { confirmKey = resolve; });
      onPrompt(false);
      assert.equal(signal.aborted, false);
      return { ticket: 'verified' };
    },
  });
  await env.open();
  await env.background();
  await env.foreground();
  await act(async () => confirmKey());
  assert.equal(env.tree.root.findAllByType('Input').length, 1);
  await env.background();
  assert.equal(env.tree.root.findAllByType('Input').length, 0);
});

test('an expired server response signs out but other passkey errors keep the session', async ctx => {
  let failure = 'wrong_key';
  const env = await mountOwnerSession(ctx, { action: async () => { throw new Error(failure); } });
  await env.open();
  assert.equal(env.tree.root.findAllByType('Input').length, 0);
  assert.equal(env.logouts(), 0);
  failure = 'recent_sign_in';
  await env.press('Підтвердити ключем доступу');
  assert.equal(env.logouts(), 1);
  await env.tick(300000);
  assert.equal(env.logouts(), 1);
});

test('resuming a suspended tab aborts the passkey prompt and starts only one safe logout', async ctx => {
  let signal;
  const env = await mountOwnerSession(ctx, { action: async (_uid, _action, _id, request) => {
    signal = request;
    return new Promise((_resolve, reject) => request.addEventListener('abort', () => reject(request.reason)));
  } });
  await env.open();
  assert.equal(signal.aborted, false);
  ctx.mock.timers.setTime(Date.now() + 305000);
  await act(async () => {
    env.document.dispatchEvent(new Event('visibilitychange'));
    env.document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(env.logouts(), 1);
  assert.equal(signal.aborted, true);
  assert.equal(env.tree.root.findAllByType('Input').length, 0);
});

test('a newer sign-in or different user cannot be signed out by the old timer', async ctx => {
  const env = await mountOwnerSession(ctx, { age: 299000 });
  await env.open();
  env.claims.auth_time += 299;
  await env.tick(1000);
  assert.equal(env.logouts(), 0);
  await env.closeSettings();
  await env.open();
  env.auth.currentUser = { uid: 'other' };
  await env.tick(300000);
  assert.equal(env.logouts(), 0);
});

test('if safe logout cannot preserve a draft the panel closes and the user can retry', async ctx => {
  const env = await mountOwnerSession(ctx, { age: 299000, save: async () => false });
  await env.open();
  await env.tick(1000);
  assert.equal(env.logouts(), 1);
  assert.equal(env.tree.root.findAllByType('Input').length, 0);
  assert.equal(env.alerts[0].message, 'Не вдалося вийти з акаунта.');
  await env.closeSettings();
  await env.open();
  assert.equal(env.logouts(), 2);
});

test('reconfirming the pending passkey uses the browser assertion and computes its fingerprint locally', async ctx => {
  const { createHash } = require('node:crypto');
  const proof = 'local-signature';
  let selectedId = 'key';
  let manual = false;
  const requests = [];
  const api = class {
    static parseCreationOptionsFromJSON(options) { return options; }
    static parseRequestOptionsFromJSON(options) { return options; }
    toJSON() { return { id: selectedId, response: { signature: proof } }; }
  };
  const restore = (object, key, value) => {
    const previous = Object.getOwnPropertyDescriptor(object, key);
    Object.defineProperty(object, key, { value, configurable: true });
    ctx.after(() => { if (previous) Object.defineProperty(object, key, previous); else delete object[key]; });
  };
  restore(global, 'PublicKeyCredential', api);
  restore(global, 'navigator', { credentials: {
    create: () => ({ toJSON: () => ({ id: 'key', response: { attestationObject: 'registration' } }) }),
    get({ publicKey }) {
      assert.equal(publicKey.challenge, 'fresh');
      assert.deepEqual(publicKey.allowCredentials, manual ? [] : [{ id: 'key' }]);
      return new api();
    },
  } });
  const { authorizeAccountAction } = load('src/services/ownerAccessService.js', {
    './ownerPasskey': load('src/services/ownerPasskey.web.js'),
    'expo-crypto': { CryptoDigestAlgorithm: { SHA256: 'sha256' },
      digestStringAsync: async (hash, input) => createHash(hash).update(input).digest('hex') },
    './accountAccessService': { requestAccountAccess: async (uid, signal, request) => {
      requests.push(request);
      return request.action === 'finish' ? { registered: true } : { options: { challenge: 'fresh', allowCredentials: [{ id: 'key' }] } };
    } },
  });
  const signal = new AbortController().signal;
  const registration = await authorizeAccountAction('owner', 'register', '', signal);
  assert.deepEqual(registration, { registered: true });
  requests.length = 0;
  const response = await authorizeAccountAction('owner', 'confirmKey', '', signal);
  assert.deepEqual(requests, [{ action: 'confirmKey' }, { action: 'finish', credential: new api().toJSON() }]);
  assert.equal(response.fingerprint, createHash('sha256').update(proof).digest('hex').slice(0, 32));
  manual = true;
  assert.deepEqual(await authorizeAccountAction('owner', 'confirmKey', '', signal, { chooseKey: true }), response);
  selectedId = 'previously-revoked-key';
  requests.length = 0;
  await assert.rejects(authorizeAccountAction('owner', 'confirmKey', '', signal, { chooseKey: true }), /wrong_key/);
  assert.deepEqual(requests, [{ action: 'confirmKey' }]);
});

test('only a draft goes to moderation and only the reviewed ID or service goes to a passkey challenge', async () => {
  const calls = [];
  const credential = { id: 'owner-key' };
  const draft = { days: 7, link: 'none', translations: {
    uk: { title: 'Зміни', body: 'Новий розклад.' }, en: { title: 'News', body: 'New schedule.' },
  } };
  const preview = { id: 'approved-id', draft };
  const board = { enabled: true, items: [] };
  const ai = { assistant: 'paused', recognition: 'running' };
  const { authorizeAccountAction } = load('src/services/ownerAccessService.js', {
    'expo-crypto': {},
    './ownerPasskey': { requestPasskey: async () => { calls.push('verify'); return credential; } },
    './accountAccessService': { requestAccountAccess: async (uid, signal, request) => {
      calls.push(request);
      if (request.action === 'systemSettings') return { board, ai };
      if (request.action === 'reviewAnnouncement') return { preview };
      if (request.action === 'finish') return { board, ai };
      return { options: { allowCredentials: [{ id: credential.id }] } };
    } },
  });
  const ticket = 'current';
  const invoke = (action, parameters) => authorizeAccountAction('owner', action, 'AAAA-2222', new AbortController().signal,
    { ticket, parameters });
  await invoke('systemSettings');
  assert.deepEqual((await invoke('reviewAnnouncement', { draft })).preview, preview);
  assert.deepEqual(calls, [{ action: 'systemSettings', ticket }, { action: 'reviewAnnouncement', ticket, draft }]);
  for (const [action, parameters] of [
    ['publishAnnouncement', { announcementId: preview.id }], ['withdrawAnnouncement', { announcementId: preview.id }],
    ['pauseAi', { service: 'assistant' }], ['resumeAi', { service: 'recognition' }],
  ]) {
    calls.length = 0;
    await invoke(action, { ...parameters, draft, publicId: 'BBBB-3333' });
    assert.deepEqual(calls, [{ action, ticket, ...parameters }, 'verify', { action: 'finish', ticket, credential }]);
  }
  preview.draft = { ...draft, link: 'https://example.org' };
  await assert.rejects(invoke('reviewAnnouncement', { draft }), /unavailable/);
});

test('only the owner can mount admin tools, even via a direct route', async ctx => {
  const popTo = ctx.mock.fn();
  const access = { account: null };
  const Screen = load('src/pages/Settings/components/Administration/Administration.jsx', {
    '@react-navigation/native': { useNavigation: () => ({ popTo }), useIsFocused: () => true },
    '../../../../context/ScheduleProvider': { useScheduleData: () => ({ user: { uid: 'user' }, lang: 'uk' }) },
    '../../../../hooks/useAppTheme': () => ({ colors }),
    '../../../../layouts/SettingsScreenLayout': 'Layout',
    '../../../../components/ui/AppButton': 'Button',
    '../../../../components/ui/MorphingLoader': 'Loader',
    '../../AccountAccessContext': { useAccountAccess: () => access },
    './OwnerPanel': 'Panel',
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  ctx.after(() => act(async () => tree.unmount()));
  assert.equal(tree.root.findAllByType('Panel').length, 0);
  access.account = { publicId: 'AAAA-2222' };
  await act(async () => tree.update(React.createElement(Screen)));
  assert.deepEqual(popTo.mock.calls[0].arguments, ['SettingsOverview']);
  assert.equal(tree.root.findAllByType('Panel').length, 0);
  access.account = { ...access.account, administration: 'active' };
  await act(async () => tree.update(React.createElement(Screen)));
  assert.equal(tree.root.findByType('Panel').props.ownId, 'AAAA-2222');
  assert.equal(tree.root.findByType('Layout').props.title, 'Адміністрування');
});

const avatarId = '12345678-1234-1234-1234-123456789abc';
const publishedAvatar = `https://firebasestorage.googleapis.com/v0/b/demo/o/avatars%2Fme%2F${avatarId}.jpg?alt=media&token=${avatarId}`;

test('the accent background is only visible on fallback avatars', async t => {
  const Avatar = load('src/components/ui/AccountAvatar.jsx', {
    'react-native': { View: 'View', Text: 'Text', StyleSheet: { create: styles => styles } },
    'expo-image': { Image: 'Image' }, 'phosphor-react-native': { User: 'User' },
    '../../hooks/useAccountProfile': () => null, '../../hooks/useAppTheme': () => ({}),
  }).default;
  const view = photoURL => React.createElement(Avatar, { name: 'Alex', size: 88, themeColors: colors, photoURL });
  let tree;
  await act(async () => { tree = create(view(null)); });
  t.after(() => act(async () => tree.unmount()));
  const frame = () => flat(tree.root.findByType('View').props.style);
  assert.equal(frame().backgroundColor, colors.accentColor);
  await act(async () => tree.update(view(publishedAvatar)));
  assert.notEqual(frame().backgroundColor, colors.accentColor);
  assert.equal(frame().borderRadius, 44);
  assert.equal(frame().overflow, 'hidden');
  await act(async () => tree.root.findByType('Image').props.onError());
  assert.equal(frame().backgroundColor, colors.accentColor);
  assert.equal(tree.root.findByType('Text').props.children, 'A');
});

test('the profile banner only blurs published avatars and stops moving when focus or motion changes', async ctx => {
  let reduced = true, focused = true, playing = null;
  const offset = { value: 0 };
  const start = ctx.mock.fn(() => 0), stop = ctx.mock.fn();
  const Banner = load('src/pages/Settings/components/AccountSettings/components/ProfileBanner.jsx', {
    'react-native': {
      Platform: { OS: 'web' }, View: 'View', StyleSheet: { create: styles => styles },
      AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
    },
    '@react-navigation/native': { useIsFocused: () => focused },
    'react-native-reanimated': {
      __esModule: true, default: { View: 'Motion' }, useSharedValue: value => React.useRef({ value }).current,
      useAnimatedStyle: fn => fn(), useScrollOffset: () => offset, cancelAnimation: stop,
      withTiming: to => to, withRepeat: start, Easing: { linear: x => x },
      useAnimatedReaction(prepare, react) {
        const next = prepare();
        react(next, playing);
        playing = next;
      },
    },
    'expo-image': { Image: 'Image' }, 'phosphor-react-native': {},
    'react-native-worklets': {}, './useAmbientClocks': {},
    '../../hooks/useAccountProfile': () => null, '../../hooks/useAppTheme': () => ({}),
    '../../../../../hooks/useReducedMotionPreference': () => reduced,
  }).default;
  const view = photoURL => React.createElement(Banner, { photoURL, color: colors.accentColor, themeColors: colors });
  let tree;
  await act(async () => { tree = create(view('https://example.org/forged.jpg')); });
  ctx.after(() => act(async () => tree.unmount()));
  assert.equal(tree.root.findAllByType('Image').length, 0);
  await act(async () => tree.update(view(publishedAvatar)));
  const image = tree.root.findByType('Image').props;
  assert.equal(image.source.uri, publishedAvatar);
  assert.ok(image.blurRadius > 0);
  assert.equal(image.transition, 0);
  tree.root.findByProps({ pointerEvents: 'none' }).props.onLayout({ nativeEvent: { layout: { width: 320, y: 0, height: 148 } } });
  assert.equal(start.mock.callCount(), 0);
  reduced = false;
  await act(async () => tree.update(view(publishedAvatar)));
  assert.equal(start.mock.callCount(), 1);
  offset.value = 200;
  await act(async () => tree.update(view(publishedAvatar)));
  assert.equal(playing, false);
  offset.value = 0;
  await act(async () => tree.update(view(publishedAvatar)));
  assert.equal(start.mock.callCount(), 2);
  focused = false;
  const previousStops = stop.mock.callCount();
  await act(async () => tree.update(view(publishedAvatar)));
  assert.equal(stop.mock.callCount(), previousStops + 1);
  await act(async () => tree.update(view(null)));
  assert.equal(tree.root.findAllByType('Image').length, 0);
  assert.equal(start.mock.callCount(), 2);
});

test('the account badge only shows a current term or lifetime status', async ctx => {
  const account = {};
  const access = { account };
  const release = ctx.mock.fn();
  const image = { release };
  const loadAsync = ctx.mock.fn(async () => image);
  let photoURL = null;
  const progress = { value: 0 };
  const bottom = { value: 0 };
  let reduced = false;
  const mocks = {
    'react-native': { Platform: { OS: 'ios' }, Text: 'Text', View: 'View', StyleSheet: { create: value => value } },
    'react-native-svg': { __esModule: true, default: 'Svg', Defs: 'Defs', G: 'G', Path: 'Path', Mask: 'Mask', Rect: 'Rect',
      LinearGradient: 'Gradient', Stop: 'Stop' },
    'expo-linear-gradient': { LinearGradient: 'BadgeGradient' },
    'react-native-reanimated': { createAnimatedComponent: component => component, useAnimatedProps: fn => fn() },
    '../../../../../hooks/useReducedMotionPreference': () => reduced,
    '../../../useBannerAnimation': { useBannerAnimation: (_, reduceMotion) => {
      assert.equal(reduceMotion, reduced);
      return { progress, bottom };
    } },
    'expo-image': { Image: { loadAsync, generateBlurhashAsync: async () => '00TNoS' } },
    '../../../../../components/ui/AccountAvatar': { isDisplayAvatar: value => value === 'approved' },
    '../../../AccountAccessContext': { useAccountAccess: () => access },
  };
  const Badge = load('src/pages/Settings/components/AccountSettings/components/PremiumBadge.jsx', mocks).default;
  const { useAvatarColor } = load('src/pages/Settings/components/AccountSettings/components/avatarColor.js', mocks);
  let accent = colors.accentColor;
  function Profile() {
    return React.createElement(Badge, { lang: 'uk', themeColors: colors, color: useAvatarColor(photoURL, accent) });
  }
  const view = () => React.createElement(Profile);
  let tree;
  await act(async () => { tree = create(view()); });
  ctx.after(() => act(async () => tree.unmount()));
  assert.equal(tree.toJSON(), null);
  const render = async until => {
    account.premiumUntil = until;
    await act(async () => tree.update(view()));
    return tree.root.findAllByType('Text').map(node => node.props.children);
  };
  assert.deepEqual(await render('lifetime'), ['Безстроково']);
  const [rim, badge] = tree.root.findAllByType('BadgeGradient').map(node => flat(node.props.style));
  assert.ok(rim.padding > 0);
  assert.equal(rim.borderRadius, badge.borderRadius + rim.padding);
  assert.equal(rim.maxWidth, '100%');
  const logo = tree.root.findByProps({ accessibilityLabel: 'Orbit' }).findByType('Svg');
  const gradient = () => tree.root.findByType('Gradient').props;
  const mask = logo.findByType('Mask');
  const sweep = logo.findByType('Rect').props;
  assert.equal(mask.findAllByType('Path').length, 3);
  assert.equal(sweep.mask, `url(#${mask.props.id})`);
  assert.equal(sweep.fill, `url(#${gradient().id})`);
  const palette = () => tree.root.findAllByType('Stop').map(stop => stop.props.stopColor);
  const blue = palette();
  assert.equal(new Set(blue.slice(0, 3)).size, 3);
  assert.deepEqual(blue.slice(-3), blue.slice(0, 3));
  assert.equal(blue[4], '#FFFFFF');
  const start = gradient().animatedProps;
  progress.value = 0.5;
  await render('lifetime');
  assert.deepEqual(gradient().animatedProps, { x1: '-100%', x2: '200%' });
  assert.notDeepEqual(gradient().animatedProps, start);
  progress.value = 1;
  await render('lifetime');
  assert.deepEqual(gradient().animatedProps, start);
  reduced = true;
  accent = '#21c764';
  await render('lifetime');
  const fallback = palette();
  assert.notDeepEqual(fallback, blue);
  photoURL = 'approved';
  assert.match((await render(Date.now() + 86400000))[0], /^Діє до /);
  assert.notDeepEqual(palette(), fallback);
  assert.equal(loadAsync.mock.calls[0].arguments[0], photoURL);
  assert.equal(release.mock.callCount(), 1);
  photoURL = 'untrusted';
  await render('lifetime');
  assert.deepEqual(palette(), fallback);
  assert.equal(loadAsync.mock.callCount(), 1);
  account.subscriptionUntil = Date.now() + 60000;
  for (const [days, text] of [[1, '1 невикористаний день Orbit'], [2, '2 невикористані дні Orbit'], [11, '11 невикористаних днів Orbit']]) {
    account.savedOrbitDays = days;
    assert.deepEqual(await render(account.subscriptionUntil + days * 86400000), [text]);
  }
  account.subscriptionUntil = Date.now();
  assert.match((await render(Date.now() + 86400000))[0], /^Діє до /);
  assert.deepEqual(await render(Date.now()), []);
  assert.deepEqual(await render(true), []);
  access.offlineUntil = Date.now() + 60000;
  assert.match((await render('lifetime'))[0], /^Офлайн-доступ до Orbit діє до /);
  assert.equal(tree.root.findAllByType('Svg').length, 0);
});

test('Premium controls validate days, distinguish extending from replacing and keep AI attempts separate', async ctx => {
  const confirmations = [];
  const operations = [];
  const account = { premiumUntil: 0 };
  const env = await mountOwnerSession(ctx, {
    confirm: async options => { confirmations.push(options); return true; },
    action: async (uid, action, publicId, signal, { ticket, parameters: values }) => {
      if (action === 'unlock') return { ticket: 'verified' };
      assert.equal(ticket, 'verified');
      operations.push([action, values]);
      if (action === 'setPremium') account.premiumUntil = Date.now() + values.days * 86400000;
      if (action === 'lifetime') account.premiumUntil = 'lifetime';
      if (action === 'removePremium') account.premiumUntil = 0;
      return { status: { publicId, ...account, reviewUntil: Date.now() + 180000,
        history: [{ at: Date.now(), action: 'setPremium', days: 21 }] } };
    },
  });
  const { tree, press } = env;
  const grant = 'Установити строк доступу до Orbit';
  const change = days => act(async () => tree.root.findByProps({ accessibilityLabel: 'Кількість днів' }).props.onChangeText(days));
  await env.open();
  await env.input('bbbb–3333');
  await press('Перевірити доступ');
  for (const text of ['0', '1.5', '36501', '-2', '']) {
    await change(text);
    assert.equal(tree.root.findByProps({ label: grant }).props.disabled, true);
  }
  await change('21');
  await press(grant);
  assert.equal(confirmations[0].title, 'Надати Orbit для BBBB-3333 на 21 день?');
  assert.deepEqual(operations.at(-1), ['setPremium', { days: 21 }]);
  await press('90');
  await press('Продовжити Orbit');
  assert.deepEqual(operations.at(-1), ['extendPremium', { days: 90 }]);
  await press('Надати Orbit безстроково');
  assert.equal(tree.root.findByProps({ label: 'Orbit від адміністратора' }).props.desc, 'Безстроково');
  assert.equal(tree.root.findAllByProps({ label: 'Продовжити Orbit' }).length, 0);
  await press(grant);
  assert.equal(confirmations.at(-1).destructive, true);
  assert.equal(confirmations.at(-1).message, 'Новий строк замінить чинний.');
  await press('Скасувати Orbit');
  assert.equal(tree.root.findByProps({ label: 'Orbit від адміністратора' }).props.desc, 'Неактивний');
  await press('3');
  await press('Додати спроби на 24 години');
  assert.deepEqual(operations.at(-1), ['bonus', { count: 3 }]);
  await press('Останні зміни');
  assert.ok(tree.root.findByProps({ label: 'Orbit надано на 21 день' }));
  await env.tick(180000);
  assert.equal(tree.root.findAllByProps({ label: grant }).length, 0);
});

test('web unlock retries App Check on both steps without repeating the passkey or either POST', async ctx => {
  const previous = global.__DEV__;
  global.__DEV__ = false;
  ctx.after(() => { global.__DEV__ = previous; });
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  const user = { uid: 'owner', getIdToken: async () => 'user-token' };
  const firebase = { app: { options: { projectId: 'demo-test' } }, auth: { currentUser: user } };
  let attempts = 0;
  const appCheck = load('src/services/recognitionAppCheck.web.js', {
    '../config/firebase': firebase,
    '../config/scheduleRecognition': { recognitionDebug: false, recognitionSiteKey: 'site' },
    'firebase/app-check': {
      ReCaptchaEnterpriseProvider: class {}, initializeAppCheck: () => ({}),
      async getLimitedUseToken() {
        attempts++;
        if (attempts === 1) throw Object.assign(new Error(), { code: 'appCheck/recaptcha-error' });
        if (attempts === 3) throw Object.assign(new Error(), { code: 'appCheck/fetch-network-error' });
        return { token: 'attestation-' + attempts };
      },
    },
  });
  const requestPasskey = ctx.mock.fn(async () => ({ id: 'key' }));
  const { authorizeAccountAction } = load('src/services/ownerAccessService.js', {
    'react-native': { Platform: { OS: 'web' } },
    'expo-crypto': {}, 'expo-device': {}, 'expo-application': {}, 'expo-constants': { default: {} },
    '../utils/deviceService': { getDeviceId: async () => 'device', getDeviceInfo: () => ({}) },
    '../config/firebase': firebase, './recognitionAppCheck': appCheck, './ownerPasskey': { requestPasskey },
  });
  const posts = [];
  ctx.mock.method(global, 'fetch', async (url, { method, body, headers }) => {
    const { action } = JSON.parse(body);
    posts.push([method, action, headers['X-Firebase-AppCheck']]);
    return Response.json(action === 'unlock' ? { options: { allowCredentials: [{ id: 'key' }] } } : { ticket: 'verified' });
  });
  const pending = authorizeAccountAction('owner', 'unlock', '', new AbortController().signal);
  for (const count of [0, 1]) {
    await new Promise(setImmediate);
    assert.equal(posts.length, count);
    ctx.mock.timers.tick(2000);
  }
  assert.deepEqual(await pending, { ticket: 'verified' });
  assert.equal(requestPasskey.mock.callCount(), 1);
  assert.deepEqual(posts, [['POST', 'unlock', 'attestation-2'], ['POST', 'finish', 'attestation-4']]);
});

test('web administration explains a blocked check, a timeout and reCAPTCHA without suggesting another passkey', async ctx => {
  const failures = [
    [{ code: 'appCheck/initial-throttle' }, 'Кількість перевірок PlanIt тимчасово обмежено. Спробуйте пізніше.'],
    [{ code: 'appCheck/throttled' }, 'Кількість перевірок PlanIt тимчасово обмежено. Спробуйте пізніше.'],
    [new Error('verification_timeout'), 'Час перевірки PlanIt минув. Оновіть сторінку й повторіть спробу.'],
    [{ code: 'appCheck/recaptcha-error' }, 'Не вдалося пройти перевірку reCAPTCHA. Перевірте, чи браузер її не блокує.'],
  ];
  const user = { uid: 'owner', getIdToken: async () => 'token' };
  let failure;
  const { requestAccountAccess } = load('src/services/accountAccessService.js', {
    'react-native': { Platform: { OS: 'web' } },
    '../config/firebase': { app: { options: { projectId: 'demo-test' } }, auth: { currentUser: user } },
    './recognitionAppCheck': { getRecognitionToken: async () => { throw failure; } },
  });
  const fetch = ctx.mock.method(global, 'fetch', async () => assert.fail('no request without App Check'));
  const env = await mountOwnerSession(ctx, {
    action: (uid, action, id, signal) => requestAccountAccess(uid, signal, { action }),
  });
  for (const [index, [error, message]] of failures.entries()) {
    failure = error;
    if (index) await env.press('Підтвердити ключем доступу');
    else await env.open();
    assert.equal(env.tree.root.findByProps({ accessibilityRole: 'alert' }).props.children, message);
    assert.equal(env.tree.root.findAllByProps({ accessibilityRole: 'switch' }).length, 0);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('App Check rejection stops the owner request before the picker and gives a device-specific error', async ctx => {
  const user = { uid: 'owner', getIdToken: async () => 'user-token' };
  const fetch = ctx.mock.method(global, 'fetch', async () => assert.fail('Must not call the function'));
  const { requestAccountAccess } = load('src/services/accountAccessService.js', {
    'react-native': { Platform: { OS: 'ios' } },
    '../config/firebase': { app: { options: { projectId: 'planitflow-dev' } }, auth: { currentUser: user } },
    './recognitionAppCheck': { getRecognitionToken: async () => { throw new Error('403'); } },
  });
  const env = await mountOwnerSession(ctx, {
    platform: 'ios',
    action: (uid, action, id, signal) => requestAccountAccess(uid, signal, { action }),
  });
  await env.open();
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(env.tree.root.findByProps({ accessibilityRole: 'alert' }).props.children,
    'Не вдалося перевірити PlanIt на цьому пристрої. Перевірте з’єднання та повторіть спробу.');
  assert.equal(env.tree.root.findAllByProps({ accessibilityRole: 'switch' }).length, 0);
  assert.equal(env.tree.root.findAllByType('Input').length, 0);
});

test('a missing iOS domain association offers the trusted site without forwarding credentials or opening it automatically', async ctx => {
  const env = await mountOwnerSession(ctx, {
    platform: 'ios', action: async () => { throw new Error('passkey_configuration'); },
  });
  await env.open();
  assert.equal(env.openURL.mock.callCount(), 0);
  assert.equal(env.tree.root.findAllByType('Input').length, 0);
  assert.equal(env.tree.root.findAllByProps({ accessibilityRole: 'switch' }).length, 0);
  await env.press('Відкрити на сайті PlanIt');
  assert.deepEqual(env.openURL.mock.calls[0].arguments, ['https://planitflow-dev.firebaseapp.com/settings/admin']);
});

test('a generic iOS passkey failure keeps manual selection and offers the trusted site without opening it', async ctx => {
  const env = await mountOwnerSession(ctx, {
    platform: 'ios', action: async () => { throw new Error('passkey_request'); },
  });
  await env.open();
  assert.equal(env.tree.root.findByProps({ accessibilityRole: 'alert' }).props.children,
    'Не вдалося отримати ключ доступу. Перевірте налаштування автозаповнення.');
  assert.equal(env.tree.root.findAllByProps({ accessibilityRole: 'switch' }).length, 1);
  assert.equal(env.tree.root.findAllByType('Input').length, 0);
  assert.equal(env.openURL.mock.callCount(), 0);
  await env.press('Відкрити на сайті PlanIt');
  assert.deepEqual(env.openURL.mock.calls[0].arguments, ['https://planitflow-dev.firebaseapp.com/settings/admin']);
});

test('unsupported devices and misconfigured native passkeys have distinct errors', async () => {
  let supported = false;
  const { getPasskeyIssue, requestPasskey } = load('src/services/ownerPasskey.native.js', {
    'react-native': { NativeModules: { Passkey: {} }, Platform: { OS: 'ios' } },
    'react-native-passkey': { Passkey: {
      isSupported: () => supported, get: async () => { throw { error: 'BadConfiguration' }; },
    } },
  });
  assert.equal(getPasskeyIssue(), 'unsupported');
  await assert.rejects(requestPasskey({}), /unsupported/);
  supported = true;
  assert.equal(getPasskeyIssue(), null);
  await assert.rejects(requestPasskey({}), /passkey_configuration/);
});

test('iOS uses the password manager for the registered key and offers all providers for manual selection', async () => {
  const options = { rpId: 'planitflow-dev.firebaseapp.com', challenge: 'one-time', userVerification: 'required',
    allowCredentials: [{ id: 'registered' }] };
  const manual = { ...options, allowCredentials: [] };
  const calls = [];
  const Passkey = {
    isSupported: () => true,
    getPlatformKey: async request => calls.push(['platform', request]),
    get: async request => calls.push(['all', request]),
    create: async request => calls.push(['create', request]),
  };
  const { requestPasskey } = load('src/services/ownerPasskey.native.js', {
    'react-native': { NativeModules: { Passkey: {} }, Platform: { OS: 'ios' } },
    'react-native-passkey': { Passkey },
  });
  await requestPasskey(options);
  await requestPasskey(manual);
  await requestPasskey(options, true);
  assert.deepEqual(calls, [['platform', options], ['all', manual], ['create', options]]);
  for (const [error, message, expected] of [
    ['NoCredentials', 'private details', 'passkey_missing'],
    ['TimedOut', 'private details', 'passkey_timeout'],
    ['UserCancelled', 'private details', 'passkey_interrupted'],
    ['RequestFailed', 'Application is not associated with domain example.org', 'passkey_configuration'],
    ['RequestFailed', 'private details', 'passkey_request'],
  ]) {
    Passkey.getPlatformKey = async () => { throw { error, message }; };
    await assert.rejects(requestPasskey(options), { message: expected });
  }
  assert.equal(calls.length, 3);
});

test('the native picker is used for authentication and no credential is sent after closing', async () => {
  const requests = [];
  const controller = new AbortController();
  const options = { rpId: 'planitflow-dev.firebaseapp.com', allowCredentials: [{ id: 'key' }] };
  let cancel = false;
  const Passkey = {
    isSupported: () => true,
    async get(request) {
      assert.deepEqual(request, options);
      if (cancel) controller.abort();
      return { id: 'key' };
    },
  };
  const { authorizeAccountAction, lockOwnerSession } = load('src/services/ownerAccessService.js', {
    './ownerPasskey': load('src/services/ownerPasskey.native.js', {
      'react-native': { NativeModules: { Passkey: {} }, Platform: { OS: 'android' } }, 'react-native-passkey': { Passkey },
    }),
    'expo-crypto': {},
    './accountAccessService': { requestAccountAccess: async (uid, signal, request) => {
      requests.push(request);
      if (request.action === 'finish') return { ticket: 'verified', status: { publicId: 'BBBB-3333' } };
      if (request.action === 'status') return { status: { publicId: request.publicId } };
      if (request.action === 'audit') return { audit: { items: [] } };
      if (request.action === 'diagnostics') return { publicId: request.publicId, diagnostics: null };
      return { options };
    } },
  });
  const prompts = [];
  const run = (action, params) => authorizeAccountAction('owner', action, 'BBBB-3333', controller.signal,
    { ...params, onPrompt: value => prompts.push(value) });
  const { ticket } = await run('unlock');
  await run('status', { ticket });
  await run('diagnostics', { ticket });
  await run('audit', { ticket, parameters: { cursor: 'next' } });
  await run('setPremium', { ticket, parameters: { days: 11 } });
  await run('bonus', { ticket, parameters: { service: 'assistant', count: 3 } });
  await lockOwnerSession('owner', ticket);
  assert.deepEqual(prompts, [true, false, true, false, true, false]);
  assert.deepEqual(requests, [
    { action: 'unlock' }, { action: 'finish', credential: { id: 'key' } },
    { action: 'status', publicId: 'BBBB-3333', ticket: 'verified' },
    { action: 'diagnostics', publicId: 'BBBB-3333', ticket: 'verified' },
    { action: 'audit', ticket: 'verified', cursor: 'next' },
    { action: 'setPremium', publicId: 'BBBB-3333', days: 11, ticket: 'verified' },
    { action: 'finish', credential: { id: 'key' }, ticket: 'verified' },
    { action: 'bonus', publicId: 'BBBB-3333', service: 'assistant', count: 3, ticket: 'verified' },
    { action: 'finish', credential: { id: 'key' }, ticket: 'verified' },
    { action: 'lock', ticket: 'verified' },
  ]);
  cancel = true;
  await assert.rejects(run('unlock'), /verification/);
  assert.deepEqual(requests.at(-1), { action: 'unlock' });
});

test('renaming updates the local profile and asks the server to refresh memberships without sending profile data', async t => {
  const user = { uid: 'reader', displayName: 'Before', reload: async () => {} };
  const updates = [], alerts = [];
  const Screen = load('src/pages/Settings/components/AccountSettings/components/ChangeNameScreen.jsx', {
    'react-native': { View: 'View', Text: 'Text' },
    '@react-navigation/native': { useNavigation: () => ({ canGoBack: () => false }) },
    'firebase/auth': { updateProfile: async (current, values) => Object.assign(current, values) },
    '../../../../../config/firebase': { auth: { currentUser: user } },
    '../../../../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'en' }) },
    '../../../../../context/AppDialogContext': { useAppDialog: () => ({ alert: async data => alerts.push(data) }) },
    '../../../../../hooks/useAccountProfile': { refreshAccountProfile: () => updates.push(user.displayName) },
    '../../../../../services/liveScheduleService': { changeLiveSchedule: async (...args) => {
      updates.push(args);
      throw new Error('offline');
    } },
    '../../../../../hooks/useAppTheme': () => ({ colors }),
    './accountFormStyles': { getAccountFormStyles: () => ({}) },
    '../../../../../layouts/SettingsScreenLayout': 'Layout',
    '../../../../../components/ui/AppTextInput': 'Input',
    '../../../../../components/ui/AppButton': 'Button',
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  t.after(() => act(async () => tree.unmount()));
  await act(async () => tree.root.findByType('Input').props.onChangeText(' After '));
  await act(async () => tree.root.findByType('Button').props.onPress());
  assert.deepEqual(updates, ['After', ['reader', { action: 'syncProfile' }]]);
  assert.equal(alerts.length, 1);
  assert.equal(tree.root.findAllByProps({ accessibilityRole: 'alert' }).length, 0);
});

test('the open account page refreshes the same Firebase user on a token change, on resume and while focused', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let tokenChanged, appState, focused = true, premium = false;
  const user = { uid: 'me', displayName: 'Alice', email: 'old@example.org', emailVerified: true, providerData: [], reload: t.mock.fn(async () => {}) };
  const auth = { currentUser: user };
  let publishPhoto;
  const firebase = { auth, db: {}, doc: (_db, ...parts) => parts.join('/'), onSnapshot: (path, next) => {
    assert.equal(path, 'account_profiles/me');
    publishPhoto = photoURL => next({ data: () => ({ photoURL }) });
    return () => { publishPhoto = null; };
  } };
  const history = [{ confirmed: true, at: 60000 }];
  const age = { history, setConfirmed: confirmed => history.unshift({ confirmed, at: 120000 }) };
  const Account = load('src/pages/Settings/components/AccountSettings/AccountSettings.jsx', {
    'react-native': { Platform: { OS: 'android' }, View: 'View', Text: 'Text', Pressable: 'Pressable', StyleSheet: { create: s => s },
      AppState: { currentState: 'active', addEventListener: (_, fn) => { appState = fn; return { remove() { appState = null; } }; } } },
    'phosphor-react-native': { Camera: 'Camera' }, 'expo-constants': {},
    '@react-navigation/native': { useNavigation: () => ({}), useIsFocused: () => focused },
    'firebase/auth': { onIdTokenChanged: (_, fn) => { tokenChanged = fn; return () => { tokenChanged = null; }; } },
    '../../../../config/firebase': firebase, '../config/firebase': firebase,
    '../../../../context/ScheduleProvider': { useScheduleData: () => ({ user, lang: 'en' }), useScheduleSync: () => ({ isOnline: true }) },
    '../../../../context/AppDialogContext': { useAppDialog: () => ({}) },
    '../../../../hooks/useAppTheme': () => ({ colors }),
    '../../../../layouts/SettingsPresentationContext': { useSettingsPresentation: () => ({}) },
    '../../../../auth/authServices': {},
    '../../../../auth/appleAuthUtils': {}, '../../../../components/ui/BrandIcons': {},
    '../../../../components/ui/AppButton': 'Button', '../../../../components/ui/MorphingLoader': 'Loader',
    'react-native-reanimated': { useAnimatedRef: () => React.useRef(null) },
    './components/avatarColor': { useAvatarColor: (_, accent) => accent },
    '../../../../components/ui/AccountAvatar': 'Avatar', './components/AccountAvatarSheet': 'AvatarSheet',
    '../../../../services/accountAvatarService': {},
    '../../../../layouts/SettingsScreenLayout': 'Layout', '../../../../components/ui/SettingsKit/SettingsGroup': 'Group',
    '../../../../components/ui/SettingsKit/SettingsRow': 'Row',
    '../../../../utils/i18n': { t: (key, lang, params) => params?.time ? key + ' ' + params.time : key, getLocale: () => 'en-US' },
    '../../../../context/TimeFormatContext': { useTimeFormat: () => ({ dateTime: time => String(time) }) },
    '../../AccountAccessContext': { useAccountAccess: () => ({ isPremium: premium, adult: history[0].confirmed, age }) },
    './components/PublicIdRow': 'PublicId', './components/PremiumBadge': 'Badge', './components/ProfileBanner': 'Banner',
  }).default;
  let tree;
  const render = () => React.createElement(Account);
  await act(async () => { tree = create(render()); });
  t.after(() => act(async () => tree.unmount()));
  const row = label => tree.root.findAllByType('Row').find(node => node.props.label === label).props;
  const info = () => tree.root.findByProps({ title: 'settings.account_settings.info_section' }).children;
  assert.equal(info().at(-2).props.label, 'auth.fields.email');
  const publicId = info().at(-1);
  assert.equal(publicId.type, 'PublicId');
  assert.equal(row('recognition.age_history').value, 'recognition.age_confirmed 60000');
  await act(async () => row('recognition.age_history').onPress());
  await act(async () => { row('recognition.revoke_age').onPress(); tree.update(render()); });
  assert.equal(row('recognition.age_history').value, 'recognition.age_revoked 120000');
  assert.ok(row('recognition.age_confirmed 60000'));
  assert.equal(tree.root.findAllByProps({ label: 'recognition.revoke_age' }).length, 0);
  assert.equal(row('settings.account_settings.name').value, 'Alice');
  assert.equal(tree.root.findByType('Avatar').props.photoURL, '');
  await act(async () => tree.root.findByType('Pressable').props.onPress());
  assert.equal(tree.root.findByType('AvatarSheet').props.uid, 'me');
  await act(async () => tree.root.findByType('AvatarSheet').props.onClose());
  // Any client can set its Auth photo, so only the moderated photo the server published is shown.
  user.photoURL = 'https://example.org/forged.jpg';
  user.displayName = 'Mary';
  await act(async () => tokenChanged(user));
  assert.equal(row('settings.account_settings.name').value, 'Mary');
  assert.equal(tree.root.findByType('Avatar').props.photoURL, '');
  assert.equal(tree.root.findByType('Banner').props.photoURL, '');
  await act(async () => publishPhoto('https://example.org/me.jpg'));
  assert.equal(tree.root.findByType('Avatar').props.photoURL, 'https://example.org/me.jpg');
  assert.equal(tree.root.findByType('Banner').props.photoURL, 'https://example.org/me.jpg');
  assert.equal(tree.root.findByType('Pressable').props.accessibilityLabel, 'settings.account_settings.photo_change');
  user.email = 'new@example.org';
  user.providerData.push({ providerId: 'google.com' });
  await act(async () => t.mock.timers.tick(30000));
  assert.equal(row('auth.fields.email').value, 'new@example.org');
  assert.equal(row('Google').rightContent.props.label, 'settings.account_settings.unlink_btn');
  user.displayName = 'Mia';
  await act(async () => appState('active'));
  assert.equal(row('settings.account_settings.name').value, 'Mia');
  premium = true;
  await act(async () => tree.update(render()));
  assert.equal(row('premium.title').value, 'premium.active');
  focused = false;
  await act(async () => tree.update(render()));
  assert.equal(info().at(-1), publicId);
  await act(async () => t.mock.timers.tick(60000));
  assert.equal(user.reload.mock.callCount(), 3);
  assert.equal(appState, null);
});

test('a dev avatar stays separate from the shared photo and is lost on reload or sign-out', async t => {
  const me = { uid: 'me', emailVerified: true, providerData: [] };
  const auth = { currentUser: me };
  const mocks = {
    'firebase/auth': { onIdTokenChanged: (_, notify) => { notify(); return () => {}; } },
    '../config/firebase': { auth, doc: () => ({}), onSnapshot: (_, next) => {
      next({ data: () => ({ photoURL: 'published' }) });
      return () => {};
    } },
  };
  const fresh = () => load('src/hooks/useAccountProfile.js', mocks);
  const profile = fresh();
  const View = ({ store }) => React.createElement('Profile', store.default());
  const render = store => React.createElement(View, { store });
  let tree;
  await act(async () => { tree = create(render(profile)); });
  t.after(() => act(async () => tree.unmount()));
  const current = () => tree.root.findByType('Profile').props;
  profile.setAvatarPreview('me', 'abcd');
  assert.equal(current().previewURL, null);
  global.__DEV__ = true;
  t.after(() => { delete global.__DEV__; });
  await act(async () => profile.setAvatarPreview('me', 'abcd'));
  await act(async () => profile.refreshAccountProfile());
  assert.equal(current().previewURL, 'data:image/jpeg;base64,abcd');
  assert.equal(current().photoURL, 'published');
  assert.ok(profile.isAvatarPreview(current().previewURL));
  await act(async () => tree.update(render(fresh())));
  assert.equal(current().previewURL, null);
  assert.equal(current().photoURL, 'published');
  await act(async () => tree.update(render(profile)));
  assert.ok(current().previewURL);
  auth.currentUser = null;
  await act(async () => profile.refreshAccountProfile());
  auth.currentUser = me;
  await act(async () => profile.refreshAccountProfile());
  assert.equal(current().previewURL, null);
});

test('avatar sources share an editor and a rejected crop stays open for another attempt', async t => {
  const photos = [{ id: 'photo', name: 'Saved photo', mimeType: 'image/jpeg' },
    { id: 'private', mimeType: 'image/jpeg', storagePath: 'users/other/attachments/photo.jpg' },
    { id: 'doc', mimeType: 'application/pdf' }];
  const prepared = uri => ({ uri, width: 1200, height: 800 });
  const readLibrary = t.mock.fn(async () => prepared('file:///library.jpg'));
  const pickDevice = t.mock.fn(async () => null);
  const release = t.mock.fn(async () => {});
  const upload = t.mock.fn(async () => {});
  const cropAccountAvatar = t.mock.fn(async () => 'test-jpeg');
  const setAvatarPreview = t.mock.fn();
  upload.mock.mockImplementationOnce(async () => { throw new Error('rejected'); });
  const close = t.mock.fn();
  const Sheet = load('src/pages/Settings/components/AccountSettings/components/AccountAvatarSheet.jsx', {
    'react-native': { Pressable: 'Pressable', Text: 'Text', View: 'View', StyleSheet: { create: s => s } },
    'phosphor-react-native': { ImageSquare: 'Icon' },
    'expo-image': { Image: 'Image' },
    '../../../../../config/firebase': { auth: { currentUser: { uid: 'me' } } },
    '../../../../../hooks/useAccountProfile': { refreshAccountProfile() {}, setAvatarPreview },
    '../../../../../components/ui/BottomSheet': {
      __esModule: true,
      default: React.forwardRef(({ children, header, onClose, snapPoints }, ref) => {
        React.useImperativeHandle(ref, () => ({ close: onClose }));
        return React.createElement('Sheet', { snapPoints }, header, children);
      }),
      SheetScrollView: 'Scroll',
      SheetFlatList: ({ data, renderItem }) => React.createElement('List', { data }, data.map(item =>
        React.createElement(React.Fragment, { key: item.id }, renderItem({ item })))),
    },
    '../../../../../components/ui/BrandIcons': {}, '../../../../../components/ui/CloseButton': 'Close',
    '../../../../../components/ui/IconButton': 'IconButton', '../../../../../components/ui/MorphingLoader': 'Loader',
    '../../../../../components/ui/SettingsKit/SettingsGroup': 'Group', '../../../../../components/ui/SettingsKit/SettingsRow': 'Row',
    '../../../../../services/accountAvatarService': { pickAccountAvatar: pickDevice,
      readGoogleAvatar: async () => prepared('file:///google.jpg'), readLibraryAvatar: readLibrary,
      releaseAvatarImage: release, uploadAccountAvatar: upload, cropAccountAvatar },
    '../../../../../services/attachmentService': { normalizeAttachmentLibrary: files => files,
      isImageAttachment: file => file.mimeType.startsWith('image/'), getAttachmentCacheState: async () => ({ status: 'remote' }) },
    './AvatarCropEditor': 'Crop',
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Sheet, {
    uid: 'me', fileLibrary: photos, hasGooglePhoto: true, colors, lang: 'en', onClose: close,
  })); });
  t.after(() => act(async () => tree.unmount()));
  const choose = label => act(async () => tree.root.findAllByType('Row').find(node => node.props.label === label).props.onPress());
  const editor = () => tree.root.findByType('Crop').props;
  const alert = () => tree.root.findByProps({ accessibilityRole: 'alert' });
  const height = () => tree.root.findByType('Sheet').props.snapPoints[0];
  const pickerHeight = height();
  pickDevice.mock.mockImplementationOnce(async () => { throw new Error('read failed'); });
  await choose('Choose from device');
  assert.equal(alert().props.children, 'Couldn’t open the photo. Try again or choose another.');
  assert.equal(alert().parent.type, 'Sheet');
  await act(async () => alert().props.onLayout({ nativeEvent: { layout: { height: 71.3 } } }));
  assert.equal(height(), pickerHeight + 72);
  await choose('Choose from device');
  assert.equal(pickDevice.mock.callCount(), 2);
  assert.equal(tree.root.findAllByProps({ accessibilityRole: 'alert' }).length, 0);
  assert.equal(height(), pickerHeight);
  assert.equal(tree.root.findAllByType('Crop').length, 0);
  pickDevice.mock.mockImplementation(async () => prepared('file:///device.jpg'));
  await choose('Choose from device');
  assert.equal(editor().source.uri, 'file:///device.jpg');
  await act(async () => tree.root.findByType('IconButton').props.onPress());
  await choose('Use photo from Google');
  assert.equal(editor().source.uri, 'file:///google.jpg');
  await act(async () => tree.root.findByType('IconButton').props.onPress());
  assert.deepEqual(release.mock.calls.map(call => call.arguments[0].uri), ['file:///device.jpg', 'file:///google.jpg']);
  await choose('Choose from PlanIt library');
  assert.deepEqual(tree.root.findByType('List').props.data, [photos[0]]);
  await act(async () => tree.root.findByType('Pressable').props.onPress());
  assert.equal(readLibrary.mock.calls[0].arguments[0], photos[0]);
  assert.equal(upload.mock.callCount(), 0);
  const crop = { zoom: 2, x: 0.25, y: -0.25 };
  assert.equal(editor().onPreview, null);
  await act(async () => editor().onSave(crop));
  assert.deepEqual(upload.mock.calls[0].arguments, [prepared('file:///library.jpg'), crop, 'me']);
  assert.equal(alert().props.children, 'This photo can’t be used. Choose another one.');
  assert.equal(alert().parent.type, 'Sheet');
  assert.equal(close.mock.callCount(), 0);
  await act(async () => editor().onSave(crop));
  assert.equal(close.mock.callCount(), 1);
  global.__DEV__ = true;
  t.after(() => { delete global.__DEV__; });
  const reopen = previewing => act(async () => tree.update(React.createElement(Sheet, {
    key: String(previewing), uid: 'me', fileLibrary: photos, colors, lang: 'en', onClose: close,
    hasPhoto: previewing, previewing, onRemove: () => assert.fail('Cloud photo removed'),
  })));
  await reopen(false);
  await choose('Choose from device');
  await act(async () => editor().onPreview(crop));
  assert.deepEqual(cropAccountAvatar.mock.calls[0].arguments, [prepared('file:///device.jpg'), crop]);
  assert.deepEqual(setAvatarPreview.mock.calls[0].arguments, ['me', 'test-jpeg']);
  assert.equal(upload.mock.callCount(), 2);
  await reopen(true);
  await choose('Remove temporary photo');
  assert.deepEqual(setAvatarPreview.mock.calls[1].arguments, ['me', null]);
});

test('avatar output crops to the same zoom and offset shown by the editor', async t => {
  const manipulateAsync = t.mock.fn(async () => ({ uri: 'blob:output', base64: 'abcd' }));
  const postAccountRequest = t.mock.fn(async () => ({ photoURL: 'https://example.com/photo.jpg' }));
  const auth = { currentUser: { uid: 'me' } };
  const { cropAccountAvatar, uploadAccountAvatar } = load('src/services/accountAvatarService.js', {
    'expo-image-manipulator': { manipulateAsync, SaveFormat: { JPEG: 'jpeg' } },
    'expo-image-picker': {}, 'expo-file-system/legacy': {}, 'react-native': { Platform: { OS: 'web' } },
    '../config/firebase': { auth }, './attachmentService': {}, './accountAccessService': { postAccountRequest },
  });
  const source = { uri: 'blob:photo', width: 1200, height: 800 };
  assert.equal(await cropAccountAvatar(source, { zoom: 2, x: -0.25, y: 0.4 }), 'abcd');
  assert.equal(postAccountRequest.mock.callCount(), 0);
  await uploadAccountAvatar(source, { zoom: 2, x: -0.25, y: 0.4 }, 'me');
  assert.deepEqual(manipulateAsync.mock.calls[0].arguments, manipulateAsync.mock.calls[1].arguments);
  assert.deepEqual(manipulateAsync.mock.calls[1].arguments.slice(0, 2), ['blob:photo', [
    { crop: { originX: 500, originY: 40, width: 400, height: 400 } },
    { resize: { width: 400, height: 400 } },
  ]]);
  assert.deepEqual(postAccountRequest.mock.calls[0].arguments.slice(2), ['accountAvatar', { action: 'upload', image: 'abcd' }]);
  auth.currentUser = { uid: 'other' };
  await assert.rejects(uploadAccountAvatar(source, { zoom: 1, x: 0, y: 0 }, 'me'), /account_changed/);
  assert.equal(postAccountRequest.mock.callCount(), 1);
});

test('settings screens settle in where no stack animation runs: the dialog, and the web stack without replaying the tab', async () => {
  const runs = [];
  const environment = { os: 'web', embedded: false, focused: true, reduceMotion: false, state: null, routeKey: 'overview' };
  class Value {
    constructor(value) { this.value = value; }
    setValue(value) { this.value = value; }
    interpolate() { return this; }
  }
  const useSettingsScreenEnter = load('src/hooks/useSettingsScreenEnter.js', {
    'react-native': {
      Platform: { get OS() { return environment.os; } },
      Easing: { bezier: () => value => value },
      Animated: {
        Value,
        timing: (value, config) => ({
          start() { runs.push(config.toValue); value.setValue(config.toValue); },
          stop() {},
        }),
      },
    },
    '@react-navigation/native': {
      useIsFocused: () => environment.focused,
      useRoute: () => ({ key: environment.routeKey }),
      useNavigationState: select => select(environment.state),
    },
    '../layouts/SettingsPresentationContext': { useSettingsPresentation: () => ({ embedded: environment.embedded }) },
    './useReducedMotionPreference': { __esModule: true, default: () => environment.reduceMotion },
  }).default;
  const Probe = () => React.createElement('Probe', useSettingsScreenEnter());
  const routes = [{ key: 'overview' }, { key: 'theme' }];
  const mount = async () => {
    let tree;
    await act(async () => { tree = create(React.createElement(Probe)); });
    return {
      opacity: () => tree.root.findByType('Probe').props.opacity.value,
      update: async next => {
        Object.assign(environment, next);
        await act(async () => tree.update(React.createElement(Probe)));
      },
      unmount: () => act(async () => tree.unmount()),
    };
  };

  environment.state = { index: 0, routes: routes.slice(0, 1) };
  const overview = await mount();
  assert.equal(overview.opacity(), 1);
  assert.deepEqual(runs, [], 'the stack root arrives with the Settings tab transition');
  await overview.update({ state: { index: 1, routes } });
  assert.deepEqual(runs, []);
  await overview.update({ state: { index: 0, routes: routes.slice(0, 1) } });
  assert.deepEqual(runs, [1], 'going back settles the overview in');
  await overview.update({ focused: false });
  await overview.update({ focused: true });
  assert.deepEqual(runs, [1], 'returning to the Settings tab does not replay it');
  await overview.unmount();

  runs.length = 0;
  environment.routeKey = 'theme';
  environment.state = { index: 1, routes };
  const pushed = await mount();
  assert.deepEqual(runs, [1], 'a pushed web screen settles in');
  await pushed.unmount();

  runs.length = 0;
  Object.assign(environment, { os: 'android', routeKey: 'overview', state: { index: 0, routes: routes.slice(0, 1) } });
  const native = await mount();
  await native.update({ state: { index: 1, routes } });
  await native.update({ state: { index: 0, routes: routes.slice(0, 1) } });
  assert.deepEqual(runs, [], 'the native stack animates its own screens');
  assert.equal(native.opacity(), 1);
  await native.unmount();

  Object.assign(environment, { embedded: true, focused: false });
  const dialog = await mount();
  assert.deepEqual(runs, []);
  await dialog.update({ focused: true });
  assert.deepEqual(runs, [1], 'a settings dialog screen settles in as it gains focus, root or not');
  await dialog.update({ reduceMotion: true, focused: false });
  await dialog.update({ focused: true });
  assert.deepEqual(runs, [1]);
  assert.equal(dialog.opacity(), 1);
  await dialog.unmount();
});

test('About shows the store review link and device analytics switch only on mobile', async () => {
  for (const [os, url] of [
    ['android', 'https://play.google.com/store/apps/details?id=com.artomk.planit'],
    ['ios', 'https://apps.apple.com/app/id6844766017?action=write-review'],
    ['web', null],
  ]) {
    const opened = [];
    let analyticsState = 'off';
    const listeners = new Set();
    const mobileAnalytics = os === 'web' ? null : {
      subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      getStatus: () => analyticsState,
      async setEnabled(enabled) {
        analyticsState = enabled ? 'on' : 'off';
        listeners.forEach(listener => listener());
      },
    };
    const About = load('src/pages/Settings/components/AboutApp.jsx', {
      'react-native': { View: 'View', Text: 'Text', StyleSheet: { create: value => value }, Share: {},
        Linking: { openURL: async link => { opened.push(link); } }, Platform: { OS: os, select: options => options[os] ?? options.default } },
      'phosphor-react-native': new Proxy({}, { get: (_, name) => name === '__esModule' ? false : name }),
      'expo-device': {}, '@react-navigation/native': { useNavigation: () => ({}) },
      '../../../layouts/SettingsScreenLayout': 'Layout', '../../../context/AppDialogContext': { useAppDialog: () => ({}) },
      '../../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'uk' }) },
      '../../../utils/appInfo': { APP_NAME: 'PlanIt' }, '../../../config/donation': { DONATION_OPTIONS: [] },
      '../../../utils/analytics/analytics': { mobileAnalytics },
      '../../../components/ui/AppSwitch': 'Switch',
      '../../../components/ui/SettingsKit/SettingsGroup': 'Group', '../../../components/ui/SettingsKit/SettingsRow': 'Row',
      '../../../components/ui/PlanItWordmark': 'Wordmark',
    }).default;
    let tree;
    await act(async () => { tree = create(React.createElement(About)); });
    const row = tree.root.findAllByType('Row').find(node => node.props.label === 'Оцінити застосунок');
    assert.equal(!!row, !!url, os);
    if (row) await act(async () => row.props.onPress());
    assert.deepEqual(opened, url ? [url] : []);
    const provider = tree.root.findAllByType('Row').find(node => node.props.label === 'Реквізити надавача послуг');
    assert.equal(provider.props.accessibilityRole, 'link');
    await act(async () => provider.props.onPress());
    assert.equal(opened.at(-1), 'https://planitflow.com/uk/wiki/provider');
    const analytics = () => tree.root.findAllByType('Row').find(node => node.props.label === 'Аналітика застосунку');
    assert.equal(!!analytics(), os !== 'web');
    if (mobileAnalytics) {
      assert.equal(analytics().props.accessibilityRole, 'switch');
      assert.match(analytics().props.accessibilityHint, /Firebase Analytics/);
      assert.equal(analytics().props.accessibilityState.checked, false);
      await act(async () => analytics().props.rightContent.props.onValueChange(true));
      assert.equal(analytics().props.accessibilityState.checked, true);
      await act(async () => analytics().props.onPress());
      assert.equal(analytics().props.accessibilityState.checked, false);
    }
    await act(async () => tree.unmount());
    assert.equal(listeners.size, 0);
  }
});
