import React from "react";
import { Platform, StyleSheet, useColorScheme } from "react-native";
import Animated, { interpolateColor, useAnimatedStyle } from "react-native-reanimated";
import { BlurView } from "expo-blur";
import { useNavigationState } from "@react-navigation/native";
import { useScheduleData } from "../../context/ScheduleProvider";
import themes from "../../config/themes";

export default function AppBlur({
  style,
  intensity = 80,
  children,
  backgroundColor,
  backgroundColorTo,
  overlayColor,
  overlayColorTo,
  colorProgress,
}) {
  const { global: globalSettings } = useScheduleData();
  const blurEnabled = globalSettings?.blur ?? true;
  
  const systemScheme = typeof useColorScheme === "function" ? useColorScheme() : null;
  const themeSetting = globalSettings?.theme || ["light", "blue"];
  const [rawMode, accent] = Array.isArray(themeSetting) ? themeSetting : ["light", "blue"];
  const mode = rawMode === "system" ? (systemScheme || "light") : rawMode;
  const themeColors = themes.getColors(mode, accent);

  const navState = useNavigationState(state => state);
  const activeRouteName = navState?.routes?.[navState?.index]?.name || "Unknown";

  const isDarkMode = mode === "oled" || mode === "dark";
  const isWeb = Platform.OS === "web";
  const dynamicOpacity = isWeb
    ? (isDarkMode ? 0.88 : 0.84)
    : (activeRouteName === 'ScheduleTab' || activeRouteName === 'TasksTab' ? 0.7 : 0.1);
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

  if (Platform.OS === "android" || !blurEnabled) {
    return (
      <Animated.View style={[style, solidAnimatedStyle]}>
        {children}
      </Animated.View>
    );
  }

  if (isWeb) {
    const blurRadius = Math.max(12, Math.min(intensity, 100) * 0.24);
    const backdropFilter = `blur(${blurRadius}px) saturate(120%)`;
    return (
      <Animated.View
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

  const blurTint = isDarkMode ? "dark" : "light";

  return (
    <BlurView 
      intensity={intensity} 
      tint={blurTint} 
      style={style} 
    >
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          overlayAnimatedStyle,
        ]}
      />
      {children}
    </BlurView>
  );
}
