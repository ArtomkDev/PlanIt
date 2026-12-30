const fs = require('fs');
const path = require('path');
const {
  AndroidConfig,
  withAndroidManifest,
  withAppBuildGradle,
  withFinalizedMod,
  withGradleProperties,
  withProjectBuildGradle,
} = require('@expo/config-plugins');

const MATERIAL_VERSION = '1.14.0';
const OPTIMIZED_RESOURCE_SHRINKING = 'android.r8.optimizedResourceShrinking';
const GRADLE_JVM_ARGS = '-Xmx4096m -XX:MaxMetaspaceSize=1024m -Dfile.encoding=UTF-8';
const DEPENDENCY_BLOCK_START = '// @generated begin planit-play-compliance';
const DEPENDENCY_BLOCK_END = '// @generated end planit-play-compliance';

const RELEASE_DEPENDENCY_RULES = `${DEPENDENCY_BLOCK_START}
// React Native skips Metro minification with Hermes. Expo's final arguments
// enable identifier mangling before compiling the embedded release bundle.
pluginManager.withPlugin("com.facebook.react") {
    project.extensions.getByName("react").extraPackagerArgs.addAll(["--minify", "true"])
}

// expo-dev-client is useful in debug builds, but its QR scanner is not part of
// the production app. Excluding the scanner only from release keeps ML Kit's
// portrait-only delegate activity and unused scanner code out of the Play AAB.
configurations.configureEach { configuration ->
    if (configuration.name.toLowerCase().contains("release")) {
        configuration.exclude group: "com.google.android.gms", module: "play-services-code-scanner"
        configuration.exclude group: "com.google.mlkit", module: "barcode-scanning"
    }
}
${DEPENDENCY_BLOCK_END}`;

const MATERIAL_DEPENDENCY =
  `implementation("com.google.android.material:material:${MATERIAL_VERSION}")`;
const DATA_EXTRACTION_RULES_NAME = 'planit_data_extraction_rules';
const DATA_EXTRACTION_RULES = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup disableIfNoEncryptionCapabilities="true" />
  <device-transfer />
</data-extraction-rules>
`;
const RELEASE_MANIFEST = `<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:tools="http://schemas.android.com/tools">
  <application>
    <!-- expo-dev-launcher's barcode module is debug-only in PlanIt. -->
    <meta-data
        android:name="com.google.mlkit.vision.DEPENDENCIES"
        tools:node="remove" />
  </application>
