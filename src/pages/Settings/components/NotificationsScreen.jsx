import React, { useCallback, useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useNavigation, usePreventRemove } from "@react-navigation/native";
import { Bell, BellSlash, CalendarDots, Clock, SignIn, Timer } from "phosphor-react-native";

import SettingsScreenLayout from "../../../layouts/SettingsScreenLayout";
import { useSettingsPresentation } from "../../../layouts/SettingsPresentationContext";
import AppButton from "../../../components/ui/AppButton";
import AppSwitch from "../../../components/ui/AppSwitch";
import DateTimePicker from "../../../components/ui/AppDateTimePicker";
import { dateToTimeString, timeStringToDate } from "../../../components/ui/TimeFieldPicker";
import WebTimePicker from "../../../components/ui/WebTimePicker";
import TabSwitcher from "../../../components/ui/TabSwitcher";
import SettingsGroup from "../../../components/ui/SettingsKit/SettingsGroup";
import SettingsRow from "../../../components/ui/SettingsKit/SettingsRow";
import { useScheduleActions, useScheduleData } from "../../../context/ScheduleProvider";
import useAppTheme from "../../../hooks/useAppTheme";
import useNotificationAccess from "../../../hooks/useNotificationAccess";
import {
  DAILY_SUMMARY_DAYS,
  DEFAULT_DAILY_SUMMARY,
  LOCAL_NOTIFICATION_HORIZON_DAYS,
  MAX_LOCAL_NOTIFICATIONS,
  NOTIFICATION_TYPES,
} from "../../../config/notificationTypes";
import { RADIUS, TYPE } from "../../../config/uiTokens";
import {
  areNotificationPreferencesEqual,
  getDailySummarySettings,
  isNotificationTypeEnabled,
  setDailySummarySettings,
  setNotificationTypeEnabled,
} from "../../../utils/notificationPreferences";
import { normalizeScheduleReminder } from "../../../utils/reminderSettings";
import { getScheduleDisplayName } from "../../../utils/scheduleDisplay";
import { t } from "../../../utils/i18n";
import { triggerHaptic } from "../../../utils/haptics";

const isWeb = Platform.OS === "web";
const isAndroid = Platform.OS === "android";

