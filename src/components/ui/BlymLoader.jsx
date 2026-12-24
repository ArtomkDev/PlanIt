import React, { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  cancelAnimation, createAnimatedComponent, Easing, useAnimatedProps, useAnimatedStyle, useDerivedValue, useSharedValue,
  withDelay, withRepeat, withTiming,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import useReducedMotionPreference from '../../hooks/useReducedMotionPreference';
import { blymBody, blymEdge, blymEyes, easedKeys, foldable, foldedPath } from './blymShape';

const AnimatedPath = createAnimatedComponent(Path);
const VIEW_BOX = '-32 -32.5 64 64';
const LOOP_MS = 1700;
const SHOW_DELAY_MS = 200;
const EDGE_DROP = 2.6;
const body = foldable(blymBody);
const edge = foldable(blymEdge, EDGE_DROP);

export const BLYM_FINISH_MS = 320;

// Blym squeezes his eyes, curls into a ball, spins and pops back open.
export function blymSpin(ms) {
  'worklet';
  return {
    fold: easedKeys(ms, [180, 400, 700, 920], [0, 1, 1, 0]),
    turn: easedKeys(ms, [0, 190, 1010, 1190], [0, -14, 372, 360]),
    scale: easedKeys(ms, [0, 180, 400, 700, 950, 1120, 1290], [1, 1.05, 0.9, 0.9, 1.15, 0.97, 1]),
    eyes: ms >= 170 && ms < 900 ? 'worried' : ms >= 1440 && ms < 1540 ? 'sleeping' : 'open',
  };
}

// The light stays put while Blym turns: his own outline, shifted down on screen, takes over from the drawn edge.
export function blymShade(turn) {
  'worklet';
  const tilt = Math.abs(((turn + 180) % 360 + 360) % 360 - 180);
  const shift = easedKeys(tilt, [3, 20], [0, 1]);
  return { x: 0.9 * shift, y: 3 * shift, edgeScale: easedKeys(tilt, [14, 44], [1, 0.75]) };
}

// For screens that wait on one thing. `done` plays the happy ending over BLYM_FINISH_MS while the caller fades it out.
export default function BlymLoader({ size = 104, done = false, style }) {
  const reduceMotion = useReducedMotionPreference();
  const clock = useSharedValue(0);
  const finish = useSharedValue(0);
  const shown = useSharedValue(0);

  useEffect(() => {
    if (done) return undefined;
    clock.value = 0;
    if (reduceMotion) return undefined;
    clock.value = withRepeat(withTiming(LOOP_MS, { duration: LOOP_MS, easing: Easing.linear }), -1);
    return () => cancelAnimation(clock);
  }, [clock, done, reduceMotion]);

  useEffect(() => {
    if (done) {
      finish.value = withTiming(1, { duration: BLYM_FINISH_MS, easing: Easing.linear });
      return undefined;
    }
    finish.value = 0;
    // A wait too short to notice ends before Blym appears.
    shown.value = withDelay(SHOW_DELAY_MS, withTiming(1, { duration: 160 }));
    return () => cancelAnimation(shown);
  }, [done, finish, shown]);

  const pose = useDerivedValue(() => {
    const spin = blymSpin(clock.value);
    if (!finish.value) return spin;
    const open = easedKeys(finish.value, [0, 0.55], [0, 1]);
    return {
      fold: spin.fold * (1 - open),
      turn: spin.turn + (360 * Math.round(spin.turn / 360) - spin.turn) * open,
      scale: spin.scale + (1.2 - spin.scale) * open,
      eyes: finish.value > 0.25 ? 'joy' : spin.eyes,
    };
  });
  const motion = useAnimatedStyle(() => ({ opacity: shown.value, transform: [{ scale: pose.value.scale }] }));
  const turn = useAnimatedStyle(() => ({ transform: [{ rotate: pose.value.turn + 'deg' }] }));
  const unit = size / 64;
  const shade = useAnimatedStyle(() => {
    const { x, y } = blymShade(pose.value.turn);
    return { transform: [{ translateX: x * unit }, { translateY: y * unit }, { rotate: pose.value.turn + 'deg' }] };
  });
  const bodyOutline = useAnimatedProps(() => ({ d: foldedPath(body, pose.value.fold) }));
  const edgeOutline = useAnimatedProps(() => (
    { d: foldedPath(edge, pose.value.fold, blymShade(pose.value.turn).edgeScale) }
  ));
  const eyes = useAnimatedProps(() => ({ d: blymEyes[pose.value.eyes] }));

  return <Animated.View pointerEvents="none" accessible={false} style={[{ width: size, height: size }, motion, style]}>
    <Animated.View style={[StyleSheet.absoluteFill, shade]}>
      <Svg width={size} height={size} viewBox={VIEW_BOX}>
        <AnimatedPath animatedProps={bodyOutline} fill="#EE9047" />
      </Svg>
    </Animated.View>
    <Animated.View style={[StyleSheet.absoluteFill, turn]}>
      <Svg width={size} height={size} viewBox={VIEW_BOX}>
        <AnimatedPath animatedProps={edgeOutline} fill="#EE9047" />
        <AnimatedPath animatedProps={bodyOutline} fill="#FFCE50" />
        <AnimatedPath animatedProps={eyes} fill="none" stroke="#332236" strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} />
        <Path d="M-12 4H-9M9 4H12" stroke="#F58159" strokeLinecap="round" strokeWidth={3} />
      </Svg>
    </Animated.View>
  </Animated.View>;
}
