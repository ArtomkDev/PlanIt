import { randomUUID } from 'expo-crypto';
import {
  CHAT_CONTEXT_CONSENT, MAX_COMMAND_LENGTH, MAX_TASKS, PREVIOUS_CHAT_CONSENT, TASK_ASSISTANT_CONSENT,
  parseDemoLines, parseDemoOperation,
} from '../../functions/src/taskAssistantContract.cjs';
import { assistantQuota, requestTaskAssistant } from './taskAssistantService';
import { loadAssistantPage } from './taskAssistantStorage';
import { recordLog } from '../utils/appLog';
import {
  classDraftClarification, classTimeRange, createScheduleSubjectMatcher, homeworkSubject, isSubjectChange,
  prepareAttachDraft, prepareClassDraft, prepareSubjectDraft, subjectDraftMatches,
} from '../utils/assistantClasses';
import { assistantContext, assistantMessageText, localChatReply, previousChatTurn, sameSelection } from '../utils/assistantConversation';
import { fileStem, fileTurn, MAX_ASSISTANT_FILES } from '../utils/assistantFiles';
import { formatLocalDateKey } from '../utils/scheduleTime';
import { findDraftTargets, prepareTaskDraft } from '../utils/taskDraftReview';

const deliveries = new Map();
const interruptions = ['unavailable', 'verification', 'dev_app_check', 'app_check'];
const errors = [...interruptions, 'rejected', 'busy', 'paused', 'empty', 'restricted', 'exhausted', 'demo_limit', 'invalid', 'incomplete'];

export const isAssistantInterrupted = error => interruptions.includes(error);

function createRequest(messages, today, mode, scheduleIds, appLanguage, subjects, files) {
  return {
    id: randomUUID(), scheduleIds, appLanguage, messages, today, mode, attempts: 0,
    version: mode === 'demo' ? TASK_ASSISTANT_CONSENT : CHAT_CONTEXT_CONSENT,
    ...(subjects?.length && { subjects }), ...(files?.length && { files }),
  };
}

// Files travel with the message they were attached to.
const withMessage = (files, message) => files?.map(file => ({ ...file, message }));

export function enqueueMessage(queue, text, mode, scheduleIds, appLanguage, subjects, attached, chatId, options = {}) {
  const today = formatLocalDateKey();
  const last = queue.at(-1);
  const { replyLanguage, repeat, lastTurnId = last?.id } = options;
  if (last && !repeat && !last.repeat && last.id === lastTurnId
    && (last.chatId ?? 'legacy') === (chatId ?? 'legacy') && !last.attempts
    && last.today === today && last.mode === mode && last.appLanguage === appLanguage
    && last.replyLanguage === replyLanguage && sameSelection(last.scheduleIds, scheduleIds)
    && (mode === 'demo' || last.version === CHAT_CONTEXT_CONSENT)) {
    const messages = [...last.messages, text];
    const combined = messages.join('\n');
    const files = [...(last.files || []), ...(withMessage(attached, last.messages.length) || [])];
    if (messages.length <= MAX_TASKS && combined.length <= MAX_COMMAND_LENGTH && files.length <= MAX_ASSISTANT_FILES
      && (mode !== 'demo' || parseDemoLines(combined))) {
      return [...queue.slice(0, -1), { ...last, messages, ...(subjects?.length && { subjects }), ...(files.length && { files }) }];
    }
  }
  return [...queue, { ...createRequest([text], today, mode, scheduleIds, appLanguage, subjects, withMessage(attached, 0)), chatId,
    ...(repeat && { repeat }), ...(replyLanguage && { replyLanguage }) }];
}

const turnFor = ({ id, messages, scheduleIds, files, version, today }) => ({
  id, messages, scheduleIds, ...(version === CHAT_CONTEXT_CONSENT && { today }), ...(files && { files: fileTurn(files) }),
});

