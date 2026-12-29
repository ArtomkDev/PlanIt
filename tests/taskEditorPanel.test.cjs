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
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  const modules = new Map();
  mod.require = name => {
    if (name in mocks) return mocks[name];
    if (!name.startsWith('.')) return original(name);
    const target = path.resolve(path.dirname(filename), name);
    const resolved = [target, target + '.js', target + '.jsx'].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
    if (!modules.has(resolved)) modules.set(resolved, load(path.relative(root, resolved), mocks));
    return modules.get(resolved);
  };
  if (!compiled.has(filename)) compiled.set(filename, babel.transformFileSync(filename).code);
  mod._compile(compiled.get(filename), filename);
  return mod.exports;
}

const tinycolor = require('tinycolor2');
const i18n = load('src/utils/i18n.js');
const themes = load('src/config/themes.js').default;
const host = name => props => React.createElement(name, props, props.children);
const schedule = {
  id: 's1', name: 'Main', repeat: 1, schedule: [{}], subjects: [{ id: 'math', name: 'Math' }],
  links: [{ id: 'docs', name: 'Docs', url: 'https://example.com' }],
};

async function mount(t, { isPremium = false, presentation = 'panel', task = { id: 't1', text: 'Read chapter', subjectId: 'math' }, platform = 'web', usesDialogs = false, subjects, sourceSchedule = schedule, leaveDecisions = [], notificationPreferences, plannerClock, taskFilter, ...props } = {}) {
  const haptics = [];
  const source = subjects ? { ...sourceSchedule, subjects } : sourceSchedule;
  const calls = { saved: [], deleted: [], closed: [], confirms: [], choices: [], navigation: [], cleared: [], alerts: [] };
  class Value {
    constructor(value) { this.value = value; }
    setValue(value) { this.value = value; }
    interpolate() { return 0; }
  }
  const Editor = load('src/pages/Tasks/components/TaskEditor.jsx', {
    ...(plannerClock && { '../../../utils/plannerClock': plannerClock }),
    'react-native': {
      Animated: { Value, View: 'AnimatedView', spring: () => ({ start() {}, stop() {} }), timing: () => ({ start: onComplete => onComplete?.({ finished: true }), stop() {} }) },
      Platform: { OS: platform, select: options => options[platform] ?? options.default },
      Pressable: 'Pressable',
      StyleSheet: { create: styles => styles, hairlineWidth: 1, absoluteFill: {} },
      Text: 'Text',
      TouchableOpacity: 'Touchable',
      View: 'View',
    },
    'phosphor-react-native': new Proxy({}, { get: (_target, name) => name === '__esModule' ? false : name }),
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 20 }) },
    '@react-navigation/native': { useNavigation: () => ({ dispatch: action => calls.navigation.push(action) }), usePreventRemove() {} },
    '../../Settings/AccountAccessContext': { useAccountAccess: () => ({ isPremium }) },
    '../../../components/ui/AppSwitch': 'Switch',
    '../../../components/ui/TabSwitcher': 'Tabs',
    './FocusPanel': 'FocusPanel',
    '../../../services/notificationService': {
      getNotificationPermission: async () => ({ status: 'undetermined' }),
      requestNotificationPermission: async () => {
        calls.permissionRequested = true;
        return { status: 'denied' };
      },
    },
    'expo-crypto': { randomUUID: () => 'generated' },
    '../../../components/ui/AppTextInput': 'Input',
    '../../../components/CalendarSheet/CalendarSheet': 'Calendar',
    './AppBlur': 'Blur',
    '../../../components/ui/AppButton': host('AppButton'),
    '../../../components/attachments/AttachmentManager': 'Attachments',
    '../../../components/ui/BottomSheet': {
      __esModule: true,
      default: React.forwardRef((props, ref) => {
        React.useImperativeHandle(ref, () => ({ close: props.onClose }), [props.onClose]);
        return React.createElement('Sheet', props, props.children);
      }),
      SheetScrollView: host('Scroll'),
    },
    '../../../components/ui/GradientBackground': host('Gradient'),
    '../../../components/SubjectMark': host('SubjectMark'),
    '../../../components/ClassPicture': { ClassPictureBackground: 'PictureBackground' },
    '../../../components/ui/IconButton': host('IconButton'),
    '../../../components/ui/KeyboardAvoidingView': 'Keyboard',
    './IconButton': host('IconButton'),
    '../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'en' }) },
    '../../../components/ui/SidePanel': host('SidePanel'),
    '../../../components/ui/SettingsKit/SettingsActionRow': 'ActionRow',
    '../../../components/ui/SettingsKit/SettingsGroup': host('Group'),
    '../../../components/ui/SettingsKit/SettingsRow': 'Row',
    '../../../context/TaskScheduleFilterContext': { useTaskScheduleFilter: () => taskFilter },
    '../../../context/ScheduleProvider': {
      useScheduleData: () => ({ premiumAppearance: isPremium, global: { theme: ['light', 'blue'], fileLibrary: [], notificationPreferences }, schedule: source, schedules: [source], lang: 'en', user: null }),
      useScheduleActions: () => ({ setGlobalDraft() {}, getDraftData: () => ({ global: { fileLibrary: [] } }) }),
    },
    '../../../context/AppDialogContext': { useAppDialog: () => ({ confirm: async options => { calls.confirms.push(options); return leaveDecisions.shift() ?? true; }, choose: async options => { calls.choices.push(options); return leaveDecisions.shift() ?? null; }, alert: options => calls.alerts.push(options) }) },
    '../../../context/BottomSheetPresentationContext': { useBottomSheetPresentation: () => ({ usesDialogs }) },
    '../../../config/subjectIcons': { getIconComponent: () => null },
    '../../../utils/haptics': { triggerHaptic: name => haptics.push(name) },
    '../../../hooks/useReducedMotionPreference': () => false,
    '../../../services/attachmentService': {
      deleteLocalAttachmentCaches: async (...args) => { calls.cleared.push(args); },
      normalizeAttachmentDraftList: value => (Array.isArray(value) ? value : []),
      normalizeAttachmentLibrary: value => (Array.isArray(value) ? value : []),
      resolveAttachmentList: value => value,
    },
    '../../Schedule/components/LessonEditor/forms/LinkForm': 'LinkEditor',
    '../../Schedule/components/LessonEditor/screens/PickerScreen': 'Picker',
  }).default;
  const element = () => React.createElement(Editor, {
    task, sourceSchedule: source, presentation,
    onSave: value => { calls.saved.push(value); },
    onDelete: (...args) => { calls.deleted.push(args); },
    onClose: () => calls.closed.push('close'),
    ...props,
  });
  let tree;
  await act(async () => { tree = create(element()); });
  t.after(async () => act(async () => tree.unmount()));
  const panel = () => tree.root.findByType('SidePanel');
  const keyEvent = (key, extra = {}) => ({
    key, defaultPrevented: false, currentTarget: { contains: () => true }, target: {}, nativeEvent: {},
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...extra,
  });
  return { tree, calls, haptics, panel, keyEvent, theme: themes.getColors('light', 'blue') };
}

const tr = (key, params) => i18n.t(key, 'en', params);
const flat = style => Object.assign({}, ...[].concat(style).flat(Infinity).filter(Boolean));
const remindersIn = tree => tree.root.findAllByType('Pressable').filter(row => row.props.accessibilityRole === 'checkbox');
const dateAction = tree => tree.root.findAllByType('AppButton').find(node => node.props.icon === 'CalendarDots');

