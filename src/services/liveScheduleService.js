import { collection, doc, getDocFromServer, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { assignScheduleId } from '../utils/scheduleIdentity';
import { getLiveScheduleView } from '../utils/liveScheduleData';

export const isLiveCode = code => /^LIVE[A-F0-9]{28}$/.test(code);

export async function getLiveShare(uid, scheduleId) {
  const snapshot = await getDocFromServer(doc(db, 'users', uid, 'liveShares', scheduleId));
  return snapshot.exists() ? snapshot.data() : null;
}

export async function changeLiveSchedule(uid, operation) {
  const { isCollaborationAction, postAccountRequest, previewPublicSchedule } = require('./accountAccessService');
  const controller = new AbortController();
  // App Check can take two 20-second attempts before the request is sent.
  const timeout = isCollaborationAction(operation.action) ? 60_000 : 15_000;
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    if (operation.action === 'preview') return await previewPublicSchedule(controller.signal, operation.code);
    return await postAccountRequest(uid, controller.signal, 'liveSchedules', operation);
  } catch (error) {
    if (operation.action !== 'collaboration' || error.status !== 403 || error.message !== 'app_check') throw error;
    // Retry only the history read, with a new limited-use token and the original deadline.
    return await postAccountRequest(uid, controller.signal, 'liveSchedules', operation);
  } finally {
    clearTimeout(timer);
  }
}

export function watchLiveMembers(uid, scheduleId, code, onData, onError) {
  const members = isLiveCode(code)
    ? collection(db, 'users', uid, 'liveShares', scheduleId, 'liveMembers')
    : collection(db, 'users', uid, 'codeShares', code, 'liveMembers');
  let active = true;
  let checked = new Set();
  const refresh = async ids => {
    for (let i = 0; active && i < ids.length; i += 50) {
      await changeLiveSchedule(uid, { action: 'refreshMembers', code, memberIds: ids.slice(i, i + 50) });
    }
  };
  const unsubscribe = onSnapshot(members, { includeMetadataChanges: true }, snapshot => {
    if (!active || snapshot.metadata.fromCache) return;
    const list = snapshot.docs.map(item => item.data()).filter(item => item.code === code || item.status === 'blocked');
    onData(list);
    // The same listener delivers profile changes. Only refresh people newly present in the list.
    const ids = list.filter(item => item.status === 'active' || item.status === 'pending').map(item => item.uid);
    const added = ids.filter(id => !checked.has(id));
    checked = new Set(ids);
    if (added.length) refresh(added).catch(() => { if (active) onError(new Error('profile_refresh_failed')); });
  }, error => { active = false; onError(error); });
  return () => { active = false; unsubscribe(); };
}

export async function previewLiveSchedule(code, includeTasks = false) {
  if (!isLiveCode(code)) throw new Error('invalid_code');
  if (!auth.currentUser?.emailVerified) {
    try {
      return await changeLiveSchedule(null, { action: 'preview', code });
    } catch (error) {
      if (error.status !== 404) throw error;
      return { id: code, live: true, access: 'signin' };
    }
  }
  return changeLiveSchedule(auth.currentUser.uid, { action: 'read', code, includeTasks });
}

export async function readLiveSchedule(code, includeTasks = false) {
  if (!auth.currentUser?.emailVerified) throw new Error('not_found');
  const share = await previewLiveSchedule(code, includeTasks);
  if (!share.scheduleData) throw new Error('not_found');
  return share;
}

export async function resolveLiveSchedule(pointer) {
  const share = await readLiveSchedule(pointer.liveCode, pointer.includeTasks);
  if (share.access !== 'active') throw new Error('not_found');
  const liveCache = { ...assignScheduleId(share.scheduleData, pointer.id), sourceVersion: share.sourceVersion, version: pointer.version };
  return getLiveScheduleView({ ...pointer, liveCache });
}

export function watchLiveSchedule(code, includeTasks, onData, onError) {
  let sequence = 0;
  const unsubscribe = onSnapshot(doc(db, 'live_updates', code), { includeMetadataChanges: true }, snapshot => {
    if (snapshot.metadata.fromCache) return;
    const request = ++sequence;
    if (!snapshot.exists()) return onError(new Error('not_found'));
    previewLiveSchedule(code, includeTasks).then(
      data => { if (sequence === request) onData(data); },
      error => { if (sequence === request) onError(error); },
    );
  }, error => {
    sequence++;
    if (!auth.currentUser?.emailVerified && error?.code === 'permission-denied') {
      onData({ id: code, live: true, access: 'signin' });
    } else onError(error);
  });
  return () => { sequence++; unsubscribe(); };
}

export async function copyLiveSchedule(code, includeTasks, id) {
  const { generateId } = require('../utils/idGenerator');
  const { scheduleData } = await readLiveSchedule(code, includeTasks);
  return assignScheduleId(scheduleData, id || generateId());
}
