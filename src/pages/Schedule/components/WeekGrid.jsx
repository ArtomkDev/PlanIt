import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, Platform, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Plus } from "phosphor-react-native";

import LessonCard, { LessonCardPure } from "./LessonCard";
import { DayScheduleProvider } from "../../../context/DayScheduleProvider";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";
import { CURVES, DURATION } from "../../../config/motion";
import { getWeekGridRowTime } from "../../../utils/scheduleWeekGrid";
import { t } from "../../../utils/i18n";
import {
  DAY_HEADER_HEIGHT, GRID_GAP, GRID_PADDING, MIN_ROW_HEIGHT, TIME_COLUMN_WIDTH, getWeekGridRowHeights,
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

function DayHeader({ day, isToday, locale, themeColors, onPress, showDates, table }) {
  const weekday = capitalize(day.date.toLocaleDateString(locale, { weekday: table ? "long" : "short" }));
  const label = capitalize(day.date.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" }));
  const Container = onPress ? Pressable : View;
  return (
    <Container
      accessibilityRole={onPress ? "button" : table ? "columnheader" : undefined}
      accessibilityLabel={showDates ? label : undefined}
      onPress={onPress ? () => onPress(day.date) : undefined}
      style={onPress ? ({ hovered }) => [styles.dayHeader, isToday && [styles.todayHeader, { borderBottomColor: themeColors.accentColor }], {
        backgroundColor: hovered ? themeColors.backgroundColor2 : "transparent",
      }] : [styles.dayHeader, isToday && [styles.todayHeader, { borderBottomColor: themeColors.accentColor }]]}
    >
      <Text numberOfLines={1} style={[styles.dayName, { color: isToday ? themeColors.accentTextColor : themeColors.textColor2 }]}>{weekday}</Text>
      {showDates && <Text style={[styles.dayNumber, { color: isToday ? themeColors.accentTextColor : themeColors.textColor }]}>
        {day.date.getDate()}
      </Text>}
    </Container>
  );
}

// While a class is being moved, a free cell is a target: it shows where the class would land as it is pointed at.
function EmptySlot({ label, idleLabel, themeColors, onPress, moving, renderGhost }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ hovered, focused }) => [
        styles.emptySlot,
        moving && { borderColor: themeColors.accentColor, backgroundColor: themeColors.accentColorLight },
        (hovered || focused) && (moving
          ? [styles.targetSlot, { borderColor: themeColors.accentColor, backgroundColor: themeColors.accentSubtle }]
          : { borderColor: themeColors.borderColor, backgroundColor: themeColors.backgroundColor2 }),
      ]}
    >
      {({ hovered, focused }) => (hovered || focused) ? (moving ? renderGhost() : <Plus size={18} color={themeColors.textColor2} weight="bold" />)
        : !!idleLabel && <Text numberOfLines={2} style={[styles.idleLabel, { color: themeColors.textColor3 || themeColors.textColor2 }]}>{idleLabel}</Text>}
    </Pressable>
  );
}

// Opening a panel renders the grid two or three times; a card keeps its props through those renders, so its
// handlers come through a ref the grid refreshes, and only a card whose class or state changed renders again.
const WeekLessonCard = React.memo(function WeekLessonCard({
  lesson, date, handlers, editable, taskCount, decorationsReady,
}) {
  return (
    <LessonCard
      lesson={lesson}
      compact
      taskCount={taskCount}
      decorationsReady={decorationsReady}
      onPress={(selected, event) => handlers.current.press(date, selected, event)}
      onLongPress={editable ? (selected) => handlers.current.longPress(date, selected) : undefined}
    />
  );
});

