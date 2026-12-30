import {
  doc,
  setDoc,
  updateDoc,
  getDocs,
  collection,
  onSnapshot,
  getDoc,
  runTransaction,
  writeBatch,
  deleteField,
  serverTimestamp,
} from "firebase/firestore";
import { db, auth } from "../config/firebase";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Device from "expo-device";
import { AppState, Platform } from "react-native";
import { randomUUID } from "expo-crypto";
import { signOut } from "firebase/auth";
import {
  createLoginNotification,
  getCurrentDevicePushRegistration,
  getUserNotificationContext,
  syncDevicePushRegistration,
} from "../services/notificationService";
import { hasEnabledNotificationType } from "./notificationPreferences";
import { getDeviceActivity, getDevicePresentation } from "./devicePresentation";

import { normalizeLanguage } from "./i18n";
import { getDevicePrefs } from "./storage";

let isAccountBeingDeleted = false;
const UNKNOWN_IP = "Unknown IP";
const ENDED_AUTH_SESSION_CODES = new Set([
  "auth/user-token-expired", "auth/invalid-user-token", "auth/user-disabled", "auth/user-not-found",
]);
const PUBLIC_IP_ENDPOINT = "https://api.ipify.org?format=json";
const PUBLIC_IP_TIMEOUT_MS = 3500;
const INSTALLATION_ID_STORAGE_KEY = "planit_installation_id_v1";
const INSTALLATION_ID_RE = /^[a-zA-Z0-9_-]{16,96}$/;
const DEVICE_INACTIVITY_EXPIRY_MS = 180 * 24 * 60 * 60 * 1000;
const DEVICE_WRITE_BATCH_LIMIT = 450;
const LOGOUT_REVOCATION_TIMEOUT_MS = 3500;
let installationIdPromise = null;
let signingOutUser = null;

export const DEVICE_STATUS = Object.freeze({
  ACTIVE: "active",
  REVOKED: "revoked",
  EXPIRED: "expired",
});

const revokedDeviceRecord = (
  reason = "user",
  status = DEVICE_STATUS.REVOKED
) => ({
  status,
  revokedAt: serverTimestamp(),
  revokedReason: reason,
});

const revokeDeviceRefsInChunks = async (
  deviceRefs,
  reason = "user",
  status = DEVICE_STATUS.REVOKED,
) => {
  for (let offset = 0; offset < deviceRefs.length; offset += DEVICE_WRITE_BATCH_LIMIT) {
    const batch = writeBatch(db);
    deviceRefs
      .slice(offset, offset + DEVICE_WRITE_BATCH_LIMIT)
      .forEach((deviceRef) => {
        batch.set(deviceRef, revokedDeviceRecord(reason, status));
      });
    await batch.commit();
  }
};

const expireInactiveDevices = async (devicesSnap, currentDeviceId, nowMs = Date.now()) => {
  const staleDevices = [];

  devicesSnap.docs.forEach((deviceSnap) => {
    if (deviceSnap.id === currentDeviceId) return;
    const device = deviceSnap.data() || {};
    if ((device.status || DEVICE_STATUS.ACTIVE) !== DEVICE_STATUS.ACTIVE) return;
    const lastActivityAt = getDeviceActivity(device);
    if (lastActivityAt <= 0 || nowMs - lastActivityAt < DEVICE_INACTIVITY_EXPIRY_MS) return;

    staleDevices.push(deviceSnap);
  });

  await revokeDeviceRefsInChunks(
    staleDevices.map((deviceSnap) => deviceSnap.ref),
    "inactivity",
    DEVICE_STATUS.EXPIRED,
  );
};

export function setIgnoreDeviceRemoval(status) {
  isAccountBeingDeleted = status;
}

const loadOrCreateInstallationId = async () => {
  const stored = await AsyncStorage.getItem(INSTALLATION_ID_STORAGE_KEY);
  if (stored && INSTALLATION_ID_RE.test(stored)) return stored;

  const installationId = randomUUID();
  await AsyncStorage.setItem(INSTALLATION_ID_STORAGE_KEY, installationId);
  const persisted = await AsyncStorage.getItem(INSTALLATION_ID_STORAGE_KEY);
  if (!persisted || !INSTALLATION_ID_RE.test(persisted)) {
    throw new Error("Could not persist the installation ID.");
  }
  return persisted;
};

export async function getDeviceId() {
  if (!installationIdPromise) {
    const loading = Platform.OS === "web" && globalThis.navigator?.locks?.request
      ? navigator.locks.request(INSTALLATION_ID_STORAGE_KEY, loadOrCreateInstallationId)
      : loadOrCreateInstallationId();
    installationIdPromise = loading.catch((error) => {
      installationIdPromise = null;
      throw error;
    });
  }
  return installationIdPromise;
}