</manifest>
`;

const upsertGradleProperty = (properties, key, value) => {
  const existing = properties.find(
    (property) => property.type === 'property' && property.key === key,
  );
  if (existing) {
    existing.value = value;
    return;
  }
  properties.push({ type: 'property', key, value });
};

const removeGeneratedBlock = (source) => {
  const start = source.indexOf(DEPENDENCY_BLOCK_START);
  if (start === -1) return source;
  const end = source.indexOf(DEPENDENCY_BLOCK_END, start);
  if (end === -1) {
    throw new Error('Incomplete PlanIt Play compliance block in app/build.gradle');
  }
  return `${source.slice(0, start)}${source.slice(end + DEPENDENCY_BLOCK_END.length)}`;
};

const patchAppBuildGradle = (source) => {
  let patched = removeGeneratedBlock(source)
    .trimStart()
    .replace(
      new RegExp(`\\s*implementation\\(["']com\\.google\\.android\\.material:material:[^"']+["']\\)`, 'g'),
      '',
    )
    .replace(
      /getDefaultProguardFile\(["']proguard-android\.txt["']\)/g,
      'getDefaultProguardFile("proguard-android-optimize.txt")',
    )
    .trimEnd();

  const dependenciesMatch = /dependencies\s*\{/.exec(patched);
  if (!dependenciesMatch) {
    throw new Error('Unable to find dependencies block in app/build.gradle');
  }
  const insertionPoint = dependenciesMatch.index + dependenciesMatch[0].length;
  patched = `${patched.slice(0, insertionPoint)}\n    ${MATERIAL_DEPENDENCY}${patched.slice(insertionPoint)}`;

  return `${RELEASE_DEPENDENCY_RULES}\n\n${patched}\n`;
};

const patchProjectBuildGradle = (source) => {
  const configuredKotlin = 'classpath("org.jetbrains.kotlin:kotlin-gradle-plugin:${findProperty(\'android.kotlinVersion\')}")';
  const sdkManagedKotlin = /findProperty\(['"]android\.kotlinVersion['"]\)[\s\S]*org\.jetbrains\.kotlin:kotlin-gradle-plugin:\$?\{?kotlinVersion\}?/;
  if (source.includes(configuredKotlin) || sdkManagedKotlin.test(source)) return source;
  const defaultKotlin = /classpath\((["'])org\.jetbrains\.kotlin:kotlin-gradle-plugin\1\)/;
  if (!defaultKotlin.test(source)) throw new Error('Unable to find the root Kotlin Gradle plugin dependency.');
  return source.replace(defaultKotlin, configuredKotlin);
};

const withAndroidPlayCompliance = (config) => {
  config = withAndroidManifest(config, (manifestConfig) => {
    const mainActivity = AndroidConfig.Manifest.getMainActivityOrThrow(
      manifestConfig.modResults,
    );
    delete mainActivity.$['android:screenOrientation'];
    // A bank approval can background Play Billing. singleTask may discard the payment activity.
    mainActivity.$['android:launchMode'] = 'singleTop';
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(manifestConfig.modResults);
    application.$['android:dataExtractionRules'] = `@xml/${DATA_EXTRACTION_RULES_NAME}`;
    return manifestConfig;
  });

  config = withGradleProperties(config, (gradleConfig) => {
    upsertGradleProperty(
      gradleConfig.modResults,
      OPTIMIZED_RESOURCE_SHRINKING,
      'true',
    );
    // R8 full mode obfuscates and optimizes the whole release graph far more
    // aggressively than compat mode (class/member renaming, repackaging,
    // vertical/horizontal merging), shrinking the AAB rather than growing it.
    upsertGradleProperty(gradleConfig.modResults, 'android.enableR8.fullMode', 'true');
    upsertGradleProperty(gradleConfig.modResults, 'AsyncStorage_db_size_in_MB', '64');
    // R8 processes the complete release graph and needs more metaspace than
    // Expo's default on this app. Keep this generated and reproducible.
    upsertGradleProperty(
      gradleConfig.modResults,
      'org.gradle.jvmargs',
      GRADLE_JVM_ARGS,
    );
    return gradleConfig;
  });

  config = withAppBuildGradle(config, (buildGradleConfig) => {
    if (buildGradleConfig.modResults.language !== 'groovy') {
      throw new Error('PlanIt Play compliance plugin expects Groovy app/build.gradle');
    }
    buildGradleConfig.modResults.contents = patchAppBuildGradle(
      buildGradleConfig.modResults.contents,
    );
    return buildGradleConfig;
  });

  config = withProjectBuildGradle(config, (buildGradleConfig) => {
    if (buildGradleConfig.modResults.language !== 'groovy') {
      throw new Error('PlanIt Play compliance plugin expects Groovy build.gradle');
    }
    // The versionless Expo template otherwise loads React Native's older
    // compiler before library projects can use android.kotlinVersion.
    buildGradleConfig.modResults.contents = patchProjectBuildGradle(buildGradleConfig.modResults.contents);
    return buildGradleConfig;
  });

  config = withFinalizedMod(config, ['android', (finalizedConfig) => {
    const appSource = path.join(
      finalizedConfig.modRequest.platformProjectRoot,
      'app',
      'src',
    );
    const releaseManifestPath = path.join(appSource, 'release', 'AndroidManifest.xml');
    fs.mkdirSync(path.dirname(releaseManifestPath), { recursive: true });
    fs.writeFileSync(releaseManifestPath, RELEASE_MANIFEST);
    const xmlDirectory = path.join(appSource, 'main', 'res', 'xml');
    fs.mkdirSync(xmlDirectory, { recursive: true });
    fs.writeFileSync(path.join(xmlDirectory, `${DATA_EXTRACTION_RULES_NAME}.xml`), DATA_EXTRACTION_RULES);
    return finalizedConfig;
  }]);

  return config;
};

module.exports = withAndroidPlayCompliance;
module.exports.patchAppBuildGradle = patchAppBuildGradle;
module.exports.patchProjectBuildGradle = patchProjectBuildGradle;
