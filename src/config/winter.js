export const winterMode = process.env.EXPO_PUBLIC_WINTER?.trim().toLowerCase() || 'auto';

export function isWinterSeason(date, mode = winterMode) {
  const month = date.getMonth();
  return mode === 'on' || (mode === 'auto' && (month === 11 || month <= 1));
}
