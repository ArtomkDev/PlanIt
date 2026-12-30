import { AppState, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { APP_ICONS } from '../config/appIcons.cjs';
import { logCrashlyticsError } from '../utils/analytics/crashlytics';

// Android and older iOS dev clients use the library's bridge.
const iosIcons = Platform.OS === 'ios' ? requireOptionalNativeModule('PlanItAppIcon') : null;
const native = iosIcons ?? requireOptionalNativeModule('ExpoAlternateAppIcons');
// Metro can serve the Orbit catalog to 0.3.0 clients whose Info.plist only lists free icons.
const legacyFreeIconsOnly = Platform.OS === 'ios' && !iosIcons
  && requireOptionalNativeModule('ExpoApplication')?.nativeApplicationVersion === '0.3.0';
const IOS_ICON_TIMEOUT_MS = 10000;

export const supportsAppIcons = !!native?.supportsAlternateIcons
  && typeof native.getAppIconName === 'function'
  && typeof native.setAlternateAppIcon === 'function';

// Android finishes the running activity when its launcher alias is disabled, so the switch waits
// until PlanIt goes to the background. `undefined` means no switch is waiting.
let pendingAndroidIcon;
let appStateSubscription = null;
const failureListeners = new Set();

export function onAppIconSwitchError(listener) {
  failureListeners.add(listener);
  return () => failureListeners.delete(listener);
}

const toIconId = nativeName => (
  APP_ICONS.find(icon => icon.nativeName === (nativeName ?? null)) ?? APP_ICONS[0]
).id;

const stopWaitingForBackground = () => {
  appStateSubscription?.remove();
  appStateSubscription = null;
};

export function cancelPendingPremiumIcon() {
  if (pendingAndroidIcon === undefined || !APP_ICONS.some(icon => icon.nativeName === pendingAndroidIcon && icon.premium)) return;
  pendingAndroidIcon = undefined;
  stopWaitingForBackground();
}

const applyPendingAndroidIcon = async (state) => {
  if (state !== 'background' || pendingAndroidIcon === undefined) return;
  const nativeName = pendingAndroidIcon;
  pendingAndroidIcon = undefined;
  stopWaitingForBackground();
  try {
    await native.setAlternateAppIcon(nativeName);
    // The Android module can resolve with the requested name even if the alias was missing.
    if ((native.getAppIconName() ?? null) !== nativeName) {
      throw new Error('Launcher did not enable the requested app icon');
    }
  } catch (error) {
    logCrashlyticsError(error, 'app-icon-switch');
    for (const listener of failureListeners) listener();
  }
};

export const getAppIconId = () => {
  if (!supportsAppIcons) return APP_ICONS[0].id;
  return toIconId(pendingAndroidIcon !== undefined ? pendingAndroidIcon : native.getAppIconName());
};

// UIKit can update alternateIconName after the callback, even on a busy-system error.
const retryableIconErrors = new Set(['NSPOSIXErrorDomain:35', 'ERR_ICON_INACTIVE', 'EAGAIN', '35']);
if (!iosIcons) {
  retryableIconErrors.add('ERR_UNEXPECTED');
  retryableIconErrors.add('ERR_UNEXPECTED_EXCEPTION');
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let iosRequestPending = false;

async function requestIosIcon(nativeName, finished) {
  // A previous screen can unmount while UIKit is still presenting its alert.
  if (iosRequestPending) throw new Error('An iOS icon change is already in progress');
  iosRequestPending = true;
  // A missing UIKit callback must not leave the entire window blocked.
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('iOS icon change timed out')), IOS_ICON_TIMEOUT_MS);
    });
    await Promise.race([native.setAlternateAppIcon(nativeName), timeout]);
    // The new bridge confirms UIKit accepted the request. Poll for the name instead of
    // asking for another alert. Older bridges can resolve even if nothing was applied.
    const checks = iosIcons ? 8 : 1;
    for (let i = 0; i < checks && !finished(); i++) await wait(250);
  } finally {
    iosRequestPending = false;
    clearTimeout(timer);
  }
}

async function switchIosIcon(nativeName, signal) {
  const finished = () => signal?.aborted || (native.getAppIconName() ?? null) === nativeName;
  let failure;
  let inactiveMs = 0;
  let retriedBusyAlert = false;
  for (const delay of [0, 500, 1000, 2000]) {
    if (delay) await wait(delay);
    // System alerts can keep the app inactive across several retry intervals.
    while (AppState.currentState === 'inactive' && inactiveMs < IOS_ICON_TIMEOUT_MS) {
      if (finished()) return;
      await wait(250);
      inactiveMs += 250;
    }
    if (finished()) return;
    if (AppState.currentState !== 'active') break;
    try {
      await requestIosIcon(nativeName, finished);
      if (finished()) return;
      failure = new Error('iOS did not apply the requested icon');
      if (iosIcons) break;
    } catch (error) {
      if (finished()) return;
      failure = error;
      if (!retryableIconErrors.has(String(error?.code)) || AppState.currentState === 'background') break;
      if (error.code === 'NSPOSIXErrorDomain:35') {
        if (retriedBusyAlert) break;
        retriedBusyAlert = true;
      }
    }
  }
  if (retryableIconErrors.has(String(failure?.code)) && AppState.currentState === 'active') {
    await wait(250);
    if (finished()) return;
  }
  const error = failure ?? new Error('App must be active to change the icon');
  logCrashlyticsError(error, 'app-icon-switch');
  throw error;
}

export async function setAppIcon(id, isPremium = false, signal) {
  const icon = APP_ICONS.find(item => item.id === id);
  if (!supportsAppIcons || !icon || (icon.premium && !isPremium)) throw new Error('Unavailable app icon');
  if (legacyFreeIconsOnly && icon.premium) {
    throw Object.assign(new Error('Orbit icons are missing from this build'), { code: 'ERR_ICON_MISSING' });
  }
  if (Platform.OS !== 'android') return switchIosIcon(icon.nativeName, signal);
  const isActive = icon.nativeName === (native.getAppIconName() ?? null);
  pendingAndroidIcon = isActive ? undefined : icon.nativeName;
  if (isActive) stopWaitingForBackground();
  else if (!appStateSubscription) appStateSubscription = AppState.addEventListener('change', applyPendingAndroidIcon);
}
