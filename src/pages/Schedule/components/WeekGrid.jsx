import React, { startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, Platform, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Plus, Prohibit } from "phosphor-react-native";

import LessonCard, { LessonCardPure } from "./LessonCard";
import { DayScheduleProvider } from "../../../context/DayScheduleProvider";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";
import { CURVES, DURATION, WEEK_RESHAPE_MS } from "../../../config/motion";
import { getWeekGridRowTime, showAllWeekGridDays, suggestWeekGridOwnTime } from "../../../utils/scheduleWeekGrid";
import { useTimeFormat } from "../../../context/TimeFormatContext";
import { t } from "../../../utils/i18n";
import {
  DAY_HEADER_HEIGHT, GRID_GAP, GRID_PADDING, GROW_EDGE, GROW_INTERVAL, MIN_ROW_HEIGHT, TIME_COLUMN_WIDTH,
  getWeekGridFillRowCount, getWeekGridRowHeights,
} from "../weekGridLayout";

export { getWeekGridDayWidth, getWeekGridRowHeights } from "../weekGridLayout";

// Another week slides in from the side it lies on, like the next day in the pager.
const WEEK_STEP_SHIFT = 24;
// A press that ends a drag does not open the class as well.
const CLICK_AFTER_DRAG = 300;
// Longer than any system double-click time; it only stops a second click from editing a class opened long before.
const DOUBLE_CLICK_WINDOW = 1000;
const ARROW_STEPS = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
// Class cards render as native buttons; empty slots carry an explicit tabindex.
const FOCUSABLE = 'button:not([disabled]), [tabindex]:not([tabindex="-1"])';
// While the week opens up, on the web, its added day columns widen from nothing and its added rows grow in
// (see WebThemeStyles); the rows already there ease to their new height over the same time.
const APPEAR_COLUMN = { planitAppear: "column" };
const APPEAR_ROW = { planitAppear: "row" };
// Closing plays it backwards: the extra columns and rows fade, then give their room back, before they go.
const LEAVE_COLUMN = { planitAppear: "column-out" };
const LEAVE_ROW = { planitAppear: "row-out" };
// The days without classes and the cell at a time of its own are extras: they stay a step quieter than the week.
const DIM = 0.5;
// The cards take their final size a moment after the week's last animation frame.
const RESIZE_SLACK = 60;

const capitalize = (value) => value.charAt(0).toUpperCase() + value.slice(1);

const getElementAnchor = (element) => {
  const rect = element.getBoundingClientRect();
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
};

// A right click opens the menu at the pointer; a menu opened from the keyboard sits beside the card.
const getMenuAnchor = (event) => {
  const card = getElementAnchor(event.currentTarget);
  const { clientX, clientY } = event.nativeEvent;
  const atPointer = clientX >= card.x && clientX <= card.x + card.width
    && clientY >= card.y && clientY <= card.y + card.height;
  return atPointer ? { x: clientX, y: clientY, width: 0, height: 0 } : card;
};

// The cards keep their size while the week changes shape. They read this gate rather than a prop, so starting a
// reshape renders no card, and once it ends only the cards whose size changed take it, in a transition that leaves
// the frames to the browser.
function useResizeGate(resizing) {
  const [gate] = useState(() => ({ active: false, listeners: new Set() }));
  useLayoutEffect(() => {
    gate.active = resizing;
    if (!resizing) startTransition(() => gate.listeners.forEach((release) => release()));
  }, [gate, resizing]);
  return gate;
}

const DayHeader = React.memo(function DayHeader({ day, isToday, locale, themeColors, onPress, showDates, table, leaving }) {
  const appear = leaving ? LEAVE_COLUMN : day.added ? APPEAR_COLUMN : undefined;
  const weekday = capitalize(day.date.toLocaleDateString(locale, { weekday: table ? "long" : "short" }));
  const label = capitalize(day.date.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" }));
  const Container = onPress ? Pressable : View;
  return (
    <Container
      accessibilityRole={onPress ? "button" : table ? "columnheader" : undefined}
      accessibilityLabel={showDates ? label : undefined}
      onPress={onPress ? () => onPress(day.date) : undefined}
      dataSet={appear}
      style={onPress ? ({ hovered }) => [styles.dayHeader, isToday && [styles.todayHeader, { borderBottomColor: themeColors.accentColor }], {
        backgroundColor: hovered ? themeColors.backgroundColor2 : "transparent",
      }] : [styles.dayHeader, isToday && [styles.todayHeader, { borderBottomColor: themeColors.accentColor }]]}
    >
      <Text numberOfLines={1} style={[styles.dayName, day.added && styles.dim, { color: isToday ? themeColors.accentTextColor : themeColors.textColor2 }]}>{weekday}</Text>
      {showDates && <Text style={[styles.dayNumber, day.added && styles.dim, { color: isToday ? themeColors.accentTextColor : themeColors.textColor }]}>
        {day.date.getDate()}
      </Text>}
    </Container>
  );
});

// While a class is being moved, a free cell is a target: it shows where the class would land as it is pointed at.
// While the week is opened up for editing, every free cell shows that a click adds a class there.
function EmptySlot({ label, themeColors, onPress, onHoverIn, moving, editing, dim, renderGhost }) {
  const marked = moving || editing;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      onHoverIn={onHoverIn}
      style={({ hovered, focused }) => [
        styles.emptySlot,
        marked && { borderColor: themeColors.accentColor, backgroundColor: themeColors.accentColorLight },
        (hovered || focused) && (marked
          ? [styles.targetSlot, { borderColor: themeColors.accentColor, backgroundColor: themeColors.accentSubtle }]
          : { borderColor: themeColors.borderColor, backgroundColor: themeColors.backgroundColor2 }),
        dim && !(hovered || focused) && styles.dim,
      ]}
    >
      {({ hovered, focused }) => (hovered || focused) ? (moving ? renderGhost() : (
        <Plus size={editing ? 22 : 18} color={editing ? themeColors.accentTextColor : themeColors.textColor2} weight="bold" />
      )) : editing ? <Plus size={18} color={themeColors.accentTextColor} weight="bold" />
        : <Plus size={16} color={themeColors.textColor3 || themeColors.textColor2} weight="bold" />}
    </Pressable>
  );
}

