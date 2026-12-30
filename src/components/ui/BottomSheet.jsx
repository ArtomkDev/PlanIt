import React, {
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Animated,
  BackHandler,
  FlatList,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import {
  ANIMATION_SOURCE,
  BottomSheetBackdrop,
  BottomSheetHandle,
  BottomSheetModal,
  useBottomSheetGestureHandlers,
  useBottomSheetInternal,
  useBottomSheetSpringConfigs,
} from "@gorhom/bottom-sheet";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Reanimated, { ReduceMotion, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { DURATION, EXIT_DURATION } from "../../config/motion";
import { getSheetTopInset, getSheetUsableHeight, SHEET_HANDLE_HEIGHT } from "../../config/layoutMetrics";
import { SURFACE } from "../../config/uiTokens";
import { useBottomSheetPresentation } from "../../context/BottomSheetPresentationContext";
import { BottomSheetSurfaceContext } from "../../context/BottomSheetSurfaceContext";
import { useScheduleTheme } from "../../context/ScheduleProvider";
import { t } from "../../utils/i18n";
import useAppTheme from "../../hooks/useAppTheme";
import { getKeyboardInset } from "../../hooks/useKeyboardInset";
import usePresence from "../../hooks/usePresence";
import useReducedMotionPreference from "../../hooks/useReducedMotionPreference";
import { BlurSurface } from "./AppBlur";
import { revealFocusedField } from "./AppTextInput";
import EdgeGradientScrim, { HEADER_FADE_EXTENT } from "./EdgeGradientScrim";
import DialogCard, { DIALOG_WINDOW_MARGIN, DialogScrim, getDialogMotionStyle } from "./DialogCard";
import { getPopoverFrame, getPopoverMotion, getPopoverMotionStyle, popoverSurfaceStyle } from "./Popover";

const DEFAULT_SNAP_POINTS = ["48%", "90%"];
const BOTTOM_SHEET_LAYER = 1000;
const DIALOG_TOP_INSET = 16;
// Layout props stay on the frame around a softened scroll view; the scroll view fills that frame.
const FRAME_STYLE_KEYS = new Set([
  "flex", "flexGrow", "flexShrink", "flexBasis", "alignSelf", "position", "top", "bottom", "left", "right", "start", "end", "zIndex", "display",
  "width", "height", "minWidth", "maxWidth", "minHeight", "maxHeight",
  "margin", "marginTop", "marginBottom", "marginLeft", "marginRight", "marginStart", "marginEnd", "marginHorizontal", "marginVertical",
]);
const IOS_SHEET_CORNERS = Platform.OS === "ios"
  ? { borderCurve: "continuous", borderTopLeftRadius: 34, borderTopRightRadius: 34 }
  : null;

// Callers size sheets for a 44px drag handle. A dialog has no handle, so it keeps the same content height.
const getDialogHeight = (snapPoint, windowHeight) => {
  const requested = typeof snapPoint === "string" && snapPoint.trim().endsWith("%")
    ? windowHeight * (parseFloat(snapPoint) / 100)
    : Number(snapPoint) || 0;
  return Math.max(0, Math.min(
    requested - SHEET_HANDLE_HEIGHT + DIALOG_TOP_INSET,
    windowHeight - DIALOG_WINDOW_MARGIN * 2,
  ));
};

// Gorhom sizes the content to the highest stop and adds bottom padding for overdrag. Adjust the
// viewport to use that padding when pulled up and to fit the visible area at lower stops.
function SheetViewport({ children }) {
  const {
    animatedPosition,
    animatedDetentsState,
    animatedAnimationState,
    isInTemporaryPosition,
  } = useBottomSheetInternal();
  const viewportStyle = useAnimatedStyle(() => {
    const { detents, highestDetentPosition } = animatedDetentsState.get();
    if (!detents?.length || highestDetentPosition === undefined) {
      return { marginBottom: 0 };
    }

    // Keep the lowest stop's content height during a downward dismissal.
    const marginBottom = Math.min(animatedPosition.get(), detents[0]) - highestDetentPosition;
    if (marginBottom < 0 && (
      isInTemporaryPosition.get() || animatedAnimationState.get().source === ANIMATION_SOURCE.KEYBOARD
    )) {
      return { marginBottom: 0 };
    }
    return { marginBottom };
  });

  return <Reanimated.View style={[styles.viewport, viewportStyle]}>{children}</Reanimated.View>;
}

// A header laid over the content moves the sheet the way the drag handle does.
function FloatingSheetHeader({ children, ...rest }) {
  const { activeOffsetX, activeOffsetY, failOffsetX, failOffsetY, waitFor, simultaneousHandlers } = useBottomSheetInternal();
  const { handlePanGestureHandler } = useBottomSheetGestureHandlers();
  const gesture = useMemo(() => {
    let pan = Gesture.Pan()
      .shouldCancelWhenOutside(false)
      .runOnJS(false)
      .onStart(handlePanGestureHandler.handleOnStart)
      .onChange(handlePanGestureHandler.handleOnChange)
      .onEnd(handlePanGestureHandler.handleOnEnd)
      .onFinalize(handlePanGestureHandler.handleOnFinalize);
    if (waitFor) pan = pan.requireExternalGestureToFail(waitFor);
    if (simultaneousHandlers) pan = pan.simultaneousWithExternalGesture(...[simultaneousHandlers].flat());
    if (activeOffsetX) pan = pan.activeOffsetX(activeOffsetX);
    if (activeOffsetY) pan = pan.activeOffsetY(activeOffsetY);
    if (failOffsetX) pan = pan.failOffsetX(failOffsetX);
    if (failOffsetY) pan = pan.failOffsetY(failOffsetY);
    return pan;
  }, [activeOffsetX, activeOffsetY, failOffsetX, failOffsetY, handlePanGestureHandler, simultaneousHandlers, waitFor]);
  return <GestureDetector gesture={gesture}><View {...rest}>{children}</View></GestureDetector>;
}

const BottomSheet = forwardRef(function BottomSheet(
  {
    visible = true,
    onClose,
    onRequestClose,
    onMinimize,
    onChange,
    children,
    header,
    headerBackground,
    // Phone sheets only: the drag handle and header float over the content on a blurred surface, and a
    // SheetScrollView with `underHeader` scrolls beneath them. Other content starts below the header.
    floatingHeader = false,
    backgroundColor = "#fff",
    handleColor = "rgba(120,120,128,0.55)",
    snapPoints = DEFAULT_SNAP_POINTS,
    initialSnapIndex,
    maxWidth = SURFACE.dialogWidth.lg,
    wideDialog = false,
    onKeyDown,
    // Phone sheets only; dialogs use the shared scrim.
    backdropOpacity = 0.36,
    closeOnBackdropPress = true,
    enablePanDownToClose = true,
    enableContentPanningGesture = false,
    keyboardBehavior = "interactive",
    stackBehavior = "push",
    contentStyle,
    sheetStyle,
    accessibilityLabel,
    closeAccessibilityLabel,
    testID,
    // Wide windows open the sheet as a popover at this control instead of a centered dialog.
    anchorRef,
    popoverWidth = SURFACE.popoverWidth.lg,
    popoverPlacement = "below",
    // The field a dialog focuses as it opens, so typing can start at once; without it the dialog itself takes focus.
    initialFocusRef,
  },
  ref
) {
  const modalRef = useRef(null);
  const sheetId = useId();
  const animatedIndex = useSharedValue(-1);
  const { registerSheet, unregisterSheet, isTopSheet, usesDialogs, insets } = useBottomSheetPresentation();
  const { colors, colorScheme } = useAppTheme();
  const { lang } = useScheduleTheme();
  const closeLabel = closeAccessibilityLabel || t("common.close", lang);
  const reduceMotion = useReducedMotionPreference();
  const visibleRef = useRef(visible);
  const mountedRef = useRef(true);
  const dismissFrameRef = useRef(null);
  const pendingPresentRef = useRef(false);
  const phaseRef = useRef("idle");
  const dismissReasonRef = useRef(null);
  const headerRef = useRef(null);
  const contentRef = useRef(null);
  const presentationRef = useRef("sheet");
  // The web modal mounts its content a render after it opens, so the card is kept in state and focus waits for it.
  const [dialogCard, setDialogCard] = useState(null);
  const dialogOpenerRef = useRef(null);
  const [dialogState, setDialogState] = useState("closed");
  const [popoverAnchor, setPopoverAnchor] = useState(null);
  const [measuringAnchor, setMeasuringAnchor] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const { width, height } = useWindowDimensions();
  // The portal covers the window even when the screen below the banner has a zero top inset.
  const usableHeight = getSheetUsableHeight(height, insets.top);

  const snapPointsKey = JSON.stringify([snapPoints, usableHeight, usesDialogs]);
  const resolvedSnapPoints = useMemo(
    () => {
      const points = Array.isArray(snapPoints) && snapPoints.length ? snapPoints : DEFAULT_SNAP_POINTS;
      if (usesDialogs) return points;
      const capped = points.map(point => typeof point === "number" ? Math.min(point, usableHeight) : point);
      return [...new Set(capped)];
    },
    [snapPointsKey]
  );
  const openIndex = Math.max(
    0,
    Math.min(initialSnapIndex ?? resolvedSnapPoints.length - 1, resolvedSnapPoints.length - 1)
  );
  const currentSnapIndexRef = useRef(openIndex);
  const [handleIndex, setHandleIndex] = useState(openIndex);
  const modalOpenIndexRef = useRef(openIndex);
  const modalIndex = phaseRef.current === "presented"
    ? Math.min(modalOpenIndexRef.current, resolvedSnapPoints.length - 1)
    : openIndex;

  useEffect(() => {
    if (!visible || Platform.OS === "web" || typeof Keyboard?.addListener !== "function") {
      setKeyboardHeight(0);
      return undefined;
    }
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const onShow = (event) => {
      setKeyboardHeight(Math.round(getKeyboardInset(event.endCoordinates)));
    };
    const onHide = () => setKeyboardHeight(0);
    const subscriptions = [
      Keyboard.addListener(showEvent, onShow),
      Keyboard.addListener(hideEvent, onHide),
    ];
    if (Platform.OS === "ios") {
      subscriptions.push(Keyboard.addListener("keyboardDidHide", onHide));
    }
    return () => {
      subscriptions.forEach((subscription) => subscription?.remove?.());
      setKeyboardHeight(0);
    };
  }, [visible]);

  const animationConfigs = useBottomSheetSpringConfigs({
    damping: 34,
    stiffness: 360,
    mass: 0.8,
    overshootClamping: true,
    restDisplacementThreshold: 0.5,
    restSpeedThreshold: 0.5,
  });

  const attachModal = useCallback(node => {
    modalRef.current = node;
    if (node && pendingPresentRef.current && mountedRef.current && phaseRef.current === 'presented'
      && presentationRef.current === 'sheet') {
      pendingPresentRef.current = false;
      node.present();
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      if (dismissFrameRef.current !== null) cancelAnimationFrame(dismissFrameRef.current);
      mountedRef.current = false;
      pendingPresentRef.current = false;
      visibleRef.current = false;
      phaseRef.current = 'idle';
      unregisterSheet(sheetId);
    };
  }, [sheetId, unregisterSheet]);

  const anchorMeasureIdRef = useRef(0);
  const present = useCallback(() => {
    if (!mountedRef.current) return;
    if (Platform.OS === 'web') {
      [headerRef.current, contentRef.current].forEach(node => {
        if (node?.inert) node.inert = false;
      });
    }
    // A sheet reacts only to a keyboard that opens after it; one left open by the page below would cover the sheet.
    if (Platform.OS !== "web") Keyboard.dismiss();
    phaseRef.current = "presented";
    dismissReasonRef.current = null;
    currentSnapIndexRef.current = openIndex;
    if (Platform.OS === "ios") setHandleIndex(openIndex);
    modalOpenIndexRef.current = openIndex;
    presentationRef.current = usesDialogs ? "dialog" : "sheet";
    if (usesDialogs && typeof document !== "undefined") {
      // Read before the page turns inert and drops focus, so closing can return it to the opener.
      dialogOpenerRef.current = document.activeElement;
    }
    registerSheet(sheetId, animatedIndex);
    if (presentationRef.current !== "dialog") {
      pendingPresentRef.current = !modalRef.current;
      modalRef.current?.present();
      return;
    }
    pendingPresentRef.current = false;
    const anchor = anchorRef?.current;
    const measureId = ++anchorMeasureIdRef.current;
    setPopoverAnchor(null);
    setMeasuringAnchor(!!anchor?.measureInWindow);
    anchor?.measureInWindow?.((x, y, anchorWidth, anchorHeight) => {
      if (!mountedRef.current || anchorMeasureIdRef.current !== measureId || phaseRef.current !== "presented") return;
      setPopoverAnchor(anchorWidth || anchorHeight ? { x, y, width: anchorWidth, height: anchorHeight } : null);
      setMeasuringAnchor(false);
    });
    setDialogState("open");
  }, [anchorRef, animatedIndex, openIndex, registerSheet, sheetId, usesDialogs]);

  // A resized window moves the anchor, so the popover follows it.
  const anchoredPopoverOpen = dialogState === "open" && !!popoverAnchor;
  useEffect(() => {
    if (!anchoredPopoverOpen) return undefined;
    let active = true;
    const measureId = ++anchorMeasureIdRef.current;
    anchorRef?.current?.measureInWindow?.((x, y, anchorWidth, anchorHeight) => {
      if (!active || !mountedRef.current || anchorMeasureIdRef.current !== measureId) return;
      if (anchorWidth || anchorHeight) setPopoverAnchor({ x, y, width: anchorWidth, height: anchorHeight });
    });
    return () => {
      active = false;
    };
  }, [anchorRef, anchoredPopoverOpen, width, height]);

  useEffect(() => {
    const card = dialogCard;
    if (dialogState !== "open" || !card?.focus || typeof document === "undefined") return;
    if (card.contains?.(document.activeElement)) return;
    const field = initialFocusRef?.current;
    (field?.focus ? field : card).focus({ preventScroll: true });
  }, [dialogCard, dialogState, initialFocusRef]);

  const requestDismiss = useCallback(
    (reason = "close") => {
      if (phaseRef.current !== "presented") return;
      phaseRef.current = "dismissing";
      dismissReasonRef.current = reason;
      if (Platform.OS === "web") {
        // A closing sheet must not take focus back (e.g. a dialog restoring focus to the button that
        // opened it): the browser would scroll the document to the off-screen control and shift the
        // whole app. Set on the DOM directly because the modal portal stops re-rendering while dismissing.
        [headerRef.current, contentRef.current].forEach((node) => {
          if (node) node.inert = true;
        });
      }
      Keyboard.dismiss();
      if (presentationRef.current === "dialog") {
        // Leaving the stack before the fade-out makes the page interactive again, so focus can return to the opener.
        unregisterSheet(sheetId);
        setDialogState("closing");
      } else {
        modalRef.current?.dismiss();
        // Gorhom can receive dismiss before its opening frame has mounted the sheet. A second call
        // after that frame finishes the dismissal instead of leaving the page registered as inert.
        if (Platform.OS === 'web' && animatedIndex.value < 0) {
          dismissFrameRef.current = requestAnimationFrame(() => {
            dismissFrameRef.current = null;
            if (mountedRef.current && phaseRef.current === 'dismissing' && presentationRef.current === 'sheet'
              && animatedIndex.value < 0) modalRef.current?.dismiss();
          });
        }
      }
    },
    [animatedIndex, sheetId, unregisterSheet]
  );

  const handleCloseRequest = useCallback(() => {
    if (phaseRef.current !== "presented" || !isTopSheet(sheetId)) return;
    if (onRequestClose) onRequestClose();
    else requestDismiss(onMinimize ? "minimize" : "close");
  }, [isTopSheet, onMinimize, onRequestClose, requestDismiss, sheetId]);

  useEffect(() => {
    visibleRef.current = visible;
    if (visible && phaseRef.current === "idle") present();
    if (!visible) requestDismiss("controlled");
  }, [present, requestDismiss, visible]);

  // Resize switches presentation without waiting for an animation in the old viewport.
  // Skip switching while an on-screen keyboard is open so an IME resize on tablets cannot drop focus.
  useEffect(() => {
    if (keyboardHeight > 0) return;
    if (phaseRef.current === "presented" && presentationRef.current !== (usesDialogs ? "dialog" : "sheet")) {
      const oldModal = modalRef.current;
      if (!usesDialogs) setDialogState('closed');
      present();
      if (usesDialogs) oldModal?.dismiss({ duration: 0 });
    }
  }, [keyboardHeight, present, usesDialogs]);

  // A sheet sized from measured content gets its real height while it is still opening; move it there.
  // Preserve the user's expanded index when snap points update without an intentional opening-index change.
  const shownSnapKeyRef = useRef(snapPointsKey);
  const shownOpenIndexRef = useRef(openIndex);
  useEffect(() => {
    const snapChanged = shownSnapKeyRef.current !== snapPointsKey;
    const indexChanged = shownOpenIndexRef.current !== openIndex;
    if (!snapChanged && !indexChanged) return undefined;
    shownSnapKeyRef.current = snapPointsKey;
    shownOpenIndexRef.current = openIndex;
    if (indexChanged) currentSnapIndexRef.current = openIndex;
    if (phaseRef.current !== 'presented' || presentationRef.current !== 'sheet') return undefined;
    // Clamp the opening prop when detents disappear. Only the retry below can move to a new index
    // once Gorhom's UI-thread detents have caught up.
    modalOpenIndexRef.current = Math.min(modalOpenIndexRef.current, resolvedSnapPoints.length - 1);
    // Gorhom keeps a sheet lifted above the keyboard through new detents; snapping would drop it behind the keyboard.
    if (!indexChanged && keyboardHeight > 0) return undefined;
    const targetIndex = indexChanged
      ? openIndex
      : Math.max(0, Math.min(currentSnapIndexRef.current, resolvedSnapPoints.length - 1));
    let cancelled = false;
    let frame = null;
    const attemptSnap = (remainingRetries) => {
      if (cancelled || phaseRef.current !== 'presented' || presentationRef.current !== 'sheet') return;
      try {
        modalRef.current?.snapToIndex(targetIndex);
      } catch {
        // Gorhom recalculates detents on the Reanimated UI thread; when snapPoints grows in length,
        // wait for the next frame so animatedDetentsState reflects the new stop count before snapping.
        if (remainingRetries > 0) {
          frame = requestAnimationFrame(() => attemptSnap(remainingRetries - 1));
        }
      }
    };
    frame = requestAnimationFrame(() => attemptSnap(3));
    return () => {
      cancelled = true;
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [snapPointsKey, openIndex, resolvedSnapPoints.length]);

  const handleSheetChange = useCallback((index, position, type) => {
    if (index >= 0) {
      currentSnapIndexRef.current = index;
      if (Platform.OS === "ios") setHandleIndex(index);
    }
    onChange?.(index, position, type);
  }, [onChange]);

  useImperativeHandle(
    ref,
    () => ({
      close: () => requestDismiss("close"),
      dismiss: () => requestDismiss("close"),
      minimize: () => requestDismiss("minimize"),
      expand: () => modalRef.current?.snapToIndex(resolvedSnapPoints.length - 1),
      collapse: () => modalRef.current?.snapToIndex(0),
      snapToIndex: (index) => modalRef.current?.snapToIndex(index),
      snapToPosition: (position) => modalRef.current?.snapToPosition(position),
    }),
    [requestDismiss, resolvedSnapPoints.length]
  );

  useEffect(() => {
    if (!visible) return undefined;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!isTopSheet(sheetId)) return false;
      handleCloseRequest();
      return true;
    });
    return () => subscription.remove();
  }, [handleCloseRequest, isTopSheet, sheetId, visible]);

  useEffect(() => {
    if (!visible || Platform.OS !== "web" || typeof document === "undefined") return undefined;
    const onKeyDown = (event) => {
      // A dialog leaves the stack as soon as Escape closes it, so the sheet below must not take the same key.
      if (event.key !== "Escape" || event.defaultPrevented || !isTopSheet(sheetId)) return;
      event.preventDefault();
      if (!event.repeat) handleCloseRequest();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [handleCloseRequest, isTopSheet, sheetId, visible]);

  const handleDismiss = useCallback(() => {
    if (!mountedRef.current || phaseRef.current === 'idle') return;
    if (dismissFrameRef.current !== null) cancelAnimationFrame(dismissFrameRef.current);
    dismissFrameRef.current = null;
    phaseRef.current = "idle";
    unregisterSheet(sheetId);
    const reason = dismissReasonRef.current;
    dismissReasonRef.current = null;
    
    if (reason === "controlled") {
      if (visibleRef.current) present();
      return;
    }
    if (!visibleRef.current) return;
    if (reason === "minimize" || (!reason && onMinimize)) {
      onMinimize?.();
      return;
    }
    onClose?.();
  }, [onClose, onMinimize, present, sheetId, unregisterSheet]);

  const handleDialogDismiss = useCallback(() => {
    if (phaseRef.current !== "dismissing") return;
    setDialogState("closed");
    const opener = dialogOpenerRef.current;
    dialogOpenerRef.current = null;
    if (opener?.isConnected && opener.focus) opener.focus({ preventScroll: true });
    handleDismiss();
  }, [handleDismiss]);

  const handleSheetDismiss = useCallback(() => {
    if (presentationRef.current === 'sheet') handleDismiss();
  }, [handleDismiss]);

  // Gorhom finishes a forced close at the closed position of the old window size and never reports it, which leaves
  // the sheet's top visible in a taller window. A resize while closing drops that modal and completes the close here.
  const [sheetModalKey, setSheetModalKey] = useState(0);
  const windowSizeRef = useRef({ width, height });
  useEffect(() => {
    const resized = windowSizeRef.current.width !== width || windowSizeRef.current.height !== height;
    windowSizeRef.current = { width, height };
    if (!resized || phaseRef.current !== "dismissing" || presentationRef.current !== "sheet") return;
    setSheetModalKey(key => key + 1);
    handleDismiss();
  }, [handleDismiss, height, width]);

  // The card enters once its anchor is measured, and the modal stays up until the card has left.
  const dialogPresence = usePresence(dialogState === "open" && !measuringAnchor, {
    enterDuration: popoverAnchor ? DURATION.base : DURATION.slow,
    exitDuration: popoverAnchor ? EXIT_DURATION.base : EXIT_DURATION.slow,
    reduceMotion,
  });
  const dialogModalVisible = dialogState === "open" || dialogPresence.mounted;

  // The web modal reports onDismiss after it returns focus; native modals report nothing on Android.
  useEffect(() => {
    if (Platform.OS !== "web" && dialogState === "closing" && !dialogModalVisible) handleDialogDismiss();
  }, [dialogModalVisible, dialogState, handleDialogDismiss]);

  const handleKeyDown = useCallback((event) => {
    if (isTopSheet(sheetId) && event.currentTarget.contains(event.target)) onKeyDown?.(event);
  }, [isTopSheet, onKeyDown, sheetId]);
  const webKeyDown = Platform.OS === 'web' && onKeyDown ? handleKeyDown : undefined;

  const accessibilityEscape = Platform.OS === "ios" && (onClose || onMinimize || onRequestClose)
    ? handleCloseRequest : undefined;
  const snapCount = resolvedSnapPoints.length;
  const grabber = useMemo(() => {
    const indicator = <View style={[styles.handle, { backgroundColor: handleColor }]} />;
    const style = [styles.handleArea, styles.floatingHandleArea];
    if (Platform.OS !== "ios" || snapCount < 2) return <View style={style}>{indicator}</View>;
    const index = Math.min(handleIndex, snapCount - 1);
    const resize = (next) => {
      if (next >= 0 && next < snapCount && isTopSheet(sheetId)) modalRef.current?.snapToIndex(next);
    };
    return (
      <Pressable
        style={style}
        accessibilityRole="adjustable"
        accessibilityLabel={t("common.sheet_size", lang)}
        accessibilityValue={{ text: t("common.sheet_position", lang, { position: index + 1, total: snapCount }) }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "increment") resize(index + 1);
          if (nativeEvent.actionName === "decrement") resize(index - 1);
        }}
        onPress={() => resize((index + 1) % snapCount)}
      >
        {indicator}
      </Pressable>
    );
  }, [handleColor, handleIndex, isTopSheet, lang, sheetId, snapCount]);

  const renderHandle = useCallback((props) => (
    <View ref={headerRef} style={[IOS_SHEET_CORNERS && styles.iosHandleClip, { backgroundColor }]}
      onAccessibilityEscape={accessibilityEscape} onKeyDown={webKeyDown}>
      {headerBackground && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {headerBackground}
        </View>
      )}
      {Platform.OS === "ios" ? grabber : <BottomSheetHandle
        {...props}
        style={styles.handleArea}
        indicatorStyle={[styles.handle, { backgroundColor: handleColor }]}
        accessible={false}
      />}
      {header}
    </View>
  ), [accessibilityEscape, backgroundColor, grabber, handleColor, header, headerBackground, webKeyDown]);

  const renderBackdrop = useCallback(
    (props) => (
      <BottomSheetBackdrop
        {...props}
        accessibilityRole="button"
        accessibilityLabel={closeLabel}
        accessible={closeOnBackdropPress && !onRequestClose}
        appearsOnIndex={0}
        disappearsOnIndex={-1}
        opacity={backdropOpacity}
        pressBehavior={closeOnBackdropPress && !onRequestClose ? "close" : "none"}
        onPress={() => {
          if (closeOnBackdropPress) {
            dismissReasonRef.current = onMinimize ? "minimize" : "close";
            Keyboard.dismiss();
          }
        }}
      >
        {closeOnBackdropPress && onRequestClose && (
          <Pressable style={StyleSheet.absoluteFill} onPress={handleCloseRequest}
            accessible={false} focusable={false} importantForAccessibility="no" />
        )}
      </BottomSheetBackdrop>
    ),
    [backdropOpacity, closeLabel, closeOnBackdropPress, handleCloseRequest, onMinimize, onRequestClose]
  );

  const dialogWidth = Math.min(maxWidth, Math.max(320, width - 32));
  const availableDialogHeight = Math.max(220, height - keyboardHeight);
  const dialogHeight = getDialogHeight(resolvedSnapPoints[openIndex], availableDialogHeight);
  const popoverFrame = popoverAnchor && getPopoverFrame(
    popoverAnchor,
    { width: Math.min(popoverWidth, dialogWidth), height: dialogHeight },
    { width, height: availableDialogHeight },
    popoverPlacement,
    Platform.OS === "ios" ? insets : undefined,
  );
  // On the web a popover shrinks to its content; one that opens upward stays attached to its anchor.
  const popoverStyle = popoverFrame && (Platform.OS === "web" ? {
    left: popoverFrame.left,
    width: popoverFrame.width,
    maxHeight: popoverFrame.height,
    ...(popoverFrame.top < popoverAnchor.y
      ? { bottom: height - popoverFrame.top - popoverFrame.height }
      : { top: popoverFrame.top }),
  } : popoverFrame);
  const maxDynamicContentSize = Math.max(240, height - insets.top - 16);

  const [floatingHeaderHeight, setFloatingHeaderHeight] = useState(SHEET_HANDLE_HEIGHT);
  const headerInset = floatingHeader ? floatingHeaderHeight : 0;
  const sheetSurfaceValue = useMemo(() => ({
    presentation: "sheet",
    keyboardOpen: keyboardHeight > 0,
    keyboardHeight,
    bottomInset: insets.bottom || 0,
    headerInset,
    backgroundColor,
  }), [backgroundColor, headerInset, insets.bottom, keyboardHeight]);

  const dialogSurfaceValue = useMemo(() => ({
    presentation: "dialog",
    keyboardOpen: keyboardHeight > 0,
    keyboardHeight,
    bottomInset: 0,
    backgroundColor,
  }), [backgroundColor, keyboardHeight]);

  const supportsSheetViewport = typeof useBottomSheetInternal === "function";

  const dialogMotionStyle = popoverFrame
    ? getPopoverMotionStyle(dialogPresence.progress, getPopoverMotion(popoverAnchor, popoverFrame), {
      closing: dialogPresence.closing,
      reduceMotion,
    })
    : getDialogMotionStyle(dialogPresence.progress, reduceMotion);

  const dialog = dialogState !== "closed" && (
    <Modal
      transparent
      visible={dialogModalVisible}
      animationType="none"
      onDismiss={Platform.OS === "web" ? handleDialogDismiss : undefined}
      onRequestClose={Platform.OS === "web" || !(onClose || onMinimize || onRequestClose) ? undefined : handleCloseRequest}
      supportedOrientations={Platform.isPad ? ["portrait", "portrait-upside-down", "landscape"] : undefined}
      statusBarTranslucent
      aria-modal={Platform.OS === 'web' ? true : undefined}
      aria-label={accessibilityLabel}
    >
      {/* Android delivers gestures inside a Modal only to a root of its own. */}
      <GestureHandlerRootView style={popoverFrame
        ? styles.popoverRoot
        : keyboardHeight > 0
          ? [styles.dialogRoot, { paddingBottom: keyboardHeight + DIALOG_WINDOW_MARGIN }]
          : styles.dialogRoot}>
        <DialogScrim
          progress={dialogPresence.progress}
          color={popoverFrame ? "transparent" : colors.scrimColor}
          onPress={closeOnBackdropPress ? handleCloseRequest : undefined}
          testID={testID ? `${testID}-backdrop` : undefined}
        />
        {!measuringAnchor && <DialogCard
          as={Animated.View}
          ref={setDialogCard}
          modal
          onAccessibilityEscape={accessibilityEscape}
          surface={!popoverFrame}
          wide={wideDialog && !popoverFrame}
          tabIndex={-1}
          onKeyDown={webKeyDown}
          testID={testID ? `${testID}-dialog` : undefined}
          style={[
            styles.dialogCard,
            popoverFrame ? [popoverSurfaceStyle, popoverStyle] : [
              { height: dialogHeight },
              !wideDialog && { width: dialogWidth },
            ],
            { backgroundColor, borderColor: colors.borderColor },
            dialogMotionStyle,
            sheetStyle,
          ]}
        >
          <BottomSheetSurfaceContext.Provider value={dialogSurfaceValue}>
            <View ref={headerRef} style={{ backgroundColor }}>
              {headerBackground && (
                <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                  {headerBackground}
                </View>
              )}
              <View style={styles.dialogTopInset} />
              {header}
            </View>
            <View ref={contentRef} style={[styles.content, { backgroundColor }, contentStyle]} testID={testID}>
              {children}
            </View>
          </BottomSheetSurfaceContext.Provider>
        </DialogCard>}
      </GestureHandlerRootView>
    </Modal>
  );

  const sheetContent = (
    <View
      role={Platform.OS === 'web' ? 'dialog' : undefined}
      aria-modal={Platform.OS === 'web' ? true : undefined}
      accessibilityLabel={accessibilityLabel}
      accessibilityViewIsModal={Platform.OS === "ios" && floatingHeader}
      onAccessibilityEscape={accessibilityEscape}
      // Without the drag handle above it the content reaches the sheet's top, and an iOS sheet does not clip its corners.
      style={[styles.content, { backgroundColor, paddingTop: headerInset }, floatingHeader && IOS_SHEET_CORNERS, contentStyle]}
      ref={contentRef}
      onKeyDown={webKeyDown}
      testID={testID}
    >
      {floatingHeader && IOS_SHEET_CORNERS && (
        <View pointerEvents="none" style={[styles.floatingHeader, styles.floatingHeaderClip, { height: headerInset + HEADER_FADE_EXTENT }]}>
          <EdgeGradientScrim edge="top" color={backgroundColor} height={headerInset + HEADER_FADE_EXTENT} intensity="header" />
        </View>
      )}
      {/* First in reading and focus order; zIndex keeps it drawn over the content. */}
      {floatingHeader && (
        <FloatingSheetHeader
          ref={headerRef}
          onLayout={(event) => setFloatingHeaderHeight(Math.ceil(event.nativeEvent.layout.height))}
          style={[
            styles.floatingHeader, styles.floatingHeaderControls,
            IOS_SHEET_CORNERS && [styles.floatingHeaderClip, colorScheme === "dark" && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.borderColor }],
          ]}
        >
          {!IOS_SHEET_CORNERS && <BlurSurface pointerEvents="none" style={StyleSheet.absoluteFill} material="header"
            backgroundColor={backgroundColor} overlayColor={backgroundColor} />}
          {grabber}
          {header}
        </FloatingSheetHeader>
      )}
      <BottomSheetSurfaceContext.Provider value={sheetSurfaceValue}>
        {children}
      </BottomSheetSurfaceContext.Provider>
    </View>
  );

  return (
    <>
      {dialog}
      {dialogState === 'closed' && <BottomSheetModal
        key={sheetModalKey}
        ref={attachModal}
        name={sheetId}
        index={modalIndex}
        animatedIndex={animatedIndex}
        snapPoints={resolvedSnapPoints}
        stackBehavior={stackBehavior}
        animateOnMount
        enableDynamicSizing={false}
        enableDismissOnClose
        enablePanDownToClose={enablePanDownToClose && !onRequestClose}
        enableContentPanningGesture={enableContentPanningGesture}
        enableHandlePanningGesture
        enableOverDrag={false}
        keyboardBehavior={keyboardBehavior}
        keyboardBlurBehavior="restore"
        enableBlurKeyboardOnGesture
        // The Android window is edge to edge and never shrinks for the keyboard, so the sheet has to move by itself.
        android_keyboardInputMode="adjustPan"
        maxDynamicContentSize={maxDynamicContentSize}
        topInset={getSheetTopInset(insets.top)}
        animationConfigs={animationConfigs}
        overrideReduceMotion={reduceMotion ? ReduceMotion.Always : ReduceMotion.System}
        backdropComponent={renderBackdrop}
        handleComponent={floatingHeader ? null : renderHandle}
        containerStyle={styles.modalContainer}
        backgroundStyle={[styles.background, { backgroundColor }]}
        style={[
          styles.sheet,
          { backgroundColor },
          IOS_SHEET_CORNERS && colorScheme === "dark" && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.borderColor },
          sheetStyle,
        ]}
        accessibilityLabel={accessibilityLabel}
        accessible={false}
        accessibilityRole={null}
        accessibilityViewIsModal
        onChange={handleSheetChange}
        onDismiss={handleSheetDismiss}
      >
        {supportsSheetViewport ? <SheetViewport>{sheetContent}</SheetViewport> : sheetContent}
      </BottomSheetModal>}
    </>
  );
});

