import { randomUUID } from 'expo-crypto';
import { RECEIPT_TTL_MS } from '../../shared/aiBudgetContract.cjs';
import {
  CHAT_CONTEXT_CONSENT, DIALOGUE_CONSENT, MAX_COMMAND_LENGTH, MAX_TASKS, PREVIOUS_CHAT_CONSENT, TASK_ASSISTANT_CONSENT,
  parseDemoLines, parseDemoOperation,
} from '../../shared/taskAssistantContract.cjs';
import { assistantQuota, requestTaskAssistant } from './taskAssistantService';
import { GUEST_AI_OWNER } from './aiQuota';
import { loadAssistantPage } from './taskAssistantStorage';
import { recordLog } from '../utils/appLog';
import {
  canUseAssistantSchedule, classDraftClarification, classTimeRange, createScheduleSubjectMatcher, homeworkSubject, isSubjectChange,
  prepareAttachDraft, prepareClassDraft, prepareSubjectDraft, subjectDraftMatches,
} from '../utils/assistantClasses';
import {
  assistantContext, assistantMessageText, assistantProposals, liveAssistantOperations, previousChatTurn, requestedReplyLanguage,
  sameChatSchedules, sameSelection,
} from '../utils/assistantConversation';
import { fileStem, fileTurn, MAX_ASSISTANT_FILES } from '../utils/assistantFiles';
import { formatLocalDateKey } from '../utils/scheduleTime';
import { findDraftTargets, prepareTaskDraft } from '../utils/taskDraftReview';

const deliveries = new Map();
const interruptions = ['unavailable', 'verification', 'dev_app_check', 'app_check'];
const errors = [...interruptions, 'rejected', 'busy', 'paused', 'empty', 'restricted', 'exhausted', 'demo_limit', 'invalid', 'incomplete',
  'delivery_expired'];

export const isAssistantInterrupted = error => interruptions.includes(error);

export const assistantDeliveryExpired = item => item.error === 'delivery_expired'
  || (item.receiptExpiresAt != null && item.receiptExpiresAt <= Date.now());

function createRequest(messages, today, mode, scheduleIds, appLanguage, subjects, files) {
  return {
    id: randomUUID(), scheduleIds, appLanguage, messages, today, mode, attempts: 0,
    version: mode === 'demo' ? TASK_ASSISTANT_CONSENT : DIALOGUE_CONSENT,
    ...(subjects?.length && { subjects }), ...(files?.length && { files }),
  };
}

// Files travel with the message they were attached to.
const withMessage = (files, message) => files?.map(file => ({ ...file, message }));

export function enqueueMessage(queue, text, mode, scheduleIds, appLanguage, subjects, attached, chatId, options = {}) {
  const today = formatLocalDateKey();
  const last = queue.at(-1);
  const { replyLanguage, repeat, schedules, liveGrants, guestConfirmedAt, lastTurnId = last?.id } = options;
  if (last && !repeat && !last.repeat && !last.error && last.id === lastTurnId && last.guestConfirmedAt === guestConfirmedAt
    && (last.chatId ?? 'legacy') === (chatId ?? 'legacy') && !last.attempts
    && last.today === today && last.mode === mode && last.appLanguage === appLanguage
    && last.replyLanguage === replyLanguage && sameSelection(last.scheduleIds, scheduleIds)
    && sameSelection(last.liveGrants, liveGrants)
    && (mode === 'demo' || (last.version === DIALOGUE_CONSENT && sameSelection(last.schedules, schedules)))) {
    const messages = [...last.messages, text];
    const combined = messages.join('\n');
    const files = [...(last.files || []), ...(withMessage(attached, last.messages.length) || [])];
    if (messages.length <= MAX_TASKS && combined.length <= MAX_COMMAND_LENGTH && files.length <= MAX_ASSISTANT_FILES
      && (mode !== 'demo' || parseDemoLines(combined))) {
      return [...queue.slice(0, -1), { ...last, messages, ...(subjects?.length && { subjects }), ...(files.length && { files }) }];
    }
  }
  return [...queue, { ...createRequest([text], today, mode, scheduleIds, appLanguage, subjects, withMessage(attached, 0)), chatId,
    ...(guestConfirmedAt != null && { guestConfirmedAt }),
    ...(liveGrants && { liveGrants }),
    ...(schedules && { schedules }), ...(repeat && { repeat }), ...(replyLanguage && { replyLanguage }) }];
}

