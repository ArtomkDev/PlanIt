const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const vm = require('node:vm');
const babel = require('@babel/core');
const { getStateFromPath, getPathFromState } = require('@react-navigation/core');
const hosting = require('../firebase.json').hosting;
const { WEBSITE_URL, WEB_APP_URL } = require('../src/config/website.cjs');
const { checkReleaseBilling, checkDeployedBilling, checkWebAI } = require('../scripts/check-web.cjs');
const paymentPage = require('../scripts/payment-page.cjs');

test('the payment page only initializes Paddle for a single transaction from a payment link', async () => {
  const token = 'live_' + 'a'.repeat(27);
  for (const invalid of [undefined, 'test_' + 'b'.repeat(27), 'pdl_live_apikey_invalid', token + '"']) {
    assert.throws(() => paymentPage(invalid), /public Paddle Live/);
  }
  const html = paymentPage(token);
  assert.ok(html.includes('data-token="' + token + '"'));
  assert.ok(html.includes('href="/settings/orbit"'));
  assert.ok(!html.includes('{{'));
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const hash = createHash('sha256').update(script).digest('base64');
  const headers = hosting.headers.find(rule => rule.regex && new RegExp(rule.regex).test('/pay.html')).headers;
  for (const path of ['/pay', '/pay/']) {
    assert.equal(hosting.rewrites.find(rule => new RegExp(rule.regex).test(path))?.destination, '/pay.html');
    assert.equal(hosting.headers.find(rule => rule.regex && new RegExp(rule.regex).test(path)).headers, headers);
  }
  assert.equal(hosting.rewrites.some(rule => new RegExp(rule.regex).test('/payment')), false);
  assert.ok(headers.some(h => h.key === 'Cache-Control' && h.value === 'no-store'));
  assert.ok(headers.some(h => h.key === 'Content-Security-Policy'
    && h.value.includes(`script-src 'sha256-${hash}' https://cdn.paddle.com/paddle/v2/paddle.js;`)));
  const valid = '_ptxn=txn_' + 'a'.repeat(26);
  for (const search of ['', '?_ptxn=wrong', '?' + valid + '&' + valid, '?' + valid]) {
    const message = { dataset: { uk: 'uk' } };
    const main = { dataset: { token }, querySelector: () => message, querySelectorAll: () => [message] };
    const scripts = [];
    const document = {
      documentElement: {}, querySelector: () => main, createElement: () => ({}),
      getElementById: id => ({ textContent: id }), head: { append: item => scripts.push(item) },
    };
    const calls = [];
    const window = { Paddle: { Initialize: options => calls.push(options) } };
    vm.runInNewContext(script, { document, navigator: { language: 'uk-UA' }, location: { search }, URLSearchParams, window });
    assert.equal(document.documentElement.lang, 'uk');
    if (search !== '?' + valid) {
      assert.equal(message.textContent, 'uk');
      assert.equal(scripts.length, 0);
      continue;
    }
    assert.equal(scripts.length, 1);
    assert.equal(scripts[0].src, 'https://cdn.paddle.com/paddle/v2/paddle.js');
    assert.equal(message.textContent, 'loading');
    await scripts[0].onload();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].token, token);
    calls[0].eventCallback({ name: 'checkout.error' });
    assert.equal(message.textContent, 'error');
    calls[0].eventCallback({ name: 'checkout.closed' });
    assert.equal(message.hidden, true);
  }
});

test('web release checks both Orbit AI features and keeps development App Check separate', () => {
  const env = { EXPO_PUBLIC_SCHEDULE_RECOGNITION: 'web', EXPO_PUBLIC_TASK_ASSISTANT: 'web' };
  const validate = changes => checkWebAI({ ...env, ...changes }, 'dev-key');
  validate({ EXPO_PUBLIC_RECOGNITION_RECAPTCHA_KEY: 'live-key' });
  validate({ EXPO_PUBLIC_SCHEDULE_RECOGNITION: 'local', EXPO_PUBLIC_TASK_ASSISTANT: 'false' });
  assert.throws(() => validate({ EXPO_PUBLIC_TASK_ASSISTANT: undefined }), /EXPO_PUBLIC_TASK_ASSISTANT/);
  assert.throws(() => validate({ EXPO_PUBLIC_SCHEDULE_RECOGNITION: '' }), /EXPO_PUBLIC_SCHEDULE_RECOGNITION/);
  assert.throws(() => validate({ EXPO_PUBLIC_TASK_ASSISTANT: 'false' }), /App Check/);
  assert.throws(() => validate({ EXPO_PUBLIC_SCHEDULE_RECOGNITION: 'local' }), /App Check/);
  assert.throws(() => validate({ EXPO_PUBLIC_RECOGNITION_RECAPTCHA_KEY: ' dev-key ' }), /different App Check/);
});

