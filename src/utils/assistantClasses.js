import { MAX_ATTACHMENTS_PER_ENTITY } from '../../functions/src/attachmentLimits.cjs';
import {
  isClassChange, isSubjectChange, MAX_CLASS_SHIFT_MINUTES, MAX_SUBJECT_LENGTH, MAX_SUBJECTS,
} from '../../functions/src/taskAssistantContract.cjs';
import { hasPatternDetails, isPatternCommand, mentionsMotif, patternPalette, patternWishes } from '../../functions/src/classPatternContract.cjs';
import { assistantPattern } from './assistantPatterns';
import { CLASS_PICTURES, getClassPicture } from '../config/classPictures';
import { fileReference } from './assistantFiles';
import { generateId } from './idGenerator';
import { applyLessonEdit } from './lessonRecurrence';
import { hasOneTimeDay, planOneTimeClass, setOneTimeDay } from './oneTimeClasses';
import { recognizedSubjectStyle } from './recognizedSubjectStyle';
import { moveScheduleLesson } from './scheduleLessonMove';
import { getLessonColors, getNextSubjectColor } from './scheduleColors';
import {
  addMinutes, buildLessonOccurrences, buildScheduleSlots, calculateScheduleWeek, formatLocalDateKey, getDurationMinutes,
  getLessonTimeRange, getScheduleDayIndex, getScheduleDayLessons, getScheduleWeekNumbers, normalizeScheduleDate, parseTimeToMinutes,
} from './scheduleTime';
import { createLessonRefFromOccurrence } from './taskLessonLinking';
import { getTaskDraftDate, hasOnlyDateAndTime } from './taskDraftDate';
import { createDraftSubjectMatcher } from './taskSubjectMatching';

export { isClassChange, isPatternCommand, isSubjectChange };

export function needsPatternDetails(text) {
  if (!isPatternCommand(text)) return false;
  return !hasPatternDetails(text)
    || /(?:для (?:таких|цих)(?: от| вот)? (?:занять|предметів)|for these (?:classes|subjects))\s*(?:$|[ву] |in )/iu.test(text);
}

export function needsStyleChoice(text) {
  if (needsPatternDetails(text)) return true;
  const request = text.toLowerCase().replace(/[,.!?…]+/g, ' ')
    .replace(/(?:^|\s)(?:будь\s+ласка|пожалуйста|please)(?=\s|$)/gu, ' ').trim().replace(/\s+/g, ' ')
    .replace(/^(?:можеш|можете|можешь|can you|could you) /u, '');
  return /^(?:прикрась|прикрасити|укрась|украсити|украсить|оформи|оформити|розфарбуй)(?: мені)? (?:(?:мій|мой|цей|весь) )?(?:розклад|расписание|заняття|предмети|картки)(?: занять)?$/u.test(request)
    || /^(?:decorate|style|beautify|prettify) (?:(?:my|the|this) )?(?:schedule|timetable|classes|subjects|class cards)$/.test(request)
    || /^make (?:(?:my|the|this) )?(?:schedule|timetable) (?:look )?(?:better|nice|pretty|beautiful)$/.test(request)
    || /^зроби (?:мій )?розклад (?:гарним|красивим|гарнішим|красивішим)$/u.test(request);
}

const classTimes = text => text.match(/\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g)?.map(item => item.padStart(5, '0')) || [];

const spokenRange = /(?:^|\s)(?:з|із|від|с|со|from)\s+(\d{1,2}(?::\d{2})?)\s+(?:до|по|to|until)\s+(\d{1,2}(?::\d{2})?)(?=$|[\s,.!])/iu;
const clockRange = /(?:^|\s)(\d{1,2}:\d{2})\s*[-–—]\s*(\d{1,2}:\d{2})(?=$|[\s,.!])/u;
const trimReply = value => value.replace(/(?:^|[\s,.!])(?:говорю|кажу|будь ласка|пожалуйста|please)[\s,.!]*$/iu, '')
  .replace(/[\s,.!]+$/u, '').trim();

