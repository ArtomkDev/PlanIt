const fs = require('node:fs');
const path = require('node:path');
const { IOSConfig, withAppDelegate, withDangerousMod, withInfoPlist, withXcodeProject } = require('@expo/config-plugins');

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
  // RNFB's App Check plugin supplies the bridging header but also misses the SDK 58 launch hook.
  // The provider factory has to exist before the single Firebase initialization.
  const initialize = '$1RNFBAppCheckModule.sharedInstance()\n$1FirebaseApp.configure()';
  if (patched.includes('FirebaseApp.configure()')) {
    if (patched.includes('RNFBAppCheckModule.sharedInstance()')) {
      if (patched.indexOf('RNFBAppCheckModule.sharedInstance()') > patched.indexOf('FirebaseApp.configure()') ||
        patched.split('FirebaseApp.configure()').length !== 2) {
        throw new Error('Unexpected Firebase App Check launch order in AppDelegate.swift.');
      }
      return patched;
    }
    return patched.replace(/^([ \t]*)FirebaseApp\.configure\(\)/m, initialize);
  }
  const superLaunchReturn = /^([ \t]*)return super\.application\(application, didFinishLaunchingWithOptions: launchOptions\)/m;
  if (!superLaunchReturn.test(patched)) {
    throw new Error('Unable to find didFinishLaunchingWithOptions return in AppDelegate.swift for FirebaseApp.configure().');
  }
  return patched.replace(
    superLaunchReturn,
    initialize + '\n$1return super.application(application, didFinishLaunchingWithOptions: launchOptions)',
  );
};

// RNFB 24 embeds the JSON in Ruby source, which breaks on Hosting's quoted CSP.
// Backport the file-based reads from invertase/react-native-firebase@d333ab3.
const patchIosFirebaseConfigScript = (script) => {
  const readConfig = 'JSON.parse(File.read(ARGV[0]))["react-native"]';
  const encodeConfig = 'import base64,json,sys; config=json.load(open(sys.argv[1], "rb")); '
    + 'print(base64.b64encode(json.dumps(config["react-native"]).encode()).decode())';
  return script
    .replace(/^_JSON_ROOT="'react-native'"\r?\n/m, '')
    .replace(/^[ \t]*_JSON_OUTPUT_RAW=\$\(cat .*\r?\n/m, '')
    .replaceAll('getFirebaseJsonKeyValue "$_JSON_OUTPUT_RAW" ', 'getFirebaseJsonKeyValue ')
    .replace(/^([ \t]*)ruby -Ku -e .*JSON\.parse\('\$1'\).*$/m,
      (_line, indent) => `${indent}ruby -rjson -e 'puts ${readConfig}[ARGV[1]]' "$_SEARCH_RESULT" "$1"`)
    .replace(/^([ \t]*)if ! _RN_ROOT_EXISTS=\$\(ruby -Ku -e .*JSON\.parse\('\$_JSON_OUTPUT_RAW'\).*$/m,
      `$1if ! _RN_ROOT_EXISTS=$(ruby -rjson -e 'puts ${readConfig}' "$_SEARCH_RESULT"); then`)
    .replace(/^([ \t]*)_JSON_OUTPUT_BASE64=\$\(python3 -c .*\$\{_SEARCH_RESULT\}.*$/m,
      `$1_JSON_OUTPUT_BASE64=$(python3 -c '${encodeConfig}' "$_SEARCH_RESULT" || echo "e30=")`);
};

// React Native's bundling script writes a source map only when this path is set. Release workflows save it with the archive.
const ensureIosSourceMap = (xcodeEnv) => (xcodeEnv.includes('SOURCEMAP_FILE=')
  ? xcodeEnv
  : `${xcodeEnv.trimEnd()}\nexport SOURCEMAP_FILE="$SRCROOT/main.jsbundle.map"\n`);

const withIosAppStoreCompliance = (config) => {
  config = withXcodeProject(config, (modConfig) => {
    const project = modConfig.modResults;
    const attributes = project.getFirstProject().firstProject.attributes;
    for (const [uuid, target] of IOSConfig.Target.getNativeTargets(project)) {
      if (!IOSConfig.Target.isTargetOfType(target, IOSConfig.Target.TargetType.APPLICATION)) continue;
      const [, release] = IOSConfig.XcodeUtils.getBuildConfigurationForListIdAndName(project, {
        configurationListId: target.buildConfigurationList,
        buildConfiguration: 'Release',
      });
      Object.assign(release.buildSettings, {
        SWIFT_OPTIMIZATION_LEVEL: '"-Osize"',
        DEAD_CODE_STRIPPING: 'YES',
        STRIP_INSTALLED_PRODUCT: 'YES',
        EXTRA_PACKAGER_ARGS: '"$(inherited) --minify true"',
      });
      project.addTargetAttribute('SystemCapabilities', {
        ...attributes.TargetAttributes?.[uuid]?.SystemCapabilities,
        'com.apple.InAppPurchase': { enabled: 1 },
      }, { uuid });
    }
    return modConfig;
  });
  config = withDangerousMod(config, ['ios', (modConfig) => {
    const { projectRoot, platformProjectRoot } = modConfig.modRequest;
    const xcodeEnvPath = path.join(platformProjectRoot, '.xcode.env');
    fs.writeFileSync(xcodeEnvPath, ensureIosSourceMap(fs.readFileSync(xcodeEnvPath, 'utf8')));
    const firebasePackage = require.resolve('@react-native-firebase/app/package.json', { paths: [projectRoot] });
    const scriptPath = path.join(path.dirname(firebasePackage), 'ios_config.sh');
    const script = fs.readFileSync(scriptPath, 'utf8');
    const patched = patchIosFirebaseConfigScript(script);
    if (patched !== script) {
      fs.writeFileSync(scriptPath, patched);
    }
    return modConfig;
  }]);

  config = withInfoPlist(config, (plistConfig) => {
    stripUnusedIosBackgroundFetch(plistConfig.modResults);
    delete plistConfig.modResults.NSUserTrackingUsageDescription;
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
module.exports.ensureIosFirebaseConfigured = ensureIosFirebaseConfigured;
module.exports.ensureIosSourceMap = ensureIosSourceMap;
module.exports.patchIosFirebaseConfigScript = patchIosFirebaseConfigScript;
