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

test('the web legal reader requests documents on open and retries a failed download', async t => {
  const { ScreenErrorBoundary, Schedule, reported } = load(t);
  const file = path.resolve(__dirname, '../src/pages/Settings/components/LegalDocumentScreen.web.jsx');
  const reader = new Module(file, module);
  const download = Promise.withResolvers();
  let requests = 0;
  const mocks = {
    react: React,
    'react-native': { View: 'View' },
    '../../../components/ErrorBoundary': { ScreenErrorBoundary },
    '../../../components/ui/BlymLoader': 'Loader',
    '../../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'uk' }) },
    '../../../utils/i18n': { t: (key, lang) => `${lang}:${key}` },
    get './LegalDocumentScreen.jsx'() {
      requests++;
      return requests === 1 ? Object.assign(download.promise, { __esModule: true }) : () => React.createElement('Reader');
    },
  };
  reader.require = name => mocks[name];
  reader._compile(babel.transformFileSync(file, {
    configFile: false, babelrc: false,
    plugins: ['@babel/plugin-transform-dynamic-import', '@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
  }).code, file);
  assert.equal(requests, 0);
  let tree;
  await act(async () => {
    tree = create(React.createElement(Schedule.Provider, { value: true }, React.createElement(reader.exports.default)));
  });
  t.after(() => act(async () => tree.unmount()));
  assert.equal(tree.root.findByProps({ accessibilityRole: 'progressbar' }).props.accessibilityLabel, 'uk:schedule.loading');
  await act(async () => download.reject(new Error('offline')));
  assert.deepEqual(reported, [['offline', 'render LegalDocument']]);
  await act(async () => tree.root.findByType('AppButton').props.onPress());
  assert.equal(requests, 2);
  assert.equal(tree.root.findAllByType('Reader').length, 1);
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
