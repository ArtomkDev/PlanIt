const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');
const { getSettingsBackdropTab, getSettingsRouteTitleKey, isSettingsDialog } = require('../src/layouts/SettingsPresentationContext.js');

global.IS_REACT_ACT_ENVIRONMENT = true;

test('settings sections share one title key for their header and the browser tab', () => {
  assert.equal(getSettingsRouteTitleKey('Theme'), 'settings.menu.themes.title');
  assert.equal(getSettingsRouteTitleKey('AccountSettings'), 'settings.menu.account_settings.title');
});

test('the settings layer uses its own names and groups language and navigation under General', () => {
  assert.equal(getSettingsRouteTitleKey('ScheduleSwitcher'), 'settings.menu.global_schedule.title');
  assert.equal(getSettingsRouteTitleKey('ScheduleSwitcher', true), 'settings.layer.schedules');
  assert.equal(getSettingsRouteTitleKey('Navigation'), 'settings.menu.navigation.title');
  assert.equal(getSettingsRouteTitleKey('Language'), 'settings.menu.language.title');
  assert.equal(getSettingsRouteTitleKey('Navigation', true), 'settings.layer.general');
  assert.equal(getSettingsRouteTitleKey('Language', true), 'settings.layer.general');
  assert.equal(getSettingsRouteTitleKey('Theme', true), 'settings.layer.appearance');
});

test('screens without a section title have no key', () => {
  assert.equal(getSettingsRouteTitleKey('AboutApp'), null);
  assert.equal(getSettingsRouteTitleKey(undefined), null);
});

test('settings open as a dialog from the expanded class and sit on the tab they were opened from', () => {
  assert.equal(isSettingsDialog(true, 'medium'), false);
  assert.equal(isSettingsDialog(true, 'expanded'), true);
  assert.equal(isSettingsDialog(true, 'xlarge'), true);
  assert.equal(isSettingsDialog(false, 'xlarge'), false, 'phones keep the full-screen settings');
  const routes = [{ key: 's', name: 'ScheduleTab' }, { key: 't', name: 'TasksTab' }, { key: 'x', name: 'SettingsTab' }];
  const history = keys => keys.map(key => ({ type: 'route', key }));
  assert.equal(getSettingsBackdropTab({ routes, history: history(['s', 't', 'x']) }), 'TasksTab');
  assert.equal(getSettingsBackdropTab({ routes, history: history(['t', 's', 'x']) }), 'ScheduleTab');
  assert.equal(getSettingsBackdropTab({ routes, history: history(['x']) }), 'ScheduleTab', 'a direct link falls back to the schedule');
});

