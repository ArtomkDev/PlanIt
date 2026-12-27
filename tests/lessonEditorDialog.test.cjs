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
const themes = require('../src/config/themes.js').default;
const { BAR_HEIGHT } = require('../src/config/layoutMetrics.js');
const { CONTROL_HEIGHT, RADIUS, SURFACE, TYPE } = require('../src/config/uiTokens.js');
const i18n = require('../src/utils/i18n.js');

const colors = themes.getColors('light', 'blue');
const tr = (key, params) => i18n.t(key, 'uk', params);

function load(relative, mocks = {}) {
  const filename = path.resolve(root, relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (name in mocks) return mocks[name];
    if (name === 'expo-crypto') return require('node:crypto');
    if (name.endsWith('/ui/AppTextInput')) return 'Input';
    if (name.endsWith('/ui/AppDateTimePicker')) return 'TimePicker';
    if (!name.startsWith('.')) return original(name);
    const target = path.resolve(path.dirname(filename), name);
    const resolved = [target, target + '.js', target + '.jsx'].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
    return load(path.relative(root, resolved), mocks);
  };
  if (!compiled.has(filename)) compiled.set(filename, babel.transformFileSync(filename).code);
  mod._compile(compiled.get(filename), filename);
  return mod.exports;
}

const flat = style => Object.assign({}, ...[].concat(typeof style === 'function' ? style({}) : style).flat(Infinity).filter(Boolean));
const press = node => act(async () => node.props.onPress());
const byLabel = (rootNode, label) => rootNode.findAllByType('Button').find(node => node.props.accessibilityLabel === label);
const noop = () => {};

function baseMocks(os = 'ios') {
  const triggerHaptic = noop;
  return {
    'react-native': {
      Modal: 'Modal', View: 'View', Text: 'Text', TextInput: 'Input', Pressable: 'Button', TouchableOpacity: 'Button',
      KeyboardAvoidingView: 'Keyboard', Platform: { OS: os, select: values => values[os] ?? values.default }, Keyboard: { dismiss: noop },
      Animated: { Value: class { stopAnimation() {} setValue() {} }, View: 'AnimatedView' },
      StyleSheet: { create: styles => styles, hairlineWidth: 1, absoluteFill: {} },
    },
    '../../LessonScopeSelector': 'ScopeSelector',
    'phosphor-react-native': new Proxy({}, { get: (_, key) => key }),
    'react-native-svg': { __esModule: true, default: 'Svg', Circle: 'Circle', Defs: 'Defs', LinearGradient: 'LinearGradient', Path: 'Path', Stop: 'Stop' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 24 }) },
    '@react-native-community/datetimepicker': 'TimePicker',
    './MorphingLoader': 'Loader',
    '../MorphingLoader': 'Loader',
    './AppGlass': { __esModule: true, default: props => React.createElement('AppGlass', props, props.children) },
    '../../utils/haptics': { triggerHaptic },
    '../../../utils/haptics': { triggerHaptic },
    '../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'uk' }) },
  };
}

// The screen under the editor: MainScreen with the real shared buttons and the dialog stubbed.
function loadMain(dialog) {
  return load('src/pages/Schedule/components/LessonEditor/screens/MainScreen.jsx', {
    ...baseMocks(),
    '../../../../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'uk', global: {} }) },
    '../../../../../context/AppDialogContext': { useAppDialog: () => dialog },
    '../../../../../utils/haptics': { triggerHaptic: noop },
    '../../../../../components/ui/BottomSheet': { SheetScrollView: 'Scroll' },
    '../../../../../components/ui/TabSwitcher': 'Tabs',
    '../../../../../components/ui/SettingsKit/SettingsGroup': props => React.createElement('Group', {}, props.headerRight, props.children),
    '../../../../../components/ui/GradientBackground': 'Gradient',
    '../../../../../components/ui/EdgeGradientScrim': { __esModule: true, default: 'Scrim', HEADER_FADE_EXTENT: 48 },
    '../../../../../components/attachments/AttachmentManager': 'Attachments',
    '../../../../../config/subjectIcons': { getIconComponent: () => 'SubjectIcon' },
    '../../../../../hooks/useNotificationAccess': () => ({ enableNotifications: async () => true }),
  }).default;
}

const mainProps = (overrides = {}) => ({
  themeColors: colors, selectedSubjectId: 'math', currentSubject: { id: 'math', name: 'Math' }, gradients: [],
  scopes: { type: 'global', location: 'global', people: 'local', materials: 'global', attachments: 'local' },
  instanceData: { timeMode: 'slot', slotNumber: 1 }, defaultTime: { start: '09:00', end: '10:00' }, recurrenceSelection: { mode: 'all', weeks: [1] },
  scheduleRepeat: 1, currentWeekNumber: 1, getScopedValue: () => 'Value', onScopedFieldChange() {}, getLabel: (_, id) => id, getArrayData: () => ({ array: [] }),
  setActivePicker: noop, onDirectEdit: noop, attachments: [], timeSlots: [{ number: 2, start: '10:00', end: '11:20', occupied: true }], onSlotChange: noop, ...overrides,
});

