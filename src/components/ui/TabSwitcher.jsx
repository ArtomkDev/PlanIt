import React, { useLayoutEffect, useRef, useState } from "react";
import { View, Text, Pressable, StyleSheet, Animated, Easing, Platform } from "react-native";
import tinycolor from "tinycolor2";
import { triggerHaptic } from "../../utils/haptics";
import { toAriaKeyShortcuts } from "../../utils/keyShortcuts";
import { useHoverTip } from "./HoverTip";
import useReducedMotionPreference from "../../hooks/useReducedMotionPreference";
import { CONTROL_HEIGHT, RADIUS } from "../../config/uiTokens";

const IOS_CURVE = Platform.OS === "ios" ? { borderCurve: "continuous" } : null;

// A tab's `shortcut` names the key that picks it; on the web a hover shows it.
function SwitcherTab({ tab, isActive, themeColors, style, children, ...props }) {
  const hoverTip = useHoverTip({ shortcut: tab.shortcut, themeColors });
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={tab.label}
      accessibilityState={{ selected: isActive }}
      aria-selected={isActive}
      aria-keyshortcuts={toAriaKeyShortcuts(tab.shortcut)}
      {...(Platform.OS === "web" && !isActive ? { dataSet: { planitHover: "row" } } : {})}
      {...hoverTip.hoverProps}
      {...props}
      style={({ pressed }) => [style, pressed && styles.pressedTab]}
    >
      {children}
      {hoverTip.tip}
    </Pressable>
  );
}

