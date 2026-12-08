import React, { forwardRef } from 'react';
import { Animated, Platform, Pressable, StyleSheet, View } from 'react-native';
import { RADIUS, SHADOW, SURFACE } from '../../config/uiTokens';

export const DIALOG_WINDOW_MARGIN = 24;
const ENTER_SHIFT = 8;
const ENTER_SCALE = 0.97;

// Driven by usePresence; with reduced motion only the opacity changes.
export const getDialogMotionStyle = (progress, reduceMotion) => (reduceMotion ? { opacity: progress } : {
  opacity: progress,
  transform: [
    { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [ENTER_SHIFT, 0] }) },
    { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [ENTER_SCALE, 1] }) },
  ],
});

export function DialogScrim({ progress, color, onPress, testID }) {
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: color, opacity: progress }]}>
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={onPress}
        accessible={false}
        focusable={false}
        importantForAccessibility="no"
        {...(Platform.OS === 'web' && { tabIndex: -1, 'aria-hidden': true })}
        testID={testID}
      />
    </Animated.View>
  );
}

// `surface` gives the shared dialog look; callers set its backgroundColor and borderColor.
export default forwardRef(function DialogCard({ as: Component = View, wide = true, surface = false, modal = false, style, ...props }, ref) {
  // On web the enclosing Modal owns the dialog role and aria-modal, including its focus trap.
  return <Component accessibilityViewIsModal={modal && Platform.OS !== 'web' ? true : undefined}
    {...props} ref={ref} style={[wide && styles.wide, surface && styles.surface, style]} />;
});

const styles = StyleSheet.create({
  wide: { width: '100%', maxWidth: SURFACE.dialogWidth.xl },
  surface: {
    maxHeight: SURFACE.dialogMaxHeight,
    overflow: 'hidden',
    borderRadius: RADIUS.surface,
    borderWidth: StyleSheet.hairlineWidth,
    ...Platform.select({ web: { boxShadow: SHADOW.dialog.web }, default: SHADOW.dialog.native }),
  },
});
