import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Keyboard,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  View,
} from "react-native";
import tinycolor from "tinycolor2";

import GradientBackground from "./GradientBackground";
import { triggerHaptic } from "../../utils/haptics";
import { t } from "../../utils/i18n";

const HUE_COLORS = [
  "#ff0000",
  "#ffff00",
  "#00ff00",
  "#00ffff",
  "#0000ff",
  "#ff00ff",
  "#ff0000",
];
const IS_WEB = Platform.OS === "web";
const HUE_MAX = 360;
const HUE_DRAG_MAX = 359.9;
const HUE_ACCESSIBILITY_STEP = 10;
const VALUE_ACCESSIBILITY_STEP = 0.05;
const LARGE_KEY_STEP = 10;
const HUE_INDICATOR_SIZE = 30;
const PICKER_INDICATOR_SIZE = 26;
const WEB_SURFACE_PROPS = {
  accessibilityRole: undefined,
  dataSet: { planitColorSurface: true },
};
const VISUAL_LABEL_PROPS = IS_WEB
  ? { "aria-hidden": true }
  : { accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" };
const WEB_SLIDER_STYLES = `
  [data-planit-color-slider] {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    pointer-events: none;
  }
  [data-planit-color-surface]:has(> [data-planit-color-slider]:focus-visible) {
    outline: 2px solid var(--planit-focus-ring, currentColor);
    outline-offset: 2px;
  }
  @supports not selector(:has(*)) {
    [data-planit-color-surface]:focus-within {
      outline: 2px solid var(--planit-focus-ring, currentColor);
      outline-offset: 2px;
    }
  }
`;
const INDICATOR_SHADOW = Platform.select({
  web: { boxShadow: "0 2px 8px rgba(0,0,0,0.32)" },
  default: {
    elevation: 5,
    shadowColor: "#000",
    shadowOpacity: 0.32,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
});

const getValidColor = (color) => {
  const parsedColor = tinycolor(color);
  return parsedColor.isValid() ? parsedColor : tinycolor("#000000");
};

const getAccessibleLabel = (prefix, label) => (
  prefix ? `${prefix}: ${label}` : label
);

const clamp = (value, max) => Math.max(0, Math.min(max, value));

function getSliderKeyValue(event, value, max) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return null;

  switch (event.key) {
    case "Home": return 0;
    case "End": return max;
    case "PageUp": return clamp(value + LARGE_KEY_STEP, max);
    case "PageDown": return clamp(value - LARGE_KEY_STEP, max);
    case "ArrowUp":
    case "ArrowRight": return clamp(value + (event.shiftKey ? LARGE_KEY_STEP : 1), max);
    case "ArrowDown":
    case "ArrowLeft": return clamp(value - (event.shiftKey ? LARGE_KEY_STEP : 1), max);
    default: return null;
  }
}

// A range input exposes native increment and decrement gestures to web screen readers.
// The gradient surface still owns pointer dragging and displays the keyboard focus ring.
function WebColorSlider({ label, max, value, valueText, orientation, onKeyDown, onValueChange }) {
  return (
    <input
      type="range"
      role="slider"
      tabIndex={0}
      min={0}
      max={max}
      value={value}
      aria-label={label}
      aria-orientation={orientation}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={valueText}
      data-planit-color-slider=""
      onKeyDown={onKeyDown}
      onChange={(event) => onValueChange(event.currentTarget.valueAsNumber)}
    />
  );
}

export default function ColorSpectrumPicker({
  color,
  onChange,
  onInteractionChange,
  themeColors,
  lang,
  accessibilityLabelPrefix,
  style,
  spectrumStyle,
}) {
  const [hsv, setHsv] = useState(() => getValidColor(color).toHsv());
  const [pickerSize, setPickerSize] = useState({ width: 0, height: 0 });
  const [hueSliderWidth, setHueSliderWidth] = useState(0);
  const hsvRef = useRef(hsv);
  const onChangeRef = useRef(onChange);
  const onInteractionChangeRef = useRef(onInteractionChange);
  const lastEmittedColorRef = useRef(getValidColor(color).toHexString());
  const satValStart = useRef({ x: 0, y: 0 });
  const hueStart = useRef(0);

  onChangeRef.current = onChange;
  onInteractionChangeRef.current = onInteractionChange;

  useEffect(() => () => {
    onInteractionChangeRef.current?.(false);
  }, []);

  useEffect(() => {
    const nextColor = getValidColor(color);
    const normalizedColor = nextColor.toHexString();
    const displayedColor = tinycolor(hsvRef.current).toHexString();

    if (normalizedColor === displayedColor) return;

    const nextHsv = nextColor.toHsv();
    hsvRef.current = nextHsv;
    lastEmittedColorRef.current = normalizedColor;
    setHsv(nextHsv);
  }, [color]);

  const commitHsv = useCallback((nextHsv) => {
    hsvRef.current = nextHsv;
    setHsv(nextHsv);

    const nextColor = tinycolor(nextHsv).toHexString();
    if (lastEmittedColorRef.current === nextColor) return;

    lastEmittedColorRef.current = nextColor;
    onChangeRef.current?.(nextColor);
  }, []);

  const handlePickerLayout = useCallback((event) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    const nextHeight = Math.round(event.nativeEvent.layout.height);
    if (nextWidth <= 0 || nextHeight <= 0) return;

    setPickerSize((previous) => (
      previous.width === nextWidth && previous.height === nextHeight
        ? previous
        : { width: nextWidth, height: nextHeight }
    ));
  }, []);

  const handleHueLayout = useCallback((event) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth <= 0) return;
    setHueSliderWidth((previous) => (previous === nextWidth ? previous : nextWidth));
  }, []);

  const updateSatVal = useCallback((x, y) => {
    if (pickerSize.width <= 0 || pickerSize.height <= 0) return;

    const clampedX = clamp(x, pickerSize.width);
    const clampedY = clamp(y, pickerSize.height);
    commitHsv({
      ...hsvRef.current,
      s: clampedX / pickerSize.width,
      v: 1 - clampedY / pickerSize.height,
    });
  }, [commitHsv, pickerSize]);

  const satValPanResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onStartShouldSetPanResponderCapture: () => true,
    onMoveShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponderCapture: () => true,
    onPanResponderTerminationRequest: () => false,
    onShouldBlockNativeResponder: () => true,
    onPanResponderGrant: (event) => {
      onInteractionChangeRef.current?.(true);
      triggerHaptic("dragStart", { key: "color-spectrum-sv" });
      Keyboard.dismiss();
      const x = clamp(event.nativeEvent.locationX, pickerSize.width);
      const y = clamp(event.nativeEvent.locationY, pickerSize.height);
      satValStart.current = { x, y };
      updateSatVal(x, y);
    },
    onPanResponderMove: (_, gestureState) => {
      updateSatVal(
        satValStart.current.x + gestureState.dx,
        satValStart.current.y + gestureState.dy,
      );
    },
    onPanResponderRelease: () => {
      onInteractionChangeRef.current?.(false);
    },
    onPanResponderTerminate: () => {
      onInteractionChangeRef.current?.(false);
    },
  }), [pickerSize, updateSatVal]);

  const updateHue = useCallback((x) => {
    if (hueSliderWidth <= 0) return;

    const clampedX = clamp(x, hueSliderWidth);
    const hue = Math.min(HUE_DRAG_MAX, (clampedX / hueSliderWidth) * HUE_MAX);
    commitHsv({ ...hsvRef.current, h: hue });
  }, [commitHsv, hueSliderWidth]);

  const huePanResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onStartShouldSetPanResponderCapture: () => true,
    onMoveShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponderCapture: () => true,
    onPanResponderTerminationRequest: () => false,
    onShouldBlockNativeResponder: () => true,
    onPanResponderGrant: (event) => {
      onInteractionChangeRef.current?.(true);
      triggerHaptic("dragStart", { key: "color-spectrum-hue" });
      Keyboard.dismiss();
      const x = clamp(event.nativeEvent.locationX, hueSliderWidth);
      hueStart.current = x;
      updateHue(x);
    },
    onPanResponderMove: (_, gestureState) => {
      updateHue(hueStart.current + gestureState.dx);
    },
    onPanResponderRelease: () => {
      onInteractionChangeRef.current?.(false);
    },
    onPanResponderTerminate: () => {
      onInteractionChangeRef.current?.(false);
    },
  }), [hueSliderWidth, updateHue]);

  const handleSatValAccessibilityAction = useCallback((event) => {
    const { actionName } = event.nativeEvent;
    let channel;
    let direction;
    switch (actionName) {
      case "increment": channel = "v"; direction = 1; break;
      case "decrement": channel = "v"; direction = -1; break;
      case "increaseSaturation": channel = "s"; direction = 1; break;
      case "decreaseSaturation": channel = "s"; direction = -1; break;
      default: return;
    }
    const current = hsvRef.current;
    commitHsv({
      ...current,
      [channel]: clamp(current[channel] + direction * VALUE_ACCESSIBILITY_STEP, 1),
    });
  }, [commitHsv]);

  const handleHueAccessibilityAction = useCallback((event) => {
    const actionName = event.nativeEvent.actionName;
    if (actionName !== "increment" && actionName !== "decrement") return;

    const direction = actionName === "increment" ? 1 : -1;
    commitHsv({
      ...hsvRef.current,
      h: (hsvRef.current.h + direction * HUE_ACCESSIBILITY_STEP + HUE_MAX) % HUE_MAX,
    });
  }, [commitHsv]);

  const setSliderValue = (channel, value) => {
    commitHsv({ ...hsvRef.current, [channel]: channel === "h" ? value : value / 100 });
  };

  const handleSliderKeyDown = (event, channel, usePlaneExtremes = false) => {
    const current = hsvRef.current;
    const max = channel === "h" ? HUE_MAX : 100;
    const value = channel === "h" ? current.h : current[channel] * 100;
    const next = getSliderKeyValue(event, value, max);
    if (next === null) return;

    event.preventDefault();
    event.stopPropagation();
    if (usePlaneExtremes && (event.key === "Home" || event.key === "End")) {
      commitHsv({ ...current, s: next / 100, v: next / 100 });
    } else {
      setSliderValue(channel, next);
    }
  };

  const handleSatValKeyDown = (event) => {
    const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
    handleSliderKeyDown(event, horizontal ? "s" : "v", true);
  };

  const currentColor = tinycolor(hsv).toHexString();
  const saturation = Math.round(hsv.s * 100);
  const brightness = Math.round(hsv.v * 100);
  const hue = Math.round(hsv.h);
  const saturationBrightnessLabel = t("color_picker.saturation_brightness", lang);
  const saturationLabel = t("color_picker.saturation", lang);
  const brightnessLabel = t("color_picker.brightness", lang);
  const hueLabel = t("color_picker.hue", lang);
  const saturationBrightnessValueText = `${saturationLabel} ${saturation}%, ${brightnessLabel} ${brightness}%`;
  const hueValueText = `${hue}°`;
  const pickerIndicatorPosition = {
    top: (1 - hsv.v) * pickerSize.height - PICKER_INDICATOR_SIZE / 2,
    left: hsv.s * pickerSize.width - PICKER_INDICATOR_SIZE / 2,
  };
  const hueIndicatorPosition = {
    left: (hsv.h / HUE_MAX) * hueSliderWidth - HUE_INDICATOR_SIZE / 2,
  };

  return (
    <View style={style}>
      {IS_WEB && <style>{WEB_SLIDER_STYLES}</style>}
      <View {...VISUAL_LABEL_PROPS} style={styles.sectionHeader}>
        <Text style={[styles.sectionLabel, { color: themeColors.textColor }]}>
          {saturationBrightnessLabel}
        </Text>
        <Text style={[styles.sectionValue, { color: themeColors.textColor2 }]}>
          {saturation}% · {brightness}%
        </Text>
      </View>

      <GradientBackground
        accessibilityRole="adjustable"
        {...(IS_WEB ? WEB_SURFACE_PROPS : {
          accessible: true,
          accessibilityLabel: getAccessibleLabel(accessibilityLabelPrefix, saturationBrightnessLabel),
          accessibilityHint: t("color_picker.saturation_brightness_hint", lang),
          accessibilityActions: [
            { name: "increment" },
            { name: "decrement" },
            { name: "increaseSaturation", label: t("color_picker.increase_saturation", lang) },
            { name: "decreaseSaturation", label: t("color_picker.decrease_saturation", lang) },
          ],
          accessibilityValue: { min: 0, max: 100, now: brightness, text: saturationBrightnessValueText },
          onAccessibilityAction: handleSatValAccessibilityAction,
        })}
        onLayout={handlePickerLayout}
        {...satValPanResponder.panHandlers}
        style={[
          styles.saturationValuePicker,
          { borderColor: themeColors.borderColor },
          spectrumStyle,
        ]}
        fallbackColor="#fff"
        layers={[
          { colors: ["transparent", "#000"], angle: 90, smoothColors: false },
          {
            colors: ["#fff", tinycolor({ h: hsv.h, s: 1, v: 1 }).toHexString()],
            angle: 0,
            smoothColors: false,
          },
        ]}
      >
        {IS_WEB && (
          <>
            <WebColorSlider
              label={getAccessibleLabel(accessibilityLabelPrefix, saturationBrightnessLabel)}
              max={100}
              orientation="vertical"
              value={brightness}
              valueText={saturationBrightnessValueText}
              onKeyDown={handleSatValKeyDown}
              onValueChange={(value) => setSliderValue("v", value)}
            />
            <WebColorSlider
              label={getAccessibleLabel(accessibilityLabelPrefix, saturationLabel)}
              max={100}
              value={saturation}
              valueText={`${saturation}%`}
              onKeyDown={(event) => handleSliderKeyDown(event, "s")}
              onValueChange={(value) => setSliderValue("s", value)}
            />
          </>
        )}
        {pickerSize.width > 0 && (
          <View
            pointerEvents="none"
            style={[
              styles.pickerIndicator,
              pickerIndicatorPosition,
              { backgroundColor: currentColor },
            ]}
          />
        )}
      </GradientBackground>

      <View {...VISUAL_LABEL_PROPS} style={[styles.sectionHeader, styles.hueHeader]}>
        <Text style={[styles.sectionLabel, { color: themeColors.textColor }]}>
          {hueLabel}
        </Text>
        <Text style={[styles.sectionValue, { color: themeColors.textColor2 }]}>
          {hue}°
        </Text>
      </View>

      <View
        accessibilityRole="adjustable"
        accessibilityLabel={IS_WEB ? undefined : getAccessibleLabel(accessibilityLabelPrefix, hueLabel)}
        accessibilityHint={t("color_picker.hue_hint", lang)}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        accessibilityValue={{ min: 0, max: HUE_MAX, now: hue, text: hueValueText }}
        onAccessibilityAction={handleHueAccessibilityAction}
        {...(IS_WEB ? WEB_SURFACE_PROPS : { accessible: true })}
        onLayout={handleHueLayout}
        {...huePanResponder.panHandlers}
        style={[styles.hueSliderContainer, IS_WEB && styles.webHueSlider]}
      >
        <GradientBackground
          colors={HUE_COLORS}
          style={styles.hueSlider}
          angle={0}
          smoothColors={false}
        />
        {IS_WEB && (
          <WebColorSlider
            label={getAccessibleLabel(accessibilityLabelPrefix, hueLabel)}
            max={HUE_MAX}
            value={hue}
            valueText={hueValueText}
            onKeyDown={(event) => handleSliderKeyDown(event, "h")}
            onValueChange={(value) => setSliderValue("h", value)}
          />
        )}
        {hueSliderWidth > 0 && (
          <View
            pointerEvents="none"
            style={[
              styles.hueIndicator,
              hueIndicatorPosition,
              { backgroundColor: currentColor },
            ]}
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sectionHeader: {
    minHeight: 24,
    marginBottom: 8,
    paddingHorizontal: 2,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionLabel: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    lineHeight: 18,
    fontWeight: "800",
  },
  sectionValue: {
    marginLeft: 12,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  saturationValuePicker: {
    minHeight: 220,
    width: "100%",
    borderRadius: 18,
    overflow: "hidden",
    position: "relative",
    borderWidth: 1,
  },
  pickerIndicator: {
    width: PICKER_INDICATOR_SIZE,
    height: PICKER_INDICATOR_SIZE,
    borderRadius: PICKER_INDICATOR_SIZE / 2,
    borderColor: "#fff",
    borderWidth: 3,
    position: "absolute",
    ...INDICATOR_SHADOW,
  },
  hueHeader: {
    marginTop: 16,
    marginBottom: 4,
  },
  hueSliderContainer: {
    height: 44,
    position: "relative",
    justifyContent: "center",
  },
  webHueSlider: {
    borderRadius: 8,
  },
  hueSlider: {
    height: 14,
    borderRadius: 7,
    width: "100%",
  },
  hueIndicator: {
    width: HUE_INDICATOR_SIZE,
    height: HUE_INDICATOR_SIZE,
    borderRadius: 8,
    position: "absolute",
    borderWidth: 3,
    borderColor: "#fff",
    ...INDICATOR_SHADOW,
  },
});
