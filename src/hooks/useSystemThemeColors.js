// src/hooks/useSystemThemeColors.js
import { useMemo } from 'react';
import { useColorScheme } from 'react-native';
import themes from '../config/themes';

export default function useSystemThemeColors(defaultAccent = 'blue') {
  const scheme = useColorScheme();
  const mode = scheme === 'dark' ? 'dark' : 'light';
  const colors = themes.getColors(mode, defaultAccent);

  return useMemo(() => ({ colors, isDark: mode === 'dark', mode }), [colors, mode]);
}