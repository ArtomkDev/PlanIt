import { 
  doc, 
  getDoc, 
  collection, 
  getDocs, 
  onSnapshot,
  onSnapshotsInSync,
  getDocFromServer,
  getDocsFromServer,
  query,
  where,
  waitForPendingWrites,
  runTransaction,
  serverTimestamp,
  updateDoc,
} from "firebase/firestore";
import { getMetadata, ref as storageRef } from "firebase/storage";
import { db, storage } from "./firebase";
import createDefaultData from './createDefaultData';
import { deleteAllUserCloudData, requestServerAccountDeletion } from '../services/accountDeletionService';
import { logCrashlyticsError } from '../utils/analytics/crashlytics';
import { getDeviceId } from '../utils/deviceService';
import { hasScheduleDataChanged } from '../utils/scheduleDataFingerprint';
import { getPendingFileRemovals, getReferencedFiles, getScheduleAttachmentLists } from '../utils/scheduleAttachments';
import { pickLiveOwnFields, withLiveOwnFields } from '../utils/liveScheduleData';
import {
  getSyncBase, getSyncHistory, getTaskTransfers, hasSyncContentChanged, isConfirmedSyncWrite, prepareCloudFields,
  TOMBSTONE_MIN_RETENTION_MS,
} from '../utils/scheduleSync';
import { timestampToMs } from '../utils/scheduleTime';

let isAccountBeingDeleted = false;
let accountDeletionLockCount = 0;
const DEVICE_SYNC_CLEANUP_THROTTLE_MS = 30 * 60 * 1000;
const DEAD_DEVICE_MS = 180 * 24 * 60 * 60 * 1000;
const TOMBSTONE_WATERMARK_SAFETY_MS = 5 * 60 * 1000;
const ACCOUNT_DELETION_PENDING_WRITES_TIMEOUT_MS = 15 * 1000;
const MAX_SYNC_TRANSACTION_ENTITIES = 450;
const TOMBSTONE_CLEANUP_CONCURRENCY = 10;
const ATTACHMENT_CHECK_CONCURRENCY = 4;
const cleanupStateByUser = new Map();

export class ScheduleSyncConflictError extends Error {
  constructor(conflicts, committed = null) {
    super('Cloud data changed while this device was saving.');
    this.name = 'ScheduleSyncConflictError';
    this.code = 'sync/conflict';
    this.conflicts = conflicts;
    this.committed = committed;
  }
}

export const beginAccountDeletion = () => {
  accountDeletionLockCount += 1;
  isAccountBeingDeleted = true;
  let isReleased = false;

  return () => {
    if (isReleased) return;
    isReleased = true;
    accountDeletionLockCount = Math.max(0, accountDeletionLockCount - 1);
    isAccountBeingDeleted = accountDeletionLockCount > 0;
  };
};

const ensureVersioning = (data) => {
  const now = Date.now();
  const lastMod = timestampToMs(data.lastModified) || now;
  const version = Number(data.version) || 1;
  const normalized = {
    ...data,
    version,
    baseVersion: version,
    lastModified: lastMod,
    lastSynced: lastMod, 
  };
  if (data.deletedAt) normalized.deletedAt = timestampToMs(data.deletedAt) || data.deletedAt;
  return normalized;
};

const createMissingGlobalData = () => ({
  ...createDefaultData().global,
  currentScheduleId: null,
  version: 0,
  baseVersion: 0,
  lastModified: 0,
  lastSynced: 0,
  _cloudMissing: true,
});

// Firestore stores one readable document per entity. `id`, `baseVersion`, and
// `lastSynced` are client state derived from the document path/version and are
// intentionally not duplicated in the cloud document.
const toCloudDocument = (entity = {}) => {
  const {
    liveCache: _localLiveCache,
    id: _localId,
    baseVersion: _localBaseVersion,
    lastSynced: _localLastSynced,
    _cloudMissing: _localMissingMarker,
    deletionCommittedAt: _serverDeletionClock,
    ...cloudData
  } = entity;
  return prepareCloudFields(cloudData);
};

const fromCloudDocument = (data = {}, id = null) => {
  if (data?._c || data?._p) {
    const error = new Error('Compressed Firestore documents are not supported by the current schema.');
    error.code = 'sync/unsupported-cloud-schema';
    throw error;
  }
  const { deletionCommittedAt: _serverDeletionClock, ...scheduleData } = data;
  return ensureVersioning({
    ...scheduleData,
    ...(id ? { id } : {}),
  });
};

const getDeviceSyncWatermark = (devices, now) => {
  let watermark = now;
  for (const docSnap of devices) {
    const deviceData = docSnap.data() || {};
    if ((deviceData.status || 'active') !== 'active') continue;
    const syncTime = timestampToMs(deviceData.lastSyncTime) || 0;
    const activityTime = Math.max(syncTime, ...['lastSeenAt', 'lastLogin', 'createdAt']
      .map((field) => timestampToMs(deviceData[field]) || 0));
    if (!activityTime || now - activityTime < DEAD_DEVICE_MS) {
      watermark = Math.min(watermark, syncTime <= now ? syncTime : 0);
    }
  }
  return watermark;
};

