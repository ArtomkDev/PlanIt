const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const tinycolor = require('tinycolor2');
const themes = require('../src/config/themes.js').default;
const { SURFACE } = require('../src/config/uiTokens.js');
const { cssTransition, motionDuration } = require('../src/config/motion.js');

const MODES = ['light', 'dark', 'oled'];
const ACCENTS = ['blue', 'red', 'pastelYellow', 'deepPurple', '#C00060'];
const SEMANTIC_KEYS = [
  'dangerColor', 'dangerFill', 'onDanger', 'dangerSoft', 'hoverColor', 'pressedColor', 'accentSoft', 'accentSubtle', 'scrimColor',
];

const sameColorWithAlpha = (actual, base, alpha, label) => {
  const color = tinycolor(actual);
  assert.equal(color.toHex(), tinycolor(base).toHex(), `${label}: keeps the base color`);
  assert.ok(Math.abs(color.getAlpha() - alpha) < 0.01, `${label}: alpha ${color.getAlpha()} instead of ${alpha}`);
};

test('every theme mode and accent provides the semantic colors', () => {
  for (const mode of MODES) {
    for (const accent of ACCENTS) {
      const colors = themes.getColors(mode, accent);
      const label = `${mode}/${accent}`;
      for (const key of SEMANTIC_KEYS) assert.ok(tinycolor(colors[key]).isValid(), `${label}: ${key}`);
      assert.equal(colors.accentColorLight, colors.accentColor + '20', `${label}: accentColorLight is unchanged`);
      sameColorWithAlpha(colors.accentSoft, colors.accentColor, 0.12, `${label} accentSoft`);
      sameColorWithAlpha(colors.accentSubtle, colors.accentColor, 0.06, `${label} accentSubtle`);
      sameColorWithAlpha(colors.dangerSoft, colors.dangerColor, 0.12, `${label} dangerSoft`);
      sameColorWithAlpha(colors.hoverColor, colors.textColor, 0.06, `${label} hoverColor`);
      sameColorWithAlpha(colors.pressedColor, colors.textColor, 0.1, `${label} pressedColor`);
      sameColorWithAlpha(colors.scrimColor, '#000000', SURFACE.scrimOpacity, `${label} scrimColor`);
    }
  }
});

test('danger colors stay readable in every mode', () => {
  for (const mode of MODES) {
    const colors = themes.getColors(mode);
    const softAlpha = tinycolor(colors.dangerSoft).getAlpha() * 100;
    for (const background of [colors.backgroundColor, colors.backgroundColor2]) {
      assert.ok(tinycolor.readability(colors.dangerColor, background) >= 4.5, `${mode}: danger text on ${background}`);
      const softBackground = tinycolor.mix(background, colors.dangerColor, softAlpha);
      assert.ok(tinycolor.readability(colors.dangerColor, softBackground) >= 4.5, `${mode}: danger text on dangerSoft over ${background}`);
    }
    assert.ok(tinycolor.readability(colors.onDanger, colors.dangerFill) >= 4.5, `${mode}: label on the danger fill`);
  }
});

test('motion helpers build CSS transitions and honour reduced motion', () => {
  assert.equal(cssTransition('opacity'), 'opacity 120ms cubic-bezier(0.2, 0, 0, 1)');
  assert.equal(
    cssTransition(['opacity', 'transform'], 'base', 'enter'),
    'opacity 180ms cubic-bezier(0, 0, 0, 1), transform 180ms cubic-bezier(0, 0, 0, 1)',
  );
  assert.equal(cssTransition('width', 160, 'exit'), 'width 160ms cubic-bezier(0.3, 0, 1, 1)');
  assert.equal(motionDuration(240, false), 240);
  assert.equal(motionDuration(240, true), 0);
});

