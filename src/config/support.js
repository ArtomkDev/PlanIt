export const SUPPORT_EMAIL = 'planit.app.support@gmail.com';

export function createSupportEmailLink(subject, body) {
  const message = body ? `&body=${encodeURIComponent(body)}` : '';
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}${message}`;
}