const turnFor = ({ id, messages, scheduleIds, files, version, today }) => ({
  id, messages, scheduleIds, ...([CHAT_CONTEXT_CONSENT, DIALOGUE_CONSENT].includes(version) && { today }),
  ...(files && { files: fileTurn(files) }),
});

export function sendAssistantMessage(session, text, mode, scheduleIds, appLanguage, repeat, subjects, files, options) {
  const replyLanguage = mode === 'demo' ? undefined : session.replyLanguage || undefined;
  const language = !files?.length && !repeat && mode !== 'demo'
    && session.turns.at(-1)?.answer?.kind !== 'question' && requestedReplyLanguage(text);
  if (language) {
    const turn = { id: randomUUID(), messages: [text], scheduleIds, status: 'language_changed', language };
    return { turns: [...session.turns, turn], updatedAt: Date.now(), replyLanguage: language };
  }
  const queue = enqueueMessage(session.queue, text, mode, scheduleIds, appLanguage, subjects, files, session.chatId,
    { ...options, repeat, replyLanguage, lastTurnId: session.turns.at(-1)?.id });
  const turn = turnFor(queue.at(-1));
  const turns = queue.length > session.queue.length ? [...session.turns, turn]
    : session.turns.map(entry => entry.id === turn.id ? turn : entry);
  return { queue, turns, updatedAt: Date.now() };
}

