const assert = require('node:assert/strict');
const test = require('node:test');
const {
  getDayColumnMaxWidth, getSettingsColumnStyle, getTabBarHeight, getWindowClass, isLargeScreenDevice, isWindowAtLeast,
} = require('../src/config/layoutMetrics.js');

test('each window class starts at its breakpoint', () => {
  const cases = [
    [0, 'compact'], [599, 'compact'],
    [600, 'medium'], [839, 'medium'],
    [840, 'expanded'], [1199, 'expanded'],
    [1200, 'large'], [1599, 'large'],
    [1600, 'xlarge'], [2560, 'xlarge'],
  ];
  for (const [width, windowClass] of cases) assert.equal(getWindowClass(width), windowClass, String(width));
});

test('window classes compare in size order', () => {
  const cases = [
    ['compact', 'compact', true], ['compact', 'medium', false],
    ['medium', 'compact', true], ['medium', 'expanded', false],
    ['expanded', 'expanded', true], ['expanded', 'large', false],
    ['large', 'expanded', true], ['large', 'xlarge', false],
    ['xlarge', 'large', true], ['xlarge', 'compact', true],
    ['large', 'wide', false], ['unknown', 'compact', false],
  ];
  for (const [windowClass, minimum, expected] of cases) {
    assert.equal(isWindowAtLeast(windowClass, minimum), expected, `${windowClass} >= ${minimum}`);
  }
});

test('the tab bar space is estimated only until the bar reports its height', () => {
  assert.equal(getTabBarHeight(null, 24), 134);
  assert.equal(getTabBarHeight(undefined, -8), 110);
  assert.equal(getTabBarHeight(72, 24), 72);
  assert.equal(getTabBarHeight(0, 24), 0);
});

test('wide layouts belong to the web, iPads and tablet-sized Android screens in either orientation', () => {
  assert.equal(isLargeScreenDevice({ platform: 'web' }), true);
  assert.equal(isLargeScreenDevice({ platform: 'ios', isPad: true }), true);
  assert.equal(isLargeScreenDevice({ platform: 'ios', isPad: false, screenWidth: 1024, screenHeight: 1366 }), false);
  assert.equal(isLargeScreenDevice({ platform: 'android', screenWidth: 800, screenHeight: 1280 }), true);
  assert.equal(isLargeScreenDevice({ platform: 'android', screenWidth: 1280, screenHeight: 800 }), true);
  assert.equal(isLargeScreenDevice({ platform: 'android', screenWidth: 915, screenHeight: 412 }), false, 'a phone in landscape');
  assert.equal(isLargeScreenDevice({ platform: 'android', screenWidth: 599, screenHeight: 960 }), false);
});

test('settings pages stay centred; forms keep the reading width and lists widen only on ultra-wide windows', () => {
  assert.deepEqual(getSettingsColumnStyle(false, 3440), { width: '100%', maxWidth: 720, alignSelf: 'center' });
  assert.equal(getSettingsColumnStyle(true, 1440).maxWidth, 1120);
  assert.equal(getSettingsColumnStyle(true, 2199).maxWidth, 1120);
  assert.equal(getSettingsColumnStyle(true, 2200).maxWidth, 1440);
});

test('the day column widens from the xlarge class', () => {
  assert.equal(getDayColumnMaxWidth(1599), 720);
  assert.equal(getDayColumnMaxWidth(1600), 880);
});
