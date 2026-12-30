import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { View, Text, Pressable, StyleSheet, Platform } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Reanimated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import tinycolor from "tinycolor2";
import { useOptionalScheduleData } from "../../context/ScheduleProvider";
import { triggerHaptic } from "../../utils/haptics";
import { getExpoGlassEffectComponents } from "../../utils/iosGlass";
import { toAriaKeyShortcuts } from "../../utils/keyShortcuts";
import { useHoverTip } from "./HoverTip";
import NativeSegmentedTabs, { isNativeSegmentedTabsAvailable } from "./NativeSegmentedTabs";
import useReducedMotionPreference from "../../hooks/useReducedMotionPreference";
import { CONTROL_HEIGHT, RADIUS } from "../../config/uiTokens";

const IOS_CURVE = Platform.OS === "ios" ? { borderCurve: "continuous" } : null;
const CONTAINER_PADDING = 4;
const SLIDE = { duration: 180, easing: Easing.out(Easing.cubic) };
const SETTLE = { damping: 18, stiffness: 260, mass: 0.7 };
// How far a finger moves sideways on the selected tab before it drags the selection, and up or down before it lets go.
const DRAG_SLOP = 6;
const SCROLL_SLOP = 10;

// A tab's `shortcut` names the key that picks it; on the web a hover shows it.
function SwitcherTab({ tab, isActive, themeColors, style, children, ...props }) {
  const hoverTip = useHoverTip({ shortcut: tab.shortcut, themeColors });
  const label = tab.count == null ? tab.label : `${tab.label}, ${tab.count}`;
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={tab.accessibilityLabel ?? label}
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
  insideHorizontalScroll = false,
  size = "default",
  borderRadius = size === "toolbar" ? RADIUS.card : RADIUS.button,
  style,
}) {
  const scheduleData = useOptionalScheduleData();
  const globalSettings = scheduleData?.global;
  const useGlass = Boolean(IOS_CURVE && globalSettings
    && (globalSettings.blur ?? true) && (globalSettings.liquidGlass ?? true)
    && getExpoGlassEffectComponents());
  const tabsKey = JSON.stringify(tabs.map(tab => tab.id));
  const [measurements, setMeasurements] = useState({ key: tabsKey, layouts: {} });
  const toolbar = size === "toolbar";
  const reduceMotion = useReducedMotionPreference();
  const position = useSharedValue(0);
  const indicatorWidth = useSharedValue(0);
  // The selection grows while it is held or dragged, like the system segmented control.
  const lift = useSharedValue(0);
  const touchStart = useSharedValue({ x: 0, y: 0, dragging: false });
  const dragTarget = useSharedValue(null);
  const previousLayout = useRef(null);
  const tabNodes = useRef([]);
  const [dragTargetId, setDragTargetId] = useState(null);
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
    if (reduceMotion || !previous || previous.key !== tabsKey || previous.id === activeTab) {
      position.value = activeLayout.x;
      indicatorWidth.value = activeLayout.width;
      return;
    }
    if (previous.width !== activeLayout.width) indicatorWidth.value = withTiming(activeLayout.width, SLIDE);
    position.value = withTiming(activeLayout.x, SLIDE);
  }, [activeTab, activeLayout?.x, activeLayout?.width, tabsKey, reduceMotion, position, indicatorWidth]);

  const handlePress = useCallback((id) => {
    if (activeTab !== id) {
      triggerHaptic("tab");
      onTabPress(id);
    }
  }, [activeTab, onTabPress]);

  const slotsKey = measurements.key === tabsKey
    ? JSON.stringify(tabs.map(tab => measurements.layouts[tab.id] && { id: tab.id, ...measurements.layouts[tab.id] }).filter(Boolean))
    : "[]";
  const highlightDragTarget = useCallback((id) => {
    setDragTargetId(id);
    triggerHaptic("selection");
  }, []);
  const finishDrag = useCallback((id) => {
    setDragTargetId(null);
    handlePress(id);
  }, [handlePress]);

  // A press on the selected tab that moves sideways drags the selection along the track; it lands on the nearest tab.
  // The gesture runs on the UI thread, so a re-render while it settles cannot put the selection back where the finger was.
  const dragGesture = useMemo(() => {
    const slots = JSON.parse(slotsKey);
    const start = slots.find(slot => slot.id === activeTab);
    const width = start?.width ?? 0;
    const minX = slots.length ? Math.min(...slots.map(slot => slot.x)) : 0;
    const maxX = slots.length ? Math.max(...slots.map(slot => slot.x + slot.width)) - width : 0;
    const nearest = (x) => {
      "worklet";
      let closest = start;
      for (const slot of slots) {
        if (Math.abs(slot.x + slot.width / 2 - x - width / 2) < Math.abs(closest.x + closest.width / 2 - x - width / 2)) closest = slot;
      }
      return closest;
    };
    return Gesture.Pan()
      .enabled(!insideHorizontalScroll && Boolean(start) && slots.length > 1)
      .manualActivation(true)
      .onTouchesDown((event, manager) => {
        const touch = event.allTouches[0];
        if (!touch || touch.x < start.x || touch.x > start.x + width) {
          manager.fail();
          return;
        }
        touchStart.value = { x: touch.x, y: touch.y, dragging: false };
        dragTarget.value = start.id;
        if (!reduceMotion) lift.value = withSpring(1, SETTLE);
      })
      .onTouchesMove((event, manager) => {
        const touch = event.allTouches[0];
        // Once the selection moves it stays with the finger until the finger lifts, however the finger moves.
        if (!touch || touchStart.value.dragging) return;
        const dx = Math.abs(touch.x - touchStart.value.x);
        const dy = Math.abs(touch.y - touchStart.value.y);
        if (dy > SCROLL_SLOP && dy > dx) manager.fail();
        else if (dx > DRAG_SLOP) {
          touchStart.value = { ...touchStart.value, dragging: true };
          manager.activate();
        }
      })
      .onUpdate((event) => {
        const x = Math.min(maxX, Math.max(minX, start.x + event.translationX));
        position.value = x;
        const target = nearest(x);
        if (target.id !== dragTarget.value) {
          dragTarget.value = target.id;
          runOnJS(highlightDragTarget)(target.id);
        }
      })
      // A drag the system takes over, such as a scroll, puts the selection back.
      .onEnd((_, success) => {
        const target = success ? nearest(position.value) : start;
        position.value = reduceMotion ? target.x : withSpring(target.x, SETTLE);
        runOnJS(finishDrag)(target.id);
      })
      .onFinalize(() => {
        lift.value = reduceMotion ? 0 : withSpring(0, SETTLE);
      });
  }, [slotsKey, activeTab, insideHorizontalScroll, reduceMotion, position, lift, touchStart, dragTarget, highlightDragTarget, finishDrag]);

  const indicatorMotion = useAnimatedStyle(() => ({
    width: indicatorWidth.value,
    transform: [
      { translateX: position.value },
      { scaleX: 1 + lift.value * 0.08 },
      { scaleY: 1 + lift.value * 0.16 },
    ],
  }));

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
    if (nextIndex !== index) {
      const next = tabNodes.current[nextIndex];
      next?.focus({ preventScroll: true });
      if (insideHorizontalScroll) next?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
    handlePress(tabs[nextIndex].id);
  };

  if (useGlass && isNativeSegmentedTabsAvailable()) {
    return <NativeSegmentedTabs tabs={tabs} activeTab={activeTab} onTabPress={handlePress}
      themeColors={themeColors} size={size} style={style} />;
  }

  const bgColorContainer = containerBackgroundColor || themeColors.backgroundColor2;
  // The solid accent is left to the main action, so a choice next to it does not look like a second button.
  const bgColorActive = activeTabBackgroundColor || themeColors.accentSoft;
  const activeLabelColor = useGlass ? themeColors.textColor
    : activeTextColor || (!activeTabBackgroundColor ? themeColors.accentTextColor
      : bgColorActive === themeColors.accentColor ? themeColors.textOnAccent : themeColors.textColor);
  const iosShadowOpacity = IOS_CURVE && (tinycolor(bgColorContainer).isDark() ? 0.32 : 0.14);
  const glassTrackColor = useGlass ? tinycolor(bgColorContainer).setAlpha(0.66).toRgbString() : null;
  const glassPlaceholderColor = useGlass ? tinycolor(themeColors.textColor).setAlpha(0.13).toRgbString() : null;
  const AppGlass = useGlass ? require("./AppGlass").default : null;
  const pillRadius = useGlass ? RADIUS.pill : borderRadius - CONTAINER_PADDING;
  return (
    <GestureDetector gesture={dragGesture} touchAction={insideHorizontalScroll ? "auto" : "pan-y"}>
      <View accessibilityRole="tablist" style={[
        styles.container,
        IOS_CURVE,
        {
          backgroundColor: glassTrackColor ?? bgColorContainer,
          borderRadius,
          padding: CONTAINER_PADDING,
          borderWidth: containerBorderColor ? StyleSheet.hairlineWidth : 0,
          borderColor: containerBorderColor,
        },
        toolbar && styles.toolbarContainer,
        style,
        useGlass && styles.glassCapsule,
      ]}>
        {activeLayout && (
          <Reanimated.View
            pointerEvents="none"
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[
              styles.activeIndicator,
              IOS_CURVE,
              {
                backgroundColor: useGlass ? "transparent" : bgColorActive,
                borderRadius: pillRadius,
              },
              !useGlass && (IOS_CURVE ? [styles.iosShadow, { shadowOpacity: iosShadowOpacity }] : withShadow && styles.shadow),
              indicatorMotion,
            ]}
          >
            {AppGlass && <AppGlass variant="pill" borderRadius={pillRadius} themeColors={themeColors}
              style={StyleSheet.absoluteFill} />}
          </Reanimated.View>
        )}

        {tabs.map((tab, index) => {
          const isActive = activeTab === tab.id;
          const isHighlighted = (dragTargetId ?? activeTab) === tab.id;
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
                tabs.length > 2 && styles.fittedTab,
                compactTabs && styles.compactTab,
                IOS_CURVE,
                toolbar && styles.toolbarTab,
                { borderRadius: pillRadius },
                isActive && !activeLayout && { backgroundColor: glassPlaceholderColor ?? bgColorActive },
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
                    useGlass && isHighlighted && styles.glassActiveText,
                    { color: isHighlighted ? activeLabelColor : themeColors.textColor },
                  ]}
                >
                  {tab.label}
                </Text>
                {tab.count != null && (
                  <View style={[styles.countBadge, { backgroundColor: themeColors.backgroundColor3 }]}>
                    <Text numberOfLines={1} style={[styles.countText, { color: themeColors.textColor2 }]}>{tab.count}</Text>
                  </View>
                )}
              </View>
            </SwitcherTab>
          );
        })}

      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    marginBottom: 16,
    position: 'relative',
  },
  toolbarContainer: {
    height: CONTROL_HEIGHT.md,
    marginBottom: 0,
  },
  glassCapsule: {
    borderRadius: RADIUS.pill,
  },
  activeIndicator: {
    position: 'absolute',
    left: 0,
    top: CONTAINER_PADDING,
    bottom: CONTAINER_PADDING,
  },
  tab: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 8,
    paddingVertical: 10,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1,
    // Dragging the selection across the labels must not select their text.
    ...(Platform.OS === "web" && { userSelect: "none" }),
  },
  // Three labels rarely fit equal shares of a phone's width, so a long one takes room from the short ones.
  fittedTab: { flexBasis: "auto" },
  compactTab: { paddingHorizontal: 2 },
  toolbarTab: {
    minHeight: CONTROL_HEIGHT.compact,
    paddingVertical: 8,
  },
  pressedTab: { opacity: 0.9 },
  tabContent: {
    maxWidth: "100%",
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
  glassActiveText: {
    fontWeight: "700",
  },
  countBadge: {
    marginStart: 5,
    minWidth: 20,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 5,
    paddingVertical: 2,
    alignItems: "center",
  },
  countText: {
    fontSize: 11,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
});
