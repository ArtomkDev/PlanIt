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
const layout = load('src/pages/Schedule/weekGridLayout.js');

const time = minutes => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
// Slots of 80 minutes from 08:30 with a break of 10 between them.
const slotRows = (count, from = 0) => Array.from({ length: count }, (_, index) => ({
  number: from + index + 1, start: time(510 + (from + index) * 90), end: time(590 + (from + index) * 90),
}));
const lesson = (start, end, extra) => ({ timeInfo: { start, end }, ...extra });
const bottomOf = ({ rowTops, rowHeights }, index) => rowTops[index] + rowHeights[index];

test('the initial edit rows fill short and tall windows without pushing the last one out of view', () => {
  assert.equal(layout.getWeekGridSpareCount(0, slotRows(4), slotRows(8, 4)), 1, 'before the viewport is measured');
  assert.equal(layout.getWeekGridSpareCount(900, slotRows(4), []), 1);
  for (const height of [600, 900, 1080, 1440]) {
    const count = layout.getWeekGridSpareCount(height, slotRows(1), slotRows(9, 1).map(row => ({ ...row, spare: true })));
    const rows = slotRows(1 + count);
    const grid = layout.getWeekGridLayout(height, rows);
    const used = bottomOf(grid, rows.length - 1) + layout.GRID_PADDING;
    assert.ok(used <= height || count === 1, `${height}px: all rows fit`);
    assert.ok(height - used <= layout.GRID_GAP * 2 + 2, `${height}px: no room is left`);
  }
});

test('rows are as tall as they are long, and the breaks between them too', () => {
  const rows = [
    { number: 1, start: '08:30', end: '09:50' }, { number: 2, start: '10:10', end: '11:30' }, { number: 3, start: '11:30', end: '12:10' },
  ];
  const { rowTops, rowHeights, rowGaps, axis } = layout.getWeekGridLayout(900, rows);
  assert.equal(rowHeights[0], rowHeights[1]);
  assert.ok(Math.abs(rowHeights[2] - rowHeights[0] / 2) <= 1, 'a slot half as long is half as tall');
  assert.ok(Math.abs(rowTops[1] - rowTops[0] - rowHeights[0] - 20 * axis.scale) <= 1);
  assert.equal(rowTops[2] - rowTops[1] - rowHeights[1], layout.GRID_GAP, 'slots without a break still keep the gap');
  assert.deepEqual(rowGaps.map(gap => gap > 0), [false, true, false]);
});

test('zoom scales the fitted week while keeping short slots and classes readable', () => {
  const rows = slotRows(4);
  const fitted = layout.getWeekGridLayout(900, rows);
  assert.deepEqual(layout.getWeekGridLayout(900, rows, [], { zoom: 100 }), fitted);
  const large = layout.getWeekGridLayout(900, rows, [], { zoom: 200 });
  assert.equal(large.rowHeights[0], fitted.rowHeights[0] * 2, 'manual zoom can exceed the automatic cap');
  assert.equal(large.axisTop, fitted.axisTop);
  assert.ok(bottomOf(large, 3) > 900);
  const short = lesson('19:10', '19:15');
  const small = layout.getWeekGridLayout(500, slotRows(7), [short], { zoom: 60 });
  assert.equal(Math.min(...small.rowHeights), 40);
  assert.equal(layout.getWeekGridDayPlaces(small.axis, [short])[0].height, 32);
});

test('zoom keeps drag targets and elapsed time aligned through a folded break', () => {
  const rows = slotRows(4);
  const evening = lesson('19:10', '20:10');
  const fitted = layout.getWeekGridLayout(720, rows, [evening]);
  for (const zoom of [60, 200]) {
    const grid = layout.getWeekGridLayout(720, rows, [evening], { zoom });
    const { axis, axisTop, rowHeights, rowGaps, tail } = grid;
    assert.equal(axis.scale, fitted.axis.scale * zoom / 100);
    assert.equal(axis.folds[0].height, fitted.axis.folds[0].height);
    const geometry = layout.getWeekGridGeometry(1000, rowHeights, 6, rowGaps, tail);
    assert.deepEqual(geometry.rowTops, grid.rowTops);
    const [card] = layout.getWeekGridDayPlaces(axis, [evening]);
    assert.equal(geometry.contentHeight, axisTop + card.top + card.height + layout.GRID_PADDING);
    assert.equal(layout.snapWeekGridStart(axis, grid.edges, card.top, 60), 19 * 60 + 10);
    assert.deepEqual(layout.getWeekGridProgress(axis, [evening], 19 * 60 + 40), {
      top: card.top, height: card.height, filled: card.height / 2, elapsed: 30, duration: 60,
    });
  }
});

