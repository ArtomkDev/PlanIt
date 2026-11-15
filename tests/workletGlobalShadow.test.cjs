const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');

// In a dev build the worklets plugin writes `new global.Error()` into every worklet factory. A variable named
// `global` in a scope around the worklet (the app's `{ global } = useScheduleData()`) replaces the real global
// object there, so the component crashes with "global.Error is not a constructor".
const root = path.resolve(__dirname, '..');
const WORKLET_HOOKS = new Set([
  'useAnimatedStyle', 'useAnimatedProps', 'useDerivedValue', 'useAnimatedReaction', 'useAnimatedScrollHandler',
  'useAnimatedGestureHandler', 'useFrameCallback', 'runOnUI', 'runOnUIImmediately',
  'withTiming', 'withSpring', 'withDecay', 'withDelay', 'withRepeat', 'withSequence',
]);
const GESTURE_CALLBACKS = new Set([
  'onBegin', 'onStart', 'onUpdate', 'onChange', 'onEnd', 'onFinalize',
  'onTouchesDown', 'onTouchesMove', 'onTouchesUp', 'onTouchesCancelled',
]);
const isFunction = (node) => /^(?:ArrowFunctionExpression|FunctionExpression|FunctionDeclaration|ObjectMethod)$/.test(node?.type);

const calleeName = (callee) => {
  if (callee.type === 'Identifier') return callee.name;
  if (callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier') return callee.property.name;
  return null;
};

const isGestureChain = (callee) => {
  let node = callee;
  while (node) {
    if (node.type === 'Identifier') return node.name === 'Gesture';
    node = node.type === 'MemberExpression' ? node.object : node.type === 'CallExpression' ? node.callee : null;
  }
  return false;
};

// Functions the worklets plugin compiles: callbacks given to the Reanimated hooks, gesture callbacks and 'worklet' functions.
function collectWorklets(callPath) {
  const name = calleeName(callPath.node.callee);
  const isHook = name && WORKLET_HOOKS.has(name) && callPath.node.callee.type === 'Identifier';
  const isGesture = name && GESTURE_CALLBACKS.has(name) && isGestureChain(callPath.node.callee);
  if (!isHook && !isGesture) return [];
  return callPath.get('arguments').flatMap((argument) => {
    if (isFunction(argument.node)) return [argument];
    if (argument.isObjectExpression()) {
      return argument.get('properties').flatMap((property) => (
        property.isObjectMethod() ? [property] : property.isObjectProperty() && isFunction(property.node.value) ? [property.get('value')] : []
      ));
    }
    return [];
  });
}

function findShadowedWorklets(source, filename) {
  const ast = babel.parseSync(source, { filename });
  const found = [];
  const checked = new Set();
  const check = (workletPath) => {
    const binding = workletPath.scope.getBinding('global');
    if (!binding || checked.has(workletPath.node)) return;
    checked.add(workletPath.node);
    found.push({ declared: binding.identifier.loc.start.line, worklet: workletPath.node.loc.start.line });
  };
  babel.traverse(ast, {
    CallExpression(callPath) { collectWorklets(callPath).forEach(check); },
    Function(functionPath) {
      if (functionPath.node.body.type === 'BlockStatement' && functionPath.node.body.directives.some((item) => item.value.value === 'worklet')) check(functionPath);
    },
  });
  return found;
}

test('the detector flags a worklet that sits inside a scope declaring `global`', () => {
  const component = (declaration, body) => `
    function Panel() {
      ${declaration}
      ${body}
      return null;
    }`;
  const style = 'const style = useAnimatedStyle(() => ({ width: progress.value }));';
  assert.deepEqual(findShadowedWorklets(component('const { user, global, lang } = useScheduleData();', style), 'a.jsx'), [{ declared: 3, worklet: 4 }]);
  assert.equal(findShadowedWorklets(component('const { user, global: globalSettings } = useScheduleData();', style), 'a.jsx').length, 0);
  assert.equal(findShadowedWorklets(component('const global = {};', 'const value = useDerivedValue(() => 1);'), 'a.jsx').length, 1);
  assert.equal(findShadowedWorklets(component('const global = {};', 'useAnimatedReaction(() => 1, () => {});'), 'a.jsx').length, 2);
  assert.equal(findShadowedWorklets(component('const global = {};', "const run = () => { 'worklet'; return 1; };"), 'a.jsx').length, 1);
  assert.equal(findShadowedWorklets(component('const global = {};', 'const pan = Gesture.Pan().onUpdate(() => {}).onEnd(() => {});'), 'a.jsx').length, 2);
  assert.equal(findShadowedWorklets(component('const global = {};', 'const handler = useAnimatedScrollHandler({ onScroll: () => {} });'), 'a.jsx').length, 1);
  assert.equal(findShadowedWorklets('function Hook({ global }) { return useAnimatedStyle(() => ({})); }', 'a.jsx').length, 1);
  assert.equal(findShadowedWorklets(`
    const Card = React.memo(() => { const style = useAnimatedStyle(() => ({})); return null; });
    export default function Outer() { const { global } = useScheduleData(); return global; }
  `, 'a.jsx').length, 0, 'a sibling component with its own `global` does not affect a worklet elsewhere');
  assert.equal(findShadowedWorklets('const setting = () => { const global = 1; }; const style = useAnimatedStyle(() => ({}));', 'a.jsx').length, 0);
});

test('no Reanimated worklet in src runs inside a scope that declares a local `global`', () => {
  const failures = [];
  for (const entry of fs.readdirSync(path.join(root, 'src'), { recursive: true })) {
    if (!/\.jsx?$/.test(entry)) continue;
    const file = path.join(root, 'src', entry);
    const source = fs.readFileSync(file, 'utf8');
    // Cheap filter first: a file needs both a worklet and the word `global` to be at risk.
    if (!/\bglobal\b/.test(source) || !/(?:use(?:Animated|Derived|Frame)\w*|runOnUI\w*|with(?:Timing|Spring|Decay|Delay|Repeat|Sequence)|Gesture\.|'worklet'|"worklet")/.test(source)) continue;
    for (const { declared, worklet } of findShadowedWorklets(source, file)) {
      failures.push(`src/${entry.split(path.sep).join('/')}:${declared} declares \`global\` around the worklet at line ${worklet}; rename it, e.g. \`global: globalSettings\``);
    }
  }
  assert.deepEqual(failures, []);
});
