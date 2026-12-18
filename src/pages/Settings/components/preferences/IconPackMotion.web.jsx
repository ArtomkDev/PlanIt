import React, { useLayoutEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';

export const clipsNativeMotion = false;

const now = () => document.timeline.currentTime ?? performance.now();

export function createAmbientClocks(durations) {
  const animations = new Set();
  let startedAt = null;
  let elapsed = 0;

  const update = state => {
    if (state === 'active' && startedAt === null) {
      startedAt = now() - elapsed;
      for (const animation of animations) animation.startTime = startedAt;
    } else if (state !== 'active' && startedAt !== null) {
      elapsed = now() - startedAt;
      startedAt = null;
      for (const animation of animations) animation.pause();
    }
  };

  // Newly visible cards join the same timeline, even after a pause or a long scroll.
  const attach = animation => {
    if (startedAt === null) {
      animation.pause();
      animation.currentTime = elapsed;
    } else {
      animation.startTime = startedAt;
    }
    animations.add(animation);
    return () => {
      animations.delete(animation);
      animation.cancel();
    };
  };

  const clocks = Object.fromEntries(Object.entries(durations).map(([speed, duration]) => [speed, {
    interpolate: ranges => ({ ...ranges, duration, attach }),
  }]));
  return { clocks, update };
}

function animate(element, property, { inputRange, outputRange, duration, attach }) {
  const opacity = property === 'opacity';
  const unit = property.startsWith('translate') ? 'px' : '';
  const frames = outputRange.map((value, index) => ({
    offset: inputRange[index],
    ...(opacity ? { opacity: value } : { transform: `${property}(${value}${unit})` }),
  }));
  return attach(element.animate(frames, {
    duration,
    iterations: Infinity,
    // Translation, rotation and scale can each run at a different speed.
    composite: opacity ? 'replace' : 'add',
  }));
}

export function AmbientView({ style, ...props }) {
  const ref = useRef(null);
  const { opacity, transform, ...base } = StyleSheet.flatten(style);
  const fade = opacity?.attach ? opacity : null;

  useLayoutEffect(() => {
    const cleanups = [];
    if (fade) cleanups.push(animate(ref.current, 'opacity', fade));
    for (const operation of transform || []) {
      const [[property, curve]] = Object.entries(operation);
      cleanups.push(animate(ref.current, property, curve));
    }
    return () => cleanups.forEach(cancel => cancel());
  }, [fade, transform]);

  return <View {...props} ref={ref} style={fade ? base : { ...base, opacity }} />;
}
