const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

const compileWithMocks = (filename, mocks) => {
  const source = fs.readFileSync(filename, 'utf8');
  const transformed = babel.transformSync(source, {
    filename,
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code;
  const testModule = new Module(filename, module);
  testModule.filename = filename;
  testModule.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = testModule.require.bind(testModule);
  testModule.require = (request) => (
    mocks.has(request) ? mocks.get(request) : originalRequire(request)
  );
  testModule._compile(transformed, filename);
  return { exports: testModule.exports, source };
};

test('installation id is random, persistent, and independent of the account id', async () => {
  const filename = path.resolve(__dirname, '../src/utils/deviceService.js');
  const storage = new Map();
  let randomCalls = 0;
  const asyncStorage = {
    getItem: async (key) => storage.get(key) || null,
    setItem: async (key, value) => storage.set(key, value),
  };
  const { exports: deviceService } = compileWithMocks(filename, new Map([
    ['firebase/firestore', {}],
    ['../config/firebase', { db: {}, auth: {} }],
    ['./storage', { getDevicePrefs: async () => ({}) }],
    ['@react-native-async-storage/async-storage', { __esModule: true, default: asyncStorage }],
    ['expo-device', { modelName: 'Same Phone', brand: 'Brand', deviceName: 'Phone' }],
    ['react-native', { Platform: { OS: 'ios' } }],
    ['expo-crypto', {
      randomUUID: () => {
        randomCalls += 1;
        return '12345678-1234-4123-8123-123456789abc';
      },
      CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
      digestStringAsync: async () => 'fallback',
    }],
    ['firebase/auth', { signOut: async () => {} }],
    ['../services/notificationService', {
      createLoginNotification: async () => {},
      getCurrentDevicePushRegistration: async () => null,
      getUserNotificationContext: async () => ({ notificationPreferences: {}, language: 'en' }),
      syncDevicePushRegistration: async () => null,
    }],
    ['./notificationPreferences', { hasEnabledNotificationType: () => false }],
  ]));

  const first = await deviceService.getDeviceId('account-a');
  const second = await deviceService.getDeviceId('account-b');

  assert.equal(first, '12345678-1234-4123-8123-123456789abc');
  assert.equal(second, first);
  assert.equal(randomCalls, 1);
  assert.equal(storage.get('planit_installation_id_v1'), first);
});

function sessionFixture(t, { storage, device, hardware, getPush } = {}) {
  t.mock.method(global, 'fetch', async () => ({ ok: true, json: async () => ({ ip: '192.0.2.5' }) }));
  const auth = { currentUser: { uid: 'owner' } };
  const events = [];
  const currentId = 'installation-12345678';
  const records = new Map([[currentId, device]]);
  const snapshot = id => ({ exists: () => !!records.get(id), data: () => records.get(id) });
  const { exports: service } = compileWithMocks(path.resolve(__dirname, '../src/utils/deviceService.js'), new Map([
    ['firebase/firestore', {
      doc: (_db, ...parts) => parts.at(-1), collection: () => 'devices',
      getDoc: async id => snapshot(id), getDocs: async () => ({ docs: [] }),
      serverTimestamp: () => 'server-time', deleteField: () => undefined,
      runTransaction: async (_db, callback) => callback({
        get: async id => snapshot(id),
        set(id, patch, options) {
          events.push(['write', id]);
          records.set(id, options?.merge ? { ...records.get(id), ...patch } : patch);
        },
      }),
      updateDoc: async (id, patch) => records.set(id, { ...records.get(id), ...patch }),
    }],
    ['../config/firebase', { db: {}, auth }],
    ['@react-native-async-storage/async-storage', storage || { getItem: async () => currentId }],
    ['expo-device', hardware || { osName: 'iOS', modelName: 'iPhone 15 Pro', deviceName: "Alex's phone" }],
    ['expo-crypto', { randomUUID: () => currentId }],
    ['react-native', { Platform: { OS: 'ios' } }],
    ['firebase/auth', { signOut: async () => { events.push(['logout', auth.currentUser.uid]); auth.currentUser = null; } }],
    ['../services/notificationService', {
      getUserNotificationContext: async () => ({}),
      getCurrentDevicePushRegistration: getPush || (async () => null),
      createLoginNotification: async (_uid, data) => events.push(['notice', data.deviceName]),
    }],
    ['./notificationPreferences', { hasEnabledNotificationType: () => false }],
    ['./i18n', i18n], ['./storage', { getDevicePrefs: async () => ({}) }],
  ]));
  return { service, auth, events, records, currentId };
}

test('failed or missing installation writes cannot create a temporary session, and retry shares one ID', async t => {
  let stored = null, writes = 0;
  const { service, currentId, events } = sessionFixture(t, { storage: {
    getItem: async () => stored,
    setItem: async (_key, value) => {
      writes++;
      if (writes === 1) throw new Error('Disk full');
      if (writes > 2) stored = value;
    },
  } });
  await assert.rejects(service.registerDevice('owner'), /Disk full/);
  await assert.rejects(service.registerDevice('owner'), /persist/);
  assert.deepEqual(events, []);
  assert.deepEqual(await Promise.all([service.getDeviceId(), service.getDeviceId()]), [currentId, currentId]);
  assert.equal(writes, 3);
});

test('startup refreshes the existing model and activity, manual sign-in notifies after the commit', async t => {
  const { service, currentId, records, events } = sessionFixture(t, {
    device: { status: 'active', createdAt: 12, lastLogin: 34 },
  });
  await service.registerDevice('owner');
  const device = records.get(currentId);
  assert.equal(device.createdAt, 12);
  assert.equal(device.lastLogin, 34);
  assert.equal(device.lastSeenAt, 'server-time');
  assert.equal(device.name, 'iPhone 15 Pro');
  assert.equal(device.model, 'iPhone 15 Pro');
  await service.registerDevice('owner', { createLoginNotification: true });
  assert.equal(records.size, 1);
  assert.equal(records.get(currentId).lastLogin, 'server-time');
  assert.deepEqual(events, [['write', currentId], ['write', currentId], ['notice', 'iOS · iPhone 15 Pro']]);
});

test('a generic iOS name falls back to the device model identifier', t => {
  const { service } = sessionFixture(t, { hardware: { modelName: 'iPhone', modelId: 'iPhone99,1' } });
  assert.equal(service.getDeviceInfo().model, 'iPhone99,1');
});

test('a concurrent revocation wins over registration and suppresses the login notification', async t => {
  const { service, currentId, records, events } = sessionFixture(t, {
    device: { status: 'active' },
    getPush: async () => { records.set(currentId, { status: 'revoked' }); return null; },
  });
  await assert.rejects(service.registerDevice('owner', { allowReactivation: true, createLoginNotification: true }),
    { code: 'device/revoked' });
  await assert.rejects(service.registerDevice('owner'), { code: 'device/revoked' });
  assert.deepEqual(events, []);
});

test('explicit logout removes push tokens before signing out and remote logout protects the current device', async t => {
  const { service, records, events, currentId } = sessionFixture(t, {
    device: { status: 'active', expoPushToken: 'push', widgetPushToken: 'widget', lastIpAddress: '192.0.2.5' },
  });
  await assert.rejects(service.removeDevice('owner', currentId), /Invalid/);
  records.set('another-installation', { status: 'active' });
  await service.removeDevice('owner', 'another-installation');
  assert.equal(records.get('another-installation').status, 'revoked');
  assert.equal(await service.signOutCurrentDevice('owner'), true);
  assert.deepEqual(records.get(currentId), { status: 'revoked', revokedAt: 'server-time', revokedReason: 'logout' });
  assert.deepEqual(events, [['write', 'another-installation'], ['write', currentId], ['logout', 'owner']]);
});

test('sign out everywhere uses the active Firebase project and requires a confirmed revocation', async t => {
  const { service, auth, events } = sessionFixture(t);
  auth.app = { options: { projectId: 'planitflow-dev' } };
  auth.currentUser.getIdToken = async () => 'test-token';
  let status = 404;
  global.fetch.mock.mockImplementation(async (url, options) => {
    assert.equal(url, 'https://europe-west1-planitflow-dev.cloudfunctions.net/revokeAccountSessions');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    assert.equal(options.body, undefined);
    return { status, ok: status >= 200 && status < 300 };
  });
  for (const response of [404, 500, 200, 401]) {
    status = response;
    await assert.rejects(service.revokeAllDeviceSessions('owner'), {
      code: response === 401 ? 'device/sign-in-required' : 'device/service-unavailable',
    });
    assert.deepEqual(events, []);
  }
  status = 204;
  await service.revokeAllDeviceSessions('owner');
  assert.deepEqual(events, [['logout', 'owner']]);
});

test('a delayed logout never signs out the next user or modifies a later session', async t => {
  const gate = Promise.withResolvers();
  const { service, auth, events } = sessionFixture(t, {
    storage: { getItem: () => gate.promise }, device: { status: 'active' },
  });
  const logout = service.signOutCurrentDevice('owner');
  auth.currentUser = { uid: 'another' };
  gate.resolve('installation-12345678');
  assert.equal(await logout, false);
  assert.deepEqual(events, []);
});

test('a stalled revocation does not block local logout or cause a late write', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gate = Promise.withResolvers();
  const { service, events } = sessionFixture(t, {
    storage: { getItem: () => gate.promise }, device: { status: 'active' },
  });
  const logout = service.signOutCurrentDevice('owner');
  t.mock.timers.tick(4000);
  assert.equal(await logout, true);
  gate.resolve('installation-12345678');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, [['logout', 'owner']]);
});

test('email-change revocation includes devices registered after the inactivity scan', async t => {
  t.mock.method(global, 'fetch', async () => ({ ok: true, json: async () => ({ ip: '203.0.113.1' }) }));
  const currentId = 'installation-12345678';
  const devicesPath = 'users/owner/devices';
  const userPath = 'users/owner';
  const deleted = Symbol('delete');
  const now = Date.now();
  const old = now - 181 * 24 * 60 * 60 * 1000;

  for (const { pendingEmail, failExpiry } of [
    { pendingEmail: null },
    { pendingEmail: 'TARGET@example.com' },
    { pendingEmail: 'TARGET@example.com', failExpiry: true },
  ]) {
    const devices = new Map([
      [currentId, { status: 'active', lastSeenAt: old }],
      ['stale', { status: 'active', lastSeenAt: old }],
      ['recent', { lastLogin: now }],
      ['revoked', { status: 'revoked', lastSeenAt: old }],
    ]);
    const revoked = [];
    let scans = 0;
    let clearedEmail = false;
    const ref = (_db, ...segments) => segments.join('/');
    const { exports: service } = compileWithMocks(path.resolve(__dirname, '../src/utils/deviceService.js'), new Map([
      ['firebase/firestore', {
        doc: ref, collection: ref, deleteField: () => deleted,
        serverTimestamp: () => now, Timestamp: { now: () => now },
        runTransaction: async (_db, callback) => callback({
          get: async () => ({ data: () => devices.get(currentId) }),
          set: (path, patch) => {
            assert.equal(path, `${devicesPath}/${currentId}`);
            devices.set(currentId, { ...devices.get(currentId), ...patch });
          },
        }),
        getDoc: async path => {
          if (path === userPath) {
            assert.equal(scans, 1);
            devices.set('just-registered', { status: 'active', lastSeenAt: now });
          }
          const data = path === userPath ? { pendingEmail } : devices.get(currentId);
          return { exists: () => true, data: () => data };
        },
        getDocs: async path => {
          assert.equal(path, devicesPath);
          scans++;
          return { docs: Array.from(devices, ([id, device]) => {
            const data = { ...device };
            return { id, ref: id, data: () => data };
          }) };
        },
        setDoc: async (path, patch) => {
          if (path === userPath) {
            clearedEmail = patch.pendingEmail === deleted;
            assert.equal(devices.get('just-registered').status, 'revoked');
          } else assert.equal(path, `${devicesPath}/${currentId}`);
        },
        writeBatch: () => {
          const writes = [];
          return {
            set: (id, patch) => writes.push([id, patch]),
            commit: async () => {
              if (failExpiry && writes[0][1].revokedReason === 'inactivity') throw new Error('Expiry failed');
              for (const [id, patch] of writes) {
                devices.set(id, { ...devices.get(id), ...patch });
                revoked.push([id, patch.status, patch.revokedReason]);
              }
            },
          };
        },
      }],
      ['../config/firebase', { db: {}, auth: { currentUser: { uid: 'owner', email: 'target@example.com' } } }],
      ['@react-native-async-storage/async-storage', { getItem: async () => currentId }],
      ['expo-device', {}], ['expo-crypto', {}], ['react-native', { Platform: { OS: 'ios' } }],
      ['firebase/auth', {}],
      ['../services/notificationService', {
        getUserNotificationContext: async () => ({}), getCurrentDevicePushRegistration: async () => null,
      }],
      ['./notificationPreferences', { hasEnabledNotificationType: () => false }],
      ['./i18n', { normalizeLanguage: () => 'en' }], ['./storage', { getDevicePrefs: async () => ({}) }],
    ]));

    await service.registerDevice('owner');
    assert.equal(scans, pendingEmail ? 2 : 1);
    assert.equal(clearedEmail, !!pendingEmail);
    assert.deepEqual(revoked, [
      failExpiry ? ['stale', 'revoked', 'email_change'] : ['stale', 'expired', 'inactivity'],
      ...(pendingEmail ? [['recent', 'revoked', 'email_change'], ['just-registered', 'revoked', 'email_change']] : []),
    ]);
  }
});

