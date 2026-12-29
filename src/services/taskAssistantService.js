import { orbitEnabled } from '../config/storeEdition.cjs';
import { randomUUID } from 'expo-crypto';
import {
  CLASS_PICTURE_HINTS, PICTURE_CATALOG_VERSION, CLASS_SCOPES, CLASS_TIME, isClassChange, TASK_ASSISTANT_CONSENT, MAX_COMMAND_LENGTH, MAX_SUBJECTS,
  MAX_CLASS_SHIFT_MINUTES, MAX_SUBJECT_LENGTH, MAX_TASK_LENGTH, MAX_TASKS, COMMAND_LIMITS, containsContact,
  CHAT_CONTEXT_CONSENT, parseDemoLines, validChatContext, validStyleMix, validTaskUpdate,
} from '../../functions/src/taskAssistantContract.cjs';
import { isPatternCommand, mentionsPatterns, patternWishes, validPatternRequest } from '../../functions/src/classPatternContract.cjs';
import { icons, tones } from '../../functions/src/scheduleRecognition/contract.cjs';
import { app, auth } from '../config/firebase';
import { recognitionDebug, recognitionDevProject, taskAssistantEnabled } from '../config/scheduleRecognition';
import { getAccountRequestHeaders, premiumSandboxEnabled } from './accountAccessService';
import { createAiQuota, editionQuota } from './aiQuota';
import { runAiRequest } from './aiDiagnostics';
import { describeFiles, MAX_ASSISTANT_FILES, validMessageFiles } from '../utils/assistantFiles';
import { createTaskSubjectMatcher } from '../utils/taskSubjectMatching';
import { formatLocalDateKey, normalizeScheduleDate } from '../utils/scheduleTime';

export { taskAssistantEnabled, MAX_COMMAND_LENGTH, MAX_TASKS, COMMAND_LIMITS, premiumSandboxEnabled, parseDemoLines };

export const assistantQuota = createAiQuota(requestTaskAssistant);

const validLimit = (n, max = 100) => Number.isInteger(n) && n >= 1 && n <= max;
const validTime = value => Number.isSafeInteger(value) && value > 0 && value <= 8.64e15;

function validQuota(quota) {
  return Number.isSafeInteger(quota?.used) && quota.used >= 0
    && (quota.limit === null || (validLimit(quota.limit, 110) && quota.used <= quota.limit))
    && (!quota.limits || (validLimit(quota.limits.free) && validLimit(quota.limits.premium)))
    && (quota.resetAt === null || validTime(quota.resetAt))
    && (quota.bonusUntil === undefined || validTime(quota.bonusUntil));
}

const validRefs = (refs, known, required) => Array.isArray(refs) && refs.length <= known.size && (!required || refs.length > 0)
  && refs.every(ref => known.has(ref)) && new Set(refs).size === refs.length;

const genericClass = /^(?:class|lesson|subject|lecture|course|заняття|занятие|пар[ау]|урок|предмет|лекц[іи][яю]|курс)$/iu;

