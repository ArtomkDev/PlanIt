const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;
global.requestAnimationFrame = callback => setImmediate(callback);
global.cancelAnimationFrame = frame => clearImmediate(frame);

const compiled = new Map();
function load(relative, mocks) {
  const filename = path.resolve(__dirname, '..', relative);
  if (!compiled.has(filename)) compiled.set(filename, babel.transformFileSync(filename).code);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => Object.hasOwn(mocks, name) ? mocks[name] : original(name);
  mod._compile(compiled.get(filename), filename);
  return mod.exports;
}

function gate() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

async function mountRoot(t, options = {}) {
  let onAuth;
  const auth = { currentUser: null };
  const signouts = [];
  const listeners = [];
  const host = name => ({ children, ...props }) => React.createElement(name, props, children);
  const noop = () => {};
  const wrapper = host('wrapper');
  const scheduleState = { isDevicePrefsReady: options.prefsReady ?? true, isLangLoading: false, lang: 'uk' };
  const colors = { backgroundColor: '#F2F4F7' };
  const mocks = {
    'react-native': { Platform: { OS: options.platform || 'ios' }, View: host('View'), StyleSheet: { absoluteFill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } } },
    'react-native-gesture-handler': { GestureHandlerRootView: wrapper },
    '@react-navigation/native': { NavigationContainer: host('navigation'), DarkTheme: { colors: {} }, DefaultTheme: { colors: {} },
      getStateFromPath: require('@react-navigation/core').getStateFromPath },
    './hooks/useAppTheme': () => ({ colorScheme: 'light', colors }),
    './hooks/useNavigationPlacement': () => 'bottom',
    './hooks/useSystemThemeColors': options.systemTheme || (() => ({ colors })),
    './utils/i18n': { t: key => key },
    './components/ui/NativeThemeStyles': wrapper,
    '@react-navigation/native-stack': { createNativeStackNavigator: () => ({
      Navigator: ({ screenLayout, children }) => screenLayout({
        children, route: { name: options.route || 'Auth' }, navigation: { isFocused: () => true },
      }),
      Screen: ({ name, children }) => options.renderMainLayout && name === 'MainLayout'
        ? children({ navigation: {} }) : React.createElement('screen', { name }),
    }) },
    'firebase/auth': { onIdTokenChanged: (_auth, callback) => { onAuth = callback; return noop; }, signOut: async () => { signouts.push(auth.currentUser?.uid); } },
    'expo-splash-screen': { preventAutoHideAsync: async () => {}, setOptions: options.setSplashOptions || noop, hideAsync: options.hideSplash || (async () => {}) },
    'expo-status-bar': { StatusBar: () => null },
    'react-native-safe-area-context': { SafeAreaProvider: wrapper },
    'expo-linking': { createURL: () => 'planit://', getInitialURL: async () => options.initialURL || null },
    './config/firebase': { auth },
    './utils/analytics/analytics': { trackScreenView: noop },
    './utils/analytics/crashlytics': { setCrashlyticsUser: options.setCrashlyticsUser || noop, initGlobalErrorHandling: noop },
    './utils/authFlags': { consumeManualLogin: () => options.manualLogin ?? false, setManualLogin: noop },
    './hooks/useAppLanguage': () => ({ lang: 'uk', isLangLoading: false }),
    'expo-application': { getInstallationTimeAsync: async () => new Date(5000) },
    './utils/storage': { getLocalSchedule: options.readGuest || (async () => null) },
    './services/attachmentService': { releaseAttachmentObjectUrls() {} },
    './widgets/widgetService': {
      clearWidgetScheduleData: options.clearWidget || (async () => {}),
      syncWidgetPushSubscription: options.syncWidget || (async () => {}),
    },
    './utils/deviceService': {
      registerDevice: options.register || (async () => {}),
      listenForDeviceRemoval: options.listen || (async (uid, callback) => {
        const listener = { uid, callback, disposed: false };
        listeners.push(listener);
        return () => { listener.disposed = true; };
      }),
    },
    './context/BottomSheetPresentationContext': { BottomSheetPresentationProvider: wrapper },
    './context/AppDialogContext': { AppDialogProvider: wrapper },
    './context/ScheduleProvider': { ScheduleProvider: host('schedule-provider'), useScheduleData: () => scheduleState },
    './context/AttachmentImagePreviewContext': { AttachmentImagePreviewProvider: wrapper },
    './hooks/useNetworkStatus': () => true,
    './pages/Settings/AccountAccessContext': { AccountAccessProvider: wrapper },
    './context/AdsContext': { AdsProvider: host('ads-provider') },
    './auth/accountEmailService': { createPasswordResetNavigationUrl: value => value },
    './auth/authServices': { resolveWebAuthRedirectOnce: async () => null },
    './navigation/mainLayoutLinking': {},
    './services/notificationService': {
      clearAllLocalNotifications: options.clearNotifications || (async () => {}),
      getLaunchNotificationUrl: () => null,
      subscribeToNotificationUrls: () => () => {},
    },
    './services/shareService': { readSharedScheduleImport: async () => options.pending || null,
      clearSharedScheduleImport: options.clearImport || (async () => {}), resolveSharedScheduleImportUrl: options.resolveImportUrl || (url => url) },
    './services/legalAcceptanceService': { claimEntryLegalAcceptance: async () => {}, hasLegalAcceptance: options.readAcceptance || (async () => true) },
    './services/restoreCredentialService': {
      syncRestoreCredential: options.syncRestore || (async () => {}),
      clearRestoreCredential: options.clearRestore || (async () => {}),
      restoreSignIn: options.restoreSignIn || (async () => false),
    },
    './services/localAccountDataService': { resumePendingAccountDeletions: async () => {} },
  };
  for (const name of ['./auth/AuthScreen', './layouts/MainLayout', './pages/Settings/components/LegalDocumentScreen', './components/privacy/CookieConsentBanner', './components/ui/WebThemeStyles', './auth/PasswordResetScreen']) mocks[name] = wrapper;
  mocks['./layouts/MainLayout'] = { default: host('private-layout') };
  class Value {
    setValue(value) { this.value = value; }
    interpolate(config) { return config; }
  }
  mocks['./components/ui/StartupScreen'] = load('src/components/ui/StartupScreen.jsx', {
    'react-native': {
      Platform: { OS: options.platform || 'ios' },
      StyleSheet: { create: styles => styles, absoluteFill: mocks['react-native'].StyleSheet.absoluteFill },
      Animated: {
        Value, View: 'StartupOverlay', Image: 'Logo',
        loop: () => ({ start: noop, stop: noop }),
        timing: (_, config) => ({
          start: callback => options.fade ? options.fade(callback, config) : callback({ finished: true }),
          stop: noop,
        }),
      },
    },
    'expo-splash-screen': mocks['expo-splash-screen'],
    '../../hooks/useReducedMotionPreference': () => options.reduceMotion ?? true,
    '../../config/motion': require('../src/config/motion.js'),
    '../../utils/i18n': mocks['./utils/i18n'],
    '../../../assets/splash-icon.png': 'light-logo',
    '../../../assets/splash-icon-dark.png': 'dark-logo',
  });
  const Root = load('src/Root.jsx', mocks).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Root)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  return {
    tree, signouts, listeners,
    emit(user) { auth.currentUser = user; return onAuth(user); },
    user(uid) {
      return { uid, emailVerified: true, getIdTokenResult: async () => ({ claims: { email_verified: true } }) };
    },
    async updateScheduleState(patch) {
      Object.assign(scheduleState, patch);
      await act(async () => tree.update(React.createElement(Root)));
    },
    async layout() {
      await act(async () => tree.root.findAllByType('View').find(node => node.props.onLayout).props.onLayout());
    },
  };
}

