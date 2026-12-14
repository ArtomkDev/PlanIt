const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const { execFileSync } = require('node:child_process');

process.env.TZ = 'Europe/Kyiv';

const sharedMocks = new Map();

const compileCommonJsModule = (filePath, mocks = new Map()) => {
  const source = fs.readFileSync(filePath, 'utf8');
  const transformed = babel.transformSync(source, {
    filename: filePath,
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code;
  const testModule = new Module(filePath, module);
  testModule.filename = filePath;
  testModule.paths = Module._nodeModulePaths(path.dirname(filePath));
  const originalRequire = testModule.require.bind(testModule);
  testModule.require = (request) => (
    mocks.has(request) ? mocks.get(request)
      : sharedMocks.has(request) ? sharedMocks.get(request) : originalRequire(request)
  );
  testModule._compile(transformed, filePath);
  return testModule.exports;
};

const scheduleCorePath = path.resolve(__dirname, '../src/widgets/scheduleCore.js');
const scheduleTimePath = path.resolve(__dirname, '../src/utils/scheduleTime.js');
const scheduleTime = compileCommonJsModule(scheduleTimePath);
const i18n = compileCommonJsModule(path.resolve(__dirname, '../src/utils/i18n.js'));
const scheduleDisplay = compileCommonJsModule(path.resolve(__dirname, '../src/utils/scheduleDisplay.js'), new Map([
  ['./i18n', i18n],
]));
const syncUtils = compileCommonJsModule(path.resolve(__dirname, '../src/utils/scheduleSync.js'), new Map([
  ['./scheduleDataFingerprint', compileCommonJsModule(path.resolve(__dirname, '../src/utils/scheduleDataFingerprint.js'))],
  ['./scheduleIdentity', compileCommonJsModule(path.resolve(__dirname, '../src/utils/scheduleIdentity.js'))],
  ['./scheduleDisplay', scheduleDisplay],
  ['./i18n', i18n],
]));
const gradientColors = compileCommonJsModule(path.resolve(__dirname, '../src/utils/gradientColors.js'));
const scheduleColors = compileCommonJsModule(path.resolve(__dirname, '../src/utils/scheduleColors.js'), new Map([
  ['./gradientColors', gradientColors],
]));
const scheduleCore = compileCommonJsModule(scheduleCorePath, new Map([
  ['../utils/scheduleTime', scheduleTime],
  ['../utils/scheduleDisplay', scheduleDisplay],
  ['../utils/gradientColors', gradientColors],
  ['../utils/scheduleColors', scheduleColors],
]));
const taskLessonLinking = compileCommonJsModule(path.resolve(__dirname, '../src/utils/taskLessonLinking.js'), new Map([
  ['./scheduleTime', scheduleTime],
]));
const widgetLinking = compileCommonJsModule(path.resolve(__dirname, '../src/widgets/widgetLinking.js'), new Map([
  ['../utils/taskLessonLinking', taskLessonLinking],
]));
sharedMocks.set('../utils/scheduleSync', syncUtils);
sharedMocks.set('../utils/scheduleDisplay', scheduleDisplay);

const createSchedule = () => ({
  repeat: 2,
  starting_week: '2026-03-23',
  start_time: '08:30',
  duration: 45,
  breaks: [15],
  subjects: [
    { id: 'math', name: 'Математика', color: '#0A84FF' },
    { id: 'physics', name: 'Фізика', color: '#FF9500' },
  ],
  schedule: [
    {
      week1: [],
      week2: [
        { id: 'lesson-1', subjectId: 'math', startTime: '10:00', endTime: '10:45' },
        { id: 'lesson-2', subjectId: 'physics', startTime: '11:00', endTime: '11:45' },
      ],
    },
  ],
});

function loadIosWidget(ExtensionStorage, native, mocks = []) {
  const cycle = compileCommonJsModule(path.resolve(__dirname, '../src/widgets/widgetCycle.js'), new Map([
    ['./scheduleCore', scheduleCore],
    ['../utils/gradientColors', gradientColors],
    ['../utils/i18n', i18n],
    ['../utils/scheduleTime', scheduleTime],
  ]));
  const ios = compileCommonJsModule(path.resolve(__dirname, '../src/widgets/iosWidget.js'), new Map([
    ['expo', { requireOptionalNativeModule: name => name === 'ExtensionStorage' ? ExtensionStorage : native }],
    ['@bacons/apple-targets', { ExtensionStorage }],
    ['./widgetCycle', cycle],
    ...mocks,
  ]));
  return { ...cycle, ...ios };
}

test('iOS publishes one local calendar cycle with original indices and only display data', () => {
  const { buildWidgetCycle } = loadIosWidget();
  const schedule = { ...createSchedule(), id: 'my-schedule', name: 'Main schedule' };
  const monday = schedule.schedule[0].week2;
  Object.assign(monday[0], { room: '204', note: 'private', teacherName: 'private', attachments: ['private'] });
  monday.reverse();
  const cycle = buildWidgetCycle(schedule, 'en');
  assert.equal(cycle.anchor, '2026-03-23');
  assert.equal(cycle.labels.timeLeft, 'Time left');
  assert.equal(cycle.labels.startsIn, 'Starts in');
  assert.equal(cycle.days.length, 14);
  assert.deepEqual(cycle.days[0], []);
  assert.deepEqual(cycle.days[7][0], {
    index: 1, subject: 'Математика', location: 'Room 204', color: '#0A84FF', start: 600, end: 645,
  });
  assert.equal(cycle.days[7][1].index, 0);
  assert.doesNotMatch(JSON.stringify(cycle), /private/);
  assert.equal(buildWidgetCycle(schedule, 'uk').name, 'Основний розклад');
  assert.equal(buildWidgetCycle(schedule, 'uk').labels.tomorrow, 'Завтра');
  assert.equal(buildWidgetCycle(schedule, 'uk').labels.timeLeft, 'До кінця');
  assert.equal(buildWidgetCycle(schedule, 'uk').labels.startsIn, 'Через');
  assert.equal(buildWidgetCycle({ ...schedule, repeat: 99 }, 'en').days.length, 84);
  assert.equal(buildWidgetCycle({ ...schedule, starting_week: null }, 'en').days.length, 7);
});

test('iOS keeps the subject gradient once per schedule with the editor angle and stop positions', () => {
  const schedule = createSchedule();
  schedule.gradients = [{
    id: 'private-id', name: 'private-name', angle: -30,
    colors: ['#314BD2', '#007D86', '#26AB80'].map((color, i) => ({ color, position: [0, 0.35, 1][i] })),
  }];
  Object.assign(schedule.subjects[0], { typeColor: 'gradient', colorGradient: 'private-id' });
  schedule.schedule[0].week2[1].gradient = 'private-id';
  const cycle = loadIosWidget().buildWidgetCycle(schedule, 'uk');
  assert.equal(cycle.gradients.length, 1);
  const [gradient] = cycle.gradients;
  assert.equal(gradient.angle, 330);
  assert.equal(gradient.radial, false);
  assert.deepEqual(gradient.stops.filter(stop => [0, 0.35, 1].includes(stop.position)), schedule.gradients[0].colors);
  assert.ok(gradient.stops.every(stop => /^#[0-9A-F]{6}$/.test(stop.color)));
  assert.deepEqual(cycle.days[7].map(item => item.gradientIndex), [0, 0]);
  assert.doesNotMatch(JSON.stringify(cycle), /private/);
  const date = new Date(2026, 2, 30, 10);
  const android = scheduleCore.parseRealSchedule(schedule, date, 0, date);
  assert.equal(android.items[0].color, '#314BD2');
  assert.equal('gradient' in android.items[0], false);
});

test('iOS respects class overrides, radial fills and a solid fallback for broken gradients', () => {
  const schedule = createSchedule();
  schedule.gradients = [{ id: 10, colors: ['#ffffff', '#aaaaaa'] }];
  for (const subject of schedule.subjects) {
    Object.assign(subject, { typeColor: 'gradient', colorGradient: 10 });
  }
  const [first, second] = schedule.schedule[0].week2;
  first.gradient = { type: 'radial', colors: ['#123456', '#abcdef'] };
  second.color = '#456abc';
  const { buildWidgetCycle } = loadIosWidget();
  const cycle = buildWidgetCycle(schedule, 'en');
  assert.equal(cycle.gradients.length, 1);
  assert.equal(cycle.gradients[0].radial, true);
  assert.equal(cycle.gradients[0].stops.at(-1).color, '#ABCDEF');
  assert.equal(cycle.days[7][0].color, '#123456');
  assert.equal(cycle.days[7][1].gradientIndex, undefined);
  assert.equal(cycle.days[7][1].color, '#456ABC');
  first.gradient = 10;
  schedule.gradients[0].colors = [null, 'invalid', '#555555'];
  const solid = buildWidgetCycle(schedule, 'en');
  assert.equal(solid.gradients, undefined);
  assert.equal(solid.days[7][0].gradientIndex, undefined);
  assert.equal(solid.days[7][0].color, '#555555');
});

test('iOS reloads when only the far end of a pinned gradient changes', () => {
  let stored, reloads = 0;
  const ios = loadIosWidget(class {
    get() { return stored; }
    set(key, value) { stored = value; }
    static reloadWidget() { reloads++; }
  });
  const main = { ...createSchedule(), id: 'one' };
  const pinned = { ...createSchedule(), id: 'two' };
  pinned.schedule[0].week2[0].gradient = 'g';
  for (const end of ['#007D86', '#26AB80', '#26AB80']) {
    const gradients = [{ id: 'g', angle: 45, colors: ['#314BD2', end] }];
    ios.publishWidgetSchedule(main, 'uk', [{ ...pinned, gradients }]);
  }
  assert.equal(reloads, 2);
  const snapshot = JSON.parse(stored);
  assert.equal(snapshot.gradients, undefined);
  assert.equal(snapshot.alternatives[0].gradients[0].stops.at(-1).color, '#26AB80');
});

test('iOS refreshes only changed snapshots and clears on deletion and sign-out', async () => {
  let stored = null;
  let reloads = 0;
  const ios = loadIosWidget(class {
    constructor(group) { assert.equal(group, 'group.com.artomk.planit.widgets'); }
    get(key) { assert.equal(key, 'schedule.v1'); return stored; }
    set(key, value) { assert.equal(key, 'schedule.v1'); stored = value; }
    remove(key) { assert.equal(key, 'schedule.v1'); stored = null; }
    static reloadWidget() { reloads++; }
  });
  const service = compileCommonJsModule(path.resolve(__dirname, '../src/widgets/widgetService.js'), new Map([
    ['react-native', { Platform: { OS: 'ios' } }],
    ['./iosWidget', ios], ['./widgetCore', {}], ['./widgetRenderer', {}], ['./widgetSync', {}],
  ]));
  const schedule = { ...createSchedule(), id: 'one' };
  service.syncScheduleToWidget(schedule, 'en', 'private-account');
  assert.doesNotMatch(stored, /private-account/);
  service.syncScheduleToWidget({ ...schedule, version: 2 }, 'en');
  assert.equal(reloads, 1);
  service.syncScheduleToWidget(schedule, 'uk');
  assert.equal(JSON.parse(stored).locale, 'uk-UA');
  const pinned = { ...createSchedule(), id: 'pinned', name: 'Lab' };
  pinned.subjects[0].icon = 'math';
  pinned.schedule[0].week2[0].note = 'private';
  const deleted = { ...schedule, id: 'deleted', isDeleted: true };
  service.syncScheduleToWidget(schedule, 'uk', 'private-account', [schedule, pinned, deleted]);
  const choices = JSON.parse(stored).alternatives;
  assert.deepEqual(choices.map(item => item.scheduleId), ['pinned']);
  assert.equal(choices[0].days[7][0].icon, 'math');
  assert.doesNotMatch(stored, /private|deleted/);
  service.syncScheduleToWidget(schedule, 'uk', 'private-account', [schedule, { ...pinned, isDeleted: true }]);
  assert.deepEqual(JSON.parse(stored).alternatives, []);
  service.syncScheduleToWidget({ ...schedule, isDeleted: true }, 'uk');
  assert.equal(stored, null);
  service.syncScheduleToWidget({ ...schedule, id: 'two' });
  assert.equal(JSON.parse(stored).scheduleId, 'two');
  await service.clearWidgetScheduleData();
  await service.clearWidgetScheduleData();
  assert.equal(reloads, 7);
  assert.equal(stored, null);
  assert.doesNotThrow(() => loadIosWidget().publishWidgetSchedule(schedule, 'uk'));
});

test('the deployable server projection is identical to iOS and does not include private class fields', () => {
  const { outputFiles } = require('esbuild').buildSync({
    entryPoints: [path.resolve(__dirname, '../src/widgets/widgetCycle.js')],
    bundle: true, write: false, platform: 'node', target: 'node22', format: 'cjs',
  });
  const server = new Module('widgetCycle');
  server._compile(outputFiles[0].text, 'widgetCycle.cjs');
  const local = loadIosWidget();
  const schedule = { ...createSchedule(), id: 'college' };
  Object.assign(schedule.schedule[0].week2[0], {
    notes: 'private', attachments: ['private'], teacherName: 'private',
    gradient: { angle: 120, colors: ['#003399', '#5588AA'] },
  });
  for (const lang of ['uk', 'en']) {
    const projection = server.exports.buildWidgetCycle(schedule, lang);
    assert.deepEqual(projection, local.buildWidgetCycle(schedule, lang));
    assert.doesNotMatch(JSON.stringify(projection), /private/);
  }
});

test('iOS binds the account without exposing the user or credential and excludes pending edits from cloud replacement', async t => {
  const oldProject = process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;
  process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID = 'demo-planit';
  t.after(() => {
    if (oldProject === undefined) delete process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;
    else process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID = oldProject;
  });
  let stored, ready = 0, cleared = 0;
  const user = { uid: 'private-account', emailVerified: true, getIdToken: async () => 'private-token' };
  const calls = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    calls.push({ url, options });
    return { ok: true };
  });
  const ios = loadIosWidget(class {
    get() { return stored; }
    set(key, value) { stored = value; }
    remove() { stored = null; }
    static reloadWidget() {}
  }, {
    accountScope: () => 'scope-only', prepareAccess: () => 'digest',
    clearAccess: () => cleared++, accessReady: () => ready++,
  }, [
    ['../config/firebase', { auth: { currentUser: user } }],
    ['../utils/deviceService', { getDeviceId: async () => 'device-1' }],
  ]);
  const schedule = { ...createSchedule(), id: 'main', version: 4, lastSynced: 1, lastModified: 1 };
  const pinned = { ...schedule, id: 'pinned', lastModified: 2 };
  ios.publishWidgetSchedule(schedule, 'en', [pinned], user.uid);
  assert.doesNotMatch(stored, /private|digest/);
  assert.equal(JSON.parse(stored).cloudScope, 'scope-only');
  assert.equal(JSON.parse(stored).cloudVersion, 4);
  assert.equal(JSON.parse(stored).alternatives[0].cloudVersion, undefined);
  await Promise.all([ios.syncWidgetAccess(), ios.syncWidgetAccess()]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://europe-west1-demo-planit.cloudfunctions.net/iosWidgetCloud');
  assert.deepEqual(JSON.parse(calls[0].options.body), { action: 'register', deviceId: 'device-1', keyHash: 'digest' });
  assert.equal(ready, 1);
  ios.publishWidgetSchedule(null);
  assert.equal(cleared, 1);
  assert.equal(stored, null);
  const pending = ios.syncWidgetAccess();
  ios.publishWidgetSchedule(null);
  await pending;
  assert.equal(ready, 1);
  assert.equal(calls.length, 1);
});

test('two Expo prebuilds embed one iOS widget extension with the shared App Group', async t => {
  const { compileModsAsync, withPlugins } = require('expo/config-plugins');
  const plugin = require('@bacons/apple-targets/app.plugin');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'planit-widget-build-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const template = path.join(path.dirname(require.resolve('expo/package.json')), 'template.tgz');
  execFileSync('tar', ['-xzf', template, '-C', root, '--strip-components=1', 'package/ios']);
  fs.cpSync(path.resolve(__dirname, '../targets/PlanItWidgets'), path.join(root, 'targets/PlanItWidgets'), { recursive: true });
  const groups = { 'com.apple.security.application-groups': ['group.com.artomk.planit.widgets'] };
  const cwd = process.cwd();
  try {
    process.chdir(root);
    for (let pass = 0; pass < 2; pass++) {
      const config = withPlugins({
        name: 'PlanIt', slug: 'planit', version: '1.0.0', _internal: { projectRoot: root },
        ios: { bundleIdentifier: 'com.artomk.planit', supportsTablet: false, entitlements: groups },
      }, [plugin]);
      assert.deepEqual(config.extra.eas.build.experimental.ios.appExtensions, [{
        targetName: 'PlanItWidgets', bundleIdentifier: 'com.artomk.planit.widgets',
        entitlements: { ...groups, 'aps-environment': 'development' },
      }]);
      await compileModsAsync(config, { projectRoot: root, platforms: ['ios'] });
      const project = fs.readFileSync('ios/HelloWorld.xcodeproj/project.pbxproj', 'utf8');
      assert.equal(project.match(/name = PlanItWidgets;/g)?.length, 1);
      assert.match(project, /PlanItWidgets\.appex in Embed Foundation Extensions/);
      assert.match(fs.readFileSync('ios/.targets/PlanItWidgets/generated.entitlements', 'utf8'),
        /<string>group\.com\.artomk\.planit\.widgets<\/string>/);
    }
  } finally {
    process.chdir(cwd);
  }
});

test('WidgetKit typechecks and handles colors, day navigation, DST, breaks and rollover', {
  skip: process.platform !== 'darwin' && 'Requires Xcode and the iOS simulator SDK',
}, t => {
  const target = path.resolve(__dirname, '../targets/PlanItWidgets');
  const sdk = execFileSync('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path'], { encoding: 'utf8' }).trim();
  const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
  execFileSync('xcrun', ['swiftc', '-typecheck', '-parse-as-library', '-sdk', sdk,
    '-target', arch + '-apple-ios16.4-simulator', ...fs.readdirSync(target).filter(f => f.endsWith('.swift'))],
  { cwd: target });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planit-widget-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const binary = path.join(dir, 'timeline');
  execFileSync('xcrun', ['swiftc', path.join(target, 'ScheduleTimeline.swift'),
    path.join(target, 'AgendaNavigation.swift'),
    path.join(target, 'AgendaPalette.swift'), path.join(__dirname, 'widgetTimeline.swift'), '-o', binary]);
  const { buildWidgetCycle } = loadIosWidget();
  const main = { ...createSchedule(), id: 'a+b & c' };
  main.schedule[0].week2[0].gradient = { angle: 30, colors: ['#314BD2', '#007D86'] };
  const cycle = buildWidgetCycle(main, 'uk');
  cycle.alternatives = [buildWidgetCycle({ ...createSchedule(), id: 'pinned' }, 'uk')];
  const url = execFileSync(binary, [], { input: JSON.stringify(cycle), encoding: 'utf8' }).trim();
  assert.deepEqual(widgetLinking.parseWidgetLessonIntent(new URL(url).searchParams.get('lessonViewIntent')).lessonRef,
    { scheduleId: cycle.scheduleId, date: '2026-04-13', lessonIndex: 0 });
});

test('uses DST-safe calendar weeks and one injected clock snapshot', () => {
  const now = new Date(2026, 2, 30, 10, 15, 30, 0);
  const result = scheduleCore.parseRealSchedule(createSchedule(), now, 0, now);

  assert.equal(result.currentWeekNum, 2);
  assert.equal(result.items[0].subject, 'Математика');
  assert.equal(result.items[0].isCurrent, true);
  assert.equal(result.items[0].minutesLeft, 30);
  assert.equal(result.nextTransitionAt, new Date(2026, 2, 30, 10, 45, 0, 0).getTime());
});

test('switches current lesson exactly at the boundary', () => {
  const now = new Date(2026, 2, 30, 10, 45, 0, 0);
  const result = scheduleCore.parseRealSchedule(createSchedule(), now, 0, now);

  assert.equal(result.items[0].isCurrent, false);
  assert.equal(result.items[1].type, 'break');
  assert.equal(result.items[1].isCurrent, true);
  assert.equal(result.nextTransitionAt, new Date(2026, 2, 30, 11, 0, 0, 0).getTime());
});

test('shows leading free time only before the first class today', () => {
  const schedule = createSchedule();
  schedule.schedule[0].week2[0].slotIndex = 2;
  const monday = new Date(2026, 2, 30, 9, 0);
  const today = scheduleCore.parseRealSchedule(schedule, monday, 0, monday);
  assert.equal(today.items[0].type, 'break');
  assert.equal(today.items[0].isFree, true);
  assert.equal(today.items[0].isCurrent, true);

  for (const dateOffset of [-1, 1]) {
    const now = new Date(2026, 2, 30 - dateOffset, 9, 0);
    const { items } = scheduleCore.parseRealSchedule(schedule, monday, dateOffset, now);
    assert.deepEqual(items.map(item => item.type), ['lesson', 'lesson']);
  }
});

test('widget details use the lesson note, formatted location and legacy fallbacks', () => {
  const schedule = createSchedule();
  schedule.subjects[0].building = '1';
  schedule.subjects[0].cabinet = 'Old room';
  Object.assign(schedule.schedule[0].week2[0], { room: '204', note: 'Bring a calculator', info: 'Old note' });
  Object.assign(schedule.schedule[0].week2[1], { cabinet: 'Lab A', notes: 'Lab report' });
  const now = new Date(2026, 2, 30, 10, 15);
  const { items } = scheduleCore.parseRealSchedule(schedule, now, 0, now);
  assert.equal(items[0].details, 'Bldg 1, Room 204 • Bring a calculator');
  assert.equal(items.at(-1).details, 'Lab A • Lab report');
});

test('widget colors resolve lesson gradients and preserve explicit lesson colors', () => {
  const schedule = createSchedule();
  schedule.gradients = [{ id: 'lesson-gradient', colors: [{ color: '#1a2b3c' }, '#abcdef'] }];
  schedule.schedule[0].week2[0].gradient = 'lesson-gradient';
  Object.assign(schedule.schedule[0].week2[1], { gradient: 'lesson-gradient', color: ['#123456'] });
  const now = new Date(2026, 2, 30, 10, 15);
  const { items } = scheduleCore.parseRealSchedule(schedule, now, 0, now);
  assert.equal(items[0].color, '#1A2B3C');
  assert.equal(items.at(-1).color, '#123456');
});

test('caps legacy repeat values to the supported schedule cycle', () => {
  const now = new Date(2026, 2, 30, 10, 15, 30, 0);
  const schedule = createSchedule();
  schedule.repeat = 99;

  const result = scheduleCore.parseRealSchedule(schedule, now, 0, now);

  assert.equal(result.totalWeeks, 12);
});

test('builds a presentation-ready model and schedules the next boundary', () => {
  const widgetCorePath = path.resolve(__dirname, '../src/widgets/widgetCore.js');
  const widgetCore = compileCommonJsModule(widgetCorePath, new Map([
    ['./scheduleCore', scheduleCore],
    ['@react-native-async-storage/async-storage', {
      __esModule: true,
      default: {},
    }],
    ['react-native', {
      NativeModules: {},
      Platform: { OS: 'android' },
    }],
  ]));
  const now = new Date(2026, 2, 30, 10, 15, 30, 0);
  const model = widgetCore.buildScheduleWidgetModel({
    schedule: createSchedule(),
    lang: 'uk',
    dateOffset: 0,
    now,
  });

  assert.equal(model.headerText, 'Сьогодні');
  assert.equal(model.dateInfo, '30 березня • Тиждень 2');
  assert.equal(model.items[0].isCurrent, true);
  assert.equal(
    model.nextRefreshAt,
    new Date(2026, 2, 30, 10, 45, 0, 0).getTime() + 750,
  );
});

test('provides localized native labels and row text from the schedule model', () => {
  const widgetCore = compileCommonJsModule(path.resolve(__dirname, '../src/widgets/widgetCore.js'), new Map([
    ['./scheduleCore', scheduleCore],
    ['@react-native-async-storage/async-storage', { __esModule: true, default: {} }],
    ['react-native', { NativeModules: {}, Platform: { OS: 'android' } }],
  ]));
  const model = widgetCore.buildScheduleWidgetModel({
    schedule: createSchedule(), lang: 'uk', now: new Date(2026, 2, 30, 10, 45),
  });
  assert.equal(model.labels.today, 'Сьогодні');
  assert.equal(model.labels.now, 'Зараз');
  assert.equal(model.labels.openSettings, 'Відкрити налаштування');
  assert.match(model.items[0].title, /Математика/);
  assert.match(model.items[0].subtitle, /10:00 - 10:45/);
  assert.equal(model.items[1].title, 'Перерва · 15 хв');
  assert.equal(model.items[1].subtitle, '10:45 - 11:00');
});

test('waits for the native widget commit before completing a headless task', async () => {
  const model = { hasSchedule: true, nextRefreshAt: 1234 };
  const scheduled = [];
  const rendered = [];
  let commit;
  const committed = new Promise((resolve) => { commit = resolve; });
  const renderer = compileCommonJsModule(path.resolve(__dirname, '../src/widgets/widgetRenderer.js'), new Map([
    ['expo', { isRunningInExpoGo: () => false }],
    ['react-native', { Platform: { OS: 'android' }, NativeModules: { ScheduleWidget: { render: (id, json) => {
      rendered.push([id, JSON.parse(json)]);
      return committed;
    } } } }],
    ['react-native-android-widget', {}],
    ['./widgetCore', {
      getScheduleWidgetSnapshot: async () => model,
      scheduleNextWidgetRefresh: (time) => scheduled.push(time),
    }],
  ]));
  const task = renderer.renderScheduleWidgetTask({ widgetId: 7 });
  await Promise.resolve();
  assert.deepEqual(rendered, [[7, model]]);
  assert.deepEqual(scheduled, []);
  commit();
  assert.equal(await task, model);
  assert.deepEqual(scheduled, [1234]);
});

test('updates multiple widget instances with one storage read and one schedule calculation', async () => {
  let reads = 0;
  let calculations = 0;
  let queries = 0;
  const rendered = [];
  const state = { schedule: createSchedule() };
  const model = { hasSchedule: true, nextRefreshAt: 2345 };
  const renderer = compileCommonJsModule(path.resolve(__dirname, '../src/widgets/widgetRenderer.js'), new Map([
    ['expo', { isRunningInExpoGo: () => false }],
    ['react-native', {
      Platform: { OS: 'android' },
      NativeModules: { ScheduleWidget: { render: async (id, json) => {
        rendered.push([id, JSON.parse(json)]);
      } } },
      TurboModuleRegistry: { get: name => name === 'AndroidWidget' ? { getWidgetInfo() {} } : null },
    }],
    ['react-native-android-widget', { getWidgetInfo: async () => {
      queries++;
      return [{ widgetId: 1 }, { widgetId: 2 }];
    } }],
    ['./widgetCore', {
      SCHEDULE_WIDGET_NAME: 'ScheduleWidget',
      readWidgetState: async () => { reads++; return state; },
      getScheduleWidgetSnapshot: async (_now, input) => {
        calculations++;
        assert.equal(input, state);
        return model;
      },
      scheduleNextWidgetRefresh: (time) => assert.equal(time, 2345),
    }],
  ]));
  await renderer.refreshScheduleWidgets();
  assert.equal(reads, 1);
  assert.equal(calculations, 1);
  assert.equal(queries, 1);
  assert.deepEqual(rendered, [[1, model], [2, model]]);
});

test('registers headless widget tasks without loading the application UI', () => {
  const registered = [];
  let appLoads = 0;
  const App = () => null;
  compileCommonJsModule(path.resolve(__dirname, '../index.js'), new Map([
    ['expo', { registerRootComponent: (component) => registered.push(component), isRunningInExpoGo: () => false }],
    ['react-native', { Platform: { OS: 'android' } }],
    ['react', { createElement: (component) => component }],
    ['./App', { get default() { appLoads++; return App; } }],
    ['react-native-android-widget', { registerWidgetTaskHandler: (task) => registered.push(task) }],
    ['./src/widgets/widgetTask', { widgetTask: () => {} }],
    ['./src/widgets/widgetPushTask', {}],
  ]));
  assert.equal(registered.length, 2);
  assert.equal(appLoads, 0);
  assert.equal(registered[0]({}), App);
  assert.equal(appLoads, 1);
});

test('persists widget language and uses it for background rendering', async () => {
  const values = new Map();
  let cacheClears = 0;
  const widgetCore = compileCommonJsModule(path.resolve(__dirname, '../src/widgets/widgetCore.js'), new Map([
    ['./scheduleCore', scheduleCore],
    ['@react-native-async-storage/async-storage', {
      __esModule: true,
      default: {
        setItem: async (key, value) => values.set(key, value),
        getItem: async (key) => values.get(key) ?? null,
        multiGet: async (keys) => keys.map((key) => [key, values.get(key) ?? null]),
        multiRemove: async (keys) => keys.forEach((key) => values.delete(key)),
      },
    }],
    ['react-native', {
      NativeModules: { ScheduleWidget: { clearCache: async () => { cacheClears++; } } },
      Platform: { OS: 'android' },
    }],
  ]));
  const now = new Date(2026, 2, 30, 10, 15);
  await widgetCore.persistWidgetSchedule(createSchedule(), 'uk-UA');
  assert.equal((await widgetCore.getScheduleWidgetSnapshot(now)).headerText, 'Сьогодні');
  await widgetCore.persistWidgetSchedule(createSchedule(), 'en-US');
  const english = await widgetCore.getScheduleWidgetSnapshot(now);
  assert.equal(english.headerText, 'Today');
  assert.match(english.dateInfo, /March 30.*Week 2/);
  await widgetCore.persistWidgetSchedule(null, 'uk');
  const empty = await widgetCore.readWidgetState();
  assert.equal(empty.schedule, null);
  assert.equal(empty.lang, 'uk');
  assert.equal(cacheClears, 1);
  await widgetCore.clearWidgetData();
  assert.equal(values.has('widget_language'), false);
  assert.equal(cacheClears, 2);
});

test('prebuild installs native widget resources, service and initial layout idempotently', async (context) => {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'planit-widget-'));
  context.after(() => fs.rmSync(projectRoot, { recursive: true, force: true }));
  const packageName = 'com.example.planit';
  const sourceDir = path.join(projectRoot, 'app/src/main/java/com/example/planit/widget');
  const xmlDir = path.join(projectRoot, 'app/src/main/res/xml');
  fs.mkdirSync(sourceDir, { recursive: true });
  fs.mkdirSync(xmlDir, { recursive: true });
  fs.writeFileSync(path.join(sourceDir, 'ScheduleWidget.java'), `package ${packageName}.widget;

import com.reactnativeandroidwidget.RNWidgetProvider;

public class ScheduleWidget extends RNWidgetProvider {}`);
  fs.writeFileSync(path.join(xmlDir, 'widgetprovider_schedulewidget.xml'),
    '<appwidget-provider android:initialLayout="@layout/rn_widget" />');
  const plugin = require('../plugins/withWidgetUpdateScheduler');
  const config = plugin({ android: { package: packageName } });
  const modRequest = { platformProjectRoot: projectRoot };
  const input = { ...config, modRequest };
  await config.mods.android.finalized(input);
  const rendererPath = path.join(sourceDir, 'ScheduleWidgetRenderer.java');
  const generated = fs.readFileSync(rendererPath, 'utf8');
  assert.match(generated, /package com\.example\.planit\.widget/);
  assert.doesNotMatch(generated, /__PACKAGE__/);
  assert.match(generated, /BuildConfig.DEBUG \? "\.widget.WidgetLaunchActivity" : "\.MainActivity"/);
  const debugManifest = fs.readFileSync(path.join(projectRoot, 'app/src/debug/AndroidManifest.xml'), 'utf8');
  assert.equal(debugManifest.match(/com.example.planit.widget.WidgetLaunchActivity/g).length, 1);
  const debugLauncher = fs.readFileSync(path.join(projectRoot, 'app/src/debug/java/com/example/planit/widget/WidgetLaunchActivity.java'), 'utf8');
  assert.doesNotMatch(debugLauncher, /__PACKAGE__/);
  assert.match(debugLauncher, /controller.handleIntent\(lesson, null\)/);
  assert.match(debugLauncher, /Intent.ACTION_MAIN/);
  assert.match(debugLauncher, /getAppHost\(\).destroy/);
  assert.equal(fs.existsSync(path.join(sourceDir, 'WidgetLaunchActivity.java')), false, 'Expo launcher integration stays out of release sources');
  assert.match(generated, /PendingIntent.getActivity\(context, widgetId, intent, flags\)/);
  assert.match(generated, /Intent.ACTION_VIEW/);
  assert.match(generated, /appendQueryParameter\("lessonViewIntent"/);
  assert.match(generated, /data.put\("scheduleId", model.optString\("scheduleId"\)\)/);
  assert.match(generated, /model.optString\("targetDateStr", model.optString\("targetDateIso"\)\)/);
  assert.match(generated, /item.optInt\("lessonIndex", -1\)/);
  assert.match(generated, /setOnClickFillInIntent\(R.id.planit_widget_row, null\)/);
  assert.match(fs.readFileSync(path.join(sourceDir, 'ScheduleWidget.java'), 'utf8'), /extends CoreWidgetProvider/);
  assert.match(fs.readFileSync(path.join(xmlDir, 'widgetprovider_schedulewidget.xml'), 'utf8'),
    /initialLayout="@layout\/planit_schedule_widget"/);
  for (const file of ['planit_schedule_widget.xml', 'planit_schedule_widget_row.xml']) {
    assert.ok(fs.existsSync(path.join(projectRoot, 'app/src/main/res/layout', file)));
  }
  const rowXml = fs.readFileSync(path.join(projectRoot, 'app/src/main/res/layout/planit_schedule_widget_row.xml'), 'utf8');
  assert.match(rowXml, /<FrameLayout\b[^>]*>\s*(?:<!--[\s\S]*?-->\s*)?<LinearLayout\s+android:id="@\+id\/planit_widget_row"/,
    'the click target must be nested: Android retains a root fill-in tag when a recycled break clears its listener');
  await config.mods.android.finalized(input);
  assert.equal(fs.readFileSync(rendererPath, 'utf8'), generated);

  const { withAndroidManifest } = require('@expo/config-plugins');
  const seeded = withAndroidManifest({ android: { package: packageName } }, (manifestConfig) => {
    manifestConfig.modResults.manifest.application[0].receiver = [{ $: { 'android:name': '.widget.ScheduleWidget' } }];
    return manifestConfig;
  });
  const chainedConfig = plugin(seeded);
  const manifest = { manifest: { application: [{}] } };
  const manifestInput = { ...chainedConfig, modRequest, modResults: manifest };
  await chainedConfig.mods.android.manifest(manifestInput);
  await chainedConfig.mods.android.manifest(manifestInput);
  assert.equal(manifest.manifest.application[0].service.length, 1);
  assert.equal(manifest.manifest.application[0].service[0].$['android:permission'], 'android.permission.BIND_REMOTEVIEWS');
  assert.equal(manifest.manifest.application[0].service[0].$['android:exported'], 'false');
  const actions = manifest.manifest.application[0].receiver[0]['intent-filter'][0].action;
  assert.equal(actions.length, 6);
  assert.ok(actions.every((entry) => typeof entry.$['android:name'] === 'string'));

  const scheduler = fs.readFileSync(path.join(sourceDir, 'WidgetUpdateScheduler.java'), 'utf8');
  assert.match(scheduler, /ScheduleWidgetSyncWorker.class, 15, TimeUnit.MINUTES/);
  assert.match(scheduler, /setRequiredNetworkType\(NetworkType.CONNECTED\)/);
  assert.match(scheduler, /ExistingPeriodicWorkPolicy.KEEP/);
  assert.match(fs.readFileSync(path.join(sourceDir, 'ScheduleWidgetSyncWorker.java'), 'utf8'), /WIDGET_SYNC/);
  const gradle = { ...config, modRequest, modResults: { contents: 'dependencies {\n}' } };
  await config.mods.android.appBuildGradle(gradle);
  await config.mods.android.appBuildGradle(gradle);
  assert.equal(gradle.modResults.contents.match(/androidx.work:work-runtime/g).length, 1);
});

const createWidgetHarness = (nativeModules) => {
  const values = new Map();
  const enabled = [];
  const storage = {
    getItem: async key => values.get(key) ?? null,
    setItem: async (key, value) => values.set(key, value),
    removeItem: async key => values.delete(key),
    multiGet: async keys => keys.map(key => [key, values.get(key) ?? null]),
    multiRemove: async keys => keys.forEach(key => values.delete(key)),
  };
  const core = compileCommonJsModule(path.resolve(__dirname, '../src/widgets/widgetCore.js'), new Map([
    ['./scheduleCore', scheduleCore],
    ['@react-native-async-storage/async-storage', { __esModule: true, default: storage }],
    ['react-native', { Platform: { OS: 'android' }, NativeModules: nativeModules ?? {
      ScheduleWidget: { clearCache: async () => {} },
      WidgetUpdateScheduler: { setCloudSyncEnabled: value => enabled.push(value) },
    } }],
  ]));
  return { core, values, storage, enabled };
};

test('clears and skips widget refresh and subscription in Expo Go or with missing native modules', async () => {
  const linkedRenderer = { render: () => assert.fail('Unexpected native widget render') };
  const linkedLibrary = { getWidgetInfo: () => assert.fail('Unexpected native widget query') };
  for (const [expoGo, scheduleWidget, androidWidget] of [
    [true, linkedRenderer, linkedLibrary],
    [false, undefined, linkedLibrary],
    [false, linkedRenderer, null],
  ]) {
    const nativeModules = { ScheduleWidget: scheduleWidget };
    const { core, values, storage } = createWidgetHarness(nativeModules);
    const reactNative = {
      Platform: { OS: 'android' },
      NativeModules: nativeModules,
      TurboModuleRegistry: { get: () => androidWidget },
    };
    let widgetLibraryAccesses = 0;
    const widgetLibrary = { get getWidgetInfo() {
      widgetLibraryAccesses++;
      throw new Error('LINKING_ERROR');
    } };
    const loadWidgetModule = (name, mocks) => (
      compileCommonJsModule(path.resolve(__dirname, `../src/widgets/${name}.js`), new Map([
        ['react-native', reactNative],
        ['expo', { isRunningInExpoGo: () => expoGo }],
        ['react-native-android-widget', widgetLibrary],
        ['@react-native-async-storage/async-storage', { __esModule: true, default: storage }],
        ['./widgetCore', core],
        ...mocks,
      ]))
    );
    const renderer = loadWidgetModule('widgetRenderer', []);
    let authAccesses = 0;
    const sync = loadWidgetModule('widgetSync', [
      ['./widgetRenderer', renderer],
      ['../config/firebase', { get auth() { authAccesses++; return null; } }],
    ]);
    const service = loadWidgetModule('widgetService', [['./widgetRenderer', renderer], ['./widgetSync', sync]]);
    values.set('widget_active_schedule', JSON.stringify(createSchedule()));

    await service.clearWidgetScheduleData();
    assert.equal(values.has('widget_active_schedule'), false);
    await renderer.refreshScheduleWidgets();
    if (expoGo || !scheduleWidget) assert.equal(await renderer.renderScheduleWidgetTask({ widgetId: 7 }), null);
    await service.syncWidgetPushSubscription();
    assert.equal(widgetLibraryAccesses, 0);
    assert.equal(authAccesses, 0);
  }
});

const cleanSchedule = (version = 1) => ({
  ...createSchedule(), id: 'schedule-1', version, lastModified: version, lastSynced: version,
});

test('widget rows format long breaks and free time in hours and minutes', () => {
  const { core } = createWidgetHarness();
  const schedule = cleanSchedule();
  const beforeClass = core.buildScheduleWidgetModel({ schedule, now: new Date(2026, 2, 30, 9, 0) });
  assert.equal(beforeClass.items[0].title, 'Free time · 1 h 30 min');

  schedule.start_time = '10:00';
  schedule.breaks = [90];
  Object.assign(schedule.schedule[0].week2[1], { startTime: '12:15', endTime: '13:00' });
  const duringBreak = core.buildScheduleWidgetModel({ schedule, now: new Date(2026, 2, 30, 11, 0) });
  assert.equal(duringBreak.items[1].title, 'Break · 1 h 30 min');
});

const flushWidgetWork = async () => {
  for (let turn = 0; turn < 5; turn++) await new Promise(resolve => setImmediate(resolve));
};

const createCloudHarness = async (options = {}) => {
  const harness = createWidgetHarness();
  await harness.core.persistWidgetSchedule(options.schedule || cleanSchedule(), 'uk', 'user-1');
  const auth = { currentUser: { uid: 'user-1', emailVerified: true }, authStateReady: async () => {} };
  let reads = 0, renders = 0;
  const registrations = [];
  const sync = compileCommonJsModule(path.resolve(__dirname, '../src/widgets/widgetSync.js'), new Map([
    ['@react-native-async-storage/async-storage', { __esModule: true, default: harness.storage }],
    ['react-native', { Platform: { OS: 'android' } }],
    ['./widgetCore', harness.core],
    ['./widgetRenderer', {
      getScheduleWidgetInfos: async () => options.widgets || [{ widgetId: 1 }],
      refreshScheduleWidgets: async () => { renders++; },
    }],
    ['../config/firebase', { auth }],
    ['../config/firestore', { getWidgetScheduleFromServer: async (...args) => {
      reads++;
      assert.deepEqual(args, ['user-1', 'schedule-1']);
      return options.read ? options.read() : cleanSchedule(2);
    } }],
    ['expo-notifications', { getDevicePushTokenAsync: async () => ({ type: 'android', data: 'native-token' }) }],
    ['../utils/deviceService', { syncWidgetPushRegistration: async (...args) => { registrations.push(args); return true; } }],
  ]));
  return { ...harness, sync, auth, registrations, reads: () => reads, renders: () => renders };
};

test('widget snapshots bind cloud data to an account and preserve legacy guest caches', async () => {
  const { core, values, enabled } = createWidgetHarness();
  values.set('widget_active_schedule', JSON.stringify(cleanSchedule()));
  assert.equal((await core.readWidgetState()).userId, null);
  await core.persistWidgetSchedule(cleanSchedule(), 'uk', 'user-1');
  assert.equal((await core.readWidgetState()).userId, 'user-1');
  assert.equal(enabled.at(-1), true);
  values.set('widget_cloud_check', '{}');
  await core.recordWidgetIntent('OPEN_SCHEDULE_SELECTOR');
  assert.equal(values.has('widget_intent'), true);
  await core.clearWidgetData();
  assert.equal(enabled.at(-1), false);
  assert.equal(values.has('widget_cloud_check'), false);
  assert.equal(values.has('widget_intent'), false);
  values.set('widget_active_schedule', '{corrupt');
  await core.persistWidgetSchedule(cleanSchedule(), 'uk', 'user-1');
  assert.equal((await core.readWidgetState()).schedule.id, 'schedule-1');
});

test('cloud commits cannot overwrite a foreground edit or a changed widget selection', async () => {
  const { core } = createWidgetHarness();
  await core.persistWidgetSchedule(cleanSchedule(), 'uk', 'user-1');
  const initial = await core.readWidgetState();
  await core.setWidgetSelectedScheduleId('other');
  assert.equal(await core.applyWidgetCloudSchedule(initial, cleanSchedule(2)), false);
  const selected = await core.readWidgetState();
  await core.persistWidgetSchedule({ ...cleanSchedule(), name: 'Local edit', lastModified: 10 }, 'uk', 'user-1');
  assert.equal(await core.applyWidgetCloudSchedule(selected, cleanSchedule(2)), false);
  assert.equal((await core.readWidgetState()).schedule.name, 'Local edit');
});

test('foreground startup cannot downgrade a newer widget snapshot but local edits take priority', async () => {
  const { core } = createWidgetHarness();
  await core.persistWidgetSchedule(cleanSchedule(3), 'uk', 'user-1');
  await core.persistWidgetSchedule(cleanSchedule(1), 'uk', 'user-1');
  assert.equal((await core.readWidgetState()).schedule.version, 3);
  await core.persistWidgetSchedule({ ...cleanSchedule(1), name: 'Offline edit', lastModified: 4 }, 'uk', 'user-1');
  assert.equal((await core.readWidgetState()).schedule.name, 'Offline edit');
});

test('background cloud sync restores auth and refreshes the selected schedule without the UI', async () => {
  const harness = await createCloudHarness();
  let restored = false;
  harness.auth.authStateReady = async () => { restored = true; };
  assert.equal(await harness.sync.syncWidgetFromCloud(), true);
  assert.equal(restored, true);
  assert.equal((await harness.core.readWidgetState()).schedule.version, 2);
  assert.equal(harness.renders(), 1);
  assert.equal(await harness.sync.syncWidgetFromCloud(), false);
  assert.equal(harness.reads(), 1);
});

test('push invalidations bypass polling throttle and ignore duplicates, old versions and other schedules', async () => {
  let version = 2;
  const harness = await createCloudHarness({ read: async () => cleanSchedule(version) });
  await harness.sync.syncWidgetFromCloud();
  version = 3;
  const push = { force: true, userId: 'user-1', scheduleId: 'schedule-1', version: '3' };
  assert.equal(await harness.sync.syncWidgetFromCloud(push), true);
  assert.equal(await harness.sync.syncWidgetFromCloud(push), false);
  await harness.sync.syncWidgetFromCloud({ ...push, userId: 'other', version: '4' });
  await harness.sync.syncWidgetFromCloud({ ...push, scheduleId: 'other', version: '4' });
  assert.equal(harness.reads(), 2);
  assert.equal((await harness.core.readWidgetState()).schedule.version, 3);
});

test('simultaneous widget instances share a cloud read and forced updates recheck after it', async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  let calls = 0;
  const harness = await createCloudHarness({ read: () => ++calls === 1 ? pending : cleanSchedule(3) });
  const first = harness.sync.syncWidgetFromCloud();
  const second = harness.sync.syncWidgetFromCloud();
  const push = harness.sync.syncWidgetFromCloud({ force: true, version: 3 });
  await flushWidgetWork();
  assert.equal(harness.reads(), 1);
  release(cleanSchedule(2));
  await Promise.all([first, second, push]);
  assert.equal(harness.reads(), 2);
  assert.equal((await harness.core.readWidgetState()).schedule.version, 3);
});

