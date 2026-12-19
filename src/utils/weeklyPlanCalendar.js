const stamp = date => new Date(date).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const escapeText = text => text.replace(/\\/g, '\\\\').replace(/\r\n?|\n/g, '\\n').replace(/[,;]/g, '\\$&');

// iCalendar content lines wrap at 75 UTF-8 bytes, including the continuation space.
function fold(line) {
  let result = '';
  let length = 0;
  for (const character of line) {
    const code = character.codePointAt(0);
    const bytes = code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
    if (length + bytes > 75) {
      result += '\r\n ';
      length = 1;
    }
    result += character;
    length += bytes;
  }
  return result;
}

export function weeklyPlanCalendar(blocks, entries, fallbackTitle, now = Date.now()) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//PlanIt//Weekly Planner//EN'];
  for (const { key, start, end, done } of blocks) {
    const task = entries.get(key)?.task;
    if (!task || done || end <= now) continue;
    lines.push('BEGIN:VEVENT', `UID:planit-${start}@planit.app`, `DTSTAMP:${stamp(now)}`,
      `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`, `SUMMARY:${escapeText(task.text || fallbackTitle)}`, 'END:VEVENT');
  }
  if (lines.length === 3) return null;
  return [...lines, 'END:VCALENDAR', ''].map(fold).join('\r\n');
}
