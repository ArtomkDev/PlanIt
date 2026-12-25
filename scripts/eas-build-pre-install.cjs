const fs = require('node:fs');
const path = require('node:path');
const { getBuildInfo } = require('./build-info.cjs');

const copyIfConfigured = (sourceEnvValue, targetRelativePath, projectRoot) => {
  const sourceValue = typeof sourceEnvValue === 'string' ? sourceEnvValue.trim() : '';
  if (!sourceValue) return false;

  const sourcePath = path.resolve(projectRoot, sourceValue);
  const targetPath = path.resolve(projectRoot, targetRelativePath);
  if (!fs.existsSync(sourcePath)) return false;
  if (sourcePath === targetPath) return false;

  fs.copyFileSync(sourcePath, targetPath);
  return true;
};

const runEasBuildPreInstall = ({
  env = process.env,
  projectRoot = path.resolve(__dirname, '..'),
} = {}) => {
  const platform = String(env.EAS_BUILD_PLATFORM || '').trim().toLowerCase();

  if (platform === 'ios') {
    const copied = copyIfConfigured(
      env.GOOGLE_SERVICE_INFO_PLIST,
      './GoogleService-Info.plist',
      projectRoot,
    );
    return { platform: 'ios', copied: copied ? 'GoogleService-Info.plist' : null };
  }

  if (!platform || platform === 'android') {
    const copied = copyIfConfigured(
      env.GOOGLE_SERVICES_JSON,
      './google-services.json',
      projectRoot,
    );
    return { platform: platform || 'android', copied: copied ? 'google-services.json' : null };
  }

  return { platform, copied: null };
};

if (require.main === module) {
  if (!getBuildInfo().number) throw new Error('Start EAS with npm run build:eas to reserve a PlanIt build number.');
  runEasBuildPreInstall();
}

module.exports = { runEasBuildPreInstall };
