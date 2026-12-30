import { orbitEnabled } from '../../config/storeEdition.cjs';
import React, { useCallback, useState } from 'react';
import { Linking, Platform } from 'react-native';
import {
  Table, Stack, Clock, CalendarCheck, Palette, Translate, SignIn, Cpu, SlidersHorizontal, Gift,
  AppWindow, SignOut, Trash, Info, Flag, ShareNetwork, SquaresFour, Bell, Vibrate, Files, Cookie, ShieldCheck, Keyboard, Snowflake,
} from 'phosphor-react-native';
import OrbitMenuIcon from './components/Premium/OrbitMotion';
import { CurrentAccountIcon } from '../../components/ui/AccountAvatar';
import { useTimeFormat } from '../../context/TimeFormatContext';
import { useScheduleActions, useScheduleData, useScheduleLayout } from '../../context/ScheduleProvider';
import useReducedMotionPreference from '../../hooks/useReducedMotionPreference';
import useWinterSeason from '../../hooks/useWinterSeason';
import { taskAssistantEnabled } from '../../config/scheduleRecognition';
import { createSupportEmailLink, SUPPORT_EMAIL } from '../../config/support';
import themes from '../../config/themes';
import { t } from '../../utils/i18n';
import { getScheduleDisplayName } from '../../utils/scheduleDisplay';
import AppSwitch from '../../components/ui/AppSwitch';
import { triggerHaptic } from '../../utils/haptics';
import { useAds } from '../../context/AdsContext';
import { useAppDialog } from '../../context/AppDialogContext';
import { requestCookiePreferences } from '../../services/cookieConsentService';
import { useAccountAccess } from './AccountAccessContext';
import { supportsAppIcons } from '../../services/appIconService';

function useGeneralPreferences(global, lang, themeColors) {
  const clock = useTimeFormat();
  const { setGlobalDraft, setIs24Hour } = useScheduleActions();
  const handleToggleTimeFormat = () => {
    triggerHaptic(clock.is24Hour ? 'toggleOff' : 'toggleOn');
    setIs24Hour(!clock.is24Hour);
  };
  const timeFormat = {
    label: t('settings.menu.clock_24', lang),
    desc: clock.time('13:30'),
    icon: Clock,
    action: handleToggleTimeFormat,
    showCaret: false,
    skipHaptic: true,
    accessibilityRole: 'switch',
    accessibilityState: { checked: clock.is24Hour },
    rightContentPointerEvents: 'none',
    rightContent: <AppSwitch value={clock.is24Hour} onValueChange={handleToggleTimeFormat} themeColors={themeColors} interactive={false} />,
  };
  const hapticsEnabled = global?.hapticsEnabled !== false;
  const autoSelectLessonDay = global?.autoSelectLessonDay !== false;

  const handleToggleLessonDay = useCallback(() => {
    const nextValue = !autoSelectLessonDay;
    triggerHaptic(nextValue ? "toggleOn" : "toggleOff");
    setGlobalDraft((prev) => ({ ...prev, autoSelectLessonDay: nextValue }));
  }, [autoSelectLessonDay, setGlobalDraft]);

  const handleToggleHaptics = useCallback(() => {
    const nextValue = !hapticsEnabled;
    triggerHaptic(nextValue ? "toggleOn" : "toggleOff");
    setGlobalDraft((prev) => ({ ...prev, hapticsEnabled: nextValue }));
  }, [hapticsEnabled, setGlobalDraft]);

  const autoLessonDay = {
    label: t('settings.menu.auto_lesson_day.title', lang),
    desc: t('settings.menu.auto_lesson_day.desc', lang),
    action: handleToggleLessonDay,
    icon: CalendarCheck,
    showCaret: false,
    skipHaptic: true,
    accessibilityRole: "switch",
    accessibilityState: { checked: autoSelectLessonDay },
    rightContentPointerEvents: "none",
    rightContent: (
      <AppSwitch
        value={autoSelectLessonDay}
        onValueChange={handleToggleLessonDay}
        themeColors={themeColors}
        interactive={false}
      />
    ),
  };
  const haptics = {
    label: t('settings.menu.haptics.title', lang),
    action: handleToggleHaptics,
    icon: Vibrate,
    desc: t('settings.menu.haptics.desc', lang),
    showCaret: false,
    skipHaptic: true,
    accessibilityRole: "switch",
    accessibilityState: { checked: hapticsEnabled },
    rightContentPointerEvents: "none",
    rightContent: (
      <AppSwitch
        value={hapticsEnabled}
        onValueChange={handleToggleHaptics}
        themeColors={themeColors}
        interactive={false}
      />
    ),
  };
  return { autoLessonDay, haptics, timeFormat };
}

