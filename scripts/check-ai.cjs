const assert = require('node:assert/strict');

function checkReleaseAI(env, platform) {
  for (const name of ['EXPO_PUBLIC_TASK_ASSISTANT', 'EXPO_PUBLIC_SCHEDULE_RECOGNITION']) {
    const value = env[name];
    assert.ok(value === 'true' || (value === 'web' && platform === 'web'),
      `Enable ${name} for the ${platform} release. Pause the service on the server if needed.`);
  }
}

module.exports = { checkReleaseAI };
