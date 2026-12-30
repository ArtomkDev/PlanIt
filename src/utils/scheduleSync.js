import { getScheduleDataFingerprint, hasScheduleDataChanged } from './scheduleDataFingerprint';
import { mergeSyncFields } from './scheduleSyncMerge';
import { getPendingFileRemovals, getReferencedFiles } from './scheduleAttachments';
import { createIndependentSchedule } from './scheduleIdentity';
import { getScheduleDisplayName } from './scheduleDisplay';
import { t } from './i18n';
import { getLiveScheduleView, pickLiveOwnFields, withLiveCache, withLiveOwnFields } from './liveScheduleData';

export const TOMBSTONE_MIN_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

const MAX_CLOUD_SCHEDULE_NAME_LENGTH = 120;
const SYNC_META_KEYS = new Set([
  'version',
  'baseVersion',
  'lastModified',
  'lastSynced',
  'watermark',
  'watermarkUpdatedAt',
  '_cloudMissing',
]);

// Match Firestore's representation for both writes and replayed acknowledgements.
const removeUndefinedValues = (value) => {
  if (!value || typeof value !== 'object') return value;
  if (value instanceof Date || typeof value.toMillis === 'function') return value;

  let result = value;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      const item = value[index];
      const next = item === undefined ? null : removeUndefinedValues(item);
      if (next === item) continue;
      if (result === value) result = value.slice();
      result[index] = next;
    }
  } else {
    for (const key of Object.keys(value)) {
      const item = value[key];
      const next = removeUndefinedValues(item);
      if (item !== undefined && item === next) continue;
      if (result === value) result = { ...value };
      if (item === undefined) delete result[key];
      else result[key] = next;
    }
  }
  return result;
};

export const prepareCloudFields = data => {
  if (!Array.isArray(data?.fileLibrary)) return removeUndefinedValues(data);
  const cloudData = { ...data };
  // Keep the shared settings document small. Older thumbnails can be read from
  // object metadata, while local-only image data stays in the device cache.
  let remaining = 160 * 1024;
  cloudData.fileLibrary = cloudData.fileLibrary.map(file => {
    if (!file?.imagePreview) return file;
    const { imagePreview, ...record } = file;
    const length = imagePreview.uri?.length || 0;
    if (file.storageMode === 'local' || length > remaining) return record;
    remaining -= length;
    return file;
  });
  return removeUndefinedValues(cloudData);
};

const withoutSyncMetadata = entity => Object.fromEntries(Object.entries(entity || {}).filter(([key, value]) => (
  !SYNC_META_KEYS.has(key) && value !== undefined
)));

export const hasSyncContentChanged = (left, right) => (
  left !== right && hasScheduleDataChanged(withoutSyncMetadata(left), withoutSyncMetadata(right))
);

export const nextLogicalTimestamp = (entity = {}, now = Date.now()) => (
  Math.max(
    Number(now) || 0,
    (Number(entity.lastModified) || 0) + 1,
    (Number(entity.lastSynced) || 0) + 1,
  )
);

export const isSyncEntityDirty = (entity) => !!entity && (
  (Number(entity.lastModified) || 0) > (Number(entity.lastSynced) || 0)
);

export const getCloudSubscriptionUserId = ({
  guest = false,
  userId = null,
  isLoading = true,
  loadedScopeKey = null,
} = {}) => {
  if (guest || !userId || isLoading || loadedScopeKey !== userId) return null;
  return userId;
};

const getVersion = (entity) => Number(entity?.version) || 0;
const getBaseVersion = (entity) => Number(entity?.baseVersion ?? entity?.version) || 0;

export const hasCloudVersionRegression = (local, cloud) => {
  if (getBaseVersion(local.global) > getVersion(cloud?.global)) return true;
  const remote = new Map((cloud?.schedules || []).map(item => [item.id, item]));
  return local.schedules.some(item => {
    const incoming = remote.get(item.id);
    return incoming ? getBaseVersion(item) > getVersion(incoming) : !item.isDeleted && !!item.lastSynced;
  });
};

