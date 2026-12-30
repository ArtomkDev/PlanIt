import React, { useEffect, useRef, useState } from "react";
import { Animated, Easing, Platform, StyleSheet, Text, View } from "react-native";
import useReducedMotionPreference from "../../hooks/useReducedMotionPreference";

// Same alphabet and timing as the code on planitflow.com.
const CHARACTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const SCAN_DURATION = 150;
const SETTLE_DURATION = 520;
const START_DELAY = 220;
const USE_NATIVE_DRIVER = Platform.OS !== "web";

const between = (min, max) => min + Math.random() * (max - min);
const nextCharacter = (previous) => {
  const choices = CHARACTERS.replace(previous, "");
  return choices[Math.floor(Math.random() * choices.length)];
};
const randomCode = (length) => Array.from({ length }, () => nextCharacter("")).join("");
const hiddenGlyphs = (length) => Array.from({ length }, () => ({ value: " ", target: " ", phase: "hidden", revision: 0 }));

const buildEvents = (code) => code.split("").flatMap((value, index) => {
  let at = index * between(28, 54) + between(0, 110);
  let previous = value;
  const steps = [];
  const flips = Math.floor(between(3, 6));
  for (let flip = 0; flip < flips; flip++) {
    previous = nextCharacter(previous);
    steps.push({ at, index, value: previous, phase: "scrambling" });
    at += between(65, 115);
  }
  steps.push({ at, index, value, phase: "settled" });
  return steps;
});

function Glyph({ value, target, phase, revision, color, fontSize, letterSpacing }) {
  const progress = useRef(new Animated.Value(1)).current;
  const animated = phase === "scrambling" || phase === "settled";

  useEffect(() => {
    if (!animated) return;
    progress.setValue(0);
    Animated.timing(progress, {
      toValue: 1,
      duration: phase === "scrambling" ? SCAN_DURATION : SETTLE_DURATION,
      easing: Easing.bezier(0.22, 1, 0.36, 1),
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }, [animated, phase, progress, revision]);

  const scrambling = phase === "scrambling";
  const opacity = phase === "hidden" ? 0 : animated
    ? progress.interpolate({ inputRange: [0, 1], outputRange: [scrambling ? 0.3 : 0.45, scrambling ? 0.75 : 1] })
    : 1;
  const translateY = animated
    ? progress.interpolate({ inputRange: [0, 1], outputRange: [fontSize * (scrambling ? 0.28 : 0.2), 0] })
    : 0;

  const textStyle = [styles.glyph, { fontSize, lineHeight: fontSize * 1.25, letterSpacing }];
  // The final letter, unseen, sizes the cell, so the code is spaced like the same letters typed into a field.
  return (
    <View style={styles.cell}>
      <Text style={[textStyle, styles.sizer]}>{target}</Text>
      <Animated.Text style={[textStyle, styles.layer, { color, opacity, transform: [{ translateY }] }]}>
        {value}
      </Animated.Text>
    </View>
  );
}

// Reveals `code` from empty cells; without `code` it keeps revealing random example codes.
export default function ScheduleCodeReveal({ code, length = 8, color, fontSize = 26, letterSpacing = 2, accessibilityLabel, decorative = false }) {
  const reduceMotion = useReducedMotionPreference();
  const size = code ? code.length : length;
  const [glyphs, setGlyphs] = useState(() => hiddenGlyphs(size));

  useEffect(() => {
    const timers = new Set();
    const later = (callback, delay) => {
      const timer = setTimeout(() => { timers.delete(timer); callback(); }, delay);
      timers.add(timer);
    };
    const reveal = () => {
      const target = code || randomCode(length);
      if (reduceMotion) {
        setGlyphs(target.split("").map(value => ({ value, target: value, phase: "idle", revision: 0 })));
        return;
      }
      // Every cell takes its final width at once, so the row does not shift while the letters settle.
      setGlyphs(previous => target.split("").map((value, index) => ({ ...(previous[index] || hiddenGlyphs(1)[0]), target: value })));
      const events = buildEvents(target);
      events.forEach(event => later(() => setGlyphs(previous => {
        const next = [...previous];
        next[event.index] = { ...previous[event.index], value: event.value, phase: event.phase, revision: (previous[event.index]?.revision ?? 0) + 1 };
        return next;
      }), event.at));
      if (!code) later(reveal, Math.max(...events.map(event => event.at)) + between(6500, 11500));
    };

    if (reduceMotion) reveal();
    else {
      setGlyphs(hiddenGlyphs(code ? code.length : length));
      later(reveal, START_DELAY);
    }
    return () => timers.forEach(clearTimeout);
  }, [code, length, reduceMotion]);

  return (
    <View
      accessible={!decorative}
      accessibilityRole={decorative ? undefined : "text"}
      accessibilityLabel={decorative ? undefined : accessibilityLabel || code}
      accessibilityElementsHidden={decorative}
      importantForAccessibility={decorative ? "no-hide-descendants" : "auto"}
      aria-hidden={decorative || undefined}
      style={styles.row}
    >
      {glyphs.map((glyph, index) => (
        <Glyph key={index} {...glyph} color={color} fontSize={fontSize} letterSpacing={letterSpacing} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
  cell: { overflow: "hidden" },
  glyph: { textAlign: "center", fontWeight: "800" },
  sizer: { opacity: 0 },
  layer: { position: "absolute", top: 0, left: 0, right: 0 },
});
