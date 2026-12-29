const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');
const tinycolor = require('tinycolor2');

global.IS_REACT_ACT_ENVIRONMENT = true;

function load(source, mocks) {
  const filename = path.resolve(__dirname, '../src', source);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.require = name => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name.endsWith('/utils/appLog')) return require('../src/utils/appLog.js');
    if (name.endsWith('/storeEdition.cjs')) return require('../src/config/storeEdition.cjs');
    return require(name);
  };
  mod._compile(babel.transformFileSync(filename).code, filename);
  return mod.exports;
}

test('the owner can model AI spend without changing quotas or treating missing charges as free use', async t => {
  const Metrics = load('pages/Settings/components/Administration/PremiumMetrics.jsx', {
    'react-native': { Text: 'Text', View: 'View' },
    '../../../../components/ui/AppTextInput': 'Input',
    '../../../../components/ui/SettingsKit/SettingsGroup': 'Group',
    '../../../../components/ui/SettingsKit/SettingsRow': 'Row',
    '../../../../utils/i18n': { getLocale: () => 'uk-UA' },
  }).default;
  const initial = {
    limits: { premium: 25, free: 3 }, maxTasks: 5, dailyLimitMicros: 1000000, spentMicros: 0,
    reports: [], totals: { live: 11, demo: 8, estimatedMicros: 9100 },
    billedDays: 0, billedRequests: 0, billedMicros: 0,
  };
  const render = data => React.createElement(Metrics, {
    data, button: () => null, copy: key => key, themeColors: {}, lang: 'uk',
  });
  let tree;
  await act(async () => { tree = create(render(initial)); });
  t.after(() => act(async () => tree.unmount()));
  const value = key => tree.root.findAllByType('Row').find(row => row.props.label === 'metric_' + key)?.props.desc;
  const notices = () => tree.root.findAllByProps({ accessibilityRole: 'alert' }).map(node => node.props.children);
  const edit = amount => act(async () => tree.root.findByProps({ accessibilityLabel: 'projection_budget' }).props.onChangeText(amount));
  assert.equal(value('max_requests'), '750');
  assert.equal(value('max_tasks'), '3750');
  assert.equal(value('ceiling'), '$0.002653');
  assert.equal(value('monthly'), undefined);
  const sample = { ...initial, billedDays: 2, billedRequests: 10, billedMicros: 20000, recent: 7,
    reconciliation: { checkedAt: Date.now(), checked: 19, failures: 2 } };
  await act(async () => tree.update(render(sample)));
  assert.equal(value('recent'), '7');
  assert.equal(value('last_check'), new Date(sample.reconciliation.checkedAt).toLocaleString('uk-UA'));
  assert.equal(value('check_errors'), '2 / 19');
  assert.equal(value('sample'), '10 / 11');
  assert.equal(value('monthly'), '$1.500000');
  assert.equal(value('remaining'), '$0.490000');
  await edit('1,25');
  assert.deepEqual(notices(), ['projection_over']);
  assert.equal(value('remaining'), undefined);
  await edit('-2');
  assert.deepEqual(notices(), ['projection_invalid']);
  assert.equal(value('ceiling'), undefined);
  await edit('1.50');
  assert.equal(value('remaining'), '$0.000000');
  assert.deepEqual(initial.limits, { premium: 25, free: 3 });
  await act(async () => tree.update(render({ ...sample, limits: { free: 3, premium: 10 }, maxTasks: 3 })));
  assert.equal(value('max_requests'), '300');
  assert.equal(value('max_tasks'), '900');
  assert.equal(value('monthly'), '$0.600000');
  for (const mismatch of [{ unmatchedCharges: true }, { billedMicros: -1 }]) {
    await act(async () => tree.update(render({ ...sample, ...mismatch })));
    assert.deepEqual(notices(), ['projection_mismatch']);
    assert.equal(value('monthly'), undefined);
  }
});

test('planning tools restore the originating tab on Back only for in-app navigation', async t => {
  const Tool = load('pages/Settings/components/Premium/PremiumTool.jsx', {
    '@react-navigation/native': { CommonActions: { goBack: () => ({ type: 'GO_BACK' }) } },
    '../../../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'uk' }) },
    '../../../../hooks/useAppTheme': () => ({ colors: {} }),
    '../../AccountAccessContext': { useAccountAccess: () => ({ isPremium: true }) },
    './TaskAssistant': { default: 'Assistant' },
    './WeeklyPlanner': { default: 'Planner' },
  }).default;
  const calls = [];
  const handlers = {};
  const addListener = (event, handler) => {
    handlers[event] = handler;
    return () => { delete handlers[event]; };
  };
  const state = { key: 'tabs', routes: [{ name: 'TasksTab', key: 'tasks' }], history: [{ key: 'tasks' }, { key: 'settings' }] };
  const stack = { index: 1, routes: [{ key: 'settings' }, { key: 'assistant' }] };
  const navigation = {
    addListener, isFocused: () => true, getState: () => stack, setParams: t.mock.fn(),
    getParent: () => ({ addListener, getState: () => state,
      dispatch: action => calls.push(action), navigate: name => calls.push(name) }),
    replace: (name, params) => calls.push(['replace', name, params]),
    goBack: () => calls.push('back'),
    pop: () => calls.push('pop'), navigate: name => calls.push(['push', name]), popTo: name => calls.push(['popTo', name]),
  };
  const render = route => React.createElement(Tool, { route, navigation });
  let tree;
  await act(async () => {
    tree = create(render({ name: 'TaskAssistant', key: 'assistant', params: { fromTasks: true, scheduleId: 'studio', createRequest: 123 } }));
  });
  t.after(() => act(async () => tree.unmount()));
  const assistant = tree.root.findByType('Assistant').props;
  assert.equal(assistant.scheduleId, 'studio');
  assert.equal(assistant.createRequest, 123);
  assistant.onCreateHandled();
  assert.deepEqual(navigation.setParams.mock.calls[0].arguments, [{ createRequest: undefined }]);
  assistant.onPlanWeek('studio');
  assert.deepEqual(calls.pop(), ['replace', 'WeeklyPlanner', { fromTasks: true, scheduleIds: ['studio'] }]);
  assistant.onShowTasks();
  assert.equal(calls.pop(), 'back');
  assistant.onShowPremium();
  handlers.beforeRemove({ data: { action: { type: 'REPLACE' } } });
  assert.deepEqual(calls, [['push', 'Premium']]);
  handlers.beforeRemove({ data: { action: { type: 'GO_BACK' } } });
  assert.deepEqual(calls.pop(), { type: 'GO_BACK', target: 'tabs' });
  state.history[0] = { key: 'schedule' };
  handlers.beforeRemove({ data: { action: { type: 'POP' } } });
  assert.equal(calls.pop(), 'TasksTab');
  handlers.blur();
  assert.equal(calls.pop(), 'pop');
  await act(async () => tree.update(render({ name: 'WeeklyPlanner', key: 'planner',
    params: { fromTasks: true, scheduleIds: ['studio', 'evening'] } })));
  assert.deepEqual(tree.root.findByType('Planner').props.scheduleIds, ['studio', 'evening']);
  state.routes.push({ name: 'ScheduleTab', key: 'schedule' });
  await act(async () => tree.update(render({ name: 'WeeklyPlanner', key: 'planner', params: { fromSchedule: true } })));
  handlers.beforeRemove({ data: { action: { type: 'GO_BACK' } } });
  assert.deepEqual(calls.pop(), { type: 'GO_BACK', target: 'tabs' });
  state.history[0] = { key: 'tasks' };
  handlers.beforeRemove({ data: { action: { type: 'POP' } } });
  assert.equal(calls.pop(), 'ScheduleTab');
  for (const fromSchedule of ['true', 'false']) {
    await act(async () => tree.update(render({ name: 'WeeklyPlanner', key: 'planner', params: { fromSchedule } })));
    assert.deepEqual(handlers, {}, 'a query string cannot set the return tab');
  }
  await act(async () => tree.update(render({ name: 'WeeklyPlanner', key: 'planner' })));
  assert.deepEqual(handlers, {});
  assert.equal(tree.root.findByType('Planner').props.scheduleIds, undefined);
  tree.root.findByType('Planner').props.onShowPremium();
  assert.deepEqual(calls.pop(), ['popTo', 'Premium']);
});

function accountStorage(cache) {
  const storage = {
    '@react-native-async-storage/async-storage': {
      setItem: async (key, value) => cache.set(key, value),
      getItem: async key => cache.get(key) ?? null, removeItem: async key => cache.delete(key),
    },
  };
  return { ...storage, '../../services/aiAgeStorage': load('services/aiAgeStorage.js', storage) };
}

test('Premium is isolated by account and an offline lease never overrides a revoked session', async t => {
  const cache = new Map();
  let uid = 'first';
  const isOnline = true;
  let change = { uid, revision: 1 };
  let role = 'lifetime';
  let access;
  let active;
  const context = load('pages/Settings/AccountAccessContext.jsx', {
    'react-native': { Platform: { OS: 'android' }, AppState: { addEventListener: (_, fn) => {
      active = fn;
      return { remove() {} };
    } } },
    ...accountStorage(cache),
    '../../context/ScheduleProvider': { useScheduleData: () => ({ user: uid && { uid } }), useScheduleSync: () => ({ isOnline: true }) },
    '../../services/accountAccessService': { requestAccountAccess: async () => {
      if (role instanceof Error) throw role;
      return { publicId: 'ABCD-2345', premiumUntil: role, accessRevision: change.revision };
    } },
  });
  function Probe() {
    access = context.useAccountAccess();
    return null;
  }
  const render = () => React.createElement(context.AccountAccessProvider, { uid, isOnline, change }, React.createElement(Probe));
  let tree;
  await act(async () => { tree = create(render()); });
  t.after(() => act(async () => tree.unmount()));
  assert.equal(access.isPremium, true);
  const key = 'planit_premium_until:first';
  assert.ok(JSON.parse(cache.get(key)).until <= Date.now() + 86400000);
  const original = access.account;
  change = { ...change, quotaRevision: 1 };
  await act(async () => tree.update(render()));
  assert.equal(access.quotaRevision, 1);
  assert.equal(access.account, original);
  assert.equal(access.isPremium, true);
  role = undefined;
  change = { uid, revision: 2 };
  await act(async () => tree.update(render()));
  assert.equal(access.isPremium, false);
  assert.equal(cache.has(key), false);
  role = 'lifetime';
  change = { uid, revision: 3 };
  await act(async () => tree.update(render()));
  assert.equal(access.isPremium, true);
  role = new Error('offline');
  await act(async () => active('active'));
  assert.equal(access.failed, true);
  assert.equal(access.isPremium, true);
  assert.equal(access.account, undefined);
  uid = 'second';
  await act(async () => tree.update(render()));
  assert.equal(access.isPremium, false);
  uid = 'first';
  role = Object.assign(new Error('invalid_firebase_token'), { status: 401 });
  await act(async () => tree.update(render()));
  assert.equal(access.isPremium, false);
  assert.equal(cache.has(key), false);
  role = Date.now() - 1;
  await act(async () => access.retry());
  assert.equal(access.isPremium, false);
  role = Date.now() + 10000;
  await act(async () => access.retry());
  assert.equal(access.isPremium, true);
  assert.equal(JSON.parse(cache.get(key)).until, role);
  uid = null;
  await act(async () => tree.update(render()));
  assert.equal(access.isPremium, false);
  await act(async () => access.age.setConfirmed(true));
  assert.equal(access.adult, true);
  assert.ok(![...cache.keys()].some(key => key.startsWith('planit_ai_adult')));
  uid = 'second';
  await act(async () => tree.update(render()));
  assert.equal(access.adult, false);
  uid = null;
  await act(async () => tree.update(render()));
  assert.equal(access.adult, false);
});

async function mountAccountAccess(t, service, cache = new Map(), platform = 'android', sessionStart = 'login', edition = require('../src/config/storeEdition.cjs')) {
  let isOnline = true;
  const uid = 'first';
  let change = null;
  let changeState;
  let access;
  const context = load('pages/Settings/AccountAccessContext.jsx', {
    '../../config/storeEdition.cjs': edition,
    'react-native': { Platform: { OS: platform }, AppState: { addEventListener: (_, fn) => {
      changeState = fn;
      return { remove() {} };
    } } },
    ...accountStorage(cache),
    '../../context/ScheduleProvider': { useScheduleData: () => ({ user: { uid: 'first' } }), useScheduleSync: () => ({ isOnline }) },
    '../../services/accountAccessService': service,
  });
  function Probe() {
    access = context.useAccountAccess();
    return null;
  }
  let tree;
  const render = () => React.createElement(context.AccountAccessProvider, { uid, isOnline, change, sessionStart }, React.createElement(Probe));
  await act(async () => { tree = create(render()); });
  t.after(() => act(async () => tree.unmount()));
  return {
    get access() { return access; },
    get cached() { return JSON.parse(cache.get('planit_premium_until:first') ?? 'null')?.until ?? null; }, changeState,
    async signal(revision) {
      change = { uid, revision };
      await act(async () => tree.update(render()));
    },
    async setOnline(value) {
      isOnline = value;
      await act(async () => tree.update(render()));
    },
  };
}

test('iOS Free ignores subscriptions, trials and cached access without mutating a paid account', async t => {
  const uid = 'first';
  const edition = { orbitEnabled: false };
  const now = Date.now();
  const cache = new Map([
    ['planit_premium_until:first', JSON.stringify({ uid, sessionStart: 'login', revision: 9, verifiedAt: now, until: now + 60000 })],
    ['planit_purchase_pending:first', String(now + 60000)],
  ]);
  const original = new Map(cache);
  const service = load('services/accountAccessService.js', {
    '../config/storeEdition.cjs': edition,
    'react-native': { Platform: { OS: 'ios' } },
    '../config/firebase': { app: { options: { projectId: 'planit-hub' } }, auth: { currentUser: { uid, getIdToken: async () => 'token' } } },
    '../config/firebaseProjects.cjs': require('../src/config/firebaseProjects.cjs'),
  });
  const fetch = t.mock.method(global, 'fetch', async () => Response.json({
    publicId: 'ABCD-2345', premiumUntil: 'lifetime', subscriptionStore: 'play_store', trialAvailable: true,
    recheckSubscription: true, billingAvailable: true, administration: true, restrictedUntil: now + 10000,
  }));
  const view = await mountAccountAccess(t, service, cache, 'ios', 'login', edition);
  assert.equal(view.access.isPremium, false);
  assert.equal(view.access.account.publicId, 'ABCD-2345');
  assert.equal(view.access.account.restrictedUntil, now + 10000);
  assert.equal(view.access.account.administration, undefined);
  assert.equal(view.access.account.trialAvailable, undefined);
  assert.equal(view.access.account.hasExternalRenewal, true);
  assert.equal(view.access.purchasePending, false);
  assert.equal(view.access.notice, null);
  for (const action of ['prepare', 'sync', 'checkoutNative', 'trial', 'claimPlan', 'reserveOrbitWelcome']) {
    await assert.rejects(service.requestPremiumAccess(uid, action, 'app_store'), /store_unavailable/);
  }
  assert.equal(fetch.mock.callCount(), 1);
  await view.setOnline(false);
  assert.equal(view.access.failed, true);
  assert.equal(view.access.isPremium, false);
  assert.deepEqual(cache, original);
});

test('iOS Free caps AI usage for both the account and device while preserving tighter limits', () => {
  const { editionQuota } = load('services/aiQuota.js', { '../config/storeEdition.cjs': { orbitEnabled: false } });
  const quota = { used: 7, limit: 25, bonusUntil: 60, resetAt: 50, device: { used: 2, limit: 20, resetAt: 30 } };
  assert.deepEqual(editionQuota(quota, 3), {
    used: 3, limit: 3, resetAt: 50, device: { used: 2, limit: 3, resetAt: 30 },
  });
  assert.equal(editionQuota({ used: 1, limit: 2 }, 10).limit, 2);
  assert.equal(editionQuota({ used: 1, limit: null }, 10).limit, 10);
  assert.equal(load('services/aiQuota.js', {}).editionQuota(quota, 3), quota);
});

test('a late purchase signal keeps the verified welcome but a newer revocation still wins', async t => {
  let account = { accessRevision: 1 };
  const requestAccountAccess = t.mock.fn(async () => account);
  const view = await mountAccountAccess(t, { requestAccountAccess });
  await view.signal(1);
  account = { accessRevision: 2, premiumUntil: 'lifetime', orbitWelcomeId: 'purchase' };
  await act(async () => view.access.refreshMembership());
  await view.signal(2);
  assert.equal(requestAccountAccess.mock.callCount(), 2);
  assert.equal(view.access.account.orbitWelcomeId, 'purchase');
  account = { accessRevision: 3 };
  await view.signal(3);
  assert.equal(view.access.isPremium, false);
  assert.equal(view.access.account.orbitWelcomeId, undefined);
});

test('an offline lease requires the same sign-in and a bounded verification window', async t => {
  const now = Date.now();
  const key = 'planit_premium_until:first';
  const value = { uid: 'first', sessionStart: 'login', verifiedAt: now, until: now + 60000, revision: 4 };
  const service = { requestAccountAccess: async () => { throw new Error('offline'); } };
  const cache = new Map([[key, JSON.stringify(value)]]);
  const original = await mountAccountAccess(t, service, cache);
  assert.equal(original.access.isPremium, true);
  assert.equal((await mountAccountAccess(t, service, cache, 'android', 'new login')).access.isPremium, false);
  for (const invalid of [now + 60000, { ...value, uid: 'another' }, { ...value, until: now + 86400001 },
    { ...value, verifiedAt: now + 30000 }]) {
    cache.set(key, JSON.stringify(invalid));
    const reopened = await mountAccountAccess(t, service, cache);
    assert.equal(reopened.access.isPremium, false);
  }
});

test('a saved lease opens Orbit while the first check is pending, and the answer replaces it', async t => {
  const now = Date.now();
  const key = 'planit_premium_until:first';
  const saved = JSON.stringify({ uid: 'first', sessionStart: 'login', verifiedAt: now, until: now + 60000, revision: 4 });
  let answer;
  const service = { requestAccountAccess: () => new Promise(resolve => { answer = resolve; }) };
  const other = await mountAccountAccess(t, service, new Map([[key, saved]]), 'android', 'new login');
  assert.equal(other.access.isPremium, false);
  const cache = new Map([[key, saved]]);
  const view = await mountAccountAccess(t, service, cache);
  assert.equal(view.access.isPremium, true);
  assert.equal(view.access.checkingAccess, true);
  await act(async () => answer({ accessRevision: 5 }));
  assert.equal(view.access.isPremium, false);
  assert.equal(view.access.checkingAccess, false);
  assert.equal(view.cached, null);
});

test('a late access signal refreshes an older free response once even if the server is still behind', async t => {
  const requestAccountAccess = t.mock.fn(async () => ({ accessRevision: 1 }));
  const view = await mountAccountAccess(t, { requestAccountAccess });
  await view.signal(2);
  await view.signal(2);
  assert.equal(requestAccountAccess.mock.callCount(), 2);
  assert.equal(view.access.isPremium, false);
});

test('18+ requires a fresh declaration and keeps dated changes per account independently of sending consent', async t => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now });
  const service = { requestAccountAccess: async () => ({}) };
  const key = 'planit_ai_adult_v1:first';
  const cache = new Map([[key, '1'], ['planit_ai_adult_v1:other', '1']]);
  const view = await mountAccountAccess(t, service, cache);
  assert.equal(view.access.adult, false);
  assert.deepEqual(view.access.age.history, []);
  await act(async () => Promise.all([view.access.age.setConfirmed(true), view.access.age.setConfirmed(true)]));
  const reopened = await mountAccountAccess(t, service, cache);
  assert.equal(reopened.access.adult, true);
  t.mock.timers.tick(60000);
  await act(async () => reopened.access.age.setConfirmed(false));
  const revoked = await mountAccountAccess(t, service, cache);
  assert.equal(revoked.access.adult, false);
  assert.deepEqual(revoked.access.age.history, [{ confirmed: false, at: now + 60000 }, { confirmed: true, at: now }]);
  t.mock.timers.tick(60000);
  await act(async () => revoked.access.age.setConfirmed(true));
  assert.deepEqual(JSON.parse(cache.get(key)), [
    { confirmed: true, at: now + 120000 }, { confirmed: false, at: now + 60000 }, { confirmed: true, at: now },
  ]);
  assert.equal(cache.get('planit_ai_adult_v1:other'), '1');
});

test('a failed 18+ write leaves the saved decision and history intact and allows a retry', async t => {
  const key = 'planit_ai_adult_v1:first';
  const cache = new Map([[key, '[{"confirmed":true,"at":"invalid"}]']]);
  const view = await mountAccountAccess(t, { requestAccountAccess: async () => ({}) }, cache);
  assert.equal(view.access.adult, false);
  for (const confirmed of [true, false]) {
    const previous = cache.get(key);
    cache.set = () => { throw new Error('storage full'); };
    await act(async () => view.access.age.setConfirmed(confirmed));
    assert.equal(view.access.adult, !confirmed);
    assert.equal(view.access.age.error, true);
    assert.equal(cache.get(key), previous);
    delete cache.set;
    await act(async () => view.access.age.setConfirmed(confirmed));
    assert.equal(view.access.adult, confirmed);
    assert.ok(!view.access.age.error);
  }
});

test('a failed history read blocks access until retry and web withdrawals reach other tabs', async t => {
  const previous = global.window;
  const events = new EventTarget();
  global.window = events;
  t.after(() => { if (previous === undefined) delete global.window; else global.window = previous; });
  const key = 'planit_ai_adult_v1:first';
  const confirmation = { confirmed: true, at: 60000 };
  const cache = new Map([[key, JSON.stringify([confirmation])]]);
  cache.get = name => {
    if (name === key) throw new Error('unavailable');
    return Map.prototype.get.call(cache, name);
  };
  const view = await mountAccountAccess(t, { requestAccountAccess: async () => ({}) }, cache, 'web');
  assert.equal(view.access.adult, false);
  delete cache.get;
  await act(async () => view.access.age.retry());
  assert.equal(view.access.adult, true);
  cache.set(key, JSON.stringify([{ confirmed: false, at: 120000 }, confirmation]));
  const change = key => act(async () => { events.dispatchEvent(Object.assign(new Event('storage'), { key })); });
  await change('planit_ai_adult_v1:other');
  assert.equal(view.access.adult, true);
  await change(key);
  assert.equal(view.access.adult, false);
  assert.equal(view.access.age.history.length, 2);
  cache.delete(key);
  await change(null);
  assert.deepEqual(view.access.age.history, []);
});

test('offline access expires locally and reconnecting immediately verifies the current subscription', async t => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const requestAccountAccess = t.mock.fn(async () => ({ premiumUntil: Date.now() + 60000 }));
  const view = await mountAccountAccess(t, { requestAccountAccess });
  await view.setOnline(false);
  assert.equal(view.access.account, undefined);
  assert.equal(view.access.offlineUntil, now + 60000);
  assert.equal(view.access.isPremium, true);
  await act(async () => t.mock.timers.tick(60001));
  assert.equal(view.access.offlineExpired, true);
  assert.equal(view.access.isPremium, false);
  assert.equal(view.access.offlineUntil, null);
  assert.equal(requestAccountAccess.mock.callCount(), 1);
  await view.setOnline(true);
  assert.equal(requestAccountAccess.mock.callCount(), 2);
  assert.equal(view.access.isPremium, true);
  assert.equal(view.access.failed, undefined);
  assert.equal(view.access.offlineExpired, false);
});

test('an expiring lease cannot signal a confirmed downgrade while the next check is in flight', async t => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  let resolveCheck;
  const view = await mountAccountAccess(t, { requestAccountAccess: () => Date.now() === now
    ? Promise.resolve({ premiumUntil: now + 5000 })
    : new Promise(resolve => { resolveCheck = resolve; }) });
  await act(async () => t.mock.timers.tick(5001));
  assert.equal(view.access.isPremium, false);
  assert.equal(view.access.checkingAccess, true);
  assert.equal(view.access.account, undefined);
  await act(async () => resolveCheck({ premiumEnded: true }));
  assert.equal(view.access.checkingAccess, false);
  assert.equal(view.access.account.premiumEnded, true);
});

test('slow authentication preserves a valid offline lease but resume drops an elapsed one before refresh', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const until = Date.now() + 60_000;
  const user = { uid: 'first', getIdToken: async () => 'token' };
  const service = load('services/accountAccessService.js', {
    'react-native': { Platform: { OS: 'web' } },
    '../config/firebase': { app: { options: { projectId: 'planitflow-dev' } }, auth: { currentUser: user } },
    '../config/firebaseProjects.cjs': require('../src/config/firebaseProjects.cjs'),
  });
  const fetch = t.mock.method(global, 'fetch', async () =>
    Response.json({ publicId: 'ABCD-2345', premiumUntil: until }));
  const view = await mountAccountAccess(t, service);
  assert.equal(view.access.isPremium, true);

  let finishToken;
  user.getIdToken = () => new Promise(resolve => { finishToken = resolve; });
  await act(async () => view.access.retry());
  await act(async () => t.mock.timers.tick(15_000));
  assert.equal(view.access.failed, true);
  assert.equal(view.access.isPremium, true);
  assert.equal(view.cached, until);
  await act(async () => finishToken('late'));
  assert.equal(fetch.mock.callCount(), 1);

  await act(async () => view.changeState('background'));
  t.mock.timers.setTime(until + 1);
  await act(async () => view.changeState('active'));
  assert.equal(view.access.isPremium, false);
  await act(async () => finishToken('refreshed'));
  assert.equal(view.access.isPremium, false);
  assert.equal(fetch.mock.callCount(), 2);
});

test('HTTP access denial with a non-JSON response clears an offline lease', async t => {
  const user = { uid: 'first', getIdToken: async () => 'token' };
  const service = load('services/accountAccessService.js', {
    'react-native': { Platform: { OS: 'web' } },
    '../config/firebase': { app: { options: { projectId: 'planitflow-dev' } }, auth: { currentUser: user } },
    '../config/firebaseProjects.cjs': require('../src/config/firebaseProjects.cjs'),
  });
  let response = Response.json({ publicId: 'ABCD-2345', premiumUntil: 'lifetime' });
  t.mock.method(global, 'fetch', async () => response);
  const view = await mountAccountAccess(t, service);
  assert.equal(view.access.isPremium, true);
  assert.ok(view.cached);
  response = new Response('Unauthorized', { status: 401 });
  await act(async () => view.access.retry());
  assert.equal(view.access.failed, true);
  assert.equal(view.access.isPremium, false);
  assert.equal(view.cached, null);
});

test('a test subscription ending refreshes membership while the lifetime grant stays active', async t => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const lifetime = { premiumSandbox: true, premiumUntil: 'lifetime', manualPremiumUntil: 'lifetime' };
  const subscribed = { ...lifetime, subscriptionStore: 'planit_dev', subscriptionUntil: now + 3000 };
  const requestAccountAccess = t.mock.fn(async () => Date.now() < subscribed.subscriptionUntil ? subscribed : lifetime);
  const view = await mountAccountAccess(t, { requestAccountAccess });
  assert.equal(view.access.account, subscribed);
  await act(async () => t.mock.timers.tick(3000));
  assert.equal(requestAccountAccess.mock.callCount(), 2);
  assert.equal(view.access.account, lifetime);
  assert.equal(view.access.isPremium, true);
});

test('a failed renewal check keeps a newly verified grant, but an access denial clears it', async t => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  let status = 503;
  const view = await mountAccountAccess(t, {
    requestAccountAccess: async () => ({ billingAvailable: true, recheckSubscription: true, premiumUntil: now + 60000 }),
    requestPremiumAccess: async () => { throw Object.assign(new Error('unavailable'), { status }); },
  });
  assert.equal(view.access.isPremium, true);
  assert.equal(view.access.offlineUntil, now + 60000);
  status = 403;
  await act(async () => view.access.retry());
  assert.equal(view.access.isPremium, false);
  assert.equal(view.cached, null);
});

