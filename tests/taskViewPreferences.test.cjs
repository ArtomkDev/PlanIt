const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;
const root = path.resolve(__dirname, '..');
const compiled = new Map();

function load(relative, mocks = {}) {
  const filename = path.resolve(root, relative);
  if (!compiled.has(filename)) {
    compiled.set(filename, babel.transformFileSync(filename).code);
  }
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (!name.startsWith('.')) return original(name);
    const target = path.resolve(path.dirname(filename), name);
    const source = [target, target + '.js', target + '.jsx'].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
    if (source) return load(path.relative(root, source), mocks);
    return original(name);
  };
  mod._compile(compiled.get(filename), filename);
  return mod.exports;
}

const taskViewFilter = load('src/utils/taskViewFilter.js');

function createStorageMock(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    api: {
      getItem: async key => (store.has(key) ? store.get(key) : null),
      setItem: async (key, value) => { store.set(key, String(value)); },
      removeItem: async key => { store.delete(key); },
    },
  };
}

const makeEntry = ({
  id,
  scheduleId = 's1',
  scheduleName = 'Main',
  scheduleColor = '#336699',
  subject = null,
  date = '2026-12-08',
  start = undefined,
  createdAt = 100,
  completed = false,
  links = [],
  attachments = [],
} = {}) => ({
  scheduleId,
  scheduleName,
  scheduleColor,
  subject,
  links,
  attachments,
  sourceSchedule: { id: scheduleId, name: scheduleName, repeat: 1 },
  task: {
    id,
    text: `Task ${id}`,
    completed,
    createdAt,
    lessonRef: date ? { scheduleId, date, ...(start ? { start } : {}) } : undefined,
  },
});

test('normalizeTaskViewPreferences clamps unknown values and deduplicates subject keys', () => {
  const normalized = taskViewFilter.normalizeTaskViewPreferences({
    status: 'invalid',
    timeframe: 'upcoming',
    sortBy: 'created_desc',
    groupBy: 'unknown',
    completedAtBottom: true,
    subjectKeys: ['s1:math', 's1:math', '', 42, ' __none__ '],
    onlyWithAttachments: 1,
    onlyWithLinks: true,
  });

  assert.deepEqual(normalized, {
    status: 'all',
    timeframe: 'upcoming',
    sortBy: 'created_desc',
    groupBy: 'date',
    completedAtBottom: true,
    subjectKeys: ['s1:math', '__none__'],
    onlyWithAttachments: false,
    onlyWithLinks: true,
  });
  assert.equal(taskViewFilter.countActiveTaskViewOptions(normalized), 6);
  assert.equal(taskViewFilter.hasActiveTaskViewFilters(normalized), true);
  assert.equal(taskViewFilter.hasActiveTaskViewCustomization(taskViewFilter.DEFAULT_TASK_VIEW_PREFERENCES), false);
});

test('search matches words across task fields, class resources and schedules in either language', () => {
  const entry = makeEntry({
    id: 'hw', scheduleName: 'Школа', subject: { name: 'Фізика' },
    links: [{ name: 'Лабораторна' }], attachments: [{ name: 'Lab.pdf' }],
  });
  Object.assign(entry.task, {
    text: 'Розв’язати задачу', tags: ['Іспит'], category: 'Homework',
    subtasks: [{ title: 'Накреслити графік' }],
  });
  const entries = [makeEntry({ id: 'other' }), entry];
  const search = query => taskViewFilter.searchTaskEntries(entries, query);
  assert.equal(search('   '), entries);
  assert.deepEqual(search("  фізика   РОЗВ'ЯЗАТИ Школа "), [entry]);
  assert.deepEqual(search('графік #іспит home'), [entry]);
  assert.deepEqual(search('LAB.PDF лабораторна'), [entry]);
  assert.deepEqual(search('іспит історія'), []);
});

