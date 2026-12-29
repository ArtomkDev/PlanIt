const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

// Keep the fixed dates and the daylight saving cases in the same time zone.
process.env.TZ = 'America/New_York';
global.IS_REACT_ACT_ENVIRONMENT = true;
const compiled = new Map();
function load(relative, mocks = {}) {
  const absolute = path.resolve(__dirname, '..', relative);
  const filename = require.resolve(require('node:fs').existsSync(absolute + '.jsx') ? absolute + '.jsx' : absolute);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    return name.startsWith('.') ? load(path.resolve(path.dirname(filename), name), mocks) : original(name);
  };
  if (!compiled.has(filename)) compiled.set(filename, babel.transformFileSync(filename).code);
  mod._compile(compiled.get(filename), filename);
  return mod.exports;
}

const { getPlannerTasks, buildWeeklyPlan, getPlanBlocksWithStatus, getUnplannedTasks } = load('src/utils/weeklyPlanner.js');
const options = { start: '09:00', end: '20:00', dailyLimit: 120, daysOff: [], breakMinutes: 10 };
const now = new Date(2026, 11, 14, 9, 1); // Monday
const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const lesson = (startTime, endTime) => ({ subjectId: 'a', timeMode: 'custom', startTime, endTime });

test('refreshes linked deadlines, combines overlapping classes and keeps original tasks intact', () => {
  const schedules = [
    { id: 'one', repeat: 2, starting_week: '2026-12-07',
      schedule: [{ week1: [], week2: [lesson('09:00', '10:00'), lesson('11:00', '12:00')] }],
      tasks: [
        { id: 'done', completed: true },
        { id: 'deleted', isDeleted: true },
        { id: 'a', lessonRef: { date: '2026-12-14', lessonIndex: 1, start: '14:30' } },
      ] },
    { id: 'two', schedule: [{ week1: [lesson('09:30', '10:30')] }],
      tasks: [{ id: 'a', lessonRef: { date: '2026-12-14' } }] },
    { id: 'deleted', isDeleted: true, tasks: [{ id: 'ignore' }] },
  ];
  const before = structuredClone(schedules);
  const tasks = getPlannerTasks(schedules).map(task => ({ ...task, minutes: 45 }));
  assert.deepEqual(tasks.map(task => task.deadline), [at(14, 11), at(15, 0)]);
  assert.notEqual(tasks[0].key, tasks[1].key);
  const result = buildWeeklyPlan(schedules, tasks, options, now);
  assert.deepEqual(result.blocks, [
    { key: tasks[0].key, start: at(14, 10, 30), end: at(14, 11) },
    { key: tasks[1].key, start: at(14, 12), end: at(14, 12, 45) },
  ]);
  assert.deepEqual(result.unplanned, [{ key: tasks[0].key, minutes: 15 }]);
  assert.deepEqual(schedules, before);
});

test('a changed cycle anchor follows the same series on that date without guessing from a slot alone', () => {
  const link = { date: '2026-12-14', dayIndex: 0, weekKey: 'week1', lessonIndex: 0, subjectId: 'a', start: '14:30' };
  const schedule = {
    id: 'one', repeat: 2, starting_week: '2026-12-07',
    schedule: [{ week2: [{ ...lesson('10:00', '11:00'), recurrence: { id: 'seminar' } }] }],
    tasks: [
      { id: 'linked', lessonRef: { ...link, seriesId: 'seminar' } },
      { id: 'other', lessonRef: { ...link, seriesId: 'lecture' } },
      { id: 'legacy', lessonRef: link },
    ],
  };
  const entries = getPlannerTasks([schedule]);
  assert.deepEqual(entries.map(entry => entry.deadline), [at(14, 10), at(14, 14, 30), at(14, 14, 30)]);
  assert.equal(entries[0].task.lessonRef.weekKey, 'week2');
  assert.equal(schedule.tasks[0].lessonRef.weekKey, 'week1');
});

test('spreads work across the next seven local days, respects breaks, daily limits, weekends and overdue tasks', () => {
  const tasks = [
    { key: 'overdue', minutes: 30, deadline: at(14, 9) },
    { key: 'skip', minutes: 0, deadline: at(14, 15) },
    { key: 'work', minutes: 480, deadline: Infinity },
  ];
  const result = buildWeeklyPlan([], tasks, { ...options, daysOff: [0, 6], dailyLimit: 90 }, now);
  assert.equal(result.blocks.length, 10);
  assert.equal(result.blocks[0].start, at(14, 9, 5));
  assert.equal(result.blocks[1].start, at(14, 10, 15));
  assert.equal(result.blocks.at(-1).end, at(18, 10, 40));
  assert.deepEqual(result.unplanned, [{ key: 'overdue', minutes: 30 }, { key: 'work', minutes: 30 }]);
  const invalid = buildWeeklyPlan([], tasks, { ...options, end: options.start }, now);
  assert.deepEqual(invalid.blocks, []);
  const week = buildWeeklyPlan([], tasks, { ...options, dailyLimit: 60 }, now);
  assert.equal(week.blocks.length, 7);
  assert.equal(week.blocks.at(-1).end, at(20, 10));
});

test('prefers a continuous block and lets a smaller task reuse the earlier gap', () => {
  const schedules = [{ id: 'a', schedule: [{ week1: [lesson('09:30', '09:45')] }] }];
  const tasks = [
    { key: 'work', minutes: 60, deadline: at(14, 11) },
    { key: 'read', minutes: 15, deadline: at(14, 12) },
  ];
  const result = buildWeeklyPlan(schedules, tasks, { ...options, breakMinutes: 25 }, now);
  assert.deepEqual(result.blocks, [
    { key: 'read', start: at(14, 9, 5), end: at(14, 9, 20) },
    { key: 'work', start: at(14, 9, 45), end: at(14, 10, 45) },
  ]);
});

test('uses the right cycle week and includes overnight classes from the previous day across New Year', () => {
  const schedules = [{
    id: 'one', repeat: 2, starting_week: '2026-12-28',
    start_time: '00:20', duration: 40, slotDurations: [40],
    schedule: [
      { week1: [lesson('00:00', '06:00')], week2: [{ subjectId: 'b', timeMode: 'slot', slotNumber: 1 }] },
      {}, {}, {}, {}, {}, { week1: [lesson('23:30', '00:30')] },
    ],
    tasks: [{ id: 'work', lessonRef: { date: '2027-01-04' } }],
  }];
  const tasks = getPlannerTasks(schedules).map(entry => ({ ...entry, minutes: 45 }));
  const { key, deadline } = tasks[0];
  const monday = new Date(2027, 0, 4);
  const timestamp = (hour, minute) => new Date(2027, 0, 4, hour, minute).getTime();
  assert.equal(deadline, new Date(2027, 0, 5).getTime());

  const result = buildWeeklyPlan(schedules, tasks, { ...options, start: '00:00', end: '02:00' }, monday);
  assert.deepEqual(result, { blocks: [{ key, start: timestamp(1, 0), end: timestamp(1, 45) }], unplanned: [] });

  const entries = new Map([[key, tasks[0]]]);
  const overlapping = { key, start: timestamp(0, 0), end: timestamp(0, 15) };
  const overrides = getPlanBlocksWithStatus(schedules, [overlapping, ...result.blocks], entries, monday);
  assert.deepEqual(overrides.map(block => block.status), ['class_conflict', null]);
});

test('classifies saved blocks against current deadlines and classes without changing the original plan', () => {
  const byClass = { id: 'classes', schedule: [{ week1: [lesson('11:00', '12:00')] }] };
  const work = {
    id: 'work',
    tasks: [{ id: 'x', lessonRef: { date: '2026-12-14', lessonIndex: 0, start: '16:00' } }, { id: 'y' }],
    schedule: [{ week1: [lesson('13:00', '14:00')] }],
  };
  const schedules = [byClass, work];
  const entries = new Map(getPlannerTasks(schedules).map(entry => [entry.key, entry]));
  const [x, y] = entries.keys();
  const blocks = [
    { key: y, start: at(14, 9), end: at(14, 10) },
    { key: y, start: at(14, 10, 30), end: at(14, 11) },
    { key: y, start: at(14, 11, 30), end: at(14, 12, 30) },
    { key: x, start: at(14, 14), end: at(14, 15) },
  ];
  const before = structuredClone(blocks);
  const statuses = getPlanBlocksWithStatus(schedules, blocks, entries, at(14, 10)).map(block => block.status);
  assert.deepEqual(statuses, ['ended', null, 'class_conflict', 'deadline_conflict']);
  assert.deepEqual(blocks, before);
});

function storageMock() {
  const items = new Map();
  return {
    items,
    getItem: async key => items.get(key) ?? null,
    setItem: async (key, value) => { items.set(key, value); },
    removeItem: async key => { items.delete(key); },
  };
}

function weeklyStorage(store, requestPremiumAccess, requestAccountAccess) {
  return load('src/services/weeklyPlanStorage.js', {
    '@react-native-async-storage/async-storage': store,
    'expo-crypto': require('node:crypto'),
    './accountAccessService': { requestPremiumAccess, requestAccountAccess },
  });
}

