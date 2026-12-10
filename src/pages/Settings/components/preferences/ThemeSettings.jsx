import React, { useCallback, useRef, useState } from 'react';
import SelectionButton from '../../../../components/ui/SelectionButton';
import { StyleSheet, Text, View, Platform } from 'react-native';
import { useFocusEffect, usePreventRemove } from '@react-navigation/native';
import { PencilSimple, Check } from 'phosphor-react-native';
import themes from '../../../../config/themes';
import { useScheduleActions, useScheduleData } from '../../../../context/ScheduleProvider';
import useAppTheme from '../../../../hooks/useAppTheme';
import SettingsScreenLayout from '../../../../layouts/SettingsScreenLayout';
import { useSettingsPresentation } from '../../../../layouts/SettingsPresentationContext';
import AdvancedColorPicker from '../../../../components/ui/AdvancedColorPicker';
import AppSwitch from '../../../../components/ui/AppSwitch';
import SectionLabel from '../../../../components/ui/SectionLabel';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { t } from '../../../../utils/i18n';
import { triggerHaptic } from '../../../../utils/haptics';
import { isIOSLiquidGlassRuntimeSupported } from '../../../../utils/iosGlass';

const MODE_KEYS = ['light', 'dark', 'oled'];
const COLOR_KEYS = Object.keys(themes.accentColors);
const PALETTE_SWATCH = 48;
const PALETTE_MIN_GAP = 8;
const PALETTE_PADDING = 16;
// Rows that divide the palette evenly, widest first: a wide dialog shows two rows of twelve.
const PALETTE_COLUMNS = [12, 8, 6, 4].filter(columns => COLOR_KEYS.length % columns === 0);
const getPaletteColumns = (width) => {
  // Until the palette is measured it takes a phone's six columns, so the first frame is not a tall one.
  if (!width) return 6;
  const fitting = PALETTE_COLUMNS.find(columns => columns * PALETTE_SWATCH + (columns - 1) * PALETTE_MIN_GAP <= width - 2 * PALETTE_PADDING);
  return fitting || PALETTE_COLUMNS[PALETTE_COLUMNS.length - 1];
};

