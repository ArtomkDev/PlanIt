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

export function createCalendarFile(product, events, now = Date.now()) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//PlanIt//${product}//EN`];
  for (const { uid, start, end, title, location, description } of events) {
    lines.push('BEGIN:VEVENT', `UID:${uid}@planit.app`, `DTSTAMP:${stamp(now)}`,
      `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`, `SUMMARY:${escapeText(title)}`,
      ...(location ? [`LOCATION:${escapeText(location)}`] : []),
      ...(description ? [`DESCRIPTION:${escapeText(description)}`] : []), 'END:VEVENT');
  }
  return [...lines, 'END:VCALENDAR', ''].map(fold).join('\r\n');
}