export function sendAssistantMessage(session, text, mode, scheduleIds, appLanguage, repeat, subjects, files) {
  const replyLanguage = mode === 'demo' ? undefined : session.replyLanguage || undefined;
  const local = !files?.length && !repeat && mode !== 'demo' && localChatReply(text);
  if (local) {
    const language = local.replyLanguage || replyLanguage || local.language;
    const turn = { id: randomUUID(), messages: [text], scheduleIds, status: local.status, language };
    return { turns: [...session.turns, turn], updatedAt: Date.now(),
      ...(local.replyLanguage && { replyLanguage: local.replyLanguage }) };
  }
  const queue = enqueueMessage(session.queue, text, mode, scheduleIds, appLanguage, subjects, files, session.chatId,
    { repeat, replyLanguage, lastTurnId: session.turns.at(-1)?.id });
  const turn = turnFor(queue.at(-1));
  const turns = queue.length > session.queue.length ? [...session.turns, turn]
    : session.turns.map(entry => entry.id === turn.id ? turn : entry);
  const patch = { queue, turns, updatedAt: Date.now() };
  return { ...patch, ...clarifyClass({ ...session, ...patch }, queue.at(-1)) };
}

function clarifyClass(chat, item) {
  if (item.version !== CHAT_CONTEXT_CONSENT || item.repeat || item.attempts || item.files?.length || item.messages.length !== 1
    || chat.drafts?.length !== 1 || chat.drafts[0].operation !== 'addClass' || chat.files?.length) return;
  const previous = previousChatTurn(chat, item);
  if (!previous?.today || previous.id !== chat.requestId || previous.reply?.length !== 1
    || !sameSelection(previous.scheduleIds, item.scheduleIds)) return;
  const changes = classDraftClarification(item.messages[0], item.today);
  if (!changes) return;
  const drafts = [{ ...chat.drafts[0], ...changes }];
  return {
    queue: chat.queue.filter(entry => entry.id !== item.id),
    requestId: item.id, prompts: item.messages, drafts,
    turns: chat.turns.map(turn => {
      if (turn === previous) return { ...turn, status: 'revised' };
      if (turn.id !== item.id) return turn;
      return { ...turn, reply: [{ ...previous.reply[0], ...changes }], sourceId: previous.sourceId || previous.id, clarification: true };
    }),
  };
}

function requestChat(session, item) {
  const id = item.chatId ?? 'legacy';
  return id === session.chatId ? session : session.chats.find(entry => entry.chatId === id);
}

// Delivery can finish after the user has moved to another chat.
function updateRequestChat(session, item, transform) {
  const chat = requestChat(session, item);
  if (chat === session) return transform(session);
  const { queue, ...changes } = transform({ ...chat, queue: session.queue, aliases: session.aliases });
  return { queue, chats: session.chats.map(entry => entry === chat ? { ...chat, ...changes } : entry) };
}

export function reopenAssistantReply(session, turn) {
  const id = randomUUID();
  // Style suggestions are seeded by the draft ID. Created tasks and classes need fresh IDs.
  const drafts = turn.reply.map(draft => draft.operation === 'styleClasses' ? draft : { ...draft, id: randomUUID() });
  const copy = { id, messages: turn.messages, scheduleIds: turn.scheduleIds, sourceId: turn.sourceId || turn.id,
    reply: turn.reply, files: turn.files, today: turn.today };
  const messages = turn.messages.filter(Boolean);
  const { requestId, prompts, files, reviews } = session;
  return {
    requestId: id, prompts: messages.length ? messages : [turn.files[0].name], files: null, drafts,
    reviews: session.drafts ? [{ requestId, prompts, files, drafts: session.drafts }, ...reviews] : reviews,
    turns: [...session.turns, copy], updatedAt: Date.now(),
  };
}

// Files a request or review no longer holds leave the device cache; saved files stay in the file library.
export function releaseAssistantFiles(files) {
  if (!files?.length) return;
  const { deleteLocalAttachmentCaches } = require('./attachmentService');
  deleteLocalAttachmentCaches(files.map(item => item.file)).catch(() => {});
}

export function closeAssistantRequest(session, item, status) {
  return {
    queue: session.queue.filter(entry => entry.id !== item.id),
    turns: session.turns.map(turn => turn.id === item.id ? { ...turn, status } : turn),
  };
}

function assignAssistantDraft(task, schedule, aliases, lang) {
  if (task.operation === 'attachToClass') return { ...prepareAttachDraft(task, schedule, aliases), scheduleId: schedule.id };
  if (isSubjectChange(task)) return { ...prepareSubjectDraft(task, schedule, aliases), scheduleId: schedule.id };
  if (!task.operation && /^(?:rename|перейменуй)\s+(?!(?:the )?(?:task|завдання)\s)/iu.test(task.text)) {
    const { target, text } = parseDemoOperation(task.text);
    if (target && text && text.length <= 80 && !findDraftTargets(schedule.tasks || [], target, true).length
      && schedule.subjects?.some(item => item.name?.toLowerCase() === target.toLowerCase())) {
      const draft = prepareSubjectDraft({ operation: 'renameClass', target, text }, schedule, aliases);
      return { ...draft, scheduleId: schedule.id };
    }
  }
  const prepared = prepareClassDraft(task, schedule, aliases) || prepareTaskDraft(task, schedule.tasks || [], lang);
  if (prepared.operation === 'create' && prepared.subjectName === undefined) {
    prepared.subjectName = homeworkSubject(prepared.text, lang) || null;
  }
  return { ...prepared, scheduleId: schedule.id };
}

