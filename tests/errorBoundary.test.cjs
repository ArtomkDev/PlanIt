const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;
const filename = path.resolve(__dirname, '../src/components/ErrorBoundary.jsx');
const code = babel.transformFileSync(filename, {
  configFile: false, babelrc: false,
  plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
}).code;

function load(t) {
  t.mock.method(console, 'error', () => {});
  const reported = [];
  const splash = { hidden: 0 };
  const mocks = {
    react: React,
    'react-native': { StyleSheet: { create: value => value }, Text: 'Text', View: 'View' },
    'expo-splash-screen': { hideAsync: async () => { splash.hidden += 1; } },
    'expo-status-bar': { StatusBar: 'StatusBar' },
    '../config/uiTokens': require('../src/config/uiTokens.js'),
    '../context/ScheduleProvider': { useScheduleData: () => {
      if (!React.useContext(Schedule)) throw new Error('no provider');
      return { lang: 'uk' };
    } },
    '../hooks/useAppLanguage': { __esModule: true, default: () => ({ lang: 'en' }) },
    '../hooks/useAppTheme': { __esModule: true, default: () => ({ colors: { backgroundColor: 'app', textColor: 'app' } }) },
    '../hooks/useSystemThemeColors': { __esModule: true, default: () => ({ colors: { backgroundColor: 'system', textColor: 'system' } }) },
    '../utils/analytics/crashlytics': { logCrashlyticsError: (error, context) => reported.push([error.message, context]) },
    '../utils/i18n': { t: (key, lang) => `${lang}:${key}` },
    './ui/AppButton': { __esModule: true, default: 'AppButton' },
  };
  const Schedule = React.createContext(false);
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.require = name => {
    assert.ok(name in mocks, name);
    return mocks[name];
  };
  loaded._compile(code, filename);
  return { ...loaded.exports, Schedule, reported, splash };
}

const texts = tree => tree.root.findAllByType('Text').map(node => node.props.children);

