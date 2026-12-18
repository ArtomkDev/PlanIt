// Shared by the extraction schema and the editor. No server dependencies here.
const icons = [
  'math', 'math_ops', 'radical', 'calc', 'pi', 'angle', 'graph', 'physics', 'chemistry',
  'micro', 'energy', 'health_science', 'code', 'binary', 'terminal', 'network', 'cpu',
  'data', 'laptop', 'ai', 'lang', 'write', 'open_book', 'books', 'history', 'law',
  'work', 'money', 'people', 'art', 'draw', 'music', 'film', 'gym', 'run', 'nature',
  'map', 'sea', 'idea', 'puzzle', 'edu', 'book',
];
const tones = ['red', 'amber', 'green', 'teal', 'blue', 'indigo', 'violet', 'pink'];

const dayNames = [
  /^(?:понеділок|пн|monday|mon)$/i, /^(?:вівторок|вт|tuesday|tue|tues)$/i,
  /^(?:середа|ср|wednesday|wed)$/i, /^(?:четвер|чт|thursday|thu|thur)$/i,
  /^(?:п['’ʼ]?ятниця|пт|friday|fri)$/i, /^(?:субота|сб|saturday|sat)$/i,
  /^(?:неділя|нд|sunday|sun)$/i,
];
const dayOf = word => dayNames.findIndex(pattern => pattern.test(word.replace(/[.:,]/g, '').trim())) + 1;

// Treat extracted URLs as untrusted even when the model reports a complete schedule.
function isClassLink(value) {
  if (typeof value !== 'string' || value.length > 1024 || /[^\x21-\x7e]|[\\<>\x60"']/.test(value)) return false;
  return /^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/i.test(value)
    || /^https:\/\/(?:[a-z0-9-]+\.)?zoom\.us\/j\/\d{9,11}(?:\?pwd=[\w.-]+)?$/i.test(value)
    || (/^https:\/\/teams\.(?:microsoft|live)\.com\/(?:l\/meetup-join\/|meet\/)[\w%./:=+-]+(?:\?(?:context|p)=[\w%.:+-]+)?$/i.test(value)
      && !value.includes('..') && !/%2e/i.test(value))
    || /^https:\/\/classroom\.google\.com\/c\/[\w-]+\/?$/.test(value);
}

class RecognitionError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.status = status;
  }
}

const unsafeLabel = text => !!text && (/[<>@{}`=;\\\p{Cc}\p{Cf}]/u.test(text)
  || /:\/\/|www\.|\b[\w-]+\.(?:com|org|net|ua|io|me)\b|(?:\d[ ()+-]*){8}/i.test(text));
const blockedInstruction = /(?:ignore (?:previous|all)|system prompt|write (?:a )?(?:function|code)|ігноруй|напиши (?:мені )?(?:функці|код)|доступ до акаунт|javascript:|<script)/iu;
const MAX_FILES = 5;
const MAX_BYTES = 15 * 1024 * 1024;
const RECOGNITION_LIMITS = Object.freeze({ free: 10, premium: 20 });
const RECOGNITION_CONSENT = 'openai-v1';

module.exports = {
  MAX_FILES, MAX_BYTES, RECOGNITION_LIMITS, RECOGNITION_CONSENT, RecognitionError,
  blockedInstruction, unsafeLabel, dayOf, icons, tones, isClassLink,
};