function loadMainLayout(getState, getSync = () => 'synced', retryInitialization = () => {}, onFade = finish => finish?.({ finished: true })) {
  const noop = () => {};
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };
  class Value { stopAnimation() {} }
  return load('src/layouts/MainLayout.jsx', {
    '../pages/Settings/components/Premium/PremiumNotice': 'PremiumNotice',
    '../pages/Settings/components/Premium/AssistantNotice': { default: 'AssistantNotice' },
    '../components/ui/AppButton': 'Button',
    'expo-status-bar': { StatusBar: 'StatusBar' },
    expo: { requireOptionalNativeModule: () => null },
    'expo-system-ui': {},
    'react-native': {
      View: 'View', Text: 'Text', TouchableOpacity: 'Button', Platform: { OS: 'web' },
      StyleSheet: { create: value => value },
      Animated: { Value, View: 'Overlay', timing: () => ({ start: onFade }) },
      AppState: { addEventListener: () => ({ remove: noop }) },
      Easing: { in: noop },
    },
    '@react-navigation/native-stack': { createNativeStackNavigator: () => ({
      Navigator: 'Stack', Screen: ({ children }) => children(),
    }) },
    '@react-navigation/native': { useNavigation: () => ({}), useNavigationState: selector => selector({ routes: [{ name: 'ScheduleTab' }] }) },
    'react-native-safe-area-context': {
      SafeAreaProvider: 'SafeArea',
      SafeAreaInsetsContext: React.createContext(insets),
      useSafeAreaInsets: () => insets,
    },
    '@react-native-async-storage/async-storage': { getItem: async () => null },
    '../config/scheduleRecognition': { taskAssistantEnabled: true },
    '../components/NetworkStatusToast': 'NetworkStatusToast',
    '../context/ScheduleProvider': {
      useScheduleData: getState,
      useScheduleSync: () => ({ cloudSyncState: getSync(), conflictQueue: [] }),
      useScheduleActions: () => ({ retryInitialization }),
    },
    '../hooks/useAppTheme': () => ({ colors: {}, colorScheme: 'light' }),
    '../hooks/useGuestSignIn': { __esModule: true, default: () => noop, GuestSignInContext: React.createContext(null) },
    '../hooks/useReducedMotionPreference': () => true,
    '../utils/i18n': { t: key => key },
    '../components/modals/MigrationModal': 'Migration',
    '../utils/iosGlass': { getIOSBlurTint: () => 'systemThickMaterialLight' },
    '../components/modals/ImportScheduleModal': 'ImportSheet',
    '../components/ui/AppBlur': 'Blur',
    '../components/ui/BlymLoader': 'Loader',
    '../components/AdBanner/AdBanner': 'Banner',
    '../context/BottomSheetPresentationContext': { useBottomSheetPresentation: () => ({ hasPresentedSheets: false }) },
    '../context/AttachmentImagePreviewContext': { useAttachmentImagePreview: () => ({ isImagePreviewOpen: false }) },
    '../context/KeyBindingsContext': { KeyBindingsProvider: ({ children }) => children },
    '../context/OwnerSessionContext': { OwnerSessionProvider: ({ children }) => children },
    '../pages/SyncConflict/SyncConflictScreen': 'Conflicts',
    '../pages/Schedule/components/SchedulePickerSheet': 'Picker',
    '../pages/Onboarding/OnboardingWizard': { default: 'Wizard' },
    '../navigation/TabNavigator': { default: 'Tabs' },
  }).default;
}

