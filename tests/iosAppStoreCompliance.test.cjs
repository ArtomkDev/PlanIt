const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { runEasBuildPreInstall } = require('../scripts/eas-build-pre-install.cjs');
const {
  ensureIosFirebaseConfigured,
  patchIosFirebaseConfigScript,
  stripIosAdMobPlistKeys,
  stripUnusedIosBackgroundFetch,
} = require('../plugins/withIosAppStoreCompliance.js');
const reactNativeConfig = require('../react-native.config.js');

const createTempProject = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planit-ios-readiness-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('eas-build-pre-install copies only GoogleService-Info.plist on iOS and ignores Android json', (t) => {
  const root = createTempProject(t);
  const srcJson = path.join(root, 'secret-android.json');
  const srcPlist = path.join(root, 'secret-ios.plist');
  fs.writeFileSync(srcJson, '{"project_info":{"project_id":"planit-hub"}}');
  fs.writeFileSync(srcPlist, '<plist><dict><key>PROJECT_ID</key><string>planit-hub</string></dict></plist>');

  const result = runEasBuildPreInstall({
    projectRoot: root,
    env: {
      EAS_BUILD_PLATFORM: 'ios',
      GOOGLE_SERVICES_JSON: srcJson,
      GOOGLE_SERVICE_INFO_PLIST: srcPlist,
    },
  });

  assert.deepEqual(result, { platform: 'ios', copied: 'GoogleService-Info.plist' });
  assert.equal(fs.existsSync(path.join(root, 'google-services.json')), false);
  assert.equal(fs.readFileSync(path.join(root, 'GoogleService-Info.plist'), 'utf8'), fs.readFileSync(srcPlist, 'utf8'));
});

test('eas-build-pre-install preserves Android google-services.json copy and ignores iOS plist on Android', (t) => {
  const root = createTempProject(t);
  const srcJson = path.join(root, 'secret-android.json');
  const srcPlist = path.join(root, 'secret-ios.plist');
  fs.writeFileSync(srcJson, '{"project_info":{"project_id":"planit-hub"}}');
  fs.writeFileSync(srcPlist, '<plist />');

  const result = runEasBuildPreInstall({
    projectRoot: root,
    env: {
      EAS_BUILD_PLATFORM: 'android',
      GOOGLE_SERVICES_JSON: srcJson,
      GOOGLE_SERVICE_INFO_PLIST: srcPlist,
    },
  });

  assert.deepEqual(result, { platform: 'android', copied: 'google-services.json' });
  assert.equal(fs.existsSync(path.join(root, 'GoogleService-Info.plist')), false);
  assert.equal(fs.readFileSync(path.join(root, 'google-services.json'), 'utf8'), fs.readFileSync(srcJson, 'utf8'));
});

test('eas-build-pre-install is a safe no-op when target file equals source or env vars are missing', (t) => {
  const root = createTempProject(t);
  const existingPlist = path.join(root, 'GoogleService-Info.plist');
  fs.writeFileSync(existingPlist, '<plist />');

  assert.deepEqual(
    runEasBuildPreInstall({
      projectRoot: root,
      env: { EAS_BUILD_PLATFORM: 'ios', GOOGLE_SERVICE_INFO_PLIST: './GoogleService-Info.plist' },
    }),
    { platform: 'ios', copied: null },
  );
  assert.deepEqual(
    runEasBuildPreInstall({
      projectRoot: root,
      env: { EAS_BUILD_PLATFORM: 'ios' },
    }),
    { platform: 'ios', copied: null },
  );
});

test('withIosAppStoreCompliance strips unused fetch background mode and AdMob plist keys', () => {
  const fetchOnly = {
    UIBackgroundModes: ['fetch'],
    GADApplicationIdentifier: 'ca-app-pub-3940256099942544~1458002511',
    GADDelayAppMeasurementInit: true,
    SKAdNetworkItems: [{ SKAdNetworkIdentifier: 'example.skadnetwork' }],
    NSUserTrackingUsageDescription: 'unused',
    CFBundleDisplayName: 'PlanIt',
  };
  stripUnusedIosBackgroundFetch(fetchOnly);
  stripIosAdMobPlistKeys(fetchOnly);
  assert.equal('UIBackgroundModes' in fetchOnly, false);
  assert.equal('GADApplicationIdentifier' in fetchOnly, false);
  assert.equal('GADDelayAppMeasurementInit' in fetchOnly, false);
  assert.equal('SKAdNetworkItems' in fetchOnly, false);
  assert.equal('NSUserTrackingUsageDescription' in fetchOnly, false);
  assert.equal(fetchOnly.CFBundleDisplayName, 'PlanIt');

  const mixed = { UIBackgroundModes: ['fetch', 'remote-notification'] };
  stripUnusedIosBackgroundFetch(mixed);
  assert.deepEqual(mixed.UIBackgroundModes, ['remote-notification']);
});

