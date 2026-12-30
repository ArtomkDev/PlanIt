import React, { useCallback, useMemo, useState } from "react";
import {
  Animated,
  LayoutAnimation,
  Platform,
  Pressable,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  TouchableOpacity,
  UIManager,
  View,
} from "react-native";
import Reanimated from "react-native-reanimated";
import {
  ArrowsDownUp,
  Bell,
  CalendarDots,
  CaretDown,
  CaretUp,
  CheckCircle,
  DeviceMobile,
  GearSix,
  Gift,
  Megaphone,
  Monitor,
  SignIn,
} from "phosphor-react-native";
import { useNavigation } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import themes from "../../../config/themes";
import { getSafeBottomPadding } from "../../../config/layoutMetrics";
import { NOTIFICATION_TYPES } from "../../../config/notificationTypes";
import { RADIUS, SPACE, TYPE } from "../../../config/uiTokens";
import { useNotificationDrawer } from "../../../context/NotificationDrawerContext";
import { useScheduleDate } from "../../../context/ScheduleDateContext";
import { useTimeFormat } from "../../../context/TimeFormatContext";
import { useScheduleActions, useScheduleData } from "../../../context/ScheduleProvider";
import { buildAccessRequestContent } from "../../../services/notificationService";
import useNotifications from "../../../hooks/useNotifications";
import useReducedMotionPreference from "../../../hooks/useReducedMotionPreference";
import useScrollEdgeBlur from "../../../hooks/useScrollEdgeBlur";
import AnnouncementDetails, { getAnnouncementCopy } from "../../../components/AnnouncementDetails";
import AccountAvatar from "../../../components/ui/AccountAvatar";
import AppButton from "../../../components/ui/AppButton";
import AppGlass from "../../../components/ui/AppGlass";
import BlymPose from "../../../components/ui/BlymPose";
import EdgeGradientScrim, { HEADER_FADE_EXTENT } from "../../../components/ui/EdgeGradientScrim";
import GlassHeaderLayout, { HeaderCutouts } from "../../../components/ui/GlassHeaderLayout";
import IconButton from "../../../components/ui/IconButton";
import MorphingLoader from "../../../components/ui/MorphingLoader";
import TabSwitcher from "../../../components/ui/TabSwitcher";
import { t, getLocale } from "../../../utils/i18n";
import { triggerHaptic } from "../../../utils/haptics";
import { describeOrbitGift } from "../../../utils/orbitGifts";
import { formatCalendarDate, formatMinutesToTime } from "../../../utils/scheduleTime";
import { parseWidgetLessonIntent } from "../../../widgets/widgetLinking";

if (Platform.OS === "android" && UIManager.setLayoutAnimationEnabledExperimental && global._IS_FABRIC !== true) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

// The drawer is narrower than the screen. Its edge blurs reach under the app's rounded corner beside it,
// so their side never shows as a line.
const IOS_DRAWER_EDGE_BLEED = 64;
const CARD_EXPAND_ANIMATION = {
  duration: 220,
  create: { type: "easeInEaseOut", property: "opacity" },
  update: { type: "easeInEaseOut" },
  delete: { type: "easeInEaseOut", property: "opacity" },
};

const configureCardLayoutAnimation = () => {
  if (!LayoutAnimation?.configureNext) return;

  try {
    LayoutAnimation.configureNext(CARD_EXPAND_ANIMATION);
  } catch {
    // Some web/native runtimes can no-op LayoutAnimation; expansion still works.
  }
};

const FILTERS = {
  all: () => true,
  unread: (notification) => !notification.readAt,
  gifts: (notification) => notification.source === "gift",
  classes: (notification) => notification.source === "local",
  account: (notification) => notification.source === "account",
};

const TYPE_ICONS = {
  [NOTIFICATION_TYPES.LESSON_REMINDER]: Bell,
  [NOTIFICATION_TYPES.TASK_REMINDER]: Bell,
  [NOTIFICATION_TYPES.DAILY_SUMMARY]: CalendarDots,
  [NOTIFICATION_TYPES.ACCOUNT_LOGIN]: SignIn,
};

const LONG_DATE_OPTIONS = { weekday: "long", day: "numeric", month: "long" };
const dateFormatters = new Map();

