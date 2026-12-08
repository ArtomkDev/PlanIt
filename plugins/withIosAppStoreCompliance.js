const { withAppDelegate, withInfoPlist } = require('@expo/config-plugins');

// expo-task-manager is used only by the Android widget push task in PlanIt, but
// its config plugin unconditionally adds `fetch` to iOS UIBackgroundModes.
// Stripping unused background modes avoids App Review Guideline 2.5.4 issues
// without affecting local reminders or user-visible APNs notifications.
const stripUnusedIosBackgroundFetch = (infoPlist) => {
  if (!Array.isArray(infoPlist.UIBackgroundModes)) {
    return infoPlist;
  }

  const remaining = infoPlist.UIBackgroundModes.filter((mode) => mode !== 'fetch');
  if (remaining.length === 0) {
    delete infoPlist.UIBackgroundModes;
  } else {
    infoPlist.UIBackgroundModes = remaining;
  }
  return infoPlist;
};

const ADMOB_IOS_PLIST_KEYS = [
  'GADApplicationIdentifier',
  'GADDelayAppMeasurementInit',
  'SKAdNetworkItems',
  'NSUserTrackingUsageDescription',
];

const stripIosAdMobPlistKeys = (infoPlist) => {
  for (const key of ADMOB_IOS_PLIST_KEYS) {
    delete infoPlist[key];
  }
  return infoPlist;
};

// Expo SDK 58 starts React Native in SceneDelegate, so @react-native-firebase/app's
// AppDelegate.swift anchor (`factory.startReactNative(`) no longer matches and skips
// `FirebaseApp.configure()`. Ensure Firebase initializes during app launch before any scene starts.
const ensureIosFirebaseConfigured = (contents) => {
  let patched = contents;
  if (!patched.includes('import FirebaseCore')) {
    const expoImport = /^([ \t]*(?:internal\s+)?import\s+Expo\b[^\r\n]*)/m;
    if (!expoImport.test(patched)) {
      throw new Error('Unable to find Expo import in AppDelegate.swift for Firebase initialization.');
    }
    patched = patched.replace(expoImport, '$1\nimport FirebaseCore');
  }
  if (patched.includes('FirebaseApp.configure()')) {
    return patched;
  }
  const superLaunchReturn = /^([ \t]*)return super\.application\(application, didFinishLaunchingWithOptions: launchOptions\)/m;
  if (!superLaunchReturn.test(patched)) {
    throw new Error('Unable to find didFinishLaunchingWithOptions return in AppDelegate.swift for FirebaseApp.configure().');
  }
  return patched.replace(
    superLaunchReturn,
    '$1FirebaseApp.configure()\n$1return super.application(application, didFinishLaunchingWithOptions: launchOptions)',
  );
};

const withIosAppStoreCompliance = (config, options = {}) => {
  config = withInfoPlist(config, (plistConfig) => {
    stripUnusedIosBackgroundFetch(plistConfig.modResults);
    if (options.stripAdMobKeys !== false) {
      stripIosAdMobPlistKeys(plistConfig.modResults);
    }
    return plistConfig;
  });

  config = withAppDelegate(config, (appDelegateConfig) => {
    if (appDelegateConfig.modResults.language === 'swift') {
      appDelegateConfig.modResults.contents = ensureIosFirebaseConfigured(
        appDelegateConfig.modResults.contents,
      );
    }
    return appDelegateConfig;
  });

  return config;
};

module.exports = withIosAppStoreCompliance;
module.exports.stripUnusedIosBackgroundFetch = stripUnusedIosBackgroundFetch;
module.exports.stripIosAdMobPlistKeys = stripIosAdMobPlistKeys;
module.exports.ensureIosFirebaseConfigured = ensureIosFirebaseConfigured;
