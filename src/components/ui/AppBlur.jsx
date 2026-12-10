import React from "react";
import { Platform, StyleSheet, useColorScheme } from "react-native";
import Animated, { interpolateColor, useAnimatedStyle } from "react-native-reanimated";
import { BlurView } from "expo-blur";
import { useNavigationState } from "@react-navigation/native";
import { useScheduleData } from "../../context/ScheduleProvider";
import themes from "../../config/themes";
import useReduceTransparencyPreference from "../../hooks/useReduceTransparencyPreference";
import { getIOSBlurTint } from "../../utils/iosGlass";

// The tab screens' bars use a denser veil; AppBlur reads that from the navigator, so use BlurSurface where no navigator
// is above, such as inside a bottom sheet.
export default function AppBlur(props) {
  const navState = useNavigationState(state => state);
  const activeRouteName = navState?.routes?.[navState?.index]?.name || "Unknown";
  return <BlurSurface {...props} prominent={activeRouteName === "ScheduleTab" || activeRouteName === "TasksTab"} />;
}

export function BlurSurface({
  style,
  intensity = 80,
  children,
  backgroundColor,
  backgroundColorTo,
  overlayColor,
  overlayColorTo,
  overlayOpacity,
  colorProgress,
  material = "chrome",
  tint,
  pointerEvents,
  prominent = false,
}) {
  const { global: globalSettings } = useScheduleData();
  const blurEnabled = globalSettings?.blur ?? true;
  const reduceTransparency = useReduceTransparencyPreference();

  const systemScheme = typeof useColorScheme === "function" ? useColorScheme() : null;
  const themeSetting = globalSettings?.theme || ["light", "blue"];
  const [rawMode, accent] = Array.isArray(themeSetting) ? themeSetting : ["light", "blue"];
  const mode = rawMode === "system" ? (systemScheme || "light") : rawMode;
  const themeColors = themes.getColors(mode, accent);

  const isDarkMode = mode === "oled" || mode === "dark";
  const isOled = mode === "oled";
  const isWeb = Platform.OS === "web";
  const defaultIosOpacity = prominent
    ? (isOled ? 0.56 : isDarkMode ? 0.44 : 0.40)
    : (isOled ? 0.44 : isDarkMode ? 0.30 : 0.24);
  const dynamicOpacity = overlayOpacity ?? (
    isWeb
      ? (isDarkMode ? 0.88 : 0.84)
      : defaultIosOpacity
  );
  const solidColor = backgroundColor || themeColors.backgroundColor2;
  const finalSolidColor = backgroundColorTo || solidColor;
  const translucentOverlayColor = overlayColor || themeColors.backgroundColor;
  const finalTranslucentOverlayColor = overlayColorTo || translucentOverlayColor;
  const solidAnimatedStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      colorProgress?.value ?? 0,
      [0, 1],
      [solidColor, finalSolidColor]
    ),
  }));
  const overlayAnimatedStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      colorProgress?.value ?? 0,
      [0, 1],
      [translucentOverlayColor, finalTranslucentOverlayColor]
    ),
    opacity: dynamicOpacity,
  }));

  if (Platform.OS === "android" || !blurEnabled || reduceTransparency) {
    return (
      <Animated.View pointerEvents={pointerEvents} style={[style, solidAnimatedStyle]}>
        {children}
      </Animated.View>
    );
  }

  if (isWeb) {
    const blurRadius = Math.max(12, Math.min(intensity, 100) * 0.24);
    const backdropFilter = `blur(${blurRadius}px) saturate(120%)`;
    return (
      <Animated.View
        pointerEvents={pointerEvents}
        style={[
          style,
          {
            backdropFilter,
            WebkitBackdropFilter: backdropFilter,
          },
        ]}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            overlayAnimatedStyle,
          ]}
        />
        {children}
      </Animated.View>
    );
  }

  const blurTint = tint || getIOSBlurTint(mode, material);

  return (
    <BlurView
      pointerEvents={pointerEvents}
      intensity={intensity}
      tint={blurTint}
      style={style}
    >
      {dynamicOpacity > 0 && (
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            overlayAnimatedStyle,
          ]}
        />
      )}
      {children}
    </BlurView>
  );
}
