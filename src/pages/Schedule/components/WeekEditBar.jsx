import React, { useEffect, useRef } from "react";
import { Animated, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { ArrowClockwise, ArrowCounterClockwise, Copy, Minus, Plus } from "phosphor-react-native";

import AppButton from "../../../components/ui/AppButton";
import IconButton from "../../../components/ui/IconButton";
import SubjectMark from "../../../components/SubjectMark";
import usePresence from "../../../hooks/usePresence";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";
import { DURATION, EXIT_DURATION } from "../../../config/motion";
import { CONTROL_HEIGHT, RADIUS, SPACE, TYPE } from "../../../config/uiTokens";
import { t } from "../../../utils/i18n";

const MARK_SIZE = 24;
// More subjects than fit on two lines scroll.
const LIST_HEIGHT = CONTROL_HEIGHT.compact * 2 + SPACE.sm;

// A subject to place in the week: dragged into a cell with the browser's own drag, or picked for the next clicks.
const SubjectChip = React.memo(function SubjectChip({ subject, schedule, count, selected, themeColors, lang, onPick, onCarry }) {
  const node = useRef(null);
  useEffect(() => {
    const element = node.current;
    if (!element?.addEventListener) return undefined;
    const handleStart = (event) => {
      event.dataTransfer.effectAllowed = "copy";
      event.dataTransfer.setData("text/plain", subject.name || "");
      onCarry(subject.id);
    };
    const handleEnd = () => onCarry(null);
    element.draggable = true;
    element.addEventListener("dragstart", handleStart);
    element.addEventListener("dragend", handleEnd);
    return () => {
      element.removeEventListener("dragstart", handleStart);
      element.removeEventListener("dragend", handleEnd);
    };
  }, [onCarry, subject.id, subject.name]);
  return (
    <Pressable
      ref={node}
      accessibilityRole="button"
      accessibilityLabel={count ? `${subject.name}, ${t("schedule.day_panel.classes", lang, { count })}` : subject.name}
      accessibilityState={{ selected }}
      aria-pressed={selected}
      onPress={() => onPick(selected ? null : subject.id)}
      style={({ hovered }) => [styles.chip, styles.grab, {
        backgroundColor: selected ? themeColors.accentSoft : hovered ? themeColors.hoverColor : themeColors.backgroundColor,
        borderColor: selected ? themeColors.accentColor : themeColors.borderColor,
      }]}
    >
      <SubjectMark subject={subject} schedule={schedule} size={MARK_SIZE} />
      <Text numberOfLines={1} style={[TYPE.label, styles.name, { color: selected ? themeColors.accentTextColor : themeColors.textColor }]}>{subject.name}</Text>
      {!!count && <Text style={[TYPE.caption, styles.count, { color: themeColors.textColor2 }]}>{count}</Text>}
    </Pressable>
  );
});

// Above the week while it is open for editing: what can be placed in it, and the last changes to undo. While the
// edit key opens the week for a moment (no `palette`) only the hint shows, so the week moves less. The bar keeps its
// own presence, so its exit renders only itself, and leaves floating over the week, which takes its room back at once.
export default React.memo(function WeekEditBar({
  shown, palette, schedule, counts, pickedSubjectId, copiedName, onPick, onCarry, canUndo, canRedo, onUndo, onRedo,
  zoom, onZoom, canZoomIn, canZoomOut, keyBindings, themeColors, lang,
}) {
  const reduceMotion = useReducedMotionPreference();
  const presence = usePresence(shown, { enterDuration: DURATION.slow, exitDuration: EXIT_DURATION.base, reduceMotion });
  const hasPalette = useRef(palette);
  if (shown) hasPalette.current = palette;
  if (!presence.mounted) return null;
  const subjects = hasPalette.current ? (schedule.subjects || []).filter((subject) => subject?.id && subject.name) : [];
  const pickedName = copiedName ?? subjects.find((subject) => subject.id === pickedSubjectId)?.name;
  const percent = t("schedule.week_grid.zoom_percent", lang, { value: zoom });
  const reset = t("settings.keyboard.actions.weekZoomReset", lang);
  const hint = pickedName ? t("schedule.week_grid.place_hint", lang, { name: pickedName })
    : t(subjects.length ? "schedule.week_grid.palette_hint" : "schedule.week_grid.edit_hint", lang);
  return (
    <Animated.View style={[styles.bar, !shown && styles.leaving, {
      backgroundColor: themeColors.backgroundColor2,
      opacity: presence.progress,
      transform: [{ translateY: presence.progress.interpolate({ inputRange: [0, 1], outputRange: [-SPACE.sm, 0] }) }],
    }]}>
      <View style={styles.header}>
        <Text accessibilityLiveRegion="polite" style={[TYPE.label, styles.hint, { color: themeColors.textColor2 }]}>{hint}</Text>
        <IconButton icon={Minus} size={CONTROL_HEIGHT.compact} iconSize={17} accessibilityLabel={t("settings.keyboard.actions.weekZoomOut", lang)}
          shortcut={keyBindings.weekZoomOut} disabled={!canZoomOut} onPress={() => onZoom(-1)} themeColors={themeColors} />
        <AppButton variant="ghost" label={percent} accessibilityLabel={`${reset}, ${percent}`}
          tooltip={`${reset} · ${t("schedule.week_grid.zoom_hint", lang)}`} shortcut={keyBindings.weekZoomReset}
          onPress={() => onZoom(0)} themeColors={themeColors} style={styles.zoom} />
        <IconButton icon={Plus} size={CONTROL_HEIGHT.compact} iconSize={17} accessibilityLabel={t("settings.keyboard.actions.weekZoomIn", lang)}
          shortcut={keyBindings.weekZoomIn} disabled={!canZoomIn} onPress={() => onZoom(1)} themeColors={themeColors} />
        <IconButton icon={ArrowCounterClockwise} size={CONTROL_HEIGHT.compact} accessibilityLabel={t("schedule.scope.undo", lang)}
          shortcut={keyBindings.undoChange} disabled={!canUndo} onPress={onUndo} themeColors={themeColors} />
        <IconButton icon={ArrowClockwise} size={CONTROL_HEIGHT.compact} accessibilityLabel={t("schedule.scope.redo", lang)}
          shortcut={keyBindings.redoChange} disabled={!canRedo} onPress={onRedo} themeColors={themeColors} />
      </View>
      {(subjects.length > 0 || copiedName != null) && (
        <ScrollView style={styles.list} contentContainerStyle={styles.chips}>
          {copiedName != null && (
            <Pressable accessibilityRole="button" accessibilityLabel={copiedName} accessibilityState={{ selected: true }} aria-pressed
              onPress={() => onPick(null)}
              style={[styles.chip, { backgroundColor: themeColors.accentSoft, borderColor: themeColors.accentColor }]}>
              <Copy size={18} color={themeColors.accentTextColor} weight="bold" />
              <Text numberOfLines={1} style={[TYPE.label, styles.name, { color: themeColors.accentTextColor }]}>{copiedName}</Text>
            </Pressable>
          )}
          {subjects.map((subject) => (
            <SubjectChip key={subject.id} subject={subject} schedule={schedule} count={counts.get(subject.id) || 0}
              selected={copiedName == null && subject.id === pickedSubjectId} themeColors={themeColors} lang={lang}
              onPick={onPick} onCarry={onCarry} />
          ))}
        </ScrollView>
      )}
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  bar: { paddingHorizontal: SPACE.md, paddingVertical: SPACE.xs, gap: SPACE.xs },
  leaving: { position: "absolute", top: 0, left: 0, right: 0, zIndex: 5 },
  header: { flexDirection: "row", alignItems: "center", gap: SPACE.xs },
  hint: { flex: 1, paddingLeft: SPACE.xs },
  zoom: { minHeight: CONTROL_HEIGHT.compact, width: 60, paddingHorizontal: SPACE.xs, borderRadius: RADIUS.control },
  list: { flexGrow: 0, maxHeight: LIST_HEIGHT },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: SPACE.sm, paddingBottom: SPACE.xs },
  chip: {
    height: CONTROL_HEIGHT.compact, maxWidth: 240, flexDirection: "row", alignItems: "center", gap: SPACE.sm,
    paddingLeft: 6, paddingRight: SPACE.md, borderRadius: RADIUS.control, borderWidth: 1,
  },
  grab: Platform.OS === "web" ? { cursor: "grab", userSelect: "none" } : {},
  name: { flexShrink: 1 },
  count: { fontVariant: ["tabular-nums"] },
});
