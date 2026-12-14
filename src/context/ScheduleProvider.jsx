import React, { createContext, useContext, useEffect, useLayoutEffect, useState, useMemo, useCallback, useRef } from "react";
import { AppState, useColorScheme, Platform } from "react-native";
import { signOut } from "firebase/auth";

import { app, auth } from "../config/firebase";
import {
  saveSchedule,
  subscribeToSchedule,
  getScheduleFromServer,
  resetUserSchedules,
  updateDeviceSyncTimeAndCleanUp,
} from "../config/firestore";
import {
  getLocalSchedule,
  saveLocalSchedule,
  getDevicePrefs,
  saveDevicePrefs,
  clearLocalSchedule,
  saveScheduleRecoverySnapshot,
} from "../utils/storage";
import createDefaultData from "../config/createDefaultData";
import useAppLanguage from "../hooks/useAppLanguage";
import useNetworkStatus from "../hooks/useNetworkStatus";
import { signOutCurrentDevice, syncCurrentDeviceLanguage } from "../utils/deviceService";
import {
  getWidgetSelectedScheduleId,
  setWidgetSelectedScheduleId,
  syncScheduleToWidget,
  syncWidgetPushSubscription,
} from "../widgets/widgetService";
import { getScheduleDataFingerprint, hasScheduleDataChanged } from "../utils/scheduleDataFingerprint";
import {
  cancelScheduleNotifications,
  reconcileScheduleNotifications,
} from "../services/notificationService";
import { setHapticsEnabled } from "../utils/haptics";
import { deleteCloudAttachmentObject, isCloudAttachmentReferenced, setAttachmentNetworkAvailable } from '../services/attachmentService';
import { logCrashlyticsError } from '../utils/analytics/crashlytics';
import {
  resolveCloudNavigationStyle,
  resolveInitialDeviceNavigationStyle,
  resolveNavigationStyle,
} from '../navigation/navigationMetrics';
import { generateId } from "../utils/idGenerator";
import { getScheduleCopyName, getScheduleDisplayName } from "../utils/scheduleDisplay";
import { t } from "../utils/i18n";
import { normalizeScheduleTiming } from "../utils/scheduleTime";
import {
  getCloudSubscriptionUserId,
  isSyncEntityDirty,
  markScheduleDataDirty,
  nextLogicalTimestamp,
  resolveConflictChoice,
  resolveSyncConflict,
} from "../utils/scheduleSync";
import {
  markScheduleAsAccountOwned,
  markScheduleAsDeviceLocal,
} from "../utils/scheduleOwnership";

const GUEST_TOMBSTONE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_GUEST_TOMBSTONES = 10;
const FOREGROUND_SNAPSHOT_FRESHNESS_MS = 5_000;
const LOGOUT_SAVE_TIMEOUT_MS = 10_000;

