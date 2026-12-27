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
const editorDir = path.join(root, 'src/pages/Schedule/components/LessonEditor');
const compiled = new Map();
const themes = require('../src/config/themes.js').default;
const { CONTROL_HEIGHT, RADIUS } = require('../src/config/uiTokens.js');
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

function createMocks(haptics = []) {
  const triggerHaptic = name => haptics.push(name);
  return {
    'react-native': {
      Modal: 'Modal', View: 'View', Text: 'Text', TextInput: 'Input', Pressable: 'Button', TouchableOpacity: 'Button',
      useWindowDimensions: () => ({ fontScale: 1 }),
      KeyboardAvoidingView: 'Keyboard', Platform: { OS: 'ios' }, PanResponder: { create: () => ({ panHandlers: {} }) },
      StyleSheet: { create: styles => styles, hairlineWidth: 1 },
    },
    '../../LessonScopeSelector': 'ScopeSelector',
    '../../WeekdayChoice': 'WeekdayChoice',
    '../../../../../components/ui/AppSwitch': 'Switch',
    '../../../../../components/ui/AppSlider': 'AppSlider',
    'phosphor-react-native': new Proxy({}, { get: (_, key) => key }),
    'react-native-gesture-handler': {
      GestureDetector: 'Gestures',
      Gesture: {
        ...Object.fromEntries(['Pan', 'Pinch', 'Rotation'].map(name => [name, () => ({
          runOnJS() { return this; }, minDistance() { return this; }, maxPointers() { return this; },
          onBegin(fn) { this.begin = fn; return this; }, onStart(fn) { this.start = fn; return this; },
          onUpdate(fn) { this.update = fn; return this; },
        })])),
        Simultaneous: (...gestures) => gestures,
      },
    },
    'react-native-svg': { __esModule: true, default: 'Svg', Rect: 'Rect', Circle: 'Circle', Defs: 'Defs', LinearGradient: 'LinearGradient', Path: 'Path', Stop: 'Stop' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 24 }) },
    '../../../../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'uk', global: {} }) },
    '../../../../../context/AppDialogContext': { useAppDialog: () => ({ alert: async () => {} }) },
    '../../../../../utils/haptics': { triggerHaptic },
    '../../utils/haptics': { triggerHaptic },
    '../../../utils/haptics': { triggerHaptic },
    './MorphingLoader': 'Loader',
    '../MorphingLoader': 'Loader',
    '../../../../../components/ui/BottomSheet': {
      SheetScrollView: 'Scroll',
      SheetFlatList: props => React.createElement('List', {}, props.ListHeaderComponent, props.data.length ? props.data.map((item, index) => React.createElement(React.Fragment, { key: props.keyExtractor?.(item, index) ?? item.key ?? item.id }, props.renderItem({ item, index }))) : props.ListEmptyComponent, props.ListFooterComponent),
    },
    '../../../../../components/ui/AppIconPickerGrid': 'IconGrid',
    '../../../../../components/ui/TabSwitcher': 'Tabs',
    '../../../../../components/ui/ColorSpectrumPicker': 'Spectrum',
    '../../../../../components/ui/GradientBackground': 'Gradient',
    '../../../../../components/ui/EdgeGradientScrim': { __esModule: true, default: 'Scrim', HEADER_FADE_EXTENT: 48 },
    '../../../../../components/ui/SettingsKit/SettingsGroup': props => React.createElement('Group', {}, props.headerRight, props.children),
    '../../../../../components/attachments/AttachmentManager': 'Attachments',
    '../../../../../config/subjectIcons': { getIconComponent: () => 'SubjectIcon' },
    '../../../../../hooks/useNotificationAccess': () => ({ enableNotifications: async () => true }),
  };
}

async function render(t, file, props, haptics, overrides = {}) {
  const Component = load(`src/pages/Schedule/components/LessonEditor/${file}`, { ...createMocks(haptics), ...overrides }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Component, { themeColors: colors, ...props })); });
  t.after(async () => act(async () => tree.unmount()));
  return tree.root;
}

const press = node => act(async () => node.props.onPress());
const flat = style => Object.assign({}, ...[].concat(typeof style === 'function' ? style({}) : style).flat(Infinity).filter(Boolean));
const buttons = rootNode => rootNode.findAllByType('Button');
const byLabel = (rootNode, label) => buttons(rootNode).find(node => node.props.accessibilityLabel === label);
const labelColor = node => flat(node.findByType('Text').props.style).color;
const iconColor = (node, icon) => node.findAll(child => child.type === icon)[0]?.props.color;

function assertButton(node, { variant, size = 'md', fullWidth = true, tint = colors.accentColor }) {
  assert.ok(node, 'the button exists');
  const style = flat(node.props.style);
  const expected = {
    primary: [colors.accentColor, colors.textOnAccent],
    secondary: [colors.backgroundColor3, colors.textColor],
    ghost: ['transparent', colors.accentTextColor],
    dangerSoft: [colors.dangerSoft, colors.dangerColor],
    tinted: [require('tinycolor2')(tint).setAlpha(0.12).toRgbString(), colors.textColor],
  }[variant];
  assert.equal(style.backgroundColor, expected[0], `${variant}: background`);
  assert.equal(labelColor(node), expected[1], `${variant}: label`);
  assert.equal(style.minHeight, size === 'lg' ? CONTROL_HEIGHT.lg : CONTROL_HEIGHT.md);
  assert.equal(style.borderRadius, RADIUS.button);
  if (fullWidth) assert.equal(style.alignSelf, 'stretch');
}

