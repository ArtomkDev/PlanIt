const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');

const root = path.resolve(__dirname, '..');
function load(relative) {
  const filename = path.resolve(root, relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.require = name => load(path.relative(root, path.resolve(path.dirname(filename), name + '.js')));
  mod._compile(babel.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, configFile: false, babelrc: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code, filename);
  return mod.exports;
}
const { buildTimeAxis, getAxisMinute, getAxisTop, layoutLanes } = load('src/utils/timeLayout.js');
const day = load('src/pages/Schedule/dayTimelineLayout.js');
const { buildDayTimeline } = load('src/utils/scheduleTime.js');

const range = (start, end, min) => ({ start, end, min });

test('classes that overlap share the width, and one next to a free lane takes it too', () => {
  assert.deepEqual(layoutLanes([range(0, 60), range(60, 120)]), [{ lane: 0, span: 1, lanes: 1 }, { lane: 0, span: 1, lanes: 1 }],
    'classes that only touch keep the whole width');
  assert.deepEqual(layoutLanes([range(0, 240), range(60, 120), range(120, 180)]), [
    { lane: 0, span: 1, lanes: 2 }, { lane: 1, span: 1, lanes: 2 }, { lane: 1, span: 1, lanes: 2 },
  ], 'two short classes stand beside the long one, one under another');
  assert.deepEqual(layoutLanes([range(0, 60), range(0, 60), range(30, 120), range(60, 120)]), [
    { lane: 0, span: 1, lanes: 3 }, { lane: 1, span: 1, lanes: 3 }, { lane: 2, span: 1, lanes: 3 }, { lane: 0, span: 2, lanes: 3 },
  ], 'the last class widens over the lane that is free by then');
  assert.deepEqual(layoutLanes([range(60, 120), range(0, 240)]).map(({ lane }) => lane), [1, 0], 'the result keeps the order of the items');
  assert.deepEqual(layoutLanes([]), []);
});

test('the axis is to scale, keeps the gap where two slots meet and folds long free time', () => {
  const axis = buildTimeAxis({
    slots: [range(0, 60), range(60, 120), range(130, 190)], classes: [range(400, 460)], scale: 2, gap: 6, foldAfter: 90, foldHeight: 28,
  });
  assert.equal(getAxisTop(axis, 60, 'end'), 120, 'a slot that ends here stops above the gap');
  assert.equal(getAxisTop(axis, 60, 'start'), 126, 'the slot that starts here begins below it');
  assert.equal(getAxisTop(axis, 130) - getAxisTop(axis, 120, 'end'), 20, 'a break is as tall as it is long');
  assert.deepEqual(axis.folds, [{ start: 190, end: 400, top: 386, height: 28 }]);
  assert.equal(getAxisTop(axis, 400), 414);
  assert.equal(axis.height, 414 + 120);
});

test('a class too short for its text stretches only the time it takes', () => {
  const plain = buildTimeAxis({ slots: [range(0, 60), range(70, 130)], classes: [], scale: 1, gap: 6 });
  const axis = buildTimeAxis({ slots: [range(0, 60), range(70, 130)], classes: [range(0, 20, 50)], scale: 1, gap: 6 });
  assert.equal(getAxisTop(axis, 20), 50);
  assert.equal(getAxisTop(axis, 60, 'end') - getAxisTop(axis, 20), 40, 'the rest of the slot keeps its scale');
  assert.equal(axis.height - plain.height, 30);
});

test('a point of the axis and its time are each other’s reverse, also past the ends', () => {
  const axis = buildTimeAxis({ slots: [range(60, 120), range(130, 190, 90)], classes: [], scale: 1.5, gap: 6 });
  for (const minute of [30, 60, 95, 125, 130, 171, 190, 240]) {
    assert.ok(Math.abs(getAxisMinute(axis, getAxisTop(axis, minute)) - minute) < 0.01, `${minute}`);
  }
  const empty = buildTimeAxis({ slots: [], classes: [], scale: 1 });
  assert.deepEqual([getAxisTop(empty, 60), getAxisMinute(empty, 60), empty.height], [0, 0, 0]);
});

const schedule = { start_time: '08:30', duration: 80, breaks: [10], slotDurations: [80, 80, 80, 80] };
const own = (subjectId, startTime, endTime) => ({ subjectId, timeMode: 'custom', startTime, endTime });
const slot = (subjectId, slotNumber) => ({ subjectId, timeMode: 'slot', slotNumber });

test('a longer or shorter class gets a slightly taller or lower day card, whatever its length', () => {
  assert.equal(day.getUsualClassMinutes(schedule), 80);
  assert.equal(day.getUsualClassMinutes({ slotDurations: [45, 90, 45] }), 45);
  assert.equal(day.getUsualClassMinutes({ duration: 50 }), 50);
  assert.equal(day.getUsualClassMinutes(null), 45);
  const height = (start, end) => day.getDayCardHeight({ start, end }, 80);
  assert.equal(height('08:30', '09:50'), day.DAY_CARD_HEIGHT);
  assert.equal(height('08:30', '10:00'), day.DAY_CARD_HEIGHT, 'ten minutes more are not a longer class');
  assert.equal(height('09:00', '13:00'), day.LONG_CARD_HEIGHT);
  assert.equal(height('08:30', '09:00'), day.SHORT_CARD_HEIGHT);
  assert.equal(height('23:00', '01:40'), day.LONG_CARD_HEIGHT, 'past midnight');
  assert.equal(height('08:00', '20:00'), day.LONG_CARD_HEIGHT);
  assert.ok(day.LONG_CARD_HEIGHT - day.SHORT_CARD_HEIGHT < day.DAY_CARD_HEIGHT / 2, 'the list stays even');
  assert.equal(height(undefined, undefined), day.DAY_CARD_HEIGHT);
});

test('overlapping classes of a day form a group; the ones that only touch stay on their own', () => {
  const timeline = buildDayTimeline(schedule, [slot('math', 1), own('lab', '10:30', '12:30'), slot('geo', 3), slot('sport', 4)]);
  const groups = day.getOverlapGroups(timeline);
  assert.equal(groups.size, 1);
  const [[index, group]] = groups;
  assert.equal(timeline[index].lesson.subjectId, 'lab');
  assert.deepEqual(group.map(({ lesson, lane, lanes }) => [lesson.subjectId, lane, lanes]), [['lab', 0, 2], ['geo', 1, 2]]);

  const { height, places } = day.getOverlapGroupLayout(group, 80, 8);
  const [lab, geo] = places;
  assert.deepEqual([lab.left, lab.width, geo.left, geo.width], [0, 0.5, 0.5, 0.5]);
  assert.equal(lab.top, 0);
  assert.ok(geo.top > lab.top && geo.top < lab.top + lab.height, 'the second one starts beside the first');
  assert.ok(lab.height > geo.height, 'and the longer one is taller');
  assert.equal(geo.top + geo.height + 8, height);
  const [all] = day.getOverlapGroups(buildDayTimeline(schedule, [own('long', '08:00', '14:00'), own('other', '08:00', '14:00')])).values();
  assert.equal(day.getOverlapGroupLayout(all, 80, 8).height, day.LONG_CARD_HEIGHT + 8, 'side by side they need no more than one card');
});

test('a short class in a group stays readable, and too many at once stay a plain list', () => {
  const short = day.getOverlapGroups(buildDayTimeline(schedule, [own('a', '09:00', '09:10'), own('b', '09:00', '12:00')]));
  const { places } = day.getOverlapGroupLayout([...short.values()][0], 80, 8);
  assert.ok(places.every(place => place.height >= day.SHORT_CARD_HEIGHT));
  const crowd = ['a', 'b', 'c', 'd'].map(id => own(id, '09:00', '10:00'));
  assert.equal(day.getOverlapGroups(buildDayTimeline(schedule, crowd)).size, 0);
  assert.equal(day.getOverlapGroups(buildDayTimeline(schedule, crowd.slice(0, 3))).size, 1);
});