function webScreen(relative, mocks) {
  const file = path.resolve(__dirname, '../src', relative);
  const screen = new Module(file, module);
  screen.require = name => {
    assert.ok(name in mocks, name);
    return mocks[name];
  };
  screen._compile(babel.transformFileSync(file, {
    configFile: false, babelrc: false,
    plugins: ['@babel/plugin-transform-dynamic-import', '@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
  }).code, file);
  return screen.exports.default;
}

function loadLazyScreen(ScreenErrorBoundary) {
  return webScreen('components/LazyScreen.web.jsx', {
    react: React,
    'react-native': { View: 'View' },
    './ErrorBoundary': { ScreenErrorBoundary },
    './ui/BlymLoader': 'Loader',
    './ui/AppButton': 'AppButton',
    '../config/uiTokens': require('../src/config/uiTokens.js'),
    '../hooks/useAppTheme': { __esModule: true, default: () => ({ colors: { backgroundColor: 'app' } }) },
    '../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'uk' }) },
    '../utils/i18n': { t: (key, lang) => `${lang}:${key}` },
  });
}

test('the web legal reader requests documents on open and retries a failed download', async t => {
  const { ScreenErrorBoundary, Schedule, reported } = load(t);
  const download = Promise.withResolvers();
  let requests = 0;
  const Reader = webScreen('pages/Settings/components/LegalDocumentScreen.web.jsx', {
    react: React,
    '../../../components/LazyScreen': loadLazyScreen(ScreenErrorBoundary),
    get './LegalDocumentScreen.jsx'() {
      requests++;
      return requests === 1 ? Object.assign(download.promise, { __esModule: true }) : () => React.createElement('Reader');
    },
  });
  assert.equal(requests, 0);
  let tree;
  await act(async () => {
    tree = create(React.createElement(Schedule.Provider, { value: true }, React.createElement(Reader)));
  });
  t.after(() => act(async () => tree.unmount()));
  assert.equal(tree.root.findByProps({ accessibilityRole: 'progressbar' }).props.accessibilityLabel, 'uk:schedule.loading');
  await act(async () => download.reject(new Error('offline')));
  assert.deepEqual(reported, [['offline', 'render LegalDocument']]);
  await act(async () => tree.root.findByType('AppButton').props.onPress());
  assert.equal(requests, 2);
  assert.equal(tree.root.findAllByType('Reader').length, 1);
});

test('the web layout reveals a failed download under startup and retries with current navigation props', async t => {
  const { ScreenErrorBoundary, Schedule, reported } = load(t);
  const download = Promise.withResolvers(), ready = [];
  let requests = 0, tree;
  const Layout = webScreen('layouts/MainLayout.web.jsx', {
    react: React,
    '../components/LazyScreen': loadLazyScreen(ScreenErrorBoundary),
    get './MainLayout.jsx'() {
      requests++;
      return requests === 1 ? Object.assign(download.promise, { __esModule: true }) : props => React.createElement('Layout', props);
    },
  });
  assert.equal(requests, 0);
  const view = props => React.createElement(Schedule.Provider, { value: true }, React.createElement(Layout, props));
  await act(async () => { tree = create(view({ guest: true, onStartupReady: value => ready.push(value) })); });
  t.after(() => act(async () => tree.unmount()));
  assert.equal(requests, 1);
  assert.equal(tree.root.findAllByType('Loader').length, 0);
  assert.deepEqual(ready, []);
  await act(async () => download.reject(new Error('offline')));
  assert.deepEqual(ready, [true]);
  assert.deepEqual(reported, [['offline', 'render MainLayout']]);
  assert.deepEqual(texts(tree), ['uk:common.error_title']);
  const route = { name: 'MainLayout', params: { screen: 'Tabs' } };
  const onExitGuest = () => {};
  await act(async () => tree.update(view({ guest: true, route, onExitGuest })));
  await act(async () => tree.root.findByType('AppButton').props.onPress());
  assert.equal(requests, 2);
  const content = tree.root.findByType('Layout');
  assert.equal(content.props.route, route);
  assert.equal(content.props.onExitGuest, onExitGuest);
  assert.equal(content.props.guest, true);
  assert.equal(content.props.onStartupReady, undefined);
  await act(async () => tree.update(view({ guest: false })));
  assert.equal(tree.root.findByType('Layout').props.guest, false);
  assert.equal(requests, 2);
});

test('a slow layout offers a manual reload only in the active session and still accepts late content', async t => {
  const { ScreenErrorBoundary, Schedule, reported } = load(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const download = Promise.withResolvers(), ready = [];
  const Layout = webScreen('layouts/MainLayout.web.jsx', {
    react: React,
    '../components/LazyScreen': loadLazyScreen(ScreenErrorBoundary),
    get './MainLayout.jsx'() { return Object.assign(download.promise, { __esModule: true }); },
  });
  const view = (id, starting = true) => React.createElement(Schedule.Provider, { value: true }, React.createElement(Layout, {
    key: id, guest: id === 'guest', onStartupReady: starting ? value => ready.push([id, value]) : undefined,
  }));
  let tree;
  await act(async () => { tree = create(view('guest')); });
  t.after(() => act(async () => tree.unmount()));
  await act(async () => t.mock.timers.tick(11000));
  await act(async () => tree.update(view('account')));
  await act(async () => t.mock.timers.tick(11000));
  assert.deepEqual(ready, []);
  assert.equal(tree.root.findAllByType('AppButton').length, 0);
  await act(async () => tree.update(view('account')));
  await act(async () => t.mock.timers.tick(1000));
  assert.deepEqual(ready, [['account', true]]);
  await act(async () => tree.update(view('account', false)));
  assert.equal(tree.root.findByType('AppButton').props.label, 'uk:common.reload_page');
  assert.equal(tree.root.findAllByType('Loader').length, 1);
  await act(async () => download.resolve({ default: props => React.createElement('Layout', props) }));
  assert.equal(tree.root.findByType('Layout').props.guest, false);
  assert.equal(tree.root.findAllByType('AppButton').length, 0);
  await act(async () => t.mock.timers.tick(12000));
  assert.deepEqual(ready, [['account', true]]);
  assert.deepEqual(reported, []);
});

test('a second layout import failure offers a page reload alongside retry without forcing it', async t => {
  const { ScreenErrorBoundary, Schedule } = load(t);
  const reload = t.mock.fn();
  const previousWindow = global.window;
  global.window = { location: { reload } };
  t.after(() => { if (previousWindow === undefined) delete global.window; else global.window = previousWindow; });
  let tree;
  const download = Promise.withResolvers();
  const Layout = webScreen('layouts/MainLayout.web.jsx', {
    react: React,
    '../components/LazyScreen': loadLazyScreen(ScreenErrorBoundary),
    get './MainLayout.jsx'() { return Object.assign(download.promise, { __esModule: true }); },
  });
  await act(async () => { tree = create(React.createElement(Schedule.Provider, { value: true }, React.createElement(Layout))); });
  t.after(() => act(async () => tree.unmount()));
  const actions = () => tree.root.findAllByType('AppButton').map(button => button.props.label);
  await act(async () => download.reject(new Error('module was not registered')));
  assert.deepEqual(actions(), ['uk:common.retry']);
  await act(async () => tree.root.findByType('AppButton').props.onPress());
  assert.deepEqual(actions(), ['uk:common.retry', 'uk:common.reload_page']);
  assert.equal(reload.mock.callCount(), 0);
  await act(async () => tree.root.findByProps({ label: 'uk:common.reload_page' }).props.onPress());
  assert.equal(reload.mock.callCount(), 1);
});

test('a delayed or repeatedly failing document keeps retry local to the reader', async t => {
  const { ScreenErrorBoundary, Schedule } = load(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const download = Promise.withResolvers();
  const Reader = webScreen('pages/Settings/components/LegalDocumentScreen.web.jsx', {
    react: React,
    '../../../components/LazyScreen': loadLazyScreen(ScreenErrorBoundary),
    get './LegalDocumentScreen.jsx'() { return Object.assign(download.promise, { __esModule: true }); },
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Schedule.Provider, { value: true }, React.createElement(Reader))); });
  t.after(() => act(async () => tree.unmount()));
  await act(async () => t.mock.timers.tick(60000));
  assert.equal(tree.root.findAllByType('AppButton').length, 0);
  await act(async () => download.reject(new Error('offline')));
  await act(async () => tree.root.findByType('AppButton').props.onPress());
  assert.equal(tree.root.findByType('AppButton').props.label, 'uk:common.retry');
});

test('layout render errors after a successful import never offer a page reload', async t => {
  const { ScreenErrorBoundary, Schedule } = load(t);
  const Layout = webScreen('layouts/MainLayout.web.jsx', {
    react: React,
    '../components/LazyScreen': loadLazyScreen(ScreenErrorBoundary),
    './MainLayout.jsx': () => { throw new Error('render failed'); },
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Schedule.Provider, { value: true }, React.createElement(Layout))); });
  t.after(() => act(async () => tree.unmount()));
  await act(async () => tree.root.findByType('AppButton').props.onPress());
  assert.equal(tree.root.findByType('AppButton').props.label, 'uk:common.retry');
});

