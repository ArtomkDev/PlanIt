import React, { useSyncExternalStore } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { requireNativeView, requireOptionalNativeModule } from 'expo';

const motion = requireOptionalNativeModule('PlanItIconMotion');
const MotionView = motion && requireNativeView('PlanItIconMotion');

export const AmbientView = MotionView ? NativeAmbientView : Animated.View;
export const clipsNativeMotion = !!MotionView;
// Android SVG views redraw their bitmaps after a detach. Newer clients skip off-screen frames instead.
export const detachesHiddenCards = !motion?.skipsOffscreen;

// The native monotonic clock is shared by cards mounted at different points in a loop.
// React only publishes a new time when playback pauses or resumes.
function createTimeline(durations, active) {
  const listeners = new Set();
  let snapshot = { running: active, time: active ? motion.now() : 0 };
  const timeline = {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
  };
  const update = state => {
    const running = state === 'active';
    if (running === snapshot.running) return;
    // Convert between the start timestamp and the elapsed time at pause.
    snapshot = { running, time: motion.now() - snapshot.time };
    for (const listener of listeners) listener();
  };

  const clocks = Object.fromEntries(Object.entries(durations).map(([speed, duration]) => [speed, {
    interpolate: ({ inputRange, outputRange }) => ({
      timeline,
      duration,
      inputRange,
      outputRange: typeof outputRange[0] === 'string' ? outputRange.map(parseFloat) : outputRange,
    }),
  }]));
  return { clocks, update };
}

function NativeAmbientView({ style, children, ...props }) {
  const { transform, opacity, ...base } = StyleSheet.flatten(style);
  const tracks = [];
  let timeline;
  function addTrack(property, curve) {
    timeline = curve.timeline;
    const { duration, inputRange, outputRange } = curve;
    tracks.push({ property, duration, inputRange, outputRange });
  }
  if (opacity?.timeline) addTrack('opacity', opacity);
  else if (opacity != null) base.opacity = opacity;
  for (const operation of transform || []) {
    const property = Object.keys(operation)[0];
    addTrack(property, operation[property]);
  }
  if (!timeline) return React.createElement(View, { ...props, style }, children);

  return React.createElement(TimedView, { ...props, style: base, tracks, timeline }, children);
}

function TimedView({ timeline, ...props }) {
  const playback = useSyncExternalStore(timeline.subscribe, timeline.getSnapshot);
  return React.createElement(MotionView, { ...props, playback });
}

// Existing development clients can still use the React Native driver until rebuilt.
export function createAmbientClocks(durations, active) {
  if (MotionView) return createTimeline(durations, active);
  const clocks = Object.fromEntries(Object.keys(durations).map(speed => [speed, new Animated.Value(0)]));
  let running = null;
  const update = (state) => {
    if (state !== 'active') {
      running?.forEach(animation => animation.stop());
      running = null;
      return;
    }
    if (running) return;

    const animations = new Map();
    running = animations;
    for (const [speed, duration] of Object.entries(durations)) {
      const value = clocks[speed];
      const timing = ms => Animated.timing(value, {
        toValue: 1,
        duration: ms,
        easing: Easing.linear,
        useNativeDriver: true,
        isInteraction: false,
      });
      const repeat = () => {
        if (running !== animations) return;
        value.setValue(0);
        const loop = Animated.loop(timing(duration));
        animations.set(speed, loop);
        loop.start();
      };

      // Complete the interrupted pass at the original speed before looping again.
      value.stopAnimation(phase => {
        if (running !== animations) return;
        if (phase <= 0 || phase >= 1) {
          repeat();
          return;
        }
        const remainder = timing((1 - phase) * duration);
        animations.set(speed, remainder);
        remainder.start(({ finished }) => {
          if (finished) repeat();
        });
      });
    }
  };

  return { clocks, update };
}