test('web release rejects the Orbit simulator, development SDK key and non-public credentials', () => {
  const developmentKey = 'pdl_development123';
  const release = { EXPO_PUBLIC_REVENUECAT_WEB_KEY: 'pdl_production123' };
  checkReleaseBilling(release, developmentKey);
  assert.throws(() => checkReleaseBilling({ ...release, EXPO_PUBLIC_PREMIUM_SANDBOX: 'true' }), /simulator/);
  for (const key of [developmentKey, 'pdl_sb_development123', 'pdl_live_apikey_invalid', 'sk_private']) {
    assert.throws(() => checkReleaseBilling({ EXPO_PUBLIC_REVENUECAT_WEB_KEY: key }, developmentKey), /RevenueCat/);
  }
});

test('web publication requires matching live prices, trial, verification and webhook in production', async () => {
  const key = 'pdl_production123';
  const services = ['getAccountPublicId', 'premiumAccess', 'premiumWebhook', 'reconcilePremium', 'finishRefundedOrbit'].map(id => ({
    id, region: 'europe-west1', project: 'planit-hub',
    environmentVariables: {
      PLANIT_WEB_BILLING_ENABLED: 'true', PLANIT_PREMIUM_TRIAL_ENABLED: 'true',
      PLANIT_PADDLE_PRICE_IDS: 'pri_01hv8y5ehszzq0yv20ttx3166y', PLANIT_ORBIT_REFUND_NOTIFICATIONS: 'true',
      PLANIT_ORBIT_AUTO_REFUNDS: 'true', PLANIT_ORBIT_CANCEL_REFUNDED: 'true',
    },
    secretEnvironmentVariables: id === 'finishRefundedOrbit' ? [
      { key: 'PADDLE_PORTAL_KEY' }, { key: 'PADDLE_REFUND_KEY' }, { key: 'PADDLE_CANCEL_KEY' },
    ] : id === 'getAccountPublicId' ? [] : [
      { key: 'REVENUECAT_API_KEY' }, ...(id === 'premiumWebhook' ? [{ key: 'REVENUECAT_WEBHOOK' }] : []),
      ...(['premiumAccess', 'reconcilePremium'].includes(id) ? [{ key: 'PADDLE_PORTAL_KEY' }] : []),
      ...(id === 'reconcilePremium' ? [{ key: 'SMTP_APP_PASSWORD' }, { key: 'PADDLE_REFUND_KEY' }] : []),
    ],
  }));
  await checkDeployedBilling(services, key);
  const play = structuredClone(services);
  for (const service of play.slice(0, 4)) {
    Object.assign(service.environmentVariables, {
      PLANIT_BILLING_ENABLED: 'true', PLANIT_PLAY_STORE_PRODUCT_IDS: 'planit_premium:monthly',
    });
  }
  await checkDeployedBilling(play, key);
  const apple = structuredClone(services);
  for (const service of apple.slice(0, 4)) {
    Object.assign(service.environmentVariables, {
      PLANIT_APP_STORE_BILLING_ENABLED: 'true', PLANIT_APP_STORE_PRODUCT_IDS: 'com.artomk.planit.premium.monthly',
      PLANIT_REVENUECAT_IOS_PUBLIC_KEY: 'appl_publictestkey', PLANIT_APP_STORE_SANDBOX_UIDS: 'tester',
    });
  }
  await checkDeployedBilling(apple, key);
  for (const patch of [
    { PLANIT_APP_STORE_BILLING_ENABLED: 'false' },
    { PLANIT_REVENUECAT_IOS_PUBLIC_KEY: 'sk_notpublic' },
    { PLANIT_REVENUECAT_IOS_PUBLIC_KEY: 'appl_differentkey' },
    { PLANIT_APP_STORE_SANDBOX_UIDS: 'other' },
    { PLANIT_APP_STORE_PRODUCT_IDS: 'other' },
  ]) {
    const changed = structuredClone(apple);
    Object.assign(changed[1].environmentVariables, patch);
    await assert.rejects(checkDeployedBilling(changed, key), /App Store sales/);
  }
  for (const service of apple.slice(0, 4)) service.environmentVariables.PLANIT_APP_STORE_BILLING_ENABLED = 'false';
  await checkDeployedBilling(apple, key);
  for (const service of apple.slice(0, 4)) {
    delete service.environmentVariables.PLANIT_REVENUECAT_IOS_PUBLIC_KEY;
    delete service.environmentVariables.PLANIT_APP_STORE_SANDBOX_UIDS;
  }
  await checkDeployedBilling(apple, key);
  for (const service of apple.slice(0, 4)) service.environmentVariables.PLANIT_APP_STORE_BILLING_ENABLED = 'true';
  await assert.rejects(checkDeployedBilling(apple, key), /App Store sales/);
  for (const patch of [
    { PLANIT_PLAY_STORE_PRODUCT_IDS: '' },
    { PLANIT_PLAY_STORE_PRODUCT_IDS: 'planit_premium:annual' },
    { PLANIT_APP_STORE_PRODUCT_IDS: 'premium.monthly' },
  ]) {
    const changed = structuredClone(play);
    Object.assign(changed[2].environmentVariables, patch);
    await assert.rejects(checkDeployedBilling(changed, key), /Google Play base plan|App Store sales/);
  }
  await assert.rejects(checkDeployedBilling(services), /EXPO_PUBLIC_REVENUECAT_WEB_KEY/);
  await assert.rejects(checkDeployedBilling(services.slice(0, 3), key), /reconcilePremium/);
  for (const [index, patch, message] of [
    [0, { project: 'planitflow-dev' }, /getAccountPublicId/],
    [4, { secretEnvironmentVariables: services[4].secretEnvironmentVariables.slice(0, -1) }, /cancellation key/],
    [2, { environmentVariables: { PLANIT_ORBIT_CANCEL_REFUNDED: 'false' } }, /refund cancellation/],
    [2, { secretEnvironmentVariables: [...services[2].secretEnvironmentVariables, { key: 'PADDLE_CANCEL_KEY' }] }, /cancellation key/],
    [1, { secretEnvironmentVariables: [] }, /API key/],
    [1, { secretEnvironmentVariables: [{ key: 'REVENUECAT_API_KEY' }] }, /Paddle portal key/],
    [1, { environmentVariables: { PLANIT_ORBIT_AUTO_REFUNDS: 'false' } }, /automatic Orbit refunds/],
    [1, { secretEnvironmentVariables: services[3].secretEnvironmentVariables }, /refund key/],
    [3, { secretEnvironmentVariables: services[3].secretEnvironmentVariables.slice(0, -1) }, /refund key/],
    [3, { environmentVariables: { PLANIT_ORBIT_REFUND_NOTIFICATIONS: 'false' } }, /refund notifications/],
    [3, { secretEnvironmentVariables: [{ key: 'REVENUECAT_API_KEY' }, { key: 'PADDLE_PORTAL_KEY' }] }, /refund notifications/],
    [2, { secretEnvironmentVariables: [{ key: 'REVENUECAT_API_KEY' }] }, /webhook secret/],
    [0, { environmentVariables: { PLANIT_PREMIUM_TRIAL_ENABLED: 'false' } }, /trials/],
    [1, { environmentVariables: { PLANIT_WEB_BILLING_ENABLED: 'false' } }, /sales/],
    [0, { environmentVariables: { PLANIT_TRIAL_WEB_ONLY: 'true' } }, /web-only/],
    [1, { environmentVariables: { PLANIT_TRIAL_WEB_ONLY: 'true' } }, /web-only/],
    [1, { environmentVariables: { PLANIT_PREMIUM_TRIAL_ENABLED: 'false' } }, /trials/],
    [1, { environmentVariables: { PLANIT_BILLING_ENABLED: 'true' } }, /same Google Play sales/],
    [2, { environmentVariables: { PLANIT_PREMIUM_SANDBOX: 'true' } }, /live Paddle/],
    [3, { environmentVariables: { PLANIT_PADDLE_PRICE_IDS: 'pri_01hv8y5ehszzq0yv20ttx3166z' } }, /same current/],
  ]) {
    const changed = structuredClone(services);
    if (patch.environmentVariables) Object.assign(changed[index].environmentVariables, patch.environmentVariables);
    else Object.assign(changed[index], patch);
    await assert.rejects(checkDeployedBilling(changed, key), message);
  }
});