const getCachedFormatter = (cache, locale, options) => {
  if (!cache.has(locale)) {
    try {
      cache.set(locale, new Intl.DateTimeFormat(locale, options));
    } catch {
      cache.set(locale, null);
    }
  }
  return cache.get(locale);
};

const formatLongDate = (date, locale) => {
  if (!date || Number.isNaN(date.getTime())) return "";
  const formatter = getCachedFormatter(dateFormatters, locale, LONG_DATE_OPTIONS);
  return formatter ? formatter.format(date) : date.toLocaleDateString(locale, LONG_DATE_OPTIONS);
};

const formatShortTime = (ms, clock) => {
  if (!ms) return "";
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "";
  return clock.time(formatMinutesToTime(date.getHours() * 60 + date.getMinutes()));
};

const parseSummaryDate = (value) => {
  if (typeof value !== "string") return null;
  const date = new Date(`${value}T00:00:00`);
  return !Number.isNaN(date.getTime()) && formatCalendarDate(date) === value ? date : null;
};

const getReminderLessonIntent = (data) => {
  const { scheduleId, lessonIndex, startAt, url } = data || {};
  if (!scheduleId || !Number.isInteger(lessonIndex) || lessonIndex < 0) return null;

  // The link preserves the class day even if the device has since changed time zones.
  if (typeof url === "string" && url.startsWith("planit://widget/lesson?")) {
    const intent = parseWidgetLessonIntent(new URL(url).searchParams.get("lessonViewIntent"));
    if (intent?.scheduleId === scheduleId && intent.lessonRef.lessonIndex === lessonIndex) return intent;
  }
  const start = new Date(startAt);
  if (!startAt || Number.isNaN(start.getTime())) return null;
  return {
    requestId: `notification-${Date.now()}`,
    scheduleId,
    lessonRef: { scheduleId, date: formatCalendarDate(start), lessonIndex },
  };
};

const startOfDay = (ms) => {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
};

const groupByDay = (notifications, lang, locale) => {
  const today = startOfDay(Date.now());
  const yesterday = startOfDay(today - 12 * 60 * 60 * 1000);
  const groups = [];
  notifications.forEach((notification) => {
    const day = startOfDay(notification.createdAt || 0);
    let group = groups.at(-1);
    if (group?.day !== day) {
      const label = day === today
        ? t("common.today", lang)
        : day === yesterday
          ? t("common.yesterday", lang)
          : formatLongDate(new Date(day), locale);
      group = { key: String(day), day, label, isFirst: groups.length === 0, data: [] };
      groups.push(group);
    }
    group.data.push(notification);
  });
  return groups;
};

const getNotificationKey = (item) => item.source + ":" + item.id;
const NotificationSeparator = () => <View style={styles.itemSeparator} />;

// The center states what the notification was about; "in 15 min" would be wrong by the time it is read here.
const getNotificationContent = (notification, lang, locale, clock) => {
  if (notification.source === "gift") {
    const { title, reason, deadline } = describeOrbitGift(notification, lang, notification.giftUntil);
    return { title, message: [reason, deadline].join("\n") };
  }
  if (notification.source === "system") {
    const copy = getAnnouncementCopy(notification, lang);
    return { title: copy.title, message: copy.body };
  }
  const data = notification.data || {};
  if (notification.type === NOTIFICATION_TYPES.TASK_REMINDER) {
    return { title: data.title, message: [data.body, data.scheduleName].filter(Boolean).join(" · ") };
  }
  if (notification.type === NOTIFICATION_TYPES.LESSON_REMINDER) {
    return {
      title: data.subject || t("common.class", lang),
      message: [clock.range(data.start, data.end, "–"), data.location, data.scheduleName].filter(Boolean).join(" · "),
    };
  }
  if (notification.type === NOTIFICATION_TYPES.DAILY_SUMMARY) {
    const date = formatLongDate(parseSummaryDate(data.date), locale);
    return {
      title: date ? t("schedule.reminders.summary_feed_title", lang, {
        count: data.count,
        date: date.charAt(0).toUpperCase() + date.slice(1),
      }) : t("settings.notifications.types.daily_summary.title", lang),
      message: [
        t("schedule.reminders.summary_body", lang, { ...data, start: clock.time(data.start), end: clock.time(data.end) }),
        data.scheduleName,
      ].filter(Boolean).join(" · "),
    };
  }
  if (notification.type === NOTIFICATION_TYPES.SCHEDULE_ACCESS) {
    const { title, body } = buildAccessRequestContent(notification, lang);
    return { title, message: notification.comment ? `${body}\n${notification.comment}` : body };
  }
  if (notification.type === NOTIFICATION_TYPES.ACCOUNT_LOGIN) {
    return {
      title: t("settings.notifications.types.account_login.title", lang),
      message: t("settings.notifications.account_login_message", lang, {
        deviceName: notification.deviceName || t("settings.device_screen.unknown_device", lang),
      }),
    };
  }
  return {
    title: notification.title || t("settings.menu.notifications.title", lang),
    message: notification.message || "",
  };
};