// Opening a panel renders the grid two or three times; a card keeps its props through those renders, so its
// handlers come through a ref the grid refreshes, and only a card whose class or state changed renders again.
const WeekLessonCard = React.memo(function WeekLessonCard({
  lesson, date, handlers, editable, taskCount, decorationsReady, resizeGate,
}) {
  const handlePress = useCallback((selected, event) => (
    handlers.current.press(date, selected, event)
  ), [date, handlers]);
  const handleLongPress = useCallback((selected) => (
    handlers.current.longPress(date, selected)
  ), [date, handlers]);
  return (
    <LessonCard
      lesson={lesson}
      compact
      taskCount={taskCount}
      decorationsReady={decorationsReady}
      resizeGate={resizeGate}
      onPress={handlePress}
      onLongPress={editable ? handleLongPress : undefined}
    />
  );
});

// A row's slot number and times, which stay as they are while the row itself changes height.
const RowTime = React.memo(function RowTime({ row, table, labels, themeColors, lang }) {
  const clock = useTimeFormat();
  return (
    <View accessibilityRole={table ? "rowheader" : undefined} style={[styles.timeColumn, row.ownTime && styles.dim]}>
      <Text style={[styles.slotNumber, {
        color: row.pastDayEnd ? themeColors.dangerColor : row.number != null ? themeColors.textColor : themeColors.textColor2,
      }]} numberOfLines={1}>
        {row.number != null ? t("schedule.lesson_editor.slot_number", lang, { number: row.number }) : labels.customTime}
      </Text>
      {row.ownTime ? (
        <Text style={[styles.slotHint, { color: themeColors.textColor2 }]} numberOfLines={2}>{labels.anyTime}</Text>
      ) : <>
        <Text style={[styles.slotTime, { color: row.pastDayEnd ? themeColors.dangerColor : themeColors.textColor2 }]}>{clock.time(row.start)}</Text>
        <Text style={[styles.slotTime, { color: row.pastDayEnd ? themeColors.dangerColor : themeColors.textColor3 || themeColors.textColor2 }]}>
          {row.pastDayEnd ? `${clock.time(row.end)} ${labels.nextDay}` : clock.time(row.end)}
        </Text>
      </>}
    </View>
  );
});

// One cell of the week. Its handlers come through the same ref as the cards' and its state arrives as plain values,
// so the renders a reshape, a hint or a spare row below take leave every cell whose content did not change alone.
const WeekCell = React.memo(function WeekCell({
  day, dayLabel, row, rowIndex, column, today, labels, locale, themeColors, lang, handlers, cellRefs,
  table, keyboard, embedded, adding, moving, canAdd, moveStatus, leaving, leavingDay, selectedIndex,
  movingCard, drag, editable, menu, renderLesson, previewSchedule, isDark, getLessonTaskCount, decorationsReady,
  resizeGate, onPastHint,
}) {
  const clock = useTimeFormat();
  const lessons = row.cells[column];
  const cellKey = `${rowIndex}:${column}`;
  const blocked = !!row.blocked?.[column];
  const slotLabel = `${moving ? labels.moveHere : labels.newLesson}, ${dayLabel}, ${row.ownTime ? labels.customTime : clock.time(row.start)}`;
  const dim = !!day.added || !!row.ownTime;
  const pressCell = (event) => handlers.current.pressSlot(day.date, row, event, rowIndex, column);
  const freeLabel = table && !lessons.length
    ? `${capitalize(day.date.toLocaleDateString(locale, { weekday: "long" }))}, ${clock.range(row.start, row.end)}, ${labels.free}`
    : undefined;
  const slot = leaving ? null : adding && row.pastDayEnd ? (
    <Pressable accessibilityRole="button" accessibilityLabel={labels.pastDayEnd}
      onHoverIn={() => onPastHint(true)} onHoverOut={() => onPastHint(false)} onPress={() => onPastHint((shown) => !shown)}
      style={[styles.emptySlot, styles.pastDayEndSlot, { borderColor: themeColors.dangerColor, backgroundColor: themeColors.dangerSoft }]}>
      <Prohibit size={18} color={themeColors.dangerColor} weight="bold" />
    </Pressable>
  ) : adding && !blocked ? (
    <EmptySlot label={slotLabel} themeColors={themeColors} editing dim={dim} onPress={pressCell} />
  ) : moveStatus === "outside" ? (
    <View style={[styles.emptySlot, styles.pastDayEndSlot, { borderColor: themeColors.dangerColor, backgroundColor: themeColors.dangerSoft }]}>
      <Prohibit size={18} color={themeColors.dangerColor} weight="bold" />
    </View>
  ) : row.spare && !moveStatus ? (
    <View style={[styles.spareSlot, { borderColor: themeColors.borderColor }]} />
  ) : moveStatus === "available" && !moving ? (
    // A drag draws the target and the ghost on its own layer; the cell only shows that it takes the class.
    <View testID="week-drop-zone" style={[styles.emptySlot, dim && styles.dim, { borderColor: themeColors.accentColor, backgroundColor: themeColors.accentColorLight }]} />
  ) : moveStatus === "available" ? (
    <EmptySlot label={slotLabel} themeColors={themeColors} moving renderGhost={() => handlers.current.renderMoveGhost(rowIndex)}
      onPress={pressCell} />
  ) : moveStatus === "blocked" ? (
    <View style={[styles.emptySlot, styles.blockedSlot, { borderColor: themeColors.dangerColor }]} />
  ) : !moving && canAdd && !blocked ? (
    <EmptySlot label={slotLabel} themeColors={themeColors} onPress={pressCell} />
  ) : embedded && <View style={[styles.previewSlot, { borderColor: themeColors.borderColor }]} />;
  const cell = (
    <View
      accessibilityRole={table ? "cell" : undefined}
      accessibilityLabel={freeLabel}
      pointerEvents={leaving ? "none" : undefined}
      dataSet={leavingDay ? LEAVE_COLUMN : day.added ? APPEAR_COLUMN : undefined}
      ref={(node) => (node ? cellRefs.current.set(cellKey, node) : cellRefs.current.delete(cellKey))}
      style={[styles.cell, today && { backgroundColor: themeColors.accentColor + '0D', borderRadius: 14 }]}
      onKeyDown={keyboard ? (event) => handlers.current.keyDown(event, rowIndex, column) : undefined}
    >
      {lessons.length > 0 ? lessons.map((lesson, index) => {
        const cardStyle = [
          styles.lessonSlot,
          (selectedIndex === lesson.index || movingCard === lesson) && {
            outlineColor: themeColors.accentColor, outlineStyle: "solid", outlineWidth: 2, outlineOffset: 2,
          },
        ];
        const openMenu = menu ? (event) => handlers.current.menu(event, day.date, lesson) : undefined;
        const card = renderLesson ? renderLesson(lesson, day, index) : previewSchedule ? (
          <LessonCardPure lesson={lesson} schedule={previewSchedule} lang={lang} isDark={isDark}
            compact decorationsReady={false} />
        ) : <WeekLessonCard
          lesson={lesson}
          date={day.date}
          handlers={handlers}
          // Where cards can be dragged a long press lifts the card; double click, E, the menu and the
          // panel still edit it.
          editable={editable}
          taskCount={getLessonTaskCount?.(lesson, day.date) ?? 0}
          decorationsReady={decorationsReady}
          resizeGate={resizeGate}
        />;
        return drag ? (
          <drag.DraggableLesson key={lesson.index} dragKey={`${day.dayIndex}:${lesson.index}`} date={day.date}
            lesson={lesson} rowIndex={rowIndex} column={column} index={index} count={lessons.length}
            style={cardStyle} onContextMenu={openMenu}>
            {card}
          </drag.DraggableLesson>
        ) : (
          <View key={lesson.index} style={cardStyle} onContextMenu={openMenu}>{card}</View>
        );
      }) : slot}
    </View>
  );
  // Only the cards read the day's schedule; a free cell needs no provider of its own.
  return lessons.length ? <DayScheduleProvider date={day.date}>{cell}</DayScheduleProvider> : cell;
});

