const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { runEasBuildPreInstall } = require('../scripts/eas-build-pre-install.cjs');
const {
  ensureIosFirebaseConfigured,
  ensureIosSourceMap,
  patchIosFirebaseConfigScript,
  stripUnusedIosBackgroundFetch,
} = require('../plugins/withIosAppStoreCompliance.js');
const { getConfig } = require('expo/config');
const { compileModsAsync } = require('@expo/config-plugins');

const createTempProject = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planit-ios-readiness-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('the release archive links the CocoaPods purchase SDK before the Apple key is configured', () => {
  const { build, submit } = require('../eas.json');
  const env = { ...process.env, ...build.production.env, ...build.production.ios.env, EXPO_NO_DOTENV: '1' };
  delete env.EXPO_PUBLIC_REVENUECAT_IOS_KEY;
  const config = JSON.parse(execFileSync(process.execPath, [
    require.resolve('expo/bin/autolinking'), 'react-native-config', '--platform', 'ios', '--json',
  ], { env, cwd: path.resolve(__dirname, '..'), encoding: 'utf8' }));
  const purchases = config.dependencies['react-native-purchases'].platforms.ios;
  assert.match(purchases.version, /^11\./);
  assert.equal(path.basename(purchases.podspecPath), 'RNPurchases.podspec');
  assert.ok(fs.existsSync(purchases.podspecPath));
  assert.equal(build.production.environment, 'production');
  assert.equal(build.production.ios.buildConfiguration, 'Release');
  assert.equal(env.APPLE_TEAM_ID, build.testflight.env.APPLE_TEAM_ID);
  assert.equal(env.EXPO_PUBLIC_SCHEDULE_RECOGNITION, 'true');
  assert.equal(env.EXPO_PUBLIC_TASK_ASSISTANT, 'true');
  assert.equal(env.PLANIT_TESTFLIGHT_STORE_TEST, 'false');
  assert.equal(submit.production.ios.ascAppId, submit.testflight.ios.ascAppId);
});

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

