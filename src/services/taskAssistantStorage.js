import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  isClassChange, isSubjectChange, MAX_COMMAND_LENGTH, MAX_SUBJECTS, MAX_TASKS, TASK_ASSISTANT_CONSENT,
} from '../../functions/src/taskAssistantContract.cjs';
import { MAX_ASSISTANT_FILES, validAssistantFile, validMessageFiles } from '../utils/assistantFiles';

const prefix = uid => 'task_assistant:' + encodeURIComponent(uid) + ':';
const keyFor = (uid, scheduleId) => prefix(uid) + encodeURIComponent(scheduleId);
const PAGE_SIZE = 16;
const pageKey = (key, page) => key + ':page:' + page;
const writes = new Map();
const deleted = new Set();
const sessions = new Map();
// A message may consist of attached files alone.
const validMessages = (messages, files) => Array.isArray(messages) && messages.length > 0 && messages.length <= MAX_TASKS
  && messages.every((text, index) => typeof text === 'string' && (text.trim() || files?.some(file => file.message === index)))
  && messages.join('\n').length <= MAX_COMMAND_LENGTH;
const validFiles = files => Array.isArray(files) && files.length <= MAX_ASSISTANT_FILES && files.every(validAssistantFile);
// Files the user has not placed yet keep a review open after its drafts are saved.
const validDrafts = (drafts, files) => Array.isArray(drafts) && (drafts.length > 0 || files?.length > 0)
  && drafts.length <= MAX_TASKS && drafts.every(validDraft);
const validFileIds = ids => Array.isArray(ids) && ids.length <= MAX_ASSISTANT_FILES && ids.every(id => typeof id === 'string');
const validTurnFiles = files => files == null || (Array.isArray(files) && files.length <= MAX_ASSISTANT_FILES
  && files.every(file => Number.isInteger(file?.message) && typeof file.mimeType === 'string' && typeof file.name === 'string'));

function validScheduleIds(ids) {
  return Array.isArray(ids) && ids.length > 0 && ids.every(id => typeof id === 'string' && id);
}

function validRequest(request) {
  return request?.version === TASK_ASSISTANT_CONSENT && typeof request.id === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(request.today) && [undefined, 'demo', 'live'].includes(request.mode)
    && [undefined, 'uk', 'en'].includes(request.appLanguage)
    && (request.scheduleIds == null || validScheduleIds(request.scheduleIds))
    && (request.subjects == null || (Array.isArray(request.subjects) && request.subjects.length <= MAX_SUBJECTS
      && request.subjects.every(name => typeof name === 'string' && name.trim() && name.length <= 80)))
    && validMessageFiles(request.files, request.messages) && validMessages(request.messages, request.files)
    && Number.isInteger(request.attempts) && request.attempts >= 0;
}

function validDraft(draft) {
  if (!draft?.id || typeof draft.text !== 'string' || draft.text.length > 10000) return false;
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
    return Array.isArray(draft.styles) && draft.styles.length > 0 && draft.styles.length <= MAX_SUBJECTS
      && draft.styles.every(style => typeof style?.subject === 'string' && typeof style.icon === 'string'
        && typeof style.tone === 'string' && (style.picture == null || typeof style.picture === 'string'));
  }
  if (isClassChange(draft)) {
    return [draft.start, draft.end, draft.date, draft.fromDate, draft.room, draft.newName].every(value => value == null || typeof value === 'string')
      && (draft.date == null || /^\d{4}-\d{2}-\d{2}$/.test(draft.date))
      && (draft.newName?.length || 0) <= 80 && (draft.room?.length || 0) <= 80;
  }
  if (!['create', 'edit', 'move'].includes(draft.operation)) return false;
  if (draft.operation !== 'create') return typeof draft.target === 'string';
  if (draft.classDraft && (draft.classDraft.operation !== 'addClass' || !validDraft(draft.classDraft))) return false;
  return Number.isInteger(draft.estimatedMinutes) && draft.estimatedMinutes >= 5 && draft.estimatedMinutes <= 240
    && ['low', 'normal', 'high'].includes(draft.priority) && ['easy', 'normal', 'hard'].includes(draft.difficulty)
    && Array.isArray(draft.subtasks) && draft.subtasks.length <= 4 && draft.subtasks.every(step => typeof step === 'string');
}

function validResult(result) {
  return typeof result?.name === 'string' && typeof result.scheduleId === 'string'
    && Array.isArray(result.changes) && result.changes.every(change => typeof change?.text === 'string'
      && (change.files == null || (Array.isArray(change.files) && change.files.every(name => typeof name === 'string')))
      && (isClassChange(change) || isSubjectChange(change) || ['create', 'edit', 'move', 'attachToClass'].includes(change.operation)));
}