export function moveAssistantDraft(item, schedule, aliases, lang) {
  if (item.operation === 'attachToClass') {
    const { id, operation, text, files, attachedAt, scheduleIds } = item;
    return { ...assignAssistantDraft({ id, operation, text, files, attachedAt }, schedule, aliases, lang), scheduleIds };
  }
  if (isSubjectChange(item)) {
    const { operation, target, text, styles } = item;
    const input = operation === 'renameClass' ? { operation, target, text: item.newName ?? text }
      : { operation, text, mix: item.mix, styles: styles.map(({ name, subject, icon, tone, picture, pattern }) => ({
        subject: name ?? subject, icon, tone, picture, ...(pattern && { pattern }),
      })) };
    return { ...assignAssistantDraft(input, schedule, aliases, lang), id: item.id, scheduleIds: item.scheduleIds };
  }
  const { operation, text, date, dateIsDefault, target, start, end, previousStart, room, fromDate } = item;
  if (operation === 'create') {
    return { ...item, scheduleId: schedule.id, manualRef: undefined, chosenSubjectId: undefined, classDraft: null, elsewhere: undefined };
  }
  const input = { operation, text, date, dateIsDefault, target, start, end, previousStart, room, fromDate,
    ...(operation === 'shiftClass' && { shiftMinutes: item.shiftMinutes }),
    ...(operation === 'updateTask' && { changes: item.changes }),
    scope: item.scope, subjectName: item.subjectName, subjectMention: item.subjectMention, files: item.files };
  const moved = assignAssistantDraft(input, schedule, aliases, lang);
  return { ...moved, id: item.id, scheduleIds: item.scheduleIds };
}

// A reply names files by their place in the request; the review keeps the stored files they stand for.
function reviewFiles(item, result) {
  const byRef = new Map(item.files?.map((file, index) => ['f' + (index + 1), file]));
  const schedules = new Set(result.tasks.filter(task => task.operation === 'importSchedule').flatMap(task => task.files));
  const files = item.files?.map((file, index) => {
    const ref = 'f' + (index + 1);
    const summary = result.files?.find(entry => entry.ref === ref)?.summary;
    return { ...file, ...(summary && { summary }), ...(schedules.has(ref) && { schedule: true }) };
  }) || [];
  const tasks = result.tasks.filter(task => task.operation !== 'importSchedule')
    .map(task => task.files ? { ...task, files: task.files.map(ref => byRef.get(ref).id) } : task);
  return { files, tasks };
}

// A file the user places by hand becomes a new task named after it, or material for a class they choose.
export function fileDraft(operation, file, schedule, aliases, lang, scheduleIds) {
  const input = operation === 'attachToClass' ? { operation, text: '', files: [file.id] } : {
    operation: 'create', target: null, text: fileStem(file.name).slice(0, 200), date: formatLocalDateKey(), dateIsDefault: true,
    priority: 'normal', difficulty: 'normal', subtasks: [], files: [file.id],
  };
  return { ...assignAssistantDraft(input, schedule, aliases, lang), scheduleIds };
}

