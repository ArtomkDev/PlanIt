import { Platform } from "react-native";
import { colorWithAlpha } from "./gradientColors";

let cachedNativeModule;
let cachedGlassPackage;

const getIOSMajorVersion = () => {
  if (Platform.OS !== "ios") return 0;
  const version = Platform.Version;
  if (typeof version === "number") return Math.floor(version);
  if (typeof version === "string") {
    const parsed = Number.parseInt(version.split(".")[0], 10);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
};

const getNativeGlassModule = () => {
  if (Platform.OS !== "ios") return null;
  if (cachedNativeModule !== undefined) return cachedNativeModule;

  try {
    const { requireOptionalNativeModule } = require("expo");
    cachedNativeModule = typeof requireOptionalNativeModule === "function"
      ? requireOptionalNativeModule("ExpoGlassEffect")
      : null;
  } catch {
    cachedNativeModule = null;
  }

  return cachedNativeModule;
};

// True for built-in UIKit controls (e.g. UISwitch) that natively adopt iOS 26 Liquid Glass
// even before ExpoGlassEffect is linked into the binary.
export const isIOSLiquidGlassRuntimeSupported = () => {
  if (Platform.OS !== "ios" || getIOSMajorVersion() < 26) return false;
  const nativeModule = getNativeGlassModule();
  if (nativeModule && nativeModule.isLiquidGlassAvailable === false) return false;
  return true;
};

export const isNativeLiquidGlassSupported = () => {
  const nativeModule = getNativeGlassModule();
  if (!nativeModule) return false;
  return Boolean(nativeModule.isLiquidGlassAvailable && nativeModule.isGlassEffectAPIAvailable);
};

export const getExpoGlassEffectComponents = () => {
  if (!isNativeLiquidGlassSupported()) return null;
  if (cachedGlassPackage !== undefined) return cachedGlassPackage;

  try {
    const mod = require("expo-glass-effect");
    cachedGlassPackage = mod?.GlassView
      ? { GlassView: mod.GlassView, GlassContainer: mod.GlassContainer || null }
      : null;
  } catch {
    cachedGlassPackage = null;
  }

  return cachedGlassPackage;
};

export const resolveGlassMaterialMode = ({
  platform = Platform.OS,
  blurEnabled = true,
  liquidGlassEnabled = true,
  reduceTransparency = false,
  allowNativeGlass = true,
  nativeGlassSupported,
} = {}) => {
  if (!blurEnabled) return "solid";
  if (platform === "android") return "solid";
  if (platform === "web") return reduceTransparency ? "solid" : "web-glass";
  if (platform !== "ios") return "solid";

  // Native UIGlassEffect handles iOS 26.1+ Clear/Tinted, Reduce Transparency, and Increase Contrast
  // directly in UIKit, matching native UITabBar and Apple system controls.
  const hasNative = nativeGlassSupported ?? isNativeLiquidGlassSupported();
  if (allowNativeGlass && liquidGlassEnabled && hasNative) return "native-glass";
  if (reduceTransparency) return "solid";
  return "blur-glass";
};

const IOS_MATERIAL_TINTS = Object.freeze({
  ultraThin: { light: "systemUltraThinMaterialLight", dark: "systemUltraThinMaterialDark" },
  thin: { light: "systemThinMaterialLight", dark: "systemThinMaterialDark" },
  regular: { light: "systemMaterialLight", dark: "systemMaterialDark" },
  thick: { light: "systemThickMaterialLight", dark: "systemThickMaterialDark" },
  chrome: { light: "systemChromeMaterialLight", dark: "systemChromeMaterialDark" },
});

export const getIOSBlurTint = (mode = "light", material = "chrome") => {
  const isDark = mode === "dark" || mode === "oled";
  const family = IOS_MATERIAL_TINTS[material] || IOS_MATERIAL_TINTS.chrome;
  return isDark ? family.dark : family.light;
};

export const getIOSBlurIntensity = (variant = "chrome", mode = "light") => {
  const isOled = mode === "oled";
  switch (variant) {
    case "control":
      return isOled ? 48 : 56;
    case "pill":
      return isOled ? 52 : 62;
    case "prominent":
      return isOled ? 62 : 72;
    case "sheet":
      return isOled ? 68 : 78;
    case "header":
      return isOled ? 58 : 66;
    default:
      return isOled ? 56 : 64;
  }
};

export const getGlassSurfaceTokens = ({
  themeColors,
  mode = "light",
  rawMode,
  variant = "chrome",
  tintColor,
}) => {
  const isDark = mode === "dark" || mode === "oled";
  const isOled = mode === "oled";

  // Keep older-iOS BlurView veils light so UIKit's native UIBlurEffect material breathes instead
  // of looking like flat opaque gray paint.
  const veilAlphaByVariant = {
    chrome: isOled ? 0.24 : isDark ? 0.16 : 0.18,
    header: isOled ? 0.30 : isDark ? 0.20 : 0.22,
    control: isOled ? 0.18 : isDark ? 0.12 : 0.16,
    pill: isOled ? 0.18 : isDark ? 0.12 : 0.16,
    prominent: isOled ? 0.30 : isDark ? 0.22 : 0.26,
    sheet: isOled ? 0.42 : isDark ? 0.34 : 0.38,
  };

  const veilBase = tintColor || (isOled ? "#0B0B0D" : themeColors?.backgroundColor2 || (isDark ? "#1C1C1E" : "#FFFFFF"));
  const veilAlpha = tintColor
    ? (variant === "prominent" ? (isDark ? 0.56 : 0.64) : (isDark ? 0.20 : 0.16))
    : (veilAlphaByVariant[variant] ?? veilAlphaByVariant.chrome);

  const rimColor = isOled
    ? "rgba(255,255,255,0.18)"
    : isDark
      ? "rgba(255,255,255,0.16)"
      : "rgba(255,255,255,0.72)";

  const outerHairline = isOled
    ? "rgba(255,255,255,0.14)"
    : isDark
      ? "rgba(255,255,255,0.14)"
      : "rgba(15,23,42,0.09)";

  const shadow = {
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: variant === "control" ? 4 : 8 },
    shadowOpacity: isOled ? 0.38 : isDark ? 0.28 : 0.11,
    shadowRadius: variant === "control" ? 12 : 20,
  };

  const blurMaterial = variant === "control" || variant === "pill"
    ? "ultraThin"
    : variant === "chrome"
      ? "thin"
      : "regular";

  return {
    isDark,
    isOled,
    colorScheme: rawMode === "system" ? "auto" : (isDark ? "dark" : "light"),
    blurTint: getIOSBlurTint(mode, blurMaterial),
    blurIntensity: getIOSBlurIntensity(variant, mode),
    veilColor: colorWithAlpha(veilBase, veilAlpha, veilBase),
    rimColor,
    outerHairline,
    shadow,
    solidBackground: (variant === "prominent" && tintColor) || themeColors?.backgroundColor2 || (isDark ? "#1C1C1E" : "#FFFFFF"),
    solidBorder: themeColors?.borderColor || (isDark ? "#2D2D33" : "#E2E8F0"),
  };
};

// Exposed for tests that exercise different iOS binaries/versions in the same Node process.
export const __resetIOSGlassCacheForTests = () => {
  cachedNativeModule = undefined;
  cachedGlassPackage = undefined;
};
