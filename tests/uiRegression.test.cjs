const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');
const tinycolor = require('tinycolor2');

global.IS_REACT_ACT_ENVIRONMENT = true;
global.__DEV__ = false;
const compiled = new Map();
function load(relative, mocks = {}) {
  const filename = path.resolve(__dirname, '..', relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (name in mocks) return mocks[name];
    if (name.endsWith('/ui/AppTextInput')) return 'Input';
    if (name.endsWith('/ui/AppButton') || name.endsWith('/ui/IconButton')) return 'Button';
    if (name.endsWith('/ui/AppDateTimePicker')) return mocks['@react-native-community/datetimepicker'];
    if (!name.startsWith('.')) return original(name);
    const target = path.resolve(path.dirname(filename), name);
    const resolved = [target, target + '.js', target + '.jsx'].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
    return load(path.relative(path.resolve(__dirname, '..'), resolved), mocks);
  };
  if (!compiled.has(filename)) compiled.set(filename, babel.transformFileSync(filename).code);
  mod._compile(compiled.get(filename), filename);
  return mod.exports;
}

const { default: themes, orbitThemes, premiumThemes, winterThemes } = load('src/config/themes.js');

function mockTimers(t, delays) {
  const timers = new Set();
  const nativeSet = global.setTimeout, nativeClear = global.clearTimeout;
  t.mock.method(global, 'setTimeout', (callback, delay, ...args) => {
    if (!delays.includes(delay)) return nativeSet(callback, delay, ...args);
    const timer = { callback, delay };
    timers.add(timer);
    return timer;
  });
  t.mock.method(global, 'clearTimeout', timer => { if (!timers.delete(timer)) nativeClear(timer); });
  return {
    timers,
    async run(delay) {
      const timer = [...timers].find(item => item.delay === delay);
      assert.ok(timer, `a ${delay} ms timer is pending`);
      timers.delete(timer);
      await act(async () => timer.callback());
    },
  };
}

async function mountNetworkStatus(t, { appState = 'active' } = {}) {
  const clock = mockTimers(t, [1500, 3000]);
  let netListener, appListener, refreshes = 0, now = 1_000_000;
  t.mock.method(Date, 'now', () => now);
  const useNetworkStatus = load('src/hooks/useNetworkStatus.js', {
    'react-native': {
      AppState: {
        currentState: appState,
        addEventListener: (_event, listener) => { appListener = listener; return { remove() {} }; },
      },
    },
    '@react-native-community/netinfo': {
      addEventListener: listener => { netListener = listener; return () => {}; },
      refresh: async () => { refreshes++; return {}; },
    },
  }).default;
  const seen = [];
  function Probe() { seen.push(useNetworkStatus()); return null; }
  let tree;
  await act(async () => { tree = create(React.createElement(Probe)); });
  t.after(async () => act(async () => tree.unmount()));
  return {
    ...clock,
    online: () => seen.at(-1),
    everOffline: () => seen.includes(false),
    refreshes: () => refreshes,
    unmount: () => act(async () => tree.unmount()),
    emit: state => act(async () => netListener(state)),
    app: state => act(async () => appListener(state)),
    wait: ms => { now += ms; },
  };
}

const ONLINE = { isConnected: true, isInternetReachable: true };
const CHECKING = { isConnected: true, isInternetReachable: null };
const UNREACHABLE = { isConnected: true, isInternetReachable: false };
const DISCONNECTED = { isConnected: false, isInternetReachable: false };

test('a late initial connectivity reading cannot start a probe or timer after unmount', async t => {
  const net = await mountNetworkStatus(t);
  await net.unmount();
  await net.emit(UNREACHABLE);
  assert.equal(net.refreshes(), 0);
  await net.emit(ONLINE);
  await net.emit(DISCONNECTED);
  assert.equal(net.timers.size, 0);
});

test('a reachability probe cut off in the background does not report an outage on return', async t => {
  const net = await mountNetworkStatus(t);
  await net.emit(ONLINE);
  await net.app('background');
  await net.emit(UNREACHABLE);
  net.wait(5000);
  await net.app('active');
  assert.equal(net.refreshes(), 1, 'the stale failure is probed again once the app is in front');
  await net.emit(CHECKING);
  await net.emit(ONLINE);
  assert.equal(net.timers.size, 0);
  assert.equal(net.everOffline(), false);
});

test('returning to the app or browser tab re-probes only after a long absence', async t => {
  const net = await mountNetworkStatus(t);
  await net.emit(ONLINE);
  await net.app('background');
  net.wait(20_000);
  await net.app('active');
  await net.app('inactive');
  assert.equal(net.refreshes(), 0, 'a short switch away and iOS inactive states need no probe');
  await net.app('background');
  net.wait(60_000);
  await net.app('active');
  assert.equal(net.refreshes(), 1);
  assert.equal(net.online(), true);
});

test('an outage in the foreground is reported after a fresh probe confirms it, and recovery is immediate', async t => {
  const net = await mountNetworkStatus(t);
  await net.emit(ONLINE);
  await net.emit(UNREACHABLE);
  assert.equal(net.refreshes(), 1);
  assert.equal(net.timers.size, 0, 'the first failure is only re-probed');
  await net.emit(CHECKING);
  await net.emit(UNREACHABLE);
  assert.equal(net.online(), true);
  await net.run(3000);
  assert.equal(net.online(), false);
  await net.emit(ONLINE);
  assert.equal(net.online(), true);
});

test('a network handover is not an outage, but a disconnect at launch is reported at once', async t => {
  const net = await mountNetworkStatus(t);
  await net.emit(ONLINE);
  await net.emit(DISCONNECTED);
  await net.emit(ONLINE);
  assert.equal(net.timers.size, 0);
  assert.equal(net.everOffline(), false);
  await net.emit(DISCONNECTED);
  await net.run(1500);
  assert.equal(net.online(), false);

  const launch = await mountNetworkStatus(t);
  await launch.emit(DISCONNECTED);
  assert.equal(launch.online(), false);
});

test('readings delivered while the app is in the background are ignored until it returns', async t => {
  const net = await mountNetworkStatus(t, { appState: 'background' });
  await net.emit(DISCONNECTED);
  assert.equal(net.online(), true);
  assert.equal(net.timers.size, 0);
  await net.app('active');
  assert.equal(net.refreshes(), 1);
  await net.emit(DISCONNECTED);
  assert.equal(net.online(), false, 'the first fresh reading after launch is trusted');
});

async function mountNetworkToast(t, { online = false, platform = 'android', scheme = 'light', reduceMotion = false, user = { uid: 'test' } } = {}) {
  const clock = mockTimers(t, [5000, 2500]);
  const announcements = [];
  class Value {
    constructor(value) { this.value = value; }
    interpolate() { return this; }
    setValue(value) { this.value = value; }
  }
  const run = callback => ({ start: done => done?.({ finished: true }), stop() {} });
  const colors = themes.getColors(scheme, 'blue');
  const Toast = load('src/components/NetworkStatusToast.jsx', {
    'react-native': {
      StyleSheet: { create: value => value },
      Platform: { OS: platform, select: options => options[platform] ?? options.default },
      Animated: { Value, View: 'view', timing: run, spring: run, sequence: run, multiply: () => 1 },
      Easing: { in: x => x, out: x => x, cubic: 'cubic', quad: 'quad' },
      AccessibilityInfo: { announceForAccessibility: text => announcements.push(text) },
      Pressable: 'pressable', Text: 'text', View: 'View',
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) },
    'phosphor-react-native': { WifiHigh: 'WifiHigh', WifiSlash: 'WifiSlash' },
    './ui/AppGlass': 'Glass',
    '../context/ScheduleProvider': {
      useScheduleData: () => ({ user, lang: 'uk' }),
      useScheduleSync: () => ({ isOnline: online }),
    },
    '../hooks/useAppTheme': () => ({ colors, colorScheme: scheme === 'light' ? 'light' : 'dark' }),
    '../hooks/useReducedMotionPreference': () => reduceMotion,
    '../utils/i18n': { t: value => value },
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Toast)); });
  t.after(async () => act(async () => tree.unmount()));
  const find = type => tree.root.findAllByType(type);
  return {
    ...clock, announcements, colors,
    message: () => find('text')[0]?.props,
    icon: () => (find('WifiSlash')[0] || find('WifiHigh')[0])?.type,
    capsule: () => find('view')[0]?.props,
    dock: () => find('View')[0]?.props,
    surface: () => find('View').find(node => node.props.style?.[0]?.borderRadius === 999)?.props,
    badge: () => find('View').find(node => node.props.style?.[0]?.width === 32)?.props,
    press: () => act(async () => find('pressable')[0].props.onPress()),
    async setOnline(value) {
      online = value;
      await act(async () => tree.update(React.createElement(Toast)));
    },
  };
}

test('the offline capsule floats below the safe area, hides on its own and announces recovery', async t => {
  const toast = await mountNetworkToast(t, { platform: 'ios' });
  assert.equal(toast.message().children, 'connectivity.offline');
  assert.equal(toast.icon(), 'WifiSlash');
  assert.equal(toast.dock().style[1].top, 55, 'below the status bar or Dynamic Island, or below a top ad banner');
  assert.deepEqual(toast.announcements, ['connectivity.offline'], 'VoiceOver hears the change; iOS has no live regions');
  await toast.run(5000);
  assert.equal(toast.message(), undefined, 'the capsule leaves after a few seconds instead of covering the header');
  await toast.setOnline(true);
  assert.equal(toast.message().children, 'connectivity.restored');
  assert.equal(toast.icon(), 'WifiHigh');
  assert.ok(tinycolor.readability('#FFFFFF', toast.badge().style[1].backgroundColor) >= 4.5);
  await toast.run(2500);
  assert.equal(toast.message(), undefined);
});

for (const scheme of ['light', 'dark', 'oled']) {
  test(`the ${scheme} Android capsule uses a readable inverse surface and dismisses on tap`, async t => {
    const toast = await mountNetworkToast(t, { scheme });
    const surface = toast.surface().style[1].backgroundColor;
    assert.ok(tinycolor.readability(toast.message().style[1].color, surface) >= 4.5);
    assert.ok(tinycolor.readability('#FFFFFF', toast.badge().style[1].backgroundColor) >= 4.5);
    assert.equal(toast.capsule().accessibilityLiveRegion, 'polite');
    assert.deepEqual(toast.announcements, []);
    await toast.press();
    assert.equal(toast.message(), undefined);
    assert.equal(toast.timers.size, 0);
  });
}

test('the web capsule is a status region and a fresh session that starts online shows nothing', async t => {
  const offline = await mountNetworkToast(t, { platform: 'web', reduceMotion: true });
  assert.equal(offline.capsule().role, 'status');
  const online = await mountNetworkToast(t, { online: true });
  assert.equal(online.message(), undefined);
  const signedOut = await mountNetworkToast(t, { user: null });
  assert.equal(signedOut.message(), undefined);
});

test('a schedule colour on its own tint stays readable as text in every theme', () => {
  const { getReadableTextColor } = load('src/config/themes.js');
  for (const mode of ['light', 'dark', 'oled']) {
    const colors = themes.getColors(mode, 'blue');
    for (const color of [...Object.values(themes.accentColors), '#FFFFFF', '#000000']) {
      const tint = tinycolor.mix(tinycolor.mix(colors.backgroundColor, color, 10), color, 16).toHexString();
      const text = getReadableTextColor(color, [tint], colors.textColor);
      assert.ok(tinycolor.readability(text, tint) >= 4.5, `${mode} ${color} on ${tint}`);
    }
  }
});

test('a schedule without an icon shows the first letter or digit of its name', () => {
  const { getFallbackLetter } = load('src/components/ScheduleIcon.jsx', { 'react-native': { StyleSheet: { create: x => x } }, '../config/subjectIcons': { getIconComponent: () => null } });
  assert.equal(getFallbackLetter('[DEV] ІПЗ-23'), 'D');
  assert.equal(getFallbackLetter('«основи» права'), 'О');
  assert.equal(getFallbackLetter('📚 11-Б'), '1');
  assert.equal(getFallbackLetter('  '), '•');
});

for (const mode of ['light', 'dark', 'oled']) {
  test(`${mode} themes preserve the exact chosen accent and readable button labels, including custom colors`, () => {
    for (const accent of [...Object.keys(themes.accentColors), '#FFFFFF', '#000000', '#808080', '#ffcc00', '#C00060']) {
      const colors = themes.getColors(mode, accent);
      const chosenAccent = themes.accentColors[accent] || accent;
      assert.ok(tinycolor.equals(colors.accentColor, chosenAccent), `${accent}: accent must remain unchanged`);
      assert.ok(tinycolor.readability(colors.textOnAccent, colors.accentColor) >= 4.5, `${accent}: button label`);
      for (const background of [colors.backgroundColor, colors.backgroundColor2, colors.backgroundColor3, colors.backgroundColor4]) {
        assert.ok(tinycolor.readability(colors.accentTextColor, background) >= 4.5, `${accent}: accent text on ${background}`);
      }
      for (const background of [colors.backgroundColor, colors.backgroundColor2]) {
        assert.ok(tinycolor.readability(colors.textColor2, background) >= 4.5, `${mode}: secondary text on ${background}`);
        assert.ok(tinycolor.readability(colors.textColor3, background) >= 4.5, `${mode}: muted text on ${background}`);
      }
    }
  });
}

const fixture = () => ({
  global: { language: 'uk', theme: ['light', 'blue'], currentScheduleId: 'existing', version: 1, baseVersion: 1, lastModified: 1, lastSynced: 1 },
  schedules: [{ id: 'existing', name: 'Existing schedule', days: [], version: 1, baseVersion: 1, lastModified: 1, lastSynced: 1 }],
  deletedSchedules: [],
});

async function mountProvider(t, options = {}) {
  const writes = [], prefsWrites = [];
  let appStateListener, networkListener;
  const mocks = {
    'react-native': { Platform: { OS: options.platform || 'ios' }, useColorScheme: () => 'light', AppState: { addEventListener: (_event, listener) => { appStateListener = listener; return { remove() {} }; } } },
    '@react-native-community/netinfo': { addEventListener(callback) {
      networkListener = callback;
      callback(options.online ? ONLINE : DISCONNECTED);
      return () => {};
    } },
    'firebase/auth': { signOut: async () => {} },
    '@react-native-async-storage/async-storage': { removeItem: async () => {} },
    'expo-crypto': { randomUUID: () => 'generated-id' },
    '../config/firebase': { app: { options: {} }, auth: {} },
    '../config/firestore': {
      getScheduleFromServer: (...args) => options.readCloud?.(...args) ?? Promise.resolve(null),
      subscribeToSchedule: (...args) => options.subscribe?.(...args) ?? (() => {}),
      saveSchedule: (...args) => options.saveCloud?.(...args) ?? Promise.resolve(), resetUserSchedules: async () => {},
      updateDeviceSyncTimeAndCleanUp: async (...args) => options.confirmSync?.(...args),
    },
    '../utils/storage': {
      getDevicePrefs: options.readPrefs || (async () => ({ language: 'uk', theme: ['light', 'blue'], blur: true, navigationStyle: 'classic', navigationLabels: true, navigationAnimations: true, hapticsEnabled: true, currentScheduleId: 'existing' })),
      saveDevicePrefs: async (prefs, config) => { prefsWrites.push(prefs); if (config?.throwOnError) await options.writePrefs?.(prefs); },
      getLocalSchedule: (...args) => options.readLocal?.(...args) ?? Promise.resolve(null),
      saveLocalSchedule: async (data, scope) => {
        writes.push({ data, scope });
        if (options.failWrite) throw new Error('Disk unavailable');
        await options.writeLocal?.(data, scope);
      },
      clearLocalSchedule: async () => {}, saveScheduleRecoverySnapshot: (...args) => options.saveRecovery?.(...args) ?? Promise.resolve(),
    },
    'expo-localization': { useCalendars: () => [{ uses24hourClock: options.systemClock ?? true }] },
    './TimeFormatContext': require('../src/context/TimeFormatContext.js'),
    '../hooks/useAppLanguage': () => ({ lang: 'uk', isLangLoading: false }),
    '../utils/deviceService': { syncCurrentDeviceLanguage: async () => {}, syncScheduleSubscription: async () => {} },
    '../utils/haptics': { setHapticsEnabled() {} },
    '../services/attachmentService': {
      setAttachmentNetworkAvailable() {},
      deleteCloudAttachmentObject: (...args) => options.deleteCloudFile?.(...args),
      isCloudAttachmentReferenced: (data, file) => data?.global?.fileLibrary?.some(item => item.storagePath === file.storagePath),
    },
    '../utils/analytics/crashlytics': { logCrashlyticsError() {} },
    '../widgets/widgetService': {
      clearWidgetScheduleData: async optionsToClear => options.clearWidget?.(optionsToClear),
      getWidgetSelectedScheduleId: async () => null,
      setWidgetSelectedScheduleId: async () => {},
      syncScheduleToWidget: (...args) => options.syncWidget?.(...args),
      syncWidgetPushSubscription: async () => options.syncWidgetAccess?.(),
    },
    '../services/notificationService': { cancelScheduleNotifications: async () => {}, reconcileScheduleNotifications: async () => {} },
    '../navigation/navigationMetrics': {
      getDefaultNavigationStyle: () => 'classic',
      resolveNavigationStyle: value => value || 'classic',
      resolveInitialDeviceNavigationStyle: value => value || 'classic',
      resolveCloudNavigationStyle: value => value,
    },
  };
  mocks['../pages/Settings/AccountAccessContext'] = { useAccountAccess: () => ({ isPremium: options.isPremium }) };
  const { ScheduleProvider, useSchedule } = load('src/context/ScheduleProvider.jsx', mocks);
  const useNetworkStatus = load('src/hooks/useNetworkStatus.js', mocks).default;
  let snapshot, tree;
  const { useTimeFormat } = mocks['./TimeFormatContext'];
  function Probe() {
    const current = { ...useSchedule(), clock: useTimeFormat() };
    snapshot = current;
    React.useEffect(() => { options.onSession?.(current); }, [current.user?.uid]);
    return null;
  }
  function Session({ user }) {
    return React.createElement(ScheduleProvider, { guest: options.guest, user, isOnline: useNetworkStatus() }, React.createElement(Probe));
  }
  const render = user => {
    const session = React.createElement(Session, { user });
    return options.strict ? React.createElement(React.StrictMode, null, session) : session;
  };
  await act(async () => { tree = create(render(options.guest ? null : { uid: 'user-1' })); });
  const unmount = () => act(async () => tree.unmount());
  t.after(unmount);
  return {
    state: () => snapshot, writes, prefsWrites, unmount, appState: value => appStateListener(value),
    connect: () => act(async () => networkListener(ONLINE)),
    async refreshUser(uid = 'user-1') { await act(async () => tree.update(render({ uid }))); },
  };
}

const gate = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

test('Orbit styling survives expiry, permits only Free replacements and stays out of guest preferences', async t => {
  const data = fixture();
  data.global.theme = ['dark', 'pine'];
  data.global.appearance = { lesson: 'framed', task: 'plain', background: 123, presets: [{ name: 'Saved' }] };
  data.global.widgetStyle = 'plum';
  const options = {
    isPremium: true, readLocal: async () => data,
    readPrefs: async () => ({ language: 'uk', theme: ['light', 'sakura'], currentScheduleId: 'existing' }),
  };
  const view = await mountProvider(t, options);
  assert.deepEqual(view.state().global.theme, ['dark', 'pine']);
  const palette = { background: '#123456', surface: '#232323', accent: '#ffffff', button: '#ffff00', radius: 20 };
  await act(async () => view.state().setGlobalDraft(prev => ({ ...prev, theme: ['dark', palette] })));
  assert.deepEqual(view.state().global.theme, ['dark', palette]);
  assert.ok(view.prefsWrites.every(prefs => prefs.theme[1] === 'blue'));
  options.isPremium = false;
  await view.refreshUser();
  const edit = changes => act(async () => view.state().setGlobalDraft(prev => ({ ...prev, ...changes })));
  assert.equal(view.state().canEditPremiumAppearance, false);
  assert.equal(view.state().premiumAppearance, true);
  assert.deepEqual(view.state().global.theme, ['dark', palette]);
  assert.equal(view.state().global.widgetStyle, 'plum');
  assert.deepEqual(view.state().global.appearance, data.global.appearance);
  await edit({ theme: ['dark', 'pine'] });
  await edit({ appearance: { lesson: 'plain', task: 'framed', background: 456 }, widgetStyle: 'ocean' });
  await edit({ blur: false });
  assert.deepEqual(view.state().global.theme, ['dark', palette]);
  assert.deepEqual(view.state().global.appearance, data.global.appearance);
  assert.equal(view.state().global.widgetStyle, 'plum');
  await edit({ theme: ['light', 'blue'] });
  await edit({ appearance: { lesson: 'default', background: null }, widgetStyle: 'default' });
  await edit({ theme: ['dark', palette] });
  await edit({ appearance: data.global.appearance, widgetStyle: 'plum' });
  assert.deepEqual(view.state().global.theme, ['light', 'blue']);
  assert.deepEqual(view.state().global.appearance, { ...data.global.appearance, lesson: 'default', background: null });
  assert.equal(view.state().global.widgetStyle, 'default');
  options.isPremium = true;
  await view.refreshUser();
  assert.deepEqual(view.state().global.theme, ['light', 'blue']);
  await edit({ theme: ['dark', palette], widgetStyle: 'plum', appearance: data.global.appearance });
  assert.deepEqual(view.state().global.theme, ['dark', palette]);
  assert.equal(view.state().global.widgetStyle, 'plum');
  assert.equal(view.state().global.appearance.lesson, 'framed');
  const guest = await mountProvider(t, { ...options, guest: true });
  assert.deepEqual(guest.state().global.theme, ['light', 'blue']);
  assert.equal(guest.state().global.appearance, undefined);
});

test('the iOS widget follows the loaded active schedule, edits and removal of the last schedule', async t => {
  const timers = mockTimers(t, [0]);
  const data = fixture();
  data.schedules.push({ ...data.schedules[0], id: 'second', name: 'Other' });
  const updates = [];
  const choices = [];
  const provider = await mountProvider(t, {
    guest: true, platform: 'ios', readLocal: async () => data,
    syncWidget: (schedule, lang, userId, schedules) => {
      updates.push([schedule?.name, lang, userId]);
      choices.push(schedules.map(item => item.name));
    },
  });
  await timers.run(0);
  await act(async () => provider.state().setData(prev => ({
    ...prev, schedules: prev.schedules.map(s => s.id === 'second' ? { ...s, name: 'Pinned' } : s),
  })));
  await timers.run(0);
  await act(async () => provider.state().setGlobalDraft(prev => ({ ...prev, currentScheduleId: 'second' })));
  await timers.run(0);
  await act(async () => provider.state().setData(prev => ({
    ...prev, schedules: prev.schedules.map(s => s.id === 'second' ? { ...s, name: 'Updated' } : s),
  })));
  await timers.run(0);
  await act(async () => provider.state().setData(prev => ({ ...prev, schedules: [] })));
  await timers.run(0);
  assert.deepEqual(updates, [
    ['Existing schedule', 'uk', null], ['Existing schedule', 'uk', null], ['Pinned', 'uk', null],
    ['Updated', 'uk', null], [undefined, 'uk', null],
  ]);
  assert.deepEqual(choices, [
    ['Existing schedule', 'Other'], ['Existing schedule', 'Pinned'],
    ['Existing schedule', 'Pinned'], ['Existing schedule', 'Updated'], [],
  ]);
});

for (const source of ['guest', 'local', 'cloud']) {
  test(`Android keeps only the current widget on a failed ${source} read and still publishes recovery and deletion`, async t => {
    const timers = mockTimers(t, [0]);
    const updates = [], cleared = [];
    let recovered = false;
    const read = async () => {
      if (!recovered) throw new Error('Read unavailable');
      return fixture();
    };
    const guest = source === 'guest';
    const userId = guest ? null : 'user-1';
    const provider = await mountProvider(t, {
      guest, platform: 'android', [source === 'cloud' ? 'readCloud' : 'readLocal']: read,
      syncWidget: (schedule, _lang, uid) => updates.push([schedule?.id, uid]),
      clearWidget: options => cleared.push(options),
    });
    assert.equal(provider.state().error, 'Read unavailable');
    assert.deepEqual(cleared, [{ keepUserId: userId }]);
    assert.equal(timers.timers.size, 0);
    recovered = true;
    await act(async () => provider.state().retryInitialization());
    await timers.run(0);
    await act(async () => provider.state().setData(prev => ({ ...prev, schedules: [] })));
    await timers.run(0);
    assert.deepEqual(updates, [['existing', userId], [undefined, userId]]);
  });
}

test('guest web edits start saving on commit and protect reload until the local write finishes', async t => {
  const previousWindow = globalThis.window;
  const browser = new EventTarget();
  globalThis.window = browser;
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });
  const write = gate();
  const provider = await mountProvider(t, {
    guest: true, platform: 'web', readLocal: async () => fixture(),
    writeLocal: data => data.schedules[0]?.name === 'Saved from the web' ? write.promise : undefined,
  });
  const reload = () => browser.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  assert.equal(reload(), true, 'an untouched schedule does not block reload');

  await act(async () => provider.state().setData(previous => ({
    ...previous, schedules: previous.schedules.map(schedule => ({ ...schedule, name: 'Saved from the web' })),
  })));
  assert.equal(provider.writes.at(-1).scope, null);
  assert.equal(provider.writes.at(-1).data.schedules[0].name, 'Saved from the web');
  assert.equal(reload(), false, 'an in-flight write protects the edited schedule');

  await act(async () => write.resolve());
  assert.equal(reload(), true, 'the protection ends once the write completes');
});

test('clock follows the device until a local choice overrides it across launches', async t => {
  const defaults = { guest: true, readLocal: async () => fixture() };
  for (const systemClock of [true, false]) {
    const provider = await mountProvider(t, { ...defaults, systemClock });
    assert.equal(provider.state().clock.is24Hour, systemClock);
    await act(async () => provider.state().setIs24Hour(!systemClock));
    assert.equal(provider.state().clock.is24Hour, !systemClock);
    assert.equal(provider.state().global.is24Hour, undefined);
    await act(async () => provider.state().setGlobalDraft(prev => ({ ...prev, blur: false })));
    const saved = provider.prefsWrites.at(-1);
    assert.equal(saved.is24Hour, !systemClock);
    const reopened = await mountProvider(t, { ...defaults, systemClock, readPrefs: async () => saved });
    assert.equal(reopened.state().clock.is24Hour, !systemClock);
  }
});

test('automatic lesson-day preference survives unrelated edits and is saved on the device', async t => {
  const provider = await mountProvider(t, {
    guest: true,
    readLocal: async () => fixture(),
    readPrefs: async () => ({ currentScheduleId: 'existing', autoSelectLessonDay: false }),
  });
  assert.equal(provider.state().global.autoSelectLessonDay, false);
  await act(async () => provider.state().setGlobalDraft(prev => ({ ...prev, autoSelectLessonDay: true })));
  assert.equal(provider.state().global.autoSelectLessonDay, true);
  assert.equal(provider.prefsWrites.at(-1).autoSelectLessonDay, true);
  await act(async () => provider.state().setGlobalDraft(prev => ({ ...prev, blur: false })));
  assert.equal(provider.state().global.autoSelectLessonDay, true);
  await act(async () => provider.state().setGlobalDraft(prev => ({ ...prev, autoSelectLessonDay: false })));
  assert.equal(provider.prefsWrites.at(-1).autoSelectLessonDay, false);
});

test('an accent preview reaches the app without being written by unrelated saves', async t => {
  const provider = await mountProvider(t, { guest: true, readLocal: async () => fixture() });
  const localWrites = provider.writes.length;
  const prefsWrites = provider.prefsWrites.length;
  await act(async () => provider.state().setAccentPreview('#123456'));
  assert.deepEqual(provider.state().global.theme, ['light', '#123456']);
  assert.equal(provider.state().savedAccent, 'blue');
  assert.equal(provider.writes.length, localWrites);
  assert.equal(provider.prefsWrites.length, prefsWrites);

  await act(async () => provider.state().setGlobalDraft(prev => ({ ...prev, blur: false })));
  await act(async () => provider.appState('background'));
  assert.deepEqual(provider.writes.at(-1).data.global.theme, ['light', 'blue']);
  assert.deepEqual(provider.prefsWrites.at(-1).theme, ['light', 'blue']);
  await act(async () => provider.state().setAccentPreview(null));
  assert.deepEqual(provider.state().global.theme, ['light', 'blue']);
});

test('startup exposes saved preferences before a first cloud fetch finishes', async t => {
  const prefs = gate();
  const cloud = gate();
  const provider = await mountProvider(t, { readPrefs: () => prefs.promise, readCloud: () => cloud.promise });
  assert.equal(provider.state().isDevicePrefsReady, false);
  await act(async () => prefs.resolve({ theme: ['light', 'blue'], language: 'uk' }));
  assert.equal(provider.state().isDevicePrefsReady, true);
  assert.equal(provider.state().isLoading, true, 'network loading can show its existing loader and timeout UI');
  assert.deepEqual(provider.state().global.theme, ['light', 'blue']);
  await act(async () => cloud.resolve(fixture()));
  assert.equal(provider.state().isLoading, false);
});