function validateDraft(item, { today, mode, messages }, known) {
  const validLabel = value => typeof value === 'string' && value.trim() && !containsContact(value);
  const validName = value => validLabel(value) && value.length <= MAX_SUBJECT_LENGTH;
  if (item?.operation === 'updateTask') {
    if (!validLabel(item.target) || item.target.length > MAX_TASK_LENGTH || !validTaskUpdate(item)) throw new Error('unavailable');
    const changes = {};
    for (const key of ['priority', 'difficulty', 'estimatedMinutes', 'completed']) {
      if (item[key] != null) changes[key] = item[key];
    }
    const target = item.target.trim();
    return { operation: item.operation, text: target, target, changes };
  }
  if (item?.operation === 'styleClasses') {
    const { styles, mix } = item;
    if (mix !== undefined && !validStyleMix(mix)) throw new Error('unavailable');
    if (!Array.isArray(styles) || !styles.length || styles.length > MAX_SUBJECTS || styles.some(style => !validName(style?.subject)
      || !icons.includes(style.icon) || !tones.includes(style.tone)
      || (style.pattern != null && !validPatternRequest(style.pattern))
      || (style.picture !== null && !Object.hasOwn(CLASS_PICTURE_HINTS, style.picture)))) throw new Error('unavailable');
    return { operation: item.operation, text: '', ...(mix && { mix }),
      styles: styles.map(({ subject, icon, tone, picture, pattern }) => ({
        subject: subject.trim(), icon, tone, picture, ...(pattern && { pattern }),
      })) };
  }
  if (typeof item?.text !== 'string' || !item.text.trim() || item.text.length > MAX_TASK_LENGTH
    || containsContact(item.text) || (item.date !== null && (typeof item.date !== 'string'
      || item.date !== formatLocalDateKey(normalizeScheduleDate(item.date))))) {
    throw new Error('unavailable');
  }
  const draft = { text: item.text.trim(), date: item.date ?? today, dateIsDefault: item.date === null || mode === 'demo' };
  for (const field of ['subjectName', 'subjectMention']) {
    const value = item[field];
    if (value === undefined) continue;
    if (value !== null && (typeof value !== 'string' || !value.trim() || value.length > 80 || containsContact(value))) {
      throw new Error('unavailable');
    }
    draft[field] = value?.trim() ?? null;
  }
  if (!item.operation) return draft;
  const { operation, target, estimatedMinutes, priority, difficulty, subtasks } = item;
  if (operation === 'attachToClass' || operation === 'importSchedule') {
    if (!validName(item.text) || !validRefs(item.files, known, true)) throw new Error('unavailable');
    return { operation, text: item.text.trim(), files: item.files };
  }
  if (operation === 'renameClass') {
    if (!validName(target) || !validName(item.text)) throw new Error('unavailable');
    return { operation, target: target.trim(), text: item.text.trim() };
  }
  if (isClassChange(item)) {
    const { previousStart, shiftMinutes } = item;
    const shift = operation === 'shiftClass';
    const roomOnly = operation === 'changeRoom';
    const start = shift || roomOnly ? null : item.start;
    const end = shift || roomOnly ? null : item.end;
    const room = shift ? null : item.room;
    if ((shift && (!Number.isInteger(shiftMinutes) || !shiftMinutes || Math.abs(shiftMinutes) > MAX_CLASS_SHIFT_MINUTES))
      || (roomOnly && !validName(room))) throw new Error('unavailable');
    if (![start, end, previousStart].every(value => value === null || (typeof value === 'string' && CLASS_TIME.test(value)))
      || (room !== null && (!validLabel(room) || room.length > 80))) throw new Error('unavailable');
    if (operation === 'moveClass' && item.fromDate !== null && (typeof item.fromDate !== 'string'
      || item.fromDate !== formatLocalDateKey(normalizeScheduleDate(item.fromDate)))) throw new Error('unavailable');
    if (item.scope !== undefined && !CLASS_SCOPES.includes(item.scope)) throw new Error('unavailable');
    // The model can expand a short subject in text while leaving subjectName blank.
    if (operation === 'addClass' && !draft.subjectName && draft.subjectMention && messages?.length === 1
      && validName(draft.text) && /^\p{L}[\p{L}\p{M}’ʼ'-]+$/u.test(draft.text)
      && !genericClass.test(draft.text) && !genericClass.test(draft.subjectMention)
      && messages[0].match(/[\p{L}\p{M}’ʼ'-]+/gu)?.includes(draft.subjectMention)) {
      draft.subjectName = draft.text;
    }
    return { operation, text: draft.subjectName || draft.text, date: item.date, start, end, previousStart, room,
      scope: item.scope ?? 'once', ...(shift && { shiftMinutes }),
      ...(draft.subjectName && { subjectName: draft.subjectName }),
      ...(draft.subjectMention && { subjectMention: draft.subjectMention }),
      ...(operation === 'moveClass' && { fromDate: item.fromDate }) };
  }
  if (!['create', 'move', 'edit'].includes(operation)
    || (operation === 'create' ? target !== null : !validLabel(target) || target.length > MAX_TASK_LENGTH)
    || !Number.isInteger(estimatedMinutes) || estimatedMinutes < 5 || estimatedMinutes > 240
    || !['high', 'normal', 'low'].includes(priority) || !['hard', 'normal', 'easy'].includes(difficulty)
    || !Array.isArray(subtasks) || subtasks.length > 4 || subtasks.some(step => !validLabel(step) || step.length > 100)) {
    throw new Error('unavailable');
  }
  if (item.files !== undefined && !validRefs(item.files, known)) throw new Error('unavailable');
  return { ...draft, operation, target, estimatedMinutes, priority, difficulty, subtasks,
    ...(item.files?.length && { files: item.files }) };
}

function readSummaries(files, known) {
  if (files === undefined) return [];
  if (!Array.isArray(files) || files.length > MAX_ASSISTANT_FILES) throw new Error('unavailable');
  const seen = new Set();
  return files.filter(item => known.has(item?.ref) && !seen.has(item.ref) && typeof item.summary === 'string'
    && item.summary.trim() && item.summary.length <= 160 && !containsContact(item.summary) && seen.add(item.ref))
    .map(({ ref, summary }) => ({ ref, summary: summary.trim() }));
}

async function submit(request, body, forceRefresh = false) {
  const { uid, signal, trace } = request;
  trace.stage = 'verification';
  trace.status = undefined;
  if (!taskAssistantEnabled) throw new Error('unavailable');
  const user = auth.currentUser;
  if (!user || user.uid !== uid || !user.emailVerified) throw new Error('verification');
  let headers;
  try {
    headers = await getAccountRequestHeaders(user, signal, { appCheck: true, forceRefresh });
  } catch (error) {
    if (['throttled', 'recaptcha', 'timeout'].includes(error.reason)) trace.stage = 'app_check_' + error.reason;
    if (error.message === 'app_check') throw new Error(recognitionDebug ? 'dev_app_check' : 'app_check');
    throw new Error('verification');
  }
  if (signal.aborted || auth.currentUser !== user) throw new Error('verification');
  trace.stage = 'network';
  trace.attempts++;
  const response = await fetch('https://europe-west1-' + app.options.projectId + '.cloudfunctions.net/taskAssistant', {
    method: 'POST', headers, signal, body: JSON.stringify(body),
  });
  trace.status = response.status;
  trace.stage = response.ok ? 'response' : 'http';
  const data = await response.json();
  if (signal.aborted || auth.currentUser !== user) throw new Error('verification');
  if (!orbitEnabled && validQuota(data.quota)) {
    data.quota = editionQuota(data.quota, Math.min(data.quota.limits?.free ?? COMMAND_LIMITS.free, COMMAND_LIMITS.free));
  }
  // Verification fails before the server reserves quota or sends the request to OpenAI.
  if (!forceRefresh && recognitionDevProject && response.status === 403 && data.error === 'verification') {
    return submit(request, body, true);
  }
  if (!response.ok) {
    const error = new Error(data.error === 'too_many_requests' ? 'busy' : data.error || 'unavailable');
    error.status = response.status;
    if (validQuota(data.quota)) error.quota = data.quota;
    throw error;
  }
  return data;
}

export function reportTaskDraft(uid, signal, requestId, reason) {
  return runAiRequest('assistant', 'report', signal, async trace => {
    const result = await submit({ uid, signal, trace }, { action: 'report', requestId, reason });
    if (!result.reported) throw new Error('unavailable');
  });
}

export function requestTaskAssistant(uid, signal, command) {
  return runAiRequest('assistant', command ? 'draft' : 'quota', signal, trace =>
    requestAssistantData({ uid, signal, trace }, command));
}

async function requestAssistantData(request, command) {
  const body = { action: 'quota' };
  if (command) {
    const { adult, consent, text, mode, messages, today, requestId, subjects, files, context, replyLanguage } = command;
    const content = messages ?? [text];
    const contextConsent = command.contextConsent ?? CHAT_CONTEXT_CONSENT;
    const attached = index => files?.some(file => file.message === index);
    if (premiumSandboxEnabled && !mode) throw new Error('unavailable');
    if (adult !== true || consent !== true || !content.length || content.length > MAX_TASKS
      || content.join('\n').length > MAX_COMMAND_LENGTH
      || content.some((value, index) => typeof value !== 'string' || (!value.trim() && !attached(index)) || containsContact(value))
      || ((context || replyLanguage) && (!messages || mode === 'demo'))
      || (context && !validChatContext(context, messages, contextConsent))
      || (replyLanguage && !['en', 'uk'].includes(replyLanguage))
      || (files && (!messages || mode === 'demo' || !validMessageFiles(files, messages)))
      || (subjects && (!messages || !Array.isArray(subjects) || subjects.length > MAX_SUBJECTS
        || subjects.some(name => typeof name !== 'string' || !name.trim() || name.length > MAX_SUBJECT_LENGTH)))) {
      throw new Error('rejected');
    }
    Object.assign(body, {
      action: 'draft', today: today ?? formatLocalDateKey(), requestId: requestId ?? randomUUID(), adult,
      ...(messages ? { messages } : { text: text.trim() }), details: true, classes: true,
      consent: context || replyLanguage ? contextConsent : TASK_ASSISTANT_CONSENT,
      ...(context && { context: context.map(({ text, today, state }) => ({ text, today, state })) }),
      ...(replyLanguage && { replyLanguage }),
      ...(messages && mode !== 'demo' && command.updates !== false && { updates: true }),
      ...(mode && { mode }), ...(messages && command.appLanguage && { appLanguage: command.appLanguage }),
      ...(subjects && mode !== 'demo' && { subjects, pictureCatalog: PICTURE_CATALOG_VERSION,
        ...(subjects.length && messages.some(mentionsPatterns) && { patterns: true }) }),
      ...(files && { files: describeFiles(files) }),
    });
  }
  if (!orbitEnabled && command) {
    const { quota } = await requestAssistantData(request);
    request.trace.stage = 'quota';
    if (quota.used >= quota.limit) throw Object.assign(new Error('exhausted'), { quota });
    request.trace.attempts = 0;
  }
  const response = await submitCompatible(request, body);
  const { quota, tasks, sandbox } = response;
  if (!validQuota(quota)) throw new Error('unavailable');
  if (!command) {
    if (premiumSandboxEnabled && sandbox !== true) throw new Error('unavailable');
    return { quota, ...(recognitionDevProject && sandbox === true && { sandbox: true }) };
  }
  const known = new Set(body.files?.map(file => file.ref));
  const summaries = readSummaries(response.files, known);
  if (!Array.isArray(tasks) || (!tasks.length && !summaries.length) || tasks.length > MAX_TASKS) throw new Error('unavailable');
  const drafts = tasks.map(task => validateDraft(task, body, known));
  const simple = (body.mode === 'demo' || response.legacyPatterns) && command.messages?.length === 1
    && simplePatternDraft(command.messages[0], command.subjects, response.legacyPatterns ? drafts : null);
  return {
    quota, requestId: body.requestId, tasks: simple ? [simple] : drafts,
    ...(response.revisesDraft === true && body.context?.at(-1).state === 'draft' && { revisesDraft: true }),
    ...(body.files && { files: summaries }),
  };
}

// The demo never sends subject names. On older endpoints keep the server's selection
// and apply only a single, unambiguous design to it.
function simplePatternDraft(message, subjects, drafts) {
  if (!subjects?.length || !isPatternCommand(message)
    || /(?:крім|окрім|except|%|ікон|icons?|малюн|pictures?)/iu.test(message)) return null;
  if (drafts && (drafts.length !== 1 || drafts[0].operation !== 'styleClasses')) return null;
  const named = createTaskSubjectMatcher(subjects.map(label => ({ label })))(message);
  const targets = named.length ? named.map(item => item.label) : subjects;
  if (!named.length && !drafts && /(?:для|\bfor\b)\s/iu.test(message)) return null;
  const candidates = drafts ? drafts[0].styles.filter(style => targets.includes(style.subject))
    : targets.map(subject => ({ subject, icon: 'book', tone: 'blue', picture: null }));
  if (!candidates.length) return null;
  const pattern = patternWishes(message);
  return {
    operation: 'styleClasses', text: '',
    mix: { color: 0, picture: 0, gradient: 0, pattern: 100, icons: 0 },
    styles: candidates.map(style => ({ ...style, pattern })),
  };
}

async function submitCompatible(request, body) {
  try {
    return await submit(request, body);
  } catch (error) {
    // Strict older endpoints reject unknown fields before reserving quota.
    if (error.status !== 400 || error.message !== 'invalid' || !body.messages || request.signal.aborted) throw error;
    if (body.context || body.replyLanguage) {
      return submitCompatible(request, { ...body, context: undefined, replyLanguage: undefined, consent: TASK_ASSISTANT_CONSENT });
    }
    if (body.updates) return submitCompatible(request, { ...body, updates: undefined });
    if (body.patterns) {
      const response = await submitCompatible(request, { ...body, patterns: undefined });
      return { ...response, legacyPatterns: true };
    }
    if (body.pictureCatalog) {
      return submitCompatible(request, { ...body, pictureCatalog: undefined, characterPictures: true });
    }
    if (body.characterPictures) return submitCompatible(request, { ...body, characterPictures: undefined });
    // Files need the current endpoint: a message may consist of a file alone.
    if (body.files) throw error;
    if (body.subjects) return submitCompatible(request, { ...body, subjects: undefined });
    if (body.appLanguage) return submitCompatible(request, { ...body, appLanguage: undefined });
    if (body.mode !== 'demo') throw error;
    const { action, today, requestId, adult, consent, mode, messages } = body;
    return submit(request, { action, today, requestId, adult, consent, mode, text: messages.join('\n') });
  }
}