test('the linked class panel uses the subject picture with readable labels and respects Orbit', async t => {
  for (const [picture, isPremium, allowed] of [['hideAndSeek', false, true], ['jellyfish', false, false], ['jellyfish', true, true]]) {
    const { tree } = await mount(t, {
      platform: 'ios', presentation: 'sheet', isPremium,
      sourceSchedule: { ...schedule, schedule: [{}, {}, { week1: ['math'] }] },
      subjects: [{ id: 'math', name: 'Math', color: '#ffffff', picture }],
      task: { id: 't1', text: 'Read', lessonRef: { scheduleId: 's1', date: '2026-12-30',
        subjectId: 'math', lessonIndex: 0, start: '08:30', end: '09:50' } },
    });
    const panel = tree.root.findByType('Gradient');
    const backgrounds = panel.findAllByType('PictureBackground');
    assert.equal(backgrounds.length, allowed ? 1 : 0);
    if (allowed) {
      assert.equal(backgrounds[0].props.picture.id, picture);
      assert.equal(flat(panel.findByProps({ children: 'Math' }).props.style).color, '#ffffff');
      assert.equal(panel.findAllByType('AppButton').length, 3);
    }
  }
});

test('an existing date-only task can adopt a suggested class without losing its links', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 16, 7, 29).getTime() });
  const { createCollegeTestSchedule } = load('src/config/development/collegeSchedule.js', {
    'expo-crypto': { randomUUID: require('node:crypto').randomUUID },
  });
  const sourceSchedule = createCollegeTestSchedule();
  const [database, theory] = sourceSchedule.subjects;
  const task = {
    id: 'old', text: 'БД: лабораторна робота 6', links: theory.links,
    lessonRef: { date: '2026-12-16', scheduleId: sourceSchedule.id },
  };
  const suggestion = ui => ui.tree.root.findAllByType('Row').find(row => row.props.label === tr('tasks.editor.link_suggested_class'));
  const ui = await mount(t, { sourceSchedule, task });
  const action = suggestion(ui);
  assert.match(action.props.value, /Бази даних.*практична.*22.*10:00/);
  await act(async () => action.props.onPress());
  assert.equal(ui.calls.saved.length, 0);
  assert.equal(task.lessonRef.date, '2026-12-16');
  assert.equal(suggestion(ui), undefined);
  const save = React.Children.toArray(ui.panel().props.footer.props.children).find(element => element.props.label === tr('common.save'));
  await act(async () => save.props.onPress());
  const saved = ui.calls.saved[0].task;
  assert.equal(saved.id, task.id);
  assert.equal(saved.text, task.text);
  assert.equal(saved.subjectId, database.id);
  assert.equal(saved.lessonRef.date, '2026-12-22');
  assert.equal(saved.lessonRef.lessonIndex, 1);
  assert.equal(saved.lessonRef.start, '10:00');
  assert.deepEqual(saved.links, [...theory.links, ...database.links]);
  const reopened = await mount(t, { sourceSchedule, task: saved, presentation: 'sheet', platform: 'ios' });
  assert.equal(suggestion(reopened), undefined);
  const labels = reopened.tree.root.findAllByType('Text').map(node => node.props.children);
  assert.ok(labels.includes(tr('tasks.editor.linked_lesson_ready')));
  assert.ok(labels.includes(database.name));
  assert.ok(labels.some(value => typeof value === 'string' && value.includes('10:00')));
});

test('the panel renders on the shared side panel with the screen title, a close button and the save footer', async t => {
  const ui = await mount(t, {
    panelMode: 'floating', windowClass: 'xlarge', appear: true, canFocus: false, onExited: () => ui.calls.closed.push('exited'),
  });
  const panel = ui.panel();
  assert.equal(panel.props.kind, 'editor');
  assert.equal(panel.props.mode, 'floating');
  assert.equal(panel.props.windowClass, 'xlarge');
  assert.equal(panel.props.visible, true);
  assert.equal(panel.props.appear, true);
  assert.equal(panel.props.canFocus, false);
  assert.equal(panel.props.title, tr('tasks.editor.edit_task'));
  assert.equal(panel.props.accessibilityLabel, tr('tasks.editor.edit_task'));
  assert.equal(panel.props.bottomInset, 20);
  assert.equal(panel.props.testID, 'task-editor-panel');
  assert.equal(panel.props.headerLeft, undefined, 'the main screen has no back button');
  assert.equal(typeof panel.props.onKeyDown, 'function');
  await act(async () => panel.props.onExited());
  assert.deepEqual(ui.calls.closed, ['exited']);
  await act(async () => panel.props.onClose());
  assert.deepEqual(ui.calls.closed, ['exited', 'close']);
  assert.deepEqual(ui.haptics, ['sheetClose']);
  assert.equal(ui.tree.root.findAllByType('Sheet').length, 0, 'the phone sheet is not rendered beside the panel');
  assert.equal(ui.tree.root.findAllByType('Touchable').length, 0, 'the old hand-made header and footer buttons are gone');
});

test('an existing task offers a soft-danger delete and a primary save in the footer', async t => {
  const ui = await mount(t);
  const footer = React.Children.toArray(ui.panel().props.footer.props.children).filter(React.isValidElement);
  const buttons = footer.filter(element => element.props.label);
  assert.deepEqual(buttons.map(element => element.props.label), [tr('common.delete'), tr('common.save')]);
  const [remove, save] = buttons;
  assert.equal(remove.props.variant, 'dangerSoft');
  assert.equal(remove.props.accessibilityLabel, tr('tasks.editor.delete_task'));
  assert.equal(save.props.variant, undefined, 'save is the default primary button');
  assert.equal(save.props.disabled, false);
  assert.equal(flat(save.props.style).opacity, 0.45, 'save stays visually muted until an edit is made');
  assert.equal(save.props.loading, false);
  assert.ok(footer.some(element => !element.props.label && flat(element.props.style).flex === 1), 'a spacer pushes save to the end');
  await act(async () => remove.props.onPress());
  assert.equal(ui.calls.confirms.length, 1);
  assert.equal(ui.calls.confirms[0].destructive, true);
  assert.equal(ui.calls.deleted.length, 1);
  assert.equal(ui.calls.deleted[0][1].id, 't1');
  assert.deepEqual(ui.calls.closed, ['close']);
  await act(async () => save.props.onPress());
  assert.deepEqual(ui.calls.saved, [], 'a late save cannot recreate a deleted task');
  assert.deepEqual(ui.calls.closed, ['close']);
  const open = await mount(t);
  await act(async () => saveButton(open)());
  assert.equal(open.calls.saved.length, 1);
  assert.equal(open.calls.saved[0].task.text, 'Read chapter');
});

test('a new task has no delete button and cannot be saved without text', async t => {
  const ui = await mount(t, { task: null, appear: 'content' });
  assert.equal(ui.panel().props.title, tr('tasks.editor.new_task'));
  assert.equal(ui.panel().props.appear, 'content', 'a docked editor only fades its content in, so appear passes through unchanged');
  assert.equal(ui.panel().props.contentKey, 's1:new:main');
  const buttons = React.Children.toArray(ui.panel().props.footer.props.children).filter(element => element?.props?.label);
  assert.deepEqual(buttons.map(element => element.props.label), [tr('common.save')]);
  assert.equal(buttons[0].props.disabled, true);
  assert.equal(ui.panel().props.focusKey, null, 'a new task starts in its text field instead of focusing the panel');
});

test('closing a changed task keeps the draft on cancel and discards only after an explicit choice', async t => {
  let guard;
  const ui = await mount(t, { leaveDecisions: [null, 'discard'], onLeaveGuardChange: value => { guard = value; } });
  const input = () => ui.tree.root.findAllByType('Input').find(node => node.props.multiline);
  await act(async () => input().props.onChangeText('Updated chapter'));
  await act(async () => ui.panel().props.onClose());
  assert.deepEqual(ui.calls.closed, []);
  assert.equal(input().props.value, 'Updated chapter');
  assert.deepEqual(ui.calls.choices[0].options.map(option => option.value), ['save', 'discard']);
  let allowed;
  await act(async () => { allowed = await guard(); });
  assert.equal(allowed, true, 'switching to another task uses the same discard decision');
  assert.deepEqual(ui.calls.saved, []);
});

