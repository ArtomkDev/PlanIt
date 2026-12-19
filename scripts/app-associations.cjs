const apps = require('../functions/src/ownerApps.cjs');
const { FIREBASE_PRODUCTION_PROJECT_ID } = require('../src/config/firebaseProjects.cjs');

module.exports = function appAssociations(project) {
  const packageName = 'com.artomk.planit';
  const appID = 'RSVLQSAJ7B.' + packageName;
  const paths = project === FIREBASE_PRODUCTION_PROJECT_ID
    ? ['NOT /__/auth/action/', 'NOT /__/auth/handler/', 'NOT /_/*', '/*']
    : ['/__/auth/links*', '/password-reset*'];
  return {
    '.well-known/assetlinks.json': [{
      relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'],
      target: { namespace: 'android_app', package_name: packageName, sha256_cert_fingerprints: apps[project].fingerprints },
    }],
    '.well-known/apple-app-site-association': {
      applinks: { apps: [], details: [{ appID, paths }] },
      webcredentials: { apps: [appID] },
    },
  };
};
