import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing, runOnJS, scrollTo, useAnimatedRef, useAnimatedScrollHandler, useAnimatedStyle, useFrameCallback,
  useSharedValue, withTiming,
} from "react-native-reanimated";
import { ArrowsLeftRight, Prohibit } from "phosphor-react-native";

import useCoarsePointer from "../../../hooks/useCoarsePointer";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";
import { triggerHaptic } from "../../../utils/haptics";
import { CURVES, DURATION, motionDuration } from "../../../config/motion";
import { RADIUS, SHADOW } from "../../../config/uiTokens";
import { findWeekGridCell, getAutoScrollStep, getWeekGridCardRect, getWeekGridGeometry } from "../weekGridLayout";

// Touch lifts a card after a hold, so a swipe still scrolls the week; a mouse lifts it once it moves a little.
const LONG_PRESS = 300;
const MOUSE_DRAG_DISTANCE = 6;
const LIFT_SCALE = 1.03;
const LANDING_GRACE = 120;
const IDLE = 0;
const DRAGGING = 1;
const LANDING = 2;
const NO_CELL = -1;
const CELL_CODE = 1000;
const LIFT_SHADOW = Platform.OS === "web" ? { boxShadow: SHADOW.popover.web } : SHADOW.popover.native;

const DragContext = createContext(null);

const takesCard = (status) => status === "available" || status === "swap";