test('membership stays pending through an overlapping account refresh and waits for a fresh read', async t => {
  const initial = { premiumSandbox: true };
  let request = async () => initial;
  const view = await mountAccountAccess(t, { requestAccountAccess: () => request() });
  let finishOld;
  request = () => new Promise(resolve => { finishOld = resolve; });
  await act(async () => view.access.retry());
  let finishNew;
  request = () => new Promise(resolve => { finishNew = resolve; });
  await act(async () => view.access.refreshMembership());
  assert.equal(view.access.checkingAccess, true);
  await act(async () => finishOld({ ...initial }));
  assert.equal(view.access.account, initial);
  assert.equal(view.access.checkingAccess, true);
  const until = Date.now() + 60000;
  await act(async () => finishNew({ ...initial, premiumUntil: until }));
  assert.equal(view.access.checkingAccess, false);
  assert.equal(view.access.isPremium, true);
});

test('confirmed Dev expiry discards the simulated lease before refresh and keeps only verified manual access', async t => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const monthly = { premiumSandbox: true, subscriptionStore: 'planit_dev', premiumUntil: now + 86_400_000 };
  let request = async () => monthly;
  const view = await mountAccountAccess(t, { requestAccountAccess: () => request() });
  assert.equal(view.access.isPremium, true);
  let oldResponse;
  request = () => new Promise(resolve => { oldResponse = resolve; });
  await act(async () => view.access.retry());
  let fail;
  request = () => new Promise((_, reject) => { fail = reject; });
  await act(async () => view.access.refreshMembership(true));
  assert.equal(view.access.isPremium, false);
  assert.equal(view.access.checkingAccess, true);
  assert.equal(view.cached, null);
  await act(async () => oldResponse(monthly));
  await act(async () => fail(new Error('offline')));
  assert.equal(view.access.failed, true);
  assert.equal(view.access.isPremium, false);
  assert.equal(view.access.checkingAccess, false);

  for (const manual of [now + 60_000, 'lifetime']) {
    request = async () => ({ ...monthly, manualPremiumUntil: manual });
    await act(async () => view.access.retry());
    request = async () => { throw new Error('offline'); };
    await act(async () => view.access.refreshMembership(true));
    assert.equal(view.access.failed, true);
    assert.equal(view.access.isPremium, true);
    assert.equal(view.cached, manual === 'lifetime' ? now + 86_400_000 : manual);
  }
  request = async () => { throw Object.assign(new Error('denied'), { status: 403 }); };
  await act(async () => view.access.retry());
  assert.equal(view.access.isPremium, false);
  assert.equal(view.cached, null);
});

test('ads stay off during verification and in Premium, even after the free SDK initialized', async t => {
  let status = { loading: true };
  let canShow;
  let initializations = 0;
  const ads = load('context/AdsContext.native.jsx', {
    '../pages/Settings/AccountAccessContext': { useAccountAccess: () => status },
    '../utils/adInit/adInit': { initAds: async () => {
      initializations++;
      return { canRequestAds: true, initialized: true };
    } },
  });
  function Probe() {
    canShow = ads.useAds().canShowAds;
    return null;
  }
  const render = () => React.createElement(ads.AdsProvider, null, React.createElement(Probe));
  let tree;
  await act(async () => { tree = create(render()); });
  t.after(() => act(async () => tree.unmount()));
  status = { isPremium: true };
  await act(async () => tree.update(render()));
  assert.equal(initializations, 0);
  assert.equal(canShow, false);
  status = { isPremium: false };
  await act(async () => tree.update(render()));
  assert.equal(canShow, true);
  status = { isPremium: true };
  await act(async () => tree.update(render()));
  assert.equal(canShow, false);
  assert.equal(initializations, 1);
});

test('the Dev simulator cannot submit store actions or run against another project', async t => {
  const saved = process.env.EXPO_PUBLIC_PREMIUM_SANDBOX;
  t.after(() => {
    if (saved === undefined) delete process.env.EXPO_PUBLIC_PREMIUM_SANDBOX;
    else process.env.EXPO_PUBLIC_PREMIUM_SANDBOX = saved;
  });
  const user = { uid: 'test', getIdToken: async () => 'fixture' };
  const service = projectId => load('services/accountAccessService.js', {
    'react-native': { Platform: { OS: 'web' } },
    '../config/firebase': { app: { options: { projectId } }, auth: { currentUser: user } },
    '../config/firebaseProjects.cjs': require('../src/config/firebaseProjects.cjs'),
  });
  const calls = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(url, 'https://europe-west1-planitflow-dev.cloudfunctions.net/premiumAccess');
    calls.push(JSON.parse(options.body));
    return Response.json({ ok: true });
  });
  process.env.EXPO_PUBLIC_PREMIUM_SANDBOX = 'true';
  const dev = service('planitflow-dev');
  assert.equal(dev.premiumSandboxEnabled, true);
  await dev.requestPremiumAccess('test', 'trial');
  await dev.requestPremiumAccess('test', 'claimPlan', 'test-id');
  await dev.requestPremiumAccess('test', 'devBuy');
  await dev.requestPremiumAccess('test', 'reserveOrbitWelcome', 'welcome-id');
  await dev.requestPremiumAccess('test', 'confirmOrbitWelcome', 'receipt');
  for (const action of ['prepare', 'sync']) {
    await assert.rejects(dev.requestPremiumAccess('test', action), /store_unavailable/);
  }
  await assert.rejects(service('planit-hub').requestPremiumAccess('test', 'devBuy'), /store_unavailable/);
  process.env.EXPO_PUBLIC_PREMIUM_SANDBOX = 'false';
  await assert.rejects(service('planitflow-dev').requestPremiumAccess('test', 'devReset'), /store_unavailable/);
  assert.deepEqual(calls, [{ action: 'trial' }, { action: 'claimPlan', id: 'test-id' }, { action: 'devBuy' },
    { action: 'reserveOrbitWelcome', id: 'welcome-id' }, { action: 'confirmOrbitWelcome', id: 'receipt' }]);
});

test('an installed iOS client can start selling and restore with a server key without a build-time key', async t => {
  const previous = process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY;
  delete process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY;
  t.after(() => { if (previous !== undefined) process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY = previous; });
  const productId = 'com.artomk.planit.premium.monthly';
  const prepared = { billingId: 'private', storeProducts: {} };
  const product = { identifier: productId, priceString: '₴79', price: 79, currencyCode: 'UAH',
    productCategory: 'SUBSCRIPTION', productType: 'AUTO_RENEWABLE_SUBSCRIPTION', subscriptionPeriod: 'P1M' };
  const sdk = {
    isConfigured: async () => !!sdk.configure.mock.callCount(),
    configure: t.mock.fn(),
    getAppUserID: async () => prepared.billingId,
    getOfferings: async () => ({ current: { monthly: { product } } }),
    purchasePackage: t.mock.fn(async () => {}),
    restorePurchases: t.mock.fn(async () => {}),
  };
  const store = load('services/premiumStore.native.js', {
    'react-native': { Platform: { OS: 'ios' }, NativeModules: { RNPurchases: {} } },
    expo: { isRunningInExpoGo: () => false, requireOptionalNativeModule: () => ({ enabled: false }) },
    '../config/firebase': { auth: { currentUser: { uid: 'owner' } } },
    'react-native-purchases': { default: sdk },
    './accountAccessService': { platformStore: 'app_store', requestPremiumAccess: async (uid, action) => {
      if (action === 'prepare') return prepared;
      if (action === 'checkoutNative') return { billingId: prepared.billingId, productId, checkoutId: 'checkout' };
      assert.equal(action, 'sync');
      return { active: true };
    } },
  });
  assert.equal(store.storeAvailable, true);
  assert.equal(store.appleTest, null);
  await assert.rejects(store.monthlyOffer('owner'), /store_unavailable/);
  prepared.storeProducts.app_store = productId;
  for (const key of [undefined, 'sk_privatekey', 'goog_androidkey', 'appl_', ['appl_publictestkey']]) {
    prepared.iosPublicKey = key;
    await assert.rejects(store.monthlyOffer('owner'), /store_unavailable/);
  }
  assert.equal(sdk.configure.mock.callCount(), 0);
  prepared.iosPublicKey = 'appl_publictestkey';
  const offer = await store.monthlyOffer('owner');
  assert.equal(offer.price, '₴79');
  assert.deepEqual(sdk.configure.mock.calls[0].arguments, [{
    apiKey: prepared.iosPublicKey, appUserID: 'private', automaticDeviceIdentifierCollectionEnabled: false,
  }]);
  prepared.iosPublicKey = 'appl_otherproject';
  await assert.rejects(store.completePurchase('owner', offer), /store_unavailable/);
  assert.equal(sdk.purchasePackage.mock.callCount(), 0);
  prepared.iosPublicKey = 'appl_publictestkey';
  assert.equal(await store.completePurchase('owner', offer), 'active');
  prepared.storeProducts.app_store = null;
  await assert.rejects(store.completePurchase('owner', offer), /offer_changed/);
  assert.equal(sdk.purchasePackage.mock.callCount(), 1);
  assert.equal(await store.completePurchase('owner', null), 'active');
  assert.equal(sdk.restorePurchases.mock.callCount(), 1);
  assert.equal(sdk.configure.mock.callCount(), 1);
});

test('native offers require the monthly package, the right account and server confirmation', async t => {
  const saved = process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY;
  process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY = 'appl_publictestkey';
  t.after(() => {
    if (saved === undefined) delete process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY;
    else process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY = saved;
  });
  const auth = { currentUser: { uid: 'first' } };
  const item = { product: { priceString: '₴79', price: 79, currencyCode: 'UAH', identifier: 'monthly', productCategory: 'SUBSCRIPTION',
    productType: 'AUTO_RENEWABLE_SUBSCRIPTION', subscriptionPeriod: 'P1Y' } };
  let customer;
  let error;
  let purchases = 0;
  let restores = 0;
  let active = false;
  const sdk = {
    PURCHASES_ERROR_CODE: { PURCHASE_CANCELLED_ERROR: 'cancel', PAYMENT_PENDING_ERROR: 'pending' },
    DEVICE_IDENTIFIER_COLLECTION_MODE: { MANUAL_ONLY: 'manual' },
    isConfigured: async () => !!customer,
    configure: options => {
      assert.equal(options.deviceIdentifierCollectionMode, 'manual');
      assert.equal(options.apiKey, 'appl_publictestkey');
      customer = options.appUserID;
    },
    logIn: async id => { customer = id; },
    getAppUserID: async () => customer,
    getOfferings: async () => ({ current: { monthly: item } }),
    restorePurchases: async () => { restores++; },
    purchasePackage: async pkg => {
      assert.equal(pkg, item);
      if (error) throw { code: error };
      purchases++;
    },
  };
  const mocks = {
    'react-native': { Platform: { OS: 'ios' }, NativeModules: { RNPurchases: {} } },
    expo: { isRunningInExpoGo: () => false, requireOptionalNativeModule: () => null },
    '../config/firebase': { auth },
    './accountAccessService': { platformStore: 'app_store', requestPremiumAccess: async (uid, action, id) => {
      const billingId = 'private-' + uid;
      if (action === 'prepare') return { billingId, storeProducts: { app_store: 'monthly' } };
      if (action === 'checkoutNative') {
        assert.equal(id, 'app_store');
        return { billingId, productId: 'monthly', checkoutId: 'reservation' };
      }
      if (action === 'closeNative') assert.equal(id, 'reservation');
      return { active };
    } },
    'react-native-purchases': { default: sdk },
  };
  const store = load('services/premiumStore.native.js', mocks);
  assert.equal(store.storeAvailable, true);
  const simulation = load('services/premiumStore.native.js', {
    ...mocks, './accountAccessService': { premiumSandboxEnabled: true },
  });
  assert.equal(simulation.storeAvailable, false);
  await assert.rejects(simulation.monthlyOffer('first'), /store_unavailable/);
  await assert.rejects(store.monthlyOffer('first'), /store_unavailable/);
  item.product.subscriptionPeriod = 'P1M';
  item.product.introPrice = { price: 0 };
  await assert.rejects(store.monthlyOffer('first'), /store_unavailable/);
  item.product.introPrice = null;
  item.product.installmentsInfo = { commitmentPaymentsCount: 12 };
  await assert.rejects(store.monthlyOffer('first'), /store_unavailable/);
  item.product.installmentsInfo = null;
  const offer = await store.monthlyOffer('first');
  assert.equal(offer.price, '₴79');
  assert.equal(customer, 'private-first');
  item.product.priceString = '₴89';
  await assert.rejects(store.completePurchase('first', offer), /offer_changed/);
  item.product.priceString = '₴79';
  item.product.currencyCode = 'USD';
  await assert.rejects(store.completePurchase('first', offer), /offer_changed/);
  item.product.currencyCode = 'UAH';
  error = 'cancel';
  assert.equal(await store.completePurchase('first', offer), 'cancelled');
  error = 'pending';
  assert.equal(await store.completePurchase('first', offer), 'pending');
  error = null;
  assert.equal(await store.completePurchase('first', offer), 'pending');
  assert.equal(await store.completePurchase('first', null), 'not_found');
  active = true;
  assert.equal(await store.completePurchase('first', null), 'active');
  assert.equal(restores, 2);
  auth.currentUser = { uid: 'second' };
  await assert.rejects(store.completePurchase('first', offer), /account_changed/);
  await assert.rejects(store.completePurchase('second', offer), /account_changed/);
  assert.equal(customer, 'private-second');
  assert.equal(purchases, 1);
  const second = await store.monthlyOffer('second');
  active = false;
  const firstPress = store.completePurchase('second', second);
  const repeatedPress = store.completePurchase('second', second);
  await assert.rejects(store.completePurchase('first', offer), /store_busy/);
  assert.deepEqual(await Promise.all([firstPress, repeatedPress]), ['pending', 'pending']);
  assert.equal(purchases, 2);
  assert.equal(await store.completePurchase('second', null), 'not_found');
  active = 'false';
  await assert.rejects(store.completePurchase('second', null), /store_unavailable/);
  customer = null;
  delete sdk.DEVICE_IDENTIFIER_COLLECTION_MODE;
  sdk.configure = options => {
    assert.equal(options.automaticDeviceIdentifierCollectionEnabled, false);
    assert.equal(options.deviceIdentifierCollectionMode, undefined);
    customer = options.appUserID;
  };
  assert.deepEqual(await store.monthlyOffer('second'), second);
  delete mocks['react-native'].NativeModules.RNPurchases;
  assert.equal(load('services/premiumStore.native.js', mocks).storeAvailable, false);
  const web = load('services/premiumStore.web.js', {
    '../config/firebase': { auth }, './accountAccessService': { premiumSandboxEnabled: true },
  });
  assert.equal(web.storeAvailable, false);
});

// Keep every curve readable, so tests can look at any phase of a loop.
function ambientEngine() {
  const timelines = [];
  return {
    timelines,
    motion: {
      AmbientView: ({ style, children, ...props }) =>
        React.createElement('Ambient', { ...props, style: Object.assign({}, ...[style].flat()) }, children),
      createAmbientClocks(durations, running) {
        const timeline = { durations, running };
        timelines.push(timeline);
        return {
          clocks: Object.fromEntries(Object.entries(durations).map(([name, duration]) => (
            [name, { interpolate: ranges => ({ ...ranges, duration }) }]
          ))),
          update: state => { timeline.running = state === 'active'; },
        };
      },
    },
  };
}

function valueAt(curve, phase) {
  if (typeof curve !== 'object') return curve;
  const { inputRange, outputRange } = curve;
  const next = Math.max(1, inputRange.findIndex(input => input >= phase));
  const [from, to] = [next - 1, next].map(index => parseFloat(outputRange[index]));
  return from + (to - from) * (phase - inputRange[next - 1]) / (inputRange[next] - inputRange[next - 1]);
}

const poseAt = ({ opacity = 1, transform = [] }, phase) => Object.fromEntries(
  Object.entries(Object.assign({ opacity }, ...transform)).map(([property, curve]) => [property, valueAt(curve, phase)]),
);

function readOrbitImages(source) {
  const filename = path.resolve(__dirname, '../src', source);
  const code = fs.readFileSync(filename, 'utf8');
  return Object.fromEntries([...code.matchAll(/'([^']+)': require\('([^']+)'\)/g)]
    .map(([, name, file]) => [name, path.resolve(path.dirname(filename), file)]));
}
const orbitArt = readOrbitImages('pages/Settings/components/Premium/orbitArtImages.js');
const orbitBackdrops = readOrbitImages('config/orbitBackdrops.js');

async function mountPremiumScreen(t, access, services = {}, platform = 'android', user = { uid: 'owner' }, flags = {}) {
  const calls = [];
  const navigation = { navigate: (...args) => calls.push(args), getParent: () => navigation };
  const retry = () => calls.push('refresh');
  const reanimated = {
    View: 'AnimatedView',
    useAnimatedStyle: fn => fn(),
    createAnimatedComponent: Component => ({ animatedProps, children }) =>
      React.createElement(Component, animatedProps(), children),
    useAnimatedProps: fn => fn,
    useDerivedValue: fn => ({ get value() { return fn(); } }),
    useAnimatedRef: () => React.useRef(null),
    useSharedValue: value => React.useRef({ value }).current,
    useScrollOffset: () => flags.offset ?? { value: 0 },
    useAnimatedReaction: (prepare, react) => { flags.updateFlight?.(prepare, react); },
    withTiming: (to, options) => ({ to, ...options }),
    withRepeat: (animation, repeat) => ({ ...animation, repeat }),
    cancelAnimation: () => {},
    Easing: { linear: x => x, bezier: (...points) => points },
  };
  const engine = ambientEngine();
  const shared = {
    'react-native-reanimated': reanimated,
    'react-native-worklets': { scheduleOnRN: (fn, ...args) => fn(...args) },
    '@react-navigation/native': { useIsFocused: () => flags.focused ?? true },
    'react-native': {
      View: 'View', Text: 'Text', Image: 'Image', Pressable: 'Pressable',
      Animated: {
        View: 'Marker', ScrollView: 'Scroll', Value: class { setValue() {} interpolate() { return this; } },
        event: (_, { listener }) => listener,
      },
      useWindowDimensions: () => ({ width: 390, height: 844 }),
      Platform: { OS: platform }, StyleSheet: { create: value => value },
      Linking: { openURL: async url => calls.push(url) },
      AppState: { get currentState() { return flags.appState ?? 'active'; }, addEventListener: () => ({ remove() {} }) },
    },
    'phosphor-react-native': { ArrowRight: 'Arrow', LockSimple: 'Lock', Check: 'Check' },
    'expo-linear-gradient': { LinearGradient: 'Gradient' },
    '../../../../config/uiTokens': { TYPE: { caption: { lineHeight: 18 } }, CONTROL_HEIGHT: { lg: 52 }, RADIUS: {}, SPACE: { sm: 8, md: 12, lg: 16, xxl: 32 } },
    '../../../../utils/i18n': flags.i18n ?? { getLocale: () => 'uk-UA', t: (key, _, params) => params?.price || key },
  };
  shared['./ambientMotion'] = shared['../../ambientMotion'] = engine.motion;
  shared['./useAmbientClocks'] = shared['../../useAmbientClocks'] = load('pages/Settings/useAmbientClocks.js', shared);
  const svg = { __esModule: true, default: 'Svg', G: 'G', Circle: 'Circle', Ellipse: 'Ellipse', Rect: 'Rect',
    Path: 'Path', Defs: 'Defs', LinearGradient: 'SvgGradient', Stop: 'Stop' };
  const artwork = { ...shared, 'react-native-svg': svg,
    '../../../../components/ui/blymShape': load('components/ui/blymShape.js', {}) };
  artwork['./OrbitVectorMotion'] = load('pages/Settings/components/Premium/OrbitVectorMotion.jsx', artwork);
  const illustrations = load('pages/Settings/components/Premium/OrbitIllustrations.jsx', artwork);
  Object.assign(artwork, {
    'expo-image': { Image: 'Image' },
    './OrbitIllustrations': illustrations,
    './orbitArtImages': { orbitArt },
    '../../../../config/orbitBackdrops': { orbitBackdrops },
    '../../../../config/themes': load('config/themes.js', {}),
  });
  artwork['../../../../components/ThemeLandscapeArt'] = load('components/ThemeLandscapeArt.jsx', artwork);
  artwork['./OrbitBackdrops'] = load('pages/Settings/components/Premium/OrbitBackdrops.jsx', artwork);
  artwork['./OrbitScenes'] = load('pages/Settings/components/Premium/OrbitScenes.jsx', artwork);
  const { orbitScenes } = artwork['./OrbitScenes'];
  const art = load(`pages/Settings/components/Premium/OrbitArt.${platform === 'web' ? 'web' : 'native'}.jsx`, artwork);
  const flightModule = load('pages/Settings/components/Premium/OrbitFlight.jsx', artwork);
  const previews = load('pages/Settings/components/Premium/OrbitPreviews.jsx', {
    ...shared,
    '../../../../config/motion': load('config/motion.js', {}),
    './OrbitArt': art,
    './OrbitBackdrops': artwork['./OrbitBackdrops'],
    '../../../../components/ClassPicture': { __esModule: true, default: 'ClassPicture', ClassPictureBackground: 'PictureBackground' },
    '../../../../components/ui/SelectionButton': 'Selection',
    '../../../../config/classPictures': require('../src/config/classPictures.js'),
    '../../../../config/themes': artwork['../../../../config/themes'],
  });
  const showcase = load('pages/Settings/components/Premium/OrbitShowcase.jsx', {
    ...shared,
    '../../useBannerAnimation': load('pages/Settings/useBannerAnimation.js', shared),
    './OrbitArt': art,
    './OrbitFlight': flightModule,
    './OrbitPreviews': previews,
    '../../../../components/ui/PaginationDots': load('components/ui/PaginationDots.jsx', {
      ...shared, '../../config/uiTokens': load('config/uiTokens.js', {}),
    }),
    '../../../../config/scheduleRecognition': { cloudRecognitionEnabled: flags.scans ?? true },
    '../../../../services/appIconService': platform === 'web' ? require('../src/services/appIconService.web.js')
      : { supportsAppIcons: flags.icons ?? true },
    '../../../../services/taskAssistantService': { taskAssistantEnabled: flags.assistant ?? true },
    '../../../../components/modals/ImportScheduleModal': { default: 'ImportModal' },
    './OrbitIllustrations': illustrations,
    '../../../../components/ui/BrandIcons': load('components/ui/BrandIcons.jsx', { 'react-native-svg': svg }),
  });
  const Screen = load('pages/Settings/components/Premium/PremiumScreen.jsx', {
    './OrbitRefundSheet': 'RefundSheet',
    '../../../../context/AppDialogContext': { useAppDialog: () => ({ alert: alert => calls.push(alert) }) },
    '../../../../utils/legalDocumentLinks': { getLegalDocumentBrowserUrl: (type, lang) => `https://planitflow.com/${lang}/wiki/${type}` },
    './OrbitWelcome': flags.welcome,
    ...shared,
    './OrbitIllustrations': illustrations,
    './OrbitShowcase': showcase,
    '../../../../hooks/useReducedMotionPreference': () => flags.reduceMotion ?? true,
    '../../../../components/ui/AppButton': 'Button',
    '../../../../components/ui/MorphingLoader': 'Loader',
    '../../../../components/ui/SettingsKit/SettingsGroup': 'Group',
    '../../../../components/ui/SettingsKit/SettingsRow': 'Row',
    '../../../../context/ScheduleProvider': { useScheduleData: () => ({
      user, schedule: { id: 'current' }, lang: flags.lang ?? 'uk',
    }) },
    '../../../../hooks/useAppTheme': () => ({ colors: {} }),
    '../../../../hooks/useGuestSignIn': () => () => calls.push('signIn'),
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 47 }) },
    '../../../../config/layoutMetrics': load('config/layoutMetrics.js', {}),
    '../../../../layouts/SettingsPresentationContext': { useSettingsPresentation: () => ({ embedded: !!flags.embedded }) },
    '../../../../layouts/SettingsScreenLayout': ({ coverHeader, children, ...props }) =>
      React.createElement('Layout', props, coverHeader?.title, children),
    '../../../../services/accountAccessService': {
      ...load('services/accountAccessService.js', {
        'react-native': shared['react-native'],
        '../config/firebase': { app: { options: { projectId: 'planit-hub' } } },
        '../config/firebaseProjects.cjs': require('../src/config/firebaseProjects.cjs'),
      }),
      requestPremiumAccess: async (...args) => calls.push(args), ...services },
    '../../../../services/premiumStore': {
      storeAvailable: true, appleTest: services.appleTest,
      monthlyOffer: flags.monthlyOffer ?? (async () => ({ price: '₴79' })),
      completePurchase: async (uid, offer) => { calls.push([uid, offer]); return 'pending'; },
    },
    '../../AccountAccessContext': { useAccountAccess: () => {
      const current = access();
      const [checkingAccount, setCheckingAccount] = React.useState(null);
      return {
        ...current, checkingAccess: !!current.account && current.account === checkingAccount,
        retry,
        refreshMembership: React.useCallback(expired => {
          setCheckingAccount(current.account);
          calls.push(expired ? 'expire and refresh' : 'refresh');
        }, [current.account]),
      };
    } },
    './PremiumDetails': { PlanComparison: 'Comparison', PremiumDetails: 'Details', PremiumUsage: 'Usage', PremiumDemo: 'Demo' },
  }).default;
  let tree;
  const render = () => React.createElement(Screen, { navigation });
  await act(async () => {
    tree = create(render(), {
      createNodeMock: node => {
        if (node.type === 'Scroll') return { scrollTo: options => flags.onScrollTo?.(options) };
        if (node.props.collapsable === false) return { measureInWindow: flags.measure ?? (() => {}) };
        return node.props.onLayout && flags.paneWidth ? { offsetWidth: flags.paneWidth } : null;
      },
    });
  });
  t.after(() => act(async () => tree.unmount()));
  const resize = width => act(async () => {
    tree.root.findByType('Layout').find(node => node.type === 'View' && !!node.props.onLayout).props.onLayout({ nativeEvent: { layout: { width } } });
  });
  if (!flags.paneWidth) await resize(358);
  const buttons = () => tree.root.findAllByType('Button').map(button => button.props);
  const button = label => buttons().find(props => props.label === label);
  const flight = () => tree.root.findByType(flightModule.default.type);
  // The poster draws nothing until it knows its size.
  const layoutFlight = layout => act(async () => flight().findAllByType('View')[0].props.onLayout({ nativeEvent: { layout } }));
  const fills = () => engine.timelines.filter(({ durations }) => durations.fill)
    .map(({ durations, running }) => ({ duration: Math.round(durations.fill * .9), running }));
  const flightClock = () => engine.timelines.find(({ durations }) => durations.flight);
  return { calls, tree, render, buttons, button, resize, illustrations, orbitScenes, flight, layoutFlight, fills, flightClock };
}

test('only an enabled TestFlight module can verify a sandbox payment without touching production access', async () => {
  const auth = { currentUser: { uid: 'owner' } };
  let finish;
  const native = {
    enabled: false, monthlyPrice: async () => '₴79',
    testPurchase: price => new Promise(resolve => { assert.equal(price, '₴79'); finish = resolve; }),
  };
  const loadStore = () => load('services/premiumStore.native.js', {
    'react-native': { Platform: { OS: 'ios' }, NativeModules: {} },
    expo: { isRunningInExpoGo: () => false, requireOptionalNativeModule: name => {
      assert.equal(name, 'PlanItStoreTest');
      return native;
    } },
    '../config/firebase': { auth },
    './accountAccessService': { requestPremiumAccess: () => assert.fail('Production access changed') },
  });
  assert.equal(loadStore().appleTest, null);
  native.enabled = true;
  const { appleTest, storeAvailable } = loadStore();
  assert.equal(storeAvailable, false);
  assert.equal(await appleTest.price('owner'), '₴79');
  await assert.rejects(appleTest.price('other'), /account_changed/);
  const first = appleTest.purchase('owner', '₴79');
  await assert.rejects(appleTest.purchase('owner', '₴79'), /store_unavailable/);
  auth.currentUser = null;
  finish('verified');
  await assert.rejects(first, /account_changed/);
  auth.currentUser = { uid: 'owner' };
  const next = appleTest.purchase('owner', '₴79');
  finish('verified');
  assert.equal(await next, 'verified');
});

