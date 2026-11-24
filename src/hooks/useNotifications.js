import { useCallback, useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";

import { useScheduleData } from "../context/ScheduleProvider";
import {
  markAllNotificationsAsRead,
  markLocalNotificationsRead,
  markNotificationAsRead,
  refreshNotificationFeed,
  subscribeToNotificationFeed,
  subscribeToNotifications,
} from "../services/notificationService";

// Timers longer than this drift on sleeping devices; the feed is simply re-read then.
const MAX_FEED_TIMER_MS = 60 * 60 * 1000;

const timestampToMs = (value) => {
  if (!value) return null;
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (value instanceof Date) return value.getTime();
  if (typeof value.toMillis === "function") return value.toMillis();
  if (value.seconds) return value.seconds * 1000;
  return null;
};

// One list for the notification center: account notifications from the cloud and the reminders and daily
// overviews that have come due on this device. Items are newest first.
export default function useNotifications({ enabled = true } = {}) {
  const { user, guest } = useScheduleData();
  const userId = guest ? null : user?.uid || null;
  const [accountNotifications, setAccountNotifications] = useState([]);
  const [accountLoading, setAccountLoading] = useState(Boolean(enabled && userId));
  const [feed, setFeed] = useState(null);

  useEffect(() => {
    if (!enabled || !userId) {
      setAccountNotifications([]);
      setAccountLoading(false);
      return () => {};
    }

    let isMounted = true;
    setAccountLoading(true);
    const unsubscribe = subscribeToNotifications(userId, (items) => {
      if (!isMounted) return;
      setAccountNotifications(items);
      setAccountLoading(false);
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [enabled, userId]);

  useEffect(() => (enabled ? subscribeToNotificationFeed(setFeed) : undefined), [enabled]);

  const nextAt = useMemo(() => (
    feed?.upcoming.reduce((earliest, item) => (earliest === null || item.createdAt < earliest ? item.createdAt : earliest), null) ?? null
  ), [feed]);

  useEffect(() => {
    if (!enabled) return undefined;
    const refresh = () => { refreshNotificationFeed().catch(() => {}); };
    refresh();
    const delay = nextAt ? Math.min(Math.max(nextAt - Date.now(), 0) + 500, MAX_FEED_TIMER_MS) : MAX_FEED_TIMER_MS;
    const timeoutId = setTimeout(refresh, delay);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => {
      clearTimeout(timeoutId);
      subscription.remove();
    };
  }, [enabled, nextAt]);

  const notifications = useMemo(() => [
    ...accountNotifications.map((notification) => ({
      ...notification,
      source: "account",
      createdAt: timestampToMs(notification.createdAt),
      readAt: timestampToMs(notification.readAt),
    })),
    ...(feed?.delivered || []).map((notification) => ({ ...notification, source: "local" })),
  ].sort((left, right) => (right.createdAt || 0) - (left.createdAt || 0)), [accountNotifications, feed]);

  const unreadNotifications = useMemo(
    () => notifications.filter((notification) => !notification.readAt),
    [notifications]
  );

  const markRead = useCallback(async (notification) => {
    if (!notification?.id || notification.readAt) return;
    if (notification.source === "local") {
      await markLocalNotificationsRead([notification.id]);
    } else if (userId) {
      await markNotificationAsRead(userId, notification.id);
    }
  }, [userId]);

  const markAllRead = useCallback(async () => {
    const localIds = unreadNotifications
      .filter((notification) => notification.source === "local")
      .map((notification) => notification.id);
    const hasAccountUnread = unreadNotifications.some((notification) => notification.source === "account");
    await Promise.all([
      localIds.length > 0 ? markLocalNotificationsRead(localIds) : null,
      hasAccountUnread && userId ? markAllNotificationsAsRead(userId) : null,
    ]);
  }, [unreadNotifications, userId]);

  return {
    notifications,
    unreadNotifications,
    unreadCount: unreadNotifications.length,
    loading: accountLoading,
    hasAccount: Boolean(userId),
    markRead,
    markAllRead,
  };
}
