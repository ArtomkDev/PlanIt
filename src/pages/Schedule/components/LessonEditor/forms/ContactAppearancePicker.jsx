import React, { useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { CaretDown, Palette } from "phosphor-react-native";
import AppButton from "../../../../../components/ui/AppButton";
import {
  CONTACT_COLOR_OPTIONS,
  CONTACT_ICON_OPTIONS,
  getContactIconComponent,
} from "../../../../../config/contactTypes";
import { CONTROL_HEIGHT, RADIUS } from "../../../../../config/uiTokens";
import { t } from "../../../../../utils/i18n";

export default function ContactAppearancePicker({
  iconId,
  color,
  onIconChange,
  onColorChange,
  onCustomColorPress,
  themeColors,
  lang,
}) {
  const [activePanel, setActivePanel] = useState(null);
  const CurrentIcon = getContactIconComponent(iconId);

  const togglePanel = (panel) => {
    setActivePanel((current) => current === panel ? null : panel);
  };

  return (
    <View style={styles.container}>
      <View style={styles.actionRow}>
        <TouchableOpacity
          style={[styles.actionButton, { backgroundColor: themeColors.backgroundColor, borderColor: themeColors.borderColor }]}
          onPress={() => togglePanel("icon")}
          activeOpacity={0.72}
          accessibilityRole="button"
          accessibilityLabel={t("schedule.lesson_editor.contact_icon_label", lang)}
          accessibilityState={{ expanded: activePanel === "icon" }} aria-expanded={activePanel === "icon"}
        >
          <View style={[styles.iconPreview, { backgroundColor: color + "18", borderColor: themeColors.borderColor }]}>
            <CurrentIcon size={19} color={color} weight="bold" />
          </View>
          <Text style={[styles.actionText, { color: themeColors.textColor }]} numberOfLines={1}>
            {t("schedule.lesson_editor.contact_icon_label", lang)}
          </Text>
          <CaretDown
            size={15}
            color={themeColors.textColor2}
            weight="bold"
            style={activePanel === "icon" ? styles.caretOpen : null}
          />
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.actionButton, { backgroundColor: themeColors.backgroundColor, borderColor: themeColors.borderColor }]}
          onPress={() => togglePanel("color")}
          activeOpacity={0.72}
          accessibilityRole="button"
          accessibilityLabel={t("schedule.lesson_editor.color_tab", lang)}
          accessibilityState={{ expanded: activePanel === "color" }} aria-expanded={activePanel === "color"}
        >
          <View style={[styles.colorPreview, { backgroundColor: color, borderColor: themeColors.borderColor }]} />
          <Text style={[styles.actionText, { color: themeColors.textColor }]} numberOfLines={1}>
            {t("schedule.lesson_editor.color_tab", lang)}
          </Text>
          <CaretDown
            size={15}
            color={themeColors.textColor2}
            weight="bold"
            style={activePanel === "color" ? styles.caretOpen : null}
          />
        </TouchableOpacity>
      </View>

      {activePanel === "icon" ? (
        <View
          style={styles.optionRow}
          accessibilityRole="radiogroup"
        >
          {CONTACT_ICON_OPTIONS.map((option) => {
            const selected = option.id === iconId;
            const Icon = option.icon;
            return (
              <TouchableOpacity
                key={option.id}
                style={[
                  styles.iconButton,
                  {
                    backgroundColor: selected ? color + "22" : themeColors.backgroundColor,
                    borderColor: selected ? color : themeColors.borderColor,
                  },
                ]}
                onPress={() => onIconChange(option.id)}
                accessibilityRole="radio"
                accessibilityLabel={t(option.labelKey, lang)}
                accessibilityState={{ selected, checked: selected }} aria-selected={selected} aria-checked={selected}
                activeOpacity={0.72}
              >
                <Icon size={21} color={selected ? color : themeColors.textColor2} weight={selected ? "fill" : "regular"} />
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}

      {activePanel === "color" ? (
        <View
          style={styles.optionRow}
        >
          {CONTACT_COLOR_OPTIONS.map((option) => {
            const selected = option.color.toLowerCase() === String(color).toLowerCase();
            return (
              <TouchableOpacity
                key={option.id}
                style={[
                  styles.colorButton,
                  { backgroundColor: option.color, borderColor: selected ? themeColors.textColor : "transparent" },
                ]}
                onPress={() => onColorChange(option.color)}
                accessibilityRole="radio"
                accessibilityLabel={t(option.labelKey, lang)}
                accessibilityState={{ selected, checked: selected }} aria-selected={selected} aria-checked={selected}
                activeOpacity={0.72}
              >
                {selected ? <View style={styles.selectedColorMark} /> : null}
              </TouchableOpacity>
            );
          })}
          {onCustomColorPress ? (
            <AppButton
              variant="tinted"
              color={color}
              icon={Palette}
              label={t("schedule.lesson_editor.contact_custom_color", lang)}
              onPress={onCustomColorPress}
              themeColors={themeColors}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { marginTop: 4 },
  actionRow: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  actionButton: {
    flexGrow: 1,
    flexBasis: 140,
    minWidth: 0,
    minHeight: CONTROL_HEIGHT.md,
    borderRadius: RADIUS.button,
    borderWidth: 1,
    paddingHorizontal: 9,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  actionText: { flex: 1, minWidth: 0, fontSize: 13, fontWeight: "700" },
  iconPreview: { width: 30, height: 30, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  colorPreview: { width: 30, height: 30, borderRadius: 15, borderWidth: 2 },
  caretOpen: { transform: [{ rotate: "180deg" }] },
  optionRow: { flexDirection: "row", flexWrap: "wrap", gap: 10, paddingTop: 14 },
  iconButton: {
    width: CONTROL_HEIGHT.md,
    height: CONTROL_HEIGHT.md,
    borderRadius: RADIUS.control,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  colorButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 3,
    alignItems: "center",
    justifyContent: "center",
  },
  selectedColorMark: {
    width: 13,
    height: 13,
    borderRadius: 7,
    backgroundColor: "#FFFFFF",
    borderWidth: 2,
    borderColor: "rgba(0,0,0,0.16)",
  },
});
