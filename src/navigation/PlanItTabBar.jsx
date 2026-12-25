import React, { startTransition, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Animated, Easing, Keyboard, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Plus } from 'phosphor-react-native';
import { useScheduleData } from '../context/ScheduleProvider';
import themes from '../config/themes';
import { SPACE } from '../config/uiTokens';
import AppBlur from '../components/ui/AppBlur';
import AppGlass from '../components/ui/AppGlass';
import IconButton from '../components/ui/IconButton';
import { formatBadge } from '../components/ui/MenuItem';
import { getFloatingBarLayout, LIQUID_GLASS_NAVIGATION_STYLE, NAVIGATION_METRICS, resolveNavigationStyle } from './navigationMetrics';
import { triggerHaptic } from '../utils/haptics';
import useReducedMotionPreference from '../hooks/useReducedMotionPreference';
import useWindowClass from '../hooks/useWindowClass';

const ACTIVE_TRANSITION = {
  duration: 160,
  easing: Easing.out(Easing.cubic),
  useNativeDriver: Platform.OS !== 'web',
};

const hexToRgba = (color, opacity) => {
  if (typeof color !== 'string' || !color.startsWith('#')) {
    return color;
  }

  const hex = color.replace('#', '');
  const normalized = hex.length === 3
    ? hex.split('').map((char) => char + char).join('')
    : hex.slice(0, 6);
  const intValue = Number.parseInt(normalized, 16);

  if (Number.isNaN(intValue)) {
    return color;
  }

  const r = (intValue >> 16) & 255;
  const g = (intValue >> 8) & 255;
  const b = intValue & 255;
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
};

const TAB_BAR_VARIANTS = {
  classic: {
    blurIntensity: 72,
    activeIconScale: 1.06,
    activeIconLift: -2,
    getSurfaceFillColor: ({ themeColors }) => (
      Platform.OS === 'android'
        ? themeColors.backgroundColor2
        : hexToRgba(themeColors.backgroundColor2, 0.9)
    ),
    getSurfaceOuterStyle: () => null,
    getSurfaceClipStyle: ({ themeColors }) => [
      styles.attachedSurfaceClip,
      { borderColor: themeColors.borderColor },
    ],
    getActiveColor: ({ themeColors }) => themeColors.accentTextColor,
    getIndicatorSlotStyle: () => styles.classicIndicatorSlot,
    getIndicatorStyle: ({ metrics, themeColors }) => ({
      width: metrics.indicator.width,
      height: metrics.indicator.height,
      borderRadius: metrics.indicator.radius,
      backgroundColor: themeColors.accentColor,
    }),
  },
  floating: {
    blurIntensity: Platform.OS === 'web' ? 88 : 84,
    activeIconScale: 1.04,
    activeIconLift: 0,
    getSurfaceFillColor: ({ themeColors }) => (
      Platform.OS === 'android'
        ? themeColors.backgroundColor2
        : hexToRgba(themeColors.backgroundColor2, 0.92)
    ),
    getSurfaceOuterStyle: ({ fallbackColor }) => [
      styles.floatingSurfaceOuter,
      { backgroundColor: fallbackColor },
    ],
    getSurfaceClipStyle: ({ themeColors }) => [
      styles.floatingSurfaceClip,
      { borderColor: hexToRgba(themeColors.borderColor, 0.8) },
    ],
    getActiveColor: ({ themeColors }) => themeColors.accentTextColor,
    getIndicatorSlotStyle: () => styles.floatingIndicatorSlot,
    getIndicatorStyle: ({ metrics, showLabels, themeColors, isDark }) => ({
      width: metrics.indicator.width,
      height: showLabels ? metrics.indicator.heightWithLabels : metrics.indicator.heightIconsOnly,
      borderRadius: Platform.OS === 'ios' ? 999 : metrics.indicator.radius,
      backgroundColor: hexToRgba(
        themeColors.accentColor,
        Platform.OS === 'android' ? 0.18 : Platform.OS === 'ios' ? (isDark ? 0.24 : 0.16) : 0.22,
      ),
      ...(Platform.OS === 'ios' ? {
        borderCurve: 'continuous',
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: hexToRgba(themeColors.accentColor, isDark ? 0.34 : 0.22),
      } : null),
    }),
  },
  dot: {
    blurIntensity: 76,
    activeIconScale: 1.08,
    activeIconLift: 0,
    getSurfaceFillColor: ({ themeColors }) => (
      Platform.OS === 'android'
        ? themeColors.backgroundColor2
        : hexToRgba(themeColors.backgroundColor2, 0.9)
    ),
    getSurfaceOuterStyle: () => null,
    getSurfaceClipStyle: ({ themeColors }) => [
      styles.attachedSurfaceClip,
      { borderColor: themeColors.borderColor },
    ],
    getActiveColor: ({ themeColors }) => themeColors.accentTextColor,
    getIndicatorSlotStyle: ({ metrics, showLabels }) => [
      styles.dotIndicatorSlot,
      { top: showLabels ? metrics.indicator.topWithLabels : metrics.indicator.topIconsOnly },
    ],
    getIndicatorStyle: ({ metrics, themeColors }) => ({
      width: metrics.indicator.size,
      height: metrics.indicator.size,
      borderRadius: metrics.indicator.radius,
      backgroundColor: themeColors.accentColor,
    }),
  },
};

