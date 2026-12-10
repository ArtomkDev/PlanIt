import React from "react";
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import {
  ArrowDown,
  ArrowUp,
  CalendarBlank,
  Check,
  Clock,
  Faders,
  Link as LinkIcon,
  Paperclip,
  SortAscending,
  Tag,
} from "phosphor-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import BottomSheet, { SheetScrollView } from "../../../components/ui/BottomSheet";
import AppButton, { getInteractionStyle, WEB_TRANSITION } from "../../../components/ui/AppButton";
import AppSwitch from "../../../components/ui/AppSwitch";
import CloseButton from "../../../components/ui/CloseButton";
import { getIconComponent } from "../../../config/subjectIcons";
import {
  getFittedSheetSnapPoints,
  getSafeBottomPadding,
  SHEET_HANDLE_HEIGHT,
} from "../../../config/layoutMetrics";
import themes from "../../../config/themes";
import { CONTROL_HEIGHT, RADIUS } from "../../../config/uiTokens";
import { useBottomSheetPresentation } from "../../../context/BottomSheetPresentationContext";
import { triggerHaptic } from "../../../utils/haptics";
import { t } from "../../../utils/i18n";
import { scheduleColorWithAlpha } from "../../../utils/scheduleColors";
import {
  DEFAULT_TASK_VIEW_PREFERENCES,
  hasActiveTaskViewCustomization,
  NO_SUBJECT_FILTER_KEY,
} from "../../../utils/taskViewFilter";

const SORT_ITEMS = [
  { id: "date_asc", labelKey: "tasks.view.sort_date_asc", Icon: ArrowUp },
  { id: "date_desc", labelKey: "tasks.view.sort_date_desc", Icon: ArrowDown },
  { id: "created_desc", labelKey: "tasks.view.sort_created_desc", Icon: Clock },
  { id: "created_asc", labelKey: "tasks.view.sort_created_asc", Icon: Clock },
  { id: "subject_asc", labelKey: "tasks.view.sort_subject_asc", Icon: SortAscending },
];

const GROUP_ITEMS = [
  { id: "date", labelKey: "tasks.view.group_date" },
  { id: "subject", labelKey: "tasks.view.group_subject" },
  { id: "schedule", labelKey: "tasks.view.group_schedule" },
  { id: "none", labelKey: "tasks.view.group_none" },
];

const TIMEFRAME_ITEMS = [
  { id: "all", labelKey: "tasks.view.timeframe_all" },
  { id: "today", labelKey: "tasks.view.timeframe_today" },
  { id: "upcoming", labelKey: "tasks.view.timeframe_upcoming" },
  { id: "past", labelKey: "tasks.view.timeframe_past" },
];

function OptionChip({
  label,
  selected,
  onPress,
  themeColors,
  accentColor,
  Icon,
  dotColor,
  multi = false,
}) {
  const chipAccent = accentColor || themeColors.accentColor;
  const activeBorder = scheduleColorWithAlpha(chipAccent, 0.45);
  const activeBackground = scheduleColorWithAlpha(chipAccent, 0.16);
  const activeTextColor = accentColor ? themeColors.textColor : themeColors.accentTextColor;

  return (
    <Pressable
      accessibilityRole={multi ? "checkbox" : "radio"}
      accessibilityState={multi ? { checked: selected } : { selected }}
      aria-checked={multi ? selected : undefined}
      aria-pressed={!multi ? selected : undefined}
      onPress={onPress}
      style={({ hovered, pressed }) => [
        styles.chip,
        {
          backgroundColor: selected ? activeBackground : themeColors.backgroundColor2,
          borderColor: selected ? activeBorder : themeColors.borderColor,
        },
        WEB_TRANSITION,
        !selected && getInteractionStyle({ hovered, pressed, hoverColor: themeColors.hoverColor }),
      ]}
    >
      {dotColor ? (
        <View style={[styles.chipDot, { backgroundColor: dotColor }]} />
      ) : Icon ? (
        <Icon
          size={15}
          color={selected ? activeTextColor : themeColors.textColor2}
          weight={selected ? "bold" : "regular"}
        />
      ) : null}
      <Text
        numberOfLines={1}
        style={[
          styles.chipText,
          { color: selected ? activeTextColor : themeColors.textColor },
        ]}
      >
        {label}
      </Text>
      {selected && multi && (
        <Check size={14} color={activeTextColor} weight="bold" />
      )}
    </Pressable>
  );
}