const syncFields = item => item.liveCode ? pickLiveOwnFields(item) : withoutSyncMetadata(item);

export const isConfirmedSyncWrite = (item, cloud) => !!cloud && getVersion(cloud) > getBaseVersion(item)
  && cloud.liveCode === item.liveCode && !!cloud.isDeleted === !!item.isDeleted
  && !hasScheduleDataChanged(prepareCloudFields(syncFields(item)), syncFields(cloud));

// Store each changed field as [key, original], or [key] for an absent field.
// For a list keep its replaced slice and the lengths of the unchanged ends.
const equal = (left, right) => left === right || !hasScheduleDataChanged(left, right);

const previousFields = (current, original) => {
  const result = [];
  for (const key of new Set([...Object.keys(current), ...Object.keys(original)])) {
    const next = current[key];
    const prior = original[key];
    if (next === prior) continue;
    if (Array.isArray(next) && Array.isArray(prior)) {
      const common = Math.min(next.length, prior.length);
      let start = 0, end = 0;
      while (start < common && equal(next[start], prior[start])) start++;
      if (start === common && next.length === prior.length) continue;
      while (end < common - start && equal(next[next.length - end - 1], prior[prior.length - end - 1])) end++;
      result.push([key, prior.slice(start, prior.length - end), start, end]);
    } else if (!equal(next, prior)) {
      result.push(Object.hasOwn(original, key) ? [key, prior] : [key]);
    }
  }
  return result;
};

const restoreFields = (current, changes) => {
  if (!Array.isArray(changes)) return null;
  const fields = new Map(Object.entries(current));
  for (const entry of changes) {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string') return null;
    const [key, original, start, end] = entry;
    if (entry.length === 1) fields.delete(key);
    else if (entry.length === 2) fields.set(key, original);
    else {
      const list = fields.get(key);
      if (entry.length !== 4 || !Array.isArray(list) || !Array.isArray(original)
        || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < 0 || start + end > list.length) return null;
      fields.set(key, list.slice(0, start).concat(original, list.slice(list.length - end)));
    }
  }
  return Object.fromEntries(fields);
};

const entitiesById = data => {
  const items = new Map((data?.schedules || []).map(item => [item.id, item]));
  if (data?.global) items.set(null, data.global);
  return items;
};

export const getSyncHistory = records => new Map(
  Array.isArray(records) ? records.filter(Boolean).map(record => [record.id, record]) : [],
);

export const getSyncBase = (item, record) => (
  record?.version === getBaseVersion(item) ? restoreFields(syncFields(item), record.base) : null
);

// An undo can match the old server version while the original edit can still
// commit. Keep that attempted edit until a newer version settles the race.
const hasUnconfirmedUndo = record => record?.base?.length === 0 && record.sent?.length > 0;

// A missing snapshot can precede a late first upload. Keep that attempt
// alongside the local deletion until the server acknowledges it or it expires.
const hasCancelledCreation = (item, record) => record?.version === 0
  && record.sent?.length > 0 && isUnpublishedDeletion(item);

export function hasUnconfirmedSyncChanges(data) {
  if (!Array.isArray(data._sync)) return false;
  const records = getSyncHistory(data._sync);
  const pending = id => {
    const record = records.get(id);
    return record?.sent?.length > 0 || record?.moves?.length > 0;
  };
  return (isSyncEntityDirty(data.global) && pending(null))
    || data.schedules.some(item => isSyncEntityDirty(item) && pending(item.id));
}

