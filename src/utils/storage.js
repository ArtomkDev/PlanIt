import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

const GUEST_KEY = 'guest_schedule';
const DEVICE_SETTINGS_KEY = 'app_device_settings';
const LOCAL_PENDING_SUFFIX = '.pending';
const LOCAL_MIRROR_SUFFIX = '.mirror';
const LOCAL_BACKUP_SUFFIX = '.backup';
const LOCAL_RECOVERY_SUFFIX = '.recovery';
const LOCAL_SCOPE_OWNER_KEY = '_localScopeOwner';
const MAX_RECOVERY_SNAPSHOTS = 5;
const STORAGE_CHUNK_LENGTH = 256 * 1024;
const CHUNK_FORMAT = 'planit/chunks/v1';
const scheduleStorageOperations = new Map();
const deletedAccountScopes = new Set();
const verifiedPrimaryFingerprints = new Map();
let chunkSequence = 0;

const fingerprintRaw = (raw) => {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ (code + i), 0x85ebca6b);
  }
  return `${raw.length}:${h1 >>> 0}:${h2 >>> 0}`;
};

const parseJson = (raw, fallback = null) => {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
};

const serializeJson = (value) => JSON.stringify(value ?? null);

const getChunkDescriptor = (raw) => {
  if (typeof raw !== 'string' || raw.length > 512 || !raw.includes(CHUNK_FORMAT)) return null;
  const value = parseJson(raw);
  return value?.format === CHUNK_FORMAT && typeof value.id === 'string'
    && Number.isInteger(value.count) && value.count > 0 && value.count <= 10000
    ? value : null;
};

const getChunkKeys = (key, descriptor) => descriptor
  ? Array.from({ length: descriptor.count }, (_, index) => `${key}.chunks.${descriptor.id}.${index}`)
  : [];

const removeStorageKeys = async (keys) => {
  const results = await Promise.allSettled(keys.map((key) => AsyncStorage.removeItem(key)));
  const failure = results.find((result) => result.status === 'rejected');
  if (failure) throw failure.reason;
};

const readChunks = async (key, descriptor) => {
  const keys = getChunkKeys(key, descriptor);
  const values = new Map(await AsyncStorage.multiGet(keys));
  return keys.map(chunkKey => {
    const chunk = values.get(chunkKey);
    if (typeof chunk !== 'string') {
      const error = new Error('A local storage chunk is missing.');
      error.code = 'local-storage/corrupt-data';
      throw error;
    }
    return chunk;
  }).join('');
};

const readStorageValue = async (key) => {
  const raw = await AsyncStorage.getItem(key);
  const descriptor = getChunkDescriptor(raw);
  return descriptor ? readChunks(key, descriptor) : raw;
};

const writeStorageValue = async (key, value, previousDescriptor) => {
  const previous = previousDescriptor === undefined
    ? getChunkDescriptor(await AsyncStorage.getItem(key).catch(() => null))
    : previousDescriptor;
  let descriptor = null;
  const newKeys = [];
  try {
    // localStorage replaces one value atomically. Staging a second generation
    // of chunks can exhaust the browser quota before we can switch to it.
    if (Platform.OS !== 'web' && value.length > STORAGE_CHUNK_LENGTH) {
      const chunks = [];
      for (let start = 0; start < value.length;) {
        let end = Math.min(start + STORAGE_CHUNK_LENGTH, value.length);
        const last = value.charCodeAt(end - 1);
        const next = value.charCodeAt(end);
        // A native UTF-8 conversion would replace a split surrogate pair.
        if (last >= 0xD800 && last <= 0xDBFF && next >= 0xDC00 && next <= 0xDFFF) end -= 1;
        chunks.push(value.slice(start, end));
        start = end;
      }
      descriptor = {
        format: CHUNK_FORMAT,
        id: `${Date.now().toString(36)}-${++chunkSequence}-${Math.random().toString(36).slice(2, 10)}`,
        count: chunks.length,
      };
      newKeys.push(...getChunkKeys(key, descriptor));
      await AsyncStorage.multiSet(newKeys.map((chunkKey, index) => [chunkKey, chunks[index]]));
    }
    // The slot points at the new generation only after every chunk is durable.
    await AsyncStorage.setItem(key, descriptor ? serializeJson(descriptor) : value);
  } catch (error) {
    if (!newKeys.length) throw error;
    try {
      if (getChunkDescriptor(await AsyncStorage.getItem(key))?.id !== descriptor?.id) {
        await Promise.allSettled(newKeys.map((chunkKey) => AsyncStorage.removeItem(chunkKey)));
      }
    } catch (_) {}
    throw error;
  }
  await removeStorageKeys(getChunkKeys(key, previous)).catch(() => {});
  return descriptor;
};

