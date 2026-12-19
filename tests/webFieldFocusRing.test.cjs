const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;

const root = path.resolve(__dirname, '..');
const themes = require('../src/config/themes.js').default;

function loadWebThemeStyles(mode, data) {
  const filename = path.join(root, 'src/components/ui/WebThemeStyles.web.jsx');
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (name === '../../hooks/useWebAppIcon') return () => '/classic.png';
    if (name === '../../hooks/useAppTheme') return { __esModule: true, default: () => ({ colorScheme: mode, colors: themes.getColors(mode, 'blue') }) };
    if (name === '../../context/ScheduleProvider') return { useScheduleData: () => data.current };
    if (name === '../../config/motion') return require('../src/config/motion.js');
    if (name === './WebTimePicker.css') return {};
    return original(name);
  };
  mod._compile(babel.transformFileSync(filename).code, filename);
  return mod.exports.default;
}

global.document = { documentElement: { lang: 'en' } };

async function css(mode) {
  const WebThemeStyles = loadWebThemeStyles(mode, { current: { lang: 'en' } });
  let tree;
  await act(async () => { tree = create(React.createElement(WebThemeStyles)); });
  const styles = tree.root.findByType('style').props.children;
  await act(async () => tree.unmount());
  return styles;
}

test('the page declares the app language and follows a change of it', async () => {
  const data = { current: { lang: 'uk' } };
  const WebThemeStyles = loadWebThemeStyles('dark', data);
  let tree;
  await act(async () => { tree = create(React.createElement(WebThemeStyles)); });
  assert.equal(document.documentElement.lang, 'uk');
  data.current = { lang: 'en' };
  await act(async () => tree.update(React.createElement(WebThemeStyles)));
  assert.equal(document.documentElement.lang, 'en');
  await act(async () => tree.unmount());
});

test('a field made of an input and buttons gets one focus ring around the whole field, in the shared ring color', async () => {
  for (const mode of ['light', 'dark']) {
    const styles = await css(mode);
    const ring = themes.getColors(mode, 'blue').textColor;
    assert.match(styles, new RegExp(`--planit-focus-ring: ${ring};`));
    assert.match(styles, /\[data-planit-field\]:has\(:is\(input, textarea\):focus-visible\) \{\s*outline: 2px solid var\(--planit-focus-ring\);\s*outline-offset: 2px;/);
    assert.match(styles, /@supports not selector\(:has\(\*\)\) \{\s*\[data-planit-field\]:focus-within \{\s*outline: 2px solid var\(--planit-focus-ring\);/);
  }
});

test('the quick-add field in Tasks opts into the field ring and the bare input draws none', () => {
  const source = fs.readFileSync(path.join(root, 'src/pages/Tasks/Tasks.jsx'), 'utf8');
  assert.match(source, /dataSet=\{\{ planitField: "true" \}\} style=\{\[styles\.quickAdd/);
  assert.match(source, /quickInput: \{[^}]*outlineStyle: "none"/s);
});