test('the free save is scoped to the current account, survives Premium expiry and is removed on account deletion', async () => {
  const store = storageMock();
  const calls = [];
  const service = weeklyStorage(store, async (...args) => {
    calls.push(args);
    return { claimed: true };
  });
  const blocks = [{ key: 'a', start: at(14, 9), end: at(14, 10) }];
  const paid = await service.saveWeeklyPlan('a', blocks, true);
  assert.equal(paid.usedFreePlan, false);
  const [free, duplicate] = await Promise.all([
    service.saveWeeklyPlan('a', blocks, false),
    service.saveWeeklyPlan('a', [], false),
  ]);
  assert.equal(free.usedFreePlan, true);
  assert.deepEqual(duplicate, free);
  assert.deepEqual(await service.saveWeeklyPlan('a', blocks, true), free);
  assert.deepEqual(await service.saveWeeklyPlan('a', [], false), free);
  await service.saveWeeklyPlan(null, blocks, false);
  await Promise.all([service.saveWeeklyPlan('a', blocks, true), service.clearAccountWeeklyPlan('a')]);
  assert.equal((await service.loadWeeklyPlan('a')).usedFreePlan, false);
  const guest = await service.loadWeeklyPlan(null);
  assert.deepEqual(guest.blocks, free.blocks);
  assert.ok(guest.freePlanResetAt > Date.now());
  assert.equal(guest.freePlanId, undefined);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 2), ['a', 'claimPlan']);
  assert.match(calls[0][2], /^[a-f0-9-]{36}$/);
});

test('a lost Free plan response can recover after restart or retry without sending the plan', async () => {
  const store = storageMock();
  const blocks = [{ key: 'sensitive-task-id', start: at(14, 9), end: at(14, 10) }];
  let id;
  const first = weeklyStorage(store, async (...args) => {
    assert.ok(!JSON.stringify(args).includes('sensitive-task-id'));
    id = args[2];
    throw new Error('timeout');
  });
  await assert.rejects(first.saveWeeklyPlan('a', blocks, false), /plan_unavailable/);
  const restarted = weeklyStorage(store, async (uid, action, retryId) => {
    assert.equal(retryId, id);
    return { claimed: true };
  });
  assert.deepEqual((await restarted.loadWeeklyPlan('a')).blocks, []);
  assert.deepEqual((await restarted.loadWeeklyPlan('a', 'unrelated')).blocks, []);
  const recovered = { usedFreePlan: true, blocks, freePlanId: id, freePlanResetAt: 0 };
  assert.deepEqual(await restarted.loadWeeklyPlan('a', id), recovered);
  const cloud = { usedFreePlan: false, blocks: [] };
  assert.deepEqual(await restarted.loadWeeklyPlan('a', id, cloud), recovered);
  const confirmed = await restarted.saveWeeklyPlan('a', blocks, false);
  assert.ok(confirmed.freePlanResetAt > Date.now());
  assert.deepEqual(confirmed, { ...recovered, freePlanResetAt: confirmed.freePlanResetAt });
  assert.equal(JSON.parse([...store.items.values()][0]).pending, undefined);
  assert.equal(await restarted.loadWeeklyPlan('a', id, cloud), cloud);
  assert.deepEqual(await restarted.loadWeeklyPlan('a', id, cloud, confirmed.freePlanResetAt), confirmed);
});

test('the losing device keeps its existing plan and a stale Free client cannot spend a Premium allowance', async () => {
  const store = storageMock();
  const blocks = [{ key: 'existing', start: at(14, 9), end: at(14, 10) }];
  const proposed = [{ ...blocks[0], key: 'proposal' }];
  const losing = weeklyStorage(store, async () => ({ claimed: false }));
  const paid = await losing.saveWeeklyPlan('a', blocks, true);
  await assert.rejects(losing.saveWeeklyPlan('a', proposed, false), /plan_used/);
  assert.equal(JSON.parse([...store.items.values()][0]).pending, undefined);
  assert.deepEqual(await losing.loadWeeklyPlan('a', 'different'), paid);
  const restored = weeklyStorage(store, async () => ({ premium: true }));
  const latest = await restored.saveWeeklyPlan('a', proposed, false);
  assert.deepEqual(latest, { usedFreePlan: false, blocks: proposed });
});

test('a stale Free preview cannot publish an older local plan as a newly accepted save', async () => {
  const store = storageMock();
  const confirm = async () => ({ claimed: true });
  const first = weeklyStorage(store, confirm);
  const stale = weeklyStorage(store, () => assert.fail('An existing Free save must not claim again'));
  const settings = { usedFreePlan: false, options, durations: {}, scheduleIds: null };
  const blocks = [{ key: 'first', start: at(14, 9), end: at(14, 10) }];
  const saved = await first.saveWeeklyPlan('a', blocks, false, settings);
  await assert.rejects(stale.saveWeeklyPlan('a', [], false, settings), /plan_used/);
  assert.deepEqual(await stale.loadWeeklyPlan('a'), saved);
});

test('saved estimates retain partial work and distinguish new tasks from deliberately skipped tasks', () => {
  const schedules = [
    { id: 'a', tasks: [{ id: 'essay' }, { id: 'skip' }, { id: 'new' }, { id: 'done', completed: true }] },
    { id: 'b', tasks: [{ id: 'essay' }] },
  ];
  const entries = new Map(getPlannerTasks(schedules).map(entry => [entry.key, entry]));
  const [key, skip, added, other] = entries.keys();
  const blocks = [{ key, start: at(14, 9), end: at(14, 10) }, { key, start: at(15, 9), end: at(15, 9, 15) }];
  const plan = { blocks, durations: { [key]: 120, [skip]: 0 }, scheduleIds: ['a'] };
  assert.deepEqual(getUnplannedTasks(plan, entries), [{ key, minutes: 45 }, { key: added, minutes: null }]);
  assert.deepEqual(getUnplannedTasks({ blocks }, entries), [skip, added, other].map(key => ({ key, minutes: null })));
});

test('legacy plans and free-save limits survive missing or damaged optional settings', async () => {
  const store = storageMock();
  const service = load('src/services/weeklyPlanStorage.js', { '@react-native-async-storage/async-storage': store });
  const legacy = { usedFreePlan: true, blocks: [{ key: 'essay', start: at(14, 9), end: at(14, 10) }] };
  store.items.set('weekly_plan:guest', JSON.stringify(legacy));
  assert.deepEqual(await service.loadWeeklyPlan(null), legacy);
  const damaged = { ...legacy, freePlanResetAt: Date.now() + 10000, options: { ...options, daysOff: [7] }, scheduleIds: 1, durations: { essay: 60, extra: -1 } };
  store.items.set('weekly_plan:guest', JSON.stringify(damaged));
  const recovered = { ...legacy, freePlanResetAt: damaged.freePlanResetAt, durations: { essay: 60 } };
  assert.deepEqual(await service.loadWeeklyPlan(null), recovered);
  assert.deepEqual(await service.saveWeeklyPlan(null, [], false), recovered);
  assert.equal(store.items.get('weekly_plan:guest'), JSON.stringify(damaged));
  for (const invalid of [{ hours: null }, { busy: null }, { widget: 'false' }, { remind: 1 }, { auto: 'yes' }]) {
    assert.deepEqual(service.normalizeWeeklyPlan({ ...legacy, options: { ...options, ...invalid } }), legacy);
  }
});

function mountPlanner(t, getData, toggleCompleted, confirm = async () => true, addTasks) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: at(14, 8) });
  const storage = storageMock();
  const setGlobalDraft = t.mock.fn(update => update(getData().global ?? {}));
  const Screen = load('src/pages/Settings/components/Premium/WeeklyPlanner.jsx', {
    '@react-native-async-storage/async-storage': storage,
    'expo-crypto': require('node:crypto'),
    './accountAccessService': { requestPremiumAccess: async () => ({ claimed: true }) },
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) },
      Platform: { OS: 'web' }, Text: 'Text', View: 'View', StyleSheet: { create: x => x } },
    'phosphor-react-native': {},
    '../../../../context/ScheduleProvider': { useScheduleData: getData, useScheduleActions: () => ({ setGlobalDraft }) },
    '../../../../context/AppDialogContext': { useAppDialog: () => ({ confirm }) },
    '../../../../hooks/useNotificationAccess': () => ({ enableNotifications: async () => true }),
    '../../../../hooks/useTaskActions': () => ({ toggleCompleted, addTasks }),
    '../../../../components/CalendarSheet/CalendarSheet': 'Calendar',
    '../../../../components/ui/AppTextInput': 'Input',
    '../../../Tasks/components/FocusPanel': { default: 'FocusPanel' },
    '../../../../layouts/SettingsScreenLayout': 'Layout',
    '../../../../components/ui/AppButton': 'Button',
    '../../../../components/ui/AppSwitch': 'Switch',
    '../../../../components/ui/WebTimePicker': 'Time',
    '../../../../components/ui/AppDateTimePicker': 'Picker',
    '../../../../components/ui/SelectionButton': 'Day',
    '../../../../components/ui/IconButton': 'IconButton',
    '../../../../components/ui/MorphingLoader': 'Loader',
    '../../../../components/ui/TimeFieldPicker': { dateToTimeString: () => '10:00' },
    '../../../../components/ui/SettingsKit/SettingsGroup': 'Group',
    '../../../../components/ui/SettingsKit/SettingsRow': props => React.createElement('Row', props, props.rightContent),
  }).default;
  let tree;
  const render = async (isPremium = false, scheduleIds) => act(async () => {
    const screen = React.createElement(Screen, { isPremium, scheduleIds, lang: 'en', themeColors: {} });
    if (tree) tree.update(screen);
    else tree = create(screen);
  });
  t.after(() => act(async () => tree.unmount()));
  const button = label => tree.root.findAllByType('Button').find(button => button.props.label === label);
  const press = label => act(async () => button(label).props.onPress());
  return { storage, render, button, press, setGlobalDraft, get tree() { return tree; } };
}