export const isTombstoneSafeToDelete = (data, watermark, now = Date.now()) => {
  if (!data?.isDeleted) return false;
  const deletedAt = timestampToMs(data.deletionCommittedAt)
    || timestampToMs(data.deletedAt) || timestampToMs(data.lastModified) || 0;
  if (deletedAt <= 0 || now - deletedAt < TOMBSTONE_MIN_RETENTION_MS) return false;
  const safeWatermark = Math.max(0, (Number(watermark) || 0) - TOMBSTONE_WATERMARK_SAFETY_MS);
  return deletedAt <= safeWatermark;
};

const recordDeviceSync = async (userId, isActive) => {
  const deviceId = await getDeviceId();
  if (!deviceId || !isActive()) return null;
  const deviceRef = doc(db, 'users', userId, 'devices', deviceId);
  await updateDoc(deviceRef, {
    lastSyncTime: serverTimestamp(),
    lastSeenAt: serverTimestamp(),
  });
  return deviceId;
};

const runDeviceSyncTimeAndCleanUp = async (userId, isActive, acknowledgeSync) => {
  try {
    const deviceId = await (acknowledgeSync ? recordDeviceSync(userId, isActive) : getDeviceId());
    if (!deviceId || !isActive()) return;
    const schedulesRef = collection(db, 'users', userId, 'schedules');
    const deletedSchedulesQuery = query(schedulesRef, where('isDeleted', '==', true));
    const schedulesSnap = await getDocsFromServer(deletedSchedulesQuery);
    if (schedulesSnap.empty || !isActive()) return;

    // Derive both clocks from current server state before attempting permanent cleanup.
    const devices = (await getDocsFromServer(collection(db, 'users', userId, 'devices'))).docs;
    const heartbeat = devices.find((snapshot) => snapshot.id === deviceId)?.data();
    const now = timestampToMs(heartbeat?.lastSyncTime);
    if (!now || heartbeat?.status !== 'active' || !isActive()) return;
    const watermark = getDeviceSyncWatermark(devices, now);

    const candidates = schedulesSnap.docs
      .filter(snapshot => isTombstoneSafeToDelete(snapshot.data(), watermark, now))
      .slice(0, MAX_SYNC_TRANSACTION_ENTITIES);
    for (let start = 0; isActive() && start < candidates.length; start += TOMBSTONE_CLEANUP_CONCURRENCY) {
      const batch = candidates.slice(start, start + TOMBSTONE_CLEANUP_CONCURRENCY);
      const results = await Promise.allSettled(batch.map(snapshot => runTransaction(db, async transaction => {
        const data = (await transaction.get(snapshot.ref)).data();
        // A different device may have restored the schedule after the collection scan.
        if (!isActive() || !data || !isTombstoneSafeToDelete(data, watermark, now)) return;
        if (timestampToMs(data.deletionCommittedAt)) {
          transaction.delete(snapshot.ref);
          return;
        }
        transaction.update(snapshot.ref, {
          version: Number.isInteger(data.version) ? data.version + 1 : 1,
          deletionCommittedAt: serverTimestamp(),
        });
      })));
      for (const result of results) {
        if (result.status === 'rejected') console.error(result.reason);
      }
    }
  } catch (error) {
    console.error(error);
  }
};

const cancelDeviceSyncCleanup = (userId) => {
  const state = cleanupStateByUser.get(userId);
  if (state?.timeoutId) clearTimeout(state.timeoutId);
  cleanupStateByUser.delete(userId);
};

export const updateDeviceSyncTimeAndCleanUp = async (userId, options = {}) => {
  if (isAccountBeingDeleted || !userId) return;

  const { force = false, acknowledgeSync = true } = options;
  const now = Date.now();
  const state = cleanupStateByUser.get(userId) || {
    lastStartedAt: 0,
    inFlight: null,
    timeoutId: null,
  };
  const isActive = () => cleanupStateByUser.get(userId) === state && !isAccountBeingDeleted;

  if (state.inFlight) {
    return state.inFlight;
  }

  const msSinceLastRun = now - (state.lastStartedAt || 0);
  if (!force && msSinceLastRun < DEVICE_SYNC_CLEANUP_THROTTLE_MS) {
    if (!state.timeoutId) {
      state.timeoutId = setTimeout(() => {
        if (cleanupStateByUser.get(userId) !== state) return;
        state.timeoutId = null;
        updateDeviceSyncTimeAndCleanUp(userId, { force: true, acknowledgeSync: false });
      }, DEVICE_SYNC_CLEANUP_THROTTLE_MS - msSinceLastRun);
    }
    cleanupStateByUser.set(userId, state);
    if (acknowledgeSync) await recordDeviceSync(userId, isActive).catch(console.error);
    return;
  }

  if (state.timeoutId) {
    clearTimeout(state.timeoutId);
    state.timeoutId = null;
  }

  state.lastStartedAt = now;
  cleanupStateByUser.set(userId, state);
  state.inFlight = runDeviceSyncTimeAndCleanUp(userId, isActive, acknowledgeSync)
    .finally(() => { state.inFlight = null; });

  return state.inFlight;
};