test('unassigned tasks stay under their own schedule names when grouped by subject', () => {
  const entries = [makeEntry({ id: 'a' }), makeEntry({ id: 'b', scheduleId: 's2', scheduleName: 'Work' })];
  const unassigned = taskViewFilter.filterTaskEntries(entries, { subjectKeys: [taskViewFilter.NO_SUBJECT_FILTER_KEY] });
  const rows = taskViewFilter.buildTaskViewRows(unassigned, { groupBy: 'subject' });
  assert.deepEqual(rows.map(row => row.meta?.subtitle || row.entry.task.id), ['Main', 'a', 'Work', 'b']);
});

test('filterTaskEntries filters by status, timeframe, subject, attachments, and links', () => {
  const today = new Date('2026-12-08T12:00:00');
  const entries = [
    makeEntry({
      id: 'past-open',
      date: '2026-12-06',
      subject: { id: 'math', name: 'Math', color: '#336699' },
      attachments: [{ id: 'f1' }],
    }),
    makeEntry({
      id: 'today-done',
      date: '2026-12-08',
      completed: true,
      subject: { id: 'art', name: 'Art', color: '#cc3366' },
      links: [{ id: 'l1' }],
    }),
    makeEntry({
      id: 'future-open',
      date: '2026-12-10',
      subject: null,
      attachments: [{ id: 'f2' }],
      links: [{ id: 'l2' }],
    }),
  ];

  const ids = (prefs, options) => taskViewFilter.filterTaskEntries(entries, prefs, { today, ...options }).map(e => e.task.id);

  assert.deepEqual(ids({ status: 'open' }), ['past-open', 'future-open']);
  assert.deepEqual(ids({ status: 'completed' }), ['today-done']);
  assert.deepEqual(ids({ timeframe: 'today' }), ['today-done']);
  assert.deepEqual(ids({ timeframe: 'upcoming' }), ['today-done', 'future-open']);
  assert.deepEqual(ids({ timeframe: 'past' }), ['past-open']);
  assert.deepEqual(ids({ onlyWithAttachments: true }), ['past-open', 'future-open']);
  assert.deepEqual(ids({ onlyWithLinks: true }), ['today-done', 'future-open']);
  assert.deepEqual(ids({ subjectKeys: ['s1:math', taskViewFilter.NO_SUBJECT_FILTER_KEY] }), ['past-open', 'future-open']);
  assert.deepEqual(ids({ status: 'completed', timeframe: 'upcoming' }, { includeStatus: false }), ['today-done', 'future-open']);
});

test('buildTaskViewRows supports sorting, completedAtBottom, and date/subject/schedule/none grouping', () => {
  const today = new Date('2026-12-08T12:00:00');
  const entries = [
    makeEntry({ id: 'done-early', date: '2026-12-08', start: '09:00', createdAt: 10, completed: true, subject: { id: 'b', name: 'Biology' } }),
    makeEntry({ id: 'open-late', date: '2026-12-08', start: '11:00', createdAt: 30, completed: false, subject: { id: 'a', name: 'Algebra' } }),
    makeEntry({ id: 'future-other', scheduleId: 's2', scheduleName: 'Club', date: '2026-12-10', start: '10:00', createdAt: 20, completed: false, subject: null }),
  ];

  const taskIds = rows => rows.filter(r => r.type === 'task').map(r => r.entry.task.id);

  // Date descending reverses days and keeps Today marker.
  const descRows = taskViewFilter.buildTaskViewRows(entries, { sortBy: 'date_desc', groupBy: 'date' }, { lang: 'uk', activeScheduleId: 's1', today });
  assert.deepEqual(taskIds(descRows), ['future-other', 'done-early', 'open-late']);
  assert.ok(descRows.some(r => r.type === 'todayMarker'));

  // Completed at bottom pushes completed tasks below open ones inside the same day.
  const bottomRows = taskViewFilter.buildTaskViewRows(entries, { sortBy: 'date_asc', groupBy: 'date', completedAtBottom: true }, { lang: 'uk', activeScheduleId: 's1', today });
  assert.deepEqual(taskIds(bottomRows), ['open-late', 'done-early', 'future-other']);

  // Flat list sorted by newest created first.
  const newestFlat = taskViewFilter.buildTaskViewRows(entries, { sortBy: 'created_desc', groupBy: 'none' }, { lang: 'uk', today });
  assert.equal(newestFlat.every(r => r.type === 'task'), true);
  assert.deepEqual(taskIds(newestFlat), ['open-late', 'future-other', 'done-early']);

  // Subject grouping places named subjects alphabetically before unassigned tasks.
  const subjectRows = taskViewFilter.buildTaskViewRows(entries, { sortBy: 'date_asc', groupBy: 'subject' }, { lang: 'uk', today });
  assert.deepEqual(subjectRows.filter(r => r.type === 'groupHeader').map(r => r.meta.title), ['Algebra', 'Biology', 'Без предмета']);
  assert.deepEqual(taskIds(subjectRows), ['open-late', 'done-early', 'future-other']);

  // Schedule grouping keeps the active schedule first.
  const scheduleRows = taskViewFilter.buildTaskViewRows(entries, { sortBy: 'date_asc', groupBy: 'schedule' }, { lang: 'uk', activeScheduleId: 's2', today });
  assert.deepEqual(scheduleRows.filter(r => r.type === 'groupHeader').map(r => r.meta.title), ['Club', 'Main']);
});

