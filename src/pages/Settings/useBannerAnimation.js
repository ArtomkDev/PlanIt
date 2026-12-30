import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { cancelAnimation, Easing, useAnimatedReaction, useScrollOffset, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useAmbientClocks } from './useAmbientClocks';

export function useActiveScreen() {
  const focused = useIsFocused();
  const [active, setActive] = useState(AppState.currentState === 'active');
  const [windowFocused, setWindowFocused] = useState(true);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setActive(state === 'active'));
    // An Android dialog owns the window while the underlying screen stays active.
    const blur = Platform.OS === 'android' && AppState.addEventListener('blur', () => setWindowFocused(false));
    const focus = Platform.OS === 'android' && AppState.addEventListener('focus', () => setWindowFocused(true));
    return () => {
      subscription.remove();
      if (blur) blur.remove();
      if (focus) focus.remove();
    };
  }, []);
  return focused && active && windowFocused;
}

export function useBannerAnimation(scrollRef, reduceMotion, duration) {
  const active = useActiveScreen();
  const progress = useSharedValue(0);
  const bottom = useSharedValue(0);
  const scroll = useScrollOffset(reduceMotion ? null : scrollRef);

  useEffect(() => () => cancelAnimation(progress), [progress]);

  useAnimatedReaction(
    () => active && !reduceMotion && scroll.value < bottom.value,
    (playing, previous) => {
      if (playing === previous) return;
      if (playing) {
        // Resume from the paused frame and travel one complete cycle at the same speed.
        progress.value = withRepeat(withTiming(progress.value + 1, { duration, easing: Easing.linear }), -1);
      } else {
        cancelAnimation(progress);
        if (reduceMotion) progress.value = 0;
      }
    },
  );
  return { progress, bottom };
}

// For banners drawn with AmbientView. React only hears about the scroll when the banner leaves or returns.
export function useBannerClocks(scrollRef, reduceMotion, durations) {
  const active = useActiveScreen();
  const [inView, setInView] = useState(true);
  const bottom = useSharedValue(Number.MAX_VALUE);
  const scroll = useScrollOffset(reduceMotion ? null : scrollRef);

  useAnimatedReaction(
    () => scroll.value < bottom.value,
    (visible, previous) => {
      if (visible !== (previous ?? true)) scheduleOnRN(setInView, visible);
    },
  );
  return { clocks: useAmbientClocks(durations, active && inView && !reduceMotion), bottom };
}