// The scrolling week grid with the layer a dragged class moves on. The card and the target outline move by
// transform on the UI thread; React renders only when the drag starts, changes cell or ends.
// `getTarget(source, rowIndex, column)` says whether a cell takes the class ("available"), cannot ("blocked")
// or is where it already is ("source"), or holds one class that would trade places with it ("swap", the class
// comes from `getSwapPartner(rowIndex, column)`); `onDrop(source, rowIndex, column)` moves it there, and
// `onDragChange(active, source)` reports when a drag starts and ends.
export function LessonDragArea({
  rowHeights, dayCount, themeColors, getTarget, getSwapPartner, onDrop, onDragChange, onHoverRow, renderCard, renderGhost,
  scrollProps, children,
}) {
  const coarse = useCoarsePointer();
  const reduceMotion = useReducedMotionPreference();
  const scrollRef = useAnimatedRef();
  const [width, setWidth] = useState(0);
  // The heights arrive as a new array on every render; their values decide when the cells move.
  const heightsKey = rowHeights.join(",");
  const layout = useMemo(() => getWeekGridGeometry(width, heightsKey ? heightsKey.split(",").map(Number) : [], dayCount),
    [dayCount, heightsKey, width]);
  const geometry = useSharedValue(layout);
  const viewportHeight = useSharedValue(0);
  const scrollY = useSharedValue(0);
  const phase = useSharedValue(IDLE);
  const owner = useSharedValue("");
  const grab = useSharedValue({ x: 0, y: 0 });
  const startPointer = useSharedValue({ x: 0, y: 0 });
  const startScroll = useSharedValue(0);
  const translation = useSharedValue({ x: 0, y: 0 });
  const cardX = useSharedValue(0);
  const cardY = useSharedValue(0);
  const partnerX = useSharedValue(0);
  const partnerY = useSharedValue(0);
  const lift = useSharedValue(0);
  const hover = useSharedValue(NO_CELL);
  const [drag, setDrag] = useState(null);
  const [target, setTarget] = useState(null);
  const areaRef = useRef(null);
  const dragRef = useRef(null);
  const targetRef = useRef(null);
  const callbacks = useRef(null);
  callbacks.current = { getTarget, getSwapPartner, onDrop, onDragChange, onHoverRow };

  useEffect(() => { geometry.value = layout; }, [geometry, layout]);

  const scrollHandler = useAnimatedScrollHandler((event) => { scrollY.value = event.contentOffset.y; });

  const hoverCell = useCallback((code) => {
    const current = dragRef.current;
    if (!current) return;
    const next = code === NO_CELL ? null : { rowIndex: Math.floor(code / CELL_CODE), column: code % CELL_CODE };
    if (next) {
      next.status = callbacks.current.getTarget(current.source, next.rowIndex, next.column);
      if (next.status === "swap") {
        next.partner = callbacks.current.getSwapPartner(next.rowIndex, next.column);
        const rect = getWeekGridCardRect(geometry.value, next.rowIndex, next.column);
        partnerX.value = rect.x;
        partnerY.value = rect.y;
      }
    }
    targetRef.current = next;
    setTarget(next);
    callbacks.current.onHoverRow?.(next ? next.rowIndex : null);
  }, [geometry, partnerX, partnerY]);

  const track = useCallback(() => {
    "worklet";
    const x = startPointer.value.x + translation.value.x;
    const y = startPointer.value.y + translation.value.y + scrollY.value - startScroll.value;
    cardX.value = x - grab.value.x;
    cardY.value = y - grab.value.y;
    const cell = findWeekGridCell(geometry.value, x, y);
    const code = cell ? cell.rowIndex * CELL_CODE + cell.column : NO_CELL;
    if (code === hover.value) return;
    hover.value = code;
    runOnJS(hoverCell)(code);
  }, [cardX, cardY, geometry, grab, hover, hoverCell, scrollY, startPointer, startScroll, translation]);

  // Near the top or bottom edge the week scrolls under the card, which stays under the pointer.
  const autoScroll = useFrameCallback(() => {
    "worklet";
    if (phase.value !== DRAGGING) return;
    const pointerY = startPointer.value.y + translation.value.y - startScroll.value;
    const step = getAutoScrollStep(pointerY, viewportHeight.value);
    if (!step) return;
    const maxScroll = Math.max(0, geometry.value.contentHeight - viewportHeight.value);
    const next = Math.max(0, Math.min(maxScroll, scrollY.value + step));
    if (next === scrollY.value) return;
    scrollTo(scrollRef, 0, next, false);
    scrollY.value = next;
    track();
  }, false);

  // A landing ends once: when its animation reports back or, if it never does (an interrupted animation or a
  // throttled frame loop), when its time is up.
  const landingSeq = useRef(0);
  const landing = useRef({ id: 0, timer: null });
  const finish = useCallback((id) => {
    if (!id || id !== landing.current.id) return;
    clearTimeout(landing.current.timer);
    landing.current = { id: 0, timer: null };
    const current = dragRef.current;
    const landed = targetRef.current;
    dragRef.current = null;
    targetRef.current = null;
    phase.value = IDLE;
    owner.value = "";
    hover.value = NO_CELL;
    lift.value = 0;
    autoScroll.setActive(false);
    setDrag(null);
    setTarget(null);
    callbacks.current.onDragChange?.(false, current?.source);
    if (current && takesCard(landed?.status)) callbacks.current.onDrop(current.source, landed.rowIndex, landed.column);
  }, [autoScroll, hover, lift, owner, phase]);

  // A drop on a free cell lands there; any other release, Escape included, returns the card to its place.
  const land = useCallback((accepted) => {
    const current = dragRef.current;
    if (!current || phase.value === LANDING) return;
    if (!accepted || !takesCard(targetRef.current?.status)) targetRef.current = null;
    const destination = targetRef.current
      ? getWeekGridCardRect(geometry.value, targetRef.current.rowIndex, targetRef.current.column)
      : current.rect;
    phase.value = LANDING;
    autoScroll.setActive(false);
    const duration = motionDuration(targetRef.current ? DURATION.slow : DURATION.base, reduceMotion);
    const id = ++landingSeq.current;
    landing.current = { id, timer: duration ? setTimeout(() => finish(id), duration + LANDING_GRACE) : null };
    if (!duration) {
      finish(id);
      return;
    }
    const config = { duration, easing: Easing.bezier(...CURVES.standard) };
    lift.value = withTiming(0, config);
    cardX.value = withTiming(destination.x, config);
    // The class it trades with moves to the dragged one's place as the dragged one takes its own.
    if (targetRef.current?.status === "swap") {
      partnerX.value = withTiming(current.rect.x, config);
      partnerY.value = withTiming(current.rect.y, config);
    }
    cardY.value = withTiming(destination.y, config, (finished) => {
      if (finished) runOnJS(finish)(id);
    });
  }, [autoScroll, cardX, cardY, finish, geometry, lift, partnerX, partnerY, phase, reduceMotion]);
  useEffect(() => () => clearTimeout(landing.current.timer), []);

  // The lift and the release both reach JS through runOnJS, and a quick flick can release before React has the
  // lift; such a release waits for it. The cell under the last pointer position decides where the card goes.
  const pendingRelease = useRef(null);
  const release = useCallback((code) => {
    if (!dragRef.current) {
      pendingRelease.current = code;
      return;
    }
    hoverCell(code);
    land(true);
  }, [hoverCell, land]);

  const begin = useCallback((key, source, rect) => {
    // A lift that arrives after its drag was already called off lifts nothing.
    if (phase.value !== DRAGGING || owner.value !== key) return;
    dragRef.current = { key, source, rect };
    targetRef.current = null;
    setDrag(dragRef.current);
    setTarget(null);
    autoScroll.setActive(true);
    callbacks.current.onDragChange?.(true, source);
    if (coarse) triggerHaptic("longPress");
    const released = pendingRelease.current;
    pendingRelease.current = null;
    if (released !== null) release(released);
    else hoverCell(hover.value);
  }, [autoScroll, coarse, hover, hoverCell, owner, phase, release]);

  // If a gesture never reports its end, the next release of a pointer anywhere ends the drag. Focus moving out of
  // the grid (a dialog opening), a hidden page or a lost window call it off, so a card cannot stay lifted.
  useEffect(() => {
    if (Platform.OS !== "web") return undefined;
    const settle = (cancel) => {
      if (phase.value !== DRAGGING) return;
      if (dragRef.current) {
        if (cancel) land(false);
        else release(hover.value);
        return;
      }
      pendingRelease.current = null;
      phase.value = IDLE;
      owner.value = "";
      hover.value = NO_CELL;
      lift.value = 0;
    };
    // The gesture's own end comes from the same pointerup; this check runs after it.
    const handlePointerUp = () => setTimeout(() => settle(false), 0);
    const handleCancel = () => settle(true);
    const handleFocus = (event) => {
      if (!areaRef.current?.contains?.(event.target)) settle(true);
    };
    const handleVisibility = () => {
      if (document.hidden) settle(true);
    };
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handleCancel);
    window.addEventListener("blur", handleCancel);
    window.addEventListener("focusin", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handleCancel);
      window.removeEventListener("blur", handleCancel);
      window.removeEventListener("focusin", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [hover, land, lift, owner, phase, release]);

  // Escape is taken only while a card is lifted: it puts the card back, or ends a landing that is under way at once.
  useEffect(() => {
    if (!drag || Platform.OS !== "web") return undefined;
    const handleKeyDown = (event) => {
      if (event.key !== "Escape" || !dragRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      if (phase.value === LANDING) finish(landing.current.id);
      else land(false);
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [drag, finish, land, phase]);

  useEffect(() => {
    if (!drag || Platform.OS !== "web") return undefined;
    const { style } = document.body;
    const previous = style.cursor;
    style.cursor = target?.status === "blocked" ? "not-allowed" : "grabbing";
    return () => { style.cursor = previous; };
  }, [drag, target?.status]);

  // onLift is a JS closure (it holds the class and its date), which a worklet may only call through runOnJS.
  const createGesture = useCallback((key, rowIndex, column, index, count, onLift) => {
    const pan = Gesture.Pan()
      .onStart((event) => {
        if (phase.value !== IDLE) return;
        const rect = getWeekGridCardRect(geometry.value, rowIndex, column, index, count);
        phase.value = DRAGGING;
        owner.value = key;
        grab.value = { x: event.x, y: event.y };
        startPointer.value = { x: rect.x + event.x, y: rect.y + event.y };
        startScroll.value = scrollY.value;
        translation.value = { x: 0, y: 0 };
        cardX.value = rect.x;
        cardY.value = rect.y;
        hover.value = rowIndex * CELL_CODE + column;
        lift.value = reduceMotion ? 1 : withTiming(1, { duration: DURATION.fast, easing: Easing.bezier(...CURVES.enter) });
        runOnJS(onLift)(rect);
      })
      .onUpdate((event) => {
        if (owner.value !== key || phase.value !== DRAGGING) return;
        translation.value = { x: event.translationX, y: event.translationY };
        track();
      })
      .onFinalize((event) => {
        if (owner.value !== key || phase.value !== DRAGGING) return;
        // A flick can activate and end within one frame, without any update in between.
        if (event.translationX !== undefined) translation.value = { x: event.translationX, y: event.translationY };
        track();
        runOnJS(release)(hover.value);
      });
    return coarse ? pan.activateAfterLongPress(LONG_PRESS) : pan.minDistance(MOUSE_DRAG_DISTANCE);
  }, [cardX, cardY, coarse, geometry, grab, hover, lift, owner, phase, reduceMotion, release, scrollY,
    startPointer, startScroll, track, translation]);

  const context = useMemo(() => ({ begin, createGesture, draggingKey: drag?.key ?? null, themeColors }),
    [begin, createGesture, drag?.key, themeColors]);

  const cardStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: cardX.value },
      { translateY: cardY.value - scrollY.value },
      { scale: 1 + (LIFT_SCALE - 1) * lift.value },
    ],
  }));
  const targetRect = target && target.status !== "source"
    ? getWeekGridCardRect(layout, target.rowIndex, target.column)
    : null;
  const targetTop = targetRect?.y ?? 0;
  const partnerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: partnerX.value }, { translateY: partnerY.value - scrollY.value }],
  }));
  const targetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: targetTop - scrollY.value }] }), [targetTop]);

  return (
    <DragContext.Provider value={context}>
      <View ref={areaRef} style={styles.area}>
        <Animated.ScrollView
          {...scrollProps}
          ref={scrollRef}
          onScroll={scrollHandler}
          scrollEventThrottle={16}
          onLayout={(event) => {
            setWidth(event.nativeEvent.layout.width);
            viewportHeight.value = event.nativeEvent.layout.height;
            scrollProps.onLayout?.(event);
          }}
        >
          {children}
        </Animated.ScrollView>
        {!!drag && (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {target?.status === "swap" && !!target.partner && (
              <Animated.View
                testID="lesson-swap-partner"
                style={[styles.lifted, { width: targetRect.width, height: targetRect.height }, partnerStyle]}
              >
                {renderCard(target.partner)}
              </Animated.View>
            )}
            {!!targetRect && (
              <Animated.View
                testID="lesson-drop-target"
                style={[styles.target, {
                  left: targetRect.x, width: targetRect.width, height: targetRect.height,
                }, target.status !== "blocked"
                  ? { borderColor: themeColors.accentColor, backgroundColor: themeColors.accentSubtle }
                  : [styles.blockedTarget, { borderColor: themeColors.dangerColor, backgroundColor: themeColors.dangerSoft }],
                targetStyle]}
              >
                {target.status === "available" && renderGhost(drag.source, target.rowIndex, target.column)}
              </Animated.View>
            )}
            <Animated.View
              testID="lesson-drag-card"
              style={[styles.lifted, styles.liftedCard, LIFT_SHADOW, { width: drag.rect.width, height: drag.rect.height }, cardStyle]}
            >
              {renderCard(drag.source)}
            </Animated.View>
            {!!targetRect && target.status !== "available" && (
              // Above the lifted card, which would otherwise cover the outline and the icon.
              <Animated.View
                testID="lesson-drop-target-mark"
                style={[styles.target, {
                  left: targetRect.x, width: targetRect.width, height: targetRect.height,
                  borderColor: target.status === "blocked" ? themeColors.dangerColor : themeColors.accentColor,
                }, target.status === "blocked" && styles.blockedTarget, targetStyle]}
              >
                {target.status === "swap" ? (
                  <View style={[styles.swapBadge, { backgroundColor: themeColors.accentColor }]}>
                    <ArrowsLeftRight size={20} color={themeColors.textOnAccent} weight="bold" />
                  </View>
                ) : (
                  <View style={[styles.swapBadge, { backgroundColor: themeColors.dangerColor }]}>
                    <Prohibit size={22} color={themeColors.textOnAccent} weight="bold" />
                  </View>
                )}
              </Animated.View>
            )}
          </View>
        )}
      </View>
    </DragContext.Provider>
  );
}

