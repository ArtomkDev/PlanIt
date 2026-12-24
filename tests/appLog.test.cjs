const assert = require('node:assert/strict');
const test = require('node:test');
const { getLogEntries, installAppLog, recordLog } = require('../src/utils/appLog.js');

test('the log keeps redacted warnings and errors while the console still prints them', t => {
  const printed = [];
  const { warn, error } = console;
  t.after(() => Object.assign(console, { warn, error }));
  Object.assign(console, { warn: (...values) => printed.push(values), error: (...values) => printed.push(values) });
  installAppLog();
  installAppLog();
  const failure = new Error('Failed for person@example.com');
  console.warn('Sync failed', { code: 'unavailable', accessToken: 'secret' });
  console.error(failure);
  assert.deepEqual(printed, [['Sync failed', { code: 'unavailable', accessToken: 'secret' }], [failure]]);
  assert.deepEqual(getLogEntries().map(({ level, message }) => [level, message]), [
    ['warn', 'Sync failed {code: unavailable, accessToken: [REDACTED]}'],
    ['error', 'Error: Failed for [REDACTED_EMAIL]'],
  ]);
});

test('the log keeps the latest entries and survives values it cannot read', () => {
  for (let index = 0; index < 250; index += 1) recordLog('info', 'entry ' + index);
  assert.equal(getLogEntries().length, 200);
  assert.equal(getLogEntries().at(-1).message, 'entry 249');
  recordLog('error', { get code() { throw new Error('unreadable'); } });
  assert.equal(getLogEntries().at(-1).message, '[Unreadable]');
});
