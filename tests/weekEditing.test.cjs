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
function load(relative, mocks = {}) {
  const filename = path.resolve(root, relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (name in mocks) return mocks[name];
    if (name === 'expo-crypto') return require('node:crypto');
    if (!name.startsWith('.')) return original(name);
    const target = path.resolve(path.dirname(filename), name);
    const file = [target, target + '.js', target + '.jsx'].find(item => fs.existsSync(item) && fs.statSync(item).isFile());
    return load(path.relative(root, file), mocks);
  };
  mod._compile(babel.transformFileSync(filename).code, filename);
  return mod.exports;
}

const makeSchedule = (id = 'main') => ({
  id, repeat: 2, starting_week: '2026-11-02T00:00:00', start_time: '08:30', duration: 45, slotDurations: [45, 45, 45], breaks: [10, 10],
  subjects: [{ id: 'math', name: 'Math' }, { id: 'art', name: 'Art' }, { id: 'draft', name: '' }], tasks: [],
  schedule: [{ week1: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }], week2: [] }, { week1: [], week2: [] }],
});
const useLessonChanges = load('src/pages/Schedule/useLessonChanges.js').default;
// Adds a class of `subjectId`, to the first week or to both.
const addClass = subjectId => (schedule, scope) => ({ ...schedule, schedule: schedule.schedule.map((day, index) => (index !== 1 ? day : {
  week1: [...day.week1, { subjectId }], week2: scope === 'series' ? [...day.week2, { subjectId }] : day.week2,
})) });

async function mountChanges(t) {
  let schedule = makeSchedule(), state, tree;
  let fileLibrary = [];
  const getDraftData = () => ({ global: { fileLibrary } });
  const heard = [];
  const setDraft = update => { schedule = update(schedule); };
  const Probe = () => {
    state = useLessonChanges(schedule, setDraft, change => heard.push(change.text), { fileLibrary, getDraftData });
    return null;
  };
  const render = () => act(async () => { if (tree) tree.update(React.createElement(Probe)); else tree = create(React.createElement(Probe)); });
  await render();
  t.after(async () => act(async () => tree.unmount()));
  return {
    heard,
    get state() { return state; },
    get schedule() { return schedule; },
    async setFiles(files) { fileLibrary = files; await render(); },
    subjects: () => schedule.schedule[1].week1.map(({ subjectId }) => subjectId),
    async run(action) {
      let result;
      await act(async () => { result = action(state); });
      await render();
      return result;
    },
    async change(update) { schedule = update(schedule); await render(); },
  };
}

test('undo cannot restore a class whose only file was deleted from the library', async t => {
  const history = await mountChanges(t);
  const file = { id: 'local', cacheKey: 'bytes' };
  await history.setFiles([file, { id: 'other' }]);
  const before = history.schedule;
  const after = { ...before, schedule: [] };
  await history.run(({ record }) => record(before, { after, requiredFiles: [file] }));
  await history.change(() => after);
  await history.setFiles([file]);
  assert.equal(history.state.canUndo, true);
  const staleUndo = history.state.undo;
  await history.setFiles([]);
  assert.equal(history.state.canUndo, false);
  assert.equal(await history.run(staleUndo), false);
  assert.equal(history.schedule, after);
});

test('a synchronized update after deletion cannot become the result stored for undo', async t => {
  const history = await mountChanges(t);
  const before = history.schedule;
  const after = { ...before, schedule: [] };
  await history.run(({ record }) => record(before, { after }));
  await history.change(schedule => addClass('synced')(schedule));
  assert.equal(history.state.canUndo, false);
});

test('undo restores a removed subject together with every reference and respects later edits to the subject list', async t => {
  const { removeScheduleEntity } = load('src/utils/scheduleDeletion.js');
  const history = await mountChanges(t);
  const before = history.schedule;
  const after = removeScheduleEntity(before, 'subjects', 'math');
  await history.run(({ record }) => record(before, { after }));
  await history.change(() => after);
  assert.equal(await history.run(({ undo }) => undo()), true);
  assert.deepEqual(history.schedule.subjects, before.subjects);
  assert.deepEqual(history.schedule.schedule, before.schedule);
  assert.equal(await history.run(({ redo }) => redo()), true);
  assert.deepEqual(history.schedule.subjects, after.subjects);
  await history.change(schedule => ({ ...schedule, subjects: [...schedule.subjects, { id: 'new', name: 'Music' }] }));
  assert.equal(await history.run(({ undo }) => undo()), false);
  assert.equal(history.schedule.subjects.at(-1).id, 'new');
});

