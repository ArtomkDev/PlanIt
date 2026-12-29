const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');
const { loadStorageModule, makeStorage } = require('./localScheduleStorage.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

const compileModule = (filePath, mocks = new Map()) => {
  const source = fs.readFileSync(filePath, 'utf8');
  const transformed = babel.transformSync(source, {
    filename: filePath,
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code;
  const testModule = new Module(filePath, module);
  testModule.filename = filePath;
  testModule.paths = Module._nodeModulePaths(path.dirname(filePath));
  const originalRequire = testModule.require.bind(testModule);
  testModule.require = (request) => mocks.get(request) || originalRequire(request);
  testModule._compile(transformed, filePath);
  return testModule.exports;
};

const fingerprintPath = path.resolve(__dirname, '../src/utils/scheduleDataFingerprint.js');
const fingerprint = compileModule(fingerprintPath);
const identity = compileModule(path.resolve(__dirname, '../src/utils/scheduleIdentity.js'));
const liveData = compileModule(path.resolve(__dirname, '../src/utils/liveScheduleData.js'));
const i18n = compileModule(path.resolve(__dirname, '../src/utils/i18n.js'));
const scheduleDisplay = compileModule(path.resolve(__dirname, '../src/utils/scheduleDisplay.js'), new Map([['./i18n', i18n]]));
const syncPath = path.resolve(__dirname, '../src/utils/scheduleSync.js');
const sync = compileModule(syncPath, new Map([
  ['./scheduleDataFingerprint', fingerprint],
  ['./scheduleIdentity', identity],
  ['./scheduleDisplay', scheduleDisplay],
  ['./i18n', i18n],
]));
const createDefaultDataPath = path.resolve(__dirname, '../src/config/createDefaultData.js');
const navigationMetrics = compileModule(path.resolve(__dirname, '../src/navigation/navigationMetrics.js'), new Map([
  ['../config/scheduleRecognition', { taskAssistantEnabled: false }],
  ['expo-constants', { __esModule: true, default: {}, ExecutionEnvironment: { StoreClient: 'storeClient' } }],
  ['react-native', { Platform: { OS: 'web' } }],
]));
const createDefaultData = compileModule(createDefaultDataPath, new Map([
  ['../navigation/navigationMetrics', navigationMetrics],
])).default;
const liveService = compileModule(path.resolve(__dirname, '../src/services/liveScheduleService.js'), new Map([
  ['firebase/firestore', {}],
  ['../config/firebase', { db: {} }],
  ['../utils/scheduleIdentity', identity],
]));
const shareServicePath = path.resolve(__dirname, '../src/services/shareService.js');
const shareService = compileModule(shareServicePath, new Map([
  ['./liveScheduleService', liveService],
  ['react-native', { Platform: { OS: 'web' } }],
  ['firebase/firestore', {}],
  ['expo-crypto', {}],
  ['../config/firebase', { db: {} }],
  ['../utils/scheduleValidation', { sanitizeSharedScheduleForPreview: value => value }],
]));

test('new public shares start with 26-character random codes and do not expose the account email', async () => {
  const writes = [];
  const service = compileModule(shareServicePath, new Map([
    ['./liveScheduleService', liveService],
    ['react-native', { Platform: { OS: 'web' } }],
    ['firebase/firestore', {
      doc: (_db, ...segments) => segments.join('/'),
      writeBatch: () => ({ set: (reference, value) => writes.push({ reference, value }), commit: async () => {} }),
    }],
    ['expo-crypto', { getRandomBytes: length => new Uint8Array(length).fill(17) }],
    ['../config/firebase', { db: {} }],
    ['../utils/scheduleValidation', { sanitizeSharedScheduleForPreview: value => value }],
  ]));
  const code = await service.createSharedSchedule({ uid: 'owner', email: 'private@example.com' }, { name: 'Share' }, 7);
  assert.equal(code.length, 26);
  assert.match(code, /^[A-Z0-9]{26}$/);
  assert.equal(writes[0].value.ownerName, 'User');
  assert.equal(writes[0].value.publicProjection, true);
  assert.equal(writes[1].reference, `public_shared_schedules/${code}`);
  assert.equal(writes[0].value.expiresAt.getTime(), writes[0].value.createdAt + 7 * 86400000);
  assert.equal(writes[1].value.expiresAt.getTime(), writes[0].value.expiresAt.getTime());
  assert.equal('ownerId' in writes[1].value, false);
  assert.equal('ownerName' in writes[1].value, false);
  assert.equal(JSON.stringify(writes[0].value).includes('private@example.com'), false);
  assert.equal(service.normalizeShareCodeInput('ABCDE'), 'ABCDE');
  await service.createSharedSchedule({ uid: 'owner' }, { name: 'Secret' }, 7, { requireApproval: true });
  assert.equal(writes[2].value.requireSignIn, true);
  assert.equal(writes[2].value.scheduleName, 'Secret');
  assert.deepEqual(Object.keys(writes[3].value).sort(), ['expiresAt', 'id', 'isActive', 'requireApproval', 'requireSignIn']);
  assert.equal(writes[3].value.expiresAt.getTime(), writes[2].value.expiresAt.getTime());
  assert.equal(writes[3].value.requireApproval, true);
  await service.createSharedSchedule({ uid: 'owner' }, { name: 'Signed' }, 7, {
    author: { name: ' Olena ', photoURL: 'https://example.com/a.jpg', uid: 'owner' },
  });
  assert.deepEqual(writes[4].value.author, { name: 'Olena', photoURL: 'https://example.com/a.jpg' });
  assert.deepEqual(writes[5].value.author, writes[4].value.author);
  await service.createSharedSchedule({ uid: 'owner' }, { name: 'Unsafe' }, 7, { author: { name: 'Olena', photoURL: 'javascript:alert(1)' } });
  assert.deepEqual(writes[7].value.author, { name: 'Olena' });
  assert.equal(service.getSharedScheduleAuthor({ ownerName: 'Teacher' }).name, 'Teacher');
  assert.equal(service.getSharedScheduleAuthor({}), null);
});

const shareServiceWith = ({ isTaken, isHidden = () => false, canCreate = true }) => {
  const attempts = [];
  const created = [];
  let seed = 0;
  const denied = () => Object.assign(new Error('denied'), { code: 'permission-denied' });
  const service = compileModule(shareServicePath, new Map([
    ['./liveScheduleService', liveService],
    ['react-native', { Platform: { OS: 'web' } }],
    ['firebase/firestore', {
      doc: (_db, ...segments) => segments.join('/'),
      writeBatch: () => {
        const paths = [];
        return {
          set: (reference) => paths.push(reference),
          commit: async () => {
            const code = paths[0].split('/').pop();
            attempts.push(code);
            if (isTaken(code) || isHidden(code) || !canCreate) throw denied();
            created.push(code);
          },
        };
      },
      getDocFromServer: async (reference) => {
        const code = reference.split('/').pop();
        if (isHidden(code)) throw denied();
        return { exists: () => isTaken(code) };
      },
    }],
    ['expo-crypto', { getRandomBytes: length => new Uint8Array(length).fill(seed++ % 36) }],
    ['../config/firebase', { db: {} }],
    ['../utils/scheduleValidation', { sanitizeSharedScheduleForPreview: value => value }],
  ]));
  const share = () => service.createSharedSchedule({ uid: 'owner' }, { name: 'Share' }, 7);
  return { attempts, created, share };
};

test('an occupied share code is never overwritten and the code grows when a length is exhausted', async () => {
  const { attempts, created, share } = shareServiceWith({ isTaken: code => code.length === 26, isHidden: code => code === attempts[1] });
  const code = await share();
  assert.equal(code.length, 27);
  assert.deepEqual(attempts.map(attempt => attempt.length), [26, 26, 26, 26, 26, 27]);
  assert.deepEqual(created, [code]);
});

test('a share write rejected for another reason reports that error instead of retrying', async () => {
  const { attempts, share } = shareServiceWith({ isTaken: () => false, canCreate: false });
  await assert.rejects(share(), { code: 'permission-denied' });
  assert.equal(attempts.length, 1);
});

test('share code generation stops with a clear error after every length up to 32 is occupied', async () => {
  const { attempts, created, share } = shareServiceWith({ isTaken: () => true });
  await assert.rejects(share(), /share_code_generation_failed/);
  assert.equal(attempts.length, (32 - 26 + 1) * 5);
  assert.equal(attempts.at(-1).length, 32);
  assert.deepEqual(created, []);
});

const schedule = (overrides = {}) => ({
  id: 'schedule-1',
  name: 'Local',
  version: 3,
  baseVersion: 3,
  lastModified: 100,
  lastSynced: 100,
  subjects: [],
  schedule: [],
  ...overrides,
});

const data = (item, globalOverrides = {}) => ({
  global: {
    version: 2,
    baseVersion: 2,
    lastModified: 80,
    lastSynced: 80,
    fileLibrary: [],
    ...globalOverrides,
  },
  schedules: item ? [item] : [],
});

async function mountSyncProvider(t, options = {}) {
  const writes = [];
  const noop = async () => {};
  let onAppState;
  const { ScheduleProvider, useSchedule } = compileModule(
    path.resolve(__dirname, '../src/context/ScheduleProvider.jsx'),
    new Map([
      ['react-native', {
        Platform: { OS: 'ios' },
        useColorScheme: () => 'light',
        AppState: { addEventListener: (_event, listener) => {
          onAppState = listener;
          return { remove() {} };
        } },
      }],
      ['../pages/Settings/AccountAccessContext', { useAccountAccess: () => ({ isPremium: false }) }],
      ['../config/scheduleRecognition', { taskAssistantEnabled: false }],
      ['../config/themes', require('../src/config/themes.js')],
      ['@react-native-async-storage/async-storage', { setItem: noop }],
      ['firebase/auth', { signOut: options.signOut || noop }],
      ['../config/firebase', { auth: {}, app: {} }],
      ['../config/firestore', {
        getScheduleFromServer: options.readCloud || noop,
        resetUserSchedules: options.resetCloud || noop,
        saveSchedule: options.saveCloud || noop,
        subscribeToSchedule: options.subscribe || (() => () => {}),
        updateDeviceSyncTimeAndCleanUp: noop,
      }],
      ['../utils/storage', options.storage || {
        getLocalSchedule: async (userId) => options.local || data(schedule({ name: userId }), { language: 'en' }),
        getDevicePrefs: options.getDevicePrefs || (async () => ({})),
        saveDevicePrefs: options.saveDevicePrefs || noop,
        saveLocalSchedule: async (snapshot, userId) => {
          writes.push([userId, snapshot.schedules[0]?.name]);
          await options.writeLocal?.(snapshot, userId);
        },
        saveScheduleRecoverySnapshot: options.saveRecovery || noop,
      }],
      ['../config/createDefaultData', createDefaultData],
      ['expo-localization', { useCalendars: () => [{ uses24hourClock: true }] }],
      ['../hooks/useAppLanguage', () => ({ lang: 'en' })],
      ['../utils/deviceService', { syncCurrentDeviceLanguage: noop, signOutCurrentDevice: async (uid) => {
        assert.equal(uid, 'account-a');
        options.onDeviceLogout?.(uid);
        await options.signOut?.();
        return true;
      } }],
      ['../widgets/widgetService', { getWidgetSelectedScheduleId: noop, syncScheduleToWidget: noop, syncWidgetPushSubscription: noop }],
      ['../utils/scheduleDataFingerprint', fingerprint],
      ['../services/notificationService', { reconcileScheduleNotifications: noop, cancelScheduleNotifications: noop }],
      ['../utils/haptics', { setHapticsEnabled() {} }],
      ['../services/attachmentService', { setAttachmentNetworkAvailable: options.onAttachmentNetworkChange || noop }],
      ['../utils/analytics/crashlytics', {}],
      ['../navigation/navigationMetrics', navigationMetrics],
      ['../services/liveScheduleService', options.liveService || liveService],
      ['../services/shareService', { watchPublishedScheduleIds: options.watchPublished || (() => () => {}) }],
      ['../utils/scheduleIdentity', identity],
      ['../utils/idGenerator', { generateId: () => 'guest-live-id' }],
      ['../utils/scheduleDisplay', scheduleDisplay],
      ['../utils/scheduleCopy', { createScheduleCopy() { throw new Error('not copied in sync tests'); } }],
      ['../utils/i18n', {}],
      ['../utils/scheduleTime', {}],
      ['../utils/scheduleSync', sync],
      ['../utils/notificationPreferences', { getNotificationSchedules: active => [active] }],
      ['../utils/scheduleOwnership', { markScheduleAsAccountOwned: value => value }],
    ]),
  );
  let state, tree;
  function Probe() { state = useSchedule(); return null; }
  const render = (uid) => React.createElement(ScheduleProvider, {
    user: uid ? { uid, emailVerified: options.verified !== false } : null, guest: options.guest, isOnline: options.online ?? false,
  }, React.createElement(Probe));
  await act(async () => { tree = create(render(options.guest ? null : 'account-a')); });
  const unmount = () => act(async () => { tree?.unmount(); tree = null; });
  t.after(unmount);
  return {
    state: () => state,
    unmount,
    writes,
    changeUser: (uid) => act(async () => tree.update(render(uid))),
    background: () => onAppState('background'),
    edit: (name, persistLocally = false) => state.setData(previous => ({
      ...previous,
      schedules: [{ ...previous.schedules[0], name }],
    }), { persistLocally }),
  };
}

test('disabling snow survives an account change without editing the schedule or cloud preferences', async t => {
  let prefs = { scheduleView: 'day' };
  const provider = await mountSyncProvider(t, {
    getDevicePrefs: async () => prefs,
    saveDevicePrefs: async next => { prefs = next; },
  });
  assert.equal(provider.state().snowEnabled, true);
  const before = provider.writes.slice();
  await act(async () => provider.state().setSnowEnabled(false));
  assert.equal(prefs.snowEnabled, false);
  assert.equal(prefs.scheduleView, 'day');
  assert.equal(provider.state().global.snowEnabled, undefined);
  assert.deepEqual(provider.writes, before);
  await provider.changeUser('account-b');
  assert.equal(provider.state().snowEnabled, false);
});

test('Orbit animations stay on the device across restarts without changing the theme or schedule', async t => {
  const theme = ['dark', 'cyan'];
  let prefs = { theme, navigationAnimations: false, snowEnabled: true };
  const storage = {
    online: true,
    getDevicePrefs: async () => prefs,
    saveDevicePrefs: async next => { prefs = next; },
    saveCloud: t.mock.fn(),
  };
  const provider = await mountSyncProvider(t, storage);
  assert.equal(provider.state().orbitAnimations, true);
  const before = { ...prefs };
  const writes = provider.writes.slice();
  await act(async () => provider.state().setOrbitAnimations(false));
  assert.equal(provider.state().orbitAnimations, false);
  assert.deepEqual(prefs, { ...before, orbitAnimations: false });
  assert.deepEqual(provider.state().global.theme, theme);
  assert.equal(provider.state().global.orbitAnimations, undefined);
  assert.equal(provider.state().isDirty, false);
  assert.deepEqual(provider.writes, writes);
  const reopened = await mountSyncProvider(t, storage);
  assert.equal(reopened.state().orbitAnimations, false);
  await reopened.changeUser('account-b');
  assert.equal(reopened.state().orbitAnimations, false);
  await act(async () => reopened.state().setOrbitAnimations(true));
  assert.equal(prefs.orbitAnimations, true);
  assert.equal(reopened.state().orbitAnimations, true);
  assert.equal(storage.saveCloud.mock.callCount(), 0);
});

test('week zoom is restored from device preferences without editing the schedule', async t => {
  let prefs = { scheduleView: 'week' };
  const storage = {
    getDevicePrefs: async () => prefs,
    saveDevicePrefs: async next => { prefs = next; },
  };
  const provider = await mountSyncProvider(t, storage);
  assert.equal(provider.state().weekZoom, 100);
  const before = provider.writes.slice();
  await act(async () => provider.state().setWeekZoom(130));
  assert.equal(prefs.weekZoom, 130);
  assert.equal(prefs.scheduleView, 'week');
  assert.equal(provider.state().global.weekZoom, undefined);
  assert.deepEqual(provider.writes, before);
  const reopened = await mountSyncProvider(t, storage);
  assert.equal(reopened.state().weekZoom, 130);
});

test('attachment requests follow the confirmed schedule connection across reconnects', async t => {
  const network = [];
  const options = { online: false, onAttachmentNetworkChange: value => network.push(value) };
  const provider = await mountSyncProvider(t, options);
  assert.deepEqual(network, [false]);
  options.online = true;
  await provider.changeUser('account-b');
  assert.deepEqual(network, [false, true]);
});

async function mountStoredProvider(t, options = {}) {
  const disk = makeStorage();
  const storage = loadStorageModule(disk);
  const userId = options.guest ? null : 'account-a';
  const initial = data(schedule(), { currentScheduleId: 'schedule-1', language: 'en' });
  await storage.saveLocalSchedule(initial, userId);
  const provider = await mountSyncProvider(t, { ...options, storage });
  const restart = () => loadStorageModule(disk).getLocalSchedule(userId);
  return { disk, storage, provider, initial, restart };
}

function pauseNextWrite(disk, key) {
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const set = disk.api.setItem;
  disk.api.setItem = async (name, value) => {
    if (name === key) {
      disk.api.setItem = set;
      entered.resolve();
      await resume.promise;
    }
    return set(name, value);
  };
  return { entered: entered.promise, resume: resume.resolve };
}

test('queued local saves settle in account order and coalesce adjacent drafts', { timeout: 3000 }, async (t) => {
  const { disk, storage, provider, initial } = await mountStoredProvider(t);
  await storage.saveLocalSchedule(initial, 'account-b');
  const writes = [];
  const set = disk.api.setItem;
  disk.api.setItem = (key, value) => {
    if (key.endsWith('.pending')) {
      const draft = JSON.parse(value);
      writes.push([draft._localScopeOwner.slice('user:'.length), draft.schedules[0].name]);
    }
    return set(key, value);
  };
  const paused = pauseNextWrite(disk, 'user_schedule_account-a');
  let first, second, latest, other;
  await act(async () => {
    first = provider.edit('First A draft', true);
    second = provider.edit('Second A draft', true);
    latest = provider.edit('Latest A draft', true);
  });
  await paused.entered;
  await provider.changeUser('account-b');
  await act(async () => { other = provider.edit('B draft', true); });
  assert.deepEqual(writes, [['account-a', 'First A draft']]);

  await act(async () => {
    paused.resume();
    await Promise.all([first, second, latest, other]);
  });
  assert.deepEqual(writes, [
    ['account-a', 'First A draft'],
    ['account-a', 'Latest A draft'],
    ['account-b', 'B draft'],
  ]);
});

test('a guest read and wipe after unmount cannot overtake an already queued draft', async t => {
  const { disk, storage, provider, restart } = await mountStoredProvider(t, { guest: true });
  const paused = pauseNextWrite(disk, 'guest_schedule.pending');
  await act(async () => { provider.edit('First'); });
  await paused.entered;
  await act(async () => { provider.edit('Latest'); });
  await provider.unmount();
  const reopening = storage.getLocalSchedule();
  const clearing = storage.clearLocalSchedule(null, { throwOnError: true });
  paused.resume();
  const reopened = await reopening;
  await clearing;
  assert.equal(await storage.getLocalSchedule(), null);
  assert.equal(await restart(), null);
  assert.equal(reopened.schedules[0].name, 'Latest');
});

for (const guest of [true, false]) {
  test(`an edit during ${guest ? 'guest' : 'offline account'} logout cannot leave with an older draft`, async t => {
    const signOut = t.mock.fn();
    const { disk, provider, restart } = await mountStoredProvider(t, { guest, signOut });
    const paused = pauseNextWrite(disk, guest ? 'guest_schedule.pending' : 'user_schedule_account-a.pending');
    await act(async () => { provider.edit('First'); });
    await paused.entered;
    let logout;
    await act(async () => {
      logout = provider.state().safeLogout();
      provider.edit('Latest');
    });
    paused.resume();
    assert.equal(await logout, false);
    assert.equal(signOut.mock.callCount(), 0);
    await act(async () => { assert.equal(await provider.state().safeLogout(), true); });
    assert.equal(signOut.mock.callCount(), 1);
    assert.equal((await restart()).schedules[0].name, 'Latest');
  });
}

test('an old cloud acknowledgement cannot replace or unlock a new account draft', async (t) => {
  const oldCommit = Promise.withResolvers();
  const newCommit = Promise.withResolvers();
  const provider = await mountSyncProvider(t, {
    saveCloud: (userId) => userId === 'account-a' ? oldCommit.promise : newCommit.promise,
  });
  let oldSave, newSave;
  await act(async () => {
    provider.edit('A draft');
    oldSave = provider.state().saveNow();
  });
  await provider.changeUser('account-b');
  await act(async () => {
    provider.edit('B draft');
    newSave = provider.state().saveNow();
  });
  const writesBeforeCommit = provider.writes.slice();
  await act(async () => {
    oldCommit.resolve({ schedules: [schedule({ name: 'A committed', version: 4, baseVersion: 4 })] });
    assert.equal(await oldSave, false);
  });
  assert.equal(provider.state().schedules[0].name, 'B draft');
  assert.equal(provider.state().isDirty, true);
  assert.equal(provider.state().isCloudSaving, true);
  assert.deepEqual(provider.writes, writesBeforeCommit);

  await act(async () => {
    newCommit.resolve({ schedules: [schedule({ name: 'B draft', version: 4, baseVersion: 4 })] });
    assert.equal(await newSave, true);
  });
  assert.equal(provider.state().isCloudSaving, false);
});

test('signing out during recovery backup prevents the old cloud save from starting', async (t) => {
  const recovery = Promise.withResolvers();
  const recoveryStarted = Promise.withResolvers();
  const cloudWrites = [];
  const provider = await mountSyncProvider(t, {
    saveRecovery: () => {
      recoveryStarted.resolve();
      return recovery.promise;
    },
    saveCloud: (userId) => cloudWrites.push(userId),
  });
  let saving;
  await act(async () => {
    provider.edit('A draft');
    saving = provider.state().saveNow();
    await recoveryStarted.promise;
  });
  await provider.changeUser(null);
  await act(async () => {
    recovery.resolve();
    assert.equal(await saving, false);
  });
  assert.deepEqual(cloudWrites, []);
  assert.deepEqual(provider.state().schedules, []);
  assert.equal(provider.state().isDirty, false);
});

test('a refresh from before sign-out cannot resurrect data or block a new account refresh', async (t) => {
  const oldRead = Promise.withResolvers();
  const nextRead = Promise.withResolvers();
  const reads = [];
  const provider = await mountSyncProvider(t, {
    readCloud: (userId) => {
      reads.push(userId);
      return userId === 'account-a' ? oldRead.promise : nextRead.promise;
    },
  });
  let oldRefresh, nextRefresh;
  await act(async () => { oldRefresh = provider.state().reloadAllSchedules(); });
  await provider.changeUser(null);
  await provider.changeUser('account-b');
  await act(async () => { nextRefresh = provider.state().reloadAllSchedules(); });
  assert.deepEqual(reads, ['account-a', 'account-b']);

  const fromServer = (name) => data(
    schedule({ name, version: 4, baseVersion: 4, lastModified: 200, lastSynced: 200 }),
    { language: 'en' },
  );
  await act(async () => {
    oldRead.resolve(fromServer('Old cloud schedule'));
    await oldRefresh;
  });
  assert.equal(provider.state().schedules[0].name, 'account-b');
  assert.equal(provider.state().cloudSyncState, 'syncing');
  assert.deepEqual(provider.writes, []);

  await act(async () => {
    nextRead.resolve(fromServer('Current cloud schedule'));
    await nextRefresh;
  });
  assert.equal(provider.state().schedules[0].name, 'Current cloud schedule');
  assert.deepEqual(provider.writes, [['account-b', 'Current cloud schedule']]);
});

test('logout times out without signing out while a cloud write can still complete', { timeout: 3000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const commit = Promise.withResolvers();
  let signOuts = 0;
  const provider = await mountSyncProvider(t, {
    online: true,
    saveCloud: () => commit.promise,
    signOut: async () => { signOuts += 1; },
  });
  let saving, logout;
  await act(async () => {
    provider.edit('Draft');
    saving = provider.state().saveNow();
  });
  await act(async () => { logout = provider.state().safeLogout(); });
  assert.equal(signOuts, 0);
  await act(async () => {
    t.mock.timers.tick(10_000);
    assert.equal(await logout, false);
  });
  assert.equal(signOuts, 0);
  assert.equal(provider.state().isCloudSaving, true);

  await act(async () => { logout = provider.state().safeLogout(); });
  await act(async () => {
    commit.resolve({ schedules: [schedule({ name: 'Draft', version: 4, baseVersion: 4 })] });
    assert.equal(await saving, true);
    assert.equal(await logout, true);
  });
  assert.equal(signOuts, 1);
});

test('offline logout proceeds once the draft is durable locally', async (t) => {
  const events = [];
  const provider = await mountSyncProvider(t, {
    writeLocal: async () => { events.push('saved locally'); },
    saveCloud: async () => { events.push('sent to cloud'); },
    onDeviceLogout: uid => events.push('revoke ' + uid),
    signOut: async () => { events.push('signed out'); },
  });
  await act(async () => {
    provider.edit('Offline draft');
    assert.equal(await provider.state().safeLogout(), true);
  });
  assert.deepEqual(events, ['saved locally', 'revoke account-a', 'signed out']);
});

test('an older cloud acknowledgement cannot authorize logout after going offline and failing to save the new draft', async t => {
  const disk = makeStorage();
  const storage = loadStorageModule(disk);
  await storage.saveLocalSchedule(data(schedule(), { language: 'en' }), 'account-a');
  const uploading = Promise.withResolvers();
  const commit = Promise.withResolvers();
  const options = {
    online: true,
    storage,
    signOut: t.mock.fn(),
    saveCloud: t.mock.fn(() => { uploading.resolve(); return commit.promise; }),
  };
  const provider = await mountSyncProvider(t, options);
  let saving, logout;
  await act(async () => {
    provider.edit('Earlier draft');
    saving = provider.state().saveNow();
    await uploading.promise;
  });
  options.online = false;
  await provider.changeUser('account-a');
  const set = disk.api.setItem;
  disk.api.setItem = (key, value) => key === 'user_schedule_account-a.pending'
    ? Promise.reject(new Error('Disk full'))
    : set(key, value);
  await act(async () => {
    provider.edit('Latest draft');
    logout = provider.state().safeLogout();
  });
  await act(async () => {
    commit.resolve({ schedules: [schedule({ name: 'Earlier draft', version: 4, baseVersion: 4 })] });
    assert.equal(await saving, true);
    assert.equal(await logout, false);
  });
  assert.equal(options.signOut.mock.callCount(), 0);
  assert.equal(options.saveCloud.mock.callCount(), 1);
  assert.equal(provider.state().schedule.name, 'Latest draft');
  assert.equal(provider.state().isDirty, true);
  assert.equal((await storage.getLocalSchedule('account-a')).schedules[0].name, 'Earlier draft');
  disk.api.setItem = set;
  await act(async () => { assert.equal(await provider.state().safeLogout(), true); });
  assert.equal((await storage.getLocalSchedule('account-a')).schedules[0].name, 'Latest draft');
});

test('backgrounding flushes online edits while waiting for the first server snapshot', async (t) => {
  const cloudWrites = [];
  const provider = await mountSyncProvider(t, {
    online: true,
    saveCloud: async (userId) => { cloudWrites.push(userId); },
  });
  assert.equal(provider.state().cloudSyncState, 'syncing');
  await act(async () => {
    provider.edit('Background draft');
    provider.background();
  });
  assert.deepEqual(provider.writes, [['account-a', 'Background draft']]);
  assert.deepEqual(cloudWrites, ['account-a']);
});

test('initial data never creates a schedule before onboarding finishes', () => {
  const initialData = createDefaultData();
  assert.deepEqual(initialData.schedules, []);
  assert.equal(initialData.global.currentScheduleId, null);
});

test('a theme picked before sign-in starts only brand-new guest and account data', () => {
  const providerSource = fs.readFileSync(path.resolve(__dirname, '../src/context/ScheduleProvider.jsx'), 'utf8');
  const start = providerSource.indexOf('const createSessionDefaultData = ');
  const functionEnd = /\r?\n\};/.exec(providerSource.slice(start));
  const functionSource = providerSource.slice(start, start + functionEnd.index + functionEnd[0].length);
  const createSessionDefaultData = new Function('createDefaultData',
    `${functionSource} return createSessionDefaultData;`)(createDefaultData);

  assert.deepEqual(createSessionDefaultData(['light', 'blue']).global.theme, ['light', 'cyan']);
  assert.deepEqual(createSessionDefaultData(undefined).global.theme, createDefaultData().global.theme);
  assert.deepEqual(createSessionDefaultData(['oled', 'blue']).global.theme, createDefaultData().global.theme);
  assert.equal((providerSource.match(/createNewSessionData\(prefs\)/g) || []).length, 2);
  assert.match(providerSource, /local \|\| createNewSessionData\(prefs\)/);
  assert.match(providerSource, /if \(!hasCloudData\) \{\s+initialData = createNewSessionData\(prefs\)/);
});

test('friend schedule import accepts a raw code or a complete share link', () => {
  assert.equal(shareService.normalizeShareCodeInput('abc12'), 'ABC12');
  assert.equal(
    shareService.normalizeShareCodeInput('https://old.example.com/share/Friend42?source=chat'),
    'FRIEND42',
  );
  assert.equal(
    shareService.createSharedScheduleLink('Friend42'),
    'https://app.planitflow.com/share/FRIEND42',
  );
  assert.throws(
    () => shareService.normalizeShareCodeInput('https://old.example.com/not-a-share-link'),
    /invalid_code/,
  );
});

test('preview paths stay on the current origin while copied links use the configured public origin', () => {
  const { WEB_APP_URL } = require('../src/config/website.cjs');
  const path = shareService.createSharedSchedulePath('friend42');
  assert.equal(path, '/share/FRIEND42');
  for (const origin of ['http://localhost:8081', 'https://preview.example.com', WEB_APP_URL]) {
    assert.equal(new URL(path, origin).origin, origin);
    assert.equal(new URL(path, origin).pathname, path);
  }
  assert.equal(shareService.createSharedScheduleLink('friend42'), `${WEB_APP_URL}${path}`);
  assert.throws(() => shareService.createSharedSchedulePath('../auth'), /invalid_code/);
});

test('fingerprint covers arbitrary and nested user fields', () => {
  const left = data(schedule({ nameKey: 'one', custom: { nested: 1 } }));
  const right = data(schedule({ nameKey: 'two', custom: { nested: 2 } }));
  assert.notEqual(
    fingerprint.getScheduleDataFingerprint(left),
    fingerprint.getScheduleDataFingerprint(right),
  );
});

test('dirty marking does not traverse unchanged schedule content', () => {
  const untouched = schedule({ id: 'untouched' });
  let reads = 0;
  Object.defineProperty(untouched, 'subjects', { enumerable: true, get() { reads++; return []; } });
  const previous = data(schedule());
  previous.schedules.push(untouched);
  const updated = sync.markScheduleDataDirty(previous, {
    ...previous,
    schedules: [{ ...previous.schedules[0], name: 'Changed' }, untouched],
  });
  assert.equal(updated.schedules[1], untouched);
  assert.equal(reads, 0);
  assert.equal(sync.isSyncEntityDirty(updated.schedules[0]), true);
});

test('fingerprint ignores Firestore collection order but not in-schedule order', () => {
  const first = data(null);
  first.schedules = [schedule({ id: 'b' }), schedule({ id: 'a' })];
  const second = data(null);
  second.schedules = [schedule({ id: 'a' }), schedule({ id: 'b' })];
  assert.equal(
    fingerprint.getScheduleDataFingerprint(first),
    fingerprint.getScheduleDataFingerprint(second),
  );
});

test('an acknowledgement retains unchanged entities and a settings-only update retains the schedule array', () => {
  const local = data(schedule({ tasks: [{ id: 'x', text: 'Read' }] }));
  const cloud = structuredClone(local);
  const result = sync.resolveSyncConflict(local, cloud);
  assert.equal(result.mergedData.global, local.global);
  assert.equal(result.mergedData.schedules, local.schedules);
  cloud.global = { ...cloud.global, language: 'uk', version: 3, baseVersion: 3 };
  const settings = sync.resolveSyncConflict(local, cloud);
  assert.equal(settings.mergedData.global.language, 'uk');
  assert.equal(settings.mergedData.schedules, local.schedules);
  cloud.schedules[0].lastSynced = 110;
  cloud.schedules[0].lastModified = 110;
  assert.equal(sync.resolveSyncConflict(local, cloud).mergedData.schedules[0].lastSynced, 110);
});

test('a task edit does not serialize unchanged siblings in the edited schedule', () => {
  let reads = 0;
  const untouched = { id: 'sibling', get text() { reads++; return 'unrelated task'; } };
  const previous = data(schedule({ tasks: [untouched, { id: 'edited', text: 'First' }] }));
  const next = data({ ...previous.schedules[0], tasks: [untouched, { id: 'edited', text: 'Second' }] });
  const marked = sync.markScheduleDataDirty(previous, next);
  assert.equal(sync.isSyncEntityDirty(marked.schedules[0]), true);
  assert.equal(reads, 0);
});

test('repeated offline edits never acquire the right to replace a first cloud version', () => {
  const initial = data(schedule({ version: 0, baseVersion: 0, lastSynced: 0 }), {
    version: 0, baseVersion: 0, lastSynced: 0,
  });
  const edited = sync.markScheduleDataDirty(initial, data(schedule({ name: 'Edited' }), { language: 'uk' }));
  const cloud = data(schedule({ version: 1, baseVersion: 1 }), { version: 1, baseVersion: 1, language: 'en' });
  for (const item of [edited.global, edited.schedules[0]]) {
    assert.equal(item.version, 0);
    assert.equal(item.baseVersion, 0);
  }
  const result = sync.resolveSyncConflict(edited, cloud);
  assert.deepEqual(result.conflicts.map(item => item.kind), ['schedule', 'global']);
  assert.equal(result.needsPushToCloud, false);
});

test('a server snapshot recovers a lost acknowledgement without a duplicate upload or a conflict', () => {
  const local = data(schedule({ lastModified: 150 }), { lastModified: 120 });
  const cloud = data(schedule({ version: 4, baseVersion: 4 }), { version: 3, baseVersion: 3 });
  const result = sync.resolveSyncConflict(local, cloud);
  assert.deepEqual(result.conflicts, []);
  assert.equal(result.needsPushToCloud, false);
  assert.deepEqual(result.mergedData, cloud);
});

test('choosing both keeps cloud-only settings, prioritizes local values and retains both libraries', () => {
  const local = data(null, { lastModified: 120, language: 'uk', fileLibrary: [{ id: 'a' }] });
  const cloud = data(null, { version: 3, baseVersion: 3, language: 'en', extra: 7, fileLibrary: [{ id: 'b' }] });
  const [conflict] = sync.resolveSyncConflict(local, cloud).conflicts;
  const merged = sync.resolveConflictChoice(local, conflict, 'both').global;
  assert.equal(merged.extra, 7);
  assert.equal(merged.language, 'uk');
  assert.deepEqual(merged.fileLibrary, [{ id: 'b' }, { id: 'a' }]);
  assert.equal(merged.baseVersion, 3);
  assert.ok(sync.isSyncEntityDirty(merged));
});

test('clean local entity accepts the newer cloud entity', () => {
  const local = data(schedule());
  const cloudSchedule = schedule({ name: 'Cloud', version: 4, baseVersion: 4, lastModified: 200, lastSynced: 200 });
  const result = sync.resolveSyncConflict(local, data(cloudSchedule));
  assert.equal(result.conflicts.length, 0);
  assert.equal(result.mergedData.schedules[0].name, 'Cloud');
  assert.equal(result.needsPushToCloud, false);
});

test('equal clean versions with different content become an explicit recovery conflict', () => {
  const localSchedule = schedule({ name: 'Only on device A' });
  const cloudSchedule = schedule({ name: 'Only on device B' });
  const result = sync.resolveSyncConflict(data(localSchedule), data(cloudSchedule));

  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].reason, 'same-version-divergence');
  assert.equal(result.mergedData.schedules[0].name, 'Only on device A');
});

test('historically acknowledged local version is not replaced by an older cloud copy', () => {
  const localSchedule = schedule({
    name: 'Acknowledged before failed upload',
    version: 4,
    baseVersion: 4,
    lastModified: 200,
    lastSynced: 200,
  });
  const cloudSchedule = schedule({
    name: 'Older cloud copy',
    version: 3,
    baseVersion: 3,
  });
  const result = sync.resolveSyncConflict(data(localSchedule), data(cloudSchedule));

  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].reason, 'cloud-version-behind');
  assert.equal(result.mergedData.schedules[0].name, 'Acknowledged before failed upload');
});

