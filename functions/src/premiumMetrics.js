import { createHmac } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { DEFAULT_DAILY_MICROS } from './scheduleRecognition/usage.js';
import contract from './taskAssistantContract.cjs';

const DAY = 86400000;
const dateKey = now => new Date(now).toISOString().slice(0, 10);
export const assistantAccountKey = (uid, salt) => createHmac('sha256', salt).update('user:' + uid).digest('hex');

export function assistantLimits(settings) {
  const limits = {};
  for (const [tier, fallback] of Object.entries(contract.COMMAND_LIMITS)) {
    const n = settings?.limits?.[tier] ?? fallback;
    if (!Number.isInteger(n) || n < 1 || n > 100) throw new Error('invalid_limit');
    limits[tier] = n;
  }
  return limits;
}

export function recordAssistantUsage(tx, collection, { now, demo, success, usage, tier, taskCount }) {
  const add = FieldValue.increment;
  tx.set(collection.doc('usage-' + dateKey(now)), {
    [demo ? 'demo' : 'live']: add(1), [tier]: add(1),
    successes: add(success ? 1 : 0), tasks: add(taskCount),
    estimatedMicros: add(usage?.estimatedMicros ?? 0), unknown: add(usage ? 0 : 1),
    input: add(usage?.input ?? 0), output: add(usage?.output ?? 0),
  }, { merge: true });
}

export async function premiumMetrics(db, now = Date.now()) {
  const accounts = db.collection('_internalAccounts');
  const assistant = db.collection('_internalTaskAssistant');
  const count = (field, after = now) => accounts.where(field, '>', after).count().get().then(s => s.data().count);
  const [active, trials, started, conversions, recent, failures, cursor, settings, budget, reports, usage] = await Promise.all([
    count('entitlements.subscriptionUntil'), count('entitlements.trialUntil'),
    count('entitlements.trialUntil', 0), accounts.where('entitlements.subscriptionUsed', '==', true).count().get().then(s => s.data().count),
    count('firstPurchaseAt', now - 30 * DAY), count('billingFailureAt', 0),
    db.doc('_internalAdministration/billingCursor').get(), assistant.doc('settings').get(), assistant.doc('budget').get(),
    assistant.where('reportedAt', '>', now - 2 * DAY).orderBy('reportedAt', 'desc').limit(20).get(),
    Promise.all(Array.from({ length: 30 }, (_, i) => assistant.doc('usage-' + dateKey(now - i * DAY)).get())),
  ]);
  const totals = { demo: 0, live: 0, free: 0, premium: 0, tasks: 0, successes: 0,
    estimatedMicros: 0, input: 0, output: 0, unknown: 0 };
  let billedMicros = 0;
  let billedDays = 0;
  let billedRequests = 0;
  let unmatchedCharges = false;
  for (const day of usage) {
    const data = day.data();
    if (!data) continue;
    for (const key of Object.keys(totals)) totals[key] += data[key] ?? 0;
    if (Number.isSafeInteger(data.billedMicros)) {
      billedMicros += data.billedMicros;
      billedDays++;
      billedRequests += data.live ?? 0;
      if (data.billedMicros !== 0 && !data.live) unmatchedCharges = true;
    }
  }
  const config = settings.data();
  const current = budget.data();
  const batch = cursor.data();
  return {
    active, trials, started, conversions, recent, failures, totals, billedDays, billedRequests, billedMicros, unmatchedCharges,
    reconciliation: batch ? { checkedAt: batch.checkedAt, checked: batch.checked, failures: batch.failures } : null,
    limits: assistantLimits(config), maxTasks: contract.MAX_TASKS,
    dailyLimitMicros: config?.dailyLimitMicros ?? DEFAULT_DAILY_MICROS,
    spentMicros: current?.resetAt > now ? current.estimatedMicros : 0,
    reports: reports.docs.map(item => {
      const { reportedAt, demo, usage, tier, taskCount, reason } = item.data();
      return { at: reportedAt, reason: reason ?? 'other', demo: !!demo, cost: usage?.estimatedMicros ?? null, tier, taskCount };
    }),
  };
}
