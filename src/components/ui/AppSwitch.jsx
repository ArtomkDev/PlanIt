import React, { useEffect, useMemo, useRef } from "react";
import { Animated, Easing, Platform, Pressable, StyleSheet, Switch, View } from "react-native";
import { useOptionalScheduleData } from "../../context/ScheduleProvider";
import useReducedMotionPreference from "../../hooks/useReducedMotionPreference";
import { isIOSLiquidGlassRuntimeSupported } from "../../utils/iosGlass";

const DEFAULT_SIZES = {
  regular: {
    width: 52,
    height: 32,
    padding: 3,
    thumbWidth: 26,
    thumbHeight: 26,
  },
  small: {
    width: 44,
    height: 28,
    padding: 3,
    thumbWidth: 22,
    thumbHeight: 22,
  },
};

// Matches iOS 26 UISwitch intrinsic capsule (63x28) and wide pill thumb so toggling
// Liquid Glass or haptics on iPhone never changes switch shape or layout size.
const IOS_SIZES = {
  regular: {
    width: 63,
    height: 28,
    padding: 2,
    thumbWidth: 38,
    thumbHeight: 24,
  },
  small: {
    width: 54,
    height: 24,
    padding: 2,
    thumbWidth: 32,
    thumbHeight: 20,
  },
};

const getSize = (size, isIOS) => {
  const table = isIOS ? IOS_SIZES : DEFAULT_SIZES;
  return table[size] || table.regular;
};

