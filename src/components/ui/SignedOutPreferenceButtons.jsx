import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Moon, Sun } from 'phosphor-react-native';
import { WEBSITE_ACCENT_DARK } from './PlanItWordmark';
import IconButton from './IconButton';
import TabSwitcher from './TabSwitcher';
import { useScheduleActions, useScheduleData } from '../../context/ScheduleProvider';
import useAppTheme from '../../hooks/useAppTheme';
import { SUPPORTED_LANGUAGES, t } from '../../utils/i18n';

export function LanguageSwitcher({ lang, onChange, themeColors }) {
  return (
    <TabSwitcher
      tabs={SUPPORTED_LANGUAGES.map(({ code, label }) => ({
        id: code,
        label: code === 'uk' ? 'UA' : code.toUpperCase(),
        accessibilityLabel: code === lang ? label : t('share.switch_language', lang, { language: label }),
      }))}
      activeTab={lang}
      onTabPress={onChange}
      themeColors={themeColors}
      activeTabBackgroundColor={themeColors.accentColorLight}
      activeTextColor={themeColors.accentTextColor}
      containerBorderColor={themeColors.borderColor}
      size="toolbar"
      borderRadius={22}
      style={styles.languagePill}
    />
  );
}

export default function SignedOutPreferenceButtons({ style }) {
  const { lang, user, guest } = useScheduleData();
  const { setSignedOutPreferences } = useScheduleActions();
  const { colors, colorScheme } = useAppTheme();
  if (user || guest) return null;

  const isDark = colorScheme === 'dark';
  return (
    <View style={[styles.row, style]}>
      <LanguageSwitcher lang={lang} onChange={(language) => setSignedOutPreferences({ language })} themeColors={colors} />
      <IconButton
        icon={isDark ? Moon : Sun}
        iconWeight="duotone"
        iconColor={isDark ? WEBSITE_ACCENT_DARK : '#F59E0B'}
        variant="glass"
        themeColors={colors}
        accessibilityLabel={t(isDark ? 'share.switch_to_light' : 'share.switch_to_dark', lang)}
        onPress={() => setSignedOutPreferences({ theme: [isDark ? 'light' : 'dark', 'blue'] })}
        style={Platform.OS !== 'ios' && [styles.solidButton, { backgroundColor: colors.backgroundColor2, borderColor: colors.borderColor }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  solidButton: { borderWidth: 1, borderRadius: 22 },
  languagePill: { width: 98 },
});
