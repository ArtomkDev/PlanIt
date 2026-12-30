import React, { useEffect, useId, useRef, useState } from "react";
import { Platform, ScrollView, StyleSheet, Text, View } from "react-native";

import AppButton from "../../../components/ui/AppButton";
import AppTextInput from "../../../components/ui/AppTextInput";
import Popover from "../../../components/ui/Popover";
import TabSwitcher from "../../../components/ui/TabSwitcher";
import WebTimePicker, { TimePeriod, WebTimeChoices } from "../../../components/ui/WebTimePicker";
import { isWindowAtLeast } from "../../../config/layoutMetrics";
import { CONTROL_HEIGHT, RADIUS } from "../../../config/uiTokens";
import useWindowClass from "../../../hooks/useWindowClass";
import { addMinutes, formatMinutesToTime, getDurationMinutes, parseTimeToMinutes } from "../../../utils/scheduleTime";
import { useTimeFormat } from "../../../context/TimeFormatContext";
import { t } from "../../../utils/i18n";

const COMPACT_SIZE = { width: 320, height: 244 };
const INLINE_SIZE = { width: 536, height: 522 };

const normalizeTimeDraft = (value) => {
  const match = /^(\d{1,2}):?(\d{2})$/.exec(value.trim());
  const time = match && `${match[1].padStart(2, "0")}:${match[2]}`;
  return parseTimeToMinutes(time) === null ? null : time;
};

const formatTimeDraft = (value) => {
  // 123 can still become 12:30, so only format an unambiguous time while typing.
  if (/^[0-2]\d{2}$/.test(value)) return value;
  return normalizeTimeDraft(value) ?? value;
};