test('a refreshed iOS account switches from web-only to Apple checkout and then to restore only', async t => {
  let account = { webBillingAvailable: true };
  const { tree, button, render, calls } = await mountPremiumScreen(t, () => ({ account }), {}, 'ios');
  assert.equal(button('₴79'), undefined);
  assert.equal(button('premium.restore'), undefined);
  account = { ...account, billingAvailable: true, storeProducts: { app_store: 'monthly' } };
  await act(async () => tree.update(render()));
  assert.ok(button('₴79'));
  assert.ok(tree.root.findByProps({ children: 'premium.apple_renewal' }));
  const links = tree.root.findAllByType('Pressable').filter(node => node.props.accessibilityRole === 'link');
  links.forEach(node => node.props.onPress());
  assert.deepEqual(calls, [['LegalDocument', { documentType: 'terms' }], ['LegalDocument', { documentType: 'privacy' }], 'https://planitflow.com/uk/wiki/provider']);
  assert.ok(button('premium.restore'));
  account = { ...account, storeProducts: { app_store: null } };
  await act(async () => tree.update(render()));
  assert.equal(button('₴79'), undefined);
  assert.ok(button('premium.restore'));
});

test('TestFlight shows the Apple price, confirms the test separately and hides it on Android', async t => {
  const access = () => ({ account: { billingAvailable: false } });
  const appleTest = { price: async () => '₴79', purchase: async (uid, price) => {
    assert.equal(uid, 'owner');
    assert.equal(price, '₴79');
    return 'verified';
  } };
  const { tree, calls, button } = await mountPremiumScreen(t, access, { appleTest }, 'ios');
  await act(async () => button('₴79').onPress());
  assert.ok(tree.root.findByProps({ children: 'premium.apple_test_verified' }));
  assert.deepEqual(calls, []);
  assert.equal((await mountPremiumScreen(t, access, { appleTest })).button('₴79'), undefined);
});

test('TestFlight distinguishes an absent product from a failed price lookup and retries without purchasing', async t => {
  let lookups = 0;
  const appleTest = {
    price: async () => {
      if (++lookups === 1) return null;
      if (lookups === 2) throw new Error('store_offline');
      return '₴79';
    },
    purchase: t.mock.fn(async () => 'unavailable'),
  };
  const { tree, button } = await mountPremiumScreen(t, () => ({ account: { billingAvailable: false } }), { appleTest }, 'ios');
  for (const status of ['no_offer', 'price_error']) {
    assert.ok(tree.root.findByProps({ children: 'premium.apple_test_' + status }));
    assert.equal(button('₴79'), undefined);
    await act(async () => button('common.retry').onPress());
  }
  assert.equal(appleTest.purchase.mock.callCount(), 0);
  await act(async () => button('₴79').onPress());
  assert.ok(tree.root.findByProps({ children: 'premium.apple_test_unavailable' }));
  assert.equal(appleTest.purchase.mock.callCount(), 1);
});

test('Orbit offers guest sign-in, groups benefits in mobile carousels and retains the theme on resize', async t => {
  const scrolls = [];
  const { tree, buttons, calls, resize, illustrations } = await mountPremiumScreen(t, () => ({}), {}, 'web', null,
    { onScrollTo: options => scrolls.push(options) });
  assert.ok(tree.root.findByProps({ children: 'premium.trial_account' }));
  assert.deepEqual(buttons().map(item => item.label), ['premium.sign_in', 'premium.back_to_offer']);
  tree.root.findByType('Layout').props.scrollRef.current = { scrollTo: options => calls.push(options) };
  buttons()[1].onPress();
  assert.deepEqual(calls.splice(0), [{ y: 0, animated: false }]);
  buttons()[0].onPress();
  assert.deepEqual(calls.splice(0), ['signIn']);
  assert.ok(tree.root.findByProps({ label: 'premium.themes' }));
  assert.equal(tree.root.findAllByProps({ accessibilityLabel: 'premium.catalog' }).length, 0);
  assert.equal(tree.root.findByType('Layout').props.wideContent, true);
  const { orbitThemes, winterThemes } = load('config/themes.js', {});
  for (const id of Object.keys(winterThemes)) {
    assert.ok(orbitBackdrops[id]);
    assert.equal(orbitArt['theme-' + id], undefined);
  }
  const card = label => tree.root.findByProps({ label });
  const groups = [
    ['weekly_planner.title', 'study.focus', 'study.report'],
    ['premium.storage', 'premium.assistant_title', 'premium.scan_title'],
    ['premium.themes', 'premium.compare_pictures'],
  ];
  const checkBenefits = mobile => {
    const rows = tree.root.findAllByType('Scroll');
    assert.equal(rows.length, mobile ? 3 : 0);
    for (const [i, labels] of groups.entries()) {
      const row = card(labels[0]).parent.parent;
      if (mobile) {
        assert.equal(row, rows[i]);
        assert.equal(row.props.horizontal, true);
        const cardWidth = Math.round(358 * 0.89);
        const content = Object.assign({}, ...row.props.contentContainerStyle);
        assert.equal(row.props.snapToInterval, cardWidth + 12);
        assert.equal(row.props.style.marginHorizontal, -16);
        assert.equal(row.props.style.scrollPaddingLeft, 16);
        assert.equal(content.paddingLeft, 16);
        const viewport = 358 + 2 * 16;
        const track = content.paddingLeft + cardWidth * labels.length + content.gap * (labels.length - 1) + content.paddingRight;
        assert.equal(track - viewport, row.props.snapToInterval * (labels.length - 1));
      } else {
        assert.equal(row.props.style.flexDirection, 'row');
      }
      assert.deepEqual(row.children.map(item => item.children[0].props.label), labels);
      const layers = { 'premium.themes': 2, 'premium.compare_pictures': 3 };
      for (const label of labels) assert.equal(card(label).findAllByType('Svg').length, layers[label] ?? 1);
    }
    assert.deepEqual(card('premium.themes').findAllByType('Selection').map(node => node.props.accessibilityLabel),
      Object.keys(orbitThemes).map(id => 'premium.' + id));
    assert.equal(typeof card('study.focus').props.onPress, 'function');
    assert.equal(tree.root.findAllByProps({ label: 'premium.exclusive_app_icons' }).length, 0);
  };
  assert.equal(tree.root.findByProps({ accessibilityLabel: 'premium.title' }).findAllByType('Path').length, 3);
  checkBenefits(true);
  const sky = () => tree.root.findByType(illustrations.OrbitSky).findByType('SvgGradient').parent.parent;
  assert.equal(sky().props.preserveAspectRatio, 'none');
  const hero = () => sky().parent.parent.parent;
  const compact = hero().parent.props.style;
  assert.equal(compact.marginHorizontal, -16);
  assert.equal(compact.backgroundColor, undefined);
  const extension = () => tree.root.findAllByType('View').map(node => Object.assign({}, ...[node.props.style].flat()))
    .find(style => style.bottom === '100%');
  assert.deepEqual(extension(), {
    position: 'absolute', bottom: '100%', left: 0, right: 0, height: 844,
    backgroundColor: sky().findAllByType('Stop')[0].props.stopColor,
  });
  assert.equal(sky().findAllByType('Path').length, 3);
  const heroStyle = Object.assign({}, ...hero().props.style);
  assert.equal(heroStyle.paddingTop, 107);
  assert.equal(heroStyle.width, '100%');
  assert.equal(heroStyle.borderRadius, undefined);
  assert.equal(heroStyle.backgroundColor, undefined);
  const row = tree.root.findAllByType('Scroll')[0];
  await act(async () => row.props.onScroll({ nativeEvent: { contentOffset: { x: row.props.snapToInterval } } }));
  const dots = () => tree.root.findAllByType('Pressable').filter(node => node.props.accessibilityState?.selected != null);
  assert.deepEqual(dots().map(node => node.props.accessibilityLabel), groups.flat());
  assert.equal(dots()[1].props.accessibilityState.selected, true);
  await act(async () => dots()[2].props.onPress());
  assert.equal(dots()[2].props.accessibilityState.selected, true);
  assert.deepEqual(scrolls.at(-1), { x: row.props.snapToInterval * 2, animated: false });
  await resize(780);
  assert.equal(dots().length, 0);
  assert.equal(hero().props.style.paddingTop, undefined);
  assert.equal(extension(), undefined);
  checkBenefits(false);
  const swatch = (id = 'sakura') => tree.root.findByProps({ accessibilityLabel: 'premium.' + id });
  const checkPalette = id => {
    const { accent, surface } = orbitThemes[id];
    const preview = card('premium.themes');
    assert.ok(preview.findAllByType('Path').some(path => path.props.fill === accent));
    assert.ok(preview.findAllByType('View').some(view =>
      [view.props.style].flat().some(style => style?.backgroundColor === surface.backgroundColor2)));
  };
  assert.equal(swatch().props.accessibilityState.checked, false);
  assert.equal(swatch().props['aria-checked'], false);
  checkPalette('midnight');
  const backgrounds = new Set();
  const scenes = new Set();
  for (const id of ['midnight', 'dusk', 'pine', 'lagoon', 'linen', 'sakura']) {
    await act(async () => swatch(id).props.onPress());
    assert.equal(swatch(id).props.accessibilityState.checked, true);
    assert.equal(swatch(id).props['aria-checked'], true);
    checkPalette(id);
    const preview = card('premium.themes').findByProps({ palette: true });
    backgrounds.add(preview.findByType('Gradient').props.colors.join());
    scenes.add(preview.findByProps({ preserveAspectRatio: 'xMidYMax meet' }).children[0].type);
  }
  assert.equal(backgrounds.size, 6);
  assert.equal(scenes.size, 6);
  assert.deepEqual(calls, []);
  tree.root.findByProps({ label: 'premium.themes' }).props.onPress();
  assert.deepEqual(calls.splice(0), [['Theme', { preset: 'sakura' }]]);
  await resize(358);
  assert.equal(swatch().props.accessibilityState.checked, true);
  assert.equal(dots()[2].props.accessibilityState.selected, true);
  checkPalette('sakura');
  checkBenefits(true);
  tree.root.findByProps({ label: 'weekly_planner.title' }).props.onPress();
  assert.deepEqual(calls, [['WeeklyPlanner']]);
});

test('Orbit links to the assistant and opens the schedule scanner directly', async t => {
  const { tree, calls } = await mountPremiumScreen(t, () => ({ isPremium: true }));
  tree.root.findByProps({ label: 'premium.assistant_title' }).props.onPress();
  assert.deepEqual(calls, [['AssistantTab']]);
  await act(async () => tree.root.findByProps({ label: 'premium.scan_title' }).props.onPress());
  const modal = tree.root.findByType('ImportModal');
  assert.equal(modal.props.visible, true);
  assert.equal(modal.props.initialRecognition, true);
  await act(async () => modal.props.onClose());
  assert.equal(tree.root.findAllByType('ImportModal').length, 0);
});

test('Orbit hides unavailable previews and shows a single file card without pagination', async t => {
  const { tree } = await mountPremiumScreen(t, () => ({}), {}, 'ios', null,
    { icons: false, assistant: false, scans: false, embedded: true });
  for (const label of ['premium.exclusive_app_icons', 'premium.assistant_title', 'premium.scan_title']) {
    assert.equal(tree.root.findAllByProps({ label }).length, 0);
  }
  assert.ok(tree.root.findByProps({ label: 'premium.compare_pictures' }));
  assert.equal(tree.root.findAllByType('Scroll').length, 2);
  assert.equal(tree.root.findAllByType('Marker').length, 2);
  assert.ok(tree.root.findByProps({ label: 'premium.storage' }));
  assert.ok(tree.root.findByType('Details'));
  assert.ok(tree.root.findByProps({ accessibilityLabel: 'premium.title' }));
});

test('Plum looks at the chart with both eyes and reaches from the body in Orbit cards', async t => {
  const { tree, illustrations: art, orbitScenes } = await mountPremiumScreen(t, () => ({}), {}, 'web', null);
  for (const Card of [orbitScenes.report, orbitScenes.cloud, orbitScenes.scan, orbitScenes.assistant]) {
    const card = tree.root.findByType(Card);
    const plum = card.findByType(art.Plum);
    const pupils = plum.findByType(art.PlumPupils).findAllByType('Ellipse');
    assert.equal(pupils.length, 2);
    assert.equal(pupils[0].props.cy, pupils[1].props.cy);
    const body = plum.parent;
    const open = body.findAllByType(art.OpenPaw);
    assert.equal(open.length, Card === orbitScenes.report ? 1 : 0);
    assert.equal(body.findAllByType(art.Paw).length + open.length, 2);
    const arm = body.find(node => node.type === 'Path' && /^M-?32 24Q/.test(node.props.d));
    const [x, y] = arm.props.d.split(' ').slice(-2);
    assert.ok(body.findAllByType('G').some(group => group.props.transform?.startsWith(`translate(${x} ${y})`)));
  }
});

test('both Orbit posters show one planet, the reaching paw and the star, with the satellites on their orbit', async t => {
  const { tree, resize, illustrations, flight, layoutFlight } = await mountPremiumScreen(t, () => ({}), {}, 'web', null);
  async function checkPoster(layout) {
    await layoutFlight(layout);
    const stage = flight().find(node => node.type === 'View' && [node.props.style].flat().some(style => style?.transform));
    assert.deepEqual(Object.assign({}, ...stage.props.style).transform, [{ scaleX: -1 }]);
    assert.equal(stage.findByType(illustrations.Plum).props.mirrored, true);
    assert.equal(stage.findByProps({ d: 'M2 18L9 17Q8 26 2 18Z' }).props.transform, 'scale(-1 1)');
    for (const part of ['PlanetDisk', 'PlanetBand', 'PlanetFront', 'OrbitMoon', 'OpenPaw', 'Star']) {
      assert.equal(stage.findAllByType(illustrations[part]).length, 1, part);
    }
    const orbit = stage.find(node => node.type === 'G'
      && node.children.some(child => child.type === 'Ellipse') && node.children.some(child => child.type === 'Circle'));
    const { rx, ry } = orbit.findByType('Ellipse').props;
    const markers = orbit.findAllByType('Circle');
    assert.equal(markers.length, 2);
    for (const { props: { cx = 0, cy = 0 } } of markers) {
      assert.ok(Math.abs((cx / rx) ** 2 + (cy / ry) ** 2 - 1) < 1e-6);
    }
  }
  assert.equal(flight().findAllByType('Svg').length, 0, 'The poster waits for its size');
  await checkPoster({ width: 390, height: 186 });
  const compactOffer = tree.root.findByProps({ children: 'premium.pitch' }).parent;
  await resize(780);
  await checkPoster({ width: 437, height: 264 });
  assert.ok(flight().parent !== compactOffer, 'The wide poster must mount its own web layout observer');
});

test('an Android modal pauses the banner behind it until the app window regains focus', async t => {
  const listeners = new Map();
  const { useActiveScreen } = load('pages/Settings/useBannerAnimation.js', {
    'react-native': { Platform: { OS: 'android' }, AppState: {
      currentState: 'active',
      addEventListener(event, fn) {
        listeners.set(event, fn);
        return { remove: () => listeners.delete(event) };
      },
    } },
    '@react-navigation/native': { useIsFocused: () => true },
    'react-native-reanimated': {},
    'react-native-worklets': {},
    './useAmbientClocks': {},
  });
  function Banner() {
    return useActiveScreen() ? 'playing' : 'paused';
  }
  let tree;
  await act(async () => { tree = create(React.createElement(Banner)); });
  t.after(() => act(async () => tree.unmount()));
  assert.equal(tree.toJSON(), 'playing');
  await act(async () => listeners.get('blur')());
  assert.equal(tree.toJSON(), 'paused');
  await act(async () => listeners.get('focus')());
  assert.equal(tree.toJSON(), 'playing');
  await act(async () => listeners.get('change')('background'));
  await act(async () => listeners.get('focus')());
  assert.equal(tree.toJSON(), 'paused');
});

test('Orbit flight loops smoothly, pauses below the poster and respects reduced motion', async t => {
  const offset = { value: 0 };
  let update;
  let visible = null;
  const flags = {
    offset, reduceMotion: false,
    updateFlight(prepare, react) {
      update = () => act(async () => {
        const next = prepare();
        react(next, visible);
        visible = next;
      });
    },
  };
  const { tree, render, resize, illustrations, flight, layoutFlight, flightClock } =
    await mountPremiumScreen(t, () => ({}), {}, 'ios', null, flags);
  const poseOf = (part, phase) => {
    let node = flight().findByType(illustrations[part]);
    while (node.type !== 'Ambient') node = node.parent;
    return poseAt(node.props.style, phase);
  };
  assert.deepEqual(flightClock().durations, { flight: 9600 });
  // One design unit is one point here: 360 × 190 on a phone, 360 × 218 on a wide screen.
  for (const [width, height] of [[358, 190], [780, 218]]) {
    await resize(width);
    await layoutFlight({ width: 360, height });
    const curves = flight().findAllByType('Ambient').flatMap(({ props: { style: { opacity, transform = [] } } }) =>
      Object.entries(Object.assign({ opacity }, ...transform)).filter(([, curve]) => typeof curve === 'object'));
    assert.ok(curves.length > 40);
    for (const [property, { inputRange, outputRange, duration }] of curves) {
      assert.equal(duration, 9600);
      assert.equal(inputRange[0], 0);
      assert.equal(inputRange.at(-1), 1);
      assert.ok(inputRange.every((phase, i) => !i || phase > inputRange[i - 1]), property);
      const values = outputRange.map(parseFloat);
      assert.ok(values.every(Number.isFinite), property);
      assert.equal(values.at(-1), values[0], property + ' closes the loop');
    }

    for (const [phase, open] of [[0, 1], [.09, 0], [.17, 1], [.4, 0], [.435, 0], [.6, 1], [.83, 0]]) {
      assert.equal(poseOf('PlumPupils', phase).opacity, open);
      assert.equal(poseOf('ClosedEyes', phase).opacity, 1 - open);
    }
    assert.ok(poseOf('PlumPupils', .17).translateY < poseOf('PlumPupils', 0).translateY, 'Plum looks up as the meteor passes');
    assert.notEqual(poseOf('PlanetBand', .17).rotate, poseOf('PlanetBand', 0).rotate);
    assert.ok(Math.abs(poseOf('OrbitMoon', 0).translateX - poseOf('OrbitMoon', .125).translateX) > 30);
    for (let i = 0; i <= 96; i++) {
      const { translateX, translateY } = poseOf('OrbitMoon', Math.round(i / 96 * 1e4) / 1e4);
      assertMoonOnRing([1, 0, 0, 1, translateX / .98, translateY / .98]);
    }
    const meteors = flight().findAllByType('Ambient').map(node => poseAt(node.props.style, .17));
    assert.ok(meteors.some(({ opacity, translateX }) => opacity > .99 && Math.abs(translateX - 55) < 1e-6));
    const expression = phase => flight().findAllByType(illustrations.StarEyes).filter(node => {
      let view = node;
      while (view.type !== 'Ambient') view = view.parent;
      return poseAt(view.props.style, phase).opacity === 1;
    }).map(node => node.props.expression);
    for (const [phase, face] of [[0, 'open'], [.17, 'open'], [.21, 'joy'], [.5, 'open'], [.74, 'joy'], [1, 'open']]) {
      assert.deepEqual(expression(phase), [face], String(phase));
    }
  }

  flight().parent.props.onLayout({ nativeEvent: { layout: { y: 100, height: 200 } } });
  await update();
  assert.equal(flightClock().running, true);
  offset.value = 301;
  await update();
  assert.equal(flightClock().running, false);
  offset.value = 0;
  await update();
  assert.equal(flightClock().running, true);
  flags.reduceMotion = true;
  await act(async () => tree.update(render()));
  assert.equal(flightClock().running, false);
});

test('the bundled Orbit pictures follow the current vector scenes', () => {
  const script = path.resolve(__dirname, '../scripts/generate-orbit-art.cjs');
  assert.match(execFileSync(process.execPath, [script, '--check'], { encoding: 'utf8' }), /^Checked 17 Orbit scenes and 12 backdrops/);
});

test('the apps show a bundled picture for every Orbit scene instead of live vectors', async t => {
  for (const platform of ['ios', 'android']) {
    const { tree, orbitScenes, calls } = await mountPremiumScreen(t, () => ({}), {}, platform);
    const icons = tree.root.findByProps({ label: 'premium.exclusive_app_icons' });
    assert.equal(icons.props.desc, 'premium.app_icon_packs');
    assert.equal(icons.props.action, 'premium.preview_icons');
    icons.props.onPress();
    assert.deepEqual(calls, [['AppIcon']]);
    assert.deepEqual(Object.keys(orbitArt), Object.keys(orbitScenes));
    for (const file of Object.values({ ...orbitArt, ...orbitBackdrops })) {
      const density = file.replace('.png', '@3x.png');
      assert.ok(fs.existsSync(density), file);
    }
    const pictures = {
      'weekly_planner.title': ['plan'], 'study.focus': ['focus'], 'study.report': ['report'],
      'premium.storage': ['cloud'], 'premium.assistant_title': ['assistant'], 'premium.scan_title': ['scan'],
      'premium.exclusive_app_icons': ['icons'], 'premium.themes': ['theme-midnight'],
      'premium.compare_pictures': ['picture-jellyfish', 'paws'],
    };
    for (const [label, names] of Object.entries(pictures)) {
      const card = tree.root.findByProps({ label });
      assert.equal(card.findAllByType('Svg').length, 0, label);
      const backdrops = names.map(name => orbitBackdrops[name.split('-')[1]]).filter(Boolean);
      if (label === 'premium.themes') {
        const backdrop = card.findAllByType('Image')[0];
        assert.equal(backdrop.props.contentFit, 'contain');
        assert.equal(backdrop.props.contentPosition, 'bottom');
      }
      assert.deepEqual(card.findAllByType('Image').map(image => image.props.source),
        [...backdrops, ...names.map(name => orbitArt[name])], label);
    }
  }
});

function mockPreviewClock(t) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  t.mock.method(performance, 'now', () => Date.now());
  return ms => act(async () => t.mock.timers.tick(ms));
}

test('iOS Orbit advances only when a countdown ends and starts one fresh fill for each preview', async t => {
  const tick = mockPreviewClock(t);
  const { tree, fills } = await mountPremiumScreen(t, () => ({}), {}, 'ios', null, {
    reduceMotion: false,
    measure: callback => callback(10, 100, 300, 150),
  });
  const themes = ['midnight', 'sakura', 'linen', 'lagoon', 'pine', 'dusk'];
  const pictures = ['jellyfish', 'vinyl', 'flyingSaucer'];
  const check = step => {
    const selected = tree.root.findAllByType('Selection').filter(node => node.props['aria-checked'])
      .map(node => node.props.accessibilityLabel.split('.').at(-1));
    assert.deepEqual(selected, [
      themes[Math.ceil(step / 2) % themes.length],
      pictures[Math.floor(step / 2) % pictures.length],
    ]);
  };
  assert.deepEqual(fills(), [{ duration: 2500, running: true }, { duration: 5000, running: true }]);
  for (let step = 1; step <= 12; step++) {
    await tick(2499);
    check(step - 1);
    assert.equal(fills().length, step + 1);
    await tick(1);
    check(step);
    assert.equal(fills().length, step + 2);
    assert.deepEqual(fills().at(-1), { duration: 5000, running: true });
    assert.equal(fills().filter(fill => fill.running).length, 2, 'The previous fill stops');
  }
  // A stalled JS thread must not replay every missed switch.
  await tick(30000);
  check(14);
  await tick(4999);
  check(14);
  await tick(1);
  check(16);
  // The bar fills by the switch and stays full if the switch is late.
  const fill = tree.root.findAllByProps({ testID: 'orbit-countdown' }).find(node => node.type === 'Ambient').props.style;
  assert.equal(fill.left, '-100%');
  assert.equal(fill.width, '200%');
  assert.deepEqual([0, .45, .9, 1].map(phase => poseAt(fill, phase).scaleX), [0, .5, 1, 1]);
});

test('Orbit switches on countdown completion, reuses scenes and pins manual choices', async t => {
  const tick = mockPreviewClock(t);
  const flags = {
    reduceMotion: false,
    measure: callback => callback(10, 100, 300, 150),
    paneWidth: 780,
  };
  const { tree, render, calls } = await mountPremiumScreen(t, () => ({}), {}, 'web', null, flags);
  const selected = () => tree.root.findAllByType('Selection').filter(node => node.props['aria-checked'])
    .map(node => node.props.accessibilityLabel.split('.').at(-1));
  const bars = () => tree.root.findAll(node => node.type === 'Ambient' && node.props.testID === 'orbit-countdown');
  const layers = () => tree.root.findAllByType('AnimatedView').filter(node => node.props.pointerEvents === 'none');
  assert.equal(bars().length, 2);
  assert.deepEqual(selected(), ['midnight', 'jellyfish']);
  for (let i = 0; i < 5; i++) await tick(200);
  const initial = layers();
  assert.equal(initial.length, 9);
  await tick(1500);
  assert.deepEqual(selected(), ['sakura', 'jellyfish']);
  await tick(2500);
  assert.deepEqual(selected(), ['sakura', 'vinyl']);
  assert.ok(layers().every((layer, i) => layer === initial[i]));
  await act(async () => tree.root.findByProps({ accessibilityLabel: 'premium.pine' }).props.onPress());
  assert.equal(bars().length, 1);
  await tick(5000);
  assert.deepEqual(selected(), ['pine', 'flyingSaucer']);
  flags.appState = 'background';
  await tick(5000);
  flags.appState = 'active';
  flags.focused = false;
  await act(async () => tree.update(render()));
  assert.equal(bars().length, 1);
  assert.equal(layers().length, initial.length);
  assert.ok(layers().every((layer, i) => layer === initial[i]));
  flags.focused = true;
  flags.reduceMotion = true;
  await act(async () => tree.update(render()));
  assert.equal(bars().length, 0);
  assert.deepEqual(selected(), ['pine', 'flyingSaucer']);
  flags.reduceMotion = false;
  await act(async () => tree.update(render()));
  assert.equal(bars().length, 1);
  await tick(5000);
  assert.deepEqual(selected(), ['pine', 'jellyfish']);
  tree.root.findByProps({ label: 'premium.themes' }).props.onPress();
  assert.deepEqual(calls, [['Theme', { preset: 'pine' }]]);
});

test('iOS keeps both Orbit clocks mounted while swiping and resumes the remaining time after scrolling away', async t => {
  const tick = mockPreviewClock(t);
  let measured;
  const flags = {
    reduceMotion: false,
    measure: callback => { measured = callback; },
  };
  const { tree, fills } = await mountPremiumScreen(t, () => ({}), {}, 'ios', null, flags);
  const row = tree.root.findAllByType('Scroll').at(-1);
  const bars = () => row.findAll(node => node.type === 'Ambient' && node.props.testID === 'orbit-countdown');
  const rails = () => bars().map(bar => {
    while (bar.type !== 'View') bar = bar.parent;
    return bar;
  });
  const initial = rails();
  const checkBars = (running, mounted = 2) => {
    assert.equal(bars().length, 2);
    assert.equal(rails()[0], initial[0]);
    assert.equal(rails()[1], initial[1]);
    assert.equal(fills().length, mounted, 'Only a switch starts a new fill');
    assert.deepEqual(fills().slice(-2).map(fill => fill.running), [running, running]);
  };
  const measure = y => act(async () => measured(0, y, 358, 400));
  await measure(920);
  checkBars(false);
  await tick(600);
  await measure(150);
  for (const page of [1, 1.4, 1.6, 2, 1, 2]) {
    await act(async () => row.props.onScroll({ nativeEvent: { contentOffset: { x: page * row.props.snapToInterval } } }));
    await tick(200);
    checkBars(true);
  }
  assert.deepEqual(fills().map(fill => fill.duration), [2500, 5000]);
  await measure(-420);
  checkBars(false);
  await tick(12000);
  assert.equal(tree.root.findByProps({ accessibilityLabel: 'premium.midnight' }).props['aria-checked'], true);
  await measure(-20);
  checkBars(true);
  await tick(1299);
  assert.equal(tree.root.findByProps({ accessibilityLabel: 'premium.midnight' }).props['aria-checked'], true);
  await tick(1);
  checkBars(true, 3);
  assert.equal(tree.root.findByProps({ accessibilityLabel: 'premium.sakura' }).props['aria-checked'], true);
  assert.equal(fills().at(-1).duration, 5000);
  await tick(2499);
  assert.equal(tree.root.findByProps({ accessibilityLabel: 'schedule.lesson_editor.pictures.jellyfish' }).props['aria-checked'], true);
  await tick(1);
  checkBars(true, 4);
  assert.equal(tree.root.findByProps({ accessibilityLabel: 'schedule.lesson_editor.pictures.vinyl' }).props['aria-checked'], true);
});

