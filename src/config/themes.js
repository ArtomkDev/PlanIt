import tinycolor from 'tinycolor2';

export const getTextOnAccent = (accentColor) => {
  return tinycolor.mostReadable(accentColor, ['#FFFFFF', '#111827'], { includeFallbackColors: true }).toHexString();
};

// The closest shade of a color that keeps 4.5:1 (or the given) text contrast on every given background.
export const getReadableTextColor = (accentColor, backgrounds, textColor, minimum = 4.5) => {
  const readable = color => backgrounds.every(background => tinycolor.readability(color, background) >= minimum);
  if (readable(accentColor)) return accentColor;
  const adjust = tinycolor(textColor).isLight() ? 'lighten' : 'darken';
  let lower = 0;
  let upper = 100;
  for (let step = 0; step < 8; step += 1) {
    const amount = (lower + upper) / 2;
    if (readable(tinycolor(accentColor)[adjust](amount).toHexString())) upper = amount;
    else lower = amount;
  }
  return tinycolor(accentColor)[adjust](upper).toHexString();
};

const getAccentTextColor = (accentColor, theme) => getReadableTextColor(accentColor,
  [theme.backgroundColor, theme.backgroundColor2, theme.backgroundColor3, theme.backgroundColor4], theme.textColor);

const MAX_COLOR_CACHE_SIZE = 128;
const resolvedColorsCache = new Map();

