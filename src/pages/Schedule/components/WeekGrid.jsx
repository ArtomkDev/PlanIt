import React, { startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, Platform, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Plus, Prohibit } from "phosphor-react-native";

import LessonCard, { getLessonCardRadius, LessonCardPure } from "./LessonCard";
import { DayScheduleProvider } from "../../../context/DayScheduleProvider";
import { SnowEdge } from "../../../context/SnowEdgeContext";
import { useNowTick } from "../../../hooks/useNowTick";
import { usePlannerClock } from "../../../utils/plannerClock";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";
import { CURVES, DURATION, WEEK_RESHAPE_MS } from "../../../config/motion";
import {
  formatMinutesToTime, getDurationMinutes, isLessonTimeFull, MAX_CONCURRENT_LESSONS, parseTimeToMinutes, timesOverlap,
} from "../../../utils/scheduleTime";
import { getWeekGridRowTime, showAllWeekGridDays, suggestWeekGridOwnTime } from "../../../utils/scheduleWeekGrid";
import { getAxisMinute, getAxisTop } from "../../../utils/timeLayout";
import { formatDurationLabel } from "../../../utils/scheduleDisplay";
import { useTimeFormat } from "../../../context/TimeFormatContext";
import { t } from "../../../utils/i18n";
import {
  CELL_GAP, DAY_HEADER_HEIGHT, GRID_GAP, GRID_PADDING, GROW_EDGE, GROW_INTERVAL, LOW_ROW_HEIGHT, MARK_HEIGHT, TIME_COLUMN_WIDTH,
  getWeekGridDayPlaces, getWeekGridGuide, getWeekGridLayout, getWeekGridMarks,
  getWeekGridProgress, getWeekGridSpan, getWeekGridSpareCount,
} from "../weekGridLayout";

export { getWeekGridDayWidth } from "../weekGridLayout";

// Another week slides in from the side it lies on, like the next day in the pager.
const WEEK_STEP_SHIFT = 24;
// A press that ends a drag does not open the class as well.
const CLICK_AFTER_DRAG = 300;
// Longer than any system double-click time; it only stops a second click from editing a class opened long before.
const DOUBLE_CLICK_WINDOW = 1000;
// Alt with an arrow moves a class at a time of its own, or its end, by this many minutes.
const KEY_STEP = 15;
// A moved class takes the focus back once the week shows it in its new place.
const REFOCUS_WINDOW = 1000;
const DAY_MINUTES = 24 * 60;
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
const GRID_CARD = { planitGridCard: true };
const GRID_MARK = { planitGridMark: true };
const GRID_RESIZING = { planitGridRows: "resizing" };
// The days without classes and the cell at a time of its own are extras: they stay a step quieter than the week.
const DIM = 0.5;
// The cards take their final size a moment after the week's last animation frame.
const RESIZE_SLACK = 60;
// Below this a card has no room for its pattern.
const PATTERN_HEIGHT = 90;
// A preview's cards carry more text than the app's own, so its slots start taller.
const PREVIEW_CARD_HEIGHT = 112;

const NO_HEIGHTS = {};

// A copy, or a new class of a subject, leaves no place behind.
const isAdded = (source) => !!source.copy;

const getSharedTimeStatus = (lessons, time, leaving) => {
  const occupied = [];
  for (const lesson of lessons) {
    if (lesson !== leaving && timesOverlap(lesson.timeInfo, time)) occupied.push(lesson.timeInfo);
  }
  if (!occupied.length) return null;
  return isLessonTimeFull(time, occupied) ? "full" : "beside";
};

const capitalize = (value) => value.charAt(0).toUpperCase() + value.slice(1);

// The classes drawn from a cell: the ones in its slot, then those at a time of their own that start beside it.
const getCellLessons = (row, column) => [...row.cells[column], ...(row.own?.[column] || [])];

// A class fills its cell, or stands at its place in the column when it is longer, shorter or shares the time.
const getPlaceStyle = ({ top, height, left, right }) => ({
  ...(height === null ? { top: 0, bottom: 0 } : { top, height }),
  left: left ? `${left * 100}%` : 0,
  right: right ? `${right * 100}%` : 0,
  ...(left > 0 && { marginLeft: CELL_GAP / 2 }),
  ...(right > 0 && { marginRight: CELL_GAP / 2 }),
});

const getElementAnchor = (element) => {
  const rect = element.getBoundingClientRect();
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
};

const getScrollContainer = (cell) => {
  for (let node = cell?.parentElement; node; node = node.parentElement) {
    const { overflowY } = window.getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") return node;
  }
  return null;
};

// Keep the minute under the pointer in place as the grid grows or shrinks.
function useWeekWheelZoom(frameRef, cellRefs, layout, onZoom) {
  const anchor = useRef(null);
  useLayoutEffect(() => {
    if (!anchor.current) return;
    const { container, minute, offset } = anchor.current;
    anchor.current = null;
    container.scrollTop = layout.axisTop + getAxisTop(layout.axis, minute) - offset;
  }, [layout]);
  useEffect(() => {
    const frame = frameRef.current;
    if (!onZoom || !frame?.addEventListener) return undefined;
    let distance = 0;
    let lastWheel = 0;
    const handleWheel = (event) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented || !event.deltaY) return;
      event.preventDefault();
      // A trackpad sends many small pixel deltas for one step. Line and page events already have steps.
      if (event.timeStamp - lastWheel > 180 || distance * event.deltaY < 0) distance = 0;
      lastWheel = event.timeStamp;
      distance += event.deltaY;
      if (!event.deltaMode && Math.abs(distance) < 40) return;
      distance = 0;
      const container = getScrollContainer(cellRefs.current.values().next().value);
      if (container) {
        const offset = event.clientY - container.getBoundingClientRect().top;
        const minute = getAxisMinute(layout.axis, container.scrollTop + offset - layout.axisTop);
        anchor.current = { container, minute, offset };
      }
      if (!onZoom(-Math.sign(event.deltaY))) anchor.current = null;
    };
    frame.addEventListener("wheel", handleWheel, { passive: false });
    return () => frame.removeEventListener("wheel", handleWheel);
  }, [cellRefs, frameRef, layout, onZoom]);
}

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
// While the week is opened up for editing, every free cell shows that a click adds a class there, and which one when
// it was chosen beforehand.
function EmptySlot({ label, themeColors, slotStyle, onPress, onHoverIn, moving, editing, dim, renderGhost }) {
  const marked = moving || editing;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      onHoverIn={onHoverIn}
      style={({ hovered, focused }) => [
        slotStyle,
        marked && { borderColor: themeColors.accentColor, backgroundColor: themeColors.accentColorLight },
        (hovered || focused) && (marked
          ? [styles.targetSlot, { borderColor: themeColors.accentColor, backgroundColor: themeColors.accentSubtle }]
          : { borderColor: themeColors.borderColor, backgroundColor: themeColors.backgroundColor2 }),
        dim && !(hovered || focused) && styles.dim,
      ]}
    >
      {({ hovered, focused }) => (hovered || focused) ? (renderGhost ? renderGhost() : (
        <Plus size={editing ? 22 : 18} color={editing ? themeColors.accentTextColor : themeColors.textColor2} weight="bold" style={styles.slotIcon} />
      )) : editing ? <Plus size={18} color={themeColors.accentTextColor} weight="bold" style={styles.slotIcon} />
        : <Plus size={16} color={themeColors.textColor3 || themeColors.textColor2} weight="bold" style={styles.slotIcon} />}
    </Pressable>
  );
}

