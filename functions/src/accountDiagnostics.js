import { SHARING_DURATION, normalizeMessage, validReport, validSharedReport } from './diagnosticsContract.cjs';
import { hasValidSessionTime } from './httpUtils.js';

const SHARE_COOLDOWN = 30_000;
export const diagnosticsRef = (db, uid) => db.doc('_internalDiagnostics/' + uid);

function activeReport(data, now) {
  if (!data?.entries) return null;
  const { entries, platform, version, sharedAt, expiresAt } = data;
  const expiry = expiresAt instanceof Date ? expiresAt.getTime() : expiresAt?.toMillis?.();
  const report = { entries, platform, version, sharedAt, expiresAt: expiry };
  return expiry > now && validSharedReport(report) ? report : null;
}

export async function readSharedDiagnostics(db, tx, uid) {
  const snapshot = await tx.get(diagnosticsRef(db, uid));
  return activeReport(snapshot.data(), Date.now());
}

async function updateDiagnostics(db, tx, identity, action, report) {
  const { uid } = identity;
  const ref = diagnosticsRef(db, uid);
  const [deletion, security, snapshot] = await Promise.all([
    tx.get(db.doc('deleted_accounts/' + uid)), tx.get(db.doc('account_security/' + uid)), tx.get(ref),
  ]);
  const state = security.data();
  if (deletion.exists || !hasValidSessionTime(identity, state?.minAuthTime)) {
    return { status: 401, error: 'invalid_firebase_token' };
  }
  const previous = snapshot.data();
  const now = Date.now();
  if (action === 'status') return { expiresAt: activeReport(previous, now)?.expiresAt ?? 0 };
  const retryAt = (previous?.sharedAt ?? 0) + SHARE_COOLDOWN;
  if (action === 'remove') {
    // Revocation removes the entire report even during the share cooldown.
    if (retryAt > now) tx.set(ref, { sharedAt: previous.sharedAt, expiresAt: new Date(retryAt) });
    else if (snapshot.exists) tx.delete(ref);
    return { expiresAt: 0 };
  }
  if (state?.restrictedUntil > now) return { status: 403, error: 'forbidden' };
  if (retryAt > now) return { status: 429, error: 'too_many_requests', retryAfter: Math.ceil((retryAt - now) / 1000) };
  const expiresAt = now + SHARING_DURATION;
  tx.set(ref, { ...report, sharedAt: now, expiresAt: new Date(expiresAt) });
  return { expiresAt };
}

export async function handleAccountDiagnostics(request, response, { db, verifyAccount }) {
  try {
    const { action, ...report } = request.body;
    if (action === 'share') {
      if (!validReport(report)) return response.status(400).json({ error: 'invalid_request' });
      report.entries = report.entries.map(entry => ({ ...entry, message: normalizeMessage(entry.message) }));
    } else if (!['remove', 'status'].includes(action) || Object.keys(report).length) {
      return response.status(400).json({ error: 'invalid_request' });
    }
    const { identity } = await verifyAccount(request);
    if (identity.email_verified !== true) return response.status(403).json({ error: 'forbidden' });
    const result = await db.runTransaction(tx => updateDiagnostics(db, tx, identity, action, report));
    if (result.retryAfter) response.set('Retry-After', String(result.retryAfter));
    if (result.error) return response.status(result.status).json({ error: result.error });
    return response.json(result);
  } catch (error) {
    if (error?.status === 401) return response.status(401).json({ error: error.publicCode || 'invalid_firebase_token' });
    console.error('Account diagnostics failed', { code: error?.code || 'unknown' });
    return response.status(503).json({ error: 'unavailable' });
  }
}
