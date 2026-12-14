import React from "react";
import {
  Platform,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import ScheduleIcon from "./ScheduleIcon";
import BottomSheet, { SheetScrollView } from "./ui/BottomSheet";
import AppIconPickerGrid from "./ui/AppIconPickerGrid";
import CloseButton from "./ui/CloseButton";
import { getSafeBottomPadding, getSheetUsableHeight } from "../config/layoutMetrics";
import { IOS_SHEET_HEADER, SURFACE } from "../config/uiTokens";
import { useBottomSheetPresentation } from "../context/BottomSheetPresentationContext";
import { triggerHaptic } from "../utils/haptics";
import { t } from "../utils/i18n";
import { scheduleColorWithAlpha } from "../utils/scheduleColors";

export default function ScheduleIconPickerSheet({
  visible,
  onClose,
  onSelect,
  selectedIcon,
  scheduleName,
  scheduleColor,
  themeColors,
  lang,
  anchorRef,
}) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { usesDialogs } = useBottomSheetPresentation();
  const popover = usesDialogs && !!anchorRef;
  const usable = getSheetUsableHeight(height, insets.top);
  const snapPoints = popover
    ? [Math.min(height * 0.68, 560), Math.min(height * 0.9, 760)]
    : [Math.round(usable * 0.66), Math.round(usable * 0.94)];
  const initialSnapIndex = popover ? 1 : 0;

  const handleClose = () => {
    triggerHaptic("sheetClose");
    onClose();
  };

  const handleSelect = (icon) => {
    onSelect(icon);
    onClose();
  };

  // On iOS the header floats over the list like the other sheets, and the list scrolls beneath it.
  const floatHeader = Platform.OS === "ios" && !popover;
  const sheetHeader = popover ? null : (
    <View style={styles.header}>
      <View style={styles.headerCopy}>
        <Text accessibilityRole="header" style={[styles.title, { color: themeColors.textColor }]}>
          {t("settings.schedule_editor.choose_icon", lang)}
        </Text>
        <Text style={[styles.subtitle, { color: themeColors.textColor2 }]}>
          {t("settings.schedule_editor.icon_hint", lang)}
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
      snapPoints={snapPoints}
      initialSnapIndex={initialSnapIndex}
      maxWidth={640}
      anchorRef={anchorRef}
      popoverWidth={SURFACE.popoverWidth.lg}
      backgroundColor={popover ? themeColors.backgroundColor2 : themeColors.backgroundColor}
      handleColor={themeColors.textColor3}
      accessibilityLabel={t("settings.schedule_editor.choose_icon", lang)}
      closeAccessibilityLabel={t("common.close", lang)}
      testID="schedule-icon-picker-sheet"
      contentStyle={popover ? styles.popoverContent : undefined}
      header={floatHeader ? sheetHeader : undefined}
      floatingHeader={floatHeader}
    >
      {!floatHeader && sheetHeader}

      <SheetScrollView
        underHeader={floatHeader}
        style={popover ? styles.popoverList : styles.list}
        contentContainerStyle={popover ? undefined : [styles.listContent, { paddingBottom: getSafeBottomPadding(insets.bottom, 20, 16) }]}
        showsVerticalScrollIndicator={popover}
      >
        <AppIconPickerGrid
          selectedIcon={selectedIcon}
          onSelect={handleSelect}
          themeColors={themeColors}
          noneAccessibilityLabel={t("settings.schedule_editor.no_icon", lang)}
          accessibilityLabelPrefix={t("settings.schedule_editor.icon", lang)}
          renderNone={() => (
            <ScheduleIcon
              name={scheduleName}
              size={30}
              iconSize={18}
              backgroundColor={scheduleColorWithAlpha(scheduleColor, 0.16)}
              color={scheduleColor}
            />
          )}
        />
      </SheetScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  popoverContent: { padding: 6, flexBasis: "auto", flexShrink: 1, minHeight: 0 },
  popoverList: { flexGrow: 1, flexShrink: 1, minHeight: 0 },
  header: {
    paddingHorizontal: 16,
    paddingBottom: 14,
    ...(Platform.OS === "ios" ? IOS_SHEET_HEADER.row : { flexDirection: "row" }),
    alignItems: "center",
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
    lineHeight: 18,
  },
  closeButton: {
    marginLeft: Platform.OS === "ios" ? 0 : 12,
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
});
