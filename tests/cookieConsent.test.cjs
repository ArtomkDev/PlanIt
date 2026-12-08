const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');

const compileCommonJsModule = (filePath, loadMock) => {
  const source = fs.readFileSync(filePath, 'utf8');
  const transformed = babel.transformSync(source, {
    filename: filePath,
    plugins: [
      '@babel/plugin-transform-modules-commonjs',
      ...(filePath.endsWith('.jsx') ? ['@babel/plugin-transform-react-jsx'] : []),
    ],
  }).code;
  const testModule = new Module(filePath, module);
  testModule.filename = filePath;
  testModule.paths = Module._nodeModulePaths(path.dirname(filePath));

  const originalLoad = Module._load;
  Module._load = loadMock || originalLoad;
  try {
    testModule._compile(transformed, filePath);
    return testModule.exports;
  } finally {
    Module._load = originalLoad;
  }
};

const createBrowserMock = ({ useTimers = false } = {}) => {
  const storage = new Map();
  const listeners = new Map();
  const browserWindow = {
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
    },
    addEventListener: (name, listener) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(listener);
    },
    removeEventListener: (name, listener) => {
      listeners.get(name)?.delete(listener);
    },
    dispatchEvent: (event) => {
      listeners.get(event.type)?.forEach((listener) => listener(event));
      return true;
    },
    ...(useTimers
      ? {
          setTimeout,
          clearTimeout,
        }
      : {}),
  };

  return { browserWindow, storage };
};

test('stores a generic consent choice, publishes changes, and expires it', () => {
  const servicePath = path.resolve(
    __dirname,
    '../src/services/cookieConsentService.web.js',
  );
  const { browserWindow, storage } = createBrowserMock();
  const previousWindow = global.window;
  const previousCustomEvent = global.CustomEvent;
  global.window = browserWindow;
  global.CustomEvent = class CustomEvent {
    constructor(type, options = {}) {
      this.type = type;
      this.detail = options.detail;
    }
  };

  try {
    const service = compileCommonJsModule(servicePath);
    const observed = [];
    const unsubscribe = service.subscribeToCookieConsent((value) => {
      observed.push(value);
    });
    const consent = service.saveCookieConsent('denied');

    assert.equal(consent.analytics, 'denied');
    assert.equal(consent.version, 1);
    assert.ok(consent.expiresAt > consent.updatedAt);
    assert.deepEqual(service.readCookieConsent(), consent);
    assert.deepEqual(observed, [consent]);

    const stored = JSON.parse(storage.get('planit_cookie_consent_v1'));
    stored.analytics = 'granted';
    storage.set('planit_cookie_consent_v1', JSON.stringify(stored));
    browserWindow.dispatchEvent({
      type: 'storage',
      key: 'planit_cookie_consent_v1',
    });
    assert.equal(observed.at(-1).analytics, 'granted');

    stored.expiresAt = Date.now() - 1;
    storage.set('planit_cookie_consent_v1', JSON.stringify(stored));
    assert.equal(service.readCookieConsent(), null);
    assert.equal(storage.has('planit_cookie_consent_v1'), false);
    unsubscribe();
  } finally {
    global.window = previousWindow;
    global.CustomEvent = previousCustomEvent;
  }
});

test('expires a persisted choice during an open browser session', async () => {
  const servicePath = path.resolve(
    __dirname,
    '../src/services/cookieConsentService.web.js',
  );
  const { browserWindow, storage } = createBrowserMock({ useTimers: true });
  const previousWindow = global.window;
  const previousCustomEvent = global.CustomEvent;
  global.window = browserWindow;
  global.CustomEvent = class CustomEvent {
    constructor(type, options = {}) {
      this.type = type;
      this.detail = options.detail;
    }
  };

  try {
    const service = compileCommonJsModule(servicePath);
    const observed = [];
    const unsubscribe = service.subscribeToCookieConsent((value) => {
      observed.push(value);
    });
    const now = Date.now();
    storage.set('planit_cookie_consent_v1', JSON.stringify({
      version: 1,
      analytics: 'granted',
      updatedAt: now,
      expiresAt: now + 25,
    }));
    browserWindow.dispatchEvent({
      type: 'storage',
      key: 'planit_cookie_consent_v1',
    });

    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(storage.has('planit_cookie_consent_v1'), false);
    assert.equal(observed.at(-1), null);
    unsubscribe();
  } finally {
    global.window = previousWindow;
    global.CustomEvent = previousCustomEvent;
  }
});