test('Root builds NavigationContainer documentTitle from live ScheduleProvider language', async (t) => {
  const filename = path.resolve(__dirname, '../src/Root.jsx');
  const compiled = babel.transformFileSync(filename, {
    configFile: false, babelrc: false,
    plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
  }).code;
  const loadPlain = (relative) => {
    const file = path.resolve(__dirname, '..', relative);
    const mod = new Module(file, module);
    mod.filename = file;
    mod.paths = Module._nodeModulePaths(path.dirname(file));
    mod._compile(babel.transformFileSync(file, {
      configFile: false, babelrc: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
    }).code, file);
    return mod.exports;
  };
  const en = loadPlain('src/locales/en.js');
  const uk = loadPlain('src/locales/uk.js');
  const i18nFile = path.resolve(__dirname, '../src/utils/i18n.js');
  const i18nMod = new Module(i18nFile, module);
  i18nMod.filename = i18nFile;
  i18nMod.require = (req) => req === '../locales/en.js' ? en : req === '../locales/uk.js' ? uk : require(req);
  i18nMod._compile(babel.transformFileSync(i18nFile, {
    configFile: false, babelrc: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code, i18nFile);
  const { t: translate } = i18nMod.exports;

  let providerLang = 'en';
  let placement = 'sidebar';
  const listeners = new Set();
  const capturedTitleProps = [];
  const NavigationContainer = React.forwardRef((props, _ref) => {
    capturedTitleProps.push(props.documentTitle);
    return React.createElement('NavContainer', props);
  });
  const mocks = {
    'react-native-gesture-handler': { GestureHandlerRootView: 'GestureRoot' },
    react: React,
    'react-native': { Platform: { OS: 'web' }, View: 'View' },
    '@react-navigation/native': { NavigationContainer, DarkTheme: { colors: {} }, DefaultTheme: { colors: {} }, getStateFromPath: () => undefined },
    '@react-navigation/native-stack': { createNativeStackNavigator: () => ({ Navigator: 'Stack', Screen: 'Screen' }) },
    'firebase/auth': { onIdTokenChanged: (_auth, cb) => { cb(null); return () => {}; }, signOut: async () => {} },
    'expo-splash-screen': { preventAutoHideAsync: async () => {}, hideAsync: async () => {} },
    'expo-status-bar': { StatusBar: 'StatusBar' },
    './context/BottomSheetPresentationContext': { BottomSheetPresentationProvider: ({ children }) => children },
    './context/AppDialogContext': { AppDialogProvider: ({ children }) => children },
    'react-native-safe-area-context': { SafeAreaProvider: ({ children }) => children },
    'expo-linking': { createURL: () => 'planit://', getInitialURL: async () => null, addEventListener: () => ({ remove() {} }) },
    './config/firebase': { auth: {} },
    './utils/analytics/analytics': { trackScreenView() {} },
    './utils/analytics/crashlytics': { setCrashlyticsUser() {}, initGlobalErrorHandling() {} },
    './utils/appLog': { setDiagnosticAccount() {} },
    './context/ScheduleProvider': {
      ScheduleProvider: ({ children }) => children,
      useScheduleData: () => ({
        isDevicePrefsReady: true,
        isLangLoading: false,
        lang: React.useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn); }, () => providerLang),
      }),
    },
    './context/EditorProvider': { EditorProvider: ({ children }) => children },
    './context/AttachmentImagePreviewContext': { AttachmentImagePreviewProvider: ({ children }) => children },
    './utils/deviceService': { registerDevice: async () => {}, listenForDeviceRemoval: async () => () => {} },
    './utils/authFlags': { consumeManualLogin: () => false, setManualLogin() {} },
    // Startup language stays frozen in English just like RootApp's mount-only useAppLanguage().
    './hooks/useAppLanguage': { __esModule: true, default: () => ({ lang: 'en', isLangLoading: false }) },
    './context/AdsContext': { AdsProvider: ({ children }) => children },
    './hooks/useNetworkStatus': () => true,
    './hooks/useNavigationPlacement': () => placement,
    './pages/Settings/AccountAccessContext': { AccountAccessProvider: ({ children }) => children },
    './components/privacy/CookieConsentBanner': 'CookieBanner',
    './components/ui/WebThemeStyles': 'WebThemeStyles',
    './components/ui/NativeThemeStyles': 'NativeThemeStyles',
    './hooks/useAppTheme': { __esModule: true, default: () => ({ colorScheme: 'dark', colors: {} }) },
    './hooks/useSystemThemeColors': { __esModule: true, default: () => ({ colors: {} }) },
    './components/ui/StartupScreen': 'StartupScreen',
    './utils/i18n': { t: translate },
    './auth/accountEmailService': { createPasswordResetNavigationUrl: url => url },
    './auth/authServices': { resolveWebAuthRedirectOnce: async () => null },
    './utils/storage': { getLocalSchedule: async () => null },
    './services/attachmentService': { releaseAttachmentObjectUrls() {} },
    './services/localAccountDataService': { resumePendingAccountDeletions: async () => {} },
    './config/website.cjs': { WEBSITE_URL: 'https://planitflow.com', WEB_APP_URL: 'https://app.planitflow.com' },
    './navigation/mainLayoutLinking': {},
    './layouts/SettingsPresentationContext': { getSettingsRouteTitleKey },
    './widgets/widgetService': { clearWidgetScheduleData: async () => {}, syncWidgetPushSubscription() {} },
    './services/shareService': { readSharedScheduleImport: async () => null, clearSharedScheduleImport: async () => {}, resolveSharedScheduleImportUrl: url => url },
    './services/legalAcceptanceService': { claimEntryLegalAcceptance: async () => {}, hasLegalAcceptance: async () => false },
    './services/restoreCredentialService': { clearRestoreCredential: async () => {}, restoreSignIn: async () => false, syncRestoreCredential: async () => {} },
    './services/notificationService': { getLaunchNotificationUrl: () => null, subscribeToNotificationUrls: () => () => {} },
  };
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.require = (name) => { assert.ok(name in mocks, `Unexpected Root dep: ${name}`); return mocks[name]; };
  loaded._compile(compiled, filename);
  const RootApp = loaded.exports.default;

  let tree;
  await act(async () => { tree = create(React.createElement(RootApp)); });
  await act(async () => { await new Promise(resolve => setImmediate(resolve)); });
  t.after(async () => act(async () => tree.unmount()));

  assert.ok(capturedTitleProps.length > 0);
  const format = (routeName) => capturedTitleProps.at(-1).formatter({}, { name: routeName });
  assert.equal(format('Auth'), 'Sign in · PlanIt');
  assert.equal(format('ScheduleTab'), 'Schedule · PlanIt');
  assert.equal(format('TasksTab'), 'Tasks · PlanIt');
  assert.equal(format('Theme'), 'Appearance · PlanIt');
  assert.equal(format('Language'), 'General · PlanIt');

  await act(async () => {
    providerLang = 'uk';
    listeners.forEach(fn => fn());
  });
  assert.equal(format('Auth'), `${translate('settings.layer.sign_in', 'uk')} · PlanIt`);
  assert.equal(format('ScheduleTab'), `${translate('common.schedule', 'uk')} · PlanIt`);
  assert.equal(format('TasksTab'), `${translate('common.tasks', 'uk')} · PlanIt`);
  assert.equal(format('Theme'), `${translate('settings.layer.appearance', 'uk')} · PlanIt`);
  placement = 'bottom';
  await act(async () => tree.update(React.createElement(RootApp)));
  assert.equal(format('Language'), `${translate('settings.menu.language.title', 'uk')} · PlanIt`);
});
