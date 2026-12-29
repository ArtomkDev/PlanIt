const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');
const { getStateFromPath, getPathFromState } = require('@react-navigation/core');

global.IS_REACT_ACT_ENVIRONMENT = true;
const compiled = new Map();
function load(relative, mocks = {}, loaded = new Map()) {
  const filename = path.resolve(__dirname, '..', relative);
  if (loaded.has(filename)) return loaded.get(filename).exports;
  const mod = new Module(filename, module);
  loaded.set(filename, mod);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (!name.startsWith('.')) return original(name);
    const target = path.resolve(path.dirname(filename), name);
    const resolved = [target, target + '.js', target + '.jsx', target + '.cjs'].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
    if (resolved.endsWith('.json') || resolved.endsWith('.cjs')) return original(name);
    return load(path.relative(path.resolve(__dirname, '..'), resolved), mocks, loaded);
  };
  if (!compiled.has(filename)) compiled.set(filename, babel.transformFileSync(filename).code);
  mod._compile(compiled.get(filename), filename);
  return mod.exports;
}
const gate = () => {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
};
const schedule = () => ({ name: 'Published copy', repeat: 1, subjects: [{ id: 'math', name: 'Math' }],
  teachers: [{ id: 'teacher', name: 'Teacher', phone: 'private contact' }], schedule: [{ week1: ['math'] }] });
const share = (overrides = {}) => ({ id: 'SHARED123', ownerId: 'owner', scheduleName: 'University', isActive: true,
  createdAt: Date.now() - 60000, expiresAt: Date.now() + 3600000, scheduleData: schedule(), ...overrides });

function serviceHarness(liveShares = []) {
  let value = share(), documents = [];
  const reads = [];
  const service = load('src/services/shareService.js', {
    '../config/firebase': { db: {} }, 'expo-crypto': {}, '@react-native-async-storage/async-storage': {},
    'firebase/firestore': { doc: (_db, ...parts) => parts.join('/'),
      getDocFromServer: async ref => { reads.push(ref); return { exists: () => value !== null, data: () => value }; },
      collection: (...parts) => parts.at(-1), query: source => source, where: () => ({}),
      getDocs: async source => ({ docs: source === 'liveShares' ? liveShares : documents }),
    },
  });
  return { service, reads, set: next => { value = next; }, docs: next => { documents = next; } };
}

test('owner previews include expired snapshots but never another account data or private teacher contacts', async () => {
  const env = serviceHarness();
  const source = share({ expiresAt: 1, isActive: false });
  env.set(source);
  const before = JSON.stringify(source);
  const copy = await env.service.getOwnedSharedSchedule('owner', 'shared123');
  assert.equal(copy.id, 'SHARED123');
  assert.equal(copy.scheduleData.teachers[0].phone, undefined);
  assert.equal(JSON.stringify(source), before);
  env.set({ ...source, scheduleData: {} });
  const damaged = await env.service.getOwnedSharedSchedule('owner', 'SHARED123');
  assert.equal(damaged.scheduleData, null);
  assert.equal(damaged.previewError, 'share.manager_preview_failed');
  await assert.rejects(env.service.getOwnedSharedSchedule('another', 'SHARED123'), /not_found/);
  env.set(null);
  await assert.rejects(env.service.getOwnedSharedSchedule('owner', 'SHARED123'), /not_found/);
  const reads = env.reads.length;
  await assert.rejects(env.service.getOwnedSharedSchedule(null, 'SHARED123'), /auth_required/);
  assert.equal(env.reads.length, reads);
});

test('the owner sees only current live publications by source ID, including revocations', () => {
  let emit, closed = false;
  const service = load('src/services/shareService.js', {
    '../config/firebase': { db: {} }, 'expo-crypto': {}, '@react-native-async-storage/async-storage': {},
    'firebase/firestore': {
      collection: (_, ...path) => path.join('/'),
      onSnapshot: (path, options, next) => {
        assert.equal(path, 'users/owner/liveShares');
        assert.equal(options.includeMetadataChanges, true);
        emit = (docs, fromCache = false) => next({ docs, metadata: { fromCache } });
        return () => { closed = true; };
      },
    },
  });
  const changes = [];
  const stop = service.watchPublishedScheduleIds('owner', ids => changes.push([...ids]));
  const entry = { id: 'original', data: () => ({ code: 'LIVE' + 'A'.repeat(28) }) };
  emit([entry], true);
  emit([entry, { id: 'invalid', data: () => ({}) }]);
  emit([]);
  stop();
  assert.deepEqual(changes, [['original'], []]);
  assert.equal(closed, true);
});

test('live codes stay active alongside expiring copies and point back to the source', async () => {
  const code = 'LIVE' + 'D'.repeat(28);
  const env = serviceHarness([{ id: 'group', data: () => ({ code, createdAt: 3000, allowTasks: true }) }]);
  env.docs([{ id: 'COPY123', data: () => share({ createdAt: 2000 }) }]);
  const list = await env.service.getUserSharedSchedules('owner');
  assert.deepEqual(list.map(item => item.id), [code, 'COPY123']);
  assert.equal(list[0].scheduleId, 'group');
  assert.equal(env.service.getSharedScheduleStatus(list[0]), 'active');
});

test('share lists use document IDs and sort numeric and Firestore timestamps consistently', async () => {
  const env = serviceHarness();
  env.docs([{ id: 'FIRST123', data: () => share({ id: 'forged-id', createdAt: 1000 }) },
    { id: 'LATEST123', data: () => share({ createdAt: { toMillis: () => 5000 } }) }]);
  const result = await env.service.getUserSharedSchedules('owner');
  assert.deepEqual(result.map(item => item.id), ['LATEST123', 'FIRST123']);
  assert.equal(env.service.getSharedScheduleTimestamp({ seconds: 0 }), 0);
  assert.equal(env.service.getSharedScheduleTimestamp('broken'), null);
  assert.equal(env.service.getSharedScheduleTimestamp(Number.MAX_VALUE), null);
  for (const expiresAt of [undefined, null, 'broken', 100]) assert.equal(env.service.getSharedScheduleStatus(share({ expiresAt }), 100), 'expired');
  assert.equal(env.service.getSharedScheduleStatus(share({ isActive: false })), 'inactive');
});

