import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { BookmarkSimple, Check } from 'phosphor-react-native';
import CardPattern from '../../../../../components/CardPattern';
import AppButton from '../../../../../components/ui/AppButton';
import { SheetScrollView } from '../../../../../components/ui/BottomSheet';
import SelectionButton from '../../../../../components/ui/SelectionButton';
import TabSwitcher from '../../../../../components/ui/TabSwitcher';
import { DEFAULT_PATTERN, PATTERN_KINDS, patternKey, savedPatterns } from '../../../../../config/classPatterns';
import { getSafeBottomPadding } from '../../../../../config/layoutMetrics';
import { RADIUS, SPACE, TYPE } from '../../../../../config/uiTokens';
import { useBottomSheetSurface } from '../../../../../context/BottomSheetSurfaceContext';
import { useScheduleData } from '../../../../../context/ScheduleProvider';
import { triggerHaptic } from '../../../../../utils/haptics';
import { t } from '../../../../../utils/i18n';
import PatternPreview from './PatternPreview';
import { FillControls, PositionControls } from './PatternControls';

const templates = PATTERN_KINDS.map(kind => ({ ...DEFAULT_PATTERN, kind }));

function Choices({ items, active, choose, themeColors, copy, saved = false }) {
  return <View style={styles.grid}>
    {items.map((item, index) => {
      const key = saved ? patternKey(item) : item.kind;
      const checked = active === key;
      const name = copy('kinds.' + item.kind);
      return <SelectionButton key={key} accessibilityRole="radio" accessibilityState={{ checked }}
        aria-checked={checked} accessibilityLabel={saved ? copy('saved_item', { number: index + 1, name }) : name}
        style={[styles.tile, saved && styles.savedTile]} onPress={() => { triggerHaptic('selection'); choose(item); }}>
        <View style={[styles.sample, saved && styles.savedSample, { borderColor: checked ? themeColors.accentColor : themeColors.borderColor }]}>
          <CardPattern pattern={item} ratio={saved ? 2.4 : 1.5} />
          {checked && <View style={[styles.check, { backgroundColor: themeColors.accentColor }]}>
            <Check size={14} weight="bold" color={themeColors.textOnAccent} />
          </View>}
        </View>
      </SelectionButton>;
    })}
  </View>;
}

export default function PatternEditor({ pattern, setPattern, title, themeColors, onOpenColorPicker, onApply, onToggleSavedPattern }) {
  const { global, lang } = useScheduleData();
  const { bottomInset } = useBottomSheetSurface();
  const [panel, setPanel] = useState('shapes');
  const [short, setShort] = useState(false);
  const saved = useMemo(() => savedPatterns(global?.savedPatterns), [global?.savedPatterns]);
  const key = patternKey(pattern);
  const bookmarked = saved.some(item => patternKey(item) === key);
  const copy = (name, params) => t('schedule.lesson_editor.pattern.' + name, lang, params);
  const update = patch => setPattern(previous => ({ ...previous, ...patch }));
  const hint = copy('hint');
  const header = <>
    <PatternPreview {...{ pattern, setPattern, hint }} title={title || copy('kinds.' + pattern.kind)} />
    <View style={styles.actions}>
      <AppButton themeColors={themeColors} variant={bookmarked ? 'tinted' : 'secondary'} style={styles.grow}
        icon={bookmarked ? Check : BookmarkSimple} label={copy(bookmarked ? 'saved' : 'save')}
        accessibilityLabel={copy(bookmarked ? 'remove' : 'save_to_collection')}
        onPress={() => { triggerHaptic('selection'); onToggleSavedPattern(pattern); }} />
      <AppButton themeColors={themeColors} style={styles.grow} label={copy('apply')} onPress={onApply} />
    </View>
    <TabSwitcher activeTab={panel} onTabPress={setPanel} size="toolbar" themeColors={themeColors}
      tabs={['shapes', 'colors', 'position'].map(id => ({ id, label: copy(id) }))}
      containerBackgroundColor={themeColors.backgroundColor2} />
  </>;
  return <View style={styles.container} onLayout={e => setShort(e.nativeEvent.layout.height < 330)}>
    {!short && header}
    <SheetScrollView key={panel} keyboardShouldPersistTaps="handled"
      contentContainerStyle={[styles.controls, { paddingBottom: getSafeBottomPadding(bottomInset, 24, 16) }]}>
      {short && header}
      {panel === 'shapes' && <>
        {!!saved.length && <>
          <Text style={[TYPE.label, { color: themeColors.textColor }]}>{copy('collection')}</Text>
          <Choices items={saved} active={key} choose={setPattern} saved {...{ themeColors, copy }} />
        </>}
        <Text style={[TYPE.label, { color: themeColors.textColor }]}>{copy('kinds.' + pattern.kind)}</Text>
        <Choices items={templates} active={pattern.kind} choose={item => update({ kind: item.kind })} {...{ themeColors, copy }} />
      </>}
      {panel === 'colors' && <FillControls {...{ pattern, update, themeColors, copy, lang, onOpenColorPicker }} />}
      {panel === 'position' && <PositionControls {...{ pattern, update, themeColors, copy, hint }} />}
    </SheetScrollView>
  </View>;
}

const styles = StyleSheet.create({
  container: { flex: 1, minHeight: 0, paddingHorizontal: SPACE.xs, paddingTop: SPACE.sm, gap: SPACE.sm },
  actions: { flexDirection: 'row', gap: SPACE.sm },
  grow: { flex: 1 },
  controls: { gap: SPACE.md, paddingTop: SPACE.xs },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -SPACE.xs },
  tile: { width: '25%', padding: SPACE.xs },
  savedTile: { width: '50%' },
  savedSample: { aspectRatio: 2.4 },
  sample: { width: '100%', aspectRatio: 1.5, minHeight: 44, borderRadius: RADIUS.control, borderWidth: 2, overflow: 'hidden' },
  check: { position: 'absolute', top: 2, right: 2, width: 20, height: 20, borderRadius: RADIUS.pill,
    alignItems: 'center', justifyContent: 'center' },
});