test('the close confirmation saves the current task before closing', async t => {
  const ui = await mount(t, { leaveDecisions: ['save'] });
  const input = ui.tree.root.findAllByType('Input').find(node => node.props.multiline);
  await act(async () => input.props.onChangeText('Changed task'));
  await act(async () => ui.panel().props.onClose());
  assert.equal(ui.calls.saved.length, 1);
  assert.equal(ui.calls.saved[0].task.text, 'Changed task');
  assert.equal(ui.calls.saved[0].task.subjectId, 'math');
  assert.deepEqual(ui.calls.closed, ['close']);
});

test('task edits clean up only removed standalone files using the schedules and library returned by save', async t => {
  const retained = { id: 'stay', storageMode: 'local', cacheKey: 'local-cache' };
  const local = { id: 'local', storageMode: 'local', cacheKey: 'discarded-cache' };
  const cloud = { id: 'cloud', storagePath: 'users/owner/attachments/cloud/v1/test.pdf' };
  const task = { id: 'task', text: 'Read', attachments: [retained, local, cloud, { fileId: 'file' }, { libraryId: 'legacy' }] };
  const schedules = [{ id: 's1', tasks: [{ ...task, attachments: [retained] }] }, { id: 'second' }];
  const fileLibrary = [{ id: 'library-file' }];
  let request;
  const ui = await mount(t, { task, onSave: payload => {
    request = payload;
    return { schedules, global: { fileLibrary } };
  } });
  const manager = ui.tree.root.findByType('Attachments');
  await act(async () => {
    manager.props.onRemoveStoredAttachment?.(cloud);
    manager.props.onChange([retained]);
  });
  assert.deepEqual(ui.calls.cleared, []);
  const save = React.Children.toArray(ui.panel().props.footer.props.children).find(item => item.props.label === tr('common.save'));
  await act(async () => save.props.onPress());
  assert.equal(request?.returnData, true);
  assert.deepEqual(request.task.attachments, [retained]);
  assert.deepEqual(ui.calls.cleared, [[[local, cloud], { schedules, fileLibrary }]]);
  assert.deepEqual(ui.calls.closed, ['close']);
});

const saveButton = ui => React.Children.toArray(ui.panel().props.footer.props.children)
  .find(item => item.props.label === tr('common.save')).props.onPress;

test('reopening the same task while its floating panel exits drops the discarded draft', async t => {
  const task = { id: 't1', text: 'Original', attachments: [{ fileId: 'saved' }] };
  const ui = await mount(t, { task, panelMode: 'floating', leaveDecisions: [null, 'discard'] });
  const input = () => ui.tree.root.findAllByType('Input').find(node => node.props.multiline);
  await act(async () => input().props.onChangeText('Discarded'));
  await act(async () => ui.tree.root.findByType('Attachments').props.onChange([]));
  await act(async () => ui.panel().props.onClose());
  assert.equal(input().props.value, 'Discarded');
  assert.deepEqual(ui.calls.closed, []);
  await act(async () => ui.panel().props.onClose());
  assert.deepEqual(ui.calls.closed, ['close']);
  const { type, props } = ui.tree.root;
  await act(async () => ui.tree.update(React.createElement(type, { ...props, visible: false })));
  await act(async () => ui.tree.update(React.createElement(type, { ...props, visible: true })));
  assert.equal(input().props.value, 'Original');
  await act(async () => saveButton(ui)());
  assert.equal(ui.calls.saved.length, 1);
  assert.equal(ui.calls.saved[0].task.text, 'Original');
  assert.deepEqual(ui.calls.saved[0].task.attachments, task.attachments);
});

test('losing focus and returning to a phone sheet keeps a new task draft', async t => {
  const ui = await mount(t, { presentation: 'sheet', platform: 'ios', task: null });
  const input = () => ui.tree.root.findAllByType('Input').find(node => node.props.multiline);
  await act(async () => input().props.onChangeText('Keep this draft'));
  const { type, props } = ui.tree.root;
  await act(async () => ui.tree.update(React.createElement(type, { ...props, visible: false })));
  await act(async () => ui.tree.update(React.createElement(type, { ...props, visible: true })));
  assert.equal(input().props.value, 'Keep this draft');
  assert.deepEqual(ui.calls.closed, []);
  assert.deepEqual(ui.calls.saved, []);
});

test('a file removed from the library while drafting a task cannot become a new dangling reference', async t => {
  const ui = await mount(t);
  const manager = ui.tree.root.findByType('Attachments');
  await act(async () => manager.props.onChange([{ id: 'ref', fileId: 'gone' }]));
  await act(async () => saveButton(ui)());
  assert.deepEqual(ui.calls.saved, []);
  assert.deepEqual(ui.calls.closed, []);
  assert.equal(manager.props.uploadState.error, tr('attachments.errors.library_changed'));
  await act(async () => manager.props.onChange([]));
  await act(async () => saveButton(ui)());
  assert.equal(ui.calls.saved.length, 1);
});

test('repeated save presses create a new task only once and close the editor once', async t => {
  const ui = await mount(t, { task: { text: 'Read' } });
  const save = saveButton(ui);
  await act(async () => Promise.all([save(), save()]));
  assert.equal(ui.calls.saved.length, 1);
  assert.deepEqual(ui.calls.closed, ['close']);
});

test('a save lock belongs to one editor session and releases after a failed write', async t => {
  const old = Promise.withResolvers();
  const current = Promise.withResolvers();
  const saveTask = t.mock.fn(() => true);
  saveTask.mock.mockImplementationOnce(() => old.promise);
  saveTask.mock.mockImplementationOnce(() => current.promise, 1);
  const ui = await mount(t, { onSave: saveTask });
  let first, second;
  await act(async () => { first = saveButton(ui)(); });
  const { type, props } = ui.tree.root;
  await act(async () => ui.tree.update(React.createElement(type, { ...props, task: { id: 'next', text: 'Next' } })));
  await act(async () => { second = saveButton(ui)(); });
  await act(async () => { old.resolve(true); await first; });
  await act(async () => saveButton(ui)());
  assert.equal(saveTask.mock.callCount(), 2);
  assert.deepEqual(ui.calls.closed, []);
  await act(async () => { current.reject(new Error('Write failed')); await second; });
  assert.equal(ui.calls.alerts[0].message, tr('tasks.errors.save_failed'));
  await act(async () => saveButton(ui)());
  assert.equal(saveTask.mock.callCount(), 3);
  assert.deepEqual(ui.calls.closed, ['close']);
});

function taskStore(current, ...others) {
  let data = { global: {}, schedules: [current, ...others] };
  const actions = load('src/hooks/useTaskActions.js', {
    react: { useCallback: callback => callback },
    '../context/ScheduleProvider': { useScheduleActions: () => ({ setData: update => { data = update(data); } }) },
    '../services/attachmentService': { normalizeAttachmentDraftList: value => value || [] },
  }).default();
  return { read: () => data.schedules[0], add: actions.saveTask, save: payload => actions.saveTask(payload, current.id) };
}

