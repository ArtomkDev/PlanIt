import React, { useEffect, useRef, useState } from "react";
import { Animated, Modal, Platform, StyleSheet, View, useWindowDimensions } from "react-native";
import { DURATION, EXIT_DURATION } from "../../config/motion";
import { RADIUS, SHADOW } from "../../config/uiTokens";
import usePresence from "../../hooks/usePresence";
import useReducedMotionPreference from "../../hooks/useReducedMotionPreference";

const ANCHOR_GAP = 8;
const WINDOW_MARGIN = 12;
const ENTER_SHIFT = 4;
const ENTER_SCALE = 0.96;

export const getPopoverFrame = (anchor, { width, height }, windowSize, placement = "beside") => {
  const maxLeft = windowSize.width - width - WINDOW_MARGIN;
  const besideLeft = anchor.x + anchor.width + ANCHOR_GAP;
  const startLeft = anchor.x - ANCHOR_GAP - width;
  // "beside" opens after the anchor (sidebar items, pointer positions); "start" tries the side before it first.
  let sideLeft = null;
  if (placement === "start" && startLeft >= WINDOW_MARGIN) sideLeft = startLeft;
  else if ((placement === "beside" || placement === "start") && besideLeft <= maxLeft) sideLeft = besideLeft;

  // Level with the anchor's top or bottom edge.
  if (sideLeft !== null) {
    const opensDown = anchor.y + anchor.height / 2 < windowSize.height / 2;
    const available = opensDown
      ? windowSize.height - anchor.y - WINDOW_MARGIN
      : anchor.y + anchor.height - WINDOW_MARGIN;
    const frameHeight = Math.max(0, Math.min(height, available));
    const top = opensDown ? anchor.y : anchor.y + anchor.height - frameHeight;
    return { left: Math.max(WINDOW_MARGIN, sideLeft), top: Math.max(WINDOW_MARGIN, top), width, height: frameHeight };
  }

  // Below the anchor like a dropdown (toolbar titles, fields, or no room beside it), or above when that side has more space.
  const left = Math.max(WINDOW_MARGIN, Math.min(anchor.x, maxLeft));
  const spaceBelow = windowSize.height - anchor.y - anchor.height - ANCHOR_GAP - WINDOW_MARGIN;
  const spaceAbove = anchor.y - ANCHOR_GAP - WINDOW_MARGIN;
  const opensDown = spaceBelow >= height || spaceBelow >= spaceAbove;
  const frameHeight = Math.max(0, Math.min(height, opensDown ? spaceBelow : spaceAbove));
  const top = opensDown ? anchor.y + anchor.height + ANCHOR_GAP : anchor.y - ANCHOR_GAP - frameHeight;
  return { left, top, width, height: frameHeight };
};

// The popover grows out of the side that faces its anchor and travels a few pixels away from it.
export const getPopoverMotion = (anchor, frame) => {
  const vertical = frame.top < anchor.y ? "bottom" : "top";
  if (frame.left >= anchor.x + anchor.width) {
    return { transformOrigin: `left ${vertical}`, translateX: -ENTER_SHIFT, translateY: 0 };
  }
  if (frame.left + frame.width <= anchor.x) {
    return { transformOrigin: `right ${vertical}`, translateX: ENTER_SHIFT, translateY: 0 };
  }
  const horizontal = anchor.x + anchor.width / 2 > frame.left + frame.width / 2 ? "right" : "left";
  return {
    transformOrigin: `${horizontal} ${vertical}`,
    translateX: 0,
    translateY: vertical === "top" ? -ENTER_SHIFT : ENTER_SHIFT,
  };
};

// Driven by usePresence: it enters with a fade, scale and shift and leaves with a fade only.
export const getPopoverMotionStyle = (progress, motion, { closing, reduceMotion }) => (
  closing || reduceMotion ? { opacity: progress } : {
    opacity: progress,
    transformOrigin: motion.transformOrigin,
    transform: [
      { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [motion.translateX, 0] }) },
      { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [motion.translateY, 0] }) },
      { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [ENTER_SCALE, 1] }) },
    ],
  }
);

// `anchor` is a window rectangle, such as a pointer position; otherwise the popover measures `anchorRef`.
export default function Popover({
  visible, onClose, onDismiss, anchorRef, anchor, width, height, themeColors, accessibilityLabel, children,
}) {
  const reduceMotion = useReducedMotionPreference();
  const windowSize = useWindowDimensions();
  const [measuredAnchor, setMeasuredAnchor] = useState(null);
  const shownAnchorRef = useRef(null);

  useEffect(() => {
    if (!visible || anchor) {
      setMeasuredAnchor(null);
      return undefined;
    }
    let active = true;
    anchorRef?.current?.measureInWindow?.((x, y, anchorWidth, anchorHeight) => {
      if (!active) return;
      setMeasuredAnchor({ x, y, width: anchorWidth, height: anchorHeight });
    });
    return () => {
      active = false;
    };
  }, [anchor, anchorRef, visible, windowSize.width, windowSize.height]);

  const currentAnchor = anchor || measuredAnchor;
  // Callers may clear a pointer anchor as the popover closes, so it fades out where it was.
  if (visible && currentAnchor) shownAnchorRef.current = currentAnchor;
  const { mounted, closing, progress } = usePresence(visible && !!currentAnchor, {
    enterDuration: DURATION.base,
    exitDuration: EXIT_DURATION.base,
    reduceMotion,
  });
  const placement = mounted ? shownAnchorRef.current : null;
  const frame = placement && getPopoverFrame(placement, { width, height }, windowSize);

  // The modal stays up until the exit animation ends; on the web it then returns focus and reports onDismiss.
  return (
    <Modal
      transparent
      visible={mounted}
      animationType="none"
      onRequestClose={onClose}
      onDismiss={onDismiss}
      aria-label={accessibilityLabel}
    >
      {/* A pressable backdrop would be a tab stop that the modal focus trap focuses before the content. */}
      <View
        style={StyleSheet.absoluteFill}
        onStartShouldSetResponder={() => true}
        onResponderRelease={onClose}
        importantForAccessibility="no"
        testID="popover-backdrop"
      />
      {frame && (
        <Animated.View
          style={[
            styles.surface,
            frame,
            { backgroundColor: themeColors.backgroundColor2, borderColor: themeColors.borderColor },
            getPopoverMotionStyle(progress, getPopoverMotion(placement, frame), { closing, reduceMotion }),
            closing && styles.closing,
          ]}
          testID="popover"
        >
          {children}
        </Animated.View>
      )}
    </Modal>
  );
}

const styles = StyleSheet.create({
  surface: {
    position: "absolute",
    overflow: "hidden",
    borderRadius: RADIUS.surface,
    borderWidth: StyleSheet.hairlineWidth,
    ...Platform.select({ web: { boxShadow: SHADOW.popover.web }, default: SHADOW.popover.native }),
  },
  closing: { pointerEvents: "none" },
});

// BottomSheet's popover presentation uses the same surface; it sets the colours like Popover does.
export const popoverSurfaceStyle = styles.surface;