test('a late Orbit row measurement cannot restart a manually pinned picture', async t => {
  const tick = mockPreviewClock(t);
  let measured;
  const flags = {
    reduceMotion: false,
    measure: callback => { measured = callback; },
  };
  const { tree, fills } = await mountPremiumScreen(t, () => ({}), {}, 'android', null, flags);
  const options = () => tree.root.findByProps({ accessibilityLabel: 'schedule.lesson_editor.picture_packs.glass' })
    .findAllByType('Selection');
  assert.ok(options()[0].props['aria-checked']);
  await act(async () => options()[1].props.onPress());
  await act(async () => measured(10, 100, 300, 150));
  assert.deepEqual(fills().filter(fill => fill.running), [{ duration: 2500, running: true }]);
  await tick(2500);
  assert.equal(tree.root.findByProps({ accessibilityLabel: 'premium.sakura' }).props['aria-checked'], true);
  await tick(2500);
  assert.ok(options()[1].props['aria-checked']);
});

test('guests can preview the Orbit picture pack without leaving the page or losing their choice on resize', async t => {
  const { tree, resize, calls, illustrations } = await mountPremiumScreen(t, () => ({}), {}, 'web', null);
  assert.equal(tree.root.findByType('Comparison').props.limits, null);
  assert.equal(tree.root.findAllByProps({ accessibilityLabel: 'premium.catalog' }).length, 0);
  const { CLASS_PICTURE_PACKS } = require('../src/config/classPictures.js');
  const { pictures } = CLASS_PICTURE_PACKS.find(pack => pack.id === 'glass');
  const options = () => tree.root.findByProps({ accessibilityLabel: 'schedule.lesson_editor.picture_packs.glass' })
    .findAllByType('Selection');
  const checkPicture = id => {
    assert.equal(tree.root.findByType('PictureBackground').props.picture.id, id);
    assert.deepEqual(options().map(item => item.props.accessibilityState.checked), pictures.map(item => item.id === id));
    assert.deepEqual(options().map(item => item.props['aria-checked']), pictures.map(item => item.id === id));
  };
  assert.deepEqual(options().map(item => item.props.accessibilityLabel),
    pictures.map(item => 'schedule.lesson_editor.pictures.' + item.id));
  checkPicture(pictures[0].id);
  const backgrounds = new Set();
  const scenes = new Set();
  for (const [index, picture] of pictures.entries()) {
    await act(async () => options()[index].props.onPress());
    checkPicture(picture.id);
    const preview = tree.root.findByProps({ label: 'premium.compare_pictures' });
    backgrounds.add(preview.findByType('Gradient').props.colors.join());
    scenes.add(preview.findByProps({ preserveAspectRatio: 'none' }).children[0].type);
    assert.equal(preview.findAllByType(illustrations.OrbitPlanet).length, picture.id === 'flyingSaucer' ? 1 : 0);
    const sample = preview.findByType('PictureBackground').parent.parent;
    const paws = sample.findByType('Svg').parent.parent.parent.props.style;
    assert.equal(paws.position, 'absolute');
    assert.equal(paws.top + paws.height / 2, 0);
  }
  assert.equal(backgrounds.size, pictures.length);
  assert.equal(scenes.size, pictures.length);
  await resize(780);
  checkPicture(pictures.at(-1).id);
  assert.deepEqual(calls, []);
});

test('the Premium screen keeps offers and restore behind store availability and respects the verified plan', async t => {
  let access = { account: {}, isPremium: false };
  const { calls, tree, render, buttons, button } = await mountPremiumScreen(t, () => access);
  assert.equal(tree.root.findByType('Comparison').props.limits, undefined);
  assert.equal(buttons().length, 0);
  access.account = { trialAvailable: true, billingAvailable: true, storeProducts: { play_store: 'planit:monthly' } };
  await act(async () => tree.update(render()));
  assert.ok(button('₴79'));
  assert.equal(tree.root.findByType('Comparison').props.price, '₴79');
  assert.ok(button('premium.restore'));
  await act(async () => button('premium.try').onPress());
  assert.deepEqual(calls, [['owner', 'trial'], 'refresh']);
  assert.equal(button('₴79'), undefined);
  const until = Date.now() + 30000;
  access = { account: { trialUntil: until, premiumUntil: until, billingAvailable: true }, isPremium: true };
  await act(async () => tree.update(render()));
  assert.equal(button('₴79'), undefined);
  assert.equal(tree.root.findByType('Comparison').props.price, null);
  assert.equal(button('premium.try'), undefined);
  assert.equal(tree.root.findByType('Usage').props.isPremium, true);
  assert.equal(tree.root.findAllByProps({ accessibilityLabel: 'premium.catalog' }).length, 0);
  tree.root.findByProps({ label: 'premium.themes' }).props.onPress();
  assert.deepEqual(calls.at(-1), ['Theme', { preset: 'midnight' }]);
  access = { account: { billingAvailable: true, storeProducts: { play_store: 'planit:monthly' } }, isPremium: false };
  await act(async () => tree.update(render()));
  await act(async () => button('₴79').onPress());
  assert.equal(button('₴79'), undefined);
  assert.equal(button('premium.restore'), undefined);
  assert.equal(calls.at(-1), 'refresh');
  access = { account: { subscriptionStore: 'play_store', subscriptionUntil: until, renewing: false }, isPremium: true };
  await act(async () => tree.update(render()));
  await act(async () => button('premium.manage_google').onPress());
  assert.equal(calls.at(-1), 'https://play.google.com/store/account/subscriptions');
  assert.equal(button('premium.restore'), undefined);
});

function loadPremiumDetails({ focused = () => true, online = () => true, requestTaskAssistant,
  getRecognitionQuota, platform = 'android', taskAssistantEnabled = true, cloudRecognitionEnabled = true } = {}) {
  const i18n = load('utils/i18n.js', { '../locales/uk.js': load('locales/uk.js', {}), '../locales/en.js': load('locales/en.js', {}) });
  const aiQuota = load('services/aiQuota.js', {});
  const useAiQuota = load('hooks/useAiQuota.js', {
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } },
  });
  return load('pages/Settings/components/Premium/PremiumDetails.jsx', {
    'react-native': { View: 'View', Text: 'Text', Platform: { OS: platform }, StyleSheet: { create: value => value } },
    '@react-navigation/native': { useIsFocused: focused },
    'phosphor-react-native': { CheckCircleIcon: 'Checked', CircleIcon: 'Empty' },
    '../../../../../functions/src/scheduleRecognition/contract.cjs': require('../functions/src/scheduleRecognition/contract.cjs'),
    '../../../../components/schedule/recognition/RecognitionQuota': 'RecognitionQuota',
    '../../../../hooks/useAiQuota': useAiQuota,
    '../../../../hooks/useRecognitionQuota': load('hooks/useRecognitionQuota.js', {
      './useAiQuota': useAiQuota, '../services/aiQuota': aiQuota,
      '../services/scheduleRecognitionService': { getRecognitionQuota },
      '../utils/storage': { getRecognitionHistory: () => assert.fail('Usage meters must not load history') },
    }),
    '../../../../components/ui/MorphingLoader': 'Loader',
    '../../../../components/ui/SelectionButton': 'Selection',
    '../../../../components/ui/SettingsKit/SettingsGroup': 'Group',
    '../../../../components/ui/SettingsKit/SettingsRow': 'Row',
    '../../../../config/uiTokens': { TYPE: {}, RADIUS: {}, SPACE: {} },
    '../../../../config/attachmentQuota': { getAccountStorageLimit: require('../functions/src/attachmentLimits.cjs').getAttachmentStorageLimit },
    '../../../../config/appIcons.cjs': require('../src/config/appIcons.cjs'),
    '../../../../services/appIconService': platform === 'web' ? require('../src/services/appIconService.web.js')
      : { supportsAppIcons: true },
    '../../../../config/classPictures': require('../src/config/classPictures.js'),
    '../../../../config/scheduleRecognition': { cloudRecognitionEnabled },
    '../../../../context/ScheduleProvider': { useScheduleSync: () => ({ isOnline: online() }) },
    '../../../../context/TimeFormatContext': { useTimeFormat: () => ({ dateTime: value => String(value) }) },
    '../../../../services/attachmentService': {
      ...require('../functions/src/attachmentLimits.cjs'),
      formatFileSize: (size, lang) => size / 1024 ** 2 + (lang === 'uk' ? ' МБ' : ' MB'),
      getAttachmentLibraryUsage: () => 40 * 1024 ** 2,
    },
    '../../../../services/taskAssistantService': {
      ...require('../functions/src/taskAssistantContract.cjs'), taskAssistantEnabled, assistantQuota: aiQuota.createAiQuota(requestTaskAssistant),
    },
    '../../../../utils/i18n': i18n,
    '../../../../utils/scheduleDisplay': load('utils/scheduleDisplay.js', { './i18n': i18n }),
  });
}

test('Orbit highlights replanning, storage and adult AI responses and respects server overrides', async t => {
  const { PlanComparison } = loadPremiumDetails();
  const render = limits => React.createElement(PlanComparison, { lang: 'uk', colors: {}, limits });
  let tree;
  await act(async () => { tree = create(render()); });
  t.after(() => act(async () => tree.unmount()));
  const rows = () => tree.root.findAllByProps({ accessible: true }).map(row => row.props.accessibilityLabel);
  const note = () => tree.root.findAllByProps({ children: 'Показано стандартні ліміти ШІ до отримання даних акаунта.' });
  assert.equal(rows()[2], 'Ліміт відповідей ШІ · 18+');
  assert.equal(tree.root.findByProps({ 'aria-busy': true }).props.accessibilityLabel, rows()[2]);
  assert.equal(note().length, 0);
  await act(async () => tree.update(render(null)));
  assert.equal(note().length, 1);
  assert.deepEqual(rows(), [
    'Автоматичне перенесення завдань у плані, Free, Ні, Orbit, Так',
    'Хмарне сховище, Free, 50 МБ, Orbit, 500 МБ',
    'Ліміт відповідей ШІ · 18+, Free, 3 / 24 год, Orbit, 25 / 24 год',
  ]);
  const limits = { free: 4, premium: 30 };
  await act(async () => tree.update(render(limits)));
  assert.equal(note().length, 0);
  const adjusted = rows();
  assert.match(adjusted[2], /Free, 4 .*Orbit, 30 /);
  await act(async () => tree.root.findAllByType('Row')[0].props.onPress());
  assert.ok(adjusted.every(label => rows().includes(label)));
  assert.ok(rows().includes('Іконки застосунку, Free, 32, Orbit, 56'));
  assert.ok(rows().includes('Змін за запит, Free, 5, Orbit, 5'));
  assert.ok(rows().includes('Розмір файлу, Free, 20 МБ, Orbit, 20 МБ'));
  assert.ok(rows().includes('Віджети, Free, Так, Orbit, Так'));
  assert.ok(rows().includes('Таймер фокусування, Free, Так, Orbit, Так'));
  assert.ok(rows().includes('Запуск таймера з блока плану, Free, Ні, Orbit, Так'));
  assert.ok(rows().includes('Плани на тиждень, Free, 1 за 7 днів, Orbit, Без ліміту'));
  assert.ok(rows().includes('Ліміт спроб розпізнавання в хмарі · 18+, Free, 10 / 24 год, Orbit, 20 / 24 год'));
  assert.ok(rows().includes('Власні нагадування на завдання, Free, 1, Orbit, 5'));
  await act(async () => tree.root.findByType('Row').props.onPress());
  assert.deepEqual(rows(), adjusted);
  for (const [taskAssistantEnabled, cloudRecognitionEnabled, count] of [[true, false, 3], [false, true, 3], [false, false, 3]]) {
    const component = loadPremiumDetails({ taskAssistantEnabled, cloudRecognitionEnabled }).PlanComparison;
    await act(async () => tree.update(React.createElement(component, { lang: 'en', colors: {} })));
    assert.equal(rows().length, count);
  }
});

test('web comparison only quotes a loaded price and omits mobile features', async t => {
  const { PlanComparison } = loadPremiumDetails({ platform: 'web' });
  const render = price => React.createElement(PlanComparison, { lang: 'en', colors: {}, price });
  let tree;
  await act(async () => { tree = create(render(null)); });
  t.after(() => act(async () => tree.unmount()));
  await act(async () => tree.root.findByType('Row').props.onPress());
  const labels = () => tree.root.findAllByProps({ accessible: true }).map(row => row.props.accessibilityLabel).join('\n');
  assert.doesNotMatch(labels(), /App icons|Widgets|Class reminders|banner ads|price|monthly/i);
  await act(async () => tree.update(render('€4.99')));
  assert.match(labels(), /Orbit, €4.99/);
  assert.match(labels(), /Sort by urgency, Free, Yes, Orbit, Yes/);
});

test('Orbit explains retained files and appearance separately from billing', async t => {
  const { PremiumDetails } = loadPremiumDetails({ platform: 'web' });
  let tree;
  await act(async () => { tree = create(React.createElement(PremiumDetails, { lang: 'uk', colors: {} })); });
  t.after(() => act(async () => tree.unmount()));
  const open = label => act(async () => tree.root.findByProps({ label }).props.onPress());
  await open('Що буде з файлами після завершення Orbit?');
  assert.match(tree.root.findByType('Text').props.children, /ліміт Free — 50 МБ загалом/);
  await open('Чи збережеться оформлення після завершення Orbit?');
  assert.match(tree.root.findByType('Text').props.children, /тема й фонове фото залишаться/);
  await open('Чи спишуть кошти після пробного періоду?');
  assert.match(tree.root.findByType('Text').props.children, /Paddle спише кошти одразу/);
  const native = loadPremiumDetails().PremiumDetails;
  await act(async () => tree.update(React.createElement(native, { lang: 'uk', colors: {} })));
  await open('Чи збережеться оформлення після завершення Orbit?');
  assert.match(tree.root.findByType('Text').props.children, /тема, іконка й фонове фото залишаться/);
});

test('sample plan measures completed minutes like the weekly planner and excludes breaks', async t => {
  const { PremiumDemo } = loadPremiumDetails();
  let tree;
  await act(async () => { tree = create(React.createElement(PremiumDemo, { lang: 'uk', colors: {} })); });
  t.after(() => act(async () => tree.unmount()));
  await act(async () => tree.root.findByType('Row').props.onPress());
  const conflict = () => tree.root.findAllByType('Row')[1].props;
  assert.match(conflict().desc, /16:00/);
  await act(async () => conflict().onPress());
  assert.match(conflict().desc, /17:30/);
  await act(async () => conflict().onPress());
  assert.match(conflict().desc, /45 хв/);
  const progress = () => tree.root.findByProps({ accessibilityRole: 'progressbar' }).props.accessibilityValue;
  const toggle = index => act(async () => tree.root.findAllByType('Selection')[index].props.onPress());
  assert.deepEqual(progress(), { min: 0, max: 135, now: 0, text: '0%' });
  await toggle(0);
  await toggle(1);
  assert.deepEqual(progress(), { min: 0, max: 135, now: 90, text: '67%' });
  await toggle(1);
  assert.equal(progress().now, 60);
  await toggle(1);
  await toggle(2);
  assert.equal(progress().text, '100%');
});

test('the assistant limit keeps its place with a loader until the server answers', async t => {
  const answer = Promise.withResolvers();
  const { PremiumUsage } = loadPremiumDetails({ cloudRecognitionEnabled: false, requestTaskAssistant: () => answer.promise });
  let tree;
  await act(async () => { tree = create(React.createElement(PremiumUsage, { uid: 'me', colors: {}, lang: 'uk', onLimits() {} })); });
  t.after(() => act(async () => tree.unmount()));
  const meters = () => tree.root.findAllByProps({ accessibilityRole: 'progressbar' });
  assert.equal(meters().length, 2);
  assert.equal(tree.root.findAllByType('Loader').length, 1);
  assert.equal(meters()[1].props.accessibilityState.busy, true);
  assert.equal(meters()[1].props.accessibilityValue, undefined);
  assert.equal(meters()[1].children.length, 0);
  const hint = () => meters()[1].parent.children.at(-1);
  assert.equal(hint().type, 'Text');
  assert.equal(hint().props.children.trim(), '');
  await act(async () => answer.resolve({ quota: { used: 1, limit: 4, resetAt: null } }));
  assert.equal(meters().length, 2);
  assert.equal(hint().props.children, 'До 4 відповідей на 24 години');
  assert.equal(tree.root.findAllByType('Loader').length, 0);
});

test('Orbit keeps plan limits separate from an account’s extra responses and unlimited access', async t => {
  const limits = { free: 3, premium: 25 };
  const bonusUntil = Date.now() + 60_000;
  const { PremiumUsage } = loadPremiumDetails({ cloudRecognitionEnabled: false, requestTaskAssistant: async uid => ({
    quota: uid === 'unlimited' ? { limit: null, used: 104, resetAt: bonusUntil, limits }
      : { limit: 8, used: 3, resetAt: null, bonusUntil, limits },
  }) });
  const onLimits = t.mock.fn();
  const render = uid => React.createElement(PremiumUsage, { uid, colors: {}, lang: 'en', onLimits });
  let tree;
  await act(async () => { tree = create(render('bonus')); });
  t.after(() => act(async () => tree.unmount()));
  const meters = () => tree.root.findAllByProps({ accessibilityRole: 'progressbar' });
  assert.equal(meters()[1].props.accessibilityValue.text, '3 / 8');
  assert.ok(tree.root.findByProps({ children: 'Extra attempts available until ' + bonusUntil }));
  await act(async () => tree.update(render('unlimited')));
  assert.equal(meters().length, 1);
  assert.equal(tree.root.findByType('Row').props.desc, 'Unlimited · Used 104');
  assert.deepEqual(onLimits.mock.calls.map(call => call.arguments), [[limits], [limits]]);
});

test('Orbit reserves the same two usage meters and reset lines while both quotas load', async t => {
  const drafts = Promise.withResolvers();
  const scans = Promise.withResolvers();
  const { PremiumUsage } = loadPremiumDetails({ requestTaskAssistant: () => drafts.promise, getRecognitionQuota: () => scans.promise });
  let tree;
  await act(async () => { tree = create(React.createElement(PremiumUsage, { uid: 'me', colors: {}, lang: 'en', onLimits() {} })); });
  t.after(() => act(async () => tree.unmount()));
  const meters = () => tree.root.findAllByProps({ accessibilityRole: 'progressbar' }).slice(1);
  const layout = () => meters().map(node => node.parent.children.map(child => child.type));
  const before = layout();
  assert.deepEqual(before, [['View', 'View', 'Text'], ['View', 'View', 'Text']]);
  for (const meter of meters()) {
    assert.equal(meter.props.accessibilityState.busy, true);
    assert.equal(meter.props.accessibilityValue, undefined);
    assert.equal(meter.children.length, 0);
  }
  const resetAt = Date.now() + 60000;
  await act(async () => drafts.resolve({ quota: { used: 2, limit: 3, resetAt } }));
  assert.deepEqual(layout(), before);
  await act(async () => scans.resolve({ used: 1, limit: 10, resetAt }));
  assert.deepEqual(layout(), before);
  assert.deepEqual(meters().map(meter => meter.props.accessibilityValue.text), ['2 / 3', '1 / 10']);
  assert.equal(tree.root.findAllByProps({ children: 'Resets on ' + resetAt }).length, 2);
});

test('Orbit distinguishes an unverified app from a failed quota lookup', async t => {
  const { PremiumUsage } = loadPremiumDetails({ cloudRecognitionEnabled: false,
    requestTaskAssistant: async () => { throw Error('app_check'); } });
  const onLimits = t.mock.fn();
  let tree;
  await act(async () => { tree = create(React.createElement(PremiumUsage, { uid: 'me', colors: {}, lang: 'uk', onLimits })); });
  t.after(() => act(async () => tree.unmount()));
  assert.equal(tree.root.findByType('Row').props.desc, 'Не вдалося перевірити PlanIt на цьому пристрої. Повторіть спробу пізніше.');
  assert.deepEqual(onLimits.mock.calls[0].arguments, [null]);
});

test('the Premium usage meters refresh on reset, focus and reconnect without sending a task or file', async t => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  let isOnline = true;
  let focused = true;
  const limits = { free: 4, premium: 30 };
  const onLimits = t.mock.fn();
  const requestTaskAssistant = t.mock.fn(async (uid, signal, command) => {
    assert.equal(uid, 'first');
    assert.equal(command, undefined);
    assert.equal(signal.aborted, false);
    return { quota: Date.now() < now + 2000
      ? { used: 4, limit: 4, resetAt: now + 2000, limits }
      : { used: 0, limit: 4, resetAt: null, limits } };
  });
  const getRecognitionQuota = t.mock.fn(async guest => {
    assert.equal(guest, false);
    return { used: 15, limit: 15, resetAt: now + 60000 };
  });
  const { PremiumUsage } = loadPremiumDetails({
    focused: () => focused, online: () => isOnline, requestTaskAssistant, getRecognitionQuota,
  });
  const render = () => React.createElement(PremiumUsage, { uid: 'first', colors: {}, lang: 'uk', onLimits });
  let tree;
  await act(async () => { tree = create(render()); });
  t.after(() => act(async () => tree.unmount()));
  const texts = () => tree.root.findAllByType('Text').map(node => node.props.children);
  assert.ok(texts().includes('4 / 4'));
  assert.ok(texts().includes('У сховищі закінчується місце.'));
  const warning = 'Безкоштовні відповіді закінчилися. Для Orbit діє окремий добовий ліміт.';
  assert.ok(texts().includes(warning));
  assert.ok(texts().includes('Ліміт поновиться ' + (now + 2000)));
  const recognition = () => tree.root.findByProps({ accessibilityRole: 'progressbar', accessibilityLabel: 'Розпізнавання ШІ · Акаунт' });
  assert.deepEqual(recognition().props.accessibilityValue, { min: 0, max: 15, now: 15, text: '15 / 15' });
  assert.ok(texts().includes('Ліміт поновиться ' + (now + 60000)));
  const exhausted = 'Спроби закінчилися. Текст можна прочитати на пристрої.';
  assert.ok(texts().includes(exhausted));
  assert.deepEqual(onLimits.mock.calls[0].arguments, [limits]);
  await act(async () => t.mock.timers.tick(2500));
  assert.ok(texts().includes('0 / 4'));
  assert.ok(!texts().includes(warning));
  assert.ok(texts().includes(exhausted));
  assert.equal(getRecognitionQuota.mock.callCount(), 1);
  isOnline = false;
  await act(async () => tree.update(render()));
  assert.deepEqual(tree.root.findAllByType('Row').map(row => row.props.desc), ['Немає з’єднання з інтернетом', 'Немає з’єднання з інтернетом']);
  isOnline = true;
  await act(async () => tree.update(render()));
  focused = false;
  await act(async () => tree.update(render()));
  assert.equal(requestTaskAssistant.mock.callCount(), 3);
  focused = true;
  await act(async () => tree.update(render()));
  assert.equal(requestTaskAssistant.mock.callCount(), 3, 'rapid tab switches reuse the confirmed response');
  assert.equal(getRecognitionQuota.mock.callCount(), 2);
  await act(async () => t.mock.timers.tick(31_000));
  focused = false;
  await act(async () => tree.update(render()));
  focused = true;
  await act(async () => tree.update(render()));
  assert.equal(requestTaskAssistant.mock.callCount(), 4);
  assert.equal(getRecognitionQuota.mock.callCount(), 3);
  await act(async () => tree.update(React.cloneElement(render(), { quotaRevision: 1 })));
  assert.equal(requestTaskAssistant.mock.callCount(), 5);
  assert.equal(getRecognitionQuota.mock.callCount(), 4);
});

test('recognition meters use server counts and keep separate device limits and special access states', async t => {
  const resetAt = Date.now() + 60000;
  let quota = { used: 1, limit: 20, resetAt };
  const { PremiumUsage } = loadPremiumDetails({ taskAssistantEnabled: false, getRecognitionQuota: async () => quota });
  const render = (uid, isPremium = true) => React.createElement(PremiumUsage, { uid, isPremium, colors: {}, lang: 'en' });
  let tree;
  await act(async () => { tree = create(render('orbit')); });
  t.after(() => act(async () => tree.unmount()));
  const meter = label => tree.root.findByProps({ accessibilityRole: 'progressbar', accessibilityLabel: 'AI recognition · ' + label });
  assert.deepEqual(meter('Account').props.accessibilityValue, { min: 0, max: 20, now: 1, text: '1 / 20' });
  assert.equal(meter('Account').children[0].props.style[1].width, '5%');
  quota = { used: 1, limit: 10, resetAt };
  await act(async () => tree.update(render('orbit', false)));
  assert.equal(meter('Account').props.accessibilityValue.text, '1 / 10');
  quota = { used: 1, limit: 20, resetAt };
  await act(async () => tree.update(render('orbit')));
  assert.equal(meter('Account').props.accessibilityValue.text, '1 / 20');
  quota = { used: 0, limit: 10, resetAt: null, device: { used: 10, limit: 10, resetAt } };
  await act(async () => tree.update(render('shared')));
  assert.equal(meter('Account').props.accessibilityValue.now, 0);
  assert.equal(meter('Device').props.accessibilityValue.text, '10 / 10');
  assert.ok(tree.root.findByProps({ children: 'No attempts left. You can still read text on this device.' }));
  assert.ok(tree.root.findByProps({ children: 'The 24-hour window starts with your first attempt.' }));
  for (const state of [{ limit: null }, { limit: 10, restrictedUntil: resetAt }]) {
    quota = { used: 1, resetAt, ...state };
    await act(async () => tree.update(render(String(state.limit))));
    assert.equal(tree.root.findByType('RecognitionQuota').props.cloud.quota, quota);
    assert.equal(tree.root.findAllByProps({ accessibilityRole: 'progressbar' }).length, 1);
  }
});

test('the Premium page offers a local demo on Free and opens the study tools after activation', async t => {
  let access = { account: {}, isPremium: false };
  const { tree, render, calls } = await mountPremiumScreen(t, () => access);
  assert.equal(tree.root.findAllByType('Demo').length, 1);
  const rows = () => ['focus', 'report', 'bulk'].map(key => tree.root.findByProps({ label: 'study.' + key }));
  assert.equal(rows().length, 3);
  assert.deepEqual(rows().map(row => !!row.props.onPress), [true, true, false]);
  assert.equal(tree.root.findAllByProps({ accessibilityLabel: 'premium.catalog' }).length, 0);
  for (const key of ['premium.themes', 'premium.card_widget_styles', 'premium.extra_icons',
    'premium.exclusive_app_icons', 'premium.compare_advanced', 'premium.storage']) {
    tree.root.findByProps({ label: key }).props.onPress();
  }
  assert.deepEqual(calls.splice(0), [
    ['Theme', { preset: 'midnight' }], ['Theme', { panel: 'cards' }],
    ['ScheduleEditorScreen', { scheduleId: 'current' }], ['AppIcon'], ['TasksTab'], ['FileLibrary'],
  ]);
  access = { account: { premiumUntil: 'lifetime' }, isPremium: true };
  await act(async () => tree.update(render()));
  assert.equal(tree.root.findAllByType('Demo').length, 0);
  for (const row of rows()) row.props.onPress();
  assert.deepEqual(calls, ['focus', 'report', 'bulk'].map(study => ['TasksTab', { study }]));
});

