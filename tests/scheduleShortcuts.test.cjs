const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');

function loadShortcuts() {
  const filename = path.resolve(__dirname, '../src/pages/Schedule/useScheduleShortcuts.js');
  const mod = new Module(filename, module);
  mod.filename = filename;
  const mocks = { react: require('react'), 'react-native': { Platform: { OS: 'web' } } };
  mod.require = name => {
    assert.ok(name in mocks, name);
    return mocks[name];
  };
  mod._compile(babel.transformFileSync(filename, {
    configFile: false, babelrc: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code, filename);
  return mod.exports;
}

const { getScheduleShortcut } = loadShortcuts();
const key = (fields) => ({ key: '', code: '', defaultPrevented: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...fields });

test('letters follow the physical key, so the Ukrainian layout triggers the same shortcuts', () => {
  assert.equal(getScheduleShortcut(key({ key: 't', code: 'KeyT' })), 'today');
  assert.equal(getScheduleShortcut(key({ key: 'е', code: 'KeyT' })), 'today');
  assert.equal(getScheduleShortcut(key({ key: 'в', code: 'KeyD' })), 'day');
  assert.equal(getScheduleShortcut(key({ key: 'ц', code: 'KeyW' })), 'week');
  assert.equal(getScheduleShortcut(key({ key: 'т', code: 'KeyN' })), 'new');
  assert.equal(getScheduleShortcut(key({ key: 'у', code: 'KeyE' })), 'edit');
  assert.equal(getScheduleShortcut(key({ key: 'x', code: 'KeyX' })), null);
});

test('arrows move by period and Escape closes the details panel', () => {
  assert.equal(getScheduleShortcut(key({ key: 'ArrowLeft', code: 'ArrowLeft' })), 'previous');
  assert.equal(getScheduleShortcut(key({ key: 'ArrowRight', code: 'ArrowRight' })), 'next');
  assert.equal(getScheduleShortcut(key({ key: 'ArrowUp', code: 'ArrowUp' })), null);
  assert.equal(getScheduleShortcut(key({ key: 'Escape', code: 'Escape' })), 'close');
  assert.equal(getScheduleShortcut(key({ key: '?', shiftKey: true })), 'help');
});

test('browser and system combinations and keys already handled elsewhere are left alone', () => {
  for (const modifier of ['altKey', 'ctrlKey', 'metaKey']) {
    assert.equal(getScheduleShortcut(key({ key: 't', code: 'KeyT', [modifier]: true })), null, modifier);
    assert.equal(getScheduleShortcut(key({ key: 'ArrowLeft', code: 'ArrowLeft', [modifier]: true })), null, modifier);
  }
  assert.equal(getScheduleShortcut(key({ key: 'T', code: 'KeyT', shiftKey: true })), null);
  assert.equal(getScheduleShortcut(key({ key: 'ArrowRight', code: 'ArrowRight', shiftKey: true })), null);
  assert.equal(getScheduleShortcut(key({ key: 'Escape', code: 'Escape', defaultPrevented: true })), null);
});