function assertIconButton(node, { background = 'transparent', icon }) {
  assert.ok(node, 'the icon button exists');
  const style = flat(node.props.style);
  assert.deepEqual([style.width, style.height, style.borderRadius, style.backgroundColor], [CONTROL_HEIGHT.md, CONTROL_HEIGHT.md, RADIUS.control, background]);
  if (icon) assert.ok(node.findAll(child => child.type === icon).length > 0, `the ${icon} icon is shown`);
}

test('editor form footer uses a primary large save and a secondary cancel, and dims while disabled', async t => {
  const calls = [];
  const root = await render(t, 'ui/EditorFormActions.jsx', { onSave: () => calls.push('save'), onCancel: () => calls.push('cancel') });
  const save = byLabel(root, tr('common.save'));
  const cancel = byLabel(root, tr('common.cancel'));
  assertButton(save, { variant: 'primary', size: 'lg', fullWidth: false });
  assertButton(cancel, { variant: 'secondary', size: 'lg', fullWidth: false });
  assert.equal(flat(save.props.style).flex, 1);
  await press(save); await press(cancel);
  assert.deepEqual(calls, ['save', 'cancel']);

  const custom = await render(t, 'ui/EditorFormActions.jsx', { onSave() {}, saveLabel: 'Готово', disabled: true });
  assert.equal(buttons(custom).length, 1);
  assert.equal(byLabel(custom, 'Готово').props.disabled, true);
});

test('group header buttons are shared icon buttons; scope opens a choice with the shared control size', async t => {
  const calls = [];
  const added = await render(t, 'ui/Group.jsx', { title: 'Викладачі', onAdd: () => calls.push('add'), onReset: () => calls.push('reset') });
  const add = byLabel(added, `${tr('common.add')}: Викладачі`);
  assertIconButton(add, { background: colors.accentSoft, icon: 'Plus' });
  assert.equal(iconColor(add, 'Plus'), colors.accentTextColor);
  assert.equal(byLabel(added, `${tr('common.reset')}: Викладачі`), undefined, 'add wins over reset');
  await press(add);

  const reset = await render(t, 'ui/Group.jsx', { title: 'Час', onReset: () => calls.push('reset') });
  const restore = byLabel(reset, `${tr('common.reset')}: Час`);
  assertIconButton(restore, { icon: 'ArrowsCounterClockwise' });
  assert.equal(iconColor(restore, 'ArrowsCounterClockwise'), colors.textColor2);
  await press(restore);
  assert.deepEqual(calls, ['add', 'reset']);

  const scoped = await render(t, 'ui/Group.jsx', { title: 'Місце', showScopeToggle: true, scope: 'global', onScopeChange() {} });
  const scope = buttons(scoped)[0];
  assert.equal(scope.props['aria-haspopup'], 'dialog');
  assert.equal(flat(scope.props.style).minHeight, CONTROL_HEIGHT.md);
});

test('picker actions are ghost buttons; clear and edit are icon buttons that keep their handlers', async t => {
  const events = [];
  const root = await render(t, 'screens/PickerScreen.jsx', {
    options: [{ key: 'a', label: 'Алгебра' }, { key: 'none', label: 'None' }],
    onAdd: () => events.push('add'), onReset: () => events.push('reset'), onEdit: key => events.push(`edit:${key}`), onSave: key => events.push(`save:${key}`),
  });
  const add = byLabel(root, tr('schedule.picker_screen.add_new'));
  const restore = byLabel(root, tr('schedule.lesson_editor.restore_subject'));
  const remove = byLabel(root, tr('schedule.lesson_editor.delete_slot'));
  for (const node of [add, restore, remove]) assertButton(node, { variant: 'ghost' });
  const edit = byLabel(root, `${tr('common.edit')}: Алгебра`);
  assertIconButton(edit, { icon: 'PencilSimple' });
  assert.equal(iconColor(edit, 'PencilSimple'), colors.textColor2);
  await act(async () => root.findByType('Input').props.onChangeText('ал'));
  const clear = byLabel(root, tr('common.clear'));
  assertIconButton(clear, { icon: 'X' });
  for (const node of [add, restore, remove, edit, clear]) await press(node);
  assert.deepEqual(events, ['add', 'reset', 'save:none', 'edit:a']);
  assert.equal(root.findByType('Input').props.value, '');
});

test('the grouped iOS subject picker scrolls search with the rows and separates editing from selection', async t => {
  const events = [];
  const root = await render(t, 'screens/PickerScreen.jsx', {
    groupedSubjects: true,
    options: [{ key: 'a', label: 'Алгебра' }, { key: 'b', label: 'Математика', hint: 'Кімната 12' }],
    selectedValues: ['a'],
    onAdd: name => events.push(['add', name]), onEdit: key => events.push(['edit', key]), onSave: key => events.push(['select', key]),
  });
  const list = root.findByType('List');
  assert.equal(list.findByType('Input').props.value, '');
  assert.equal(byLabel(root, 'Алгебра').props.accessibilityRole, 'radio');
  assert.equal(byLabel(root, 'Алгебра').props.accessibilityState.checked, true);
  assert.equal(byLabel(root, 'Математика').props.accessibilityHint, 'Кімната 12');
  await press(byLabel(root, `${tr('common.edit')}: Математика`));
  await press(byLabel(root, 'Математика'));
  await act(async () => list.findByType('Input').props.onChangeText('Геометрія'));
  assert.equal(byLabel(root, 'Алгебра'), undefined);
  await press(byLabel(root, tr('schedule.picker_screen.create_named', { name: 'Геометрія' })));
  assert.deepEqual(events, [['edit', 'b'], ['select', 'b'], ['add', 'Геометрія']]);
});