test('transient storage read failure does not overwrite an existing installation id', async () => {
  const filename = path.resolve(__dirname, '../src/utils/deviceService.js');
  const existingId = '12345678-1234-4123-8123-123456789abc';
  const storage = new Map([['planit_installation_id_v1', existingId]]);
  let failReads = true;
  let writeCount = 0;
  const asyncStorage = {
    getItem: async (key) => {
      if (failReads) throw new Error('Storage temporarily unavailable');
      return storage.get(key) || null;
    },
    setItem: async (key, value) => {
      writeCount += 1;
      storage.set(key, value);
    },
  };
  const { exports: deviceService } = compileWithMocks(filename, new Map([
    ['firebase/firestore', {}],
    ['../config/firebase', { db: {}, auth: {} }],
    ['./storage', { getDevicePrefs: async () => ({}) }],
    ['@react-native-async-storage/async-storage', { __esModule: true, default: asyncStorage }],
    ['expo-device', { modelName: 'Same Phone', brand: 'Brand', deviceName: 'Phone' }],
    ['react-native', { Platform: { OS: 'ios' } }],
    ['expo-crypto', {
      randomUUID: () => '99999999-9999-4999-8999-999999999999',
      CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
      digestStringAsync: async () => 'fallback',
    }],
    ['firebase/auth', { signOut: async () => {} }],
    ['../services/notificationService', {
      createLoginNotification: async () => {},
      getCurrentDevicePushRegistration: async () => null,
      getUserNotificationContext: async () => ({ notificationPreferences: {}, language: 'en' }),
      syncDevicePushRegistration: async () => null,
    }],
    ['./notificationPreferences', { hasEnabledNotificationType: () => false }],
  ]));

  await assert.rejects(() => deviceService.getDeviceId(), /Storage temporarily unavailable/);
  assert.equal(writeCount, 0);
  assert.equal(storage.get('planit_installation_id_v1'), existingId);

  failReads = false;
  assert.equal(await deviceService.getDeviceId(), existingId);
  assert.equal(writeCount, 0);
});

class FakeTimestamp {
  constructor(ms) {
    this.ms = ms;
  }

  toMillis() {
    return this.ms;
  }

  static now() {
    return new FakeTimestamp(1_700_000_000_000);
  }

  static fromMillis(ms) {
    return new FakeTimestamp(ms);
  }
}

const i18n = compileWithMocks(path.resolve(__dirname, '../src/utils/i18n.js'), new Map([
  ['../locales/en.js', compileWithMocks(path.resolve(__dirname, '../src/locales/en.js'), new Map()).exports],
  ['../locales/uk.js', compileWithMocks(path.resolve(__dirname, '../src/locales/uk.js'), new Map()).exports],
])).exports;

const notificationTypes = compileWithMocks(path.resolve(__dirname, '../src/config/notificationTypes.js'), new Map()).exports;
const reminderSettings = compileWithMocks(path.resolve(__dirname, '../src/utils/reminderSettings.js'), new Map()).exports;
const defaultSchedule = compileWithMocks(path.resolve(__dirname, '../src/config/defaultSchedule.js'), new Map()).exports.default;
const scheduleTime = compileWithMocks(path.resolve(__dirname, '../src/utils/scheduleTime.js'), new Map()).exports;

test('timestamp conversion retains epoch values and rejects invalid dates', () => {
  const { timestampToMs } = scheduleTime;
  for (const value of [0, new Date(0), { seconds: 0 }, { toMillis: () => 0 }, '1970-01-01T00:00:00Z']) {
    assert.equal(timestampToMs(value), 0);
  }
  for (const value of [null, NaN, Number.MAX_VALUE, new Date(NaN), { toMillis: () => Infinity }, 'invalid']) {
    assert.equal(timestampToMs(value), null);
  }
});

const notificationPreferences = compileWithMocks(path.resolve(__dirname, '../src/utils/notificationPreferences.js'), new Map([
  ['../config/notificationTypes', notificationTypes],
  ['./reminderSettings', reminderSettings],
])).exports;
const scheduleDisplay = compileWithMocks(path.resolve(__dirname, '../src/utils/scheduleDisplay.js'), new Map([
  ['./i18n', i18n],
])).exports;
const widgetLinking = compileWithMocks(path.resolve(__dirname, '../src/widgets/widgetLinking.js'), new Map([
  ['../utils/taskLessonLinking', { getLocalISODate: (date) => date.toISOString().slice(0, 10) }],
])).exports;
const taskLinking = compileWithMocks(path.resolve(__dirname, '../src/utils/taskLessonLinking.js'), new Map([
  ['./i18n', i18n], ['./scheduleTime', scheduleTime],
])).exports;
const serviceModules = [
  ['../utils/taskLessonLinking', taskLinking],
  ['../utils/taskDetails', compileWithMocks(path.resolve(__dirname, '../src/utils/taskDetails.js'),
    new Map([['./taskLessonLinking', taskLinking]])).exports],
  ['../utils/taskViewFilter', compileWithMocks(path.resolve(__dirname, '../src/utils/taskViewFilter.js'), new Map([
    ['./i18n', i18n], ['./scheduleTime', scheduleTime], ['./taskLessonLinking', taskLinking],
  ])).exports],
  ['./lessonReminder', compileWithMocks(path.resolve(__dirname, '../src/services/lessonReminder.js'), new Map([
    ['../utils/i18n', i18n], ['../utils/scheduleDisplay', scheduleDisplay], ['../widgets/widgetLinking', widgetLinking],
  ])).exports],
  ['../config/notificationTypes', notificationTypes],
  ['../utils/notificationPreferences', notificationPreferences],
  ['../utils/scheduleDisplay', scheduleDisplay],
  ['../widgets/widgetLinking', widgetLinking],
];

test('device language updates normalize tags without creating or reviving sessions', async () => {
  let device = null;
  const updates = [];
  const { exports: service } = compileWithMocks(path.resolve(__dirname, '../src/utils/deviceService.js'), new Map([
    ['firebase/firestore', {
      doc: (...segments) => segments,
      getDoc: async () => ({ exists: () => device !== null, data: () => device }),
      updateDoc: async (ref, data) => updates.push({ ref, data }),
    }],
    ['../config/firebase', { db: {}, auth: {} }],
    ['./i18n', i18n],
    ['./storage', {}],
    ['@react-native-async-storage/async-storage', { getItem: async () => 'installation-12345678' }],
    ['expo-device', {}],
    ['react-native', { Platform: { OS: 'web' } }],
    ['expo-crypto', {}],
    ['firebase/auth', {}],
    ['../services/notificationService', {}],
    ['./notificationPreferences', {}],
  ]));
  await service.syncCurrentDeviceLanguage(null, 'uk');
  await service.syncCurrentDeviceLanguage('user', 'uk');
  for (const status of ['revoked', 'expired']) {
    device = { status, language: 'en' };
    await service.syncCurrentDeviceLanguage('user', 'uk');
  }
  device = { status: 'active', language: 'uk' };
  await service.syncCurrentDeviceLanguage('user', 'uk-UA');
  assert.equal(updates.length, 0);
  device = { status: 'active', language: 'en' };
  await service.syncCurrentDeviceLanguage('user', 'uk-UA');
  device = {};
  await service.syncCurrentDeviceLanguage('user', 'en-GB');
  assert.deepEqual(updates.map(({ data }) => data), [{ language: 'uk' }, { language: 'en' }]);
  assert.equal(updates[0].ref.at(-1), 'installation-12345678');
});

test('widget push registration updates only an active current installation and deduplicates tokens', async () => {
  let device = { status: 'active' };
  const auth = { currentUser: { uid: 'owner' } };
  const writes = [];
  const { exports: service } = compileWithMocks(path.resolve(__dirname, '../src/utils/deviceService.js'), new Map([
    ['firebase/firestore', {
      doc: (...parts) => parts,
      runTransaction: async (_db, callback) => callback({
        get: async () => ({ exists: () => device !== null, data: () => device }),
        update: (ref, patch) => { writes.push({ ref, patch }); device = { ...device, ...patch }; },
      }),
    }],
    ['../config/firebase', { db: {}, auth }],
    ['./i18n', i18n], ['./storage', {}],
    ['@react-native-async-storage/async-storage', { getItem: async () => 'installation-12345678' }],
    ['expo-device', {}], ['react-native', { Platform: { OS: 'android' } }],
    ['expo-crypto', {}], ['firebase/auth', {}], ['../services/notificationService', {}],
    ['./notificationPreferences', {}],
  ]));
  assert.equal(await service.syncWidgetPushRegistration('owner', 'schedule', 'token'), true);
  await service.syncWidgetPushRegistration('owner', 'schedule', 'token');
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].patch, { widgetPushToken: 'token', widgetScheduleId: 'schedule' });
  assert.equal(writes[0].ref.at(-1), 'installation-12345678');
  await service.syncWidgetPushRegistration('owner', null, null);
  assert.deepEqual(writes.at(-1).patch, { widgetPushToken: null, widgetScheduleId: null });
  device = { status: 'revoked' };
  assert.equal(await service.syncWidgetPushRegistration('owner', 'schedule', 'token'), false);
  device = null;
  assert.equal(await service.syncWidgetPushRegistration('owner', 'schedule', 'token'), false);
  auth.currentUser = { uid: 'other' };
  await service.syncWidgetPushRegistration('owner', 'schedule', 'token');
  assert.equal(writes.length, 2);
});

const loadNotificationService = ({ serverTimestamp, getDocsFromServer } = {}) => {
  const filename = path.resolve(__dirname, '../src/services/notificationService.js');
  const committedBatches = [];
  const addedDocuments = [];
  const subscriptions = [];
  const getDocsHandlers = [];

  const firestore = {
    Timestamp: FakeTimestamp,
    serverTimestamp,
    addDoc: async (_collection, data) => {
      addedDocuments.push(data);
      return { id: String(addedDocuments.length).padStart(20, 'a') };
    },
    collection: (...segments) => ({ kind: 'collection', segments }),
    deleteField: () => ({ __deleteField: true }),
    deleteDoc: async () => {},
    doc: (...segments) => ({ kind: 'doc', segments }),
    getDoc: async () => ({ exists: () => false }),
    getDocsFromServer,
    getDocs: async (request) => {
      const handler = getDocsHandlers.shift();
      return handler ? handler(request) : { empty: true, size: 0, docs: [] };
    },
    limit: (count) => ({ kind: 'limit', count }),
    onSnapshot: (request) => {
      subscriptions.push(request);
      return () => {};
    },
    orderBy: (field, direction) => ({ kind: 'orderBy', field, direction }),
    query: (base, ...constraints) => ({ kind: 'query', base, constraints }),
    updateDoc: async () => {},
    where: (field, operator, value) => ({ kind: 'where', field, operator, value }),
    writeBatch: () => {
      const operations = [];
      return {
        update: (ref, data) => operations.push({ type: 'update', ref, data }),
        delete: (ref) => operations.push({ type: 'delete', ref }),
        commit: async () => committedBatches.push(operations),
      };
    },
  };

  const { exports: service, source } = compileWithMocks(filename, new Map([
    ['react-native', { Platform: { OS: 'web' } }],
    ['@react-native-async-storage/async-storage', {
      __esModule: true,
      default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {}, multiRemove: async () => {} },
    }],
    ['expo-constants', { __esModule: true, default: {} }],
    ['expo', { isRunningInExpoGo: () => false }],
    ['firebase/firestore', firestore],
    ['../config/firebase', { db: {} }],
    ['../utils/i18n', i18n],
    ['../utils/scheduleTime', { ...scheduleTime, buildLessonOccurrences: () => [] }],
    ['../utils/reminderSettings', {
      normalizeScheduleReminder: () => ({ enabled: false }),
      normalizeSubjectReminder: () => null,
    }],
    ...serviceModules,
  ]));

  return { service, source, committedBatches, addedDocuments, subscriptions, getDocsHandlers };
};

