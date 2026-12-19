const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { production } = require('../eas.json').build;

// The local EAS preflight must use the same Firebase project as the store archive.
const storeEnv = { __EXPO_CONFIG_MODE: 'production', GOOGLE_SERVICE_INFO_PLIST: './GoogleService-Info.plist' };

const builds = {
  production: {
    args: '--profile production',
    env: { ...storeEnv, ...production.ios.env, EXPO_PUBLIC_FORCE_TEST_ADS: production.env.EXPO_PUBLIC_FORCE_TEST_ADS },
  },
  testflight: {
    args: '--profile testflight --auto-submit',
    env: { ...storeEnv, EXPO_PUBLIC_FORCE_TEST_ADS: 'true' },
  },
  development: {
    args: '--profile ios-development',
    env: { GOOGLE_SERVICE_INFO_PLIST: './GoogleService-Info.dev.plist', EXPO_PUBLIC_FORCE_TEST_ADS: 'true' },
  },
};

const build = builds[process.argv[2]];
if (!build) {
  console.error(`Usage: node scripts/build-ios.cjs <${Object.keys(builds).join('|')}>`);
  process.exit(1);
}

const result = spawnSync(
  `npx --yes eas-cli@latest build --platform ios ${build.args}`,
  {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, EAS_BUILD_PLATFORM: 'ios', ...build.env },
    shell: true,
    stdio: 'inherit',
  },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