export default function ThemeSettings() {
  const { global, lang, savedAccent, accentPreview } = useScheduleData();
  const { dialog, registerUnsavedChanges, warnUnsavedChanges } = useSettingsPresentation();
  const { setGlobalDraft, setAccentPreview } = useScheduleActions();
  const { mode, colors } = useAppTheme();
  const usesChangesBar = !!dialog;
  const accent = global?.theme?.[1] || 'blue';
  const blurEnabled = global?.blur ?? true;
  const supportsLiquidGlass = isIOSLiquidGlassRuntimeSupported();
  const liquidGlassEnabled = blurEnabled && (global?.liquidGlass ?? true);
  const [pickerVisible, setPickerVisible] = useState(false);
  const customColorRef = useRef(null);
  const [paletteWidth, setPaletteWidth] = useState(0);
  const paletteColumns = getPaletteColumns(paletteWidth);
  const hasUnsavedChanges = usesChangesBar && accentPreview != null;
  const accentValue = colors.accentColor;
  const isCustomColor = !COLOR_KEYS.includes(accent);
  const colorLabel = isCustomColor
    ? t('settings.theme_screen.custom_color', lang)
    : t(`settings.theme_screen.colors.${accent}`, lang);

  const resetColor = useCallback(() => {
    setPickerVisible(false);
    setAccentPreview(null);
  }, [setAccentPreview]);
  const saveColor = useRef(null);
  saveColor.current = () => {
    if (!hasUnsavedChanges) return;
    setGlobalDraft(prev => ({ ...prev, theme: [prev.theme?.[0] || mode, accentPreview] }));
    resetColor();
  };

  usePreventRemove(hasUnsavedChanges, () => warnUnsavedChanges?.());
  useFocusEffect(useCallback(() => resetColor, [resetColor]));
  useFocusEffect(useCallback(() => {
    if (!hasUnsavedChanges || !registerUnsavedChanges) return undefined;
    return registerUnsavedChanges({ save: () => saveColor.current(), reset: resetColor });
  }, [hasUnsavedChanges, registerUnsavedChanges, resetColor]));

  const selectMode = (nextMode) => {
    triggerHaptic(mode === nextMode ? 'selection' : 'success');
    if (mode === nextMode) return;
    setGlobalDraft(prev => ({ ...prev, theme: [nextMode, prev.theme?.[1] || savedAccent] }));
  };
  const selectColor = (nextColor) => {
    triggerHaptic(accent === nextColor ? 'selection' : 'success');
    if (!usesChangesBar) {
      setAccentPreview(null);
      if (nextColor !== savedAccent) {
        setGlobalDraft(prev => ({ ...prev, theme: [prev.theme?.[0] || mode, nextColor] }));
      }
      return;
    }
    setAccentPreview(nextColor === savedAccent ? null : nextColor);
  };
  const previewCustomColor = (hex) => {
    const savedHex = themes.getColors(mode, savedAccent).accentColor.toLowerCase();
    const nextHex = hex.toLowerCase();
    setAccentPreview(current => {
      if (nextHex === savedHex) return null;
      const currentHex = themes.accentColors[current] || current;
      return nextHex === currentHex?.toLowerCase() ? current : nextHex;
    });
  };
  const saveCustomColor = (hex) => {
    const savedHex = themes.getColors(mode, savedAccent).accentColor.toLowerCase();
    const nextHex = hex.toLowerCase();
    setPickerVisible(false);
    setAccentPreview(null);
    if (nextHex !== savedHex) {
      setGlobalDraft(prev => ({ ...prev, theme: [prev.theme?.[0] || mode, nextHex] }));
    }
  };
  const toggleBlur = (enabled) => {
    triggerHaptic(enabled ? 'toggleOn' : 'toggleOff');
    setGlobalDraft(prev => ({
      ...prev,
      blur: enabled,
      ...(supportsLiquidGlass && !enabled ? { liquidGlass: false } : null),
    }));
  };
  const toggleLiquidGlass = (enabled) => {
    if (!blurEnabled) return;
    triggerHaptic(enabled ? 'toggleOn' : 'toggleOff');
    setGlobalDraft(prev => ({ ...prev, liquidGlass: enabled }));
  };

  return (
    <SettingsScreenLayout wideContent>
      <View style={styles.container}>
        <View style={styles.section}>
          <SectionLabel themeColors={colors}>{t('settings.theme_screen.mode_title', lang)}</SectionLabel>
          <View style={styles.modes}>
            {MODE_KEYS.map(key => {
              const selected = mode === key;
              const sample = themes.getColors(key, accent);
              return (
                <SelectionButton key={key} accessibilityRole="radio"
                  accessibilityLabel={t(`settings.theme_screen.modes.${key}`, lang)}
                  accessibilityState={{ checked: selected, selected }} aria-checked={selected} aria-selected={selected} onPress={() => selectMode(key)}
                  style={({ pressed, focused }) => [styles.modeOption, {
                    borderColor: selected ? colors.accentColor : colors.borderColor,
                    opacity: pressed ? 0.7 : 1,
                  }, Platform.OS === 'web' && focused && [styles.focusOutline, { outlineColor: colors.textColor }]]}>
                  <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden
                    style={[styles.modeSample, { backgroundColor: sample.backgroundColor, borderColor: sample.borderColor }]}>
                    <View style={styles.sampleToolbar}>
                      <View style={[styles.sampleAvatar, { backgroundColor: sample.accentColor }]} />
                      <View style={[styles.sampleHeading, { backgroundColor: sample.textColor }]} />
                      <View style={[styles.sampleAction, { backgroundColor: sample.textColor3 }]} />
                    </View>
                    <View style={[styles.sampleLesson, { backgroundColor: sample.accentColor }]}>
                      <View style={[styles.sampleLessonTitle, { backgroundColor: sample.textOnAccent }]} />
                      <View style={[styles.sampleLessonDetail, { backgroundColor: sample.textOnAccent }]} />
                    </View>
                    <View style={[styles.sampleNextLesson, { backgroundColor: sample.backgroundColor2, borderColor: sample.borderColor }]}>
                      <View style={[styles.sampleNextTitle, { backgroundColor: sample.textColor2 }]} />
                    </View>
                  </View>
                  <View style={styles.modeLabelRow}>
                    <Text style={[styles.modeLabel, { color: colors.textColor }]}>{t(`settings.theme_screen.modes.${key}`, lang)}</Text>
                    <View style={[styles.radio, { borderColor: selected ? colors.accentColor : colors.textColor3 }]}>
                      {selected && <View style={[styles.radioDot, { backgroundColor: colors.accentColor }]} />}
                    </View>
                  </View>
                </SelectionButton>
              );
            })}
          </View>
        </View>

        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <SectionLabel themeColors={colors} style={styles.flexTitle}>{t('settings.theme_screen.accent_title', lang)}</SectionLabel>
            <Text style={[styles.colorName, { color: colors.textColor2 }]}>{colorLabel}</Text>
          </View>
          <View style={[styles.paletteSurface, { backgroundColor: colors.backgroundColor2, borderColor: colors.borderColor }]}>
            <View style={styles.palette} onLayout={event => setPaletteWidth(event.nativeEvent.layout.width)}>
              {Array.from({ length: COLOR_KEYS.length / paletteColumns }, (_, row) => (
                <View key={row} style={styles.paletteRow}>
                  {COLOR_KEYS.slice(row * paletteColumns, (row + 1) * paletteColumns).map(key => {
                const selected = accent === key;
                return (
                  <SelectionButton key={key} accessibilityRole="radio"
                    accessibilityLabel={t(`settings.theme_screen.colors.${key}`, lang)}
                    accessibilityState={{ checked: selected, selected }} aria-checked={selected} aria-selected={selected} onPress={() => selectColor(key)}
                    style={({ pressed, focused }) => [styles.colorOption, { opacity: pressed ? 0.6 : 1 },
                      Platform.OS === 'web' && focused && [styles.focusOutline, { outlineColor: colors.textColor }]]}>
                    <View style={[styles.swatchRing, { borderColor: selected ? colors.accentColor : 'transparent' }]}>
                      <View style={[styles.swatch, { backgroundColor: themes.accentColors[key] }]}>
                        {selected && <Check size={18} color={colors.textOnAccent} weight="bold" />}
                      </View>
                    </View>
                  </SelectionButton>
                );
              })}
                </View>
              ))}
            </View>
            <View style={[styles.divider, { backgroundColor: colors.borderColor }]} />
            <SettingsRow ref={customColorRef} label={t('settings.theme_screen.custom_color', lang)} value={accentValue.toUpperCase()}
              valuePosition="below" icon={PencilSimple} themeColors={colors}
              accessibilityLabel={`${t('settings.theme_screen.custom_color', lang)}: ${accentValue.toUpperCase()}`}
              accessibilityState={{ expanded: pickerVisible }} aria-expanded={pickerVisible}
              rightContent={<View style={[styles.customSwatch, { backgroundColor: accentValue, borderColor: colors.borderColor }]} />}
              onPress={() => setPickerVisible(true)} />
          </View>
        </View>

        {Platform.OS !== 'android' && <SettingsGroup themeColors={colors}>
          <SettingsRow label={t('settings.theme_screen.blur_title', lang)}
            desc={t(`settings.theme_screen.${mode === 'oled' ? 'blur_desc_oled' : 'blur_desc_normal'}`, lang)}
            themeColors={colors} showCaret={false} skipHaptic accessibilityRole="switch"
            accessibilityState={{ checked: blurEnabled }} aria-checked={blurEnabled} rightContentPointerEvents="none" onPress={() => toggleBlur(!blurEnabled)}
            rightContent={<AppSwitch testID="theme-blur-switch" accessibilityLabel={t('settings.theme_screen.blur_title', lang)} value={blurEnabled}
              onValueChange={toggleBlur} themeColors={colors} interactive={false} />} />
          {supportsLiquidGlass && (
            <SettingsRow label={t('settings.theme_screen.liquid_glass_title', lang)}
              desc={t(blurEnabled ? 'settings.theme_screen.liquid_glass_desc' : 'settings.theme_screen.liquid_glass_requires_blur', lang)}
              themeColors={colors} showCaret={false} skipHaptic disabled={!blurEnabled} accessibilityRole="switch"
              accessibilityState={{ checked: liquidGlassEnabled, disabled: !blurEnabled }} aria-checked={liquidGlassEnabled} aria-disabled={!blurEnabled}
              rightContentPointerEvents="none" onPress={() => toggleLiquidGlass(!liquidGlassEnabled)}
              rightContent={<AppSwitch testID="theme-liquid-glass-switch" accessibilityLabel={t('settings.theme_screen.liquid_glass_title', lang)} value={liquidGlassEnabled}
                onValueChange={toggleLiquidGlass} disabled={!blurEnabled} themeColors={colors} interactive={false} />} />
          )}
        </SettingsGroup>}
      </View>

      <AdvancedColorPicker visible={pickerVisible} initialColor={accentValue} anchorRef={customColorRef}
        onChange={usesChangesBar ? previewCustomColor : undefined}
        onSave={usesChangesBar ? undefined : saveCustomColor}
        onClose={() => setPickerVisible(false)} />
    </SettingsScreenLayout>
  );
}