function SurfaceBackground({ fallbackColor, strategy, mode, themeColors }) {
  if (Platform.OS === 'android') {
    return null;
  }

  if (Platform.OS === 'ios') {
    const isOled = mode === 'oled';
    return (
      <AppBlur
        intensity={strategy.blurIntensity}
        material="chrome"
        backgroundColor={themeColors.backgroundColor2}
        overlayColor={isOled ? '#0B0B0D' : themeColors.backgroundColor2}
        overlayOpacity={isOled ? 0.24 : 0.12}
        style={[StyleSheet.absoluteFill, styles.surfaceBackground]}
      />
    );
  }

  return (
    <AppBlur
      intensity={strategy.blurIntensity}
      style={[
        StyleSheet.absoluteFill,
        styles.surfaceBackground,
        { backgroundColor: fallbackColor },
      ]}
    />
  );
}

function TabItem({
  route,
  descriptor,
  navigation,
  focused,
  showLabels,
  labelSize,
  animationsEnabled,
  themeColors,
  isDark,
  metrics,
  strategy,
}) {
  const progress = useRef(new Animated.Value(focused ? 1 : 0)).current;
  const pressScale = useRef(new Animated.Value(1)).current;
  const previousFocused = useRef(focused);
  const { options } = descriptor;
  const badge = options.tabBarBadge;

  useEffect(() => () => {
    pressScale.stopAnimation();
  }, [pressScale]);

  useEffect(() => {
    const focusChanged = previousFocused.current !== focused;
    previousFocused.current = focused;
    progress.stopAnimation();
    if (!animationsEnabled || !focusChanged) {
      progress.setValue(focused ? 1 : 0);
      return;
    }

    const animation = Animated.timing(progress, {
      ...ACTIVE_TRANSITION,
      toValue: focused ? 1 : 0,
    });
    animation.start();

    return () => animation.stop();
  }, [animationsEnabled, focused, progress]);

  const label = typeof options.tabBarLabel === 'string'
    ? options.tabBarLabel
    : (options.title || route.name);
  const activeColor = strategy.getActiveColor({ themeColors });
  const color = focused ? activeColor : themeColors.textColor2;
  const icon = options.tabBarIcon?.({ color, size: metrics.iconSize, focused }) ?? null;

  const animatePress = (pressed) => {
    pressScale.stopAnimation();
    if (!animationsEnabled) {
      pressScale.setValue(1);
      return;
    }

    Animated.timing(pressScale, {
      toValue: pressed ? 0.96 : 1,
      duration: pressed ? 80 : 120,
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  };

  const onPress = () => {
    const event = navigation.emit({
      type: 'tabPress',
      target: route.key,
      canPreventDefault: true,
    });

    if (!focused && !event.defaultPrevented) {
      navigation.navigate(route.name, route.name === 'AssistantTab' ? {} : route.params);
    }
    triggerHaptic(focused ? "selection" : "tab");
  };

  const onLongPress = () => {
    triggerHaptic("longPress");
    navigation.emit({ type: 'tabLongPress', target: route.key });
  };

  const activeScale = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [1, strategy.activeIconScale],
  });
  const iconScale = Animated.multiply(activeScale, pressScale);
  const translateY = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, showLabels ? strategy.activeIconLift : Math.min(strategy.activeIconLift, 0)],
  });
  const indicatorScale = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0.82, 1],
  });

  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={focused ? { selected: true } : {}}
      aria-selected={focused}
      accessibilityLabel={options.tabBarAccessibilityLabel || label}
      onPressIn={() => animatePress(true)}
      onPressOut={() => animatePress(false)}
      onPress={onPress}
      delayLongPress={route.name === 'AssistantTab' ? 350 : undefined}
      onLongPress={onLongPress}
      style={styles.item}
      testID={options.tabBarButtonTestID}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          styles.itemIndicator,
          strategy.getIndicatorSlotStyle({ metrics, showLabels }),
          {
            opacity: progress,
            transform: [{ scale: indicatorScale }],
          },
        ]}
      >
        <View style={strategy.getIndicatorStyle({ metrics, showLabels, themeColors, isDark })} />
      </Animated.View>

      <Animated.View
        style={[
          styles.iconWrap,
          {
            transform: [
              { translateY },
              { scale: iconScale },
            ],
          },
        ]}
      >
        {icon}
        {badge > 0 && (
          <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
            style={[styles.badge, { left: metrics.iconSize - 7, backgroundColor: themeColors.dangerFill }]}>
            <Text maxFontSizeMultiplier={1.15} style={[styles.badgeText, { color: themeColors.onDanger }]}>
              {formatBadge(badge)}
            </Text>
          </View>
        )}
      </Animated.View>

      {showLabels && (
        <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.15}
          style={[styles.label, { color, fontSize: labelSize, marginBottom: metrics.labelMarginBottom }]}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

export default function PlanItTabBar({ state, descriptors, navigation, insets, onLayout, onCreate, createLabel }) {
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const initialState = navigation.getState();
    const queue = initialState.routes.filter((_, index) => index !== initialState.index).map(route => route.name);
    let cancelled = false;
    let idleId;
    let timeoutId;
    const preloadNext = () => {
      if (cancelled) return;
      const nextName = queue.shift();
      if (!nextName) return;
      const currentState = navigation.getState();
      const route = currentState.routes.find(item => item.name === nextName);
      if (route && route.key !== currentState.routes[currentState.index].key
        && !currentState.preloadedRouteKeys?.includes(route.key)) {
        startTransition(() => navigation.preload(route.name, route.params));
      }
      if (queue.length) timeoutId = setTimeout(scheduleNext, 200);
    };
    const scheduleNext = () => {
      if (!cancelled) idleId = requestIdleCallback(preloadNext, { timeout: 2000 });
    };
    timeoutId = setTimeout(scheduleNext, 500);
    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
      if (idleId !== undefined) cancelIdleCallback(idleId);
    };
  }, [navigation]);

  const [keyboardVisible, setKeyboardVisible] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeyboardVisible(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboardVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const root = useRef(null);
  useLayoutEffect(() => {
    // onLayout fires after paint. Report the height at once, so a screen opened by its address or turned on its side
    // is not laid out twice.
    const height = root.current?.offsetHeight;
    if (height > 0) onLayout?.({ nativeEvent: { layout: { height } } });
  }, [onLayout, insets?.bottom]);
  const { global } = useScheduleData();
  const { width } = useWindowClass();
  const reduceMotion = useReducedMotionPreference();
  const [mode, accent] = global?.theme || ['light', 'blue'];
  const themeColors = themes.getColors(mode, accent);
  const isDark = mode === 'dark' || mode === 'oled';
  const selectedStyle = resolveNavigationStyle(global?.navigationStyle);
  // When the native tab bar is disabled, keep its floating layout with the user's chosen material.
  const styleVariant = selectedStyle === LIQUID_GLASS_NAVIGATION_STYLE ? 'floating' : selectedStyle;
  const showLabels = global?.navigationLabels ?? true;
  const animationsEnabled = (global?.navigationAnimations ?? true) && !reduceMotion;
  const metrics = NAVIGATION_METRICS[styleVariant];
  const strategy = TAB_BAR_VARIANTS[styleVariant] || TAB_BAR_VARIANTS.classic;
  const contentHeight = showLabels ? metrics.heightWithLabels : metrics.heightIconsOnly;
  const isFloating = metrics.placement === 'floating';
  const isIosFloatingGlass = Platform.OS === 'ios' && isFloating;
  const availableWidth = width - insets.left - insets.right;
  const narrow = availableWidth < 360;
  const bottomInset = Math.max(insets?.bottom || 0, 0);
  const floating = isFloating ? getFloatingBarLayout(availableWidth, bottomInset, showLabels) : null;
  const margin = floating?.margin ?? metrics.horizontalMargin;
  const barHeight = floating?.height ?? contentHeight + bottomInset;
  const fallbackColor = strategy.getSurfaceFillColor({ themeColors });
  const rowPadding = metrics.rowPaddingHorizontal || 0;
  const configKey = `${styleVariant}-${showLabels ? 'labels' : 'icons'}-${animationsEnabled ? 'motion' : 'still'}`;

  if (keyboardVisible) return null;

  const { createButton: attachedCreate } = metrics;
  const createSize = attachedCreate?.height ?? contentHeight;
  const createButton = (
    <IconButton
      icon={Plus}
      iconSize={attachedCreate?.iconSize ?? 28}
      iconWeight="bold"
      size={createSize}
      hitSlop={attachedCreate && SPACE.sm}
      variant={isIosFloatingGlass ? 'glass' : 'plain'}
      iconColor={isIosFloatingGlass ? themeColors.accentTextColor : themeColors.textOnAccent}
      themeColors={themeColors}
      accessibilityLabel={createLabel}
      tooltip={createLabel}
      disabled={!onCreate}
      onPress={onCreate}
      style={[
        styles.createButton,
        !isIosFloatingGlass && { backgroundColor: themeColors.accentColor, borderRadius: attachedCreate?.radius ?? createSize / 2 },
        attachedCreate && { width: attachedCreate.width },
        isFloating && !isIosFloatingGlass && styles.floatingSurfaceOuter,
      ]}
    />
  );
  const items = state.routes.map((route, index) => (
    <TabItem
      key={`${styleVariant}-${showLabels ? 'labels' : 'icons'}-${route.key}`}
      route={route}
      descriptor={descriptors[route.key]}
      navigation={navigation}
      focused={state.index === index}
      showLabels={showLabels}
      labelSize={narrow ? 9 : metrics.labelSize}
      animationsEnabled={animationsEnabled}
      themeColors={themeColors}
      isDark={isDark}
      metrics={metrics}
      strategy={strategy}
    />
  ));
  // The full-width bar has no room beside it, so the button takes the middle slot among the tabs.
  if (attachedCreate) {
    items.splice(Math.ceil(items.length / 2), 0, <View key="create" style={styles.item}>{createButton}</View>);
  }
  const itemsRow = <View style={[styles.itemsRow, { paddingHorizontal: rowPadding }]}>{items}</View>;

  return (
    <View
      key={`tabbar-${configKey}`}
      ref={root}
      onLayout={onLayout}
      style={[styles.root, {
        paddingLeft: insets.left + margin,
        paddingRight: insets.right + margin,
        paddingBottom: floating?.bottom ?? 0,
        gap: floating?.gap ?? SPACE.sm,
      }]}
    >
      {isIosFloatingGlass ? (
        <AppGlass
          key={`surface-${configKey}`}
          variant="chrome"
          glassStyle="regular"
          borderRadius={metrics.radius}
          elevated
          blurIntensity={strategy.blurIntensity}
          themeColors={themeColors}
          mode={mode}
          style={[styles.surfaceOuter, { height: barHeight }]}
        >
          {itemsRow}
        </AppGlass>
      ) : (
        <View
          key={`surface-${configKey}`}
          collapsable={false}
          renderToHardwareTextureAndroid={Platform.OS === 'android'}
          style={[
            styles.surfaceOuter,
            { height: barHeight, borderRadius: metrics.radius },
            strategy.getSurfaceOuterStyle({ fallbackColor, themeColors }),
          ]}
        >
          <View
            key={`clip-${configKey}`}
            collapsable={false}
            needsOffscreenAlphaCompositing={Platform.OS === 'android'}
            renderToHardwareTextureAndroid={Platform.OS === 'android'}
            style={[
              styles.surfaceClip,
              {
                borderRadius: metrics.radius,
                backgroundColor: Platform.OS === 'ios' ? 'transparent' : fallbackColor,
                paddingBottom: isFloating ? 0 : bottomInset,
              },
              strategy.getSurfaceClipStyle({ themeColors }),
            ]}
          >
            <SurfaceBackground fallbackColor={fallbackColor} strategy={strategy} mode={mode} themeColors={themeColors} />
            {itemsRow}
          </View>
        </View>
      )}
      {isFloating && createButton}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    flexDirection: 'row',
    left: 0,
    right: 0,
    bottom: 0,
  },
  surfaceOuter: {
    flex: 1,
    minWidth: 0,
  },
  createButton: {
    alignSelf: 'center',
    flexShrink: 0,
  },
  floatingSurfaceOuter: {
    ...Platform.select({
      web: { boxShadow: '0 14px 34px rgba(0,0,0,0.18)' },
      default: {
        shadowColor: '#000',
        shadowOpacity: 0.2,
        shadowRadius: 18,
        shadowOffset: { width: 0, height: 10 },
        elevation: 14,
      },
    }),
  },
  surfaceClip: {
    flex: 1,
    position: 'relative',
    overflow: 'hidden',
  },
  surfaceBackground: {
    zIndex: 0,
  },
  attachedSurfaceClip: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  floatingSurfaceClip: {
    borderWidth: StyleSheet.hairlineWidth,
  },
  itemIndicator: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 1,
  },
  classicIndicatorSlot: {
    top: 0,
    height: 4,
    justifyContent: 'flex-start',
  },
  floatingIndicatorSlot: {
    top: 0,
    bottom: 0,
    justifyContent: 'center',
  },
  dotIndicatorSlot: {
    height: 8,
    justifyContent: 'center',
  },
  itemsRow: {
    flex: 1,
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'stretch',
    zIndex: 2,
  },
  item: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    position: 'relative',
  },
  iconWrap: {
    position: 'relative',
    zIndex: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute', top: -4, minWidth: 16, minHeight: 16, paddingHorizontal: 3,
    borderRadius: 8, alignItems: 'center', justifyContent: 'center',
  },
  badgeText: { fontSize: 10, lineHeight: 13, fontWeight: '700' },
  label: {
    width: '100%',
    zIndex: 2,
    textAlign: 'center',
    fontWeight: '600',
  },
});
