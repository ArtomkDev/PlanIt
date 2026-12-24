const MAX_MESSAGE_LENGTH = 500;
const MAX_OBJECT_KEYS = 8;
const MAX_ARRAY_ITEMS = 5;
const SENSITIVE_KEY_RE = /(email|token|password|passwd|secret|credential|apikey|api_key|authorization|auth|oobcode|ipaddress|key)/i;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const ACTION_PARAMETER_RE = /([?&](?:oobCode|token|apiKey|access_token|refresh_token)=)[^&#\s]+/gi;
const SHARE_PATH_RE = /(\bhttps?:\/\/[^\s/]+\/share\/)[A-Z0-9]{5,32}\b/gi;
const LONG_TOKEN_RE = /\b[A-Za-z0-9._~+/=-]{32,}\b/g;

export const sanitizeText = (value, maxLength = MAX_MESSAGE_LENGTH) => {
  return String(value || "")
    .replace(EMAIL_RE, "[REDACTED_EMAIL]")
    .replace(ACTION_PARAMETER_RE, "$1[REDACTED]")
    .replace(SHARE_PATH_RE, "$1[REDACTED]")
    .replace(LONG_TOKEN_RE, "[REDACTED_TOKEN]")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .slice(0, maxLength);
};

export const summarizeValue = (value, depth = 0) => {
  if (value instanceof Error) {
    return `${sanitizeText(value.name || "Error", 80)}: ${sanitizeText(value.message)}`;
  }

  if (typeof value === "string") return sanitizeText(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value === null || value === undefined) return String(value);
  if (typeof value === "function") return "[Function]";
  if (depth >= 2) return Array.isArray(value) ? "[Array]" : "[Object]";

  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ARRAY_ITEMS).map((item) => summarizeValue(item, depth + 1));
    const suffix = value.length > MAX_ARRAY_ITEMS ? ", ..." : "";
    return `[${items.join(", ")}${suffix}]`;
  }

  if (typeof value === "object") {
    const keys = Object.keys(value).slice(0, MAX_OBJECT_KEYS);
    const parts = keys.map((key) => {
      const safeKey = sanitizeText(key, 60);
      const safeValue = SENSITIVE_KEY_RE.test(key)
        ? "[REDACTED]"
        : summarizeValue(value[key], depth + 1);
      return `${safeKey}: ${safeValue}`;
    });
    const suffix = Object.keys(value).length > MAX_OBJECT_KEYS ? ", ..." : "";
    return `{${parts.join(", ")}${suffix}}`;
  }

  return sanitizeText(value);
};
