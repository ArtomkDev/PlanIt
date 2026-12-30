import {
  FILE_KINDS, MAX_ASSISTANT_FILES, MAX_FILE_EXCERPT, MAX_FILE_NAME, MAX_TASKS, SCHEDULE_FILE_KINDS, redactContacts,
} from '../../shared/taskAssistantContract.cjs';
import { MAX_BYTES } from '../../shared/scheduleRecognition/contract.cjs';

export { MAX_ASSISTANT_FILES, MAX_FILE_EXCERPT };

const KIND_BY_TYPE = {
  'application/pdf': 'pdf',
  'application/msword': 'document',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document',
  'application/vnd.ms-powerpoint': 'presentation',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'presentation',
  'application/vnd.ms-excel': 'spreadsheet',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'spreadsheet',
  'text/csv': 'spreadsheet',
  'text/plain': 'text',
  'text/markdown': 'text',
  'application/zip': 'archive',
  'application/x-zip-compressed': 'archive',
};

// Files schedule recognition can read: photos, PDF and DOCX.
const SCHEDULE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];

export function assistantFileKind(mimeType = '') {
  const [group] = mimeType.split('/');
  if (['image', 'video', 'audio'].includes(group)) return group;
  return KIND_BY_TYPE[mimeType] || 'other';
}

export const canImportSchedule = file => SCHEDULE_FILE_KINDS.includes(file?.kind)
  && file.size <= MAX_BYTES && SCHEDULE_TYPES.includes(file.file?.mimeType);

export const fileStem = name => name.replace(/\.[a-z0-9]{1,8}$/i, '').trim() || name;

export function fileExcerpt(text) {
  const clean = redactContacts(String(text || '').replace(/\r/g, '').replace(/[ \t\f\v]+/g, ' ')
    .split('\n').map(line => line.trim()).filter(Boolean).join('\n'));
  const excerpt = clean.slice(0, MAX_FILE_EXCERPT).replace(/[\uD800-\uDBFF]$/, '').trim();
  return excerpt ? { excerpt, ...(clean.length > MAX_FILE_EXCERPT && { truncated: true }) } : {};
}

export function excerptOf(text) {
  return fileExcerpt(text).excerpt;
}

const TIME = /(?:^|\D)(?:[01]?\d|2[0-3])[:.][0-5]\d(?!\d)/g;
const DAYS = /(?:^|[^\p{L}])(понеділ|вівтор|середа|середу|четвер|п[’'ʼ]?ятниц|субот|неділ|monday|tuesday|wednesday|thursday|friday|saturday|пн|вт|ср|чт|пт|mon|tue|wed|thu|fri)/giu;

// A rough local check: several class times and weekdays, or a file the user named a timetable.
export function looksLikeTimetable(text = '', name = '') {
  const times = text.match(TIME)?.length ?? 0;
  const days = new Set([...text.matchAll(DAYS)].map(match => match[1].toLowerCase().slice(0, 3))).size;
  const named = /розклад|schedule|timetable/i.test(name + '\n' + text.slice(0, 200));
  return (times >= 4 && (days >= 2 || named)) || (named && times >= 2);
}

const positive = (value, max) => value === undefined || (Number.isInteger(value) && value >= 1 && value <= max);

export function validAssistantFile(file) {
  return typeof file?.id === 'string' && FILE_KINDS.includes(file.kind)
    && typeof file.name === 'string' && file.name.trim() && Number.isInteger(file.size) && file.size > 0
    && positive(file.pages, 10_000) && positive(file.duration, 86_400) && [undefined, true].includes(file.timetable)
    && (file.excerpt === undefined || (typeof file.excerpt === 'string' && file.excerpt.length <= MAX_FILE_EXCERPT))
    && (file.summary === undefined || typeof file.summary === 'string')
    && [undefined, true].includes(file.schedule)
    && file.file?.id === file.id && typeof file.file.mimeType === 'string';
}

export function validMessageFiles(files, messages) {
  return files === undefined || (Array.isArray(files) && files.length > 0 && files.length <= MAX_ASSISTANT_FILES
    && files.every(file => validAssistantFile(file) && Number.isInteger(file.message) && file.message >= 0
      && file.message < Math.min(messages.length, MAX_TASKS))
    && new Set(files.map(file => file.id)).size === files.length);
}

// What the server receives: no file, path or library data.
export function describeFiles(files, dialogue = false) {
  return files.map((file, index) => {
    const { message, kind, name, size, pages, duration, timetable, excerpt } = file;
    const text = excerptOf(excerpt);
    return {
      ref: 'f' + (index + 1), message, kind,
      name: redactContacts(name).trim().slice(0, MAX_FILE_NAME) || kind, size,
      ...(dialogue && { canImport: canImportSchedule(file) }),
      ...(pages && { pages }), ...(duration && { duration }), ...(timetable && { timetable }), ...(text && { excerpt: text }),
    };
  });
}

export const fileTurn = files => files?.map(({ message, name, file }) => ({ message, name, mimeType: file.mimeType }));

// Each reference keeps the draft and file ids, so a review produces the same change every time.
export const fileReference = (owner, fileId, attachedAt) => ({ id: owner + '-' + fileId, fileId, attachedAt });