test('dirty local entity with unchanged base remains pending for upload', () => {
  const localSchedule = schedule({ name: 'Offline edit', lastModified: 150 });
  const result = sync.resolveSyncConflict(data(localSchedule), data(schedule()));
  assert.equal(result.conflicts.length, 0);
  assert.equal(result.mergedData.schedules[0].name, 'Offline edit');
  assert.equal(result.needsPushToCloud, true);
});

test('two-device update becomes an explicit conflict and preserves local data', () => {
  const localSchedule = schedule({ name: 'Device A', lastModified: 150 });
  const cloudSchedule = schedule({ name: 'Device B', version: 4, baseVersion: 4, lastModified: 160, lastSynced: 160 });
  const result = sync.resolveSyncConflict(data(localSchedule), data(cloudSchedule));
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].reason, 'concurrent-update');
  assert.equal(result.mergedData.schedules[0].name, 'Device A');
});

test('delete versus edit is never resolved by device clock timestamps', () => {
  const localDelete = schedule({ isDeleted: true, deletedAt: 1000, lastModified: 1000 });
  const cloudEdit = schedule({ name: 'Important cloud edit', version: 4, baseVersion: 4, lastModified: 10, lastSynced: 10 });
  const result = sync.resolveSyncConflict(data(localDelete), data(cloudEdit));
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.mergedData.schedules[0].isDeleted, true);
  assert.equal(result.conflicts[0].cloud.name, 'Important cloud edit');
});

