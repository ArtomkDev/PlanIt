import React, { useCallback, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  createAnimatedComponent, Easing, runOnJS, useAnimatedProps, useAnimatedStyle, useSharedValue, withTiming,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { CURVES, DURATION, motionDuration } from "../../../config/motion";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";
import { triggerHaptic } from "../../../utils/haptics";

const AnimatedPath = createAnimatedComponent(Path);
const CHECK = "M5 12.5 L10 17.5 L19 7.5";
const CHECK_LENGTH = 20.6;
const START_SLOP = 14;
const TRIGGER = 64;
const OVERSHOOT = 0.25;
const curve = Easing.bezier(...CURVES.standard);

// Dragging a card right draws a check beside it, or takes the check back from a completed task. Letting go once the
// drawing is finished toggles the task. The checkbox on the card stays the way in for keyboards and screen readers.
// `swiping` lets the card ignore a press that Android can still deliver when the finger lifts.
export default function SwipeToComplete({ completed, swiping, onToggle, themeColors, gap, children }) {
  const reduceMotion = useReducedMotionPreference();
  const offset = useSharedValue(0);
  const armed = useSharedValue(false);
  // The card changes state while the mark is still on screen, so the mark keeps the direction it started with.
  const [mark, setMark] = useState(null);

  const begin = useCallback(() => {
    swiping.current = true;
    setMark(completed ? "undo" : "check");
  }, [completed, swiping]);
  const settle = useCallback(() => {
    swiping.current = false;
    setMark(null);
  }, [swiping]);

  const pan = useMemo(() => Gesture.Pan()
    .activeOffsetX(START_SLOP)
    .failOffsetX(-START_SLOP)
    .failOffsetY([-START_SLOP, START_SLOP])
    .onStart(() => {
      runOnJS(begin)();
    })
    .onUpdate(({ translationX }) => {
      const travel = Math.max(0, translationX - START_SLOP);
      offset.value = travel < TRIGGER ? travel : TRIGGER + (travel - TRIGGER) * OVERSHOOT;
      const ready = travel >= TRIGGER;
      if (ready === armed.value) return;
      armed.value = ready;
      if (ready) runOnJS(triggerHaptic)("selection");
    })
    .onEnd((_, success) => {
      if (success && armed.value) runOnJS(onToggle)();
      armed.value = false;
      offset.value = withTiming(0, { duration: motionDuration(DURATION.slow, reduceMotion), easing: curve }, (finished) => {
        if (finished) runOnJS(settle)();
      });
    }), [armed, begin, offset, onToggle, reduceMotion, settle]);

  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: offset.value }] }));

  return (
    <View>
      {mark && <SwipeMark undo={mark === "undo"} offset={offset} themeColors={themeColors} gap={gap} />}
      <GestureDetector gesture={pan} touchAction="pan-y">
        <Animated.View collapsable={false} style={slide}>{children}</Animated.View>
      </GestureDetector>
    </View>
  );
}

function SwipeMark({ undo, offset, themeColors, gap }) {
  const badge = useAnimatedStyle(() => {
    const progress = Math.min(1, offset.value / TRIGGER);
    return { opacity: Math.min(1, progress * 2), transform: [{ scale: 0.7 + 0.3 * progress }] };
  });
  const check = useAnimatedProps(() => {
    const progress = Math.min(1, offset.value / TRIGGER);
    const drawn = undo ? 1 - progress : progress;
    // A round cap would leave a dot where an empty line starts.
    return { strokeDashoffset: CHECK_LENGTH * (1 - drawn), opacity: drawn > 0.02 ? 1 : 0 };
  });

  return (
    <View pointerEvents="none" aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.mark, { bottom: gap }]}>
      <Animated.View style={[styles.badge, { backgroundColor: themeColors.accentSoft }, badge]}>
        <Svg width={28} height={28} viewBox="0 0 24 24">
          <AnimatedPath d={CHECK} animatedProps={check} fill="none" stroke={themeColors.accentTextColor} strokeWidth={3}
            strokeLinecap="round" strokeLinejoin="round" strokeDasharray={[CHECK_LENGTH, CHECK_LENGTH]} />
        </Svg>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { position: "absolute", top: 0, left: 0, width: TRIGGER, alignItems: "center", justifyContent: "center" },
  badge: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
});