const snapshotWith = (count) => ({
  empty: count === 0,
  size: count,
  docs: Array.from({ length: count }, (_, index) => ({
    ref: { id: `doc-${index}` },
    data: () => ({ readAt: null }),
  })),
});

test('notification inbox is bounded and unread updates are chunked below Firestore limits', async () => {
  const { service, subscriptions, getDocsHandlers, committedBatches } = loadNotificationService();

  service.subscribeToNotifications('user-1', () => {});
  const inboxLimit = subscriptions[0].constraints.find((item) => item.kind === 'limit');
  assert.equal(inboxLimit.count, 100);

  getDocsHandlers.push(
    () => snapshotWith(450),
    () => snapshotWith(2),
  );
  await service.markAllNotificationsAsRead('user-1');

  assert.equal(committedBatches.length, 2);
  assert.equal(committedBatches[0].length, 450);
  assert.equal(committedBatches[1].length, 2);
  assert.equal(committedBatches.flat().every((operation) => operation.type === 'update'), true);
});

test('login notifications have a 90-day expiry and discard arbitrary metadata', async () => {
  const { service, addedDocuments } = loadNotificationService();

  await service.createLoginNotification('user-1', {
    lang: 'en',
    notificationPreferences: { pushByType: { account_login: false } },
    deviceId: 'installation-1',
    deviceName: 'Phone',
    platform: 'iOS',
    ipAddress: '127.0.0.1',
    metadata: { brand: 'Apple', model: 'Phone', injected: 'blocked' },
  });

  const stored = addedDocuments[0];
  assert.equal(stored.expiresAt.toMillis() - stored.createdAt.toMillis(), 90 * 24 * 60 * 60 * 1000);
  assert.deepEqual(stored.metadata, { brand: 'Apple', model: 'Phone' });
  assert.equal(stored.readAt, null);
});

test('notification creation and read updates write server timestamps', async () => {
  const timestamp = { type: 'serverTimestamp' };
  const { service, addedDocuments, getDocsHandlers, committedBatches } = loadNotificationService({
    serverTimestamp: () => timestamp,
  });
  const notification = await service.createLoginNotification('user-1', {
    lang: 'en', notificationPreferences: { pushByType: { account_login: false } },
  });
  assert.equal(addedDocuments[0].createdAt, timestamp);
  assert.equal(notification.expiresAt.toMillis() - notification.createdAt.toMillis(), 90 * 24 * 60 * 60 * 1000);

  await service.markNotificationAsRead('user-1', notification.id);
  getDocsHandlers.push(() => snapshotWith(1));
  await service.markAllNotificationsAsRead('user-1');
  assert.equal(committedBatches.length, 2);
  assert.ok(committedBatches.flat().every(({ data }) => data.readAt === timestamp));
});

function reminderEnvironment(options = {}) {
  const values = new Map();
  const scheduled = new Map();
  let cancelFailure = false;
  let permissionChecks = 0;
  const dispatches = [];
  const responseListeners = [];
  const firstStart = Math.ceil(Date.now() / 3600000) * 3600000 + 3600000;
  const { exports: service } = compileWithMocks(path.resolve(__dirname, '../src/services/notificationService.js'), new Map([
    ['react-native', { Platform: { OS: options.platform || 'ios' }, NativeModules: { ScheduleWidget: options.native } }],
    ['@react-native-async-storage/async-storage', {
      getItem: async key => values.get(key) || null,
      setItem: async (key, value) => {
        await new Promise(resolve => setImmediate(resolve));
        if (options.failRecords && JSON.parse(value).schedules?.one?.length) throw new Error('Disk full');
        values.set(key, value);
      },
      removeItem: async key => values.delete(key),
      multiRemove: async keys => keys.forEach(key => values.delete(key)),
    }],
    ['expo', { isRunningInExpoGo: () => false, requireOptionalNativeModule: name => name === 'PlanItWidget' ? options.native : null }],
    ['./liveClass', { buildLivePlan: schedules => ({
      scheduleId: schedules[0].id,
      classes: schedules.flatMap(schedule => schedule.cards || []).sort((a, b) => a.start - b.start),
    }) }],
    ['../utils/deviceService', { syncScheduleSubscription: options.subscribe || (async () => {}), getDeviceId: async () => 'recipient' }],
    ['expo-constants', {}], ['firebase/firestore', options.firestore || {}],
    ['../config/firebase', { auth: options.auth || { currentUser: { uid: 'user', emailVerified: true } } }],
    ['../utils/i18n', i18n],
    ['../utils/reminderSettings', reminderSettings],
    ['../utils/scheduleTime', { ...scheduleTime, buildLessonOccurrences: () => options.occurrences || Array.from({ length: options.count || 1 }, (_, index) => {
      const startAt = new Date(firstStart + 3600000 * index);
      const date = new Date(startAt);
      date.setHours(0, 0, 0, 0);
      return { date, startAt, timeInfo: { start: '10:00' }, subjectId: 'subject', subject: { name: 'Lesson' }, dayIndex: 0, lessonIndex: index };
    }) }],
    ...serviceModules,
    ['expo-notifications', {
      DEFAULT_ACTION_IDENTIFIER: 'default',
      getExpoPushTokenAsync: options.getToken,
      unregisterForNotificationsAsync: options.unregister,
      AndroidImportance: { LOW: 2, DEFAULT: 3, HIGH: 4 },
      getNotificationChannelAsync: (id) => options.previousChannels?.get(id),
      setNotificationChannelAsync: (id, channel) => options.channels.set(id, channel),
      deleteNotificationChannelAsync: async id => options.channels.set(id, 'deleted'),
      setNotificationHandler() {}, getPermissionsAsync: async () => {
        permissionChecks++;
        if (options.permissionError) throw new Error('Permission service unavailable');
        return { granted: options.granted !== false };
      },
      getAllScheduledNotificationsAsync: async () => [...scheduled.values()],
      scheduleNotificationAsync: async request => {
        await new Promise(resolve => setImmediate(resolve));
        if (options.rejectAlert === request.identifier) throw new Error('Alert rejected');
        dispatches.push(request);
        scheduled.set(request.identifier, request);
        return request.identifier;
      },
      getLastNotificationResponse: () => options.lastResponse || null,
      addNotificationResponseReceivedListener: (listener) => {
        responseListeners.push(listener);
        return { remove() {} };
      },
      cancelScheduledNotificationAsync: async id => {
        if (cancelFailure) throw new Error('Cancel failed');
        scheduled.delete(id);
      },
      cancelAllScheduledNotificationsAsync: async () => scheduled.clear(),
      dismissAllNotificationsAsync: options.dismissAllNotifications || (async () => {}),
    }],
  ]));
  return {
    service, values, scheduled, dispatches, responseListeners,
    permissionChecks: () => permissionChecks,
    failCancellation: value => { cancelFailure = value; },
  };
}

const dayAt = (offsetDays, time) => {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const [hours, minutes] = time.split(':').map(Number);
  date.setHours(hours, minutes, 0, 0);
  return date;
};

const occurrenceAt = (offsetDays, start, end, name, lessonIndex = 0) => {
  const date = dayAt(offsetDays, '00:00');
  return {
    date, startAt: dayAt(offsetDays, start), endAt: dayAt(offsetDays, end),
    timeInfo: { start, end }, subjectId: name.toLowerCase(), subject: { name, room: '204' },
    dayIndex: 0, lessonIndex,
  };
};

const remindersOnly = { notificationPreferences: { pushByType: { daily_summary: false } } };
const scheduleWithReminder = minutesBefore => ({ id: 'one', reminder: { enabled: true, minutesBefore } });

test('new schedules get one overview at 20:00 the evening before and a reminder five minutes before each class', () => {
  const { service } = reminderEnvironment({
    occurrences: [occurrenceAt(2, '08:30', '10:00', 'Math'), occurrenceAt(2, '10:15', '11:45', 'Art', 1)],
  });
  assert.equal(Object.hasOwn(defaultSchedule, 'reminder'), false);
  assert.deepEqual(reminderSettings.normalizeScheduleReminder(defaultSchedule.reminder), { enabled: true, minutesBefore: 5 });
  for (const schedule of [{ id: 'one', ...defaultSchedule }, { id: 'two' }]) {
    const requests = service.buildScheduleNotificationRequests(schedule, { now: dayAt(0, '12:00') });
    assert.deepEqual(requests.map(r => [r.type, r.trigger.date]), [
      ['daily_summary', dayAt(1, '20:00')],
      ['lesson_reminder', dayAt(2, '08:25')],
      ['lesson_reminder', dayAt(2, '10:10')],
    ]);
    assert.equal(requests[0].content.data.count, 2);
  }
});

test('classes beside one another are reminded of separately, and the overview ends with the longest one', async () => {
  const env = reminderEnvironment({
    occurrences: [occurrenceAt(2, '09:00', '13:00', 'Math'), occurrenceAt(2, '09:00', '10:20', 'Math', 1), occurrenceAt(2, '10:30', '11:50', 'Art', 2)],
  });
  await env.service.reconcileScheduleNotifications({ id: 'one', ...defaultSchedule });
  const [summary, ...reminders] = [...env.scheduled.values()].sort((a, b) => a.trigger.date - b.trigger.date);
  assert.deepEqual([summary.content.data.start, summary.content.data.end], ['09:00', '13:00']);
  assert.deepEqual(reminders.map(request => request.trigger.date), [dayAt(2, '08:55'), dayAt(2, '08:55'), dayAt(2, '10:25')]);
});

test('changing the default reschedules Auto classes but keeps subject and schedule overrides', async () => {
  const math = occurrenceAt(2, '08:30', '10:00', 'Math');
  const art = occurrenceAt(2, '10:15', '11:45', 'Art', 1);
  art.subject.reminder = { enabled: true, minutesBefore: 15 };
  const env = reminderEnvironment({ occurrences: [math, art] });
  const sync = (schedule, defaultReminderMinutes) => env.service.reconcileScheduleNotifications(schedule, {
    notificationPreferences: { ...remindersOnly.notificationPreferences, defaultReminderMinutes },
  });
  const times = () => [...env.scheduled.values()].map(request => request.trigger.date).sort((a, b) => a - b);
  const auto = { id: 'one', ...defaultSchedule };
  await sync(auto, 12);
  assert.deepEqual(times(), [dayAt(2, '08:18'), dayAt(2, '10:00')]);
  await sync(auto, 0);
  assert.deepEqual(times(), [dayAt(2, '08:30'), dayAt(2, '10:00')]);
  assert.equal(env.dispatches.length, 3);
  await sync(scheduleWithReminder(5), 30);
  assert.deepEqual(times(), [dayAt(2, '08:25'), dayAt(2, '10:00')]);
  await sync({ id: 'one', reminder: { enabled: false } }, 30);
  assert.deepEqual(times(), [dayAt(2, '10:00')]);
});