export default function NotificationsScreen() {
  const navigation = useNavigation();
  const { embedded, dialog, registerUnsavedChanges, warnUnsavedChanges } = useSettingsPresentation();
  const { user, global, lang, schedule } = useScheduleData();
  const { setGlobalDraft } = useScheduleActions();
  const { permission, enableNotifications, openSystemSettings } = useNotificationAccess();
  const [androidTimePickerOpen, setAndroidTimePickerOpen] = useState(false);
  // Wide settings dialogs stage edits in the changes bar; phones and narrow screens auto-save immediately.
  const usesChangesBar = !!dialog;
  const [draft, setDraft] = useState(null);

  const { colors: themeColors } = useAppTheme();
  const pendingToggle = useRef(null);
  useEffect(() => () => { pendingToggle.current = null; }, []);
  const savedPreferences = global?.notificationPreferences;
  const preferences = usesChangesBar ? (draft ?? savedPreferences) : savedPreferences;
  const hasUnsavedChanges = usesChangesBar && draft !== null;
  const remindersEnabled = isNotificationTypeEnabled(preferences, NOTIFICATION_TYPES.LESSON_REMINDER);
  const summaryEnabled = isNotificationTypeEnabled(preferences, NOTIFICATION_TYPES.DAILY_SUMMARY);
  const loginAlertsEnabled = isNotificationTypeEnabled(preferences, NOTIFICATION_TYPES.ACCOUNT_LOGIN);
  const summary = getDailySummarySettings(preferences);
  const scheduleReminder = normalizeScheduleReminder(schedule?.reminder);
  const blocked = permission?.status === "denied" || permission?.status === "undetermined";

  const updatePreferences = useCallback((update) => {
    if (!usesChangesBar) {
      setGlobalDraft((previous) => {
        const current = previous?.notificationPreferences;
        const next = update(current);
        return areNotificationPreferencesEqual(next, current) ? previous : { ...previous, notificationPreferences: next };
      });
      return;
    }
    setDraft((current) => {
      const next = update(current ?? savedPreferences);
      return areNotificationPreferencesEqual(next, savedPreferences) ? null : next;
    });
  }, [savedPreferences, setGlobalDraft, usesChangesBar]);

  const resetChanges = useCallback(() => setDraft(null), []);
  const saveChanges = useRef(null);
  saveChanges.current = () => {
    if (!draft) return;
    setGlobalDraft((previous) => ({ ...previous, notificationPreferences: draft }));
    setDraft(null);
    triggerHaptic("success");
  };

  usePreventRemove(hasUnsavedChanges, () => warnUnsavedChanges?.());
  useFocusEffect(useCallback(() => {
    if (!hasUnsavedChanges || !registerUnsavedChanges) return undefined;
    return registerUnsavedChanges({ save: () => saveChanges.current(), reset: resetChanges });
  }, [hasUnsavedChanges, registerUnsavedChanges, resetChanges]));

  const toggleType = useCallback(async (type, enabled) => {
    if (enabled) {
      if (pendingToggle.current) return;
      const request = Symbol();
      pendingToggle.current = request;
      try {
        const allowed = await enableNotifications();
        if (pendingToggle.current !== request || !allowed) return;
      } finally {
        if (pendingToggle.current === request) pendingToggle.current = null;
      }
    }
    triggerHaptic(enabled ? "toggleOn" : "toggleOff");
    updatePreferences((current) => setNotificationTypeEnabled(current, type, enabled));
  }, [enableNotifications, updatePreferences]);

  const allowNotifications = useCallback(async () => {
    if (permission?.status === "denied" && !permission.canAskAgain) {
      openSystemSettings();
      return;
    }
    if (await enableNotifications()) triggerHaptic("success");
  }, [enableNotifications, openSystemSettings, permission]);

  const updateSummary = useCallback((patch) => {
    updatePreferences((current) => setDailySummarySettings(current, patch));
  }, [updatePreferences]);

  const openScheduleReminder = useCallback(() => {
    if (!schedule?.id) return;
    navigation.navigate(
      embedded ? "SettingsOverview" : "ScheduleEditorScreen",
      embedded ? { section: "reminders" } : { scheduleId: schedule.id, section: "reminders" },
    );
  }, [embedded, navigation, schedule?.id]);

  const switchRow = (type, { label, desc, icon, value }) => (
    <SettingsRow
      key={type}
      label={label}
      desc={desc}
      icon={icon}
      themeColors={themeColors}
      onPress={() => toggleType(type, !value)}
      showCaret={false}
      skipHaptic
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      rightContentPointerEvents="none"
      rightContent={(
        <AppSwitch value={value} onValueChange={() => toggleType(type, !value)} themeColors={themeColors} interactive={false} />
      )}
    />
  );

  const renderTimeControl = () => {
    if (isWeb) {
      return (
        <WebTimePicker
          label={t("settings.notifications.summary_time", lang)}
          value={summary.time}
          lang={lang}
          themeColors={themeColors}
          onChange={(time) => updateSummary({ time })}
        />
      );
    }
    if (Platform.OS === "ios") {
      return (
        <DateTimePicker
          value={timeStringToDate(summary.time, DEFAULT_DAILY_SUMMARY.time)}
          mode="time"
          display="compact"
          is24Hour
          accessibilityLabel={t("settings.notifications.summary_time", lang)}
          onChange={(_, selected) => {
            const time = dateToTimeString(selected);
            if (time !== null) updateSummary({ time });
          }}
        />
      );
    }
    return null;
  };

  return (
    <SettingsScreenLayout contentContainerStyle={styles.container}>
      {!isWeb && blocked && (
        <View style={[styles.banner, { backgroundColor: themeColors.accentColor + "15", borderColor: themeColors.accentColor + "30" }]}>
          <View style={styles.bannerText}>
            <BellSlash size={22} color={themeColors.accentColor} weight="bold" />
            <View style={styles.bannerCopy}>
              <Text accessibilityRole="header" style={[styles.bannerTitle, { color: themeColors.textColor }]}>
                {t("settings.notifications.permission_title", lang)}
              </Text>
              <Text style={[styles.bannerDesc, { color: themeColors.textColor2 }]}>
                {t("settings.notifications.permission_desc", lang)}
              </Text>
            </View>
          </View>
          <AppButton
            themeColors={themeColors}
            label={t(permission.canAskAgain ? "settings.notifications.allow" : "settings.notifications.open_settings", lang)}
            onPress={allowNotifications}
          />
        </View>
      )}

      <SettingsGroup title={t("settings.notifications.classes_section", lang)} themeColors={themeColors}>
        {switchRow(NOTIFICATION_TYPES.LESSON_REMINDER, {
          label: t("settings.notifications.types.lesson_reminder.title", lang),
          desc: t("settings.notifications.types.lesson_reminder.desc", lang),
          icon: Bell,
          value: remindersEnabled,
        })}
        {remindersEnabled && schedule?.id && (
          <SettingsRow
            label={t("settings.notifications.reminder_time", lang)}
            desc={t("settings.notifications.reminder_time_schedule", lang, { name: getScheduleDisplayName(schedule, lang) })}
            value={scheduleReminder.enabled
              ? t("schedule.reminders.before_minutes", lang, { minutes: scheduleReminder.minutesBefore })
              : t("schedule.reminders.off", lang)}
            icon={Timer}
            themeColors={themeColors}
            onPress={openScheduleReminder}
          />
        )}
        {switchRow(NOTIFICATION_TYPES.DAILY_SUMMARY, {
          label: t("settings.notifications.types.daily_summary.title", lang),
          desc: t("settings.notifications.types.daily_summary.desc", lang),
          icon: CalendarDots,
          value: summaryEnabled,
        })}
        {summaryEnabled && (
          <View style={[styles.summaryDay, isAndroid && { backgroundColor: themeColors.backgroundColor2 }]}>
            <TabSwitcher
              tabs={[
                { id: DAILY_SUMMARY_DAYS.TODAY, label: t("settings.notifications.summary_today", lang) },
                { id: DAILY_SUMMARY_DAYS.TOMORROW, label: t("settings.notifications.summary_tomorrow", lang) },
              ]}
              activeTab={summary.day}
              onTabPress={(day) => {
                triggerHaptic("selection");
                updateSummary({ day });
              }}
              themeColors={themeColors}
              containerBackgroundColor={themeColors.backgroundColor}
              containerBorderColor={themeColors.borderColor}
            />
          </View>
        )}
        {summaryEnabled && (
          <SettingsRow
            label={t("settings.notifications.summary_time", lang)}
            value={Platform.OS === "android" ? summary.time : undefined}
            icon={Clock}
            themeColors={themeColors}
            showCaret={false}
            onPress={Platform.OS === "android" ? () => setAndroidTimePickerOpen(true) : undefined}
            rightContent={renderTimeControl()}
          />
        )}
      </SettingsGroup>

      {!isWeb && schedule && (remindersEnabled || summaryEnabled) && (
        <Text style={[styles.footnote, styles.localFootnote, { color: themeColors.textColor2 }]}>
          {t("settings.notifications.local_scope_hint", lang)}{" "}
          {t("settings.notifications.local_limit_hint", lang, { count: MAX_LOCAL_NOTIFICATIONS })}{" "}
          {t("settings.notifications.local_refresh_hint", lang, { count: LOCAL_NOTIFICATION_HORIZON_DAYS })}
        </Text>
      )}

      {user && (
        <SettingsGroup title={t("settings.notifications.account_section", lang)} themeColors={themeColors}>
          {switchRow(NOTIFICATION_TYPES.ACCOUNT_LOGIN, {
            label: t("settings.notifications.types.account_login.title", lang),
            desc: t("settings.notifications.types.account_login.desc", lang),
            icon: SignIn,
            value: loginAlertsEnabled,
          })}
        </SettingsGroup>
      )}

      {isWeb && (
        <Text style={[styles.footnote, { color: themeColors.textColor2 }]}>
          {t("settings.notifications.web_hint", lang)}
        </Text>
      )}

      {androidTimePickerOpen && (
        <DateTimePicker
          value={timeStringToDate(summary.time, DEFAULT_DAILY_SUMMARY.time)}
          mode="time"
          is24Hour
          onChange={(event, selected) => {
            setAndroidTimePickerOpen(false);
            const time = dateToTimeString(selected);
            if (event.type === "set" && time !== null) updateSummary({ time });
          }}
        />
      )}
    </SettingsScreenLayout>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
  },
  banner: {
    borderRadius: RADIUS.card,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    gap: 12,
    marginBottom: 18,
  },
  bannerText: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
  },
  bannerCopy: {
    flex: 1,
    minWidth: 0,
  },
  bannerTitle: {
    ...TYPE.subtitle,
  },
  bannerDesc: {
    fontSize: 13,
    lineHeight: 18,
    marginTop: 4,
  },
  summaryDay: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: isAndroid ? 12 : 0,
    marginBottom: isAndroid ? 6 : 0,
  },
  footnote: {
    fontSize: 13,
    lineHeight: 18,
    paddingHorizontal: 4,
    marginTop: 4,
  },
  localFootnote: {
    marginBottom: 16,
  },
});
