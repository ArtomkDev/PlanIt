import { parseTimeToMinutes } from "../../utils/scheduleTime";
import { buildTimeAxis, getAxisMinute, getAxisTop, layoutLanes } from "../../utils/timeLayout";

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
// The lowest slot still holds its number and times, the lowest class one line of its title.
const MIN_SLOT_HEIGHT = 40;
const MIN_CARD_HEIGHT = 32;
const DEFAULT_SLOT_MINUTES = 60;
// Hours nobody has a class or a slot in fold into a narrow band, so an evening class does not push the week away.
const FOLD_AFTER = 90;
const FOLD_HEIGHT = 28;
const SCALE_STEPS = 12;
export const MARK_HEIGHT = 16;
// Shorter rows use a single 24-hour range or three compact lines with AM and PM.
export const LOW_ROW_HEIGHT = 58;
const DAY_MINUTES = 24 * 60;
// A dragged card has two edges to align. A single stretched edge gets a wider pull towards the grid.
const TIME_STEP = 5;
const SNAP_DISTANCE = 8;
const STRETCH_SNAP_DISTANCE = 14;
const MIN_CLASS_MINUTES = 5;
// A class dragged over another one trades places with it over its middle and stands beside it over either side.
const SIDE_SHARE = 0.27;
const MIN_SIDE = 26;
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

const getRange = (start, end) => {
  const from = parseTimeToMinutes(start);
  const to = parseTimeToMinutes(end);
  return from === null || to === null ? null : { start: from, end: to < from ? to + DAY_MINUTES : to };
};

// Use the same edges as the cards, before leaving a small gap between consecutive classes.
const getAxisSpan = (axis, range) => ({
  start: getAxisTop(axis, range.start), end: getAxisTop(axis, range.end, 'end'),
});

export const getWeekGridSpan = (axis, time) => {
  const range = getRange(time?.start, time?.end);
  return range && range.end > range.start ? getAxisSpan(axis, range) : null;
};

export const getWeekGridProgress = (axis, lessons, minute) => {
  for (const { timeInfo } of lessons) {
    const range = getRange(timeInfo?.start, timeInfo?.end);
    if (!range || minute < range.start || minute >= range.end) continue;
    const { start, end } = getAxisSpan(axis, range);
    return {
      top: start, height: end - start, filled: getAxisTop(axis, minute) - start,
      elapsed: minute - range.start, duration: range.end - range.start,
    };
  }
  return null;
};

const getMedian = (values) => [...values].sort((left, right) => left - right)[Math.floor((values.length - 1) / 2)];