function useUnderSheetHeader(underHeader, { style, contentContainerStyle, scrollIndicatorInsets }) {
  const { headerInset = 0 } = useContext(BottomSheetSurfaceContext);
  if (!underHeader || !headerInset) return null;
  const { paddingTop, paddingVertical, padding } = StyleSheet.flatten(contentContainerStyle) || {};
  return {
    style: [style, { marginTop: -headerInset }],
    contentContainerStyle: [contentContainerStyle, { paddingTop: (paddingTop ?? paddingVertical ?? padding ?? 0) + headerInset }],
    scrollIndicatorInsets: { ...scrollIndicatorInsets, top: headerInset },
  };
}

// On iOS, content scrolled past either end of a sheet fades into the sheet instead of stopping at a hard line.
// A floating header already fades the top. `scrollRef` keeps the focused field in view as the keyboard shortens the sheet.
function useSoftScrollEdges(underHeader, { horizontal, onScroll, onLayout, onContentSizeChange }, scrollRef) {
  const { backgroundColor } = useContext(BottomSheetSurfaceContext);
  const metrics = useRef({ offset: 0, height: 0, content: 0 });
  const [edges, setEdges] = useState({ top: false, bottom: false });
  if (Platform.OS !== "ios" || !backgroundColor || horizontal) return null;
  const update = () => {
    const { offset, height, content } = metrics.current;
    const top = !underHeader && offset > 1;
    const bottom = height > 0 && offset + height < content - 1;
    setEdges(previous => (previous.top === top && previous.bottom === bottom ? previous : { top, bottom }));
  };
  return {
    edges,
    color: backgroundColor,
    scrollProps: {
      scrollEventThrottle: 16,
      onScroll: (event) => {
        metrics.current.offset = event.nativeEvent.contentOffset.y;
        update();
        onScroll?.(event);
      },
      onLayout: (event) => {
        const { height } = event.nativeEvent.layout;
        if (scrollRef && height < metrics.current.height) revealFocusedField(scrollRef.current, metrics.current.offset, height);
        metrics.current.height = height;
        update();
        onLayout?.(event);
      },
      onContentSizeChange: (width, height) => {
        metrics.current.content = height;
        update();
        onContentSizeChange?.(width, height);
      },
    },
  };
}

