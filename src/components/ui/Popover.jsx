import React, { useContext, useEffect, useRef, useState } from "react";
import { Animated, Modal, Platform, StyleSheet, View, useWindowDimensions } from "react-native";
import { usePresentationInsets } from "../../context/BottomSheetPresentationContext";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { DURATION, EXIT_DURATION } from "../../config/motion";
import { RADIUS, SHADOW } from "../../config/uiTokens";
import usePresence from "../../hooks/usePresence";
import useReducedMotionPreference from "../../hooks/useReducedMotionPreference";

const ANCHOR_GAP = 8;
const WINDOW_MARGIN = 12;
const ENTER_SHIFT = 4;
const ENTER_SCALE = 0.96;
const NO_INSETS = { top: 0, bottom: 0, left: 0, right: 0 };

export const getPopoverFrame = (anchor, size, windowSize, placement = "beside", insets = NO_INSETS) => {
  const minLeft = WINDOW_MARGIN + insets.left;
  const right = Math.max(minLeft, windowSize.width - WINDOW_MARGIN - insets.right);
  const minTop = WINDOW_MARGIN + insets.top;
  const bottom = Math.max(minTop, windowSize.height - WINDOW_MARGIN - insets.bottom);
  const width = Math.min(size.width, right - minLeft);
  const { height } = size;
  const maxLeft = right - width;
  const clampY = (y) => Math.max(minTop, Math.min(y, bottom));
  const besideLeft = anchor.x + anchor.width + ANCHOR_GAP;
  const startLeft = anchor.x - ANCHOR_GAP - width;
  // "beside" opens after the anchor (sidebar items, pointer positions); "start" tries the side before it first.
  let sideLeft = null;
  if (placement === "start" && startLeft >= minLeft) sideLeft = startLeft;
  else if ((placement === "beside" || placement === "start") && besideLeft <= maxLeft) sideLeft = besideLeft;

  // Level with the anchor's top or bottom edge.
  if (sideLeft !== null) {
    const opensDown = anchor.y + anchor.height / 2 < (minTop + bottom) / 2;
    const edge = clampY(opensDown ? anchor.y : anchor.y + anchor.height);
    const available = opensDown ? bottom - edge : edge - minTop;
    const frameHeight = Math.max(0, Math.min(height, available));
    const top = opensDown ? edge : edge - frameHeight;
    return { left: Math.max(minLeft, Math.min(sideLeft, maxLeft)), top, width, height: frameHeight };
  }

  // Below the anchor like a dropdown (toolbar titles, fields, or no room beside it), or above when that side has more space.
  const left = Math.max(minLeft, Math.min(anchor.x, maxLeft));
  const below = clampY(anchor.y + anchor.height + ANCHOR_GAP);
  const above = clampY(anchor.y - ANCHOR_GAP);
  const spaceBelow = bottom - below;
  const spaceAbove = above - minTop;
  const opensDown = spaceBelow >= height || spaceBelow >= spaceAbove;
  const frameHeight = Math.max(0, Math.min(height, opensDown ? spaceBelow : spaceAbove));
  const top = opensDown ? below : above - frameHeight;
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

// UIKit needs full opacity on the glass and its ancestors throughout the transition.
export const getPopoverMotionStyle = (progress, motion, { closing, reduceMotion }) => {
  const ios = Platform.OS === "ios";
  if (reduceMotion || (closing && !ios)) return ios ? {} : { opacity: progress };
  return {
    opacity: ios ? 1 : progress,
    transformOrigin: motion.transformOrigin,
    transform: [
      { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [motion.translateX, 0] }) },
      { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [motion.translateY, 0] }) },
      { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [ENTER_SCALE, 1] }) },
    ],
  };
};

// `anchor` is a window rectangle, such as a pointer position; otherwise the popover measures `anchorRef`.
export default function Popover({
  visible, onClose, onDismiss, anchorRef, anchor, width, height, themeColors, accessibilityLabel, children,
}) {
  const isIOS = Platform.OS === "ios";
  const reduceMotion = useReducedMotionPreference();
  const windowSize = useWindowDimensions();
  const screenInsets = useContext(SafeAreaInsetsContext);
  const insets = usePresentationInsets() ?? screenInsets;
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
  const frame = placement && getPopoverFrame(placement, { width, height }, windowSize, undefined,
    isIOS ? insets ?? undefined : undefined);
  const AppGlass = isIOS && frame ? require("./AppGlass").default : null;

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
          accessibilityViewIsModal={isIOS}
          onAccessibilityEscape={isIOS ? onClose : undefined}
          style={[
            styles.surface,
            frame,
            isIOS ? styles.glassSurface : { backgroundColor: themeColors.backgroundColor2, borderColor: themeColors.borderColor },
            getPopoverMotionStyle(progress, getPopoverMotion(placement, frame), { closing, reduceMotion }),
            closing && styles.closing,
          ]}
          testID="popover"
        >
          {isIOS ? (
            <>
              <AppGlass variant="prominent" themeColors={themeColors}
                borderRadius={RADIUS.surface} style={StyleSheet.absoluteFill} pointerEvents="none"
                accessible={false} accessibilityElementsHidden />
              <View style={styles.iosContentClip}>
                {typeof children === "function" ? children(frame) : children}
              </View>
            </>
          ) : (
            typeof children === "function" ? children(frame) : children
          )}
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
    ...(Platform.OS === "ios" && { borderCurve: "continuous" }),
    ...Platform.select({ web: { boxShadow: SHADOW.popover.web }, default: SHADOW.popover.native }),
  },
  glassSurface: { borderWidth: 0, overflow: "visible" },
  iosContentClip: { flex: 1, overflow: "hidden", borderRadius: RADIUS.surface, borderCurve: "continuous" },
  closing: { pointerEvents: "none" },
});

// BottomSheet's popover presentation uses the same surface; it sets the colours like Popover does.
export const popoverSurfaceStyle = styles.surface;