test('startup waits for the actual initial screen and releases recovery even without a layout', async t => {
  let sync = 'syncing', ready, retries = 0, tree;
  let state = { user: { uid: 'owner' }, schedules: [], isLoading: true, lang: 'uk' };
  const Layout = loadMainLayout(() => state, () => sync, () => { retries++; });
  const onStartupReady = value => { ready = value; };
  const render = () => React.createElement(Layout, { guest: false, onStartupReady });
  await act(async () => { tree = create(render()); });
  t.after(async () => act(async () => tree.unmount()));
  assert.equal(ready, false);
  assert.equal(tree.root.findAllByType('Loader').length, 0);
  state = { ...state, isLoading: false };
  await act(async () => tree.update(render()));
  await act(async () => tree.root.findByType('Tabs').props.onLayout());
  assert.equal(ready, false);
  sync = 'synced';
  await act(async () => tree.update(render()));
  assert.equal(ready, false, 'a previous tab layout cannot reveal an unpainted wizard');
  await act(async () => tree.root.findByType('Wizard').props.onLayout());
  assert.equal(ready, true);
  assert.equal(tree.root.findAllByType('Overlay').length, 0);

  ready = false;
  state = { ...state, error: 'storage unavailable' };
  await act(async () => tree.update(React.createElement(Layout, { key: 'retry', onStartupReady })));
  assert.equal(ready, true);
  assert.equal(tree.root.findByType('Overlay').props.accessibilityLabel, 'main_layout.fatal_title');
  await act(async () => tree.root.findByType('Button').props.onPress());
  assert.equal(retries, 1);
});

test('the loader smiles while the finished wait fades out, not before', async t => {
  let state = { user: { uid: 'owner' }, schedules: [], isLoading: true, lang: 'uk' }, finish, tree;
  const Layout = loadMainLayout(() => state, undefined, undefined, callback => { finish = callback; });
  await act(async () => { tree = create(React.createElement(Layout, { guest: false })); });
  t.after(() => act(async () => tree.unmount()));
  const loaders = () => tree.root.findAllByType('Loader');
  assert.equal(loaders()[0].props.done, false);
  const schedule = { id: 'own' };
  state = { ...state, schedules: [schedule], schedule, isLoading: false };
  await act(async () => tree.update(React.createElement(Layout, { guest: false })));
  await act(async () => tree.root.findByType('Tabs').props.onLayout());
  assert.equal(loaders()[0].props.done, true);
  await act(async () => finish({ finished: true }));
  assert.equal(loaders().length, 0);
});

test('main layout renders a loaded schedule and retains the manual onboarding import', async t => {
  const item = { id: 'existing' };
  let state = { user: { uid: 'owner', emailVerified: true }, schedule: item, schedules: [item], isLoading: false, lang: 'uk' };
  const Layout = loadMainLayout(() => state);
  let tree;
  const render = () => React.createElement(Layout, { guest: false });
  await act(async () => { tree = create(render()); });
  t.after(async () => act(async () => tree.unmount()));
  const noticeKeys = () => tree.root.findByType('PremiumNotice').parent.props.children
    .filter(child => ['PremiumNotice', 'AssistantNotice'].includes(child?.type)).map(child => child.key);
  const before = noticeKeys();
  assert.equal(new Set(before).size, 2);
  state = { ...state, user: { ...state.user, uid: 'next' } };
  await act(async () => tree.update(render()));
  assert.ok(noticeKeys().every(key => !before.includes(key)));
  await act(async () => tree.root.findByType('Tabs').props.onLayout());
  assert.equal(tree.root.findByType('Banner').props.visible, true);
  state = { ...state, schedule: null, schedules: [] };
  await act(async () => tree.update(render()));
  await act(async () => tree.root.findByType('Wizard').props.onImportSchedule());
  assert.equal(tree.root.findByType('ImportSheet').props.visible, true);
  state = { ...state, schedule: item, schedules: [item] };
  await act(async () => tree.update(render()));
  assert.equal(tree.root.findByType('Banner').props.visible, false);
  await act(async () => tree.root.findByType('ImportSheet').props.onClose());
  assert.equal(tree.root.findByType('ImportSheet').props.visible, false);
  assert.equal(tree.root.findByType('Banner').props.visible, true);
});

test('shared schedules remain registered for signed-out visitors without entering guest mode', async t => {
  const env = await mountRoot(t);
  await act(async () => env.emit(null));
  const names = env.tree.root.findAllByType('screen').map(node => node.props.name);
  assert.ok(names.includes('SharedSchedule'));
  assert.ok(names.includes('Auth'));
  assert.equal(env.tree.root.findAllByType('ads-provider').length, 0);
  assert.equal(names.includes('MainLayout'), false);
  assert.equal(env.tree.root.findByType('schedule-provider').props.guest, false);
});

for (const guest of [false, true]) {
  test(`a restored ${guest ? 'guest' : 'account'} opens the main layout without requiring a new acceptance receipt`, async t => {
    let reads = 0;
    const env = await mountRoot(t, { renderMainLayout: true,
      readGuest: async () => guest ? { schedules: [{ id: 'existing' }] } : null,
      readAcceptance: async () => { reads++; throw new Error('receipt storage unavailable'); } });
    await act(async () => env.emit(guest ? null : env.user('existing-user')));
    assert.equal(env.tree.root.findByType('ads-provider').findAllByType('private-layout').length, 1);
    assert.equal(reads, 0);
    assert.equal(env.tree.root.findByType('schedule-provider').props.guest, guest);
  });
}

test('Android offers sign-in after restore and respects a guest choice made on this installation', async t => {
  for (const acceptedAt of [null, 4000, 6000]) {
    const env = await mountRoot(t, {
      platform: 'android',
      readGuest: async () => ({ schedules: [{ id: 'restored' }] }),
      readAcceptance: async (scope, since) => scope === 'guest' && acceptedAt >= since,
    });
    await act(async () => env.emit(null));
    assert.equal(env.tree.root.findByType('schedule-provider').props.guest, acceptedAt === 6000);
    assert.equal(env.tree.root.findAllByProps({ name: 'Auth' }).length > 0, acceptedAt !== 6000);
  }
});

test('authentication continuation provides an explicit initial route on web as well as native', async t => {
  const env = await mountRoot(t, { initialURL: 'https://app.planitflow.com/auth', pending: { code: 'SHARED123', stage: 'auth' },
    resolveImportUrl: (url, intent, scope) => scope ? `planit://share/${intent.code}` : url });
  await act(async () => env.emit(null));
  assert.equal(env.tree.root.findByType('navigation').props.initialState, undefined);
  await act(async () => env.emit(env.user('one')));
  const state = env.tree.root.findByType('navigation').props.initialState;
  assert.equal(state.routes[0].name, 'SharedSchedule');
  assert.equal(state.routes[0].params.code, 'SHARED123');
});

