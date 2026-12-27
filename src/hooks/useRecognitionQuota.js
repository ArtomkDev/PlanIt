import { useEffect, useState } from 'react';
import { createAiQuota } from '../services/aiQuota';
import { getRecognitionQuota, recognizeSchedule } from '../services/scheduleRecognitionService';
import { deleteRecognitionResult, getRecognitionHistory, saveRecognitionResult } from '../utils/storage';
import useAiQuota from './useAiQuota';

const guestScope = Symbol('guest');
const recognitionQuota = createAiQuota(async (owner, signal) => ({
  quota: await getRecognitionQuota(owner === guestScope, signal, owner),
}));

export default function useRecognitionQuota({ enabled, guest, uid, cache, isPremium, isOnline }) {
  const scope = guest ? guestScope : uid;
  const { quota, refresh, loading, error } = useAiQuota(recognitionQuota, { owner: scope, isPremium, enabled, isOnline });
  const [history, setHistory] = useState(null);
  const owner = guest ? null : uid;
  const entries = history?.scope === scope ? history.entries : [];
  const historyError = history?.scope === scope && history.error;

  useEffect(() => {
    if (!enabled || !scope || !cache) return;
    let active = true;
    getRecognitionHistory(owner).then(
      entries => { if (active) setHistory({ scope, entries }); },
      () => { if (active) setHistory({ scope, entries: [], error: 'history_error' }); },
    );
    return () => { active = false; };
  }, [enabled, scope, owner, cache]);

  const removeResult = async id => {
    const entries = await deleteRecognitionResult(owner, id);
    setHistory({ scope, entries });
  };

  const exhausted = Boolean(quota?.restrictedUntil) || (quota?.limit != null && (quota.used >= quota.limit
    || Boolean(quota.device && quota.device.used >= quota.device.limit)));

  const recognize = async (sources, options) => {
    try {
      const result = await recognizeSchedule(sources, { ...options, guest, cache, cacheOnly: exhausted });
      if (scope && !result.reused && !options.signal.aborted) {
        if (result.quota) recognitionQuota.publish(scope, isPremium === true, result.quota);
        else refresh();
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
      if (error.quota) recognitionQuota.publish(scope, isPremium === true, error.quota);
      else if (error.message === 'limit' || error instanceof TypeError) refresh();
      throw error;
    }
  };

  return { quota, refresh, recognize, entries, historyError, removeResult, exhausted, canReuse: exhausted && cache?.size > 0,
    loading, failed: !!error };
}
