import { orbitEnabled } from '../../../config/storeEdition.cjs';
import React, { useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { useIsFocused } from "@react-navigation/native";
import { CalendarCheck, ChartBar, Copy, ListChecks, Timer } from "phosphor-react-native";
import AppButton from "../../../components/ui/AppButton";
import ContextMenu from "../../../components/ui/ContextMenu";
import IconButton from "../../../components/ui/IconButton";
import { t } from "../../../utils/i18n";

export default function PlanningButton({ lang, themeColors, navigation, scheduleIds, wide, onStudy, isPremium, timerActive }) {
  const anchorRef = useRef(null);
  const [visible, setVisible] = useState(false);
  const focused = useIsFocused();
  useEffect(() => {
    if (!focused) setVisible(false);
  }, [focused]);
  if (!orbitEnabled && !onStudy) return null;
  const openPlanner = () => {
    if (navigation.isFocused?.() === false) return;
    navigation.navigate("SettingsTab", {
      screen: "WeeklyPlanner",
      initial: false,
      params: { fromTasks: true, ...(scheduleIds && { scheduleIds }) },
    });
  };
  const planner = t("weekly_planner.title", lang);
  const menu = !!onStudy;
  const label = onStudy ? t("study.menu", lang) : planner;
  const button = {
    themeColors,
    icon: timerActive ? Timer : CalendarCheck,
    haptic: "open",
    onPress: () => menu ? setVisible(true) : openPlanner(),
    ...(menu && { "aria-haspopup": "menu", "aria-expanded": visible }),
  };
  return (
    <>
      <View ref={anchorRef} collapsable={false}>
        {wide ? (
          <AppButton {...button} variant="tinted" label={menu ? t("tasks.planning", lang) : planner} />
        ) : (
          <IconButton
            {...button}
            iconWeight="bold"
            variant={Platform.OS === "ios" ? "glass" : "tinted"}
            accessibilityLabel={label}
            tooltip={label}
            style={styles.planningButton}
          />
        )}
      </View>
      {menu && (
        <ContextMenu
          visible={visible && focused}
          anchorRef={anchorRef}
          onClose={() => setVisible(false)}
          themeColors={themeColors}
          accessibilityLabel={label}
          items={[
            ...(orbitEnabled ? [{ key: "week", label: planner, icon: CalendarCheck, onPress: openPlanner }] : []),
            { key: "focus", label: t("study.focus", lang), icon: Timer, onPress: () => onStudy("focus") },
            { key: "report", label: t("study.report", lang), icon: ChartBar, onPress: () => onStudy("report") },
            { key: "duplicate", label: t("study.duplicate", lang), icon: Copy, onPress: () => onStudy("duplicate") },
            ...(isPremium ? [{ key: "bulk", label: t("study.bulk", lang), icon: ListChecks, onPress: () => onStudy("bulk") }] : []),
          ]}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  planningButton: { borderRadius: Platform.OS === "ios" ? 22 : 16 },
});