test('saved schedule and subject choices take precedence over the default reminders', () => {
  const math = occurrenceAt(2, '08:30', '10:00', 'Math');
  const art = occurrenceAt(2, '10:15', '11:45', 'Art', 1);
  art.subject.reminder = { enabled: false };
  const { service } = reminderEnvironment({ occurrences: [math, art] });
  const build = reminder => service.buildScheduleNotificationRequests({ id: 'one', reminder }, remindersOnly);
  assert.deepEqual(build({ enabled: false }), []);
  assert.deepEqual(build({ enabled: true, minutesBefore: 15 }).map(r => r.trigger.date), [dayAt(2, '08:15')]);
  math.subject.reminder = { enabled: true, minutesBefore: 0 };
  assert.deepEqual(build({ enabled: false }).map(r => r.trigger.date), [dayAt(2, '08:30')]);
});

test('iOS class reminders and summaries use normal delivery with the bundled chime', async () => {
  const env = reminderEnvironment({ occurrences: [occurrenceAt(2, '10:00', '11:00', 'Math')] });
  await env.service.reconcileScheduleNotifications(scheduleWithReminder(60));
  const [summary, reminder] = env.dispatches;
  assert.equal(summary.content.interruptionLevel, undefined);
  assert.equal(reminder.content.interruptionLevel, undefined);
  assert.ok(env.dispatches.every(request => request.content.sound === 'planit.wav'));
  const wav = fs.readFileSync(path.resolve(__dirname, '../assets/sounds/planit.wav'));
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt16LE(20), 1);
  for (const minutes of [90, 1, 0]) {
    await env.service.reconcileScheduleNotifications(scheduleWithReminder(minutes));
    const request = env.dispatches.at(-1);
    assert.ok(request.identifier.endsWith(`-${minutes}`));
    assert.equal(request.content.interruptionLevel, undefined);
    assert.equal(request.content.sound, 'planit.wav');
  }
});

test('sync replaces a pending time-sensitive class reminder once and leaves the summary alone', async () => {
  const env = reminderEnvironment({ occurrences: [occurrenceAt(2, '10:00', '11:00', 'Math')] });
  const schedule = scheduleWithReminder(1);
  await env.service.reconcileScheduleNotifications(schedule);
  const [summary, reminder] = env.dispatches;
  const storageKey = 'planit_local_notifications_v1';
  const state = JSON.parse(env.values.get(storageKey));
  const record = state.schedules.one.find(item => item.id === reminder.identifier);
  reminder.content.interruptionLevel = 'timeSensitive';
  record.key = JSON.stringify([
    reminder.content.title, reminder.content.body, record.fireAt, reminder.content.data.url,
    reminder.content.sound, 'timeSensitive',
  ]);
  env.values.set(storageKey, JSON.stringify(state));

  await env.service.reconcileScheduleNotifications(schedule);
  await env.service.reconcileScheduleNotifications(schedule);
  assert.equal(env.dispatches.length, 3);
  assert.equal(env.scheduled.size, 2);
  assert.equal(env.scheduled.get(summary.identifier), summary);
  const updated = env.scheduled.get(reminder.identifier);
  assert.equal(updated.content.interruptionLevel, undefined);
  assert.equal(updated.content.sound, 'planit.wav');
  assert.deepEqual(updated.trigger, reminder.trigger);
});

test('live cards follow selection and are cleared on opt-out, permission loss and account cleanup', async () => {
  const plans = [];
  const options = { native: { syncLiveClasses: async json => { plans.push(JSON.parse(json)); } } };
  const { service } = reminderEnvironment(options);
  await service.reconcileScheduleNotifications({ id: 'one' });
  await service.cancelScheduleNotifications('one');
  await service.reconcileScheduleNotifications({ id: 'two' });
  await service.reconcileScheduleNotifications({ id: 'two' }, { notificationPreferences: { pushByType: { live_class: false } } });
  options.granted = false;
  await service.reconcileScheduleNotifications({ id: 'two' });
  await service.clearAllLocalNotifications();
  assert.deepEqual(plans.map(p => p?.scheduleId ?? null), ['one', null, 'two', null, null, null]);
  assert.ok(plans.filter(Boolean).every(plan => plan.sound === 'planit.wav'));
});

test('a scheduled Live Activity only replaces the matching at-start alert and falls back if unavailable', async () => {
  const first = occurrenceAt(1, '10:00', '11:00', 'Physics');
  const options = { occurrences: [first, occurrenceAt(1, '12:00', '13:00', 'Art', 1)],
    native: { syncLiveClasses: async () => widgetLinking.createWidgetLessonUrl({
      targetDateStr: first.startAt.toISOString(), lessonIndex: 0,
    }, 'one') } };
  const env = reminderEnvironment(options);
  await env.service.reconcileScheduleNotifications(scheduleWithReminder(0), remindersOnly);
  assert.deepEqual([...env.scheduled.values()].map(r => r.content.data.subject), ['Art']);
  await env.service.reconcileScheduleNotifications(scheduleWithReminder(5), remindersOnly);
  assert.equal(env.scheduled.size, 2);
  options.native.syncLiveClasses = async () => { throw new Error('Activity limit'); };
  await env.service.reconcileScheduleNotifications(scheduleWithReminder(0), remindersOnly);
  assert.equal(env.scheduled.size, 2);
});

test('Android keeps the live timer silent while reminders use the PlanIt chime', async () => {
  const channels = new Map();
  const previousChannels = new Map([
    ['lesson-reminders', { sound: 'default', importance: 4, enableVibrate: true }],
    ['daily-summary', { sound: null, importance: 3, description: 'Overview' }],
  ]);
  const env = reminderEnvironment({ platform: 'android', channels, previousChannels });
  await env.service.reconcileScheduleNotifications({ id: 'one' });
  assert.notEqual(env.dispatches[0].trigger.channelId, 'lesson-reminders');
  const key = 'settings.notifications.types.daily_summary.title';
  assert.deepEqual(channels.get('daily-summary'), {
    name: i18n.t(key, 'en'), importance: 3, description: 'Overview',
  });
  assert.ok(!channels.has('daily-summary-planit'));
  assert.equal(channels.get('live-class'), 'deleted');
  assert.equal(channels.get('live-class-card').importance, 3);
  assert.equal(channels.get('live-class-card').sound, null);
  assert.equal(channels.get('live-class-card').enableVibrate, false);
  assert.equal(channels.get(env.dispatches[0].trigger.channelId).sound, 'planit.wav');
  assert.equal(env.dispatches[0].content.interruptionLevel, undefined);
  await env.service.reconcileScheduleNotifications({ id: 'one' }, { lang: 'uk' });
  assert.deepEqual(channels.get('daily-summary'), {
    name: i18n.t(key, 'uk'), importance: 3, description: 'Overview',
  });
});

test('changing language replaces pending iOS reminders and summaries in both directions', async () => {
  const env = reminderEnvironment({ occurrences: [occurrenceAt(2, '10:00', '11:00', 'Physics')] });
  const schedule = scheduleWithReminder(5);
  const snapshot = () => new Map([...env.scheduled.values()].map(item => [item.identifier, item.content.title]));
  await env.service.reconcileScheduleNotifications(schedule, { lang: 'en' });
  const english = snapshot();
  assert.equal(english.size, 2);
  assert.ok([...english.values()].includes('Physics in 5 min'));
  await env.service.reconcileScheduleNotifications(schedule, { lang: 'uk' });
  const ukrainian = snapshot();
  assert.deepEqual([...ukrainian.keys()], [...english.keys()]);
  assert.ok([...ukrainian.values()].includes('Physics через 5 хв'));
  for (const [id, title] of ukrainian) assert.notEqual(title, english.get(id));
  await env.service.reconcileScheduleNotifications(schedule, { lang: 'en' });
  assert.deepEqual(snapshot(), english);
});

test('a repeated reconciliation keeps unchanged reminders and replaces only edited ones', async () => {
  const env = reminderEnvironment({ count: 3 });
  await env.service.reconcileScheduleNotifications({ id: 'one' }, { lang: 'en' });
  assert.equal(env.dispatches.length, 3);

  await env.service.reconcileScheduleNotifications({ id: 'one' }, { lang: 'en' });
  assert.equal(env.dispatches.length, 3);

  await env.service.reconcileScheduleNotifications(scheduleWithReminder(15), { lang: 'en' });
  assert.equal(env.dispatches.length, 6);
  assert.equal(env.scheduled.size, 3);
  assert.ok([...env.scheduled.values()].every((request) => request.identifier.endsWith('-15')));
});

test('refresh in the last second keeps the pending class reminder and its inbox entry', async () => {
  const env = reminderEnvironment({ occurrences: [occurrenceAt(1, '10:00', '11:00', 'Physics')] });
  const fireAt = dayAt(1, '09:55').getTime();
  const feeds = [];
  env.service.subscribeToNotificationFeed(feed => feeds.push(feed));
  const refresh = now => env.service.reconcileScheduleNotifications(scheduleWithReminder(5), { ...remindersOnly, now });
  await refresh(fireAt - 60000);
  const [request] = env.dispatches;
  assert.equal(request.trigger.date.getTime(), fireAt);
  const before = await refresh(fireAt - 250);
  assert.equal(before.canceled, 0);
  assert.equal(before.added, 0);
  assert.equal(env.scheduled.get(request.identifier), request);
  assert.equal(feeds.at(-1).upcoming[0].id, request.identifier);
  env.scheduled.delete(request.identifier);
  await refresh(fireAt);
  assert.equal(env.dispatches.length, 1);
  assert.equal(feeds.at(-1).delivered[0].id, request.identifier);
  assert.deepEqual(feeds.at(-1).upcoming, []);
});

test('class reminders name the lead time, the time range and the room, and open the class when tapped', async () => {
  const env = reminderEnvironment({
    occurrences: [occurrenceAt(1, '10:00', '11:30', 'Physics', 2)],
  });
  await env.service.reconcileScheduleNotifications(scheduleWithReminder(90), { ...remindersOnly, lang: 'uk' });
  const [request] = env.dispatches;
  assert.equal(request.content.title, 'Physics через 1 год 30 хв');
  assert.match(request.content.body, /^10:00–11:30 · /);
  assert.match(request.content.body, /204/);
  const intent = widgetLinking.parseWidgetLessonIntent(
    decodeURIComponent(request.content.data.url.split('lessonViewIntent=')[1])
  );
  assert.equal(intent.lessonRef.lessonIndex, 2);
  assert.equal(intent.scheduleId, 'one');
});

test('changing the clock updates reminder and summary text without changing their triggers or data', () => {
  const env = reminderEnvironment({ occurrences: [occurrenceAt(2, '12:00', '13:30', 'Physics')] });
  for (const build of [env.service.buildLessonReminderRequests, env.service.buildDailySummaryRequests]) {
    const [original] = build({ id: 'one' }, { is24Hour: true });
    const [changed] = build({ id: 'one' }, { is24Hour: false });
    assert.match(changed.content.body, /^12:00 PM–1:30 PM/);
    assert.notEqual(changed.key, original.key);
    assert.deepEqual(changed.trigger, original.trigger);
    assert.deepEqual(changed.content.data, original.content.data);
  }
});

test('the daily overview fires once per day with classes at the chosen time', async () => {
  const env = reminderEnvironment({
    occurrences: [
      occurrenceAt(2, '08:30', '10:00', 'Algebra', 0),
      occurrenceAt(2, '10:15', '11:45', 'History', 1),
      occurrenceAt(4, '12:00', '13:30', 'Art', 0),
    ],
  });
  const notificationPreferences = {
    pushByType: { lesson_reminder: false, daily_summary: true },
    dailySummary: { time: '19:30', day: 'tomorrow' },
  };
  await env.service.reconcileScheduleNotifications({ id: 'one' }, { lang: 'en', notificationPreferences });

  assert.equal(env.dispatches.length, 2);
  const [first, second] = env.dispatches;
  assert.equal(first.content.title, 'Tomorrow: 2 classes');
  assert.equal(first.content.body, '08:30–11:45, first: Algebra');
  assert.equal(first.trigger.date.getTime(), dayAt(1, '19:30').getTime());
  assert.equal(second.content.title, 'Tomorrow: 1 class');
  assert.equal(second.content.data.type, 'daily_summary');
});