const conflict = { slotNumber: 2, canSwap: true, conflicts: [{ lesson: { subjectId: 'math' } }], signature: 'one' };

async function mountMain(t, dialog, props, wrap = element => element) {
  const Main = loadMain(dialog);
  let tree;
  await act(async () => { tree = create(wrap(React.createElement(Main, mainProps(props)))); });
  t.after(async () => act(async () => { try { tree.unmount(); } catch { /* already unmounted */ } }));
  return { tree, Main };
}

test('an occupied slot is decided in the shared dialog with the existing texts; replacing is marked destructive', async t => {
  const asked = [], actions = [];
  await mountMain(t, { choose: async options => { asked.push(options); return 'swap'; } }, { isEditing: true, slotConflict: { ...conflict, canSwap: false }, onConflictResolution: action => actions.push(action) });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].title, tr('schedule.lesson_editor.slot_occupied_title', { number: 2 }));
  assert.equal(asked[0].message, ['math', tr('schedule.lesson_editor.slot_occupied_hint'), tr('schedule.lesson_editor.slot_swap_unavailable')].join('\n\n'));
  assert.deepEqual(asked[0].options, [
    { label: tr('schedule.lesson_editor.place_beside'), value: 'overlap', primary: true },
    { label: tr('schedule.lesson_editor.slot_replace'), value: 'replace', destructive: true },
  ]);
  assert.equal(asked[0].cancelLabel, tr('schedule.lesson_editor.slot_cancel'));
  assert.deepEqual(actions, ['swap'], 'the chosen value goes to onConflictResolution unchanged');
});

test('swap is offered only when possible; closing the dialog or choosing the cancel button keeps the timing', async t => {
  const asked = [], actions = [];
  const answers = [null, undefined];
  await mountMain(t, { choose: async options => { asked.push(options); return answers.shift(); } }, { slotConflict: conflict, onConflictResolution: action => actions.push(action) });
  assert.deepEqual(asked[0].options.map(option => option.value), ['overlap', 'swap', 'replace']);
  assert.equal(asked[0].message.includes(tr('schedule.lesson_editor.slot_swap_unavailable')), false);
  assert.deepEqual(actions, ['cancel']);
  await mountMain(t, { choose: async options => { asked.push(options); return answers.shift(); } }, { slotConflict: { ...conflict, signature: 'two' }, onConflictResolution: action => actions.push(action) });
  assert.deepEqual(actions, ['cancel', 'cancel']);
});

test('a new class has no earlier time to trade, so the dialog does not explain a missing swap', async t => {
  const asked = [];
  await mountMain(t, { choose: async options => { asked.push(options); return null; } }, { slotConflict: { ...conflict, canSwap: false }, onConflictResolution() {} });
  assert.equal(asked[0].message, ['math', tr('schedule.lesson_editor.slot_occupied_hint')].join('\n\n'));
});

test('no dialog without a conflict, and no draw of the old modal or its hand-made buttons', async t => {
  const asked = [];
  const { tree } = await mountMain(t, { choose: async options => asked.push(options) }, { slotConflict: null });
  assert.equal(asked.length, 0);
  assert.equal(tree.root.findAllByType('Modal').length, 0);
});

test('a late answer is ignored once the conflict is gone or the screen is closed, and a strict double effect answers once', async t => {
  const actions = [];
  let answer;
  const dialog = { choose: () => new Promise(resolve => { answer = resolve; }) };
  const { tree, Main } = await mountMain(t, dialog, { slotConflict: conflict, onConflictResolution: action => actions.push(action) });
  await act(async () => tree.update(React.createElement(Main, mainProps({ slotConflict: null, onConflictResolution: action => actions.push(action) }))));
  await act(async () => answer('replace'));
  assert.deepEqual(actions, [], 'the conflict was cleared before the answer');

  const closed = await mountMain(t, dialog, { slotConflict: { ...conflict, signature: 'closing' }, onConflictResolution: action => actions.push(action) });
  await act(async () => closed.tree.unmount());
  await act(async () => answer('swap'));
  assert.deepEqual(actions, [], 'the screen was closed before the answer');

  const asked = [];
  await mountMain(t, { choose: async () => { asked.push(1); return 'swap'; } }, { slotConflict: { ...conflict, signature: 'strict' }, onConflictResolution: action => actions.push(action) },
    element => React.createElement(React.StrictMode, null, element));
  assert.ok(asked.length >= 1);
  assert.deepEqual(actions, ['swap']);
});

