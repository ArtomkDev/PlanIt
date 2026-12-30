import React from "react";
import { StyleSheet, View } from "react-native";
import Reanimated, { Extrapolation, interpolate, useAnimatedStyle } from "react-native-reanimated";
import { isIOSLiquidGlassRuntimeSupported } from "../../utils/iosGlass";
import { loadEdgeBlur } from "./EdgeGradientScrim";

const FAR_RADIUS = 24;
const NEAR_RADIUS = 8;

export const supportsFocusBlur = () => (
  isIOSLiquidGlassRuntimeSupported() && !!loadEdgeBlur()?.supportsBlurEndY
);

// The drawer covers most of its distance early. The square root spreads the reveal over the rest of the slide.
const getRemaining = progress => {
  "worklet";
  return Math.sqrt(Math.max(0, 1 - progress));
};

// The blur ramp ends one point below the top edge, so the whole layer blurs evenly.
function FullBlur({ radius }) {
  const { View: Blur } = loadEdgeBlur();
  return (
    <Blur pointerEvents="none" edge="bottom" blurStartY={0} blurEndY={1} layers={1} radius={radius}
      holes={[]} detectGlass={false} style={StyleSheet.absoluteFill} />
  );
}

// Lies over the content instead of fading it: Liquid Glass stops rendering under a transparent or filtered ancestor.
export default function FocusReveal({ progress, color, blurs }) {
  const veilStyle = useAnimatedStyle(() => ({
    opacity: interpolate(getRemaining(progress.value), [0.15, 1], [0, 1], Extrapolation.CLAMP),
  }));
  // Behind the closed app the opaque veil is enough, so the blurs do no work there.
  const farStyle = useAnimatedStyle(() => ({
    opacity: progress.value > 0
      ? interpolate(getRemaining(progress.value), [0.25, 0.6], [0, 1], Extrapolation.CLAMP) : 0,
  }));
  const nearStyle = useAnimatedStyle(() => ({
    opacity: progress.value > 0
      ? interpolate(getRemaining(progress.value), [0, 0.3], [0, 1], Extrapolation.CLAMP) : 0,
  }));
  return (
    <View pointerEvents="none" style={styles.cover}>
      {blurs && (
        <>
          <Reanimated.View style={[StyleSheet.absoluteFill, farStyle]}><FullBlur radius={FAR_RADIUS} /></Reanimated.View>
          <Reanimated.View style={[StyleSheet.absoluteFill, nearStyle]}><FullBlur radius={NEAR_RADIUS} /></Reanimated.View>
        </>
      )}
      <Reanimated.View style={[StyleSheet.absoluteFill, { backgroundColor: color }, veilStyle]} />
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { ...StyleSheet.absoluteFill, zIndex: 20 },
});
