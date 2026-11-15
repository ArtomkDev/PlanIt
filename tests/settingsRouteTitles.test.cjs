const assert = require('node:assert/strict');
const test = require('node:test');
const { getSettingsBackdropTab, getSettingsRouteTitleKey, isSettingsDialog } = require('../src/layouts/SettingsPresentationContext.js');

test('settings sections share one title key for their header and the browser tab', () => {
  assert.equal(getSettingsRouteTitleKey('Theme'), 'settings.menu.themes.title');
  assert.equal(getSettingsRouteTitleKey('AccountSettings'), 'settings.menu.account_settings.title');
});

test('the settings layer uses its own names for the schedule list, the appearance page and the sidebar options', () => {
  assert.equal(getSettingsRouteTitleKey('ScheduleSwitcher'), 'settings.menu.global_schedule.title');
  assert.equal(getSettingsRouteTitleKey('ScheduleSwitcher', true), 'settings.layer.schedules');
  assert.equal(getSettingsRouteTitleKey('Navigation'), 'settings.menu.navigation.title');
  assert.equal(getSettingsRouteTitleKey('Navigation', true), 'settings.layer.sidebar');
  assert.equal(getSettingsRouteTitleKey('Theme', true), 'settings.layer.appearance');
});

test('screens without a section title have no key', () => {
  assert.equal(getSettingsRouteTitleKey('AboutApp'), null);
  assert.equal(getSettingsRouteTitleKey(undefined), null);
});

test('settings open as a dialog from the expanded class and sit on the tab they were opened from', () => {
  assert.equal(isSettingsDialog(true, 'medium'), false);
  assert.equal(isSettingsDialog(true, 'expanded'), true);
  assert.equal(isSettingsDialog(true, 'xlarge'), true);
  assert.equal(isSettingsDialog(false, 'xlarge'), false, 'phones keep the full-screen settings');
  const routes = [{ key: 's', name: 'ScheduleTab' }, { key: 't', name: 'TasksTab' }, { key: 'x', name: 'SettingsTab' }];
  const history = keys => keys.map(key => ({ type: 'route', key }));
  assert.equal(getSettingsBackdropTab({ routes, history: history(['s', 't', 'x']) }), 'TasksTab');
  assert.equal(getSettingsBackdropTab({ routes, history: history(['t', 's', 'x']) }), 'ScheduleTab');
  assert.equal(getSettingsBackdropTab({ routes, history: history(['x']) }), 'ScheduleTab', 'a direct link falls back to the schedule');
});