test('does not initialize web Analytics before consent and disables it on withdrawal', async () => {
  const analyticsPath = path.resolve(
    __dirname,
    '../src/utils/analytics/analytics.web.js',
  );
  const calls = [];
  let consentListener = null;
  let resolveSupport;
  const support = new Promise(resolve => { resolveSupport = resolve; });
  const analyticsInstance = { name: 'analytics' };
  const firebaseAnalytics = {
    initializeAnalytics: (_app, options) => {
      calls.push(['initializeAnalytics', options]);
      return analyticsInstance;
    },
    isSupported: async () => {
      calls.push(['isSupported']);
      return support;
    },
    logEvent: (...args) => calls.push(['logEvent', ...args]),
    setAnalyticsCollectionEnabled: (...args) => {
      calls.push(['setAnalyticsCollectionEnabled', ...args]);
    },
    setConsent: (value) => calls.push(['setConsent', value]),
  };
  const consentService = {
    readCookieConsent: () => null,
    subscribeToCookieConsent: (listener) => {
      consentListener = listener;
      return () => {};
    },
  };
  const previousDocument = global.document;
  const previousLocation = global.location;
  global.document = { cookie: '' };
  global.location = { hostname: 'app.planitflow.com', href: 'https://app.planitflow.com/share/PRIVATECODE12345?source=chat' };

  const originalLoad = Module._load;
  const loadMock = function loadMock(request, parent, isMain) {
    if (request === 'firebase/analytics') return firebaseAnalytics;
    if (request === '../../config/firebase') return { app: {} };
    if (request === '../../services/cookieConsentService') {
      return consentService;
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    const analytics = compileCommonJsModule(analyticsPath, loadMock);
    assert.deepEqual(calls, []);

    analytics.trackScreenView('BeforeConsent');
    consentListener({ analytics: 'granted' });
    analytics.trackEvent('discard_after_withdrawal');
    consentListener({ analytics: 'denied' });
    consentListener({ analytics: 'granted' });
    analytics.trackScreenView('Schedule');
    analytics.trackEvent('opened_schedule', { source: 'navigation' });
    assert.deepEqual(calls, [['isSupported']]);
    resolveSupport(true);
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(calls[0][0], 'isSupported');
    assert.equal(calls[1][0], 'setConsent');
    assert.equal(calls[1][1].analytics_storage, 'granted');
    assert.equal(calls[1][1].ad_storage, 'denied');
    assert.equal(calls[2][0], 'initializeAnalytics');
    assert.deepEqual(calls[2][1].config, {
      send_page_view: false, page_location: 'https://app.planitflow.com', page_referrer: '',
    });
    assert.deepEqual(calls.filter(([name]) => name === 'logEvent'), [
      ['logEvent', analyticsInstance, 'screen_view', { firebase_screen: 'Schedule', firebase_screen_class: 'Schedule' }],
      ['logEvent', analyticsInstance, 'opened_schedule', { source: 'navigation' }],
    ]);

    analytics.trackScreenView('Settings');
    assert.equal(calls.at(-1)[0], 'logEvent');

    consentListener({ analytics: 'denied' });
    assert.ok(
      calls.some(
        ([name, _instance, enabled]) =>
          name === 'setAnalyticsCollectionEnabled' && enabled === false,
      ),
    );
    const logCount = calls.filter(([name]) => name === 'logEvent').length;
    analytics.trackScreenView('Account');
    assert.equal(
      calls.filter(([name]) => name === 'logEvent').length,
      logCount,
    );

    const enableCountBeforeRegrant = calls.filter(
      ([name, _instance, enabled]) =>
        name === 'setAnalyticsCollectionEnabled' && enabled === true,
    ).length;
    consentListener({ analytics: 'granted' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(
      calls.filter(
        ([name, _instance, enabled]) =>
          name === 'setAnalyticsCollectionEnabled' && enabled === true,
      ).length,
      enableCountBeforeRegrant + 1,
    );
    analytics.trackScreenView('Schedule');
    assert.equal(
      calls.filter(([name]) => name === 'logEvent').length,
      logCount + 1,
    );
  } finally {
    global.document = previousDocument;
    global.location = previousLocation;
  }
});

test('opens the cookie preference dialog from the web Settings menu', () => {
  const settingsSource = fs.readFileSync(
    path.resolve(__dirname, '../src/pages/Settings/useSettingsSections.jsx'),
    'utf8',
  );
  const aboutSource = fs.readFileSync(
    path.resolve(
      __dirname,
      '../src/pages/Settings/components/AboutApp.jsx',
    ),
    'utf8',
  );

  assert.match(settingsSource, /Platform\.OS === 'web'/);
  assert.match(settingsSource, /action: requestCookiePreferences/);
  assert.doesNotMatch(aboutSource, /requestCookiePreferences/);
});

const tokens = compileCommonJsModule(path.resolve(__dirname, '../src/config/uiTokens.js'));
const motion = compileCommonJsModule(path.resolve(__dirname, '../src/config/motion.js'));

// Mounts the web banner against the real consent service. The shared dialog parts are replaced by plain host
// elements so their props can be read; `presence.holdOpen` keeps the dialog mounted like an exit animation does.
async function mountBanner(context) {
  const React = require('react');
  const { act, create } = require('react-test-renderer');
  const { browserWindow } = createBrowserMock();
  browserWindow.CustomEvent = class CustomEvent {
    constructor(type, { detail } = {}) { Object.assign(this, { type, detail }); }
  };
  const previousWindow = global.window;
  const previousActEnvironment = global.IS_REACT_ACT_ENVIRONMENT;
  global.window = browserWindow;
  global.IS_REACT_ACT_ENVIRONMENT = true;
  let tree;
  context.after(async () => {
    if (tree) await act(async () => tree.unmount());
    global.window = previousWindow;
    global.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  });

  const service = compileCommonJsModule(path.resolve(__dirname, '../src/services/cookieConsentService.web.js'));
  const openedUrls = [];
  const presence = { holdOpen: false, calls: [] };
  const host = (name) => (props) => React.createElement(name, props);
  const mocks = {
    'react-native': {
      AccessibilityInfo: { isReduceMotionEnabled: async () => true },
      Animated: {
        Value: class { setValue() {} interpolate() { return 0; } },
        timing: () => ({ start() {}, stop() {} }),
        View: 'AnimatedView',
      },
      Linking: { openURL: (url) => openedUrls.push(url) },
      Modal: 'Modal',
      Pressable: ({ children, ...props }) => React.createElement('Pressable', props,
        typeof children === 'function' ? children({}) : children),
      StyleSheet: { create: (styles) => styles, absoluteFill: {}, hairlineWidth: 1 },
      Text: 'Text',
      View: 'View',
      useWindowDimensions: () => ({ width: 1280 }),
    },
    'phosphor-react-native': { ArrowRight: 'ArrowRight', Cookie: 'Cookie' },
    '../ui/AppButton': host('AppButton'),
    '../ui/CloseButton': host('CloseButton'),
    '../ui/DialogCard': {
      __esModule: true,
      default: host('DialogCard'),
      DialogScrim: host('Scrim'),
      getDialogMotionStyle: (progress, reduceMotion) => ({ motion: [progress, reduceMotion] }),
    },
    '../../config/motion': motion,
    '../../config/uiTokens': tokens,
    '../../hooks/usePresence': {
      __esModule: true,
      default: (shown, options) => {
        presence.calls.push(options);
        return { mounted: shown || presence.holdOpen, closing: !shown && presence.holdOpen, progress: 'progress' };
      },
    },
    '../../hooks/useReducedMotionPreference': { __esModule: true, default: () => true },
    '../../services/cookieConsentService': service,
    '../../utils/i18n': { t: (key) => key },
    '../../utils/legalDocumentLinks': { getLegalDocumentBrowserUrl: () => 'https://planitflow.com/cookies' },
  };
  const originalLoad = Module._load;
  const Banner = compileCommonJsModule(
    path.resolve(__dirname, '../src/components/privacy/CookieConsentBanner.web.jsx'),
    function (request, parent, isMain) {
      return mocks[request] ?? originalLoad.call(this, request, parent, isMain);
    },
  ).default;
  await act(async () => { tree = create(React.createElement(Banner)); });

  return {
    act, service, openedUrls, presence,
    get tree() { return tree; },
    rerender: () => act(async () => tree.update(React.createElement(Banner))),
    requestPreferences: () => act(async () => service.requestCookiePreferences()),
    modal: () => tree.root.findByType('Modal'),
    banner: () => tree.root.findByType('AnimatedView'),
    findChoice: (root, key) => root.findAllByType('AppButton').find((button) => button.props.label === key)
      ?? root.findAllByType('Pressable').find((button) =>
        button.findAllByType('Text').some((label) => label.props.children === key)),
    dismissByBackdrop: () => act(async () => tree.root.findByType('Scrim').props.onPress()),
  };
}

test('first visits show a banner and Settings opens a dismissible modal without writing consent', async (context) => {
  const view = await mountBanner(context);
  const { act, service, openedUrls, requestPreferences, modal, banner, findChoice, dismissByBackdrop } = view;
  const tree = { get root() { return view.tree.root; }, toJSON: () => view.tree.toJSON() };

  assert.equal(banner().props.accessibilityRole, 'alert');
  assert.equal(banner().findByProps({ accessibilityRole: 'header' }).props['aria-level'], 2);
  assert.equal(tree.root.findAllByType('Modal').length, 0);
  await requestPreferences();
  assert.equal(modal().props['aria-label'], 'cookie_consent.title');
  assert.equal(tree.root.findAllByType('AnimatedView').length, 0);
  await dismissByBackdrop();
  assert.equal(service.readCookieConsent(), null);
  await act(async () => findChoice(banner(), 'cookie_consent.reject').props.onPress());
  const previousConsent = service.readCookieConsent();
  assert.equal(previousConsent.analytics, 'denied');
  assert.equal(tree.toJSON(), null);

  await requestPreferences();
  for (const key of ['necessary_title', 'analytics_title', 'analytics_off']) {
    assert.ok(modal().findAllByType('Text').some((node) => node.props.children === `cookie_consent.${key}`));
  }
  await act(async () => findChoice(modal(), 'cookie_consent.read_policy').props.onPress());
  assert.deepEqual(openedUrls, ['https://planitflow.com/cookies']);
  await act(async () => modal().props.onRequestClose());
  assert.equal(tree.toJSON(), null);
  assert.deepEqual(service.readCookieConsent(), previousConsent);

  await requestPreferences();
  await dismissByBackdrop();
  assert.equal(tree.toJSON(), null);
  assert.deepEqual(service.readCookieConsent(), previousConsent);

  await requestPreferences();
  await act(async () => findChoice(modal(), 'cookie_consent.accept').props.onPress());
  assert.equal(tree.toJSON(), null);
  assert.equal(service.readCookieConsent().analytics, 'granted');
});

test('both consent choices are the same shared secondary button and the preferences dialog uses the shared surface', async (context) => {
  const view = await mountBanner(context);
  const { act, service, presence, requestPreferences, banner, modal, findChoice, dismissByBackdrop } = view;
  const choices = () => ['cookie_consent.reject', 'cookie_consent.accept'].map((key) => findChoice(view.tree.root, key));

  const [reject, accept] = choices();
  assert.equal(reject.type, 'AppButton');
  const { onPress: rejectPress, label: rejectLabel, ...rejectRest } = reject.props;
  const { onPress: acceptPress, label: acceptLabel, ...acceptRest } = accept.props;
  assert.deepEqual(rejectRest, acceptRest, 'neither choice is visually favored');
  assert.deepEqual([rejectRest.variant, rejectRest.size], ['secondary', undefined], 'secondary, default 44px size');
  assert.equal(rejectRest.themeColors.textColor, '#18181b', 'the website palette, not the app theme');
  assert.equal(banner().props.style.find((item) => item?.position === 'fixed').borderRadius, tokens.RADIUS.surface);
  assert.equal(banner().props.style.find((item) => item?.position === 'fixed').boxShadow, tokens.SHADOW.popover.web);
  const widePlacement = banner().props.style.find((item) => item?.width === tokens.SURFACE.popoverWidth.md);
  assert.ok(widePlacement, 'wide desktop banner uses the compact 360px popover width');
  assert.ok(widePlacement.left + widePlacement.width < (1280 - 440) / 2, 'leaves room beside the centered 440px auth card at 1280px');

  await requestPreferences();
  assert.deepEqual(presence.calls.at(-1), { enterDuration: motion.DURATION.slow, exitDuration: motion.EXIT_DURATION.slow, reduceMotion: true });
  assert.equal(modal().props.animationType, 'none');
  const scrim = view.tree.root.findByType('Scrim');
  assert.deepEqual([scrim.props.color, scrim.props.progress], [`rgba(0, 0, 0, ${tokens.SURFACE.scrimOpacity})`, 'progress']);
  const card = view.tree.root.findByType('DialogCard');
  assert.equal(card.props.surface, true);
  assert.equal(card.props.wide, false);
  assert.equal(card.props.as, 'AnimatedView');
  const cardStyle = Object.assign({}, ...card.props.style.filter(Boolean));
  assert.equal(cardStyle.maxWidth, tokens.SURFACE.dialogWidth.sm);
  assert.equal(cardStyle.backgroundColor, '#ffffff');
  assert.deepEqual(cardStyle.motion, ['progress', true]);
  const close = view.tree.root.findByType('CloseButton');
  assert.equal(close.props.accessibilityLabel, 'cookie_consent.close');
  assert.equal(close.props.themeColors.hoverColor, '#18181b0F');

  presence.holdOpen = true;
  await act(async () => close.props.onPress());
  assert.equal(view.tree.root.findAllByType('CloseButton').length, 1, 'the dialog is not stripped while it fades out');
  assert.equal(view.tree.root.findAllByType('AnimatedView').length, 0, 'the banner waits for the dialog to leave');
  presence.holdOpen = false;
  await view.rerender();
  assert.equal(view.tree.root.findAllByType('Modal').length, 0);
  assert.equal(banner().props.accessibilityRole, 'alert', 'the banner returns once the dialog has left');
  assert.equal(service.readCookieConsent(), null, 'closing never writes a consent choice');
  await requestPreferences();
  await dismissByBackdrop();
  assert.equal(service.readCookieConsent(), null);
});
