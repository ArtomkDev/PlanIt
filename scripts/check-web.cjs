const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { load } = require('@expo/env');
const { FIREBASE_PRODUCTION_PROJECT_ID } = require('../src/config/firebaseProjects.cjs');
const { WEBSITE_URL, WEB_APP_URL } = require('../src/config/website.cjs');

const root = path.resolve(__dirname, '..');
const readJson = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function checkConfig() {
  process.env.NODE_ENV ||= 'production';
  load(root, { silent: true });
  assert.equal(process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID, FIREBASE_PRODUCTION_PROJECT_ID, 'Use the production Firebase project.');
  assert.equal(process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN, new URL(WEB_APP_URL).host, 'Serve the popup OAuth callback from the app origin.');
  for (const key of ['API_KEY', 'APP_ID', 'STORAGE_BUCKET']) {
    assert.ok(process.env[`EXPO_PUBLIC_FIREBASE_${key}`], `Missing public Firebase ${key}.`);
  }
  const config = readJson('firebase.json');
  assert.equal(config.hosting.target, 'app');
  assert.equal(config.hosting.public, 'dist');
  assert.deepEqual(readJson('.firebaserc').targets[FIREBASE_PRODUCTION_PROJECT_ID].hosting.app, ['planitflow-app']);
  return config.hosting;
}

