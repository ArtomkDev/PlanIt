import { orbitEnabled } from './src/config/storeEdition.cjs';
import fs from 'node:fs';
import path from 'node:path';
import pkg from './package.json';
import nativeEnglish from './src/locales/native/en.json';
import { getAndroidVersionCode } from './src/config/appVersion.cjs';
import { FIREBASE_DEVELOPMENT_PROJECT_ID, FIREBASE_PRODUCTION_PROJECT_ID } from './src/config/firebaseProjects.cjs';
import { WEB_APP_URL } from './src/config/website.cjs';
import { GOOGLE_DEMO_APP_IDS, isProductionAppId, isIosAdMobPair } from './src/config/adMob.cjs';
import skAdNetworkIds from './src/config/skAdNetworkIds.cjs';
import splash from './src/config/splash.cjs';
import { APP_ICONS } from './src/config/appIcons.cjs';
import { getBuildInfo } from './scripts/build-info.cjs';
import { checkReleaseAI } from './scripts/check-ai.cjs';

const forceTestAds = process.env.EXPO_PUBLIC_FORCE_TEST_ADS === 'true';
const activeBuildPlatform =
  process.env.EAS_BUILD_PLATFORM || process.env.PLANIT_BUILD_PLATFORM;
const includesPlatform = platform => !activeBuildPlatform || activeBuildPlatform === platform;
const build = getBuildInfo();
const versionCode = getAndroidVersionCode(pkg.version, { reservedCode: process.env.PLANIT_ANDROID_VERSION_CODE });
if (build.number && activeBuildPlatform === 'android'
  && !process.env.PLANIT_ANDROID_VERSION_CODE) {
  throw new Error('Missing Android version code for this PlanIt build.');
}

