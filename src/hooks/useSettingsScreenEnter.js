import { useEffect, useRef } from 'react';
import { Animated, Easing, Platform } from 'react-native';
import { useIsFocused, useNavigationState, useRoute } from '@react-navigation/native';
import { CURVES, DURATION, motionDuration } from '../config/motion';
import { useSettingsPresentation } from '../layouts/SettingsPresentationContext';
import useReducedMotionPreference from './useReducedMotionPreference';

const ENTER_SHIFT = 10;

// The settings dialog and the web stack swap screens without a stack animation, so a screen fades and settles in as it
// gains focus. On the web it does so when it comes to the top of the stack; returning to the Settings tab has the tab transition.
export default function useSettingsScreenEnter() {
  const { embedded } = useSettingsPresentation();
  const focused = useIsFocused();
  const route = useRoute();
  const onTop = useNavigationState(state => state.routes[state.index]?.key === route.key);
  const isStackRoot = useNavigationState(state => state.routes[0]?.key === route.key);
  const reduceMotion = useReducedMotionPreference();
  const animated = embedded || Platform.OS === 'web';
  const entered = embedded ? focused : onTop;
  const progress = useRef(new Animated.Value(animated ? 0 : 1)).current;
  // The stack root first appears together with the Settings tab, which already animates in.
  const skipNextEnter = useRef(!embedded && isStackRoot);

  useEffect(() => {
    const duration = motionDuration(DURATION.base, reduceMotion);
    if (!animated || !duration || skipNextEnter.current) {
      skipNextEnter.current = false;
      progress.setValue(1);
      return undefined;
    }
    if (!entered) return undefined;
    progress.setValue(0);
    const animation = Animated.timing(progress, {
      toValue: 1, duration, easing: Easing.bezier(...CURVES.enter), useNativeDriver: Platform.OS !== 'web',
    });
    animation.start();
    return () => animation.stop();
  }, [animated, entered, progress, reduceMotion]);

  return {
    opacity: progress,
    transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [ENTER_SHIFT, 0] }) }],
  };
}