test('changes to classes are undone and made again one by one, and a new one forgets the undone ones', async t => {
  const history = await mountChanges(t);
  await history.run(({ make }) => make(addClass('math'), { text: 'first' }));
  await history.run(({ make }) => make(addClass('art'), { text: 'second' }));
  assert.equal(await history.run(({ make }) => make(schedule => schedule)), false, 'a change that did nothing is not kept');
  assert.deepEqual([history.subjects(), history.state.last.text, history.heard], [['math', 'art'], 'second', ['first', 'second']]);
  await history.run(({ undo }) => undo());
  await history.run(({ undo }) => undo());
  assert.deepEqual([history.subjects(), history.state.canUndo, history.state.canRedo], [[], false, true]);
  assert.equal(await history.run(({ undo }) => undo()), false);
  await history.run(({ redo }) => redo());
  assert.deepEqual(history.subjects(), ['math']);
  await history.run(({ make }) => make(addClass('gym')));
  assert.deepEqual([history.subjects(), history.state.canRedo], [['math', 'gym'], false]);
});

test('the last change can be made for other weeks, and stays one step to undo', async t => {
  const history = await mountChanges(t);
  await history.run(({ make }) => make(addClass('math'), { scope: 'week' }));
  assert.equal(history.schedule.schedule[1].week2.length, 0);
  await history.run(({ remake }) => remake('series'));
  assert.deepEqual([history.subjects(), history.schedule.schedule[1].week2.length, history.state.last.scope], [['math'], 1, 'series']);
  await history.run(({ undo }) => undo());
  assert.deepEqual([history.subjects(), history.schedule.schedule[1].week2.length], [[], 0]);
});

test('undoing never takes back what else has changed the classes, while other data may change in between', async t => {
  const history = await mountChanges(t);
  await history.run(({ make }) => make(addClass('math')));
  await history.change(schedule => ({ ...schedule, name: 'Renamed' }));
  assert.equal(history.state.canUndo, true);
  await history.change(schedule => addClass('synced')(schedule));
  assert.equal(history.state.canUndo, false);
  assert.equal(await history.run(({ undo }) => undo()), false);
  assert.deepEqual(history.subjects(), ['math', 'synced']);
  await history.change(() => makeSchedule('other'));
  assert.equal(history.state.last, null, 'each schedule has its own history');
});

test('undo restores a deleted one-time class with its task and never overwrites a newer date', async t => {
  const history = await mountChanges(t);
  const date = '2026-11-02';
  const lesson = { subjectId: 'art', timeMode: 'slot', slotNumber: 2 };
  const task = { id: 'linked', lessonRef: { date, lessonIndex: 0, subjectId: 'art' } };
  await history.change(schedule => ({ ...schedule, dateLessons: [{ date, lessons: [lesson] }], tasks: [task] }));
  const remove = schedule => ({ ...schedule, dateLessons: [{ date, lessons: [null] }], tasks: [{ id: 'linked' }] });
  await history.run(({ record }) => record(history.schedule));
  await history.change(remove);
  assert.equal(await history.run(({ undo }) => undo()), true);
  assert.deepEqual(history.schedule.dateLessons, [{ date, lessons: [lesson] }]);
  assert.deepEqual(history.schedule.tasks, [task]);
  assert.equal(await history.run(({ redo }) => redo()), true);
  assert.deepEqual(history.schedule.dateLessons, [{ date, lessons: [null] }]);
  await history.change(schedule => ({ ...schedule, dateLessons: [{ date, lessons: [{ ...lesson, room: '303' }] }] }));
  assert.equal(await history.run(({ undo }) => undo()), false);
  assert.equal(history.schedule.dateLessons[0].lessons[0].room, '303');
  await history.run(({ record }) => record(history.schedule));
  await history.change(schedule => ({ ...schedule, dateLessons: [] }));
  assert.equal(history.state.canUndo, true, 'a change to a date alone is recorded');
});