const boundedText = (value, fallback, maxLength) => {
  const normalized = typeof value === "string" && value.trim() ? value.trim() : fallback;
  return normalized.slice(0, maxLength);
};

export function getDeviceInfo() {
  if (Platform.OS === "web") {
    return {
      name: boundedText(navigator.userAgent, "Web Browser", 512),
      platform: "Web",
      brand: "Web",
      model: "Browser",
    };
  }
  const modelName = Device.modelName?.trim();
  const genericAppleModel = Platform.OS === "ios" && (!modelName || /^(iPhone|iPad|iPod|Unknown)$/i.test(modelName));
  const model = genericAppleModel ? Device.modelId || modelName : modelName;
  return {
    name: boundedText(model, "Unknown Device", 120),
    platform: boundedText(Device.osName, Platform.OS === "ios" ? "iOS" : "Android", 40),
    brand: boundedText(Device.brand, "Unknown", 80),
    model: boundedText(model, "Unknown", 120),
  };
}

export async function getPublicIpAddress() {
  const abortController = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timeoutId;
  try {
    const timeoutPromise = new Promise((resolve) => {
      timeoutId = setTimeout(() => {
        abortController?.abort();
        resolve(UNKNOWN_IP);
      }, PUBLIC_IP_TIMEOUT_MS);
    });

    const fetchPromise = fetch(PUBLIC_IP_ENDPOINT, {
      headers: { Accept: "application/json" },
      ...(abortController ? { signal: abortController.signal } : {}),
    })
      .then(async (response) => {
        if (!response.ok) return UNKNOWN_IP;
        const data = await response.json();
        const ip = typeof data?.ip === "string" ? data.ip.trim() : "";
        return ip || UNKNOWN_IP;
      })
      .catch(() => UNKNOWN_IP);

    const ipAddress = await Promise.race([fetchPromise, timeoutPromise]);
    return ipAddress || UNKNOWN_IP;
  } catch (error) {
    return UNKNOWN_IP;
  } finally {
    clearTimeout(timeoutId);
  }
}

const revokedSessionError = (deviceId) => Object.assign(
  new Error("This device session has been revoked."),
  { code: "device/revoked", deviceId },
);