test('unreadable startup preferences release the gate so the existing recovery UI can appear', async t => {
  const provider = await mountProvider(t, { readPrefs: async () => { throw new Error('Preferences unavailable'); } });
  assert.equal(provider.state().isDevicePrefsReady, true);
  assert.equal(provider.state().isLoading, false);
  assert.equal(provider.state().error, 'Preferences unavailable');
});

test('saved theme remains available while local data loads and if that data is corrupt', async t => {
  const local = gate();
  const provider = await mountProvider(t, { guest: true, readLocal: async () => {
    await local.promise;
    throw new Error('Local data unavailable');
  } });
  assert.equal(provider.state().isDevicePrefsReady, true);
  assert.equal(provider.state().isLoading, true);
  assert.deepEqual(provider.state().global.theme, ['light', 'blue']);
  await act(async () => local.resolve());
  assert.equal(provider.state().isLoading, false);
  assert.equal(provider.state().error, 'Local data unavailable');
  assert.deepEqual(provider.state().global.theme, ['light', 'blue']);
});

function captureProviderTimers(t) {
  let now = 100000;
  const timers = new Set();
  t.mock.method(Date, 'now', () => now);
  t.mock.method(global, 'setTimeout', (callback, delay) => {
    const timer = { callback, due: now + delay };
    timers.add(timer);
    return timer;
  });
  t.mock.method(global, 'clearTimeout', timer => timers.delete(timer));
  return {
    async advance(ms) {
      const target = now + ms;
      for (;;) {
        const next = [...timers].filter(timer => timer.due <= target).sort((a, b) => a.due - b.due)[0];
        if (!next) break;
        now = next.due;
        timers.delete(next);
        await act(async () => next.callback());
      }
      now = target;
    },
  };
}

test('offline edits reach disk immediately and reconnect sends just the latest changed schedule', async t => {
  const clock = captureProviderTimers(t);
  const outgoing = [];
  let widgetRegistrations = 0;
  let deliver;
  const provider = await mountProvider(t, {
    syncWidgetAccess: () => { widgetRegistrations++; },
    readLocal: async () => fixture(),
    subscribe: (_uid, callback) => { deliver = callback; return () => {}; },
    saveCloud: async (uid, data) => {
      outgoing.push({ uid, data });
      return { schedules: data.schedules.map(item => ({ ...item, version: 2, baseVersion: 2, lastSynced: item.lastModified })) };
    },
  });
  assert.equal(provider.state().cloudSyncState, 'offline');
  assert.equal(provider.writes.length, 0);
  for (const text of ['First', 'Final']) {
    await act(async () => provider.state().setData(prev => ({
      ...prev, schedules: [{ ...prev.schedules[0], tasks: [{ id: 'task-1', text }] }],
    })));
    assert.equal(provider.writes.at(-1).data.schedules[0].tasks[0].text, text);
    assert.equal(provider.writes.at(-1).scope, 'user-1');
  }
  await act(async () => deliver(fixture(), true));
  assert.equal(provider.state().cloudSyncState, 'offline');
  await clock.advance(60000);
  assert.equal(outgoing.length, 0);
  assert.equal(widgetRegistrations, 0);
  await provider.connect();
  assert.equal(widgetRegistrations, 1);
  await act(async () => deliver(fixture(), false));
  await clock.advance(5000);
  assert.equal(outgoing.length, 1);
  assert.equal(outgoing[0].uid, 'user-1');
  assert.equal(outgoing[0].data.global, undefined);
  assert.equal(outgoing[0].data.schedules[0].tasks[0].text, 'Final');
  assert.equal(provider.state().isDirty, false);
  assert.equal(provider.writes.at(-1).data.schedules[0].version, 2);
});

test('cold start reads the local schedule alongside preferences and skips a redundant save', async t => {
  const prefs = gate();
  let reads = 0;
  const provider = await mountProvider(t, {
    readPrefs: () => prefs.promise,
    readLocal: async () => { reads++; return fixture(); },
  });
  assert.equal(reads, 1);
  await act(async () => prefs.resolve({ currentScheduleId: 'existing' }));
  assert.equal(provider.state().schedule.name, 'Existing schedule');
  assert.equal(provider.writes.length, 0);
});

test('a class edit returns the current schedules and file library only after a real change', async t => {
  const data = fixture();
  data.global.fileLibrary = [{ id: 'a' }];
  data.schedules.push({ ...data.schedules[0], id: 'deleted', isDeleted: true });
  const provider = await mountProvider(t, { online: false, readLocal: async () => data });
  let saved;
  await act(async () => {
    saved = provider.state().setScheduleDraft(previous => ({ ...previous, name: 'Edited' }));
  });
  assert.equal(saved.schedules[0].name, 'Edited');
  assert.equal(saved.schedules[1].id, 'deleted');
  assert.deepEqual(saved.global.fileLibrary, [{ id: 'a' }]);
  assert.equal(provider.state().getDraftData(), saved);
  assert.equal(provider.state().setScheduleDraft(previous => previous), undefined);
});

test('a closed guest session cannot accept an edit or confirm a durable write', async t => {
  const provider = await mountProvider(t, { guest: true, strict: true, readLocal: async () => fixture() });
  const actions = provider.state();
  await provider.unmount();
  const before = [provider.writes.length, provider.prefsWrites.length];
  const stale = () => assert.fail('An expired editor must not run its updater');
  assert.equal(actions.getDraftData(), null);
  assert.equal(actions.setScheduleDraft(stale), undefined);
  actions.setGlobalDraft(stale);
  actions.setData(stale);
  await assert.rejects(actions.setData(stale, { persistLocally: true }), /schedule_not_ready/);
  await assert.rejects(actions.restoreSchedule('existing'), /schedule_not_ready/);
  assert.deepEqual([provider.writes.length, provider.prefsWrites.length], before);
});

test('durable edits and device preferences stay with the mounted session across A to B to A', async t => {
  const provider = await mountProvider(t, {
    strict: true,
    readLocal: async uid => {
      const data = fixture();
      data.schedules[0].name = uid;
      return data;
    },
    onSession: ({ setData, user }) => {
      // Child effects run before the provider starts loading the new account.
      setData(previous => {
        assert.equal(previous.schedules[0].name, user.uid);
        return previous;
      });
    },
  });
  const first = provider.state();
  const copy = { ...fixture().schedules[0], id: 'copy' };
  const options = { persistLocally: true, select: true };
  for (const uid of ['user-2', 'user-1']) {
    await provider.refreshUser(uid);
    const before = [provider.writes.length, provider.prefsWrites.length];
    const stale = () => assert.fail('A previous session cannot edit this account');
    assert.equal(first.getDraftData(), null);
    assert.equal(provider.state().getDraftData().schedules[0].name, uid);
    assert.equal(first.setScheduleDraft(stale), undefined);
    first.setGlobalDraft(stale);
    await assert.rejects(first.setData(fixture(), options), /schedule_not_ready/);
    await assert.rejects(async () => first.addSchedule(copy, options), /schedule_not_ready/);
    await assert.rejects(first.removeSchedule('existing'), /schedule_not_ready/);
    assert.deepEqual([provider.writes.length, provider.prefsWrites.length], before);
    assert.equal(provider.state().schedule.name, uid);
  }
  const active = provider.state();
  await provider.refreshUser();
  await act(async () => active.addSchedule(copy, options));
  assert.equal(provider.state().schedule.id, 'copy');
  assert.equal(provider.writes.at(-1).scope, 'user-1');
  assert.equal(provider.writes.at(-1).data.schedules.at(-1).id, 'copy');
  assert.equal(provider.prefsWrites.at(-1).currentScheduleId, 'copy');
});

test('continuous edits cannot postpone provider autosave past one minute', async t => {
  const clock = captureProviderTimers(t);
  let saves = 0;
  const provider = await mountProvider(t, {
    online: true,
    readLocal: async () => fixture(),
    saveCloud: async (_uid, data) => {
      saves++;
      return { schedules: data.schedules.map(item => ({ ...item, version: 2, baseVersion: 2, lastSynced: item.lastModified })) };
    },
  });
  for (let edit = 0; edit < 60; edit++) {
    await act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, name: `Edit ${edit}` })));
    await clock.advance(1000);
  }
  assert.equal(saves, 1);
  assert.equal(provider.state().isDirty, false);
});

test('editing after a failed autosave preserves retry backoff', async t => {
  const clock = captureProviderTimers(t);
  let saves = 0;
  const provider = await mountProvider(t, {
    online: true,
    readLocal: async () => fixture(),
    saveCloud: async () => { saves++; throw new Error('Unavailable'); },
  });
  await act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, name: 'First' })));
  await clock.advance(2500);
  assert.equal(saves, 1);
  await clock.advance(1000);
  await act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, name: 'Second' })));
  await clock.advance(2500);
  assert.equal(saves, 1);
  await clock.advance(1500);
  assert.equal(saves, 2);
});

test('an offline local save failure retries the draft without another edit', async t => {
  const clock = captureProviderTimers(t);
  const options = { guest: true, readLocal: async () => fixture(), failWrite: true };
  const provider = await mountProvider(t, options);
  await act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, name: 'Keep offline' })));
  await clock.advance(500);
  assert.equal(provider.writes.length, 1);
  options.failWrite = false;
  await clock.advance(1000);
  assert.equal(provider.writes.length, 2);
  assert.equal(provider.writes.at(-1).data.schedules[0].name, 'Keep offline');
  assert.equal(provider.state().error, null);
});

test('a failed journal commit invalidates the cached success even when restoring the previous snapshot', async t => {
  const initial = fixture();
  const options = { guest: true, readLocal: async () => initial, failWrite: true };
  const provider = await mountProvider(t, options);
  await act(async () => provider.state().setData(previous => ({ ...previous, extra: 'Interrupted' })));
  assert.equal(provider.state().error, 'Disk unavailable');
  options.failWrite = false;
  await act(async () => provider.state().setData(initial, { persistLocally: true }));
  assert.equal(provider.writes.length, 2);
  assert.deepEqual(provider.writes.at(-1).data, initial);
});

test('concurrent local flushes of the same draft share the durable write', async t => {
  const writing = gate();
  const provider = await mountProvider(t, { guest: true, readLocal: async () => fixture(), writeLocal: () => writing.promise });
  await act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, name: 'One durable draft' })));
  let first, second;
  await act(async () => {
    first = provider.state().setData(prev => prev, { persistLocally: true });
    second = provider.state().setData(prev => prev, { persistLocally: true });
  });
  assert.equal(provider.writes.length, 1);
  await act(async () => { writing.resolve(); await Promise.all([first, second]); });
});

test('refreshing the same account does not reload or replace an unsaved draft', async t => {
  let reads = 0;
  const provider = await mountProvider(t, { readLocal: async () => { reads++; return fixture(); } });
  await act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, name: 'Still editing' })));
  await provider.refreshUser();
  assert.equal(reads, 1);
  assert.equal(provider.state().schedule.name, 'Still editing');
});

test('a rejected attachment reference preserves the exact draft on the device', async t => {
  const provider = await mountProvider(t, {
    online: true,
    readLocal: async () => fixture(),
    saveCloud: async () => {
      throw Object.assign(new Error('Attachment unavailable'), { code: 'sync/attachment-unavailable' });
    },
  });
  const tasks = [{ id: 'task', text: 'Keep this change', attachments: [{ fileId: 'removed-file' }] }];
  await act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, tasks })));
  await act(async () => assert.equal(await provider.state().saveNow(true), false));
  assert.deepEqual(provider.writes.at(-1).data.schedules[0].tasks, tasks);
  assert.deepEqual(provider.state().schedule.tasks, tasks);
  assert.match(provider.state().error, /^Вкладення недоступне\./);
  assert.equal(provider.state().isDirty, true);
});

test('a server snapshot advances the device watermark only after the local copy is durable', async t => {
  const options = {
    online: true,
    readLocal: async () => fixture(),
    failWrite: true,
  };
  let deliver;
  let confirmed = 0;
  options.subscribe = (_uid, callback) => { deliver = callback; return () => {}; };
  options.confirmSync = () => { confirmed++; };
  const provider = await mountProvider(t, options);
  const cloud = fixture();
  cloud.schedules[0] = { ...cloud.schedules[0], name: 'Server change', version: 2, baseVersion: 2, lastModified: 2, lastSynced: 2 };

  await act(async () => deliver(cloud, false));
  assert.equal(provider.state().error, 'Disk unavailable');
  assert.equal(confirmed, 0);

  options.failWrite = false;
  await act(async () => deliver(cloud, false));
  assert.equal(provider.writes.at(-1).data.schedules[0].name, 'Server change');
  assert.equal(confirmed, 1);
});

function captureAttachmentCleanup(t) {
  const callbacks = [];
  const originalSet = global.setTimeout;
  const originalClear = global.clearTimeout;
  t.mock.method(global, 'setTimeout', (callback, delay, ...args) => {
    if (delay !== 1000 && delay !== 30000) return originalSet(callback, delay, ...args);
    const timer = { attachmentCleanup: true, callback, delay };
    callbacks.push(timer);
    return timer;
  });
  t.mock.method(global, 'clearTimeout', timer => { if (!timer?.attachmentCleanup) originalClear(timer); });
  return callbacks;
}

test('attachment cloud deletion waits for a server-confirmed clean draft', async t => {
  const timers = captureAttachmentCleanup(t);
  const initial = fixture();
  const storagePath = 'users/user-1/attachments/file/old/document.pdf';
  initial.global.attachmentDeletionQueue = [{ storagePath }];
  let deliver;
  const removed = [];
  const provider = await mountProvider(t, {
    online: true, readLocal: async () => initial,
    readCloud: async () => initial,
    subscribe: (_uid, callback) => { deliver = callback; return () => {}; },
    deleteCloudFile: async file => removed.push(file.storagePath),
  });
  assert.equal(timers.length, 0, 'local startup data does not authorize cloud cleanup');
  await act(async () => deliver(initial, false));
  assert.ok(timers.length > 0);
  await act(async () => timers.at(-1).callback());
  assert.deepEqual(removed, [storagePath]);
  assert.deepEqual(provider.state().global.attachmentDeletionQueue, []);
  assert.equal(provider.state().isDirty, true, 'queue acknowledgement is synchronized through the existing provider');
});

test('a restored file is removed from the deletion queue without deleting its cloud bytes', async t => {
  const timers = captureAttachmentCleanup(t);
  const initial = fixture();
  const storagePath = 'users/user-1/attachments/file/old/document.pdf';
  initial.global.fileLibrary = [{ id: 'restored', storagePath }];
  initial.global.attachmentDeletionQueue = [{ storagePath }];
  let deliver, removed = 0;
  const provider = await mountProvider(t, {
    online: true, readLocal: async () => initial,
    subscribe: (_uid, callback) => { deliver = callback; return () => {}; },
    deleteCloudFile: async () => { removed++; },
  });
  await act(async () => deliver(initial, false));
  await act(async () => timers.at(-1).callback());
  assert.equal(removed, 0);
  assert.deepEqual(provider.state().global.attachmentDeletionQueue, []);
});

test('a failed cloud cleanup keeps its durable intent and retries with backoff', async t => {
  const timers = captureAttachmentCleanup(t);
  const initial = fixture();
  initial.global.attachmentDeletionQueue = [{ storagePath: 'users/user-1/attachments/file/old/document.pdf' }];
  let deliver;
  const provider = await mountProvider(t, {
    online: true, readLocal: async () => initial,
    readCloud: async () => initial,
    subscribe: (_uid, callback) => { deliver = callback; return () => {}; },
    deleteCloudFile: async () => { throw new Error('Offline'); },
  });
  await act(async () => deliver(initial, false));
  await act(async () => timers.at(-1).callback());
  assert.equal(provider.state().global.attachmentDeletionQueue.length, 1);
  assert.equal(timers.at(-1).delay, 30000);
});

test('attachment cleanup retains bytes referenced by a newer cloud snapshot', async t => {
  const timers = captureAttachmentCleanup(t);
  const initial = fixture();
  const storagePath = 'users/user-1/attachments/file/old/document.pdf';
  initial.global.attachmentDeletionQueue = [{ storagePath }];
  const cloud = { ...initial, global: { ...initial.global, fileLibrary: [{ id: 'restored', storagePath }] } };
  let deliver;
  let removed = 0;
  await mountProvider(t, {
    online: true, readLocal: async () => initial, readCloud: async () => cloud,
    subscribe: (_uid, callback) => { deliver = callback; return () => {}; },
    deleteCloudFile: async () => { removed++; },
  });
  await act(async () => deliver(initial, false));
  await act(async () => timers.at(-1).callback());
  assert.equal(removed, 0);
});

test('a queued attachment path from another account is never deleted', async t => {
  const timers = captureAttachmentCleanup(t);
  const initial = fixture();
  initial.global.attachmentDeletionQueue = [{ storagePath: 'users/other/attachments/file/document.pdf' }];
  let deliver, removed = 0;
  const provider = await mountProvider(t, {
    online: true, readLocal: async () => initial,
    subscribe: (_uid, callback) => { deliver = callback; return () => {}; },
    deleteCloudFile: async () => { removed++; },
  });
  await act(async () => deliver(initial, false));
  await act(async () => timers.at(-1).callback());
  assert.equal(removed, 0);
  assert.deepEqual(provider.state().global.attachmentDeletionQueue, []);
});

const newerCloudData = () => {
  const data = fixture();
  data.schedules[0] = { ...data.schedules[0], name: 'Cloud update', version: 2, baseVersion: 2, lastModified: 2, lastSynced: 2 };
  return data;
};

test('foreground refresh only reuses a recent authoritative snapshot for the active account', async t => {
  let now = Date.now();
  let widgetRegistrations = 0;
  t.mock.method(Date, 'now', () => now);
  const subscriptions = new Map();
  const serverReads = [];
  const provider = await mountProvider(t, {
    online: true,
    syncWidgetAccess: () => { widgetRegistrations++; },
    readLocal: async () => fixture(),
    readCloud: async uid => { serverReads.push(uid); return fixture(); },
    subscribe: (uid, deliver) => { subscriptions.set(uid, deliver); return () => {}; },
  });
  const foreground = () => act(async () => provider.appState('active'));
  const deliver = subscriptions.get('user-1');
  await act(async () => provider.appState('background'));
  await act(async () => deliver(fixture(), false));
  await foreground();
  assert.equal(widgetRegistrations, 1);
  assert.deepEqual(serverReads, []);

  await act(async () => deliver(fixture(), false));
  now += 100;
  await act(async () => provider.appState('inactive'));
  now += 1_000;
  await foreground();
  assert.deepEqual(serverReads, ['user-1'], 'a snapshot received before leaving the foreground is stale on resume');

  await act(async () => provider.appState('background'));
  await act(async () => deliver(fixture(), false));
  now += 30_000;
  await foreground();
  assert.deepEqual(serverReads, ['user-1', 'user-1']);

  await act(async () => deliver(fixture(), false));
  await act(async () => deliver(fixture(), true));
  await foreground();
  assert.deepEqual(serverReads, ['user-1', 'user-1', 'user-1']);

  await act(async () => deliver(fixture(), false, { hasPendingWrites: true }));
  await foreground();
  assert.deepEqual(serverReads, ['user-1', 'user-1', 'user-1', 'user-1']);

  await act(async () => deliver(fixture(), false));
  await provider.refreshUser('user-2');
  await act(async () => deliver(fixture(), false));
  await foreground();
  assert.deepEqual(serverReads, ['user-1', 'user-1', 'user-1', 'user-1', 'user-2']);
});

test('manual refresh preserves edits made while the recovery snapshot is being written', async t => {
  const recovery = gate();
  const provider = await mountProvider(t, {
    readLocal: async () => fixture(),
    readCloud: async () => newerCloudData(),
    saveRecovery: () => recovery.promise,
  });
  let refresh;
  await act(async () => { refresh = provider.state().reloadAllSchedules(); });
  await act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, name: 'Latest local edit' })));
  await act(async () => { recovery.resolve(); await refresh; });
  assert.equal(provider.state().schedule.name, 'Latest local edit');
  assert.equal(provider.state().isDirty, true);
});

test('a conflict remains blocked and retryable until the chosen copy is durable', async t => {
  let deliver;
  const options = {
    readLocal: async () => fixture(),
    subscribe: (_uid, callback) => { deliver = callback; return () => {}; },
  };
  const provider = await mountProvider(t, options);
  await act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, name: 'Local copy' })));
  await act(async () => deliver(newerCloudData(), false));
  assert.equal(provider.state().conflictQueue.length, 1);
  options.failWrite = true;
  let result;
  await act(async () => { result = await provider.state().handleResolveConflict('existing', 'local'); });
  assert.equal(result, false);
  assert.equal(provider.state().conflictQueue.length, 1);
  options.failWrite = false;
  await act(async () => { result = await provider.state().handleResolveConflict('existing', 'local'); });
  assert.equal(result, true);
  assert.equal(provider.state().conflictQueue.length, 0);
});

test('an edit made while persisting a cloud merge retains its dirty signal', async t => {
  const localWrite = gate();
  const provider = await mountProvider(t, {
    readLocal: async () => fixture(),
    readCloud: async () => newerCloudData(),
    writeLocal: () => localWrite.promise,
  });
  let refresh;
  await act(async () => { refresh = provider.state().reloadAllSchedules(); });
  await act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, name: 'Edited during local write' })));
  await act(async () => { localWrite.resolve(); await refresh; });
  assert.equal(provider.state().schedule.name, 'Edited during local write');
  assert.equal(provider.state().isDirty, true);
});

test('saving immediately after an edit uses the new draft before React commits it', async t => {
  let outgoing;
  const provider = await mountProvider(t, {
    readLocal: async () => fixture(),
    saveCloud: async (_uid, data) => {
      outgoing = data;
      return { schedules: data.schedules.map(item => ({ ...item, version: 2, baseVersion: 2, lastSynced: item.lastModified })) };
    },
  });
  await act(async () => {
    provider.state().setScheduleDraft(prev => ({ ...prev, name: 'Immediate edit' }));
    await provider.state().saveNow(true);
  });
  assert.equal(outgoing.schedules[0].name, 'Immediate edit');
  assert.equal(provider.state().isDirty, false);
});

test('durable schedule addition waits for disk and retains settings edited in the same event', async t => {
  const writing = gate();
  const provider = await mountProvider(t, { readLocal: async () => fixture(), writeLocal: () => writing.promise });
  let saving, finished = false;
  await act(async () => {
    provider.state().setGlobalDraft(prev => ({ ...prev, fileLibrary: [{ id: 'copied-file' }] }));
    saving = provider.state().addSchedule({ id: 'transferred', name: 'Transfer' }, { persistLocally: true }).then(() => { finished = true; });
  });
  assert.equal(finished, false);
  assert.ok(provider.writes.at(-1).data.schedules.some(item => item.id === 'transferred'));
  assert.equal(provider.writes.at(-1).data.global.fileLibrary[0].id, 'copied-file');
  await act(async () => { writing.resolve(); await saving; });
  assert.equal(finished, true);
});

test('saving and selecting an imported copy persists both the copy and its selection before completing', async t => {
  const writing = gate();
  const provider = await mountProvider(t, { guest: true, readLocal: async () => fixture(), writeLocal: () => writing.promise });
  let saving, finished = false;
  await act(async () => {
    saving = provider.state().addSchedule({ id: 'shared-copy', name: 'Shared' }, { persistLocally: true, select: true }).then(() => { finished = true; });
  });
  assert.equal(finished, false);
  assert.equal(provider.state().global.currentScheduleId, 'shared-copy');
  assert.equal(provider.writes.at(-1).data.global.currentScheduleId, 'shared-copy');
  assert.equal(provider.prefsWrites.at(-1).currentScheduleId, 'shared-copy');
  assert.ok(provider.writes.at(-1).data.schedules.some(item => item.id === 'existing'));
  await act(async () => { writing.resolve(); await saving; });
  assert.equal(finished, true);
});

test('a failed selection write is retryable and cannot create a duplicate imported schedule', async t => {
  let fail = true;
  const provider = await mountProvider(t, { guest: true, readLocal: async () => fixture(), writePrefs: async () => { if (fail) throw new Error('Disk full'); } });
  const copy = { id: 'shared-copy', name: 'Shared' };
  await act(async () => assert.rejects(provider.state().addSchedule(copy, { persistLocally: true, select: true }), /Disk full/));
  fail = false;
  await act(async () => provider.state().addSchedule(copy, { persistLocally: true, select: true }));
  assert.equal(provider.state().schedules.filter(item => item.id === copy.id).length, 1);
});

test('an echoed transaction avoids a full fetch but a concurrent server edit still triggers reconciliation', async t => {
  for (const concurrent of [false, true]) {
    let deliver, reads = 0;
    const cloudSave = gate();
    const ack = fixture();
    const provider = await mountProvider(t, {
      online: true,
      readLocal: async () => fixture(),
      subscribe: (_uid, callback) => { deliver = callback; return () => {}; },
      readCloud: async () => { reads++; return ack; },
      saveCloud: (_uid, data) => {
        ack.schedules = data.schedules.map(item => ({ ...item, version: 2, baseVersion: 2, lastSynced: item.lastModified }));
        return cloudSave.promise;
      },
    });
    let saving;
    await act(async () => {
      provider.state().setData(prev => ({
        ...prev, schedules: [{ ...prev.schedules[0], name: 'Outgoing' }],
      }));
      saving = provider.state().saveNow();
    });
    const { global, schedules } = ack;
    await act(async () => deliver({ global, schedules }, false, { hasPendingWrites: true }));
    if (concurrent) ack.global = { ...global, version: 2, baseVersion: 2, unrelated: 'Other device' };
    await act(async () => deliver({ global: ack.global, schedules }, false, { pendingStateChanged: true }));
    await act(async () => { cloudSave.resolve({ schedules }); await saving; });
    assert.equal(reads, concurrent ? 1 : 0);
    assert.equal(provider.state().global.unrelated, concurrent ? 'Other device' : undefined);
    assert.equal(provider.state().isDirty, false);
  }
});

test('manual refresh defers reconciliation until an active cloud save finishes', async t => {
  const cloudSave = gate();
  let cloudReads = 0, outgoing;
  const provider = await mountProvider(t, {
    readLocal: async () => fixture(),
    readCloud: async () => { cloudReads++; return null; },
    saveCloud: (_uid, data) => { outgoing = data; return cloudSave.promise; },
  });
  await act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, name: 'Saving' })));
  let saving;
  await act(async () => { saving = provider.state().saveNow(true); });
  await act(async () => provider.state().reloadAllSchedules());
  assert.equal(cloudReads, 0);
  await act(async () => {
    cloudSave.resolve({ schedules: outgoing.schedules.map(item => ({ ...item, version: 2, baseVersion: 2, lastSynced: item.lastModified })) });
    await saving;
  });
  assert.ok(cloudReads > 0);
});

test('backgrounding flushes an offline guest draft without waiting for the debounce', async t => {
  const provider = await mountProvider(t, { guest: true, readLocal: async () => fixture() });
  await act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, name: 'Offline guest edit' })));
  await act(async () => provider.appState('background'));
  assert.equal(provider.writes.at(-1)?.data.schedules[0].name, 'Offline guest edit');
  assert.equal(provider.writes.at(-1)?.scope, null);
});

test('acknowledging normalized outgoing settings does not leave an unchanged draft dirty', async t => {
  const initial = fixture();
  initial.global.language = null;
  initial.global.lastModified = 2;
  const provider = await mountProvider(t, {
    readLocal: async () => initial,
    saveCloud: async (_uid, data) => ({
      global: { ...data.global, version: 2, baseVersion: 2, lastSynced: data.global.lastModified },
      schedules: [],
    }),
  });
  await act(async () => provider.state().saveNow(true));
  assert.equal(provider.state().global.language, 'uk');
  assert.equal(provider.state().isDirty, false);
});

test('transaction conflict refresh cannot overwrite an edit made while preserving recovery data', async t => {
  const recovery = gate();
  const provider = await mountProvider(t, {
    readLocal: async () => fixture(),
    readCloud: async () => newerCloudData(),
    saveCloud: async () => { const error = new Error('Conflict'); error.code = 'sync/conflict'; throw error; },
    saveRecovery: (_data, _uid, reason) => reason === 'transaction-conflict' ? recovery.promise : Promise.resolve(),
  });
  await act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, name: 'First local edit' })));
  let saving;
  await act(async () => { saving = provider.state().saveNow(true); });
  await act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, name: 'Edit during conflict refresh' })));
  await act(async () => { recovery.resolve(); await saving; });
  assert.equal(provider.state().schedule.name, 'Edit during conflict refresh');
  assert.equal(provider.state().conflictQueue.length, 1);
  assert.ok(provider.state().conflictQueue.every(conflict => conflict.local.name === 'Edit during conflict refresh'));
});

