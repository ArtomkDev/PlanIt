const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const test = require('node:test');
const babel = require('@babel/core');
const plugin = require('../plugins/babelPhosphorImports');

test('every application icon resolves through the library public subpaths with its original export and alias', () => {
  const root = path.resolve(__dirname, '../src');
  const iconExports = new Map();
  let icons = 0;
  for (const relative of fs.readdirSync(root, { recursive: true }).filter(file => /\.jsx?$/.test(file))) {
    const source = fs.readFileSync(path.join(root, relative), 'utf8');
    if (!source.includes('phosphor-react-native')) continue;
    const options = { configFile: false, babelrc: false, parserOpts: { plugins: ['jsx'] } };
    const original = babel.parseSync(source, options);
    babel.traverse(original, {
      JSXAttribute({ node, parent }) {
        if (!['weight', 'iconWeight'].includes(node.name.name)) return;
        const weight = node.value?.value ?? node.value?.expression?.value;
        assert.notEqual(weight, 'light', `${relative} needs light paths in the release bundle`);
        if (weight === 'thin') assert.equal(parent.name.name, 'Snowflake', relative);
      },
    });
    const transformed = babel.transformFromAstSync(original, source, { ...options, plugins: [plugin], ast: true, code: false }).ast;
    const imports = ast => ast.program.body.filter(node => node.type === 'ImportDeclaration' && node.source.value.startsWith('phosphor-react-native'));
    const names = nodes => nodes.flatMap(node => node.specifiers.map(item => `${item.imported.name}:${item.local.name}`)).sort();
    assert.deepEqual(names(imports(transformed)), names(imports(original)), relative);
    for (const declaration of imports(transformed)) {
      assert.notEqual(declaration.source.value, 'phosphor-react-native', relative);
      const filename = require.resolve(declaration.source.value);
      if (!iconExports.has(filename)) {
        const ast = babel.parseSync(fs.readFileSync(filename, 'utf8'), {
          ...options, parserOpts: { plugins: ['jsx', 'typescript'] },
        });
        const names = ast.program.body.filter(node => node.type === 'ExportNamedDeclaration').flatMap(node => [
          ...node.specifiers.map(specifier => specifier.exported.name),
          ...(node.declaration?.declarations ?? []).map(item => item.id.name),
        ]);
        iconExports.set(filename, new Set(names));
      }
      for (const specifier of declaration.specifiers) {
        assert.ok(iconExports.get(filename).has(specifier.imported.name), `${relative}: missing ${specifier.imported.name} in ${filename}`);
      }
      icons++;
    }
  }
  assert.ok(icons > 200);
});

