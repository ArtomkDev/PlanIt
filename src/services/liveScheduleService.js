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

// Keep profiles only for the current revision of visible rows. Request IDs also work for older notifications.
export function memberProfileListener(uid, onData, onError, { notifications = false } = {}) {
  const limit = notifications ? 30 : 50;
  const idField = notifications ? 'notificationIds' : 'memberIds';
  const idFor = row => notifications ? row.id : row.uid;
  const hasProfile = row => notifications ? row.type === 'schedule_access' && !!row.publicId : true;
  const keyFor = row => row.code + '/' + idFor(row);
  let current = new Map();
  let rows = [];
  let active = true;

  const emit = () => onData(rows.map(row => {
    if (!hasProfile(row)) return row;
    const { displayName, photoURL, ...fields } = row;
    return { ...fields, ...current.get(keyFor(row))?.profile };
  }));

  async function load(code, entries) {
    for (let i = 0; active && i < entries.length; i += limit) {
      const batch = entries.slice(i, i + limit).filter(entry => current.get(entry.key) === entry);
      if (!batch.length) continue;
      const operation = { action: 'refreshMembers', code, [idField]: batch.map(entry => entry.id) };
      try {
        const { profiles } = await changeLiveSchedule(uid, operation);
        if (!active) return;
        const byId = new Map(profiles.map(profile => [notifications ? profile.notificationId : profile.uid, profile]));
        for (const entry of batch) {
          const profile = byId.get(entry.id);
          if (profile) entry.profile = { displayName: profile.displayName, photoURL: profile.photoURL };
        }
        if (batch.some(entry => current.get(entry.key) === entry)) emit();
      } catch {
        if (!active) return;
        for (const entry of batch) entry.failed = true;
        if (batch.some(entry => current.get(entry.key) === entry)) onError(new Error('profile_refresh_failed'));
      }
    }
  }

  return {
    update(list) {
      if (!active) return;
      const previous = current;
      current = new Map();
      rows = list;
      const pending = new Map();
      for (const row of rows) {
        if (!row.code || !hasProfile(row) || (!notifications && !['pending', 'active'].includes(row.status))) continue;
        const key = keyFor(row);
        const revision = row.profileRevision?.valueOf();
        let entry = previous.get(key);
        if (!entry || entry.failed || entry.revision !== revision) {
          entry = { key, id: idFor(row), revision };
          if (!pending.has(row.code)) pending.set(row.code, []);
          pending.get(row.code).push(entry);
        }
        current.set(key, entry);
      }
      emit();
      for (const [code, entries] of pending) load(code, entries);
    },
    close() { active = false; current.clear(); rows = []; },
  };
}

export function watchLiveMembers(uid, scheduleId, code, onData, onError) {
  const members = isLiveCode(code)
    ? collection(db, 'users', uid, 'liveShares', scheduleId, 'liveMembers')
    : collection(db, 'users', uid, 'codeShares', code, 'liveMembers');
  const listener = memberProfileListener(uid, onData, onError);
  const unsubscribe = onSnapshot(members, { includeMetadataChanges: true }, snapshot => {
    if (snapshot.metadata.fromCache) return;
    listener.update(snapshot.docs.map(item => item.data()).filter(item => item.code === code || item.status === 'blocked'));
  }, error => { listener.close(); onError(error); });
  return () => { listener.close(); unsubscribe(); };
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
