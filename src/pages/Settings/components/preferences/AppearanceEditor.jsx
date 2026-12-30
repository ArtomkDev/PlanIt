import React, { useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { ArrowCounterClockwise, Check, SlidersHorizontal, Trash } from 'phosphor-react-native';
import ThemeLandscape from '../../../../components/ThemeLandscape';
import AdvancedColorPicker from '../../../../components/ui/AdvancedColorPicker';
import SectionLabel from '../../../../components/ui/SectionLabel';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { buttonRadii, isCustomPalette, themeBorders, themePalette, themeRadii } from '../../../../config/themes';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { useScheduleActions, useScheduleData } from '../../../../context/ScheduleProvider';
import { clearStudyBackgrounds } from '../../../../services/studyBackground';
import { t } from '../../../../utils/i18n';
import { triggerHaptic } from '../../../../utils/haptics';
import { Choice, ChoicePanel } from './AppearanceChoice';
import BackgroundPhotoEditor from './BackgroundPhotoEditor';

const cards = ['default', 'plain', 'framed'];
const widgets = ['default', 'ocean', 'plum'];
const colorFields = ['background', 'surface', 'text', 'button'];
const borders = Object.keys(themeBorders);

export function ThemePreview({ title, preview, lesson = 'default', task = 'default', lang, animate }) {
  const radius = preview.radius ?? RADIUS.card;
  const buttonRadius = preview.buttonRadius ?? radius;
  return <View accessible={false} style={[styles.preview, { backgroundColor: preview.backgroundColor, borderColor: preview.borderColor }]}>
    <ThemeLandscape name={preview.landscape} style={styles.previewLandscape} animate={animate} />
    {!!title && <Text style={[TYPE.label, { color: preview.accentTextColor }]}>{title}</Text>}
    {[['class', lesson], ['task', task]].map(([key, style], index) => {
      const color = index ? preview.textColor : preview.textOnAccent;
      return <View key={key} style={[styles.card, {
        backgroundColor: index ? preview.backgroundColor2 : preview.accentColor, borderRadius: radius,
        borderWidth: style === 'framed' ? 2 : index ? StyleSheet.hairlineWidth : 0,
        borderColor: style === 'framed' ? color : preview.borderColor,
      }]}>
        {style !== 'plain' && <View style={[styles.ring, { borderColor: color }]} />}
        <Text style={[TYPE.subtitle, { color }]}>{t('premium.preview_' + key, lang)}</Text>
        {!!index && <Text style={[TYPE.caption, { color: preview.textColor2 }]}>{t('premium.sample_class', lang)}</Text>}
      </View>;
    })}
    <View style={[styles.sampleButton, { backgroundColor: preview.buttonColor ?? preview.accentColor, borderRadius: buttonRadius }]}>
      <Check weight="bold" size={16} color={preview.textOnButton ?? preview.textOnAccent} />
      <Text style={[TYPE.label, { color: preview.textOnButton ?? preview.textOnAccent }]}>{t('premium.preview_button', lang)}</Text>
    </View>
  </View>;
}

// Orbit adds colors, corners, outlines, card styles and a photo on top of whichever theme is selected.
export default function AppearanceEditor({ colors, mode, lang, canEdit, guard, onShowPremium, onLayout, animate }) {
  const { user, global } = useScheduleData();
  const { setGlobalDraft } = useScheduleActions();
  const uid = user?.uid;
  const copy = key => t('premium.' + key, lang);
  const accent = global?.theme?.[1];
  const palette = themePalette(mode, accent);
  const custom = isCustomPalette(accent);
  const shown = { ...palette, text: palette.text ?? colors.textColor };
  const lesson = global?.appearance?.lesson ?? 'default';
  const task = global?.appearance?.task ?? 'default';
  const widget = global?.widgetStyle ?? 'default';
  const anchors = { background: useRef(null), surface: useRef(null), text: useRef(null), button: useRef(null) };
  const [picker, setPicker] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const photos = !!global?.appearance?.background || !!Object.keys(global?.appearance?.screenBackgrounds ?? {}).length;
  const adjusted = custom && (colors.backgroundColor.toLowerCase() !== palette.background.toLowerCase()
    || colors.backgroundColor2.toLowerCase() !== palette.surface.toLowerCase()
    || (!!palette.text && colors.textColor.toLowerCase() !== palette.text.toLowerCase()));

  // Without Orbit the photos can only be removed, all at once.
  const clearPhotos = async () => {
    if (!uid || busy) return;
    setBusy(true);
    setError(false);
    try {
      await clearStudyBackgrounds(uid);
      setGlobalDraft(previous => ({ ...previous, appearance: {
        ...previous.appearance, background: null, screenBackgrounds: null,
      } }));
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  const changePalette = patch => guard(() => {
    triggerHaptic('selection');
    setGlobalDraft(previous => ({ ...previous, theme: [mode, { ...themePalette(mode, previous.theme?.[1]), ...patch }] }));
  });
  const changeStyle = (key, value) => guard(() => {
    triggerHaptic('selection');
    setGlobalDraft(previous => key === 'widget'
      ? { ...previous, widgetStyle: value }
      : { ...previous, appearance: { ...previous.appearance, [key]: value } });
  });
  const resetColors = () => guard(() => {
    triggerHaptic('success');
    setGlobalDraft(previous => ({ ...previous, theme: [mode, themePalette(mode, previous.theme?.[1]).accent] }));
  });

  const cardOption = key => copy('card_' + key);
  const widgetOption = key => t('widget.style_' + key, lang);
  const savedStyles = [['lesson', lesson, copy('class_style'), cardOption], ['task', task, copy('task_style'), cardOption],
    ['widget', widget, t('widget.style', lang), widgetOption]].filter(([key]) => key !== 'widget' || Platform.OS !== 'web');

  if (!canEdit) {
    const leftovers = savedStyles.filter(([, value]) => value !== 'default');
    return <View style={styles.section} onLayout={onLayout}>
      <SettingsGroup themeColors={colors}>
        <SettingsRow icon={SlidersHorizontal} label={copy('studio')} desc={copy('themes_hint')} value={copy('compare_paid')}
          themeColors={colors} onPress={onShowPremium} />
        {leftovers.map(([key, , label]) => <SettingsRow key={key} icon={ArrowCounterClockwise} label={copy('reset_style')}
          desc={label} themeColors={colors} showCaret={false} onPress={() => changeStyle(key, 'default')} />)}
        {photos && <SettingsRow icon={Trash} label={copy('no_photos')} themeColors={colors} showCaret={false}
          disabled={busy} onPress={clearPhotos} />}
      </SettingsGroup>
      {error && <Text accessibilityRole="alert" style={[TYPE.caption, { color: colors.dangerColor }]}>{copy('photo_error')}</Text>}
    </View>;
  }

  return <View style={styles.section} onLayout={onLayout}>
    <SectionLabel themeColors={colors}>{copy('studio')}</SectionLabel>
    <ThemePreview preview={colors} lesson={lesson} task={task} lang={lang} animate={animate} />

    <SectionLabel themeColors={colors} style={styles.subsection}>{copy('colors')}</SectionLabel>
    <SettingsGroup themeColors={colors}>
      {colorFields.map(key => <SettingsRow key={key} ref={anchors[key]} label={copy('color_' + key)}
        value={shown[key].toUpperCase()} valuePosition="below" themeColors={colors}
        accessibilityLabel={copy('color_' + key) + ': ' + shown[key].toUpperCase()}
        accessibilityState={{ expanded: picker === key }}
        rightContent={<View style={[styles.swatch, { backgroundColor: shown[key], borderColor: colors.borderColor }]} />}
        onPress={() => guard(() => setPicker(key))} />)}
      {custom && <SettingsRow icon={ArrowCounterClockwise} label={copy('reset_colors')} themeColors={colors} showCaret={false}
        onPress={resetColors} />}
    </SettingsGroup>
    {adjusted && <Text accessibilityLiveRegion="polite" style={[TYPE.caption, { color: colors.textColor2 }]}>{copy('contrast')}</Text>}

    <SectionLabel themeColors={colors} style={styles.subsection}>{copy('shape')}</SectionLabel>
    <ChoicePanel colors={colors}>
      <Choice label={copy('radius')} values={themeRadii} selected={palette.radius} option={value => copy('radius_' + value)}
        colors={colors} onSelect={radius => changePalette({ radius })} />
      <Choice label={copy('button_radius')} values={buttonRadii} selected={palette.buttonRadius ?? palette.radius}
        option={value => copy('radius_' + value)} colors={colors} onSelect={buttonRadius => changePalette({ buttonRadius })} />
      <Choice label={copy('borders')} values={borders} selected={palette.borders ?? 'standard'}
        option={value => copy('borders_' + value)} colors={colors} onSelect={value => changePalette({ borders: value })} />
    </ChoicePanel>

    <SectionLabel themeColors={colors} style={styles.subsection}>{copy('cards')}</SectionLabel>
    <ChoicePanel colors={colors}>
      {savedStyles.map(([key, value, label, option]) => <Choice key={key} label={label} values={key === 'widget' ? widgets : cards}
        selected={value} option={option} colors={colors} onSelect={next => changeStyle(key, next)} />)}
    </ChoicePanel>

    <SectionLabel themeColors={colors} style={styles.subsection}>{copy('photo_title')}</SectionLabel>
    <BackgroundPhotoEditor colors={colors} lang={lang} guard={guard} />

    {picker && <AdvancedColorPicker visible initialColor={shown[picker]} anchorRef={anchors[picker]}
      onSave={value => { changePalette({ [picker]: value }); setPicker(null); }} onClose={() => setPicker(null)} />}
  </View>;
}

const styles = StyleSheet.create({
  section: { gap: SPACE.md },
  subsection: { marginTop: SPACE.sm },
  swatch: { width: 30, height: 30, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth },
  preview: { padding: SPACE.lg, borderRadius: RADIUS.surface, gap: SPACE.sm, overflow: 'hidden', borderWidth: 1 },
  previewLandscape: { maxHeight: 60 },
  card: { padding: SPACE.md, overflow: 'hidden', gap: 2 },
  ring: { position: 'absolute', width: 64, height: 64, borderWidth: 12, right: -10, top: -16, opacity: 0.12, borderRadius: 32 },
  sampleButton: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm, gap: SPACE.sm, alignSelf: 'flex-end' },
});