const removeStorageValue = async (key, knownDescriptor) => {
  const descriptor = knownDescriptor === undefined
    ? getChunkDescriptor(await AsyncStorage.getItem(key))
    : knownDescriptor;
  await AsyncStorage.removeItem(key);
  await removeStorageKeys(getChunkKeys(key, descriptor));
};

const getStorageKey = (userId) => {
  return userId ? `user_schedule_${userId}` : GUEST_KEY;
};

// Reads can repair the journal, so they share the same queue as writes and deletion.
const runScheduleStorageOperation = (userId, operation, save = null) => {
  const key = getStorageKey(userId);
  const previous = scheduleStorageOperations.get(key);
  // Only the caller's own queued tail can be replaced. Reads and deletion are barriers.
  if (save?.after && previous?.promise === save.after && previous.queuedSave) {
    previous.queuedSave.serialized = save.serialized;
    return previous.promise;
  }
  const entry = { queuedSave: save?.after ? save : null };
  const start = () => {
    entry.queuedSave = null;
    return operation();
  };
  const ready = save?.after && save.after !== previous?.promise
    ? Promise.allSettled([previous?.promise, save.after])
    : (previous?.promise || Promise.resolve()).catch(() => {});
  entry.promise = ready.then(() => {
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      return navigator.locks.request(`planit:${key}`, start);
    }
    return start();
  });
  scheduleStorageOperations.set(key, entry);
  const release = () => {
    if (scheduleStorageOperations.get(key) === entry) scheduleStorageOperations.delete(key);
  };
  entry.promise.then(release, release);
  return entry.promise;
};

const getScheduleStorageKeys = (userId) => {
  const primary = getStorageKey(userId);
  return {
    primary,
    pending: `${primary}${LOCAL_PENDING_SUFFIX}`,
    mirror: `${primary}${LOCAL_MIRROR_SUFFIX}`,
    backup: `${primary}${LOCAL_BACKUP_SUFFIX}`,
    recovery: `${primary}${LOCAL_RECOVERY_SUFFIX}`,
    recognition: `${primary}.recognition`,
  };
};

const getStorageScope = (userId) => (userId ? `user:${userId}` : 'guest');

const assertScheduleWritesAllowed = (userId) => {
  if (!deletedAccountScopes.has(getStorageScope(userId))) return;
  const error = new Error('Local writes are disabled for the deleted account.');
  error.code = 'local-storage/account-deleted';
  throw error;
};

const withLocalScope = (data, userId) => ({
  ...data,
  [LOCAL_SCOPE_OWNER_KEY]: getStorageScope(userId),
});

const withoutLocalScope = (data) => {
  const { [LOCAL_SCOPE_OWNER_KEY]: _scope, ...scheduleData } = data;
  return scheduleData;
};

const sweepOrphanedScheduleChunks = async (keys) => {
  if (typeof AsyncStorage.getAllKeys !== 'function') return;
  try {
    const slotKeys = Object.values(keys);
    const allKeys = await AsyncStorage.getAllKeys();
    const orphanedKeys = [];
    for (const slotKey of slotKeys) {
      const prefix = `${slotKey}.chunks.`;
      const slotChunkKeys = allKeys.filter((key) => key.startsWith(prefix));
      if (!slotChunkKeys.length) continue;
      let raw;
      try {
        raw = await AsyncStorage.getItem(slotKey);
      } catch (_) {
        // Cannot verify which generation this slot references; keep its chunks intact.
        continue;
      }
      const referenced = new Set(getChunkKeys(slotKey, getChunkDescriptor(raw)));
      for (const chunkKey of slotChunkKeys) {
        if (!referenced.has(chunkKey)) orphanedKeys.push(chunkKey);
      }
    }
    if (orphanedKeys.length) {
      await removeStorageKeys(orphanedKeys);
    }
  } catch (_) {}
};

const isPlainObject = (value) => (
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
  && typeof value.toJSON !== 'function'
);