async function checkExport(origin) {
  const hosting = checkConfig();
  const output = path.join(root, 'dist');
  const release = readJson('dist/release.json');
  assert.equal(release.origin, WEB_APP_URL);
  assert.equal(release.buildId, digest(JSON.stringify(release.files)));
  const html = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
  const policy = hosting.headers.flatMap(rule => rule.headers)
    .find(header => header.key === 'Content-Security-Policy').value;
  const scripts = policy.split(';').map(value => value.trim()).find(value => value.startsWith('script-src '));
  for (const [, attributes, script] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc=/.test(attributes)) continue;
    const hash = createHash('sha256').update(script.replace(/\r\n?/g, '\n')).digest('base64');
    assert.ok(scripts.split(/\s+/).includes(`'sha256-${hash}'`), 'The exported inline script is not authorized by the Hosting CSP.');
  }
  assert.match(html, /<meta name="robots" content="noindex"/);
  const head = html.split('</head>')[0];
  assert.match(head, /<meta property="og:title" content="[^"]+"/);
  assert.match(head, /<meta property="og:description" content="[^"]+"/);
  const socialImage = head.match(/<meta property="og:image" content="([^"]+)"/)?.[1];
  assert.ok(socialImage, 'Missing social preview image in the HTML head.');
  assert.equal(new URL(socialImage).origin, WEBSITE_URL);
  assert.match(head, /<meta name="twitter:card" content="summary_large_image"/);
  assert.match(fs.readFileSync(path.join(output, 'robots.txt'), 'utf8'), /Allow: \/\s*$/);
  const actualFiles = fs.readdirSync(output, { recursive: true })
    .filter(file => fs.statSync(path.join(output, file)).isFile())
    .map(file => file.split(path.sep).join('/')).sort();
  assert.deepEqual(actualFiles, [...Object.keys(release.files), 'release.json'].sort(), 'Rebuild after changing export files.');
  const secrets = Object.entries(process.env).filter(([key, value]) =>
    !key.startsWith('EXPO_PUBLIC_') && /SECRET|PASSWORD|PRIVATE_KEY|TOKEN|KEYSTORE/i.test(key) && value.length >= 8,
  );
  const associations = require('./app-associations.cjs')(FIREBASE_PRODUCTION_PROJECT_ID);
  for (const [file, expected] of Object.entries(associations)) {
    assert.deepEqual(readJson('dist/' + file), expected);
  }
  for (const file of Object.keys(release.files)) {
    assert.ok(Object.hasOwn(associations, file) || !/(^|\/)\.|\.map$|\.(pem|key|jks|keystore)$/i.test(file), `Unexpected private or debug file: ${file}`);
    const bytes = fs.readFileSync(path.join(output, file));
    assert.equal(digest(bytes), release.files[file], `Stale build file: ${file}`);
    const text = bytes.toString('utf8');
    assert.ok(!/-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/.test(text), `Private key in ${file}`);
    for (const [key, value] of secrets) assert.ok(!text.includes(value), `Private environment value ${key} in ${file}`);
    if (file.startsWith('_expo/static/') || file.startsWith('assets/')) {
      assert.match(file, /[.-][a-f0-9]{32}[.@-]/, `Immutable asset must be content hashed: ${file}`);
    }
  }
  for (const [, asset] of html.matchAll(/(?:src|href)="(\/[^"?#]+)"/g)) {
    assert.ok(release.files[asset.slice(1)], `Missing HTML asset: ${asset}`);
  }
  if (origin) {
    const get = async (pathname, status = 200) => {
      const response = await fetch(new URL(pathname, origin), { redirect: 'manual', signal: AbortSignal.timeout(30000) });
      assert.equal(response.status, status, `${pathname}: HTTP status`);
      return response;
    };
    const appRoutes = ['/', '/index.html', '/auth', '/password-reset', '/password-reset/', '/settings/about', '/settings/admin', '/share/DEPLOYTEST123'];
    const responses = await Promise.all(appRoutes.map(async route => [route, await get(route)]));
    const expectedCsp = policy.split(';').map(value => value.trim());
    const headerErrors = [];
    for (const [route, response] of responses) {
      const cache = response.headers.get('cache-control');
      const expectedCache = /^\/(auth|password-reset|settings\/admin|share)(\/|$)/.test(route) ? 'no-store' : 'no-cache';
      if (!(cache ?? '').split(',').some(value => value.trim() === expectedCache)) {
        headerErrors.push(`${route}: cache-control expected ${expectedCache}, received ${cache ?? '(missing)'}`);
      }
      const csp = response.headers.get('content-security-policy');
      if (new URL(origin).protocol === 'https:' && !response.headers.has('strict-transport-security')) {
        headerErrors.push(`${route}: missing strict-transport-security`);
      }
      const directives = (csp ?? '').split(';').map(directive => directive.trim());
      if (!expectedCsp.every(directive => directives.includes(directive))) {
        headerErrors.push(`${route}: content-security-policy expected ${expectedCsp.join('; ')}, received ${csp ?? '(missing)'}`);
      }
      const robots = response.headers.get('x-robots-tag');
      if (!/\bnoindex\b/.test(robots ?? '')) {
        headerErrors.push(`${route}: x-robots-tag expected noindex, received ${robots ?? '(missing)'}`);
      }
    }
    if (headerErrors.length) throw new Error(`Hosting route headers:\n${headerErrors.join('\n')}`);
    const published = await (await get('/release.json')).json();
    assert.equal(published.buildId, release.buildId, 'Published release differs from local build.');
    const preview = await fetch(socialImage, { signal: AbortSignal.timeout(30000) });
    assert.equal(preview.status, 200, 'Social preview image must be publicly accessible.');
    assert.match(preview.headers.get('content-type'), /^image\/png\b/);
    await preview.body.cancel();
    for (const [route, response] of responses) {
      assert.equal(digest(Buffer.from(await response.arrayBuffer())), release.files['index.html'], `${route}: SPA shell`);
    }
    for (const file of Object.keys(release.files)) {
      const response = await get('/' + file);
      if (Object.hasOwn(associations, file)) assert.match(response.headers.get('content-type'), /application\/json/);
      if (file.endsWith('.js')) assert.match(response.headers.get('content-type'), /javascript/);
      if (file.startsWith('assets/') || file.startsWith('_expo/static/')) {
        assert.match(response.headers.get('cache-control'), /immutable/);
      } else assert.match(response.headers.get('cache-control'), /no-cache/);
      assert.equal(digest(Buffer.from(await response.arrayBuffer())), release.files[file], `Published asset differs: ${file}`);
    }
    for (const missing of ['/assets/missing.png', '/assets/missing', '/_expo/static/js/web/missing.js', '/missing.css', '/missing.woff2']) {
      await get(missing, 404);
    }
    if (new URL(origin).protocol === 'https:') {
      const helper = await get('/__/auth/iframe.js');
      assert.match(helper.headers.get('content-type'), /javascript/);
      const firebase = await (await get('/__/firebase/init.json')).json();
      assert.equal(firebase.projectId, FIREBASE_PRODUCTION_PROJECT_ID);
    }
  }
  assert.ok(hosting.headers.some(rule => rule.headers.some(header => header.key === 'X-Robots-Tag' && header.value === 'noindex')));
  console.log(`Verified web release ${release.buildId.slice(0, 12)}${origin ? ` at ${origin}` : ''}: ${Object.keys(release.files).length} files, routing, indexing, caching and private-value checks.`);
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const urlIndex = args.indexOf('--url');
  const liveOrigin = args.includes('--live') ? WEB_APP_URL : undefined;
  Promise.resolve(args.includes('--config') ? checkConfig() : checkExport(urlIndex >= 0 ? args[urlIndex + 1] : liveOrigin))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { checkConfig };
