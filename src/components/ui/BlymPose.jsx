import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming,
} from 'react-native-reanimated';
import Svg, { G, Path } from 'react-native-svg';
import { CURVES } from '../../config/motion';
import useReducedMotionPreference from '../../hooks/useReducedMotionPreference';
import { blymBody, blymEdge, blymEyes } from './blymShape';

const VIEW_BOX = '-32 -32.5 64 64';
const BREATH_MS = 2200;
// After these Blym sleeps still, so a day left on screen stops redrawing.
const BREATHS = 10;
const CHEER_MS = 460;
const SPARK = 'M0-12Q1-2 8 0Q1 2 0 12Q-1 2-8 0Q-1-2 0-12Z';

// Tilts and marks of the "Дрімає" and "Радіє" poses in docs/characters/Blym.svg.
const POSES = {
  sleeping: {
    tilt: 'rotate(-17)',
    marks: <Path d="M14-12h4l-4 5h4M20-18h5l-5 6h5" fill="none" stroke="#8068DA" strokeWidth={1.5}
      strokeLinecap="round" strokeLinejoin="round" />,
  },
  joy: {
    tilt: 'rotate(-12)',
    marks: <>
      <Path transform="translate(-17 -14) scale(.375)" fill="#6AE2C1" d={SPARK} />
      <Path transform="translate(18 -19) scale(.433)" fill="#EE9047" d={SPARK} />
      <Path transform="translate(24 -12) scale(.208)" fill="#F58159" d={SPARK} />
    </>,
  },
};

// Blym for screens with nothing left to do: `sleeping` breathes while `active`, `joy` cheers once when it appears.
export default function BlymPose({ mood, size = 104, active = true, style }) {
  const reduceMotion = useReducedMotionPreference();
  const moving = active && !reduceMotion;
  const sleeping = mood === 'sleeping';
  // How far Blym is from the drawn pose.
  const offset = useSharedValue(moving && !sleeping ? 1 : 0);

  useEffect(() => {
    if (!moving) return undefined;
    offset.value = sleeping
      ? withRepeat(withTiming(1, { duration: BREATH_MS, easing: Easing.inOut(Easing.sin) }), BREATHS * 2, true)
      : withTiming(0, { duration: CHEER_MS, easing: Easing.bezier(...CURVES.settle) });
    return () => {
      cancelAnimation(offset);
      offset.value = 0;
    };
  }, [moving, offset, sleeping]);

  const body = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + (sleeping ? 0.04 : -0.3) * offset.value }],
  }));
  const marks = useAnimatedStyle(() => ({
    opacity: 1 - (sleeping ? 0.65 : 1) * offset.value,
    transform: [
      { translateY: sleeping ? -0.05 * size * offset.value : 0 },
      { scale: sleeping ? 1 : 1 - 0.6 * offset.value },
    ],
  }));
  const pose = POSES[mood];

  return <View pointerEvents="none" accessible={false} style={[{ width: size, height: size }, style]}>
    <Animated.View style={[StyleSheet.absoluteFill, body]}>
      <Svg width={size} height={size} viewBox={VIEW_BOX}>
        <G transform={pose.tilt}>
          <Path d={blymEdge} fill="#EE9047" />
          <Path d={blymBody} fill="#FFCE50" />
          <Path d={blymEyes[mood]} fill="none" stroke="#332236" strokeLinecap="round" strokeWidth={3} />
          <Path d="M-12 4H-9M9 4H12" stroke="#F58159" strokeLinecap="round" strokeWidth={3} />
        </G>
      </Svg>
    </Animated.View>
    <Animated.View style={[StyleSheet.absoluteFill, marks]}>
      <Svg width={size} height={size} viewBox={VIEW_BOX}>
        <G transform={pose.tilt}>{pose.marks}</G>
      </Svg>
    </Animated.View>
  </View>;
}