test('plans filtered tasks around every class, reuses saved settings and completes the right task after downgrade', async t => {
  const task = { id: 'a', text: 'Finish essay', lessonRef: { date: '2026-12-14', start: '10:30' } };
  const outside = { id: 'three', tasks: [{ id: 'a', text: 'Other task' }], schedule: [{ week1: [lesson('09:00', '10:00')] }] };
  const first = { id: 'one', name: 'University', tasks: [task] };
  const second = { id: 'two', tasks: [{ id: 'b', text: 'Read' }] };
  let data = { guest: true, schedules: [first, second, outside] };
  const toggle = t.mock.fn();
  const ui = mountPlanner(t, () => data, toggle);
  const { storage, render, button, press } = ui;
  const ids = ['one', 'two'];
  await render(false, ids);
  const { root } = ui.tree;
  const rows = label => root.findAllByType('Row').filter(row => row.props.label === label);
  const includeAll = value => act(async () => root.findByType('Switch').props.onValueChange(value));
  assert.equal(rows('Read').length, 1);
  assert.equal(rows('Other task').length, 0);
  assert.equal(rows(task.text)[0].props.desc, 'University · Due Today 10:30 · Suggested time');
  await includeAll(true);
  assert.equal(rows('Other task').length, 1);
  await includeAll(false);
  await act(async () => rows(task.text)[0].findAllByType('IconButton')[1].props.onPress());
  await act(async () => root.findAllByType('Day')[1].props.onPress());
  await press('Preview plan');
  assert.equal(button('Finish task'), undefined);
  assert.equal(rows(task.text)[0].props.value, '30 min');
  await press('Save');
  const saved = JSON.parse([...storage.items.values()][0]);
  assert.deepEqual(saved.scheduleIds, ids);
  assert.equal(saved.blocks[0].start, at(14, 10));
  assert.equal(rows(task.text)[0].props.value, '30 min');
  assert.equal(rows('Other task').length, 0);
  assert.doesNotMatch(JSON.stringify(saved), /Finish essay|Read|Other task|University/);
  data = { ...data, schedules: [first, { ...second, tasks: [...second.tasks, { id: 'c', text: 'New task' }] }, outside] };
  await render(true, ids);
  assert.equal(rows('New task')[0].props.value, 'Not in plan');
  await press('Make a new plan');
  assert.equal(root.findAllByType('Day')[1].props.accessibilityState.checked, false);
  assert.equal(rows(task.text)[0].findByType('Text').props.children, '1 h');
  await press('Preview plan');
  assert.ok(button('Replace saved plan'));
  assert.ok(root.findByProps({ children: 'Saving replaces the entire plan, including study time for other schedules.' }));
  await press('Adjust settings');
  await press('Cancel');
  await render(false, ids);
  assert.ok(button('Orbit'));
  await press('Finish task');
  assert.equal(toggle.mock.callCount(), 1);
  assert.deepEqual(toggle.mock.calls[0].arguments[0], { scheduleId: 'one', task });
  assert.deepEqual(JSON.parse([...storage.items.values()][0]), saved);
  await render(true);
  await press('Make a new plan');
  assert.equal(rows('Other task').length, 1);
  assert.deepEqual(root.findAllByType('Switch').map(item => item.props.value), [false, false]);
});

test('rechecks a changed preview and retains saved history after downgrade without spending another free save', async t => {
  let data = { user: { uid: 'a' }, global: { starting_week: '2026-12-07' },
    schedules: [{ id: 'one', name: 'University', repeat: 2, tasks: [{ id: 'work', text: 'Private task' }] }] };
  const moveClass = (start, end) => {
    const schedule = [{}, { week2: [lesson(start, end)] }];
    data = { ...data, schedules: [{ ...data.schedules[0], schedule }] };
  };
  const ui = mountPlanner(t, () => data);
  const { storage, render, button, press } = ui;
  await render(false, ['one']);
  const { tree } = ui;
  assert.equal(tree.root.findAllByType('Switch').length, 0);
  const days = () => tree.root.findAllByType('Day');
  assert.equal(days().length, 7);
  for (let i = 0; i < 7; i++) await act(async () => days()[i].props.onPress());
  assert.equal(button('Preview plan').props.disabled, true);
  await act(async () => days()[1].props.onPress());
  assert.equal(button('Preview plan').props.disabled, false);
  await press('Preview plan');
  assert.equal(storage.items.size, 0);
  await press('Adjust settings');
  await press('Preview plan');
  moveClass('09:00', '10:00');
  await render();
  assert.ok(tree.root.findByProps({ desc: 'University · Overlaps a class' }));
  await press('Save');
  assert.equal(storage.items.size, 0);
  assert.ok(tree.root.findByProps({ children: 'The plan changed. Review the times before saving.' }));
  assert.equal(tree.root.findAllByProps({ desc: 'University · Overlaps a class' }).length, 0);
  const write = storage.setItem;
  storage.setItem = async () => { throw new Error('Device full'); };
  await press('Save');
  assert.equal(storage.items.size, 0);
  assert.ok(button('Save'));
  storage.setItem = write;
  await press('Save');
  assert.ok(button('Orbit'));
  const saved = [...storage.items.values()][0];
  assert.doesNotMatch(saved, /Private task/);
  await render(true);
  assert.ok(button('Make a new plan'));
  moveClass('10:15', '11:00');
  await render(false);
  assert.ok(tree.root.findByProps({ desc: 'University · Overlaps a class' }));
  assert.ok(button('Orbit'));
  await act(async () => t.mock.timers.tick(at(15, 10, 45) - Date.now() + 1));
  assert.ok(tree.root.findByProps({ desc: 'University · Ended' }));
  assert.deepEqual([...storage.items.values()], [saved]);
  const owner = data;
  data = { user: { uid: 'b' }, schedules: [] };
  await render();
  assert.ok(tree.root.findByProps({ label: 'No open tasks' }));
  data = owner;
  await render();
  assert.ok(tree.root.findByProps({ value: 'Private task' }));
  data = { ...data, schedules: [{ id: 'one', tasks: [{ id: 'work', text: 'Private task', completed: true }] }] };
  await render();
  assert.equal(tree.root.findAllByProps({ value: 'Private task' }).length, 0);
  data = { ...owner, schedules: [{ ...owner.schedules[0], tasks: [] }] };
  await render();
  assert.equal(tree.root.findAllByProps({ value: 'Private task' }).length, 0);
});

test('a chosen week honors individual hours and overlapping personal commitments, with priority and difficulty for ties', () => {
  const { estimatedWorkMinutes } = load('src/utils/weeklyPlanner.js');
  const tasks = [
    { id: 'easy', priority: 'high', difficulty: 'easy' },
    { id: 'low', priority: 'low' },
    { id: 'hard', priority: 'high', difficulty: 'hard', estimatedMinutes: 22 },
  ];
  assert.deepEqual(tasks.map(estimatedWorkMinutes), [30, 45, 30]);
  assert.equal(estimatedWorkMinutes({ difficulty: 'hard' }), 90);
  const entries = getPlannerTasks([{ id: 'work', tasks }]);
  assert.deepEqual(entries.map(entry => entry.task.id), ['hard', 'easy', 'low']);
  const plan = buildWeeklyPlan([], entries.map(entry => ({ ...entry, minutes: 30 })), {
    ...options, weekStart: '2026-12-21', daysOff: [2, 3, 4, 5, 6, 0], breakMinutes: 0,
    hours: { 1: { start: '13:00', end: '15:00' } },
    busy: [{ day: 1, start: '13:00', end: '13:30' }, { day: 1, start: '13:15', end: '14:00' }],
  }, now);
  assert.deepEqual(plan.blocks.map(item => item.start), [at(21, 14), at(21, 14, 30)]);
  assert.deepEqual(plan.unplanned, [{ key: entries[2].key, minutes: 30 }]);
});

test('automatic planning moves missed and conflicting work while preserving completed, pinned and deliberately skipped tasks', () => {
  const { replanWeek, getPlanProgress, getStudyBlocks } = load('src/utils/weeklyPlanner.js');
  const schedule = { id: 'one', tasks: ['done', 'partial', 'fixed', 'missed', 'conflict', 'skip'].map(id => ({
    id, completed: id === 'done',
  })), schedule: [{ week1: [lesson('12:00', '13:00')] }] };
  const key = id => JSON.stringify(['one', id]);
  const make = (id, hour, extra) => ({ key: key(id), start: at(14, hour), end: at(14, hour, 30), ...extra });
  const plan = {
    options: { ...options, weekStart: '2026-12-14', auto: true, dailyLimit: 180 },
    durations: Object.fromEntries(schedule.tasks.map(task => [key(task.id), task.id === 'skip' ? 0 : 30])),
    blocks: [make('done', 7), make('partial', 8, { done: true }), make('fixed', 13, { pinned: true }),
      make('missed', 9), make('conflict', 12)],
  };
  const atTen = at(14, 10);
  const before = structuredClone(plan);
  const next = replanWeek([schedule], plan, atTen);
  assert.deepEqual(plan, before);
  assert.deepEqual(getPlanProgress([schedule], next), { planned: 150, done: 60 });
  assert.deepEqual(next.blocks.filter(block => block.done || block.pinned), plan.blocks.slice(1, 3));
  assert.equal(next.blocks.length, 5);
  assert.equal(getStudyBlocks(schedule, next).length, 3);
  assert.ok(getStudyBlocks(schedule, next).every(item => item.start >= atTen && item.start !== at(14, 12)));
  assert.equal(replanWeek([schedule], next, atTen), next);
  const disabled = { ...plan, options: { ...options, auto: false } };
  assert.equal(replanWeek([schedule], disabled, atTen), disabled);
});