async function mount(t, options = {}) {
  let focused = true;
  const state = { user: { uid: 'owner' }, global: { theme: ['dark', 'blue'] }, lang: 'en', ...options.state };
  const copies = [], shares = [], deletes = [], confirmations = [], navigations = [], requests = [], appListeners = [];
  const actual = serviceHarness().service;
  const service = { ...actual,
    getUserSharedSchedules: async uid => { requests.push(uid); return options.fetchList ? options.fetchList(uid) : options.items || [share()]; },
    getOwnedSharedSchedule: async (uid, code) => { requests.push([uid, code]); return options.fetchItem ? options.fetchItem(uid, code) : options.item || share(); },
    deleteSharedSchedule: async code => { deletes.push(code); await options.delete?.(code); },
  };
  const translate = key => key;
  const mocks = {
    'react-native': { View: 'View', Text: 'Text', TouchableOpacity: 'Button', Platform: { OS: options.platform || 'ios' }, useColorScheme: () => 'light',
      StyleSheet: { create: x => x, hairlineWidth: 1 },
      Share: { share: async value => { shares.push(value); await options.share?.(value); } },
      AppState: { addEventListener: (_type, listener) => { appListeners.push(listener); return { remove() {} }; } } },
    'expo-clipboard': { setStringAsync: async value => { copies.push(value); return options.copy?.(value); } },
    '@react-navigation/native': { useFocusEffect: callback => React.useEffect(() => focused ? callback() : undefined, [callback, focused]) },
    'phosphor-react-native': new Proxy({}, { get: (_target, name) => name }),
    '../../../context/ScheduleProvider': { useScheduleData: () => state },
    '../context/ScheduleProvider': { useScheduleTheme: () => ({ theme: state.global.theme }) },
    '../context/AppDialogContext': { useAppDialog: () => ({ confirm: async value => { confirmations.push(value); return options.confirm ? options.confirm(value) : true; } }) },
    '../../../services/shareService': service, '../services/shareService': service,
    '../../../layouts/SettingsScreenLayout': 'Layout', '../../../components/ui/BlymLoader': 'Loader',
    '../../../components/ui/AppButton': props => React.createElement('Button', props, React.createElement('Text', null, props.label)),
    '../../../components/ui/IconButton': 'Button',
    '../../../components/ui/TabSwitcher': 'Tabs', '../../../components/ui/SettingsKit/SettingsGroup': 'Group',
    '../../../components/ui/SettingsKit/SettingsRow': 'Row', '../../../components/schedule/SharedSchedulePreview': 'Preview',
    '../../../components/schedule/LiveScheduleMembers': { default: 'Members' },
    '../../../utils/i18n': { t: translate, getLocale: () => 'en-US' }, '../utils/i18n': { t: translate },
    '../utils/haptics': { triggerHaptic() {} },
  };
  const filename = 'src/pages/Settings/components/' + (options.detail ? 'SharedScheduleDetails' : 'SharedSchedulesManager') + '.jsx';
  const { default: Component, removeCachedSharedSchedule } = load(filename, mocks);
  const navigation = { navigate: (...args) => navigations.push(args), canGoBack: () => true,
    goBack: () => navigations.push(['back']), replace: (...args) => navigations.push(['replace', ...args]) };
  let tree, code = 'SHARED123';
  const element = () => React.createElement(Component, { navigation, route: { params: { code } } });
  await act(async () => { tree = create(element()); });
  t.after(async () => act(async () => tree.unmount()));
  const button = label => tree.root.findAllByType('Button').find(node => node.props.accessibilityLabel === label
    || node.findAllByType('Text').some(text => text.props.children === label));
  return { tree, state, copies, shares, deletes, confirmations, navigations, requests, appListeners, button, removeCachedSharedSchedule,
    async update(patch, nextCode = code) { Object.assign(state, patch); code = nextCode; await act(async () => tree.update(element())); },
    async focus(value) { focused = value; await act(async () => tree.update(element())); },
    rows: () => tree.root.findAllByType('Row'),
    text: () => tree.root.findAllByType('Text').map(node => String(node.props.children)).join('\n'),
  };
}

test('the manager lists only active shares with a countdown, opens details by code and copies the canonical HTTPS link', async t => {
  const env = await mount(t, { items: [share(), share({ id: 'EXPIRED123', scheduleName: 'Old', expiresAt: 1 })] });
  assert.doesNotMatch(env.text(), /Old/);
  assert.match(env.text(), /share.remaining/);
  await act(async () => env.button('share.copy_link: University').props.onPress());
  assert.deepEqual(env.copies, ['https://app.planitflow.com/share/SHARED123']);
  assert.match(env.text(), /common.copied/);
  await act(async () => env.button('share.manager_details: University').props.onPress());
  assert.deepEqual(env.navigations, [['SharedScheduleDetails', { code: 'SHARED123' }]]);
});

test('long share histories render one page at a time and refresh on returning from details', async t => {
  const env = await mount(t, { items: Array.from({ length: 45 }, (_, index) => share({ id: 'SHARED' + index, scheduleName: 'Course ' + index })) });
  assert.equal(env.tree.root.findAllByType('Button').filter(node => node.props.accessibilityLabel?.startsWith('share.copy_link:')).length, 20);
  await act(async () => env.button('share.manager_next').props.onPress());
  assert.match(env.text(), /Course 20/);
  assert.doesNotMatch(env.text(), /Course 0/);
  await env.focus(false); await env.focus(true);
  assert.equal(env.requests.length, 2);
});

test('a refresh that started before revocation cannot restore the revoked row', async t => {
  const reading = gate();
  const items = [share(), share({ id: 'SECOND123', scheduleName: 'Second Course' })];
  let reads = 0;
  const env = await mount(t, { fetchList: () => ++reads === 1 ? items : reading.promise });
  assert.match(env.text(), /University/);
  await act(async () => env.button('share.manager_refresh').props.onPress());
  assert.equal(reads, 2);

  await act(async () => env.removeCachedSharedSchedule('owner', 'SHARED123'));
  assert.doesNotMatch(env.text(), /University/);
  await act(async () => reading.resolve(items));
  assert.doesNotMatch(env.text(), /University/);
  assert.match(env.text(), /Second Course/);
  assert.equal(env.button('share.manager_refresh').props.disabled, false);
});

