import React from "react";
import SelectionButton from '../../../components/ui/SelectionButton';
import {
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import { Check, DownloadSimple, GearSix, Plus, PlusCircle, Scan, SlidersHorizontal } from "phosphor-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import BottomSheet, { SheetScrollView } from "../../../components/ui/BottomSheet";
import CloseButton from "../../../components/ui/CloseButton";
import IconButton from "../../../components/ui/IconButton";
import MenuItem from "../../../components/ui/MenuItem";
import ScheduleIcon from "../../../components/ScheduleIcon";
import LiveScheduleBadge from "../../../components/schedule/LiveScheduleBadge";
import { getFittedSheetSnapPoints, getSafeBottomPadding, SHEET_HANDLE_HEIGHT } from "../../../config/layoutMetrics";
import { showScheduleRecognition } from "../../../config/scheduleRecognition";
import themes, { getTextOnAccent } from "../../../config/themes";
import { SHEET_HEADER, RADIUS, SURFACE } from "../../../config/uiTokens";
import { useBottomSheetPresentation } from "../../../context/BottomSheetPresentationContext";
import { useScheduleActions, useScheduleData } from "../../../context/ScheduleProvider";
import { triggerHaptic } from "../../../utils/haptics";
import { t } from "../../../utils/i18n";
import { getScheduleListLabels } from "../../../utils/scheduleDisplay";
import {
  resolveScheduleColor,
  scheduleColorWithAlpha,
} from "../../../utils/scheduleColors";

export default function SchedulePickerSheet({
  visible,
  onClose,
  onEditSchedule,
  onAddSchedule,
  onSelectSchedule,
  onManageSchedules,
  onImportSchedule,
  selectedScheduleId,
  variant = "home",
  testID = "schedule-picker-sheet",
  anchorRef,
}) {
  const { global, schedules, publishedScheduleIds, lang } = useScheduleData();
  const { setGlobalDraft } = useScheduleActions();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  // Next to its anchor the picker is a plain menu: no title, hint or close button.
  const { usesDialogs } = useBottomSheetPresentation();
  const popover = usesDialogs && !!anchorRef;

  const [mode, accent] = global?.theme || ["light", "blue"];
  const themeColors = themes.getColors(mode, accent);
  const isWidgetPicker = variant === "widget";
  const [showWidgetTip, setShowWidgetTip] = React.useState(false);
  const canShowWidgetTip = visible && Platform.OS === "ios" && parseInt(Platform.Version, 10) >= 17
    && !isWidgetPicker && schedules.length > 1;
  React.useEffect(() => {
    if (!canShowWidgetTip) return;
    let active = true;
    const widget = require("expo").requireOptionalNativeModule("PlanItWidget");
    widget?.shouldShowScheduleTip().then(show => {
      if (active) setShowWidgetTip(show);
    }).catch(() => {
      if (active) setShowWidgetTip(false);
    });
    return () => { active = false; };
  }, [canShowWidgetTip]);
  const tipVisible = canShowWidgetTip && showWidgetTip;
  const titleKey = isWidgetPicker
    ? "schedule.header.widget_schedule"
    : "schedule.header.home_schedule";
  const subtitleKey = isWidgetPicker
    ? "schedule.header.widget_hint"
    : onEditSchedule
      ? "schedule.header.home_edit_hint"
      : "schedule.header.home_hint";

  const selectSchedule = (scheduleId) => {
    const currentSelectedId = selectedScheduleId ?? global?.currentScheduleId;
    const shouldSaveFallbackSelection = onSelectSchedule && !selectedScheduleId;

    if (scheduleId === currentSelectedId && !shouldSaveFallbackSelection) {
      triggerHaptic("sheetClose");
      onClose();
      return;
    }

    triggerHaptic("success");
    if (onSelectSchedule) {
      onSelectSchedule(scheduleId);
    } else {
      setGlobalDraft((previous) => ({ ...previous, currentScheduleId: scheduleId }));
    }
    onClose();
  };

  const handleAddSchedule = () => {
    triggerHaptic("open");
    onClose();
    onAddSchedule?.();
  };

  const handleClose = () => {
    triggerHaptic("sheetClose");
    onClose();
  };

  const handleEditSchedule = (scheduleId) => {
    triggerHaptic("longPress");
    onEditSchedule?.(scheduleId);
  };

  const handleImportSchedule = (source) => {
    triggerHaptic("open");
    onClose();
    onImportSchedule(source);
  };

  const handleManageSchedules = () => {
    onClose();
    onManageSchedules();
  };

  const importActions = [];
  if (onImportSchedule) {
    if (showScheduleRecognition) {
      importActions.push({ source: "recognition", label: t("recognition.add_schedule", lang), Icon: Scan });
    }
    importActions.push({ source: "code", label: t("share.import_new", lang), Icon: DownloadSimple });
  }
  const actionCount = (onAddSchedule ? 1 : 0) + importActions.length;
  const scrollBottomPadding = getSafeBottomPadding(insets.bottom, 20, 16);
  const phoneContentHeight = SHEET_HANDLE_HEIGHT
    + 86
    + schedules.length * 71
    + (tipVisible ? 152 : 0)
    + actionCount * 67
    + scrollBottomPadding
    + 8;
  const phoneSizing = getFittedSheetSnapPoints({
    contentHeight: phoneContentHeight,
    windowHeight: height,
    topInset: insets.top,
    minHeight: 280,
  });
  const snapPoints = popover ? [Math.min(height * 0.72, 560)] : phoneSizing.snapPoints;
  const initialSnapIndex = popover ? 0 : phoneSizing.initialSnapIndex;

  // On iOS the header floats over the list like the other sheets, and the list scrolls beneath it.
  const floatHeader = Platform.OS === "ios" && !popover;
  const sheetHeader = popover ? null : (
    <View style={styles.header}>
      <View style={styles.headerCopy}>
        <Text accessibilityRole="header" style={[styles.title, { color: themeColors.textColor }]}>
          {t(titleKey, lang)}
        </Text>
        <Text style={[styles.subtitle, { color: themeColors.textColor2 }]}>
          {t(subtitleKey, lang)}
        </Text>
      </View>

      <CloseButton
        themeColors={themeColors}
        accessibilityLabel={t("common.close", lang)}
        onPress={handleClose}
      />
    </View>
  );

  return (
    <BottomSheet
      visible={visible}
      onClose={handleClose}
      snapPoints={snapPoints}
      initialSnapIndex={initialSnapIndex}
      maxWidth={640}
      anchorRef={anchorRef}
      popoverWidth={publishedScheduleIds?.size ? SURFACE.popoverWidth.lg : SURFACE.popoverWidth.md}
      popoverPlacement="beside"
      backgroundColor={themeColors.backgroundColor2}
      handleColor={themeColors.textColor3}
      accessibilityLabel={t(titleKey, lang)}
      closeAccessibilityLabel={t("common.close", lang)}
      testID={testID}
      contentStyle={popover ? styles.popoverContent : styles.sheetContent}
      header={floatHeader ? <View style={styles.floatingHeader}>{sheetHeader}</View> : undefined}
      floatingHeader={floatHeader}
    >
          {!floatHeader && sheetHeader}

          <SheetScrollView
            underHeader={floatHeader}
            style={styles.list}
            contentContainerStyle={popover ? styles.popoverList : [styles.listContent, { paddingBottom: scrollBottomPadding }]}
            showsVerticalScrollIndicator={false}
          >
            {tipVisible && (
              <View style={[styles.widgetTip, { backgroundColor: scheduleColorWithAlpha(themeColors.accentColor, 0.09) }]}>
                <Text accessibilityRole="header" style={[styles.tipTitle, { color: themeColors.textColor }]}>
                  {t("widget.schedule_help", lang)}
                </Text>
                <Text style={[styles.tipText, { color: themeColors.textColor2 }]}>{t("widget.schedule_steps", lang)}</Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  style={styles.tipAction}
                  onPress={() => {
                    require("expo").requireOptionalNativeModule("PlanItWidget")?.dismissScheduleTip();
                    setShowWidgetTip(false);
                  }}
                >
                  <Text style={[styles.tipTitle, { color: themeColors.accentColor }]}>{t("common.ok", lang)}</Text>
                </TouchableOpacity>
              </View>
            )}
            {schedules.map((item) => {
              const isActive = item.id === (selectedScheduleId ?? global?.currentScheduleId);
              const { name, label, published } = getScheduleListLabels(item, lang, publishedScheduleIds);
              const badge = item.liveCode || published
                ? <LiveScheduleBadge lang={lang} themeColors={themeColors} published={published} /> : null;
              const itemColor = resolveScheduleColor(item, themeColors.accentColor);

              if (popover) {
                return (
                  <View key={item.id} style={styles.popoverRow}>
                    <MenuItem
                      accessibilityRole="radio"
                      accessibilityState={{ checked: isActive, selected: isActive }} aria-checked={isActive} aria-selected={isActive}
                      label={name}
                      accessibilityLabel={label}
                      themeColors={themeColors}
                      onPress={() => selectSchedule(item.id)}
                      style={[styles.popoverOption, isActive && { backgroundColor: scheduleColorWithAlpha(itemColor, 0.14) }]}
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
                      {badge}
                      {isActive && <Check size={16} color={itemColor} weight="bold" />}
                    </MenuItem>
                    {!!onEditSchedule && (
                      <IconButton
                        icon={GearSix}
                        iconColor={themeColors.textColor2}
                        themeColors={themeColors}
                        accessibilityLabel={t("schedule.header.schedule_settings", lang, { name: label })}
                        onPress={() => onEditSchedule(item.id)}
                      />
                    )}
                  </View>
                );
              }

              return (
                <SelectionButton
                  key={item.id}
                  accessibilityRole="radio"
                  accessibilityLabel={label}
                  accessibilityState={{ checked: isActive, selected: isActive }} aria-checked={isActive} aria-selected={isActive}
                  onPress={() => selectSchedule(item.id)}
                  onLongPress={onEditSchedule ? () => handleEditSchedule(item.id) : undefined}
                  delayLongPress={450}
                  style={[
                    styles.scheduleRow,
                    {
                      backgroundColor: isActive
                        ? scheduleColorWithAlpha(itemColor, 0.14)
                        : themeColors.backgroundColor4,
                      borderColor: isActive
                        ? itemColor
                        : themeColors.borderColor,
                    },
                  ]}
                >
                  <ScheduleIcon
                    icon={item.icon}
                    name={name}
                    backgroundColor={isActive
                      ? itemColor
                      : scheduleColorWithAlpha(itemColor, 0.16)}
                    color={isActive ? getTextOnAccent(itemColor) : itemColor}
                    style={styles.monogram}
                  />

                  <View style={styles.scheduleDetails}>
                    <Text numberOfLines={1} style={[styles.scheduleName, { color: themeColors.textColor }]}>
                      {name}
                    </Text>
                    {badge}
                  </View>
                  {isActive && (
                    <View style={[styles.check, { backgroundColor: itemColor }]}> 
                      <Check size={15} color={getTextOnAccent(itemColor)} weight="bold" />
                    </View>
                  )}
                </SelectionButton>
              );
            })}

            {popover && (!!onAddSchedule || !!onImportSchedule || !!onManageSchedules) && (
              <View style={[styles.popoverFooter, { borderTopColor: themeColors.borderColor }]}>
                {!!onAddSchedule && (
                  <MenuItem
                    accent
                    label={t("settings.schedule_switcher.create_schedule", lang)}
                    themeColors={themeColors}
                    onPress={handleAddSchedule}
                    renderIcon={({ color, size }) => <Plus size={size} color={color} weight="bold" />}
                  />
                )}
                {importActions.map(({ source, label, Icon }) => (
                  <MenuItem
                    key={source}
                    label={label}
                    themeColors={themeColors}
                    onPress={() => handleImportSchedule(source)}
                    renderIcon={({ color, size }) => <Icon size={size} color={color} />}
                  />
                ))}
                {!!onManageSchedules && (
                  <MenuItem
                    label={t("schedule.header.manage_schedules", lang)}
                    themeColors={themeColors}
                    onPress={handleManageSchedules}
                    renderIcon={({ color, size }) => <SlidersHorizontal size={size} color={color} />}
                  />
                )}
              </View>
            )}

            {!popover && !!onAddSchedule && (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={t("settings.schedule_switcher.add_new", lang)}
                onPress={handleAddSchedule}
                activeOpacity={0.75}
                style={[
                  styles.addRow,
                  {
                    backgroundColor: themeColors.backgroundColor4,
                    borderColor: themeColors.accentColor,
                  },
                ]}
              >
                <View
                  style={[
                    styles.addIcon,
                    { backgroundColor: scheduleColorWithAlpha(themeColors.accentColor, 0.16) },
                  ]}
                >
                  <PlusCircle size={22} color={themeColors.accentTextColor} weight="bold" />
                </View>
                <Text style={[styles.addText, { color: themeColors.accentTextColor }]}>
                  {t("settings.schedule_switcher.add_new", lang)}
                </Text>
              </TouchableOpacity>
            )}

            {!popover && importActions.map(({ source, label, Icon }) => (
              <TouchableOpacity
                key={source}
                accessibilityRole="button"
                accessibilityLabel={label}
                onPress={() => handleImportSchedule(source)}
                activeOpacity={0.75}
                style={[
                  styles.importRow,
                  {
                    backgroundColor: themeColors.backgroundColor4,
                    borderColor: themeColors.borderColor,
                  },
                ]}
              >
                <View
                  style={[
                    styles.addIcon,
                    { backgroundColor: scheduleColorWithAlpha(themeColors.accentColor, 0.16) },
                  ]}
                >
                  <Icon size={22} color={themeColors.accentTextColor} weight="bold" />
                </View>
                <Text style={[styles.importText, { color: themeColors.textColor }]}>
                  {label}
                </Text>
              </TouchableOpacity>
            ))}
          </SheetScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  widgetTip: { borderRadius: RADIUS.card, paddingHorizontal: 14, paddingTop: 13, marginBottom: 12 },
  tipTitle: { fontSize: 15, fontWeight: "600" },
  tipText: { fontSize: 14, lineHeight: 19, marginTop: 5 },
  tipAction: { minHeight: 44, alignSelf: "flex-end", justifyContent: "center" },
  sheetContent: {
    paddingHorizontal: 16,
  },
  popoverContent: {
    padding: 6,
  },
  floatingHeader: {
    paddingHorizontal: 16,
  },
  header: {
    ...SHEET_HEADER.row,
    marginBottom: 16,
  },
  headerCopy: {
    flex: 1,
    paddingLeft: 2,
  },
  title: {
    ...(Platform.OS === "ios" ? SHEET_HEADER.iosTitle : SHEET_HEADER.title),
    letterSpacing: 0,
  },
  subtitle: {
    fontSize: 13,
    marginTop: 3,
  },
  list: {
    flex: 1,
  },
  listContent: {
    gap: 9,
    paddingBottom: 4,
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
  scheduleDetails: {
    flex: 1,
    minWidth: 0,
    alignItems: "flex-start",
    gap: 3,
  },
  scheduleName: {
    maxWidth: "100%",
    fontSize: 16,
    fontWeight: "700",
  },
  check: {
    width: 25,
    height: 25,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 10,
  },
  addRow: {
    minHeight: 58,
    borderRadius: 18,
    borderWidth: 1,
    borderStyle: "dashed",
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
  },
  addIcon: {
    width: 38,
    height: 38,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  addText: {
    flex: 1,
    fontSize: 16,
    fontWeight: "800",
  },
  importRow: {
    minHeight: 58,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
  },
  importText: {
    flex: 1,
    fontSize: 16,
    fontWeight: "700",
  },
  popoverList: {
    gap: 2,
  },
  popoverRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  popoverOption: {
    flex: 1,
    minWidth: 0,
  },
  popoverFooter: {
    marginTop: 6,
    paddingTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 2,
  },
});
