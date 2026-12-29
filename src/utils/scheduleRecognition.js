import { isClassLink } from '../../functions/src/scheduleRecognition/contract.cjs';
import { recognizedSubjectStyles, subjectKey } from './recognizedSubjectStyle';
import { generateId } from './idGenerator';
import {
  addMinutes, buildScheduleSlots, formatLocalDateKey, parseTimeToMinutes, getLastMondayDate, getScheduleWeekNumbers,
  MAX_LESSON_SLOTS, MAX_SCHEDULE_WEEKS, parseScheduleCycleStart,
} from './scheduleTime';
import { getLessonRange, rangesOverlap } from './lessonRecurrence';
import { sanitizeImportedSchedule } from './scheduleValidation';

export const recognitionGroups = draft => [...new Set(draft.lessons.map(item => item.group).filter(Boolean))];
export const hasValidRecognitionWeeks = (row, repeat) => row.weeks.length > 0
  && row.weeks.every(week => Number.isInteger(week) && week >= 1 && week <= repeat);
const inGroup = (row, group) => !row.group || row.group === group;

function inferRecognitionSlots(lessons) {
  const byStart = new Map();
  const days = new Map();
  for (const { start, end, day, weeks, group } of lessons) {
    if (!day || parseTimeToMinutes(start) === null || (end && timeIssue({ start, end }))) continue;
    if (!byStart.has(start)) byStart.set(start, { ends: new Set(), weekdays: new Set() });
    const period = byStart.get(start);
    period.weekdays.add(day);
    if (end) period.ends.add(end);
    for (const week of weeks) {
      const key = day + '-' + week + '-' + (group || '');
      if (!days.has(key)) days.set(key, new Set());
      days.get(key).add(start);
    }
  }
  // Combine starts seen together, or repeated across weekdays. An isolated appointment
  // shouldn't shorten the possible class length on another day.
  const sequences = [...days.values()].filter(starts => starts.size > 1);
  const repeated = [...byStart.keys()].filter(start => byStart.get(start).weekdays.size > 1);
  if (repeated.length > 1) sequences.push(new Set(repeated));
  const starts = new Set(sequences.flatMap(sequence => [...sequence]));
  if (starts.size > MAX_LESSON_SLOTS) return [];
  const slots = [];
  for (const start of [...starts].sort()) {
    const { ends } = byStart.get(start);
    if (ends.size > 1) continue;
    const previous = slots.at(-1);
    if (previous?.end) {
      const gap = parseTimeToMinutes(start) - parseTimeToMinutes(previous.end);
      if (gap < 0 || gap > 600) continue;
    } else if (previous && !sequences.some(sequence => sequence.has(previous.start) && sequence.has(start))) {
      continue;
    }
    slots.push({ number: slots.length + 1, start, end: [...ends][0] || null });
  }
  return slots.length > 1 ? slots : [];
}

function sharedRecognitionSlots(lessons, groups) {
  if (groups.length < 2) return inferRecognitionSlots(lessons);
  const forGroup = group => inferRecognitionSlots(lessons.filter(row => inGroup(row, group)));
  const slots = forGroup(groups[0]);
  if (!slots.length) return [];
  for (const group of groups.slice(1)) {
    const other = forGroup(group);
    if (other.length !== slots.length || other.some((slot, index) =>
      slot.start !== slots[index].start || slot.end !== slots[index].end)) return [];
  }
  return slots;
}

function numberedSlots(result, count) {
  return Array.from({ length: count }, (_, index) => {
    const number = index + 1;
    const printed = result.slots.find(item => item.number === number);
    const rows = result.lessons.filter(row => row.slot === number);
    const starts = new Set(rows.map(row => row.start).filter(Boolean));
    const start = printed?.start ?? (starts.size === 1 ? [...starts][0] : null);
    const ends = new Set(result.lessons.filter(row => row.slot === number
      ? !row.start || row.start === start : !row.slot && start && row.start === start).map(row => row.end).filter(Boolean));
    const end = printed?.end ?? (ends.size === 1 ? [...ends][0] : null);
    return { number, start, end };
  });
}

function matchRecognitionSlot(row, slots) {
  const slot = row.slot ? slots[row.slot - 1] : row.start && slots.find(item => item.start === row.start);
  if (!slot || (row.start && row.start !== slot.start) || (row.end && row.end !== slot.end)) return row;
  return { ...row, slot: slot.number, start: null, end: null };
}

