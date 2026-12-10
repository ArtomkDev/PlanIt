import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Check, Palette } from 'phosphor-react-native';
import AppButton from '../../../../../components/ui/AppButton';
import SelectionButton from '../../../../../components/ui/SelectionButton';
import { SheetFlatList } from '../../../../../components/ui/BottomSheet';
import { getSafeBottomPadding } from '../../../../../config/layoutMetrics';
import themes from '../../../../../config/themes';
import { SPACE } from '../../../../../config/uiTokens';
import { useBottomSheetSurface } from '../../../../../context/BottomSheetSurfaceContext';
import { useScheduleData } from '../../../../../context/ScheduleProvider';
import { t } from '../../../../../utils/i18n';
import { triggerHaptic } from '../../../../../utils/haptics';
import { resolveScheduleColor } from '../../../../../utils/scheduleColors';

const PRESET_COLORS = Object.entries(themes.accentColors);

export default function ColorGrid({ color, isColorSelected, onSelect, onOpenColorPicker, themeColors }) {
  const { lang } = useScheduleData();
  const { bottomInset } = useBottomSheetSurface();
  const currentColor = resolveScheduleColor({ color }, themeColors.accentColor);
  const selectedPreset = isColorSelected && color
    ? PRESET_COLORS.find(([key, preset]) => key === color || preset.toLowerCase() === currentColor)
    : undefined;
  const customSelected = isColorSelected && !!color && !selectedPreset;
  return <>
    <AppButton label={t('schedule.lesson_editor.custom_color', lang)} icon={customSelected ? Check : Palette}
      variant={customSelected ? 'primary' : 'secondary'} color={customSelected ? currentColor : undefined}
      onPress={() => onOpenColorPicker(currentColor)} themeColors={themeColors} fullWidth style={styles.custom} />
    <SheetFlatList data={PRESET_COLORS} numColumns={4} keyExtractor={([key]) => key}
      contentContainerStyle={{ paddingBottom: getSafeBottomPadding(bottomInset, 24, 16) }} renderItem={({ item: [key, color] }) => {
        const checked = selectedPreset?.[0] === key;
        return <SelectionButton style={styles.tile} accessibilityRole="radio"
          accessibilityLabel={t(`schedule.lesson_editor.colors.${key}`, lang)} accessibilityState={{ checked }} aria-checked={checked}
          onPress={() => { triggerHaptic('selection'); onSelect(key); }}>
          <View style={[styles.swatch, { backgroundColor: color }]}>
            {checked && <View style={styles.mark}><Check size={18} color="#111827" weight="bold" /></View>}
          </View>
          <Text style={[styles.label, { color: themeColors.textColor }]}>{t(`schedule.lesson_editor.colors.${key}`, lang)}</Text>
        </SelectionButton>;
      }} />
  </>;
}
const styles = StyleSheet.create({
  custom: { marginHorizontal: SPACE.xs, marginBottom: SPACE.md },
  tile: { width: '25%', padding: 6, alignItems: 'center', gap: 8, marginBottom: 8 },
  swatch: { width: '100%', aspectRatio: 1, minHeight: 44, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  mark: { backgroundColor: '#fff', borderRadius: 14, width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 12, lineHeight: 17, textAlign: 'center' },
});
