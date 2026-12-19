import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { OrbitWordmark } from '../../../../../components/ui/BrandIcons';
import { useAccountAccess } from '../../../AccountAccessContext';
import { getLocale, t } from '../../../../../utils/i18n';

export default function PremiumBadge({ lang, themeColors }) {
  const { account, offlineUntil } = useAccountAccess();
  const until = account?.premiumUntil;
  if (offlineUntil > Date.now()) return <Text style={[styles.term, { color: themeColors.textColor2 }]}>
    {t('premium.offline_until', lang, { time: new Date(offlineUntil).toLocaleString(getLocale(lang)) })}
  </Text>;
  if (until !== 'lifetime' && !(Number.isSafeInteger(until) && until > Date.now())) return null;
  const term = until === 'lifetime'
    ? t('settings.account_settings.premium_lifetime', lang)
    : t('settings.account_settings.premium_until', lang, {
      time: new Date(until).toLocaleString(getLocale(lang), { dateStyle: 'medium', timeStyle: 'short' }),
    });
  return <View accessibilityLiveRegion="polite" style={styles.container}>
    <View accessible accessibilityLabel={t('settings.account_settings.premium', lang)} style={styles.badge}>
      <OrbitWordmark width={68} />
    </View>
    <Text style={[styles.term, { color: themeColors.textColor2 }]}>{term}</Text>
  </View>;
}

const styles = StyleSheet.create({
  container: { alignItems: 'center', gap: 6, marginTop: 14 },
  badge: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 20, backgroundColor: '#10142F' },
  term: { fontSize: 13, lineHeight: 18, textAlign: 'center' },
});
