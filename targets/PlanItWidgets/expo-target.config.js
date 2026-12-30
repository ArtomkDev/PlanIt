const { isVisibleSubjectIcon } = require('../../src/config/subjectIconPacks.cjs');
const fs = require('node:fs');
const path = require('node:path');

const patterns = '../../assets/subject-patterns';
const tiles = fs.readdirSync(path.join(__dirname, patterns))
  .filter(file => file.endsWith('.png') && !file.includes('@'))
  .map(file => path.basename(file, '.png'))
  .filter(isVisibleSubjectIcon);

module.exports = (config) => ({
  type: 'widget',
  bundleIdentifier: '.widgets',
  deploymentTarget: '16.4',
  displayName: 'PlanIt',
  images: Object.fromEntries(tiles.map(key => [`subject-${key}`, {
    '1x': `${patterns}/${key}.png`,
    '2x': `${patterns}/${key}@2x.png`,
    '3x': `${patterns}/${key}@3x.png`,
  }])),
  entitlements: {
    'aps-environment': 'development',
    'com.apple.security.application-groups': config.ios.entitlements['com.apple.security.application-groups'],
  },
});