test('a newly urgent task displaces flexible work even when every future minute was booked', () => {
  const { replanWeek } = load('src/utils/weeklyPlanner.js');
  const schedule = { id: 's', tasks: [
    { id: 'essay', priority: 'low' },
    { id: 'quiz', estimatedMinutes: 30, lessonRef: { date: '2026-12-14', start: '10:30' } },
  ] };
  const essay = JSON.stringify(['s', 'essay']);
  const quiz = JSON.stringify(['s', 'quiz']);
  const plan = {
    options: { ...options, auto: true, weekStart: '2026-12-14', daysOff: [0, 2, 3, 4, 5, 6],
      start: '10:00', end: '11:00', dailyLimit: 60, breakMinutes: 0 },
    blocks: [{ key: essay, start: at(14, 10), end: at(14, 11) }], durations: { [essay]: 60 },
  };
  const next = replanWeek([schedule], plan, now);
  assert.deepEqual(next.blocks, [
    { key: quiz, start: at(14, 10), end: at(14, 10, 30) },
    { key: essay, start: at(14, 10, 30), end: at(14, 11) },
  ]);
  const entries = new Map(getPlannerTasks([schedule]).map(entry => [entry.key, entry]));
  assert.deepEqual(getUnplannedTasks(next, entries), [{ key: essay, minutes: 30 }]);
  assert.equal(replanWeek([schedule], next, now), next);
});

test('priority and deadline edits reorder future work without interrupting an active block', () => {
  const { replanWeek } = load('src/utils/weeklyPlanner.js');
  const schedule = { id: 's', tasks: [{ id: 'active' }, { id: 'write' }, { id: 'read' }] };
  const keys = schedule.tasks.map(task => JSON.stringify(['s', task.id]));
  const plan = {
    options: { ...options, weekStart: '2026-12-14', auto: true, daysOff: [0, 2, 3, 4, 5, 6], breakMinutes: 0 },
    blocks: keys.map((key, index) => ({ key, start: at(14, 9, index * 30), end: at(14, 9, (index + 1) * 30) })),
    durations: Object.fromEntries(keys.map(key => [key, 30])),
  };
  const activeNow = at(14, 9, 20);
  assert.equal(replanWeek([schedule], plan, activeNow), plan);
  schedule.tasks[2].priority = 'high';
  const priority = replanWeek([schedule], plan, activeNow);
  assert.deepEqual(priority.blocks.map(item => item.key), [keys[0], keys[2], keys[1]]);
  assert.equal(priority.blocks[0], plan.blocks[0]);
  schedule.tasks[1].lessonRef = { date: '2026-12-14', start: '11:00' };
  const deadline = replanWeek([schedule], priority, activeNow);
  assert.deepEqual(deadline.blocks, plan.blocks);
  assert.equal(replanWeek([schedule], deadline, activeNow), deadline);
});

test('changed personal availability moves flexible blocks and keeps a pinned class conflict visible', () => {
  const { replanWeek } = load('src/utils/weeklyPlanner.js');
  const schedule = { id: 's', tasks: [{ id: 'a' }, { id: 'b' }],
    schedule: [{ week1: [lesson('11:10', '11:30')] }] };
  const [a, b] = getPlannerTasks([schedule]);
  const fixed = { key: a.key, start: at(14, 11), end: at(14, 11, 30), pinned: true };
  const plan = {
    options: { ...options, auto: true, weekStart: '2026-12-14', daysOff: [0, 2, 3, 4, 5, 6],
      hours: { 1: { start: '11:00', end: '13:00' } }, busy: [{ day: 1, start: '11:45', end: '12:30' }] },
    blocks: [{ key: b.key, start: at(14, 10), end: at(14, 10, 30) }, fixed],
    durations: { [a.key]: 30, [b.key]: 30 },
  };
  const updated = replanWeek([schedule], plan, now);
  assert.deepEqual(updated.blocks, [fixed, { key: b.key, start: at(14, 12, 30), end: at(14, 13) }]);
  const entries = new Map([[a.key, a], [b.key, b]]);
  assert.deepEqual(getPlanBlocksWithStatus([schedule], updated.blocks, entries, now).map(block => block.status),
    ['class_conflict', null]);
  assert.equal(replanWeek([schedule], updated, now), updated);
});

test('the configured pause crosses midnight even when each day has different hours', () => {
  const tasks = ['first', 'second'].map(key => ({ key, minutes: 30, deadline: Infinity }));
  const result = buildWeeklyPlan([], tasks, {
    ...options, daysOff: [0, 3, 4, 5, 6], breakMinutes: 30,
    hours: { 1: { start: '23:15', end: '23:45' }, 2: { start: '00:00', end: '01:00' } },
  }, now);
  assert.deepEqual(result.blocks, [
    { key: 'first', start: at(14, 23, 15), end: at(14, 23, 45) },
    { key: 'second', start: at(15, 0, 15), end: at(15, 0, 45) },
  ]);
});

test('starting a plan on a skipped midnight does not shift the other six days', () => {
  const originalZone = process.env.TZ;
  try {
    process.env.TZ = 'America/Santiago';
    const { plannerDates } = load('src/utils/weeklyPlanner.js');
    const dates = plannerDates('2026-09-06');
    assert.deepEqual(dates.map(day => day.getHours()), [1, 0, 0, 0, 0, 0, 0]);
  } finally {
    process.env.TZ = originalZone;
  }
});

test('local availability never drifts past missing minutes or repeats a time during clock changes', () => {
  const plan = (date, start, end, minutes) => buildWeeklyPlan([], [{ key: 'study', minutes, deadline: Infinity }],
    { ...options, start, end, daysOff: [1, 2, 3, 4, 5, 6] }, date);
  const spring = new Date(2026, 2, 8);
  const fall = new Date(2026, 10, 1);
  const missing = plan(spring, '02:30', '03:15', 15);
  assert.deepEqual(missing.blocks, [
    { key: 'study', start: +new Date(2026, 2, 8, 3), end: +new Date(2026, 2, 8, 3, 15) },
  ]);
  assert.equal(plan(spring, '02:00', '02:45', 15).blocks.length, 0);
  const repeated = plan(fall, '01:30', '03:00', 60);
  assert.deepEqual(repeated.blocks, [
    { key: 'study', start: +new Date(2026, 10, 1, 2), end: +new Date(2026, 10, 1, 3) },
  ]);
});

test('an open plan reschedules at block end and on class changes while Premium is active', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: at(14, 9) });
  const setGlobalDraft = t.mock.fn();
  const remove = t.mock.fn();
  const key = JSON.stringify(['s', 'work']);
  const weeklyPlan = {
    usedFreePlan: true, options: { ...options, weekStart: '2026-12-14', auto: true },
    durations: { [key]: 30 }, blocks: [{ key, start: at(14, 9), end: at(14, 9, 30) }],
  };
  const schedule = { id: 's', tasks: [{ id: 'work' }] };
  const state = { global: { weeklyPlan }, schedules: [schedule] };
  const access = { isPremium: true };
  const Updates = load('src/pages/Settings/components/Premium/WeeklyPlanUpdates.jsx', {
    '@react-native-async-storage/async-storage': storageMock(),
    'react-native': { AppState: { addEventListener: () => ({ remove }) } },
    '../../../../context/ScheduleProvider': { useScheduleData: () => state, useScheduleActions: () => ({ setGlobalDraft }) },
    '../../AccountAccessContext': { useAccountAccess: () => access },
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Updates)); });
  t.after(() => act(async () => tree.unmount()));
  t.mock.timers.tick(250);
  assert.equal(setGlobalDraft.mock.callCount(), 0);
  t.mock.timers.tick(30 * 60 * 1000);
  assert.equal(setGlobalDraft.mock.callCount(), 1);
  const update = setGlobalDraft.mock.calls[0].arguments[0];
  const changed = { weeklyPlan: { ...weeklyPlan, blocks: [] } };
  assert.equal(update(changed), changed);
  state.global = update(state.global);
  assert.equal(state.global.weeklyPlan.blocks[0].start, at(14, 9, 35));
  state.schedules = [{ ...schedule, schedule: [{ week1: [lesson('09:30', '11:00')] }] }];
  await act(async () => tree.update(React.createElement(Updates)));
  t.mock.timers.tick(250);
  assert.equal(setGlobalDraft.mock.callCount(), 2);
  state.global = setGlobalDraft.mock.calls[1].arguments[0](state.global);
  assert.equal(state.global.weeklyPlan.blocks[0].start, at(14, 11));
  access.isPremium = false;
  await act(async () => tree.update(React.createElement(Updates)));
  t.mock.timers.tick(3 * 60 * 60 * 1000);
  assert.equal(remove.mock.callCount(), 2);
  assert.equal(setGlobalDraft.mock.callCount(), 2);
});