test('native releases prune unused icon weights and keep the thin winter artwork', () => {
  const render = (icon, platform, isDev = false) => {
    const filename = path.resolve(__dirname, '../node_modules/phosphor-react-native/src/defs', icon + '.tsx');
    return babel.transformFileSync(filename, {
      caller: { name: 'metro', bundler: 'metro', platform, isDev },
    }).code;
  };
  for (const platform of ['ios', 'android']) {
    const regular = render('Clock', platform);
    assert.doesNotMatch(regular, /['"](thin|light)['"]/);
    for (const weight of ['regular', 'bold', 'duotone', 'fill']) assert.ok(regular.includes(weight));
    assert.match(render('Snowflake', platform), /['"]thin['"]/);
    assert.match(render('Clock', platform, true), /['"]light['"]/);
  }
  assert.match(render('Clock', 'web'), /['"]thin['"]/);
});

test('native releases omit only RevenueCat’s browser adapter and retain native purchases', async () => {
  const { resolveRequest } = require('../metro.config.js').resolver;
  const entry = require.resolve('react-native-purchases');
  const originModulePath = path.join(path.dirname(entry), 'purchases.js');
  const adapter = './browser/nativeModule';
  assert.ok(fs.readFileSync(originModulePath, 'utf8').includes('require("' + adapter + '")'));
  const original = { type: 'sourceFile', filePath: entry };
  const context = { originModulePath, dev: false, resolveRequest: () => original };
  assert.equal(resolveRequest(context, adapter, 'web'), original);
  for (const platform of ['android', 'ios']) {
    assert.deepEqual(resolveRequest(context, adapter, platform), { type: 'empty' });
    assert.equal(resolveRequest(context, 'react-native-purchases', platform), original);
    assert.equal(resolveRequest({ ...context, originModulePath: entry }, adapter, platform), original);
    assert.equal(resolveRequest({ ...context, dev: true }, adapter, platform), original);

    const native = {
      Platform: { OS: platform }, NativeEventEmitter: class { addListener() {} },
      NativeModules: { RNPurchases: { isConfigured: async () => true, getAppUserID: async () => platform } },
    };
    function loadSdk(filename) {
      const sdk = new Module(filename, module);
      sdk.filename = filename;
      const fromSdk = Module.createRequire(filename);
      sdk.require = name => {
        if (name === 'react-native') return native;
        if (name === adapter) return {};
        if (name === './utils/environment') return loadSdk(fromSdk.resolve(name));
        return fromSdk(name);
      };
      sdk._compile(fs.readFileSync(filename, 'utf8'), filename);
      return sdk.exports;
    }
    const purchases = loadSdk(originModulePath).default;
    assert.equal(await purchases.isConfigured(), true);
    assert.equal(await purchases.getAppUserID(), platform);
  }
});

test('Metro packages the native reader only for builds that can use it', async t => {
  const root = path.resolve(__dirname, '..');
  const filename = 'src/services/recognition/localSchedule.native.jsx';
  const contents = fs.readFileSync(path.join(root, filename));
  const { transformer } = require('../metro.config.js');
  const worker = require('../node_modules/@expo/metro-config/build/transform-worker/metro-transform-worker.js');
  const original = process.env;
  t.after(() => { process.env = original; });
  for (const platform of ['ios', 'android']) {
    for (const [recognition, assistant, dev, enabled] of [
      ['web', 'web', false, false], ['false', 'false', false, false], ['web', 'web', true, true],
      ['true', 'false', false, true], ['local', 'false', false, true], ['false', 'true', false, true],
    ]) {
      process.env = { ...original, EXPO_PUBLIC_SCHEDULE_RECOGNITION: recognition, EXPO_PUBLIC_TASK_ASSISTANT: assistant };
      const result = await worker.transform(transformer, root, filename, contents, {
        dev, hot: false, minify: false, platform, type: 'module', inlineRequires: false,
        experimentalImportSupport: false, customTransformOptions: {}, unstable_transformProfile: 'hermes-stable',
      });
      for (const name of ['./recognition.zip', './workerSource.generated']) {
        assert.equal(result.dependencies.some(dep => dep.name === name), enabled,
          `${platform} ${recognition} ${assistant} dev=${dev} ${name}`);
      }
    }
  }
});

test('the production import transform preserves the optional shared icon context', () => {
  const source = 'import { IconContext, Clock as Time } from "phosphor-react-native";';
  const result = babel.transformSync(source, { configFile: false, babelrc: false, plugins: [plugin] }).code;
  assert.match(result, /IconContext.*from "phosphor-react-native"/);
  assert.match(result, /Clock as Time.*from "phosphor-react-native\/src\/icons\/Clock"/);
});

for (const isDev of [true, false]) {
  test(`Metro ${isDev ? 'development' : 'release'} avoids loading the full icon barrel`, () => {
    const result = babel.transformSync('import { CalendarDots } from "phosphor-react-native";', {
      filename: path.resolve(__dirname, '../src/navigation/TabNavigator.jsx'),
      caller: { name: 'metro', bundler: 'metro', platform: 'android', isDev },
    }).code;
    assert.match(result, /phosphor-react-native\/src\/icons\/CalendarDots/);
    assert.doesNotMatch(result, /["']phosphor-react-native["']/);
  });
}

test('loading navigation defers secondary screens and every lazy route resolves a default export', () => {
  const filename = path.resolve(__dirname, '../src/navigation/TabNavigator.jsx');
  const source = fs.readFileSync(filename, 'utf8');
  const options = { configFile: false, babelrc: false, plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'] };
  const transformed = babel.transformSync(source, { ...options, filename }).code;
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.require = name => {
    assert.ok(!name.includes('/pages/Settings/') && !name.includes('/pages/Tasks/') && !name.includes('/pages/Assistant/'), `eager screen: ${name}`);
    if (name === 'react') return require('react');
    if (name === 'react-native') return { Platform: { OS: 'android' }, StyleSheet: { create: value => value } };
    if (name === '@react-navigation/bottom-tabs') return { createBottomTabNavigator: () => ({}) };
    if (name === '@react-navigation/native-stack') return { createNativeStackNavigator: () => ({}) };
    if (name === 'react-native-reanimated') return { Easing: { bezier() {} } };
    return {};
  };
  loaded._compile(transformed, filename);
  assert.equal(typeof loaded.exports.default, 'function');
  // Shared loaders and screen render functions defer imports just like inline getComponent callbacks.
  const routes = new Set();
  babel.traverse(babel.parseSync(source, options), {
    CallExpression({ node }) {
      if (node.callee.name !== 'require') return;
      const request = node.arguments[0]?.value;
      if (request?.startsWith('../pages/')) routes.add(request);
    },
  });
  assert.equal(routes.size, 30);
  assert.ok(routes.has('../pages/Assistant/Assistant'));
  assert.ok(routes.has('../pages/Settings/components/preferences/GeneralSettings'));
  for (const request of routes) {
    const target = require.resolve(path.resolve(path.dirname(filename), `${request}.jsx`));
    assert.ok(babel.parseSync(fs.readFileSync(target, 'utf8'), options).program.body.some(node => node.type === 'ExportDefaultDeclaration'), target);
  }
});

for (const [file, deferred] of [
  ['src/Root.jsx', './layouts/MainLayout'],
  ['src/layouts/MainLayout.jsx', '../navigation/TabNavigator'],
  ['src/context/AttachmentImagePreviewContext.jsx', '../components/attachments/AttachmentImagePreview'],
]) {
  test(`loading ${file} leaves its optional interface module unevaluated`, () => {
    const filename = path.resolve(__dirname, '..', file);
    const code = babel.transformFileSync(filename, {
      configFile: false, babelrc: false,
      plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
    }).code;
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.require = name => {
      assert.notEqual(name, deferred, `eager interface: ${name}`);
      if (name === 'react') return require('react');
      if (name === 'react-native') return { StyleSheet: { create: value => value } };
      if (name === '@react-navigation/native-stack') return { createNativeStackNavigator: () => ({}) };
      if (name === 'expo-splash-screen') return { preventAutoHideAsync: async () => {} };
      if (name === './utils/analytics/crashlytics') return { initGlobalErrorHandling() {} };
      if (name === 'expo-linking') return { createURL: () => 'planit://' };
      return {};
    };
    loaded._compile(code, filename);
  });
}

for (const [screen, editor] of [['Schedule', 'LessonEditor'], ['Tasks', 'TaskEditor']]) {
  test(`loading ${screen} leaves its editor module unevaluated`, () => {
    const filename = path.resolve(__dirname, `../src/pages/${screen}/${screen}.jsx`);
    const transformed = babel.transformFileSync(filename, {
      configFile: false, babelrc: false,
      plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
    }).code;
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.require = name => {
      assert.ok(!name.includes(editor), `eager editor: ${name}`);
      if (name === 'react') return require('react');
      if (name === '../../config/uiTokens') return require('../src/config/uiTokens.js');
      if (name === 'react-native') return {
        Animated: { createAnimatedComponent: component => component },
        Platform: { OS: 'android', select: value => value.android || value.default },
        StyleSheet: { create: value => value },
      };
      return {};
    };
    loaded._compile(transformed, filename);
    assert.equal(typeof loaded.exports.default, 'function');
  });
}

test('Expo validates developer tool configuration and output', () => {
  const requireFromExpo = Module.createRequire(require.resolve('expo/package.json'));
  const cliPackage = requireFromExpo.resolve('@expo/cli/package.json');
  const cliRoot = path.dirname(cliPackage);
  const requireFromCli = Module.createRequire(cliPackage);
  const { validate } = requireFromCli('@expo/schema-utils');
  const { PluginSchema, DevToolsPluginOutputSchema } = require(path.join(cliRoot, 'build/src/start/server/devtools/DevToolsPlugin.schema.js'));
  const plugin = {
    packageName: 'planit-test', packageRoot: __dirname,
    cliExtensions: {
      description: 'Test commands', entryPoint: 'test.js',
      commands: [{ name: 'inspect', title: 'Inspect', environments: ['mcp'], parameters: [{ name: 'count', type: 'number' }] }],
    },
  };
  assert.doesNotThrow(() => validate(PluginSchema, plugin));
  const command = plugin.cliExtensions.commands[0];
  const withCommand = (overrides) => ({
    ...plugin,
    cliExtensions: { ...plugin.cliExtensions, commands: [{ ...command, ...overrides }] },
  });
  assert.throws(() => validate(PluginSchema, withCommand({ environments: ['unknown'] })));
  assert.throws(() => validate(PluginSchema, withCommand({ parameters: [{ name: 'count', type: 'invalid' }] })));
  assert.throws(() => validate(PluginSchema, { ...plugin, packageName: '' }));
  assert.doesNotThrow(() => validate(DevToolsPluginOutputSchema, [{ type: 'text', text: 'Ready', level: 'info' }]));
  assert.throws(() => validate(DevToolsPluginOutputSchema, [{ type: 'unknown' }]));
});
