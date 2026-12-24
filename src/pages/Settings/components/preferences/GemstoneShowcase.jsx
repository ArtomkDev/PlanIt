import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Platform, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Path } from 'react-native-svg';
import { AmbientView } from '../../ambientMotion';
import { cycle } from '../../useAmbientClocks';

const FRAME = { width: 76, height: 72, viewBox: '0 0 76 72' };
const OUTLINE = 'M7 29 L19 16 L29 12 H47 L57 16 L69 29 L38 60Z';
const CROWN = 'M19 16 L29 20 H47 L57 16 M7 29 L23 33 H53 L69 29 M7 29 L29 20 L23 33 L38 20 L53 33 L47 20 L69 29';
const CUT = 'M23 33 L38 60 L53 33 M23 33 L38 43 L53 33 M38 43 V60';

export default function OrbitGem({ tint, clocks, palette, compact = false, animateChanges = false }) {
  const [glint] = useState(() => new Animated.Value(1));
  const previous = useRef(tint);

  useEffect(() => {
    if (previous.current === tint) return;
    previous.current = tint;
    if (!animateChanges) return;
    glint.setValue(0);
    const animation = Animated.timing(glint, {
      toValue: 1,
      duration: 420,
      useNativeDriver: Platform.OS !== 'web',
      isInteraction: false,
    });
    animation.start();
    return () => {
      animation.stop();
      glint.setValue(1);
    };
  }, [animateChanges, glint, tint]);

  const motion = useMemo(() => {
    if (!clocks) return null;
    const { slow, mid, fast } = clocks;
    return {
      stone: { transform: [
        { translateY: cycle(fast, t => 2.5 * Math.sin(t)) },
        { rotate: cycle(slow, t => `${-11 + 9 * Math.sin(t)}deg`) },
        { scaleX: cycle(mid, t => 0.95 + 0.05 * Math.cos(t)) },
      ] },
      left: { opacity: cycle(fast, t => 0.12 + 0.38 * Math.pow(Math.cos(t), 6)) },
      right: { opacity: cycle(fast, t => 0.12 + 0.38 * Math.pow(Math.cos(t - 1.1), 6)) },
      glint: { opacity: glint.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 0.72, 0] }) },
    };
  }, [clocks, glint]);

  if (!motion) return <View style={styles.scene} />;

  return (
    <View pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.scene, compact && styles.heroScene]}>
      <AmbientView testID={compact ? 'hero-orbit-gems' : 'scenery-orbit-gems'} style={motion.stone}>
        <Svg {...FRAME}>
          <Path d={OUTLINE} fill={tint} fillOpacity={0.08} stroke={tint} strokeOpacity={0.9}
            strokeWidth={1.15} strokeLinejoin="round" />
          <Path d="M19 16 L29 12 H47 L57 16 L47 20 H29Z M23 33 L38 43 L53 33Z" fill={tint} opacity={0.24} />
          <Path d="M7 29 L29 20 L23 33Z M38 20 L47 20 L53 33Z M53 33 L69 29 L38 60Z" fill={tint} opacity={0.32} />
          <Path d={`${CROWN} ${CUT}`} stroke={tint} opacity={0.72} strokeWidth={0.95} strokeLinejoin="round" fill="none" />
        </Svg>
        <AmbientView style={[StyleSheet.absoluteFill, motion.left]}>
          <Svg {...FRAME}>
            <Path d="M7 29 L19 16 L29 20Z M23 33 L29 20 H38Z M23 33 L38 60 L7 29Z" fill={tint} />
          </Svg>
        </AmbientView>
        <AmbientView style={[StyleSheet.absoluteFill, motion.right]}>
          <Svg {...FRAME}>
            <Path d="M47 20 L69 29 L53 33Z M23 33 L38 20 L53 33Z M53 33 L38 60 L38 43Z" fill={tint} />
          </Svg>
        </AmbientView>
        {animateChanges && (
          <Animated.View style={[StyleSheet.absoluteFill, motion.glint]}>
            <Svg {...FRAME}>
              <Path d="M7 29 L19 16 L29 12 H47 M23 33 H53 L69 29" fill="none" stroke={palette.title}
                strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.4} />
            </Svg>
          </Animated.View>
        )}
      </AmbientView>
    </View>
  );
}

export function GemSheen({ clock, row, column, size, radius }) {
  const sweep = useMemo(() => {
    // One wave per row, with the beam reset off the edge while invisible.
    const start = 0.06 + row * 0.5 + column * 0.038;
    return {
      transform: [
        { translateX: clock.interpolate({
          inputRange: [0, start, start + 0.14, 0.98, 1],
          outputRange: [-size, -size, size, size, -size],
        }) },
      ],
      opacity: clock.interpolate({
        inputRange: [0, start, start + 0.07, start + 0.14, 1],
        outputRange: [0, 0, 1, 0, 0],
      }),
    };
  }, [clock, row, column, size]);

  return (
    <View pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.lens, { width: size, height: size, borderRadius: radius }]}>
      <AmbientView style={[styles.beam, sweep]}>
        <LinearGradient pointerEvents="none" style={styles.beamGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
          colors={['#B0F9FF00', '#B0F9FF42', '#FFFFFF80', '#FFFFFF0A', '#FFCCEF40', '#FFCCEF00']}
          locations={[0, 0.22, 0.4, 0.49, 0.68, 1]} />
      </AmbientView>
    </View>
  );
}

const styles = StyleSheet.create({
  scene: { marginLeft: 'auto', marginRight: 6, width: FRAME.width, height: FRAME.height },
  heroScene: { position: 'absolute', top: 2, right: -8, opacity: 0.65, transform: [{ scale: 0.77 }] },
  lens: { position: 'absolute', overflow: 'hidden', alignSelf: 'center' },
  beamGradient: { ...StyleSheet.absoluteFill, transform: [{ rotate: '24deg' }] },
  beam: { position: 'absolute', top: '-25%', left: '20%', width: '60%', height: '150%' },
});
