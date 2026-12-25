const { execFileSync, spawnSync } = require('node:child_process');
const path = require('node:path');
const { FIREBASE_DEVELOPMENT_PROJECT_ID } = require('../src/config/firebaseProjects.cjs');

const project = 'planitflow-dev';
const documents = `projects/${project}/databases/(default)/documents`;
const sequence = 'planit_builds/sequence';
const runs = sequence + '/runs';
const integer = value => ({ integerValue: String(value) });

async function firestore() {
  if (FIREBASE_DEVELOPMENT_PROJECT_ID !== project) throw new Error('Unexpected development project.');
  const paths = process.env.PATH.split(path.delimiter).map(directory => path.dirname(directory));
  const cli = name => require(require.resolve('firebase-tools/lib/' + name, { paths }));
  const account = cli('auth').getProjectDefaultAccount(path.resolve(__dirname, '..'));
  if (!account) throw new Error('Sign in with npx firebase-tools login to number PlanIt builds.');
  await cli('requireAuth').requireAuth({ ...account, project });
  const token = await cli('apiv2').getAccessToken();
  return async (suffix, body) => {
    const response = await fetch('https://firestore.googleapis.com/v1/' + documents + suffix, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    });
    const data = await response.json();
    if (!response.ok) {
      const error = new Error(`Build registry in ${project}: HTTP ${response.status}.`);
      error.code = data.error?.status;
      throw error;
    }
    return data;
  };
}

function validateBuild(platform, version) {
  if (!['android', 'ios', 'web'].includes(platform) || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error('Expected web, android or ios and a PlanIt version.');
  }
}

async function reserve(request, platform, version) {
  validateBuild(platform, version);
  for (let attempt = 0; attempt < 12; attempt++) {
    const current = await request('/' + sequence);
    const number = Number(current.fields.number.integerValue) + 1;
    const android = Number(current.fields.android.integerValue) + Number(platform === 'android');
    if (!current.updateTime || !Number.isSafeInteger(number) || number < 383
      || !Number.isSafeInteger(android) || android < 30005 || android > 2100000000) {
      throw new Error('Invalid PlanIt build sequence.');
    }
    // The counter and its history entry must commit together, even for simultaneous launches.
    const fields = { number: integer(number), platform: { stringValue: platform }, version: { stringValue: version } };
    try {
      await request(':commit', { writes: [
        {
          update: { name: documents + '/' + sequence, fields: { number: integer(number), android: integer(android) } },
          currentDocument: { updateTime: current.updateTime },
        },
        {
          update: { name: documents + '/' + runs + '/' + number, fields },
          currentDocument: { exists: false },
          updateTransforms: [{ fieldPath: 'startedAt', setToServerValue: 'REQUEST_TIME' }],
        },
      ] });
      return { number, platform, version, ...(platform === 'android' && { versionCode: android }) };
    } catch (error) {
      if (!['FAILED_PRECONDITION', 'ABORTED', 'ALREADY_EXISTS'].includes(error.code)) throw error;
    }
  }
  throw new Error('Could not reserve a unique build number. Check the PlanIt build registry.');
}

// Keep the Firebase CLI and its login entirely on the launching computer.
function reserveBuild(platform, version = require('../package.json').version) {
  validateBuild(platform, version);
  if (!process.env.npm_execpath) throw new Error('Use npm run to start a numbered build.');
  const output = execFileSync(process.execPath, [
    process.env.npm_execpath, 'run', '--silent', 'build:reserve', '--', platform, version,
  ], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  const build = JSON.parse(output);
  if (build.platform !== platform || build.version !== version || !Number.isSafeInteger(build.number)) {
    throw new Error('Inconsistent PlanIt build reservation.');
  }
  console.log(`PlanIt ${version} #${build.number} (${platform})`);
  return build;
}

async function main([action, version = require('../package.json').version]) {
  if (action === 'export') {
    const build = reserveBuild('web');
    const result = spawnSync(process.execPath, [require.resolve('expo/bin/cli'), ...process.argv.slice(2)], {
      env: { ...process.env, PLANIT_BUILD_PLATFORM: 'web', PLANIT_BUILD_NUMBER: String(build.number) },
      stdio: 'inherit',
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
    return;
  }
  const request = await firestore();
  if (action === 'history') {
    const current = await request('/' + sequence);
    console.log('PlanIt #' + current.fields.number.integerValue);
    const page = await request('/' + runs + '?orderBy=number%20desc&pageSize=30');
    for (const { fields } of page.documents || []) {
      console.log('#' + fields.number.integerValue, fields.platform.stringValue, fields.version.stringValue,
        fields.startedAt.timestampValue);
    }
  } else {
    console.log(JSON.stringify(await reserve(request, action, version)));
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { reserve, reserveBuild };
