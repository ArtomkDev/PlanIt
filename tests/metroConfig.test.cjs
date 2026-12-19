const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const { blockList } = require('../metro.config.js').resolver;
const isBlocked = filename => blockList.some(pattern => pattern.test(filename));
const pathVariants = relative => {
  const absolute = path.resolve(root, relative);
  return [absolute, absolute.replaceAll('\\', '/'), absolute.replaceAll('/', '\\')];
};

test('Metro excludes local output directories with native and watcher-normalized separators', () => {
  for (const folder of ['.agents', '.codex', '.expo', '.firebase', '.git', '.idx', 'android', 'builds', 'credentials', 'dist', 'graphify-out', 'web-build']) {
    for (const relative of [folder, `${folder}/generated/file.js`]) {
      for (const filename of pathVariants(relative)) assert.equal(isBlocked(filename), true, filename);
    }
  }
});

test('Metro excludes generated Android dependency output that changes during native builds', () => {
  for (const dependency of ['react-native-reanimated', '@expo/example', 'outer/node_modules/inner']) {
    for (const directory of ['build', '.cxx', '.gradle']) {
      for (const relative of [`node_modules/${dependency}/android/${directory}`, `node_modules/${dependency}/android/${directory}/generated/file.js`]) {
        for (const filename of pathVariants(relative)) assert.equal(isBlocked(filename), true, filename);
      }
    }
  }
});

test('Metro keeps application code, dependency sources and similarly named directories visible', () => {
  for (const relative of [
    'index.js',
    'src/pages/Settings/components/LegalDocumentScreen.jsx',
    'src/config/development/collegeSchedule.js',
    'src/components/android/Example.jsx',
    'node_modules/expo/package.json',
    'node_modules/expo-dev-client/index.js',
    'node_modules/react-native-reanimated/src/index.ts',
    'node_modules/react-native-reanimated/android/build.gradle',
    'node_modules/react-native-reanimated/android/src/main/Example.java',
    'android-backup/index.js',
    'builds-source/index.js',
  ]) {
    for (const filename of pathVariants(relative)) assert.equal(isBlocked(filename), false, filename);
  }
});

test('Metro keeps App Check secrets local and exchanges once per request only on Dev loopback', async t => {
  const { devAppCheck } = require('../scripts/dev-app-check.cjs');
  const env = { NODE_ENV: 'development', EXPO_PUBLIC_FIREBASE_PROJECT_ID: 'planitflow-dev',
    EXPO_PUBLIC_FIREBASE_APP_ID: '1:123:web:abc', EXPO_PUBLIC_FIREBASE_API_KEY: 'key' };
  const next = () => 'next';
  assert.equal(devAppCheck(next, { ...env, NODE_ENV: 'production' }), next);
  assert.equal(devAppCheck(next, { ...env, EXPO_PUBLIC_FIREBASE_PROJECT_ID: 'planit-hub' }), next);
  const read = t.mock.fn(async () => 'private');
  const middleware = devAppCheck(next, env, read);
  let count = 0;
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.match(url, /projects\/planitflow-dev\/apps\/1:123:web:abc:exchangeDebugToken/);
    assert.deepEqual(JSON.parse(options.body), { debugToken: 'private' });
    return { ok: true, json: async () => ({ token: 'fresh-' + ++count }) };
  });
  const headers = { host: 'localhost:8081', 'x-planit-dev': 'planitflow-dev' };
  const request = async patch => {
    const res = { setHeader() {}, writeHead(status) { this.status = status; return this; }, end(body) { this.body = body; } };
    await middleware({ url: '/_planit/app-check', method: 'POST', headers, socket: { remoteAddress: '127.0.0.1' }, ...patch }, res);
    return res.status || res.body;
  };
  assert.equal(await middleware({ url: '/index.bundle' }), 'next');
  assert.equal(await request({ socket: { remoteAddress: '192.168.1.10' } }), 403);
  assert.equal(await request({ headers: { ...headers, origin: 'https://external.example' } }), 403);
  assert.equal(await request({ headers: { ...headers, host: 'external.example:8081' } }), 403);
  assert.equal(await request({ method: 'GET' }), 403);
  assert.equal(read.mock.calls.length, 0);
  assert.deepEqual(await Promise.all([request(), request()]), ['fresh-1', 'fresh-2']);
  assert.equal(read.mock.calls.length, 1);
});

test('npx expo start shares pending registration with the browser on localhost:8082', async t => {
  const { devAppCheck } = require('../scripts/dev-app-check.cjs');
  const env = { NODE_ENV: 'development', npm_execpath: 'npm-cli.js', EXPO_PUBLIC_FIREBASE_PROJECT_ID: 'planitflow-dev',
    EXPO_PUBLIC_FIREBASE_APP_ID: '1:123:web:abc', EXPO_PUBLIC_FIREBASE_API_KEY: 'key' };
  const registration = Promise.withResolvers();
  const read = t.mock.fn(() => registration.promise);
  const middleware = devAppCheck(() => assert.fail(), env, read);
  assert.equal(read.mock.callCount(), 1);
  const headers = { host: 'localhost:8082', origin: 'http://localhost:8082', 'x-planit-dev': 'planitflow-dev' };
  const res = { setHeader() {}, end(value) { this.body = value; } };
  t.mock.method(global, 'fetch', async () => ({ ok: true, json: async () => ({ token: 'fresh' }) }));
  const pending = middleware({ url: '/_planit/app-check', method: 'POST', headers, socket: { remoteAddress: '::1' } }, res);
  registration.resolve('local');
  await pending;
  assert.equal(read.mock.callCount(), 1);
  assert.equal(res.body, 'fresh');
});
