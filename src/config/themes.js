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

export const premiumThemes = {
  linen: {
    mode: 'light', accent: '#925222',
    surface: {
      backgroundColor: '#F6EFE3', backgroundColor2: '#FFFCF5', backgroundColor3: '#EEE1CB',
      backgroundColor4: '#F9F4EA', backgroundColorTabNavigator: '#FFFCF5', borderColor: '#E0CEB2',
      textColor: '#322411', textColor2: '#694E32', textColor3: '#765C40', textColorScheduleCard: '#322411',
    },
  },
  pine: {
    mode: 'dark', accent: '#7DE3B1',
    surface: {
      backgroundColor: '#0C1D1A', backgroundColor2: '#162D29', backgroundColor3: '#23443C',
      backgroundColor4: '#102622', backgroundColorTabNavigator: '#162D29', borderColor: '#33564F',
      textColor: '#EDFFF4', textColor2: '#BDD9D1', textColor3: '#9BBEB4', textColorScheduleCard: '#EDFFF4',
    },
  },
  sakura: {
    mode: 'light', accent: '#B73B69',
    surface: {
      backgroundColor: '#FBF1F4', backgroundColor2: '#FFFAFC', backgroundColor3: '#F2DFE7',
      backgroundColor4: '#FFF6F8', backgroundColorTabNavigator: '#FFFAFC', borderColor: '#EBD5DD',
      textColor: '#391E2B', textColor2: '#795466', textColor3: '#815C6D', textColorScheduleCard: '#391E2B',
    },
  },
  lagoon: {
    mode: 'light', accent: '#007D76',
    surface: {
      backgroundColor: '#E7F5F2', backgroundColor2: '#F9FFFE', backgroundColor3: '#CDE9E4',
      backgroundColor4: '#F2FBFA', backgroundColorTabNavigator: '#F9FFFE', borderColor: '#C1DFDB',
      textColor: '#123B3C', textColor2: '#395F64', textColor3: '#446A6C', textColorScheduleCard: '#123B3C',
    },
  },
  midnight: {
    mode: 'dark', accent: '#ADABFF',
    surface: {
      backgroundColor: '#101226', backgroundColor2: '#1B1F39', backgroundColor3: '#303659',
      backgroundColor4: '#161A32', backgroundColorTabNavigator: '#1B1F39', borderColor: '#383E60',
      textColor: '#F6F5FF', textColor2: '#C7C9EA', textColor3: '#ADB1D8', textColorScheduleCard: '#F6F5FF',
    },
  },
};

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

function studioSurface(base, palette) {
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
    backgroundColor: background, backgroundColor2: surface, backgroundColor3: raised, backgroundColor4: muted,
    backgroundColorTabNavigator: surface,
    borderColor: tinycolor.mix(surface, text, themeBorders[palette.borders ?? 'standard']).toHexString(),
    textColor: text, textColorScheduleCard: palette.text ? text : base.textColorScheduleCard,
    textColor2: readable(secondary(30) ?? base.textColor2), textColor3: readable(secondary(42) ?? base.textColor3),
    dangerColor: readable(base.dangerColor),
    buttonColor: palette.button, textOnButton: getTextOnAccent(palette.button), radius: palette.radius,
    buttonRadius: palette.buttonRadius ?? palette.radius,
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
      accent.text, accent.borders, accent.buttonRadius].join(':')
      : custom || named ? accent : accentColor;
    const cacheKey = resolvedMode + ':' + key;
    const cached = resolvedColorsCache.get(cacheKey);
    if (cached) return cached;

    const palette = custom ? customTheme(resolvedMode, accentColor, accent.slice(7)) : named;
    const baseTheme = studio ? { ...this[resolvedMode], ...studioSurface(this[resolvedMode], accent) }
      : palette?.mode === resolvedMode
      ? { ...this[resolvedMode], ...palette.surface } : this[resolvedMode];
    const textOnAccent = getTextOnAccent(accentColor);
    const result = Object.freeze({
      ...baseTheme,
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
