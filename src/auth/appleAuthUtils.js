export const PENDING_WEB_AUTH_REDIRECT_KEY = 'planit-web-auth-redirect';
export const PENDING_WEB_AUTH_REDIRECT_TTL_MS = 10 * 60 * 1000;

export const getAppleOAuthLocale = (lang) => (lang === 'uk' ? 'uk_UA' : 'en_US');

export const formatAppleFullName = (fullName) => {
  if (!fullName) return '';
  if (typeof fullName === 'string') return fullName.trim();

  if (typeof fullName === 'object') {
    const nested = fullName.name && typeof fullName.name === 'object' ? fullName.name : null;
    const given =
      fullName.givenName ??
      fullName.firstName ??
      nested?.firstName ??
      nested?.givenName ??
      '';
    const family =
      fullName.familyName ??
      fullName.lastName ??
      nested?.lastName ??
      nested?.familyName ??
      '';
    const combined = [given, family]
      .map((part) => (typeof part === 'string' ? part.trim() : ''))
      .filter(Boolean)
      .join(' ');
    if (combined) return combined;
    if (typeof fullName.name === 'string') return fullName.name.trim();
  }

  return '';
};

export const shouldFallbackToWebRedirect = (error) => (
  error?.code === 'auth/popup-blocked' ||
  error?.code === 'auth/operation-not-supported-in-this-environment'
);

export const serializePendingWebRedirect = (entry) => JSON.stringify(entry);

export const parsePendingWebRedirect = (raw, now = Date.now()) => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      !['sign-in', 'link', 'reauth'].includes(parsed.mode) ||
      !['google.com', 'apple.com'].includes(parsed.providerId) ||
      typeof parsed.startedAt !== 'number' ||
      !Number.isFinite(parsed.startedAt)
    ) {
      return null;
    }
    const age = now - parsed.startedAt;
    if (age < 0 || age > PENDING_WEB_AUTH_REDIRECT_TTL_MS) return null;
    return {
      mode: parsed.mode,
      providerId: parsed.providerId,
      startedAt: parsed.startedAt,
    };
  } catch {
    return null;
  }
};

export const isCancelledSocialAuthError = (error) => (
  error?.code === 'ERR_REQUEST_CANCELED' ||
  error?.code === 'ERR_CANCELED' ||
  error?.code === 'auth/popup-closed-by-user' ||
  error?.code === 'auth/cancelled-popup-request' ||
  error?.message === 'Sign in action cancelled'
);

export const getSocialAuthErrorKey = (error) => {
  if (isCancelledSocialAuthError(error)) return null;

  switch (error?.code) {
    case 'auth/network-request-failed':
      return 'auth.errors.network_failed';
    case 'auth/too-many-requests':
      return 'auth.errors.too_many_requests';
    case 'auth/operation-not-allowed':
    case 'account-deletion/provider-unavailable':
      return 'auth.errors.provider_unavailable';
    case 'auth/account-exists-with-different-credential':
      return 'auth.errors.account_exists_different_method';
    case 'auth/credential-already-in-use':
      return 'auth.errors.provider_already_linked';
    case 'auth/popup-blocked':
      return 'auth.errors.popup_blocked';
    case 'auth/operation-not-supported-in-this-environment':
    case 'auth/web-storage-unsupported':
      return 'auth.errors.browser_not_supported';
    case 'auth/user-disabled':
      return 'auth.errors.account_disabled';
    case 'auth/requires-recent-login':
      return 'auth.errors.requires_recent_login';
    default:
      return 'common.action_failed';
  }
};
