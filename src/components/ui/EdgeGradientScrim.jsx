import React, { useContext, useMemo, useState } from "react";
import { Animated, Platform, StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Defs, LinearGradient as SvgGradient, Mask as SvgMask, Path, Rect, Stop, Use } from "react-native-svg";
import tinycolor from "tinycolor2";
import { getFloatingBarLayout, usesFloatingBottomNavigation, usesNativeTabBar } from "../../navigation/navigationMetrics";
import { colorWithAlpha } from "../../utils/gradientColors";
import loadSwiftUI from "../../utils/swiftUI";
import useReduceTransparencyPreference from "../../hooks/useReduceTransparencyPreference";
import { StudyBackgroundContext } from "../../context/StudyBackgroundContext";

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
// Mask luminance from the controls' midpoint to the bottom edge: the blur builds up gradually toward the edge.
const NAVIGATION_BLUR_RAMP = ["#000000", "#4D4D4D", "#BABABA", "#E6E6E6", "#F5F5F5"];
// Blur radius at the screen edge. The native view eases it in from the middle of the nearest glass row.
const EDGE_BLUR_RADIUS = 20;
// Under the glass the content stays sharp for the lens to refract. A light tint keeps the labels readable.
const GLASS_TINT = 0.3;
// On the default dark background iOS ultraThin raises the neutral channel from 18 to ~40.
const DARK_MATERIAL_LIFT = 22;
// Over a background photo a solid fade hides the photo behind a band of the theme colour. Where the edge
// blurs, the blur alone separates the content. Elsewhere a light tint keeps text over the edge legible.
const PHOTO_TINT = 0.45;

export const getEdgeScrimStops = (color, edge = "bottom", intensity = "medium", strength = 1) => {
  const curve = SCRIM_CURVES[intensity] || SCRIM_CURVES.medium;
  const alphas = edge === "top" ? curve.alphas : [...curve.alphas].reverse();
  return alphas.map((alpha) => colorWithAlpha(color, alpha * strength, color));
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
    holes.push({ x, y, width: w, height: h, radius: Math.min(radius, w / 2, h / 2) });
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
  return {
    top,
    start,
    holes,
    cutouts: holes.map(hole => roundedRect(hole.x, hole.y, hole.width, hole.height, hole.radius)).join(" "),
  };
}

// Fade the scrolling content toward the edge outside the glass. Inside it the tint drops to GLASS_TINT
// so the lens refracts the real content.
const NavigationBackdrop = React.memo(function NavigationBackdrop({ color, width, height, top, cutouts }) {
  const colors = useMemo(() => getEdgeScrimStops(color, "top", "iosNavigation"), [color]);
  return (
    <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
      <Defs>
        <SvgGradient id="tint" gradientUnits="userSpaceOnUse" x1="0" x2="0"
          y1={Math.max(0, top - 16)} y2={Math.min(height, top + 46)}>
          {colors.map((stop, index) => (
            // iOS ignores the alpha of an rgba stopColor, so the opacity goes in stopOpacity.
            <Stop key={index} offset={SCRIM_CURVES.iosNavigation.locations[index]}
              stopColor={tinycolor(stop).toHexString()} stopOpacity={tinycolor(stop).getAlpha()} />
          ))}
        </SvgGradient>
        <Path id="glass" d={cutouts} />
        <SvgMask id="lens" maskUnits="userSpaceOnUse" x={0} y={0} width={width} height={height}>
          <Rect width={width} height={height} fill="white" />
          <Use href="#glass" fill="black" fillOpacity={1 - GLASS_TINT} />
        </SvgMask>
      </Defs>
      <Rect width={width} height={height} fill="url(#tint)" mask="url(#lens)" />
    </Svg>
  );
});

let edgeBlurView;

// Dev clients built before the PlanItEdgeBlur module was linked keep the SwiftUI material below.
function loadEdgeBlur() {
  if (edgeBlurView === undefined) {
    const { requireNativeView, requireOptionalNativeModule } = require("expo");
    edgeBlurView = requireOptionalNativeModule("PlanItEdgeBlur") ? requireNativeView("PlanItEdgeBlur") : null;
  }
  return edgeBlurView;
}

