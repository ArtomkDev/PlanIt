import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Check, PencilSimple, Plus } from 'phosphor-react-native';
import AppButton from '../../../../../components/ui/AppButton';
import { SheetFlatList } from '../../../../../components/ui/BottomSheet';
import GradientBackground from '../../../../../components/ui/GradientBackground';
import IconButton from '../../../../../components/ui/IconButton';
import SelectionButton from '../../../../../components/ui/SelectionButton';
import { getSafeBottomPadding } from '../../../../../config/layoutMetrics';
import { SPACE } from '../../../../../config/uiTokens';
import { useBottomSheetSurface } from '../../../../../context/BottomSheetSurfaceContext';
import { useScheduleData } from '../../../../../context/ScheduleProvider';
import { t } from '../../../../../utils/i18n';
import { triggerHaptic } from '../../../../../utils/haptics';

export default function GradientGrid({ gradients, selected, onSelect, onEdit, onAddGradient, themeColors }) {
  const { lang } = useScheduleData();
  const { bottomInset } = useBottomSheetSurface();
  return <SheetFlatList data={gradients || []} keyExtractor={item => String(item.id)} numColumns={2}
    contentContainerStyle={[styles.list, { paddingBottom: getSafeBottomPadding(bottomInset, 24, 16) }]}
    ListHeaderComponent={onAddGradient && <AppButton variant="secondary" icon={Plus} label={t('schedule.lesson_editor.add_gradient', lang)} onPress={onAddGradient} themeColors={themeColors} fullWidth style={styles.add} />}
    ListEmptyComponent={<Text style={[styles.empty, { color: themeColors.textColor2 }]}>{t('schedule.lesson_editor.empty_gradients', lang)}</Text>}
    renderItem={({ item, index }) => {
      const number = index + 1;
      const checked = selected === item.id;
      return <View style={styles.cell}>
        <View style={[styles.card, { borderColor: checked ? themeColors.accentColor : themeColors.borderColor }]}>
          <SelectionButton onPress={() => { triggerHaptic('selection'); onSelect(item.id); }} onLongPress={onEdit ? () => onEdit(item) : undefined}
            accessibilityRole="radio" accessibilityLabel={t('schedule.lesson_editor.gradient_number', lang, { number })} accessibilityState={{ checked }} aria-checked={checked}>
            <GradientBackground gradient={item} fallbackColor={themeColors.backgroundColor3} style={styles.preview}>
              {checked && <View style={styles.check}><Check size={18} color="#111827" weight="bold" /></View>}
            </GradientBackground>
          </SelectionButton>
          {onEdit && <IconButton icon={PencilSimple} themeColors={themeColors} onPress={() => onEdit(item)}
            accessibilityLabel={t('schedule.lesson_editor.edit_gradient', lang, { number })}
            style={[styles.edit, { backgroundColor: themeColors.backgroundColor2, borderColor: themeColors.borderColor }]} />}
        </View>
      </View>;
    }} />;
}
const styles = StyleSheet.create({
  list: { paddingBottom: 32 }, add: { marginHorizontal: SPACE.xs, marginBottom: 16 },
  cell: { width: '50%', padding: 4 }, card: { borderWidth: 1.5, borderRadius: 18, overflow: 'hidden' },
  preview: { height: 108, padding: 12, alignItems: 'flex-end' }, check: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  edit: { position: 'absolute', right: SPACE.sm, bottom: SPACE.sm, borderWidth: StyleSheet.hairlineWidth },
  empty: { fontSize: 15, lineHeight: 22, textAlign: 'center', padding: 24 },
});
