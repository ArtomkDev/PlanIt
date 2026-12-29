const MAX_ENTRIES = 50;
const MAX_MESSAGE_LENGTH = 500;
const MAX_VERSION_LENGTH = 48;
const SHARING_DURATION = 24 * 60 * 60_000;

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const ACTION_PARAMETER_RE = /([?&](?:oobCode|token|apiKey|access_token|refresh_token)=)[^&#\s]+/gi;
const SHARE_PATH_RE = /(\bhttps?:\/\/[^\s/]+\/share\/)[A-Z0-9]{5,32}\b/gi;
const LONG_TOKEN_RE = /\b[A-Za-z0-9._~+/=-]{32,}\b/g;
const STACK_FRAME = /(?:^|\s)(?:at\s+(?:(?:async|new)\s+)?(?:\S+\s*\(|\S+:\d+:\d+|\[native code\])|\S*@\S+:\d+:\d+)/;

function sanitizeText(value, maxLength = MAX_MESSAGE_LENGTH) {
  return String(value || "")
    .replace(EMAIL_RE, "[REDACTED_EMAIL]")
    .replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [REDACTED]")
    .replace(/(\busers\/)[^/\s]+/gi, "$1[REDACTED]")
    .replace(/\buser_schedule_[\w-]+/gi, "user_schedule_[REDACTED]")
    .replace(ACTION_PARAMETER_RE, "$1[REDACTED]")
    .replace(SHARE_PATH_RE, "$1[REDACTED]")
    .replace(LONG_TOKEN_RE, "[REDACTED_TOKEN]")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .slice(0, maxLength);
}

// Console arguments can form a credential or a stack trace only after they are joined.
function normalizeMessage(text) {
  const line = text.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, ' ');
  const frame = line.search(STACK_FRAME);
  return sanitizeText(frame < 0 ? line : line.slice(0, frame)).replace(/\p{Cs}$/u, '').trim();
}

const fields = (value, names) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name));

function validReport(value) {
  return fields(value, ['entries', 'platform', 'version'])
    && ['ios', 'android', 'web'].includes(value.platform)
    && typeof value.version === 'string' && value.version.length <= MAX_VERSION_LENGTH && /^[\w.+-]+$/.test(value.version)
    && Array.isArray(value.entries) && value.entries.length >= 1 && value.entries.length <= MAX_ENTRIES
    && value.entries.every(entry => fields(entry, ['at', 'level', 'message'])
      && Number.isSafeInteger(entry.at) && entry.at > 0 && entry.at <= 8_640_000_000_000_000
      && ['warn', 'error'].includes(entry.level)
      && typeof entry.message === 'string' && entry.message.length <= MAX_MESSAGE_LENGTH && entry.message.trim()
      && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(entry.message) && !STACK_FRAME.test(entry.message));
}

function validSharedReport(value) {
  if (!value) return false;
  const { sharedAt, expiresAt, ...report } = value;
  return Number.isSafeInteger(sharedAt) && sharedAt > 0 && expiresAt === sharedAt + SHARING_DURATION
    && expiresAt <= 8_640_000_000_000_000 && validReport(report);
}

module.exports = {
  MAX_ENTRIES, MAX_MESSAGE_LENGTH, MAX_VERSION_LENGTH, SHARING_DURATION,
  sanitizeText, normalizeMessage, validReport, validSharedReport,
};
