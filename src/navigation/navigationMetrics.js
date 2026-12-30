import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';

export const LIQUID_GLASS_NAVIGATION_STYLE = 'liquidGlass';
export const CUSTOM_NAVIGATION_STYLE_KEYS = Object.freeze(['classic', 'floating', 'dot']);
export const NAVIGATION_STYLE_KEYS = Object.freeze([
  ...CUSTOM_NAVIGATION_STYLE_KEYS,
  LIQUID_GLASS_NAVIGATION_STYLE,
]);

const getIOSMajorVersion = () => {
  if (Platform.OS !== 'ios') return 0;

  const version = Platform.Version;
  if (typeof version === 'number') return Math.floor(version);
  if (typeof version === 'string') {
    const parsed = Number.parseInt(version.split('.')[0], 10);
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  return 0;
};

const isExpoGo = () => (
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient
);

const isNativeLiquidGlassDisabled = () => {
  try {
    const { requireOptionalNativeModule } = require('expo');
    const mod = typeof requireOptionalNativeModule === 'function'
      ? requireOptionalNativeModule('ExpoGlassEffect')
      : null;
    if (mod && mod.isLiquidGlassAvailable === false) return true;
  } catch {
    // Ignore when optional Expo native helper is absent in minimal test mocks.
  }
  return false;
};

export const isLiquidGlassNavigationSupported = () => (
  Platform.OS === 'ios'
  && !Platform.isPad
  && !isExpoGo()
  && getIOSMajorVersion() >= 26
  && !isNativeLiquidGlassDisabled()
);

export const getDefaultNavigationStyle = () => (
  isLiquidGlassNavigationSupported() ? LIQUID_GLASS_NAVIGATION_STYLE : 'classic'
);

export const getAvailableNavigationStyleKeys = () => (
  isLiquidGlassNavigationSupported()
    ? NAVIGATION_STYLE_KEYS
    : CUSTOM_NAVIGATION_STYLE_KEYS
);

export const resolveNavigationStyle = (style, fallback = getDefaultNavigationStyle()) => {
  if (style === LIQUID_GLASS_NAVIGATION_STYLE) {
    return isLiquidGlassNavigationSupported() ? style : 'classic';
  }

  if (CUSTOM_NAVIGATION_STYLE_KEYS.includes(style)) {
    return style;
  }

  return fallback;
};

// On first launch on an iOS 26+ iPhone, default to Liquid Glass even when the user's
// cloud profile carries an Android/Web style, without overwriting that cross-platform choice.
export const resolveInitialDeviceNavigationStyle = (cloudStyle) => (
  isLiquidGlassNavigationSupported()
    ? LIQUID_GLASS_NAVIGATION_STYLE
    : resolveNavigationStyle(cloudStyle)
);

export const resolveCloudNavigationStyle = (nextStyle, previousCloudStyle) => {
  if (
    nextStyle === LIQUID_GLASS_NAVIGATION_STYLE
    && previousCloudStyle
    && previousCloudStyle !== LIQUID_GLASS_NAVIGATION_STYLE
  ) {
    return previousCloudStyle;
  }
  return nextStyle;
};

export const usesNativeTabBar = (settings) => (
  resolveNavigationStyle(settings?.navigationStyle) === LIQUID_GLASS_NAVIGATION_STYLE
  && (settings?.blur ?? true)
  && (settings?.liquidGlass ?? true)
);

// The native bar's reserved height already leaves room above the glass; custom bars are measured edge to edge.
export const getFloatingActionGap = (settings) => (usesNativeTabBar(settings) ? 0 : 16);

export const usesFloatingBottomNavigation = (style) => {
  const resolved = resolveNavigationStyle(style);
  return resolved === 'floating' || resolved === LIQUID_GLASS_NAVIGATION_STYLE;
};

export function getFloatingBarLayout(width, bottomInset, showLabels, native = false) {
  if (native) {
    // UIKit exposes the reserved space but not the two glass frames. The detached
    // action and the tab capsule share a diameter and an outer screen margin.
    const margin = Math.min(21, Math.max(8, bottomInset));
    return { height: 62, bottom: margin, margin, gap: 8 };
  }
  const metrics = NAVIGATION_METRICS.floating;
  return {
    height: showLabels ? metrics.heightWithLabels : metrics.heightIconsOnly,
    bottom: bottomInset + metrics.bottomGap,
    margin: width < 360 ? 8 : metrics.horizontalMargin,
    gap: 8,
  };
}

export const getNavigationPlacement = (windowClass, supportsWideLayout, sidebarPreference = 'auto') => {
  if (!supportsWideLayout || windowClass === 'compact') return 'bottom';
  if (sidebarPreference === 'expanded') return 'sidebar';
  if (sidebarPreference === 'collapsed') return 'rail';
  return windowClass === 'large' || windowClass === 'xlarge' ? 'sidebar' : 'rail';
};

const ATTACHED_CREATE_BUTTON = Object.freeze({ width: 52, height: 38, radius: 14, iconSize: 22 });

export const NAVIGATION_METRICS = Object.freeze({
  classic: {
    placement: 'attached',
    heightWithLabels: 52,
    heightIconsOnly: 48,
    horizontalMargin: 0,
    radius: 0,
    bottomGap: 0,
    rowPaddingHorizontal: 8,
    iconSize: 22,
    labelSize: 10,
    indicator: {
      type: 'line',
      width: 30,
      height: 3,
      radius: 2,
      top: 0,
    },
    createButton: ATTACHED_CREATE_BUTTON,
  },
  floating: {
    placement: 'floating',
    heightWithLabels: 58,
    heightIconsOnly: 52,
    horizontalMargin: 14,
    radius: 29,
    bottomGap: 10,
    rowPaddingHorizontal: 6,
    iconSize: 22,
    labelSize: 10,
    indicator: {
      type: 'pill',
      width: '100%',
      heightWithLabels: 46,
      heightIconsOnly: 40,
      radius: 23,
    },
  },
  dot: {
    placement: 'attached',
    heightWithLabels: 54,
    heightIconsOnly: 48,
    horizontalMargin: 0,
    radius: 0,
    bottomGap: 0,
    rowPaddingHorizontal: 10,
    iconSize: 22,
    labelSize: 10,
    indicator: {
      type: 'dot',
      size: 6,
      radius: 3,
      topWithLabels: 45,
      topIconsOnly: 36,
    },
    labelMarginBottom: 4,
    createButton: ATTACHED_CREATE_BUTTON,
  },
  liquidGlass: {
    placement: 'native',
    heightWithLabels: 58,
    heightIconsOnly: 52,
    horizontalMargin: 14,
    radius: 29,
    bottomGap: 10,
    rowPaddingHorizontal: 8,
    iconSize: 22,
    labelSize: 10,
    indicator: {
      type: 'pill',
      width: '82%',
      heightWithLabels: 42,
      heightIconsOnly: 38,
      radius: 21,
    },
  },
});
