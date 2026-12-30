import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing, runOnJS, scrollTo, useAnimatedRef, useAnimatedScrollHandler, useAnimatedStyle, useFrameCallback,
  useSharedValue, withSpring, withTiming,
} from "react-native-reanimated";
import { ArrowsLeftRight, Plus, Prohibit } from "phosphor-react-native";

import useCoarsePointer from "../../../hooks/useCoarsePointer";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";
import { triggerHaptic } from "../../../utils/haptics";
import { CURVES, DURATION, motionDuration } from "../../../config/motion";
import { RADIUS, SHADOW } from "../../../config/uiTokens";
import { getDurationMinutes, parseTimeToMinutes } from "../../../utils/scheduleTime";
import { getAxisTop } from "../../../utils/timeLayout";
import {
  DAY_HEADER_HEIGHT, GROW_EDGE, GROW_INTERVAL, MIN_ROW_HEIGHT, findWeekGridCard, findWeekGridCell, getAutoScrollStep,
  getWeekGridCardRect, getWeekGridGeometry, snapWeekGridEdge, snapWeekGridStart,
} from "../weekGridLayout";

// Touch lifts a card after a hold, so a swipe still scrolls the week; a mouse lifts it once it moves a little.
const LONG_PRESS = 300;
const MOUSE_DRAG_DISTANCE = 6;
const HINT_GAP = 8;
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
const FREE_OPACITY = 0.5;
const HELD_OPACITY = 0.92;
const LANDING_GRACE = 120;
const IDLE = 0;
const DRAGGING = 1;
const LANDING = 2;
const STRETCHING = 3;
const NO_CELL = -1;
const CELL_CODE = 1000;
// A class at a time of its own aims at a minute of a day instead of a cell.
const TIME_CODE = 1000000;
const DAY_CODE = 2000;
// Over another class the aim also says which one, and which part of it.
const CARD_CODE = 10000000;
const ZONES = ["before", "over", "after"];
// A class brought in from outside the week has no card of its own to be named after.
const INCOMING_KEY = "incoming";
const NO_CARDS = [];
// An edge of a card is grabbed within this distance of it.
const EDGE_GRIP = 7;
const EDGE_DRAG_DISTANCE = 2;
// The pointer counts as below the week within this distance of its end, where only the bottom padding is.
const GRID_BOTTOM_SLACK = 16;
const LIFT_SHADOW = Platform.OS === "web" ? { boxShadow: SHADOW.popover.web } : SHADOW.popover.native;

// Names the views the page styles reach on the web (see WebThemeStyles).
const GRID_CARD = { planitGridCard: true };
const GRID_GRIP = { planitGridGrip: true };

const DragContext = createContext(null);

const createLiftedLessonStore = () => {
  let liftedKeys = [];
  const listeners = new Map();
  return {
    isLifted: (key) => liftedKeys.includes(key),
    subscribe(key, listener) {
      const subscriptions = listeners.get(key) ?? new Set();
      listeners.set(key, subscriptions);
      subscriptions.add(listener);
      return () => {
        subscriptions.delete(listener);
        if (subscriptions.size === 0) listeners.delete(key);
      };
    },
    setKeys(keys) {
      const changed = [...liftedKeys.filter((key) => !keys.includes(key)), ...keys.filter((key) => !liftedKeys.includes(key))];
      liftedKeys = keys;
      changed.forEach((key) => listeners.get(key)?.forEach((listener) => listener()));
    },
  };
};

const takesCard = (status) => status === "available" || status === "beside" || status === "swap";

const readTarget = (code) => {
  if (code === NO_CELL) return null;
  const part = Math.floor(code / CARD_CODE);
  const place = code % CARD_CODE;
  const target = place < TIME_CODE
    ? { rowIndex: Math.floor(place / CELL_CODE), column: place % CELL_CODE }
    : { rowIndex: null, column: Math.floor((place - TIME_CODE) / DAY_CODE), start: (place - TIME_CODE) % DAY_CODE };
  if (part) target.over = { index: Math.floor(part / ZONES.length) - 1, zone: ZONES[part % ZONES.length] };
  return target;
};
const refusesCard = (status) => status === "blocked" || status === "full" || status === "outside";

const getTargetRect = (target, geometry) => {
  const rowIndex = target?.place?.rowIndex ?? target?.rowIndex;
  return rowIndex == null ? null : getWeekGridCardRect(geometry, rowIndex, target.column, target.place);
};