export async function registerDevice(userId, options = {}) {
  const currentUser = auth.currentUser;
  const isCurrent = () => auth.currentUser === currentUser && currentUser !== signingOutUser
    && !isAccountBeingDeleted && (options.isCurrentSession?.() ?? true);
  if (!userId || currentUser?.uid !== userId || !isCurrent()) return;

  const deviceId = await getDeviceId();
  const ref = doc(db, "users", userId, "devices", deviceId);
  const existingSnap = await getDoc(ref);
  const existingData = existingSnap.data() || {};
  const existingStatus = existingData.status || DEVICE_STATUS.ACTIVE;
  const isBlocked = existingStatus === DEVICE_STATUS.REVOKED
    || existingStatus === DEVICE_STATUS.EXPIRED;

  if (isBlocked && options.allowReactivation !== true) {
    throw revokedSessionError(deviceId);
  }

  const deviceInfo = getDeviceInfo();
  const ipAddress = await getPublicIpAddress();
  if (!isCurrent()) return;
  const shouldCreateLoginNotification = options.createLoginNotification === true;
  const notificationContext = await getUserNotificationContext(userId);
  const notificationPreferences = notificationContext.notificationPreferences || {};
  const devicePrefs = await getDevicePrefs();
  const language = normalizeLanguage(devicePrefs?.language || options.lang || notificationContext.language);
  if (!isCurrent()) return;
  const shouldRequestPushPermissions = options.requestNotificationPermissions === true
    || (
      options.requestNotificationPermissions !== false
      && Platform.OS !== "web"
      && hasEnabledNotificationType(notificationPreferences, Platform.OS)
    );
  const pushRegistration = await getCurrentDevicePushRegistration({
    request: shouldRequestPushPermissions,
    isCurrent,
  });

  if (!isCurrent()) return;
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!isCurrent()) return;
    const device = snapshot.data() || {};
    // A revocation during permission prompts or a transaction retry wins over this sign-in.
    if (device.status && device.status !== DEVICE_STATUS.ACTIVE
      && (!isBlocked || !device.revokedAt?.isEqual(existingData.revokedAt))) {
      throw revokedSessionError(deviceId);
    }
    const now = serverTimestamp();
    const update = {
      ...deviceInfo,
      ...pushRegistration,
      language,
      status: DEVICE_STATUS.ACTIVE,
      lastSeenAt: now,
      lastIpAddress: ipAddress,
      lastIpUpdatedAt: now,
      revokedAt: deleteField(),
      revokedReason: deleteField(),
    };
    if (!device.createdAt) update.createdAt = now;
    if (!device.lastLogin || shouldCreateLoginNotification) update.lastLogin = now;
    transaction.set(ref, update, { merge: true });
  });

  if (!isCurrent()) return;
  if (shouldCreateLoginNotification) {
    try {
      await createLoginNotification(userId, {
        deviceId,
        deviceName: getDevicePresentation(deviceInfo, language).title,
        platform: deviceInfo.platform,
        ipAddress,
        lang: language,
        notificationPreferences,
        sourceExpoPushToken: pushRegistration?.expoPushToken,
        metadata: {
          brand: deviceInfo.brand || null,
          model: deviceInfo.model || null,
        },
      });
      if (isCurrent()) await updateDoc(ref, { lastLoginNotificationAt: serverTimestamp() });
    } catch (error) {
      console.error(error);
    }
  }

  if (!isCurrent()) return;
  const devicesRef = collection(db, "users", userId, "devices");
  try {
    await expireInactiveDevices(await getDocs(devicesRef), deviceId);
  } catch {
    // Attempt email-change revocation even if the inactivity scan failed.
  }

  if (isCurrent()) {
    try {
      const userRef = doc(db, "users", userId);
      const userSnap = await getDoc(userRef);

      if (userSnap.exists()) {
        const userData = userSnap.data();

        if (
          isCurrent() && userData.pendingEmail
          && currentUser.email
          && String(userData.pendingEmail).toLowerCase() === currentUser.email.toLowerCase()
        ) {
          const currentDevicesSnap = await getDocs(devicesRef);
          if (!isCurrent()) return;
          const otherActiveDeviceRefs = currentDevicesSnap.docs
            .filter((deviceSnap) => (
              deviceSnap.id !== deviceId
              && (deviceSnap.data()?.status || DEVICE_STATUS.ACTIVE) === DEVICE_STATUS.ACTIVE
            ))
            .map((deviceSnap) => deviceSnap.ref);

          await revokeDeviceRefsInChunks(otherActiveDeviceRefs, "email_change");
          await setDoc(userRef, { pendingEmail: deleteField() }, { merge: true });
        }
      }
    } catch (error) {
      console.error(error);
    }
  }
}

let lastScheduleSubscription;

export async function syncScheduleSubscription(userId, subscription) {
  const user = auth.currentUser;
  if (!user?.emailVerified || user.uid !== userId || user === signingOutUser || isAccountBeingDeleted) return;
  const key = JSON.stringify(subscription);
  const deviceId = await getDeviceId();
  if (auth.currentUser !== user || user === signingOutUser || isAccountBeingDeleted) return;
  if (lastScheduleSubscription?.user === user && lastScheduleSubscription.key === key) {
    return lastScheduleSubscription.request;
  }
  const ref = doc(db, 'users', userId, 'devices', deviceId);
  const request = updateDoc(ref, { scheduleSync: subscription });
  lastScheduleSubscription = { user, key, request };
  try {
    await request;
  } catch (error) {
    if (lastScheduleSubscription?.request === request) lastScheduleSubscription = null;
    throw error;
  }
}

export async function syncWidgetPushRegistration(userId, scheduleId, token) {
  const user = auth.currentUser;
  if (Platform.OS !== 'android' || !user || user.uid !== userId || user === signingOutUser || isAccountBeingDeleted) return;
  const deviceId = await getDeviceId();
  const ref = doc(db, 'users', userId, 'devices', deviceId);
  return runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (auth.currentUser !== user || user === signingOutUser || isAccountBeingDeleted || !snapshot.exists()) return false;
    const device = snapshot.data();
    if (device.status !== DEVICE_STATUS.ACTIVE) return false;
    const widgetPushToken = scheduleId ? token : null;
    const widgetScheduleId = scheduleId || null;
    if ((device.widgetPushToken || null) === widgetPushToken
      && (device.widgetScheduleId || null) === widgetScheduleId) return true;
    transaction.update(ref, { widgetPushToken, widgetScheduleId });
    return true;
  }, { maxAttempts: 1 });
}