test('an explicitly chosen guest import survives a restart before its first schedule was written', async t => {
  const env = await mountRoot(t, { pending: { code: 'SHARED123', stage: 'ready', scope: 'guest' },
    resolveImportUrl: (url, intent, scope) => scope === 'guest' ? `planit://share/${intent.code}` : url });
  await act(async () => env.emit(null));
  assert.equal(env.tree.root.findByType('schedule-provider').props.guest, true);
  assert.equal(env.tree.root.findByType('navigation').props.initialState.routes[0].name, 'SharedSchedule');
});

test('leaving guest mode after joining from a shared link opens sign-in instead of replaying the link', async t => {
  const shareUrl = 'https://app.planitflow.com/share/SHARED123';
  const env = await mountRoot(t, { renderMainLayout: true, initialURL: shareUrl,
    readGuest: async () => ({ schedules: [{ id: 'shared-copy' }] }) });
  await act(async () => env.emit(null));
  const launchNavigation = env.tree.root.findByType('navigation');
  assert.equal(await launchNavigation.props.linking.getInitialURL(), shareUrl);
  await act(async () => launchNavigation.props.onReady());

  // Settings signs out before leaving guest mode, which emits a signed-out user again.
  await act(async () => {
    await env.emit(null);
    env.tree.root.findByType('private-layout').props.onExitGuest();
  });
  await act(async () => env.emit(null));

  assert.equal(env.tree.root.findByType('schedule-provider').props.guest, false);
  const names = env.tree.root.findAllByType('screen').map(node => node.props.name);
  assert.ok(names.includes('Auth'));
  assert.equal(names.includes('MainLayout'), false);
  assert.equal(env.tree.root.findAllByType('ads-provider').length, 0);
  const navigation = env.tree.root.findByType('navigation');
  assert.equal(navigation.props.initialState, undefined);
  assert.equal(await navigation.props.linking.getInitialURL(), null);
});

test('a guest share intent keeps its schedule through sign-in and clears when sharing closes', async t => {
  const env = await mountRoot(t, { renderMainLayout: true, readGuest: async () => ({ schedules: [{ id: 'guest-schedule' }] }) });
  await act(async () => env.emit(null));
  const sharedSchedule = { id: 'guest-schedule', name: 'Guest draft', subjects: [], schedule: [] };
  await act(async () => env.tree.root.findByType('private-layout').props.onExitGuest({ shareSchedule: sharedSchedule }));
  assert.equal(env.tree.root.findAllByType('private-layout').length, 0);
  await act(async () => env.emit(env.user('signed-in')));
  assert.equal(env.tree.root.findByType('private-layout').props.pendingShareSchedule, sharedSchedule);
  await act(async () => env.tree.root.findByType('private-layout').props.onClosePendingShare());
  assert.equal(env.tree.root.findByType('private-layout').props.pendingShareSchedule, null);
});

test('an unfinished guest share belongs only to the first signed-in account', async t => {
  const schedule = { id: 'guest-schedule' };
  const env = await mountRoot(t, { renderMainLayout: true, readGuest: async () => ({ schedules: [schedule] }) });
  const layout = () => env.tree.root.findByType('private-layout').props;
  await act(async () => env.emit(null));
  await act(async () => layout().onExitGuest({ shareSchedule: schedule }));
  await act(async () => env.emit(env.user('first')));
  await act(async () => env.emit(env.user('first')));
  assert.equal(layout().pendingShareSchedule, schedule);
  await act(async () => env.emit(env.user('second')));
  assert.equal(layout().pendingShareSchedule, null);
});

test('mobile web defers the auth iframe but keeps Firebase redirect handling and session stores', t => {
  // The Node entry point omits the browser resolver. Exercise the installed SDK's browser implementation.
  const manifest = require.resolve('@firebase/auth/package.json');
  const sdk = require(path.resolve(path.dirname(manifest), require(manifest).exports['.'].browser.require));
  t.mock.getter(global, 'navigator', () => ({ userAgent: 'Mozilla/5.0 (iPhone) Mobile Safari/604.1' }));
  const browser = new sdk.browserPopupRedirectResolver();
  assert.equal(browser._shouldInitProactively, true);
  let options;
  const setPersistence = t.mock.fn(async () => {});
  global.window = {};
  global.document = {};
  t.after(() => { delete global.window; delete global.document; });
  load('src/config/firebase.js', {
    'react-native': { Platform: { OS: 'web' } },
    '@react-native-async-storage/async-storage': {},
    'firebase/app': { initializeApp: () => ({}) },
    'firebase/firestore': { initializeFirestore() {}, memoryLocalCache() {} },
    'firebase/storage': { getStorage() {} },
    'firebase/auth': { ...sdk, initializeAuth: (_app, deps) => { options = deps; return { setPersistence }; } },
  });
  const resolver = new options.popupRedirectResolver();
  assert.equal(resolver._shouldInitProactively, false);
  assert.ok(resolver instanceof sdk.browserPopupRedirectResolver);
  assert.equal(resolver._completeRedirectFn, browser._completeRedirectFn);
  assert.deepEqual(options.persistence, [sdk.indexedDBLocalPersistence, sdk.browserLocalPersistence, sdk.browserSessionPersistence]);
  assert.deepEqual(setPersistence.mock.calls[0].arguments, [sdk.browserLocalPersistence]);
});