test('input screen: delete is a soft danger button, restore a ghost button, clear an icon button', async t => {
  const events = [];
  const root = await render(t, 'screens/InputScreen.jsx', {
    title: 'Аудиторія', initialValue: '201', onSave() {}, onDelete: () => events.push('delete'), onReset: () => events.push('reset'),
  });
  const remove = byLabel(root, tr('schedule.lesson_editor.delete_entity'));
  const restore = byLabel(root, tr('schedule.lesson_editor.restore_subject'));
  const clear = byLabel(root, tr('common.clear'));
  assertButton(remove, { variant: 'dangerSoft' });
  assert.equal(iconColor(remove, 'Trash'), colors.dangerColor);
  assertButton(restore, { variant: 'ghost' });
  assertIconButton(clear, { icon: 'XCircle' });
  await press(remove); await press(restore); await press(clear);
  assert.deepEqual(events, ['delete', 'reset']);
  assert.equal(root.findByType('Input').props.value, '');
});

test('link form: shared delete button, danger colors for validation, token-sized type chips', async t => {
  const events = [];
  const root = await render(t, 'forms/LinkForm.jsx', {
    linkId: 'link-1', localLinkData: { name: 'Course', url: 'https://example.com', type: 'website', icon: 'globe', color: '#123456' },
    onSaveLocal: () => events.push('save'), onDelete: () => events.push('delete'), onBack() {},
  });
  const remove = byLabel(root, tr('schedule.lesson_editor.delete_entity'));
  assertButton(remove, { variant: 'dangerSoft' });
  assert.equal(iconColor(remove, 'Trash'), colors.dangerColor);
  await press(remove);
  assert.deepEqual(events, ['delete']);

  const chips = root.findAllByProps({ accessibilityRole: 'radio' });
  assert.ok(chips.length > 1);
  for (const chip of chips) assert.deepEqual([flat(chip.props.style).minHeight, flat(chip.props.style).borderRadius], [CONTROL_HEIGHT.md, RADIUS.control]);

  const input = root.findAllByType('Input').find(node => node.props.accessibilityLabel === tr('schedule.lesson_editor.link_value_label'));
  await act(async () => input.props.onChangeText('javascript:alert(1)'));
  await press(byLabel(root, tr('common.save')));
  assert.deepEqual(events, ['delete'], 'an unsafe link is still rejected');
  const error = root.findAllByProps({ accessibilityRole: 'alert' })[0];
  assert.equal(flat(error.props.style).color, colors.dangerColor);
  const field = root.findAll(node => node.type === 'View' && flat(node.props.style).borderColor === colors.dangerColor);
  assert.ok(field.length > 0, 'the field border turns to the danger color');
});

test('teacher form: add is a tinted button, remove and delete are soft danger, errors use the danger color', async t => {
  const saved = [], events = [];
  const root = await render(t, 'forms/TeacherForm.jsx', {
    teacherId: 'teacher-1', initialContactId: 'email-1', onSaveLocal: x => saved.push(x), onDelete: () => events.push('delete'),
    localTeacherData: { name: 'Name', icon: 'user', color: '#123456', contacts: [{ id: 'email-1', type: 'email', value: 'teacher@example.com', label: 'Work', icon: 'email', color: '#654321' }] },
  });
  const add = byLabel(root, tr('schedule.lesson_editor.teacher_contact_add'));
  const remove = byLabel(root, tr('schedule.lesson_editor.teacher_contact_remove'));
  const del = byLabel(root, tr('schedule.lesson_editor.delete_entity'));
  assertButton(add, { variant: 'tinted' });
  assertButton(remove, { variant: 'dangerSoft' });
  assertButton(del, { variant: 'dangerSoft' });
  for (const chip of root.findAllByProps({ accessibilityRole: 'radio' })) {
    assert.deepEqual([flat(chip.props.style).minHeight, flat(chip.props.style).borderRadius], [CONTROL_HEIGHT.md, RADIUS.control]);
  }

  await press(del);
  assert.deepEqual(events, ['delete']);

  const value = root.findAllByType('Input').find(node => node.props.value === 'teacher@example.com');
  await act(async () => value.props.onChangeText('not an email'));
  await press(byLabel(root, tr('common.save')));
  assert.equal(saved.length, 0, 'an invalid contact is still rejected');
  assert.equal(flat(root.findAllByProps({ accessibilityRole: 'alert' })[0].props.style).color, colors.dangerColor);

  await press(byLabel(root, tr('schedule.lesson_editor.teacher_contact_remove')));
  await press(byLabel(root, tr('common.save')));
  assert.deepEqual([saved[0].contacts, saved[0].email], [[], '']);

  await press(byLabel(root, tr('schedule.lesson_editor.teacher_contact_add')));
  assert.ok(byLabel(root, tr('schedule.lesson_editor.teacher_contact_remove')), 'a new contact opens expanded');
});