test('the Premium page distinguishes an offline deadline from a verified downgrade', async t => {
  let access = { isPremium: true, failed: true, offlineUntil: Date.now() + 10000 };
  const { tree, render, button } = await mountPremiumScreen(t, () => access);
  const hasText = key => tree.root.findAllByType('Text').some(node => node.props.children === 'premium.' + key);
  assert.ok(hasText('offline_until'));
  assert.equal(hasText('access_error'), false);
  access = { isPremium: false, failed: true, offlineExpired: true };
  await act(async () => tree.update(render()));
  assert.ok(hasText('offline_expired'));
  assert.equal(hasText('ended'), false);
  assert.ok(button('common.retry'));
  access = { isPremium: false, account: { billingAvailable: true, trialAvailable: true, storeProducts: { play_store: 'planit:monthly' } }, purchasePending: true };
  await act(async () => tree.update(render()));
  assert.ok(hasText('pending'));
  assert.equal(button('premium.try'), undefined);
  assert.equal(button('₴79'), undefined);
  assert.equal(button('premium.restore'), undefined);
});

test('a server flag alone cannot enable the Dev store', async t => {
  const { buttons } = await mountPremiumScreen(t, () => ({ account: { premiumSandbox: true, billingAvailable: true } }),
    { premiumSandboxEnabled: false });
  assert.deepEqual(buttons(), []);
});

test('Dev can replay the Orbit welcome without granting access or consuming a real welcome', async t => {
  const requestPremiumAccess = t.mock.fn();
  const services = { premiumSandboxEnabled: true, requestPremiumAccess };
  const welcome = load('pages/Settings/components/Premium/OrbitWelcome.jsx', {
    'react-native': {
      Animated: { View: 'Animated' }, Modal: 'Modal', Text: 'Text', View: 'View', ScrollView: 'Scroll',
      AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
      StyleSheet: { create: value => value }, useWindowDimensions: () => ({ width: 390 }),
    },
    '@react-navigation/native': { useIsFocused: () => true },
    '../../../../components/ui/AppButton': 'Button',
    '../../../../components/ui/DialogCard': { DialogScrim: 'Scrim', getDialogMotionStyle() {} },
    '../../../../config/motion': load('config/motion.js', {}),
    '../../../../config/uiTokens': load('config/uiTokens.js', {}),
    '../../../../context/AppDialogContext': { useIsAppDialogVisible: () => false },
    '../../../../hooks/useAppTheme': () => ({ colors: {} }),
    '../../../../hooks/usePresence': mounted => ({ mounted }),
    '../../../../hooks/useReducedMotionPreference': () => false,
    '../../../../services/accountAccessService': services,
    '../../../../utils/i18n': { t: key => key },
    './OrbitCatch': 'Catch',
  });
  let account = { premiumSandbox: true, trialAvailable: true };
  const { tree, button, render, calls } = await mountPremiumScreen(t, () => ({
    account, isPremium: !!account.premiumUntil,
  }), services, 'ios', { uid: 'owner' }, { welcome, reduceMotion: false });
  const preview = () => button('premium.dev_preview');
  assert.equal(preview(), undefined);
  await act(async () => tree.root.findByProps({ label: 'premium.dev_title' }).props.onPress());
  const play = async () => {
    assert.equal(preview().disabled, false);
    await act(async () => preview().onPress());
    const scene = () => tree.root.findByType('Catch').props;
    assert.equal(scene().started, false);
    assert.equal(scene().reduced, false);
    await act(async () => tree.root.findByType('Modal').props.onShow());
    assert.equal(scene().started, true);
    assert.equal(scene().active, true);
    assert.ok(tree.root.findByProps({ children: 'premium.dev_preview_detail' }));
  };
  await play();
  await act(async () => button('common.done').onPress());
  assert.equal(tree.root.findAllByType('Modal').length, 0);
  assert.ok(button('premium.try'));
  const end = Date.now() + 60000;
  account = { premiumSandbox: true, premiumUntil: end, trialUntil: end, orbitWelcomeId: 'real' };
  await act(async () => tree.update(render()));
  await play();
  await act(async () => tree.root.findByType('Modal').props.onRequestClose());
  assert.equal(preview().disabled, false);
  assert.equal(requestPremiumAccess.mock.callCount(), 0);
  assert.deepEqual(calls, []);
});

test('Dev tests use the verified account and never offer a real purchase or store link', async t => {
  const requests = [];
  let account = { billingAvailable: true };
  const { calls, tree, render, buttons, button } = await mountPremiumScreen(t, () => ({
    account, isPremium: !!account.premiumUntil,
  }), {
    premiumSandboxEnabled: true,
    requestPremiumAccess: async (uid, action) => {
      requests.push([uid, action]);
      return action === 'devRestore' ? { active: !!account.subscriptionUntil } : { ok: true };
    },
  });
  const until = Date.now() + 60000;
  const update = async values => {
    account = { billingAvailable: true, premiumSandbox: true, ...values };
    await act(async () => tree.update(render()));
    assert.equal(button('₴79'), undefined);
    assert.equal(button('premium.restore'), undefined);
    assert.equal(button('premium.manage_google'), undefined);
    assert.equal(button('premium.manage_apple'), undefined);
  };
  const press = async (label, action) => {
    const control = button('premium.' + label);
    assert.equal(control.disabled, false);
    await act(async () => control.onPress());
    assert.deepEqual(requests.pop(), ['owner', action]);
    assert.equal(calls.pop(), ['devExpire', 'devReset', 'devRefund'].includes(action) ? 'expire and refresh' : 'refresh');
  };
  const hasText = key => tree.root.findAllByType('Text').some(node => node.props.children === 'premium.' + key);
  assert.deepEqual(buttons(), []);
  await update({ trialAvailable: true });
  assert.equal(button('premium.dev_buy'), undefined);
  const panel = () => tree.root.findByProps({ label: 'premium.dev_title' });
  assert.equal(panel().props.accessibilityState.expanded, false);
  await act(async () => panel().props.onPress());
  assert.equal(panel().props.accessibilityState.expanded, true);
  assert.ok(hasText('dev_hint'));
  await press('dev_pending', 'devPending');
  await update({ devPendingUntil: until });
  assert.ok(hasText('pending'));
  assert.ok(button('premium.dev_approve'));
  await press('dev_decline', 'devDecline');
  await update({ trialAvailable: true });
  await press('try', 'trial');
  await update({ premiumUntil: until, trialUntil: until });
  assert.ok(button('premium.dev_expire'));
  await press('dev_buy', 'devBuy');
  const active = { subscriptionStore: 'planit_dev', premiumUntil: until, subscriptionUntil: until, renewing: true };
  await update(active);
  assert.ok(hasText('dev_renewing'));
  assert.equal(button('premium.dev_buy'), undefined);
  await press('dev_grace', 'devGrace');
  await update({ ...active, graceUntil: until, billingIssue: true, renewing: false });
  assert.ok(hasText('dev_grace_until'));
  assert.ok(!hasText('payment_issue'));
  assert.equal(button('premium.dev_grace'), undefined);
  await press('dev_renew', 'devRenew');
  await update(active);
  await press('dev_refund', 'devRefund');
  await update({ premiumEnded: true });
  assert.ok(hasText('ended'));
  assert.equal(button('premium.dev_refund'), undefined);
  await update(active);
  await press('dev_cancel', 'devCancel');
  await update({ ...active, renewing: false });
  assert.ok(hasText('dev_until'));
  assert.equal(button('premium.dev_cancel'), undefined);
  await press('dev_renew', 'devRenew');
  await update(active);
  await press('dev_restore', 'devRestore');
  assert.ok(hasText('dev_restored'));
  await update(active);
  await press('dev_expire', 'devExpire');
  await update({});
  await press('dev_restore', 'devRestore');
  assert.ok(hasText('dev_missing'));
  await update({});
  await press('dev_reset', 'devReset');
  await update({ trialAvailable: true });
  assert.ok(button('premium.try'));
  await update({ premiumUntil: 'lifetime', manualPremiumUntil: 'lifetime' });
  assert.ok(hasText('dev_manual'));
  assert.equal(button('premium.dev_buy'), undefined);
  await update({ ...active, manualPremiumUntil: 'lifetime' });
  assert.equal(button('premium.dev_renew'), undefined);
  const deferred = until + 30 * 86400000;
  await update({ ...active, manualPremiumUntil: deferred, premiumUntil: deferred, savedOrbitDays: 30 });
  assert.ok(hasText('saved_days'));
  assert.ok(!hasText('grant_renewal'));
  await press('dev_renew', 'devRenew');
  await update({ ...active, premiumUntil: 'lifetime', manualPremiumUntil: 'lifetime' });
  assert.ok(hasText('lifetime'));
  assert.ok(hasText('dev_renewing'));
  await update({ trialAvailable: true, restrictedUntil: until });
  assert.deepEqual(buttons(), []);
  await update({ subscriptionStore: 'play_store', subscriptionUntil: until, premiumUntil: until });
  assert.deepEqual(buttons(), []);
  await update({ subscriptionStore: 'play_store', subscriptionUntil: until, premiumUntil: until, premiumSandbox: false });
  assert.deepEqual(buttons(), []);
  assert.deepEqual(calls, []);
  assert.deepEqual(requests, []);
});

test('an uncertain Dev renewal waits for verified access before another attempt', async t => {
  const initial = {
    premiumSandbox: true, subscriptionStore: 'planit_dev', renewing: true,
    premiumUntil: Date.now() + 60000, subscriptionUntil: Date.now() + 60000,
  };
  let access = { account: initial, isPremium: true };
  const requestPremiumAccess = t.mock.fn(async () => { throw new Error('request_aborted'); });
  const { calls, tree, render, button } = await mountPremiumScreen(t, () => access, {
    premiumSandboxEnabled: true, requestPremiumAccess,
  });
  const label = 'premium.dev_renew';
  const expand = () => act(async () => tree.root.findByProps({ label: 'premium.dev_title' }).props.onPress());
  await expand();
  const hasText = key => tree.root.findAllByType('Text').some(node => node.props.children === 'premium.' + key);
  await act(async () => button(label).onPress());
  assert.equal(requestPremiumAccess.mock.callCount(), 1);
  assert.deepEqual(calls, ['refresh']);
  assert.equal(button(label).disabled, true);
  assert.ok(hasText('checking_access'));
  assert.ok(hasText('dev_error'));

  access = { failed: true, isPremium: true };
  await act(async () => tree.update(render()));
  assert.equal(button(label), undefined);
  assert.ok(hasText('access_error'));
  const extended = initial.subscriptionUntil + 31 * 86400000;
  access = { account: { ...initial, subscriptionUntil: extended, premiumUntil: extended }, isPremium: true };
  await act(async () => tree.update(render()));
  await expand();
  assert.equal(button(label).disabled, false);
  assert.equal(hasText('checking_access'), false);
});

test('pending purchases are retried without another store charge and stop on a verified renewal', async t => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  let active = false;
  const sync = t.mock.fn(async (uid, action) => {
    assert.equal(uid, 'first');
    assert.equal(action, 'sync');
    return { active };
  });
  const view = await mountAccountAccess(t, {
    requestPremiumAccess: sync,
    requestAccountAccess: async () => ({ billingAvailable: true,
      ...(active && { subscriptionUntil: now + 86400000, premiumUntil: now + 86400000 }) }),
  });
  await act(async () => view.access.markPurchasePending());
  assert.equal(view.access.purchasePending, true);
  await act(async () => t.mock.timers.tick(10000));
  assert.equal(sync.mock.callCount(), 1);
  assert.equal(view.access.isPremium, false);
  active = true;
  await act(async () => t.mock.timers.tick(20000));
  assert.equal(view.access.isPremium, true);
  assert.equal(view.access.purchasePending, false);
  await act(async () => t.mock.timers.tick(60000));
  assert.equal(sync.mock.callCount(), 2);
});

test('a verified sandbox receipt clears the local marker and stops polling without unlocking Orbit', async t => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const key = 'planit_purchase_pending:first';
  const cache = new Map([[key, String(now + 60000)], ['planit_purchase_pending:other', String(now + 30000)]]);
  let account = { billingAvailable: true, webCheckoutUntil: now + 60000 };
  const sync = t.mock.fn(async () => {
    account = { billingAvailable: true, checkoutOutcome: 'sandbox' };
    return { active: false };
  });
  const service = { requestPremiumAccess: sync, requestAccountAccess: async () => account };
  const view = await mountAccountAccess(t, service, cache);
  assert.equal(view.access.purchasePending, true);
  await act(async () => t.mock.timers.tick(10000));
  assert.equal(view.access.purchasePending, false);
  assert.equal(view.access.isPremium, false);
  assert.equal(cache.has(key), false);
  assert.equal(cache.has('planit_purchase_pending:other'), true);
  await act(async () => view.access.markPurchasePending());
  assert.equal(cache.has(key), false);
  await act(async () => t.mock.timers.tick(25000));
  assert.equal(sync.mock.callCount(), 1);
  for (const reason of ['sandbox', 'cancelled', 'completed', 'refunded', 'expired']) {
    cache.set(key, String(now + 60000));
    account = { billingAvailable: true, checkoutOutcome: reason };
    const reopened = await mountAccountAccess(t, service, cache);
    assert.equal(reopened.access.purchasePending, false);
    assert.equal(reopened.access.isPremium, false);
    assert.equal(cache.has(key), false);
  }
  account = { billingAvailable: true, webCheckoutUntil: now + 90000 };
  await view.signal(1);
  assert.equal(view.access.purchasePending, true);
});

test('a pending store check survives an offline restart, resumes after reconnect and expires without network', async t => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const key = 'planit_purchase_pending:first';
  const cache = new Map([[key, String(now + 60000)]]);
  let offline = true;
  const sync = t.mock.fn(async () => ({ active: false }));
  const view = await mountAccountAccess(t, {
    requestPremiumAccess: sync,
    requestAccountAccess: async () => {
      if (offline) throw new Error('offline');
      return { billingAvailable: true };
    },
  }, cache);
  assert.equal(view.access.purchasePending, true);
  await view.setOnline(false);
  await act(async () => t.mock.timers.tick(15000));
  assert.equal(sync.mock.callCount(), 0);
  offline = false;
  await view.setOnline(true);
  await act(async () => t.mock.timers.tick(10000));
  assert.deepEqual(sync.mock.calls.map(call => call.arguments), [['first', 'sync']]);
  await view.setOnline(false);
  await act(async () => t.mock.timers.tick(35000));
  assert.equal(cache.has(key), false);
  assert.equal(view.access.purchasePending, false);
  await view.setOnline(true);
  await act(async () => t.mock.timers.tick(60000));
  assert.equal(sync.mock.callCount(), 1);
  assert.equal(view.access.isPremium, false);
});

test('trial and payment alerts respect the active entitlement, account and grace period', async t => {
  const until = Date.now() + 86400000;
  let account = { trialUntil: until, premiumUntil: 'lifetime' };
  const view = await mountAccountAccess(t, { requestAccountAccess: async () => account });
  assert.equal(view.access.notice, null);
  account = { trialUntil: until, premiumUntil: until };
  await act(async () => view.access.retry());
  assert.equal(view.access.notice, 'trial_warning');
  const store = new Map();
  const alerts = [];
  const dialog = { alert: value => alerts.push(value) };
  const Notice = load('pages/Settings/components/Premium/PremiumNotice.jsx', {
    '@react-native-async-storage/async-storage': {
      setItem: async (key, value) => store.set(key, value), getItem: async key => store.get(key),
    },
    '../../../../context/AppDialogContext': { useAppDialog: () => dialog },
    '../../AccountAccessContext': { useAccountAccess: () => view.access },
    '../../../../utils/i18n': { t: (key, lang, params) => params?.date || key, getLocale: () => 'uk-UA' },
  }).default;
  const render = uid => React.createElement(Notice, { key: uid, uid, lang: 'uk' });
  let tree;
  await act(async () => { tree = create(render('first')); });
  t.after(() => act(async () => tree.unmount()));
  assert.equal(alerts[0].message, 'premium.trial_warning');
  await act(async () => tree.update(render('second')));
  await act(async () => tree.update(render('first')));
  assert.equal(alerts.length, 2);
  account = { billingIssue: true, graceUntil: until, subscriptionUntil: until, premiumUntil: until };
  await act(async () => view.access.retry());
  await act(async () => tree.update(render('first')));
  assert.equal(alerts[2].message, new Date(until).toLocaleDateString('uk-UA'));
  await act(async () => tree.update(render('first')));
  assert.equal(alerts.length, 3);
});

test('Plum misses the first pass, catches the planet and holds it with both paws', () => {
  const { frames, CATCH_MS, END_MS } = load('pages/Settings/components/Premium/orbitCatchFrames.js', {});
  const distance = ({ planet, right }, paw = right) => Math.hypot(planet[0] - paw[0], planet[1] - paw[1]);
  for (const [i, pose] of frames.entries()) {
    if (i) assert.ok(pose.ms > frames[i - 1].ms);
    if (pose.ms < CATCH_MS - 100) assert.ok(distance(pose) > 55);
    if (pose.ms >= CATCH_MS) assert.ok(distance(pose) < 50);
    for (const [arm, paw, side] of [[pose.rightArm, pose.right, 1], [pose.leftArm, pose.left, -1]]) {
      assert.ok(arm.every(Number.isFinite));
      const [x, y, angle, length] = arm;
      const radians = angle * Math.PI / 180;
      assert.ok(Math.hypot(x + side * 10 * length * Math.cos(radians) - paw[0],
        y + side * 10 * length * Math.sin(radians) - paw[1]) < .001, 'The forearm ends at the paw');
      const shoulder = [2 * x - paw[0], 2 * y - paw[1]];
      assert.ok(distance(pose, shoulder) > 38 * pose.planet[3], 'The planet clears both shoulders');
    }
  }
  const hug = frames.at(-1);
  assert.equal(hug.ms, END_MS);
  assert.ok(distance(hug, hug.left) < 50 && hug.left[0] < hug.planet[0] && hug.planet[0] < hug.right[0]);
});

test('Star clears Plum during the jump and settles next to the ring', () => {
  const { frames, CATCH_MS } = load('pages/Settings/components/Premium/orbitCatchFrames.js', {});
  assert.ok(frames[0].star[0] < 0);
  for (const { ms, body, star } of frames) {
    assert.ok(star.every(Number.isFinite));
    if (ms > 350) assert.ok(Math.hypot(body[0] - star[0], body[1] - star[1]) > 70);
    if (ms === CATCH_MS) assert.ok(star[1] < body[1]);
  }
  const { star, planet } = frames.at(-1);
  assert.ok(star[0] > planet[0] + 70 && star[1] < planet[1]);
  assert.ok(star[0] + 22 * star[3] < 360);
});

function assertMoonOnRing(matrix) {
  const [, , , , x, y] = matrix;
  assert.ok(y > 0 && Math.abs((x / 60) ** 2 + (y / 13) ** 2 - 1) < 1e-6, 'The moon stays on the front arc');
}

function checkCatchMotion(flight, art, MovingGroup, catchMs) {
  const planet = [art.PlanetDisk, art.PlanetBand, art.PlanetFront];
  const layers = flight.findAll(node => [art.OrbitRing, art.Plum, ...planet, art.PlumMarkings, art.Paw].includes(node.type));
  assert.deepEqual(layers.map(node => node.type), [art.OrbitRing, art.Plum, ...planet, art.PlumMarkings, art.Paw, art.Paw]);
  const glow = flight.findByType('RadialGradient');
  const drawing = flight.findAll(node => node.type === 'Circle' || node.type === art.Plum);
  const light = drawing.findIndex(node => node.props.fill === 'url(#' + glow.props.id + ')');
  assert.ok(light >= 0 && light < drawing.indexOf(flight.findByType(art.Plum)));

  const groups = flight.findAllByType(MovingGroup);
  const eyelids = groups.find(group => group.props.children?.type === art.ClosedEyes);
  const pupils = groups.find(group => group.props.children?.type === art.PlumPupils);
  const smile = groups.find(group => group.props.children?.type === art.PlumSmile && group.props.children.props.open);
  const { idle, clock } = flight.find(node => node.props.back === true && node.props.idle).props;
  const grip = groups.find(group => group.props.children?.type === art.Paw);
  const reach = groups.find(group => group.props.children?.props?.children?.type === art.OpenPaw);
  const end = clock.value;
  const starEyes = groups.filter(group => group.props.children?.type === art.StarEyes);
  const halo = groups.find(group => React.Children.toArray(group.props.children).some(child => child.props?.r === 32));
  const expressions = () => starEyes.filter(group => group.props.animatedProps().opacity === 1)
    .map(group => group.props.children.props.expression);
  const dim = halo.props.animatedProps().opacity;
  for (const [ms, expression] of [[990, 'sleeping'], [1380, 'open'], [1720, 'open'], [2730, 'joy']]) {
    clock.value = ms;
    assert.deepEqual(expressions(), [expression]);
    if (ms !== 990) assert.ok(halo.props.animatedProps().opacity > dim);
  }
  for (const ms of [1540, 1880, 3050]) {
    clock.value = ms;
    assert.equal(halo.props.animatedProps().opacity, dim);
  }
  const moon = groups.filter(group => group.props.children?.type === art.OrbitMoon);
  assert.equal(moon.length, 1);
  const checkMoon = () => {
    const { matrix, opacity = 1 } = moon[0].props.animatedProps();
    assert.equal(opacity, 1);
    assertMoonOnRing(matrix);
    if (clock.value >= 2400) assert.ok(Math.abs(matrix[4]) <= 14, 'The moon clears both paws');
  };
  for (let ms = 0; ms < end; ms += 1000 / 60) {
    clock.value = ms;
    assert.equal(expressions().length, 1);
    assert.equal(eyelids.props.animatedProps().opacity + pupils.props.animatedProps().opacity, 1);
    checkMoon();
  }
  for (let ms = catchMs - 50; ms <= catchMs + 100; ms += 5) {
    clock.value = ms;
    const open = reach.props.animatedProps().opacity;
    assert.ok(open === 0 || open === 1, 'The paw stays opaque as it closes');
    assert.equal(grip.props.animatedProps().opacity, 1 - open);
  }
  clock.value = end;

  const sample = phase => {
    idle.value = phase;
    return groups.map(group => group.props.animatedProps());
  };
  const start = sample(0);
  const band = groups.find(group => group.props.children?.type === art.PlanetBand).props.animatedProps;
  const initialTilt = band().matrix;
  let blinks = 0;
  let closed = false;
  for (let i = 0; i <= 288; i++) {
    const props = sample(i / 288);
    checkMoon();
    assert.ok(props.every(({ matrix, opacity = 1 }) =>
      (!matrix || matrix.every(Number.isFinite)) && opacity >= 0 && opacity <= 1));
    const shut = eyelids.props.animatedProps().opacity === 1;
    if (shut && !closed) blinks++;
    assert.equal(pupils.props.animatedProps().opacity, shut ? 0 : 1);
    assert.equal(expressions().length, 1);
    assert.equal(smile.props.animatedProps().opacity, 1, 'A blink keeps the smile');
    closed = shut;
  }
  assert.equal(blinks, 2);
  const rounded = values => JSON.stringify(values, (_, value) => typeof value === 'number' ? +value.toFixed(6) : value);
  assert.equal(rounded(sample(1)), rounded(start), 'Every layer closes the loop');
  sample(.25);
  assert.notDeepEqual(band().matrix, initialTilt);
  sample(0);
}

