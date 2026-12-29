import { createHash, randomUUID } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { getStorage } from 'firebase-admin/storage';
import sharp from 'sharp';
import { z } from 'zod';
import { passesModeration } from './contentModeration.js';

const DAY = 86400000;
const AVATAR_SIZE = 512;
const PREVIEW_SIZE = 160;
const MAX_UPLOAD_BYTES = 512 * 1024;
const MAX_GOOGLE_BYTES = 4 * 1024 * 1024;
const DAILY_CHANGES = 10;
const DAILY_REPORTS = 20;
export const HIDE_AFTER_REPORTS = 3;
export const AVATAR_ACTIONS = ['removeAvatar', 'blockAvatar', 'unblockAvatar', 'dismissAvatarReports'];

// The owner reads only the published photo. Paths, reporters and limits stay internal.
const profileRef = (db, uid) => db.doc('account_profiles/' + uid);
const stateRef = (db, uid) => db.doc('_internalAvatars/' + uid);
const avatarPath = /^avatars\/([^/]{1,128})\/[a-f0-9-]{36}\.jpg$/;

const requestSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('upload'),
    image: z.string().min(4).max(Math.ceil(MAX_UPLOAD_BYTES / 3) * 4).regex(/^[A-Za-z0-9+/]+={0,2}$/),
  }),
  z.strictObject({ action: z.enum(['google', 'googlePreview', 'remove']) }),
  z.strictObject({ action: z.literal('report'), photoURL: z.string().max(2048) }),
]);

class AvatarError extends Error {
  constructor(code, status) {
    super(code);
    this.status = status;
  }
}