function complete(session, item, result, schedule, lang, schedules) {
  const { files, tasks } = reviewFiles(item, result);
  if (item.messages.length === 1 && tasks.length === 1 && tasks[0].operation === 'addClass') {
    const range = classTimeRange(item.messages[0]);
    if (range && (!tasks[0].start || tasks[0].start === range.start) && (!tasks[0].end || tasks[0].end === range.end)) {
      tasks[0] = { ...tasks[0], ...range };
    }
  }
  // A request without an explicit selection belongs to the schedule that owns its queue.
  const automatic = !item.scheduleIds;
  const ids = item.scheduleIds || [schedule.id];
  const prepare = entry => {
    const aliases = session.aliases.filter(alias => (alias.scheduleId || schedule.id) === entry.id);
    let match;
    return task => {
      const draft = assignAssistantDraft(task, entry, aliases, lang);
      if (draft.operation === 'create') {
        match ??= createScheduleSubjectMatcher(entry, aliases);
        return { draft, matches: match(draft).length };
      }
      const existingClass = ['moveClass', 'changeTime', 'changeRoom', 'shiftClass'].includes(draft.operation);
      const matches = isSubjectChange(draft) ? subjectDraftMatches(draft)
        : automatic && existingClass ? draft.targetKey : draft.targetId || draft.ambiguousTarget || draft.subjectId;
      return { draft, matches };
    };
  };
  const available = schedules.filter(entry => !entry.isDeleted && !entry.liveCode);
  const destinations = available.filter(entry => ids.includes(entry.id)).map(prepare);
  const others = available.filter(entry => !ids.includes(entry.id)).map(prepare);
  const review = {
    prompts: item.messages, requestId: result.requestId, files,
    drafts: tasks.map(task => {
      const options = destinations.map(assign => assign(task));
      const matches = options.filter(option => option.matches);
      const alternatives = matches.length ? [] : others.map(assign => assign(task)).filter(option => option.matches);
      const elsewhere = alternatives.map(option => option.draft.scheduleId);
      const fallback = automatic && alternatives.length > 0;
      const scheduleIds = fallback ? [...ids, ...elsewhere] : ids;
      const candidates = fallback ? alternatives : matches;
      const selected = scheduleIds.length === 1 ? options[0] : candidates.length === 1 ? candidates[0] : null;
      const draft = selected?.draft || options[0]?.draft || assignAssistantDraft(task, schedule, [], lang);
      return { ...draft, scheduleIds, scheduleId: selected?.draft.scheduleId ?? null,
        ...(!automatic && elsewhere.length && { elsewhere }) };
    }),
  };
  // A finished review releases its attachment cache. Keep only changes that work without the originals.
  const reply = review.drafts.filter(draft => draft.operation !== 'attachToClass')
    .map(draft => draft.files ? { ...draft, files: undefined } : draft);
  const original = result.revisesDraft && item.revisionOf && session.turns.find(turn => turn.id === item.revisionOf);
  const revise = original && session.requestId === original.id && !session.files?.length && !files.length
    && original.reply?.length === 1 && reply.length === 1 && reply[0].operation === original.reply[0].operation
    && JSON.stringify(original.reply) === JSON.stringify(session.drafts);
  return {
    queue: session.queue.filter(entry => entry.id !== item.id),
    turns: session.turns.map(turn => {
      if (revise && turn === original) return { ...turn, status: 'revised' };
      return turn.id === item.id && reply.length ? { ...turn, reply } : turn;
    }),
    ...(session.drafts && !revise ? { reviews: [...session.reviews, review] } : review),
  };
}

function failure(session, item, error) {
  const { queue, turns } = session;
  if (item.messages.length > 1 && ['incomplete', 'rejected', 'empty', 'demo_limit'].includes(error.message)) {
    const parts = item.messages.map((text, index) => ({
      ...createRequest([text], item.today, item.mode, item.scheduleIds, item.appLanguage, item.subjects,
        withMessage(item.files?.filter(file => file.message === index), 0)), chatId: item.chatId, version: item.version,
      ...(item.replyLanguage && { replyLanguage: item.replyLanguage }),
    }));
    return {
      queue: queue.flatMap(entry => entry.id === item.id ? parts : entry),
      turns: turns.flatMap(turn => turn.id === item.id ? parts.map(turnFor) : turn),
    };
  }
  if (error.message === 'empty' || error.message === 'rejected') return closeAssistantRequest(session, item, error.message);
  const code = errors.includes(error.message) ? error.message : 'unavailable';
  let retryAt = null;
  if (code === 'exhausted' && error.quota?.limit != null && error.quota.used >= error.quota.limit) {
    retryAt = error.quota.resetAt;
  } else if ((isAssistantInterrupted(code) || code === 'busy') && item.attempts < 6) {
    retryAt = Date.now() + Math.min(300_000, 5000 * 2 ** (item.attempts - 1));
  }
  return { queue: queue.map(entry => entry.id === item.id ? { ...item, error: code, retryAt } : entry) };
}