export function useGeneralSettingsRows() {
  const { global, lang } = useScheduleData();
  const themeColors = themes.getColors(...(global?.theme || ['light', 'blue']));
  const { autoLessonDay, haptics, timeFormat } = useGeneralPreferences(global, lang, themeColors);
  return { timeFormat, behaviour: Platform.OS === 'web' ? [autoLessonDay] : [autoLessonDay, haptics], themeColors };
}

export default function useSettingsSections({ guest, onExitGuest, embedded = false } = {}) {
  const { user, global, schedule, lang } = useScheduleData();
  const { safeLogout } = useScheduleActions();
  const { snowEnabled, setSnowEnabled } = useScheduleLayout();
  const winter = useWinterSeason();
  const reduceMotion = useReducedMotionPreference();
  const { account, isPremium, notice, availableGiftCount } = useAccountAccess();
  const themeColors = themes.getColors(...(global?.theme || ['light', 'blue']));
  const { autoLessonDay, haptics, timeFormat } = useGeneralPreferences(global, lang, themeColors);
  const {
    isPrivacyOptionsLoading,
    openPrivacyOptions,
    privacyOptionsRequired,
  } = useAds();
  const dialog = useAppDialog();
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const handleAuthAction = () => {
    if (guest && onExitGuest) {
      return performSignOut();
    }
  };

  const performSignOut = async () => {
    try {
      setIsLoggingOut(true);
      if (await safeLogout() === false) throw new Error('Logout was not completed.');
      if (guest) onExitGuest?.();
    } catch (error) {
      console.error("Logout error:", error);
      setIsLoggingOut(false);
      dialog.alert({ title: t('common.error', lang), message: t('settings.alerts.logout_error', lang) });
    }
  };

  const handleSignOut = async () => {
    const confirmed = await dialog.confirm({
      title: t('settings.alerts.logout_title', lang),
      message: t('settings.alerts.logout_confirm', lang),
      confirmLabel: t('settings.menu.logout.title', lang),
      destructive: true,
    });
    if (confirmed) await performSignOut();
  };

  const handleAdReport = async () => {
    const title = t('settings.menu.ad_report.title', lang);
    const confirmed = await dialog.confirm({
      title,
      message: t('settings.menu.ad_report.details', lang),
      confirmLabel: t('share.report_open_email', lang),
    });
    if (!confirmed) return;
    try {
      await Linking.openURL(createSupportEmailLink(`PlanIt · ${title} (${Platform.OS})`));
    } catch {
      dialog.alert({
        title,
        message: t('settings.menu.ad_report.email_failed', lang, { email: SUPPORT_EMAIL }),
      });
    }
  };

  const handleAdPrivacyOptions = useCallback(async () => {
    try {
      await openPrivacyOptions();
    } catch (_error) {
      dialog.alert({
        title: t('common.error', lang),
        message: t('settings.alerts.ad_privacy_error', lang),
      });
    }
  }, [dialog, lang, openPrivacyOptions]);

  const toggleSnow = () => {
    triggerHaptic(snowEnabled ? 'toggleOff' : 'toggleOn');
    setSnowEnabled(!snowEnabled);
  };
  const snow = winter && !reduceMotion ? [{
    label: t('settings.menu.snow.title', lang),
    desc: t(taskAssistantEnabled ? 'settings.menu.snow.with_assistant' : 'settings.menu.snow.desc', lang),
    icon: Snowflake, action: toggleSnow, showCaret: false, skipHaptic: true,
    accessibilityRole: 'switch', accessibilityState: { checked: snowEnabled }, rightContentPointerEvents: 'none',
    rightContent: <AppSwitch testID="snow-switch" size={embedded ? 'small' : 'regular'} value={snowEnabled}
      onValueChange={toggleSnow} themeColors={themeColors} interactive={false} />,
  }] : [];
  const appIcon = { label: t('settings.menu.app_icon.title', lang), screen: 'AppIcon', icon: AppWindow,
    desc: t('settings.menu.app_icon.desc', lang) };
  const signOut = { label: t('settings.menu.logout.title', lang), action: handleSignOut, icon: SignOut,
    desc: t('settings.menu.logout.desc', lang), danger: true, leavesSettings: true };
  const paid = isPremium && account?.subscriptionUntil > Date.now();
  const gift = !guest && user?.emailVerified && Platform.OS !== 'ios' && availableGiftCount > 0;
  const premiumHint = notice || (paid && account.savedOrbitDays > 0 ? 'saved_days'
    : paid && account.premiumUntil === 'lifetime' ? 'lifetime' : isPremium ? 'manage_features' : 'menu');
  const premiumTitle = t('premium.title', lang);
  const status = t('premium.' + premiumHint, lang, { count: account?.savedOrbitDays });
  const details = gift ? [t('premium.gift_available', lang), notice && status].filter(Boolean) : [status];
  const premium = {
    label: premiumTitle, screen: 'Premium', icon: OrbitMenuIcon, iconColor: themeColors.accentTextColor,
    desc: details.join('\n'),
    accessibilityLabel: gift ? [premiumTitle, ...details].join(', ') : undefined,
    rightContent: gift ? <Gift size={18} color={themeColors.accentTextColor} weight="fill" /> : undefined,
    rightContentPointerEvents: 'none',
  };
  const sections = [
    {
      title: t('settings.sections.schedule', lang),
      data: [
        ...(schedule?.id ? [{
          label: t(embedded ? 'settings.layer.current_schedule' : 'settings.schedule_editor.current_schedule', lang),
          screen: embedded ? 'SettingsOverview' : 'ScheduleEditorScreen',
          params: embedded ? undefined : { scheduleId: schedule.id },
          icon: Table,
          desc: t('settings.schedule_editor.current_schedule_hint', lang),
          meta: getScheduleDisplayName(schedule, lang),
          valuePosition: 'below',
        }] : []),
        {
          label: t(embedded ? 'settings.layer.schedules' : 'settings.menu.global_schedule.title', lang),
          screen: 'ScheduleSwitcher',
          icon: Stack,
          desc: t('settings.menu.global_schedule.desc', lang)
        },
        ...(Platform.OS === 'ios' && parseInt(Platform.Version, 10) >= 17 ? [{
          label: t('widget.schedule_help', lang),
          icon: SquaresFour,
          showCaret: false,
          action: () => dialog.alert({
            title: t('widget.schedule_help', lang),
            message: [t('widget.schedule_steps', lang), t('widget.schedule_modes', lang)].join('\n\n'),
          }),
        }] : []),
        ...(!embedded ? [autoLessonDay] : []),
        // Reminders work without an account, so guests reach this page too.
        { label: t('settings.menu.notifications.title', lang), screen: 'NotificationsScreen', icon: Bell, desc: t('settings.menu.notifications.desc', lang) },
        { label: t('settings.menu.files.title', lang), screen: 'FileLibrary', icon: Files, desc: t('settings.menu.files.desc', lang) },
        ...(user ? [{
          label: t('settings.menu.shared_schedules.title', lang),
          screen: 'SharedSchedulesManager',
          icon: ShareNetwork,
          desc: t('settings.menu.shared_schedules.desc', lang)
        }] : [])
      ],
    },
    {
      // The settings layer folds language and sidebar into General, which leaves an appearance page and a general one.
      title: t(embedded ? 'settings.layer.app_section' : 'settings.sections.appearance', lang),
      data: embedded ? [
        { label: t('settings.layer.appearance', lang), screen: 'Theme', icon: Palette },
        ...snow,
        ...(supportsAppIcons ? [appIcon] : []),
        { label: t('settings.layer.general', lang), screen: 'General', icon: SlidersHorizontal },
        ...(Platform.OS === 'web' ? [{ label: t('settings.layer.keyboard', lang), screen: 'KeyboardShortcuts', icon: Keyboard }] : []),
      ] : [
        { label: t('settings.menu.themes.title', lang), screen: 'Theme', icon: Palette, desc: orbitEnabled ? t('settings.menu.themes.desc', lang) : undefined },
        ...snow,
        ...(supportsAppIcons ? [appIcon] : []),
        { label: t('settings.menu.navigation.title', lang), screen: 'Navigation', icon: SquaresFour, desc: t('settings.menu.navigation.desc', lang) },
        ...(Platform.OS !== 'web' ? [haptics] : []),
        {
          label: t('settings.menu.language.title', lang),
          screen: 'Language',
          icon: Translate,
          meta: t(`languages.${lang}`, lang),
        },
        timeFormat,
      ],
    },
    {
      title: t('settings.sections.account', lang),
      data: !user ? [
        ...(orbitEnabled ? [premium] : []),
        { label: t(embedded ? 'settings.layer.sign_in' : 'settings.menu.login.title', lang), action: handleAuthAction, icon: SignIn, desc: t('settings.menu.login.desc', lang), leavesSettings: true },
      ] : [
        { label: t('settings.menu.account_settings.title', lang), screen: 'AccountSettings', icon: CurrentAccountIcon, iconBgColor: 'transparent', desc: t('settings.menu.account_settings.desc', lang) },
        ...(orbitEnabled ? [premium] : []),
        { label: t('settings.menu.devices.title', lang), screen: 'DeviceManagement', icon: Cpu, desc: t('settings.menu.devices.desc', lang) },
        ...(orbitEnabled && account?.administration ? [{
          label: t('settings.account_settings.owner.title', lang), screen: 'Administration', icon: ShieldCheck,
          desc: t('settings.account_settings.owner.menu_hint', lang),
        }] : []),
        ...(!embedded ? [signOut] : []),
      ],
    },
    {
      title: t('settings.sections.about', lang),
      data: [
        {
          label: t('settings.sections.about', lang),
          screen: 'AboutApp',
          icon: Info,
          desc: t('settings.about_screen.description', lang)
        },
        ...(Platform.OS === 'web' ? [{
          label: t(embedded ? 'settings.layer.cookies' : 'settings.about_screen.cookie_settings', lang),
          action: requestCookiePreferences,
          icon: Cookie,
          desc: t('cookie_consent.settings_description', lang),
        }] : []),
        ...(Platform.OS !== 'web' ? [{
          label: t('settings.menu.ad_report.title', lang),
          action: handleAdReport,
          icon: Flag,
          desc: t('settings.menu.ad_report.desc', lang),
        }] : []),
        ...(Platform.OS !== 'web' && privacyOptionsRequired ? [{
          label: t('settings.menu.ad_privacy.title', lang),
          action: handleAdPrivacyOptions,
          icon: ShieldCheck,
          desc: t('settings.menu.ad_privacy.desc', lang),
          meta: isPrivacyOptionsLoading
            ? t('settings.menu.ad_privacy.loading', lang)
            : undefined,
          showCaret: !isPrivacyOptionsLoading,
        }] : []),
      ],
    },
    {
      title: t('settings.sections.danger_zone', lang),
      danger: true,
      data: [
        { label: t('settings.menu.reset_db.title', lang), screen: 'ResetDB', icon: Trash, desc: t('settings.menu.reset_db.desc', lang), danger: true },
        ...(embedded && user ? [signOut] : []),
      ],
    },
  ];

  return { sections, isLoggingOut, themeColors, lang };
}