test('gradient editor: soft danger delete and a primary large save that still saves the gradient', async t => {
  const saved = [], events = [];
  const root = await render(t, 'screens/GradientScreen.jsx', {
    gradientToEdit: { id: 7, name: 'Legacy name', angle: 90, colors: [{ color: '#4facfe', position: 0 }, { color: '#00f2fe', position: 1 }] },
    onSave: gradient => saved.push(gradient), onDelete: () => events.push('delete'),
  });
  const remove = byLabel(root, tr('schedule.lesson_editor.delete_entity'));
  const save = byLabel(root, tr('schedule.lesson_editor.save_gradient'));
  assertButton(remove, { variant: 'dangerSoft' });
  assertButton(save, { variant: 'primary', size: 'lg' });
  assert.ok(save.findAll(child => child.type === 'Check').length > 0);
  assert.equal(byLabel(root.findByType('Scroll'), tr('schedule.lesson_editor.save_gradient')), undefined);
  assert.equal(byLabel(root.findByType('Scroll'), tr('schedule.lesson_editor.delete_entity')), remove);
  await press(remove); await press(save);
  assert.deepEqual(events, ['delete']);
  assert.equal(Object.hasOwn(saved[0], 'name'), false);
  assert.deepEqual([saved[0].id, saved[0].angle, saved[0].colors.map(stop => stop.color)], [7, 90, ['#4facfe', '#00f2fe']]);
});

test('gradient grid and settings rows use shared buttons for add and edit', async t => {
  const events = [];
  const grid = await render(t, 'ui/GradientGrid.jsx', {
    gradients: [{ id: 1, name: 'Sea', colors: ['#4facfe', '#00f2fe'] }], onEdit: item => events.push(`edit:${item.id}`), onAddGradient: () => events.push('add'), onSelect() {},
  });
  const add = byLabel(grid, tr('schedule.lesson_editor.add_gradient'));
  assertButton(add, { variant: 'secondary' });
  const edit = byLabel(grid, tr('schedule.lesson_editor.edit_gradient', { number: 1 }));
  assertIconButton(edit, { icon: 'PencilSimple', background: colors.backgroundColor2 });
  assert.ok(byLabel(grid, tr('schedule.lesson_editor.gradient_number', { number: 1 })));
  assert.ok(!grid.findAllByType('Text').some(node => node.props.children === 'Sea'));
  await press(add); await press(edit);
  assert.deepEqual(events, ['add', 'edit:1']);

  const rows = await render(t, 'screens/MainScreen.jsx', mainProps({
    getArrayData: kind => ({ array: kind === 'teachers' ? ['teacher'] : [] }),
    getLabel: (_, id) => id,
    onDirectEdit: (...args) => events.push(args),
    setActivePicker: (...args) => events.push(args),
  }));
  const teacher = byLabel(rows, `${tr('schedule.main_screen.teacher')}, teacher`);
  const pencil = byLabel(rows, `${tr('common.edit')}: teacher`);
  assertIconButton(pencil, { icon: 'PencilSimple' });
  await press(pencil);
  assert.deepEqual(events.at(-1), ['teacher', 'teacher', 0]);
  assert.equal(teacher.findAllByType('Button').length, 1, 'the edit button is outside the main press target');
  await press(teacher);
  assert.deepEqual(events.at(-1), ['teacher', 0]);
});

test('the card color palette opens the custom picker in the saved color and applies the confirmed hex', async t => {
  const updates = [];
  let picker;
  const root = await render(t, 'screens/ColorScreen.jsx', {
    currentSubject: { color: '#123456', typeColor: 'color' },
    onSelect: update => updates.push(update),
    onOpenColorPicker: (color, save) => { picker = { color, save }; },
  });
  const customColor = byLabel(root, tr('schedule.lesson_editor.custom_color'));
  assert.equal(flat(customColor.props.style).backgroundColor, '#123456');
  assert.ok(!root.findByType('List').findAllByType('Button').includes(customColor));
  await press(customColor);
  assert.equal(picker.color, '#123456');
  assert.deepEqual(updates, []);
  await act(async () => picker.save('#654321'));
  assert.deepEqual(updates, [{ color: '#654321', typeColor: 'color' }]);
});

test('contact appearance picker: custom color is a tinted button in the contact color; option buttons follow the control tokens', async t => {
  const events = [];
  const root = await render(t, 'forms/ContactAppearancePicker.jsx', {
    iconId: 'user', color: '#123456', lang: 'uk', onIconChange() {}, onColorChange() {}, onCustomColorPress: () => events.push('custom'),
  });
  await press(byLabel(root, tr('schedule.lesson_editor.color_tab')));
  const custom = byLabel(root, tr('schedule.lesson_editor.custom_color'));
  assertButton(custom, { variant: 'tinted', fullWidth: false, tint: '#123456' });
  await press(custom);
  assert.deepEqual(events, ['custom']);
  await press(byLabel(root, tr('schedule.lesson_editor.contact_icon_label')));
  const options = root.findAllByProps({ accessibilityRole: 'radio' });
  assert.ok(options.length > 1);
  for (const option of options) assert.deepEqual([flat(option.props.style).height, flat(option.props.style).borderRadius], [CONTROL_HEIGHT.md, RADIUS.control]);
});

const mainProps = (overrides = {}) => ({
  selectedSubjectId: 'math', currentSubject: { id: 'math', name: 'Math' }, gradients: [], scopes: { type: 'global', location: 'global', people: 'local', materials: 'global', attachments: 'local' },
  instanceData: { timeMode: 'slot', slotNumber: 1 }, defaultTime: { start: '09:00', end: '10:00' }, recurrenceSelection: { mode: 'all', weeks: [1] }, scheduleRepeat: 1, currentWeekNumber: 1,
  getScopedValue: () => 'Value', onScopedFieldChange() {}, getLabel: (_, id) => id, getArrayData: () => ({ array: [] }), setActivePicker() {}, onDirectEdit() {}, attachments: [], ...overrides,
});

