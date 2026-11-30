import React, { createContext, useContext, useEffect, useState, useMemo, useCallback, useRef } from "react";
import { AppState, useColorScheme, Platform } from "react-native";
import NetInfo from "@react-native-community/netinfo";
import { signOut } from "firebase/auth";
import AsyncStorage from "@react-native-async-storage/async-storage";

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
import { syncCurrentDeviceLanguage } from "../utils/deviceService";
import {
  getWidgetSelectedScheduleId,
  setWidgetSelectedScheduleId,
  syncScheduleToWidget,
} from "../widgets/widgetService";
import { getScheduleDataFingerprint, hasScheduleDataChanged } from "../utils/scheduleDataFingerprint";
import {
  cancelScheduleNotifications,
  reconcileScheduleNotifications,
} from "../services/notificationService";
import { setHapticsEnabled } from "../utils/haptics";
import { deleteCloudAttachmentObject, isCloudAttachmentReferenced } from '../services/attachmentService';
import { logCrashlyticsError } from '../utils/analytics/crashlytics';
import { getDefaultNavigationStyle, resolveNavigationStyle } from '../navigation/navigationMetrics';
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

const ScheduleContext = createContext(null);
const ScheduleDataContext = createContext(null);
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

const calculateNextLesson = (scheduleData) => {
  if (!scheduleData || !scheduleData.days) return null;
  const date = new Date();
  let dayIndex = date.getDay() - 1;
  if (dayIndex < 0) dayIndex = 6;
  
  const currentDay = scheduleData.days.find(d => String(d.id) === String(dayIndex));
  if (!currentDay || !currentDay.lessons) return null;

  const nowMinutes = date.getHours() * 60 + date.getMinutes();
  
  for (const lesson of currentDay.lessons) {
    if (!lesson.startTime) continue;
    const [h, m] = lesson.startTime.split(':').map(Number);
    const lessonMinutes = h * 60 + m;
    
    if (lessonMinutes > nowMinutes) {
      return {
        title: lesson.subject || lesson.name || '',
        time: `${lesson.startTime} - ${lesson.endTime || ''}`,
        room: lesson.room || lesson.location || ''
      };
    }
  }
  return null;
};

