import React, { useLayoutEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';

export const clipsNativeMotion = false;
export const detachesHiddenCards = false;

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

function valueAt({ inputRange, outputRange }, offset) {
  const next = Math.max(1, inputRange.findIndex(input => input >= offset));
  const start = inputRange[next - 1];
  const from = parseFloat(outputRange[next - 1]);
  return from + (parseFloat(outputRange[next]) - from) * (offset - start) / (inputRange[next] - start);
}

const unit = property => property.startsWith('translate') ? 'px' : property === 'rotate' ? 'deg' : '';

function transformFrames(operations) {
  const offsets = [...new Set(operations.flatMap(([, curve]) => curve.inputRange))].sort((a, b) => a - b);
  return offsets.map(offset => ({
    offset,
    transform: operations.map(([property, curve]) => `${property}(${valueAt(curve, offset)}${unit(property)})`).join(' '),
  }));
}

const fadeFrames = ({ inputRange, outputRange }) => (
  outputRange.map((opacity, index) => ({ offset: inputRange[index], opacity }))
);

const play = (element, frames, { duration, attach }) => (
  attach(element.animate(frames, { duration, iterations: Infinity }))
);

// The browser compositor can only run one transform animation per element.
// Merge operations that share a clock and give every other clock its own element.
function groupByClock(transform = []) {
  const groups = [];
  for (const operation of transform) {
    const [entry] = Object.entries(operation);
    const group = groups.at(-1);
    if (group && group[0][1].duration === entry[1].duration) group.push(entry);
    else groups.push([entry]);
  }
  return groups;
}

function MovingView({ operations, fade, ...props }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    if (operations) return play(ref.current, transformFrames(operations), operations[0][1]);
  }, [operations]);
  useLayoutEffect(() => {
    if (fade) return play(ref.current, fadeFrames(fade), fade);
  }, [fade]);
  return <View {...props} ref={ref} />;
}

export function AmbientView({ style, children, ...props }) {
  const { opacity, transform, ...base } = StyleSheet.flatten(style);
  const fade = opacity?.attach ? opacity : undefined;
  const [operations, ...nested] = useMemo(() => groupByClock(transform), [transform]);
  const content = nested.reduceRight((inner, group) => (
    <MovingView operations={group} style={styles.fill}>{inner}</MovingView>
  ), children);

  return (
    <MovingView {...props} operations={operations} fade={fade} style={fade ? base : { ...base, opacity }}>
      {content}
    </MovingView>
  );
}

const styles = StyleSheet.create({ fill: { flexGrow: 1 } });