const waitForLogoutSave = async (saving) => {
  let timeoutId;
  try {
    return await Promise.race([
      saving,
      new Promise(resolve => {
        timeoutId = setTimeout(() => resolve(null), LOGOUT_SAVE_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timeoutId);
  }
};

const pruneExpiredGuestTombstones = (scheduleData, now = Date.now()) => {
  if (!scheduleData || !Array.isArray(scheduleData.schedules)) return scheduleData;
  const active = [];
  const deleted = [];
  for (const item of scheduleData.schedules) {
    if (item?.isDeleted) deleted.push(item);
    else active.push(item);
  }
  if (deleted.length === 0) return scheduleData;
  const keptDeleted = deleted
    .filter((item) => {
      const deletedAt = Number(item.deletedAt || item.lastModified) || 0;
      return deletedAt <= 0 || now - deletedAt < GUEST_TOMBSTONE_RETENTION_MS;
    })
    .sort((left, right) => (Number(right.deletedAt || right.lastModified) || 0) - (Number(left.deletedAt || left.lastModified) || 0))
    .slice(0, MAX_GUEST_TOMBSTONES);
  if (keptDeleted.length === deleted.length) return scheduleData;
  return { ...scheduleData, schedules: [...active, ...keptDeleted] };
};

const isNonRetryableCloudPayloadError = (error) => (
  /exceeds the maximum allowed size|maximum size of 1,?048,?576|document.*too large|payload.*too large/i.test(String(error?.message || ''))
);

const ScheduleContext = createContext(null);
const ScheduleDataContext = createContext(null);
const ScheduleThemeContext = createContext(null);
const ScheduleActionsContext = createContext(null);
const ScheduleSyncContext = createContext(null);
const ScheduleLayoutContext = createContext(null);

const logSyncDiagnostic = (event, details = {}) => {
  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    console.info(`[PlanIt Sync] ${event}`, details);
  }
};

const summarizeSyncData = (scheduleData) => ({
  scheduleCount: (scheduleData?.schedules || []).length,
  schedules: (scheduleData?.schedules || []).map((schedule) => ({
    id: schedule?.id,
    version: Number(schedule?.version) || 0,
    baseVersion: Number(schedule?.baseVersion) || 0,
    dirty: isSyncEntityDirty(schedule),
    deleted: !!schedule?.isDeleted,
  })),
  globalVersion: Number(scheduleData?.global?.version) || 0,
  globalDirty: isSyncEntityDirty(scheduleData?.global),
});

const shallowEqualObjects = (left = {}, right = {}) => {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key) => left[key] === right[key]);
};

const hasDirtyScheduleData = (scheduleData) => {
  if (!scheduleData) return false;

  const isGlobalDirty = isSyncEntityDirty(scheduleData.global);
  const hasDirtySchedules = (scheduleData.schedules || []).some(isSyncEntityDirty);

  return isGlobalDirty || hasDirtySchedules;
};

const getActiveScheduleFromData = (scheduleData, prefs = {}) => {
  const schedules = (scheduleData?.schedules || []).filter((item) => !item.isDeleted);
  const currentScheduleId = prefs.currentScheduleId || scheduleData?.global?.currentScheduleId;
  if (!currentScheduleId || schedules.length === 0) return null;
  return schedules.find((item) => item.id === currentScheduleId) || null;
};

const isSameGlobalDraft = (currentGlobal = {}, nextGlobal = {}) => {
  const keys = new Set([...Object.keys(currentGlobal || {}), ...Object.keys(nextGlobal || {})]);
  keys.delete("lastModified");

  for (const key of keys) {
    const left = currentGlobal?.[key];
    const right = nextGlobal?.[key];

    if (Array.isArray(left) || Array.isArray(right)) {
      if (JSON.stringify(left || []) !== JSON.stringify(right || [])) return false;
    } else if (left !== right) {
      return false;
    }
  }

  return true;
};

const mergeCommittedEntity = (current, saved, committed) => {
  if (!committed) return current;
  if (!hasScheduleDataChanged(current, saved)) {
    return committed;
  }

  // The user edited again while the transaction was in flight. Advance the
  // compare-and-set base, but keep the newer draft dirty for the next save.
  return {
    ...current,
    version: committed.version,
    baseVersion: committed.version,
    lastSynced: committed.lastSynced,
    lastModified: nextLogicalTimestamp(current, committed.lastSynced + 1),
  };
};

const applyCommittedSync = (currentData, savedData, committed) => {
  if (!currentData || !committed) return currentData;
  const savedSchedules = new Map(
    (savedData.schedules || []).map((schedule) => [schedule.id, schedule]),
  );
  const committedSchedules = new Map(
    (committed.schedules || []).map((schedule) => [schedule.id, schedule]),
  );

  return {
    ...currentData,
    global: committed.global
      ? mergeCommittedEntity(currentData.global, savedData.global, committed.global)
      : currentData.global,
    schedules: (currentData.schedules || []).map((schedule) => {
      const acknowledged = committedSchedules.get(schedule.id);
      if (!acknowledged) return schedule;
      return mergeCommittedEntity(schedule, savedSchedules.get(schedule.id), acknowledged);
    }),
  };
};

// Light or dark picked before sign-in starts a brand-new guest or account; existing data keeps its theme.
const createSessionDefaultData = (signedOutTheme) => {
  const defaultData = createDefaultData();
  const mode = signedOutTheme?.[0];
  if (mode !== 'light' && mode !== 'dark') return defaultData;
  return { ...defaultData, global: { ...defaultData.global, theme: [mode, defaultData.global.theme[1]] } };
};

export const ScheduleProvider = ({ children, guest = false, user = null }) => {
  const [data, setData] = useState(null);
  const systemColorScheme = useColorScheme();

  const [devicePrefs, setDevicePrefs] = useState({});
  const [accentPreview, setAccentPreview] = useState(null);
  const [isDevicePrefsReady, setIsDevicePrefsReady] = useState(false);
  const devicePrefsRef = useRef(devicePrefs);

  // null until the tab bar reports its height.
  const [tabBarHeight, setTabBarHeightState] = useState(null);
  const setTabBarHeight = useCallback((nextValue) => {
    setTabBarHeightState((previousHeight) => {
      const resolvedValue = typeof nextValue === "function" ? nextValue(previousHeight) : nextValue;
      const nextHeight = Math.max(0, Math.round(Number(resolvedValue) || 0));

      if (previousHeight !== null && Math.abs(previousHeight - nextHeight) <= 1) return previousHeight;
      return nextHeight;
    });
  }, []);

  const syncDevicePrefsUpdate = useCallback((newPrefs) => {
    if (shallowEqualObjects(devicePrefsRef.current, newPrefs)) return;
    devicePrefsRef.current = newPrefs;
    setDevicePrefs(newPrefs);
    saveDevicePrefs(newPrefs);
  }, []);

  const setPreferredScheduleView = useCallback((view) => {
    syncDevicePrefsUpdate({ ...devicePrefsRef.current, scheduleView: view });
  }, [syncDevicePrefsUpdate]);
  const setSidebarPreference = useCallback((sidebarPreference) => {
    syncDevicePrefsUpdate({ ...devicePrefsRef.current, sidebarPreference });
  }, [syncDevicePrefsUpdate]);

  useEffect(() => { devicePrefsRef.current = devicePrefs; }, [devicePrefs]);

  const [isLoading, setIsLoading] = useState(true);
  const [loadedScopeKey, setLoadedScopeKey] = useState(null);
  const [error, setError] = useState(null);
  const cloudStartupErrorRef = useRef(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const retryInitialization = useCallback(() => setLoadAttempt(attempt => attempt + 1), []);
  const [widgetScheduleId, setWidgetScheduleId] = useState(undefined);

  const [isDirty, setIsDirty] = useState(false);
  const isDirtyRef = useRef(false);
  const updateIsDirty = useCallback((val) => {
    const nextValue = !!val;
    if (isDirtyRef.current === nextValue) return;
    isDirtyRef.current = nextValue;
    setIsDirty(nextValue);
  }, []);

  const [isSaving, setIsSaving] = useState(false);
  const isSavingRef = useRef(false);

  const [isCloudSaving, setIsCloudSaving] = useState(false);
  const isCloudSavingRef = useRef(false);
  const resetInProgressRef = useRef(false);

  const [conflictQueue, setConflictQueue] = useState([]);
  const isOnline = useNetworkStatus();
  const prevOnlineRef = useRef(isOnline);
  const lastServerSnapshotRef = useRef(null);
  const lastBackgroundedAtRef = useRef(0);

  const [cloudSyncState, setCloudSyncState] = useState('synced');
  const [pendingImmediateSave, setPendingImmediateSave] = useState(false);
  const [deferredCloudRefreshSeq, setDeferredCloudRefreshSeq] = useState(0);
  const deferredCloudRefreshRef = useRef(false);
  const snapshotDuringSaveRef = useRef(null);
  const autoSaveFailureCountRef = useRef(0);
  const autoSavePendingSinceRef = useRef(null);
  const autoSaveRetryAtRef = useRef(0);
  const blockedPayloadFingerprintRef = useRef(null);

  const userId = user?.uid;
  const sessionScope = useMemo(() => ({ guest, userId }), [guest, userId]);
  const mountedSessionRef = useRef(null);
  const sessionGenerationRef = useRef(0);
  const cloudSnapshotGenerationRef = useRef(0);
  const cloudSaveInFlightRef = useRef(null);
  const reloadInFlightRef = useRef(null);

  const isCurrentSession = useCallback((generation) => (
    mountedSessionRef.current === sessionScope && sessionGenerationRef.current === generation
  ), [sessionScope]);

  // Invalidate async work during the session commit, before passive cleanup.
  useLayoutEffect(() => {
    mountedSessionRef.current = sessionScope;
    setIsSaving(false);
    setIsCloudSaving(false);
    return () => {
      mountedSessionRef.current = null;
      sessionGenerationRef.current += 1;
      cloudSnapshotGenerationRef.current += 1;
      cloudSaveInFlightRef.current = null;
      reloadInFlightRef.current = null;
      isSavingRef.current = false;
      isCloudSavingRef.current = false;
      resetInProgressRef.current = false;
      deferredCloudRefreshRef.current = false;
      snapshotDuringSaveRef.current = null;
    };
  }, [sessionScope]);

  const { lang, isLangLoading } = useAppLanguage(data?.global?.language, devicePrefs.language);

  useEffect(() => {
    if (guest || !user?.uid || isLoading || isLangLoading || !isOnline) return;
    syncCurrentDeviceLanguage(user.uid, lang).catch((error) => {
      console.warn("Device language sync failed:", error.code || error.message);
    });
  }, [guest, user?.uid, lang, isLoading, isLangLoading, isOnline]);

  const dataRef = useRef(data);
  useEffect(() => { dataRef.current = data; }, [data]);

  const lastLocalSaveRef = useRef(null);
  const [localSaveRetryAttempt, setLocalSaveRetryAttempt] = useState(0);
  const localSaveFailuresRef = useRef(0);
  const localSaveErrorRef = useRef(null);
  const localSavePendingSinceRef = useRef(null);
  const guestWebEditedRef = useRef(false);
  const localSaveInFlightRef = useRef(null);
  const localSaveQueueRef = useRef([]);
  const saveLocalScheduleIfChanged = useCallback((nextData, userId = null) => {
    const inFlight = localSaveInFlightRef.current;
    const queue = localSaveQueueRef.current;
    const tail = queue[queue.length - 1];
    const latest = tail || inFlight || lastLocalSaveRef.current;
    if (latest?.userId === userId && !hasScheduleDataChanged(latest.data, nextData)) {
      return latest.promise || Promise.resolve();
    }

    // Coalesce only adjacent snapshots from the same account or guest session.
    if (tail && tail.userId === userId) {
      tail.data = nextData;
      return tail.promise;
    }

    const runSave = async (entry) => {
      localSaveInFlightRef.current = entry;
      try {
        await saveLocalSchedule(entry.data, entry.userId);
        lastLocalSaveRef.current = { data: entry.data, userId: entry.userId };
        entry.resolve();
      } catch (error) {
        // A failed primary write can still leave a newer journal on disk.
        if (lastLocalSaveRef.current?.userId === entry.userId) lastLocalSaveRef.current = null;
        entry.reject(error);
      } finally {
        localSaveInFlightRef.current = null;
        const next = queue.shift();
        if (next) void runSave(next);
      }
    };

    const entry = { data: nextData, userId };
    entry.promise = new Promise((resolve, reject) => {
      entry.resolve = resolve;
      entry.reject = reject;
    });
    if (inFlight) queue.push(entry);
    else void runSave(entry);
    return entry.promise;
  }, []);

  const conflictQueueRef = useRef(conflictQueue);
  useEffect(() => { conflictQueueRef.current = conflictQueue; }, [conflictQueue]);

  const deferCloudRefresh = useCallback(() => {
    deferredCloudRefreshRef.current = true;
    if (!isCloudSavingRef.current && !resetInProgressRef.current && conflictQueueRef.current.length === 0) {
      deferredCloudRefreshRef.current = false;
      setDeferredCloudRefreshSeq(sequence => sequence + 1);
    }
  }, []);

  const createNewSessionData = useCallback((prefs) => {
    const newData = createSessionDefaultData(prefs?.signedOutTheme);
    if (prefs?.signedOutTheme) syncDevicePrefsUpdate({ ...prefs, theme: newData.global.theme });
    return newData;
  }, [syncDevicePrefsUpdate]);

  const initializeCloudSchedule = useCallback(async (cloudData, uid, prefs, isActive) => {
    const hasCloudData = cloudData && (!cloudData.global?._cloudMissing || cloudData.schedules.length > 0);
    let initialData = cloudData;
    if (!hasCloudData) {
      initialData = createNewSessionData(prefs);
    } else if (cloudData.global?._cloudMissing) {
      initialData = { ...cloudData, global: { ...cloudData.global, lastModified: nextLogicalTimestamp(cloudData.global) } };
    }

    dataRef.current = initialData;
    setData(initialData);
    await saveLocalScheduleIfChanged(initialData, uid);
    if (!isActive()) return;
    const isDirty = !hasCloudData || hasDirtyScheduleData(dataRef.current);
    updateIsDirty(isDirty);
    if (!isDirty) updateDeviceSyncTimeAndCleanUp(uid, { force: true });
  }, [createNewSessionData, saveLocalScheduleIfChanged, updateIsDirty]);

  useEffect(() => {
    let cancelled = false;
    const scopeUserId = guest ? null : user?.uid || null;
    const loadLocal = async () => {
      setAccentPreview(null);
      setLoadedScopeKey(null);
      setIsLoading(true);
      dataRef.current = null;
      setData(null);
      lastLocalSaveRef.current = null;
      localSaveFailuresRef.current = 0;
      localSavePendingSinceRef.current = null;
      localSaveErrorRef.current = null;
      conflictQueueRef.current = [];
      setConflictQueue([]);
      setPendingImmediateSave(false);
      setError(null);
      cloudStartupErrorRef.current = null;
      updateIsDirty(false);
      const [prefs, local] = await Promise.all([
        getDevicePrefs().then(settings => {
          if (!cancelled) {
            setDevicePrefs(settings);
            setIsDevicePrefsReady(true);
          }
          return settings;
        }),
        guest || user?.uid ? getLocalSchedule(scopeUserId) : null,
      ]);
      if (cancelled) return;
      if (local) lastLocalSaveRef.current = { data: local, userId: scopeUserId };
      if (guest) {
        const loadedGuest = local || createNewSessionData(prefs);
        const initialData = local ? pruneExpiredGuestTombstones(loadedGuest) : loadedGuest;
        dataRef.current = initialData;
        setData(initialData);
        if (local && initialData !== local) {
          saveLocalScheduleIfChanged(initialData, null).catch(() => {});
        }
        setLoadedScopeKey('guest');
        setIsLoading(false);
        setCloudSyncState('synced');
      } else if (user) {
        if (local) {
          dataRef.current = local;
          setData(local);
          updateIsDirty(hasDirtyScheduleData(local));
          setLoadedScopeKey(user.uid);
          setIsLoading(false);
          setCloudSyncState(prevOnlineRef.current ? 'syncing' : 'offline');
        } else {
          setCloudSyncState('syncing');
          try {
            const cloudData = await getScheduleFromServer(user.uid);
            if (cancelled) return;
            await initializeCloudSchedule(cloudData, user.uid, prefs, () => !cancelled);
          } catch (e) {
            if (cancelled) return;
            const message = e?.message || 'Cloud data is temporarily unavailable';
            if (!dataRef.current) cloudStartupErrorRef.current = message;
            setError(message);
          } finally {
            if (cancelled) return;
            setLoadedScopeKey(user.uid);
            setIsLoading(false);
            setCloudSyncState(prevOnlineRef.current ? 'syncing' : 'offline');
          }
        }
      } else {
        dataRef.current = null;
        setData(null);
        setLoadedScopeKey('none');
        setIsLoading(false);
      }
    };

    loadLocal().catch((loadError) => {
      if (cancelled) return;
      setIsDevicePrefsReady(true);
      setError(loadError?.message || 'Unable to initialize local data');
      setLoadedScopeKey(guest ? 'guest' : (user?.uid || 'none'));
      setIsLoading(false);
    });
    return () => {
      cancelled = true;
      const latestData = dataRef.current;
      if (latestData && (guest || user?.uid)) {
        if (guest && Platform.OS === 'web' && !guestWebEditedRef.current) return;
        saveLocalScheduleIfChanged(latestData, scopeUserId).catch(() => {});
      }
    };
  }, [guest, user?.uid, loadAttempt, saveLocalScheduleIfChanged, updateIsDirty, createNewSessionData, initializeCloudSchedule]);

  useEffect(() => {
    if (!data || isLoading) return;

    const currentPrefs = devicePrefsRef.current;
    let prefsNeedSave = false;
    const newPrefs = { ...currentPrefs };

    if (!newPrefs.language && lang && !isLangLoading) {
      newPrefs.language = lang;
      prefsNeedSave = true;
    }

    if (!newPrefs.theme) {
      const defaultMode = systemColorScheme === 'light' ? 'light' : 'dark';
      newPrefs.theme = data.global?.theme || [defaultMode, 'blue'];
      prefsNeedSave = true;
    }

    if (newPrefs.blur === undefined) {
      newPrefs.blur = data.global?.blur ?? true;
      prefsNeedSave = true;
    }

    if (newPrefs.liquidGlass === undefined) {
      newPrefs.liquidGlass = newPrefs.blur ? true : false;
      prefsNeedSave = true;
    }

    if (!newPrefs.navigationStyle) {
      newPrefs.navigationStyle = resolveInitialDeviceNavigationStyle(data.global?.navigationStyle);
      prefsNeedSave = true;
    }

    if (newPrefs.navigationLabels === undefined) {
      newPrefs.navigationLabels = data.global?.navigationLabels ?? true;
      prefsNeedSave = true;
    }

    if (newPrefs.navigationAnimations === undefined) {
      newPrefs.navigationAnimations = data.global?.navigationAnimations ?? true;
      prefsNeedSave = true;
    }

    if (newPrefs.autoSelectLessonDay === undefined) {
      newPrefs.autoSelectLessonDay = data.global?.autoSelectLessonDay ?? true;
      prefsNeedSave = true;
    }

    if (newPrefs.hapticsEnabled === undefined) {
      newPrefs.hapticsEnabled = data.global?.hapticsEnabled ?? true;
      prefsNeedSave = true;
    }

    if (data.global && data.global.language === undefined && lang && !isLangLoading) {
      setData(prev => {
        if (!prev) return prev;
        const nextData = {
          ...prev,
          global: {
            ...prev.global,
            language: lang,
            lastModified: nextLogicalTimestamp(prev.global)
          }
        };
        dataRef.current = nextData;
        return nextData;
      });
      if (!guest) updateIsDirty(true);
    }

    const activeSchedules = (data.schedules || []).filter(s => !s.isDeleted);

    if (activeSchedules.length > 0) {
      const hasValidScheduleId = newPrefs.currentScheduleId && activeSchedules.some(s => s.id === newPrefs.currentScheduleId);

      if (!hasValidScheduleId) {
        let fallbackId = null;

        if (data.global?.currentScheduleId && activeSchedules.some(s => s.id === data.global.currentScheduleId)) {
          fallbackId = data.global.currentScheduleId;
        }
        else {
          const sorted = [...activeSchedules].sort((a, b) => (b.lastModified || 0) - (a.lastModified || 0));
          fallbackId = sorted[0].id;
        }

        newPrefs.currentScheduleId = fallbackId;

        if (newPrefs.currentScheduleId !== currentPrefs.currentScheduleId) {
          prefsNeedSave = true;
        }
      }
    } else {
      if (newPrefs.currentScheduleId !== null) {
        newPrefs.currentScheduleId = null;
        prefsNeedSave = true;
      }
    }

    if (prefsNeedSave) {
      syncDevicePrefsUpdate(newPrefs);
    }
  }, [data, isLoading, guest, user, systemColorScheme, updateIsDirty, syncDevicePrefsUpdate, lang, isLangLoading]);

  useEffect(() => {
    setAttachmentNetworkAvailable(isOnline);
  }, [isOnline]);

  useEffect(() => {
    if (!isOnline) {
      lastServerSnapshotRef.current = null;
      setCloudSyncState('offline');
    } else if (!prevOnlineRef.current && user && !guest) {
      setCloudSyncState('syncing');
      if (Platform.OS === 'ios') syncWidgetPushSubscription();
    }
    prevOnlineRef.current = isOnline;
  }, [isOnline, user, guest]);

  const cloudSubscriptionUserId = getCloudSubscriptionUserId({
    guest,
    userId: user?.uid || null,
    isLoading,
    loadedScopeKey,
  });

  useEffect(() => {
    let unsubscribeCloud = null;
    let subscriptionActive = true;
    if (!cloudSubscriptionUserId) return;
    const generation = sessionGenerationRef.current;
    const isActive = () => subscriptionActive && isCurrentSession(generation);

    logSyncDiagnostic('subscription-start', {
      userId: cloudSubscriptionUserId,
      projectId: app?.options?.projectId || null,
      local: summarizeSyncData(dataRef.current),
    });

    unsubscribeCloud = subscribeToSchedule(
      cloudSubscriptionUserId,
      async (fetchedCloudData, isFromCache, metadata = {}) => {
        if (!isActive()) return;
        lastServerSnapshotRef.current = null;
        // Only a complete server view can confirm edits or missing documents.
        if (isFromCache || metadata.hasPendingWrites) {
          setCloudSyncState(prevOnlineRef.current ? 'syncing' : 'offline');
          return;
        }
        if (conflictQueueRef.current.length > 0 || resetInProgressRef.current) {
          deferredCloudRefreshRef.current = true;
          return;
        }
        if (isCloudSavingRef.current) {
          snapshotDuringSaveRef.current = { data: fetchedCloudData, receivedAt: Date.now() };
          return;
        }

        setCloudSyncState('synced');
        if (
          metadata.hasDataChanged === false &&
          metadata.cacheStateChanged !== true &&
          metadata.pendingStateChanged !== true
        ) {
          lastServerSnapshotRef.current = { userId: cloudSubscriptionUserId, receivedAt: Date.now() };
          return;
        }
        deferredCloudRefreshRef.current = false;

        try {
          const currentLocal = dataRef.current || await getLocalSchedule(cloudSubscriptionUserId);
          if (!isActive()) return;
          if (dataRef.current && hasScheduleDataChanged(currentLocal, dataRef.current)) return;

          if (!currentLocal) {
            const startupError = cloudStartupErrorRef.current;
            if (!startupError) return;
            await initializeCloudSchedule(fetchedCloudData, cloudSubscriptionUserId, devicePrefsRef.current, isActive);
            if (!isActive()) return;
            lastServerSnapshotRef.current = { userId: cloudSubscriptionUserId, receivedAt: Date.now() };
            cloudStartupErrorRef.current = null;
            setError(current => current === startupError ? null : current);
            return;
          }

          const { mergedData, needsPushToCloud, conflicts } = resolveSyncConflict(currentLocal, fetchedCloudData);

          logSyncDiagnostic('cloud-snapshot-resolved', {
            fromCache: !!isFromCache,
            local: summarizeSyncData(currentLocal),
            cloud: summarizeSyncData(fetchedCloudData),
            needsPushToCloud,
            conflicts: conflicts.map(({ kind, id, reason }) => ({ kind, id, reason })),
          });

          if (conflicts.length > 0) {
            await saveScheduleRecoverySnapshot(
              currentLocal,
              cloudSubscriptionUserId,
              'conflict-detected',
            ).catch(() => {});
            if (!subscriptionActive) return;
            if (isCloudSavingRef.current || hasScheduleDataChanged(currentLocal, dataRef.current)) {
              deferCloudRefresh();
              return;
            }
            conflictQueueRef.current = conflicts;
            setConflictQueue(conflicts);
            setCloudSyncState('synced');
            return;
          }

          const mergedChanged = hasScheduleDataChanged(currentLocal, mergedData);

          if (mergedChanged) {
            await saveScheduleRecoverySnapshot(
              currentLocal,
              cloudSubscriptionUserId,
              'before-cloud-merge',
            ).catch(() => {});
            if (!subscriptionActive) return;
            // The user may have edited locally while the recovery snapshot was
            // being written. Never apply a cloud result calculated from an old
            // local base; schedule one authoritative server reconciliation.
            if (
              isCloudSavingRef.current ||
              conflictQueueRef.current.length > 0 ||
              hasScheduleDataChanged(currentLocal, dataRef.current)
            ) {
              deferCloudRefresh();
              return;
            }
            setData(mergedData);
            dataRef.current = mergedData;
            cloudSnapshotGenerationRef.current += 1;
          }
          await saveLocalScheduleIfChanged(mergedChanged ? mergedData : currentLocal, cloudSubscriptionUserId);
          if (!subscriptionActive) return;
          lastServerSnapshotRef.current = { userId: cloudSubscriptionUserId, receivedAt: Date.now() };

          if (needsPushToCloud) {
            updateIsDirty(true);
            setPendingImmediateSave(true);
          } else {
            const isDirty = hasDirtyScheduleData(dataRef.current);
            updateIsDirty(isDirty);
            if (!isDirty && !isCloudSavingRef.current) updateDeviceSyncTimeAndCleanUp(cloudSubscriptionUserId);
          }
        } catch (e) {
          if (!subscriptionActive) return;
          lastServerSnapshotRef.current = null;
          setError(e?.message || 'Unable to merge cloud data');
          updateIsDirty(hasDirtyScheduleData(dataRef.current));
        }
      },
      (subscriptionError) => {
        if (!subscriptionActive) return;
        lastServerSnapshotRef.current = null;
        logSyncDiagnostic('subscription-error', {
          code: subscriptionError?.code || null,
          message: subscriptionError?.message || 'Cloud synchronization failed',
        });
        setError(subscriptionError?.message || 'Cloud synchronization failed');
        setCloudSyncState(prevOnlineRef.current ? 'syncing' : 'offline');
      }
    );

    return () => {
      subscriptionActive = false;
      lastServerSnapshotRef.current = null;
      if (unsubscribeCloud) unsubscribeCloud();
    };
  }, [cloudSubscriptionUserId, updateIsDirty, saveLocalScheduleIfChanged, deferCloudRefresh, isCurrentSession, initializeCloudSchedule]);

  useEffect(() => {
    if (!guest) guestWebEditedRef.current = false;
    // A session switch commits before loadLocal clears the previous render's data.
    if (!data || data !== dataRef.current || isLoading || loadedScopeKey !== (guest ? 'guest' : user?.uid)) return;
    const now = Date.now();
    if (localSavePendingSinceRef.current === null) localSavePendingSinceRef.current = now;
    const failures = localSaveFailuresRef.current;
    const delay = failures > 0
      ? Math.min(30000, 1000 * (2 ** Math.min(failures - 1, 5)))
      : Math.min(500, Math.max(0, 5000 - (now - localSavePendingSinceRef.current)));
    const scopeUserId = guest ? null : user?.uid || null;
    const web = Platform.OS === 'web';
    const protectReload = web && (guest ? guestWebEditedRef.current : isDirtyRef.current);
    const unloadWindow = protectReload && typeof window !== 'undefined' ? window : null;
    const protectLocalDraft = (event) => {
      const saved = lastLocalSaveRef.current;
      if (saved?.userId === scopeUserId && !hasScheduleDataChanged(saved.data, dataRef.current)) return;
      event.preventDefault();
      event.returnValue = true;
    };
    unloadWindow?.addEventListener('beforeunload', protectLocalDraft);
    let active = true;
    const persist = async () => {
      localSavePendingSinceRef.current = null;
      try {
        await saveLocalScheduleIfChanged(data, scopeUserId);
        if (!active) return;
        unloadWindow?.removeEventListener('beforeunload', protectLocalDraft);
        if (localSaveFailuresRef.current > 0) {
          const recoveredError = localSaveErrorRef.current;
          setError(current => current === recoveredError ? null : current);
        }
        localSaveFailuresRef.current = 0;
        localSaveErrorRef.current = null;
      } catch (localError) {
        if (!active) return;
        localSaveFailuresRef.current += 1;
        localSaveErrorRef.current = localError?.message || 'Unable to save local data';
        setError(localSaveErrorRef.current);
        setLocalSaveRetryAttempt(attempt => attempt + 1);
      }
    };
    // Offline edits have no other durable copy. Queue them on commit, just as for browser reloads.
    const immediate = (web || guest || !isOnline) && failures === 0;
    const timeoutId = immediate ? null : setTimeout(persist, delay);
    if (immediate) void persist();
    return () => {
      active = false;
      clearTimeout(timeoutId);
      unloadWindow?.removeEventListener('beforeunload', protectLocalDraft);
    };
  }, [data, isLoading, loadedScopeKey, guest, user?.uid, isOnline, saveLocalScheduleIfChanged, localSaveRetryAttempt]);

  const mergedGlobal = useMemo(() => {
    const baseGlobal = data?.global || {};
    const fallbackMode = systemColorScheme === 'dark' ? 'dark' : 'light';
    const systemTheme = [fallbackMode, "blue"];

    return {
      ...baseGlobal,
      // Before sign-in, screens follow the device theme like the auth screen does, unless the
      // visitor picked one while viewing a shared schedule. It never replaces a session's theme.
      theme: guest || user ? (devicePrefs.theme || baseGlobal.theme || systemTheme) : (devicePrefs.signedOutTheme || systemTheme),
      blur: devicePrefs.blur !== undefined ? devicePrefs.blur : (baseGlobal.blur ?? true),
      liquidGlass: (devicePrefs.blur !== undefined ? devicePrefs.blur : (baseGlobal.blur ?? true))
        && (devicePrefs.liquidGlass !== undefined ? devicePrefs.liquidGlass : true),
      navigationStyle: devicePrefs.navigationStyle
        ? resolveNavigationStyle(devicePrefs.navigationStyle)
        : resolveInitialDeviceNavigationStyle(baseGlobal.navigationStyle),
      navigationLabels: devicePrefs.navigationLabels !== undefined
        ? devicePrefs.navigationLabels
        : (baseGlobal.navigationLabels ?? true),
      navigationAnimations: devicePrefs.navigationAnimations !== undefined
        ? devicePrefs.navigationAnimations
        : (baseGlobal.navigationAnimations ?? true),
      autoSelectLessonDay: devicePrefs.autoSelectLessonDay ?? baseGlobal.autoSelectLessonDay ?? true,
      hapticsEnabled: devicePrefs.hapticsEnabled !== undefined
        ? devicePrefs.hapticsEnabled
        : (baseGlobal.hapticsEnabled ?? true),
      currentScheduleId: devicePrefs.currentScheduleId || baseGlobal.currentScheduleId,
      watermark: baseGlobal.watermark || 0,
      language: lang
    };
  }, [data?.global, devicePrefs, lang, systemColorScheme, guest, user]);

  const currentScheduleId = mergedGlobal?.currentScheduleId || null;

  useEffect(() => {
    setHapticsEnabled(mergedGlobal?.hapticsEnabled !== false);
  }, [mergedGlobal?.hapticsEnabled]);

  const activeSchedules = useMemo(() => {
    return (data?.schedules || []).filter(s => !s.isDeleted);
  }, [data?.schedules]);

  const deletedSchedules = useMemo(() => (data?.schedules || []).filter(
    (item) => item.isDeleted && Array.isArray(item.schedule) && typeof item.name === 'string',
  ), [data?.schedules]);

  const schedule = useMemo(() => {
    if (!activeSchedules.length) return null;
    if (!currentScheduleId) return null; 
    
    return activeSchedules.find((s) => s.id === currentScheduleId) || null;
  }, [activeSchedules, currentScheduleId]);

  const reminderScheduleIdRef = useRef(null);
  const reminderSyncSeqRef = useRef(0);

  useEffect(() => () => {
    const scheduleId = reminderScheduleIdRef.current;
    if (scheduleId) cancelScheduleNotifications(scheduleId).catch(() => {});
  }, []);

  useEffect(() => {
    if (isLoading) return undefined;

    const previousScheduleId = reminderScheduleIdRef.current;
    const nextScheduleId = schedule?.id || null;
    reminderScheduleIdRef.current = nextScheduleId;

    if (previousScheduleId && previousScheduleId !== nextScheduleId) {
      cancelScheduleNotifications(previousScheduleId).catch(() => {});
    }

    const syncSeq = reminderSyncSeqRef.current + 1;
    reminderSyncSeqRef.current = syncSeq;
    const scheduleSnapshot = schedule;

    const timeoutId = setTimeout(() => {
      if (reminderSyncSeqRef.current !== syncSeq || !scheduleSnapshot) return;
      reconcileScheduleNotifications(scheduleSnapshot, {
        lang,
        notificationPreferences: mergedGlobal?.notificationPreferences,
      }).catch(() => {});
    }, 350);

    return () => clearTimeout(timeoutId);
  }, [schedule, isLoading, lang, mergedGlobal?.notificationPreferences]);

  useEffect(() => {
    if (Platform.OS !== 'android') return;

    let isMounted = true;
    getWidgetSelectedScheduleId().then((storedId) => {
      if (isMounted) setWidgetScheduleId(storedId || null);
    });

    return () => {
      isMounted = false;
    };
  }, []);

  const widgetSchedule = useMemo(() => {
    if (!activeSchedules.length) return null;
    if (!widgetScheduleId) return schedule;
    return activeSchedules.find((s) => s.id === widgetScheduleId) || schedule;
  }, [activeSchedules, schedule, widgetScheduleId]);

  const previousWidget = useRef(null);
  const widgetSchedules = Platform.OS === 'ios' ? activeSchedules : undefined;

  useEffect(() => {
    if (Platform.OS === 'ios') {
      if (!guest && !user?.uid) {
        previousWidget.current = null;
        syncScheduleToWidget(null);
        return;
      }
      if (isLoading || isLangLoading || !isDevicePrefsReady || loadedScopeKey !== (guest ? 'guest' : user.uid)) return;
      if (!widgetSchedule && (error || activeSchedules.length || (!guest && cloudSyncState === 'syncing'))) return;
    } else if (Platform.OS !== 'android' || isLoading || widgetScheduleId === undefined) return;

    const next = { schedule: widgetSchedule, schedules: widgetSchedules, lang, userId: guest ? null : user?.uid || null };
    if (!hasScheduleDataChanged(previousWidget.current, next)) return;
    const timeoutId = setTimeout(() => {
      previousWidget.current = next;
      syncScheduleToWidget(next.schedule, next.lang, next.userId, next.schedules);
    }, 0);
    return () => clearTimeout(timeoutId);
  }, [widgetSchedule, widgetSchedules, widgetScheduleId, isLoading, lang, guest, user?.uid, isLangLoading,
    isDevicePrefsReady, loadedScopeKey, error, activeSchedules.length, cloudSyncState]);

  const selectWidgetSchedule = useCallback(async (scheduleId) => {
    const selected = (dataRef.current?.schedules || []).find((item) => item && !item.isDeleted && item.id === scheduleId) || null;
    if (!selected) return;

    setWidgetScheduleId(scheduleId);
    await setWidgetSelectedScheduleId(scheduleId);
  }, []);

  const setDataDraft = useCallback((updater, { persistLocally = false } = {}) => {
    const previousData = dataRef.current;
    const proposedData = typeof updater === "function" ? updater(previousData) : updater;

    if (!hasScheduleDataChanged(previousData, proposedData)) {
      if (persistLocally && previousData) return saveLocalScheduleIfChanged(previousData, guest ? null : user?.uid || null);
      return;
    }

    const nextData = markScheduleDataDirty(previousData, proposedData);

    if (guest && Platform.OS === 'web') guestWebEditedRef.current = true;
    dataRef.current = nextData;
    setData(nextData);
    if (!guest) updateIsDirty(true);
    if (persistLocally) return saveLocalScheduleIfChanged(nextData, guest ? null : user?.uid || null);
  }, [guest, user?.uid, updateIsDirty, saveLocalScheduleIfChanged]);

  const attachmentCleanupInFlightRef = useRef(false);
  const attachmentCleanupMountedRef = useRef(true);
  const attachmentCleanupFailedRef = useRef(false);
  const [attachmentCleanupAttempt, setAttachmentCleanupAttempt] = useState(0);
  useEffect(() => {
    attachmentCleanupMountedRef.current = true;
    return () => { attachmentCleanupMountedRef.current = false; };
  }, []);

  useEffect(() => {
    if (
      guest || !user?.uid || isLoading || !isOnline || isCloudSaving ||
      cloudSyncState !== 'synced' || conflictQueue.length > 0 ||
      hasDirtyScheduleData(data) || !data?.global?.attachmentDeletionQueue?.length
    ) return;

    let cancelled = false;
    const timeoutId = setTimeout(async () => {
      if (attachmentCleanupInFlightRef.current) return;
      attachmentCleanupInFlightRef.current = true;
      try {
        const queuedFiles = (dataRef.current?.global?.attachmentDeletionQueue || []).slice(0, 5);
        if (queuedFiles.length === 0) return;

        const candidates = queuedFiles.filter((file) => (
          typeof file?.storagePath === 'string'
          && file.storagePath.startsWith(`users/${user.uid}/attachments/`)
          && !isCloudAttachmentReferenced(dataRef.current, file)
        ));
        let cloud = null;
        if (candidates.length > 0) {
          cloud = await getScheduleFromServer(user.uid);
          if (cancelled || isCloudSavingRef.current || hasDirtyScheduleData(dataRef.current)) return;
        }

        const processedPaths = new Set();
        for (const file of queuedFiles) {
          if (cancelled || isCloudSavingRef.current || hasDirtyScheduleData(dataRef.current)) break;
          if (typeof file?.storagePath === 'string'
            && file.storagePath.startsWith(`users/${user.uid}/attachments/`)
            && !isCloudAttachmentReferenced(dataRef.current, file)) {
            const cloudIntent = cloud?.global?.attachmentDeletionQueue?.find((item) => item?.storagePath === file.storagePath);
            if (cloudIntent && !isCloudAttachmentReferenced(cloud, cloudIntent)) {
              await deleteCloudAttachmentObject(file);
            }
          }
          processedPaths.add(file?.storagePath);
        }

        attachmentCleanupFailedRef.current = false;
        if (cancelled || processedPaths.size === 0) return;
        setDataDraft((previous) => {
          if (!previous) return previous;
          return {
            ...previous,
            global: {
              ...previous.global,
              attachmentDeletionQueue: (previous.global.attachmentDeletionQueue || [])
                .filter((item) => !processedPaths.has(item?.storagePath)),
            },
          };
        });
      } catch (cleanupError) {
        attachmentCleanupFailedRef.current = true;
        logCrashlyticsError(cleanupError, 'attachment-deletion-after-sync');
      } finally {
        attachmentCleanupInFlightRef.current = false;
        if (attachmentCleanupMountedRef.current) setAttachmentCleanupAttempt((attempt) => attempt + 1);
      }
    }, attachmentCleanupFailedRef.current ? 30000 : 1000);
    return () => { cancelled = true; clearTimeout(timeoutId); };
  }, [data, guest, user?.uid, isLoading, isOnline, isCloudSaving, cloudSyncState, conflictQueue.length, setDataDraft, attachmentCleanupAttempt]);

  const setScheduleDraft = useCallback((updater) => {
    const currentId = devicePrefsRef.current.currentScheduleId || dataRef.current?.global?.currentScheduleId;
    if (!currentId) return;

    setDataDraft((prev) => {
      if (!prev) return prev;

      let changed = false;
      const nextSchedules = prev.schedules.map((s) => {
        if (s.id === currentId) {
          const normalized = normalizeScheduleTiming(s);
          const updated = typeof updater === "function" ? updater(normalized) : updater;
          if (updated === normalized || updated === s) return s;
          changed = true;
          return normalizeScheduleTiming(updated);
        }
        return s;
      });

      if (!changed) return prev;

      return { ...prev, schedules: nextSchedules };
    });
  }, [setDataDraft]);

  const setGlobalDraft = useCallback((updater) => {
    const currentPrev = dataRef.current;
    if (!currentPrev) return;

    const currentMerged = {
      ...currentPrev.global,
      theme: devicePrefsRef.current.theme || currentPrev.global?.theme,
      blur: devicePrefsRef.current.blur !== undefined ? devicePrefsRef.current.blur : (currentPrev.global?.blur ?? true),
      liquidGlass: (devicePrefsRef.current.blur !== undefined ? devicePrefsRef.current.blur : (currentPrev.global?.blur ?? true))
        && (devicePrefsRef.current.liquidGlass !== undefined ? devicePrefsRef.current.liquidGlass : true),
      navigationStyle: devicePrefsRef.current.navigationStyle
        ? resolveNavigationStyle(devicePrefsRef.current.navigationStyle)
        : resolveInitialDeviceNavigationStyle(currentPrev.global?.navigationStyle),
      navigationLabels: devicePrefsRef.current.navigationLabels !== undefined
        ? devicePrefsRef.current.navigationLabels
        : (currentPrev.global?.navigationLabels ?? true),
      navigationAnimations: devicePrefsRef.current.navigationAnimations !== undefined
        ? devicePrefsRef.current.navigationAnimations
        : (currentPrev.global?.navigationAnimations ?? true),
      autoSelectLessonDay: devicePrefsRef.current.autoSelectLessonDay ?? currentPrev.global?.autoSelectLessonDay ?? true,
      hapticsEnabled: devicePrefsRef.current.hapticsEnabled !== undefined
        ? devicePrefsRef.current.hapticsEnabled
        : (currentPrev.global?.hapticsEnabled ?? true),
      currentScheduleId: devicePrefsRef.current.currentScheduleId,
      language: devicePrefsRef.current.language
    };

    const nextGlobal = typeof updater === "function" ? updater(currentMerged) : updater;
    if (!nextGlobal) return;

    let prefsChanged = false;
    const newPrefs = { ...devicePrefsRef.current };

    if (nextGlobal.theme && JSON.stringify(nextGlobal.theme) !== JSON.stringify(currentMerged.theme)) {
      newPrefs.theme = nextGlobal.theme;
      prefsChanged = true;
    }
    
    if (nextGlobal.blur !== undefined && nextGlobal.blur !== currentMerged.blur) {
      newPrefs.blur = nextGlobal.blur;
      if (nextGlobal.blur === false) newPrefs.liquidGlass = false;
      prefsChanged = true;
    }

    if (nextGlobal.liquidGlass !== undefined && nextGlobal.liquidGlass !== currentMerged.liquidGlass) {
      const effectiveBlur = nextGlobal.blur !== undefined ? nextGlobal.blur : currentMerged.blur;
      newPrefs.liquidGlass = effectiveBlur ? nextGlobal.liquidGlass : false;
      prefsChanged = true;
    }

    if (nextGlobal.navigationStyle && nextGlobal.navigationStyle !== currentMerged.navigationStyle) {
      newPrefs.navigationStyle = nextGlobal.navigationStyle;
      prefsChanged = true;
    }

    if (nextGlobal.navigationLabels !== undefined && nextGlobal.navigationLabels !== currentMerged.navigationLabels) {
      newPrefs.navigationLabels = nextGlobal.navigationLabels;
      prefsChanged = true;
    }

    if (nextGlobal.navigationAnimations !== undefined && nextGlobal.navigationAnimations !== currentMerged.navigationAnimations) {
      newPrefs.navigationAnimations = nextGlobal.navigationAnimations;
      prefsChanged = true;
    }

    if (nextGlobal.autoSelectLessonDay !== undefined && nextGlobal.autoSelectLessonDay !== currentMerged.autoSelectLessonDay) {
      newPrefs.autoSelectLessonDay = nextGlobal.autoSelectLessonDay;
      prefsChanged = true;
    }

    if (nextGlobal.hapticsEnabled !== undefined && nextGlobal.hapticsEnabled !== currentMerged.hapticsEnabled) {
      newPrefs.hapticsEnabled = nextGlobal.hapticsEnabled;
      prefsChanged = true;
    }

    if (nextGlobal.currentScheduleId !== undefined && nextGlobal.currentScheduleId !== currentMerged.currentScheduleId) {
      newPrefs.currentScheduleId = nextGlobal.currentScheduleId;
      prefsChanged = true;
    }
    if (nextGlobal.language && nextGlobal.language !== currentMerged.language) {
      newPrefs.language = nextGlobal.language;
      prefsChanged = true;
    }

    if (prefsChanged) {
      syncDevicePrefsUpdate(newPrefs);
    }

    if (!prefsChanged && isSameGlobalDraft(currentMerged, nextGlobal)) {
      return;
    }

    setDataDraft((prev) => {
      if (!prev) return prev;
      const cloudNavigationStyle = nextGlobal.navigationStyle !== undefined
        ? resolveCloudNavigationStyle(nextGlobal.navigationStyle, prev.global?.navigationStyle)
        : prev.global?.navigationStyle;
      const nextData = {
        ...prev,
        global: {
          ...prev.global,
          ...nextGlobal,
          ...(cloudNavigationStyle !== undefined ? { navigationStyle: cloudNavigationStyle } : null),
        },
      };
      return nextData;
    });
  }, [setDataDraft, syncDevicePrefsUpdate]);

  const setSignedOutPreferences = useCallback(({ language, theme }) => {
    if (guest || user) return;
    syncDevicePrefsUpdate({
      ...devicePrefsRef.current,
      ...(language && { language }),
      ...(theme && { signedOutTheme: theme }),
    });
  }, [guest, user, syncDevicePrefsUpdate]);

  const addSchedule = useCallback((scheduleObj, { persistLocally = false, select = false } = {}) => {
    if (!dataRef.current) throw new Error('schedule_not_ready');
    setDataDraft((prev) => {
      if (!prev) return prev;
      if ((prev.schedules || []).some((item) => item.id === scheduleObj.id)) return prev;
      const ownedSchedule = guest
        ? markScheduleAsDeviceLocal(scheduleObj)
        : markScheduleAsAccountOwned(scheduleObj);
      const newSchedule = {
        ...ownedSchedule,
        version: 0,
        baseVersion: 0,
        lastModified: nextLogicalTimestamp(ownedSchedule),
        lastSynced: 0
      };
      const nextData = { ...prev, schedules: [...(prev.schedules || []), newSchedule] };
      return nextData;
    });
    if (select) setGlobalDraft(previous => ({ ...previous, currentScheduleId: scheduleObj.id }));
    if (persistLocally) return Promise.all([
      saveLocalScheduleIfChanged(dataRef.current, guest ? null : user?.uid || null),
      ...(select ? [saveDevicePrefs(devicePrefsRef.current, { throwOnError: true })] : []),
    ]);
  }, [guest, user?.uid, setDataDraft, setGlobalDraft, saveLocalScheduleIfChanged]);

  const removeSchedule = useCallback(async (scheduleId) => {
    const prev = dataRef.current;
    if (!prev) return;

    const now = Date.now();
    let fallbackId = null;

    const nextSchedules = prev.schedules.map(s => {
      if (s.id === scheduleId) {
        const deletedAt = nextLogicalTimestamp(s, now);
        return {
          ...s,
          isDeleted: true,
          deletedAt,
          lastModified: deletedAt,
        };
      }
      return s;
    });

    const activeNext = nextSchedules.filter(s => !s.isDeleted);
    let nextGlobal = { ...prev.global };
    const currentId = devicePrefsRef.current.currentScheduleId || prev.global?.currentScheduleId;

    if (currentId === scheduleId) {
      if (activeNext.length > 0) {
        const sorted = [...activeNext].sort((a, b) => (b.lastModified || 0) - (a.lastModified || 0));
        fallbackId = sorted[0].id;
      }
      nextGlobal.currentScheduleId = fallbackId;
      nextGlobal.lastModified = nextLogicalTimestamp(prev.global, now);
    }

    if (currentId === scheduleId) {
      syncDevicePrefsUpdate({ ...devicePrefsRef.current, currentScheduleId: fallbackId });
    }

    const rawNextData = {
      ...prev,
      global: nextGlobal,
      schedules: nextSchedules,
    };
    const nextData = guest ? pruneExpiredGuestTombstones(rawNextData, now) : rawNextData;
    await setDataDraft(nextData, { persistLocally: true });
  }, [guest, setDataDraft, syncDevicePrefsUpdate]);

  const restoreSchedule = useCallback((scheduleId) => setDataDraft((previous) => {
    if (!previous) return previous;
    return {
      ...previous,
      schedules: (previous.schedules || []).map((item) => {
        if (item.id !== scheduleId || !item.isDeleted || !Array.isArray(item.schedule)) return item;
        const { deletedAt: _deletedAt, ...schedule } = item;
        const name = getScheduleCopyName(item, previous.schedules || [], lang, { keepOriginalName: true });
        if (name !== getScheduleDisplayName(item, lang)) {
          schedule.name = name;
          delete schedule.nameKey;
        }
        return { ...schedule, isDeleted: false, lastModified: nextLogicalTimestamp(item) };
      }),
    };
  }, { persistLocally: true }), [setDataDraft, lang]);

  const saveCloudDraft = useCallback(async (userId, sessionGeneration, force) => {
    if (!isDirtyRef.current && force !== true) return true;

    const prev = dataRef.current;
    const isGlobalDirty = isSyncEntityDirty(prev.global);
    const dirtySchedules = (prev.schedules || []).filter(isSyncEntityDirty);

    if (!isGlobalDirty && dirtySchedules.length === 0) {
      updateIsDirty(false);
      return true;
    }

    try {
      setIsSaving(true);
      isSavingRef.current = true;
      setIsCloudSaving(true);
      isCloudSavingRef.current = true;

      const dataToSave = {
        ...(isGlobalDirty ? {
          global: {
            ...prev.global,
            language: prev.global?.language || lang || 'en',
          },
        } : {}),
        ...(dirtySchedules.length > 0 ? { schedules: dirtySchedules } : {}),
      };

      logSyncDiagnostic('cloud-save-start', {
        userId,
        projectId: app?.options?.projectId || null,
        globalDirty: isGlobalDirty,
        dirtyScheduleIds: dirtySchedules.map((schedule) => schedule.id),
      });

      // Make the exact outgoing draft durable before attempting the network.
      // If local storage is unavailable, still try the cloud so there remains
      // at least one durable copy.
      try {
        await saveLocalScheduleIfChanged(prev, userId);
      } catch (localError) {
        if (!isCurrentSession(sessionGeneration)) return false;
        setError(localError?.message || 'Unable to save local data');
      }
      if (!isCurrentSession(sessionGeneration)) return false;
      await saveScheduleRecoverySnapshot(prev, userId, 'before-cloud-save').catch(() => {});
      if (!isCurrentSession(sessionGeneration)) return false;

      const committed = await saveSchedule(userId, dataToSave, true);
      if (!isCurrentSession(sessionGeneration)) return false;
      logSyncDiagnostic('cloud-save-committed', summarizeSyncData(committed));
      const currentData = dataRef.current;
      if (!currentData) return false;
      const committedData = applyCommittedSync(currentData, prev, committed);
      dataRef.current = committedData;
      setData(committedData);
      updateIsDirty(hasDirtyScheduleData(committedData));
      setCloudSyncState('synced');

      let localBackupSaved = true;
      try {
        await saveLocalScheduleIfChanged(committedData, userId);
      } catch (localError) {
        if (!isCurrentSession(sessionGeneration)) return false;
        localBackupSaved = false;
        // The cloud commit is already durable; retain the dirty/error signal so
        // the local journal can be repaired on the next state change.
        setError(localError?.message || 'Cloud saved, local backup failed');
      }
      if (!isCurrentSession(sessionGeneration)) return false;
      if (localBackupSaved) setError(null);
      return true;

    } catch (e) {
      if (!isCurrentSession(sessionGeneration)) return false;
      logSyncDiagnostic('cloud-save-error', {
        code: e?.code || null,
        message: e?.message || 'Error saving',
      });
      const isExpectedConflict = e?.code === 'sync/conflict';
      // A version conflict is a normal synchronization state handled by the
      // conflict sheet. Treating it as a fatal application error leaves the
      // main layout blocked even after the user's choice was saved.
      if (!isExpectedConflict) {
        setError(e?.code === 'sync/attachment-unavailable'
          ? t('attachments.errors.sync_unavailable', lang)
          : e?.message || "Error saving");
        if (isNonRetryableCloudPayloadError(e)) {
          blockedPayloadFingerprintRef.current = getScheduleDataFingerprint(prev);
        }
      }
      updateIsDirty(true);

      // Preserve acknowledgements from writes that succeeded before a separate batch failed.
      if (e?.committed) {
        const currentData = dataRef.current;
        if (!currentData) return false;
        const partiallyCommittedData = applyCommittedSync(
          currentData,
          prev,
          e.committed,
        );
        dataRef.current = partiallyCommittedData;
        setData(partiallyCommittedData);
        updateIsDirty(hasDirtyScheduleData(partiallyCommittedData));
        await saveLocalScheduleIfChanged(partiallyCommittedData, userId).catch(() => {});
        if (!isCurrentSession(sessionGeneration)) return false;
      }

      if (isExpectedConflict) {
        try {
          const cloudData = await getScheduleFromServer(userId) || {
            global: {
              _cloudMissing: true,
              version: 0,
              baseVersion: 0,
              lastModified: 0,
              lastSynced: 0,
            },
            schedules: [],
          };
          if (!isCurrentSession(sessionGeneration)) return false;
          const currentLocal = dataRef.current;
          if (!currentLocal) return false;
          const resolution = resolveSyncConflict(currentLocal, cloudData);
          await saveScheduleRecoverySnapshot(
            currentLocal,
            userId,
            'transaction-conflict',
          ).catch(() => {});
          if (!isCurrentSession(sessionGeneration)) return false;
          if (hasScheduleDataChanged(currentLocal, dataRef.current)) {
            deferCloudRefresh();
            return false;
          }
          if (hasScheduleDataChanged(currentLocal, resolution.mergedData)) {
            dataRef.current = resolution.mergedData;
            setData(resolution.mergedData);
            await saveLocalScheduleIfChanged(resolution.mergedData, userId);
            if (!isCurrentSession(sessionGeneration)) return false;
          }
          conflictQueueRef.current = resolution.conflicts;
          setConflictQueue(resolution.conflicts);
          updateIsDirty(
            resolution.needsPushToCloud || hasDirtyScheduleData(dataRef.current),
          );
          setError(null);
        } catch (conflictRefreshError) {
          if (!isCurrentSession(sessionGeneration)) return false;
          setError(conflictRefreshError?.message || e?.message || 'Synchronization conflict');
        }
      }
      return false;
    } finally {
      if (isCurrentSession(sessionGeneration)) {
        setIsSaving(false);
        isSavingRef.current = false;
        setIsCloudSaving(false);
        isCloudSavingRef.current = false;
        // A listener can echo our own transaction before its promise resolves.
        // Re-read only if that complete snapshot differs or a refresh was requested.
        const snapshot = snapshotDuringSaveRef.current;
        snapshotDuringSaveRef.current = null;
        const current = dataRef.current;
        const needsRefresh = snapshot && hasScheduleDataChanged(
          { global: current?.global, schedules: current?.schedules },
          snapshot.data,
        );
        if (deferredCloudRefreshRef.current || needsRefresh) {
          deferredCloudRefreshRef.current = false;
          setDeferredCloudRefreshSeq((sequence) => sequence + 1);
        } else if (snapshot && prevOnlineRef.current && !isDirtyRef.current && lastLocalSaveRef.current?.data === current) {
          lastServerSnapshotRef.current = { userId, receivedAt: snapshot.receivedAt };
          updateDeviceSyncTimeAndCleanUp(userId);
        }
      }
    }
  }, [isCurrentSession, updateIsDirty, lang, saveLocalScheduleIfChanged, deferCloudRefresh]);

  const saveNow = useCallback(async (force = false) => {
    const sessionGeneration = sessionGenerationRef.current;
    if (!isCurrentSession(sessionGeneration) || guest || !userId || loadedScopeKey !== userId || !dataRef.current) return false;
    if (isSavingRef.current || resetInProgressRef.current || conflictQueueRef.current.length > 0) return false;

    const saving = saveCloudDraft(userId, sessionGeneration, force);
    if (!isCloudSavingRef.current) return saving;
    cloudSaveInFlightRef.current = saving;
    try {
      return await saving;
    } finally {
      if (cloudSaveInFlightRef.current === saving) cloudSaveInFlightRef.current = null;
    }
  }, [guest, userId, loadedScopeKey, isCurrentSession, saveCloudDraft]);

  // Keep debounce, the maximum wait and retries in one owner so UI timers or
  // ongoing edits cannot restart backoff or postpone a save indefinitely.
  useEffect(() => {
    if (!cloudSubscriptionUserId || !data || !isDirty) {
      setPendingImmediateSave(false);
      autoSavePendingSinceRef.current = null;
      autoSaveRetryAtRef.current = 0;
      autoSaveFailureCountRef.current = 0;
      blockedPayloadFingerprintRef.current = null;
      return undefined;
    }
    if (!isOnline || isCloudSaving || conflictQueue.length > 0) return undefined;
    if (blockedPayloadFingerprintRef.current && blockedPayloadFingerprintRef.current === getScheduleDataFingerprint(data)) {
      return undefined;
    }
    blockedPayloadFingerprintRef.current = null;

    const now = Date.now();
    if (autoSavePendingSinceRef.current === null) autoSavePendingSinceRef.current = now;
    const remainingWait = Math.max(0, 60000 - (now - autoSavePendingSinceRef.current));
    const delay = autoSaveFailureCountRef.current > 0
      ? Math.max(0, autoSaveRetryAtRef.current - now)
      : pendingImmediateSave ? 0 : Math.min(2500, remainingWait);

    const sessionGeneration = sessionGenerationRef.current;
    const timeoutId = setTimeout(async () => {
      if (
        !isCurrentSession(sessionGeneration) ||
        !isDirtyRef.current ||
        isSavingRef.current ||
        isCloudSavingRef.current ||
        conflictQueueRef.current.length > 0
      ) {
        return;
      }

      setPendingImmediateSave(false);
      autoSavePendingSinceRef.current = Date.now();
      const saved = await saveNow();
      if (!isCurrentSession(sessionGeneration)) return;
      if (saved === true) {
        autoSaveFailureCountRef.current = 0;
        autoSaveRetryAtRef.current = 0;
      } else {
        autoSaveFailureCountRef.current = Math.min(
          autoSaveFailureCountRef.current + 1,
          5,
        );
        autoSaveRetryAtRef.current = Date.now() + Math.min(
          30000,
          5000 * (2 ** (autoSaveFailureCountRef.current - 1)),
        );
      }
    }, delay);

    return () => clearTimeout(timeoutId);
  }, [
    cloudSubscriptionUserId,
    pendingImmediateSave,
    data,
    isDirty,
    isOnline,
    isCloudSaving,
    conflictQueue.length,
    saveNow,
    isCurrentSession,
  ]);

  const safeLogout = useCallback(async () => {
    const sessionGeneration = sessionGenerationRef.current;
    if (!isCurrentSession(sessionGeneration)) return false;

    if (guest && loadedScopeKey === 'guest' && dataRef.current) {
      try {
        await saveLocalScheduleIfChanged(dataRef.current, null);
      } catch (localError) {
        if (isCurrentSession(sessionGeneration)) {
          setError(localError?.message || 'Logout cancelled because local data is not durable.');
        }
        return false;
      }
    } else if (!guest && userId) {
      const activeSave = cloudSaveInFlightRef.current;
      if (activeSave && await waitForLogoutSave(activeSave) === null) return false;
      if (!isCurrentSession(sessionGeneration) || resetInProgressRef.current) return false;

      if (loadedScopeKey === userId && isDirtyRef.current && dataRef.current) {
        let localDurable = false;
        try {
          await saveLocalScheduleIfChanged(dataRef.current, userId);
          localDurable = true;
        } catch (localError) {
          if (!isCurrentSession(sessionGeneration)) return false;
          setError(localError?.message || 'Unable to preserve data before logout');
        }
        if (!isCurrentSession(sessionGeneration) || resetInProgressRef.current) return false;

        const saving = cloudSaveInFlightRef.current || (prevOnlineRef.current ? saveNow(true) : null);
        const cloudDurable = saving ? await waitForLogoutSave(saving) : false;
        if (!isCurrentSession(sessionGeneration) || cloudDurable === null) return false;

        if (!localDurable && cloudDurable !== true) {
          setError('Logout cancelled because unsaved data could not be preserved.');
          return false;
        }
      }
    }

    if (!isCurrentSession(sessionGeneration) || isSavingRef.current || resetInProgressRef.current) return false;
    if (!guest && userId && prevOnlineRef.current) return signOutCurrentDevice(userId);
    await signOut(auth);
    return true;
  }, [guest, userId, loadedScopeKey, isCurrentSession, saveNow, saveLocalScheduleIfChanged]);

  const reloadAllSchedules = useCallback(async () => {
    const sessionGeneration = sessionGenerationRef.current;
    if (!isCurrentSession(sessionGeneration) || guest || !userId || isLoading || loadedScopeKey !== userId) return;
    if (isCloudSavingRef.current || resetInProgressRef.current || conflictQueueRef.current.length > 0) {
      deferredCloudRefreshRef.current = true;
      return;
    }
    if (reloadInFlightRef.current) return reloadInFlightRef.current;

    const run = (async () => {
      let snapshotGeneration = cloudSnapshotGenerationRef.current;
      setCloudSyncState('syncing');
      try {
        const fetchedData = await getScheduleFromServer(userId);
        if (!isCurrentSession(sessionGeneration)) return;
        // A newer realtime snapshot already updated local state while this refresh was in flight.
        if (cloudSnapshotGenerationRef.current !== snapshotGeneration) return;
        if (isCloudSavingRef.current || resetInProgressRef.current || conflictQueueRef.current.length > 0) {
          deferredCloudRefreshRef.current = true;
          return;
        }
        if (fetchedData) {
          const currentLocal = dataRef.current || await getLocalSchedule(userId);
          if (!isCurrentSession(sessionGeneration) || cloudSnapshotGenerationRef.current !== snapshotGeneration) return;
          const { mergedData, needsPushToCloud, conflicts } = resolveSyncConflict(currentLocal, fetchedData);
          if (conflicts.length > 0) {
            await saveScheduleRecoverySnapshot(
              currentLocal,
              userId,
              'manual-refresh-conflict',
            ).catch(() => {});
            if (!isCurrentSession(sessionGeneration)) return;
            if (
              isCloudSavingRef.current
              || resetInProgressRef.current
              || conflictQueueRef.current.length > 0
              || cloudSnapshotGenerationRef.current !== snapshotGeneration
              || hasScheduleDataChanged(currentLocal, dataRef.current)
            ) {
              deferCloudRefresh();
              return;
            }
            conflictQueueRef.current = conflicts;
            setConflictQueue(conflicts);
          } else {
            const mergedChanged = hasScheduleDataChanged(currentLocal, mergedData);
            if (mergedChanged) {
              await saveScheduleRecoverySnapshot(
                currentLocal,
                userId,
                'before-manual-cloud-merge',
              ).catch(() => {});
              if (!isCurrentSession(sessionGeneration)) return;
              if (
                isCloudSavingRef.current
                || resetInProgressRef.current
                || conflictQueueRef.current.length > 0
                || cloudSnapshotGenerationRef.current !== snapshotGeneration
                || hasScheduleDataChanged(currentLocal, dataRef.current)
              ) {
                deferCloudRefresh();
                return;
              }
              setData(mergedData);
              dataRef.current = mergedData;
              snapshotGeneration = ++cloudSnapshotGenerationRef.current;
              await saveLocalScheduleIfChanged(mergedData, userId);
              if (!isCurrentSession(sessionGeneration) || cloudSnapshotGenerationRef.current !== snapshotGeneration) return;
            }
            updateIsDirty(needsPushToCloud || hasDirtyScheduleData(dataRef.current));
            if (needsPushToCloud) setPendingImmediateSave(true);
          }
        }
        setCloudSyncState('synced');
        setError(null);
      } catch (e) {
        if (!isCurrentSession(sessionGeneration) || cloudSnapshotGenerationRef.current !== snapshotGeneration) return;
        setCloudSyncState(prevOnlineRef.current ? 'syncing' : 'offline');
        setError(e?.message || "Error");
      }
    })();

    reloadInFlightRef.current = run;
    try {
      await run;
    } finally {
      if (reloadInFlightRef.current === run) reloadInFlightRef.current = null;
    }
  }, [guest, userId, isLoading, loadedScopeKey, isCurrentSession, updateIsDirty, saveLocalScheduleIfChanged, deferCloudRefresh]);

  useEffect(() => {
    if (deferredCloudRefreshSeq === 0 || guest || !user || conflictQueueRef.current.length > 0) {
      return;
    }
    reloadAllSchedules();
  }, [deferredCloudRefreshSeq, guest, user, reloadAllSchedules]);

  const refreshActiveLessonReminders = useCallback(() => {
    const activeSchedule = getActiveScheduleFromData(dataRef.current, devicePrefsRef.current);
    if (!activeSchedule) return;

    reconcileScheduleNotifications(activeSchedule, {
      lang: devicePrefsRef.current.language || dataRef.current?.global?.language || lang,
      notificationPreferences: dataRef.current?.global?.notificationPreferences,
    }).catch(() => {});
  }, [lang]);

  useEffect(() => {
    const sessionGeneration = sessionGenerationRef.current;
    const subscription = AppState.addEventListener("change", (nextAppState) => {
      if (!isCurrentSession(sessionGeneration)) return;
      if (nextAppState === "background" || nextAppState === "inactive") {
        lastBackgroundedAtRef.current = Date.now();
        if (dataRef.current) {
          saveLocalScheduleIfChanged(dataRef.current, guest ? null : user?.uid || null).catch(localError => {
            if (!isCurrentSession(sessionGeneration)) return;
            setError(localError?.message || 'Unable to save local data');
          });
        }
        if (isDirtyRef.current && isOnline && conflictQueueRef.current.length === 0) {
          saveNow();
        }
      } else if (nextAppState === "active") {
        refreshActiveLessonReminders();
        if (Platform.OS === 'ios' && user && !guest && isOnline) syncWidgetPushSubscription();
        // iOS may suspend Firestore listeners while the app is backgrounded.
        // Reconcile on resume if the listener hasn't just confirmed server data.
        const lastServerSnapshot = lastServerSnapshotRef.current;
        const snapshotAge = lastServerSnapshot ? Date.now() - lastServerSnapshot.receivedAt : Infinity;
        const hasFreshServerSnapshot = lastServerSnapshot !== null
          && lastServerSnapshot.userId === user?.uid
          && lastServerSnapshot.receivedAt >= lastBackgroundedAtRef.current
          && snapshotAge >= 0 && snapshotAge < FOREGROUND_SNAPSHOT_FRESHNESS_MS;
        if (
          user &&
          !guest &&
          isOnline &&
          !hasFreshServerSnapshot &&
          !isCloudSavingRef.current &&
          conflictQueueRef.current.length === 0
        ) {
          reloadAllSchedules();
        }
      }
    });
    return () => subscription.remove();
  }, [isOnline, isCurrentSession, saveNow, refreshActiveLessonReminders, user, guest, reloadAllSchedules, saveLocalScheduleIfChanged]);

  const resetApplication = useCallback(async () => {
    if (resetInProgressRef.current) return false;
    const sessionGeneration = sessionGenerationRef.current;
    if (!isCurrentSession(sessionGeneration)) return false;

    resetInProgressRef.current = true;
    setIsLoading(true);
    let ownsSaveLock = false;
    try {
      // A reset must never race an autosave that was already in flight. Wait for
      // that write to release the shared save lock before constructing the
      // tombstones, otherwise the older save can resurrect data after the reset.
      let attempts = 0;
      while ((isSavingRef.current || isCloudSavingRef.current) && attempts < 50) {
        await new Promise(resolve => setTimeout(resolve, 200));
        if (!isCurrentSession(sessionGeneration)) return false;
        attempts++;
      }
      if (isSavingRef.current || isCloudSavingRef.current) {
        const resetBusyError = new Error('Unable to reset while synchronization is still saving.');
        resetBusyError.code = 'sync/reset-save-timeout';
        throw resetBusyError;
      }

      // Claim the same lock as saveNow before changing data. Firestore emits
      // snapshots for each document committed during the reset; without this
      // synchronous guard the initiating device can mistake its own partial
      // snapshot for a concurrent edit and open a false conflict screen.
      ownsSaveLock = true;
      setIsSaving(true);
      isSavingRef.current = true;
      setIsCloudSaving(true);
      isCloudSavingRef.current = true;
      cloudSnapshotGenerationRef.current += 1;
      setCloudSyncState(user ? 'syncing' : 'synced');
      setPendingImmediateSave(false);
      conflictQueueRef.current = [];
      setConflictQueue([]);
      setError(null);

      const currentGlobal = dataRef.current?.global || createDefaultData().global;
      const currentSchedules = dataRef.current?.schedules || [];
      
      const now = Date.now();
      const newSchedules = currentSchedules.map(s => {
        const deletedAt = nextLogicalTimestamp(s, now);
        return {
          ...s,
          isDeleted: true,
          deletedAt,
          lastModified: deletedAt,
        };
      });

      const newData = {
        global: {
          ...currentGlobal,
          lastModified: nextLogicalTimestamp(currentGlobal, now),
          currentScheduleId: null,
        },
        schedules: newSchedules
      };

      const retainedPrefs = {
        theme: devicePrefsRef.current.theme,
        blur: devicePrefsRef.current.blur,
        liquidGlass: devicePrefsRef.current.liquidGlass,
        language: devicePrefsRef.current.language,
        navigationStyle: devicePrefsRef.current.navigationStyle,
        navigationLabels: devicePrefsRef.current.navigationLabels,
        navigationAnimations: devicePrefsRef.current.navigationAnimations,
        hapticsEnabled: devicePrefsRef.current.hapticsEnabled,
        autoSelectLessonDay: devicePrefsRef.current.autoSelectLessonDay,
        scheduleView: devicePrefsRef.current.scheduleView,
        sidebarPreference: devicePrefsRef.current.sidebarPreference,
      };
      syncDevicePrefsUpdate(retainedPrefs);

      setData(newData);
      dataRef.current = newData;
      updateIsDirty(!!user);

      if (user) {
        await saveScheduleRecoverySnapshot(
          { global: currentGlobal, schedules: currentSchedules },
          user.uid,
          'before-reset',
        );
        if (!isCurrentSession(sessionGeneration)) return false;
        // Persist the reset draft locally before touching the cloud. If the
        // network disappears mid-reset, both the pre-reset recovery copy and
        // the pending reset intent remain recoverable on this device.
        await saveLocalScheduleIfChanged(newData, user.uid);
        if (!isCurrentSession(sessionGeneration)) return false;
        const authoritativeResetData = await resetUserSchedules(user.uid);
        if (!isCurrentSession(sessionGeneration)) return false;
        const committedData = authoritativeResetData || {
          global: {
            ...currentGlobal,
            currentScheduleId: null,
          },
          schedules: [],
        };
        dataRef.current = committedData;
        setData(committedData);
        await saveLocalScheduleIfChanged(committedData, user.uid);
      } else {
        await saveLocalScheduleIfChanged(newData, null);
      }
      if (!isCurrentSession(sessionGeneration)) return false;

      // A completed reset supersedes any conflict that was visible before the
      // destructive confirmation. Clear both the ref and React state so this
      // device follows the other devices directly to first-schedule onboarding.
      conflictQueueRef.current = [];
      setConflictQueue([]);
      updateIsDirty(false);
      setCloudSyncState('synced');
      setError(null);
      return true;
    } catch (e) {
      if (!isCurrentSession(sessionGeneration)) return false;
      updateIsDirty(hasDirtyScheduleData(dataRef.current));
      setError(e?.message || "Error");
      setCloudSyncState(prevOnlineRef.current ? 'syncing' : 'offline');
      return false;
    } finally {
      if (isCurrentSession(sessionGeneration)) {
        if (ownsSaveLock) {
          setIsSaving(false);
          isSavingRef.current = false;
          setIsCloudSaving(false);
          isCloudSavingRef.current = false;
        }
        resetInProgressRef.current = false;
        setIsLoading(false);
        if (deferredCloudRefreshRef.current) {
          deferredCloudRefreshRef.current = false;
          setDeferredCloudRefreshSeq((sequence) => sequence + 1);
        }
      }
    }
  }, [user, isCurrentSession, updateIsDirty, syncDevicePrefsUpdate, saveLocalScheduleIfChanged]);

  const deleteGuestSchedules = useCallback(async () => {
    setIsLoading(true);
    try {
      await clearLocalSchedule(null, { throwOnError: true });
    } finally {
      setIsLoading(false);
    }
  }, []);

  const handleResolveConflict = useCallback(async (conflictId, action) => {
    const currentQueue = conflictQueueRef.current;
    const conflictIndex = currentQueue.findIndex(c => c.id === conflictId);
    if (conflictIndex === -1) return false;

    const currentConflict = currentQueue[conflictIndex];
    const prev = dataRef.current;
    if (!prev) return false;
    await saveScheduleRecoverySnapshot(
      prev,
      user?.uid || null,
      `before-conflict-choice:${action}`,
    ).catch(() => {});
    const latestData = dataRef.current;
    if (!latestData) return false;
    const latestLocal = currentConflict.kind === 'global'
      ? latestData.global
      : latestData.schedules.find(schedule => schedule.id === conflictId);
    const updatedData = resolveConflictChoice(
      latestData,
      { ...currentConflict, local: latestLocal || currentConflict.local },
      action,
      generateId,
      Date.now(),
      lang,
    );

    setData(updatedData);
    dataRef.current = updatedData;
    let resolutionDurable = true;
    try {
      await saveLocalScheduleIfChanged(updatedData, user?.uid || null);
    } catch (localError) {
      resolutionDurable = false;
      setError(localError?.message || 'Unable to preserve conflict resolution');
    }
    if (!resolutionDurable) return false;

    const filteredQ = currentQueue.filter(c => c.id !== conflictId);
    conflictQueueRef.current = filteredQ;
    setConflictQueue(filteredQ);

    if (filteredQ.length === 0) {
      if (!guest) {
        updateIsDirty(hasDirtyScheduleData(dataRef.current));
        // Re-read the server before any push: more changes may have arrived
        // while the conflict screen was open.
        setTimeout(() => reloadAllSchedules(), 0);
      }
    }
    if (resolutionDurable) setError(null);
    return resolutionDurable;
  }, [guest, updateIsDirty, user, saveLocalScheduleIfChanged, reloadAllSchedules, lang]);

  const themeMode = mergedGlobal.theme?.[0] || 'light';
  const savedAccent = mergedGlobal.theme?.[1] || 'blue';
  const activeAccent = accentPreview === null ? savedAccent : accentPreview;
  const themeBlur = mergedGlobal.blur ?? true;

  const themeValue = useMemo(() => ({
    theme: [themeMode, activeAccent],
    savedAccent,
    accentPreview,
    blur: themeBlur,
    lang,
  }), [themeMode, activeAccent, savedAccent, accentPreview, themeBlur, lang]);

  const dataValue = useMemo(() => ({
    user,
    guest,
    schedule,
    // Preview colors reach renderers without entering the data or device preferences used for writes.
    global: accentPreview === null ? mergedGlobal : {
      ...mergedGlobal,
      theme: [mergedGlobal.theme[0], accentPreview],
    },
    savedAccent,
    accentPreview,
    schedules: activeSchedules,
    deletedSchedules,
    widgetScheduleId,
    isLoading,
    isDevicePrefsReady,
    error,
    lang,
    isLangLoading,
  }), [user, guest, schedule, mergedGlobal, savedAccent, accentPreview, activeSchedules, deletedSchedules, widgetScheduleId, isLoading, isDevicePrefsReady, error, lang, isLangLoading]);

  const actionsValue = useMemo(() => ({
    selectWidgetSchedule,
    setData: setDataDraft,
    setScheduleDraft,
    setGlobalDraft,
    setAccentPreview,
    setSignedOutPreferences,
    addSchedule,
    removeSchedule,
    restoreSchedule,
    saveNow,
    safeLogout,
    reloadAllSchedules,
    retryInitialization,
    resetApplication,
    deleteGuestSchedules,
  }), [
    selectWidgetSchedule,
    setDataDraft,
    setScheduleDraft,
    setGlobalDraft,
    setSignedOutPreferences,
    addSchedule,
    removeSchedule,
    restoreSchedule,
    saveNow,
    safeLogout,
    reloadAllSchedules,
    retryInitialization,
    resetApplication,
    deleteGuestSchedules,
  ]);

  const syncValue = useMemo(() => ({
    isDirty,
    isSaving,
    isCloudSaving,
    isOnline,
    conflictQueue,
    handleResolveConflict,
    cloudSyncState,
  }), [isDirty, isSaving, isCloudSaving, isOnline, conflictQueue, handleResolveConflict, cloudSyncState]);

  const layoutValue = useMemo(() => ({
    tabBarHeight,
    setTabBarHeight,
    preferredScheduleView: ['day', 'cycle'].includes(devicePrefs.scheduleView) ? devicePrefs.scheduleView : 'week',
    setPreferredScheduleView,
    sidebarPreference: devicePrefs.sidebarPreference || 'auto',
    setSidebarPreference,
  }), [tabBarHeight, setTabBarHeight, devicePrefs.scheduleView, setPreferredScheduleView,
    devicePrefs.sidebarPreference, setSidebarPreference]);

  const value = useMemo(() => ({
    ...dataValue,
    ...actionsValue,
    ...syncValue,
    ...layoutValue,
  }), [dataValue, actionsValue, syncValue, layoutValue]);

  return (
    <ScheduleThemeContext.Provider value={themeValue}>
      <ScheduleDataContext.Provider value={dataValue}>
        <ScheduleActionsContext.Provider value={actionsValue}>
          <ScheduleSyncContext.Provider value={syncValue}>
            <ScheduleLayoutContext.Provider value={layoutValue}>
              <ScheduleContext.Provider value={value}>
                {children}
              </ScheduleContext.Provider>
            </ScheduleLayoutContext.Provider>
          </ScheduleSyncContext.Provider>
        </ScheduleActionsContext.Provider>
      </ScheduleDataContext.Provider>
    </ScheduleThemeContext.Provider>
  );
};

const useRequiredScheduleContext = (context, hookName) => {
  const ctx = useContext(context);
  if (!ctx) throw new Error(`${hookName} must be used within ScheduleProvider`);
  return ctx;
};

export const useSchedule = () => useRequiredScheduleContext(ScheduleContext, "useSchedule");
export const useScheduleData = () => useRequiredScheduleContext(ScheduleDataContext, "useScheduleData");
export const useOptionalScheduleData = () => useContext(ScheduleDataContext);
export const useScheduleTheme = () => useRequiredScheduleContext(ScheduleThemeContext, "useScheduleTheme");
export const useScheduleActions = () => useRequiredScheduleContext(ScheduleActionsContext, "useScheduleActions");
export const useScheduleSync = () => useRequiredScheduleContext(ScheduleSyncContext, "useScheduleSync");
export const useScheduleLayout = () => useRequiredScheduleContext(ScheduleLayoutContext, "useScheduleLayout");
