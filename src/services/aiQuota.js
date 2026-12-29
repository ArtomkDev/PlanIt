import { orbitEnabled } from '../config/storeEdition.cjs';
const FRESH_MS = 30_000;

// The shared API can return a larger allowance for an account used on another platform.
export function editionQuota(quota, free) {
  if (orbitEnabled || !quota) return quota;
  const limit = Math.min(quota.limit ?? free, free);
  const capped = {
    ...quota, used: Math.min(quota.used, limit), limit,
    ...(quota.device && { device: editionQuota(quota.device, free) }),
  };
  delete capped.bonusUntil;
  return capped;
}

// Only the display value is shared. Each draft and scan still goes through server authorization.
export function createAiQuota(read) {
  const listeners = new Set();
  let state = {};
  let pending;

  function update(next) {
    state = next;
    listeners.forEach(listener => listener());
  }

  function received(result) {
    const { quota } = result;
    const reset = Math.min(quota.resetAt ?? Infinity, quota.restrictedUntil ?? Infinity,
      quota.device?.resetAt ?? Infinity, quota.bonusUntil ?? Infinity);
    update({ ...state, ...result, reset, checkedAt: Date.now(), loading: false, error: null });
  }

  function cancel(reason) {
    if (!pending) return;
    clearTimeout(pending.timer);
    pending.controller.abort(reason);
    pending = null;
  }

  function pause(owner) {
    if (state.owner !== owner) return;
    cancel();
    update({ owner, premium: state.premium, quotaRevision: state.quotaRevision, loading: false, error: 'paused' });
  }

  async function load(owner, premium, force = false, quotaRevision = 0) {
    const same = state.owner === owner && state.premium === premium && state.quotaRevision === quotaRevision;
    if (same && pending) return;
    const now = Date.now();
    if (same && !force && !state.error && now < state.reset && now >= state.checkedAt && now - state.checkedAt < FRESH_MS) return;
    cancel();
    const controller = new AbortController();
    const fail = error => {
      if (error?.message === 'paused' || state.error === 'paused') return pause(owner);
      cancel(error ? undefined : new Error('timeout'));
      update({ ...state, loading: false, error: error?.message || 'unavailable' });
    };
    pending = { controller, timer: setTimeout(fail, 15_000) };
    const paused = same && state.error === 'paused';
    update({ ...(same && now < state.reset ? state : { owner, premium, quotaRevision }), loading: true, error: paused ? 'paused' : null });
    try {
      const result = await read(owner, controller.signal);
      if (controller.signal.aborted) return;
      clearTimeout(pending.timer);
      pending = null;
      received(result);
    } catch (error) {
      if (!controller.signal.aborted) fail(error);
    }
  }

  return {
    load,
    pause,
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    publish(owner, premium, quota, quotaRevision = 0) {
      // An in-flight response may finish after a pause. Only a fresh status check can resume the service.
      if (state.owner !== owner || (premium !== undefined && state.premium !== premium) || state.error === 'paused') return;
      if (quotaRevision !== state.quotaRevision || (quota.bonusUntil && quota.bonusUntil <= Date.now())) {
        return load(owner, state.premium, true, state.quotaRevision);
      }
      // A reply (including a charged error) supersedes any earlier usage lookup.
      cancel();
      received({ quota });
    },
  };
}
