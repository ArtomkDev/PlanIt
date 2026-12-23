import React, { memo, startTransition, useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, StyleSheet, Text, View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import Svg from 'react-native-svg';
import { Check } from 'phosphor-react-native';
import ClassPicture, { ClassPictureBackground } from '../../../../components/ClassPicture';
import SelectionButton from '../../../../components/ui/SelectionButton';
import { getPreviewSource } from '../../../../config/appIconPreviews';
import { CLASS_PICTURE_PACKS } from '../../../../config/classPictures';
import { CURVES } from '../../../../config/motion';
import { premiumThemes } from '../../../../config/themes';
import { RADIUS, SPACE, TYPE } from '../../../../config/uiTokens';
import { t } from '../../../../utils/i18n';
import { pictureScenes, themeScenes } from './OrbitBackdrops';
import { IconArt, PicturePaws, PicturePlum, ThemeArt } from './OrbitIllustrations';

export function OrbitPreview({ children, gradient, Backdrop, palette = false }) {
  return <LinearGradient colors={gradient} start={{ x: 0.35, y: 0 }} end={{ x: 0.65, y: 1 }} style={styles.stage}>
    {Backdrop && <View style={StyleSheet.absoluteFill} pointerEvents="none"
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
      <Svg width="100%" height="100%" viewBox="0 0 320 160" preserveAspectRatio="none">
        <Backdrop />
      </Svg>
    </View>}
    <View style={[styles.art, palette && styles.paletteArt]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
      {children}
    </View>
  </LinearGradient>;
}

export const IconPreview = memo(function IconPreview() {
  return <OrbitPreview gradient={['#9683FF', '#C9A6FF', '#FFB3C7']}>
    <View style={styles.icons}>
      <Image source={getPreviewSource('jade')} style={[styles.icon, styles.jade]} />
      <Image source={getPreviewSource('fuji')} style={[styles.icon, styles.fuji]} />
      <Image source={getPreviewSource('prism')} style={[styles.icon, styles.prism]} />
      <IconArt />
    </View>
  </OrbitPreview>;
});

export const swatches = Object.keys(themeScenes);
export const glassPack = CLASS_PICTURE_PACKS.find(pack => pack.id === 'glass');
const pictureCount = glassPack.pictures.length;
const cycleMs = 5000;

export function usePreviewCycle(items, initial, stagger = false) {
  const [step, setStep] = useState(0);
  const [choice, setChoice] = useState(null);
  const advance = useCallback(() => setStep(value => value + 1), []);
  return {
    selected: choice ?? items[(items.indexOf(initial) + step) % items.length],
    onSelect: setChoice,
    advance: choice == null ? advance : null,
    duration: stagger && step === 0 ? cycleMs / 2 : cycleMs,
  };
}

function Countdown({ selected, duration, advance, playing }) {
  const progress = useSharedValue(0);
  const remaining = useRef(duration);
  useEffect(() => {
    remaining.current = duration;
  }, [selected, duration]);

  useEffect(() => {
    if (!playing) return;
    // Native writes are queued. Reading the fill back here can return the previous cycle's 100%.
    const delay = remaining.current;
    const started = performance.now();
    progress.value = 1 - delay / duration;
    progress.value = withTiming(1, { duration: delay, easing: Easing.linear });
    const timer = setTimeout(() => {
      if (AppState.currentState === 'active') advance();
    }, delay);
    return () => {
      clearTimeout(timer);
      cancelAnimation(progress);
      remaining.current = Math.max(1, delay - (performance.now() - started));
    };
  }, [progress, selected, duration, advance, playing]);
  const fill = useAnimatedStyle(() => ({ transform: [{ scaleX: progress.value }] }));
  return <View style={styles.rail} pointerEvents="none" accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants" aria-hidden>
    <Animated.View style={[styles.fill, fill]} />
  </View>;
}

const SceneLayer = memo(function SceneLayer({ item, lang, active, index, position }) {
  const motion = useAnimatedStyle(() => {
    // Fade only the outgoing theme, keeping the new scene opaque underneath.
    if (!position) return { zIndex: active ? 0 : 1, opacity: active ? 1 : withTiming(0, { duration: 320 }) };
    // Wrap the hidden slide behind the viewport, including the last-to-first transition.
    const distance = index - position.value;
    const offset = distance - Math.round(distance / pictureCount) * pictureCount;
    return { transform: [{ translateX: offset * 100 + '%' }] };
  });
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, position ? styles.slide : styles.fade, motion]}>
    {position ? <PictureScene lang={lang} selected={item} /> : <ThemeScene id={item} />}
  </Animated.View>;
});

function PreviewStage({ selected, animate, playing, advance, duration, lang, slide = false, children }) {
  const items = slide ? glassPack.pictures : swatches;
  const [prepared, setPrepared] = useState([selected]);
  const index = items.indexOf(selected);
  const position = useSharedValue(index);

  // Spread SVG layout across the first countdown, keeping each scene mounted for later switches.
  useEffect(() => {
    if (!prepared.includes(selected)) {
      setPrepared([...prepared, selected]);
      return;
    }
    if (!playing || !advance) return;
    const next = items.find(item => !prepared.includes(item));
    if (!next) return;
    const timer = setTimeout(() => startTransition(() => setPrepared(prev => [...prev, next])), 180);
    return () => clearTimeout(timer);
  }, [playing, advance, prepared, items, selected]);

  useEffect(() => {
    if (!slide) return;
    if (!animate) {
      position.value = index;
      return;
    }
    const current = position.value;
    const target = index + Math.round((current - index) / pictureCount) * pictureCount;
    if (current === target) return;
    position.value = withTiming(target, { duration: 380, easing: Easing.bezier(...CURVES.inOut) });
    return () => cancelAnimation(position);
  }, [slide, index, animate, position]);

  return <View style={styles.stage}>
    {animate ? items.map((item, i) => (prepared.includes(item) || i === index) &&
      <SceneLayer key={item.id ?? item} item={item} lang={lang} index={i}
        active={!slide && i === index} position={slide ? position : null} />
    ) : slide ? <PictureScene lang={lang} selected={selected} /> : <ThemeScene id={selected} />}
    {children}
    {animate && advance && <Countdown selected={selected} playing={playing} duration={duration} advance={advance} />}
  </View>;
}

