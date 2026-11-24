import React from "react";
import { Animated, StyleSheet, Text } from "react-native";
import { Check, PencilSimple } from "phosphor-react-native";

import AppButton from "../../../components/ui/AppButton";
import { useHoverTip } from "../../../components/ui/HoverTip";
import IconButton from "../../../components/ui/IconButton";
import usePresence from "../../../hooks/usePresence";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";
import { DURATION, EXIT_DURATION } from "../../../config/motion";
import { RADIUS, SPACE } from "../../../config/uiTokens";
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

// The hint above the week while it is open for editing. It keeps its own presence, so its exit renders only itself,
// and it leaves floating over the week: the week takes its room back in the same frame as it closes.
export const WeekEditHint = React.memo(function WeekEditHint({ shown, themeColors, lang }) {
  const reduceMotion = useReducedMotionPreference();
  const presence = usePresence(shown, { enterDuration: DURATION.slow, exitDuration: EXIT_DURATION.base, reduceMotion });
  if (!presence.mounted) return null;
  return (
    <Animated.View style={[styles.hintBar, !shown && styles.leaving, {
      backgroundColor: themeColors.backgroundColor2,
      opacity: presence.progress,
      transform: [{ translateY: presence.progress.interpolate({ inputRange: [0, 1], outputRange: [-SPACE.sm, 0] }) }],
    }]}>
      <Text accessibilityLiveRegion="polite" style={[styles.hint, { color: themeColors.textColor }]}>
        {t("schedule.week_grid.edit_hint", lang)}
      </Text>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  // The wide toolbar keeps every control at the same corner radius.
  control: { borderRadius: RADIUS.control },
  hintBar: { flexDirection: "row", alignItems: "center", paddingLeft: 16 },
  leaving: { position: "absolute", top: 0, left: 0, right: 0, zIndex: 5 },
  hint: { flex: 1, paddingVertical: 12, paddingRight: 16, lineHeight: 20 },
});
