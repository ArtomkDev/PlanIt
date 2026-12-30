import { useEffect, useState } from 'react';
import { createAiQuota, GUEST_AI_OWNER } from '../services/aiQuota';
import { getRecognitionQuota, recognizeSchedule } from '../services/scheduleRecognitionService';
import { deleteRecognitionResult, getRecognitionHistory, saveRecognitionResult } from '../utils/storage';
import { recordLog } from '../utils/appLog';
import useAiQuota from './useAiQuota';

const recognitionQuota = createAiQuota(async (owner, signal) => ({
  quota: await getRecognitionQuota(owner === GUEST_AI_OWNER, signal, owner),
}), 'recognition');

export default function useRecognitionQuota({ enabled, guest, uid, cache, isPremium, isOnline, quotaRevision }) {
  const scope = guest ? GUEST_AI_OWNER : uid;
  const { quota, refresh, loading, error } = useAiQuota(recognitionQuota, { owner: scope, isPremium, enabled, isOnline, quotaRevision });
  const [history, setHistory] = useState(null);
  const owner = guest ? null : uid;
  const entries = history?.scope === scope ? history.entries : [];
  const historyError = history?.scope === scope && history.error;

  useEffect(() => {
    if (!enabled || !scope || !cache) return;
    let active = true;
    getRecognitionHistory(owner).then(
      entries => { if (active) setHistory({ scope, entries }); },
      () => {
        recordLog('error', 'AI recognition history read failed');
        if (active) setHistory({ scope, entries: [], error: 'history_error' });
      },
    );
    return () => { active = false; };
  }, [enabled, scope, owner, cache]);

  const removeResult = async id => {
    const entries = await deleteRecognitionResult(owner, id);
    setHistory({ scope, entries });
  };

  const paused = error === 'paused';
  const exhausted = paused || Boolean(quota?.restrictedUntil) || (quota?.limit != null && (quota.used >= quota.limit
    || Boolean(quota.device && quota.device.used >= quota.device.limit)));
  const canRecover = exhausted && !paused && !quota?.restrictedUntil && quota.unit === 'percent'
    && !!cache && [...cache].some(([key, entry]) => key.startsWith(scope + ':') && entry.recovery);
  const cacheOnly = exhausted && !canRecover;

  const recognize = async (sources, options) => {
    try {
      const result = await recognizeSchedule(sources, { ...options, guest, uid, cache, cacheOnly, recoverOnly: canRecover });
      if (scope && !result.reused && !options.signal.aborted) {
        if (result.quota) recognitionQuota.publish(scope, isPremium === true, result.quota, quotaRevision);
        else refresh();
        try {
          const saved = await saveRecognitionResult(owner, result);
          if (!options.signal.aborted) setHistory({ scope, entries: saved });
        } catch {
          recordLog('error', 'AI recognition history write failed');
          if (!options.signal.aborted) setHistory({ scope, entries, error: 'history_save_error' });
        }
      }
      return result;
    } catch (error) {
      if (options.signal.aborted) throw error;
      if (error.message === 'paused') recognitionQuota.pause(scope);
      else if (error.deliveryUncertain) recognitionQuota.refreshAfterRequest(scope);
      else if (error.quota) recognitionQuota.publish(scope, isPremium === true, error.quota, quotaRevision);
      else if (error.message === 'limit' || error instanceof TypeError) refresh();
      throw error;
    }
  };

  return { quota, refresh, recognize, entries, historyError, removeResult, exhausted, canRecover,
    canReuse: cacheOnly && cache?.size > 0,
    loading, paused, failed: !!error };
}
