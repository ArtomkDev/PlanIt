import React, { useLayoutEffect, useRef, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { LockSimple, X } from "phosphor-react-native";

import { ICON_CATEGORIES, getIconComponent } from "../../config/subjectIcons";
import { useScheduleData } from "../../context/ScheduleProvider";
import SelectionButton from "./SelectionButton";
import { triggerHaptic } from "../../utils/haptics";
import { t } from "../../utils/i18n";

const GRID_SPACING = 10;
const ITEM_SIZE = 56;

export const getIconName = (iconKey, premium, lang) => (
  t(`schedule.${premium ? "premium_icons" : "icons"}.${iconKey}`, lang)
);

export default function AppIconPickerGrid({
  iconKeys,
  selectedIcon,
  onSelect,
  themeColors,
  showNone = true,
  noneAccessibilityLabel,
  accessibilityLabelPrefix,
  renderNone,
}) {
  const { lang, canEditPremiumAppearance } = useScheduleData();
  const gridRef = useRef(null);
  const [gridWidth, setGridWidth] = useState(0);
  useLayoutEffect(() => {
    // Web onLayout fires after paint. Size the icons before the first frame, so the sections below do not move.
    if (Platform.OS === "web" && gridRef.current?.offsetWidth) setGridWidth(gridRef.current.offsetWidth);
  }, []);
  const allowedIcons = Array.isArray(iconKeys) ? new Set(iconKeys) : null;
  const columns = Math.max(1, Math.round((gridWidth + GRID_SPACING) / (ITEM_SIZE + GRID_SPACING)));
  const itemSize = gridWidth > 0
    ? Math.floor((gridWidth - (columns - 1) * GRID_SPACING) / columns)
    : ITEM_SIZE;
  const normalizedSelectedIcon = getIconComponent(selectedIcon) ? selectedIcon : null;

  const handleSelect = (iconKey) => {
    const isSelected = iconKey === normalizedSelectedIcon;
    triggerHaptic(iconKey ? (isSelected ? "selection" : "success") : "warning");
    onSelect?.(iconKey);
  };

  const renderItem = (iconKey, premium = false) => {
    const locked = premium && !canEditPremiumAppearance;
    const Icon = iconKey ? getIconComponent(iconKey) : null;
    const isSelected = iconKey === normalizedSelectedIcon;
    const itemLabel = iconKey
      ? `${accessibilityLabelPrefix || t("schedule.lesson_editor.choose_icon", lang)}: ${getIconName(iconKey, premium, lang)}`
      : noneAccessibilityLabel || t("schedule.icon_categories.none", lang);

    return (
      <SelectionButton
        key={iconKey || "none"}
        accessibilityRole="radio"
        accessibilityLabel={locked ? itemLabel + ', ' + t("settings.account_settings.premium", lang) : itemLabel}
        accessibilityState={{ checked: isSelected, disabled: locked }}
        disabled={locked}
        aria-checked={isSelected}
        {...(Platform.OS === "web" && !isSelected && !locked && { dataSet: { planitHover: "row" } })}
        onPress={locked ? undefined : () => handleSelect(iconKey)}
        style={[
          styles.gridItem,
          { width: itemSize, height: itemSize, opacity: locked && !isSelected ? 0.65 : 1 },
          {
            backgroundColor: isSelected ? themeColors.accentSoft : themeColors.backgroundColor2,
            borderColor: isSelected ? themeColors.accentColor : "transparent",
          },
        ]}
      >
        {locked && <View style={styles.lock}>
          <LockSimple size={13} color={themeColors.textColor2} weight="bold" />
        </View>}
        {iconKey ? (
          Icon && (
            <Icon
              size={26}
              color={isSelected ? themeColors.accentTextColor : themeColors.textColor}
              weight={isSelected ? "fill" : "regular"}
            />
          )
        ) : renderNone ? (
          renderNone({ isSelected, itemSize })
        ) : (
          <X size={24} color={themeColors.textColor2} weight="bold" />
        )}
      </SelectionButton>
    );
  };

  return (
    <View
      ref={gridRef}
      onLayout={(event) => {
        const nextWidth = Math.floor(event.nativeEvent.layout.width);
        setGridWidth((currentWidth) => (
          currentWidth === nextWidth ? currentWidth : nextWidth
        ));
      }}
    >
      {showNone && (
        <View style={styles.categorySection}>
          <Text style={[styles.categoryTitle, { color: themeColors.textColor2 }]}>
            {t("schedule.icon_categories.none", lang)}
          </Text>
          <View style={styles.gridContainer}>
            {renderItem(null)}
          </View>
        </View>
      )}

      {ICON_CATEGORIES.map((category) => {
        const visibleIcons = allowedIcons
          ? category.icons.filter((iconKey) => allowedIcons.has(iconKey))
          : category.icons;
        if (visibleIcons.length === 0) return null;

        return (
          <View key={category.id} style={styles.categorySection}>
            <Text accessibilityRole="header" style={[styles.categoryTitle, { color: themeColors.textColor2 }]}>
              {t(`schedule.icon_categories.${category.id}`, lang)}
              {category.premium && ' · ' + t("settings.account_settings.premium", lang)}
            </Text>
            <View style={styles.gridContainer}>
              {visibleIcons.map(key => renderItem(key, category.premium))}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  lock: { position: "absolute", top: 2, right: 2 },
  categorySection: {
    marginBottom: 24,
  },
  categoryTitle: {
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 1.2,
    textTransform: "uppercase",
    marginBottom: 12,
    marginLeft: 4,
  },
  gridContainer: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: GRID_SPACING,
  },
  gridItem: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
});