const isValidScheduleData = (value, expectedScope = null) => {
  if (!isPlainObject(value)) return false;
  if (!isPlainObject(value.global)) return false;
  if (!Array.isArray(value.schedules) || typeof value.schedules.toJSON === 'function') return false;
  for (const schedule of value.schedules) {
    if (!isPlainObject(schedule)) return false;
  }
  const storedScope = value[LOCAL_SCOPE_OWNER_KEY];
  if (storedScope && expectedScope && storedScope !== expectedScope) return false;
  return true;
};

const decodeScheduleCandidate = (raw, expectedScope = null) => {
  if (!raw) return null;
  const decoded = parseJson(raw);
  if (!isValidScheduleData(decoded, expectedScope)) return null;
  return withoutLocalScope(decoded);
};

const isWebQuotaError = error => Platform.OS === 'web'
  && (error?.name === 'QuotaExceededError' || error?.name === 'NS_ERROR_DOM_QUOTA_REACHED');

async function writeJournalSlot(keys, slot, value, descriptor) {
  const write = () => writeStorageValue(keys[slot], value, descriptor);
  try {
    return await write();
  } catch (error) {
    if (!isWebQuotaError(error)) throw error;
    // Prefer a new edit over older recovery points. A single-key replacement
    // keeps the newest snapshot durable even if this save is interrupted.
    const history = parseJson(await AsyncStorage.getItem(keys.recovery));
    if (Array.isArray(history) && history.length <= MAX_RECOVERY_SNAPSHOTS && isValidScheduleData(history[0]?.data)) {
      while (history.length > 1) {
        history.pop();
        await writeStorageValue(keys.recovery, serializeJson(history), null);
        try {
          return await write();
        } catch (retryError) {
          if (!isWebQuotaError(retryError)) throw retryError;
        }
      }
    }
    // A browser at its limit may still hold legacy chunked copies. Reuse
    // space only from an exact duplicate of a readable primary under the lock.
    const primary = await readStorageValue(keys.primary);
    const duplicate = slot === 'mirror' ? keys.pending : keys.mirror;
    if (!primary || (slot === 'mirror' && primary !== value)
      || await readStorageValue(duplicate) !== primary || !decodeScheduleCandidate(primary)) throw error;
    await removeStorageValue(duplicate);
    return write();
  }
}

export async function getLocalSchedule(userId = null) {
  return runScheduleStorageOperation(userId, async () => {
    const scope = getStorageScope(userId);
    // A failed account cleanup can leave a mirror that must not repair the primary.
    if (deletedAccountScopes.has(scope)) return null;
    const keys = getScheduleStorageKeys(userId);
    try {
      // A valid pending value means a previous write was interrupted after the
      // journal was durable but before the primary slot was confirmed.
      let selected = null;
      let failedRead = null;
      let hasStoredData = false;
      for (const source of ['pending', 'primary', 'mirror', 'backup', 'recovery']) {
        let raw;
        try {
          raw = await readStorageValue(keys[source]);
        } catch (error) {
          // An unreadable journal or primary may contain a newer draft. Do not
          // silently replace it with an older backup after a transient error.
          if ((source === 'pending' || source === 'primary') && error?.code !== 'local-storage/corrupt-data') throw error;
          failedRead ||= error;
          continue;
        }
        if (raw !== null) hasStoredData = true;
        let candidate = null;
        if (source === 'recovery') {
          const snapshots = parseJson(raw, []);
          for (const snapshot of Array.isArray(snapshots) ? snapshots : []) {
            candidate = decodeScheduleCandidate(snapshot?.data, scope);
            if (candidate) break;
          }
        } else candidate = decodeScheduleCandidate(raw, scope);
        if (candidate) {
          selected = { source, data: candidate, raw };
          break;
        }
      }
      if (!selected) {
        if (failedRead) throw failedRead;
        if (hasStoredData) {
          const error = new Error('Local schedule data is unreadable and has been preserved for recovery.');
          error.code = 'local-storage/corrupt-data';
          throw error;
        }
        await sweepOrphanedScheduleChunks(keys);
        return null;
      }

      if (selected.source === 'primary' && typeof selected.raw === 'string') {
        verifiedPrimaryFingerprints.set(keys.primary, fingerprintRaw(selected.raw));
      } else {
        try {
          const serialized = serializeJson(withLocalScope(selected.data, userId));
          await writeJournalSlot(keys, 'primary', serialized);
          verifiedPrimaryFingerprints.set(keys.primary, fingerprintRaw(serialized));
          await writeJournalSlot(keys, 'mirror', serialized);
          if (selected.source === 'pending') {
            await removeStorageValue(keys.pending);
          }
        } catch (repairError) {
          console.warn(`Failed to repair local schedule for key: ${keys.primary}`, repairError);
        }
      }

      await sweepOrphanedScheduleChunks(keys);
      return selected.data;
    } catch (e) {
      console.error(`Failed to read local schedule for key: ${keys.primary}`, e);
      throw e;
    }
  });
}