// Moving a task preserves its id. Copies of schedules can contain identical
// task ids, so require a removal and an addition relative to their own bases.
export function getTaskTransfers(entries) {
  const removed = new Map();
  const additions = [];
  for (const entry of entries) {
    const { entity, base } = entry;
    if (entity.isDeleted || (!base && getBaseVersion(entity) > 0) || entity.tasks === base?.tasks
      || (base?.tasks && !Array.isArray(base.tasks)) || (entity.tasks && !Array.isArray(entity.tasks))) continue;
    const before = new Map((base?.tasks || []).map(task => [task?.id, task]));
    for (const task of entity.tasks || []) {
      if (task?.id && !before.delete(task.id)) additions.push({ moved: task, destination: entry });
    }
    for (const [id, task] of before) {
      if (id) removed.set(id, { source: entry, task });
    }
  }
  return additions.filter(({ moved }) => removed.has(moved.id)).map(({ moved, destination }) => ({
    ...removed.get(moved.id), moved, destination,
  }));
}

// If a move is cancelled, keep edits made together with the move, but restore
// links that belong to the original schedule.
function restoreInterruptedMoves(schedules, history, unavailable, acceptedTasks) {
  const restored = new Map();
  const edits = schedules.filter(isSyncEntityDirty);
  if (edits.length < 2 || !edits.some(unavailable)) return restored;
  const transfers = getTaskTransfers(edits.map(entity => ({
    entity, base: getSyncBase(entity, history.get(entity.id)),
  })));
  for (const { source, destination, task, moved } of transfers) {
    if (!unavailable(destination.entity) || acceptedTasks?.some(entry => entry?.id === task.id)) continue;
    const item = restored.get(source.entity.id) || source.entity;
    const tasks = [...(item.tasks || [])];
    if (tasks.some(entry => entry?.id === task.id)) continue;
    const recovered = { ...moved };
    for (const key of ['lessonRef', 'subjectId', 'links']) {
      if (Object.hasOwn(task, key)) recovered[key] = task[key];
      else delete recovered[key];
    }
    tasks.splice(source.base.tasks.indexOf(task), 0, recovered);
    restored.set(item.id, { ...item, tasks });
  }
  return restored;
}

// This journal belongs to the local account snapshot, never to a schedule
// that could be copied, shared, or written to Firestore.
export const withSyncHistory = (data, previous, { confirmed, submitted, pendingMoves } = {}) => {
  const prior = entitiesById(previous);
  const accepted = entitiesById(confirmed);
  const outgoing = entitiesById(submitted);
  const records = getSyncHistory(previous?._sync);
  const history = [];
  for (const [id, item] of entitiesById(data)) {
    const record = records.get(id);
    if (!isSyncEntityDirty(item) && !hasCancelledCreation(item, record)) continue;
    const version = getBaseVersion(item);
    const old = prior.get(id);
    const attempt = outgoing.get(id);
    const moves = pendingMoves ? pendingMoves.get(id) : record?.moves;
    if (item === old && record?.version === version && moves === record.moves
      && (!attempt || record.sent?.length === 0 || hasUnconfirmedUndo(record))) {
      history.push(record);
      continue;
    }
    const fields = syncFields(item);
    const server = accepted.get(id);
    const following = old && old.liveCode === item.liveCode && getBaseVersion(old) === version;
    const priorFields = following && record?.version === version ? syncFields(old) : null;
    let base = null;
    if (version > 0 && server?.liveCode === item.liveCode && getVersion(server) === version) {
      base = syncFields(server);
    } else if (following && version > 0 && !isSyncEntityDirty(old)) {
      base = syncFields(old);
    } else if (priorFields) {
      base = restoreFields(priorFields, record.base);
    }
    const sent = attempt && getBaseVersion(attempt) === version && attempt.liveCode === item.liveCode
      ? syncFields(attempt)
      : priorFields && restoreFields(priorFields, record.sent);
    if (base || sent || moves?.length) history.push({
      id, version,
      ...(base && { base: previousFields(fields, base) }),
      ...(sent && { sent: previousFields(fields, sent) }),
      ...(moves?.length && { moves }),
    });
  }
  const { _sync, ...snapshot } = data;
  return history.length ? { ...snapshot, _sync: history } : snapshot;
};

export const withoutLiveSubscription = (data, id, code) => {
  const removed = item => item.id === id && item.liveCode === code;
  const restored = restoreInterruptedMoves(data.schedules, getSyncHistory(data._sync), removed);
  const schedules = data.schedules.filter(item => !removed(item)).map(item => restored.get(item.id) || item);
  return withSyncHistory({ ...data, schedules }, data);
};