const applyScheduleChanges = (previous, snapshot) => {
  if (!previous) return snapshot.docs.map(item => fromCloudDocument(item.data(), item.id));

  // Firestore indices are relative to the list after all preceding changes.
  // Keep earlier arrays intact while their async deliveries are still queued.
  let next = previous;
  for (const { type, doc, oldIndex, newIndex } of snapshot.docChanges()) {
    const item = type === 'removed' ? null : fromCloudDocument(doc.data(), doc.id);
    if (oldIndex === newIndex && !hasScheduleDataChanged(next[oldIndex], item)) continue;
    if (next === previous) next = previous.slice();
    if (oldIndex !== -1) next.splice(oldIndex, 1);
    if (newIndex !== -1) next.splice(newIndex, 0, item);
  }
  return next;
};

export const subscribeToSchedule = (userId, onDataUpdate, onError) => {
  let globalData = null;
  let schedulesList = null;
  let globalFromCache = true;
  let schedulesFromCache = true;
  let globalHasPendingWrites = false;
  let schedulesHasPendingWrites = false;
  let lastEmitted = null;
  let lastEmittedFromCache = null;
  let lastEmittedPendingWrites = null;
  let subscriptionActive = true;
  const unsubscribers = [];
  const unsubscribe = () => {
    if (!subscriptionActive) return;
    subscriptionActive = false;
    cancelDeviceSyncCleanup(userId);
    for (const stop of unsubscribers) stop();
  };

  // Firestore does not await async snapshot handlers. Keep deliveries strictly
  // ordered so an older, slower snapshot can never finish after a newer one and
  // overwrite the UI with stale data.
  let deliveryQueue = Promise.resolve();

  const enqueueDataUpdate = (payload, isFromCache, metadata) => {
    deliveryQueue = deliveryQueue
      .then(() => (
        subscriptionActive
          ? onDataUpdate(payload, isFromCache, metadata)
          : undefined
      ))
      .catch((error) => {
        if (subscriptionActive) onError?.(error);
      });
  };

  const handleSnapshotError = (error) => {
    if (!subscriptionActive) return;
    unsubscribe();
    onError?.(error);
  };

  const checkAndEmit = () => {
    if (subscriptionActive && globalData !== null && schedulesList !== null) {
      const isFromCache = globalFromCache || schedulesFromCache;
      const hasPendingWrites = globalHasPendingWrites || schedulesHasPendingWrites;
      const payload = { global: globalData, schedules: schedulesList };
      const hasDataChanged = globalData !== lastEmitted?.global || schedulesList !== lastEmitted?.schedules;
      const cacheStateChanged = isFromCache !== lastEmittedFromCache;
      const pendingStateChanged = hasPendingWrites !== lastEmittedPendingWrites;

      if (!hasDataChanged && !cacheStateChanged && !pendingStateChanged) return;

      lastEmitted = payload;
      lastEmittedFromCache = isFromCache;
      lastEmittedPendingWrites = hasPendingWrites;

      enqueueDataUpdate(payload, isFromCache, {
        hasDataChanged,
        cacheStateChanged,
        hasPendingWrites,
        pendingStateChanged,
      });
    }
  };

  const listen = (reference, receive) => {
    if (!subscriptionActive) return;
    const onSnapshotReceived = (snapshot) => {
      if (!subscriptionActive) return;
      try {
        receive(snapshot);
      } catch (error) {
        handleSnapshotError(error);
      }
    };
    try {
      const stop = onSnapshot(reference, { includeMetadataChanges: true }, onSnapshotReceived, handleSnapshotError);
      if (subscriptionActive) unsubscribers.push(stop);
      else stop();
    } catch (error) {
      handleSnapshotError(error);
    }
  };

  listen(doc(db, 'users', userId, 'global', 'settings'), (docSnap) => {
    globalFromCache = docSnap.metadata.fromCache;
    globalHasPendingWrites = docSnap.metadata.hasPendingWrites;
    const nextGlobal = docSnap.exists()
      ? fromCloudDocument(docSnap.data())
      : createMissingGlobalData();
    if (hasScheduleDataChanged(globalData, nextGlobal)) globalData = nextGlobal;
  });

  listen(collection(db, 'users', userId, 'schedules'), (querySnapshot) => {
    schedulesFromCache = querySnapshot.metadata.fromCache;
    schedulesHasPendingWrites = querySnapshot.metadata.hasPendingWrites;
    schedulesList = applyScheduleChanges(schedulesList, querySnapshot);
  });

  // A single commit can change both listeners. Publish once they have both
  // fired, still checking each snapshot's cache and pending-write metadata.
  if (subscriptionActive) {
    try {
      unsubscribers.push(onSnapshotsInSync(db, checkAndEmit));
    } catch (error) {
      handleSnapshotError(error);
    }
  }
  return unsubscribe;
};