// Opening a panel renders the grid two or three times; a card keeps its props through those renders, so its
// handlers come through a ref the grid refreshes, and only a card whose class or state changed renders again.
const WeekLessonCard = React.memo(function WeekLessonCard({
  lesson, date, handlers, editable, taskCount, decorationsReady, resizeGate, narrow,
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
      narrow={narrow}
      showTime={lesson.slotNumber == null}
      taskCount={taskCount}
      decorationsReady={decorationsReady}
      resizeGate={resizeGate}
      onPress={handlePress}
      onLongPress={editable ? handleLongPress : undefined}
    />
  );
});

// A row's slot number and times, which stay as they are while the row itself changes height. The start stands at the
// row's top edge and the end at its bottom one, where the classes beside them start and end.
const RowTime = React.memo(function RowTime({ row, low, table, labels, themeColors, lang }) {
  const clock = useTimeFormat();
  // A range with AM or PM on both times is wider than the column.
  const inline = low && clock.is24Hour;
  const compact = low && !clock.is24Hour && styles.compactTime;
  const endColor = row.pastDayEnd ? themeColors.dangerColor : themeColors.textColor3 || themeColors.textColor2;
  const number = row.number != null && (
    <Text style={[styles.slotNumber, compact, { color: row.pastDayEnd ? themeColors.dangerColor : themeColors.textColor }]} numberOfLines={1}>
      {t("schedule.lesson_editor.slot_number", lang, { number: row.number })}
    </Text>
  );
  if (row.ownTime) return (
    <View style={[styles.timeColumn, styles.dim]}>
      <Text style={[styles.slotNumber, { color: themeColors.textColor2 }]} numberOfLines={1}>{labels.customTime}</Text>
      <Text style={[styles.slotHint, { color: themeColors.textColor2 }]} numberOfLines={2}>{labels.anyTime}</Text>
    </View>
  );
  const end = row.pastDayEnd && !low ? `${clock.time(row.end)} ${labels.nextDay}` : clock.time(row.end);
  return (
    <View accessibilityRole={table ? "rowheader" : undefined} style={[styles.timeColumn, !inline && styles.stackedTimeColumn]}>
      {inline && number}
      <Text style={[styles.slotTime, compact, { color: row.pastDayEnd ? themeColors.dangerColor : themeColors.textColor2 }]} numberOfLines={1}>
        {inline ? clock.range(row.start, row.end, "–") : clock.time(row.start)}
      </Text>
      {!inline && number}
      {!inline && <Text style={[styles.slotTime, compact, { color: endColor }]}>{end}</Text>}
    </View>
  );
});

// The times of classes outside the slots with their lines, and the free hours folded away between them.
const TimeMarks = React.memo(function TimeMarks({ marks, themeColors, lang, radius }) {
  const clock = useTimeFormat();
  return (
    <View pointerEvents="none" style={styles.marks}>
      {marks.times.map(({ minute, edge, top }) => (
        <Text key={`${edge}:${minute}`} dataSet={GRID_MARK} numberOfLines={1} style={[styles.slotTime, styles.mark, { top: top - DAY_HEADER_HEIGHT - GRID_GAP, color: themeColors.textColor2 }]}>
          {clock.time(formatMinutesToTime(minute))}
        </Text>
      ))}
      {marks.times.map(({ minute, edge, top }) => (
        <View key={`line:${edge}:${minute}`} dataSet={GRID_MARK} style={[styles.timeLine, {
          right: radius, top: top - DAY_HEADER_HEIGHT - GRID_GAP + (edge === "start" ? 0 : MARK_HEIGHT - 1), backgroundColor: themeColors.textColor2,
        }]} />
      ))}
      {marks.folds.map(({ start, minutes, top, height }) => (
        <View key={`fold:${start}`} dataSet={GRID_MARK} style={[styles.fold, { top: top - DAY_HEADER_HEIGHT - GRID_GAP, height }]}>
          <Text numberOfLines={1} style={[styles.slotHint, styles.foldLabel, { color: themeColors.textColor3 || themeColors.textColor2 }]}>
            {formatDurationLabel(minutes, lang)}
          </Text>
          <View style={[styles.foldLine, { borderColor: themeColors.borderColor }]} />
        </View>
      ))}
    </View>
  );
});

// Only the sticky readout and the track beside the rows follow the minute tick.
function useWeekProgress(day, axis) {
  const now = useNowTick(day.date, true, 60000);
  if (!now || now.toDateString() !== day.date.toDateString()) return null;
  return getWeekGridProgress(axis, day.lessons, now.getHours() * 60 + now.getMinutes());
}

const ElapsedTime = React.memo(function ElapsedTime({ day, axis, themeColors, lang }) {
  const progress = useWeekProgress(day, axis);
  if (!progress) return null;
  const label = t("schedule.week_grid.elapsed", lang);
  const time = formatDurationLabel(progress.elapsed, lang);
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label}
      aria-valuemin={0} aria-valuemax={progress.duration} aria-valuenow={progress.elapsed} aria-valuetext={time}>
      <Text style={[styles.slotHint, { color: themeColors.textColor2 }]}>{label}</Text>
      <Text numberOfLines={1} style={[styles.elapsedTime, { color: themeColors.accentTextColor }]}>{time}</Text>
    </View>
  );
});

const ProgressTrack = React.memo(function ProgressTrack({ day, layout, zIndex, themeColors }) {
  const progress = useWeekProgress(day, layout.axis);
  if (!progress) return null;
  const { top, height, filled } = progress;
  return (
    <View aria-hidden pointerEvents="none" style={[styles.guide, { zIndex }]}>
      <View dataSet={GRID_MARK} style={[styles.progressTrack, {
        top: layout.axisTop + top, height, backgroundColor: themeColors.accentColorLight,
      }]}>
        <View style={[styles.progressFill, { height: filled, backgroundColor: themeColors.accentTextColor }]} />
        <View style={[styles.progressDot, { top: filled, backgroundColor: themeColors.accentTextColor, borderColor: themeColors.backgroundColor }]} />
      </View>
    </View>
  );
});

