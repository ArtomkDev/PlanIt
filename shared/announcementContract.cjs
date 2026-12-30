// Also imported by the app. The inbox accepts only inert data from the public document.
const BOARD_PATH = 'public_announcements/current';
const IMAGE_COLLECTION = 'announcement_images';
const MAX_ACTIVE = 4;
const MAX_TITLE = 80;
const MAX_BODY = 600;
const MAX_ALT = 120;
const MAX_IMAGE_LENGTH = 256 * 1024;
const DURATIONS = [1, 7, 30];
const LINKS = ['none', 'website', 'store', 'privacy'];
// Keep published v1 messages readable when a new authoring language is added.
const BASE_LANGUAGES = ['uk', 'en'];
const LANGUAGES = [...BASE_LANGUAGES];
const DAY = 86_400_000;
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fields = (value, names) => record(value) && Object.keys(value).length === names.length
  && names.every(name => Object.hasOwn(value, name));

// Links are named actions, never embedded in copy. Reject invisible overrides and contact details.
function validText(value, limit, lines = 1) {
  if (typeof value !== 'string' || !value.trim() || value.trim() !== value || value.length > limit
    || value.split('\n').length > lines) return false;
  const text = value.normalize('NFKC');
  return /[\p{L}\p{N}]/u.test(text)
    && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}<>@\\]/u.test(text.replace(/\n/g, ''))
    && !/(?:[a-z][a-z\d+.-]*:\/\/|(?:https?|javascript|data|mailto|tel|file|sms|intent|planit):\S|[\p{L}\d-]+[.。]\p{L}{2,}|\d+(?:\.\d+){3}|(?:\d[ ()+-]*){9})/iu.test(text);
}

function validTranslations(translations, hasImage, required) {
  if (!record(translations) || !required.every(code => Object.hasOwn(translations, code))) return false;
  const entries = Object.entries(translations);
  return entries.length <= 12 && entries.every(([code, copy]) =>
    /^[a-z]{2,3}$/.test(code) && fields(copy, hasImage ? ['title', 'body', 'alt'] : ['title', 'body'])
    && validText(copy.title, MAX_TITLE) && validText(copy.body, MAX_BODY, 8)
    && (!hasImage || validText(copy.alt, MAX_ALT)));
}

function validImage(image) {
  return typeof image === 'string' && image.length <= MAX_IMAGE_LENGTH && image.length % 4 === 0
    && image.startsWith('/9j/') && /^[A-Za-z0-9+/]+={0,2}$/.test(image);
}

function validDraft(draft) {
  const hasImage = draft?.image !== undefined;
  return fields(draft, hasImage ? ['translations', 'link', 'days', 'image'] : ['translations', 'link', 'days'])
    && LINKS.includes(draft.link) && DURATIONS.includes(draft.days)
    && validTranslations(draft.translations, hasImage, LANGUAGES)
    && Object.keys(draft.translations).length === LANGUAGES.length
    && (!hasImage || validImage(draft.image));
}

function expiryMillis(value) {
  if (value instanceof Date) return value.getTime();
  return typeof value?.toMillis === 'function' ? value.toMillis() : 0;
}

function activeAnnouncements(board, now) {
  if (!fields(board, ['items', 'expiresAt']) || !record(board.items) || Object.keys(board.items).length > MAX_ACTIVE) return [];
  const expiresAt = expiryMillis(board.expiresAt);
  return Object.entries(board.items).filter(([id, item]) => idPattern.test(id)
    && fields(item, ['translations', 'link', 'hasImage', 'createdAt', 'expiresAt'])
    && typeof item.hasImage === 'boolean' && validTranslations(item.translations, item.hasImage, BASE_LANGUAGES)
    && LINKS.includes(item.link) && Number.isSafeInteger(item.createdAt) && Number.isSafeInteger(item.expiresAt)
    && item.createdAt > 0 && item.createdAt <= now && item.expiresAt > now && item.expiresAt <= expiresAt
    && DURATIONS.includes((item.expiresAt - item.createdAt) / DAY))
    .map(([id, item]) => ({ id, ...item }))
    .sort((a, b) => b.createdAt - a.createdAt);
}

module.exports = {
  BOARD_PATH, IMAGE_COLLECTION, MAX_ACTIVE, MAX_TITLE, MAX_BODY, MAX_ALT, MAX_IMAGE_LENGTH,
  DAY, DURATIONS, LINKS, LANGUAGES, validImage, validDraft, expiryMillis, activeAnnouncements,
};
