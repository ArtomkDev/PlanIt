// Classes drawn to scale, as calendars draw them: a time axis turns minutes into pixels, and classes that overlap
// share the width in lanes. Everything here works with plain numbers, so the week grid and the day list both use it.

// Each item takes the first lane that is free when it starts, then widens over the lanes nothing else needs meanwhile.
// Items are { start, end }; the ones that start together take lanes in the order given. The result keeps their order:
// { lane, span, lanes }.
export const layoutLanes = (items) => {
  const order = items.map((_, index) => index).sort((left, right) => (
    items[left].start - items[right].start || left - right
  ));
  const result = new Array(items.length);
  let group = [];
  let laneEnds = [];
  const closeGroup = () => {
    for (const index of group) {
      const { start, end } = items[index];
      const { lane } = result[index];
      const isTaken = (candidate) => group.some((other) => (
        result[other].lane === candidate && items[other].start < end && start < items[other].end
      ));
      let span = 1;
      while (lane + span < laneEnds.length && !isTaken(lane + span)) span += 1;
      result[index] = { lane, span, lanes: laneEnds.length };
    }
    group = [];
    laneEnds = [];
  };
  for (const index of order) {
    const { start, end } = items[index];
    if (laneEnds.length && start >= Math.max(...laneEnds)) closeGroup();
    const free = laneEnds.findIndex((laneEnd) => laneEnd <= start);
    const lane = free < 0 ? laneEnds.length : free;
    laneEnds[lane] = end;
    result[index] = { lane };
    group.push(index);
  }
  closeGroup();
  return result;
};

// Builds the axis for one `scale` (pixels per minute). `slots` and `classes` are { start, end, min }: when the scale
// leaves one lower than its `min`, the axis stretches over that time only, for every day alike, so a short class stays
// readable without covering the next one. Breaks keep at least `gap`; time without slots or classes longer than
// `foldAfter` folds to `foldHeight`. Two slots without a break meet at one minute with the gap between them, so that
// minute appears twice in the result: { minutes, tops, folds, height, scale }.
export const buildTimeAxis = ({ slots, classes, scale, gap = 0, foldAfter = Infinity, foldHeight = 0 }) => {
  const ranges = [...slots, ...classes];
  const marks = [...new Set(ranges.flatMap(({ start, end }) => [start, end]))].sort((left, right) => left - right);
  const joints = new Set(slots.map((slot) => slot.end).filter((end) => slots.some((slot) => slot.start === end)));
  const segments = [];
  marks.forEach((mark, index) => {
    if (joints.has(mark)) segments.push({ start: mark, end: mark, height: gap });
    const next = marks[index + 1];
    if (next === undefined) return;
    const free = !ranges.some((range) => range.start < next && range.end > mark);
    const folded = free && next - mark > foldAfter;
    segments.push({
      start: mark, end: next, folded,
      height: folded ? foldHeight : Math.max(free ? gap : 0, (next - mark) * scale),
    });
  });
  const stretch = ({ start, end, min = 0 }) => {
    const inside = segments.filter((segment) => segment.start >= start && segment.end <= end && segment.end > segment.start);
    const height = inside.reduce((sum, segment) => sum + segment.height, 0);
    if (!inside.length || height >= min) return;
    const minutes = end - start;
    for (const segment of inside) segment.height += (min - height) * ((segment.end - segment.start) / minutes);
  };
  // Shorter ones first: the longer ones around them then need less, or nothing.
  [...ranges].sort((left, right) => (left.end - left.start) - (right.end - right.start)).forEach(stretch);

  const minutes = marks.length ? [marks[0]] : [];
  const tops = marks.length ? [0] : [];
  const folds = [];
  let top = 0;
  for (const segment of segments) {
    if (segment.folded) folds.push({ start: segment.start, end: segment.end, top: Math.round(top), height: Math.round(segment.height) });
    top += segment.height;
    minutes.push(segment.end);
    tops.push(Math.round(top));
  }
  return { minutes, tops, folds, height: Math.round(top), scale };
};

// Where a time lies on the axis. Past its ends the axis goes on at its own scale. At a minute where two slots meet
// without a break a class that ends there stops above the gap and one that starts there begins below it.
export const getAxisTop = (axis, minute, edge = 'start') => {
  'worklet';
  const { minutes, tops, scale } = axis;
  const last = minutes.length - 1;
  if (last < 0) return 0;
  if (minute < minutes[0]) return tops[0] - (minutes[0] - minute) * scale;
  if (minute > minutes[last]) return tops[last] + (minute - minutes[last]) * scale;
  if (edge === 'end') {
    for (let index = 0; index <= last; index += 1) {
      if (minutes[index] === minute) return tops[index];
      if (minutes[index] > minute) {
        const share = (minute - minutes[index - 1]) / (minutes[index] - minutes[index - 1]);
        return tops[index - 1] + share * (tops[index] - tops[index - 1]);
      }
    }
  }
  for (let index = last; index >= 0; index -= 1) {
    if (minutes[index] === minute) return tops[index];
    if (minutes[index] < minute) {
      const share = (minute - minutes[index]) / (minutes[index + 1] - minutes[index]);
      return tops[index] + share * (tops[index + 1] - tops[index]);
    }
  }
  return tops[0];
};

// The time at a point of the axis, the reverse of getAxisTop.
export const getAxisMinute = (axis, top) => {
  'worklet';
  const { minutes, tops, scale } = axis;
  const last = minutes.length - 1;
  if (last < 0) return 0;
  if (top <= tops[0]) return minutes[0] - (tops[0] - top) / scale;
  if (top >= tops[last]) return minutes[last] + (top - tops[last]) / scale;
  let index = 0;
  while (tops[index + 1] <= top) index += 1;
  return minutes[index] + ((top - tops[index]) / (tops[index + 1] - tops[index])) * (minutes[index + 1] - minutes[index]);
};