test('group headers count finished tasks whatever status the list shows', () => {
  const today = new Date('2026-12-08T12:00:00');
  const math = { id: 'math', name: 'Math' };
  const entries = [
    makeEntry({ id: 'done', date: '2026-12-08', completed: true, subject: math }),
    makeEntry({ id: 'open', date: '2026-12-08', completed: false, subject: math }),
    makeEntry({ id: 'other-day', date: '2026-12-09', completed: true, subject: math }),
  ];
  const rows = (groupBy, status, list = entries) => taskViewFilter.buildTaskViewRows(list, { sortBy: 'date_asc', groupBy }, { lang: 'uk', today, status });
  const headers = list => list.filter(row => row.meta).map(({ meta }) => [meta.done, meta.total]);
  const taskIds = list => list.filter(row => row.type === 'task').map(row => row.entry.task.id);

  assert.deepEqual(headers(rows('date', 'all')), [[1, 2], [1, 1]]);
  assert.deepEqual(headers(rows('date', 'open')), [[1, 2]], 'a day without an open task has no header');
  assert.deepEqual(taskIds(rows('date', 'open')), ['open']);
  assert.deepEqual(taskIds(rows('date', 'completed')), ['done', 'other-day']);
  assert.deepEqual(headers(rows('subject', 'open')), [[2, 3]]);
  assert.deepEqual(taskIds(rows('none', 'open')), ['open']);
  assert.deepEqual(rows('date', 'open', [entries[0]]), [], 'the today marker does not stand in an empty list');
});

test('taskViewPreferences persists per account, recovers from corrupt JSON, and clears only the deleted account', async () => {
  const storage = createStorageMock();
  const service = load('src/services/taskViewPreferences.js', {
    '@react-native-async-storage/async-storage': storage.api,
  });

  await service.saveTaskViewPreferences('user-1', {
    selectedScheduleIds: ['s2', 's1'],
    status: 'open',
    sortBy: 'created_desc',
    groupBy: 'subject',
    completedAtBottom: true,
    onlyWithLinks: true,
  });
  await service.saveTaskViewPreferences(null, {
    selectedScheduleIds: ['guest-1'],
    status: 'completed',
  });

  const user1Loaded = await service.loadTaskViewPreferences('user-1');
  assert.deepEqual(user1Loaded.selectedScheduleIds, ['s2', 's1']);
  assert.equal(user1Loaded.status, 'open');
  assert.equal(user1Loaded.sortBy, 'created_desc');
  assert.equal(user1Loaded.groupBy, 'subject');
  assert.equal(user1Loaded.completedAtBottom, true);
  assert.equal(user1Loaded.onlyWithLinks, true);

  const guestLoaded = await service.loadTaskViewPreferences(null);
  assert.deepEqual(guestLoaded.selectedScheduleIds, ['guest-1']);
  assert.equal(guestLoaded.status, 'completed');

  await service.clearAccountTaskViewPreferences('user-1');
  assert.equal(storage.store.has(service.getTaskViewPreferenceKey('user-1')), false);
  assert.equal(storage.store.has(service.getTaskViewPreferenceKey(null)), true);

  // Corrupt JSON falls back cleanly to defaults.
  storage.store.set(service.getTaskViewPreferenceKey('broken'), '{not-json');
  const recovered = await service.loadTaskViewPreferences('broken');
  assert.deepEqual(recovered, { selectedScheduleIds: [], ...taskViewFilter.DEFAULT_TASK_VIEW_PREFERENCES });
});