test('offline failures and unsynced edits retain the last usable widget data', async () => {
  const offline = await createCloudHarness({ read: async () => { throw Object.assign(new Error('Offline'), { code: 'unavailable' }); } });
  assert.equal(await offline.sync.syncWidgetFromCloud(), false);
  assert.equal((await offline.core.readWidgetState()).schedule.version, 1);
  const dirty = await createCloudHarness({ schedule: { ...cleanSchedule(), lastModified: 5 } });
  assert.equal(await dirty.sync.syncWidgetFromCloud({ force: true }), false);
  assert.equal(dirty.reads(), 1);
  assert.equal((await dirty.core.readWidgetState()).schedule.lastModified, 5);
  assert.equal(dirty.renders(), 0);
  const push = { force: true, version: 3 };
  await offline.sync.syncWidgetFromCloud(push);
  await offline.sync.syncWidgetFromCloud(push);
  assert.equal(offline.reads(), 2);
});

test('deleted schedules and revoked sessions clear the widget without resurrecting data', async () => {
  for (const read of [async () => null, async () => { throw Object.assign(new Error('Revoked'), { code: 'device/revoked' }); }]) {
    const harness = await createCloudHarness({ read });
    assert.equal(await harness.sync.syncWidgetFromCloud(), true);
    assert.equal((await harness.core.readWidgetState()).schedule, null);
    assert.equal(harness.enabled.at(-1), false);
  }
  const dirtyRevoked = await createCloudHarness({
    schedule: { ...cleanSchedule(), lastModified: 5 },
    read: async () => { throw Object.assign(new Error('Revoked'), { code: 'device/revoked' }); },
  });
  assert.equal(await dirtyRevoked.sync.syncWidgetFromCloud(), true);
  assert.equal((await dirtyRevoked.core.readWidgetState()).schedule, null);
});

