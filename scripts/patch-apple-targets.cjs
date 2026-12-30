const fs = require('node:fs');

// apple-targets 5.0.0 unlinks the configuration list before removing it on
// repeat prebuilds. removeFromProject already unlinks references, including
// entries in the array being iterated.
const file = require.resolve('@bacons/apple-targets/build/with-xcode-changes');
const source = fs.readFileSync(file, 'utf8');
const replacement = `const previousList = targetToUpdate.props.buildConfigurationList;
        for (const config of [...previousList.props.buildConfigurations]) {
            config.removeFromProject();
        }
        previousList.removeFromProject();`;

if (!source.includes(replacement)) {
  const start = source.indexOf('targetToUpdate.props.buildConfigurationList.props.buildConfigurations.forEach');
  const end = 'targetToUpdate.props.buildConfigurationList.removeFromProject();';
  const last = source.indexOf(end, start);
  if (start < 0 || last < 0) throw new Error('Review the repeat prebuild fix for @bacons/apple-targets.');
  fs.writeFileSync(file, source.slice(0, start) + replacement + source.slice(last + end.length));
}
