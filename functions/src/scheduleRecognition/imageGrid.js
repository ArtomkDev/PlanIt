// Some university timetables merge the day and date vertically and place the
// lecturer in the last row of a group. Find the rules before reading any text.
function boundaries(size, isRule) {
  const result = [];
  for (let pos = 0; pos < size; pos++) {
    if (!isRule(pos)) continue;
    const start = pos;
    while (pos + 1 < size && isRule(pos + 1)) pos++;
    result.push({ start, end: pos, center: Math.round((start + pos) / 2) });
  }
  return result;
}

export function findGrid({ width, height, data }) {
  const dark = (x, y) => data[(y * width + x) * 4 + 1] < 205;
  const vertical = boundaries(width, x => {
    let count = 0;
    for (let y = 0; y < height; y++) if (dark(x, y)) count++;
    return count > height * 0.52;
  });
  if (vertical.length < 5 || vertical.length > 16) return null;
  const columns = vertical.slice(1).map((right, index) => {
    const left = vertical[index].end + 1;
    const width = right.start - left;
    const lines = boundaries(height, y => {
      let count = 0;
      for (let x = left; x < right.start; x++) if (dark(x, y)) count++;
      return count > width * 0.88;
    });
    return { left, width, lines };
  });
  const time = columns.findIndex(({ lines }, i) => i > 0 && i + 1 < columns.length &&
    lines.length >= 6 && lines.length > columns[i - 1].lines.length * 1.5);
  if (time < 1 || time > 2 || columns[time].lines.length > 160) return null;
  const dayLines = columns[time - 1].lines;
  const periods = columns[time].lines;
  const days = [];
  for (let i = 1; i < dayLines.length; i++) {
    const top = dayLines[i - 1];
    const bottom = dayLines[i];
    const rows = periods.filter(line => line.center >= top.start - 2 && line.center <= bottom.end + 2);
    if (rows.length < 3) continue;
    const cells = rows.slice(1).map((line, j) => ({ top: rows[j], bottom: line }));
    days.push({ top, bottom, cells });
  }
  if (!days.length || days.length > 14) return null;
  return { columns, time, days };
}

// Only count rows where both a time and the last (class type) column have ink.
export function timedRows(image) {
  const grid = findGrid(image);
  if (!grid || grid.days.length < 2 || grid.days.length > 7 || grid.columns.length !== grid.time + 3) return;
  const { columns, days, time } = grid;
  const inkWidth = (column, { top, bottom }) => {
    let ink = 0;
    let left = Infinity;
    let right = -Infinity;
    for (let y = top.end + 3; y < bottom.start - 2; y++) {
      for (let x = column.left + 3; x < column.left + column.width - 3; x++) {
        if (image.data[(y * image.width + x) * 4 + 1] < 170) {
          left = Math.min(left, x);
          right = Math.max(right, x);
          ink++;
        }
      }
    }
    return ink >= Math.max(8, column.width * (bottom.start - top.end) * 0.006) ? right - left + 1 : 0;
  };
  const rowCounts = [];
  const typeWidths = [];
  for (const day of days) {
    const widths = [];
    for (const cell of day.cells) {
      const timeWidth = inkWidth(columns[time], cell);
      const typeWidth = inkWidth(columns.at(-1), cell);
      if (!!timeWidth !== !!typeWidth) return;
      if (typeWidth) widths.push(typeWidth);
    }
    if (!widths.length) return;
    rowCounts.push(widths.length);
    typeWidths.push(widths);
  }
  if (rowCounts.reduce((sum, n) => sum + n, 0) <= 150) return { rowCounts, typeWidths };
}
