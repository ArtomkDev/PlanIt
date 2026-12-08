import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Moon, Sun } from 'phosphor-react-native';
import { WEBSITE_ACCENT_DARK } from './PlanItWordmark';
import { useScheduleActions, useScheduleData } from '../../context/ScheduleProvider';
import useAppTheme from '../../hooks/useAppTheme';
import { SUPPORTED_LANGUAGES, t } from '../../utils/i18n';

export const getLanguageBadgeCode = (code) => (code === 'uk' ? 'UA' : code.toUpperCase());

// Same controls as the planitflow.com header: the language pill highlights the active language and switches on tap;
// the theme button shows the current theme. Sessions change these in settings instead.
export default function SignedOutPreferenceButtons({ style }) {
  const { lang, user, guest } = useScheduleData();
  const { setSignedOutPreferences } = useScheduleActions();
  const { colors, colorScheme } = useAppTheme();
  if (user || guest) return null;

  const isDark = colorScheme === 'dark';
  const languageIndex = SUPPORTED_LANGUAGES.findIndex(item => item.code === lang);
  const nextLanguage = SUPPORTED_LANGUAGES[(languageIndex + 1) % SUPPORTED_LANGUAGES.length];
  const surfaceStyle = { backgroundColor: colors.backgroundColor2, borderColor: colors.borderColor };

  return (
    <View style={[styles.row, style]}>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={t('share.switch_language', lang, { language: nextLanguage.label })}
        onPress={() => setSignedOutPreferences({ language: nextLanguage.code })}
        style={[styles.languagePill, surfaceStyle]}
      >
        {SUPPORTED_LANGUAGES.map((item) => {
          const active = item.code === lang;
          return (
            <View
              key={item.code}
              style={[
                styles.languageSegment,
                active && { backgroundColor: colors.accentColorLight },
              ]}
            >
              <Text
                style={[
                  styles.languageText,
                  { color: active ? colors.accentTextColor : colors.textColor2 },
                ]}
              >
                {getLanguageBadgeCode(item.code)}
              </Text>
            </View>
          );
        })}
      </TouchableOpacity>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={t(isDark ? 'share.switch_to_light' : 'share.switch_to_dark', lang)}
        onPress={() => setSignedOutPreferences({ theme: [isDark ? 'light' : 'dark', 'blue'] })} style={[styles.button, surfaceStyle]}>
        <View aria-hidden>
          {isDark ? <Moon size={20} weight="duotone" color={WEBSITE_ACCENT_DARK} />
            : <Sun size={20} weight="duotone" color="#F59E0B" />}
        </View>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  button: { width: 44, height: 44, borderWidth: 1, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  languagePill: {
    height: 44,
    padding: 3,
    borderWidth: 1,
    borderRadius: 22,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  languageSegment: {
    height: 36,
    minWidth: 34,
    paddingHorizontal: 8,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  languageText: { fontSize: 12, fontWeight: '800', letterSpacing: 0.4 },
});