test('a private task added from a live class stays on the selected date and survives an owner update', async t => {
  const { getLiveScheduleView } = load('src/utils/liveScheduleData.js');
  const { createTaskDraftFromLessonContext } = load('src/utils/taskLessonLinking.js');
  const { markScheduleDataDirty, resolveSyncConflict } = load('src/utils/scheduleSync.js');
  const date = new Date(2026, 11, 14);
  const lesson = { index: 0, subjectId: 'math' };
  const draftFor = source => createTaskDraftFromLessonContext(source, lesson, date, undefined, date);
  const regular = { ...schedule, schedule: [{ week1: ['math'] }], links: [] };
  assert.equal(draftFor(regular).lessonRef.date, '2026-12-21', 'the owner keeps the next-class default');
  for (const editor of [true, false]) {
    const timetable = editor ? regular : { ...regular, schedule: [{}], dateLessons: [{ date: '2026-12-14', lessons: ['math'] }] };
    const pointer = {
      id: 'live', liveCode: 'LIVE' + 'A'.repeat(28), version: 3, sourceVersion: 1, lastModified: 100, lastSynced: 100,
      ...(editor && { editAccess: 'editor' }), includeTasks: !editor, allowTasks: !editor,
    };
    const ownerTasks = editor ? [] : [{ id: 'shared', text: 'Shared' }];
    const local = { ...pointer, liveCache: { ...timetable, id: pointer.id, sourceVersion: 1, tasks: ownerTasks } };
    const sourceSchedule = getLiveScheduleView(local);
    const { subjectId, lessonRef } = draftFor(sourceSchedule);
    assert.equal(lessonRef?.date, '2026-12-14');
    const store = taskStore(local);
    const taskFilter = { selectedIds: ['other'], setSelectedIds: t.mock.fn() };
    const ui = await mount(t, { sourceSchedule, taskFilter, task: { subjectId, lessonRef }, onSave: store.add });
    const group = ui.tree.root.findAllByType('Group').find(node => node.props.title === tr('tasks.editor.task_text'));
    assert.equal(group.props.headerRight.props.children, 'Only for you');
    const input = ui.tree.root.findAllByType('Input').find(node => node.props.multiline);
    await act(async () => input.props.onChangeText('My private task'));
    assert.equal(taskFilter.setSelectedIds.mock.callCount(), 0);
    await act(async () => saveButton(ui)());
    assert.deepEqual(ui.calls.closed, ['close']);
    assert.deepEqual(taskFilter.setSelectedIds.mock.calls[0].arguments, [['other', pointer.id]]);
    const snapshot = item => ({ global: {}, schedules: [item] });
    const draft = markScheduleDataDirty(snapshot(local), snapshot(store.read()), 200);
    const newer = { ...pointer, version: 4, sourceVersion: 2, lastModified: 300, lastSynced: 300 };
    const result = resolveSyncConflict(draft, snapshot(newer));
    assert.equal(result.needsPushToCloud, true);
    const [updated] = result.mergedData.schedules;
    assert.equal(updated.tasks.length, 1);
    assert.equal(updated.tasks[0].text, 'My private task');
    assert.deepEqual(updated.tasks[0].lessonRef, lessonRef);
    assert.deepEqual(updated.liveCache.tasks, ownerTasks);
    assert.equal(getLiveScheduleView(updated).tasks.at(-1), updated.tasks[0]);
  }
});

test('a failed personal task save leaves the filter and the live draft intact', async t => {
  const sourceSchedule = { ...schedule, liveCode: 'LIVE', includeTasks: false };
  const taskFilter = { selectedIds: ['other'], setSelectedIds: t.mock.fn() };
  const ui = await mount(t, { sourceSchedule, taskFilter, task: { text: 'Read' }, onSave: () => false });
  await act(async () => saveButton(ui)());
  assert.equal(taskFilter.setSelectedIds.mock.callCount(), 0);
  assert.equal(ui.calls.alerts[0].message, tr('tasks.errors.save_failed'));
  assert.deepEqual(ui.calls.closed, []);
  assert.equal(ui.tree.root.findAllByType('Input').find(node => node.props.multiline).props.value, 'Read');
});

test('moving a completed task keeps its actual deadline only when the due time changes', () => {
  const { studyReport } = load('src/utils/studyReport.js');
  const due = new Date(2026, 11, 14, 8, 30).getTime();
  const done = { id: 'task', text: 'Read', completed: true, completedAt: due + 60000,
    lessonRef: { scheduleId: 's1', date: '2026-12-14', subjectId: 'math', lessonIndex: 0, start: '07:00' } };
  const source = { ...schedule, start_time: '08:30', duration: 45, schedule: [{ week1: ['math'] }] };
  const destination = { ...source, id: 's2' };
  const later = { scheduleId: 's2', date: '2026-12-15' };
  const save = (originalTask, lessonRef) => {
    const store = taskStore({ ...source, tasks: [originalTask] }, destination);
    const scheduleId = lessonRef?.scheduleId || source.id;
    const saved = store.save({ scheduleId, originalTask, task: { ...originalTask, text: 'Edited', lessonRef }, returnData: true });
    return saved.schedules.find(item => item.id === scheduleId).tasks[0];
  };
  const moved = save(done, later);
  const report = studyReport([{ scheduleId: 's2', task: moved }], [], new Date(2026, 11, 16).getTime());
  assert.equal(report.onTimeRate, 0);
  assert.equal(moved.completedDeadline, due);
  assert.equal(save(done, undefined).completedDeadline, due);
  assert.equal(save({ ...done, completedDeadline: due - 60000 }, later).completedDeadline, due - 60000);
  assert.equal(save(done, { ...done.lessonRef, scheduleId: 's2' }).completedDeadline, undefined);
  assert.equal(save(done, { ...done.lessonRef, start: '08:30' }).completedDeadline, undefined);
  assert.equal(save({ ...done, completed: false }, later).completedDeadline, undefined);
  assert.equal(save({ ...done, lessonRef: undefined }, later).completedDeadline, undefined);
});

test('editing the text keeps concurrent files, schedule links and completion changes', async t => {
  const task = { id: 'task', text: 'Read', updatedAt: 1 };
  const addedLink = { id: 'notes', name: 'Notes', url: 'https://example.com/notes' };
  const latest = { ...task, updatedAt: 2, attachments: [{ id: 'ref', fileId: 'file' }], links: [addedLink.id],
    completed: true, completedAt: 2, completedDeadline: 3, nextTaskId: 'next' };
  const current = { ...schedule, tasks: [latest], links: [...schedule.links, addedLink] };
  const store = taskStore(current);
  const ui = await mount(t, { task, onSave: store.save });
  await act(async () => ui.tree.root.findAllByType('Input').find(node => node.props.value === task.text).props.onChangeText('Read chapter'));
  const { type, props } = ui.tree.root;
  await act(async () => ui.tree.update(React.createElement(type, { ...props, sourceSchedule: current })));
  await act(async () => saveButton(ui)());
  const [saved] = store.read().tasks;
  assert.equal(saved.text, 'Read chapter');
  for (const key of ['attachments', 'links', 'completed', 'completedAt', 'completedDeadline', 'nextTaskId']) {
    assert.deepEqual(saved[key], latest[key]);
  }
  assert.equal(store.read().links, current.links);
  assert.deepEqual(ui.calls.closed, ['close']);
});

test('conflicting attachment or link edits leave the latest task and the open draft intact', async t => {
  const file = { id: 'file', storageMode: 'local' };
  const task = { id: 'task', text: 'Read', attachments: [file] };
  for (const conflict of ['attachments', 'links']) {
    const current = conflict === 'attachments'
      ? { ...schedule, tasks: [{ ...task, attachments: [{ fileId: 'other' }] }] }
      : { ...schedule, tasks: [task], links: [{ ...schedule.links[0], name: 'New name' }] };
    const store = taskStore(current);
    const ui = await mount(t, { task, onSave: store.save });
    await act(async () => ui.tree.root.findByType('Attachments').props.onChange([]));
    if (conflict === 'links') {
      await act(async () => ui.tree.root.findAllByType('Row').find(row => row.props.label === tr('tasks.editor.attach_links')).props.onPress());
      const picker = () => ui.tree.root.findByType('Picker').props;
      await act(async () => picker().onEdit('docs', []));
      await act(async () => ui.tree.root.findByType('LinkEditor').props.onSaveLocal({ ...schedule.links[0], name: 'My edit' }));
      await act(async () => picker().onSave(picker().selectedValues));
    }
    await act(async () => saveButton(ui)());
    assert.equal(store.read(), current);
    assert.equal(ui.calls.alerts[0].message, tr('tasks.errors.changed'));
    assert.deepEqual(ui.calls.closed, []);
    assert.deepEqual(ui.calls.cleared, []);
  }
});