test('only the active web layout can signal startup readiness after switching sessions', async t => {
  const { ScreenErrorBoundary, Schedule, reported } = load(t);
  const downloads = [Promise.withResolvers(), Promise.withResolvers()];
  const ready = [];
  let tree, requests = 0;
  const Layout = webScreen('layouts/MainLayout.web.jsx', {
    react: React,
    '../components/LazyScreen': loadLazyScreen(ScreenErrorBoundary),
    get './MainLayout.jsx'() {
      return Object.assign(downloads[requests++].promise, { __esModule: true });
    },
  });
  const view = id => React.createElement(Schedule.Provider, { value: true }, React.createElement(Layout, {
    key: id, guest: id === 'guest', onStartupReady: value => ready.push([id, value]),
  }));
  await act(async () => { tree = create(view('guest')); });
  t.after(() => act(async () => tree.unmount()));
  await act(async () => tree.update(view('account')));
  await act(async () => downloads[0].reject(new Error('previous session ended')));
  assert.deepEqual(ready, []);
  assert.deepEqual(reported, []);
  await act(async () => downloads[1].resolve({ default: props => React.createElement('Layout', props) }));
  const layout = tree.root.findByType('Layout');
  assert.equal(layout.props.guest, false);
  assert.deepEqual(ready, [], 'the download alone is not the first rendered frame');
  layout.props.onStartupReady(true);
  assert.deepEqual(ready, [['account', true]]);
  assert.equal(requests, 2);
});