test('a class of four hours covers the slots it lasts, and equal classes are equally tall on every day', () => {
  const rows = slotRows(4);
  const classes = [lesson('09:00', '13:00'), lesson('08:30', '09:50'), lesson('13:00', '14:20')];
  const grid = layout.getWeekGridLayout(900, rows, classes);
  const [long, first, last] = classes.map(item => layout.getWeekGridDayPlaces(grid.axis, [item])[0]);
  assert.equal(first.height, last.height);
  assert.ok(Math.abs(long.height / first.height - 3) < 0.1);
  assert.equal(grid.axisTop + first.top, grid.rowTops[0], 'a class in a slot fills its row');
  assert.equal(first.height, grid.rowHeights[0]);
});

test('classes at one time stand side by side, and a class that follows at once leaves a gap', () => {
  const { axis } = layout.getWeekGridLayout(900, slotRows(3));
  const [left, right, next] = layout.getWeekGridDayPlaces(axis, [lesson('08:30', '09:50'), lesson('09:00', '09:50'), lesson('09:50', '10:40')]);
  assert.deepEqual([left.left, left.right, right.left, right.right], [0, 0.5, 0.5, 0]);
  assert.deepEqual([next.left, next.right], [0, 0]);
  assert.equal(next.top - (left.top + left.height), layout.CELL_GAP);
});

test('a short class makes the time it takes taller, and hours without classes fold', () => {
  const rows = slotRows(2);
  const plain = layout.getWeekGridLayout(500, rows);
  const short = lesson('08:30', '08:40');
  const grid = layout.getWeekGridLayout(500, rows, [short, lesson('19:00', '20:00')]);
  assert.ok(layout.getWeekGridDayPlaces(grid.axis, [short])[0].height >= 32);
  assert.equal(grid.axis.folds.length, 1);
  assert.ok(grid.tail > 0, 'the evening class reaches below the last row');
  const marks = layout.getWeekGridMarks(grid, [short, lesson('19:00', '20:00')]);
  assert.deepEqual(marks.times.map(({ minute, edge }) => [time(minute), edge]), [['19:00', 'start'], ['20:00', 'end']],
    'times inside a row are named by the row');
  assert.equal(marks.folds[0].minutes, 19 * 60 - (510 + 90 + 80));
  assert.equal(plain.tail, 0);
});

test('the times of a pointed class stay clear of the slot numbers and the other times', () => {
  const grid = { axisTop: 100, axis: { height: 400 }, rowTops: [100, 220], rowHeights: [110, 110] };
  const tops = (start, end) => layout.getWeekGridGuide(grid, { times: [], folds: [] }, start, end).tops;
  assert.deepEqual(tops(100, 210), [100, 194], 'over the same times of its own slot');
  assert.deepEqual(tops(125, 330), [125, 314], 'within its stretch where nothing is in the way');
  assert.deepEqual(tops(145, 283), [129, 283], 'outside it when a slot number is');
  assert.deepEqual(layout.getWeekGridGuide(grid, { times: [{ top: 412 }], folds: [] }, 100, 430).tops, [100, 430]);
});

test('a compact slot keeps its own times, a custom boundary replaces the whole label it would cut through', () => {
  const grid = { axisTop: 100, axis: { height: 136 }, rowTops: [100, 156], rowHeights: [40, 80] };
  const marks = { times: [], folds: [] };
  assert.deepEqual(layout.getWeekGridGuide(grid, marks, 100, 140), { tops: [], covered: [] });
  const guide = layout.getWeekGridGuide(grid, marks, 126, 236);
  assert.deepEqual(guide.tops, [126, 220]);
  assert.deepEqual(guide.covered, [{ top: 100, height: 40 }]);
  const first = layout.getWeekGridGuide(grid, marks, 100, 236);
  assert.equal(first.tops[0], grid.axisTop, 'the sticky header must not hide the start');
  assert.deepEqual(first.covered, [{ top: 100, height: 40 }]);
});

