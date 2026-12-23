const fs = require('node:fs');
const path = require('node:path');
const { AndroidConfig, IOSConfig, withAndroidManifest, withFinalizedMod, withXcodeProject } = require('@expo/config-plugins');
const { resizeBufferAsync } = require('@expo/image-utils/build/jimp');
const withLibraryAlternateAppIcons = require('expo-alternate-app-icons/app.plugin').default;
const { toSnakeCase } = require('expo-alternate-app-icons/plugin/build/utils');
const { APP_ICONS } = require('../src/config/appIcons.cjs');

const ALTERNATE_ICON_NAMES = 'ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES';
const ALIAS_PREFIX = '.MainActivity';

const isLauncherFilter = filter => (
  filter.action?.some(action => action.$['android:name'] === 'android.intent.action.MAIN')
  && filter.category?.some(category => category.$['android:name'] === 'android.intent.category.LAUNCHER')
);

// The library copies the app-link filters onto every icon alias. MainActivity keeps them and is never
// disabled, so the aliases only need the launcher entry; duplicates would offer PlanIt twice for one link.
const withLauncherOnlyAliases = config => withAndroidManifest(config, (config) => {
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(config.modResults);
  const launchers = new Set();
  for (const alias of application['activity-alias'] || []) {
    if (!alias.$['android:name']?.startsWith(ALIAS_PREFIX)) continue;
    alias['intent-filter'] = (alias['intent-filter'] || []).filter(isLauncherFilter);
    const icon = alias.$['android:icon'];
    if (alias['intent-filter'].length && alias.$['android:targetActivity'] === '.MainActivity'
      && alias.$['android:exported'] === 'true' && (icon || alias.$['android:name'] === '.MainActivityDefault')) {
      launchers.add(alias.$['android:name']);
    }
    if (icon?.startsWith('@mipmap/ic_launcher_')) {
      AndroidConfig.Manifest.addMetaDataItemToMainApplication(
        alias, 'planit.notificationIcon', icon.replace('ic_launcher_', 'ic_launcher_monochrome_'), 'resource',
      );
    }
  }
  for (const { nativeName } of APP_ICONS) {
    const name = ALIAS_PREFIX + (nativeName ?? 'Default');
    if (!launchers.has(name)) throw new Error(`Missing Android launcher alias ${name}`);
  }
  // Expo resolves its own events to the first matching receiver (its default has priority -1).
  const name = '.PlanItNotifications';
  application.receiver = (application.receiver || []).filter(item => item.$['android:name'] !== name);
  application.receiver.push({
    $: { 'android:name': name, 'android:exported': 'false' },
    'intent-filter': [{
      $: { 'android:priority': '1' },
      action: [{ $: { 'android:name': 'expo.modules.notifications.NOTIFICATION_EVENT' } }],
    }],
  });
  return config;
});

// Play retains every mipmap density. Android can downscale the largest set,
// including the 108dp adaptive layers and the 48dp pre-Android 8 fallback.
async function compactLauncherIcons(res, icons) {
  for (const { name, android } of icons) {
    const id = toSnakeCase(name);
    const legacy = `ic_launcher_${id}.png`;
    const files = [legacy, `ic_launcher_foreground_${id}.png`, `ic_launcher_monochrome_${id}.png`];
    if (android.backgroundImage) files.push(`ic_launcher_background_${id}.png`);
    const largest = path.join(res, 'mipmap-xxxhdpi');
    for (const file of files) fs.accessSync(path.join(largest, file));

    const fallback = path.join(largest, legacy);
    const source = fs.readFileSync(fallback);
    if (source.readUInt32BE(16) > 192) {
      const [scaled] = await resizeBufferAsync(source, [192]);
      fs.writeFileSync(fallback, scaled);
    }
    for (const density of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi']) {
      for (const file of files) fs.rmSync(path.join(res, `mipmap-${density}`, file), { force: true });
    }
  }
}

const withAndroidIconResources = (config, icons) => withFinalizedMod(config, ['android', async (config) => {
  await compactLauncherIcons(path.join(config.modRequest.platformProjectRoot, 'app/src/main/res'), icons);
  const packageName = config.android.package;
  const directory = path.join(config.modRequest.platformProjectRoot, 'app/src/main/java', ...packageName.split('.'));
  fs.mkdirSync(directory, { recursive: true });
  const source = fs.readFileSync(path.join(__dirname, 'PlanItNotifications.kt'), 'utf8');
  fs.writeFileSync(path.join(directory, 'PlanItNotifications.kt'), source.replaceAll('__PACKAGE__', packageName));
  return config;
}]);

// The library sets the alternate icon names on every build configuration, which the widget extension
// would inherit through the project level. Only the app target has those icon sets.
const withAppTargetIconNames = config => withXcodeProject(config, (config) => {
  const project = config.modResults;
  const appConfigurations = new Set();
  for (const [, target] of IOSConfig.Target.getNativeTargets(project)) {
    if (!IOSConfig.Target.isTargetOfType(target, IOSConfig.Target.TargetType.APPLICATION)) continue;
    for (const [key] of IOSConfig.XcodeUtils.getBuildConfigurationsForListId(project, target.buildConfigurationList)) {
      appConfigurations.add(key);
    }
  }
  if (!appConfigurations.size) throw new Error('Missing iOS app target for alternate icons');
  for (const [key, configuration] of Object.entries(project.pbxXCBuildConfigurationSection())) {
    if (appConfigurations.has(key)) {
      const names = new Set(configuration.buildSettings[ALTERNATE_ICON_NAMES]);
      for (const { nativeName } of APP_ICONS) {
        if (nativeName && !names.has(nativeName)) {
          throw new Error(`Missing iOS alternate icon ${nativeName} in ${configuration.name}`);
        }
      }
      configuration.buildSettings.ASSETCATALOG_COMPILER_INCLUDE_ALL_APPICON_ASSETS = 'YES';
    } else {
      delete configuration?.buildSettings?.[ALTERNATE_ICON_NAMES];
    }
  }
  return config;
});

module.exports = (config, icons) => {
  // Mods added later run first, so these corrections run after the library's own changes.
  config = withLauncherOnlyAliases(config);
  config = withAndroidIconResources(config, icons);
  config = withAppTargetIconNames(config);
  return withLibraryAlternateAppIcons(config, icons);
};
module.exports.compactLauncherIcons = compactLauncherIcons;
