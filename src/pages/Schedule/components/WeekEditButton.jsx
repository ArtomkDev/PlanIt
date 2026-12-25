import React from "react";
import { StyleSheet } from "react-native";
import { Check, PencilSimple } from "phosphor-react-native";

import AppButton from "../../../components/ui/AppButton";
import { useHoverTip } from "../../../components/ui/HoverTip";
import IconButton from "../../../components/ui/IconButton";
import { RADIUS } from "../../../config/uiTokens";
import { t } from "../../../utils/i18n";

// Opens the week up for editing until pressed again. Its tooltip names the key that does the same while held.
export default function WeekEditButton({ active, onPress, themeColors, lang, showLabel, style }) {
  // Named after what it reveals, so it is not confused with editing a class.
  const label = t(active ? "common.done" : "schedule.week_grid.free_slots", lang);
  const hint = t("schedule.week_grid.edit_key_tip", lang);
  const hoverTip = useHoverTip(showLabel
    ? { label: t("schedule.week_grid.hold_key", lang), shortcut: "Shift", themeColors }
    : { label, description: hint, themeColors });
  return (
    <>
      {showLabel ? (
        <AppButton label={label} icon={active ? Check : PencilSimple} variant={active ? "primary" : "secondary"}
          themeColors={themeColors} onPress={onPress} accessibilityHint={hint} style={[styles.control, style]}
          {...hoverTip.hoverProps} />
      ) : (
        <IconButton icon={active ? Check : PencilSimple} variant="tinted" themeColors={themeColors}
          accessibilityLabel={label} accessibilityHint={hint} accessibilityState={{ selected: active }} aria-selected={active}
          onPress={onPress} {...hoverTip.hoverProps} />
      )}
      {hoverTip.tip}
    </>
  );
}

const styles = StyleSheet.create({
  // The wide toolbar keeps every control at the same corner radius.
  control: { borderRadius: RADIUS.control },
});
