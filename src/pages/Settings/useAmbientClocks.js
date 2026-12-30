import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { createAmbientClocks } from './ambientMotion';

export function useAmbientClocks(durations, shouldAnimate) {
  const [{ clocks, update }] = useState(() => createAmbientClocks(
    durations, shouldAnimate && AppState.currentState === 'active',
  ));

  useEffect(() => {
    if (!shouldAnimate) return undefined;
    update(AppState.currentState);
    const subscription = AppState.addEventListener('change', update);
    return () => {
      subscription?.remove();
      update('background');
    };
  }, [shouldAnimate, update]);

  return clocks;
}

export const steps = count => Array.from({ length: count + 1 }, (_, i) => i / count);

// Sample a looping motion once for native interpolation and browser keyframes.
export function track(clock, phases, sample) {
  return clock.interpolate({
    inputRange: phases,
    outputRange: phases.map(phase => sample(phase === 1 ? 0 : phase)),
  });
}

const CYCLE = steps(24);
export const cycle = (clock, sample) => track(clock, CYCLE, phase => sample(phase * 2 * Math.PI));