const compiled = babel.transformFileSync(require.resolve('../src/navigation/mainLayoutLinking.web.js'), {
  plugins: ['@babel/plugin-transform-modules-commonjs'],
}).code;
const context = { exports: {} };
vm.runInNewContext(compiled, context);
const navigationConfig = { screens: { MainLayout: context.exports.default, SharedSchedule: 'share/:code' } };

const focusedRoutes = state => {
  const routes = [];
  for (let nested = state; nested; nested = routes.at(-1).state) {
    routes.push(nested.routes[nested.index ?? nested.routes.length - 1]);
  }
  return routes;
};

test('application URLs use short public paths and restore the requested screen', () => {
  const navigator = fs.readFileSync(require.resolve('../src/navigation/TabNavigator.jsx'), 'utf8');
  const settingsScreens = [...navigator.matchAll(/<Stack.Screen name="([^"]+)"/g)].map(match => match[1]);
  const webScreens = settingsScreens.filter(name => name !== 'AppIcon');
  assert.deepEqual(Object.keys(navigationConfig.screens.MainLayout.screens.Tabs.screens.SettingsTab.screens).sort(), webScreens.sort());
  assert.equal(getStateFromPath('/settings/app-icon', navigationConfig), undefined);
  const routes = {
    '/': ['ScheduleTab'],
    '/tasks': ['TasksTab'],
    '/assistant': ['AssistantTab'],
    '/settings': ['SettingsTab', 'SettingsOverview'],
    '/settings/account': ['SettingsTab', 'AccountSettings'],
    '/settings/admin': ['SettingsTab', 'Administration'],
    '/settings/account/password': ['SettingsTab', 'ChangePassword'],
    '/settings/theme': ['SettingsTab', 'Theme'],
    '/settings/files': ['SettingsTab', 'FileLibrary'],
    '/settings/general': ['SettingsTab', 'General'],
    '/settings/keyboard': ['SettingsTab', 'KeyboardShortcuts'],
    '/settings/orbit': ['SettingsTab', 'Premium'],
    '/settings/orbit/planner': ['SettingsTab', 'WeeklyPlanner'],
    '/settings/orbit/assistant': ['SettingsTab', 'TaskAssistant'],
    '/settings/schedule/web-test': ['SettingsTab', 'ScheduleEditorScreen'],
    '/settings/legal/privacy': ['SettingsTab', 'LegalDocument'],
  };
  for (const [path, screens] of Object.entries(routes)) {
    const state = getStateFromPath(path, navigationConfig);
    assert.deepEqual(focusedRoutes(state).map(route => route.name), ['MainLayout', 'Tabs', ...screens], path);
    assert.equal(getPathFromState(state, navigationConfig), path);
  }
  for (const suffix of ['', '/planner', '/assistant']) {
    const legacy = getStateFromPath('/settings/premium' + suffix, navigationConfig);
    assert.equal(getPathFromState(legacy, navigationConfig), '/settings/orbit' + suffix);
  }
  for (const path of ['/orbit', '/premium', '/settings/premium']) {
    const rule = hosting.redirects.find(item => new RegExp(item.regex).test(path));
    assert.equal(rule.destination, '/settings/orbit');
    assert.equal(rule.type, 302);
  }
  const editor = focusedRoutes(getStateFromPath('/settings/schedule/web-test', navigationConfig)).at(-1);
  assert.equal(editor.params.scheduleId, 'web-test');
  assert.equal(getStateFromPath('/MainLayout/Tabs/SettingsTab/AccountSettings', navigationConfig), undefined);
  const share = getStateFromPath('/share/DEPLOYTEST123', navigationConfig);
  assert.equal(share.routes[0].name, 'SharedSchedule');
  assert.equal(share.routes[0].params.code, 'DEPLOYTEST123');
});

