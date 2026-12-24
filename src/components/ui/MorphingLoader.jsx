import React, { useEffect } from 'react';
import { View } from 'react-native';
import {
  cancelAnimation, createAnimatedComponent, Easing, useAnimatedProps, useSharedValue, withRepeat, withTiming,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import useReducedMotionPreference from '../../hooks/useReducedMotionPreference';
import { blymBody, easedKeys, foldable, foldedPath } from './blymShape';

const AnimatedPath = createAnimatedComponent(Path);
const LOOP_MS = 1200;
const STAGGER_MS = 170;
const body = foldable(blymBody);

function Dot({ clock, index, color }) {
  const animatedProps = useAnimatedProps(() => {
    const ms = (clock.value - index * STAGGER_MS + LOOP_MS) % LOOP_MS;
    const open = easedKeys(ms, [0, 240, 360, 680], [0, 1, 1, 0]);
    return {
      d: foldedPath(body, 1 - open, 0.15 + 0.065 * open, easedKeys(ms, [0, 680], [0, 72]), 6 + 11 * index, 12),
      opacity: 0.55 + 0.45 * open,
    };
  });
  return <AnimatedPath animatedProps={animatedProps} fill={color} />;
}

// Three dots that open into Blym's star one after another, for buttons, rows and small panels. `color` is the color of
// the text beside it; `size` is the height. Full-screen waits use BlymLoader.
export default function MorphingLoader({ size = 24, color, style }) {
  const reduceMotion = useReducedMotionPreference();
  const clock = useSharedValue(0);

  useEffect(() => {
    clock.value = 0;
    if (reduceMotion) return undefined;
    clock.value = withRepeat(withTiming(LOOP_MS, { duration: LOOP_MS, easing: Easing.linear }), -1);
    return () => cancelAnimation(clock);
  }, [clock, reduceMotion]);

  const width = size * 34 / 24;
  return <View pointerEvents="none" accessible={false} style={[{ width, height: size }, style]}>
    <Svg width={width} height={size} viewBox="0 0 34 24">
      {[0, 1, 2].map(index => <Dot key={index} clock={clock} index={index} color={color} />)}
    </Svg>
  </View>;
}