test('startup keeps the splash until session restoration, navigation and the themed layout are ready', async t => {
  const frames = [];
  t.mock.method(global, 'requestAnimationFrame', callback => { frames.push(callback); return frames.length; });
  t.mock.method(global, 'cancelAnimationFrame', () => {});
  const reading = gate();
  let hides = 0;
  const env = await mountRoot(t, {
    readGuest: () => reading.promise,
    hideSplash: async () => { hides++; },
  });
  let restoring;
  await act(async () => { restoring = env.emit(null); });
  const startup = env.tree.root.findByProps({ accessibilityRole: 'progressbar' });
  assert.equal(startup.props.style[1].backgroundColor, '#F2F4F7');
  assert.equal(env.tree.root.findAllByType('Logo').length, 1);
  assert.equal(hides, 0);

  await act(async () => { reading.resolve(null); await restoring; });
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(hides, 0);

  await act(async () => env.tree.root.findByType('navigation').props.onReady());
  assert.equal(hides, 0, 'navigation readiness alone cannot expose an unpainted surface');
  assert.equal(env.tree.root.findAllByType('Logo').length, 1, 'the startup surface covers the first native screen while it lays out');
  await env.layout();
  assert.equal(env.tree.root.findAllByType('Logo').length, 1);
  assert.equal(hides, 0, 'the themed frame is committed before dismissing the native splash');
  await act(async () => frames.shift()());
  assert.equal(env.tree.root.findAllByType('Logo').length, 0);
  assert.equal(hides, 1);
});

for (const platform of ['android', 'ios', 'web']) {
  test(`${platform} keeps one launch logo through theme restoration and reveals the main screen once`, async t => {
    const frames = [];
    t.mock.method(global, 'requestAnimationFrame', callback => { frames.push(callback); return frames.length; });
    t.mock.method(global, 'cancelAnimationFrame', () => {});
    let isDark = true, hides = 0, finish, nativeOptions;
    const env = await mountRoot(t, {
      platform, route: 'MainLayout', renderMainLayout: true, prefsReady: false, reduceMotion: false,
      systemTheme: () => ({ isDark, colors: { backgroundColor: isDark ? '#121214' : '#F2F4F7' } }),
      hideSplash: async () => { hides++; },
      setSplashOptions: value => { nativeOptions = value; },
      fade: (callback, config) => {
        assert.equal(config.useNativeDriver, platform !== 'web');
        assert.equal(config.toValue, 0);
        assert.ok(config.duration > 0);
        assert.equal(config.duration, platform === 'web' ? 120 : 240);
        finish = callback;
      },
    });
    const logo = env.tree.root.findByType('Logo');
    await act(async () => logo.props.onLoad());
    await act(async () => env.emit(env.user('existing')));
    isDark = false;
    await env.updateScheduleState({ isDevicePrefsReady: true });
    await env.layout();
    assert.equal(frames.length, 0);
    await act(async () => env.tree.root.findByType('navigation').props.onReady());
    await act(async () => frames.shift()());
    assert.equal(hides, 1);
    assert.deepEqual(nativeOptions, { fade: false, duration: 0 });
    assert.equal(finish, undefined, 'the schedule is still loading');
    assert.equal(env.tree.root.findByType('Logo'), logo);
    assert.equal(logo.props.source, 'dark-logo');
    assert.equal(env.tree.root.findByType('StartupOverlay').props.style[1].backgroundColor, '#121214');
    await act(async () => env.tree.root.findByType('private-layout').props.onStartupReady(true));
    assert.equal(env.tree.root.findByType('Logo'), logo);
    await act(async () => finish({ finished: true }));
    assert.equal(env.tree.root.findAllByType('Logo').length, 0);
    assert.equal(hides, 1);
  });
}

test('a shared link opens without waiting for the main schedule or a missing logo', async t => {
  let options;
  const env = await mountRoot(t, { route: 'SharedSchedule', setSplashOptions: value => { options = value; } });
  await act(async () => env.emit(env.user('existing')));
  await act(async () => env.tree.root.findByType('navigation').props.onReady());
  await env.layout();
  assert.deepEqual(options, { fade: false, duration: 0 });
  assert.equal(env.tree.root.findAllByType('Logo').length, 0);
});

test('saved theme and language are restored before mounting any navigation screen', async t => {
  const env = await mountRoot(t, { prefsReady: false });
  await act(async () => env.emit(null));
  assert.equal(env.tree.root.findAllByType('navigation').length, 0);
  assert.equal(env.tree.root.findAllByType('Logo').length, 1);
  await env.updateScheduleState({ isDevicePrefsReady: true, isLangLoading: true });
  assert.equal(env.tree.root.findAllByType('navigation').length, 0);
  await env.updateScheduleState({ isLangLoading: false });
  assert.equal(env.tree.root.findAllByType('navigation').length, 1);
});

test('a delayed guest read cannot replace a newly authenticated session', async t => {
  const reading = gate();
  const env = await mountRoot(t, { readGuest: () => reading.promise });
  let restoring;
  await act(async () => { restoring = env.emit(null); });
  await act(async () => env.emit(env.user('account')));
  await act(async () => { reading.resolve({ global: {}, schedules: [] }); await restoring; });
  const provider = env.tree.root.findByType('schedule-provider');
  assert.equal(provider.props.user.uid, 'account');
  assert.equal(provider.props.guest, false);
});

test('leaving an authenticated session clears its widget and local notifications', async t => {
  const clears = [];
  const env = await mountRoot(t, {
    clearWidget: async () => { clears.push('widget'); },
    clearNotifications: async () => { clears.push('notifications'); },
  });
  await act(async () => env.emit(null));
  assert.deepEqual(clears, []);
  await act(async () => env.emit(env.user('owner')));
  await act(async () => env.emit(null));
  assert.deepEqual(clears, ['notifications', 'widget']);
});

test('direct switches clear notifications even if the next account is unverified', async t => {
  const events = [];
  const env = await mountRoot(t, {
    register: async uid => events.push(uid),
    clearNotifications: async ({ unregisterPush }) => events.push(unregisterPush ? 'unregister' : 'clear'),
    clearImport: async () => events.push('clear-import'),
  });
  await act(async () => env.emit(env.user('first')));
  await act(async () => env.emit(env.user('second')));
  await act(async () => env.emit({ uid: 'unverified', emailVerified: false }));
  await act(async () => env.emit(null));
  assert.deepEqual(events, ['first', 'clear', 'second', 'unregister', 'clear-import']);
});

