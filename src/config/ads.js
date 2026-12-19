import { Platform } from 'react-native';
import { GOOGLE_DEMO_BANNER_IDS, isIosAdMobPair, isProductionBannerId } from './adMob.cjs';

const useTestAds = __DEV__ || process.env.EXPO_PUBLIC_FORCE_TEST_ADS === 'true';
const hideAdsForScreenshots = __DEV__ && process.env.EXPO_PUBLIC_HIDE_ADS === 'true';

function getBannerId() {
  if (hideAdsForScreenshots) return null;
  if (useTestAds) return Platform.select(GOOGLE_DEMO_BANNER_IDS) ?? null;

  const androidBannerId = process.env.EXPO_PUBLIC_ADMOB_ANDROID_BANNER_ID;
  if (Platform.OS === 'android' && isProductionBannerId(androidBannerId)) return androidBannerId;

  const iosBannerId = process.env.EXPO_PUBLIC_ADMOB_IOS_BANNER_ID;
  if (Platform.OS === 'ios' && isIosAdMobPair(
    process.env.EXPO_PUBLIC_ADMOB_IOS_APP_ID,
    iosBannerId,
    process.env.EXPO_PUBLIC_ADMOB_ANDROID_APP_ID,
    androidBannerId,
  )) return iosBannerId;

  return null;
}

export const AD_UNITS = { BANNER: getBannerId() };
