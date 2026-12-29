const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');
global.IS_REACT_ACT_ENVIRONMENT = true;
const base = 'src/pages/Schedule/components/LessonEditor/';
const colors = { backgroundColor: '#fff', backgroundColor2: '#eee', textColor: '#111', textColor2: '#666', accentColor: '#2458ad', borderColor: '#ddd' };
const compiled = new Map();
function load(relative, mocks = {}) {
  const filename = path.resolve(__dirname, '..', relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (name in mocks) return mocks[name];
    if (name === 'expo-crypto') return require('node:crypto');
    if (name.endsWith('/ui/AppTextInput')) return 'Input';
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
const i18n = load('src/utils/i18n.js');
const tr = key => i18n.t(key, 'uk');
const dialogStub = { alert: async () => {}, choose: async () => null };
const mocks = {
  'react-native': { Modal: 'Modal', View: 'View', Text: 'Text', TextInput: 'Input', Pressable: 'Button', TouchableOpacity: 'Button', KeyboardAvoidingView: 'Keyboard', Platform: { OS: 'ios' }, StyleSheet: { create: x => x, hairlineWidth: 1 } },
  '../../LessonScopeSelector': 'ScopeSelector',
  '../../WeekdayChoice': 'WeekdayChoice',
  '../../../../../components/ui/AppSwitch': 'Switch',
    'phosphor-react-native': new Proxy({}, { get: (_, key) => key }),
  'react-native-svg': { __esModule: true, default: 'Svg', Circle: 'Circle', Defs: 'Defs', LinearGradient: 'LinearGradient', Path: 'Path', Stop: 'Stop' },
  'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 24 }) },
  '@react-native-community/datetimepicker': 'TimePicker',
  '../../../../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'uk', global: {} }) },
  '../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'uk' }) },
  '../../../../../context/AppDialogContext': { useAppDialog: () => dialogStub },
  '../../../../../utils/haptics': { triggerHaptic() {} },
  '../../utils/haptics': { triggerHaptic() {} },
  './MorphingLoader': 'Loader',
  '../MorphingLoader': 'Loader',
  '../../../../../components/ui/BottomSheet': {
    SheetScrollView: 'Scroll',
    SheetFlatList: props => React.createElement('List', {}, props.data.length ? props.data.map((item, index) => React.createElement(React.Fragment, { key: item.key }, props.renderItem({ item, index }))) : props.ListEmptyComponent, props.ListFooterComponent),
  },
  '../../../../../components/ui/AppIconPickerGrid': 'IconGrid',
  '../../../../../components/ui/TabSwitcher': 'Tabs',
  '../../../../../components/ui/SettingsKit/SettingsGroup': props => React.createElement('Group', {}, React.createElement('Text', { accessibilityRole: 'header' }, props.title), props.headerRight, props.children),
  '../../../utils/haptics': { triggerHaptic() {} },
  '../../../../../components/ui/GradientBackground': 'Gradient',
  '../../../../../components/ui/EdgeGradientScrim': { __esModule: true, default: 'Scrim', HEADER_FADE_EXTENT: 48 },
  '../../../../../components/attachments/AttachmentManager': 'Attachments',
  '../../../../../config/subjectIcons': { getIconComponent: () => 'SubjectIcon' },
  '../../../../../hooks/useNotificationAccess': () => ({ enableNotifications: async () => true }),
};
async function render(t, file, props) {
  const Component = load(base + file, mocks).default;
  function ControlledMain() {
    const [instanceData, setInstanceData] = React.useState(props.instanceData);
    const [recurrenceSelection, setRecurrenceSelection] = React.useState(props.recurrenceSelection);
    return React.createElement(Component, { themeColors: colors, ...props, instanceData, recurrenceSelection,
      onRecurrenceChange(selection) { props.onRecurrenceChange?.(selection); setRecurrenceSelection(selection); },
      onTimeModeChange(mode) {
        props.onTimeModeChange?.(mode);
        setInstanceData(mode === 'slot' ? { timeMode: 'slot', slotNumber: 1 } : { timeMode: 'custom', startTime: props.defaultTime.start, endTime: props.defaultTime.end });
      },
    });
  }
  let tree;
  await act(async () => { tree = create(file === 'screens/MainScreen.jsx' ? React.createElement(ControlledMain) : React.createElement(Component, { themeColors: colors, ...props })); });
  t.after(async () => act(async () => tree.unmount()));
  return tree.root;
}
const press = async node => act(async () => node.props.onPress());
const button = (root, label) => root.findAllByType('Button').find(node => node.props.accessibilityLabel === label || node.findAllByType('Text').some(text => text.props.children === label));

const timeButton = root => root.findAllByType('Button').find(node =>
  node.props.accessibilityLabel?.startsWith(tr('schedule.lesson_editor.choose_time') + ', '));

async function mountWideEditor(t, { sourceSchedule, initialLesson, realDays = false, answers = [], global = {}, onAlert, onPlaced, onLiveSave } = {}) {
  const date = new Date(2026, 10, 2);
  const schedule = sourceSchedule || {
    start_time: '09:00', duration: 45, slotDurations: [45], repeat: 1,
    subjects: [{ id: 'math', name: 'Math', color: '#111111', building: 'A', room: '203' }],
    schedule: [{ week1: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }] }],
  };
  let closed = 0, deleted = 0, saved, preventRemove, current = schedule;
  const changes = [];
  const closeChoices = [];
  function Sheet({ ref, children, header, ...props }) {
    React.useImperativeHandle(ref, () => ({ close: props.onClose }));
    return React.createElement('Sheet', props, header, children);
  }
  class AnimatedValue {
    stopAnimation() {}
    setValue() {}
  }
  const Component = load('src/pages/Schedule/components/LessonEditor.jsx', {
    ...mocks,
    'react-native': {
      ...mocks['react-native'], Platform: { OS: 'web', select: values => values.web ?? values.default },
      Keyboard: { dismiss() {} }, Animated: { Value: AnimatedValue, View: 'AnimatedView' },
    },
    '@react-navigation/native': { useNavigation: () => ({ dispatch() { assert.fail('Navigation must stay put when closing is canceled'); } }), usePreventRemove: (...args) => { preventRemove = args; } },
    '../../../context/ScheduleProvider': {
      useScheduleData: () => ({ lang: 'uk', global, schedule: onLiveSave ? current : schedule }),
      useScheduleActions: () => ({ getDraftData: () => ({ global }), setScheduleDraft: update => { saved = update(current); } }),
    },
    '../../../context/DayScheduleProvider': {
      useDaySchedule: () => ({ getDayIndex: day => (realDays ? (day.getDay() + 6) % 7 : 0), calculateCurrentWeek: () => 1, currentDate: date }),
    },
    '../../../context/AppDialogContext': { useAppDialog: () => ({ alert: onAlert || (() => assert.fail('Unexpected validation error')), choose: async options => { closeChoices.push(options); return answers.shift() ?? null; }, confirm: async options => { closeChoices.push(options); return answers.shift() ?? false; } }) },
    '../../../hooks/useWindowClass': () => ({ windowClass: 'large', isShort: false, supportsWideLayout: true }),
    '../../../components/SubjectMark': 'SubjectMark',
    '../../../components/StudyBackground': { default: 'StudyBackground' },
    '../../../hooks/useReducedMotionPreference': () => true,
    '../../../services/attachmentService': {
      normalizeAttachmentLibrary: value => value || [],
      normalizeAttachmentDraftList: value => value || [],
      resolveAttachmentList: value => value,
    },
    '../../../components/ui/BottomSheet': { __esModule: true, default: Sheet, SheetScrollView: 'Scroll' },
    '../../../components/ScheduleTimeEditor': 'TimingEditor',
    './AppBlur': 'Blur',
    '../../../components/ui/AdvancedColorPicker': 'AdvancedPicker',
    '../../Settings/components/UnsavedChangesBar': 'ChangesBar',
    './LessonEditor/screens/MainScreen': 'MainForm',
    './LessonEditor/screens/ColorScreen': 'ColorForm',
    './LessonEditor/screens/GradientScreen': 'GradientForm',
    './LessonEditor/screens/PickerScreen': 'PickerForm',
    './LessonEditor/screens/InputScreen': 'InputForm',
    './LessonEditor/forms/TeacherForm': 'TeacherForm',
    './LessonEditor/forms/LinkForm': 'LinkForm',
  }).default;
  let tree;
  const lesson = initialLesson || { subjectId: 'math', index: 0 };
  const editor = () => React.createElement(Component, {
    lesson, onClose: () => closed++, onDelete: () => deleted++,
    onPlaced, onSaved: (...args) => changes.push(args), liveSchedule: onLiveSave ? schedule : undefined, onLiveSave,
  });
  await act(async () => { tree = create(editor()); });
  t.after(async () => act(async () => tree.unmount()));
  const main = () => tree.root.findByType('MainForm');
  const sheet = () => tree.root.findByType('Sheet').props;
  const bar = () => tree.root.findByType('ChangesBar').props;
  return { main, sheet, bar, tree, closeChoices, changes, publish: next => { current = next; if (onLiveSave) tree.update(editor()); },
    state: () => ({ closed, deleted, saved, preventRemove }) };
}

test('the class editor follows the schedule background, including a per-screen override', async t => {
  const global = { theme: ['dark', 'festive'], appearance: { screenBackgrounds: { schedule: { opacity: 0.35 } } } };
  const editor = await mountWideEditor(t, { global });
  assert.deepEqual(editor.tree.root.findByType('StudyBackground').props, { landscape: 'festive', opacity: 0.35, saturation: 1 });
  const hidden = await mountWideEditor(t, { global: {
    ...global, appearance: { screenBackgrounds: { schedule: { source: 'none' } } },
  } });
  assert.equal(hidden.tree.root.findAllByType('StudyBackground').length, 0);
});

test('a wide editor confirms closing unsaved changes and guards deleting until saved or reset', async t => {
  const { main, sheet, bar, tree, closeChoices, state } = await mountWideEditor(t);
  assert.equal(sheet().wideDialog, true);
  assert.equal(main().props.split, true);
  assert.equal(bar().changes, null);
  await act(async () => main().props.onScopeChange('location', 'global'));
  await act(async () => main().props.onScopeChange('location', 'local'));
  assert.equal(main().props.getScopedValue('room', 'location'), '203');
  assert.equal(main().props.getScopedValue('building', 'location'), 'A');
  assert.equal(main().props.instanceData.room, undefined);
  assert.equal(main().props.instanceData.building, undefined);
  assert.equal(main().props.currentSubject.room, '203');
  assert.equal(bar().changes, null);
  assert.ok(tree.root.findAllByType('Text').some(node => (
    typeof node.props.children === 'string' && node.props.children.includes('2 листопада')
      && node.props.children.includes(i18n.t('common.week', 'uk', { week: 1 }))
  )));
  await act(async () => main().props.onEditSubjectColor());
  assert.equal(main().props.currentSubject.name, 'Math');
  assert.equal(main().props.split, false);
  await act(async () => tree.root.findByType('ColorForm').props.onSelect({ color: '#333333' }));
  assert.equal(main().props.currentSubject.color, '#333333');
  await act(async () => sheet().onRequestClose());
  await press(button(tree.root, tr('common.close')));
  await act(async () => main().props.onDelete());
  assert.equal(state().preventRemove[0], true);
  await act(async () => state().preventRemove[1]({ data: { action: { type: 'GO_BACK' } } }));
  assert.equal(closeChoices.length, 3);
  assert.deepEqual(closeChoices[0].options.map(option => option.value), ['save', 'discard']);
  assert.equal(bar().alertCount, 1);
  assert.deepEqual([state().closed, state().deleted, state().saved], [0, 0, undefined]);

  await act(async () => bar().changes.reset());
  assert.equal(main().props.currentSubject.color, '#111111');
  assert.equal(bar().changes, null);
  assert.equal(state().preventRemove[0], false);
  await act(async () => main().props.onEditSubjectColor());
  await act(async () => tree.root.findByType('ColorForm').props.onSelect({ color: '#444444' }));
  await act(async () => bar().changes.save());
  assert.equal(state().saved.subjects[0].color, '#444444');
  assert.equal(state().closed, 1);
});