test('revocation during the first list read starts a fresh read', async t => {
  const reading = gate();
  const remaining = share({ id: 'SECOND123', scheduleName: 'Second Course' });
  let reads = 0;
  const env = await mount(t, { fetchList: () => ++reads === 1 ? reading.promise : [remaining] });

  await act(async () => env.removeCachedSharedSchedule('owner', 'SHARED123'));
  assert.equal(reads, 2);
  assert.match(env.text(), /Second Course/);
  await act(async () => reading.resolve([share(), remaining]));
  assert.doesNotMatch(env.text(), /University/);
});

test('a failed refresh retains the loaded list and exposes retry', async t => {
  let fail = false;
  const env = await mount(t, { fetchList: async () => { if (fail) throw new Error('offline'); return [share()]; } });
  fail = true;
  await act(async () => env.button('share.manager_refresh').props.onPress());
  assert.match(env.text(), /University/);
  assert.match(env.text(), /share.manager_load_failed/);
  fail = false;
  await act(async () => env.button('common.retry').props.onPress());
  assert.doesNotMatch(env.text(), /share.manager_load_failed/);
});

test('old account responses cannot replace the new account list and guests issue no private query', async t => {
  const reading = gate();
  const env = await mount(t, { fetchList: uid => uid === 'owner' ? reading.promise : Promise.resolve([share({ ownerId: uid, scheduleName: 'New account' })]) });
  await env.update({ user: { uid: 'new-owner' } });
  await act(async () => { reading.resolve([share()]); await reading.promise; });
  assert.match(env.text(), /New account/);
  assert.doesNotMatch(env.text(), /University/);
  await env.update({ user: null });
  assert.doesNotMatch(env.text(), /New account/);
  assert.equal(env.requests.length, 2);
  assert.match(env.text(), /share.manager_account_required/);
});

test('expired owner details retain the snapshot and disable sharing without creating a schedule', async t => {
  const expired = share({ expiresAt: 1 });
  const env = await mount(t, { detail: true, item: expired });
  assert.equal(env.tree.root.findByType('Preview').props.schedule, expired.scheduleData);
  assert.equal(env.button('share.copy_link').props.disabled, true);
  assert.equal(env.button('share.manager_share').props.disabled, true);
  assert.equal(env.button('share.manager_open_public'), undefined);
  assert.match(env.text(), /share.manager_ended_hint/);
});

test('an unsupported old snapshot does not prevent the owner from removing its shared link', async t => {
  const env = await mount(t, { detail: true, item: share({ scheduleData: null, previewError: 'share.manager_preview_failed', expiresAt: 1 }) });
  assert.equal(env.tree.root.findAllByType('Preview').length, 0);
  assert.match(env.text(), /share.manager_preview_failed/);
  await act(async () => env.rows().find(row => row.props.label === 'share.manager_remove').props.onPress());
  assert.deepEqual(env.deletes, ['SHARED123']);
});

test('copying a code and sharing a link keep the schedule data out of the shared message', async t => {
  const env = await mount(t, { detail: true });
  await act(async () => env.rows().find(row => row.props.label === 'share.code_label').props.onPress());
  assert.deepEqual(env.copies, ['SHARED123']);
  await act(async () => env.button('share.manager_share').props.onPress());
  assert.deepEqual(env.shares, [{ message: 'University: https://app.planitflow.com/share/SHARED123', url: 'https://app.planitflow.com/share/SHARED123' }]);
});

test('switching between copies and live links leaves only the selected access panel on screen', async t => {
  const live = 'LIVE' + 'A'.repeat(28);
  const env = await mount(t, { detail: true, platform: 'web', fetchItem: (_, id) => share({
    id, publicProjection: id !== live, live: id === live, scheduleId: id === live ? 'group' : undefined,
    requireSignIn: id === live, requireApproval: id === live,
  }) });
  // Orphaned host views can outlive the React components that created them.
  const panels = node => node.type === 'Members' ? [node.props] : (node.children || []).flatMap(panels);
  for (const code of [live, 'SHARED123', live, 'SHARED123']) {
    await env.update({}, code);
    const visible = panels(env.tree.toJSON());
    assert.deepEqual(visible.map(panel => panel.code), [code]);
    assert.equal(visible[0].scheduleId, code === live ? 'group' : undefined);
    assert.equal(visible[0].requireApproval, code === live);
  }
});

test('the web visitor preview stays on the current site while copying uses the public link', async t => {
  const env = await mount(t, { detail: true, platform: 'web' });
  const preview = env.button('share.manager_open_public');
  assert.equal(preview.props.href, '/share/SHARED123');
  assert.deepEqual(preview.props.hrefAttrs, { target: '_blank', rel: 'noopener noreferrer' });
  await act(async () => env.button('share.copy_link').props.onPress());
  const { WEB_APP_URL } = require('../src/config/website.cjs');
  assert.deepEqual(env.copies, [`${WEB_APP_URL}/share/SHARED123`]);
});

test('clipboard denial shows a recoverable error and never reports a successful copy', async t => {
  let deny = true;
  const env = await mount(t, { detail: true, copy: () => !deny });
  await act(async () => env.button('share.copy_link').props.onPress());
  assert.match(env.text(), /share.manager_copy_failed/);
  assert.doesNotMatch(env.text(), /common.copied/);
  deny = false;
  await act(async () => env.button('share.copy_link').props.onPress());
  assert.match(env.text(), /common.copied/);
  assert.doesNotMatch(env.text(), /share.manager_copy_failed/);
});

test('duplicate revoke presses open one confirmation and cancellation preserves the share', async t => {
  const confirmation = gate();
  const env = await mount(t, { detail: true, confirm: () => confirmation.promise });
  const revoke = env.rows().find(row => row.props.label === 'share.deactivate_btn').props.onPress;
  let first;
  await act(async () => { first = revoke(); await revoke(); });
  assert.equal(env.confirmations.length, 1);
  await act(async () => { confirmation.resolve(false); await first; });
  assert.deepEqual(env.deletes, []);
  assert.deepEqual(env.navigations, []);
  assert.equal(env.tree.root.findAllByType('Preview').length, 1);
});

