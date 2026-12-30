import Constants from 'expo-constants';
import { randomUUID } from 'expo-crypto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  isClassChange, isSubjectChange, MAX_CLASS_SHIFT_MINUTES, MAX_COMMAND_LENGTH, MAX_SUBJECTS, MAX_TASKS,
  CHAT_CONTEXT_CONSENT, DIALOGUE_CONSENT, LIVE_CLASS_OPERATIONS, PREVIOUS_CHAT_CONSENT, TASK_ASSISTANT_CONSENT,
  validAssistantActions, validAssistantReply, validAssistantSchedules, validChatContext, validStyleMix, validTaskUpdate,
} from '../../shared/taskAssistantContract.cjs';
import { validPatternRequest } from '../../shared/classPatternContract.cjs';
import { MAX_ASSISTANT_FILES, validAssistantFile, validMessageFiles } from '../utils/assistantFiles';
import { recordLog } from '../utils/appLog';
import { aiFailureCode } from './aiDiagnostics';
import { GUEST_AI_OWNER } from './aiQuota';

// Earlier versions recorded the first send without requiring a separate confirmation.
export const CHAT_PERMISSION = DIALOGUE_CONSENT + ':confirmed';
// A review can include one more task or class attachment for each file left unassigned by the model.
export const MAX_REVIEW_DRAFTS = MAX_TASKS + MAX_ASSISTANT_FILES;
const prefix = uid => 'task_assistant:' + encodeURIComponent(uid) + ':';
const keyFor = (uid, scheduleId) => prefix(uid) + encodeURIComponent(scheduleId);
const PAGE_SIZE = 16;
const pageKey = (key, page, chatId) => chatId && chatId !== 'legacy'
  ? key + ':chat:' + encodeURIComponent(chatId) + ':page:' + page
  : key + ':page:' + page;
const writes = new Map();
const deleted = new Set();
const sessions = new Map();
// A message may consist of attached files alone.
const validMessages = (messages, files) => Array.isArray(messages) && messages.length > 0 && messages.length <= MAX_TASKS
  && messages.every((text, index) => typeof text === 'string' && (text.trim() || files?.some(file => file.message === index)))
  && messages.join('\n').length <= MAX_COMMAND_LENGTH;
const validProposalIndex = index => Number.isInteger(index) && index >= 0 && index < MAX_TASKS;
const validProposalIndexes = indexes => indexes === undefined
  || (Array.isArray(indexes) && indexes.length <= MAX_TASKS && indexes.every(validProposalIndex));
const validFiles = files => Array.isArray(files) && files.length <= MAX_ASSISTANT_FILES
  && files.every(file => validAssistantFile(file) && (file.proposalIndex === undefined || validProposalIndex(file.proposalIndex)));
// Files the user has not placed yet keep a review open after its drafts are saved.
const validReview = (drafts, files) => Array.isArray(drafts) && (drafts.length > 0 || files?.length > 0)
  && drafts.length <= MAX_REVIEW_DRAFTS && drafts.every(validDraft);
const validFileIds = ids => Array.isArray(ids) && ids.length <= MAX_ASSISTANT_FILES && ids.every(id => typeof id === 'string');
const validTurnFiles = files => files == null || (Array.isArray(files) && files.length <= MAX_ASSISTANT_FILES
  && files.every(file => Number.isInteger(file?.message) && typeof file.mimeType === 'string' && typeof file.name === 'string'));

function validScheduleIds(ids) {
  return Array.isArray(ids) && ids.length > 0 && ids.every(id => typeof id === 'string' && id);
}

const knownConsent = version => [TASK_ASSISTANT_CONSENT, PREVIOUS_CHAT_CONSENT, CHAT_CONTEXT_CONSENT, DIALOGUE_CONSENT].includes(version);
const validLanguage = value => value === 'uk' || value === 'en';

