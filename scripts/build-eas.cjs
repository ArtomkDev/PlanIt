const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { reserveBuild } = require('./build-registry.cjs');
const { isProductionAppId, isProductionBannerId } = require('../src/config/adMob.cjs');
const { FIREBASE_PRODUCTION_PROJECT_ID } = require('../src/config/firebaseProjects.cjs');

const root = path.resolve(__dirname, '..');
const profiles = {
  ios: ['production', 'testflight', 'ios-development', 'ios-simulator', 'preview'],
  android: ['production', 'preview'],
};

function androidProductionEnv(env) {
  const appId = env.EXPO_PUBLIC_ADMOB_ANDROID_APP_ID;
  const bannerId = env.EXPO_PUBLIC_ADMOB_ANDROID_BANNER_ID;
  if (!isProductionAppId(appId) || !isProductionBannerId(bannerId)) {
    throw new Error('Set the production Android AdMob app and banner IDs before starting EAS.');
  }
  return {
    __EXPO_CONFIG_MODE: 'production',
    PLANIT_BUILD_PLATFORM: 'android',
    GOOGLE_SERVICES_FILE: './planit-firebase-android.json',
    EXPO_PUBLIC_ADMOB_ANDROID_APP_ID: appId,
    EXPO_PUBLIC_ADMOB_ANDROID_BANNER_ID: bannerId,
    EXPO_PUBLIC_PREMIUM_SANDBOX: 'false',
    EXPO_PUBLIC_SCHEDULE_RECOGNITION: env.EXPO_PUBLIC_SCHEDULE_RECOGNITION || 'web',
  };
}

function stageAndroidProduction(dir, config, env) {
  const vars = androidProductionEnv(env);
  const data = fs.readFileSync(path.join(root, 'google-services.json'), 'utf8');
  const services = JSON.parse(data);
  if (services.project_info?.project_id !== FIREBASE_PRODUCTION_PROJECT_ID
    || !services.client?.some(c => c.client_info?.android_client_info?.package_name === 'com.artomk.planit')
    || /"private_key"|"client_secret"/.test(data)) {
    throw new Error('Expected the PlanIt production Android client configuration.');
  }
  fs.writeFileSync(path.join(dir, vars.GOOGLE_SERVICES_FILE), data);
  Object.assign(config.build.production.android.env, vars);
}

function configureBuild(config, profile, { platform, number, versionCode }) {
  const target = config.build[profile][platform] ??= {};
  target.env = { ...target.env, PLANIT_BUILD_NUMBER: String(number) };
  if (platform === 'android') {
    config.cli.appVersionSource = 'local';
    target.env.PLANIT_ANDROID_VERSION_CODE = String(versionCode);
  }
}

// EAS forwards profile variables to workers. Isolate each launch so two jobs
// can never overwrite each other's numbers or change the checked-in profile.
function stageClient(dir) {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--',
    '.gitignore', 'App.js', 'index.js', '*.config.js', 'package*.json', 'eas.json',
    'assets', 'modules', 'plugins', 'public', 'scripts', 'src', 'targets',
    'functions/src/attachmentLimits.cjs', 'functions/src/*Contract.cjs',
    ...['contract.cjs', 'word.js', 'imageGrid.js', 'pdfGrid.js', 'pdfLinks.js']
      .map(file => 'functions/src/scheduleRecognition/' + file),
  ], { cwd: root, encoding: 'utf8' });
  for (const file of files.split('\0').filter(Boolean)) {
    const source = path.join(root, file);
    if (!fs.existsSync(source)) continue;
    if (!fs.lstatSync(source).isFile()) throw new Error('Unexpected file in EAS client archive: ' + file);
    const dest = path.join(dir, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(source, dest);
  }
  // Git has already selected the sources. Reapplying its directory rules in EAS drops speech's Kotlin files.
  fs.writeFileSync(path.join(dir, '.easignore'), 'node_modules/\n.expo/\n.env*\ncredentials/\n');
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'junction');
}

function main(platform, profile) {
  if (!Object.hasOwn(profiles, platform) || !profiles[platform].includes(profile)) throw new Error('Expected a PlanIt EAS platform and profile.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planit-eas-'));
  try {
    stageClient(dir);
    const config = require(path.join(dir, 'eas.json'));
    const store = profile === 'production' || profile === 'testflight';
    const { env } = require('@expo/env').parseEnvFiles(
      (store ? ['.env.production.local', '.env'] : ['.env.development']).map(file => path.join(root, file)),
    );
    if (platform === 'android' && profile === 'production') {
      stageAndroidProduction(dir, config, env);
    }
    const build = reserveBuild(platform, require(path.join(dir, 'package.json')).version);
    configureBuild(config, profile, build);
    fs.writeFileSync(path.join(dir, 'eas.json'), JSON.stringify(config, null, 2));
    const vars = config.build[profile][platform].env;
    const result = spawnSync(process.execPath, [
      process.env.npm_execpath, 'exec', '--yes', '--package=eas-cli@latest', '--',
      'eas', 'build', '--platform', platform, '--profile', profile,
      ...(profile === 'testflight' ? ['--auto-submit'] : []),
    ], {
      cwd: dir,
      env: {
        EXPO_PUBLIC_ADMOB_ANDROID_APP_ID: env.EXPO_PUBLIC_ADMOB_ANDROID_APP_ID || '',
        EXPO_PUBLIC_ADMOB_ANDROID_BANNER_ID: env.EXPO_PUBLIC_ADMOB_ANDROID_BANNER_ID || '',
        ...process.env,
        ...config.build[profile].env, ...vars,
        EAS_NO_VCS: '1', EAS_PROJECT_ROOT: dir, EAS_BUILD_PLATFORM: platform,
        EXPO_PUBLIC_FORCE_TEST_ADS: profile === 'production' ? 'false' : 'true',
        ...(store && { __EXPO_CONFIG_MODE: 'production' }),
      },
      stdio: 'inherit',
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (require.main === module) main(...process.argv.slice(2));

module.exports = { androidProductionEnv, configureBuild, stageClient, stageAndroidProduction };