export function createRecognitionDraft(result, defaultName) {
  const count = Math.max(0, ...result.slots.map(item => item.number), ...result.lessons.map(item => item.slot || 0));
  if (count > MAX_LESSON_SLOTS) throw new Error('invalid');
  const groups = recognitionGroups(result);
  const anchor = parseScheduleCycleStart(result.firstMonday);
  const repeat = result.repeat ?? Math.max(1, ...result.lessons.flatMap(row => row.weeks));
  const lessons = result.lessons.map(row => ({
    ...row, weeks: repeat === 1 && !row.weeks.length ? [1] : [...new Set(row.weeks)], key: generateId(),
  }));
  const slots = count ? numberedSlots(result, count) : sharedRecognitionSlots(lessons, groups);
  return {
    name: result.name?.trim() || defaultName, repeat,
    starting_week: anchor?.getDay() === 1 ? formatLocalDateKey(anchor) : null,
    dated: result.dated === true,
    printedClassCount: groups.length ? null : result.printedClassCount,
    missingCells: result.missingCells || [],
    unmatchedLinks: result.unmatchedLinks === true,
    partial: result.status === 'partial', confirmCycle: repeat > 1 && !result.repeat,
    styleSeed: Math.floor(Math.random() * 0x100000000),
    group: groups.length === 1 ? groups[0] : null,
    slots, lessons: lessons.map(row => matchRecognitionSlot(row, slots)),
  };
}

export function missingRecognitionCells(draft) {
  return (draft.missingCells || []).flatMap(cell => {
    const weeks = cell.weeks.filter(week => week <= draft.repeat && !draft.lessons.some(row =>
      row.day === cell.day && row.slot === cell.slot && row.weeks.includes(week)));
    return weeks.length ? [{ ...cell, weeks }] : [];
  });
}

// A focused read can only fill blanks in the selected class. Keep its identity,
// week selection and shared slot times, even if the cropped photo lacks headers.
export function recognitionSuggestion(current, rows) {
  const matches = rows.filter(item => item.subject && (!current.subject || subjectKey(item.subject) === subjectKey(current.subject))
    && (!item.day || !current.day || item.day === current.day)
    && (!item.slot || !current.slot || item.slot === current.slot)
    && (!item.start || !current.start || item.start === current.start));
  if (matches.length !== 1) return null;
  const item = matches[0];
  const fields = ['subject', 'teacher', 'room', 'building', 'type', 'link', 'day'];
  if (!current.slot && !item.slot) fields.push('start', 'end');
  const patch = {};
  for (const key of fields) if (!current[key] && item[key]) patch[key] = item[key];
  return Object.keys(patch).length ? patch : null;
}

const lacksEnd = item => !item.slot && !item.end && parseTimeToMinutes(item.start) !== null;
const validDuration = minutes => Number.isInteger(minutes) && minutes >= 1 && minutes <= 600;

export function recognitionDurationIssue(draft, minutes) {
  if (!validDuration(minutes)) return 'duration_limit';
  const rows = draft.lessons.filter(row => inGroup(row, draft.group));
  const timing = row => row.slot ? draft.slots[row.slot - 1] : row;
  for (const [index, slot] of draft.slots.entries()) {
    if (!lacksEnd(slot)) continue;
    const start = parseTimeToMinutes(slot.start);
    const next = parseTimeToMinutes(draft.slots[index + 1]?.start);
    if (next !== null && next <= start) return 'slot_order';
    if (start + minutes >= 1440) return 'duration_midnight';
    if (next !== null && start + minutes > next) return 'duration_invalid';
  }
  for (const row of rows) {
    const item = timing(row);
    if (!item || !lacksEnd(item)) continue;
    const start = parseTimeToMinutes(item.start);
    const end = start + minutes;
    if (end >= 1440) return 'duration_midnight';
    if (!row.day) continue;
    for (const other of rows) {
      if (other.day !== row.day || !row.weeks.some(week => other.weeks.includes(week))) continue;
      const next = parseTimeToMinutes(timing(other)?.start);
      if (next !== null && next > start && next < end) return 'duration_invalid';
    }
  }
}

export function completeRecognitionTimes(draft, minutes) {
  if (recognitionDurationIssue(draft, minutes)) return null;
  const fill = item => lacksEnd(item) ? { ...item, end: addMinutes(item.start, minutes) } : item;
  const slots = draft.slots.map(fill);
  const lessons = draft.lessons.map(row => inGroup(row, draft.group) ? fill(row) : row);
  return { ...draft, slots, lessons };
}

