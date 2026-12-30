import React, { useId, useMemo } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import Svg, { Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import tinycolor from 'tinycolor2';
import { isDisplayAvatar } from '../../../../../components/ui/AccountAvatar';
import GradientBackground from '../../../../../components/ui/GradientBackground';
import useReducedMotionPreference from '../../../../../hooks/useReducedMotionPreference';
import { multiplyColorAlpha } from '../../../../../utils/gradientColors';
import { AmbientView } from '../../../ambientMotion';
import { cycle } from '../../../useAmbientClocks';
import { useBannerClocks } from '../../../useBannerAnimation';
import { avatarGradient, bannerHeaderColor } from './avatarColor';

const CLOCKS = { light: 20000 };

function bannerMotion(clock) {
  return {
    glow: { transform: [
      { translateX: cycle(clock, t => 46 * Math.sin(t)) },
      { translateY: cycle(clock, t => 12 * Math.cos(t)) },
      { scaleX: cycle(clock, t => 1.1 + 0.11 * Math.cos(t)) },
    ] },
    wave: { transform: [
      { translateX: cycle(clock, t => -48 * Math.sin(t + 0.8)) },
      { translateY: cycle(clock, t => 11 * Math.cos(t + 1.2) + 4 * Math.sin(2 * t)) },
      { scaleX: cycle(clock, t => 1.06 + 0.09 * Math.sin(t + 1.4)) },
      { scaleY: cycle(clock, t => 1 + 0.16 * Math.sin(t)) },
    ] },
  };
}

export default function ProfileBanner({ photoURL, color, palette, themeColors, scrollRef, headerHeight = 0 }) {
  const surface = themeColors.backgroundColor;
  const photo = isDisplayAvatar(photoURL) && !photoURL.includes('.gif?') ? photoURL : null;
  const reduced = useReducedMotionPreference();
  const { clocks, bottom } = useBannerClocks(scrollRef, reduced, CLOCKS);
  const motion = useMemo(() => bannerMotion(clocks.light), [clocks]);
  const id = 'profile' + useId().replace(/\W/g, '');
  const [left, highlight, right] = avatarGradient(color, palette);
  const header = bannerHeaderColor(color);

  return (
    <View style={[styles.banner, { height: headerHeight + 158 }]} pointerEvents="none" accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants" aria-hidden
      onLayout={({ nativeEvent: { layout } }) => { bottom.value = layout.y + layout.height; }}>
      <GradientBackground style={StyleSheet.absoluteFill} angle={12}
        colors={[left, color, tinycolor.mix(right, '#101010', 23).toHexString()]} />
      {photo && <Image key={photo} source={{ uri: photo }} style={styles.texture} contentFit="cover" cachePolicy="none"
        blurRadius={Platform.OS === 'android' ? 25 : 48} transition={reduced ? 0 : 180} />}
      <View style={[StyleSheet.absoluteFill, { top: headerHeight }]}>
        <AmbientView style={[styles.light, motion.glow]}>
          <Svg width="100%" height="100%" viewBox="0 0 840 240" preserveAspectRatio="none">
            <Defs>
              <RadialGradient id={id + 'glow'} gradientUnits="userSpaceOnUse" cx={285} cy={90} rx={310} ry={114}>
                <Stop offset={0} stopColor={highlight} stopOpacity={0.8} />
                <Stop offset={0.55} stopColor={highlight} stopOpacity={0.35} />
                <Stop offset={1} stopColor={highlight} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Rect width={840} height={240} fill={'url(#' + id + 'glow)'} />
            <Path d="M0 38 C175 171 224 21 418 103 S678 157 840 18 V240 H0Z" fill={right} opacity={0.17} />
          </Svg>
        </AmbientView>
        <AmbientView style={[styles.light, motion.wave]}>
          <Svg width="100%" height="100%" viewBox="0 0 840 240" preserveAspectRatio="none">
            <Defs>
              <LinearGradient id={id + 'wave'} x1="0%" y1="0%" x2="100%" y2="30%">
                <Stop offset={0} stopColor={highlight} stopOpacity={0.08} />
                <Stop offset={0.35} stopColor={highlight} stopOpacity={0.28} />
                <Stop offset={0.7} stopColor={left} stopOpacity={0.45} />
                <Stop offset={1} stopColor={highlight} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Path d="M0 118 C152 -13 302 203 480 102 S701 12 840 107 C701 77 658 74 480 146 S152 22 0 178Z"
              fill={'url(#' + id + 'wave)'} />
          </Svg>
        </AmbientView>
      </View>
      {!!headerHeight && <GradientBackground style={[styles.top, { height: headerHeight + 65 }]} angle={90}
        locations={[0, 0.4, 0.72, 1]} colors={[0.93, 0.8, 0.26, 0].map(alpha => multiplyColorAlpha(header, alpha))} />}
      <GradientBackground style={styles.fade} angle={90} locations={[0, 0.24, 0.56, 0.83, 1]}
        colors={[0, 0.1, 0.48, 0.94, 1].map(alpha => multiplyColorAlpha(surface, alpha))} />
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { position: 'absolute', top: 0, left: 0, right: 0, overflow: 'hidden' },
  top: { position: 'absolute', top: 0, left: 0, right: 0 },
  fade: { position: 'absolute', bottom: 0, left: 0, right: 0, height: 98 },
  texture: { position: 'absolute', left: -48, right: -48, top: -48, bottom: -48, opacity: 0.28 },
  light: { position: 'absolute', left: '-22%', right: '-22%', top: -48, height: 240 },
});
