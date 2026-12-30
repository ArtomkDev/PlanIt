import { useSyncExternalStore } from 'react';
import { onIdTokenChanged } from 'firebase/auth';
import { auth, db, doc, onSnapshot } from '../config/firebase';

const listeners = new Set();
const noPhoto = { uid: null, loaded: false, displayName: null, avatarColors: null, photoURL: '', avatarBlocked: false };
let snapshot = null;
let photo = noPhoto;
let preview = null;
let photoFailed = false;
let stopPhoto = null;
let watchId = 0;
let stopAuth = null;
let syncingUser = null;

const sameField = (left, right) => left === right || (Array.isArray(left) && Array.isArray(right)
  && left.length === right.length && left.every((item, index) => item === right[index]));
const sameProfile = (left, right) => left === right || (!!left && !!right
  && Object.keys(left).every(key => sameField(left[key], right[key])));

const notify = () => listeners.forEach(listener => listener());

// Shared schedules use photoURL. A development preview stays separate and only lives in this JS runtime.
export function setAvatarPreview(uid, jpeg) {
  if (typeof __DEV__ === 'undefined' || !__DEV__ || auth.currentUser?.uid !== uid) return;
  preview = jpeg ? { user: auth.currentUser, uri: 'data:image/jpeg;base64,' + jpeg } : null;
  notify();
}

export const isAvatarPreview = uri => !!preview && preview.user === auth.currentUser && preview.uri === uri;

// Recover a rename interrupted between the Auth write and profile publication.
// The server reads Auth again, so a stale device can never publish its local name.
function syncNameIfNeeded() {
  const user = auth.currentUser;
  if (!photo.loaded || !user?.emailVerified || user.uid !== photo.uid || syncingUser === user
    || (user.displayName ?? '').trim().slice(0, 120) === (photo.displayName ?? '')) return;
  const { changeLiveSchedule } = require('../services/liveScheduleService');
  syncingUser = user;
  changeLiveSchedule(user.uid, { action: 'syncProfile' }).catch(() => {
    require('../utils/appLog').recordLog('warn', 'Could not synchronize account name');
  }).finally(() => {
    if (syncingUser === user) syncingUser = null;
  });
}

// Any client can change its Auth photoURL, so only the photo published by the server after moderation is shown.
const watchPhoto = () => {
  const user = auth.currentUser;
  const uid = user?.emailVerified ? user.uid : null;
  if (uid === photo.uid && !photoFailed) return;
  const id = ++watchId;
  stopPhoto?.();
  stopPhoto = null;
  photoFailed = false;
  photo = { ...noPhoto, uid };
  if (!uid) return;
  stopPhoto = onSnapshot(doc(db, 'account_profiles', uid), { includeMetadataChanges: true }, record => {
    if (id !== watchId || record.metadata.fromCache || auth.currentUser?.uid !== uid) return;
    const data = record.data();
    photo = {
      uid, loaded: true,
      displayName: typeof data?.displayName === 'string' ? data.displayName : null,
      photoURL: !data?.avatarBlocked && typeof data?.photoURL === 'string' ? data.photoURL : '',
      avatarColors: Array.isArray(data?.avatarColors) && data.avatarColors.length <= 3
        && data.avatarColors.every(value => /^#[a-f0-9]{6}$/i.test(value)) ? data.avatarColors : null,
      avatarBlocked: data?.avatarBlocked === true,
    };
    syncNameIfNeeded();
    notify();
  }, () => {
    // A token refreshed after email verification retries the listener.
    if (id !== watchId) return;
    photoFailed = true;
    photo = { ...noPhoto, uid };
    notify();
  });
};

const readProfile = () => {
  const user = auth.currentUser;
  const current = user && photo.uid === user.uid ? photo : noPhoto;
  const next = user ? {
    uid: user.uid,
    name: current.displayName ?? user.displayName ?? '',
    email: user.email || '',
    photoURL: current.photoURL,
    avatarColors: current.avatarColors,
    previewURL: preview?.user === user && !current.avatarBlocked ? preview.uri : null,
    avatarBlocked: current.avatarBlocked,
    hasGooglePhoto: user.providerData.some(({ providerId, photoURL }) => providerId === 'google.com' && !!photoURL),
    providers: user.providerData.map(({ providerId }) => providerId),
  } : null;
  if (!sameProfile(snapshot, next)) snapshot = next;
  return snapshot;
};

// Firebase changes the profile in place after reload() or linking without a token change.
export const refreshAccountProfile = () => {
  if (preview && preview.user !== auth.currentUser) preview = null;
  watchPhoto();
  syncNameIfNeeded();
  notify();
};

const subscribe = (listener) => {
  listeners.add(listener);
  if (listeners.size === 1) stopAuth = onIdTokenChanged(auth, refreshAccountProfile);
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    watchId++;
    stopAuth();
    stopPhoto?.();
    stopPhoto = null;
    photo = noPhoto;
  };
};

export default function useAccountProfile() {
  return useSyncExternalStore(subscribe, readProfile, readProfile);
}
