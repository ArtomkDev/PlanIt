const test = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const registry = require('../scripts/build-registry.cjs');
const { main, verifyWorkflow } = require('../scripts/codemagic-ios-dev.cjs');

const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const workflow = read('codemagic.yaml');
const branch = 'codemagic/ios-dev-check';
const sha = 'a'.repeat(40);
const id = 'b'.repeat(24);
const appId = '6b21359760c98ebb5ef3bf15';
const app = { id: appId, repository: { url: 'https://github.com/ArtomkDev/PlanIt' }, team_id: 'c'.repeat(24) };
const build = { id, index: 4, app_id: appId, workflow: { id: 'planit-ios-dev', source: 'file' }, branch,
  status: 'waiting', commit: { hash: sha }, artifacts: [] };

function simulate(t, { active = [], details = build, project = app, post, moveBranch = false, files = {} } = {}) {
  const previous = process.env.CM_API_TOKEN;
  process.env.CM_API_TOKEN = 'test-codemagic-token';
  t.after(() => {
    if (previous === undefined) delete process.env.CM_API_TOKEN;
    else process.env.CM_API_TOKEN = previous;
  });
  const output = [];
  const requests = [];
  t.mock.method(registry, 'reserveBuild', (platform, version) => {
    assert.equal(platform, 'ios');
    assert.equal(version, JSON.parse(files['package.json'] ?? read('package.json')).version);
    assert.deepEqual(requests.map(request => request.method), ['GET', 'GET']);
    return { number: 385 };
  });
  t.mock.method(console, 'log', (...values) => output.push(values.join(' ')));
  let lookups = 0;
  t.mock.method(childProcess, 'execFileSync', (bin, args, options) => {
    assert.equal(bin, 'git');
    assert.equal(args[0], 'ls-remote');
    assert.equal(options.env.CM_API_TOKEN, undefined);
    const hash = moveBranch && lookups++ ? 'f'.repeat(40) : sha;
    return hash + '\trefs/heads/' + branch + '\n';
  });
  t.mock.method(global, 'fetch', async (url, opts) => {
    const { hostname, pathname, searchParams } = new URL(url);
    assert.equal(opts.redirect, 'error');
    if (hostname === 'raw.githubusercontent.com') {
      assert.equal(opts.headers, undefined);
      const prefix = '/ArtomkDev/PlanIt/' + sha + '/';
      assert.ok(pathname.startsWith(prefix));
      const file = pathname.slice(prefix.length);
      return new Response(files[file] ?? read(file));
    }
    assert.equal(hostname, 'codemagic.io');
    assert.equal(opts.headers['x-auth-token'], 'test-codemagic-token');
    requests.push({ pathname, searchParams, method: opts.method, body: opts.body });
    if (opts.method === 'POST') return post ? post() : Response.json({ data: { id } }, { status: 202 });
    if (pathname === '/api/v3/apps/' + appId) return Response.json({ data: project });
    if (pathname === '/api/v3/teams/' + app.team_id + '/builds') return Response.json({ data: active });
    if (pathname === '/api/v3/builds/' + id) return Response.json({ data: details });
    assert.fail('Unexpected API path ' + pathname);
  });
  return { output, requests };
}

test('Codemagic and EAS enable AI and StoreKit testing for TestFlight on production Firebase', () => {
  const config = require('js-yaml').load(workflow).workflows['planit-ios-testflight'];
  const { vars } = config.environment;
  const eas = require('../eas.json').build.testflight.env;
  assert.equal(vars.EXPO_PUBLIC_FIREBASE_PROJECT_ID, 'planit-hub');
  for (const flag of ['EXPO_PUBLIC_SCHEDULE_RECOGNITION', 'EXPO_PUBLIC_TASK_ASSISTANT', 'PLANIT_TESTFLIGHT_STORE_TEST']) {
    assert.equal(vars[flag], 'true');
    assert.equal(vars[flag], eas[flag]);
  }
});

test('only the ad hoc Debug workflow for the dev Firebase project is eligible', () => {
  verifyWorkflow(workflow);
  for (const [from, to] of [
    ['CFBundleIcons.CFBundleAlternateIcons', 'CFBundleIcons'],
    ['planitflow-dev', 'planit-hub'], ['ad_hoc', 'app_store'], ['--config Debug', '--config Release'],
    ['planit_ios_dev', 'planit_ios_testflight'], ['com.artomk.planit', 'com.example.other'],
    ['    artifacts:', '    publishing: { app_store_connect: {} }\n    artifacts:'],
  ]) assert.throws(() => verifyWorkflow(workflow.replace(from, to)), /planit-ios-dev/);
});