test('conflict resolution keeps edits made while its recovery copy is being saved', async t => {
  const recovery = gate();
  let deliver;
  const provider = await mountProvider(t, {
    readLocal: async () => fixture(),
    subscribe: (_uid, callback) => { deliver = callback; return () => {}; },
    saveRecovery: (_data, _uid, reason) => reason.startsWith('before-conflict-choice:') ? recovery.promise : Promise.resolve(),
  });
  await act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, name: 'Conflicting edit' })));
  await act(async () => deliver(newerCloudData(), false));
  assert.equal(provider.state().conflictQueue.length, 1);
  let resolving;
  await act(async () => { resolving = provider.state().handleResolveConflict('existing', 'local'); });
  await act(async () => {
    provider.state().setScheduleDraft(prev => ({ ...prev, name: 'Latest local edit' }));
    provider.state().setGlobalDraft(prev => ({ ...prev, fileLibrary: [{ id: 'new-file' }] }));
  });
  await act(async () => { recovery.resolve(); await resolving; });
  assert.equal(provider.state().schedule.name, 'Latest local edit');
  assert.deepEqual(provider.state().global.fileLibrary, [{ id: 'new-file' }]);
  assert.equal(provider.state().isDirty, true);
});

test('a failed guest read exposes recovery without overwriting existing storage; retry loads the original schedule', async t => {
  let recovered = false;
  const provider = await mountProvider(t, { guest: true, readLocal: async () => {
    if (!recovered) throw new Error('Read unavailable');
    return fixture();
  } });
  assert.equal(provider.state().isLoading, false);
  assert.equal(provider.state().error, 'Read unavailable');
  assert.equal(provider.state().schedules.length, 0);
  assert.deepEqual(provider.writes, []);
  recovered = true;
  await act(async () => provider.state().retryInitialization());
  assert.equal(provider.state().error, null);
  assert.equal(provider.state().schedule.id, 'existing');
  assert.ok(provider.writes.every(write => write.data.schedules.length === 1));
});

test('an unreadable account cache is preserved until retry, including unsynced changes', async t => {
  let recovered = false, cloudReads = 0;
  const provider = await mountProvider(t, {
    readLocal: async () => {
      if (!recovered) throw new Error('Read unavailable');
      return fixture();
    },
    readCloud: async () => { cloudReads++; return null; },
  });
  assert.equal(provider.state().error, 'Read unavailable');
  assert.deepEqual(provider.writes, []);
  assert.equal(cloudReads, 0);
  recovered = true;
  await act(async () => provider.state().retryInitialization());
  assert.equal(provider.state().error, null);
  assert.equal(provider.state().schedule.id, 'existing');
});

test('a failed cloud read cannot persist an empty replacement, and retry restores the server schedule', async t => {
  let recovered = false;
  const provider = await mountProvider(t, { readCloud: async () => {
    if (!recovered) throw new Error('Offline');
    return fixture();
  } });
  assert.equal(provider.state().error, 'Offline');
  assert.equal(provider.state().isDirty, false);
  assert.deepEqual(provider.writes, []);
  recovered = true;
  await act(async () => provider.state().retryInitialization());
  assert.equal(provider.state().error, null);
  assert.equal(provider.state().schedule.id, 'existing');
  assert.equal(provider.writes.length, 1);
  assert.equal(provider.writes[0].scope, 'user-1');
});

test('the first confirmed server snapshot recovers an account that started offline without a local schedule', async t => {
  let deliver;
  const provider = await mountProvider(t, {
    readCloud: async () => { throw new Error('Offline'); },
    subscribe: (_uid, callback) => { deliver = callback; return () => {}; },
  });
  assert.equal(provider.state().error, 'Offline');

  await act(async () => deliver(fixture(), true));
  await act(async () => deliver(fixture(), false, { hasPendingWrites: true }));
  assert.deepEqual(provider.writes, []);
  assert.equal(provider.state().error, 'Offline');

  await act(async () => deliver(fixture(), false));
  assert.equal(provider.state().error, null);
  assert.equal(provider.state().schedule.id, 'existing');
  assert.deepEqual(provider.writes.map(write => write.scope), ['user-1']);
});

test('a disk failure after receiving cloud data retains the fetched schedule instead of creating empty data', async t => {
  const provider = await mountProvider(t, { readCloud: async () => fixture(), failWrite: true });
  assert.equal(provider.state().error, 'Disk unavailable');
  assert.equal(provider.state().schedule.id, 'existing');
  assert.ok(provider.writes.length > 0);
  assert.ok(provider.writes.every(write => write.data.schedules[0]?.id === 'existing'));
});

for (const offline of [false, true]) {
  test(`an empty account recovers from a failed first disk write after ${offline ? 'reconnecting' : 'startup'}`, async t => {
    const clock = captureProviderTimers(t);
    const empty = { global: { ...fixture().global, currentScheduleId: null }, schedules: [] };
    let deliver, writable = false;
    const options = {
      online: !offline, confirmSync: t.mock.fn(),
      readCloud: async () => { if (offline) throw new Error('Unavailable'); return empty; },
      writeLocal: async () => { if (!writable) throw new Error('Unavailable'); },
      subscribe: (_uid, receive) => { deliver = receive; return () => {}; },
    };
    const provider = await mountProvider(t, options);
    if (offline) {
      await provider.connect();
      await act(async () => deliver(empty, false));
    }
    assert.equal(provider.state().error, 'Unavailable');
    assert.equal(options.confirmSync.mock.callCount(), 0);
    writable = true;
    await clock.advance(1000);
    assert.equal(provider.writes.length, 2);
    assert.deepEqual(provider.writes.at(-1), { data: empty, scope: 'user-1' });
    if (!offline) await act(async () => deliver(empty, false));
    assert.equal(provider.state().cloudSyncState, 'synced');
    assert.equal(provider.state().error, null);
    assert.deepEqual(provider.state().schedules, []);
  });
}

test('a successful local startup retry preserves a subscription error received during the first write', async t => {
  const clock = captureProviderTimers(t);
  const writing = gate();
  let deliver, failSubscription, attempts = 0;
  const provider = await mountProvider(t, {
    readCloud: async () => { throw new Error('Offline'); },
    subscribe: (_uid, receive, fail) => { deliver = receive; failSubscription = fail; return () => {}; },
    writeLocal: async () => {
      if (++attempts > 1) return;
      await writing.promise;
      throw new Error('Disk unavailable');
    },
  });
  await provider.connect();
  let pending;
  await act(async () => { pending = deliver(fixture(), false); });
  await act(async () => failSubscription(new Error('Subscription denied')));
  assert.equal(provider.state().error, 'Subscription denied');
  await act(async () => { writing.resolve(); await pending; });
  await clock.advance(1000);
  assert.equal(provider.writes.length, 2);
  assert.equal(provider.state().error, 'Subscription denied');
});

test('persistent startup write errors survive retry and never carry over to a different account', async t => {
  const clock = captureProviderTimers(t);
  const provider = await mountProvider(t, {
    online: true, failWrite: true,
    readCloud: async () => fixture(),
    readLocal: async uid => uid === 'user-2' ? fixture() : null,
  });
  await clock.advance(3000);
  assert.equal(provider.state().error, 'Disk unavailable');
  await act(async () => provider.state().retryInitialization());
  assert.equal(provider.state().error, 'Disk unavailable');
  await provider.refreshUser('user-2');
  const attempts = provider.writes.length;
  await clock.advance(10000);
  assert.equal(provider.writes.length, attempts);
  assert.equal(provider.state().error, null);
  assert.equal(provider.state().user.uid, 'user-2');
});

test('a successful empty read still permits first-run onboarding', async t => {
  const provider = await mountProvider(t, { guest: true });
  assert.equal(provider.state().error, null);
  assert.equal(provider.state().isLoading, false);
  assert.deepEqual(provider.state().schedules, []);
});

test('device theme changes use the provider and preserve unrelated preferences', async t => {
  const provider = await mountProvider(t, { guest: true, readLocal: async () => fixture() });
  await act(async () => {
    provider.state().setGlobalDraft(prev => ({ ...prev, theme: ['dark', 'pastelBlue'] }));
    provider.state().setGlobalDraft(prev => ({ ...prev, theme: ['oled', 'yellow'] }));
  });
  assert.deepEqual(provider.state().global.theme, ['oled', 'yellow']);
  const lastPrefs = provider.prefsWrites.at(-1);
  assert.deepEqual(lastPrefs.theme, ['oled', 'yellow']);
  assert.equal(lastPrefs.language, 'uk');
  assert.equal(lastPrefs.navigationStyle, 'classic');
  assert.equal(lastPrefs.currentScheduleId, 'existing');
});

const i18n = load('src/utils/i18n.js');
const tr = key => i18n.t(key, 'uk');
async function mountImport(t, fetchSharedSchedule, initialCode = '', platform = 'android', usesDialogs = false, fileMocks = {}) {
  const added = [], active = [];
  let closed = 0, focused = 0, tree;
  const mocks = {
    '../../config/scheduleRecognition': { showScheduleRecognition: true },
    '../schedule/recognition/ScheduleRecognition': { default: 'Recognition' },
    '../schedule/ScheduleUpdate': { default: 'ScheduleUpdate' },
    '../ui/CloseButton': 'Button',
    '../../hooks/useAppTheme': () => ({ colors: themes.getColors('light', 'blue') }),
    'react-native': { View: 'View', Text: 'Text', TouchableOpacity: 'Button', Platform: { OS: platform }, StyleSheet: { create: x => x }, Keyboard: { dismiss() {} }, useWindowDimensions: () => ({ width: 390, height: 844 }) },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    '@gorhom/bottom-sheet': { BottomSheetTextInput: 'Input' },
    'expo-document-picker': fileMocks.picker || { getDocumentAsync: async () => ({ canceled: true }) },
    'expo-file-system/legacy': fileMocks.files || {},
    'phosphor-react-native': { CaretLeft: 'CaretLeft', CaretRight: 'CaretRight', DownloadSimple: 'Download', FileArrowUp: 'FileArrowUp', X: 'Close' },
    '../../context/ScheduleProvider': {
      useScheduleData: () => ({ global: {}, lang: 'uk', schedule: fileMocks.active, schedules: fileMocks.schedules, user: fileMocks.user }),
      useScheduleActions: () => ({ followSchedule: fileMocks.follow, addSchedule: async (value, options) => {
        assert.deepEqual(options, { persistLocally: true, select: true });
        added.push(value);
        await fileMocks.save?.(value);
        active.push(value.id);
      } }),
    },
    '../../services/shareService': { MIN_SHARE_CODE_LENGTH: 5, fetchSharedSchedule, requestScheduleAccess: fileMocks.request, getSharedScheduleErrorKey: () => 'common.action_failed' },
    '../schedule/SharedSchedulePreview': 'SharedSchedulePreview',
    '../../hooks/useGuestSignIn': () => null,
    '../ui/SettingsKit/SettingsRow': 'Row',
    '../ui/AppButton': 'Button',
    '../ui/AppSwitch': 'Switch',
    '../../utils/scheduleValidation': { sanitizeImportedSchedule: data => ({ ...data, id: 'imported' }) },
    '../../utils/haptics': { triggerHaptic() {} },
    '../ui/BottomSheet': { __esModule: true, default: 'Sheet', SheetScrollView: 'Scroll' },
    '../ui/MorphingLoader': 'Loader',
    '../../context/BottomSheetPresentationContext': { useBottomSheetPresentation: () => ({ usesDialogs }) },
    '../schedule/ScheduleCodeReveal': 'CodeReveal',
    '../schedule/ShareAuthor': 'ShareAuthor',
  };
  // Keep the lazily loaded component mounted across changes to the task preference.
  mocks['../schedule/LiveScheduleOptions'] = load('src/components/schedule/LiveScheduleOptions.jsx', mocks);
  const Component = load('src/components/modals/ImportScheduleModal.jsx', mocks).default;
  const render = visible => React.createElement(Component, { visible, initialCode, ...fileMocks.props, onClose: () => closed++ });
  await act(async () => { tree = create(render(true), { createNodeMock: node => (node.type === 'Input' ? { focus: () => focused++ } : null) }); });
  t.after(async () => act(async () => tree.unmount()));
  return { root: () => tree.root, added, active, closed: () => closed, focused: () => focused, update: async visible => act(async () => tree.update(render(visible))) };
}
const button = (root, key) => root.findAllByType('Button').find(node => node.props.accessibilityLabel === tr(key) || node.props.label === tr(key));
// Settings rows are mocked, so controls passed as their right content are read from the row's props.
const rowControl = (root, key) => root.findAllByType('Row')
  .flatMap(row => [].concat(row.props.rightContent?.props?.children || []))
  .find(child => child?.props?.accessibilityLabel === tr(key));

test('code import has no scan button and recognition skips the code form and respects the editor target', async t => {
  const code = await mountImport(t);
  assert.equal(code.root().findByType('Input').props.accessibilityLabel, tr('share.enter_code'));
  assert.equal(button(code.root(), 'recognition.add_schedule'), undefined);
  assert.equal(code.root().findAllByType('Recognition').length, 0);
  const active = { id: 'active' };
  for (const scheduleToUpdate of [undefined, null, { id: 'other' }]) {
    const modal = await mountImport(t, undefined, '', 'android', false, {
      active, props: { initialRecognition: true, scheduleToUpdate },
    });
    assert.equal(modal.root().findAllByType('Input').length, 0);
    assert.equal(modal.root().findByType('Sheet').props.initialFocusRef, undefined);
    await act(async () => modal.root().findByType('Recognition').props.onPreview({
      fromFile: true, recognized: true, scheduleName: 'Курс', scheduleData: { id: 'scan', name: 'Курс' },
    }));
    const updates = modal.root().findAllByType('ScheduleUpdate');
    assert.deepEqual(updates.map(row => row.props.current), scheduleToUpdate === null ? [] : [scheduleToUpdate ?? active]);
    await act(async () => button(modal.root(), 'onboarding.create_schedule').props.onPress());
    assert.deepEqual(modal.active, ['scan']);
  }
});

test('only imports from the schedule picker offer Back, while Close exits both steps', async t => {
  const controls = modal => {
    const header = modal.root().findByType('Sheet').props.header;
    const children = React.Children.toArray(header.props.children);
    assert.equal(Object.assign({}, ...header.props.style).flexDirection, 'row');
    assert.equal(children.at(-1).props.accessibilityLabel, tr('common.close'));
    return children;
  };
  for (const initialRecognition of [false, true]) {
    const direct = await mountImport(t, undefined, '', 'ios', false, { props: { initialRecognition } });
    assert.ok(!controls(direct).some(child => child.props.accessibilityLabel === tr('common.back')));
    for (const platform of ['ios', 'android', 'web']) {
      const onBackToPicker = t.mock.fn();
      const modal = await mountImport(t, undefined, '', platform, platform === 'web', {
        props: { initialRecognition, onBackToPicker },
      });
      const [back] = controls(modal);
      assert.equal(back.props.accessibilityLabel, tr('common.back'));
      assert.equal(back.props.icon, 'CaretLeft');
      await act(async () => back.props.onPress());
      assert.equal(onBackToPicker.mock.callCount(), 1);
      assert.equal(modal.closed(), 1);
      assert.equal(modal.added.length, 0);
      await modal.update(false);
      await modal.update(true);
      await act(async () => controls(modal).at(-1).props.onPress());
      assert.equal(modal.closed(), 2);
      assert.equal(onBackToPicker.mock.callCount(), 1);
    }
  }
});

test('recognized preview labels the draft and pins actions outside the scroll area below the iOS header', async t => {
  const modal = await mountImport(t, undefined, '', 'ios', false, {
    active: { id: 'current', name: 'ІПЗ-23-фмб-іст, ІПЗ-24.2-1фмб' },
    props: { initialRecognition: true },
  });
  const root = modal.root();
  await act(async () => root.findByType('Recognition').props.onPreview({
    fromFile: true, recognized: true, scheduleName: 'Курс', scheduleData: { id: 'scan', name: 'Курс' },
  }));
  assert.equal(root.findByType('Scroll').props.underHeader, false);
  assert.equal(root.findByType('Sheet').props.accessibilityLabel, 'Попередній перегляд');
  assert.equal(root.findByType('SharedSchedulePreview').props.draft, true);
  const edit = button(root, 'common.edit');
  const createSchedule = button(root, 'onboarding.create_schedule');
  const actions = edit.parent;
  assert.equal(actions.parent.parent, root.findByType('Sheet'));
  assert.equal(root.findByType('Scroll').findAllByProps({ label: 'Створити розклад' }).length, 0);
  const update = root.findByType('ScheduleUpdate').parent;
  assert.equal(update.parent, root.findByType('SharedSchedulePreview').parent);
  assert.equal(createSchedule.parent, actions);
  assert.equal(update.props.style.width, '100%');
  assert.ok(update.props.style.marginTop > update.props.style.gap);
  assert.ok(Object.assign({}, ...actions.parent.props.style).paddingBottom >= 16);
  assert.ok(actions.props.style.gap >= 8);
  await act(async () => edit.props.onPress());
  assert.equal(root.findByType('Scroll').props.underHeader, true);
  assert.equal(root.findByType('Recognition').props.hidden, false);
  assert.equal(root.findByType('Sheet').props.accessibilityLabel, 'Розпізнавання розкладу');
  assert.equal(button(root, 'onboarding.create_schedule'), undefined);
  assert.equal(modal.added.length, 0);
});

test('live code import hides content and copy actions until the owner grants access', async t => {
  const code = 'LIVE' + 'A'.repeat(28);
  const calls = [];
  const requesting = Promise.withResolvers();
  let access = 'request';
  const modal = await mountImport(t, async () => ({
    live: true, id: code, access, requireApproval: true, allowTasks: true,
  }), code, 'android', false, {
    user: { uid: 'follower', emailVerified: true },
    follow: async (...args) => { calls.push(args); await requesting.promise; return { access: 'pending' }; },
  });
  assert.equal(modal.root().findAllByType('SharedSchedulePreview').length, 0);
  assert.equal(button(modal.root(), 'share.save_copy'), undefined);
  const field = modal.root().findByType('Input');
  assert.equal(field.props.accessibilityLabel, tr('share.request_comment'));
  assert.equal(field.props.maxLength, 300);
  await act(async () => field.props.onChangeText('  Олена Коваль, КН-21  '));
  await act(async () => modal.root().findByType('Row').props.onPress());
  await act(async () => { button(modal.root(), 'share.request_access').props.onPress(); });
  assert.equal(button(modal.root(), 'share.request_access').props.loading, true);
  await act(async () => requesting.resolve());
  assert.deepEqual(calls, [[code, true, { comment: 'Олена Коваль, КН-21' }]]);
  assert.equal(modal.root().findAllByType('Input').length, 0);
  assert.equal(modal.closed(), 0);
  assert.equal(button(modal.root(), 'share.request_access'), undefined);
  access = 'blocked';
  await act(async () => button(modal.root(), 'share.check_request').props.onPress());
  assert.equal(modal.root().findAllByType('Input').length, 0);
  assert.equal(button(modal.root(), 'share.save_copy'), undefined);
  assert.equal(button(modal.root(), 'share.follow'), undefined);
  assert.deepEqual(modal.added, []);
});

test('a declined request can include a new comment that survives a send failure but not closing the sheet', async t => {
  const code = 'E'.repeat(26);
  const calls = [];
  const modal = await mountImport(t, async () => ({
    id: code, access: 'declined', requireSignIn: true, requireApproval: true,
  }), code, 'web', true, {
    user: { uid: 'reader', emailVerified: true },
    request: async (...args) => { calls.push(args); throw new Error('offline'); },
  });
  const field = () => modal.root().findByType('Input');
  await act(async () => field().props.onChangeText('  CS-21  '));
  await act(async () => button(modal.root(), 'share.request_access').props.onPress());
  assert.deepEqual(calls, [['reader', code, 'CS-21']]);
  assert.equal(field().props.value, '  CS-21  ');
  assert.equal(field().props.editable, true);
  await modal.update(false);
  await modal.update(true);
  assert.equal(field().props.value, '');
});

test('dropping a schedule file previews it and only saves after confirmation', async t => {
  const modal = await mountImport(t, () => assert.fail('Local file should not use the share service'), '', 'web');
  const drop = (contents) => modal.root().findByType('div').props.onDrop({
    preventDefault() {}, dataTransfer: { files: [{ size: contents.length, text: async () => contents }] },
  });
  await act(async () => drop('broken JSON'));
  assert.ok(modal.root().findAllByType('Text').some(node => node.props.children === tr('share.import_file_invalid')));
  await act(async () => drop(JSON.stringify({ name: 'Imported timetable' })));
  assert.equal(modal.root().findByType('SharedSchedulePreview').props.schedule.name, 'Imported timetable');
  assert.deepEqual(modal.added, []);
  await act(async () => button(modal.root(), 'share.add_to_account_btn').props.onPress());
  assert.equal(modal.added[0].name, 'Imported timetable');
  assert.deepEqual(modal.active, ['imported']);
});

test('import ignores a late response after closing and reopening the sheet', async t => {
  let resolve;
  const modal = await mountImport(t, () => new Promise(done => { resolve = done; }));
  await act(async () => modal.root().findByType('Input').props.onChangeText('ABCDEFGH'));
  await act(async () => button(modal.root(), 'share.find_btn').props.onPress());
  assert.equal(button(modal.root(), 'share.find_btn').props.disabled, true);
  await act(async () => modal.root().findByType('Sheet').props.onClose());
  await modal.update(false);
  await modal.update(true);
  await act(async () => resolve({ scheduleName: 'Old response', scheduleData: {} }));
  assert.equal(modal.root().findByType('Input').props.value, '');
  assert.equal(button(modal.root(), 'share.add_to_account_btn'), undefined);
  assert.deepEqual(modal.added, []);
});

test('short access codes use the service minimum and the field describes validation errors', async t => {
  const requests = [];
  const modal = await mountImport(t, async code => { requests.push(code); return { scheduleName: 'Shared', scheduleData: {} }; });
  const input = () => modal.root().findByType('Input');
  await act(async () => input().props.onChangeText('abc1'));
  assert.equal(input().props.value, 'ABC1');
  assert.equal(button(modal.root(), 'share.find_btn').props.disabled, false, 'the button can be pressed to learn what is missing');
  await act(async () => button(modal.root(), 'share.find_btn').props.onPress());
  assert.deepEqual(requests, []);
  const message = i18n.t('share.code_too_short', 'uk', { count: 5 });
  assert.equal(message, 'Код має містити щонайменше 5 символів.');
  const alert = modal.root().findAllByType('Text').find(node => node.props.children === message);
  assert.equal(input().props['aria-invalid'], true);
  assert.equal(input().props['aria-describedby'], alert.props.nativeID);
  await act(async () => input().props.onChangeText('abc12'));
  assert.ok(!modal.root().findAllByType('Text').some(node => node.props.children === message), 'typing clears the message');
  await act(async () => button(modal.root(), 'share.find_btn').props.onPress());
  assert.deepEqual(requests, ['ABC12']);
});

test('after a failed search the code field keeps focus, so typing goes on without another click', async t => {
  const modal = await mountImport(t, async () => { throw new Error('Not found'); });
  const input = () => modal.root().findByType('Input');
  assert.deepEqual([input().props.blurOnSubmit, input().props.submitBehavior], [false, 'submit'], 'Enter does not take the focus away');
  await act(async () => input().props.onChangeText('ABC'));
  await act(async () => input().props.onSubmitEditing());
  assert.equal(modal.focused(), 1, 'a code too short hands the field back');
  await act(async () => input().props.onChangeText('ABCDEFGH'));
  await act(async () => input().props.onSubmitEditing());
  assert.ok(modal.root().findAllByType('Text').some(node => node.props.children === tr('common.action_failed')));
  assert.equal(modal.focused(), 2, 'so does a code that was not found');
});

test('in a dialog the code form keeps its own height and the preview gets the tall one', async t => {
  const modal = await mountImport(t, async () => ({ scheduleName: 'Shared', scheduleData: {} }), '', 'web', true);
  const sheet = () => modal.root().findByType('Sheet').props;
  assert.equal(sheet().snapPoints.length, 1);
  assert.equal(sheet().initialSnapIndex, 0);
  await act(async () => modal.root().findByType('Input').props.onChangeText('ABCDEFGH'));
  await act(async () => button(modal.root(), 'share.find_btn').props.onPress());
  assert.deepEqual([sheet().snapPoints, sheet().initialSnapIndex], [['72%', '94%'], 1]);
});

test('repeated presses import a schedule once and select the imported schedule', async t => {
  const modal = await mountImport(t, async () => ({ scheduleName: 'Shared', ownerName: 'Teacher', scheduleData: {} }), 'ABCDE');
  assert.equal(modal.root().findByType('ShareAuthor').props.share.ownerName, 'Teacher');
  const importButton = button(modal.root(), 'share.add_to_account_btn');
  await act(async () => { importButton.props.onPress(); importButton.props.onPress(); });
  assert.equal(modal.added.length, 1);
  assert.deepEqual(modal.active, ['imported']);
  assert.equal(modal.closed(), 1);
});

test('import errors retain the code and restore the search action', async t => {
  const modal = await mountImport(t, async () => { throw new Error('Offline'); }, 'ABCDE');
  assert.equal(modal.root().findByType('Input').props.value, 'ABCDE');
  assert.equal(button(modal.root(), 'share.find_btn').props.disabled, false);
  assert.ok(modal.root().findAllByType('Text').some(node => node.props.children === tr('common.action_failed')));
});

test('import waits for local persistence and retries the same copy after a write failure', async t => {
  const write = gate();
  let attempts = 0;
  const modal = await mountImport(t, async () => ({ scheduleName: 'Shared', scheduleData: {} }), 'ABCDE', 'android', false, {
    save: () => ++attempts === 1 ? write.promise.then(() => { throw new Error('Disk unavailable'); }) : undefined,
  });
  const add = () => button(modal.root(), 'share.add_to_account_btn');
  await act(async () => { void add().props.onPress(); });
  assert.equal(add().props.loading, true);
  assert.equal(modal.closed(), 0);
  await act(async () => write.resolve());
  assert.equal(modal.closed(), 0);
  assert.equal(add().props.loading, false);
  assert.ok(modal.root().findAllByType('Text').some(node => node.props.children === tr('share.import_save_failed')));
  await act(async () => add().props.onPress());
  assert.equal(modal.added[0], modal.added[1]);
  assert.equal(modal.closed(), 1);
});

test('an imported schedule is distinguishable from existing schedules with the same name', async t => {
  const modal = await mountImport(t, async () => ({ scheduleName: 'Курс', scheduleData: {} }), 'ABCDE', 'android', false, {
    schedules: [{ name: 'Курс' }, { name: 'Курс — копія' }],
  });
  assert.ok(modal.root().findAllByType('Text').some(node => node.props.children === 'Курс — копія (2)'));
  await act(async () => button(modal.root(), 'share.add_to_account_btn').props.onPress());
  assert.equal(modal.added[0].name, 'Курс — копія (2)');
});

test('numeric buildings and rooms are distinguishable in both locales', () => {
  const { formatLessonLocation } = load('src/utils/scheduleDisplay.js');
  assert.equal(formatLessonLocation('3', '204', 'uk'), 'ауд. 204, корп. 3');
  assert.equal(formatLessonLocation('3', '204A', 'en'), 'Room 204A, Bldg 3');
  assert.equal(formatLessonLocation('', 'Dance studio', 'en'), 'Dance studio');
});

function motionMocks(calls = {}) {
  calls.animations ??= [];
  const animate = kind => (toValue, config) => { calls.animations.push({ kind, toValue, ...config }); return toValue; };
  return {
    'react-native-reanimated': {
      __esModule: true, default: { View: 'AnimatedView' }, Easing: { out: x => x, cubic: 1 }, runOnJS: fn => fn,
      useSharedValue: initial => React.useState(() => ({ value: initial }))[0],
      useAnimatedStyle: style => ({ get transform() { return style().transform; } }),
      withTiming: animate('timing'), withSpring: animate('spring'),
    },
    'react-native-gesture-handler': {
      Gesture: { Pan: () => {
        const handlers = {};
        const chain = new Proxy({}, { get: (_, key) => key === 'handlers' ? handlers : value => { handlers[key] = value; return chain; } });
        return chain;
      } },
      GestureDetector: ({ gesture, children }) => { calls.gesture = gesture.handlers; return children; },
    },
  };
}

class AnimatedValue {
  constructor(value) { this.value = value; this.listeners = new Map(); }
  setValue(value) { this.value = value; for (const callback of this.listeners.values()) callback({ value }); }
  addListener(callback) { const id = String(this.listeners.size); this.listeners.set(id, callback); return id; }
  removeListener(id) { this.listeners.delete(id); }
  stopAnimation() {}
  interpolate({ inputRange, outputRange }) {
    const index = Math.max(0, inputRange.findIndex((value, i) => this.value <= value && i > 0) - 1);
    if (this.value >= inputRange.at(-1)) return outputRange.at(-1);
    if (typeof outputRange[index] !== 'number') return outputRange[index];
    const fraction = Math.max(0, (this.value - inputRange[index]) / (inputRange[index + 1] - inputRange[index]));
    return outputRange[index] + (outputRange[index + 1] - outputRange[index]) * fraction;
  }
}