// A class card that lifts out of its cell; the cell keeps a faint outline while the card is away.
// The card itself stays mounted, only hidden: the browser keeps the dragging pointer on the element it was
// pressed on, and removing that element would stop every later move and the release from arriving.
export function DraggableLesson({ dragKey, date, lesson, rowIndex, column, index, count, style, onContextMenu, children }) {
  const { begin, createGesture, draggingKey, themeColors } = useContext(DragContext);
  const gesture = useMemo(() => {
    const onLift = (rect) => begin(dragKey, { date, lesson }, rect);
    return createGesture(dragKey, rowIndex, column, index, count, onLift);
  }, [begin, column, count, createGesture, date, dragKey, index, lesson, rowIndex]);
  const lifted = draggingKey === dragKey;
  return (
    <GestureDetector gesture={gesture} touchAction="pan-y">
      <View collapsable={false} style={[style, styles.handle]} onContextMenu={onContextMenu}>
        <View style={[styles.card, lifted && styles.away]}>{children}</View>
        {lifted && <View pointerEvents="none" style={[styles.placeholder, { borderColor: themeColors.borderColor }]} />}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  area: { flex: 1 },
  handle: Platform.OS === "web" ? { cursor: "grab", userSelect: "none" } : {},
  card: { flex: 1, minHeight: 0 },
  away: { opacity: 0 },
  placeholder: {
    position: "absolute", top: 0, right: 0, bottom: 0, left: 0,
    borderRadius: RADIUS.card, borderWidth: 1.5, borderStyle: "dashed",
  },
  lifted: { position: "absolute", left: 0, top: 0, borderRadius: RADIUS.card },
  // Half see-through, so the cell under it and its outline stay readable.
  liftedCard: { opacity: 0.5 },
  target: {
    position: "absolute", top: 0, borderRadius: RADIUS.card, borderWidth: 2,
    alignItems: "center", justifyContent: "center", overflow: "hidden",
  },
  blockedTarget: { borderStyle: "dashed" },
  swapBadge: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
});
