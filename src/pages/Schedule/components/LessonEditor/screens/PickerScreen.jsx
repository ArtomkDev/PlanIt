import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import SelectionButton from '../../../../../components/ui/SelectionButton';
import TextInput from '../../../../../components/ui/AppTextInput';
import { Plus, PencilSimple, Check, MagnifyingGlass, X, MinusCircle, ArrowsCounterClockwise } from 'phosphor-react-native';
import AppButton from '../../../../../components/ui/AppButton';
import { SheetFlatList, SheetScrollView } from '../../../../../components/ui/BottomSheet';
import AppIconPickerGrid from '../../../../../components/ui/AppIconPickerGrid';
import IconButton from '../../../../../components/ui/IconButton';
import { getSafeBottomPadding } from '../../../../../config/layoutMetrics';
import { useBottomSheetSurface } from '../../../../../context/BottomSheetSurfaceContext';
import { useScheduleData } from '../../../../../context/ScheduleProvider';
import { t } from '../../../../../utils/i18n';
import { triggerHaptic } from '../../../../../utils/haptics';
import EditorFormActions from '../ui/EditorFormActions';

const EMPTY_SELECTION = Object.freeze([]);

export default function LessonEditorPickerScreen({ options, selectedValues = EMPTY_SELECTION, alreadySelected = EMPTY_SELECTION, multiSelect = false, onSave, onReset, onEdit, onAdd, themeColors, layout = 'list' }) {
  const { lang } = useScheduleData();
  const { bottomInset } = useBottomSheetSurface();
  const scrollBottomPadding = multiSelect ? 24 : getSafeBottomPadding(bottomInset, 24, 16);
  const [selected, setSelected] = useState([]);
  const [query, setQuery] = useState('');
  useEffect(() => { setSelected(Array.isArray(selectedValues) ? selectedValues : [selectedValues]); }, [selectedValues]);
  const isGrid = layout === 'grid';
  const select = key => {
    if (alreadySelected.includes(key) && key !== 'none') return;
    triggerHaptic('selection');
    if (multiSelect) setSelected(prev => prev.includes(key) ? prev.filter(id => id !== key) : [...prev, key]);
    else onSave?.(key);
  };
  const search = query.trim().toLocaleLowerCase();
  const filtered = options.filter(item => item.key !== 'none' && `${item.label} ${item.hint || ''}`.toLocaleLowerCase().includes(search));
  // A search without an exact match offers to create what was typed.
  const canCreateFromQuery = !!search && !options.some(item => String(item.label || '').trim().toLocaleLowerCase() === search);
  const renderAction = (label, icon, onPress) => <AppButton variant="ghost" icon={icon} label={label} onPress={onPress} themeColors={themeColors} fullWidth />;
  return <View style={styles.container}>
    {!isGrid && <View style={styles.toolbar}>
      <View dataSet={{ planitField: "true" }} style={[styles.search, { backgroundColor: themeColors.backgroundColor2 }]}>
        <MagnifyingGlass size={20} color={themeColors.textColor2} />
        <TextInput style={[styles.searchInput, { color: themeColors.textColor }]} value={query} onChangeText={setQuery}
          accessibilityLabel={t('schedule.lesson_editor.search', lang)} placeholder={t('schedule.lesson_editor.search', lang)} placeholderTextColor={themeColors.textColor2} autoCorrect={false} />
        {!!query && <IconButton icon={X} iconSize={18} iconColor={themeColors.textColor2} themeColors={themeColors} onPress={() => setQuery('')} accessibilityLabel={t('common.clear', lang)} />}
      </View>
      {onAdd && (canCreateFromQuery
        ? renderAction(t('schedule.picker_screen.create_named', lang, { name: query.trim() }), Plus, () => onAdd(query.trim()))
        : renderAction(t('schedule.picker_screen.add_new', lang), Plus, () => onAdd()))}
    </View>}
    {isGrid ? <SheetScrollView contentContainerStyle={[styles.grid, { paddingBottom: scrollBottomPadding }]} keyboardShouldPersistTaps="handled">
      <AppIconPickerGrid iconKeys={options.map(item => item.key).filter(key => key !== 'none')}
        selectedIcon={selected[0] === 'none' ? null : selected[0]} onSelect={key => select(key || 'none')}
        themeColors={themeColors} showNone={options.some(item => item.key === 'none')}
        noneAccessibilityLabel={t('schedule.icon_categories.none', lang)} accessibilityLabelPrefix={t('schedule.lesson_editor.choose_icon', lang)} />
    </SheetScrollView> : <SheetFlatList
      data={filtered} keyExtractor={item => String(item.key)} contentContainerStyle={[styles.list, { paddingBottom: scrollBottomPadding }]} keyboardShouldPersistTaps="handled"
      renderItem={({ item }) => {
        const checked = selected.includes(item.key);
        const unavailable = alreadySelected.includes(item.key);
        const Icon = item.iconComponent;
        return <View style={[styles.option, { backgroundColor: themeColors.backgroundColor2, borderColor: checked ? themeColors.accentColor : themeColors.borderColor }]}>
          <SelectionButton accessibilityRole={multiSelect ? 'checkbox' : 'radio'} accessibilityLabel={item.label}
            accessibilityState={{ checked, disabled: unavailable }} aria-checked={checked} aria-disabled={unavailable} disabled={unavailable}
            onPress={() => select(item.key)} onLongPress={onEdit ? () => onEdit(item.key) : undefined}
            style={({ pressed }) => [styles.optionMain, { opacity: unavailable ? 0.45 : pressed ? 0.65 : 1 }]}>
            {Icon && <Icon size={22} color={item.iconColor || themeColors.accentTextColor} />}
            <View style={styles.optionText}>
              <Text style={[styles.name, { color: themeColors.textColor }]}>{item.label}</Text>
              {(item.hint || unavailable) && <Text style={[styles.hint, { color: themeColors.textColor2 }]}>{unavailable ? t('schedule.picker_screen.already_added', lang) : item.hint}</Text>}
            </View>
            <View style={[styles.selection, { borderColor: checked ? themeColors.accentColor : themeColors.borderColor, backgroundColor: checked ? themeColors.accentColor : 'transparent' }]}>
              {checked && <Check size={14} color={themeColors.textOnAccent} weight="bold" />}
            </View>
          </SelectionButton>
          {onEdit && <IconButton icon={PencilSimple} iconColor={themeColors.accentTextColor} themeColors={themeColors} onPress={() => onEdit(item.key)} accessibilityLabel={`${t('common.edit', lang)}: ${item.label}`} />}
        </View>;
      }}
      ListEmptyComponent={<Text style={[styles.empty, { color: themeColors.textColor2 }]}>{t(search ? 'schedule.lesson_editor.no_matches' : 'schedule.lesson_editor.empty_options', lang)}</Text>}
      ListFooterComponent={<View style={styles.listFooter}>
        {options.some(item => item.key === 'none') && renderAction(t('schedule.lesson_editor.delete_slot', lang), MinusCircle, () => select('none'))}
        {onReset && renderAction(t('schedule.lesson_editor.restore_subject', lang), ArrowsCounterClockwise, onReset)}
      </View>}
    />}
    {multiSelect && <EditorFormActions themeColors={themeColors} onSave={() => onSave?.(selected)} saveLabel={t('common.done', lang)} />}
  </View>;
}
const styles = StyleSheet.create({
  container: { flex: 1 }, toolbar: { padding: 16, paddingBottom: 4, gap: 8 },
  search: { minHeight: 48, borderRadius: 14, paddingLeft: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
  searchInput: { flex: 1, minWidth: 0, fontSize: 16, paddingVertical: 12 },
  grid: { padding: 16, paddingBottom: 32 }, list: { padding: 16, paddingBottom: 32 },
  option: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 16, marginBottom: 10, paddingRight: 8 },
  optionMain: { flex: 1, minWidth: 0, minHeight: 68, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 },
  optionText: { flex: 1, minWidth: 0, gap: 4 }, name: { fontSize: 16, lineHeight: 22, fontWeight: '500' },
  hint: { fontSize: 13, lineHeight: 19 }, selection: { width: 22, height: 22, borderWidth: 1.5, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  empty: { textAlign: 'center', padding: 24, fontSize: 15, lineHeight: 22 }, listFooter: { marginTop: 8 },
});
