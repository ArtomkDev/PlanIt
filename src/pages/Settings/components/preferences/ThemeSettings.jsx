import { orbitEnabled } from '../../../../config/storeEdition.cjs';
import React, { useCallback, useRef, useState } from 'react';
import SelectionButton from '../../../../components/ui/SelectionButton';
import { StyleSheet, Text, View, Platform } from 'react-native';
import { useFocusEffect, usePreventRemove } from '@react-navigation/native';
import { PencilSimple, Check, Snowflake } from 'phosphor-react-native';
import themes, { isCustomPalette, isPremiumAccent, orbitThemes, premiumThemes, themePalette, winterThemes } from '../../../../config/themes';
import { useScheduleActions, useScheduleData, useScheduleLayout } from '../../../../context/ScheduleProvider';
import useAppTheme from '../../../../hooks/useAppTheme';
import SettingsScreenLayout from '../../../../layouts/SettingsScreenLayout';
import { useSettingsPresentation } from '../../../../layouts/SettingsPresentationContext';
import AdvancedColorPicker from '../../../../components/ui/AdvancedColorPicker';
import AppButton from '../../../../components/ui/AppButton';
import AppSwitch from '../../../../components/ui/AppSwitch';
import SectionLabel from '../../../../components/ui/SectionLabel';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { OrbitIcon } from '../../../../components/ui/BrandIcons';
import { useAccountAccess } from '../../AccountAccessContext';
import AppearanceEditor, { ThemePreview } from './AppearanceEditor';
import ThemePresets from './ThemePresets';
import { TILE_GAP, ThemeTile, useTileGrid } from './ThemeTile';
import { t } from '../../../../utils/i18n';
import { triggerHaptic } from '../../../../utils/haptics';
import { isIOSLiquidGlassRuntimeSupported } from '../../../../utils/iosGlass';

const MODE_KEYS = ['light', 'dark', 'oled'];
const ORBIT_KEYS = Object.keys(orbitThemes);
const WINTER_KEYS = Object.keys(winterThemes);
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
const isNamedTheme = value => typeof value === 'string' && Object.hasOwn(premiumThemes, value);
const resolvedTheme = (mode, accent) => {
  const colors = themes.getColors(mode, accent);
  return [colors.accentColor, colors.backgroundColor, colors.backgroundColor2, colors.textColor, colors.borderColor,
    colors.buttonColor, colors.radius, colors.buttonRadius, colors.landscape].join(':').toLowerCase();
};

