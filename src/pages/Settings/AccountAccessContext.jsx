import { orbitEnabled } from '../../config/storeEdition.cjs';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { requestAccountAccess, requestPremiumAccess, subscribeToOrbitGiftUpdates } from '../../services/accountAccessService';
import { aiAgeKey, readAiAgeHistory, recordAiAge } from '../../services/aiAgeStorage';

const AccountAccessContext = createContext({});
export const useAccountAccess = () => useContext(AccountAccessContext);
const DAY = 24 * 60 * 60 * 1000;

function readLease(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function leaseUntil(expires, now, limit) {
  if (expires === 'lifetime') return limit;
  return Number.isSafeInteger(expires) && expires > now ? Math.min(limit, expires) : 0;
}

function accountLeaseUntil(account, now) {
  const serverTime = Number.isSafeInteger(account.serverTime) ? account.serverTime : now;
  const end = leaseUntil(account.premiumUntil, serverTime, serverTime + DAY);
  return end ? now + (end - serverTime) : 0;
}

function verifiedLease(value, uid, sessionStart) {
  const lease = typeof value === 'string' ? readLease(value) : value;
  return lease?.uid === uid && lease.sessionStart === sessionStart
    && Number.isSafeInteger(lease.verifiedAt) && lease.verifiedAt <= Date.now()
    && Number.isSafeInteger(lease.until) && lease.until > lease.verifiedAt
    && lease.until - lease.verifiedAt <= DAY && Number.isSafeInteger(lease.revision) ? lease : null;
}

// An age declaration is a device preference. Permission to send content is never persisted.
function useAiAge(uid) {
  const [state, setState] = useState(null);
  const pending = useRef(null);
  const current = state?.uid === uid ? state : null;
  const update = useCallback(async (operation, previous) => {
    pending.current = operation;
    setState(previous ? { ...previous, pending: true, error: false } : null);
    try {
      const history = await operation;
      if (pending.current === operation) setState({ uid, history });
    } catch {
      if (pending.current !== operation) return;
      setState(previous ? { ...previous, error: true } : { uid, history: [], readError: true });
    } finally {
      if (pending.current === operation) pending.current = null;
    }
  }, [uid]);
  const load = useCallback(() => update(readAiAgeHistory(uid)), [uid, update]);

  useEffect(() => {
    if (!uid) {
      setState({ uid, history: [] });
      return;
    }
    load();
    const browser = Platform.OS === 'web' && typeof window !== 'undefined' ? window : null;
    const changed = event => {
      if (event.key === null || event.key === aiAgeKey(uid)) load();
    };
    browser?.addEventListener('storage', changed);
    return () => {
      pending.current = null;
      browser?.removeEventListener('storage', changed);
    };
  }, [load, uid]);

  const setConfirmed = useCallback(confirmed => {
    if (!current || current.readError || pending.current || (current.history[0]?.confirmed ?? false) === confirmed) return;
    if (uid) return update(recordAiAge(uid, confirmed), current);
    setState({ uid, history: [{ confirmed, at: Date.now() }] });
  }, [uid, current, update]);
  return useMemo(() => ({
    guest: !uid, history: current?.history ?? [], pending: !current || !!current.pending,
    error: current?.error, retry: current?.readError ? load : null, setConfirmed,
  }), [current, uid, load, setConfirmed]);
}

export function AccountAccessProvider({ children, uid, isOnline, change, sessionStart }) {
  const online = useRef(isOnline);
  const lastChange = useRef(null);
  const age = useAiAge(uid);
  const [pending, setPending] = useState(null);
  const [result, setResult] = useState(null);
  const requests = useRef(null);
  const retry = useCallback(() => { requests.current?.load(); }, []);
  const refreshMembership = useCallback((testExpired = false) => {
    if (uid && requests.current?.uid === uid) requests.current.refreshMembership(testExpired);
  }, [uid]);
  const current = uid && result?.uid === uid && result.sessionStart === sessionStart ? result : null;

  useEffect(() => {
    if (online.current === isOnline) return;
    online.current = isOnline;
    if (uid && requests.current?.uid === uid) retry();
  }, [isOnline, uid, retry]);

  useEffect(() => {
    setResult(null);
    setPending(null);
    if (!uid) return;
    let controller;
    let refresh;
    let foreground = true;
    let stopGiftUpdates;
    let giftRevision = 0;
    let lease;
    let manualUntil = null;
    const key = 'planit_premium_until:' + uid;
    // Keep the latest verified limit even if an older value is still on disk.
    const saveLease = (until, revision = lease?.revision ?? 0) => {
      if (!orbitEnabled) return;
      lease = { uid, sessionStart, verifiedAt: Date.now(), until, revision };
      const save = until ? AsyncStorage.setItem(key, JSON.stringify(lease)) : AsyncStorage.removeItem(key);
      save.catch(() => {}); // A cache failure never invalidates the verified response.
    };
    const load = async () => {
      clearTimeout(refresh);
      controller?.abort();
      const request = new AbortController();
      controller = request;
      const timer = setTimeout(() => request.abort(), 15000);
      let fallback;
      try {
        if (!online.current) throw new Error('offline');
        let account = await requestAccountAccess(uid, request.signal);
        if (controller !== request) return;
        if (account.recheckSubscription && !account.premiumSandbox && (account.billingAvailable || account.webBillingAvailable)) {
          if (account.premiumUntil) {
            fallback = { until: accountLeaseUntil(account, Date.now()), revision: account.accessRevision ?? 0 };
          }
          await requestPremiumAccess(uid, 'sync');
          if (controller !== request) return;
          account = await requestAccountAccess(uid, request.signal);
          if (controller !== request) return;
        }
        const now = Date.now();
        const until = accountLeaseUntil(account, now);
        manualUntil = account.premiumSandbox && (!account.subscriptionStore || account.subscriptionStore === 'planit_dev')
          ? Math.max(leaseUntil(account.manualPremiumUntil, now, until), leaseUntil(account.giftUntil, now, until)) : null;
        setResult({ uid, sessionStart, account, until, revision: account.accessRevision ?? 0 });
        if (foreground && orbitEnabled && Platform.OS !== 'ios' && Number.isSafeInteger(account.giftRevision)) {
          giftRevision = Math.max(giftRevision, account.giftRevision);
          stopGiftUpdates ??= subscribeToOrbitGiftUpdates(uid, revision => {
            if (!foreground || !controller || !online.current || revision <= giftRevision) return;
            giftRevision = revision;
            load();
          });
        }
        // Only local features may use this short offline lease. Cloud writes check server rights.
        saveLease(until, account.accessRevision ?? 0);
      } catch (error) {
        if (controller !== request) return;
        const denied = error.status === 401 || error.status === 403 || error.message === 'account_changed'
          || ['auth/user-disabled', 'auth/user-token-expired', 'auth/invalid-user-token', 'auth/user-not-found'].includes(error.code);
        if (denied) {
          manualUntil = null;
          saveLease(0);
        } else if (fallback) {
          // A store outage cannot invalidate the independent access verified before the receipt check.
          saveLease(fallback.until, fallback.revision);
        }
        const cached = orbitEnabled && verifiedLease(lease ?? (sessionStart ? await AsyncStorage.getItem(key).catch(() => null) : null), uid, sessionStart);
        if (controller !== request) return;
        const now = Date.now();
        setResult({ uid, sessionStart, failed: true, until: cached?.until > now ? cached.until : 0,
          revision: cached?.revision, offlineExpired: cached?.until <= now });
      } finally {
        clearTimeout(timer);
      }
      if (foreground && online.current && controller === request) refresh = setTimeout(load, 15 * 60 * 1000);
    };
    requests.current = {
      uid, load,
      invalidate() {
        manualUntil = null;
        saveLease(0);
        setResult({ uid, sessionStart, until: 0, checking: true });
        load();
      },
      refreshMembership(testExpired) {
        if (testExpired && manualUntil !== null) {
          const until = manualUntil > Date.now() ? manualUntil : 0;
          saveLease(until);
          setResult({ uid, sessionStart, until, checking: true });
        } else {
          setResult(previous => ({ ...(previous?.uid === uid ? previous : null), uid, sessionStart, failed: false, checking: true }));
        }
        load();
      },
    };
    load();
    // A returning member opens Orbit screens in their own layout while the server confirms access.
    if (orbitEnabled && sessionStart) AsyncStorage.getItem(key).then(value => {
      const saved = verifiedLease(value, uid, sessionStart);
      if (!controller || lease || !(saved?.until > Date.now())) return;
      setResult(previous => previous ?? { uid, sessionStart, until: saved.until, revision: saved.revision, checking: true });
    }).catch(() => {});
    const subscription = AppState.addEventListener('change', state => {
      foreground = state === 'active';
      if (foreground) {
        // The expiry timer may have been suspended while the app was in the background.
        const now = Date.now();
        setResult(previous => {
          if (!previous) return previous;
          return previous.until && previous.until <= now ? null : { ...previous };
        });
        load();
      } else {
        clearTimeout(refresh);
        stopGiftUpdates?.();
        stopGiftUpdates = null;
      }
    });
    return () => {
      requests.current = null;
      subscription.remove();
      stopGiftUpdates?.();
      clearTimeout(refresh);
      controller?.abort();
      controller = null;
    };
  }, [uid, sessionStart]);

  useEffect(() => {
    if (!uid || change?.uid !== uid) return;
    const previous = lastChange.current;
    if (previous === change || !current) return;
    // A checkout refresh can already include the revision that Firestore delivers next.
    lastChange.current = change;
    const revision = Math.max(previous?.uid === uid ? previous.revision : 0, current.revision ?? 0);
    if (revision < change.revision) requests.current?.invalidate();
    else if (previous?.uid === uid && previous.restrictedUntil !== change.restrictedUntil) retry();
  }, [uid, change, retry, current]);

  const now = Date.now();
  const account = current?.account;
  const isPremium = orbitEnabled && current?.until > now;
  const pendingKey = 'planit_purchase_pending:' + uid;
  const checkoutUntil = account?.webCheckoutUntil > now ? account.webCheckoutUntil : 0;
  const localPending = uid && pending?.uid === uid ? pending.until : 0;
  const confirmed = account?.subscriptionUntil > now;
  const settled = confirmed || (!checkoutUntil && !!account?.checkoutOutcome);
  const pendingUntil = settled ? 0 : Math.max(localPending, checkoutUntil);
  const markPurchasePending = useCallback(() => {
    if (!orbitEnabled || !uid || requests.current?.uid !== uid) return;
    const until = Date.now() + DAY;
    setPending({ uid, until });
    AsyncStorage.setItem(pendingKey, String(until)).catch(() => {});
  }, [uid, pendingKey]);

  const checkingPurchase = (account?.webBillingAvailable === true || account?.billingAvailable === true) && !account.premiumSandbox;
  useEffect(() => {
    if (!orbitEnabled || !uid) return;
    let active = true;
    if (settled) {
      setPending({ uid, until: 0 });
      AsyncStorage.removeItem(pendingKey).catch(() => {});
    } else if (!localPending) {
      AsyncStorage.getItem(pendingKey).catch(() => null).then(value => {
        if (!active) return;
        const until = Number(value);
        const valid = Number.isSafeInteger(until) && until > Date.now() && until <= Date.now() + DAY;
        setPending(previous => previous?.uid === uid ? previous : { uid, until: valid ? until : 0 });
      });
    }
    return () => { active = false; };
  }, [uid, pendingKey, settled, localPending]);

  useEffect(() => {
    if (!pendingUntil) return;
    const expiry = setTimeout(() => {
      setPending({ uid, until: 0 });
      AsyncStorage.removeItem(pendingKey).catch(() => {});
      if (online.current) retry();
    }, Math.max(0, pendingUntil - Date.now()));
    return () => clearTimeout(expiry);
  }, [uid, pendingKey, pendingUntil, retry]);

  useEffect(() => {
    if (!pendingUntil || !checkingPurchase || !isOnline) return;
    let timer;
    let cancelled = false;
    let delay = 10000;
    const check = async () => {
      if (pendingUntil <= Date.now()) return;
      try {
        const response = await requestPremiumAccess(uid, 'sync');
        if (cancelled) return;
        if (typeof response?.active === 'boolean') retry();
        delay = Math.min(delay * 2, 15 * 60000);
      } catch {
        delay = Math.min(delay * 3, 15 * 60000);
      }
      if (!cancelled && Date.now() + delay < pendingUntil) timer = setTimeout(check, delay);
    };
    timer = setTimeout(check, delay);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [uid, isOnline, pendingUntil, checkingPurchase, retry]);
  // An individual term can end while another grant keeps Premium active.
  const leaseElapsed = current?.until > 0 && !isPremium;
  const nextExpiry = leaseElapsed ? current.until : Math.min(...[current?.until, account?.trialUntil, account?.subscriptionUntil,
    account?.giftUntil, ...(account?.orbitGifts ?? []).map(gift => gift.claimUntil),
    account?.devPendingUntil, account?.autoResumeAt, account?.manualPremiumUntil, account?.restrictedUntil, account?.graceUntil]
    .filter(value => Number.isSafeInteger(value) && value > now));
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = setTimeout(() => {
      setResult(previous => {
        if (previous !== current) return previous;
        // An elapsed local lease cannot confirm a downgrade or stop a synced focus timer.
        if (previous.until && previous.until <= Date.now()) return { uid, sessionStart, checking: true, until: 0 };
        return { ...previous };
      });
      retry();
    }, Math.min(2 ** 31 - 1, Math.max(0, nextExpiry - Date.now())));
    return () => clearTimeout(timer);
  }, [current, nextExpiry, retry, uid, sessionStart]);

  const notice = account?.billingIssue ? (account.subscriptionStore === 'planit_dev' ? 'dev_payment_issue'
    : account.subscriptionStore === 'paddle' ? 'web_payment_issue' : 'payment_issue')
    : account?.trialUntil === account?.premiumUntil && account?.trialUntil > now
      && account.trialUntil - now <= 2 * DAY ? 'trial_warning' : null;
  const purchasePending = pendingUntil > now;
  const checkingAccess = leaseElapsed || current?.checking === true || (checkingPurchase && !settled && pending?.uid !== uid);
  const availableGiftCount = !orbitEnabled || Platform.OS === 'ios' || checkingAccess || purchasePending
    || account?.giftUntil > now || account?.restrictedUntil > now || account?.devPendingUntil > now
    ? 0 : account?.orbitGifts?.filter(gift => gift.claimUntil > now).length ?? 0;
  const revision = change?.uid === uid ? change?.quotaRevision ?? 0 : 0;
  // Starting or ending a paid term during a gift changes the base allowance while Orbit stays active.
  const quotaRevision = account?.giftUntil
    ? [revision, account.giftUntil, account.giftOnly === true].join(':') : revision;
  const value = useMemo(() => ({
    adult: age.history[0]?.confirmed === true, age, quotaRevision,
    account: current?.account, failed: current?.failed, loading: !!uid && !current,
    offlineUntil: current?.failed && isPremium ? current.until : null,
    offlineExpired: current?.offlineExpired === true,
    checkingAccess, availableGiftCount,
    purchasePending, markPurchasePending, isPremium, notice, retry, refreshMembership,
  }), [age, quotaRevision, current, uid, isPremium, retry, refreshMembership, checkingAccess, availableGiftCount,
    purchasePending, notice, markPurchasePending]);
  return <AccountAccessContext.Provider value={value}>{children}</AccountAccessContext.Provider>;
}
