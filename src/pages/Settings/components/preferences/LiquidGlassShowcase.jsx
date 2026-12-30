import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Stop } from 'react-native-svg';
import { AmbientView } from '../../ambientMotion';
import { cycle } from '../../useAmbientClocks';

function Droplet({ id, size, tint, reflection }) {
  return (
    <View style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox="0 0 64 64">
        <Defs>
          <RadialGradient id={id} gradientUnits="userSpaceOnUse" cx={28} cy={24} r={39}>
            <Stop offset={0} stopColor="#FAFFFF" stopOpacity={0.24} />
            <Stop offset={0.54} stopColor={tint} stopOpacity={0.48} />
            <Stop offset={0.76} stopColor={tint} stopOpacity={0.88} />
            <Stop offset={0.93} stopColor="#71E9FF" stopOpacity={0.85} />
            <Stop offset={1} stopColor="#FFFFFF" />
          </RadialGradient>
          <LinearGradient id={id + '-light'} x1={0} y1={0} x2={1} y2={1}>
            <Stop offset={0} stopColor="#FFFFFF" />
            <Stop offset={0.48} stopColor="#BDFBFF" stopOpacity={0.25} />
            <Stop offset={1} stopColor="#FFFFFF" />
          </LinearGradient>
        </Defs>
        <Circle cx={32} cy={32} r={30.5} fill={'url(#' + id + ')'} stroke={tint} strokeOpacity={0.36} />
        <Path d="M2 35C21 52 43 10 62 29C51 25 48 49 29 51Q10 53 2 35Z" fill={tint} opacity={0.48} />
        <Path d="M3 40C22 59 47 18 62 30C63 51 33 72 12 51Z" fill={'url(#' + id + '-light)'} />
        <Path d="M5 26A28 28 0 0 1 55 15C40 6 25 26 5 26Z" fill="#FFFFFF" opacity={0.34} />
        <Circle cx={32} cy={32} r={29.5} stroke={'url(#' + id + '-light)'} strokeWidth={1.5} fill="none" />
      </Svg>
      <AmbientView style={[StyleSheet.absoluteFill, reflection]}>
        <Svg width={size} height={size} viewBox="0 0 64 64">
          <Path d="M8 24Q14 7 32 6Q15 11 14 23Q9 30 8 24Z M30 59Q51 54 57 34Q56 57 30 59Z" fill="#FFFFFF" />
          <Circle cx={36} cy={6} r={1.7} fill="#FFFFFF" />
        </Svg>
      </AmbientView>
    </View>
  );
}

export default function GlassOrbs({ clocks, tint, compact = false }) {
  const motion = useMemo(() => {
    if (!clocks) return null;
    const { slow, mid, fast } = clocks;
    return {
      lens: { transform: [
        { translateX: cycle(mid, t => 5 * Math.sin(t)) },
        { translateY: cycle(fast, t => 4 * Math.sin(t)) },
      ] },
      reflection: { transform: [{ rotate: cycle(mid, t => `${36 * Math.sin(t + 0.6)}deg`) }] },
      near: { transform: [
        { translateX: cycle(mid, t => 15 * Math.cos(t)) },
        { translateY: cycle(mid, t => 7 * Math.sin(t)) },
        { scale: cycle(mid, t => 1 + 0.14 * Math.cos(t)) },
      ] },
      far: { transform: [
        { translateX: cycle(slow, t => 10 * Math.sin(t)) },
        { translateY: cycle(fast, t => -9 * Math.sin(t)) },
      ] },
    };
  }, [clocks]);

  if (!motion) return <View style={styles.scene} />;
  const id = compact ? 'hero-glass' : 'scenery-glass';
  return (
    <View pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.scene, compact && styles.hero]}>
      <AmbientView style={[styles.far, motion.far]}>
        <Droplet id={id + '-far'} size={13} tint={tint} />
      </AmbientView>
      <AmbientView testID={id} style={[styles.lens, motion.lens]}>
        <Droplet id={id + '-lens'} size={48} tint={tint} reflection={motion.reflection} />
      </AmbientView>
      <AmbientView style={[styles.near, motion.near]}>
        <Droplet id={id + '-near'} size={23} tint={tint} />
      </AmbientView>
    </View>
  );
}

export function GlassReflection({ clock, row, column, size }) {
  const refraction = useMemo(() => {
    const phase = column * 0.66 + row * 1.2;
    return {
      opacity: cycle(clock, t => 0.18 + 0.8 * Math.pow(Math.cos(t - phase), 4)),
      transform: [{ rotate: cycle(clock, t => `${105 * Math.sin(t - phase)}deg`) }],
    };
  }, [clock, row, column]);

  return (
    <AmbientView pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.reflection, refraction]}>
      <Svg width={size} height={size} viewBox="0 0 60 60">
        <Path d="M17 31A13 13 0 0 1 33 17Q21 18 17 31Z M30 43Q40 41 43 29A13 13 0 0 1 30 43Z" fill="#FFFFFF" />
        <Path d="M18 27Q22 16 32 18Q23 20 18 27Z" fill="#C5FBFF" opacity={0.75} />
      </Svg>
    </AmbientView>
  );
}

const styles = StyleSheet.create({
  scene: { width: 68, height: 72, marginLeft: 'auto', marginRight: 4 },
  hero: { position: 'absolute', top: 0, right: -6, opacity: 0.76, transform: [{ scale: 0.79 }] },
  lens: { position: 'absolute', right: 12, top: 10 },
  near: { position: 'absolute', left: 5, top: 40 },
  far: { position: 'absolute', right: 4, top: 13 },
  reflection: { position: 'absolute', alignSelf: 'center' },
});