test('iOS people and materials groups use settings rows with the open haptic; the slot pencil is an icon button', async t => {
  const haptics = [], opened = [];
  const root = await render(t, 'screens/MainScreen.jsx', mainProps({
    setActivePicker: (...args) => opened.push(args), timeSlots: [{ number: 1, start: '09:00', end: '10:20' }],
    onSlotChange() {}, onEditSlot() {},
  }), haptics);
  haptics.length = 0;
  const addTeacher = byLabel(root, tr('schedule.lesson_editor.add_teacher'));
  const addLink = byLabel(root, tr('schedule.lesson_editor.add_link'));
  for (const row of [addTeacher, addLink]) {
    assert.equal(flat(row.props.style).minHeight, 56);
    assert.equal(iconColor(row, 'Plus'), colors.accentColor);
    assert.equal(row.findAllByType('CaretRight').length, 0);
  }
  await press(addTeacher); await press(addLink);
  assert.deepEqual(opened, [['teacher', 0], ['link', 0]]);
  assert.deepEqual(haptics, ['open', 'open']);
  await press(byLabel(root, [tr('schedule.lesson_editor.choose_time'), tr('schedule.lesson_editor.slot_number', { number: 1 }), '09:00 – 10:00'].join(', ')));
  assertIconButton(byLabel(root, tr('schedule.lesson_editor.slot_edit', { number: 1 })), { icon: 'PencilSimple' });
});

test('the iOS form scrolls under the measured save bar and clears it when the keyboard opens', async t => {
  for (const keyboardOpen of [false, true]) {
    const root = await render(t, 'screens/MainScreen.jsx', mainProps({ changesBarHeight: 82 }), [], {
      '../../../../../context/BottomSheetSurfaceContext': { useBottomSheetSurface: () => ({ keyboardOpen }) },
    });
    const scroll = root.findByType('Scroll');
    assert.equal(flat(scroll.props.style).marginBottom, keyboardOpen ? undefined : -82);
    assert.equal(flat(scroll.props.contentContainerStyle).paddingBottom, keyboardOpen ? 40 : 98);
    assert.deepEqual(scroll.props.scrollIndicatorInsets, keyboardOpen ? undefined : { bottom: 82 });
  }
});

test('choice chips in the main screen use the control tokens and the on-accent text color', async t => {
  const root = await render(t, 'screens/MainScreen.jsx', mainProps({
    scheduleRepeat: 2, recurrenceSelection: { mode: 'all', weeks: [1, 2] }, timeSlots: [], nextSlot: null,
    getArrayData: () => ({ array: ['x'] }),
  }));
  await press(buttons(root).find(node => node.props.accessibilityLabel?.startsWith(tr('schedule.lesson_editor.repeat_label'))));
  const chips = root.findAllByProps({ accessibilityRole: 'radio' });
  assert.ok(chips.length >= 2);
  for (const chip of chips) assert.deepEqual([flat(chip.props.style).minHeight, flat(chip.props.style).borderRadius], [CONTROL_HEIGHT.md, RADIUS.control]);
  const selected = chips.find(chip => chip.props.accessibilityState.selected);
  assert.equal(flat(selected.findByType('Text').props.style).color, colors.textOnAccent);
});

test('settings group separators and Android cards include independently clickable edit actions', async t => {
  for (const platform of ['ios', 'web', 'android']) {
    const mocks = createMocks();
    mocks['react-native'].Platform = { OS: platform };
    const Row = load('src/components/ui/SettingsKit/SettingsRow.jsx', mocks).default;
    const Group = load('src/components/ui/SettingsKit/SettingsGroup.jsx', {
      ...mocks,
      './SettingsRow': Row,
      '../../../hooks/useReducedMotionPreference': () => true,
      'react-native-reanimated': {
        __esModule: true, default: { View: 'AnimatedView' },
        LinearTransition: { duration: () => ({ easing() { return this; } }) }, Easing: { out() {} },
      },
    }).default;
    const row = (label, extra = {}) => React.createElement(Row, {
      key: label, label, onPress() {}, themeColors: colors, ...extra,
    });
    let tree;
    await act(async () => {
      tree = create(React.createElement(Group, { themeColors: colors },
        row('Teacher', { icon: 'Person', trailingAction: React.createElement('Button', { accessibilityLabel: 'Edit' }) }),
        row('Text only'),
        row('Last'),
      ));
    });
    t.after(async () => act(async () => tree.unmount()));
    const edit = byLabel(tree.root, 'Edit');
    const teacher = byLabel(tree.root, 'Teacher');
    assert.equal(edit.parent.parent, teacher.parent);
    const separators = tree.root.findAllByType('View').map(node => flat(node.props.style))
      .filter(style => style.backgroundColor === colors.borderColor);
    assert.deepEqual(separators.map(style => style.marginLeft), platform === 'android' ? [] : [56, 16]);
    if (platform === 'android') {
      const card = flat(teacher.parent.props.style);
      assert.deepEqual([card.borderRadius, card.marginBottom, card.backgroundColor], [12, 6, colors.backgroundColor2]);
    }
  }
});

test('time-field conversions preserve midnight and reject missing or invalid values safely', () => {
  const { dateToTimeString, timeStringToDate } = load('src/components/ui/TimeFieldPicker.jsx');
  assert.equal(dateToTimeString(timeStringToDate('00:00')), '00:00');
  assert.equal(dateToTimeString(timeStringToDate('23:59')), '23:59');
  assert.equal(dateToTimeString(timeStringToDate(null)), '08:00');
  assert.equal(dateToTimeString(timeStringToDate('25:00', '07:30')), '07:30');
  assert.equal(dateToTimeString(undefined), null);
  assert.equal(dateToTimeString(new Date(NaN)), null);
});

