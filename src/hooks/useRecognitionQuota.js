import { useCallback, useEffect, useRef, useState } from 'react';
import { getRecognitionQuota, recognizeSchedule } from '../services/scheduleRecognitionService';

export default function useRecognitionQuota({ enabled, guest, uid, cache }) {
  const scope = !enabled ? null : guest ? 'guest' : uid && 'account:' + uid;
  const [status, setStatus] = useState(null);
  const pending = useRef(null);
  const current = status?.scope === scope ? status : null;
  const quota = current?.quota;
  const exhausted = Boolean(quota?.restrictedUntil) || (quota?.limit != null && (quota.used >= quota.limit
    || Boolean(quota.device && quota.device.used >= quota.device.limit)));

  const refresh = useCallback(async () => {
    if (!scope) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setStatus(previous => ({ scope, loading: true, quota: previous?.scope === scope ? previous.quota : null }));
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const value = await getRecognitionQuota(guest, controller.signal);
      if (pending.current === controller) setStatus({ scope, quota: value });
    } catch {
      if (pending.current === controller) setStatus({ scope, failed: true });
    } finally {
      clearTimeout(timer);
      if (pending.current === controller) pending.current = null;
    }
  }, [scope, guest]);

  useEffect(() => {
    refresh();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [refresh]);

  useEffect(() => {
    if (!quota || current.loading) return;
    const reset = Math.min(quota.restrictedUntil ?? Infinity, quota.resetAt ?? Infinity, quota.device?.resetAt ?? Infinity);
    const delay = reset - Date.now();
    if (!Number.isFinite(delay) || delay <= 0) return;
    const timer = setTimeout(refresh, delay + 500);
    return () => clearTimeout(timer);
  }, [quota, current?.loading, refresh]);

  const update = value => {
    pending.current?.abort();
    pending.current = null;
    setStatus(value ? { scope, quota: value } : { scope, failed: true });
  };

  const recognize = async (sources, options) => {
    try {
      const result = await recognizeSchedule(sources, { ...options, guest, cache, cacheOnly: exhausted });
      if (!result.reused && !options.signal.aborted) update(result.quota);
      return result;
    } catch (error) {
      if (options.signal.aborted) throw error;
      if (error.quota) update(error.quota);
      else if (error.message === 'limit' || error instanceof TypeError) refresh();
      throw error;
    }
  };

  return { quota, refresh, recognize, exhausted, canReuse: exhausted && cache?.size > 0,
    loading: !current || current.loading, failed: current?.failed };
}
