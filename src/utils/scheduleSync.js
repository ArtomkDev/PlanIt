import { getScheduleDataFingerprint, hasScheduleDataChanged } from './scheduleDataFingerprint';
import { assignScheduleId } from './scheduleIdentity';
import { getScheduleDisplayName } from './scheduleDisplay';
import { t } from './i18n';
import { pickLiveOwnFields, withLiveCache, withLiveOwnFields } from './liveScheduleData';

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

const withoutSyncMetadata = (entity = {}) => {
  const result = {};
  Object.keys(entity || {}).forEach((key) => {
    if (!SYNC_META_KEYS.has(key)) result[key] = entity[key];
  });
  return result;
};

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

export const markScheduleDataDirty = (previousData, nextData, now = Date.now()) => {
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
      if (schedule.lastSynced && (isSyncEntityDirty(schedule) || retainUnpublishedDeletion(schedule, now))) {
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

  return {
    ...nextData,
    global: markEntityDirty(previousData.global || {}, nextData.global || {}, now),
    schedules,
  };
};

const makeConflict = (kind, id, local, cloud, reason) => ({
  kind,
  id,
  local,
  cloud,
  reason,
});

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
  const conflicts = [];
  let needsPushToCloud = false;
  const localMap = new Map(
    (localData.schedules || []).filter((item) => item?.id).map((item) => [item.id, item]),
  );
  const cloudMap = new Map(
    (cloudData?.schedules || []).filter((item) => item?.id).map((item) => [item.id, item]),
  );
  const allIds = new Set([...localMap.keys(), ...cloudMap.keys()]);

  const reconcileEntity = (kind, id, local, cloud) => {
    if (!isSyncEntityDirty(local)) {
      const reason = getCleanDivergenceReason(local, cloud);
      if (!reason) return reuseCleanEntity(local, cloud);
      conflicts.push(makeConflict(kind, id, local, cloud, reason));
      return local;
    }

    const baseVersion = getBaseVersion(local);
    const cloudVersion = getVersion(cloud);
    // A commit can reach the server just before the device loses its connection.
    if (cloudVersion >= baseVersion && !hasSyncContentChanged(local, cloud)) return cloud;
    if (cloudVersion === baseVersion) {
      needsPushToCloud = true;
    } else {
      const reason = cloudVersion > baseVersion ? 'concurrent-update' : 'cloud-version-behind';
      conflicts.push(makeConflict(kind, id, local, cloud, reason));
    }
    return local;
  };

  allIds.forEach((id) => {
    const local = localMap.get(id);
    const cloud = cloudMap.get(id);

    // Functions write a subscription's reference; the follower writes only its own fields.
    // Local display data never enters a merge or upload.
    if (local?.liveCode || cloud?.liveCode) {
      if (!cloud) return;
      const same = local?.liveCode === cloud.liveCode && !cloud.isDeleted;
      let merged = cloud;
      if (same && isSyncEntityDirty(local)
        && hasScheduleDataChanged(pickLiveOwnFields(local), pickLiveOwnFields(cloud))) {
        merged = {
          ...withLiveOwnFields(cloud, local),
          lastModified: nextLogicalTimestamp({ lastModified: local.lastModified, lastSynced: cloud.lastSynced }),
        };
        needsPushToCloud = true;
      }
      mergedSchedules.set(id, withLiveCache(merged, local));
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

  const localGlobal = localData.global || {};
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
  const unchanged = schedules.length === localData.schedules?.length
    && schedules.every((item, index) => item === localData.schedules[index]);
  return {
    mergedData: {
      global: mergedGlobal,
      schedules: unchanged ? localData.schedules : schedules,
    },
    needsPushToCloud,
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
  if (conflict.kind === 'global') {
    if (action === 'cloud') {
      return { ...data, global: { ...conflict.cloud, lastSynced: conflict.cloud.lastModified } };
    }

    const cloudVersion = getVersion(conflict.cloud);
    const local = {
      ...(action === 'both' ? conflict.cloud : null),
      ...conflict.local,
      version: cloudVersion,
      baseVersion: cloudVersion,
      lastModified: nextLogicalTimestamp(conflict.local, now),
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
    return { ...data, global: local };
  }

  const schedules = [...(data.schedules || [])];
  const index = schedules.findIndex((schedule) => schedule?.id === conflict.id);
  if (action === 'cloud' || action === 'both') {
    if (conflict.cloud.remoteMissing) {
      if (index >= 0) schedules.splice(index, 1);
    } else {
      const cloud = { ...conflict.cloud, lastSynced: conflict.cloud.lastModified };
      if (index >= 0) schedules[index] = cloud;
      else schedules.push(cloud);
    }
    if (action === 'cloud') return { ...data, schedules };

    const suffix = t('sync_conflict.recovered_copy_name', lang, { name: '' });
    const name = getScheduleDisplayName(conflict.local, lang)
      .slice(0, MAX_CLOUD_SCHEDULE_NAME_LENGTH - suffix.length).replace(/[\uD800-\uDBFF]$/, '');
    const recovered = {
      ...assignScheduleId(conflict.local, generateId()),
      name: t('sync_conflict.recovered_copy_name', lang, { name }),
      version: 0,
      baseVersion: 0,
      lastModified: nextLogicalTimestamp(conflict.local, now),
      lastSynced: 0,
      isDeleted: false,
    };
    delete recovered.deletedAt;
    delete recovered.nameKey;
    schedules.push(recovered);
    return { ...data, schedules };
  }

  const cloudVersion = conflict.cloud?.remoteMissing ? 0 : getVersion(conflict.cloud);
  const local = {
    ...conflict.local,
    version: cloudVersion,
    baseVersion: cloudVersion,
    lastModified: nextLogicalTimestamp(conflict.local, now),
    lastSynced: conflict.cloud?.remoteMissing ? 0 : conflict.local.lastSynced,
  };
  if (index >= 0) schedules[index] = local;
  else schedules.push(local);
  return { ...data, schedules };
};
