import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';

// A small copy made by the server, so a hidden photo can still be reviewed.
export function AvatarPreview({ uri, publicId, themeColors }) {
  return <View style={[styles.preview, { backgroundColor: themeColors.backgroundColor3 }]}>
    {uri ? <Image source={{ uri }} style={styles.preview} contentFit="cover" cachePolicy="none" />
      : <Text aria-hidden style={{ color: themeColors.textColor2, fontWeight: '600' }}>{publicId[0]}</Text>}
  </View>;
}

export default function AvatarReports({ data, copy, busy, onOpen, themeColors }) {
  return <SettingsGroup title={copy('avatar_reports_title')} themeColors={themeColors}>
    {data && !data.length && <SettingsRow themeColors={themeColors} label={copy('avatar_reports_empty')} showCaret={false} />}
    {data?.map(report => <SettingsRow key={report.publicId} themeColors={themeColors} disabled={busy}
      leading={<AvatarPreview uri={report.preview} publicId={report.publicId} themeColors={themeColors} />} label={report.publicId}
      desc={copy('avatar_report_count', { count: report.reports }) + (report.hidden ? ' · ' + copy('avatar_hidden') : '')}
      onPress={() => onOpen(report.publicId)} />)}
  </SettingsGroup>;
}

const styles = StyleSheet.create({
  preview: { width: 48, height: 48, borderRadius: 24, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
});