test('deleting a link shows the loader once it is confirmed, not behind the question', async t => {
  const confirmation = gate(), deleting = gate();
  const env = await mount(t, { detail: true, confirm: () => confirmation.promise, delete: () => deleting.promise });
  const row = () => env.rows().find(item => item.props.label === 'share.deactivate_btn').props;
  let revoking;
  await act(async () => { revoking = row().onPress(); });
  assert.equal(row().loading, false);
  await act(async () => confirmation.resolve(true));
  assert.equal(row().loading, true);
  await act(async () => { deleting.resolve(); await revoking; });
  assert.equal(row().loading, false);
});

test('a revoke confirmed after switching accounts cannot delete the old account share', async t => {
  const confirmation = gate();
  const env = await mount(t, { detail: true, confirm: () => confirmation.promise,
    fetchItem: async uid => share({ ownerId: uid, scheduleName: uid }) });
  let revoking;
  await act(async () => { revoking = env.rows().find(row => row.props.label === 'share.deactivate_btn').props.onPress(); });
  await env.update({ user: { uid: 'new-owner' } });
  await act(async () => { confirmation.resolve(true); await revoking; });
  assert.deepEqual(env.deletes, []);
  assert.deepEqual(env.navigations, []);
});

test('a pending revoke cannot survive navigating to another shared record', async t => {
  const confirmation = gate();
  const env = await mount(t, { detail: true, confirm: () => confirmation.promise });
  let revoking;
  await act(async () => { revoking = env.rows().find(row => row.props.label === 'share.deactivate_btn').props.onPress(); });
  await env.update({}, 'OTHER123');
  await act(async () => { confirmation.resolve(true); await revoking; });
  assert.deepEqual(env.deletes, []);
});

test('lowercase detail routes show successful copy feedback for the canonical record', async t => {
  const env = await mount(t, { detail: true });
  await env.update({}, 'shared123');
  await act(async () => env.button('share.copy_link').props.onPress());
  assert.match(env.text(), /common.copied/);
  assert.deepEqual(env.copies, ['https://app.planitflow.com/share/SHARED123']);
});

test('revocation failures keep the snapshot visible and a successful retry returns to the list', async t => {
  let fail = true;
  const env = await mount(t, { detail: true, delete: async () => { if (fail) throw new Error('offline'); } });
  const revoke = () => env.rows().find(row => row.props.label === 'share.deactivate_btn').props.onPress();
  await act(async () => revoke());
  assert.match(env.text(), /share.manager_revoke_failed/);
  assert.equal(env.tree.root.findAllByType('Preview').length, 1);
  fail = false;
  await act(async () => revoke());
  assert.deepEqual(env.deletes, ['SHARED123', 'SHARED123']);
  assert.deepEqual(env.navigations, [['back']]);
});

test('an expiring share disappears from the open list without polling the backend', async t => {
  let current = 1000, expire;
  t.mock.method(Date, 'now', () => current);
  const nativeSetTimeout = global.setTimeout;
  t.mock.method(global, 'setTimeout', (callback, delay, ...args) => {
    if (delay === 101) { expire = callback; return 123; }
    return nativeSetTimeout(callback, delay, ...args);
  });
  const env = await mount(t, { items: [share({ expiresAt: 1100 })] });
  assert.equal(env.button('share.copy_link: University').props.disabled, false);
  current = 1101;
  await act(async () => expire());
  assert.equal(env.button('share.copy_link: University'), undefined);
  assert.match(env.text(), /share.manager_empty/);
  assert.equal(env.requests.length, 1);
});

test('the countdown wakes up when its remaining minute changes', async t => {
  const timers = [];
  t.mock.method(Date, 'now', () => 0);
  const nativeSetTimeout = global.setTimeout;
  t.mock.method(global, 'setTimeout', (callback, delay, ...args) => {
    if (delay > 1000) { timers.push(delay); return 123; }
    return nativeSetTimeout(callback, delay, ...args);
  });
  await mount(t, { items: [share({ expiresAt: 2 * 86400000 + 5 * 3600000 + 90000 })] });
  assert.equal(timers.at(-1), 30001);
});

test('the private details URL round-trips by code without embedding snapshot data', () => {
  const main = load('src/navigation/mainLayoutLinking.web.js').default;
  const config = { screens: { MainLayout: main, SharedSchedule: 'share/:code' } };
  const state = getStateFromPath('/settings/shared/SHARED123', config);
  const route = state.routes[0].state.routes[0].state.routes[0].state.routes.at(-1);
  assert.equal(route.name, 'SharedScheduleDetails');
  assert.equal(route.params.code, 'SHARED123');
  assert.equal(route.params.scheduleData, undefined);
  assert.equal(getPathFromState(state, config), '/settings/shared/SHARED123');
});