const normalizeHost = (value) => (value || '')
  .trim()
  .replace(/^https?:\/\//, '')
  .split('/')[0];
const firebaseProjectId = process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID?.trim();
if (firebaseProjectId === FIREBASE_PRODUCTION_PROJECT_ID && ['android', 'ios'].includes(activeBuildPlatform)
  && (build.number || process.env.__EXPO_CONFIG_MODE === 'production' || process.env.EAS_BUILD_PROFILE === 'production')) {
  checkReleaseAI(process.env, activeBuildPlatform);
}
const androidGoogleServicesFile =
  process.env.GOOGLE_SERVICES_FILE || './google-services.json';
const iosGoogleServicesFile =
  process.env.GOOGLE_SERVICE_INFO_PLIST || './GoogleService-Info.plist';

// .env.development switches `expo start` and dev-client builds to the
// development Firebase project; release commands run with NODE_ENV=production.
if (process.env.NODE_ENV === 'development' && firebaseProjectId === FIREBASE_PRODUCTION_PROJECT_ID) {
  throw new Error(
    `Development runs must not use the production Firebase project "${FIREBASE_PRODUCTION_PROJECT_ID}". `
    + 'Create .env.development from .env.example.',
  );
}
if (activeBuildPlatform === 'web' && process.env.NODE_ENV === 'development') {
  const dev = FIREBASE_DEVELOPMENT_PROJECT_ID;
  if (firebaseProjectId !== dev || process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN !== dev + '.firebaseapp.com'
    || process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET !== dev + '.firebasestorage.app') {
    throw new Error('Use the development Firebase project, Auth domain and Storage bucket in .env.development.');
  }
}

const iosBundleIdentifier = 'com.artomk.planit';
const nativeFirebaseFiles = [
  {
    platform: 'android',
    file: androidGoogleServicesFile,
    readProjectId: (contents) => JSON.parse(contents).project_info?.project_id,
  },
  {
    platform: 'ios',
    file: iosGoogleServicesFile,
    readProjectId: (contents) => contents.match(/<key>PROJECT_ID<\/key>\s*<string>([^<]+)<\/string>/)?.[1],
    readBundleId: (contents) => contents.match(/<key>BUNDLE_ID<\/key>\s*<string>([^<]+)<\/string>/)?.[1],
  },
];
for (const { platform, file, readProjectId, readBundleId } of nativeFirebaseFiles) {
  if (!includesPlatform(platform)) continue;
  const filePath = path.resolve(__dirname, file);
  if (!fs.existsSync(filePath)) continue;
  const contents = fs.readFileSync(filePath, 'utf8');
  if (firebaseProjectId) {
    const nativeProjectId = readProjectId(contents);
    if (nativeProjectId !== firebaseProjectId) {
      throw new Error(
        `${file} belongs to Firebase project "${nativeProjectId}", `
        + `but EXPO_PUBLIC_FIREBASE_PROJECT_ID is "${firebaseProjectId}".`,
      );
    }
  }
  if (readBundleId) {
    const nativeBundleId = readBundleId(contents);
    if (nativeBundleId !== iosBundleIdentifier) {
      throw new Error(
        `${file} belongs to iOS bundle "${nativeBundleId}", `
        + `but ios.bundleIdentifier is "${iosBundleIdentifier}".`,
      );
    }
  }
}

const firebaseAuthLinkHost = normalizeHost(
  process.env.EXPO_PUBLIC_FIREBASE_AUTH_LINK_DOMAIN
  || process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN
  || (firebaseProjectId ? `${firebaseProjectId}.firebaseapp.com` : ''),
);
const shareLinkHost = new URL(WEB_APP_URL).hostname;
const authLinkIntentFilters = firebaseAuthLinkHost ? [{
  action: 'VIEW',
  autoVerify: true,
  data: [
    {
      scheme: 'https',
      host: firebaseAuthLinkHost,
      pathPrefix: '/__/auth/links',
    },
    {
      scheme: 'https',
      host: firebaseAuthLinkHost,
      pathPrefix: '/password-reset',
    },
  ],
  category: ['BROWSABLE', 'DEFAULT'],
}] : [];

const shareLinkIntentFilters = [{
  action: 'VIEW',
  autoVerify: true,
  data: [{
    scheme: 'https',
    host: shareLinkHost,
    pathPrefix: '/share',
  }],
  category: ['BROWSABLE', 'DEFAULT'],
}];

const androidIconBackgroundColor = "#100F12";
const resolveAdMobAppId = (platform, configuredId) => {
  if (forceTestAds) return GOOGLE_DEMO_APP_IDS[platform];
  if (isProductionAppId(configuredId)) return configuredId;

  if (activeBuildPlatform === platform) {
    throw new Error(
      `A valid production AdMob App ID is required for ${platform}.`,
    );
  }

  // Expo also evaluates the other platform during single-platform commands.
  return GOOGLE_DEMO_APP_IDS[platform];
};

const androidAdMobAppId = resolveAdMobAppId(
  'android',
  process.env.EXPO_PUBLIC_ADMOB_ANDROID_APP_ID,
);
const iosAdMobAppId = resolveAdMobAppId(
  'ios',
  process.env.EXPO_PUBLIC_ADMOB_IOS_APP_ID,
);

if (activeBuildPlatform === 'ios' && !forceTestAds && !isIosAdMobPair(
  iosAdMobAppId,
  process.env.EXPO_PUBLIC_ADMOB_IOS_BANNER_ID,
  process.env.EXPO_PUBLIC_ADMOB_ANDROID_APP_ID,
  process.env.EXPO_PUBLIC_ADMOB_ANDROID_BANNER_ID,
)) {
  throw new Error('Set production AdMob iOS app and banner IDs from the same publisher, distinct from Android.');
}

export default {
  expo: {
    name: "PlanIt",
    slug: "PlanIt",
    locales: {
      en: "./src/locales/native/en.json",
      uk: "./src/locales/native/uk.json",
    },
    version: pkg.version,
    scheme: "planit",
    // iPhone stays in portrait; first iOS release targets iPhone only (supportsTablet: false).
    // The Android compliance plugin removes this restriction from MainActivity, so Android tablets rotate
    // and get the wide layout (see isLargeScreenDevice).
    orientation: "portrait",
    icon: "./assets/icon.png",
    userInterfaceStyle: "automatic",
    newArchEnabled: true,
    ios: {
      icon: {
        light: "./assets/icon.png",
        dark: "./assets/icon.png",
        tinted: "./assets/app-icons/classic-tinted.png",
      },
      supportsTablet: false,
      bundleIdentifier: iosBundleIdentifier,
      buildNumber: process.env.PLANIT_IOS_BUILD_NUMBER,
      appleTeamId: process.env.APPLE_TEAM_ID,
      entitlements: {
        'com.apple.developer.devicecheck.appattest-environment': 'production',
        "com.apple.developer.usernotifications.time-sensitive": true,
        "com.apple.security.application-groups": [`group.${iosBundleIdentifier}.widgets`],
      },
      userInterfaceStyle: "automatic",
      usesAppleSignIn: true,
      ...(includesPlatform('ios') && { googleServicesFile: iosGoogleServicesFile }),
      privacyManifests: {
        NSPrivacyTracking: false,
        NSPrivacyAccessedAPITypes: [
          {
            NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryFileTimestamp",
            NSPrivacyAccessedAPITypeReasons: ["C617.1"],
          },
          {
            NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryUserDefaults",
            NSPrivacyAccessedAPITypeReasons: ["CA92.1", "1C8F.1"],
          },
          {
            NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategorySystemBootTime",
            NSPrivacyAccessedAPITypeReasons: ["35F9.1"],
          },
        ],
      },
      associatedDomains: [
        `webcredentials:${firebaseProjectId === FIREBASE_DEVELOPMENT_PROJECT_ID ? 'planitflow-dev.firebaseapp.com' : shareLinkHost}`,
        ...(firebaseAuthLinkHost ? [`applinks:${firebaseAuthLinkHost}`] : []),
        `applinks:${shareLinkHost}`,
      ],
      infoPlist: {
        ...(orbitEnabled && process.env.PLANIT_TESTFLIGHT_STORE_TEST === 'true' && {
          PlanItTestFlightProduct: 'com.artomk.planit.premium.monthly',
        }),
        NSSpeechRecognitionUsageDescription: nativeEnglish.ios.NSSpeechRecognitionUsageDescription,
        NSMotionUsageDescription: nativeEnglish.ios.NSMotionUsageDescription,
        NSSupportsLiveActivities: true,
        CFBundleAllowMixedLocalizations: true,
        ITSAppUsesNonExemptEncryption: false,
        GOOGLE_ANALYTICS_DEFAULT_ALLOW_AD_STORAGE: false,
        GOOGLE_ANALYTICS_DEFAULT_ALLOW_AD_USER_DATA: false,
        GOOGLE_ANALYTICS_DEFAULT_ALLOW_AD_PERSONALIZATION_SIGNALS: false,
      }
    },
    android: {
      package: "com.artomk.planit",
      // The microphone is used only while the user dictates to the AI assistant.
      permissions: ["com.android.vending.BILLING", "android.permission.RECORD_AUDIO"],
      versionCode: versionCode,
      ...(includesPlatform('android') && { googleServicesFile: androidGoogleServicesFile }),
      intentFilters: [
        ...authLinkIntentFilters,
        ...shareLinkIntentFilters,
      ],
      // Attachments are photos only, and overlays are needed only by the debug
      // dev client, whose own manifest keeps SYSTEM_ALERT_WINDOW.
      blockedPermissions: [
        "android.permission.READ_MEDIA_IMAGES",
        "android.permission.READ_MEDIA_VIDEO",
        "android.permission.SYSTEM_ALERT_WINDOW",
      ],
      adaptiveIcon: {
        foregroundImage: "./assets/adaptive-icon.png",
        backgroundColor: androidIconBackgroundColor
      },
      userInterfaceStyle: "automatic"
    },
    web: {
      bundler: "metro",
      output: "single",
      favicon: "./assets/favicon.png"
    },
    extra: {
      eas: {
        projectId: "c405e09d-0c69-44bd-859a-d6123086964f"
      },
      build,
    },
    owner: "artomk",
    // Native configuration changes must not share an OTA runtime with older
    // binaries. Each app version gets its own compatible update runtime.
    runtimeVersion: {
      policy: "appVersion"
    },
    updates: {
      ...(!orbitEnabled && { enabled: false }),
      url: "https://u.expo.dev/c405e09d-0c69-44bd-859a-d6123086964f"
    },
    plugins: [
      ["expo-splash-screen", splash],
      [
        "expo-build-properties",
        {
          "ios": {
            "useFrameworks": "static",
            "forceStaticLinking": [
              "RNFBApp",
              "RNFBAnalytics",
              "RNFBCrashlytics",
              "RNGoogleMobileAds"
            ]
          },
          "android": {
            "kotlinVersion": "2.3.20",
            "enableMinifyInReleaseBuilds": true,
            "enableShrinkResourcesInReleaseBuilds": true,
            "extraProguardRules": [
              "# Flatten obfuscated classes into the root package and let R8 widen",
              "# member access so more identifiers can be renamed, merged and inlined.",
              "-allowaccessmodification",
              "-repackageclasses ''",
              "# Keep crash lines mappable (mapping.txt is uploaded to Crashlytics)",
              "# while hiding the real source file names.",
              "-keepattributes SourceFile,LineNumberTable",
              "-renamesourcefileattribute SourceFile",
              "# Drop verbose native logging from the release binary.",
              "-assumenosideeffects class android.util.Log {",
              "    public static *** v(...);",
              "    public static *** d(...);",
              "    public static *** i(...);",
              "}"
            ].join("\n")
          }
        }
      ],
      "expo-localization",
      ["expo-notifications", {
        icon: "./assets/app-icons/sunset-monochrome.png",
        sounds: ["./assets/sounds/planit.wav"],
        enableBackgroundRemoteNotifications: true,
      }],
      "expo-background-task",
      ["expo-navigation-bar", { "enforceContrast": false }],
      "expo-status-bar",
      "expo-image",
      [
        "expo-image-picker",
        {
          "photosPermission": nativeEnglish.ios.NSPhotoLibraryUsageDescription,
          "cameraPermission": nativeEnglish.ios.NSCameraUsageDescription,
          "microphonePermission": nativeEnglish.ios.NSMicrophoneUsageDescription
        }
      ],
      "expo-document-picker",
      "expo-sharing",
      "@react-native-google-signin/google-signin",
      "expo-apple-authentication",
      "@bacons/apple-targets",
      "./plugins/withClassActivity",
      "@react-native-community/datetimepicker",
      [
        "react-native-google-mobile-ads",
        {
          "androidAppId": androidAdMobAppId,
          "iosAppId": iosAdMobAppId,
          "delayAppMeasurementInit": true,
          "skAdNetworkItems": skAdNetworkIds
        }
      ],
      "@react-native-firebase/app",
      "@react-native-firebase/app-check",
      [
        "@react-native-firebase/analytics",
        {
          "ios": {
            "withoutAdIdSupport": true
          }
        }
      ],
      "@react-native-firebase/crashlytics",
      [
        "react-native-android-widget",
        {
          "widgets": [
            {
              "name": "ScheduleWidget",
              "label": "@string/planit_widget_label",
              "minWidth": "150dp",
              "minHeight": "110dp",
              "resizeMode": "horizontal|vertical"
            }
          ]
        }
      ],
      [
        "./plugins/withAlternateAppIcons",
        APP_ICONS.filter(({ nativeName }) => nativeName).map(({ id, nativeName, hasBackgroundImage, hasDistinctDark }) => ({
          name: nativeName,
          ios: {
            light: `./assets/app-icons/${id}.png`,
            dark: `./assets/app-icons/${hasDistinctDark ? `${id}-dark` : id}.png`,
            tinted: `./assets/app-icons/${id}-tinted.png`,
          },
          android: {
            foregroundImage: `./assets/app-icons/${id}-adaptive.png`,
            monochromeImage: `./assets/app-icons/${id}-monochrome.png`,
            ...(hasBackgroundImage
              ? { backgroundImage: `./assets/app-icons/${id}-background.png` }
              : { backgroundColor: androidIconBackgroundColor }),
          },
        })),
      ],
      "./plugins/withWidgetUpdateScheduler",
      "./plugins/withRestoreCredentials",
      "./plugins/withAndroidPlayCompliance",
      "./plugins/withIosAppStoreCompliance"
    ]
  }
};
