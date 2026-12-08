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
  Timestamp,
} from "firebase/firestore";
import { db, auth } from "../config/firebase";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Device from "expo-device";
import { AppState, Platform } from "react-native";
import * as Crypto from "expo-crypto";
import { signOut } from "firebase/auth";
import {
  createLoginNotification,
  getCurrentDevicePushRegistration,
  getUserNotificationContext,
  syncDevicePushRegistration,
} from "../services/notificationService";
import { hasEnabledNotificationType } from "./notificationPreferences";
import { timestampToMs } from "./scheduleTime";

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
let installationIdPromise = null;

export const DEVICE_STATUS = Object.freeze({
  ACTIVE: "active",
  REVOKED: "revoked",
  EXPIRED: "expired",
});

const createDeviceRevocationPatch = (
  reason = "user",
  status = DEVICE_STATUS.REVOKED
) => ({
  status,
  revokedAt: serverTimestamp(),
  revokedReason: reason,
  expoPushToken: deleteField(),
  widgetPushToken: deleteField(),
  widgetScheduleId: deleteField(),
  pushPermissionStatus: deleteField(),
  pushTokenPlatform: deleteField(),
  pushTokenUpdatedAt: deleteField(),
  pushTokenError: deleteField(),
  lastIpAddress: deleteField(),
  lastIpUpdatedAt: deleteField(),
  lastSyncTime: deleteField(),
  name: deleteField(),
  platform: deleteField(),
  brand: deleteField(),
  model: deleteField(),
  createdAt: deleteField(),
  lastLogin: deleteField(),
  lastSeenAt: deleteField(),
  lastLoginNotificationAt: deleteField(),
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
        batch.set(deviceRef, createDeviceRevocationPatch(reason, status), { merge: true });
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
    const lastActivityAt = Math.max(
      timestampToMs(device.lastSeenAt) || 0,
      timestampToMs(device.lastLogin) || 0,
      timestampToMs(device.lastSyncTime) || 0,
    );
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

const createInstallationId = async () => {
  if (typeof Crypto.randomUUID === "function") {
    return Crypto.randomUUID();
  }

  const entropy = `${Date.now()}-${Math.random()}-${Platform.OS}-${Device.modelName || "device"}`;
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, entropy);
  return `installation_${digest.slice(0, 48)}`;
};

const loadOrCreateInstallationId = async () => {
  const stored = await AsyncStorage.getItem(INSTALLATION_ID_STORAGE_KEY);
  if (stored && INSTALLATION_ID_RE.test(stored)) return stored;

  const installationId = await createInstallationId();
  try {
    await AsyncStorage.setItem(INSTALLATION_ID_STORAGE_KEY, installationId);
  } catch (error) {}
  return installationId;
};

export async function getDeviceId() {
  if (!installationIdPromise) {
    installationIdPromise = loadOrCreateInstallationId().catch((error) => {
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
  return {
    name: boundedText(Device.deviceName, "Unknown Device", 512),
    platform: boundedText(Device.osName, "Unknown", 40),
    brand: boundedText(Device.brand, "Unknown", 80),
    model: boundedText(Device.modelName, "Unknown", 120),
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

export async function registerDevice(userId, options = {}) {
  if (!userId) return;

  const deviceId = await getDeviceId();
  const ref = doc(db, "users", userId, "devices", deviceId);
  const existingSnap = await getDoc(ref);
  const existingData = existingSnap.exists() ? existingSnap.data() || {} : {};
  const existingStatus = existingData.status || DEVICE_STATUS.ACTIVE;
  const isBlocked = existingStatus === DEVICE_STATUS.REVOKED
    || existingStatus === DEVICE_STATUS.EXPIRED;

  if (isBlocked && options.allowReactivation !== true) {
    const error = new Error("This device session has been revoked.");
    error.code = "device/revoked";
    error.deviceId = deviceId;
    throw error;
  }

  const deviceInfo = getDeviceInfo();
  const now = Timestamp.now();
  const ipAddress = await getPublicIpAddress();
  const shouldCreateLoginNotification = options.createLoginNotification === true;
  const notificationContext = await getUserNotificationContext(userId);
  const notificationPreferences = notificationContext.notificationPreferences || {};
  const devicePrefs = await getDevicePrefs();
  const language = normalizeLanguage(devicePrefs?.language || options.lang || notificationContext.language);
  const shouldRequestPushPermissions = options.requestNotificationPermissions === true
    || (
      options.requestNotificationPermissions !== false
      && Platform.OS !== "web"
      && hasEnabledNotificationType(notificationPreferences)
    );
  let loginNotificationAt = null;
  const pushRegistration = await getCurrentDevicePushRegistration({
    request: shouldRequestPushPermissions,
  });

  if (shouldCreateLoginNotification) {
    try {
      await createLoginNotification(userId, {
        deviceId,
        deviceName: deviceInfo.name,
        platform: deviceInfo.platform,
        ipAddress,
        createdAt: now,
        lang: language,
        notificationPreferences,
        sourceExpoPushToken: pushRegistration?.expoPushToken,
        metadata: {
          brand: deviceInfo.brand || null,
          model: deviceInfo.model || null,
        },
      });
      loginNotificationAt = now;
    } catch (error) {
      console.error(error);
    }
  }

  const deviceUpdate = {
    ...deviceInfo,
    language,
    status: DEVICE_STATUS.ACTIVE,
    lastLogin: now,
    lastSeenAt: now,
    lastIpAddress: ipAddress,
    lastIpUpdatedAt: now,
    revokedAt: deleteField(),
    revokedReason: deleteField(),
  };

  if (!existingSnap.exists() || !existingData.createdAt) {
    deviceUpdate.createdAt = now;
  }

  if (loginNotificationAt) {
    deviceUpdate.lastLoginNotificationAt = loginNotificationAt;
  }

  if (pushRegistration) {
    Object.assign(deviceUpdate, pushRegistration);
  }
  
  await setDoc(ref, deviceUpdate, { merge: true });
  const devicesRef = collection(db, "users", userId, "devices");
  try {
    await expireInactiveDevices(await getDocs(devicesRef), deviceId);
  } catch {
    // Attempt email-change revocation even if the inactivity scan failed.
  }

  const currentUser = auth.currentUser;
  if (currentUser) {
    try {
      const userRef = doc(db, "users", userId);
      const userSnap = await getDoc(userRef);

      if (userSnap.exists()) {
        const userData = userSnap.data();

        if (
          userData.pendingEmail
          && currentUser.email
          && String(userData.pendingEmail).toLowerCase() === currentUser.email.toLowerCase()
        ) {
          const currentDevicesSnap = await getDocs(devicesRef);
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

export async function syncWidgetPushRegistration(userId, scheduleId, token) {
  if (Platform.OS !== 'android' || auth.currentUser?.uid !== userId) return;
  const deviceId = await getDeviceId();
  const ref = doc(db, 'users', userId, 'devices', deviceId);
  return runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (auth.currentUser?.uid !== userId || !snapshot.exists()) return false;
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

export async function listenForDeviceRemoval(userId, onRemoved) {
  const user = auth.currentUser;
  if (!userId || user?.uid !== userId) return () => {};
  
  const deviceId = await getDeviceId();
  const ref = doc(db, "users", userId, "devices", deviceId);
  let active = true;
  const isCurrentSession = () => active && auth.currentUser === user;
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
      const minAuthTime = snapshot.data()?.minAuthTime;
      if (!Number.isInteger(minAuthTime)) return;
      try {
        const { claims } = await user.getIdTokenResult();
        const authTime = claims.auth_time;
        if (authTime < minAuthTime || (claims.restoreAuthTime ?? authTime) < minAuthTime) handleRemoval();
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
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((device) => (device.status || DEVICE_STATUS.ACTIVE) === DEVICE_STATUS.ACTIVE);
}

export async function removeDevice(userId, deviceId) {
  if (!userId || !deviceId) return;
  const ref = doc(db, "users", userId, "devices", deviceId);
  await setDoc(ref, createDeviceRevocationPatch("user"), { merge: true });
}

export async function revokeAllDeviceSessions(userId) {
  const user = auth.currentUser;
  const projectId = process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;
  if (!user || user.uid !== userId || !/^[a-z][a-z0-9-]+$/.test(projectId || '')) {
    throw new Error('Session revocation is unavailable.');
  }
  const token = await user.getIdToken();
  if (auth.currentUser !== user) throw new Error('The active session changed.');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(`https://europe-west1-${projectId}.cloudfunctions.net/revokeAccountSessions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error('Could not revoke account sessions.');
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
  if (!userId) return null;

  const deviceId = await getDeviceId();
  return syncDevicePushRegistration(userId, deviceId, options);
}