// The scrolling week grid with the layer a dragged class moves on. The card and the target outline move by
// transform on the UI thread; React renders only when the drag starts, changes cell or ends.
// `getTarget(source, rowIndex, column, start, over)` says whether a cell takes the class ("available"), takes it
// next to another one ("beside"), cannot ("blocked" or "full") or is where it already is ("source"), or holds a class that
// would trade places with it ("swap"), or lies past the end of the day ("outside"). A class at a time of its own
// keeps its length and aims at a time instead of a cell: it comes with no row and its `start` in minutes.
// Over another class (one of the column's `cards`) `over` is that class's index and the part pointed at: "before"
// and "after" its sides, "over" its middle.
// `getTargetPlace` says where in the column a target stands when it is not the whole cell, `getSwapPartner` gives
// the class to trade with, its place, the one it would take and the class as it would be there (`traded`);
// `getTargetHint(target)` may explain a target with `{ title, message }`, shown right above it. `onDrop` moves the
// class there, `onStretchPreview(time)` follows the dragged edge until release or cancellation (null),
// `onStretch(source, start, end)` gives the class its new times, and
// `onDragChange(active, source)` reports when a drag starts and ends.
// `renderTime` shows the time of a target. While `settling` the week is still changing shape: no cell is a target
// then, and afterwards only once the pointer has moved.
// On the web, where `copies`, Ctrl, ⌘ or Alt held during a drag leaves the class in place: its source then has
// `copy`. `incoming` is such a source for a class the browser drags in from outside the week. A mouse drawn over
// the free cells of a day marks a stretch: `getSweep(column, from, to)` gives its times or null, `onSweep` takes
// the marked rows.
export function LessonDragArea({
  layout: weekLayout, cards, dayCount, themeColors, settling = false, getTarget, getTargetPlace, getTargetHint, getSwapPartner,
  onDrop, onStretch, onStretchPreview, onDragChange, onHoverRow, onReachEnd, copies = false, incoming = null, getSweep, onSweep,
  renderCard, renderTime,
  scrollProps, children,
}) {
  const coarse = useCoarsePointer();
  const reduceMotion = useReducedMotionPreference();
  const scrollRef = useAnimatedRef();
  const [width, setWidth] = useState(0);
  const layout = useMemo(() => {
    const { rowHeights, rowGaps, axis, axisTop, edges, slotEdges } = weekLayout;
    const cells = getWeekGridGeometry(width, rowHeights, dayCount, rowGaps, weekLayout.tail);
    return { ...cells, axis, axisTop, edges, slotEdges, cards: cards || NO_CARDS };
  }, [cards, dayCount, weekLayout, width]);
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
  const copying = useSharedValue(false);
  const partnerX = useSharedValue(0);
  const partnerY = useSharedValue(0);
  const lift = useSharedValue(0);
  const tilt = useSharedValue(0);
  const lastCardX = useSharedValue(0);
  // The length of a lifted class at a time of its own, 0 for one that goes from slot to slot.
  const freeLength = useSharedValue(0);
  // While an edge is dragged: which one, the time of the other, and the edges' places in the content.
  const preciseFrom = useSharedValue(null);
  const stretch = useSharedValue({ side: "end", fixed: 0, initial: 0, minute: null, grabbed: 0 });
  const stretchTop = useSharedValue(0);
  const stretchBottom = useSharedValue(0);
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
  const hintHeight = useSharedValue(0);
  const targetShown = useSharedValue(0);
  // 1 while the week reshapes; then the pointer position the card waits to leave before it aims again.
  const reshaping = useSharedValue(0);
  const aimFrom = useSharedValue(null);
  const hover = useSharedValue(NO_CELL);
  const [drag, setDrag] = useState(null);
  const [target, setTarget] = useState(null);
  const [sweep, setSweep] = useState(null);
  const [liftedLessonStore] = useState(createLiftedLessonStore);
  const areaRef = useRef(null);
  const dragRef = useRef(null);
  // The browser sends a click after a captured pointerup, even after a long drag or Escape.
  const edgeMoved = useRef(false);
  const targetRef = useRef(null);
  const callbacks = useRef(null);
  callbacks.current = {
    getTarget, getTargetPlace, getSwapPartner, onDrop, onStretch, onStretchPreview, onDragChange, onHoverRow, onReachEnd, getSweep, onSweep,
  };

  const liftedKey = drag && !drag.source.copy ? drag.key : null;
  const partnerKey = target?.partner ? layout.cards[target.column].find((card) => card.index === target.over.index)?.key : null;
  const stretching = !!drag?.side;
  // Update the cells of the dragged class and of the one it trades with in the same paint as the drag overlay.
  useLayoutEffect(() => {
    liftedLessonStore.setKeys([liftedKey, partnerKey].filter(Boolean));
  }, [liftedKey, liftedLessonStore, partnerKey]);

  useEffect(() => { geometry.value = layout; }, [geometry, layout]);
  // Before the next frame, so a frame between the reshaped week and this value cannot pick a cell.
  useLayoutEffect(() => {
    reshaping.value = settling ? 1 : 0;
    aimFrom.value = settling || phase.value !== DRAGGING ? null : {
      x: startPointer.value.x + translation.value.x,
      y: startPointer.value.y + translation.value.y,
    };
  }, [aimFrom, phase, reshaping, settling, startPointer, translation]);

  const getPlaceRect = useCallback((spot) => {
    const { rowIndex, column, place } = spot.value;
    return getWeekGridCardRect(geometry.value, rowIndex, column, place);
  }, [geometry]);

  const scrollHandler = useAnimatedScrollHandler((event) => { scrollY.value = event.contentOffset.y; });

  const hoverCell = useCallback((code) => {
    const current = dragRef.current;
    if (!current) return;
    const next = readTarget(code);
    const previous = targetRef.current;
    if (next) {
      next.status = callbacks.current.getTarget(current.source, next.rowIndex, next.column, next.start, next.over);
      next.place = callbacks.current.getTargetPlace?.(current.source, next.rowIndex, next.column, next.start, next.status, next.over);
    }
    const rect = getTargetRect(next, geometry.value);
    if (next?.status === "swap") {
      // The other class goes to the place it would get, so the trade is seen before it is made.
      next.partner = { ...callbacks.current.getSwapPartner(current.source, next.column, next.over), column: current.place.value.column };
      const from = getTargetRect({ column: next.column, place: next.partner.place }, geometry.value);
      const to = getTargetRect({ column: next.partner.column, place: next.partner.destination }, geometry.value);
      partnerX.value = reduceMotion ? to.x : from.x;
      partnerY.value = reduceMotion ? to.y : from.y;
      if (!reduceMotion) {
        partnerX.value = withSpring(to.x, GLIDE_SPRING);
        partnerY.value = withSpring(to.y, GLIDE_SPRING);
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
  }, [coarse, geometry, partnerX, partnerY, reduceMotion, snap, snapHeight, snapWidth, snapX, snapY, targetHeight,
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
    let code = cell && aiming ? cell.rowIndex * CELL_CODE + cell.column : NO_CELL;
    const { axis, axisTop, edges, cards: columnCards } = geometry.value;
    const spotted = code === NO_CELL ? null : findWeekGridCard(geometry.value, columnCards[cell.column] || NO_CARDS, cell.column, x, y);
    // Its own card is no obstacle, unless a copy is dragged off it.
    const over = spotted && (copying.value || spotted.card.key !== owner.value) ? spotted : null;
    if (code !== NO_CELL && freeLength.value && y >= axisTop) {
      // Beside another class it starts when that one does.
      const start = over ? over.card.start : snapWeekGridStart(axis, edges, cardY.value - axisTop, freeLength.value);
      code = TIME_CODE + cell.column * DAY_CODE + start;
    }
    if (over) code += ((over.card.index + 1) * ZONES.length + ZONES.indexOf(over.zone)) * CARD_CODE;
    if (code === hover.value) return;
    hover.value = code;
    runOnJS(hoverCell)(code);
  }, [aimFrom, cardX, cardY, copying, freeLength, geometry, grab, hover, hoverCell, owner, reshaping, scrollY, startPointer,
    startScroll, translation]);

  const stretchTo = useCallback((minute) => {
    const current = dragRef.current;
    if (!current?.side) return;
    const time = current.side === "start" ? { start: minute, end: current.fixed } : { start: current.fixed, end: minute };
    setDrag({ ...current, time });
    callbacks.current.onStretchPreview?.(time);
  }, []);
  const trackEdge = useCallback((altKey) => {
    "worklet";
    const { axis, axisTop } = geometry.value;
    const { side, fixed, minute, grabbed, initial } = stretch.value;
    const delta = translation.value.y + scrollY.value - startScroll.value;
    const y = grabbed + delta;
    if (altKey != null && altKey !== (preciseFrom.value != null)) preciseFrom.value = altKey ? y : null;
    const snapped = snapWeekGridEdge(geometry.value, y, fixed, side, preciseFrom.value);
    // A class already near a slot must not jump back to it when dragged away.
    const next = delta === 0 ? initial : delta < 0 ? Math.min(initial, snapped) : Math.max(initial, snapped);
    if (next === minute) return;
    stretch.value = { ...stretch.value, minute: next };
    (side === "start" ? stretchTop : stretchBottom).value = axisTop + getAxisTop(axis, next, side);
    runOnJS(stretchTo)(next);
  }, [geometry, preciseFrom, scrollY, startScroll, stretch, stretchBottom, stretchTo, stretchTop, translation]);

  const reachEnd = useCallback(() => callbacks.current.onReachEnd?.(), []);
  const lastGrowth = useSharedValue(-Infinity);

  // Near the top or bottom edge the week scrolls under the card, which stays under the pointer. At the bottom,
  // or below the week, it also grows by a row at a time; the target is then found again among the new rows.
  const autoScroll = useFrameCallback((frame) => {
    "worklet";
    if (phase.value !== DRAGGING && phase.value !== STRETCHING) return;
    const pointerY = startPointer.value.y + translation.value.y - startScroll.value;
    const step = getAutoScrollStep(pointerY, viewportHeight.value);
    const maxScroll = Math.max(0, geometry.value.contentHeight - viewportHeight.value);
    const next = Math.max(0, Math.min(maxScroll, scrollY.value + step));
    if (step && next !== scrollY.value) {
      scrollTo(scrollRef, 0, next, false);
      scrollY.value = next;
    }
    if (phase.value === STRETCHING) {
      trackEdge();
      return;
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
    copying.value = false;
    targetShown.value = 0;
    lastGrowth.value = -Infinity;
    autoScroll.setActive(false);
    setDrag(null);
    setTarget(null);
    callbacks.current.onDragChange?.(false, current?.source);
    if (current && takesCard(landed?.status)) {
      callbacks.current.onDrop(current.source, landed.rowIndex, landed.column, landed.start, landed.over);
    }
  }, [autoScroll, copying, hover, lastGrowth, lift, owner, phase, snap, targetShown, tilt]);

  // A drop on a free cell lands there; any other release, Escape included, returns the card to its place.
  const land = useCallback((accepted) => {
    const current = dragRef.current;
    if (!current || phase.value === LANDING) return;
    if (!accepted || !takesCard(targetRef.current?.status)) targetRef.current = null;
    phase.value = LANDING;
    autoScroll.setActive(false);
    // A class from outside the week has no place to go back to.
    const duration = targetRef.current || current.place
      ? motionDuration(targetRef.current ? DURATION.base : DURATION.fast, reduceMotion) : 0;
    const id = ++landingSeq.current;
    landing.current = { id, timer: duration ? setTimeout(() => finish(id), duration + LANDING_GRACE) : null };
    if (!duration) {
      finish(id);
      return;
    }
    const destination = targetRef.current
      ? getTargetRect(targetRef.current, geometry.value)
      // A card that goes back returns to where its cell is now, as the week may have gained rows above it.
      : getPlaceRect(current.place);
    // A card that lands settles into its cell; one that goes back simply returns.
    const config = { duration, easing: Easing.bezier(...(targetRef.current ? CURVES.settle : CURVES.standard)) };
    lift.value = withTiming(0, config);
    tilt.value = withTiming(0, config);
    if (!targetRef.current) snap.value = withTiming(0, config);
    cardX.value = withTiming(destination.x, config);
    cardY.value = withTiming(destination.y, config, (finished) => {
      if (finished) runOnJS(finish)(id);
    });
  }, [autoScroll, cardX, cardY, finish, geometry, getPlaceRect, lift, phase, reduceMotion, snap, tilt]);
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

  const setCopying = useCallback((copy) => {
    const current = dragRef.current;
    if (!copies || !current?.place || phase.value !== DRAGGING || !!current.source.copy === copy) return;
    const { date, lesson } = current.source;
    dragRef.current = { ...current, source: { date, lesson, ...(copy && { copy }) } };
    copying.value = copy;
    setDrag(dragRef.current);
    // What is under the pointer now means something else, so it is looked up again.
    hover.value = NO_CELL;
    track();
  }, [copies, copying, hover, phase, track]);

  // Capture the mouse at the press. A fast first move can leave the thin grip before a pan activates.
  const beginStretch = useCallback((event, key, source, spot, side) => {
    if (event.button !== 0 || event.pointerType === "touch" || phase.value !== IDLE) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    edgeMoved.current = false;
    const { start, end } = spot.value;
    const rect = getPlaceRect(spot);
    const initial = side === "start" ? start : end;
    const fixed = side === "start" ? end : start;
    // A card may stop a few pixels short of the next one. Measure from its actual time.
    const { axis, axisTop } = geometry.value;
    const grabbed = axisTop + getAxisTop(axis, initial, side);
    phase.value = STRETCHING;
    owner.value = key;
    startPointer.value = { x: rect.x, y: grabbed };
    startScroll.value = scrollY.value;
    preciseFrom.value = event.altKey ? grabbed : null;
    stretch.value = { side, fixed, initial, minute: null, grabbed };
    stretchTop.value = rect.y;
    stretchBottom.value = rect.y + rect.height;
    dragRef.current = { key, source, rect, side, fixed, pointerId: event.pointerId, pressY: event.clientY };
  }, [geometry, getPlaceRect, owner, phase, preciseFrom, scrollY, startPointer, startScroll, stretch, stretchBottom, stretchTop]);

  const moveStretch = useCallback((event) => {
    const current = dragRef.current;
    if (!current?.side || current.pointerId !== event.pointerId) return;
    const delta = event.clientY - current.pressY;
    if (!edgeMoved.current) {
      if (Math.abs(delta) < (event.altKey ? 1 : EDGE_DRAG_DISTANCE)) return;
      edgeMoved.current = true;
      autoScroll.setActive(true);
    }
    translation.value = { x: 0, y: delta };
    trackEdge(event.altKey);
  }, [autoScroll, trackEdge, translation]);

  // A dragged edge changes the class only when it is let go; Escape and a lost pointer leave the class as it was.
  const endStretch = useCallback((accepted) => {
    const current = dragRef.current;
    const { side, fixed, minute, initial } = stretch.value;
    dragRef.current = null;
    phase.value = IDLE;
    owner.value = "";
    if (!edgeMoved.current) return;
    autoScroll.setActive(false);
    setDrag(null);
    callbacks.current.onStretchPreview?.(null);
    if (!accepted || minute === initial) return;
    callbacks.current.onStretch?.(current.source, side === "start" ? minute : fixed, side === "start" ? fixed : minute);
  }, [autoScroll, owner, phase, stretch]);

  // If a gesture never reports its end, the next release of a pointer anywhere ends the drag. Focus moving out of
  // the grid (a dialog opening), a hidden page or a lost window call it off, so a card cannot stay lifted.
  useEffect(() => {
    if (Platform.OS !== "web") return undefined;
    const settle = (cancel, pointerId) => {
      if (phase.value === STRETCHING) {
        if (pointerId == null || pointerId === dragRef.current?.pointerId) endStretch(!cancel);
        return;
      }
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
    const handlePointerUp = (event) => {
      if (phase.value !== DRAGGING && phase.value !== STRETCHING) return;
      if (pointerUpTimer) clearTimeout(pointerUpTimer);
      pointerUpTimer = setTimeout(() => {
        pointerUpTimer = null;
        settle(false, event?.pointerId);
      }, 0);
    };
    const handleCancel = (event) => settle(true, event?.pointerId);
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
  }, [endStretch, hover, land, lift, owner, phase, release]);

  // Escape is taken only while a card is lifted: it puts the card back, or ends a landing that is under way at once.
  const dragging = !!drag;
  useEffect(() => {
    if (!dragging || Platform.OS !== "web") return undefined;
    const handleModifiers = (event) => {
      if (phase.value !== STRETCHING) {
        setCopying(!!(event.ctrlKey || event.metaKey || event.altKey));
      } else if (event.type !== "pointermove") {
        trackEdge(event.altKey);
      }
    };
    const handleKeyDown = (event) => {
      if (!dragRef.current) return;
      if (event.key !== "Escape") {
        // Alt on its own would move the focus to the browser's menu.
        if (event.key === "Alt") event.preventDefault();
        handleModifiers(event);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (phase.value === LANDING) finish(landing.current.id);
      else if (phase.value === STRETCHING) endStretch(false);
      else land(false);
    };
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("keyup", handleModifiers);
    window.addEventListener("pointermove", handleModifiers);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("keyup", handleModifiers);
      window.removeEventListener("pointermove", handleModifiers);
    };
  }, [dragging, endStretch, finish, land, phase, setCopying, trackEdge]);

  // A class from outside the week comes with the browser's own drag, which draws it until a cell takes it.
  useEffect(() => {
    const node = areaRef.current;
    if (Platform.OS !== "web" || !incoming || !node) return undefined;
    const isCarried = () => owner.value === INCOMING_KEY && phase.value === DRAGGING;
    const carry = (event) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      const { left, top } = node.getBoundingClientRect();
      const point = { x: event.clientX - left, y: event.clientY - top };
      if (phase.value === IDLE) {
        const rect = { ...point, width: geometry.value.dayWidth, height: MIN_ROW_HEIGHT };
        phase.value = DRAGGING;
        owner.value = INCOMING_KEY;
        grab.value = { x: rect.width / 2, y: rect.height / 2 };
        startPointer.value = { x: point.x, y: point.y + scrollY.value };
        startScroll.value = scrollY.value;
        lastCardX.value = point.x - rect.width / 2;
        tilt.value = 0;
        snap.value = 0;
        freeLength.value = 0;
        hover.value = NO_CELL;
        lift.value = 0;
        begin(INCOMING_KEY, incoming, rect, null);
      }
      if (!isCarried()) return;
      translation.value = { x: point.x - startPointer.value.x, y: point.y + startScroll.value - startPointer.value.y };
      track();
    };
    const putAway = () => {
      if (isCarried()) land(false);
    };
    const handleLeave = (event) => {
      if (!node.contains(event.relatedTarget)) putAway();
    };
    const handleDrop = (event) => {
      carry(event);
      if (isCarried()) release(hover.value);
    };
    node.addEventListener("dragover", carry);
    node.addEventListener("dragleave", handleLeave);
    node.addEventListener("drop", handleDrop);
    return () => {
      putAway();
      node.removeEventListener("dragover", carry);
      node.removeEventListener("dragleave", handleLeave);
      node.removeEventListener("drop", handleDrop);
    };
  }, [begin, freeLength, geometry, grab, hover, incoming, land, lastCardX, lift, owner, phase, release, scrollY, snap,
    startPointer, startScroll, tilt, track, translation]);

  // The stretch shows once the pointer reaches a second slot; until then the press is a click on its cell.
  const sweeps = Platform.OS === "web" && !coarse && !!onSweep;
  useEffect(() => {
    const node = areaRef.current;
    if (!sweeps || !node?.addEventListener) return undefined;
    let pressed = null;
    let previousSelect = "";
    const getCell = (event) => {
      const { left, top } = node.getBoundingClientRect();
      const y = event.clientY - top;
      return y < DAY_HEADER_HEIGHT ? null : findWeekGridCell(geometry.value, event.clientX - left, y + scrollY.value);
    };
    const end = () => {
      if (pressed?.to != null) document.body.style.userSelect = previousSelect;
      pressed = null;
      setSweep(null);
    };
    const handleDown = (event) => {
      pressed = null;
      if (event.button !== 0 || event.pointerType !== "mouse" || phase.value !== IDLE || reshaping.value) return;
      const cell = event.target.closest?.("[data-planit-grid-card]") ? null : getCell(event);
      if (cell && callbacks.current.getSweep(cell.column, cell.rowIndex, cell.rowIndex)) pressed = { column: cell.column, from: cell.rowIndex, to: null };
    };
    const handleMove = (event) => {
      if (!pressed) return;
      if (event.buttons !== 1) {
        end();
        return;
      }
      const to = getCell(event)?.rowIndex;
      if (to == null || to === (pressed.to ?? pressed.from)) return;
      const time = callbacks.current.getSweep(pressed.column, pressed.from, to);
      if (!time) return;
      if (pressed.to === null) {
        previousSelect = document.body.style.userSelect;
        document.body.style.userSelect = "none";
      }
      pressed = { ...pressed, to };
      setSweep({ ...pressed, time });
    };
    const handleUp = () => {
      const marked = pressed;
      end();
      if (marked?.to != null) callbacks.current.onSweep(marked.column, marked.from, marked.to);
    };
    const handleKeyDown = (event) => {
      if (event.key !== "Escape" || pressed?.to == null) return;
      event.preventDefault();
      event.stopPropagation();
      end();
    };
    node.addEventListener("pointerdown", handleDown);
    node.addEventListener("pointermove", handleMove);
    node.addEventListener("pointerup", handleUp);
    node.addEventListener("pointerleave", end);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      end();
      node.removeEventListener("pointerdown", handleDown);
      node.removeEventListener("pointermove", handleMove);
      node.removeEventListener("pointerup", handleUp);
      node.removeEventListener("pointerleave", end);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [geometry, phase, reshaping, scrollY, sweeps]);

  const copyDragged = !!drag?.source.copy && drag.key !== INCOMING_KEY;
  useEffect(() => {
    if (!dragging || Platform.OS !== "web") return undefined;
    const { style } = document.body;
    const previous = style.cursor;
    style.cursor = stretching ? "ns-resize" : refusesCard(target?.status) ? "not-allowed" : copyDragged ? "copy" : "grabbing";
    return () => { style.cursor = previous; };
  }, [copyDragged, dragging, stretching, target?.status]);

  // onLift is a JS closure (it holds the class and its date), which a worklet may only call through runOnJS.
  // `spot` holds the card's current { rowIndex, column, place } and its times: the grid gains and loses rows and days
  // around a drag, and a gesture rebuilt for a new place mid-drag would be cancelled.
  const createGesture = useCallback((key, spot, onLift) => {
    const pan = Gesture.Pan()
      .onStart((event) => {
        if (phase.value !== IDLE) return;
        const { rowIndex, column, place, start, length } = spot.value;
        const rect = getWeekGridCardRect(geometry.value, rowIndex, column, place);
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
        freeLength.value = length;
        hover.value = length ? TIME_CODE + column * DAY_CODE + start : rowIndex * CELL_CODE + column;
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
  }, [cardX, cardY, coarse, freeLength, geometry, grab, hover, lastCardX, lift, owner, phase, reduceMotion, release, scrollY,
    snap, startPointer, startScroll, tilt, track, translation]);

  // Only a mouse grabs an edge: a finger would catch it instead of the card or the scroll.
  const stretches = Platform.OS === "web" && !coarse && !!onStretch;
  const edge = useMemo(() => stretches && ({
    begin: beginStretch,
    move: moveStretch,
    release(event) {
      if (dragRef.current?.pointerId !== event.pointerId) return;
      moveStretch(event);
      endStretch(true);
    },
    cancel(event) {
      if (dragRef.current?.pointerId === event.pointerId) endStretch(false);
    },
    click(event, onPress) {
      if (!edgeMoved.current) onPress?.(event);
    },
  }), [beginStretch, endStretch, moveStretch, stretches]);
  const context = useMemo(() => ({ begin, createGesture, edge, liftedLessonStore, themeColors }),
    [begin, createGesture, edge, liftedLessonStore, themeColors]);

  const baseWidth = drag?.rect.width ?? 0;
  const baseHeight = drag?.rect.height ?? 0;
  const freeOpacity = drag?.key === INCOMING_KEY ? 0 : FREE_OPACITY;
  // Drawn into a cell the card takes the cell's size, lies flat and turns nearly solid: it shows where it lands.
  const cardStyle = useAnimatedStyle(() => {
    const pull = snap.value * MAGNET;
    const free = 1 - snap.value;
    return {
      width: baseWidth + (snapWidth.value - baseWidth) * snap.value,
      height: baseHeight + (snapHeight.value - baseHeight) * snap.value,
      opacity: freeOpacity + (HELD_OPACITY - freeOpacity) * snap.value,
      transform: [
        { translateX: cardX.value + (snapX.value - cardX.value) * pull },
        { translateY: cardY.value + (snapY.value - cardY.value) * pull - scrollY.value },
        { scale: 1 + (LIFT_SCALE - 1) * lift.value * free },
        { rotate: `${reduceMotion ? 0 : (LIFT_TILT * lift.value + tilt.value) * free}deg` },
      ],
    };
  });
  const targetRect = target && target.status !== "source" ? getTargetRect(target, layout) : null;
  const partnerRect = target?.partner ? getTargetRect({ column: target.partner.column, place: target.partner.destination }, layout) : null;
  const sweepRect = sweep && (() => {
    const first = getWeekGridCardRect(layout, Math.min(sweep.from, sweep.to), sweep.column);
    const last = getWeekGridCardRect(layout, Math.max(sweep.from, sweep.to), sweep.column);
    return { ...first, height: last.y + last.height - first.y };
  })();
  const sweepStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -scrollY.value }] }));
  const stretchLeft = stretching ? drag.rect.x : 0;
  const stretchWidth = stretching ? drag.rect.width : 0;
  const stretchStyle = useAnimatedStyle(() => ({
    width: stretchWidth,
    height: stretchBottom.value - stretchTop.value,
    transform: [{ translateX: stretchLeft }, { translateY: stretchTop.value - scrollY.value }],
  }));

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
  const rowStyle = useAnimatedStyle(() => {
    const top = targetY.value - scrollY.value;
    const below = top + targetHeight.value + hintHeight.value + 2 * HINT_GAP;
    const anchor = top >= hintHeight.value + HINT_GAP ? top : Math.min(viewportHeight.value, below);
    return { transform: [{ translateY: anchor }] };
  });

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
        {stretching && (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Animated.View testID="lesson-stretch-card" style={[styles.lifted, LIFT_SHADOW, stretchStyle]}>
              {renderCard(drag.source, { stretching: true })}
              <View style={[styles.stretchOutline, { borderColor: themeColors.accentColor }]}>
                {renderTime(drag.source, drag.time)}
              </View>
            </Animated.View>
          </View>
        )}
        {!!sweepRect && (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Animated.View testID="lesson-sweep" style={[styles.target, {
              left: sweepRect.x, top: sweepRect.y, width: sweepRect.width, height: sweepRect.height,
              borderColor: themeColors.accentColor, backgroundColor: themeColors.accentSubtle,
            }, sweepStyle]}>
              {renderTime(null, sweep.time)}
            </Animated.View>
          </View>
        )}
        {!!drag && !stretching && (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {!!partnerRect && (
              <Animated.View
                testID="lesson-swap-partner"
                style={[styles.lifted, { width: partnerRect.width, height: partnerRect.height }, partnerStyle]}
              >
                {renderCard({ date: target.partner.date, lesson: target.partner.traded })}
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
              {copyDragged && (
                <View testID="lesson-copy-badge" style={[styles.copyBadge, { backgroundColor: themeColors.accentColor }]}>
                  <Plus size={14} color={themeColors.textOnAccent} weight="bold" />
                </View>
              )}
            </Animated.View>
            {!!targetRect && (
              // Above the lifted card, which would otherwise cover the outline, the icon and the time it would take.
              <Animated.View
                testID="lesson-drop-target-mark"
                style={[styles.target, {
                  borderColor: refusesCard(target.status) ? themeColors.dangerColor : themeColors.accentColor,
                }, refusesCard(target.status) && styles.blockedTarget, targetStyle]}
              >
                {target.status === "available" || target.status === "beside" ? renderTime(drag.source, target)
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
              // Leave the target visible when there isn't room for the hint above it.
              <Animated.View style={[styles.hintAnchor, rowStyle]}>
                <View testID="lesson-drop-hint" accessibilityRole="alert" accessibilityLiveRegion="assertive"
                  onLayout={event => { hintHeight.value = event.nativeEvent.layout.height; }}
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
// The strips along its top and bottom edges stretch the class; `onEdgePress` hears a plain click on one of them.
export function DraggableLesson({ dragKey, date, lesson, rowIndex, column, place, style, onContextMenu, pointer, onEdgePress, children }) {
  const { begin, createGesture, edge, liftedLessonStore, themeColors } = useContext(DragContext);
  const subscribe = useCallback((listener) => liftedLessonStore.subscribe(dragKey, listener), [dragKey, liftedLessonStore]);
  const getLifted = useCallback(() => liftedLessonStore.isLifted(dragKey), [dragKey, liftedLessonStore]);
  const lifted = useSyncExternalStore(subscribe, getLifted, getLifted);
  const current = useMemo(() => {
    const start = parseTimeToMinutes(lesson.timeInfo?.start) ?? 0;
    const minutes = getDurationMinutes(lesson.timeInfo?.start, lesson.timeInfo?.end) || 0;
    return { rowIndex, column, place, start, end: start + minutes, length: lesson.slotNumber == null ? minutes : 0 };
  }, [column, lesson, place, rowIndex]);
  const spot = useSharedValue(current);
  useEffect(() => { spot.value = current; }, [current, spot]);
  const gesture = useMemo(() => {
    const onLift = (rect) => begin(dragKey, { date, lesson }, rect, spot);
    return createGesture(dragKey, spot, onLift);
  }, [begin, createGesture, date, dragKey, lesson, spot]);
  return (
    <GestureDetector gesture={gesture} touchAction="pan-y">
      <View collapsable={false} dataSet={GRID_CARD} style={[style, styles.handle]} onContextMenu={onContextMenu} {...pointer}>
        <View style={[styles.card, lifted && styles.away]}>{children}</View>
        {lifted && <View pointerEvents="none" style={[styles.placeholder, { borderColor: themeColors.borderColor }]} />}
        {edge && ["start", "end"].map((side) => (
          <View key={side} testID={`lesson-edge-${side}`} style={[styles.edge, side === "start" ? styles.startEdge : styles.endEdge]}
            onPointerDown={(event) => edge.begin(event, dragKey, { date, lesson }, spot, side)}
            onPointerMove={edge.move} onPointerUp={edge.release} onLostPointerCapture={edge.cancel}
            onClick={(event) => edge.click(event, onEdgePress)}>
            <View dataSet={lifted ? undefined : GRID_GRIP} style={[styles.grip, lifted && styles.away]} />
          </View>
        ))}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  area: { flex: 1 },
  handle: Platform.OS === "web" ? { cursor: "grab", userSelect: "none" } : {},
  card: { flex: 1, minHeight: 0 },
  away: { opacity: 0 },
  edge: { position: "absolute", left: 0, right: 0, height: EDGE_GRIP, alignItems: "center", ...(Platform.OS === "web" && { cursor: "ns-resize" }) },
  startEdge: { top: 0, justifyContent: "flex-start", paddingTop: 2 },
  endEdge: { bottom: 0, justifyContent: "flex-end", paddingBottom: 2 },
  grip: {
    width: 28, height: 4, borderRadius: 2, backgroundColor: "#FFFFFF",
    ...(Platform.OS === "web" && { boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.35)" }),
  },
  stretchOutline: {
    position: "absolute", top: 0, right: 0, bottom: 0, left: 0, borderRadius: RADIUS.card, borderWidth: 2,
  },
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
  copyBadge: {
    position: "absolute", top: -8, left: -8, width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center",
  },
  hintAnchor: { position: "absolute", top: 0, left: 12, right: 12, height: 0 },
  hint: {
    position: "absolute", left: 0, right: 0, bottom: HINT_GAP,
    flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderRadius: RADIUS.card,
  },
  hintBody: { flex: 1, gap: 2 },
  hintTitle: { fontSize: 16, lineHeight: 22, fontWeight: "800" },
  hintMessage: { fontSize: 14, lineHeight: 20, fontWeight: "500" },
  swapBadge: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
});
