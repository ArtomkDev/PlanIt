const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const { orbitEnabled } = require('./src/config/storeEdition.cjs');
const projectRoot = __dirname;

const escapeForRegex = (value) => value.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
// Metro's watcher normalizes Windows paths before matching exclusions.
const projectPathPattern = projectRoot.split(path.sep).map(escapeForRegex).join('[/\\\\]');

const localOnlyFolders = [
  '.agents',
  '.codex',
  '.expo',
  '.firebase',
  '.git',
  '.idx',
  'android',
  'builds',
  'credentials',
  'dist',
  'graphify-out',
  'web-build',
];

const localOnlyBlockList = localOnlyFolders.map((folder) => {
  return new RegExp(`^${projectPathPattern}[/\\\\]${escapeForRegex(folder)}(?:[/\\\\].*)?$`);
});
const nativeDependencyBuilds = new RegExp(
  `^${projectPathPattern}[/\\\\]node_modules[/\\\\].*[/\\\\]android[/\\\\](?:build|\\.cxx|\\.gradle)(?:[/\\\\].*)?$`
);

const config = getDefaultConfig(projectRoot);

// Release bundles strip developer logging. Minification only runs for production
// (Hermes bytecode on native, minified JS on web), so dev logs stay intact while
// debugging. warn/error survive so Crashlytics and web consoles still see faults.
config.transformer.minifierConfig = {
  ...config.transformer.minifierConfig,
  compress: {
    ...config.transformer.minifierConfig?.compress,
    pure_funcs: ['console.log', 'console.info', 'console.debug', 'console.trace'],
  },
};

const purchasesEntry = path.join('node_modules', 'react-native-purchases', 'dist', 'purchases.js');
config.resolver.blockList = [config.resolver.blockList, ...localOnlyBlockList, nativeDependencyBuilds].flat();
config.resolver.resolveRequest = (context, moduleName, platform) => {
  // premiumStore.native loads RevenueCat only when RNPurchases is installed.
  // Its eager Expo Go fallback otherwise bundles the entire browser checkout.
  if ((platform === 'android' || platform === 'ios') && context.dev === false && moduleName === './browser/nativeModule'
    && context.originModulePath.endsWith(path.sep + purchasesEntry)) {
    return { type: 'empty' };
  }
  const resolution = context.resolveRequest(context, moduleName, platform);
  if (!orbitEnabled && platform === 'ios' && resolution.type === 'sourceFile') {
    const file = path.relative(path.join(projectRoot, 'src'), resolution.filePath).split(path.sep).join('/');
    if (/^pages\/Settings\/components\/(Administration\/|Premium\/(Premium|Orbit|Weekly)|preferences\/(OrbitIconSheet|AppearanceEditor|ThemePresets|GemstoneShowcase|LiquidGlassShowcase|MicroworldsShowcase))/.test(file)
      || /^config\/orbit(Icon|Backdrops)/.test(file) || file === 'services/premiumStore.native.js') {
      return { type: 'empty' };
    }
  }
  const files = resolution.type === 'sourceFile' ? [resolution.filePath]
    : resolution.type === 'assetFiles' ? resolution.filePaths : [];
  if (context.dev !== true && files.some(file => {
    const relative = path.relative(path.join(projectRoot, 'src'), file);
    return !relative.startsWith('..') && relative.split(path.sep).includes('development');
  })) {
    throw new Error('Development modules must be removed before release dependency resolution.');
  }
  return resolution;
};

if (process.env.NODE_ENV === 'development') {
  const { devAppCheck, reverseAndroidPort } = require('./scripts/dev-app-check.cjs');
  const enhance = config.server.enhanceMiddleware;
  config.server.enhanceMiddleware = (middleware, server) => {
    const next = enhance ? enhance(middleware, server) : middleware;
    const local = devAppCheck(next);
    if (local !== next) {
      reverseAndroidPort(process.env.RCT_METRO_PORT || config.server.port).catch(error => {
        if (error.code !== 'ENOENT') console.warn('PlanIt Dev could not forward the Android App Check port.');
      });
    }
    return local;
  };
}

module.exports = config;
