import { Platform } from 'react-native';
import { withTiming } from 'react-native-reanimated';

// Native layout transitions run whenever the layout changes, including when the device rotates. A new width means
// the window was resized, so the view takes its place at once; any other change keeps the given transition.
export const keepStillOnResize = (transition) => {
  if (Platform.OS === 'web') return transition;
  const buildTransition = transition.build;
  transition.build = () => {
    const animate = buildTransition();
    return (values) => {
      'worklet';
      if (Math.abs(values.targetWidth - values.currentWidth) < 1) return animate(values);
      const target = {
        originX: values.targetOriginX,
        originY: values.targetOriginY,
        width: values.targetWidth,
        height: values.targetHeight,
      };
      const animations = {};
      for (const key of Object.keys(target)) animations[key] = withTiming(target[key], { duration: 0 });
      return { initialValues: target, animations };
    };
  };
  return transition;
};
