const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;

const compiled = new Map();
function load(file, mocks = {}) {
  const filename = path.resolve(__dirname, '..', file);
  const testModule = new Module(filename, module);
  testModule.filename = filename;
  testModule.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = testModule.require.bind(testModule);
  testModule.require = request => {
    if (request in mocks) return mocks[request];
    if (request.startsWith('.')) return load(path.resolve(path.dirname(filename), request), mocks);
    return originalRequire(request);
  };
  if (!compiled.has(filename)) {
    compiled.set(filename, babel.transformFileSync(filename, {
      configFile: false,
      babelrc: false,
      plugins: ['@babel/plugin-transform-modules-commonjs', '@babel/plugin-transform-react-jsx'],
    }).code);
  }
  testModule._compile(compiled.get(filename), filename);
  return testModule.exports;
}

function mountPicker(t, { platform = 'web', color = '#408080', lang = 'en', prefix } = {}) {
  const Picker = load('src/components/ui/ColorSpectrumPicker.jsx', {
    'react-native': {
      Keyboard: { dismiss() {} },
      PanResponder: { create: panHandlers => ({ panHandlers }) },
      Platform: { OS: platform, select: options => options[platform] ?? options.default },
      StyleSheet: { create: styles => styles },
      Text: 'Text',
      View: 'View',
    },
    './GradientBackground': 'GradientBackground',
    '../../utils/haptics': { triggerHaptic() {} },
    '../../utils/i18n': load('src/utils/i18n.js'),
  }).default;
  const changes = [];
  function ControlledPicker() {
    const [currentColor, setColor] = React.useState(color);
    return React.createElement(Picker, {
      color: currentColor,
      lang,
      accessibilityLabelPrefix: prefix,
      themeColors: { textColor: '#111', textColor2: '#555', borderColor: '#aaa' },
      onChange: value => {
        changes.push(value);
        setColor(value);
      },
    });
  }
  let tree;
  act(() => { tree = create(React.createElement(ControlledPicker)); });
  t.after(() => act(() => tree.unmount()));
  return { tree, changes };
}

function getSlider(tree, label) {
  return tree.root.findAllByType('input').find(node => node.props['aria-label'] === label).props;
}

function pressKey(tree, label, key, modifiers = {}) {
  const event = {
    key,
    defaultPrevented: false,
    propagationStopped: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.propagationStopped = true; },
    ...modifiers,
  };
  act(() => getSlider(tree, label).onKeyDown(event));
  assert.equal(event.propagationStopped, event.defaultPrevented);
  return event.defaultPrevented;
}

