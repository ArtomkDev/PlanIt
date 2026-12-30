import { createCalendarFile } from './calendarFile';

export function weeklyPlanCalendar(blocks, entries, fallbackTitle, now = Date.now()) {
  const events = blocks.flatMap(({ key, start, end, done }) => {
    const task = entries.get(key)?.task;
    return !task || done || end <= now ? [] : [{ uid: `planit-${start}`, start, end, title: task.text || fallbackTitle }];
  });
  return events.length ? createCalendarFile('Weekly Planner', events, now) : null;
}