test('progress follows local minutes on the stretched axis, including a class outside the usual slots', () => {
  const classes = [lesson('08:30', '09:50'), lesson('19:10', '20:10')];
  const { axis, rowHeights } = layout.getWeekGridLayout(500, slotRows(2), [...classes, lesson('08:30', '08:40')]);
  const progress = minute => layout.getWeekGridProgress(axis, classes, minute);
  assert.equal(progress(509), null);
  assert.deepEqual(progress(510), { top: 0, height: rowHeights[0], filled: 0, elapsed: 0, duration: 80 });
  assert.equal(progress(520).filled, layout.getWeekGridDayPlaces(axis, [lesson('08:30', '08:40')])[0].height);
  assert.equal(progress(590), null, 'the end belongs to the break');
  assert.equal(progress(610), null, 'a slot by itself is not a class today');
  const evening = layout.getWeekGridDayPlaces(axis, classes)[1];
  assert.deepEqual(progress(19 * 60 + 25), {
    top: evening.top, height: evening.height, filled: evening.height / 4, elapsed: 15, duration: 60,
  });
  assert.equal(progress(20 * 60 + 10), null);
});

test('a dragged class snaps to slot edges with either end, and to five minutes elsewhere', () => {
  const grid = layout.getWeekGridLayout(900, slotRows(4));
  const { axis, edges } = grid;
  const topOf = minute => (minute - axis.minutes[0]) * axis.scale;
  assert.equal(layout.snapWeekGridStart(axis, edges, topOf(513), 60), 510, 'its start takes the start of the slot');
  assert.equal(layout.snapWeekGridStart(axis, edges, topOf(532), 60), 530, 'its end takes the end of the slot');
  assert.equal(layout.snapWeekGridStart(axis, edges, topOf(552), 60), 550);
  assert.equal(layout.snapWeekGridStart(axis, edges, -5000, 60), 0, 'never before midnight');
  assert.equal(layout.snapWeekGridStart(axis, edges, 5000, 60), 24 * 60 - 1 - 60, 'nor past the end of the day');
  assert.equal(layout.snapWeekGridEdge(axis, edges, topOf(588), 510, 'end'), 590);
  assert.equal(layout.snapWeekGridEdge(axis, edges, topOf(400), 510, 'end'), 515, 'an edge does not pass the other one');
  assert.equal(layout.snapWeekGridEdge(axis, edges, topOf(700), 590, 'start'), 585);
});

test('cells sit where the grid lays them out: after the time column, under the day headers', () => {
  const geometry = layout.getWeekGridGeometry(828, [100, 120], 6);
  assert.equal(geometry.dayWidth, (828 - 24 - 84 - 36) / 6);
  assert.equal(geometry.columns[0], 12 + 84 + 6);
  assert.equal(geometry.columns[1], 12 + 84 + 6 + geometry.dayWidth + 6);
  assert.deepEqual(geometry.rowTops, [58, 164]);
  assert.equal(geometry.contentHeight, 164 + 120 + 12);
  assert.deepEqual(layout.getWeekGridCardRect(geometry, 1, 1), { x: geometry.columns[1], y: 164, width: geometry.dayWidth, height: 120 });
  const right = layout.getWeekGridCardRect(geometry, 0, 0, { top: 20, height: 150, left: 0.5, right: 0 });
  assert.deepEqual([right.y, right.height], [58 + 20, 150], 'a class keeps its own top and height');
  assert.deepEqual([right.x, right.width], [geometry.columns[0] + geometry.dayWidth / 2 + 2, geometry.dayWidth / 2 - 2],
    'two classes split a column with a 4 px gap');
});