test('concurrent and split mounts share one list fetch and deleting updates the list without refetching', async t => {
  const initialFetch = gate();
  const listRequests = [];
  const deletes = [];
  const navigations = [];
  const state = { user: { uid: 'owner' }, global: { theme: ['dark', 'blue'] }, lang: 'en' };
  const items = [
    share({ id: 'FIRST123', scheduleName: 'First Course' }),
    share({ id: 'SECOND123', scheduleName: 'Second Course' }),
  ];
  const actual = serviceHarness().service;
  const service = {
    ...actual,
    getUserSharedSchedules: async uid => {
      listRequests.push(uid);
      return listRequests.length === 1 ? initialFetch.promise : items;
    },
    getOwnedSharedSchedule: async (_uid, code) => items.find(item => item.id === code) || share({ id: code }),
    deleteSharedSchedule: async code => { deletes.push(code); },
  };
  const FocusContext = React.createContext(true);
  const mocks = {
    'react-native': {
      View: 'View', Text: 'Text', TouchableOpacity: 'Button', Pressable: 'Button', ScrollView: 'ScrollView',
      Platform: { OS: 'web' }, useColorScheme: () => 'light', StyleSheet: { create: x => x, hairlineWidth: 1 },
      Share: { share: async () => {} },
      AppState: { addEventListener: () => ({ remove() {} }) },
    },
    'expo-clipboard': { setStringAsync: async () => true },
    '@react-navigation/native': {
      useFocusEffect: callback => {
        const focused = React.useContext(FocusContext);
        React.useEffect(() => (focused ? callback() : undefined), [callback, focused]);
      },
    },
    'phosphor-react-native': new Proxy({}, { get: (_target, name) => name }),
    '../../../context/ScheduleProvider': { useScheduleData: () => state },
    '../context/ScheduleProvider': { useScheduleTheme: () => ({ theme: state.global.theme }) },
    '../context/AppDialogContext': { useAppDialog: () => ({ confirm: async () => true }) },
    '../../../layouts/SettingsPresentationContext': { useSettingsPresentation: () => ({ embedded: true, split: true }) },
    '../../../services/shareService': service, '../services/shareService': service,
    '../../../layouts/SettingsScreenLayout': 'Layout', '../../../components/ui/BlymLoader': 'Loader',
    '../../../components/ui/AppButton': props => React.createElement('Button', props, React.createElement('Text', null, props.label)),
    '../../../components/ui/IconButton': 'Button',
    '../../../components/ui/TabSwitcher': 'Tabs', '../../../components/ui/SettingsKit/SettingsGroup': 'Group',
    '../../../components/ui/SettingsKit/SettingsRow': 'Row', '../../../components/schedule/SharedSchedulePreview': 'Preview',
    '../../../utils/i18n': { t: key => key, getLocale: () => 'en-US' }, '../utils/i18n': { t: key => key },
    '../utils/haptics': { triggerHaptic() {} },
  };
  const loaded = new Map();
  const Manager = load('src/pages/Settings/components/SharedSchedulesManager.jsx', mocks, loaded).default;
  const Details = load('src/pages/Settings/components/SharedScheduleDetails.jsx', mocks, loaded).default;
  const navigation = {
    navigate: (...args) => navigations.push(['navigate', ...args]),
    popTo: (...args) => navigations.push(['popTo', ...args]),
    setParams: (...args) => navigations.push(['setParams', ...args]),
    canGoBack: () => true,
    goBack: () => navigations.push(['back']),
    replace: (...args) => navigations.push(['replace', ...args]),
  };

  // Mount two sibling managers concurrently (e.g. split stack while initial list fetch is in-flight).
  let managerTree, detailsTree;
  await act(async () => {
    managerTree = create(React.createElement(FocusContext.Provider, { value: true },
      React.createElement(Manager, { navigation })));
    detailsTree = create(React.createElement(FocusContext.Provider, { value: true },
      React.createElement(Details, { navigation, route: { params: { code: 'FIRST123' } } })));
  });
  t.after(async () => act(async () => { managerTree?.unmount(); detailsTree?.unmount(); }));
  assert.equal(listRequests.length, 1, 'concurrent mounts must deduplicate in-flight list fetches');

  await act(async () => { initialFetch.resolve(items); await initialFetch.promise; });
  const textOf = tree => tree.root.findAllByType('Text').map(node => String(node.props.children)).join('\n');
  assert.match(textOf(managerTree), /First Course/);
  assert.match(textOf(detailsTree), /Second Course/);

  // Blur list screen as split details takes focus, then open another details screen (cached hit).
  await act(async () => {
    managerTree.update(React.createElement(FocusContext.Provider, { value: false },
      React.createElement(Manager, { navigation })));
  });
  assert.equal(listRequests.length, 1);

  // Delete from details, pop back to the list screen -> deleted share disappears with zero redundant list refetches.
  const revokeRow = detailsTree.root.findAllByType('Row').find(row => row.props.label === 'share.deactivate_btn');
  await act(async () => revokeRow.props.onPress());
  assert.deepEqual(deletes, ['FIRST123']);
  assert.deepEqual(navigations, [['popTo', 'SharedSchedulesManager']]);

  await act(async () => {
    detailsTree.unmount();
    detailsTree = null;
    managerTree.update(React.createElement(FocusContext.Provider, { value: true },
      React.createElement(Manager, { navigation })));
  });
  assert.equal(listRequests.length, 1, 'returning after deletion must not trigger a redundant full refetch');
  assert.doesNotMatch(textOf(managerTree), /First Course/);
  assert.match(textOf(managerTree), /Second Course/);

  // Manual refresh still forces a fresh Firestore collection read.
  const refreshButton = managerTree.root.findAllByType('Button').find(node => node.props.accessibilityLabel === 'share.manager_refresh');
  await act(async () => refreshButton.props.onPress());
  assert.equal(listRequests.length, 2);
});

test('the members listener checks each open list once and receives current names and photos without a refresh loop', async () => {
  let emit, fail = false;
  const calls = [], history = [], errors = [];
  const code = 'LIVE' + 'F'.repeat(28);
  const service = load('src/services/liveScheduleService.js', {
    '../config/firebase': { db: {} },
    'firebase/firestore': {
      collection: (_, ...parts) => parts.join('/'),
      onSnapshot: (path, options, next) => {
        assert.equal(path, 'users/owner/liveShares/group/liveMembers');
        emit = (rows, fromCache = false) => next({ docs: rows.map(row => ({ data: () => row })), metadata: { fromCache } });
        return () => {};
      },
    },
    './accountAccessService': {
      isCollaborationAction: () => false,
      postAccountRequest: async (uid, signal, endpoint, operation) => {
        assert.equal(uid, 'owner');
        assert.equal(endpoint, 'liveSchedules');
        calls.push(operation);
        if (fail) throw new Error('unavailable');
      },
    },
  });
  const start = () => service.watchLiveMembers('owner', 'group', code, rows => history.push(rows), error => errors.push(error.message));
  const stop = start();
  const rows = [
    { code: 'former', uid: 'former', status: 'active' },
    { uid: 'blocked', status: 'blocked' }, { uid: 'declined', status: 'declined', code },
    { uid: 'pending', status: 'pending', code, displayName: 'Old' },
    ...Array.from({ length: 50 }, (_, i) => ({ uid: 'reader' + i, status: 'active', code })),
  ];
  emit(rows, true);
  assert.equal(calls.length, 0);
  emit([]);
  emit(rows);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.map(call => call.memberIds.length), [50, 1]);
  assert.deepEqual(calls[1], { action: 'refreshMembers', code, memberIds: ['reader49'] });
  assert.deepEqual(calls.flatMap(call => call.memberIds), rows.slice(3).map(item => item.uid));
  emit([{ ...rows[3], displayName: 'Current', photoURL: 'published' }]);
  assert.equal(history.at(-1)[0].displayName, 'Current');
  assert.equal(history.at(-1)[0].photoURL, 'published');
  assert.equal(calls.length, 2);
  stop();
  fail = true;
  const cancel = start();
  emit(rows);
  cancel();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(errors, []);
  const retry = start();
  emit(rows);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(errors, ['profile_refresh_failed']);
  assert.equal(history.at(-1).length, rows.length - 1);
  retry();
});

