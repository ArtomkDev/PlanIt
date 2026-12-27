import React, { useState } from 'react';
import { View, Text, StyleSheet, useWindowDimensions } from 'react-native';
import { Check, Palette } from 'phosphor-react-native';
import AppButton from '../../../../../components/ui/AppButton';
import SelectionButton from '../../../../../components/ui/SelectionButton';
import { SheetFlatList } from '../../../../../components/ui/BottomSheet';
import { getSafeBottomPadding } from '../../../../../config/layoutMetrics';
import themes from '../../../../../config/themes';
import { CONTROL_HEIGHT, RADIUS, SPACE } from '../../../../../config/uiTokens';
import { useBottomSheetSurface } from '../../../../../context/BottomSheetSurfaceContext';
import { useScheduleData } from '../../../../../context/ScheduleProvider';
import { t } from '../../../../../utils/i18n';
import { triggerHaptic } from '../../../../../utils/haptics';
import { resolveScheduleColor } from '../../../../../utils/scheduleColors';

const PRESET_COLORS = Object.entries(themes.accentColors);
const COLUMN_COUNTS = [6, 4, 3, 2];
const LABEL_WIDTH = 94;

export default function ColorGrid({ color, isColorSelected, onSelect, onOpenColorPicker, themeColors }) {
  const { lang } = useScheduleData();
  const { bottomInset } = useBottomSheetSurface();
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const cellWidth = LABEL_WIDTH * fontScale + SPACE.xs;
  const columns = width ? COLUMN_COUNTS.find(count => count * cellWidth <= width) || 1 : 3;
  const currentColor = resolveScheduleColor({ color }, themeColors.accentColor);
  const selectedPreset = isColorSelected && color
    ? PRESET_COLORS.find(([key, preset]) => key === color || preset.toLowerCase() === currentColor)
    : undefined;
  const customSelected = isColorSelected && !!color && !selectedPreset;
  return <>
    <AppButton label={t('schedule.lesson_editor.custom_color', lang)} icon={customSelected ? Check : Palette}
      variant={customSelected ? 'primary' : 'secondary'} color={customSelected ? currentColor : undefined}
      onPress={() => onOpenColorPicker(currentColor)} themeColors={themeColors} fullWidth style={styles.custom} />
    <SheetFlatList key={columns} data={PRESET_COLORS} numColumns={columns} keyExtractor={([key]) => key}
      onLayout={event => setWidth(event.nativeEvent.layout.width)}
      contentContainerStyle={{ paddingBottom: getSafeBottomPadding(bottomInset, 24, 16) }} renderItem={({ item: [key, color] }) => {
        const checked = selectedPreset?.[0] === key;
        const label = t(`schedule.lesson_editor.colors.${key}`, lang);
        return <SelectionButton style={[styles.tile, { width: (100 / columns) + '%' }]} dataSet={{ planitHover: 'row' }} accessibilityRole="radio"
          accessibilityLabel={label} accessibilityState={{ checked }} aria-checked={checked}
          onPress={() => { triggerHaptic('selection'); onSelect(key); }}>
          <View style={[styles.swatch, { backgroundColor: color, borderColor: checked ? themeColors.textColor : 'transparent' }]}>
            {checked && <View style={[styles.mark, { backgroundColor: themeColors.backgroundColor2 }]}>
              <Check size={16} color={themeColors.textColor} weight="bold" />
            </View>}
          </View>
          <Text style={[styles.label, { color: themeColors.textColor }]}>{label}</Text>
        </SelectionButton>;
      }} />
  </>;
}
const styles = StyleSheet.create({
  custom: { marginHorizontal: SPACE.xs, marginBottom: SPACE.sm },
  tile: { paddingVertical: SPACE.xs, gap: SPACE.xs, borderRadius: RADIUS.card },
  swatch: { marginHorizontal: SPACE.xs, height: CONTROL_HEIGHT.compact, borderRadius: RADIUS.control,
    borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  mark: { borderRadius: RADIUS.pill, width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 12, fontWeight: '500', lineHeight: 16, textAlign: 'center' },
});