test('in-app intents and unrelated schedule ids stay out of application URLs', () => {
  const tabsState = (name, params) => ({
    routes: [{ name: 'MainLayout', state: { routes: [{ name: 'Tabs', state: { routes: [{ name, params }] } }] } }],
  });
  assert.equal(getPathFromState(tabsState('TasksTab', { createTaskIntent: { requestId: 1 } }), navigationConfig), '/tasks');
  assert.equal(getPathFromState(tabsState('AssistantTab', { voiceRequest: 1, createRequest: 2, scheduleId: 'private' }), navigationConfig), '/assistant');
  assert.equal(getPathFromState(tabsState('ScheduleTab', { lessonViewIntent: { requestId: 1 } }), navigationConfig), '/');
  const plannerPath = '/settings/orbit/planner';
  for (const params of [{ fromSchedule: true }, { fromTasks: true, scheduleIds: ['private'] }]) {
    const state = getStateFromPath(plannerPath, navigationConfig);
    focusedRoutes(state).at(-1).params = params;
    assert.equal(getPathFromState(state, navigationConfig), plannerPath);
  }
  const settings = fs.readFileSync(require.resolve('../src/pages/Settings/Settings.jsx'), 'utf8');
  assert.match(settings, /navigation\.navigate\(item\.screen, item\.params\)/);
});

