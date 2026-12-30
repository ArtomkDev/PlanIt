import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { GUEST_AI_OWNER } from '../../../../services/aiQuota';
import { assistantQuota } from '../../../../services/taskAssistantService';
import { assistantSession } from '../../../../services/taskAssistantStorage';
import {
  canDeliverAssistantRequest, deliverNext, isAssistantInterrupted, nextAssistantRequest,
} from '../../../../services/taskAssistantQueue';

export default function useAssistantSession(uid, schedule, lang, enabled, schedules, confirmedAt) {
  const store = useMemo(() => assistantSession(uid, schedule.id), [uid, schedule.id]);
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const queue = state.session?.queue;
  const { sending, storageError } = state;
  const wasEnabled = useRef(enabled);
  useEffect(() => {
    const resumed = !wasEnabled.current && enabled;
    wasEnabled.current = enabled;
    if (!enabled) {
      if (uid === GUEST_AI_OWNER || AppState.currentState !== 'background') store.controller?.abort();
      return;
    }
    if (sending) {
      const current = queue?.find(entry => entry.id === sending);
      if (current && ((uid === GUEST_AI_OWNER && current.guestConfirmedAt !== confirmedAt)
        || !canDeliverAssistantRequest(current, schedule, schedules))) store.controller?.abort();
      return;
    }
    if (storageError || !queue?.length) return;
    if (uid === GUEST_AI_OWNER) {
      if (!Number.isSafeInteger(confirmedAt)) return;
      // A guest's age confirmation applies to the current session. Confirming age in
      // another feature must not send messages queued by an earlier guest.
      const stale = item => item.guestConfirmedAt !== confirmedAt && item.error !== 'guest_retry';
      if (queue.some(stale)) {
        if (store.snapshot().session.queue === queue) {
          store.change({ queue: queue.map(item => stale(item) ? { ...item, error: 'guest_retry', retryAt: null } : item) });
        }
        return;
      }
    }
    if (resumed && store.snapshot().session.queue === queue) {
      const interrupted = item => item.retryable !== false && isAssistantInterrupted(item.error);
      if (queue.some(interrupted)) {
        store.change({ queue: queue.map(item => interrupted(item) ? { ...item, error: null, retryAt: null } : item) });
        return;
      }
    }
    let timer;
    const check = () => {
      clearTimeout(timer);
      // Only the verified account's background worker can start deliveries while the app is hidden.
      if (AppState.currentState === 'background') return;
      if (store.snapshot().sending || store.snapshot().session.queue !== queue) return;
      if (!nextAssistantRequest(queue, uid)) {
        const next = Math.min(...queue.map(entry => entry.retryAt || Infinity));
        if (Number.isFinite(next)) timer = setTimeout(check, Math.max(1, Math.min(2_147_483_647, next - Date.now())));
        return;
      }
      deliverNext(store, uid, schedule, lang, schedules);
    };
    check();
    if (!timer && AppState.currentState !== 'background') return;
    const unsubscribe = queue.some(item => item.error === 'exhausted' && item.retryAt)
      ? assistantQuota.subscribe(check) : null;
    const listener = AppState.addEventListener('change', next => { if (next === 'active') check(); });
    return () => { clearTimeout(timer); listener.remove(); unsubscribe?.(); };
  }, [uid, store, schedule, schedules, lang, queue, sending, storageError, enabled, confirmedAt]);

  return { ...state, change: store.change, retryStorage: store.retryStorage };
}
