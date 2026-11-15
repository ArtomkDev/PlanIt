import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AppButton from '../../../../../components/ui/AppButton';
import { SPACE } from '../../../../../config/uiTokens';
import { useScheduleData } from '../../../../../context/ScheduleProvider';
import { t } from '../../../../../utils/i18n';

export default function EditorFormActions({ onSave, onCancel, saveLabel, disabled = false, themeColors }) {
  const { lang } = useScheduleData();
  const insets = useSafeAreaInsets();
  return <View style={[styles.footer, { backgroundColor: themeColors.backgroundColor, borderTopColor: themeColors.borderColor, paddingBottom: Math.max(SPACE.lg, insets.bottom) }]}>
    {onCancel && <AppButton variant="secondary" size="lg" label={t('common.cancel', lang)} onPress={onCancel} themeColors={themeColors} style={styles.cancel} />}
    <AppButton size="lg" label={saveLabel || t('common.save', lang)} onPress={onSave} disabled={disabled} themeColors={themeColors} style={styles.save} />
  </View>;
}
const styles = StyleSheet.create({
  footer: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, padding: SPACE.lg, borderTopWidth: StyleSheet.hairlineWidth },
  save: { flex: 1 },
  cancel: { maxWidth: '40%' },
});
