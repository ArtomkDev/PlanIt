const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { load, parseEnvFiles } = require('@expo/env');
const paymentPage = require('./payment-page.cjs');
const { FIREBASE_DEVELOPMENT_PROJECT_ID, FIREBASE_PRODUCTION_PROJECT_ID } = require('../src/config/firebaseProjects.cjs');
const { WEBSITE_URL, WEB_APP_URL } = require('../src/config/website.cjs');

const root = path.resolve(__dirname, '..');
const readJson = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function checkReleaseBilling(env, developmentKey) {
  assert.notEqual(env.EXPO_PUBLIC_PREMIUM_SANDBOX, 'true', 'The Orbit simulator belongs to development.');
  const key = env.EXPO_PUBLIC_REVENUECAT_WEB_KEY;
  if (key) {
    assert.ok(/^pdl_[a-zA-Z0-9]{10,80}$/.test(key), 'Use the public RevenueCat Paddle production SDK key.');
    assert.ok(key !== developmentKey, 'Development and production must use different RevenueCat apps.');
  }
}

function checkWebAI(env, developmentKey) {
  const recognition = env.EXPO_PUBLIC_SCHEDULE_RECOGNITION;
  const assistant = env.EXPO_PUBLIC_TASK_ASSISTANT;
  assert.ok(['web', 'true', 'local', 'false'].includes(recognition), 'Set EXPO_PUBLIC_SCHEDULE_RECOGNITION explicitly.');
  assert.ok(['web', 'true', 'false'].includes(assistant), 'Set EXPO_PUBLIC_TASK_ASSISTANT explicitly.');
  if ([recognition, assistant].some(mode => mode === 'web' || mode === 'true')) {
    const siteKey = env.EXPO_PUBLIC_RECOGNITION_RECAPTCHA_KEY?.trim();
    assert.ok(siteKey, 'Web AI requires the production App Check site key.');
    assert.ok(siteKey !== developmentKey?.trim(), 'Use different App Check site keys for production and development.');
  }
}

function checkConfig() {
  process.env.NODE_ENV ||= 'production';
  load(root, { silent: true });
  assert.equal(process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID, FIREBASE_PRODUCTION_PROJECT_ID, 'Use the production Firebase project.');
  assert.equal(process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN, new URL(WEB_APP_URL).host, 'Serve the popup OAuth callback from the app origin.');
  assert.equal(process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET, FIREBASE_PRODUCTION_PROJECT_ID + '.firebasestorage.app',
    'Use the production Firebase Storage bucket.');
  const development = parseEnvFiles(['.env.development.local', '.env.development'].map(file => path.join(root, file)), { systemEnv: {} });
  checkReleaseBilling(process.env, development.env.EXPO_PUBLIC_REVENUECAT_WEB_KEY);
  checkWebAI(process.env, development.env.EXPO_PUBLIC_RECOGNITION_RECAPTCHA_KEY);
  for (const key of ['API_KEY', 'APP_ID']) {
    assert.ok(process.env[`EXPO_PUBLIC_FIREBASE_${key}`], `Missing public Firebase ${key}.`);
  }
  const config = readJson('firebase.json');
  assert.equal(config.hosting.target, 'app');
  assert.equal(config.hosting.public, 'dist');
  assert.deepEqual(readJson('.firebaserc').targets[FIREBASE_PRODUCTION_PROJECT_ID].hosting.app, ['planitflow-app']);
  return config.hosting;
}