test('discarding an attachment removal or receiving a failed or late save never clears its cache', async t => {
  for (const outcome of ['discard', 'refused', 'rejected', 'changed', 'reattached']) {
    const gate = Promise.withResolvers();
    const file = { id: 'cloud', storagePath: 'users/owner/attachments/cloud/v1/test.pdf' };
    const task = { id: 'task', text: 'Read', attachments: [file] };
    const ui = await mount(t, { task, leaveDecisions: ['discard'], onSave: () => gate.promise });
    const manager = ui.tree.root.findByType('Attachments');
    await act(async () => {
      manager.props.onRemoveStoredAttachment?.(file);
      manager.props.onChange([]);
    });
    if (outcome === 'discard') {
      await act(async () => ui.panel().props.onClose());
      assert.deepEqual(ui.calls.closed, ['close']);
      assert.deepEqual(ui.calls.cleared, []);
      continue;
    }
    const save = React.Children.toArray(ui.panel().props.footer.props.children).find(item => item.props.label === tr('common.save'));
    let pending;
    await act(async () => { pending = save.props.onPress(); });
    assert.deepEqual(ui.calls.cleared, []);
    assert.deepEqual(ui.calls.closed, []);
    if (outcome === 'changed') {
      const { type, props } = ui.tree.root;
      await act(async () => ui.tree.update(React.createElement(type, { ...props, task: { id: 'next', text: 'Next' } })));
    }
    if (outcome === 'reattached') await act(async () => manager.props.onChange([file]));
    await act(async () => {
      if (outcome === 'rejected') gate.reject(new Error('write failed'));
      else gate.resolve(outcome === 'refused' ? false : { schedules: [schedule], global: { fileLibrary: [] } });
      await pending;
    });
    assert.deepEqual(ui.calls.cleared, []);
    assert.deepEqual(ui.calls.closed, []);
    assert.equal(ui.calls.alerts.length, ['refused', 'rejected'].includes(outcome) ? 1 : 0);
  }
});

test('a late delete confirmation cannot remove a task after the editor switches to another task', async t => {
  const gate = Promise.withResolvers();
  const ui = await mount(t, { leaveDecisions: [gate.promise] });
  const remove = React.Children.toArray(ui.panel().props.footer.props.children).find(item => item.props.label === tr('common.delete'));
  let pending;
  await act(async () => { pending = remove.props.onPress(); });
  const { type, props } = ui.tree.root;
  await act(async () => ui.tree.update(React.createElement(type, { ...props, task: { id: 'next', text: 'Next' } })));
  await act(async () => { gate.resolve(true); await pending; });
  assert.deepEqual(ui.calls.deleted, []);
  assert.deepEqual(ui.calls.closed, []);
});

test('a quick-add draft is unsaved even before editing its prefilled text', async t => {
  const ui = await mount(t, { task: { text: 'Quick draft' }, leaveDecisions: [null] });
  await act(async () => ui.panel().props.onClose());
  assert.equal(ui.calls.choices.length, 1);
  assert.deepEqual(ui.calls.closed, []);
  assert.equal(ui.tree.root.findAllByType('Input').find(node => node.props.multiline).props.value, 'Quick draft');
});

test('the panel takes focus for an existing task and each screen it moves to', async t => {
  const ui = await mount(t);
  const first = ui.panel().props.focusKey;
  assert.ok(first);
  await act(async () => ui.tree.root.findAllByType('Row').find(row => row.props.label === tr('tasks.editor.attach_links')).props.onPress());
  assert.notEqual(ui.panel().props.focusKey, first);
  assert.equal(ui.panel().props.contentKey, 's1:t1:linkPicker');
});

test('nested screens swap the close button for a labelled back button and drop the footer', async t => {
  const ui = await mount(t);
  assert.equal(ui.panel().props.contentKey, 's1:t1:main');
  await act(async () => ui.tree.root.findAllByType('Row').find(row => row.props.label === tr('tasks.editor.attach_links')).props.onPress());
  const panel = ui.panel();
  assert.equal(panel.props.title, tr('common.links'));
  assert.equal(panel.props.onClose, undefined);
  assert.equal(panel.props.footer, false);
  const back = panel.props.headerLeft;
  assert.equal(back.props.accessibilityLabel, tr('common.back'));
  assert.equal(back.props.icon, 'CaretLeft');
  await act(async () => back.props.onPress());
  assert.equal(ui.panel().props.title, tr('tasks.editor.edit_task'));
  assert.equal(ui.panel().props.headerLeft, undefined);
  assert.deepEqual(ui.haptics, ['navigateBack']);
});

test('Escape steps back, closes the calendar or cancels, and Ctrl+Enter saves from the main screen', async t => {
  const ui = await mount(t);
  const press = async event => act(async () => { await ui.panel().props.onKeyDown(event); });
  await act(async () => ui.tree.root.findAllByType('Row').find(row => row.props.label === tr('tasks.editor.attach_links')).props.onPress());
  const escape = ui.keyEvent('Escape');
  await press(escape);
  assert.equal(escape.defaultPrevented, true);
  assert.equal(ui.panel().props.title, tr('tasks.editor.edit_task'), 'Escape on a nested screen goes back');
  assert.deepEqual(ui.calls.closed, []);
  await press(ui.keyEvent('Escape'));
  assert.deepEqual(ui.calls.closed, ['close'], 'Escape on the main screen cancels');
  await press(ui.keyEvent('Enter', { ctrlKey: true, altKey: false, metaKey: false, shiftKey: false, repeat: false, nativeEvent: { isComposing: false } }));
  assert.equal(ui.calls.saved.length, 1);
  assert.deepEqual(ui.calls.closed, ['close', 'close'], 'saving closes the editor');
  await press(ui.keyEvent('Enter', { ctrlKey: false, nativeEvent: { isComposing: false } }));
  assert.equal(ui.calls.saved.length, 1, 'a plain Enter does not save');
  await press(ui.keyEvent('Escape', { currentTarget: { contains: () => false } }));
  assert.equal(ui.calls.closed.length, 2, 'keys from outside the panel are ignored');
});

test('the iPhone task sheet keeps Save before the close button on the right', async t => {
  const ui = await mount(t, { presentation: 'sheet', platform: 'ios' });
  const header = ui.tree.root.findByType('Sheet').props.header;
  let tree;
  await act(async () => { tree = create(header); });
  t.after(async () => act(async () => tree.unmount()));
  const [save, cancel] = tree.root.findAllByType('IconButton');
  assert.equal(React.Children.toArray(header.props.children).at(-1).props.onPress, cancel.props.onPress);
  assert.equal(cancel.props.icon, 'X');
  assert.equal(cancel.props.variant, 'glass');
  assert.equal(cancel.props.accessibilityLabel, tr('common.cancel'));
  assert.equal(save.props.accessibilityLabel, tr('common.save'));
  assert.equal(save.props.disabled, false);
  assert.equal(tree.root.findByType('Text').props.numberOfLines, 2);
  await act(async () => cancel.props.onPress());
  assert.deepEqual(ui.calls.closed, ['close']);
  assert.equal(ui.calls.saved.length, 0);
});

test('the phone sheet keeps its own header, save control and bottom sheet', async t => {
  const ui = await mount(t, { presentation: 'sheet' });
  assert.equal(ui.tree.root.findAllByType('SidePanel').length, 0);
  const sheet = ui.tree.root.findByType('Sheet');
  assert.equal(sheet.props.testID, 'task-editor-sheet');
  let header;
  await act(async () => { header = create(sheet.props.header); });
  t.after(async () => act(async () => header.unmount()));
  const save = header.root.findByType('AppButton');
  const cancel = header.root.findByType('IconButton');
  assert.equal(cancel.props.accessibilityLabel, tr('common.cancel'));
  assert.equal(React.Children.toArray(sheet.props.header.props.children).at(-1).props.onPress, cancel.props.onPress);
  assert.equal(save.props.label, tr('common.save'));
  assert.equal(save.props.disabled, false);
  assert.equal(save.props.loading, false);
  assert.equal(ui.tree.root.findAllByType('ActionRow').length, 1, 'the sheet still offers delete as a settings row');
});

