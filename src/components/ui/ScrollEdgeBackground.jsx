import React from "react";
import { StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { colorWithAlpha } from "../../utils/gradientColors";
import { BlurSurface } from "./AppBlur";
import EdgeGradientScrim from "./EdgeGradientScrim";

const EDGE_FADE_HEIGHT = 34;

export default function ScrollEdgeBackground({ edge, color }) {
  const isTop = edge === "top";
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={StyleSheet.absoluteFill}>
      <BlurSurface style={StyleSheet.absoluteFill} material={isTop ? "header" : "chrome"}
        backgroundColor={color} overlayColor={color} />
      {/* Match the scrim where it meets the blur so the blur's rectangular edge is hidden. */}
      <LinearGradient colors={[colorWithAlpha(color, 0.38, color), colorWithAlpha(color, 0.54, color), color]}
        locations={[0, 0.68, 1]} start={{ x: 0.5, y: isTop ? 0 : 1 }} end={{ x: 0.5, y: isTop ? 1 : 0 }}
        style={StyleSheet.absoluteFill} />
      <EdgeGradientScrim edge={edge} color={color} height={EDGE_FADE_HEIGHT} intensity="scrollEdge"
        style={isTop ? styles.below : styles.above} />
    </View>
  );
}

const styles = StyleSheet.create({
  below: { top: "100%" },
  above: { bottom: "100%" },
});