export const isUnpublishedDeletion = (item) => (
  item.isDeleted && item.version === 0 && item.baseVersion === 0 && !item.liveCode
  && item.id && typeof item.name === 'string' && Array.isArray(item.schedule)
  && Number.isFinite(item.deletedAt) && item.deletedAt > 0
);

// A confirmed missing document acknowledges the deletion. Keep the only
// restorable copy on this device without sending the draft to the server.
export const retainUnpublishedDeletion = (item, now = Date.now()) => {
  if (!isUnpublishedDeletion(item) || now - item.deletedAt >= TOMBSTONE_MIN_RETENTION_MS) return null;
  return isSyncEntityDirty(item) ? { ...item, lastSynced: item.lastModified } : item;
};

const markEntityDirty = (previous, next, now) => {
  if (previous?.liveCode) {
    // On a subscription only the follower's own fields change; the server writes the rest.
    if (next?.liveCode !== previous.liveCode || next.isDeleted
      || !hasScheduleDataChanged(pickLiveOwnFields(previous), pickLiveOwnFields(next))) return previous;
    return {
      ...withLiveOwnFields(previous, next),
      lastModified: nextLogicalTimestamp(previous, now),
      lastSynced: Number(previous.lastSynced) || 0,
    };
  }
  if (!next) return next;
  if (!previous || (isUnpublishedDeletion(previous) && !next.isDeleted)) {
    return {
      ...next,
      version: 0,
      baseVersion: 0,
      lastModified: nextLogicalTimestamp(next, now),
      lastSynced: 0,
    };
  }
  if (!hasSyncContentChanged(previous, next)) return previous;
  return {
    ...next,
    version: getVersion(previous),
    baseVersion: getBaseVersion(previous),
    lastModified: nextLogicalTimestamp({
      lastModified: Math.max(
        Number(previous.lastModified) || 0,
        Number(next.lastModified) || 0,
      ),
      lastSynced: Math.max(
        Number(previous.lastSynced) || 0,
        Number(next.lastSynced) || 0,
      ),
    }, now),
    lastSynced: Number(previous.lastSynced) || 0,
  };
};

export const markScheduleDataDirty = (previousData, nextData, now = Date.now(), options = {}) => {
  if (!nextData) return nextData;
  if (!previousData) {
    return {
      ...nextData,
      global: markEntityDirty(null, nextData.global || {}, now),
      schedules: (nextData.schedules || []).map((schedule) => (
        markEntityDirty(null, schedule, now)
      )),
    };
  }

  const previousSchedules = new Map(
    (previousData.schedules || []).filter(Boolean).map((schedule) => [schedule.id, schedule]),
  );
  const nextIds = new Set((nextData.schedules || []).map((schedule) => schedule?.id));
  const schedules = (nextData.schedules || []).map((schedule) => (
    markEntityDirty(previousSchedules.get(schedule?.id), schedule, now)
  ));

  // Removing an object from an array is not a durable deletion. Preserve it as
  // a tombstone so another device cannot silently resurrect or erase it.
  (previousData.schedules || []).forEach((schedule) => {
    if (!schedule?.id || nextIds.has(schedule.id)) return;
    if (schedule.isDeleted) {
      if (!options.guest && (isSyncEntityDirty(schedule) || retainUnpublishedDeletion(schedule, now))) {
        schedules.push(schedule);
      }
      return;
    }
    schedules.push(markEntityDirty(schedule, {
      ...schedule,
      isDeleted: true,
      deletedAt: nextLogicalTimestamp(schedule, now),
    }, now));
  });

  const marked = {
    ...nextData,
    global: markEntityDirty(previousData.global || {}, nextData.global || {}, now),
    schedules,
  };
  return options.guest ? marked : withSyncHistory(marked, previousData);
};