function customTheme(mode, accent, tint) {
  const base = themes[mode];
  if (!base?.backgroundColor || ![accent, tint].every(color => /^#[a-f0-9]{6}$/i.test(color))) return null;
  const surface = {};
  for (const [key, color] of Object.entries(base)) {
    if (key.startsWith('backgroundColor') || key === 'borderColor') {
      const amount = key === 'backgroundColor' ? 12 : key === 'borderColor' ? 20 : 5;
      surface[key] = tinycolor.mix(color, tint, amount).toHexString();
    }
  }
  const backgrounds = [surface.backgroundColor, surface.backgroundColor2, surface.backgroundColor3];
  surface.textColor2 = getReadableTextColor(base.textColor2, backgrounds, base.textColor);
  surface.dangerColor = getReadableTextColor(base.dangerColor, backgrounds, base.textColor);
  return { mode, accent, surface };
}

function orbitTheme(mode, accent, { button = accent, radius, buttonRadius = radius, ...surface }) {
  return {
    mode, accent,
    surface: {
      ...surface, backgroundColorTabNavigator: surface.backgroundColor2, textColorScheduleCard: surface.textColor,
      buttonColor: button, textOnButton: getTextOnAccent(button), radius, buttonRadius,
    },
  };
}

export const orbitThemes = {
  sakura: orbitTheme('light', '#9E1754', {
    backgroundColor: '#FCEBF2', backgroundColor2: '#FFFAFC', backgroundColor3: '#F6DDE9',
    backgroundColor4: '#FFF3F7', borderColor: '#E8C5D7',
    textColor: '#341C36', textColor2: '#644363', textColor3: '#704C67', dangerColor: '#A01231',
    button: '#713A83', radius: 20, buttonRadius: 999,
  }),
  linen: orbitTheme('light', '#893A19', {
    backgroundColor: '#F6EDDD', backgroundColor2: '#FFFCF5', backgroundColor3: '#EFDFC8',
    backgroundColor4: '#FCF5E9', borderColor: '#DAC7AA',
    textColor: '#30251D', textColor2: '#57483D', textColor3: '#69523E', dangerColor: '#9C1A1C',
    radius: 12,
  }),
  lagoon: orbitTheme('light', '#00558E', {
    backgroundColor: '#E2F5F6', backgroundColor2: '#FAFFFF', backgroundColor3: '#CDE9F1',
    backgroundColor4: '#F0FBFC', borderColor: '#B5D8DE',
    textColor: '#0C2B42', textColor2: '#254F64', textColor3: '#395E71', dangerColor: '#A01030',
    button: '#006E67', radius: 20, buttonRadius: 12,
  }),
  pine: orbitTheme('dark', '#83E6AD', {
    backgroundColor: '#091B1A', backgroundColor2: '#132D2A', backgroundColor3: '#203F38',
    backgroundColor4: '#0D2321', borderColor: '#305247',
    textColor: '#F1FBEE', textColor2: '#C3DCD0', textColor3: '#9ABDB1', dangerColor: '#FF999B',
    button: '#D5E99D', radius: 12, buttonRadius: 999,
  }),
  dusk: orbitTheme('dark', '#FFB579', {
    backgroundColor: '#221421', backgroundColor2: '#382133', backgroundColor3: '#4D3043',
    backgroundColor4: '#2D1A2A', borderColor: '#604055',
    textColor: '#FFF4E8', textColor2: '#EED1CE', textColor3: '#CEACB5', dangerColor: '#FF9DAE',
    button: '#FF94A2', radius: 20, buttonRadius: 999,
  }),
  midnight: orbitTheme('dark', '#B2ABFF', {
    backgroundColor: '#0A0F23', backgroundColor2: '#161D39', backgroundColor3: '#273159',
    backgroundColor4: '#101630', borderColor: '#343F65',
    textColor: '#F4F6FF', textColor2: '#CAD2F4', textColor3: '#A6B2D7', dangerColor: '#FF929F',
    button: '#84D8FD', radius: 12,
  }),
};

export const winterThemes = {
  frost: orbitTheme('light', '#22569C', {
    backgroundColor: '#EAF4FF', backgroundColor2: '#FAFDFF', backgroundColor3: '#D6E7FA',
    backgroundColor4: '#F2F9FF', borderColor: '#BACFEA',
    textColor: '#172C4A', textColor2: '#384E71', textColor3: '#43577C', dangerColor: '#A21940',
    button: '#4159A5', radius: 20, buttonRadius: 999,
  }),
  aurora: orbitTheme('dark', '#70E7D4', {
    backgroundColor: '#0D152D', backgroundColor2: '#162240', backgroundColor3: '#26365A',
    backgroundColor4: '#101D37', borderColor: '#354E72',
    textColor: '#EDF9FF', textColor2: '#C0D9EC', textColor3: '#A1BADC', dangerColor: '#FF9DAC',
    button: '#BCA6FF', radius: 12, buttonRadius: 20,
  }),
  festive: orbitTheme('dark', '#FFD18B', {
    backgroundColor: '#28111E', backgroundColor2: '#3B1B2C', backgroundColor3: '#52293B',
    backgroundColor4: '#311425', borderColor: '#6B3646',
    textColor: '#FFF7E9', textColor2: '#F0D4C6', textColor3: '#D2ADB5', dangerColor: '#FF9CA7',
    button: '#FF97A0', radius: 20, buttonRadius: 12,
  }),
};

export const premiumThemes = { ...orbitThemes, ...winterThemes };

const isHex = value => typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value);
const isLegacyPalette = value => typeof value === 'string' && /^#[a-f0-9]{6}#[a-f0-9]{6}$/i.test(value);
export const themeRadii = [4, 12, 20];
// A pill button keeps its round ends at any height.
export const buttonRadii = [...themeRadii, 999];
export const themeBorders = { soft: 8, standard: 17, strong: 32 };

// Text, outlines and button corners are optional, so palettes saved before them stay valid.
export function isCustomPalette(value) {
  return !!value && [value.accent, value.background, value.surface, value.button].every(isHex)
    && themeRadii.includes(value.radius)
    && (value.landscape === undefined || (typeof value.landscape === 'string' && Object.hasOwn(premiumThemes, value.landscape)))
    && (value.text === undefined || isHex(value.text))
    && (value.borders === undefined || Object.hasOwn(themeBorders, value.borders))
    && (value.buttonRadius === undefined || buttonRadii.includes(value.buttonRadius));
}

// The editable Orbit palette behind any saved accent, so customizing starts from the colors on screen.
export function themePalette(mode, accent) {
  if (isCustomPalette(accent)) return accent;
  const colors = themes.getColors(mode, accent);
  return {
    background: colors.backgroundColor, surface: colors.backgroundColor2, accent: colors.accentColor,
    button: colors.buttonColor ?? colors.accentColor, radius: colors.radius ?? themeRadii[1],
    ...(colors.landscape && { landscape: colors.landscape, text: colors.textColor, buttonRadius: colors.buttonRadius }),
  };
}

export function isPremiumAccent(value) {
  return isCustomPalette(value) || isLegacyPalette(value)
    || (typeof value === 'string' && Object.hasOwn(premiumThemes, value));
}

export function isStandardTheme(value) {
  return Array.isArray(value) && ['system', 'light', 'dark', 'oled'].includes(value[0])
    && typeof value[1] === 'string' && (Object.hasOwn(themes.accentColors, value[1]) || isHex(value[1]));
}

export function resolveSessionTheme(account, device, accountLoaded, fallback) {
  if (accountLoaded && Array.isArray(account) && ['light', 'dark', 'oled'].includes(account[0])
    && isPremiumAccent(account[1])) return account;
  if (isStandardTheme(device)) return device;
  return isStandardTheme(account) ? account : fallback;
}

function studioSurface(mode, palette) {
  const base = themes[mode];
  const origin = premiumThemes[palette.landscape];
  const keepsBackground = origin?.mode === mode && palette.background.toUpperCase() === origin.surface.backgroundColor;
  const controls = {
    ...(keepsBackground && { landscape: palette.landscape }),
    buttonColor: palette.button, textOnButton: getTextOnAccent(palette.button), radius: palette.radius,
    buttonRadius: palette.buttonRadius ?? palette.radius,
  };
  // Saving a copy or editing just the controls keeps the preset's hand-picked shades.
  if (keepsBackground && palette.surface.toUpperCase() === origin.surface.backgroundColor2
    && palette.text?.toUpperCase() === origin.surface.textColor) {
    const borderColor = palette.borders && palette.borders !== 'standard'
      ? tinycolor.mix(palette.surface, palette.text, themeBorders[palette.borders]).toHexString()
      : origin.surface.borderColor;
    return { ...origin.surface, ...controls, borderColor };
  }
  // Keep the chosen hue on both surfaces while preserving the mode's text contrast.
  const readableSurface = color => {
    const target = tinycolor(base.textColor).isLight() ? '#000000' : '#FFFFFF';
    for (let amount = 0; amount < 100; amount += 2) {
      const mixed = tinycolor.mix(color, target, amount).toHexString();
      if (tinycolor.readability(base.textColor, mixed) >= 7) return mixed;
    }
    return target;
  };
  const background = readableSurface(palette.background);
  const surface = readableSurface(palette.surface);
  const raised = tinycolor.mix(surface, base.textColor, 8).toHexString();
  const muted = tinycolor.mix(background, surface, 50).toHexString();
  const backgrounds = [background, surface, raised, muted];
  const readable = color => getReadableTextColor(color, backgrounds, base.textColor);
  // A chosen text color moves only as far as body text needs to stay easy to read.
  const text = palette.text ? getReadableTextColor(palette.text, backgrounds, base.textColor, 7) : base.textColor;
  const secondary = amount => (palette.text ? tinycolor.mix(text, background, amount).toHexString() : null);
  return {
    ...controls,
    backgroundColor: background, backgroundColor2: surface, backgroundColor3: raised, backgroundColor4: muted,
    backgroundColorTabNavigator: surface,
    borderColor: tinycolor.mix(surface, text, themeBorders[palette.borders ?? 'standard']).toHexString(),
    textColor: text, textColorScheduleCard: palette.text ? text : base.textColorScheduleCard,
    textColor2: readable(secondary(30) ?? base.textColor2), textColor3: readable(secondary(42) ?? base.textColor3),
    dangerColor: readable(base.dangerColor),
  };
}

const themes = {
  light: {
    backgroundColor: '#F2F4F7',
    backgroundColor2: '#FFFFFF',
    backgroundColor3: '#E2E8F0',
    backgroundColor4: '#F8FAFC',
    backgroundColorTabNavigator: '#FFFFFF',
    
    textColor: '#1A202C',
    textColor2: '#58677D',
    textColor3: '#646B77',
    textColorScheduleCard: '#1A202C',
    
    borderColor: '#E2E8F0',
    // Darker than the fill red: #DC2626 is under 4.5:1 on the light background and on dangerSoft.
    dangerColor: '#B91C1C',
  },
  
  dark: {
    backgroundColor: '#121214',
    backgroundColor2: '#1E1E22',
    backgroundColor3: '#2D2D33',
    backgroundColor4: '#18181B',
    backgroundColorTabNavigator: '#1E1E22',
    
    textColor: '#FFFFFF',
    textColor2: '#A1A1AA',
    textColor3: '#8A8A94',
    textColorScheduleCard: '#FFFFFF',
    
    borderColor: '#2D2D33',
    dangerColor: '#F87171',
  },
  
  oled: {
    backgroundColor: '#000000',
    backgroundColor2: '#121212',
    backgroundColor3: '#1C1C1E',
    backgroundColor4: '#000000',
    backgroundColorTabNavigator: '#000000',
    
    textColor: '#FFFFFF',
    textColor2: '#B0B0B0',
    textColor3: '#8E8E93',
    textColorScheduleCard: '#E0E0E0',
    
    borderColor: '#333333',
    dangerColor: '#F87171',
  },
  
  accentColors: {
    red: '#EF4444',
    orange: '#F97316',
    amber: '#F59E0B',
    yellow: '#EAB308',

    lime: '#84CC16',
    green: '#10B981',
    emerald: '#059669',
    teal: '#14B8A6',

    cyan: '#06B6D4',
    sky: '#0EA5E9',
    blue: '#3B82F6',
    indigo: '#6366F1',

    violet: '#8B5CF6',
    purple: '#A855F7',
    fuchsia: '#D946EF',
    pink: '#EC4899',

    pastelPink: '#FBCFE8',
    pastelYellow: '#FDE68A',
    pastelGreen: '#A7F3D0',
    pastelBlue: '#BFDBFE',

    deepRed: '#991B1B',
    deepBlue: '#1E3A8A',
    deepPurple: '#5B21B6',
    grey: '#71717A',
  },

  getColors(mode = "light", accent = "blue") {
    const resolvedMode = Object.prototype.hasOwnProperty.call(this, mode) && this[mode]?.backgroundColor
      ? mode
      : 'light';
    const studio = isCustomPalette(accent);
    const custom = isLegacyPalette(accent);
    const named = typeof accent === 'string' && Object.hasOwn(premiumThemes, accent) ? premiumThemes[accent] : null;
    const accentColor = studio ? accent.accent : custom ? accent.slice(0, 7) : named?.accent ||
      (typeof accent === 'string' && Object.hasOwn(this.accentColors, accent) ? this.accentColors[accent]
        : isHex(accent) ? accent : this.accentColors.blue);
    const key = studio ? [accent.accent, accent.background, accent.surface, accent.button, accent.radius,
      accent.text, accent.borders, accent.buttonRadius, accent.landscape].join(':')
      : custom || named ? accent : accentColor;
    const cacheKey = resolvedMode + ':' + key;
    const cached = resolvedColorsCache.get(cacheKey);
    if (cached) return cached;

    const palette = custom ? customTheme(resolvedMode, accentColor, accent.slice(7)) : named;
    const baseTheme = studio ? { ...this[resolvedMode], ...studioSurface(resolvedMode, accent) }
      : palette?.mode === resolvedMode
      ? { ...this[resolvedMode], ...palette.surface } : this[resolvedMode];
    const textOnAccent = getTextOnAccent(accentColor);
    const result = Object.freeze({
      ...baseTheme,
      ...(named?.mode === resolvedMode && { landscape: accent }),
      accentColor,
      accentTextColor: getAccentTextColor(accentColor, baseTheme),
      textOnAccent,
      accentColorLight: accentColor + '20',
      accentSoft: accentColor + '1F',
      accentSubtle: accentColor + '0F',
      dangerSoft: baseTheme.dangerColor + '1F',
      dangerFill: '#DC2626',
      onDanger: '#FFFFFF',
      hoverColor: baseTheme.textColor + '0F',
      pressedColor: baseTheme.textColor + '1A',
      scrimColor: 'rgba(0,0,0,0.5)',
    });

    if (resolvedColorsCache.size >= MAX_COLOR_CACHE_SIZE) {
      resolvedColorsCache.delete(resolvedColorsCache.keys().next().value);
    }
    resolvedColorsCache.set(cacheKey, result);
    return result;
  },
};

export default themes;
