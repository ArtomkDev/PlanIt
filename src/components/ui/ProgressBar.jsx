import React, { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { CURVES, DURATION, motionDuration } from "../../config/motion";
import { RADIUS } from "../../config/uiTokens";
import useReducedMotionPreference from "../../hooks/useReducedMotionPreference";

const curve = Easing.bezier(...CURVES.standard);

// `value` runs from 0 to 1. The bar only illustrates a figure, so the text beside it is what screen readers announce.
export default function ProgressBar({ value, color, trackColor, height = 4, style }) {
  const reduceMotion = useReducedMotionPreference();
  const share = Math.min(1, Math.max(0, value || 0));
  const shown = useSharedValue(share);

  useEffect(() => {
    shown.value = withTiming(share, { duration: motionDuration(DURATION.page, reduceMotion), easing: curve });
  }, [reduceMotion, share, shown]);

  const fill = useAnimatedStyle(() => ({ width: `${shown.value * 100}%` }));

  return (
    <View pointerEvents="none" aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.track, { height, backgroundColor: trackColor }, style]}>
      <Animated.View style={[styles.fill, { backgroundColor: color }, fill]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: { borderRadius: RADIUS.pill, overflow: "hidden" },
  fill: { height: "100%", borderRadius: RADIUS.pill },
});