export default function TabSwitcher({
  tabs,
  activeTab,
  onTabPress,
  themeColors,
  containerBackgroundColor,
  containerBorderColor = IOS_CURVE ? themeColors.borderColor : undefined,
  activeTabBackgroundColor,
  activeTextColor,
  withShadow = false,
  size = "default",
  style,
}) {
  const tabsKey = JSON.stringify(tabs.map(tab => tab.id));
  const [measurements, setMeasurements] = useState({ key: tabsKey, layouts: {} });
  const containerPadding = 4;
  const toolbar = size === "toolbar";
  const reduceMotion = useReducedMotionPreference();
  const indicatorPosition = useRef(new Animated.Value(0)).current;
  const previousLayout = useRef(null);
  const tabNodes = useRef([]);
  const activeIndex = tabs.findIndex(tab => tab.id === activeTab);
  const activeLayout = measurements.key === tabsKey && tabs.some(tab => tab.id === activeTab)
    ? measurements.layouts[activeTab]
    : undefined;

  const handleTabLayout = (id, event) => {
    const { x, width } = event.nativeEvent.layout;
    if (width <= 0) return;
    setMeasurements(prev => {
      const layouts = prev.key === tabsKey ? prev.layouts : {};
      if (layouts[id]?.x === x && layouts[id]?.width === width) return prev;
      return { key: tabsKey, layouts: { ...layouts, [id]: { x, width } } };
    });
  };

  useLayoutEffect(() => {
    const previous = previousLayout.current;
    if (!activeLayout) {
      previousLayout.current = null;
      return;
    }
    previousLayout.current = { id: activeTab, key: tabsKey, ...activeLayout };
    if (reduceMotion || !previous || previous.key !== tabsKey
      || previous.id === activeTab || previous.width !== activeLayout.width) {
      indicatorPosition.setValue(activeLayout.x);
      return;
    }
    const animation = Animated.timing(indicatorPosition, {
      toValue: activeLayout.x,
      duration: 180,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    return () => animation.stop();
  }, [activeTab, activeLayout?.x, activeLayout?.width, tabsKey, reduceMotion, indicatorPosition]);

  const handlePress = (id) => {
    if (activeTab !== id) {
      triggerHaptic("tab");
      onTabPress(id);
    }
  };

  const handleTabKeyDown = (event, index) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    let nextIndex;
    switch (event.key) {
      case "ArrowLeft": nextIndex = (index - 1 + tabs.length) % tabs.length; break;
      case "ArrowRight": nextIndex = (index + 1) % tabs.length; break;
      case "Home": nextIndex = 0; break;
      case "End": nextIndex = tabs.length - 1; break;
      case " ":
      case "Spacebar": nextIndex = index; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (nextIndex === index && event.repeat) return;
    if (nextIndex !== index) tabNodes.current[nextIndex]?.focus({ preventScroll: true });
    handlePress(tabs[nextIndex].id);
  };

  const bgColorContainer = containerBackgroundColor || themeColors.backgroundColor2;
  const bgColorActive = activeTabBackgroundColor || themeColors.accentColor;
  const finalActiveTextColor = activeTextColor || (bgColorActive === themeColors.accentColor ? themeColors.textOnAccent : themeColors.textColor);
  const iosShadowOpacity = IOS_CURVE && (tinycolor(bgColorContainer).isDark() ? 0.32 : 0.14);

  return (
    <View accessibilityRole="tablist" style={[
      styles.container,
      IOS_CURVE,
      {
        backgroundColor: bgColorContainer,
        padding: containerPadding,
        borderWidth: containerBorderColor ? StyleSheet.hairlineWidth : 0,
        borderColor: containerBorderColor,
      },
      toolbar && styles.toolbarContainer,
      style,
    ]}>
      {activeLayout && (
        <Animated.View
          pointerEvents="none"
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[
            styles.activeIndicator,
            IOS_CURVE,
            {
              backgroundColor: bgColorActive,
              transform: [{ translateX: indicatorPosition }],
              width: activeLayout.width,
              borderRadius: toolbar ? RADIUS.control : 8,
            },
            IOS_CURVE ? [styles.iosShadow, { shadowOpacity: iosShadowOpacity }] : withShadow && styles.shadow,
          ]}
        />
      )}

      {tabs.map((tab, index) => {
        const isActive = activeTab === tab.id;
        const compactTabs = tabs.length >= 4;
        return (
          <SwitcherTab
            tab={tab}
            isActive={isActive}
            themeColors={themeColors}
            key={`${tabsKey}:${tab.id}`}
            onLayout={(event) => handleTabLayout(tab.id, event)}
            style={[
              styles.tab,
              compactTabs && styles.compactTab,
              IOS_CURVE,
              toolbar && styles.toolbarTab,
              isActive && !activeLayout && { backgroundColor: bgColorActive },
            ]}
            onPress={() => handlePress(tab.id)}
            {...(Platform.OS === "web" && {
              ref: (node) => { tabNodes.current[index] = node; },
              tabIndex: index === Math.max(0, activeIndex) ? 0 : -1,
              onKeyDown: (event) => handleTabKeyDown(event, index),
            })}
          >
            <View style={styles.tabContent}>
              {tab.colorDot && (
                <View style={[styles.colorDot, { backgroundColor: tab.colorDot }]} />
              )}
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.76}
                style={[
                  styles.tabText,
                  compactTabs && styles.compactTabText,
                  { color: isActive ? finalActiveTextColor : themeColors.textColor },
                ]}
              >
                {tab.label}
              </Text>
            </View>
          </SwitcherTab>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    borderRadius: 12,
    marginBottom: 16,
    position: 'relative',
  },
  toolbarContainer: {
    height: CONTROL_HEIGHT.md,
    borderRadius: RADIUS.card,
    marginBottom: 0,
  },
  activeIndicator: {
    position: 'absolute',
    left: 0,
    top: 4, 
    bottom: 4,
  },
  tab: {
    flex: 1,
    minWidth: 0,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 10,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1,
  },
  compactTab: {
    paddingHorizontal: 4,
  },
  toolbarTab: {
    minHeight: CONTROL_HEIGHT.compact,
    paddingVertical: 8,
    borderRadius: RADIUS.control,
  },
  pressedTab: { opacity: 0.9 },
  tabContent: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  shadow: Platform.select({
    web: { boxShadow: "0px 1px 2px rgba(0,0,0,0.15)" },
    default: {
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.15,
      shadowRadius: 2,
      elevation: 2,
    },
  }),
  iosShadow: {
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 3,
  },
  colorDot: {
    flexShrink: 0,
    width: 14,
    height: 14,
    borderRadius: 7,
    marginRight: 8,
    borderWidth: 1,
    borderColor: "rgba(0,0,0,0.1)",
  },
  tabText: {
    flexShrink: 1,
    textAlign: "center",
    fontSize: 14,
    fontWeight: "600",
  },
  compactTabText: {
    fontSize: 13,
  },
});