export function mondayForCycleWeek(week, today = new Date()) {
  const monday = getLastMondayDate(today);
  monday.setDate(monday.getDate() - (week - 1) * 7);
  return formatLocalDateKey(monday);
}

function timeIssue(item) {
  if (!item.start) return item.end ? 'missing_start' : 'missing_time';
  const start = parseTimeToMinutes(item.start);
  if (start === null) return 'start_format';
  if (!item.end) return 'missing_ends';
  const end = parseTimeToMinutes(item.end);
  if (end === null) return 'end_format';
  if (end <= start) return 'time_order';
  if (!validDuration(end - start)) return 'duration_limit';
}

export function inspectRecognition(draft) {
  const repeat = Number(draft.repeat);
  const issues = new Map();
  const groups = recognitionGroups(draft);
  if (groups.length && !groups.includes(draft.group)) issues.set('group', 'choose_group');
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > MAX_SCHEDULE_WEEKS || draft.confirmCycle) {
    issues.set('repeat', 'check_repeat');
  }
  if (repeat > 1 && parseScheduleCycleStart(draft.starting_week)?.getDay() !== 1) {
    issues.set('cycle', 'choose_cycle_start');
  }
  if (!draft.name.trim()) issues.set('name', 'missing_name');

  const slots = draft.slots.map((item, index) => {
    const problem = timeIssue(item);
    if (!problem) return getLessonRange(item);
    issues.set('slot' + index, problem);
    return null;
  });
  slots.forEach((slot, index) => {
    const prev = slots[index - 1];
    if (!slot || !prev) return;
    const gap = slot.startMinutes - prev.endMinutes;
    if (gap < 0) issues.set('slot' + index, 'slot_overlap');
    else if (gap > 600) issues.set('slot' + index, 'break_limit');
  });
  const rows = draft.lessons.filter(row => inGroup(row, draft.group));
  if (!rows.length) issues.set('empty', 'empty');
  const days = new Map();
  const entries = [];
  for (const row of rows) {
    if (!row.subject?.trim()) issues.set(row.key, 'missing_subject');
    else if (!Number.isInteger(row.day) || row.day < 1 || row.day > 7) issues.set(row.key, 'missing_day');
    else if (!hasValidRecognitionWeeks(row, repeat)) issues.set(row.key, 'missing_weeks');
    if (issues.has(row.key)) continue;
    if (row.link && !isClassLink(row.link)) issues.set(row.key, 'invalid_link');
    else if (row.uncertain) issues.set(row.key, 'uncertain');
    const problem = row.slot ? null : timeIssue(row);
    if (problem) {
      issues.set(row.key, problem);
      continue;
    }
    const range = row.slot ? slots[row.slot - 1] : getLessonRange(row);
    if (!range) {
      if (!issues.has('slot' + (row.slot - 1))) issues.set(row.key, 'missing_time');
      continue;
    }
    if (row.slot && ((row.start && row.start !== range.start) || (row.end && row.end !== range.end))) {
      issues.set(row.key, 'slot_conflict');
      continue;
    }
    for (const week of row.weeks) {
      const key = row.day + '-' + week;
      const day = days.get(key) || [];
      for (const other of day) {
        // Overlapping slots are fixed once in the timing editor.
        if (row.slot && other.row.slot && row.slot !== other.row.slot) continue;
        if (rangesOverlap(range, other.range)) {
          issues.set(other.row.key, 'overlap');
          issues.set(row.key, 'overlap');
        }
      }
      day.push({ row, range });
      days.set(key, day);
    }
    entries.push({ row, range });
  }
  const needsDuration = draft.slots.some(lacksEnd) || rows.some(lacksEnd);
  const classCount = rows.reduce((sum, row) => sum + Math.max(1, row.weeks.length), 0);
  const countMismatch = !!draft.printedClassCount && draft.printedClassCount !== classCount
    && !issues.has('repeat') && rows.every(row => hasValidRecognitionWeeks(row, repeat));
  return { issues, entries, rows, slots, needsDuration, classCount, countMismatch };
}

export function canPreviewRecognition(draft) {
  const { issues, countMismatch } = inspectRecognition(draft);
  return !issues.size && !countMismatch && !draft.unmatchedLinks && !missingRecognitionCells(draft).length;
}