test('undo restores the first slot and duration together and cannot cross a changed cycle', async t => {
  const history = await mountChanges(t);
  await history.run(({ make }) => make(schedule => ({
    ...schedule, start_time: '09:15', duration: 50, slotDurations: [50, 45, 45],
  })));
  assert.equal(await history.run(({ undo }) => undo()), true);
  assert.deepEqual([history.schedule.start_time, history.schedule.duration], ['08:30', 45]);
  assert.equal(await history.run(({ redo }) => redo()), true);
  assert.deepEqual([history.schedule.start_time, history.schedule.duration], ['09:15', 50]);
  await history.change(schedule => ({ ...schedule, starting_week: '2026-11-09' }));
  assert.equal(await history.run(({ undo }) => undo()), false);
  assert.equal(history.schedule.start_time, '09:15');
});

test('a synchronized change between render and undo does not consume the history entry', async t => {
  const history = await mountChanges(t);
  await history.run(({ make }) => make(addClass('art')));
  const latest = history.schedule;
  const staleUndo = history.state.undo;
  await history.change(schedule => addClass('remote')(schedule));
  assert.equal(await history.run(() => staleUndo()), false);
  assert.deepEqual(history.subjects(), ['art', 'remote']);
  await history.change(() => latest);
  assert.equal(await history.run(({ undo }) => undo()), true);
  const before = history.schedule;
  const staleRedo = history.state.redo;
  await history.change(schedule => addClass('remote')(schedule));
  assert.equal(await history.run(() => staleRedo()), false);
  await history.change(() => before);
  assert.equal(await history.run(({ redo }) => redo()), true);
  assert.deepEqual(history.subjects(), ['art']);
});

test('what the class editor and a deletion did is recorded once the schedule shows it', async t => {
  const history = await mountChanges(t);
  const before = history.schedule;
  await history.run(({ record }) => record(before, { text: 'deleted' }));
  assert.equal(history.state.canUndo, false);
  await history.change(schedule => addClass('art')(schedule));
  assert.deepEqual([history.state.canUndo, history.heard], [true, ['deleted']]);
  await history.run(({ undo }) => undo());
  assert.equal(history.schedule.schedule[1].week1.length, 0);
  await history.run(({ record }) => record(history.schedule));
  await history.change(schedule => ({ ...schedule, name: 'Renamed' }));
  assert.equal(history.state.canUndo, false, 'a new name is not a change to the classes');
});

const themeColors = { accentColor: '#0ac', accentSoft: '#0ac2', textColor: '#fff', textColor2: '#aaa', backgroundColor: '#111', backgroundColor2: '#222' };
class AnimatedValue { constructor(value) { this.value = value; } interpolate(config) { return config; } }
const barMocks = {
  'react-native': {
    Animated: { View: 'AnimatedView', Value: AnimatedValue }, Platform: { OS: 'web' }, Pressable: 'Pressable', ScrollView: 'ScrollView',
    StyleSheet: { create: value => value, hairlineWidth: 1 }, Text: 'Text', View: 'View',
  },
  'phosphor-react-native': { ArrowClockwise: 'Redo', ArrowCounterClockwise: 'Undo', Copy: 'Copy', Plus: 'Plus', Minus: 'Minus' },
  '../../../components/ui/IconButton': 'IconButton',
  '../../../components/ui/AppButton': 'AppButton',
  '../../../components/ui/TabSwitcher': 'TabSwitcher',
  '../../../components/SubjectMark': 'SubjectMark',
  '../../../hooks/usePresence': shown => ({ mounted: shown, progress: new AnimatedValue(1) }),
  '../../../hooks/useReducedMotionPreference': () => false,
  '../../../utils/i18n': { t: (key, _lang, params) => [key.split('.').at(-1), ...Object.values(params || {})].join(' ') },
};
const textOf = node => node.findAllByType('Text').map(text => text.props.children);