// A null selection includes schedules created on another device since the last app launch.
export const getBackgroundSchedulesFromServer = async (userId, ids) => {
  const deviceId = await getDeviceId();
  const [deviceSnap, result] = await Promise.all([
    getDocFromServer(doc(db, 'users', userId, 'devices', deviceId)),
    ids === null
      ? getDocsFromServer(collection(db, 'users', userId, 'schedules'))
      : Promise.all(ids.map(id => getDocFromServer(doc(db, 'users', userId, 'schedules', id)))),
  ]);
  requireConfirmedSnapshot(deviceSnap);
  if (!deviceSnap.exists() || deviceSnap.data().status !== 'active') {
    const error = new Error('The device session is no longer active.');
    error.code = 'device/revoked';
    throw error;
  }
  if (ids === null) requireConfirmedSnapshot(result);
  const schedules = [];
  for (const snapshot of ids === null ? result.docs : result) {
    requireConfirmedSnapshot(snapshot);
    if (!snapshot.exists() || snapshot.data().isDeleted) continue;
    schedules.push(fromCloudDocument(snapshot.data(), snapshot.id));
  }
  if (!schedules.some(item => item.liveCode)) return schedules;
  const { resolveLiveSchedule } = require('../services/liveScheduleService');
  const resolved = await Promise.all(schedules.map(async item => {
    if (!item.liveCode) return item;
    try { return await resolveLiveSchedule(item); }
    catch (error) {
      if (error.message === 'not_found') return null;
      throw error;
    }
  }));
  return resolved.filter(Boolean);
};

export const getWidgetScheduleFromServer = async (userId, scheduleId) => {
  const schedules = await getBackgroundSchedulesFromServer(userId, [scheduleId]);
  return schedules[0] || null;
};

export const getSchedule = async (userId) => {
  const globalRef = doc(db, 'users', userId, 'global', 'settings');
  const schedulesRef = collection(db, 'users', userId, 'schedules');
  const [globalSnap, schedulesSnap] = await Promise.all([
    getDoc(globalRef),
    getDocs(schedulesRef),
  ]);

  let globalData = null;
  if (globalSnap.exists()) {
    globalData = fromCloudDocument(globalSnap.data());
  }

  const schedulesList = schedulesSnap.docs.map((docSnap) => (
    fromCloudDocument(docSnap.data(), docSnap.id)
  ));

  if (!globalData && schedulesList.length === 0) {
    return createDefaultData();
  }

  if (!globalData) {
    globalData = createMissingGlobalData();
  }

  return { global: globalData, schedules: schedulesList };
};

const requireConfirmedSnapshot = (snapshot) => {
  if (!snapshot.metadata?.hasPendingWrites && !snapshot.metadata?.fromCache) return;
  const error = new Error('The server has not confirmed the schedule snapshot.');
  error.code = 'unavailable';
  throw error;
};

export const getGlobalSettingsFromServer = async (userId) => {
  const snapshot = await getDocFromServer(doc(db, 'users', userId, 'global', 'settings'));
  requireConfirmedSnapshot(snapshot);
  return snapshot.exists() ? fromCloudDocument(snapshot.data()) : createMissingGlobalData();
};

export const getScheduleFromServer = async (userId) => {
  const [global, schedulesSnap] = await Promise.all([
    getGlobalSettingsFromServer(userId),
    getDocsFromServer(collection(db, 'users', userId, 'schedules')),
  ]);
  requireConfirmedSnapshot(schedulesSnap);
  const schedules = schedulesSnap.docs.map(snapshot => fromCloudDocument(snapshot.data(), snapshot.id));
  if (global._cloudMissing && !schedules.length) return null;
  return { global, schedules };
};

const checkCloudVersion = ({ kind, id, entity, base }, snapshot) => {
  const previous = snapshot.exists() ? snapshot.data() : null;
  const remote = previous ? fromCloudDocument(previous, kind === 'schedule' ? id : null) : null;
  const remoteVersion = remote ? Number(remote.version) || 1 : 0;
  const expectedVersion = Number(entity.baseVersion ?? entity.version) || 0;
  const conflict = () => new ScheduleSyncConflictError([{ kind, id, expectedVersion, remoteVersion }]);
  if (isConfirmedSyncWrite(entity, remote)) return { previous, unchanged: remote };
  if (kind === 'schedule' && entity.liveCode && !entity.isDeleted) {
    const followed = remote?.liveCode === entity.liveCode && !remote.isDeleted;
    if (followed) {
      // Owner revisions can advance the pointer without touching private tasks.
      // A second device of the follower can change those tasks too.
      const own = pickLiveOwnFields(remote);
      const ownerAdvanced = remote.sourceVersion > entity.sourceVersion
        || (remote.projectionRevision || 0) > (entity.projectionRevision || 0);
      if (remoteVersion < expectedVersion || (remoteVersion > expectedVersion && !ownerAdvanced)) throw conflict();
      if ((base || remoteVersion > expectedVersion) && hasScheduleDataChanged(own, base || {})) throw conflict();
    }
    return { previous, remoteVersion, expectedVersion: remoteVersion, subscription: followed ? remote : null };
  }
  const wasPreviouslySynced = (Number(entity.lastSynced) || 0) > 0;
  const missingPreviouslySyncedSchedule = kind === 'schedule'
    && !remote
    && expectedVersion > 0
    && wasPreviouslySynced
    && !entity.isDeleted;

  if ((remote && (remoteVersion !== expectedVersion || (base && hasSyncContentChanged(remote, base))))
    || missingPreviouslySyncedSchedule) {
    throw conflict();
  }

  return { previous, remoteVersion, expectedVersion };
};

