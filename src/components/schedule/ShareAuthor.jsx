import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { getSharedScheduleAuthor } from '../../services/shareService';
import { t } from '../../utils/i18n';
import AccountAvatar from '../ui/AccountAvatar';
import ReportPhotoButton from './ReportPhotoButton';

// The owner of a shared schedule, shown only when they chose to show their name and photo.
export default function ShareAuthor({ share, lang, themeColors, style }) {
  const author = getSharedScheduleAuthor(share);
  if (!author) return null;
  const label = t('share.author', lang);
  return (
    <View style={[styles.row, style]}>
      <View accessible accessibilityLabel={`${label}: ${author.name}`} style={styles.author}>
        <AccountAvatar name={author.name} photoURL={author.photoURL} size={36} themeColors={themeColors} />
        <View style={styles.text}>
          <Text style={[styles.label, { color: themeColors.textColor2 }]}>{label}</Text>
          <Text numberOfLines={1} style={[styles.name, { color: themeColors.textColor }]}>{author.name}</Text>
        </View>
      </View>
      <ReportPhotoButton photoURL={author.photoURL} name={author.name} lang={lang} themeColors={themeColors} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  author: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  text: { flex: 1, minWidth: 0 },
  label: { fontSize: 12, lineHeight: 16 },
  name: { fontSize: 15, lineHeight: 20, fontWeight: '600' },
});