test('creating a subject under an existing name selects that subject instead of adding a copy', async t => {
  const ui = await mountWideEditor(t, { initialLesson: { subjectId: null, index: null } });
  const picker = () => ui.tree.root.findAllByType('PickerForm').find(node => node.props.options.some(option => option.key === 'math'));
  await act(async () => picker().props.onAdd());
  await act(async () => ui.tree.root.findByType('InputForm').props.onSave('  math '));
  assert.equal(ui.main().props.currentSubject.id, 'math');
  await act(async () => ui.main().props.setActivePicker('subject'));
  await act(async () => picker().props.onAdd('Physics'));
  assert.equal(ui.tree.root.findAllByType('InputForm').length, 0);
  assert.equal(ui.main().props.currentSubject.name, 'Physics');
  assert.notEqual(ui.main().props.currentSubject.id, 'math');
});

const multiSlotSchedule = () => ({
  start_time: '08:30', duration: 45, slotDurations: [45, 45, 45, 45], breaks: [10, 10, 10], repeat: 2,
  subjects: [{ id: 'math', name: 'Math' }, { id: 'physics', name: 'Physics' }],
  schedule: [{ week1: [], week2: [] }],
});

const liveSource = editPermissions => ({
  ...multiSlotSchedule(), id: 'following', liveCode: 'shared', version: 3, sourceVersion: 10,
  editAccess: 'editor', editPermissions, starting_week: '2026-11-02',
  schedule: [{ week1: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1, room: '102' }], week2: [] }],
});

test('the normal editor adds a live subject, teacher and multiple slots in the chosen weeks without writing a local draft', async t => {
  const source = liveSource(['addClass']);
  const calls = [];
  const ui = await mountWideEditor(t, { sourceSchedule: source, initialLesson: { index: null, slotNumber: 2 },
    onLiveSave: (...args) => calls.push(args) });
  const picker = ui.tree.root.findByType('PickerForm').props;
  assert.equal(picker.onEdit, undefined);
  await act(async () => picker.onAdd('Astronomy'));
  assert.deepEqual(ui.main().props.liveAccess, { details: true, time: true, subject: true, catalog: false, slots: false });
  await act(async () => ui.main().props.onPickColor('#112233'));
  await act(async () => ui.main().props.setActivePicker('teacher', 0));
  const teacher = ui.tree.root.findByType('TeacherForm').props;
  assert.equal(teacher.allowContacts, false);
  assert.equal(teacher.onDelete, null);
  await act(async () => teacher.onSaveLocal({ id: teacher.teacherId, name: 'Alice', phone: '123', contacts: [] }));
  await act(async () => ui.main().props.onRecurrenceChange({ mode: 'selected', weeks: [2] }));
  await act(async () => ui.main().props.onMultipleSlotsChange(true));
  await act(async () => ui.main().props.onSlotChange(3));
  assert.equal(ui.bar().saveLabel, tr('schedule.live_edit.add'));
  await act(async () => ui.bar().changes.save());
  assert.equal(calls.length, 1);
  const [[snapshot, { edit, ...operation }]] = calls;
  assert.equal(snapshot, source);
  assert.deepEqual(operation, { action: 'addClass', dayIndex: 0, week: 1 });
  assert.deepEqual(edit.selection, { mode: 'selected', weeks: [2] });
  assert.deepEqual(edit.slotNumbers, [2, 3]);
  assert.equal(edit.catalog.subjects.length, 1);
  const [subject] = edit.catalog.subjects;
  assert.equal(subject.name, 'Astronomy');
  assert.equal(subject.color, '#112233');
  assert.deepEqual(subject.teachers, [teacher.teacherId]);
  assert.deepEqual(edit.catalog.teachers, [{ id: teacher.teacherId, name: 'Alice', icon: 'user', color: '#6366F1' }]);
  assert.deepEqual(edit.lesson, { subjectId: subject.id, timeMode: 'slot', slotNumber: 2 });
  assert.equal(edit.timing, undefined);
  assert.equal(ui.state().saved, undefined);
  assert.equal(ui.state().closed, 1);
});

test('editing live subject appearance sends only the public changed record and no class rewrite', async t => {
  const source = liveSource(['updateClass']);
  Object.assign(source.subjects[0], { reminder: { enabled: true }, note: 'private', links: ['link'] });
  const calls = [];
  const ui = await mountWideEditor(t, { sourceSchedule: source, onLiveSave: (_, op) => calls.push(op) });
  assert.equal(ui.main().props.liveAccess.time, false);
  assert.equal(ui.main().props.onDelete, undefined);
  assert.equal(ui.bar().saveLabel, tr('schedule.live_edit.save'));
  await act(async () => ui.main().props.onPickColor('#112233'));
  await act(async () => ui.bar().changes.save());
  assert.equal(calls.length, 1);
  assert.equal(calls[0].action, 'updateClass');
  assert.equal(calls[0].index, 0);
  assert.deepEqual(Object.keys(calls[0].edit), ['catalog']);
  assert.deepEqual(calls[0].edit.catalog, { subjects: [{ id: 'math', name: 'Math', color: '#112233', typeColor: 'color' }] });
});

test('time-only live edits preserve shared details and target a one-time date with its original index', async t => {
  const source = liveSource(['changeTime']);
  source.dateLessons = [{ date: '2026-11-02', lessons: [null, {
    subjectId: 'physics', timeMode: 'slot', slotNumber: 3, room: '303', notes: 'private', links: ['link'], attachments: ['file'],
  }] }];
  const calls = [];
  const ui = await mountWideEditor(t, { sourceSchedule: source, initialLesson: { index: 1, subjectId: 'physics' },
    onLiveSave: (_, op) => calls.push(op) });
  const main = ui.main().props;
  assert.equal(main.liveAccess.details, false);
  assert.equal(main.liveAccess.slots, false);
  assert.equal(main.onMultipleSlotsChange, undefined);
  assert.equal(main.scheduleRepeat, 1);
  assert.deepEqual(main.instanceData, { timeMode: 'slot', slotNumber: 3, room: '303' });
  await act(async () => main.onSlotChange(1));
  await act(async () => ui.bar().changes.save());
  assert.equal(calls.length, 1);
  const [{ edit, ...operation }] = calls;
  assert.deepEqual(operation, { action: 'updateClass', dayIndex: 0, week: 1, index: 1, date: '2026-11-02' });
  assert.deepEqual(edit.lesson, { subjectId: 'physics', timeMode: 'slot', slotNumber: 1, room: '303' });
  assert.deepEqual(edit.selection, { mode: 'selected', weeks: [1] });
  assert.equal(edit.editScope, 'week');
  assert.ok(edit.unchangedFields.includes('room'));
  assert.equal(edit.catalog, undefined);
});

test('live saves block duplicate submissions, retain drafts for retry and stop after revocation', async t => {
  const source = liveSource(['updateClass']);
  const errors = [], calls = [];
  let rejectSave;
  const ui = await mountWideEditor(t, { sourceSchedule: source, onAlert: item => errors.push(item),
    onLiveSave: (_, op) => new Promise((_, reject) => { calls.push(op); rejectSave = reject; }) });
  await act(async () => ui.main().props.onScopedFieldChange('room', 'location', '205'));
  const { save } = ui.bar().changes;
  await act(async () => { save(); save(); });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].edit.lesson.room, '205');
  assert.equal(ui.tree.root.findAllByType('MainForm').length, 0);
  await act(async () => rejectSave(new Error('network')));
  assert.equal(errors[0].message, tr('schedule.live_edit.failed'));
  assert.equal(ui.main().props.instanceData.room, '205');
  await act(async () => { ui.bar().changes.save(); });
  assert.deepEqual(calls[1], calls[0]);
  await act(async () => rejectSave(new Error('network')));
  await act(async () => ui.publish({ ...source, editAccess: 'viewer' }));
  assert.ok(ui.tree.root.findAllByType('Text').some(text => text.props.children === tr('schedule.live_edit.access_changed')));
  assert.equal(ui.tree.root.findAllByType('MainForm').length, 0);
  await act(async () => save());
  assert.equal(calls.length, 2);
  assert.equal(ui.state().saved, undefined);
});

test('live changes to slot timing use the shared timing editor and block further saves after a stale response', async t => {
  const source = liveSource(['changeTime']);
  const calls = [];
  const ui = await mountWideEditor(t, { sourceSchedule: source, onLiveSave: (_, op) => {
    calls.push(op); throw new Error('stale_version');
  } });
  await act(async () => ui.main().props.onEditSlot(1));
  const editor = ui.tree.root.findByType('TimingEditor').props;
  const timing = load('src/utils/scheduleTime.js').createScheduleTimingDraft(source);
  timing.start_time = '08:10';
  await act(async () => editor.onChange(timing));
  await press(button(ui.tree.root, tr('common.done')));
  await act(async () => ui.bar().changes.save());
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].edit, { timing });
  assert.ok(ui.tree.root.findAllByType('Text').some(text => text.props.children === tr('schedule.live_edit.stale_version')));
  assert.equal(ui.tree.root.findAllByType('MainForm').length, 0);
  assert.equal(ui.state().closed, 0);
});

test('confirming an edit after sync cannot erase a new subject or overwrite a replacement class', async t => {
  const source = { ...multiSlotSchedule(), id: 'first' };
  source.schedule[0] = { week1: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }], week2: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }] };
  let confirm;
  const errors = [];
  const ui = await mountWideEditor(t, { sourceSchedule: source, onAlert: item => errors.push(item),
    answers: [new Promise(resolve => { confirm = resolve; }), 'week', 'series', 'week'] });
  await act(async () => ui.main().props.onScopedFieldChange('room', 'location', '305'));
  const added = { ...source, subjects: [...source.subjects, { id: 'new', name: 'Art' }] };
  await act(async () => {
    const saving = ui.bar().changes.save();
    ui.publish(added);
    confirm('series');
    await saving;
  });
  assert.equal(ui.state().saved, added);
  const replaced = structuredClone(source);
  replaced.schedule[0].week1[0].subjectId = 'physics';
  for (const current of [replaced, { ...source, id: 'another' }]) {
    ui.publish(current);
    await act(async () => ui.bar().changes.save());
    assert.equal(ui.state().saved, current);
  }
  assert.equal(ui.state().closed, 0);
  assert.deepEqual(ui.changes, []);
  assert.deepEqual(errors.map(item => item.message), Array(3).fill(tr('schedule.scope.changed')));
  ui.publish({ ...structuredClone(source), version: 6 });
  await act(async () => ui.bar().changes.save());
  assert.equal(ui.state().closed, 1);
  assert.equal(ui.changes.length, 1);
  assert.equal(ui.state().saved.schedule[0].week1[0].room, '305');
  assert.equal(ui.state().saved.version, 6);
});

for (const scope of ['week', 'series']) {
test(`an inherited room edits ${scope === 'week' ? 'only the current week' : 'every series week'} when chosen on save`, async t => {
  const source = multiSlotSchedule();
  source.subjects[0].room = '203';
  source.schedule[0] = { week1: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }], week2: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }] };
  const ui = await mountWideEditor(t, { sourceSchedule: source, answers: [scope] });
  assert.equal(ui.main().props.isEditing, true);
  assert.equal(ui.main().props.scopes.location, 'local');
  assert.equal(ui.main().props.getScopedValue('room', 'location'), '203');
  await act(async () => ui.main().props.onScopedFieldChange('room', 'location', '305'));
  assert.equal(ui.bar().summary, '', 'the week is not decided before saving');
  await act(async () => ui.bar().changes.save());
  assert.equal(ui.closeChoices.length, 1);
  assert.equal(ui.closeChoices[0].title, tr('schedule.scope.save_title'));
  assert.deepEqual(ui.closeChoices[0].options.map(option => [option.value, option.label]), [
    ['week', i18n.t('schedule.scope.week', 'uk', { week: 1 })],
    ['series', i18n.t('schedule.scope.series', 'uk', { weeks: '1, 2' })],
  ]);
  const saved = ui.state().saved;
  assert.equal(saved.subjects[0].room, '203', 'the subject default stays shared and unchanged');
  assert.equal(saved.schedule[0].week1[0].room, '305');
  assert.equal(saved.schedule[0].week2[0].room, scope === 'series' ? '305' : undefined);
});
}

