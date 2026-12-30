import React from 'react';
import { View } from 'react-native';
import useKeyboardInset from '../../hooks/useKeyboardInset';

// Keeps its content above the keyboard. Used instead of React Native's own view, which measures itself against its
// parent and so falls short below the ad banner. Children positioned from the bottom edge are not lifted.
export default function KeyboardAvoidingView({ enabled = true, style, ...props }) {
  const { ref, inset, onLayout } = useKeyboardInset(enabled);
  return <View {...props} ref={ref} onLayout={onLayout}
    style={[style, enabled && inset > 0 && { paddingBottom: inset }]} />;
}
