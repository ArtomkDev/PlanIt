import React, { useState, useEffect, useRef } from 'react';
import { Platform, View, Text, StyleSheet } from 'react-native';
import SelectionButton from '../../../../../components/ui/SelectionButton';
import TextInput from '../../../../../components/ui/AppTextInput';
import { Plus, PencilSimple, Check, MagnifyingGlass, X, MinusCircle, ArrowsCounterClockwise } from 'phosphor-react-native';
import AppButton from '../../../../../components/ui/AppButton';
import { SheetFlatList, SheetScrollView } from '../../../../../components/ui/BottomSheet';
import AppIconPickerGrid, { getIconName } from '../../../../../components/ui/AppIconPickerGrid';
import IconButton from '../../../../../components/ui/IconButton';
import SettingsRow from '../../../../../components/ui/SettingsKit/SettingsRow';
import { getSafeBottomPadding } from '../../../../../config/layoutMetrics';
import { ICON_CATEGORIES } from '../../../../../config/subjectIcons';
import { CONTROL_HEIGHT, RADIUS, SPACE, TYPE } from '../../../../../config/uiTokens';
import { useBottomSheetSurface } from '../../../../../context/BottomSheetSurfaceContext';
import { useScheduleData } from '../../../../../context/ScheduleProvider';
import { t } from '../../../../../utils/i18n';
import { triggerHaptic } from '../../../../../utils/haptics';
import EditorFormActions from '../ui/EditorFormActions';
import SettingRowEditAction from '../ui/SettingRow';

const EMPTY_SELECTION = Object.freeze([]);
const normalizeSearch = value => String(value || '').trim().replace(/\s+/g, ' ').replace(/[’ʼ]/g, "'").toLocaleLowerCase();

function IconChoices({ options, selectedIcon, onSave, themeColors, lang, search, searchField, scrollBottomPadding }) {
  const allowed = new Set(options.map(item => item.key));
  const categories = ICON_CATEGORIES.filter(category => category.icons.some(key => allowed.has(key)));
  const categoryFor = icon => categories.find(category => category.icons.includes(icon));
  const selectedCategory = categoryFor(selectedIcon);
  const [categoryId, setCategoryId] = useState(selectedCategory?.id);
  const active = categories.find(category => category.id === categoryId) || categories[0];
  const tabs = useRef([]);
  const chooseCategory = category => {
    if (active === category) return;
    triggerHaptic('tab');
    setCategoryId(category.id);
  };
  const navigate = (event, index) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const count = categories.length;
    const next = {
      ArrowLeft: (index + count - 1) % count, ArrowRight: (index + 1) % count, Home: 0, End: count - 1,
    }[event.key];
    if (!Number.isInteger(next)) return;
    event.preventDefault();
    event.stopPropagation();
    tabs.current[next]?.focus();
    chooseCategory(categories[next]);
  };
  const iconKeys = search ? categories.flatMap(category => {
    const byCategory = normalizeSearch(t(`schedule.icon_categories.${category.id}`, lang)).includes(search);
    return category.icons.filter(key => allowed.has(key) &&
      (byCategory || normalizeSearch(getIconName(key, category.premium, lang)).includes(search)));
  }) : active?.icons.filter(key => allowed.has(key)) || [];
  const noIcon = !selectedCategory;

  return <SheetScrollView underHeader automaticallyAdjustKeyboardInsets
    contentContainerStyle={[styles.grid, { paddingBottom: scrollBottomPadding }]} keyboardShouldPersistTaps="handled">
    <View style={styles.iconToolbar}>
      {searchField}
      {allowed.has('none') && <AppButton label={t('schedule.icon_categories.none', lang)}
        icon={noIcon ? Check : MinusCircle} variant={noIcon ? 'tinted' : 'secondary'} aria-pressed={noIcon}
        haptic="selection" onPress={() => onSave('none')} style={styles.noIcon} themeColors={themeColors} />}
    </View>
    {!search && categories.length > 1 && <View accessibilityRole="tablist" style={styles.categories}>
      {categories.map((category, index) => {
        const selected = active === category;
        return <SelectionButton key={category.id} accessibilityRole="tab"
          accessibilityLabel={t(`schedule.icon_categories.${category.id}`, lang)}
          accessibilityState={{ selected }} aria-selected={selected} onPress={() => chooseCategory(category)}
          {...(Platform.OS === 'web' && {
            ref: node => { tabs.current[index] = node; }, tabIndex: selected ? 0 : -1,
            onKeyDown: event => navigate(event, index), dataSet: selected ? undefined : { planitHover: 'row' },
          })}
          style={[styles.category, { backgroundColor: selected ? themeColors.accentColor : themeColors.backgroundColor2 }]}>
          <Text style={[TYPE.label, { color: selected ? themeColors.textOnAccent : themeColors.textColor }]}>
            {t(`schedule.icon_filters.${category.id}`, lang)}
          </Text>
        </SelectionButton>;
      })}
    </View>}
    {iconKeys.length ? <AppIconPickerGrid iconKeys={iconKeys} selectedIcon={noIcon ? null : selectedIcon}
      themeColors={themeColors} showNone={false} onSelect={key => {
        if (search) setCategoryId(categoryFor(key)?.id);
        onSave(key);
      }} /> : <Text accessibilityLiveRegion="polite" style={[styles.empty, { color: themeColors.textColor2 }]}>
      {t(search ? 'schedule.lesson_editor.no_matches' : 'schedule.lesson_editor.empty_options', lang)}
    </Text>}
  </SheetScrollView>;
}

