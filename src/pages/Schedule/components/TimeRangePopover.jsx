import React, { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import AppButton from "../../../components/ui/AppButton";
import Popover from "../../../components/ui/Popover";
import WebTimePicker from "../../../components/ui/WebTimePicker";
import { parseTimeToMinutes } from "../../../utils/scheduleTime";
import { t } from "../../../utils/i18n";

const WIDTH = 320;
const HEIGHT = 244;

// Asks for a start and an end beside the web week cell that has no time of its own.
// `request` is { anchor, title, subtitle, confirmLabel, start, end, validate(start, end) → message | null }.
export default function TimeRangePopover({ request, themeColors, lang, onConfirm, onClose }) {
  const [shown, setShown] = useState(request);
  const [start, setStart] = useState(request?.start || "");
  const [end, setEnd] = useState(request?.end || "");
  useEffect(() => {
    if (!request) return;
    setShown(request);
    setStart(request.start);
    setEnd(request.end);
  }, [request]);

  const startMinutes = parseTimeToMinutes(start);
  const endMinutes = parseTimeToMinutes(end);
  const error = startMinutes === null || endMinutes === null || endMinutes <= startMinutes
    ? t("settings.schedule_editor.timing.end_before_start", lang)
    : shown?.validate?.(start, end) || null;
  const confirm = () => {
    if (!error) onConfirm({ start, end });
  };
  const field = (label, value, setValue) => (
    <View style={styles.field}>
      <Text style={[styles.label, { color: themeColors.textColor2 }]}>{label}</Text>
      <WebTimePicker label={label} value={value} onChange={setValue} lang={lang} themeColors={themeColors} invalid={!!error} />
    </View>
  );

  return (
    <Popover visible={!!request} anchor={request?.anchor} onClose={onClose} width={WIDTH} height={HEIGHT}
      themeColors={themeColors} accessibilityLabel={shown?.title}>
      {!!shown && (
        <View style={styles.body}>
          <View style={styles.heading}>
            <Text accessibilityRole="header" style={[styles.title, { color: themeColors.textColor }]}>{shown.title}</Text>
            {!!shown.subtitle && <Text style={[styles.subtitle, { color: themeColors.textColor2 }]}>{shown.subtitle}</Text>}
          </View>
          <View style={styles.fields}>
            {field(t("settings.schedule_editor.timing.start", lang), start, setStart)}
            {field(t("settings.schedule_editor.timing.end", lang), end, setEnd)}
          </View>
          <Text accessibilityRole={error ? "alert" : undefined} accessibilityLiveRegion="polite" numberOfLines={2}
            style={[styles.error, { color: themeColors.dangerColor }]}>{error || ""}</Text>
          <View style={styles.actions}>
            <AppButton variant="secondary" label={t("common.cancel", lang)} themeColors={themeColors} onPress={onClose} style={styles.action} />
            <AppButton label={shown.confirmLabel} themeColors={themeColors} disabled={!!error} onPress={confirm} style={styles.action} />
          </View>
        </View>
      )}
    </Popover>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, padding: 16, gap: 10 },
  heading: { gap: 2 },
  title: { fontSize: 17, fontWeight: "700" },
  subtitle: { fontSize: 13 },
  fields: { flexDirection: "row", gap: 10 },
  field: { flex: 1, gap: 4 },
  label: { fontSize: 12, fontWeight: "600" },
  error: { minHeight: 18, fontSize: 13, lineHeight: 18 },
  actions: { flexDirection: "row", gap: 10, marginTop: "auto" },
  action: { flex: 1 },
});