test('compacted remote tombstone does not silently delete a returning device copy', () => {
  const local = data(schedule({ name: 'Recovered after long offline period' }));
  const result = sync.resolveSyncConflict(local, data(null));
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].reason, 'remote-missing');
  assert.equal(result.mergedData.schedules[0].name, 'Recovered after long offline period');
});

test('dirty previously synced schedule whose cloud tombstone was compacted becomes a remote-missing conflict', () => {
  const localSchedule = schedule({ name: 'Edited offline after remote compaction', lastModified: 200, lastSynced: 100 });
  const result = sync.resolveSyncConflict(data(localSchedule), data(null));
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].reason, 'remote-missing');
  assert.equal(result.needsPushToCloud, false);

  const resolved = sync.resolveConflictChoice(data(localSchedule), result.conflicts[0], 'local', () => 'unused', 250);
  assert.equal(resolved.schedules[0].baseVersion, 0);
  assert.equal(resolved.schedules[0].lastSynced, 0);
});

test('dirty local entity whose base version is ahead of cloud becomes a conflict instead of retrying forever', () => {
  const localSchedule = schedule({ name: 'Local ahead', version: 5, baseVersion: 5, lastModified: 300, lastSynced: 200 });
  const cloudSchedule = schedule({ name: 'Older cloud', version: 3, baseVersion: 3, lastModified: 100, lastSynced: 100 });
  const localGlobal = { version: 4, baseVersion: 4, lastModified: 300, lastSynced: 200, language: 'uk' };
  const cloudGlobal = { version: 2, baseVersion: 2, lastModified: 100, lastSynced: 100, language: 'en' };
  const result = sync.resolveSyncConflict(data(localSchedule, localGlobal), data(cloudSchedule, cloudGlobal));

  assert.equal(result.conflicts.length, 2);
  assert.equal(result.conflicts.find(c => c.kind === 'schedule').reason, 'cloud-version-behind');
  assert.equal(result.conflicts.find(c => c.kind === 'global').reason, 'cloud-version-behind');
  assert.equal(result.needsPushToCloud, false);
});

