import { AppState, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { APP_ICONS } from '../config/appIcons.cjs';
import { logCrashlyticsError } from '../utils/analytics/crashlytics';

// Optional so web and development clients built before the module was added keep working.
const native = requireOptionalNativeModule('ExpoAlternateAppIcons');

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

export async function setAppIcon(id) {
  const icon = APP_ICONS.find(item => item.id === id);
  if (!supportsAppIcons || !icon) throw new Error('Unavailable app icon');
  const isActive = icon.nativeName === (native.getAppIconName() ?? null);
  if (Platform.OS !== 'android') {
    if (!isActive) await native.setAlternateAppIcon(icon.nativeName);
    return;
  }
  pendingAndroidIcon = isActive ? undefined : icon.nativeName;
  if (isActive) stopWaitingForBackground();
  else if (!appStateSubscription) appStateSubscription = AppState.addEventListener('change', applyPendingAndroidIcon);
}