async function checkDeployedBilling(functions, key) {
  const { billingConfiguration } = await import('../functions/src/premium.js');
  assert.ok(key, 'Set EXPO_PUBLIC_REVENUECAT_WEB_KEY for production before publishing Orbit.');
  let price;
  let playSales;
  let appleConfig;
  for (const id of ['getAccountPublicId', 'premiumAccess', 'premiumWebhook', 'reconcilePremium', 'finishRefundedOrbit']) {
    const service = functions.find(item => item.id === id && item.region === 'europe-west1'
      && item.project === FIREBASE_PRODUCTION_PROJECT_ID);
    assert.ok(service, 'Deploy ' + id + ' to the production Firebase project before publishing Orbit.');
    const env = service.environmentVariables || {};
    const { access, paddlePrices, iosPublicKey, appStoreSandboxUids } = billingConfiguration(env, false);
    assert.ok(env.PLANIT_PREMIUM_SANDBOX !== 'true' && paddlePrices.length, 'Configure live Paddle prices for ' + id + '.');
    price ??= paddlePrices[0];
    assert.equal(price, paddlePrices[0], 'Use the same current Paddle price for all production billing functions.');
    if (id !== 'finishRefundedOrbit') {
      const enabled = env.PLANIT_BILLING_ENABLED === 'true';
      playSales ??= enabled;
      assert.equal(enabled, playSales, 'Use the same Google Play sales setting for all billing functions.');
      if (enabled) {
        assert.equal(access.storeProducts?.play_store, 'planit_premium:monthly', 'Check the Google Play base plan on ' + id + '.');
      }
      const appleSales = env.PLANIT_APP_STORE_BILLING_ENABLED === 'true';
      const products = env.PLANIT_APP_STORE_PRODUCT_IDS || '';
      const monthly = 'com.artomk.planit.premium.monthly';
      if (products) {
        assert.equal(products.split(',')[0].trim(), monthly, 'Check the App Store sales product on ' + id + '.');
      }
      if (appleSales || env.PLANIT_REVENUECAT_IOS_PUBLIC_KEY || env.PLANIT_APP_STORE_SANDBOX_UIDS) {
        assert.ok(iosPublicKey && access.storeProducts?.app_store === (appleSales ? monthly : null),
          'Check App Store sales on ' + id + '.');
      }
      const apple = JSON.stringify([appleSales, products, iosPublicKey, [...appStoreSandboxUids].sort()]);
      appleConfig ??= apple;
      assert.ok(apple === appleConfig, 'Use the same App Store sales and testing settings for all billing functions.');
    }
    if (id === 'getAccountPublicId' || id === 'premiumAccess') {
      assert.ok(access.webPriceId, 'Enable Orbit web sales for ' + id + ' after Paddle approval.');
      assert.ok(env.PLANIT_PREMIUM_TRIAL_ENABLED === 'true', 'Enable Orbit trials for ' + id + '.');
      assert.notEqual(env.PLANIT_TRIAL_WEB_ONLY, 'true', 'Remove the legacy web-only trial restriction on ' + id + '.');
    }
    const secrets = service.secretEnvironmentVariables || [];
    const cancellation = id === 'finishRefundedOrbit';
    if (id !== 'getAccountPublicId' && !cancellation) {
      assert.ok(secrets.some(item => item.key === 'REVENUECAT_API_KEY'), 'Bind the RevenueCat API key to ' + id + '.');
    }
    if (id === 'premiumAccess' || id === 'reconcilePremium' || cancellation) {
      assert.ok(secrets.some(item => item.key === 'PADDLE_PORTAL_KEY'), 'Bind the Paddle portal key to ' + id + '.');
    }
    if (id === 'reconcilePremium') {
      assert.ok(env.PLANIT_ORBIT_REFUND_NOTIFICATIONS === 'true' && secrets.some(item => item.key === 'SMTP_APP_PASSWORD'),
        'Enable Orbit refund notifications for support on reconcilePremium.');
    }
    if (id === 'premiumAccess' || id === 'reconcilePremium' || cancellation) {
      assert.equal(env.PLANIT_ORBIT_AUTO_REFUNDS, 'true', 'Enable automatic Orbit refunds on ' + id + '.');
    }
    assert.equal(secrets.some(item => item.key === 'PADDLE_REFUND_KEY'), id === 'reconcilePremium' || cancellation,
      'Bind the Paddle refund key only to the private refund workers.');
    assert.equal(secrets.some(item => item.key === 'PADDLE_CANCEL_KEY'), cancellation,
      'Bind the Paddle cancellation key only to finishRefundedOrbit.');
    if (id === 'premiumWebhook' || cancellation) {
      assert.equal(env.PLANIT_ORBIT_CANCEL_REFUNDED, 'true', 'Enable Orbit refund cancellation on ' + id + '.');
    }
    if (id === 'premiumWebhook') {
      assert.ok(secrets.some(item => item.key === 'REVENUECAT_WEBHOOK'), 'Bind the RevenueCat webhook secret to premiumWebhook.');
    }
  }
}

async function checkBilling() {
  checkConfig();
  assert.ok(process.env.EXPO_PUBLIC_PADDLE_CLIENT_TOKEN,
    'Set the Paddle Live client token to keep existing payment links working.');
  paymentPage(process.env.EXPO_PUBLIC_PADDLE_CLIENT_TOKEN);
  let metadata;
  try {
    metadata = JSON.parse(fs.readFileSync(0, 'utf8'));
  } catch {
    throw new Error('Could not read the production Firebase Functions list.');
  }
  assert.ok(metadata.status === 'success' && Array.isArray(metadata.result), 'Check Firebase access to production Functions.');
  await checkDeployedBilling(metadata.result, process.env.EXPO_PUBLIC_REVENUECAT_WEB_KEY);
  console.log('Verified production Orbit settings for the web release.');
}

