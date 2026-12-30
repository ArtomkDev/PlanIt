const fs = require('node:fs');
const path = require('node:path');

// react-native-screens animates every bottom accessory change. A tab switch should show the next tab's
// accessory at once, so UIKit animates only changes made a moment after the selected tab settled.
// The window covers the JS round trip between a native tab tap and the next tab's options.
const file = path.join(path.dirname(require.resolve('react-native-screens/package.json')),
  'ios/tabs/host/RNSTabsHostComponentView.mm');
const marker = '_lastTabSelectionTime';
const edits = [
  ['  BOOL _hasModifiedBottomAccessoryInCurrentTransation;\n',
    '  BOOL _hasModifiedBottomAccessoryInCurrentTransation;\n  CFTimeInterval _lastTabSelectionTime;\n'],
  ['    [_controller setPendingNavigationStateUpdate:[_navStateRequest cloneRequest]];\n',
    '    [_controller setPendingNavigationStateUpdate:[_navStateRequest cloneRequest]];\n'
      + '    _lastTabSelectionTime = CACurrentMediaTime();\n'],
  ['  RCTAssert(navState.selectedScreenKey != nil, @"[RNScreens] screenKey MUST NOT be nil");\n',
    '  RCTAssert(navState.selectedScreenKey != nil, @"[RNScreens] screenKey MUST NOT be nil");\n'
      + '  if (!context.isRepeated) {\n    _lastTabSelectionTime = CACurrentMediaTime();\n  }\n'],
  [`  if (_bottomAccessoryWrapperView != nil && !_bottomAccessoryHidden) {
    [_controller setBottomAccessory:[[UITabAccessory alloc] initWithContentView:_bottomAccessoryWrapperView]
                           animated:YES];
  } else {
    [_controller setBottomAccessory:nil animated:YES];
  }`, `  const BOOL animated =
      [[_controller tabBar] window] != nil && CACurrentMediaTime() - _lastTabSelectionTime > 0.4;
  if (_bottomAccessoryWrapperView != nil && !_bottomAccessoryHidden) {
    [_controller setBottomAccessory:[[UITabAccessory alloc] initWithContentView:_bottomAccessoryWrapperView]
                           animated:animated];
  } else {
    [_controller setBottomAccessory:nil animated:animated];
  }`],
];

let source = fs.readFileSync(file, 'utf8');
if (!source.includes(marker)) {
  for (const [from, to] of edits) {
    if (source.split(from).length !== 2) throw new Error('Review the tab accessory animation fix for react-native-screens.');
    source = source.replace(from, to);
  }
  fs.writeFileSync(file, source);
}