// The rows of the week on one time axis: a slot, a break and a class are as tall as they are long, so a class of four
// hours covers what it covers and two classes of one length look alike on every day. The scale fills the window
// between two limits: the usual slot never falls below MIN_ROW_HEIGHT and never grows past the cap.
// `classes` are the week's lessons, each with an optional `minHeight`. The cell at a time of its own, when shown,
// stays above the axis. Returns each row's place, the extra room before it (`rowGaps`) and below the last one (`tail`),
// the axis with its place in the content, the `edges` of slots and classes in minutes, and `slotEdges` in pixels.
export const getWeekGridLayout = (viewportHeight, rows, classes = [], { minHeight = 0, zoom = 100 } = {}) => {
  const onAxis = rows.filter((row) => !row.ownTime);
  const slots = onAxis.map((row) => ({
    ...(getRange(row.start, row.end) || { start: 0, end: DEFAULT_SLOT_MINUTES }),
    min: Math.max(MIN_SLOT_HEIGHT, minHeight), added: row.spare || row.pastDayEnd,
  }));
  const lessons = classes.flatMap((lesson) => {
    const range = getRange(lesson.timeInfo?.start, lesson.timeInfo?.end);
    return range && range.end > range.start ? [{ ...range, min: Math.max(MIN_CARD_HEIGHT, minHeight, lesson.minHeight || 0) }] : [];
  });
  const axisTop = DAY_HEADER_HEIGHT + GRID_GAP + (onAxis.length < rows.length ? MIN_ROW_HEIGHT + GRID_GAP : 0);
  // Slots added for a drag or for editing do not change what the usual slot is.
  const base = slots.filter((slot) => !slot.added);
  const usual = getMedian((base.length ? base : slots).map((slot) => slot.end - slot.start)) || DEFAULT_SLOT_MINUTES;
  const build = (scale) => buildTimeAxis({
    slots, classes: lessons, scale, gap: GRID_GAP, foldAfter: FOLD_AFTER, foldHeight: FOLD_HEIGHT,
  });
  const available = viewportHeight - axisTop - GRID_PADDING;
  let scale = Math.max(MIN_ROW_HEIGHT, minHeight) / usual;
  let axis = build(scale);
  if (viewportHeight && axis.height < available) {
    const cap = getRowCap(viewportHeight) / usual;
    axis = build(cap);
    if (axis.height > available) {
      let high = cap;
      for (let step = 0; step < SCALE_STEPS; step += 1) {
        const middle = (scale + high) / 2;
        if (build(middle).height > available) high = middle;
        else scale = middle;
      }
      axis = build(scale);
    }
  }
  // Zoom the fitted time scale. Minimum card heights and folded breaks still apply.
  if (zoom !== 100) axis = build(axis.scale * zoom / 100);
  let bottom = axisTop - GRID_GAP;
  const rowTops = [];
  const rowHeights = [];
  const rowGaps = [];
  const slotEdges = [];
  let slotIndex = 0;
  for (const row of rows) {
    if (row.ownTime) {
      rowTops.push(DAY_HEADER_HEIGHT + GRID_GAP);
      rowHeights.push(MIN_ROW_HEIGHT);
      rowGaps.push(0);
      continue;
    }
    const slot = slots[slotIndex];
    slotIndex += 1;
    const top = axisTop + getAxisTop(axis, slot.start);
    const height = axisTop + getAxisTop(axis, slot.end, 'end') - top;
    rowTops.push(top);
    rowHeights.push(height);
    rowGaps.push(Math.max(0, top - bottom - GRID_GAP));
    bottom = top + height;
    if (row.number != null && !row.pastDayEnd) slotEdges.push(top, bottom);
  }
  const edges = [...new Set([...slots, ...lessons].flatMap(({ start, end }) => [start, end]))].filter((edge) => edge < DAY_MINUTES);
  return { rowTops, rowHeights, rowGaps, axis, axisTop, edges, slotEdges, tail: Math.max(0, axisTop + axis.height - bottom) };
};

// How many of the spare slots fill the window once the week opens up for editing: always one, and more while there
// is room left at the largest scale.
export const getWeekGridSpareCount = (viewportHeight, rows, spareRows = [], classes = []) => {
  let count = Math.min(1, spareRows.length);
  while (count < spareRows.length) {
    const { axis, axisTop } = getWeekGridLayout(viewportHeight, [...rows, ...spareRows.slice(0, count)], classes);
    if (axisTop + axis.height + GRID_PADDING + GRID_GAP * 2 >= viewportHeight) break;
    count += 1;
  }
  return Math.max(1, count);
};

// Where the classes of one day stand: top and height on the axis, left and right as shares of the column. Classes
// that overlap share the width; one that follows another without a break leaves CELL_GAP between them.
export const getWeekGridDayPlaces = (axis, lessons) => {
  const cards = lessons.map((lesson) => getWeekGridSpan(axis, lesson.timeInfo) || { start: 0, end: 0 });
  return layoutLanes(cards).map(({ lane, span, lanes }, index) => {
    const { start, end } = cards[index];
    const followed = cards.some((other) => other.start >= end && other.start < end + CELL_GAP);
    return {
      top: start,
      height: Math.max(MIN_CARD_HEIGHT - CELL_GAP, end - start - (followed ? CELL_GAP : 0)),
      left: lane / lanes,
      right: 1 - (lane + span) / lanes,
    };
  });
};

