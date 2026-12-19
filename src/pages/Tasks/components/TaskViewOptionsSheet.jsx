import React, { useState } from "react";
import { Platform, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import {
  ArrowDown,
  ArrowLineDown,
  ArrowUp,
  Check,
  CircleIcon,
  Clock,
  Faders,
  Link as LinkIcon,
  Paperclip,
  SortAscending,
  Rows,
  Tag,
} from "phosphor-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import BottomSheet, { SheetScrollView } from "../../../components/ui/BottomSheet";
import AppButton from "../../../components/ui/AppButton";
import AppSwitch from "../../../components/ui/AppSwitch";
import CloseButton from "../../../components/ui/CloseButton";
import { IOS_SHEET_HEADER } from "../../../config/uiTokens";
import TabSwitcher from "../../../components/ui/TabSwitcher";
import SettingsGroup from "../../../components/ui/SettingsKit/SettingsGroup";
import SettingsRow from "../../../components/ui/SettingsKit/SettingsRow";
import { getIconComponent } from "../../../config/subjectIcons";
import {
  getFittedSheetSnapPoints,
  getSafeBottomPadding,
  SHEET_HANDLE_HEIGHT,
} from "../../../config/layoutMetrics";
import themes from "../../../config/themes";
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

const TIMEFRAME_ITEMS = ["all", "today", "upcoming", "past"];
const ROW_HEIGHT = 56;
const GROUP_CHROME = 49;

export default function TaskViewOptionsSheet({
  visible,
  onClose,
  preferences = DEFAULT_TASK_VIEW_PREFERENCES,
  onUpdate,
  onReset,
  subjectOptions = [],
  showScheduleGroup = false,
  isPremium = false,
  visibleCount = 0,
  totalCount = 0,
  themeColors,
  lang,
}) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { usesDialogs } = useBottomSheetPresentation();
  const [expanded, setExpanded] = useState(null);
  const selectedSubjects = new Set(preferences.subjectKeys || []);
  const hasCustomization = hasActiveTaskViewCustomization(preferences);
  const footerBottomPadding = usesDialogs ? 16 : getSafeBottomPadding(insets.bottom, 16, 10);
  const groupItems = showScheduleGroup
    ? GROUP_ITEMS
    : GROUP_ITEMS.filter((item) => item.id !== "schedule");
  const sortItems = isPremium ? [
    { id: "urgency", labelKey: "tasks.view.sort_urgency", Icon: Clock }, ...SORT_ITEMS,
  ] : SORT_ITEMS;
  const sortItem = sortItems.find((item) => item.id === preferences.sortBy) || SORT_ITEMS[0];
  const groupItem = groupItems.find((item) => item.id === preferences.groupBy) || groupItems[0];

  const sheetSizing = getFittedSheetSnapPoints({
    contentHeight: SHEET_HANDLE_HEIGHT + 72
      + GROUP_CHROME + 68
      + GROUP_CHROME + ROW_HEIGHT * 3
      + GROUP_CHROME + ROW_HEIGHT * 2
      + (subjectOptions.length > 0 ? GROUP_CHROME + ROW_HEIGHT * Math.min(subjectOptions.length, 4) : 0)
      + 62 + footerBottomPadding,
    windowHeight: height,
    topInset: insets.top,
    minHeight: 380,
    initialMaxRatio: 1,
    alwaysExpandable: true,
  });

  const handleClose = () => {
    triggerHaptic("sheetClose");
    onClose?.();
  };

  const toggleExpanded = (section) => {
    setExpanded((current) => (current === section ? null : section));
  };

  const selectSort = (sortBy) => {
    const patch = { sortBy };
    if (sortBy === "urgency"
      || ((sortBy === "created_desc" || sortBy === "created_asc") && preferences.groupBy === "date")) {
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
    onUpdate?.(patch);
    setExpanded(null);
  };

  const selectGroup = (groupBy) => {
    onUpdate?.({ groupBy });
    setExpanded(null);
  };

  const toggleOption = (key, nextValue) => {
    triggerHaptic(nextValue ? "toggleOn" : "toggleOff");
    onUpdate?.({ [key]: nextValue });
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
    setExpanded(null);
    onReset?.();
  };

  const checkMark = <Check size={20} color={themeColors.accentTextColor} weight="bold" />;

  const renderChoices = (items, selectedId, onSelect, role = "radio") => items.map(({ id, labelKey }) => {
    const checked = selectedId === id;
    return (
      <SettingsRow
        key={id}
        label={t(labelKey, lang)}
        themeColors={themeColors}
        showCaret={false}
        accessibilityRole={role}
        accessibilityState={{ checked }}
        onPress={() => onSelect(id)}
        rightContent={checked ? checkMark : undefined}
      />
    );
  });

  const renderSwitchRow = ({ key, label, icon }) => (
    <SettingsRow
      key={key}
      label={label}
      icon={icon}
      themeColors={themeColors}
      showCaret={false}
      skipHaptic
      accessibilityRole="switch"
      accessibilityState={{ checked: preferences[key] }}
      rightContentPointerEvents="none"
      onPress={() => toggleOption(key, !preferences[key])}
      rightContent={(
        <AppSwitch
          value={preferences[key]}
          onValueChange={(nextValue) => toggleOption(key, nextValue)}
          themeColors={themeColors}
          interactive={false}
          accessibilityLabel={label}
        />
      )}
    />
  );

  const header = (
    <View style={[styles.header, { borderBottomColor: themeColors.borderColor }]}>
      <View style={[styles.headerIcon, { backgroundColor: themeColors.accentColor + "18" }]}>
        <Faders size={23} color={themeColors.accentTextColor} weight="bold" />
      </View>
      <View style={styles.headerCopy}>
        <Text accessibilityRole="header" style={[styles.title, { color: themeColors.textColor }]} numberOfLines={1}>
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
      header={header}
      floatingHeader={Platform.OS === "ios"}
    >
      <SheetScrollView
        underHeader
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <SettingsGroup title={t("tasks.view.timeframe_section", lang)} themeColors={themeColors}>
          <View style={styles.segmented}>
            <TabSwitcher
              tabs={TIMEFRAME_ITEMS.map((id) => ({ id, label: t(`tasks.view.timeframe_${id}`, lang) }))}
              activeTab={preferences.timeframe}
              onTabPress={(timeframe) => onUpdate?.({ timeframe })}
              themeColors={themeColors}
              containerBackgroundColor={Platform.OS === "android" ? undefined : themeColors.backgroundColor}
              containerBorderColor={themeColors.borderColor}
              activeTabBackgroundColor={themeColors.accentSoft}
              activeTextColor={themeColors.accentTextColor}
              size="toolbar"
              style={styles.segmentedControl}
            />
          </View>
        </SettingsGroup>

        <SettingsGroup themeColors={themeColors}>
          <SettingsRow
            label={t("tasks.view.sort_section", lang)}
            value={t(sortItem.labelKey, lang)}
            valuePosition="below"
            icon={sortItem.Icon}
            themeColors={themeColors}
            accessibilityState={{ expanded: expanded === "sort" }}
            onPress={() => toggleExpanded("sort")}
          />
          {expanded === "sort" && renderChoices(sortItems, preferences.sortBy, selectSort)}
          <SettingsRow
            label={t("tasks.view.group_section", lang)}
            value={t(groupItem.labelKey, lang)}
            valuePosition="below"
            icon={Rows}
            themeColors={themeColors}
            accessibilityState={{ expanded: expanded === "group" }}
            onPress={() => toggleExpanded("group")}
          />
          {expanded === "group" && renderChoices(groupItems, preferences.groupBy, selectGroup)}
          {renderSwitchRow({
            key: "completedAtBottom",
            label: t("tasks.view.completed_at_bottom", lang),
            icon: ArrowLineDown,
          })}
        </SettingsGroup>

        <SettingsGroup title={t("tasks.view.content_section", lang)} themeColors={themeColors}>
          {renderSwitchRow({
            key: "onlyWithAttachments",
            label: t("tasks.view.only_with_attachments", lang),
            icon: Paperclip,
          })}
          {renderSwitchRow({
            key: "onlyWithLinks",
            label: t("tasks.view.only_with_links", lang),
            icon: LinkIcon,
          })}
        </SettingsGroup>

        {subjectOptions.length > 0 && (
          <SettingsGroup title={t("tasks.view.subjects_section", lang)} themeColors={themeColors}>
            {subjectOptions.map((option) => {
              const checked = selectedSubjects.has(option.key);
              const color = option.color
                ? (themes.accentColors[option.color] || option.color)
                : themeColors.textColor2;
              const SubjectIcon = option.key === NO_SUBJECT_FILTER_KEY
                ? Tag
                : getIconComponent(option.icon) || CircleIcon;
              return (
                <SettingsRow
                  key={option.key}
                  label={option.label}
                  icon={SubjectIcon}
                  iconColor={color}
                  iconBgColor={scheduleColorWithAlpha(color, 0.16)}
                  iconWeight={SubjectIcon === CircleIcon ? "fill" : undefined}
                  themeColors={themeColors}
                  showCaret={false}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked }}
                  onPress={() => toggleSubject(option.key)}
                  skipHaptic
                  rightContent={checked ? checkMark : undefined}
                />
              );
            })}
          </SettingsGroup>
        )}
      </SheetScrollView>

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
            style={styles.footerButton}
          />
        )}
        <AppButton
          variant="primary"
          label={t("common.done", lang)}
          themeColors={themeColors}
          onPress={handleClose}
          style={styles.footerButton}
        />
      </View>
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
    ...(Platform.OS === "ios" ? IOS_SHEET_HEADER.row : { flexDirection: "row" }),
    alignItems: "center",
    paddingHorizontal: 16,
    paddingBottom: 14,
    borderBottomWidth: Platform.OS === "ios" ? 0 : StyleSheet.hairlineWidth,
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
    minWidth: 0,
  },
  title: {
    ...(Platform.OS === "ios" ? IOS_SHEET_HEADER.title : { fontSize: 22, fontWeight: "800" }),
  },
  subtitle: {
    marginTop: 3,
    fontSize: 13,
    fontWeight: "500",
  },
  closeButton: {
    marginLeft: Platform.OS === "ios" ? 0 : 12,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 8,
  },
  // Android groups have no card behind them, so the control lines up with the row cards instead of sitting inset.
  segmented: Platform.OS === "android" ? { marginBottom: 6 } : { padding: 12 },
  segmentedControl: {
    width: "100%",
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: Platform.OS === "ios" ? 0 : StyleSheet.hairlineWidth,
  },
  footerButton: {
    flex: 1,
  },
});