test('a pending switch hides the previous schedule and ignores a late token failure after switching back', async t => {
  const token = gate();
  const env = await mountRoot(t, { platform: 'web' });
  const first = env.user('first');
  await act(async () => env.emit(first));
  let switching;
  await act(async () => {
    switching = env.emit({ ...env.user('second'), getIdTokenResult: () => token.promise });
  });
  assert.equal(env.tree.root.findAllByType('schedule-provider').length, 0);
  assert.equal(env.tree.root.findAllByType('StartupOverlay').length, 1);
  await act(async () => env.emit(first));
  await act(async () => { token.reject(new Error('offline')); await switching; });
  assert.equal(env.tree.root.findByType('schedule-provider').props.user, first);
  assert.deepEqual(env.listeners.filter(listener => !listener.disposed).map(listener => listener.uid), ['first']);
});

test('sign-out during a pending account switch releases startup even if the old token arrives later', async t => {
  const events = [];
  const env = await mountRoot(t, {
    clearNotifications: async ({ unregisterPush }) => events.push(unregisterPush ? 'unregister' : 'clear'),
    clearImport: async () => events.push('clear-import'),
  });
  const token = gate();
  let refreshes = 0;
  await act(async () => env.emit(env.user('first')));
  let switching;
  await act(async () => {
    switching = env.emit({
      ...env.user('second'), getIdTokenResult: () => token.promise, getIdToken: async () => { refreshes++; },
    });
  });
  await act(async () => env.emit(null));
  assert.equal(env.tree.root.findByType('schedule-provider').props.user, null);
  await act(async () => { token.resolve({ claims: { email_verified: false } }); await switching; });
  assert.equal(env.tree.root.findByType('schedule-provider').props.user, null);
  assert.deepEqual(events, ['clear', 'unregister', 'clear-import']);
  assert.equal(refreshes, 0);
});

for (const emailVerified of [true, false]) {
  test(`a ${emailVerified ? 'verified' : 'unverified'} startup does not restore sign-in after sign-out`, async t => {
    let restores = 0;
    const env = await mountRoot(t, {
      restoreSignIn: async () => { restores++; return false; },
      readGuest: async () => ({ schedules: [{ id: 'local' }] }),
    });
    await act(async () => env.emit({ ...env.user('owner'), emailVerified }));
    await act(async () => env.emit(null));
    await act(async () => env.emit(null));

    assert.equal(restores, 0);
    assert.equal(env.tree.root.findByType('schedule-provider').props.guest, false);
  });
}

test('a just-verified email refreshes the stale ID token before the session starts', async t => {
  const events = [];
  const env = await mountRoot(t, { register: async uid => { events.push(`register:${uid}`); } });
  await act(async () => env.emit({
    uid: 'owner',
    emailVerified: true,
    getIdTokenResult: async () => ({ claims: { email_verified: false } }),
    getIdToken: async force => { events.push(`refresh:${force}`); return 'fresh-token'; },
  }));
  assert.deepEqual(events, ['refresh:true', 'register:owner']);
  assert.equal(env.tree.root.findByType('schedule-provider').props.user.uid, 'owner');
});

test('verified sessions keep a restore key that is cleared when the session ends', async t => {
  const events = [];
  const env = await mountRoot(t, {
    syncRestore: async user => events.push(`sync:${user.uid}`),
    clearRestore: async () => events.push('clear'),
  });
  await act(async () => env.emit({ uid: 'unverified', emailVerified: false }));
  await act(async () => env.emit(null));
  assert.deepEqual(events, []);
  await act(async () => env.emit(env.user('owner')));
  await act(async () => env.emit(null));
  assert.deepEqual(events, ['sync:owner', 'clear']);
});

test('diagnostic sharing follows the verified session through token refreshes, delayed switches and sign-out', async t => {
  const { getDiagnosticEntries, recordLog } = require('../src/utils/appLog.js');
  const env = await mountRoot(t, { readGuest: async () => ({ schedules: [] }) });
  const first = env.user('first');
  const checking = gate();
  await act(async () => env.emit(null));
  recordLog('warn', 'Guest');
  await act(async () => env.emit({ ...first, emailVerified: false }));
  recordLog('error', 'Unverified');
  assert.deepEqual(getDiagnosticEntries('first'), []);
  await act(async () => env.emit(first));
  recordLog('error', 'First');
  await act(async () => env.emit(first));
  await act(async () => env.emit(env.user('first')));
  assert.deepEqual(getDiagnosticEntries('first').map(entry => entry.message), ['First']);

  let switching;
  await act(async () => {
    switching = env.emit({ ...env.user('second'), getIdTokenResult: () => checking.promise });
    assert.deepEqual(getDiagnosticEntries('first'), []);
  });
  recordLog('warn', 'Switching');
  await act(async () => {
    checking.resolve({ claims: { email_verified: true } });
    await switching;
  });
  recordLog('error', 'Second');
  assert.deepEqual(getDiagnosticEntries('second').map(entry => entry.message), ['Second']);
  await act(async () => env.emit(null));
  recordLog('warn', 'Signed out');
  await act(async () => env.emit(env.user('second')));
  assert.deepEqual(getDiagnosticEntries('second'), []);
  recordLog('error', 'New session');
  await act(async () => env.tree.unmount());
  assert.deepEqual(getDiagnosticEntries('second'), []);
});

