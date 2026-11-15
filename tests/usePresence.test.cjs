const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;

function loadPresence(platform) {
  const animations = [];
  class AnimatedValue {
    constructor(value) { this.value = value; }
    setValue(value) { this.value = value; }
  }
  const mocks = {
    react: React,
    'react-native': {
      Platform: { OS: platform },
      Easing: { bezier: (...points) => points },
      Animated: {
        Value: AnimatedValue,
        timing: (value, config) => {
          const animation = { config, stopped: false };
          return {
            start(callback) {
              animation.finish = () => { value.setValue(config.toValue); callback({ finished: true }); };
              animations.push(animation);
            },
            stop() { animation.stopped = true; },
          };
        },
      },
    },
    '../config/motion': require('../src/config/motion.js'),
  };
  const filename = path.resolve(__dirname, '../src/hooks/usePresence.js');
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.require = name => {
    assert.ok(name in mocks, name);
    return mocks[name];
  };
  mod._compile(babel.transformFileSync(filename, {
    configFile: false, babelrc: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code, filename);
  return { ...mod.exports, animations };
}

const { getPresencePhase } = loadPresence('web');

test('presence phases: hidden, open, closing, and back to open when shown again mid-exit', () => {
  const cases = [
    ['hidden', 'show', 'open'], ['hidden', 'hide', 'hidden'], ['hidden', 'exited', 'hidden'],
    ['open', 'show', 'open'], ['open', 'hide', 'closing'], ['open', 'exited', 'open'],
    ['closing', 'show', 'open'], ['closing', 'hide', 'closing'], ['closing', 'exited', 'hidden'],
  ];
  for (const [phase, event, expected] of cases) assert.equal(getPresencePhase(phase, event), expected, `${phase} + ${event}`);
});

async function mount(t, { platform = 'web', reduceMotion = false, shown = false } = {}) {
  const { default: usePresence, animations } = loadPresence(platform);
  const state = {};
  function Probe(props) {
    Object.assign(state, usePresence(props.shown, { enterDuration: 240, exitDuration: 160, reduceMotion }));
    return null;
  }
  let tree;
  await act(async () => { tree = create(React.createElement(Probe, { shown })); });
  t.after(async () => act(async () => tree.unmount()));
  return { state, animations, set: next => act(async () => tree.update(React.createElement(Probe, { shown: next }))) };
}

test('an overlay stays mounted until its exit animation finishes', async t => {
  const overlay = await mount(t, { platform: 'android' });
  assert.equal(overlay.state.mounted, false);
  await overlay.set(true);
  assert.deepEqual([overlay.state.mounted, overlay.state.closing], [true, false]);
  const [enter] = overlay.animations.splice(0);
  assert.deepEqual(enter.config, { toValue: 1, duration: 240, easing: [0, 0, 0, 1], useNativeDriver: true });
  await act(async () => enter.finish());
  assert.equal(overlay.state.progress.value, 1);

  await overlay.set(false);
  assert.deepEqual([overlay.state.mounted, overlay.state.closing], [true, true]);
  const [exit] = overlay.animations.splice(0);
  assert.deepEqual(exit.config, { toValue: 0, duration: 160, easing: [0.3, 0, 1, 1], useNativeDriver: true });
  await act(async () => exit.finish());
  assert.deepEqual([overlay.state.mounted, overlay.state.closing, overlay.state.progress.value], [false, false, 0]);
});

test('showing again while closing stops the exit and keeps the overlay', async t => {
  const overlay = await mount(t, { shown: true });
  const [enter] = overlay.animations.splice(0);
  assert.equal(enter.config.useNativeDriver, false, 'the web animates without the native driver');
  await act(async () => enter.finish());
  await overlay.set(false);
  const [exit] = overlay.animations.splice(0);
  await overlay.set(true);
  assert.equal(exit.stopped, true);
  assert.deepEqual([overlay.state.mounted, overlay.state.closing], [true, false]);
  assert.equal(overlay.animations.length, 1, 'it enters again from where the exit stopped');
});

test('reduced motion shows and hides at once without an animation', async t => {
  const overlay = await mount(t, { reduceMotion: true });
  await overlay.set(true);
  assert.deepEqual([overlay.state.mounted, overlay.state.progress.value], [true, 1]);
  await overlay.set(false);
  assert.deepEqual([overlay.state.mounted, overlay.state.progress.value], [false, 0]);
  assert.equal(overlay.animations.length, 0);
});