function validRequest(request) {
  return knownConsent(request?.version) && typeof request.id === 'string'
    && (request.guestConfirmedAt == null || Number.isSafeInteger(request.guestConfirmedAt))
    && (request.receiptExpiresAt == null || Number.isSafeInteger(request.receiptExpiresAt))
    && (!request.context || validChatContext(request.context, request.messages, request.version))
    && (request.replyLanguage == null || validLanguage(request.replyLanguage))
    && /^\d{4}-\d{2}-\d{2}$/.test(request.today) && [undefined, 'demo', 'live'].includes(request.mode)
    && [undefined, 'uk', 'en'].includes(request.appLanguage)
    && (request.scheduleIds == null || validScheduleIds(request.scheduleIds))
    && (!request.schedules || (request.version === DIALOGUE_CONSENT
      && request.schedules.length === (request.scheduleIds?.length ?? 1)
      && validAssistantSchedules(request.schedules, request.subjects)))
    && (!request.liveGrants || (!request.schedules && Array.isArray(request.liveGrants)
      && request.liveGrants.length === request.scheduleIds?.length
      && request.liveGrants.every(keys => keys == null || (Array.isArray(keys) && keys.every(key => LIVE_CLASS_OPERATIONS.includes(key))))))
    && (request.subjects == null || (Array.isArray(request.subjects) && request.subjects.length <= MAX_SUBJECTS
      && request.subjects.every(name => typeof name === 'string' && name.trim() && name.length <= 80)))
    && validMessageFiles(request.files, request.messages) && validMessages(request.messages, request.files)
    && Number.isInteger(request.attempts) && request.attempts >= 0;
}

function validDraft(draft) {
  if (!draft?.id || typeof draft.text !== 'string' || draft.text.length > 10000) return false;
  if (draft.proposalIndex !== undefined && !validProposalIndex(draft.proposalIndex)) return false;
  if ([draft.subjectName, draft.subjectMention].some(value => value != null
    && (typeof value !== 'string' || !value.trim() || value.length > 80))) return false;
  if (draft.scheduleIds != null && !validScheduleIds(draft.scheduleIds)) return false;
  if (draft.files != null && !validFileIds(draft.files)) return false;
  if (draft.operation === 'attachToClass') {
    return Array.isArray(draft.files) && (draft.subjectId == null || typeof draft.subjectId === 'string')
      && Number.isSafeInteger(draft.attachedAt) && draft.text.length <= 80;
  }
  if (draft.operation === 'renameClass') return typeof draft.target === 'string' && draft.text.length <= 80;
  if (draft.operation === 'styleClasses') {
    return (draft.mix === undefined || validStyleMix(draft.mix))
      && Array.isArray(draft.styles) && draft.styles.length > 0 && draft.styles.length <= MAX_SUBJECTS
      && draft.styles.every(style => typeof style?.subject === 'string' && typeof style.icon === 'string'
        && (style.pattern == null || validPatternRequest(style.pattern))
        && typeof style.tone === 'string' && (style.picture == null || typeof style.picture === 'string'));
  }
  if (isClassChange(draft)) {
    if (draft.operation === 'shiftClass' && !(typeof draft.shiftMinutes === 'string'
      ? draft.shiftMinutes.length <= 4
      : Number.isInteger(draft.shiftMinutes) && draft.shiftMinutes !== 0 && Math.abs(draft.shiftMinutes) <= MAX_CLASS_SHIFT_MINUTES)) return false;
    return [draft.start, draft.end, draft.date, draft.fromDate, draft.room, draft.newName].every(value => value == null || typeof value === 'string')
      && (draft.date == null || /^\d{4}-\d{2}-\d{2}$/.test(draft.date))
      && (draft.newName?.length || 0) <= 80 && (draft.room?.length || 0) <= 80;
  }
  if (draft.operation === 'updateTask') return typeof draft.target === 'string' && !!draft.changes && validTaskUpdate(draft.changes);
  if (!['create', 'edit', 'move'].includes(draft.operation)) return false;
  if (draft.operation !== 'create') return typeof draft.target === 'string';
  if (draft.classDraft && (draft.classDraft.operation !== 'addClass' || !validDraft(draft.classDraft))) return false;
  return Number.isInteger(draft.estimatedMinutes) && draft.estimatedMinutes >= 5 && draft.estimatedMinutes <= 240
    && ['low', 'normal', 'high'].includes(draft.priority) && ['easy', 'normal', 'hard'].includes(draft.difficulty)
    && Array.isArray(draft.subtasks) && draft.subtasks.length <= 4 && draft.subtasks.every(step => typeof step === 'string');
}