test('Space selects a web picker option once and leaves unavailable choices alone', async t => {
  const selected = [];
  const native = createMocks()['react-native'];
  const root = await render(t, 'screens/PickerScreen.jsx', {
    options: [{ key: 'available', label: 'Available' }, { key: 'taken', label: 'Taken' }],
    alreadySelected: ['taken'],
    onSave: key => selected.push(key),
  }, [], { 'react-native': { ...native, Platform: { OS: 'web' } } });
  let prevented = 0;
  const space = { key: ' ', preventDefault: () => prevented++, stopPropagation() {} };
  await act(async () => {
    byLabel(root, 'Available').props.onKeyDown(space);
    byLabel(root, 'Available').props.onKeyDown({ ...space, repeat: true });
    byLabel(root, 'Taken').props.onKeyDown(space);
  });
  assert.deepEqual(selected, ['available']);
  assert.equal(prevented, 2);
});

test('the latest subject reminder choice wins while notification permission is pending', async t => {
  const updates = [];
  let resolvePermission;
  const root = await render(t, 'screens/MainScreen.jsx', mainProps({
    onSubjectReminderChange: next => updates.push(next),
  }), [], {
    '../../../../../context/ScheduleProvider': {
      useScheduleData: () => ({ lang: 'uk', global: { notificationPreferences: { defaultReminderMinutes: 12 } } }),
    },
    '../../../../../hooks/useNotificationAccess': () => ({
      enableNotifications: () => new Promise(resolve => { resolvePermission = resolve; }),
    }),
  });
  const reminder = () => buttons(root).find(node => node.props.accessibilityLabel?.startsWith(tr('schedule.reminders.mode') + ','));
  assert.match(reminder().props.accessibilityLabel, /За замовчуванням \(за 12 хв\)/);
  assert.equal(reminder().props.accessibilityState.expanded, false);
  await press(reminder());
  assert.equal(reminder().props.accessibilityState.expanded, true);
  await act(async () => { byLabel(root, tr('common.custom')).props.onPress(); });
  await press(byLabel(root, tr('schedule.reminders.off')));
  await act(async () => resolvePermission(true));
  assert.deepEqual(updates, [{ enabled: false }]);
});

test('the editor folder has no hard-coded danger reds and no leftover hand-made action button styles', () => {
  const files = fs.readdirSync(editorDir, { recursive: true }).filter(file => /\.jsx$/.test(file));
  assert.ok(files.length >= 13);
  const red = /#(?:FF3B30|DC2626|EF4444|FF4444|FF453A|E5484D|FF6B6B|B91C1C)(?:[0-9a-f]{2})?\b/i;
  const handMade = /\b(?:deleteBtn|deleteEntityButton|removeButton|addContactButton|slotAction|clearButton)\s*:\s*\{[^}]*(?:minHeight|width)/;
  for (const file of files) {
    const source = fs.readFileSync(path.join(editorDir, file), 'utf8');
    assert.doesNotMatch(source, red, `${file}: use themeColors.dangerColor / dangerSoft`);
    assert.doesNotMatch(source, handMade, `${file}: use AppButton or IconButton`);
  }
});

test('retired pictures open the underlying color instead of selecting the first illustration', async t => {
  const root = await render(t, 'screens/ColorScreen.jsx', {
    currentSubject: { name: 'Фізика', picture: 'peaks-polar', typeColor: 'color', color: 'blue' },
  });
  assert.equal(root.findByType('Tabs').props.activeTab, 'color');
  assert.equal(byLabel(root, tr('schedule.lesson_editor.colors.blue')).props.accessibilityState.checked, true);
});

test('background previews never apply a locked design and switching to a color clears the picture', async t => {
  const changes = [];
  const props = {
    currentSubject: { name: 'Фізика', picture: 'paperBoat', typeColor: 'color', color: 'blue' },
    onSelect: patch => changes.push(patch),
  };
  const root = await render(t, 'screens/ColorScreen.jsx', props, [], {
    '../../../../../components/ClassPicture': { __esModule: true, default: 'Picture', ClassPictureBackground: 'PictureBackground' },
  });
  const choices = buttons(root).filter(node => node.props.accessibilityRole === 'radio');
  assert.equal(choices.length, 53);
  assert.equal(choices[0].props.accessibilityLabel, tr('schedule.lesson_editor.pictures.hideAndSeek'));
  await press(choices[0]);
  await press(byLabel(root, tr('common.done')));
  assert.deepEqual(changes.pop(), { picture: 'hideAndSeek' });
  await press(byLabel(root, 'Реакція'));
  assert.equal(root.findByType('PictureBackground').props.picture.id, 'labPartners');
  await press(byLabel(root, tr('common.done')));
  assert.deepEqual(changes.pop(), { picture: 'labPartners' });
  await press(byLabel(root, 'Медуза · Лише з Orbit'));
  assert.equal(byLabel(root, tr('schedule.lesson_editor.picture_locked')).props.disabled, true);
  assert.deepEqual(changes, []);
  await press(byLabel(root, 'Віраж'));
  await press(byLabel(root, tr('common.done')));
  assert.deepEqual(changes.pop(), { picture: 'loop' });
  await press(byLabel(root, tr('schedule.lesson_editor.picture_remove')));
  assert.deepEqual(changes.pop(), { picture: null });
  await act(async () => root.findByType('Tabs').props.onTabPress('color'));
  await press(byLabel(root, tr('schedule.lesson_editor.colors.blue')));
  assert.deepEqual(changes.pop(), { color: 'blue', typeColor: 'color', picture: null });
});