test('an attachment selected for a class must still exist when the editor saves', async t => {
  const global = { fileLibrary: [{ id: 'notes', name: 'notes.pdf' }] };
  const ui = await mountWideEditor(t, { global });
  await act(async () => ui.main().props.onAttachmentsChange([{ id: 'ref', fileId: 'notes' }]));
  global.fileLibrary = [];
  await act(async () => ui.bar().changes.save());
  assert.equal(ui.state().closed, 0);
  assert.equal(ui.state().saved, undefined);
  assert.equal(ui.main().props.attachmentUploadState.error, tr('attachments.errors.library_changed'));
  global.fileLibrary = [{ id: 'notes', name: 'notes.pdf' }];
  await act(async () => ui.bar().changes.save());
  assert.equal(ui.state().closed, 1);
});

for (const action of ['undo', 'redo']) {
  test(`editor ${action} cannot bring back an attachment removed from the library`, async t => {
    const useLessonChanges = load('src/pages/Schedule/useLessonChanges.js').default;
    const file = { id: 'notes', name: 'notes.pdf', storageMode: 'local', cacheKey: 'local-copy' };
    const global = { fileLibrary: [file, { id: 'other' }] };
    const ref = { id: 'ref', fileId: file.id };
    let schedule = { ...multiSlotSchedule(), id: 'first' };
    schedule.schedule[0].week1 = [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1,
      ...(action === 'undo' && { attachments: [ref] }) }];
    let history, tree;
    const Probe = () => {
      history = useLessonChanges(schedule, update => { schedule = update(schedule); }, undefined, {
        fileLibrary: global.fileLibrary, getDraftData: () => ({ global }),
      });
      return null;
    };
    const render = () => act(async () => tree.update(React.createElement(Probe)));
    await act(async () => { tree = create(React.createElement(Probe)); });
    t.after(async () => act(async () => tree.unmount()));
    const ui = await mountWideEditor(t, { sourceSchedule: schedule, global });
    await act(async () => ui.main().props.onAttachmentsChange(action === 'undo' ? [] : [ref]));
    await act(async () => ui.bar().changes.save());
    assert.equal(ui.changes.length, 1);
    await act(async () => history.record(...ui.changes[0]));
    schedule = ui.changes[0][1].after;
    await render();
    if (action === 'redo') await act(async () => assert.equal(history.undo(), true));
    assert.deepEqual(schedule.schedule[0].week1[0].attachments || [], []);
    const enabled = () => action === 'undo' ? history.canUndo : history.canRedo;
    global.fileLibrary = [file];
    await render();
    assert.equal(enabled(), true, 'deleting another file must not block history');
    const staleAction = history[action];
    const current = schedule;
    global.fileLibrary = [];
    await act(async () => assert.equal(staleAction(), false));
    await render();
    assert.equal(enabled(), false);
    assert.equal(schedule, current);
  });
}

test('a class with a legacy local file can be edited without uploading the file', async t => {
  const source = multiSlotSchedule();
  const file = { id: 'notes', name: 'notes.pdf', storageMode: 'local', cacheKey: 'local-copy' };
  source.schedule[0].week1 = [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1, attachments: [file] }];
  const ui = await mountWideEditor(t, { sourceSchedule: source });
  await act(async () => ui.main().props.onScopedFieldChange('room', 'location', '305'));
  await act(async () => ui.bar().changes.save());
  assert.equal(ui.state().closed, 1);
  const saved = ui.state().saved.schedule[0].week1[0];
  assert.equal(saved.room, '305');
  assert.deepEqual(saved.attachments, [file]);
});

test('editing only the subject saves without asking for weeks and keeps the series whole', async t => {
  const source = multiSlotSchedule();
  source.schedule[0] = { week1: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }], week2: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }] };
  const ui = await mountWideEditor(t, { sourceSchedule: source });
  await act(async () => ui.main().props.onEditSubjectColor());
  await act(async () => ui.tree.root.findByType('ColorForm').props.onSelect({ color: '#333333' }));
  await act(async () => ui.bar().changes.save());
  assert.equal(ui.closeChoices.length, 0);
  assert.equal(ui.state().saved.subjects[0].color, '#333333');
  assert.deepEqual(ui.state().saved.schedule, source.schedule);
  assert.equal(ui.state().closed, 1);
});

test('the editor toggles several slots and saves a separate class in each selected week', async t => {
  const source = multiSlotSchedule();
  const before = JSON.stringify(source);
  const ui = await mountWideEditor(t, { sourceSchedule: source, initialLesson: { subjectId: 'math', index: null } });
  await act(async () => ui.main().props.onMultipleSlotsChange(true));
  await act(async () => ui.main().props.onSlotChange(3));
  assert.deepEqual(ui.main().props.selectedSlotNumbers, [1, 3]);
  await act(async () => ui.main().props.onSlotChange(1));
  await act(async () => ui.main().props.onSlotChange(2));
  assert.deepEqual(ui.main().props.selectedSlotNumbers, [3, 2]);
  await act(async () => ui.bar().changes.save());
  for (const week of ['week1', 'week2']) {
    assert.deepEqual(ui.state().saved.schedule[0][week].map(item => item.slotNumber), [2, 3]);
  }
  assert.equal(ui.state().closed, 1);
  assert.equal(JSON.stringify(source), before);
});

test('a slot is picked like a radio choice until several slots are asked for, and turning that off keeps the first', async t => {
  const ui = await mountWideEditor(t, { sourceSchedule: multiSlotSchedule(), initialLesson: { subjectId: 'math', index: null } });
  assert.equal(ui.main().props.multipleSlots, false);
  await act(async () => ui.main().props.onSlotChange(3));
  assert.deepEqual(ui.main().props.selectedSlotNumbers, [3], 'a second slot replaces the first');
  await act(async () => ui.main().props.onSlotChange(3));
  assert.deepEqual(ui.main().props.selectedSlotNumbers, [3], 'the chosen slot stays chosen');
  await act(async () => ui.main().props.onMultipleSlotsChange(true));
  await act(async () => ui.main().props.onSlotChange(1));
  assert.deepEqual(ui.main().props.selectedSlotNumbers, [3, 1]);
  await act(async () => ui.main().props.onMultipleSlotsChange(false));
  assert.deepEqual(ui.main().props.selectedSlotNumbers, [3]);
});

test('slots in a row can hold one long class, saved once from the first start to the last end', async t => {
  const source = multiSlotSchedule();
  source.schedule[0].week1 = [{ subjectId: 'physics', timeMode: 'custom', startTime: '10:30', endTime: '11:00' }];
  const ui = await mountWideEditor(t, { sourceSchedule: source, initialLesson: { subjectId: 'math', index: null }, answers: [false, true] });
  await act(async () => ui.main().props.onMultipleSlotsChange(true));
  await act(async () => ui.main().props.onSlotChange(4));
  assert.equal(ui.main().props.slotRun, null, 'slots with a gap stay separate classes');
  await act(async () => ui.main().props.onSlotChange(4));
  await act(async () => ui.main().props.onSlotChange(2));
  assert.deepEqual(ui.main().props.slotRun, { start: '08:30', end: '10:10' });
  await act(async () => ui.main().props.onSlotChange(3));
  await act(async () => ui.main().props.onConflictResolution('overlap'));
  assert.deepEqual(ui.main().props.slotRun, { start: '08:30', end: '11:05' });
  await act(async () => ui.main().props.onOneClassChange(true));
  await act(async () => ui.bar().changes.save());
  assert.equal(ui.closeChoices[0].message, `Physics\n\n${tr('schedule.lesson_editor.custom_time_conflict')}`);
  assert.equal(ui.state().saved, undefined, 'nothing is saved until the shared time is accepted');
  await act(async () => ui.bar().changes.save());
  const timing = lesson => [lesson.subjectId, lesson.timeMode, lesson.startTime, lesson.endTime, lesson.slotNumber];
  assert.deepEqual(ui.state().saved.schedule[0].week1.map(timing), [
    ['math', 'custom', '08:30', '11:05', undefined], ['physics', 'custom', '10:30', '11:00', undefined],
  ]);
  assert.deepEqual(ui.state().saved.schedule[0].week2.map(timing), [['math', 'custom', '08:30', '11:05', undefined]]);
});

test('a class put in a taken slot stands beside the one there, and editing either of them later asks nothing', async t => {
  const source = multiSlotSchedule();
  source.repeat = 1;
  source.schedule[0] = { week1: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }] };
  const added = await mountWideEditor(t, { sourceSchedule: source, initialLesson: { subjectId: 'physics', index: null, slotNumber: 1, beside: true } });
  assert.deepEqual(added.main().props.selectedSlotNumbers, [1], 'the taken slot is kept');
  await act(async () => added.main().props.onScopedFieldChange('room', 'location', '101'));
  await act(async () => added.bar().changes.save());
  assert.equal(added.closeChoices.length, 0, 'the time was agreed when the class was asked for');
  const shared = added.state().saved;
  assert.deepEqual(shared.schedule[0].week1.map(item => [item.subjectId, item.slotNumber]).sort(), [['math', 1], ['physics', 1]]);

  const index = shared.schedule[0].week1.findIndex(item => item.subjectId === 'math');
  const edited = await mountWideEditor(t, { sourceSchedule: shared, initialLesson: { subjectId: 'math', index } });
  await act(async () => edited.main().props.onScopedFieldChange('room', 'location', '305'));
  await act(async () => edited.bar().changes.save());
  assert.equal(edited.closeChoices.length, 0);
  assert.deepEqual(edited.state().saved.schedule[0].week1.map(item => [item.subjectId, item.slotNumber]).sort(), [['math', 1], ['physics', 1]], 'both classes are still there');
});

test('asking to add beside a class never bypasses the limit for slots or custom times', async t => {
  const source = multiSlotSchedule();
  source.schedule[0].week1 = Array.from({ length: 3 }, () => ({ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }));
  for (const timing of [{ slotNumber: 1 }, { customTime: { start: '09:10', end: '10:00' } }]) {
    const alerts = [];
    const ui = await mountWideEditor(t, { sourceSchedule: source, onAlert: options => alerts.push(options),
      initialLesson: { subjectId: 'physics', index: null, beside: true, ...timing } });
    await act(async () => ui.main().props.onScopedFieldChange('room', 'location', '101'));
    await act(async () => ui.bar().changes.save());
    assert.equal(ui.state().saved, undefined);
    assert.equal(ui.state().closed, 0);
    if (timing.slotNumber) assert.equal(ui.main().props.slotConflict.timeFull, true);
    else assert.equal(alerts[0].message, i18n.t('schedule.scope.time_full', 'uk', { count: 3 }));
  }
});

test('the answer about an occupied slot holds when saving, and only a class with a place of its own may trade it', async t => {
  const source = multiSlotSchedule();
  source.repeat = 1;
  source.schedule[0] = { week1: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }, { subjectId: 'physics', timeMode: 'slot', slotNumber: 3 }] };
  const added = await mountWideEditor(t, { sourceSchedule: source, initialLesson: { subjectId: 'physics', index: null } });
  assert.deepEqual(added.main().props.selectedSlotNumbers, [2]);
  await act(async () => added.main().props.onSlotChange(1));
  assert.equal(added.main().props.slotConflict.canSwap, false, 'a new class has nothing to trade');
  await act(async () => added.main().props.onConflictResolution('overlap'));
  await act(async () => added.bar().changes.save());
  assert.equal(added.main().props.slotConflict, null, 'the slot is not asked about again');
  assert.deepEqual(added.state().saved.schedule[0].week1.map(item => item.slotNumber), [1, 1, 3]);

  const edited = await mountWideEditor(t, { sourceSchedule: source, initialLesson: { subjectId: 'physics', index: 1 } });
  await act(async () => edited.main().props.onSlotChange(1));
  assert.equal(edited.main().props.slotConflict.canSwap, true);
  await act(async () => edited.main().props.onConflictResolution('swap'));
  await act(async () => edited.bar().changes.save());
  assert.deepEqual(edited.state().saved.schedule[0].week1.map(item => [item.subjectId, item.slotNumber]), [['physics', 1], ['math', 3]]);
});