// Times beside the grid where no row names them: the starts and ends of classes outside the slots, and how much free
// time each fold hides. A label that would cover a row's own times or another label is left out.
export const getWeekGridMarks = ({ axis, axisTop, rowTops, rowHeights }, lessons) => {
  const taken = rowTops.map((top, index) => [top, top + rowHeights[index]]);
  const folds = axis.folds.map((fold) => ({ ...fold, top: axisTop + fold.top, minutes: fold.end - fold.start }));
  taken.push(...folds.map((fold) => [fold.top, fold.top + fold.height]));
  const times = [];
  const add = (minute, edge, top) => {
    if (taken.some(([from, to]) => top < to && top + MARK_HEIGHT > from)) return;
    taken.push([top, top + MARK_HEIGHT]);
    times.push({ minute: minute % DAY_MINUTES, edge, top });
  };
  const ranges = lessons.map((lesson) => getRange(lesson.timeInfo?.start, lesson.timeInfo?.end)).filter(Boolean);
  ranges.forEach(({ start }) => add(start, 'start', axisTop + getAxisTop(axis, start)));
  ranges.forEach(({ end }) => add(end, 'end', axisTop + getAxisTop(axis, end, 'end') - MARK_HEIGHT));
  return { times, folds };
};

// Keep the two times inside the band, or just outside if a label is in the way.
// When neither fits, cover the entire conflicting label so no stray digits remain.
export const getWeekGridGuide = ({ axis, axisTop, rowTops, rowHeights }, marks, start, end) => {
  const slot = rowTops.indexOf(start);
  if (slot >= 0 && rowHeights[slot] < LOW_ROW_HEIGHT && start + rowHeights[slot] === end) {
    return { tops: [], covered: [] };
  }
  const labels = marks.times.map(({ top }) => ({ top, time: true }));
  for (const fold of marks.folds) labels.push({ top: fold.top + (fold.height - MARK_HEIGHT) / 2 });
  rowTops.forEach((top, index) => {
    const height = rowHeights[index];
    if (height < LOW_ROW_HEIGHT) labels.push({ top, height });
    else labels.push({ top, time: true }, { top: top + height - MARK_HEIGHT, time: true },
      { top: top + (height - MARK_HEIGHT) / 2 });
  });
  const overlaps = (label, top) => !(label.time && top === label.top)
    && top < label.top + (label.height || MARK_HEIGHT) && top + MARK_HEIGHT > label.top;
  const isFree = (top) => top >= axisTop && top + MARK_HEIGHT <= axisTop + axis.height
    && !labels.some((label) => overlaps(label, top));
  const pick = (inside, outside) => (isFree(inside) || !isFree(outside) ? inside : outside);
  const tops = [pick(start, start - MARK_HEIGHT), pick(end - MARK_HEIGHT, end)];
  const covered = labels.filter((label) => tops.some((top) => overlaps(label, top)));
  return { tops, covered };
};

const snapMinute = (minute, edges, duration, reach) => {
  'worklet';
  let snapped = Math.round(minute / TIME_STEP) * TIME_STEP;
  let nearest = reach;
  for (let index = 0; index < edges.length; index += 1) {
    for (const candidate of [edges[index], edges[index] - duration]) {
      const distance = Math.abs(candidate - minute);
      if (distance < nearest) {
        nearest = distance;
        snapped = candidate;
      }
    }
  }
  return snapped;
};

// A dragged class can align either end with a nearby edge. The class stays within its day.
export const snapWeekGridStart = (axis, edges, top, duration) => {
  'worklet';
  const snapped = snapMinute(getAxisMinute(axis, top), edges, duration, SNAP_DISTANCE / axis.scale);
  return Math.max(0, Math.min(DAY_MINUTES - 1 - duration, snapped));
};

// Hold the edge close to a slot, then let it catch up without skipping nearby five-minute marks.
// Limit the pull to half the interval so even the middle of a short break is reachable.
const pullToSlot = (slotEdges, y) => {
  'worklet';
  let index = 0;
  while (index < slotEdges.length && slotEdges[index] < y) index += 1;
  const before = slotEdges[index - 1] ?? -Infinity;
  const after = slotEdges[index] ?? Infinity;
  const edge = y - before < after - y ? before : after;
  const reach = Math.min(STRETCH_SNAP_DISTANCE * 2, (after - before) / 2);
  const distance = Math.abs(y - edge);
  if (distance >= reach) return y;
  if (distance <= reach / 2) return edge;
  return y + Math.sign(edge - y) * (reach - distance);
};