const writeCloudEntity = (transaction, { kind, id, entity: draft, ref }, versions, now) => {
  if (versions.unchanged) return versions.unchanged;
  const { previous, remoteVersion, expectedVersion, subscription } = versions;
  const acknowledgedAt = Math.max(now, Number(draft.lastModified) || 0);
  if (kind === 'schedule' && draft.liveCode && !draft.isDeleted && !subscription) {
    // The owner or the follower ended the subscription; its own fields end with it.
    return previous ? fromCloudDocument(previous, id) : { ...draft, isDeleted: true, lastSynced: acknowledgedAt };
  }
  const entity = subscription ? withLiveOwnFields(subscription, draft) : draft;
  if (kind === 'schedule' && !previous && entity.isDeleted) {
    return {
      ...entity,
      version: expectedVersion,
      baseVersion: expectedVersion,
      lastSynced: acknowledgedAt,
    };
  }

  const nextVersion = remoteVersion + 1;
  const cloudDocument = toCloudDocument({
    ...entity,
    lastModified: acknowledgedAt,
    version: nextVersion,
  });
  if (kind === 'global' && previous) {
    for (const field of ['watermark', 'watermarkUpdatedAt']) {
      if (Object.hasOwn(previous, field)) cloudDocument[field] = previous[field];
    }
  }
  if (kind === 'schedule' && entity.isDeleted === true) {
    cloudDocument.deletionCommittedAt = previous?.deletionCommittedAt || serverTimestamp();
  }
  // A field update replaces each changed array or map as a unit. A removal
  // or a key that could be interpreted as a field path needs a full replacement.
  const canPatch = previous && !entity.isDeleted
    && Object.keys(previous).every(key => Object.hasOwn(cloudDocument, key))
    && Object.keys(cloudDocument).every(key => /^[a-zA-Z_][a-zA-Z_0-9]*$/.test(key));
  if (canPatch) {
    const changes = Object.entries(cloudDocument).filter(([key, value]) => (
      key === 'version' || key === 'lastModified' || !Object.hasOwn(previous, key)
      || hasScheduleDataChanged(previous[key], value)
    ));
    transaction.update(ref, Object.fromEntries(changes));
  } else {
    transaction.set(ref, cloudDocument);
  }
  // Acknowledge the exact stored shape, including omitted undefined fields.
  return fromCloudDocument(cloudDocument, kind === 'schedule' ? id : null);
};

const getAttachmentReferenceKey = (attachment) => {
  const fileId = attachment?.fileId || attachment?.libraryId;
  if (attachment?.storagePath) return `path:${attachment.storagePath}`;
  return fileId ? `id:${fileId}` : null;
};

const getAddedAttachmentReferences = (schedule, previous) => {
  // Deleting an absent document acknowledges the draft without writing any references.
  if (!previous && schedule.isDeleted) return [];
  const existing = new Map();
  for (const attachment of getScheduleAttachmentLists(previous).flat()) {
    const key = getAttachmentReferenceKey(attachment);
    if (key) existing.set(key, (existing.get(key) || 0) + 1);
  }
  return getScheduleAttachmentLists(schedule).flat().filter((attachment) => {
    const key = getAttachmentReferenceKey(attachment);
    if (!key) return false;
    const previousCount = existing.get(key) || 0;
    if (previousCount > 0) existing.set(key, previousCount - 1);
    return previousCount === 0;
  });
};

const getFileLibrary = (global) => Array.isArray(global?.fileLibrary) ? global.fileLibrary : [];

const unavailableAttachment = () => {
  const error = new Error('An attachment was removed. Remove its reference, then sync again.');
  error.code = 'sync/attachment-unavailable';
  return error;
};