test('the last missed block before a weekend moves to the next available day, respecting the due date', () => {
  const { replanWeek } = load('src/utils/weeklyPlanner.js');
  const schedule = { id: 's', tasks: [{ id: 'project' }, { id: 'urgent', lessonRef: { date: '2026-12-19' } }] };
  const project = JSON.stringify(['s', 'project']);
  const urgent = JSON.stringify(['s', 'urgent']);
  const plan = {
    options: { ...options, weekStart: '2026-12-14', daysOff: [0, 6], auto: true,
      hours: { 5: { start: '13:00', end: '14:00' }, 1: { start: '10:45', end: '12:00' } } },
    durations: { [project]: 30, [urgent]: 15 },
    blocks: [{ key: urgent, start: at(18, 13), end: at(18, 13, 15) },
      { key: project, start: at(18, 13, 30), end: at(18, 14) }],
  };
  const friday = at(18, 14);
  const next = replanWeek([schedule], plan, friday);
  assert.deepEqual(next.blocks, [{ key: project, start: at(21, 10, 45), end: at(21, 11, 15) }]);
  const entries = new Map(getPlannerTasks([schedule]).map(entry => [entry.key, entry]));
  assert.deepEqual(getUnplannedTasks(next, entries), [{ key: urgent, minutes: 15 }]);
  assert.equal(replanWeek([schedule], next, friday), next);
});

test('an expired planning week carries forward missed work while retaining explicitly completed blocks', () => {
  const { replanWeek } = load('src/utils/weeklyPlanner.js');
  const key = JSON.stringify(['s', 'project']);
  const done = { key, start: at(14, 9), end: at(14, 10), done: true };
  const plan = {
    options: { ...options, weekStart: '2026-12-14', auto: true }, durations: { [key]: 90 },
    blocks: [done, { key, start: at(16, 9), end: at(16, 9, 30) }],
  };
  const next = replanWeek([{ id: 's', tasks: [{ id: 'project' }] }], plan, at(23, 10));
  assert.equal(next.options.weekStart, '2026-12-23');
  assert.deepEqual(next.blocks, [done, { key, start: at(23, 10), end: at(23, 10, 30) }]);
});

test('a manual block move must fit the chosen day, breaks, personal events, classes, daily budget and deadline', () => {
  const { movePlanBlock } = load('src/utils/weeklyPlanner.js');
  const schedule = { id: 's', schedule: [{ week1: [lesson('11:00', '11:45')] }],
    tasks: [{ id: 'report', lessonRef: { date: '2026-12-14', start: '16:00' } }] };
  const entries = new Map(getPlannerTasks([schedule]).map(entry => [entry.key, entry]));
  const key = [...entries.keys()][0];
  const block = { key, start: at(14, 10), end: at(14, 10, 30) };
  const plan = { options: { ...options, busy: [{ day: 1, start: '12:00', end: '13:00' }] },
    blocks: [block, { key, start: at(14, 14), end: at(14, 14, 30) }] };
  const move = start => movePlanBlock([schedule], plan, block, start, entries, now);
  for (const start of [at(14, 9), at(14, 11), at(14, 12), at(14, 13, 25), at(14, 15, 45), at(15, 10)]) {
    assert.equal(move(start), null);
  }
  assert.deepEqual(move(at(14, 13))[0], { key, start: at(14, 13), end: at(14, 13, 30), pinned: true });
  plan.options.dailyLimit = 30;
  assert.equal(move(at(14, 13)), null);
  block.pinned = true;
  plan.options.dailyLimit = 120;
  assert.equal(move(at(14, 13)), null);
});

test('calendar events contain only upcoming study blocks, use UTC, fold UTF-8 and escape task text', () => {
  const { weeklyPlanCalendar } = load('src/utils/weeklyPlanCalendar.js');
  const entries = new Map([['task', { task: { text: 'Lab, 6; БД\nEND:VEVENT\n' + '🎯'.repeat(100) } }]]);
  const item = { key: 'task', start: at(14, 11), end: at(14, 12) };
  const ignored = [{ ...item, key: 'missing' }, { ...item, done: true }, { ...item, end: at(14, 9) }];
  assert.equal(weeklyPlanCalendar(ignored, entries, '', now), null);
  const result = weeklyPlanCalendar([item, ...ignored], entries, '', now);
  assert.deepEqual(result.match(/\r\nEND:VEVENT/g), ['\r\nEND:VEVENT']);
  assert.ok(result.includes('SUMMARY:Lab\\, 6\\; БД\\nEND:VEVENT\\n'));
  assert.ok(result.includes('DTSTART:' + new Date(item.start).toISOString().replace(/[-:]/g, '').replace('.000', '')));
  assert.ok(result.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  assert.ok(result.endsWith('END:VCALENDAR\r\n'));
});

test('guest can replace a legacy plan immediately and save again seven days later', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: at(14, 8) });
  const store = storageMock();
  const service = weeklyStorage(store);
  store.items.set('weekly_plan:guest', JSON.stringify({ usedFreePlan: true, blocks: [] }));
  const plan = await service.saveWeeklyPlan(null, [{ key: 'one', start: at(14, 9), end: at(14, 10) }], false, {});
  assert.equal(plan.freePlanResetAt, at(21, 8));
  t.mock.timers.setTime(at(21, 8) - 1);
  await assert.rejects(service.saveWeeklyPlan(null, [], false, {}), /plan_used/);
  t.mock.timers.setTime(at(21, 8));
  assert.equal((await service.saveWeeklyPlan(null, plan.blocks, false, {})).freePlanResetAt, at(28, 8));
});

test('a synced plan takes precedence over local data, supports saved copies and honors the free save on another device', async t => {
  const key = JSON.stringify(['s', 'x']);
  const weeklyPlan = {
    usedFreePlan: true, freePlanResetAt: at(20, 12), options: { ...options, weekStart: '2026-12-14' }, durations: { [key]: 30 },
    blocks: [{ key, start: at(14, 11), end: at(14, 11, 30) }],
  };
  const state = { user: { uid: 'remote' }, global: { weeklyPlan }, schedules: [{ id: 's', tasks: [{ id: 'x', text: 'Reading' }] }] };
  const ui = mountPlanner(t, () => state);
  await ui.render(false);
  assert.ok(ui.button('Orbit'));
  assert.ok(ui.tree.root.findByProps({ value: 'Reading' }));
  assert.equal(ui.button('Make a new plan'), undefined);
  await ui.render(true);
  const save = ui.tree.root.findByProps({ label: 'Save a copy' });
  await act(async () => save.props.onPress());
  const update = ui.setGlobalDraft.mock.calls.at(-1).arguments[0];
  const next = update(state.global);
  assert.equal(next.weeklyPlan.copies.length, 1);
  assert.deepEqual(next.weeklyPlan.copies[0].blocks, weeklyPlan.blocks);
  assert.equal(next.weeklyPlan.usedFreePlan, true);
  assert.doesNotMatch(JSON.stringify(next.weeklyPlan), /Reading/);
  assert.deepEqual(update({ weeklyPlan: { other: true } }), { weeklyPlan: { other: true } });
});

function syncedPlannerState() {
  const key = JSON.stringify(['s', 'x']);
  const weeklyPlan = {
    usedFreePlan: false, options: { ...options, weekStart: '2026-12-14' }, durations: { [key]: 45 },
    blocks: [{ key, start: at(14, 9), end: at(14, 9, 45) }],
  };
  return { user: { uid: 'a' }, global: { weeklyPlan }, schedules: [{ id: 's', tasks: [{ id: 'x', text: 'Essay' }] }] };
}

test('the editor keeps an equivalent cloud refresh but cannot overwrite a concurrent plan change', async t => {
  const state = syncedPlannerState();
  const ui = mountPlanner(t, () => state);
  await ui.render(true);
  await ui.press('Make a new plan');
  await ui.press('Preview plan');
  state.global = structuredClone(state.global);
  await ui.render(true);
  assert.ok(ui.button('Replace saved plan'));
  const plan = state.global.weeklyPlan;
  state.global = { weeklyPlan: { ...plan, options: { ...plan.options, start: '11:00' } } };
  await ui.render(true);
  assert.equal(ui.button('Replace saved plan'), undefined);
  assert.ok(ui.tree.root.findByProps({ children: 'The saved plan changed. Review it before trying again.' }));
  assert.equal(ui.setGlobalDraft.mock.callCount(), 0);
  assert.equal(ui.storage.items.size, 0);
  await ui.press('Make a new plan');
  assert.equal(ui.tree.root.findAllByType('Time')[0].props.value, '11:00');
});

test('deleting a copy after a delayed confirmation keeps new copies and cannot change a different account', async t => {
  const state = syncedPlannerState();
  const plan = state.global.weeklyPlan;
  const copy = { ...plan, copiedAt: at(13, 9) };
  const newer = { ...plan, copiedAt: at(13, 10) };
  state.global = { weeklyPlan: { ...plan, copies: [copy] } };
  let approve;
  const ui = mountPlanner(t, () => state, null, () => new Promise(resolve => { approve = resolve; }));
  await ui.render(true);
  const deletion = ui.button('Delete').props.onPress();
  state.global = { weeklyPlan: { ...plan, copies: [newer, copy] } };
  await ui.render(true);
  await act(async () => { approve(true); await deletion; });
  assert.equal(ui.setGlobalDraft.mock.calls.at(-1).result, state.global);
  assert.equal(ui.tree.root.findAllByProps({ label: 'Delete' }).length, 2);
  assert.ok(ui.tree.root.findByProps({ children: 'The saved plan changed. Review it before trying again.' }));
  const second = ui.button('Delete').props.onPress();
  state.user = { uid: 'b' };
  state.isLoading = true;
  await ui.render(true);
  assert.equal(ui.tree.toJSON(), null);
  state.isLoading = false;
  state.global = {};
  await ui.render(true);
  await act(async () => { approve(true); await second; });
  assert.equal(ui.setGlobalDraft.mock.callCount(), 1);
  assert.ok(ui.button('Preview plan'));
});

