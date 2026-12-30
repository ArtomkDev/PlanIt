import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { CONTROL_HEIGHT, RADIUS } from "../../../config/uiTokens";
import { triggerHaptic } from "../../../utils/haptics";
import { t } from "../../../utils/i18n";

// Monday to Sunday of the week that `date` falls in; choosing a day keeps that week.
export default function WeekdayChoice({ date, onChange, label, themeColors, lang, style }) {
  const locale = t("locale", lang);
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate() - ((date.getDay() + 6) % 7));
  const days = Array.from({ length: 7 }, (_, index) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + index));
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={[styles.row, style]}>
      {days.map((day) => {
        const selected = day.toDateString() === date.toDateString();
        return (
          <TouchableOpacity
            key={day.toDateString()}
            accessibilityRole="radio"
            accessibilityLabel={day.toLocaleDateString(locale, { weekday: "long" })}
            accessibilityState={{ checked: selected }}
            aria-checked={selected}
            activeOpacity={0.75}
            onPress={() => {
              if (selected) return;
              triggerHaptic("selection");
              onChange(day);
            }}
            style={[styles.day, {
              backgroundColor: selected ? themeColors.accentColor : themeColors.backgroundColor,
              borderColor: selected ? themeColors.accentColor : themeColors.borderColor,
            }]}
          >
            <Text style={[styles.label, { color: selected ? themeColors.textOnAccent : themeColors.textColor }]}>
              {day.toLocaleDateString(locale, { weekday: "short" })}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 6 },
  day: {
    flex: 1, minWidth: 0, minHeight: CONTROL_HEIGHT.md, borderRadius: RADIUS.control, borderWidth: 1,
    alignItems: "center", justifyContent: "center",
  },
  label: { fontSize: 13, fontWeight: "700", textTransform: "capitalize" },
});