async function deliver(store, uid, schedule, lang, item, controller, schedules) {
  const { messages, mode, today, id } = item;
  const balance = assistantQuota.snapshot();
  const premium = balance.owner === uid ? balance.premium : undefined;
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(new Error('timeout')); }, 55_000);
  try {
    if (balance.owner === uid && balance.error === 'paused') {
      recordLog('warn', 'AI assistant queue paused');
      throw new Error('paused');
    }
    if (item.attempts > 1) recordLog('info', 'AI assistant queue retry', { attempt: item.attempts });
    const result = await requestTaskAssistant(uid, controller.signal, {
      messages: item.version === TASK_ASSISTANT_CONSENT ? messages : messages.map(assistantMessageText),
      ...(item.version === PREVIOUS_CHAT_CONSENT && { contextConsent: item.version }),
      mode, today, requestId: id, adult: true, consent: true,
      ...(item.context && { context: item.context }), ...(item.replyLanguage && { replyLanguage: item.replyLanguage }),
      ...(item.updates === false && { updates: false }),
      ...(item.appLanguage && { appLanguage: item.appLanguage }), ...(item.subjects && { subjects: item.subjects }),
      ...(item.files && { files: item.files }),
    });
    if (controller.signal.aborted) return;
    // Publish the reply before the balance. The last paid response is still reviewable at zero.
    const saved = store.change(session => updateRequestChat(session, item,
      chat => complete(chat, item, result, schedule, item.replyLanguage || item.appLanguage || lang, schedules)));
    assistantQuota.publish(uid, premium, result.quota, balance.quotaRevision);
    await saved;
  } catch (error) {
    if (controller.signal.aborted && !timedOut) return;
    if (error.message === 'paused') assistantQuota.pause(uid);
    else if (error.quota) assistantQuota.publish(uid, premium, error.quota, balance.quotaRevision);
    await store.change(session => updateRequestChat(session, item, chat => failure(chat, item, error)));
    if (item.messages.length === 1 && ['empty', 'rejected'].includes(error.message)) releaseAssistantFiles(item.files);
  } finally {
    clearTimeout(timer);
  }
}

function allowanceAvailable(uid, now) {
  const { owner, quota, loading, error, reset } = assistantQuota.snapshot();
  return owner === uid && !loading && !error && reset > now && quota && (quota.limit === null || quota.used < quota.limit);
}

export function nextAssistantRequest(queue, uid) {
  const now = Date.now();
  return queue.find(entry => {
    if (!entry.error) return true;
    if (!entry.retryAt) return false;
    return entry.retryAt <= now || (entry.error === 'exhausted' && allowanceAvailable(uid, now));
  });
}

export function deliverNext(store, uid, schedule, lang, schedules = [schedule]) {
  const { session, sending, storageError } = store.snapshot();
  if (!session || sending || storageError) return;
  const { queue } = session;
  const item = nextAssistantRequest(queue, uid);
  if (!item) return;
  const chat = requestChat(session, item);
  if (!item.attempts) {
    const clarified = clarifyClass({ ...chat, queue }, item);
    if (clarified) return store.change(updateRequestChat(session, item, () => clarified));
  }
  const controller = new AbortController();
  store.controller = controller;
  store.update({ sending: item.id });
  const claim = async () => {
    // A retry must match the original request, including its history.
    const history = !item.attempts && await assistantContext(chat, item, async page => {
      if (!controller.signal.aborted) return loadAssistantPage(uid, schedule.id, page, chat.chatId);
    });
    // A message may have been grouped, cancelled or edited while an older page was loading.
    const current = store.snapshot();
    if (controller.signal.aborted || current.storageError || !current.session.queue.includes(item)
      || requestChat(current.session, item)?.turns !== chat.turns) return;
    const claimed = { ...item, ...history, attempts: item.attempts + 1, error: null, retryAt: null,
      ...(item.mode !== 'demo' && { updates: !item.attempts || item.updates === true }) };
    const saved = await store.change({ queue: current.session.queue.map(entry => entry === item ? claimed : entry) });
    if (saved) return claimed;
  };
  // The server permits only one active draft request per account, across all schedules.
  const job = Promise.all([deliveries.get(uid), claim()]).then(([, claimed]) => {
    if (claimed && !controller.signal.aborted) return deliver(store, uid, schedule, lang, claimed, controller, schedules);
  }).finally(() => {
    if (deliveries.get(uid) === job) deliveries.delete(uid);
    store.controller = null;
    store.update({ sending: null });
  });
  deliveries.set(uid, job);
  return job;
}
