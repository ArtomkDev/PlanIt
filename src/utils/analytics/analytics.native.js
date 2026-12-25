import Constants, { ExecutionEnvironment } from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';

const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
const CONSENT_KEY = 'planit_mobile_analytics_v1';
const listeners = new Set();
let status = 'loading';

let analyticsModule = null;

if (!isExpoGo) {
  try {
    analyticsModule = require('@react-native-firebase/analytics');
  } catch (error) {
    console.warn('Firebase Analytics native module load failed:', error);
  }
}

function updateStatus(value) {
  status = value;
  for (const listener of listeners) listener();
}

async function setStorageConsent(granted) {
  return analyticsModule.setConsent(analyticsModule.getAnalytics(), {
    analytics_storage: granted,
    ad_storage: false,
    ad_user_data: false,
    ad_personalization: false,
  });
}

async function setCollection(enabled) {
  return analyticsModule.setAnalyticsCollectionEnabled(analyticsModule.getAnalytics(), enabled);
}

async function disable(clearGrant = true) {
  // Firebase persists its own collection flag across restarts.
  const results = await Promise.allSettled([
    setCollection(false),
    setStorageConsent(false),
    clearGrant && Promise.resolve().then(() => AsyncStorage.removeItem(CONSENT_KEY)),
  ]);
  const failed = results.find(result => result.status === 'rejected');
  updateStatus(failed ? 'error' : 'off');
  if (failed) throw failed.reason;
}

async function enable() {
  await setStorageConsent(true);
  await setCollection(true);
  updateStatus('on');
}

async function restore() {
  try {
    if (await AsyncStorage.getItem(CONSENT_KEY) === 'granted') return await enable();
  } catch {
    return disable();
  }
  await disable(false);
}

export const mobileAnalytics = analyticsModule ? {
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getStatus: () => status,
  async setEnabled(enabled) {
    if (enabled === false && (status === 'on' || status === 'error')) {
      updateStatus('saving');
      return disable();
    }
    if (enabled !== true || status !== 'off') return;
    updateStatus('saving');
    try {
      await AsyncStorage.setItem(CONSENT_KEY, 'granted');
      await enable();
    } catch (error) {
      await disable();
      throw error;
    }
  },
} : null;

if (mobileAnalytics) {
  restore().catch(() => console.warn('Could not disable Firebase Analytics.'));
}

export const trackEvent = async (eventName, params = {}) => {
  if (status !== 'on') return;

  try {
    await analyticsModule.logEvent(analyticsModule.getAnalytics(), eventName, params);
  } catch (error) {
    console.error('Analytics event error:', error);
  }
};

export const trackScreenView = screenName => trackEvent('screen_view', {
  screen_name: screenName,
  screen_class: screenName,
});