function membersHarness(code, { confirmed = () => false } = {}) {
  const operations = [];
  const env = { operations, deliver: null, saving: null };
  const Row = props => React.createElement('Row', props, props.rightContent);
  env.Row = Row;
  env.Members = load('src/components/schedule/LiveScheduleMembers.jsx', {
    'react-native': { View: 'View', Text: 'Text', StyleSheet: { create: value => value } },
    'phosphor-react-native': { Check: 'Check', Prohibit: 'Prohibit', UserMinus: 'UserMinus', X: 'X' },
    '../../context/AppDialogContext': { useAppDialog: () => ({ confirm: async options => confirmed(options) }) },
    '../ui/AppButton': 'Button', '../ui/IconButton': 'IconButton', '../ui/TabSwitcher': 'Tabs', '../ui/AppSwitch': 'Switch',
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
    '../ui/BottomSheet': { __esModule: true, default: 'Sheet', SheetScrollView: 'Scroll' },
    '../ui/CloseButton': 'Close',
    '../ui/MorphingLoader': 'Loader',
    '../ui/SettingsKit/SettingsGroup': 'Group', '../ui/SettingsKit/SettingsRow': Row, '../ui/AccountAvatar': 'Avatar',
    './ReportPhotoButton': 'ReportPhoto',
    '../../services/liveScheduleService': {
      isLiveCode: key => key.startsWith('LIVE'),
      watchLiveMembers: (uid, scheduleId, key, next) => {
        assert.deepEqual([uid, scheduleId, key], ['owner', 'group', code]);
        env.deliver = next;
        return () => {};
      },
      changeLiveSchedule: async (uid, operation) => {
        assert.equal(uid, 'owner');
        operations.push(operation);
        await env.saving;
        return env.respond ? env.respond(operation) : operation;
      },
    },
  }).default;
  return env;
}

test('owners can review requests, change approval and remove, block or unblock a follower', async t => {
  const code = 'LIVE' + '5'.repeat(28);
  let confirmed = false, tree;
  const env = membersHarness(code, { confirmed: () => confirmed });
  const { operations } = env;
  await act(async () => { tree = create(React.createElement(env.Members, {
    uid: 'owner', scheduleId: 'group', code, requireApproval: true, themeColors: {}, lang: 'uk',
  })); });
  t.after(async () => act(async () => tree.unmount()));
  const show = status => act(async () => env.deliver([{ uid: 'reader', displayName: 'Назар', publicId: 'ABCD-2222',
    photoURL: 'https://example.com/nazar.jpg', comment: 'Назар Коваль, КН-21', revision: status, status }]));
  const press = label => act(async () => [...tree.root.findAllByType('Button'), ...tree.root.findAllByType('IconButton')]
    .find(node => (node.props.tooltip || node.props.label) === label).props.onPress());
  const rows = () => tree.root.findAllByType(env.Row);
  const member = () => rows().find(row => row.props.label === 'Назар');
  await show('pending');
  assert.deepEqual([member().props.value, member().props.desc], ['ABCD-2222', '«Назар Коваль, КН-21»']);
  assert.equal(member().props.leading.props.photoURL, 'https://example.com/nazar.jpg');
  assert.equal(tree.root.findByType('ReportPhoto').props.photoURL, 'https://example.com/nazar.jpg');
  assert.equal(rows()[0].props.disabled, true);
  await act(async () => rows()[1].props.onPress());
  assert.equal(operations[0].requireApproval, false);
  assert.equal(operations[0].requireSignIn, true);
  assert.equal(rows()[1].props.accessibilityState.checked, false);
  await press('Відхилити запит');
  await press('Схвалити');
  await show('active');
  assert.equal(member().props.desc, '«Назар Коваль, КН-21»');
  await press('Відписати');
  await press('Заблокувати');
  assert.equal(operations.length, 3);
  confirmed = true;
  await press('Відписати');
  await press('Заблокувати');
  await show('blocked');
  await act(async () => tree.root.findByType('Tabs').props.onTabPress('blocked'));
  await press('Розблокувати');
  assert.deepEqual(operations.map(op => op.action), ['policy', 'decline', 'approve', 'remove', 'block', 'unblock']);
  assert.deepEqual(operations[4], { code, scheduleId: 'group', action: 'block', memberId: 'reader', revision: 'active' });
});

test('the follower list and each access switch show a loader while they wait', async t => {
  const code = 'LIVE' + '7'.repeat(28);
  const env = membersHarness(code), saving = gate();
  env.saving = saving.promise;
  let tree;
  await act(async () => { tree = create(React.createElement(env.Members, {
    uid: 'owner', scheduleId: 'group', code, requireSignIn: true, requireApproval: false, themeColors: {}, lang: 'uk',
  })); });
  t.after(async () => act(async () => tree.unmount()));
  assert.equal(tree.root.findAllByType('Loader').length, 1);
  await act(async () => env.deliver([]));
  assert.equal(tree.root.findAllByType('Loader').length, 0);
  const switches = () => tree.root.findAllByType(env.Row).slice(0, 2);
  const loading = () => switches().map(row => row.props.loading);
  assert.deepEqual(loading(), [false, false]);
  await act(async () => { switches()[1].props.onPress(); });
  assert.deepEqual(loading(), [false, true]);
  await act(async () => { saving.resolve(); });
  assert.deepEqual(loading(), [false, false]);
});