test('an Orbit member can preview and select an additional full-card background', async t => {
  const changes = [];
  const root = await render(t, 'screens/ColorScreen.jsx', {
    currentSubject: { name: 'Фізика', picture: 'paperBoat', typeColor: 'color' },
    onSelect: patch => changes.push(patch),
  }, [], {
    '../../../../../components/ClassPicture': { __esModule: true, default: 'Picture', ClassPictureBackground: 'PictureBackground' },
    '../../../../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'uk', canEditPremiumAppearance: true }) },
  });
  const jellyfish = () => byLabel(root, 'Медуза');
  await press(jellyfish());
  assert.equal(jellyfish().props.accessibilityState.checked, true);
  assert.deepEqual(changes, []);
  await press(byLabel(root, tr('common.done')));
  assert.deepEqual(changes, [{ picture: 'jellyfish' }]);
});

test('the split editor previews Orbit art but sends only available choices directly to the draft', async t => {
  const changes = [];
  const root = await render(t, 'screens/ColorScreen.jsx', {
    split: true,
    currentSubject: { name: 'Фізика', picture: 'paperBoat' },
    onSelect: patch => changes.push(patch),
  }, [], {
    '../../../../../components/ClassPicture': { __esModule: true, default: 'Picture', ClassPictureBackground: 'PictureBackground' },
  });
  assert.ok(!byLabel(root, tr('common.done')));
  const previewId = () => root.findByType('PictureBackground').props.picture.id;
  await act(async () => byLabel(root, 'Віраж').props.onHoverIn());
  assert.equal(previewId(), 'loop');
  await act(async () => byLabel(root, 'Віраж').props.onHoverOut());
  assert.equal(previewId(), 'paperBoat');
  await press(byLabel(root, 'Медуза · Лише з Orbit'));
  assert.equal(previewId(), 'jellyfish');
  assert.equal(byLabel(root, 'Паперовий човник').props.accessibilityState.checked, true);
  assert.deepEqual(changes, []);
  await press(byLabel(root, 'Віраж'));
  assert.deepEqual(changes, [{ picture: 'loop' }]);
  await press(byLabel(root, 'Ще сторінка'));
  assert.deepEqual(changes.at(-1), { picture: 'oneMorePage' });
  await press(byLabel(root, 'Піксельне серце'));
  assert.deepEqual(changes.at(-1), { picture: 'pocketGame' });
  await press(byLabel(root, tr('schedule.lesson_editor.picture_remove')));
  assert.deepEqual(changes.at(-1), { picture: null });
});

test('the picture list fits its pane and scrolls the preview too when height is tight', async t => {
  const root = await render(t, 'ui/PictureGrid.jsx', {
    split: true, currentSubject: { name: 'Фізика', picture: 'vinyl' },
  }, [], {
    '../../../../../components/ClassPicture': { __esModule: true, default: 'Picture', ClassPictureBackground: 'PictureBackground' },
    '../../../../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'uk', canEditPremiumAppearance: true }) },
    '../../../../../components/ui/BottomSheet': { SheetFlatList: 'List' },
  });
  const list = () => root.findByType('List').props;
  const resize = (width, height) => act(async () => root.findAllByType('View')[0].props.onLayout({ nativeEvent: { layout: { width, height } } }));
  await resize(594, 340);
  assert.deepEqual(list().data.map(pack => pack.id), [
    'standard', 'worlds', 'winter', 'glass', 'characters', 'coast', 'woodland', 'cafe', 'journeys', 'workshop',
  ]);
  assert.equal(list().initialScrollIndex, 3);
  const wide = list().getItemLayout(null, 0);
  assert.equal(wide.tile.width, (100 / 3) + '%');
  const worlds = list().getItemLayout(null, 1);
  assert.equal(worlds.tile.width, '25%');
  assert.equal(list().getItemLayout(null, 3).offset, wide.length * 2 + worlds.length);
  assert.ok(!list().ListHeaderComponent);
  await resize(384, 340);
  assert.ok(list().getItemLayout(null, 1).length > list().getItemLayout(null, 0).length);
  await resize(384, 130);
  assert.equal(list().initialScrollIndex, undefined);
  assert.ok(list().ListHeaderComponent);
  assert.equal(list().data.flatMap(pack => pack.pictures).length, 53);
  await resize(320, 340);
  const narrow = list().getItemLayout(null, 0);
  assert.equal(narrow.tile.width, '50%');
  assert.equal(narrow.offset, 0);
  assert.ok(narrow.length > wide.length);
  assert.equal(list().getItemLayout(null, 3).offset, narrow.length * 3);
  const characters = list().getItemLayout(null, 4);
  assert.equal(characters.offset, narrow.length * 4);
  assert.equal(characters.length - narrow.length, narrow.tile.height * 3);
  await resize(384, 2200);
  assert.equal(list().initialScrollIndex, undefined, 'a tall pane renders the earlier packs too');
});