export function groupRecognizedSubjects(rows, slots, issues) {
  const subjects = new Map();
  for (const row of rows) {
    const name = subjectKey(row.subject);
    // Unreadable subjects may be unrelated. Keep them independently editable.
    const key = name ? 'subject:' + name : 'row:' + row.key;
    if (!subjects.has(key)) {
      subjects.set(key, { key, name: row.subject?.trim(), rows: [], count: 0, problems: [] });
    }
    const subject = subjects.get(key);
    subject.rows.push(row);
    subject.count += Math.max(1, row.weeks.length);
    const problem = issues.get(row.key);
    if (problem && problem !== 'missing_ends') subject.problems.push(problem);
  }
  const start = row => (row.slot ? slots[row.slot - 1]?.start : row.start) || '99:99';
  for (const subject of subjects.values()) {
    const teachers = new Set(subject.rows.map(row => row.teacher?.trim() || ''));
    subject.teacher = teachers.size === 1 ? [...teachers][0] : null;
    subject.rows.sort((a, b) => (a.day || 8) - (b.day || 8)
      || start(a).localeCompare(start(b)) || (a.slot || 0) - (b.slot || 0));
  }
  return [...subjects.values()];
}

export function recognitionSlotTiming(periods) {
  const slotDurations = periods.map(item => item.endMinutes - item.startMinutes);
  const breaks = periods.slice(1).map((item, index) => item.startMinutes - periods[index].endMinutes);
  return { start_time: periods[0].start, duration: slotDurations[0], breaks, slotDurations };
}

export function buildRecognizedSchedule(draft) {
  const { issues, entries, slots, rows } = inspectRecognition(draft);
  if (issues.size) throw new Error('incomplete');
  entries.sort((a, b) => a.range.startMinutes - b.range.startMinutes);
  const periods = slots.length ? slots : [entries[0].range];
  const timing = recognitionSlotTiming(periods);
  if (buildScheduleSlots(timing.start_time, timing.duration, timing.breaks, timing.slotDurations).length !== periods.length) {
    throw new Error('slot_time');
  }
  const styles = recognizedSubjectStyles(draft, rows);
  const subjects = new Map();
  const gradients = [];
  const links = new Map();
  const teachers = new Map();
  const repeat = Number(draft.repeat);
  const weeks = getScheduleWeekNumbers(repeat);
  const schedule = Array.from({ length: 7 }, () => Object.fromEntries(weeks.map(week => ['week' + week, []])));
  for (const { row } of entries) {
    const key = subjectKey(row.subject);
    if (!subjects.has(key)) {
      const { icon, gradient } = styles.get(key);
      const colorGradient = generateId();
      gradients.push({ ...gradient, id: colorGradient });
      subjects.set(key, {
        id: generateId(), name: row.subject.trim(), icon,
        typeColor: 'gradient', colorGradient, color: gradient.colors[0].color,
      });
    }
    const teacher = row.teacher?.trim();
    if (teacher && !teachers.has(teacher)) teachers.set(teacher, { id: generateId(), name: teacher });
    if (row.link && !links.has(row.link)) {
      links.set(row.link, { id: generateId(), name: new URL(row.link).hostname, url: row.link });
    }
    const lesson = {
      subjectId: subjects.get(key).id, room: row.room, building: row.building, type: row.type,
      ...(teacher && { teachers: [teachers.get(teacher).id] }),
      ...(row.link && { links: [links.get(row.link).id] }),
      ...(row.slot ? { timeMode: 'slot', slotNumber: row.slot }
        : { timeMode: 'custom', startTime: row.start, endTime: row.end }),
      recurrence: { id: generateId(), mode: row.weeks.length === repeat ? 'all' : 'selected', weeks: row.weeks },
    };
    for (const week of row.weeks) schedule[row.day - 1]['week' + week].push({ ...lesson });
  }
  const imported = sanitizeImportedSchedule({
    name: draft.name, repeat, starting_week: draft.starting_week || mondayForCycleWeek(1),
    ...timing,
    schedule, gradients, links: [...links.values()], subjects: [...subjects.values()], teachers: [...teachers.values()],
  });
  // Import cleanup may truncate an oversized day. Never accept a partial copy silently.
  if (imported.gradients.length !== gradients.length || imported.links.length !== links.size
    || schedule.some((day, index) => Object.keys(day).some(key => day[key].length !== imported.schedule[index][key]?.length))) {
    throw new Error('size');
  }
  return imported;
}