test('several slots in a row offer one class for the whole time and show its length', async t => {
  const changes = [];
  const props = extra => mainProps({
    selectedSlotNumbers: [1, 2], multipleSlots: true, onMultipleSlotsChange() {}, slotRun: { start: '08:30', end: '11:20' },
    timeSlots: [1, 2].map(number => ({ number, start: '08:30', end: '09:50' })), onOneClassChange: value => changes.push(value), ...extra,
  });
  const row = async extra => {
    const root = await render(t, 'screens/MainScreen.jsx', props(extra));
    await press(timeButton(root));
    return root.findAll(node => node.props.label === tr('schedule.lesson_editor.one_class') && node.props.onPress)[0];
  };
  const off = await row();
  assert.equal(off.props['aria-checked'], false);
  assert.equal(off.props.desc, undefined);
  await act(async () => off.props.onPress());
  assert.deepEqual(changes, [true]);
  assert.ok((await row({ oneClass: true })).props.desc.startsWith('08:30 – 11:20 · '));
  assert.equal(await row({ slotRun: null }), undefined, 'slots with a gap offer nothing');
});

test('a new class keeps the chosen weekday after moving west with the editor open', async t => {
  const { setTestTimeZone } = require('./testTimeZone.cjs');
  setTestTimeZone(t, 'America/New_York');
  const source = {
    start_time: '09:00', duration: 45, slotDurations: [45, 45], breaks: [10], repeat: 1, subjects: [{ id: 'math', name: 'Math' }],
    schedule: Array.from({ length: 7 }, () => ({ week1: [] })),
  };
  let placed;
  const ui = await mountWideEditor(t, { sourceSchedule: source, initialLesson: { subjectId: 'math', index: null }, realDays: true,
    onPlaced: date => { placed = date; } });
  await act(async () => ui.main().props.onDayChange(new Date(2026, 10, 4)));
  assert.equal(ui.main().props.placementDate.getDay(), 3);
  process.env.TZ = 'America/Los_Angeles';
  await act(async () => ui.main().props.onSlotChange(2));
  assert.deepEqual(ui.main().props.placementDate, new Date(2026, 10, 4));
  const save = ui.bar().changes.save;
  process.env.TZ = 'Pacific/Honolulu';
  await act(async () => save());
  assert.deepEqual(ui.state().saved.schedule[2].week1.map(item => item.slotNumber), [2]);
  assert.deepEqual(ui.state().saved.schedule[1].week1, []);
  assert.deepEqual(placed, new Date(2026, 10, 4));
});

test('a new class can be placed on another day of the week, which brings that day’s first free slot', async t => {
  const source = {
    start_time: '09:00', duration: 45, slotDurations: [45, 45], breaks: [10], repeat: 1, subjects: [{ id: 'math', name: 'Math' }],
    schedule: [{ week1: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }] }, { week1: [] }, { week1: [] }],
  };
  const ui = await mountWideEditor(t, { sourceSchedule: source, initialLesson: { subjectId: 'math', index: null }, realDays: true });
  assert.deepEqual(ui.main().props.selectedSlotNumbers, [2], 'Monday has its first slot taken');
  await act(async () => ui.main().props.onDayChange(new Date(2026, 10, 4)));
  assert.equal(ui.main().props.placementDate.getDay(), 3);
  assert.deepEqual(ui.main().props.selectedSlotNumbers, [1], 'a free Wednesday starts at the first slot');
  await act(async () => ui.bar().changes.save());
  assert.deepEqual(ui.state().saved.schedule[2].week1.map(item => item.slotNumber), [1]);
  assert.deepEqual(ui.state().saved.schedule[0].week1.map(item => item.slotNumber), [1], 'Monday keeps only its class');
});

test('switching time modes preserves multiple choices and reset restores the original slot', async t => {
  const ui = await mountWideEditor(t, { sourceSchedule: multiSlotSchedule(), initialLesson: { subjectId: 'math', index: null } });
  await act(async () => ui.main().props.onMultipleSlotsChange(true));
  await act(async () => ui.main().props.onSlotChange(3));
  await act(async () => ui.main().props.onTimeModeChange('custom'));
  await act(async () => ui.main().props.onTimeModeChange('slot'));
  assert.deepEqual(ui.main().props.selectedSlotNumbers, [1, 3]);
  await act(async () => ui.bar().changes.reset());
  assert.deepEqual(ui.main().props.selectedSlotNumbers, [1]);
  assert.equal(ui.bar().changes, null);
});

test('occupied slots keep other selections on cancel and need explicit replacement before saving', async t => {
  const source = multiSlotSchedule();
  source.schedule[0].week2 = [{ subjectId: 'physics', timeMode: 'slot', slotNumber: 2 }];
  const ui = await mountWideEditor(t, { sourceSchedule: source, initialLesson: { subjectId: 'math', index: null } });
  await act(async () => ui.main().props.onMultipleSlotsChange(true));
  await act(async () => ui.main().props.onSlotChange(2));
  assert.deepEqual(ui.main().props.selectedSlotNumbers, [1]);
  assert.equal(ui.main().props.slotConflict.canSwap, false);
  await act(async () => ui.main().props.onConflictResolution('cancel'));
  assert.deepEqual(ui.main().props.selectedSlotNumbers, [1]);
  await act(async () => ui.main().props.onSlotChange(2));
  await act(async () => ui.main().props.onConflictResolution('replace'));
  assert.deepEqual(ui.main().props.selectedSlotNumbers, [1, 2]);
  await act(async () => ui.bar().changes.save());
  assert.ok(ui.state().saved.schedule[0].week2.every(item => item.subjectId === 'math'));
  assert.deepEqual(ui.state().saved.schedule[0].week2.map(item => item.slotNumber), [1, 2]);
});

test('slot choices are radios for one slot and independent checkboxes for several, and keep the time edit action', async t => {
  const single = await render(t, 'screens/MainScreen.jsx', mainProps({
    selectedSlotNumbers: [1], timeSlots: [1, 2].map(number => ({ number, start: '08:30', end: '09:15' })),
  }));
  await press(timeButton(single));
  const radios = single.findAllByType('Button').filter(node => node.props.accessibilityRole === 'radio' && node.props.accessibilityLabel.includes('08:30'));
  assert.deepEqual(radios.map(node => node.props['aria-checked']), [true, false]);

  const selections = [], edits = [];
  const root = await render(t, 'screens/MainScreen.jsx', mainProps({
    selectedSlotNumbers: [1, 3], multipleSlots: true,
    timeSlots: [1, 2, 3].map(number => ({ number, start: '08:30', end: '09:15' })),
    onSlotChange: number => selections.push(number), onEditSlot: number => edits.push(number),
  }));
  await press(timeButton(root));
  const choices = root.findAllByType('Button').filter(node => node.props.accessibilityRole === 'checkbox');
  assert.deepEqual(choices.map(node => node.props['aria-checked']), [true, false, true]);
  await press(choices[1]);
  assert.deepEqual(selections, [2]);
  await press(button(root, i18n.t('schedule.lesson_editor.slot_edit', 'uk', { number: 2 })));
  assert.deepEqual(edits, [2]);
  assert.deepEqual(selections, [2], 'the pencil does not toggle its slot');
});

test('picker searches labels and hints; editing, resetting and removing do not select another item', async t => {
  const saves = [], edits = []; let resets = 0;
  const root = await render(t, 'screens/PickerScreen.jsx', { options: [{ key: 'a', label: 'Алгебра', hint: 'Кімната 25' }, { key: 'b', label: 'Фізика' }, { key: 'none', label: 'None' }], onSave: x => saves.push(x), onEdit: x => edits.push(x), onReset: () => resets++ });
  await act(async () => root.findByType('Input').props.onChangeText('25'));
  assert.equal(root.findAllByType('Button').filter(node => node.props.accessibilityRole === 'radio').length, 1);
  await press(button(root, tr('common.edit') + ': Алгебра'));
  assert.deepEqual(edits, ['a']); assert.deepEqual(saves, []);
  await press(button(root, tr('schedule.lesson_editor.restore_subject')));
  assert.equal(resets, 1);
  await press(button(root, 'Алгебра'));
  await press(button(root, tr('schedule.lesson_editor.delete_slot')));
  assert.deepEqual(saves, ['a', 'none']);
});

test('multi-picker retains hidden selections, blocks duplicates and commits only on Done', async t => {
  const saves = [], edits = [], additions = [];
  const root = await render(t, 'screens/PickerScreen.jsx', {
    options: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }, { key: 'c', label: 'C' }],
    selectedValues: ['a'], alreadySelected: ['c'], multiSelect: true, onSave: x => saves.push(x),
    onEdit: (...args) => edits.push(args), onAdd: (...args) => additions.push(args),
  });
  await act(async () => root.findByType('Input').props.onChangeText('B'));
  await press(button(root, 'B'));
  await press(button(root, tr('common.edit') + ': B'));
  await press(button(root, tr('schedule.picker_screen.add_new')));
  assert.deepEqual(edits, [['b', ['a', 'b']]]);
  assert.deepEqual(additions, [[undefined, ['a', 'b']]]);
  assert.deepEqual(saves, []);
  await act(async () => root.findByType('Input').props.onChangeText(''));
  assert.equal(button(root, 'C').props.disabled, true);
  await press(button(root, 'C'));
  await press(button(root, tr('common.done')));
  assert.deepEqual(saves, [['a', 'b']]);
});

test('input commits current text, supports clear/reset/delete and keeps save outside the scroll area', async t => {
  const saves = [], dirty = []; let resets = 0, deletes = 0;
  const root = await render(t, 'screens/InputScreen.jsx', { title: 'Аудиторія', initialValue: '201', onSave: x => saves.push(x), onReset: () => resets++, onDelete: () => deletes++, onDirtyChange: value => dirty.push(value) });
  assert.equal(dirty.at(-1), false);
  await act(async () => root.findByType('Input').props.onChangeText('305'));
  assert.equal(dirty.at(-1), true);
  await press(button(root, tr('common.save')));
  assert.deepEqual(saves, ['305']);
  assert.equal(button(root.findByType('Scroll'), tr('common.save')), undefined);
  await press(button(root, tr('common.clear')));
  assert.equal(root.findByType('Input').props.value, '');
  await act(async () => root.findByType('Input').props.onChangeText('201'));
  assert.equal(dirty.at(-1), false);
  await press(button(root, tr('schedule.lesson_editor.restore_subject')));
  await press(button(root, tr('schedule.lesson_editor.delete_entity')));
  assert.equal(resets, 1); assert.equal(deletes, 1);
});

test('the subject name form rejects whitespace before creating a subject', async t => {
  const saves = [];
  const requiredMessage = tr('schedule.lesson_editor.subject_name_required');
  const root = await render(t, 'screens/InputScreen.jsx', {
    title: tr('common.subject_name'), requiredMessage, onSave: value => saves.push(value),
  });
  const input = () => root.findByType('Input');
  assert.equal(button(root, tr('common.save')).props.disabled, true);
  await press(button(root, tr('common.save')));
  assert.equal(input().props['aria-invalid'], true);
  await act(async () => input().props.onChangeText('   '));
  assert.equal(button(root, tr('common.save')).props.disabled, true);
  await act(async () => input().props.onSubmitEditing());
  assert.deepEqual(saves, []);
  assert.equal(input().props.accessibilityHint, requiredMessage);

  await act(async () => input().props.onChangeText('Math'));
  assert.equal(button(root, tr('common.save')).props.disabled, false);
  assert.equal(input().props['aria-invalid'], undefined);
  await press(button(root, tr('common.save')));
  assert.deepEqual(saves, ['Math']);
});