test('manual replanning preserves work already in progress and accounts for the elapsed part', async t => {
  const state = syncedPlannerState();
  const ui = mountPlanner(t, () => state);
  await ui.render(true);
  await act(async () => t.mock.timers.tick(at(14, 9, 30) - Date.now()));
  await ui.press('Make a new plan');
  await ui.press('Preview plan');
  await ui.press('Replace saved plan');
  const next = ui.setGlobalDraft.mock.calls.at(-1).result;
  assert.deepEqual(next.weeklyPlan.blocks, state.global.weeklyPlan.blocks);
});

test('a filtered replacement does not keep flexible work outside the selected schedules', async t => {
  const state = syncedPlannerState();
  state.schedules.push({ id: 'other', tasks: [{ id: 'y', text: 'Reading' }] });
  const ui = mountPlanner(t, () => state);
  await ui.render(true, ['other']);
  await act(async () => t.mock.timers.tick(at(14, 9, 30) - Date.now()));
  await ui.press('Make a new plan');
  await ui.press('Preview plan');
  await ui.press('Replace saved plan');
  const next = ui.setGlobalDraft.mock.calls.at(-1).result;
  assert.deepEqual(next.weeklyPlan.blocks.map(block => JSON.parse(block.key)), [['other', 'y']]);
});

test('a block cannot be moved into the past after the picker stays open or unpinned after a remote edit', async t => {
  const state = syncedPlannerState();
  const plan = state.global.weeklyPlan;
  const ui = mountPlanner(t, () => state, t.mock.fn());
  await ui.render(true);
  await act(async () => ui.tree.root.findByType('IconButton').props.onPress());
  assert.equal(ui.button('Move and pin').props.disabled, false);
  await act(async () => t.mock.timers.tick(at(14, 10, 1) - Date.now()));
  await ui.press('Move and pin');
  assert.equal(ui.button('Move and pin').props.disabled, true);
  assert.equal(ui.setGlobalDraft.mock.callCount(), 0);
  state.global = { weeklyPlan: { ...plan, blocks: [{ ...plan.blocks[0], pinned: true }] } };
  await ui.render(true);
  assert.equal(ui.button('Move and pin'), undefined);
  assert.ok(ui.tree.root.findByProps({ children: 'The saved plan changed. Review it before trying again.' }));
});

test('the schedule shows blocks for its own open tasks only and links to the weekly planner', async t => {
  const schedule = { id: 's', tasks: [{ id: 'x', text: 'Write report' }, { id: 'y', completed: true }] };
  const blocks = ['x', 'y', 'missing'].map(id => ({
    key: JSON.stringify(['s', id]), start: at(14, 9), end: at(14, 10),
  }));
  const navigate = t.mock.fn();
  const PlannedWork = load('src/pages/Schedule/components/PlannedWork.jsx', {
    '@react-navigation/native': { useNavigation: () => ({ navigate }) },
    'phosphor-react-native': { Timer: 'Timer' },
    'react-native': { Text: 'Text', View: 'View', Pressable: 'Pressable', StyleSheet: { create: x => x } },
    '../../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'en', schedule, global: { weeklyPlan: { blocks } } }) },
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(PlannedWork, { date: now, themeColors: {} })); });
  t.after(() => act(async () => tree.unmount()));
  const card = tree.root.findByType('Pressable');
  assert.match(card.props.accessibilityLabel, /Write report/);
  card.props.onPress();
  assert.deepEqual(navigate.mock.calls[0].arguments, ['SettingsTab', {
    screen: 'WeeklyPlanner', initial: false, params: { fromSchedule: true },
  }]);
  await act(async () => tree.update(React.createElement(PlannedWork, { date: at(15, 9), themeColors: {} })));
  assert.equal(tree.toJSON(), null);
});

test('planned work reminders respect task status, account choices, and the active schedule notification queue', () => {
  const service = load('src/services/notificationService.js', {
    'react-native': { Platform: { OS: 'web' }, NativeModules: {} },
    '@react-native-async-storage/async-storage': {},
    'expo-constants': {}, expo: { isRunningInExpoGo: () => false },
    'firebase/firestore': {}, '../config/firebase': {},
  });
  const source = { id: 'other', tasks: [{ id: 'x', text: 'Write report' }] };
  const active = { id: 'active' };
  const block = { key: JSON.stringify([source.id, 'x']), start: at(14, 10), end: at(14, 11) };
  const weeklyPlan = { options: { remind: true }, blocks: [block, { ...block, done: true }] };
  const get = (enabled = true) => service.buildScheduleNotificationRequests(active, {
    now, schedules: [active, source], weeklyPlan, lang: 'uk', notificationPreferences: { pushByType: { task_reminder: enabled } },
  });
  assert.equal(get(false).length, 0);
  const [request] = get();
  assert.equal(request.type, 'task_reminder');
  assert.equal(request.trigger.date.getTime(), block.start);
  assert.equal(request.content.data.url, 'planit://tasks');
  assert.equal(request.content.body, 'Write report');
  assert.equal(get().length, 1);
  source.tasks[0].completed = true;
  assert.equal(get().length, 0);
  source.tasks[0].completed = false;
  weeklyPlan.options.remind = false;
  assert.equal(get().length, 0);
});

test('Free moves without pinning, checks blocks and previews a new week without another save', async t => {
  const state = syncedPlannerState();
  state.global.weeklyPlan.freePlanResetAt = at(20, 10);
  const ui = mountPlanner(t, () => state, t.mock.fn());
  await ui.render(false);
  const edit = () => act(async () => ui.tree.root.findByType('IconButton').props.onPress());
  await edit();
  assert.equal(ui.button('Move and pin'), undefined);
  await ui.press('Move block');
  const updated = ui.setGlobalDraft.mock.calls.at(-1).arguments[0](state.global);
  assert.equal(updated.weeklyPlan.blocks[0].pinned, false);
  assert.equal(updated.weeklyPlan.blocks[0].start, at(14, 10));
  assert.equal(updated.weeklyPlan.freePlanResetAt, at(20, 10));
  state.global = updated;
  await ui.render(false);
  await edit();
  await act(async () => ui.tree.root.findByProps({ label: 'Finish this block' }).props.onPress());
  assert.equal(ui.setGlobalDraft.mock.calls.at(-1).arguments[0](state.global).weeklyPlan.blocks[0].done, true);
  await ui.press('Preview plan');
  await ui.press('Preview plan');
  assert.equal(ui.button('Replace saved plan'), undefined);
  assert.equal(ui.storage.items.size, 0);
});

test('changes follow task estimates, restore only valid times and confirm focused work once', () => {
  const { replanWeek, restorePlan, reviseRemaining, planChanges } = load('src/utils/weeklyPlanner.js');
  const state = syncedPlannerState();
  const plan = state.global.weeklyPlan;
  const key = plan.blocks[0].key;
  plan.options.auto = true;
  plan.fromTask = { [key]: true };
  const schedules = state.schedules;
  schedules[0].tasks[0].estimatedMinutes = 90;
  const entries = new Map(getPlannerTasks(schedules).map(entry => [entry.key, entry]));
  const time = at(14, 8);
  const next = replanWeek(schedules, plan, time);
  assert.equal(next.durations[key], 90);
  assert.equal(planChanges(plan.blocks, next.blocks).length, 2);
  assert.equal(restorePlan(schedules, next, entries, time).options.auto, false);
  const clash = [{ ...schedules[0], schedule: [{ week1: [lesson('09:00', '10:00')] }] }];
  assert.equal(restorePlan(clash, next, entries, time), null);
  const remaining = reviseRemaining(schedules, next, key, 65, 'timer', time);
  assert.equal(remaining.durations[key], 75);
  assert.equal(remaining.confirmed[key].minutes, 65);
  assert.equal(remaining.previous.previous, undefined);
  assert.equal(reviseRemaining(schedules, remaining, key, 40, 'timer', time), null);
  schedules[0].tasks[0].estimatedMinutes = 150;
  assert.equal(replanWeek(schedules, remaining, time).durations[key], 75);
  assert.equal(replanWeek(schedules, next, time).durations[key], 150);
});

test('a longer day can help before a deadline and catch-up never changes the original deadline', () => {
  const { deadlineForecast, longerStudyDay } = load('src/utils/weeklyPlanner.js');
  const settings = { ...options, dailyLimit: 30 };
  const work = [{ key: 'a', deadline: at(14, 12), minutes: 90 }];
  const original = buildWeeklyPlan([], work, settings, now);
  assert.deepEqual(deadlineForecast(work, original.blocks, now), [{ key: 'a', remaining: 90, allocated: 30, missing: 60 }]);
  assert.deepEqual(longerStudyDay([], work, settings, now, [], original), { dailyLimit: 90, gained: 60 });
  const late = buildWeeklyPlan([], work, { ...settings, catchUp: true }, at(14, 13));
  assert.equal(late.blocks[0].catchUp, true);
  assert.equal(deadlineForecast(work, late.blocks, at(14, 13))[0].allocated, 0);
  assert.equal(work[0].deadline, at(14, 12));
});