const mergeCommittedEntity = (current, saved, committed) => {
  if (!committed) return current;
  if (getScheduleDataFingerprint(current) === getScheduleDataFingerprint(saved)) {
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
  const [isOnline, setIsOnline] = useState(true);
  const prevOnlineRef = useRef(isOnline);

  const [cloudSyncState, setCloudSyncState] = useState('synced');
  const [pendingImmediateSave, setPendingImmediateSave] = useState(false);
  const [deferredCloudRefreshSeq, setDeferredCloudRefreshSeq] = useState(0);
  const deferredCloudRefreshRef = useRef(false);
  const autoSaveFailureCountRef = useRef(0);
  const autoSavePendingSinceRef = useRef(null);
  const autoSaveRetryAtRef = useRef(0);

  const { lang, isLangLoading } = useAppLanguage(data?.global?.language, devicePrefs.language);

  useEffect(() => {
    if (guest || !user?.uid || isLoading || isLangLoading || !isOnline) return;
    syncCurrentDeviceLanguage(user.uid, lang).catch((error) => {
      console.warn("Device language sync failed:", error.code || error.message);
    });
  }, [guest, user?.uid, lang, isLoading, isLangLoading, isOnline]);

  const dataRef = useRef(data);
  useEffect(() => { dataRef.current = data; }, [data]);

  const lastLocalSaveFingerprintRef = useRef(null);
  const localSaveTailRef = useRef(null);
  const saveLocalScheduleIfChanged = useCallback((nextData, userId = null) => {
    const nextFingerprint = getScheduleDataFingerprint(nextData);
    const nextSaveKey = `${userId || "guest"}:${nextFingerprint}`;
    const pending = localSaveTailRef.current;
    if (pending?.key === nextSaveKey) return pending.promise;
    if (!pending && lastLocalSaveFingerprintRef.current === nextSaveKey) return Promise.resolve();

    const operation = {
      key: nextSaveKey,
      promise: saveLocalSchedule(nextData, userId).then(() => {
        lastLocalSaveFingerprintRef.current = nextSaveKey;
      }),
    };
    localSaveTailRef.current = operation;
    const release = () => {
      if (localSaveTailRef.current === operation) localSaveTailRef.current = null;
    };
    operation.promise.then(release, release);
    return operation.promise;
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

  useEffect(() => {
    let cancelled = false;
    const scopeUserId = guest ? null : user?.uid || null;
    const loadLocal = async () => {
      setAccentPreview(null);
      setLoadedScopeKey(null);
      setIsLoading(true);
      dataRef.current = null;
      setData(null);
      lastLocalSaveFingerprintRef.current = null;
      conflictQueueRef.current = [];
      setConflictQueue([]);
      setPendingImmediateSave(false);
      setError(null);
      updateIsDirty(false);
      const prefs = await getDevicePrefs();
      if (cancelled) return;
      setDevicePrefs(prefs);
      setIsDevicePrefsReady(true);
      const local = guest || user?.uid ? await getLocalSchedule(scopeUserId) : null;
      if (cancelled) return;
      const createNewSessionData = () => {
        const newData = createSessionDefaultData(prefs?.signedOutTheme);
        if (prefs?.signedOutTheme) syncDevicePrefsUpdate({ ...prefs, theme: newData.global.theme });
        return newData;
      };

      if (guest) {
        if (local) lastLocalSaveFingerprintRef.current = `guest:${getScheduleDataFingerprint(local)}`;
        const initialData = local || createNewSessionData();
        dataRef.current = initialData;
        setData(initialData);
        setLoadedScopeKey('guest');
        setIsLoading(false);
        setCloudSyncState('synced');
      } else if (user) {
        if (local) {
          lastLocalSaveFingerprintRef.current = `${user.uid}:${getScheduleDataFingerprint(local)}`;
          dataRef.current = local;
          setData(local);
          updateIsDirty(hasDirtyScheduleData(local));
          setLoadedScopeKey(user.uid);
          setIsLoading(false);
          setCloudSyncState('syncing');
        } else {
          setCloudSyncState('syncing');
          try {
            const cloudData = await getScheduleFromServer(user.uid);
            if (cancelled) return;

            if (cloudData) {
              const initialCloudData = cloudData.global?._cloudMissing
                ? {
                  ...cloudData,
                  global: {
                    ...cloudData.global,
                    lastModified: nextLogicalTimestamp(cloudData.global),
                  },
                }
                : cloudData;
              dataRef.current = initialCloudData;
              setData(initialCloudData);
              await saveLocalScheduleIfChanged(initialCloudData, user.uid);
              if (cancelled) return;
              if (!hasDirtyScheduleData(initialCloudData)) updateDeviceSyncTimeAndCleanUp(user.uid, { force: true });
              updateIsDirty(hasDirtyScheduleData(initialCloudData));
            } else {
              const defaultData = createNewSessionData();
              dataRef.current = defaultData;
              setData(defaultData);
              await saveLocalScheduleIfChanged(defaultData, user.uid);
              updateIsDirty(true);
            }
          } catch (e) {
            if (cancelled) return;
            setError(e?.message || 'Cloud data is temporarily unavailable');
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
        saveLocalSchedule(latestData, scopeUserId).catch(() => {});
      }
    };
  }, [guest, user?.uid, loadAttempt, saveLocalScheduleIfChanged, updateIsDirty, syncDevicePrefsUpdate]);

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

    if (!newPrefs.navigationStyle) {
      newPrefs.navigationStyle = resolveNavigationStyle(data.global?.navigationStyle);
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
    const unsubscribe = NetInfo.addEventListener(state => {
      const currentlyOnline = !!state.isConnected && state.isInternetReachable !== false;
      setIsOnline(currentlyOnline);

      if (!currentlyOnline) {
        setCloudSyncState('offline');
      } else if (currentlyOnline && !prevOnlineRef.current && user && !guest) {
        setCloudSyncState('syncing');
      }
      prevOnlineRef.current = currentlyOnline;
    });
    return () => unsubscribe();
  }, [user, guest]);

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

    logSyncDiagnostic('subscription-start', {
      userId: cloudSubscriptionUserId,
      projectId: app?.options?.projectId || null,
      local: summarizeSyncData(dataRef.current),
    });

    unsubscribeCloud = subscribeToSchedule(
      cloudSubscriptionUserId,
      async (fetchedCloudData, isFromCache, metadata = {}) => {
        if (!subscriptionActive) return;
        if (conflictQueueRef.current.length > 0) {
          deferredCloudRefreshRef.current = true;
          return;
        }
        if (isCloudSavingRef.current) {
          deferredCloudRefreshRef.current = true;
          return;
        }

        setCloudSyncState(isFromCache ? 'syncing' : 'synced');

        // Only the server can confirm that a document is missing. The local
        // schedule store already supplies the offline view.
        if (isFromCache) return;

        if (metadata.hasPendingWrites) {
          deferredCloudRefreshRef.current = true;
          return;
        }
        if (
          metadata.hasDataChanged === false &&
          metadata.cacheStateChanged !== true &&
          metadata.pendingStateChanged !== true
        ) return;
        deferredCloudRefreshRef.current = false;

        try {
          const currentLocal = dataRef.current || await getLocalSchedule(cloudSubscriptionUserId);
          if (!subscriptionActive || !currentLocal) return;
          const localChangedWhileReading = dataRef.current && hasScheduleDataChanged(currentLocal, dataRef.current);
          if (localChangedWhileReading) return;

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
          }
          await saveLocalScheduleIfChanged(mergedData, cloudSubscriptionUserId);
          if (!subscriptionActive) return;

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
          setError(e?.message || 'Unable to merge cloud data');
          updateIsDirty(hasDirtyScheduleData(dataRef.current));
        }
      },
      (subscriptionError) => {
        if (!subscriptionActive) return;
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
      if (unsubscribeCloud) unsubscribeCloud();
    };
  }, [cloudSubscriptionUserId, updateIsDirty, saveLocalScheduleIfChanged, deferCloudRefresh]);

  const [localSaveRetryAttempt, setLocalSaveRetryAttempt] = useState(0);
  const localSaveFailuresRef = useRef(0);
  const localSaveErrorRef = useRef(null);
  const localSavePendingSinceRef = useRef(null);
  const guestWebEditedRef = useRef(false);

  useEffect(() => {
    if (!guest) guestWebEditedRef.current = false;
    if (!data || isLoading) return;
    const now = Date.now();
    if (localSavePendingSinceRef.current === null) localSavePendingSinceRef.current = now;
    const failures = localSaveFailuresRef.current;
    const delay = failures > 0
      ? Math.min(30000, 1000 * (2 ** Math.min(failures - 1, 5)))
      : Math.min(500, Math.max(0, 5000 - (now - localSavePendingSinceRef.current)));
    const webGuest = guest && Platform.OS === 'web';
    const unloadWindow = webGuest && guestWebEditedRef.current && typeof window !== 'undefined' ? window : null;
    const protectLocalDraft = (event) => {
      const saveKey = `guest:${getScheduleDataFingerprint(dataRef.current)}`;
      if (lastLocalSaveFingerprintRef.current === saveKey) return;
      event.preventDefault();
      event.returnValue = true;
    };
    unloadWindow?.addEventListener('beforeunload', protectLocalDraft);
    let active = true;
    const persist = async () => {
      localSavePendingSinceRef.current = null;
      try {
        await saveLocalScheduleIfChanged(data, guest ? null : user?.uid || null);
        if (active) unloadWindow?.removeEventListener('beforeunload', protectLocalDraft);
        if (active && localSaveFailuresRef.current > 0) {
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
    // The browser can reload as soon as a guest edit appears. Start the journal write on commit.
    const immediate = webGuest && failures === 0;
    const timeoutId = immediate ? null : setTimeout(persist, delay);
    if (immediate) void persist();
    return () => {
      active = false;
      clearTimeout(timeoutId);
      unloadWindow?.removeEventListener('beforeunload', protectLocalDraft);
    };
  }, [data, isLoading, guest, user?.uid, saveLocalScheduleIfChanged, localSaveRetryAttempt]);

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
      navigationStyle: resolveNavigationStyle(devicePrefs.navigationStyle || baseGlobal.navigationStyle || getDefaultNavigationStyle()),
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

  const prevWidgetScheduleFingerprint = useRef(null);

  useEffect(() => {
    if (Platform.OS !== 'android' || isLoading) return;
    if (widgetScheduleId === undefined) return;

    const currentScheduleFingerprint = JSON.stringify([
      lang,
      guest ? null : user?.uid || null,
      widgetSchedule ? getScheduleDataFingerprint({ global: {}, schedules: [widgetSchedule] }) : null,
    ]);

    if (prevWidgetScheduleFingerprint.current !== currentScheduleFingerprint) {
      const timeoutId = setTimeout(() => {
        prevWidgetScheduleFingerprint.current = currentScheduleFingerprint;
        syncScheduleToWidget(widgetSchedule, lang, guest ? null : user?.uid || null);
      }, 0);
      return () => clearTimeout(timeoutId);
    }
  }, [widgetSchedule, widgetScheduleId, isLoading, lang, guest, user?.uid]);

  const selectWidgetSchedule = useCallback(async (scheduleId) => {
    const selected = activeSchedules.find((item) => item.id === scheduleId) || null;
    if (!selected) return;

    setWidgetScheduleId(scheduleId);
    await setWidgetSelectedScheduleId(scheduleId);
  }, [activeSchedules]);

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
        for (const file of dataRef.current?.global?.attachmentDeletionQueue || []) {
          if (cancelled || isCloudSavingRef.current || hasDirtyScheduleData(dataRef.current)) return;
          if (typeof file?.storagePath === 'string'
            && file.storagePath.startsWith(`users/${user.uid}/attachments/`)
            && !isCloudAttachmentReferenced(dataRef.current, file)) {
            const cloud = await getScheduleFromServer(user.uid);
            if (cancelled || isCloudSavingRef.current || hasDirtyScheduleData(dataRef.current)) return;
            const cloudIntent = cloud?.global?.attachmentDeletionQueue?.find((item) => item?.storagePath === file.storagePath);
            if (cloudIntent && !isCloudAttachmentReferenced(cloud, cloudIntent)) await deleteCloudAttachmentObject(file);
          }
          attachmentCleanupFailedRef.current = false;
          if (cancelled) return;
          setDataDraft((previous) => ({
            ...previous,
            global: {
              ...previous.global,
              attachmentDeletionQueue: (previous.global.attachmentDeletionQueue || [])
                .filter((item) => item?.storagePath !== file?.storagePath),
            },
          }));
        }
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
      navigationStyle: resolveNavigationStyle(devicePrefsRef.current.navigationStyle || currentPrev.global?.navigationStyle || getDefaultNavigationStyle()),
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

    if (nextGlobal.currentScheduleId && nextGlobal.currentScheduleId !== currentMerged.currentScheduleId) {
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
      const nextData = {
        ...prev,
        global: {
          ...prev.global,
          ...nextGlobal,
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

    if (fallbackId !== null) {
      syncDevicePrefsUpdate({ ...devicePrefsRef.current, currentScheduleId: fallbackId });
    }

    const nextData = {
      ...prev,
      global: nextGlobal,
      schedules: nextSchedules
    };
    await setDataDraft(nextData, { persistLocally: true });
  }, [setDataDraft, syncDevicePrefsUpdate]);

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

  const saveNow = useCallback(async (force = false) => {
    if (guest || !user || !dataRef.current || isSavingRef.current || conflictQueueRef.current.length > 0) return false;
    if (!isDirtyRef.current && force !== true) return true;

    const prev = dataRef.current;
    const isGlobalDirty = isSyncEntityDirty(prev.global);
    const dirtySchedules = (prev.schedules || []).filter(isSyncEntityDirty);

    if (!isGlobalDirty && dirtySchedules.length === 0) {
      updateIsDirty(false);
      return true;
    }

    let dataToSave = null;
    try {
      setIsSaving(true);
      isSavingRef.current = true;
      setIsCloudSaving(true);
      isCloudSavingRef.current = true;

      dataToSave = {
        ...(isGlobalDirty ? {
          global: {
            ...prev.global,
            language: prev.global?.language || lang || 'en',
          },
        } : {}),
        ...(dirtySchedules.length > 0 ? { schedules: dirtySchedules } : {}),
      };

      logSyncDiagnostic('cloud-save-start', {
        userId: user.uid,
        projectId: app?.options?.projectId || null,
        globalDirty: isGlobalDirty,
        dirtyScheduleIds: dirtySchedules.map((schedule) => schedule.id),
      });

      // Make the exact outgoing draft durable before attempting the network.
      // If local storage is unavailable, still try the cloud so there remains
      // at least one durable copy.
      try {
        await saveLocalScheduleIfChanged(prev, user.uid);
      } catch (localError) {
        setError(localError?.message || 'Unable to save local data');
      }
      await saveScheduleRecoverySnapshot(prev, user.uid, 'before-cloud-save').catch(() => {});

      const committed = await saveSchedule(user.uid, dataToSave, true);
      logSyncDiagnostic('cloud-save-committed', summarizeSyncData(committed));
      const currentData = dataRef.current || prev;
      const committedData = applyCommittedSync(currentData, prev, committed);
      dataRef.current = committedData;
      setData(committedData);
      updateIsDirty(hasDirtyScheduleData(committedData));
      setCloudSyncState('synced');

      let localBackupSaved = true;
      try {
        await saveLocalScheduleIfChanged(committedData, user.uid);
      } catch (localError) {
        localBackupSaved = false;
        // The cloud commit is already durable; retain the dirty/error signal so
        // the local journal can be repaired on the next state change.
        setError(localError?.message || 'Cloud saved, local backup failed');
      }
      if (localBackupSaved) setError(null);
      return true;

    } catch (e) {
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
      }
      updateIsDirty(true);

      // Preserve acknowledgements from writes that succeeded before a separate batch failed.
      if (e?.committed) {
        const currentData = dataRef.current || prev;
        const partiallyCommittedData = applyCommittedSync(
          currentData,
          prev,
          e.committed,
        );
        dataRef.current = partiallyCommittedData;
        setData(partiallyCommittedData);
        updateIsDirty(hasDirtyScheduleData(partiallyCommittedData));
        await saveLocalScheduleIfChanged(partiallyCommittedData, user.uid).catch(() => {});
      }

      if (isExpectedConflict) {
        try {
          const cloudData = await getScheduleFromServer(user.uid);
          const currentLocal = dataRef.current || prev;
          if (cloudData) {
            const resolution = resolveSyncConflict(currentLocal, cloudData);
            await saveScheduleRecoverySnapshot(
              currentLocal,
              user.uid,
              'transaction-conflict',
            ).catch(() => {});
            if (hasScheduleDataChanged(currentLocal, dataRef.current)) {
              deferCloudRefresh();
              return false;
            }
            if (hasScheduleDataChanged(currentLocal, resolution.mergedData)) {
              dataRef.current = resolution.mergedData;
              setData(resolution.mergedData);
              await saveLocalScheduleIfChanged(resolution.mergedData, user.uid);
            }
            conflictQueueRef.current = resolution.conflicts;
            setConflictQueue(resolution.conflicts);
            updateIsDirty(
              resolution.needsPushToCloud || hasDirtyScheduleData(resolution.mergedData),
            );
            setError(null);
          }
        } catch (conflictRefreshError) {
          setError(conflictRefreshError?.message || e?.message || 'Synchronization conflict');
        }
      }
      return false;
    } finally {
      setIsSaving(false);
      isSavingRef.current = false;
      setIsCloudSaving(false);
      isCloudSavingRef.current = false;
      if (deferredCloudRefreshRef.current) {
        deferredCloudRefreshRef.current = false;
        setDeferredCloudRefreshSeq((sequence) => sequence + 1);
      }
    }
  }, [user, guest, updateIsDirty, lang, saveLocalScheduleIfChanged, deferCloudRefresh]);

  // Keep debounce, the maximum wait and retries in one owner so UI timers or
  // ongoing edits cannot restart backoff or postpone a save indefinitely.
  useEffect(() => {
    if (!cloudSubscriptionUserId || !data || !isDirty) {
      autoSavePendingSinceRef.current = null;
      autoSaveRetryAtRef.current = 0;
      autoSaveFailureCountRef.current = 0;
      return undefined;
    }
    if (!isOnline || isCloudSaving || conflictQueue.length > 0) return undefined;

    const now = Date.now();
    if (autoSavePendingSinceRef.current === null) autoSavePendingSinceRef.current = now;
    const remainingWait = Math.max(0, 60000 - (now - autoSavePendingSinceRef.current));
    const delay = autoSaveFailureCountRef.current > 0
      ? Math.max(0, autoSaveRetryAtRef.current - now)
      : Math.min(2500, remainingWait);

    const timeoutId = setTimeout(async () => {
      if (
        !isDirtyRef.current ||
        isSavingRef.current ||
        isCloudSavingRef.current ||
        conflictQueueRef.current.length > 0
      ) {
        return;
      }

      autoSavePendingSinceRef.current = Date.now();
      const saved = await saveNow();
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
    data,
    isDirty,
    isOnline,
    isCloudSaving,
    conflictQueue.length,
    saveNow,
  ]);

  const safeLogout = useCallback(async () => {
    if (guest || !user) {
      if (guest && dataRef.current) {
        try {
          await saveLocalScheduleIfChanged(dataRef.current, null);
        } catch (localError) {
          setError(localError?.message || 'Logout cancelled because local data is not durable.');
          return false;
        }
      }
      await AsyncStorage.setItem("manual_logout", "true");
      await signOut(auth);
      return true;
    }

    let attempts = 0;
    while ((isSavingRef.current || isCloudSavingRef.current) && attempts < 50) {
      await new Promise(r => setTimeout(r, 200));
      attempts++;
    }

    if (isDirtyRef.current) {
      let localDurable = false;
      try {
        await saveLocalScheduleIfChanged(dataRef.current, user.uid);
        localDurable = true;
      } catch (localError) {
        setError(localError?.message || 'Unable to preserve data before logout');
      }
      const cloudDurable = await saveNow(true);

      if (!localDurable && cloudDurable !== true) {
        setError('Logout cancelled because unsaved data could not be preserved.');
        return false;
      }

      attempts = 0;
      while ((isSavingRef.current || isCloudSavingRef.current) && attempts < 50) {
        await new Promise(r => setTimeout(r, 200));
        attempts++;
      }
    }

    await AsyncStorage.setItem("manual_logout", "true");
    await signOut(auth);
    return true;
  }, [guest, user, saveNow, saveLocalScheduleIfChanged]);

  const reloadAllSchedules = useCallback(async () => {
    if (guest || !user || isLoading || loadedScopeKey !== user.uid) return;
    if (isCloudSavingRef.current || resetInProgressRef.current || conflictQueueRef.current.length > 0) {
      deferredCloudRefreshRef.current = true;
      return;
    }
    setCloudSyncState('syncing');
    try {
      const fetchedData = await getScheduleFromServer(user.uid);
      if (isCloudSavingRef.current || resetInProgressRef.current || conflictQueueRef.current.length > 0) {
        deferredCloudRefreshRef.current = true;
        return;
      }
      if (fetchedData) {
        const currentLocal = dataRef.current || await getLocalSchedule(user.uid);
        const { mergedData, needsPushToCloud, conflicts } = resolveSyncConflict(currentLocal, fetchedData);
        if (conflicts.length > 0) {
          await saveScheduleRecoverySnapshot(
            currentLocal,
            user.uid,
            'manual-refresh-conflict',
          ).catch(() => {});
          if (isCloudSavingRef.current || conflictQueueRef.current.length > 0 || hasScheduleDataChanged(currentLocal, dataRef.current)) {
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
              user.uid,
              'before-manual-cloud-merge',
            ).catch(() => {});
            if (isCloudSavingRef.current || conflictQueueRef.current.length > 0 || hasScheduleDataChanged(currentLocal, dataRef.current)) {
              deferCloudRefresh();
              return;
            }
            setData(mergedData);
            dataRef.current = mergedData;
            await saveLocalScheduleIfChanged(mergedData, user.uid);
          }
          updateIsDirty(needsPushToCloud || hasDirtyScheduleData(dataRef.current));
          if (needsPushToCloud) setPendingImmediateSave(true);
        }
      }
      setCloudSyncState('synced');
      setError(null);
    } catch (e) {
      setCloudSyncState(prevOnlineRef.current ? 'syncing' : 'offline');
      setError(e?.message || "Error");
    }
  }, [guest, user, isLoading, loadedScopeKey, updateIsDirty, saveLocalScheduleIfChanged, deferCloudRefresh]);

  useEffect(() => {
    if (deferredCloudRefreshSeq === 0 || guest || !user || conflictQueueRef.current.length > 0) {
      return;
    }
    reloadAllSchedules();
  }, [deferredCloudRefreshSeq, guest, user, reloadAllSchedules]);

  useEffect(() => {
    if (pendingImmediateSave && conflictQueue.length === 0) {
      setPendingImmediateSave(false);
      saveNow(true);
    }
  }, [pendingImmediateSave, conflictQueue.length, saveNow]);

  const refreshActiveLessonReminders = useCallback(() => {
    const activeSchedule = getActiveScheduleFromData(dataRef.current, devicePrefsRef.current);
    if (!activeSchedule) return;

    reconcileScheduleNotifications(activeSchedule, {
      lang: devicePrefsRef.current.language || dataRef.current?.global?.language || lang,
      notificationPreferences: dataRef.current?.global?.notificationPreferences,
    }).catch(() => {});
  }, [lang]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextAppState) => {
      if (nextAppState === "background" || nextAppState === "inactive") {
        if (dataRef.current) {
          saveLocalScheduleIfChanged(dataRef.current, guest ? null : user?.uid || null).catch(localError => {
            setError(localError?.message || 'Unable to save local data');
          });
        }
        if (isDirtyRef.current && isOnline && cloudSyncState === 'synced') {
          saveNow();
        }
      } else if (nextAppState === "active") {
        refreshActiveLessonReminders();
        // iOS may suspend Firestore listeners while the app is backgrounded.
        // Verify against the server on foreground so a missed remote conflict
        // resolution never requires a full application restart.
        if (
          user &&
          !guest &&
          isOnline &&
          !isCloudSavingRef.current &&
          conflictQueueRef.current.length === 0
        ) {
          reloadAllSchedules();
        }
      }
    });
    return () => subscription.remove();
  }, [isOnline, cloudSyncState, saveNow, refreshActiveLessonReminders, user, guest, reloadAllSchedules, saveLocalScheduleIfChanged]);

  const resetApplication = useCallback(async () => {
    if (resetInProgressRef.current) return false;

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
        // Persist the reset draft locally before touching the cloud. If the
        // network disappears mid-reset, both the pre-reset recovery copy and
        // the pending reset intent remain recoverable on this device.
        await saveLocalScheduleIfChanged(newData, user.uid);
        const authoritativeResetData = await resetUserSchedules(user.uid);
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
      updateIsDirty(hasDirtyScheduleData(dataRef.current));
      setError(e?.message || "Error");
      setCloudSyncState(prevOnlineRef.current ? 'syncing' : 'offline');
      return false;
    } finally {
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
  }, [user, updateIsDirty, syncDevicePrefsUpdate, saveLocalScheduleIfChanged]);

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
  }, [guest, updateIsDirty, user, saveLocalScheduleIfChanged, reloadAllSchedules]);

  const dataValue = useMemo(() => ({
    user,
    guest,
    schedule,
    // Preview colors reach renderers without entering the data or device preferences used for writes.
    global: accentPreview === null ? mergedGlobal : {
      ...mergedGlobal,
      theme: [mergedGlobal.theme[0], accentPreview],
    },
    savedAccent: mergedGlobal.theme[1] || 'blue',
    accentPreview,
    schedules: activeSchedules,
    deletedSchedules,
    widgetScheduleId,
    isLoading,
    isDevicePrefsReady,
    error,
    lang,
    isLangLoading,
  }), [user, guest, schedule, mergedGlobal, accentPreview, activeSchedules, deletedSchedules, widgetScheduleId, isLoading, isDevicePrefsReady, error, lang, isLangLoading]);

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
  );
};

const useRequiredScheduleContext = (context, hookName) => {
  const ctx = useContext(context);
  if (!ctx) throw new Error(`${hookName} must be used within ScheduleProvider`);
  return ctx;
};

export const useSchedule = () => useRequiredScheduleContext(ScheduleContext, "useSchedule");
export const useScheduleData = () => useRequiredScheduleContext(ScheduleDataContext, "useScheduleData");
export const useScheduleActions = () => useRequiredScheduleContext(ScheduleActionsContext, "useScheduleActions");
export const useScheduleSync = () => useRequiredScheduleContext(ScheduleSyncContext, "useScheduleSync");
export const useScheduleLayout = () => useRequiredScheduleContext(ScheduleLayoutContext, "useScheduleLayout");
