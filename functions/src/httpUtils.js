import { isIP } from 'node:net';

export const MAX_FIREBASE_REAUTH_AGE_SECONDS = 5 * 60;

export const hasValidSessionTime = (identity, minAuthTime = 0) => {
  const { auth_time: authTime, restoreAuthTime } = identity;
  if (!Number.isInteger(authTime) || authTime < minAuthTime) return false;
  if (restoreAuthTime === undefined) return identity.firebase?.sign_in_provider !== 'custom';
  return Number.isInteger(restoreAuthTime) && restoreAuthTime >= minAuthTime;
};

export const getClientIp = (request) => {
  const forwarded = request.headers?.['x-forwarded-for'];
  const ip = typeof forwarded === 'string'
    ? forwarded.slice(forwarded.lastIndexOf(',') + 1).trim()
    : request.ips?.at(-1) || request.ip;
  return isIP(ip) ? ip : 'unknown';
};

const BURST_WINDOW_MS = 10_000;
const MAX_REQUESTS_PER_SECOND = 50;

// Shed bursts on each warm instance before calling Auth or Firestore. Persistent
// account and recovery limits still apply across instances.
export const guardAccountRequest = (handler, { maxBytes = 8192, burst = 60 } = {}) => {
  const requests = new Map();
  let resetAt = 0;
  let second = 0;
  let accepted = 0;

  return async (request, response) => {
    response.set('Cache-Control', 'no-store');
    response.set('X-Content-Type-Options', 'nosniff');
    if (request.method !== 'POST') {
      response.set('Allow', 'POST');
      return response.status(405).json({ error: 'method_not_allowed' });
    }
    if (request.rawBody?.length > maxBytes) {
      return response.status(413).json({ error: 'request_too_large' });
    }
    if (maxBytes > 0) {
      const type = request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
      if (type !== 'application/json') {
        return response.status(415).json({ error: 'unsupported_media_type' });
      }
      if (!request.body || typeof request.body !== 'object' || Array.isArray(request.body)) {
        return response.status(400).json({ error: 'invalid_request' });
      }
    }

    const now = Date.now();
    if (now >= resetAt) {
      requests.clear();
      resetAt = now + BURST_WINDOW_MS;
    }
    const currentSecond = Math.floor(now / 1000);
    if (currentSecond !== second) {
      second = currentSecond;
      accepted = 0;
    }
    const ip = getClientIp(request);
    const count = requests.get(ip) || 0;
    if (count >= burst || accepted >= MAX_REQUESTS_PER_SECOND) {
      const retryAfter = count >= burst ? Math.ceil((resetAt - now) / 1000) : 1;
      response.set('Retry-After', String(retryAfter));
      return response.status(429).json({ error: 'too_many_requests' });
    }
    accepted++;
    requests.set(ip, count + 1);
    return handler(request, response);
  };
};
