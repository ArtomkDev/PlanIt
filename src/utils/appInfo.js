import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { nativeBuildVersion } from 'expo-application';

const { name = 'PlanIt', version, extra } = Constants.expoConfig || {};
const { number, channel } = extra?.build || {};

export const APP_NAME = name;
export const APP_VERSION = version;
export const BUILD = { number, channel: __DEV__ ? 'development' : channel, native: nativeBuildVersion };
export const APP_VERSION_LABEL = version && number ? `${version} (${number})` : version;
export const PLATFORM_NAME = Platform.select({ ios: 'iOS', android: 'Android', web: 'Web' });