export function saveLocalSchedule(data, userId = null, after = null) {
  const save = { after };
  try {
    if (!isValidScheduleData(data)) {
      const error = new Error('Invalid local schedule data.');
      error.code = 'local-storage/invalid-data';
      throw error;
    }
    save.serialized = serializeJson(withLocalScope(data, userId));
  } catch (error) {
    return Promise.reject(error);
  }
  return runScheduleStorageOperation(userId, async () => {
    const { serialized } = save;
    const keys = getScheduleStorageKeys(userId);
    try {
      assertScheduleWritesAllowed(userId);
      const scope = getStorageScope(userId);
      const primary = await AsyncStorage.getItem(keys.primary).catch(() => null);
      const descriptor = getChunkDescriptor(primary);
      const currentRaw = descriptor ? await readChunks(keys.primary, descriptor).catch(() => null) : primary;
      if (currentRaw === serialized
        && await AsyncStorage.getItem(keys.pending) === null
        && await readStorageValue(keys.mirror).catch(() => null) === serialized) {
        return true;
      }

      // Write-ahead journal: on a crash, getLocalSchedule prefers this complete
      // value. The previous valid primary is retained as a rollback copy.
      const pending = await writeJournalSlot(keys, 'pending', serialized);
      if (
        currentRaw
        && currentRaw !== serialized
        && (
          verifiedPrimaryFingerprints.get(keys.primary) === fingerprintRaw(currentRaw)
          || decodeScheduleCandidate(currentRaw, scope)
        )
      ) {
        await writeJournalSlot(keys, 'backup', currentRaw);
      }
      await writeJournalSlot(keys, 'primary', serialized, descriptor);

      const persistedRaw = await readStorageValue(keys.primary);
      if (persistedRaw !== serialized) {
        const error = new Error(`Local schedule verification failed for key: ${keys.primary}`);
        error.code = 'local-storage/verification-failed';
        throw error;
      }
      verifiedPrimaryFingerprints.set(keys.primary, fingerprintRaw(serialized));

      await writeJournalSlot(keys, 'mirror', serialized);
      await removeStorageValue(keys.pending, pending);
      await sweepOrphanedScheduleChunks(keys);
      return true;
    } catch (e) {
      console.error(`Failed to save local schedule for key: ${keys.primary}`, e);
      throw e;
    }
  }, save);
}

export async function saveScheduleRecoverySnapshot(data, userId = null, reason = 'sync') {
  if (!data) return;
  return runScheduleStorageOperation(userId, async () => {
    assertScheduleWritesAllowed(userId);
    const keys = getScheduleStorageKeys(userId);
    const { recovery } = keys;
    const raw = await readStorageValue(recovery).catch(() => null);
    const existing = parseJson(raw, []);
    const snapshots = Array.isArray(existing) ? existing : [];
    const scopedData = withLocalScope(data, userId);
    if (snapshots.length > 0 && serializeJson(snapshots[0]?.data) === serializeJson(scopedData)) {
      return;
    }
    snapshots.unshift({
      createdAt: Date.now(),
      reason: String(reason || 'sync'),
      data: scopedData,
    });
    const recent = snapshots.slice(0, MAX_RECOVERY_SNAPSHOTS);
    while (recent.length) {
      try {
        await writeStorageValue(recovery, serializeJson(recent));
        break;
      } catch (error) {
        if (!isWebQuotaError(error) || recent.length === 1) throw error;
        recent.pop();
      }
    }
    await sweepOrphanedScheduleChunks(keys);
  });
}

const decodeRecoverySnapshots = (raw, scope) => {
  const snapshots = parseJson(raw, []);
  if (!Array.isArray(snapshots)) return [];
  return snapshots
    .map((snapshot) => ({
      ...snapshot,
      data: decodeScheduleCandidate(snapshot?.data, scope),
    }))
    .filter((snapshot) => snapshot.data);
};

export async function getScheduleRecoverySnapshots(userId = null) {
  return runScheduleStorageOperation(userId, async () => {
    const { recovery } = getScheduleStorageKeys(userId);
    return decodeRecoverySnapshots(await readStorageValue(recovery), getStorageScope(userId));
  });
}

