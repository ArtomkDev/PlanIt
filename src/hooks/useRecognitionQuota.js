import { useCallback, useEffect, useRef, useState } from 'react';
import { getRecognitionQuota, recognizeSchedule } from '../services/scheduleRecognitionService';
import { deleteRecognitionResult, getRecognitionHistory, saveRecognitionResult } from '../utils/storage';

export default function useRecognitionQuota({ enabled, guest, uid, cache, isPremium }) {
  const scope = !enabled ? null : guest ? 'guest' : uid ? 'account:' + uid : null;
  const quotaScope = scope && scope + (isPremium ? ':orbit' : ':free');
  const [status, setStatus] = useState(null);
  const pending = useRef(null);
  const activeScope = useRef(null);
  const [history, setHistory] = useState(null);
  const owner = guest ? null : uid;
  const entries = history?.scope === scope ? history.entries : [];
  const historyError = history?.scope === scope && history.error;

  useEffect(() => {
    if (!scope || !cache) return;
    let active = true;
    getRecognitionHistory(owner).then(
      entries => { if (active) setHistory({ scope, entries }); },
      () => { if (active) setHistory({ scope, entries: [], error: 'history_error' }); },
    );
    return () => { active = false; };
  }, [scope, owner, cache]);

  const removeResult = async id => {
    const entries = await deleteRecognitionResult(owner, id);
    setHistory({ scope, entries });
  };

  const current = status?.scope === quotaScope ? status : null;
  const quota = current?.quota;
  const exhausted = Boolean(quota?.restrictedUntil) || (quota?.limit != null && (quota.used >= quota.limit
    || Boolean(quota.device && quota.device.used >= quota.device.limit)));

  const refresh = useCallback(async () => {
    if (!quotaScope) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setStatus(previous => ({ scope: quotaScope, loading: true, quota: previous?.scope === quotaScope ? previous.quota : null }));
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const value = await getRecognitionQuota(guest, controller.signal);
      if (pending.current === controller) setStatus({ scope: quotaScope, quota: value });
    } catch {
      if (pending.current === controller) setStatus({ scope: quotaScope, failed: true });
    } finally {
      clearTimeout(timer);
      if (pending.current === controller) pending.current = null;
    }
  }, [quotaScope, guest]);

  useEffect(() => {
    activeScope.current = quotaScope;
    refresh();
    return () => {
      activeScope.current = null;
      pending.current?.abort();
      pending.current = null;
    };
  }, [refresh, quotaScope]);

  useEffect(() => {
    if (!quota || current.loading) return;
    const reset = Math.min(quota.restrictedUntil ?? Infinity, quota.resetAt ?? Infinity, quota.device?.resetAt ?? Infinity);
    const delay = reset - Date.now();
    if (!Number.isFinite(delay) || delay <= 0) return;
    const timer = setTimeout(refresh, delay + 500);
    return () => clearTimeout(timer);
  }, [quota, current?.loading, refresh]);

  const update = value => {
    if (activeScope.current !== quotaScope) return;
    pending.current?.abort();
    pending.current = null;
    setStatus(value ? { scope: quotaScope, quota: value } : { scope: quotaScope, failed: true });
  };

  const recognize = async (sources, options) => {
    try {
      const result = await recognizeSchedule(sources, { ...options, guest, cache, cacheOnly: exhausted });
      if (scope && !result.reused && !options.signal.aborted) {
        update(result.quota);
        try {
          const saved = await saveRecognitionResult(owner, result);
          if (!options.signal.aborted) setHistory({ scope, entries: saved });
        } catch {
          if (!options.signal.aborted) setHistory({ scope, entries, error: 'history_save_error' });
        }
      }
      return result;
    } catch (error) {
      if (options.signal.aborted) throw error;
      if (error.quota) update(error.quota);
      else if (activeScope.current === quotaScope && (error.message === 'limit' || error instanceof TypeError)) refresh();
      throw error;
    }
  };

  return { quota, refresh, recognize, entries, historyError, removeResult, exhausted, canReuse: exhausted && cache?.size > 0,
    loading: !current || current.loading, failed: current?.failed };
}
