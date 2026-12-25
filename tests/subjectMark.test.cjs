const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;
const root = path.resolve(__dirname, '..');

function load(relative, mocks = {}) {
  const filename = path.resolve(root, relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (name in mocks) return mocks[name];
    if (!name.startsWith('.')) return original(name);
    const target = path.resolve(path.dirname(filename), name);
    return load(path.relative(root, [target, `${target}.js`].find(file => fs.existsSync(file))), mocks);
  };
  mod._compile(babel.transformFileSync(filename).code, filename);
  return mod.exports;
}

const { getClassArtwork } = load('src/config/classPictures.js');
const { getReadableForeground } = load('src/utils/gradientColors.js');

function mark(props, premiumAppearance = false) {
  const SubjectMark = load('src/components/SubjectMark.jsx', {
    'react-native': { StyleSheet: { create: value => value } },
    'phosphor-react-native': { BookOpen: 'BookOpen' },
    '../config/subjectIcons': { getIconComponent: key => (key === 'math' ? 'Sigma' : null) },
    '../config/uiTokens': { RADIUS: { control: 10 } },
    '../context/ScheduleProvider': { useScheduleData: () => ({ premiumAppearance }) },
    './ui/GradientBackground': 'Gradient',
  }).default;
  let tree;
  act(() => { tree = create(React.createElement(SubjectMark, props)); });
  return tree.root.findByType('Gradient');
}

test('the tile has the gradient, icon and readable foreground of the class card', () => {
  const gradient = { id: 'g', colors: [{ color: '#244ADB', position: 0 }, { color: '#8616CA', position: 1 }] };
  const subject = { id: 'math', icon: 'math', typeColor: 'gradient', colorGradient: 'g' };
  const tile = mark({ subject, schedule: { subjects: [subject], gradients: [gradient] }, size: 42 });
  assert.equal(tile.props.gradient, gradient);
  assert.deepEqual([tile.props.style[1].width, tile.props.style[1].height], [42, 42]);
  assert.equal(tile.findByType('Sigma').props.color, getReadableForeground(gradient, '#FFFFFF'));
});

test('a plain light subject without an icon keeps a readable book on its own color', () => {
  const subject = { id: 'art', color: '#FDE68A' };
  const tile = mark({ subject, schedule: { subjects: [subject] } });
  assert.equal(tile.props.gradient, null);
  assert.equal(tile.props.fallbackColor, 'rgb(253, 230, 138)');
  assert.equal(tile.findByType('BookOpen').props.color, getReadableForeground('#FDE68A', '#FFFFFF'));
  assert.notEqual(tile.findByType('BookOpen').props.color, '#FFFFFF');
});

test('class artwork replaces the gradient only while the subject may use it', () => {
  const subject = { id: 'bio', picture: 'jellyfish', color: '#00872D' };
  const schedule = { subjects: [subject] };
  const artwork = getClassArtwork(subject, true);
  assert.ok(artwork, 'jellyfish is an Orbit picture');
  assert.equal(mark({ subject, schedule }, true).props.fallbackColor, artwork.colors[0]);
  assert.equal(mark({ subject, schedule }, false).props.fallbackColor, 'rgb(0, 135, 45)');
});