// The dragged edge takes precedence over the pointed class, then the open class.
// Only the guide needs to render as the pointer moves.
const TimeGuide = React.memo(function TimeGuide({ point, rows, layout, marks, selected, zIndex, themeColors, radius, places }) {
  const clock = useTimeFormat();
  const [pointed, setPointed] = useState(null);
  const [stretch, setStretch] = useState(null);
  useEffect(() => {
    point.current = { hover: setPointed, stretch: setStretch };
    return () => { point.current = null; };
  }, [point]);
  const row = rows.includes(pointed) ? pointed : null;
  const lesson = places.has(pointed) ? pointed : selected;
  const range = stretch || row || lesson?.timeInfo;
  const span = getWeekGridSpan(layout.axis, range);
  if (!span) return null;
  const start = layout.axisTop + span.start;
  const end = layout.axisTop + span.end;
  const { tops, covered } = getWeekGridGuide(layout, marks, start, end);
  // Back-to-back classes leave a small gap. Follow the visible card right up to its rounded corners.
  const place = !stretch && !row && places.get(lesson);
  const band = {
    top: start, height: place ? place.height : end - start,
    borderTopRightRadius: radius, borderBottomRightRadius: radius,
  };
  const highlight = { backgroundColor: themeColors.accentColorLight, borderColor: themeColors.accentColor };
  return <>
    <View aria-hidden pointerEvents="none" style={styles.guide}>
      <View style={[styles.guideDays, band, highlight]} />
    </View>
    <View testID="week-time-guide" aria-hidden pointerEvents="none" style={[styles.guide, { zIndex }]}>
      {covered.map(({ top, height }) => (
        <View key={top} style={[styles.coveredLabel, { top, height: height || MARK_HEIGHT, backgroundColor: themeColors.backgroundColor }]} />
      ))}
      <View testID="week-time-band" style={[styles.guideBand, band, { backgroundColor: themeColors.accentSubtle }]}>
        <View style={[styles.guideHours, highlight]} />
      </View>
      {tops.map((top, index) => (
        <Text key={index} numberOfLines={1} style={[styles.slotTime, styles.guideTime, {
          top, color: themeColors.backgroundColor, backgroundColor: themeColors.accentTextColor,
        }]}>{clock.time(index === 0 ? range.start : range.end)}</Text>
      ))}
    </View>
  </>;
});

// One cell of the week. Its handlers come through the same ref as the cards' and its state arrives as plain values,
// so the renders a reshape, a hint or a spare row below take leave every cell whose content did not change alone.
const WeekCell = React.memo(function WeekCell({
  day, dayLabel, row, rowIndex, column, today, labels, locale, themeColors, lang, handlers, cellRefs,
  table, keyboard, embedded, adding, moving, canAdd, moveStatus, leaving, leavingDay, selectedIndex,
  movingCard, drag, editable, menu, renderLesson, previewSchedule, isDark, getLessonTaskCount, places,
  resizeGate, onPastHint, brushed, radius,
}) {
  const clock = useTimeFormat();
  const lessons = getCellLessons(row, column);
  const cellKey = `${rowIndex}:${column}`;
  const blocked = !!row.blocked?.[column];
  const slotLabel = `${moving ? labels.moveHere : labels.newLesson}, ${dayLabel}, ${row.ownTime ? labels.customTime : clock.time(row.start)}`;
  const dim = !!day.added || !!row.ownTime;
  const pressCell = (event) => handlers.current.pressSlot(day.date, row, event, rowIndex, column);
  const freeLabel = table && !lessons.length && !blocked
    ? `${capitalize(day.date.toLocaleDateString(locale, { weekday: "long" }))}, ${clock.range(row.start, row.end)}, ${labels.free}`
    : undefined;
  const slotStyle = { ...styles.emptySlot, borderRadius: radius };
  const slot = leaving ? null : adding && row.pastDayEnd ? (
    <Pressable accessibilityRole="button" accessibilityLabel={labels.pastDayEnd}
      onHoverIn={() => onPastHint(true)} onHoverOut={() => onPastHint(false)} onPress={() => onPastHint((shown) => !shown)}
      style={[slotStyle, styles.pastDayEndSlot, { borderColor: themeColors.dangerColor, backgroundColor: themeColors.dangerSoft }]}>
      <Prohibit size={18} color={themeColors.dangerColor} weight="bold" />
    </Pressable>
  ) : adding && !blocked ? (
    <EmptySlot label={slotLabel} slotStyle={slotStyle} themeColors={themeColors} editing dim={dim} onPress={pressCell}
      renderGhost={brushed ? () => handlers.current.renderBrushGhost(rowIndex) : undefined} />
  ) : moveStatus === "outside" ? (
    <View style={[slotStyle, styles.pastDayEndSlot, { borderColor: themeColors.dangerColor, backgroundColor: themeColors.dangerSoft }]}>
      <Prohibit size={18} color={themeColors.dangerColor} weight="bold" />
    </View>
  ) : row.spare && !moveStatus ? (
    <View style={[styles.spareSlot, { borderRadius: radius, borderColor: themeColors.borderColor }]} />
  ) : (moveStatus === "available" || moveStatus === "beside") && !moving ? (
    // A drag draws the target and the ghost on its own layer; the cell only shows that it takes the class.
    <View testID="week-drop-zone" style={[slotStyle, dim && styles.dim, { borderColor: themeColors.accentColor, backgroundColor: themeColors.accentColorLight }]} />
  ) : moveStatus === "available" ? (
    <EmptySlot label={slotLabel} slotStyle={slotStyle} themeColors={themeColors} moving renderGhost={() => handlers.current.renderMoveGhost(rowIndex)}
      onPress={pressCell} />
  ) : moveStatus === "blocked" || moveStatus === "full" ? (
    <View style={[slotStyle, styles.blockedSlot, { borderColor: themeColors.dangerColor }]} />
  ) : !moving && canAdd && !blocked && row.number != null ? (
    <EmptySlot label={slotLabel} slotStyle={slotStyle} themeColors={themeColors} onPress={pressCell} />
  ) : embedded && <View style={[styles.previewSlot, { borderColor: themeColors.borderColor }]} />;
  const cell = (
    <View
      accessibilityRole={table ? "cell" : undefined}
      accessibilityLabel={freeLabel}
      pointerEvents={leaving ? "none" : undefined}
      dataSet={leavingDay ? LEAVE_COLUMN : day.added ? APPEAR_COLUMN : undefined}
      ref={(node) => (node ? cellRefs.current.set(cellKey, node) : cellRefs.current.delete(cellKey))}
      style={[styles.cell, today && { backgroundColor: themeColors.accentColor + '0D', borderRadius: radius }]}
      onKeyDown={keyboard ? (event) => handlers.current.keyDown(event, rowIndex, column) : undefined}
      onFocus={keyboard ? (event) => handlers.current.focusCell(event, rowIndex, column) : undefined}
      onBlur={keyboard ? () => handlers.current.blurCell(rowIndex, column) : undefined}
      {...(keyboard && {
        onMouseEnter: () => handlers.current.pointCell({ rowIndex, column, lesson: null }), onMouseLeave: () => handlers.current.pointCell(null),
      })}
    >
      {!row.cells[column].length && slot}
      {lessons.map((lesson, index) => {
        const { place, decorated } = places[index];
        const cardStyle = [
          { position: "absolute", borderRadius: radius },
          (selectedIndex === lesson.index || movingCard === lesson) && {
            outlineColor: themeColors.accentColor, outlineStyle: "solid", outlineWidth: 2, outlineOffset: 2,
          },
          getPlaceStyle(place),
        ];
        const narrow = place.left > 0 || place.right > 0;
        const openMenu = menu ? (event) => handlers.current.menu(event, day.date, lesson) : undefined;
        const pointer = Platform.OS === "web" ? {
          onMouseEnter: () => handlers.current.point(lesson), onMouseLeave: () => handlers.current.point(null),
        } : undefined;
        const card = renderLesson ? renderLesson(lesson, day, { narrow, onContentHeight: (height) => handlers.current.measure(day, lesson, height) }) : previewSchedule ? (
          <LessonCardPure lesson={lesson} schedule={previewSchedule} lang={lang} isDark={isDark}
            compact narrow={narrow} showTime={lesson.slotNumber == null} decorationsReady={false} />
        ) : <WeekLessonCard
          lesson={lesson}
          date={day.date}
          handlers={handlers}
          // Where cards can be dragged a long press lifts the card; double click, E, the menu and the
          // panel still edit it.
          editable={editable}
          narrow={narrow}
          taskCount={getLessonTaskCount?.(lesson, day.date) ?? 0}
          decorationsReady={decorated}
          resizeGate={resizeGate}
        />;
        return drag ? (
          <drag.DraggableLesson key={lesson.index} dragKey={`${day.dayIndex}:${lesson.index}`} date={day.date}
            lesson={lesson} rowIndex={rowIndex} column={column} place={place}
            style={cardStyle} onContextMenu={openMenu} pointer={pointer} onEdgePress={(event) => handlers.current.press(day.date, lesson, event)}>
            {card}
          </drag.DraggableLesson>
        ) : (
          <View key={lesson.index} dataSet={GRID_CARD} style={cardStyle} onContextMenu={openMenu} {...pointer}>{card}</View>
        );
      })}
    </View>
  );
  // Only the cards read the day's schedule; a free cell needs no provider of its own.
  return lessons.length ? <DayScheduleProvider date={day.date}>{cell}</DayScheduleProvider> : cell;
});