test('an account switch during a cloud request cannot commit the previous account data', async () => {
  let release;
  const harness = await createCloudHarness({ read: () => new Promise(resolve => { release = resolve; }) });
  const syncing = harness.sync.syncWidgetFromCloud();
  await flushWidgetWork();
  harness.auth.currentUser = { uid: 'user-2', emailVerified: true };
  await harness.core.persistWidgetSchedule({ ...cleanSchedule(), name: 'Other account' }, 'uk', 'user-2');
  release(cleanSchedule(2));
  assert.equal(await syncing, false);
  assert.equal((await harness.core.readWidgetState()).schedule.name, 'Other account');
});

test('a slow initial cloud read can complete within the cold-start request budget', async context => {
  const harness = await createCloudHarness({
    read: () => new Promise(resolve => setTimeout(() => resolve(cleanSchedule(2)), 9000)),
  });
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const syncing = harness.sync.syncWidgetFromCloud();
  await flushWidgetWork();
  context.mock.timers.tick(9001);
  assert.equal(await syncing, true);
  assert.equal((await harness.core.readWidgetState()).schedule.version, 2);
});

test('timed out cloud reads never write late results into the widget cache', async context => {
  let release;
  const harness = await createCloudHarness({ read: () => new Promise(resolve => { release = resolve; }) });
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const syncing = harness.sync.syncWidgetFromCloud();
  await flushWidgetWork();
  context.mock.timers.tick(12001);
  assert.equal(await syncing, false);
  release(cleanSchedule(2));
  await flushWidgetWork();
  assert.equal((await harness.core.readWidgetState()).schedule.version, 1);
  assert.equal(harness.renders(), 0);
});