async function checkExport(origin) {
  const hosting = checkConfig();
  const output = path.join(root, 'dist');
  const release = readJson('dist/release.json');
  assert.equal(release.origin, WEB_APP_URL);
  assert.equal(release.buildId, digest(JSON.stringify(release.files)));
  const html = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
  const paymentToken = process.env.EXPO_PUBLIC_PADDLE_CLIENT_TOKEN;
  if (paymentToken || release.files['pay.html']) {
    const page = fs.readFileSync(path.join(output, 'pay.html'), 'utf8');
    assert.ok(page === paymentPage(paymentToken), 'Rebuild the Paddle payment link with the configured client token.');
  }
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
  const clientSettings = new Set([
    process.env.EXPO_PUBLIC_FIREBASE_APP_ID, process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
    process.env.EXPO_PUBLIC_REVENUECAT_WEB_KEY,
    process.env.EXPO_PUBLIC_RECOGNITION_RECAPTCHA_KEY?.trim(),
  ].filter(Boolean));
  for (const [file, expected] of Object.entries(associations)) {
    assert.deepEqual(readJson('dist/' + file), expected);
  }
  for (const file of Object.keys(release.files)) {
    assert.ok(Object.hasOwn(associations, file) || !/(^|\/)\.|\.map$|\.(pem|key|jks|keystore)$/i.test(file), `Unexpected private or debug file: ${file}`);
    const bytes = fs.readFileSync(path.join(output, file));
    assert.equal(digest(bytes), release.files[file], `Stale build file: ${file}`);
    const text = bytes.toString('utf8');
    if (file.startsWith('_expo/static/js/web/')) {
      assert.ok(!text.includes(FIREBASE_DEVELOPMENT_PROJECT_ID + '.firebasestorage.app'), 'Development Firebase config in the release.');
      for (const value of clientSettings) if (text.includes(value)) clientSettings.delete(value);
    }
    assert.ok(!/-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/.test(text), `Private key in ${file}`);
    for (const [key, value] of secrets) assert.ok(!text.includes(value), `Private environment value ${key} in ${file}`);
    if (file.startsWith('_expo/static/') || file.startsWith('assets/')) {
      assert.match(file, /[.-][a-f0-9]{32}[.@-]/, `Immutable asset must be content hashed: ${file}`);
    }
  }
  assert.equal(clientSettings.size, 0, 'The web bundle must use the configured production Firebase and Orbit settings.');
  for (const [, asset] of html.matchAll(/(?:src|href)="(\/[^"?#]+)"/g)) {
    assert.ok(release.files[asset.slice(1)], `Missing HTML asset: ${asset}`);
  }
  if (origin) {
    const get = async (pathname, status = 200) => {
      const response = await fetch(new URL(pathname, origin), { redirect: 'manual', signal: AbortSignal.timeout(30000) });
      assert.equal(response.status, status, `${pathname}: HTTP status`);
      return response;
    };
    for (const route of ['/orbit', '/premium', '/settings/premium']) {
      const response = await get(route, 302);
      assert.equal(new URL(response.headers.get('location'), origin).href, new URL('/settings/orbit', origin).href);
    }
    const appRoutes = ['/', '/index.html', '/auth', '/password-reset', '/password-reset/', '/assistant', '/settings/about', '/settings/admin',
      '/settings/orbit', '/settings/orbit/planner', '/settings/orbit/assistant', '/share/DEPLOYTEST123'];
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
      } else if (file === 'pay.html') {
        const headers = hosting.headers.find(rule => rule.regex && new RegExp(rule.regex).test('/pay')).headers;
        const csp = headers.find(header => header.key === 'Content-Security-Policy').value;
        for (const payment of [response, await get('/pay?_ptxn=invalid'), await get('/pay/')]) {
          assert.match(payment.headers.get('cache-control'), /no-store/);
          assert.equal(payment.headers.get('content-security-policy'), csp);
          if (payment !== response) assert.equal(digest(Buffer.from(await payment.arrayBuffer())), release.files[file]);
        }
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
  Promise.resolve(args.includes('--billing') ? checkBilling()
    : args.includes('--config') ? checkConfig() : checkExport(urlIndex >= 0 ? args[urlIndex + 1] : liveOrigin))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { checkConfig, checkReleaseBilling, checkDeployedBilling, checkWebAI };
