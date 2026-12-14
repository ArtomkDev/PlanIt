import React from "react";
import {
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import { CalendarDots, CheckSquare, Square } from "phosphor-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import BottomSheet, { SheetScrollView } from "../../../components/ui/BottomSheet";
import CloseButton from "../../../components/ui/CloseButton";
import MenuItem from "../../../components/ui/MenuItem";
import SelectionButton from "../../../components/ui/SelectionButton";
import Popover from "../../../components/ui/Popover";
import ScheduleIcon from "../../../components/ScheduleIcon";
import { getFittedSheetSnapPoints, getSafeBottomPadding, SHEET_HANDLE_HEIGHT } from "../../../config/layoutMetrics";
import themes, { getTextOnAccent } from "../../../config/themes";
import { CONTROL_HEIGHT, IOS_SHEET_HEADER, SURFACE } from "../../../config/uiTokens";
import { useScheduleData } from "../../../context/ScheduleProvider";
import { t } from "../../../utils/i18n";
import { triggerHaptic } from "../../../utils/haptics";
import { getScheduleDisplayName } from "../../../utils/scheduleDisplay";
import { uniqueIds } from "../../../utils/taskLessonLinking";
import {
  resolveScheduleColor,
  scheduleColorWithAlpha,
} from "../../../utils/scheduleColors";

const POPOVER_HEIGHT = 440;
const POPOVER_PADDING = 6;
const ROW_GAP = 2;
// Room for the popover's padding, its two actions and the two-line note under the list.
const ACTIONS_HEIGHT = CONTROL_HEIGHT.md + 6;
const NOTE_HEIGHT = 48;
const POPOVER_CHROME = POPOVER_PADDING * 2 + ACTIONS_HEIGHT + NOTE_HEIGHT;

export default function TaskScheduleFilterSheet({
  visible,
  onClose,
  selectedIds,
  onChange,
  activeScheduleId,
  presentation = "sheet",
  anchorRef,
}) {
  const { global, schedules, lang } = useScheduleData();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();

  const [mode, accent] = global?.theme || ["light", "blue"];
  const themeColors = themes.getColors(mode, accent);
  const selectedSet = new Set(uniqueIds(selectedIds));
  const allScheduleIds = schedules.map((item) => item.id).filter(Boolean);

  const commitSelection = (nextIds) => {
    const validIds = new Set(allScheduleIds);
    const next = uniqueIds(nextIds).filter((id) => validIds.has(id));
    const fallback = activeScheduleId && validIds.has(activeScheduleId)
      ? [activeScheduleId]
      : allScheduleIds.slice(0, 1);

    onChange(next.length > 0 ? next : fallback);
  };

  const toggleSchedule = (scheduleId) => {
    const nextSet = new Set(selectedSet);
    if (nextSet.has(scheduleId)) {
      triggerHaptic("toggleOff");
      nextSet.delete(scheduleId);
    } else {
      triggerHaptic("toggleOn");
      nextSet.add(scheduleId);
    }
    commitSelection(Array.from(nextSet));
  };

  const selectAll = () => {
    triggerHaptic("success");
    commitSelection(allScheduleIds);
  };

  const clearAll = () => {
    triggerHaptic("warning");
    commitSelection([]);
  };

  const handleClose = () => {
    triggerHaptic("sheetClose");
    onClose();
  };

  const scrollBottomPadding = getSafeBottomPadding(insets.bottom, 20, 16);
  const sheetSizing = getFittedSheetSnapPoints({
    contentHeight: SHEET_HANDLE_HEIGHT + 186 + schedules.length * 71 + scrollBottomPadding,
    windowHeight: height,
    topInset: insets.top,
    minHeight: 300,
  });
  const inline = presentation === "inline";
  const popover = presentation === "popover";
  const menuRows = inline || popover;
  const popoverHeight = Math.min(
    POPOVER_HEIGHT,
    POPOVER_CHROME + schedules.length * (CONTROL_HEIGHT.md + ROW_GAP),
  );
  // On iOS the sheet header floats over the list like the other sheets and carries the shortcuts, so its fade never covers them.
  const floatHeader = Platform.OS === "ios" && !menuRows;
  const sheetHeader = (
    <View style={styles.header}>
      <View style={[styles.headerIcon, { backgroundColor: themeColors.accentColor + "18" }]}>
        <CalendarDots size={23} color={themeColors.accentTextColor} weight="bold" />
      </View>
      <View style={styles.headerCopy}>
        <Text accessibilityRole="header" style={[styles.title, { color: themeColors.textColor }]}>
          {t("tasks.filter.title", lang)}
        </Text>
        <Text style={[styles.subtitle, { color: themeColors.textColor2 }]}>
          {t("tasks.filter.subtitle", lang)}
        </Text>
      </View>

      <CloseButton
        themeColors={themeColors}
        accessibilityLabel={t("common.close", lang)}
        onPress={handleClose}
        style={styles.closeButton}
      />
    </View>
  );
  const actions = (
    <View style={[styles.actionsRow, popover && styles.popoverActions]}>
      <TouchableOpacity
        activeOpacity={0.75}
        accessibilityRole="button"
        accessibilityLabel={t("tasks.filter.all", lang)}
        onPress={selectAll}
        style={[
          styles.actionButton,
          { backgroundColor: themeColors.accentColor + "18", borderColor: themeColors.accentColor + "40" },
        ]}
      >
        <Text style={[styles.actionText, { color: themeColors.accentTextColor }]}>
          {t("tasks.filter.all", lang)}
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        activeOpacity={0.75}
        accessibilityRole="button"
        accessibilityLabel={t("tasks.filter.clear", lang)}
        onPress={clearAll}
        style={[
          styles.actionButton,
          { backgroundColor: themeColors.backgroundColor4, borderColor: themeColors.borderColor },
        ]}
      >
        <Text style={[styles.actionText, { color: themeColors.textColor }]}>
          {t("tasks.filter.clear", lang)}
        </Text>
      </TouchableOpacity>
    </View>
  );
  const content = (
    <>
      {inline ? (
        <Text accessibilityRole="header" style={[styles.inlineTitle, { color: themeColors.textColor2 }]}>
          {t("tasks.filter.title", lang)}
        </Text>
      ) : !popover && !floatHeader && sheetHeader}
      {!inline && !floatHeader && actions}

      <SheetScrollView
        underHeader={floatHeader}
        style={styles.list}
        contentContainerStyle={menuRows ? styles.menuListContent : [styles.listContent, { paddingBottom: scrollBottomPadding }]}
        showsVerticalScrollIndicator={false}
      >
        {schedules.map((item) => {
          const isSelected = selectedSet.has(item.id);
          const name = getScheduleDisplayName(item, lang);
          const itemColor = resolveScheduleColor(item, themeColors.accentColor);

          if (menuRows) {
            return (
              <MenuItem
                key={item.id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: isSelected }}
                aria-checked={isSelected}
                label={name}
                themeColors={themeColors}
                onPress={() => toggleSchedule(item.id)}
                style={isSelected && { backgroundColor: scheduleColorWithAlpha(itemColor, 0.14) }}
                renderIcon={() => (
                  <ScheduleIcon
                    icon={item.icon}
                    name={name}
                    size={28}
                    iconSize={16}
                    backgroundColor={scheduleColorWithAlpha(itemColor, 0.16)}
                    color={itemColor}
                  />
                )}
              >
                {isSelected
                  ? <CheckSquare size={22} color={itemColor} weight="fill" />
                  : <Square size={22} color={themeColors.textColor2} weight="regular" />}
              </MenuItem>
            );
          }

          return (
            <SelectionButton
              key={item.id}
              accessibilityLabel={name}
              accessibilityState={{ checked: isSelected }}
              aria-checked={isSelected}
              onPress={() => toggleSchedule(item.id)}
              style={({ pressed }) => [
                styles.scheduleRow,
                {
                  backgroundColor: isSelected
                    ? scheduleColorWithAlpha(itemColor, 0.14)
                    : themeColors.backgroundColor4,
                  borderColor: isSelected ? itemColor : themeColors.borderColor,
                  opacity: pressed ? 0.75 : 1,
                },
              ]}
            >
              <ScheduleIcon
                icon={item.icon}
                name={name}
                backgroundColor={isSelected
                  ? itemColor
                  : scheduleColorWithAlpha(itemColor, 0.16)}
                color={isSelected ? getTextOnAccent(itemColor) : itemColor}
                style={styles.monogram}
              />

              <Text
                numberOfLines={1}
                style={[styles.scheduleName, { color: themeColors.textColor }]}
              >
                {name}
              </Text>

              {isSelected ? (
                <CheckSquare size={27} color={itemColor} weight="fill" />
              ) : (
                <Square size={27} color={themeColors.textColor2} weight="regular" />
              )}
            </SelectionButton>
          );
        })}

        {!inline && <Text style={[styles.fallbackNote, { color: themeColors.textColor2 }]}>
          {t("tasks.filter.active_fallback", lang)}
        </Text>}
      </SheetScrollView>
    </>
  );

  if (inline) return <View style={styles.inline}>{content}</View>;
  if (popover) {
    return (
      <Popover visible={visible} onClose={handleClose} anchorRef={anchorRef} width={SURFACE.popoverWidth.md} height={popoverHeight}
        themeColors={themeColors} accessibilityLabel={t("tasks.filter.title", lang)}>
        <View style={styles.popoverContent}>{content}</View>
      </Popover>
    );
  }
  return (
    <BottomSheet visible={visible} onClose={handleClose} snapPoints={sheetSizing.snapPoints} initialSnapIndex={sheetSizing.initialSnapIndex}
      maxWidth={640} backgroundColor={themeColors.backgroundColor2} handleColor={themeColors.textColor3}
      accessibilityLabel={t("tasks.filter.title", lang)} closeAccessibilityLabel={t("common.close", lang)}
      testID="task-schedule-filter-sheet" contentStyle={styles.sheetContent}
      header={floatHeader ? <View style={styles.floatingHeader}>{sheetHeader}{actions}</View> : undefined} floatingHeader={floatHeader}>
      {content}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  inline: { minHeight: 0, flexShrink: 1 },
  inlineTitle: { paddingHorizontal: 8, paddingBottom: 8, fontSize: 12, fontWeight: "700" },
  popoverContent: { flex: 1, minHeight: 0, padding: POPOVER_PADDING },
  popoverActions: { gap: 6, marginBottom: 6 },
  sheetContent: {
    paddingHorizontal: 16,
  },
  floatingHeader: {
    paddingHorizontal: 16,
  },
  header: {
    ...(Platform.OS === "ios" ? IOS_SHEET_HEADER.row : { flexDirection: "row" }),
    alignItems: "center",
    marginBottom: 14,
  },
  headerIcon: {
    display: Platform.OS === "ios" ? "none" : "flex",
    width: 40,
    height: 40,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 10,
  },
  headerCopy: {
    flex: 1,
  },
  title: {
    ...(Platform.OS === "ios" ? IOS_SHEET_HEADER.title : { fontSize: 22, fontWeight: "800" }),
    letterSpacing: 0,
  },
  subtitle: {
    fontSize: 13,
    marginTop: 3,
    fontWeight: "500",
  },
  closeButton: {
    marginLeft: Platform.OS === "ios" ? 0 : 12,
  },
  actionsRow: {
    flexDirection: "row",
    gap: 10,
    marginBottom: 14,
  },
  actionButton: {
    flex: 1,
    minHeight: CONTROL_HEIGHT.md,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  actionText: {
    fontSize: 14,
    fontWeight: "800",
  },
  list: {
    flex: 1,
  },
  listContent: {
    gap: 9,
    paddingBottom: 8,
  },
  menuListContent: {
    gap: ROW_GAP,
  },
  scheduleRow: {
    minHeight: 62,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
  },
  monogram: {
    marginRight: 12,
  },
  scheduleName: {
    flex: 1,
    fontSize: 16,
    fontWeight: "700",
    marginRight: 10,
  },
  fallbackNote: {
    fontSize: 12,
    lineHeight: 17,
    paddingHorizontal: 4,
    paddingTop: 4,
    fontWeight: "500",
  },
});
