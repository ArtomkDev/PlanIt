import { useCallback, useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";

import { useScheduleData } from "../context/ScheduleProvider";
import { subscribeToAnnouncements } from "../services/announcementService";
import {
  markAllNotificationsAsRead,
  markLocalNotificationsRead,
  markNotificationAsRead,
  refreshNotificationFeed,
  subscribeToNotificationFeed,
  subscribeToNotifications,
} from "../services/notificationService";
import { timestampToMs } from "../utils/scheduleTime";

// Timers longer than this drift on sleeping devices; the feed is simply re-read then.
const MAX_FEED_TIMER_MS = 60 * 60 * 1000;

// Shared per-account subscription store so multiple consumers (badge + drawer) reuse one Firestore listener.
const accountStores = new Map();
const acquireAccountNotifications = (userId, listener) => {
  let store = accountStores.get(userId);
  if (!store) {
    store = {
      items: [],
      loading: true,
      listeners: new Set(),
      unsubscribe: null,
    };
    accountStores.set(userId, store);
    store.unsubscribe = subscribeToNotifications(userId, (items) => {
      store.items = items;
      store.loading = false;
      store.listeners.forEach((cb) => cb(store.items, store.loading));
    });
  }
  store.listeners.add(listener);
  listener(store.items, store.loading);
  return () => {
    store.listeners.delete(listener);
    if (store.listeners.size === 0) {
      store.unsubscribe?.();
      accountStores.delete(userId);
    }
  };
};

// Shared local feed subscription + refresh timer across all mounted useNotifications consumers.
const localFeedStore = {
  feed: null,
  announcements: [],
  unsubscribeAnnouncements: null,
  listeners: new Set(),
  unsubscribeFeed: null,
  appStateSubscription: null,
  timeoutId: null,
  refreshing: false,
};

const getNextUpcomingAt = (feed) => (
  feed?.upcoming?.reduce((earliest, item) => (earliest === null || item.createdAt < earliest ? item.createdAt : earliest), null) ?? null
);

const runLocalFeedRefresh = () => {
  if (localFeedStore.refreshing || localFeedStore.listeners.size === 0) return;
  localFeedStore.refreshing = true;
  refreshNotificationFeed()
    .catch(() => {})
    .finally(() => {
      localFeedStore.refreshing = false;
      scheduleLocalFeedRefresh();
    });
};

const scheduleLocalFeedRefresh = () => {
  if (localFeedStore.timeoutId) {
    clearTimeout(localFeedStore.timeoutId);
    localFeedStore.timeoutId = null;
  }
  if (localFeedStore.listeners.size === 0 || localFeedStore.refreshing) return;
  const nextAt = getNextUpcomingAt(localFeedStore.feed);
  const delay = nextAt ? Math.min(Math.max(nextAt - Date.now(), 0) + 500, MAX_FEED_TIMER_MS) : MAX_FEED_TIMER_MS;
  localFeedStore.timeoutId = setTimeout(() => {
    localFeedStore.timeoutId = null;
    runLocalFeedRefresh();
  }, delay);
};

const notifyLocalFeed = () => {
  const { feed, announcements, listeners } = localFeedStore;
  if (feed) listeners.forEach(cb => cb({ ...feed, announcements }));
};

const acquireLocalFeed = (listener) => {
  const firstListener = localFeedStore.listeners.size === 0;
  localFeedStore.listeners.add(listener);
  if (firstListener) {
    localFeedStore.unsubscribeAnnouncements = subscribeToAnnouncements(items => {
      localFeedStore.announcements = items;
      notifyLocalFeed();
    });
    localFeedStore.unsubscribeFeed = subscribeToNotificationFeed((nextFeed) => {
      localFeedStore.feed = nextFeed;
      notifyLocalFeed();
      scheduleLocalFeedRefresh();
    });
    localFeedStore.appStateSubscription = AppState.addEventListener("change", (state) => {
      if (state === "active") runLocalFeedRefresh();
    });
    runLocalFeedRefresh();
  } else if (localFeedStore.feed !== null) {
    listener({ ...localFeedStore.feed, announcements: localFeedStore.announcements });
  }

  return () => {
    localFeedStore.listeners.delete(listener);
    if (localFeedStore.listeners.size > 0) return;
    clearTimeout(localFeedStore.timeoutId);
    localFeedStore.timeoutId = null;
    localFeedStore.appStateSubscription?.remove?.();
    localFeedStore.appStateSubscription = null;
    localFeedStore.unsubscribeFeed?.();
    localFeedStore.unsubscribeFeed = null;
    localFeedStore.unsubscribeAnnouncements?.();
    localFeedStore.unsubscribeAnnouncements = null;
    localFeedStore.announcements = [];
    localFeedStore.feed = null;
  };
};

// The source is assigned here, never by a notification payload.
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

    return acquireAccountNotifications(userId, (items, loading) => {
      setAccountNotifications(items);
      setAccountLoading(loading);
    });
  }, [enabled, userId]);

  useEffect(() => {
    if (enabled) return acquireLocalFeed(setFeed);
    setFeed(null);
  }, [enabled]);

  const notifications = useMemo(() => [
    ...accountNotifications.map((notification) => ({
      ...notification,
      source: "account",
      createdAt: timestampToMs(notification.createdAt),
      readAt: timestampToMs(notification.readAt),
    })),
    ...(feed?.delivered || []).map((notification) => ({ ...notification, source: "local" })),
    ...(feed?.announcements || []).map(item => ({
      ...item, source: "system", readAt: feed.announcementReads?.[item.id] || null,
    })),
  ].sort((left, right) => (right.createdAt || 0) - (left.createdAt || 0)), [accountNotifications, feed]);

  const unreadNotifications = useMemo(
    () => notifications.filter((notification) => !notification.readAt),
    [notifications]
  );

  const markRead = useCallback(async (notification) => {
    if (!notification?.id || notification.readAt) return;
    if (notification.source === "system") {
      await markLocalNotificationsRead([], [notification.id]);
    } else if (notification.source === "local") {
      await markLocalNotificationsRead([notification.id]);
    } else if (userId) {
      await markNotificationAsRead(userId, notification.id);
    }
  }, [userId]);

  const markAllRead = useCallback(async () => {
    const localIds = unreadNotifications
      .filter((notification) => notification.source === "local")
      .map((notification) => notification.id);
    const announcementIds = unreadNotifications
      .filter(notification => notification.source === "system")
      .map(notification => notification.id);
    const hasAccountUnread = unreadNotifications.some((notification) => notification.source === "account");
    await Promise.all([
      localIds.length || announcementIds.length ? markLocalNotificationsRead(localIds, announcementIds) : null,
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
