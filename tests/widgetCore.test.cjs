const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTestTimeZone } = require('./testTimeZone.cjs');
const babel = require('@babel/core');
const { execFileSync } = require('node:child_process');
const { DEFAULT_PATTERN } = require('../src/config/classPatterns.js');
const { getClassPicture } = require('../src/config/classPictures.js');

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

function loadLiveClass() {
  return compileCommonJsModule(path.resolve(__dirname, '../src/services/liveClass.js'), new Map([
    ['../widgets/scheduleCore', scheduleCore],
    ['../widgets/widgetCycle', loadIosWidget()],
    ['../widgets/widgetLinking', widgetLinking],
    ['../utils/scheduleTime', scheduleTime],
    ['../utils/i18n', i18n],
  ]));
}

test('a break card leads to the next class only between two classes of the same day', () => {
  const { buildLivePlan } = loadLiveClass();
  const schedule = { ...createSchedule(), id: 'active' };
  const at = (hour, minute) => new Date(2026, 2, 30, hour, minute);
  const plan = buildLivePlan([schedule], { now: at(10, 50), lang: 'uk' });
  const [pause, next] = plan.classes;
  assert.equal(pause.kind, 'break');
  assert.equal(pause.start, at(10, 45).getTime());
  assert.equal(pause.end, at(11, 0).getTime());
  assert.equal(pause.subject, 'Фізика');
  assert.equal(pause.color, '#FF9500');
  assert.equal(pause.detail, next.detail);
  assert.equal(next.kind, undefined);
  assert.equal(next.start, pause.end);
  assert.notEqual(pause.url, next.url);
  assert.deepEqual(widgetLinking.parseWidgetLessonIntent(
    decodeURIComponent(pause.url.split('lessonViewIntent=')[1])).lessonRef,
  { scheduleId: 'active', lessonIndex: 1, date: '2026-03-30' });
  assert.equal(plan.startsIn, 'Через');
  assert.equal(plan.timeLeft, 'До кінця');

  const during = buildLivePlan([schedule], { now: at(10, 30) }).classes;
  assert.deepEqual(during.slice(0, 3).map(item => item.kind ?? item.subject), ['Математика', 'break', 'Фізика']);
  assert.equal(buildLivePlan([schedule], { now: at(9, 0) }).classes[0].subject, 'Математика');
  assert.ok(buildLivePlan([schedule], { now: at(11, 50) }).classes.every(item => item.kind !== 'break'
    || new Date(item.start).toDateString() === new Date(item.end).toDateString()));
  assert.equal(buildLivePlan([schedule], { now: at(11, 50) }).classes[0].kind, undefined);

  const other = { ...createSchedule(), id: 'other', schedule: [{ week1: [], week2: [
    { subjectId: 'math', startTime: '10:40', endTime: '10:55' },
  ] }] };
  const hybrid = buildLivePlan([schedule, other], { now: at(10, 56) }).classes;
  assert.equal(hybrid[0].kind, 'break');
  assert.equal(hybrid[0].start, at(10, 55).getTime());
  assert.equal(buildLivePlan([schedule, other], { now: at(10, 50) }).classes[0].kind, undefined);
});

test('the phone and cloud agree on the break link when two hybrid classes start together', () => {
  const { buildLivePlan } = loadLiveClass();
  const { liveClassPlan } = loadClassProjection();
  const first = { ...createSchedule(), id: 'a' };
  const second = { ...createSchedule(), id: 'b' };
  const now = new Date(2026, 2, 30, 10, 45);
  const prefs = { hybrid: { enabled: true } };
  const [pause, next] = buildLivePlan([second, first], { now, notificationPreferences: prefs }).classes;
  const device = { zone: 'Europe/Kyiv', is24Hour: true, lang: 'uk' };
  const cloud = time => liveClassPlan([first, second], prefs, device, time).current.lesson;
  assert.equal(pause.kind, 'break');
  assert.equal(pause.url, cloud(+now).url);
  assert.equal(next.url, cloud(pause.end).url);
  assert.equal(next.start, pause.end);
});

test('a skipped hour can give two hybrid classes the same real start on the phone and server', t => {
  const { buildLivePlan } = loadLiveClass();
  const { liveClassPlan } = loadClassProjection();
  const schedule = (id, startTime, endTime) => ({
    id, name: id, subjects: [{ id, name: id }],
    schedule: Array.from({ length: 7 }, (_, index) => ({
      week1: index === 6 ? [{ id: 'weekly', subjectId: id, startTime, endTime }] : [],
    })),
  });
  const schedules = [
    schedule('before', '01:00', '02:30'), schedule('long', '03:15', '05:00'), schedule('short', '03:30', '04:45'),
  ];
  const device = { zone: 'Europe/Kyiv', lang: 'en', is24Hour: true };
  const prefs = { hybrid: { enabled: true } };
  const now = new Date('2026-03-29T00:45:00Z');
  const [pause, next, overlap] = buildLivePlan(schedules, { ...device, now, notificationPreferences: prefs }).classes;
  assert.equal(next.start, overlap.start);
  assert.equal(next.subject, 'short');
  assert.equal(pause.subject, next.subject);
  setTestTimeZone(t, 'UTC');
  const cloud = time => liveClassPlan(schedules, prefs, device, time).current.lesson;
  assert.deepEqual(cloud(+now), pause);
  assert.deepEqual(cloud(pause.end), next);
  assert.deepEqual(cloud(next.end), overlap);
});

test('Android dismissals belong to active occurrences in one session, even when a weekly class ID repeats', () => {
  const { buildLivePlan } = loadLiveClass();
  const schedule = {
    id: 'active', subjects: [{ id: 'math', name: 'Math' }],
    schedule: [{ week1: [
      { id: 'weekly', subjectId: 'math', startTime: '10:00', endTime: '11:00' },
      { id: 'extra', subjectId: 'math', startTime: '10:15', endTime: '10:45' },
    ] }],
  };
  const { classes } = buildLivePlan([schedule], { now: new Date(2026, 2, 30, 10, 20) });
  const refs = classes.slice(0, 3).map(item => widgetLinking.parseWidgetLessonIntent(
    new URL(item.url).searchParams.get('lessonViewIntent')).lessonRef);
  assert.deepEqual(refs.map(ref => [ref.date, ref.lessonIndex]), [
    ['2026-03-30', 0], ['2026-03-30', 1], ['2026-04-06', 0],
  ]);
  const receiver = fs.readFileSync(path.resolve(__dirname, '../plugins/android-widget/LiveClassReceiver.java'), 'utf8');
  assert.match(receiver, /\.setAction\(dismissSession\)/);
  assert.match(receiver, /dismissSession\.equals\(intent\.getAction\(\)\)/);
  assert.match(receiver, /putStringSet\("dismissedUrls", activeDismissals\)/);
});

test('live classes use widget colors, local times and original slots, including across midnight', () => {
  const { buildLivePlan } = loadLiveClass();
  const buildLiveClasses = (schedule, options) => buildLivePlan([schedule], options);
  const schedule = { ...createSchedule(), id: 'active', gradients: [{
    id: 'rain', type: 'radial', colors: ['#4455FF', '#223366'],
  }] };
  schedule.subjects[1].icon = 'code_simple';
  schedule.schedule[0].week2[1] = {
    subjectId: 'physics', startTime: '23:40', endTime: '00:25', room: '107', note: 'private', gradient: 'rain',
  };
  const options = { now: new Date(2026, 2, 31, 0, 5), is24Hour: false, lang: 'uk' };
  const plan = buildLiveClasses(schedule, options);
  const first = plan.classes[0];
  assert.equal(first.subject, 'Фізика');
  assert.equal(first.icon, 'code_simple');
  assert.equal(plan.classes.find(card => card.subject === 'Математика').icon, undefined);
  assert.equal(first.start, new Date(2026, 2, 30, 23, 40).getTime());
  assert.equal(first.end, new Date(2026, 2, 31, 0, 25).getTime());
  assert.equal(first.gradient.radial, true);
  assert.equal(first.gradient.stops[0].color, '#4455FF');
  assert.match(first.detail, /^11:40 PM–12:25 AM · .*107/);
  assert.equal(plan.timeLeft, 'До кінця');
  assert.doesNotMatch(JSON.stringify(plan), /private/);
  assert.deepEqual(widgetLinking.parseWidgetLessonIntent(
    decodeURIComponent(first.url.split('lessonViewIntent=')[1])).lessonRef,
  { scheduleId: 'active', lessonIndex: 1, date: '2026-03-30' });
  assert.ok(buildLiveClasses(schedule, { now: new Date(first.end) }).classes[0].start > first.end);
  schedule.schedule[0].week2[1].color = '#BB7733';
  schedule.subjects[1].icon = '../private';
  const changed = buildLiveClasses(schedule, options).classes[0];
  assert.equal(changed.icon, undefined);
  assert.equal(changed.color, '#BB7733');
  assert.equal(changed.gradient, undefined);
});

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
    index: 1, subject: 'Математика', location: 'Room 204', color: '#0A84FF', freeFrom: 510, start: 600, end: 645,
  });
  assert.equal(cycle.days[7][1].index, 0);
  assert.equal(cycle.days[7][1].freeFrom, undefined);
  assert.doesNotMatch(JSON.stringify(cycle), /private/);
  assert.equal(buildWidgetCycle(schedule, 'uk').name, 'Основний розклад');
  assert.equal(buildWidgetCycle(schedule, 'uk').labels.tomorrow, 'Завтра');
  assert.equal(buildWidgetCycle(schedule, 'uk').labels.timeLeft, 'До кінця');
  assert.equal(buildWidgetCycle(schedule, 'uk').labels.startsIn, 'Через');
  assert.equal(buildWidgetCycle({ ...schedule, repeat: 99 }, 'en').days.length, 84);
  assert.equal(buildWidgetCycle({ ...schedule, starting_week: null }, 'en').days.length, 7);
});

