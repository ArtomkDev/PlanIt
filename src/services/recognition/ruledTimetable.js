import { findGrid } from '../../../functions/src/scheduleRecognition/imageGrid.js';

async function readColumn(canvas, reader, column, cells, rotate = false, alphabet = '') {
  const height = cell => cell.bottom.start - cell.top.end - 1;
  const lineHeight = rotate ? column.width : Math.max(...cells.map(height));
  const width = rotate ? Math.max(...cells.map(height)) : column.width;
  const scale = Math.min(rotate || alphabet.startsWith('0') ? 2 : 1, 104 / lineHeight);
  const step = Math.ceil(lineHeight * scale) + 28;
  const output = new OffscreenCanvas(Math.ceil(width * scale) + 40, step * cells.length);
  if (output.width * output.height > 12000000) return null;
  const ctx = output.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, output.width, output.height);
  cells.forEach((cell, index) => {
    const top = cell.top.end + 1;
    const h = height(cell);
    const pad = 1;
    if (h <= 2 * pad || column.width <= 2 * pad) return;
    ctx.save();
    ctx.translate(output.width / 2, step * (index + 0.5));
    if (rotate) ctx.rotate(Math.PI / 2);
    ctx.scale(scale, scale);
    ctx.drawImage(canvas, column.left + pad, top + pad, column.width - 2 * pad, h - 2 * pad,
      -column.width / 2 + pad, -h / 2 + pad, column.width - 2 * pad, h - 2 * pad);
    ctx.restore();
  });
  await reader.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: alphabet });
  const { data } = await reader.recognize(output, {}, { text: true, blocks: true });
  const values = cells.map(() => '');
  for (const block of data.blocks || []) {
    for (const paragraph of block.paragraphs) {
      for (const { text, bbox } of paragraph.lines) {
        const index = Math.floor((bbox.y0 + bbox.y1) / 2 / step);
        if (index < values.length) values[index] = text.trim();
      }
    }
  }
  return values;
}

export async function readRuledTimetable(canvas, reader) {
  const grid = findGrid(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height));
  if (!grid) return null;
  const { columns, days, time } = grid;
  const cells = days.flatMap(day => day.cells);
  const times = await readColumn(canvas, reader, columns[time], cells, false, '0123456789.:–-');
  if (!times || times.filter(text => /\d{1,2}[.:]?\d{2}/.test(text)).length < cells.length / 3) return null;
  const names = await readColumn(canvas, reader, columns[time + 1], cells);
  const letters = ' АБВГҐДЕЄЖЗИІЇЙКЛМНОПРСТУФХЦЧШЩЬЮЯабвгґдеєжзиіїйклмнопрстуфхцчшщьюя-';
  const mixed = /\p{Script=Cyrillic}.*\d{3,}/u;
  if (names?.some(name => mixed.test(name))) {
    // Thin strokes in Cyrillic capitals can be read as separate digits.
    const second = await readColumn(canvas, reader, columns[time + 1], cells, false, letters + "’'.");
    names.forEach((name, i) => {
      if (mixed.test(name) && /[А-ЯІЇЄ]{3,}/u.test(second?.[i])) names[i] = second[i];
    });
  }
  const weekdays = await readColumn(canvas, reader, columns[0], days, true);
  const dates = time === 2 && await readColumn(canvas, reader, columns[1], days, true, '0123456789.');
  const types = columns[time + 2] && await readColumn(canvas, reader, columns[time + 2], cells);
  if (!names || !weekdays) return null;
  const header = columns[time].lines.filter(line => line.end < days[0].top.start).at(-1);
  const title = header && await readColumn(canvas, reader, columns[time + 1], [
    { top: header, bottom: days[0].top },
  ], false, '0123456789' + letters);
  let index = 0;
  return { title: title?.[0], days: days.map((day, i) => ({
    weekday: weekdays[i], date: dates?.[i],
    rows: day.cells.map(() => {
      const j = index++;
      return { time: times[j], name: names[j], type: types?.[j] };
    }),
  })) };
}
