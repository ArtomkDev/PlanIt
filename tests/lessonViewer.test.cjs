const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;
const compiled = new Map();
function load(relative, mocks = {}) {
  const filename = path.resolve(__dirname, '..', relative);
  if (!compiled.has(filename)) {
    compiled.set(filename, babel.transformFileSync(filename).code);
  }
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = loaded.require.bind(loaded);
  loaded.require = (name) => name in mocks ? mocks[name] : originalRequire(name);
  loaded._compile(compiled.get(filename), filename);
  return loaded.exports;
}

async function renderViewer(t, {
  subject = {}, lesson = {}, readOnly = false, nativeOverrides = {}, dialog = { alert: async () => {} },
  deleteLesson = async () => false, premiumAppearance = false, landscape, appearance, ...props
} = {}) {
  const native = {
    View: 'View', Text: 'Text', TouchableOpacity: 'Button', ScrollView: 'PanelScroll', Pressable: 'Pressable',
    Platform: { OS: 'ios' },
    StyleSheet: { create: (value) => value, hairlineWidth: 1, absoluteFill: { position: 'absolute' } },
    useWindowDimensions: () => ({ width: 390, height: 844 }),
    ...nativeOverrides,
  };
  const colors = load('src/utils/gradientColors.js');
  const theme = { backgroundColor: '#fff', textColor: '#111', textColor2: '#555', accentColor: '#2458ad', dangerSoft: '#fee2e2', dangerColor: '#b91c1c' };
  const Viewer = load('src/pages/Schedule/components/LessonViewer.jsx', {
    'react-native': native,
    'phosphor-react-native': new Proxy({}, { get: (_, name) => name }),
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 24, bottom: 20 }) },
    '../../../context/ScheduleProvider': {
      useScheduleData: () => ({ schedule: { subjects: [{ id: 'subject', name: 'Systems', ...subject }] }, global: { appearance }, lang: 'uk', premiumAppearance }),
      useScheduleActions: () => ({ setScheduleDraft() {} }),
    },
    '../../../context/DayScheduleProvider': { useOptionalDaySchedule: () => null },
    '../../../hooks/useLessonDeletion': { __esModule: true, default: () => deleteLesson },
    '../../../config/themes': { getColors: () => ({ ...theme, landscape }), accentColors: {} },
    '../../../components/StudyBackground': { default: 'StudyBackground' },
    '../../../components/ui/GradientBackground': 'GradientBackground',
    '../../../components/ClassPicture': { ClassPictureBackground: 'ClassPictureBackground' },
    '../../../config/subjectIcons': { getIconComponent: () => null },
    '../../../config/contactTypes': {
      getLinkTypeMeta: () => ({ color: '#2458ad', labelKey: 'common.link' }),
      getLinkIconComponent: () => null,
      getContactIconComponent: () => 'ContactIcon',
      getTeacherContactTypeMeta: () => ({ color: '#2458ad' }),
    },
    '../../../utils/i18n': { t: (key) => key },
    '../../../utils/scheduleDisplay': { formatLessonLocation: (building, room) => [building, room].map(value => String(value ?? '').trim()).filter(Boolean).join(', ') },
    '../../../utils/contactData': {
      getLinkOpenUrl: link => link.url,
      getTeacherAppearance: () => ({ color: '#2458ad' }),
      getTeacherContactOpenUrl: contact => `mailto:${contact.value}`,
      normalizeTeacherContacts: teacher => teacher.contacts,
    },
    '../../../utils/scheduleTime': load('src/utils/scheduleTime.js'),
    '../../../components/ui/BottomSheet': {
      __esModule: true,
      default: (sheetProps) => React.createElement('Sheet', sheetProps, sheetProps.header, sheetProps.children),
      SheetScrollView: 'ScrollView',
    },
    '../../../components/ui/SidePanel': {
      __esModule: true,
      default: function SidePanel(panelProps) {
        return React.createElement('View', { testID: panelProps.testID, role: 'region', 'aria-label': panelProps.accessibilityLabel },
          React.createElement('Text', null, panelProps.title),
          React.createElement('Button', { accessibilityLabel: panelProps.closeAccessibilityLabel, onPress: panelProps.onClose }),
          panelProps.children, panelProps.footer);
      },
    },
    '../../../components/ui/AppButton': {
      __esModule: true,
      default: (buttonProps) => React.createElement('Button', { ...buttonProps, accessibilityLabel: buttonProps.accessibilityLabel || buttonProps.label }),
    },
    '../../../components/ui/CloseButton': buttonProps => React.createElement('Button', buttonProps),
    '../../../components/ui/MorphingLoader': 'Loader',
    '../../../components/ui/IconButton': { __esModule: true, default: (buttonProps) => React.createElement('Button', buttonProps) },
    '../../../components/ui/SelectionButton': load('src/components/ui/SelectionButton.jsx', { 'react-native': native }),
    '../../../context/AttachmentImagePreviewContext': { useAttachmentImagePreview: () => ({}) },
    '../../../context/AppDialogContext': { useAppDialog: () => dialog },
    '../../../utils/haptics': { triggerHaptic() {} },
    '../../../utils/gradientColors': colors,
    '../../../services/attachmentService': { resolveAttachmentList: () => [] },
    '../../../utils/scheduleDeletion': {},
  }).default;
  let renderer;
  await act(async () => {
    renderer = create(React.createElement(Viewer, {
      visible: true, lesson: { subjectId: 'subject', data: {}, ...lesson }, readOnly, onClose() {}, ...props,
    }));
  });
  t.after(async () => act(async () => renderer.unmount()));
  return {
    root: () => renderer.root,
    sheet: () => renderer.root.findByType('Sheet').props,
    text: () => renderer.root.findAllByType('Text').map((node) => node.props.children).flat().join(' '),
    buttons: () => renderer.root.findAllByType('Button').map((node) => node.props.accessibilityLabel),
    async measure(contentHeight) {
      await act(async () => {
        renderer.root.findByType('Sheet').props.header.props.onLayout({ nativeEvent: { layout: { height: 90 } } });
        for (const node of renderer.root.findAllByType('View').filter((node) => node.props.onLayout)) {
          if (node.props !== renderer.root.findByType('Sheet').props.header.props) {
            node.props.onLayout({ nativeEvent: { layout: { height: 80 } } });
          }
        }
        renderer.root.findByType('ScrollView').props.onContentSizeChange(390, contentHeight);
      });
    },
  };
}