function validResult(result) {
  return typeof result?.name === 'string' && typeof result.scheduleId === 'string'
    && validProposalIndexes(result.proposalIndexes)
    && Array.isArray(result.changes) && result.changes.every(change => typeof change?.text === 'string'
      && (change.files == null || (Array.isArray(change.files) && change.files.every(name => typeof name === 'string')))
      && (isClassChange(change) || isSubjectChange(change) || ['create', 'edit', 'move', 'attachToClass'].includes(change.operation)
        || (change.operation === 'updateTask' && change.changes && validTaskUpdate(change.changes))));
}

function readTurns(turns) {
  const valid = turn => typeof turn?.id === 'string' && validTurnFiles(turn.files) && validMessages(turn.messages, turn.files)
    && (turn.scheduleIds == null || validScheduleIds(turn.scheduleIds))
    && (turn.reply == null || (turn.reply.length <= MAX_TASKS && validReview(turn.reply)))
    && (turn.answer == null || validAssistantReply(turn.answer))
    && (turn.proposals == null || validAssistantActions(turn.proposals))
    && validProposalIndexes(turn.imported)
    && (turn.results == null || (Array.isArray(turn.results) && turn.results.every(validResult)));
  if (!Array.isArray(turns) || !turns.every(valid)) throw new Error('invalid-chat');
  return turns;
}

function restoreTurns(stored, session) {
  if (stored?.turns != null) return readTurns(stored.turns);
  const pending = [session, ...session.reviews].filter(item => item.requestId && item.prompts.length);
  const history = Array.isArray(stored?.history) ? stored.history.filter(text => validMessages([text])).reverse() : [];
  // The old newest-first list also included prompts still under review.
  for (const message of pending.flatMap(item => item.prompts).reverse()) {
    if (history.at(-1) !== message) break;
    history.pop();
  }
  return [
    ...history.map((text, i) => ({ id: 'legacy-' + i, messages: [text] })),
    ...pending.map(item => ({ id: item.requestId, messages: item.prompts, scheduleIds: item.drafts?.[0]?.scheduleIds })),
    ...session.queue.map(({ id, messages, scheduleIds }) => ({ id, messages, scheduleIds })),
  ];
}

export async function loadAssistantPage(uid, scheduleId, page, chatId) {
  try {
    const raw = await AsyncStorage.getItem(pageKey(keyFor(uid, scheduleId), page, chatId));
    return readTurns(JSON.parse(raw));
  } catch (error) {
    recordLog('error', 'AI assistant history read failed', { code: aiFailureCode(error) });
    throw error;
  }
}

