import { orbitEnabled } from '../config/storeEdition.cjs';
import { MONTHLY_BUDGETS } from '../../shared/aiBudgetContract.cjs';

export const GUEST_AI_OWNER = ':guest:';
export const DEFAULT_PREMIUM_PERCENT = Math.round(100 * MONTHLY_BUDGETS.premium / MONTHLY_BUDGETS.free);
const FRESH_MS = 30_000;
const services = new Map();

const validPercent = value => Number.isInteger(value) && value >= 0 && value <= 100;
const validTime = value => Number.isSafeInteger(value) && value > 0 && value <= 8.64e15;
const validLegacyLimit = (n, max = 100) => Number.isInteger(n) && n >= 1 && n <= max;

export function validAiQuota(quota, service = 'assistant') {
  if (!Number.isSafeInteger(quota?.used) || quota.used < 0
    || !(quota.resetAt === null || validTime(quota.resetAt))
    || [quota.bonusUntil, quota.giftUntil, quota.restrictedUntil].some(time => time !== undefined && !validTime(time))) return false;
  if (quota.unit === 'percent') {
    return (quota.limit === 100 || quota.limit === null) && validPercent(quota.used)
      && (quota.freeUsed === undefined || validPercent(quota.freeUsed))
      && (quota.premiumPercent === undefined || (Number.isSafeInteger(quota.premiumPercent) && quota.premiumPercent >= 100));
  }
  if (quota.unit !== undefined) return false;
  if (service === 'recognition') {
    // On older endpoints an Orbit downgrade could leave more scans used than the new limit.
    const { device } = quota;
    return (quota.limit === null || validLegacyLimit(quota.limit))
      && (!device || (Number.isSafeInteger(device.used) && device.used >= 0
        && validLegacyLimit(device.limit) && validTime(device.resetAt)));
  }
  return (quota.limit === null || (validLegacyLimit(quota.limit, 110) && quota.used <= quota.limit))
    && (!quota.limits || (validLegacyLimit(quota.limits.free) && validLegacyLimit(quota.limits.premium)));
}

export function remainingPercent(quota) {
  if (!quota?.limit) return null;
  if (quota.used >= quota.limit) return 0;
  return Math.max(1, Math.round((quota.limit - quota.used) * 100 / quota.limit));
}

// The shared API can return a larger allowance for an account used on another platform.
export function editionQuota(quota, free) {
  if (orbitEnabled || !quota) return quota;
  if (quota.unit === 'percent') {
    const capped = { ...quota, limit: 100, used: quota.freeUsed ?? quota.used };
    delete capped.giftUntil;
    delete capped.bonusUntil;
    return capped;
  }
  // Older endpoints still express the limit in requests.
  const limit = Math.min(quota.limit ?? free, free);
  const capped = {
    ...quota, used: Math.min(quota.used, limit), limit,
    ...(quota.device && { device: editionQuota(quota.device, free) }),
  };
  delete capped.bonusUntil;
  return capped;
}

// Only the display value is shared. Each draft and scan still goes through server authorization.
export function createAiQuota(read, service) {
  const listeners = new Set();
  let state = {};
  let pending;

  function update(next) {
    state = next;
    listeners.forEach(listener => listener());
  }

  function received(result, peer = false) {
    const { quota } = result;
    const reset = Math.min(quota.resetAt ?? Infinity, quota.restrictedUntil ?? Infinity,
      quota.device?.resetAt ?? Infinity, quota.bonusUntil ?? Infinity, quota.giftUntil ?? Infinity);
    update({ ...state, ...result, reset, checkedAt: peer ? state.checkedAt : Date.now(), loading: false, error: null });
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

  // Keep availability and sandbox checks local to each endpoint. A response from one
  // service can replace an older balance but cannot resume a paused service.
  if (service) services.set(service, (owner, premium, quotaRevision, quota, afterRequest) => {
    if (state.owner !== owner || state.premium !== premium || state.quotaRevision !== quotaRevision || state.error) return;
    if (pending) {
      if (afterRequest) pending.quota = quota;
    } else if (state.quota?.unit === 'percent') received({ quota }, true);
  });

  function share(quota, afterRequest) {
    if (!service || quota.unit !== 'percent') return;
    for (const [peer, sync] of services) {
      if (peer !== service) sync(state.owner, state.premium, state.quotaRevision, quota, afterRequest);
    }
  }

  async function load(owner, premium, force = false, quotaRevision = 0, afterRequest = false) {
    const same = state.owner === owner && state.premium === premium && state.quotaRevision === quotaRevision;
    if (same && pending && !afterRequest) return;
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
      const quota = pending.quota && result.quota.unit === 'percent' ? pending.quota : result.quota;
      pending = null;
      received({ ...result, quota });
      share(quota, afterRequest);
    } catch (error) {
      if (!controller.signal.aborted) fail(error);
    }
  }

  // Any balance check already in flight may predate the debit.
  function refreshAfterRequest(owner) {
    if (state.owner !== owner || state.error === 'paused') return;
    return load(owner, state.premium, true, state.quotaRevision, true);
  }

  return {
    load,
    pause,
    refreshAfterRequest,
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    publish(owner, premium, quota, quotaRevision = 0) {
      // An in-flight response may finish after a pause. Only a fresh status check can resume the service.
      if (state.owner !== owner || state.error === 'paused') return;
      const changedTier = premium !== undefined && state.premium !== premium;
      if (changedTier && quota.unit !== 'percent') return;
      if (changedTier || quotaRevision !== state.quotaRevision || (quota.bonusUntil && quota.bonusUntil <= Date.now())
        || (quota.giftUntil && quota.giftUntil <= Date.now())) {
        return refreshAfterRequest(owner);
      }
      cancel();
      received({ quota });
      share(quota, true);
    },
  };
}