test('withIosAppStoreCompliance ensures FirebaseApp.configure() runs in SDK 58 Swift AppDelegate', () => {
  const sdk58AppDelegate = `internal import Expo
import React

@main
class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {
  public override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }
}
`;

  const patched = ensureIosFirebaseConfigured(sdk58AppDelegate);
  assert.match(patched, /internal import Expo\nimport FirebaseCore\n/);
  assert.match(
    patched,
    /    FirebaseApp\.configure\(\)\n    return super\.application\(application, didFinishLaunchingWithOptions: launchOptions\)/,
  );
  assert.match(patched, /RNFBAppCheckModule\.sharedInstance\(\)\n    FirebaseApp\.configure\(\)/);
  assert.equal(ensureIosFirebaseConfigured(patched), patched);
  assert.equal(ensureIosFirebaseConfigured(patched.replace('    RNFBAppCheckModule.sharedInstance()\n', '')), patched);

  const afterRnFirebasePartialPatch = sdk58AppDelegate.replace(
    'internal import Expo',
    'internal import Expo\nimport FirebaseCore',
  );
  assert.equal(ensureIosFirebaseConfigured(afterRnFirebasePartialPatch), patched);

  assert.throws(
    () => ensureIosFirebaseConfigured('internal import Expo\nclass AppDelegate {}\n'),
    /didFinishLaunchingWithOptions/,
  );
});

test('the iOS Firebase build script reads Hosting config from a file instead of Ruby source', () => {
  const firebasePackage = require.resolve('@react-native-firebase/app/package.json');
  const script = fs.readFileSync(path.join(path.dirname(firebasePackage), 'ios_config.sh'), 'utf8');
  const patched = patchIosFirebaseConfigScript(script);

  assert.doesNotMatch(patched, /_JSON_OUTPUT_RAW|JSON\.parse\('\$/);
  assert.match(patched, /JSON\.parse\(File\.read\(ARGV(?:\[0\]|\.fetch\(0\))\)\)/);
  assert.match(patched, /getFirebaseJsonKeyValue "app_data_collection_default_enabled"/);
  assert.match(patched, /python3 -c .*sys\.argv\[1\].*"\$_SEARCH_RESULT"/);
  assert.equal(patchIosFirebaseConfigScript(patched), patched);
});

test('react-native.config.js excludes react-native-google-mobile-ads on iOS only', () => {
  assert.equal(reactNativeConfig.dependencies['react-native-google-mobile-ads'].platforms.ios, null);
  assert.equal(reactNativeConfig.dependencies['react-native-google-mobile-ads'].platforms.android, undefined);
});

test('app.config.js, package.json, and eas.json maintain iOS release readiness without AdMob or iPad', () => {
  const appConfigSource = fs.readFileSync(path.resolve(__dirname, '../app.config.js'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf8'));
  const eas = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../eas.json'), 'utf8'));

  assert.equal(pkg.scripts['eas-build-pre-install'], 'node scripts/eas-build-pre-install.cjs');
  assert.match(appConfigSource, /const iosAdsEnabled = false;/);
  assert.match(appConfigSource, /supportsTablet:\s*false/);
  assert.doesNotMatch(appConfigSource, /UISupportedInterfaceOrientations~ipad/);
  assert.doesNotMatch(appConfigSource, /UIRequiresFullScreen/);
  assert.match(appConfigSource, /ITSAppUsesNonExemptEncryption:\s*false/);
  assert.match(appConfigSource, /"useFrameworks":\s*"static"/);
  assert.match(appConfigSource, /"forceStaticLinking":\s*\[[\s\S]*"RNFBApp"[\s\S]*"RNFBAnalytics"[\s\S]*"RNFBCrashlytics"/);
  assert.match(appConfigSource, /"@react-native-firebase\/analytics"[\s\S]*"withoutAdIdSupport":\s*true/);
  assert.match(appConfigSource, /"\.\/plugins\/withIosAppStoreCompliance"/);

  assert.equal(eas.build['ios-simulator'].environment, 'preview');
  assert.equal(eas.build['ios-simulator'].ios.simulator, true);
  assert.equal(eas.build['ios-simulator'].ios.env.USE_FRAMEWORKS, 'static');
  assert.equal(eas.build['ios-simulator'].env.EXPO_PUBLIC_FORCE_TEST_ADS, 'true');
  assert.equal(eas.build.testflight.environment, 'production');
  assert.equal(eas.build.testflight.autoIncrement, true);
  assert.equal(eas.cli.appVersionSource, 'remote');
  assert.equal(eas.submit.testflight.ios.ascAppId, '6844766017');
  assert.equal(eas.build.testflight.channel, 'ios-testflight');
  assert.equal(eas.build.testflight.distribution, 'store');
  assert.equal(eas.build.testflight.ios.buildConfiguration, 'Release');
  assert.equal(eas.build.testflight.ios.env.USE_FRAMEWORKS, 'static');
  assert.equal(eas.build.testflight.env.EXPO_PUBLIC_FORCE_TEST_ADS, 'false');
  assert.equal(eas.build.preview.environment, 'preview');
  assert.equal(eas.build.production.environment, 'production');
  assert.equal(eas.build.production.ios.env.USE_FRAMEWORKS, 'static');
  assert.equal(eas.build.production.android.env.GOOGLE_SERVICES_FILE, './google-services.json');
  assert.equal(eas.build.production.env.EXPO_PUBLIC_FORCE_TEST_ADS, 'false');
});
