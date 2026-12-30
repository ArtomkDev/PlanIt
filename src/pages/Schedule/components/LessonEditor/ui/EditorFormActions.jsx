import React from 'react';
import { Platform, View, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AppButton from '../../../../../components/ui/AppButton';
import { getSafeBottomPadding } from '../../../../../config/layoutMetrics';
import { SPACE } from '../../../../../config/uiTokens';
import { useBottomSheetSurface } from '../../../../../context/BottomSheetSurfaceContext';
import { useScheduleData } from '../../../../../context/ScheduleProvider';
import { t } from '../../../../../utils/i18n';

export default function EditorFormActions({ onSave, onCancel, saveLabel, disabled = false, themeColors }) {
  const { lang } = useScheduleData();
  const insets = useSafeAreaInsets();
  const { keyboardOpen } = useBottomSheetSurface();
  return <View style={[styles.footer, { backgroundColor: themeColors.backgroundColor, borderTopColor: themeColors.borderColor, paddingBottom: keyboardOpen ? SPACE.md : getSafeBottomPadding(insets.bottom, SPACE.lg, 10) }]}>
    {onCancel && <AppButton variant="secondary" size="lg" label={t('common.cancel', lang)} onPress={onCancel} themeColors={themeColors} style={styles.cancel} />}
    <AppButton size="lg" label={saveLabel || t('common.save', lang)} onPress={onSave} disabled={disabled} themeColors={themeColors} style={styles.save} />
  </View>;
}
const styles = StyleSheet.create({
  // On iOS the form above fades into the footer, so no line separates them.
  footer: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, padding: SPACE.lg, borderTopWidth: Platform.OS === 'ios' ? 0 : StyleSheet.hairlineWidth },
  save: { flex: 1 },
  cancel: { maxWidth: '40%' },
});