test('a clean task sheet can minimize and reopen, while edits require a close decision', async t => {
  const ui = await mount(t, { presentation: 'sheet', platform: 'android' });
  const sheet = () => ui.tree.root.findByType('Sheet');
  const input = () => ui.tree.root.findAllByType('Input').find(node => node.props.multiline);
  assert.equal(sheet().props.onRequestClose, undefined);
  await act(async () => sheet().props.onMinimize());
  assert.equal(sheet().props.visible, false);
  assert.ok(ui.haptics.includes('minimize'));
  const minimized = ui.tree.root.findAllByType('Touchable').find(node => node.props.accessibilityLabel === `${tr('tasks.editor.edit_task')}: Math`);
  await act(async () => minimized.props.onPress());
  assert.equal(sheet().props.visible, true);
  assert.equal(input().props.value, 'Read chapter');

  await act(async () => input().props.onChangeText('Updated chapter'));
  assert.equal(sheet().props.onMinimize, undefined);
  await act(async () => sheet().props.onRequestClose());
  assert.equal(ui.calls.choices.length, 1);
  assert.equal(input().props.value, 'Updated chapter');
  assert.deepEqual(ui.calls.closed, []);
});

test('dialog and non-minimizable task editors keep their close handlers', async t => {
  for (const props of [{ usesDialogs: true }, { allowMinimize: false }]) {
    const ui = await mount(t, { presentation: 'sheet', ...props });
    const { onMinimize, onRequestClose } = ui.tree.root.findByType('Sheet').props;
    assert.equal(onMinimize, undefined);
    await act(async () => onRequestClose());
    assert.deepEqual(ui.calls.closed, ['close']);
  }
});

test('the actual date and the optional subject are adjacent shortcuts, leaving Save as the primary action', async t => {
  const ui = await mount(t, { task: { text: 'Read', lessonRef: { date: '2026-12-16', scheduleId: 's1' } } });
  const buttons = ui.tree.root.findAllByType('AppButton').filter(node => node.props.label);
  const [date, choose] = buttons;
  assert.match(date.props.label, /December 16/);
  assert.equal(date.props.accessibilityLabel, tr('tasks.editor.choose_same_subject_date') + ', ' + date.props.label);
  assert.equal(choose.props.label, tr('tasks.editor.choose_lesson_subject_date'));
  assert.equal(choose.props.variant, 'tinted');
  assert.equal(date.props.variant, 'tinted');
  assert.equal(choose.props.fullWidth, true);
  assert.equal(choose.props.color, date.props.color);
  assert.equal(choose.props.color, ui.theme.accentColor, 'without a linked class the buttons follow the theme accent');
});

test('with a linked class the shortcuts take the color of its subject', async t => {
  const task = { id: 't1', text: 'Read', subjectId: 'math', lessonRef: { scheduleId: 's1', subjectId: 'math', date: '2026-11-12', lessonIndex: 0, weekKey: 'week1' } };
  const ui = await mount(t, { task, subjects: [{ id: 'math', name: 'Math', color: 'red' }] });
  const buttons = ui.tree.root.findAllByType('AppButton').filter(node => node.props.color);
  assert.ok(buttons.length >= 1);
  const subject = themes.accentColors.red.toLowerCase();
  for (const button of buttons) assert.equal(tinycolor(button.props.color).toHexString(), tinycolor(subject).toHexString());
  assert.ok(buttons.some(node => node.props.variant === 'tinted'));
  assert.notEqual(buttons[0].props.color, ui.theme.accentColor);
  assert.ok(ui.tree.root.findAllByType('Text').some(node => node.props.children === tr('tasks.editor.linked_lesson_ready')));
  assert.equal(ui.tree.root.findAllByType('Text').some(node => node.props.children === tr('tasks.editor.linked_lesson_auto_ready')), false);

  const created = await mount(t, { task: { text: '', subjectId: 'math', lessonRef: task.lessonRef }, subjects: [{ id: 'math', name: 'Math', color: 'red' }] });
  assert.ok(created.tree.root.findAllByType('Text').some(node => node.props.children === tr('tasks.editor.linked_lesson_auto_ready')));
});

test('CalendarSheet stays unmounted until the date picker is opened', async t => {
  const ui = await mount(t, { presentation: 'sheet', task: null });
  assert.equal(ui.tree.root.findAllByType('Calendar').length, 0);
  const dateButton = dateAction(ui.tree);
  await act(async () => dateButton.props.onPress());
  const calendar = ui.tree.root.findByType('Calendar');
  assert.equal(calendar.props.visible, true);
  assert.equal(calendar.props.skipLabel, tr('common.today'));
  await act(async () => calendar.props.onClose());
  assert.equal(ui.tree.root.findAllByType('Calendar').length, 0);
});

test('a class can be unlinked from the main form without losing the date or links', async t => {
  const task = { id: 't1', text: 'Read', subjectId: 'math', links: ['docs'],
    lessonRef: { scheduleId: 's1', subjectId: 'math', date: '2026-12-12', lessonIndex: 0, start: '10:00' } };
  const { tree, calls, panel, keyEvent } = await mount(t, { task });
  const unlink = tree.root.findAllByType('IconButton').find(button => button.props.accessibilityLabel === tr('tasks.editor.detach_lesson_occurrence'));
  await act(async () => unlink.props.onPress());
  assert.equal(panel().props.contentKey, 's1:t1:main');
  assert.match(dateAction(tree).props.label, /December 12/);
  assert.equal(calls.saved.length, 0);
  await act(async () => panel().props.onKeyDown(keyEvent('Enter', { ctrlKey: true })));
  const saved = calls.saved[0].task;
  assert.equal(saved.subjectId, null);
  assert.deepEqual(saved.lessonRef, { scheduleId: 's1', date: '2026-12-12' });
  assert.deepEqual(saved.links, ['docs']);
  assert.equal(task.lessonRef.lessonIndex, 0);
});

test('new tasks and Today use the planner date while edits carry device timestamps', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 16, 12).getTime() });
  const plannerClock = load('src/config/development/screenshotMode.js', {
    '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
  });
  plannerClock.setScreenshotOptions({ frozenAt: new Date(2026, 9, 26, 9).getTime() });
  const { tree, panel, calls, keyEvent } = await mount(t, { plannerClock, task: { text: 'Read' } });
  assert.match(dateAction(tree).props.label, /October 26/);
  await act(async () => dateAction(tree).props.onPress());
  await act(async () => tree.root.findByType('Calendar').props.onDateSelect(new Date(2026, 9, 30)));
  assert.match(dateAction(tree).props.label, /October 30/);
  await act(async () => dateAction(tree).props.onPress());
  await act(async () => tree.root.findByType('Calendar').props.onSkip());
  await act(async () => panel().props.onKeyDown(keyEvent('Enter', { ctrlKey: true })));
  assert.equal(calls.saved[0].task.lessonRef.date, '2026-10-26');
  assert.equal(calls.saved[0].task.updatedAt, Date.now());
});

test('changing the date keeps the assigned subject even if it has no scheduled slots', async t => {
  const { tree, panel, calls, keyEvent } = await mount(t);
  await act(async () => dateAction(tree).props.onPress());
  await act(async () => tree.root.findByType('Calendar').props.onDateSelect(new Date(2026, 11, 19)));
  await act(async () => panel().props.onKeyDown(keyEvent('Enter', { ctrlKey: true })));
  assert.equal(calls.saved[0].task.subjectId, 'math');
  assert.deepEqual(calls.saved[0].task.lessonRef, { scheduleId: 's1', subjectId: 'math', date: '2026-12-19' });
});

