import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing, runOnJS, scrollTo, useAnimatedRef, useAnimatedScrollHandler, useAnimatedStyle, useFrameCallback,
  useSharedValue, withSpring, withTiming,
} from "react-native-reanimated";
import { ArrowsLeftRight, Prohibit } from "phosphor-react-native";

import useCoarsePointer from "../../../hooks/useCoarsePointer";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";
import { triggerHaptic } from "../../../utils/haptics";
import { CURVES, DURATION, motionDuration } from "../../../config/motion";
import { RADIUS, SHADOW } from "../../../config/uiTokens";
import {
  GROW_EDGE, GROW_INTERVAL, findWeekGridCell, getAutoScrollStep, getWeekGridCardRect, getWeekGridGeometry,
} from "../weekGridLayout";

// Touch lifts a card after a hold, so a swipe still scrolls the week; a mouse lifts it once it moves a little.
const LONG_PRESS = 300;
const MOUSE_DRAG_DISTANCE = 6;
const LIFT_SCALE = 1.04;
// The lifted card leans a little, so it reads as picked up rather than selected, and further into a fast move.
const LIFT_TILT = -2;
const MAX_TILT = 8;
const TILT_PER_PIXEL = 0.35;
const TILT_FOLLOW = 0.3;
// Over a cell that takes it the card is drawn into the cell and only leans this little towards the pointer.
const MAGNET = 0.85;
// Stiff, light springs settle in under 0.2 s with a slight rebound, so the card snaps rather than drifts.
const SNAP_SPRING = { damping: 22, stiffness: 520, mass: 0.5 };
const GLIDE_SPRING = { damping: 24, stiffness: 600, mass: 0.45 };
const SHOW_SPRING = { damping: 18, stiffness: 520, mass: 0.4 };
// Once the week has settled after opening up, the card takes a cell only after the pointer moves this far, so a
// card held still while the cells moved under it is not dropped into whatever cell ended up there.
const AIM_DISTANCE = 12;
// A class it would trade with steps a little towards the dragged card's place.
const PARTNER_NUDGE = 0.12;
const LANDING_GRACE = 120;
const IDLE = 0;
const DRAGGING = 1;
const LANDING = 2;
const NO_CELL = -1;
const CELL_CODE = 1000;
// The pointer counts as below the week within this distance of its end, where only the bottom padding is.
const GRID_BOTTOM_SLACK = 16;
const LIFT_SHADOW = Platform.OS === "web" ? { boxShadow: SHADOW.popover.web } : SHADOW.popover.native;

const DragContext = createContext(null);

const createLiftedLessonStore = () => {
  let activeKey = null;
  const listeners = new Map();
  return {
    isLifted: (key) => activeKey === key,
    subscribe(key, listener) {
      const subscriptions = listeners.get(key) ?? new Set();
      listeners.set(key, subscriptions);
      subscriptions.add(listener);
      return () => {
        subscriptions.delete(listener);
        if (subscriptions.size === 0) listeners.delete(key);
      };
    },
    setKey(key) {
      if (activeKey === key) return;
      const previousKey = activeKey;
      activeKey = key;
      listeners.get(previousKey)?.forEach((listener) => listener());
      listeners.get(key)?.forEach((listener) => listener());
    },
  };
};

const takesCard = (status) => status === "available" || status === "swap";
// "blocked" and "outside" (a slot past the end of the day) refuse the card.
const refusesCard = (status) => status === "blocked" || status === "outside";

