import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

export default function useAiQuota(source, { owner, isPremium, enabled, isOnline = true, preload = false }) {
  const state = useSyncExternalStore(source.subscribe, source.snapshot, source.snapshot);
  const premium = isPremium === true;
  const current = state.owner === owner && state.premium === premium ? state : null;
  const active = !!owner && enabled && isOnline;
  const offline = useRef(!isOnline);
  const refresh = useCallback(() => {
    const latest = source.snapshot();
    if (active && latest.owner === owner && latest.premium === premium) source.load(owner, premium, true);
  }, [active, source, owner, premium]);

  useEffect(() => {
    if (!isOnline) offline.current = true;
    if (!owner || !isOnline) return;
    if (!active && (!preload || source.snapshot().owner === owner)) return;
    source.load(owner, premium, offline.current);
    offline.current = false;
    if (!active) return;
    const listener = AppState.addEventListener('change', next => {
      if (next === 'active') source.load(owner, premium);
    });
    return () => listener.remove();
  }, [source, owner, premium, active, isOnline, preload]);

  const reset = current?.reset > current?.checkedAt ? current.reset : null;
  useEffect(() => {
    if (!active || !Number.isFinite(reset) || current.loading) return;
    const delay = reset - Date.now();
    const timer = setTimeout(() => source.load(owner, premium), Math.min(Math.max(0, delay + 500), 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [active, reset, current?.loading, source, owner, premium]);

  const expired = reset != null && reset <= Date.now();
  return { ...current, refresh, quota: expired ? undefined : current?.quota, loading: !current || expired || current.loading };
}
