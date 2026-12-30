import { doc, getDocFromServer, onSnapshot, collection, query, where, getDocs, writeBatch } from "firebase/firestore";
import { changeLiveSchedule, isLiveCode, previewLiveSchedule, readLiveSchedule, watchLiveSchedule } from './liveScheduleService';
import * as Crypto from "expo-crypto";
import { auth, db } from "../config/firebase";
import { ANDROID_PACKAGE_NAME, GOOGLE_PLAY_URL } from "../config/storeLinks.cjs";
import { WEB_APP_URL } from "../config/website.cjs";
import { scheduleFileSharing } from "../../shared/sharedFileRefs.cjs";
import { sanitizeSharedScheduleForPreview } from "../utils/scheduleValidation";
import { timestampToMs } from "../utils/scheduleTime";
import AsyncStorage from '@react-native-async-storage/async-storage';

const SHARE_CODE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
export { isLiveCode };
export const MIN_SHARE_CODE_LENGTH = 5;
const DEFAULT_SHARE_CODE_LENGTH = 26;
const MAX_SHARE_CODE_LENGTH = 32;
const SHARE_CODE_ATTEMPTS_PER_LENGTH = 5;
const SHARE_CODE_RE = /^[A-Z0-9]{5,32}$/;
const IMPORT_INTENT_KEY = 'planit_shared_schedule_import_v1';
const IMPORT_INTENT_LIFETIME = 24 * 60 * 60 * 1000;

export const readSharedScheduleImport = async () => {
  const raw = await AsyncStorage.getItem(IMPORT_INTENT_KEY);
  if (!raw) return null;
  let intent;
  try { intent = JSON.parse(raw); } catch { await AsyncStorage.removeItem(IMPORT_INTENT_KEY); return null; }
  if (!SHARE_CODE_RE.test(intent?.code || '') || !/^[A-Za-z0-9_-]{1,128}$/.test(intent?.copyId || '')
    || !['choosing', 'auth', 'ready'].includes(intent.stage) || !Number.isFinite(intent.createdAt)
    || (intent.scope != null && intent.scope !== 'guest' && !(typeof intent.scope === 'string' && intent.scope.startsWith('user:') && intent.scope.length > 5 && intent.scope.length <= 133))
    || (intent.authView != null && !['signin', 'signup'].includes(intent.authView))
    || intent.createdAt > Date.now() || Date.now() - intent.createdAt >= IMPORT_INTENT_LIFETIME) {
    await AsyncStorage.removeItem(IMPORT_INTENT_KEY);
    return null;
  }
  return intent;
};

export const prepareSharedScheduleImport = async (code, changes = {}) => {
  const normalizedCode = normalizeShareCodeInput(code);
  const previous = await readSharedScheduleImport();
  const intent = previous?.code === normalizedCode ? previous : {
    code: normalizedCode, copyId: Crypto.randomUUID(), createdAt: Date.now(), stage: 'choosing',
  };
  const next = { code: normalizedCode, copyId: intent.copyId, createdAt: intent.createdAt,
    stage: changes.stage ?? intent.stage, scope: changes.scope === undefined ? intent.scope : changes.scope,
    authView: changes.authView ?? intent.authView,
    ...(isLiveCode(normalizedCode) ? { follow: changes.follow ?? intent.follow ?? true, includeTasks: changes.includeTasks ?? intent.includeTasks } : {}),
  };
  await AsyncStorage.setItem(IMPORT_INTENT_KEY, JSON.stringify(next));
  return next;
};

export const clearSharedScheduleImport = async (copyId) => {
  const intent = await readSharedScheduleImport();
  if (intent && (!copyId || intent.copyId === copyId)) await AsyncStorage.removeItem(IMPORT_INTENT_KEY);
};