function SoftScrollFrame({ soft, style, renderScroll }) {
  if (!soft) return renderScroll(style);
  const frame = {};
  const scroll = {};
  Object.entries(StyleSheet.flatten(style) || {}).forEach(([key, value]) => {
    (FRAME_STYLE_KEYS.has(key) ? frame : scroll)[key] = value;
  });
  return (
    <View style={[styles.softScrollFrame, frame]}>
      {renderScroll([scroll, styles.softScroll])}
      {soft.edges.top && <EdgeGradientScrim edge="top" color={soft.color} height={HEADER_FADE_EXTENT} intensity="tail" />}
      {soft.edges.bottom && <EdgeGradientScrim edge="bottom" color={soft.color} height={HEADER_FADE_EXTENT} intensity="tail" />}
    </View>
  );
}

// `underHeader` starts the content below a floating header while letting it scroll beneath the header.
export const SheetScrollView = forwardRef(function SheetScrollView(
  { bounces = false, overScrollMode = "never", nestedScrollEnabled = true, keyboardShouldPersistTaps = "handled", underHeader = false, ...props },
  ref
) {
  const scrollRef = useRef(null);
  const attachScroll = useCallback((node) => {
    scrollRef.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
  }, [ref]);
  const underHeaderProps = useUnderSheetHeader(underHeader, props);
  const soft = useSoftScrollEdges(underHeader, props, scrollRef);
  return (
    <SoftScrollFrame
      soft={soft}
      style={underHeaderProps?.style ?? props.style}
      renderScroll={(style) => (
        <ScrollView
          ref={attachScroll}
          bounces={bounces}
          overScrollMode={overScrollMode}
          nestedScrollEnabled={nestedScrollEnabled}
          keyboardShouldPersistTaps={keyboardShouldPersistTaps}
          directionalLockEnabled
          {...props}
          {...underHeaderProps}
          {...soft?.scrollProps}
          style={style}
        />
      )}
    />
  );
});

