import { parseDemoOperation, validTaskUpdate } from '../../functions/src/taskAssistantContract.cjs';
import { t } from './i18n';
import { generateId } from './idGenerator';
import { formatDurationLabel } from './scheduleDisplay';
import { resolveLessonLinkIds, resolveOccurrenceFromLessonRef, uniqueIds } from './taskLessonLinking';

const normalizeTitle = value => typeof value === 'string'
  ? value.normalize().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() : '';

export function findDraftTargets(tasks, query, exactOnly = false) {
  const available = tasks.filter(task => task?.id && !task.isDeleted);
  const words = normalizeTitle(query);
  if (!words) return exactOnly ? [] : available;
  const matches = available.filter(task => normalizeTitle(task.text) === words);
  if (exactOnly || matches.length) return matches;
  return available.filter(task => (' ' + normalizeTitle(task.text) + ' ').includes(' ' + words + ' '));
}

export function selectDraftTarget(draft, task) {
  const keepLink = draft.operation === 'edit' || draft.operation === 'updateTask';
  return {
    targetId: task.id, previousUpdatedAt: task.updatedAt,
    preferredSubjectId: task.subjectId || task.lessonRef?.subjectId,
    manualRef: keepLink ? task.lessonRef || null : undefined,
    ...(keepLink && { date: task.lessonRef?.date, dateIsDefault: false }),
    relink: false,
  };
}

function estimate(text, lang) {
  const explicit = /(?:^|\s)(\d{1,3})\s*(хв(?:илин[аиу]?)?|min(?:ute)?s?|год(?:ин[аиу]?)?|h(?:ou)?rs?)(?!\p{L})/iu.exec(text);
  const project = /презентаці|про[єе]кт|курсова|курсову|диплом|presentation|project|thesis/iu.test(text);
  const report = /лаборатор|лаб[ау]|звіт|реферат|есе|essay|lab|report/iu.test(text);
  let minutes = project ? 120 : report ? 90 : /читати|read|review|повторити/iu.test(text) ? 30 : 45;
  if (explicit) minutes = Math.min(240, Math.max(5, Number(explicit[1]) * (/^(?:год|h)/iu.test(explicit[2]) ? 60 : 1)));
  const priority = /не термінов|не поспіш|низьк\p{L}* пріоритет|low priority|no rush/iu.test(text) ? 'low'
    : /термінов|важлив|сьогодні|завтра|urgent|today|tomorrow|high priority/iu.test(text) ? 'high' : 'normal';
  const difficulty = minutes >= 90 ? 'hard' : minutes <= 30 ? 'easy' : 'normal';
  const steps = minutes < 60 ? [] : [
    'outline', project ? 'prepare_materials' : report ? 'write_report' : 'first_draft', 'review_work',
  ];
  return { estimatedMinutes: minutes, priority, difficulty, subtasks: steps.map(key => t('task_assistant.' + key, lang)) };
}

export function prepareTaskDraft(input, tasks, lang) {
  const draft = { ...input, ...(!input.operation && parseDemoOperation(input.text)), id: generateId() };
  if (draft.operation === 'create') {
    if (!input.estimatedMinutes) Object.assign(draft, estimate(input.text, lang));
    draft.includeSteps = Boolean(draft.subtasks?.length);
  } else {
    const matches = findDraftTargets(tasks, draft.target, true);
    if (matches.length === 1) Object.assign(draft, selectDraftTarget(draft, matches[0]));
    if (matches.length > 1) draft.ambiguousTarget = true;
  }
  return draft;
}

export function describeTaskUpdate({ completed, priority, estimatedMinutes, difficulty }, lang) {
  return [
    completed != null && t(completed ? 'task_assistant.done' : 'task_assistant.reopened', lang),
    priority && t('task_assistant.priority_' + priority, lang),
    estimatedMinutes && formatDurationLabel(estimatedMinutes, lang),
    difficulty && t('study.difficulty', lang) + ' · ' + t('study.difficulty_' + difficulty, lang),
  ].filter(Boolean).join(' · ');
}

function sameAssignment(existing, title, subject, ref) {
  const existingSubject = existing.subjectId || existing.lessonRef?.subjectId;
  return normalizeTitle(existing.text) === title
    && (!existingSubject || !subject || existingSubject === subject)
    && (!existing.lessonRef?.date || !ref?.date || existing.lessonRef.date === ref.date)
    && (!existing.lessonRef?.start || !ref?.start || existing.lessonRef.start === ref.start);
}