test('push registration uses native tokens only for the current account and installed widgets', async () => {
  const installed = await createCloudHarness();
  await installed.sync.syncWidgetPushSubscription();
  assert.deepEqual(installed.registrations, [['user-1', 'schedule-1', 'native-token']]);
  await installed.sync.syncWidgetPushSubscription();
  assert.equal(installed.registrations.length, 1);
  installed.auth.currentUser = null;
  await installed.sync.syncWidgetPushSubscription();
  assert.equal(installed.registrations.length, 1);
  const removed = await createCloudHarness({ widgets: [] });
  await removed.sync.syncWidgetPushSubscription();
  assert.deepEqual(removed.registrations, [['user-1', null, null]]);
});

test('notification tasks process only widget invalidations and preserve the native payload contract', async () => {
  let task;
  const updates = [];
  compileCommonJsModule(path.resolve(__dirname, '../src/widgets/widgetPushTask.js'), new Map([
    ['expo', { requireOptionalNativeModule: () => ({}) }],
    ['react-native', { AppRegistry: { registerHeadlessTask: () => {} } }],
    ['expo-task-manager', { defineTask: (_name, handler) => { task = handler; } }],
    ['expo-notifications', { registerTaskAsync: async () => {}, addPushTokenListener: () => {} }],
    ['./widgetSync', { syncWidgetFromCloud: async value => updates.push(value) }],
  ]));
  await task({ data: { data: { type: 'account_login' } } });
  await task({ data: { data: { type: 'widget_schedule_changed' } } });
  await task({ data: { data: { type: 'widget_schedule_changed', userId: 'user-1', scheduleId: 'schedule-1', version: '5' } } });
  assert.deepEqual(updates, [{ force: true, userId: 'user-1', scheduleId: 'schedule-1', version: '5' }]);
});

