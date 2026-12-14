import React, { useRef } from "react";
import { Animated, Platform, StyleSheet, TouchableOpacity } from "react-native";
import { Plus } from "phosphor-react-native";
import AppGlass from "./AppGlass";
import useReducedMotionPreference from "../../hooks/useReducedMotionPreference";

const AnimatedTouchable = Animated.createAnimatedComponent(TouchableOpacity);

export default function FloatingActionButton({
  onPress,
  accessibilityLabel,
  themeColors,
  mode = "light",
  bottomOffset = 16,
  icon: Icon = Plus,
  iconSize = 24,
  style,
  testID,
}) {
  const isIos = Platform.OS === "ios";
  const reduceMotion = useReducedMotionPreference();
  const scale = useRef(new Animated.Value(1)).current;

  const animatePress = (toValue) => {
    if (!isIos || reduceMotion) {
      scale.setValue(1);
      return;
    }
    Animated.spring(scale, {
      toValue,
      speed: 32,
      bounciness: 4,
      useNativeDriver: true,
    }).start();
  };

  if (!isIos) {
    return (
      <TouchableOpacity
        testID={testID}
        style={[
          styles.fab,
          { backgroundColor: themeColors.accentColor, bottom: bottomOffset },
          style,
        ]}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={onPress}
        activeOpacity={0.8}
      >
        <Icon size={32} color={themeColors.textOnAccent} weight="bold" />
      </TouchableOpacity>
    );
  }

  return (
    <AnimatedTouchable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      activeOpacity={1}
      onPressIn={() => animatePress(0.97)}
      onPressOut={() => animatePress(1)}
      onPress={onPress}
      style={[
        styles.iosFabWrap,
        { bottom: bottomOffset, transform: [{ scale }] },
        style,
      ]}
    >
      {/* Same untinted material as the tab bar; only the glyph carries the accent. */}
      <AppGlass
        variant="chrome"
        glassStyle="regular"
        interactive
        elevated
        borderRadius={26}
        themeColors={themeColors}
        mode={mode}
        style={styles.iosFabGlass}
      >
        <Icon size={iconSize} color={themeColors.accentTextColor} weight="bold" />
      </AppGlass>
    </AnimatedTouchable>
  );
}

const styles = StyleSheet.create({
  fab: {
    position: "absolute",
    right: 20,
    width: 60,
    height: 60,
    borderRadius: 30,
    justifyContent: "center",
    alignItems: "center",
    elevation: 6,
    zIndex: 10,
    ...Platform.select({
      web: { boxShadow: "0px 4px 12px rgba(0,0,0,0.28)" },
      default: {
        shadowColor: "#000",
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.28,
        shadowRadius: 8,
      },
    }),
  },
  iosFabWrap: {
    position: "absolute",
    right: 20,
    width: 52,
    height: 52,
    zIndex: 10,
  },
  iosFabGlass: {
    width: 52,
    height: 52,
    justifyContent: "center",
    alignItems: "center",
  },
});
