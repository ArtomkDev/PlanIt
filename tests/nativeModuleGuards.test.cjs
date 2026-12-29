const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');

function loadFirebaseModule(service, api, build, storage, platform = 'native') {
  const filename = path.resolve(__dirname, '../src/utils/analytics/' + service + '.' + platform + '.js');
  const transformed = babel.transformFileSync(filename).code;
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = mod.require.bind(mod);
  mod.require = name => {
    if (name === 'expo-constants') return { default: { executionEnvironment: 'standalone', expoConfig: { extra: { build } } }, ExecutionEnvironment: { StoreClient: 'storeClient' }, __esModule: true };
    if (name === '@react-native-firebase/' + service) return api;
    if (name === '@react-native-async-storage/async-storage') return storage;
    return originalRequire(name);
  };
  mod._compile(transformed, filename);
  return mod.exports;
}

function loadCrashlytics(build, client) {
  return loadFirebaseModule('crashlytics', {
    getCrashlytics: () => client,
    setAttribute: async (instance, ...args) => instance.setAttribute(...args),
    setAttributes: (instance, attributes) => instance.setAttributes(attributes),
    recordError: (instance, error) => instance.recordError(error),
  }, build);
}

function loadAnalytics(saved, overrides = {}) {
  const events = [];
  const calls = [];
  const client = {};
  const storage = {
    getItem: async () => saved,
    setItem: async (key, value) => { saved = value; },
    removeItem: async () => { saved = null; },
    ...overrides.storage,
  };
  const analytics = loadFirebaseModule('analytics', {
    getAnalytics: () => client,
    logEvent: (...args) => events.push(args),
    setConsent: async (_, options) => calls.push(options),
    setAnalyticsCollectionEnabled: async (_, value) => calls.push(value),
    ...overrides.api,
  }, undefined, storage);
  return { analytics, preference: analytics.mobileAnalytics, events, calls, client, saved: () => saved };
}

const flush = () => new Promise(resolve => setImmediate(resolve));

test('Analytics defaults are off before JavaScript starts on iOS and Android', () => {
  const native = require('../firebase.json')['react-native'];
  for (const key of ['analytics_auto_collection_enabled', 'analytics_default_allow_analytics_storage',
    'analytics_default_allow_ad_storage', 'analytics_default_allow_ad_user_data',
    'analytics_default_allow_ad_personalization_signals', 'google_analytics_automatic_screen_reporting_enabled',
    'google_analytics_adid_collection_enabled', 'analytics_idfv_collection_enabled']) {
    assert.equal(native[key], false, key);
  }
});

test('native Analytics drops events until opt-in and immediately stops on withdrawal', async () => {
  const { analytics, preference, events, client, calls, saved } = loadAnalytics(null);
  await analytics.trackScreenView('BeforeConsent');
  await flush();
  assert.equal(preference.getStatus(), 'off');
  assert.ok(!calls.includes(true));
  await analytics.trackEvent('declined');
  const states = [];
  const unsubscribe = preference.subscribe(() => states.push(preference.getStatus()));
  const enable = preference.setEnabled(true);
  await analytics.trackEvent('during_save');
  await enable;
  assert.equal(saved(), 'granted');
  assert.deepEqual(calls.slice(-2), [
    { analytics_storage: true, ad_storage: false, ad_user_data: false, ad_personalization: false }, true,
  ]);
  await analytics.trackScreenView('Schedule');
  await analytics.trackEvent('schedule_open', { source: 'widget' });
  const disable = preference.setEnabled(false);
  await analytics.trackScreenView('DuringWithdrawal');
  await disable;
  unsubscribe();
  await analytics.trackEvent('after_withdrawal');
  assert.deepEqual(states, ['saving', 'on', 'saving', 'off']);
  assert.equal(saved(), null);
  assert.equal(calls.at(-2), false);
  assert.equal(calls.at(-1).analytics_storage, false);
  assert.deepEqual(events, [
    [client, 'screen_view', { screen_name: 'Schedule', screen_class: 'Schedule' }],
    [client, 'schedule_open', { source: 'widget' }],
  ]);
});

