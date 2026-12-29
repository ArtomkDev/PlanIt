import { CHAT_CONTEXT_CONSENT, MAX_CHAT_CONTEXT_LENGTH, chatContextEntrySize } from '../../functions/src/taskAssistantContract.cjs';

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

export function localChatReply(text) {
  const value = text.toLowerCase().replace(/[,.!?…]+/gu, ' ').trim().replace(/\s+/gu, ' ');
  const language = value.replace(/^(?:please |pls )?(?:(?:reply|respond|speak|switch|відповідай|пиши|отвечай) )?(?:in |to )?/u, '')
    .replace(/ (?:please|pls|plz|будь ласка|пожалуйста)$/u, '');
  if (!['english', 'ukrainian'].includes(value)) {
    if (/^(?:english|англійською|на английском)$/u.test(language)) return { status: 'language_changed', replyLanguage: 'en' };
    if (/^(?:ukrainian|українською|на украинском)$/u.test(language)) return { status: 'language_changed', replyLanguage: 'uk' };
  }
  if (/^(?:what|what do you mean|help|що|що ти маєш на увазі|что|допомога)$/u.test(value)) {
    return { status: 'chat_help', language: /^[a-z]/.test(value) ? 'en' : 'uk' };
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

// Only text from this conversation can cross the network. Draft edits, saved results,
// attachment metadata and local identifiers never enter the context.
export async function assistantContext(chat, item, loadPage) {
  if (item.version !== CHAT_CONTEXT_CONSENT || item.repeat) return {};
  const index = chat.turns.findIndex(turn => turn.id === item.id);
  if (index < 0) return {};
  const context = [];
  let size = 1;
  let revisionOf;
  const collect = turns => {
    for (const turn of turns) {
      if (!turn.today || !sameSelection(turn.scheduleIds, item.scheduleIds) || turn.files?.length
        || turn.results?.some(result => result.undone) || (turn.status && !['empty', 'revised'].includes(turn.status))
        || (!turn.reply && turn.status !== 'empty')) return false;
      const state = turn.results?.length ? 'saved' : turn.status === 'empty' ? 'unresolved' : 'draft';
      if (!context.length && turn.id === chat.requestId && state === 'draft' && !additionalRequest.test(item.messages[0])) {
        revisionOf = turn.id;
      }
      for (let i = turn.messages.length - 1; i >= 0; i--) {
        const entry = { text: assistantMessageText(turn.messages[i]), today: turn.today, state };
        size += chatContextEntrySize(entry);
        if (size > MAX_CHAT_CONTEXT_LENGTH) return false;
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
