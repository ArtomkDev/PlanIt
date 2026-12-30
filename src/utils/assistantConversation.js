import {
  CHAT_CONTEXT_CONSENT, DIALOGUE_CONSENT, LIVE_CLASS_OPERATIONS, MAX_CHAT_CONTEXT_LENGTH, MAX_DIALOGUE_LENGTH, MAX_DIALOGUE_SCHEDULES,
  MAX_FILE_NAME, MAX_SUBJECT_LENGTH, actionKeys, chatContextEntrySize, containsContact, redactContacts,
} from '../../shared/taskAssistantContract.cjs';
import { canApplyAssistantChange } from '../../shared/livePermissions.cjs';

const greeting = /^(?:hey|hi|hello|йоу|алло|ало|привіт|привет)[,\s]+/iu;
const address = /^(?:orbi|bot|buddy|dude|idiot|dickhead|орбі|бот|пупсик|хуесос(?:\s+дырявый)?)[,\s]+/iu;
const addClass = /^(?:(?:can you|could you|можешь?)\s+)?(?:put|add|schedule|постав(?:ь|ити|ить)?|додай|добавь)\s/iu;
const additionalRequest = /^(?:и\s+ещ[её]|(?:[ій]|та)\s+ще|(?:and\s+)?(?:another|one more)|and also)(?!\p{L})/iu;
const teacherName = /(?:[,;.]\s*|\s+)(?:[Tt]eacher|[Вв]икладач|[Пп]реподаватель)\s*:?\s+\p{Lu}[\p{L}’'-]+(?:\s+\p{Lu}[\p{L}’'-]+){0,2}(?=[.,;!]|$)/gu;

// Keep the user's wording on screen. An address to the assistant and labelled teacher names
// are not part of the class, and shouldn't be sent again with every clarification.
export function assistantMessageText(text) {
  const command = greeting.test(text) ? text.replace(greeting, '').replace(address, '') : text;
  if (!addClass.test(command)) return text;
  return command.replace(teacherName, '').replace(/,\s*(?:idiot|dickhead|пидор)[.!]*$/iu, '').trim();
}

export function requestedReplyLanguage(text) {
  const value = text.toLowerCase().replace(/[,.!?…]+/gu, ' ').trim().replace(/\s+/gu, ' ');
  const language = value.replace(/^(?:please |pls )?(?:(?:reply|respond|speak|switch|відповідай|пиши|отвечай) )?(?:in |to )?/u, '')
    .replace(/ (?:please|pls|plz|будь ласка|пожалуйста)$/u, '');
  if (!['english', 'ukrainian'].includes(value)) {
    if (/^(?:english|англійською|на английском)$/u.test(language)) return 'en';
    if (/^(?:ukrainian|українською|на украинском)$/u.test(language)) return 'uk';
  }
  return null;
}

function* earlierTurns(turns, end = turns.length) {
  for (let i = end - 1; i >= 0; i--) {
    const turn = turns[i];
    if (turn.status !== 'language_changed' && turn.status !== 'chat_help') yield turn;
  }
}

export function previousChatTurn(chat, item) {
  const index = chat.turns.findIndex(turn => turn.id === item.id);
  return earlierTurns(chat.turns, index).next().value;
}

export function sameSelection(a, b) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

// Automatic routing starts with the schedule that owns the chat, even when the tab loses its pin.
export function sameChatSchedules(a, b, scheduleId) {
  return sameSelection(a ?? [scheduleId], b ?? [scheduleId]);
}

export const liveAssistantOperations = schedule => LIVE_CLASS_OPERATIONS.filter(key => canApplyAssistantChange(schedule, key));

