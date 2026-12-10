import React, { useEffect, useRef } from "react";
import { Animated, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { DURATION, EXIT_DURATION } from "../../config/motion";
import { RADIUS, SURFACE } from "../../config/uiTokens";
import usePresence from "../../hooks/usePresence";
import DialogCard, { DialogScrim, getDialogMotionStyle } from "./DialogCard";

const IOS_DIALOG_RADIUS = 24;

export default function AppDialog({ dialog, visible, themeColors, reduceMotion, onAction, onDismiss }) {
  const isIOS = Platform.OS === "ios";
  const initialFocusRef = useRef(null);
  const { mounted, progress } = usePresence(visible, {
    enterDuration: DURATION.slow,
    exitDuration: EXIT_DURATION.slow,
    reduceMotion,
  });
  const actions = dialog?.actions || [];
  const stacked = actions.length > 2;
  const orderedActions = stacked
    ? [...actions.filter((action) => action.style !== "cancel"), ...actions.filter((action) => action.style === "cancel")]
    : actions;

  useEffect(() => {
    if (Platform.OS !== "web" || !visible || !dialog) return undefined;
    const frame = requestAnimationFrame(() => initialFocusRef.current?.focus?.());
    return () => cancelAnimationFrame(frame);
  }, [dialog, visible]);

  // Capturing Escape first keeps a sheet under the dialog from closing with the same key press.
  useEffect(() => {
    if (Platform.OS !== "web" || !visible || typeof document === "undefined") return undefined;
    const onKeyDown = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onDismiss();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [onDismiss, visible]);

  // react-native-web appends a modal's layer to the page when the Modal mounts and keeps it there, so a
  // dialog that stayed mounted after its first use would paint under any sheet opened later.
  if (!dialog || (Platform.OS === "web" && !mounted)) return null;

  const AppGlass = isIOS ? require("./AppGlass").default : null;
  const initialFocusAction = actions.find((action) => action.style === "cancel") || actions[0];

  const getButtonColors = (style) => {
    if (style === "cancel") return { backgroundColor: themeColors.backgroundColor3, color: themeColors.textColor };
    if (style === "destructive") return { backgroundColor: themeColors.dangerFill || "#DC2626", color: themeColors.onDanger || "#FFFFFF" };
    if (style === "secondary") return { backgroundColor: themeColors.accentColor + "20", color: themeColors.accentTextColor };
    return { backgroundColor: themeColors.accentColor, color: themeColors.textOnAccent };
  };

  return (
    <Modal
      transparent
      visible={mounted}
      animationType="none"
      onRequestClose={Platform.OS === "web" ? undefined : onDismiss}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <KeyboardAvoidingView
        style={styles.root}
        behavior="padding"
        enabled={isIOS}
      >
        <DialogScrim progress={progress} color={themeColors.scrimColor} onPress={onDismiss} testID="app-dialog-backdrop" />
        <DialogCard
          as={Animated.View}
          surface
          wide={false}
          accessibilityViewIsModal
          role="alertdialog"
          aria-modal
          aria-label={dialog.title || dialog.message}
          style={[
            styles.card,
            isIOS ? styles.iosCard : { backgroundColor: themeColors.backgroundColor2, borderColor: themeColors.borderColor },
            getDialogMotionStyle(progress, reduceMotion),
          ]}
          testID="app-dialog"
        >
          {isIOS && (
            <AppGlass variant="prominent" allowNativeGlass={false} themeColors={themeColors}
              borderRadius={IOS_DIALOG_RADIUS} style={StyleSheet.absoluteFill} pointerEvents="none"
              accessible={false} accessibilityElementsHidden />
          )}
          {!!dialog.title && (
            <Text accessibilityRole="header" style={[styles.title, { color: themeColors.textColor }]}>
              {dialog.title}
            </Text>
          )}
          {!!dialog.message && (
            <ScrollView style={styles.messageScroll} contentContainerStyle={styles.messageContent} bounces={false} keyboardShouldPersistTaps="handled">
              <Text style={[styles.message, { color: themeColors.textColor2 }]}>{dialog.message}</Text>
            </ScrollView>
          )}
          <View style={stacked ? styles.actionsStacked : styles.actionsRow}>
            {orderedActions.map((action) => {
              const colors = getButtonColors(action.style);
              return (
                <Pressable
                  key={action.key}
                  ref={action === initialFocusAction ? initialFocusRef : undefined}
                  accessibilityRole="button"
                  accessibilityLabel={action.label}
                  onPress={() => onAction(action)}
                  style={({ pressed }) => [
                    styles.button,
                    isIOS && styles.iosButton,
                    !stacked && styles.buttonInRow,
                    { backgroundColor: colors.backgroundColor, opacity: pressed ? 0.75 : 1 },
                  ]}
                >
                  <Text style={[styles.buttonText, { color: colors.color }]} numberOfLines={2}>
                    {action.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </DialogCard>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  card: {
    width: "100%",
    maxWidth: SURFACE.dialogWidth.sm,
    maxHeight: "86%",
    paddingHorizontal: 22,
    paddingTop: 22,
    paddingBottom: 18,
  },
  iosCard: { borderRadius: IOS_DIALOG_RADIUS, borderCurve: "continuous", borderWidth: 0, overflow: "visible" },
  title: {
    fontSize: 19,
    fontWeight: "700",
    lineHeight: 25,
    marginBottom: 8,
  },
  messageScroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  messageContent: {
    paddingBottom: 4,
  },
  message: {
    fontSize: 15,
    lineHeight: 21,
  },
  actionsRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 20,
  },
  actionsStacked: {
    gap: 8,
    marginTop: 20,
  },
  button: {
    minHeight: 48,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonInRow: {
    flex: 1,
  },
  iosButton: { borderRadius: RADIUS.pill, borderCurve: "continuous" },
  buttonText: {
    fontSize: 16,
    fontWeight: "600",
    textAlign: "center",
  },
});
