import { orbitEnabled } from '../config/storeEdition.cjs';
const FRESH_MS = 30_000;

// The shared API can return a larger allowance for an account used on another platform.
export function editionQuota(quota, free) {
  if (orbitEnabled || !quota) return quota;
  const limit = Math.min(quota.limit ?? free, free);
  return {
    ...quota, used: Math.min(quota.used, limit), limit,
    ...(quota.device && { device: editionQuota(quota.device, free) }),
  };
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
    const reset = Math.min(quota.resetAt ?? Infinity, quota.restrictedUntil ?? Infinity, quota.device?.resetAt ?? Infinity);
    update({ ...state, ...result, reset, checkedAt: Date.now(), loading: false, error: null });
  }

  function cancel() {
    if (!pending) return;
    clearTimeout(pending.timer);
    pending.controller.abort();
    pending = null;
  }

  async function load(owner, premium, force = false) {
    const same = state.owner === owner && state.premium === premium;
    if (same && pending) return;
    const now = Date.now();
    if (same && !force && !state.error && now < state.reset && now >= state.checkedAt && now - state.checkedAt < FRESH_MS) return;
    cancel();
    const controller = new AbortController();
    const fail = error => {
      cancel();
      update({ ...state, loading: false, error: error?.message || 'unavailable' });
    };
    pending = { controller, timer: setTimeout(fail, 15_000) };
    update({ ...(same && now < state.reset ? state : { owner, premium }), loading: true, error: null });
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
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    publish(owner, premium, quota) {
      if (state.owner !== owner || (premium !== undefined && state.premium !== premium)) return;
      // A reply (including a charged error) supersedes any earlier usage lookup.
      cancel();
      received({ quota });
    },
  };
}