const ThemeScene = memo(function ThemeScene({ id }) {
  const { surface, accent } = premiumThemes[id];
  return <OrbitPreview {...themeScenes[id]} palette>
    <ThemeArt accent={accent} shade={surface.backgroundColor2} />
  </OrbitPreview>;
});

export const PalettePreview = memo(function PalettePreview({ lang, onSelect, selected, ...cycle }) {
  const { surface } = premiumThemes[selected];
  return <PreviewStage selected={selected} {...cycle}>
    <View style={[styles.strip, { backgroundColor: surface.backgroundColor2 }]}
      accessibilityRole="radiogroup" accessibilityLabel={t('premium.themes', lang)}>
      {swatches.map(id => <SelectionButton key={id} accessibilityRole="radio"
        accessibilityState={{ checked: id === selected }} aria-checked={id === selected}
        accessibilityLabel={t('premium.' + id, lang)}
        onPress={() => onSelect(id)} style={styles.target}>
        <View style={[styles.ring, id === selected && { borderColor: surface.textColor }]}>
          <LinearGradient colors={[themeScenes[id].gradient[0], premiumThemes[id].accent]}
            start={{ x: 0.15, y: 0 }} end={{ x: 0.85, y: 1 }} style={styles.swatch}>
            {id === selected && <Check size={16} color={surface.backgroundColor2} weight="bold" />}
          </LinearGradient>
        </View>
      </SelectionButton>)}
    </View>
  </PreviewStage>;
});

export const PicturePreview = memo(function PicturePreview(props) {
  return <PreviewStage {...props} slide />;
});

function PictureScene({ lang, selected }) {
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

export const PictureOptions = memo(function PictureOptions({ lang, colors, pack, selected, onSelect }) {
  return <View style={styles.options} accessibilityRole="radiogroup" accessibilityLabel={pack}>
    {glassPack.pictures.map(picture => <SelectionButton key={picture.id} accessibilityRole="radio"
      accessibilityState={{ checked: picture === selected }} aria-checked={picture === selected}
      accessibilityLabel={t('schedule.lesson_editor.pictures.' + picture.id, lang)}
      onPress={() => onSelect(picture)}
      style={[styles.option, picture === selected && { borderColor: colors.textColor }]}>
      <View style={styles.tile}>
        <ClassPicture picture={picture} />
        {picture === selected && <View style={styles.check}><Check size={13} weight="bold" color="#15162C" /></View>}
      </View>
    </SelectionButton>)}
  </View>;
});

const styles = StyleSheet.create({
  stage: { width: '100%', aspectRatio: 2, minHeight: 144, alignItems: 'center', overflow: 'hidden' },
  slide: Platform.OS === 'web' ? { willChange: 'transform' } : {},
  fade: Platform.OS === 'web' ? { willChange: 'opacity' } : {},
  rail: { position: 'absolute', zIndex: 2, left: SPACE.sm, right: SPACE.sm, bottom: 3, height: 3,
    overflow: 'hidden', borderRadius: RADIUS.pill, backgroundColor: '#17122A66' },
  fill: { flex: 1, backgroundColor: '#FFFFFF', transformOrigin: 'left center', borderRadius: RADIUS.pill },
  art: { width: '100%', flex: 1 },
  icons: { width: '100%', aspectRatio: 2, marginVertical: 'auto' },
  icon: { position: 'absolute', width: '22%', height: '44%', top: '29%', borderRadius: RADIUS.card },
  jade: { left: '42%', transform: [{ rotate: '-14deg' }] },
  fuji: { left: '68%', transform: [{ rotate: '14deg' }] },
  prism: { left: '54%', top: '36%', width: '25%', height: '50%' },
  paletteArt: { marginBottom: 44 + SPACE.sm },
  strip: { position: 'absolute', zIndex: 2, bottom: SPACE.sm, flexDirection: 'row', borderRadius: RADIUS.pill, width: '94%', maxWidth: 224, paddingHorizontal: 2 },
  target: { flex: 1, height: 44, alignItems: 'center', justifyContent: 'center' },
  ring: { width: 34, height: 34, borderRadius: 17, borderWidth: 2, borderColor: 'transparent',
    alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 26, height: 26, borderRadius: 13, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  mascot: { flex: 1, overflow: 'hidden', marginBottom: -1 },
  sample: { alignSelf: 'center', width: '80%', maxWidth: 250, marginBottom: SPACE.sm },
  example: { overflow: 'hidden', borderRadius: RADIUS.card, paddingVertical: SPACE.sm, paddingHorizontal: SPACE.lg },
  paws: { position: 'absolute', alignSelf: 'center', top: -10, width: '52%', height: 20 },
  subject: { color: '#FFFFFF' },
  room: { color: '#DEE6FF' },
  options: { flexDirection: 'row', gap: SPACE.xs },
  option: { flex: 1, borderRadius: RADIUS.card, padding: 2, borderWidth: 2, borderColor: 'transparent' },
  tile: { width: '100%', height: 40, overflow: 'hidden', borderRadius: RADIUS.control },
  check: { position: 'absolute', left: 5, top: 5, backgroundColor: '#FFFFFF', width: 18, height: 18,
    borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
});
