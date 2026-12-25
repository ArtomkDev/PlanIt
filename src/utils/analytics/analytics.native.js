import Constants, { ExecutionEnvironment } from 'expo-constants';

const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

let analyticsModule = null;

if (!isExpoGo) {
  try {
    analyticsModule = require('@react-native-firebase/analytics');
  } catch (error) {
    console.warn('Firebase Analytics native module load failed:', error);
  }
}

export const trackEvent = async (eventName, params = {}) => {
  if (isExpoGo || !analyticsModule) return;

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