test('local notifications stay under the iOS pending limit, earliest first', async () => {
  const env = reminderEnvironment({ count: 90 });
  await env.service.reconcileScheduleNotifications({ id: 'one' }, {
    notificationPreferences: { pushByType: { daily_summary: true } },
  });
  const fireTimes = env.dispatches.map((request) => request.trigger.date.getTime());
  assert.equal(env.scheduled.size, 60);
  assert.deepEqual(fireTimes, [...fireTimes].sort((left, right) => left - right));
});

test('the notification cap keeps the earliest reminder even when its class starts later', () => {
  const first = occurrenceAt(1, '11:30', '12:15', 'Algebra');
  const later = occurrenceAt(2, '08:00', '08:45', 'Biology');
  later.subject.reminder = { enabled: true, minutesBefore: 24 * 60 };
  const env = reminderEnvironment({ occurrences: [first, later] });
  const requests = env.service.buildScheduleNotificationRequests({ id: 'one' }, {
    ...remindersOnly, now: dayAt(0, '00:00'), maxNotifications: 1,
  });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].content.data.subject, 'Biology');
  assert.equal(requests[0].trigger.date.getTime(), later.startAt.getTime() - 24 * 60 * 60 * 1000);
});

test('turning a type off cancels only its pending notifications', async () => {
  const env = reminderEnvironment({
    occurrences: [occurrenceAt(2, '08:30', '10:00', 'Math'), occurrenceAt(2, '10:15', '11:45', 'Art', 1)],
  });
  const schedule = { id: 'one' };
  await env.service.reconcileScheduleNotifications(schedule);
  assert.equal(env.scheduled.size, 3);
  await env.service.reconcileScheduleNotifications(schedule, remindersOnly);
  assert.equal(env.scheduled.size, 2);
  assert.ok([...env.scheduled.values()].every(request => request.content.data.type === 'lesson_reminder'));
  await env.service.reconcileScheduleNotifications(schedule, {
    notificationPreferences: { pushByType: { lesson_reminder: false, daily_summary: false } },
  });
  assert.equal(env.scheduled.size, 0);
});

test('a tap opens the notification link once, including after a cold start', () => {
  const response = (identifier, url) => ({
    actionIdentifier: 'default',
    notification: { date: 1, request: { identifier, content: { data: { url } } } },
  });
  const launch = response('launch', 'planit://widget/lesson?x=1');
  const env = reminderEnvironment({ lastResponse: launch });
  const opened = [];
  assert.equal(env.service.getLaunchNotificationUrl(), 'planit://widget/lesson?x=1');
  assert.equal(env.service.getLaunchNotificationUrl(), 'planit://widget/lesson?x=1', 'later reads of the same launch agree');
  env.service.subscribeToNotificationUrls((url) => opened.push(url));
  const [listener] = env.responseListeners;
  listener(launch);
  listener(response('other', 'https://example.com'));
  listener({ ...response('dismissed', 'planit://settings/devices'), actionIdentifier: 'dismiss' });
  listener(response('later', 'planit://settings/devices'));
  assert.deepEqual(opened, ['planit://settings/devices']);
});

test('a notification link cannot carry over to a different signed-in account', async () => {
  const auth = { currentUser: { uid: 'first', emailVerified: true } };
  const data = { type: 'account_login', userId: 'first', url: 'planit://settings/devices' };
  const lastResponse = { notification: { request: { identifier: 'login', content: { data } } } };
  const env = reminderEnvironment({ auth, lastResponse });
  assert.equal(env.service.getLaunchNotificationUrl(), data.url);
  auth.currentUser = { uid: 'second', emailVerified: true };
  await env.service.clearAllLocalNotifications();
  assert.equal(env.service.getLaunchNotificationUrl(), null);
  const opened = [];
  env.service.subscribeToNotificationUrls(url => opened.push(url));
  env.responseListeners[0]({ notification: { request: { identifier: 'late', content: { data } } } });
  assert.deepEqual(opened, []);
});

test('notification preferences fall back to type defaults and keep the overview time valid', () => {
  const preferences = notificationPreferences;
  assert.equal(preferences.isNotificationTypeEnabled({}, 'lesson_reminder'), true);
  assert.equal(preferences.isNotificationTypeEnabled({}, 'daily_summary'), true);
  const disabled = preferences.setNotificationTypeEnabled({}, 'lesson_reminder', false);
  assert.equal(preferences.isNotificationTypeEnabled(disabled, 'live_class'), true);
  assert.equal(preferences.isNotificationTypeEnabled(disabled, 'daily_summary'), true);
  const legacy = { pushByType: { lesson_reminder: false } };
  assert.equal(preferences.isNotificationTypeEnabled(legacy, 'live_class'), false);
  assert.equal(preferences.isNotificationTypeEnabled(legacy, 'daily_summary'), false);
  const enabled = preferences.setNotificationTypeEnabled(legacy, 'lesson_reminder', true);
  assert.equal(preferences.isNotificationTypeEnabled(enabled, 'live_class'), false);
  assert.equal(preferences.isNotificationTypeEnabled(enabled, 'daily_summary'), false);
  assert.equal(preferences.hasEnabledNotificationType({ pushByType: { lesson_reminder: false, account_login: false } }), false);
  assert.equal(preferences.hasEnabledNotificationType({ pushByType: { lesson_reminder: false, account_login: false, schedule_access: true } }), true);
  assert.deepEqual(preferences.getDailySummarySettings({ dailySummary: { time: '25:00', day: 'never' } }), { time: '20:00', day: 'tomorrow' });
  const next = preferences.setDailySummarySettings({ pushByType: { daily_summary: true } }, { time: '07:15', day: 'today' });
  assert.deepEqual(next, { pushByType: { daily_summary: true }, dailySummary: { time: '07:15', day: 'today' } });
});

test('a reminder batch checks native permission once instead of once per lesson', async () => {
  const env = reminderEnvironment({ count: 60 });
  await env.service.reconcileScheduleNotifications({ id: 'one' });
  assert.equal(env.scheduled.size, 60);
  assert.equal(env.permissionChecks(), 1);
});

test('a transient permission check failure preserves previously scheduled reminders', async () => {
  const options = {};
  const env = reminderEnvironment(options);
  await env.service.reconcileScheduleNotifications({ id: 'one' });
  const previous = [...env.scheduled.keys()];
  options.permissionError = true;
  await assert.rejects(env.service.reconcileScheduleNotifications({ id: 'one' }), /Permission service unavailable/);
  assert.deepEqual([...env.scheduled.keys()], previous);
});

test('overlapping reminder reconciliations retain both schedules in the durable index', async () => {
  const { service, values, scheduled } = reminderEnvironment();
  await Promise.all([
    service.reconcileScheduleNotifications({ id: 'one' }),
    service.reconcileScheduleNotifications({ id: 'two' }),
  ]);
  assert.deepEqual(Object.keys(JSON.parse(values.get('planit_local_notifications_v1')).schedules).sort(), ['one', 'two']);
  assert.equal(scheduled.size, 2);
  await Promise.all([
    service.cancelScheduleNotifications('one'),
    service.reconcileScheduleNotifications({ id: 'two' }),
  ]);
  assert.deepEqual(Object.keys(JSON.parse(values.get('planit_local_notifications_v1')).schedules), ['two']);
  assert.equal(scheduled.size, 1);
});

test('account cleanup waits for reminder scheduling and leaves no later notifications', async () => {
  const { service, values, scheduled } = reminderEnvironment();
  await Promise.all([
    service.reconcileScheduleNotifications({ id: 'one' }),
    service.clearAllLocalNotifications(),
  ]);
  assert.equal(scheduled.size, 0);
  assert.equal(values.has('planit_local_notifications_v1'), false);
});

test('OS reminders without a saved index are recovered and canceled after an interrupted write', async () => {
  const { service, scheduled } = reminderEnvironment();
  scheduled.set('orphan', { identifier: 'orphan', content: { data: { type: 'lesson_reminder', scheduleId: 'one' } } });
  await service.reconcileScheduleNotifications({ id: 'one' });
  assert.equal(scheduled.has('orphan'), false);
  assert.equal(scheduled.size, 1);
});

test('a failed reminder index write rolls back newly scheduled OS notifications', async () => {
  const { service, scheduled } = reminderEnvironment({ failRecords: true });
  await assert.rejects(service.reconcileScheduleNotifications({ id: 'one' }), /Disk full/);
  assert.equal(scheduled.size, 0);
});

test('failed cancellation preserves reminder tracking and can be retried', async () => {
  const env = reminderEnvironment();
  await env.service.reconcileScheduleNotifications({ id: 'one' });
  env.failCancellation(true);
  await assert.rejects(env.service.cancelScheduleNotifications('one'), /Cancel failed/);
  assert.ok(JSON.parse(env.values.get('planit_local_notifications_v1')).schedules.one.length);
  env.failCancellation(false);
  await env.service.cancelScheduleNotifications('one');
  assert.equal(env.scheduled.size, 0);
});

