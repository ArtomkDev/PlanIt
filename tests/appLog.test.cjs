const assert = require('node:assert/strict');
const test = require('node:test');
const {
  getDiagnosticEntries, getLogEntries, installAppLog, recordLog, setDiagnosticAccount, subscribeToLog,
} = require('../src/utils/appLog.js');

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

test('live subscribers see a stable snapshot and stop receiving updates on unmount', async () => {
  const before = getLogEntries();
  const snapshots = [];
  const unsubscribe = subscribeToLog(() => snapshots.push(getLogEntries()));
  recordLog('error', 'Request', { get code() { throw new Error('unreadable'); } });
  recordLog('warn', 'Recovery');
  await Promise.resolve();
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0], getLogEntries());
  assert.notEqual(snapshots[0], before);
  assert.equal(snapshots[0].at(-2).message, 'Request [Unreadable]');
  assert.ok(snapshots[0].at(-1).id > snapshots[0].at(-2).id);
  unsubscribe();
  recordLog('info', 'Done');
  await Promise.resolve();
  assert.equal(snapshots.length, 1);
});

test('errors keep codes and status while credentials, account paths and request contents stay hidden', () => {
  recordLog('error', Object.assign(new Error('Failed: users/private-id/items Bearer secret'), {
    code: 'permission-denied', status: 403, customData: { prompt: 'private text' },
  }), { uid: 'private-id', prompt: 'private text', body: 'private body', files: ['private file'],
    headers: { cookie: 'secret' }, token: 'secret' }, 'user_schedule_private-id');
  const { message } = getLogEntries().at(-1);
  assert.match(message, /code: permission-denied, status: 403/);
  assert.doesNotMatch(message, /private|secret/);
});

test('the shared snapshot keeps only current-session problems without altering local history', t => {
  t.after(() => setDiagnosticAccount(null));
  recordLog('warn', 'Guest');
  assert.deepEqual(getDiagnosticEntries(null), []);
  setDiagnosticAccount('first');
  recordLog('info', 'Sync completed');
  recordLog('error', 'Sync failed');
  const { at } = getLogEntries().at(-1);
  const preview = getDiagnosticEntries('first');
  assert.deepEqual(preview, [{ at, level: 'error', message: 'Sync failed' }]);
  assert.deepEqual(getDiagnosticEntries('second'), []);
  setDiagnosticAccount('first');
  recordLog('warn', 'Offline');
  assert.equal(preview.length, 1);
  preview[0].message = 'Edited';
  assert.deepEqual(getDiagnosticEntries('first').map(entry => entry.message), ['Sync failed', 'Offline']);
  setDiagnosticAccount('second');
  assert.deepEqual(getDiagnosticEntries('first'), []);
  assert.deepEqual(getDiagnosticEntries('second'), []);
  recordLog('error', 'Second account');
  setDiagnosticAccount(null);
  assert.deepEqual(getDiagnosticEntries('second'), []);
  recordLog('warn', 'Signed out');
  setDiagnosticAccount('second');
  assert.deepEqual(getDiagnosticEntries('second'), []);
  assert.deepEqual(getLogEntries().slice(-6).map(entry => entry.message), [
    'Guest', 'Sync completed', 'Sync failed', 'Offline', 'Second account', 'Signed out',
  ]);
});

test('sharing selects the latest 50 nonempty warnings and errors in chronological order', t => {
  t.after(() => setDiagnosticAccount(null));
  setDiagnosticAccount('account');
  for (let index = 0; index < 55; index++) {
    recordLog(index % 2 ? 'error' : 'warn', 'Problem', index);
    recordLog('info', 'Progress', index);
  }
  recordLog('error', '\u0000\u0085\u2028\u2029\u202e\u2066  ');
  recordLog('error', 'at sync (app.js:23:45)');
  recordLog('warn');
  const entries = getDiagnosticEntries('account');
  assert.deepEqual(entries.map(({ level, message }) => [level, message]),
    Array.from({ length: 50 }, (_, index) => [index % 2 ? 'warn' : 'error', 'Problem ' + (index + 5)]));
});

test('shared messages are sanitized after joining values and capped at 500 characters', t => {
  t.after(() => setDiagnosticAccount(null));
  setDiagnosticAccount('account');
  recordLog('error', 'Bearer', 'secret', 'Bearer\u200bsecret', 'test@example.com',
    '\n\u0000\u0085\u061c\u200e\u2028\u2029\u202e\u2066Done', 'at save (app.js:23:45)');
  recordLog('warn', 'а'.repeat(498), '📱');
  const [failure, warning] = getDiagnosticEntries('account');
  assert.doesNotMatch(failure.message, /secret|example|[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
  assert.match(failure.message, /Done$/);
  assert.equal(warning.message, 'а'.repeat(498));
  assert.ok(getLogEntries().at(-1).message.length > 500);
});