test('notification keep-alive does not finish before TaskService completes asynchronous work', async () => {
  const providers = new Map([['expo-task-manager', () => async () => {}]]);
  compileCommonJsModule(path.resolve(__dirname, '../src/widgets/widgetPushTask.js'), new Map([
    ['expo', { requireOptionalNativeModule: () => ({}) }],
    ['react-native', { AppRegistry: { registerHeadlessTask: (name, provider) => providers.set(name, provider) } }],
    ['expo-task-manager', { defineTask: () => {} }],
    ['expo-notifications', { registerTaskAsync: async () => {}, addPushTokenListener: () => {} }],
    ['./widgetSync', {}],
  ]));
  let finished = false;
  providers.get('expo-task-manager')()().then(() => { finished = true; });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(finished, false);
});

test('older development builds without ExpoTaskManager still load widget handlers', () => {
  let taskManagerLoads = 0;
  compileCommonJsModule(path.resolve(__dirname, '../src/widgets/widgetPushTask.js'), new Map([
    ['expo', { requireOptionalNativeModule: () => null }],
    ['react-native', {}],
    ['expo-task-manager', { get defineTask() { taskManagerLoads++; throw new Error('Missing native module'); } }],
    ['expo-notifications', { addPushTokenListener: () => {} }],
    ['./widgetSync', {}],
  ]));
  assert.equal(taskManagerLoads, 0);
});