test('the link picker keeps the search name, pending choices and scroll position through edits', async t => {
  const { tree, calls, panel, keyEvent } = await mount(t, { leaveDecisions: [false, true] });
  const picker = () => tree.root.findByType('Picker').props;
  const link = () => tree.root.findByType('LinkEditor').props;
  await act(async () => tree.root.findByType('Scroll').props.onScroll({ nativeEvent: { contentOffset: { y: 540 } } }));
  await act(async () => tree.root.findAllByType('Row').find(row => row.props.label === tr('tasks.editor.attach_links')).props.onPress());
  await act(async () => picker().onAdd('Slides', ['docs']));
  const data = link().localLinkData;
  assert.equal(data.name, 'Slides');
  assert.equal(panel().props.title, tr('schedule.lesson_editor.new_link'));
  await act(async () => link().onDirtyChange(true));
  assert.equal(link().localLinkData, data);
  await act(async () => link().onBack());
  assert.equal(calls.confirms.length, 1);
  assert.equal(link().localLinkData, data);
  await act(async () => link().onBack());
  assert.deepEqual(picker().selectedValues, ['docs']);
  await act(async () => picker().onAdd('Slides', ['docs']));
  await act(async () => link().onSaveLocal({ ...link().localLinkData, url: 'https://example.com/slides' }));
  assert.deepEqual(picker().selectedValues, ['docs', 'generated']);
  await act(async () => picker().onSave(picker().selectedValues));
  assert.equal(tree.root.findByType('Scroll').props.contentOffset.y, 540);
  await act(async () => tree.root.findAllByType('Row').find(row => row.props.label === 'Slides').props.onPress());
  await act(async () => link().onBack());
  assert.equal(panel().props.contentKey, 's1:t1:main', 'an edit from the form returns directly to the form');
  await act(async () => panel().props.onKeyDown(keyEvent('Enter', { ctrlKey: true })));
  assert.deepEqual(calls.saved[0].task.links, ['docs', 'generated']);
});

test('a blank task exposes the checklist, reminders, priority and repeat controls before any taps', async t => {
  for (const presentation of ['sheet', 'panel']) {
    const { tree, calls, keyEvent } = await mount(t, { presentation, task: null, isPremium: true });
    const input = () => tree.root.findAllByType('Input').find(row => row.props.multiline);
    assert.equal(tree.root.findAllByType('Row').some(row => row.props.label === tr('study.details')), false);
    const step = tree.root.findAllByType('Row').find(row => row.props.label === tr('study.add_step'));
    assert.equal(step.props.disabled, false);
    assert.equal(tree.root.findAllByType('Tabs')[0].props.activeTab, 'normal');
    assert.equal(remindersIn(tree).length, 5);
    const weekly = () => tree.root.findAllByType('Pressable').find(row => row.props.accessibilityLabel === tr('study.repeat_7'));
    await act(async () => weekly().props.onPress());
    assert.equal(weekly().props.accessibilityState.checked, true);
    await act(async () => remindersIn(tree)[1].props.onPress());
    assert.equal(remindersIn(tree)[1].props['aria-checked'], true);
    await act(async () => step.props.onPress());
    const subtask = tree.root.findAllByType('Input').find(row => row.props.accessibilityLabel === tr('study.step', { index: 1 }));
    await act(async () => subtask.props.onChangeText('Take notes'));
    await act(async () => input().props.onChangeText('Study'));
    await act(async () => input().props.onKeyPress(keyEvent('Enter', { ctrlKey: true, nativeEvent: { isComposing: true } })));
    assert.equal(calls.saved.length, 0);
    const submit = keyEvent('Enter', { ctrlKey: true });
    await act(async () => input().props.onKeyPress(submit));
    assert.equal(submit.defaultPrevented, true);
    assert.equal(calls.saved[0].task.repeatDays, 7);
    assert.equal(calls.saved[0].task.subtasks[0].title, 'Take notes');
    assert.deepEqual(calls.saved[0].task.reminderMinutes, [60]);
  }
});

test('a linked class in the task editor follows the selected clock', () => {
  const { formatLessonRefLabel } = load('src/utils/taskLessonLinking.js');
  const { getTimeFormat } = load('src/utils/timeFormat.js');
  const ref = { scheduleId: 's1', weekKey: 'week1', start: '12:00', end: '13:25' };
  assert.equal(formatLessonRefLabel(ref, 'en', getTimeFormat(false)), 'week1 · 12:00 PM – 1:25 PM');
  assert.equal(formatLessonRefLabel(ref, 'en', getTimeFormat(true)), 'week1 · 12:00 – 13:25');
});

test('resolveOccurrenceFromLessonRef skips date-only refs and next-occurrence helpers return exact filtered matches', () => {
  const linking = load('src/utils/taskLessonLinking.js');
  const multiWeek = {
    id: 's-multi',
    repeat: 2,
    start_time: '08:30',
    duration: 45,
    breaks: [10],
    starting_week: '2026-08-24',
    subjects: [
      { id: 'math', name: 'Math' },
      { id: 'phys', name: 'Physics' },
    ],
    schedule: [
      {
        week1: [
          { subjectId: 'phys', timeMode: 'slot', slotNumber: 1 },
          { subjectId: 'math', timeMode: 'slot', slotNumber: 2, recurrence: { id: 'math-mon', mode: 'all', weeks: [1, 2] } },
        ],
        week2: [
          { subjectId: 'phys', timeMode: 'slot', slotNumber: 1 },
          { subjectId: 'math', timeMode: 'slot', slotNumber: 2, recurrence: { id: 'math-mon', mode: 'all', weeks: [1, 2] } },
        ],
      },
      { week1: [], week2: [] },
      {
        week1: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }],
        week2: [],
      },
      { week1: [], week2: [] },
      { week1: [], week2: [] },
      { week1: [], week2: [] },
      { week1: [], week2: [] },
    ],
  };

  assert.equal(
    linking.resolveOccurrenceFromLessonRef(multiWeek, { scheduleId: 's-multi', subjectId: 'math', date: '2026-08-24' }),
    null,
    'date-only refs must return null without matching a class',
  );
  const resolved = linking.resolveOccurrenceFromLessonRef(multiWeek, {
    scheduleId: 's-multi',
    subjectId: 'math',
    date: '2026-08-24',
    weekKey: 'week1',
    dayIndex: 0,
    lessonIndex: 1,
  });
  assert.equal(resolved.subjectId, 'math');
  assert.equal(resolved.subject.name, 'Math');
  assert.equal(resolved.timeInfo.start, '09:25');

  const nextGroup = linking.findNextLessonGroupOccurrence(multiWeek, 'math', new Date(2026, 7, 24, 9, 30));
  assert.equal(linking.getLocalISODate(nextGroup.date), '2026-08-26');
  assert.equal(nextGroup.subjectId, 'math');
  assert.equal(nextGroup.timeInfo.start, '08:30');

  const nextSame = linking.findNextSameLessonOccurrence(
    multiWeek,
    { subjectId: 'math', index: 0, timeInfo: { start: '08:30', end: '09:15' } },
    new Date(2026, 7, 26),
    new Date(2026, 7, 26, 8, 0),
  );
  assert.equal(linking.getLocalISODate(nextSame.date), '2026-08-31');
  assert.equal(nextSame.weekKey, 'week2');
  assert.equal(nextSame.subjectId, 'math');
  assert.equal(nextSame.timeInfo.start, '09:25');
});

test('the shared minimized bar cancels an active animation when the editor unmounts', async () => {
  const active = [];
  const animation = () => {
    const state = {
      start(callback) { state.finish = callback; },
      stop() { state.stopped = true; },
    };
    active.push(state);
    return state;
  };
  const Bar = load('src/components/ui/MinimizedEditorBar.jsx', {
    'react-native': {
      Animated: { Value: class { interpolate() {} }, View: 'AnimatedView', spring: animation, timing: animation },
      Platform: { OS: 'android', select: values => values.default },
      StyleSheet: { create: styles => styles, absoluteFill: {} },
      Text: 'Text', TouchableOpacity: 'Touchable', View: 'View',
    },
    '@react-navigation/native': {},
    'phosphor-react-native': { CheckCircle: 'Check', XCircle: 'Close' },
    './AppBlur': 'Blur',
  }).default;
  const ref = React.createRef();
  let tree, dismissals = 0;
  await act(async () => {
    tree = create(React.createElement(Bar, {
      ref, spring: true, title: 'Task', subtitle: 'Math', closeLabel: 'Close', icon: 'Pencil', themeColors: themes.getColors('light', 'blue'),
    }));
  });
  await act(async () => ref.current.dismiss(() => dismissals++));
  assert.equal(active[0].stopped, true);
  await act(async () => tree.unmount());
  assert.equal(active[1].stopped, true);
  active[1].finish({ finished: true });
  assert.equal(dismissals, 0);
});