const NotificationCard = React.memo(function NotificationCard({
  notification,
  isExpanded,
  lang,
  locale,
  themeColors,
  onPress,
  onOpenDevices,
}) {
  const clock = useTimeFormat();
  const isUnread = !notification.readAt;
  const isAccount = notification.type === NOTIFICATION_TYPES.ACCOUNT_LOGIN;
  const isSystem = notification.source === "system";
  const isGift = notification.source === "gift";
  const expandable = isAccount || isSystem;
  const { title, message } = useMemo(
    () => getNotificationContent(notification, lang, locale, clock),
    [lang, locale, notification, clock],
  );
  const Icon = isGift ? Gift : isSystem ? Megaphone : TYPE_ICONS[notification.type] || Bell;
  const Caret = isExpanded ? CaretUp : CaretDown;
  const isAccessRequest = notification.type === NOTIFICATION_TYPES.SCHEDULE_ACCESS && !notification.decision;
  const time = useMemo(
    () => isSystem
      ? new Date(notification.createdAt).toLocaleDateString(locale, { day: "numeric", month: "short" })
      : formatShortTime(notification.createdAt, clock),
    [clock, isSystem, locale, notification.createdAt],
  );
  const handlePress = useCallback(() => onPress(notification), [notification, onPress]);

  const deviceName = isAccount
    ? notification.deviceName || t("settings.device_screen.unknown_device", lang)
    : null;
  const platform = isAccount
    ? notification.platform || t("settings.notifications.unknown_platform", lang)
    : null;
  const ipAddress = isAccount
    ? notification.ipAddress || t("settings.notifications.unknown_ip", lang)
    : null;
  const DeviceIcon = platform === "Web" ? Monitor : DeviceMobile;

  return (
    <View
      style={[
        styles.notificationCard,
        {
          backgroundColor: themeColors.backgroundColor2,
          borderColor: isUnread ? themeColors.accentColor + "55" : themeColors.borderColor,
        },
      ]}
    >
      {isUnread && <View style={[styles.unreadRail, { backgroundColor: themeColors.accentColor }]} />}

      <View style={styles.notificationBody}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={[isSystem && t("settings.notifications.from_planit", lang), title, message, time].filter(Boolean).join(". ")}
          accessibilityState={expandable ? { expanded: isExpanded } : undefined}
          aria-expanded={expandable ? isExpanded : undefined}
          activeOpacity={0.74}
          onPress={handlePress}
          style={styles.notificationMain}
        >
          {isAccessRequest ? (
            <AccountAvatar name={notification.displayName} photoURL={notification.photoURL} size={34}
              themeColors={themeColors} style={styles.requesterAvatar} />
          ) : (
            <View style={[styles.iconContainer, { backgroundColor: themeColors.accentColor + "15" }]}>
              <Icon size={19} color={themeColors.accentTextColor} weight={isUnread ? "fill" : "regular"} />
            </View>
          )}

          <View style={styles.notificationContent}>
            <View style={styles.notificationHeader}>
              <Text
                style={[styles.notificationTitle, !isUnread && styles.notificationTitleRead, { color: themeColors.textColor }]}
                numberOfLines={isExpanded || isGift ? undefined : 2}
              >
                {title}
              </Text>
              <Text style={[styles.time, { color: isUnread ? themeColors.accentTextColor : themeColors.textColor2 }]}>
                {time}
              </Text>
              {isSystem && <Caret size={14} color={themeColors.textColor2} />}
            </View>

            {!!message && (
              <Text
                style={[styles.message, { color: themeColors.textColor2 }]}
                numberOfLines={isExpanded || isGift ? undefined : 2}
              >
                {message}
              </Text>
            )}
          </View>
        </TouchableOpacity>

        {isGift && <AppButton
          themeColors={themeColors}
          label={t("premium.gift_open", lang)}
          accessibilityLabel={[t("premium.gift_open", lang), title, message].join(". ")}
          variant="tinted"
          style={styles.cardAction}
          onPress={handlePress}
        />}
        {isSystem && isExpanded && <AnnouncementDetails item={notification} lang={lang} themeColors={themeColors} />}
        {isAccount && isExpanded && (
          <View style={styles.detailBlock}>
            <View style={styles.detailLine}>
              <DeviceIcon size={13} color={themeColors.textColor2} />
              <Text style={[styles.detailText, { color: themeColors.textColor2 }]}>
                {t("settings.notifications.device", lang)}: {deviceName}
              </Text>
            </View>
            <Text style={[styles.detailText, styles.detailTextIndented, { color: themeColors.textColor2 }]}>
              {t("settings.about_screen.platform", lang)}: {platform}
            </Text>
            <Text style={[styles.detailText, styles.detailTextIndented, { color: themeColors.textColor2 }]}>
              {t("settings.notifications.ip_address", lang)}: {ipAddress}
            </Text>
            <AppButton
              variant="tinted"
              themeColors={themeColors}
              label={t("settings.notifications.manage_devices", lang)}
              onPress={onOpenDevices}
              style={styles.cardAction}
            />
          </View>
        )}
      </View>
    </View>
  );
});

