import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { assistantQuota } from '../../../../services/taskAssistantService';
import { assistantSession } from '../../../../services/taskAssistantStorage';
import { deliverNext, isAssistantInterrupted, nextAssistantRequest } from '../../../../services/taskAssistantQueue';

export default function useAssistantSession(uid, schedule, lang, enabled, schedules) {
  const store = useMemo(() => assistantSession(uid, schedule.id), [uid, schedule.id]);
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const queue = state.session?.queue;
  const { sending, storageError } = state;
  const wasEnabled = useRef(enabled);
  useEffect(() => {
    const resumed = !wasEnabled.current && enabled;
    wasEnabled.current = enabled;
    if (!enabled) {
      if (AppState.currentState !== 'background') store.controller?.abort();
      return;
    }
    if (sending || storageError || !queue?.length) return;
    if (resumed && store.snapshot().session.queue === queue) {
      const interrupted = item => isAssistantInterrupted(item.error);
      if (queue.some(interrupted)) {
        store.change({ queue: queue.map(item => interrupted(item) ? { ...item, error: null, retryAt: null } : item) });
        return;
      }
    }
    let timer;
    const check = () => {
      clearTimeout(timer);
      if (store.snapshot().sending || store.snapshot().session.queue !== queue) return;
      if (!nextAssistantRequest(queue, uid)) {
        const next = Math.min(...queue.map(entry => entry.retryAt || Infinity));
        if (Number.isFinite(next)) timer = setTimeout(check, Math.max(1, next - Date.now()));
        return;
      }
      deliverNext(store, uid, schedule, lang, schedules);
    };
    check();
    if (!timer) return;
    const unsubscribe = queue.some(item => item.error === 'exhausted' && item.retryAt)
      ? assistantQuota.subscribe(check) : null;
    const listener = AppState.addEventListener('change', next => { if (next === 'active') check(); });
    return () => { clearTimeout(timer); listener.remove(); unsubscribe?.(); };
  }, [uid, store, schedule, schedules, lang, queue, sending, storageError, enabled]);

  return { ...state, change: store.change, retryStorage: store.retryStorage };
}