test('Orbit waits for a verified grant and a foreground screen, then confirms only the displayed welcome', async t => {
  const calls = [];
  const firstReservation = Promise.withResolvers();
  let change;
  let dialogVisible = true;
  const access = { isPremium: true, account: { premiumUntil: 'lifetime' } };
  const shared = {
    '../../../../context/AppDialogContext': { useAppDialog: () => ({}), useIsAppDialogVisible: () => dialogVisible },
    '../../../../utils/i18n': { t: key => key, getLocale: () => 'uk-UA' },
  };
  let reduced = true;
  const stages = [];
  const loops = [];
  const mocks = {
    ...shared,
    'react-native-worklets': { scheduleOnRN: (fn, ...args) => fn(...args) },
    'react-native-reanimated': {
      __esModule: true, default: { View: 'Animated', Text: 'AnimatedText' }, Easing: {},
      createAnimatedComponent: Component => ({ animatedProps, children }) =>
        React.createElement(Component, animatedProps(), children),
      useAnimatedProps: fn => fn,
      useDerivedValue: fn => ({ get value() { return fn(); } }),
      useAnimatedStyle: fn => fn(),
      interpolate(value, times, values) {
        const i = times.findIndex(time => time >= value);
        if (i < 0) return values.at(-1);
        if (i === 0) return values[0];
        return values[i - 1] + (values[i] - values[i - 1]) * (value - times[i - 1]) / (times[i] - times[i - 1]);
      },
      useSharedValue: initial => React.useState(() => ({
        current: initial,
        get value() { return this.current; },
        set value(next) {
          if (typeof next === 'number') this.current = next;
          else {
            this.animation = next;
            (next.repeat ? loops : stages).push(next);
          }
        },
      }))[0],
      withTiming: (to, options, finish) => ({ ...options, to, finish, stopped: false }),
      withRepeat: (animation, repeat) => ({ ...animation, repeat }),
      cancelAnimation: clock => { if (clock.animation) clock.animation.stopped = true; },
    },
    'react-native': {
      Animated: { View: 'Animated' },
      Platform: { OS: 'ios' }, Pressable: 'Pressable',
      View: 'View', Text: 'Text', ScrollView: 'Scroll', Modal: 'Modal',
      StyleSheet: {
        create: value => value,
        absoluteFill: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 },
      },
      useWindowDimensions: () => ({ width: 390, height: 700 }),
      AppState: { currentState: 'background', addEventListener: (_, fn) => { change = fn; return { remove() {} }; } },
    },
    '@react-navigation/native': { useIsFocused: () => true },
    '../../../../components/ui/AppButton': 'Button',
    '../../../../components/ui/DialogCard': { __esModule: true, default: 'Card', DialogScrim: 'Scrim', getDialogMotionStyle() {} },
    '../../../../config/motion': load('config/motion.js', {}),
    '../../../../config/uiTokens': load('config/uiTokens.js', {}),
    '../../../../hooks/useAppTheme': () => ({ colors: {} }),
    '../../../../hooks/usePresence': mounted => ({ mounted }),
    '../../../../hooks/useReducedMotionPreference': () => reduced,
    '../../../../services/accountAccessService': { requestPremiumAccess: async (...args) => {
      calls.push(args);
      if (args[2] === 'grant') return firstReservation.promise;
      return { receipt: 'receipt' };
    } },
    '../../../../utils/haptics': { triggerHaptic: event => calls.push(event) },
    './orbitCatchFrames': load('pages/Settings/components/Premium/orbitCatchFrames.js', {}),
    '../../../../components/ui/blymShape': load('components/ui/blymShape.js', {}),
    'react-native-svg': { __esModule: true, default: 'Svg', G: 'G', Defs: 'Defs', Stop: 'Stop', Circle: 'Circle',
      Ellipse: 'Ellipse', LinearGradient: 'Gradient', RadialGradient: 'RadialGradient', Path: 'Path' },
  };
  mocks['./OrbitVectorMotion'] = load('pages/Settings/components/Premium/OrbitVectorMotion.jsx', mocks);
  const art = load('pages/Settings/components/Premium/OrbitIllustrations.jsx', mocks);
  mocks['./OrbitIllustrations'] = art;
  const welcome = load('pages/Settings/components/Premium/OrbitWelcome.jsx', {
    ...mocks, './OrbitCatch': load('pages/Settings/components/Premium/OrbitCatch.jsx', mocks),
  });
  const Notice = load('pages/Settings/components/Premium/PremiumNotice.jsx', {
    ...shared, './OrbitWelcome': welcome, '@react-native-async-storage/async-storage': {},
    '../../AccountAccessContext': { useAccountAccess: () => access },
  }).default;
  const render = canWelcome => React.createElement(Notice, { uid: 'owner', lang: 'uk', canWelcome });
  let tree;
  await act(async () => { tree = create(render(true)); });
  t.after(() => act(async () => tree.unmount()));
  assert.equal(tree.toJSON(), null);
  access.account.orbitWelcomeId = 'grant';
  await act(async () => tree.update(render(true)));
  assert.deepEqual(calls, []);
  await act(async () => change('active'));
  assert.deepEqual(calls, []);
  dialogVisible = false;
  await act(async () => tree.update(render(false)));
  assert.deepEqual(calls, []);
  await act(async () => tree.update(render(true)));
  assert.deepEqual(calls, [['owner', 'reserveOrbitWelcome', 'grant']]);
  const verified = { ...access.account };
  Object.assign(access, { checkingAccess: true, account: undefined, isPremium: false });
  await act(async () => tree.update(render(true)));
  await act(async () => firstReservation.resolve({ receipt: 'receipt' }));
  assert.equal(tree.toJSON(), null);
  await act(async () => change('background'));
  Object.assign(access, { checkingAccess: false, account: verified, isPremium: true });
  await act(async () => tree.update(render(true)));
  assert.equal(tree.toJSON(), null);
  await act(async () => change('active'));
  assert.deepEqual(calls, [['owner', 'reserveOrbitWelcome', 'grant']]);
  assert.equal(tree.root.findAllByType('Pressable').length, 0);
  assert.equal(tree.root.findAllByType('Text')[1].props.children, 'premium.lifetime');
  const paidUntil = Date.now() + 86400000;
  access.account = { ...verified, subscriptionUntil: paidUntil, renewing: true,
    savedOrbitDays: 30, premiumUntil: paidUntil + 30 * 86400000 };
  await act(async () => tree.update(render(true)));
  assert.equal(tree.root.findAllByType('Text')[1].props.children, 'premium.renews');
  access.account = verified;
  await act(async () => tree.update(render(true)));
  const scene = tree.root.findAllByType('Svg').find(svg => svg.findAllByType(art.Plum).length);
  assert.equal(scene.findAllByType(art.Star).length, 1);
  assert.equal(scene.findAllByType(art.Paw).length, 2);
  const flight = scene.findByProps({ transform: art.flightTransform });
  assert.ok(flight.findAllByType(art.Plum).every(cat => cat.props.mirrored));
  for (const tooth of ['M2 18L9 17Q8 26 2 18Z', 'M2 20L9 17L8 23Q7 26 5 24Z']) {
    assert.equal(flight.findByProps({ d: tooth }).props.transform, 'scale(-1 1)', 'Keep Plum’s left tooth on the same side as the cards');
  }
  assert.equal(flight.findAllByType(art.PlanetDisk).length, 1);
  assert.equal(scene.findAllByType(art.OpenPaw).length, 1);
  assert.equal(scene.findAllByType('Animated').length, 0);
  checkCatchMotion(flight, art, mocks['./OrbitVectorMotion'].MovingGroup, mocks['./orbitCatchFrames'].CATCH_MS);
  const poses = scene.findAllByType('G').map(group => group.props.transform).filter(Array.isArray);
  assert.ok(poses.every(matrix => matrix.length === 6 && matrix.every(Number.isFinite)));
  const final = mocks['./orbitCatchFrames'].frames.at(-1);
  for (const part of ['body', 'planet', 'star', 'right', 'left']) {
    const [x, y] = final[part];
    assert.ok(poses.some(matrix => matrix[4] === x && matrix[5] === y), part);
  }
  await act(async () => tree.root.findByType('Modal').props.onShow());
  access.account = { premiumUntil: 'lifetime' };
  await act(async () => tree.update(render(true)));
  assert.equal(tree.root.findAllByType('Modal').length, 1, 'Confirmation must not interrupt the dialog');
  await act(async () => tree.root.findByType('Button').props.onPress());
  access.account = verified;
  await act(async () => tree.update(render(true)));
  assert.equal(tree.toJSON(), null);
  assert.deepEqual(calls, [['owner', 'reserveOrbitWelcome', 'grant'], 'success', ['owner', 'confirmOrbitWelcome', 'receipt']]);
  assert.equal(stages.length, 0);
  assert.equal(loops.length, 0);

  t.mock.timers.enable({ apis: ['setTimeout'] });
  reduced = false;
  access.account.orbitWelcomeId = 'second';
  mocks['react-native'].AppState.currentState = 'active';
  await act(async () => tree.update(render(true)));
  await act(async () => tree.root.findByType('Modal').props.onShow());
  const galaxy = tree.root.findByType('Card').findAllByType('View')
    .find(view => view.findAllByType('RadialGradient').length);
  const galaxyStyle = Object.assign({}, ...[galaxy.props.style].flat());
  assert.equal(galaxyStyle.position, 'absolute', 'The galaxy must not push the animation below the card');
  assert.deepEqual([galaxyStyle.left, galaxyStyle.top, galaxyStyle.right, galaxyStyle.bottom], [0, 0, 0, 0]);
  assert.equal(stages[0].duration, mocks['./orbitCatchFrames'].END_MS);
  assert.equal(stages[0].to, mocks['./orbitCatchFrames'].END_MS);
  assert.equal(calls.at(-1)[1], 'confirmOrbitWelcome');
  await act(async () => t.mock.timers.tick(279));
  assert.equal(calls.at(-1)[1], 'confirmOrbitWelcome');
  await act(async () => t.mock.timers.tick(1));
  assert.equal(calls.at(-1), 'open');
  await act(async () => t.mock.timers.tick(1720 - 280));
  assert.equal(calls.at(-1), 'swipe');
  await act(async () => t.mock.timers.tick(mocks['./orbitCatchFrames'].CATCH_MS - 1720 - 1));
  assert.equal(calls.at(-1), 'swipe');
  await act(async () => t.mock.timers.tick(1));
  assert.equal(calls.at(-1), 'success');
  await act(async () => tree.root.findByType('Pressable').props.onPress());
  assert.equal(tree.root.findAllByType('Pressable').length, 0);
  await act(async () => t.mock.timers.tick(mocks['./orbitCatchFrames'].END_MS));
  assert.equal(stages.length, 1);
  assert.equal(calls.filter(event => event === 'success').length, 2);

  const nextWelcome = async id => {
    access.account.orbitWelcomeId = id;
    await act(async () => tree.update(render(true)));
    await act(async () => tree.root.findByType('Modal').props.onShow());
    return calls.length;
  };
  const skipped = await nextWelcome('skip-early');
  await act(async () => tree.root.findByType('Pressable').props.onPress());
  await act(async () => t.mock.timers.tick(mocks['./orbitCatchFrames'].END_MS));
  assert.deepEqual(calls.slice(skipped), ['success']);
  assert.equal(loops.length, 2);

  const dismissed = await nextWelcome('dismiss-early');
  await act(async () => tree.root.findByType('Modal').props.onRequestClose());
  await act(async () => t.mock.timers.tick(mocks['./orbitCatchFrames'].END_MS));
  assert.deepEqual(calls.slice(dismissed), []);

  const background = await nextWelcome('background');
  mocks['react-native'].AppState.currentState = 'background';
  await act(async () => t.mock.timers.tick(mocks['./orbitCatchFrames'].END_MS));
  assert.deepEqual(calls.slice(background), []);
  assert.equal(tree.root.findAllByType('Pressable').length, 0);

  mocks['react-native'].AppState.currentState = 'active';
  const normal = await nextWelcome('full');
  const intro = stages.at(-1);
  const count = stages.length;
  assert.ok(loops.every(loop => loop.stopped));
  for (const stop of tree.root.findAllByType('Stop')) {
    assert.match(String(stop.props.offset), /^(0(\.\d+)?|1)$/);
  }
  await act(async () => t.mock.timers.tick(intro.duration));
  assert.equal(loops.length, 2);
  await act(async () => intro.finish(true));
  assert.equal(loops.length, 3);
  assert.equal(loops.at(-1).repeat, -1);
  assert.equal(loops.at(-1).duration, 4800);
  await act(async () => t.mock.timers.tick(loops.at(-1).duration * 3));
  await act(async () => change('background'));
  assert.equal(loops.at(-1).stopped, true);
  await act(async () => change('active'));
  assert.equal(loops.at(-1).stopped, false);
  await act(async () => tree.root.findByType('Button').props.onPress());
  assert.equal(loops.at(-1).stopped, true);
  assert.equal(stages.length, count);
  assert.deepEqual(calls.slice(normal), ['open', 'swipe', 'success']);

  mocks['react-native'].Platform.OS = 'android';
  mocks['./OrbitVectorMotion'] = load('pages/Settings/components/Premium/OrbitVectorMotion.jsx', mocks);
  const androidArt = load('pages/Settings/components/Premium/OrbitIllustrations.jsx', mocks);
  const Catch = load('pages/Settings/components/Premium/OrbitCatch.jsx', { ...mocks, './OrbitIllustrations': androidArt }).default;
  await act(async () => tree.update(React.createElement(Catch, { reduced: true, lang: 'uk' })));
  const { FlightLayer, MovingGroup } = mocks['./OrbitVectorMotion'];
  assert.equal(tree.root.findAllByType(MovingGroup).length, 0, 'No per-frame SVG updates in the Android scene');
  for (const part of [androidArt.Plum, androidArt.Star, androidArt.OrbitMoon, androidArt.OrbitRing]) {
    assert.equal(tree.root.findAllByType('Svg').filter(svg => svg.findAllByType(part).length).length, 1);
  }
  const layers = tree.root.findAllByType(FlightLayer);
  for (const part of ['body', 'planet', 'star', 'right', 'left']) {
    const [x, y, angle, sx = 1, sy = sx] = final[part];
    const layer = layers.find(node => node.props.motion.transform?.[0].translateX === x
      && node.props.motion.transform[1].translateY === y);
    assert.deepEqual(layer.props.motion.transform, [
      { translateX: x }, { translateY: y }, { rotate: angle + 'deg' }, { scaleX: sx }, { scaleY: sy },
    ], part);
  }
});

test('background photos stay on the device and only generated cache files are deleted', async () => {
  const store = new Map();
  const removed = [];
  const source = 'file:///photos/image.png';
  const result = { uri: 'file:///cache/smaller.jpeg', base64: 'test' };
  const service = load('services/studyBackground.js', {
    '@react-native-async-storage/async-storage': { setItem: async (k, v) => store.set(k, v),
      getItem: async k => store.get(k), removeItem: async k => store.delete(k),
      multiRemove: async keys => keys.forEach(k => store.delete(k)) },
    'expo-file-system/legacy': { cacheDirectory: 'file:///cache/', deleteAsync: async uri => removed.push(uri) },
    'expo-image-picker': { launchImageLibraryAsync: async () => ({ assets: [{ uri: source, width: 500, height: 1800 }] }) },
    'expo-image-manipulator': { SaveFormat: { JPEG: 'jpeg' }, manipulateAsync: async (input, actions) => {
      assert.equal(input, source);
      assert.deepEqual(actions, [{ resize: { height: 1280 } }]);
      return result;
    } },
    '../utils/studyBackground': load('utils/studyBackground.js', {}),
  });
  await service.saveStudyBackground('one', 'all', await service.pickStudyBackground());
  assert.equal(store.get('planit_background:one'), 'data:image/jpeg;base64,test');
  assert.equal(await service.readStudyBackground('one', 'all'), 'data:image/jpeg;base64,test');
  assert.equal(await service.readStudyBackground('two', 'all'), null);
  await service.saveStudyBackground('one', 'tasks', 'data:image/jpeg;base64,tasks');
  assert.equal(store.get('planit_background:one:tasks'), 'data:image/jpeg;base64,tasks');
  assert.equal(service.peekStudyBackground('one', 'tasks'), 'data:image/jpeg;base64,tasks');
  assert.equal(service.peekStudyBackground('one', 'settings'), undefined);
  await service.saveStudyBackground('one', 'all', null);
  assert.equal(await service.readStudyBackground('one', 'all'), null);
  await service.clearStudyBackgrounds('one');
  assert.equal(store.has('planit_background:one:tasks'), false);
  assert.equal(await service.readStudyBackground('one', 'tasks'), null);
  result.uri = source;
  result.base64 = 'a'.repeat(1500001);
  await assert.rejects(service.pickStudyBackground(), /invalid_background/);
  assert.deepEqual(removed, ['file:///cache/smaller.jpeg']);
});

function mountTabBackdrop(t, state, photos) {
  const animations = [];
  class Value { constructor(value) { this.value = value; } }
  const { StudyBackdrop } = load('components/StudyBackground.jsx', {
    'react-native': {
      View: 'View', Platform: { OS: 'ios' }, StyleSheet: { absoluteFill: {} },
      Animated: {
        Value, View: 'AnimatedView', multiply: (fade, look) => ({ fade, look }),
        timing: (value, config) => ({ start: done => animations.push({ value, config, done }) }),
      },
    },
    'expo-image': { Image: 'Image' },
    '../config/motion': load('config/motion.js', {}),
    './ThemeLandscape': 'Landscape',
    '../context/ScheduleProvider': {
      useScheduleData: () => ({ user: { uid: 'me' }, global: { appearance: state.appearance } }),
      useScheduleLayout: () => ({ orbitAnimations: state.orbitAnimations ?? true }),
    },
    '../hooks/useReducedMotionPreference': { __esModule: true, default: () => false },
    '../services/studyBackground': { peekStudyBackground: (uid, slot) => photos[slot], readStudyBackground: async () => null },
    '../utils/studyBackground': load('utils/studyBackground.js', {}),
  });
  let tree;
  const show = (screen, landscape) => act(async () => {
    const element = React.createElement(StudyBackdrop, { screen, landscape });
    if (tree) tree.update(element); else tree = create(element);
  });
  const finish = () => act(async () => animations.splice(0).forEach(({ value, config, done }) => {
    value.value = config.toValue;
    done?.({ finished: true });
  }));
  t.after(() => act(async () => tree.unmount()));
  return { root: () => tree.root, show, finish, animations };
}

test('the tab photo layer keeps one photo across tabs and fades between different ones', async t => {
  const photos = { all: 'data:image/jpeg;base64,all', tasks: 'data:image/jpeg;base64,tasks' };
  const state = { appearance: { background: 1 } };
  const { root, show, finish, animations } = mountTabBackdrop(t, state, photos);
  const layers = () => root().findAllByType('AnimatedView').map(node => ({
    uri: node.findByType('Image').props.source.uri, fade: node.props.style[1].opacity.fade.value,
    look: node.props.style[1].opacity.look.value, node,
  }));
  await show('schedule');
  await finish();
  assert.deepEqual(layers().map(({ uri, fade, look }) => [uri, fade, look]), [[photos.all, 1, 0.14]], 'the first photo is there at once');
  const first = layers()[0].node;

  await show('tasks');
  await finish();
  assert.equal(layers().length, 1);
  assert.equal(layers()[0].node, first, 'a tab with the same photo keeps it instead of drawing it again');

  state.appearance = { ...state.appearance, screenBackgrounds: { tasks: { source: 'shared', opacity: 0.5 } } };
  await show('tasks');
  assert.equal(layers()[0].node, first);
  await finish();
  assert.equal(layers()[0].look, 0.5, 'another visibility of the same photo eases in place');

  state.appearance = { ...state.appearance, screenBackgrounds: { tasks: { source: 'own', background: 2 } } };
  await show('tasks');
  assert.deepEqual(animations.filter(({ value, config }) => value.value !== config.toValue).map(({ config }) => config.toValue).sort(), [0, 1]);
  assert.deepEqual(layers().map(({ uri }) => uri), [photos.all, photos.tasks], 'the old photo fades out under the new one');
  assert.equal(layers()[1].fade, 0);
  await finish();
  assert.deepEqual(layers().map(({ uri, fade }) => [uri, fade]), [[photos.tasks, 1]]);

  state.appearance = { ...state.appearance, screenBackgrounds: { tasks: { source: 'none' } } };
  await show('tasks');
  await finish();
  assert.equal(layers().length, 0, 'a tab without a photo fades the photo out');
});

test('one landscape spans the tabs, respects screen settings and yields to device photos', async t => {
  const photos = { all: 'data:image/jpeg;base64,all', tasks: 'data:image/jpeg;base64,tasks' };
  const state = { appearance: { backgroundStyle: { opacity: 0.4, saturation: 1.3 } } };
  const { root, show, finish } = mountTabBackdrop(t, state, photos);
  const visit = async screen => { await show(screen, 'aurora'); await finish(); };
  const landscape = () => root().findByType('Landscape');
  const opacity = () => root().findByType('AnimatedView').props.style[1].opacity.look.value;

  await visit('schedule');
  const first = landscape();
  assert.equal(first.props.name, 'aurora');
  assert.equal(first.props.animate, true);
  assert.equal(opacity(), 0.4);
  assert.equal(Object.assign({}, ...first.props.style).filter, 'saturate(1.3)');
  for (const screen of ['tasks', 'assistant', 'settings']) {
    await visit(screen);
    assert.equal(landscape(), first, screen);
  }

  state.orbitAnimations = false;
  state.appearance.screenBackgrounds = { assistant: { source: 'shared', opacity: 0.25 } };
  await visit('assistant');
  assert.equal(landscape(), first);
  assert.equal(landscape().props.animate, false);
  assert.equal(opacity(), 0.25);

  state.appearance.background = 1;
  state.appearance.screenBackgrounds = {
    tasks: { source: 'own', background: 2 },
    assistant: { source: 'own', background: 3, saturation: 0 },
    settings: { source: 'none' },
  };
  for (const [screen, uri] of [['schedule', photos.all], ['tasks', photos.tasks]]) {
    await visit(screen);
    assert.equal(root().findByType('Image').props.source.uri, uri);
    assert.equal(root().findAllByType('Landscape').length, 0);
  }
  await visit('assistant');
  assert.equal(landscape().props.name, 'aurora', 'no local copy of the chosen photo');
  assert.equal(Object.assign({}, ...landscape().props.style).filter, 'saturate(0)');
  await visit('settings');
  assert.equal(root().findAllByType('AnimatedView').length, 0);
});

test('web checkout uses a localized Paddle monthly offer and only server verification can grant access', async t => {
  const { Purchases, ErrorCode } = await import('@revenuecat/purchases-js');
  const saved = process.env.EXPO_PUBLIC_REVENUECAT_WEB_KEY;
  t.after(() => {
    if (saved === undefined) delete process.env.EXPO_PUBLIC_REVENUECAT_WEB_KEY;
    else process.env.EXPO_PUBLIC_REVENUECAT_WEB_KEY = saved;
  });
  const auth = { currentUser: { uid: 'alice' } };
  const priceId = 'pri_01hv8y5ehszzq0yv20ttx3166y';
  const product = { identifier: priceId, normalPeriodDuration: 'P1M', defaultSubscriptionOption: {},
    currentPrice: { amountMicros: 300000000, currency: 'JPY', formattedPrice: '￥300' } };
  const item = { product };
  let account;
  let errorCode;
  let payments = 0;
  let active = false;
  let taken = false;
  let offline = false;
  let invalidations = 0;
  const sdk = {
    invalidateOfferingsCache: () => { invalidations++; },
    getAppUserId: () => account,
    changeUser: async id => { account = id; },
    getOfferings: async () => ({ current: { monthly: item } }),
    purchase: async options => {
      assert.equal(options.rcPackage, item);
      assert.equal(options.selectedLocale, 'uk');
      assert.equal(options.customerEmail, undefined);
      payments++;
      if (errorCode != null) throw { errorCode };
      return { customerInfo: { entitlements: { active: { premium: {} } } } };
    },
  };
  t.mock.method(Purchases, 'isConfigured', () => Boolean(account));
  t.mock.method(Purchases, 'getSharedInstance', () => sdk);
  t.mock.method(Purchases, 'configure', options => {
    assert.deepEqual(options.flags, { autoCollectUTMAsMetadata: false, collectAnalyticsEvents: false });
    account = options.appUserId;
    return sdk;
  });
  const calls = [];
  const requestPremiumAccess = async (uid, action, id) => {
    calls.push([uid, action, id]);
    if (action === 'prepareWeb') return { billingId: 'account-' + uid, priceId };
    if (action === 'sync' && offline) throw new Error('offline');
    if (action === 'sync') return { active };
    if (action === 'closeWeb') return { ok: true };
    assert.equal(action, 'checkoutWeb');
    assert.equal(id, priceId);
    return taken ? { pending: true } : { billingId: 'account-' + uid, checkoutId: 'flow' };
  };
  const loadStore = () => load('services/premiumStore.web.js', {
    '../config/firebase': { auth }, './accountAccessService': { requestPremiumAccess },
  });
  for (const key of ['', 'goog_wrong', 'pdl_live_apikey_secret']) {
    process.env.EXPO_PUBLIC_REVENUECAT_WEB_KEY = key;
    assert.equal(loadStore().storeAvailable, false);
  }
  process.env.EXPO_PUBLIC_REVENUECAT_WEB_KEY = 'pdl_publictestkey';
  const store = loadStore();
  assert.equal(store.storeAvailable, true);
  const offer = await store.monthlyOffer('alice');
  assert.equal(offer.price, new Intl.NumberFormat(undefined, {
    style: 'currency', currency: 'JPY', currencyDisplay: 'code',
  }).format(300));
  assert.equal(offer.billingId, 'account-alice');
  product.normalPeriodDuration = 'P1Y';
  await assert.rejects(store.monthlyOffer('alice'), /store_unavailable/);
  product.normalPeriodDuration = 'P1M';
  product.identifier = 'different';
  await assert.rejects(store.monthlyOffer('alice'), /store_unavailable/);
  product.identifier = priceId;
  product.defaultSubscriptionOption.trial = {};
  await assert.rejects(store.monthlyOffer('alice'), /store_unavailable/);
  product.defaultSubscriptionOption.trial = null;
  const pay = () => store.completePurchase('alice', offer, 'uk');
  product.currentPrice.amountMicros = 400000000;
  await assert.rejects(pay(), /offer_changed/);
  assert.equal(invalidations, 1);
  product.currentPrice.amountMicros = 300000000;
  taken = true;
  assert.equal(await pay(), 'checkout_open');
  assert.equal(payments, 0);
  taken = false;
  errorCode = ErrorCode.UserCancelledError;
  assert.equal(await pay(), 'cancelled');
  assert.deepEqual(calls.at(-1), ['alice', 'closeWeb', 'flow']);
  errorCode = ErrorCode.PurchaseNotAllowedError;
  assert.equal(await pay(), 'web_declined');
  errorCode = ErrorCode.PaymentPendingError;
  assert.equal(await pay(), 'pending');
  assert.equal(calls.at(-1)[1], 'sync');
  errorCode = null;
  assert.deepEqual(await Promise.all([pay(), pay()]), ['pending', 'pending']);
  assert.equal(payments, 4);
  assert.equal(await store.completePurchase('alice', null), 'not_found');
  active = true;
  assert.equal(await store.completePurchase('alice', null), 'active');
  assert.equal(payments, 4);
  // Paddle may have completed the payment when the SDK times out waiting for confirmation.
  for (const code of [ErrorCode.UnknownError, ErrorCode.NetworkError, ErrorCode.StoreProblemError]) {
    errorCode = code;
    const start = calls.length;
    assert.equal(await pay(), 'active');
    assert.deepEqual(calls.slice(start).map(([, action]) => action), ['prepareWeb', 'checkoutWeb', 'sync']);
  }
  active = false;
  errorCode = ErrorCode.UnknownError;
  assert.equal(await pay(), 'checkout_open');
  assert.equal(calls.at(-1)[1], 'sync');
  offline = true;
  assert.equal(await pay(), 'checkout_open');
  await assert.rejects(store.completePurchase('alice', null), /offline/);
  assert.equal(payments, 9);
  auth.currentUser = { uid: 'bob' };
  await assert.rejects(pay(), /account_changed/);
  await assert.rejects(store.completePurchase('bob', offer, 'uk'), /offer_changed/);
  assert.equal(payments, 9);
  assert.equal(account, 'account-bob');
});

test('iOS and Android start the account trial even when native purchases are unavailable', async t => {
  for (const platform of ['ios', 'android']) {
    let access = { account: { trialAvailable: true, webBillingAvailable: true, webPriceId: 'monthly' } };
    const { tree, button, calls, render } = await mountPremiumScreen(t, () => access, {}, platform);
    assert.ok(tree.root.findByProps({ children: 'premium.trial_account' }));
    assert.ok(tree.root.findByProps({ children: 'premium.no_card' }));
    assert.equal(tree.root.findAllByProps({ children: 'premium.mobile_purchase_unavailable' }).length, 0);
    assert.equal(button('₴79'), undefined);
    await act(async () => button('premium.try').onPress());
    assert.deepEqual(calls, [['owner', 'trial'], 'refresh']);
    const until = Date.now() + 7 * 86400000;
    access = { account: { trialUntil: until, premiumUntil: until }, isPremium: true };
    await act(async () => tree.update(render()));
    assert.equal(button('premium.try'), undefined);
    assert.ok(tree.root.findByProps({ children: 'premium.trial_ends_automatically' }));
  }
});

test('a web-only purchase offer does not imply trial eligibility on mobile', async t => {
  for (const platform of ['ios', 'android']) {
    const account = { webBillingAvailable: true, webPriceId: 'monthly' };
    const { tree, button } = await mountPremiumScreen(t, () => ({ account }), {}, platform);
    assert.ok(tree.root.findByProps({ children: 'premium.mobile_purchase_unavailable' }));
    assert.equal(button('premium.try'), undefined);
    assert.equal(button('₴79'), undefined);
  }
});

test('Android explains paused sales while keeping purchase restoration available', async t => {
  const account = { billingAvailable: true, storeProducts: { play_store: null } };
  const { tree, button } = await mountPremiumScreen(t, () => ({ account }), {}, 'android');
  assert.ok(tree.root.findByProps({ children: 'premium.google_sales_paused' }));
  assert.ok(button('premium.restore'));
  assert.equal(button('₴79'), undefined);
});

test('the native trial explains automatic expiry only without a separate subscription', async t => {
  const until = Date.now() + 3 * 86400000;
  let account = { trialUntil: until, premiumUntil: until };
  const { tree, render } = await mountPremiumScreen(t, () => ({ account, isPremium: true }), {}, 'android');
  const notices = () => tree.root.findAllByProps({ children: 'premium.trial_ends_automatically' });
  assert.equal(notices().length, 1);
  account = { ...account, subscriptionStore: 'play_store', subscriptionUntil: until - 1000, renewing: true };
  await act(async () => tree.update(render()));
  assert.equal(notices().length, 0);
});

test('the web trial starts without checkout or a payment method', async t => {
  const account = { webBillingAvailable: true, webPriceId: 'monthly', trialAvailable: true };
  const { tree, button, calls } = await mountPremiumScreen(t, () => ({ account }), {}, 'web');
  const offer = tree.root.findAll(node => node.type === 'Text' || node.type === 'Button')
    .map(node => node.props.label ?? node.props.children);
  const notice = offer.indexOf('premium.trial_account');
  assert.ok(notice > 0);
  assert.equal(offer.includes('premium.mobile_purchase_unavailable'), false);
  assert.ok(notice < offer.indexOf('premium.try') && notice < offer.indexOf('₴79'));
  assert.ok(button('₴79'));
  await act(async () => button('premium.try').onPress());
  assert.deepEqual(calls, [['owner', 'trial'], 'refresh']);
});