test('the edit bar offers the subjects with the number of their classes, to pick or to drag into the week', async t => {
  const WeekEditBar = load('src/pages/Schedule/components/WeekEditBar.jsx', barMocks).default;
  const picked = [], carried = [], nodes = [], zoom = [];
  let tree;
  const element = extra => React.createElement(WeekEditBar, {
    shown: true, palette: true, schedule: makeSchedule(), counts: new Map([['math', 3]]), onPick: id => picked.push(id), onCarry: id => carried.push(id),
    zoom: 60, onZoom: step => zoom.push(step), canZoomIn: true, canZoomOut: false, keyBindings: { weekZoomReset: 'Alt+0' },
    canUndo: true, canRedo: false, themeColors, lang: 'en', ...extra,
  });
  await act(async () => { tree = create(element(), { createNodeMock: () => {
    const listeners = {};
    const node = { listeners, addEventListener: (type, listener) => { listeners[type] = listener; }, removeEventListener: type => { delete listeners[type]; } };
    nodes.push(node);
    return node;
  } }); });
  t.after(async () => act(async () => tree.unmount()));
  const chips = () => tree.root.findAllByType('Pressable');
  assert.deepEqual(chips().map(chip => chip.props.accessibilityLabel), ['Math, classes 3', 'Art'], 'a subject without a name cannot be placed');
  const controls = tree.root.findAllByType('IconButton');
  assert.deepEqual(controls.map(button => [button.props.icon, button.props.disabled]), [
    ['Minus', true], ['Plus', false], ['Undo', false], ['Redo', true],
  ]);
  const reset = tree.root.findByType('AppButton');
  assert.equal(reset.props.label, 'zoom_percent 60');
  assert.equal(reset.props.shortcut, 'Alt+0');
  controls[1].props.onPress();
  reset.props.onPress();
  assert.deepEqual(zoom, [1, 0]);
  assert.equal(textOf(tree.root)[0], 'palette_hint');

  await act(async () => chips()[0].props.onPress());
  await act(async () => tree.update(element({ pickedSubjectId: 'math' })));
  assert.equal(textOf(tree.root)[0], 'place_hint Math');
  assert.equal(chips()[0].props['aria-pressed'], true);
  await act(async () => chips()[0].props.onPress());
  assert.deepEqual(picked, ['math', null], 'a second press puts it back');

  const chip = nodes.find(node => node.draggable);
  const dataTransfer = { setData() {} };
  chip.listeners.dragstart({ dataTransfer });
  chip.listeners.dragend();
  assert.deepEqual([carried, dataTransfer.effectAllowed], [['math', null], 'copy']);

  await act(async () => tree.update(element({ pickedSubjectId: 'math', copiedName: 'Math' })));
  assert.deepEqual(chips().map(item => item.props['aria-pressed']), [true, false, false], 'a copied class has a chip of its own');
  await act(async () => tree.update(element({ palette: false })));
  assert.deepEqual([chips().length, textOf(tree.root)[0]], [0, 'edit_hint'], 'the held key opens the week without them');
  await act(async () => tree.update(element({ shown: false })));
  assert.equal(tree.toJSON(), null);
});

test('the change bar shows only what there is to choose', async t => {
  const LessonChangeBar = load('src/pages/Schedule/components/LessonChangeBar.jsx', barMocks).default;
  const calls = [];
  const scopes = [{ id: 'week', label: 'Week 1' }, { id: 'series', label: 'Weeks 1, 2' }];
  let tree;
  const element = props => React.createElement(LessonChangeBar, { text: 'Class moved', themeColors, ...props });
  await act(async () => { tree = create(element({
    note: 'Shares the time in week 2', scopes, scope: 'week', undoLabel: 'Undo', onScopeChange: id => calls.push(id), onUndo: () => calls.push('undo'),
  })); });
  t.after(async () => act(async () => tree.unmount()));
  assert.deepEqual(textOf(tree.root), ['Class moved', 'Shares the time in week 2']);
  const tabs = tree.root.findByType('TabSwitcher').props;
  assert.deepEqual([tabs.tabs, tabs.activeTab], [scopes, 'week']);
  tabs.onTabPress('series');
  tree.root.findByType('AppButton').props.onPress();
  assert.deepEqual(calls, ['series', 'undo']);
  await act(async () => tree.update(element({ scopes: null })));
  assert.deepEqual([tree.root.findAllByType('TabSwitcher').length, tree.root.findAllByType('AppButton').length], [0, 0]);
});