// Red literals still hard-coded outside themes.js. Counts may only go down; new files or higher counts must use
// themeColors.dangerColor / dangerFill instead.
const HARDCODED_RED_ALLOWANCE = {
  'src/auth/passwordPolicy.js': 1,
  'src/components/ui/AppDialog.jsx': 1,
  'src/components/ui/ContextMenu.jsx': 1,
  'src/components/ui/MorphingLoader.jsx': 2,
  'src/pages/Schedule/components/LessonViewer.jsx': 2,
  'src/utils/contactData.js': 1,
};

test('no new hard-coded reds appear outside themes.js', () => {
  const root = path.resolve(__dirname, '..');
  const red = /#(?:FF3B30|DC2626|EF4444|FF4444|FF453A|E5484D|FF6B6B|B91C1C)(?:[0-9a-f]{2})?\b/gi;
  for (const entry of fs.readdirSync(path.join(root, 'src'), { recursive: true })) {
    const file = path.posix.join('src', entry.split(path.sep).join('/'));
    if (!/\.jsx?$/.test(file) || file === 'src/config/themes.js') continue;
    const count = (fs.readFileSync(path.join(root, file), 'utf8').match(red) || []).length;
    assert.ok(count <= (HARDCODED_RED_ALLOWANCE[file] || 0), `${file}: ${count} hard-coded reds; use the theme's danger colors`);
  }
});

test('themes.getColors caches frozen palettes by mode and accent and guards invalid modes', () => {
  const first = themes.getColors('light', 'blue');
  const second = themes.getColors('light', '#3B82F6');
  assert.strictEqual(first, second);
  assert.equal(Object.isFrozen(first), true);
  assert.strictEqual(themes.getColors('toString', 'blue'), first);
  assert.strictEqual(themes.getColors('accentColors', 'blue'), first);

  // Bounded eviction works cleanly across many distinct custom hex colors.
  for (let i = 0; i < 140; i += 1) {
    const hex = `#${i.toString(16).padStart(6, '0')}`;
    assert.equal(themes.getColors('dark', hex).accentColor, hex);
  }
});

test('custom Premium palettes keep text readable and separate tint from accent', () => {
  for (const mode of ['light', 'dark', 'oled']) {
    const palette = themes.getColors(mode, '#125A80#FEC202');
    assert.equal(palette.accentColor, '#125A80');
    assert.notEqual(palette.backgroundColor, themes.getColors(mode, '#125A80').backgroundColor);
    for (const color of ['accentTextColor', 'textColor', 'textColor2', 'dangerColor']) {
      for (const bg of ['backgroundColor', 'backgroundColor2', 'backgroundColor3']) {
        assert.ok(require('tinycolor2').readability(palette[color], palette[bg]) >= 4.5, mode + '/' + color + '/' + bg);
      }
    }
  }
});

test('studio themes keep independent button colors, corners and readable text on user-picked surfaces', () => {
  const { isCustomPalette, resolveSessionTheme } = require('../src/config/themes.js');
  const custom = { accent: '#333333', button: '#ffe54f', background: '#000000', surface: '#ffffff', radius: 20 };
  assert.equal(isCustomPalette({ ...custom, radius: 10000 }), false);
  assert.equal(isCustomPalette({ ...custom, background: 'red' }), false);
  const standard = ['light', 'blue'];
  for (const mode of MODES) {
    const chosen = [mode, custom];
    assert.equal(resolveSessionTheme(chosen, standard, true, null), chosen);
    assert.equal(resolveSessionTheme(chosen, ['dark', 'pine'], false, standard), standard);
    const colors = themes.getColors(...chosen);
    assert.equal(colors.buttonColor, custom.button);
    assert.equal(colors.radius, 20);
    assert.ok(tinycolor.readability(colors.textOnButton, colors.buttonColor) >= 4.5);
    for (const color of ['accentTextColor', 'textColor', 'textColor2', 'textColor3', 'dangerColor']) {
      for (const bg of ['backgroundColor', 'backgroundColor2', 'backgroundColor3', 'backgroundColor4']) {
        assert.ok(tinycolor.readability(colors[color], colors[bg]) >= 4.5, mode + '/' + color + '/' + bg);
      }
    }
  }
});