test('native navigation caches nearby days and expires on the next today boundary even while browsing ahead', () => {
  const { core } = createWidgetHarness();
  const now = new Date(2026, 2, 30, 10, 15);
  const snapshot = core.buildScheduleWidgetSnapshot({
    schedule: cleanSchedule(), dateOffset: 5, lang: 'uk', now, nativeCacheGeneration: 7,
  });
  assert.equal(Object.keys(snapshot.dayModels).length, 29);
  assert.equal(snapshot.dayModels[0].headerText, 'Сьогодні');
  assert.equal(snapshot.dayModels[0].scheduleId, 'schedule-1');
  assert.equal(snapshot.dayModels[1].headerText, 'Завтра');
  assert.equal(snapshot.cacheExpiresAt, new Date(2026, 2, 30, 10, 45).getTime() + 750);
  assert.equal(snapshot.nextRefreshAt, snapshot.cacheExpiresAt);
  assert.equal(snapshot.baseDate, '2026-03-30');
  assert.equal(snapshot.cacheGeneration, 7);
  assert.equal(snapshot.dayModels[0].items[0].isCurrent, true);
  assert.equal(snapshot.dayModels[1].isTodayActive, false);
});

test('native navigation uses calendar days across DST and always includes a return to today', () => {
  const { core } = createWidgetHarness();
  const snapshot = core.buildScheduleWidgetSnapshot({
    schedule: cleanSchedule(), dateOffset: 40, lang: 'en', now: new Date(2026, 2, 28, 12),
  });
  assert.equal(Object.keys(snapshot.dayModels).length, 30);
  assert.equal(new Date(snapshot.dayModels[40].targetDateIso).getDate(), 7);
  assert.equal(snapshot.dayModels[0].isTodayActive, true);
  const dst = core.buildScheduleWidgetSnapshot({ schedule: cleanSchedule(), now: new Date(2026, 2, 28, 12) });
  assert.equal(new Date(dst.dayModels[1].targetDateIso).getHours(), 12);
  assert.equal(new Date(dst.dayModels[2].targetDateIso).getHours(), 12);
});

