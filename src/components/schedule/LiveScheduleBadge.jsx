import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { t } from '../../utils/i18n';

export default function LiveScheduleBadge({ lang, themeColors }) {
  return <View style={[styles.badge, { backgroundColor: themeColors.accentSoft }]}>
    <View style={[styles.dot, { backgroundColor: themeColors.accentTextColor }]} />
    <Text numberOfLines={1} style={[styles.label, { color: themeColors.accentTextColor }]}>
      {t('share.live_tab', lang)}
    </Text>
  </View>;
}

const styles = StyleSheet.create({
  badge: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 3 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  label: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
});