export const SheetFlatList = forwardRef(function SheetFlatList(
  { bounces = false, overScrollMode = "never", nestedScrollEnabled = true, keyboardShouldPersistTaps = "handled", underHeader = false, ...props },
  ref
) {
  const underHeaderProps = useUnderSheetHeader(underHeader, props);
  const soft = useSoftScrollEdges(underHeader, props);
  return (
    <SoftScrollFrame
      soft={soft}
      style={underHeaderProps?.style ?? props.style}
      renderScroll={(style) => (
        <FlatList
          ref={ref}
          bounces={bounces}
          overScrollMode={overScrollMode}
          nestedScrollEnabled={nestedScrollEnabled}
          keyboardShouldPersistTaps={keyboardShouldPersistTaps}
          {...props}
          {...underHeaderProps}
          {...soft?.scrollProps}
          style={style}
        />
      )}
    />
  );
});

const styles = StyleSheet.create({
  // A scroll view grows and shrinks in its parent by default; the frame takes that over.
  softScrollFrame: {
    flexGrow: 1,
    flexShrink: 1,
  },
  softScroll: {
    flexGrow: 1,
    flexShrink: 1,
  },
  modalContainer: {
    zIndex: BOTTOM_SHEET_LAYER,
    ...Platform.select({
      web: {
        overscrollBehavior: "contain",
      },
      default: {
        elevation: BOTTOM_SHEET_LAYER,
      },
    }),
  },
  sheet: {
    overflow: Platform.OS === "ios" ? "visible" : "hidden",
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    ...IOS_SHEET_CORNERS,
    ...(Platform.OS === "web"
      ? { borderBottomLeftRadius: 24, borderBottomRightRadius: 24 }
      : null),
    ...Platform.select({
      web: { boxShadow: "0 -18px 60px rgba(0,0,0,0.22)" },
      default: {
        elevation: 24,
        shadowColor: "#000",
        shadowOffset: { width: 0, height: -10 },
        shadowOpacity: 0.2,
        shadowRadius: 28,
      },
    }),
  },
  background: {
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    ...IOS_SHEET_CORNERS,
    ...(Platform.OS === "web" ? { borderBottomLeftRadius: 24, borderBottomRightRadius: 24 } : null),
  },
  iosHandleClip: {
    overflow: "hidden",
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    borderCurve: "continuous",
  },
  handleArea: {
    height: SHEET_HANDLE_HEIGHT,
    paddingVertical: 0,
    justifyContent: "center",
  },
  floatingHandleArea: { alignItems: "center" },
  floatingHeader: { position: "absolute", top: 0, left: 0, right: 0, zIndex: 1 },
  floatingHeaderControls: { zIndex: 2 },
  floatingHeaderClip: { overflow: "hidden", ...IOS_SHEET_CORNERS },
  dialogRoot: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: DIALOG_WINDOW_MARGIN,
  },
  popoverRoot: {
    flex: 1,
  },
  dialogCard: Platform.select({ web: { outlineStyle: "none" }, default: null }),
  dialogTopInset: {
    height: DIALOG_TOP_INSET,
  },
  handle: {
    width: 40,
    height: 5,
    borderRadius: 3,
  },
  content: {
    flex: 1,
    overflow: "hidden",
    ...Platform.select({
      web: {
        overscrollBehavior: "contain",
      },
      default: null,
    }),
  },
  viewport: {
    flex: 1,
    minHeight: 0,
  },
});

export default BottomSheet;
