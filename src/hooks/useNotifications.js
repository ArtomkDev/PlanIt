import { useCallback, useEffect, useMemo, useState } from "react";
import { AppState, Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { orbitEnabled } from "../config/storeEdition.cjs";
import { useScheduleData } from "../context/ScheduleProvider";
import { useAccountAccess } from "../pages/Settings/AccountAccessContext";
import { subscribeToAnnouncements } from "../services/announcementService";
import {
  NOTIFICATION_INBOX_LIMIT,
  markAllNotificationsAsRead,
  markLocalNotificationsRead,
  markNotificationAsRead,
  refreshNotificationFeed,
  subscribeToNotificationFeed,
  subscribeToNotifications,
} from "../services/notificationService";
import { orbitGiftReadsKey, parseOrbitGiftReceipts } from "../utils/orbitGifts";
import { timestampToMs } from "../utils/scheduleTime";

// Timers longer than this drift on sleeping devices; the feed is simply re-read then.
const MAX_FEED_TIMER_MS = 60 * 60 * 1000;
const canClaimGifts = orbitEnabled && (Platform.OS === "web" || Platform.OS === "android");

// Shared per-account subscription store so multiple consumers (badge + drawer) reuse one Firestore listener.
const accountStores = new Map();

// Opening a system notification can precede the first inbox subscription.
const pendingGiftOperations = new Map();
function syncGiftReads(userId, ids = []) {
  const previous = pendingGiftOperations.get(userId) || Promise.resolve();
  const operation = previous.catch(() => {}).then(async () => {
    const key = orbitGiftReadsKey(userId);
    const cached = accountStores.get(userId)?.giftReads;
    let reads = cached ?? parseOrbitGiftReceipts(await AsyncStorage.getItem(key));
    const unread = ids.filter(id => !reads[id]);
    if (unread.length) {
      const now = Date.now();
      const entries = unread.map(id => [id, now]);
      reads = Object.fromEntries([...Object.entries(reads), ...entries].slice(-NOTIFICATION_INBOX_LIMIT));
      await AsyncStorage.setItem(key, JSON.stringify(reads));
    }
    const current = accountStores.get(userId);
    if (current && current.giftReads !== reads) {
      current.giftReads = reads;
      current.listeners.forEach(notify => notify());
    }
  });
  pendingGiftOperations.set(userId, operation);
  return operation.finally(() => {
    if (pendingGiftOperations.get(userId) === operation) pendingGiftOperations.delete(userId);
  });
}

export async function markOrbitGiftRead(userId, giftId) {
  if (!userId || !giftId || !canClaimGifts) return;
  await syncGiftReads(userId, [giftId]);
}

const acquireAccountNotifications = (userId, giftsEnabled, listener) => {
  let store = accountStores.get(userId);
  if (!store) {
    store = {
      items: [],
      loading: true,
      giftReads: null,
      listeners: new Set(),
      unsubscribe: null,
    };
    accountStores.set(userId, store);
    store.unsubscribe = subscribeToNotifications(userId, (items) => {
      store.items = items;
      store.loading = false;
      store.listeners.forEach(notify => notify());
    });
  }
  if (giftsEnabled && !store.giftLoad) {
    store.giftLoad = syncGiftReads(userId).catch(() => {
      store.giftLoadFailed = true;
      store.listeners.forEach(notify => notify());
    });
  }
  const notify = () => listener({
    userId, items: store.items, loading: store.loading, giftReads: store.giftReads ?? (store.giftLoadFailed ? {} : null),
  });
  store.listeners.add(notify);
  notify();
  return () => {
    store.listeners.delete(notify);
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
  const access = useAccountAccess();
  // iOS can show the receipt for an active term, never an offer to redeem.
  const hasActiveGift = orbitEnabled && access.account?.activeOrbitGift && access.account.giftUntil > Date.now();
  const giftsEnabled = !!(enabled && userId && user.emailVerified && (canClaimGifts || hasActiveGift));
  const [accountFeed, setAccountFeed] = useState(null);
  const current = enabled && userId && accountFeed?.userId === userId ? accountFeed : null;
  const [feed, setFeed] = useState(null);

  useEffect(() => {
    if (!enabled || !userId) {
      setAccountFeed(null);
      return;
    }

    return acquireAccountNotifications(userId, giftsEnabled, setAccountFeed);
  }, [enabled, giftsEnabled, userId]);

  useEffect(() => {
    if (enabled) return acquireLocalFeed(setFeed);
    setFeed(null);
  }, [enabled]);

  const gifts = useMemo(() => {
    if (!giftsEnabled || !access.account || !current?.giftReads) return [];
    const { orbitGifts, activeOrbitGift: active, giftUntil } = access.account;
    const now = Date.now();
    const available = canClaimGifts ? (orbitGifts ?? []).filter(gift => gift.claimUntil > now && gift.id !== active?.id) : [];
    if (active && giftUntil > now) available.push(active);
    return available.map(gift => ({
      source: "gift", id: gift.id, giftId: gift.id, createdAt: canClaimGifts ? gift.issuedAt : gift.activatedAt,
      readAt: current.giftReads[gift.id] ?? null,
      days: gift.days, reason: gift.reason, ...(gift === active ? { giftUntil } : { claimUntil: gift.claimUntil }),
    }));
  }, [access, current?.giftReads, giftsEnabled]);

  const notifications = useMemo(() => [
    ...gifts,
    ...(current?.items || []).map((notification) => ({
      ...notification,
      source: "account",
      createdAt: timestampToMs(notification.createdAt),
      readAt: timestampToMs(notification.readAt),
    })),
    ...(feed?.delivered || []).map((notification) => ({ ...notification, source: "local" })),
    ...(feed?.announcements || []).map(item => ({
      ...item, source: "system", readAt: feed.announcementReads?.[item.id] || null,
    })),
  ].sort((left, right) => (right.createdAt || 0) - (left.createdAt || 0)), [current?.items, feed, gifts]);

  const unreadNotifications = useMemo(
    () => notifications.filter((notification) => !notification.readAt),
    [notifications]
  );

  const markRead = useCallback(async (notification) => {
    if (!notification?.id || notification.readAt) return;
    if (notification.source === "gift") {
      if (gifts.includes(notification)) await syncGiftReads(userId, [notification.giftId]);
    } else if (notification.source === "system") {
      await markLocalNotificationsRead([], [notification.id]);
    } else if (notification.source === "local") {
      await markLocalNotificationsRead([notification.id]);
    } else if (userId) {
      await markNotificationAsRead(userId, notification.id);
    }
  }, [gifts, userId]);

  const markAllRead = useCallback(async () => {
    const localIds = unreadNotifications
      .filter((notification) => notification.source === "local")
      .map((notification) => notification.id);
    const announcementIds = unreadNotifications
      .filter(notification => notification.source === "system")
      .map(notification => notification.id);
    const hasAccountUnread = unreadNotifications.some((notification) => notification.source === "account");
    const giftIds = unreadNotifications.filter(item => item.source === "gift").map(item => item.giftId);
    await Promise.all([
      giftIds.length ? syncGiftReads(userId, giftIds) : null,
      localIds.length || announcementIds.length ? markLocalNotificationsRead(localIds, announcementIds) : null,
      hasAccountUnread && userId ? markAllNotificationsAsRead(userId) : null,
    ]);
  }, [unreadNotifications, userId]);

  return {
    notifications,
    unreadNotifications,
    unreadCount: unreadNotifications.length,
    loading: Boolean(enabled && userId && (!current || current.loading || (giftsEnabled && (!current.giftReads || access.loading)))),
    hasAccount: Boolean(userId),
    giftsEnabled,
    markRead,
    markAllRead,
  };
}
