const { execFile, spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdir, readFile, writeFile, mkdtemp, rm } = require('node:fs/promises');
const { homedir, tmpdir, hostname } = require('node:os');
const path = require('node:path');
const { promisify, stripVTControlCharacters } = require('node:util');
const { FIREBASE_DEVELOPMENT_PROJECT_ID: project } = require('../src/config/firebaseProjects.cjs');

const run = promisify(execFile);
const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function firebaseCommand() {
  const npm = process.env.npm_execpath?.replace(/npx-cli\.js$/i, 'npm-cli.js');
  if (!npm) throw new Error('launcher');
  return [npm, 'exec', '--prefer-offline', '--yes', '--package=firebase-tools@15.34.1', '--', 'firebase'];
}

async function register(appId, file, interactive) {
  // The CLI writes a debug log in its working directory. Keep it outside the checkout.
  const cwd = await mkdtemp(path.join(tmpdir(), 'planit-appcheck-'));
  try {
    const create = () => run(process.execPath, [
      ...firebaseCommand(), 'appcheck:debugtokens:create', '--app', appId, '--project', project,
      '--display-name', 'PlanIt Metro ' + hostname() + ' ' + path.basename(cwd).slice(-6), '--non-interactive',
    ], { cwd, timeout: interactive ? 120000 : 30000, env: { ...process.env, FORCE_COLOR: '0' } });
    const { stdout } = await create().catch(async error => {
      const output = stripVTControlCharacters([error.stdout, error.stderr].join('\n'));
      if (!/firebase login|failed to authenticate|authentication error/i.test(output)) throw error;
      if (!interactive) throw new Error('login');
      console.log('PlanIt Dev needs Firebase CLI sign-in to register this computer for App Check.');
      const login = spawn(process.execPath, [...firebaseCommand(), 'login', '--reauth'], { cwd, stdio: 'inherit' });
      const [status] = await once(login, 'exit');
      if (status !== 0) throw new Error('login');
      return create();
    });
    const token = stripVTControlCharacters(stdout).match(/Token:\s*([a-f0-9-]{36})\b/i)?.[1];
    if (!token) throw new Error('registration');
    await writeFile(file, token, { mode: 0o600, flag: 'wx' });
    return token;
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

async function loadToken(appId, interactive = false) {
  const directory = path.join(homedir(), '.planit');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, appId.replaceAll(':', '-') + '.debug');
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return register(appId, file, interactive);
  }
}

async function reverseAndroidPort(port) {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  const adb = sdk ? path.join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb') : 'adb';
  const { stdout } = await run(adb, ['devices'], { timeout: 5000 });
  for (const [, serial] of stdout.matchAll(/^(\S+)\s+device\s*$/gm)) {
    const target = 'tcp:' + port;
    const routes = await run(adb, ['-s', serial, 'reverse', '--list']);
    if (!routes.stdout.split(/\r?\n/).some(line => line.endsWith(target + ' ' + target))) {
      await run(adb, ['-s', serial, 'reverse', '--no-rebind', target, target]);
    }
  }
}

function devAppId(env) {
  const id = env.EXPO_PUBLIC_FIREBASE_APP_ID;
  return env.NODE_ENV === 'development' && env.EXPO_PUBLIC_FIREBASE_PROJECT_ID === project
    && env.EXPO_PUBLIC_FIREBASE_API_KEY && /^1:\d+:web:[a-f0-9]+$/.test(id) ? id : null;
}

function explainFailure(error) {
  if (error.message === 'launcher') return 'Start Metro with npx expo start.';
  if (error.message === 'login') return 'Sign in with npx firebase-tools login --reauth and restart Metro.';
  if (error.message === 'exchange') return 'Firebase rejected the local App Check token. Check its registration in planitflow-dev.';
  if (error.killed) return 'Firebase CLI timed out. Check the network and restart Metro.';
  if (error.code === 'EACCES' || error.code === 'EPERM') return 'Check write access to ~/.planit and the temporary directory.';
  if (/permission|forbidden|403/i.test([error.stdout, error.stderr].join('\n'))) {
    return 'The Firebase CLI account needs permission to register App Check tokens in planitflow-dev.';
  }
  return 'Check Firebase CLI access to planitflow-dev and the network connection.';
}

function devAppCheck(next, env = process.env, readToken = loadToken) {
  const appId = devAppId(env);
  if (!appId) return next;
  const key = env.EXPO_PUBLIC_FIREBASE_API_KEY;
  let registration;
  function getToken(interactive) {
    registration ??= readToken(appId, interactive).catch(error => { registration = null; throw error; });
    return registration;
  }

  // Only a developer starting Metro can trigger sign-in, never an HTTP request.
  if (env.npm_execpath && !env.CI && (env.EXPO_PUBLIC_TASK_ASSISTANT !== 'false'
    || !['false', 'local'].includes(env.EXPO_PUBLIC_SCHEDULE_RECOGNITION))) {
    getToken(!!process.stdin.isTTY).then(
      () => console.log('PlanIt Dev App Check: local registration ready.'),
      error => console.warn('PlanIt Dev App Check:', explainFailure(error)),
    );
  }
  return async (req, res, done) => {
    if (req.url !== '/_planit/app-check') return next(req, res, done);
    const { host, origin } = req.headers;
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST' || !loopback.has(req.socket.remoteAddress)
      || !/^(localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(host)
      || (origin && origin !== 'http://' + host && origin !== 'https://' + host)
      || req.headers['x-planit-dev'] !== project || req.headers['x-forwarded-for']) {
      res.writeHead(403).end();
      return;
    }
    try {
      const debugToken = await getToken(false);
      const response = await fetch('https://firebaseappcheck.googleapis.com/v1/projects/' + project
        + '/apps/' + appId + ':exchangeDebugToken?key=' + encodeURIComponent(key), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ debugToken }), signal: AbortSignal.timeout(8000),
      });
      const { token } = await response.json();
      if (!response.ok || !token) throw new Error('exchange');
      res.end(token);
    } catch (error) {
      console.warn('PlanIt Dev App Check:', explainFailure(error));
      res.writeHead(503).end();
    }
  };
}

module.exports = { devAppCheck, reverseAndroidPort };
