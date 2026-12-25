const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const read = (relative) =>
  fs.readFileSync(path.resolve(__dirname, '..', relative), 'utf8');

test('release bundles strip developer logging through the Metro minifier', () => {
  const metro = read('metro.config.js');
  assert.match(metro, /minifierConfig/);
  assert.match(metro, /pure_funcs/);
  for (const method of ['console.log', 'console.info', 'console.debug', 'console.trace']) {
    assert.match(metro, new RegExp(`'${method.replace('.', '\\.')}'`));
  }
});

test('Android release builds obfuscate and minify through R8', () => {
  const appConfig = read('app.config.js');
  assert.match(appConfig, /"enableMinifyInReleaseBuilds":\s*true/);
  assert.match(appConfig, /"enableShrinkResourcesInReleaseBuilds":\s*true/);
  assert.match(appConfig, /extraProguardRules/);
  assert.match(appConfig, /-allowaccessmodification/);
  assert.match(appConfig, /-repackageclasses/);
  assert.match(appConfig, /-assumenosideeffects class android\.util\.Log/);

  const plugin = read('plugins/withAndroidPlayCompliance.js');
  assert.match(plugin, /'android\.enableR8\.fullMode',\s*'true'/);

  const buildScript = read('scripts/build-aab.ps1');
  assert.match(buildScript, /android\.enableR8\.fullMode/);
});

test('production web releases never ship source maps', () => {
  const prepareWeb = read('scripts/prepare-web.cjs');
  assert.match(prepareWeb, /\.endsWith\('\.map'\)/);
  assert.match(prepareWeb, /rmSync/);
});
