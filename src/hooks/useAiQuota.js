import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

export default function useAiQuota(source, { owner, isPremium, enabled, isOnline = true, preload = false, quotaRevision = 0 }) {
  const state = useSyncExternalStore(source.subscribe, source.snapshot, source.snapshot);
  const premium = isPremium === true;
  const current = state.owner === owner && state.premium === premium && state.quotaRevision === quotaRevision ? state : null;
  const active = !!owner && enabled && isOnline;
  const offline = useRef(!isOnline);
  const refresh = useCallback(() => {
    const latest = source.snapshot();
    if (active && latest.owner === owner && latest.premium === premium && latest.quotaRevision === quotaRevision) {
      source.load(owner, premium, true, quotaRevision);
    }
  }, [active, source, owner, premium, quotaRevision]);

  useEffect(() => {
    if (!isOnline) offline.current = true;
    if (!owner || !isOnline) return;
    if (!active && (!preload || source.snapshot().owner === owner)) return;
    source.load(owner, premium, offline.current, quotaRevision);
    offline.current = false;
    if (!active) return;
    const listener = AppState.addEventListener('change', next => {
      if (next === 'active') source.load(owner, premium, false, quotaRevision);
    });
    return () => listener.remove();
  }, [source, owner, premium, active, isOnline, preload, quotaRevision]);

  const reset = current?.reset > current?.checkedAt ? current.reset : null;
  useEffect(() => {
    if (!active || !Number.isFinite(reset) || current.loading) return;
    let timer;
    const schedule = () => {
      const delay = reset + 500 - Date.now();
      if (delay <= 0) return source.load(owner, premium, false, quotaRevision);
      // A 30-day window exceeds the signed 32-bit timer range on native and web.
      timer = setTimeout(schedule, Math.min(delay, 2 ** 31 - 1));
    };
    schedule();
    return () => clearTimeout(timer);
  }, [active, reset, current?.loading, source, owner, premium, quotaRevision]);

  const expired = reset != null && reset <= Date.now();
  return { ...current, refresh, quota: expired ? undefined : current?.quota, loading: !current || expired || current.loading };
}
