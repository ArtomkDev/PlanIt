import { MAX_PLAN_MINUTES } from '../utils/weeklyPlanner';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { formatLocalDateKey, normalizeScheduleDate, parseTimeToMinutes } from '../utils/scheduleTime';

const keyFor = userId => userId ? 'weekly_plan:user:' + encodeURIComponent(userId) : 'weekly_plan:guest';
const pendingWrites = new Map();
const WEEK = 7 * 86400000;

const validDay = day => Number.isInteger(day) && day >= 0 && day <= 6;
const validHours = hours => parseTimeToMinutes(hours?.start) !== null
  && parseTimeToMinutes(hours.end) !== null && hours.start < hours.end;

function validOptions(options) {
  if (!options) return false;
  const { daysOff, dailyLimit, breakMinutes, busy, hours, weekStart } = options;
  return validHours(options)
    && (weekStart == null || formatLocalDateKey(normalizeScheduleDate(weekStart)) === weekStart)
    && ['auto', 'remind', 'widget', 'catchUp'].every(key => options[key] === undefined || typeof options[key] === 'boolean')
    && (hours === undefined || (hours && typeof hours === 'object' && !Array.isArray(hours)
      && Object.entries(hours).every(([day, value]) => validDay(Number(day)) && validHours(value))))
    && (busy === undefined || (Array.isArray(busy) && busy.every(item => validDay(item?.day) && validHours(item))))
    && Array.isArray(daysOff) && daysOff.length < 7 && daysOff.length === new Set(daysOff).size
    && daysOff.every(validDay)
    && Number.isInteger(dailyLimit) && dailyLimit >= 30 && dailyLimit <= 360 && dailyLimit % 30 === 0
    && Number.isInteger(breakMinutes) && breakMinutes >= 0 && breakMinutes <= 60 && breakMinutes % 5 === 0;
}

async function read(key) {
  const raw = await AsyncStorage.getItem(key);
  if (!raw) return { saved: { usedFreePlan: false, blocks: [] } };
  const { pending, ...stored } = JSON.parse(raw);
  return { saved: normalizeWeeklyPlan(stored), pending };
}

export function normalizeWeeklyPlan(value, includeCopies = true) {
  const stored = { ...value };
  const valid = Array.isArray(stored?.blocks) && stored.blocks.every(block =>
    typeof block?.key === 'string' && Number.isSafeInteger(block.start)
    && Number.isSafeInteger(block.end) && block.end > block.start && block.end < 8.64e15 && block.start > -8.64e15
  );
  if (!valid || typeof stored.usedFreePlan !== 'boolean') throw new Error('Invalid weekly plan');
  if (!validOptions(stored.options)) delete stored.options;
  if (!Number.isSafeInteger(stored.freePlanResetAt) || stored.freePlanResetAt < 0 || stored.freePlanResetAt > 8.64e15) {
    delete stored.freePlanResetAt;
  }
  if (stored.scheduleIds != null && (!Array.isArray(stored.scheduleIds) || !stored.scheduleIds.length)) {
    delete stored.scheduleIds;
  }
  if (stored.durations) {
    stored.durations = Object.fromEntries(Object.entries(stored.durations).filter(([, minutes]) =>
      Number.isInteger(minutes) && minutes >= 0 && minutes <= MAX_PLAN_MINUTES && minutes % 15 === 0
    ));
  }
  if (includeCopies && stored.previous && validOptions(stored.previous.options)) {
    try {
      const previous = normalizeWeeklyPlan({ ...stored.previous, usedFreePlan: false }, false);
      delete previous.usedFreePlan;
      stored.previous = previous;
    } catch {
      delete stored.previous;
    }
  } else delete stored.previous;
  if (includeCopies && Array.isArray(stored.copies)) {
    stored.copies = stored.copies.map(copy => normalizeWeeklyPlan(copy, false));
  } else delete stored.copies;
  return stored;
}

