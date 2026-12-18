import React, { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { ArrowCounterClockwise, Check, ImageSquare, SlidersHorizontal, Trash } from 'phosphor-react-native';
import AdvancedColorPicker from '../../../../components/ui/AdvancedColorPicker';
import SectionLabel from '../../../../components/ui/SectionLabel';
import SelectionButton from '../../../../components/ui/SelectionButton';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { buttonRadii, isCustomPalette, themeBorders, themePalette, themeRadii } from '../../../../config/themes';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { useScheduleActions, useScheduleData } from '../../../../context/ScheduleProvider';
import {
  pickStudyBackground, readStudyBackground, saveStudyBackground, studyBackgroundLevels,
} from '../../../../services/studyBackground';
import { t } from '../../../../utils/i18n';
import { triggerHaptic } from '../../../../utils/haptics';

const cards = ['default', 'plain', 'framed'];
const widgets = ['default', 'ocean', 'plum'];
const colorFields = ['background', 'surface', 'text', 'button'];
const borders = Object.keys(themeBorders);

export function ThemePreview({ title, preview, lesson = 'default', task = 'default', lang }) {
  const radius = preview.radius ?? RADIUS.card;
  const buttonRadius = preview.buttonRadius ?? radius;
  return <View accessible={false} style={[styles.preview, { backgroundColor: preview.backgroundColor, borderColor: preview.borderColor }]}>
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

function Choice({ label, values, selected, option, colors, onSelect }) {
  return <View style={styles.choice}>
    <Text style={[TYPE.label, { color: colors.textColor }]}>{label}</Text>
    <View style={styles.options}>
      {values.map(value => {
        const checked = selected === value;
        return <SelectionButton key={value} accessibilityRole="radio" accessibilityLabel={label + ', ' + option(value)}
          accessibilityState={{ checked, selected: checked }} aria-checked={checked}
          onPress={() => { if (!checked) onSelect(value); }}
          style={[styles.option, {
            borderColor: checked ? colors.accentTextColor : colors.borderColor,
            backgroundColor: checked ? colors.accentSoft : colors.backgroundColor,
          }]}>
          <Text numberOfLines={1} style={[TYPE.caption, styles.center, { color: checked ? colors.accentTextColor : colors.textColor }]}>
            {option(value)}</Text>
        </SelectionButton>;
      })}
    </View>
  </View>;
}

function ChoicePanel({ colors, children }) {
  return <View style={[styles.panel, { backgroundColor: colors.backgroundColor2, borderColor: colors.borderColor }]}>{children}</View>;
}

// Orbit adds colors, corners, outlines, card styles and a photo on top of whichever theme is selected.
export default function AppearanceEditor({ colors, mode, lang, canEdit, guard, onShowPremium, onLayout }) {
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
  const photoLevel = global?.appearance?.photoLevel ?? 'medium';
  const anchors = { background: useRef(null), surface: useRef(null), text: useRef(null), button: useRef(null) };
  const [picker, setPicker] = useState(null);
  const [background, setBackground] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const mounted = useRef(false);
  const adjusted = custom && (colors.backgroundColor !== palette.background.toLowerCase()
    || colors.backgroundColor2 !== palette.surface.toLowerCase()
    || (!!palette.text && colors.textColor !== palette.text.toLowerCase()));

  useEffect(() => {
    mounted.current = true;
    if (uid && (canEdit || global?.appearance?.background)) readStudyBackground(uid).then(value => {
      if (mounted.current) setBackground(value);
    }).catch(() => { if (mounted.current) setError(true); });
    return () => { mounted.current = false; };
  }, [uid, canEdit, global?.appearance?.background]);

  const updatePhoto = async clear => {
    if (!uid || (!canEdit && !clear) || busy) return;
    setBusy(true);
    setError(false);
    try {
      const uri = clear ? null : await pickStudyBackground();
      if (!mounted.current || (!clear && !uri)) return;
      await saveStudyBackground(uid, uri);
      if (!mounted.current) return;
      setBackground(uri);
      setGlobalDraft(previous => ({ ...previous, appearance: {
        ...previous.appearance, background: clear ? null : Date.now(),
      } }));
    } catch {
      if (mounted.current) setError(true);
    } finally {
      if (mounted.current) setBusy(false);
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
        {!!background && <SettingsRow icon={Trash} label={copy('no_photo')} themeColors={colors} showCaret={false}
          disabled={busy} onPress={() => updatePhoto(true)} />}
      </SettingsGroup>
      {error && <Text accessibilityRole="alert" style={[TYPE.caption, { color: colors.dangerColor }]}>{copy('photo_error')}</Text>}
    </View>;
  }

  return <View style={styles.section} onLayout={onLayout}>
    <SectionLabel themeColors={colors}>{copy('studio')}</SectionLabel>
    <ThemePreview preview={colors} lesson={lesson} task={task} lang={lang} />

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
    <SettingsGroup themeColors={colors}>
      <SettingsRow icon={ImageSquare} label={copy('photo')} themeColors={colors} disabled={busy}
        accessibilityState={{ busy }} onPress={() => updatePhoto(false)} />
      {!!background && <SettingsRow icon={Trash} label={copy('no_photo')} themeColors={colors} showCaret={false}
        disabled={busy} onPress={() => updatePhoto(true)} />}
    </SettingsGroup>
    {!!background && <ChoicePanel colors={colors}>
      <Choice label={copy('photo_level')} values={studyBackgroundLevels} selected={photoLevel}
        option={value => copy('photo_level_' + value)} colors={colors} onSelect={value => changeStyle('photoLevel', value)} />
    </ChoicePanel>}
    {error && <Text accessibilityRole="alert" style={[TYPE.caption, { color: colors.dangerColor }]}>{copy('photo_error')}</Text>}

    {picker && <AdvancedColorPicker visible initialColor={shown[picker]} anchorRef={anchors[picker]}
      onSave={value => { changePalette({ [picker]: value }); setPicker(null); }} onClose={() => setPicker(null)} />}
  </View>;
}

const styles = StyleSheet.create({
  section: { gap: SPACE.md },
  subsection: { marginTop: SPACE.sm },
  panel: { gap: SPACE.lg, padding: SPACE.lg, borderRadius: RADIUS.surface, borderWidth: StyleSheet.hairlineWidth },
  choice: { gap: SPACE.sm },
  options: { flexDirection: 'row', gap: SPACE.sm },
  option: { flex: 1, minWidth: 0, paddingHorizontal: SPACE.xs, minHeight: 40, borderWidth: 1, borderRadius: RADIUS.control, justifyContent: 'center' },
  center: { textAlign: 'center' },
  swatch: { width: 30, height: 30, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth },
  preview: { padding: SPACE.lg, borderRadius: RADIUS.surface, gap: SPACE.sm, overflow: 'hidden', borderWidth: 1 },
  card: { padding: SPACE.md, overflow: 'hidden', gap: 2 },
  ring: { position: 'absolute', width: 64, height: 64, borderWidth: 12, right: -10, top: -16, opacity: 0.12, borderRadius: 32 },
  sampleButton: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm, gap: SPACE.sm, alignSelf: 'flex-end' },
});
