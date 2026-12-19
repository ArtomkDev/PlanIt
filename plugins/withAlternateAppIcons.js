const { AndroidConfig, IOSConfig, withAndroidManifest, withXcodeProject } = require('@expo/config-plugins');
const withLibraryAlternateAppIcons = require('expo-alternate-app-icons/app.plugin').default;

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
  for (const alias of application['activity-alias'] || []) {
    if (!alias.$['android:name']?.startsWith(ALIAS_PREFIX)) continue;
    alias['intent-filter'] = (alias['intent-filter'] || []).filter(isLauncherFilter);
  }
  return config;
});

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
  for (const [key, configuration] of Object.entries(project.pbxXCBuildConfigurationSection())) {
    if (appConfigurations.has(key)) {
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
  config = withAppTargetIconNames(config);
  return withLibraryAlternateAppIcons(config, icons);
};
