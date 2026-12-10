const path = require('node:path');
const { spawnSync } = require('node:child_process');

const builds = {
  // EAS CLI evaluates app.config.js locally before uploading. Without the
  // production config mode, Expo treats that run as development and the
  // development-only Firebase guard rejects planit-hub.
  testflight: {
    args: '--profile testflight --auto-submit',
    env: { __EXPO_CONFIG_MODE: 'production', GOOGLE_SERVICE_INFO_PLIST: './GoogleService-Info.plist' },
  },
  development: {
    args: '--profile ios-development',
    env: { GOOGLE_SERVICE_INFO_PLIST: './GoogleService-Info.dev.plist' },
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