test('scope control asks in the shared dialog, marks the current choice and keeps it when cancelled', async t => {
  const calls = [];
  const asked = [];
  const answers = [null, 'local', 'global'];
  dialogStub.choose = async options => { asked.push(options); return answers.shift(); };
  t.after(() => { dialogStub.choose = async () => null; });
  const root = await render(t, 'ui/Group.jsx', { title: 'Викладачі', showScopeToggle: true, scope: 'local', onScopeChange: x => calls.push(x), children: React.createElement('Text', {}, 'Teacher') });
  const toggle = root.findByType('Button');
  assert.equal(toggle.props.accessibilityLabel, `Викладачі: ${tr('schedule.lesson_editor.scope_local')}`);
  for (let index = 0; index < 3; index += 1) await press(toggle);
  assert.equal(asked[0].title, 'Викладачі');
  assert.deepEqual(asked[0].options.map(option => [option.value, option.label, option.primary]), [
    ['global', tr('schedule.lesson_editor.scope_global'), false],
    ['local', tr('schedule.lesson_editor.scope_local'), true],
  ]);
  assert.deepEqual(calls, ['global'], 'cancelling or choosing the current scope changes nothing');
});

function mainProps(overrides = {}) {
  return { selectedSubjectId: 'math', currentSubject: { id: 'math', name: 'Math' }, gradients: [], scopes: { type: 'global', location: 'global', people: 'local', materials: 'global', attachments: 'local' }, instanceData: {}, defaultTime: { start: '09:00', end: '10:00' }, recurrenceSelection: { mode: 'selected', weeks: [1] }, scheduleRepeat: 2, currentWeekNumber: 1, getScopedValue: () => 'Value', onScopedFieldChange() {}, getLabel: (_, id) => id, getArrayData: kind => ({ array: kind === 'teachers' ? ['teacher'] : ['link'] }), setActivePicker() {}, onDirectEdit() {}, attachments: [], ...overrides };
}

test('occupied time slots remain pressable and the conflict is decided in the shared dialog, offering swap only when possible', async t => {
  const selected = [], actions = [], asked = [], answers = ['replace', null];
  dialogStub.choose = async options => { asked.push(options); return answers.shift(); };
  t.after(() => { dialogStub.choose = async () => null; });
  const conflict = { slotNumber: 2, canSwap: false, conflicts: [{ lesson: { subjectId: 'math' } }] };
  const root = await render(t, 'screens/MainScreen.jsx', mainProps({
    instanceData: { timeMode: 'slot', slotNumber: 1 }, isEditing: true,
    timeSlots: [{ number: 2, start: '10:00', end: '11:20', occupied: true }],
    onSlotChange: number => selected.push(number),
    slotConflict: conflict,
    onConflictResolution: action => actions.push(action),
  }));
  await press(timeButton(root));
  const occupied = root.findAllByType('Button').find(node => node.props.accessibilityLabel?.includes(tr('schedule.lesson_editor.slot_occupied')));
  assert.ok(occupied);
  assert.notEqual(occupied.props.disabled, true);
  await press(occupied);
  assert.deepEqual(selected, [2]);
  assert.equal(root.findAllByType('Modal').length, 0, 'the conflict no longer draws its own modal');
  assert.equal(asked.length, 1);
  assert.equal(asked[0].title, i18n.t('schedule.lesson_editor.slot_occupied_title', 'uk', { number: 2 }));
  assert.equal(asked[0].message, ['math', tr('schedule.lesson_editor.slot_occupied_hint'), tr('schedule.lesson_editor.slot_swap_unavailable')].join('\n\n'));
  assert.deepEqual(asked[0].options, [
    { label: tr('schedule.lesson_editor.place_beside'), value: 'overlap', primary: true },
    { label: tr('schedule.lesson_editor.slot_replace'), value: 'replace', destructive: true },
  ]);
  assert.equal(asked[0].cancelLabel, tr('schedule.lesson_editor.slot_cancel'));
  assert.deepEqual(actions, ['replace']);

  const swappable = await render(t, 'screens/MainScreen.jsx', mainProps({
    slotConflict: { ...conflict, canSwap: true }, onConflictResolution: action => actions.push(action),
  }));
  assert.ok(swappable);
  assert.deepEqual(asked[1].options.map(option => option.value), ['overlap', 'swap', 'replace']);
  assert.equal(asked[1].message.includes(tr('schedule.lesson_editor.slot_swap_unavailable')), false);
  assert.deepEqual(actions, ['replace', 'cancel'], 'dismissing the dialog keeps the current timing');

  await render(t, 'screens/MainScreen.jsx', mainProps({
    slotConflict: { ...conflict, timeFull: true }, onConflictResolution: action => actions.push(action),
  }));
  assert.deepEqual(asked[2].options, [
    { label: tr('schedule.lesson_editor.slot_replace_all'), value: 'replace', destructive: true },
  ]);
  assert.ok(asked[2].message.includes(i18n.t('schedule.scope.time_full', 'uk', { count: 3 })));
});
test('main editor orders essential details first and preserves direct edit, time reset and attachment events', async t => {
  const edited = [], times = []; const upload = () => {};
  const root = await render(t, 'screens/MainScreen.jsx', mainProps({ instanceData: { timeMode: 'custom', startTime: '09:15' }, onTimeModeChange: mode => times.push(mode), onDirectEdit: (...x) => edited.push(x), onAttachmentUploadStateChange: upload, attachmentUploadState: { uploading: true } }));
  const titles = () => root.findAllByType('Text').filter(x => x.props.accessibilityRole === 'header' && x.props.children).map(x => x.props.children);
  const essentialTitles = ['common.subject', 'schedule.main_screen.time', 'schedule.lesson_editor.repeat_group', 'common.class_type',
    'schedule.main_screen.location', 'schedule.lesson_editor.scope_global', 'schedule.main_screen.people', 'schedule.main_screen.materials', 'attachments.title'].map(tr);
  assert.deepEqual(titles(), essentialTitles);
  assert.equal(root.findAllByType('Attachments').length, 1);
  await press(button(root, tr('common.edit') + ': teacher'));
  await press(button(root, tr('common.edit') + ': link'));
  assert.deepEqual(edited, [['teacher', 'teacher', 0], ['link', 'link', 0]]);
  await press(button(root, tr('common.reset') + ': ' + tr('schedule.main_screen.time')));
  assert.deepEqual(times, ['slot']);
  assert.deepEqual(titles().slice(0, essentialTitles.length), essentialTitles);
  const attachments = root.findByType('Attachments');
  assert.equal(attachments.props.onUploadStateChange, upload);
  assert.equal(attachments.props.disabled, true);
});

test('live class fields follow individual permissions and omit private groups on both editor layouts', async t => {
  const liveAccess = { details: true, subject: true, time: false, slots: false, catalog: true };
  const details = await render(t, 'screens/MainScreen.jsx', mainProps({ liveAccess, isEditing: true }));
  assert.equal(details.findAllByType('Tabs').length, 0);
  assert.equal(details.findAllByType('Attachments').length, 0);
  assert.equal(button(details, tr('common.edit') + ': link'), undefined);
  assert.ok(button(details, tr('common.edit') + ': teacher'));
  const titles = details.findAllByType('Text').filter(node => node.props.accessibilityRole === 'header' && node.props.children);
  assert.deepEqual(titles.map(node => node.props.children), [
    'common.subject', 'common.class_type', 'schedule.main_screen.location', 'schedule.main_screen.people',
  ].map(tr));
  const time = await render(t, 'screens/MainScreen.jsx', mainProps({
    liveAccess: { details: false, subject: false, catalog: false, time: true, slots: false }, split: true, isEditing: true,
    instanceData: { timeMode: 'slot', slotNumber: 1 }, timeSlots: [{ number: 1, start: '09:00', end: '10:00' }],
  }));
  assert.equal(time.findAllByType('Input').length, 0);
  assert.equal(time.findAllByType('Attachments').length, 0);
  assert.equal(button(time, tr('common.edit') + ': teacher'), undefined);
  await press(timeButton(time));
  const radio = time.findAllByType('Button').find(node => node.props.accessibilityRole === 'radio');
  assert.ok(radio);
  assert.equal(radio.props.onLongPress, undefined);
  assert.equal(button(time, tr('schedule.lesson_editor.multiple_slots')), undefined);
});

test('live teacher form keeps the public display fields and never displays or saves contact data', async t => {
  const saved = [];
  const root = await render(t, 'forms/TeacherForm.jsx', { teacherId: 'alice', allowContacts: false,
    localTeacherData: { name: 'Alice', icon: 'user', color: '#123456', shortName: 'A', email: 'private@example.org' },
    onSaveLocal: item => saved.push(item) });
  assert.equal(root.findAllByType('Input').length, 1);
  await press(button(root, tr('common.save')));
  assert.deepEqual(saved, [{ id: 'alice', name: 'Alice', icon: 'user', color: '#123456', shortName: 'A' }]);
});

test('recurrence can select only week two without losing manual mode, keeps a final week, and native time still updates', async t => {
  const recurrence = [], times = [];
  const root = await render(t, 'screens/MainScreen.jsx', mainProps({ onRecurrenceChange: x => recurrence.push(x), onTimeChange: (...x) => times.push(x) }));
  await press(root.findAllByType('Button').find(x => x.props.accessibilityLabel?.startsWith(tr('schedule.lesson_editor.repeat_label'))));
  const weeks = root.findAllByType('Button').filter(x => x.props.accessibilityRole === 'checkbox');
  await press(weeks[0]); assert.deepEqual(recurrence, []);
  await press(weeks[1]); assert.deepEqual(recurrence, [{ mode: 'selected', weeks: [1, 2] }]);
  await press(root.findAllByType('Button').filter(x => x.props.accessibilityRole === 'checkbox')[0]);
  assert.deepEqual(recurrence.at(-1), { mode: 'selected', weeks: [2] });
  assert.deepEqual(root.findAllByType('Button').filter(x => x.props.accessibilityRole === 'checkbox').map(x => x.props['aria-checked']), [false, true]);
  await press(root.findAllByType('Button').filter(x => x.props.accessibilityRole === 'checkbox')[1]);
  assert.equal(recurrence.length, 2, 'the only selected week is retained');
  await act(async () => root.findByType('Tabs').props.onTabPress('custom'));
  await press(button(root, tr('schedule.main_screen.start_time')));
  await act(async () => root.findByType('TimePicker').props.onChange({}, new Date(2026, 8, 26, 11, 35)));
  assert.deepEqual(times, [['startTime', '11:35']]);
});

test('link form rejects unsafe URLs and preserves appearance and identity when saving', async t => {
  const saved = []; let canceled = 0;
  const root = await render(t, 'forms/LinkForm.jsx', { linkId: 'link-1', localLinkData: { name: 'Course', url: 'https://example.com', type: 'website', icon: 'globe', color: '#123456' }, onSaveLocal: x => saved.push(x), onBack: () => canceled++ });
  const input = root.findAllByType('Input').find(x => x.props.accessibilityLabel === tr('schedule.lesson_editor.link_value_label'));
  await act(async () => input.props.onChangeText('javascript:alert(1)'));
  await press(button(root, tr('common.save')));
  assert.equal(saved.length, 0);
  await act(async () => input.props.onChangeText('https://example.org/course'));
  await press(button(root, tr('common.save')));
  assert.equal(saved[0].id, 'link-1'); assert.equal(saved[0].color, '#123456');
  assert.equal(saved[0].url, 'https://example.org/course');
  await press(button(root, tr('common.cancel'))); assert.equal(canceled, 1);
});