function readChat(stored, queue) {
  const drafts = stored?.drafts;
  const files = validFiles(stored?.files) ? stored.files : null;
  const reviewing = validReview(drafts, files);
  // The original message can be file-only even after a partial save has moved its file to the library.
  const promptFiles = (id, pending) => stored?.turns?.find(turn => turn?.id === id)?.files ?? pending;
  const batch = stored?.batch;
  const chat = {
    chatId: stored?.chatId || 'legacy',
    replyLanguage: validLanguage(stored?.replyLanguage) ? stored.replyLanguage : null,
    updatedAt: Number.isSafeInteger(stored?.updatedAt) && Math.abs(stored.updatedAt) <= 8.64e15 ? stored.updatedAt : null,
    storedTurns: stored?.storedTurns === true,
    unreadQuestion: stored?.unreadQuestion === true,
    title: typeof stored?.title === 'string' ? stored.title : '',
    archive: Number.isSafeInteger(stored?.archive) && stored.archive > 0 ? stored.archive : 0,
    batchRequestId: typeof stored?.batchRequestId === 'string' ? stored.batchRequestId : null,
    selectedIds: validScheduleIds(stored?.selectedIds) ? stored.selectedIds : null,
    batchScheduleId: typeof stored?.batchScheduleId === 'string' ? stored.batchScheduleId : null,
    prompts: validMessages(stored?.prompts, promptFiles(stored?.requestId, files)) ? stored.prompts : [],
    reviews: Array.isArray(stored?.reviews) ? stored.reviews.filter(review => (review?.files == null || validFiles(review.files))
      && validReview(review?.drafts, review.files) && validMessages(review.prompts, promptFiles(review.requestId, review.files))
      && typeof review.requestId === 'string') : [],
    transcript: typeof stored?.transcript === 'string' ? stored.transcript.slice(0, 10000) : null,
    text: typeof stored?.text === 'string' ? stored.text.slice(0, MAX_COMMAND_LENGTH) : '',
    stylePrompt: typeof stored?.stylePrompt === 'string' ? stored.stylePrompt.slice(0, MAX_COMMAND_LENGTH) : null,
    attached: validFiles(stored?.attached) ? stored.attached : [],
    requestId: typeof stored?.requestId === 'string' ? stored.requestId : null,
    drafts: reviewing ? drafts : null,
    files: reviewing ? files : null,
    batch: Array.isArray(batch) && batch.length && batch.length <= MAX_REVIEW_DRAFTS
      && batch.every(task => typeof task?.id === 'string' && Number.isSafeInteger(task.updatedAt)) ? batch : null,
  };
  return { ...chat, turns: restoreTurns(stored, { ...chat, queue }) };
}

export function chatTitle(chat) {
  const first = chat.turns[0];
  return ((chat.storedTurns || chat.archive) && chat.title) || first?.messages.find(Boolean) || first?.files?.[0]?.name || chat.stylePrompt
    || chat.text.trim() || chat.transcript || chat.attached[0]?.name;
}

export function switchAssistantChat(session, target) {
  if (session.chatId === target?.chatId) return {};
  const { chats: previous, queue, launch, aliases, introduced, guestPermissionAt, voiceLocale, voiceIntro, voiceNotice, devLive, ...chat } = session;
  const chats = previous.filter(entry => entry.chatId !== target?.chatId);
  const title = chatTitle(session);
  if (title || session.turns.length || session.archive) {
    chats.unshift({ ...chat, title: title?.slice(0, 100) });
  }
  return { ...(target || readChat({ chatId: randomUUID() }, [])), unreadQuestion: false, chats };
}

export async function loadAssistantSession(uid, scheduleId) {
  const key = keyFor(uid, scheduleId);
  await writes.get(key)?.catch(() => {});
  const stored = JSON.parse(await AsyncStorage.getItem(key));
  const queue = stored?.queue ?? [];
  if (!Array.isArray(queue) || !queue.every(validRequest)) throw new Error('invalid-queue');
  const chats = stored?.chats ?? [];
  if (!Array.isArray(chats) || chats.some(chat => typeof chat?.chatId !== 'string' || !chat.chatId || !Array.isArray(chat.turns))) {
    throw new Error('invalid-chat');
  }
  const ids = new Set([stored?.chatId ?? 'legacy', ...chats.map(chat => chat.chatId)]);
  if (ids.size !== chats.length + 1 || queue.some(item => !ids.has(item.chatId ?? 'legacy'))) throw new Error('invalid-chat');
  return {
    ...readChat(stored, queue), queue,
    chats: chats.map(chat => readChat(chat, queue)),
    launch: stored?.launch,
    voiceLocale: typeof stored?.voiceLocale === 'string' ? stored.voiceLocale : null,
    voiceIntro: knownConsent(stored?.voiceIntro) ? stored.voiceIntro : null,
    voiceNotice: stored?.voiceNotice === true,
    ...(uid === GUEST_AI_OWNER && Number.isSafeInteger(stored?.guestPermissionAt) && { guestPermissionAt: stored.guestPermissionAt }),
    introduced: [CHAT_PERMISSION, TASK_ASSISTANT_CONSENT].includes(stored?.introduced) ? stored.introduced : null,
    devLive: stored?.devLive === true || (!stored && typeof __DEV__ !== 'undefined' && __DEV__
      && require('../config/scheduleRecognition').recognitionDebug),
    aliases: Array.isArray(stored?.aliases) ? stored.aliases.filter(alias => typeof alias?.name === 'string'
      && alias.name.length <= 32 && alias.subjectId).slice(0, 100) : [],
  };
}

