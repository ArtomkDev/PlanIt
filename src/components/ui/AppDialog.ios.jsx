import { useEffect, useRef } from "react";
import { ActionSheetIOS, Alert } from "react-native";

export default function AppDialog({ dialog, visible, colorScheme, onAction, onDismiss }) {
  const presentedId = useRef(null);

  useEffect(() => {
    // Provider renders and Strict Mode can repeat this effect while UIKit owns the presentation.
    if (!visible || !dialog || presentedId.current === dialog.id) return;
    presentedId.current = dialog.id;
    const { title, message, actions, presentation } = dialog;

    if (presentation === "actionSheet") {
      ActionSheetIOS.showActionSheetWithOptions({
        title,
        message,
        userInterfaceStyle: colorScheme,
        options: actions.map(action => action.label),
        cancelButtonIndex: actions.findIndex(action => action.style === "cancel"),
        destructiveButtonIndex: actions.flatMap((action, index) => action.style === "destructive" ? [index] : []),
      }, index => {
        if (actions[index]) onAction(actions[index]);
        else onDismiss();
      });
      return;
    }

    Alert.alert(title, message, actions.map(action => ({
      text: action.label,
      style: action.style,
      onPress: () => onAction(action),
    })), { userInterfaceStyle: colorScheme });
  }, [colorScheme, dialog, onAction, onDismiss, visible]);

  return null;
}
