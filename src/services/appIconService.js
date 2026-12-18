import { AppState, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { APP_ICONS } from '../config/appIcons.cjs';
import { logCrashlyticsError } from '../utils/analytics/crashlytics';

// Optional so web and development clients built before the module was added keep working.
const native = requireOptionalNativeModule('ExpoAlternateAppIcons');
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
const retryableIconErrors = new Set(['ERR_UNEXPECTED', 'ERR_UNEXPECTED_EXCEPTION', 'EAGAIN', '35']);
async function switchIosIcon(nativeName, signal) {
  const finished = () => signal?.aborted || (native.getAppIconName() ?? null) === nativeName;
  let failure;
  for (const delay of [0, 500, 1000, 2000]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    if (finished()) return;
    if (AppState.currentState === 'background') break;
    if (AppState.currentState !== 'active') continue;
    let timer;
    try {
      // A missing UIKit callback must not leave the entire window blocked.
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('iOS icon change timed out')), IOS_ICON_TIMEOUT_MS);
      });
      await Promise.race([native.setAlternateAppIcon(nativeName), timeout]);
    } catch (error) {
      if (finished()) return;
      failure = error;
      if (!retryableIconErrors.has(String(error?.code)) || AppState.currentState === 'background') break;
      continue;
    } finally {
      clearTimeout(timer);
    }
    if (finished()) return;
    await new Promise(resolve => setTimeout(resolve, 250));
    if (finished()) return;
    failure = new Error('iOS did not apply the requested icon');
  }
  const error = failure ?? new Error('App must be active to change the icon');
  logCrashlyticsError(error, 'app-icon-switch');
  throw error;
}

export async function setAppIcon(id, isPremium = false, signal) {
  const icon = APP_ICONS.find(item => item.id === id);
  if (!supportsAppIcons || !icon || (icon.premium && !isPremium)) throw new Error('Unavailable app icon');
  if (Platform.OS !== 'android') return switchIosIcon(icon.nativeName, signal);
  const isActive = icon.nativeName === (native.getAppIconName() ?? null);
  pendingAndroidIcon = isActive ? undefined : icon.nativeName;
  if (isActive) stopWaitingForBackground();
  else if (!appStateSubscription) appStateSubscription = AppState.addEventListener('change', applyPendingAndroidIcon);
}