export default function TaskViewOptionsSheet({
  visible,
  onClose,
  preferences = DEFAULT_TASK_VIEW_PREFERENCES,
  onUpdate,
  onReset,
  subjectOptions = [],
  showScheduleGroup = false,
  visibleCount = 0,
  totalCount = 0,
  themeColors,
  lang,
}) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { usesDialogs } = useBottomSheetPresentation();
  const selectedSubjects = new Set(preferences.subjectKeys || []);
  const hasCustomization = hasActiveTaskViewCustomization(preferences);
  const footerBottomPadding = usesDialogs ? 16 : getSafeBottomPadding(insets.bottom, 16, 10);
  const groupItems = showScheduleGroup
    ? GROUP_ITEMS
    : GROUP_ITEMS.filter((item) => item.id !== "schedule");

  const estimatedContentHeight = SHEET_HANDLE_HEIGHT
    + 520
    + (subjectOptions.length > 0 ? Math.min(180, Math.ceil(subjectOptions.length / 2) * 44 + 44) : 0)
    + footerBottomPadding;
  const sheetSizing = getFittedSheetSnapPoints({
    contentHeight: estimatedContentHeight,
    windowHeight: height,
    topInset: insets.top,
    minHeight: 380,
    initialMaxRatio: 1,
  });

  const handleClose = () => {
    triggerHaptic("sheetClose");
    onClose?.();
  };

  const selectOption = (patch) => {
    triggerHaptic("selection");
    onUpdate?.(patch);
  };

  const selectSort = (sortBy) => {
    const patch = { sortBy };
    if ((sortBy === "created_desc" || sortBy === "created_asc") && preferences.groupBy === "date") {
      patch.groupBy = "none";
    } else if (sortBy === "subject_asc" && preferences.groupBy === "date") {
      patch.groupBy = "subject";
    } else if (
      (sortBy === "date_asc" || sortBy === "date_desc")
      && (preferences.sortBy === "created_desc" || preferences.sortBy === "created_asc")
      && preferences.groupBy === "none"
    ) {
      patch.groupBy = "date";
    }
    selectOption(patch);
  };

  const toggleSubject = (key) => {
    const next = new Set(selectedSubjects);
    if (next.has(key)) {
      triggerHaptic("toggleOff");
      next.delete(key);
    } else {
      triggerHaptic("toggleOn");
      next.add(key);
    }
    onUpdate?.({ subjectKeys: Array.from(next) });
  };

  const handleReset = () => {
    triggerHaptic("warning");
    onReset?.();
  };

  const footer = (
    <View
      style={[
        styles.footer,
        {
          backgroundColor: themeColors.backgroundColor,
          borderTopColor: themeColors.borderColor,
          paddingBottom: footerBottomPadding,
        },
      ]}
    >
      {hasCustomization && (
        <AppButton
          variant="secondary"
          label={t("tasks.view.reset", lang)}
          themeColors={themeColors}
          onPress={handleReset}
          style={styles.resetButton}
        />
      )}
      <AppButton
        variant="primary"
        label={t("common.done", lang)}
        themeColors={themeColors}
        onPress={handleClose}
        style={styles.doneButton}
      />
    </View>
  );

  return (
    <BottomSheet
      visible={visible}
      onClose={handleClose}
      snapPoints={sheetSizing.snapPoints}
      initialSnapIndex={sheetSizing.initialSnapIndex}
      enableDynamicSizing={false}
      backgroundColor={themeColors.backgroundColor}
      borderColor={themeColors.borderColor}
      handleColor={themeColors.textColor3}
      dialogMaxWidth={520}
      accessibilityLabel={t("tasks.view.title", lang)}
      closeAccessibilityLabel={t("common.close", lang)}
      testID="task-view-options-sheet"
      contentStyle={styles.sheetContent}
    >
      <View style={[styles.header, { borderBottomColor: themeColors.borderColor }]}>
        <View style={[styles.headerIcon, { backgroundColor: themeColors.accentColor + "18" }]}>
          <Faders size={22} color={themeColors.accentTextColor} weight="bold" />
        </View>
        <View style={styles.headerCopy}>
          <Text style={[styles.title, { color: themeColors.textColor }]} numberOfLines={1}>
            {t("tasks.view.title", lang)}
          </Text>
          <Text style={[styles.subtitle, { color: themeColors.textColor2 }]} numberOfLines={1}>
            {t("tasks.view.showing_count", lang, {
              visible: String(visibleCount),
              total: String(totalCount),
            })}
          </Text>
        </View>
        <CloseButton
          themeColors={themeColors}
          accessibilityLabel={t("common.close", lang)}
          onPress={handleClose}
          style={styles.closeButton}
        />
      </View>

      <SheetScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: themeColors.textColor2 }]}>
            {t("tasks.view.sort_section", lang)}
          </Text>
          <View style={styles.chipsWrap}>
            {SORT_ITEMS.map(({ id, labelKey, Icon }) => (
              <OptionChip
                key={id}
                label={t(labelKey, lang)}
                selected={preferences.sortBy === id}
                onPress={() => selectSort(id)}
                themeColors={themeColors}
                Icon={Icon}
              />
            ))}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: themeColors.textColor2 }]}>
            {t("tasks.view.group_section", lang)}
          </Text>
          <View style={styles.chipsWrap}>
            {groupItems.map(({ id, labelKey }) => (
              <OptionChip
                key={id}
                label={t(labelKey, lang)}
                selected={preferences.groupBy === id}
                onPress={() => selectOption({ groupBy: id })}
                themeColors={themeColors}
              />
            ))}
          </View>
        </View>

        <View
          style={[
            styles.toggleRow,
            {
              backgroundColor: themeColors.backgroundColor2,
              borderColor: themeColors.borderColor,
            },
          ]}
        >
          <Text style={[styles.toggleLabel, { color: themeColors.textColor }]}>
            {t("tasks.view.completed_at_bottom", lang)}
          </Text>
          <AppSwitch
            value={preferences.completedAtBottom}
            onValueChange={(nextValue) => {
              triggerHaptic(nextValue ? "toggleOn" : "toggleOff");
              onUpdate?.({ completedAtBottom: nextValue });
            }}
            themeColors={themeColors}
            accessibilityLabel={t("tasks.view.completed_at_bottom", lang)}
          />
        </View>

        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: themeColors.textColor2 }]}>
            {t("tasks.view.timeframe_section", lang)}
          </Text>
          <View style={styles.chipsWrap}>
            {TIMEFRAME_ITEMS.map(({ id, labelKey }) => (
              <OptionChip
                key={id}
                label={t(labelKey, lang)}
                selected={preferences.timeframe === id}
                onPress={() => selectOption({ timeframe: id })}
                themeColors={themeColors}
                Icon={id === "all" ? undefined : CalendarBlank}
              />
            ))}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: themeColors.textColor2 }]}>
            {t("tasks.view.content_section", lang)}
          </Text>
          <View style={styles.chipsWrap}>
            <OptionChip
              label={t("tasks.view.only_with_attachments", lang)}
              selected={preferences.onlyWithAttachments}
              onPress={() => {
                const next = !preferences.onlyWithAttachments;
                triggerHaptic(next ? "toggleOn" : "toggleOff");
                onUpdate?.({ onlyWithAttachments: next });
              }}
              themeColors={themeColors}
              Icon={Paperclip}
              multi
            />
            <OptionChip
              label={t("tasks.view.only_with_links", lang)}
              selected={preferences.onlyWithLinks}
              onPress={() => {
                const next = !preferences.onlyWithLinks;
                triggerHaptic(next ? "toggleOn" : "toggleOff");
                onUpdate?.({ onlyWithLinks: next });
              }}
              themeColors={themeColors}
              Icon={LinkIcon}
              multi
            />
          </View>
        </View>

        {subjectOptions.length > 0 && (
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: themeColors.textColor2 }]}>
              {t("tasks.view.subjects_section", lang)}
            </Text>
            <View style={styles.chipsWrap}>
              {subjectOptions.map((option) => {
                const SubjectIcon = option.key === NO_SUBJECT_FILTER_KEY
                  ? Tag
                  : getIconComponent(option.icon);
                const resolvedColor = option.color
                  ? (themes.accentColors[option.color] || option.color)
                  : null;
                return (
                  <OptionChip
                    key={option.key}
                    label={option.label}
                    selected={selectedSubjects.has(option.key)}
                    onPress={() => toggleSubject(option.key)}
                    themeColors={themeColors}
                    accentColor={resolvedColor}
                    dotColor={resolvedColor && !SubjectIcon ? resolvedColor : null}
                    Icon={SubjectIcon || undefined}
                    multi
                  />
                );
              })}
            </View>
          </View>
        )}
      </SheetScrollView>

      {footer}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  sheetContent: {
    flex: 1,
    paddingHorizontal: 0,
    paddingBottom: 0,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 18,
    paddingBottom: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  headerCopy: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 20,
    fontWeight: "800",
  },
  subtitle: {
    marginTop: 2,
    fontSize: 13,
    fontWeight: "500",
  },
  closeButton: {
    marginLeft: 10,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 20,
    gap: 18,
  },
  section: {
    gap: 10,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.4,
    textTransform: "uppercase",
  },
  chipsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  chip: {
    minHeight: 38,
    maxWidth: "100%",
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  chipDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  chipText: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: "600",
  },
  toggleRow: {
    minHeight: CONTROL_HEIGHT?.lg ?? 52,
    borderRadius: RADIUS?.card ?? 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  toggleLabel: {
    flex: 1,
    fontSize: 15,
    fontWeight: "600",
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 18,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  resetButton: {
    flex: 1,
  },
  doneButton: {
    flex: 1.4,
  },
});
