const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');

const compiled = new Map();
function load(relative) {
  const filename = path.resolve(__dirname, '..', relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (!name.startsWith('.')) return original(name);
    const target = path.resolve(path.dirname(filename), name);
    const resolved = [target, target + '.js'].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
    return load(path.relative(path.resolve(__dirname, '..'), resolved));
  };
  if (!compiled.has(filename)) {
    compiled.set(filename, babel.transformFileSync(filename, {
      configFile: false, babelrc: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
    }).code);
  }
  mod._compile(compiled.get(filename), filename);
  return mod.exports;
}

const {
  createTooltipController, getSidebarTransition, getTooltipTransition, shouldAnimateToggle,
} = load('src/navigation/sidebarMotion.js');

function createClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  return {
    setTimer(callback, delay) {
      const id = nextId++;
      timers.set(id, { callback, at: now + delay });
      return id;
    },
    clearTimer(id) { timers.delete(id); },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        now = due[1].at;
        timers.delete(due[0]);
        due[1].callback();
      }
      now = end;
    },
    pending: () => timers.size,
  };
}

function createTooltips() {
  const clock = createClock();
  const shown = [];
  const controller = createTooltipController({
    onChange: id => shown.push(id), setTimer: clock.setTimer, clearTimer: clock.clearTimer,
  });
  return { clock, controller, shown, active: () => shown[shown.length - 1] ?? null };
}

test('the sidebar grows over 240 ms and its labels fade in after 80 ms', () => {
  const { width, labels, holdLayout } = getSidebarTransition(true, true);
  assert.deepEqual(width, { to: 1, delay: 0, duration: 240, curve: 'standard' });
  assert.deepEqual(labels, { to: 1, delay: 80, duration: 120, curve: 'enter' });
  assert.equal(holdLayout, 0);
});

test('collapsing fades the labels out in 80 ms, then shrinks the width over 240 ms', () => {
  const { width, labels, holdLayout } = getSidebarTransition(false, true);
  assert.deepEqual(labels, { to: 0, delay: 0, duration: 80, curve: 'exit' });
  assert.deepEqual(width, { to: 0, delay: 80, duration: 240, curve: 'standard' });
  assert.ok(labels.delay + labels.duration <= width.delay, 'the labels are gone before the width moves');
  assert.equal(holdLayout, 80, 'the sidebar layout stays until the labels are gone');
});

test('a switch nobody asked for jumps straight to the new width', () => {
  for (const expanding of [true, false]) {
    const { width, labels, holdLayout } = getSidebarTransition(expanding, false);
    const to = expanding ? 1 : 0;
    assert.deepEqual([width.to, width.delay, width.duration], [to, 0, 0]);
    assert.deepEqual([labels.to, labels.delay, labels.duration], [to, 0, 0]);
    assert.equal(holdLayout, 0);
  }
});

test('only a switch that follows the click animates', () => {
  assert.equal(shouldAnimateToggle(0, 5000), false, 'no click was recorded');
  assert.equal(shouldAnimateToggle(1000, 1400), true);
  assert.equal(shouldAnimateToggle(1000, 2000), true);
  assert.equal(shouldAnimateToggle(1000, 2001), false, 'a late switch comes from a resize or a setting');
});

test('tooltips appear in 120 ms and leave in 80 ms', () => {
  assert.deepEqual(getTooltipTransition(true), { duration: 120, curve: 'enter' });
  assert.deepEqual(getTooltipTransition(false), { duration: 80, curve: 'exit' });
});

test('the first rail tooltip waits 400 ms and goes away with the pointer', () => {
  const { clock, controller, shown, active } = createTooltips();
  controller.hover('schedule');
  clock.advance(399);
  assert.deepEqual(shown, []);
  clock.advance(1);
  assert.equal(active(), 'schedule');
  controller.leave('schedule');
  assert.equal(active(), null);
});

test('leaving an item before the wait ends shows nothing', () => {
  const { clock, controller, shown } = createTooltips();
  controller.hover('schedule');
  clock.advance(300);
  controller.leave('schedule');
  clock.advance(1000);
  assert.deepEqual(shown, []);
  assert.equal(clock.pending(), 0);
});

test('after one tooltip the neighbours show at once until the pointer leaves the rail', () => {
  const { clock, controller, active } = createTooltips();
  controller.hover('schedule');
  clock.advance(400);
  controller.leave('schedule');
  controller.hover('tasks');
  assert.equal(active(), 'tasks', 'no wait on the second item');
  controller.leave('tasks');
  clock.advance(5000);
  controller.hover('settings');
  assert.equal(active(), 'settings', 'a pause between items does not cool the rail down');

  controller.leaveRail();
  assert.equal(active(), null);
  controller.hover('tasks');
  clock.advance(399);
  assert.equal(active(), null, 'the wait is back after the pointer left the rail');
  clock.advance(1);
  assert.equal(active(), 'tasks');
});

test('moving to the next item replaces the tooltip and the old item cannot hide the new one', () => {
  const { clock, controller, active } = createTooltips();
  controller.hover('schedule');
  clock.advance(400);
  controller.hover('tasks');
  assert.equal(active(), 'tasks');
  controller.leave('schedule');
  assert.equal(active(), 'tasks');
});

test('a pending tooltip is dropped when the rail unmounts', () => {
  const { clock, controller, shown } = createTooltips();
  controller.hover('schedule');
  controller.dispose();
  clock.advance(1000);
  assert.deepEqual(shown, []);
  assert.equal(clock.pending(), 0);
});
