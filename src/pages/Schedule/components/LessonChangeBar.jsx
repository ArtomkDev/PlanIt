import React from "react";
import { Animated, Platform, StyleSheet, Text, View } from "react-native";

import AppButton from "../../../components/ui/AppButton";
import TabSwitcher from "../../../components/ui/TabSwitcher";
import { RADIUS, SHADOW, SPACE } from "../../../config/uiTokens";

const MAX_WIDTH = 720;

// What has just been done to a class, over the schedule: the weeks it was done for can be changed here, or all of it undone.
export default function LessonChangeBar({ text, note, scopes, scope, onScopeChange, undoLabel, undoShortcut, onUndo, themeColors, style }) {
  return (
    <Animated.View pointerEvents={onUndo || scopes ? "box-none" : "none"} style={[styles.frame, style]}>
      <View accessibilityLiveRegion="polite" role="status" style={[styles.bar, {
        backgroundColor: themeColors.backgroundColor2, borderColor: themeColors.borderColor,
        paddingRight: onUndo ? SPACE.xs : SPACE.lg,
      }]}>
        <View style={styles.message}>
          <Text style={[styles.text, { color: themeColors.textColor }]}>{text}</Text>
          {!!note && <Text numberOfLines={onUndo ? undefined : 2} style={[styles.note, { color: themeColors.textColor2 }]}>{note}</Text>}
        </View>
        {!!scopes && <TabSwitcher tabs={scopes} activeTab={scope} onTabPress={onScopeChange} themeColors={themeColors}
          size="toolbar" style={styles.scopes} />}
        {!!onUndo && <AppButton variant="ghost" label={undoLabel} shortcut={undoShortcut} themeColors={themeColors} onPress={onUndo} />}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  frame: { position: "absolute", left: SPACE.lg, right: SPACE.lg, zIndex: 20, alignItems: "center" },
  bar: {
    maxWidth: MAX_WIDTH, flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: SPACE.md,
    paddingLeft: SPACE.lg, paddingVertical: SPACE.xs, borderWidth: StyleSheet.hairlineWidth,
    ...(Platform.OS === "ios" ? { borderRadius: 20, borderCurve: "continuous" } : { borderRadius: RADIUS.card }),
    ...(Platform.OS === "web" ? { boxShadow: SHADOW.popover.web } : SHADOW.popover.native),
  },
  message: { flexGrow: 1, flexShrink: 1, minWidth: 140, minHeight: 44, justifyContent: "center" },
  text: { fontSize: 14, fontWeight: "600" },
  note: { fontSize: 13, lineHeight: 18 },
  scopes: { width: 236 },
});
