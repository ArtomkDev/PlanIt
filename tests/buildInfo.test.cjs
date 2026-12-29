const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { getBuildInfo } = require('../scripts/build-info.cjs');

const { reserve } = require('../scripts/build-registry.cjs');
const { androidProductionEnv, configureBuild } = require('../scripts/build-eas.cjs');

const env = { PLANIT_BUILD_NUMBER: '383' };

function repository(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'planit-build-info-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, 'repo');
  fs.mkdirSync(cwd);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: 'pipe' });
  git('init', '-q');
  const commit = text => {
    fs.writeFileSync(path.join(cwd, 'app.js'), text);
    git('add', '.');
    git('-c', 'commit.gpgsign=false', 'commit', '-qm', text);
  };
  return { root, cwd, commit };
}

test('commits and local edits never advance a reserved number', t => {
  const { cwd, commit } = repository(t);
  commit('one');
  const first = getBuildInfo({ cwd, env });
  commit('two');
  const second = getBuildInfo({ cwd, env });
  assert.equal(first.number, 383);
  assert.equal(second.number, first.number);
  assert.notEqual(first.commit, second.commit);
  assert.match(second.commit, /^[0-9a-f]{7,}$/);
  fs.writeFileSync(path.join(cwd, 'app.js'), 'edited');
  assert.deepEqual(getBuildInfo({ cwd, env }), { ...second, commit: second.commit + '+' });
});

test('the same reservation works with a shallow checkout and without Git', t => {
  const { root, cwd, commit } = repository(t);
  commit('one');
  commit('two');
  const shallow = path.join(root, 'shallow');
  execFileSync('git', ['clone', '-q', '--depth=1', 'file://' + cwd, shallow], { stdio: 'pipe' });
  const info = getBuildInfo({ cwd: shallow, env });
  assert.equal(info.number, 383);
  assert.equal(info.commit, getBuildInfo({ cwd, env }).commit);
  assert.deepEqual(getBuildInfo({ cwd: shallow, env }), getBuildInfo({ cwd, env }));
  assert.deepEqual(getBuildInfo({ cwd: root, env }), { number: 383, channel: 'production' });
});

test('build metadata omits malformed commit values', () => {
  for (const value of [{}, '  ']) {
    assert.equal(getBuildInfo({ env: { ...env, EAS_BUILD_GIT_COMMIT_HASH: value } }).commit, undefined);
  }
});

test('the channel names the build profile', () => {
  const channel = values => getBuildInfo({ env: values }).channel;
  assert.equal(channel({ EAS_BUILD_PROFILE: 'preview' }), 'preview');
  assert.equal(channel({ PLANIT_TESTFLIGHT_STORE_TEST: 'true' }), 'testflight');
  assert.equal(channel({ PLANIT_TESTFLIGHT_STORE_TEST: 'false' }), 'production');
});

test('preview and config reads do not generate numbers and invalid overrides fail', () => {
  assert.equal(getBuildInfo({ env: {} }).number, undefined);
  for (const number of ['-1', '0', '382', '1.0', '', 'abc', '999999999999999999']) {
    assert.throws(() => getBuildInfo({ env: { PLANIT_BUILD_NUMBER: number } }), /PLANIT_BUILD_NUMBER/);
  }
});

function registry() {
  const history = [];
  let current = {
    fields: { number: { integerValue: '382' }, android: { integerValue: '30005' } },
    updateTime: 'initial',
  };
  const request = async (suffix, body) => {
    if (suffix === '/planit_builds/sequence') return current;
    assert.equal(suffix, ':commit');
    const [head, entry] = body.writes;
    assert.equal(head.update.name, 'projects/planitflow-dev/databases/(default)/documents/planit_builds/sequence');
    if (head.currentDocument.updateTime !== current.updateTime) {
      throw Object.assign(new Error('conflict'), { code: 'FAILED_PRECONDITION' });
    }
    const number = String(383 + history.length);
    assert.equal(head.update.fields.number.integerValue, number);
    assert.equal(entry.update.name, head.update.name + '/runs/' + number);
    assert.deepEqual(entry.currentDocument, { exists: false });
    assert.equal(entry.update.fields.number.integerValue, number);
    assert.deepEqual(entry.updateTransforms, [{ fieldPath: 'startedAt', setToServerValue: 'REQUEST_TIME' }]);
    history.push(entry.update.fields);
    current = { fields: head.update.fields, updateTime: number };
  };
  return { request, history };
}