const verifyAttachmentWrites = async (userId, current, next, addedReferences) => {
  const currentLibrary = getFileLibrary(current);
  const nextLibrary = getFileLibrary(next);
  const existingPaths = new Set(currentLibrary.map((file) => file?.storagePath).filter(Boolean));
  const nextPaths = new Set(nextLibrary.map((file) => file?.storagePath).filter(Boolean));
  const queuedPaths = new Set([current, next].flatMap((settings) => (
    Array.isArray(settings?.attachmentDeletionQueue) ? settings.attachmentDeletionQueue.map((file) => file?.storagePath) : []
  )).filter(Boolean));
  const nextFilesById = new Map(nextLibrary.filter((file) => (
    (file?.storagePath && !queuedPaths.has(file.storagePath)) || file?.storageMode === 'local'
  )).map((file) => [file.fileId || file.libraryId || file.id, file]));

  const pathsToCheck = new Set([...nextPaths].filter((path) => !existingPaths.has(path)));
  for (const attachment of addedReferences) {
    if (attachment.storagePath) {
      pathsToCheck.add(attachment.storagePath);
    } else {
      const libraryFile = nextFilesById.get(attachment.fileId || attachment.libraryId);
      if (!libraryFile) throw unavailableAttachment();
      if (libraryFile.storagePath) pathsToCheck.add(libraryFile.storagePath);
    }
  }

  const paths = [...pathsToCheck];
  for (const path of paths) {
    if (typeof path !== 'string' || !path.startsWith(`users/${userId}/attachments/`)
      || queuedPaths.has(path)) throw unavailableAttachment();
  }
  for (let start = 0; start < paths.length; start += ATTACHMENT_CHECK_CONCURRENCY) {
    await Promise.all(paths.slice(start, start + ATTACHMENT_CHECK_CONCURRENCY).map(async path => {
      try {
        const metadata = await getMetadata(storageRef(storage, path));
        if (!metadata.size) throw unavailableAttachment();
      } catch (error) {
        if (error?.code !== 'storage/object-not-found') throw error;
        throw unavailableAttachment();
      }
    }));
  }
};

const checkFileRemovals = async (userId, transaction, entries, removed) => {
  if (!removed.length) return;
  const edited = entries.filter(entry => entry.kind === 'schedule').map(entry => entry.entity);
  const written = new Set(edited.map(item => item.id));
  const listing = await getDocsFromServer(collection(db, 'users', userId, 'schedules'));
  requireConfirmedSnapshot(listing);
  // The client SDK can only read individual documents in a transaction.
  // Include untouched schedules in its read set so an intervening edit retries.
  const others = await Promise.all(listing.docs.filter(item => !written.has(item.id))
    .map(item => transaction.get(item.ref)));
  if (getReferencedFiles(removed, [...edited, ...others.map(snapshot => snapshot.data())]).length) {
    throw new ScheduleSyncConflictError([{ kind: 'global', id: '__global__', reason: 'file-in-use' }]);
  }
};

const commitCloudEntities = async (userId, entries, now) => {
  let attempted;
  return runTransaction(db, async (transaction) => {
    attempted = null;
    const snapshots = await Promise.all(entries.map(({ ref }) => transaction.get(ref)));
    const versions = entries.map((entry, index) => checkCloudVersion(entry, snapshots[index]));
    if (entries.length > 1 && versions.some(version => version.unchanged)) {
      // Another device may have moved the same task elsewhere. The source
      // alone cannot prove this pair of writes already committed.
      const confirmed = new Set(entries.filter((_, index) => versions[index].unchanged));
      for (const { source, destination } of getTaskTransfers(entries.filter(entry => entry.kind === 'schedule'))) {
        if (confirmed.has(source) && !confirmed.has(destination)) {
          throw new ScheduleSyncConflictError([{ kind: 'schedule', id: source.id, reason: 'task-moved' }]);
        }
      }
    }
    const ended = versions.findIndex(version => version.subscription === null);
    if (entries.length > 1 && ended !== -1) {
      // Reconcile an ended subscription before removing anything from its source.
      throw new ScheduleSyncConflictError([{ kind: 'schedule', id: entries[ended].id }]);
    }
    const globalIndex = entries.findIndex((entry) => entry.kind === 'global');
    const references = entries.map((entry, index) => entry.kind === 'schedule'
      ? getAddedAttachmentReferences(entry.entity, versions[index].previous)
      : []);
    const addedReferences = references.flat();
    const writes = entries.map(({ ref, kind, id }, i) => ({ ref, kind, id, expectedVersion: versions[i].remoteVersion }));
    if (globalIndex >= 0 || addedReferences.length > 0) {
      const globalSnapshot = globalIndex >= 0 ? snapshots[globalIndex]
        : await transaction.get(doc(db, 'users', userId, 'global', 'settings'));
      const current = globalSnapshot.data();
      const next = entries[globalIndex]?.entity || current;
      await checkFileRemovals(userId, transaction, entries, getPendingFileRemovals(current, next));
      await verifyAttachmentWrites(userId, current, next, addedReferences);
      // A new document is absent from a concurrent removal's read set. Change
      // the library version in the same commit so that removal must recheck it.
      const createsReference = references.some((items, i) => items.length && !versions[i].previous);
      const confirmed = versions[globalIndex]?.unchanged;
      if (createsReference && (globalIndex < 0 || confirmed) && Number.isInteger(current?.version)
        && getFileLibrary(current).some(file => file?.storagePath)) {
        const version = current.version + 1;
        transaction.update(globalSnapshot.ref, { version });
        writes.push({ ref: globalSnapshot.ref, kind: 'global', id: '__global__', expectedVersion: current.version });
        if (confirmed) versions[globalIndex].unchanged = { ...confirmed, version, baseVersion: version };
      }
    }
    const result = entries.map((entry, index) => writeCloudEntity(transaction, entry, versions[index], now));
    attempted = writes;
    return result;
  }).catch(async error => {
    // The version rule can reject a racing commit before the SDK reports a
    // failed precondition. A real access failure must stay an access failure.
    if (!attempted || error?.code !== 'permission-denied') throw error;
    const changes = await Promise.all(attempted.map(async ({ ref, kind, id, expectedVersion }) => {
      if (expectedVersion === undefined) return null;
      const snapshot = await getDocFromServer(ref);
      requireConfirmedSnapshot(snapshot);
      const remoteVersion = Number(snapshot.data()?.version) || 0;
      return remoteVersion > expectedVersion ? { kind, id, expectedVersion, remoteVersion } : null;
    })).catch(() => { throw error; });
    const conflicts = changes.filter(Boolean);
    if (conflicts.length) throw new ScheduleSyncConflictError(conflicts);
    throw error;
  });
};