test('iOS preserves AdMob identifiers and strips unused fetch and tracking permission', async () => {
  const fetchOnly = {
    UIBackgroundModes: ['fetch'],
    GADApplicationIdentifier: 'ca-app-pub-3940256099942544~1458002511',
    GADDelayAppMeasurementInit: true,
    SKAdNetworkItems: [{ SKAdNetworkIdentifier: 'example.skadnetwork' }],
    NSUserTrackingUsageDescription: 'unused',
    CFBundleDisplayName: 'PlanIt',
  };
  const config = require('../plugins/withIosAppStoreCompliance')({});
  await config.mods.ios.infoPlist({ modResults: fetchOnly, modRequest: { nextMod: async value => value } });
  assert.equal('UIBackgroundModes' in fetchOnly, false);
  assert.equal(fetchOnly.GADApplicationIdentifier, 'ca-app-pub-3940256099942544~1458002511');
  assert.equal(fetchOnly.GADDelayAppMeasurementInit, true);
  assert.deepEqual(fetchOnly.SKAdNetworkItems, [{ SKAdNetworkIdentifier: 'example.skadnetwork' }]);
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

test('iPhone release builds keep the JavaScript source map with the archive', () => {
  const template = 'export NODE_BINARY=$(command -v node)\n';
  const xcodeEnv = ensureIosSourceMap(template);
  assert.equal(ensureIosSourceMap(xcodeEnv), xcodeEnv);
  const [binary, sourceMap] = execFileSync('bash', ['-c', `${xcodeEnv}printf '%s\n' "$NODE_BINARY" "$SOURCEMAP_FILE"`], {
    env: { ...process.env, SRCROOT: '/build/my app/ios' }, encoding: 'utf8',
  }).split('\n');
  assert.ok(binary);
  assert.equal(sourceMap, '/build/my app/ios/main.jsbundle.map');

  const { build } = require('../eas.json');
  for (const profile of ['testflight', 'production']) {
    assert.deepEqual(build[profile].ios.buildArtifactPaths, ['ios/main.jsbundle.map']);
  }
  const codemagic = fs.readFileSync(path.resolve(__dirname, '../codemagic.yaml'), 'utf8');
  assert.match(codemagic.slice(codemagic.indexOf('planit-ios-testflight:')), /artifacts:\s+- build\/ios\/ipa\/\*\.ipa\s+- ios\/main\.jsbundle\.map/);
});

test('Expo generates an iOS AdMob plist with delayed measurement, attribution and no ATT prompt', async t => {
  const firebasePlist = path.join(createTempProject(t), 'GoogleService-Info.plist');
  fs.writeFileSync(firebasePlist, `<plist version="1.0"><dict>
    <key>PROJECT_ID</key><string>planit-hub</string>
    <key>BUNDLE_ID</key><string>com.artomk.planit</string>
    <key>REVERSED_CLIENT_ID</key><string>com.googleusercontent.apps.test</string>
  </dict></plist>`);
  const env = {
    ...process.env, NODE_ENV: 'production', EXPO_NO_DOTENV: '1', EAS_BUILD_PLATFORM: 'ios',
    GOOGLE_SERVICE_INFO_PLIST: firebasePlist,
    EXPO_PUBLIC_FORCE_TEST_ADS: 'true', EXPO_PUBLIC_FIREBASE_PROJECT_ID: '',
  };
  const projectRoot = path.resolve(__dirname, '..');
  const initialEnv = process.env;
  t.after(() => { process.env = initialEnv; });
  const loadConfig = overrides => {
    process.env = { ...env, ...overrides };
    delete require.cache[require.resolve('../app.config.js')];
    return getConfig(projectRoot, { isModdedConfig: true }).exp;
  };
  const getPlist = async overrides => {
    const config = await compileModsAsync(loadConfig(overrides), { projectRoot, platforms: ['ios'], introspect: true });
    return config._internal.modResults.ios.infoPlist;
  };
  const plist = await getPlist();
  assert.equal(plist.PlanItTestFlightProduct, undefined);
  const testflight = loadConfig({ EXPO_PUBLIC_FIREBASE_PROJECT_ID: 'planit-hub', PLANIT_TESTFLIGHT_STORE_TEST: 'true' });
  assert.equal(testflight.ios.infoPlist.PlanItTestFlightProduct, 'com.artomk.planit.premium.monthly');
  assert.equal(testflight.ios.entitlements['com.apple.developer.devicecheck.appattest-environment'], 'production');
  assert.equal(plist.GADApplicationIdentifier, 'ca-app-pub-3940256099942544~1458002511');
  assert.equal(plist.GADDelayAppMeasurementInit, true);
  assert.equal(plist.NSUserTrackingUsageDescription, undefined);
  const ids = plist.SKAdNetworkItems.map(item => item.SKAdNetworkIdentifier);
  assert.ok(ids.includes('cstr6suwn9.skadnetwork'));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every(id => /^[a-z0-9]{10}\.skadnetwork$/.test(id)));
  const { production } = require('../eas.json').build;
  const prod = { ...production.env, ...production.ios.env };
  const release = await getPlist(prod);
  assert.equal(release.PlanItTestFlightProduct, undefined);
  assert.equal(release.GADApplicationIdentifier, prod.EXPO_PUBLIC_ADMOB_IOS_APP_ID);
  assert.throws(() => loadConfig({ ...prod, EXPO_PUBLIC_ADMOB_IOS_BANNER_ID: '' }), /production AdMob iOS/);
  assert.throws(() => loadConfig({ ...prod, EXPO_PUBLIC_ADMOB_IOS_APP_ID: plist.GADApplicationIdentifier }), /production AdMob App ID/);
});

test('app.config.js, package.json, and eas.json maintain iPhone release readiness with AdMob', () => {
  const appConfigSource = fs.readFileSync(path.resolve(__dirname, '../app.config.js'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf8'));
  const eas = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../eas.json'), 'utf8'));

  assert.equal(pkg.scripts['eas-build-pre-install'], 'node scripts/eas-build-pre-install.cjs');
  assert.match(appConfigSource, /"RNGoogleMobileAds"/);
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
  assert.equal(eas.build.testflight.env.EXPO_PUBLIC_FORCE_TEST_ADS, 'true');
  assert.equal(eas.build.testflight.env.EXPO_PUBLIC_SCHEDULE_RECOGNITION, 'true');
  assert.equal(eas.build.testflight.env.EXPO_PUBLIC_TASK_ASSISTANT, 'true');
  assert.equal(eas.build.preview.environment, 'preview');
  assert.equal(eas.build.production.environment, 'production');
  assert.equal(eas.build.production.ios.env.USE_FRAMEWORKS, 'static');
  assert.equal(eas.build.production.android.env.GOOGLE_SERVICES_FILE, './google-services.json');
  assert.equal(eas.build.production.env.EXPO_PUBLIC_FORCE_TEST_ADS, 'false');
});

test('prebuild optimizes only the Release app and preserves other iOS capabilities', async () => {
  const config = require('../plugins/withIosAppStoreCompliance')({});
  const capabilities = { 'com.apple.Push': { enabled: 1 } };
  const attributes = { TargetAttributes: { APP: { SystemCapabilities: capabilities } } };
  const release = { isa: 'XCBuildConfiguration', name: 'Release', buildSettings: {} };
  const debug = { isa: 'XCBuildConfiguration', name: 'Debug', buildSettings: {} };
  const project = {
    getFirstProject: () => ({ firstProject: { attributes } }),
    pbxXCConfigurationList: () => ({ app: { buildConfigurations: [{ value: 'debug' }, { value: 'release' }] } }),
    pbxXCBuildConfigurationSection: () => ({ debug, release }),
    pbxNativeTargetSection: () => ({
      APP: { productType: '"com.apple.product-type.application"', buildConfigurationList: 'app' },
      WIDGET: { productType: '"com.apple.product-type.app-extension"' },
    }),
    addTargetAttribute: (name, value, target) => { attributes.TargetAttributes[target.uuid][name] = value; },
  };
  for (let i = 0; i < 2; i++) await config.mods.ios.xcodeproj({ modResults: project, modRequest: {} });
  assert.deepEqual(debug.buildSettings, {});
  assert.equal(release.buildSettings.SWIFT_OPTIMIZATION_LEVEL, '"-Osize"');
  assert.equal(release.buildSettings.DEAD_CODE_STRIPPING, 'YES');
  assert.equal(release.buildSettings.STRIP_INSTALLED_PRODUCT, 'YES');
  assert.equal(release.buildSettings.EXTRA_PACKAGER_ARGS, '"$(inherited) --minify true"');
  assert.deepEqual(attributes.TargetAttributes.APP.SystemCapabilities,
    { 'com.apple.Push': { enabled: 1 }, 'com.apple.InAppPurchase': { enabled: 1 } });
  assert.equal(attributes.TargetAttributes.WIDGET, undefined);
});