function clarifyClass(chat, item, scheduleId) {
  if (item.version !== CHAT_CONTEXT_CONSENT || item.repeat || item.attempts || item.files?.length || item.messages.length !== 1
    || chat.drafts?.length !== 1 || chat.drafts[0].operation !== 'addClass' || chat.files?.length) return;
  const previous = previousChatTurn(chat, item);
  if (!previous?.today || previous.id !== chat.requestId || previous.reply?.length !== 1
    || !sameChatSchedules(previous.scheduleIds, item.scheduleIds, scheduleId)) return;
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
export function updateRequestChat(session, item, transform) {
  const chat = requestChat(session, item);
  if (chat === session) return transform(session);
  const { queue, ...changes } = transform({ ...chat, queue: session.queue, aliases: session.aliases });
  const latest = changes.turns?.at(-1);
  if (latest?.id === item.id && latest?.answer?.kind === 'question') changes.unreadQuestion = true;
  return { queue, chats: session.chats.map(entry => entry === chat ? { ...chat, ...changes } : entry) };
}

export function retryAssistantRequest(session, request, guestConfirmedAt, renew) {
  if (!session.queue.includes(request)) return {};
  const id = renew ? randomUUID() : request.id;
  const next = { ...request, id, guestConfirmedAt, error: null, retryAt: null, retryable: undefined };
  if (renew) delete next.receiptExpiresAt;
  return updateRequestChat(session, request, chat => ({
    queue: chat.queue.map(item => item === request ? next : item),
    ...(renew && { turns: chat.turns.map(turn => turn.id === request.id ? { ...turn, id } : turn) }),
  }));
}

export function reopenAssistantReply(session, turn) {
  const id = randomUUID();
  // Style suggestions are seeded by the draft ID. Created tasks and classes need fresh IDs.
  const drafts = turn.reply.map(draft => draft.operation === 'styleClasses' ? draft : { ...draft, id: randomUUID() });
  const copy = { id, messages: turn.messages, scheduleIds: turn.scheduleIds, sourceId: turn.sourceId || turn.id,
    reply: turn.reply, files: turn.files, today: turn.today, proposals: turn.proposals };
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
  deleteLocalAttachmentCaches(files.map(item => item.file)).catch(() => recordLog('warn', 'AI assistant file cleanup failed'));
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
  const files = item.files?.map((file, index) => {
    const ref = 'f' + (index + 1);
    const summary = result.files?.find(entry => entry.ref === ref)?.summary;
    const proposalIndex = result.tasks.findIndex(task => task.operation === 'importSchedule' && task.files.includes(ref));
    return { ...file, ...(summary && { summary }), ...(proposalIndex >= 0 && { schedule: true, proposalIndex }) };
  }) || [];
  const tasks = result.tasks.flatMap((task, proposalIndex) => task.operation === 'importSchedule' ? [] : [{
    ...task, ...(item.version === DIALOGUE_CONSENT && { proposalIndex }),
    ...(task.files && { files: task.files.map(ref => byRef.get(ref).id) }),
  }]);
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
  const queue = session.queue.filter(entry => entry.id !== item.id);
  const proposals = item.version === DIALOGUE_CONSENT ? assistantProposals(result.tasks, item.schedules) : null;
  const ids = item.scheduleIds || [schedule.id];
  const answered = turn => {
    if (turn.id !== item.id) return turn;
    const described = turn.files?.map((file, index) => {
      const summary = files[index]?.summary;
      return summary ? { ...file, summary } : file;
    });
    return { ...turn, ...(described && { files: described }), ...(proposals?.length && { proposals }),
      ...(result.reply && { answer: result.reply }) };
  };
  if (result.reply) {
    const selected = session.selectedIds || [schedule.id];
    const reuseFiles = result.reply.kind === 'question' && files.length && !session.attached?.length
      && selected.length === ids.length && selected.every(id => ids.includes(id))
      && session.turns.at(-1)?.id === item.id && !session.text && !session.transcript;
    // Keep pending attachments visible and removable in the composer. A later message must not inherit them.
    if (!files.length || reuseFiles) return {
      queue, turns: session.turns.map(answered), ...(reuseFiles && { attached: files }),
    };
  }
  if (item.messages.length === 1 && tasks.length === 1 && tasks[0].operation === 'addClass') {
    const range = classTimeRange(item.messages[0]);
    if (range && (!tasks[0].start || tasks[0].start === range.start) && (!tasks[0].end || tasks[0].end === range.end)) {
      tasks[0] = { ...tasks[0], ...range };
    }
  }
  // A request without an explicit selection belongs to the schedule that owns its queue.
  const automatic = !item.scheduleIds;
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
  const available = schedules.filter(canUseAssistantSchedule);
  const destinations = available.filter(entry => ids.includes(entry.id)).map(prepare);
  const others = available.filter(entry => !ids.includes(entry.id)).map(prepare);
  const review = {
    prompts: item.messages, requestId: result.requestId, files,
    drafts: tasks.map(({ schedule: index, ...task }) => {
      const options = destinations.map(assign => assign(task));
      const matches = options.filter(option => option.matches);
      const alternatives = matches.length ? [] : others.map(assign => assign(task)).filter(option => option.matches);
      const elsewhere = alternatives.map(option => option.draft.scheduleId);
      const named = index != null && item.schedules?.[index] && options.find(option => option.draft.scheduleId === ids[index]);
      const choose = !named && automatic && elsewhere.length > 0;
      const selected = named || (!choose && ids.length === 1 ? options[0] : matches.length === 1 ? matches[0] : null);
      const draft = selected?.draft || options[0]?.draft || assignAssistantDraft(task, schedule, [], lang);
      return { ...draft, scheduleIds: choose ? [...ids, ...elsewhere] : ids, scheduleId: selected?.draft.scheduleId ?? null,
        ...(!choose && elsewhere.length && { elsewhere }) };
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
    queue,
    turns: session.turns.map(turn => {
      if (revise && turn === original) return { ...turn, status: 'revised' };
      const updated = answered(turn);
      return turn.id === item.id && reply.length ? { ...updated, reply } : updated;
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
      ...(item.schedules && { schedules: item.schedules }),
      ...(item.liveGrants && { liveGrants: item.liveGrants }),
      ...(item.guestConfirmedAt != null && { guestConfirmedAt: item.guestConfirmedAt }),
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
  } else if (error.retryable !== false && (isAssistantInterrupted(code) || code === 'busy') && item.attempts < 6) {
    const backoff = Math.min(300_000, 5000 * 2 ** (item.attempts - 1));
    retryAt = Date.now() + Math.max(backoff, error.retryAfterMs || 0);
  }
  return { queue: queue.map(entry => entry.id === item.id ? { ...item, error: code, retryAt, retryable: error.retryable } : entry) };
}

async function deliver(store, uid, schedule, lang, item, controller, schedules, previouslyUncertain) {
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
      ...([PREVIOUS_CHAT_CONSENT, DIALOGUE_CONSENT].includes(item.version) && { contextConsent: item.version }),
      mode, today, requestId: id, adult: true, consent: true,
      ...(item.context && { context: item.context }), ...(item.replyLanguage && { replyLanguage: item.replyLanguage }),
      ...(item.updates === false && { updates: false }),
      ...(item.appLanguage && { appLanguage: item.appLanguage }), ...(item.subjects && { subjects: item.subjects }),
      ...(item.schedules && { schedules: item.schedules }),
      ...(item.files && { files: item.files }),
    }, item.attempts, item.receiptExpiresAt);
    if (controller.signal.aborted) return;
    // Publish the reply before the balance. The last paid response is still reviewable at zero.
    const saved = store.change(session => updateRequestChat(session, item,
      chat => complete(chat, item, result, schedule, item.replyLanguage || item.appLanguage || lang, schedules)));
    assistantQuota.publish(uid, premium, result.quota, balance.quotaRevision);
    await saved;
  } catch (error) {
    if (controller.signal.aborted && !timedOut) return;
    if (error.message === 'paused') assistantQuota.pause(uid);
    else if (error.status === 503 && error.deliveryUncertain) assistantQuota.refreshAfterRequest(uid);
    else if (error.quota) assistantQuota.publish(uid, premium, error.quota, balance.quotaRevision);
    const uncertain = error.message !== 'exhausted' && (previouslyUncertain || error.deliveryUncertain);
    const failed = uncertain ? item : { ...item, receiptExpiresAt: undefined };
    // Recovery can produce a different answer. Splitting an already paid batch would charge each part again.
    const reason = uncertain && ['empty', 'rejected', 'incomplete'].includes(error.message)
      ? { message: 'unavailable', retryable: false } : error;
    await store.change(session => updateRequestChat(session, item, chat => failure(chat, failed, reason)));
    if (item.messages.length === 1 && ['empty', 'rejected'].includes(reason.message)) releaseAssistantFiles(item.files);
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

export function canDeliverAssistantRequest(item, schedule, schedules) {
  return (item.scheduleIds || [schedule.id]).every((id, index) => {
    const current = schedules.find(target => target.id === id);
    if (!canUseAssistantSchedule(current)) return false;
    const approved = item.schedules?.[index]?.operations ?? item.liveGrants?.[index];
    if (!current.liveCode) return !approved;
    return item.mode === 'demo' || sameSelection(approved, liveAssistantOperations(current));
  });
}

export function deliverNext(store, uid, schedule, lang, schedules = [schedule], background = false) {
  if (background && (uid === GUEST_AI_OWNER || schedule.liveCode)) return;
  const { session, sending, storageError } = store.snapshot();
  if (!session || sending || storageError) return;
  const { queue } = session;
  const targets = background ? schedules.filter(entry => !entry.liveCode) : schedules;
  const available = entry => canDeliverAssistantRequest(entry, schedule, targets);
  const item = nextAssistantRequest(background ? queue.filter(available) : queue, uid);
  if (!item) return;
  if (assistantDeliveryExpired(item)) return store.change({
    queue: queue.map(entry => entry === item ? { ...entry, error: 'delivery_expired', retryAt: null } : entry),
  });
  if (!available(item)) return store.change({
    queue: queue.map(entry => entry === item ? { ...entry, error: 'schedule_missing', retryAt: null } : entry),
  });
  const chat = requestChat(session, item);
  if (!item.attempts) {
    const clarified = clarifyClass({ ...chat, queue }, item, schedule.id);
    if (clarified) return store.change(updateRequestChat(session, item, () => clarified));
  }
  const controller = new AbortController();
  store.controller = controller;
  store.update({ sending: item.id });
  const claim = async () => {
    // A retry must match the original request, including its history.
    const history = !item.attempts && await assistantContext(chat, item, async page => {
      if (!controller.signal.aborted) return loadAssistantPage(uid, schedule.id, page, chat.chatId);
    }, schedule.id);
    // A message may have been grouped, cancelled or edited while an older page was loading.
    const current = store.snapshot();
    if (controller.signal.aborted || current.storageError || !current.session.queue.includes(item)
      || requestChat(current.session, item)?.turns !== chat.turns) return;
    // Persist the deadline before sending so an interrupted app cannot unknowingly pay again after receipt expiry.
    const claimed = { ...item, ...history, attempts: item.attempts + 1, error: null, retryAt: null,
      ...(item.mode !== 'demo' && { updates: !item.attempts || item.updates === true,
        receiptExpiresAt: item.receiptExpiresAt ?? Date.now() + RECEIPT_TTL_MS }) };
    const saved = await store.change({ queue: current.session.queue.map(entry => entry === item ? claimed : entry) });
    if (saved) return claimed;
  };
  // The server permits only one active draft request per account, across all schedules.
  const job = Promise.all([deliveries.get(uid), claim()]).then(([, claimed]) => {
    if (claimed && !controller.signal.aborted) return deliver(store, uid, schedule, lang, claimed, controller, targets, !!item.receiptExpiresAt);
  }).finally(() => {
    if (deliveries.get(uid) === job) deliveries.delete(uid);
    store.controller = null;
    store.update({ sending: null });
  });
  deliveries.set(uid, job);
  return job;
}