export function reviewTaskDrafts(drafts, tasks, resolve, confirmations = {}) {
  const available = tasks.filter(task => task && !task.isDeleted);
  const reused = new Set();
  const rows = drafts.map(draft => {
    const link = resolve(draft);
    const target = draft.operation === 'create' ? null : available.find(task => task.id === draft.targetId);
    const repeatedTarget = reused.has(draft.targetId);
    const stale = draft.operation !== 'create'
      && (!target || target.updatedAt !== draft.previousUpdatedAt || repeatedTarget);
    if (target) reused.add(target.id);
    if (draft.operation === 'updateTask') {
      const changes = draft.changes;
      const unchanged = !stale && Object.entries(changes).every(([key, value]) =>
        value === (key === 'completed' ? !!target.completed : target[key]));
      return { ...draft, link, original: target, stale, repeatedTarget, unchanged,
        blocked: stale || unchanged || !validTaskUpdate(changes) };
    }
    const unresolved = draft.operation === 'move' && (link.hint === 'check_date' || link.hint === 'class_changed'
      || link.hint === 'choose_time' || (link.automatic && link.hasClasses && !link.group));
    const missingText = !draft.text.trim() && !(draft.operation === 'move' && draft.relink);
    return { ...draft, link, original: target, stale, repeatedTarget, blocked: missingText || stale || unresolved };
  });
  // Compare the final assignments so renaming or moving a task doesn't match its own previous state.
  const seen = available.filter(task => !reused.has(task.id) || rows.some(row =>
    row.operation === 'updateTask' && row.targetId === task.id));
  return rows.map(row => {
    if (row.blocked || row.operation === 'updateTask') return row;
    const fields = row.operation === 'edit' && !row.relink ? row.original : row.link.fields;
    const ref = fields.lessonRef;
    const subject = fields.subjectId || ref?.subjectId;
    const text = row.operation === 'move' ? row.original.text : row.text;
    const title = normalizeTitle(text);
    const matches = title ? seen.filter(task => sameAssignment(task, title, subject, ref)) : [];
    const id = row.targetId || row.id;
    seen.push({ id, text, subjectId: subject, lessonRef: ref, updatedAt: row.previousUpdatedAt });
    if (!matches.length) return row;
    const duplicateKey = JSON.stringify([id, row.previousUpdatedAt, title, subject, ref?.date, ref?.start,
      matches.map(task => [task.id, task.updatedAt])]);
    const allowDuplicate = confirmations[row.id] === duplicateKey;
    return { ...row, duplicateKey, allowDuplicate, blocked: !allowDuplicate };
  });
}

function moveFields(schedule, row) {
  const { original, link } = row;
  const previous = resolveOccurrenceFromLessonRef(schedule, original.lessonRef);
  const inherited = resolveLessonLinkIds(schedule, previous?.lessonData || {}, original.subjectId);
  const custom = (original.links || []).filter(id => !inherited.includes(id));
  return { ...link.fields, links: uniqueIds([...custom, ...(link.fields.links || [])]) };
}

export function buildTaskBatch(schedule, rows, timestamp) {
  const tasks = [];
  const edits = [];
  for (const row of rows) {
    const { id, operation, priority, difficulty, estimatedMinutes, original } = row;
    if (operation !== 'create') {
      edits.push({
        id: original.id, previousUpdatedAt: row.previousUpdatedAt, updatedAt: timestamp,
        text: operation === 'edit' ? row.text.trim() : original.text,
        ...(operation === 'updateTask' && { changes: row.changes }),
        ...((operation === 'move' || row.relink) && { fields: moveFields(schedule, row) }),
      });
      continue;
    }
    const subtasks = row.includeSteps ? row.subtasks.map(title => ({ id: generateId(), title, completed: false })) : [];
    tasks.push({
      id, text: row.text.trim(), ...row.link.fields, priority, difficulty, estimatedMinutes,
      ...(subtasks.length && { subtasks }), completed: false, createdAt: timestamp, updatedAt: timestamp,
    });
  }
  return { tasks, edits };
}
