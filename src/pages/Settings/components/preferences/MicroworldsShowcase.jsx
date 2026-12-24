import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { AmbientView } from '../../ambientMotion';
import { cycle } from '../../useAmbientClocks';

const FRAME = { width: 76, height: 72, viewBox: '0 0 76 72' };

export default function Balloon({ clocks, tint, palette, compact = false }) {
  const motion = useMemo(() => {
    if (!clocks) return null;
    const { slow, mid, fast } = clocks;
    return {
      balloon: { transform: [
        { translateY: cycle(fast, t => 4 * Math.sin(t)) },
        { rotate: cycle(mid, t => `${6 * Math.cos(t)}deg`) },
      ] },
      clouds: { transform: [{ translateX: cycle(slow, t => 8 * Math.sin(t)) }] },
    };
  }, [clocks]);

  if (!motion) return <View style={styles.scene} />;
  return (
    <View pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.scene, compact && styles.hero]}>
      <Svg {...FRAME} style={StyleSheet.absoluteFill}>
        <Circle cx={56} cy={24} r={12} fill="#FFCA64" />
        <Path d="M6 50L24 29L42 47L55 35L72 52Q39 68 6 50Z" fill={tint} opacity={0.35} />
        <Path d="M4 51Q22 43 44 51L63 45L71 52Q44 69 4 51Z" fill={palette.accent} opacity={0.48} />
      </Svg>
      <AmbientView style={[StyleSheet.absoluteFill, motion.clouds]}>
        <Svg {...FRAME}>
          <Path d="M3 30Q2 24 8 24C9 15 22 15 24 24Q31 23 31 30Z M44 40Q44 36 49 35C50 28 60 27 62 34Q69 33 69 40Z"
            fill="#FFFFFF" opacity={0.86} />
        </Svg>
      </AmbientView>
      <AmbientView testID={compact ? 'hero-microworlds' : 'scenery-microworlds'} style={motion.balloon}>
        <Svg {...FRAME}>
          <Path d="M30 43L32 51H38L40 43" stroke={palette.title} strokeWidth={1.3} fill="none" />
          <Path d="M30 45C26 39 18 34 18 24A17 17 0 0 1 52 24C52 34 44 39 40 45Z" fill={tint} />
          <Path d="M33 45C28 34 22 15 35 7C48 15 42 34 37 45Z" fill="#FFF1CB" />
          <Path d="M35 7C50 12 47 33 37 45H40C44 39 52 34 52 24A17 17 0 0 0 35 7Z" fill="#172541" opacity={0.2} />
          <Path d="M30 50H40L39 55Q35 58 31 55Z" fill={palette.accent} />
        </Svg>
      </AmbientView>
    </View>
  );
}

export function Fireflies({ clock, row, column, size }) {
  const glow = useMemo(() => {
    const phase = row * 2.4 + column * 0.88;
    return {
      opacity: cycle(clock, t => 0.12 + 0.86 * Math.pow(Math.cos(t + phase), 4)),
      transform: [
        { translateX: cycle(clock, t => 3 * Math.sin(t + phase)) },
        { translateY: cycle(clock, t => 4 * Math.cos(t * 2 + phase)) },
      ],
    };
  }, [clock, row, column]);

  return (
    <AmbientView pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.fireflies, glow]}>
      <Svg width={size} height={size} viewBox="0 0 60 60">
        <Path d="M12 12Q12 16 16 16Q12 16 12 20Q12 16 8 16Q12 16 12 12Z" fill="#FFFCE0" />
        <Circle cx={44} cy={42} r={3} fill="#FFEB83" opacity={0.36} />
        <Circle cx={44} cy={42} r={1.25} fill="#FFFFCB" />
      </Svg>
    </AmbientView>
  );
}

const styles = StyleSheet.create({
  scene: { marginLeft: 'auto', marginRight: 4, width: FRAME.width, height: FRAME.height },
  hero: { position: 'absolute', top: 0, right: -6, opacity: 0.82, transform: [{ scale: 0.78 }] },
  fireflies: { position: 'absolute', alignSelf: 'center' },
});