export default function AppSwitch({
  value = false,
  onValueChange,
  onChange,
  onPressIn,
  onPressOut,
  disabled = false,
  size = "regular",
  themeColors,
  style,
  accessibilityLabel,
  testID,
  hitSlop = 8,
  interactive = true,
  ...pressableProps
}) {
  const isOn = value === true;
  const isIOS = Platform.OS === "ios";
  const scheduleData = useOptionalScheduleData();
  const blurEnabled = scheduleData?.global?.blur ?? true;
  const liquidGlassEnabled = blurEnabled && (scheduleData?.global?.liquidGlass ?? true);
  const hapticsEnabled = scheduleData?.global?.hapticsEnabled !== false;
  // UIKit's native UISwitch always fires system Taptic feedback with no public iOS API to silence it.
  // When in-app haptics are off, render the matching-geometry custom iOS switch instead so it stays silent.
  const useNativeLiquidGlassSwitch =
    isIOSLiquidGlassRuntimeSupported() && liquidGlassEnabled && hapticsEnabled;
  const canInteractNatively = interactive || Boolean(onValueChange || onChange);
  const reduceMotion = useReducedMotionPreference();
  const metrics = getSize(size, isIOS);
  const progress = useRef(new Animated.Value(isOn ? 1 : 0)).current;
  const pressScale = useRef(new Animated.Value(1)).current;

  const colors = useMemo(() => {
    const isDarkTheme = themeColors?.textColor === "#FFFFFF";
    const nativeInactiveTrack = themeColors?.backgroundColor3 || themeColors?.borderColor || "#D1D5DB";
    const inactiveTrack = isIOS
      ? (isDarkTheme ? "rgba(120, 120, 128, 0.34)" : "rgba(120, 120, 128, 0.18)")
      : nativeInactiveTrack;
    const activeTrack = themeColors?.accentColor || "#3B82F6";
    const thumb = "#FFFFFF";

    return {
      inactiveTrack,
      nativeInactiveTrack,
      activeTrack,
      inactiveBorder: themeColors?.textColor3 || themeColors?.borderColor || inactiveTrack,
      activeBorder: themeColors?.accentTextColor || activeTrack,
      thumb,
    };
  }, [isIOS, themeColors]);

  useEffect(() => {
    if (useNativeLiquidGlassSwitch) {
      progress.setValue(isOn ? 1 : 0);
      return undefined;
    }
    const animation = Animated.timing(progress, {
      toValue: isOn ? 1 : 0,
      duration: reduceMotion ? 0 : 190,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    return () => animation.stop();
  }, [isOn, progress, reduceMotion, useNativeLiquidGlassSwitch]);

  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, metrics.width - metrics.thumbWidth - metrics.padding * 2],
  });

  const handlePress = (event) => {
    event?.stopPropagation?.();
    if (disabled || !interactive) return;

    const nextValue = !isOn;
    onValueChange?.(nextValue);
    onChange?.({ nativeEvent: { value: nextValue } });
  };

  const handleNativeValueChange = (nextValue) => {
    if (disabled || !canInteractNatively) return;
    onValueChange?.(nextValue);
    onChange?.({ nativeEvent: { value: nextValue } });
  };

  const animatePress = (toValue) => {
    if (reduceMotion) {
      pressScale.setValue(1);
      return;
    }
    Animated.spring(pressScale, {
      toValue,
      speed: 26,
      bounciness: 6,
      useNativeDriver: Platform.OS !== "web",
    }).start();
  };

  const { onKeyDown, ...restPressableProps } = pressableProps;

  const handleKeyDown = (event) => {
    onKeyDown?.(event);
    if (event.key !== " " || event.defaultPrevented || disabled || !interactive) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) handlePress(event);
  };

  if (useNativeLiquidGlassSwitch) {
    // Native UISwitch on iOS 26+ delivers authentic press-and-drag Liquid Glass lensing and refraction
    // while tinting the active track with PlanIt's accent color. Leave thumbColor and ios_backgroundColor
    // unset so UIKit keeps the native 63x28 capsule and morphing glass thumb without a box behind it.
    return (
      <View
        pointerEvents={canInteractNatively ? "auto" : "none"}
        accessible={false}
        accessibilityElementsHidden={!interactive}
        importantForAccessibility={interactive ? "auto" : "no-hide-descendants"}
        style={[
          styles.nativeWrap,
          size === "small" && styles.nativeSmall,
          disabled && styles.disabled,
          style,
        ]}
      >
        <Switch
          testID={testID}
          value={isOn}
          disabled={disabled || !canInteractNatively}
          accessibilityLabel={interactive ? accessibilityLabel : undefined}
          trackColor={{ false: colors.nativeInactiveTrack, true: colors.activeTrack }}
          onValueChange={handleNativeValueChange}
        />
      </View>
    );
  }

  return (
    <Pressable
      {...restPressableProps}
      {...(Platform.OS === "web" ? { onKeyDown: handleKeyDown } : {})}
      accessibilityElementsHidden={!interactive}
      accessibilityLabel={interactive ? accessibilityLabel : undefined}
      accessibilityRole={interactive ? "switch" : undefined}
      accessibilityState={interactive ? { checked: isOn, disabled } : undefined}
      aria-checked={interactive ? isOn : undefined}
      aria-disabled={interactive ? disabled : undefined}
      disabled={disabled || !interactive}
      pointerEvents={interactive ? "auto" : "none"}
      importantForAccessibility={interactive ? "auto" : "no-hide-descendants"}
      hitSlop={hitSlop}
      onPress={handlePress}
      onPressIn={(event) => {
        event?.stopPropagation?.();
        onPressIn?.(event);
        if (!disabled && interactive) animatePress(isIOS ? 0.96 : 0.94);
      }}
      onPressOut={(event) => {
        event?.stopPropagation?.();
        onPressOut?.(event);
        animatePress(1);
      }}
      style={[styles.pressable, disabled && styles.disabledCursor, style]}
      testID={testID}
    >
      <Animated.View
        style={[
          styles.track,
          isIOS && styles.iosTrack,
          disabled && styles.disabled,
          {
            width: metrics.width,
            height: metrics.height,
            padding: metrics.padding,
            borderRadius: metrics.height / 2,
            backgroundColor: isOn ? colors.activeTrack : colors.inactiveTrack,
            borderColor: isIOS ? "transparent" : (isOn ? colors.activeBorder : colors.inactiveBorder),
          },
        ]}
      >
        <Animated.View
          style={[
            styles.thumb,
            isIOS && styles.iosThumb,
            {
              width: metrics.thumbWidth,
              height: metrics.thumbHeight,
              borderRadius: metrics.thumbHeight / 2,
              backgroundColor: colors.thumb,
              transform: [{ translateX }, { scale: pressScale }],
            },
          ]}
        />
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pressable: {
    ...Platform.select({
      web: { cursor: "pointer" },
      default: null,
    }),
  },
  nativeWrap: {
    overflow: "visible",
    justifyContent: "center",
    alignItems: "center",
  },
  nativeSmall: {
    transform: [{ scale: 0.86 }],
  },
  track: {
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: "center",
    overflow: "hidden",
  },
  iosTrack: {
    borderWidth: 0,
    overflow: "visible",
  },

  thumb: {
    ...Platform.select({
      web: {
        boxShadow: "0 2px 8px rgba(0,0,0,0.24)",
      },
      default: {
        shadowColor: "#000",
        shadowOpacity: 0.24,
        shadowRadius: 4,
        shadowOffset: { width: 0, height: 2 },
        elevation: 3,
      },
    }),
  },
  iosThumb: {
    shadowOpacity: 0.18,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1.5 },
  },

  disabled: {
    opacity: 0.48,
  },
  disabledCursor: {
    ...Platform.select({
      web: { cursor: "not-allowed" },
      default: null,
    }),
  },
});
