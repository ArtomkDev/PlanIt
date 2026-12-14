module.exports = (config) => ({
  type: 'widget',
  bundleIdentifier: '.widgets',
  deploymentTarget: '16.4',
  displayName: 'PlanIt',
  entitlements: {
    'aps-environment': 'development',
    'com.apple.security.application-groups': config.ios.entitlements['com.apple.security.application-groups'],
  },
});
