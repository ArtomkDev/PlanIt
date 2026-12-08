import tinycolor from 'tinycolor2';

export const getTextOnAccent = (accentColor) => {
  return tinycolor.mostReadable(accentColor, ['#FFFFFF', '#111827'], { includeFallbackColors: true }).toHexString();
};

// The closest shade of a color that keeps 4.5:1 text contrast on every given background.
export const getReadableTextColor = (accentColor, backgrounds, textColor) => {
  const readable = color => backgrounds.every(background => tinycolor.readability(color, background) >= 4.5);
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
    const baseTheme = this[resolvedMode];

    let accentColor = this.accentColors[accent];

    if (!accentColor) {
      accentColor = (typeof accent === 'string' && accent.startsWith('#'))
        ? accent
        : this.accentColors.blue;
    }

    const cacheKey = `${resolvedMode}:${accentColor}`;
    const cached = resolvedColorsCache.get(cacheKey);
    if (cached) return cached;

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