test('teacher form retains contacts and appearance when changing a name', async t => {
  const saved = [];
  const root = await render(t, 'forms/TeacherForm.jsx', { teacherId: 'teacher-1', localTeacherData: { name: 'Name', icon: 'user', color: '#123456', contacts: [{ id: 'email-1', type: 'email', value: 'teacher@example.com', label: 'Work', icon: 'email', color: '#654321' }] }, onSaveLocal: x => saved.push(x) });
  await act(async () => root.findAllByType('Input').find(x => x.props.accessibilityLabel === tr('schedule.lesson_editor.teacher_name_label')).props.onChangeText(' New name '));
  await press(button(root, tr('common.save')));
  assert.equal(saved[0].name, 'New name'); assert.equal(saved[0].id, 'teacher-1');
  assert.equal(saved[0].color, '#123456'); assert.equal(saved[0].email, 'teacher@example.com');
  assert.equal(saved[0].contacts[0].id, 'email-1'); assert.equal(saved[0].contacts[0].color, '#654321');
});

test('teacher form requires a non-empty trimmed name before saving', async t => {
  const saved = [];
  const root = await render(t, 'forms/TeacherForm.jsx', {
    teacherId: 'teacher-new',
    localTeacherData: { name: '' },
    onSaveLocal: x => saved.push(x),
  });
  const nameInput = () => root.findAllByType('Input').find(x => x.props.accessibilityLabel === tr('schedule.lesson_editor.teacher_name_label'));
  await press(button(root, tr('common.save')));
  assert.equal(saved.length, 0);
  assert.equal(nameInput().props['aria-invalid'], true);
  assert.ok(root.findAllByType('Text').some(node => node.props.accessibilityRole === 'alert' && node.props.children === tr('schedule.lesson_editor.teacher_name_required')));

  await act(async () => nameInput().props.onChangeText('   '));
  await press(button(root, tr('common.save')));
  assert.equal(saved.length, 0);

  await act(async () => nameInput().props.onChangeText('  Іван Петренко  '));
  assert.equal(nameInput().props['aria-invalid'], undefined);
  await press(button(root, tr('common.save')));
  assert.equal(saved.length, 1);
  assert.equal(saved[0].name, 'Іван Петренко');
});

function editorHandler(name, context) {
  const filename = path.resolve(__dirname, '../src/pages/Schedule/components/LessonEditor.jsx');
  const source = fs.readFileSync(filename, 'utf8');
  let expression;
  babel.traverse(babel.parseSync(source, { filename }), { VariableDeclarator(p) { if (p.node.id.name === name) expression = source.slice(p.node.init.start, p.node.init.end); } });
  assert.ok(expression, name);
  return require('node:vm').runInNewContext('(' + expression + ')', {
    live: false, canEditSlots: true, livePending: { current: false }, liveBlocked: null, ...context,
  });
}

// A save of one class in its slots, with nothing agreed about the classes already there.
const plainSave = { oneClass: false, slotRun: null, isAgreedTime: () => false, getLessonSeriesId: item => item?.recurrence?.id,
  editSource: { current: null } };

test('new lesson starts at subject selection and Back closes without showing an empty editor', () => {
  const initial = editorHandler('getInitialEditorRoute', { generateLocalId: () => 'new' });
  assert.equal(initial(null, { subjects: [{ id: 'math' }] }, null).currentScreen, 'picker');
  assert.equal(initial(null, { subjects: [] }, null).currentScreen, 'input');
  assert.equal(initial(null, { subjects: [{ id: 'math' }] }, 'math').currentScreen, 'main');
  for (const currentScreen of ['picker', 'input']) {
    let closed = 0;
    const back = editorHandler('handleBack', { triggerHaptic() {}, choosingFirstSubject: true, currentScreen, requestClose: () => closed++, goToScreen() { assert.fail('Must close instead of navigating'); } });
    back(); assert.equal(closed, 1);
  }
});

test('the first teacher or link opens creation directly and existing collections remain selectable', () => {
  for (const type of ['teacher', 'link']) {
    for (const items of [[], [{ id: 'existing' }]]) {
      const result = {};
      const open = editorHandler('handleOpenPicker', {
        localData: { subjects: [], teachers: items, links: items },
        setPickerType: x => result.type = x, setInputType() {}, setEditingSlotIndex: x => result.index = x,
        setAttachAfterEdit: x => result.attach = x, setRelatedEditReturnScreen() {}, goToScreen: x => result.screen = x,
        generateLocalId: () => 'new-link',
      });
      open(type, 2);
      assert.deepEqual(result, { type, index: 2, attach: items.length === 0, screen: items.length === 0 ? type === 'teacher' ? 'teacherEditor' : 'linkEditor' : 'picker' });
    }
  }
  assert.equal(editorHandler('getRelatedEditReturnScreen', { relatedEditReturnScreen: 'picker' })(), 'picker');
});

test('numbered slots hide custom fields and switching back selects slot mode', async t => {
  const times = [];
  const root = await render(t, 'screens/MainScreen.jsx', mainProps({ onTimeModeChange: mode => times.push(mode) }));
  assert.equal(button(root, tr('schedule.main_screen.start_time')), undefined);
  await act(async () => root.findByType('Tabs').props.onTabPress('custom'));
  assert.ok(button(root, tr('schedule.main_screen.start_time')));
  await act(async () => root.findByType('Tabs').props.onTabPress('default'));
  assert.equal(button(root, tr('schedule.main_screen.start_time')), undefined);
  assert.deepEqual(times, ['custom', 'slot']);
});

test('new lessons choose period one or the first available period, and editing preserves period three', () => {
  const timing = load('src/utils/scheduleTime.js');
  const context = {
    ...timing, getDayIndex: () => 0, calculateCurrentWeek: () => 1,
    currentDate: new Date(), placementDate: new Date(), getCleanInstanceData: x => x,
    dataSource: { start_time: '08:30', duration: 80, breaks: [10], schedule: [{ week1: [] }] },
    lesson: null, besideRef: { current: false },
  };
  context.timingSchedule = context.dataSource;
  assert.equal(editorHandler('initialTimingData', context)().slotNumber, 1);
  context.dataSource.schedule[0].week1 = [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }];
  assert.equal(editorHandler('initialTimingData', context)().slotNumber, 2);
  context.dataSource.schedule[0].week1 = [{ subjectId: 'math', timeMode: 'slot', slotNumber: 3 }];
  context.lesson = { index: 0 };
  assert.equal(editorHandler('initialTimingData', context)().slotNumber, 3);
});

test('a new class added from a week grid cell takes that cell, or the first free one when it is taken', () => {
  const timing = load('src/utils/scheduleTime.js');
  const context = {
    ...timing, getDayIndex: () => 0, calculateCurrentWeek: () => 1,
    currentDate: new Date(), placementDate: new Date(), getCleanInstanceData: x => x,
    dataSource: { start_time: '08:30', duration: 80, breaks: [10], schedule: [{ week1: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }] }] },
    lesson: { index: null, subjectId: null, slotNumber: 4 }, besideRef: { current: false },
  };
  context.timingSchedule = context.dataSource;
  assert.equal(editorHandler('initialTimingData', context)().slotNumber, 4);
  context.lesson = { index: null, subjectId: null, slotNumber: 1 };
  assert.equal(editorHandler('initialTimingData', context)().slotNumber, 2);
  context.besideRef.current = true;
  assert.equal(editorHandler('initialTimingData', context)().slotNumber, 1, 'a class asked for beside another one keeps the taken slot');
  context.lesson = { index: null, subjectId: null, slotNumber: null, customTime: { start: '09:00', end: '13:00' } };
  assert.deepEqual({ ...editorHandler('initialTimingData', context)() }, { timeMode: 'custom', startTime: '09:00', endTime: '13:00' },
    'a time of its own is kept although a class is already there');
});

test('occupied selection waits for a decision; cancellation retains timing and saving rechecks conflicts', async () => {
  const timing = { timeMode: 'slot', slotNumber: 1 };
  const conflict = { slotNumber: 2, conflicts: [{ week: 1 }], signature: 'occupied', canSwap: true };
  const state = { instanceData: timing, resolution: null, pending: null };
  const context = {
    selectedSlotNumbers: [1], multipleSlots: false,
    getSlotConflict: () => conflict,
    setSlotConflict: value => state.pending = value,
    setConflictResolutions: update => { state.resolution = update({}); },
    selectSlot: number => state.instanceData = { timeMode: 'slot', slotNumber: number },
  };
  editorHandler('handleSlotChange', context)(2);
  assert.equal(state.pending, conflict);
  assert.equal(state.instanceData, timing);
  editorHandler('handleConflictResolution', { ...context, slotConflict: conflict })('cancel');
  assert.equal(state.pending, null);
  assert.equal(state.instanceData, timing);
  assert.equal(state.resolution, null);
  editorHandler('handleConflictResolution', { ...context, slotConflict: conflict })('swap');
  assert.equal(state.instanceData.slotNumber, 2);
  assert.equal(state.resolution[2].action, 'swap');
  let screen;
  await editorHandler('handleSave', {
    ...plainSave, ...context, slotConflict: null, timingDraft: null, instanceData: state.instanceData,
    timeSlots: [{ number: 2 }], storedDefaultTime: { start: '09:00', end: '10:00' }, parseTimeToMinutes: value => Number(value.slice(0, 2)) * 60,
    isEditing: false, editScope: undefined, placementOptions: {}, timingSchedule: {}, applyLessonEdit: () => ({ conflicts: [] }),
    selectedSlotNumbers: [2], conflictResolutions: { 2: { signature: 'stale' } }, setCurrentScreen: value => screen = value,
  })();
  assert.equal(state.pending, conflict);
  assert.equal(screen, 'main');
});


test('saving a custom time over another class asks first and keeps the schedule when the answer is no', async () => {
  const asked = [];
  const previews = [];
  const context = {
    ...plainSave, slotConflict: null, timingDraft: null, instanceData: { timeMode: 'custom', startTime: '09:00', endTime: '10:00' }, isEditing: false, editScope: undefined,
    parseTimeToMinutes: value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3)),
    applyLessonEdit: (_schedule, options) => { previews.push(options); return { conflicts: [{ week: 2, lesson: { subjectId: 'math' } }] }; },
    getLabel: (_type, id) => id, conflictResolutions: {}, normalizeAttachmentDraftList: () => assert.fail('Nothing may be saved'),
    timingSchedule: {}, placementOptions: { selection: { mode: 'selected', weeks: [2] } },
    dialog: { confirm: async (options) => { asked.push(options); return false; } }, t: key => key, lang: 'uk',
  };
  await editorHandler('handleSave', context)();
  assert.equal(previews.length, 1);
  assert.equal(previews[0].preview, true);
  assert.equal(previews[0].selection.weeks[0], 2);
  assert.equal(asked[0].message, 'math\n\nschedule.lesson_editor.custom_time_conflict');
  assert.equal(asked[0].confirmLabel, 'schedule.lesson_editor.place_beside');
});

test('a class keeps a time it already shares without a question, until its time changes', () => {
  const agreed = (extra, timing) => editorHandler('isAgreedTime', {
    isEditing: true, timingDraft: null, besideRef: { current: false }, swapTiming: { timeMode: 'slot', slotNumber: 2 }, ...extra,
  })(timing);
  assert.equal(agreed({}, { timeMode: 'slot', slotNumber: 2 }), true, 'only its room or teacher changed');
  assert.equal(agreed({}, { timeMode: 'slot', slotNumber: 3 }), false);
  assert.equal(agreed({ timingDraft: {} }, { timeMode: 'slot', slotNumber: 2 }), false, 'the slot itself got another time');
  const own = { swapTiming: { timeMode: 'custom', startTime: '09:00', endTime: '13:00' } };
  assert.equal(agreed(own, { timeMode: 'custom', startTime: '09:00', endTime: '13:00' }), true);
  assert.equal(agreed(own, { timeMode: 'custom', startTime: '09:00', endTime: '14:00' }), false);
  assert.equal(agreed({ isEditing: false }, { timeMode: 'slot', slotNumber: 2 }), false, 'a new class was not asked for beside another one');
  assert.equal(agreed({ isEditing: false, besideRef: { current: true } }, { timeMode: 'slot', slotNumber: 2 }), true);
});