test('segmented controls use readable labels for both default and explicitly supplied accent backgrounds', async t => {
  const Component = load('src/components/ui/TabSwitcher.jsx', {
    ...motionMocks(),
    'react-native': { View: 'View', Text: 'Text', Pressable: 'Button', StyleSheet: { create: x => x }, Platform: { OS: 'android', select: options => options.android ?? options.default }, Animated: { Value: AnimatedValue }, Easing: {} },
    '../../context/ScheduleProvider': { useOptionalScheduleData: () => null },
    '../../utils/haptics': { triggerHaptic() {} }, '../../hooks/useReducedMotionPreference': () => true,
  }).default;
  const colors = themes.getColors('dark', 'pastelYellow');
  let tree;
  for (const background of [undefined, colors.accentColor, colors.backgroundColor2, 'transparent']) {
    await act(async () => {
      const element = React.createElement(Component, { tabs: [{ id: 'first', label: 'First' }], activeTab: 'first', onTabPress() {}, themeColors: colors, activeTabBackgroundColor: background });
      if (tree) tree.update(element);
      else tree = create(element);
    });
    const labelColor = Object.assign({}, ...tree.root.findByType('Text').props.style).color;
    assert.equal(labelColor, !background ? colors.accentTextColor
      : background === colors.accentColor ? colors.textOnAccent : colors.textColor);
  }
  t.after(async () => act(async () => tree.unmount()));
});

test('the web tab switcher keeps a single Tab stop and selects tabs from the keyboard', async t => {
  const focus = [];
  const Component = load('src/components/ui/TabSwitcher.jsx', {
    ...motionMocks(),
    'react-native': {
      View: 'View', Text: 'Text', Pressable: 'Pressable', StyleSheet: { create: x => x },
      Platform: { OS: 'web', select: options => options.web ?? options.default },
      Animated: { Value: AnimatedValue }, Easing: {},
    },
    '../../context/ScheduleProvider': { useOptionalScheduleData: () => null },
    '../../utils/haptics': { triggerHaptic() {} }, '../../hooks/useReducedMotionPreference': () => true,
  }).default;
  const tabs = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }];
  const selections = [];
  function Controlled() {
    const [activeTab, setActiveTab] = React.useState(null);
    return React.createElement(Component, {
      tabs, activeTab, themeColors: themes.getColors('dark', 'blue'),
      onTabPress(id) { selections.push(id); setActiveTab(id); },
    });
  }
  let tree;
  await act(async () => {
    tree = create(React.createElement(Controlled), {
      createNodeMock: node => ({ focus: options => focus.push([node.props.accessibilityLabel, options]) }),
    });
  });
  t.after(async () => act(async () => tree.unmount()));
  const buttons = () => tree.root.findAllByType('Pressable');
  const tabIndices = () => buttons().map(button => button.props.tabIndex);
  const key = async (index, value, repeat = false) => {
    let prevented = false;
    await act(async () => buttons()[index].props.onKeyDown({
      key: value, repeat, preventDefault() { prevented = true; }, stopPropagation() {},
    }));
    assert.equal(prevented, true);
  };
  assert.deepEqual(tabIndices(), [0, -1, -1]);
  await key(0, ' ');
  await key(0, 'ArrowLeft');
  assert.deepEqual(tabIndices(), [-1, -1, 0]);
  await key(2, 'ArrowRight');
  await key(0, 'End');
  await key(2, 'Home');
  await key(0, ' ', true);
  assert.deepEqual(selections, ['a', 'c', 'a', 'c', 'a']);
  assert.deepEqual(focus, ['C', 'A', 'C', 'A'].map(label => [label, { preventScroll: true }]));
});

test('web consent links open their documents with Enter or Space', async t => {
  const opened = [];
  const TermsCheckbox = load('src/components/privacy/TermsCheckbox.jsx', {
    'react-native': { View: 'View', Text: 'Text', Platform: { OS: 'web' }, StyleSheet: { create: x => x } },
    'phosphor-react-native': { Square: 'Square', CheckSquare: 'CheckSquare' },
    '../ui/SelectionButton': 'Checkbox', '../../utils/haptics': { triggerHaptic() {} },
  }).default;
  let tree;
  await act(async () => {
    tree = create(React.createElement(TermsCheckbox, {
      lang: 'en', colors: themes.getColors('light', 'blue'), onOpenDocument: value => opened.push(value),
      onToggle: () => assert.fail('a document link should leave consent unchanged'),
    }));
  });
  t.after(async () => act(async () => tree.unmount()));
  const links = tree.root.findAllByType('Text').filter(node => node.props.accessibilityRole === 'link');
  assert.deepEqual(links.map(link => link.props.tabIndex), [0, 0]);
  let prevented = 0;
  const key = (value, repeat = false) => ({
    key: value, repeat, preventDefault() { prevented++; }, stopPropagation() {},
  });
  links[0].props.onKeyDown(key('Enter'));
  links[1].props.onKeyDown(key(' '));
  links[1].props.onKeyDown(key(' ', true));
  assert.deepEqual(opened, ['privacy', 'terms']);
  assert.equal(prevented, 3);
});

async function mountOnboarding(t, platform = 'android', options = {}) {
  const added = [], alerts = [], scrolls = [], restored = [], announcements = [], focusedHeadings = [];
  const globalUpdates = [];
  let gestures, back, tree;
  const Component = load('src/pages/Onboarding/OnboardingWizard.jsx', {
    '../../config/scheduleRecognition': { showScheduleRecognition: !!options.onRecognizeSchedule },
    '../Schedule/components/WeekGrid': 'WeekGrid',
    './PlanItWordmark': {},
    '../../hooks/useAppTheme': () => ({ mode: 'light', colorScheme: 'light', colors: themes.getColors('light', 'blue') }),
    'react-native': {
      View: 'View', Text: 'Text', TextInput: 'Input', Pressable: 'Button', TouchableOpacity: 'Button',
      StyleSheet: { create: x => x }, Platform: { OS: platform }, useWindowDimensions: () => ({ width: 390 }), useColorScheme: () => 'light',
      Dimensions: { get: () => ({ width: 390, height: 844 }) },
      Keyboard: { dismiss() {} },
      AccessibilityInfo: { announceForAccessibility: value => announcements.push(value) },
      BackHandler: { addEventListener(_, callback) { back = callback; return { remove() {} }; } },
      PanResponder: { create(callbacks) { gestures = callbacks; return { panHandlers: {} }; } },
      Animated: { Value: AnimatedValue, View: 'AnimatedView', ScrollView: 'Scroll', createAnimatedComponent: x => x, event: () => () => {} },
    },
    'expo-crypto': { randomUUID: () => 'onboarded' },
    '@react-native-community/datetimepicker': 'TimePicker',
    'phosphor-react-native': new Proxy({}, { get: (_, key) => key }),
    'react-native-safe-area-context': {
      useSafeAreaInsets: () => ({ top: 24, bottom: 20, left: 0, right: 0 }), useSafeAreaFrame: () => ({ width: 390, height: 844 }),
    },
    '../../context/ScheduleProvider': {
      useScheduleData: () => ({ lang: 'uk', global: {}, guest: Boolean(options.guest), deletedSchedules: options.deleted || [] }),
      useScheduleActions: () => ({ addSchedule: data => added.push(data), setGlobalDraft: update => globalUpdates.push(update({})), restoreSchedule: async id => {
        restored.push(id);
        if (options.failRestore) throw new Error('Disk full');
      } }),
    },
    '../context/ScheduleProvider': {
      useScheduleData: () => ({ lang: 'uk', global: {}, guest: Boolean(options.guest), deletedSchedules: options.deleted || [] }),
      useScheduleActions: () => ({ setGlobalDraft() {} }),
    },
    '../../hooks/useGuestSignIn': () => options.onExitGuest || null,
    '../../hooks/useKeyboardInset': () => ({ inset: 0, visible: false, ...options.keyboard }),
    '../../context/AppDialogContext': { useAppDialog: () => ({ alert: async (options) => alerts.push(options) }) },
    '../context/AppDialogContext': { useAppDialog: () => ({ alert: async (options) => alerts.push(options) }) },
    '../../components/ui/GradientBackground': props => React.createElement(props.component || 'View', props),
    '../../components/ui/TabSwitcher': 'Tabs',
    './TabSwitcher': 'Tabs', './IconButton': 'IconButton',
    './ui/TabSwitcher': 'Tabs', './ui/SettingsKit/SettingsGroup': 'Group', './ui/SettingsKit/SettingsRow': 'Row', '../utils/haptics': { triggerHaptic() {} },
    './ui/AdvancedColorPicker': 'ColorPicker', './ScheduleIcon': 'ScheduleIcon', './ScheduleIconPickerSheet': 'IconPicker',
    './CalendarSheet/CalendarSheet': 'Calendar', './ui/AppSwitch': 'Switch',
    '../hooks/useNotificationAccess': () => ({ enableNotifications: async () => true }),
    '../../components/CalendarSheet/CalendarSheet': 'Calendar',
    '../../components/ui/AppBlur': 'Blur', '../../components/ui/EdgeGradientScrim': { __esModule: true, default: 'EdgeScrim', HEADER_FADE_EXTENT: 48 }, '../../components/ui/ScrollEdgeBackground': 'ScrollEdge', '../../components/ui/AppSwitch': 'Switch',
    '../../components/ui/SettingsKit/SettingsGroup': 'Group', '../../components/ui/SettingsKit/SettingsRow': 'Row', '../../components/ui/SettingsKit/SettingsActionRow': 'Action',
    '../../utils/haptics': { triggerHaptic() {} },
    '../../hooks/useReducedMotionPreference': () => true,
  }).default;
  await act(async () => {
    tree = create(React.createElement(Component, {
      onRecognizeSchedule: options.onRecognizeSchedule, onImportSchedule: options.onImportSchedule,
    }), {
      createNodeMock(node) {
        if (node.type === 'Scroll') return { scrollTo: options => scrolls.push(options) };
        if (node.props.tabIndex === -1) return { focus: options => focusedHeadings.push([node.props.children, options]) };
        return null;
      },
    });
  });
  t.after(async () => act(async () => tree.unmount()));
  return { root: () => tree.root, gestures: () => gestures, back: () => back(), added, alerts, scrolls, restored, announcements, focusedHeadings, globalUpdates };
}

test('the welcome screen separates photos and files from manual creation and friend codes', async t => {
  const calls = [];
  const wizard = await mountOnboarding(t, 'android', {
    onRecognizeSchedule: () => calls.push('scan'), onImportSchedule: () => calls.push('code'),
  });
  const scan = wizard.root().findByProps({ testID: 'onboarding-recognize' });
  assert.equal(scan.props.label, 'Додати з фото чи файлу');
  assert.ok(button(wizard.root(), 'onboarding.create_manually'));
  await act(async () => scan.props.onPress());
  await act(async () => wizard.root().findByProps({ testID: 'onboarding-import-schedule' }).props.onPress());
  assert.deepEqual(calls, ['scan', 'code']);
});

test('after every schedule was deleted, onboarding offers the deleted ones back, newest first', async t => {
  const deleted = [{ id: 'old', name: 'Старий', deletedAt: 1, schedule: [] }, { id: 'new', name: 'Новий', deletedAt: 2, schedule: [] }];
  const wizard = await mountOnboarding(t, 'android', { deleted });
  const rows = () => wizard.root().findByProps({ testID: 'onboarding-deleted-schedules' }).findAllByType('Row');
  assert.deepEqual(rows().map(row => row.props.label), ['Відновити «Новий»', 'Відновити «Старий»']);
  await act(async () => { rows()[0].props.onPress(); rows()[1].props.onPress(); });
  assert.deepEqual(wizard.restored, ['new'], 'a second press waits for the first restore');
  assert.equal(rows()[1].props.disabled, false);
});

test('a failed restore from onboarding says so and can be retried', async t => {
  const wizard = await mountOnboarding(t, 'android', { deleted: [{ id: 'one', name: 'Курс', schedule: [] }], failRestore: true });
  const row = () => wizard.root().findByProps({ testID: 'onboarding-deleted-schedules' }).findAllByType('Row')[0];
  await act(async () => row().props.onPress());
  assert.equal(wizard.alerts[0].message, i18n.t('common.action_failed', 'uk'));
  assert.equal(row().props.disabled, false);
});

function advanceOnboarding(wizard) {
  const action = wizard.root().findAllByType('Button').filter(node => [
    'onboarding.create_manually', 'onboarding.create_schedule', 'onboarding.next', 'common.done',
  ].map(key => i18n.t(key, 'uk')).includes(node.props.accessibilityLabel)).at(-1);
  if (action.props.accessibilityLabel === i18n.t('onboarding.create_schedule', 'uk')) {
    return button(wizard.root(), 'onboarding.customize_schedule').props.onPress();
  }
  return action.props.onPress();
}

test('pagination stretches between pages, clamps overscroll and snaps with reduced motion', async t => {
  const Dots = load('src/components/ui/PaginationDots.jsx', {
    'react-native': { Animated: { View: 'Marker' }, View: 'View', Pressable: 'Button',
      Platform: { OS: 'web' }, StyleSheet: { create: style => style } },
  }).default;
  const render = (page, reduced = false) => React.createElement(Dots, {
    labels: ['one', 'two', 'three'], activeIndex: Math.round(page),
    position: reduced ? null : new AnimatedValue(page), themeColors: themes.getColors('light', 'blue'),
  });
  let tree;
  await act(async () => { tree = create(render(0)); });
  t.after(() => act(async () => tree.unmount()));
  const edges = async (page, reduced) => {
    await act(async () => tree.update(render(page, reduced)));
    return tree.root.findAllByType('Marker').map(node => node.props.style[1].transform[0].translateX);
  };
  const [pitch, right] = await edges(1);
  assert.equal(right, pitch);
  assert.deepEqual(await edges(-0.2), [0, 0]);
  assert.deepEqual(await edges(0.5), [pitch / 4, 3 * pitch / 4]);
  assert.deepEqual(await edges(2.2), [2 * pitch, 2 * pitch]);
  assert.deepEqual(await edges(1.6, true), [2 * pitch]);
});

test('onboarding dots follow the quick path, reveal optional steps and allow going back', async t => {
  const wizard = await mountOnboarding(t);
  const dots = () => wizard.root().findAllByType('Button').filter(node => node.props.accessibilityState?.selected != null
    && node.props.accessibilityRole === 'button');
  assert.deepEqual(dots().map(node => node.props.accessibilityLabel), ['Перше налаштування', 'Створіть свій перший розклад']);
  await act(async () => dots()[1].props.onPress());
  assert.equal(dots()[1].props.accessibilityState.selected, true);
  await act(async () => advanceOnboarding(wizard));
  assert.equal(dots().length, 5);
  assert.equal(dots()[2].props.accessibilityState.selected, true);
  await act(async () => dots()[0].props.onPress());
  assert.equal(dots().length, 5);
  assert.equal(dots()[0].props.accessibilityState.selected, true);
  assert.deepEqual(wizard.added, []);
});

test('onboarding focuses the new heading on web and announces it on Android', async t => {
  const web = await mountOnboarding(t, 'web');
  const android = await mountOnboarding(t, 'android');
  assert.deepEqual(web.focusedHeadings, []);
  assert.deepEqual(android.announcements, []);
  await act(async () => advanceOnboarding(web));
  await act(async () => advanceOnboarding(android));
  const heading = i18n.t('onboarding.welcome_title', 'uk');
  assert.deepEqual(web.focusedHeadings, [[heading, { preventScroll: true }]]);
  assert.deepEqual(web.announcements, []);
  assert.deepEqual(android.announcements, [heading]);
});

test('leaving a long timing step resets scrolling and restores the next step’s own height on Android', async t => {
  const wizard = await mountOnboarding(t);
  const steps = wizard.root().findAllByType('AnimatedView').filter(node => node.props.onLayout && 'pointerEvents' in node.props);
  await act(async () => steps[3].props.onLayout({ nativeEvent: { layout: { height: 1600 } } }));
  for (let i = 0; i < 3; i++) await act(async () => advanceOnboarding(wizard));
  const height = () => wizard.root().findAllByType('AnimatedView').map(node => Object.assign({}, ...(Array.isArray(node.props.style) ? node.props.style : [node.props.style]))).find(style => typeof style.height === 'number' && style.width === 390).height;
  assert.equal(height(), 1600);
  await act(async () => advanceOnboarding(wizard));
  assert.equal(height(), 400);
  assert.deepEqual(wizard.scrolls.at(-1), { y: 0, animated: false });
});

test('onboarding keeps its buttons and the field being typed in above the keyboard', async t => {
  const keyboard = {};
  const wizard = await mountOnboarding(t, 'android', { keyboard });
  await act(async () => advanceOnboarding(wizard));
  const style = node => Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean));
  const page = () => style(wizard.root().findAllByType('View')[0]);
  const fields = () => style(wizard.root().findByType('Scroll'));
  const next = () => button(wizard.root(), 'onboarding.create_schedule').parent;
  const buttonsPadding = () => {
    let node = next();
    while (style(node).position !== 'absolute') node = node.parent;
    return style(node).paddingBottom;
  };
  assert.deepEqual([page().paddingBottom, fields().marginBottom, buttonsPadding()], [0, undefined, 30]);
  Object.assign(keyboard, { inset: 336, visible: true });
  await act(async () => next().props.onLayout?.({ nativeEvent: { layout: { height: 52 } } }));
  assert.equal(page().paddingBottom, 336);
  assert.equal(buttonsPadding(), 16, 'the keyboard covers the navigation bar, so the buttons sit right above it');
  assert.equal(fields().marginBottom, 52 + 16 + 16, 'the fields end where the buttons begin');
});

test('onboarding exposes navigation immediately, Android Back returns a step, and swiping past the last step cannot create a schedule', async t => {
  const wizard = await mountOnboarding(t);
  assert.notEqual(button(wizard.root(), 'onboarding.create_manually').props.disabled, true);
  await act(async () => advanceOnboarding(wizard));
  await act(async () => assert.equal(wizard.back(), true));
  assert.equal(button(wizard.root(), 'common.back').props.disabled, true);
  for (let i = 0; i < 4; i++) await act(async () => advanceOnboarding(wizard));
  await act(async () => {
    wizard.gestures().onPanResponderGrant();
    wizard.gestures().onPanResponderMove({}, { dx: -400 });
    wizard.gestures().onPanResponderRelease({}, { dx: -400, vx: -1 });
  });
  assert.deepEqual(wizard.added, []);
  const done = button(wizard.root(), 'common.done');
  await act(async () => { done.props.onPress(); done.props.onPress(); });
  assert.equal(wizard.added.length, 1);
});

test('onboarding preserves a zero-minute break when committing the schedule', async t => {
  const wizard = await mountOnboarding(t);
  const input = wizard.root().findAllByType('Input').find(node => node.props.accessibilityLabel === i18n.t('settings.schedule_editor.timing.break_after', 'uk', { number: 1 }));
  await act(async () => input.props.onChangeText('0'));
  for (let i = 0; i < 4; i++) await act(async () => advanceOnboarding(wizard));
  await act(async () => button(wizard.root(), 'common.done').props.onPress());
  assert.equal(wizard.added[0].breaks[0], 0);
});

test('manual onboarding can create a schedule after identity and duration without the advanced steps', async t => {
  const wizard = await mountOnboarding(t, 'web');
  await act(async () => button(wizard.root(), 'onboarding.create_manually').props.onPress());
  const duration = wizard.root().findAllByType('Tabs').find(node => node.props.tabs.some(tab => tab.id === '45'));
  await act(async () => duration.props.onTabPress('45'));
  await act(async () => button(wizard.root(), 'onboarding.create_schedule').props.onPress());
  assert.equal(wizard.added.length, 1);
  assert.equal(wizard.added[0].duration, 45);
  assert.equal(Object.hasOwn(wizard.added[0], 'reminder'), false);
  assert.deepEqual(wizard.added[0].slotDurations, [45, 45, 45, 45, 45, 45]);
  assert.ok(wizard.added[0].name);
  assert.ok(wizard.added[0].starting_week);
});

test('onboarding saves independently edited lesson durations and the requested number of slots', async t => {
  const wizard = await mountOnboarding(t);
  const duration = wizard.root().findAllByType('Input').find(node => node.props.accessibilityLabel === i18n.t('settings.schedule_editor.timing.slot_duration', 'uk', { number: 2 }));
  await act(async () => duration.props.onChangeText('45'));
  await act(async () => button(wizard.root(), 'settings.schedule_editor.timing.add').props.onPress());
  for (let i = 0; i < 4; i++) await act(async () => advanceOnboarding(wizard));
  await act(async () => button(wizard.root(), 'common.done').props.onPress());
  assert.deepEqual(wizard.added[0].slotDurations, [80, 45, 80, 80, 80, 80, 80]);
  assert.equal(wizard.added[0].breaks.length, 6);
});

for (const duration of ['999', '0', '']) {
test(`onboarding refuses an invalid lesson duration: ${duration || 'empty'}`, async t => {
  const wizard = await mountOnboarding(t);
  const row = wizard.root().findAllByType('Row').find(node => node.props.label === tr('settings.menu.duration.title'));
  await act(async () => row.props.onPress());
  const input = wizard.root().findAllByType('Input').find(node => node.props.accessibilityLabel === tr('settings.schedule_editor.timing.all_durations'));
  await act(async () => input.props.onChangeText(duration));
  for (let i = 0; i < 4; i++) await act(async () => advanceOnboarding(wizard));
  await act(async () => button(wizard.root(), 'common.done').props.onPress());
  assert.deepEqual(wizard.added, []);
  assert.equal(wizard.alerts.length, 1);
  assert.ok(button(wizard.root(), 'onboarding.next'));
});
}

test('all Orbit landscapes extend their scenery as the container changes, keeping details in proportion', async t => {
  const names = Object.keys(premiumThemes);
  const Landscape = load('src/components/ThemeLandscape.jsx', {
    'react-native': { View: 'View', Image: 'Image', StyleSheet: { create: x => x } },
    'react-native-svg': { __esModule: true, default: 'Svg', G: 'G', Circle: 'Circle', Path: 'Path',
      Defs: 'Defs', LinearGradient: 'Gradient', Stop: 'Stop' },
    '../config/orbitBackdrops': { orbitBackdrops: Object.fromEntries(names.map(key => [key, key])) },
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Landscape)); });
  t.after(() => act(async () => tree.unmount()));
  assert.equal(tree.toJSON(), null);
  const layout = (width, height) => act(async () => {
    tree.root.findByType('View').props.onLayout({ nativeEvent: { layout: { width, height } } });
  });
  for (const name of names) {
    await act(async () => tree.update(React.createElement(Landscape, { name })));
    assert.equal(tree.root.findByType('Image').props.source, name);
    assert.equal(tree.root.findByType('Image').props.resizeMode, 'contain');
    await layout(768, 320);
    const scene = () => tree.root.findByType('Svg');
    assert.equal(scene().props.viewBox, '0 0 384 160');
    assert.equal(scene().props.preserveAspectRatio, 'xMidYMax meet');
    const paths = () => scene().findAllByType('Path').map(node => node.props.d);
    const tablet = paths();
    await layout(3440, 378);
    assert.equal(scene().props.viewBox, '0 0 1457 160');
    const wide = paths();
    assert.ok(wide.some(d => d.endsWith('V160H0Z') && !tablet.includes(d)), name + ' extends its terrain');
    assert.ok(tablet.some(d => wide.includes(d)), name + ' retains its original detail');
    await layout(0, 0);
    assert.equal(scene().props.viewBox, '0 0 1457 160');
    await layout(390, 195);
    assert.equal(tree.root.findByType('Image').props.source, name);
  }
});

test('every Orbit motion loops, respects system and navigation state and stops with the switch', async t => {
  const names = Object.keys(premiumThemes);
  let focused = true, reduced = false, tree;
  const states = [];
  const listeners = new Set();
  const motion = {
    AmbientView: 'Detail',
    createAmbientClocks: durations => ({
      clocks: Object.fromEntries(Object.keys(durations).map(key => [key, { interpolate: range => range }])),
      update: state => states.push(state),
    }),
  };
  const Landscape = load('src/components/ThemeLandscape.jsx', {
    'react-native': {
      View: 'View', Image: 'Image', StyleSheet: { create: x => x },
      AppState: { currentState: 'active', addEventListener: (_, fn) => {
        listeners.add(fn);
        return { remove: () => listeners.delete(fn) };
      } },
    },
    'react-native-svg': { __esModule: true, default: 'Svg', Circle: 'Circle', Path: 'Path' },
    '@react-navigation/native': { useIsFocused: () => focused },
    '../hooks/useReducedMotionPreference': () => reduced,
    '../config/orbitBackdrops': { orbitBackdrops: Object.fromEntries(names.map(key => [key, key])) },
    '../pages/Settings/ambientMotion': motion, './ambientMotion': motion,
  }).default;
  const render = (name, animate = true) => React.createElement(Landscape, { name, animate });
  await act(async () => { tree = create(render('midnight')); });
  t.after(() => act(async () => tree.unmount()));
  await act(async () => tree.root.findByType('View').props.onLayout({ nativeEvent: { layout: { width: 390, height: 195 } } }));
  const details = () => tree.root.findAllByType('Detail');
  const artwork = new Set();
  for (const name of names) {
    await act(async () => tree.update(render(name)));
    assert.equal(listeners.size, 1);
    assert.ok(details().length > 0, name);
    const shapes = tree.root.findAll(node => node.type === 'Path' || node.type === 'Circle');
    assert.ok(shapes.length > 0, name);
    artwork.add(shapes.map(({ props }) => props.d ?? [props.cx, props.cy, props.r].join(',')).join(' '));
    for (const { props: { style } } of details()) {
      for (const curve of [style.opacity, ...style.transform.flatMap(op => Object.values(op))]) {
        assert.equal(curve.outputRange[0], curve.outputRange.at(-1), name + ' closes the loop');
        assert.ok(curve.outputRange.every(value => Number.isFinite(parseFloat(value))));
      }
      assert.ok(style.opacity.outputRange.every(value => value >= 0 && value <= 1));
      assert.ok(new Set(style.opacity.outputRange).size > 1, name);
    }
  }
  assert.equal(artwork.size, names.length);
  for (const listener of listeners) listener('background');
  assert.equal(states.at(-1), 'background');
  for (const listener of listeners) listener('active');
  assert.equal(states.at(-1), 'active');
  for (const [focus, reduce, enabled] of [[false, false, true], [true, true, true], [true, false, false]]) {
    focused = focus;
    reduced = reduce;
    await act(async () => tree.update(render('pine', enabled)));
    assert.equal(details().length, 0);
    assert.equal(listeners.size, 0);
    assert.equal(tree.root.findByType('Image').props.source, 'pine');
    focused = true;
    reduced = false;
    await act(async () => tree.update(render('midnight')));
    assert.ok(details().length > 0);
  }
});

