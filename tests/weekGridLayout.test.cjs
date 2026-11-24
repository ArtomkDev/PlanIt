const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');

const filename = path.resolve(__dirname, '../src/pages/Schedule/weekGridLayout.js');
const mod = new Module(filename, module);
mod.filename = filename;
mod._compile(babel.transformFileSync(filename, {
  configFile: false, babelrc: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
}).code, filename);
const layout = mod.exports;

test('the initial edit rows fill short and tall windows while keeping every row in view', () => {
  assert.equal(layout.getWeekGridFillRowCount(0), 1, 'before the viewport is measured');
  for (const height of [360, 600, 900, 1080, 1440]) {
    const count = layout.getWeekGridFillRowCount(height);
    const rows = Array.from({ length: count }, () => ({}));
    const heights = layout.getWeekGridRowHeights(height, rows);
    const used = layout.DAY_HEADER_HEIGHT + layout.GRID_PADDING * 2
      + heights.reduce((sum, rowHeight) => sum + rowHeight + layout.GRID_GAP, 0);
    assert.ok(used <= height, `${height}px: all rows fit`);
    assert.ok(height - used < count, `${height}px: only rounding space remains`);
  }
});

test('cells sit where the grid lays them out: after the time column, under the day headers', () => {
  const geometry = layout.getWeekGridGeometry(828, [100, 120], 6);
  assert.equal(geometry.dayWidth, (828 - 24 - 84 - 36) / 6);
  assert.equal(geometry.columns[0], 12 + 84 + 6);
  assert.equal(geometry.columns[1], 12 + 84 + 6 + geometry.dayWidth + 6);
  assert.deepEqual(geometry.rowTops, [58, 164]);
  assert.equal(geometry.contentHeight, 164 + 120 + 12);
  assert.deepEqual(layout.getWeekGridCardRect(geometry, 1, 1), { x: geometry.columns[1], y: 164, width: geometry.dayWidth, height: 120 });
  const second = layout.getWeekGridCardRect(geometry, 0, 0, 1, 2);
  assert.deepEqual([second.y, second.height], [58 + 48 + 4, 48], 'two classes split a cell with a 4 px gap');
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
  for (const rows of [4, 5, 8]) {
    const heights = layout.getWeekGridRowHeights(526, Array.from({ length: rows }, () => ({ number: 1 })));
    assert.ok(heights.every((height) => height >= compactCardMinimum), `${rows} rows`);
    const geometry = layout.getWeekGridGeometry(1188, heights, 6);
    const down = geometry.rowTops[1] - geometry.rowTops[0] - geometry.rowHeights[0];
    const across = geometry.columns[1] - geometry.columns[0] - geometry.dayWidth;
    assert.equal(down, across);
    assert.equal(down, layout.GRID_GAP);
  }
  const crowded = layout.getWeekGridRowHeights(526, Array.from({ length: 8 }, () => ({ number: 1 })));
  assert.ok(crowded.every((height) => height === layout.MIN_ROW_HEIGHT), 'rows that do not fit keep their minimum and the grid scrolls');
});