function readClassRange(text) {
  const match = spokenRange.exec(text) || clockRange.exec(text);
  if (!match) return null;
  const before = text.slice(0, match.index);
  const after = trimReply(text.slice(match.index + match[0].length));
  const rest = (before + ' ' + after).trim();
  const withoutRoom = rest.replace(/(?:room|аудитор[іи]я|каб[іи]нет)\s+№?[\p{L}\d-]+/iu, '');
  if (/\d/u.test(withoutRoom) || /(?:^|[^\p{L}])(?:не|ні|нет|no|not|don['’]?t|never)(?!\p{L})/iu.test(rest)) return null;
  if (/(?:^|\s)(?:afternoon|evening|night|вечером|[ву]вечері|пообіді|вдень|дн[её]м)(?!\p{L})/iu.test(before)
    || /(?:^|\s)(?:slots?|pages?|chapters?|periods?|dates?|комірк\p{L}*|пар[иы]|сторін\p{L}*|страниц\p{L}*|числ\p{L}*|стр|стор)(?!\p{L})/iu.test(before)) return null;
  if (!hasOnlyDateAndTime(after) && !/^[,.]\s*(?:teacher|room|викладач|преподаватель|аудитор[іи]я|каб[іи]нет)\s/iu.test(after)) return null;
  const [start, end] = match.slice(1).map(time => time.includes(':') ? time.padStart(5, '0') : time.padStart(2, '0') + ':00');
  if (parseTimeToMinutes(start) === null || parseTimeToMinutes(end) === null || end <= start) return null;
  return { range: { start, end }, rest };
}

export function classTimeRange(text) {
  return readClassRange(text)?.range ?? null;
}

export function classDraftClarification(text, today) {
  const time = /^(?:(?:at|о|об|в)\s+)?((?:[01]?\d|2[0-3]):[0-5]\d)$/iu.exec(trimReply(text));
  if (time) return { start: time[1].padStart(5, '0') };
  const { range, rest = trimReply(text) } = readClassRange(text) ?? {};
  if (!rest) return range ?? null;
  if (!hasOnlyDateAndTime(rest) || /[:?]/u.test(rest)) return null;
  // A date that stands without the numbers can leave an unresolved time, as in "tomorrow at 5".
  if (/\d/u.test(rest) && getTaskDraftDate(rest.replace(/\d+/gu, ''), today)) return null;
  const date = getTaskDraftDate(rest, today);
  return date ? { ...range, date } : null;
}

function demoClass(text, today, schedule, aliases) {
  const fromNow = /^(?:відтепер|from now on),?\s+/iu.test(text);
  const verb = /^(?:please\s+)?(add|schedule|додай|добав|додати|постав|change|move|shift|reschedule|зміни|поміняй|перенеси|зсунь|посунь|пересунь)\s+/iu.exec(text);
  const moved = /(?:переноситься|перенесли|перенесено|moved|rescheduled)\s/iu.test(text);
  if ((!verb && !moved && !fromNow) || /(?:^|\s)(?:task|homework|завдання|домашн\p{L}*|дз)(?=\s|$)/iu.test(text)) return null;
  const add = /^(?:add|schedule|додай|добав|додати|постав)$/iu.test(verb?.[1]);
  const times = classTimes(text);
  const regular = (fromNow || /(?:^|\s)(?:щотижня|кожного тижня|назавжди|weekly|every week|permanently)(?=\s|[.!?]?$)/iu.test(text))
    && !/(?:^|\s)(?:не|not|тільки|лише|only)\s/iu.test(text);
  const scope = regular ? 'regular' : 'once';
  if (!add && times.length <= 1) {
    const shift = /(?:^|\s)(\d{1,3})\s*(?:minutes?|mins?|хв(?:илин[иу]?)?)\.?\s+(earlier|later|раніше|пізніше)(?!\p{L})/iu.exec(text);
    const room = /\s(?:to|into|на|в|у)\s+(?:room|аудиторію|ауд\.?|кабінет|каб\.?)\s+№?\s*([\p{L}-]*\d+[\p{L}\d-]*)(?=\s|[.!?]?$)/iu.exec(text)
      || (/(?:^|\s)(?:room|аудиторі[юяї]|ауд\.?|кабінет[уі]?|каб\.?)\s/iu.test(text)
        && /\s(?:to|на)\s+№?\s*([\p{L}-]*\d+[\p{L}\d-]*)[.!?]?$/iu.exec(text));
    if (shift || room) {
      const source = { text, scope, date: getTaskDraftDate(text, today) ?? null, previousStart: times[0] ?? null };
      if (shift) {
        const sign = /^(?:earlier|раніше)$/iu.test(shift[2]) ? -1 : 1;
        const minutes = sign * Number(shift[1]);
        return { ...source, operation: 'shiftClass', shiftMinutes: minutes && Math.abs(minutes) <= MAX_CLASS_SHIFT_MINUTES ? minutes : '' };
      }
      return { ...source, operation: 'changeRoom', room: room[1].length <= 80 ? room[1] : '' };
    }
  }
  const explicit = /(?:^|\s)(?:class|lecture|пара|пару|заняття|пари|час|лекцію|семінар|time)(?=\s|$)/iu.test(text);
  if (!explicit && (/[«“"]|(?:^|\s)(?:report|exercise|essay|chapter|звіт|вправ\p{L}*|розділ|есе)(?!\p{L})/iu.test(text)
    || createScheduleSubjectMatcher(schedule, aliases)({ text }).length !== 1)) return null;
  if (!add) {
    const parts = text.split(/\s+(?:на|to)\s+/iu);
    const fromDate = getTaskDraftDate(parts[0], today);
    const destination = parts.at(-1);
    const date = getTaskDraftDate(destination, today);
    if (parts.length > 1 && fromDate && date && fromDate !== date) {
      const [start = null, end = null] = classTimes(destination);
      return { operation: 'moveClass', text, scope, fromDate, date, start, end, previousStart: classTimes(parts[0])[0] ?? null };
    }
  }
  if (!explicit && (!times.length || !getTaskDraftDate(text, today))) return null;
  const oldTime = !add && /(?:^|\s)(?:from|з)\s+\d{1,2}:[0-5]\d\s+(?:to|на)\s/iu.test(text);
  const previousStart = oldTime ? times.shift() : null;
  return {
    operation: add ? 'addClass' : 'changeTime', text, scope, date: getTaskDraftDate(text, today) ?? null,
    start: times[0] || null, end: times[1] || null, previousStart,
    room: add ? text.match(/(?:^|\s)(?:room|аудиторі[їя]|ауд\.?|кабінет[і]?)\s+([\p{L}\d-]+)/iu)?.[1] : null,
  };
}

function occurrences(schedule, date, subjectId) {
  return buildLessonOccurrences(schedule, { from: date, horizonDays: 1, includePast: true, subjectId });
}

export function getChangedClassRef({ next, rows }, row = rows.filter(isClassChange).at(-1)) {
  if (!row) return null;
  const subjectId = row.createSubject ? row.id : row.subjectId;
  const match = occurrences(next, row.date, subjectId).find(item => item.timeInfo.start === row.start);
  return createLessonRefFromOccurrence(next, match);
}

export function classKey(item) {
  return JSON.stringify([item.subjectId, item.seriesId, item.timeInfo.start, item.timeInfo.end, item.lessonIndex]);
}

export function createScheduleSubjectMatcher(schedule, aliases) {
  const subjects = (schedule.subjects || []).map(subject => ({
    label: subject.name, fullName: subject.fullName, subjectId: subject.id,
  }));
  return createDraftSubjectMatcher(subjects, aliases);
}

export function prepareClassDraft(input, schedule, aliases) {
  const change = isClassChange(input) ? input : !input.operation && demoClass(input.text, input.date, schedule, aliases);
  if (!change) return null;
  const matches = createScheduleSubjectMatcher(schedule, aliases)(change);
  const subjectId = matches.length === 1 ? matches[0].subjectId : null;
  const originalDate = change.operation === 'moveClass' ? change.fromDate : change.date;
  const options = change.operation !== 'addClass' && originalDate && subjectId
    ? occurrences(schedule, originalDate, subjectId).filter(item => !change.previousStart || item.timeInfo.start === change.previousStart)
    : [];
  const name = change.operation === 'addClass' && !matches.length && change.subjectName?.trim();
  const create = name && name.length <= MAX_SUBJECT_LENGTH;
  const suggested = input.operation && !matches.length ? change.text.slice(0, MAX_SUBJECT_LENGTH) : '';
  return {
    ...change, id: generateId(), subjectId, targetKey: options.length === 1 ? classKey(options[0]) : null,
    ...(create && { createSubject: true }),
    newName: create ? name : suggested, scope: change.scope ?? 'once',
  };
}

const sameName = (left, right) => left?.trim().toLowerCase() === right?.trim().toLowerCase();

export function prepareSubjectDraft(input, schedule, aliases) {
  const subjects = schedule.subjects || [];
  if (input.operation === 'renameClass') {
    const exact = subjects.filter(item => sameName(item.name, input.target));
    const matches = exact.length ? exact.map(item => ({ subjectId: item.id }))
      : createScheduleSubjectMatcher(schedule, aliases)({ text: input.target });
    return { ...input, id: generateId(), subjectId: matches.length === 1 ? matches[0].subjectId : null, newName: input.text };
  }
  const styles = input.styles.map(style => ({
    ...style, subjectId: subjects.find(item => sameName(item.name, style.subject))?.id ?? null, enabled: true,
  }));
  return { ...input, id: generateId(), styles };
}

// Course material goes to the class the reply names; the user can choose another one.
export function prepareAttachDraft(input, schedule, aliases) {
  const exact = (schedule.subjects || []).filter(item => sameName(item.name, input.text));
  const matches = exact.length ? exact.map(item => ({ subjectId: item.id }))
    : input.text ? createScheduleSubjectMatcher(schedule, aliases)({ text: input.text }) : [];
  return { ...input, id: input.id || generateId(), attachedAt: input.attachedAt || Date.now(),
    subjectId: matches.length === 1 ? matches[0].subjectId : null };
}

// The schedules that know a class the draft names, for drafts sent to the wrong schedule.
export function subjectDraftMatches(draft) {
  if (draft.operation === 'renameClass') return draft.subjectId ? 1 : 0;
  return draft.styles.filter(style => style.subjectId).length;
}

export function assistantSubjectNames(schedules) {
  const names = new Map();
  for (const subject of schedules.flatMap(schedule => schedule.subjects || [])) {
    const name = subject?.name?.trim();
    if (name && name.length <= MAX_SUBJECT_LENGTH && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  }
  return [...names.values()].slice(0, MAX_SUBJECTS);
}

export function homeworkSubject(text, lang) {
  const compact = text.replace(/\s+/gu, ' ');
  const subject = /(?:^| )(?:\d+ ?)?(?:дз|домашнє завдання|домашнее задание|лаб[аиы]?|лабораторн\p{L}*)\.?(?: ?№? ?\d+(?: ?[-–—] ?\d+)?)? (?:з|із|зі|по) ([\p{L}’ʼ'-]+)/iu.exec(compact);
  const en = /\b(?:homework|hw|labs?)(?: ?#?\d+(?:[-–—]\d+)?)? (?:for|in|on) ([a-z-]+)/i.exec(compact)
    || /\b([a-z-]+)\s+(?:homework|hw)\b/i.exec(text);
  const heading = /^\s*([\p{L} ’ʼ'-]{2,80}):\s*\S/u.exec(text);
  const raw = heading?.[1]?.trim() || subject?.[1] || en?.[1];
  if (!raw || /^(?:my|do|finish|complete|the|дз|homework|hw)$/iu.test(raw)) return '';
  const name = heading || !subject ? raw
    : raw.replace(/ії$/u, 'ія').replace(/ии$/u, lang === 'uk' ? 'ія' : 'ия').replace(/ики$/u, 'ика');
  return name[0].toUpperCase() + name.slice(1, 80);
}

export function suggestTaskClass(schedule, task, aliases, now, lang) {
  const { date, group } = task.link;
  const { text, subjectName = homeworkSubject(task.text, lang), subjectMention } = task;
  const draft = prepareClassDraft({ operation: 'addClass', date, text, subjectName, subjectMention }, schedule, aliases);
  const subjectId = group?.subjectId || draft.subjectId;
  const name = subjectId ? '' : subjectName || '';
  const existing = name && schedule.subjects?.find(item => item.name?.trim().toLowerCase() === name.toLowerCase());
  const busy = occurrences(schedule, date);
  const slots = buildScheduleSlots(schedule.start_time || '08:30', schedule.duration || 45, schedule.breaks, schedule.slotDurations);
  const after = date === formatLocalDateKey(now) ? now.toTimeString().slice(0, 5) : '';
  const slot = slots.find(({ start, end }) => start > after
    && busy.every(({ timeInfo }) => end <= timeInfo.start || start >= timeInfo.end));
  return {
    ...draft, scope: 'regular', subjectId: subjectId || existing?.id, createSubject: !subjectId && !existing,
    newName: name, start: slot?.start ?? null, end: slot?.end ?? null,
  };
}

function reviewClass(schedule, draft) {
  const adding = draft.operation === 'addClass';
  const subjects = schedule.subjects || [];
  const subject = subjects.find(item => item.id === draft.subjectId);
  const name = draft.newName?.trim();
  const create = adding && draft.createSubject;
  const validDate = !!draft.date && formatLocalDateKey(normalizeScheduleDate(draft.date)) === draft.date;
  const week = validDate && calculateScheduleWeek(schedule, draft.date);
  const moving = draft.operation === 'moveClass';
  const changingRoom = draft.operation === 'changeRoom';
  const shifting = draft.operation === 'shiftClass';
  const originalDate = moving ? draft.fromDate : draft.date;
  const validSource = originalDate && formatLocalDateKey(normalizeScheduleDate(originalDate)) === originalDate;
  const options = !adding && validSource && subject ? occurrences(schedule, originalDate, subject.id) : [];
  const target = options.find(item => classKey(item) === draft.targetKey);
  const duration = target ? getDurationMinutes(target.timeInfo.start, target.timeInfo.end) : Number(schedule.duration) || 45;
  const shift = shifting && /^[+-]?\d{1,3}$/.test(draft.shiftMinutes) ? Number(draft.shiftMinutes) : 0;
  const start = shifting || changingRoom ? addMinutes(target?.timeInfo.start, shift)
    : draft.start ?? (moving ? target?.timeInfo.start : null);
  const end = shifting || changingRoom ? addMinutes(target?.timeInfo.end, shift)
    : draft.end ?? (start ? addMinutes(start, duration) : null);
  const scope = draft.scope === 'regular' ? 'regular' : 'once';
  const row = { ...draft, subject, options, target, start, end, week, scope };
  const blocked = hint => ({ ...row, hint, blocked: true });
  if (create ? !name : !subject) return blocked('class_subject');
  if (create && subjects.some(item => item.name?.trim().toLowerCase() === name.toLowerCase())) return blocked('existing_subject');
  if (!validDate || !validSource) return blocked('check_date');
  if (!adding && !target) return blocked(draft.targetKey ? 'class_changed' : options.length ? 'choose_time' : 'no_class');
  if (scope === 'regular' && (hasOneTimeDay(schedule, originalDate) || (moving && hasOneTimeDay(schedule, draft.date)))) {
    return blocked('regular_override');
  }
  if (changingRoom) {
    const room = draft.room?.trim();
    if (!room || room.length > 80) return blocked('class_room');
    if (room === (target.lessonData.room ?? subject.room)) return blocked('same_room');
    // A room edit leaves time slots, series IDs and linked tasks in place.
    const lessons = [...getScheduleDayLessons(schedule, draft.date)];
    lessons[target.lessonIndex] = { ...target.lessonData, subjectId: subject.id, room };
    if (scope === 'once') {
      const next = setOneTimeDay(schedule, draft.date, lessons);
      return next === schedule ? blocked('one_time_limit') : { ...row, next };
    }
    const grid = [...schedule.schedule];
    grid[target.dayIndex] = { ...grid[target.dayIndex], [target.weekKey]: lessons };
    return { ...row, next: { ...schedule, schedule: grid } };
  }
  if (shifting) {
    if (!shift || Math.abs(shift) > MAX_CLASS_SHIFT_MINUTES) return blocked('invalid_shift');
    const shiftedStart = parseTimeToMinutes(target.timeInfo.start) + shift;
    if (shiftedStart < 0 || shiftedStart + duration >= 24 * 60) return blocked('class_time');
  }
  if (parseTimeToMinutes(start) === null || parseTimeToMinutes(end) === null || end <= start) return blocked('class_time');
  if (scope === 'once') {
    const range = getLessonTimeRange(draft.date, { start, end });
    if (range.end <= range.start) return blocked('class_time_skipped');
    if (moving && formatLocalDateKey(target.date) === draft.date) return blocked('same_date');
    if (!moving && target && start === target.timeInfo.start && end === target.timeInfo.end) return blocked('same_time');
    if ((adding || moving) && getScheduleDayLessons(schedule, draft.date).length >= 40) return blocked('class_limit');
    const lesson = adding && {
      subjectId: create ? draft.id : subject.id, ...(draft.room?.trim() && { room: draft.room.trim() }),
    };
    const next = planOneTimeClass(schedule, {
      operation: draft.operation, date: draft.date, fromDate: originalDate, lessonIndex: target?.lessonIndex, lesson, start, end,
    });
    if (!next) return blocked('class_conflict');
    if (next === schedule) return blocked('one_time_limit');
    if (create) next.subjects = [...subjects, { id: draft.id, name, color: getNextSubjectColor(subjects), typeColor: 'color' }];
    return { ...row, next };
  }
  if (moving || shifting) {
    if (moving && week === target.weekNumber && getScheduleDayIndex(draft.date) === target.dayIndex) return blocked('same_day');
    if (moving && getScheduleDayLessons(schedule, draft.date).length >= 40) return blocked('class_limit');
    const source = { date: target.date, lesson: { index: target.lessonIndex, subjectId: target.subjectId, data: target.lessonData } };
    const slot = target.lessonData.timeMode === 'slot' && start === target.timeInfo.start && end === target.timeInfo.end;
    const next = moveScheduleLesson(schedule, source, normalizeScheduleDate(draft.date),
      slot ? { slotNumber: target.lessonData.slotNumber } : { startTime: start, endTime: end }, draft.id);
    return next === schedule ? blocked('class_conflict') : { ...row, next };
  }
  if (target && start === target.timeInfo.start && end === target.timeInfo.end) return blocked('same_time');
  if (adding && getScheduleDayLessons(schedule, draft.date).length >= 40) return blocked('class_limit');

  const lesson = {
    ...target?.lessonData, subjectId: create ? draft.id : subject.id,
    timeMode: 'custom', startTime: start, endTime: end,
  };
  delete lesson.slotNumber;
  if (adding && draft.room?.trim()) lesson.room = draft.room.trim();
  // A regular new class repeats every week; a regular change keeps to its own week of the cycle.
  const selection = adding
    ? { id: draft.id, mode: 'all', weeks: getScheduleWeekNumbers(schedule.repeat) }
    : { id: draft.id, mode: 'selected', weeks: [week] };
  const placement = {
    dayIndex: getScheduleDayIndex(draft.date), weekNumber: week, lessonIndex: target?.lessonIndex,
    lesson, editScope: target ? 'week' : undefined, editId: draft.id, selection,
  };
  if (applyLessonEdit(schedule, { ...placement, preview: true }).conflicts.length) return blocked('class_conflict');
  const next = applyLessonEdit(schedule, placement);
  if (next === schedule) return blocked('class_changed');
  if (create) next.subjects = [...subjects, { id: draft.id, name, color: getNextSubjectColor(subjects), typeColor: 'color' }];
  return { ...row, next };
}

function reviewAttachment(schedule, draft) {
  const subjects = schedule.subjects || [];
  const subject = subjects.find(item => item.id === draft.subjectId);
  const row = { ...draft, subject };
  if (!subject) return { ...row, hint: 'file_class', blocked: true };
  if (!draft.files.length) return { ...row, blocked: true };
  const current = subject.attachments || [];
  const added = draft.files.filter(fileId => !current.some(item => item?.fileId === fileId))
    .map(fileId => fileReference(draft.id, fileId, draft.attachedAt));
  if (current.length + added.length > MAX_ATTACHMENTS_PER_ENTITY) return { ...row, hint: 'too_many_files_item', blocked: true };
  return { ...row, next: { ...schedule,
    subjects: subjects.map(item => item.id === subject.id ? { ...item, attachments: [...current, ...added] } : item) } };
}

function reviewRename(schedule, draft) {
  const subjects = schedule.subjects || [];
  const subject = subjects.find(item => item.id === draft.subjectId);
  const name = draft.newName?.trim() || '';
  const row = { ...draft, subject, newName: draft.newName ?? '' };
  if (!subject) return { ...row, hint: 'class_subject', blocked: true };
  if (!name || name.length > MAX_SUBJECT_LENGTH) return { ...row, hint: 'class_name', blocked: true };
  if (name === subject.name) return { ...row, hint: 'same_name', blocked: true };
  if (subjects.some(item => item.id !== subject.id && sameName(item.name, name))) {
    return { ...row, hint: 'existing_subject', blocked: true };
  }
  return { ...row, next: { ...schedule, subjects: subjects.map(item => item.id === subject.id ? { ...item, name } : item) } };
}

const MAX_GRADIENTS = 100;

function styleSeed(id) {
  let hash = 0;
  for (const char of String(id)) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return hash;
}

// A gradient only this class uses is updated in place, so styling again does not fill the gradient list.
function ownGradient(schedule, subject) {
  if (subject.typeColor !== 'gradient' || !subject.colorGradient) return null;
  const shared = (schedule.subjects || []).some(item => item.id !== subject.id && item.colorGradient === subject.colorGradient)
    || [...(schedule.schedule || []).flatMap(day => Object.values(day || {})),
      ...(schedule.dateLessons || []).map(entry => entry?.lessons)]
      .some(lessons => Array.isArray(lessons) && lessons.some(lesson => lesson?.gradient === subject.colorGradient));
  return shared ? null : subject.colorGradient;
}

// Round the largest remainders up so the background counts always add up to the class count.
function styleChoices(mix, count) {
  const pattern = mix.pattern ?? 0;
  const shares = { pattern, picture: mix.picture, gradient: mix.gradient, color: mix.color,
    keep: 100 - pattern - mix.picture - mix.gradient - mix.color };
  const parts = Object.entries(shares).map(([background, share]) => ({
    background, count: Math.floor(count * share / 100), remainder: count * share % 100,
  }));
  const left = count - parts.reduce((total, part) => total + part.count, 0);
  for (const part of [...parts].sort((a, b) => b.remainder - a.remainder).slice(0, left)) part.count++;
  const backgrounds = parts.flatMap(part => Array(part.count).fill(part.background));
  const icons = mix.icons ? Math.max(1, Math.round(count * mix.icons / 100)) : 0;
  if (count && !icons && backgrounds[0] === 'keep') {
    backgrounds[0] = parts.filter(part => part.background !== 'keep').sort((a, b) => b.remainder - a.remainder)[0].background;
  }
  return backgrounds.map((background, index) => ({ background, changeIcon: index >= count - icons }));
}

function setStyleGradient(schedule, subject, gradients, gradient) {
  const reuse = ownGradient(schedule, subject);
  const index = reuse ? gradients.findIndex(item => item.id === reuse) : -1;
  if (index < 0 && gradients.length >= MAX_GRADIENTS) return null;
  const id = index < 0 ? generateId() : reuse;
  gradients[index < 0 ? gradients.length : index] = { ...gradient, id };
  return id;
}

const pictureByIcon = {
  chemistry: 'labPartners', draw: 'plumSketch', ai: 'orbiStars', angle: 'compassArc', people: 'sailingCrew',
  math: 'compassArc', code: 'tinyRobot', binary: 'pocketGame', energy: 'windmill', write: 'bottlePost',
  film: 'instantCamera', books: 'nightOwl', money: 'acorn', health_science: 'riceBall', puzzle: 'raccoon',
  physics: 'rocket', cpu: 'rocket', micro: 'frog', nature: 'honeybee', map: 'paperBoat', sea: 'paperBoat',
  music: 'headphones', lang: 'headphones', gym: 'loop', run: 'loop', art: 'sakura', open_book: 'sakura', history: 'fox',
};

function reviewStyles(schedule, draft, { premiumAppearance = false, patternPrompt } = {}) {
  // Recover shared preferences from the original command, including drafts saved by older clients.
  const command = patternPrompt && isPatternCommand(patternPrompt);
  const shared = command && patternPalette(patternPrompt);
  const mix = shared && draft.mix && shared.patternOnly
    ? { ...draft.mix, color: 0, picture: 0, gradient: 0, pattern: 100 } : draft.mix;
  const wishes = command && mix?.pattern === 100 ? patternWishes(patternPrompt) : null;
  const autoKind = command && !mentionsMotif(patternPrompt);
  const seed = styleSeed(draft.id);
  const subjects = new Map(schedule.subjects?.map(subject => [subject.id, subject]));
  const matched = draft.styles.filter(style => subjects.has(style.subjectId));
  const choices = mix && styleChoices(mix, matched.length);
  // A fallback for an earlier class must not take another class's suggested picture.
  const reserved = new Set(matched.filter((_, i) => choices?.[i].background === 'picture').map(item => item.picture));
  const pictures = CLASS_PICTURES.filter(item => !item.premium || premiumAppearance);
  const usedPictures = new Set();
  const usedPatterns = new Map();
  let palette;
  if (mix?.pattern) {
    // Reserve existing designs outside this selection. Toggling a row must not reshuffle its neighbours.
    const targets = new Set(matched.filter((_, i) => choices[i].background === 'pattern').map(item => item.subjectId));
    if (shared && targets.size) palette = { ...shared, count: targets.size, uses: new Map() };
    for (const { id, pattern } of subjects.values()) {
      if (pattern && !targets.has(id)) usedPatterns.set(pattern.kind, (usedPatterns.get(pattern.kind) ?? 0) + 1);
    }
  }
  const gradients = [...(schedule.gradients || [])];
  const changes = new Map();
  const styles = [];
  let position = 0;
  let full = false;
  for (const input of draft.styles) {
    const subject = subjects.get(input.subjectId);
    const style = { input, name: input.subject, enabled: input.enabled, subject };
    if (!subject) {
      styles.push(style);
      continue;
    }
    // Old drafts always supplied an icon and a gradient underneath an optional picture.
    const { background, changeIcon } = choices?.[position] ?? { background: 'gradient', changeIcon: true };
    position++;
    if (background === 'keep' && !changeIcon) continue;
    const next = { ...subject };
    if (background !== 'keep') delete next.pattern;
    const generic = ['book', 'edu', 'books'].includes(input.icon);
    const suggestion = recognizedSubjectStyle({ ...input, icon: generic ? undefined : input.icon }, seed);
    if (changeIcon) next.icon = generic && suggestion.icon !== 'book' ? suggestion.icon : input.icon;
    const picture = getClassPicture(input.picture, premiumAppearance);
    if (background === 'pattern') {
      delete next.picture;
      next.pattern = assistantPattern(input, suggestion.icon, { wishes, autoKind, used: usedPatterns, palette });
    } else if (background === 'picture') {
      if (picture && !usedPictures.has(picture.id)) {
        next.picture = picture.id;
      } else {
        const unused = pictures.filter(item => !reserved.has(item.id) && !usedPictures.has(item.id));
        const candidates = unused.length ? unused : pictures;
        next.picture = (candidates.find(item => item.id === pictureByIcon[suggestion.icon])
          ?? candidates[seed % candidates.length]).id;
      }
      usedPictures.add(next.picture);
    } else if (background !== 'keep') {
      delete next.picture;
      if (!draft.mix && picture && !usedPictures.has(picture.id)) {
        next.picture = picture.id;
        if (input.enabled !== false) usedPictures.add(picture.id);
      }
      next.color = suggestion.gradient.colors[0].color;
      next.typeColor = background;
      delete next.colorGradient;
      if (background === 'gradient' && input.enabled !== false) {
        next.colorGradient = setStyleGradient(schedule, subject, gradients, suggestion.gradient);
        if (!next.colorGradient) full = true;
      }
    }
    if (input.enabled !== false) changes.set(subject.id, next);
    const before = background === 'keep' && getLessonColors({ subjectId: subject.id }, schedule);
    style.preview = {
      ...(next.pattern && { pattern: next.pattern }),
      icon: next.icon, picture: getClassPicture(next.picture, premiumAppearance)?.id,
      color: before ? before.subjectColor : next.color,
      gradient: before ? before.activeGrad : background === 'gradient' ? suggestion.gradient : null,
      background,
    };
    styles.push(style);
  }
  const row = { ...draft, styles, inputs: draft.styles };
  if (!matched.length) return { ...row, hint: 'style_missing', blocked: true };
  if (full) return { ...row, hint: 'style_gradient_limit', blocked: true };
  if (!changes.size) return { ...row, hint: 'style_none', blocked: true };
  const updated = schedule.subjects.map(item => changes.get(item.id) ?? item);
  return { ...row, next: { ...schedule, subjects: updated, ...(gradients.length && { gradients }) } };
}

export function reviewClassDrafts(schedule, drafts, options) {
  let next = schedule;
  const rows = [];
  // Apply room edits while the original occurrence still has its old start time.
  const rooms = drafts.filter(item => item.operation === 'changeRoom');
  const ordered = rooms.length ? [...rooms, ...drafts.filter(item => item.operation !== 'changeRoom')] : drafts;
  for (const item of ordered) {
    if (item.operation === 'attachToClass') {
      const { next: updated, ...row } = reviewAttachment(next, item);
      rows.push(row);
      if (updated) next = updated;
      continue;
    }
    if (isSubjectChange(item)) {
      const { next: updated, ...row } = item.operation === 'renameClass' ? reviewRename(next, item) : reviewStyles(next, item, options);
      rows.push(row);
      if (updated) next = updated;
      continue;
    }
    const draft = isClassChange(item) ? item : item.classDraft;
    if (!draft) continue;
    const { next: updated, ...row } = reviewClass(next, draft);
    rows.push(item.classDraft ? { ...row, taskId: item.id } : row);
    if (updated) next = updated;
  }
  return { rows, original: schedule, next };
}
