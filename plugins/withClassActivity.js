const fs = require('node:fs');
const path = require('node:path');
const { withDangerousMod } = require('@expo/config-plugins');

// Both ActivityKit targets must compile the same attributes. CocoaPods only scans inside the local pod.
module.exports = (config) => withDangerousMod(config, ['ios', (mod) => {
  const { projectRoot } = mod.modRequest;
  const filename = 'ClassActivityAttributes.swift';
  fs.copyFileSync(
    path.join(projectRoot, 'targets', 'PlanItWidgets', filename),
    path.join(projectRoot, 'modules', 'planit-widget', 'apple', filename),
  );
  return mod;
}]);