test('listing, checking and invalid arguments never contact Codemagic', async t => {
  const { output, requests } = simulate(t);
  await main([]);
  await main(['check', branch]);
  assert.ok(output.some(line => line.includes('start ' + branch + ' ' + sha)));
  for (const args of [
    ['start', 'main', sha], ['start', 'codemagic/testflight-0.3.0', sha], ['start', branch, sha.slice(0, 7)],
    ['start', branch], ['start', branch, sha, '--force'], ['status', '../apps'], ['prepare', branch + '/../x'],
  ]) await assert.rejects(main(args), /npm run ios:dev/);
  await assert.rejects(main(['start', branch, 'e'.repeat(40)]), /SHA/);
  assert.equal(requests.length, 0);
});

test('missing native app check stops the build before any authenticated request', async t => {
  const { requests } = simulate(t, { files: { 'app.config.js': '' } });
  await assert.rejects(main(['start', branch, sha]), /App Check/);
  assert.equal(requests.length, 0);
});

test('a dev branch missing icons served by Metro stops before contacting Codemagic', async t => {
  const catalog = 'src/config/appIcons.cjs';
  const { requests } = simulate(t, { files: { [catalog]: read(catalog).replace("nativeName: 'Fuji'", 'nativeName: null') } });
  await assert.rejects(main(['check', branch]), /бракує іконок PlanIt \(Fuji\)/);
  await assert.rejects(main(['start', branch, sha]), /бракує іконок PlanIt \(Fuji\)/);
  assert.equal(requests.length, 0);
});

test('a stale lockfile prevents launching a build', async t => {
  const lock = JSON.parse(read('package-lock.json'));
  delete lock.packages['node_modules/@react-native-firebase/app-check'];
  const { requests } = simulate(t, { files: { 'package-lock.json': JSON.stringify(lock) } });
  await assert.rejects(main(['start', branch, sha]), /App Check/);
  assert.equal(requests.length, 0);
});

test('start checks for duplicates, posts once and prints the status command', async t => {
  const { requests, output } = simulate(t);
  await main(['start', branch, sha]);
  assert.deepEqual(requests.map(r => r.method), ['GET', 'GET', 'POST']);
  assert.deepEqual(Object.fromEntries(requests[1].searchParams), {
    app_id: appId, workflow_id: 'planit-ios-dev', branch, status: 'building',
  });
  assert.equal(requests[2].pathname, '/api/v3/apps/' + appId + '/builds');
  assert.deepEqual(JSON.parse(requests[2].body), {
    workflow_id: 'planit-ios-dev', branch, environment: { variables: { PLANIT_BUILD_NUMBER: '385' } },
  });
  assert.equal(registry.reserveBuild.mock.callCount(), 1);
  assert.ok(output.includes('npm run ios:dev -- status ' + id + ' ' + sha));
  assert.doesNotMatch(output.join(' '), /test-codemagic-token/);
});

test('a queued build is reported without another POST', async t => {
  const { requests, output } = simulate(t, { active: [build] });
  await main(['start', branch, sha]);
  await main(['recent']);
  assert.ok(output.some(line => line.includes('/build/' + id)));
  assert.ok(requests.every(r => r.method === 'GET'));
  assert.equal(requests.at(-1).searchParams.has('status'), false);
  assert.equal(registry.reserveBuild.mock.callCount(), 0);
});

test('no token means browser instructions and no API request', async t => {
  const { requests } = simulate(t);
  delete process.env.CM_API_TOKEN;
  await assert.rejects(main(['start', branch, sha]), /CM_API_TOKEN.*Chrome/);
  assert.equal(requests.length, 0);
});

test('a branch moved during preflight blocks the POST', async t => {
  const { requests } = simulate(t, { moveBranch: true });
  await assert.rejects(main(['start', branch, sha]), /Гілка змінилася/);
  assert.ok(requests.every(r => r.method === 'GET'));
});

test('a different repository cannot be built', async t => {
  const { requests } = simulate(t, { project: { ...app, repository: { url: 'https://example.org/' } } });
  await assert.rejects(main(['start', branch, sha]), /репозиторію/);
  assert.equal(requests.length, 1);
});

test('an inconclusive POST is never retried and raw error bodies are not printed', async t => {
  const { requests } = simulate(t, { post: () => new Response('private body', { status: 503 }) });
  await assert.rejects(main(['start', branch, sha]), error => /503.*recent/.test(error.message)
    && !error.message.includes('private body'));
  assert.equal(requests.filter(r => r.method === 'POST').length, 1);
});

test('status checks workflow, commit and IPA without printing a download URL', async t => {
  const details = { ...build, status: 'finished', artifacts: [{ name: 'PlanIt.ipa', short_lived_download_url: 'private' }] };
  const { output } = simulate(t, { details });
  await main(['status', id, sha]);
  assert.match(output.join(' '), /IPA доступний/);
  assert.doesNotMatch(output.join(' '), /private/);
  await assert.rejects(main(['status', id, 'c'.repeat(40)]), /SHA/);
  details.artifacts = [];
  await assert.rejects(main(['status', id]), /IPA/);
  details.status = 'failed';
  await assert.rejects(main(['status', id]), /IPA/);
  details.workflow = { id: 'planit-ios-testflight', source: 'file' };
  await assert.rejects(main(['status', id]), /iOS Dev/);
});
