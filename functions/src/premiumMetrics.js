import { createHmac } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { premiumSandboxEnabled, publicIdPattern } from './accountAccess.js';
import { publishedAvatarPreviews } from './accountAvatars.js';
import { DEFAULT_DAILY_MICROS } from './scheduleRecognition/usage.js';
import contract from './taskAssistantContract.cjs';

const DAY = 86400000;
const MEMBERS_PER_PAGE = 30;
const memberFields = {
  subscription: 'subscriptionUntil', trial: 'trialUntil', manual: 'manualPremiumUntil',
  lifetime: 'manualPremiumUntil', dev: 'devSubscriptionUntil',
};
export const memberSources = Object.keys(memberFields);
const activeSources = () => memberSources.filter(source => source !== 'dev' || premiumSandboxEnabled());

export function memberTerms(account, now, sources = activeSources()) {
  const { entitlements, accessHistory = [] } = account;
  const terms = [];
  for (const source of sources) {
    const until = entitlements[memberFields[source]];
    if (source === 'lifetime' ? until !== 'lifetime' : !Number.isSafeInteger(until) || until <= now) continue;
    const manual = source === 'manual' || source === 'lifetime';
    let startedAt = manual ? account.manualStartedAt : account[source + 'StartedAt'];
    if (!startedAt && source === 'trial') startedAt = accessHistory.findLast(e => e.action === 'trial')?.at;
    if (!startedAt && manual) {
      startedAt = accessHistory.findLast(e => ['setPremium', 'lifetime'].includes(e.action))?.at;
    }
    const store = source === 'subscription' ? entitlements.subscriptionStore ?? null : null;
    terms.push({ source, store, startedAt: startedAt ?? null, until });
  }
  return terms;
}

// Page through single-field indexes. An account appears under its first active source only.
export async function premiumMembers(db, cursor, now = Date.now(), bucket) {
  const sources = activeSources();
  const accounts = db.collection('_internalAccounts');
  const members = [];
  const finish = async next => {
    const previews = await publishedAvatarPreviews(db, members.map(member => member.uid), bucket);
    const items = members.map(({ publicId, terms }, i) => ({
      publicId, terms, ...(previews[i] && { avatarPreview: previews[i] }),
    }));
    return { items, next, checkedAt: now };
  };
  let scanned = 0;
  const start = cursor ? sources.indexOf(cursor.source) : 0;
  if (start < 0) throw new Error('member_cursor_expired');
  for (const source of sources.slice(start)) {
    const field = 'entitlements.' + memberFields[source];
    let query = source === 'lifetime' ? accounts.where(field, '==', 'lifetime')
      : accounts.where(field, '>', now).where(field, '<=', Number.MAX_SAFE_INTEGER).orderBy(field);
    if (cursor?.source === source) {
      const boundary = await accounts.where('publicId', '==', cursor.publicId).limit(1).get();
      if (boundary.empty) throw new Error('member_cursor_expired');
      query = query.startAt(boundary.docs[0]);
    }
    // Skip revoked IDs while deletion is in progress, including at a page boundary.
    while (true) {
      const size = MEMBERS_PER_PAGE + 1;
      const page = await query.limit(size).get();
      if (page.empty) break;
      const deleted = await db.getAll(...page.docs.map(doc => db.doc('deleted_accounts/' + doc.id)));
      for (const [index, doc] of page.docs.entries()) {
        const account = doc.data();
        if (deleted[index].exists || !publicIdPattern.test(account.publicId)) continue;
        const terms = memberTerms(account, now, sources);
        // Bound reads even when most of this index overlaps an earlier one.
        scanned++;
        if (terms[0]?.source !== source && scanned <= 3 * MEMBERS_PER_PAGE) continue;
        const { publicId } = account;
        if (members.length === MEMBERS_PER_PAGE || scanned > 3 * MEMBERS_PER_PAGE) {
          return finish({ source, publicId });
        }
        members.push({ uid: doc.id, publicId, terms });
      }
      if (page.size < size) break;
      query = query.startAfter(page.docs.at(-1));
    }
  }
  return finish(null);
}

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
