import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ShareNetwork } from 'phosphor-react-native';
import { t } from '../../utils/i18n';

export function PublishedScheduleMark({ themeColors }) {
  return <View pointerEvents="none" style={[styles.mark, { backgroundColor: themeColors.accentColor }]}>
    <ShareNetwork size={11} weight="bold" color={themeColors.textOnAccent} />
  </View>;
}

export default function LiveScheduleBadge({ lang, themeColors, published = false }) {
  return <View style={[styles.badge, { backgroundColor: themeColors.accentSoft }]}>
    {published ? <ShareNetwork size={13} weight="bold" color={themeColors.accentTextColor} />
      : <View style={[styles.dot, { backgroundColor: themeColors.accentTextColor }]} />}
    <Text numberOfLines={1} style={[styles.label, { color: themeColors.accentTextColor }]}>
      {t(published ? 'share.sharing_live' : 'share.live_tab', lang)}
    </Text>
  </View>;
}

const styles = StyleSheet.create({
  mark: { position: 'absolute', left: 26, bottom: 2, width: 16, height: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 3 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  label: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
});