async function mountThemeScreen(t, platform = 'ios', initial = { theme: ['light', 'blue'] }, lang = 'uk', { dialog = true, orbit = false } = {}) {
  const updates = [], routes = [];
  let orbitAnimations = true;
  let value = initial, accentPreview = null, tree, changes, guard, warnings = 0;
  const setAccentPreview = next => {
    accentPreview = typeof next === 'function' ? next(accentPreview) : next;
    tree?.update(render());
  };
  const previewTheme = () => [value.theme[0], accentPreview ?? value.theme[1]];
  const presentation = {
    dialog,
    embedded: dialog,
    registerUnsavedChanges: actions => { changes = actions; return () => { changes = null; }; },
    warnUnsavedChanges: () => { warnings++; },
  };
  const Component = load('src/pages/Settings/components/preferences/ThemeSettings.jsx', {
    'react-native': { View: 'View', Text: 'Text', Image: 'Image', Pressable: 'Button', StyleSheet: { create: x => x, hairlineWidth: 1 }, Platform: { OS: platform } },
    '../config/orbitBackdrops': { orbitBackdrops: Object.fromEntries(Object.keys(premiumThemes).map(key => [key, key])) },
    './ThemeLandscapeMotion': { __esModule: true, default: 'LandscapeMotion' },
    '@react-navigation/native': {
      useFocusEffect: callback => React.useEffect(callback, [callback]),
      usePreventRemove: (enabled, callback) => { guard = { enabled, callback }; },
    },
    '../../../../components/ui/TabSwitcher': 'Tabs',
    'phosphor-react-native': new Proxy({ PencilSimple: 'Pencil' }, { get: (icons, key) => icons[key] ?? key }),
    '../../../../context/ScheduleProvider': {
      useScheduleData: () => ({ global: { ...value, theme: previewTheme() }, savedAccent: value.theme[1], accentPreview, lang, canEditPremiumAppearance: orbit }),
      useScheduleLayout: () => ({ orbitAnimations, setOrbitAnimations: enabled => { orbitAnimations = enabled; tree.update(render()); } }),
      useScheduleActions: () => ({
        setAccentPreview,
        setGlobalDraft: updater => { value = updater(value); updates.push(value); tree.update(render()); },
      }),
    },
    '../../../../hooks/useAppTheme': () => ({ mode: value.theme[0], colors: themes.getColors(...previewTheme()) }),
    '../../../../layouts/SettingsScreenLayout': 'Layout',
    '../../../../layouts/SettingsPresentationContext': { useSettingsPresentation: () => presentation },
    '../../../../components/ui/AdvancedColorPicker': 'Picker', '../../../../components/ui/AppSwitch': 'Switch',
    '../../../../components/ui/SettingsKit/SettingsGroup': 'Group',
    '../../../../components/ui/SettingsKit/SettingsRow': props => React.createElement('Row', props, props.rightContent),
    '../../../../utils/haptics': { triggerHaptic() {} },
    '../../../../utils/iosGlass': { isIOSLiquidGlassRuntimeSupported: () => false },
    '../../../../components/ui/BrandIcons': { OrbitIcon: 'Orbit' },
    '../../../../services/studyBackground': { readStudyBackground: async () => null, clearStudyBackgrounds: async () => {} },
    '../../../../components/StudyBackground': { StudyBackgroundImage: 'Photo', StudyLandscape: 'StudyLandscape' },
    '../../../../components/ui/AppSlider': 'Slider',
    '../../AccountAccessContext': { useAccountAccess: () => ({}) },
    '../../../../components/ui/ContextMenu': 'Menu',
  }).default;
  const navigation = { popTo: name => routes.push(name) };
  const render = () => React.createElement(Component, { navigation });
  await act(async () => { tree = create(render()); });
  t.after(async () => {
    const mounted = tree;
    tree = null;
    await act(async () => mounted.unmount());
  });
  return {
    root: () => tree.root, value: () => value, updates, routes,
    changes: () => changes, guard: () => guard, warnings: () => warnings,
    async press(key) {
      const label = i18n.t(key.startsWith('premium.') ? key : `settings.theme_screen.${key}`, lang);
      await act(async () => tree.root.findAllByType('Button').find(node => node.props.accessibilityLabel === label).props.onPress());
    },
    async external(next) { await act(async () => { value = next; tree.update(render()); }); },
    async openCustom() { await act(async () => tree.root.findAllByType('Row').find(node => node.props.label === i18n.t('settings.theme_screen.custom_color', lang)).props.onPress()); },
  };
}

test('custom color preview and save controls use the same foreground as the applied accent', async t => {
  const saved = [];
  const Presentation = React.createContext(false);
  let usesDialogs = false;
  let anchorRef;
  const Picker = load('src/components/ui/AdvancedColorPicker.jsx', {
    'react-native': { View: 'View', Text: 'Text', Pressable: 'Button', Platform: { OS: 'android' }, Keyboard: { dismiss() {} },
      StyleSheet: { create: value => value }, useWindowDimensions: () => ({ height: 900 }) },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
    'phosphor-react-native': { Check: 'Check', Palette: 'Palette', X: 'X' },
    './AppTextInput': 'Input', './ColorSpectrumPicker': 'Spectrum',
    './CloseButton': 'Button',
    './MorphingLoader': 'Loader', './HoverTip': { useHoverTip: () => ({}) },
    '../../hooks/useAppTheme': () => ({ colors: themes.getColors('dark', '#1FA4BC') }),
    './BottomSheet': { __esModule: true, default: 'Sheet', SheetScrollView: 'ScrollView' },
    '../../context/ScheduleProvider': { useScheduleData: () => ({ global: { theme: ['dark', '#1FA4BC'] }, lang: 'uk' }) },
    '../../context/BottomSheetPresentationContext': { useBottomSheetPresentation: () => ({ usesDialogs: React.useContext(Presentation) }) },
    '../../utils/haptics': { triggerHaptic() {} },
  }).default;
  let tree;
  const renderPicker = () => React.createElement(Presentation.Provider, { value: usesDialogs },
    React.createElement(Picker, { visible: true, initialColor: '#1FA4BC', anchorRef, onSave: color => saved.push(color) }));
  await act(async () => { tree = create(renderPicker()); });
  t.after(async () => act(async () => tree.unmount()));
  assert.ok(!button(tree.root.findByType('ScrollView'), 'color_picker.save'), 'phone save action stays pinned in the footer outside scroll');
  assert.ok(!button(tree.root.findByType('ScrollView'), 'common.close'), 'phone header stays pinned outside scroll');
  assert.ok(button(tree.root, 'color_picker.save'));
  assert.equal(tree.root.findByType('Sheet').props.snapPoints.length, 1, 'phone picker opens tall enough to fit without scrolling');
  assert.ok(tree.root.findByType('Sheet').props.snapPoints[0] >= 660);
  assert.equal(tree.root.findByType('ScrollView').props.scrollEnabled, true);
  await act(async () => tree.root.findByType('Spectrum').props.onInteractionChange(true));
  assert.equal(tree.root.findByType('ScrollView').props.scrollEnabled, false, 'dragging the spectrum locks sheet scrolling');
  await act(async () => tree.root.findByType('Spectrum').props.onInteractionChange(false));
  assert.equal(tree.root.findByType('ScrollView').props.scrollEnabled, true);
  const assertForeground = color => {
    const expected = themes.getColors('dark', color).textOnAccent;
    assert.ok(tree.root.findAllByType('Check').every(icon => icon.props.color === expected));
    const label = tree.root.findAllByType('Text').find(node => node.props.children === i18n.t('color_picker.save', 'uk'));
    assert.equal(Object.assign({}, ...label.props.style).color, expected);
    assert.ok(tinycolor.readability(color, expected) >= 1.8);
  };
  assertForeground('#1FA4BC');
  for (const color of ['#1e3a8a', '#fef08a', '#000000', '#ffffff', '#1fa4bc', '#27c7d5']) {
    await act(async () => tree.root.findByType('Spectrum').props.onChange(color));
    assertForeground(color);
  }
  await act(async () => tree.root.findByType('Input').props.onChangeText('#123456'));
  await act(async () => tree.root.findByType('Input').props.onBlur());
  assertForeground('#123456');
  usesDialogs = true;
  await act(async () => tree.update(renderPicker()));
  const scroll = tree.root.findByType('ScrollView');
  assert.ok(scroll.findByType('Spectrum'));
  assert.ok(!button(scroll, 'color_picker.save'));
  assert.ok(button(tree.root, 'common.close'));
  anchorRef = React.createRef();
  await act(async () => tree.update(renderPicker()));
  assert.equal(tree.root.findByType('Sheet').props.accessibilityLabel, tr('color_picker.title'));
  assert.ok(!button(tree.root, 'common.close'));
  assert.ok(!button(tree.root.findByType('ScrollView'), 'color_picker.save'));
  assertForeground('#123456');
  await act(async () => button(tree.root, 'color_picker.save').props.onPress());
  assert.deepEqual(saved, ['#123456']);
});

test('beside its settings row the color picker applies colors live and closes once the pointer stays away', async t => {
  const changes = [], closes = [], timers = new Set(), listeners = {};
  const nativeSet = global.setTimeout, nativeClear = global.clearTimeout;
  t.mock.method(global, 'setTimeout', (callback, delay, ...args) => {
    if (!(delay >= 1)) return nativeSet(callback, delay, ...args);
    const timer = { callback, delay };
    timers.add(timer);
    return timer;
  });
  t.mock.method(global, 'clearTimeout', timer => (timers.delete(timer) ? undefined : nativeClear(timer)));
  const previousDocument = global.document;
  global.document = {
    activeElement: null,
    addEventListener: (type, listener) => { listeners[type] = listener; },
    removeEventListener: type => { delete listeners[type]; },
  };
  const Picker = load('src/components/ui/AdvancedColorPicker.jsx', {
    'react-native': { View: 'View', Text: 'Text', Pressable: 'Button', Keyboard: { dismiss() {} }, Platform: { OS: 'web' },
      StyleSheet: { create: value => value }, useWindowDimensions: () => ({ height: 900 }) },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
    'phosphor-react-native': { Check: 'Check', Palette: 'Palette', X: 'X' },
    './AppTextInput': 'Input', './ColorSpectrumPicker': 'Spectrum',
    './CloseButton': 'Button',
    './MorphingLoader': 'Loader', './HoverTip': { useHoverTip: () => ({}) },
    '../../hooks/useAppTheme': () => ({ colors: themes.getColors('dark', '#1FA4BC') }),
    './BottomSheet': { __esModule: true, default: 'Sheet', SheetScrollView: 'ScrollView' },
    '../../context/ScheduleProvider': { useScheduleData: () => ({ global: { theme: ['dark', '#1FA4BC'] }, lang: 'uk' }) },
    '../../context/BottomSheetPresentationContext': { useBottomSheetPresentation: () => ({ usesDialogs: true }) },
    '../../utils/haptics': { triggerHaptic() {} },
  }).default;
  let tree;
  await act(async () => {
    tree = create(React.createElement(Picker, {
      visible: true, initialColor: '#1FA4BC', anchorRef: React.createRef(),
      onChange: color => changes.push(color), onSave: () => assert.fail('a live picker has nothing to save'), onClose: () => closes.push(true),
    }));
  });
  t.after(async () => {
    await act(async () => tree.unmount());
    global.document = previousDocument;
  });
  const runTimer = async delay => {
    const timer = [...timers].find(item => item.delay === delay || (delay === 'live' && item.delay <= 120));
    assert.ok(timer, `a ${delay} timer is waiting`);
    timers.delete(timer);
    await act(async () => timer.callback());
  };
  const sheet = tree.root.findByType('Sheet');
  assert.equal(sheet.props.popoverPlacement, 'start');
  assert.equal(button(tree.root, 'color_picker.save'), undefined);

  const spectrum = () => tree.root.findByType('Spectrum');
  await act(async () => spectrum().props.onChange('#123456'));
  await act(async () => spectrum().props.onChange('#654321'));
  await act(async () => spectrum().props.onChange('#abcdef'));
  assert.deepEqual(changes, ['#123456'], 'dragging reaches the caller at most once per interval');
  await runTimer('live');
  assert.deepEqual(changes, ['#123456', '#abcdef']);

  const surface = () => tree.root.find(node => node.type === 'View' && node.props.onMouseLeave);
  await act(async () => surface().props.onMouseLeave());
  await act(async () => surface().props.onMouseEnter());
  assert.equal([...timers].length, 0, 'coming back keeps the picker open');
  await act(async () => surface().props.onMouseLeave());
  listeners.pointerdown();
  await runTimer(2000);
  assert.deepEqual(closes, [], 'a drag that left the picker keeps it open');
  listeners.pointerup();
  await runTimer(500);
  assert.deepEqual(closes, [true]);
});

test('dark and OLED themes choose readable foregrounds on both vivid and pale accents', () => {
  for (const mode of ['dark', 'oled']) {
    for (const color of ['#1FA4BC', '#27C7D5', '#3B82F6', '#111827']) {
      assert.ok(tinycolor.readability(themes.getColors(mode, color).textOnAccent, color) >= 4.5);
    }
    for (const color of ['#ffffff', '#FBCFE8', '#FDE68A', '#BFDBFE']) {
      assert.equal(themes.getColors(mode, color).textOnAccent, '#111827');
    }
  }
  assert.equal(themes.getColors('light', '#27C7D5').textOnAccent, '#111827');
});

test('a preset accent immediately previews and blocks leaving until saved or reset', async t => {
  const screen = await mountThemeScreen(t);
  await screen.press('colors.pastelYellow');
  assert.equal(screen.updates.length, 0);
  assert.equal(screen.root().findByType('Check').props.color, themes.getColors('light', 'pastelYellow').textOnAccent);
  assert.equal(screen.guard().enabled, true);
  await act(async () => screen.guard().callback());
  assert.equal(screen.warnings(), 1);
  await act(async () => screen.changes().reset());
  assert.equal(screen.root().findByType('Picker').props.initialColor, themes.accentColors.blue);
  assert.equal(screen.updates.length, 0);
  assert.equal(screen.guard().enabled, false);
  assert.equal(screen.changes(), null);

  await screen.press('colors.pastelYellow');
  await act(async () => screen.changes().save());
  assert.deepEqual(screen.value().theme, ['light', 'pastelYellow']);
  assert.equal(screen.guard().enabled, false);
  assert.equal(screen.changes(), null);
});

test('theme choices use the latest provider values and retain unrelated preferences', async t => {
  const screen = await mountThemeScreen(t, 'android', { theme: ['dark', 'cyan'], blur: false, watermark: 1 });
  await screen.press('colors.red');
  await act(async () => screen.root().findByType('Picker').props.onChange(themes.accentColors.red));
  await screen.press('modes.oled');
  assert.deepEqual(screen.value().theme, ['oled', 'cyan']);
  await act(async () => screen.changes().save());
  assert.deepEqual(screen.value(), { theme: ['oled', 'red'], blur: false, watermark: 1 });
  const count = screen.updates.length;
  await screen.press('modes.oled');
  assert.equal(screen.updates.length, count);
  await screen.external({ theme: ['light', 'green'], blur: true, watermark: 2 });
  const selected = screen.root().findAllByType('Button').filter(node => node.props.accessibilityState?.checked);
  assert.deepEqual(selected.map(node => node.props.accessibilityLabel), [i18n.t('settings.theme_screen.modes.light', 'uk'), i18n.t('settings.theme_screen.colors.green', 'uk')]);
  assert.equal(screen.updates.length, count);
});

test('the custom picker previews immediately and leaves the save decision to the changes bar', async t => {
  const screen = await mountThemeScreen(t, 'android', { theme: ['oled', 'red'], blur: false });
  await screen.openCustom();
  assert.equal(screen.root().findByType('Picker').props.visible, true);
  assert.equal(screen.root().findByType('Picker').props.initialColor, themes.accentColors.red);
  await act(async () => screen.root().findByType('Picker').props.onChange('#987654'));
  assert.equal(screen.root().findByType('Picker').props.initialColor, '#987654');
  assert.equal(screen.updates.length, 0);
  await act(async () => screen.root().findByType('Picker').props.onClose());
  assert.equal(screen.updates.length, 0);
  assert.equal(screen.root().findByType('Picker').props.visible, false);
  assert.equal(screen.guard().enabled, true);
  await screen.openCustom();
  await act(async () => screen.root().findByType('Picker').props.onChange(themes.accentColors.red.toUpperCase()));
  assert.equal(screen.changes(), null);
  await act(async () => screen.root().findByType('Picker').props.onChange('#123456'));
  await act(async () => screen.root().findByType('Picker').props.onChange('#987654'));
  await act(async () => screen.changes().save());
  assert.deepEqual(screen.value(), { theme: ['oled', '#987654'], blur: false });
  assert.equal(screen.root().findByType('Picker').props.visible, false);
  assert.equal(screen.root().findByType('Picker').props.initialColor, '#987654');
});

test('on phones and narrow settings theme colors auto-save immediately without a changes bar or leave guard', async t => {
  const screen = await mountThemeScreen(t, 'ios', { theme: ['dark', 'blue'], blur: true }, 'uk', { dialog: false });
  await screen.press('colors.red');
  assert.deepEqual(screen.value(), { theme: ['dark', 'red'], blur: true });
  assert.equal(screen.guard().enabled, false, 'leaving is never blocked after tapping a color on a phone');
  assert.equal(screen.changes(), undefined);

  await screen.openCustom();
  const picker = screen.root().findByType('Picker');
  assert.equal(picker.props.onChange, undefined, 'phone custom picker commits through its own Save button');
  assert.equal(typeof picker.props.onSave, 'function');
  await act(async () => picker.props.onSave('#123456'));
  assert.deepEqual(screen.value(), { theme: ['dark', '#123456'], blur: true });
  assert.equal(screen.root().findByType('Picker').props.visible, false);
  assert.equal(screen.guard().enabled, false);
});

test('the theme screen removes emoji and the result demo, labels all colors, and preserves platform blur controls', async t => {
  const screen = await mountThemeScreen(t, 'android');
  const labels = screen.root().findAllByType('Button').map(node => node.props.accessibilityLabel);
  assert.ok(labels.every(label => !/\p{Extended_Pictographic}/u.test(label)));
  assert.equal(labels.length, Object.keys(themes.accentColors).length + 3 + Object.keys(premiumThemes).length);
  assert.ok(labels.every(label => label && !label.includes('settings.theme_screen')));
  assert.ok(!screen.root().findAllByType('Text').some(node => node.props.children === 'Результат'));
  assert.deepEqual(screen.root().findAllByType('Switch').map(node => node.props.testID), ['orbit-animations-switch']);
  const web = await mountThemeScreen(t, 'web', { theme: ['dark', 'blue'], blur: true }, 'en');
  assert.deepEqual(web.root().findAllByType('Switch').map(node => node.props.testID), ['orbit-animations-switch', 'theme-blur-switch']);
  await act(async () => web.root().findByProps({ testID: 'theme-blur-switch' }).props.onValueChange(false));
  assert.deepEqual(web.value(), { theme: ['dark', 'blue'], blur: false });
});

test('the Orbit switch controls both collections and their locked previews without selecting a theme', async t => {
  const screen = await mountThemeScreen(t, 'android');
  const toggle = () => screen.root().findByProps({ testID: 'orbit-animations-switch' });
  const animated = () => screen.root().findAllByType('LandscapeMotion').map(node => node.props.name);
  assert.equal(toggle().props.value, true);
  assert.equal(toggle().props.accessibilityLabel, 'Анімації фону');
  const layout = () => act(async () => {
    for (const node of screen.root().findAllByType('Image')) {
      if (Object.hasOwn(premiumThemes, node.props.source)) {
        node.parent.props.onLayout({ nativeEvent: { layout: { width: 90, height: 45 } } });
      }
    }
  });
  await screen.press('premium.midnight');
  await layout();
  assert.deepEqual(animated(), [...Object.keys(orbitThemes), 'midnight', ...Object.keys(winterThemes)]);
  await screen.press('premium.festive');
  await layout();
  const all = [...Object.keys(premiumThemes), 'festive'];
  assert.deepEqual(animated(), all);
  await act(async () => toggle().props.onValueChange(false));
  assert.equal(toggle().props.value, false);
  assert.deepEqual(animated(), []);
  assert.equal(screen.root().findAllByType('Image').length, all.length);
  await act(async () => toggle().props.onValueChange(true));
  assert.deepEqual(animated(), all);
  assert.deepEqual(screen.updates, []);
  assert.deepEqual(screen.routes, []);
});

test('the winter series has its own heading and applies each palette with Orbit', async t => {
  const screen = await mountThemeScreen(t, 'ios', { theme: ['light', 'blue'] }, 'uk', { orbit: true });
  const label = key => i18n.t('premium.' + key, 'uk');
  const order = ['themes', ...Object.keys(orbitThemes), 'winter_series', ...Object.keys(winterThemes)].map(label);
  const choices = screen.root().findAll(node => (node.type === 'Text' && node.props.accessibilityRole === 'header')
    || node.type === 'Button').map(node => node.props.accessibilityLabel ?? node.props.children);
  assert.deepEqual(choices.filter(name => order.includes(name)), order);
  for (const [key, { mode }] of Object.entries(winterThemes)) {
    await screen.press('premium.' + key);
    assert.deepEqual(screen.value().theme, [mode, key]);
    const selected = screen.root().findAllByType('Button').find(node => node.props.accessibilityLabel === label(key));
    assert.equal(selected.props.accessibilityState.checked, true);
  }
});

test('Orbit themes sit beside the modes and an accent keeps an Orbit theme instead of leaving it', async t => {
  const screen = await mountThemeScreen(t, 'ios', { theme: ['light', 'linen'] }, 'uk', { dialog: false, orbit: true });
  const themeLabels = new Set([...['light', 'dark', 'oled'].map(key => `settings.theme_screen.modes.${key}`),
    ...Object.keys(themes.accentColors).map(key => `settings.theme_screen.colors.${key}`),
    ...Object.keys(premiumThemes).map(key => `premium.${key}`)].map(key => i18n.t(key, 'uk')));
  const checked = () => screen.root().findAllByType('Button')
    .filter(node => node.props.accessibilityState?.checked && themeLabels.has(node.props.accessibilityLabel))
    .map(node => node.props.accessibilityLabel);
  assert.deepEqual(checked(), [i18n.t('premium.linen', 'uk')], 'a mode is not selected while an Orbit theme is on');
  await screen.press('colors.red');
  const linen = themes.getColors('light', 'linen');
  assert.deepEqual(screen.value().theme, ['light', {
    background: linen.backgroundColor, surface: linen.backgroundColor2,
    text: linen.textColor, landscape: 'linen', buttonRadius: 12,
    accent: themes.accentColors.red, button: themes.accentColors.red, radius: 12,
  }]);
  assert.deepEqual(checked(), [i18n.t('settings.theme_screen.modes.light', 'uk'), i18n.t('settings.theme_screen.colors.red', 'uk')]);

  await screen.external({ theme: ['light', { ...screen.value().theme[1], button: '#123456', radius: 20, buttonRadius: 999, borders: 'strong', text: '#334455' }] });
  await screen.press('modes.dark');
  assert.deepEqual(screen.value().theme, ['dark', {
    background: themes.dark.backgroundColor, surface: themes.dark.backgroundColor2,
    accent: themes.accentColors.red, button: '#123456', radius: 20, buttonRadius: 999, borders: 'strong',
  }], 'a mode keeps the custom buttons, corners and outlines and takes its own text color');
  await screen.press('colors.green');
  assert.equal(screen.value().theme[1].button, '#123456', 'buttons set apart from the accent stay as they are');
  assert.equal(screen.value().theme[1].accent, themes.accentColors.green);

  await screen.press('premium.midnight');
  assert.deepEqual(screen.value().theme, ['dark', 'midnight']);
  await screen.press('modes.light');
  assert.deepEqual(screen.value().theme, ['light', premiumThemes.midnight.accent], 'leaving an Orbit theme keeps its accent');
  assert.deepEqual(screen.routes, []);
});

test('without Orbit a theme tile previews the theme and leads to Orbit without changing the app', async t => {
  const screen = await mountThemeScreen(t, 'android', { theme: ['dark', 'linen'], blur: false });
  const unlock = () => screen.root().findAll(node => node.props.label === i18n.t('premium.unlock_theme', 'uk'));
  assert.equal(unlock().length, 0);
  await screen.press('premium.sakura');
  assert.equal(screen.updates.length, 0);
  assert.equal(unlock().length, 1);
  await act(async () => unlock()[0].props.onPress());
  assert.deepEqual(screen.routes, ['Premium']);
  await screen.press('premium.sakura');
  assert.equal(unlock().length, 0, 'a second tap closes the preview');

  await screen.press('premium.dusk');
  assert.equal(screen.updates.length, 0);
  assert.equal(screen.root().findAllByType('Image').filter(node => node.props.source === 'dusk').length, 2);
  assert.ok(screen.root().findAllByType('Text').some(node => node.props.children === 'Фізика · 10:30–11:50'));

  await screen.press('colors.red');
  assert.deepEqual(screen.value().theme, ['dark', 'linen'], 'with the changes bar the color waits for saving');
  await act(async () => screen.changes().save());
  assert.deepEqual(screen.value().theme, ['dark', 'red'], 'after Orbit ends an accent returns to a standard theme');
});

test('with an accent waiting in the changes bar Orbit changes ask to save it first', async t => {
  const screen = await mountThemeScreen(t, 'web', { theme: ['light', 'blue'] }, 'uk', { orbit: true });
  await screen.press('colors.red');
  await screen.press('premium.pine');
  assert.equal(screen.warnings(), 1);
  assert.equal(screen.updates.length, 0);
  await act(async () => screen.changes().save());
  await screen.press('premium.pine');
  assert.deepEqual(screen.value().theme, ['dark', 'pine']);
});

function loadScheduleEditor({ navigation, route, dialog, schedules = [], active, loading, actions, presentation, onPreventRemove,
  changeLiveSchedule, getLiveShare, watchLiveMembers, user = { uid: 'follower' } }) {
  return load('src/pages/Settings/components/ScheduleEditorScreen.jsx', {
    '../../../config/scheduleRecognition': { showScheduleRecognition: true },
    '../../../components/modals/ImportScheduleModal': { default: 'ImportModal' },
    '../../../components/modals/ShareScheduleModal': { default: 'ShareModal' },
    'react-native': {
      View: 'View', Text: 'Text', Pressable: 'Button', TouchableOpacity: 'Button', TextInput: 'Input',
      StyleSheet: { create: x => x }, Platform: { OS: 'ios' }, LayoutAnimation: {}, UIManager: {},
      useWindowDimensions: () => ({ height: 844 }),
      Animated: { Value: AnimatedValue, View: 'AnimatedView', ScrollView: 'Scroll', event: () => () => {} },
      ScrollView: 'Scroll',
    },
    '@react-navigation/native': {
      useNavigation: () => navigation, useRoute: () => route,
      useFocusEffect: callback => React.useEffect(callback, [callback]), usePreventRemove: onPreventRemove,
    },
    '../../../hooks/useAppTheme': () => ({ colors: themes.getColors('light', 'blue') }),
    '@react-native-community/datetimepicker': 'TimePicker',
    'phosphor-react-native': new Proxy({}, { get: (_, key) => key }),
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 24, bottom: 20, left: 0, right: 0 }) },
    'expo-crypto': { randomUUID: () => 'new-schedule' },
    '../../../services/liveScheduleService': { changeLiveSchedule, getLiveShare },
    '../../services/liveScheduleService': { changeLiveSchedule, watchLiveMembers, isLiveCode: code => code.startsWith('LIVE') },
    '../../context/AppDialogContext': { useAppDialog: () => dialog },
    '../ui/AccountAvatar': 'Avatar', '../ui/MorphingLoader': 'Loader', '../ui/AppSwitch': 'Switch', './ReportPhotoButton': 'ReportPhoto',
    '../ui/BottomSheet': { __esModule: true, default: 'Sheet', SheetScrollView: 'Scroll' }, '../ui/CloseButton': 'Close',
    '../ui/TabSwitcher': 'Tabs', '../ui/SettingsKit/SettingsGroup': 'Group',
    '../ui/SettingsKit/SettingsRow': props => React.createElement('Row', props, props.rightContent),
    '../../../context/ScheduleProvider': {
      useScheduleData: () => ({ schedules, schedule: active?.(), isLoading: loading?.(), global: {}, lang: 'uk', user, guest: !user }),
      useScheduleActions: () => actions,
      useScheduleLayout: () => ({ tabBarHeight: 80 }),
    },
    '../context/ScheduleProvider': {
      useScheduleData: () => ({ schedules, global: {}, lang: 'uk', guest: false }),
      useScheduleActions: () => actions,
    },
    '../../../context/AppDialogContext': { useAppDialog: () => dialog },
    '../context/AppDialogContext': { useAppDialog: () => dialog },
    '../../../components/ui/SettingsHeader': props => React.createElement('Header', { onBack: props.onBack }, props.rightButton),
    '../../../components/ui/BlymLoader': 'Loader',
    '../../../components/ui/KeyboardAvoidingView': 'Keyboard',
    '../../../components/ui/TabSwitcher': 'Tabs', '../../../components/CalendarSheet/CalendarSheet': 'Calendar',
    './ui/TabSwitcher': 'Tabs', './ui/SettingsKit/SettingsGroup': 'Group', './ui/SettingsKit/SettingsRow': 'Row', '../utils/haptics': { triggerHaptic() {} },
    './ui/AdvancedColorPicker': 'ColorPicker', './ScheduleIcon': 'ScheduleIcon', './ScheduleIconPickerSheet': 'IconPicker',
    './CalendarSheet/CalendarSheet': 'Calendar', './ui/AppSwitch': 'Switch',
    '../hooks/useNotificationAccess': () => ({ enableNotifications: async () => true }),
    '../../../components/ui/AdvancedColorPicker': 'Picker', '../../../components/ui/AppSwitch': 'Switch',
    '../../../components/ui/SettingsKit/SettingsGroup': 'Group', '../../../components/ui/SettingsKit/SettingsRow': 'Row', '../../../components/ui/SettingsKit/SettingsActionRow': 'Action',
    '../../../utils/haptics': { triggerHaptic() {} }, '../../../hooks/useReducedMotionPreference': () => true,
    '../../../hooks/useSettingsScreenEnter': () => ({}),
    ...(presentation && { '../../../layouts/SettingsPresentationContext': { useSettingsPresentation: () => presentation } }),
  }).default;
}