// Asks for a start and an end beside the web week cell that has no time of its own.
// `request` is { anchor, title, subtitle, confirmLabel, start, end, getNote(start, end) → message | null }; a note does not
// keep the range from being chosen.
export default function TimeRangePopover({ request, themeColors, lang, onConfirm, onClose }) {
  const clock = useTimeFormat();
  const { windowClass } = useWindowClass();
  const inline = Platform.OS === "web" && isWindowAtLeast(windowClass, "expanded");
  const halfDay = inline && !clock.is24Hour;
  const id = useId();
  const errorId = `${id}-error`;
  const [shown, setShown] = useState(request);
  const [startDraft, setStartDraft] = useState((inline ? clock.input(request?.start) : request?.start) || "");
  const [startPm, setStartPm] = useState(request?.start >= "12:00");
  const [endPm, setEndPm] = useState(false);
  const [endDraft, setEndDraft] = useState(null);
  const [choiceField, setChoiceField] = useState("start");
  const startInputRef = useRef(null);
  const endInputRef = useRef(null);
  useEffect(() => {
    if (!request) return;
    setShown(request);
    setStartDraft(inline ? clock.input(request.start) : request.start);
    setStartPm(request.start >= "12:00");
    setEndDraft(null);
    setChoiceField("start");
  }, [request, inline, clock]);

  const parseDraft = (draft, pm) => {
    const value = normalizeTimeDraft(draft);
    return halfDay ? clock.fromInput(value, pm) : value;
  };
  const start = parseDraft(startDraft, startPm);
  const duration = getDurationMinutes(shown?.start, shown?.end);
  const suggestedEnd = duration ? addMinutes(start, duration) : null;
  // The range must stay within one day. If the suggestion wraps past midnight, leave the end open for manual entry.
  const suggestion = suggestedEnd && suggestedEnd > start ? suggestedEnd : "";
  const endValue = endDraft ?? (inline ? clock.input(suggestion) : suggestion);
  const shownEndPm = endDraft === null ? suggestion >= "12:00" : endPm;
  const end = parseDraft(endValue, shownEndPm);
  const editEnd = (value) => {
    setEndPm(shownEndPm);
    setEndDraft(value);
  };
  const invalidStart = !start;
  const invalidEnd = endDraft !== null && !end;
  const rangeError = !invalidStart && !invalidEnd && (!end || end <= start)
    && t("settings.schedule_editor.timing.end_before_start", lang);
  const error = invalidStart || invalidEnd ? t("time_picker.invalid_time", lang) : rangeError;
  const note = error ? null : shown?.getNote?.(start, end);
  const confirm = () => {
    if (request && !error) onConfirm({ start, end });
  };
  const focusChoiceField = (field) => {
    setChoiceField(field);
    const inputRef = field === "start" ? startInputRef : endInputRef;
    inputRef.current?.focus({ preventScroll: true });
  };
  const labels = {
    start: t("settings.schedule_editor.timing.start", lang),
    end: t("settings.schedule_editor.timing.end", lang),
  };
  const choosingEnd = choiceField === "end";
  const selectedMinutes = parseTimeToMinutes(clock.input(choosingEnd ? end : start));
  const choiceMinutes = selectedMinutes ?? parseTimeToMinutes(clock.input(choosingEnd ? start : shown?.start)) ?? (halfDay ? 720 : 0);
  const chooseTime = (minutes) => (choosingEnd ? editEnd : setStartDraft)(formatMinutesToTime(minutes));
  const field = (field, value, setValue, invalid) => (
    <View style={styles.field}>
      <Text style={[styles.label, { color: themeColors.textColor2 }]}>{labels[field]}</Text>
      {inline ? (
        <View dataSet={{ planitField: true }} style={[styles.inputFrame, {
          backgroundColor: themeColors.backgroundColor, borderColor: invalid ? themeColors.dangerColor : themeColors.borderColor,
        }]}>
          <AppTextInput ref={field === "start" ? startInputRef : endInputRef}
            accessibilityLabel={labels[field]} aria-invalid={invalid || undefined} aria-describedby={invalid ? errorId : undefined}
            value={value} placeholder={halfDay ? "12:00" : "00:00"} onChangeText={(text) => setValue(formatTimeDraft(text))}
            onFocus={() => setChoiceField(field)}
            onBlur={() => {
              const normalized = normalizeTimeDraft(value);
              if (normalized && normalized !== value) setValue(normalized);
            }}
            inputMode="numeric" autoComplete="off" spellCheck={false} selectTextOnFocus
            returnKeyType="done" blurOnSubmit={false} onSubmitEditing={confirm}
            style={styles.input} />
          {halfDay && <TimePeriod label={`${labels[field]}, ${t("time_picker.period", lang)}`} themeColors={themeColors}
            pm={field === "start" ? startPm : shownEndPm}
            onChange={pm => {
              setChoiceField(field);
              if (field === "start") setStartPm(pm);
              else {
                setEndDraft(endValue);
                setEndPm(pm);
              }
            }} />}
        </View>
      ) : (
        <WebTimePicker label={labels[field]} value={value} onChange={setValue} lang={lang} themeColors={themeColors} invalid={!!error} />
      )}
    </View>
  );

  return (
    <Popover visible={!!request} anchor={request?.anchor} onClose={onClose} {...(inline ? INLINE_SIZE : COMPACT_SIZE)}
      themeColors={themeColors} accessibilityLabel={shown?.title}>
      {!!shown && (
        <ScrollView style={styles.scroll} contentContainerStyle={styles.body} bounces={false} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <View style={styles.heading}>
            <Text accessibilityRole="header" style={[styles.title, { color: themeColors.textColor }]}>{shown.title}</Text>
            {!!shown.subtitle && <Text style={[styles.subtitle, { color: themeColors.textColor2 }]}>{shown.subtitle}</Text>}
          </View>
          <View style={styles.fields}>
            {field("start", startDraft, setStartDraft, invalidStart || !!rangeError)}
            {field("end", endValue, editEnd, invalidEnd || !!rangeError)}
          </View>
          <Text nativeID={errorId} accessibilityRole={error ? "alert" : undefined} accessibilityLiveRegion="polite" numberOfLines={2}
            style={[styles.error, { color: error ? themeColors.dangerColor : themeColors.textColor2 }]}>{error || note || ""}</Text>
          {inline && (
            <View style={styles.quickPick}>
              <View style={styles.quickHeader}>
                <Text style={[styles.quickLabel, { color: themeColors.textColor }]}>{t("time_picker.quick_pick", lang)}</Text>
                <TabSwitcher size="toolbar" themeColors={themeColors} containerBackgroundColor={themeColors.backgroundColor}
                  tabs={[{ id: "start", label: labels.start }, { id: "end", label: labels.end }]} activeTab={choiceField}
                  onTabPress={focusChoiceField} style={styles.quickTabs} />
              </View>
              <WebTimeChoices id={id} lang={lang} themeColors={themeColors}
                selectedHour={selectedMinutes === null ? null : Math.floor(selectedMinutes / 60)}
                selectedMinute={selectedMinutes === null ? null : selectedMinutes % 60}
                onSelectHour={(hour) => chooseTime(hour * 60 + choiceMinutes % 60)}
                onSelectMinute={(minute) => chooseTime(Math.floor(choiceMinutes / 60) * 60 + minute)} />
            </View>
          )}
          <View style={styles.actions}>
            <AppButton variant="secondary" label={t("common.cancel", lang)} themeColors={themeColors} onPress={onClose} style={styles.action} />
            <AppButton label={shown.confirmLabel} themeColors={themeColors} disabled={!!error} onPress={confirm} style={styles.action} />
          </View>
        </ScrollView>
      )}
    </Popover>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  body: { flexGrow: 1, padding: 16, gap: 10 },
  heading: { gap: 2 },
  title: { fontSize: 17, fontWeight: "700" },
  subtitle: { fontSize: 13 },
  fields: { flexDirection: "row", gap: 10 },
  field: { flex: 1, gap: 4 },
  label: { fontSize: 12, fontWeight: "600" },
  inputFrame: { flexDirection: "row", alignItems: "center", borderWidth: 1, borderRadius: RADIUS.control },
  input: { flex: 1, minWidth: 0, minHeight: CONTROL_HEIGHT.md - 2, paddingHorizontal: 10, fontSize: 16, fontWeight: "600", fontVariant: ["tabular-nums"] },
  error: { minHeight: 18, fontSize: 13, lineHeight: 18 },
  quickPick: { gap: 8, flexShrink: 1, minHeight: 0, overflow: "auto", overscrollBehavior: "contain" },
  quickHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  quickLabel: { fontSize: 14, fontWeight: "600", flexShrink: 1 },
  quickTabs: { width: 200 },
  actions: { flexDirection: "row", gap: 10, marginTop: "auto" },
  action: { flex: 1 },
});