test('a never-synced offline schedule is queued for upload when cloud is missing it', () => {
  const local = data(schedule({ version: 0, baseVersion: 0, lastSynced: 0, lastModified: 20 }));
  const result = sync.resolveSyncConflict(local, data(null));
  assert.equal(result.conflicts.length, 0);
  assert.equal(result.needsPushToCloud, true);
  assert.equal(result.mergedData.schedules.length, 1);
});

test('concurrent global changes become a conflict instead of a lossy object spread', () => {
  const local = data(schedule(), { lastModified: 120, fileLibrary: [{ id: 'local-file' }] });
  const cloud = data(schedule(), { version: 3, baseVersion: 3, lastModified: 130, lastSynced: 130, fileLibrary: [{ id: 'cloud-file' }] });
  const result = sync.resolveSyncConflict(local, cloud);
  assert.equal(result.conflicts.some((item) => item.kind === 'global'), true);
  assert.deepEqual(result.mergedData.global.fileLibrary, [{ id: 'local-file' }]);
});

test('missing cloud global document cannot replace valid local settings', () => {
  const local = data(schedule(), {
    theme: ['dark', 'cyan'],
    fileLibrary: [{ id: 'important-local-file' }],
  });
  const cloud = data(schedule(), {
    _cloudMissing: true,
    version: 0,
    baseVersion: 0,
    lastModified: 0,
    lastSynced: 0,
    theme: ['light', 'blue'],
  });
  const result = sync.resolveSyncConflict(local, cloud);
  assert.deepEqual(result.mergedData.global.theme, ['dark', 'cyan']);
  assert.deepEqual(result.mergedData.global.fileLibrary, [{ id: 'important-local-file' }]);
  assert.equal(result.needsPushToCloud, true);
  assert.equal(sync.isSyncEntityDirty(result.mergedData.global), true);
});

test('keep-both resolution creates a new unsynced recovery copy', () => {
  const localSchedule = schedule({ name: 'Device A', lastModified: 150 });
  const cloudSchedule = schedule({ name: 'Device B', version: 4, baseVersion: 4, lastModified: 160, lastSynced: 160 });
  const conflict = sync.resolveSyncConflict(data(localSchedule), data(cloudSchedule)).conflicts[0];
  const resolved = sync.resolveConflictChoice(data(localSchedule), conflict, 'both', () => 'recovered-id', 200);
  assert.equal(resolved.schedules.length, 2);
  assert.equal(resolved.schedules[0].name, 'Device B');
  assert.equal(resolved.schedules[1].id, 'recovered-id');
  assert.equal(resolved.schedules[1].lastSynced, 0);
  assert.equal(resolved.schedules[1].name, 'Device A (Recovered copy)');
});

test('keep-both names a default schedule copy in the active device language', () => {
  const localSchedule = schedule({
    name: 'Main schedule',
    nameKey: 'common.default_schedule',
    lastModified: 150,
  });
  const cloudSchedule = schedule({ name: 'Device B', version: 4, baseVersion: 4, lastModified: 160, lastSynced: 160 });
  const localData = data(localSchedule, { language: 'en' });
  const conflict = sync.resolveSyncConflict(localData, data(cloudSchedule)).conflicts[0];
  const recovered = sync.resolveConflictChoice(localData, conflict, 'both', () => 'recovered-id', 200, 'uk').schedules[1];

  assert.equal(recovered.name, 'Основний розклад (відновлена копія)');
  assert.equal(Object.hasOwn(recovered, 'nameKey'), false);
  assert.equal(localSchedule.nameKey, 'common.default_schedule');
});

test('logical timestamps remain dirty when the device clock moves backwards', () => {
  const entity = { lastModified: 500, lastSynced: 500 };
  assert.equal(sync.nextLogicalTimestamp(entity, 100), 501);
});

test('cloud subscription starts only after the matching account scope is loaded', () => {
  const base = {
    guest: false,
    userId: 'user-1',
    isLoading: false,
    loadedScopeKey: 'user-1',
  };

  assert.equal(sync.getCloudSubscriptionUserId(base), 'user-1');
  assert.equal(sync.getCloudSubscriptionUserId({ ...base, isLoading: true }), null);
  assert.equal(sync.getCloudSubscriptionUserId({ ...base, loadedScopeKey: null }), null);
  assert.equal(sync.getCloudSubscriptionUserId({ ...base, loadedScopeKey: 'user-2' }), null);
  assert.equal(sync.getCloudSubscriptionUserId({ ...base, guest: true }), null);
  assert.equal(sync.getCloudSubscriptionUserId({ ...base, userId: null }), null);
});

test('schedule provider reacts when cloud subscription readiness changes', () => {
  const providerSource = fs.readFileSync(
    path.resolve(__dirname, '../src/context/ScheduleProvider.jsx'),
    'utf8',
  );
  const subscribeCallIndex = providerSource.indexOf('unsubscribeCloud = subscribeToSchedule');
  const effectDependencyStart = providerSource.indexOf('}, [', subscribeCallIndex);
  const effectDependencyEnd = providerSource.indexOf(']);', effectDependencyStart);
  const dependencies = providerSource.slice(effectDependencyStart, effectDependencyEnd);

  assert.notEqual(subscribeCallIndex, -1);
  assert.notEqual(effectDependencyStart, -1);
  assert.match(dependencies, /cloudSubscriptionUserId/);
});

test('schedule provider owns a screen-independent autosave safety path', () => {
  const providerSource = fs.readFileSync(
    path.resolve(__dirname, '../src/context/ScheduleProvider.jsx'),
    'utf8',
  );
  const safetyPathStart = providerSource.indexOf('const remainingWait = Math.max(0, 60000');
  const safetyPath = providerSource.slice(
    providerSource.lastIndexOf('useEffect(() => {', safetyPathStart),
    providerSource.indexOf('const safeLogout', safetyPathStart),
  );

  assert.notEqual(safetyPathStart, -1);
  assert.match(safetyPath, /cloudSubscriptionUserId/);
  assert.match(safetyPath, /isDirtyRef\.current/);
  assert.match(safetyPath, /await saveNow\(\)/);
  assert.doesNotMatch(safetyPath, /cloudSyncState !== 'synced'/);
});

