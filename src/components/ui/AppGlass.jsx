import React from "react";
import { Platform, StyleSheet, View } from "react-native";
import { HeaderControls, useHeaderGlass } from "./GlassHeaderLayout";
import { BlurView } from "expo-blur";
import { useScheduleData } from "../../context/ScheduleProvider";
import useAppTheme from "../../hooks/useAppTheme";
import useReduceTransparencyPreference from "../../hooks/useReduceTransparencyPreference";
import {
  getExpoGlassEffectComponents,
  getGlassSurfaceTokens,
  resolveGlassMaterialMode,
} from "../../utils/iosGlass";

const CONTINUOUS_CURVE = Platform.OS === "ios" ? { borderCurve: "continuous" } : null;

export function AppGlassGroup({ spacing = 8, style, children, ...rest }) {
  const headerControls = React.useContext(HeaderControls);
  const { global: globalSettings } = useScheduleData();
  const blurEnabled = globalSettings?.blur ?? true;
  const liquidGlassEnabled = blurEnabled && (globalSettings?.liquidGlass ?? true);
  const reduceTransparency = useReduceTransparencyPreference();
  const materialMode = resolveGlassMaterialMode({ blurEnabled, liquidGlassEnabled, reduceTransparency });

  // Older edge filters treat a GlassContainer as one solid rectangle, including the gaps.
  if (materialMode === "native-glass" && !headerControls) {
    const nativeGlass = getExpoGlassEffectComponents();
    if (nativeGlass?.GlassContainer) {
      const { GlassContainer } = nativeGlass;
      return (
        <GlassContainer spacing={spacing} style={style} {...rest}>
          {children}
        </GlassContainer>
      );
    }
  }

  return (
    <View style={style} {...rest}>
      {children}
    </View>
  );
}

export default function AppGlass({
  children,
  style,
  contentStyle,
  variant = "chrome",
  glassStyle = "regular",
  interactive = false,
  tintColor,
  solidColor,
  solidBorderColor,
  borderRadius = 20,
  elevated = false,
  blurIntensity,
  allowNativeGlass = true,
  themeColors: themeColorsProp,
  mode: modeProp,
  ...rest
}) {
  const { global: globalSettings } = useScheduleData();
  const appTheme = useAppTheme();
  const reduceTransparency = useReduceTransparencyPreference();

  const rawMode = Array.isArray(globalSettings?.theme) ? globalSettings.theme[0] : undefined;
  const mode = modeProp || appTheme.mode;
  const themeColors = themeColorsProp || appTheme.colors;
  const blurEnabled = globalSettings?.blur ?? true;
  const liquidGlassEnabled = blurEnabled && (globalSettings?.liquidGlass ?? true);
  const materialMode = resolveGlassMaterialMode({
    blurEnabled,
    liquidGlassEnabled,
    reduceTransparency,
    allowNativeGlass,
  });

  const tokens = getGlassSurfaceTokens({ themeColors, mode, rawMode, variant, tintColor });
  const onLayout = useHeaderGlass(materialMode === "native-glass" ? borderRadius : null, rest.onLayout);
  const radiusStyle = borderRadius != null ? { borderRadius } : null;

  if (materialMode === "native-glass") {
    const nativeGlass = getExpoGlassEffectComponents();
    if (nativeGlass?.GlassView) {
      const { GlassView } = nativeGlass;
      // UIKit supplies the rim and shadow. Additional shadows belong to fallback materials only.
      return (
        <GlassView
          glassEffectStyle={glassStyle}
          isInteractive={interactive}
          tintColor={tintColor}
          colorScheme={tokens.colorScheme}
          style={[
            radiusStyle,
            CONTINUOUS_CURVE,
            style,
            contentStyle,
          ]}
          {...rest}
          onLayout={onLayout}
        >
          {children}
        </GlassView>
      );
    }
  }

  if (materialMode === "blur-glass") {
    const isClearGlass = glassStyle === "clear";
    const resolvedIntensity = blurIntensity ?? (isClearGlass ? 18 : tokens.blurIntensity);
    const resolvedVeil = isClearGlass
      ? (tokens.isDark ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.14)")
      : tokens.veilColor;
    const resolvedBorder = isClearGlass
      ? (tokens.isDark ? "rgba(255,255,255,0.34)" : "rgba(255,255,255,0.78)")
      : (tokens.isDark ? tokens.rimColor : tokens.outerHairline);

    return (
      <View
        style={[
          styles.blurHost,
          radiusStyle,
          CONTINUOUS_CURVE,
          elevated && tokens.shadow,
          style,
          contentStyle,
        ]}
        {...rest}
      >
        <View
          pointerEvents="none"
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[
            StyleSheet.absoluteFill,
            styles.blurBackdrop,
            radiusStyle,
            CONTINUOUS_CURVE,
            { borderColor: resolvedBorder },
          ]}
        >
          <BlurView
            intensity={resolvedIntensity}
            tint={tokens.blurTint}
            style={StyleSheet.absoluteFill}
          />
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { backgroundColor: resolvedVeil }]}
          />
        </View>
        {children}
      </View>
    );
  }

  return (
    <View
      style={[
        styles.blurHost,
        radiusStyle,
        CONTINUOUS_CURVE,
        elevated && Platform.OS === "ios" && tokens.shadow,
        style,
        contentStyle,
      ]}
      {...rest}
    >
      <View
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[
          StyleSheet.absoluteFill,
          styles.solidSurface,
          radiusStyle,
          CONTINUOUS_CURVE,
          {
            backgroundColor: solidColor || tokens.solidBackground,
            borderColor: solidBorderColor || tokens.solidBorder,
          },
        ]}
      />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  blurHost: {
    position: "relative",
  },
  blurBackdrop: {
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth,
  },
  solidSurface: {
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth,
  },
});