test('class details carry the schedule background in both the sheet and the side panel', async t => {
  for (const presentation of ['sheet', 'panel']) {
    const viewer = await renderViewer(t, {
      presentation, landscape: 'frost',
      appearance: { screenBackgrounds: { schedule: { source: 'own', background: 7, opacity: 0.2 } } },
    });
    assert.deepEqual(viewer.root().findByType('StudyBackground').props,
      { slot: 'schedule', landscape: 'frost', opacity: 0.2, saturation: 1 });
  }
});

test('a native link failure is reported without an unhandled promise rejection', async t => {
  const alerts = [], opened = [];
  const viewer = await renderViewer(t, {
    sourceSchedule: { subjects: [{ id: 'subject', links: ['course'] }], links: [{ id: 'course', name: 'Course', url: 'https://example.com/course' }] },
    nativeOverrides: {
      Linking: { async openURL(url) { opened.push(url); throw new Error('Unavailable'); } },
    },
    dialog: { alert: async (options) => alerts.push(options) },
  });
  await act(async () => viewer.root().findByProps({ accessibilityRole: 'link' }).props.onPress());
  assert.deepEqual(opened, ['https://example.com/course']);
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].message, /https:\/\/example.com\/course/);
});

test('teacher contacts and resources render browser links on web', async t => {
  const viewer = await renderViewer(t, {
    nativeOverrides: { Platform: { OS: 'web' } },
    sourceSchedule: {
      subjects: [{ id: 'subject', teachers: ['teacher'], links: ['course'] }],
      teachers: [{ id: 'teacher', name: 'Teacher', contacts: [{ id: 'email', type: 'email', value: 'teacher@example.com' }] }],
      links: [{ id: 'course', name: 'Course', url: 'https://example.com/course' }],
    },
  });
  const links = viewer.root().findAllByType('Button').filter(button => button.props.accessibilityRole === 'link');
  assert.deepEqual(links.map(link => link.props.href), ['mailto:teacher@example.com', 'https://example.com/course']);
  assert.equal(links[0].props.hrefAttrs, undefined);
  assert.deepEqual(links[1].props.hrefAttrs, { target: '_blank', rel: 'noopener noreferrer' });
});