test('device revocation is durable and every sync path uses the same installation id', () => {
  const deviceSource = fs.readFileSync(path.resolve(__dirname, '../src/utils/deviceService.js'), 'utf8');
  const firestoreSource = fs.readFileSync(path.resolve(__dirname, '../src/config/firestore.js'), 'utf8');
  const rootSource = fs.readFileSync(path.resolve(__dirname, '../src/Root.jsx'), 'utf8');

  assert.match(deviceSource, /status = DEVICE_STATUS\.REVOKED/);
  assert.match(deviceSource, /if \(isBlocked && options\.allowReactivation !== true\)/);
  assert.match(deviceSource, /status !== DEVICE_STATUS\.ACTIVE/);
  assert.doesNotMatch(firestoreSource, /getDeviceId\([^)]/);
  assert.match(firestoreSource, /updateDoc\(deviceRef/);
  assert.match(rootSource, /allowReactivation:\s*shouldCreateLoginNotification/);
  assert.match(rootSource, /error\?\.code === 'device\/revoked'/);
});

test('Firestore rules validate device state transitions and notification schemas', () => {
  const rules = fs.readFileSync(path.resolve(__dirname, '../firestore.rules'), 'utf8');

  assert.match(rules, /function validDeviceDocument\(data\)/);
  assert.match(rules, /function validNotificationDocument\(data\)/);
  assert.match(rules, /resource\.data\.status in \["revoked", "expired"\]/);
  assert.match(rules, /request\.resource\.data\.diff\(resource\.data\)\.affectedKeys\(\)\.hasOnly\(\["readAt"\]\)/);
  assert.match(rules, /request\.resource\.data\.expiresAt <= request\.time \+ duration\.value\(91, "d"\)/);
});


test('login pushes only send silent lookup keys to distinct active devices from a fresh server read', async () => {
  const devices = [
    { id: 'source', status: 'active', expoPushToken: 'ExponentPushToken[source]' },
    { id: 'previous-id', status: 'active', expoPushToken: 'ExponentPushToken[source]' },
    { id: 'uk', status: 'active', pushTokenPlatform: 'android', expoPushToken: 'ExponentPushToken[uk]' },
    { id: 'en', status: 'active', pushTokenPlatform: 'ios', expoPushToken: 'ExponentPushToken[en]' },
    { id: 'duplicate', status: 'active', expoPushToken: 'ExponentPushToken[en]' },
    { id: 'legacy', expoPushToken: 'ExponentPushToken[legacy]' },
    { id: 'revoked', language: 'uk', status: 'revoked', expoPushToken: 'ExponentPushToken[revoked]' },
  ];
  const { service } = loadNotificationService({
    getDocsFromServer: async () => ({
      docs: devices.map((device) => ({ id: device.id, ref: { id: device.id }, data: () => device })),
    }),
  });
  const requests = [];
  const originalFetch = global.fetch;
  global.fetch = async (_url, options) => {
    requests.push(...[].concat(JSON.parse(options.body)));
    return { ok: true, json: async () => ({ data: requests.map(() => ({ status: 'ok' })) }) };
  };
  try {
    await service.createLoginNotification('user-1', {
      deviceId: 'source', deviceName: 'Phone $&', lang: 'uk',
      sourceExpoPushToken: 'ExponentPushToken[source]',
      notificationPreferences: { pushByType: { account_login: true } },
    });
  } finally {
    global.fetch = originalFetch;
  }
  assert.deepEqual(requests, ['uk', 'en'].map(lang => ({
    to: `ExponentPushToken[${lang}]`, contentAvailable: true,
    priority: lang === 'uk' ? 'high' : 'normal', ttl: 3600,
    data: { type: 'account_login_sync', ...loginSignal },
  })));
});

const loginSignal = { userId: 'user-1', notificationId: 'a'.repeat(19) + '1' };

function loginEnvironment(platform = 'ios') {
  const auth = { currentUser: { uid: 'user-1', emailVerified: true }, authStateReady: async () => {} };
  const device = { status: 'active', lastLogin: Date.now() - 10000, expoPushToken: 'ExpoPushToken[one]' };
  const notification = {
    type: 'account_login', deviceId: 'source', deviceName: 'Phone $&', readAt: null,
    createdAt: Date.now(), expiresAt: Date.now() + 86400000,
  };
  const reads = [];
  const firestore = {
    doc: (_, ...parts) => parts.join('/'),
    getDocFromServer: async path => {
      reads.push(path);
      return { data: () => path === 'users/user-1/devices/recipient' ? device : notification };
    },
  };
  const env = reminderEnvironment({ platform, auth, firestore, channels: new Map() });
  return { ...env, auth, device, notification, reads, firestore };
}

test('only the recipient renders the localized sign-in alert with the account security channel and sound', async () => {
  for (const [platform, language, expected] of [['android', 'uk-UA', 'uk'], ['ios', 'en', 'en'], ['android', undefined, 'en']]) {
    const env = loginEnvironment(platform);
    env.device.language = language;
    assert.equal(await env.service.presentAccountNotification(loginSignal), true);
    assert.deepEqual(env.reads, ['users/user-1/devices/recipient', 'users/user-1/notifications/' + loginSignal.notificationId]);
    const [{ content, trigger }] = env.dispatches;
    assert.equal(content.title, i18n.t('settings.notifications.types.account_login.title', expected));
    assert.match(content.body, /Phone \$&/);
    assert.equal(content.interruptionLevel, 'time-sensitive');
    assert.equal(content.sound, 'planit.wav');
    assert.equal(content.data.url, 'planit://settings/devices');
    assert.equal(content.data.userId, loginSignal.userId);
    assert.deepEqual(trigger, platform === 'android' ? { channelId: 'account-security' } : null);
  }
});

test('a signed-out phone, a different account and a sign-out during a read never show the old login', async () => {
  const env = loginEnvironment();
  const user = env.auth.currentUser;
  for (const current of [null, { ...user, uid: 'personal' }, { ...user, emailVerified: false }]) {
    env.auth.currentUser = current;
    assert.equal(await env.service.presentAccountNotification(loginSignal), false);
  }
  env.auth.currentUser = user;
  assert.equal(await env.service.presentAccountNotification({ ...loginSignal, notificationId: '../bad' }), false);
  assert.deepEqual(env.reads, []);
  const get = env.firestore.getDocFromServer;
  env.firestore.getDocFromServer = async path => {
    const snapshot = await get(path);
    env.auth.currentUser = { ...user };
    return snapshot;
  };
  assert.equal(await env.service.presentAccountNotification(loginSignal), false);
  assert.deepEqual(env.dispatches, []);
});

test('a stale, read, missing, self-originated or revoked login signal is not displayed', async () => {
  const env = loginEnvironment();
  for (const [target, field, value] of [
    [env.device, 'status', 'revoked'], [env.device, 'expoPushToken', null],
    [env.device, 'lastLogin', env.notification.createdAt + 1],
    [env.notification, 'readAt', Date.now()], [env.notification, 'type', undefined],
    [env.notification, 'deviceId', 'recipient'], [env.notification, 'expiresAt', Date.now() - 1],
  ]) {
    const previous = target[field];
    target[field] = value;
    assert.equal(await env.service.presentAccountNotification(loginSignal), false);
    target[field] = previous;
  }
  assert.deepEqual(env.dispatches, []);
});

test('a push token refresh cannot repopulate a revoked device or follow an account switch', async () => {
  const auth = { currentUser: { uid: 'owner', emailVerified: true } };
  const writes = [];
  const device = { status: 'active' };
  const firestore = {
    doc: (_, ...parts) => parts.join('/'), serverTimestamp: () => 'now', deleteField: () => null,
    runTransaction: async (_, callback) => callback({
      get: async () => ({ exists: () => true, data: () => device }),
      update: (ref, patch) => writes.push([ref, patch]),
    }),
  };
  const env = reminderEnvironment({ auth, firestore, getToken: async () => ({ data: 'ExpoPushToken[one]' }) });
  const refresh = () => env.service.syncDevicePushRegistration('owner', 'phone');
  await refresh();
  assert.equal(writes[0][0], 'users/owner/devices/phone');
  assert.equal(writes[0][1].expoPushToken, 'ExpoPushToken[one]');
  device.status = 'revoked';
  await assert.rejects(refresh(), { code: 'device/revoked' });
  device.status = 'active';
  const pending = refresh();
  auth.currentUser = { uid: 'personal', emailVerified: true };
  assert.equal(await pending, null);
  assert.equal(writes.length, 1);
});

test('a rapid sign-in waits for native push unregistration and later cleanup cannot detach the new account', async () => {
  const auth = { currentUser: null };
  const gate = Promise.withResolvers();
  const events = [];
  const { service } = reminderEnvironment({
    auth, firestore: { serverTimestamp: () => 'now', deleteField: () => null },
    unregister: async () => { events.push('unregister'); await gate.promise; },
    getToken: async () => { events.push('register'); return { data: 'ExpoPushToken[new]' }; },
  });
  await service.clearAllLocalNotifications({ unregisterPush: true });
  auth.currentUser = { uid: 'personal', emailVerified: true };
  const next = service.getCurrentDevicePushRegistration();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['unregister']);
  gate.resolve();
  assert.equal((await next).expoPushToken, 'ExpoPushToken[new]');
  await service.clearAllLocalNotifications({ unregisterPush: true });
  assert.deepEqual(events, ['unregister', 'register']);
});

test('the notification center records reminders when they come due and never invents past ones', async () => {
  const env = reminderEnvironment({
    occurrences: [
      occurrenceAt(-1, '09:00', '10:30', 'Chemistry', 0),
      occurrenceAt(1, '09:00', '10:30', 'Biology', 0),
    ],
  });
  const feeds = [];
  env.service.subscribeToNotificationFeed((feed) => feeds.push(feed));

  await env.service.reconcileScheduleNotifications(scheduleWithReminder(10), { ...remindersOnly, lang: 'en', now: dayAt(0, '12:00') });
  assert.deepEqual(feeds.at(-1).delivered, [], 'a class that already passed is not reported after the fact');
  assert.equal(feeds.at(-1).upcoming.length, 1);

  await env.service.refreshNotificationFeed({ now: dayAt(1, '08:55') });
  const [delivered] = feeds.at(-1).delivered;
  assert.equal(delivered.createdAt, dayAt(1, '08:50').getTime());
  assert.deepEqual([delivered.data.subject, delivered.data.start, delivered.data.end], ['Biology', '09:00', '10:30']);
  assert.equal(delivered.readAt, null);

  // Moving the reminder earlier after it fired changes nothing already delivered and adds no backdated entry.
  await env.service.reconcileScheduleNotifications(scheduleWithReminder(30), { ...remindersOnly, lang: 'en', now: dayAt(1, '08:56') });
  assert.deepEqual(feeds.at(-1).delivered.map((item) => item.id), [delivered.id]);

  await env.service.markLocalNotificationsRead([delivered.id]);
  assert.ok(feeds.at(-1).delivered[0].readAt > 0);
  assert.ok(JSON.parse(env.values.get('planit_notification_feed_v1')).delivered[0].readAt > 0);

  await env.service.cancelScheduleNotifications('one');
  assert.deepEqual(feeds.at(-1).upcoming, [], 'switching schedules drops what the old one would announce');
  assert.equal(feeds.at(-1).delivered.length, 1);
});

test('clearing local notifications removes history for current and newly mounted listeners', async () => {
  let finishDismissal;
  const dismissing = new Promise(resolve => { finishDismissal = resolve; });
  const { service, values } = reminderEnvironment({
    occurrences: [occurrenceAt(1, '09:00', '10:30', 'Biology')],
    dismissAllNotifications: () => dismissing,
  });
  const emptyFeed = { upcoming: [], delivered: [] };
  const oldFeeds = [];
  const nextFeeds = [];
  const unsubscribeOld = service.subscribeToNotificationFeed(feed => oldFeeds.push(feed));
  await service.reconcileScheduleNotifications({ id: 'one' }, { ...remindersOnly, now: dayAt(0, '12:00') });
  await service.refreshNotificationFeed({ now: dayAt(1, '08:59') });
  assert.equal(oldFeeds.at(-1).delivered.length, 1);

  const clearing = service.clearAllLocalNotifications();
  try {
    assert.deepEqual(oldFeeds.at(-1), emptyFeed);
    unsubscribeOld();
    const unsubscribeNext = service.subscribeToNotificationFeed(feed => nextFeeds.push(feed));
    try {
      await new Promise(resolve => setImmediate(resolve));
      assert.ok(nextFeeds.every(feed => feed.delivered.length === 0));
      finishDismissal();
      await clearing;
      await service.refreshNotificationFeed();
      assert.ok(nextFeeds.length > 0);
      assert.ok(nextFeeds.every(feed => feed.delivered.length === 0 && feed.upcoming.length === 0));
      assert.equal(values.has('planit_notification_feed_v1'), false);
    } finally {
      unsubscribeNext();
    }
  } finally {
    finishDismissal();
    await clearing;
  }
});

test('the local feed hook drops its cached history after the last consumer unmounts', async t => {
  const originalActEnvironment = global.IS_REACT_ACT_ENVIRONMENT;
  global.IS_REACT_ACT_ENVIRONMENT = true;
  let tree;
  t.after(async () => {
    await act(async () => tree?.unmount());
    global.IS_REACT_ACT_ENVIRONMENT = originalActEnvironment;
  });

  const listeners = new Set();
  const { exports: { default: useNotifications } } = compileWithMocks(path.resolve(__dirname, '../src/hooks/useNotifications.js'), new Map([
    ['react-native', { AppState: { addEventListener: () => ({ remove() {} }) } }],
    ['../context/ScheduleProvider', { useScheduleData: () => ({ guest: true }) }],
    ['../services/notificationService', {
      refreshNotificationFeed: async () => {},
      subscribeToNotificationFeed: listener => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    }],
  ]));
  const Probe = () => React.createElement('feed', { count: useNotifications().notifications.length });
  const counts = () => tree.root.findAllByType('feed').map(probe => probe.props.count);
  await act(async () => { tree = create(React.createElement(Probe)); });
  await act(async () => {
    for (const listener of listeners) listener({ upcoming: [], delivered: [{ id: 'previous' }] });
  });
  assert.deepEqual(counts(), [1]);
  await act(async () => tree.unmount());
  assert.equal(listeners.size, 0);

  await act(async () => {
    tree = create(React.createElement(React.Fragment, null, React.createElement(Probe), React.createElement(Probe)));
  });
  assert.equal(listeners.size, 1);
  assert.deepEqual(counts(), [0, 0]);
});

test('notification preferences compare by meaning, not by stored shape', () => {
  assert.equal(notificationPreferences.areNotificationPreferencesEqual({}, { pushByType: { lesson_reminder: true, daily_summary: true } }), true);
  assert.equal(notificationPreferences.areNotificationPreferencesEqual({}, { pushByType: { daily_summary: false } }), false);
  assert.equal(notificationPreferences.areNotificationPreferencesEqual({}, { defaultReminderMinutes: 5 }), true);
  assert.equal(notificationPreferences.areNotificationPreferencesEqual({}, { defaultReminderMinutes: 0 }), false);
  assert.equal(notificationPreferences.areNotificationPreferencesEqual({}, { dailySummary: { time: '20:00', day: 'tomorrow' } }), true);
  assert.equal(notificationPreferences.areNotificationPreferencesEqual({}, { dailySummary: { time: '07:00' } }), false);
});