test('a missing editor link waits for loading, offers the schedule list and opens a valid link on the same screen', async t => {
  const route = { name: 'ScheduleEditorScreen', params: { scheduleId: 'new-schedule' } };
  const schedules = [{ id: 'active', name: 'Мій розклад' }];
  const popped = [];
  let tree, loading = true;
  const Component = loadScheduleEditor({
    route, schedules, active: () => schedules[0], loading: () => loading,
    navigation: { popTo: name => popped.push(name) }, actions: {}, dialog: {}, onPreventRemove() {},
  });
  const render = () => React.createElement(Component);
  await act(async () => { tree = create(render()); });
  t.after(() => act(async () => tree.unmount()));
  const names = () => tree.root.findAllByProps({ accessibilityLabel: tr('common.schedule_name') });
  assert.equal(names().length, 0);
  assert.equal(tree.root.findAllByProps({ accessibilityRole: 'alert' }).length, 0);
  assert.equal(tree.root.findByProps({ accessibilityRole: 'progressbar' }).props.accessibilityLabel, tr('schedule.loading'));
  loading = false;
  await act(async () => tree.update(render()));
  assert.equal(tree.root.findByProps({ accessibilityRole: 'alert' }).props.children, tr('settings.schedule_editor.unavailable'));
  assert.equal(names().length, 0);
  assert.equal(tree.root.findAllByProps({ accessibilityLabel: tr('common.save') }).length, 0);
  assert.equal(tree.root.findByType('Header').props.onBack, tree.root.findByProps({ label: tr('settings.layer.schedules') }).props.onPress);
  await act(async () => tree.root.findByProps({ label: tr('settings.layer.schedules') }).props.onPress());
  assert.deepEqual(popped, ['ScheduleSwitcher']);
  route.params = { scheduleId: 'active' };
  await act(async () => tree.update(render()));
  assert.equal(names()[0].props.value, 'Мій розклад');
  assert.equal(tree.root.findAllByProps({ accessibilityRole: 'alert' }).length, 0);
  route.params = { isNew: true, scheduleId: 'deleted' };
  await act(async () => tree.update(render()));
  assert.equal(names()[0].props.value, '');
  assert.equal(tree.root.findAllByProps({ accessibilityRole: 'alert' }).length, 0);
});

test('an explicit schedule arriving late keeps its open draft if later removed', async t => {
  const schedules = [];
  const route = { name: 'ScheduleEditorScreen', params: { scheduleId: 'late' } };
  let tree, loading = true;
  const Component = loadScheduleEditor({
    route, schedules, active: () => schedules[0], loading: () => loading,
    navigation: {}, actions: {}, dialog: {}, onPreventRemove() {},
  });
  const render = () => React.createElement(Component);
  await act(async () => { tree = create(render()); });
  t.after(() => act(async () => tree.unmount()));
  schedules.push({ id: 'late', name: 'Курс' });
  loading = false;
  await act(async () => tree.update(render()));
  const name = () => tree.root.findByProps({ accessibilityLabel: tr('common.schedule_name') });
  assert.equal(name().props.value, 'Курс');
  await act(async () => name().props.onChangeText('Чернетка'));
  schedules.pop();
  await act(async () => tree.update(render()));
  assert.equal(name().props.value, 'Чернетка');
  assert.equal(tree.root.findAllByProps({ accessibilityRole: 'alert' }).length, 0);
});

test('scanning from the editor uses the open schedule and protects unsaved edits', async t => {
  const week = { id: 'week', name: 'Тиждень', repeat: 1 };
  for (const params of [{ isNew: true }, { scheduleId: 'week' }]) {
    let tree, closed = 0;
    const Component = loadScheduleEditor({
      route: { name: 'ScheduleEditorScreen', params }, schedules: [week],
      navigation: { canGoBack: () => true, goBack() { closed++; } },
      actions: {}, dialog: {}, onPreventRemove() {},
    });
    await act(async () => { tree = create(React.createElement(Component)); });
    t.after(async () => act(async () => tree.unmount()));
    const scan = () => tree.root.findByProps({ label: tr('recognition.add_schedule') });
    await act(async () => scan().props.onPress());
    const modal = tree.root.findByType('ImportModal').props;
    assert.equal(modal.initialRecognition, true);
    assert.equal(modal.scheduleToUpdate, params.isNew ? null : week);
    await act(async () => modal.onClose());
    assert.equal(closed, 0);
    await act(async () => tree.root.findByProps({ accessibilityLabel: tr('common.schedule_name') }).props.onChangeText('Змінено'));
    assert.equal(scan().props.disabled, true);
    assert.equal(scan().props.desc, tr('settings.layer.unsaved_changes_blocked'));
  }
});

test('owners manage live access for the open schedule without changing their draft', async t => {
  const schedules = [{ id: 'current' }, { id: 'group', name: 'Група', repeat: 1 }];
  const code = 'LIVE' + 'A'.repeat(28), reads = [], changes = [], subscriptions = [];
  let tree, deliver, closed = 0;
  const Component = loadScheduleEditor({
    navigation: {}, route: { name: 'ScheduleEditorScreen', params: { scheduleId: 'group' } },
    schedules, active: () => schedules[0], user: { uid: 'owner' }, actions: {}, onPreventRemove() {},
    dialog: { confirm: async () => true },
    getLiveShare: async (...args) => { reads.push(args); return { code, requireSignIn: false, requireApproval: false }; },
    watchLiveMembers: (uid, id, link, next) => { subscriptions.push([uid, id, link]); deliver = next; return () => { closed++; }; },
    changeLiveSchedule: async (uid, operation) => { changes.push([uid, operation]); return operation; },
  });
  await act(async () => { tree = create(React.createElement(Component)); });
  t.after(async () => act(async () => tree.unmount()));
  const row = key => tree.root.findByProps({ label: tr('share.' + key) }).props;
  const name = () => tree.root.findByProps({ accessibilityLabel: tr('common.schedule_name') }).props;
  await act(async () => name().onChangeText('Чернетка'));
  assert.deepEqual(reads, []);
  await act(async () => row('live_access').onPress());
  assert.deepEqual(reads, [['owner', 'group']]);
  assert.deepEqual(subscriptions, [['owner', 'group', code]]);
  assert.equal(row('require_sign_in').accessibilityState.checked, false);
  await act(async () => row('approval').onPress());
  assert.equal(row('require_sign_in').disabled, true);
  await act(async () => deliver([{ uid: 'reader', publicId: 'ID', status: 'active', approved: true, revision: 'r1' }]));
  await act(async () => row('collaboration.permissions_title').onPress());
  await act(async () => row('collaboration.permissions.deleteClass').onPress());
  await act(async () => row('collaboration.grantEdit').onPress());
  assert.deepEqual(changes, [
    ['owner', { action: 'policy', scheduleId: 'group', code, requireSignIn: true, requireApproval: true }],
    ['owner', { action: 'setEditPermissions', scheduleId: 'group', code, memberId: 'reader', revision: 'r1',
      editPermissions: ['addClass', 'updateClass', 'changeTime', 'deleteClass'] }],
  ]);
  await act(async () => row('live_access').onPress());
  assert.equal(closed, 1);
  assert.equal(name().value, 'Чернетка');
});

test('current schedule access ignores stale reads, retries failures and refreshes after publishing', async t => {
  const schedules = [{ id: 'first' }, { id: 'second' }], reading = Promise.withResolvers();
  const code = 'LIVE' + 'B'.repeat(28), subscriptions = [];
  let active = schedules[0], attempts = 0, tree;
  const Component = loadScheduleEditor({
    navigation: {}, route: { name: 'SettingsOverview', params: {} }, schedules, active: () => active,
    actions: {}, dialog: {}, onPreventRemove() {},
    getLiveShare: async (_, id) => {
      if (id === 'first') return reading.promise;
      if (++attempts === 1) throw new Error('offline');
      return attempts === 2 ? null : { code, requireApproval: true };
    },
    watchLiveMembers: (_, id, link) => { subscriptions.push([id, link]); return () => {}; },
  });
  await act(async () => { tree = create(React.createElement(Component)); });
  t.after(async () => act(async () => tree.unmount()));
  const row = key => tree.root.findAllByType('Row').find(node => node.props.label === tr(key))?.props;
  const toggle = () => act(async () => row('share.live_access').onPress());
  await toggle();
  assert.equal(row('share.live_access').loading, true);
  active = schedules[1];
  await act(async () => tree.update(React.createElement(Component)));
  await act(async () => reading.resolve({ code: 'LIVE' + 'A'.repeat(28) }));
  assert.equal(row('share.live_access').accessibilityState.expanded, false);
  await toggle();
  assert.equal(row('share.publish_live'), undefined);
  assert.equal(row('common.retry').desc, tr('share.manager_load_failed'));
  await act(async () => row('common.retry').onPress());
  await act(async () => row('share.publish_live').onPress());
  const modal = tree.root.findByType('ShareModal').props;
  assert.equal(modal.scheduleToShare, active);
  assert.equal(modal.initialMethod, 'live');
  assert.deepEqual(subscriptions, []);
  await act(async () => modal.onClose());
  assert.deepEqual(subscriptions, [['second', code]]);
  assert.equal(row('share.approval').accessibilityState.checked, true);
});

test('guests and unsaved schedules have no owner access controls', async t => {
  for (const [user, params] of [[null, {}], [{ uid: 'owner' }, { isNew: true }], [{ uid: 'owner' }, { isInitialSetup: true }]]) {
    const current = { id: 'week' };
    const Component = loadScheduleEditor({
      navigation: {}, route: { name: 'ScheduleEditorScreen', params }, schedules: [current], active: () => current,
      user, actions: {}, dialog: {}, onPreventRemove() {},
    });
    let tree;
    await act(async () => { tree = create(React.createElement(Component)); });
    assert.equal(tree.root.findAllByProps({ label: tr('share.live_access') }).length, 0);
    await act(async () => tree.unmount());
  }
});

test('followers can request editing access, copy a schedule, toggle its tasks and leave', async t => {
  const calls = { copied: [], followed: [], unfollowed: [], params: [], navigated: [], confirms: [] };
  const copying = Promise.withResolvers(), requests = [];
  const live = { id: 'live', name: 'Курс', version: 2, liveCode: 'LIVE', allowTasks: true, includeTasks: false };
  const Component = loadScheduleEditor({
    navigation: {
      setParams: value => calls.params.push(value), navigate: name => calls.navigated.push(name),
      popTo: name => calls.navigated.push(`popTo:${name}`), canGoBack: () => true, goBack() {}, dispatch() {},
    },
    route: { name: 'ScheduleEditorScreen', params: { scheduleId: 'live' } },
    dialog: { confirm: async options => { calls.confirms.push(options); return true; }, alert: async () => { throw new Error('no action should fail'); } },
    schedules: [live, { id: 'own', name: 'Робота' }],
    changeLiveSchedule: async (...args) => requests.push(args),
    actions: {
      copyLiveSchedule: async id => { calls.copied.push(id); await copying.promise; return { id: 'copy' }; },
      followSchedule: async (...args) => calls.followed.push(args),
      unfollowSchedule: async id => calls.unfollowed.push(id),
    },
    onPreventRemove() {},
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Component)); });
  t.after(async () => act(async () => tree.unmount()));
  const row = key => tree.root.findAllByType('Row').find(node => node.props.label === tr(key));
  assert.deepEqual(tree.root.findAllByType('Row').map(node => node.props.label), [
    tr('share.collaboration.requestEdit'), tr('settings.schedule_switcher.create_copy'), tr('share.follow_tasks'),
    tr('settings.layer.schedules'), tr('share.unfollow'),
  ]);
  assert.equal(tree.root.findAllByType('Input').length, 0, 'a follower cannot edit schedule settings');
  await act(async () => row('share.collaboration.requestEdit').props.onPress());
  assert.deepEqual(requests, [['follower', { action: 'requestEdit', code: 'LIVE' }]]);
  assert.equal(row('share.collaboration.pending').props.onPress, undefined);
  assert.equal(row('share.collaboration.history'), undefined);

  await act(async () => { row('settings.schedule_switcher.create_copy').props.onPress(); });
  assert.deepEqual(tree.root.findAllByType('Row').map(node => !!node.props.loading), [false, true, false, false, false], 'only the pressed row is loading');
  await act(async () => copying.resolve());
  assert.ok(!tree.root.findAllByType('Row').some(node => node.props.loading));
  assert.deepEqual(calls.copied, ['live']);
  assert.deepEqual(calls.params, [{ scheduleId: 'copy' }], 'the copy opens in the editor');

  await act(async () => row('share.follow_tasks').props.onPress());
  assert.deepEqual(calls.followed, [['LIVE', true, { select: false }]]);

  await act(async () => row('settings.layer.schedules').props.onPress());
  assert.deepEqual(calls.navigated, ['ScheduleSwitcher']);

  await act(async () => row('share.unfollow').props.onPress());
  assert.equal(calls.confirms[0].message, i18n.t('share.unfollow_confirm', 'uk', { name: 'Курс' }));
  assert.equal(calls.confirms[0].destructive, true);
  assert.deepEqual(calls.unfollowed, ['live']);
  assert.deepEqual(calls.navigated, ['ScheduleSwitcher', 'popTo:ScheduleSwitcher'], 'leaving replaces the editor of the schedule that is gone');
});

test('live history explains App Check failures and lets the user retry loading backups', async t => {
  const live = { id: 'live', name: 'Курс', liveCode: 'LIVE', editAccess: 'editor' };
  const failures = [
    ['recaptcha', 'Не вдалося пройти перевірку reCAPTCHA. Перевірте, чи браузер її не блокує.'],
    ['throttled', 'Кількість перевірок PlanIt тимчасово обмежено. Спробуйте пізніше.'],
    ['timeout', 'Час перевірки PlanIt минув. Оновіть сторінку й повторіть спробу.'],
    [undefined, tr('task_assistant.app_check')],
  ];
  let attempt = 0;
  const Component = loadScheduleEditor({
    navigation: { canGoBack: () => true }, route: { name: 'ScheduleEditorScreen', params: { scheduleId: 'live' } },
    schedules: [live], actions: {}, dialog: {}, onPreventRemove() {},
    changeLiveSchedule: async (uid, operation) => {
      assert.equal(uid, 'follower');
      assert.deepEqual(operation, { action: 'collaboration', code: 'LIVE' });
      if (attempt < failures.length) throw Object.assign(new Error('app_check'), { reason: failures[attempt++][0] });
      return { sourceVersion: 2, events: [], backups: [] };
    },
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Component)); });
  t.after(async () => act(async () => tree.unmount()));
  const press = key => act(async () => tree.root.findByProps({ label: tr('share.collaboration.' + key) }).props.onPress());
  await press('history');
  for (const [, message] of failures) {
    assert.equal(tree.root.findByProps({ accessibilityRole: 'alert' }).props.children, message);
    await press('refresh');
  }
  assert.equal(tree.root.findAllByProps({ accessibilityRole: 'alert' }).length, 0);
  assert.ok(tree.root.findByProps({ label: tr('share.collaboration.no_backups') }));
});

test('editors can create backups and only restore the checkpoint authorized by the server', async t => {
  const requests = [], confirmations = [], alerts = [];
  const live = { id: 'live', name: 'Курс', version: 2, liveCode: 'LIVE', editAccess: 'editor' };
  const errors = ['limit_reached', 'app_check'];
  const Component = loadScheduleEditor({
    navigation: { canGoBack: () => true, goBack() {}, dispatch() {} },
    route: { name: 'ScheduleEditorScreen', params: { scheduleId: 'live' } },
    dialog: {
      confirm: async options => { confirmations.push(options); return true; },
      alert: options => alerts.push(options.message),
    },
    schedules: [live], actions: {}, onPreventRemove() {},
    changeLiveSchedule: async (uid, operation) => {
      assert.equal(uid, 'follower');
      requests.push(operation);
      if (operation.action === 'requestEdit') throw new Error(errors.shift());
      if (operation.action !== 'collaboration') return { updated: true };
      return {
        sourceVersion: 11, events: [],
        backups: [
          { id: 'current', version: 10, at: Date.now(), automatic: true, actor: 'ID-22', canRestore: true },
          { id: 'prior', version: 9, at: Date.now() - 1000, automatic: true, actor: 'ID-22' },
          { id: 'manual', version: 8, at: Date.now() - 2000, actor: 'owner', canRestore: false },
        ],
      };
    },
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Component)); });
  t.after(async () => act(async () => tree.unmount()));
  const row = key => tree.root.findAllByType('Row').find(node => node.props.label === tr('share.collaboration.' + key));
  assert.equal(row('requestEdit'), undefined);
  assert.deepEqual(requests, []);
  await act(async () => row('history').props.onPress());
  await act(async () => row('createBackup').props.onPress());
  assert.deepEqual(requests[1], { action: 'createBackup', code: 'LIVE', sourceVersion: 11 });
  const controls = tree.root.findAllByType('Button');
  assert.equal(controls.filter(item => item.props.tooltip === tr('share.collaboration.deleteBackup')).length, 0);
  const restore = controls.filter(item => item.props.label === tr('share.collaboration.restore'));
  assert.equal(restore.length, 1);
  await act(async () => restore[0].props.onPress());
  assert.equal(confirmations[0].destructive, true);
  assert.deepEqual(requests.slice(-2), [
    { action: 'restoreBackup', code: 'LIVE', sourceVersion: 11, backupId: 'current' },
    { action: 'collaboration', code: 'LIVE' },
  ]);
  live.editPermissions = ['changeTime', 'history'];
  await act(async () => tree.update(React.createElement(Component)));
  await act(async () => row('your_permissions').props.onPress());
  assert.ok(row('permissions.changeTime'));
  assert.equal(row('permissions.updateClass'), undefined);
  assert.ok(row('history'));
  assert.equal(row('createBackup'), undefined);
  assert.equal(tree.root.findAllByType('Button').some(item => item.props.label === tr('share.collaboration.restore')), false);
  live.editPermissions = ['changeTime'];
  await act(async () => tree.update(React.createElement(Component)));
  assert.equal(row('history'), undefined);
  assert.equal(row('requestEdit'), undefined);
  delete live.editAccess;
  await act(async () => tree.update(React.createElement(Component)));
  assert.equal(row('history'), undefined, 'revocation removes the audit and cached backup rows');
  assert.equal(row('createBackup'), undefined);
  await act(async () => row('requestEdit').props.onPress());
  await act(async () => row('requestEdit').props.onPress());
  assert.deepEqual(alerts, [tr('share.collaboration.request_limit'), tr('task_assistant.app_check')]);
  assert.equal(row('pending'), undefined);
});

test('schedule settings delete the schedule after confirmation and close without asking about its edits', async t => {
  let guard, tree, wentBack = 0;
  const removed = [], confirms = [], alerts = [];
  const schedules = [{ id: 'week', name: 'Тиждень', repeat: 1 }, { id: 'other', name: 'Робота', repeat: 1 }];
  const Component = loadScheduleEditor({
    navigation: { canGoBack: () => true, goBack() { wentBack++; }, dispatch() {} },
    route: { name: 'ScheduleEditorScreen', params: { scheduleId: 'week' } },
    dialog: { confirm: async options => { confirms.push(options); return true; }, alert: async options => alerts.push(options) },
    schedules,
    actions: { setData() {}, setGlobalDraft() {}, addSchedule() {}, removeSchedule: async id => {
      removed.push(id);
      schedules.splice(schedules.findIndex(item => item.id === id), 1);
    } },
    onPreventRemove: (enabled, callback) => { guard = { enabled, callback }; },
  });
  await act(async () => { tree = create(React.createElement(Component)); });
  t.after(async () => act(async () => tree.unmount()));
  const remove = () => tree.root.findAllByType('Row').find(node => node.props.label === tr('settings.schedule_switcher.delete_schedule'));
  assert.equal(remove().props.danger, true);

  await act(async () => tree.root.findAllByType('Input').find(node => node.props.accessibilityLabel === tr('common.schedule_name')).props.onChangeText('Змінено'));
  assert.equal(guard.enabled, true);
  await act(async () => remove().props.onPress());
  assert.equal(confirms[0].message, i18n.t('settings.schedule_switcher.delete_confirm_msg', 'uk', { name: 'Тиждень' }));
  assert.equal(confirms[0].destructive, true);
  assert.deepEqual(removed, ['week']);
  assert.equal(guard.enabled, false, 'edits of the deleted schedule do not hold the page');
  assert.equal(wentBack, 1);
  assert.deepEqual(alerts, []);
});

test('schedule settings keep the last schedule', async t => {
  const removed = [], alerts = [];
  const Component = loadScheduleEditor({
    navigation: { canGoBack: () => true, goBack() {}, dispatch() {} },
    route: { name: 'ScheduleEditorScreen', params: { scheduleId: 'week' } },
    dialog: { confirm: async () => { throw new Error('nothing to confirm'); }, alert: async options => alerts.push(options) },
    schedules: [{ id: 'week', name: 'Тиждень', repeat: 1 }],
    actions: { setData() {}, removeSchedule: async id => removed.push(id) },
    onPreventRemove() {},
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Component)); });
  t.after(async () => act(async () => tree.unmount()));
  await act(async () => tree.root.findAllByType('Row').find(node => node.props.label === tr('settings.schedule_switcher.delete_schedule')).props.onPress());
  assert.deepEqual(removed, []);
  assert.equal(alerts[0].message, tr('settings.schedule_switcher.last_schedule_error'));
});

test('a link to the reminders scrolls to them once, opens them and clears the link', async t => {
  const scrolls = [], params = [];
  const navigation = { setParams: value => params.push(value), canGoBack: () => true, goBack() {}, dispatch() {} };
  const Component = loadScheduleEditor({
    navigation, dialog: {}, route: { params: { scheduleId: 's', section: 'reminders' } },
    schedules: [{ id: 's', name: 'Курс', reminder: { enabled: false } }],
    actions: { setData() {}, setGlobalDraft() {}, addSchedule() {} }, onPreventRemove() {},
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Component), { createNodeMock: node => node.type === 'Scroll' ? { scrollTo: options => scrolls.push(options) } : null }); });
  t.after(async () => act(async () => tree.unmount()));
  const layout = y => ({ nativeEvent: { layout: { y, height: 50 } } });
  for (let pass = 0; pass < 2; pass += 1) {
    await act(async () => tree.root.findAll(node => node.type === 'View' && node.props.onLayout).forEach(node => node.props.onLayout(layout(400))));
  }
  assert.deepEqual(scrolls, [{ y: 784, animated: false }]);
  assert.deepEqual(params, [{ section: undefined }]);
  const reminder = tree.root.findAllByType('Row').find(node => node.props.label === tr('schedule.reminders.title'));
  assert.equal(reminder.props['aria-expanded'], true);
});

test('saving Auto removes the old reminder even when editing an existing schedule', async t => {
  const schedules = [{ id: 'course', name: 'Курс', repeat: 1, reminder: { enabled: false } }];
  let saved;
  const Component = loadScheduleEditor({
    navigation: { canGoBack: () => true, goBack() {} },
    dialog: {}, route: { params: { scheduleId: 'course' } }, schedules, onPreventRemove() {},
    actions: { setData: update => { saved = update({ schedules }); } },
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Component)); });
  t.after(async () => act(async () => tree.unmount()));
  await act(async () => tree.root.findAllByType('Row').find(node => node.props.label === tr('schedule.reminders.title')).props.onPress());
  await act(async () => tree.root.findAllByType('Button').find(node => node.props.accessibilityLabel === 'Авто (за 5 хв)').props.onPress());
  await act(async () => button(tree.root, 'common.save').props.onPress());
  assert.equal(Object.hasOwn(saved.schedules[0], 'reminder'), false);
});

test('the schedule editor protects an unsaved draft and allows leaving after a successful save', async t => {
  let guard, tree, wentBack = 0;
  const alerts = [], confirms = [], dispatched = [], added = [];
  const navigation = { dispatch: action => dispatched.push(action), canGoBack: () => true, goBack() { assert.equal(guard.enabled, false); wentBack++; } };
  const dialog = {
    alert: async (options) => alerts.push(options),
    confirm: (options) => new Promise(resolve => confirms.push({ options, resolve })),
    choose: (options) => new Promise(resolve => confirms.push({ options, resolve })),
  };
  const Component = loadScheduleEditor({
    navigation, dialog, route: { params: { isNew: true } },
    actions: { setData() {}, setGlobalDraft() {}, addSchedule: data => added.push(data) },
    onPreventRemove: (enabled, callback) => { guard = { enabled, callback }; },
  });
  await act(async () => { tree = create(React.createElement(Component)); });
  t.after(async () => act(async () => tree.unmount()));
  assert.equal(guard.enabled, false);
  const name = tree.root.findAllByType('Input').find(node => node.props.accessibilityLabel === tr('common.schedule_name'));
  await act(async () => name.props.onChangeText('Changed draft'));
  assert.equal(guard.enabled, true);
  const action = { type: 'GO_BACK' };
  await act(async () => { guard.callback({ data: { action } }); });
  assert.deepEqual(dispatched, []);
  assert.deepEqual(confirms[0].options.options.map(option => [option.value, option.label, !!option.destructive]),
    [['save', tr('common.save'), false], ['discard', tr('common.discard'), true]], 'leaving offers to save as well as to drop the edits');
  await act(async () => confirms[0].resolve('discard'));
  assert.deepEqual(dispatched, [action]);
  await act(async () => tree.root.findAllByType('Row').find(node => node.props.label === tr('settings.menu.duration.title')).props.onPress());
  const duration = tree.root.findAllByType('Input').find(node => node.props.accessibilityLabel === tr('settings.schedule_editor.timing.all_durations'));
  await act(async () => duration.props.onChangeText('0'));
  await act(async () => button(tree.root, 'common.save').props.onPress());
  assert.deepEqual(added, []);
  assert.equal(wentBack, 0);
  await act(async () => duration.props.onChangeText('45'));
  await act(async () => {
    const save = button(tree.root, 'common.save');
    save.props.onPress();
    save.props.onPress();
  });
  assert.equal(added.length, 1);
  assert.equal(added[0].name, 'Changed draft');
  assert.equal(Object.hasOwn(added[0], 'reminder'), false);
  assert.equal(wentBack, 1);
});

test('the settings dialog keeps schedule edits in the changes bar instead of a save button', async t => {
  let guard, tree, changes = null, warnings = 0, wentBack = 0;
  const saved = [];
  const schedules = [{ id: 'week', name: 'Тиждень', repeat: 1 }];
  const Component = loadScheduleEditor({
    navigation: { dispatch() { throw new Error('leaving with edits is blocked'); }, canGoBack: () => true, goBack() { wentBack++; } },
    route: { name: 'ScheduleEditorScreen', params: { scheduleId: 'week' } },
    dialog: { alert: async () => {}, confirm: async () => { throw new Error('the bar replaces the discard prompt'); } },
    schedules,
    actions: { setData: update => saved.push(update({ schedules })), setGlobalDraft() {}, addSchedule() {} },
    presentation: {
      embedded: true, dialog: true, split: false,
      registerLeaveGuard: () => { throw new Error('the bar replaces the discard prompt'); },
      registerUnsavedChanges: actions => { changes = actions; return () => { changes = null; }; },
      warnUnsavedChanges: () => { warnings++; },
    },
    onPreventRemove: (enabled, callback) => { guard = { enabled, callback }; },
  });
  await act(async () => { tree = create(React.createElement(Component)); });
  t.after(async () => act(async () => tree.unmount()));
  const name = () => tree.root.findAllByType('Input').find(node => node.props.accessibilityLabel === tr('common.schedule_name'));
  assert.equal(button(tree.root, 'common.save'), undefined);
  assert.equal(changes, null);

  await act(async () => name().props.onChangeText('Renamed'));
  assert.ok(changes, 'an edit shows the changes bar');
  await act(async () => { await guard.callback({ data: { action: { type: 'GO_BACK' } } }); });
  assert.equal(warnings, 1, 'leaving with edits shakes the bar');
  await act(async () => changes.reset());
  assert.equal(name().props.value, 'Тиждень');
  assert.equal(changes, null);

  await act(async () => name().props.onChangeText('Renamed'));
  await act(async () => changes.save());
  assert.equal(saved.at(-1).schedules[0].name, 'Renamed');
  assert.equal(changes, null);
  assert.equal(wentBack, 0, 'saving keeps the page open');
});

test('a draft for the current schedule stays with its own classes after the active schedule changes', async t => {
  const schedules = [
    { id: 'first', name: 'Перший', schedule: [{ week1: ['math'] }], tasks: [{ id: 'one' }] },
    { id: 'second', name: 'Другий', schedule: [{ week1: ['history'] }], tasks: [{ id: 'two' }] },
  ];
  let active = schedules[0], tree, saved;
  const Component = loadScheduleEditor({
    navigation: { canGoBack: () => false }, route: { name: 'SettingsOverview' },
    dialog: {}, schedules, active: () => active,
    actions: { setData: update => { saved = update({ schedules }); } }, onPreventRemove() {},
  });
  await act(async () => { tree = create(React.createElement(Component)); });
  t.after(async () => act(async () => tree.unmount()));
  const name = () => tree.root.findByProps({ accessibilityLabel: tr('common.schedule_name') });
  await act(async () => name().props.onChangeText('Нова назва'));
  active = schedules[1];
  await act(async () => tree.update(React.createElement(Component)));
  assert.equal(name().props.value, 'Нова назва');
  await act(async () => button(tree.root, 'common.save').props.onPress());
  assert.equal(saved.schedules[0].name, 'Нова назва');
  assert.equal(saved.schedules[0].schedule[0].week1[0].subjectId, 'math');
  assert.deepEqual(saved.schedules[0].tasks, [{ id: 'one' }]);
  assert.equal(saved.schedules[1], schedules[1]);
});

