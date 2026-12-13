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
])).exports;
const scheduleDisplay = compileWithMocks(path.resolve(__dirname, '../src/utils/scheduleDisplay.js'), new Map([
  ['./i18n', i18n],
])).exports;
const widgetLinking = compileWithMocks(path.resolve(__dirname, '../src/widgets/widgetLinking.js'), new Map([
  ['../utils/taskLessonLinking', { getLocalISODate: (date) => date.toISOString().slice(0, 10) }],
])).exports;
const serviceModules = [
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

const loadNotificationService = ({ serverTimestamp } = {}) => {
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
      return { id: `notification-${addedDocuments.length}` };
    },
    collection: (...segments) => ({ kind: 'collection', segments }),
    deleteField: () => ({ __deleteField: true }),
    deleteDoc: async () => {},
    doc: (...segments) => ({ kind: 'doc', segments }),
    getDoc: async () => ({ exists: () => false }),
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
    ['react-native', { Platform: { OS: 'ios' } }],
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
    ['expo', { isRunningInExpoGo: () => false }],
    ['expo-constants', {}], ['firebase/firestore', {}], ['../config/firebase', {}],
    ['../utils/i18n', i18n],
    ['../utils/reminderSettings', { normalizeScheduleReminder: () => ({ enabled: true, minutesBefore: options.minutesBefore ?? 5 }), normalizeSubjectReminder: value => value || null }],
    ['../utils/scheduleTime', { ...scheduleTime, buildLessonOccurrences: () => options.occurrences || Array.from({ length: options.count || 1 }, (_, index) => {
      const startAt = new Date(firstStart + 3600000 * index);
      const date = new Date(startAt);
      date.setHours(0, 0, 0, 0);
      return { date, startAt, timeInfo: { start: '10:00' }, subjectId: 'subject', subject: { name: 'Lesson' }, dayIndex: 0, lessonIndex: index };
    }) }],
    ...serviceModules,
    ['expo-notifications', {
      DEFAULT_ACTION_IDENTIFIER: 'default',
      setNotificationHandler() {}, getPermissionsAsync: async () => {
        permissionChecks++;
        if (options.permissionError) throw new Error('Permission service unavailable');
        return { granted: true };
      },
      getAllScheduledNotificationsAsync: async () => [...scheduled.values()],
      scheduleNotificationAsync: async request => {
        await new Promise(resolve => setImmediate(resolve));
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

test('a repeated reconciliation keeps unchanged reminders and replaces only edited ones', async () => {
  const options = { count: 3 };
  const env = reminderEnvironment(options);
  await env.service.reconcileScheduleNotifications({ id: 'one' }, { lang: 'en' });
  assert.equal(env.dispatches.length, 3);

  await env.service.reconcileScheduleNotifications({ id: 'one' }, { lang: 'en' });
  assert.equal(env.dispatches.length, 3);

  options.minutesBefore = 15;
  await env.service.reconcileScheduleNotifications({ id: 'one' }, { lang: 'en' });
  assert.equal(env.dispatches.length, 6);
  assert.equal(env.scheduled.size, 3);
  assert.ok([...env.scheduled.values()].every((request) => request.identifier.endsWith('-15')));
});

test('class reminders name the lead time, the time range and the room, and open the class when tapped', async () => {
  const env = reminderEnvironment({
    minutesBefore: 90,
    occurrences: [occurrenceAt(1, '10:00', '11:30', 'Physics', 2)],
  });
  await env.service.reconcileScheduleNotifications({ id: 'one' }, { lang: 'uk' });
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
    now: dayAt(0, '00:00'), maxNotifications: 1,
  });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].content.data.subject, 'Biology');
  assert.equal(requests[0].trigger.date.getTime(), later.startAt.getTime() - 24 * 60 * 60 * 1000);
});

