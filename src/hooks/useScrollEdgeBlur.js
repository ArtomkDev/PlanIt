import { useMemo, useState } from "react";
import { Animated, Platform } from "react-native";

const fade = (distance, gap) => distance.interpolate({
  inputRange: [gap, gap + 32],
  outputRange: [0, 1],
  extrapolate: "clamp",
});

// Only the part of the list that has passed its resting padding is behind the controls.
export default function useScrollEdgeBlur({ enabled = true, topGap = 0, bottomGap = 0, scrollY } = {}) {
  const [metrics] = useState(() => {
    if (Platform.OS !== "ios") return null;
    const offset = scrollY ?? new Animated.Value(0);
    const end = new Animated.Value(0);
    let viewport = 0;
    let content = 0;
    const measure = () => {
      if (!viewport) return;
      // A short list can still reach the opposite bar during an iOS bounce.
      end.setValue(content - viewport);
      if (!scrollY && content <= viewport) offset.setValue(0);
    };
    return {
      position: offset,
      remaining: Animated.subtract(end, offset),
      scrollProps: {
        onLayout: event => { viewport = event.nativeEvent.layout.height; measure(); },
        onContentSizeChange: (_, height) => { content = height; measure(); },
        ...(!scrollY && {
          onScroll: Animated.event([{ nativeEvent: { contentOffset: { y: offset } } }], { useNativeDriver: true }),
          scrollEventThrottle: 16,
        }),
      },
    };
  });
  return useMemo(() => metrics && enabled ? {
    scrollProps: metrics.scrollProps,
    top: fade(metrics.position, topGap),
    bottom: fade(metrics.remaining, bottomGap),
  } : null, [metrics, enabled, topGap, bottomGap]);
}
