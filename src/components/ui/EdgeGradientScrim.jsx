import React, { useContext, useMemo, useState } from "react";
import { Animated, Platform, StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Defs, LinearGradient as SvgGradient, Mask as SvgMask, Path, Rect, Stop, Use } from "react-native-svg";
import tinycolor from "tinycolor2";
import { getFloatingBarLayout, usesFloatingBottomNavigation, usesNativeTabBar } from "../../navigation/navigationMetrics";
import { colorWithAlpha } from "../../utils/gradientColors";
import { isIOSLiquidGlassRuntimeSupported } from "../../utils/iosGlass";
import loadSwiftUI from "../../utils/swiftUI";
import useReduceTransparencyPreference from "../../hooks/useReduceTransparencyPreference";
import { HeaderCutouts } from "./GlassHeaderLayout";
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
// Mask luminance across the full height of the floating controls.
const NAVIGATION_BLUR_RAMP = ["#000000", "#4D4D4D", "#BABABA", "#E6E6E6", "#F5F5F5"];
// Maximum radius from the outer edge of the controls to the screen edge.
const EDGE_BLUR_RADIUS = 20;
// Older clients finish the first of four fades at 25%. Overlap single-layer
// fades instead, keeping the same combined variance at the screen edge.
const LEGACY_SOFT_RADIUS = EDGE_BLUR_RADIUS / 2;
const LEGACY_OUTER_RADIUS = Math.sqrt(EDGE_BLUR_RADIUS ** 2 - LEGACY_SOFT_RADIUS ** 2);
// Cover the antialiased rim with one point of blur (one texel in the legacy mask).
const GLASS_RIM_INSET = 1;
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

function insetLegacyHole({ x, y, width, height, radius }) {
  const inset = Math.min(GLASS_RIM_INSET, width / 2, height / 2);
  return {
    x: x + inset, y: y + inset, width: width - 2 * inset, height: height - 2 * inset,
    radius: Math.max(0, radius - inset),
  };
}