function readTurns(turns) {
  const valid = turn => typeof turn?.id === 'string' && validTurnFiles(turn.files) && validMessages(turn.messages, turn.files)
    && (turn.scheduleIds == null || validScheduleIds(turn.scheduleIds))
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

export async function loadAssistantPage(uid, scheduleId, page) {
  const raw = await AsyncStorage.getItem(pageKey(keyFor(uid, scheduleId), page));
  return readTurns(JSON.parse(raw));
}

export async function loadAssistantSession(uid, scheduleId) {
  const key = keyFor(uid, scheduleId);
  await writes.get(key)?.catch(() => {});
  const stored = JSON.parse(await AsyncStorage.getItem(key));
  const drafts = stored?.drafts;
  const files = validFiles(stored?.files) ? stored.files : null;
  const batch = stored?.batch;
  const queue = stored?.queue ?? [];
  if (!Array.isArray(queue) || !queue.every(validRequest)) throw new Error('invalid-queue');
  const session = {
    queue,
    archive: Number.isSafeInteger(stored?.archive) && stored.archive > 0 ? stored.archive : 0,
    batchRequestId: typeof stored?.batchRequestId === 'string' ? stored.batchRequestId : null,
    selectedIds: validScheduleIds(stored?.selectedIds) ? stored.selectedIds : null,
    batchScheduleId: typeof stored?.batchScheduleId === 'string' ? stored.batchScheduleId : null,
    prompts: validMessages(stored?.prompts, files) ? stored.prompts : [],
    reviews: Array.isArray(stored?.reviews) ? stored.reviews.filter(review => (review?.files == null || validFiles(review.files))
      && validDrafts(review?.drafts, review.files) && validMessages(review.prompts, review.files)
      && typeof review.requestId === 'string') : [],
    voiceLocale: typeof stored?.voiceLocale === 'string' ? stored.voiceLocale : null,
    voiceIntro: stored?.voiceIntro === TASK_ASSISTANT_CONSENT ? TASK_ASSISTANT_CONSENT : null,
    introduced: stored?.introduced === TASK_ASSISTANT_CONSENT ? TASK_ASSISTANT_CONSENT : null,
    devLive: stored?.devLive === true || (!stored && typeof __DEV__ !== 'undefined' && __DEV__
      && require('../config/scheduleRecognition').recognitionDebug),
    transcript: typeof stored?.transcript === 'string' ? stored.transcript.slice(0, 10000) : null,
    text: typeof stored?.text === 'string' ? stored.text.slice(0, MAX_COMMAND_LENGTH) : '',
    attached: validFiles(stored?.attached) ? stored.attached : [],
    requestId: typeof stored?.requestId === 'string' ? stored.requestId : null,
    drafts: validDrafts(drafts, files) ? drafts : null,
    files: validDrafts(drafts, files) ? files : null,
    batch: Array.isArray(batch) && batch.length && batch.length <= MAX_TASKS
      && batch.every(task => typeof task?.id === 'string' && Number.isSafeInteger(task.updatedAt)) ? batch : null,
    aliases: Array.isArray(stored?.aliases) ? stored.aliases.filter(alias => typeof alias?.name === 'string'
      && alias.name.length <= 32 && alias.subjectId).slice(0, 100) : [],
  };
  return { ...session, turns: restoreTurns(stored, session) };
}

async function persistSession(key, session) {
  // Write immutable pages before publishing their index. A failed write leaves the previous chat readable.
  if (session.turns?.length >= PAGE_SIZE * 2) {
    const active = new Set([session.requestId, session.batchRequestId,
      ...session.queue.map(item => item.id), ...session.reviews.map(item => item.requestId)]);
    const page = session.turns.slice(0, PAGE_SIZE);
    if (!page.some(turn => active.has(turn.id))) {
      const archive = session.archive + 1;
      await AsyncStorage.setItem(pageKey(key, archive), JSON.stringify(page));
      session = { ...session, archive, turns: session.turns.slice(PAGE_SIZE) };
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

export async function clearAccountAssistant(uid) {
  if (!uid) return;
  deleted.add(uid);
  for (const [key, store] of sessions) {
    if (key.startsWith(prefix(uid))) {
      store.controller?.abort();
      sessions.delete(key);
    }
  }
  const matches = key => key.startsWith(prefix(uid));
  await Promise.allSettled([...writes.keys()].filter(matches).map(key => writes.get(key)));
  const keys = (await AsyncStorage.getAllKeys()).filter(matches);
  if (keys.length) await AsyncStorage.multiRemove(keys);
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
        const session = await loadAssistantSession(uid, scheduleId);
        if (!store.unreadable) return;
        const temporary = state.session;
        const text = [session.text, temporary.text].filter(Boolean).join('\n');
        const transcript = [session.transcript, temporary.transcript].filter(Boolean).join('\n');
        if (text.length > MAX_COMMAND_LENGTH || transcript.length > 10000) return;
        store.unreadable = false;
        if (!temporary.text && !temporary.transcript) update({ session, storageError: false });
        else await store.change({ ...session, text, transcript: transcript || null });
      } catch {
        update({ storageError: true });
      }
    },
    subscribe(notify) {
      if (!deleted.has(uid)) sessions.set(key, store);
      listeners.add(notify);
      if (!state.session && !store.loading) {
        store.loading = loadAssistantSession(uid, scheduleId).then(session => update({ session }), () => {
          store.unreadable = true;
          update({ storageError: true, session: { text: '', attached: [], turns: [], archive: 0, aliases: [], queue: [], prompts: [], reviews: [] } });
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
        if (state.session === session) update({ storageError: true });
        return false;
      }
    },
  };
  sessions.set(key, store);
  return store;
}
