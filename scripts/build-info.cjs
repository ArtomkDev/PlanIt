const { execFileSync } = require('node:child_process');
const path = require('node:path');

const REPOSITORY_URL = 'https://github.com/ArtomkDev/PlanIt';

function getChannel(env) {
  if (env.EAS_BUILD_PROFILE) return env.EAS_BUILD_PROFILE;
  return env.PLANIT_TESTFLIGHT_STORE_TEST === 'true' ? 'testflight' : 'production';
}

function getCommit(cwd) {
  try {
    return execFileSync('git', ['describe', '--always', '--abbrev=7', '--exclude=*', '--dirty=+'], {
      cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000,
    }).trim();
  } catch {
    return null;
  }
}

// Expo reads its config repeatedly, including on workers with no Git checkout.
function getBuildInfo({ cwd = path.resolve(__dirname, '..'), env = process.env } = {}) {
  const raw = env.PLANIT_BUILD_NUMBER;
  if (raw !== undefined && (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) < 383)) {
    throw new Error('Invalid PLANIT_BUILD_NUMBER.');
  }
  const commit = env.EAS_BUILD_GIT_COMMIT_HASH || env.CM_COMMIT || getCommit(cwd);
  return {
    ...(raw && { number: Number(raw) }),
    ...(typeof commit === 'string' && commit.trim() && { commit: commit.trim() }),
    channel: getChannel(env),
  };
}

if (require.main === module) {
  const build = getBuildInfo();
  if (!build.number) throw new Error('Missing PLANIT_BUILD_NUMBER. Start a new numbered PlanIt build.');
  console.log(JSON.stringify(build));
}

module.exports = { REPOSITORY_URL, getBuildInfo };