function getNavigationMask(width, height, navigation) {
  if (!width) return null;
  const { settings, bottomInset, showTabs = true, composer } = navigation;
  const holes = [];
  let top = height;
  let bottom = 0;
  const cut = (x, fromBottom, w, h, radius = h / 2) => {
    if (w <= 0 || h <= 0) return;
    const y = height - fromBottom - h;
    holes.push({ x, y, width: w, height: h, radius: Math.min(radius, w / 2, h / 2) });
    top = Math.min(top, y);
    bottom = Math.max(bottom, y + h);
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
    bottom,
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

let nativeBlur;

function loadEdgeBlur() {
  if (nativeBlur === undefined) {
    const { requireNativeView, requireOptionalNativeModule } = require("expo");
    const module = requireOptionalNativeModule("PlanItEdgeBlur");
    nativeBlur = module ? {
      View: requireNativeView("PlanItEdgeBlur"),
      supportsBlurStartY: module.supportsBlurStartY,
      supportsBlurEndY: module.supportsBlurEndY,
      supportsGlassInset: module.supportsGlassInset,
    } : null;
  }
  return nativeBlur;
}

// Before blurEndY, the gradient continues past the bar. Each Gaussian pass leaves
// (1 - t²) of the sharp image. Aim for 1% at the bar edge within the native limit.
function legacyLayerCount(startY, endY, screenEdge) {
  if (startY === screenEdge) return 3;
  const t = (endY - startY) / (screenEdge - startY);
  let layers = 3;
  while (layers < 8 && (1 - t * t) ** layers > 0.01) layers++;
  return layers;
}

function NativeEdgeBlur({ native, edge, height, mask, startY, endY, glassHeader, debug }) {
  const { View: Blur, supportsBlurStartY, supportsBlurEndY, supportsGlassInset } = native;
  const manual = mask && !supportsGlassInset;
  const holes = manual ? mask.holes.map(insetLegacyHole) : mask?.holes ?? [];
  const screenEdge = edge === "top" ? 0 : height;
  const position = y => supportsBlurStartY
    ? { blurStartY: y, style: StyleSheet.absoluteFill }
    : { start: y, style: styles.legacyBlur };

  if (manual) {
    // Older clients divide the distance to the screen edge into equal bands.
    // Place the first opaque band at the header midpoint, after the soft fade.
    const headerRamp = edge === "top" && endY > 0 && endY < startY;
    const layers = headerRamp ? Math.min(8, Math.ceil(startY / (startY - endY))) : 1;
    const outerStart = headerRamp
      ? Math.min(startY, endY * layers / (layers - 1))
      : startY + (screenEdge - startY) * 0.375;
    // The earliest contour builds expose no capability flags. Splitting the soft
    // pass also preserves the combined radius on the older bitmap filter.
    const passes = edge === "bottom" && endY !== screenEdge ? 3 : 1;
    const softRadius = LEGACY_SOFT_RADIUS / Math.sqrt(passes);
    const shared = { pointerEvents: "none", edge, holes, detectGlass: false };
    return (
      <>
        {Array.from({ length: passes }, (_, index) => (
          <Blur key={index} {...shared} layers={1} radius={softRadius} {...position(startY)} />
        ))}
        <Blur {...shared} layers={layers} radius={LEGACY_OUTER_RADIUS} {...position(outerStart)} />
      </>
    );
  }
  return (
    <Blur pointerEvents="none" edge={edge} radius={EDGE_BLUR_RADIUS} holes={holes} debug={debug}
      detectGlass={!glassHeader} {...position(startY)}
      {...(supportsBlurEndY && { blurEndY: endY })}
      {...(supportsGlassInset && !supportsBlurEndY && { layers: legacyLayerCount(startY, endY, screenEdge) })}
      {...(supportsGlassInset && { glassInset: mask ? GLASS_RIM_INSET : 0 })} />
  );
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
        startPoint: { x: 0.5, y: Math.max(0, mask.top) / height },
        endPoint: { x: 0.5, y: mask.bottom / height },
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

const EdgeBlur = React.memo(function EdgeBlur({ edge, color, height, mask, overPhoto, headerMidpoint, barHeight }) {
  const ui = loadSwiftUI();
  if (!ui?.Mask?.Content) return null;
  const { Host, Mask, Rectangle, modifiers: { foregroundStyle, overlay } } = ui;
  if (mask && !(ui.ZStack && ui.RoundedRectangle && ui.modifiers.luminanceToAlpha)) return null;
  const top = edge === "top";
  const fade = Math.min(height, BLUR_FADE);
  const fullY = headerMidpoint ?? (top ? height - fade : fade);
  const clearY = headerMidpoint != null ? barHeight : (top ? height : 0);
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
      <Mask alignment="topLeading">
        <Rectangle modifiers={material} />
        <Mask.Content>
          {mask ? <NavigationBlurMask ui={ui} height={height} mask={mask} /> : (
            <Rectangle modifiers={[foregroundStyle({
              type: "linearGradient",
              colors: ["#FFFFFFFF", "#FFFFFFF5", "#FFFFFFB8", "#FFFFFF47", "#FFFFFF0A", "#FFFFFF00"],
              startPoint: { x: 0.5, y: fullY / height },
              endPoint: { x: 0.5, y: clearY / height },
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
  headerGlass,
  headerTop,
  // An edge without a glass bar, such as the bottom of a drawer, blurs like the bars do instead of with the material.
  nativeBlur = false,
  debug = false,
  barHeight = intensity === "header" ? height - HEADER_FADE_EXTENT : height - 18,
  iosOnly = true,
  style,
}) {
  const controls = useContext(HeaderCutouts);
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
  const holes = headerGlass === undefined ? controls : headerGlass;
  const liquid = soften && isIOSLiquidGlassRuntimeSupported();
  const glassHeader = liquid && header && Array.isArray(holes);
  const glassTabs = liquid && navigation && usesNativeTabBar(navigation.settings);
  const plainNative = nativeBlur && liquid && !header && !navigation;
  const native = blurs && liquid && (glassTabs || (header && holes !== null) || plainNative) ? loadEdgeBlur() : null;
  // System materials tint the backdrop. Leave the glass alone when the filter or scroll data is missing.
  if ((glassHeader || glassTabs) && !native) return null;
  const mask = glassHeader ? { holes } : navigationMask;
  // Exclude the status bar and the extra fade below the controls from the midpoint.
  const headerMidpoint = header && headerTop != null && headerTop < barHeight
    ? (headerTop + barHeight) / 2 : undefined;
  const startY = header ? barHeight : edge === "top" ? blurHeight : Math.max(0, navigationMask?.top ?? 0);
  const endY = edge === "top" ? headerMidpoint ?? 0 : navigationMask?.bottom ?? blurHeight;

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
          {native ? (
            <NativeEdgeBlur native={native} edge={edge} height={blurHeight} mask={mask}
              startY={startY} endY={endY} glassHeader={glassHeader} debug={debug} />
          ) : (
            <>
              {navigationMask && paint && <NavigationBackdrop color={color} width={width} height={height}
                top={navigationMask.top} cutouts={navigationMask.cutouts} />}
              <EdgeBlur edge={edge} color={color} height={blurHeight} mask={mask}
                overPhoto={overPhoto} headerMidpoint={headerMidpoint} barHeight={barHeight} />
            </>
          )}
        </Animated.View>
      )}
      {!masked && paint && !native && <LinearGradient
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
  // In older binaries the native "start" prop also sets Yoga's horizontal inset.
  // The logical inset takes precedence in Fabric while Swift still receives the original Y.
  legacyBlur: {
    ...StyleSheet.absoluteFill,
    insetInlineStart: 0,
    insetInlineEnd: 0,
  },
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