test('web, Android and iOS share a sequence across repeated and changed versions', async () => {
  const { request, history } = registry();
  const builds = [];
  for (const [platform, version] of [
    ['web', '0.3.5'], ['android', '0.3.5'], ['ios', '0.3.5'], ['android', '0.3.5'], ['android', '0.4.0'],
  ]) {
    builds.push(await reserve(request, platform, version));
  }
  assert.deepEqual(builds.map(build => build.number), [383, 384, 385, 386, 387]);
  assert.deepEqual(builds.map(build => build.versionCode), [undefined, 30006, undefined, 30007, 30008]);
  assert.deepEqual(history.map(f => f.platform.stringValue), builds.map(b => b.platform));
  assert.deepEqual(history.map(f => f.version.stringValue), builds.map(b => b.version));
});

test('parallel builds retry only definite conflicts and never overwrite a reservation', async () => {
  const { request, history } = registry();
  const builds = await Promise.all(['android', 'web', 'ios', 'android'].map(p => reserve(request, p, '0.4.0')));
  assert.deepEqual(builds.map(b => b.number).sort(), [383, 384, 385, 386]);
  assert.equal(history.length, 4);
  let count = 0;
  await assert.rejects(reserve(async (path, body) => {
    if (!body) return request(path);
    count++;
    throw new Error('timeout');
  }, 'ios', '0.4.0'), /timeout/);
  assert.equal(count, 1);
  await assert.rejects(reserve(request, 'unknown', '0.4.0'), /Expected/);
  await assert.rejects(reserve(request, 'web', 'invalid'), /Expected/);
});

test('Android production validates AdMob before reservation and forwards only selected public settings', () => {
  const ids = {
    EXPO_PUBLIC_ADMOB_ANDROID_APP_ID: 'ca-app-pub-1234567890123456~1234567890',
    EXPO_PUBLIC_ADMOB_ANDROID_BANNER_ID: 'ca-app-pub-1234567890123456/1234567890',
  };
  assert.throws(() => androidProductionEnv({}), /AdMob/);
  assert.throws(() => androidProductionEnv({ ...ids, EXPO_PUBLIC_ADMOB_ANDROID_BANNER_ID: '' }), /AdMob/);
  assert.deepEqual(androidProductionEnv({ ...ids, PRIVATE_KEY: 'ignored' }), {
    __EXPO_CONFIG_MODE: 'production', PLANIT_BUILD_PLATFORM: 'android',
    GOOGLE_SERVICES_FILE: './planit-firebase-android.json',
    ...ids, EXPO_PUBLIC_PREMIUM_SANDBOX: 'false',
  });
  const profile = require('../eas.json').build.production.android.env;
  const web = { EXPO_PUBLIC_SCHEDULE_RECOGNITION: 'web', EXPO_PUBLIC_TASK_ASSISTANT: 'web' };
  const staged = { ...profile, ...androidProductionEnv({ ...ids, ...web }) };
  const local = fs.readFileSync(path.resolve(__dirname, '../scripts/build-aab.ps1'), 'utf8');
  assert.match(local, /\$androidEnv = \(Get-Content -Raw eas\.json \| ConvertFrom-Json\)\.build\.production\.android\.env/);
  for (const flag of Object.keys(web)) {
    assert.equal(staged[flag], 'true', flag);
    assert.ok(local.includes(`$env:${flag} = $androidEnv.${flag}`));
  }
});