test('web hue slider exposes its range and supports fine and coarse keyboard steps', t => {
  const { tree, changes } = mountPicker(t, { color: '#00ffff', prefix: 'Stop 1' });
  const label = 'Stop 1: Hue';
  const hue = () => getSlider(tree, label);
  assert.equal(hue().role, 'slider');
  assert.equal(hue().tabIndex, 0);
  assert.equal(hue()['aria-valuemin'], 0);
  assert.equal(hue()['aria-valuemax'], 360);
  assert.equal(hue()['aria-valuenow'], 180);
  assert.equal(hue()['aria-valuetext'], '180°');

  for (const [key, expected, modifiers] of [
    ['ArrowLeft', 179], ['ArrowDown', 178], ['ArrowRight', 179], ['ArrowUp', 180],
    ['ArrowRight', 190, { shiftKey: true }], ['PageDown', 180], ['PageUp', 190],
    ['Home', 0], ['ArrowLeft', 0], ['End', 360], ['ArrowUp', 360], ['ArrowDown', 359],
  ]) {
    assert.equal(pressKey(tree, label, key, modifiers), true, key);
    assert.equal(hue()['aria-valuenow'], expected, key);
    assert.equal(hue()['aria-valuetext'], `${expected}°`, key);
  }

  assert.equal(pressKey(tree, label, 'Tab'), false);
  assert.equal(pressKey(tree, label, 'ArrowRight', { metaKey: true }), false);
  assert.equal(hue()['aria-valuenow'], 359);
  assert.equal(changes.filter(value => value === '#ff0000').length, 1);
  assert.ok(changes.every(value => /^#[a-f0-9]{6}$/.test(value)));
});

test('the web spectrum adjusts each axis and reports both percentages', t => {
  const { tree, changes } = mountPicker(t);
  const label = 'Saturation & brightness';
  const spectrum = () => getSlider(tree, label);
  assert.equal(spectrum().tabIndex, 0);
  assert.equal(spectrum()['aria-valuenow'], 50);
  assert.equal(spectrum()['aria-orientation'], 'vertical');
  assert.equal(spectrum()['aria-valuemin'], 0);
  assert.equal(spectrum()['aria-valuemax'], 100);

  for (const [key, saturation, brightness, modifiers] of [
    ['ArrowRight', 51, 50], ['ArrowLeft', 50, 50],
    ['ArrowUp', 50, 51], ['ArrowDown', 50, 50],
    ['ArrowLeft', 40, 50, { shiftKey: true }],
    ['PageUp', 40, 60], ['PageDown', 40, 50],
    ['ArrowUp', 40, 60, { shiftKey: true }],
    ['Home', 0, 0], ['ArrowLeft', 0, 0], ['ArrowDown', 0, 0],
    ['End', 100, 100], ['ArrowRight', 100, 100], ['ArrowUp', 100, 100],
  ]) {
    assert.equal(pressKey(tree, label, key, modifiers), true, key);
    assert.equal(spectrum()['aria-valuenow'], brightness, key);
    assert.equal(spectrum()['aria-valuetext'], `Saturation ${saturation}%, Brightness ${brightness}%`, key);
    assert.equal(getSlider(tree, 'Saturation')['aria-valuenow'], saturation, key);
  }

  assert.equal(pressKey(tree, label, 'Escape'), false);
  assert.deepEqual(changes.slice(-2), ['#000000', '#00ffff']);
  assert.ok(changes.every(value => /^#[a-f0-9]{6}$/.test(value)));
});

test('web range input changes update the color through each independently adjustable value', t => {
  const { tree, changes } = mountPicker(t);
  const setValue = (label, valueAsNumber) => {
    act(() => getSlider(tree, label).onChange({ currentTarget: { valueAsNumber } }));
  };

  assert.equal(getSlider(tree, 'Saturation').tabIndex, 0);
  setValue('Saturation', 100);
  setValue('Saturation & brightness', 100);
  setValue('Hue', 120);

  assert.equal(getSlider(tree, 'Saturation')['aria-valuetext'], '100%');
  assert.equal(getSlider(tree, 'Saturation & brightness')['aria-valuetext'], 'Saturation 100%, Brightness 100%');
  assert.equal(getSlider(tree, 'Hue')['aria-valuetext'], '120°');
  assert.deepEqual(changes, ['#008080', '#00ffff', '#00ff00']);
});

test('native adjustable actions wrap hue and change brightness and saturation separately', t => {
  const { tree, changes } = mountPicker(t, { platform: 'android', color: '#ff0000', lang: 'uk' });
  const adjustable = label => tree.root.findAll(node =>
    typeof node.type === 'string' &&
    node.props.accessibilityRole === 'adjustable' &&
    node.props.accessibilityLabel === label,
  )[0].props;
  const runAction = (label, actionName) => {
    act(() => adjustable(label).onAccessibilityAction({ nativeEvent: { actionName } }));
  };
  const hueLabel = 'Відтінок';
  const spectrumLabel = 'Насиченість і яскравість';
  assert.equal(tree.root.findAllByType('input').length, 0);
  assert.equal(adjustable(hueLabel).accessible, true);
  assert.equal(adjustable(spectrumLabel).accessible, true);
  assert.deepEqual(adjustable(spectrumLabel).accessibilityActions, [
    { name: 'increment' },
    { name: 'decrement' },
    { name: 'increaseSaturation', label: 'Збільшити насиченість' },
    { name: 'decreaseSaturation', label: 'Зменшити насиченість' },
  ]);
  runAction(hueLabel, 'decrement');
  assert.deepEqual(adjustable(hueLabel).accessibilityValue, { min: 0, max: 360, now: 350, text: '350°' });
  runAction(hueLabel, 'increment');
  assert.equal(adjustable(hueLabel).accessibilityValue.now, 0);
  runAction(spectrumLabel, 'decrement');
  runAction(spectrumLabel, 'decreaseSaturation');
  assert.deepEqual(adjustable(spectrumLabel).accessibilityValue, {
    min: 0, max: 100, now: 95, text: 'Насиченість 95%, Яскравість 95%',
  });
  runAction(spectrumLabel, 'increaseSaturation');
  runAction(spectrumLabel, 'increment');
  assert.equal(adjustable(spectrumLabel).accessibilityValue.text, 'Насиченість 100%, Яскравість 100%');
  assert.equal(changes.at(-1), '#ff0000');
});

test('web slider controls leave pointer dragging on the measured gradient surfaces', t => {
  const { tree, changes } = mountPicker(t);
  const spectrum = () => tree.root.findAllByType('GradientBackground').find(node => node.props.layers).props;
  const hueSurface = () => tree.root.findAllByType('View').find(node => node.props.onPanResponderGrant).props;
  const layout = { nativeEvent: { layout: { width: 200, height: 100 } } };
  act(() => {
    spectrum().onLayout(layout);
    hueSurface().onLayout(layout);
  });
  act(() => spectrum().onPanResponderGrant({ nativeEvent: { locationX: 100, locationY: 50 } }));
  act(() => spectrum().onPanResponderMove(null, { dx: 250, dy: -200 }));
  assert.equal(getSlider(tree, 'Saturation & brightness')['aria-valuetext'], 'Saturation 100%, Brightness 100%');
  act(() => hueSurface().onPanResponderGrant({ nativeEvent: { locationX: 100 } }));
  act(() => hueSurface().onPanResponderMove(null, { dx: 200 }));
  assert.equal(getSlider(tree, 'Hue')['aria-valuenow'], 360);
  assert.equal(changes.at(-1), '#ff0000');
  assert.match(tree.root.findByType('style').props.children, /:focus-visible/);
  assert.match(tree.root.findByType('style').props.children, /var\(--planit-focus-ring/);
});