async function openSession(uid, scheduleId) {
  const session = await loadAssistantSession(uid, scheduleId);
  if (session.launch === Constants.sessionId) return session;
  return { ...session, ...switchAssistantChat(session), launch: Constants.sessionId };
}

async function persistSession(key, session) {
  // Completed conversations need only their title and date on startup and while typing.
  const pending = new Set(session.queue?.map(item => item.chatId ?? 'legacy'));
  const closed = session.chats?.filter(chat => chat.turns.length && !chat.drafts && !pending.has(chat.chatId));
  if (closed?.length) {
    for (const chat of closed) {
      await AsyncStorage.setItem(pageKey(key, 'closed', chat.chatId), JSON.stringify(chat.turns));
    }
    session = { ...session, chats: session.chats.map(chat => closed.includes(chat)
      ? { ...chat, turns: [], storedTurns: true } : chat) };
  }
  // Write immutable pages before publishing their index. A failed write leaves the previous chat readable.
  if (session.turns?.length >= PAGE_SIZE * 2) {
    const active = new Set([session.requestId, session.batchRequestId,
      ...session.queue.map(item => item.id), ...session.reviews.map(item => item.requestId)]);
    const page = session.turns.slice(0, PAGE_SIZE);
    if (!page.some(turn => active.has(turn.id))) {
      const archive = session.archive + 1;
      await AsyncStorage.setItem(pageKey(key, archive, session.chatId), JSON.stringify(page));
      session = { ...session, title: chatTitle(session)?.slice(0, 100), archive, turns: session.turns.slice(PAGE_SIZE) };
    }
  }
  await AsyncStorage.setItem(key, JSON.stringify(session));
  return session;
}

export function saveAssistantSession(uid, scheduleId, session) {
  if (deleted.has(uid)) return Promise.reject(new Error('account-deleted'));
  const key = keyFor(uid, scheduleId);
  const previous = writes.get(key) || Promise.resolve();
  const write = previous.catch(() => {}).then(() => persistSession(key, session));
  writes.set(key, write);
  return write.finally(() => {
    if (writes.get(key) === write) writes.delete(key);
  });
}

// Only the composer, delivery queue and open reviews own temporary files. Saved
// turns contain descriptions and references to files now owned by the library.
function collectPendingFiles(session, files) {
  const list = value => Array.isArray(value) ? value : [];
  const collect = entries => {
    for (const entry of list(entries)) {
      if (!validAssistantFile(entry)) continue;
      const { file } = entry;
      if (file.storageMode === 'local' && !file.storagePath) files.set(file.id, file);
    }
  };
  for (const item of list(session?.queue)) collect(item?.files);
  for (const chat of [session, ...list(session?.chats)]) {
    collect(chat?.attached);
    collect(chat?.files);
    for (const review of list(chat?.reviews)) collect(review?.files);
  }
}