export const snapWeekGridEdge = ({ axis, axisTop, edges, slotEdges }, y, fixed, side, preciseFrom = null) => {
  'worklet';
  let minute;
  if (preciseFrom == null) {
    const raw = getAxisMinute(axis, pullToSlot(slotEdges, y) - axisTop);
    minute = snapMinute(raw, edges, 0, TIME_STEP / 2);
  } else {
    // On a dense grid a pixel can span several minutes. From where Alt was pressed, allow at most one per pixel.
    const raw = getAxisMinute(axis, y - axisTop);
    const from = getAxisMinute(axis, preciseFrom - axisTop);
    const distance = Math.abs(y - preciseFrom);
    minute = Math.round(Math.max(from - distance, Math.min(from + distance, raw)));
  }
  const bounded = side === 'start' ? Math.min(minute, fixed - MIN_CLASS_MINUTES) : Math.max(minute, fixed + MIN_CLASS_MINUTES);
  return Math.max(0, Math.min(DAY_MINUTES - 1, bounded));
};

export const getWeekGridDayWidth = (gridWidth, dayCount) => (
  dayCount ? (gridWidth - GRID_PADDING * 2 - TIME_COLUMN_WIDTH - GRID_GAP * dayCount) / dayCount : 0
);

// Cells in content coordinates, the grid's scroll offset not applied. `rowGaps` is the extra room before each row,
// `tail` the room below the last one.
export const getWeekGridGeometry = (width, rowHeights, dayCount, rowGaps = [], tail = 0) => {
  const dayWidth = getWeekGridDayWidth(width, dayCount);
  const columns = Array.from({ length: dayCount }, (_, column) => (
    GRID_PADDING + TIME_COLUMN_WIDTH + GRID_GAP + column * (dayWidth + GRID_GAP)
  ));
  const rowTops = [];
  let top = DAY_HEADER_HEIGHT + GRID_GAP;
  rowHeights.forEach((height, index) => {
    top += rowGaps[index] || 0;
    rowTops.push(top);
    top += height + GRID_GAP;
  });
  return { dayWidth, columns, rowTops, rowHeights: [...rowHeights], contentHeight: top - GRID_GAP + tail + GRID_PADDING };
};

// A cell, or the class drawn from it: `place` holds the class's top from the row, its height (none fills the row) and
// the shares of the column left free beside it.
export const getWeekGridCardRect = (geometry, rowIndex, column, place) => {
  'worklet';
  const { left = 0, right = 0, top = 0, height = null } = place || {};
  const before = left > 0 ? CELL_GAP / 2 : 0;
  const after = right > 0 ? CELL_GAP / 2 : 0;
  return {
    x: geometry.columns[column] + left * geometry.dayWidth + before,
    y: geometry.rowTops[rowIndex] + top,
    width: geometry.dayWidth * (1 - left - right) - before - after,
    height: height === null ? geometry.rowHeights[rowIndex] : height,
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
  const last = geometry.rowTops.length - 1;
  for (let index = 0; index <= last; index += 1) {
    const end = index < last ? geometry.rowTops[index + 1] : geometry.rowTops[last] + geometry.rowHeights[last] + GRID_GAP;
    if (y >= geometry.rowTops[index] && y < end) rowIndex = index;
  }
  return column < 0 || rowIndex < 0 ? null : { rowIndex, column };
};

// The class card at a point and the part of it that is pointed at: 'before' and 'after' are its sides, 'over' its middle.
// `cards` are a column's { index, start, top, height, left, right } in content coordinates.
export const findWeekGridCard = (geometry, cards, column, x, y) => {
  'worklet';
  for (let position = 0; position < cards.length; position += 1) {
    const card = cards[position];
    const width = geometry.dayWidth * (1 - card.left - card.right);
    const from = x - geometry.columns[column] - card.left * geometry.dayWidth;
    if (y >= card.top && y <= card.top + card.height && from >= 0 && from <= width) {
      const side = Math.min(width / 3, Math.max(MIN_SIDE, width * SIDE_SHARE));
      return { card, zone: from < side ? 'before' : from > width - side ? 'after' : 'over' };
    }
  }
  return null;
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
