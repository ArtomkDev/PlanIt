import { useMemo } from 'react';
import { useColorScheme } from 'react-native';
import { useScheduleData, useScheduleTheme } from '../context/ScheduleProvider';
import themes from '../config/themes';

export default function useAppTheme() {
  const theme = typeof useScheduleTheme === 'function'
    ? useScheduleTheme().theme
    : useScheduleData()?.global?.theme;
  const systemScheme = useColorScheme();
  const [setting = systemScheme || 'light', accent = 'blue'] = theme || [];
  const mode = setting === 'system' ? systemScheme || 'light' : setting;
  const colors = themes.getColors(mode, accent);
  return useMemo(
    () => ({ mode, colors, colorScheme: mode === 'dark' || mode === 'oled' ? 'dark' : 'light' }),
    [mode, colors]
  );
}
