import { createHash } from 'node:crypto';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { activePremiumUntil, readEntitlements } from './accountAccess.js';
import { MAX_ATTACHMENT_SIZE_BYTES, getAttachmentStorageLimit } from './attachmentLimits.cjs';
import { hasValidSessionTime } from './httpUtils.js';

const GRANT_DURATION = 10 * 60 * 1000;
const MAX_PENDING = 20;
const grantKey = path => createHash('sha256').update(path).digest('hex').toUpperCase();

// Count legacy files too. A completed upload replaces its reservation, even if
// the client lost connectivity before it could release the grant.
async function getUsage(bucket, prefix, pending, limit) {
  let bytes = 0;
  let query = { prefix, fields: 'items(name,size),nextPageToken', autoPaginate: false };
  while (query) {
    const [objects, next] = await bucket.getFiles(query);
    for (const object of objects) {
      const size = Number(object.size);
      if (!Number.isSafeInteger(size) || size < 0) throw new Error('invalid_storage_size');
      bytes += size;
      delete pending[grantKey(object.name)];
      if (bytes >= limit && !Object.keys(pending).length) return bytes;
    }
    query = next;
  }
  return bytes + Object.values(pending).reduce((total, grant) => total + grant.size, 0);
}

export async function updateAttachmentGrant(db, bucket, identity, { action, path, size }) {
  const { uid } = identity;
  const prefix = 'users/' + uid + '/attachments/';
  if (identity.email_verified !== true) return { error: 'email_unverified' };
  if (typeof path !== 'string' || !path.startsWith(prefix) || Buffer.byteLength(path) > 1024
    || !/^(?!\.{1,2}\/)[A-Za-z0-9._-]{1,120}\/[A-Za-z0-9-]{1,64}\/[^/\x00-\x1f]{1,140}$/.test(path.slice(prefix.length))
    || !['reserve', 'release'].includes(action)
    || (action === 'reserve' && (!Number.isSafeInteger(size) || size < 1 || size > MAX_ATTACHMENT_SIZE_BYTES))) {
    return { error: 'invalid_request' };
  }

  const security = db.doc('account_security/' + uid);
  const key = grantKey(path);
  return db.runTransaction(async tx => {
    // Keep the account lock through the listing to serialize requests from multiple devices.
    const [state, deleted] = await Promise.all([tx.get(security), tx.get(db.doc('deleted_accounts/' + uid))]);
    const account = state.data();
    if (deleted.exists || !hasValidSessionTime(identity, account?.minAuthTime)) return { error: 'auth_required' };
    const now = Date.now();
    const uploads = Object.fromEntries(Object.entries(account?.uploads ?? {}).filter(([, grant]) => grant.until > now));
    if (action === 'release') {
      if (!uploads[key]) return { ok: true };
      delete uploads[key];
    } else {
      if (account?.restrictedUntil > now) return { error: 'storage_unauthorized' };
      const entitlements = await readEntitlements(db, tx, uid);
      const until = activePremiumUntil(entitlements, now);
      const limit = getAttachmentStorageLimit(until);
      const used = await getUsage(bucket, prefix, uploads, limit);
      // A retried request after a lost response must use the same bytes and expiry.
      const existing = uploads[key];
      if (existing && existing.size !== size) return { error: 'invalid_request' };
      if (used + (existing ? 0 : size) > limit) {
        // Persist completed transfers even on denial so deleting one frees its space immediately.
        if (existing) delete uploads[key];
        if (Object.keys(uploads).length < Object.keys(account?.uploads ?? {}).length) {
          tx.update(security, { uploads });
        }
        return { error: 'storage_limit_reached', limit };
      }
      if (!existing && Object.keys(uploads).length >= MAX_PENDING) return { error: 'storage_quota_exceeded' };
      uploads[key] = {
        size,
        until: Math.min(existing?.until ?? now + GRANT_DURATION, Number.isSafeInteger(until) && until > 0 ? until : Infinity),
      };
    }
    if (state.exists) tx.update(security, { uploads });
    else tx.create(security, { minAuthTime: 0, uploads });
    return { ok: true };
  });
}

export async function handleAttachmentUpload(request, response, verifyIdentity) {
  try {
    const identity = await verifyIdentity(request);
    const result = await updateAttachmentGrant(getFirestore(), getStorage().bucket(), identity, request.body);
    const status = !result.error ? 200 : result.error === 'invalid_request' ? 400 : 403;
    return response.status(status).json(result);
  } catch (error) {
    if (error.status === 401) return response.status(401).json({ error: 'auth_required' });
    return response.status(503).json({ error: 'upload_failed' });
  }
}
