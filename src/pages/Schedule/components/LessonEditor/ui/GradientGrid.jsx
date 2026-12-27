import React, { useState } from 'react';
import { View, Text, StyleSheet, useWindowDimensions } from 'react-native';
import { Check, PencilSimple, Plus } from 'phosphor-react-native';
import AppButton from '../../../../../components/ui/AppButton';
import { SheetFlatList } from '../../../../../components/ui/BottomSheet';
import GradientBackground from '../../../../../components/ui/GradientBackground';
import IconButton from '../../../../../components/ui/IconButton';
import SelectionButton from '../../../../../components/ui/SelectionButton';
import { getSafeBottomPadding } from '../../../../../config/layoutMetrics';
import { CONTROL_HEIGHT, RADIUS, SPACE, TYPE } from '../../../../../config/uiTokens';
import { useBottomSheetSurface } from '../../../../../context/BottomSheetSurfaceContext';
import { useScheduleData } from '../../../../../context/ScheduleProvider';
import { t } from '../../../../../utils/i18n';
import { triggerHaptic } from '../../../../../utils/haptics';

const LABEL_WIDTH = 84;

export default function GradientGrid({ gradients, selected, onSelect, onEdit, onAddGradient, themeColors }) {
  const { lang } = useScheduleData();
  const { bottomInset } = useBottomSheetSurface();
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const cellWidth = CONTROL_HEIGHT.md + SPACE.lg + LABEL_WIDTH * fontScale;
  const columns = width ? Math.max(1, Math.min(4, Math.floor(width / cellWidth))) : 2;
  return <SheetFlatList key={columns} data={gradients || []} keyExtractor={item => String(item.id)} numColumns={columns}
    onLayout={event => setWidth(event.nativeEvent.layout.width)}
    contentContainerStyle={{ paddingBottom: getSafeBottomPadding(bottomInset, 24, 16) }}
    ListHeaderComponent={onAddGradient && <AppButton variant="secondary" icon={Plus} label={t('schedule.lesson_editor.add_gradient', lang)} onPress={onAddGradient} themeColors={themeColors} fullWidth style={styles.add} />}
    ListEmptyComponent={<Text style={[styles.empty, { color: themeColors.textColor2 }]}>{t('schedule.lesson_editor.empty_gradients', lang)}</Text>}
    renderItem={({ item, index }) => {
      const number = index + 1;
      const checked = selected === item.id;
      const label = t('schedule.lesson_editor.gradient_number', lang, { number });
      return <View style={[styles.cell, { width: (100 / columns) + '%' }]}>
        <View style={[styles.card, { backgroundColor: themeColors.backgroundColor2, borderColor: checked ? themeColors.accentTextColor : themeColors.borderColor }]}>
          <SelectionButton style={styles.choice} dataSet={{ planitHover: 'row' }} onPress={() => { triggerHaptic('selection'); onSelect(item.id); }}
            onLongPress={onEdit ? () => onEdit(item) : undefined}
            accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked }} aria-checked={checked}>
            <GradientBackground gradient={item} fallbackColor={themeColors.backgroundColor3} style={styles.preview}>
              {checked && <View style={[styles.check, { backgroundColor: themeColors.backgroundColor2 }]}>
                <Check size={16} color={themeColors.textColor} weight="bold" />
              </View>}
            </GradientBackground>
            <Text style={[styles.label, { color: checked ? themeColors.accentTextColor : themeColors.textColor }]}>{label}</Text>
          </SelectionButton>
          {onEdit && <IconButton icon={PencilSimple} themeColors={themeColors} onPress={() => onEdit(item)}
            accessibilityLabel={t('schedule.lesson_editor.edit_gradient', lang, { number })}
            style={{ backgroundColor: themeColors.backgroundColor2 }} />}
        </View>
      </View>;
    }} />;
}
const styles = StyleSheet.create({
  add: { marginHorizontal: SPACE.xs, marginBottom: SPACE.sm },
  cell: { padding: SPACE.xs },
  card: { flexDirection: 'row', alignItems: 'center', flexGrow: 1, borderWidth: 1.5, borderRadius: RADIUS.card },
  choice: { flex: 1, minWidth: 0, gap: SPACE.xs, padding: SPACE.xs, borderRadius: RADIUS.card },
  preview: { height: CONTROL_HEIGHT.md, borderRadius: RADIUS.control, alignItems: 'center', justifyContent: 'center' },
  check: { width: 24, height: 24, borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center' },
  label: { ...TYPE.caption, textAlign: 'center' },
  empty: { ...TYPE.body, textAlign: 'center', padding: SPACE.xl },
});
