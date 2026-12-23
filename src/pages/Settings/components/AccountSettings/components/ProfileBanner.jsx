import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { Image } from 'expo-image';
import tinycolor from 'tinycolor2';
import { isAvatarUrl, isDisplayAvatar } from '../../../../../components/ui/AccountAvatar';
import GradientBackground from '../../../../../components/ui/GradientBackground';
import useReducedMotionPreference from '../../../../../hooks/useReducedMotionPreference';
import { multiplyColorAlpha } from '../../../../../utils/gradientColors';
import { useBannerAnimation } from '../../../useBannerAnimation';
import { avatarGradient } from './avatarColor';

const TAU = Math.PI * 2;
// The falloff reaches zero inside the square before it stretches into an ellipse.
const STOPS = [0, 0.08, 0.17, 0.26, 0.36, 0.48, 0.58, 0.68];
const OPACITY = [1, 0.96, 0.81, 0.57, 0.32, 0.11, 0.025, 0];

function ColorPool({ progress, width, color, offset, center, speed }) {
  const motion = useAnimatedStyle(() => {
    const time = progress.value * TAU;
    const phase = time * speed + offset;
    const pulse = Math.sin(time * 2 + offset);
    return {
      opacity: 0.77 + 0.18 * pulse,
      transform: [
        { translateX: width.value * (center + 0.27 * Math.cos(phase) + 0.08 * pulse) },
        { translateY: 54 * Math.sin(phase) + 22 * Math.cos(time * 3 - offset) },
        { scaleX: 0.65 + width.value / 420 + 0.24 * pulse },
        { scaleY: 1.07 + 0.24 * Math.cos(time - offset) },
      ],
    };
  });
  return <Animated.View style={[styles.pool, motion]}>
    <GradientBackground type="radial" style={StyleSheet.absoluteFill} locations={STOPS}
      colors={OPACITY.map(alpha => multiplyColorAlpha(color, alpha))} />
  </Animated.View>;
}

export default function ProfileBanner({ photoURL, color, themeColors, scrollRef }) {
  const surface = themeColors.backgroundColor2;
  const photo = isDisplayAvatar(photoURL) ? photoURL : null;
  const reduced = useReducedMotionPreference();
  const { progress, bottom } = useBannerAnimation(scrollRef, reduced, 22000);
  const width = useSharedValue(0);
  const [left, highlight, right] = avatarGradient(color);
  const sky = useAnimatedStyle(() => {
    const phase = progress.value * TAU;
    return { transform: [
      { translateX: 32 * Math.cos(phase) }, { translateY: 18 * Math.sin(phase) },
      { scale: 1.18 + 0.1 * Math.sin(phase) },
    ] };
  });

  return (
    <View style={styles.banner} pointerEvents="none" accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants" aria-hidden
      onLayout={({ nativeEvent: { layout } }) => {
        bottom.value = layout.y + layout.height;
        width.value = layout.width;
      }}>
      <Animated.View style={[styles.sky, sky, { backgroundColor: tinycolor.mix(surface, color, 52).toHexString() }]}>
        {photo && <Image key={photo} source={{ uri: photo }} style={StyleSheet.absoluteFill}
          contentFit="fill" cachePolicy={isAvatarUrl(photo) ? 'memory-disk' : 'none'}
          blurRadius={Platform.OS === 'android' ? 25 : 48} transition={reduced ? 0 : 240} />}
      </Animated.View>
      <ColorPool progress={progress} width={width} color={color} center={0} offset={0.4} speed={1} />
      <ColorPool progress={progress} width={width} color={tinycolor(left).darken(14).toHexString()}
        center={-0.19} offset={2.5} speed={1} />
      <ColorPool progress={progress} width={width} color={tinycolor(right).darken(10).toHexString()}
        center={0.2} offset={-0.65} speed={-1} />
      <ColorPool progress={progress} width={width} color={highlight} center={0} offset={-2.6} speed={2} />
      <GradientBackground style={StyleSheet.absoluteFill} angle={90} locations={[0, 0.25, 0.5, 0.72, 0.9, 1]}
        colors={[0.06, 0.1, 0.28, 0.65, 0.95, 1].map(alpha => multiplyColorAlpha(surface, alpha))} />
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { position: 'absolute', top: 0, left: 0, right: 0, height: 148, alignItems: 'center', overflow: 'hidden' },
  sky: { position: 'absolute', left: -48, right: -48, top: -48, bottom: -48 },
  pool: { position: 'absolute', top: -116, width: 320, height: 320 },
});
