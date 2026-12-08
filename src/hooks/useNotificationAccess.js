import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Linking } from "react-native";

import { useAppDialog } from "../context/AppDialogContext";
import { useScheduleActions, useScheduleData } from "../context/ScheduleProvider";
import {
  getNotificationPermission,
  requestNotificationPermission,
} from "../services/notificationService";
import { refreshCurrentDevicePushRegistration } from "../utils/deviceService";
import {
  isNotificationTypeEnabled,
  setNotificationTypeEnabled,
} from "../utils/notificationPreferences";
import { t } from "../utils/i18n";
import { triggerHaptic } from "../utils/haptics";

const openSystemSettings = () => Linking.openSettings().catch(() => {});

// The system permission is re-read on every return to the app, since it can only change in system settings.
export default function useNotificationAccess() {
  const { user, global, lang } = useScheduleData();
  const { setGlobalDraft } = useScheduleActions();
  const dialog = useAppDialog();
  const [permission, setPermission] = useState(null);
  const permissionRef = useRef(null);
  const userId = user?.uid;

  const applyPermission = useCallback((next) => {
    const becameGranted = permissionRef.current
      && permissionRef.current.status !== "granted"
      && next.status === "granted";
    permissionRef.current = next;
    setPermission(next);
    // Sign-in alerts reach this device only after its push token is saved with the new permission.
    if (becameGranted && userId) refreshCurrentDevicePushRegistration(userId).catch(() => {});
  }, [userId]);

  useEffect(() => {
    let active = true;
    const refreshPermission = () => getNotificationPermission()
      .then((next) => { if (active) applyPermission(next); })
      .catch(() => {});
    refreshPermission();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refreshPermission();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, [applyPermission]);

  // Asks for the system permission and turns the type on; returns whether it can be delivered.
  const enableNotifications = useCallback(async (type) => {
    let next;
    try {
      next = await requestNotificationPermission();
    } catch (_error) {
      triggerHaptic("error");
      dialog.alert({ title: t("common.error", lang), message: t("common.action_failed", lang) });
      return false;
    }
    applyPermission(next);

    if (next.status !== "granted" && next.status !== "unsupported") {
      triggerHaptic("warning");
      if (next.status === "denied") {
        const confirmed = await dialog.confirm({
          title: t("settings.notifications.permission_title", lang),
          message: t("settings.notifications.permission_denied", lang),
          confirmLabel: t("settings.notifications.open_settings", lang),
        });
        if (confirmed) openSystemSettings();
      }
      return false;
    }

    if (type && !isNotificationTypeEnabled(global?.notificationPreferences, type)) {
      setGlobalDraft((previous) => ({
        ...previous,
        notificationPreferences: setNotificationTypeEnabled(previous?.notificationPreferences, type, true),
      }));
    }
    return true;
  }, [applyPermission, dialog, global?.notificationPreferences, lang, setGlobalDraft]);

  return { permission, enableNotifications, openSystemSettings };
}
