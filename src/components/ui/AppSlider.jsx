import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Platform, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useOptionalScheduleData } from "../../context/ScheduleProvider";
import useReducedMotionPreference from "../../hooks/useReducedMotionPreference";
import { triggerHaptic } from "../../utils/haptics";
import AppGlass from "./AppGlass";

const DEFAULT_THUMB_SIZE = 24;
const IOS_REST_THUMB_WIDTH = 38;
const IOS_REST_THUMB_HEIGHT = 24;
const IOS_GLASS_THUMB_WIDTH = 54;
const IOS_GLASS_THUMB_HEIGHT = 32;
const IOS_TRACK_HEIGHT = 6;
const DEFAULT_TRACK_HEIGHT = 8;

const clampNumber = (value, min, max) => Math.max(min, Math.min(max, value));

export default function AppSlider({
  value = 0,
  min = 0,
  max = 100,
  scaleMax,
  step = 1,
  onValueChange,
  onSlidingStart,
  onSlidingComplete,
  onInteractionChange,
  resolveValue,
  resolveReleaseValue,
  ticks,
  formatTickLabel,
  themeColors,
  disabled = false,
  accessibilityLabel,
  testID,
  hapticKey = "app-slider",
  style,
}) {
  const isIOS = Platform.OS === "ios";
  const scheduleData = useOptionalScheduleData();
  const blurEnabled = scheduleData?.global?.blur ?? true;
  const liquidGlassEnabled = blurEnabled && (scheduleData?.global?.liquidGlass ?? true);
  const useIosGlassLens = isIOS && liquidGlassEnabled;
  const reduceMotion = useReducedMotionPreference();

  const effectiveScaleMax = scaleMax ?? max;
  const rangeSpan = Math.max(1e-6, effectiveScaleMax - min);
  const clampedValue = clampNumber(Number.isFinite(Number(value)) ? Number(value) : min, min, max);

  const [trackWidth, setTrackWidth] = useState(0);
  const [dragging, setDragging] = useState(false);
  const rawValueRef = useRef(clampedValue);
  const pendingValueRef = useRef(clampedValue);
  const frameRef = useRef(null);
  const thumbScale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!dragging) {
      rawValueRef.current = clampedValue;
      pendingValueRef.current = clampedValue;
    }
  }, [clampedValue, dragging]);

  useEffect(() => () => {
    if (frameRef.current !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(frameRef.current);
    }
  }, []);

  const animateThumb = useCallback((isActive) => {
    if (reduceMotion) {
      thumbScale.setValue(1);
      return;
    }
    if (useIosGlassLens && isActive) {
      thumbScale.setValue(0.84);
      Animated.spring(thumbScale, {
        toValue: 1,
        speed: 30,
        bounciness: 6,
        useNativeDriver: Platform.OS !== "web",
      }).start();
      return;
    }
    Animated.spring(thumbScale, {
      toValue: isActive ? 1.07 : 1,
      speed: 28,
      bounciness: 5,
      useNativeDriver: Platform.OS !== "web",
    }).start();
  }, [reduceMotion, thumbScale, useIosGlassLens]);

  const emitValue = useCallback((nextValue, immediate = false) => {
    pendingValueRef.current = nextValue;
    if (immediate || typeof requestAnimationFrame !== "function") {
      if (frameRef.current !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frameRef.current);
      }
      frameRef.current = null;
      onValueChange?.(nextValue);
      return;
    }
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      onValueChange?.(pendingValueRef.current);
    });
  }, [onValueChange]);

  const thumbInset = isIOS ? IOS_REST_THUMB_WIDTH / 2 : 0;

  const updateFromX = useCallback((x) => {
    if (disabled || trackWidth <= 0 || !Number.isFinite(x)) return;
    const usableWidth = Math.max(1, trackWidth - thumbInset * 2);
    const ratio = clampNumber((x - thumbInset) / usableWidth, 0, 1);
    const rawValue = clampNumber(min + ratio * rangeSpan, min, max);
    rawValueRef.current = rawValue;
    const resolved = resolveValue ? resolveValue(rawValue) : rawValue;
    emitValue(resolved);
  }, [disabled, emitValue, max, min, rangeSpan, resolveValue, thumbInset, trackWidth]);

  const finishGesture = useCallback(() => {
    setDragging(false);
    animateThumb(false);
    onInteractionChange?.(false);
    const finalValue = resolveReleaseValue
      ? resolveReleaseValue(rawValueRef.current)
      : (resolveValue ? resolveValue(rawValueRef.current) : rawValueRef.current);
    emitValue(finalValue, true);
    onSlidingComplete?.(finalValue);
  }, [animateThumb, emitValue, onInteractionChange, onSlidingComplete, resolveReleaseValue, resolveValue]);

  const startGesture = useCallback((x) => {
    setDragging(true);
    animateThumb(true);
    onInteractionChange?.(true);
    onSlidingStart?.(rawValueRef.current);
    triggerHaptic("dragStart", { key: hapticKey });
    updateFromX(x);
  }, [animateThumb, hapticKey, onInteractionChange, onSlidingStart, updateFromX]);

  // The gesture stays the same object while the finger moves, so it reads the latest handlers here.
  const gestureHandlers = useRef(null);
  gestureHandlers.current = { start: startGesture, move: updateFromX, finish: finishGesture };
  // A native pan that starts on the first movement keeps the finger on the slider, so a screen's
  // swipe-back or a scroll view underneath cannot take the drag over.
  const pan = useMemo(() => Gesture.Pan()
    .runOnJS(true)
    .enabled(!disabled)
    .minDistance(0)
    .shouldCancelWhenOutside(false)
    .onBegin((event) => gestureHandlers.current.start(event.x))
    .onUpdate((event) => gestureHandlers.current.move(event.x))
    .onFinalize(() => gestureHandlers.current.finish()), [disabled]);

  const handleAccessibilityAction = useCallback((event) => {
    if (disabled) return;
    const direction = event.nativeEvent.actionName === "increment" ? 1 : -1;
    const nextRaw = clampNumber(clampedValue + direction * step, min, max);
    rawValueRef.current = nextRaw;
    const resolved = resolveValue ? resolveValue(nextRaw) : nextRaw;
    emitValue(resolved, true);
    onSlidingComplete?.(resolved);
  }, [clampedValue, disabled, emitValue, max, min, onSlidingComplete, resolveValue, step]);

  const ratio = clampNumber((clampedValue - min) / rangeSpan, 0, 1);
  const usableWidth = Math.max(0, trackWidth - thumbInset * 2);
  const centerX = thumbInset + ratio * usableWidth;
  const fillWidth = ratio <= 0 ? 0 : centerX;
  const isDarkTheme = themeColors?.textColor === "#FFFFFF";
  const accentColor = themeColors?.accentColor || "#3B82F6";
  const iosInactiveTrack = isDarkTheme ? "rgba(120, 120, 128, 0.30)" : "rgba(120, 120, 128, 0.18)";
  const trackBackground = isIOS ? iosInactiveTrack : (themeColors?.backgroundColor3 || "#D1D5DB");
  const activeGlassLens = useIosGlassLens && dragging;
  const hasTickLabels = Array.isArray(ticks) && ticks.length > 0 && typeof formatTickLabel === "function";

  const getTickLeft = (tickValue) => {
    const tickRatio = clampNumber((tickValue - min) / rangeSpan, 0, 1);
    if (trackWidth <= 0) return `${tickRatio * 100}%`;
    return thumbInset + tickRatio * usableWidth;
  };

  return (
    <GestureDetector gesture={pan} touchAction="pan-y">
      <View
        testID={testID}
        style={[
          styles.touchArea,
          isIOS && styles.iosTouchArea,
          !hasTickLabels && styles.compactTouchArea,
          disabled && styles.disabled,
          style,
        ]}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled }}
        accessibilityValue={{ min, max, now: Math.round(clampedValue) }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={handleAccessibilityAction}
        onLayout={(event) => {
          const nextWidth = event.nativeEvent.layout.width;
          setTrackWidth((prev) => (prev === nextWidth ? prev : nextWidth));
        }}
      >
        <View
          pointerEvents="none"
          style={[
            styles.track,
            isIOS ? styles.iosTrack : styles.defaultTrack,
            { backgroundColor: trackBackground },
          ]}
        >
          <View
            pointerEvents="none"
            style={[
              styles.trackFill,
              {
                width: trackWidth > 0 ? fillWidth : `${ratio * 100}%`,
                backgroundColor: accentColor,
              },
            ]}
          />
          {!isIOS && Array.isArray(ticks) && ticks.map((tickValue) => (
            <View
              key={tickValue}
              pointerEvents="none"
              style={[
                styles.defaultTick,
                {
                  left: getTickLeft(tickValue),
                  backgroundColor: themeColors?.textColor || "#000",
                },
              ]}
            />
          ))}
        </View>

        {isIOS && Array.isArray(ticks) && ticks.length > 0 && (
          <View pointerEvents="none" style={styles.iosDotsRow}>
            {ticks.map((tickValue) => (
              <View
                key={tickValue}
                style={[
                  styles.iosTickDot,
                  {
                    left: getTickLeft(tickValue),
                    backgroundColor: isDarkTheme ? "rgba(255,255,255,0.28)" : "rgba(15,23,42,0.22)",
                  },
                ]}
              />
            ))}
          </View>
        )}

        {trackWidth > 0 && (isIOS ? (
          activeGlassLens ? (
            <Animated.View
              testID={testID ? `${testID}-glass-thumb` : "app-slider-glass-thumb"}
              pointerEvents="none"
              style={[
                styles.iosGlassThumbWrap,
                {
                  left: centerX - IOS_GLASS_THUMB_WIDTH / 2,
                  transform: [{ scale: thumbScale }],
                },
              ]}
            >
              <AppGlass
                variant="control"
                glassStyle="clear"
                interactive
                elevated
                borderRadius={IOS_GLASS_THUMB_HEIGHT / 2}
                themeColors={themeColors}
                style={styles.iosGlassThumb}
              />
            </Animated.View>
          ) : (
            <Animated.View
              testID={testID ? `${testID}-pill-thumb` : "app-slider-pill-thumb"}
              pointerEvents="none"
              style={[
                styles.iosPillThumb,
                {
                  left: centerX - IOS_REST_THUMB_WIDTH / 2,
                  transform: [{ scale: thumbScale }],
                },
              ]}
            />
          )
        ) : (
          <View
            pointerEvents="none"
            style={[
              styles.defaultThumb,
              {
                left: centerX - DEFAULT_THUMB_SIZE / 2,
                backgroundColor: accentColor,
              },
            ]}
          />
        ))}

        {hasTickLabels && (
          <View pointerEvents="none" style={[styles.scaleRow, isIOS && styles.iosScaleRow]}>
            {ticks.map((tickValue) => (
              <Text
                key={tickValue}
                style={[
                  styles.scaleLabel,
                  {
                    left: getTickLeft(tickValue),
                    color: themeColors?.textColor2 || "#6B7280",
                  },
                ]}
              >
                {formatTickLabel(tickValue)}
              </Text>
            ))}
          </View>
        )}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  touchArea: {
    minHeight: 62,
    paddingTop: 12,
    position: "relative",
    overflow: "visible",
  },
  iosTouchArea: {
    minHeight: 66,
    paddingTop: 15,
  },
  compactTouchArea: {
    minHeight: Platform.OS === "ios" ? 44 : 40,
  },
  track: {
    overflow: "hidden",
  },
  defaultTrack: {
    height: DEFAULT_TRACK_HEIGHT,
    borderRadius: DEFAULT_TRACK_HEIGHT / 2,
  },
  iosTrack: {
    height: IOS_TRACK_HEIGHT,
    borderRadius: IOS_TRACK_HEIGHT / 2,
  },
  trackFill: {
    height: "100%",
    borderRadius: 4,
  },
  defaultTick: {
    position: "absolute",
    top: 1,
    bottom: 1,
    width: 1,
    opacity: 0.38,
  },
  iosDotsRow: {
    height: 8,
    marginTop: 7,
    position: "relative",
  },
  iosTickDot: {
    position: "absolute",
    top: 2,
    width: 4,
    height: 4,
    marginLeft: -2,
    borderRadius: 2,
  },
  defaultThumb: {
    position: "absolute",
    top: 4,
    width: DEFAULT_THUMB_SIZE,
    height: DEFAULT_THUMB_SIZE,
    borderRadius: DEFAULT_THUMB_SIZE / 2,
    borderWidth: 3,
    borderColor: "#fff",
    elevation: 4,
    shadowColor: "#000",
    shadowOpacity: 0.25,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
  },
  iosPillThumb: {
    position: "absolute",
    top: 15 + IOS_TRACK_HEIGHT / 2 - IOS_REST_THUMB_HEIGHT / 2,
    width: IOS_REST_THUMB_WIDTH,
    height: IOS_REST_THUMB_HEIGHT,
    borderRadius: IOS_REST_THUMB_HEIGHT / 2,
    borderCurve: "continuous",
    backgroundColor: "#FFFFFF",
    shadowColor: "#000",
    shadowOpacity: 0.22,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1.5 },
  },
  iosGlassThumbWrap: {
    position: "absolute",
    top: 15 + IOS_TRACK_HEIGHT / 2 - IOS_GLASS_THUMB_HEIGHT / 2,
    width: IOS_GLASS_THUMB_WIDTH,
    height: IOS_GLASS_THUMB_HEIGHT,
  },
  iosGlassThumb: {
    width: IOS_GLASS_THUMB_WIDTH,
    height: IOS_GLASS_THUMB_HEIGHT,
  },
  scaleRow: {
    height: 18,
    marginTop: 7,
    position: "relative",
  },
  iosScaleRow: {
    marginTop: 2,
  },
  scaleLabel: {
    position: "absolute",
    width: 42,
    marginLeft: -21,
    fontSize: 10,
    fontWeight: "600",
    textAlign: "center",
    opacity: 0.72,
  },
  disabled: {
    opacity: 0.48,
  },
});