function signOutHandler({ confirmed = true, fail = false, refused = false, guest = false } = {}) {
  const source = fs.readFileSync(require.resolve('../src/pages/Settings/useSettingsSections.jsx'), 'utf8');
  const handlers = {};
  babel.traverse(babel.parseSync(source, { configFile: false, parserOpts: { plugins: ['jsx'] } }), {
    VariableDeclarator(path) {
      if (['performSignOut', 'handleSignOut', 'handleAuthAction'].includes(path.node.id.name)) handlers[path.node.id.name] = path.node.init;
    },
  });
  const calls = [];
  const prompts = [];
  const handler = handlers[guest ? 'handleAuthAction' : 'handleSignOut'];
  const operation = handlers.performSignOut;
  const run = vm.runInNewContext(`const performSignOut = ${source.slice(operation.start, operation.end)}; (${source.slice(handler.start, handler.end)})`, {
    lang: 'en', t: key => key,
    dialog: {
      confirm: async (options) => { prompts.push(options); return confirmed; },
      alert: async ({ message }) => { calls.push(['error', message]); },
    },
    console: { error: () => {} },
    setIsLoggingOut: value => calls.push(['loading', value]),
    guest, onExitGuest: () => calls.push(['exit-guest']),
    safeLogout: async () => { calls.push(['logout']); if (fail) throw new Error('offline'); return !refused; },
  });
  return { run, calls, prompts };
}

test('sign-out uses the in-app confirmation, can be cancelled, and reports a recoverable failure', async () => {
  const cancelled = signOutHandler({ confirmed: false });
  await cancelled.run();
  assert.deepEqual(cancelled.calls, []);
  const accepted = signOutHandler();
  await accepted.run();
  assert.deepEqual(accepted.calls, [['loading', true], ['logout']]);
  assert.equal(accepted.prompts.length, 1);
  assert.deepEqual({ ...accepted.prompts[0] }, {
    title: 'settings.alerts.logout_title',
    message: 'settings.alerts.logout_confirm',
    confirmLabel: 'settings.menu.logout.title',
    destructive: true,
  });
  const failed = signOutHandler({ fail: true });
  await failed.run();
  assert.deepEqual(failed.calls, [['loading', true], ['logout'], ['loading', false], ['error', 'settings.alerts.logout_error']]);
  const refused = signOutHandler({ refused: true });
  await refused.run();
  assert.deepEqual(refused.calls, [['loading', true], ['logout'], ['loading', false], ['error', 'settings.alerts.logout_error']]);
});