export default function ThemeSettings({ route, navigation }) {
  const { global, lang, savedAccent, accentPreview, canEditPremiumAppearance: canEdit } = useScheduleData();
  const { loading: accessLoading, checkingAccess } = useAccountAccess();
  const { dialog, registerUnsavedChanges, warnUnsavedChanges } = useSettingsPresentation();
  const { setGlobalDraft, setAccentPreview } = useScheduleActions();
  const { orbitAnimations, setOrbitAnimations } = useScheduleLayout();
  const { mode, colors } = useAppTheme();
  const usesChangesBar = !!dialog;
  const accent = global?.theme?.[1] || 'blue';
  const animationLabel = t('settings.theme_screen.orbit_animations', lang);
  const blurEnabled = global?.blur ?? true;
  const supportsLiquidGlass = isIOSLiquidGlassRuntimeSupported();
  const liquidGlassEnabled = blurEnabled && (global?.liquidGlass ?? true);
  const [pickerVisible, setPickerVisible] = useState(false);
  const customColorRef = useRef(null);
  const scrollRef = useRef(null);
  const scrolledToStudio = useRef(route?.params?.panel !== 'cards');
  const [lockedTheme, setLockedTheme] = useState(() => (isNamedTheme(route?.params?.preset) ? route.params.preset : null));
  const [paletteWidth, setPaletteWidth] = useState(0);
  const orbitGrid = useTileGrid(ORBIT_KEYS.length);
  const paletteColumns = getPaletteColumns(paletteWidth);
  const hasUnsavedChanges = usesChangesBar && accentPreview != null;
  const accentValue = colors.accentColor;
  const selectedColor = COLOR_KEYS.includes(accent) ? accent
    : COLOR_KEYS.find(key => themes.accentColors[key].toLowerCase() === accentValue.toLowerCase());
  const colorLabel = isNamedTheme(accent) ? t('premium.' + accent, lang)
    : selectedColor ? t(`settings.theme_screen.colors.${selectedColor}`, lang)
      : t('settings.theme_screen.custom_color', lang);

  // A standard accent keeps a "system" mode setting; Orbit palettes are saved with the mode on screen.
  const modeFor = (prev, next) => (isPremiumAccent(next) ? mode : prev.theme?.[0] || mode);
  const resetColor = useCallback(() => {
    setPickerVisible(false);
    setAccentPreview(null);
  }, [setAccentPreview]);
  const saveColor = useRef(null);
  saveColor.current = () => {
    if (!hasUnsavedChanges) return;
    setGlobalDraft(prev => ({ ...prev, theme: [modeFor(prev, accentPreview), accentPreview] }));
    resetColor();
  };

  usePreventRemove(hasUnsavedChanges, () => warnUnsavedChanges?.());
  useFocusEffect(useCallback(() => resetColor, [resetColor]));
  useFocusEffect(useCallback(() => {
    if (!hasUnsavedChanges || !registerUnsavedChanges) return undefined;
    return registerUnsavedChanges({ save: () => saveColor.current(), reset: resetColor });
  }, [hasUnsavedChanges, registerUnsavedChanges, resetColor]));

  // Orbit changes build on the saved theme, so a color still waiting in the changes bar is settled first.
  const guard = action => (hasUnsavedChanges ? warnUnsavedChanges?.() : action());
  const sameTheme = (a, b) => resolvedTheme(mode, a) === resolvedTheme(mode, b);
  // On an Orbit theme a new accent keeps its background, surfaces and corners; buttons follow the accent unless set apart.
  const withAccent = color => {
    if (!canEdit || !isPremiumAccent(savedAccent)) return color;
    const palette = themePalette(mode, savedAccent);
    const hex = themes.accentColors[color] || color;
    const button = palette.button.toLowerCase() === palette.accent.toLowerCase() ? hex : palette.button;
    return { ...palette, accent: hex, button };
  };
  // A mode keeps the current accent. A custom Orbit palette also keeps its buttons, corners and outlines,
  // and takes the mode's own background, surfaces and text.
  const forMode = (value, nextMode) => {
    if (canEdit && isCustomPalette(value)) {
      const { text, landscape, ...palette } = value;
      return { ...palette, background: themes[nextMode].backgroundColor, surface: themes[nextMode].backgroundColor2 };
    }
    return isPremiumAccent(value) ? themes.getColors(mode, value).accentColor : value;
  };

  const selectMode = (nextMode) => {
    const selected = mode === nextMode && !isNamedTheme(savedAccent);
    triggerHaptic(selected ? 'selection' : 'success');
    if (selected) return;
    setGlobalDraft(prev => ({ ...prev, theme: [nextMode, forMode(prev.theme?.[1] || savedAccent, nextMode)] }));
  };
  const selectOrbitTheme = (key) => {
    triggerHaptic('selection');
    if (!canEdit) {
      setLockedTheme(current => (current === key ? null : key));
      return;
    }
    if (savedAccent === key) return;
    guard(() => setGlobalDraft(prev => ({ ...prev, theme: [premiumThemes[key].mode, key] })));
  };
  const selectColor = (key) => {
    const next = withAccent(key);
    const unchanged = sameTheme(next, savedAccent);
    triggerHaptic(sameTheme(next, accent) ? 'selection' : 'success');
    if (!usesChangesBar) {
      setAccentPreview(null);
      if (!unchanged) setGlobalDraft(prev => ({ ...prev, theme: [modeFor(prev, next), next] }));
      return;
    }
    setAccentPreview(unchanged ? null : next);
  };
  const previewCustomColor = (hex) => {
    const next = withAccent(hex.toLowerCase());
    setAccentPreview(current => {
      if (sameTheme(next, savedAccent)) return null;
      return current != null && sameTheme(next, current) ? current : next;
    });
  };
  const saveCustomColor = (hex) => {
    const next = withAccent(hex.toLowerCase());
    setPickerVisible(false);
    setAccentPreview(null);
    if (!sameTheme(next, savedAccent)) setGlobalDraft(prev => ({ ...prev, theme: [modeFor(prev, next), next] }));
  };
  const toggleOrbitAnimations = (enabled) => {
    triggerHaptic(enabled ? 'toggleOn' : 'toggleOff');
    setOrbitAnimations(enabled);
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
  const showPremium = () => navigation.popTo('Premium');
  const renderThemes = (keys, grid) => <>
    <View style={[styles.tiles, grid && styles.wrap]} onLayout={grid?.onLayout}>
      {keys.map(key => (
        <ThemeTile key={key} label={t('premium.' + key, lang)} colors={colors}
          style={grid?.tileStyle ?? styles.modeTile} animate={orbitAnimations}
          sample={themes.getColors(premiumThemes[key].mode, key)} selected={accent === key}
          highlighted={!canEdit && lockedTheme === key} locked={!canEdit}
          onPress={() => selectOrbitTheme(key)} />
      ))}
    </View>
    {!canEdit && keys.includes(lockedTheme) && <>
      <ThemePreview title={t('premium.' + lockedTheme, lang)} lang={lang} animate={orbitAnimations}
        preview={themes.getColors(premiumThemes[lockedTheme].mode, lockedTheme)} />
      <AppButton fullWidth icon={OrbitIcon} variant="tinted" color={colors.accentTextColor} loading={accessLoading || checkingAccess}
        label={t('premium.unlock_theme', lang)} themeColors={colors} onPress={showPremium} />
    </>}
  </>;
  const scrollToStudio = ({ nativeEvent }) => {
    if (scrolledToStudio.current) return;
    scrolledToStudio.current = true;
    scrollRef.current?.scrollTo?.({ y: nativeEvent.layout.y, animated: false });
  };

  return (
    <SettingsScreenLayout wideContent scrollRef={scrollRef}>
      <View style={styles.container}>
        <View style={styles.section}>
          <SectionLabel themeColors={colors}>{t('settings.theme_screen.mode_title', lang)}</SectionLabel>
          <View style={styles.tiles}>
            {MODE_KEYS.map(key => (
              <ThemeTile key={key} label={t(`settings.theme_screen.modes.${key}`, lang)} colors={colors} style={styles.modeTile}
                sample={themes.getColors(key, forMode(accent, key))} selected={mode === key && !isNamedTheme(accent)}
                onPress={() => selectMode(key)} />
            ))}
          </View>
        </View>

        {orbitEnabled && <>
          <View style={styles.section}>
            <View style={[styles.sectionHeader, styles.orbitHeader]}>
              <View style={styles.sectionHeader}>
                <OrbitIcon size={18} color={colors.accentTextColor} />
                <SectionLabel themeColors={colors}>{t('premium.themes', lang)}</SectionLabel>
              </View>
              <View style={styles.sectionHeader}>
                <Text style={[styles.animationLabel, { color: colors.textColor2 }]}>{animationLabel}</Text>
                <AppSwitch testID="orbit-animations-switch" size="small" accessibilityLabel={animationLabel}
                  value={orbitAnimations} onValueChange={toggleOrbitAnimations} themeColors={colors} />
              </View>
            </View>
            {renderThemes(ORBIT_KEYS, orbitGrid)}
          </View>

          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Snowflake size={18} color={colors.accentTextColor} />
              <SectionLabel themeColors={colors}>{t('premium.winter_series', lang)}</SectionLabel>
            </View>
            {renderThemes(WINTER_KEYS)}
          </View>
        </>}

        {canEdit && <ThemePresets colors={colors} mode={mode} lang={lang} guard={guard} animate={orbitAnimations} />}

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
                    const selected = selectedColor === key;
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

        {orbitEnabled && <AppearanceEditor colors={colors} mode={mode} lang={lang} canEdit={canEdit} guard={guard} animate={orbitAnimations}
          onShowPremium={showPremium} onLayout={scrollToStudio} />}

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
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  orbitHeader: { flexWrap: 'wrap', justifyContent: 'space-between' },
  animationLabel: { fontSize: 13, lineHeight: 19 },
  flexTitle: { flex: 1 },
  colorName: { maxWidth: '48%', flexShrink: 1, fontSize: 13, lineHeight: 19, textAlign: 'right' },
  tiles: { flexDirection: 'row', gap: TILE_GAP },
  wrap: { flexWrap: 'wrap' },
  focusOutline: { outlineStyle: 'solid', outlineWidth: 2, outlineOffset: 2 },
  modeTile: { flex: 1 },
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