test('account switches clear the previous restore key and crash identity, including an unverified replacement', async t => {
  const credentials = [], identities = [];
  const env = await mountRoot(t, {
    platform: 'android',
    syncRestore: async user => credentials.push(user.uid),
    clearRestore: async () => credentials.push('clear'),
    setCrashlyticsUser: uid => identities.push(uid),
  });
  const first = env.user('first');
  await act(async () => env.emit(first));
  await act(async () => env.emit(first));
  await act(async () => env.emit(env.user('first')));
  assert.deepEqual(credentials, ['first', 'first']);
  await act(async () => env.emit(env.user('second')));
  await act(async () => env.emit({ uid: 'unverified', emailVerified: false }));
  assert.equal(identities.at(-1), '');
  await act(async () => env.emit(null));
  assert.deepEqual(credentials, ['first', 'first', 'clear', 'second', 'clear']);
});

test('a transferred restore key signs in before the signed-out startup is shown', async t => {
  const restoring = gate();
  let guestReads = 0;
  const env = await mountRoot(t, {
    restoreSignIn: () => restoring.promise,
    readGuest: async () => { guestReads++; return { schedules: [] }; },
  });
  let startup;
  await act(async () => { startup = env.emit(null); });
  assert.equal(env.tree.root.findAllByType('schedule-provider').length, 0);
  await act(async () => { restoring.resolve(true); await startup; });
  assert.equal(guestReads, 0);
  assert.equal(env.tree.root.findAllByType('schedule-provider').length, 0);

  await act(async () => env.emit(env.user('restored')));
  assert.equal(env.tree.root.findByType('schedule-provider').props.user.uid, 'restored');
});

test('a pending Android restore loses ownership when a new session starts', async t => {
  const restoring = gate();
  let isCurrent;
  const env = await mountRoot(t, {
    platform: 'android',
    restoreSignIn: current => { isCurrent = current; return restoring.promise; },
  });
  let startup;
  await act(async () => { startup = env.emit(null); });
  assert.equal(isCurrent(), true);
  await act(async () => env.emit(env.user('new')));
  assert.equal(isCurrent(), false);
  await act(async () => { restoring.resolve(false); await startup; });
  assert.equal(env.tree.root.findByType('schedule-provider').props.user.uid, 'new');
});

test('a failed restore falls back to the normal signed-out startup', async t => {
  const env = await mountRoot(t, {
    restoreSignIn: async () => { throw new Error('offline'); },
    readGuest: async () => ({ schedules: [{ id: 'local' }] }),
  });
  t.mock.method(console, 'error', () => {});
  await act(async () => env.emit(null));
  assert.equal(env.tree.root.findByType('schedule-provider').props.guest, true);
});

test('a registered installation retries the widget push subscription after account startup', async t => {
  const events = [];
  const env = await mountRoot(t, {
    register: async () => events.push('registered'),
    syncWidget: async () => events.push('widget'),
  });
  await act(async () => env.emit(env.user('owner')));
  assert.deepEqual(events, ['registered', 'widget']);
});

test('startup proceeds while device registration is pending and revocation clears local notifications', async t => {
  const registration = gate();
  let clears = 0;
  const env = await mountRoot(t, {
    register: () => registration.promise,
    clearNotifications: async () => { clears++; },
  });

  let registering;
  await act(async () => { registering = env.emit(env.user('owner')); });
  assert.equal(env.tree.root.findByType('schedule-provider').props.user.uid, 'owner');
  assert.equal(env.listeners.length, 1);
  await act(async () => {
    registration.reject(Object.assign(new Error('Revoked'), { code: 'device/revoked' }));
    await registering;
  });
  assert.deepEqual(env.signouts, ['owner']);
  await act(async () => env.emit(null));
  assert.equal(clears, 1);
  assert.equal(env.tree.root.findByType('schedule-provider').props.user, null);
});

test('replacing the Firebase user for the same uid replaces the listener, while refreshing a token keeps it', async t => {
  const env = await mountRoot(t);
  const first = env.user('owner');
  await act(async () => env.emit(first));
  await act(async () => env.emit(first));
  assert.equal(env.listeners.length, 1);
  await act(async () => env.emit(env.user('owner')));
  assert.equal(env.listeners.length, 2);
  assert.equal(env.listeners[0].disposed, true);
  env.listeners[0].callback();
  assert.deepEqual(env.signouts, []);
  env.listeners[1].callback();
  assert.deepEqual(env.signouts, ['owner']);
});

test('a restored sign-in sends a notification without reactivating a revoked device', async t => {
  const calls = [];
  const env = await mountRoot(t, {
    manualLogin: true,
    register: async (_uid, options) => calls.push([options.createLoginNotification, options.allowReactivation]),
  });
  await act(async () => env.emit({
    ...env.user('owner'),
    getIdTokenResult: async () => ({ claims: { email_verified: true, firebase: { sign_in_provider: 'custom' }, restoreAuthTime: 123 } }),
  }));
  await act(async () => env.emit(env.user('owner')));
  assert.deepEqual(calls, [[true, false], [true, true]]);
});

test('a transient listener setup failure retries before registration', async t => {
  const events = [];
  const env = await mountRoot(t, {
    listen: async () => {
      events.push('listen');
      if (events.length === 1) throw new Error('Storage busy');
      return () => {};
    },
    register: async () => events.push('register'),
  });
  await act(async () => env.emit(env.user('owner')));
  assert.deepEqual(events, ['listen', 'listen', 'register']);
  assert.deepEqual(env.signouts, []);
});

test('persistent listener setup errors cannot leave a session unmonitored', async t => {
  let attempts = 0;
  t.mock.method(console, 'error', () => {});
  const env = await mountRoot(t, { listen: async () => { attempts++; throw new Error('Storage unavailable'); } });
  await act(async () => env.emit(env.user('owner')));
  assert.equal(attempts, 2);
  assert.deepEqual(env.signouts, ['owner']);
});

test('device registration finishing after unmount cannot attach listeners', async t => {
  const registration = gate();
  const env = await mountRoot(t, { manualLogin: true, register: () => registration.promise });
  let registering;
  await act(async () => { registering = env.emit(env.user('account')); });
  await act(async () => env.tree.unmount());
  await act(async () => { registration.resolve(); await registering; });
  assert.equal(env.listeners.length, 0);
});