test('Android reads the native navigation state and avoids writing a second date offset', async () => {
  const values = new Map([['widget_date_offset', '3']]);
  const core = compileCommonJsModule(path.resolve(__dirname, '../src/widgets/widgetCore.js'), new Map([
    ['./scheduleCore', scheduleCore],
    ['@react-native-async-storage/async-storage', { __esModule: true, default: {
      multiGet: async keys => keys.map(key => [key, values.get(key) ?? null]),
    } }],
    ['react-native', { Platform: { OS: 'android' }, NativeModules: { ScheduleWidget: {
      getNavigationState: async legacy => { assert.equal(legacy, 3); return { dateOffset: -2, cacheGeneration: 4 }; },
      updateDateOffset: async action => { assert.equal(action, 'NEXT_DAY'); return -1; },
    } } }],
  ]));
  const state = await core.readWidgetState();
  assert.equal(state.dateOffset, -2);
  assert.equal(state.nativeCacheGeneration, 4);
  assert.equal(await core.updateWidgetOffset('NEXT_DAY'), -1);
  assert.equal(values.get('widget_date_offset'), '3');
});

test('widget actions paint cached data before cloud work and keep navigation independent of the network', async () => {
  const events = [];
  const task = compileCommonJsModule(path.resolve(__dirname, '../src/widgets/widgetTask.js'), new Map([
    ['./widgetLinking', widgetLinking],
    ['expo-linking', { openURL: async () => events.push('open') }],
    ['./widgetCore', {
      recordWidgetIntent: async () => events.push('intent'),
      updateWidgetOffset: async () => events.push('offset'),
    }],
    ['./widgetRenderer', {
      renderScheduleWidgetTask: async () => events.push('cached'),
      refreshScheduleWidgets: async () => events.push('all'),
    }],
    ['./widgetSync', {
      syncWidgetFromCloud: async () => { events.push('cloud'); return false; },
      syncWidgetPushSubscription: async () => events.push('subscription'),
    }],
  ])).widgetTask;
  await task({ widgetAction: 'WIDGET_UPDATE', widgetInfo: { widgetId: 1 } });
  assert.deepEqual(events.splice(0), ['cached', 'cloud', 'subscription']);
  await task({ widgetAction: 'WIDGET_CLICK', clickAction: 'NEXT_DAY', widgetInfo: { widgetId: 1 } });
  assert.deepEqual(events.splice(0), ['offset', 'cached']);
  await task({ widgetAction: 'WIDGET_SYNC' });
  assert.deepEqual(events.splice(0), ['cloud', 'all', 'subscription']);
  await task({ widgetAction: 'WIDGET_DELETED' });
  assert.deepEqual(events.splice(0), ['subscription']);
});