export async function listenForDeviceRemoval(userId, onRemoved, onAccessChange) {
  const user = auth.currentUser;
  if (!userId || user?.uid !== userId) return () => {};
  
  const deviceId = await getDeviceId();
  const ref = doc(db, "users", userId, "devices", deviceId);
  let active = true;
  const isCurrentSession = () => active && auth.currentUser === user && signingOutUser !== user;
  const handleRemoval = () => {
    if (isCurrentSession() && !isAccountBeingDeleted) onRemoved();
  };
  const signOutCurrentSession = () => {
    if (isCurrentSession() && !isAccountBeingDeleted) signOut(auth).catch(console.error);
  };

  const unsubscribeDevice = onSnapshot(ref, (docSnap) => {
    if (!isCurrentSession()) return;

    if (!docSnap.exists()) return;
    const status = docSnap.data()?.status || DEVICE_STATUS.ACTIVE;
    if (status !== DEVICE_STATUS.ACTIVE) handleRemoval();
  }, (error) => {
    if (error.code !== 'permission-denied') {
      console.error(error);
    }
  });

  const userRef = doc(db, "users", userId);
  const PENDING_EMAIL_POLL_MAX_MS = 15 * 60 * 1000;
  let checkInterval = null;
  let isChecking = false;
  let pendingEmail = null;
  let pendingEmailStartedAt = 0;

  const stopPendingEmailPolling = () => {
    if (checkInterval) {
      clearInterval(checkInterval);
      checkInterval = null;
    }
  };

  const runPendingEmailCheck = async (forceOnce = false) => {
    if (isChecking || !isCurrentSession()) return;
    const currentUser = auth.currentUser;
    const expectedEmail = pendingEmail;
    if (!expectedEmail || !currentUser) return;
    if (!forceOnce && Date.now() - pendingEmailStartedAt >= PENDING_EMAIL_POLL_MAX_MS) {
      stopPendingEmailPolling();
      return;
    }
    if (!forceOnce && (AppState?.currentState === "background" || AppState?.currentState === "inactive")) return;
    isChecking = true;
    try {
      await currentUser.reload();
      if (
        isCurrentSession() && pendingEmail === expectedEmail &&
        currentUser.email?.toLowerCase() === expectedEmail.toLowerCase()
      ) {
        stopPendingEmailPolling();
        signOutCurrentSession();
      }
    } catch (error) {
      if (ENDED_AUTH_SESSION_CODES.has(error?.code)) {
        stopPendingEmailPolling();
        signOutCurrentSession();
      }
    } finally {
      isChecking = false;
    }
  };

  const startPendingEmailPolling = () => {
    if (checkInterval || !pendingEmail || !isCurrentSession()) return;
    if (Date.now() - pendingEmailStartedAt >= PENDING_EMAIL_POLL_MAX_MS) return;
    if (AppState?.currentState === "background" || AppState?.currentState === "inactive") return;
    checkInterval = setInterval(runPendingEmailCheck, 4000);
  };

  const appStateSubscription = typeof AppState?.addEventListener === "function"
    ? AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        if (pendingEmail) {
          if (Date.now() - pendingEmailStartedAt < PENDING_EMAIL_POLL_MAX_MS) {
            startPendingEmailPolling();
          }
          runPendingEmailCheck(true);
        }
      } else {
        stopPendingEmailPolling();
      }
    })
    : null;

  const unsubscribeSecurity = onSnapshot(userRef, (docSnap) => {
    if (!isCurrentSession()) return;

    const nextPendingEmail = docSnap.exists() ? docSnap.data()?.pendingEmail : null;
    if (nextPendingEmail) {
      if (nextPendingEmail !== pendingEmail) {
        pendingEmail = nextPendingEmail;
        pendingEmailStartedAt = Date.now();
      }
      startPendingEmailPolling();
    } else {
      pendingEmail = null;
      pendingEmailStartedAt = 0;
      stopPendingEmailPolling();
    }
  }, (error) => {
    if (error.code !== 'permission-denied') {
      console.error(error);
    }
  });

  const unsubscribeRevocation = onSnapshot(
    doc(db, "account_security", userId),
    { includeMetadataChanges: true },
    async (snapshot) => {
      if (!isCurrentSession() || snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
      const { minAuthTime = 0, accessRevision = 0, restrictedUntil = 0, quotaRevision = 0 } = snapshot.data() ?? {};
      onAccessChange?.(accessRevision, restrictedUntil, quotaRevision);
      if (!Number.isInteger(minAuthTime)) return;
      try {
        const { claims } = await user.getIdTokenResult();
        const { auth_time: authTime, restoreAuthTime, firebase } = claims;
        const restored = firebase?.sign_in_provider === 'custom' || restoreAuthTime !== undefined;
        if (!Number.isInteger(authTime) || authTime < minAuthTime
          || (restored && (!Number.isInteger(restoreAuthTime) || restoreAuthTime < minAuthTime))) {
          handleRemoval();
        }
      } catch (error) {
        if (ENDED_AUTH_SESSION_CODES.has(error?.code)) handleRemoval();
      }
    },
    (error) => {
      if (error.code !== 'permission-denied') console.error(error);
    },
  );

  return () => {
    active = false;
    unsubscribeDevice();
    unsubscribeSecurity();
    unsubscribeRevocation();
    appStateSubscription?.remove?.();
    stopPendingEmailPolling();
  };
}