test('a new class asked for in a spare slot below the last one gets that slot in a timing draft', () => {
  const timing = load('src/utils/scheduleTime.js');
  const schedule = { start_time: '08:30', duration: 45, slotDurations: [45, 45], breaks: [10], schedule: [{ week1: [] }] };
  const draft = editorHandler('initialTimingDraft', { ...timing, schedule, isEditing: false, lesson: { index: null, slotNumber: 4 } })();
  assert.deepEqual([[...draft.slotDurations], [...draft.breaks]], [[45, 45, 45, 45], [10, 10, 10]]);
  const timingSchedule = { ...schedule, ...draft };
  const initial = editorHandler('initialTimingData', { ...timing, dataSource: schedule, timingSchedule, getDayIndex: () => 0,
    calculateCurrentWeek: () => 1, currentDate: new Date(), placementDate: new Date(), getCleanInstanceData: x => x, lesson: { index: null, slotNumber: 4 }, besideRef: { current: false } });
  assert.deepEqual([initial().timeMode, initial().slotNumber], ['slot', 4]);
  assert.equal(editorHandler('initialTimingDraft', { ...timing, schedule, isEditing: false, lesson: { index: null, slotNumber: 2 } })(), null,
    'a slot the schedule has needs no draft');
});

test('a full day keeps slot mode without silently choosing custom time or occupied period one', () => {
  const timing = load('src/utils/scheduleTime.js');
  const dataSource = { start_time: '08:30', duration: 45, slotDurations: [45, 45, 45, 45], breaks: [10, 10, 10],
    schedule: [{ week1: [1, 2, 3, 4].map(slotNumber => ({ subjectId: 'math', timeMode: 'slot', slotNumber })) }] };
  const initial = editorHandler('initialTimingData', { ...timing, dataSource, timingSchedule: dataSource, getDayIndex: () => 0,
    calculateCurrentWeek: () => 1, currentDate: new Date(), placementDate: new Date(), lesson: null });
  assert.equal(initial().timeMode, 'slot');
  assert.equal(initial().slotNumber, undefined);
  let instance = { timeMode: 'custom', startTime: '14:00', endTime: '15:00' };
  const selectSlot = () => assert.fail('Occupied slots must be selected explicitly');
  editorHandler('handleTimeModeChange', { timingChosenRef: { current: false }, instanceData: instance, selectedSlotNumbers: [], timeSlots: [1, 2, 3, 4].map(number => ({ number, occupied: true })),
    setSlotConflict() {}, setConflictResolutions() {}, selectSlot,
    selectSlots: numbers => { instance = { timeMode: 'slot', ...(numbers.length ? { slotNumber: numbers[0] } : {}) }; } })('slot');
  assert.equal(instance.timeMode, 'slot');
  assert.equal(instance.slotNumber, undefined);
  assert.equal(instance.startTime, undefined);
});

test('switching from custom time chooses the first free slot instead of the first occupied one', () => {
  let selected;
  editorHandler('handleTimeModeChange', { timingChosenRef: { current: false }, instanceData: { timeMode: 'custom' }, selectedSlotNumbers: [],
    timeSlots: [{ number: 1, occupied: true }, { number: 2, occupied: false }],
    setSlotConflict() {}, setConflictResolutions() {}, selectSlots: numbers => selected = numbers[0] })('slot');
  assert.equal(selected, 2);
});

test('a full day offers the next numbered slot with its proposed time and an explicit create action', async t => {
  let additions = 0;
  const root = await render(t, 'screens/MainScreen.jsx', mainProps({ instanceData: { timeMode: 'slot' }, defaultTime: {},
    timeSlots: [1, 2, 3, 4].map(number => ({ number, start: '08:30', end: '09:15', occupied: true })),
    nextSlot: { number: 5, start: '12:10', end: '12:55' }, onAddSlot: () => additions++ }));
  await press(timeButton(root));
  assert.ok(root.findAllByType('Text').some(node => node.props.children === i18n.t('schedule.lesson_editor.slots_full', 'uk', { count: 4 })));
  const add = root.findAllByType('Button').find(node => node.props.accessibilityLabel?.includes(i18n.t('schedule.lesson_editor.slot_add', 'uk', { number: 5 })));
  assert.ok(add.props.accessibilityLabel.includes('12:10 – 12:55'));
  await press(add);
  assert.equal(additions, 1);
  assert.equal(button(root, tr('schedule.main_screen.start_time')), undefined);
});

test('adding a slot stays local until saving, then persists timing and the fifth lesson together', async () => {
  const timing = load('src/utils/scheduleTime.js');
  const { applyLessonRecurrence } = load('src/utils/lessonRecurrence.js');
  const original = { id: 'schedule', repeat: 2, start_time: '08:30', duration: 45, slotDurations: [45, 45, 45, 45], breaks: [10, 10, 10],
    subjects: [{ id: 'math' }], teachers: [], links: [], gradients: [],
    schedule: [{ week1: [1, 2, 3, 4].map(slotNumber => ({ subjectId: 'math', timeMode: 'slot', slotNumber })), week2: [] }] };
  const before = JSON.stringify(original);
  const nextTiming = timing.appendScheduleSlot(original);
  const nextSlot = timing.buildScheduleSlots(nextTiming.start_time, nextTiming.duration, nextTiming.breaks, nextTiming.slotDurations).at(-1);
  let timingDraft, instanceData, saved, closed = 0;
  editorHandler('handleAddSlot', { nextTiming, nextSlot, setTimingDraft: value => timingDraft = value,
    setSlotConflict() {}, selectSlot: slotNumber => instanceData = { timeMode: 'slot', slotNumber } })();
  assert.equal(saved, undefined);
  assert.equal(JSON.stringify(original), before);
  assert.equal(instanceData.slotNumber, 5);
  const timingSchedule = { ...original, ...timingDraft };
  const placementOptions = { dayIndex: 0, weekNumber: 1, lessonIndex: null, selection: { mode: 'all' } };
  await editorHandler('handleSave', { ...timing, ...plainSave, slotConflict: null, instanceData, timingDraft, timingSchedule, schedule: original, placementOptions,
    editSource: { current: { schedule: original } }, onSaved: (before, { after }) => {
      assert.equal(before, original);
      assert.equal(after.schedule[0].week1.length, 5);
    },
    ...load('src/utils/scheduleLessonMove.js'), ...load('src/utils/scheduleDataFingerprint.js'),
    timeSlots: timing.buildScheduleSlots(timingDraft.start_time, timingDraft.duration, timingDraft.breaks, timingDraft.slotDurations),
    storedDefaultTime: nextSlot, getSlotConflict: () => applyLessonRecurrence(timingSchedule, { ...placementOptions, lesson: instanceData, preview: true }),
    selectedSlotNumbers: [5], conflictResolutions: {}, effectiveAttachmentRefs: [], normalizeAttachmentDraftList: x => x,
    ...load('src/utils/scheduleAttachments.js'), getDraftData: () => ({ global: {} }),
    isEditing: false, editScope: undefined, editId: 'test-edit', fileLibrary: [], attachmentUploadState: { uploading: false }, localData: original, selectedSubjectId: 'math', lesson: null,
    getDayIndex: () => 0, calculateCurrentWeek: () => 1, currentDate: new Date(), placementDate: new Date(), dayIndex: 0, currentWeekNumber: 1, dayChosenRef: { current: false },
    scopes: { people: 'global', type: 'global', location: 'global', materials: 'global', attachments: 'global' },
    applyLessonEdit: load('src/utils/lessonRecurrence.js').applyLessonEdit, recurrenceSelection: { mode: 'all' }, initialRecurrenceSelection: { mode: 'selected', weeks: [1] }, swapTiming: {},
    setScheduleDraft: updater => saved = updater(original), removedStoredAttachments: [], setRemovedStoredAttachments() {},
    setAttachmentUploadState() {}, isMinimized: false, triggerHaptic() {}, sheetRef: { current: { close: () => closed++ } } })();
  assert.equal(saved.slotDurations.length, 5);
  assert.deepEqual(saved.breaks, [10, 10, 10, 10]);
  assert.deepEqual(saved.schedule[0].week1.map(item => item.slotNumber), [1, 2, 3, 4, 5]);
  assert.equal(saved.schedule[0].week2[0].slotNumber, 5);
  assert.deepEqual(timing.buildLessonTimes(saved.start_time, saved.duration, saved.breaks, saved.schedule[0].week1, saved.slotDurations).at(-1),
    { start: '12:10', end: '12:55' });
  assert.equal(closed, 1);
  assert.equal(JSON.stringify(original), before);
});

test('saving without choosing or creating a slot leaves the timetable unchanged', async () => {
  const alerts = [];
  let screen;
  await editorHandler('handleSave', { ...plainSave, slotConflict: null, timingDraft: null, instanceData: { timeMode: 'slot' }, selectedSlotNumbers: [], timeSlots: [{ number: 1 }],
    dialog: { alert: options => alerts.push(options) }, t: key => key, lang: 'uk', setCurrentScreen: value => screen = value })();
  assert.equal(alerts[0].message, 'schedule.lesson_editor.slot_choose_or_add');
  assert.equal(screen, 'main');
});

test('holding an occupied slot and its pencil edit that slot without selecting or replacing it', async t => {
  const edits = [], selections = [];
  const root = await render(t, 'screens/MainScreen.jsx', mainProps({
    timeSlots: [{ number: 4, start: '13:10', end: '14:30', occupied: true }],
    onEditSlot: number => edits.push(number), onSlotChange: number => selections.push(number),
  }));
  await press(timeButton(root));
  const slot = root.findAllByType('Button').find(node => node.props.onLongPress);
  await act(async () => slot.props.onLongPress());
  await press(button(root, i18n.t('schedule.lesson_editor.slot_edit', 'uk', { number: 4 })));
  assert.deepEqual(edits, [4, 4]);
  assert.deepEqual(selections, []);
});

test('slot editing opens the shared timing screen and keeps timing changes local', () => {
  const result = {};
  editorHandler('handleEditSlot', { goToScreen: (screen, number) => { result.screen = screen; result.slot = number; } })(6);
  assert.deepEqual(result, { slot: 6, screen: 'slotTime' });
  const timing = { start_time: '09:00', slotDurations: [80, 80], breaks: [10] };
  editorHandler('handleTimingChange', { setTimingDraft: value => result.timing = value, instanceData: { timeMode: 'custom' },
    setSlotConflict: value => result.conflict = value, setConflictResolutions: value => result.resolution = value })(timing);
  assert.equal(result.timing, timing);
  assert.equal(result.conflict, null);
  assert.deepEqual(Object.keys(result.resolution), []);
});

test('invalid slot timing remains editable instead of returning to an empty slot grid', () => {
  const alerts = [];
  editorHandler('handleBack', { triggerHaptic() {}, currentScreen: 'slotTime', timeSlots: [],
    dialog: { alert: options => alerts.push(options) }, t: key => key, lang: 'uk' })();
  assert.equal(alerts[0].message, 'settings.schedule_editor.timing.invalid');
});

test('saving a timing shift checks custom overlaps on other days and weeks before committing', async () => {
  const timing = load('src/utils/scheduleTime.js');
  const { applyLessonRecurrence } = load('src/utils/lessonRecurrence.js');
  const schedule = { repeat: 2, start_time: '08:30', duration: 45, slotDurations: [45, 45], breaks: [10],
    schedule: [{ week1: [] }, { week2: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 },
      { subjectId: 'other', timeMode: 'custom', startTime: '09:30', endTime: '10:00' }] }] };
  const timingDraft = { ...timing.createScheduleTimingDraft(schedule), start_time: '09:00' };
  const timingSchedule = { ...schedule, ...timingDraft };
  const slots = timing.buildScheduleSlots(timingDraft.start_time, timingDraft.duration, timingDraft.breaks, timingDraft.slotDurations);
  const alerts = [];
  await editorHandler('handleSave', { ...timing, ...plainSave, clock: require('../src/utils/timeFormat.js').getTimeFormat(false),
    slotConflict: null, timingDraft, timingSchedule, schedule,
    instanceData: { timeMode: 'slot', slotNumber: 2 }, timeSlots: slots, storedDefaultTime: slots[1],
    getSlotConflict: () => ({ conflicts: [] }), selectedSubjectId: 'math', selectedSlotNumbers: [2], conflictResolutions: {}, isEditing: false, editScope: undefined,
    placementOptions: { dayIndex: 0, weekNumber: 1, lessonIndex: null, selection: { mode: 'selected', weeks: [1] } },
    applyLessonEdit: load('src/utils/lessonRecurrence.js').applyLessonEdit, dialog: { alert: options => alerts.push(options) }, lang: 'uk', t: (key, _lang, params) => ({ key, params }) })();
  assert.equal(alerts[0].message.key, 'settings.schedule_editor.timing.conflict');
  assert.equal(alerts[0].message.params.dayIndex, 1);
  assert.equal(alerts[0].message.params.start, '9:30 AM');
  assert.equal(alerts[0].message.params.end, '9:45 AM');
  assert.equal(alerts[0].message.params.week, 2);
});