export async function clearAccountAssistant(uid, preserve) {
  if (!uid) return;
  deleted.add(uid);
  const files = new Map();
  for (const [key, store] of sessions) {
    if (key.startsWith(prefix(uid))) {
      store.disposed = true;
      store.controller?.abort();
      collectPendingFiles(store.snapshot().session, files);
      sessions.delete(key);
    }
  }
  const matches = key => key.startsWith(prefix(uid));
  await Promise.allSettled([...writes.keys()].filter(matches).map(key => writes.get(key)));
  const keys = (await AsyncStorage.getAllKeys()).filter(matches);
  for (const key of keys) {
    if (key.slice(prefix(uid).length).includes(':')) continue;
    const raw = await AsyncStorage.getItem(key);
    try {
      collectPendingFiles(JSON.parse(raw), files);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      recordLog('warn', 'AI assistant chat unreadable during cleanup');
    }
  }
  if (files.size) {
    if (!preserve && uid !== GUEST_AI_OWNER) {
      const copies = await require('../utils/storage').getLocalScheduleCopies();
      preserve = { schedules: copies.flatMap(data => data.schedules || []),
        fileLibrary: copies.flatMap(data => data.global?.fileLibrary || []) };
    }
    await require('./attachmentService').deleteLocalAttachmentCaches([...files.values()], preserve);
  }
  if (keys.length) await AsyncStorage.multiRemove(keys);
}

export async function clearGuestAssistant(preserve) {
  try {
    await clearAccountAssistant(GUEST_AI_OWNER, preserve);
  } finally {
    deleted.delete(GUEST_AI_OWNER);
  }
}

// The chat and background delivery edit the same snapshot, even while a request is in flight.
export function assistantSession(uid, scheduleId) {
  const key = keyFor(uid, scheduleId);
  if (sessions.has(key)) return sessions.get(key);
  let state = { session: null, storageError: false, sending: null };
  const listeners = new Set();
  const update = patch => {
    state = { ...state, ...patch };
    listeners.forEach(notify => notify());
  };
  const store = {
    snapshot: () => state,
    update,
    async retryStorage() {
      if (!store.unreadable) return store.change({});
      try {
        const session = await openSession(uid, scheduleId);
        if (!store.unreadable) return;
        const temporary = state.session;
        const text = [session.text, temporary.text].filter(Boolean).join('\n');
        const transcript = [session.transcript, temporary.transcript].filter(Boolean).join('\n');
        if (text.length > MAX_COMMAND_LENGTH || transcript.length > 10000) return;
        store.unreadable = false;
        if (!temporary.text && !temporary.transcript) update({ session, storageError: false });
        else await store.change({ ...session, text, transcript: transcript || null });
      } catch (error) {
        recordLog('error', 'AI assistant storage retry failed', { code: aiFailureCode(error) });
        update({ storageError: true });
      }
    },
    subscribe(notify) {
      if (!store.disposed && !deleted.has(uid)) sessions.set(key, store);
      listeners.add(notify);
      if (!state.session && !store.loading) {
        store.loading = openSession(uid, scheduleId).then(session => update({ session }), error => {
          recordLog('error', 'AI assistant storage read failed', { code: aiFailureCode(error) });
          store.unreadable = true;
          update({ storageError: true, session: { ...readChat(null, []), aliases: [], queue: [], chats: [] } });
        });
      }
      return () => {
        listeners.delete(notify);
        if (!listeners.size && sessions.get(key) === store) {
          store.controller?.abort();
          sessions.delete(key);
        }
      };
    },
    async change(patch) {
      if (store.disposed) return false;
      const current = state.session;
      const session = { ...current, ...(typeof patch === 'function' ? patch(current) : patch) };
      update({ session });
      if (store.unreadable) return false;
      try {
        const saved = await saveAssistantSession(uid, scheduleId, session);
        if (state.session === session && (state.storageError || saved !== session)) {
          update({ session: saved, storageError: false });
        }
        return true;
      } catch {
        if (!state.storageError) recordLog('error', 'AI assistant storage write failed');
        if (state.session === session) update({ storageError: true });
        return false;
      }
    },
  };
  sessions.set(key, store);
  return store;
}