export const saveSchedule = async (userId, data, isPartialUpdate = false, history = data?._sync) => {
  if (isAccountBeingDeleted) {
    const error = new Error('Account deletion is in progress.');
    error.code = 'sync/account-deletion-in-progress';
    throw error;
  }
  if (!userId) {
    const error = new Error('A user id is required to save a schedule.');
    error.code = 'sync/invalid-user';
    throw error;
  }

  const schedules = Array.isArray(data?.schedules)
    ? data.schedules.filter((schedule) => schedule?.id)
    : [];
  const entityCount = schedules.length + (data?.global ? 1 : 0);
  if (entityCount > MAX_SYNC_TRANSACTION_ENTITIES) {
    const error = new Error('Too many changed schedules for one save operation.');
    error.code = 'sync/too-many-entities';
    throw error;
  }

  const now = Date.now();
  const records = getSyncHistory(history);
  const entries = [
    ...(data?.global ? [{
      kind: 'global',
      id: '__global__',
      entity: data.global,
      base: getSyncBase(data.global, records.get(null)),
      ref: doc(db, 'users', userId, 'global', 'settings'),
    }] : []),
    ...schedules.map((schedule) => ({
      kind: 'schedule',
      id: schedule.id,
      entity: schedule,
      base: getSyncBase(schedule, records.get(schedule.id)),
      ref: doc(db, 'users', userId, 'schedules', schedule.id),
    })),
  ];

  // Transfer library changes and their schedule references in the same transaction.
  const hasAttachmentDeletion = Array.isArray(data?.global?.attachmentDeletionQueue)
    && data.global.attachmentDeletionQueue.length > 0;
  const referencing = entries.filter(({ kind, entity }) => kind === 'schedule'
    && (data?.global || !(entity.baseVersion ?? entity.version))
    && getScheduleAttachmentLists(entity).some(attachments => attachments.some(getAttachmentReferenceKey)));
  const related = new Set();
  if (hasAttachmentDeletion || (data?.global && referencing.length)) {
    entries.forEach(entry => related.add(entry));
  } else if (schedules.length > 1) {
    referencing.forEach(entry => related.add(entry));
    for (const { source, destination } of getTaskTransfers(entries.filter(entry => entry.kind === 'schedule'))) {
      related.add(source);
      related.add(destination);
    }
  }
  const batches = entries.filter(entry => !related.has(entry)).map(entry => [entry]);
  if (related.size) batches.push([...related]);
  const settled = await Promise.allSettled(batches.map((batch) => commitCloudEntities(userId, batch, now)));
  const committed = {
    global: null,
    schedules: [],
    committedAt: now,
    partial: isPartialUpdate !== false,
  };
  const conflicts = [];
  const failures = [];

  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      result.value.forEach((entity, entityIndex) => {
        if (batches[index][entityIndex].kind === 'global') committed.global = entity;
        else committed.schedules.push(entity);
      });
      return;
    }
    if (result.reason?.code === 'sync/conflict') {
      conflicts.push(...(result.reason.conflicts || []));
    } else {
      failures.push(result.reason);
    }
  });

  if (committed.global || committed.schedules.length > 0) {
    // A partial cloud save proves activity. Only a durable full snapshot advances lastSyncTime.
    getDeviceId().then((deviceId) => {
      if (!deviceId || isAccountBeingDeleted) return;
      return updateDoc(doc(db, 'users', userId, 'devices', deviceId), {
        lastSeenAt: serverTimestamp(),
      });
    }).catch((error) => logCrashlyticsError(error, 'updateDeviceAfterSave_Firestore'));
  }

  if (conflicts.length > 0) {
    const error = new ScheduleSyncConflictError(conflicts, committed);
    error.failures = failures;
    if (failures.length) logCrashlyticsError(failures[0], 'saveSchedule_Firestore');
    throw error;
  }
  if (failures.length > 0) {
    const error = failures[0];
    error.committed = committed;
    logCrashlyticsError(error, 'saveSchedule_Firestore');
    throw error;
  }

  return committed;
};