test('native Analytics restores only an explicit grant and blocks unreadable preferences', async () => {
  const restored = loadAnalytics('granted');
  const invalid = loadAnalytics('true');
  const failed = loadAnalytics('granted', { storage: { getItem: async () => { throw Error('offline'); } } });
  await flush();
  assert.equal(restored.preference.getStatus(), 'on');
  assert.deepEqual(restored.calls.slice(-1), [true]);
  for (const entry of [failed, invalid]) {
    assert.equal(entry.preference.getStatus(), 'off');
    assert.ok(!entry.calls.includes(true));
    await entry.analytics.trackScreenView('Blocked');
    assert.equal(entry.events.length, 0);
  }
});

test('failed grants roll back and a failed withdrawal allows only a retry', async () => {
  let rejectDisable = false;
  const denied = loadAnalytics(null, { storage: { setItem: async () => { throw Error('disk'); } } });
  const sdk = loadAnalytics(null, { api: {
    setAnalyticsCollectionEnabled: async (_, enabled) => { if (enabled) throw Error('SDK'); },
  } });
  const retry = loadAnalytics('granted', { storage: {
    removeItem: async () => { if (rejectDisable) throw Error('disk'); },
  } });
  await flush();
  for (const entry of [denied, sdk]) {
    await assert.rejects(entry.preference.setEnabled(true));
    assert.equal(entry.saved(), null);
    assert.equal(entry.preference.getStatus(), 'off');
    assert.equal(entry.calls.findLast(call => typeof call === 'object').analytics_storage, false);
  }
  rejectDisable = true;
  await assert.rejects(retry.preference.setEnabled(false));
  assert.equal(retry.preference.getStatus(), 'error');
  await retry.preference.setEnabled(true);
  await retry.analytics.trackEvent('blocked');
  assert.equal(retry.events.length, 0);
  assert.equal(retry.calls.at(-2), false);
  rejectDisable = false;
  await retry.preference.setEnabled(false);
  assert.equal(retry.preference.getStatus(), 'off');
});

test('global errors and rejections stay in diagnostics even without a Crashlytics client', t => {
  const { getLogEntries } = require('../src/utils/appLog.js');
  const start = getLogEntries().length;
  for (const key of ['ErrorUtils', 'HermesInternal', '__DEV__', 'window']) {
    const original = Object.getOwnPropertyDescriptor(global, key);
    t.after(() => {
      if (original) Object.defineProperty(global, key, original);
      else delete global[key];
    });
  }
  const previous = t.mock.fn();
  let handle, tracker;
  global.__DEV__ = false;
  global.ErrorUtils = { getGlobalHandler: () => previous, setGlobalHandler: handler => { handle = handler; } };
  global.HermesInternal = { hasPromise: () => true, enablePromiseRejectionTracker: options => { tracker = options; } };
  const native = loadCrashlytics(undefined, null);
  native.initGlobalErrorHandling();
  const error = Object.assign(new Error('native'), { code: 'failed' });
  handle(error, false);
  assert.deepEqual(previous.mock.calls[0].arguments, [error, false]);
  tracker.onUnhandled(1, new Error('native async'));

  const listeners = {};
  global.window = { addEventListener(name, handler) { assert.ok(!listeners[name]); listeners[name] = handler; } };
  const web = loadFirebaseModule('crashlytics', null, null, null, 'web');
  web.initGlobalErrorHandling();
  web.initGlobalErrorHandling();
  listeners.error({ message: 'web' });
  listeners.unhandledrejection({ reason: new Error('web async') });
  assert.deepEqual(getLogEntries().slice(start).map(({ level, message }) => [level, message]), [
    ['error', 'unhandled_js_error Error: native {code: failed}'],
    ['error', 'unhandled_rejection Error: native async'],
    ['error', 'unhandled_js_error web'],
    ['error', 'unhandled_rejection Error: web async'],
  ]);
});