test('missing place and time do not render placeholder information', async (t) => {
  const viewer = await renderViewer(t);
  assert.ok(viewer.text().includes('Systems'));
  assert.ok(!viewer.text().includes('—'));
  assert.ok(!viewer.text().includes('undefined'));
  assert.ok(!viewer.text().includes('common.room'));
});

test('an explicitly cleared local location does not fall back to subject defaults', async (t) => {
  const viewer = await renderViewer(t, {
    subject: { room: '101', building: 'North' },
    lesson: { data: { room: '', building: '   ' }, timeInfo: { start: '13:10', end: '14:30' } },
  });
  assert.ok(!viewer.text().includes('North'));
  assert.ok(!viewer.text().includes('101'));
  assert.ok(viewer.text().includes('13:10 – 14:30'));
});

test('a building without a room is displayed without an empty separator', async (t) => {
  const viewer = await renderViewer(t, { subject: { building: 'North' } });
  assert.ok(viewer.text().includes('North'));
  assert.ok(!viewer.text().includes('North,'));
});

test('the iOS class sheet places Close to the right of the subject', async t => {
  const viewer = await renderViewer(t);
  const header = viewer.sheet().header.props;
  assert.equal(header.style.flexDirection, 'row');
  assert.equal(React.Children.toArray(header.children).at(-1).props.accessibilityLabel, 'common.close');
});

test('light cover gets a dark handle and dark cover gets a white handle', async (t) => {
  const light = await renderViewer(t, { subject: { color: '#ffffff' } });
  const dark = await renderViewer(t, { subject: { color: '#101010' } });
  assert.equal(light.sheet().handleColor, '#111827');
  assert.equal(dark.sheet().handleColor, '#ffffff');
  assert.equal(light.sheet().headerBackground.props.fallbackColor, '#ffffff');
});

test('the sheet and week panel use the class picture and respect Orbit access', async t => {
  const subject = { color: '#ffffff', picture: 'hideAndSeek' };
  const sheet = await renderViewer(t, { subject });
  assert.equal(sheet.sheet().headerBackground.props.picture.id, subject.picture);
  assert.equal(sheet.sheet().handleColor, '#ffffff');
  for (const premiumAppearance of [false, true]) {
    const viewer = await renderViewer(t, {
      presentation: 'panel', subject: { ...subject, picture: 'jellyfish' }, premiumAppearance,
    });
    const panel = viewer.root().find(node => node.type?.name === 'SidePanel').props;
    assert.equal(panel.headerForeground, premiumAppearance ? '#ffffff' : '#111827');
    if (premiumAppearance) assert.equal(panel.headerBackground.props.picture.id, 'jellyfish');
    else assert.equal(panel.headerBackground.props.fallbackColor, subject.color);
  }
});

test('height fits class details up to the safe top inset', async (t) => {
  const viewer = await renderViewer(t);
  await viewer.measure(120);
  const compact = viewer.sheet().snapPoints[0];
  assert.ok(compact < 400);
  await viewer.measure(550);
  assert.equal(viewer.sheet().snapPoints[0], 764);
  await viewer.measure(1800);
  assert.equal(viewer.sheet().snapPoints[0], 808);
  await viewer.measure(120);
  assert.equal(viewer.sheet().snapPoints[0], compact);
});

test('all linked tasks can be read and checked in the class sheet and week panel', async t => {
  const tasks = ['Read', 'Write', 'Prepare', 'Bring the notebook\nand the whole set of drawings'].map((text, index) => (
    { text, id: String(index), completed: index === 0 }
  ));
  for (const presentation of ['sheet', 'panel']) {
    const toggled = [];
    const viewer = await renderViewer(t, {
      presentation, relatedTasks: tasks, onToggleTask: task => toggled.push(task),
      nativeOverrides: { Platform: { OS: presentation === 'panel' ? 'web' : 'ios' } },
    });
    const rows = viewer.root().findAllByType('Pressable').filter(row => row.props.accessibilityRole === 'checkbox');
    assert.deepEqual(rows.map(row => row.props.accessibilityLabel), tasks.map(task => task.text));
    assert.deepEqual(rows.map(row => row.props.accessibilityState.checked), [true, false, false, false]);
    assert.equal(rows[0].findByType('CheckSquare').props.weight, 'fill');
    assert.equal(rows[3].findByType('Square').props.weight, 'regular');
    assert.equal(rows[3].findByType('Text').props.numberOfLines, undefined);
    await act(async () => rows[0].props.onPress());
    if (presentation === 'panel') {
      await act(async () => rows[3].props.onKeyDown({ key: ' ', preventDefault() {}, stopPropagation() {} }));
    } else {
      await act(async () => rows[3].props.onPress());
    }
    assert.deepEqual(toggled, [tasks[0], tasks[3]]);
  }
});