test('diagnostics separates sync errors from normal saves and omits account and schedule data', async t => {
  const { getLogEntries } = require('../src/utils/appLog.js');
  const start = getLogEntries().at(-1)?.id ?? 0;
  let fail;
  const failure = Object.assign(new Error('Access denied'), { code: 'permission-denied' });
  const provider = await mountSyncProvider(t, {
    online: true,
    subscribe: (_uid, _onData, onError) => { fail = onError; return () => {}; },
    saveCloud: async () => { throw failure; },
    readCloud: async () => { throw failure; },
  });
  await act(async () => fail(failure));
  await act(async () => provider.state().reloadAllSchedules());
  await act(async () => {
    provider.edit('Private class');
    assert.equal(await provider.state().saveNow(), false);
  });
  const entries = getLogEntries().filter(entry => entry.id > start);
  for (const event of ['subscription-error', 'refresh-error', 'cloud-save-error']) {
    assert.ok(entries.some(entry => entry.level === 'error' && entry.message ===
      `Sync ${event} {code: permission-denied, message: Access denied}`));
  }
  assert.ok(entries.some(entry => entry.level === 'info' && entry.message.includes('dirtyScheduleCount: 1')));
  assert.doesNotMatch(JSON.stringify(entries), /account-a|schedule-1|Private class/);
});