export async function loadWeeklyPlan(userId, freePlanId, synced, resetAt) {
  if (synced && (!freePlanId || synced.freePlanId === freePlanId
    || (synced.freePlanResetAt && synced.freePlanResetAt >= (resetAt ?? 0)))) return synced;
  const key = keyFor(userId);
  await pendingWrites.get(key)?.catch(() => {});
  const { saved, pending } = await read(key);
  if (freePlanId && pending?.id === freePlanId) {
    return normalizeWeeklyPlan({ ...pending.plan, freePlanId, freePlanResetAt: resetAt ?? 0 });
  }
  if (freePlanId && saved.freePlanId === freePlanId && saved.freePlanResetAt === resetAt
    && (!synced || (synced.freePlanResetAt ?? 0) < resetAt)) return saved;
  return synced ?? saved;
}

async function claimFreePlan(userId, key, saved, pending, plan) {
  const { requestAccountAccess, requestPremiumAccess } = require('./accountAccessService');
  // Keep the proposed plan until the server confirms the save, even if the app closes.
  if (pending && JSON.stringify(pending.plan) !== JSON.stringify(plan)) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const access = await requestAccountAccess(userId, controller.signal);
      if (access.freePlanId === pending.id) return normalizeWeeklyPlan({
        ...pending.plan, freePlanId: pending.id, freePlanResetAt: access.freePlanResetAt ?? 0,
      });
    } finally {
      clearTimeout(timeout);
    }
    pending = null;
  }
  if (!pending) {
    pending = { id: require('expo-crypto').randomUUID(), plan };
    await AsyncStorage.setItem(key, JSON.stringify({ ...saved, pending }));
  }
  const result = await requestPremiumAccess(userId, 'claimPlan', pending.id);
  if (result.claimed === true) return {
    ...plan, freePlanId: pending.id, freePlanResetAt: result.resetAt ?? Date.now() + WEEK,
  };
  if (result.premium === true) return { ...plan, usedFreePlan: false };
  if (result.claimed === false) {
    await AsyncStorage.setItem(key, JSON.stringify(saved));
    throw new Error('plan_used');
  }
  throw new Error('plan_unavailable');
}

export function saveWeeklyPlan(userId, blocks, isPremium, settings) {
  const key = keyFor(userId);
  const previous = pendingWrites.get(key) || Promise.resolve();
  const write = previous.catch(() => {}).then(async () => {
    const { saved: current, pending } = await read(key);
    if (!isPremium && current.freePlanResetAt > Date.now()) {
      // Another tab may have saved while this preview still showed the Free allowance.
      if (settings) throw new Error('plan_used');
      return current;
    }
    let plan = { usedFreePlan: current.usedFreePlan || !isPremium, blocks };
    if (!userId && !isPremium) plan.freePlanResetAt = Date.now() + WEEK;
    if (isPremium) {
      const previousClaim = settings?.freePlanResetAt >= (current.freePlanResetAt ?? 0) ? settings : current;
      if (previousClaim.freePlanResetAt) plan.freePlanResetAt = previousClaim.freePlanResetAt;
      if (previousClaim.freePlanId) plan.freePlanId = previousClaim.freePlanId;
    }
    if (settings) {
      if (settings.copies?.length) plan.copies = settings.copies;
      if (settings.usedFreePlan) plan.usedFreePlan = true;
      plan.options = settings.options;
      plan.durations = settings.durations;
      if (settings.fromTask) plan.fromTask = settings.fromTask;
      if (settings.confirmed) plan.confirmed = settings.confirmed;
      plan.scheduleIds = settings.scheduleIds;
    }
    if (userId && !isPremium) {
      try {
        plan = await claimFreePlan(userId, key, current, pending, plan);
      } catch (error) {
        if (error.message === 'plan_used') throw error;
        throw new Error('plan_unavailable', { cause: error });
      }
    }
    await AsyncStorage.setItem(key, JSON.stringify(plan));
    return plan;
  });
  pendingWrites.set(key, write);
  return write.finally(() => {
    if (pendingWrites.get(key) === write) pendingWrites.delete(key);
  });
}

export async function clearAccountWeeklyPlan(userId) {
  if (!userId) return;
  const key = keyFor(userId);
  await pendingWrites.get(key)?.catch(() => {});
  await AsyncStorage.removeItem(key);
}