export const resolveSharedScheduleImportUrl = (url, intent, scope) => {
  if (!intent || intent.stage === 'choosing') return url;
  if (url) {
    let parsed;
    try { parsed = new URL(url); } catch { return url; }
    const path = parsed.protocol === 'planit:' ? '/' + parsed.host + parsed.pathname : parsed.pathname;
    if (!['/', '/auth', `/share/${intent.code}`].includes(path.replace(/\/$/, '') || '/')) return url;
  }
  if (scope && (!intent.scope || intent.scope === scope)) return `planit://share/${intent.code}`;
  if (!scope && intent.stage === 'auth') return `planit://auth?share=${intent.code}`;
  return url;
};

const normalizeCodeLength = (length) => {
  const numericLength = Math.floor(Number(length) || DEFAULT_SHARE_CODE_LENGTH);
  return Math.min(MAX_SHARE_CODE_LENGTH, Math.max(MIN_SHARE_CODE_LENGTH, numericLength));
};

export const generateShareCode = (length = DEFAULT_SHARE_CODE_LENGTH) => {
  const codeLength = normalizeCodeLength(length);
  let code = "";

  while (code.length < codeLength) {
    const bytes = Crypto.getRandomBytes(codeLength);

    for (const byte of bytes) {
      if (byte >= 252) continue;
      code += SHARE_CODE_ALPHABET[byte % SHARE_CODE_ALPHABET.length];
      if (code.length === codeLength) break;
    }
  }

  return code;
};