test('a remotely removed schedule cannot be saved through the next active schedule', async t => {
  const schedules = [{ id: 'first', name: 'Перший' }, { id: 'second', name: 'Другий' }];
  let tree, guard;
  const alerts = [], saved = [];
  const Component = loadScheduleEditor({
    navigation: { canGoBack: () => false }, route: { name: 'SettingsOverview' },
    dialog: { alert: options => alerts.push(options) }, schedules, active: () => schedules[0],
    actions: { setData: update => saved.push(update({ schedules })) },
    onPreventRemove: enabled => { guard = enabled; },
  });
  await act(async () => { tree = create(React.createElement(Component)); });
  t.after(async () => act(async () => tree.unmount()));
  await act(async () => tree.root.findByProps({ accessibilityLabel: tr('common.schedule_name') }).props.onChangeText('Зміни'));
  schedules.shift();
  await act(async () => tree.update(React.createElement(Component)));
  await act(async () => button(tree.root, 'common.save').props.onPress());
  assert.equal(saved.length, 0);
  assert.equal(alerts[0].message, tr('settings.schedule_editor.unavailable'));
  assert.equal(guard, true);
});

test('a slot removed while empty cannot silently erase a class synced before save', async t => {
  const schedules = [{
    id: 'week', name: 'Розклад', repeat: 1, duration: 45, breaks: [10], slotDurations: [45, 60],
    schedule: [{ week1: [] }],
  }];
  const alerts = [], saved = [];
  let tree;
  const Component = loadScheduleEditor({
    navigation: { canGoBack: () => false }, route: { name: 'SettingsOverview' },
    dialog: { alert: options => alerts.push(options) }, schedules, active: () => schedules[0],
    actions: { setData: update => saved.push(update({ schedules })) }, onPreventRemove() {},
  });
  await act(async () => { tree = create(React.createElement(Component)); });
  t.after(async () => act(async () => tree.unmount()));
  await act(async () => button(tree.root, 'settings.schedule_editor.timing.remove').props.onPress());
  schedules[0] = { ...schedules[0], dateLessons: [
    { date: '2027-01-04', lessons: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 2 }] },
  ] };
  await act(async () => tree.update(React.createElement(Component)));
  await act(async () => button(tree.root, 'common.save').props.onPress());
  assert.equal(saved.length, 0);
  assert.equal(alerts[0].message, tr('settings.schedule_editor.timing.changed'));
});

test('a slot used only on a specific date asks before removal and leaves that date overridden', async t => {
  let tree, saved;
  const confirms = [];
  const schedules = [{
    id: 'week', name: 'Тиждень', repeat: 1, start_time: '08:30', duration: 45, breaks: [10], slotDurations: [45, 60],
    schedule: [{ week1: [{ subjectId: 'physics', timeMode: 'slot', slotNumber: 1 }] }],
    dateLessons: [{ date: '2027-01-04', lessons: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 2 }] }],
  }];
  const Component = loadScheduleEditor({
    navigation: { canGoBack: () => false }, route: { params: { scheduleId: 'week' } },
    dialog: { confirm: async options => { confirms.push(options); return confirms.length > 1; } },
    schedules, actions: { setData: update => { saved = update({ schedules }); } }, onPreventRemove() {},
  });
  await act(async () => { tree = create(React.createElement(Component)); });
  t.after(async () => act(async () => tree.unmount()));
  const remove = () => button(tree.root, 'settings.schedule_editor.timing.remove').props.onPress();
  await act(async () => remove());
  assert.equal(confirms.length, 1);
  assert.equal(confirms[0].destructive, true);
  assert.equal(confirms[0].message, i18n.t('settings.schedule_editor.timing.remove_lessons_one', 'uk', { count: 1 }));
  await act(async () => remove());
  assert.equal(confirms.length, 2);
  await act(async () => button(tree.root, 'common.save').props.onPress());
  assert.deepEqual(saved.schedules[0].slotDurations, [45]);
  assert.deepEqual(saved.schedules[0].dateLessons, [{ date: '2027-01-04', lessons: [null] }]);
  assert.equal(saved.schedules[0].schedule[0].week1[0].subjectId, 'physics');
});

test('a confirmed slot removal deletes the classes in that slot when the schedule is saved', async t => {
  let tree;
  const saved = [], confirms = [];
  const lesson = number => ({ subjectId: 'math', timeMode: 'slot', slotNumber: number });
  const schedules = [{
    id: 'week', name: 'Тиждень', repeat: 2, start_time: '08:30', duration: 45, breaks: [10, 20], slotDurations: [45, 60, 80],
    schedule: [{ week1: [lesson(3), lesson(1)], week2: [lesson(3)] }],
  }];
  const Component = loadScheduleEditor({
    navigation: { dispatch() {}, canGoBack: () => false, goBack() {} },
    route: { name: 'ScheduleEditorScreen', params: { scheduleId: 'week' } },
    dialog: { alert: async () => { throw new Error('saving should not be blocked'); }, confirm: async options => { confirms.push(options); return true; } },
    schedules,
    actions: { setData: update => saved.push(update({ schedules })), setGlobalDraft() {}, addSchedule() {} },
    onPreventRemove() {},
  });
  await act(async () => { tree = create(React.createElement(Component)); });
  t.after(async () => act(async () => tree.unmount()));
  await act(async () => button(tree.root, 'settings.schedule_editor.timing.remove').props.onPress());
  assert.equal(confirms[0].message, i18n.t('settings.schedule_editor.timing.remove_lessons_one', 'uk', { count: 2 }));
  await act(async () => button(tree.root, 'common.save').props.onPress());
  const result = saved.at(-1).schedules[0];
  assert.deepEqual(result.slotDurations, [45, 60]);
  assert.deepEqual(result.schedule[0].week1.map(item => item.slotNumber), [1]);
  assert.deepEqual(result.schedule[0].week2, []);
});

test('narrow schedule editor keeps the day overview inline inside time management instead of floating over rows', () => {
  const editorSource = fs.readFileSync(path.resolve(__dirname, '../src/pages/Settings/components/ScheduleEditorScreen.jsx'), 'utf8');
  assert.match(editorSource, /if \(!split\) return 0;/);
  assert.match(editorSource, /section=\{split \? 'slots' : 'all'\}/);
  assert.doesNotMatch(editorSource, /!split && dayOverview/);
  assert.doesNotMatch(editorSource, /marginBottom:\s*-4/);
});

test('narrow schedule header keeps one stable row without a cycle-week subtitle and wires import-by-code', () => {
  const headerSource = fs.readFileSync(path.resolve(__dirname, '../src/pages/Schedule/components/Header.jsx'), 'utf8');
  const metricsSource = fs.readFileSync(path.resolve(__dirname, '../src/config/layoutMetrics.js'), 'utf8');
  assert.match(metricsSource, /SCHEDULE_HEADER_BODY_HEIGHT = 104;/);
  assert.doesNotMatch(headerSource, /scheduleContext|cycle_week|todayChip/);
  assert.match(headerSource, /const dateActionCount = \(notificationsEnabled \? 1 : 0\) \+ 1;/);
  assert.doesNotMatch(headerSource, /taskAssistantEnabled|AssistantTab|task_assistant/);
  assert.match(headerSource, /expandedScheduleWidth > availableScheduleWidth/);
  assert.match(headerSource, /onImportSchedule=\{setImportMode\}/);
  assert.match(headerSource, /initialRecognition=\{importMode === "recognition"\}/);
  assert.match(headerSource, /onBackToPicker=\{\(\) => setSchedulePickerVisible\(true\)\}/);
});

test('web onboarding hides inactive steps from focus and preserves input focus during scrolling', async t => {
  const wizard = await mountOnboarding(t, 'web');
  const steps = wizard.root().findAllByType('AnimatedView').filter(node => node.props.onLayout && 'pointerEvents' in node.props);
  assert.equal(steps.filter(node => node.props['aria-hidden'] === false).length, 1);
  assert.ok(steps.slice(1).every(node => node.props['aria-hidden'] && Object.assign({}, ...node.props.style).visibility === 'hidden'));
  assert.equal(wizard.root().findByType('Scroll').props.keyboardDismissMode, 'none');
});

test('onboarding language segments use the shared switcher and set the selected language', async t => {
  const wizard = await mountOnboarding(t, 'web');
  const switcher = wizard.root().findAllByType('Tabs').find(node => node.props.activeTab === 'uk');
  assert.deepEqual(switcher.props.tabs.map(tab => [tab.id, tab.label]), [['uk', 'UA'], ['en', 'EN']]);
  await act(async () => switcher.props.onTabPress('en'));
  assert.deepEqual(wizard.globalUpdates, [{ language: 'en' }]);
});

async function mountTimeEditor(t, platform = 'android', options = {}) {
  const clock = require('../src/utils/timeFormat.js').getTimeFormat(options.is24Hour);
  const Component = load('src/components/ScheduleTimeEditor.jsx', {
    '../context/TimeFormatContext': { useTimeFormat: () => clock },
    '../../context/TimeFormatContext': { useTimeFormat: () => clock },
    'react-native': { View: 'View', Text: 'Text', TextInput: 'Input', TouchableOpacity: 'Button', StyleSheet: { create: x => x }, Platform: { OS: platform } },
    '@react-native-community/datetimepicker': 'TimePicker',
    'phosphor-react-native': new Proxy({}, { get: (_, key) => key }),
    './ui/TabSwitcher': 'Tabs', './ui/SettingsKit/SettingsGroup': 'Group', './ui/SettingsKit/SettingsRow': 'Row',
    '../utils/haptics': { triggerHaptic() {} },
  }).default;
  const time = load('src/utils/scheduleTime.js');
  const { initialValue, ...props } = options;
  let tree, value = initialValue || { start_time: '08:30', duration: 45, breaks: [10, 20], slotDurations: [45, 60, 80] }, active = true;
  const render = () => React.createElement(Component, {
    value, onChange(next) { value = next; tree.update(render()); }, themeColors: themes.getColors('dark', 'pastelYellow'), lang: 'uk', mode: 'dark', active, ...props,
  });
  if (platform === 'web') {
    const previousWindow = global.window;
    global.window = { matchMedia: () => ({ matches: true }) };
    t.after(() => { global.window = previousWindow; });
  }
  await act(async () => { tree = create(render(), { createNodeMock: (node) => {
    if (node.type === 'input') return { focus() {} };
    if (node.type === 'dialog') return {
      open: false,
      showModal() { this.open = true; },
      close() { this.open = false; node.props.onClose(); },
    };
    return null;
  } }); });
  t.after(async () => act(async () => tree.unmount()));
  return {
    root: () => tree.root, value: () => value,
    slots: () => time.buildScheduleSlots(value.start_time, value.duration, value.breaks, value.slotDurations),
    async setActive(next) { await act(async () => { active = next; tree.update(render()); }); },
    async open(number, field) {
      const label = i18n.t('settings.schedule_editor.timing.slot_time', 'uk', { number, field: i18n.t(`settings.schedule_editor.timing.${field}`, 'uk'), time: clock.time(this.slots()[number - 1][field]) });
      await act(async () => tree.root.findAllByType('Button').find(node => node.props.accessibilityLabel === label).props.onPress());
    },
    async submitTime(value) {
      const input = tree.root.findAllByType('input').find((node) => node.props.name === 'time');
      const currentTarget = { value, selectionStart: value.length, setSelectionRange() {} };
      await act(async () => input.props.onChange({ currentTarget, nativeEvent: { inputType: 'insertFromPaste', data: value } }));
      await act(async () => tree.root.findByType('form').props.onSubmit({ preventDefault() {} }));
    },
  };
}
const clockDate = (hours, minutes) => { const date = new Date(); date.setHours(hours, minutes, 0, 0); return date; };

test('Android time edits derive breaks and resize lessons, while cancel preserves the draft', async t => {
  const editor = await mountTimeEditor(t);
  await editor.open(2, 'start');
  await act(async () => editor.root().findByType('TimePicker').props.onChange({ type: 'set' }, clockDate(9, 30)));
  assert.deepEqual(editor.value().breaks, [15, 20]);
  assert.equal(editor.slots()[2].start, '10:50');
  await editor.open(2, 'end');
  await act(async () => editor.root().findByType('TimePicker').props.onChange({ type: 'set' }, clockDate(10, 45)));
  assert.deepEqual(editor.value().slotDurations, [45, 75, 80]);
  const before = JSON.stringify(editor.value());
  await editor.open(1, 'start');
  await act(async () => editor.root().findByType('TimePicker').props.onChange({ type: 'dismissed' }));
  assert.equal(JSON.stringify(editor.value()), before);
});

test('invalid Android edits keep the previous time and display an inline explanation', async t => {
  const editor = await mountTimeEditor(t);
  const before = JSON.stringify(editor.value());
  await editor.open(2, 'start');
  await act(async () => editor.root().findByType('TimePicker').props.onChange({ type: 'set' }, clockDate(8, 0)));
  assert.equal(JSON.stringify(editor.value()), before);
  assert.equal(editor.root().findAllByType('Text').filter(node => node.props.accessibilityRole === 'alert').length, 1);
});

test('iOS spinner edits apply immediately and leaving onboarding closes the picker', async t => {
  const editor = await mountTimeEditor(t, 'ios');
  await editor.open(1, 'end');
  await act(async () => editor.root().findByType('TimePicker').props.onChange({}, clockDate(9, 30)));
  assert.equal(editor.value().slotDurations[0], 60);
  await act(async () => button(editor.root(), 'common.done').props.onPress());
  assert.equal(editor.value().slotDurations[0], 60);
  await editor.open(2, 'start');
  await editor.setActive(false);
  await editor.setActive(true);
  assert.equal(editor.root().findAllByType('TimePicker').length, 0);
});

test('web time editing maps noon and midnight to different hours and validates 12-hour input', async t => {
  const editor = await mountTimeEditor(t, 'web', { is24Hour: false });
  await editor.open(1, 'start');
  const period = () => editor.root().findByType('select').props;
  assert.equal(period().value, 'AM');
  await editor.submitTime('13:00');
  assert.equal(editor.value().start_time, '08:30');
  await act(async () => period().onChange({ target: { value: 'PM' } }));
  await editor.submitTime('12:00');
  assert.equal(editor.value().start_time, '12:00');
  await editor.open(1, 'start');
  assert.equal(period().value, 'PM');
  await act(async () => period().onChange({ target: { value: 'AM' } }));
  await editor.submitTime('12:00');
  assert.equal(editor.value().start_time, '00:00');
  await editor.open(1, 'start');
  await editor.submitTime('1:25 PM');
  assert.equal(editor.value().start_time, '13:25');
});

test('web time editing commits a validated time through the same adjustment logic', async t => {
  const editor = await mountTimeEditor(t, 'web');
  await editor.open(2, 'start');
  await editor.submitTime('09:30');
  assert.equal(editor.value().breaks[0], 15);
  assert.equal(editor.slots()[2].start, '10:50');
});

test('slot count changes preserve previous numbers and ask before removing a slot with classes', async t => {
  const asked = [];
  let answer = false;
  const confirm = async options => { asked.push(options); return answer; };
  const editor = await mountTimeEditor(t, 'android', { slotLessons: { 3: 2 }, confirm });
  const remove = () => button(editor.root(), 'settings.schedule_editor.timing.remove');
  await act(async () => button(editor.root(), 'settings.schedule_editor.timing.add').props.onPress());
  assert.deepEqual(editor.value().slotDurations, [45, 60, 80, 80]);
  assert.deepEqual(editor.value().breaks, [10, 20, 20]);
  await act(async () => remove().props.onPress());
  assert.deepEqual(editor.value().slotDurations, [45, 60, 80]);
  assert.equal(asked.length, 0, 'an empty slot goes without a question');

  await act(async () => remove().props.onPress());
  assert.equal(asked.length, 1);
  assert.equal(asked[0].title, i18n.t('settings.schedule_editor.timing.remove_title_one', 'uk', { number: 3 }));
  assert.equal(asked[0].message, i18n.t('settings.schedule_editor.timing.remove_lessons_one', 'uk', { count: 2 }));
  assert.equal(asked[0].destructive, true);
  assert.deepEqual(editor.value().slotDurations, [45, 60, 80], 'declining keeps the slot');
  answer = true;
  await act(async () => remove().props.onPress());
  assert.deepEqual(editor.value().slotDurations, [45, 60]);
  assert.deepEqual(editor.value().breaks, [10]);
  await act(async () => remove().props.onPress());
  assert.equal(remove().props.disabled, true, 'the last slot stays');
});

test('editing one held slot uses the shared controls and shifts every following slot', async t => {
  const editor = await mountTimeEditor(t, 'android', { slotNumber: 1 });
  const before = editor.slots();
  assert.equal(button(editor.root(), 'settings.schedule_editor.timing.add'), undefined);
  assert.equal(editor.root().findAllByType('Input').length, 2);
  await editor.open(1, 'start');
  await act(async () => editor.root().findByType('TimePicker').props.onChange({ type: 'set' }, clockDate(9, 0)));
  const after = editor.slots();
  assert.deepEqual(after.map(slot => slot.start), ['09:00', '09:55', '11:15']);
  assert.deepEqual(editor.value().slotDurations, [45, 60, 80]);
  assert.deepEqual(editor.value().breaks, [10, 20]);
  assert.equal(after.length, before.length);
});

test('editing a later held slot renders its own fields and leaves earlier slots unchanged', async t => {
  const editor = await mountTimeEditor(t, 'web', { slotNumber: 3 });
  const before = editor.slots();
  assert.equal(editor.root().findAllByType('Input').length, 1);
  await editor.open(3, 'start');
  await editor.submitTime('11:00');
  assert.deepEqual(editor.slots().slice(0, 2), before.slice(0, 2));
  assert.equal(editor.slots()[2].start, '11:00');
  assert.equal(editor.slots()[2].end, '12:20');
});

test('bulk presets and individual gap edits update the same timeline, including zero-minute gaps', async t => {
  const editor = await mountTimeEditor(t);
  await act(async () => editor.root().findAllByType('Row').find(node => node.props.label === tr('settings.menu.duration.title')).props.onPress());
  await act(async () => editor.root().findAllByType('Tabs')[0].props.onTabPress('45'));
  assert.deepEqual(editor.value().slotDurations, ['45', '45', '45']);
  const gap = editor.root().findAllByType('Input').find(node => node.props.accessibilityLabel === i18n.t('settings.schedule_editor.timing.break_after', 'uk', { number: 1 }));
  await act(async () => gap.props.onChangeText('0'));
  assert.equal(editor.slots()[1].start, '09:15');
  assert.equal(editor.slots()[2].start, '10:20');
});

test('slots past midnight keep their real times, name what does not fit and can be removed in one step', async t => {
  const timing = key => `settings.schedule_editor.timing.${key}`;
  const late = { start_time: '22:00', duration: 45, breaks: [10, 20], slotDurations: [45, 60, 80] };
  const editor = await mountTimeEditor(t, 'android', { initialValue: late });
  const alerts = () => editor.root().findAllByType('Text').filter(node => node.props.accessibilityRole === 'alert').map(node => node.props.children);
  assert.deepEqual(alerts(), [i18n.t(timing('overflow_one'), 'uk', { number: 3, limit: '23:59' })]);
  const lateStart = i18n.t(timing('slot_time'), 'uk', { number: 3, field: tr(timing('start')), time: `00:15 ${tr(timing('next_day'))}` });
  assert.equal(editor.root().findAllByType('Button').find(node => node.props.accessibilityLabel === lateStart).props.disabled, false);
  assert.equal(button(editor.root(), timing('add')).props.disabled, true);
  const trim = editor.root().findAllByType('Button').find(node => node.props.label === i18n.t(timing('trim'), 'uk', { count: 1 }));
  await act(async () => trim.props.onPress());
  assert.deepEqual(editor.value().slotDurations, [45, 60]);
  assert.deepEqual(editor.value().breaks, [10]);
  assert.deepEqual(alerts(), []);
  assert.equal(editor.slots().at(-1).end, '23:55');

  await editor.open(1, 'start');
  await act(async () => editor.root().findByType('TimePicker').props.onChange({ type: 'set' }, clockDate(23, 0)));
  assert.equal(editor.value().start_time, '22:00');
  assert.deepEqual(alerts(), [i18n.t(timing('time_overflow'), 'uk', { limit: '23:59' })]);
});

test('removing slots past midnight that hold classes names the range and waits for confirmation', async t => {
  const asked = [];
  const late = { start_time: '21:00', duration: 45, breaks: [10, 20, 20], slotDurations: [45, 60, 80, 80] };
  const editor = await mountTimeEditor(t, 'android', { initialValue: late, slotLessons: { 4: 1 }, confirm: async options => { asked.push(options); return true; } });
  const trim = editor.root().findAllByType('Button').find(node => node.props.label === i18n.t('settings.schedule_editor.timing.trim', 'uk', { count: 2 }));
  await act(async () => trim.props.onPress());
  assert.equal(asked[0].title, i18n.t('settings.schedule_editor.timing.remove_title_many', 'uk', { from: 3, to: 4 }));
  assert.equal(asked[0].message, i18n.t('settings.schedule_editor.timing.remove_lessons_many', 'uk', { count: 1 }));
  assert.deepEqual(editor.value().slotDurations, [45, 60]);
  assert.ok(editor.root().findAllByType('Text').every(node => node.props.accessibilityRole !== 'alert'));
});

test('slots reset to the default day, asking first when the slots it drops hold classes', async t => {
  const asked = [];
  const eight = { start_time: '07:00', duration: 45, breaks: Array(7).fill(5), slotDurations: Array(8).fill(45) };
  const editor = await mountTimeEditor(t, 'android', { initialValue: eight, slotLessons: { 8: 2 }, confirm: async options => { asked.push(options); return asked.length > 1; } });
  // The settings group shows the button in its header.
  const reset = () => editor.root().findByType('Group').props.headerRight || undefined;
  assert.equal(reset().props.accessibilityLabel, tr('settings.schedule_editor.timing.reset'));
  await act(async () => reset().props.onPress());
  assert.equal(asked[0].title, i18n.t('settings.schedule_editor.timing.remove_title_many', 'uk', { from: 7, to: 8 }));
  assert.equal(editor.value().start_time, '07:00', 'declining keeps the slots');
  await act(async () => reset().props.onPress());
  assert.equal(editor.value().start_time, '08:30');
  assert.deepEqual(editor.value().slotDurations, Array(6).fill(80));
  assert.deepEqual(editor.value().breaks, Array(5).fill(10));
  assert.equal(reset(), undefined, 'the default day has nothing to reset');
});

test('the guest reset asks about every schedule on the device and counts them', async t => {
  const asked = [];
  const Component = load('src/pages/Settings/components/ResetDB.jsx', {
    'react-native': { View: 'View', Text: 'Text', TouchableOpacity: 'Button', StyleSheet: { create: x => x }, Platform: { OS: 'ios' } },
    '../../../context/ScheduleProvider': {
      useScheduleData: () => ({ guest: true, global: {}, schedules: [{ id: 'a' }, { id: 'b' }], isLoading: false, lang: 'uk' }),
      useScheduleActions: () => ({ resetApplication: async () => true, deleteGuestSchedules: async () => {} }),
    },
    '../../../context/AppDialogContext': { useAppDialog: () => ({ confirm: async options => { asked.push(options); return false; } }) },
    '../../../layouts/SettingsScreenLayout': 'Layout', '../../../components/ui/SettingsKit/SettingsGroup': 'Group',
    '../../../components/ui/SettingsKit/SettingsRow': ({ rightContent }) => rightContent,
    '../../../utils/haptics': { triggerHaptic() {} },
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Component)); });
  t.after(async () => act(async () => tree.unmount()));
  await act(async () => button(tree.root, 'common.delete').props.onPress());
  assert.equal(asked[0].title, 'Видалити всі розклади на цьому пристрої?');
  assert.equal(asked[0].message, '2 розклади перейдуть до видалених.');
});

test('a failed reset cannot report success or delete guest schedules, and duplicate confirmations are ignored', async t => {
  let tree, confirmDialog, resolve, calls = 0, guestDeletes = 0;
  const confirmation = new Promise(done => { confirmDialog = done; });
  const haptics = [];
  const Component = load('src/pages/Settings/components/ResetDB.jsx', {
    'react-native': { View: 'View', Text: 'Text', TouchableOpacity: 'Button', StyleSheet: { create: x => x }, Platform: { OS: 'ios' } },
    '../../../context/ScheduleProvider': {
      useScheduleData: () => ({ guest: false, global: {}, isLoading: false, lang: 'uk' }),
      useScheduleActions: () => ({ resetApplication() { calls++; return new Promise(done => { resolve = done; }); }, deleteGuestSchedules: async () => guestDeletes++ }),
    },
    '../../../context/AppDialogContext': { useAppDialog: () => ({ confirm: () => confirmation }) },
    '../../../layouts/SettingsScreenLayout': 'Layout', '../../../components/ui/MorphingLoader': 'Loader',
    '../../../components/ui/SettingsKit/SettingsGroup': 'Group',
    '../../../components/ui/SettingsKit/SettingsRow': ({ rightContent }) => rightContent,
    '../../../utils/haptics': { triggerHaptic: value => haptics.push(value) },
  }).default;
  await act(async () => { tree = create(React.createElement(Component)); });
  t.after(async () => act(async () => tree.unmount()));
  let first, duplicate;
  await act(async () => {
    first = button(tree.root, 'common.wipe').props.onPress();
    duplicate = button(tree.root, 'common.wipe').props.onPress();
  });
  await act(async () => { confirmDialog(true); await first; await duplicate; });
  assert.equal(calls, 1);
  assert.equal(button(tree.root, 'common.wipe').props.disabled, true);
  await act(async () => { resolve(false); });
  assert.equal(guestDeletes, 0);
  assert.ok(!haptics.includes('success'));
  assert.ok(tree.root.findAllByType('Text').some(node => node.props.children === tr('common.action_failed')));
  assert.equal(button(tree.root, 'common.wipe').props.disabled, false);
});


async function mountScheduleControl(t, name, initialValue, options = {}) {
  const alerts = [];
  const globalDrafts = [];
  const Component = load('src/components/' + name + '.jsx', {
    'react-native': {
      View: 'View', Text: 'Text', TextInput: 'Input', Pressable: 'Button', TouchableOpacity: 'Button', StyleSheet: { create: x => x },
      AppState: { addEventListener: () => ({ remove() {} }) }, Linking: { openSettings: async () => {} },
      Platform: { OS: 'android' },
    },
    'phosphor-react-native': new Proxy({}, { get: (_, key) => key }),
    '../context/AppDialogContext': { useAppDialog: () => ({
      alert: async (options) => alerts.push(options),
      confirm: async (options) => { alerts.push(options); return false; },
    }) },
    '../context/ScheduleProvider': {
      useScheduleData: () => ({ lang: 'uk', global: { notificationPreferences: options.notificationPreferences } }),
      useScheduleActions: () => ({ setGlobalDraft: (update) => globalDrafts.push(update({})) }),
    },
    '../utils/deviceService': { refreshCurrentDevicePushRegistration: async () => null },
    './ui/TabSwitcher': 'Tabs', './ui/SettingsKit/SettingsGroup': 'Group', './ui/SettingsKit/SettingsRow': 'Row',
    './ui/AdvancedColorPicker': 'ColorPicker', './ScheduleIcon': 'Icon', './ScheduleIconPickerSheet': 'IconPicker',
    './CalendarSheet/CalendarSheet': 'Calendar', './ui/AppSwitch': 'Switch',
    '../utils/haptics': { triggerHaptic() {} },
    '../services/notificationService': {
      getNotificationPermission: async () => ({ status: 'granted', canAskAgain: true }),
      requestNotificationPermission: options.permission || (async () => ({ status: 'granted', canAskAgain: true })),
    },
  }).default;
  let value, tree, active = true, update;
  function Controlled() {
    const [draft, setDraft] = React.useState(initialValue);
    value = draft; update = setDraft;
    return React.createElement(Component, { value: draft, onChange: setDraft, themeColors: themes.getColors('dark', 'blue'), lang: 'uk', active });
  }
  await act(async () => { tree = create(React.createElement(Controlled)); });
  t.after(async () => act(async () => tree.unmount()));
  return { root: () => tree.root, value: () => value, alerts, globalDrafts,
    async update(fn) { await act(async () => update(fn)); },
    async setActive(next) { await act(async () => { active = next; tree.update(React.createElement(Controlled)); }); },
  };
}

