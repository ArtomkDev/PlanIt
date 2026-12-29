import { orbitEnabled } from '../config/storeEdition.cjs';
import { Platform } from 'react-native';
import { app, auth } from '../config/firebase';
import { FIREBASE_DEVELOPMENT_PROJECT_ID } from '../config/firebaseProjects.cjs';
import { recordLog } from '../utils/appLog';

export const platformStore = { ios: 'app_store', android: 'play_store', web: 'paddle' }[Platform.OS];
const portalActions = ['manageWeb', 'methodsWeb', 'updatePaymentWeb', 'cancelWeb'];

const subscriptionLinks = {
  app_store: 'https://apps.apple.com/account/subscriptions',
  play_store: 'https://play.google.com/store/account/subscriptions',
};

export function subscriptionManagementUrl(account) {
  if (!orbitEnabled || account?.subscriptionStore !== platformStore) return;
  // Play's product-specific screen can dead-end when the active store account differs.
  return subscriptionLinks[account?.subscriptionStore];
}

export const premiumSandboxEnabled = orbitEnabled && process.env.EXPO_PUBLIC_PREMIUM_SANDBOX === 'true'
  && app.options.projectId === FIREBASE_DEVELOPMENT_PROJECT_ID;

export function requestAccountAccess(uid, signal, operation) {
  if (operation?.action === 'reviewAnnouncement') return postAccountRequest(uid, signal, 'reviewAnnouncement', operation);
  return postAccountRequest(uid, signal, operation ? 'manageAccountAccess' : 'getAccountPublicId', operation);
}

export async function requestPremiumAccess(uid, action, id, refund) {
  if (!orbitEnabled) throw new Error('store_unavailable');
  if ([...portalActions, 'refundPreview', 'requestRefund', 'prepareWeb', 'checkoutWeb', 'closeWeb'].includes(action) && platformStore !== 'paddle') {
    throw new Error('store_unavailable');
  }
  if ((action === 'checkoutNative' && id !== platformStore)
    || (['prepare', 'checkoutNative', 'closeNative'].includes(action) && platformStore === 'paddle')) {
    throw new Error('store_unavailable');
  }
  const accountAction = ['claimPlan', 'reserveOrbitWelcome', 'confirmOrbitWelcome'].includes(action);
  if (!accountAction && action !== 'trial' && action.startsWith('dev') !== premiumSandboxEnabled) {
    throw new Error('store_unavailable');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const withId = accountAction || ['cancelWeb', 'checkoutWeb', 'closeWeb', 'checkoutNative', 'closeNative'].includes(action);
    const body = action === 'requestRefund' ? { action, id, reason: refund.reason, renewal: refund.renewal } : withId ? { action, id } : { action };
    return await postAccountRequest(uid, controller.signal, 'premiumAccess', body);
  } finally {
    clearTimeout(timer);
  }
}

const refundReturnKey = 'planit_orbit_refund_return';

export function takeRefundReturn() {
  try {
    const expires = Number(window.sessionStorage.getItem(refundReturnKey));
    window.sessionStorage.removeItem(refundReturnKey);
    return expires > Date.now();
  } catch {
    return false;
  }
}

// Reserve the tab during the click, before authentication or the refund draft takes away user activation.
export function openPaddleTab() {
  if (platformStore !== 'paddle') throw new Error('store_unavailable');
  const tab = window.open('about:blank', '_blank');
  if (!tab || tab.closed) throw new Error('portal_blocked');
  tab.opener = null;
  return tab;
}

export async function manageWebSubscription(uid, action = 'manageWeb', transactionId, reservedTab) {
  if (!portalActions.includes(action)) throw new Error('portal_unavailable');
  const tab = reservedTab ?? openPaddleTab();
  try {
    const { url } = await requestPremiumAccess(uid, action, transactionId);
    const sandbox = app.options.projectId === FIREBASE_DEVELOPMENT_PROJECT_ID;
    const origin = sandbox ? 'https://sandbox-customer-portal.paddle.com' : 'https://customer-portal.paddle.com';
    const destination = new URL(url);
    if (destination.protocol !== 'https:' || destination.origin !== origin || destination.username || destination.password
      || (!sandbox && !destination.searchParams.get('token')) || auth.currentUser?.uid !== uid || tab.closed) {
      throw new Error('portal_unavailable');
    }
    tab.location.replace(destination.href);
    if (action === 'cancelWeb') {
      try {
        window.sessionStorage.setItem(refundReturnKey, String(Date.now() + 30 * 60_000));
      } catch {
        // The server checks for cancellation even when the browser blocks session storage.
      }
    }
  } catch (error) {
    tab.close();
    throw error;
  }
}