export function describeAssistantSchedules(selected, subjects, displayName) {
  if (selected.length > MAX_DIALOGUE_SCHEDULES) return;
  return selected.map(schedule => {
    const names = new Set(schedule.subjects?.map(item => item.name?.trim().toLowerCase()));
    return {
      name: redactContacts(displayName(schedule)).trim().slice(0, MAX_SUBJECT_LENGTH) || '…',
      subjects: subjects.flatMap((name, index) => names.has(name.toLowerCase()) ? [index] : []),
      ...(schedule.liveCode && { live: true, operations: liveAssistantOperations(schedule) }),
    };
  });
}

// Save compact model output before the device resolves targets or the user edits a draft.
export function assistantProposals(tasks, schedules) {
  return tasks.map(task => {
    const proposal = { operation: task.operation || 'create' };
    for (const key of actionKeys) {
      const value = key === 'scheduleName' ? schedules?.[task.schedule]?.name : task.changes?.[key] ?? task[key];
      if (typeof value === 'boolean' || Number.isInteger(value)) proposal[key] = value;
      if (typeof value !== 'string' || !value.trim() || containsContact(value)) continue;
      if (key !== 'date' || !task.dateIsDefault) proposal[key] = value;
    }
    return proposal;
  });
}

function messageEntry(turn, index, state, dialogue, actions) {
  const entry = { text: assistantMessageText(turn.messages[index]), today: turn.today, state };
  if (!dialogue) return entry;
  const files = turn.files?.filter(file => file.message === index);
  if (files?.length) entry.files = files.map(({ name, summary }) => ({
    name: redactContacts(name).trim().slice(0, MAX_FILE_NAME) || '…', ...(summary && { summary }),
  }));
  if (index === turn.messages.length - 1) {
    if (turn.answer) entry.reply = turn.answer;
    if (actions?.length) entry.actions = actions;
  } else if (actions?.some(action => action.state)) {
    // Earlier messages in a combined request do not identify which changes were approved.
    entry.state = 'unresolved';
  }
  return entry;
}

function dialogueState(turn) {
  if (turn.results?.some(result => result.undone)) return 'undone';
  if (turn.results?.length) return 'saved';
  if (turn.status === 'discarded' || turn.status === 'revised') return turn.status;
  if (turn.answer || turn.status === 'empty') return 'unresolved';
  if (turn.reply || turn.proposals || turn.files?.some(file => file.summary)) return 'draft';
}

// Match local approvals to the original model output by position, never by a draft's edited text.
function reviewContext(chat, turn) {
  const review = turn.id === chat.requestId ? chat : chat.reviews?.find(item => item.requestId === turn.id);
  const actions = turn.proposals;
  if (!actions?.length || (!review?.drafts && !turn.imported?.length && !turn.results?.some(result => result.proposalIndexes))) {
    return { state: dialogueState(turn), actions };
  }
  const states = actions.map((action, index) => {
    const result = turn.results?.find(item => item.proposalIndexes?.includes(index));
    if (result) return result.undone && action.operation === 'create' ? 'undone' : 'saved';
    if (turn.imported?.includes(index)) return 'saved';
    if (review?.drafts?.some(item => item.proposalIndex === index)
      || review?.files?.some(file => file.proposalIndex === index)) return 'draft';
    return 'discarded';
  });
  if (states.every(state => state === states[0])) return { state: states[0], actions };
  const state = states.includes('draft') ? 'draft' : states.includes('saved') ? 'saved' : 'undone';
  return { state, actions: actions.map((action, index) => ({ ...action, state: states[index] })) };
}