test('a broken screen is replaced, reported once and opened again on retry while the other screens stay', async t => {
  const { ScreenErrorBoundary, Schedule, reported, splash } = load(t);
  let broken = true;
  const Tasks = () => {
    if (broken) throw new Error('Tasks failed');
    return React.createElement('Tasks');
  };
  let tree;
  await act(async () => {
    tree = create(React.createElement(Schedule.Provider, { value: true },
      React.createElement(ScreenErrorBoundary, { name: 'ScheduleTab' }, React.createElement('Classes')),
      React.createElement(ScreenErrorBoundary, { name: 'TasksTab' }, React.createElement(Tasks))));
  });
  t.after(() => act(async () => tree.unmount()));
  assert.deepEqual(texts(tree), ['uk:common.error_title']);
  assert.deepEqual(reported, [['Tasks failed', 'render TasksTab']]);
  assert.equal(tree.root.findAllByType('Classes').length, 1);
  assert.equal(splash.hidden, 0);

  const retry = () => act(async () => tree.root.findByType('AppButton').props.onPress());
  await retry();
  assert.equal(reported.length, 2);
  assert.deepEqual(texts(tree), ['uk:common.error_title']);

  broken = false;
  await retry();
  assert.equal(tree.root.findAllByType('Tasks').length, 1);
  assert.deepEqual(texts(tree), []);
});

test('a crash in the app itself shows the error without app providers and reveals it from under the splash', async t => {
  const { AppErrorBoundary, reported, splash } = load(t);
  let broken = true;
  const App = () => {
    if (broken) throw new Error('Startup failed');
    return React.createElement('App');
  };
  let tree;
  await act(async () => { tree = create(React.createElement(AppErrorBoundary, null, React.createElement(App))); });
  t.after(() => act(async () => tree.unmount()));
  assert.deepEqual(texts(tree), ['en:common.error_title']);
  assert.deepEqual(reported, [['Startup failed', 'render App']]);
  assert.equal(splash.hidden, 1);
  broken = false;
  await act(async () => tree.root.findByType('AppButton').props.onPress());
  assert.equal(tree.root.findAllByType('App').length, 1);
});

test('an error screen that fails itself is caught by the app boundary', async t => {
  const { AppErrorBoundary, ScreenErrorBoundary, reported } = load(t);
  const Broken = () => { throw new Error('Screen failed'); };
  let tree;
  await act(async () => {
    tree = create(React.createElement(AppErrorBoundary, null,
      React.createElement(ScreenErrorBoundary, { name: 'TasksTab' }, React.createElement(Broken))));
  });
  t.after(() => act(async () => tree.unmount()));
  assert.deepEqual(texts(tree), ['en:common.error_title']);
  assert.deepEqual(reported.at(-1), ['no provider', 'render App']);
});