test('a pointer finds its cell, a gap belongs to the cell before it, and outside the days there is none', () => {
  const geometry = layout.getWeekGridGeometry(828, [100, 100], 6);
  const { columns, dayWidth } = geometry;
  assert.deepEqual(layout.findWeekGridCell(geometry, columns[2] + 5, 60), { rowIndex: 0, column: 2 });
  assert.deepEqual(layout.findWeekGridCell(geometry, columns[0] + dayWidth + 3, 158 + 3), { rowIndex: 0, column: 0 }, 'gaps');
  assert.deepEqual(layout.findWeekGridCell(geometry, columns[5] + 1, 170), { rowIndex: 1, column: 5 });
  assert.equal(layout.findWeekGridCell(geometry, 50, 100), null, 'the time column');
  assert.equal(layout.findWeekGridCell(geometry, columns[1], 20), null, 'the day headers');
  assert.equal(layout.findWeekGridCell(geometry, columns[1], 400), null, 'below the last row');
  const spaced = layout.getWeekGridGeometry(828, [100, 100], 6, [0, 40]);
  assert.deepEqual(layout.findWeekGridCell(spaced, columns[0], 190), { rowIndex: 0, column: 0 }, 'a long break as well');
});

test('a dragged card scrolls the week near the top and bottom edges, faster the closer it gets', () => {
  assert.equal(layout.getAutoScrollStep(300, 600), 0);
  assert.ok(layout.getAutoScrollStep(60, 600) < 0, 'under the day headers');
  assert.ok(layout.getAutoScrollStep(590, 600) > layout.getAutoScrollStep(560, 600));
  assert.equal(layout.getAutoScrollStep(2000, 600), 14, 'the step is capped');
});

test('in a low window every row still holds a compact card, and the gap is the same across and down', () => {
  // A compact card needs its padding (2 × 7), the header (20), a gap (4) and one line of the title (18).
  const compactCardMinimum = 2 * 7 + 20 + 4 + 18;
  assert.ok(layout.MIN_ROW_HEIGHT >= compactCardMinimum);
  for (const count of [4, 5, 8]) {
    const { rowHeights, rowGaps } = layout.getWeekGridLayout(526, slotRows(count));
    assert.ok(rowHeights.every((height) => height >= compactCardMinimum), `${count} rows`);
    const geometry = layout.getWeekGridGeometry(1188, rowHeights, 6, rowGaps.map(() => 0));
    const down = geometry.rowTops[1] - geometry.rowTops[0] - geometry.rowHeights[0];
    const across = geometry.columns[1] - geometry.columns[0] - geometry.dayWidth;
    assert.equal(down, across);
    assert.equal(down, layout.GRID_GAP);
  }
  const crowded = layout.getWeekGridLayout(526, slotRows(8));
  assert.ok(crowded.rowHeights.every((height) => Math.abs(height - layout.MIN_ROW_HEIGHT) <= 1),
    'rows that do not fit keep their minimum and the grid scrolls');
});

test('a pointer over a class finds the class and which part of it: a side or the middle', () => {
  const geometry = layout.getWeekGridGeometry(1000, [100, 100], 5);
  const left = geometry.columns[1], width = geometry.dayWidth;
  const cards = [{ index: 0, top: 60, height: 100, left: 0, right: 0 }, { index: 1, top: 200, height: 60, left: 0.5, right: 0 }];
  const zoneAt = (share, y) => layout.findWeekGridCard(geometry, cards, 1, left + width * share, y)?.zone;
  assert.deepEqual([0.02, 0.25, 0.3, 0.5, 0.7, 0.75, 0.98].map(share => zoneAt(share, 100)),
    ['before', 'before', 'over', 'over', 'over', 'after', 'after']);
  assert.equal(zoneAt(0.5, 180), undefined, 'below the class the column is free');
  assert.equal(zoneAt(0.2, 230), undefined, 'and so is the half beside a narrow one');
  const narrow = [0.51, 0.75, 0.99].map(share => layout.findWeekGridCard(geometry, cards, 1, left + width * share, 230));
  assert.deepEqual(narrow.map(({ card, zone }) => [card.index, zone]), [[1, 'before'], [1, 'over'], [1, 'after']]);
});

test('a dragged class is drawn to where other classes start and end, not only to slots', () => {
  const rows = [{ start: '08:30', end: '09:15' }, { start: '09:25', end: '10:10' }];
  const classes = [{ timeInfo: { start: '12:07', end: '13:37' } }];
  assert.deepEqual(layout.getWeekGridLayout(800, rows, classes).edges, [510, 555, 565, 610, 727, 817]);
});