test('TaskScheduleFilterProvider hydrates saved filter/sort preferences and persists changes across sessions', async t => {
  const storage = createStorageMock();
  const scheduleData = {
    user: { uid: 'u-42' },
    global: { currentScheduleId: 's1' },
    schedule: { id: 's1', name: 'One', tasks: [] },
    schedules: [
      { id: 's1', name: 'One', tasks: [{ id: 't1', completed: false }] },
      { id: 's2', name: 'Two', tasks: [{ id: 't2', completed: false }, { id: 't3', completed: true }] },
    ],
  };

  const prefsService = load('src/services/taskViewPreferences.js', {
    '@react-native-async-storage/async-storage': storage.api,
  });
  const contextModule = load('src/context/TaskScheduleFilterContext.jsx', {
    './ScheduleProvider': { useScheduleData: () => scheduleData },
    '../services/taskViewPreferences': prefsService,
  });

  let latest;
  function Probe() {
    latest = contextModule.useTaskScheduleFilter();
    return null;
  }

  let tree;
  await act(async () => {
    tree = create(React.createElement(contextModule.TaskScheduleFilterProvider, null, React.createElement(Probe)));
  });
  assert.equal(latest.isPreferencesLoaded, true);
  assert.deepEqual(latest.selectedIds, ['s1']);
  assert.equal(latest.viewPreferences.sortBy, 'date_asc');

  await act(async () => {
    latest.setSelectedIds(['s2']);
    latest.updateViewPreferences({
      status: 'open',
      sortBy: 'subject_asc',
      groupBy: 'subject',
      completedAtBottom: true,
      timeframe: 'upcoming',
    });
  });
  await act(async () => tree.unmount());

  // Simulate fresh app session (remounting provider from persisted AsyncStorage).
  let restoredTree;
  await act(async () => {
    restoredTree = create(React.createElement(contextModule.TaskScheduleFilterProvider, null, React.createElement(Probe)));
  });
  t.after(async () => act(async () => restoredTree.unmount()));

  assert.equal(latest.isPreferencesLoaded, true);
  assert.deepEqual(latest.selectedIds, ['s2']);
  assert.equal(latest.pendingTaskCount, 1);
  assert.equal(latest.viewPreferences.status, 'open');
  assert.equal(latest.viewPreferences.sortBy, 'subject_asc');
  assert.equal(latest.viewPreferences.groupBy, 'subject');
  assert.equal(latest.viewPreferences.completedAtBottom, true);
  assert.equal(latest.viewPreferences.timeframe, 'upcoming');

  await act(async () => {
    latest.resetViewPreferences();
  });
  assert.deepEqual(latest.viewPreferences, taskViewFilter.DEFAULT_TASK_VIEW_PREFERENCES);
  assert.deepEqual(latest.selectedIds, ['s2'], 'resetting view filters preserves selected schedules');
});

