import { formatLocalDateKey, normalizeScheduleDate, normalizeScheduleRepeat } from './scheduleTime';
import { getTaskDraftDate, hasOnlyDateAndTime } from './taskDraftDate';
import {
  buildScheduleLessonGroups, buildTaskLessonOptions, createLessonRefResolver, createTaskDateRef,
  createTaskDraftFromOccurrence, findAutoLessonGroupOccurrence, listLessonGroupOccurrences, resolveLessonLinkIds,
  findNextSameLessonOccurrence,
} from './taskLessonLinking';
import { createDraftSubjectMatcher } from './taskSubjectMatching';

const classTypes = {
  lab: /^(?:лаб(?:[ауиі]|ою)?|лабораторн\p{L}*|labs?|laboratory)$/u,
  practice: /^(?:практ|практик\p{L}*|практичн\p{L}*|practice|practical)$/u,
  lecture: /^(?:лек|лекц\p{L}*|lectures?)$/u,
  seminar: /^(?:семінар\p{L}*|seminars?)$/u,
};

function matchingClassTypes(text) {
  if (typeof text !== 'string') return [];
  // In “на наступну практичну здати лабораторну” only the first noun names the class.
  const destination = text.match(/(?:^|\s)(?:на|до|for|at|to)\s+(?:(?:наступн\p{L}*|the|next)\s+)*(\p{L}+)/iu);
  const explicit = destination && Object.keys(classTypes).find(type => classTypes[type].test(destination[1].toLowerCase()));
  if (explicit && !/\s(?:чи|або|or)\s/iu.test(text)) return [explicit];
  const words = text.toLowerCase().match(/\p{L}+/gu) || [];
  return Object.keys(classTypes).filter(type => words.some(word => classTypes[type].test(word)));
}

const typeLabel = item => item?.lessonData?.type || item?.subject?.type;

function matchClassTime(options, times, text) {
  const [start, end] = times;
  if (!start) return options;
  if (times.length === 2 && /:\d{2}\s*[-–—]\s*\d{1,2}:/.test(text)) {
    return options.filter(item => item.timeInfo.start === start && item.timeInfo.end === end);
  }
  if (times.some(time => time !== start)) return [];
  return options.filter(item => item.timeInfo.start === start);
}

function preferClassType(options, type, move) {
  if (!type) return options;
  const exact = options.filter(item => matchingClassTypes(typeLabel(item)).includes(type));
  if (move || exact.length) return exact;
  // Some schedules group lab work under practical classes.
  if (type !== 'lab') return options;
  const practical = options.filter(item => matchingClassTypes(typeLabel(item)).includes('practice'));
  return practical.length ? practical : options;
}

function usesSameSubject(text, date, times) {
  let namesClass = false;
  const rest = text.toLowerCase().replace(/[\p{L}'’ʼ]+/gu, word => {
    if (!/^(?:class|заняття|пару|пари)$/u.test(word) && !Object.values(classTypes).some(pattern => pattern.test(word))) {
      return word;
    }
    namesClass = true;
    return '';
  });
  if (!namesClass) return (date || times.length) && hasOnlyDateAndTime(text);
  return hasOnlyDateAndTime(rest.replace(/(?:^|\s)(?:next|наступн\p{L}*)(?=\s|$)/gu, ''));
}