export default function WeekGrid({
  grid: baseGrid,
  zoom = 100,
  onZoom,
  cardStyle,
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
  onLessonResize,
  onLessonAdd,
  onDragStart,
  onPoint,
  getLessonMoveCheck,
  getLessonSwapTargets,
  incoming,
  brush,
}) {
  const clock = useTimeFormat();
  const [viewportHeight, setViewportHeight] = useState(0);
  const isWeb = Platform.OS === "web";
  const radius = getLessonCardRadius(true, cardStyle, themeColors.radius);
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
  const pointTime = useRef(null);
  const pointed = useRef(null);
  const frameRef = useRef(null);
  const frameRectRef = useRef(null);
  const firstClick = useRef(null);
  const dragging = useRef(false);
  const draggedAt = useRef(-Infinity);
  const reduceMotion = useReducedMotionPreference();
  // Editing and dragging reveal the configured slots. Reaching the bottom offers the next one.
  // Keep that initial count while closing, so all the added rows can animate out together.
  const [spareCount, setSpareCount] = useState(0);
  const [contentHeights, setContentHeights] = useState(NO_HEIGHTS);
  const lessons = useMemo(() => grid.days.flatMap((day) => (day.lessons || []).map((lesson) => {
    const minHeight = contentHeights[`${day.dayIndex}:${lesson.index}`];
    return minHeight ? { ...lesson, minHeight } : lesson;
  })), [contentHeights, grid.days]);
  // The other weeks of the cycle keep their hours on the axis too, so the week does not jump between them.
  const axisClasses = useMemo(() => [...lessons, ...(grid.ownTimes || [])], [grid.ownTimes, lessons]);
  const initialSpareCount = useMemo(() => Math.max(grid.configuredSpareCount || 0, editing ? getWeekGridSpareCount(
    viewportHeight, isWeb ? [{ ownTime: true }, ...grid.rows] : grid.rows, grid.spareRows, axisClasses,
  ) : 1), [axisClasses, editing, grid.configuredSpareCount, grid.rows, grid.spareRows, isWeb, viewportHeight]);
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
      {!embedded && <SnowEdge viewport top={DAY_HEADER_HEIGHT} />}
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
  const isLeavingRow = useCallback((row) => closing && !!(row.ownTime || row.spare || row.pastDayEnd), [closing]);
  const isLeavingDay = (day) => closing && !!day.added;
  // The rows that stay share the window as if the leaving ones were gone already; those keep their height to shrink from.
  const stayingRows = useMemo(() => rows.filter((row) => !isLeavingRow(row)), [isLeavingRow, rows]);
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
  // Whether a card shows its pattern follows its height only between reshapes: patterns coming and going while the
  // rows move would be dozens of drawings mounted on the animation's first frame. A render that has only just found
  // the new shape counts as a reshape already: it runs before `resizing` is set.
  const decoratedCards = useRef(new Map());
  const reshaping = resizing || shape !== lastShape;
  const isDecorated = (key, height) => {
    if (!reshaping || !decoratedCards.current.has(key)) decoratedCards.current.set(key, height >= PATTERN_HEIGHT);
    return decoratedCards.current.get(key);
  };
  const locale = t("locale", lang);
  const dayLabels = useMemo(() => grid.days.map(({ date }) => (
    date.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" })
  )), [grid.days, locale]);
  const todayKey = new Date(usePlannerClock() ?? Date.now()).toDateString();
  const today = showDates && grid.days.find((day) => day.date.toDateString() === todayKey);
  const showProgress = !embedded && !!today?.lessons?.length;
  const selectedDayKey = selectedLesson?.date.toDateString();
  const openLesson = selectedLesson && grid.days.find((day) => day.date.toDateString() === selectedDayKey)?.lessons
    ?.find((lesson) => lesson.index === selectedLesson.index);
  const table = isWeb && !!renderLesson;
  // The rows a drag adds share the window with the others, so the last one, past the end of the day, is in view.
  const minHeight = renderLesson ? PREVIEW_CARD_HEIGHT : 0;
  const layout = useMemo(() => getWeekGridLayout(viewportHeight, stayingRows, axisClasses, { minHeight, zoom }),
    [axisClasses, minHeight, stayingRows, viewportHeight, zoom]);
  useWeekWheelZoom(frameRef, cellRefs, layout, isWeb && !embedded && !dragSource && !movingLesson && !rangeRequest ? onZoom : null);
  const marks = useMemo(() => getWeekGridMarks(layout, lessons), [layout, lessons]);
  const lastRowSizes = useRef(new Map());
  const rowSizes = rows.map((row) => {
    if (isLeavingRow(row)) return lastRowSizes.current.get(row.key) || { height: 0, gap: 0 };
    const index = stayingRows.indexOf(row);
    return { height: layout.rowHeights[index], gap: layout.rowGaps[index], top: layout.rowTops[index] };
  });
  if (!closing) rows.forEach((row, rowIndex) => lastRowSizes.current.set(row.key, rowSizes[rowIndex]));
  const rowHeights = rowSizes.map((size) => size.height);
  // A place on the axis as seen from a row: a class exactly as tall as its slot simply fills the cell, whatever the
  // cell's height, so a reshape renders only the classes that are longer, shorter or beside another one.
  const placeInRow = (place, rowIndex) => {
    const { top, height } = rowSizes[rowIndex];
    const offset = Math.round(layout.axisTop + place.top - top);
    const fills = offset === 0 && Math.round(place.height) === height;
    return { top: offset, height: fills ? null : Math.round(place.height), left: place.left, right: place.right };
  };
  const lessonPlaces = useMemo(() => {
    const places = new Map();
    for (const { lessons = [] } of grid.days) {
      const dayPlaces = getWeekGridDayPlaces(layout.axis, lessons);
      lessons.forEach((lesson, index) => places.set(lesson, dayPlaces[index]));
    }
    return places;
  }, [grid.days, layout.axis]);
  // Cells keep the same places object while its numbers stay, so they do not render again.
  const keptPlaces = useRef(new Map());
  const getCellPlaces = (rowIndex, column) => {
    const row = rows[rowIndex];
    const cellLessons = getCellLessons(row, column);
    if (!cellLessons.length) return null;
    const { dayIndex } = grid.days[column];
    const places = cellLessons.map((lesson) => {
      const place = lessonPlaces.get(lesson);
      return { place: placeInRow(place, rowIndex), decorated: isDecorated(`${dayIndex}:${lesson.index}`, place.height) };
    });
    const key = `${row.key}:${dayIndex}`;
    const signature = JSON.stringify(places);
    const kept = keptPlaces.current.get(key);
    if (kept?.signature === signature) return kept.places;
    keptPlaces.current.set(key, { signature, places });
    return places;
  };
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
  // The drag layer loads only where classes can move, so previews keep a plain grid.
  const drag = !embedded && onLessonDrop ? require("./LessonDragLayer") : null;
  const movable = !!drag;
  const dragCards = useMemo(() => (movable ? grid.days.map((day) => (day.lessons || []).map((lesson) => {
    const { top, height, left, right } = lessonPlaces.get(lesson);
    return {
      key: `${day.dayIndex}:${lesson.index}`, index: lesson.index, start: parseTimeToMinutes(lesson.timeInfo.start),
      top: layout.axisTop + top, height, left, right,
    };
  })) : null), [grid.days, layout.axisTop, lessonPlaces, movable]);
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
  const sharedStatus = (column, source, time) => getSharedTimeStatus(
    grid.days[column].lessons || [], time, source && !isAdded(source) ? source.lesson : null,
  );
  const fullTimeMessage = () => t("schedule.scope.time_full", lang, { count: MAX_CONCURRENT_LESSONS });
  const getMoveStatus = (rowIndex, column) => {
    const check = moveCheck || (dragSource ? dragCheck.current : null);
    const row = rows[rowIndex];
    const added = !!dragSource && isAdded(dragSource);
    if ((!check && !added) || row.cells[column].length) return null;
    if (row.pastDayEnd) return "outside";
    if (row.ownTime) return "available";
    const status = added ? "available" : checkCell(check, row, column);
    if (!dragSource || (!added && status !== "blocked")) return status;
    return sharedStatus(column, dragSource, row) || status;
  };
  // A class added to, or moved into, the cell at a time of its own asks for its start and end beside that cell.
  const askOwnTime = (rowIndex, column, source) => {
    const day = grid.days[column];
    const node = cellRefs.current.get(`${rowIndex}:${column}`);
    setRangeRequest({
      ...suggestWeekGridOwnTime(grid, column),
      anchor: node?.getBoundingClientRect ? getElementAnchor(node) : { x: 0, y: 0, width: 0, height: 0 },
      date: day.date,
      source,
      title: cellLabels.customTime,
      subtitle: dayLabels[column],
      confirmLabel: t(source && !isAdded(source) ? "schedule.week_grid.move_confirm" : "schedule.week_grid.add_confirm", lang),
      getNote: (start, end) => {
        const status = sharedStatus(column, source, { start, end });
        if (status === "full") return fullTimeMessage();
        return status === "beside" ? t("schedule.week_grid.own_time_taken", lang) : null;
      },
    });
  };
  const confirmOwnTime = ({ start, end }) => {
    const { source, date } = rangeRequest;
    setRangeRequest(null);
    if (source) placeLesson(source, date, { startTime: start, endTime: end });
    else onAddLesson(date, null, { start, end }, { beside: true });
  };
  const placeLesson = (source, date, target) => {
    if (isAdded(source)) onLessonAdd?.(source, date, target);
    else onLessonDrop?.(source, date, target, { beside: true });
  };
  // A class put into a cell by a click or a key; one at a time of its own keeps its length from the start of the row.
  const getCellTime = (source, row) => {
    const minutes = source.lesson.slotNumber == null && !row.ownTime ? getLessonMinutes(source) : 0;
    const start = parseTimeToMinutes(row.start);
    return minutes ? getRangeTime(start, start + minutes) : row;
  };
  const placeInCell = (source, rowIndex, column, lesson) => {
    const row = rows[rowIndex];
    if (!row || !grid.days[column] || row.pastDayEnd) return;
    if (row.ownTime) askOwnTime(rowIndex, column, source);
    else if (lesson && lesson.slotNumber == null) placeLesson(source, grid.days[column].date, getTimeTarget(getTimeBeside(source, lesson)));
    else placeLesson(source, grid.days[column].date, getTimeTarget(getCellTime(source, row)));
  };
  const useEmptySlot = (date, row, rowIndex, column) => {
    if (movingLesson && !row.ownTime) onLessonDrop(movingLesson, date, getWeekGridRowTime(row));
    else if (brush) placeInCell(brush, rowIndex, column);
    else if (row.ownTime) askOwnTime(rowIndex, column, movingLesson || null);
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

  // The class whose card has the focus, or the first one of the cell while none has.
  const getFocusedLesson = (event, rowIndex, column) => {
    const focusable = [...event.currentTarget.querySelectorAll(FOCUSABLE)];
    const cards = focusable.filter((element) => element.closest?.("[data-planit-grid-card]") !== null);
    const focusedIndex = focusable.indexOf(event.target);
    return { focusable, focusedIndex, lesson: getCellLessons(rows[rowIndex], column)[focusedIndex < 0 ? 0 : cards.indexOf(event.target)] };
  };

  // The same moves as with the mouse: Alt with an arrow takes the class to the next slot or day, and with Shift moves
  // its end. A class at a time of its own goes in steps.
  const refocus = useRef(null);
  const moveByKey = (lesson, column, [rowStep, columnStep], resizes) => {
    const day = grid.days[column + (resizes ? 0 : columnStep)];
    if (!day || (resizes && !rowStep)) return;
    const source = { date: grid.days[column].date, lesson };
    const slots = [...grid.rows, ...(grid.spareRows || [])].filter((row) => row.number != null);
    const slotIndex = slots.findIndex((row) => row.number === lesson.slotNumber);
    const start = parseTimeToMinutes(lesson.timeInfo.start) + (resizes || slotIndex >= 0 ? 0 : rowStep * KEY_STEP);
    const minutes = getLessonMinutes(source) + (resizes ? rowStep * KEY_STEP : 0);
    if (start < 0 || minutes <= 0 || start + minutes >= DAY_MINUTES) return;
    const time = slotIndex >= 0 && !resizes ? slots[slotIndex + rowStep] : getRangeTime(start, start + minutes);
    if (!time) return;
    refocus.current = { column: grid.days.indexOf(day), start: time.start, subjectId: lesson.subjectId, at: Date.now() };
    if (resizes) onLessonResize?.(source, getTimeTarget(time));
    else onLessonDrop?.(source, day.date, getTimeTarget(time), { beside: true });
  };
  useEffect(() => {
    const wanted = refocus.current;
    if (!wanted || !grid.days[wanted.column]) return;
    if (Date.now() - wanted.at > REFOCUS_WINDOW) {
      refocus.current = null;
      return;
    }
    rows.forEach((row, rowIndex) => {
      const index = getCellLessons(row, wanted.column)
        .findIndex((lesson) => lesson.subjectId === wanted.subjectId && lesson.timeInfo.start === wanted.start);
      if (index < 0) return;
      refocus.current = null;
      const cards = cellRefs.current.get(`${rowIndex}:${wanted.column}`)?.querySelectorAll?.("[data-planit-grid-card] button");
      cards?.[index]?.focus();
    });
  });

  const handleCellKeyDown = (event, rowIndex, column) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey) return;
    const row = rows[rowIndex];
    if (!row || !grid.days[column]) return;
    const date = grid.days[column].date;
    const { focusable, focusedIndex, lesson } = getFocusedLesson(event, rowIndex, column);
    const letter = event.shiftKey ? null : event.nativeEvent.code;
    const step = ARROW_STEPS[event.key];
    if (event.altKey) {
      if (!step || !lesson || !onLessonDrop) return;
      event.preventDefault();
      moveByKey(lesson, column, step, event.shiftKey);
      return;
    }
    const free = !lesson && row.number != null && !row.cells[column].length
      && (movingLesson ? getMoveStatus(rowIndex, column) === "available" : !row.blocked?.[column]);
    // Classes side by side in one cell are passed one by one before the next cell.
    const beside = step?.[1] && focusedIndex >= 0 ? focusable[focusedIndex + step[1]] : null;
    if (beside) {
      beside.focus();
    } else if (step) {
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

  const renderMovingCard = (source, { stretching = false } = {}) => (
    <DayScheduleProvider date={source.date || grid.days[0].date}>
      <LessonCard lesson={source.lesson} compact showTime={!stretching && source.lesson.slotNumber == null && !!source.lesson.timeInfo} decorationsReady={false}
        taskCount={getLessonTaskCount?.(source.lesson, source.date)} />
    </DayScheduleProvider>
  );
  // A class at a time of its own keeps its length while it is dragged, so a drag gives the start it would take;
  // on a slot's exact time it becomes that slot's class.
  const getRangeTime = (start, end) => {
    const time = { start: formatMinutesToTime(start), end: formatMinutesToTime(end) };
    return rows.find((row) => row.number != null && !row.pastDayEnd && row.start === time.start && row.end === time.end) || time;
  };
  const getLessonMinutes = ({ lesson }) => getDurationMinutes(lesson.timeInfo?.start, lesson.timeInfo?.end) || 0;
  const getTimeBeside = (source, other) => {
    const from = parseTimeToMinutes(other.timeInfo.start);
    return getRangeTime(from, from + (getLessonMinutes(source) || getLessonMinutes({ lesson: other })));
  };
  const getPointedLesson = (column, over) => (over ? (grid.days[column].lessons || []).find((lesson) => lesson.index === over.index) : null);
  const getDragTime = (source, rowIndex, column, start, over) => {
    if (rowIndex == null) return getRangeTime(start, start + getLessonMinutes(source));
    const row = rows[rowIndex];
    const other = getPointedLesson(column, over);
    if (!other || row.ownTime) return row;
    // Beside another class it takes the slot of that one, or starts with it when that one has a time of its own.
    if (other.slotNumber != null) return rows.find((item) => item.number === other.slotNumber) || row;
    return getTimeBeside(source, other);
  };
  const getTimeTarget = (time, first = false) => ({
    ...(time.number != null ? { slotNumber: time.number } : { startTime: time.start, endTime: time.end }), ...(first && { first }),
  });
  // Where the class would land: a faint copy of its card and the time it would take. A drag shows the card
  // itself drawn into the cell, so it asks for the time only.
  const renderGhost = (source, time, { timeOnly = false, length } = {}) => (
    <>
      {!timeOnly && <View pointerEvents="none" style={styles.ghostCard}>{renderMovingCard(source)}</View>}
      <View pointerEvents="none" style={[styles.ghostTime, { backgroundColor: themeColors.accentColor }]}>
        <Text numberOfLines={2} style={[styles.ghostTimeText, { color: themeColors.textOnAccent }]}>
          {time.ownTime ? cellLabels.anyTime : clock.range(time.start, time.end)}
        </Text>
        {!!length && <Text numberOfLines={1} style={[styles.ghostTimeText, { color: themeColors.textOnAccent }]}>{formatDurationLabel(length, lang)}</Text>}
      </View>
    </>
  );
  const anchorRow = rows.findIndex((row) => !row.ownTime);
  const anchorPlace = (place, rowIndex = anchorRow) => ({ ...placeInRow(place, rowIndex), rowIndex });
  // The place a class would take among others of a day.
  const getPlaceAmong = (lessons, { start, end }, { first = false, rowIndex } = {}) => {
    const added = { timeInfo: { start, end } };
    const places = getWeekGridDayPlaces(layout.axis, first ? [added, ...lessons] : [...lessons, added]);
    return anchorPlace(places.at(first ? 0 : -1), rowIndex);
  };
  const getTargetTime = (target) => (target.slotNumber != null
    ? rows.find((row) => row.number === target.slotNumber) : { start: target.startTime, end: target.endTime });
  // The class whose middle is pointed at trades places with the dragged one: where it stands and where it would go.
  const getSwapPartner = (source, column, over) => {
    const day = grid.days[column];
    const lesson = over?.zone === "over" && !isAdded(source) ? getPointedLesson(column, over) : null;
    const targets = lesson && getLessonSwapTargets?.(source, { date: day.date, lesson });
    const sourceDay = grid.days.find((item) => +item.date === +source.date);
    if (!targets || !sourceDay) return null;
    const times = { source: getTargetTime(targets.first), partner: getTargetTime(targets.second) };
    const stay = (item) => (item.lessons || []).filter((other) => other !== lesson && other !== source.lesson);
    const sameDay = day === sourceDay;
    const atSource = [...stay(sourceDay), ...(sameDay ? [{ timeInfo: times.source }] : [])];
    const atTarget = [...stay(day), ...(sameDay ? [{ timeInfo: times.partner }] : [])];
    if (getSharedTimeStatus(atSource, times.partner) === "full" || getSharedTimeStatus(atTarget, times.source) === "full") {
      return { full: true };
    }
    return {
      date: day.date,
      lesson,
      place: anchorPlace(lessonPlaces.get(lesson)),
      destination: getPlaceAmong(atSource, times.partner),
      target: getPlaceAmong(atTarget, times.source),
      traded: { ...lesson, slotNumber: times.partner.number ?? null, timeInfo: { start: times.partner.start, end: times.partner.end } },
    };
  };
  const getDragTarget = (source, rowIndex, column, start, over) => {
    if (!grid.days[column]) return "outside";
    const row = rowIndex == null ? null : rows[rowIndex];
    if (rowIndex != null && (!row || row.pastDayEnd)) return "outside";
    if (row?.ownTime) return "available";
    const added = isAdded(source);
    if (!added && row?.cells[column].includes(source.lesson)) return "source";
    const partner = getSwapPartner(source, column, over);
    if (partner) return partner.full ? "full" : "swap";
    const time = getDragTime(source, rowIndex, column, start, over);
    if (!added) {
      if (!dragCheck.current) return "blocked";
      const status = row && time === row
        ? checkCell(dragCheck.current, row, column) : dragCheck.current(grid.days[column].date, getTimeTarget(time));
      if (status !== "blocked") return status;
    }
    return sharedStatus(column, source, time) || (added ? "available" : "blocked");
  };
  const getTargetPlace = (source, rowIndex, column, start, status, over) => {
    const day = grid.days[column];
    if (!day) return null;
    if (status === "swap") return getSwapPartner(source, column, over).target;
    const time = getDragTime(source, rowIndex, column, start, over);
    if (status !== "beside" && rowIndex != null && time === rows[rowIndex]) return null;
    if (status === "full") return getPlaceAmong([], time);
    const others = (day.lessons || []).filter((lesson) => lesson !== source.lesson || isAdded(source));
    return getPlaceAmong(others, time, { first: over?.zone === "before", rowIndex: rowIndex ?? undefined });
  };
  const handleDrop = (source, rowIndex, column, start, over) => {
    const day = grid.days[column];
    if (!day) return;
    if (rowIndex != null && rows[rowIndex]?.ownTime) {
      askOwnTime(rowIndex, column, source);
      return;
    }
    const partner = getSwapPartner(source, column, over);
    if (partner?.full) return;
    if (partner) onLessonSwap?.(source, { date: partner.date, lesson: partner.lesson });
    else placeLesson(source, day.date, getTimeTarget(getDragTime(source, rowIndex, column, start, over), over?.zone === "before"));
  };
  // Free cells the mouse is drawn over become one class as long as their slots.
  const getSweep = (column, from, to) => {
    const marked = rows.slice(Math.min(from, to), Math.max(from, to) + 1);
    return grid.days[column] && marked.length && marked.every((row) => row.number != null && !row.pastDayEnd)
      ? { start: parseTimeToMinutes(marked[0].start), end: parseTimeToMinutes(marked.at(-1).end) } : null;
  };
  const handleSweep = (column, from, to) => {
    const { start, end } = getSweep(column, from, to);
    const time = getRangeTime(start, end);
    const { date } = grid.days[column];
    if (brush) placeLesson(brush, date, getTimeTarget(time));
    else onAddLesson(date, null, { start: time.start, end: time.end }, { beside: true });
  };
  const handleStretchPreview = (time) => {
    dragging.current = !!time;
    if (!time) draggedAt.current = Date.now();
    pointTime.current?.stretch(time && getRangeTime(time.start, time.end));
  };
  // A class stretched by its edge takes the slot whose time it now has, or a time of its own.
  const handleStretch = (source, start, end) => {
    const { timeInfo } = source.lesson;
    const time = getRangeTime(start, end);
    if (time.start !== timeInfo.start || time.end !== timeInfo.end) {
      onLessonResize?.(source, getTimeTarget(time));
    }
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
      scrollContainer = getScrollContainer(cell);
      return scrollContainer;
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
    dragCheck.current = active && getLessonMoveCheck && !isAdded(source) ? getLessonMoveCheck(source) : null;
    setDragSource(active ? source : null);
    if (active) onDragStart?.();
    else draggedAt.current = Date.now();
  };
  const renderTargetTime = (source, { rowIndex, column, start, end, over }) => renderGhost(source,
    end == null ? getDragTime(source, rowIndex, column, start, over) : { start: formatMinutesToTime(start), end: formatMinutesToTime(end) },
    { timeOnly: true, length: end == null ? undefined : end - start });
  const pastDayEndHint = grid.pastDayEndRow ? {
    title: cellLabels.pastDayEnd,
    message: t("schedule.week_grid.past_day_end", lang, { end: clock.time(grid.pastDayEndRow.end) }),
  } : null;
  const getTargetHint = (target) => {
    if (target?.status === "full") return { title: t("schedule.scope.time_full_title", lang), message: fullTimeMessage() };
    return target?.status === "outside" ? pastDayEndHint : null;
  };
  // Copying and pasting work on the cell under the mouse, or on the focused one, whichever was reached last.
  const pointCell = (cell) => {
    pointed.current = cell;
    const row = cell && rows[cell.rowIndex];
    pointTime.current?.hover(cell?.lesson || (row?.number != null && !row.pastDayEnd ? row : null));
    onPoint?.(cell && {
      date: grid.days[cell.column]?.date, lesson: cell.lesson,
      place: (source) => handlers.current.placeInCell(source, cell.rowIndex, cell.column, cell.lesson),
    });
  };
  handlers.current = {
    press: handleLessonPress,
    longPress: (date, selected) => onLessonEdit(date, selected),
    pressSlot: handleSlotPress,
    keyDown: handleCellKeyDown,
    menu: (event, date, lesson) => {
      event.preventDefault();
      onLessonMenu(date, lesson, getMenuAnchor(event));
    },
    point: (lesson) => {
      if (pointed.current) pointCell({ ...pointed.current, lesson });
      else pointTime.current?.hover(lesson);
    },
    pointCell,
    focusCell: (event, rowIndex, column) => {
      if (rows[rowIndex]) pointCell({ rowIndex, column, lesson: getFocusedLesson(event, rowIndex, column).lesson || null });
    },
    blurCell: (rowIndex, column) => {
      if (pointed.current?.rowIndex === rowIndex && pointed.current.column === column) pointCell(null);
    },
    placeInCell,
    renderBrushGhost: (rowIndex) => renderGhost(
      { ...brush, lesson: { ...brush.lesson, timeInfo: null } }, getCellTime(brush, rows[rowIndex]),
    ),
    renderMoveGhost: (rowIndex) => renderGhost(movingLesson, rows[rowIndex]),
    // A preview's card opens its details in place: the axis stretches around it instead of the card covering others.
    measure: ({ dayIndex }, { index }, height) => setContentHeights((heights) => {
      const key = `${dayIndex}:${index}`;
      const next = Math.ceil(height);
      return heights[key] === next ? heights : { ...heights, [key]: next };
    }),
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
  // The scroll view makes its first child sticky, so the day headers and the rows stay separate children: inside one
  // fragment they would both become that sticky child. The rows share a view of their own, which keeps the classes
  // stacked over them below the headers.
  const content = [
      <View key="days" accessibilityRole={table ? "row" : undefined} style={[styles.row, styles.headerRow, !embedded && styles.stickyHeaderRow,
        { backgroundColor: themeColors.backgroundColor }]}>
        <View accessibilityRole={table ? "columnheader" : undefined} style={styles.timeColumn}>
          {table && <Text style={[styles.slotNumber, { color: themeColors.textColor2 }]}>{t("share.time", lang)}</Text>}
          {showProgress && <ElapsedTime day={today} axis={layout.axis} themeColors={themeColors} lang={lang} />}
        </View>
        {grid.days.map((day) => (
          <DayHeader
            key={day.dayIndex}
            day={day}
            isToday={day === today}
            locale={locale}
            themeColors={themeColors}
            onPress={onDayPress}
            showDates={showDates}
            table={table}
            leaving={isLeavingDay(day)}
          />
        ))}
      </View>,
      <View key="rows" accessibilityRole={table ? "rowgroup" : undefined} dataSet={resizing ? GRID_RESIZING : undefined}
        style={[styles.rows, { paddingBottom: layout.tail }]}>
        <TimeMarks marks={marks} themeColors={themeColors} lang={lang} radius={radius} />
        {rows.map((row, rowIndex) => (
        <View key={row.key} accessibilityRole={table ? "row" : undefined}
          pointerEvents={isLeavingRow(row) ? "none" : undefined}
          dataSet={isLeavingRow(row) ? LEAVE_ROW : row.spare || row.pastDayEnd || row.ownTime ? APPEAR_ROW : undefined}
          // A class longer than its slot is drawn over the rows below the one it starts in.
          style={[styles.row, { height: rowHeights[rowIndex], marginTop: rowSizes[rowIndex].gap, zIndex: rows.length - rowIndex },
            row.pastDayEnd && pastHint && { zIndex: rows.length + 1 }]}>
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
          {!row.spare && !row.pastDayEnd && !row.ownTime && (
            <View pointerEvents="none" style={[styles.timeLine, { right: radius, backgroundColor: themeColors.textColor2 }]} />
          )}
          <RowTime row={row} low={rowHeights[rowIndex] < LOW_ROW_HEIGHT} table={table} labels={cellLabels} themeColors={themeColors} lang={lang} />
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
                today={day === today}
                labels={cellLabels}
                radius={radius}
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
                places={getCellPlaces(rowIndex, column)}
                resizeGate={resizeGate}
                onPastHint={setPastHint}
                brushed={editing && !!brush}
              />
            );
          })}
        </View>
        ))}
        {!movingLesson && !dragSource && <TimeGuide point={pointTime} rows={stayingRows} radius={radius} places={lessonPlaces}
          layout={layout} marks={marks} selected={editing ? null : openLesson} zIndex={rows.length + 2} themeColors={themeColors} />}
        {showProgress && <ProgressTrack day={today} layout={layout} zIndex={rows.length + 3} themeColors={themeColors} />}
      </View>,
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
      layout={layout}
      cards={dragCards}
      dayCount={grid.days.length}
      themeColors={themeColors}
      settling={settling}
      getTarget={getDragTarget}
      getTargetPlace={getTargetPlace}
      getTargetHint={getTargetHint}
      getSwapPartner={getSwapPartner}
      onDrop={handleDrop}
      onStretch={handleStretch}
      onStretchPreview={handleStretchPreview}
      copies={!!onLessonAdd}
      incoming={incoming}
      getSweep={getSweep}
      onSweep={onAddLesson ? handleSweep : undefined}
      onHoverRow={handleHoverRow}
      onReachEnd={showNextSpareRow}
      onDragChange={handleDragChange}
      renderCard={renderMovingCard}
      renderTime={renderTargetTime}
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
  rows: { gap: GRID_GAP, zIndex: 0 },
  row: { flexDirection: "row", gap: GRID_GAP },
  headerRow: { height: DAY_HEADER_HEIGHT, paddingTop: 6, paddingBottom: 4, zIndex: 2 },
  // The sticky row's fill reaches past the grid padding to the scroll view's edges, so over a gradient or a photo it
  // does not stop short of them; the days keep their place.
  stickyHeaderRow: { marginHorizontal: -GRID_PADDING, paddingHorizontal: GRID_PADDING },
  timeColumn: { width: TIME_COLUMN_WIDTH, justifyContent: "center", gap: 1, paddingRight: 4 },
  stackedTimeColumn: { justifyContent: "space-between", gap: 0 },
  marks: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  mark: { position: "absolute", left: 0, width: TIME_COLUMN_WIDTH, lineHeight: MARK_HEIGHT },
  // One line at the start of a slot is enough to follow a time across the week; it runs under the cards.
  timeLine: { position: "absolute", top: 0, left: TIME_COLUMN_WIDTH + GRID_GAP, height: 1, opacity: 0.18 },
  // Measured from the top of the whole week, day headers included, like the layout itself.
  guide: { position: "absolute", top: -DAY_HEADER_HEIGHT - GRID_GAP, right: 0, bottom: 0, left: 0 },
  guideBand: { position: "absolute", left: -GRID_GAP, right: 0, borderTopLeftRadius: 8, borderBottomLeftRadius: 8 },
  guideDays: {
    position: "absolute", left: TIME_COLUMN_WIDTH + GRID_GAP, right: 0,
    borderTopWidth: 1, borderBottomWidth: 1,
  },
  guideHours: {
    width: TIME_COLUMN_WIDTH + 2 * GRID_GAP, flex: 1,
    borderTopWidth: 1, borderBottomWidth: 1, borderLeftWidth: 3, borderTopLeftRadius: 8, borderBottomLeftRadius: 8,
  },
  coveredLabel: { position: "absolute", left: 0, width: TIME_COLUMN_WIDTH - 4 },
  guideTime: { position: "absolute", left: -4, paddingHorizontal: 4, borderRadius: 5, fontWeight: "700" },
  elapsedTime: { fontSize: 13, lineHeight: 18, fontWeight: "700", fontVariant: ["tabular-nums"] },
  progressTrack: { position: "absolute", left: TIME_COLUMN_WIDTH - 4, width: 4, borderRadius: 2 },
  progressFill: { borderRadius: 2 },
  progressDot: { position: "absolute", left: -4, marginTop: -6, width: 12, height: 12, borderRadius: 6, borderWidth: 2 },
  fold: { position: "absolute", left: 0, right: 0, flexDirection: "row", alignItems: "center", gap: GRID_GAP },
  foldLabel: { width: TIME_COLUMN_WIDTH },
  foldLine: { flex: 1, borderTopWidth: 1, borderStyle: "dashed" },
  slotNumber: { fontSize: 12, lineHeight: MARK_HEIGHT, fontWeight: "700" },
  slotTime: { fontSize: 12, lineHeight: MARK_HEIGHT, fontWeight: "600", fontVariant: ["tabular-nums"] },
  compactTime: { fontSize: 11, lineHeight: 13 },
  slotHint: { fontSize: 11, lineHeight: 14 },
  noSelect: { userSelect: "none" },
  dim: { opacity: DIM },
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
  cell: { flex: 1, minWidth: 0 },
  spareSlot: { flex: 1, borderWidth: 1.5, borderStyle: "dashed", opacity: 0.6 },
  previewSlot: { flex: 1, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderStyle: "dashed" },
  // Hovering a cell swaps its icon; a press that began on the old one would go with it.
  slotIcon: { pointerEvents: "none" },
  emptySlot: {
    flex: 1, borderWidth: 1.5, borderStyle: "dashed", borderColor: "transparent",
    alignItems: "center", justifyContent: "center",
  },
  targetSlot: { borderWidth: 2, borderStyle: "solid", overflow: "hidden" },
  blockedSlot: { opacity: 0.35 },
  pastDayEndSlot: { borderWidth: 1.5, opacity: 0.85 },
  ghostCard: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, opacity: 0.45 },
  // Half a column wide, a target breaks its time into two lines.
  ghostTime: { position: "absolute", right: 6, bottom: 6, maxWidth: "84%", borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 },
  ghostTimeText: { textAlign: "center", fontSize: 11, fontWeight: "700", fontVariant: ["tabular-nums"] },
  emptyWeek: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 },
  emptyTitle: { fontSize: 18, fontWeight: "600" },
  emptyButton: { minHeight: 44, paddingHorizontal: 20, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  emptyButtonText: { fontSize: 15, fontWeight: "700" },
});