test('read-only previews retain navigation but omit editing and deletion', async (t) => {
  for (const presentation of ['sheet', 'panel']) {
    const viewer = await renderViewer(t, {
      presentation, readOnly: true, onGoToLesson() {}, relatedTasks: [{ id: 'task', text: 'Read' }],
    });
    const row = viewer.root().findByType('Pressable');
    assert.equal(row.props.disabled, true);
    assert.equal(row.props.onPress, undefined);
    assert.ok(viewer.buttons().includes('schedule.lesson_viewer.go_to_lesson'), presentation);
    assert.ok(!viewer.buttons().includes('common.delete'));
    assert.ok(!viewer.buttons().includes('common.edit'));
  }
});

test('a live editor can open the class form without owner move and delete controls', async t => {
  for (const presentation of ['sheet', 'panel']) {
    const edits = [];
    const viewer = await renderViewer(t, {
      presentation, readOnly: true, onEdit: lesson => edits.push(lesson), onMove() {},
    });
    assert.ok(!viewer.buttons().includes('common.delete'));
    assert.ok(!viewer.buttons().includes('schedule.week_grid.move'));
    await act(async () => viewer.root().findAllByType('Button').find(node => node.props.accessibilityLabel === 'common.edit').props.onPress());
    assert.equal(edits[0].subjectId, 'subject');
  }
});

test('the panel shows the same details and actions beside the week without a sheet', async (t) => {
  const viewer = await renderViewer(t, { presentation: 'panel', onEdit() {}, onAddTask() {} });
  const panel = viewer.root().find((node) => node.type === 'View' && node.props.testID === 'lesson-viewer-panel');
  assert.equal(viewer.root().findAllByType('Sheet').length, 0);
  assert.equal(panel.props.role, 'region');
  assert.equal(panel.props['aria-label'], 'Systems');
  assert.equal(panel.findAllByType('PanelScroll').length, 1);
  assert.ok(viewer.text().includes('Systems'));
  for (const label of ['common.close', 'tasks.add_task', 'common.delete', 'common.edit']) {
    assert.ok(viewer.buttons().includes(label), label);
  }
  const sidePanel = viewer.root().find((node) => node.type?.name === 'SidePanel').props;
  assert.deepEqual([sidePanel.title, sidePanel.mode, sidePanel.visible, sidePanel.headerForeground], ['Systems', 'docked', true, '#ffffff']);
  assert.equal(sidePanel.focusKey, sidePanel.contentKey, 'each class takes focus and fades in place');
});

test('a closing panel keeps its class for the exit and floats when asked', async (t) => {
  const onPanelExited = () => {};
  const viewer = await renderViewer(t, {
    presentation: 'panel', visible: false, panelMode: 'floating', windowClass: 'xlarge', onPanelExited, onEdit() {}, onMove() {},
  });
  const sidePanel = viewer.root().find((node) => node.type?.name === 'SidePanel').props;
  assert.deepEqual([sidePanel.visible, sidePanel.mode, sidePanel.windowClass], [false, 'floating', 'xlarge']);
  assert.equal(sidePanel.appear, true, 'a class opened into a new panel slides it in');
  assert.equal(sidePanel.onExited, onPanelExited, 'the owner learns when the exit has ended');
  assert.ok(viewer.text().includes('Systems'));
  assert.deepEqual(viewer.buttons().slice(-3), ['common.edit', 'schedule.week_grid.move', 'common.delete'], 'the footer holds edit, move and delete');
});

test('deleting removes the class of the shown day and closes only after confirmation', async (t) => {
  for (const confirmed of [false, true]) {
    const calls = [];
    let closed = 0;
    const viewer = await renderViewer(t, {
      lesson: { index: 2 },
      sourceDate: new Date(2026, 10, 11),
      onClose: () => { closed += 1; },
      deleteLesson: async (...args) => { calls.push(args); return confirmed; },
    });
    await act(async () => viewer.root().findByProps({ accessibilityLabel: 'common.delete' }).props.onPress());
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0].index, 2);
    assert.equal(calls[0][1], 2, 'Wednesday');
    assert.equal(closed, confirmed ? 1 : 0);
  }
});
