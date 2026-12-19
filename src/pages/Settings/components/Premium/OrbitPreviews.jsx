import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Check } from 'phosphor-react-native';
import ClassPicture, { ClassPictureBackground } from '../../../../components/ClassPicture';
import SelectionButton from '../../../../components/ui/SelectionButton';
import { CLASS_PICTURE_PACKS } from '../../../../config/classPictures';
import { premiumThemes } from '../../../../config/themes';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { t } from '../../../../utils/i18n';
import { PicturePlum, ThemeArt } from './OrbitIllustrations';

export function OrbitPreview({ children, controls, background }) {
  return <View style={styles.frame}>
    <View style={[styles.stage, { backgroundColor: background }]}>
      <View style={styles.art} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {children}
      </View>
      {controls}
    </View>
  </View>;
}

const swatches = ['sakura', 'linen', 'lagoon', 'pine', 'midnight'];

export function PalettePreview({ lang, selected, onSelect }) {
  const { surface, accent } = premiumThemes[selected];
  const controls = <View style={[styles.strip, { backgroundColor: surface.backgroundColor2 }]}>
    {swatches.map(id => <SelectionButton key={id} accessibilityRole="radio"
      accessibilityState={{ checked: id === selected }} accessibilityLabel={t('premium.' + id, lang)}
      onPress={() => onSelect(id)} style={styles.target}>
      <View style={[styles.swatch, { backgroundColor: premiumThemes[id].accent }, id === selected && { borderColor: surface.textColor }]}>
        {id === selected && <Check size={15} color={surface.backgroundColor2} weight="bold" />}
      </View>
    </SelectionButton>)}
  </View>;
  return <OrbitPreview background={surface.backgroundColor3} controls={controls}>
    <ThemeArt accent={accent} />
  </OrbitPreview>;
}

const glass = CLASS_PICTURE_PACKS.find(pack => pack.id === 'glass');

export function PictureShowcase({ lang, colors, wide }) {
  const [selected, setSelected] = useState(glass.pictures[0]);
  const pack = t('schedule.lesson_editor.picture_packs.' + glass.id, lang);
  return <View style={[styles.showcase, wide && styles.wide,
    { backgroundColor: colors.backgroundColor2, borderColor: colors.borderColor }]}>
    <View style={[styles.scene, wide && styles.column]} pointerEvents="none"
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
      <View style={styles.mascot}><PicturePlum picture={selected.id} /></View>
      <View style={styles.example}>
        <ClassPictureBackground picture={selected} />
        <Text style={[TYPE.title, styles.subject]}>{t('premium.sample_class', lang)}</Text>
        <Text style={[TYPE.label, styles.room]}>{t('common.room_short', lang, { value: 204 })}</Text>
      </View>
    </View>
    <View style={[styles.details, wide && styles.column]}>
      <Text accessibilityRole="header" style={[TYPE.title, { color: colors.textColor }]}>
        {t('premium.compare_pictures', lang)}
      </Text>
      <Text style={[TYPE.body, { color: colors.textColor2 }]}>{t('premium.pictures_hint', lang, { pack })}</Text>
      <View style={styles.options} accessibilityRole="radiogroup" accessibilityLabel={pack}>
        {glass.pictures.map(picture => <SelectionButton key={picture.id} accessibilityRole="radio"
          accessibilityState={{ checked: picture === selected }}
          accessibilityLabel={t('schedule.lesson_editor.pictures.' + picture.id, lang)}
          onPress={() => setSelected(picture)}
          style={[styles.option, picture === selected && { borderColor: colors.textColor }]}>
          <View style={styles.tile}>
            <ClassPicture picture={picture} />
            {picture === selected && <View style={styles.check}><Check size={13} weight="bold" color="#15162C" /></View>}
          </View>
        </SelectionButton>)}
      </View>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  frame: { paddingHorizontal: SPACE.sm, paddingTop: SPACE.sm },
  stage: { width: '100%', aspectRatio: 1.85, minHeight: 166, maxHeight: 240, alignItems: 'center',
    borderRadius: RADIUS.control, overflow: 'hidden' },
  art: { width: '100%', flex: 1 },
  strip: { flexDirection: 'row', borderRadius: RADIUS.pill, width: '94%', maxWidth: 224, marginBottom: SPACE.sm, paddingHorizontal: 2 },
  target: { flex: 1, height: 44, alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: 'transparent',
    alignItems: 'center', justifyContent: 'center' },
  showcase: { padding: SPACE.lg, gap: SPACE.lg, borderWidth: StyleSheet.hairlineWidth, borderRadius: RADIUS.surface },
  wide: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-evenly', gap: SPACE.xl, paddingHorizontal: SPACE.xl },
  column: { flex: 1 },
  scene: { width: '100%', maxWidth: 400, alignSelf: 'center' },
  mascot: { height: 120, marginBottom: -12, zIndex: 1 },
  example: { overflow: 'hidden', borderRadius: RADIUS.card, minHeight: 96, padding: SPACE.lg, justifyContent: 'center', gap: SPACE.xs },
  subject: { color: '#FFFFFF' },
  room: { color: '#DEE6FF' },
  details: { width: '100%', alignSelf: 'center', gap: SPACE.sm, maxWidth: 400 },
  options: { flexDirection: 'row', marginTop: SPACE.xs, gap: SPACE.xs, maxWidth: 370 },
  option: { flex: 1, borderRadius: RADIUS.card, padding: 2, borderWidth: 2, borderColor: 'transparent' },
  tile: { width: '100%', aspectRatio: 2, minHeight: 40, overflow: 'hidden', borderRadius: RADIUS.control },
  check: { position: 'absolute', left: 5, top: 5, backgroundColor: '#FFFFFF', width: 18, height: 18,
    borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
});