export default function WeekGrid({
  grid,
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
  const [viewportHeight, setViewportHeight] = useState(0);
  const cellRefs = useRef(new Map());
  const cardHandlers = useRef(null);
  const firstClick = useRef(null);
  const dragging = useRef(false);
  const draggedAt = useRef(-Infinity);
  const reduceMotion = useReducedMotionPreference();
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
  // The frame clips the slide, so a neighbouring panel or cycle week is never covered.
  const stepFrame = (content) => (
    <View style={[styles.stepClip, !embedded && styles.fill]}>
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
  // While a class is dragged the grid offers the slots below its last row, one more each time the last is reached.
  const [spareCount, setSpareCount] = useState(0);
  const rows = useMemo(() => (spareCount ? [...grid.rows, ...(grid.spareRows || []).slice(0, spareCount)] : grid.rows),
    [grid.rows, grid.spareRows, spareCount]);
  const locale = t("locale", lang);
  const dayLabels = grid.days.map(({ date }) => date.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" }));
  const todayKey = new Date().toDateString();
  const selectedKey = selectedLesson ? `${selectedLesson.date.toDateString()}:${selectedLesson.index}` : null;
  const baseHeights = getWeekGridRowHeights(viewportHeight, grid.rows);
  const rowHeights = [...baseHeights, ...Array(rows.length - grid.rows.length).fill(baseHeights[baseHeights.length - 1])];
  // A day without classes says so once, in its first slot, instead of showing a blank column.
  const emptyDays = grid.days.map((_, column) => grid.rows.every((row) => row.cells[column].length === 0));
  const noClassesLabel = t("schedule.day_schedule.no_classes", lang);
  const newLessonLabel = t("schedule.lesson_editor.new_lesson", lang);
  const customTimeLabel = t("share.preview_custom_time", lang);
  const isWeb = Platform.OS === "web";
  const table = isWeb && !!renderLesson;
  // The drag layer loads only where classes can move, so previews keep a plain grid.
  const drag = !embedded && onLessonDrop ? require("./LessonDragLayer") : null;
  const pressBelongsToDrag = () => dragging.current || Date.now() - draggedAt.current < CLICK_AFTER_DRAG;

  const getMoveStatus = (rowIndex, column) => {
    if (!moveCheck) return null;
    const row = rows[rowIndex];
    return row.cells[column].length ? null : moveCheck(grid.days[column].date, getWeekGridRowTime(row));
  };
  const useEmptySlot = (date, row) => (movingLesson
    ? onLessonDrop(movingLesson, date, getWeekGridRowTime(row))
    : onAddLesson(date, row.number, row.number == null ? { start: row.start, end: row.end } : undefined));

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
  const handleSlotPress = (date, row, event) => {
    if (getClicks(event) >= 2) editFirstClicked();
    else useEmptySlot(date, row);
  };
  cardHandlers.current = {
    press: handleLessonPress,
    longPress: (date, selected) => onLessonEdit(date, selected),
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
      if (onAddLesson) useEmptySlot(date, row);
    } else if (letter === "KeyE" && lesson) {
      onLessonEdit(date, lesson);
    } else if (event.key === "Delete" && !event.shiftKey && lesson) {
      onLessonDelete(date, lesson);
    } else if ((event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) && lesson) {
      onLessonMenu(date, lesson, getElementAnchor(event.target));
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
  // Where the class would land: a faint copy of its card and the time it would take.
  const renderGhost = (source, rowIndex) => {
    const row = rows[rowIndex];
    return (
      <>
        <View pointerEvents="none" style={styles.ghostCard}>{renderMovingCard(source)}</View>
        <View pointerEvents="none" style={[styles.ghostTime, { backgroundColor: themeColors.accentColor }]}>
          <Text numberOfLines={1} style={[styles.ghostTimeText, { color: themeColors.textOnAccent }]}>{`${row.start} – ${row.end}`}</Text>
        </View>
      </>
    );
  };
  // A cell with one class takes the dragged one in exchange; its own cell and a crowded cell do not.
  const getSwapPartner = (rowIndex, column) => {
    const lessons = rows[rowIndex].cells[column];
    return lessons.length === 1 ? { date: grid.days[column].date, lesson: lessons[0] } : null;
  };
  const getDragTarget = (source, rowIndex, column) => {
    const lessons = rows[rowIndex].cells[column];
    if (lessons.length) {
      if (lessons.includes(source.lesson)) return "source";
      const partner = getSwapPartner(rowIndex, column);
      return partner && swapCheck.current?.(partner) ? "swap" : "blocked";
    }
    return dragCheck.current?.(grid.days[column].date, getWeekGridRowTime(rows[rowIndex])) ?? "blocked";
  };
  const handleDrop = (source, rowIndex, column) => {
    const partner = getSwapPartner(rowIndex, column);
    if (partner) onLessonSwap(source, partner);
    else onLessonDrop(source, grid.days[column].date, getWeekGridRowTime(rows[rowIndex]));
  };
  const handleHoverRow = (rowIndex) => {
    if (rowIndex != null && rowIndex >= rows.length - 1) setSpareCount((count) => Math.min(count + 1, grid.spareRows?.length || 0));
  };
  // One check per drag: the class leaves its place once and every cell it passes is judged against that.
  const handleDragChange = (active, source) => {
    dragging.current = active;
    dragCheck.current = active && getLessonMoveCheck ? getLessonMoveCheck(source) : null;
    swapCheck.current = active && getLessonSwapCheck ? getLessonSwapCheck(source) : null;
    setSpareCount(active ? 1 : 0);
    if (!active) draggedAt.current = Date.now();
  };

  if (!grid.rows.length) {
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
          <Text style={[styles.emptyButtonText, { color: themeColors.textOnAccent }]}>{newLessonLabel}</Text>
        </TouchableOpacity>}
      </View>
    );
  }

  const scrollProps = {
    accessibilityRole: table ? "table" : undefined,
    accessibilityLabel,
    style: styles.scroll,
    contentContainerStyle: styles.content,
    stickyHeaderIndices: [0],
    // Rows follow the height only; a panel pushing the grid narrower must not render it again.
    onLayout: (event) => {
      const height = Math.round(event.nativeEvent.layout.height);
      if (height !== viewportHeight) setViewportHeight(height);
    },
  };
  // The scroll view makes its first child sticky, so the day headers and each row stay separate children: inside
  // one fragment they would all become that sticky child, and the rows would lose the gap between them.
  const content = [
      <View key="days" accessibilityRole={table ? "row" : undefined} style={[styles.row, styles.headerRow, { backgroundColor: themeColors.backgroundColor }]}>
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
          />
        ))}
      </View>,
      ...rows.map((row, rowIndex) => (
        <View key={row.key} accessibilityRole={table ? "row" : undefined} style={[styles.row, embedded ? { minHeight: MIN_ROW_HEIGHT } : { height: rowHeights[rowIndex] }]}>
          <View accessibilityRole={table ? "rowheader" : undefined} style={styles.timeColumn}>
            <Text style={[styles.slotNumber, { color: row.number != null ? themeColors.textColor : themeColors.textColor2 }]} numberOfLines={1}>
              {row.number != null ? t("schedule.lesson_editor.slot_number", lang, { number: row.number }) : customTimeLabel}
            </Text>
            <Text style={[styles.slotTime, { color: themeColors.textColor2 }]}>{row.start}</Text>
            <Text style={[styles.slotTime, { color: themeColors.textColor3 || themeColors.textColor2 }]}>{row.end}</Text>
          </View>
          {row.cells.map((lessons, column) => {
            const day = grid.days[column];
            const cellKey = `${rowIndex}:${column}`;
            const slotLabel = `${movingLesson ? t("schedule.week_grid.move_here", lang) : newLessonLabel}, ${dayLabels[column]}, ${row.start}`;
            const freeLabel = table && !lessons.length
              ? `${capitalize(day.date.toLocaleDateString(locale, { weekday: "long" }))}, ${row.start} – ${row.end}, ${t("share.preview_free", lang)}`
              : undefined;
            const moveStatus = getMoveStatus(rowIndex, column);
            const slot = row.spare ? (
              <View style={[styles.spareSlot, { borderColor: themeColors.borderColor }]} />
            ) : moveStatus === "available" ? (
              <EmptySlot label={slotLabel} themeColors={themeColors} moving renderGhost={() => renderGhost(movingLesson, rowIndex)}
                onPress={(event) => handleSlotPress(day.date, row, event)} />
            ) : moveStatus === "blocked" ? (
              <View style={[styles.emptySlot, styles.blockedSlot, { borderColor: themeColors.dangerColor }]} />
            ) : !movingLesson && onAddLesson && !row.blocked?.[column] ? (
              <EmptySlot label={slotLabel} idleLabel={rowIndex === 0 && emptyDays[column] ? noClassesLabel : undefined}
                themeColors={themeColors} onPress={(event) => handleSlotPress(day.date, row, event)} />
            ) : embedded && <View style={[styles.previewSlot, { borderColor: themeColors.borderColor }]} />;
            return (
              <DayScheduleProvider key={day.dayIndex} date={day.date}>
                <View
                  accessibilityRole={table ? "cell" : undefined}
                  accessibilityLabel={freeLabel}
                  ref={(node) => (node ? cellRefs.current.set(cellKey, node) : cellRefs.current.delete(cellKey))}
                  style={[styles.cell, showDates && day.date.toDateString() === todayKey && {
                    backgroundColor: themeColors.accentColor + '0D', borderRadius: 14,
                  }]}
                  onKeyDown={isWeb && onLessonPress ? (event) => handleCellKeyDown(event, rowIndex, column) : undefined}
                >
                  {lessons.length > 0 ? lessons.map((lesson, index) => {
                    const cardStyle = [
                      styles.lessonSlot,
                      (selectedKey === `${day.date.toDateString()}:${lesson.index}`
                        || (movingLesson?.lesson === lesson && +movingLesson.date === +day.date)) && {
                        outlineColor: themeColors.accentColor, outlineStyle: "solid", outlineWidth: 2, outlineOffset: 2,
                      },
                    ];
                    const openMenu = isWeb && onLessonMenu ? (event) => {
                      event.preventDefault();
                      onLessonMenu(day.date, lesson, getMenuAnchor(event));
                    } : undefined;
                    const card = renderLesson ? renderLesson(lesson, day, index) : previewSchedule ? (
                      <LessonCardPure lesson={lesson} schedule={previewSchedule} lang={lang} isDark={isDark}
                        compact decorationsReady={false} />
                    ) : <WeekLessonCard
                      lesson={lesson}
                      date={day.date}
                      handlers={cardHandlers}
                      // Where cards can be dragged a long press lifts the card; double click, E, the menu and the
                      // panel still edit it.
                      editable={!!onLessonEdit && !drag}
                      taskCount={getLessonTaskCount?.(lesson, day.date) ?? 0}
                      decorationsReady={rowHeights[rowIndex] >= 90}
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
              </DayScheduleProvider>
            );
          })}
        </View>
      )),
  ];

  if (embedded) return stepFrame(<View style={styles.content}>{content}</View>);
  if (!drag) return stepFrame(<ScrollView {...scrollProps}>{content}</ScrollView>);
  return stepFrame(
    <drag.LessonDragArea
      rowHeights={rowHeights}
      dayCount={grid.days.length}
      themeColors={themeColors}
      getTarget={getDragTarget}
      getSwapPartner={getSwapPartner}
      onDrop={handleDrop}
      onHoverRow={handleHoverRow}
      onDragChange={handleDragChange}
      renderCard={renderMovingCard}
      renderGhost={renderGhost}
      scrollProps={scrollProps}
    >
      {content}
    </drag.LessonDragArea>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  stepClip: { overflow: "hidden" },
  scroll: { flex: 1 },
  content: { padding: GRID_PADDING, paddingTop: 0, gap: GRID_GAP },
  row: { flexDirection: "row", gap: GRID_GAP },
  headerRow: { height: DAY_HEADER_HEIGHT, paddingTop: 6, paddingBottom: 4, zIndex: 2 },
  timeColumn: { width: TIME_COLUMN_WIDTH, justifyContent: "center", gap: 1, paddingRight: 4 },
  slotNumber: { fontSize: 12, fontWeight: "700" },
  slotTime: { fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] },
  dayHeader: { flex: 1, minWidth: 0, borderRadius: 12, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  dayName: { fontSize: 12, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.3 },
  dayNumber: { fontSize: 17, fontWeight: "800", fontVariant: ["tabular-nums"] },
  idleLabel: { fontSize: 12, fontWeight: "600", textAlign: "center", paddingHorizontal: 6 },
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
  ghostCard: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, opacity: 0.45 },
  ghostTime: { position: "absolute", right: 6, bottom: 6, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 },
  ghostTimeText: { fontSize: 11, fontWeight: "700", fontVariant: ["tabular-nums"] },
  emptyWeek: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 },
  emptyTitle: { fontSize: 18, fontWeight: "600" },
  emptyButton: { minHeight: 44, paddingHorizontal: 20, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  emptyButtonText: { fontSize: 15, fontWeight: "700" },
});