test('leaving guest mode waits for durability and keeps the editor accessible on failure', async () => {
  const accepted = signOutHandler({ guest: true });
  await accepted.run();
  assert.deepEqual(accepted.calls, [['loading', true], ['logout'], ['exit-guest']]);
  const refused = signOutHandler({ guest: true, refused: true });
  await refused.run();
  assert.deepEqual(refused.calls, [['loading', true], ['logout'], ['loading', false], ['error', 'settings.alerts.logout_error']]);
});

test('SPA routes accept nested navigation but exclude missing assets and reserved Firebase helpers', () => {
  const globalHeaders = hosting.headers.find(rule => rule.source === '**').headers;
  assert.ok(globalHeaders.some(header => header.key === 'Referrer-Policy' && header.value === 'no-referrer'));
  const destination = path => hosting.rewrites.find(rule => new RegExp(rule.regex).test(path))?.destination;
  for (const path of ['/auth', '/password-reset', '/legal/privacy', '/share/SHARE123', '/tasks', '/assistant', '/assistant/',
    '/welcome', '/settings', '/settings/account/password', '/settings/schedule/05e0f0d1-ce94-4ddc-bd0c-64c8ac912999',
    '/MainLayout/Tabs/SettingsTab/AboutApp']) {
    assert.equal(destination(path), '/index.html', path);
  }
  for (const path of ['/assets/missing.png', '/assets/missing', '/_expo/static/js/web/missing.js', '/assistant/missing',
    '/MainLayout/missing.css', '/favicon.ico', '/__/auth/handler', '/__/firebase/init.json']) {
    assert.equal(destination(path), undefined, path);
  }
});

test('Hosting restricts app scripts and prevents caching account and sharing links', () => {
  const customHeaders = path => Object.fromEntries(hosting.headers
    .filter(rule => rule.source === '**' || (rule.regex && new RegExp(rule.regex).test(path)))
    .flatMap(rule => rule.headers.map(({ key, value }) => [key, value])));

  const html = fs.readFileSync(require.resolve('../public/index.html'), 'utf8');
  const inlineScript = html.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/\r\n?/g, '\n');
  const hash = createHash('sha256').update(inlineScript).digest('base64');
  const sensitive = ['/auth', '/auth/', '/password-reset', '/password-reset/', '/settings/admin', '/settings/admin/',
    '/share/SHARE123', '/share/SHARE123/'];
  for (const path of ['/', '/index.html', '/settings/account/password', '/tasks', '/assistant', '/assistant/', ...sensitive]) {
    const headers = customHeaders(path);
    assert.equal(headers['Strict-Transport-Security'], 'max-age=31536000');
    const directives = headers['Content-Security-Policy']?.split('; ');
    assert.deepEqual(directives, [
      "frame-ancestors 'none'", "base-uri 'none'", "object-src 'none'", "form-action 'self'",
      `script-src 'self' 'sha256-${hash}' https://apis.google.com https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/ https://www.googletagmanager.com/gtag/js https://cdn.paddle.com/paddle/v2/paddle.js`,
      'upgrade-insecure-requests',
    ], path);
    assert.equal(headers['Cache-Control'], sensitive.includes(path) ? 'no-store' : 'no-cache', path);
  }
  for (const path of ['/__/auth/iframe', '/__/auth/handler', '/_expo/static/js/web/app.js']) {
    assert.equal(customHeaders(path)['Content-Security-Policy'], undefined, path);
  }
});

function appConfig(env = process.env) {
  const filename = require.resolve('../app.config.js');
  const { code } = babel.transformFileSync(filename, {
    configFile: false, babelrc: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
  });
  const load = vm.compileFunction(code, ['exports', 'require', '__dirname', 'process'], { filename });
  const result = {};
  load(result, require('node:module').createRequire(filename), require('node:path').dirname(filename), { env });
  return result.default.expo;
}

test('web development requires matching Dev Firebase, Auth and Storage', () => {
  const dev = {
    NODE_ENV: 'development', PLANIT_BUILD_PLATFORM: 'web',
    EXPO_PUBLIC_FIREBASE_PROJECT_ID: 'planitflow-dev',
    EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN: 'planitflow-dev.firebaseapp.com',
    EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET: 'planitflow-dev.firebasestorage.app',
  };
  assert.doesNotThrow(() => appConfig(dev));
  for (const [key, value] of [
    ['PROJECT_ID', 'planit-hub'], ['PROJECT_ID', 'other'],
    ['AUTH_DOMAIN', new URL(WEB_APP_URL).host], ['STORAGE_BUCKET', 'planit-hub.firebasestorage.app'],
  ]) {
    assert.throws(() => appConfig({ ...dev, ['EXPO_PUBLIC_FIREBASE_' + key]: value }), /Firebase project/);
  }
});

