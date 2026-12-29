import { sanitizeText } from '../../functions/src/diagnosticsContract.cjs';

export { sanitizeText };

const MAX_OBJECT_KEYS = 8;
const MAX_ARRAY_ITEMS = 5;
const SENSITIVE_KEY_RE = /(email|token|password|passwd|secret|credential|authorization|auth|oobcode|ipaddress|key|cookie|^(uid|userId|deviceId|sessionId|headers|body|payload|prompt|messages|files|transcript|command|text)$)/i;

export const summarizeValue = (value, depth = 0) => {
  if (value instanceof Error) {
    const details = [];
    if (typeof value.code === "string" || typeof value.code === "number") details.push(`code: ${sanitizeText(String(value.code), 80)}`);
    if (Number.isInteger(value.status)) details.push(`status: ${value.status}`);
    const suffix = details.length ? ` {${details.join(", ")}}` : "";
    return `${sanitizeText(value.name || "Error", 80)}: ${sanitizeText(value.message)}${suffix}`;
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