// Built from SwiftUI shapes: a hosted React Native view cannot act as a SwiftUI mask. The glass is cut out
// with hard edges, so the content under it stays sharp for the lens and blurs as soon as it leaves the glass.
function NavigationBlurMask({ ui, height, mask }) {
  const { ZStack, Rectangle, RoundedRectangle, modifiers: { foregroundStyle, frame, offset, luminanceToAlpha } } = ui;
  return (
    <ZStack alignment="topLeading" modifiers={[luminanceToAlpha()]}>
      <Rectangle modifiers={[foregroundStyle({
        type: "linearGradient",
        colors: NAVIGATION_BLUR_RAMP,
        startPoint: { x: 0.5, y: mask.start / height },
        endPoint: { x: 0.5, y: 1 },
      })]} />
      {mask.holes.map(hole => (
        <RoundedRectangle key={`${hole.x}:${hole.y}`} cornerRadius={hole.radius} modifiers={[
          foregroundStyle("#000000"),
          frame({ width: hole.width, height: hole.height }),
          offset({ x: hole.x, y: hole.y }),
        ]} />
      ))}
    </ZStack>
  );
}

const EdgeBlur = React.memo(function EdgeBlur({ edge, color, height, navigationMask, overPhoto }) {
  const ui = loadSwiftUI();
  if (!ui?.Mask?.Content) return null;
  const { Host, Mask, Rectangle, modifiers: { foregroundStyle, overlay } } = ui;
  if (navigationMask && !(ui.ZStack && ui.RoundedRectangle && ui.modifiers.luminanceToAlpha)) return null;
  const top = edge === "top";
  const fade = Math.min(1, BLUR_FADE / height);
  const background = tinycolor(color);
  const material = [foregroundStyle({ type: "material", material: "ultraThin" })];
  if (background.isDark() && !overPhoto) {
    // Correct the material inside the mask so its tint and the correction fade together.
    // Over a photo the material stays as iOS draws it, so the blurred photo shows in its own colours.
    const alpha = Math.min(0.9, DARK_MATERIAL_LIFT / (background.getBrightness() + DARK_MATERIAL_LIFT));
    material.push(overlay({ color: tinycolor("#000").setAlpha(alpha).toHex8String() }));
  }
  return (
    <Host pointerEvents="none" style={StyleSheet.absoluteFill} ignoreSafeArea="all"
      colorScheme={background.isDark() ? "dark" : "light"}>
      <Mask>
        <Rectangle modifiers={material} />
        <Mask.Content>
          {navigationMask ? <NavigationBlurMask ui={ui} height={height} mask={navigationMask} /> : (
            <Rectangle modifiers={[foregroundStyle({
              type: "linearGradient",
              colors: ["#FFFFFFFF", "#FFFFFFF5", "#FFFFFFB8", "#FFFFFF47", "#FFFFFF0A", "#FFFFFF00"],
              startPoint: { x: 0.5, y: top ? 1 - fade : fade },
              endPoint: { x: 0.5, y: top ? 1 : 0 },
            })]} />
          )}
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
  const overPhoto = useContext(StudyBackgroundContext) && !reduceTransparency;
  const strength = overPhoto ? PHOTO_TINT : 1;
  const [width, setWidth] = useState(0);
  const blurHeight = navigation ? height : barHeight + 12;
  const soften = Platform.OS === "ios" && !reduceTransparency;
  const blurs = soften && blurOpacity != null;
  const paint = !(overPhoto && blurs);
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
    () => (color ? getEdgeScrimStops(color, edge, resolved, strength) : null),
    [color, edge, resolved, strength],
  );

  if (!colors || height <= 0) return null;
  if (iosOnly && Platform.OS !== "ios") return null;
  const masked = navigation && blurs;
  const navigationMask = masked ? getNavigationMask(width, height, navigation) : null;
  const header = edge === "top" && intensity === "header";
  const VariableBlur = navigationMask || (blurs && header) ? loadEdgeBlur() : null;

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
      {blurs && blurHeight > 0 && (!masked || navigationMask) && (
        <Animated.View style={[styles.container, edge === "top" ? styles.top : styles.bottom,
          { height: blurHeight, opacity: blurOpacity }]}>
          {VariableBlur ? (
            // The native view also cuts out the glass drawn above it, such as each screen's header controls.
            <VariableBlur pointerEvents="none" style={StyleSheet.absoluteFill} edge={edge} radius={EDGE_BLUR_RADIUS}
              start={navigationMask ? navigationMask.start : barHeight} holes={navigationMask?.holes ?? []} />
          ) : (
            <>
              {navigationMask && paint && <NavigationBackdrop color={color} width={width} height={height}
                top={navigationMask.top} cutouts={navigationMask.cutouts} />}
              <EdgeBlur edge={edge} color={color} height={blurHeight} navigationMask={navigationMask}
                overPhoto={overPhoto} />
            </>
          )}
        </Animated.View>
      )}
      {!masked && paint && !VariableBlur && <LinearGradient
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