test('Orbit measures the web pane before onLayout and keeps the offer in place while pricing loads', async t => {
  const until = Date.now() + 7 * 86400000;
  const account = { webBillingAvailable: true, webPriceId: 'monthly', webTrialUpgrade: true, trialUntil: until, premiumUntil: until };
  const price = Promise.withResolvers();
  const { tree, button, resize, calls, illustrations } = await mountPremiumScreen(t, () => ({ account, isPremium: true }), {}, 'web',
    { uid: 'owner' }, { embedded: true, paneWidth: 918, monthlyOffer: () => price.promise });
  assert.equal(tree.root.findAllByProps({ label: 'premium.exclusive_app_icons' }).length, 0);
  const sky = () => tree.root.findByType(illustrations.OrbitSky).findByType('SvgGradient').parent.parent.props.viewBox;
  assert.equal(sky(), '0 0 1000 320');
  assert.equal(tree.root.findAllByType('Scroll').length, 0);
  const buy = tree.root.findByProps({ label: 'premium.web_price_loading' });
  assert.equal(buy.props.disabled, true);
  assert.equal(buy.props.loading, true);
  await act(async () => buy.props.onPress());
  assert.deepEqual(calls, []);
  const terms = tree.root.findByProps({ children: 'premium.web_renewal' });
  const check = tree.root.findByProps({ label: 'premium.web_check' });
  await act(async () => price.resolve({ price: '₴79' }));
  assert.equal(buy.props.label, '₴79');
  assert.equal(button('₴79').loading, false);
  assert.equal(button('₴79').disabled, false);
  assert.equal(tree.root.findByProps({ children: 'premium.web_renewal' }), terms);
  assert.equal(tree.root.findByProps({ label: 'premium.web_check' }), check);
  await resize(0);
  assert.equal(sky(), '0 0 1000 320');
  await resize(358);
  assert.equal(sky(), '0 0 390 280');
});

test('a failed Orbit price request can be retried without opening checkout', async t => {
  const account = { webBillingAvailable: true, webPriceId: 'monthly' };
  const monthlyOffer = t.mock.fn(async () => ({ price: '₴79' }));
  monthlyOffer.mock.mockImplementationOnce(async () => { throw new Error('offline'); });
  const { tree, button, calls } = await mountPremiumScreen(t, () => ({ account }), {}, 'web', { uid: 'owner' }, { monthlyOffer });
  assert.ok(tree.root.findByProps({ children: 'premium.web_price_error' }));
  assert.equal(button('premium.web_price_loading'), undefined);
  assert.equal(button('₴79'), undefined);
  await act(async () => button('common.retry').onPress());
  assert.equal(monthlyOffer.mock.callCount(), 2);
  assert.equal(button('₴79').disabled, false);
  assert.equal(button('common.retry'), undefined);
  assert.deepEqual(calls, []);
});

test('web trial lets the user subscribe immediately or review both documents', async t => {
  const until = Date.now() + 86400000;
  const account = { webBillingAvailable: true, webPriceId: 'monthly', trialUntil: until, premiumUntil: until };
  let access = { account, isPremium: true };
  const { tree, render, button, calls } = await mountPremiumScreen(t, () => access, {}, 'web');
  assert.equal(button('₴79'), undefined);
  access = { ...access, account: { ...account, webTrialUpgrade: true } };
  await act(async () => tree.update(render()));
  assert.ok(button('₴79'));
  assert.equal(button('premium.try'), undefined);
  assert.ok(tree.root.findAllByType('Text').some(node => node.props.children === 'premium.web_upgrade'));
  assert.equal(tree.root.findAllByProps({ children: 'premium.trial_account' }).length, 0);
  assert.ok(tree.root.findByProps({ children: 'premium.web_trial' }));
  assert.equal(tree.root.findAllByProps({ children: 'premium.days_left' }).length, 0);
  const links = tree.root.findAllByType('Pressable').filter(node => node.props.accessibilityRole === 'link');
  assert.equal(links.length, 3);
  links.forEach(node => node.props.onPress());
  assert.deepEqual(calls, [['LegalDocument', { documentType: 'terms' }], ['LegalDocument', { documentType: 'privacy' }], 'https://planitflow.com/uk/wiki/provider']);
  await act(async () => button('₴79').onPress());
  assert.deepEqual(calls.at(-2), ['owner', { price: '₴79' }]);
  assert.equal(tree.root.findAllByType('Text').some(node => node.props.children === 'premium.activated'), false);
  access = { ...access, purchasePending: true };
  await act(async () => tree.update(render()));
  assert.equal(button('₴79'), undefined);
  assert.ok(button('premium.web_check'));
  assert.equal(tree.root.findByType('Usage').props.isPremium, true);
});

test('web payment rows keep Paddle refund support available after expiry without initiating a payment', async t => {
  const previous = global.window;
  global.window = new EventTarget();
  t.after(() => { if (previous === undefined) delete global.window; else global.window = previous; });
  const calls = [];
  const account = { webBillingAvailable: true, webBillingHistory: true };
  let access = { account: { ...account, subscriptionStore: 'paddle', billingIssue: true } };
  const { tree, button, render, calls: links } = await mountPremiumScreen(t, () => access, {
    manageWebSubscription: async (...args) => calls.push(args),
    requestPremiumAccess: async () => ({ active: false }),
  }, 'web');
  const row = key => tree.root.findAllByType('Row').find(node => node.props.label === 'premium.' + key)?.props;
  assert.equal(row('web_update_method').desc, 'premium.web_overdue');
  await act(async () => row('web_update_method').onPress());
  await act(async () => row('web_methods').onPress());
  assert.deepEqual(calls, [['owner', 'updatePaymentWeb'], ['owner', 'methodsWeb']]);
  access = { account, purchasePending: true };
  await act(async () => tree.update(render()));
  assert.equal(row('web_update_method'), undefined);
  assert.equal(row('web_methods').desc, 'premium.web_history_hint');
  assert.equal(button('premium.web_manage_methods'), undefined);
  access = { account };
  await act(async () => tree.update(render()));
  assert.equal(row('web_update_method'), undefined);
  await act(async () => button('premium.web_manage_methods').onPress());
  assert.deepEqual(calls.at(-1), ['owner', 'methodsWeb']);
  assert.equal(row('web_refund').accessibilityHint, 'premium.web_refund_hint');
  const beforeRefund = links.length;
  await act(async () => row('web_refund').onPress());
  assert.deepEqual(links.slice(beforeRefund), []);
  assert.equal(tree.root.findByType('RefundSheet').props.uid, 'owner');
  await act(async () => tree.root.findByType('RefundSheet').props.onClose());
  assert.equal(calls.length, 3);
  access = { account: { webBillingAvailable: true, trialUntil: Date.now() + 86400000 }, isPremium: true };
  await act(async () => tree.update(render()));
  assert.equal(row('web_refund'), undefined);
});

test('Orbit distinguishes saved days from lifetime access and warns only about active renewal', async t => {
  const previous = global.window;
  global.window = new EventTarget();
  t.after(() => { if (previous === undefined) delete global.window; else global.window = previous; });
  const i18n = load('utils/i18n.js', { '../locales/uk.js': load('locales/uk.js', {}), '../locales/en.js': load('locales/en.js', {}) });
  const until = Date.now() + 20 * 86400000;
  for (const [lang, platform, store, manage, expected] of [
    ['uk', 'android', 'play_store', 'manage_google', '30 невикористаних днів Orbit'],
    ['en', 'web', 'paddle', 'web_cancel', '30 unused days of Orbit'],
  ]) {
    const paid = { subscriptionStore: store, subscriptionUntil: until, renewing: true, billingLinked: true,
      billingAvailable: true, webBillingAvailable: true };
    const gift = { ...paid, savedOrbitDays: 30, premiumUntil: until + 30 * 86400000 };
    let account = gift;
    const { button, tree, render, resize } = await mountPremiumScreen(t, () => ({ isPremium: true, account }), {
      requestPremiumAccess: async () => ({ active: account.subscriptionUntil > Date.now() }),
    }, platform, { uid: 'owner' }, { i18n, lang });
    const update = async next => {
      account = next;
      await act(async () => tree.update(render()));
    };
    const date = value => new Date(value).toLocaleDateString(i18n.getLocale(lang), { year: 'numeric', month: 'long', day: 'numeric' });
    const copy = (key, values) => i18n.t('premium.' + key, lang, values);
    const visible = text => tree.root.findAllByType('Text').some(node => node.props.children === text);
    assert.ok(visible(expected));
    assert.ok(visible(copy('saved_days_start')));
    assert.ok(visible(copy('renews', { date: date(until) })));
    assert.ok(!visible(copy('until', { date: date(gift.premiumUntil) })));
    assert.ok(visible(copy('grant_renewal')));
    assert.ok(button(copy(manage)));
    await resize(930);
    await update({ ...gift, renewing: false });
    assert.ok(visible(expected));
    assert.ok(visible(copy('subscription_until', { date: date(until) })));
    assert.ok(!visible(copy('grant_renewal')));
    const lifetime = { ...paid, premiumUntil: 'lifetime' };
    await update(lifetime);
    assert.ok(visible(copy('lifetime_paid')));
    assert.ok(visible(copy('grant_renewal')));
    assert.ok(button(copy(manage)));
    assert.ok(!visible(expected));
    for (const change of [{ renewing: false }, { billingIssue: true }, { autoResumeAt: until }]) {
      await update({ ...lifetime, ...change });
      assert.ok(!visible(copy('grant_renewal')));
    }
    await update({ ...paid, premiumUntil: until });
    assert.ok(!visible(copy('grant_renewal')));
    await update({ premiumUntil: gift.premiumUntil });
    assert.ok(!visible(copy('saved_days_start')));
    assert.ok(visible(copy('until', { date: date(gift.premiumUntil) })));
  }
});

test('Orbit explains card removal after cancellation and expiry and opens only the signed-in Paddle portal', async t => {
  const previous = global.window;
  global.window = new EventTarget();
  t.after(() => { if (previous === undefined) delete global.window; else global.window = previous; });
  const i18n = load('utils/i18n.js', { '../locales/uk.js': load('locales/uk.js', {}), '../locales/en.js': load('locales/en.js', {}) });
  const until = Date.now() + 7 * 86400000;
  for (const lang of ['uk', 'en']) {
    const history = { webBillingAvailable: true, webBillingHistory: true, billingLinked: true };
    const account = { ...history, subscriptionStore: 'paddle', subscriptionUntil: until, premiumUntil: until, renewing: false };
    let access = { isPremium: true, account };
    const portal = t.mock.fn(async () => {});
    const { button, tree, render, resize } = await mountPremiumScreen(t, () => access, {
      requestPremiumAccess: async () => ({ active: access.account.subscriptionUntil > Date.now() }), manageWebSubscription: portal,
    }, 'web', { uid: 'owner' }, { i18n, lang });
    const copy = (key, values) => i18n.t('premium.' + key, lang, values);
    const hasText = text => tree.root.findAllByType('Text').some(node => node.props.children === text);
    const manage = () => button(copy('web_manage_methods'));
    const date = new Date(until).toLocaleDateString(i18n.getLocale(lang), { year: 'numeric', month: 'long', day: 'numeric' });
    assert.ok(hasText(copy('web_renewal_off')));
    assert.ok(hasText(copy('web_renewal_off_info', { date })));
    assert.ok(copy('web_renewal_off_info', { date }).includes(date));
    assert.equal(manage().accessibilityHint, copy('web_methods_portal'));
    assert.equal(manage().fullWidth, true);
    await act(async () => manage().onPress());
    await resize(930);
    access = { account: { ...history, premiumEnded: true } };
    await act(async () => tree.update(render()));
    assert.equal(hasText(copy('web_renewal_off')), false);
    assert.ok(hasText(copy('web_term_ended')));
    assert.ok(hasText(copy('web_term_ended_info')));
    assert.equal(manage().fullWidth, false);
    assert.equal(hasText(copy('web_access_remains')), false);
    const trialNotice = copy('web_trial_remains', { date });
    assert.ok(trialNotice.includes(date));
    assert.equal(hasText(trialNotice), false);
    access = { isPremium: true, account: { ...history, trialUntil: until, premiumUntil: until } };
    await act(async () => tree.update(render()));
    assert.ok(hasText(copy('web_term_ended')));
    assert.ok(hasText(trialNotice));
    assert.equal(hasText(copy('web_access_remains')), false);
    assert.ok(hasText(copy('web_term_ended_info')));
    assert.ok(manage());
    access = { isPremium: true, account: { ...history, trialUntil: until, premiumUntil: 'lifetime' } };
    await act(async () => tree.update(render()));
    assert.ok(hasText(copy('web_term_ended')));
    assert.ok(hasText(copy('web_access_remains')));
    assert.equal(hasText(trialNotice), false);
    assert.equal(tree.root.findAllByProps({ label: copy('web_methods') }).length, 0);
    await act(async () => manage().onPress());
    assert.deepEqual(portal.mock.calls.map(call => call.arguments), [['owner', 'methodsWeb'], ['owner', 'methodsWeb']]);

    for (const patch of [{ renewing: true }, { renewing: undefined }, { billingIssue: true }, { autoResumeAt: until }]) {
      access = { isPremium: true, account: { ...account, ...patch } };
      await act(async () => tree.update(render()));
      assert.equal(manage(), undefined);
    }
    for (const patch of [{ webBillingHistory: false }, { billingIssue: true }, { autoResumeAt: until }]) {
      access = { account: { ...history, premiumEnded: true, ...patch } };
      await act(async () => tree.update(render()));
      assert.equal(hasText(copy('web_term_ended')), false);
    }
  }
});

test('web restore, paid management and portal return never start a second checkout', async t => {
  const previous = global.window;
  const events = new EventTarget();
  global.window = events;
  t.after(() => { if (previous === undefined) delete global.window; else global.window = previous; });
  const actions = [];
  let access = { account: { billingAvailable: true } };
  const { button, tree, render, calls } = await mountPremiumScreen(t, () => access, {
    manageWebSubscription: async uid => actions.push(['portal', uid]),
    requestPremiumAccess: async (uid, action) => { actions.push([action, uid]); return { active: true }; },
  }, 'web');
  assert.equal(button('₴79'), undefined);
  assert.equal(button('premium.restore'), undefined);
  access = { account: { webBillingAvailable: true, webPriceId: 'new' } };
  await act(async () => tree.update(render()));
  assert.ok(button('₴79'));
  assert.ok(button('premium.web_check'));
  access = { ...access, purchasePending: true };
  await act(async () => tree.update(render()));
  assert.equal(button('₴79'), undefined);
  const until = Date.now() + 86400000;
  access = { isPremium: true, account: { webBillingAvailable: true, subscriptionStore: 'paddle',
    subscriptionUntil: until, premiumUntil: until, renewing: true } };
  await act(async () => tree.update(render()));
  assert.equal(tree.root.findAllByProps({ children: 'premium.trial_account' }).length, 0);
  assert.equal(tree.root.findAllByProps({ children: 'premium.mobile_purchase_unavailable' }).length, 0);
  await act(async () => button('premium.web_cancel').onPress());
  assert.deepEqual(actions, [['sync', 'owner'], ['portal', 'owner']]);
  await act(async () => events.dispatchEvent(new Event('focus')));
  assert.deepEqual(actions.at(-1), ['sync', 'owner']);
  assert.equal(actions.length, 3);
  await act(async () => events.dispatchEvent(new Event('pageshow')));
  assert.equal(actions.length, 4);
  assert.deepEqual(actions.at(-1), ['sync', 'owner']);
  assert.equal(calls.at(-1), 'refresh');
  access.account.renewing = false;
  await act(async () => tree.update(render()));
  assert.ok(button('premium.web_manage'));
  assert.equal(button('premium.web_cancel'), undefined);
  assert.equal(button('₴79'), undefined);
  const refund = tree.root.findByProps({ label: 'premium.web_refund' });
  assert.equal(refund.props.disabled, false);
  const beforeRefund = actions.length;
  await act(async () => refund.props.onPress());
  assert.equal(calls.at(-1), 'refresh');
  assert.equal(tree.root.findByType('RefundSheet').props.uid, 'owner');
  assert.equal(actions.length, beforeRefund);
  access = { account: { webBillingAvailable: true } };
  await act(async () => tree.update(render()));
  assert.ok(button('premium.web_check'));
  assert.equal(button('₴79'), undefined);
});

test('Orbit checks every store but only opens management on the original platform', async t => {
  const previous = global.window;
  global.window = new EventTarget();
  t.after(() => { if (previous === undefined) delete global.window; else global.window = previous; });
  const stores = [
    ['ios', 'app_store', 'manage_apple', 'apple_elsewhere'],
    ['android', 'play_store', 'manage_google', 'google_elsewhere'],
    ['web', 'paddle', 'web_manage', 'web_elsewhere'],
  ];
  const expires = Date.now() + 60000;
  for (const [platform] of stores) {
    for (const [origin, subscriptionStore, manage, hint] of stores) {
      const account = { billingAvailable: true, webBillingAvailable: true, billingLinked: true,
        storeProducts: { play_store: 'monthly:standard', app_store: 'monthly' }, webPriceId: 'monthly',
        subscriptionStore, subscriptionUntil: expires, premiumUntil: expires, renewing: false };
      let access = { account, isPremium: true };
      const sync = t.mock.fn(async () => ({ active: !!access.isPremium }));
      const { tree, button, render } = await mountPremiumScreen(t, () => access, { requestPremiumAccess: sync }, platform);
      assert.deepEqual(sync.mock.calls[0].arguments, ['owner', 'sync']);
      for (const status of [{}, { billingIssue: true }, { autoResumeAt: expires }]) {
        if (Object.keys(status).length) {
          access = { isPremium: false, account: { ...account, subscriptionUntil: undefined, premiumUntil: undefined, ...status } };
          await act(async () => tree.update(render()));
        }
        assert.equal(button('₴79'), undefined);
        assert.equal(tree.root.findAllByType('Text').some(node => node.props.children === 'premium.store_renewal_off'),
          subscriptionStore !== 'paddle' && !Object.keys(status).length);
        assert.equal(tree.root.findByType('Comparison').props.price, null);
        assert.equal(tree.root.findAllByProps({ label: 'premium.web_refund' }).length,
          platform === 'web' && subscriptionStore === 'paddle' ? 1 : 0);
        assert.equal(!!button('premium.web_manage_methods'),
          platform === 'web' && subscriptionStore === 'paddle' && !Object.keys(status).length);
        assert.equal(button('premium.restore'), undefined);
        for (const [, , action] of stores) {
          assert.equal(!!button('premium.' + action), platform === origin && manage === action);
        }
        if (platform !== origin) {
          assert.equal(button('premium.web_check'), undefined);
          assert.ok(tree.root.findAllByType('Text').some(node => node.props.children === 'premium.' + hint));
        }
      }
    }
  }
});

test('Play test completion replaces the pending screen without claiming a paid subscription', async t => {
  const account = { billingLinked: true, billingAvailable: true, storeProducts: { play_store: 'monthly:standard' } };
  let access = { account, purchasePending: false };
  const { tree, button, render } = await mountPremiumScreen(t, () => access, {
    requestPremiumAccess: async () => ({ active: false }),
  });
  const visible = key => tree.root.findAllByType('Text').some(node => node.props.children === 'premium.' + key);
  await act(async () => button('₴79').onPress());
  access = { purchasePending: true, account: { ...account, webCheckoutUntil: Date.now() + 60000 } };
  await act(async () => tree.update(render()));
  assert.equal(visible('checkout_open'), true);
  assert.equal(button('₴79'), undefined);
  access = { purchasePending: false, account: { ...account, checkoutOutcome: 'sandbox' } };
  await act(async () => tree.update(render()));
  assert.equal(visible('pending'), false);
  assert.equal(visible('checkout_open'), false);
  assert.equal(visible('test_purchase'), true);
  assert.equal(visible('activated'), false);
  assert.ok(button('₴79'));
  assert.ok(button('premium.restore'));
});

test('a linked account must pass receipt verification before seeing another offer', async t => {
  const account = { billingLinked: true, billingAvailable: true, storeProducts: { app_store: 'monthly' } };
  let offline = true;
  const { button } = await mountPremiumScreen(t, () => ({ account }), {
    requestPremiumAccess: async () => {
      if (offline) throw new Error('offline');
      return { active: false };
    },
  }, 'ios');
  assert.equal(button('₴79'), undefined);
  assert.equal(button('premium.restore'), undefined);
  offline = false;
  await act(async () => button('common.retry').onPress());
  assert.ok(button('₴79'));
});

test('a lapsed store term is checked on a different platform before confirming Free', async t => {
  let renewed = false;
  const view = await mountAccountAccess(t, {
    requestAccountAccess: async () => renewed
      ? { billingAvailable: true, premiumUntil: Date.now() + 60000, subscriptionStore: 'app_store' }
      : { billingAvailable: true, recheckSubscription: true },
    requestPremiumAccess: async (uid, action) => {
      assert.deepEqual([uid, action], ['first', 'sync']);
      renewed = true;
      return { active: true };
    },
  }, new Map(), 'web');
  assert.equal(view.access.isPremium, true);
  assert.equal(view.access.account.subscriptionStore, 'app_store');
});

test('web verification resumes from a server reservation alone and clears when the payment window closes', async t => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  let open = true;
  const sync = t.mock.fn(async () => ({ active: false }));
  const view = await mountAccountAccess(t, {
    requestPremiumAccess: sync,
    requestAccountAccess: async () => ({ webBillingAvailable: true, ...(open && { webCheckoutUntil: now + 900000 }) }),
  }, new Map(), 'web');
  assert.equal(view.access.purchasePending, true);
  open = false;
  await act(async () => t.mock.timers.tick(10000));
  assert.equal(view.access.purchasePending, false);
  assert.equal(sync.mock.callCount(), 1);
  assert.equal(view.access.isPremium, false);
  await act(async () => t.mock.timers.tick(60000));
  assert.equal(sync.mock.callCount(), 1);
});

test('web management sends no client-selected customer and rejects a stale identity or foreign URL', async t => {
  const auth = { currentUser: { uid: 'owner', getIdToken: async () => 'test' } };
  const access = load('services/accountAccessService.js', {
    'react-native': { Platform: { OS: 'web' } },
    '../config/firebase': { app: { options: { projectId: 'planit-hub' } }, auth },
    '../config/firebaseProjects.cjs': require('../src/config/firebaseProjects.cjs'),
  });
  const previous = global.window;
  const assigned = [];
  const tabs = [];
  global.window = { open: (url, target) => {
    assert.equal(url, 'about:blank');
    assert.equal(target, '_blank');
    const tab = { opener: global.window, close() { this.closed = true; },
      location: { replace: url => assigned.push(url) } };
    tabs.push(tab);
    return tab;
  } };
  t.after(() => { if (previous === undefined) delete global.window; else global.window = previous; });
  let target = 'https://customer-portal.paddle.com.example.org/';
  t.mock.method(global, 'fetch', async (_, request) => {
    assert.deepEqual(JSON.parse(request.body), { action: 'manageWeb' });
    return Response.json({ url: target });
  });
  await assert.rejects(access.manageWebSubscription('owner'), /portal_unavailable/);
  target = 'blob:https://customer-portal.paddle.com/abc';
  await assert.rejects(access.manageWebSubscription('owner'), /portal_unavailable/);
  target = 'https://sandbox-customer-portal.paddle.com/cpl_example';
  await assert.rejects(access.manageWebSubscription('owner'), /portal_unavailable/);
  target = 'https://customer-portal.paddle.com/cpl_example';
  await assert.rejects(access.manageWebSubscription('owner'), /portal_unavailable/);
  assert.ok(tabs.every(tab => tab.closed && tab.opener === null));
  target += '?action=view_subscription&token=fresh';
  const pending = access.manageWebSubscription('owner');
  const activeTab = tabs.at(-1);
  assert.equal(activeTab.opener, null);
  assert.equal(activeTab.closed, undefined);
  assert.deepEqual(assigned, []);
  await pending;
  assert.equal(activeTab.closed, undefined);
  auth.currentUser = null;
  await assert.rejects(access.manageWebSubscription('owner'), /account_changed/);
  assert.equal(tabs.at(-1).closed, true);
  global.window.open = () => null;
  await assert.rejects(access.manageWebSubscription('owner'), /portal_blocked/);
  assert.deepEqual(assigned, [target]);
});

test('Google Play chooses the configured recurring base plan, protects checkout and keeps restore available', async t => {
  const saved = process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY;
  t.after(() => {
    if (saved === undefined) delete process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY;
    else process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY = saved;
  });
  const auth = { currentUser: { uid: 'owner' } };
  const storeProducts = { play_store: 'planit_premium:monthly' };
  const plan = { id: 'monthly', productId: 'planit_premium', storeProductId: storeProducts.play_store,
    billingPeriod: { iso8601: 'P1M' }, isBasePlan: true, isPrepaid: false,
    fullPricePhase: { price: { amountMicros: 79000000, formatted: '79,00 грн' } } };
  const trial = { ...plan, id: 'monthly:trial', isBasePlan: false, freePhase: {} };
  const product = { productCategory: 'SUBSCRIPTION', subscriptionPeriod: 'P1M', priceString: '₴79', price: 79,
    identifier: storeProducts.play_store, subscriptionOptions: [trial, plan], defaultOption: trial };
  let reservation = { billingId: 'private', checkoutId: 'operation', productId: product.identifier };
  let active = false;
  let offline = false;
  let error;
  let switchAccounts = false;
  const calls = [];
  const sdk = {
    PURCHASES_ERROR_CODE: require('@revenuecat/purchases-typescript-internal').PURCHASES_ERROR_CODE,
    isConfigured: async () => true,
    getAppUserID: async () => 'private',
    getOfferings: async () => ({ current: { monthly: { product } } }),
    restorePurchases: t.mock.fn(async () => {}),
    purchaseSubscriptionOption: t.mock.fn(async option => {
      assert.equal(option, plan);
      if (switchAccounts) auth.currentUser = { uid: 'other' };
      if (error) throw { code: error };
    }),
  };
  const service = () => load('services/premiumStore.native.js', {
    'react-native': { Platform: { OS: 'android' }, NativeModules: { RNPurchases: {} } },
    expo: { isRunningInExpoGo: () => false, requireOptionalNativeModule: () => null },
    '../config/firebase': { auth },
    'react-native-purchases': { default: sdk },
    './accountAccessService': { platformStore: 'play_store', requestPremiumAccess: async (uid, action, id) => {
      calls.push([action, id]);
      assert.equal(uid, 'owner');
      if (action === 'prepare') return { billingId: 'private', storeProducts };
      if (action === 'checkoutNative') {
        assert.equal(id, 'play_store');
        return reservation;
      }
      if (action === 'closeNative') assert.equal(id, 'operation');
      else assert.equal(action, 'sync');
      if (offline) throw new Error('offline');
      return { active };
    } },
  });
  for (const key of ['', 'sk_notapublickey', 'appl_otherplatform', 'test_simulatedstore']) {
    process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY = key;
    assert.equal(service().storeAvailable, false);
  }
  process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY = 'goog_publictestkey';
  const store = service();
  const offer = await store.monthlyOffer('owner');
  assert.equal(offer.price, '79,00 грн');
  for (const invalid of [{ isPrepaid: true }, { id: 'annual' }, { installmentsInfo: {} },
    { billingPeriod: { iso8601: 'P1Y' } }, { introPhase: {} }]) {
    product.subscriptionOptions = [trial, { ...plan, ...invalid }];
    await assert.rejects(store.monthlyOffer('owner'), /store_unavailable/);
  }
  product.subscriptionOptions = [trial, plan];
  const buy = () => store.completePurchase('owner', offer);
  plan.fullPricePhase.price.formatted = '89,00 грн';
  await assert.rejects(buy(), /offer_changed/);
  plan.fullPricePhase.price.formatted = '79,00 грн';
  plan.fullPricePhase.price.amountMicros += 1;
  await assert.rejects(buy(), /offer_changed/);
  plan.fullPricePhase.price.amountMicros -= 1;
  reservation.pending = true;
  assert.equal(await buy(), 'checkout_open');
  reservation.pending = false;
  reservation.active = true;
  assert.equal(await buy(), 'active');
  reservation.active = false;
  reservation.productId = 'other:monthly';
  await assert.rejects(buy(), /offer_changed/);
  assert.deepEqual(calls.at(-1), ['closeNative', 'operation']);
  assert.equal(sdk.purchaseSubscriptionOption.mock.callCount(), 0);
  reservation.productId = product.identifier;
  error = sdk.PURCHASES_ERROR_CODE.RECEIPT_ALREADY_IN_USE_ERROR;
  assert.equal(await buy(), 'store_account_conflict');
  assert.deepEqual(calls.at(-1), ['closeNative', 'operation']);
  error = sdk.PURCHASES_ERROR_CODE.NETWORK_ERROR;
  assert.equal(await buy(), 'checkout_open');
  assert.equal(calls.at(-1)[0], 'sync');
  active = true;
  error = sdk.PURCHASES_ERROR_CODE.PRODUCT_ALREADY_PURCHASED_ERROR;
  assert.equal(await buy(), 'active');
  error = null;
  assert.equal(await buy(), 'active');
  storeProducts.play_store = null;
  await assert.rejects(buy(), /offer_changed/);
  assert.equal(await store.completePurchase('owner', null), 'active');
  assert.equal(sdk.restorePurchases.mock.callCount(), 1);
  storeProducts.play_store = product.identifier;
  active = false;
  error = sdk.PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR;
  assert.equal(await buy(), 'cancelled');
  assert.deepEqual(calls.at(-1), ['closeNative', 'operation']);
  error = sdk.PURCHASES_ERROR_CODE.PAYMENT_PENDING_ERROR;
  assert.equal(await buy(), 'pending');
  assert.equal(calls.at(-1)[0], 'sync');
  error = null;
  offline = true;
  assert.equal(await buy(), 'pending');
  await assert.rejects(store.completePurchase('owner', null), /store_unavailable/);
  offline = false;
  assert.equal(await store.completePurchase('owner', null), 'not_found');
  switchAccounts = true;
  await assert.rejects(buy(), /account_changed/);
  assert.equal(calls.at(-1)[0], 'checkoutNative');
});