export default function NotificationInboxPanel({ backgroundColor, compact = false, listMotionStyle, onClose }) {
  const { global, lang, schedules } = useScheduleData();
  const { setGlobalDraft } = useScheduleActions();
  const navigation = useNavigation();
  const scheduleDate = useScheduleDate();
  const { drawerContentInset } = useNotificationDrawer();
  const insets = useSafeAreaInsets();
  const {
    notifications,
    unreadCount,
    loading,
    hasAccount,
    giftsEnabled,
    markRead,
    markAllRead,
  } = useNotifications();
  const [filter, setFilter] = useState("all");
  const [newestFirst, setNewestFirst] = useState(true);
  const [markingAll, setMarkingAll] = useState(false);
  const [expandedNotificationIds, setExpandedNotificationIds] = useState(() => new Set());
  const reduceMotion = useReducedMotionPreference();

  const [mode, accent] = global?.theme || ["light", "blue"];
  const themeColors = useMemo(() => themes.getColors(mode, accent), [mode, accent]);
  const locale = getLocale(lang);
  const resolvedBackgroundColor = backgroundColor || themeColors.backgroundColor;
  const topPadding = compact ? SPACE.md : Math.max(insets.top, 8) + 8;
  const sidePadding = compact ? SPACE.lg : 24;
  const leadingPadding = compact ? sidePadding : drawerContentInset + 24;
  const isIosDrawer = Platform.OS === "ios" && !compact;
  const useIosEdgeFade = isIosDrawer && (global?.blur ?? true);
  const edges = useScrollEdgeBlur({ enabled: useIosEdgeFade });
  const List = isIosDrawer ? Animated.SectionList : SectionList;
  const [headerHeight, setHeaderHeight] = useState(() => topPadding + 138);

  const unreadGifts = notifications.filter(item => item.source === "gift" && !item.readAt).length;
  const filters = useMemo(() => [
    { id: "all", label: t("settings.notifications.filter_all", lang) },
    ...(giftsEnabled ? [{ id: "gifts", label: t("settings.notifications.filter_gifts", lang), count: unreadGifts || undefined }] : []),
    { id: "unread", label: t("settings.notifications.filter_unread", lang) },
    { id: "classes", label: t("settings.notifications.filter_classes", lang) },
    ...(hasAccount ? [{ id: "account", label: t("settings.notifications.filter_account", lang) }] : []),
  ], [giftsEnabled, hasAccount, lang, unreadGifts]);
  const activeFilter = filters.some((item) => item.id === filter) ? filter : "all";

  const sections = useMemo(() => {
    const filtered = notifications.filter(item => FILTERS[activeFilter](item)
      || (activeFilter === "unread" && item.source === "system" && expandedNotificationIds.has(getNotificationKey(item))));
    if (!newestFirst) filtered.reverse();
    const system = filtered.filter(item => item.source === "system");
    const days = groupByDay(filtered.filter(item => item.source !== "system"), lang, locale);
    if (!system.length) return days;
    if (days.length) days[0].isFirst = false;
    return [{ key: "system", label: t("settings.notifications.from_planit", lang), isFirst: true, data: system }, ...days];
  }, [activeFilter, expandedNotificationIds, lang, locale, newestFirst, notifications]);

  const handleMarkAllAsRead = useCallback(async () => {
    if (unreadCount === 0 || markingAll) return;

    try {
      setMarkingAll(true);
      await markAllRead();
      triggerHaptic("success");
    } catch (error) {
      triggerHaptic("error");
      console.error(error);
    } finally {
      setMarkingAll(false);
    }
  }, [markAllRead, markingAll, unreadCount]);

  const markOneRead = useCallback((notification) => {
    markRead(notification).catch((error) => {
      triggerHaptic("error");
      console.error(error);
    });
  }, [markRead]);

  const openInTabs = useCallback((screen, params) => {
    onClose?.();
    navigation.navigate("Tabs", { screen, params });
  }, [navigation, onClose]);

  const openNotificationSettings = useCallback(() => {
    triggerHaptic("open");
    openInTabs("SettingsTab", { screen: "NotificationsScreen", initial: false });
  }, [openInTabs]);

  const actionStateRef = React.useRef(null);
  actionStateRef.current = {
    markOneRead,
    openInTabs,
    notifications,
    giftsEnabled,
    openShare: code => {
      onClose?.();
      navigation.navigate("SharedSchedule", { code });
    },
    reduceMotion,
    scheduleDate, schedules, setGlobalDraft, currentScheduleId: global?.currentScheduleId,
  };

  const openDevices = useCallback(() => {
    triggerHaptic("open");
    actionStateRef.current.openInTabs("SettingsTab", { screen: "DeviceManagement", initial: false });
  }, []);

  const openGift = useCallback(notification => {
    const state = actionStateRef.current;
    if (!state.giftsEnabled || !state.notifications.includes(notification)) return;
    triggerHaptic("open");
    state.markOneRead(notification);
    state.openInTabs("SettingsTab", { screen: "Premium", initial: false, params: { giftId: notification.giftId } });
  }, []);

  const handleNotificationPress = useCallback((notification) => {
    if (!notification?.id) return;
    const {
      markOneRead: markOne,
      openInTabs: navigateToTab,
      reduceMotion: prefersReducedMotion,
      scheduleDate: currentScheduleDate,
    } = actionStateRef.current;
    triggerHaptic(notification.readAt ? "selection" : "success");
    markOne(notification);

    if (notification.type === NOTIFICATION_TYPES.SCHEDULE_ACCESS) {
      if (notification.decision) actionStateRef.current.openShare(notification.code);
      else navigateToTab("SettingsTab", { screen: "SharedScheduleDetails", params: { code: notification.code }, initial: false });
      return;
    }
    if (notification.type === NOTIFICATION_TYPES.TASK_REMINDER) {
      navigateToTab("TasksTab");
      return;
    }
    if (notification.type === NOTIFICATION_TYPES.LESSON_REMINDER) {
      const lessonViewIntent = getReminderLessonIntent(notification.data);
      navigateToTab("ScheduleTab", lessonViewIntent ? { lessonViewIntent } : undefined);
      return;
    }
    if (notification.type === NOTIFICATION_TYPES.DAILY_SUMMARY) {
      const { currentScheduleId } = actionStateRef.current;
      const id = notification.data?.scheduleId || currentScheduleId;
      const available = id && actionStateRef.current.schedules.some(item => item.id === id);
      if (available && id !== currentScheduleId) {
        actionStateRef.current.setGlobalDraft(previous => ({ ...previous, currentScheduleId: id }));
      }
      navigateToTab("ScheduleTab");
      const date = parseSummaryDate(notification.data?.date);
      if (date && available) currentScheduleDate?.requestDate(date, id, currentScheduleId);
      return;
    }

    if (notification.source !== "system" && notification.type !== NOTIFICATION_TYPES.ACCOUNT_LOGIN) return;
    if (!prefersReducedMotion) configureCardLayoutAnimation();
    setExpandedNotificationIds((currentIds) => {
      const nextIds = new Set(currentIds);
      const key = getNotificationKey(notification);
      if (nextIds.has(key)) nextIds.delete(key);
      else nextIds.add(key);
      return nextIds;
    });
  }, []);

  const emptyKey = activeFilter === "gifts" ? "settings.notifications.empty_gifts" : activeFilter === "unread"
    ? "settings.notifications.empty_unread"
    : "settings.notifications.empty";

  const listExtraData = useMemo(
    () => ({ expandedNotificationIds, themeColors }),
    [expandedNotificationIds, themeColors],
  );

  const renderSectionHeader = useCallback(({ section }) => (
    <Text
      accessibilityRole="header"
      style={[
        styles.groupLabel,
        !section.isFirst && styles.groupLabelSpaced,
        { color: themeColors.textColor2 },
      ]}
    >
      {section.label}
    </Text>
  ), [themeColors.textColor2]);

  const renderNotificationItem = useCallback(({ item }) => (
    <NotificationCard
      notification={item}
      isExpanded={expandedNotificationIds.has(getNotificationKey(item))}
      lang={lang}
      locale={locale}
      themeColors={themeColors}
      onPress={item.source === "gift" ? openGift : handleNotificationPress}
      onOpenDevices={openDevices}
    />
  ), [expandedNotificationIds, handleNotificationPress, lang, locale, openDevices, openGift, themeColors]);

  const listEmptyComponent = useMemo(() => (
    loading && (notifications.length === 0 || activeFilter === "gifts") ? (
      <View style={styles.emptyState}>
        <MorphingLoader size={36} color={themeColors.textColor2} />
      </View>
    ) : (
      <View style={styles.emptyState}>
        <BlymPose mood="sleeping" size={92} />
        <Text style={[styles.emptyText, { color: themeColors.textColor2 }]}>
          {t(emptyKey, lang)}
        </Text>
      </View>
    )
  ), [activeFilter, emptyKey, lang, loading, notifications.length, themeColors.textColor2]);

  const sortLabel = (
    <>
      <ArrowsDownUp size={16} color={themeColors.accentTextColor} weight="bold" />
      <Text style={[styles.sortText, { color: themeColors.accentTextColor }]}>
        {t(newestFirst ? "settings.notifications.sort_newest" : "settings.notifications.sort_oldest", lang)}
      </Text>
    </>
  );

  const filterTabs = (
    <TabSwitcher
      tabs={filters}
      activeTab={activeFilter}
      insideHorizontalScroll={giftsEnabled}
      onTabPress={(id) => {
        triggerHaptic("selection");
        setExpandedNotificationIds(new Set());
        setFilter(id);
      }}
      themeColors={themeColors}
      containerBackgroundColor={themeColors.backgroundColor2}
      containerBorderColor={themeColors.borderColor}
      style={giftsEnabled && styles.giftTabs}
    />
  );
  const headerContent = (
    <>
      <View
        style={[
          styles.topBar,
          {
            paddingTop: topPadding,
            paddingLeft: compact ? sidePadding : leadingPadding + 4,
            paddingRight: compact ? sidePadding : 20,
          },
        ]}
      >
        <View style={styles.titleGroup}>
          <Text
            accessibilityRole="header"
            style={[styles.title, compact && styles.titleCompact, { color: themeColors.textColor }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
          >
            {t("settings.menu.notifications.title", lang)}
          </Text>
          {unreadCount > 0 && (
            <View style={[styles.unreadCountBadge, { backgroundColor: themeColors.accentColor }]}>
              <Text style={[styles.unreadCountText, { color: themeColors.textOnAccent }]}>
                {unreadCount > 99 ? "99+" : unreadCount}
              </Text>
            </View>
          )}
        </View>

        <View style={styles.headerActions}>
          {unreadCount > 0 && (
            <IconButton
              icon={CheckCircle}
              iconSize={21}
              iconWeight="bold"
              variant={isIosDrawer ? "glass" : "plain"}
              color={themeColors.accentTextColor}
              themeColors={themeColors}
              accessibilityLabel={t("settings.notifications.mark_all_read", lang)}
              tooltip={t("settings.notifications.mark_all_read", lang)}
              loading={markingAll}
              onPress={handleMarkAllAsRead}
            />
          )}
          <IconButton
            icon={GearSix}
            iconSize={21}
            variant={isIosDrawer ? "glass" : "plain"}
            themeColors={themeColors}
            accessibilityLabel={t("settings.notifications.settings_title", lang)}
            tooltip={t("settings.notifications.settings_title", lang)}
            onPress={openNotificationSettings}
          />
        </View>
      </View>

      <View style={[styles.toolbar, { paddingLeft: leadingPadding, paddingRight: sidePadding }]}>
        {giftsEnabled
          ? <ScrollView horizontal contentContainerStyle={styles.filterStrip}>{filterTabs}</ScrollView>
          : filterTabs}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("settings.notifications.sort_label", lang, {
            order: t(newestFirst ? "settings.notifications.sort_newest" : "settings.notifications.sort_oldest", lang),
          })}
          onPress={() => {
            triggerHaptic("selection");
            setNewestFirst((value) => !value);
          }}
          style={({ pressed }) => isIosDrawer
            ? [styles.iosSortButton, pressed && !reduceMotion && styles.iosGlassPressed]
            : [styles.sortButton, { opacity: pressed ? 0.6 : 1 }]}
        >
          {isIosDrawer ? (
            <AppGlass variant="control" interactive borderRadius={RADIUS.pill} themeColors={themeColors}
              style={styles.sortGlass}>
              {sortLabel}
            </AppGlass>
          ) : sortLabel}
        </Pressable>
      </View>
    </>
  );

  const list = (
    <List
      {...edges?.scrollProps}
      sections={sections}
      keyExtractor={getNotificationKey}
      renderItem={renderNotificationItem}
      renderSectionHeader={renderSectionHeader}
      ItemSeparatorComponent={NotificationSeparator}
      ListEmptyComponent={listEmptyComponent}
      extraData={listExtraData}
      stickySectionHeadersEnabled={false}
      initialNumToRender={10}
      maxToRenderPerBatch={8}
      windowSize={7}
      style={styles.list}
      contentContainerStyle={[
        styles.content,
        sections.length === 0 && styles.emptyContent,
        {
          paddingTop: isIosDrawer ? headerHeight : 4,
          paddingLeft: leadingPadding,
          paddingRight: sidePadding,
          paddingBottom: compact
            ? 20
            : isIosDrawer
              ? getSafeBottomPadding(insets.bottom, 28, 28)
              : getSafeBottomPadding(insets.bottom, 24, 16),
        },
      ]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    />
  );

  return (
    <View style={[styles.container, { backgroundColor: resolvedBackgroundColor }]}>
      {isIosDrawer ? (
        <>
          <Reanimated.View style={[styles.list, listMotionStyle]}>{list}</Reanimated.View>
          <View
            pointerEvents="box-none"
            style={[
              styles.iosFloatingHeader,
              !useIosEdgeFade && { backgroundColor: themeColors.backgroundColor },
            ]}
            onLayout={(event) => {
              const nextHeight = Math.ceil(event.nativeEvent.layout.height);
              if (nextHeight > 0 && Math.abs(nextHeight - headerHeight) > 1) {
                setHeaderHeight(nextHeight);
              }
            }}
          >
            {/* Like the tab screens, the glass controls cut holes in the edge blur instead of blurring under it. */}
            <GlassHeaderLayout
              pointerEvents="box-none"
              enabled={useIosEdgeFade && global?.liquidGlass !== false}
              backdrop={useIosEdgeFade && (
                // The cutouts are measured from the header, and the blur starts IOS_DRAWER_EDGE_BLEED to its left.
                <HeaderCutouts.Consumer>
                  {(holes) => (
                    <EdgeGradientScrim
                      edge="top"
                      color={themeColors.backgroundColor}
                      height={headerHeight + HEADER_FADE_EXTENT}
                      headerTop={topPadding}
                      intensity="header"
                      blurOpacity={edges?.top}
                      headerGlass={holes && holes.map((hole) => ({ ...hole, x: hole.x + IOS_DRAWER_EDGE_BLEED }))}
                      style={styles.iosEdgeBleed}
                      debug={__DEV__}
                    />
                  )}
                </HeaderCutouts.Consumer>
              )}
            >
              {headerContent}
            </GlassHeaderLayout>
          </View>
          {useIosEdgeFade && (
            <EdgeGradientScrim
              edge="bottom"
              color={themeColors.backgroundColor}
              height={Math.max(insets.bottom, 16) + 64}
              intensity="subtle"
              blurOpacity={edges?.bottom}
              nativeBlur
              style={[styles.iosBottomFade, styles.iosEdgeBleed]}
            />
          )}
        </>
      ) : (
        <>
          {headerContent}
          {list}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    position: "relative",
  },
  iosFloatingHeader: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
  },
  iosBottomFade: {
    zIndex: 10,
  },
  iosEdgeBleed: {
    left: -IOS_DRAWER_EDGE_BLEED,
  },
  topBar: {
    minHeight: 70,
    paddingHorizontal: 20,
    paddingBottom: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  titleGroup: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACE.sm,
    paddingRight: SPACE.xs,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACE.xs,
  },
  // Beside the unread count and both actions, a drawer on a phone leaves the title about 125 px.
  title: {
    flexShrink: 1,
    fontSize: 20,
    fontWeight: "800",
    letterSpacing: 0,
  },
  // The popover is a compact surface, so its title takes the shared title role.
  titleCompact: { ...TYPE.title },
  unreadCountBadge: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 7,
  },
  unreadCountText: {
    fontSize: 12,
    fontWeight: "800",
  },
  toolbar: {
    gap: SPACE.sm,
    paddingBottom: SPACE.sm,
  },
  filterStrip: { flexGrow: 1 },
  giftTabs: { flexGrow: 1, minWidth: 360, marginBottom: 0 },
  sortButton: {
    alignSelf: "flex-end",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 32,
    paddingHorizontal: SPACE.xs,
  },
  iosSortButton: {
    alignSelf: "flex-end",
  },
  sortGlass: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 14,
  },
  iosGlassPressed: {
    transform: [{ scale: 0.96 }],
  },
  sortText: {
    ...TYPE.caption,
    fontWeight: "700",
  },
  list: {
    flex: 1,
  },
  content: {
    paddingTop: 4,
    paddingBottom: 28,
  },
  emptyContent: {
    flexGrow: 1,
    justifyContent: "center",
  },
  groupLabel: {
    ...TYPE.section,
    paddingHorizontal: 2,
    marginBottom: SPACE.sm,
  },
  groupLabelSpaced: {
    marginTop: SPACE.lg,
  },
  itemSeparator: {
    height: SPACE.sm,
  },
  notificationCard: {
    width: "100%",
    maxWidth: 620,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "flex-start",
    position: "relative",
    overflow: "hidden",
    borderRadius: RADIUS.small,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  iconContainer: {
    width: 34,
    height: 34,
    borderRadius: RADIUS.small,
    justifyContent: "center",
    alignItems: "center",
    marginRight: 11,
  },
  requesterAvatar: {
    marginRight: 11,
  },
  unreadRail: {
    position: "absolute",
    top: 10,
    bottom: 10,
    left: 0,
    width: 3,
    borderTopRightRadius: 3,
    borderBottomRightRadius: 3,
  },
  notificationContent: {
    flex: 1,
    minWidth: 0,
  },
  notificationBody: {
    flex: 1,
    minWidth: 0,
  },
  notificationMain: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
  },
  notificationHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: SPACE.sm,
  },
  notificationTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "700",
  },
  notificationTitleRead: {
    fontWeight: "600",
  },
  time: {
    ...TYPE.caption,
    lineHeight: 20,
  },
  message: {
    fontSize: 13,
    lineHeight: 18,
    marginTop: 3,
  },
  detailBlock: {
    marginTop: 6,
    gap: 4,
  },
  detailLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minWidth: 0,
  },
  detailText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "500",
  },
  detailTextIndented: {
    flex: 0,
    paddingLeft: 19,
  },
  cardAction: {
    marginTop: SPACE.sm,
  },
  emptyState: {
    minHeight: 180,
    justifyContent: "center",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 24,
  },
  emptyText: {
    textAlign: "center",
    fontSize: 15,
    fontWeight: "500",
  },
});
