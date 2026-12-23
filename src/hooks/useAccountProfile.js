import { useSyncExternalStore } from 'react';
import { onIdTokenChanged } from 'firebase/auth';
import { auth, db, doc, onSnapshot } from '../config/firebase';

const listeners = new Set();
const noPhoto = { uid: null, photoURL: '', avatarBlocked: false };
let snapshot = null;
let photo = noPhoto;
let preview = null;
let photoFailed = false;
let stopPhoto = null;
let stopAuth = null;

const sameProfile = (left, right) => left === right || (!!left && !!right
  && Object.keys(left).every(key => String(left[key]) === String(right[key])));

const notify = () => listeners.forEach(listener => listener());

// Shared schedules use photoURL. A development preview stays separate and only lives in this JS runtime.
export function setAvatarPreview(uid, jpeg) {
  if (typeof __DEV__ === 'undefined' || !__DEV__ || auth.currentUser?.uid !== uid) return;
  preview = jpeg ? { user: auth.currentUser, uri: 'data:image/jpeg;base64,' + jpeg } : null;
  notify();
}

export const isAvatarPreview = uri => !!preview && preview.user === auth.currentUser && preview.uri === uri;

// Any client can change its Auth photoURL, so only the photo published by the server after moderation is shown.
const watchPhoto = () => {
  const user = auth.currentUser;
  const uid = user?.emailVerified ? user.uid : null;
  if (uid === photo.uid && !photoFailed) return;
  stopPhoto?.();
  stopPhoto = null;
  photoFailed = false;
  photo = { ...noPhoto, uid };
  if (!uid) return;
  stopPhoto = onSnapshot(doc(db, 'account_profiles', uid), (record) => {
    const data = record.data();
    photo = {
      uid,
      photoURL: typeof data?.photoURL === 'string' ? data.photoURL : '',
      avatarBlocked: data?.avatarBlocked === true,
    };
    notify();
  }, () => {
    // A token refreshed after email verification retries the listener.
    photoFailed = true;
  });
};

const readProfile = () => {
  const user = auth.currentUser;
  const current = user && photo.uid === user.uid ? photo : noPhoto;
  const next = user ? {
    uid: user.uid,
    name: user.displayName || '',
    email: user.email || '',
    photoURL: current.photoURL,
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
  notify();
};

const subscribe = (listener) => {
  listeners.add(listener);
  if (listeners.size === 1) stopAuth = onIdTokenChanged(auth, refreshAccountProfile);
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    stopAuth();
    stopPhoto?.();
    stopPhoto = null;
    photo = noPhoto;
  };
};

export default function useAccountProfile() {
  return useSyncExternalStore(subscribe, readProfile, readProfile);
}
