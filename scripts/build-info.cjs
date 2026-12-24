const { execFileSync } = require('node:child_process');
const path = require('node:path');

const REPOSITORY_URL = 'https://github.com/ArtomkDev/PlanIt';
// Estimated commits in ERRN, the React Native project PlanIt continues (December 2024 to August 2025).
// Installed builds already show numbers based on this, so it may only grow.
const EARLIER_COMMITS = 120;

const runGit = (cwd, args, timeout = 10_000) => execFileSync('git', args, {
  cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout,
  env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
}).trim();

const isShallow = cwd => runGit(cwd, ['rev-parse', '--is-shallow-repository']) === 'true';

function getChannel(env) {
  if (env.EAS_BUILD_PROFILE) return env.EAS_BUILD_PROFILE;
  return env.PLANIT_TESTFLIGHT_STORE_TEST === 'true' ? 'testflight' : 'production';
}

function getBuildInfo({ cwd = path.resolve(__dirname, '..'), env = process.env } = {}) {
  const channel = getChannel(env);
  try {
    return {
      // A shallow clone hides older commits, so its count would be a wrong, lower number.
      number: isShallow(cwd) ? null : EARLIER_COMMITS + Number(runGit(cwd, ['rev-list', '--count', 'HEAD'])),
      // "+" marks a build that includes uncommitted changes.
      commit: runGit(cwd, ['describe', '--always', '--abbrev=7', '--exclude=*', '--dirty=+']),
      channel,
    };
  } catch {
    return { number: null, commit: null, channel };
  }
}

// Cloud builders may clone only the latest commit. The build continues without a number if this fails.
function fetchHistory(cwd = path.resolve(__dirname, '..')) {
  // Codemagic's origin has access to a private repository. On EAS origin is a path on the computer that started the build.
  for (const remote of ['origin', REPOSITORY_URL + '.git']) {
    try {
      if (!isShallow(cwd)) return true;
      runGit(cwd, ['fetch', '--quiet', '--unshallow', remote, runGit(cwd, ['rev-parse', 'HEAD'])], 180_000);
      return true;
    } catch {
      // Try the next remote.
    }
  }
  console.warn('Git history is unavailable, so this build will have no build number.');
  return false;
}

if (require.main === module) {
  if (process.argv.includes('--fetch-history')) fetchHistory();
  console.log(JSON.stringify(getBuildInfo()));
}

module.exports = { REPOSITORY_URL, EARLIER_COMMITS, fetchHistory, getBuildInfo };