export function createTaskDraftResolver(schedule, now, aliases = []) {
  const groups = buildScheduleLessonGroups(schedule);
  const byId = new Map(groups.map(group => [group.subjectId, group]));
  const match = createDraftSubjectMatcher(groups, aliases);
  const resolve = createLessonRefResolver(schedule);
  const next = new Map();

  return draft => {
    const fallback = draft.date || formatLocalDateKey(now);
    const date = draft.dateIsDefault || !draft.date ? getTaskDraftDate(draft.text, fallback) : draft.date;
    // An explicit null is the user's choice to keep just the date, even after more edits.
    const automatic = draft.manualRef === undefined;
    const chosen = byId.get(draft.chosenSubjectId);
    const matches = automatic ? (chosen ? [chosen] : match(draft)) : [];
    const times = (draft.text.match(/\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g) || []).map(time => time.padStart(5, '0'));
    const move = draft.operation === 'move';
    if (move && !matches.length && automatic && byId.has(draft.preferredSubjectId)
      && usesSameSubject(draft.text, date, times)) {
      matches.push(byId.get(draft.preferredSubjectId));
    }
    const group = automatic ? (matches.length === 1 ? matches[0] : null) : byId.get(draft.manualRef?.subjectId);
    let occurrence;
    let hint;
    if (draft.manualRef?.lessonIndex != null) {
      occurrence = resolve(draft.manualRef);
      if (!occurrence) hint = 'class_changed';
    } else if (date === undefined || (automatic && draft.operation === 'move' && !groups.length && !date)) {
      hint = 'check_date';
    } else if (matches.length > 1) {
      hint = 'several_subjects';
    } else if (group) {
      if (!date) {
        const original = draft.operation === 'move' && draft.preferredSubjectId === group.subjectId
          ? schedule.tasks?.find(task => task.id === draft.targetId) : null;
        const previous = original?.lessonRef && resolve(original.lessonRef);
        if (previous) {
          occurrence = findNextSameLessonOccurrence(schedule, previous, previous.date, now);
          if (!occurrence) hint = 'class_changed';
        } else {
          if (!next.has(group)) next.set(group, findAutoLessonGroupOccurrence(schedule, group, now));
          occurrence = next.get(group);
        }
      }
      const types = matchingClassTypes(draft.text);
      if (date || (occurrence && (times.length || types.length))) {
        const options = date ? listLessonGroupOccurrences(schedule, group, { date })
          : listLessonGroupOccurrences(schedule, group, {
            from: occurrence.date, pastDays: 0, horizonDays: normalizeScheduleRepeat(schedule.repeat) * 7 + 1,
          }).filter(item => item.startAt >= occurrence.startAt);
        const atTime = matchClassTime(options, times, draft.text);
        const candidates = types.length > 1 ? [] : preferClassType(atTime, types[0], move);
        occurrence = !date || candidates.length === 1 ? candidates[0] : null;
        if (!occurrence) hint = options.length || (move && (times.length || types.length)) ? 'choose_time' : 'no_class';
      }
    }

    const linked = createTaskDraftFromOccurrence(schedule, occurrence);
    const subjectId = linked?.subjectId || group?.subjectId;
    const lessonRef = linked?.lessonRef || createTaskDateRef(schedule.id, date || fallback, subjectId);
    const links = linked?.linkIds || (subjectId ? resolveLessonLinkIds(schedule, {}, subjectId) : []);
    return {
      date: lessonRef.date, group, automatic, hint, type: typeLabel(occurrence), hasClasses: groups.length > 0,
      choices: automatic && !group ? (matches.length ? matches : groups) : [],
      fields: subjectId ? { subjectId, lessonRef, links } : { lessonRef },
    };
  };
}

export function getDraftClassChoices(schedule, date, now, subjectId) {
  const selectedDate = normalizeScheduleDate(date);
  const day = buildTaskLessonOptions(schedule, { from: selectedDate, horizonDays: 1 });
  const choiceKey = item => JSON.stringify([item.subjectId, typeLabel(item), item.timeInfo.start]);
  const selectedKeys = new Set(day.map(choiceKey));
  const seen = new Set();
  const upcoming = buildTaskLessonOptions(schedule, {
    from: now, includePast: false, horizonDays: normalizeScheduleRepeat(schedule.repeat) * 7 + 1,
    maxOccurrences: Infinity,
  }).filter(item => {
    const key = choiceKey(item);
    if (!item.subjectId || seen.has(key) || (item.date >= selectedDate && selectedKeys.has(key))) return false;
    seen.add(key);
    return true;
  });
  if (subjectId) {
    const subjectFirst = (a, b) => Number(b.subjectId === subjectId) - Number(a.subjectId === subjectId);
    day.sort(subjectFirst);
    upcoming.sort(subjectFirst);
  }
  const endOfDay = new Date(selectedDate);
  endOfDay.setHours(23, 59, 59, 999);
  const later = subjectId ? listLessonGroupOccurrences(schedule, subjectId, {
    from: endOfDay > now ? endOfDay : now, includePast: false, horizonDays: 180,
  }) : [];
  return { day: day.filter(item => item.subjectId), upcoming, later };
}
