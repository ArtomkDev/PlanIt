import React, { useMemo, useState } from "react";
import { Animated, Platform, StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Defs, LinearGradient as SvgGradient, Mask as SvgMask, Path, Rect, Stop, Use } from "react-native-svg";
import tinycolor from "tinycolor2";
import { getFloatingBarLayout, usesFloatingBottomNavigation, usesNativeTabBar } from "../../navigation/navigationMetrics";
import { colorWithAlpha } from "../../utils/gradientColors";
import loadSwiftUI from "../../utils/swiftUI";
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
  iosNavigation: {
    locations: [0, 0.14, 0.26, 0.38, 0.50, 0.62, 0.76, 0.88, 1],
    alphas: [0, 0.04, 0.16, 0.36, 0.58, 0.76, 0.87, 0.93, 0.95],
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
const BLUR_FADE = 32;
// Each stroke extends half a point farther. Their combined transmission rises
// linearly from the glass edge to full strength over ten points.
const CONTOUR_WIDTHS = Array.from({ length: 20 }, (_, index) => index + 1);
// On the default dark background iOS ultraThin raises the neutral channel from 18 to ~40.
const DARK_MATERIAL_LIFT = 22;

export const getEdgeScrimStops = (color, edge = "bottom", intensity = "medium") => {
  const curve = SCRIM_CURVES[intensity] || SCRIM_CURVES.medium;
  const alphas = edge === "top" ? curve.alphas : [...curve.alphas].reverse();
  return alphas.map((alpha) => colorWithAlpha(color, alpha, color));
};

function roundedRect(x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  const arc = `A${r} ${r} 0 0 1`;
  const right = x + width;
  const bottom = y + height;
  return `M${x + r} ${y} H${right - r} ${arc} ${right} ${y + r}
    V${bottom - r} ${arc} ${right - r} ${bottom} H${x + r} ${arc} ${x} ${bottom - r}
    V${y + r} ${arc} ${x + r} ${y} Z`;
}

function getNavigationMask(width, height, navigation) {
  if (!width) return null;
  const { settings, bottomInset, showTabs = true, composer } = navigation;
  const holes = [];
  let top = height;
  let start = height;
  const cut = (x, fromBottom, w, h, radius = h / 2) => {
    if (w <= 0 || h <= 0) return;
    const y = height - fromBottom - h;
    holes.push(roundedRect(x, y, w, h, radius));
    top = Math.min(top, y);
    start = Math.min(start, y + h / 2);
  };
  if (showTabs && usesFloatingBottomNavigation(settings?.navigationStyle)) {
    const native = usesNativeTabBar(settings);
    const bar = getFloatingBarLayout(width, bottomInset, settings?.navigationLabels ?? true, native);
    const plus = width - bar.margin - bar.height;
    cut(bar.margin, bar.bottom, plus - bar.gap - bar.margin, bar.height);
    cut(plus, bar.bottom, bar.height, bar.height);
    if (native && composer?.accessory) {
      cut(bar.margin, bar.bottom + bar.height + bar.gap, width - 2 * bar.margin, composer.height);
    }
  }
  if (composer && !composer.accessory) {
    const w = Math.min(width - 2 * composer.inset, composer.maxWidth);
    cut((width - w) / 2, composer.bottom, w, composer.height, composer.radius);
  }
  if (!holes.length) return null;
  return { top, start, cutouts: holes.join(" ") };
}

// Liquid Glass refracts sharp text through the cutouts. Fade the scrolling
// content before it reaches the labels, leaving the glass and its icons intact.
const NavigationBackdrop = React.memo(function NavigationBackdrop({ color, height, top }) {
  const colors = useMemo(() => getEdgeScrimStops(color, "top", "iosNavigation"), [color]);
  return (
    <LinearGradient
      colors={colors}
      locations={SCRIM_CURVES.iosNavigation.locations}
      start={{ x: 0.5, y: Math.max(0, top - 16) / height }}
      end={{ x: 0.5, y: Math.min(height, top + 46) / height }}
      style={StyleSheet.absoluteFill}
    />
  );
});

const NavigationFade = React.memo(function NavigationFade({ width, height, start, cutouts }) {
  return (
    <Svg width={width} height={height}>
      <Defs>
        <SvgGradient id="edge" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={start} y2={height}>
          <Stop offset="0" stopColor="white" stopOpacity={0} />
          <Stop offset="0.25" stopColor="white" stopOpacity={0.30} />
          <Stop offset="0.5" stopColor="white" stopOpacity={0.73} />
          <Stop offset="0.75" stopColor="white" stopOpacity={0.90} />
          <Stop offset="1" stopColor="white" stopOpacity={0.96} />
        </SvgGradient>
        <Path id="glass" d={cutouts} />
        <SvgMask id="contour" maskUnits="userSpaceOnUse" x={0} y={0} width={width} height={height}>
          <Rect width={width} height={height} fill="white" />
          {CONTOUR_WIDTHS.map(size => (
            <Use key={size} href="#glass" fill="none" stroke="black" strokeWidth={size} strokeOpacity={1 / (size + 1)} />
          ))}
        </SvgMask>
      </Defs>
      {/* Feather only outside the glass. The original cutouts keep the interior fully clear. */}
      <Path d={`M0 0 H${width} V${height} H0 Z ${cutouts}`} fillRule="evenodd" fill="url(#edge)" mask="url(#contour)" />
    </Svg>
  );
});

const EdgeBlur = React.memo(function EdgeBlur({ edge, color, height, width, navigationMask }) {
  const ui = loadSwiftUI();
  if (!ui?.Mask?.Content) return null;
  const { Host, Mask, RNHostView, Rectangle, modifiers: { foregroundStyle, overlay } } = ui;
  if (navigationMask && !RNHostView) return null;
  const top = edge === "top";
  const fade = Math.min(1, BLUR_FADE / height);
  const background = tinycolor(color);
  const material = [foregroundStyle({ type: "material", material: "ultraThin" })];
  if (background.isDark()) {
    // Correct the material inside the mask so its tint and the correction fade together.
    const alpha = Math.min(0.9, DARK_MATERIAL_LIFT / (background.getBrightness() + DARK_MATERIAL_LIFT));
    material.push(overlay({ color: tinycolor("#000").setAlpha(alpha).toHex8String() }));
  }
  return (
    <Host pointerEvents="none" style={StyleSheet.absoluteFill} ignoreSafeArea="all"
      colorScheme={background.isDark() ? "dark" : "light"}>
      <Mask>
        <Rectangle modifiers={material} />
        <Mask.Content>
          {navigationMask ? (
            <RNHostView>
              <NavigationFade width={width} height={height} start={navigationMask.start} cutouts={navigationMask.cutouts} />
            </RNHostView>
          ) : <Rectangle modifiers={[foregroundStyle({
            type: "linearGradient",
            colors: ["#FFFFFFFF", "#FFFFFFF5", "#FFFFFFB8", "#FFFFFF47", "#FFFFFF0A", "#FFFFFF00"],
            startPoint: { x: 0.5, y: top ? 1 - fade : fade },
            endPoint: { x: 0.5, y: top ? 1 : 0 },
          })]} />}
        </Mask.Content>
      </Mask>
    </Host>
  );
});

export default function EdgeGradientScrim({
  edge = "bottom",
  color,
  height = 84,
  intensity = "medium",
  blurOpacity,
  navigation,
  barHeight = intensity === "header" ? height - HEADER_FADE_EXTENT : height - 18,
  iosOnly = true,
  style,
}) {
  const reduceTransparency = useReduceTransparencyPreference();
  const [width, setWidth] = useState(0);
  const blurHeight = navigation ? height : barHeight + 12;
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
  const masked = navigation && soften && blurOpacity != null;
  const navigationMask = masked ? getNavigationMask(width, height, navigation) : null;

  return (
    <View
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={masked ? event => setWidth(event.nativeEvent.layout.width) : undefined}
      style={[
        styles.container,
        edge === "top" ? styles.top : styles.bottom,
        { height },
        style,
      ]}
    >
      {soften && blurOpacity != null && blurHeight > 0 && (!masked || navigationMask) && (
        <Animated.View style={[styles.container, edge === "top" ? styles.top : styles.bottom,
          { height: blurHeight, opacity: blurOpacity }]}>
          {navigationMask && <NavigationBackdrop color={color} height={height} top={navigationMask.top} />}
          <EdgeBlur edge={edge} color={color} height={blurHeight} width={width} navigationMask={navigationMask} />
        </Animated.View>
      )}
      {!masked && <LinearGradient
        colors={colors}
        locations={locations}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
      />}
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