test('an expected conflict cannot poison the fatal application error state', () => {
  const providerSource = fs.readFileSync(
    path.resolve(__dirname, '../src/context/ScheduleProvider.jsx'),
    'utf8',
  );
  const saveErrorStart = providerSource.indexOf("logSyncDiagnostic('cloud-save-error'");
  const conflictHandlerEnd = providerSource.indexOf('} finally {', saveErrorStart);
  const saveErrorHandler = providerSource.slice(saveErrorStart, conflictHandlerEnd);

  assert.notEqual(saveErrorStart, -1);
  assert.match(saveErrorHandler, /const isExpectedConflict = e\?\.code === 'sync\/conflict'/);
  assert.match(saveErrorHandler, /if \(!isExpectedConflict\) \{\s*setError/);
  assert.match(saveErrorHandler, /if \(isExpectedConflict\)/);
  assert.match(saveErrorHandler, /setError\(null\)/);

  const resolveStart = providerSource.indexOf('const handleResolveConflict');
  const resolveEnd = providerSource.indexOf('const dataValue', resolveStart);
  const resolveHandler = providerSource.slice(resolveStart, resolveEnd);
  assert.match(resolveHandler, /await saveLocalScheduleIfChanged\(resolved, userId\)[\s\S]*if \(!isActive\(\)\) return false;[\s\S]*setConflictQueue\(remaining\);[\s\S]*setError\(null\)/);
});

test('main layout keeps a usable schedule visible during a transient sync error', () => {
  const layoutSource = fs.readFileSync(
    path.resolve(__dirname, '../src/layouts/MainLayout.jsx'),
    'utf8',
  );

  assert.match(layoutSource, /const hasUsableSchedule = hasSchedules && !!schedule/);
  assert.match(layoutSource, /const hasFatalDataError = !!error && !hasUsableSchedule/);
  assert.doesNotMatch(layoutSource, /isLoading \|\| isInitialSync \|\| error \|\|/);
});

test('confirmed empty state keeps onboarding mounted through transient resyncs', () => {
  const layoutSource = fs.readFileSync(
    path.resolve(__dirname, '../src/layouts/MainLayout.jsx'),
    'utf8',
  );
  const emptyStateStart = layoutSource.indexOf('const canConfirmEmptyState');
  const emptyStateEnd = layoutSource.indexOf('const isBlocking', emptyStateStart);
  const emptyStateLogic = layoutSource.slice(emptyStateStart, emptyStateEnd);
  const latchEffectStart = layoutSource.indexOf('if (hasSchedules) {', emptyStateEnd);
  const latchEffectEnd = layoutSource.indexOf('useEffect(() => {', latchEffectStart + 1);
  const latchEffect = layoutSource.slice(latchEffectStart, latchEffectEnd);

  assert.notEqual(emptyStateStart, -1);
  assert.match(emptyStateLogic, /hasConfirmedEmptyState \|\| canConfirmEmptyState/);
  assert.match(emptyStateLogic, /!hasConfirmedEmptyState[\s\S]*cloudSyncState === 'syncing'/);
  assert.match(layoutSource, /confirmedEmptyScope === emptyStateScope/);
  assert.match(latchEffect, /setConfirmedEmptyScope\(null\)/);
  assert.match(latchEffect, /setConfirmedEmptyScope\(emptyStateScope\)/);
  assert.doesNotMatch(latchEffect, /cloudSyncState === 'syncing'[\s\S]*setConfirmedEmptyScope\(null\)/);
  assert.doesNotMatch(layoutSource, /setTimeout\(\(\) => setShowOnboarding/);
});

test('first-schedule onboarding offers the existing safe import flow', () => {
  const layoutSource = fs.readFileSync(
    path.resolve(__dirname, '../src/layouts/MainLayout.jsx'),
    'utf8',
  );
  const onboardingSource = fs.readFileSync(
    path.resolve(__dirname, '../src/pages/Onboarding/OnboardingWizard.jsx'),
    'utf8',
  );
  const importModalSource = fs.readFileSync(
    path.resolve(__dirname, '../src/components/modals/ImportScheduleModal.jsx'),
    'utf8',
  );

  assert.match(layoutSource, /<OnboardingWizard[\s\S]*onImportSchedule=/);
  assert.match(layoutSource, /setImportModalVisible\(true\)/);
  assert.match(onboardingSource, /testID="onboarding-import-schedule"/);
  assert.match(onboardingSource, /onImportSchedule\?\.\(\)/);
  assert.match(importModalSource, /sanitizeImportedSchedule/);
  assert.match(importModalSource, /addSchedule\(importCopyRef\.current\.schedule, \{ persistLocally: true, select: true \}\)/);
  assert.match(importModalSource, /maxLength=\{256\}/);
});

test('shared schedule links open as a preview before account import', () => {
  const importModalSource = fs.readFileSync(
    path.resolve(__dirname, '../src/components/modals/ImportScheduleModal.jsx'),
    'utf8',
  );
  const shareModalSource = fs.readFileSync(
    path.resolve(__dirname, '../src/components/modals/ShareScheduleModal.jsx'),
    'utf8',
  );

  assert.match(shareModalSource, /createSharedScheduleLink\(generatedCode\)/);
  assert.match(shareModalSource, /handleCopy\(shareUrl\)/);
  assert.match(shareModalSource, /handleCopy\(generatedCode\)/);
  assert.match(shareModalSource, /Clipboard\.setStringAsync\(value\)/);
  assert.match(importModalSource, /fetchSchedulePreview\(normalizedInitialCode, \{ dismissKeyboard: false \}\)/);
  assert.match(importModalSource, /t\("share\.add_to_account_btn", lang\)/);
});
test('conflict choices are locked while one resolution is being persisted', () => {
  const screenSource = fs.readFileSync(
    path.resolve(__dirname, '../src/pages/SyncConflict/SyncConflictScreen.jsx'),
    'utf8',
  );

  assert.match(screenSource, /const \[resolvingId, setResolvingId\] = useState\(null\)/);
  assert.match(screenSource, /disabled=\{isResolving\}/);
  assert.match(screenSource, /await handleResolveConflict\(conflictId, action\)/);
});

test('foregrounding performs a server reconciliation without requiring a restart', () => {
  const providerSource = fs.readFileSync(
    path.resolve(__dirname, '../src/context/ScheduleProvider.jsx'),
    'utf8',
  );
  const appStateStart = providerSource.indexOf('AppState.addEventListener("change"');
  const appStateEnd = providerSource.indexOf('return () => subscription.remove()', appStateStart);
  const appStateHandler = providerSource.slice(appStateStart, appStateEnd);

  assert.notEqual(appStateStart, -1);
  assert.match(appStateHandler, /nextAppState === "active"/);
  assert.match(appStateHandler, /conflictQueueRef\.current\.length === 0/);
  assert.match(appStateHandler, /reloadAllSchedules\(\)/);
});

for (const guest of [true, false]) {
  test(`failing to stage a ${guest ? 'guest' : 'cloud'} reset leaves the original data and settings intact`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const saveCloud = t.mock.fn();
    const resetCloud = t.mock.fn();
    const { disk, storage, provider, initial, restart } = await mountStoredProvider(t, {
      guest, online: true, saveCloud, resetCloud,
    });
    const prefs = await storage.getDevicePrefs();
    disk.failNextSet.add(guest ? 'guest_schedule.pending' : 'user_schedule_account-a.recovery');
    await act(async () => { assert.equal(await provider.state().resetApplication(), false); });
    await act(async () => { t.mock.timers.tick(3000); });
    assert.equal(provider.state().schedule?.id, 'schedule-1');
    assert.equal(provider.state().isDirty, false);
    assert.deepEqual(await restart(), initial);
    assert.deepEqual(await storage.getDevicePrefs(), prefs);
    assert.equal(resetCloud.mock.callCount(), 0);
    assert.equal(saveCloud.mock.callCount(), 0);
  });
}

test('a guest reset already durable in the journal survives a failed primary write and restart', async t => {
  const { disk, provider, restart } = await mountStoredProvider(t, { guest: true });
  disk.failNextSet.add('guest_schedule');
  await act(async () => { assert.equal(await provider.state().resetApplication(), true); });
  assert.equal(provider.state().schedules.length, 0);
  assert.equal((await restart()).schedules[0].isDeleted, true);
});

test('a failed local reset write retains unresolved account conflicts', async t => {
  let deliver;
  const resetCloud = t.mock.fn();
  const { disk, provider, initial, restart } = await mountStoredProvider(t, {
    online: true,
    resetCloud,
    subscribe: (_uid, onData) => { deliver = onData; return () => {}; },
  });
  await act(async () => {
    await deliver({ ...initial, schedules: [schedule({ name: 'Cloud' })] }, false);
  });
  const conflicts = provider.state().conflictQueue;
  assert.equal(conflicts.length, 1);
  disk.failNextSet.add('user_schedule_account-a.pending');
  await act(async () => { assert.equal(await provider.state().resetApplication(), false); });
  assert.deepEqual(provider.state().conflictQueue, conflicts);
  assert.deepEqual(await restart(), initial);
  assert.equal(resetCloud.mock.callCount(), 0);
});

test('a cloud reset failure after local persistence preserves the deletion intent and backup', async t => {
  const { storage, provider, initial, restart } = await mountStoredProvider(t, {
    resetCloud: async () => { throw new Error('Connection lost'); },
  });
  await act(async () => { assert.equal(await provider.state().resetApplication(), false); });
  assert.equal(provider.state().isDirty, true);
  assert.equal((await restart()).schedules[0].isDeleted, true);
  assert.deepEqual((await storage.getScheduleRecoverySnapshots('account-a'))[0].data, initial);
});

test('reset keeps an unpublished schedule locally until explicitly restored, including after another reset', async t => {
  const empty = data(null, { language: 'en', currentScheduleId: null });
  const saveCloud = t.mock.fn();
  const { provider, restart } = await mountStoredProvider(t, {
    readCloud: async () => empty,
    resetCloud: async () => null,
    saveCloud,
  });
  await act(async () => {
    await provider.state().addSchedule(schedule({ id: 'draft', name: 'Offline draft' }), { persistLocally: true });
    assert.equal(await provider.state().resetApplication(), true);
  });
  assert.deepEqual(provider.state().schedules, []);
  const [deleted] = provider.state().deletedSchedules;
  assert.equal(deleted?.name, 'Offline draft');
  assert.equal(deleted.version, 0);
  assert.equal(sync.isSyncEntityDirty(deleted), false);
  assert.deepEqual((await restart()).schedules, [deleted]);
  await act(async () => {
    await provider.state().reloadAllSchedules();
    assert.equal(await provider.state().resetApplication(), true);
  });
  assert.deepEqual(provider.state().deletedSchedules, [deleted]);
  assert.deepEqual((await restart()).schedules, [deleted]);
  assert.equal(provider.state().isDirty, false);
  assert.equal(saveCloud.mock.callCount(), 0);

  await act(async () => {
    await provider.state().restoreSchedule('draft');
    await provider.state().reloadAllSchedules();
  });
  assert.deepEqual(provider.state().conflictQueue, []);
  assert.equal(provider.state().isDirty, true);
  const [restored] = (await restart()).schedules;
  assert.equal(restored.name, deleted.name);
  assert.equal(restored.lastSynced, 0);
  assert.equal(restored.isDeleted, false);
  assert.equal(Object.hasOwn(restored, 'deletedAt'), false);
});

test('reset prefers server deletions and discards stale live pointers and versioned drafts', async t => {
  const server = schedule({ id: 'same-id', name: 'Server', isDeleted: true, deletedAt: 75 });
  const local = data(null, { language: 'en' });
  local.schedules = [
    schedule({ id: 'same-id', version: 0, baseVersion: 0, lastSynced: 0 }),
    schedule({ id: 'pointer', liveCode: 'shared', version: 0, baseVersion: 0, lastSynced: 0 }),
    schedule({ id: 'previously-synced', lastModified: 200 }),
  ];
  const provider = await mountSyncProvider(t, { local, resetCloud: async () => data(server, { language: 'en' }) });
  await act(async () => { assert.equal(await provider.state().resetApplication(), true); });
  assert.deepEqual(provider.state().deletedSchedules, [server]);
  assert.deepEqual(provider.state().schedules, []);
  assert.equal(provider.state().isDirty, false);
});

test('restoring an unpublished draft during reset cannot turn it into a missing cloud document', async t => {
  const cloud = Promise.withResolvers();
  const server = data(schedule({ id: 'other-device', isDeleted: true }), { language: 'en', currentScheduleId: null });
  const { provider, restart } = await mountStoredProvider(t, {
    resetCloud: () => cloud.promise,
    readCloud: async () => server,
  });
  let reset;
  await act(async () => {
    await provider.state().addSchedule(schedule({ id: 'draft' }));
    reset = provider.state().resetApplication();
  });
  await act(async () => {
    await provider.state().restoreSchedule('draft');
    cloud.resolve(server);
    assert.equal(await reset, true);
  });
  assert.deepEqual(provider.state().deletedSchedules, server.schedules);
  assert.deepEqual(provider.state().schedules.map(item => item.id), ['draft']);
  assert.equal((await restart()).schedules.find(item => item.id === 'draft').lastSynced, 0);
  await act(async () => { await provider.state().reloadAllSchedules(); });
  assert.deepEqual(provider.state().conflictQueue, []);
  assert.equal(provider.state().isDirty, true);
});

test('only unpublished deletions survive a missing server document, until the retention boundary', t => {
  const deletedAt = Date.now();
  const draft = schedule({ version: 0, baseVersion: 0, lastSynced: 0, lastModified: deletedAt, deletedAt, isDeleted: true });
  const merged = sync.resolveSyncConflict(data(draft), data(null));
  assert.equal(merged.needsPushToCloud, false);
  const [retained] = merged.mergedData.schedules;
  assert.deepEqual(retained, { ...draft, lastSynced: draft.lastModified });
  assert.deepEqual(sync.markScheduleDataDirty(merged.mergedData, data(null)).schedules, [retained]);
  for (const overrides of [{ version: 1 }, { baseVersion: 1 }, { liveCode: 'shared' }, { schedule: undefined }]) {
    const removed = sync.resolveSyncConflict(data({ ...retained, ...overrides }), data(null));
    assert.deepEqual(removed.mergedData.schedules, []);
  }
  let now = deletedAt + sync.TOMBSTONE_MIN_RETENTION_MS - 1;
  t.mock.method(Date, 'now', () => now);
  assert.deepEqual(sync.resolveSyncConflict(data(retained), data(null)).mergedData.schedules, [retained]);
  now++;
  assert.deepEqual(sync.resolveSyncConflict(data(retained), data(null)).mergedData.schedules, []);
});

test('an unpublished deletion does not force a full read for an echo or hide a real server change', async t => {
  const local = data(schedule(), { language: 'en', currentScheduleId: 'schedule-1' });
  const deletedAt = Date.now();
  local.schedules.push(schedule({
    id: 'draft', version: 0, baseVersion: 0, lastModified: deletedAt, lastSynced: deletedAt, deletedAt, isDeleted: true,
  }));
  let deliver, server;
  const readCloud = t.mock.fn(async () => server);
  const sent = [];
  const provider = await mountSyncProvider(t, {
    local, online: true, readCloud,
    subscribe: (_uid, onData) => { deliver = onData; return () => {}; },
    saveCloud: async (_uid, draft) => {
      sent.push(draft.schedules.map(item => item.id));
      const [item] = draft.schedules;
      const version = item.version + 1;
      const saved = { ...item, version, baseVersion: version, lastSynced: item.lastModified };
      const remote = sent.length === 1 ? saved : { ...saved, name: 'Another device', version: 6, baseVersion: 6 };
      server = { global: local.global, schedules: [remote] };
      await deliver(server, false);
      return { schedules: [saved] };
    },
  });
  const save = name => act(async () => {
    provider.edit(name);
    assert.equal(await provider.state().saveNow(), true);
  });
  await save('First');
  assert.equal(readCloud.mock.callCount(), 0);
  await save('Second');
  assert.equal(readCloud.mock.callCount(), 1);
  assert.equal(provider.state().schedule.name, 'Another device');
  assert.deepEqual(sent, [['schedule-1'], ['schedule-1']]);
  assert.deepEqual(provider.state().deletedSchedules, [local.schedules[1]]);
});

test('a new edit while a reset is backing up cancels the reset without replacing the draft', async t => {
  const resetCloud = t.mock.fn();
  const { disk, provider, restart } = await mountStoredProvider(t, { resetCloud });
  const paused = pauseNextWrite(disk, 'user_schedule_account-a.recovery');
  let reset;
  await act(async () => { reset = provider.state().resetApplication(); });
  await paused.entered;
  await act(async () => {
    provider.edit('Changed');
    paused.resume();
    assert.equal(await reset, false);
  });
  assert.equal(resetCloud.mock.callCount(), 0);
  assert.equal(provider.state().schedule?.name, 'Changed');
  assert.equal((await restart()).schedules[0].name, 'Changed');
});

test('changing accounts during the recovery backup cannot reset either account', async t => {
  const resetCloud = t.mock.fn();
  const { disk, storage, provider, initial, restart } = await mountStoredProvider(t, { resetCloud });
  const other = data(schedule({ name: 'Second account' }), { language: 'en' });
  await storage.saveLocalSchedule(other, 'account-b');
  const paused = pauseNextWrite(disk, 'user_schedule_account-a.recovery');
  let reset;
  await act(async () => { reset = provider.state().resetApplication(); });
  await paused.entered;
  await provider.changeUser('account-b');
  paused.resume();
  assert.equal(await reset, false);
  assert.equal(resetCloud.mock.callCount(), 0);
  assert.equal(provider.state().schedule?.name, 'Second account');
  assert.deepEqual(await restart(), initial);
  assert.deepEqual(await storage.getLocalSchedule('account-b'), other);
});

test('backgrounding and unmounting during a guest reset do not resurrect the old schedule', async t => {
  const { disk, provider, restart } = await mountStoredProvider(t, { guest: true });
  const paused = pauseNextWrite(disk, 'guest_schedule.pending');
  let reset;
  await act(async () => { reset = provider.state().resetApplication(); });
  await paused.entered;
  provider.background();
  await provider.unmount();
  paused.resume();
  assert.equal(await reset, false);
  assert.equal((await restart()).schedules[0].isDeleted, true);
});

test('an account reset acknowledgement preserves a schedule added while the server was responding', async t => {
  const cloud = Promise.withResolvers();
  const { provider, restart } = await mountStoredProvider(t, { resetCloud: () => cloud.promise });
  let reset;
  await act(async () => { reset = provider.state().resetApplication(); });
  assert.equal(provider.state().schedules.length, 0);
  await act(async () => {
    provider.state().addSchedule(schedule({ id: 'new', name: 'After reset' }));
    cloud.resolve(data(schedule({ isDeleted: true }), { language: 'en', currentScheduleId: null }));
    assert.equal(await reset, true);
  });
  assert.equal(provider.state().isDirty, true);
  assert.equal(provider.state().schedule?.id, 'new');
  assert.equal((await restart()).schedules.find(item => item.id === 'new').name, 'After reset');
});

test('the device that initiates a reset cannot interpret its own cloud snapshots as conflicts', () => {
  const providerSource = fs.readFileSync(
    path.resolve(__dirname, '../src/context/ScheduleProvider.jsx'),
    'utf8',
  );
  const resetStart = providerSource.indexOf('const resetApplication');
  const resetEnd = providerSource.indexOf('const deleteGuestSchedules', resetStart);
  const resetHandler = providerSource.slice(resetStart, resetEnd);
  const lockIndex = resetHandler.indexOf('isCloudSavingRef.current = true');
  const resetCallIndex = resetHandler.indexOf('await resetUserSchedules(user.uid)');
  const successConflictClearIndex = resetHandler.lastIndexOf('conflictQueueRef.current = []');

  assert.notEqual(resetStart, -1);
  assert.match(resetHandler, /if \(resetInProgressRef\.current\) return false/);
  assert.match(resetHandler, /while \(\(isSavingRef\.current \|\| isCloudSavingRef\.current\)/);
  assert.ok(lockIndex >= 0 && lockIndex < resetCallIndex);
  const localSaveIndex = resetHandler.indexOf('await saveLocalScheduleIfChanged(newData, scopeUserId)');
  assert.match(resetHandler, /const scopeUserId = user\?\.uid \|\| null/);
  assert.ok(localSaveIndex > lockIndex && localSaveIndex < resetCallIndex);
  assert.ok(successConflictClearIndex > resetCallIndex);
  assert.match(resetHandler, /isCloudSavingRef\.current = false/);
  assert.match(resetHandler, /setDeferredCloudRefreshSeq/);
  assert.match(resetHandler, /setCloudSyncState\('synced'\)/);
  assert.match(resetHandler, /setError\(null\)/);
});

test('removing a schedule through a generic updater creates a tombstone', () => {
  const previous = data(schedule());
  const next = sync.markScheduleDataDirty(previous, { ...previous, schedules: [] }, 200);
  assert.equal(next.schedules.length, 1);
  assert.equal(next.schedules[0].isDeleted, true);
  assert.equal(sync.isSyncEntityDirty(next.schedules[0]), true);
});

test('ordinary attachment edits never hard-delete the cloud blob before sync', () => {
  const fileLibrarySource = fs.readFileSync(
    path.resolve(__dirname, '../src/pages/Settings/components/FileLibraryScreen.jsx'),
    'utf8',
  );
  const makeLocalOnlyBody = fileLibrarySource.slice(
    fileLibrarySource.indexOf('const makeLocalOnly'),
    fileLibrarySource.indexOf('const confirmMakeLocalOnly'),
  );
  const deleteFileBody = fileLibrarySource.slice(
    fileLibrarySource.indexOf('const deleteFile'),
    fileLibrarySource.indexOf('const confirmDeleteFile'),
  );
  assert.doesNotMatch(makeLocalOnlyBody, /deleteCloudAttachmentObject|deleteStoredAttachment/);
  assert.doesNotMatch(deleteFileBody, /deleteCloudAttachmentObject|deleteStoredAttachment\(/);
  assert.match(deleteFileBody, /deleteLocalAttachmentCache/);

  for (const relativePath of [
    '../src/pages/Tasks/components/TaskEditor.jsx',
    '../src/hooks/useTaskActions.js',
    '../src/pages/Schedule/components/LessonEditor.jsx',
    '../src/hooks/useLessonDeletion.js',
  ]) {
    const source = fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');
    assert.match(source, /deleteLocalAttachmentCaches/);
    assert.doesNotMatch(source, /deleteStoredAttachments/);
  }
});

test('schedule fingerprinting handles cyclic arrays, deep nesting, and order-independent schedule equality', () => {
  const fp = require('../src/utils/scheduleDataFingerprint.js');

  const selfRef = [];
  selfRef.push(selfRef);
  assert.equal(typeof fp.getScheduleDataFingerprint(selfRef), 'string');
  assert.equal(fp.hasScheduleDataChanged(selfRef, selfRef), false);

  let deep = 1;
  for (let i = 0; i < 15000; i += 1) deep = [deep];
  assert.equal(typeof fp.getScheduleDataFingerprint(deep), 'string');
  assert.equal(fp.hasScheduleDataChanged(deep, deep), false);

  const s1 = schedule({ id: 'a', name: 'Alpha' });
  const s2 = schedule({ id: 'b', name: 'Beta' });
  assert.equal(fp.hasScheduleDataChanged({ global: { theme: ['light', 'blue'] }, schedules: [s1, s2] }, { global: { theme: ['light', 'blue'] }, schedules: [s2, s1] }), false);
  assert.equal(fp.hasScheduleDataChanged({ global: { theme: ['light', 'blue'] }, schedules: [s1, s2] }, { global: { theme: ['light', 'blue'] }, schedules: [s2, { ...s1, name: 'Gamma' }] }), true);
});

test('an active-only updater cannot discard a pending deletion of a previously synced schedule', () => {
  const deleted = schedule({ isDeleted: true, deletedAt: 150, lastModified: 150 });
  const result = sync.markScheduleDataDirty(data(deleted), data(null));
  assert.deepEqual(result.schedules, [deleted]);
  assert.equal(sync.isSyncEntityDirty(result.schedules[0]), true);
});

test('a recovered copy fits the server name limit and does not retain a synthetic deletion or old task links', () => {
  const local = data(schedule({
    name: '📚'.repeat(60), tasks: [{ id: 'task', lessonRef: { scheduleId: 'schedule-1' } }],
  }));
  const [conflict] = sync.resolveSyncConflict(local, null).conflicts;
  const resolved = sync.resolveConflictChoice(local, conflict, 'both', () => 'recovered', 201, 'en');
  assert.equal(resolved.schedules.length, 1);
  const [copy] = resolved.schedules;
  assert.ok(copy.name.length <= 120);
  assert.equal(copy.name.isWellFormed(), true);
  assert.ok(copy.name.endsWith(' (Recovered copy)'));
  assert.equal(copy.tasks[0].lessonRef.scheduleId, 'recovered');
  assert.equal(Object.hasOwn(copy, 'deletedAt'), false);
  assert.equal(sync.isSyncEntityDirty(copy), true);
});

test('publishing is account-scoped presentation state and never changes the editable schedule', async t => {
  const subscriptions = [];
  function watchPublished(uid, receive, fail) {
    const entry = { uid, receive, fail };
    subscriptions.push(entry);
    return () => { entry.closed = true; };
  }
  await mountSyncProvider(t, { guest: true, online: true, watchPublished });
  await mountSyncProvider(t, { verified: false, online: true, watchPublished });
  const provider = await mountSyncProvider(t, { online: true, watchPublished });
  assert.deepEqual(subscriptions.map(item => item.uid), ['account-a']);
  const [first] = subscriptions;
  const source = provider.state().schedule;
  await act(async () => first.receive(new Set([source.id])));
  assert.ok(provider.state().publishedScheduleIds.has(source.id));
  assert.equal(provider.state().schedule, source);
  assert.equal(source.liveCode, undefined);
  assert.equal(provider.state().isDirty, false);
  await act(async () => first.receive(new Set()));
  assert.equal(provider.state().publishedScheduleIds, undefined);
  await act(async () => first.receive(new Set([source.id])));
  await provider.changeUser('account-b');
  assert.equal(first.closed, true);
  assert.equal(provider.state().publishedScheduleIds, undefined);
  const second = subscriptions.at(-1);
  assert.equal(second.uid, 'account-b');
  await act(async () => second.receive(new Set(['new'])));
  await act(async () => first.receive(new Set([source.id])));
  assert.deepEqual([...provider.state().publishedScheduleIds], ['new']);
  await act(async () => second.fail(new Error('permission-denied')));
  assert.equal(provider.state().publishedScheduleIds, undefined);
});

test('live schedules follow one server reference, refresh read-only data, and detach a writable copy', async t => {
  const code = 'LIVE' + 'A'.repeat(28);
  let publish;
  let version = 1;
  const pointer = () => ({
    id: 'live-123', liveCode: code, includeTasks: true, allowTasks: true, sourceVersion: version,
    version, baseVersion: version, lastModified: 110 + version, lastSynced: 110 + version,
  });
  const provider = await mountSyncProvider(t, {
    online: true,
    subscribe: (_uid, receive) => { publish = receive; return () => {}; },
    liveService: {
      readLiveSchedule: async () => ({ sourceVersion: version, allowTasks: true,
        scheduleData: { id: 'preview', name: 'Group ' + version, schedule: [], subjects: [], repeat: 1,
          tasks: [{ id: 'task', lessonRef: { scheduleId: 'preview' } }] } }),
      changeLiveSchedule: async () => pointer(),
    },
  });
  await act(async () => { await provider.state().followSchedule(code, true); });
  await act(async () => { await provider.state().followSchedule(code, true); });
  assert.equal(provider.state().schedules.length, 2);
  assert.equal(provider.state().schedule.name, 'Group 1');
  assert.equal(provider.state().schedule.tasks[0].lessonRef.scheduleId, 'live-123');
  await act(async () => {
    provider.state().setScheduleDraft(() => { throw new Error('read-only draft ran'); });
    provider.state().setData(prev => ({ ...prev, schedules: prev.schedules.map(item =>
      item.liveCode ? { ...item, name: 'Illegal', tasks: [] } : item) }));
  });
  assert.equal(provider.state().schedule.name, 'Group 1');
  const cloud = data(schedule({ name: 'account-a' }), {
    language: 'en', currentScheduleId: 'live-123', version: 3, baseVersion: 3,
  });
  version++;
  await act(async () => { await publish({ ...cloud, schedules: [...cloud.schedules, pointer()] }, false); });
  assert.equal(provider.state().schedule.name, 'Group 2');
  assert.equal(provider.state().schedule.version, 2);
  assert.equal(provider.state().isDirty, false);
  assert.deepEqual(provider.state().conflictQueue, []);
  const { createScheduleCopy } = compileModule(path.resolve(__dirname, '../src/utils/scheduleCopy.js'), new Map([
    ['./idGenerator', { generateId: () => 'mine' }], ['./scheduleIdentity', identity], ['./scheduleDisplay', scheduleDisplay],
  ]));
  const copy = createScheduleCopy(provider.state().schedule, provider.state().schedules, 'en');
  assert.equal(copy.tasks[0].lessonRef.scheduleId, 'mine');
  assert.equal(copy.liveCode, undefined);
  assert.equal(copy.name.includes('Live'), false);
  assert.equal(JSON.stringify(copy).includes(code), false);
  await act(async () => {
    provider.state().setData(prev => ({ ...prev, schedules: prev.schedules.map(item =>
      item.liveCode ? { ...item, tasks: [{ id: 'own', text: 'Mine' }] } : item) }));
  });
  const shown = provider.state().schedule.tasks;
  assert.equal(shown[0].fromLiveOwner, true, 'the owner tasks stay marked as theirs');
  assert.deepEqual(shown.at(-1), { id: 'own', text: 'Mine' });
  assert.equal(provider.state().isDirty, true);
  assert.equal(createScheduleCopy(provider.state().schedule, [], 'en').tasks.some(task => 'fromLiveOwner' in task), false);
  await act(async () => { await provider.state().unfollowSchedule('live-123'); });
  assert.equal(provider.state().schedule.id, 'schedule-1');
  assert.equal(provider.state().schedules.length, 1);
});

test('live class edits use the displayed source version and cannot edit a copy or a revoked pointer', async t => {
  const liveCode = 'LIVE' + 'F'.repeat(28);
  let publish;
  const pointer = { id: 'live-edit', liveCode, version: 4, sourceVersion: 12, editAccess: 'editor', editPermissions: ['addClass'],
    lastModified: 121, lastSynced: 121, tasks: [{ id: 'mine', text: 'Mine' }] };
  const shared = { id: 'preview', name: 'Group', schedule: [], subjects: [], repeat: 1 };
  const operations = [];
  const provider = await mountSyncProvider(t, {
    online: true,
    subscribe: (_uid, receive) => { publish = receive; return () => {}; },
    liveService: {
      readLiveSchedule: async () => ({ sourceVersion: 12, scheduleData: shared }),
      changeLiveSchedule: async (_uid, operation) => {
        if (operation.action === 'follow') return pointer;
        operations.push(operation);
        return { updated: true, sourceVersion: 13, scheduleData: { ...shared, schedule: [{ week1: ['a'] }] } };
      },
    },
  });
  await act(async () => { await provider.state().followSchedule(liveCode); });
  const shown = provider.state().schedule;
  const change = { action: 'addClass', dayIndex: 0, week: 1, values: { subjectId: 'a', startTime: '09:00', endTime: '10:00' } };
  await act(async () => { await provider.state().editLiveClass(shown, change); });
  assert.deepEqual(operations, [{ ...change, code: liveCode, sourceVersion: 12 }]);
  assert.equal(provider.state().schedule.sourceVersion, 13);
  assert.deepEqual(provider.state().schedule.tasks, pointer.tasks);
  assert.deepEqual(provider.state().schedule.schedule, [{ week1: ['a'] }]);
  const current = provider.state().schedule;
  await assert.rejects(provider.state().editLiveClass(shown, change), /stale_version/);
  await assert.rejects(provider.state().editLiveClass(current, { action: 'grantEdit' }), /forbidden/);
  await assert.rejects(provider.state().editLiveClass(current, { action: 'deleteClass', index: 0 }), /forbidden/);
  await assert.rejects(provider.state().editLiveClass(current, { action: 'updateClass', index: 0, values: { room: '2' } }), /forbidden/);
  const { createScheduleCopy } = compileModule(path.resolve(__dirname, '../src/utils/scheduleCopy.js'), new Map([
    ['./idGenerator', { generateId: () => 'mine' }], ['./scheduleIdentity', identity], ['./scheduleDisplay', scheduleDisplay],
  ]));
  const copy = createScheduleCopy(current, [], 'en');
  assert.equal(copy.editAccess, undefined);
  assert.equal(copy.editPermissions, undefined);
  await assert.rejects(provider.state().editLiveClass(copy, change), /forbidden/);
  const cloud = data(schedule(), { language: 'en', currentScheduleId: pointer.id, version: 3, baseVersion: 3 });
  await act(async () => { await publish({ ...cloud, schedules: [...cloud.schedules,
    { ...pointer, editAccess: undefined, editPermissions: undefined, sourceVersion: 13, version: 5, baseVersion: 5, lastModified: 140, lastSynced: 140 }] }, false); });
  await assert.rejects(provider.state().editLiveClass(current, change), /forbidden/);
  assert.equal(operations.length, 1);
});

test('a live revision keeps the follower’s checked and unchecked history through reloads and restores', async t => {
  const liveCode = 'LIVE' + 'E'.repeat(28);
  const checked = { id: 'lab', text: 'Write the report', subjectId: 'math', lessonRef: { date: '2026-12-12' } };
  const open = { id: 'read', text: 'Read chapter 2', completed: true, completedAt: 50 };
  const mine = { id: 'mine', text: 'Bring a pen' };
  const progress = { id: checked.id, completedAt: 75, completedDeadline: 80 };
  const pointer = version => schedule({
    liveCode, includeTasks: true, allowTasks: true, sourceVersion: version, version, baseVersion: version,
    tasks: [mine], completedOwnerTasks: [progress],
  });
  let publish, stored;
  let version = 2;
  const account = item => data(item, { language: 'en', currentScheduleId: item.id });
  const local = account({ ...pointer(1), liveCache: {
    sourceVersion: 1, version: 1, name: 'Group', schedule: [], subjects: [{ id: 'math', name: 'Math' }], tasks: [checked, open],
  } });
  const liveService = {
    readLiveSchedule: async () => ({ sourceVersion: version, scheduleData: {
      name: 'Group', schedule: [], subjects: [], tasks: version === 4 ? [{ ...checked, text: 'New title' }] : [],
    } }),
    changeLiveSchedule: async () => pointer(version),
  };
  const provider = await mountSyncProvider(t, {
    local, online: true, liveService,
    subscribe: (_uid, receive) => { publish = receive; return () => {}; },
    writeLocal: snapshot => { stored = JSON.parse(JSON.stringify(snapshot)); },
  });
  const refresh = () => act(async () => { await publish(account(pointer(version)), false); });
  await refresh();
  const { schedule: view } = provider.state();
  assert.deepEqual(view.tasks, [mine], 'no deleted task enters reminders, widgets or the active list');
  assert.deepEqual(view.removedOwnerTasks, [
    { id: 'lab', text: checked.text, subjectName: 'Math', date: '2026-12-12', fromLiveOwner: true,
      completed: true, completedAt: 75, completedDeadline: 80 },
    { id: 'read', text: open.text, fromLiveOwner: true, completed: false },
  ]);
  assert.equal(provider.state().isDirty, false);
  const { createScheduleCopy } = compileModule(path.resolve(__dirname, '../src/utils/scheduleCopy.js'), new Map([
    ['./idGenerator', { generateId: () => 'copy' }], ['./scheduleIdentity', identity], ['./scheduleDisplay', scheduleDisplay],
  ]));
  const copy = createScheduleCopy(view, [], 'en');
  assert.equal(copy.removedOwnerTasks, undefined);
  assert.deepEqual(copy.tasks, [mine]);

  version = 3;
  await refresh();
  await act(async () => { await provider.state().followSchedule(liveCode, true, { select: false }); });
  const reopened = await mountSyncProvider(t, { local: stored, online: false });
  assert.deepEqual(reopened.state().schedule.removedOwnerTasks, view.removedOwnerTasks);
  version = 4;
  await refresh();
  const restored = provider.state().schedule;
  assert.deepEqual(restored.removedOwnerTasks.map(task => task.id), ['read']);
  assert.equal(restored.tasks[0].text, 'New title');
  assert.equal(restored.tasks[0].completed, true);
  assert.equal(restored.tasks[0].completedAt, 75);
});

test('only loaded owner lists show private history and changing task visibility never fabricates a deletion', () => {
  const { getLiveScheduleView, setLiveOwnerTaskCompleted, withLiveCache, withLiveTaskHistory } = liveData;
  const task = { id: 'a', text: 'a'.repeat(94) + '📘 Chapter 1', lessonRef: { date: '2026-12-12' } };
  const other = { id: 'b', text: 'Read' };
  const base = { liveCode: 'LIVE', includeTasks: true, sourceVersion: 1 };
  const local = { ...base, liveCache: { sourceVersion: 1, tasks: [task, other] } };
  const checked = setLiveOwnerTaskCompleted(local, task, { completed: true, completedAt: 10 });
  const disabled = withLiveCache({ ...base, includeTasks: false }, checked);
  assert.deepEqual(getLiveScheduleView(disabled).tasks, []);
  assert.equal(getLiveScheduleView(disabled).removedOwnerTasks, undefined);
  assert.equal(withLiveCache({ ...base, liveCode: 'different' }, checked).liveCache, undefined);
  assert.equal(withLiveCache({ ...base, isDeleted: true }, checked).liveCache, undefined);

  const next = { ...checked, sourceVersion: 2, liveCache: withLiveTaskHistory(checked, { sourceVersion: 2, tasks: [other] }) };
  const updated = setLiveOwnerTaskCompleted(next, other, { completed: true, completedAt: 20 });
  assert.deepEqual(updated.completedOwnerTasks.map(entry => entry.id), ['a', 'b']);
  assert.equal(getLiveScheduleView(updated).removedOwnerTasks[0].text, task.text);
  const remote = { ...base, sourceVersion: 2, completedOwnerTasks: updated.completedOwnerTasks };
  assert.equal(getLiveScheduleView(remote).removedOwnerTasks, undefined, 'loading is not a deletion');
  const stale = { ...remote, sourceVersion: 3, liveCache: { tasks: [], sourceVersion: 2 } };
  assert.equal(getLiveScheduleView(stale).removedOwnerTasks, undefined, 'wait for the owner revision before inferring missing tasks');
  const fresh = getLiveScheduleView({ ...remote, liveCache: { tasks: [other], sourceVersion: 2 } });
  assert.deepEqual(fresh.removedOwnerTasks, [
    { id: 'a', text: 'a'.repeat(94) + '…', date: '2026-12-12', fromLiveOwner: true, completed: true, completedAt: 10 },
  ]);
  const off = withLiveCache({ ...remote, includeTasks: false }, updated);
  assert.equal(getLiveScheduleView(off).removedOwnerTasks, undefined);
  const on = withLiveCache(remote, off);
  const restored = withLiveTaskHistory(on, { sourceVersion: 2, tasks: [other] });
  assert.deepEqual(restored.removedOwnerTasks, next.liveCache.removedOwnerTasks);
  const unchecked = withLiveCache({ ...remote, completedOwnerTasks: [] }, updated);
  assert.equal(getLiveScheduleView(unchecked).removedOwnerTasks[0].completed, false, 'an offline uncheck arrived late');
  assert.equal(getLiveScheduleView(unchecked).removedOwnerTasks[0].completedAt, undefined);
});

test('the cloud progress limit preserves all active checks and the older local completion', () => {
  const { getLiveScheduleView, setLiveOwnerTaskCompleted, withLiveTaskHistory } = liveData;
  const tasks = Array.from({ length: 2000 }, (_, index) => ({ id: String(index), text: 'Task ' + index }));
  const previous = {
    liveCode: 'LIVE', sourceVersion: 2, liveCache: { sourceVersion: 1, tasks },
    completedOwnerTasks: tasks.map(({ id }) => ({ id, completedAt: 50 })),
  };
  const added = { id: 'new', text: 'Another' };
  const liveCache = withLiveTaskHistory(previous, { sourceVersion: 2, tasks: [...tasks.slice(0, -1), added] });
  const updated = setLiveOwnerTaskCompleted({ ...previous, liveCache }, added, { completed: true, completedAt: 100 });
  assert.equal(updated.completedOwnerTasks.length, 2000);
  const view = getLiveScheduleView(updated);
  assert.equal(view.tasks.every(task => task.completed), true);
  assert.equal(view.removedOwnerTasks[0].completedAt, 50);
});

test('guests lose legacy live caches and cannot subscribe, even offline', async t => {
  const code = 'LIVE' + 'B'.repeat(28);
  const local = data(schedule());
  local.schedules.push(schedule({ id: 'old', liveCode: code, liveCache: { name: 'Private' } }));
  let stored;
  const provider = await mountSyncProvider(t, {
    guest: true, online: false, local,
    writeLocal: (snapshot, uid) => { assert.equal(uid, null); stored = snapshot; },
  });
  assert.equal(provider.state().schedules.length, 1);
  assert.equal(JSON.stringify(stored).includes(code), false);
  await assert.rejects(provider.state().followSchedule(code), /auth_required/);
  const unverified = await mountSyncProvider(t, { verified: false, online: true });
  await assert.rejects(unverified.state().followSchedule(code), /auth_required/);
});

test('a pending request never creates a draft or reads a schedule before approval', async t => {
  const code = 'LIVE' + 'D'.repeat(28);
  const comment = 'Group CS-21';
  const provider = await mountSyncProvider(t, { online: true, liveService: {
    changeLiveSchedule: async (uid, operation) => {
      assert.deepEqual(operation, { action: 'follow', code, includeTasks: false, comment });
      return { access: 'pending' };
    },
    readLiveSchedule: async () => assert.fail('request must not read private content'),
  } });
  await act(async () => { assert.equal((await provider.state().followSchedule(code, false, { comment })).access, 'pending'); });
  assert.equal(provider.state().schedules.length, 1);
  assert.equal(provider.state().schedule.id, 'schedule-1');
});

test('a follower edits only their own tasks on a subscription, and those edits survive owner updates', () => {
  const liveCode = 'LIVE' + 'D'.repeat(28);
  const subscription = schedule({ liveCode, sourceVersion: 2, liveCache: { name: 'Group', tasks: [{ id: 'owner' }] } });
  const own = [{ id: 'mine', text: 'Read' }];
  const edited = sync.markScheduleDataDirty(data(subscription), data({ ...subscription, name: 'Renamed', tasks: own }), 200);
  const local = edited.schedules[0];
  assert.equal(local.name, 'Local', 'the owner part stays read-only');
  assert.deepEqual(local.tasks, own);
  assert.equal(local.lastModified > local.lastSynced, true);
  assert.equal(sync.markScheduleDataDirty(data(subscription), data({ ...subscription, tasks: [] }), 200).schedules[0], subscription,
    'an empty own list is not a change');

  const cloud = schedule({ liveCode, sourceVersion: 3, version: 4, baseVersion: 4, lastModified: 300, lastSynced: 300 });
  const result = sync.resolveSyncConflict(edited, data(cloud));
  const merged = result.mergedData.schedules[0];
  assert.deepEqual(result.conflicts, []);
  assert.equal(result.needsPushToCloud, true);
  assert.equal(merged.sourceVersion, 3);
  assert.deepEqual(merged.tasks, own);
  assert.equal(merged.lastModified > merged.lastSynced, true, 'the own tasks still upload');

  const uploaded = sync.resolveSyncConflict(data({ ...local, lastModified: 100 }), data({ ...cloud, tasks: own }));
  assert.equal(uploaded.needsPushToCloud, false);
  assert.deepEqual(uploaded.mergedData.schedules[0].tasks, own);
});

test('a revoked reference is dropped without a conflict or recovery upload', () => {
  const subscription = schedule({ liveCode: 'LIVE' + 'C'.repeat(28), liveCache: { name: 'Group' } });
  const result = sync.resolveSyncConflict(data(subscription), data(null));
  assert.equal(result.needsPushToCloud, false);
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.mergedData.schedules, []);
});

test('personal pattern presets sync with account settings and stay out of another account', async t => {
  const { DEFAULT_PATTERN, toggleSavedPattern } = require('../src/config/classPatterns.js');
  const pattern = { ...DEFAULT_PATTERN, kind: 'petals', rotation: 22 };
  let snapshot;
  const provider = await mountSyncProvider(t, {
    saveCloud: async (uid, next) => {
      assert.equal(uid, 'account-a');
      snapshot = next;
      return { global: { ...next.global, version: 5, baseVersion: 5 } };
    },
  });
  const toggle = () => provider.state().setGlobalDraft(prev => ({
    savedPatterns: toggleSavedPattern(prev.savedPatterns, pattern),
  }));
  await act(async () => toggle());
  assert.deepEqual(provider.state().global.savedPatterns, [pattern]);
  await act(async () => { await provider.state().saveNow(); });
  assert.deepEqual(snapshot.global.savedPatterns, [pattern]);
  await act(async () => toggle());
  assert.deepEqual(provider.state().global.savedPatterns, []);
  await act(async () => toggle());
  await provider.changeUser('account-b');
  assert.equal(provider.state().global.savedPatterns, undefined);
});