test('draft forecast accounts for classes in other schedules, existing work and competing drafts', () => {
  const { forecastDrafts } = load('src/utils/weeklyPlanner.js');
  const school = { id: 'school', tasks: [{ id: 'lab', estimatedMinutes: 30 }] };
  const other = { id: 'music', schedule: [{ week1: [lesson('09:00', '10:00')] }] };
  const drafts = ['essay', 'test'].map(id => ({ id, estimatedMinutes: 60, lessonRef: { date: '2026-12-14', start: '12:00' } }));
  const plan = { options, blocks: [{ key: '["school","lab"]', start: at(14, 10), end: at(14, 10, 30) }] };
  assert.equal(forecastDrafts([school, other], plan, school, drafts, at(14, 8)), 60);
  assert.equal(forecastDrafts([school], null, school, drafts, at(14, 8)), 0);
});

test('exam preparation spreads normal tasks over 2–6 weeks and keeps the buffer clear', () => {
  const { examPreparation } = load('src/utils/examPreparation.js');
  const input = { minutes: 45, topics: ['SQL', 'Indexes'], buffer: true, date: '2026-12-28' };
  const stages = examPreparation(input, now);
  assert.equal(stages.length, 5);
  assert.equal(stages.at(-1).due, '2026-12-26');
  assert.equal(stages.filter(stage => stage.kind === 'revision').length, 2);
  assert.equal(examPreparation({ ...input, date: '2026-12-27' }, now).length, 0);
  assert.equal(examPreparation({ ...input, date: '2027-01-25' }, now).length, 5);
  assert.equal(examPreparation({ ...input, date: '2027-01-26' }, now).length, 0);
  const work = stages.map((stage, key) => ({ key, minutes: stage.minutes, task: { studyFrom: stage.from }, deadline: Infinity }));
  const plan = buildWeeklyPlan([], work, options, now);
  assert.equal(plan.blocks.some(block => block.key === 4), false);
  assert.ok(plan.blocks.every(block => block.start >= new Date(stages[block.key].from + 'T00:00:00').getTime()));
  assert.deepEqual(plan.unplanned, []);
});

test('schedule update carries a linked task, local files and original subject identity to a new day', () => {
  const { reviewScheduleUpdate } = load('src/utils/scheduleUpdate.js');
  const link = { scheduleId: 'school', lessonIndex: 0, dayIndex: 0, weekKey: 'week1', seriesId: 'lab',
    date: '2026-12-14', subjectId: 'a', start: '09:00', end: '10:00' };
  const attachments = [{ fileId: 'notes' }];
  const current = { id: 'school', subjects: [{ id: 'a', name: 'Math' }],
    schedule: [{ week1: [{ ...lesson('09:00', '10:00'), recurrence: { id: 'lab' }, attachments }] }],
    tasks: [{ id: 'task', lessonRef: link, attachments, updatedAt: 100 },
      { id: 'completed', lessonRef: link, completed: true, completedAt: at(14, 10) }] };
  const incoming = { subjects: [{ id: 'b', name: 'MATH' }, { id: 'c', name: 'Physics' }],
    schedule: [{ week1: [{ ...lesson('09:00', '10:00'), subjectId: 'c' }] },
      { week1: [{ ...lesson('11:00', '12:00'), subjectId: 'b' }] }] };
  const { next, changes } = reviewScheduleUpdate(current, incoming);
  assert.deepEqual(changes.map(item => item.kind), ['added', 'moved']);
  assert.equal(next.schedule[1].week1[0].subjectId, 'a');
  assert.deepEqual(next.schedule[1].week1[0].attachments, attachments);
  assert.deepEqual(next.tasks[0].attachments, attachments);
  assert.equal(next.tasks[0].lessonRef.date, '2026-12-15');
  assert.equal(next.tasks[0].lessonRef.seriesId, 'lab');
  assert.equal(next.tasks[0].lessonRef.start, '11:00');
  assert.ok(next.tasks[0].updatedAt > current.tasks[0].updatedAt);
  assert.equal(next.tasks[1].completedDeadline, at(14, 9));
  assert.equal(current.tasks[0].lessonRef.date, '2026-12-14');
  assert.equal(reviewScheduleUpdate(current, { ...incoming, schedule: [incoming.schedule[0]] }).reason, 'linked');
  assert.equal(reviewScheduleUpdate(current, { ...incoming, schedule: [...incoming.schedule, incoming.schedule[1]] }).reason, 'ambiguous');
  assert.equal(reviewScheduleUpdate(current, { ...incoming, repeat: 2 }).reason, 'incompatible');
});

test('next-week guidance honors other schedules, personal time, days off and saved reservations', () => {
  const { nextWeekSuggestion } = load('src/utils/weeklyPlanner.js');
  const plan = { options: { ...options, daysOff: [1], busy: [{ day: 2, start: '10:00', end: '11:00' }] },
    blocks: [{ key: 'another', start: at(22, 11), end: at(22, 12) }] };
  const work = { id: 'school', tasks: [{ id: 'lab', estimatedMinutes: 45, lessonRef: { date: '2026-12-22' } }] };
  const other = { id: 'club', schedule: [{}, { week1: [lesson('09:00', '10:00')] }] };
  const suggest = () => nextWeekSuggestion([work, other], plan, new Set(['school']), now);
  assert.equal(suggest().start, at(22, 12, 10));
  plan.options.daysOff.push(2);
  assert.equal(suggest(), null);
});

test('exam form previews normal dated tasks and submits one batch to the selected schedule', async t => {
  const state = syncedPlannerState();
  const addTasks = t.mock.fn(() => true);
  const ui = mountPlanner(t, () => state, null, undefined, addTasks);
  await ui.render(false);
  assert.equal(ui.button('Prepare for an exam'), undefined);
  await ui.render(true);
  await ui.press('Prepare for an exam');
  assert.equal(ui.button('Create tasks').props.disabled, true);
  await act(async () => ui.tree.root.findAllByType('Input')[0].props.onChangeText('Databases\nQueries'));
  assert.equal(ui.button('Create tasks').props.disabled, false);
  await ui.press('Create tasks');
  assert.equal(addTasks.mock.callCount(), 1);
  const [id, tasks] = addTasks.mock.calls[0].arguments;
  assert.equal(id, 's');
  assert.equal(new Set(tasks.map(task => task.id)).size, 5);
  assert.ok(tasks.every(task => task.lessonRef.date >= task.studyFrom && !task.completed));
  assert.equal(tasks.at(-1).lessonRef.date, '2027-01-02');
});

test('a block reuses the task timer and only a confirmation updates the plan', async t => {
  const state = syncedPlannerState();
  state.global.focus = { history: [{ id: 'timer', scheduleId: 's', taskId: 'x',
    start: at(14, 7), end: at(14, 7, 25), duration: 25 * 60000 }] };
  const ui = mountPlanner(t, () => state, t.mock.fn());
  await ui.render(true);
  const pressRow = label => act(async () => ui.tree.root.findAllByType('Row').find(row => row.props.label === label).props.onPress());
  await act(async () => ui.tree.root.findByType('IconButton').props.onPress());
  await pressRow(load('src/utils/i18n.js').t('study.focus', 'en'));
  assert.equal(ui.tree.root.findByType('FocusPanel').props.task.id, 'x');
  assert.equal(ui.setGlobalDraft.mock.callCount(), 0);
  await pressRow('Confirm and replan');
  const next = ui.setGlobalDraft.mock.calls.at(-1).arguments[0](state.global).weeklyPlan;
  assert.equal(next.confirmed['["s","x"]'].minutes, 20);
  assert.equal(next.durations['["s","x"]'], 30);
});

test('import comparison requires confirmation and rejects a stale schedule at apply time', async t => {
  const current = { id: 's', name: 'School', subjects: [{ id: 'a', name: 'Math' }],
    schedule: [{ week1: [lesson('09:00', '10:00')] }] };
  const incoming = { ...current, schedule: [{ week1: [lesson('11:00', '12:00')] }] };
  let data = { schedules: [current] };
  const onApply = t.mock.fn();
  const Update = load('src/components/schedule/ScheduleUpdate.jsx', {
    'react-native': { Text: 'Text', View: 'View' },
    '../ui/AppButton': 'Button', '../ui/SettingsKit/SettingsRow': 'Row', '../ui/SettingsKit/SettingsGroup': 'Group',
    '../../pages/Settings/AccountAccessContext': { useAccountAccess: () => ({ isPremium: true }) },
    '../../context/ScheduleProvider': { useScheduleActions: () => ({ setData: update => { data = update(data); } }) },
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Update, { current, incoming, onApply, lang: 'en', themeColors: {} })); });
  t.after(() => act(async () => tree.unmount()));
  const press = index => act(async () => tree.root.findAllByType('Button')[index].props.onPress());
  await press(0);
  await press(1);
  assert.equal(data.schedules[0], current);
  const newer = { ...current, name: 'Changed' };
  data = { schedules: [newer] };
  await press(1);
  assert.equal(data.schedules[0], newer);
  assert.equal(onApply.mock.callCount(), 0);
  assert.equal(tree.root.findAllByProps({ accessibilityRole: 'alert' }).length, 1);
});