function editorMocks({ os, windowClass, supportsWideLayout, schedule }) {
  function Sheet({ ref, children, header, ...props }) {
    React.useImperativeHandle(ref, () => ({ close: props.onClose }));
    return React.createElement('Sheet', props, header, children);
  }
  const date = new Date(2026, 10, 2);
  return {
    ...baseMocks(os),
    '@react-navigation/native': { useNavigation: () => ({ dispatch: noop }), usePreventRemove: noop },
    '../../../context/ScheduleProvider': {
      useScheduleData: () => ({ lang: 'uk', global: {}, schedule }),
      useScheduleActions: () => ({ setScheduleDraft: noop }),
    },
    '../../../context/DayScheduleProvider': { useDaySchedule: () => ({ getDayIndex: () => 0, calculateCurrentWeek: () => 1, currentDate: date }) },
    '../../../context/AppDialogContext': { useAppDialog: () => ({ alert: noop, confirm: async () => false, choose: async () => null }) },
    '../../../hooks/useWindowClass': () => ({ windowClass, isShort: false, supportsWideLayout }),
    '../../../components/SubjectMark': 'SubjectMark',
    '../../../hooks/useReducedMotionPreference': () => true,
    '../../../services/attachmentService': {
      normalizeAttachmentLibrary: value => value || [], normalizeAttachmentDraftList: value => value || [], resolveAttachmentList: value => value,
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
  };
}

async function mountEditor(t, options) {
  const schedule = {
    start_time: '09:00', duration: 45, slotDurations: [45], repeat: 1,
    subjects: [{ id: 'math', name: 'Math', color: '#111111' }],
    schedule: [{ week1: [{ subjectId: 'math', timeMode: 'slot', slotNumber: 1 }] }],
  };
  const Editor = load('src/pages/Schedule/components/LessonEditor.jsx', editorMocks({ ...options, schedule })).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Editor, { lesson: { subjectId: 'math', index: 0 }, onClose: noop, onDelete: noop })); });
  t.after(async () => act(async () => tree.unmount()));
  return tree;
}

const headerOf = tree => tree.root.findAll(node => node.type === 'View' && flat(node.props.style).borderBottomColor === colors.borderColor)[0];
const iconOf = (node, name) => node.findAll(child => child.type === name)[0];

test('a wide editor dialog uses the shared surface: no own radius, border, height or scrim, and the medium dialog width', async t => {
  const tree = await mountEditor(t, { os: 'web', windowClass: 'large', supportsWideLayout: true });
  const sheet = tree.root.findByType('Sheet').props;
  assert.equal(sheet.maxWidth, SURFACE.dialogWidth.md);
  assert.equal(sheet.wideDialog, true);
  assert.equal(sheet.backdropOpacity, undefined);
  assert.equal(sheet.sheetStyle, undefined);

  const medium = await mountEditor(t, { os: 'web', windowClass: 'medium', supportsWideLayout: true });
  assert.equal(medium.root.findByType('Sheet').props.wideDialog, false);
  assert.equal(medium.root.findByType('Sheet').props.maxWidth, SURFACE.dialogWidth.md);
});

test('the dialog header is a 60px bar with the shared title style, the Esc close button and shared back button', async t => {
  const tree = await mountEditor(t, { os: 'web', windowClass: 'large', supportsWideLayout: true });
  const header = flat(headerOf(tree).props.style);
  assert.deepEqual([header.minHeight, header.paddingVertical, header.paddingHorizontal, header.gap], [BAR_HEIGHT, 8, 16, 8]);
  assert.deepEqual([header.paddingLeft, header.paddingRight, header.paddingBottom], [undefined, undefined, undefined]);
  const title = flat(tree.root.findAllByProps({ accessibilityRole: 'header' })[0].props.style);
  assert.deepEqual([title.fontSize, title.fontWeight, title.lineHeight], [TYPE.title.fontSize, TYPE.title.fontWeight, TYPE.title.lineHeight]);

  const close = byLabel(tree.root, tr('common.close'));
  assert.deepEqual([flat(close.props.style).width, flat(close.props.style).height, flat(close.props.style).borderRadius], [CONTROL_HEIGHT.md, CONTROL_HEIGHT.md, RADIUS.control]);
  assert.equal(close.props['aria-keyshortcuts'], 'Escape');
  assert.ok(close.findAllByType('Text').some(text => text.props.children === 'Esc'));
  assert.equal(iconOf(close, 'X').props.size, 18);

  await act(async () => tree.root.findByType('MainForm').props.onEditSubjectColor());
  assert.equal(tree.root.findByType('ColorForm').props.split, true);
  const back = byLabel(tree.root, tr('common.back'));
  assert.deepEqual([flat(back.props.style).width, flat(back.props.style).height, flat(back.props.style).borderRadius], [CONTROL_HEIGHT.md, CONTROL_HEIGHT.md, RADIUS.control]);
  assert.equal(iconOf(back, 'CaretLeft').props.size, 22);
  const paneHeaders = tree.root.findAll(node => node.type === 'View' && flat(node.props.style).borderBottomColor === colors.borderColor);
  assert.equal(paneHeaders.length, 2, 'the pane has its own header beside the editor header');
  for (const bar of paneHeaders) assert.equal(flat(bar.props.style).minHeight, BAR_HEIGHT);
});

