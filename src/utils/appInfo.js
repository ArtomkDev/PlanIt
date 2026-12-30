import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { nativeBuildVersion } from 'expo-application';

function appConfig() {
  // Metro supplies its own manifest to dev clients. The installed binary owns the build number.
  if (__DEV__ && Platform.OS !== 'web' && Constants.executionEnvironment !== ExecutionEnvironment.StoreClient) {
    const manifest = requireOptionalNativeModule('ExponentConstants')?.manifest;
    const embedded = typeof manifest === 'string' && manifest ? JSON.parse(manifest) : manifest;
    if (embedded?.extra?.build?.number) return embedded;
  }
  return Constants.expoConfig || {};
}

const { name = 'PlanIt', version, extra } = appConfig();
const { number, channel } = extra?.build || {};

export const APP_NAME = name;
export const APP_VERSION = version;
export const BUILD = { number, channel: __DEV__ ? 'development' : channel, native: nativeBuildVersion };
export const APP_VERSION_LABEL = version && number ? `${version} (${number})` : version;
export const PLATFORM_NAME = Platform.select({ ios: 'iOS', android: 'Android', web: 'Web' });
