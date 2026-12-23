import { useEffect, useState } from "react";
import { AppState, Platform } from "react-native";
import { useAppDialog } from "../../../context/AppDialogContext";
import { useScheduleActions, useScheduleData } from "../../../context/ScheduleProvider";
import { syncFocusNotifications } from "../../../services/notificationService";
import { changeFocus, currentFocusRun, focusPhase } from "../../../utils/focusTimer";
import { t } from "../../../utils/i18n";

export default function FocusUpdates() {
  const { user, global, lang, isLoading } = useScheduleData();
  const { setData } = useScheduleActions();
  const dialog = useAppDialog();
  const [foreground, refresh] = useState(0);
  const [inAppAlerts, setInAppAlerts] = useState(Platform.OS === "web");
  const run = currentFocusRun(global?.focus);
  const uid = user?.uid;

  useEffect(() => () => {
    syncFocusNotifications(null).catch(error => {
      console.warn("Could not clear focus alerts", error?.code || error?.message);
    });
  }, [uid]);

  useEffect(() => {
    if (!run) return;
    const sub = AppState.addEventListener("change", state => {
      if (state === "active") refresh(Date.now());
    });
    return () => sub.remove();
  }, [run?.id]);

  useEffect(() => {
    if (!run || isLoading) return;
    const advance = () => {
      let message;
      setData(data => {
        const current = data?.global?.focus;
        if (currentFocusRun(current)?.id !== run.id) return data;
        const now = Date.now();
        const focus = changeFocus(current, "tick", now);
        if (focus === current) return data;
        const delay = now - (focus.run ? current.run.workEnd : current.run.end);
        if (inAppAlerts && delay >= 0 && delay < 60000) {
          message = focus.run ? "study.work_done" : "study.rest_done";
        }
        return { ...data, global: { ...data.global, focus } };
      });
      if (message) dialog.alert({ title: t("study.focus", lang), message: t(message, lang) });
    };
    const phase = focusPhase(run, Date.now());
    if (!phase || (phase.resting && !run.logged)) {
      advance();
    } else if (!run.pausedAt) {
      const timer = setTimeout(() => {
        // If the wall clock moved back, rearm the boundary instead of losing it.
        const now = Date.now();
        if (now < (phase.resting ? run.end : run.workEnd)) refresh(now);
        else advance();
      }, Math.min(phase.remaining + 5, 2 ** 31 - 1));
      return () => clearTimeout(timer);
    }
  }, [foreground, run, isLoading, uid, setData, inAppAlerts, dialog, lang]);

  useEffect(() => {
    if (isLoading) return;
    let current = true;
    const active = run && !run.pausedAt ? run : null;
    syncFocusNotifications(active, lang).then(status => {
      if (current) setInAppAlerts(status !== "granted");
    }).catch(() => {
      if (current) setInAppAlerts(true);
    });
    return () => { current = false; };
  }, [uid, isLoading, lang, foreground, run?.id, run?.pausedAt, run?.workEnd, run?.end]);

  return null;
}
