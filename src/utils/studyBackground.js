export const STUDY_BACKGROUND_SCREENS = ['schedule', 'tasks', 'assistant', 'settings'];
export const STUDY_BACKGROUND_SLOTS = ['all', ...STUDY_BACKGROUND_SCREENS];
export const STUDY_BACKGROUND_SOURCES = ['shared', 'own', 'none'];
export const STUDY_BACKGROUND_OPACITY = { min: 0.05, max: 1 };
export const STUDY_BACKGROUND_SATURATION = { min: 0, max: 2 };

// Photo visibility used to be one of three presets.
const legacyOpacity = { low: 0.08, medium: 0.14, high: 0.26 };

const clamp = (value, { min, max }, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};

export function sharedStudyBackgroundLook(appearance) {
  const style = appearance?.backgroundStyle;
  return {
    opacity: clamp(style?.opacity, STUDY_BACKGROUND_OPACITY, legacyOpacity[appearance?.photoLevel] ?? legacyOpacity.medium),
    saturation: clamp(style?.saturation, STUDY_BACKGROUND_SATURATION, 1),
  };
}

export function screenStudyBackground(appearance, screen) {
  const own = appearance?.screenBackgrounds?.[screen];
  if (!own || !STUDY_BACKGROUND_SCREENS.includes(screen)) return null;
  const shared = sharedStudyBackgroundLook(appearance);
  return {
    source: STUDY_BACKGROUND_SOURCES.includes(own.source) ? own.source : 'shared',
    background: own.background ?? null,
    opacity: clamp(own.opacity, STUDY_BACKGROUND_OPACITY, shared.opacity),
    saturation: clamp(own.saturation, STUDY_BACKGROUND_SATURATION, shared.saturation),
  };
}

// A device photo takes precedence over the theme. The landscape is also the fallback
// when a synced photo setting has no matching file on this device.
export function resolveStudyBackground(appearance, screen, landscape) {
  const own = screenStudyBackground(appearance, screen);
  if (own?.source === 'none') return null;
  const separate = own?.source === 'own';
  const photo = separate ? own.background : appearance?.background;
  if (!photo && !landscape) return null;
  const { opacity, saturation } = own ?? sharedStudyBackgroundLook(appearance);
  return {
    ...(photo && { slot: separate ? screen : 'all' }),
    ...(landscape && { landscape }),
    opacity, saturation,
  };
}
