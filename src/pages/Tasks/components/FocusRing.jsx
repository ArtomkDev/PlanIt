import React, { useLayoutEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  createAnimatedComponent, Easing, useAnimatedProps, useAnimatedStyle, useSharedValue, withTiming,
} from "react-native-reanimated";
import Svg, { Circle } from "react-native-svg";
import { CURVES, DURATION, EXIT_DURATION, motionDuration } from "../../../config/motion";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";

const AnimatedCircle = createAnimatedComponent(Circle);
const SIZE = 212;
const STROKE = 12;
const RADIUS = (SIZE - STROKE) / 2;
const LENGTH = 2 * Math.PI * RADIUS;
const SWEEP_MS = 620;
const PAUSED_OPACITY = 0.4;
const curve = Easing.bezier(...CURVES.standard);

// `share` is the part of `stage` still ahead, from 1 to 0. A new stage sweeps open clockwise from the top, then its
// start follows the clock round until the ring is empty. Without a stage only the track shows.
export default function FocusRing({ stage, share, color, trackColor, paused, children }) {
  const reduceMotion = useReducedMotionPreference();
  const from = useSharedValue(stage ? 1 - share : 1);
  const to = useSharedValue(1);
  const shownStage = useRef(stage);

  useLayoutEffect(() => {
    const animate = shownStage.current !== stage && !reduceMotion;
    shownStage.current = stage;
    if (!stage) {
      from.value = animate ? withTiming(1, { duration: EXIT_DURATION.page, easing: curve }) : 1;
      return;
    }
    from.value = 1 - share;
    if (!animate) return;
    to.value = 0;
    to.value = withTiming(1, { duration: SWEEP_MS, easing: curve });
  }, [from, reduceMotion, share, stage, to]);

  const turn = useAnimatedStyle(() => ({ transform: [{ rotate: `${from.value * 360 - 90}deg` }] }));
  const arc = useAnimatedProps(() => {
    const visible = Math.max(0, to.value - from.value);
    // A round cap would leave a dot on an empty ring.
    return { strokeDashoffset: LENGTH * (1 - visible), opacity: visible > 0.001 ? 1 : 0 };
  });
  const dim = useAnimatedStyle(() => ({
    opacity: withTiming(paused ? PAUSED_OPACITY : 1, { duration: motionDuration(DURATION.base, reduceMotion) }),
  }));
  const circle = { cx: SIZE / 2, cy: SIZE / 2, r: RADIUS, fill: "none", strokeWidth: STROKE };

  return (
    <View style={styles.ring}>
      <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
        <Circle {...circle} stroke={trackColor} />
      </Svg>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, dim]}>
        <Animated.View style={[StyleSheet.absoluteFill, turn]}>
          <Svg width={SIZE} height={SIZE}>
            <AnimatedCircle {...circle} animatedProps={arc} stroke={color} strokeLinecap="round"
              strokeDasharray={[LENGTH, LENGTH]} />
          </Svg>
        </Animated.View>
      </Animated.View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  ring: { width: SIZE, height: SIZE, alignItems: "center", justifyContent: "center" },
});