test('widget lesson links restore nested navigation for cold and warm launches, including repeated taps', () => {
  const { getStateFromPath, getActionFromState } = require('@react-navigation/core');
  const mainLayout = compileCommonJsModule(path.resolve(__dirname, '../src/navigation/mainLayoutLinking.js'), new Map([
    ['../widgets/widgetLinking', widgetLinking],
  ])).default;
  const config = { screens: { MainLayout: mainLayout, Auth: 'auth', PasswordReset: 'password-reset', LegalDocument: 'legal/:documentType' } };
  const url = widgetLinking.createWidgetLessonUrl({ targetDateStr: '2026-10-29T22:30:00.000Z', lessonIndex: 0 }, 'schedule / україна');
  const parse = () => getStateFromPath(url.slice('planit://'.length), config);
  const state = parse();
  const route = state.routes[0].state.routes[0].state.routes[0];
  assert.deepEqual([state.routes[0].name, state.routes[0].state.routes[0].name, route.name], ['MainLayout', 'Tabs', 'ScheduleTab']);
  assert.deepEqual(route.params.lessonViewIntent.lessonRef, { scheduleId: 'schedule / україна', date: '2026-10-30', lessonIndex: 0 });
  const action = getActionFromState(state, config);
  assert.equal(action.type, 'NAVIGATE');
  assert.equal(action.payload.params.screen, 'Tabs');
  assert.equal(action.payload.params.params.screen, 'ScheduleTab');
  assert.notEqual(parse().routes[0].state.routes[0].state.routes[0].params.lessonViewIntent.requestId, route.params.lessonViewIntent.requestId);
  for (const path of ['', 'share/EXAMPLE123', 'lesson-view/old-id']) {
    assert.equal(getStateFromPath(path, config).routes[0].name, 'MainLayout', path);
  }
  assert.equal(getStateFromPath('auth', config).routes[0].name, 'Auth');
  assert.equal(getStateFromPath('password-reset?oobCode=example', config).routes[0].name, 'PasswordReset');
  assert.equal(getStateFromPath('legal/privacy', config).routes[0].name, 'LegalDocument');
  // Sign-in alerts open the device list above the settings overview.
  const settings = getStateFromPath('settings/devices', config).routes[0].state.routes[0].state.routes[0];
  assert.equal(settings.name, 'SettingsTab');
  assert.deepEqual(settings.state.routes.map((item) => item.name), ['SettingsOverview', 'DeviceManagement']);
});

test('widget lesson links reject malformed data and resolve the intended day and slot', () => {
  for (const value of ['broken', 'null', '{}', JSON.stringify({ scheduleId: 's', targetDateStr: 'bad-date', lessonIndex: 0 }),
    JSON.stringify({ scheduleId: 's', targetDateStr: '2026-10-30', lessonIndex: -1 }),
    JSON.stringify({ scheduleId: 's', targetDateStr: '2026-02-30', lessonIndex: 0 }),
    JSON.stringify({ scheduleId: 's', targetDateStr: '2026-10-30', lessonIndex: '0' })]) {
    assert.equal(widgetLinking.parseWidgetLessonIntent(value), undefined);
  }
  const data = { scheduleId: 'schedule-1', targetDateStr: '2026-03-29T22:15:00Z', lessonIndex: 1 };
  const intent = widgetLinking.parseWidgetLessonIntent(JSON.stringify(data));
  const occurrence = taskLessonLinking.resolveOccurrenceFromLessonRef(cleanSchedule(), intent.lessonRef);
  assert.equal(occurrence.subjectId, 'physics');
  assert.equal(occurrence.lessonIndex, 1);
});

test('widget lesson links preserve the target calendar day across time zones', () => {
  const { core } = createWidgetHarness();
  const now = new Date(2026, 2, 30, 0, 15);
  const model = core.buildScheduleWidgetModel({ schedule: cleanSchedule(), now });
  assert.equal(model.targetDateIso.slice(0, 10), '2026-03-29');
  assert.equal(model.targetDateStr, '2026-03-30');
  const url = widgetLinking.createWidgetLessonUrl({ targetDateStr: model.targetDateStr, lessonIndex: 1 }, model.scheduleId);
  const payload = new URL(url).searchParams.get('lessonViewIntent');
  assert.equal(JSON.parse(payload).targetDateStr, '2026-03-30');

  const originalTimeZone = process.env.TZ;
  try {
    for (const timeZone of ['America/Los_Angeles', 'Pacific/Auckland']) {
      process.env.TZ = timeZone;
      assert.equal(widgetLinking.parseWidgetLessonIntent(payload).lessonRef.date, '2026-03-30');
    }
  } finally {
    process.env.TZ = originalTimeZone;
  }
});

test('older widget lesson clicks use the same deep link without a competing storage consumer', async () => {
  let opened;
  const task = compileCommonJsModule(path.resolve(__dirname, '../src/widgets/widgetTask.js'), new Map([
    ['./widgetLinking', widgetLinking],
    ['./widgetCore', { readWidgetState: async () => ({ schedule: { id: 'widget-schedule' } }), recordWidgetIntent: async () => assert.fail('lesson clicks must not use storage') }],
    ['expo-linking', { openURL: async url => { opened = url; } }],
    ['./widgetRenderer', {}], ['./widgetSync', {}],
  ])).widgetTask;
  await task({ widgetAction: 'WIDGET_CLICK', clickAction: 'OPEN_LESSON', clickActionData: { targetDateStr: '2026-10-30T12:00:00Z', lessonIndex: 2 } });
  const intent = widgetLinking.parseWidgetLessonIntent(new URL(opened).searchParams.get('lessonViewIntent'));
  assert.equal(intent.scheduleId, 'widget-schedule');
  assert.equal(intent.lessonRef.date, '2026-10-30');
  assert.equal(intent.lessonRef.lessonIndex, 2);
});