const makeConflict = (kind, id, local, cloud, reason) => ({
  kind,
  id,
  local,
  cloud,
  reason,
});

// Copies already share task ids. Only a move from the same source on both
// devices needs a choice. A pending choice can follow a further remote move.
function findCompetingMoves(local, cloud, history, merged, conflicts) {
  const pending = new Map();
  if (!history.size) return pending;
  const candidates = [];
  for (const [localId, record] of history) {
    if (!Array.isArray(record.moves)) continue;
    for (const move of record.moves) {
      if (move?.cloudId && move.taskId) candidates.push({ localId, sourceId: move.cloudId, taskId: move.taskId, unresolved: true });
    }
  }
  const edits = [...local.values()].filter(isSyncEntityDirty);
  const baseOf = item => isSyncEntityDirty(item) ? getSyncBase(item, history.get(item.id)) : item;
  if (edits.length > 1 && edits.some(item => getVersion(cloud.get(item.id)) > getBaseVersion(item))) {
    for (const move of getTaskTransfers(edits.map(entity => ({ entity, base: baseOf(entity) })))) {
      candidates.push({ localId: move.destination.entity.id, sourceId: move.source.entity.id, taskId: move.task.id });
    }
  }
  if (!candidates.length) return pending;
  const updates = [];
  for (const [id, entity] of cloud) {
    const before = local.get(id);
    if (getVersion(entity) <= getBaseVersion(before)) continue;
    const base = before ? baseOf(before) : {};
    if (base) updates.push({ entity, base });
  }
  const remote = getTaskTransfers(updates);
  const blocked = new Set(conflicts.filter(item => item.kind === 'schedule').map(item => item.id));
  for (const { sourceId, localId, taskId, unresolved } of candidates) {
    const other = remote.find(move => move.source.entity.id === sourceId && move.task.id === taskId);
    const cloudId = other?.destination.entity.id || (unresolved && sourceId);
    if (!cloudId || cloudId === localId) continue;
    const left = merged.get(localId);
    const right = merged.get(cloudId);
    if (!isSyncEntityDirty(left) || left.isDeleted || !right || right.isDeleted
      || !left.tasks?.some(task => task?.id === taskId) || !right.tasks?.some(task => task?.id === taskId)) continue;
    const moves = pending.get(localId) || [];
    if (moves.some(move => move.taskId === taskId)) continue;
    moves.push({ taskId, cloudId });
    pending.set(localId, moves);
    if (blocked.has(localId) || blocked.has(cloudId)) continue;
    const id = JSON.stringify(['task-move', localId, taskId]);
    conflicts.push({ kind: 'task-move', id, taskId, local: left, cloud: right });
  }
  return pending;
}

const getCleanDivergenceReason = (local, cloud) => {
  const localVersion = getVersion(local);
  const cloudVersion = getVersion(cloud);
  if (cloudVersion > localVersion || !hasSyncContentChanged(local, cloud)) return null;

  // Older builds acknowledged local data before Firestore confirmed the write.
  // That can leave a "clean" local entity whose content never reached the
  // cloud. Equal versions with different content are therefore never safe to
  // auto-resolve, and neither is a cloud version behind the local one.
  return cloudVersion === localVersion ? 'same-version-divergence' : 'cloud-version-behind';
};

// At equal versions the content was already checked for divergence. Preserve
// object identity when a snapshot only changed a different document.
const reuseCleanEntity = (local, cloud) => (
  getVersion(local) === getVersion(cloud)
  && [...SYNC_META_KEYS].every(key => local[key] === cloud[key])
    ? local : cloud
);

const makeRemoteMissingTombstone = (local) => ({
  id: local.id,
  name: local.name,
  isDeleted: true,
  version: getBaseVersion(local) + 1,
  baseVersion: getBaseVersion(local) + 1,
  lastModified: Math.max(Number(local.lastSynced) || 0, Number(local.lastModified) || 0),
  lastSynced: Math.max(Number(local.lastSynced) || 0, Number(local.lastModified) || 0),
  remoteMissing: true,
});

