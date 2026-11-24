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
  mod.require = name => {
    if (name in mocks) return mocks[name];
    if (!name.startsWith('.')) return original(name);
    const target = path.resolve(path.dirname(filename), name);
    const resolved = [target, target + '.js', target + '.jsx'].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
    return load(path.relative(root, resolved), mocks);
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

async function mount(t, { presentation = 'panel', task = { id: 't1', text: 'Read chapter', subjectId: 'math' }, platform = 'web', subjects, leaveDecisions = [], ...props } = {}) {
  const haptics = [];
  const source = subjects ? { ...schedule, subjects } : schedule;
  const calls = { saved: [], deleted: [], closed: [], confirms: [], choices: [], navigation: [] };
  class Value {
    constructor(value) { this.value = value; }
    setValue(value) { this.value = value; }
    interpolate() { return 0; }
  }
  const Editor = load('src/pages/Tasks/components/TaskEditor.jsx', {
    'react-native': {
      Animated: { Value, View: 'AnimatedView', timing: () => ({ start() {} }) },
      KeyboardAvoidingView: 'Keyboard',
      Platform: { OS: platform, select: options => options[platform] ?? options.default },
      StyleSheet: { create: styles => styles, hairlineWidth: 1, absoluteFill: {} },
      Text: 'Text',
      TouchableOpacity: 'Touchable',
      View: 'View',
    },
    'phosphor-react-native': new Proxy({}, { get: (_target, name) => name === '__esModule' ? false : name }),
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 20 }) },
    '@react-navigation/native': { useNavigation: () => ({ dispatch: action => calls.navigation.push(action) }), usePreventRemove() {} },
    'expo-crypto': { randomUUID: () => 'generated' },
    '../../../components/ui/AppTextInput': 'Input',
    '../../../components/CalendarSheet/CalendarSheet': 'Calendar',
    '../../../components/ui/AppBlur': 'Blur',
    '../../../components/ui/AppButton': host('AppButton'),
    '../../../components/attachments/AttachmentManager': 'Attachments',
    '../../../components/ui/BottomSheet': { __esModule: true, default: host('Sheet'), SheetScrollView: host('Scroll') },
    '../../../components/ui/GradientBackground': host('Gradient'),
    '../../../components/ui/IconButton': host('IconButton'),
    '../../../components/ui/SidePanel': host('SidePanel'),
    '../../../components/ui/SettingsKit/SettingsActionRow': 'ActionRow',
    '../../../components/ui/SettingsKit/SettingsGroup': host('Group'),
    '../../../components/ui/SettingsKit/SettingsRow': 'Row',
    '../../../context/ScheduleProvider': {
      useScheduleData: () => ({ global: { theme: ['light', 'blue'], fileLibrary: [] }, schedule: source, schedules: [source], lang: 'en', user: null }),
      useScheduleActions: () => ({ setGlobalDraft() {} }),
    },
    '../../../context/AppDialogContext': { useAppDialog: () => ({ confirm: async options => { calls.confirms.push(options); return true; }, choose: async options => { calls.choices.push(options); return leaveDecisions.shift() ?? null; }, alert() {} }) },
    '../../../config/subjectIcons': { getIconComponent: () => null },
    '../../../utils/haptics': { triggerHaptic: name => haptics.push(name) },
    '../../../hooks/useReducedMotionPreference': () => false,
    '../../../services/attachmentService': {
      deleteLocalAttachmentCaches: async () => {},
      MAX_ACCOUNT_ATTACHMENT_STORAGE_BYTES: 1,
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
  assert.equal(save.props.loading, false);
  assert.ok(footer.some(element => !element.props.label && flat(element.props.style).flex === 1), 'a spacer pushes save to the end');
  await act(async () => remove.props.onPress());
  assert.equal(ui.calls.confirms.length, 1);
  assert.equal(ui.calls.confirms[0].destructive, true);
  assert.equal(ui.calls.deleted.length, 1);
  assert.equal(ui.calls.deleted[0][1].id, 't1');
  assert.deepEqual(ui.calls.closed, ['close']);
  await act(async () => save.props.onPress());
  assert.equal(ui.calls.saved.length, 1);
  assert.equal(ui.calls.saved[0].task.text, 'Read chapter');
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

test('the phone sheet keeps its own header, save control and bottom sheet', async t => {
  const ui = await mount(t, { presentation: 'sheet' });
  assert.equal(ui.tree.root.findAllByType('SidePanel').length, 0);
  const sheet = ui.tree.root.findByType('Sheet');
  assert.equal(sheet.props.testID, 'task-editor-sheet');
  let header;
  await act(async () => { header = create(sheet.props.header); });
  t.after(async () => act(async () => header.unmount()));
  const labels = header.root.findAllByType('Touchable').map(node => node.props.accessibilityLabel);
  assert.ok(labels.includes(tr('common.cancel')));
  assert.ok(labels.includes(tr('common.save')));
  assert.equal(ui.tree.root.findAllByType('ActionRow').length, 1, 'the sheet still offers delete as a settings row');
});

test('the lesson shortcuts are shared buttons: primary to pick a class, secondary for the date', async t => {
  const ui = await mount(t, { task: null });
  const buttons = ui.tree.root.findAllByType('AppButton').filter(node => node.props.label);
  const choose = buttons.find(node => node.props.label === tr('tasks.editor.choose_lesson_subject_date'));
  const date = buttons.find(node => node.props.label === tr('tasks.editor.choose_same_subject_date'));
  assert.ok(choose && date);
  assert.equal(choose.props.variant, 'primary');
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
});