test('on iOS the sheet header aligns with the form and uses equally sized glass controls', async t => {
  const tree = await mountEditor(t, { os: 'ios', windowClass: 'compact', supportsWideLayout: false });
  const header = flat(headerOf(tree).props.style);
  assert.deepEqual([header.paddingLeft, header.paddingRight, header.paddingBottom, header.gap], [16, 16, 8, 8]);
  assert.equal(header.minHeight, undefined);
  assert.equal(header.paddingVertical, undefined);
  const close = byLabel(tree.root, tr('common.close'));
  assert.equal(header.flexDirection, 'row');
  assert.equal(byLabel(headerOf(tree).children.at(-1), tr('common.close')), close);
  assert.equal(close.props['aria-keyshortcuts'], undefined);
  assert.equal(close.findAllByType('Text').length, 0);
  assert.equal(flat(close.props.style).width, CONTROL_HEIGHT.md);
  assert.equal(close.findByType('AppGlass').props.variant, 'control');
  assert.equal(tree.root.findByType('Sheet').props.sheetStyle, undefined);

  await act(async () => tree.root.findByType('MainForm').props.onEditSubjectColor());
  const children = headerOf(tree).children.map(child => child.props.accessibilityLabel ?? child.type);
  assert.deepEqual(children, [tr('common.back'), 'View'], 'back leads the title; the close button is gone');
  const back = byLabel(tree.root, tr('common.back'));
  assert.equal(flat(back.props.style).width, CONTROL_HEIGHT.md);
  assert.equal(back.findByType('AppGlass').props.variant, 'control');
});

test('finishing a slot time uses the shared large primary button and returns to the main screen', async t => {
  const tree = await mountEditor(t, { os: 'ios', windowClass: 'compact', supportsWideLayout: false });
  await act(async () => tree.root.findByType('MainForm').props.onEditSlot(1));
  const done = byLabel(tree.root, tr('common.done'));
  const style = flat(done.props.style);
  assert.deepEqual([style.backgroundColor, style.minHeight, style.borderRadius, style.alignSelf], [colors.accentColor, CONTROL_HEIGHT.lg, RADIUS.button, 'stretch']);
  assert.equal(flat(done.findByType('Text').props.style).color, colors.textOnAccent);
  await press(done);
  assert.ok(tree.root.findByType('MainForm'));
});

test('the phone stays at full height across the main form, colors, gradients and icons', async t => {
  const tree = await mountEditor(t, { os: 'ios', windowClass: 'compact', supportsWideLayout: false });
  const snapPoints = () => tree.root.findByType('Sheet').props.snapPoints;
  assert.deepEqual(snapPoints(), ['100%']);
  await act(async () => tree.root.findByType('MainForm').props.onEditSubjectColor());
  assert.deepEqual(snapPoints(), ['100%']);
  await act(async () => tree.root.findByType('ColorForm').props.onAddGradient());
  assert.ok(tree.root.findByType('GradientForm'));
  assert.deepEqual(snapPoints(), ['100%']);
  await press(byLabel(tree.root, tr('common.back')));
  assert.ok(tree.root.findByType('ColorForm'));
  assert.deepEqual(snapPoints(), ['100%']);
  await press(byLabel(tree.root, tr('common.back')));
  assert.ok(tree.root.findByType('MainForm'));
  assert.deepEqual(snapPoints(), ['100%']);
  await act(async () => tree.root.findByType('MainForm').props.setActivePicker('icon'));
  assert.equal(tree.root.findByType('PickerForm').props.layout, 'grid');
  assert.deepEqual(snapPoints(), ['100%']);
  await act(async () => tree.root.findByType('PickerForm').props.onSave('physics'));
  assert.equal(tree.root.findByType('MainForm').props.currentSubject.icon, 'physics');
  assert.deepEqual(snapPoints(), ['100%']);
});