const styles = StyleSheet.create({
  container: { width: '100%', paddingHorizontal: 16, paddingTop: 4, gap: 28 },
  section: { gap: 12 },
  sectionHeader: { flexDirection: 'row', alignItems: 'baseline', gap: 12 },
  flexTitle: { flex: 1 },
  colorName: { maxWidth: '48%', flexShrink: 1, fontSize: 13, lineHeight: 19, textAlign: 'right' },
  modes: { flexDirection: 'row', gap: 10 },
  modeOption: { flex: 1, minWidth: 0, borderWidth: 2, borderRadius: 16, padding: 6 },
  focusOutline: { outlineStyle: 'solid', outlineWidth: 2, outlineOffset: 2 },
  modeSample: { height: 92, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, padding: 8, gap: 7 },
  sampleToolbar: { height: 10, flexDirection: 'row', alignItems: 'center', gap: 5 },
  sampleAvatar: { width: 8, height: 8, borderRadius: 3 },
  sampleHeading: { width: '42%', height: 3, borderRadius: 2, opacity: 0.8 },
  sampleAction: { width: 5, height: 5, borderRadius: 2, marginLeft: 'auto' },
  sampleLesson: { height: 30, borderRadius: 5, padding: 6, justifyContent: 'center', gap: 5 },
  sampleLessonTitle: { width: '80%', height: 4, borderRadius: 2, opacity: 0.9 },
  sampleLessonDetail: { width: '48%', height: 3, borderRadius: 2, opacity: 0.55 },
  sampleNextLesson: { height: 18, borderRadius: 4, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 6, justifyContent: 'center' },
  sampleNextTitle: { width: '64%', height: 3, borderRadius: 2, opacity: 0.7 },
  modeLabelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4, paddingHorizontal: 2, paddingTop: 10, paddingBottom: 4 },
  modeLabel: { flexShrink: 1, fontSize: 13, lineHeight: 19, fontWeight: '500' },
  radio: { width: 16, height: 16, borderWidth: 1.5, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 8, height: 8, borderRadius: 4 },
  paletteSurface: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, paddingTop: 14, overflow: 'hidden' },
  // Every row is full, so the squares spread evenly and a wide dialog shows the palette in two rows, not four.
  palette: { paddingHorizontal: PALETTE_PADDING, paddingBottom: 14, gap: 10 },
  paletteRow: { flexDirection: 'row', justifyContent: 'space-between' },
  colorOption: { width: PALETTE_SWATCH, height: PALETTE_SWATCH, borderRadius: 14 },
  swatchRing: { width: PALETTE_SWATCH, height: PALETTE_SWATCH, padding: 3, borderWidth: 2, borderRadius: 14 },
  swatch: { flex: 1, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  divider: { height: StyleSheet.hairlineWidth, marginHorizontal: 16 },
  customSwatch: { width: 30, height: 30, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth },
});