export async function assistantContext(chat, item, loadPage, scheduleId) {
  const dialogue = item.version === DIALOGUE_CONSENT;
  if ((!dialogue && item.version !== CHAT_CONTEXT_CONSENT) || item.repeat) return {};
  const index = chat.turns.findIndex(turn => turn.id === item.id);
  if (index < 0) return {};
  const context = [];
  let size = 1;
  let revisionOf;
  let onlyQuestions = true;
  const collect = turns => {
    for (const turn of turns) {
      if (!turn.today || !sameChatSchedules(turn.scheduleIds, item.scheduleIds, scheduleId)) return false;
      let { state, actions } = dialogue ? reviewContext(chat, turn) : { state: dialogueState(turn) };
      if (!dialogue) {
        if (turn.files?.length || turn.results?.some(result => result.undone)
          || (turn.status && !['empty', 'revised'].includes(turn.status)) || (!turn.reply && turn.status !== 'empty')) return false;
        if (state === 'revised') state = 'draft';
      }
      // Unsent, cancelled and failed requests must never be retried by including them as history.
      if (!state) continue;
      if (onlyQuestions && turn.id === chat.requestId && state === 'draft' && !additionalRequest.test(item.messages[0])) {
        revisionOf = turn.id;
      }
      if (turn.answer?.kind !== 'question') onlyQuestions = false;
      for (let i = turn.messages.length - 1; i >= 0; i--) {
        const entry = messageEntry(turn, i, state, dialogue, actions);
        size += chatContextEntrySize(entry, item.version);
        if (size > (dialogue ? MAX_DIALOGUE_LENGTH : MAX_CHAT_CONTEXT_LENGTH)) return false;
        context.push(entry);
      }
    }
    return true;
  };
  let more = collect(earlierTurns(chat.turns, index));
  for (let page = chat.archive; more && page > 0; page--) {
    // A missing page ends the contiguous history. Keep the newer messages available.
    const turns = await loadPage(page).catch(() => null);
    if (!turns?.length) break;
    more = collect(earlierTurns(turns));
  }
  return context.length ? { context: context.reverse(), ...(revisionOf && { revisionOf }) } : {};
}

function closeReview(chat, requestId) {
  if (chat.requestId !== requestId) return { reviews: chat.reviews.filter(item => item.requestId !== requestId) };
  const [next, ...reviews] = chat.reviews;
  return { reviews, requestId: null, drafts: null, prompts: [], files: null, ...next };
}

// A reply can arrive after the user has already started typing something else.
// Only a deliberate tap should put the earlier files beside that text.
export function resumeAssistantFiles(chat, requestId) {
  const latest = chat.turns.at(-1);
  if (!requestId || latest?.id !== requestId || latest.answer?.kind !== 'question' || chat.attached?.length) return;
  const review = chat.requestId === requestId ? chat : chat.reviews.find(item => item.requestId === requestId);
  if (!review?.files?.length || review.drafts?.length) return;
  return { ...closeReview(chat, requestId), attached: review.files };
}

// An editor may switch to another review while the shared schedule is being saved.
export function finishAssistantReview(chat, requestId, items, result, created, kept = [], imported) {
  const active = requestId === chat.requestId;
  const review = active ? chat : chat.reviews.find(item => item.requestId === requestId);
  if (!review) return { queue: chat.queue };
  const drafts = review.drafts.filter(draft => !items.some(item => item === draft || (item.id && item.id === draft.id)));
  const files = (review.files || []).filter(file => !kept.includes(file.id));
  const open = drafts.length > 0 || files.length > 0;
  const pending = { drafts, files: files.length ? files : null };
  const updates = { queue: chat.queue, turns: chat.turns.map(turn => {
    if (turn.id !== requestId) return turn;
    if (result) {
      const proposalIndexes = items.map(item => item.proposalIndex).filter(Number.isInteger);
      const saved = turn.proposals ? { ...result, proposalIndexes } : result;
      return { ...turn, results: [...(turn.results || []), saved] };
    }
    if (Number.isInteger(imported)) return { ...turn, imported: [...new Set([...(turn.imported || []), imported])] };
    return open || turn.results?.length || turn.imported?.length ? turn : { ...turn, status: 'discarded' };
  }) };
  if (created?.length) Object.assign(updates, { batch: created, batchScheduleId: result.scheduleId, batchRequestId: requestId });
  if (!open) return { ...updates, ...closeReview(chat, requestId) };
  if (active) return { ...updates, ...pending };
  return { ...updates, reviews: chat.reviews.map(item => item === review ? { ...review, ...pending } : item) };
}