test('native app links use the same application origin as public web shares', () => {
  const config = appConfig();
  const shareFilter = config.android.intentFilters.find(filter => filter.data.some(item => item.pathPrefix === '/share'));
  const host = new URL(WEB_APP_URL).hostname;
  assert.deepEqual(shareFilter.data, [{ scheme: 'https', host, pathPrefix: '/share' }]);
  assert.ok(config.ios.associatedDomains.includes(`applinks:${host}`));
  const dev = process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID === 'planitflow-dev';
  assert.ok(config.ios.associatedDomains.includes('webcredentials:' + (dev ? 'planitflow-dev.firebaseapp.com' : host)));
});

test('the Dev export includes the TestFlight passkey association without preparing a production release', t => {
  const path = require('node:path');
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'planit-web-dev-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const output = path.join(root, '.expo/web-dev');
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, 'index.html'), 'dev');
  const build = require('../package.json').scripts['build:web:dev'];
  assert.match(build, /--output-dir \.expo\/web-dev && node scripts\/prepare-web\.cjs --dev$/);
  const filename = require.resolve('../scripts/prepare-web.cjs');
  const prepare = vm.compileFunction(fs.readFileSync(filename, 'utf8'), ['require', '__dirname', 'process'], { filename });
  prepare(require('node:module').createRequire(filename), path.join(root, 'scripts'), { argv: ['node', filename, '--dev'] });
  const read = file => JSON.parse(fs.readFileSync(path.join(output, file), 'utf8'));
  const apple = read('.well-known/apple-app-site-association');
  const config = appConfig({
    PLANIT_BUILD_PLATFORM: 'ios', GOOGLE_SERVICE_INFO_PLIST: './GoogleService-Info.dev.plist', EXPO_PUBLIC_FORCE_TEST_ADS: 'true',
    EXPO_PUBLIC_FIREBASE_PROJECT_ID: 'planitflow-dev', APPLE_TEAM_ID: 'RSVLQSAJ7B',
  });
  assert.ok(config.ios.associatedDomains.includes('webcredentials:planitflow-dev.firebaseapp.com'));
  assert.deepEqual(apple.webcredentials.apps, [config.ios.appleTeamId + '.' + config.ios.bundleIdentifier]);
  for (const [file, data] of Object.entries(require('../scripts/app-associations.cjs')('planitflow-dev'))) {
    assert.deepEqual(read(file), data);
  }
  assert.equal(fs.readFileSync(path.join(output, 'index.html'), 'utf8'), 'dev');
  assert.equal(fs.existsSync(path.join(root, 'dist')), false);
});

test('passkey associations keep development certificates off the production domain', () => {
  const associations = require('../scripts/app-associations.cjs');
  const signers = project => {
    const files = associations(project);
    const [asset] = files['.well-known/assetlinks.json'];
    assert.ok(asset.relation.includes('delegate_permission/common.get_login_creds'));
    assert.equal(asset.target.package_name, 'com.artomk.planit');
    const apple = files['.well-known/apple-app-site-association'];
    assert.deepEqual(apple.webcredentials.apps, [apple.applinks.details[0].appID]);
    return asset.target.sha256_cert_fingerprints;
  };
  const production = signers('planit-hub');
  assert.ok(signers('planitflow-dev').every(cert => !production.includes(cert)));
  assert.equal(hosting.appAssociation, 'NONE');
});

test('the separately deployed Functions package receives the canonical website configuration', async () => {
  const website = require('../src/config/website.cjs');
  assert.deepEqual(require('../functions/src/website.generated.cjs'), website);
  const server = await import('../functions/src/accountEmailConfig.js');
  assert.equal(server.ACCOUNT_ACTION_HANDLER_BASE_URL, WEBSITE_URL);
  assert.ok(require('../firebase.json').functions.predeploy.includes('npm run config:sync'));
});
