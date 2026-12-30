// Keep HH:mm in schedules, picker callbacks and notification data. Convert only for display.
export function resolve24Hour(preference, systemClock) {
  if (typeof preference === 'boolean') return preference;
  if (typeof systemClock === 'boolean') return systemClock;
  const { hour12, hourCycle } = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions();
  return typeof hour12 === 'boolean' ? !hour12 : hourCycle !== 'h11' && hourCycle !== 'h12';
}

function createTimeFormat(is24Hour) {
  const input = (value) => {
    if (is24Hour || !value) return value;
    const hour = Number(value.slice(0, 2)) % 12 || 12;
    return String(hour).padStart(2, '0') + value.slice(2);
  };

  const fromInput = (value, pm) => {
    if (is24Hour || !value) return value;
    const hour = Number(value.slice(0, 2));
    if (hour < 1 || hour > 12) return null;
    return String(hour % 12 + (pm ? 12 : 0)).padStart(2, '0') + value.slice(2);
  };

  const time = (value) => {
    if (typeof value !== 'string') return '';
    if (is24Hour || !value) return value;
    const hour = Number(value.slice(0, 2));
    return `${hour % 12 || 12}${value.slice(2)} ${hour < 12 ? 'AM' : 'PM'}`;
  };

  return {
    is24Hour,
    input,
    fromInput,
    time,
    range: (start, end, separator = ' – ') => [time(start), time(end)].filter(Boolean).join(separator),
    dateTime: (timestamp, locale) => new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium', timeStyle: 'short', hourCycle: is24Hour ? 'h23' : 'h12',
    }).format(timestamp),
  };
}

const clock24 = createTimeFormat(true);
const clock12 = createTimeFormat(false);

export const getTimeFormat = (is24Hour = true) => is24Hour ? clock24 : clock12;