// The scrolling week grid with the layer a dragged class moves on. The card and the target outline move by
// transform on the UI thread; React renders only when the drag starts, changes cell or ends.
// `getTarget(source, rowIndex, column)` says whether a cell takes the class ("available"), cannot ("blocked")
// or is where it already is ("source"), or holds one class that would trade places with it ("swap", the class
// comes from `getSwapPartner(rowIndex, column)`), or lies past the end of the day ("outside"); `getTargetHint(target)`
// may explain a target with `{ title, message }`, shown right above it; `onDrop(source, rowIndex, column)` moves it there, and
// `onDragChange(active, source)` reports when a drag starts and ends. While `settling` the week is still changing
// shape: no cell is a target then, and afterwards only once the pointer has moved.
export function LessonDragArea({
  rowHeights, dayCount, themeColors, settling = false, getTarget, getTargetHint, getSwapPartner, onDrop, onDragChange, onHoverRow, onReachEnd,
  renderCard, renderGhost,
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
  const tilt = useSharedValue(0);
  const lastCardX = useSharedValue(0);
  // How far the card is drawn into the cell it would land in (0 free, 1 in it), and that cell.
  const snap = useSharedValue(0);
  const snapX = useSharedValue(0);
  const snapY = useSharedValue(0);
  const snapWidth = useSharedValue(0);
  const snapHeight = useSharedValue(0);
  // The outline of the cell under the pointer glides from cell to cell.
  const targetX = useSharedValue(0);
  const targetY = useSharedValue(0);
  const targetWidth = useSharedValue(0);
  const targetHeight = useSharedValue(0);
  const targetShown = useSharedValue(0);
  // 1 while the week reshapes; then the pointer position the card waits to leave before it aims again.
  const reshaping = useSharedValue(0);
  const aimFrom = useSharedValue(null);
  const hover = useSharedValue(NO_CELL);
  const [drag, setDrag] = useState(null);
  const [target, setTarget] = useState(null);
  const [liftedLessonStore] = useState(createLiftedLessonStore);
  const areaRef = useRef(null);
  const dragRef = useRef(null);
  const targetRef = useRef(null);
  const callbacks = useRef(null);
  callbacks.current = { getTarget, getSwapPartner, onDrop, onDragChange, onHoverRow, onReachEnd };

  const liftedKey = drag?.key ?? null;
  // Update the source cell in the same paint as the drag overlay.
  useLayoutEffect(() => { liftedLessonStore.setKey(liftedKey); }, [liftedKey, liftedLessonStore]);

  useEffect(() => { geometry.value = layout; }, [geometry, layout]);
  // Before the next frame, so a frame between the reshaped week and this value cannot pick a cell.
  useLayoutEffect(() => {
    reshaping.value = settling ? 1 : 0;
    aimFrom.value = settling || phase.value !== DRAGGING ? null : {
      x: startPointer.value.x + translation.value.x,
      y: startPointer.value.y + translation.value.y,
    };
  }, [aimFrom, phase, reshaping, settling, startPointer, translation]);

  const getPlaceRect = useCallback((place) => {
    const { rowIndex, column, index, count } = place.value;
    return getWeekGridCardRect(geometry.value, rowIndex, column, index, count);
  }, [geometry]);

  const scrollHandler = useAnimatedScrollHandler((event) => { scrollY.value = event.contentOffset.y; });

  const hoverCell = useCallback((code) => {
    const current = dragRef.current;
    if (!current) return;
    const next = code === NO_CELL ? null : { rowIndex: Math.floor(code / CELL_CODE), column: code % CELL_CODE };
    const previous = targetRef.current;
    const rect = next && getWeekGridCardRect(geometry.value, next.rowIndex, next.column);
    if (next) {
      next.status = callbacks.current.getTarget(current.source, next.rowIndex, next.column);
      if (next.status === "swap") {
        next.partner = callbacks.current.getSwapPartner(next.rowIndex, next.column);
        partnerX.value = rect.x;
        partnerY.value = rect.y;
        if (!reduceMotion) {
          const home = getPlaceRect(current.place);
          partnerX.value = withSpring(rect.x + (home.x - rect.x) * PARTNER_NUDGE, SNAP_SPRING);
          partnerY.value = withSpring(rect.y + (home.y - rect.y) * PARTNER_NUDGE, SNAP_SPRING);
        }
      }
    }
    const shown = (item) => !!item && item.status !== "source";
    if (shown(next)) {
      // From one cell to the next the outline glides; a first outline appears where it is.
      const glide = shown(previous) && !reduceMotion;
      const place = (value, to) => { value.value = glide ? withSpring(to, GLIDE_SPRING) : to; };
      place(targetX, rect.x);
      place(targetY, rect.y);
      place(targetWidth, rect.width);
      place(targetHeight, rect.height);
      if (!glide) {
        targetShown.value = reduceMotion ? 1 : 0;
        if (!reduceMotion) targetShown.value = withSpring(1, SHOW_SPRING);
      }
    }
    const sticks = takesCard(next?.status);
    if (sticks) {
      const slide = snap.value > 0.01 && !reduceMotion;
      const place = (value, to) => { value.value = slide ? withSpring(to, GLIDE_SPRING) : to; };
      place(snapX, rect.x);
      place(snapY, rect.y);
      place(snapWidth, rect.width);
      place(snapHeight, rect.height);
      if (coarse && !takesCard(previous?.status)) triggerHaptic("selection");
    }
    snap.value = reduceMotion ? (sticks ? 1 : 0) : withSpring(sticks ? 1 : 0, SNAP_SPRING);
    targetRef.current = next;
    setTarget(next);
    callbacks.current.onHoverRow?.(next ? next.rowIndex : null);
  }, [coarse, geometry, getPlaceRect, partnerX, partnerY, reduceMotion, snap, snapHeight, snapWidth, snapX, snapY, targetHeight,
    targetShown, targetWidth, targetX, targetY]);

  const track = useCallback(() => {
    "worklet";
    const x = startPointer.value.x + translation.value.x;
    const y = startPointer.value.y + translation.value.y + scrollY.value - startScroll.value;
    cardX.value = x - grab.value.x;
    cardY.value = y - grab.value.y;
    // Below the last row the pointer still points at it, so a card pulled past the week keeps a target there.
    const { rowTops, rowHeights: heights } = geometry.value;
    const last = rowTops.length - 1;
    const bottom = last >= 0 ? rowTops[last] + heights[last] : 0;
    const cell = findWeekGridCell(geometry.value, x, last >= 0 && y >= bottom ? bottom - 1 : y);
    let aiming = reshaping.value === 0;
    const from = aimFrom.value;
    if (aiming && from) {
      const pointerX = startPointer.value.x + translation.value.x;
      const pointerY = startPointer.value.y + translation.value.y;
      if (Math.hypot(pointerX - from.x, pointerY - from.y) < AIM_DISTANCE) aiming = false;
      else aimFrom.value = null;
    }
    const code = cell && aiming ? cell.rowIndex * CELL_CODE + cell.column : NO_CELL;
    if (code === hover.value) return;
    hover.value = code;
    runOnJS(hoverCell)(code);
  }, [aimFrom, cardX, cardY, geometry, grab, hover, hoverCell, reshaping, scrollY, startPointer, startScroll, translation]);

  const reachEnd = useCallback(() => callbacks.current.onReachEnd?.(), []);
  const lastGrowth = useSharedValue(-Infinity);

  // Near the top or bottom edge the week scrolls under the card, which stays under the pointer. At the bottom,
  // or below the week, it also grows by a row at a time; the target is then found again among the new rows.
  const autoScroll = useFrameCallback((frame) => {
    "worklet";
    if (phase.value !== DRAGGING) return;
    const pointerY = startPointer.value.y + translation.value.y - startScroll.value;
    const step = getAutoScrollStep(pointerY, viewportHeight.value);
    const maxScroll = Math.max(0, geometry.value.contentHeight - viewportHeight.value);
    const next = Math.max(0, Math.min(maxScroll, scrollY.value + step));
    if (step && next !== scrollY.value) {
      scrollTo(scrollRef, 0, next, false);
      scrollY.value = next;
    }
    // The card leans into its horizontal speed and straightens as it slows.
    const shift = cardX.value - lastCardX.value;
    lastCardX.value = cardX.value;
    const aim = reduceMotion ? 0 : Math.max(-MAX_TILT, Math.min(MAX_TILT, shift * TILT_PER_PIXEL));
    tilt.value += (aim - tilt.value) * TILT_FOLLOW;
    const now = frame?.timestamp ?? 0;
    const atBottom = pointerY >= viewportHeight.value - GROW_EDGE
      || pointerY + scrollY.value >= geometry.value.contentHeight - GRID_BOTTOM_SLACK;
    if (atBottom && now - lastGrowth.value >= GROW_INTERVAL) {
      lastGrowth.value = now;
      runOnJS(reachEnd)();
    }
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
    tilt.value = 0;
    snap.value = 0;
    targetShown.value = 0;
    lastGrowth.value = -Infinity;
    autoScroll.setActive(false);
    setDrag(null);
    setTarget(null);
    callbacks.current.onDragChange?.(false, current?.source);
    if (current && takesCard(landed?.status)) callbacks.current.onDrop(current.source, landed.rowIndex, landed.column);
  }, [autoScroll, hover, lastGrowth, lift, owner, phase, snap, targetShown, tilt]);

  // A drop on a free cell lands there; any other release, Escape included, returns the card to its place.
  const land = useCallback((accepted) => {
    const current = dragRef.current;
    if (!current || phase.value === LANDING) return;
    if (!accepted || !takesCard(targetRef.current?.status)) targetRef.current = null;
    const destination = targetRef.current
      ? getWeekGridCardRect(geometry.value, targetRef.current.rowIndex, targetRef.current.column)
      // A card that goes back returns to where its cell is now, as the week may have gained rows above it.
      : getPlaceRect(current.place);
    phase.value = LANDING;
    autoScroll.setActive(false);
    const duration = motionDuration(targetRef.current ? DURATION.base : DURATION.fast, reduceMotion);
    const id = ++landingSeq.current;
    landing.current = { id, timer: duration ? setTimeout(() => finish(id), duration + LANDING_GRACE) : null };
    if (!duration) {
      finish(id);
      return;
    }
    // A card that lands settles into its cell; one that goes back simply returns.
    const config = { duration, easing: Easing.bezier(...(targetRef.current ? CURVES.settle : CURVES.standard)) };
    lift.value = withTiming(0, config);
    tilt.value = withTiming(0, config);
    if (!targetRef.current) snap.value = withTiming(0, config);
    cardX.value = withTiming(destination.x, config);
    // The class it trades with moves to the dragged one's place as the dragged one takes its own.
    if (targetRef.current?.status === "swap") {
      const home = getPlaceRect(current.place);
      partnerX.value = withTiming(home.x, config);
      partnerY.value = withTiming(home.y, config);
    }
    cardY.value = withTiming(destination.y, config, (finished) => {
      if (finished) runOnJS(finish)(id);
    });
  }, [autoScroll, cardX, cardY, finish, geometry, getPlaceRect, lift, partnerX, partnerY, phase, reduceMotion, snap, tilt]);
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

  const begin = useCallback((key, source, rect, place) => {
    // A lift that arrives after its drag was already called off lifts nothing.
    if (phase.value !== DRAGGING || owner.value !== key) return;
    dragRef.current = { key, source, rect, place };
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
    let pointerUpTimer = null;
    const handlePointerUp = () => {
      if (pointerUpTimer) clearTimeout(pointerUpTimer);
      pointerUpTimer = setTimeout(() => {
        pointerUpTimer = null;
        settle(false);
      }, 0);
    };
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
      if (pointerUpTimer) clearTimeout(pointerUpTimer);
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
    style.cursor = refusesCard(target?.status) ? "not-allowed" : "grabbing";
    return () => { style.cursor = previous; };
  }, [drag, target?.status]);

  // onLift is a JS closure (it holds the class and its date), which a worklet may only call through runOnJS.
  // `place` holds the card's current { rowIndex, column, index, count }: the grid gains and loses rows and days
  // around a drag, and a gesture rebuilt for a new place mid-drag would be cancelled.
  const createGesture = useCallback((key, place, onLift) => {
    const pan = Gesture.Pan()
      .onStart((event) => {
        if (phase.value !== IDLE) return;
        const { rowIndex, column, index, count } = place.value;
        const rect = getWeekGridCardRect(geometry.value, rowIndex, column, index, count);
        phase.value = DRAGGING;
        owner.value = key;
        grab.value = { x: event.x, y: event.y };
        startPointer.value = { x: rect.x + event.x, y: rect.y + event.y };
        startScroll.value = scrollY.value;
        translation.value = { x: 0, y: 0 };
        cardX.value = rect.x;
        cardY.value = rect.y;
        lastCardX.value = rect.x;
        tilt.value = 0;
        snap.value = 0;
        hover.value = rowIndex * CELL_CODE + column;
        lift.value = reduceMotion ? 1 : withSpring(1, SHOW_SPRING);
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
  }, [cardX, cardY, coarse, geometry, grab, hover, lastCardX, lift, owner, phase, reduceMotion, release, scrollY,
    snap, startPointer, startScroll, tilt, track, translation]);

  const context = useMemo(() => ({ begin, createGesture, liftedLessonStore, themeColors }),
    [begin, createGesture, liftedLessonStore, themeColors]);

  const baseWidth = drag?.rect.width ?? 0;
  const baseHeight = drag?.rect.height ?? 0;
  // Drawn into a cell the card takes the cell's size, lies flat and turns nearly solid: it shows where it lands.
  const cardStyle = useAnimatedStyle(() => {
    const pull = snap.value * MAGNET;
    const free = 1 - snap.value;
    return {
      width: baseWidth + (snapWidth.value - baseWidth) * snap.value,
      height: baseHeight + (snapHeight.value - baseHeight) * snap.value,
      opacity: 0.5 + 0.42 * snap.value,
      transform: [
        { translateX: cardX.value + (snapX.value - cardX.value) * pull },
        { translateY: cardY.value + (snapY.value - cardY.value) * pull - scrollY.value },
        { scale: 1 + (LIFT_SCALE - 1) * lift.value * free },
        { rotate: `${reduceMotion ? 0 : (LIFT_TILT * lift.value + tilt.value) * free}deg` },
      ],
    };
  });
  const targetRect = target && target.status !== "source"
    ? getWeekGridCardRect(layout, target.rowIndex, target.column)
    : null;

  const partnerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: partnerX.value }, { translateY: partnerY.value - scrollY.value }],
  }));
  const hint = drag && target ? getTargetHint?.(target) : null;
  const targetStyle = useAnimatedStyle(() => ({
    width: targetWidth.value,
    height: targetHeight.value,
    opacity: targetShown.value,
    transform: [
      { translateX: targetX.value },
      { translateY: targetY.value - scrollY.value },
      { scale: 0.94 + 0.06 * targetShown.value },
    ],
  }));
  const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateY: targetY.value - scrollY.value }] }));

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
                style={[styles.target, !refusesCard(target.status)
                  ? { borderColor: themeColors.accentColor, backgroundColor: themeColors.accentSubtle }
                  : [styles.blockedTarget, { borderColor: themeColors.dangerColor, backgroundColor: themeColors.dangerSoft }],
                targetStyle]}
              />
            )}
            <Animated.View
              testID="lesson-drag-card"
              style={[styles.lifted, LIFT_SHADOW, cardStyle]}
            >
              {renderCard(drag.source)}
            </Animated.View>
            {!!targetRect && (
              // Above the lifted card, which would otherwise cover the outline, the icon and the time it would take.
              <Animated.View
                testID="lesson-drop-target-mark"
                style={[styles.target, {
                  borderColor: refusesCard(target.status) ? themeColors.dangerColor : themeColors.accentColor,
                }, refusesCard(target.status) && styles.blockedTarget, targetStyle]}
              >
                {target.status === "available" ? renderGhost(drag.source, target.rowIndex, target.column, { timeOnly: true })
                  : target.status === "swap" ? (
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
            {!!hint && !!targetRect && (
              // Anchored to the top of the refused row and drawn above it, where the eye already is.
              <Animated.View style={[styles.hintAnchor, rowStyle]}>
                <View testID="lesson-drop-hint" accessibilityRole="alert" accessibilityLiveRegion="assertive"
                  style={[styles.hint, LIFT_SHADOW, { backgroundColor: themeColors.dangerFill || themeColors.dangerColor }]}>
                  <Prohibit size={24} color={themeColors.onDanger || "#FFFFFF"} weight="bold" />
                  <View style={styles.hintBody}>
                    <Text style={[styles.hintTitle, { color: themeColors.onDanger || "#FFFFFF" }]}>{hint.title}</Text>
                    <Text style={[styles.hintMessage, { color: themeColors.onDanger || "#FFFFFF" }]}>{hint.message}</Text>
                  </View>
                </View>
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
  const { begin, createGesture, liftedLessonStore, themeColors } = useContext(DragContext);
  const subscribe = useCallback((listener) => liftedLessonStore.subscribe(dragKey, listener), [dragKey, liftedLessonStore]);
  const getLifted = useCallback(() => liftedLessonStore.isLifted(dragKey), [dragKey, liftedLessonStore]);
  const lifted = useSyncExternalStore(subscribe, getLifted, getLifted);
  const place = useSharedValue({ rowIndex, column, index, count });
  useEffect(() => { place.value = { rowIndex, column, index, count }; }, [column, count, index, place, rowIndex]);
  const gesture = useMemo(() => {
    const onLift = (rect) => begin(dragKey, { date, lesson }, rect, place);
    return createGesture(dragKey, place, onLift);
  }, [begin, createGesture, date, dragKey, lesson, place]);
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
  target: {
    position: "absolute", top: 0, left: 0, borderRadius: RADIUS.card, borderWidth: 2,
    alignItems: "center", justifyContent: "center", overflow: "hidden",
  },
  blockedTarget: { borderStyle: "dashed" },
  hintAnchor: { position: "absolute", top: 0, left: 12, right: 12, height: 0 },
  hint: {
    position: "absolute", left: 0, right: 0, bottom: 8,
    flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderRadius: RADIUS.card,
  },
  hintBody: { flex: 1, gap: 2 },
  hintTitle: { fontSize: 16, lineHeight: 22, fontWeight: "800" },
  hintMessage: { fontSize: 14, lineHeight: 20, fontWeight: "500" },
  swapBadge: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
});
