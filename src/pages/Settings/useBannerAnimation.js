import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { cancelAnimation, Easing, useAnimatedReaction, useScrollOffset, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

export function useActiveScreen() {
  const focused = useIsFocused();
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setActive(state === 'active'));
    return () => subscription.remove();
  }, []);
  return focused && active;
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
