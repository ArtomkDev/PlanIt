import React, { useMemo } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { colorWithAlpha } from "../../utils/gradientColors";
import useReduceTransparencyPreference from "../../hooks/useReduceTransparencyPreference";

const SCRIM_CURVES = Object.freeze({
  subtle: {
    locations: [0, 0.12, 0.24, 0.36, 0.48, 0.60, 0.72, 0.82, 0.91, 1],
    alphas: [0.76, 0.66, 0.54, 0.42, 0.30, 0.19, 0.10, 0.04, 0.01, 0],
  },
  medium: {
    locations: [0, 0.12, 0.24, 0.36, 0.48, 0.60, 0.72, 0.82, 0.91, 1],
    alphas: [0.92, 0.85, 0.74, 0.60, 0.45, 0.30, 0.17, 0.08, 0.02, 0],
  },
  header: {
    locations: [0, 0.20, 0.38, 0.52, 0.62, 0.70, 0.77, 0.83, 0.89, 0.94, 0.975, 1],
    alphas: [1, 0.99, 0.97, 0.93, 0.86, 0.74, 0.56, 0.38, 0.22, 0.10, 0.03, 0],
  },
  // Keep the status bar and plain titles legible, then let the glass controls sample the scrolling content.
  iosHeader: {
    locations: [0, 0.20, 0.32, 0.42, 0.52, 0.62, 0.70, 0.78, 0.85, 0.91, 0.96, 1],
    alphas: [1, 0.97, 0.92, 0.86, 0.78, 0.64, 0.46, 0.28, 0.14, 0.06, 0.015, 0],
  },
  iosFloating: {
    locations: [0, 0.16, 0.32, 0.50, 0.66, 0.82, 1],
    alphas: [0.5, 0.42, 0.32, 0.2, 0.1, 0.03, 0],
  },
  strong: {
    locations: [0, 0.20, 0.38, 0.52, 0.64, 0.74, 0.82, 0.89, 0.95, 1],
    alphas: [1, 0.98, 0.94, 0.86, 0.72, 0.54, 0.35, 0.18, 0.06, 0],
  },
  // The part of the `header` curve that reaches past a header, from the header's own colour down to nothing.
  // Content below any solid header or above a footer fades this way, so every surface matches the settings header.
  tail: {
    locations: [0, 0.23, 0.43, 0.63, 0.8, 0.92, 1],
    alphas: [1, 0.62, 0.4, 0.23, 0.1, 0.03, 0],
  },
  scrollEdge: {
    locations: [0, 0.10, 0.20, 0.32, 0.46, 0.62, 0.82, 1],
    alphas: [1, 0.77, 0.53, 0.28, 0.10, 0.04, 0.01, 0],
  },
});

// How far a header's fade reaches past the header itself. Every header and sheet uses the same reach.
export const HEADER_FADE_EXTENT = 48;

export const getEdgeScrimStops = (color, edge = "bottom", intensity = "medium") => {
  const curve = SCRIM_CURVES[intensity] || SCRIM_CURVES.medium;
  const alphas = edge === "top" ? curve.alphas : [...curve.alphas].reverse();
  return alphas.map((alpha) => colorWithAlpha(color, alpha, color));
};

export default function EdgeGradientScrim({
  edge = "bottom",
  color,
  height = 84,
  intensity = "medium",
  iosOnly = true,
  style,
}) {
  const reduceTransparency = useReduceTransparencyPreference();
  const soften = Platform.OS === "ios" && !reduceTransparency;
  const resolved = soften && intensity === "header" ? "iosHeader"
    : soften && intensity === "subtle" ? "iosFloating" : intensity;
  const curve = SCRIM_CURVES[resolved] || SCRIM_CURVES.medium;
  const locations = useMemo(
    () => (edge === "top"
      ? curve.locations
      : [...curve.locations].reverse().map((v) => Number((1 - v).toFixed(4)))),
    [curve.locations, edge],
  );
  const colors = useMemo(
    () => (color ? getEdgeScrimStops(color, edge, resolved) : null),
    [color, edge, resolved],
  );

  if (!colors || height <= 0) return null;
  if (iosOnly && Platform.OS !== "ios") return null;

  return (
    <View
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.container,
        edge === "top" ? styles.top : styles.bottom,
        { height },
        style,
      ]}
    >
      <LinearGradient
        colors={colors}
        locations={locations}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: "absolute",
    left: 0,
    right: 0,
  },
  top: {
    top: 0,
  },
  bottom: {
    bottom: 0,
  },
});