test('the cycle editor shows a legacy UTC Monday on the same day as the schedule west of UTC', async t => {
  const { setTestTimeZone } = require('./testTimeZone.cjs');
  setTestTimeZone(t, 'America/Los_Angeles');
  const editor = await mountScheduleControl(t, 'ScheduleCycleEditor', { repeat: '2', starting_week: '2026-09-07T00:00:00.000Z' });
  const monday = new Date(2026, 8, 7);
  assert.equal(editor.root().findByType('Calendar').props.currentDate.toDateString(), monday.toDateString());
  const row = editor.root().findAllByType('Row').find(item => item.props.icon === 'CalendarBlank');
  assert.equal(row.props.value, monday.toLocaleDateString('uk', { day: 'numeric', month: 'long', year: 'numeric' }));
});

test('the cycle editor stores the chosen calendar day without converting local midnight to UTC', async t => {
  const { setTestTimeZone } = require('./testTimeZone.cjs');
  setTestTimeZone(t, 'Europe/Kyiv');
  const editor = await mountScheduleControl(t, 'ScheduleCycleEditor', { repeat: '2', starting_week: null });
  await act(async () => editor.root().findByType('Calendar').props.onDateSelect(new Date(2026, 8, 7)));
  assert.equal(editor.value().starting_week, '2026-09-07');
  assert.equal(editor.root().findByType('Calendar').props.currentDate.getDay(), 1);
});

test('the weeks stepper stays within the supported range and clamps stored values', async t => {
  const editor = await mountScheduleControl(t, 'ScheduleCycleEditor', { repeat: '1', starting_week: '2026-10-12' });
  const fewer = () => rowControl(editor.root(), 'settings.schedule_editor.fewer_weeks');
  const more = () => rowControl(editor.root(), 'settings.schedule_editor.more_weeks');
  assert.equal(fewer().props.disabled, true);
  while (!more().props.disabled) await act(async () => more().props.onPress());
  assert.equal(editor.value().repeat, '12');
  await act(async () => fewer().props.onPress());
  assert.equal(editor.value().repeat, '11');
  await editor.update(previous => ({ ...previous, repeat: '99' }));
  assert.equal(more().props.disabled, true, 'an out-of-range stored value reads as the maximum');
  await act(async () => fewer().props.onPress());
  assert.equal(editor.value().repeat, '11');
  await act(async () => editor.root().findAllByType('Row').find(row => row.props.icon === 'CalendarBlank').props.onPress());
  assert.equal(editor.root().findByType('Calendar').props.visible, true);
  await editor.setActive(false);
  await editor.setActive(true);
  assert.equal(editor.root().findByType('Calendar').props.visible, false);
  await editor.update(previous => ({ ...previous, starting_week: null }));
  assert.equal(editor.root().findAllByType('Row').find(row => row.props.icon === 'CalendarBlank').props.value, null);
});

test('identity editor applies custom colors and icons without losing schedule fields', async t => {
  const editor = await mountScheduleControl(t, 'ScheduleIdentityEditor', { name: 'Course', color: '#123456', repeat: '2' });
  await act(async () => editor.root().findAllByType('Row').find(row => row.props.label === tr('settings.schedule_editor.color')).props.onPress());
  assert.equal(editor.root().findByType('ColorPicker').props.visible, true);
  await act(async () => editor.root().findByType('ColorPicker').props.onSave('#654321'));
  await act(async () => editor.root().findAllByType('Row').find(row => row.props.label === tr('settings.schedule_editor.icon')).props.onPress());
  await act(async () => editor.root().findByType('IconPicker').props.onSelect('book'));
  assert.deepEqual(editor.value(), { name: 'Course', color: '#654321', repeat: '2', icon: 'book' });
  assert.equal(editor.root().findByType('IconPicker').props.visible, false);
});

test('Auto shows the global time and can replace a fixed reminder with the same duration', async t => {
  const editor = await mountScheduleControl(t, 'SchedulePreferencesEditor', { name: 'Course' }, {
    notificationPreferences: { defaultReminderMinutes: 15 },
  });
  const row = () => editor.root().findAllByType('Row')[0];
  assert.equal(row().props.value, 'Авто (за 15 хв)');
  await act(async () => row().props.onPress());
  const choice = label => editor.root().findAllByType('Button').find(node => node.props.accessibilityLabel === label);
  assert.equal(choice('Авто (за 15 хв)').props.accessibilityState.checked, true);
  assert.ok(editor.root().findAllByType('Text').some(node => node.props.children === tr('schedule.reminders.auto_hint')));
  await act(async () => choice('за 15 хв').props.onPress());
  assert.equal(row().props.value, 'за 15 хв');
  assert.deepEqual(editor.value().reminder, { enabled: true, minutesBefore: 15 });
  await act(async () => choice('Авто (за 15 хв)').props.onPress());
  assert.deepEqual(editor.value(), { name: 'Course' });
  assert.equal(row().props.value, 'Авто (за 15 хв)');
});

test('reminder permission preserves concurrent schedule edits and switching off cancels a pending enable', async t => {
  const permission = gate();
  const editor = await mountScheduleControl(t, 'SchedulePreferencesEditor', { name: 'Before', reminder: { enabled: false } }, { permission: () => permission.promise });
  await act(async () => editor.root().findAllByType('Row')[0].props.onPress());
  const choices = () => editor.root().findAllByType('Button');
  await act(async () => { choices().find(node => node.props.accessibilityLabel === i18n.t('schedule.reminders.before_minutes', 'uk', { minutes: '5' })).props.onPress(); });
  await editor.update(prev => ({ ...prev, name: 'Latest' }));
  await act(async () => { permission.resolve({ status: 'granted' }); await permission.promise; });
  assert.equal(editor.value().name, 'Latest');
  assert.equal(editor.value().reminder.minutesBefore, 5);

  const pending = gate();
  const canceled = await mountScheduleControl(t, 'SchedulePreferencesEditor', { reminder: { enabled: false } }, { permission: () => pending.promise });
  await act(async () => canceled.root().findAllByType('Row')[0].props.onPress());
  await act(async () => { canceled.root().findAllByType('Button').find(node => node.props.accessibilityLabel === i18n.t('schedule.reminders.before_minutes', 'uk', { minutes: '5' })).props.onPress(); });
  await act(async () => canceled.root().findAllByType('Button').find(node => node.props.accessibilityLabel === tr('schedule.reminders.off')).props.onPress());
  await act(async () => { pending.resolve({ status: 'granted' }); await pending.promise; });
  assert.deepEqual(canceled.value().reminder, { enabled: false });
});

test('permission denial leaves reminders off and offers the system settings', async t => {
  const editor = await mountScheduleControl(t, 'SchedulePreferencesEditor', { reminder: { enabled: false } }, { permission: async () => ({ status: 'denied', canAskAgain: false }) });
  await act(async () => editor.root().findAllByType('Row')[0].props.onPress());
  await act(async () => editor.root().findAllByType('Button').find(node => node.props.accessibilityLabel === i18n.t('schedule.reminders.before_minutes', 'uk', { minutes: '5' })).props.onPress());
  assert.deepEqual(editor.value().reminder, { enabled: false });
  assert.equal(editor.alerts[0].message, tr('settings.notifications.permission_denied'));
  assert.equal(editor.alerts[0].confirmLabel, tr('settings.notifications.open_settings'));
  assert.equal(editor.globalDrafts.length, 0);
});

test('choosing a schedule reminder turns class reminders back on when they were switched off', async t => {
  const editor = await mountScheduleControl(t, 'SchedulePreferencesEditor', { reminder: { enabled: false } }, {
    notificationPreferences: { pushByType: { lesson_reminder: false } },
  });
  await act(async () => editor.root().findAllByType('Row')[0].props.onPress());
  await act(async () => editor.root().findAllByType('Button').find(node => node.props.accessibilityLabel === i18n.t('schedule.reminders.before_minutes', 'uk', { minutes: '5' })).props.onPress());
  assert.deepEqual(editor.value().reminder, { enabled: true, minutesBefore: 5 });
  assert.deepEqual(editor.globalDrafts, [{ notificationPreferences: { pushByType: { lesson_reminder: true } } }]);
});

test('invalid durations expose a field error and never keep old times enabled', async t => {
  const editor = await mountTimeEditor(t);
  await act(async () => editor.root().findAllByType('Input').find(node => node.props.accessibilityLabel === i18n.t('settings.schedule_editor.timing.slot_duration', 'uk', { number: 2 })).props.onChangeText('0'));
  assert.ok(editor.root().findAllByType('Text').some(node => node.props.children === tr('settings.schedule_editor.timing.duration_range')));
  const times = editor.root().findAllByType('Button').filter(node => node.props.accessibilityLabel?.includes(': '));
  assert.ok(times.length > 0);
  assert.ok(times.every(node => node.props.disabled && node.props.accessibilityLabel.endsWith('—')));
});

test('onboarding commits shared identity and cycle settings with normalized values', async t => {
  const wizard = await mountOnboarding(t);
  await act(async () => wizard.root().findAllByType('Input').find(node => node.props.accessibilityLabel === tr('common.schedule_name')).props.onChangeText('  My course  '));
  while (!rowControl(wizard.root(), 'settings.schedule_editor.more_weeks').props.disabled) {
    await act(async () => rowControl(wizard.root(), 'settings.schedule_editor.more_weeks').props.onPress());
  }
  await act(async () => wizard.root().findByType('IconPicker').props.onSelect('book'));
  await act(async () => wizard.root().findByType('ColorPicker').props.onSave('#654321'));
  for (let i = 0; i < 4; i++) await act(async () => advanceOnboarding(wizard));
  await act(async () => button(wizard.root(), 'common.done').props.onPress());
  assert.equal(wizard.added[0].name, 'My course');
  assert.equal(wizard.added[0].repeat, 12);
  assert.equal(wizard.added[0].icon, 'book');
  assert.equal(wizard.added[0].color, '#654321');
  assert.equal(wizard.added[0].duration, load('src/utils/scheduleTime.js').createScheduleTimingDraft().duration);
});


test('native backup picker previews the copied JSON and preserves the imported task list', async t => {
  let picks = 0;
  const modal = await mountImport(t, () => assert.fail('A backup stays local'), '', 'android', false, {
    picker: { getDocumentAsync: async options => { picks++; assert.equal(options.copyToCacheDirectory, true); return { assets: [{ uri: 'file:///picked.json', size: 400 }] }; } },
    files: { EncodingType: { UTF8: 'utf8' }, readAsStringAsync: async uri => {
      assert.equal(uri, 'file:///picked.json');
      return JSON.stringify({ name: 'Restored', planitBackupVersion: 1, tasks: [{ id: 'task', text: 'Read' }] });
    } },
  });
  const fileButton = modal.root().findAllByType('Button').find(node => node.props.children?.some?.(child => child?.props?.children === tr('share.import_file')));
  await act(async () => fileButton.props.onPress());
  assert.equal(picks, 1);
  assert.equal(modal.root().findByType('SharedSchedulePreview').props.schedule.tasks.length, 1);
  assert.deepEqual(modal.added, []);
  await act(async () => button(modal.root(), 'share.add_to_account_btn').props.onPress());
  assert.equal(modal.added[0].tasks[0].text, 'Read');
});

test('late native file metadata cannot replace a new backup after reopening the import sheet', async t => {
  for (const platform of ['android', 'ios']) {
    const info = Promise.withResolvers();
    const reads = [], deleted = [];
    let picks = 0;
    const modal = await mountImport(t, undefined, '', platform, false, {
      picker: { getDocumentAsync: async () => ({ assets: [++picks === 1
        ? { uri: 'file:///old.json' } : { uri: 'file:///new.json', size: 120 }] }) },
      files: {
        EncodingType: { UTF8: 'utf8' },
        getInfoAsync: () => info.promise,
        readAsStringAsync: async uri => {
          reads.push(uri);
          return JSON.stringify({ name: uri, planitBackupVersion: 1, tasks: [] });
        },
        deleteAsync: async uri => deleted.push(uri),
      },
    });
    const pick = () => button(modal.root(), 'share.import_file').props.onPress();
    let first;
    await act(async () => { first = pick(); await pick(); });
    assert.equal(picks, 1);
    await act(async () => modal.root().findByType('Sheet').props.onClose());
    await modal.update(false);
    await modal.update(true);
    await act(async () => pick());
    await act(async () => { info.resolve({ size: 100 }); await first; });
    assert.deepEqual(reads, ['file:///new.json']);
    assert.deepEqual(deleted, ['file:///new.json', 'file:///old.json']);
    assert.equal(modal.root().findByType('SharedSchedulePreview').props.schedule.name, 'file:///new.json');
    await act(async () => button(modal.root(), 'share.add_to_account_btn').props.onPress());
    assert.deepEqual(modal.added.map(item => item.name), ['file:///new.json']);
  }
});

test('a late import save does not dismiss a reopened sheet or discard its source file', async t => {
  const save = Promise.withResolvers();
  const onImported = t.mock.fn();
  const modal = await mountImport(t, undefined, '', 'web', false, {
    props: { initialRecognition: true, onImported }, save: () => save.promise,
  });
  const preview = name => act(async () => modal.root().findByType('Recognition').props.onPreview({
    fromFile: true, recognized: true, scheduleName: name, scheduleData: { id: name, name },
  }));
  const add = () => button(modal.root(), 'onboarding.create_schedule').props.onPress();
  await preview('First');
  await act(async () => { void add(); });
  assert.equal(modal.added.length, 1);
  await modal.update(false);
  await modal.update(true);
  await preview('Second');
  await act(async () => save.resolve());
  assert.equal(onImported.mock.callCount(), 0);
  assert.equal(modal.closed(), 0);
  await act(async () => add());
  assert.deepEqual(modal.active, ['First', 'Second']);
  assert.equal(onImported.mock.callCount(), 1);
  assert.equal(modal.closed(), 1);
});

test('schedule file import copy mentions drag-and-drop only on desktop web, not touch or native devices', async t => {
  const previousWindow = global.window;
  t.after(() => { global.window = previousWindow; });

  global.window = { matchMedia: () => ({ matches: false }) };
  const desktopWeb = await mountImport(t, () => {}, '', 'web', false);
  const desktopTexts = desktopWeb.root().findAllByType('Text').map(node => node.props.children);
  assert.ok(desktopTexts.includes(tr('share.import_file_drop')));
  assert.ok(!desktopTexts.includes(tr('share.import_file')));

  global.window = { matchMedia: () => ({ matches: true }) };
  const mobileWeb = await mountImport(t, () => {}, '', 'web', false);
  const mobileWebTexts = mobileWeb.root().findAllByType('Text').map(node => node.props.children);
  assert.ok(mobileWebTexts.includes(tr('share.import_file')));
  assert.ok(!mobileWebTexts.includes(tr('share.import_file_drop')));

  const nativePhone = await mountImport(t, () => {}, '', 'ios', false);
  const nativeTexts = nativePhone.root().findAllByType('Text').map(node => node.props.children);
  assert.ok(nativeTexts.includes(tr('share.import_file')));
  assert.ok(!nativeTexts.includes(tr('share.import_file_drop')));
});

test('on a phone import opens fitted to the entry form with interactive keyboard behavior and expands for preview', async t => {
  const modal = await mountImport(t, async () => ({ scheduleName: 'Shared', scheduleData: {} }), '', 'ios', false);
  const sheet = () => modal.root().findByType('Sheet').props;
  assert.equal(sheet().keyboardBehavior, 'interactive');
  assert.equal(sheet().initialSnapIndex, 0);
  assert.ok(typeof sheet().snapPoints[0] === 'number' && sheet().snapPoints[0] < 540, 'entry sheet opens compact instead of wasting half the screen');
  await act(async () => modal.root().findByType('Input').props.onChangeText('ABCDEFGH'));
  await act(async () => button(modal.root(), 'share.find_btn').props.onPress());
  assert.deepEqual([sheet().snapPoints, sheet().initialSnapIndex], [['72%', '100%'], 1]);
});

test('a failed keep-both choice leaves the original draft intact and a retry creates one copy', async t => {
  let deliver;
  const options = {
    online: true, readLocal: async () => fixture(), readCloud: async () => newerCloudData(),
    subscribe: (_uid, callback) => { deliver = callback; },
  };
  const provider = await mountProvider(t, options);
  await act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, name: 'Local' })));
  await act(async () => deliver(newerCloudData(), false));
  options.failWrite = true;
  const choose = () => provider.state().handleResolveConflict('existing', 'both');
  await act(async () => assert.equal(await choose(), false));
  assert.deepEqual(provider.state().schedules.map(item => item.name), ['Local']);
  assert.equal(provider.state().conflictQueue.length, 1);
  options.failWrite = false;
  await act(async () => assert.equal(await choose(), true));
  assert.deepEqual(provider.state().schedules.map(item => item.name), ['Cloud update', 'Local (відновлена копія)']);
  assert.equal(provider.state().conflictQueue.length, 0);
  assert.equal(provider.state().isDirty, true);
});

test('switching accounts during conflict recovery cannot copy the old cloud document to the next account', async t => {
  let deliver;
  const recovery = gate();
  const provider = await mountProvider(t, {
    readLocal: async () => fixture(),
    subscribe: (_uid, callback) => { deliver = callback; },
    saveRecovery: (_data, _uid, reason) => reason === 'before-conflict-choice:cloud' ? recovery.promise : undefined,
  });
  await act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, name: 'Private draft' })));
  await act(async () => deliver(newerCloudData(), false));
  let resolving;
  await act(async () => { resolving = provider.state().handleResolveConflict('existing', 'cloud'); });
  await provider.refreshUser('user-2');
  await act(async () => {
    recovery.resolve();
    assert.equal(await resolving, false);
  });
  assert.equal(provider.state().schedule.name, 'Existing schedule');
  assert.equal(provider.state().conflictQueue.length, 0);
  assert.ok(provider.writes.every(write => write.data.schedules[0].name !== 'Cloud update'));
});

test('a conflict in one schedule does not withhold other server changes', async t => {
  let deliver;
  const provider = await mountProvider(t, {
    readLocal: async () => fixture(),
    subscribe: (_uid, callback) => { deliver = callback; },
  });
  await act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, name: 'Local' })));
  const remote = newerCloudData();
  remote.schedules.push({ ...remote.schedules[0], id: 'new', name: 'Other schedule' });
  await act(async () => deliver(remote, false));
  assert.equal(provider.state().conflictQueue.length, 1);
  assert.deepEqual(provider.state().schedules.map(item => item.name), ['Local', 'Other schedule']);
  assert.equal(provider.writes.at(-1).data.schedules[1].id, 'new');
});

test('a refresh started before a successful save cannot raise a false rollback conflict', async t => {
  const read = gate();
  const provider = await mountProvider(t, {
    readLocal: async () => fixture(), readCloud: () => read.promise,
    saveCloud: async (_uid, data) => ({
      schedules: data.schedules.map(item => ({ ...item, version: 2, baseVersion: 2, lastSynced: item.lastModified })),
    }),
  });
  let refresh;
  await act(async () => { refresh = provider.state().reloadAllSchedules(); });
  await act(async () => {
    provider.state().setScheduleDraft(prev => ({ ...prev, name: 'Saved' }));
    assert.equal(await provider.state().saveNow(), true);
  });
  await act(async () => { read.resolve(fixture()); await refresh; });
  assert.equal(provider.state().conflictQueue.length, 0);
  assert.equal(provider.state().schedule.name, 'Saved');
  assert.equal(provider.state().isDirty, false);
});

test('manual refresh treats an empty server as a missing remote copy, preserving the local schedule', async t => {
  const provider = await mountProvider(t, { readLocal: async () => fixture(), readCloud: async () => null });
  await act(async () => provider.state().reloadAllSchedules());
  assert.equal(provider.state().conflictQueue[0]?.reason, 'remote-missing');
  assert.equal(provider.state().schedule.name, 'Existing schedule');
});

test('a terminated listener retries with backoff, clears its error on recovery and stops after sign-out', async t => {
  const clock = captureProviderTimers(t);
  const listeners = [];
  const provider = await mountProvider(t, {
    online: true, readLocal: async () => fixture(),
    subscribe: (uid, deliver, fail) => { listeners.push({ uid, deliver, fail }); },
  });
  const failure = { code: 'unavailable', message: 'Connection lost' };
  await act(async () => listeners[0].fail(failure));
  assert.equal(provider.state().error, failure.message);
  await clock.advance(1999);
  assert.equal(listeners.length, 1);
  await clock.advance(1);
  await act(async () => listeners[1].fail(failure));
  await clock.advance(3999);
  assert.equal(listeners.length, 2);
  await clock.advance(1);
  await act(async () => listeners[2].deliver(newerCloudData(), false));
  assert.equal(provider.state().error, null);
  assert.equal(provider.state().schedule.name, 'Cloud update');
  await act(async () => listeners[2].fail(failure));
  await provider.refreshUser('user-2');
  await clock.advance(60000);
  assert.deepEqual(listeners.map(item => item.uid), ['user-1', 'user-1', 'user-1', 'user-2']);
});

test('editing account files does not copy unchanged per-device preferences into the cloud', async t => {
  let saved;
  const provider = await mountProvider(t, {
    readLocal: async () => fixture(),
    readPrefs: async () => ({ theme: ['dark', 'cyan'], language: 'en', navigationStyle: 'floating' }),
    saveCloud: async (_uid, outgoing) => {
      saved = outgoing.global;
      return { global: { ...saved, version: 2, baseVersion: 2, lastSynced: saved.lastModified } };
    },
  });
  await act(async () => {
    provider.state().setGlobalDraft(prev => ({ ...prev, fileLibrary: [{ id: 'new-file' }] }));
    await provider.state().saveNow();
  });
  assert.deepEqual(saved.theme, ['light', 'blue']);
  assert.equal(saved.language, 'uk');
  assert.equal(saved.navigationStyle, undefined);
  assert.deepEqual(saved.fileLibrary, [{ id: 'new-file' }]);
  assert.deepEqual(provider.state().global.theme, ['dark', 'cyan']);
});

test('a guest transfer with files retries against current account settings without reapplying a device draft', async t => {
  const writes = [], guestWrites = [];
  let reads = 0, copies = 0;
  const original = { global: {}, schedules: [{ id: 'local', name: 'Local' }] };
  const file = { id: 'copied', storageMode: 'local' };
  const Modal = load('src/components/modals/MigrationModal.jsx', {
    'react-native': { View: 'View', Text: 'Text', StyleSheet: { create: x => x }, useWindowDimensions: () => ({ height: 800 }) },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0, top: 0 }) },
    'phosphor-react-native': { CloudArrowUp: 'Upload' },
    '../ui/SelectionButton': 'Selection',
    '../ui/BottomSheet': { __esModule: true, default: 'Sheet', SheetFlatList: 'List' },
    '../../hooks/useAppTheme': () => ({ colors: themes.getColors('light', 'blue') }),
    '../../context/BottomSheetPresentationContext': { useBottomSheetPresentation: () => ({ usesDialogs: false }) },
    '../../config/layoutMetrics': { getFittedSheetSnapPoints: () => ['80%'], getSafeBottomPadding: () => 12, SHEET_HANDLE_HEIGHT: 24 },
    '../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'uk', global: { theme: ['dark', 'cyan'] } }) },
    '../../utils/haptics': { triggerHaptic() {} },
    '../../utils/idGenerator': { generateId: () => 'target' },
    '../../utils/storage': { getLocalSchedule: async () => original, saveLocalSchedule: async draft => guestWrites.push(draft) },
    '../../services/attachmentService': {
      copyScheduleAttachments: async schedule => { copies++; return { schedule, files: [file] }; },
      upsertAttachmentLibraryFiles: (current, added) => [...current, ...added],
    },
    '../../config/firestore': {
      getGlobalSettingsFromServer: async () => ({ version: ++reads, theme: ['light', 'blue'], fileLibrary: [{ id: 'existing' }] }),
      saveSchedule: async (_uid, payload) => {
        writes.push(payload);
        if (writes.length === 1) throw Object.assign(new Error('Conflict'), { code: 'sync/conflict' });
        return payload;
      },
    },
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Modal, { userId: 'owner' })); });
  t.after(async () => act(async () => tree.unmount()));
  const migrate = () => tree.root.findAllByType('Button')[1].props.onPress();
  await act(migrate);
  assert.equal(guestWrites.at(-1).schedules[0].isDeleted, undefined);
  await act(migrate);
  assert.equal(copies, 1);
  assert.deepEqual(writes.map(write => write.global.version), [1, 2]);
  assert.deepEqual(writes.map(write => write.schedules[0].id), ['target', 'target']);
  assert.deepEqual(writes[1].global.theme, ['light', 'blue']);
  assert.deepEqual(writes[1].global.fileLibrary, [{ id: 'existing' }, file]);
  assert.equal(guestWrites.at(-1).schedules[0].isDeleted, true);
});

test('choosing the cloud cannot discard an edit made after the conflict was shown', async t => {
  let deliver;
  const provider = await mountProvider(t, {
    readLocal: async () => fixture(),
    subscribe: (_uid, callback) => { deliver = callback; },
  });
  await act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, name: 'First edit' })));
  await act(async () => deliver(newerCloudData(), false));
  await act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, name: 'New edit' })));
  const choose = () => provider.state().handleResolveConflict('existing', 'cloud');
  await act(async () => assert.equal(await choose(), false));
  assert.equal(provider.state().conflictQueue[0].local.name, 'New edit');
  assert.equal(provider.state().schedule.name, 'New edit');
  await act(async () => assert.equal(await choose(), true));
  assert.equal(provider.state().schedule.name, 'Cloud update');
});

test('two devices converge after an offline edit, another change during the choice, and keeping both', async t => {
  const clock = captureProviderTimers(t);
  const server = fixture();
  const uploads = [];
  const device = async online => {
    let deliver;
    const provider = await mountProvider(t, {
      online, readLocal: async () => fixture(), readCloud: async () => structuredClone(server),
      subscribe: (_uid, callback) => { deliver = callback; },
      saveCloud: async (_uid, { schedules }) => {
        const committed = schedules.map(draft => {
          const index = server.schedules.findIndex(item => item.id === draft.id);
          const base = server.schedules[index]?.version || 0;
          assert.equal(draft.baseVersion, base);
          const saved = { ...draft, version: base + 1, baseVersion: base + 1, lastSynced: draft.lastModified };
          if (index < 0) server.schedules.push(saved);
          else server.schedules[index] = saved;
          uploads.push(saved.name);
          return saved;
        });
        return { schedules: committed };
      },
    });
    return {
      ...provider,
      edit: name => act(async () => provider.state().setScheduleDraft(prev => ({ ...prev, name }))),
      receive: () => act(async () => deliver(structuredClone(server), false)),
    };
  };
  const first = await device(true);
  const second = await device(false);
  await second.edit('Offline');
  await first.edit('First change');
  await clock.advance(2500);
  await second.connect();
  await second.receive();
  assert.equal(second.state().conflictQueue[0].cloud.name, 'First change');
  await first.edit('Later change');
  await clock.advance(2500);
  await second.receive();
  const choose = action => act(async () => assert.equal(await second.state().handleResolveConflict('existing', action), true));
  await choose('local');
  assert.equal(second.state().conflictQueue[0].cloud.name, 'Later change');
  assert.equal(second.state().conflictQueue[0].local.name, 'Offline');
  await choose('both');
  await clock.advance(3000);
  await first.receive();
  await second.receive();
  assert.deepEqual(uploads, ['First change', 'Later change', 'Offline (відновлена копія)']);
  assert.deepEqual(first.state().schedules, second.state().schedules);
  assert.deepEqual(first.state().schedules, server.schedules);
  for (const client of [first, second]) {
    assert.equal(client.state().isDirty, false);
    assert.deepEqual(client.state().conflictQueue, []);
  }
});

test('typing a protected copy code requires a separate request and checks approval again on import', async t => {
  const code = 'D'.repeat(26);
  const calls = [];
  let access = 'request';
  const modal = await mountImport(t, async () => ({
    id: code, access, requireSignIn: true, requireApproval: true,
    ...(access === 'active' && { scheduleName: 'Approved', scheduleData: { name: 'Approved' } }),
  }), code, 'android', false, {
    user: { uid: 'reader', emailVerified: true },
    request: async (...args) => { calls.push(args); return { access: 'pending' }; },
  });
  assert.equal(button(modal.root(), 'share.add_to_account_btn'), undefined);
  await act(async () => modal.root().findByType('Input').props.onChangeText('   '));
  await act(async () => button(modal.root(), 'share.request_access').props.onPress());
  assert.deepEqual(calls, [['reader', code, undefined]]);
  assert.equal(modal.root().findAllByType('SharedSchedulePreview').length, 0);
  access = 'active';
  await act(async () => button(modal.root(), 'share.check_request').props.onPress());
  assert.equal(modal.root().findAllByType('SharedSchedulePreview').length, 1);
  access = 'blocked';
  await act(async () => button(modal.root(), 'share.add_to_account_btn').props.onPress());
  assert.deepEqual(modal.added, []);
});