test('catch-up uses spare time without displacing a reachable deadline or overstating a longer day', () => {
  const { longerStudyDay } = load('src/utils/weeklyPlanner.js');
  const settings = { ...options, catchUp: true, dailyLimit: 60, daysOff: [0, 2, 3, 4, 5, 6] };
  const work = [
    { key: 'late', minutes: 60, deadline: at(13, 18) },
    { key: 'urgent', minutes: 60, deadline: at(14, 10) },
  ];
  const time = at(14, 8);
  const result = buildWeeklyPlan([], work, settings, time);
  assert.deepEqual(result.blocks, [{ key: 'urgent', start: at(14, 9), end: at(14, 10) }]);
  assert.deepEqual(result.unplanned, [{ key: 'late', minutes: 60 }]);
  assert.equal(longerStudyDay([], work, settings, time, [], result), null);
});

test('long estimates survive saving and keep a visible shortfall beyond eight hours', () => {
  const { estimatedWorkMinutes } = load('src/utils/weeklyPlanner.js');
  const service = weeklyStorage(storageMock());
  const minutes = estimatedWorkMinutes({ estimatedMinutes: 720 });
  const result = buildWeeklyPlan([], [{ key: 'x', minutes, deadline: Infinity }], { ...options, dailyLimit: 90 }, now);
  assert.deepEqual(result.unplanned, [{ key: 'x', minutes: 90 }]);
  const stored = service.normalizeWeeklyPlan({ usedFreePlan: false, blocks: result.blocks, durations: { x: minutes } });
  assert.equal(stored.durations.x, 720);
});

test('manual replanning counts completed work from the prior week exactly once', async t => {
  const state = syncedPlannerState();
  const plan = state.global.weeklyPlan;
  const key = plan.blocks[0].key;
  const done = { key, start: at(11, 9), end: at(11, 9, 30), done: true };
  plan.blocks = [done];
  const ui = mountPlanner(t, () => state);
  await ui.render(true);
  await ui.press('Make a new plan');
  await ui.press('Preview plan');
  await ui.press('Replace saved plan');
  const next = ui.setGlobalDraft.mock.calls.at(-1).result.weeklyPlan;
  assert.deepEqual(next.blocks, [done, { key, start: at(14, 9), end: at(14, 9, 15) }]);
});

test('undo checks pinned times and study dates and keeps later privacy choices', () => {
  const { restorePlan, rememberPlan } = load('src/utils/weeklyPlanner.js');
  const state = syncedPlannerState();
  const previous = state.global.weeklyPlan;
  const block = previous.blocks[0];
  block.pinned = true;
  previous.options.remind = true;
  previous.options.widget = true;
  const plan = rememberPlan(previous, { ...previous, options: { ...options, widget: false, remind: false } });
  const entries = new Map(getPlannerTasks(state.schedules).map(entry => [entry.key, entry]));
  const restore = () => restorePlan(state.schedules, plan, entries, at(14, 8));
  assert.equal(restore().options.remind, false);
  assert.equal(restore().options.widget, false);
  state.schedules[0].schedule = [{ week1: [lesson('09:00', '10:00')] }];
  assert.equal(restore(), null);
  delete state.schedules[0].schedule;
  entries.get(block.key).task.studyFrom = '2026-12-15';
  assert.equal(getPlanBlocksWithStatus([], [block], entries, at(14, 8))[0].status, 'too_early');
  assert.equal(restore(), null);
});

test('a moved draft respects completed time, saved estimates and pinned reservations after its new deadline', () => {
  const { forecastDrafts } = load('src/utils/weeklyPlanner.js');
  const school = { id: 'school', tasks: [{ id: 'lab', estimatedMinutes: 15 }] };
  const key = '["school","lab"]';
  const draft = { ...school.tasks[0], lessonRef: { date: '2026-12-14', start: '10:00' } };
  const plan = { options, durations: { [key]: 90 }, blocks: [
    { key, start: at(13, 9), end: at(13, 9, 30), done: true },
    { key, start: at(14, 11), end: at(14, 12), pinned: true },
  ] };
  const forecast = () => forecastDrafts([school], plan, school, [draft], at(14, 8));
  assert.equal(forecast(), 60);
  plan.blocks.pop();
  assert.equal(forecast(), 0);
});

test('a stale pending receipt cannot replace a more recent synced Free plan', async () => {
  const store = storageMock();
  let id;
  const service = weeklyStorage(store, async (_, action, requestId) => {
    id = requestId;
    throw new Error('timeout');
  });
  await assert.rejects(service.saveWeeklyPlan('a', [], false), /plan_unavailable/);
  const synced = { usedFreePlan: true, blocks: [], freePlanId: 'newer', freePlanResetAt: at(21, 9) };
  assert.equal(await service.loadWeeklyPlan('a', id, synced, at(14, 9)), synced);
});

test('schedule comparison uses the same local cycle as the displayed classes', () => {
  const { reviewScheduleUpdate } = load('src/utils/scheduleUpdate.js');
  const math = lesson('09:00', '10:00');
  const current = { id: 's', subjects: [{ id: 'a', name: 'Math' }], repeat: 2, starting_week: '2026-12-14T00:00:00.000Z',
    schedule: [{ week1: [math] }] };
  const incoming = { ...current, starting_week: '2026-12-28', schedule: [{ week1: [{ ...math, room: '204' }] }] };
  assert.equal(reviewScheduleUpdate(current, incoming).next?.schedule[0].week1[0].room, '204');
  for (const starting_week of ['2026-12-21', '2026-12-13', 'invalid']) {
    assert.equal(reviewScheduleUpdate(current, { ...incoming, starting_week }).reason, 'incompatible');
  }
});

test('schedule comparison reserves exact matches before moving the last class of a subject and week', () => {
  const { reviewScheduleUpdate } = load('src/utils/scheduleUpdate.js');
  const first = { ...lesson('08:00', '08:45'), note: 'First' };
  const last = { ...lesson('10:00', '10:45'), note: 'Last' };
  const moved = lesson('09:00', '09:45');
  const current = { id: 's', subjects: [{ id: 'a', name: 'Math' }], repeat: 2, starting_week: '2026-12-14',
    schedule: [{ week1: [first, last], week2: [last] }] };
  const incoming = { ...current, schedule: [{ week1: [moved, last], week2: [moved] }] };
  const { next } = reviewScheduleUpdate(current, incoming);
  assert.deepEqual(next.schedule[0].week1.map(item => item.note), ['First', 'Last']);
  assert.equal(next.schedule[0].week2[0].note, 'Last');
  assert.equal(reviewScheduleUpdate(current, { ...incoming, schedule: [{ week1: [moved] }] }).reason, 'ambiguous');
  assert.equal(reviewScheduleUpdate({ ...current, schedule: [{ week1: [last, last] }] }, incoming).reason, 'ambiguous');
  assert.equal(reviewScheduleUpdate(current, { ...incoming, schedule: [incoming.schedule[0], { week1: [moved] }] }).reason, 'ambiguous');
});

test('a partial series move keeps each weekday editable without reviving a removed class or losing a legacy link', () => {
  const { reviewScheduleUpdate } = load('src/utils/scheduleUpdate.js');
  const math = { ...lesson('09:00', '10:00'), recurrence: { id: 'math', mode: 'all', weeks: [1, 2] } };
  const school = { id: 's', subjects: [{ id: 'a', name: 'Math' }], repeat: 2, starting_week: '2026-12-14',
    schedule: [{ week1: [math], week2: [math] }] };
  const incoming = { ...school, schedule: [{ week1: [math] }, { week2: [math] }] };
  const { next } = reviewScheduleUpdate(school, incoming);
  assert.deepEqual(next.schedule[0].week1[0].recurrence, { id: 'math', mode: 'selected', weeks: [1] });
  assert.deepEqual(next.schedule[1].week2[0].recurrence, { id: 'math', mode: 'selected', weeks: [2] });
  assert.equal(math.recurrence.mode, 'all');
  math.link = 'recording';
  assert.equal(reviewScheduleUpdate(school, { ...incoming, schedule: [{ week1: [math] }] }).reason, 'linked');
  assert.equal(reviewScheduleUpdate(school, { ...incoming, schedule: [{ week1: [math, math] }] }).reason, 'ambiguous');
});

test('a preview containing only completed work cannot spend the next Free allowance', async t => {
  const state = syncedPlannerState();
  state.global.weeklyPlan.blocks[0].done = true;
  const ui = mountPlanner(t, () => state);
  await ui.render(false);
  await ui.press('Make a new plan');
  await ui.press('Preview plan');
  assert.equal(ui.button('Replace saved plan'), undefined);
  assert.ok(ui.button('Adjust settings'));
  assert.equal(ui.storage.items.size, 0);
});

test('activating a copy cannot re-enable disabled reminders or a widget', async t => {
  const state = syncedPlannerState();
  const plan = state.global.weeklyPlan;
  const copy = { ...plan, copiedAt: at(13, 9), options: { ...plan.options, remind: true, widget: true } };
  plan.copies = [copy];
  const ui = mountPlanner(t, () => state);
  await ui.render(true);
  await ui.press('Use plan');
  const next = ui.setGlobalDraft.mock.calls.at(-1).result.weeklyPlan;
  assert.equal(next.options.remind, undefined);
  assert.equal(next.options.widget, undefined);
  assert.equal(next.copies.length, 1);
});
