import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg from 'react-native-svg';
import { Check } from 'phosphor-react-native';
import ClassPicture, { ClassPictureBackground } from '../../../../components/ClassPicture';
import SelectionButton from '../../../../components/ui/SelectionButton';
import { getPreviewSource } from '../../../../config/appIconPreviews';
import { CLASS_PICTURE_PACKS } from '../../../../config/classPictures';
import { premiumThemes } from '../../../../config/themes';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { t } from '../../../../utils/i18n';
import { pictureScenes, themeScenes } from './OrbitBackdrops';
import { IconArt, PicturePaws, PicturePlum, ThemeArt } from './OrbitIllustrations';

export function OrbitPreview({ children, controls, gradient, Backdrop }) {
  return <LinearGradient colors={gradient} start={{ x: 0.35, y: 0 }} end={{ x: 0.65, y: 1 }} style={styles.stage}>
    {Backdrop && <View style={StyleSheet.absoluteFill} pointerEvents="none"
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
      <Svg width="100%" height="100%" viewBox="0 0 320 160" preserveAspectRatio="none">
        <Backdrop />
      </Svg>
    </View>}
    <View style={styles.art} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
      {children}
    </View>
    {controls}
  </LinearGradient>;
}

export function IconPreview() {
  return <OrbitPreview gradient={['#9683FF', '#C9A6FF', '#FFB3C7']}>
    <View style={styles.icons}>
      <IconArt />
      <Image source={getPreviewSource('jade')} style={[styles.icon, styles.jade]} />
      <Image source={getPreviewSource('fuji')} style={[styles.icon, styles.fuji]} />
      <Image source={getPreviewSource('prism')} style={[styles.icon, styles.prism]} />
    </View>
  </OrbitPreview>;
}

const swatches = Object.keys(themeScenes);

export function PalettePreview({ lang, selected, onSelect }) {
  const { surface, accent } = premiumThemes[selected];
  const controls = <View style={[styles.strip, { backgroundColor: surface.backgroundColor2 }]}
    accessibilityRole="radiogroup" accessibilityLabel={t('premium.themes', lang)}>
    {swatches.map(id => <SelectionButton key={id} accessibilityRole="radio"
      accessibilityState={{ checked: id === selected }} accessibilityLabel={t('premium.' + id, lang)}
      onPress={() => onSelect(id)} style={styles.target}>
      <View style={[styles.ring, id === selected && { borderColor: surface.textColor }]}>
        <LinearGradient colors={[themeScenes[id].gradient[0], premiumThemes[id].accent]}
          start={{ x: 0.15, y: 0 }} end={{ x: 0.85, y: 1 }} style={styles.swatch}>
          {id === selected && <Check size={16} color={surface.backgroundColor2} weight="bold" />}
        </LinearGradient>
      </View>
    </SelectionButton>)}
  </View>;
  return <OrbitPreview {...themeScenes[selected]} controls={controls}>
    <ThemeArt accent={accent} shade={surface.backgroundColor2} />
  </OrbitPreview>;
}

export const glassPack = CLASS_PICTURE_PACKS.find(pack => pack.id === 'glass');

export function PicturePreview({ lang, selected }) {
  return <OrbitPreview {...pictureScenes[selected.id]}>
    <View style={styles.mascot}><PicturePlum picture={selected.id} /></View>
    <View style={styles.sample}>
      <View style={styles.example}>
        <ClassPictureBackground picture={selected} />
        <Text maxFontSizeMultiplier={1.25} style={[TYPE.subtitle, styles.subject]}>{t('premium.sample_class', lang)}</Text>
        <Text maxFontSizeMultiplier={1.25} style={[TYPE.caption, styles.room]}>{t('common.room_short', lang, { value: 204 })}</Text>
      </View>
      <View style={styles.paws}><PicturePaws /></View>
    </View>
  </OrbitPreview>;
}

export function PictureOptions({ lang, colors, pack, selected, onSelect }) {
  return <View style={styles.options} accessibilityRole="radiogroup" accessibilityLabel={pack}>
    {glassPack.pictures.map(picture => <SelectionButton key={picture.id} accessibilityRole="radio"
      accessibilityState={{ checked: picture === selected }}
      accessibilityLabel={t('schedule.lesson_editor.pictures.' + picture.id, lang)}
      onPress={() => onSelect(picture)}
      style={[styles.option, picture === selected && { borderColor: colors.textColor }]}>
      <View style={styles.tile}>
        <ClassPicture picture={picture} />
        {picture === selected && <View style={styles.check}><Check size={13} weight="bold" color="#15162C" /></View>}
      </View>
    </SelectionButton>)}
  </View>;
}

const styles = StyleSheet.create({
  stage: { width: '100%', aspectRatio: 2, minHeight: 144, alignItems: 'center', overflow: 'hidden' },
  art: { width: '100%', flex: 1 },
  icons: { width: '100%', aspectRatio: 2, marginVertical: 'auto' },
  icon: { position: 'absolute', width: '22%', height: '44%', top: '29%', borderRadius: RADIUS.card },
  jade: { left: '42%', transform: [{ rotate: '-14deg' }] },
  fuji: { left: '68%', transform: [{ rotate: '14deg' }] },
  prism: { left: '54%', top: '36%', width: '25%', height: '50%' },
  strip: { flexDirection: 'row', borderRadius: RADIUS.pill, width: '94%', maxWidth: 224, marginBottom: SPACE.sm, paddingHorizontal: 2 },
  target: { flex: 1, height: 44, alignItems: 'center', justifyContent: 'center' },
  ring: { width: 34, height: 34, borderRadius: 17, borderWidth: 2, borderColor: 'transparent',
    alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 26, height: 26, borderRadius: 13, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  mascot: { flex: 1, overflow: 'hidden', marginBottom: -1 },
  sample: { alignSelf: 'center', width: '80%', maxWidth: 250, marginBottom: SPACE.sm },
  example: { overflow: 'hidden', borderRadius: RADIUS.card, paddingVertical: SPACE.sm, paddingHorizontal: SPACE.lg },
  paws: { position: 'absolute', alignSelf: 'center', top: -12, width: '52%', height: 24 },
  subject: { color: '#FFFFFF' },
  room: { color: '#DEE6FF' },
  options: { flexDirection: 'row', gap: SPACE.xs },
  option: { flex: 1, borderRadius: RADIUS.card, padding: 2, borderWidth: 2, borderColor: 'transparent' },
  tile: { width: '100%', height: 40, overflow: 'hidden', borderRadius: RADIUS.control },
  check: { position: 'absolute', left: 5, top: 5, backgroundColor: '#FFFFFF', width: 18, height: 18,
    borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
});