test('a clean empty schedule subscribes for later classes and a dirty draft stays local', async () => {
  const registrations = [];
  const env = reminderEnvironment({ occurrences: [], subscribe: async (...args) => registrations.push(args) });
  const opts = { userId: 'user', settingsVersion: 2, lang: 'uk', is24Hour: false };
  await env.service.reconcileScheduleNotifications({ id: 'one', version: 4 }, opts);
  const sub = { scheduleId: 'one', version: 4, settingsVersion: 2, lessons: true, summary: true, live: false, tasks: true };
  assert.deepEqual(registrations, [['user', sub]]);
  assert.deepEqual((await env.service.readReminderSync()).subscription, sub);
  await env.service.reconcileScheduleNotifications({ id: 'one', version: 5 }, { ...opts, dirty: true });
  assert.equal((await env.service.readReminderSync()).dirty, true);
  assert.equal(registrations.length, 1);
  await env.service.clearAllLocalNotifications();
  assert.equal(await env.service.readReminderSync(), undefined);
});

test('a late task or stale startup cannot replace newer reminders or resurrect a removed schedule', async () => {
  const { service, scheduled } = reminderEnvironment();
  const opts = { userId: 'user', settingsVersion: 2 };
  const schedule = { id: 'one', version: 5 };
  await service.reconcileScheduleNotifications(schedule, opts);
  assert.equal(scheduled.size, 1);
  assert.equal([...scheduled.values()][0].content.data.userId, 'user');
  const stale = async (item, options) => {
    assert.equal((await service.reconcileScheduleNotifications(item, options)).status, 'stale');
  };
  await stale({ ...schedule, version: 4 }, opts);
  await stale({ ...schedule, version: 7 }, { ...opts, userId: 'previous-account' });
  await stale(schedule, { ...opts, settingsVersion: 1 });
  await stale(schedule, { ...opts, isCurrent: async () => false });
  await service.cancelScheduleNotifications('one', { isCurrent: async () => false });
  assert.equal(scheduled.size, 1);
  await service.cancelScheduleNotifications('one', { removed: true });
  await stale(schedule, opts);
  assert.equal(scheduled.size, 0);
  await service.reconcileScheduleNotifications({ ...schedule, version: 7 }, opts);
  assert.equal(scheduled.size, 1);
});

test('a background edit moves a reminder, updates the daily summary and cancels the live plan on deletion', async () => {
  const plans = [];
  const options = {
    occurrences: [occurrenceAt(2, '08:30', '10:00', 'Math')],
    native: { syncLiveClasses: async json => { plans.push(JSON.parse(json)); } },
  };
  const { service, scheduled, dispatches } = reminderEnvironment(options);
  const user = { uid: 'user', emailVerified: true };
  const local = { id: 'one', version: 1 };
  let schedule = { ...local, version: 2 };
  const settings = { version: 1, notificationPreferences: { defaultReminderMinutes: 10 } };
  await service.reconcileScheduleNotifications(local, {
    userId: user.uid, lang: 'en', settingsVersion: 1, notificationPreferences: settings.notificationPreferences,
  });
  const { exports: { refreshBackgroundSchedule } } = compileWithMocks(
    path.resolve(__dirname, '../src/services/scheduleRefresh.js'), new Map([
      ['react-native', { AppState: { currentState: 'background' }, Platform: { OS: 'ios' } }],
      ['../config/firebase', { auth: { authStateReady: async () => {}, currentUser: user } }],
      ['../config/firestore', { getBackgroundSchedulesFromServer: async () => schedule ? [schedule] : [],
        getGlobalSettingsFromServer: async () => settings }],
      ['../utils/notificationPreferences', notificationPreferences],
      ['../utils/storage', {
        getLocalSchedule: async () => ({ schedules: [local], global: { version: 1 } }),
        getDevicePrefs: async () => ({ currentScheduleId: 'one' }),
      }],
      ['../utils/scheduleSync', { isSyncEntityDirty: () => false }],
      ['../widgets/widgetSync', { withBackgroundTimeout: promise => promise }],
      ['../widgets/iosWidget', { publishCloudCycle() {} }],
      ['./notificationService', service],
    ]));
  const signal = { userId: user.uid, scheduleId: 'one', version: 2 };
  const pending = type => [...scheduled.values()].find(request => request.content.data.type === type);
  assert.deepEqual(pending('lesson_reminder').trigger.date, dayAt(2, '08:20'));
  options.occurrences = [occurrenceAt(2, '12:30', '14:00', 'Math')];
  await refreshBackgroundSchedule(signal);
  assert.deepEqual(pending('lesson_reminder').trigger.date, dayAt(2, '12:20'));
  assert.match(pending('daily_summary').content.body, /12:30–14:00/);
  const count = dispatches.length;
  await refreshBackgroundSchedule(signal);
  assert.equal(dispatches.length, count);
  settings.notificationPreferences.pushByType = { lesson_reminder: false, daily_summary: true };
  settings.version++;
  await refreshBackgroundSchedule({ ...signal, version: 0, settingsVersion: 2 });
  assert.equal(scheduled.size, 1);
  assert.ok(pending('daily_summary'));
  settings.notificationPreferences.pushByType.lesson_reminder = true;
  settings.version++;
  await refreshBackgroundSchedule({ ...signal, version: 0, settingsVersion: 3 });
  assert.equal(scheduled.size, 2);
  assert.equal(plans.at(-1).scheduleId, 'one');
  schedule = null;
  await refreshBackgroundSchedule({ ...signal, version: 3 });
  assert.equal(scheduled.size, 0);
  assert.equal(plans.at(-1), null);
});

test('hybrid selection adds the device active schedule without changing the shared selection or including deleted schedules', () => {
  const { getNotificationSchedules, setHybridSettings, areNotificationPreferencesEqual } = notificationPreferences;
  const a = { id: 'a' }, b = { id: 'b' }, c = { id: 'c' };
  const list = [a, b, c, { id: 'd', isDeleted: true }];
  const all = setHybridSettings({}, { enabled: true });
  const selected = setHybridSettings(all, { mode: 'selected', scheduleIds: ['b', 'a', 'b', 'd'] });
  assert.deepEqual(getNotificationSchedules(c, list, {}), [c]);
  assert.deepEqual(getNotificationSchedules(c, list, all), [a, b, c]);
  assert.deepEqual(getNotificationSchedules(c, list, selected), [a, b, c]);
  assert.deepEqual(getNotificationSchedules(b, list, selected), [a, b]);
  assert.deepEqual(getNotificationSchedules(c, [a, b], selected), [a, b]);
  assert.deepEqual(selected.hybrid.scheduleIds, ['a', 'b', 'd']);
  assert.deepEqual(getNotificationSchedules(c, list, setHybridSettings(selected, { scheduleIds: [] })), [c]);
  assert.deepEqual(getNotificationSchedules(c, list, setHybridSettings(selected, { enabled: false })), [c]);
  assert.equal(areNotificationPreferencesEqual(all, {}), false);
  assert.equal(areNotificationPreferencesEqual(selected, all), false);
  assert.equal(areNotificationPreferencesEqual(selected, setHybridSettings(selected, { scheduleIds: ['d', 'a', 'b'] })), true);
});

test('one hybrid queue keeps simultaneous classes distinct and retains unchanged alerts on deselection', async () => {
  const plans = [];
  const env = reminderEnvironment({
    occurrences: [occurrenceAt(2, '10:00', '11:00', 'Math')],
    native: { syncLiveClasses: async json => { plans.push(JSON.parse(json)); } },
  });
  const a = { id: 'a', name: 'School', version: 3, cards: [{ start: 20, end: 40 }] };
  const b = { id: 'b', name: 'College', version: 5, cards: [{ start: 10, end: 15 }] };
  const c = { id: 'c', isDeleted: true };
  const sync = (active, hybrid) => env.service.reconcileScheduleNotifications(active, {
    userId: 'user', lang: 'en', schedules: [a, b, c], notificationPreferences: { hybrid },
  });
  const all = { enabled: true, mode: 'all' };
  await sync(a, all);
  assert.equal(env.scheduled.size, 4);
  assert.deepEqual(plans.at(-1).classes, [...b.cards, ...a.cards]);
  assert.deepEqual((await env.service.readReminderSync()).subscription.versions, { a: 3, b: 5 });
  const ids = [...env.scheduled.values()].map(item => item.content.data.scheduleId);
  assert.deepEqual(ids.sort(), ['a', 'a', 'b', 'b']);
  for (const { content } of env.scheduled.values()) {
    assert.ok(content.body.includes(content.data.scheduleName));
    if (content.data.type === 'lesson_reminder') assert.ok(decodeURIComponent(content.data.url).includes('"' + content.data.scheduleId + '"'));
  }
  await sync(b, all);
  assert.equal(env.dispatches.length, 4);
  const selected = { enabled: true, mode: 'selected', scheduleIds: ['b'] };
  await sync(a, selected);
  assert.equal(env.scheduled.size, 4);
  assert.deepEqual(plans.at(-1).classes, [...b.cards, ...a.cards]);
  const { subscription } = await env.service.readReminderSync();
  assert.equal(subscription.version, 3);
  assert.deepEqual(subscription.versions, { a: 3, b: 5 });
  assert.deepEqual((await env.service.refreshNotificationFeed()).upcoming.map(item => item.data.scheduleId).sort(), ids);
  await sync(b, selected);
  assert.equal(env.dispatches.length, 4);
  assert.equal(env.scheduled.size, 2);
  assert.deepEqual(Object.keys(JSON.parse(env.values.get('planit_local_notifications_v1')).schedules), ['b']);
  assert.deepEqual((await env.service.readReminderSync()).subscription.versions, { b: 5 });
  assert.ok((await env.service.refreshNotificationFeed()).upcoming.every(item => item.data.scheduleId === 'b'));
  await sync(a, { enabled: true, mode: 'selected', scheduleIds: [] });
  assert.equal(env.scheduled.size, 2);
  assert.deepEqual(plans.at(-1).classes, a.cards);
  assert.deepEqual((await env.service.readReminderSync()).subscription.versions, { a: 3 });
  await sync(a, { enabled: false });
  assert.equal(env.scheduled.size, 2);
  assert.ok([...env.scheduled.values()].every(item => item.content.data.scheduleId === 'a' && !item.content.data.scheduleName));
  await env.service.cancelScheduleNotifications(null);
  assert.equal(env.scheduled.size, 0);
  assert.equal(plans.at(-1), null);
});

test('the hybrid queue applies the shared limit by time with independent reminder overrides', async () => {
  const { service } = reminderEnvironment({ occurrences: [occurrenceAt(2, '10:00', '11:00', 'Math')] });
  const a = { ...scheduleWithReminder(5), id: 'a', name: 'School' };
  const b = { ...scheduleWithReminder(30), id: 'b', name: 'College' };
  const requests = service.buildScheduleNotificationRequests(a, {
    schedules: [a, b], maxNotifications: 1,
    notificationPreferences: { hybrid: { enabled: true }, pushByType: { daily_summary: false } },
  });
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].trigger.date, dayAt(2, '09:30'));
  assert.equal(requests[0].content.data.scheduleId, 'b');
});

test('a stale startup cannot remove a newly synced schedule or revive a deleted one before the listener catches up', async () => {
  const { service, scheduled } = reminderEnvironment({ occurrences: [occurrenceAt(2, '10:00', '11:00', 'Math')] });
  const a = { id: 'a', version: 2, name: 'First' };
  const b = { id: 'b', version: 1, name: 'Added' };
  const opts = { ...remindersOnly, userId: 'user', settingsVersion: 4,
    notificationPreferences: { ...remindersOnly.notificationPreferences, hybrid: { enabled: true } } };
  const update = (schedules, changes) => service.reconcileScheduleNotifications(a, { ...opts, schedules, ...changes });
  await update([a, b], { isCurrent: async () => true, remoteOnlyIds: ['b'] });
  assert.equal((await update([a])).status, 'stale');
  assert.equal(scheduled.size, 2);
  await update([a], { isCurrent: async () => true, missingVersions: { b: 1 } });
  assert.equal((await update([a, b])).status, 'stale');
  assert.equal(scheduled.size, 1);
  await update([a, { ...b, version: 3 }]);
  assert.equal(scheduled.size, 2);
  await service.cancelScheduleNotifications(null);
  assert.equal(scheduled.size, 0);
});