test('owners see people sorted into tabs and can approve every request at once', async t => {
  const code = 'LIVE' + '6'.repeat(28);
  let tree;
  const env = membersHarness(code);
  await act(async () => { tree = create(React.createElement(env.Members, {
    uid: 'owner', scheduleId: 'group', code, requireApproval: true, themeColors: {}, lang: 'uk',
  })); });
  t.after(async () => act(async () => tree.unmount()));
  const person = (uid, status) => ({ uid, publicId: uid.toUpperCase(), revision: uid, status });
  await act(async () => env.deliver([person('a', 'pending'), person('b', 'pending'), person('c', 'active'),
    person('d', 'declined'), person('e', 'blocked')]));
  const tabs = () => tree.root.findByType('Tabs');
  const labels = () => tree.root.findAllByType(env.Row).map(row => row.props.label).filter(label => /^[A-E]$/.test(label));
  assert.deepEqual(tabs().props.tabs.map(tab => [tab.id, tab.count]), [['pending', 2], ['active', 1], ['blocked', 1]]);
  assert.equal(tabs().props.activeTab, 'pending');
  assert.deepEqual(labels(), ['A', 'B', 'D']);
  await act(async () => tabs().props.onTabPress('blocked'));
  assert.deepEqual(labels(), ['E']);
  await act(async () => tabs().props.onTabPress('pending'));
  const approveAll = tree.root.findAllByType('Group').map(group => group.props.headerRight).find(Boolean);
  assert.equal(approveAll.props.label, 'Схвалити всі');
  await act(async () => approveAll.props.onPress());
  assert.deepEqual(env.operations.map(op => [op.action, op.memberId, op.revision]), [['approve', 'a', 'a'], ['approve', 'b', 'b']]);
  // Once the last blocked account is gone its tab disappears and the list falls back to a remaining one.
  await act(async () => tabs().props.onTabPress('blocked'));
  await act(async () => env.deliver([person('c', 'active')]));
  assert.equal(tree.root.findAllByType('Tabs').length, 1);
  assert.deepEqual(tabs().props.tabs.map(tab => tab.id), ['pending', 'active']);
  assert.equal(tabs().props.activeTab, 'active');
  assert.deepEqual(labels(), ['C']);
});

test('editing requests need an individual decision even when the owner approves every viewer', async t => {
  const code = 'LIVE' + 'A'.repeat(28), dialogs = [];
  let confirmed = false, tree;
  const env = membersHarness(code, { confirmed: options => { dialogs.push(options); return confirmed; } });
  await act(async () => { tree = create(React.createElement(env.Members, {
    uid: 'owner', scheduleId: 'group', code, themeColors: {}, lang: 'en',
  })); });
  t.after(async () => act(async () => tree.unmount()));
  const person = { uid: 'follower', displayName: 'Alex', publicId: 'ABCD-2222', status: 'active', revision: 7 };
  const request = { ...person, editAccess: 'requested' };
  const press = label => act(async () => [...tree.root.findAllByType('Button'), ...tree.root.findAllByType('IconButton')]
    .find(node => (node.props.tooltip || node.props.label) === label).props.onPress());
  await act(async () => env.deliver([request, ...['one', 'two'].map(uid => ({ uid, publicId: uid, status: 'pending', revision: 1 }))]));
  const tabs = tree.root.findByType('Tabs');
  assert.equal(tabs.props.activeTab, 'pending');
  assert.equal(tabs.props.tabs[0].count, 3);
  const approveAll = tree.root.findAllByType('Group').map(group => group.props.headerRight).find(Boolean);
  await act(async () => approveAll.props.onPress());
  assert.deepEqual(env.operations.map(op => [op.action, op.memberId]), [['approve', 'one'], ['approve', 'two']]);
  assert.equal(tree.root.findAllByType(env.Row).find(row => row.props.label === 'Alex').props.desc, 'Wants to edit classes');
  await press('Editor permissions');
  assert.equal(tree.root.findByType('Sheet').props.accessibilityLabel, 'Editor permissions · Alex · ABCD-2222');
  await act(async () => tree.root.findByType('Sheet').props.onClose());
  assert.equal(env.operations.length, 2, 'cancelled grants send no operation');
  await press('Decline editing request');
  await act(async () => env.deliver([{ ...person, revision: 8 }]));
  confirmed = true;
  await press('Editor permissions');
  await press('Allow editing');
  await act(async () => env.deliver([{ ...person, revision: 9, editAccess: 'editor' }]));
  await press('Editor permissions');
  await press('Revoke editing access');
  assert.ok(dialogs.at(-1).title.includes('Alex · ABCD-2222'));
  assert.equal(dialogs.at(-1).destructive, true);
  assert.deepEqual(env.operations.slice(2), ['denyEdit', 'setEditPermissions', 'revokeEdit'].map((action, index) => ({
    action, code, scheduleId: 'group', memberId: 'follower', revision: index + 7,
    ...(index === 1 && { editPermissions: ['addClass', 'updateClass', 'changeTime'] }),
  })));
});

test('the owner adjusts one editor’s rights and cannot overwrite a newer decision', async t => {
  const code = 'LIVE' + 'B'.repeat(28), env = membersHarness(code);
  let tree;
  await act(async () => { tree = create(React.createElement(env.Members, {
    uid: 'owner', scheduleId: 'group', code, themeColors: {}, lang: 'en',
  })); });
  t.after(async () => act(async () => tree.unmount()));
  const member = { uid: 'alex', publicId: 'ID1', status: 'active', revision: 'r1', editAccess: 'editor' };
  const other = { ...member, uid: 'bob', publicId: 'ID2' };
  const button = label => tree.root.findAllByType('Button').find(node => node.props.label === label);
  const open = () => act(async () => tree.root.findByProps({ accessibilityLabel: 'Editor permissions · ID1' }).props.onPress());
  const switches = () => tree.root.findByType('Sheet').findAllByType(env.Row).map(node => node.props);
  const toggle = index => act(async () => switches()[index].onPress());
  const checked = () => switches().map(row => row.accessibilityState.checked);
  await act(async () => env.deliver([other, member]));
  await open();
  assert.deepEqual(checked(), Array(7).fill(true), 'legacy editors keep their existing access');
  assert.equal(button('Save').props.disabled, true);
  await toggle(4);
  assert.deepEqual(checked(), [true, true, true, true, false, false, false]);
  assert.ok(switches().slice(5).every(row => row.disabled));
  for (const index of [0, 1, 2, 3]) await toggle(index);
  assert.equal(button('Save').props.disabled, true, 'empty permissions cannot be granted');
  await toggle(2);
  env.respond = () => { throw new Error('app_check'); };
  await act(async () => button('Save').props.onPress());
  assert.equal(tree.root.findAllByProps({ accessibilityRole: 'alert' }).length, 1);
  assert.deepEqual(checked(), [false, false, true, false, false, false, false]);
  env.respond = null;
  await act(async () => button('Save').props.onPress());
  assert.equal(tree.root.findAllByType('Sheet').length, 0);
  assert.deepEqual(env.operations[1], { code, action: 'setEditPermissions', memberId: 'alex', scheduleId: 'group',
    revision: 'r1', editPermissions: ['changeTime'] });
  await act(async () => env.deliver([other, { ...member, revision: 'r2', editPermissions: ['changeTime'] }]));
  await open();
  await toggle(4);
  await toggle(5);
  assert.deepEqual(checked(), [false, false, true, false, true, true, false]);
  await act(async () => env.deliver([other, { ...member, revision: 'r3' }]));
  assert.ok(switches().every(row => row.disabled));
  assert.equal(button('Save'), undefined);
  assert.ok(button('Close'));
  assert.equal(env.operations.length, 2);
});