export default function WeekGrid({
  grid: baseGrid,
  editing: editRequested = false,
  themeColors,
  lang,
  getLessonTaskCount,
  selectedLesson,
  onLessonPress,
  onLessonEdit,
  onLessonDelete,
  onLessonMenu,
  onAddLesson,
  onDayPress,
  onVisibleEndDateChange,
  embedded = false,
  showDates = true,
  previewSchedule,
  isDark,
  renderLesson,
  accessibilityLabel,
  movingLesson,
  onLessonDrop,
  onLessonSwap,
  getLessonMoveCheck,
  getLessonSwapCheck,
}) {
  const clock = useTimeFormat();
  const [viewportHeight, setViewportHeight] = useState(0);
  const isWeb = Platform.OS === "web";
  // Editing (the edit key held, or the toolbar button) opens the week up the way a drag does: the days without
  // classes, the spare slots below, the slot past the end of the day and a cell at a time of its own above the
  // slots all appear, and a click on a free cell adds a class there.
  const editing = editRequested && !embedded && !!onAddLesson;
  // The class being dragged: every free cell then shows whether it takes the class.
  const [dragSource, setDragSource] = useState(null);
  // The start and end asked for a class added to, or dropped on, the cell at a time of its own.
  const [rangeRequest, setRangeRequest] = useState(null);
  const [pastHint, setPastHint] = useState(false);
  const rangePopover = useRef(null);
  const expanded = !embedded && (editing || !!dragSource || !!rangeRequest);
  // After the week closes its extras stay a moment longer on the web, to leave the way they came.
  const [closing, setClosing] = useState(false);
  const open = expanded || closing;
  // The whole week is kept for as long as the grid is: its rows stay the same objects while the week opens and
  // closes, so a cell whose content did not change does not render again.
  const wholeWeek = useMemo(() => (embedded ? baseGrid : showAllWeekGridDays(baseGrid)), [baseGrid, embedded]);
  const grid = open ? wholeWeek : baseGrid;
  const visibleEndDate = grid.days.at(-1)?.date;
  useLayoutEffect(() => {
    onVisibleEndDateChange?.(visibleEndDate);
  }, [onVisibleEndDateChange, visibleEndDate]);
  useEffect(() => {
    if (!editing) setPastHint(false);
  }, [editing]);
  const cellRefs = useRef(new Map());
  const handlers = useRef(null);
  const frameRef = useRef(null);
  const frameRectRef = useRef(null);
  const firstClick = useRef(null);
  const dragging = useRef(false);
  const draggedAt = useRef(-Infinity);
  const reduceMotion = useReducedMotionPreference();
  // Editing fills the window with spare slots; a drag starts with one. Reaching the bottom offers the next one.
  // Keep that initial count while closing, so all the added rows can animate out together.
  const [spareCount, setSpareCount] = useState(0);
  const initialSpareCount = editing ? Math.max(1, Math.min(
    grid.spareRows?.length || 0,
    getWeekGridFillRowCount(viewportHeight) - grid.rows.length - (isWeb ? 1 : 0),
  )) : 1;
  if (expanded && spareCount < initialSpareCount) setSpareCount(initialSpareCount);
  const shownSpareCount = open ? Math.max(spareCount, initialSpareCount) : 0;
  // While the week opens up its rows and columns move under the pointer, so a drag takes no cell until they settle.
  const [settling, setSettling] = useState(false);
  const [wasExpanded, setWasExpanded] = useState(expanded);
  if (expanded !== wasExpanded) {
    const animatesClose = !expanded && isWeb && !reduceMotion;
    setWasExpanded(expanded);
    setSettling(expanded);
    setClosing(animatesClose);
    if (!expanded && !animatesClose) setSpareCount(0);
  }
  useEffect(() => {
    if (!closing) return undefined;
    const timer = setTimeout(() => {
      setClosing(false);
      setSpareCount(0);
    }, WEEK_RESHAPE_MS);
    return () => clearTimeout(timer);
  }, [closing]);
  useEffect(() => {
    if (!settling) return undefined;
    const timer = setTimeout(() => setSettling(false), reduceMotion ? 0 : WEEK_RESHAPE_MS);
    return () => clearTimeout(timer);
  }, [reduceMotion, settling]);
  const stepShift = useRef(new Animated.Value(0)).current;
  const stepOpacity = useRef(new Animated.Value(1)).current;
  const weekStartTime = grid.weekStart?.getTime();
  const shownWeekRef = useRef(weekStartTime);
  useLayoutEffect(() => {
    const previous = shownWeekRef.current;
    shownWeekRef.current = weekStartTime;
    if (previous == null || weekStartTime == null || previous === weekStartTime || reduceMotion) return undefined;
    stepShift.setValue(Math.sign(weekStartTime - previous) * WEEK_STEP_SHIFT);
    stepOpacity.setValue(0);
    const timing = (value, toValue) => Animated.timing(value, {
      toValue, duration: DURATION.base, easing: Easing.bezier(...CURVES.enter), useNativeDriver: Platform.OS !== "web",
    });
    const animation = Animated.parallel([timing(stepShift, 0), timing(stepOpacity, 1)]);
    animation.start();
    return () => {
      animation.stop();
      stepShift.setValue(0);
      stepOpacity.setValue(1);
    };
  }, [reduceMotion, stepOpacity, stepShift, weekStartTime]);
  // The bar above the week comes and goes with editing. The room it takes or gives back is measured in the same
  // commit, so the rows reshape once to the height they end at, not again when the scroll view reports its size.
  useLayoutEffect(() => {
    if (embedded || !isWeb) return;
    frameRectRef.current = null;
    const rect = frameRef.current?.getBoundingClientRect?.() || null;
    frameRectRef.current = rect;
    const height = Math.round(rect?.height || 0);
    if (height) setViewportHeight(height);
  }, [editing, embedded, isWeb]);
  // The frame clips the slide, so a neighbouring panel or cycle week is never covered.
  const stepFrame = (content) => (
    <View ref={frameRef} style={[styles.stepClip, !embedded && styles.fill]}>
      <Animated.View style={[!embedded && styles.fill, { opacity: stepOpacity, transform: [{ translateX: stepShift }] }]}>
        {content}
      </Animated.View>
    </View>
  );
  const moveCheck = useMemo(
    () => (movingLesson && getLessonMoveCheck ? getLessonMoveCheck(movingLesson) : null),
    [getLessonMoveCheck, movingLesson],
  );
  const dragCheck = useRef(null);
  const swapCheck = useRef(null);
  // Once every spare slot is shown, one more past 23:59 explains why the week cannot grow further.
  const showPastDayEnd = open && !!grid.pastDayEndRow && shownSpareCount >= (grid.spareRows?.length || 0);
  // Above the slots, a cell that asks for a custom time range.
  const ownTimeRow = useMemo(() => (open && isWeb ? {
    key: "own-time", number: null, start: null, end: null, ownTime: true, cells: grid.days.map(() => []),
  } : null), [grid.days, isWeb, open]);
  const rows = useMemo(() => (open ? [
    ...(ownTimeRow ? [ownTimeRow] : []), ...grid.rows, ...(grid.spareRows || []).slice(0, shownSpareCount),
    ...(showPastDayEnd ? [grid.pastDayEndRow] : []),
  ] : grid.rows), [grid.pastDayEndRow, grid.rows, grid.spareRows, open, ownTimeRow, showPastDayEnd, shownSpareCount]);
  const isLeavingRow = (row) => closing && !!(row.ownTime || row.spare || row.pastDayEnd);
  const isLeavingDay = (day) => closing && !!day.added;
  // The rows that stay share the window as if the leaving ones were gone already; those keep their height to shrink from.
  const stayingRows = closing ? rows.filter((row) => !isLeavingRow(row)) : rows;
  // Rows and days that come or go animate the week to its new shape. Meanwhile the cards keep the size they had,
  // so none of them renders again on every frame, and only then do the rows ease their height (not on a window
  // resize, which follows the window at once).
  const shape = `${stayingRows.length}:${grid.days.filter((day) => !isLeavingDay(day)).length}`;
  const [resizing, setResizing] = useState(false);
  const [lastShape, setLastShape] = useState(shape);
  if (shape !== lastShape) {
    setLastShape(shape);
    setResizing(true);
  }
  useEffect(() => {
    if (!resizing) return undefined;
    const timer = setTimeout(() => setResizing(false), reduceMotion ? 0 : WEEK_RESHAPE_MS + RESIZE_SLACK);
    return () => clearTimeout(timer);
  }, [lastShape, reduceMotion, resizing]);
  const resizeGate = useResizeGate(resizing);
  // Whether a row's cards show their pattern follows its height only between reshapes: patterns coming and going
  // while the rows move would be dozens of drawings mounted on the animation's first frame. A render that has only
  // just found the new shape counts as a reshape already: it runs before `resizing` is set.
  const decoratedRows = useRef(new Map());
  const reshaping = resizing || shape !== lastShape;
  const isDecorated = (row, rowIndex) => {
    if (!reshaping || !decoratedRows.current.has(row.key)) decoratedRows.current.set(row.key, rowHeights[rowIndex] >= 90);
    return decoratedRows.current.get(row.key);
  };
  const locale = t("locale", lang);
  const dayLabels = useMemo(() => grid.days.map(({ date }) => (
    date.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" })
  )), [grid.days, locale]);
  const todayKey = new Date().toDateString();
  const selectedDayKey = selectedLesson?.date.toDateString();
  // The rows a drag adds share the window with the others, so the last one, past the end of the day, is in view.
  const stayingHeights = getWeekGridRowHeights(viewportHeight, stayingRows);
  const lastRowHeights = useRef(new Map());
  const rowHeights = rows.map((row) => (isLeavingRow(row)
    ? lastRowHeights.current.get(row.key) ?? MIN_ROW_HEIGHT
    : stayingHeights[stayingRows.indexOf(row)]));
  if (!closing) rows.forEach((row, rowIndex) => lastRowHeights.current.set(row.key, rowHeights[rowIndex]));
  // A day without classes says so once, in its first slot, instead of showing a blank column.
  const pastDayEndNumber = grid.pastDayEndRow?.number;
  const cellLabels = useMemo(() => ({
    newLesson: t("schedule.lesson_editor.new_lesson", lang),
    moveHere: t("schedule.week_grid.move_here", lang),
    customTime: t("share.preview_custom_time", lang),
    anyTime: t("schedule.week_grid.own_time_hint", lang),
    nextDay: t("settings.schedule_editor.timing.next_day", lang),
    free: t("share.preview_free", lang),
    pastDayEnd: pastDayEndNumber == null ? undefined : t("schedule.week_grid.past_day_end_title", lang, { number: pastDayEndNumber }),
  }), [lang, pastDayEndNumber]);
  const table = isWeb && !!renderLesson;
  // The drag layer loads only where classes can move, so previews keep a plain grid.
  const drag = !embedded && onLessonDrop ? require("./LessonDragLayer") : null;
  const pressBelongsToDrag = () => dragging.current || Date.now() - draggedAt.current < CLICK_AFTER_DRAG;

  // A check plans the whole move, so each cell is judged once and the answer kept while rows come and go.
  const moveStatuses = useRef({ check: null, statuses: new Map() });
  const checkCell = (check, row, column) => {
    if (moveStatuses.current.check !== check) moveStatuses.current = { check, statuses: new Map() };
    const { date } = grid.days[column];
    const key = `${row.key}:${+date}`;
    const { statuses } = moveStatuses.current;
    if (!statuses.has(key)) statuses.set(key, check(date, getWeekGridRowTime(row)));
    return statuses.get(key);
  };
  const getMoveStatus = (rowIndex, column) => {
    const check = moveCheck || (dragSource ? dragCheck.current : null);
    const row = rows[rowIndex];
    if (!check || row.cells[column].length) return null;
    if (row.pastDayEnd) return "outside";
    if (row.ownTime) return "available";
    return checkCell(check, row, column);
  };
  // A class added to, or moved into, the cell at a time of its own asks for its start and end beside that cell.
  const askOwnTime = (rowIndex, column, source) => {
    const day = grid.days[column];
    const node = cellRefs.current.get(`${rowIndex}:${column}`);
    const check = source && getLessonMoveCheck ? getLessonMoveCheck(source) : null;
    setRangeRequest({
      ...suggestWeekGridOwnTime(grid, column),
      anchor: node?.getBoundingClientRect ? getElementAnchor(node) : { x: 0, y: 0, width: 0, height: 0 },
      date: day.date,
      source,
      title: cellLabels.customTime,
      subtitle: dayLabels[column],
      confirmLabel: t(source ? "schedule.week_grid.move_confirm" : "schedule.week_grid.add_confirm", lang),
      validate: (start, end) => ((source
        ? check?.(day.date, { startTime: start, endTime: end }) === "blocked"
        : (day.lessons || []).some((lesson) => lesson.timeInfo.start < end && start < lesson.timeInfo.end))
        ? t("schedule.week_grid.own_time_taken", lang) : null),
    });
  };
  const confirmOwnTime = ({ start, end }) => {
    const { source, date } = rangeRequest;
    setRangeRequest(null);
    if (source) onLessonDrop(source, date, { startTime: start, endTime: end });
    else onAddLesson(date, null, { start, end });
  };
  const useEmptySlot = (date, row, rowIndex, column) => {
    if (row.ownTime) askOwnTime(rowIndex, column, movingLesson || null);
    else if (movingLesson) onLessonDrop(movingLesson, date, getWeekGridRowTime(row));
    else onAddLesson(date, row.number, row.number == null ? { start: row.start, end: row.end } : undefined);
  };

  // The first click opens the class at once and the panel pushes the grid aside. The browser counts the clicks of a
  // double click by position, so the second one may land on another card or a free slot by then: it edits the class
  // the first click opened. Further clicks of the same burst do nothing.
  const getClicks = (event) => (isWeb && event?.nativeEvent?.detail) || 0;
  const editFirstClicked = () => {
    const first = firstClick.current;
    firstClick.current = null;
    if (!first || Date.now() - first.at > DOUBLE_CLICK_WINDOW) return false;
    onLessonEdit?.(first.day, first.lesson);
    return true;
  };
  const handleLessonPress = (day, lesson, event) => {
    if (pressBelongsToDrag()) return;
    const clicks = getClicks(event);
    if (clicks === 2) {
      if (!editFirstClicked()) onLessonEdit?.(day, lesson);
    } else if (clicks < 2) {
      firstClick.current = clicks === 1 ? { day, lesson, at: Date.now() } : null;
      onLessonPress?.(day, lesson);
    }
  };
  const handleSlotPress = (date, row, event, rowIndex, column) => {
    // While the week opens up, its cells still move under the pointer, so a click there could land on another cell.
    if (settling) return;
    if (getClicks(event) >= 2) editFirstClicked();
    else useEmptySlot(date, row, rowIndex, column);
  };
  // Arrows move between cells, skipping cells without anything to focus.
  const focusNextCell = (rowIndex, column, [rowStep, columnStep]) => {
    for (
      let row = rowIndex + rowStep, col = column + columnStep;
      row >= 0 && row < rows.length && col >= 0 && col < grid.days.length;
      row += rowStep, col += columnStep
    ) {
      const target = cellRefs.current.get(`${row}:${col}`)?.querySelector(FOCUSABLE);
      if (target) {
        target.focus();
        return;
      }
    }
  };

  const handleCellKeyDown = (event, rowIndex, column) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const row = rows[rowIndex];
    if (!row || !grid.days[column]) return;
    const lessons = row.cells[column];
    const date = grid.days[column].date;
    const focusedIndex = [...event.currentTarget.querySelectorAll(FOCUSABLE)].indexOf(event.target);
    const lesson = lessons[Math.max(0, focusedIndex)];
    const letter = event.shiftKey ? null : event.nativeEvent.code;
    const step = ARROW_STEPS[event.key];
    const free = !lessons.length && (movingLesson ? getMoveStatus(rowIndex, column) === "available" : !row.blocked?.[column]);
    if (step) {
      focusNextCell(rowIndex, column, step);
    } else if (letter === "KeyN" && free) {
      if (onAddLesson) useEmptySlot(date, row, rowIndex, column);
    } else if (letter === "KeyE" && lesson) {
      onLessonEdit?.(date, lesson);
    } else if (event.key === "Delete" && !event.shiftKey && lesson) {
      onLessonDelete?.(date, lesson);
    } else if ((event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) && lesson) {
      onLessonMenu?.(date, lesson, getElementAnchor(event.target));
    } else {
      return;
    }
    event.preventDefault();
  };

  const renderMovingCard = (source) => (
    <DayScheduleProvider date={source.date}>
      <LessonCard lesson={source.lesson} compact decorationsReady={false}
        taskCount={getLessonTaskCount?.(source.lesson, source.date)} />
    </DayScheduleProvider>
  );
  // Where the class would land: a faint copy of its card and the time it would take. A drag shows the card
  // itself drawn into the cell, so it asks for the time only.
  const renderGhost = (source, rowIndex, column, { timeOnly = false } = {}) => {
    const row = rows[rowIndex];
    if (!row) return null;
    return (
      <>
        {!timeOnly && <View pointerEvents="none" style={styles.ghostCard}>{renderMovingCard(source)}</View>}
        <View pointerEvents="none" style={[styles.ghostTime, { backgroundColor: themeColors.accentColor }]}>
          <Text numberOfLines={1} style={[styles.ghostTimeText, { color: themeColors.textOnAccent }]}>
            {row.ownTime ? cellLabels.anyTime : clock.range(row.start, row.end)}
          </Text>
        </View>
      </>
    );
  };
  // A cell with one class takes the dragged one in exchange; its own cell and a crowded cell do not.
  const getSwapPartner = (rowIndex, column) => {
    const row = rows[rowIndex];
    if (!row || !grid.days[column]) return null;
    const lessons = row.cells[column];
    return lessons?.length === 1 ? { date: grid.days[column].date, lesson: lessons[0] } : null;
  };
  const getDragTarget = (source, rowIndex, column) => {
    const row = rows[rowIndex];
    if (!row || !grid.days[column]) return "outside";
    if (row.pastDayEnd) return "outside";
    if (row.ownTime) return "available";
    const lessons = row.cells[column];
    if (lessons.length) {
      if (lessons.includes(source.lesson)) return "source";
      const partner = getSwapPartner(rowIndex, column);
      return partner && swapCheck.current?.(partner) ? "swap" : "blocked";
    }
    return dragCheck.current ? checkCell(dragCheck.current, row, column) : "blocked";
  };
  const handleDrop = (source, rowIndex, column) => {
    const row = rows[rowIndex];
    if (!row || !grid.days[column]) return;
    if (row.ownTime) {
      askOwnTime(rowIndex, column, source);
      return;
    }
    const partner = getSwapPartner(rowIndex, column);
    if (partner) onLessonSwap?.(source, partner);
    else onLessonDrop?.(source, grid.days[column].date, getWeekGridRowTime(row));
  };
  // The count only grows: a week without spare slots must not drop to none when its last row is reached.
  const showNextSpareRow = () => setSpareCount((count) => {
    const shown = Math.max(count, 1);
    return Math.max(shown, Math.min(shown + 1, grid.spareRows?.length || 0));
  });
  const handleHoverRow = (rowIndex) => {
    if (rowIndex != null && rowIndex >= rows.length - 1) showNextSpareRow();
  };
  // While editing, the pointer in the strip along the bottom of the week, or gone out of the window through its
  // bottom edge, shows the next slot every moment and keeps the bottom in view, as a drag held there does.
  // Clicks wait while the rows reshape under the pointer.
  const growth = useRef(null);
  growth.current = {
    canGrow: shownSpareCount < (grid.spareRows?.length || 0),
    grow: () => {
      showNextSpareRow();
      setSettling(true);
    },
  };
  const growsAtEdge = editing && isWeb && !embedded && !dragSource && typeof window !== "undefined";
  useEffect(() => {
    if (!growsAtEdge) return undefined;
    let atBottom = false;
    let frame = null;
    let lastGrowth = -Infinity;
    let scrollContainer = null;
    let scrollContainerResolved = false;
    const invalidateRect = () => {
      frameRectRef.current = null;
    };
    const resolveScrollContainer = () => {
      if (scrollContainer && scrollContainer.isConnected !== false) return scrollContainer;
      if (scrollContainerResolved && !scrollContainer) return null;
      const cell = cellRefs.current.values().next().value;
      if (!cell) return null;
      scrollContainerResolved = true;
      for (let node = cell.parentElement; node; node = node.parentElement) {
        const { overflowY } = window.getComputedStyle(node);
        if (overflowY === "auto" || overflowY === "scroll") {
          scrollContainer = node;
          return node;
        }
      }
      scrollContainer = null;
      return null;
    };
    const followBottom = () => {
      const container = resolveScrollContainer();
      if (container) container.scrollTop = container.scrollHeight;
    };
    const tick = (now) => {
      frame = null;
      if (!atBottom && now - lastGrowth > WEEK_RESHAPE_MS) return;
      if (atBottom && growth.current.canGrow && now - lastGrowth >= GROW_INTERVAL) {
        lastGrowth = now;
        growth.current.grow();
      }
      // The new rows grow in from no height, so the bottom is followed for as long as they do.
      if (now - lastGrowth <= WEEK_RESHAPE_MS) followBottom();
      frame = window.requestAnimationFrame(tick);
    };
    const setAtBottom = (next) => {
      atBottom = next;
      if (atBottom && frame === null) frame = window.requestAnimationFrame(tick);
    };
    const bottomOf = () => {
      if (!frameRectRef.current) {
        frameRectRef.current = frameRef.current?.getBoundingClientRect?.() || null;
      }
      return frameRectRef.current;
    };
    const handleMove = (event) => {
      if (!atBottom && !growth.current.canGrow) return;
      const rect = bottomOf();
      setAtBottom(!!rect && event.clientY >= rect.bottom - GROW_EDGE && event.clientY <= rect.bottom
        && event.clientX >= rect.left && event.clientX <= rect.right);
    };
    const handleLeave = (event) => {
      if (event.relatedTarget || (!atBottom && !growth.current.canGrow)) return;
      const rect = bottomOf();
      setAtBottom(!!rect && event.clientY >= rect.bottom - GROW_EDGE);
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("mouseout", handleLeave);
    window.addEventListener("resize", invalidateRect);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("mouseout", handleLeave);
      window.removeEventListener("resize", invalidateRect);
      frameRectRef.current = null;
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [growsAtEdge]);
  // One check per drag: the class leaves its place once and every cell it passes is judged against that.
  const handleDragChange = (active, source) => {
    dragging.current = active;
    dragCheck.current = active && getLessonMoveCheck ? getLessonMoveCheck(source) : null;
    swapCheck.current = active && getLessonSwapCheck ? getLessonSwapCheck(source) : null;
    setDragSource(active ? source : null);
    if (!active) draggedAt.current = Date.now();
  };
  const pastDayEndHint = grid.pastDayEndRow ? {
    title: cellLabels.pastDayEnd,
    message: t("schedule.week_grid.past_day_end", lang, { end: clock.time(grid.pastDayEndRow.end) }),
  } : null;
  const getTargetHint = (target) => (target?.status === "outside" ? pastDayEndHint : null);
  handlers.current = {
    press: handleLessonPress,
    longPress: (date, selected) => onLessonEdit(date, selected),
    pressSlot: handleSlotPress,
    keyDown: handleCellKeyDown,
    menu: (event, date, lesson) => {
      event.preventDefault();
      onLessonMenu(date, lesson, getMenuAnchor(event));
    },
    renderMoveGhost: (rowIndex) => renderGhost(movingLesson, rowIndex),
  };

  if (!rows.length) {
    const firstDay = grid.days.find((day) => day.date.toDateString() === todayKey) || grid.days[0];
    return stepFrame(
      <View style={styles.emptyWeek}>
        <Text style={[styles.emptyTitle, { color: themeColors.textColor2 }]}>
          {t("schedule.day_schedule.no_classes_week", lang)}
        </Text>
        {onAddLesson && <TouchableOpacity
          accessibilityRole="button"
          onPress={() => onAddLesson(firstDay.date, null)}
          style={[styles.emptyButton, { backgroundColor: themeColors.accentColor }]}
        >
          <Text style={[styles.emptyButtonText, { color: themeColors.textOnAccent }]}>{cellLabels.newLesson}</Text>
        </TouchableOpacity>}
      </View>
    );
  }

  const scrollProps = {
    accessibilityRole: table ? "table" : undefined,
    accessibilityLabel,
    style: styles.scroll,
    // The leaving columns and rows also give back the gap beside them (see WebThemeStyles).
    contentContainerStyle: [styles.content, editing && styles.noSelect, isWeb && { "--planit-grid-gap": `${GRID_GAP}px` }],
    stickyHeaderIndices: [0],
    // Rows follow the height only; a panel pushing the grid narrower must not render it again.
    onLayout: (event) => {
      frameRectRef.current = null;
      const height = Math.round(event.nativeEvent.layout.height);
      if (height !== viewportHeight) setViewportHeight(height);
    },
  };
  // The scroll view makes its first child sticky, so the day headers and each row stay separate children: inside
  // one fragment they would all become that sticky child, and the rows would lose the gap between them.
  const content = [
      <View key="days" accessibilityRole={table ? "row" : undefined} style={[styles.row, styles.headerRow, !embedded && styles.stickyHeaderRow,
        { backgroundColor: themeColors.backgroundColor }]}>
        <View accessibilityRole={table ? "columnheader" : undefined} style={styles.timeColumn}>
          {table && <Text style={[styles.slotNumber, { color: themeColors.textColor2 }]}>{t("share.time", lang)}</Text>}
        </View>
        {grid.days.map((day) => (
          <DayHeader
            key={day.dayIndex}
            day={day}
            isToday={showDates && day.date.toDateString() === todayKey}
            locale={locale}
            themeColors={themeColors}
            onPress={onDayPress}
            showDates={showDates}
            table={table}
            leaving={isLeavingDay(day)}
          />
        ))}
      </View>,
      ...rows.map((row, rowIndex) => (
        <View key={row.key} accessibilityRole={table ? "row" : undefined}
          pointerEvents={isLeavingRow(row) ? "none" : undefined}
          dataSet={{
            ...(isLeavingRow(row) ? LEAVE_ROW : row.spare || row.pastDayEnd || row.ownTime ? APPEAR_ROW : null),
            ...(resizing ? { planitGridRow: "resizing" } : null),
          }}
          style={[styles.row, embedded ? { minHeight: MIN_ROW_HEIGHT } : { height: rowHeights[rowIndex] },
            row.pastDayEnd && pastHint && styles.raisedRow]}>
          {row.pastDayEnd && pastHint && editing && (
            <View pointerEvents="none" accessibilityRole="alert" accessibilityLiveRegion="assertive"
              style={[styles.rowHint, { backgroundColor: themeColors.dangerFill || themeColors.dangerColor }]}>
              <Prohibit size={22} color={themeColors.onDanger || "#FFFFFF"} weight="bold" />
              <View style={styles.rowHintBody}>
                <Text style={[styles.rowHintTitle, { color: themeColors.onDanger || "#FFFFFF" }]}>{pastDayEndHint?.title}</Text>
                <Text style={[styles.rowHintMessage, { color: themeColors.onDanger || "#FFFFFF" }]}>{pastDayEndHint?.message}</Text>
              </View>
            </View>
          )}
          <RowTime row={row} table={table} labels={cellLabels} themeColors={themeColors} lang={lang} />
          {row.cells.map((_, column) => {
            const day = grid.days[column];
            return (
              <WeekCell
                key={day.dayIndex}
                day={day}
                dayLabel={dayLabels[column]}
                row={row}
                rowIndex={rowIndex}
                column={column}
                today={showDates && day.date.toDateString() === todayKey}
                labels={cellLabels}
                locale={locale}
                themeColors={themeColors}
                lang={lang}
                handlers={handlers}
                cellRefs={cellRefs}
                table={table}
                keyboard={isWeb && !!onLessonPress}
                embedded={embedded}
                adding={editing && !dragSource && !movingLesson && !row.cells[column].length}
                moving={!!movingLesson}
                canAdd={!!onAddLesson}
                moveStatus={getMoveStatus(rowIndex, column)}
                leaving={isLeavingRow(row) || isLeavingDay(day)}
                leavingDay={isLeavingDay(day)}
                selectedIndex={selectedDayKey === day.date.toDateString() ? selectedLesson.index : null}
                movingCard={movingLesson && +movingLesson.date === +day.date ? movingLesson.lesson : null}
                drag={drag}
                editable={!!onLessonEdit && !drag}
                menu={isWeb && !!onLessonMenu}
                renderLesson={renderLesson}
                previewSchedule={previewSchedule}
                isDark={isDark}
                getLessonTaskCount={getLessonTaskCount}
                decorationsReady={isDecorated(row, rowIndex)}
                resizeGate={resizeGate}
                onPastHint={setPastHint}
              />
            );
          })}
        </View>
      )),
  ];

  // The popover loads when the cell at a time of its own is first used, then stays mounted so it can fade out.
  if (rangeRequest && !rangePopover.current) rangePopover.current = require("./TimeRangePopover").default;
  const TimeRangePopover = rangePopover.current;
  const ownTimePopover = !!TimeRangePopover && (
    <TimeRangePopover request={rangeRequest} themeColors={themeColors} lang={lang}
      onConfirm={confirmOwnTime} onClose={() => setRangeRequest(null)} />
  );

  if (embedded) return stepFrame(<View style={styles.content}>{content}</View>);
  if (!drag) return stepFrame(<>
    <ScrollView {...scrollProps}>{content}</ScrollView>
    {ownTimePopover}
  </>);
  return stepFrame(<>
    <drag.LessonDragArea
      rowHeights={rowHeights}
      dayCount={grid.days.length}
      themeColors={themeColors}
      settling={settling}
      getTarget={getDragTarget}
      getTargetHint={getTargetHint}
      getSwapPartner={getSwapPartner}
      onDrop={handleDrop}
      onHoverRow={handleHoverRow}
      onReachEnd={showNextSpareRow}
      onDragChange={handleDragChange}
      renderCard={renderMovingCard}
      renderGhost={renderGhost}
      scrollProps={scrollProps}
    >
      {content}
    </drag.LessonDragArea>
    {ownTimePopover}
  </>);
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  stepClip: { overflow: "hidden" },
  scroll: { flex: 1 },
  content: { padding: GRID_PADDING, paddingTop: 0, gap: GRID_GAP },
  row: { flexDirection: "row", gap: GRID_GAP },
  headerRow: { height: DAY_HEADER_HEIGHT, paddingTop: 6, paddingBottom: 4, zIndex: 2 },
  // The sticky row's fill reaches past the grid padding to the scroll view's edges, so over a gradient or a photo it
  // does not stop short of them; the days keep their place.
  stickyHeaderRow: { marginHorizontal: -GRID_PADDING, paddingHorizontal: GRID_PADDING },
  timeColumn: { width: TIME_COLUMN_WIDTH, justifyContent: "center", gap: 1, paddingRight: 4 },
  slotNumber: { fontSize: 12, fontWeight: "700" },
  slotTime: { fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] },
  slotHint: { fontSize: 11, lineHeight: 14 },
  noSelect: { userSelect: "none" },
  dim: { opacity: DIM },
  raisedRow: { zIndex: 3 },
  rowHint: {
    position: "absolute", left: TIME_COLUMN_WIDTH + GRID_GAP, right: 0, bottom: "100%", marginBottom: 8, zIndex: 3,
    flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 14,
  },
  rowHintBody: { flex: 1, gap: 2 },
  rowHintTitle: { fontSize: 16, lineHeight: 22, fontWeight: "800" },
  rowHintMessage: { fontSize: 14, lineHeight: 20, fontWeight: "500" },
  dayHeader: { flex: 1, minWidth: 0, borderRadius: 12, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  dayName: { fontSize: 12, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.3 },
  dayNumber: { fontSize: 17, fontWeight: "800", fontVariant: ["tabular-nums"] },
  todayHeader: { borderBottomWidth: 2, borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  cell: { flex: 1, minWidth: 0, gap: 4 },
  lessonSlot: { flex: 1, minHeight: 0, borderRadius: 14 },
  spareSlot: { flex: 1, borderRadius: 14, borderWidth: 1.5, borderStyle: "dashed", opacity: 0.6 },
  previewSlot: { flex: 1, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderStyle: "dashed" },
  emptySlot: {
    flex: 1, borderRadius: 14, borderWidth: 1.5, borderStyle: "dashed", borderColor: "transparent",
    alignItems: "center", justifyContent: "center",
  },
  targetSlot: { borderWidth: 2, borderStyle: "solid", overflow: "hidden" },
  blockedSlot: { opacity: 0.35 },
  pastDayEndSlot: { borderWidth: 1.5, opacity: 0.85 },
  ghostCard: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, opacity: 0.45 },
  ghostTime: { position: "absolute", right: 6, bottom: 6, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 },
  ghostTimeText: { fontSize: 11, fontWeight: "700", fontVariant: ["tabular-nums"] },
  emptyWeek: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 },
  emptyTitle: { fontSize: 18, fontWeight: "600" },
  emptyButton: { minHeight: 44, paddingHorizontal: 20, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  emptyButtonText: { fontSize: 15, fontWeight: "700" },
});
