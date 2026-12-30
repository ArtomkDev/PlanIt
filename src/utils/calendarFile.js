const stamp = date => (date instanceof Date ? date : new Date(date)).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const escapeText = text => text.replace(/\\/g, '\\\\').replace(/\r\n?|\n/g, '\\n').replace(/[,;]/g, '\\$&');

// iCalendar content lines wrap at 75 UTF-8 bytes, including the continuation space.
function fold(line) {
  let result = '';
  let start = 0;
  let length = 0;
  for (let index = 0; index < line.length;) {
    const code = line.codePointAt(index);
    const bytes = code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
    if (length + bytes > 75) {
      result += line.slice(start, index) + '\r\n ';
      start = index;
      length = 1;
    }
    length += bytes;
    index += bytes === 4 ? 2 : 1;
  }
  return result + line.slice(start);
}

export function createCalendarFile(product, events, now = Date.now()) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', fold(`PRODID:-//PlanIt//${product}//EN`)];
  const generated = `DTSTAMP:${stamp(now)}`;
  for (const { uid, start, end, title, location, description } of events) {
    lines.push('BEGIN:VEVENT', fold(`UID:${uid}@planit.app`), generated,
      `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`, fold(`SUMMARY:${escapeText(title)}`));
    if (location) lines.push(fold(`LOCATION:${escapeText(location)}`));
    if (description) lines.push(fold(`DESCRIPTION:${escapeText(description)}`));
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR', '');
  return lines.join('\r\n');
}