test('closing the access panel cancels a pending editing confirmation', async t => {
  const code = 'LIVE' + 'D'.repeat(28), decision = gate();
  const env = membersHarness(code, { confirmed: () => decision.promise });
  let tree, granting;
  await act(async () => { tree = create(React.createElement(env.Members, {
    uid: 'owner', scheduleId: 'group', code, themeColors: {}, lang: 'en',
  })); });
  await act(async () => env.deliver([{ uid: 'reader', status: 'active', publicId: 'ID', editAccess: 'editor', revision: 2 }]));
  await act(async () => tree.root.findByProps({ label: 'Editor permissions' }).props.onPress());
  await act(async () => { granting = tree.root.findByProps({ label: 'Revoke editing access' }).props.onPress(); });
  await act(async () => tree.unmount());
  await act(async () => { decision.resolve(true); await granting; });
  assert.deepEqual(env.operations, []);
});

test('static share codes never expose editing or backups, even with a schedule ID', async t => {
  const code = 'SNAPSHOT', env = membersHarness(code);
  let tree;
  await act(async () => { tree = create(React.createElement(env.Members, {
    uid: 'owner', scheduleId: 'group', code, themeColors: {}, lang: 'en',
  })); });
  t.after(async () => act(async () => tree.unmount()));
  await act(async () => env.deliver([{ uid: 'viewer', publicId: 'AA', status: 'active', editAccess: 'requested' }]));
  assert.equal(tree.root.findAllByType('Button').length, 0);
  assert.ok(!tree.root.findAllByType(env.Row).some(row => row.props.label === 'Backups and change log'));
  assert.deepEqual(env.operations, []);
});

test('owners review paginated changes and must refresh after a stale backup operation', async t => {
  const code = 'LIVE' + 'C'.repeat(28), at = Date.now();
  let confirmed = false, tree;
  const env = membersHarness(code, { confirmed: options => options.destructive && confirmed });
  const backup = { id: 'prior', actor: 'owner', version: 4, automatic: true, at };
  const classChange = { id: 'v5', actor: 'BB-22', action: 'addClass', detail: 'English 10:00', dayIndex: 0, week: 2, version: 5, at };
  let version = 5;
  env.respond = operation => {
    if (operation.action === 'restoreBackup') throw new Error('stale_version');
    if (operation.action !== 'collaboration') return { updated: true };
    if (!operation.cursor) return { backups: [backup], events: [classChange], nextCursor: 'v5', sourceVersion: version };
    return { events: [
      { id: 'grant', actor: 'owner', action: 'grantEdit', target: 'BB-22', at },
      { id: 'v4', actor: 'owner', action: 'ownerUpdate', counts: { added: 1, changed: 0, removed: 3 }, at },
    ] };
  };
  await act(async () => { tree = create(React.createElement(env.Members, {
    uid: 'owner', scheduleId: 'group', code, themeColors: {}, lang: 'en',
  })); });
  t.after(async () => act(async () => tree.unmount()));
  const row = label => tree.root.findAllByType(env.Row).find(item => item.props.label === label);
  const button = label => [...tree.root.findAllByType('Button'), ...tree.root.findAllByType('IconButton')]
    .find(item => (item.props.tooltip || item.props.label) === label);
  const tab = id => act(async () => tree.root.findByType('Tabs').props.onTabPress(id));
  assert.deepEqual(env.operations, []);
  await act(async () => row('Backups and change log').props.onPress());
  assert.deepEqual(env.operations, [{ action: 'collaboration', code }]);
  await tab('events');
  assert.match(row('Class added').props.desc, /Week 2 · Mon · English 10:00/);
  assert.equal(row('Class added').props.value, 'BB-22');
  await act(async () => row('Show earlier changes').props.onPress());
  assert.deepEqual(env.operations.at(-1), { action: 'collaboration', code, cursor: 'v5' });
  assert.equal(row('Editing access granted').props.value, 'Owner → BB-22');
  assert.match(row('Schedule updated').props.desc, /^1 class added · 3 classes removed · /);
  assert.ok(row('Class added'));
  assert.equal(row('Show earlier changes'), undefined);
  await tab('backups');
  await act(async () => button('Delete backup').props.onPress());
  assert.equal(env.operations.length, 2);
  confirmed = true;
  await act(async () => button('Restore').props.onPress());
  assert.deepEqual(env.operations.at(-1), { action: 'restoreBackup', code, backupId: backup.id, sourceVersion: 5 });
  assert.equal(button('Delete backup'), undefined);
  assert.match(tree.root.findByProps({ accessibilityRole: 'alert' }).props.children, /schedule changed/);
  version = 6;
  await act(async () => button('Refresh backups and log').props.onPress());
  await act(async () => button('Delete backup').props.onPress());
  assert.deepEqual(env.operations.slice(-2), [
    { action: 'deleteBackup', code, backupId: backup.id, sourceVersion: 6 },
    { action: 'collaboration', code },
  ]);
});
