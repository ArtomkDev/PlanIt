import { useEffect, useRef } from 'react';
import { Animated, Easing, Platform } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { CURVES, DURATION, motionDuration } from '../config/motion';
import { useSettingsPresentation } from '../layouts/SettingsPresentationContext';
import useReducedMotionPreference from './useReducedMotionPreference';

const ENTER_SHIFT = 10;

// The settings dialog swaps screens without a stack animation, so a screen fades and settles in as it gains focus.
export default function useSettingsScreenEnter() {
  const { embedded } = useSettingsPresentation();
  const focused = useIsFocused();
  const reduceMotion = useReducedMotionPreference();
  const progress = useRef(new Animated.Value(embedded ? 0 : 1)).current;

  useEffect(() => {
    const duration = motionDuration(DURATION.base, reduceMotion);
    if (!embedded || !duration) {
      progress.setValue(1);
      return undefined;
    }
    if (!focused) return undefined;
    progress.setValue(0);
    const animation = Animated.timing(progress, {
      toValue: 1, duration, easing: Easing.bezier(...CURVES.enter), useNativeDriver: Platform.OS !== 'web',
    });
    animation.start();
    return () => animation.stop();
  }, [embedded, focused, progress, reduceMotion]);

  return {
    opacity: progress,
    transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [ENTER_SHIFT, 0] }) }],
  };
}