test('above the native tab bar the minimized bar becomes its bottom accessory', async () => {
  const options = [];
  const navigation = { setOptions: next => options.push(next) };
  const Bar = load('src/components/ui/MinimizedEditorBar.jsx', {
    'react-native': {
      Animated: { Value: class {}, View: 'AnimatedView' },
      Easing: {},
      Platform: { OS: 'ios', select: values => values.ios },
      StyleSheet: { create: styles => styles, absoluteFill: {} },
      Text: 'Text', TouchableOpacity: 'Touchable', View: 'View',
    },
    '@react-navigation/native': { useNavigation: () => navigation },
    'phosphor-react-native': { CheckCircle: 'Check', XCircle: 'Close' },
    './AppBlur': 'Blur',
  }).default;
  const ref = React.createRef();
  const props = { ref, tabBarAccessory: true, title: 'Task', closeLabel: 'Close', icon: 'Pencil', themeColors: themes.getColors('light', 'blue') };
  let tree, accessory;
  await act(async () => { tree = create(React.createElement(Bar, { ...props, subtitle: 'Math' })); });
  assert.equal(tree.toJSON(), null);
  assert.equal(options.length, 1);
  await act(async () => { accessory = create(options[0].bottomAccessory({ placement: 'regular' })); });
  assert.equal(accessory.root.findByProps({ accessibilityRole: 'button', accessibilityLabel: 'Task: Math' }).type, 'Touchable');

  await act(async () => tree.update(React.createElement(Bar, { ...props, subtitle: 'Physics' })));
  assert.equal(options.length, 1, 'content updates do not reset the screen options');
  assert.ok(accessory.root.findByProps({ accessibilityLabel: 'Task: Physics' }));

  let dismissed = false;
  ref.current.dismiss(() => { dismissed = true; });
  assert.equal(dismissed, true);
  await act(async () => tree.unmount());
  assert.deepEqual(options.at(-1), { bottomAccessory: undefined });
  await act(async () => accessory.unmount());
});

test('native tabs keep one accessory and switch its controls at once', async t => {
  const options = {};
  const navigation = { setOptions: next => Object.assign(options, next) };
  const { default: Bar } = load('src/components/ui/NativeTabBarAccessory.jsx', {
    'react-native': { View: 'Host', StyleSheet: { create: styles => styles } },
    '@react-navigation/native': { useNavigation: () => navigation },
  });
  const register = async name => {
    let tree;
    await act(async () => { tree = create(React.createElement(Bar, {}, React.createElement(name))); });
    t.after(() => act(async () => tree.unmount()));
    return options.bottomAccessory;
  };
  const task = await register('Task');
  const lesson = await register('Lesson');
  let bar;
  const select = render => act(async () => {
    if (bar) bar.update(render());
    else bar = create(render());
  });
  const shown = () => bar.root.findAll(node => ['Task', 'Lesson'].includes(node.type)).map(node => node.type);
  await select(task);
  t.after(() => act(async () => bar.unmount()));
  assert.deepEqual(shown(), ['Task']);
  await select(lesson);
  assert.deepEqual(shown(), ['Lesson']);
});

test('the Premium editor saves checklist state, priority, tags and reminder offsets without mutating the source', async t => {
  const original = { id: 'task', text: 'Read', priority: 'normal', subtasks: [{ id: 'sub', title: 'Book', completed: false }] };
  const { tree, calls, panel } = await mount(t, { isPremium: true, task: original });
  const input = key => tree.root.findAllByType('Input').find(item => item.props.accessibilityLabel === tr(key));
  const check = tree.root.findAllByType('IconButton').find(item => item.props.accessibilityLabel === 'Mark “Book” as done');
  await act(async () => check.props.onPress());
  await act(async () => tree.root.findAllByType('Tabs')[0].props.onTabPress('high'));
  await act(async () => input('study.tags').props.onChangeText('bio, weekly, bio'));
  await act(async () => input('study.estimate').props.onChangeText('65'));
  const offset = remindersIn(tree)[0];
  await act(async () => offset.props.onPress());
  await act(async () => tree.root.findAllByType('Row').find(row => row.props.label === tr('study.focus')).props.onPress());
  assert.equal(tree.root.findByType('FocusPanel').props.task.id, 'task');
  const save = React.Children.toArray(panel().props.footer.props.children).find(element => element.props.label === tr('common.save'));
  await act(async () => save.props.onPress());
  const saved = calls.saved[0].task;
  assert.equal(saved.subtasks[0].completed, true);
  assert.equal(original.subtasks[0].completed, false);
  assert.equal(saved.priority, 'high');
  assert.deepEqual(saved.tags, ['bio', 'weekly']);
  assert.equal(saved.estimatedMinutes, 65);
  assert.deepEqual(saved.reminderMinutes, [15]);
});

test('the Free editor keeps existing Premium fields when basic text changes', async t => {
  const task = { id: 'task', text: 'Original', repeatDays: 7, reminderMinutes: [15, 60], subtasks: [{ id: 'sub', title: 'Book', completed: false }] };
  const { tree, calls, panel } = await mount(t, { task });
  assert.ok(tree.root.findAllByType('Group').some(group => group.props.title === tr('study.details')));
  const check = tree.root.findAllByType('IconButton').find(item => item.props.accessibilityLabel === 'Mark “Book” as done');
  await act(async () => check.props.onPress());
  const reminders = () => remindersIn(tree);
  assert.equal(reminders()[2].props.disabled, true);
  await act(async () => reminders()[0].props.onPress());
  await act(async () => reminders()[2].props.onPress());
  await act(async () => tree.root.findAllByType('Input').find(i => i.props.value === 'Original').props.onChangeText('Updated'));
  const save = React.Children.toArray(panel().props.footer.props.children).find(element => element.props.label === tr('common.save'));
  await act(async () => save.props.onPress());
  assert.equal(calls.saved[0].task.text, 'Updated');
  assert.equal(calls.saved[0].task.repeatDays, 7);
  assert.deepEqual(calls.saved[0].task.subtasks, [{ ...task.subtasks[0], completed: true }]);
  assert.deepEqual(calls.saved[0].task.reminderMinutes, [180]);
  assert.equal(task.subtasks[0].completed, false);
});

test('task reminders request permission only for future offsets in an enabled schedule', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 16, 12).getTime() });
  for (const scenario of ['denied', 'disabled', 'passed']) {
    const task = {
      id: 'task', text: 'Read', lessonRef: { scheduleId: 's1', date: '2026-12-16',
        start: scenario === 'passed' ? '12:10' : '13:00' },
      subtasks: [{ id: 'sub', title: 'Book', completed: false }],
    };
    const { tree, calls } = await mount(t, { platform: 'ios', isPremium: true, task,
      notificationPreferences: { pushByType: { task_reminder: scenario !== 'disabled' } } });
    const offset = remindersIn(tree)[0];
    await act(async () => offset.props.onPress());
    assert.equal(!!calls.permissionRequested, scenario === 'denied');
    const key = scenario === 'passed' ? 'study.reminder_passed'
      : scenario === 'disabled' ? 'study.reminders_off' : 'settings.notifications.permission_denied';
    const labels = tree.root.findAllByType('Row').map(row => row.props.label);
    assert.ok(labels.includes(tr(key)), `${scenario} – ${labels.join(', ')}`);
  }
});
