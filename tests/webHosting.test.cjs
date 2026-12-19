const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const vm = require('node:vm');
const babel = require('@babel/core');
const { getStateFromPath, getPathFromState } = require('@react-navigation/core');
const hosting = require('../firebase.json').hosting;
const { WEBSITE_URL, WEB_APP_URL } = require('../src/config/website.cjs');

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
  assert.deepEqual(Object.keys(navigationConfig.screens.MainLayout.screens.Tabs.screens.SettingsTab.screens).sort(), settingsScreens.sort());
  const routes = {
    '/': ['ScheduleTab'],
    '/tasks': ['TasksTab'],
    '/settings': ['SettingsTab', 'SettingsOverview'],
    '/settings/account': ['SettingsTab', 'AccountSettings'],
    '/settings/admin': ['SettingsTab', 'Administration'],
    '/settings/account/password': ['SettingsTab', 'ChangePassword'],
    '/settings/theme': ['SettingsTab', 'Theme'],
    '/settings/app-icon': ['SettingsTab', 'AppIcon'],
    '/settings/files': ['SettingsTab', 'FileLibrary'],
    '/settings/general': ['SettingsTab', 'General'],
    '/settings/keyboard': ['SettingsTab', 'KeyboardShortcuts'],
    '/settings/schedule/web-test': ['SettingsTab', 'ScheduleEditorScreen'],
    '/settings/legal/privacy': ['SettingsTab', 'LegalDocument'],
  };
  for (const [path, screens] of Object.entries(routes)) {
    const state = getStateFromPath(path, navigationConfig);
    assert.deepEqual(focusedRoutes(state).map(route => route.name), ['MainLayout', 'Tabs', ...screens], path);
    assert.equal(getPathFromState(state, navigationConfig), path);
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
  assert.equal(getPathFromState(tabsState('ScheduleTab', { lessonViewIntent: { requestId: 1 } }), navigationConfig), '/');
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
  const routes = hosting.rewrites.map(rule => new RegExp(rule.regex));
  const rewrites = path => routes.some(regex => regex.test(path));
  for (const path of ['/auth', '/password-reset', '/legal/privacy', '/share/SHARE123', '/tasks', '/welcome', '/settings', '/settings/account/password',
    '/settings/schedule/05e0f0d1-ce94-4ddc-bd0c-64c8ac912999', '/MainLayout/Tabs/SettingsTab/AboutApp']) {
    assert.equal(rewrites(path), true, path);
  }
  for (const path of ['/assets/missing.png', '/assets/missing', '/_expo/static/js/web/missing.js', '/MainLayout/missing.css', '/favicon.ico', '/__/auth/handler', '/__/firebase/init.json']) {
    assert.equal(rewrites(path), false, path);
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
  for (const path of ['/', '/index.html', '/settings/account/password', '/tasks', ...sensitive]) {
    const headers = customHeaders(path);
    assert.equal(headers['Strict-Transport-Security'], 'max-age=31536000');
    const directives = headers['Content-Security-Policy'].split('; ');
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

test('native app links use the same application origin as public web shares', () => {
  const code = babel.transformFileSync(require.resolve('../app.config.js'), {
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code;
  const Module = require('node:module');
  const filename = require.resolve('../app.config.js');
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(require('node:path').dirname(filename));
  mod._compile(code, filename);
  const config = mod.exports.default.expo;
  const shareFilter = config.android.intentFilters.find(filter => filter.data.some(item => item.pathPrefix === '/share'));
  const host = new URL(WEB_APP_URL).hostname;
  assert.deepEqual(shareFilter.data, [{ scheme: 'https', host, pathPrefix: '/share' }]);
  assert.ok(config.ios.associatedDomains.includes(`applinks:${host}`));
  const dev = process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID === 'planitflow-dev';
  assert.ok(config.ios.associatedDomains.includes('webcredentials:' + (dev ? 'planitflow-dev.firebaseapp.com' : host)));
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
