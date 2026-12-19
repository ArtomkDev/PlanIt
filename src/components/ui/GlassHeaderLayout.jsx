import React, { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import { View } from "react-native";

export const HeaderControls = createContext(null);
export const HeaderCutouts = createContext(undefined);

export function useHeaderGlass(radius, onLayout) {
  const register = useContext(HeaderControls);
  const node = useRef(null);
  useLayoutEffect(() => {
    if (!register || radius == null) return;
    if (node.current) register(node, radius);
    return () => register(node, null);
  }, [register, radius]);
  if (!register || radius == null) return onLayout;
  return event => {
    node.current = event.currentTarget;
    register(node, radius);
    onLayout?.(event);
  };
}

// Only controls above the backdrop register. Glass inside scrolling content must never
// open a hole, even when it passes directly behind a header button.
export default function GlassHeaderLayout({ enabled, backdrop, children, ...props }) {
  const origin = useRef(null);
  const controls = useRef(new Map());
  const [holes, setHoles] = useState([]);
  const measure = useCallback(() => {
    const frame = origin.current?.getBoundingClientRect();
    if (!frame?.width) return;
    const next = [];
    controls.current.forEach((radius, ref) => {
      const rect = ref.current?.getBoundingClientRect();
      if (!rect?.width || !rect.height || rect.y >= frame.y + frame.height || rect.y + rect.height <= frame.y) return;
      const { width, height } = rect;
      next.push({
        x: rect.x - frame.x, y: rect.y - frame.y, width, height,
        radius: Math.min(radius, width / 2, height / 2),
      });
    });
    setHoles(previous => previous.length === next.length && next.every((rect, i) =>
      Object.keys(rect).every(key => rect[key] === previous[i][key])) ? previous : next);
  }, []);
  const register = useCallback((node, radius) => {
    if (radius == null) controls.current.delete(node);
    else controls.current.set(node, radius);
    measure();
  }, [measure]);

  // A parent can move a group without changing any button's own layout.
  useLayoutEffect(() => {
    if (enabled) measure();
  }, [enabled, children, measure]);

  return (
    <View {...props} ref={origin} onLayout={enabled ? measure : undefined}>
      <HeaderCutouts.Provider value={enabled ? holes : null}>{backdrop}</HeaderCutouts.Provider>
      <HeaderControls.Provider value={enabled ? register : null}>{children}</HeaderControls.Provider>
    </View>
  );
}