const downloadUrl = (bucket, path, token) =>
  `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
const withToken = (url, token) => url.replace(/([?&]token=)[^&]*/, '$1' + token);

const publicProfile = state => ({
  photoURL: state.path && !state.hidden ? state.url : '',
  ...(state.blocked && { avatarBlocked: true }),
});

const saveAvatar = (tx, db, uid, state) => {
  tx.set(stateRef(db, uid), state);
  tx.set(profileRef(db, uid), publicProfile(state));
};

const withoutPhoto = state => ({ ...state, path: '', url: '', source: '', hidden: false, reporters: [], reportCount: 0 });

export const readAvatarState = async (tx, db, uid) => (await tx.get(stateRef(db, uid))).data() ?? {};

export const avatarStatus = state => ({
  avatarPhoto: !!state.path, avatarHidden: state.hidden === true,
  avatarBlocked: state.blocked === true, avatarReports: state.reportCount ?? 0,
});

function publishedPhoto(profile) {
  const photoURL = profile.data()?.photoURL;
  return typeof photoURL === 'string' && photoURL ? photoURL : undefined;
}

export async function readAccountPhoto(db, uid) {
  return publishedPhoto(await profileRef(db, uid).get());
}

export async function readAccountPhotos(db, uids) {
  const profiles = await db.getAll(...uids.map(uid => profileRef(db, uid)), { fieldMask: ['photoURL'] });
  return new Map(profiles.map(profile => [profile.id, publishedPhoto(profile)]));
}

export function avatarOwner(url, bucket) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const prefix = `/v0/b/${bucket}/o/`;
  if (parsed.protocol !== 'https:' || parsed.host !== 'firebasestorage.googleapis.com'
    || !parsed.pathname.startsWith(prefix)) return null;
  let path;
  try {
    path = decodeURIComponent(parsed.pathname.slice(prefix.length));
  } catch {
    return null;
  }
  const match = avatarPath.exec(path);
  return match && { uid: match[1], path };
}

const encode = async (input, fit = 'cover') => {
  try {
    return await sharp(input, { limitInputPixels: 40_000_000 }).rotate()
      .resize(AVATAR_SIZE, AVATAR_SIZE, { fit, withoutEnlargement: fit === 'inside' }).flatten({ background: '#ffffff' })
      .jpeg({ quality: 82, mozjpeg: true }).toBuffer();
  } catch {
    throw new AvatarError('invalid_image', 400);
  }
};

const isGooglePhoto = url => url.protocol === 'https:' && url.hostname.endsWith('.googleusercontent.com');

async function readGooglePhoto(uid, getUser, fetchImpl) {
  const user = await getUser(uid);
  let url;
  try {
    url = new URL(user.providerData.find(({ providerId }) => providerId === 'google.com')?.photoURL);
  } catch {
    throw new AvatarError('no_google_photo', 404);
  }
  if (!isGooglePhoto(url)) throw new AvatarError('no_google_photo', 404);
  url.pathname = url.pathname.replace(/=s\d+(-c)?$/, '=s' + AVATAR_SIZE + '-c');
  const response = await fetchImpl(url.href, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok || !isGooglePhoto(new URL(response.url || url.href))) throw new AvatarError('unavailable', 503);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > MAX_GOOGLE_BYTES) throw new AvatarError('invalid_image', 400);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function previewGooglePhoto(db, uid, getUser, fetchImpl) {
  const state = (await stateRef(db, uid).get()).data();
  if (state?.blocked) throw new AvatarError('avatar_blocked', 403);
  const source = await readGooglePhoto(uid, getUser, fetchImpl);
  const image = await encode(source, 'inside');
  return { image: image.toString('base64') };
}

async function changeAvatar(db, bucket, uid, body, { apiKey, getUser, fetchImpl }) {
  if (!apiKey) throw new AvatarError('unavailable', 503);
  const now = Date.now();
  const day = Math.floor(now / DAY);
  // Rejected photos count too, so moderation cannot be probed without limit.
  await db.runTransaction(async tx => {
    const state = await readAvatarState(tx, db, uid);
    if (state.blocked) throw new AvatarError('avatar_blocked', 403);
    const count = state.changes?.day === day ? state.changes.count : 0;
    if (count >= DAILY_CHANGES) throw new AvatarError('too_many_requests', 429);
    tx.set(stateRef(db, uid), { ...state, changes: { day, count: count + 1 } });
  });
  const source = body.action === 'google' ? await readGooglePhoto(uid, getUser, fetchImpl) : Buffer.from(body.image, 'base64');
  if (body.action === 'upload' && source.length > MAX_UPLOAD_BYTES) throw new AvatarError('invalid_image', 400);
  const image = await encode(source);
  if (!await passesModeration({ image: image.toString('base64'), apiKey, fetchImpl })) {
    throw new AvatarError('rejected', 422);
  }

  const path = `avatars/${uid}/${randomUUID()}.jpg`;
  const url = downloadUrl(bucket.name, path, randomUUID());
  const file = bucket.file(path);
  await file.save(image, {
    resumable: false, contentType: 'image/jpeg',
    metadata: { cacheControl: 'private, max-age=86400', metadata: { firebaseStorageDownloadTokens: new URL(url).searchParams.get('token') } },
  });
  let previous;
  try {
    previous = await db.runTransaction(async tx => {
      const [snapshot, deleted] = await tx.getAll(stateRef(db, uid), db.doc('deleted_accounts/' + uid));
      const state = snapshot.data() ?? {};
      if (deleted.exists) throw new AvatarError('forbidden', 403);
      if (state.blocked) throw new AvatarError('avatar_blocked', 403);
      saveAvatar(tx, db, uid, {
        ...withoutPhoto(state), path, url, source: body.action === 'google' ? 'google' : 'upload', updatedAt: now,
      });
      return state.path;
    });
  } catch (error) {
    await file.delete({ ignoreNotFound: true }).catch(() => {});
    throw error;
  }
  if (previous) await bucket.file(previous).delete({ ignoreNotFound: true }).catch(() => {});
  return { photoURL: url };
}

async function removeAvatar(db, bucket, uid) {
  const path = await db.runTransaction(async tx => {
    const state = await readAvatarState(tx, db, uid);
    if (!state.path) return '';
    saveAvatar(tx, db, uid, { ...withoutPhoto(state), updatedAt: Date.now() });
    return state.path;
  });
  if (path) await bucket.file(path).delete({ ignoreNotFound: true });
  return { photoURL: '' };
}

// A new random token makes every copy of the old download URL stop working.
const hidePhoto = (bucket, path) =>
  bucket.file(path).setMetadata({ metadata: { firebaseStorageDownloadTokens: randomUUID() } });

async function reportAvatar(db, bucket, uid, photoURL) {
  const target = avatarOwner(photoURL, bucket.name);
  if (!target || target.uid === uid) throw new AvatarError('invalid_request', 400);
  const now = Date.now();
  const day = Math.floor(now / DAY);
  const hide = await db.runTransaction(async tx => {
    const [reporter, state] = await Promise.all([readAvatarState(tx, db, uid), readAvatarState(tx, db, target.uid)]);
    const sent = reporter.sentReports?.day === day ? reporter.sentReports.count : 0;
    if (sent >= DAILY_REPORTS) throw new AvatarError('too_many_requests', 429);
    tx.set(stateRef(db, uid), { ...reporter, sentReports: { day, count: sent + 1 } });
    // A replaced, removed or already hidden photo gives the same answer, so reports reveal nothing.
    const key = createHash('sha256').update(target.path + ':' + uid).digest('base64url').slice(0, 22);
    if (state.path !== target.path || state.hidden || state.reporters?.includes(key)) return false;
    const reporters = [...(state.reporters ?? []), key];
    const hidden = reporters.length >= HIDE_AFTER_REPORTS;
    saveAvatar(tx, db, target.uid, { ...state, reporters, reportCount: reporters.length, reportedAt: now, hidden });
    return hidden;
  });
  if (hide) await hidePhoto(bucket, target.path);
  return { reported: true };
}

export async function handleAccountAvatar(request, response, {
  db, apiKey, verifyAccount, bucket = getStorage().bucket(),
  getUser = uid => getAuth().getUser(uid), fetchImpl = fetch,
}) {
  try {
    const parsed = requestSchema.safeParse(request.body);
    if (!parsed.success) throw new AvatarError('invalid_request', 400);
    const { identity, security } = await verifyAccount(request);
    if (!identity.email_verified || security?.restrictedUntil > Date.now()) throw new AvatarError('forbidden', 403);
    const body = parsed.data;
    const result = body.action === 'report' ? await reportAvatar(db, bucket, identity.uid, body.photoURL)
      : body.action === 'remove' ? await removeAvatar(db, bucket, identity.uid)
        : body.action === 'googlePreview' ? await previewGooglePhoto(db, identity.uid, getUser, fetchImpl)
          : await changeAvatar(db, bucket, identity.uid, body, { apiKey, getUser, fetchImpl });
    return response.json(result);
  } catch (error) {
    if (error instanceof AvatarError) return response.status(error.status).json({ error: error.message });
    if (error?.status === 401) return response.status(401).json({ error: error.publicCode || 'invalid_firebase_token' });
    console.error('Account avatar failed', { code: error?.code || 'unknown' });
    return response.status(503).json({ error: 'unavailable' });
  }
}

// Runs inside the owner's transaction. The returned effect is applied to Storage after it commits.
export function changeAvatarByOwner(tx, db, uid, state, action) {
  let next;
  let effect = null;
  if (action === 'removeAvatar' && state.path) {
    next = withoutPhoto(state);
    effect = { remove: state.path };
  } else if (action === 'blockAvatar' && !state.blocked) {
    next = { ...withoutPhoto(state), blocked: true };
    if (state.path) effect = { remove: state.path };
  } else if (action === 'unblockAvatar' && state.blocked) {
    next = { ...state, blocked: false };
  } else if (action === 'dismissAvatarReports' && (state.reportCount || state.hidden)) {
    next = { ...state, reporters: [], reportCount: 0, hidden: false };
    if (state.hidden && state.path) {
      const token = randomUUID();
      next.url = withToken(state.url, token);
      effect = { restore: state.path, token };
    }
  } else {
    return null;
  }
  saveAvatar(tx, db, uid, { ...next, updatedAt: Date.now() });
  return { status: avatarStatus(next), effect };
}

export async function applyAvatarEffect(effect, bucket) {
  if (!effect) return;
  const file = (bucket ?? getStorage().bucket()).file(effect.remove || effect.restore);
  if (effect.remove) await file.delete({ ignoreNotFound: true });
  else await file.setMetadata({ metadata: { firebaseStorageDownloadTokens: effect.token } });
}

export async function avatarPreview(path, bucket = getStorage().bucket()) {
  if (!path) return '';
  const [image] = await bucket.file(path).download();
  const preview = await sharp(image).resize(PREVIEW_SIZE, PREVIEW_SIZE).jpeg({ quality: 70 }).toBuffer();
  return 'data:image/jpeg;base64,' + preview.toString('base64');
}

// Member lists can show published photos without exposing download tokens or account paths.
export async function publishedAvatarPreviews(db, uids, bucket) {
  if (!uids.length) return [];
  const photos = await readAccountPhotos(db, uids);
  return Promise.all(uids.map(async uid => {
    const url = photos.get(uid);
    if (!url) return '';
    const storage = bucket ?? getStorage().bucket();
    const owner = avatarOwner(url, storage.name);
    if (owner?.uid !== uid) return '';
    return avatarPreview(owner.path, storage).catch(() => '');
  }));
}

export async function reportedAvatars(db, bucket = getStorage().bucket()) {
  const page = await db.collection('_internalAvatars').where('reportCount', '>', 0)
    .orderBy('reportCount', 'desc').limit(20).get();
  const reports = await Promise.all(page.docs.map(async document => {
    const state = document.data();
    const account = (await db.doc('_internalAccounts/' + document.id).get()).data();
    return account?.publicId && {
      publicId: account.publicId, reports: state.reportCount, hidden: state.hidden === true,
      preview: await avatarPreview(state.path, bucket).catch(() => ''),
    };
  }));
  return reports.filter(Boolean);
}

export async function deleteAccountAvatar(db, uid, bucket = getStorage().bucket()) {
  await Promise.all([stateRef(db, uid).delete(), profileRef(db, uid).delete()]);
  await bucket.deleteFiles({ prefix: `avatars/${uid}/` });
}