test('TaskViewOptionsSheet updates sorting, grouping, toggles, subjects, and resets', async t => {
  const updates = [];
  let resetCalls = 0;
  let closed = 0;

  const Sheet = load('src/pages/Tasks/components/TaskViewOptionsSheet.jsx', {
    'react-native': {
      View: 'View', Text: 'Text', Pressable: 'Pressable',
      StyleSheet: { create: value => value, hairlineWidth: 1 },
      Platform: { OS: 'ios', select: value => value.ios || value.default },
      useWindowDimensions: () => ({ width: 390, height: 844 }),
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) },
    'phosphor-react-native': new Proxy({}, { get: (_, name) => name }),
    '../../../components/ui/BottomSheet': {
      __esModule: true,
      default: props => React.createElement('BottomSheet', props, props.children),
      SheetScrollView: props => React.createElement('SheetScrollView', props, props.children),
    },
    '../../../components/ui/AppButton': {
      __esModule: true,
      default: props => React.createElement('AppButton', props),
      getInteractionStyle: () => null,
      WEB_TRANSITION: null,
    },
    '../../../components/ui/AppSwitch': { __esModule: true, default: props => React.createElement('AppSwitch', props) },
    '../../../components/ui/CloseButton': { __esModule: true, default: props => React.createElement('CloseButton', props) },
    '../../../components/ui/TabSwitcher': { __esModule: true, default: props => React.createElement('TabSwitcher', props) },
    '../../../components/ui/SettingsKit/SettingsGroup': {
      __esModule: true,
      default: props => React.createElement('SettingsGroup', props, props.children),
    },
    '../../../components/ui/SettingsKit/SettingsRow': {
      __esModule: true,
      default: props => React.createElement('SettingsRow', props, props.rightContent),
    },
    '../../../config/subjectIcons': { getIconComponent: () => 'SubjectIcon' },
    '../../../context/BottomSheetPresentationContext': { useBottomSheetPresentation: () => ({ usesDialogs: false }) },
    '../../../utils/haptics': { triggerHaptic() {} },
  }).default;

  const themeColors = {
    backgroundColor: '#111114',
    backgroundColor2: '#1E1E22',
    backgroundColor3: '#2D2D33',
    borderColor: '#2D2D33',
    textColor: '#FFFFFF',
    textColor2: '#A1A1AA',
    textColor3: '#71717A',
    accentColor: '#C1005F',
    accentSoft: '#C1005F1F',
    accentTextColor: '#FF4D9D',
    hoverColor: '#27272A',
  };

  let tree;
  await act(async () => {
    tree = create(React.createElement(Sheet, {
      visible: true,
      onClose: () => { closed += 1; },
      preferences: { ...taskViewFilter.DEFAULT_TASK_VIEW_PREFERENCES, sortBy: 'created_desc' },
      onUpdate: patch => updates.push(patch),
      onReset: () => { resetCalls += 1; },
      subjectOptions: [{ key: 's1:math', name: 'Math', label: 'Math', icon: 'math', color: '#336699' }],
      showScheduleGroup: true,
      visibleCount: 3,
      totalCount: 5,
      themeColors,
      lang: 'uk',
    }));
  });
  t.after(async () => act(async () => tree.unmount()));

  const rows = label => tree.root.findAllByType('SettingsRow').filter(node => node.props.label === label);
  const row = label => rows(label)[0];

  assert.equal(row('Сортування').props.value, 'Спочатку нові', 'the sort row shows the current order');
  assert.equal(rows('За предметом').length, 0, 'sort choices stay folded until the row is opened');
  await act(async () => row('Сортування').props.onPress());
  assert.deepEqual(row('Сортування').props.accessibilityState, { expanded: true });
  assert.ok(row('Спочатку нові').props.rightContent, 'the current order is checked');
  await act(async () => row('За предметом').props.onPress());
  assert.equal(rows('Спочатку старі').length, 0, 'choosing an order folds the choices');

  const timeframe = tree.root.findByType('TabSwitcher');
  assert.deepEqual(timeframe.props.tabs.map(tab => tab.label), ['Весь час', 'Сьогодні', 'Майбутні', 'Минулі']);
  await act(async () => timeframe.props.onTabPress('upcoming'));
  await act(async () => row('З файлами').props.onPress());
  await act(async () => row('Math').props.onPress());
  await act(async () => tree.root.findAllByType('AppSwitch')
    .find(node => node.props.accessibilityLabel === 'Виконані внизу').props.onValueChange(true));

  assert.deepEqual(updates, [
    { sortBy: 'subject_asc', groupBy: 'subject' },
    { timeframe: 'upcoming' },
    { onlyWithAttachments: true },
    { subjectKeys: ['s1:math'] },
    { completedAtBottom: true },
  ]);

  const buttons = tree.root.findAllByType('AppButton');
  await act(async () => buttons.find(b => b.props.label === 'Скинути').props.onPress());
  await act(async () => buttons.find(b => b.props.label === 'Готово').props.onPress());
  assert.equal(resetCalls, 1);
  assert.equal(closed, 1);
});
