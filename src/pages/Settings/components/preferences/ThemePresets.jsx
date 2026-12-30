import React, { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ArrowClockwise, PencilSimple, Trash } from 'phosphor-react-native';
import AppButton from '../../../../components/ui/AppButton';
import TextInput from '../../../../components/ui/AppTextInput';
import ContextMenu from '../../../../components/ui/ContextMenu';
import SectionLabel from '../../../../components/ui/SectionLabel';
import themes, { isCustomPalette, themePalette } from '../../../../config/themes';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { useScheduleActions, useScheduleData } from '../../../../context/ScheduleProvider';
import { t } from '../../../../utils/i18n';
import { triggerHaptic } from '../../../../utils/haptics';
import { AddTile, TILE_GAP, ThemeTile, useTileGrid } from './ThemeTile';

const cards = ['default', 'plain', 'framed'];
const widgets = ['default', 'ocean', 'plum'];
const modes = ['light', 'dark', 'oled'];
const MAX_PRESETS = 12;

function presetDraft(item) {
  if (typeof item?.name !== 'string' || !modes.includes(item.mode) || !cards.includes(item.lesson)
    || !cards.includes(item.task) || !widgets.includes(item.widget)) return null;
  if (isCustomPalette(item.palette)) return item;
  if (![item.accent, item.tint].every(color => typeof color === 'string' && /^#[a-f0-9]{6}$/i.test(color))) return null;
  const { name, mode, lesson, task, widget } = item;
  return { name, mode, lesson, task, widget, palette: themePalette(mode, item.accent + item.tint) };
}

const paletteKey = palette => [palette.accent, palette.background, palette.surface, palette.button, palette.radius,
  palette.text, palette.borders ?? 'standard', palette.buttonRadius ?? palette.radius, palette.landscape].join(':').toLowerCase();
const sameDesign = (a, b) => a.mode === b.mode && paletteKey(a.palette) === paletteKey(b.palette)
  && a.lesson === b.lesson && a.task === b.task && a.widget === b.widget;

// Saved Orbit designs, shown like the built-in themes and applied the same way.
export default function ThemePresets({ colors, mode, lang, guard, animate }) {
  const { global } = useScheduleData();
  const { setGlobalDraft } = useScheduleActions();
  const copy = (key, params) => t('premium.' + key, lang, params);
  const grid = useTileGrid();
  const [editor, setEditor] = useState(null);
  const [menu, setMenu] = useState(null);
  const anchors = useRef({});
  const presets = Array.isArray(global?.appearance?.presets) ? global.appearance.presets.map(presetDraft).filter(Boolean) : [];
  const current = {
    mode, palette: themePalette(mode, global?.theme?.[1]), lesson: global?.appearance?.lesson ?? 'default',
    task: global?.appearance?.task ?? 'default', widget: global?.widgetStyle ?? 'default',
  };
  const name = editor?.name.trim() ?? '';
  const taken = presets.some(item => item.name === name && item.name !== editor?.original);
  const full = !editor?.original && presets.length >= MAX_PRESETS;

  const savePresets = next => setGlobalDraft(previous => ({ ...previous, appearance: { ...previous.appearance, presets: next } }));
  const apply = item => guard(() => {
    triggerHaptic('success');
    setGlobalDraft(previous => ({ ...previous, theme: [item.mode, item.palette], widgetStyle: item.widget,
      appearance: { ...previous.appearance, lesson: item.lesson, task: item.task } }));
  });
  const openEditor = () => {
    triggerHaptic('selection');
    setEditor(value => (value && !value.original ? null : { name: '', original: null }));
  };
  const save = () => {
    if (!name || taken || full) return;
    triggerHaptic('success');
    savePresets(editor.original
      ? presets.map(item => (item.name === editor.original ? { ...item, name } : item))
      : [{ name, ...current }, ...presets]);
    setEditor(null);
  };
  const menuItems = item => [
    { key: 'update', label: copy('preset_update'), icon: ArrowClockwise,
      onPress: () => savePresets(presets.map(other => (other.name === item.name ? { name: item.name, ...current } : other))) },
    { key: 'rename', label: copy('preset_rename'), icon: PencilSimple, onPress: () => setEditor({ name: item.name, original: item.name }) },
    { key: 'delete', label: t('common.delete', lang), icon: Trash, destructive: true,
      onPress: () => savePresets(presets.filter(other => other.name !== item.name)) },
  ];
  const menuItem = presets.find(item => item.name === menu);

  return <View style={styles.section}>
    <SectionLabel themeColors={colors}>{copy('presets')}</SectionLabel>
    <View style={styles.tiles} onLayout={grid.onLayout}>
      {presets.map(item => {
        const selected = sameDesign(item, current);
        return <ThemeTile key={item.name} ref={node => { anchors.current[item.name] = node; }}
          label={item.name} colors={colors} style={grid.tileStyle} sample={themes.getColors(item.mode, item.palette)}
          selected={selected} animate={animate && selected} onPress={() => apply(item)}
          menuLabel={copy('preset_actions', { name: item.name })} onMenu={() => setMenu(item.name)} />;
      })}
      <AddTile label={copy('preset_new')} colors={colors} style={grid.tileStyle} active={!!editor && !editor.original}
        onPress={openEditor} />
    </View>
    {editor && <View style={styles.editor}>
      <TextInput accessibilityLabel={copy('preset_name')} placeholder={copy('preset_name')} maxLength={32} autoFocus
        value={editor.name} onChangeText={value => setEditor(previous => ({ ...previous, name: value }))}
        onSubmitEditing={save} placeholderTextColor={colors.textColor2}
        style={[styles.input, { color: colors.textColor, borderColor: colors.borderColor, backgroundColor: colors.backgroundColor2 }]} />
      <View style={styles.actions}>
        <AppButton label={t('common.cancel', lang)} themeColors={colors} variant="ghost" onPress={() => setEditor(null)} />
        <AppButton label={t('common.save', lang)} themeColors={colors} variant="tinted" disabled={!name || taken || full} onPress={save} />
      </View>
      {(full || taken) && <Text accessibilityLiveRegion="polite" style={[TYPE.caption, { color: colors.textColor2 }]}>
        {copy(full ? 'presets_full' : 'preset_exists')}</Text>}
    </View>}
    <ContextMenu visible={!!menuItem} anchorRef={{ current: anchors.current[menu] }} themeColors={colors}
      accessibilityLabel={menuItem ? copy('preset_actions', { name: menuItem.name }) : undefined}
      items={menuItem ? menuItems(menuItem) : []} onClose={() => setMenu(null)} />
  </View>;
}

const styles = StyleSheet.create({
  section: { gap: 12 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: TILE_GAP },
  editor: { gap: SPACE.sm },
  input: { minHeight: 44, paddingHorizontal: SPACE.md, borderRadius: RADIUS.control, borderWidth: StyleSheet.hairlineWidth },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: SPACE.sm },
});