test('turning a type off cancels its pending notifications', async () => {
  const env = reminderEnvironment({ count: 2 });
  await env.service.reconcileScheduleNotifications({ id: 'one' });
  assert.equal(env.scheduled.size, 2);
  await env.service.reconcileScheduleNotifications({ id: 'one' }, {
    notificationPreferences: { pushByType: { lesson_reminder: false } },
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

test('notification preferences fall back to type defaults and keep the overview time valid', () => {
  const preferences = notificationPreferences;
  assert.equal(preferences.isNotificationTypeEnabled({}, 'lesson_reminder'), true);
  assert.equal(preferences.isNotificationTypeEnabled({}, 'daily_summary'), false);
  assert.equal(preferences.hasEnabledNotificationType({ pushByType: { lesson_reminder: false, account_login: false } }), false);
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


test('login pushes use each recipient language, not the sender language', async () => {
  const { service, getDocsHandlers } = loadNotificationService();
  const devices = [
    { id: 'source', language: 'uk', expoPushToken: 'ExponentPushToken[source]' },
    { id: 'uk', language: 'uk-UA', expoPushToken: 'ExponentPushToken[uk]' },
    { id: 'en', language: 'en', expoPushToken: 'ExponentPushToken[en]' },
    { id: 'legacy', expoPushToken: 'ExponentPushToken[legacy]' },
    { id: 'revoked', language: 'uk', status: 'revoked', expoPushToken: 'ExponentPushToken[revoked]' },
  ];
  getDocsHandlers.push(() => ({
    docs: devices.map((device) => ({ id: device.id, ref: { id: device.id }, data: () => device })),
  }));
  const requests = [];
  const originalFetch = global.fetch;
  global.fetch = async (_url, options) => {
    requests.push(...[].concat(JSON.parse(options.body)));
    return { ok: true, json: async () => ({ data: requests.map(() => ({ status: 'ok' })) }) };
  };
  try {
    await service.createLoginNotification('user-1', {
      deviceId: 'source', deviceName: 'Phone $&', lang: 'uk',
      notificationPreferences: { pushByType: { account_login: true } },
    });
  } finally {
    global.fetch = originalFetch;
  }
  assert.equal(requests.length, 3);
  assert.equal(requests[0].title, i18n.t('settings.notifications.types.account_login.title', 'uk'));
  assert.equal(requests[1].title, i18n.t('settings.notifications.types.account_login.title', 'en'));
  assert.equal(requests[2].title, requests[1].title);
  assert.match(requests[0].body, /Phone \$&/);
  assert.ok(requests.every((request) => request.channelId === 'account-security'));
  assert.ok(requests.every((request) => request.data.url === 'planit://settings/devices'));
});

test('the notification center records reminders when they come due and never invents past ones', async () => {
  const options = {
    minutesBefore: 10,
    occurrences: [
      occurrenceAt(-1, '09:00', '10:30', 'Chemistry', 0),
      occurrenceAt(1, '09:00', '10:30', 'Biology', 0),
    ],
  };
  const env = reminderEnvironment(options);
  const feeds = [];
  env.service.subscribeToNotificationFeed((feed) => feeds.push(feed));

  await env.service.reconcileScheduleNotifications({ id: 'one' }, { lang: 'en', now: dayAt(0, '12:00') });
  assert.deepEqual(feeds.at(-1).delivered, [], 'a class that already passed is not reported after the fact');
  assert.equal(feeds.at(-1).upcoming.length, 1);

  await env.service.refreshNotificationFeed({ now: dayAt(1, '08:55') });
  const [delivered] = feeds.at(-1).delivered;
  assert.equal(delivered.createdAt, dayAt(1, '08:50').getTime());
  assert.deepEqual([delivered.data.subject, delivered.data.start, delivered.data.end], ['Biology', '09:00', '10:30']);
  assert.equal(delivered.readAt, null);

  // Moving the reminder earlier after it fired changes nothing already delivered and adds no backdated entry.
  options.minutesBefore = 30;
  await env.service.reconcileScheduleNotifications({ id: 'one' }, { lang: 'en', now: dayAt(1, '08:56') });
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
  await service.reconcileScheduleNotifications({ id: 'one' }, { now: dayAt(0, '12:00') });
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
  assert.equal(notificationPreferences.areNotificationPreferencesEqual({}, { pushByType: { lesson_reminder: true, daily_summary: false } }), true);
  assert.equal(notificationPreferences.areNotificationPreferencesEqual({}, { dailySummary: { time: '20:00', day: 'tomorrow' } }), true);
  assert.equal(notificationPreferences.areNotificationPreferencesEqual({}, { dailySummary: { time: '07:00' } }), false);
});
