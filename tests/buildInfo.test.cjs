const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { EARLIER_COMMITS, fetchHistory, getBuildInfo } = require('../scripts/build-info.cjs');

const env = {};

function repository(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'planit-build-info-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, 'repo');
  fs.mkdirSync(cwd);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: 'pipe' });
  git('init', '-q');
  const commit = text => {
    fs.writeFileSync(path.join(cwd, 'app.js'), text);
    git('add', '.');
    git('-c', 'commit.gpgsign=false', 'commit', '-qm', text);
  };
  return { root, cwd, commit };
}

test('the build number grows with every commit and marks uncommitted changes', t => {
  const { cwd, commit } = repository(t);
  commit('one');
  const first = getBuildInfo({ cwd, env });
  commit('two');
  const second = getBuildInfo({ cwd, env });
  assert.equal(first.number, EARLIER_COMMITS + 1);
  assert.equal(second.number, first.number + 1);
  assert.match(second.commit, /^[0-9a-f]{7,}$/);
  fs.writeFileSync(path.join(cwd, 'app.js'), 'edited');
  assert.deepEqual(getBuildInfo({ cwd, env }), { ...second, commit: second.commit + '+' });
});

test('a build without full history has no number instead of a wrong one', t => {
  const { root, cwd, commit } = repository(t);
  commit('one');
  commit('two');
  const shallow = path.join(root, 'shallow');
  execFileSync('git', ['clone', '-q', '--depth=1', 'file://' + cwd, shallow], { stdio: 'pipe' });
  const info = getBuildInfo({ cwd: shallow, env });
  assert.equal(info.number, null);
  assert.equal(info.commit, getBuildInfo({ cwd, env }).commit);
  assert.equal(fetchHistory(shallow), true);
  assert.deepEqual(getBuildInfo({ cwd: shallow, env }), getBuildInfo({ cwd, env }));
  assert.deepEqual(getBuildInfo({ cwd: root, env }), { number: null, commit: null, channel: 'production' });
});

test('the channel names the build profile', () => {
  const channel = values => getBuildInfo({ env: values }).channel;
  assert.equal(channel({ EAS_BUILD_PROFILE: 'preview' }), 'preview');
  assert.equal(channel({ PLANIT_TESTFLIGHT_STORE_TEST: 'true' }), 'testflight');
  assert.equal(channel({ PLANIT_TESTFLIGHT_STORE_TEST: 'false' }), 'production');
});