export async function getDevices(userId) {
  if (!userId) return [];
  const devicesRef = collection(db, "users", userId, "devices");
  const snap = await getDocs(devicesRef);
  return snap.docs
    .map((d) => ({ ...d.data(), id: d.id }))
    .filter((device) => (device.status || DEVICE_STATUS.ACTIVE) === DEVICE_STATUS.ACTIVE);
}

async function revokeDevice(user, deviceId, reason) {
  const ref = doc(db, "users", user.uid, "devices", deviceId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (auth.currentUser !== user || !snapshot.exists()) return;
    if (reason === "logout" && signingOutUser !== user) return;
    if ((snapshot.data().status || DEVICE_STATUS.ACTIVE) === DEVICE_STATUS.ACTIVE) {
      transaction.set(ref, revokedDeviceRecord(reason));
    }
  });
}

export async function removeDevice(userId, deviceId) {
  const user = auth.currentUser;
  if (!userId || user?.uid !== userId || !deviceId || deviceId === (await getDeviceId())) {
    throw new Error("Invalid device session.");
  }
  await revokeDevice(user, deviceId, "user");
}

export async function signOutCurrentDevice(userId) {
  const user = auth.currentUser;
  if (!userId || user?.uid !== userId || signingOutUser === user) return false;
  signingOutUser = user;
  let timeout;
  try {
    try {
      await Promise.race([
        getDeviceId().then((id) => revokeDevice(user, id, "logout")),
        new Promise((resolve) => { timeout = setTimeout(resolve, LOGOUT_REVOCATION_TIMEOUT_MS); }),
      ]);
    } catch (error) {
      // Local logout must remain available if Firestore is unreachable.
      if (error?.code !== "unavailable") console.error(error);
    }
    if (auth.currentUser !== user) return !auth.currentUser;
    await signOut(auth);
    return true;
  } finally {
    clearTimeout(timeout);
    if (signingOutUser === user) signingOutUser = null;
  }
}

export async function revokeAllDeviceSessions(userId) {
  const user = auth.currentUser;
  if (!user || user.uid !== userId) throw new Error('The active session changed.');
  const projectId = auth.app.options.projectId?.trim();
  if (!/^[a-z][a-z0-9-]+$/.test(projectId || '')) {
    throw Object.assign(new Error('Session revocation is unavailable.'), { code: 'device/service-unavailable' });
  }
  const token = await user.getIdToken();
  if (auth.currentUser !== user) throw new Error('The active session changed.');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 35_000);
  try {
    const response = await fetch(`https://europe-west1-${projectId}.cloudfunctions.net/revokeAccountSessions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    if (response.status !== 204) {
      throw Object.assign(new Error('Could not revoke account sessions.'), {
        code: response.status === 401 ? 'device/sign-in-required' : 'device/service-unavailable',
      });
    }
    if (auth.currentUser === user) await signOut(auth);
  } finally {
    clearTimeout(timeout);
  }
}

export async function syncCurrentDeviceLanguage(userId, language) {
  if (!userId) return;
  const deviceId = await getDeviceId();
  const ref = doc(db, "users", userId, "devices", deviceId);
  const snapshot = await getDoc(ref);
  if (!snapshot.exists()) return;
  const device = snapshot.data();
  const normalizedLanguage = normalizeLanguage(language);
  if ((device.status || DEVICE_STATUS.ACTIVE) !== DEVICE_STATUS.ACTIVE || device.language === normalizedLanguage) return;
  await updateDoc(ref, { language: normalizedLanguage });
}

export async function refreshCurrentDevicePushRegistration(userId, options = {}) {
  const user = auth.currentUser;
  const isCurrent = () => auth.currentUser === user && signingOutUser !== user && !isAccountBeingDeleted;
  if (!user?.emailVerified || user.uid !== userId || !isCurrent()) return null;

  const deviceId = await getDeviceId();
  if (!isCurrent()) return null;
  return syncDevicePushRegistration(userId, deviceId, { ...options, isCurrent });
}