test('hybrid class IDs keep distinct long schedule IDs and accented names', () => {
  const { service } = reminderEnvironment({ occurrences: [occurrenceAt(2, '10:00', '11:00', 'Math')] });
  const schedules = ['День', 'Вечір'].map(name => ({ id: 'x'.repeat(64) + name, name }));
  const items = service.buildScheduleNotificationRequests(schedules[0], {
    schedules, lang: 'uk', notificationPreferences: { hybrid: { enabled: true } },
  });
  assert.equal(new Set(items.map(item => item.identifier)).size, 4);
  assert.ok(items.every(item => item.content.body.includes(item.content.data.scheduleName)));
});

function setTestProject(t) {
  const original = process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;
  process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID = 'planit-test';
  t.after(() => {
    if (original === undefined) delete process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;
    else process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID = original;
  });
}

test('iPhone registers Live Activities for the selected device only after publishing its schedule subscription', async t => {
  setTestProject(t);
  const calls = [];
  const options = { auth: { currentUser: { uid: 'signed-in', emailVerified: true } }, native: {
    accountScope: (project, uid) => project + '/' + uid,
    syncLiveClasses: async raw => calls.push(['plan', JSON.parse(raw)?.scope]),
    configureClassPush: async (...args) => calls.push(['push', ...args]),
  }, subscribe: async (_, sub) => calls.push(['subscription', sub.live]) };
  const { service } = reminderEnvironment(options);
  const user = { userId: 'signed-in', lang: 'uk', is24Hour: false, isCurrent: async () => true };
  await service.reconcileScheduleNotifications({ id: 'one' }, user);
  assert.deepEqual(calls, [
    ['plan', 'planit-test/signed-in'], ['subscription', true],
    ['push', 'planit-test/signed-in', 'one', 'uk', false, true],
  ]);
  await service.reconcileScheduleNotifications({ id: 'one' }, {
    ...user, notificationPreferences: { pushByType: { live_class: false } },
  });
  assert.deepEqual(calls.at(-1), ['push', 'planit-test/signed-in', 'one', 'uk', false, false]);
  calls.length = 0;
  await service.reconcileScheduleNotifications({ id: 'guest' });
  assert.deepEqual(calls, [['plan', undefined]]);
});

test('a delayed schedule write cannot register the previous hybrid selection over the new one', async t => {
  setTestProject(t);
  const calls = [];
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const { service } = reminderEnvironment({
    auth: { currentUser: { uid: 'signed-in', emailVerified: true } },
    occurrences: [],
    native: {
      accountScope: (_, uid) => uid,
      syncLiveClasses: async () => null,
      configureClassPush: async (_, id) => calls.push(id),
    },
    subscribe: async (_, sub) => { if (sub.scheduleId === 'old') await pending; },
  });
  const user = { userId: 'signed-in', lang: 'uk' };
  await service.reconcileScheduleNotifications({ id: 'old' }, user);
  await service.reconcileScheduleNotifications({ id: 'new' }, { ...user, isCurrent: async () => true });
  finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['new']);
});

test('task alerts keep individual offsets, honor preferences, and disappear on completion', async () => {
  const task = {
    id: 'lab', text: 'Report', reminderMinutes: [15, 60, 15, -1],
    lessonRef: { date: scheduleTime.formatLocalDateKey(dayAt(1, '09:00')), start: '09:00' },
  };
  const { service, scheduled } = reminderEnvironment({ occurrences: [] });
  const schedule = { id: 'school', tasks: [task], schedule: [] };
  await service.reconcileScheduleNotifications(schedule);
  assert.deepEqual([...scheduled.values()].map(request => request.trigger.date), [dayAt(1, '08:00'), dayAt(1, '08:45')]);
  for (const { content } of scheduled.values()) {
    assert.equal(content.data.type, 'task_reminder');
    assert.equal(content.data.taskId, 'lab');
    assert.equal(content.data.url, 'planit://tasks');
    assert.equal(content.body, 'Report');
  }
  const muted = { notificationPreferences: { pushByType: { task_reminder: false } } };
  assert.deepEqual(service.buildScheduleNotificationRequests(schedule, muted), []);
  await service.reconcileScheduleNotifications({ ...schedule, tasks: [{ ...task, completed: true }] });
  assert.equal(scheduled.size, 0);
});

test('date-only reminders handle the end of day and distinct schedule and task ID pairs', async () => {
  const { service } = reminderEnvironment({ occurrences: [] });
  const task = { id: 'a-b', text: 'Reading', reminderMinutes: [15],
    lessonRef: { date: scheduleTime.formatLocalDateKey(dayAt(1, '00:00')) } };
  const first = { id: 'school', tasks: [task], schedule: [] };
  const second = { id: 'school-a', tasks: [{ ...task, id: 'b' }], schedule: [] };
  const requests = service.buildScheduleNotificationRequests(first, {
    schedules: [first, second], notificationPreferences: { hybrid: { enabled: true, mode: 'all' } },
  });
  assert.equal(requests.length, 2);
  assert.notEqual(requests[0].identifier, requests[1].identifier);
  for (const request of requests) assert.deepEqual(request.trigger.date, dayAt(1, '23:45'));
});

test('focus intervals survive class refresh and are cleared on pause and account removal', async () => {
  for (const platform of ['ios', 'android']) {
    const syncs = [];
    const native = { syncFocus: async raw => { syncs.push(raw && JSON.parse(raw)); } };
    const { service, scheduled } = reminderEnvironment({ platform, native, channels: new Map(), occurrences: [] });
    const start = Date.now();
    const run = { start, workEnd: start + 60000, end: start + 120000, taskId: 'private' };
    await service.syncFocusNotifications(run, 'uk');
    assert.equal(scheduled.get('focus-work').trigger.date.getTime(), run.workEnd);
    assert.equal(scheduled.get('focus-rest').trigger.date.getTime(), run.end);
    assert.equal(syncs.at(-1).work, 'Фокусування');
    assert.equal(syncs.at(-1).finished, 'Перерва закінчилася');
    assert.equal(syncs.at(-1).taskId, undefined);
    await service.reconcileScheduleNotifications({ id: 'school' }, { schedules: [{ id: 'school' }] });
    assert.equal(scheduled.size, 2);
    await service.syncFocusNotifications({ ...run, pausedAt: start + 1 }, 'uk');
    assert.equal(scheduled.size, 0);
    assert.equal(syncs.at(-1), null);
    await service.syncFocusNotifications(run, 'uk');
    await service.clearAllLocalNotifications();
    assert.equal(scheduled.size, 0);
    assert.equal(syncs.at(-1), null);
  }
});

test('a failed cancellation still clears the indicator, and partial alerts roll back before in-app fallback', async () => {
  const syncs = [];
  const native = { syncFocus: async raw => { syncs.push(raw && JSON.parse(raw)); } };
  const start = Date.now();
  const run = { start, workEnd: start + 60000, end: start + 120000 };
  const env = reminderEnvironment({ native, rejectAlert: 'focus-rest' });
  await assert.rejects(env.service.syncFocusNotifications(run, 'en'), /Alert rejected/);
  assert.equal(syncs.at(-1).end, run.end);
  assert.equal(env.scheduled.size, 0);
  env.failCancellation(true);
  await assert.rejects(env.service.syncFocusNotifications(null), /Cancel failed/);
  assert.equal(syncs.at(-1), null);
  env.failCancellation(false);
  await env.service.syncFocusNotifications(null);
  assert.equal(env.scheduled.size, 0);
});

test('a missing timer bridge, denied native alerts and web retain the in-app timer', async () => {
  const start = Date.now();
  const run = { start, workEnd: start + 60000, end: start + 120000 };
  const denied = reminderEnvironment({ granted: false });
  assert.equal(await denied.service.syncFocusNotifications(run, 'en'), 'denied');
  assert.equal(denied.scheduled.size, 0);
  const optional = reminderEnvironment();
  assert.equal(await optional.service.syncFocusNotifications(run, 'en'), 'granted');
  assert.equal(optional.scheduled.size, 2);
  const web = loadNotificationService();
  assert.equal(await web.service.syncFocusNotifications(run, 'en'), 'unsupported');
});

test('decision pushes open the share and identify declined requests without disclosing private names', async () => {
  for (const decision of ['approved', 'declined']) {
    const env = loginEnvironment('ios');
    env.device.language = 'uk';
    const code = 'LIVE' + 'B'.repeat(28);
    Object.assign(env.notification, { type: 'schedule_access', code, decision, scheduleName: 'Фізика' });
    assert.equal(await env.service.presentAccountNotification(loginSignal), true);
    const [{ content }] = env.dispatches;
    assert.equal(content.title, decision === 'approved' ? 'Доступ надано' : 'Запит на доступ відхилено');
    assert.equal(content.body.includes('Фізика'), decision === 'approved');
    assert.equal(content.body.includes('…BBBBBB'), decision === 'declined');
    assert.equal(content.data.url, 'planit://share/' + code);
    assert.equal(content.data.type, 'schedule_access');
  }
});

test('an access push identifies the requester in the device language and opens owner moderation', async () => {
  for (const platform of ['ios', 'android']) {
    const env = loginEnvironment(platform);
    env.device.language = 'uk';
    const code = 'LIVE' + 'A'.repeat(28);
    Object.assign(env.notification, { type: 'schedule_access', code, displayName: 'Назар',
      publicId: 'ABCD-1234', scheduleName: 'Фізика', comment: 'КН-21' });
    assert.equal(await env.service.presentAccountNotification(loginSignal), true);
    const [{ content, trigger }] = env.dispatches;
    assert.equal(content.body, 'Назар · ABCD-1234 просить доступ до розкладу «Фізика».');
    assert.equal(JSON.stringify(content).includes('КН-21'), false);
    assert.equal(content.data.url, 'planit://settings/shared/' + code);
    assert.equal(content.data.type, 'schedule_access');
    assert.deepEqual(trigger, platform === 'android' ? { channelId: 'schedule-access' } : null);
    env.notification.readAt = Date.now();
    assert.equal(await env.service.presentAccountNotification(loginSignal), false);
  }
});

test('editing notifications distinguish requests, approvals, declines and revocations from viewing access', async () => {
  const code = 'LIVE' + 'C'.repeat(28);
  for (const [platform, language, decision, title, body] of [
    ['android', 'uk', null, 'Запит на редагування', 'Назар · ABCD-1234 просить дозволу редагувати заняття в розкладі «Фізика».'],
    ['ios', 'en', 'approved', 'Editing access granted', 'You can now edit classes in “Фізика”.'],
    ['android', 'uk', 'declined', 'Запит на редагування відхилено', 'Ви й далі можете переглядати розклад «Фізика».'],
    ['ios', 'en', 'revoked', 'Editing access revoked', 'You can still view “Фізика”.'],
  ]) {
    const env = loginEnvironment(platform);
    env.device.language = language;
    Object.assign(env.notification, {
      type: 'schedule_access', code, edit: true, scheduleName: 'Фізика',
      ...(decision ? { decision } : { displayName: 'Назар', publicId: 'ABCD-1234', comment: 'КН-21' }),
    });
    assert.equal(await env.service.presentAccountNotification(loginSignal), true);
    const [{ content, trigger }] = env.dispatches;
    assert.equal(content.title, title);
    assert.equal(content.body, body);
    assert.equal(JSON.stringify(content).includes('КН-21'), false);
    assert.equal(content.data.url, (decision ? 'planit://share/' : 'planit://settings/shared/') + code);
    assert.equal(content.data.type, 'schedule_access');
    assert.deepEqual(trigger, platform === 'android' ? { channelId: 'schedule-access' } : null);
  }
});