export default function LessonEditorPickerScreen({ options, selectedValues = EMPTY_SELECTION, alreadySelected = EMPTY_SELECTION, multiSelect = false, onSave, onReset, onEdit, onAdd, themeColors, layout = 'list', groupedSubjects = false, subjectPicker = false }) {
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
  const search = normalizeSearch(query);
  const exact = search && !isGrid ? options.filter(item => item.key !== 'none' && normalizeSearch(item.label) === search) : [];
  // A search without an exact match offers to create what was typed.
  const canCreateFromQuery = !!search && !exact.length;
  const submitSubject = event => {
    if (!search || event?.nativeEvent?.repeat || event?.nativeEvent?.isComposing || event?.ctrlKey || event?.metaKey || event?.altKey) return;
    if (exact.length === 1) select(exact[0].key);
    else if (canCreateFromQuery) onAdd?.(query.trim());
  };
  const searchField = (
    <View dataSet={{ planitField: 'true' }} style={[styles.search, groupedSubjects && styles.continuous, isGrid && styles.iconSearch,
      { backgroundColor: themeColors.backgroundColor2 }]}>
      <MagnifyingGlass size={20} color={themeColors.textColor2} />
      <TextInput style={[styles.searchInput, { color: themeColors.textColor }]} value={query} onChangeText={setQuery}
        returnKeyType={subjectPicker ? 'done' : 'search'} onSubmitEditing={subjectPicker ? submitSubject : undefined}
        accessibilityLabel={t('schedule.lesson_editor.search', lang)} placeholder={t('schedule.lesson_editor.search', lang)} placeholderTextColor={themeColors.textColor2} autoCorrect={false} />
      {!!query && <IconButton icon={X} iconSize={18} iconColor={themeColors.textColor2} themeColors={themeColors} onPress={() => setQuery('')} accessibilityLabel={t('common.clear', lang)} />}
    </View>
  );
  if (isGrid) return <IconChoices selectedIcon={Array.isArray(selectedValues) ? selectedValues[0] : selectedValues}
    {...{ options, onSave, themeColors, lang, search, searchField, scrollBottomPadding }} />;

  const filtered = options.filter(item => item.key !== 'none' && normalizeSearch(`${item.label} ${item.hint || ''}`).includes(search));
  const renderAction = (label, icon, onPress) => <AppButton variant="ghost" icon={icon} label={label} onPress={onPress} themeColors={themeColors} fullWidth />;
  const addLabel = canCreateFromQuery
    ? t('schedule.picker_screen.create_named', lang, { name: query.trim() })
    : t('schedule.picker_screen.add_new', lang);
  const addItem = () => {
    const name = canCreateFromQuery ? query.trim() : undefined;
    if (multiSelect) onAdd(name, selected);
    else onAdd(name);
  };
  const editItem = key => multiSelect ? onEdit(key, selected) : onEdit(key);
  const toolbar = (
    <View style={groupedSubjects ? styles.groupedToolbar : styles.toolbar}>
      {searchField}
      {onAdd && (groupedSubjects ? (
        <View style={[styles.groupedAction, styles.continuous, { backgroundColor: themeColors.backgroundColor2 }]}>
          <SettingsRow label={addLabel} icon={Plus} showCaret={false} themeColors={themeColors} onPress={addItem} skipHaptic />
        </View>
      ) : renderAction(addLabel, Plus, addItem))}
    </View>
  );
  return <View style={styles.container}>
    {!groupedSubjects && toolbar}
    <SheetFlatList
      data={filtered} keyExtractor={item => String(item.key)} contentContainerStyle={[styles.list, { paddingBottom: scrollBottomPadding }]} keyboardShouldPersistTaps="handled"
      underHeader={groupedSubjects}
      ListHeaderComponent={groupedSubjects ? toolbar : undefined}
      keyboardDismissMode={groupedSubjects ? 'interactive' : undefined}
      automaticallyAdjustKeyboardInsets={groupedSubjects}
      renderItem={({ item, index }) => {
        const checked = selected.includes(item.key);
        const unavailable = alreadySelected.includes(item.key);
        const Icon = item.iconComponent;
        if (groupedSubjects) {
          const hint = unavailable ? t('schedule.picker_screen.already_added', lang) : item.hint;
          return <View style={[styles.continuous, { backgroundColor: themeColors.backgroundColor2 },
            index === 0 && styles.firstRow, index === filtered.length - 1 && styles.lastRow]}>
            <SettingsRow label={item.label} value={hint} valuePosition="below" leading={item.leading} icon={Icon} iconColor={item.iconColor}
              accessibilityRole="radio" accessibilityLabel={item.label} accessibilityState={{ checked }} accessibilityHint={hint} disabled={unavailable}
              showCaret={false} themeColors={themeColors} onPress={() => select(item.key)} skipHaptic
              onLongPress={onEdit ? () => editItem(item.key) : undefined}
              rightContent={checked ? <Check size={18} weight="bold" color={themeColors.accentTextColor} /> : undefined}
              trailingAction={onEdit ? <SettingRowEditAction label={item.label} themeColors={themeColors} onPress={() => editItem(item.key)} /> : undefined} />
            {index < filtered.length - 1 && <View style={[styles.separator, { backgroundColor: themeColors.borderColor }]} />}
          </View>;
        }
        return <View style={[styles.option, { backgroundColor: themeColors.backgroundColor2, borderColor: checked ? themeColors.accentColor : themeColors.borderColor }]}>
          <SelectionButton accessibilityRole={multiSelect ? 'checkbox' : 'radio'} accessibilityLabel={item.label}
            accessibilityState={{ checked, disabled: unavailable }} aria-checked={checked} aria-disabled={unavailable} disabled={unavailable}
            onPress={() => select(item.key)} onLongPress={onEdit ? () => editItem(item.key) : undefined}
            style={({ pressed }) => [styles.optionMain, { opacity: unavailable ? 0.45 : pressed ? 0.65 : 1 }]}>
            {item.leading || (Icon && <Icon size={22} color={item.iconColor || themeColors.accentTextColor} />)}
            <View style={styles.optionText}>
              <Text style={[styles.name, { color: themeColors.textColor }]}>{item.label}</Text>
              {(item.hint || unavailable) && <Text style={[styles.hint, { color: themeColors.textColor2 }]}>{unavailable ? t('schedule.picker_screen.already_added', lang) : item.hint}</Text>}
            </View>
            {/* A single choice closes the list at once, so only its current value needs a mark. */}
            {(multiSelect || checked) && <View style={[styles.selection, { borderColor: checked ? themeColors.accentColor : themeColors.textColor3, backgroundColor: checked ? themeColors.accentColor : 'transparent' }]}>
              {checked && <Check size={14} color={themeColors.textOnAccent} weight="bold" />}
            </View>}
          </SelectionButton>
          {onEdit && <IconButton icon={PencilSimple} iconColor={themeColors.textColor2} themeColors={themeColors} onPress={() => editItem(item.key)} accessibilityLabel={`${t('common.edit', lang)}: ${item.label}`} />}
        </View>;
      }}
      ListEmptyComponent={<Text style={[styles.empty, { color: themeColors.textColor2 }]}>{t(search ? 'schedule.lesson_editor.no_matches' : 'schedule.lesson_editor.empty_options', lang)}</Text>}
      ListFooterComponent={<View style={styles.listFooter}>
        {options.some(item => item.key === 'none') && renderAction(t('schedule.lesson_editor.delete_slot', lang), MinusCircle, () => select('none'))}
        {onReset && renderAction(t('schedule.lesson_editor.restore_subject', lang), ArrowsCounterClockwise, onReset)}
      </View>}
    />
    {multiSelect && <EditorFormActions themeColors={themeColors} onSave={() => onSave?.(selected)} saveLabel={t('common.done', lang)} />}
  </View>;
}
const styles = StyleSheet.create({
  container: { flex: 1 }, toolbar: { padding: 16, paddingBottom: 4, gap: 8 },
  groupedToolbar: { gap: 12, marginBottom: 20 },
  groupedAction: { borderRadius: 16 },
  continuous: { borderCurve: 'continuous', overflow: 'hidden' },
  firstRow: { borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  lastRow: { borderBottomLeftRadius: 16, borderBottomRightRadius: 16 },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: 16 },
  search: { minHeight: 48, borderRadius: 14, paddingLeft: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
  searchInput: { flex: 1, minWidth: 0, fontSize: 16, paddingVertical: 12 },
  grid: { padding: SPACE.lg, gap: SPACE.lg },
  iconToolbar: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  iconSearch: { flex: 1, minWidth: 0 },
  noIcon: { alignSelf: 'center', paddingHorizontal: SPACE.md, maxWidth: '48%' },
  categories: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.xs },
  category: { minHeight: CONTROL_HEIGHT.md, minWidth: CONTROL_HEIGHT.md, borderRadius: RADIUS.control,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: SPACE.sm },
  list: { padding: 16, paddingBottom: 32 },
  option: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 16, marginBottom: 8, paddingRight: 8 },
  optionMain: { flex: 1, minWidth: 0, minHeight: 60, paddingVertical: 11, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  optionText: { flex: 1, minWidth: 0, gap: 4 }, name: { fontSize: 16, lineHeight: 22, fontWeight: '500' },
  hint: { fontSize: 13, lineHeight: 19 }, selection: { width: 22, height: 22, borderWidth: 1.5, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  empty: { textAlign: 'center', padding: 24, fontSize: 15, lineHeight: 22 }, listFooter: { marginTop: 8 },
});