test('Crashlytics startup skips invalid metadata and isolates native failures', async t => {
  const previous = global.ErrorUtils;
  t.after(() => {
    if (previous === undefined) delete global.ErrorUtils;
    else global.ErrorUtils = previous;
  });
  const handlers = [];
  global.ErrorUtils = { getGlobalHandler() {}, setGlobalHandler: handler => handlers.push(handler) };
  const writes = [];
  for (const build of [{ number: 30005, commit: {} }, { number: 383, commit: 'abc1234' }, { number: {}, commit: [] }]) {
    const api = loadCrashlytics(build, { setAttributes: attributes => writes.push(attributes) });
    api.initGlobalErrorHandling();
    api.initGlobalErrorHandling();
  }
  assert.deepEqual(writes, [{ build_number: '30005' }, { build_number: '383', commit: 'abc1234' }]);
  for (const setAttributes of [() => { throw new Error('unavailable'); }, async () => { throw new Error('rejected'); }]) {
    loadCrashlytics({ number: 383 }, { setAttributes }).initGlobalErrorHandling();
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(handlers.length, 5);
});

test('Crashlytics keeps console errors local and retains redacted stack frames for reported errors', () => {
  const reported = [];
  const api = loadCrashlytics(undefined, { setAttribute() {}, recordError: error => reported.push(error) });
  const originalConsoleError = console.error;
  try {
    api.initGlobalErrorHandling();
    assert.equal(console.error, originalConsoleError);
  } finally {
    console.error = originalConsoleError;
  }
  const error = new Error('Failed for person@example.com');
  error.stack = 'Error: Failed for person@example.com\n    at saveLesson (index.bundle:12:34)\n    at press (index.bundle:56:78)';
  api.logCrashlyticsError(error, 'save');
  assert.equal(reported.length, 1);
  assert.match(reported[0].stack, /at saveLesson \(index.bundle:12:34\)\n/);
  assert.doesNotMatch(reported[0].stack, /person@example.com/);
  assert.doesNotMatch(reported[0].message, /person@example.com/);
});

const notificationServicePath = path.resolve(
  __dirname,
  '../src/services/notificationService.js',
);
const navigationMetricsPath = path.resolve(
  __dirname,
  '../src/navigation/navigationMetrics.js',
);

const tabNavigatorPath = path.resolve(
  __dirname,
  '../src/navigation/TabNavigator.jsx',
);
const scheduleScreenPath = path.resolve(
  __dirname,
  '../src/pages/Schedule/Schedule.jsx',
);
const notificationPanelPath = path.resolve(
  __dirname,
  '../src/pages/Schedule/components/NotificationInboxPanel.jsx',
);
const notificationHeaderPath = path.resolve(
  __dirname,
  '../src/pages/Schedule/components/Header.jsx',
);
const notificationWeekStripPath = path.resolve(
  __dirname,
  '../src/pages/Schedule/components/WeekStrip.jsx',
);
const appBlurPath = path.resolve(
  __dirname,
  '../src/components/ui/AppBlur.jsx',
);
const tasksScreenPath = path.resolve(
  __dirname,
  '../src/pages/Tasks/Tasks.jsx',
);
const rootAppPath = path.resolve(
  __dirname,
  '../src/Root.jsx',
);
const attachmentPreviewContextPath = path.resolve(
  __dirname,
  '../src/context/AttachmentImagePreviewContext.jsx',
);
const attachmentPreviewPath = path.resolve(
  __dirname,
  '../src/components/attachments/AttachmentImagePreview.jsx',
);
const stagedAttachmentImagePath = path.resolve(
  __dirname,
  '../src/components/attachments/StagedAttachmentImage.jsx',
);
const bottomSheetPath = path.resolve(
  __dirname,
  '../src/components/ui/BottomSheet.jsx',
);
const attachmentPreviewCallSitePaths = [
  '../src/components/attachments/AttachmentManager.jsx',
  '../src/pages/Schedule/components/LessonViewer.jsx',
  '../src/pages/Settings/components/FileLibraryScreen.jsx',
  '../src/pages/Tasks/Tasks.jsx',
].map((relativePath) => path.resolve(__dirname, relativePath));
const loadNotificationService = ({ isExpoGo = true } = {}) => {
  let notificationsModuleLoads = 0;
  const notificationHandlers = [];
  const source = fs.readFileSync(notificationServicePath, 'utf8');
  const transformed = babel.transformSync(source, {
    filename: notificationServicePath,
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code;
  const testModule = new Module(notificationServicePath, module);
  testModule.filename = notificationServicePath;
  testModule.paths = Module._nodeModulePaths(path.dirname(notificationServicePath));

  const asyncStorage = {
    getItem: async () => null,
    multiRemove: async () => {},
    removeItem: async () => {},
    setItem: async () => {},
  };
  const notificationsModule = {
    IosAuthorizationStatus: {
      AUTHORIZED: 2,
      PROVISIONAL: 3,
    },
    SchedulableTriggerInputTypes: { DATE: 'date' },
    setNotificationHandler: (handler) => {
      notificationHandlers.push(handler);
    },
  };
  const mocks = new Map([
    ['react-native', { Platform: { OS: 'ios' } }],
    ['@react-native-async-storage/async-storage', {
      __esModule: true,
      default: asyncStorage,
    }],
    ['expo-constants', { __esModule: true, default: {} }],
    ['expo', { isRunningInExpoGo: () => isExpoGo }],
    ['firebase/firestore', {}],
    ['../config/firebase', { db: {}, auth: { currentUser: { uid: 'current', emailVerified: true } } }],
    ['../utils/i18n', { t: (key) => key }],
    ['../utils/scheduleTime', { ...require('../src/utils/scheduleTime.js'), buildLessonOccurrences: () => [] }],
    ['../utils/reminderSettings', {
      normalizeScheduleReminder: () => ({ enabled: false }),
      normalizeSubjectReminder: () => null,
    }],
    ['../config/notificationTypes', {
      NOTIFICATION_TYPES: { LESSON_REMINDER: 'lesson_reminder', DAILY_SUMMARY: 'daily_summary', ACCOUNT_LOGIN: 'account_login', SCHEDULE_ACCESS: 'schedule_access' },
      NOTIFICATION_TYPE_CONFIG: {},
      LOCAL_NOTIFICATION_TYPES: ['lesson_reminder', 'daily_summary'],
      DAILY_SUMMARY_DAYS: { TODAY: 'today', TOMORROW: 'tomorrow' },
    }],
    ['../utils/notificationPreferences', {
      isNotificationTypeEnabled: () => true, getDailySummarySettings: () => ({ time: '20:00', day: 'tomorrow' }),
      getHybridSettings: () => ({ enabled: false }), getNotificationSchedules: schedule => [schedule],
    }],
    ['../utils/scheduleDisplay', {}],
    ['./lessonReminder', {}],
  ]);

  const originalRequire = testModule.require.bind(testModule);
  testModule.require = function mockedRequire(request) {
    if (request === 'expo-notifications') {
      notificationsModuleLoads += 1;
      if (isExpoGo) {
        throw new Error('expo-notifications must not load in Expo Go');
      }
      return notificationsModule;
    }
    if (mocks.has(request)) return mocks.get(request);
    return originalRequire(request);
  };

  testModule._compile(transformed, notificationServicePath);
  return {
    getNotificationsModuleLoads: () => notificationsModuleLoads,
    notificationHandlers,
    service: testModule.exports,
    source,
  };
};

const loadNavigationMetrics = ({ isExpoGo = true, osVersion = '26.0' } = {}) => {
  const source = fs.readFileSync(navigationMetricsPath, 'utf8');
  const transformed = babel.transformSync(source, {
    filename: navigationMetricsPath,
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code;
  const testModule = new Module(navigationMetricsPath, module);
  testModule.filename = navigationMetricsPath;
  testModule.paths = Module._nodeModulePaths(path.dirname(navigationMetricsPath));

  const mocks = new Map([
    ['../config/scheduleRecognition', { taskAssistantEnabled: false }],
    ['react-native', { Platform: { OS: 'ios', Version: osVersion } }],
    ['expo-constants', {
      __esModule: true,
      default: { executionEnvironment: isExpoGo ? 'storeClient' : 'standalone' },
      ExecutionEnvironment: { StoreClient: 'storeClient' },
    }],
  ]);

  const originalRequire = testModule.require.bind(testModule);
  testModule.require = function mockedRequire(request) {
    if (mocks.has(request)) return mocks.get(request);
    return originalRequire(request);
  };

  testModule._compile(transformed, navigationMetricsPath);
  return testModule.exports;
};

test('does not evaluate expo-notifications while running in Expo Go', async () => {
  const {
    getNotificationsModuleLoads,
    service,
    source,
  } = loadNotificationService();

  assert.doesNotMatch(source, /import\s+.*expo-notifications/);
  assert.equal(getNotificationsModuleLoads(), 0);
  assert.equal(await service.getCurrentDevicePushRegistration(), null);

  assert.deepEqual(await service.getNotificationPermission(), { status: 'unsupported', canAskAgain: false });
  assert.equal((await service.reconcileScheduleNotifications({ id: 'schedule' })).status, 'unsupported_expo_go');
  assert.equal(service.getLaunchNotificationUrl(), null);
  assert.equal(getNotificationsModuleLoads(), 0);
});

test('keeps native notifications enabled in development and standalone builds', () => {
  const {
    getNotificationsModuleLoads,
    notificationHandlers,
  } = loadNotificationService({ isExpoGo: false });

  assert.equal(getNotificationsModuleLoads(), 1);
  assert.equal(notificationHandlers.length, 1);
});

test('widget invalidations stay silent while ordinary notifications retain their presentation', async () => {
  const { notificationHandlers } = loadNotificationService({ isExpoGo: false });
  const handle = notificationHandlers[0].handleNotification;
  const silent = await handle({ request: { content: { data: { type: 'widget_schedule_changed' } } } });
  assert.deepEqual(await handle({ request: { content: { data: { type: 'schedule_sync' } } } }), silent);
  assert.equal(silent.shouldShowBanner, false);
  assert.equal(silent.shouldShowList, false);
  assert.equal(silent.shouldPlaySound, false);
  for (const data of [
    { type: 'account_login_sync', userId: 'current' },
    { type: 'schedule_access_sync', userId: 'current' },
    { type: 'schedule_access', userId: 'previous' },
    { type: 'account_login', userId: 'previous' },
    { type: 'account_login' },
  ]) {
    assert.deepEqual(await handle({ request: { content: { data } } }), silent);
  }
  const visible = await handle({ request: { content: { data: { type: 'account_login', userId: 'current' } } } });
  assert.equal(visible.shouldShowBanner, true);
  assert.equal(visible.shouldPlaySound, true);
  assert.deepEqual(await handle({ request: { content: { data: { type: 'lesson_reminder' } } } }), visible);
});
test('falls back from Liquid Glass navigation in Expo Go', () => {
  const metrics = loadNavigationMetrics({ isExpoGo: true, osVersion: '26.0' });

  assert.equal(metrics.isLiquidGlassNavigationSupported(), false);
  assert.equal(metrics.getDefaultNavigationStyle(), 'classic');
  assert.equal(metrics.resolveNavigationStyle('liquidGlass'), 'classic');
  assert.deepEqual(metrics.getAvailableNavigationStyleKeys(), ['classic', 'floating', 'dot']);
});

test('keeps Liquid Glass navigation available in standalone iOS 26 builds', () => {
  const metrics = loadNavigationMetrics({ isExpoGo: false, osVersion: '26.0' });

  assert.equal(metrics.isLiquidGlassNavigationSupported(), true);
  assert.equal(metrics.getDefaultNavigationStyle(), 'liquidGlass');
  assert.equal(metrics.resolveNavigationStyle('liquidGlass'), 'liquidGlass');
  assert.deepEqual(metrics.getAvailableNavigationStyleKeys(), ['classic', 'floating', 'dot', 'liquidGlass']);
});

test('provides safe area context above navigation and attachment modals', () => {
  const source = fs.readFileSync(rootAppPath, 'utf8');
  const safeAreaProviderIndex = source.indexOf('<SafeAreaProvider>');
  const navigationContainerIndex = source.indexOf('<ThemedNavigationContainer');
  const safeAreaProviderEndIndex = source.indexOf('</SafeAreaProvider>');

  assert.ok(
    source.includes('import { SafeAreaProvider } from "react-native-safe-area-context";'),
    'Root must import SafeAreaProvider',
  );
  assert.ok(safeAreaProviderIndex >= 0, 'SafeAreaProvider must be rendered');
  assert.ok(
    safeAreaProviderIndex < navigationContainerIndex,
    'SafeAreaProvider must wrap the navigation tree',
  );
  assert.ok(
    safeAreaProviderEndIndex > navigationContainerIndex,
    'SafeAreaProvider must remain mounted around modal descendants',
  );
});

test('hosts image previews above bottom sheets instead of nesting attachment modals', () => {
  const rootSource = fs.readFileSync(rootAppPath, 'utf8');
  const providerSource = fs.readFileSync(attachmentPreviewContextPath, 'utf8');
  const bottomSheetSource = fs.readFileSync(bottomSheetPath, 'utf8');
  const previewProviderIndex = rootSource.indexOf('<AttachmentImagePreviewProvider');
  const navigationContainerIndex = rootSource.indexOf('<ThemedNavigationContainer');
  const previewProviderEndIndex = rootSource.indexOf('</AttachmentImagePreviewProvider>');
  const providerChildrenIndex = providerSource.indexOf('{children}');
  const previewHostIndex = providerSource.search(/<AttachmentImagePreview\r?\n/);

  assert.match(rootSource, /import \{ AttachmentImagePreviewProvider \} from "\.\/context\/AttachmentImagePreviewContext";/);
  assert.ok(previewProviderIndex >= 0, 'attachment preview provider must be rendered');
  assert.ok(previewProviderIndex < navigationContainerIndex, 'attachment preview provider must wrap navigation');
  assert.ok(previewProviderEndIndex > navigationContainerIndex, 'attachment preview provider must remain mounted around navigation');
  assert.ok(providerChildrenIndex >= 0 && providerChildrenIndex < previewHostIndex, 'the shared preview host must render after app content');

  assert.match(bottomSheetSource, /const BOTTOM_SHEET_LAYER = 1000;/);
  assert.match(bottomSheetSource, /zIndex: BOTTOM_SHEET_LAYER/);
  assert.match(bottomSheetSource, /elevation: BOTTOM_SHEET_LAYER/);
  assert.doesNotMatch(bottomSheetSource, /zIndex:\s*10000|elevation:\s*10000/);

  attachmentPreviewCallSitePaths.forEach((sourcePath) => {
    const source = fs.readFileSync(sourcePath, 'utf8');
    assert.match(source, /useAttachmentImagePreview/);
    assert.doesNotMatch(source, /import AttachmentImagePreview/);
  });
});

test('uses the standard WebP decoder for iOS attachment images', () => {
  const packageJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf8'));
  const previewSource = fs.readFileSync(attachmentPreviewPath, 'utf8');
  const stagedSource = fs.readFileSync(stagedAttachmentImagePath, 'utf8');

  assert.match(packageJson.dependencies['expo-image'], /^~58\.0\./);
  assert.match(previewSource, /import \{ Image as ExpoImage \} from "expo-image";/);
  assert.match(previewSource, /IS_IOS[\s\S]*?<ExpoImage[\s\S]*?useAppleWebpCodec=\{false\}/);
  assert.match(stagedSource, /import \{ Image as ExpoImage \} from "expo-image";/);
  assert.match(stagedSource, /IS_IOS[\s\S]*?<ExpoImage[\s\S]*?useAppleWebpCodec=\{false\}/);
});

test('keeps notification movement and corner radius on the Reanimated UI thread', () => {
  const source = fs.readFileSync(tabNavigatorPath, 'utf8');

  assert.match(source, /from 'react-native-reanimated'/);
  assert.match(source, /useSharedValue\(0\)/);
  assert.match(source, /drawerProgress\.value\s*=\s*withTiming\(toValue/);
  assert.match(source, /drawerProgress\.value\s*=\s*nextProgress/);
  assert.match(source, /const progress = drawerProgress\.value;/);
  assert.match(source, /interpolate\(progress,\s*\[0,\s*1\],\s*\[0,\s*appShellTargetRadius\]\)/);
  assert.match(source, /\(progress > 0 \? displayCornerRadius : 0\)/);
  assert.match(source, /borderTopLeftRadius:\s*roundsTop \? radius : 0/);
  assert.match(source, /borderBottomLeftRadius:\s*radius/);
  assert.doesNotMatch(source, /APP_SHELL_OPEN_SCALE/);
  assert.match(source, /borderCurve:\s*'continuous'/);
  assert.doesNotMatch(source, /Animated\.timing\(drawerProgress/);
  assert.doesNotMatch(source, /drawerMotionProgress/);
  assert.doesNotMatch(source, /DRAWER_VISUAL_/);
});

test('keeps settled Reanimated values in the commit registry while JavaScript is busy', () => {
  // Settled values otherwise reach React through a delayed setState; any commit before it
  // restores mount-time styles, stacking pager days and hiding the week-strip highlight.
  const packageJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf8'));

  assert.equal(packageJson.reanimated.staticFeatureFlags.FORCE_REACT_RENDER_FOR_SETTLED_ANIMATIONS, false);
});

test('moves Android transforms and opacity without a shadow tree commit on every frame', () => {
  // Without it every pager frame clones, lays out and mounts the tree, which drops weak phones to ~20 fps.
  const packageJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf8'));

  assert.equal(packageJson.reanimated.staticFeatureFlags.ANDROID_SYNCHRONOUSLY_UPDATE_UI_PROPS, true);
});

test('does not shadow the runtime global in components with Reanimated worklets', () => {
  const workletSources = [
    tabNavigatorPath,
    scheduleScreenPath,
    notificationHeaderPath,
    notificationWeekStripPath,
    appBlurPath,
  ].map((sourcePath) => fs.readFileSync(sourcePath, 'utf8'));

  workletSources.forEach((source) => {
    assert.doesNotMatch(source, /\bglobal\s*[,}]/);
    assert.match(source, /global:\s*globalSettings/);
  });
});

test('keeps notifications transparent and underneath the moving app shell', () => {
  const navigatorSource = fs.readFileSync(tabNavigatorPath, 'utf8');
  const scheduleSource = fs.readFileSync(scheduleScreenPath, 'utf8');
  const notificationPanelSource = fs.readFileSync(notificationPanelPath, 'utf8');
  const appShellIndex = navigatorSource.indexOf('styles.appShellMotion');
  const notificationLayerIndex = navigatorSource.indexOf('styles.notificationLayer');

  assert.doesNotMatch(navigatorSource, /renderToHardwareTextureAndroid/);
  assert.doesNotMatch(navigatorSource, /shouldRasterizeIOS/);
  assert.doesNotMatch(navigatorSource, /opacity:\s*drawerOpacity/);
  assert.doesNotMatch(navigatorSource, /styles\.notificationUnderlay/);
  assert.doesNotMatch(navigatorSource, /styles\.notificationDrawerSurface/);
  assert.doesNotMatch(navigatorSource, /styles\.notificationDrawerClip/);
  assert.doesNotMatch(navigatorSource, /drawerBackgroundColor|drawerCardBackgroundColor/);
  assert.doesNotMatch(notificationPanelSource, /cardBackgroundColor|Animated\.createAnimatedComponent/);
  assert.match(navigatorSource, /drawerContentInset:\s*0/);
  assert.match(navigatorSource, /styles\.notificationLayer,\s*\{\s*width:\s*drawerWidth,\s*bottom:\s*Platform\.OS === 'ios' \? 0 : insets\.bottom\s*\}/);
  assert.match(navigatorSource, /NotificationInboxPanel backgroundColor="transparent"/);
  assert.doesNotMatch(navigatorSource, /notificationsMounted\s*&&\s*\(\s*<View[\s\S]*?styles\.notificationLayer/);
  assert.ok(notificationLayerIndex >= 0, 'the notification layer must be rendered');
  assert.ok(appShellIndex >= 0, 'the moving app shell must be rendered');
  assert.ok(notificationLayerIndex < appShellIndex, 'notifications must be rendered before and underneath the native app shell');
  assert.match(scheduleSource, /interpolateColor\([\s\S]*?\[themeColors\.backgroundColor,\s*themeColors\.backgroundColor2\]/);
});

test('matches Tasks colors exactly and only swaps colors on the main interface', () => {
  const tasksSource = fs.readFileSync(tasksScreenPath, 'utf8');
  const scheduleSource = fs.readFileSync(scheduleScreenPath, 'utf8');
  const headerSource = fs.readFileSync(notificationHeaderPath, 'utf8');
  const weekStripSource = fs.readFileSync(notificationWeekStripPath, 'utf8');
  const blurSource = fs.readFileSync(appBlurPath, 'utf8');
  const notificationPanelSource = fs.readFileSync(notificationPanelPath, 'utf8');

  for (const source of [tasksSource, scheduleSource]) {
    assert.match(source, /const hasBackground = React\.useContext\(StudyBackgroundContext\)/);
    assert.doesNotMatch(source, /<ThemeLandscape\b|<StudyBackdrop\b/);
  }
  assert.match(tasksSource, /styles\.container,\s*!hasBackground && \{\s*backgroundColor:\s*themeColors\.backgroundColor\s*\}/,
    'Tasks keeps the main background unless a shared photo or landscape shows through');
  assert.match(scheduleSource, /styles\.container,\s*!hasBackground && screenColorStyle/);
  assert.match(tasksSource, /backgroundColor:\s*themeColors\.backgroundColor2/);
  assert.match(scheduleSource, /\[themeColors\.backgroundColor,\s*themeColors\.backgroundColor2\]/);
  assert.match(headerSource, /\[themeColors\.backgroundColor2,\s*themeColors\.backgroundColor\]/);
  assert.match(weekStripSource, /\[themeColors\.backgroundColor2,\s*themeColors\.backgroundColor\]/);
  assert.match(blurSource, /interpolateColor/);
  assert.doesNotMatch(notificationPanelSource, /interpolateColor|drawerProgress/);
});

test('AppBlur on web applies backdropFilter and high overlay opacity across routes', () => {
  const React = require('react');
  const { act, create } = require('react-test-renderer');
  const babel = require('@babel/core');
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const compiled = babel.transformFileSync(appBlurPath, {
    configFile: false, babelrc: false,
    plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
  }).code;
  const themesFile = path.resolve(__dirname, '../src/config/themes.js');
  const themesMod = new Module(themesFile, module);
  themesMod.filename = themesFile;
  themesMod.paths = Module._nodeModulePaths(path.dirname(themesFile));
  themesMod._compile(babel.transformFileSync(themesFile, {
    configFile: false, babelrc: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code, themesFile);

  const mocks = {
    react: React,
    'react-native': { Platform: { OS: 'web' }, StyleSheet: { absoluteFill: { position: 'absolute' } }, useColorScheme: () => 'dark' },
    'react-native-reanimated': {
      __esModule: true,
      default: { View: 'AnimatedView' },
      interpolateColor: (_p, _r, colors) => colors[0],
      useAnimatedStyle: fn => fn(),
    },
    'expo-blur': { BlurView: 'BlurView' },
    '@react-navigation/native': { useNavigationState: selector => selector({ index: 0, routes: [{ name: 'SettingsOverview' }] }) },
    '../../context/ScheduleProvider': { useScheduleData: () => ({ global: { blur: true, theme: ['dark', 'blue'] } }) },
    '../../config/themes': themesMod.exports,
    '../../hooks/useReduceTransparencyPreference': { __esModule: true, default: () => false },
    '../../utils/iosGlass': { getIOSBlurTint: () => 'systemChromeMaterialDark' },
  };
  const loaded = new Module(appBlurPath, module);
  loaded.filename = appBlurPath;
  loaded.require = name => { assert.ok(name in mocks, name); return mocks[name]; };
  loaded._compile(compiled, appBlurPath);
  const AppBlur = loaded.exports.default;

  let tree;
  act(() => { tree = create(React.createElement(AppBlur, { intensity: 80 })); });
  const views = tree.root.findAllByType('AnimatedView');
  const outerStyle = Object.assign({}, ...views[0].props.style.flat(Infinity).filter(Boolean));
  const overlayStyle = Object.assign({}, ...views[1].props.style.flat(Infinity).filter(Boolean));
  assert.match(outerStyle.backdropFilter, /blur\(\d+(?:\.\d+)?px\)/);
  assert.equal(outerStyle.WebkitBackdropFilter, outerStyle.backdropFilter);
  assert.ok(overlayStyle.opacity >= 0.85, `expected readable dark web opacity, got ${overlayStyle.opacity}`);
  act(() => tree.unmount());
});