export const normalizeShareCodeInput = (shareInput) => {
  const rawInput = String(shareInput || "").trim();
  const sharedLinkMatch = rawInput.match(/^(?:https?:\/\/[^/?#]+\/|planit:\/\/(?:\/)?)(?:share)\/([a-z0-9]{5,32})\/?(?:[?#].*)?$/i);
  const normalized = String(sharedLinkMatch?.[1] || rawInput).trim().toUpperCase();
  if (!SHARE_CODE_RE.test(normalized)) {
    throw new Error("invalid_code");
  }
  return normalized;
};
export const createSharedSchedulePath = (shareCode) => `/share/${normalizeShareCodeInput(shareCode)}`;

export const createSharedScheduleLink = (shareCode) => `${WEB_APP_URL}${createSharedSchedulePath(shareCode)}`;

// Android browsers open the installed app for this intent and fall back to the Play listing otherwise.
export const createSharedScheduleAndroidIntentUrl = (shareCode) => `intent:/${createSharedSchedulePath(shareCode)}`
  + `#Intent;scheme=planit;package=${ANDROID_PACKAGE_NAME};S.browser_fallback_url=${encodeURIComponent(GOOGLE_PLAY_URL)};end`;

// Rules hide expired or revoked shares from other users, so a denied read also means the code exists.
const isShareCodeTaken = async (docRef) => {
  try { return (await getDocFromServer(docRef)).exists(); }
  catch (error) { if (error?.code === "permission-denied") return true; throw error; }
};

// The owner's name and photo, present only when the owner chose to show them. Old shares carry only a name.
export const getSharedScheduleAuthor = (share) => {
  const { name, photoURL } = share?.author || {};
  if (typeof name === "string" && name.trim()) {
    const photo = typeof photoURL === "string" && photoURL.length <= 2048 && /^https:\/\/\S+$/.test(photoURL);
    return { name: name.trim().slice(0, 120), ...(photo ? { photoURL } : {}) };
  }
  return typeof share?.ownerName === "string" && share.ownerName.trim() ? { name: share.ownerName.trim() } : null;
};

export const createSharedSchedule = async (user, scheduleData, durationDays, {
  requireSignIn = false, requireApproval = false, showAuthor = false, fileRefs, fileTermsVersion,
} = {}) => {
  if (!user || !scheduleData) throw new Error("Missing user or schedule data");

  const restricted = requireSignIn || requireApproval;
  if (fileRefs?.length && (!scheduleFileSharing.enabled || !requireApproval || fileTermsVersion !== 1)) throw new Error("file_consent_required");
  const safeDurationDays = Math.min(30, Math.max(1, Number(durationDays) || 7));
  const createdAt = Date.now();
  const expiresAtDate = new Date(createdAt + safeDurationDays * 24 * 60 * 60 * 1000);

  for (let length = DEFAULT_SHARE_CODE_LENGTH; length <= MAX_SHARE_CODE_LENGTH; length += 1) {
    for (let attempt = 0; attempt < SHARE_CODE_ATTEMPTS_PER_LENGTH; attempt += 1) {
      const shareCode = generateShareCode(length);
      if (isLiveCode(shareCode)) continue;
      const docRef = doc(db, "shared_schedules", shareCode);
      const publicShare = {
        id: shareCode,
        scheduleName: scheduleData.name || "Untitled",
        scheduleData,
        expiresAt: expiresAtDate,
        isActive: true,
        ...(showAuthor && { showAuthor: true }),
      };

      try {
        const batch = writeBatch(db);
        batch.set(docRef, {
          ...publicShare,
          ownerId: user.uid,
          ownerName: "",
          createdAt,
          publicProjection: true,
          requireSignIn: restricted, requireApproval,
          ...(fileRefs?.length && { fileRefs, fileTermsVersion }),
        });
        batch.set(doc(db, 'public_shared_schedules', shareCode), restricted ? {
          id: shareCode, expiresAt: expiresAtDate, isActive: true, requireSignIn: true, requireApproval,
        } : publicShare);
        await batch.commit();
        return shareCode;
      } catch (error) {
        // Rules allow only creating a new share, so an occupied code is rejected instead of overwritten.
        if (error?.code === "permission-denied" && await isShareCodeTaken(docRef)) continue;
        throw error;
      }
    }
  }

  throw new Error("share_code_generation_failed");
};

export const fetchSharedSchedule = async (shareCode) => {
  if (!shareCode) throw new Error("Code is required");

  const code = normalizeShareCodeInput(shareCode);
  if (isLiveCode(code)) return previewLiveSchedule(code);
  if (code.length >= DEFAULT_SHARE_CODE_LENGTH) {
    const publicSnapshot = await getDocFromServer(doc(db, 'public_shared_schedules', code));
    if (publicSnapshot.exists()) return readSharedSchedule(publicSnapshot);
  }
  return readSharedSchedule(await getDocFromServer(doc(db, 'shared_schedules', code)));
};

const readSharedSchedule = (docSnap) => {
  if (!docSnap.exists()) {
    throw new Error("not_found");
  }

  const data = docSnap.data();

  if (!data.isActive) {
    throw new Error("inactive");
  }

  const expirationTime = timestampToMs(data.expiresAt);

  if (expirationTime === null || Date.now() >= expirationTime) {
    throw new Error("expired");
  }

  if (data.requireSignIn || (data.showAuthor && auth.currentUser?.emailVerified)) {
    if (!auth.currentUser?.emailVerified) return { ...data, expiresAt: expirationTime, access: 'signin' };
    return changeLiveSchedule(auth.currentUser.uid, { action: 'read', code: data.id }).then(result => (
      result.scheduleData ? { ...result, scheduleData: sanitizeSharedScheduleForPreview(result.scheduleData, scheduleFileSharing.enabled && result.allowFiles === true) } : result
    ));
  }
  const preview = { ...data, expiresAt: expirationTime, scheduleData: sanitizeSharedScheduleForPreview(data.scheduleData) };
  if (!data.showAuthor) return preview;
  return changeLiveSchedule(null, { action: 'preview', code: data.id })
    .then(({ author }) => ({ ...preview, author }));
};

export const subscribeToSharedSchedule = (shareCode, onData, onError) => {
  const code = normalizeShareCodeInput(shareCode);
  if (isLiveCode(code)) return watchLiveSchedule(code, false, onData, onError);
  let legacyUnsubscribe;
  let sequence = 0;
  const listen = (collectionName) => onSnapshot(doc(db, collectionName, code), { includeMetadataChanges: true }, (snapshot) => {
    if (snapshot.metadata.fromCache) return;
    const request = ++sequence;
    if (!snapshot.exists() && collectionName === 'public_shared_schedules') {
      legacyUnsubscribe ??= listen('shared_schedules');
      return;
    }
    try {
      const result = readSharedSchedule(snapshot);
      if (result.then) {
        result.then(data => { if (request === sequence) onData(data); },
          error => { if (request === sequence) onError(error); });
      } else onData(result);
    } catch (error) { onError(error); }
  }, error => { sequence++; onError(error); });
  const unsubscribe = listen(code.length >= DEFAULT_SHARE_CODE_LENGTH ? 'public_shared_schedules' : 'shared_schedules');
  return () => { sequence++; unsubscribe(); legacyUnsubscribe?.(); };
};

export const requestScheduleAccess = (uid, code, comment) => changeLiveSchedule(uid, { action: 'request', code, comment });

export const getSharedScheduleErrorKey = (error) => {
  if (error?.code === 'permission-denied' || error?.status === 403) return 'share.error_unavailable';
  switch (error?.message) {
    case 'not_found':
    case 'invalid_code': return 'share.error_not_found';
    case 'inactive': return 'share.error_inactive';
    case 'expired': return 'share.error_expired';
    case 'invalid_shared_schedule': return 'share.error_invalid_schedule';
    default: return 'common.action_failed';
  }
};

const liveShares = userId => collection(db, 'users', userId, 'liveShares');
export function watchPublishedScheduleIds(userId, onChange, onError) {
  return onSnapshot(liveShares(userId), { includeMetadataChanges: true }, snapshot => {
    if (snapshot.metadata.fromCache) return;
    onChange(new Set(snapshot.docs.filter(item => isLiveCode(item.data().code)).map(item => item.id)));
  }, onError);
}

const liveShareItem = (snapshot, ownerId) => ({
  ...snapshot.data(), id: snapshot.data().code, scheduleId: snapshot.id, ownerId, live: true, isActive: true,
});

export const getUserSharedSchedules = async (userId) => {
  if (!userId) return [];

  const q = query(collection(db, "shared_schedules"), where("ownerId", "==", userId));
  const [querySnapshot, live] = await Promise.all([getDocs(q), getDocs(liveShares(userId))]);

  return querySnapshot.docs
    .map(doc => ({ ...doc.data(), id: doc.id }))
    .concat(live.docs.map(item => liveShareItem(item, userId)))
    .sort((a, b) => (timestampToMs(b.createdAt) || 0) - (timestampToMs(a.createdAt) || 0));
};

export { timestampToMs as getSharedScheduleTimestamp };

export const getSharedScheduleStatus = (share, now = Date.now()) => {
  if (!share?.isActive) return 'inactive';
  if (share.live) return 'active';
  const expiresAt = timestampToMs(share.expiresAt);
  return expiresAt !== null && expiresAt > now ? 'active' : 'expired';
};

export const getOwnedSharedSchedule = async (userId, shareCode) => {
  if (!userId) throw new Error('auth_required');
  const code = normalizeShareCodeInput(shareCode);
  if (isLiveCode(code)) {
    const result = await getDocs(query(liveShares(userId), where('code', '==', code)));
    if (!result.docs.length) throw new Error('not_found');
    return { ...await readLiveSchedule(code), ...liveShareItem(result.docs[0], userId) };
  }
  const snapshot = await getDocFromServer(doc(db, 'shared_schedules', code));
  if (!snapshot.exists()) throw new Error('not_found');
  const data = snapshot.data();
  if (data.ownerId !== userId) throw new Error('not_found');
  let scheduleData;
  try { scheduleData = sanitizeSharedScheduleForPreview(data.scheduleData); }
  catch (error) {
    if (error?.message !== 'invalid_shared_schedule') throw error;
    return { ...data, id: code, scheduleData: null, previewError: 'share.manager_preview_failed' };
  }
  return { ...data, id: code, scheduleData };
};

export const deleteSharedSchedule = async (shareCode, item) => {
  if (item?.live) {
    return changeLiveSchedule(item.ownerId, { action: 'stop', scheduleId: item.scheduleId, code: shareCode });
  }
  const code = normalizeShareCodeInput(shareCode);
  const batch = writeBatch(db);
  if (code.length >= DEFAULT_SHARE_CODE_LENGTH) batch.delete(doc(db, 'public_shared_schedules', code));
  batch.delete(doc(db, 'shared_schedules', code));
  await batch.commit();
};