// Firebase's token methods don't accept an AbortSignal. The request deadline also covers this wait.
async function waitForToken(signal, read) {
  if (signal.aborted) throw new Error('request_aborted');
  let onAbort;
  const cancelled = new Promise((_, reject) => {
    onAbort = () => reject(new Error('request_aborted'));
    signal.addEventListener('abort', onAbort);
  });
  try {
    return await Promise.race([read(), cancelled]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

async function appCheckToken(signal) {
  try {
    const { getRecognitionToken } = require('./recognitionAppCheck');
    return await getRecognitionToken(signal);
  } catch (error) {
    if (signal.aborted) throw new Error('request_aborted');
    const failure = new Error('app_check');
    if (error?.code === 'appCheck/initial-throttle' || error?.code === 'appCheck/throttled') failure.reason = 'throttled';
    else if (error?.code === 'appCheck/recaptcha-error') failure.reason = 'recaptcha';
    else if (error?.message === 'verification_timeout') failure.reason = 'timeout';
    throw failure;
  }
}

export async function getAccountRequestHeaders(user, signal, { appCheck, forceRefresh = false }) {
  const [token, verification] = await waitForToken(signal, () => Promise.all([
    user.getIdToken(forceRefresh), appCheck && appCheckToken(signal),
  ]));
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  if (appCheck && !verification) throw new Error('app_check');
  if (appCheck) headers['X-Firebase-AppCheck'] = verification;
  return headers;
}

async function ownerClientInfo(signal) {
  const { getDeviceId, getDeviceInfo } = require('../utils/deviceService');
  const { osName, osVersion, osBuildId } = require('expo-device');
  const { nativeApplicationVersion, nativeBuildVersion } = require('expo-application');
  const { default: constants } = require('expo-constants');
  const { brand, model, platform } = getDeviceInfo();
  const deviceId = await waitForToken(signal, getDeviceId).catch(() => null);
  return encodeURIComponent(JSON.stringify({
    deviceId, brand, model, os: osName || platform, osVersion, osBuild: osBuildId,
    version: nativeApplicationVersion || constants.expoConfig?.version, build: nativeBuildVersion,
  }));
}

export const isCollaborationAction = action => [
  'requestEdit', 'grantEdit', 'setEditPermissions', 'denyEdit', 'revokeEdit', 'addClass', 'updateClass', 'deleteClass',
  'collaboration', 'createBackup', 'restoreBackup', 'deleteBackup',
].includes(action);

export async function postAccountRequest(uid, signal, endpoint, operation) {
  const user = auth.currentUser;
  if (!user || user.uid !== uid) throw new Error('account_changed');
  const ownerRequest = endpoint === 'manageAccountAccess' || endpoint === 'reviewAnnouncement';
  if (!orbitEnabled && (endpoint === 'premiumAccess' || ownerRequest)) throw new Error('store_unavailable');
  const collaboration = endpoint === 'liveSchedules' && isCollaborationAction(operation?.action);
  let headers;
  try {
    headers = await getAccountRequestHeaders(user, signal, { appCheck: ownerRequest || collaboration });
    if (ownerRequest) headers['X-PlanIt-Client'] = await ownerClientInfo(signal);
  } catch (error) {
    if (!signal.aborted && user === auth.currentUser) {
      recordLog('error', 'Request failed', { endpoint, stage: error?.message === 'app_check' ? 'app_check' : 'headers' });
    }
    throw error;
  }
  if (user !== auth.currentUser) throw new Error('account_changed');
  if (signal.aborted) throw new Error('request_aborted');
  return postOperation(user, signal, endpoint, operation, headers);
}

export function previewPublicSchedule(signal, code) {
  return postOperation(auth.currentUser, signal, 'liveSchedules', { action: 'preview', code }, { 'Content-Type': 'application/json' });
}

async function postOperation(user, signal, endpoint, operation, headers) {
  const url = 'https://europe-west1-' + app.options.projectId + '.cloudfunctions.net/' + endpoint;
  let response, data;
  try {
    response = await fetch(url, {
      method: 'POST', headers, body: JSON.stringify(operation ?? {}), signal,
    });
    data = response.ok ? await response.json() : await response.json().catch(() => null);
    if (user !== auth.currentUser) throw new Error('account_changed');
    if (!response.ok) throw Object.assign(new Error(data?.error || 'unavailable'), {
      status: response.status, limit: data?.limit,
    });
    if (signal.aborted) throw new Error('request_aborted');
    if (!operation && (typeof data.publicId !== 'string' || !data.publicId)) throw new Error('public_id_unavailable');
  } catch (error) {
    if (!signal.aborted && user === auth.currentUser) {
      const stage = !response ? 'network' : response.ok ? 'response' : 'http';
      recordLog('error', 'Request failed', { endpoint, stage, status: response?.status ?? null });
    }
    throw error;
  }
  if (!orbitEnabled && endpoint === 'getAccountPublicId') {
    const { publicId, restrictedUntil, accessRevision } = data;
    return { publicId, restrictedUntil, accessRevision, hasExternalRenewal: !!data.subscriptionStore };
  }
  return data;
}