export const resolveSyncConflict = (localData, cloudData) => {
  if (!localData) return { mergedData: cloudData, needsPushToCloud: false, conflicts: [] };
  // A successful server read with no documents has the same meaning as an
  // empty realtime snapshot. Previously synced copies still need a choice.
  const cloudGlobal = cloudData?.global || { _cloudMissing: true };

  const mergedSchedules = new Map();
  const history = getSyncHistory(localData._sync);
  const conflicts = [];
  let needsPushToCloud = false;
  const localMap = new Map(
    (localData.schedules || []).filter((item) => item?.id).map((item) => [item.id, item]),
  );
  const cloudMap = new Map(
    (cloudData?.schedules || []).filter((item) => item?.id).map((item) => [item.id, item]),
  );
  const allIds = new Set([...localMap.keys(), ...cloudMap.keys()]);

  const restoredTasks = restoreInterruptedMoves([...localMap.values()], history, target => {
    if (!target.liveCode) return false;
    const remote = cloudMap.get(target.id);
    return remote?.liveCode !== target.liveCode || remote.isDeleted;
  });

  const reconcileEntity = (kind, id, local, cloud) => {
    const record = history.get(kind === 'global' ? null : id);
    if (!isSyncEntityDirty(local) && !hasCancelledCreation(local, record)) {
      const reason = getCleanDivergenceReason(local, cloud);
      if (!reason) return reuseCleanEntity(local, cloud);
      conflicts.push(makeConflict(kind, id, local, cloud, reason));
      return local;
    }

    const baseVersion = getBaseVersion(local);
    const cloudVersion = getVersion(cloud);
    // A commit can reach the server just before the device loses its connection.
    const fields = prepareCloudFields(syncFields(local));
    const remote = syncFields(cloud);
    if ((cloudVersion > baseVersion || (cloudVersion === baseVersion && !hasUnconfirmedUndo(record)))
      && !hasScheduleDataChanged(fields, remote)) return cloud;
    const original = kind === 'global' ? localData.global : localMap.get(id);
    const base = getSyncBase(original, record);
    if (cloudVersion === baseVersion && (!base || !hasScheduleDataChanged(base, remote))) {
      needsPushToCloud = true;
      return local;
    }
    if (cloudVersion > baseVersion && record?.version === baseVersion) {
      const sent = record.sent?.length ? prepareCloudFields(restoreFields(syncFields(original), record.sent)) : null;
      // A second device may already have built on the unacknowledged write.
      // Advance the common base only if the server includes every submitted change.
      const acknowledged = sent && !hasScheduleDataChanged(sent, remote);
      const includesAttempt = sent && !acknowledged && cloudVersion > baseVersion + 1
        && !hasScheduleDataChanged(mergeSyncFields(kind, base, sent, remote), remote);
      const merged = acknowledged ? fields : mergeSyncFields(kind, includesAttempt ? sent : base, fields, remote);
      if (merged) {
        const draft = local.liveCode ? withLiveOwnFields(cloud, merged) : merged;
        const rebased = markEntityDirty(cloud, draft, local.lastModified);
        if (isSyncEntityDirty(rebased)) needsPushToCloud = true;
        return rebased;
      }
    }
    const reason = cloudVersion > baseVersion ? 'concurrent-update'
      : cloudVersion < baseVersion ? 'cloud-version-behind' : 'same-version-divergence';
    conflicts.push(makeConflict(kind, id, local, cloud, reason));
    return local;
  };

  allIds.forEach((id) => {
    const local = restoredTasks.get(id) || localMap.get(id);
    const cloud = cloudMap.get(id);

    // Functions write a subscription's reference; the follower writes only its own fields.
    // Local display data never enters a merge or upload.
    if (local?.liveCode || cloud?.liveCode) {
      if (!cloud) return;
      const same = local?.liveCode === cloud.liveCode && !cloud.isDeleted;
      const merged = same && isSyncEntityDirty(local) && !local.isDeleted
        ? reconcileEntity('schedule', id, local, cloud) : cloud;
      mergedSchedules.set(id, merged === local ? local : withLiveCache(merged, local));
      return;
    }
    if (!local) {
      mergedSchedules.set(id, cloud);
      return;
    }
    if (!cloud) {
      if (local.isDeleted) {
        const retained = retainUnpublishedDeletion(local);
        if (retained) {
          mergedSchedules.set(id, retained);
        } else if (isSyncEntityDirty(local) && !isUnpublishedDeletion(local)) {
          mergedSchedules.set(id, local);
          needsPushToCloud = true;
        }
        return;
      }
      if (!local.lastSynced) {
        mergedSchedules.set(id, isSyncEntityDirty(local) ? local : markEntityDirty(null, local, Date.now()));
        needsPushToCloud = true;
        return;
      }

      // The tombstone may have been compacted while this device was offline.
      // Never interpret that ambiguity as permission to discard user content.
      const missingCloud = makeRemoteMissingTombstone(local);
      conflicts.push(makeConflict('schedule', id, local, missingCloud, 'remote-missing'));
      mergedSchedules.set(id, local);
      return;
    }

    mergedSchedules.set(id, reconcileEntity('schedule', id, local, cloud));
  });

  let localGlobal = localData.global || {};
  const retained = isSyncEntityDirty(localGlobal)
    ? getReferencedFiles(getPendingFileRemovals(cloudGlobal, localGlobal), mergedSchedules.values()) : [];
  if (retained.length) {
    const paths = new Set(retained.map(file => file.storagePath));
    const fileLibrary = [...(localGlobal.fileLibrary || [])];
    for (const file of retained) fileLibrary.splice(cloudGlobal.fileLibrary.indexOf(file), 0, file);
    localGlobal = { ...localGlobal, fileLibrary, attachmentDeletionQueue: localGlobal.attachmentDeletionQueue
      .filter(file => !paths.has(file?.storagePath)) };
    if (!localGlobal.attachmentDeletionQueue.length && !cloudGlobal.attachmentDeletionQueue) delete localGlobal.attachmentDeletionQueue;
  }
  let mergedGlobal;
  if (cloudGlobal._cloudMissing) {
    const { _cloudMissing: _missingMarker, ...settings } = localGlobal;
    mergedGlobal = {
      ...settings,
      version: 0,
      baseVersion: 0,
      lastModified: isSyncEntityDirty(settings) ? settings.lastModified : nextLogicalTimestamp(settings),
    };
    needsPushToCloud = true;
  } else {
    mergedGlobal = reconcileEntity('global', '__global__', localGlobal, cloudGlobal);
  }

  const schedules = Array.from(mergedSchedules.values());
  const pendingMoves = findCompetingMoves(localMap, cloudMap, history, mergedSchedules, conflicts);
  const unchanged = schedules.length === localData.schedules?.length
    && schedules.every((item, index) => item === localData.schedules[index]);
  return {
    mergedData: withSyncHistory({
      global: mergedGlobal,
      schedules: unchanged ? localData.schedules : schedules,
    }, localData, { confirmed: cloudData, pendingMoves }),
    needsPushToCloud,
    ...(retained.length && { retainedFiles: true }),
    conflicts,
  };
};