const MAX_RECOGNITION_RESULTS = 10;

async function readRecognitionHistory(key) {
  const raw = await readStorageValue(key);
  if (!raw) return [];
  const entries = JSON.parse(raw);
  return entries.filter(entry => typeof entry?.requestId === 'string' && Number.isSafeInteger(entry.at)
    && Array.isArray(entry.draft?.slots) && Array.isArray(entry.draft.lessons)
    && entry.draft.lessons.every(row => (row?.subject === null || typeof row?.subject === 'string') && Array.isArray(row.weeks)));
}

export function getRecognitionHistory(userId) {
  return runScheduleStorageOperation(userId, () => readRecognitionHistory(getScheduleStorageKeys(userId).recognition));
}

function changeRecognitionHistory(userId, update) {
  return runScheduleStorageOperation(userId, async () => {
    assertScheduleWritesAllowed(userId);
    const { recognition } = getScheduleStorageKeys(userId);
    const next = update(await readRecognitionHistory(recognition));
    if (next.length) await writeStorageValue(recognition, serializeJson(next));
    else await removeStorageValue(recognition);
    return next;
  });
}

export function saveRecognitionResult(userId, { requestId, draft }) {
  const result = { requestId, draft, at: Date.now() };
  return changeRecognitionHistory(userId, entries =>
    [result, ...entries.filter(entry => entry.requestId !== requestId)].slice(0, MAX_RECOGNITION_RESULTS));
}

export function deleteRecognitionResult(userId, requestId) {
  return changeRecognitionHistory(userId, entries => entries.filter(entry => entry.requestId !== requestId));
}

export async function getLocalScheduleCopies(userId = null, { preventWrites = false } = {}) {
  return runScheduleStorageOperation(userId, async () => {
    const scope = getStorageScope(userId);
    if (userId && preventWrites) deletedAccountScopes.add(scope);
    const keys = getScheduleStorageKeys(userId);
    const copies = [];
    const seen = new Set();
    for (const key of Object.values(keys)) {
      if (key === keys.recognition) continue;
      let raw;
      try {
        raw = await readStorageValue(key);
      } catch (error) {
        if (error?.code !== 'local-storage/corrupt-data') throw error;
        continue;
      }
      if (key === keys.recovery) {
        for (const snapshot of decodeRecoverySnapshots(raw, scope)) copies.push(snapshot.data);
        continue;
      }
      if (seen.has(raw)) continue;
      seen.add(raw);
      const data = decodeScheduleCandidate(raw, scope);
      if (data) copies.push(data);
    }
    return copies;
  });
}

export async function clearLocalSchedule(userId = null, options = {}) {
  return runScheduleStorageOperation(userId, async () => {
    const keys = getScheduleStorageKeys(userId);
    try {
      if (userId && options.preventWrites) deletedAccountScopes.add(getStorageScope(userId));
      verifiedPrimaryFingerprints.delete(keys.primary);
      const removals = await Promise.allSettled([
        removeStorageValue(keys.primary),
        removeStorageValue(keys.pending),
        removeStorageValue(keys.mirror),
        removeStorageValue(keys.backup),
        removeStorageValue(keys.recovery),
        removeStorageValue(keys.recognition),
      ]);
      const failure = removals.find((result) => result.status === 'rejected');
      if (failure) throw failure.reason;
      const allKeys = await AsyncStorage.getAllKeys();
      const chunkPrefixes = Object.values(keys).map((key) => `${key}.chunks.`);
      await removeStorageKeys(allKeys.filter((key) => chunkPrefixes.some((prefix) => key.startsWith(prefix))));
    } catch (e) {
      console.error(`Failed to clear local schedule for key: ${keys.primary}`, e);
      if (options.throwOnError) throw e;
    }
  });
}

export async function getDevicePrefs() {
  try {
    const prefs = parseJson(await AsyncStorage.getItem(DEVICE_SETTINGS_KEY));
    return isPlainObject(prefs) ? prefs : {};
  } catch (e) {
    return {};
  }
}

export async function saveDevicePrefs(prefs, { throwOnError = false } = {}) {
  try {
    await AsyncStorage.setItem(DEVICE_SETTINGS_KEY, serializeJson(prefs));
  } catch (e) {
    if (throwOnError) throw e;
    console.error('Failed to save device settings', e);
  }
}