test('patterns support two independent fills, gestures, saved copies and switching backgrounds', async t => {
  const { DEFAULT_PATTERN } = require('../src/config/classPatterns.js');
  const changes = [], saved = [];
  const root = await render(t, 'screens/ColorScreen.jsx', {
    split: true, currentSubject: { name: 'Музика', pattern: DEFAULT_PATTERN }, gradients: [{ id: 'sky' }],
    onSelect: patch => changes.push(patch), onToggleSavedPattern: item => saved.push(item),
    onOpenColorPicker: (initial, confirm) => confirm(initial === '#000000' ? '#123456' : '#BB66FF'),
  }, [], {
    '../../../../../components/ClassPicture': { __esModule: true, default: 'Picture', ClassPictureBackground: 'PictureBackground' },
    '../../../../../context/ScheduleProvider': { useScheduleData: () => ({
      lang: 'uk', global: { savedPatterns: [{ ...DEFAULT_PATTERN, kind: 'dots' }] },
    }) },
  });
  const tabs = () => root.findAllByType('Tabs');
  const switchTo = (index, id) => act(async () => tabs()[index].props.onTabPress(id));
  const slider = id => root.findByProps({ testID: 'pattern-' + id }).props;
  assert.equal(tabs()[0].props.activeTab, 'pattern');
  await press(byLabel(root, 'Візерунок 1 · Крапки'));
  assert.ok(byLabel(root, 'Прибрати з моїх візерунків'));
  await press(byLabel(root, 'Кільця'));
  await switchTo(1, 'colors');
  await switchTo(2, 'gradient');
  await press(byLabel(root, 'Візерунок · колір 1'));
  await act(async () => slider('angle').onValueChange(225));
  await switchTo(2, 'color');
  await switchTo(2, 'gradient');
  assert.equal(slider('angle').value, 225);
  await press(byLabel(root, 'Тло'));
  await switchTo(2, 'gradient');
  await press(byLabel(root, 'Тло · колір 1'));
  await act(async () => slider('angle').onValueChange(40));
  await press(byLabel(root, 'Поміняти заливки місцями'));
  await switchTo(1, 'position');
  const preview = root.findByProps({ testID: 'pattern-preview' });
  await act(async () => preview.props.onLayout({ nativeEvent: { layout: { width: 320, height: 92 } } }));
  assert.match(preview.findByType('Path').props.transform, /^translate\(160 46\)/);
  const [pan, pinch, rotate] = root.findByType('Gestures').props.gesture;
  await act(async () => {
    pan.begin(); pan.update({ translationX: -42, translationY: 38, numberOfPointers: 1 });
    pinch.start(); pinch.update({ scale: 1.75 });
    rotate.start(); rotate.update({ rotation: -Math.PI / 2 });
  });
  await press(byLabel(root, 'Зберегти в моїх візерунках'));
  assert.deepEqual(saved[0], {
    kind: 'rings', x: -42, y: 38, zoom: 175, rotation: 270,
    base: { colors: ['#bb66ff', '#69d6ff'], angle: 225 },
    ink: { colors: ['#123456', '#ffffff'], angle: 40 },
  });
  assert.deepEqual(changes, []);
  await press(byLabel(root, 'Застосувати'));
  assert.deepEqual(changes.pop(), { pattern: saved[0], picture: null });
  await press(byLabel(root, 'Скинути положення, масштаб і кут'));
  assert.equal(slider('rotation').value, 0);
  assert.equal(slider('zoom').value, 100);
  assert.equal(saved[0].zoom, 175);
  await switchTo(0, 'picture');
  await press(byLabel(root, 'Віраж'));
  assert.deepEqual(changes.pop(), { pattern: null, picture: 'loop' });
  await switchTo(0, 'color');
  await press(byLabel(root, tr('schedule.lesson_editor.colors.blue')));
  assert.deepEqual(changes.pop(), { pattern: null, typeColor: 'color', color: 'blue' });
  await switchTo(0, 'gradient');
  await press(byLabel(root, tr('schedule.lesson_editor.gradient_number', { number: 1 })));
  assert.deepEqual(changes.pop(), { pattern: null, typeColor: 'gradient', colorGradient: 'sky' });
});

test('a multi-stop assistant pattern keeps its other stops across edits and mode switches', async t => {
  const { DEFAULT_PATTERN } = require('../src/config/classPatterns.js');
  const ink = { colors: ['#fedcba', '#998877', '#edb321', '#345678'], angle: 92 };
  const base = { colors: ['#123456', '#334455', '#778899'], angle: 46 };
  const pattern = { ...DEFAULT_PATTERN, ink, base };
  const changes = [];
  const root = await render(t, 'screens/ColorScreen.jsx', {
    split: true, currentSubject: { name: 'Music', pattern }, gradients: [],
    onSelect: patch => changes.push(patch), onToggleSavedPattern: () => {},
    onOpenColorPicker: (color, confirm) => confirm('#FA326B'),
  }, [], {
    '../../../../../components/ClassPicture': { __esModule: true, default: 'Picture', ClassPictureBackground: 'PictureBackground' },
    '../../../../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'uk', global: {} }) },
  });
  const tab = (index, id) => act(async () => root.findAllByType('Tabs')[index].props.onTabPress(id));
  await tab(1, 'colors');
  await press(byLabel(root, 'Візерунок · колір 3'));
  await tab(2, 'color');
  await tab(2, 'gradient');
  assert.ok(byLabel(root, 'Візерунок · колір 4'));
  await press(byLabel(root, 'Тло'));
  assert.ok(byLabel(root, 'Тло · колір 3'));
  await press(byLabel(root, 'Застосувати'));
  assert.deepEqual(changes[0].pattern, { ...pattern,
    ink: { ...ink, colors: ['#fedcba', '#998877', '#fa326b', '#345678'] } });
});