test('store management and checkout are scoped to the purchase platform', async () => {
  const service = OS => load('services/accountAccessService.js', {
    'react-native': { Platform: { OS } },
    '../config/firebase': { auth: {}, app: { options: { projectId: 'planit-hub' } } },
    '../config/firebaseProjects.cjs': { FIREBASE_DEVELOPMENT_PROJECT_ID: 'planitflow-dev' },
  });
  const { subscriptionManagementUrl } = service('android');
  assert.equal(subscriptionManagementUrl({ subscriptionStore: 'play_store', subscriptionProductId: 'planit_premium' }),
    'https://play.google.com/store/account/subscriptions');
  assert.equal(service('ios').subscriptionManagementUrl({ subscriptionStore: 'app_store' }), 'https://apps.apple.com/account/subscriptions');
  assert.equal(subscriptionManagementUrl({ subscriptionStore: 'app_store' }), undefined);
  assert.equal(service('ios').subscriptionManagementUrl({ subscriptionStore: 'play_store' }), undefined);
  for (const subscriptionStore of ['play_store', 'app_store']) {
    assert.equal(service('web').subscriptionManagementUrl({ subscriptionStore }), undefined);
    await assert.rejects(service('web').requestPremiumAccess('owner', 'checkoutNative', subscriptionStore), /store_unavailable/);
  }
  for (const os of ['android', 'ios']) {
    await assert.rejects(service(os).manageWebSubscription('owner'), /store_unavailable/);
    await assert.rejects(service(os).requestPremiumAccess('owner', 'checkoutWeb', 'price'), /store_unavailable/);
    for (const action of ['methodsWeb', 'updatePaymentWeb']) {
      await assert.rejects(service(os).manageWebSubscription('owner', action), /store_unavailable/);
    }
  }
  assert.equal(subscriptionManagementUrl({ subscriptionStore: 'paddle' }), undefined);
});

function loadThemeEditor(file, state, extraMocks = {}) {
  const themes = load('config/themes.js', {});
  const mocks = {
    'react-native': { View: 'View', Text: 'Text', Image: 'Image', StyleSheet: { create: s => s, hairlineWidth: 1 }, Platform: { OS: 'ios' } },
    'phosphor-react-native': new Proxy({}, { get: (_, key) => key }),
    '../../../../config/themes': themes, '../../../../config/uiTokens': load('config/uiTokens.js', {}),
    '../../../../components/ThemeLandscape': 'ThemeLandscape',
    '../../../../components/ui/SettingsKit/SettingsGroup': 'Group', '../../../../components/ui/SettingsKit/SettingsRow': 'Row',
    '../../../../components/ui/SectionLabel': 'Label', '../../../../components/ui/SelectionButton': 'Selection',
    '../../../../components/ui/AppButton': 'Button', '../../../../components/ui/ContextMenu': 'Menu',
    '../../../../components/ui/AdvancedColorPicker': 'Picker',
    '../../../../components/ui/AppTextInput': 'Input', '../../../../utils/i18n': { t: key => key },
    '../../../../utils/haptics': { triggerHaptic() {} },
    '../../../../services/studyBackground': {
      clearStudyBackgrounds: async () => { state.cleared = true; },
    },
    '../../../../context/ScheduleProvider': {
      useScheduleData: () => ({ user: { uid: 'me' }, global: state.global }),
      useScheduleActions: () => ({ setGlobalDraft: update => { state.global = update(state.global); } }),
    },
    './ThemeTile': {
      TILE_GAP: 10, useTileGrid: () => ({ tileStyle: null }),
      ThemeTile: React.forwardRef((props, ref) => React.createElement('Tile', { ...props, menuRef: ref })),
      AddTile: props => React.createElement('AddTile', props),
    },
    './BackgroundPhotoEditor': 'PhotoEditor',
    ...extraMocks,
  };
  mocks['./AppearanceChoice'] = load('pages/Settings/components/preferences/AppearanceChoice.jsx', mocks);
  const component = load('pages/Settings/components/preferences/' + file, mocks).default;
  return { themes: themes.default, themeModule: themes, component };
}

test('the Orbit gradient follows the readable accent and stays visible on the settings tile', async t => {
  const { default: themes, premiumThemes } = load('config/themes.js', {});
  const { OrbitIcon } = load('components/ui/BrandIcons.jsx', {
    'react-native-svg': { __esModule: true, default: 'Svg', G: 'G', Path: 'Path', Defs: 'Defs', LinearGradient: 'Gradient', Stop: 'Stop' },
  });
  const palettes = ['light', 'dark', 'oled'].flatMap(mode =>
    [...Object.keys(themes.accentColors), '#ffffff', '#000000'].map(accent => themes.getColors(mode, accent)));
  for (const [name, { mode }] of Object.entries(premiumThemes)) palettes.push(themes.getColors(mode, name));
  let tree;
  await act(async () => {
    tree = create(palettes.map(({ accentTextColor }, key) => React.createElement(OrbitIcon, { key, color: accentTextColor })));
  });
  t.after(() => act(async () => tree.unmount()));
  const gradients = tree.root.findAllByType('Gradient');
  assert.equal(new Set(gradients.map(node => node.props.id)).size, palettes.length);
  gradients.forEach((gradient, index) => {
    const { accentColor, accentTextColor, backgroundColor2 } = palettes[index];
    const tile = tinycolor.mix(backgroundColor2, accentColor, 0x15 / 255 * 100);
    const stops = gradient.findAllByType('Stop').map(stop => stop.props.stopColor);
    assert.equal(stops[1], accentTextColor);
    assert.notEqual(stops[0], stops[2]);
    for (const color of stops) assert.ok(tinycolor.readability(color, tile) >= 3, color + ' on ' + tile.toHexString());
  });
});

test('the Orbit studio edits colors, text, corners, outlines and cards on screen only with Premium', async t => {
  const state = { global: { theme: ['light', 'blue'] } };
  const { themes, component } = loadThemeEditor('AppearanceEditor.jsx', state);
  const guarded = [];
  const render = canEdit => React.createElement(component, {
    lang: 'uk', mode: state.global.theme[0], canEdit, colors: themes.getColors(...state.global.theme),
    guard: action => { guarded.push(true); action(); }, onShowPremium() {},
  });
  let tree;
  await act(async () => { tree = create(render(false)); });
  t.after(() => act(async () => tree.unmount()));
  const rerender = canEdit => act(async () => tree.update(render(canEdit)));
  const row = label => tree.root.findAllByType('Row').find(node => node.props.label === 'premium.' + label);
  const choose = label => act(async () => tree.root.findAllByType('Selection')
    .find(node => node.props.accessibilityLabel.endsWith(label)).props.onPress());
  assert.ok(row('studio'), 'without Orbit the studio is a single way to get it');
  assert.equal(row('color_button'), undefined);
  assert.equal(tree.root.findAllByType('Selection').length, 0);

  await rerender(true);
  assert.equal(row('color_text').props.value, themes.light.textColor.toUpperCase());
  await act(async () => row('color_button').props.onPress());
  await act(async () => tree.root.findByType('Picker').props.onSave('#ffd200'));
  assert.deepEqual(state.global.theme, ['light', {
    background: '#F2F4F7', surface: '#FFFFFF', accent: themes.accentColors.blue, button: '#ffd200', radius: 12,
  }], 'a change applies at once and keeps the accent and background on screen');
  await rerender(true);
  await act(async () => row('color_text').props.onPress());
  await act(async () => tree.root.findByType('Picker').props.onSave('#fde68a'));
  const colors = themes.getColors(...state.global.theme);
  assert.equal(state.global.theme[1].text, '#fde68a');
  assert.ok(tinycolor.readability(colors.textColor, colors.backgroundColor) >= 7, 'a pale text color is darkened until it reads well');
  assert.ok(tinycolor.readability(colors.textColor2, colors.backgroundColor2) >= 4.5);

  await rerender(true);
  await choose('premium.radius, premium.radius_20');
  await rerender(true);
  await choose('premium.button_radius, premium.radius_999');
  await rerender(true);
  await choose('premium.borders, premium.borders_strong');
  assert.deepEqual([state.global.theme[1].radius, state.global.theme[1].buttonRadius, state.global.theme[1].borders], [20, 999, 'strong']);
  const strong = themes.getColors(...state.global.theme);
  assert.equal(strong.buttonRadius, 999);
  assert.ok(tinycolor.readability(strong.borderColor, strong.backgroundColor2) > tinycolor.readability(colors.borderColor, colors.backgroundColor2));
  await rerender(true);
  await choose('premium.class_style, premium.card_framed');
  assert.equal(state.global.appearance.lesson, 'framed');
  await rerender(true);
  assert.equal(tree.root.findByType('PhotoEditor').props.guard.name, 'guard', 'background photos wait for an unsaved accent too');

  await rerender(true);
  await act(async () => row('reset_colors').props.onPress());
  assert.deepEqual(state.global.theme, ['light', themes.accentColors.blue]);
  await rerender(true);
  assert.equal(row('reset_colors'), undefined);
  assert.equal(guarded.length, 9, 'every change waits for an unsaved accent');

  state.global = { ...state.global, appearance: { ...state.global.appearance, background: 1,
    screenBackgrounds: { tasks: { source: 'own', background: 2 } } } };
  await rerender(false);
  assert.equal(tree.root.findAllByType('PhotoEditor').length, 0);
  assert.deepEqual(tree.root.findAllByType('Row').map(node => node.props.label),
    ['premium.studio', 'premium.reset_style', 'premium.no_photos'], 'after Orbit ends a saved card style and the photos can still be removed');
  await act(async () => row('no_photos').props.onPress());
  assert.equal(state.cleared, true);
  assert.equal(state.global.appearance.background, null);
  assert.equal(state.global.appearance.screenBackgrounds, null);
  assert.equal(state.global.appearance.lesson, 'framed');
});

test('a background photo can be shared by every screen or chosen per screen with its own visibility and saturation', async t => {
  const backgrounds = load('utils/studyBackground.js', {});
  const shared = 'data:image/jpeg;base64,all';
  const tasksPhoto = 'data:image/jpeg;base64,tasks';
  const photos = { all: shared };
  const state = { global: { theme: ['light', 'blue'], appearance: { background: 1, photoLevel: 'high', lesson: 'plain' } } };
  let picking = Promise.resolve();
  const { themes, component } = loadThemeEditor('BackgroundPhotoEditor.jsx', state, {
    '../../../../components/StudyBackground': { StudyBackgroundImage: 'Photo', StudyLandscape: 'StudyLandscape' },
    '../../../../components/ui/AppSlider': 'Slider', '../../../../components/ui/AppSwitch': 'Switch',
    '../../../../services/studyBackground': {
      pickStudyBackground: async () => { await picking; return tasksPhoto; },
      readStudyBackground: async (uid, slot) => photos[slot] ?? null,
      saveStudyBackground: async (uid, slot, uri) => { photos[slot] = uri; },
    },
    '../../../../utils/studyBackground': backgrounds,
  });
  const guarded = [];
  const render = () => React.createElement(component, {
    lang: 'uk', colors: themes.getColors(...state.global.theme), guard: action => { guarded.push(true); return action(); },
  });
  let tree;
  await act(async () => { tree = create(render()); });
  t.after(() => act(async () => tree.unmount()));
  const rerender = () => act(async () => tree.update(render()));
  const press = async node => { await act(async () => node.props.onPress()); await rerender(); };
  const selection = label => tree.root.findAllByType('Selection').find(node => node.props.accessibilityLabel.startsWith(label));
  const row = label => tree.root.findAllByType('Row').find(node => node.props.label === 'premium.' + label);
  const slider = label => tree.root.findAllByType('Slider').find(node => node.props.accessibilityLabel === 'premium.' + label);
  const photo = () => tree.root.findAllByType('Photo')[0]?.props;
  const own = () => state.global.appearance.screenBackgrounds?.tasks;

  assert.deepEqual(tree.root.findAllByType('Selection').map(node => node.props.accessibilityLabel),
    ['premium.photo_all', 'common.schedule', 'common.tasks', 'task_assistant.tab', 'common.settings']);
  assert.deepEqual(photo(), { uri: shared, opacity: 0.26, saturation: 1 }, 'the old preset sets where the slider starts');
  assert.equal(row('photo_change').props.label, 'premium.photo_change');
  assert.equal(slider('photo_visibility').props.value, 26);

  await act(async () => slider('photo_visibility').props.onValueChange(50));
  assert.equal(photo().opacity, 0.5, 'the preview follows the slider while it moves');
  assert.equal(state.global.appearance.backgroundStyle, undefined, 'the setting is saved once the slider is released');
  await act(async () => slider('photo_visibility').props.onSlidingComplete(50));
  await rerender();
  await act(async () => slider('photo_saturation').props.onSlidingComplete(0));
  await rerender();
  assert.deepEqual(state.global.appearance.backgroundStyle, { opacity: 0.5, saturation: 0 });
  assert.deepEqual(backgrounds.resolveStudyBackground(state.global.appearance, 'assistant'),
    { slot: 'all', opacity: 0.5, saturation: 0 }, 'a screen without its own settings follows the shared ones');

  await press(selection('common.tasks'));
  assert.deepEqual(photo(), { uri: shared, opacity: 0.5, saturation: 0 });
  assert.equal(tree.root.findAllByType('Slider').length, 0);
  await press(row('photo_separate'));
  assert.deepEqual(own(), { source: 'shared', background: null, opacity: 0.5, saturation: 0 });
  assert.equal(selection('common.tasks').props.accessibilityLabel, 'common.tasks, premium.photo_separate');
  await act(async () => slider('photo_visibility').props.onSlidingComplete(80));
  await rerender();
  assert.equal(own().opacity, 0.8);
  assert.deepEqual(state.global.appearance.backgroundStyle, { opacity: 0.5, saturation: 0 }, 'a screen keeps its changes to itself');

  const compressing = Promise.withResolvers();
  picking = compressing.promise;
  await act(async () => { selection('premium.photo_source, premium.photo_source_own').props.onPress(); });
  assert.equal(tree.root.findAllByType('Row').filter(node => node.props.loading).length, 1, 'the photo row waits for the photo');
  await act(async () => compressing.resolve());
  await rerender();
  assert.ok(!tree.root.findAllByType('Row').some(node => node.props.loading));
  assert.equal(photos.tasks, tasksPhoto);
  assert.equal(own().source, 'own');
  assert.equal(typeof own().background, 'number');
  assert.deepEqual(photo(), { uri: tasksPhoto, opacity: 0.8, saturation: 0 });
  assert.deepEqual(backgrounds.resolveStudyBackground(state.global.appearance, 'tasks'),
    { slot: 'tasks', opacity: 0.8, saturation: 0 });

  await press(selection('premium.photo_source, premium.photo_source_none'));
  assert.equal(photos.tasks, null, 'a screen photo is removed once the screen stops using it');
  assert.equal(photo(), undefined);
  assert.equal(tree.root.findAllByType('Slider').length, 0);
  assert.equal(backgrounds.resolveStudyBackground(state.global.appearance, 'tasks'), null);
  assert.deepEqual(backgrounds.resolveStudyBackground(state.global.appearance, 'schedule')?.slot, 'all');

  await press(row('photo_separate'));
  assert.deepEqual(state.global.appearance.screenBackgrounds, {});
  await press(selection('premium.photo_all'));
  state.global.theme = ['dark', 'aurora'];
  await rerender();
  assert.equal(photo().uri, shared);
  assert.equal(tree.root.findAllByType('StudyLandscape').length, 0);
  await press(row('no_photo'));
  assert.equal(photos.all, null);
  assert.equal(state.global.appearance.background, null);
  assert.equal(backgrounds.resolveStudyBackground(state.global.appearance, 'tasks'), null);
  assert.equal(state.global.appearance.lesson, 'plain');
  assert.equal(guarded.length, 9, 'every change waits for an unsaved accent');

  const scene = () => tree.root.findByType('StudyLandscape').props;
  assert.deepEqual(scene(), { name: 'aurora', opacity: 0.5, saturation: 0 });
  await act(async () => slider('photo_saturation').props.onSlidingComplete(110));
  await rerender();
  await press(selection('task_assistant.tab'));
  assert.equal(scene().saturation, 1.1);
  await press(row('photo_separate'));
  await act(async () => slider('photo_visibility').props.onSlidingComplete(30));
  await rerender();
  assert.equal(scene().opacity, 0.3);
  await press(selection('premium.photo_source, premium.photo_source_none'));
  assert.equal(tree.root.findAllByType('StudyLandscape').length, 0);
  await press(selection('common.schedule'));
  assert.equal(scene().opacity, 0.5);
});

test('saved Orbit themes are tiles that apply, update, rename and delete a whole design', async t => {
  const palette = { background: '#101010', surface: '#202020', accent: '#ff0000', button: '#00ff00', radius: 20, borders: 'soft' };
  const state = { global: { theme: ['dark', 'blue'], appearance: { presets: [
    { name: 'Night', mode: 'dark', palette, lesson: 'plain', task: 'default', widget: 'ocean' },
    { name: 'Old', mode: 'light', accent: '#123456', tint: '#abcdef', lesson: 'default', task: 'default', widget: 'default' },
  ] } } };
  const { themes, component } = loadThemeEditor('ThemePresets.jsx', state);
  const guarded = [];
  const render = () => React.createElement(component, {
    lang: 'uk', mode: state.global.theme[0], colors: themes.getColors(...state.global.theme),
    guard: action => { guarded.push(true); action(); },
  });
  let tree;
  await act(async () => { tree = create(render()); });
  t.after(() => act(async () => tree.unmount()));
  const rerender = () => act(async () => tree.update(render()));
  const tile = name => tree.root.findAllByType('Tile').find(node => node.props.label === name);
  const menu = async (name, key) => {
    await act(async () => tile(name).props.onMenu());
    await act(async () => tree.root.findByType('Menu').props.items.find(item => item.key === key).onPress());
    await rerender();
  };
  assert.deepEqual(tree.root.findAllByType('Tile').map(node => node.props.label), ['Night', 'Old'], 'a preset saved before palettes still shows');
  assert.equal(tile('Night').props.selected, false);
  await act(async () => tile('Night').props.onPress());
  assert.deepEqual(state.global.theme, ['dark', palette]);
  assert.equal(state.global.widgetStyle, 'ocean');
  assert.equal(state.global.appearance.lesson, 'plain');
  await rerender();
  assert.equal(tile('Night').props.selected, true);

  await act(async () => tree.root.findByType('AddTile').props.onPress());
  await act(async () => tree.root.findByType('Input').props.onChangeText(' Night '));
  const save = () => tree.root.findAll(node => node.props.label === 'common.save')[0];
  assert.equal(save().props.disabled, true, 'a second theme cannot take a name in use');
  await act(async () => tree.root.findByType('Input').props.onChangeText('Copy'));
  await act(async () => save().props.onPress());
  assert.deepEqual(state.global.appearance.presets[0], { name: 'Copy', mode: 'dark', palette, lesson: 'plain', task: 'default', widget: 'ocean' });
  await rerender();
  assert.equal(tree.root.findAllByType('Input').length, 0);

  state.global = { ...state.global, theme: ['light', 'linen'] };
  await rerender();
  await menu('Night', 'update');
  const night = state.global.appearance.presets.find(item => item.name === 'Night');
  assert.equal(night.mode, 'light');
  assert.equal(night.palette.accent, themes.getColors('light', 'linen').accentColor);
  await menu('Night', 'rename');
  await act(async () => tree.root.findByType('Input').props.onChangeText('Linen copy'));
  await act(async () => save().props.onPress());
  await rerender();
  await menu('Old', 'delete');
  assert.deepEqual(state.global.appearance.presets.map(item => item.name), ['Copy', 'Linen copy']);
  assert.equal(guarded.length, 1, 'only applying a theme changes what is on screen');
});

async function refundSheet(t, { automaticUntil, blocked = false, renewing = true, failSubmit = false, failCancel = false } = {}) {
  const previous = global.window;
  global.window = new EventTarget();
  t.after(() => { if (previous === undefined) delete global.window; else global.window = previous; });
  const calls = [];
  const payment = { automaticUntil, id: 'txn_' + 'a'.repeat(26), amount: 199, currency: 'USD', paidAt: Date.now(), renewal: renewing ? 'on' : 'off', renewalAt: Date.now() + 86400000, status: null };
  const Sheet = load('pages/Settings/components/Premium/OrbitRefundSheet.jsx', {
    'react-native': { View: 'View', Text: 'Text', Linking: { openURL: url => calls.push(url) },
      StyleSheet: { create: value => value } },
    'phosphor-react-native': { CheckCircleIcon: 'Checked', CircleIcon: 'Empty', Receipt: 'Receipt' },
    '../../../../components/ui/AppButton': 'Button',
    '../../../../components/ui/CloseButton': 'Close',
    '../../../../components/ui/BottomSheet': { __esModule: true, default: 'Sheet', SheetScrollView: 'Scroll' },
    '../../../../components/ui/SettingsKit/SettingsGroup': 'Group',
    '../../../../components/ui/SettingsKit/SettingsRow': 'Row',
    '../../../../config/uiTokens': { TYPE: {}, SPACE: {}, SURFACE: { dialogWidth: { md: 560 } } },
    '../../../../utils/i18n': { getLocale: () => 'en-US', t: (key, _, values) => values?.price || values?.deadline || key },
    '../../../../services/accountAccessService': {
      openPaddleTab: () => {
        calls.push('open');
        if (blocked) throw new Error('portal_blocked');
        return { close: () => calls.push('close') };
      },
      takeRefundReturn: () => false,
      requestPremiumAccess: async (...args) => {
        calls.push(args);
        if (args[1] === 'refundPreview') return { payment: { ...payment }, history: [] };
        payment.status = args[3].renewal === 'stop' ? 'waiting' : automaticUntil ? 'queued' : 'review';
        if (failSubmit) throw new Error('timeout');
        return { payment };
      },
      manageWebSubscription: async (...args) => {
        assert.equal(typeof args[3].close, 'function');
        calls.push(args.slice(0, 3));
        if (failCancel) throw new Error('unavailable');
      },
    },
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Sheet, { uid: 'buyer', colors: {}, lang: 'en' })); });
  t.after(() => act(async () => tree.unmount()));
  const find = label => tree.root.findAllByProps({ label: 'premium.refund_' + label })[0]?.props;
  const press = label => act(async () => find(label).onPress());
  assert.match(tree.root.findAllByType('Row')[0].props.label, /USD.*1\.99/);
  return { calls, payment, tree, find, press };
}

test('refund form requires a reason, prevents double submission and never cancels by default', async t => {
  const { calls, payment, find, press, tree } = await refundSheet(t);
  assert.deepEqual(calls, [['buyer', 'refundPreview']]);
  assert.equal(find('stop').disabled, true);
  assert.equal(find('keep').disabled, true);
  await press('technical');
  const submit = find('keep').onPress;
  await act(async () => Promise.all([submit(), submit()]));
  assert.deepEqual(calls.slice(1), [['buyer', 'requestRefund', payment.id, { reason: 'technical', renewal: 'keep' }]]);
  assert.equal(find('send'), undefined);
  assert.ok(tree.root.findByProps({ desc: 'premium.refund_review' }));
});

test('combined action keeps a draft only when the Paddle redirect fails', async t => {
  const { calls, payment, find, press, tree } = await refundSheet(t, { failCancel: true });
  await press('accidental');
  await press('stop');
  assert.deepEqual(calls.slice(1), ['open', ['buyer', 'requestRefund', payment.id, { reason: 'accidental', renewal: 'stop' }], ['buyer', 'cancelWeb', payment.id]]);
  assert.ok(tree.root.findByProps({ desc: 'premium.refund_waiting' }));
  assert.ok(find('cancel'));
  assert.equal(tree.root.findByProps({ accessibilityRole: 'alert' }).props.children, 'premium.refund_cancel_error');
  assert.equal(find('send'), undefined);
});

test('timeout checks an existing request before retrying and cancelled renewals skip Paddle confirmation', async t => {
  const { calls, find, press, tree } = await refundSheet(t, { renewing: false, failSubmit: true });
  assert.equal(find('stop'), undefined);
  assert.equal(find('keep'), undefined);
  await press('other');
  await press('send');
  assert.equal(find('send'), undefined);
  await press('refresh');
  assert.ok(tree.root.findByProps({ desc: 'premium.refund_review' }));
  assert.deepEqual(calls.map(call => call[1]), ['refundPreview', 'requestRefund', 'refundPreview']);
});

test('Orbit displays the precise server deadline and a queued request cannot be resubmitted', async t => {
  const automaticUntil = Date.parse('2027-01-04T03:11:46.762Z');
  const { tree, find, press } = await refundSheet(t, { automaticUntil, renewing: false });
  assert.ok(tree.root.findAllByType('Text').some(node => /46\.762/.test(node.props.children)));
  await press('technical');
  await press('send');
  assert.ok(tree.root.findByProps({ desc: 'premium.refund_queued' }));
  assert.equal(find('send'), undefined);
});

test('blocking the Paddle tab leaves the combined refund action available without a draft', async t => {
  const { calls, tree, press, find } = await refundSheet(t, { blocked: true });
  await press('other');
  await press('stop');
  assert.deepEqual(calls, [['buyer', 'refundPreview'], 'open']);
  assert.equal(tree.root.findByProps({ accessibilityRole: 'alert' }).props.children, 'premium.portal_blocked');
  assert.equal(find('stop').disabled, false);
});

test('a failed draft closes the reserved tab and does not start a cancellation', async t => {
  const { calls, press } = await refundSheet(t, { failSubmit: true });
  await press('other');
  await press('stop');
  assert.deepEqual(calls.map(call => Array.isArray(call) ? call[1] : call), ['refundPreview', 'open', 'requestRefund', 'close']);
});

test('Android shows the provider link beside the store offer in the selected language', async t => {
  const { tree, calls } = await mountPremiumScreen(t, () => ({
    account: { billingAvailable: true, storeProducts: { play_store: 'monthly' } },
  }), {}, 'android', { uid: 'owner' }, { lang: 'en' });
  const links = tree.root.findAllByType('Pressable').filter(node => node.props.accessibilityRole === 'link');
  assert.equal(links.length, 3);
  await act(async () => links[2].props.onPress());
  assert.equal(calls.at(-1), 'https://planitflow.com/en/wiki/provider');
});