test('type, building and room edit inline with teachers, links and attachments already available', async t => {
  const changes = [];
  const values = { type: 'Лекція', building: 'А', room: '203' };
  const root = await render(t, 'screens/MainScreen.jsx', mainProps({
    getScopedValue: field => values[field], onScopedFieldChange: (...args) => changes.push(args),
    getArrayData: () => ({ array: [] }),
  }));
  for (const [field, label, group, next] of [
    ['type', 'common.class_type', 'type', 'Практичне'], ['building', 'common.building', 'location', 'Б'], ['room', 'common.room', 'location', '305'],
  ]) {
    const input = root.findAllByType('Input').find(node => node.props.accessibilityLabel === tr(label));
    assert.equal(input.props.value, values[field]);
    await act(async () => input.props.onChangeText(next));
    assert.deepEqual(changes.at(-1), [field, group, next]);
  }
  assert.ok(button(root, tr('schedule.lesson_editor.add_teacher')));
  assert.ok(button(root, tr('schedule.lesson_editor.add_link')));
  assert.equal(root.findAllByType('Attachments').length, 1);
});

for (const scope of ['local', 'global']) {
  test('direct type editing saves the ' + scope + ' scope without losing the other cycle week', async t => {
    const source = multiSlotSchedule();
    source.subjects[0].type = 'Лекція';
    source.schedule[0] = { week1: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }], week2: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }] };
    const ui = await mountWideEditor(t, { sourceSchedule: source, answers: ['week'] });
    await act(async () => ui.main().props.onScopeChange('type', scope));
    await act(async () => ui.main().props.onScopedFieldChange('type', 'type', 'Практичне'));
    assert.equal(ui.main().props.getScopedValue('type', 'type'), 'Практичне');
    await act(async () => ui.bar().changes.save());
    const saved = ui.state().saved;
    assert.equal(ui.closeChoices.length, scope === 'global' ? 0 : 1);
    if (scope === 'global') assert.deepEqual(saved.schedule, source.schedule, 'shared changes must not split the series');
    assert.equal(saved.subjects[0].type, scope === 'global' ? 'Практичне' : 'Лекція');
    assert.equal(saved.schedule[0].week1[0].type, scope === 'local' ? 'Практичне' : undefined);
    assert.equal(saved.schedule[0].week2[0].type, undefined);
    assert.equal(source.subjects[0].type, 'Лекція');
  });
}

test('inline type keeps separate local and shared drafts and Reset restores both', async t => {
  const source = multiSlotSchedule(); source.subjects[0].type = 'Лекція';
  const ui = await mountWideEditor(t, { sourceSchedule: source });
  await act(async () => ui.main().props.onScopedFieldChange('type', 'type', 'Практичне'));
  await act(async () => ui.main().props.onScopeChange('type', 'global'));
  assert.equal(ui.main().props.getScopedValue('type', 'type'), 'Лекція');
  await act(async () => ui.main().props.onScopedFieldChange('type', 'type', 'Лабораторне'));
  await act(async () => ui.main().props.onScopeChange('type', 'local'));
  assert.equal(ui.main().props.getScopedValue('type', 'type'), 'Практичне');
  assert.equal(ui.main().props.currentSubject.type, 'Лабораторне');
  await act(async () => ui.bar().changes.reset());
  assert.equal(ui.main().props.getScopedValue('type', 'type'), 'Лекція');
  assert.equal(ui.main().props.currentSubject.type, 'Лекція');
  assert.equal(ui.state().saved, undefined);
});

test('applying a pattern stages the subject change until the class is saved', async t => {
  const { DEFAULT_PATTERN } = require('../src/config/classPatterns.js');
  const pattern = { ...DEFAULT_PATTERN, kind: 'squiggles', x: -21, rotation: 33, zoom: 160 };
  const ui = await mountWideEditor(t);
  await act(async () => ui.main().props.onEditSubjectColor());
  await act(async () => ui.tree.root.findByType('ColorForm').props.onSelect({ pattern, picture: null }));
  assert.equal(ui.tree.root.findAllByType('ColorForm').length, 0);
  assert.equal(ui.state().saved, undefined);
  await act(async () => ui.bar().changes.save());
  assert.deepEqual(ui.state().saved.subjects[0].pattern, pattern);
  assert.equal(ui.state().saved.subjects[0].picture, null);
  assert.equal(ui.state().closed, 1);
});

test('new classes inherit subject values but changing a room only affects the new class by default', async t => {
  const source = multiSlotSchedule();
  Object.assign(source.subjects[0], { room: '303', building: 'B', type: 'Lecture', teachers: ['lee'], links: ['abc'], attachments: [{ fileId: 'pdf' }] });
  const ui = await mountWideEditor(t, { sourceSchedule: source, initialLesson: {} });
  const form = () => ui.main().props;
  const picker = ui.tree.root.findByType('PickerForm');
  assert.equal(picker.props.subjectPicker, true);
  await act(async () => form().onSlotChange(2));
  assert.equal(ui.bar().changes, null);
  await act(async () => picker.props.onSave('math'));
  assert.deepEqual(form().scopes, { type: 'local', location: 'local', people: 'local', materials: 'local', attachments: 'local' });
  assert.equal(form().getScopedValue('room', 'location'), '303');
  assert.deepEqual(form().getArrayData('teachers', 'people').array, ['lee']);
  assert.deepEqual(form().attachments, [{ fileId: 'pdf' }]);
  await act(async () => form().onScopedFieldChange('room', 'location', '405'));
  await act(async () => ui.bar().changes.save());
  assert.deepEqual(ui.state().saved.subjects[0], source.subjects[0]);
  for (const week of ['week1', 'week2']) {
    const lesson = ui.state().saved.schedule[0][week][0];
    assert.equal(lesson.slotNumber, 2);
    assert.equal(lesson.room, '405');
    for (const key of ['building', 'type', 'teachers', 'links', 'attachments']) assert.equal(lesson[key], undefined);
  }
});

test('a custom time takes precedence over a previous selection of consecutive slots', async t => {
  const ui = await mountWideEditor(t, { sourceSchedule: multiSlotSchedule(), initialLesson: { subjectId: 'math' } });
  const form = () => ui.main().props;
  await act(async () => form().onMultipleSlotsChange(true));
  await act(async () => form().onSlotChange(2));
  await act(async () => form().onOneClassChange(true));
  await act(async () => form().onTimeModeChange('custom'));
  await act(async () => form().onTimeChange('startTime', '13:00'));
  await act(async () => form().onTimeChange('endTime', '14:15'));
  await act(async () => ui.bar().changes.save());
  const lessons = ui.state().saved.schedule[0].week1;
  assert.deepEqual(lessons.map(item => [item.timeMode, item.startTime, item.endTime]), [['custom', '13:00', '14:15']]);
});

test('quick colors replace artwork and the wide icon picker supports comparing and clearing choices', async t => {
  const source = multiSlotSchedule();
  Object.assign(source.subjects[0], { picture: 'paperBoat', color: 'blue', icon: 'math' });
  const ui = await mountWideEditor(t, { sourceSchedule: source, initialLesson: { subjectId: 'math' } });
  const form = () => ui.main().props;
  const picker = () => ui.tree.root.findByType('PickerForm').props;
  await act(async () => form().setActivePicker('icon'));
  await act(async () => picker().onSave('physics'));
  assert.equal(form().currentSubject.icon, 'physics');
  await act(async () => form().onPickColor('violet'));
  assert.equal(form().currentSubject.picture, null);
  assert.deepEqual(picker().selectedValues, ['physics']);
  await act(async () => picker().onSave('none'));
  assert.equal(form().currentSubject.icon, null);
  assert.equal(ui.state().saved, undefined);
  assert.equal(ui.bar().summary, i18n.t('schedule.lesson_editor.shared_changes_summary', 'uk', { fields: tr('settings.sections.appearance') }));
  await act(async () => ui.bar().changes.save());
  assert.deepEqual(ui.state().saved.subjects[0], { ...source.subjects[0], picture: null, color: 'violet', typeColor: 'color', icon: null });
});

test('switching panes protects unfinished fields and the class shortcut cannot save an unapplied pattern', async t => {
  const ui = await mountWideEditor(t, { answers: [false, true] });
  await act(async () => ui.main().props.onPickColor('teal'));
  await act(async () => ui.main().props.setActivePicker('teacher', 0));
  await act(async () => ui.tree.root.findByType('TeacherForm').props.onDirtyChange(true));
  await act(async () => ui.main().props.onEditSubjectColor());
  assert.ok(ui.tree.root.findByType('TeacherForm'));
  await act(async () => ui.main().props.onEditSubjectColor());
  assert.equal(ui.closeChoices.length, 2);
  await act(async () => ui.tree.root.findByType('ColorForm').props.onDirtyChange(true));
  assert.equal(ui.bar().changes, null);
  await act(async () => ui.sheet().onKeyDown({ key: 'Enter', ctrlKey: true, nativeEvent: {}, preventDefault() { assert.fail('unexpected submit'); } }));
  assert.equal(ui.state().saved, undefined);
});


test('changing the subject replaces inherited details and keeps class-specific values', async t => {
  const source = multiSlotSchedule();
  Object.assign(source.subjects[0], { room: '301', teachers: ['one'], links: ['old'] });
  Object.assign(source.subjects[1], { room: '408', teachers: ['two'] });
  source.schedule[0].week1 = [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1, type: 'Семінар' }];
  const ui = await mountWideEditor(t, { sourceSchedule: source });
  const form = () => ui.main().props;
  await act(async () => form().onScopedFieldChange('building', 'location', 'A'));
  await act(async () => form().setActivePicker('subject'));
  await act(async () => ui.tree.root.findByType('PickerForm').props.onSave('physics'));
  assert.equal(form().getScopedValue('room', 'location'), '408');
  assert.deepEqual(form().getArrayData('teachers', 'people').array, ['two']);
  assert.deepEqual(form().getArrayData('links', 'materials').array, []);
  await act(async () => ui.bar().changes.save());
  const lesson = ui.state().saved.schedule[0].week1[0];
  assert.equal(lesson.subjectId, 'physics');
  assert.equal(lesson.type, 'Семінар');
  assert.equal(lesson.building, 'A');
  for (const field of ['room', 'teachers', 'links']) assert.equal(lesson[field], undefined);
});

test('switching subjects keeps a visible warning about the previous subject’s shared edits', async t => {
  const source = multiSlotSchedule();
  source.schedule[0].week1 = [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }];
  const ui = await mountWideEditor(t, { sourceSchedule: source });
  await act(async () => ui.main().props.onScopeChange('type', 'global'));
  assert.equal(ui.bar().changes, null, 'selecting the scope is not itself a change to the class');
  await act(async () => ui.main().props.onPickColor('pink'));
  await act(async () => ui.main().props.setActivePicker('subject'));
  await act(async () => ui.tree.root.findByType('PickerForm').props.onSave('physics'));
  assert.equal(ui.bar().summary, i18n.t('schedule.lesson_editor.shared_subjects_summary', 'uk', { subjects: 'Math' }));
  await act(async () => ui.bar().changes.reset());
  assert.equal(ui.main().props.currentSubject.id, 'math');
  assert.equal(ui.main().props.currentSubject.color, undefined);
  assert.equal(ui.bar().changes, null);
});
