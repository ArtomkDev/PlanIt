// The week grid's measures: WeekGrid lays its rows out with them, and a drag finds its cells with the same numbers
// instead of measuring views, so a lifted card can follow the pointer without a layout pass.
export const TIME_COLUMN_WIDTH = 84;
export const DAY_HEADER_HEIGHT = 52;
// One gap between cards across and down. 8 would take 2 px from every day column and move the window widths at
// which the details panel docks beside a six-day week (1440 px with the sidebar) and a seven-day week fits beside
// the rail.
export const GRID_GAP = 6;
export const GRID_PADDING = 12;
export const CELL_GAP = 4;
export const MIN_ROW_HEIGHT = 64;
// Rows stretch to fill the window; the cap stops a short day from turning its cards into posters.
// Taller windows raise it, so a 1080 px screen does not leave its lower third empty.
const MIN_ROW_CAP = 140;
const ROW_CAP_SHARE = 5;
// While the pointer stays this close to the bottom of the week, or below it, even outside the window, the week
// asks for another row this often, so it keeps growing without the pointer having to move.
export const GROW_EDGE = 40;
export const GROW_INTERVAL = 220;
const AUTO_SCROLL_EDGE = 56;
const AUTO_SCROLL_MAX_STEP = 14;

const getRowCap = (viewportHeight) => Math.max(MIN_ROW_CAP, Math.floor(viewportHeight / ROW_CAP_SHARE));

// Enough rows to fill the window without stretching any card past its cap.
export const getWeekGridFillRowCount = (viewportHeight) => Math.max(1, Math.ceil(
  (viewportHeight - DAY_HEADER_HEIGHT - GRID_PADDING * 2) / (getRowCap(viewportHeight) + GRID_GAP),
));

// A slot and a class at its own time are rows alike, so they share the height by the same rule.
export const getWeekGridRowHeights = (viewportHeight, rows) => {
  const available = viewportHeight - DAY_HEADER_HEIGHT - GRID_PADDING * 2 - GRID_GAP * rows.length;
  const height = viewportHeight && rows.length
    ? Math.max(MIN_ROW_HEIGHT, Math.min(getRowCap(viewportHeight), Math.floor(available / rows.length)))
    : MIN_ROW_HEIGHT;
  return rows.map(() => height);
};

export const getWeekGridDayWidth = (gridWidth, dayCount) => (
  dayCount ? (gridWidth - GRID_PADDING * 2 - TIME_COLUMN_WIDTH - GRID_GAP * dayCount) / dayCount : 0
);

// Cells in content coordinates, the grid's scroll offset not applied.
export const getWeekGridGeometry = (width, rowHeights, dayCount) => {
  const dayWidth = getWeekGridDayWidth(width, dayCount);
  const columns = Array.from({ length: dayCount }, (_, column) => (
    GRID_PADDING + TIME_COLUMN_WIDTH + GRID_GAP + column * (dayWidth + GRID_GAP)
  ));
  const rowTops = [];
  let top = DAY_HEADER_HEIGHT + GRID_GAP;
  for (const height of rowHeights) {
    rowTops.push(top);
    top += height + GRID_GAP;
  }
  return { dayWidth, columns, rowTops, rowHeights: [...rowHeights], contentHeight: top - GRID_GAP + GRID_PADDING };
};

// Classes sharing a cell split its height.
export const getWeekGridCardRect = (geometry, rowIndex, column, index = 0, count = 1) => {
  'worklet';
  const height = (geometry.rowHeights[rowIndex] - CELL_GAP * (count - 1)) / count;
  return {
    x: geometry.columns[column],
    y: geometry.rowTops[rowIndex] + index * (height + CELL_GAP),
    width: geometry.dayWidth,
    height,
  };
};

// A point in a gap belongs to the cell before it, so the target does not flicker between neighbours.
export const findWeekGridCell = (geometry, x, y) => {
  'worklet';
  let column = -1;
  for (let index = 0; index < geometry.columns.length; index += 1) {
    if (x >= geometry.columns[index] && x < geometry.columns[index] + geometry.dayWidth + GRID_GAP) column = index;
  }
  let rowIndex = -1;
  for (let index = 0; index < geometry.rowTops.length; index += 1) {
    if (y >= geometry.rowTops[index] && y < geometry.rowTops[index] + geometry.rowHeights[index] + GRID_GAP) rowIndex = index;
  }
  return column < 0 || rowIndex < 0 ? null : { rowIndex, column };
};

// Pixels to scroll this frame while a dragged card is near the top (under the day headers) or the bottom edge.
export const getAutoScrollStep = (pointerY, viewportHeight) => {
  'worklet';
  const top = DAY_HEADER_HEIGHT + AUTO_SCROLL_EDGE;
  const bottom = viewportHeight - AUTO_SCROLL_EDGE;
  if (pointerY < top) return -Math.ceil(AUTO_SCROLL_MAX_STEP * Math.min(1, (top - pointerY) / AUTO_SCROLL_EDGE));
  if (pointerY > bottom) return Math.ceil(AUTO_SCROLL_MAX_STEP * Math.min(1, (pointerY - bottom) / AUTO_SCROLL_EDGE));
  return 0;
};