test('iOS Free excludes purchases and the planner while retaining the agenda, AI and standard icons', t => {
  const { configureFreeIos } = require('../scripts/build-eas.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'planit-ios-free-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const file of ['package.json', 'src/config/appIcons.cjs', 'src/config/subjectIconPacks.cjs',
    'src/config/storeEdition.cjs', 'targets/PlanItWidgets/PlanItWidgets.swift']) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.copyFileSync(path.resolve(__dirname, '..', file), path.join(root, file));
  }
  configureFreeIos(root);
  const { APP_ICONS } = require(path.join(root, 'src/config/appIcons.cjs'));
  assert.deepEqual(APP_ICONS, require('../src/config/appIcons.cjs').APP_ICONS.filter(icon => !icon.premium));
  const { isVisibleSubjectIcon } = require(path.join(root, 'src/config/subjectIconPacks.cjs'));
  assert.equal(isVisibleSubjectIcon('rocket'), false);
  assert.equal(isVisibleSubjectIcon('math'), true);
  assert.ok(require(path.join(root, 'package.json')).expo.autolinking.ios.exclude.includes('react-native-purchases'));
  const swift = fs.readFileSync(path.join(root, 'targets/PlanItWidgets/PlanItWidgets.swift'), 'utf8');
  assert.doesNotMatch(swift, /StudyWidget\(\)/);
  assert.match(swift, /AgendaWidget\(\)/);
  assert.match(swift, /struct WidgetSurface/);
  const workflow = require('js-yaml').load(fs.readFileSync(path.resolve(__dirname, '../codemagic.yaml'), 'utf8')).workflows['planit-ios-free'];
  assert.equal(workflow.publishing, undefined);
  assert.equal(workflow.environment.vars.PLANIT_TESTFLIGHT_STORE_TEST, 'false');
  assert.equal(workflow.environment.vars.EXPO_PUBLIC_TASK_ASSISTANT, 'true');
  assert.equal(workflow.environment.vars.EXPO_PUBLIC_SCHEDULE_RECOGNITION, 'true');
  assert.equal(require('../src/config/storeEdition.cjs').orbitEnabled, true);
});

test('each EAS profile carries the same PlanIt number on the worker and keeps native numbering separate', () => {
  const { getAndroidVersionCode } = require('../src/config/appVersion.cjs');
  for (const profile of ['production', 'preview', 'ios-development', 'testflight', 'ios-simulator']) {
    const config = structuredClone(require('../eas.json'));
    configureBuild(config, profile, { platform: 'ios', number: 385 });
    assert.equal(getBuildInfo({ env: config.build[profile].ios.env }).number, 385);
    assert.equal(config.cli.appVersionSource, 'remote');
  }
  const config = structuredClone(require('../eas.json'));
  configureBuild(config, 'production', { platform: 'android', number: 384, versionCode: 30006 });
  const vars = config.build.production.android.env;
  assert.equal(config.cli.appVersionSource, 'local');
  assert.equal(getBuildInfo({ env: vars }).number, 384);
  assert.equal(getAndroidVersionCode('0.4.0', { reservedCode: vars.PLANIT_ANDROID_VERSION_CODE }), 30006);
  assert.throws(() => getAndroidVersionCode('0.4.0', { reservedCode: '384' }));
});

test('UI reads the installed dev client number even when Metro serves a different version', () => {
  const code = require('@babel/core').transformFileSync(require.resolve('../src/utils/appInfo.js'), {
    configFile: false, babelrc: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code;
  const load = (os, dev, manifest, executionEnvironment = 'bare') => {
    const modules = {
      'react-native': { Platform: { OS: os, select: values => values[os] } },
      'expo-application': { nativeBuildVersion: '30006' },
      expo: { requireOptionalNativeModule: () => ({ manifest }) },
      'expo-constants': {
        __esModule: true, ExecutionEnvironment: { StoreClient: 'storeClient' },
        default: { executionEnvironment, expoConfig: { version: '0.4.0', extra: { build: { number: 387 } } } },
      },
    };
    const exports = {};
    require('node:vm').runInNewContext(code, { exports, require: key => modules[key], __DEV__: dev });
    return exports;
  };
  const embedded = { version: '0.3.5', extra: { build: { number: 384 } } };
  assert.equal(load('android', true, JSON.stringify(embedded)).APP_VERSION_LABEL, '0.3.5 (384)');
  assert.equal(load('ios', true, embedded).BUILD.number, 384);
  assert.equal(load('ios', true, embedded, 'storeClient').BUILD.number, 387);
  assert.equal(load('web', true, embedded).BUILD.number, 387);
  assert.equal(load('android', false, embedded).APP_VERSION_LABEL, '0.4.0 (387)');
  assert.equal(load('android', false, embedded).BUILD.native, '30006');
});
