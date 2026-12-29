import { orbitEnabled } from '../config/storeEdition.cjs';
import React, { createContext, useContext, useEffect, useLayoutEffect, useState, useMemo, useCallback, useRef } from "react";
import { AppState, useColorScheme, Platform } from "react-native";
import { useCalendars } from "expo-localization";
import { signOut } from "firebase/auth";

import { TimeFormatContext } from "./TimeFormatContext";
import { getTimeFormat, resolve24Hour } from "../utils/timeFormat";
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
import { taskAssistantEnabled } from "../config/scheduleRecognition";
import createDefaultData from "../config/createDefaultData";
import { getNotificationSchedules } from "../utils/notificationPreferences";
import useAppLanguage from "../hooks/useAppLanguage";
import { useAccountAccess } from '../pages/Settings/AccountAccessContext';
import { isPremiumAccent, isStandardTheme, resolveSessionTheme } from '../config/themes';
import { signOutCurrentDevice, syncCurrentDeviceLanguage, syncScheduleSubscription } from "../utils/deviceService";
import {
  clearWidgetScheduleData,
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
import { recordLog } from '../utils/appLog';
import {
  resolveCloudNavigationStyle,
  resolveInitialDeviceNavigationStyle,
  resolveNavigationStyle,
} from '../navigation/navigationMetrics';
import { createScheduleCopy } from '../utils/scheduleCopy';
import { getLiveScheduleView, withLiveCache, withLiveOwnFields, withLiveTaskHistory } from '../utils/liveScheduleData';
import { canEditLiveClass } from '../../functions/src/livePermissions.cjs';
import { assignScheduleId } from '../utils/scheduleIdentity';
import { generateId } from "../utils/idGenerator";
import { getScheduleCopyName, getScheduleDisplayName } from "../utils/scheduleDisplay";
import { t } from "../utils/i18n";
import { normalizeScheduleTiming } from "../utils/scheduleTime";
import {
  getCloudSubscriptionUserId,
  isSyncEntityDirty,
  isUnpublishedDeletion,
  markScheduleDataDirty,
  nextLogicalTimestamp,
  resolveConflictChoice,
  resolveSyncConflict,
  retainUnpublishedDeletion,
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

const useSchedulePresentation = typeof __DEV__ !== 'undefined' && __DEV__
  ? require('./development/useContentPreview').default
  : values => values;

const logSyncDiagnostic = (event, details) => {
  if (event.endsWith('-error')) {
    const failure = {
      code: details?.code || null,
      message: details?.message || 'Unknown error',
    };
    recordLog(failure.code === 'sync/conflict' ? 'warn' : 'error', `Sync ${event}`, failure);
    return;
  }
  const { userId: _userId, schedules: _schedules, local: _local, ...summary } = details;
  recordLog('info', `Sync ${event}`, summary);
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

function LiveScheduleSubscription({ pointer, onUpdate }) {
  const { id, liveCode, includeTasks, sourceVersion, liveCache } = pointer;
  const loaded = liveCache?.sourceVersion >= sourceVersion;
  useEffect(() => {
    if (loaded) return;
    const { readLiveSchedule } = require('../services/liveScheduleService');
    let active = true;
    let retry;
    async function load() {
      try {
        const share = await readLiveSchedule(liveCode, includeTasks);
        if (active) onUpdate(id, liveCode, includeTasks, share);
      } catch (error) {
        if (!active) return;
        if (error.message === 'not_found') onUpdate(id, liveCode, includeTasks, null);
        else retry = setTimeout(load, 15000);
      }
    }
    load();
    return () => { active = false; clearTimeout(retry); };
  }, [id, liveCode, includeTasks, sourceVersion, loaded, onUpdate]);
  return null;
}

function cacheLiveSchedule(pointer, share) {
  if (pointer.liveCache?.sourceVersion > share.sourceVersion) return pointer;
  const version = share.sourceVersion < pointer.sourceVersion ? 0 : pointer.version;
  const liveCache = { ...assignScheduleId(share.scheduleData, pointer.id), sourceVersion: share.sourceVersion, version };
  return { ...pointer, liveCache: withLiveTaskHistory(pointer, liveCache) };
}

const mergeCommittedEntity = (current, saved, committed) => {
  if (!committed) return current;
  if (!hasScheduleDataChanged(current, saved)) {
    // The cloud never stores a subscription's cached owner data.
    return withLiveCache(committed, current);
  }
  // A restored draft still has no server version to advance.
  if (isUnpublishedDeletion(committed)) return current;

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

const applyCommittedSync = (currentData, savedData, committed, { fullSnapshot = false } = {}) => {
  if (!currentData || !committed) return currentData;
  const savedSchedules = new Map(
    (savedData.schedules || []).map((schedule) => [schedule.id, schedule]),
  );
  const committedSchedules = new Map(
    (committed.schedules || []).map((schedule) => [schedule.id, schedule]),
  );
  const mergeSchedule = (schedule) => {
    const acknowledged = committedSchedules.get(schedule.id);
    return acknowledged ? mergeCommittedEntity(schedule, savedSchedules.get(schedule.id), acknowledged) : schedule;
  };
  let schedules;
  if (fullSnapshot) {
    // A reset returns every surviving document. Overlay only changes since it began.
    for (const item of currentData.schedules || []) {
      if (item !== savedSchedules.get(item.id)) committedSchedules.set(item.id, mergeSchedule(item));
    }
    schedules = Array.from(committedSchedules.values());
  } else {
    schedules = (currentData.schedules || []).map(mergeSchedule);
  }

  return {
    ...currentData,
    global: committed.global
      ? mergeCommittedEntity(currentData.global, savedData.global, committed.global)
      : currentData.global,
    schedules,
  };
};

// Light or dark picked before sign-in starts a brand-new guest or account; existing data keeps its theme.
const createSessionDefaultData = (signedOutTheme) => {
  const defaultData = createDefaultData();
  const mode = signedOutTheme?.[0];
  if (mode !== 'light' && mode !== 'dark') return defaultData;
  return { ...defaultData, global: { ...defaultData.global, theme: [mode, defaultData.global.theme[1]] } };
};

export const ScheduleProvider = ({ children, guest = false, user = null, isOnline }) => {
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

  const [calendar] = useCalendars();
  const is24Hour = useMemo(() => resolve24Hour(devicePrefs.is24Hour, calendar?.uses24hourClock),
    [devicePrefs.is24Hour, calendar]);
  const setIs24Hour = useCallback((is24Hour) => {
    syncDevicePrefsUpdate({ ...devicePrefsRef.current, is24Hour });
  }, [syncDevicePrefsUpdate]);

  const setPreferredScheduleView = useCallback((view) => {
    syncDevicePrefsUpdate({ ...devicePrefsRef.current, scheduleView: view });
  }, [syncDevicePrefsUpdate]);
  const setWeekZoom = useCallback((weekZoom) => {
    syncDevicePrefsUpdate({ ...devicePrefsRef.current, weekZoom });
  }, [syncDevicePrefsUpdate]);
  const setSidebarPreference = useCallback((sidebarPreference) => {
    syncDevicePrefsUpdate({ ...devicePrefsRef.current, sidebarPreference });
  }, [syncDevicePrefsUpdate]);
  const setSnowEnabled = useCallback((snowEnabled) => {
    syncDevicePrefsUpdate({ ...devicePrefsRef.current, snowEnabled });
  }, [syncDevicePrefsUpdate]);
  const setOrbitAnimations = useCallback((orbitAnimations) => {
    syncDevicePrefsUpdate({ ...devicePrefsRef.current, orbitAnimations });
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
  const resetSourceRef = useRef(null);

  const [conflictQueue, setConflictQueue] = useState([]);
  const resolvingConflictRef = useRef(null);
  const { isPremium } = useAccountAccess();
  const prevOnlineRef = useRef(isOnline);
  const lastServerSnapshotRef = useRef(null);
  const lastBackgroundedAtRef = useRef(0);

  const [subscriptionAttempt, setSubscriptionAttempt] = useState(0);
  const subscriptionFailuresRef = useRef(0);
  const subscriptionErrorRef = useRef(null);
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
  const premiumAppearance = orbitEnabled && !!userId && !guest && loadedScopeKey === userId;
  const canEditPremiumAppearance = premiumAppearance && isPremium === true;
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
  const saveLocalScheduleIfChanged = useCallback((nextData, userId = null) => {
    // Backgrounding or unmounting must not requeue the pre-reset data behind the reset.
    if (resetSourceRef.current && nextData === resetSourceRef.current) return Promise.resolve();
    const inFlight = localSaveInFlightRef.current;
    const latest = inFlight || lastLocalSaveRef.current;
    if (latest?.userId === userId && !hasScheduleDataChanged(latest.data, nextData)) {
      return latest.promise || Promise.resolve();
    }

    // Reserve the storage slot now, before a remount can read or clear this scope.
    const promise = saveLocalSchedule(nextData, userId, inFlight?.promise);
    if (inFlight && promise === inFlight.promise) {
      inFlight.data = nextData;
      return promise;
    }

    const entry = { data: nextData, userId, promise };
    localSaveInFlightRef.current = entry;
    promise.then(() => {
      lastLocalSaveRef.current = { data: entry.data, userId };
      if (localSaveInFlightRef.current === entry) localSaveInFlightRef.current = null;
    }, () => {
      // A failed primary write can still leave a newer journal on disk.
      if (lastLocalSaveRef.current?.userId === userId) lastLocalSaveRef.current = null;
      if (localSaveInFlightRef.current === entry) localSaveInFlightRef.current = null;
    });
    return promise;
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
    try {
      await saveLocalScheduleIfChanged(initialData, uid);
    } catch (error) {
      if (!isActive()) return;
      // The local persistence effect retries this first snapshot once loading ends.
      const failure = error?.message ? error : new Error('Unable to save local data');
      localSaveFailuresRef.current = 1;
      localSaveErrorRef.current = failure.message;
      throw failure;
    }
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
      resolvingConflictRef.current = null;
      setConflictQueue([]);
      setPendingImmediateSave(false);
      setError(null);
      cloudStartupErrorRef.current = null;
      subscriptionFailuresRef.current = 0;
      subscriptionErrorRef.current = null;
      setDeferredCloudRefreshSeq(0);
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
        const pruned = local ? pruneExpiredGuestTombstones(loadedGuest) : loadedGuest;
        const initialData = pruned.schedules.some(item => item.liveCode)
          ? { ...pruned, schedules: pruned.schedules.filter(item => !item.liveCode) } : pruned;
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
            logSyncDiagnostic('startup-error', e);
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

    if (!isStandardTheme(newPrefs.theme)) {
      const defaultMode = systemColorScheme === 'light' ? 'light' : 'dark';
      newPrefs.theme = isStandardTheme(data.global?.theme) ? data.global.theme : [defaultMode, 'blue'];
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
    if (prevOnlineRef.current !== isOnline) {
      recordLog(isOnline ? 'info' : 'warn', isOnline ? 'Network online' : 'Network offline');
    }
    if (!isOnline) {
      lastServerSnapshotRef.current = null;
      setCloudSyncState('offline');
    } else if (!prevOnlineRef.current && user && !guest) {
      setSubscriptionAttempt(attempt => attempt + 1);
      setCloudSyncState('syncing');
      if (Platform.OS === 'ios') syncWidgetPushSubscription();
    }
    prevOnlineRef.current = isOnline;
  }, [isOnline, user, guest]);

  const reconcileCloudData = useCallback(async (cloud, uid, isActive, source) => {
    const current = dataRef.current;
    if (!current) {
      const startupError = cloudStartupErrorRef.current;
      if (!startupError) return false;
      cloudSnapshotGenerationRef.current += 1;
      await initializeCloudSchedule(cloud, uid, devicePrefsRef.current, isActive);
      if (!isActive()) return false;
      cloudStartupErrorRef.current = null;
      setError(previous => previous === startupError ? null : previous);
      return true;
    }

    const generation = cloudSnapshotGenerationRef.current;
    const { mergedData, needsPushToCloud, conflicts } = resolveSyncConflict(current, cloud);
    const changed = hasScheduleDataChanged(current, mergedData);
    if (changed || conflicts.length) {
      await saveScheduleRecoverySnapshot(current, uid, source).catch(error => logSyncDiagnostic('backup-error', error));
      if (!isActive() || generation !== cloudSnapshotGenerationRef.current) return false;
      if (
        resetInProgressRef.current || conflictQueueRef.current.length ||
        (isCloudSavingRef.current && source !== 'transaction-conflict') ||
        dataRef.current !== current
      ) {
        deferCloudRefresh();
        return false;
      }
    }

    // Apply independent documents even when another document needs a choice.
    // Block autosave before yielding to disk so it cannot race the conflict UI.
    const appliedGeneration = ++cloudSnapshotGenerationRef.current;
    if (conflicts.length) {
      conflictQueueRef.current = conflicts;
      setConflictQueue(conflicts);
    }
    if (changed) {
      dataRef.current = mergedData;
      setData(mergedData);
    }
    updateIsDirty(needsPushToCloud || hasDirtyScheduleData(dataRef.current));
    await saveLocalScheduleIfChanged(dataRef.current, uid);
    if (!isActive() || appliedGeneration !== cloudSnapshotGenerationRef.current) return false;
    if (needsPushToCloud && !conflicts.length) setPendingImmediateSave(true);
    if (source === 'before-cloud-merge' && !conflicts.length && !isDirtyRef.current && !isCloudSavingRef.current) {
      updateDeviceSyncTimeAndCleanUp(uid);
    }
    return true;
  }, [deferCloudRefresh, initializeCloudSchedule, saveLocalScheduleIfChanged, updateIsDirty]);

  const cloudSubscriptionUserId = getCloudSubscriptionUserId({
    guest,
    userId: user?.uid || null,
    isLoading,
    loadedScopeKey,
  });

  useEffect(() => {
    let unsubscribeCloud = null;
    let retryTimeout;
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

        subscriptionFailuresRef.current = 0;
        const previousError = subscriptionErrorRef.current;
        subscriptionErrorRef.current = null;
        if (previousError) setError(value => value === previousError ? null : value);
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
          if (!dataRef.current) {
            if (!cloudStartupErrorRef.current) return;
            const recovered = await getLocalSchedule(cloudSubscriptionUserId);
            if (!isActive()) return;
            if (dataRef.current) return;
            if (recovered) {
              retryInitialization();
              return;
            }
          }
          const applied = await reconcileCloudData(fetchedCloudData, cloudSubscriptionUserId, isActive, 'before-cloud-merge');
          if (applied && isActive()) {
            lastServerSnapshotRef.current = { userId: cloudSubscriptionUserId, receivedAt: Date.now() };
          }
        } catch (e) {
          if (!isActive()) return;
          lastServerSnapshotRef.current = null;
          logSyncDiagnostic('merge-error', e);
          setError(e?.message || 'Unable to merge cloud data');
          updateIsDirty(hasDirtyScheduleData(dataRef.current));
        }
      },
      (subscriptionError) => {
        if (!isActive()) return;
        lastServerSnapshotRef.current = null;
        logSyncDiagnostic('subscription-error', subscriptionError);
        subscriptionErrorRef.current = subscriptionError?.message || 'Cloud synchronization failed';
        setError(subscriptionErrorRef.current);
        setCloudSyncState(prevOnlineRef.current ? 'syncing' : 'offline');
        // A listener that called its error handler will never deliver another snapshot.
        if (['unavailable', 'deadline-exceeded', 'aborted', 'internal', 'resource-exhausted', 'unknown']
          .includes(subscriptionError?.code)) {
          const delay = Math.min(60000, 2000 * (2 ** Math.min(subscriptionFailuresRef.current, 5)));
          subscriptionFailuresRef.current += 1;
          retryTimeout = setTimeout(() => {
            if (isActive() && prevOnlineRef.current) setSubscriptionAttempt(attempt => attempt + 1);
          }, delay);
        }
      }
    );

    return () => {
      subscriptionActive = false;
      clearTimeout(retryTimeout);
      lastServerSnapshotRef.current = null;
      if (unsubscribeCloud) unsubscribeCloud();
    };
  }, [cloudSubscriptionUserId, subscriptionAttempt, updateIsDirty, isCurrentSession, reconcileCloudData, retryInitialization]);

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
      if (data !== dataRef.current) return;
      localSavePendingSinceRef.current = null;
      try {
        await saveLocalScheduleIfChanged(data, scopeUserId);
        if (!active) return;
        unloadWindow?.removeEventListener('beforeunload', protectLocalDraft);
        if (localSaveFailuresRef.current > 0) {
          const recoveredError = localSaveErrorRef.current;
          const subscriptionError = subscriptionErrorRef.current;
          setError(current => current === recoveredError ? subscriptionError : current);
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
      weeklyPlan: orbitEnabled ? baseGlobal.weeklyPlan : undefined,
      // Before sign-in, screens follow the device theme like the auth screen does, unless the
      // visitor picked one while viewing a shared schedule. It never replaces a session's theme.
      theme: guest || user
        ? resolveSessionTheme(baseGlobal.theme, devicePrefs.theme, premiumAppearance, systemTheme)
        : isStandardTheme(devicePrefs.signedOutTheme) ? devicePrefs.signedOutTheme : systemTheme,
      appearance: premiumAppearance ? baseGlobal.appearance : undefined,
      widgetStyle: premiumAppearance ? baseGlobal.widgetStyle : undefined,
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
  }, [data?.global, devicePrefs, lang, systemColorScheme, guest, user, premiumAppearance]);

  const currentScheduleId = mergedGlobal?.currentScheduleId || null;

  useEffect(() => {
    setHapticsEnabled(mergedGlobal?.hapticsEnabled !== false);
  }, [mergedGlobal?.hapticsEnabled]);

  const applyLiveUpdate = useCallback((id, code, includeTasks, share) => {
    const current = dataRef.current;
    const pointer = current?.schedules.find(item => item.id === id);
    if (!pointer || pointer.isDeleted || pointer.liveCode !== code || pointer.includeTasks !== includeTasks) return;
    if (share && share.sourceVersion < pointer.sourceVersion) return;
    const schedules = share
      ? current.schedules.map(item => item === pointer ? cacheLiveSchedule(pointer, share) : item)
      : current.schedules.filter(item => item !== pointer);
    const next = { ...current, schedules };
    dataRef.current = next;
    setData(next);
  }, []);

  const canFollow = !guest && !!user?.emailVerified && !!userId && loadedScopeKey === userId;
  const [published, setPublished] = useState(null);
  const publishedScheduleIds = canFollow && published?.scope === sessionScope ? published.ids : undefined;
  useEffect(() => {
    if (!canFollow || isLoading || !isOnline) return;
    const { watchPublishedScheduleIds } = require('../services/shareService');
    let active = true;
    const unsubscribe = watchPublishedScheduleIds(userId, ids => {
      if (active) setPublished(ids.size ? { scope: sessionScope, ids } : null);
    }, () => {
      if (active) setPublished(null);
    });
    return () => { active = false; unsubscribe(); };
  }, [canFollow, isLoading, isOnline, userId, sessionScope]);

  const activeSchedules = useMemo(() => (
    (data?.schedules || []).filter(s => !s.isDeleted && (!s.liveCode || canFollow)).map(getLiveScheduleView)
  ), [data?.schedules, canFollow]);

  const deletedSchedules = useMemo(() => (data?.schedules || []).filter(
    (item) => item.isDeleted && Array.isArray(item.schedule) && typeof item.name === 'string',
  ), [data?.schedules]);

  const schedule = useMemo(() => {
    if (!activeSchedules.length) return null;
    if (!currentScheduleId) return null; 
    
    return activeSchedules.find((s) => s.id === currentScheduleId) || null;
  }, [activeSchedules, currentScheduleId]);

  const reminderSyncSeqRef = useRef(0);
  const notificationPreferences = mergedGlobal?.notificationPreferences;
  const weeklyPlan = mergedGlobal?.weeklyPlan;
  const reminderSources = notificationPreferences?.hybrid?.enabled || weeklyPlan?.options?.remind === true ? activeSchedules : undefined;
  const settingsVersion = data?.global?.version || 0;
  const settingsDirty = isSyncEntityDirty(data?.global);
  const waitingForSelection = !schedule && (!!error || activeSchedules.length > 0 || (!guest && cloudSyncState === 'syncing'));

  useEffect(() => () => {
    if (reminderSyncSeqRef.current) cancelScheduleNotifications(null).catch(() => {});
  }, []);

  useEffect(() => {
    if (isLoading || !isDevicePrefsReady || waitingForSelection || (userId && !guest && loadedScopeKey !== userId)) return undefined;

    if (!schedule) cancelScheduleNotifications(null).catch(() => {});

    const syncSeq = reminderSyncSeqRef.current + 1;
    reminderSyncSeqRef.current = syncSeq;
    const scheduleSnapshot = schedule;

    const timeoutId = setTimeout(() => {
      if (reminderSyncSeqRef.current !== syncSeq) return;
      if (!scheduleSnapshot) {
        if (Platform.OS !== 'web' && cloudSubscriptionUserId && isOnline) {
          syncScheduleSubscription(cloudSubscriptionUserId, null).catch(() => {});
        }
        return;
      }
      const schedules = reminderSources || [scheduleSnapshot];
      const sources = getNotificationSchedules(scheduleSnapshot, schedules, notificationPreferences, weeklyPlan);
      reconcileScheduleNotifications(scheduleSnapshot, {
        lang, is24Hour, schedules, weeklyPlan,
        userId: cloudSubscriptionUserId, settingsVersion, online: isOnline,
        dirty: settingsDirty || sources.some(isSyncEntityDirty),
        notificationPreferences,
      }).catch(() => {});
    }, 350);

    return () => clearTimeout(timeoutId);
  }, [schedule, reminderSources, weeklyPlan, isLoading, lang, is24Hour, notificationPreferences, settingsVersion, settingsDirty,
    cloudSubscriptionUserId, userId, guest, loadedScopeKey, isOnline, isDevicePrefsReady, waitingForSelection]);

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

  const widgetPresentation = useMemo(() => {
    if (Platform.OS === 'web') return undefined;
    const style = ['ocean', 'plum'].includes(mergedGlobal.widgetStyle) ? mergedGlobal.widgetStyle : undefined;
    const assistant = taskAssistantEnabled && !guest && user?.emailVerified ? t('task_assistant.title', lang) : undefined;
    const autoSelectDay = mergedGlobal.autoSelectLessonDay === false ? false : undefined;
    if (weeklyPlan?.options?.widget !== true) {
      return style || assistant || autoSelectDay === false ? { style, assistant, autoSelectDay } : undefined;
    }
    const { getStudyBlocks } = require('../utils/weeklyPlanner');
    const study = activeSchedules.flatMap(item => getStudyBlocks(item, weeklyPlan))
      .sort((a, b) => a.start - b.start)
      .map(({ start, end, task }) => ({
        start, end, title: String(task.text || t('tasks.empty_text', lang)).slice(0, 100),
      }));
    return { style, study, assistant, autoSelectDay };
  }, [activeSchedules, weeklyPlan, mergedGlobal.widgetStyle, mergedGlobal.autoSelectLessonDay, lang, guest, user?.emailVerified]);

  const previousWidget = useRef(null);
  const widgetSchedules = Platform.OS === 'ios' ? activeSchedules : undefined;
  const widgetLoadFailed = !data && !!error;

  useEffect(() => {
    if (Platform.OS === 'ios') {
      if (!guest && !user?.uid) {
        previousWidget.current = null;
        syncScheduleToWidget(null);
        return;
      }
      if (isLoading || isLangLoading || !isDevicePrefsReady || loadedScopeKey !== (guest ? 'guest' : user.uid)) return;
      if (!widgetSchedule && (error || activeSchedules.length || (!guest && cloudSyncState === 'syncing'))) return;
    } else {
      if (Platform.OS !== 'android' || isLoading || widgetScheduleId === undefined) return;
      if (loadedScopeKey !== (guest ? 'guest' : user?.uid || 'none')) return;
      if (widgetLoadFailed && (guest || user?.uid)) {
        previousWidget.current = null;
        clearWidgetScheduleData({ keepUserId: guest ? null : user.uid }).catch(console.error);
        return;
      }
    }

    const next = { schedule: widgetSchedule, schedules: widgetSchedules, widgetPresentation, lang, is24Hour, userId: guest ? null : user?.uid || null };
    if (!hasScheduleDataChanged(previousWidget.current, next)) return;
    const timeoutId = setTimeout(() => {
      previousWidget.current = next;
      syncScheduleToWidget(next.schedule, next.lang, next.userId, next.schedules, next.is24Hour, next.widgetPresentation);
    }, 0);
    return () => clearTimeout(timeoutId);
  }, [widgetSchedule, widgetSchedules, widgetPresentation, widgetScheduleId, isLoading, lang, is24Hour, guest, user?.uid, isLangLoading,
    isDevicePrefsReady, loadedScopeKey, error, widgetLoadFailed, activeSchedules.length, cloudSyncState]);

  const selectWidgetSchedule = useCallback(async (scheduleId) => {
    const selected = (dataRef.current?.schedules || []).find((item) => item && !item.isDeleted && item.id === scheduleId) || null;
    if (!selected) return;

    setWidgetScheduleId(scheduleId);
    await setWidgetSelectedScheduleId(scheduleId);
  }, []);

  // The new session can mount before its data replaces the previous account's draft.
  const getDraftData = useCallback(() => {
    if (mountedSessionRef.current !== sessionScope || loadedScopeKey !== (guest ? 'guest' : userId)) return null;
    return dataRef.current;
  }, [sessionScope, loadedScopeKey, guest, userId]);

  const setDataDraft = useCallback((updater, { persistLocally = false } = {}) => {
    const previousData = getDraftData();
    if (!previousData) {
      if (persistLocally) return Promise.reject(new Error('schedule_not_ready'));
      return;
    }
    const proposedData = typeof updater === "function" ? updater(previousData) : updater;

    if (!hasScheduleDataChanged(previousData, proposedData)) {
      if (persistLocally) return saveLocalScheduleIfChanged(previousData, guest ? null : user?.uid || null);
      return;
    }

    const nextData = markScheduleDataDirty(previousData, proposedData);

    if (guest && Platform.OS === 'web') guestWebEditedRef.current = true;
    dataRef.current = nextData;
    setData(nextData);
    if (!guest) updateIsDirty(true);
    if (persistLocally) return saveLocalScheduleIfChanged(nextData, guest ? null : user?.uid || null);
  }, [getDraftData, guest, user?.uid, updateIsDirty, saveLocalScheduleIfChanged]);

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

    const before = dataRef.current;
    setDataDraft((prev) => {
      if (!prev) return prev;

      let changed = false;
      const nextSchedules = prev.schedules.map((s) => {
        if (s.id === currentId && !s.liveCode && !s.isDeleted) {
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
    // Attachment cleanup needs all references after the edit, including other schedules.
    if (dataRef.current !== before) return dataRef.current;
  }, [setDataDraft]);

  const setGlobalDraft = useCallback((updater) => {
    const currentPrev = getDraftData();
    if (!currentPrev) return;

    const currentMerged = {
      ...currentPrev.global,
      theme: resolveSessionTheme(currentPrev.global?.theme, devicePrefsRef.current.theme, premiumAppearance, mergedGlobal.theme),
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

    if (nextGlobal.theme && hasScheduleDataChanged(nextGlobal.theme, currentMerged.theme)) {
      if (isStandardTheme(nextGlobal.theme)) {
        newPrefs.theme = nextGlobal.theme;
        prefsChanged = true;
      } else if (!canEditPremiumAppearance || !isPremiumAccent(nextGlobal.theme[1])) return;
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

    // The editor sees device overrides. Only the fields it actually changed
    // belong in the account document.
    const changes = Object.fromEntries(Object.entries(nextGlobal).filter(([key, value]) => (
      key !== 'lastModified' && hasScheduleDataChanged(currentMerged[key], value)
    )));
    if (!orbitEnabled) {
      delete changes.weeklyPlan;
      if (isPremiumAccent(currentPrev.global?.theme?.[1])) delete changes.theme;
    }
    if (!canEditPremiumAppearance) {
      // Keep saved styles on expiry. Only allow individual settings to return to Free.
      const saved = currentMerged.appearance;
      const reset = {};
      for (const key of ['lesson', 'task']) {
        if (saved?.[key] && changes.appearance?.[key] === 'default') reset[key] = 'default';
      }
      if (saved?.background && changes.appearance?.background === null) reset.background = null;
      if (saved?.screenBackgrounds && changes.appearance?.screenBackgrounds === null) reset.screenBackgrounds = null;
      if (premiumAppearance && Object.keys(reset).length) changes.appearance = { ...saved, ...reset };
      else delete changes.appearance;
      if (!premiumAppearance || changes.widgetStyle !== 'default') delete changes.widgetStyle;
    }
    if (!Object.keys(changes).length) return;
    if (changes.navigationStyle !== undefined) {
      changes.navigationStyle = resolveCloudNavigationStyle(changes.navigationStyle, currentPrev.global?.navigationStyle);
    }
    setDataDraft(prev => prev && { ...prev, global: { ...prev.global, ...changes } });
  }, [getDraftData, setDataDraft, syncDevicePrefsUpdate, premiumAppearance, canEditPremiumAppearance, mergedGlobal.theme]);

  const setSignedOutPreferences = useCallback(({ language, theme }) => {
    if (guest || user) return;
    syncDevicePrefsUpdate({
      ...devicePrefsRef.current,
      ...(language && { language }),
      ...(isStandardTheme(theme) && { signedOutTheme: theme }),
    });
  }, [guest, user, syncDevicePrefsUpdate]);

  const editLiveClass = useCallback(async (schedule, operation) => {
    const pointer = dataRef.current?.schedules.find(item => item.id === schedule.id);
    if (!canFollow || !pointer?.liveCode || pointer.liveCode !== schedule.liveCode || pointer.isDeleted
      || !canEditLiveClass(pointer, operation)) throw new Error('forbidden');
    const { sourceVersion } = schedule;
    if (!sourceVersion || pointer.liveCache?.sourceVersion !== sourceVersion
      || pointer.sourceVersion > sourceVersion) throw new Error('stale_version');
    const generation = sessionGenerationRef.current;
    const { changeLiveSchedule } = require('../services/liveScheduleService');
    const result = await changeLiveSchedule(userId, { ...operation, code: pointer.liveCode, sourceVersion });
    if (isCurrentSession(generation) && result.scheduleData) {
      applyLiveUpdate(pointer.id, pointer.liveCode, pointer.includeTasks, result);
    }
    return result;
  }, [canFollow, userId, isCurrentSession, applyLiveUpdate]);

  const followSchedule = useCallback(async (code, includeTasks = false, { select = true, comment } = {}) => {
    if (!canFollow) throw new Error('auth_required');
    const generation = sessionGenerationRef.current;
    const { changeLiveSchedule, readLiveSchedule } = require('../services/liveScheduleService');
    const pointer = await changeLiveSchedule(userId, { action: 'follow', code, includeTasks, comment });
    if (!isCurrentSession(generation) || !dataRef.current) return;
    if (pointer.access === 'pending') return pointer;
    const share = await readLiveSchedule(code, pointer.includeTasks);
    if (!isCurrentSession(generation) || !dataRef.current) return;
    const current = dataRef.current;
    const previous = current.schedules.find(entry => entry.id === pointer.id);
    if (previous?.version > pointer.version) return;
    const followed = { ...pointer, baseVersion: pointer.version, lastSynced: pointer.lastModified };
    // Tasks added on this device and not yet uploaded stay on the subscription.
    const subscription = previous?.liveCode === followed.liveCode && !previous.isDeleted && isSyncEntityDirty(previous)
      ? { ...withLiveOwnFields(followed, previous), lastModified: nextLogicalTimestamp({ lastModified: previous.lastModified, lastSynced: followed.lastSynced }) }
      : followed;
    const item = cacheLiveSchedule(withLiveCache(subscription, previous), share);
    const next = { ...current, schedules: previous
      ? current.schedules.map(entry => entry === previous ? item : entry)
      : [...current.schedules, item] };
    dataRef.current = next;
    setData(next);
    if (select) setGlobalDraft(settings => ({ ...settings, currentScheduleId: item.id }));
    await saveLocalScheduleIfChanged(dataRef.current, userId);
  }, [canFollow, userId, isCurrentSession, setGlobalDraft, saveLocalScheduleIfChanged]);

  const unfollowSchedule = useCallback(async id => {
    const generation = sessionGenerationRef.current;
    const code = dataRef.current?.schedules.find(item => item.id === id)?.liveCode;
    if (!code) return;
    if (!canFollow) throw new Error('auth_required');
    const { changeLiveSchedule } = require('../services/liveScheduleService');
    await changeLiveSchedule(userId, { action: 'unfollow', code });
    if (!isCurrentSession(generation) || !dataRef.current) return;
    const current = dataRef.current;
    const next = { ...current, schedules: current.schedules.filter(item => item.id !== id || item.liveCode !== code) };
    dataRef.current = next;
    setData(next);
    await saveLocalScheduleIfChanged(next, userId);
  }, [canFollow, userId, isCurrentSession, saveLocalScheduleIfChanged]);

  const addSchedule = useCallback((scheduleObj, { persistLocally = false, select = false } = {}) => {
    if (!getDraftData()) throw new Error('schedule_not_ready');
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
  }, [getDraftData, guest, user?.uid, setDataDraft, setGlobalDraft, saveLocalScheduleIfChanged]);

  // The copy is taken from the owner's latest version, not from this device's cached revision, and keeps the follower's own tasks.
  const copyLiveSchedule = useCallback(async id => {
    const generation = sessionGenerationRef.current;
    const pointer = dataRef.current?.schedules.find(item => item.id === id && item.liveCode && !item.isDeleted);
    if (!pointer) return null;
    const { readLiveSchedule } = require('../services/liveScheduleService');
    const share = await readLiveSchedule(pointer.liveCode, pointer.includeTasks);
    if (!isCurrentSession(generation) || !dataRef.current) return null;
    const existing = dataRef.current.schedules.filter(item => !item.isDeleted).map(getLiveScheduleView);
    const copy = createScheduleCopy(getLiveScheduleView(cacheLiveSchedule(pointer, share)), existing, lang);
    await addSchedule(copy, { select: true });
    return copy;
  }, [isCurrentSession, addSchedule, lang]);

  const removeSchedule = useCallback(async (scheduleId) => {
    const prev = getDraftData();
    if (!prev) throw new Error('schedule_not_ready');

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
  }, [getDraftData, guest, setDataDraft, syncDevicePrefsUpdate]);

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
        dirtyScheduleCount: dirtySchedules.length,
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
      await saveScheduleRecoverySnapshot(prev, userId, 'before-cloud-save').catch(error => logSyncDiagnostic('backup-error', error));
      if (!isCurrentSession(sessionGeneration)) return false;

      const committed = await saveSchedule(userId, dataToSave, true);
      if (!isCurrentSession(sessionGeneration)) return false;
      logSyncDiagnostic('cloud-save-committed', summarizeSyncData(committed));
      const currentData = dataRef.current;
      if (!currentData) return false;
      cloudSnapshotGenerationRef.current += 1;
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
      logSyncDiagnostic('cloud-save-error', e);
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
        cloudSnapshotGenerationRef.current += 1;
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
          const cloudData = await getScheduleFromServer(userId);
          const isActive = () => isCurrentSession(sessionGeneration);
          if (!isActive()) return false;
          const applied = await reconcileCloudData(cloudData, userId, isActive, 'transaction-conflict');
          if (applied && isActive()) {
            setError(null);
            return !conflictQueueRef.current.length && !isDirtyRef.current;
          }
        } catch (conflictRefreshError) {
          if (!isCurrentSession(sessionGeneration)) return false;
          logSyncDiagnostic('conflict-refresh-error', conflictRefreshError);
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
        const schedules = current?.schedules;
        const cloudSchedules = schedules?.length > snapshot?.data?.schedules?.length
          ? schedules.filter(item => !isUnpublishedDeletion(item) || isSyncEntityDirty(item))
          : schedules;
        const needsRefresh = snapshot && hasScheduleDataChanged(
          { global: current?.global, schedules: cloudSchedules },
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
  }, [isCurrentSession, updateIsDirty, lang, saveLocalScheduleIfChanged, reconcileCloudData]);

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
    if (!isCurrentSession(sessionGeneration) || resetInProgressRef.current) return false;

    if (guest && loadedScopeKey === 'guest' && dataRef.current) {
      const draft = dataRef.current;
      try {
        await saveLocalScheduleIfChanged(draft, null);
        if (draft !== dataRef.current) return false;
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
        const draft = dataRef.current;
        let localDurable = false;
        try {
          await saveLocalScheduleIfChanged(draft, userId);
          localDurable = true;
        } catch (localError) {
          if (!isCurrentSession(sessionGeneration)) return false;
          setError(localError?.message || 'Unable to preserve data before logout');
        }
        if (!isCurrentSession(sessionGeneration) || resetInProgressRef.current || draft !== dataRef.current) return false;

        const saving = cloudSaveInFlightRef.current || (prevOnlineRef.current ? saveNow(true) : null);
        const cloudDurable = saving ? await waitForLogoutSave(saving) : false;
        if (!isCurrentSession(sessionGeneration) || cloudDurable === null) return false;
        if (isDirtyRef.current && draft !== dataRef.current) return false;

        if (!localDurable && cloudDurable !== true) {
          setError('Logout cancelled because unsaved data could not be preserved.');
          return false;
        }
      }
    }

    if (!isCurrentSession(sessionGeneration) || isSavingRef.current || resetInProgressRef.current) return false;
    if (!guest && userId) return signOutCurrentDevice(userId);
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
      const snapshotGeneration = cloudSnapshotGenerationRef.current;
      let readingServer = true;
      setCloudSyncState('syncing');
      try {
        const fetchedData = await getScheduleFromServer(userId);
        readingServer = false;
        if (!isCurrentSession(sessionGeneration)) return;
        // A newer realtime snapshot already updated local state while this refresh was in flight.
        if (cloudSnapshotGenerationRef.current !== snapshotGeneration) return;
        if (isCloudSavingRef.current || resetInProgressRef.current || conflictQueueRef.current.length > 0) {
          deferredCloudRefreshRef.current = true;
          return;
        }
        const isActive = () => isCurrentSession(sessionGeneration);
        const applied = await reconcileCloudData(fetchedData, userId, isActive, 'before-manual-cloud-merge');
        if (!applied || !isActive()) return;
        setCloudSyncState('synced');
        setError(null);
      } catch (e) {
        if (!isCurrentSession(sessionGeneration)) return;
        if (readingServer && cloudSnapshotGenerationRef.current !== snapshotGeneration) return;
        logSyncDiagnostic(readingServer ? 'refresh-error' : 'merge-error', e);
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
  }, [guest, userId, isLoading, loadedScopeKey, isCurrentSession, reconcileCloudData]);

  useEffect(() => {
    if (deferredCloudRefreshSeq === 0 || !cloudSubscriptionUserId || conflictQueueRef.current.length > 0) {
      return;
    }
    setDeferredCloudRefreshSeq(0);
    reloadAllSchedules();
  }, [deferredCloudRefreshSeq, cloudSubscriptionUserId, reloadAllSchedules]);

  const refreshActiveLessonReminders = useCallback(() => {
    const current = dataRef.current;
    if (!current) return;
    const { global } = current;
    const schedules = current.schedules.filter(item => !item.isDeleted).map(getLiveScheduleView);
    const id = devicePrefsRef.current.currentScheduleId || global?.currentScheduleId;
    const activeSchedule = schedules.find(item => item.id === id);
    if (!activeSchedule) return;
    reconcileScheduleNotifications(activeSchedule, {
      is24Hour, schedules,
      userId: cloudSubscriptionUserId, online: isOnline, settingsVersion: global?.version || 0,
      dirty: isSyncEntityDirty(global)
        || getNotificationSchedules(activeSchedule, schedules, global?.notificationPreferences, orbitEnabled ? global?.weeklyPlan : undefined).some(isSyncEntityDirty),
      lang: devicePrefsRef.current.language || global?.language || lang,
      notificationPreferences: global?.notificationPreferences, weeklyPlan: orbitEnabled ? global?.weeklyPlan : undefined,
    }).catch(() => {});
  }, [lang, is24Hour, cloudSubscriptionUserId, isOnline]);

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
    let resetApplied = false;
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

      const current = dataRef.current;
      if (!current) return false;
      const { global: currentGlobal, schedules: currentSchedules } = current;
      const scopeUserId = user?.uid || null;
      const now = Date.now();
      const newSchedules = currentSchedules.map(s => {
        if (user && s.isDeleted) return s;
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

      // A failed backup must never leave a deletion for the ordinary autosave to upload.
      if (user) {
        await saveScheduleRecoverySnapshot(current, user.uid, 'before-reset');
        if (!isCurrentSession(sessionGeneration) || dataRef.current !== current) return false;
      }
      resetSourceRef.current = current;
      try {
        await saveLocalScheduleIfChanged(newData, scopeUserId);
      } catch (error) {
        if (!isCurrentSession(sessionGeneration)) return false;
        // A primary write can fail after the journal has durably accepted this exact reset.
        const recovered = await getLocalSchedule(scopeUserId);
        if (JSON.stringify(recovered) !== JSON.stringify(newData)) throw error;
      } finally {
        if (resetSourceRef.current === current) resetSourceRef.current = null;
      }
      if (!isCurrentSession(sessionGeneration)) return false;
      if (dataRef.current !== current) {
        await saveLocalScheduleIfChanged(dataRef.current, scopeUserId);
        return false;
      }

      resetApplied = true;
      setCloudSyncState(user ? 'syncing' : 'synced');
      setPendingImmediateSave(false);
      conflictQueueRef.current = [];
      setConflictQueue([]);
      setError(null);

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
        is24Hour: devicePrefsRef.current.is24Hour,
        scheduleView: devicePrefsRef.current.scheduleView,
        weekZoom: devicePrefsRef.current.weekZoom,
        sidebarPreference: devicePrefsRef.current.sidebarPreference,
        snowEnabled: devicePrefsRef.current.snowEnabled,
        orbitAnimations: devicePrefsRef.current.orbitAnimations,
      };
      syncDevicePrefsUpdate(retainedPrefs);

      setData(newData);
      dataRef.current = newData;
      updateIsDirty(!!user);

      if (user) {
        const authoritativeResetData = await resetUserSchedules(user.uid);
        if (!isCurrentSession(sessionGeneration)) return false;
        const schedules = [...(authoritativeResetData?.schedules || [])];
        const serverIds = new Set(schedules.map(item => item.id));
        for (const item of newSchedules) {
          if (serverIds.has(item.id)) continue;
          const retained = retainUnpublishedDeletion(item);
          if (retained) schedules.push(retained);
        }
        const resetData = {
          global: authoritativeResetData?.global || {
            ...currentGlobal,
            currentScheduleId: null,
          },
          schedules,
        };
        const committedData = dataRef.current === newData
          ? resetData
          : applyCommittedSync(dataRef.current, newData, resetData, { fullSnapshot: true });
        dataRef.current = committedData;
        setData(committedData);
        await saveLocalScheduleIfChanged(committedData, user.uid);
      }
      if (!isCurrentSession(sessionGeneration)) return false;

      // A completed reset supersedes any conflict that was visible before the
      // destructive confirmation. Clear both the ref and React state so this
      // device follows the other devices directly to first-schedule onboarding.
      conflictQueueRef.current = [];
      setConflictQueue([]);
      updateIsDirty(!!user && hasDirtyScheduleData(dataRef.current));
      setCloudSyncState('synced');
      setError(null);
      return true;
    } catch (e) {
      if (!isCurrentSession(sessionGeneration)) return false;
      logSyncDiagnostic('reset-error', e);
      if (resetApplied) {
        updateIsDirty(!!user && hasDirtyScheduleData(dataRef.current));
        setCloudSyncState(prevOnlineRef.current ? 'syncing' : 'offline');
      }
      setError(e?.message || "Error");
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
    const generation = sessionGenerationRef.current;
    const queue = conflictQueueRef.current;
    const conflict = queue.find(item => item.id === conflictId);
    const isActive = () => isCurrentSession(generation) && queue === conflictQueueRef.current && !resetInProgressRef.current;
    if (!isActive() || !userId || !conflict || resolvingConflictRef.current || !dataRef.current) return false;

    resolvingConflictRef.current = conflict;
    try {
      await saveScheduleRecoverySnapshot(dataRef.current, userId, `before-conflict-choice:${action}`);
      if (!isActive()) return false;
      const latest = dataRef.current;
      const local = conflict.kind === 'global'
        ? latest?.global
        : latest?.schedules.find(item => item.id === conflictId);
      if (!local) return false;
      if (action === 'cloud' && hasScheduleDataChanged(conflict.local, local)) {
        // The displayed choice did not include this edit. Show it before discarding anything.
        const refreshed = queue.map(item => item === conflict ? { ...item, local } : item);
        conflictQueueRef.current = refreshed;
        setConflictQueue(refreshed);
        return false;
      }

      const resolved = resolveConflictChoice(latest, { ...conflict, local }, action, generateId, Date.now(), lang);
      // Keep the original choice available on a disk failure, including the
      // original local copy when retrying "keep both".
      await saveLocalScheduleIfChanged(resolved, userId);
      if (!isActive()) return false;
      if (dataRef.current !== latest || hasScheduleDataChanged(lastLocalSaveRef.current?.data, resolved)) {
        await saveLocalScheduleIfChanged(dataRef.current, userId);
        return false;
      }

      cloudSnapshotGenerationRef.current += 1;
      dataRef.current = resolved;
      setData(resolved);
      const remaining = queue.filter(item => item !== conflict);
      conflictQueueRef.current = remaining;
      setConflictQueue(remaining);
      updateIsDirty(hasDirtyScheduleData(resolved));
      setError(null);
      if (!remaining.length && prevOnlineRef.current) deferCloudRefresh();
      return true;
    } catch (localError) {
      if (isActive()) setError(localError?.message || 'Unable to preserve conflict resolution');
      return false;
    } finally {
      if (resolvingConflictRef.current === conflict) resolvingConflictRef.current = null;
    }
  }, [isCurrentSession, userId, lang, saveLocalScheduleIfChanged, updateIsDirty, deferCloudRefresh]);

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
    premiumAppearance,
    canEditPremiumAppearance,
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
    publishedScheduleIds,
    deletedSchedules,
    widgetScheduleId,
    isLoading,
    isDevicePrefsReady,
    error,
    lang,
    isLangLoading,
  }), [user, guest, schedule, premiumAppearance, canEditPremiumAppearance, mergedGlobal, savedAccent, accentPreview, activeSchedules, publishedScheduleIds, deletedSchedules, widgetScheduleId, isLoading, isDevicePrefsReady, error, lang, isLangLoading]);

  const actionsValue = useMemo(() => ({
    setIs24Hour,
    selectWidgetSchedule,
    getDraftData,
    setData: setDataDraft,
    setScheduleDraft,
    setGlobalDraft,
    setAccentPreview,
    setSignedOutPreferences,
    addSchedule,
    copyLiveSchedule,
    editLiveClass,
    followSchedule,
    unfollowSchedule,
    removeSchedule,
    restoreSchedule,
    saveNow,
    safeLogout,
    reloadAllSchedules,
    retryInitialization,
    resetApplication,
    deleteGuestSchedules,
  }), [
    setIs24Hour,
    selectWidgetSchedule,
    getDraftData,
    setDataDraft,
    setScheduleDraft,
    setGlobalDraft,
    setSignedOutPreferences,
    addSchedule,
    copyLiveSchedule,
    editLiveClass,
    followSchedule,
    unfollowSchedule,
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
    weekZoom: devicePrefs.weekZoom ?? 100,
    setWeekZoom,
    sidebarPreference: devicePrefs.sidebarPreference || 'auto',
    setSidebarPreference,
    snowEnabled: isDevicePrefsReady && devicePrefs.snowEnabled !== false,
    setSnowEnabled,
    orbitAnimations: isDevicePrefsReady && devicePrefs.orbitAnimations !== false,
    setOrbitAnimations,
  }), [tabBarHeight, setTabBarHeight, devicePrefs.scheduleView, setPreferredScheduleView, devicePrefs.weekZoom, setWeekZoom,
    devicePrefs.sidebarPreference, setSidebarPreference, isDevicePrefsReady, devicePrefs.snowEnabled, setSnowEnabled,
    devicePrefs.orbitAnimations, setOrbitAnimations]);

  const view = useSchedulePresentation({ dataValue, actionsValue, themeValue });
  const value = useMemo(() => ({
    ...view.dataValue,
    ...view.actionsValue,
    ...syncValue,
    ...layoutValue,
  }), [view.dataValue, view.actionsValue, syncValue, layoutValue]);

  return (
    <ScheduleThemeContext.Provider value={view.themeValue}>
      {canFollow && !isLoading && isOnline
        && data?.schedules?.map(pointer => pointer.liveCode && !pointer.isDeleted
          ? <LiveScheduleSubscription key={pointer.id} pointer={pointer} onUpdate={applyLiveUpdate} />
          : null)}
      <ScheduleDataContext.Provider value={view.dataValue}>
        <ScheduleActionsContext.Provider value={view.actionsValue}>
          <ScheduleSyncContext.Provider value={syncValue}>
            <ScheduleLayoutContext.Provider value={layoutValue}>
              <ScheduleContext.Provider value={value}>
                <TimeFormatContext.Provider value={getTimeFormat(is24Hour)}>
                  {children}
                </TimeFormatContext.Provider>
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