export const deleteUserSchedule = async (userId, scheduleId) => {
  if (isAccountBeingDeleted) return;

  try {
    const scheduleRef = doc(db, 'users', userId, 'schedules', scheduleId);
    const docSnap = await getDocFromServer(scheduleRef);
    const data = docSnap.exists() ? fromCloudDocument(docSnap.data(), scheduleId) : {};

    const now = Date.now();
    await saveSchedule(userId, {
      schedules: [{
        ...data,
        id: scheduleId,
        isDeleted: true,
        version: Number(data.version) || 0,
        baseVersion: Number(data.version) || 0,
        lastModified: now,
        lastSynced: timestampToMs(data.lastModified) || 0,
        deletedAt: now,
      }],
    }, true);
  } catch (error) {
    logCrashlyticsError(error, 'deleteUserSchedule_Firestore');
    throw error;
  }
};

export const resetUserSchedules = async (userId) => {
  if (isAccountBeingDeleted) return null;
  if (!userId) {
    const error = new Error('A user id is required to reset schedules.');
    error.code = 'sync/invalid-user';
    throw error;
  }

  try {
    // A reset is an explicitly confirmed destructive operation. Always build it
    // from authoritative server versions instead of the initiating device's
    // possibly stale cache. If another device writes during the reset,
    // saveSchedule reports a version conflict; re-read and retry so the reset
    // cannot finish in a half-deleted state.
    const maxAttempts = 5;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const cloudData = await getScheduleFromServer(userId);
      if (!cloudData) return null;

      const now = Date.now();
      const activeSchedules = (cloudData.schedules || []).filter((schedule) => !schedule.isDeleted);
      const tombstones = activeSchedules.map((schedule) => {
        const deletedAt = Math.max(
          now,
          (Number(schedule.lastModified) || 0) + 1,
          (Number(schedule.deletedAt) || 0) + 1,
        );
        return {
          ...schedule,
          isDeleted: true,
          deletedAt,
          lastModified: deletedAt,
        };
      });
      const shouldClearCurrentSchedule = cloudData.global?.currentScheduleId != null;
      const schedulesPerAttempt = MAX_SYNC_TRANSACTION_ENTITIES - (shouldClearCurrentSchedule ? 1 : 0);
      const tombstoneBatch = tombstones.slice(0, schedulesPerAttempt);

      if (tombstones.length === 0 && !shouldClearCurrentSchedule) {
        return cloudData;
      }

      const resetDraft = {
        ...(shouldClearCurrentSchedule ? {
          global: {
            ...cloudData.global,
            currentScheduleId: null,
            lastModified: Math.max(
              now,
              (Number(cloudData.global?.lastModified) || 0) + 1,
            ),
          },
        } : {}),
        ...(tombstoneBatch.length > 0 ? { schedules: tombstoneBatch } : {}),
      };

      try {
        await saveSchedule(userId, resetDraft, true);
      } catch (error) {
        if (error?.code === 'sync/conflict' && attempt < maxAttempts - 1) {
          continue;
        }
        throw error;
      }

      const verifiedCloudData = await getScheduleFromServer(userId);
      const hasActiveSchedules = (verifiedCloudData?.schedules || []).some(
        (schedule) => !schedule.isDeleted,
      );
      if (!hasActiveSchedules && verifiedCloudData?.global?.currentScheduleId == null) {
        return verifiedCloudData;
      }
    }

    const error = new Error('Schedules changed continuously while the reset was being completed.');
    error.code = 'sync/reset-incomplete';
    throw error;
  } catch (error) {
    logCrashlyticsError(error, 'resetUserSchedules_Firestore');
    throw error;
  }
};

export const deleteAllUserData = async (userId, receiptId) => {
  const releaseDeletionLock = beginAccountDeletion();
  cancelDeviceSyncCleanup(userId);

  try {
    // Flush writes already queued by listeners before server-side deletion starts.
    let pendingWritesTimeoutId;
    await Promise.race([
      waitForPendingWrites(db),
      new Promise((_, reject) => {
        pendingWritesTimeoutId = setTimeout(() => {
          const error = new Error(
            'Timed out while waiting for pending account writes.',
          );
          error.code = 'account-deletion/pending-writes-timeout';
          reject(error);
        }, ACCOUNT_DELETION_PENDING_WRITES_TIMEOUT_MS);
      }),
    ]).finally(() => clearTimeout(pendingWritesTimeoutId));
    const serverManaged = await requestServerAccountDeletion(userId, receiptId);
    if (!serverManaged) await deleteAllUserCloudData(userId);
    return serverManaged;
  } catch (error) {
    logCrashlyticsError(error, 'deleteAllUserData_Firestore');
    throw error;
  } finally {
    releaseDeletionLock();
  }
};