const mergeUniqueItems = (cloudItems = [], localItems = []) => {
  const result = [];
  const seen = new Map();
  [...cloudItems, ...localItems].forEach((item) => {
    const key = item?.id || item?.fileId || item?.storagePath || item?.downloadURL ||
      getScheduleDataFingerprint(item);
    if (seen.has(key)) {
      const index = seen.get(key);
      result[index] = { ...result[index], ...item };
      return;
    }
    seen.set(key, result.length);
    result.push(item);
  });
  return result;
};

export const resolveConflictChoice = (
  data,
  conflict,
  action,
  generateId,
  now = Date.now(),
  lang = data?.global?.language,
) => {
  if (!data || !conflict) return data;
  if (conflict.kind === 'task-move') {
    const records = data._sync.map(record => {
      if (record.id !== conflict.local.id) return record;
      const { moves, ...rest } = record;
      const remaining = moves.filter(move => move.taskId !== conflict.taskId);
      return remaining.length ? { ...rest, moves: remaining } : rest;
    });
    const resolved = { ...data, _sync: records };
    if (action === 'both') return resolved;
    const removeFrom = action === 'local' ? conflict.cloud.id : conflict.local.id;
    const schedules = data.schedules.map(item => item.id === removeFrom
      ? { ...item, tasks: item.tasks.filter(task => task.id !== conflict.taskId) } : item);
    return markScheduleDataDirty(resolved, { ...resolved, schedules }, now);
  }
  const confirmed = conflict.kind === 'global' ? { global: conflict.cloud } : { schedules: [conflict.cloud] };
  const finish = changes => withSyncHistory({ ...data, ...changes }, data, { confirmed });
  if (conflict.kind === 'global') {
    if (action === 'cloud') {
      return finish({ global: { ...conflict.cloud, lastSynced: conflict.cloud.lastModified } });
    }

    const cloudVersion = getVersion(conflict.cloud);
    const local = {
      ...(action === 'both' ? conflict.cloud : null),
      ...conflict.local,
      version: cloudVersion,
      baseVersion: cloudVersion,
      lastModified: nextLogicalTimestamp(conflict.local, Math.max(now, (conflict.cloud.lastSynced || 0) + 1)),
      lastSynced: conflict.cloud.lastSynced,
    };
    if (action === 'both') {
      local.fileLibrary = mergeUniqueItems(
        conflict.cloud?.fileLibrary,
        conflict.local?.fileLibrary,
      );
      local.notificationPreferences = {
        ...(conflict.cloud?.notificationPreferences || {}),
        ...(conflict.local?.notificationPreferences || {}),
      };
    }
    return finish({ global: local });
  }

  const schedules = [...(data.schedules || [])];
  const index = schedules.findIndex((schedule) => schedule?.id === conflict.id);
  if (action === 'cloud' || action === 'both') {
    if (conflict.cloud.remoteMissing) {
      if (index >= 0) schedules.splice(index, 1);
    } else {
      const cloud = withLiveCache({ ...conflict.cloud, lastSynced: conflict.cloud.lastModified }, conflict.local);
      if (index >= 0) schedules[index] = cloud;
      else schedules.push(cloud);
    }
    if (action === 'cloud') {
      const restored = restoreInterruptedMoves(data.schedules, getSyncHistory(data._sync),
        item => item.id === conflict.id, conflict.cloud.tasks);
      return finish({ schedules: schedules.map(item => restored.get(item.id) || item) });
    }

    const suffix = t('sync_conflict.recovered_copy_name', lang, { name: '' });
    const source = getLiveScheduleView(conflict.local);
    const name = getScheduleDisplayName(source, lang)
      .slice(0, MAX_CLOUD_SCHEDULE_NAME_LENGTH - suffix.length).replace(/[\uD800-\uDBFF]$/, '');
    const recovered = createIndependentSchedule(source, generateId(),
      t('sync_conflict.recovered_copy_name', lang, { name }), nextLogicalTimestamp(conflict.local, now));
    schedules.push(recovered);
    return finish({ schedules });
  }

  const cloudVersion = conflict.cloud?.remoteMissing ? 0 : getVersion(conflict.cloud);
  const local = {
    ...(conflict.local.liveCode
      ? withLiveCache(withLiveOwnFields(conflict.cloud, conflict.local), conflict.local) : conflict.local),
    version: cloudVersion,
    baseVersion: cloudVersion,
    lastModified: nextLogicalTimestamp(conflict.local, Math.max(now, (conflict.cloud?.lastSynced || 0) + 1)),
    lastSynced: conflict.cloud?.remoteMissing ? 0 : conflict.cloud.lastSynced,
  };
  if (index >= 0) schedules[index] = local;
  else schedules.push(local);
  return finish({ schedules });
};