test('late listener setup from the same account is disposed after a token refresh', async t => {
  const firstListener = gate();
  let calls = 0, firstDisposed = false, secondDisposed = false;
  const env = await mountRoot(t, { listen: async () => {
    calls++;
    if (calls === 1) return firstListener.promise;
    return () => { secondDisposed = true; };
  } });
  let first;
  await act(async () => { first = env.emit(env.user('account')); });
  await act(async () => env.emit(env.user('account')));
  await act(async () => { firstListener.resolve(() => { firstDisposed = true; }); await first; });
  assert.equal(firstDisposed, true);
  assert.equal(secondDisposed, false);
  await act(async () => env.tree.unmount());
  assert.equal(secondDisposed, true);
});

test('revocation from an old registration cannot sign out a different account', async t => {
  const registration = gate();
  let clears = 0;
  const env = await mountRoot(t, {
    register: uid => uid === 'old' ? registration.promise : Promise.resolve(),
    clearNotifications: async () => { clears++; },
  });
  let first;
  await act(async () => { first = env.emit(env.user('old')); });
  await act(async () => env.emit(env.user('new')));
  await act(async () => { registration.reject(Object.assign(new Error('Revoked'), { code: 'device/revoked' })); await first; });
  assert.deepEqual(env.signouts, []);
  assert.equal(clears, 1, 'switching accounts clears the old local feed once');
  assert.equal(env.tree.root.findByType('schedule-provider').props.user.uid, 'new');
});

test('an in-flight email check cannot end a new session and transient offline errors keep the current one', async t => {
  const callbacks = [];
  let intervalCallback, signouts = 0;
  t.mock.method(global, 'setInterval', callback => { intervalCallback = callback; return 1; });
  t.mock.method(global, 'clearInterval', () => {});
  const reading = gate();
  const user = { uid: 'old', email: 'target@example.com', reload: () => reading.promise };
  const auth = { currentUser: user };
  const service = load('src/utils/deviceService.js', {
    'firebase/firestore': { doc: () => ({}), onSnapshot: (_ref, options, callback) => {
      callbacks.push(typeof options === 'function' ? options : callback);
      return () => {};
    } },
    '../config/firebase': { db: {}, auth },
    '@react-native-async-storage/async-storage': { getItem: async () => 'installation-12345678' },
    'expo-device': {}, 'react-native': { Platform: { OS: 'ios' } }, 'expo-crypto': {},
    'firebase/auth': { signOut: async () => { signouts++; } },
    '../services/notificationService': {}, './notificationPreferences': {}, './i18n': {}, './storage': {},
  });
  const unsubscribe = await service.listenForDeviceRemoval('old', () => { signouts++; });
  callbacks[1]({ exists: () => true, data: () => ({ pendingEmail: 'target@example.com' }) });
  const checking = intervalCallback();
  auth.currentUser = { uid: 'new' };
  reading.resolve();
  await checking;
  assert.equal(signouts, 0);
  callbacks[0]({ exists: () => true, data: () => ({ status: 'revoked' }) });
  assert.equal(signouts, 0);
  auth.currentUser = user;
  user.reload = async () => { throw Object.assign(new Error('Offline'), { code: 'auth/network-request-failed' }); };
  await intervalCallback();
  assert.equal(signouts, 0);
  unsubscribe();
});

test('the account cutoff ends only the affected online session, including a restored session', async () => {
  const listeners = new Map();
  let claims = { auth_time: 101 };
  let removals = 0;
  const user = { uid: 'owner', getIdTokenResult: async () => ({ claims }) };
  const auth = { currentUser: user };
  const service = load('src/utils/deviceService.js', {
    'firebase/firestore': {
      doc: (_db, ...path) => path.join('/'),
      onSnapshot: (ref, options, callback) => {
        listeners.set(ref, typeof options === 'function' ? options : callback);
        return () => listeners.delete(ref);
      },
    },
    '../config/firebase': { db: {}, auth },
    '@react-native-async-storage/async-storage': { getItem: async () => 'installation-12345678' },
    'expo-device': {}, 'react-native': { Platform: { OS: 'ios' } }, 'expo-crypto': {},
    'firebase/auth': {},
    '../services/notificationService': {}, './notificationPreferences': {}, './i18n': {}, './storage': {},
  });
  const changes = [];
  const unsubscribe = await service.listenForDeviceRemoval('owner', () => { removals++; },
    (revision, restrictedUntil, quotaRevision) => changes.push({ revision, restrictedUntil, quotaRevision }));
  const notice = listeners.get('account_security/owner');
  const snapshot = (metadata = {}) => ({ metadata, data: () => ({
    minAuthTime: 101, accessRevision: 5, restrictedUntil: 200, quotaRevision: 7,
  }) });
  await notice(snapshot());
  claims = { auth_time: 100 };
  await notice(snapshot({ fromCache: true }));
  await notice(snapshot({ hasPendingWrites: true }));
  assert.equal(removals, 0);
  assert.deepEqual(changes, [{ revision: 5, restrictedUntil: 200, quotaRevision: 7 }]);
  await notice(snapshot());
  claims = { auth_time: 103, restoreAuthTime: 100 };
  await notice(snapshot());
  assert.equal(removals, 2);
  claims = { auth_time: 103, firebase: { sign_in_provider: 'custom' }, restoreAuthTime: 101 };
  await notice(snapshot());
  assert.equal(removals, 2);
  delete claims.restoreAuthTime;
  await notice({ metadata: {}, data: () => undefined });
  assert.equal(removals, 3);

  const reading = gate();
  user.getIdTokenResult = () => reading.promise;
  const pending = notice(snapshot());
  auth.currentUser = { uid: 'owner' };
  reading.resolve({ claims });
  await pending;
  assert.equal(removals, 3);
  const count = changes.length;
  await notice(snapshot());
  assert.equal(changes.length, count);
  unsubscribe();
  assert.equal(listeners.size, 0);
});