test('iOS keeps one-time cancellations and moved classes out of the repeating cycle', () => {
  const { buildWidgetCycle } = loadIosWidget();
  const schedule = { ...createSchedule(), id: 'college' };
  const regular = buildWidgetCycle(schedule, 'en');
  assert.equal(regular.dateLessons, undefined);
  schedule.dateLessons = [
    { date: '2026-03-30', lessons: [] },
    { date: '2026-04-13', lessons: [null, {
      subjectId: 'physics', startTime: '12:15', endTime: '13:00', note: 'private',
      gradient: { angle: 45, colors: ['#314BD2', '#007D86'] },
    }] },
  ];
  const cycle = buildWidgetCycle(schedule, 'en');
  assert.deepEqual(cycle.days, regular.days);
  assert.deepEqual(cycle.dateLessons['2026-03-30'], []);
  const moved = cycle.dateLessons['2026-04-13'];
  assert.equal(moved.length, 1);
  assert.equal(moved[0].subject, 'Фізика');
  assert.equal(moved[0].index, 1);
  assert.equal(moved[0].start, 735);
  assert.equal(cycle.gradients[moved[0].gradientIndex].angle, 45);
  assert.doesNotMatch(JSON.stringify(cycle), /private/);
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

test('widget rows, small previews and live cards use the selected artwork over a previous gradient', () => {
  const schedule = createSchedule();
  schedule.gradients = [{ id: 'old', colors: ['#ffff00', '#ff0000'] }];
  for (const subject of schedule.subjects) {
    Object.assign(subject, { typeColor: 'gradient', colorGradient: 'old' });
  }
  schedule.subjects[0].pattern = {
    ...DEFAULT_PATTERN, base: { colors: ['#1a2b3c', '#50abed'], angle: 65 },
  };
  schedule.subjects[1].picture = 'frog';
  const picture = getClassPicture('frog', true);
  const { core } = createWidgetHarness();
  const now = new Date(2026, 2, 30, 10, 15);
  const android = core.buildScheduleWidgetModel({ schedule, now });
  assert.deepEqual(android.items.map(item => item.color), ['#1A2B3C', picture.colors[0], picture.colors[0]]);
  assert.equal(android.smallPreview.color, picture.colors[0]);

  const cycle = loadIosWidget().buildWidgetCycle(schedule, 'uk');
  assert.deepEqual(cycle.days[7].map(item => item.color), ['#1A2B3C', picture.colors[0]]);
  const [base, sky] = cycle.gradients;
  assert.equal(base.angle, 65);
  assert.equal(base.stops[0].color, '#1A2B3C');
  assert.equal(base.stops.at(-1).color, '#50ABED');
  assert.deepEqual(sky.stops.filter(stop => picture.colors.includes(stop.color)).map(stop => stop.color), picture.colors);
  assert.doesNotMatch(JSON.stringify(cycle), /frog|waves|#FFFF00/);
  const live = loadLiveClass().buildLivePlan([schedule], { now });
  assert.deepEqual(live.classes.slice(0, 3).map(card => card.gradient), [base, sky, sky]);
});

test('the class and its preceding break keep the visible cover palette on the phone and in APNs', () => {
  const { buildLivePlan } = loadLiveClass();
  const { liveClassPlan } = loadClassProjection();
  const device = { zone: 'Europe/Kyiv', lang: 'uk', is24Hour: true };
  const schedule = { id: 'college', duration: 80,
    gradients: [{ id: 'green', colors: ['#005555', '#087653'] }],
    subjects: [{ id: 'first' }, { id: 'os', name: 'Операційні системи', picture: 'hideAndSeek',
      typeColor: 'gradient', colorGradient: 'green' }],
    schedule: Array.from({ length: 7 }, () => ({ week1: [
      { subjectId: 'first', startTime: '19:43', endTime: '21:03' },
      { subjectId: 'os', startTime: '21:13', endTime: '22:33' },
    ] })),
  };
  const slot = schedule.schedule[6].week1[1];
  const palette = ['#241D42', '#342365', '#6040B8'];
  for (const override of [{ gradient: 'green' }, { color: '#005555' }]) {
    Object.assign(slot, override);
    for (const minute of [5, 15]) {
      const now = new Date(2026, 11, 27, 21, minute);
      const local = buildLivePlan([schedule], { ...device, now }).classes[0];
      const remote = liveClassPlan([schedule], {}, device, +now).current.lesson;
      assert.deepEqual(remote, local);
      assert.equal(local.subject, 'Операційні системи');
      assert.equal(local.kind, minute === 5 ? 'break' : undefined);
      assert.equal(local.color, palette[0]);
      assert.deepEqual(local.gradient.stops.map(stop => stop.color).filter(c => palette.includes(c)), palette);
    }
  }
});

test('solid pattern bases, missing artwork and class overrides keep the expected widget color', () => {
  const schedule = createSchedule();
  const [math, physics] = schedule.subjects;
  math.pattern = { ...DEFAULT_PATTERN, base: { colors: ['#11ab22'] } };
  math.picture = 'frog';
  physics.pattern = { ...DEFAULT_PATTERN, base: { colors: ['invalid'] } };
  physics.picture = 'missing';
  const { buildWidgetCycle } = loadIosWidget();
  const cycle = buildWidgetCycle(schedule, 'en');
  assert.equal(cycle.gradients, undefined);
  assert.deepEqual(cycle.days[7].map(item => item.color), ['#11AB22', '#FF9500']);

  physics.picture = 'frog';
  schedule.schedule[0].week2[0].color = '#ab1234';
  schedule.schedule[0].week2[1].gradient = { colors: ['#567abc', '#012345'] };
  const overridden = buildWidgetCycle(schedule, 'en');
  assert.deepEqual(overridden.days[7].map(item => item.color), ['#AB1234', '#567ABC']);
  assert.equal(overridden.gradients.length, 1);
  assert.equal(overridden.gradients[0].stops.at(-1).color, '#012345');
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
  assert.equal(snapshot.assistant, undefined);
  ios.publishWidgetSchedule(main, 'uk', [pinned], null, true, { assistant: 'ШІ-помічник' });
  assert.equal(JSON.parse(stored).alternatives[0].assistant, 'ШІ-помічник');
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
  service.syncScheduleToWidget(schedule, 'uk', 'private-account', [schedule, pinned, deleted], false);
  assert.equal(JSON.parse(stored).is24Hour, false);
  assert.equal(JSON.parse(stored).alternatives[0].is24Hour, false);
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
  schedule.subjects[1].picture = 'paperBoat';
  schedule.schedule[0].week1 = [{ subjectId: 'math' }];
  schedule.subjects[0].pattern = { ...DEFAULT_PATTERN, base: { colors: ['#203040', '#405060'], angle: 20 } };
  Object.assign(schedule.schedule[0].week2[0], {
    notes: 'private', attachments: ['private'], teacherName: 'private',
    gradient: { angle: 120, colors: ['#003399', '#5588AA'] },
  });
  schedule.dateLessons = [{ date: '2026-10-25', lessons: [null, schedule.schedule[0].week2[0]] }];
  for (const lang of ['uk', 'en']) {
    const projection = server.exports.buildWidgetCycle(schedule, lang);
    assert.deepEqual(projection, local.buildWidgetCycle(schedule, lang));
    assert.equal(projection.dateLessons['2026-10-25'][0].index, 1);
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
  fs.cpSync(path.resolve(__dirname, '../assets/subject-patterns'), path.join(root, 'assets/subject-patterns'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src/config'), { recursive: true });
  for (const file of ['storeEdition.cjs', 'subjectIconPacks.cjs']) {
    fs.copyFileSync(path.resolve(__dirname, '../src/config', file), path.join(root, 'src/config', file));
  }
  const pod = path.join(root, 'modules/planit-widget/apple');
  fs.mkdirSync(pod, { recursive: true });
  const sharedActivity = require('../plugins/withClassActivity');
  const notifications = require('expo-notifications/app.plugin.js').default;
  const background = require('expo-background-task/app.plugin.js').default;
  const soundPath = 'assets/sounds/planit.wav';
  fs.mkdirSync(path.join(root, 'assets/sounds'), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, '..', soundPath), path.join(root, soundPath));
  const groups = { 'com.apple.security.application-groups': ['group.com.artomk.planit.widgets'] };
  const cwd = process.cwd();
  try {
    process.chdir(root);
    for (let pass = 0; pass < 2; pass++) {
      const config = withPlugins({
        name: 'PlanIt', slug: 'planit', version: '1.0.0', _internal: { projectRoot: root },
        ios: { bundleIdentifier: 'com.artomk.planit', supportsTablet: false, entitlements: groups },
      }, [[notifications, { sounds: [soundPath], enableBackgroundRemoteNotifications: true }], background, plugin, sharedActivity]);
      assert.deepEqual(config.extra.eas.build.experimental.ios.appExtensions, [{
        targetName: 'PlanItWidgets', bundleIdentifier: 'com.artomk.planit.widgets',
        entitlements: { ...groups, 'aps-environment': 'development' },
      }]);
      await compileModsAsync(config, { projectRoot: root, platforms: ['ios'] });
      assert.equal(fs.readFileSync(path.join(pod, 'ClassActivityAttributes.swift'), 'utf8'),
        fs.readFileSync('targets/PlanItWidgets/ClassActivityAttributes.swift', 'utf8'));
      const catalog = 'targets/PlanItWidgets/Assets.xcassets';
      const tiles = fs.readdirSync('assets/subject-patterns').filter(file => file.endsWith('.png') && !file.includes('@'));
      for (const tile of tiles) {
        const set = path.join(catalog, `subject-${path.basename(tile, '.png')}.imageset`);
        const { images } = JSON.parse(fs.readFileSync(path.join(set, 'Contents.json'), 'utf8'));
        assert.deepEqual(images.map(image => image.scale), ['1x', '2x', '3x']);
        for (const { scale, filename } of images) {
          const png = fs.readFileSync(path.join(set, filename));
          assert.equal(png.readUInt32BE(16), 92 * parseInt(scale, 10));
          assert.equal(png.readUInt32BE(20), 76 * parseInt(scale, 10));
        }
      }
      const plist = fs.readFileSync('ios/HelloWorld/Info.plist', 'utf8');
      assert.match(plist, /<string>remote-notification<\/string>/);
      assert.match(plist, /<string>processing<\/string>/);
      assert.match(plist, /com\.expo\.modules\.backgroundtask\.processing/);
      const project = fs.readFileSync('ios/HelloWorld.xcodeproj/project.pbxproj', 'utf8');
      assert.match(project, /planit\.wav in Resources/);
      assert.deepEqual(fs.readFileSync('ios/HelloWorld/planit.wav'), fs.readFileSync(soundPath));
      assert.equal(project.match(/name = PlanItWidgets;/g)?.length, 1);
      assert.match(project, /PlanItWidgets\.appex in Embed Foundation Extensions/);
      assert.match(fs.readFileSync('ios/.targets/PlanItWidgets/generated.entitlements', 'utf8'),
        /<string>group\.com\.artomk\.planit\.widgets<\/string>/);
    }
  } finally {
    process.chdir(cwd);
  }
});

test('all iOS agenda sizes count down to the upcoming class without rounding to hours', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../targets/PlanItWidgets/PlanItWidgets.swift'), 'utf8');
  assert.match(source, /small \|\| entry\.agenda\?\.phase == \.upcoming/);
  assert.match(source, /Text\(timerInterval: entry\.date\.\.\.next\.start, countsDown: true\)/);
  assert.doesNotMatch(source, /\.reference\(to:|style: \.relative/);
});

test('the large iOS widget replaces the day as a unit and reserves space for navigation', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../targets/PlanItWidgets/PlanItWidgets.swift'), 'utf8');
  assert.match(source, /\.id\(day\)\s*\.transition\(\.identity\)/);
  assert.match(source, /ForEach\(visible, id: \\\.rowID\)/);
  assert.match(source, /\.frame\(height: max\(0, height - dayBarHeight\)\)/);
  assert.doesNotMatch(source, /ForEach\(visible\.indices|showsDayBar \? nil : height/);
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

  execFileSync('xcrun', ['swiftc', '-typecheck', '-parse-as-library', '-sdk', sdk,
    '-target', arch + '-apple-ios16.4-simulator', path.join(target, 'ClassActivityAttributes.swift'),
    path.resolve(__dirname, '../modules/planit-widget/apple/PlanEventEditor.swift'),
    path.resolve(__dirname, '../modules/planit-widget/apple/FocusActivityScheduler.swift'),
    path.resolve(__dirname, '../modules/planit-widget/apple/ClassActivityScheduler.swift')]);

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
  const pinned = { ...createSchedule(), id: 'pinned', dateLessons: [
    { date: '2026-03-30', lessons: [] },
    { date: '2026-04-13', lessons: [null, { subjectId: 'physics', startTime: '12:15', endTime: '13:00' }] },
    { date: '2026-05-11', lessons: [] },
    { date: '2026-05-25', lessons: [] },
  ] };
  const single = { ...createSchedule(), id: 'single', schedule: [], dateLessons: [
    { date: '2026-10-25', lessons: [{ subjectId: 'math', startTime: '10:00', endTime: '11:00' }] },
  ] };
  cycle.alternatives = [buildWidgetCycle(pinned, 'uk'), buildWidgetCycle(single, 'uk')];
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

test('Android does not repeat a class or miss its next refresh when the clock goes back', () => {
  const { core } = createWidgetHarness();
  const schedule = { ...cleanSchedule(), start_time: '03:15', dateLessons: [{
    date: '2026-10-25', lessons: [
      { subjectId: 'math', startTime: '03:15', endTime: '03:45' },
      { subjectId: 'physics', startTime: '04:30', endTime: '05:00' },
    ],
  }] };
  const snapshot = now => core.buildScheduleWidgetSnapshot({ schedule, now: new Date(now) });
  const first = snapshot('2026-10-25T03:25:00+03:00');
  assert.equal(first.items[0].isCurrent, true);
  assert.equal(first.nextRefreshAt, Date.parse('2026-10-25T03:45:00+03:00') + 750);
  const repeat = snapshot('2026-10-25T03:25:00+02:00');
  assert.deepEqual(repeat.items.map(item => [item.type, item.isCurrent]), [['break', true], ['lesson', false]]);
  assert.equal(repeat.items[1].lessonIndex, 1);
  assert.equal(repeat.smallPreview.title, 'Фізика');
  assert.equal(repeat.nextRefreshAt, Date.parse('2026-10-25T04:30:00+02:00') + 750);
});

test('widget countdown follows real elapsed minutes when the clock moves forward', () => {
  const schedule = { ...createSchedule(), dateLessons: [{
    date: '2026-03-29', lessons: [{ subjectId: 'math', startTime: '02:45', endTime: '04:15' }],
  }] };
  const now = new Date('2026-03-29T02:55:00+02:00');
  const result = scheduleCore.parseRealSchedule(schedule, now, 0, now);
  assert.equal(result.items[0].isCurrent, true);
  assert.equal(result.items[0].minutesLeft, 20);
  assert.equal(result.nextTransitionAt, Date.parse('2026-03-29T04:15:00+03:00'));
});

test('Android uses the first valid minute for a skipped class boundary and omits an empty interval', () => {
  const schedule = { ...createSchedule(), dateLessons: [{
    date: '2026-03-29', lessons: [
      { subjectId: 'physics', startTime: '03:05', endTime: '03:25' },
      { subjectId: 'math', startTime: '03:30', endTime: '04:15' },
    ],
  }] };
  const now = new Date('2026-03-29T04:05:00+03:00');
  const result = scheduleCore.parseRealSchedule(schedule, now, 0, now);
  assert.deepEqual(result.items.map(item => [item.lessonIndex, item.isCurrent, item.minutesLeft]), [[1, true, 10]]);
  assert.equal(result.nextTransitionAt, Date.parse('2026-03-29T04:15:00+03:00'));
  const { core } = createWidgetHarness();
  const active = core.buildScheduleWidgetModel({ schedule, now });
  assert.match(active.items[0].subtitle, /^04:00 - 04:15/);
  const before = core.buildScheduleWidgetModel({ schedule, now: new Date('2026-03-29T02:55:00+02:00'), is24Hour: false });
  assert.equal(before.smallPreview.subtitle, '4:00 AM–4:15 AM');
  assert.equal(before.smallPreview.startsAt, Date.parse('2026-03-29T04:00:00+03:00'));
  assert.equal(schedule.dateLessons[0].lessons[1].startTime, '03:30');
  const ending = { ...schedule, dateLessons: [{
    date: '2026-03-29', lessons: [{ subjectId: 'math', startTime: '02:45', endTime: '03:15' }],
  }] };
  const early = core.buildScheduleWidgetModel({ schedule: ending, now: new Date('2026-03-29T02:55:00+02:00') });
  assert.match(early.items[0].subtitle, /^02:45 - 04:00/);
});

test('Android resolves missing minutes on a browsed day without changing the weekly cycle', t => {
  setTestTimeZone(t, 'Australia/Lord_Howe');
  const { core } = createWidgetHarness();
  for (const [zone, date, start, end, next] of [
    ['Australia/Lord_Howe', '2026-10-04', '02:05', '02:21', '02:30'],
    ['America/Santiago', '2026-09-06', '00:15', '00:45', '01:00'],
  ]) {
    process.env.TZ = zone;
    const now = new Date(date + 'T12:00:00');
    now.setDate(now.getDate() - 1);
    const schedule = { ...cleanSchedule(), repeat: 1, starting_week: date, schedule: Array.from({ length: 7 }, () => ({
      week1: [{ subjectId: 'math', startTime: start, endTime: end }, { subjectId: 'physics', startTime: end, endTime: '04:00' }],
    })) };
    const day = core.buildScheduleWidgetModel({ schedule, now, dateOffset: 1 });
    assert.deepEqual(day.items.map(row => [row.lessonIndex, row.startTime]), [[1, next]]);
    const later = core.buildScheduleWidgetModel({ schedule, now, dateOffset: 8 });
    assert.deepEqual(later.items.map(row => row.startTime), [start, end]);
    assert.equal(loadIosWidget().buildWidgetCycle(schedule, 'en').days[0].length, 2);
  }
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
  assert.deepEqual(today.items.map(item => item.type), ['break', 'lesson', 'lesson']);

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
  assert.equal(items[0].details, 'Room 204, Bldg 1 • Bring a calculator');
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
  assert.equal(model.labels.assistant, undefined);
  const enabled = widgetCore.buildScheduleWidgetModel({ schedule: createSchedule(), presentation: { assistant: 'ШІ-помічник' } });
  assert.equal(enabled.labels.assistant, 'ШІ-помічник');
  assert.equal(model.labels.today, 'Сьогодні');
  assert.equal(model.labels.now, 'Зараз');
  assert.equal(model.labels.openSettings, 'Відкрити налаштування');
  const duringClass = widgetCore.buildScheduleWidgetModel({
    schedule: createSchedule(), lang: 'uk', now: new Date(2026, 2, 30, 10, 44),
  });
  assert.match(duringClass.items[0].title, /Математика/);
  assert.match(duringClass.items[0].subtitle, /10:00 - 10:45/);
  assert.equal(duringClass.items[1].title, 'Перерва · 15 хв');
  assert.equal(model.items[0].title, 'Перерва · 15 хв');
  assert.equal(model.items[0].subtitle, '10:45 - 11:00');
  assert.equal(model.items[0].isCurrent, true);
  assert.equal(model.items[1].lessonIndex, 1);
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
    ['./src/services/taskAssistantBackground', {}],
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
  await widgetCore.persistWidgetSchedule(createSchedule(), 'en-US', null, false);
  const english = await widgetCore.getScheduleWidgetSnapshot(now);
  assert.equal(english.headerText, 'Today');
  assert.match(english.items[0].subtitle, /^10:00 AM - 10:45 AM/);
  assert.equal(english.items[0].startTime, '10:00');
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
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'planit-widget-'));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const projectRoot = path.join(root, 'android');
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
  const widgetProvider = fs.readFileSync(path.join(xmlDir, 'widgetprovider_schedulewidget.xml'), 'utf8');
  assert.match(widgetProvider, /initialLayout="@layout\/planit_schedule_widget"/);
  assert.match(widgetProvider, /description="@string\/planit_widget_description"/);
  const res = path.join(projectRoot, 'app/src/main/res');
  assert.match(generated, /Uri\.parse\("planit:\/\/tasks"\)/);
  for (const style of ['ocean', 'plum']) {
    const name = 'planit_widget_' + style;
    assert.ok(generated.includes('R.drawable.' + name));
    assert.match(fs.readFileSync(path.join(res, 'drawable', name + '.xml'), 'utf8'), /<gradient /);
  }
  assert.match(fs.readFileSync(path.join(res, 'values/planit_widget_strings.xml'), 'utf8'),
    /name="planit_widget_label">Schedule</);
  const { AndroidConfig } = require('@expo/config-plugins');
  const locales = Object.fromEntries(['en', 'uk'].map(lang => [
    lang, require(`../src/locales/native/${lang}.json`),
  ]));
  await AndroidConfig.Locales.setLocalesAsync({ locales }, { projectRoot: root });
  assert.match(fs.readFileSync(path.join(res, 'values-b+uk/strings.xml'), 'utf8'),
    /name="planit_widget_label">Розклад</);
  for (const file of ['planit_schedule_widget.xml', 'planit_schedule_widget_row.xml']) {
    assert.ok(fs.existsSync(path.join(projectRoot, 'app/src/main/res/layout', file)));
  }
  const widgetXml = fs.readFileSync(path.join(res, 'layout/planit_schedule_widget.xml'), 'utf8');
  assert.match(widgetXml, /<ListView\s+android:id="@\+id\/planit_widget_list"/);
  assert.match(widgetXml, /android:id="@\+id\/planit_widget_navigation"[\s\S]+android:id="@\+id\/planit_widget_compact_selector"/);
  const rowXml = fs.readFileSync(path.join(res, 'layout/planit_schedule_widget_row.xml'), 'utf8');
  assert.match(rowXml, /android:id="@\+id\/planit_widget_row_subtitle"\s+android:layout_width="match_parent"/);
  assert.match(rowXml, /<Chronometer\s+android:id="@\+id\/planit_widget_countdown"/);
  assert.match(generated, /setChronometerCountDown\(R.id.planit_widget_countdown, true\)/);
  assert.match(rowXml, /<FrameLayout\b[^>]*>\s*(?:<!--[\s\S]*?-->\s*)?<LinearLayout\s+android:id="@\+id\/planit_widget_row"/,
    'the click target must be nested: Android retains a root fill-in tag when a recycled break clears its listener');
  await config.mods.android.finalized(input);
  assert.equal(fs.readFileSync(path.join(xmlDir, 'widgetprovider_schedulewidget.xml'), 'utf8'), widgetProvider);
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

  const live = manifest.manifest.application[0].receiver.filter(entry => entry.$['android:name'].endsWith('.LiveClassReceiver'));
  assert.equal(live.length, 1);
  assert.equal(live[0].$['android:exported'], 'false');
  assert.ok(live[0]['intent-filter'][0].action.some(action => action.$['android:name'] === 'android.intent.action.BOOT_COMPLETED'));
  const liveReceiver = fs.readFileSync(path.join(sourceDir, 'LiveClassReceiver.java'), 'utf8');
  const liveXml = fs.readFileSync(path.join(res, 'layout/planit_live_class.xml'), 'utf8');
  assert.doesNotMatch(liveReceiver, /__PACKAGE__/);
  assert.match(liveXml, /<Chronometer\s+android:id="@\+id\/live_countdown"/);
  assert.match(liveReceiver, /setChronometerCountDown\(R\.id\.live_countdown, true\)/);
  assert.match(liveReceiver, /setContentDescription\(R\.id\.live_progress,/);
  assert.match(liveReceiver, /plan\.getString\(pause \? "startsIn" : "timeLeft"\)/);
  assert.match(liveXml, /@style\/TextAppearance\.Compat\.Notification\.Title/);
  assert.doesNotMatch(liveXml, /live_background|android:textColor="#/, 'System UI supplies the surface and text colors');
  for (const id of liveReceiver.matchAll(/R\.id\.(live_\w+)/g)) {
    assert.ok(liveXml.includes('@+id/' + id[1] + '"'), 'Missing notification view ' + id[1]);
  }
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

test('Android preserves only matching widget snapshots during recovery and clears pending writes on sign-out', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let clears = 0, refreshes = 0;
  const { core } = createWidgetHarness({ ScheduleWidget: { clearCache: async () => { clears++; } } });
  const service = compileCommonJsModule(path.resolve(__dirname, '../src/widgets/widgetService.js'), new Map([
    ['react-native', { Platform: { OS: 'android' } }],
    ['./widgetCore', core], ['./widgetRenderer', { refreshScheduleWidgets: async () => { refreshes++; } }],
    ['./widgetSync', { syncWidgetPushSubscription: async () => {} }],
  ]));
  for (const owner of ['first', null]) {
    await core.persistWidgetSchedule(cleanSchedule(), 'uk', owner);
    await service.clearWidgetScheduleData({ keepUserId: owner });
    assert.equal((await core.readWidgetState()).schedule?.id, 'schedule-1');
    service.syncScheduleToWidget(cleanSchedule(2), 'uk', owner);
    await service.clearWidgetScheduleData({ keepUserId: 'second' });
    t.mock.timers.tick(150);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal((await core.readWidgetState()).schedule, null);
  }
  assert.equal(clears, 2);
  assert.equal(refreshes, 2);
  service.syncScheduleToWidget(cleanSchedule(3), 'uk', 'second');
  await service.clearWidgetScheduleData({ keepUserId: 'second' });
  t.mock.timers.tick(150);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await core.readWidgetState()).schedule.version, 3);
  service.syncScheduleToWidget(cleanSchedule(4), 'uk', 'second');
  await service.clearWidgetScheduleData();
  t.mock.timers.tick(150);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await core.readWidgetState()).schedule, null);
  assert.equal(clears, 3);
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
  assert.equal(duringBreak.items[0].title, 'Break · 1 h 30 min');
});

test('Android leads with the current class or break and only inserts one real gap', () => {
  const { core } = createWidgetHarness();
  const schedule = cleanSchedule();
  schedule.schedule[0].week2.push({ subjectId: 'math', startTime: '12:00', endTime: '12:45' });
  const at = (hour, minute) => core.buildScheduleWidgetModel({
    schedule, now: new Date(2026, 2, 30, hour, minute),
  }).items.map(item => [item.lessonIndex ?? 'break', item.isCurrent]);
  assert.deepEqual(at(8, 29), [[0, false], [1, false], [2, false]]);
  assert.deepEqual(at(8, 30), [['break', true], [0, false], [1, false], [2, false]]);
  assert.deepEqual(at(9, 59), [['break', true], [0, false], [1, false], [2, false]]);
  assert.deepEqual(at(10, 0), [[0, true], ['break', false], [1, false], [2, false]]);
  assert.deepEqual(at(10, 44), [[0, true], ['break', false], [1, false], [2, false]]);
  assert.deepEqual(at(10, 45), [['break', true], [1, false], [2, false]]);
  assert.deepEqual(at(11, 0), [[1, true], ['break', false], [2, false]]);
  assert.deepEqual(at(11, 45), [['break', true], [2, false]]);
  assert.deepEqual(at(12, 0), [[2, true]]);
  assert.deepEqual(at(12, 45), [[0, false], [1, false], [2, false]]);
  const start = new Date(2026, 2, 30, 11, 50).getTime();
  const presentation = { study: [{ title: 'Lab', start, end: start + 300000 }] };
  const withTask = minute => core.buildScheduleWidgetModel({
    schedule, presentation, now: new Date(2026, 2, 30, 10, minute),
  }).items.map(item => item.type);
  assert.deepEqual(withTask(44), ['lesson', 'break', 'lesson', 'task', 'lesson']);
  assert.deepEqual(withTask(45), ['break', 'lesson', 'task', 'lesson']);
  schedule.schedule[0].week2[1].startTime = '10:45';
  assert.deepEqual(at(10, 45), [[1, true], ['break', false], [2, false]]);
  schedule.schedule[0].week2[0].endTime = '11:55';
  const overlap = core.buildScheduleWidgetModel({ schedule, now: new Date(2026, 2, 30, 11, 50) });
  assert.equal(overlap.items[0].isCurrent, true);
  assert.equal(overlap.items[1].startTime, '11:55');
  assert.equal(overlap.items[1].isCurrent, false);
});

test('a long class and the ones beside it each keep their own row while they run', () => {
  const { core } = createWidgetHarness();
  const schedule = cleanSchedule();
  schedule.schedule[0].week2 = [
    { subjectId: 'math', timeMode: 'custom', startTime: '09:00', endTime: '13:00' },
    { subjectId: 'math', timeMode: 'custom', startTime: '10:00', endTime: '11:20' },
    { subjectId: 'math', timeMode: 'custom', startTime: '10:00', endTime: '11:20' },
  ];
  const at = (hour, minute) => core.buildScheduleWidgetModel({ schedule, now: new Date(2026, 2, 30, hour, minute) });
  const rows = model => model.items.map(item => [item.lessonIndex ?? 'break', item.isCurrent]);
  assert.deepEqual(rows(at(9, 30)), [[0, true], [1, false], [2, false]], 'no break is invented inside the long class');
  assert.deepEqual(rows(at(10, 30)), [[0, true], [1, true], [2, true]]);
  assert.equal(new Date(at(10, 30).nextRefreshAt).getHours() * 60 + new Date(at(10, 30).nextRefreshAt).getMinutes(), 11 * 60 + 20);
  assert.deepEqual(rows(at(11, 30)), [[0, true]], 'the long class goes on alone');
});

test('the smallest widget pairs the next subject with its start, including during class and free time', () => {
  const { core } = createWidgetHarness();
  const schedule = cleanSchedule();
  const at = (hour, minute) => new Date(2026, 2, 30, hour, minute);
  const model = (hour, minute, options) => core.buildScheduleWidgetModel({
    schedule, now: at(hour, minute), lang: 'uk', ...options,
  });
  const longName = 'Архітектура комп’ютера та комп’ютерних мереж';
  schedule.subjects[0].name = 'Бази даних';
  schedule.subjects[1].name = longName;
  for (const [hour, minute] of [[7, 0], [8, 30], [9, 50], [9, 59]]) {
    const { smallPreview } = model(hour, minute);
    assert.equal(smallPreview.title, 'Бази даних');
    assert.equal(smallPreview.startsIn, 'Через');
    assert.equal(smallPreview.startsAt, at(10, 0).getTime());
    assert.equal(smallPreview.lessonIndex, 0);
  }
  for (const [hour, minute] of [[10, 0], [10, 44], [10, 45], [10, 59]]) {
    const { smallPreview, items } = model(hour, minute);
    assert.equal(smallPreview.title, longName);
    assert.equal(smallPreview.startsAt, at(11, 0).getTime());
    assert.equal(smallPreview.lessonIndex, 1);
    assert.equal(items[0].type, minute < 45 ? 'lesson' : 'break');
    assert.equal(items.filter(item => item.type === 'break').length, 1);
  }
  const task = { title: 'Lab', start: at(10, 0).getTime(), end: at(10, 57).getTime() };
  const withTask = model(10, 50, { lang: 'en', is24Hour: false, presentation: { study: [task] } });
  assert.equal(withTask.items[0].type, 'task');
  assert.equal(withTask.smallPreview.startsIn, 'Starts in');
  assert.match(withTask.smallPreview.subtitle, /^11:00 AM/);
  assert.equal(withTask.smallPreview.title, longName);
  assert.equal(model(11, 0).smallPreview, undefined);
  assert.equal(model(11, 45).smallPreview, undefined);
  assert.equal(model(9, 0, { dateOffset: 14 }).smallPreview, undefined);
  assert.equal(model(9, 0, { schedule: null }).smallPreview, undefined);
});

test('a 40-class day keeps every class reachable with one break and bounded Android previews', () => {
  const { core } = createWidgetHarness();
  const schedule = cleanSchedule();
  const title = 'Архітектура комп’ютерних мереж '.repeat(3).slice(0, 80);
  const note = '📖'.repeat(250);
  const lessons = Array.from({ length: 40 }, (_, index) => ({
    subjectId: 'math', note, room: '204',
    startTime: scheduleCore.formatTime(360 + 20 * index),
    endTime: scheduleCore.formatTime(375 + 20 * index),
  }));
  schedule.subjects[0].name = title;
  Object.assign(schedule, { start_time: '06:00', duration: 15, breaks: [5], repeat: 1 });
  schedule.schedule = Array.from({ length: 7 }, () => ({ week1: lessons }));
  const at = minute => new Date(2026, 2, 30, 6, minute);
  const snapshot = core.buildScheduleWidgetSnapshot({ schedule, now: at(0), lang: 'uk' });
  assert.ok(snapshot.items[0].title.includes(title));
  assert.match(snapshot.items[0].subtitle, /^06:00 - 06:15 .*204.*📖…$/u);
  assert.ok(snapshot.items[0].subtitle.isWellFormed());
  assert.ok(!JSON.stringify(snapshot).includes(note));
  assert.equal(lessons[0].note, note);
  for (const day of Object.values(snapshot.dayModels)) {
    assert.equal(day.items.filter(item => item.type === 'lesson').length, 40);
    assert.equal(day.items.at(-1).lessonIndex, 39);
  }
  const cycle = loadIosWidget().buildWidgetCycle(schedule, 'uk');
  assert.deepEqual(cycle.days[0].map(item => item.index), lessons.map((_, index) => index));
  for (let index = 0; index < 40; index++) {
    const start = 20 * index;
    const current = core.buildScheduleWidgetModel({ schedule, now: at(start) });
    assert.equal(current.items[0].lessonIndex, index);
    assert.equal(current.smallPreview?.lessonIndex, index < 39 ? index + 1 : undefined);
    assert.equal(current.items[0].isCurrent, true);
    assert.equal(current.nextRefreshAt, at(start + 15).getTime() + 750);
    assert.equal(current.items.filter(item => item.type === 'break').length, index === 39 ? 0 : 1);
    const after = core.buildScheduleWidgetModel({ schedule, now: at(start + 15) });
    if (index === 39) {
      assert.equal(after.items.length, 40);
      assert.ok(after.items.every(item => item.type === 'lesson' && !item.isCurrent));
    } else {
      assert.equal(after.items[0].type, 'break');
      assert.equal(after.items[0].isCurrent, true);
      assert.equal(after.items[1].lessonIndex, index + 1);
      assert.equal(after.items.length, 40 - index);
      assert.equal(after.nextRefreshAt, at(start + 20).getTime() + 750);
    }
  }
});

test('a free period and a regular break share one place in the widget', () => {
  const { core } = createWidgetHarness();
  const schedule = cleanSchedule();
  schedule.schedule[0].week2.push({ subjectId: 'math', startTime: '13:00', endTime: '13:45' });
  const gaps = (hour, minute) => core.buildScheduleWidgetModel({
    schedule, now: new Date(2026, 2, 30, hour, minute),
  }).items.filter(item => item.type === 'break').map(item => [item.startTime, item.endTime, item.isFree, item.isCurrent]);
  assert.deepEqual(gaps(10, 45), [['10:45', '11:00', false, true]]);
  assert.deepEqual(gaps(11, 0), [['11:45', '13:00', true, false]]);
  assert.deepEqual(gaps(11, 45), [['11:45', '13:00', true, true]]);
  assert.deepEqual(gaps(13, 0), []);
  const cycle = loadIosWidget().buildWidgetCycle(schedule, 'uk');
  assert.deepEqual(cycle.days[7].map(lesson => lesson.freeFrom), [510, undefined, 705]);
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
    ['expo', { requireOptionalNativeModule: name => name === 'ExpoTaskManager' ? {} : null }],
    ['react-native', { Platform: { OS: 'android' }, AppRegistry: { registerHeadlessTask: () => {} } }],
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
    ['expo', { requireOptionalNativeModule: name => name === 'ExpoTaskManager' ? {} : null }],
    ['react-native', { Platform: { OS: 'android' }, AppRegistry: { registerHeadlessTask: (name, provider) => providers.set(name, provider) } }],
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

test('Today and the automatic day move to the next day with classes once today is over', () => {
  const { core } = createWidgetHarness();
  const schedule = cleanSchedule();
  const evening = new Date(2026, 2, 30, 22);
  const home = scheduleTime.getInitialScheduleDate(schedule, evening);
  const homeKey = scheduleTime.formatCalendarDate(home);
  assert.notEqual(homeKey, '2026-03-30');
  const snapshot = core.buildScheduleWidgetSnapshot({ schedule, now: evening, lang: 'uk' });
  assert.equal(snapshot.targetDateStr, homeKey);
  assert.equal(snapshot.isTodayActive, true);
  assert.ok(snapshot.items.some(item => item.type === 'lesson'));
  assert.equal(snapshot.baseDate, '2026-03-30', 'the native cache is still checked against the real date');
  assert.equal(snapshot.nextRefreshAt, new Date(2026, 2, 31).getTime() + 750);
  const previous = new Date(home);
  previous.setDate(previous.getDate() - 1);
  assert.equal(snapshot.dayModels[-1].targetDateStr, scheduleTime.formatCalendarDate(previous));
  assert.equal(snapshot.dayModels[-1].isTodayActive, false);

  const fixed = core.buildScheduleWidgetSnapshot({ schedule, now: evening, presentation: { autoSelectDay: false } });
  assert.equal(fixed.targetDateStr, '2026-03-30');
  const block = { title: 'Lab', start: evening.getTime() + 60000, end: evening.getTime() + 1800000 };
  const working = core.buildScheduleWidgetSnapshot({ schedule, now: evening, presentation: { study: [block] } });
  assert.equal(working.targetDateStr, '2026-03-30');
  assert.ok(working.items.some(item => item.title === 'Lab'));
});

test('Android opens the nearest class across cancellations and keeps one-time days out of the next cycle', () => {
  const { core } = createWidgetHarness();
  const schedule = cleanSchedule();
  const now = new Date(2026, 2, 29, 12);
  const snapshot = () => core.buildScheduleWidgetSnapshot({ schedule, now });
  schedule.dateLessons = [
    { date: '2026-03-30', lessons: [] },
    { date: '2026-04-13', lessons: [null, null] },
  ];
  assert.equal(snapshot().targetDateStr, '2026-04-27');
  schedule.dateLessons.push({ date: '2026-04-15', lessons: [
    null, { subjectId: 'physics', startTime: '12:15', endTime: '13:00' },
  ] });
  const moved = snapshot();
  assert.equal(moved.targetDateStr, '2026-04-15');
  assert.equal(moved.items[0].lessonIndex, 1);
  assert.equal(moved.items[0].startTime, '12:15');
  assert.deepEqual(moved.dayModels[-2].items, []);
  assert.equal(moved.dayModels[12].items.length, 2);
  assert.deepEqual(moved.dayModels[14].items, []);
  assert.equal(moved.nextRefreshAt, new Date(2026, 2, 30).getTime() + 750);
});

test('Android stripes carry the class gradient from top to bottom and stay solid without one', () => {
  const { core } = createWidgetHarness();
  const schedule = cleanSchedule();
  const now = new Date(2026, 2, 30, 8);
  const [plain] = core.buildScheduleWidgetModel({ schedule, now }).items;
  assert.equal(plain.gradient, undefined);
  schedule.schedule[0].week2[0] = {
    ...schedule.schedule[0].week2[0], color: undefined,
    gradient: { colors: [{ color: '#ff0000', position: 0 }, { color: '#0000ff', position: 1 }] },
  };
  const [row] = core.buildScheduleWidgetModel({ schedule, now }).items;
  assert.deepEqual(row.gradient, [{ color: '#ff0000', position: 0 }, { color: '#0000ff', position: 1 }]);
});

test('Android widget colors exist for both light and dark themes', () => {
  const res = path.resolve(__dirname, '../plugins/android-widget/res');
  const names = folder => [...fs.readFileSync(path.join(res, folder, 'planit_widget_colors.xml'), 'utf8')
    .matchAll(/<color name="(\w+)">/g)].map(match => match[1]);
  const light = names('values');
  assert.deepEqual(names('values-night'), light);
  const sources = ['layout/planit_schedule_widget.xml', 'layout/planit_schedule_widget_row.xml',
    ...fs.readdirSync(path.join(res, 'drawable')).map(file => 'drawable/' + file)]
    .map(file => fs.readFileSync(path.join(res, file), 'utf8'));
  for (const source of sources) {
    for (const [, name] of source.matchAll(/@color\/(planit_\w+)/g)) assert.ok(light.includes(name), name);
  }
});

test('Android formats cached days once per locale and follows time zone changes on refresh', t => {
  const { core } = createWidgetHarness();
  const zone = process.env.TZ;
  t.after(() => { process.env.TZ = zone; });
  const localized = Date.prototype.toLocaleDateString;
  const formats = t.mock.method(Intl, 'DateTimeFormat').mock;
  const direct = t.mock.method(Date.prototype, 'toLocaleDateString').mock;
  const now = new Date('2026-03-30T00:30:00Z');
  const schedule = { ...cleanSchedule(), repeat: 1 };
  for (const [timeZone, lang, locale] of [
    ['Europe/Kyiv', 'uk', 'uk-UA'], ['America/Los_Angeles', 'uk', 'uk-UA'], ['America/Los_Angeles', 'en', 'en-US'],
  ]) {
    process.env.TZ = timeZone;
    formats.resetCalls();
    direct.resetCalls();
    const snapshot = core.buildScheduleWidgetSnapshot({ schedule, now, lang, presentation: { autoSelectDay: false } });
    const setups = formats.callCount() + direct.callCount();
    assert.ok(setups <= 2, `Expected at most two date formatters, got ${setups}`);
    for (const [offset, model] of Object.entries(snapshot.dayModels)) {
      const date = new Date(now);
      date.setDate(date.getDate() + Number(offset));
      assert.equal(model.dateInfo, localized.call(date, locale, { day: 'numeric', month: 'long' }));
      if (offset !== '0' && offset !== '1') {
        assert.equal(model.headerText, localized.call(date, locale, { weekday: 'short' }));
      }
    }
  }
});

test('native navigation uses calendar days across DST and always includes a return to today', () => {
  const { core } = createWidgetHarness();
  const snapshot = core.buildScheduleWidgetSnapshot({
    schedule: cleanSchedule(), dateOffset: 40, lang: 'en', now: new Date(2026, 2, 28, 12),
  });
  assert.equal(Object.keys(snapshot.dayModels).length, 30);
  assert.equal(snapshot.dayModels[0].targetDateStr, '2026-03-30', 'a weekend without classes opens on Monday');
  assert.equal(new Date(snapshot.dayModels[40].targetDateIso).getDate(), 9);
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

test('the study widget opens the weekly plan with a way back to settings', () => {
  const { getStateFromPath, getActionFromState } = require('@react-navigation/core');
  const mainLayout = compileCommonJsModule(path.resolve(__dirname, '../src/navigation/mainLayoutLinking.js'), new Map([
    ['../widgets/widgetLinking', widgetLinking],
  ])).default;
  const config = { screens: { MainLayout: mainLayout } };
  const source = fs.readFileSync(path.resolve(__dirname, '../targets/PlanItWidgets/StudyWidget.swift'), 'utf8');
  const [, pathName] = source.match(/\.widgetURL\(URL\(string: "planit:\/\/([^"]+)"/);
  const state = getStateFromPath(pathName, config);
  const settings = state.routes[0].state.routes[0].state.routes[0];
  assert.equal(settings.name, 'SettingsTab');
  assert.deepEqual(settings.state.routes.map(route => route.name), ['SettingsOverview', 'WeeklyPlanner']);
  assert.equal(getActionFromState(state, config).payload.params.params.params.screen, 'WeeklyPlanner');
});

test('an Android Orbit alert opens the matching gift in settings without triggering an operation', () => {
  const { getStateFromPath } = require('@react-navigation/core');
  const main = compileCommonJsModule(path.resolve(__dirname, '../src/navigation/mainLayoutLinking.js'), new Map([
    ['../widgets/widgetLinking', widgetLinking],
  ])).default;
  const giftId = 'cb419ccc-44e5-4bfd-b4c4-6bbba2859eb7';
  const state = getStateFromPath('settings/orbit?giftId=' + giftId, { screens: { MainLayout: main } });
  const settings = state.routes[0].state.routes[0].state.routes[0];
  assert.equal(settings.name, 'SettingsTab');
  assert.deepEqual(settings.state.routes.map(route => route.name), ['SettingsOverview', 'Premium']);
  assert.deepEqual(settings.state.routes.at(-1).params, { giftId });
});

test('legacy lesson links use only their path for cold, warm and repeated opens', () => {
  const { getStateFromPath, getActionFromState } = require('@react-navigation/core');
  const main = compileCommonJsModule(path.resolve(__dirname, '../src/navigation/mainLayoutLinking.js'), new Map([
    ['../widgets/widgetLinking', widgetLinking],
  ])).default;
  const config = { screens: { MainLayout: main } };
  const parse = value => getStateFromPath(value, config);
  const tab = state => state.routes[0].state?.routes[0]?.state?.routes[0];
  const url = 'lesson-view/' + encodeURIComponent('Class / фізика') + '?lessonViewIntent=other&legacyLessonId=other';
  const state = parse(url);
  assert.equal(tab(state)?.name, 'ScheduleTab');
  const intent = tab(state).params.lessonViewIntent;
  assert.equal(intent.legacyLessonId, 'Class / фізика');
  assert.ok(intent.requestId);
  const action = getActionFromState(state, config);
  assert.equal(action.payload.params.params.screen, 'ScheduleTab');
  assert.deepEqual(action.payload.params.params.params.lessonViewIntent, intent);
  assert.notEqual(tab(parse(url)).params.lessonViewIntent.requestId, intent.requestId);
  assert.equal(tab(parse('/lesson-view/old-id/')).params.lessonViewIntent.legacyLessonId, 'old-id');
  assert.equal(tab(parse('tasks?return=lesson-view/foreign')).name, 'TasksTab');
  for (const path of ['lesson-view/', 'lesson-view/abc/def', 'widget/lesson?legacyLessonId=other']) {
    assert.equal(tab(parse(path))?.params?.lessonViewIntent, undefined, path);
  }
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
  const assistant = getStateFromPath('settings/assistant?scheduleId=' + encodeURIComponent('Розклад / 2'), config);
  const assistantStack = assistant.routes[0].state.routes[0].state.routes[0];
  assert.equal(assistantStack.name, 'AssistantTab');
  assert.equal(assistantStack.params.scheduleId, 'Розклад / 2');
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

const signal = { type: 'schedule_sync', userId: 'user-1', scheduleId: 'schedule-1', version: 3,
  widgetId: 'schedule-1', widgetVersion: 3 };

async function backgroundHarness(options = {}) {
  const h = await createCloudHarness();
  const AppState = { currentState: 'background' };
  const reads = [], applied = [], removed = [], cycles = [];
  const draft = { ...cleanSchedule(), id: options.selected || signal.scheduleId };
  const prefs = { currentScheduleId: draft.id };
  let state = {
    userId: signal.userId, lang: 'uk', is24Hour: false,
    subscription: { scheduleId: draft.id, version: 1, settingsVersion: 2, lessons: true, ...options.subscription },
  };
  const preferences = compileCommonJsModule(path.resolve(__dirname, '../src/utils/notificationPreferences.js'), new Map([
    ['../config/notificationTypes', compileCommonJsModule(path.resolve(__dirname, '../src/config/notificationTypes.js'))],
    ['./reminderSettings', compileCommonJsModule(path.resolve(__dirname, '../src/utils/reminderSettings.js'))],
  ]));
  const read = async (uid, id) => {
    reads.push([uid, id]);
    if (options.read) return options.read(id);
    return { ...cleanSchedule(3), id };
  };
  const { refreshBackgroundSchedule } = compileCommonJsModule(path.resolve(__dirname, '../src/services/scheduleRefresh.js'), new Map([
    ['react-native', { AppState, Platform: { OS: options.platform || 'android' } }],
    ['../config/firebase', { auth: h.auth }],
    ['../config/firestore', {
      getWidgetScheduleFromServer: read,
      getBackgroundSchedulesFromServer: async (uid, ids) => (
        await Promise.all((ids ?? options.cloudIds).map(id => read(uid, id)))
      ).filter(Boolean),
      getGlobalSettingsFromServer: async () => ({ version: 4, weeklyPlan: options.weeklyPlan,
        notificationPreferences: { defaultReminderMinutes: 15, hybrid: options.hybrid } }),
    }],
    ['../utils/storage', { getDevicePrefs: async () => prefs,
      getLocalSchedule: async () => ({ schedules: [draft], global: { version: 2 } }) }],
    ['../utils/notificationPreferences', preferences],
    ['../widgets/widgetSync', h.sync],
    ['../widgets/iosWidget', options.iosWidget || { publishCloudCycle: (...args) => cycles.push(args) }],
    ['./notificationService', {
      readReminderSync: async () => state,
      cancelScheduleNotifications: async (id, opts) => { if (await opts.isCurrent()) removed.push(id); },
      reconcileScheduleNotifications: async (schedule, opts) => {
        assert.ok(await opts.isCurrent());
        applied.push({ schedule, opts });
        state = { ...state, subscription: { ...state.subscription, version: schedule.version, settingsVersion: opts.settingsVersion } };
        return { status: 'scheduled' };
      },
    }],
  ]));
  return { ...h, widgetReads: h.reads, AppState, prefs, draft, reads, applied, removed, cycles, refresh: refreshBackgroundSchedule };
}

test('a synced weekly plan refreshes reminders for a newly referenced schedule without enabling hybrid classes', async () => {
  const start = Date.now() + 60 * 60 * 1000;
  const weeklyPlan = { options: { remind: true }, blocks: [
    { key: JSON.stringify(['new', 'task']), start },
    { key: JSON.stringify(['done', 'task']), start, done: true },
    { key: JSON.stringify(['old', 'task']), start: 1 },
    { key: JSON.stringify(['bad/path', 'task']), start },
    { key: 'not json', start },
  ] };
  const h = await backgroundHarness({ weeklyPlan, subscription: { lessons: false, tasks: true } });
  await h.refresh({ ...signal, settingsVersion: 4, widgetId: undefined });
  assert.deepEqual(h.reads, [['user-1', 'schedule-1'], ['user-1', 'new']]);
  const { opts } = h.applied[0];
  assert.equal(opts.weeklyPlan, weeklyPlan);
  assert.equal(opts.notificationPreferences.hybrid, undefined);
  assert.deepEqual(opts.remoteOnlyIds, ['new']);
  await h.refresh();
  assert.equal(h.applied.length, 2, 'a periodic wake also covers a task-only subscription');
});

test('the reminder and Android widget share one read and a duplicate push does no extra work', async () => {
  const h = await backgroundHarness();
  await Promise.all([h.refresh(signal), h.refresh(signal)]);
  assert.deepEqual(h.reads, [['user-1', 'schedule-1']]);
  assert.equal(h.applied.length, 1);
  assert.equal(h.renders(), 1);
  assert.equal(h.widgetReads(), 0);
  assert.equal(h.applied[0].opts.is24Hour, false);
  assert.equal(h.applied[0].opts.notificationPreferences.defaultReminderMinutes, 15);
});

test('a pinned schedule and a different active schedule update independently', async () => {
  const h = await backgroundHarness({ selected: 'other' });
  await h.refresh({ ...signal, scheduleId: 'other' });
  assert.deepEqual(h.reads.map(([, id]) => id).sort(), ['other', 'schedule-1']);
  assert.equal(h.applied[0].schedule.id, 'other');
  assert.equal((await h.core.readWidgetState()).schedule.version, 3);
});

test('background refresh ignores wrong accounts, foreground, dirty data, stale selection and logout during a read', async () => {
  const h = await backgroundHarness({ platform: 'ios', read: () => {
    h.auth.currentUser = null;
    return cleanSchedule(3);
  } });
  await h.refresh({ ...signal, userId: 'other' });
  h.AppState.currentState = 'active';
  await h.refresh(signal);
  h.AppState.currentState = 'background';
  h.draft.lastModified++;
  await h.refresh(signal);
  h.draft.lastModified--;
  h.prefs.currentScheduleId = 'changed';
  await h.refresh(signal);
  assert.equal(h.reads.length, 0);
  h.prefs.currentScheduleId = h.draft.id;
  await h.refresh(signal);
  await h.refresh(signal);
  assert.equal(h.reads.length, 1);
  assert.equal(h.applied.length + h.cycles.length + h.removed.length, 0);
});

test('confirmed deletion and session revocation cancel reminders, offline failures keep them', async () => {
  for (const code of ['deleted', 'device/revoked', 'offline']) {
    const h = await backgroundHarness({ platform: 'ios', read: () => {
      if (code === 'deleted') return null;
      throw Object.assign(new Error(code), { code });
    } });
    if (code === 'offline') await assert.rejects(h.refresh(signal), /offline/);
    else await h.refresh(signal);
    assert.deepEqual(h.removed, code === 'offline' ? [] : [code === 'device/revoked' ? null : 'schedule-1']);
    assert.equal(h.applied.length, 0);
  }
});

test('iOS handles settings-only pushes and refills reminders on a periodic wake', async () => {
  const h = await backgroundHarness({ platform: 'ios' });
  await h.refresh({ ...signal, version: 0, settingsVersion: 4 });
  await h.refresh({ ...signal, version: 0, settingsVersion: 4 });
  await h.refresh();
  assert.equal(h.applied.length, 2);
  assert.equal(h.cycles.length, 1);
  assert.equal(h.cycles[0][0].version, 3);
});

test('iOS saves newer matching cycles and restores missing one-time changes in a legacy cache', async t => {
  const original = process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;
  process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID = 'demo-planit';
  t.after(() => {
    if (original === undefined) delete process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;
    else process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID = original;
  });
  const values = new Map(), reloads = [];
  const ios = loadIosWidget(class {
    get(key) { return values.get(key); }
    set(key, value) { values.set(key, typeof value === 'string' ? value : JSON.stringify(value)); }
    static reloadWidget(kind) { reloads.push(kind); }
  }, { accountScope: (_, uid) => uid });
  ios.publishWidgetSchedule(cleanSchedule(), 'uk', [], signal.userId);
  const root = values.get('schedule.v1');
  ios.publishCloudCycle({ ...cleanSchedule(), version: undefined }, signal.userId, 'uk');
  ios.publishCloudCycle(cleanSchedule(4), 'other', 'uk');
  ios.publishCloudCycle(cleanSchedule(3), signal.userId, 'uk');
  ios.publishCloudCycle(cleanSchedule(2), signal.userId, 'uk');
  const key = `widget.remote.${signal.userId}.${JSON.parse(root).locale}.schedule-1`;
  const remote = JSON.parse(values.get(key));
  assert.equal(remote.version, 3);
  assert.equal(remote.cycle.scheduleId, 'schedule-1');
  assert.equal(values.get('schedule.v1'), root);
  assert.deepEqual(reloads, [undefined, 'PlanItAgenda']);

  // WidgetKit may already have fetched v3 before the v1 reminder subscription wakes.
  const fresh = { ...cleanSchedule(3), dateLessons: [{ date: '2026-04-13', lessons: [] }] };
  ios.publishCloudCycle(fresh, signal.userId, 'en');
  ios.publishCloudCycle(cleanSchedule(3), signal.userId, 'uk');
  assert.equal(reloads.length, 2);
  const h = await backgroundHarness({ platform: 'ios', iosWidget: ios, read: () => fresh });
  await h.refresh(signal);
  assert.deepEqual(JSON.parse(values.get(key)).cycle.dateLessons, { '2026-04-13': [] });
  assert.equal(values.get('schedule.v1'), root);
  ios.publishCloudCycle(fresh, signal.userId, 'uk');
  assert.deepEqual(reloads, [undefined, 'PlanItAgenda', 'PlanItAgenda']);

  const removed = JSON.stringify({ version: 3, deleted: true });
  values.set(key, removed);
  ios.publishCloudCycle(fresh, signal.userId, 'uk');
  assert.equal(values.get(key), removed);
});

test('iOS push and periodic tasks invoke the same refresh and ignore malformed data', async () => {
  const tasks = new Map(), calls = [], registrations = [];
  const logins = [];
  let registered = false;
  const { setReminderRefreshEnabled } = compileCommonJsModule(path.resolve(__dirname, '../src/widgets/widgetPushTask.js'), new Map([
    ['expo', { requireOptionalNativeModule: () => ({}) }],
    ['react-native', { Platform: { OS: 'ios' } }],
    ['expo-task-manager', { defineTask: (name, task) => tasks.set(name, task), isTaskRegisteredAsync: async () => registered }],
    ['expo-notifications', { registerTaskAsync: async () => {}, addPushTokenListener: () => {} }],
    ['expo-background-task', {
      registerTaskAsync: async (_, opts) => { registered = true; registrations.push(opts.minimumInterval); },
      unregisterTaskAsync: async () => { registered = false; registrations.push('off'); },
      BackgroundTaskResult: { Success: 1, Failed: 2 },
    }],
    ['./widgetSync', {}],
    ['../services/notificationService', { presentAccountNotification: async value => logins.push(value) }],
    ['../services/scheduleRefresh', { refreshBackgroundSchedule: async value => calls.push(value) }],
  ]));
  await setReminderRefreshEnabled(false);
  await setReminderRefreshEnabled(true);
  await setReminderRefreshEnabled(true);
  const push = tasks.get('planit-widget-cloud-update');
  await push({ data: { data: { dataString: '{' } } });
  await push({ data: { data: { dataString: JSON.stringify(signal) } } });
  const login = { type: 'account_login_sync', userId: 'owner', notificationId: 'a'.repeat(20) };
  await push({ data: { data: { dataString: JSON.stringify(login) } } });
  await push({ data: { data: { ...login, type: 'account_login' } } });
  const request = { ...login, type: 'schedule_access_sync' };
  await push({ data: { data: request } });
  const gift = { type: 'orbit_gift_sync', userId: 'owner', giftId: 'cb419ccc-44e5-4bfd-b4c4-6bbba2859eb7' };
  await push({ data: { data: { dataString: JSON.stringify(gift) } } });
  assert.deepEqual(logins, [login, request, gift]);
  assert.equal(await tasks.get('planit-schedule-refresh')({}), 1);
  assert.deepEqual(calls, [signal, undefined]);
  await setReminderRefreshEnabled(false);
  assert.deepEqual(registrations, [360, 'off']);
});

test('a hybrid update reads the active and selected schedules once, including the pinned widget', async () => {
  const h = await backgroundHarness({
    selected: 'other', hybrid: { enabled: true, mode: 'selected', scheduleIds: ['schedule-1', 'extra'] },
    subscription: { allSchedules: false, versions: { 'schedule-1': 1, extra: 2 } },
  });
  await h.refresh(signal);
  assert.deepEqual(h.reads.map(([, id]) => id).sort(), ['extra', 'other', 'schedule-1']);
  assert.equal(h.applied[0].schedule.id, 'other');
  assert.equal(h.applied[0].schedule.version, 3);
  assert.deepEqual(h.applied[0].opts.schedules.map(schedule => schedule.id).sort(), ['extra', 'other', 'schedule-1']);
  assert.equal(h.renders(), 1);
  await h.refresh({ ...signal, scheduleId: 'unselected', widgetId: undefined });
  assert.equal(h.applied.length, 1);
});

test('active schedule edits wake a previous hybrid subscription even without a checkmark or any selected schedules', async () => {
  for (const scheduleIds of [[], ['schedule-1']]) {
    const h = await backgroundHarness({
      platform: 'ios', hybrid: { enabled: true, mode: 'selected', scheduleIds },
      subscription: { allSchedules: false, versions: {}, version: 0 },
    });
    await h.refresh(signal);
    await h.refresh(signal);
    assert.deepEqual(h.reads, [['user-1', 'schedule-1']]);
    assert.equal(h.applied.length, 1);
    assert.equal(h.cycles.length, 1);
  }
});

test('all mode discovers a new schedule in the background and removes only deleted schedules', async () => {
  const h = await backgroundHarness({
    platform: 'ios', hybrid: { enabled: true, mode: 'all' },
    subscription: { allSchedules: true, versions: { 'schedule-1': 1 } },
    cloudIds: ['new'],
  });
  await h.refresh({ ...signal, scheduleId: 'new' });
  assert.deepEqual(h.reads, [['user-1', 'new']]);
  assert.equal(h.removed.length, 0);
  assert.equal(h.applied[0].opts.schedules[0].id, 'new');
  assert.deepEqual(h.applied[0].opts.missingVersions, { 'schedule-1': 1 });
});

function loadClassProjection() {
  const { outputFiles } = require('esbuild').buildSync({
    entryPoints: [path.resolve(__dirname, '../functions/scripts/liveClassPlan.js')],
    bundle: true, platform: 'node', format: 'cjs', write: false,
  });
  const mod = new Module('class-projection', module);
  mod._compile(outputFiles[0].text, 'class-projection.cjs');
  return mod.exports;
}

test('server ActivityKit projection uses the phone time zone, hybrid scope and local class design', () => {
  const { liveScheduleIds, liveClassPlan } = loadClassProjection();
  const prefs = { hybrid: { enabled: true, mode: 'selected', scheduleIds: ['extra', 'active'] } };
  assert.deepEqual([...liveScheduleIds('active', prefs)].sort(), ['active', 'extra']);
  assert.deepEqual([...liveScheduleIds('other', prefs)].sort(), ['active', 'extra', 'other']);
  assert.equal(liveScheduleIds('active', { hybrid: { enabled: true } }), null);
  assert.equal(liveScheduleIds('active', { pushByType: { live_class: false } }).size, 0);
  const schedule = { id: 'active', name: 'College', start_time: '13:05', duration: 80,
    subjects: [{ id: 'math', name: 'Math', icon: 'music', color: '#9876FF' }],
    schedule: Array.from({ length: 7 }, () => ({ week1: [{ subjectId: 'math' }] })) };
  const live = { zone: 'America/New_York', is24Hour: true, lang: 'uk' };
  for (const [date, hour] of [['2026-12-15', 18], ['2026-03-08', 17], ['2026-11-01', 18]]) {
    const start = Date.parse(date + 'T' + hour + ':05:00Z');
    assert.deepEqual(liveClassPlan([schedule], prefs, live, start - 1), { wake: start });
    const { current, wake } = liveClassPlan([schedule], prefs, live, start + 3000);
    assert.equal(current.lesson.start, start);
    assert.equal(current.lesson.end, start + 80 * 60000);
    assert.equal(wake, current.lesson.end);
    assert.equal(current.lesson.icon, 'music');
    assert.equal(current.lesson.detail, '13:05–14:25 · College');
    assert.equal(current.lesson.color, '#9876FF');
    assert.equal(current.timeLeft, 'До кінця');
    assert.ok(decodeURIComponent(current.lesson.url).includes(date));
  }
});

test('server activities and reminders use the first valid minute on the phone, including a half-hour clock change', t => {
  setTestTimeZone(t, 'UTC');
  const { liveClassPlan, missingReminderCandidates } = loadClassProjection();
  const sub = { lessons: true, scheduleId: 'active', version: 1, settingsVersion: 3 };
  for (const [zone, date, startTime, endTime, when, duration] of [
    ['Europe/Kyiv', '2026-03-29', '03:30', '04:15', '2026-03-29T01:00:00Z', 15],
    ['America/New_York', '2026-03-08', '02:30', '03:30', '2026-03-08T07:00:00Z', 30],
    ['Australia/Lord_Howe', '2026-10-04', '02:20', '02:45', '2026-10-03T15:30:00Z', 15],
    ['America/Santiago', '2026-09-05', '23:40', '00:40', '2026-09-06T03:40:00Z', 20],
    ['Pacific/Auckland', '2026-04-05', '02:15', '02:45', '2026-04-04T13:15:00Z', 30],
    ['America/New_York', '2026-03-08', '02:15', '02:45', '2026-03-08T07:00:00Z', 0],
  ]) {
    const schedule = { id: 'active', version: 2, schedule: [], subjects: [{ id: 'math', name: 'Math' }],
      dateLessons: [{ date, lessons: [{ subjectId: 'math', startTime, endTime }] }],
      reminder: { enabled: true, minutesBefore: 5 } };
    const live = { zone, lang: 'en', is24Hour: true, reminders: [] };
    const start = Date.parse(when);
    const before = start - 10 * 60000;
    const plan = now => liveClassPlan([schedule], {}, live, now);
    const reminders = missingReminderCandidates([schedule], { version: 3 }, sub, live, before);
    if (!duration) {
      assert.deepEqual(plan(before), {}, zone);
      assert.deepEqual(reminders, [], zone);
      continue;
    }
    assert.deepEqual(plan(before), { wake: start }, zone);
    const { current, wake } = plan(start);
    assert.equal(current.lesson.start, start, zone);
    assert.equal(wake, start + duration * 60000, zone);
    assert.deepEqual(reminders.map(item => item.fireAt), [start - 5 * 60000], zone);
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const range = clock.format(start) + '–' + clock.format(wake);
    assert.equal(current.lesson.detail.split(' · ')[0], range, zone);
    assert.equal(reminders[0].body.split(' · ')[0], range, zone);
    assert.ok(decodeURIComponent(reminders[0].url).includes(date), zone);
    assert.deepEqual(plan(wake), {}, zone);
  }
});

test('an activity break leads to a real class and never to one skipped by the clock', t => {
  setTestTimeZone(t, 'UTC');
  const { liveClassPlan } = loadClassProjection();
  const live = { zone: 'Europe/Kyiv', lang: 'en', is24Hour: true };
  const lessons = [
    { subjectId: 'math', startTime: '01:00', endTime: '02:00' },
    { subjectId: 'art', startTime: '03:15', endTime: '03:45' },
  ];
  const schedule = { id: 'active', schedule: [], subjects: [{ id: 'math', name: 'Math' }, { id: 'art', name: 'Art' }],
    dateLessons: [{ date: '2026-03-29', lessons }] };
  const plan = () => liveClassPlan([schedule], {}, live, Date.parse('2026-03-29T00:45:00Z'));
  assert.deepEqual(plan(), {});
  lessons.push({ subjectId: 'math', startTime: '04:30', endTime: '05:15' });
  const { current, wake } = plan();
  assert.equal(current.lesson.kind, 'break');
  assert.equal(current.lesson.subject, 'Math');
  assert.equal(current.lesson.start, Date.parse('2026-03-29T00:00:00Z'));
  assert.equal(wake, Date.parse('2026-03-29T01:30:00Z'));
});

test('server projection starts a break card between classes and wakes when the next class starts', () => {
  const { liveClassPlan } = loadClassProjection();
  const schedule = { id: 'active', name: 'College', start_time: '09:00', duration: 60, breaks: [20],
    subjects: [{ id: 'math', name: 'Math' }, { id: 'art', name: 'Art', color: '#FF9500' }],
    schedule: Array.from({ length: 7 }, () => ({ week1: [{ subjectId: 'math' }, { subjectId: 'art' }] })) };
  const live = { zone: 'Europe/Kyiv', is24Hour: true, lang: 'uk' };
  const end = Date.parse('2026-12-15T08:00:00Z');
  const { current, wake } = liveClassPlan([schedule], {}, live, end + 60000);
  assert.equal(current.lesson.kind, 'break');
  assert.equal(current.lesson.start, end);
  assert.equal(current.lesson.end, end + 20 * 60000);
  assert.equal(current.lesson.subject, 'Art');
  assert.equal(current.timeLeft, 'Через');
  assert.equal(wake, current.lesson.end);
  const next = liveClassPlan([schedule], {}, live, wake).current;
  assert.equal(next.lesson.kind, undefined);
  assert.equal(next.timeLeft, 'До кінця');
});

test('Kyiv hybrid overlap wakes at 13:49 for a missing reminder and hands off the card at 13:50', () => {
  const { liveClassPlan, missingReminderCandidates } = loadClassProjection();
  const schedule = (id, start_time, name) => ({
    id, name: id, start_time, duration: 80, version: 174, reminder: { enabled: true, minutesBefore: 1 },
    subjects: [{ id: 'math', name }], schedule: Array.from({ length: 7 }, () => ({ week1: [{ subjectId: 'math' }] })),
  });
  const a = schedule('active', '13:10', 'Архітектура');
  const b = schedule('extra', '13:50', 'нова');
  const prefs = { hybrid: { enabled: true, mode: 'selected', scheduleIds: ['extra'] } };
  const settings = { version: 170, notificationPreferences: prefs };
  const live = { zone: 'Europe/Kyiv', is24Hour: true, lang: 'uk', reminders: [] };
  const sub = { lessons: true, scheduleId: a.id, version: 174, versions: { extra: 173 }, settingsVersion: 170 };
  const start = Date.parse('2026-12-15T11:50:00Z');
  const before = start - 120000;
  for (const sources of [[a, b], [b, a]]) {
    const first = liveClassPlan(sources, prefs, live, before);
    assert.equal(first.current.lesson.subject, 'Архітектура');
    assert.equal(first.wake, start);
    const second = liveClassPlan(sources, prefs, live, start);
    assert.equal(second.current.lesson.subject, 'нова');
    assert.equal(second.wake, start + 80 * 60000);
    assert.equal(liveClassPlan(sources, prefs, live, start + 180000).current.lesson.subject, 'нова');
  }
  const short = { ...b, duration: 10 };
  assert.equal(liveClassPlan([short, a], prefs, live, start + 600000).current.lesson.subject, 'Архітектура');
  const missing = (sources, device = live) => missingReminderCandidates(sources, settings, sub, device, before);
  const [reminder] = missing([a, b]);
  assert.equal(reminder.fireAt, start - 60000);
  assert.equal(reminder.identifier, 'lesson-reminder-extra-202612151150-1-0-math-1');
  assert.match(reminder.title, /нова/);
  assert.equal(reminder.body, '13:50–15:10 · extra');
  const english = { ...live, lang: 'en' };
  assert.equal(reminder.title, 'нова через 1 хв');
  assert.equal(missing([a, b], english)[0].title, 'нова in 1 min');
  const englishCard = liveClassPlan([a, b], prefs, english, start).current;
  const ukrainianCard = liveClassPlan([a, b], prefs, live, start).current;
  assert.equal(englishCard.lesson.subject, ukrainianCard.lesson.subject);
  assert.equal(ukrainianCard.timeLeft, 'До кінця');
  assert.equal(englishCard.timeLeft, 'Time left');
  assert.equal(missing([a]).length, 0);
  assert.equal(missing([b], { ...live, reminders: undefined }).length, 0);
  assert.equal(missing([{ ...b, reminder: { enabled: false } }]).length, 0);
  assert.equal(missing([{ ...b, reminder: { enabled: true, minutesBefore: 0 } }]).length, 0);
  sub.versions.extra = 174;
  assert.equal(missing([a, b]).length, 0);
});

test('the Android agenda shows the next opted-in work block and changes at its end, preserving style on cloud refresh', async () => {
  const { core } = createWidgetHarness();
  const schedule = cleanSchedule();
  const now = new Date(2026, 2, 30, 8, 0);
  const first = { title: 'Lab 6', start: now.getTime() + 60000, end: now.getTime() + 1800000 };
  const second = { title: 'Reading', start: first.end, end: first.end + 1800000 };
  const presentation = { style: 'ocean', study: [first, second] };
  await core.persistWidgetSchedule(schedule, 'uk', 'one', true, presentation);
  const model = await core.getScheduleWidgetSnapshot(now);
  assert.equal(model.widgetStyle, 'ocean');
  assert.equal(model.items[0].title, first.title);
  assert.equal(model.items[0].type, 'task');
  assert.equal(model.items[0].isCurrent, false);
  assert.ok(model.nextRefreshAt >= first.start && model.nextRefreshAt < first.start + 1000);
  assert.equal(model.dayModels[1].items.some(item => item.type === 'task'), false);
  assert.equal(await core.applyWidgetCloudSchedule(await core.readWidgetState(), cleanSchedule(2)), true);
  const current = await core.getScheduleWidgetSnapshot(new Date(first.end));
  assert.equal(current.items[0].title, second.title);
  assert.equal(current.items[0].isCurrent, true);
  assert.equal(current.widgetStyle, 'ocean');
  await core.persistWidgetSchedule(schedule, 'en', 'two');
  assert.equal((await core.getScheduleWidgetSnapshot(now)).items.some(item => item.type === 'task'), false);
});

test('iOS keeps the automatic day preference on active and pinned schedules and reloads only on changes', () => {
  let stored, reloads = 0;
  const ios = loadIosWidget(class {
    get() { return stored; }
    set(_, next) { stored = next; }
    static reloadWidget() { reloads++; }
  });
  const schedule = cleanSchedule();
  const other = { ...cleanSchedule(), id: 'other' };
  const publish = presentation => ios.publishWidgetSchedule(schedule, 'uk', [schedule, other], null, true, presentation);
  publish();
  const original = stored;
  assert.equal(JSON.parse(original).autoSelectDay, undefined);
  publish({ autoSelectDay: false });
  const fixed = JSON.parse(stored);
  assert.equal(fixed.autoSelectDay, false);
  assert.equal(fixed.alternatives[0].autoSelectDay, false);
  publish({ autoSelectDay: false });
  assert.equal(reloads, 2);
  publish();
  assert.equal(stored, original);
  assert.equal(reloads, 3);
});

test('iOS publishes optional work blocks only at the root and drops them when display is disabled', () => {
  let stored;
  const ios = loadIosWidget(class {
    get() { return stored; }
    set(_, next) { stored = next; }
    static reloadWidget() {}
  });
  const schedule = cleanSchedule();
  const alternatives = [{ ...schedule, id: 'other' }];
  const study = [{ title: 'Lab', start: 1000, end: 2000 }];
  ios.publishWidgetSchedule(schedule, 'uk', alternatives, null, true, { style: 'plum', study });
  const root = JSON.parse(stored);
  assert.deepEqual(root.study, study);
  assert.equal(root.widgetStyle, 'plum');
  assert.equal(root.alternatives[0].widgetStyle, 'plum');
  assert.equal(root.alternatives[0].study, undefined);
  ios.publishWidgetSchedule(schedule, 'uk', alternatives);
  assert.equal(JSON.parse(stored).study, undefined);
});
