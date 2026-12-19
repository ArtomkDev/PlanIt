import { randomUUID, timingSafeEqual } from 'node:crypto';
import { accountRef, activePremiumUntil, notifyAccessChange, premiumSandboxEnabled, premiumUntil } from './accountAccess.js';

const DAY = 24 * 60 * 60 * 1000;
const WEEK = 7 * DAY;
const stores = new Set(['app_store', 'play_store', 'paddle']);
export const paddlePricePattern = /^pri_[a-z0-9]{26}$/;
const storePatterns = {
  app_store: /^[a-zA-Z0-9._-]{1,100}$/,
  play_store: /^[a-z0-9][a-z0-9_.]{0,39}:[a-z0-9][a-z0-9-]{0,62}$/,
};

// The first price is the current offer. Retired prices still renew and can be managed.
export function billingConfiguration(env, development) {
  const simulator = development && env.PLANIT_PREMIUM_SANDBOX === 'true';
  const nativeProducts = {};
  const storeProducts = {};
  for (const [store, setting] of [
    ['app_store', env.PLANIT_APP_STORE_PRODUCT_IDS],
    ['play_store', env.PLANIT_PLAY_STORE_PRODUCT_IDS],
  ]) {
    if (simulator || !setting) continue;
    const ids = setting.split(',').map(id => id.trim());
    const valid = ids.filter(id => storePatterns[store].test(id));
    if (!valid.length) continue;
    nativeProducts[store] = valid;
    // A paused store can still restore purchases. Never promote a retired SKU on a typo.
    storeProducts[store] = env.PLANIT_BILLING_ENABLED === 'true' && valid.length === ids.length ? ids[0] : null;
  }
  const native = Object.keys(nativeProducts).length > 0;
  const prices = (env.PLANIT_PADDLE_PRICE_IDS || '').split(',').map(id => id.trim());
  const paddlePrices = simulator ? [] : prices.filter(id => paddlePricePattern.test(id));
  const web = paddlePrices.length > 0;
  const sell = web && prices.length === paddlePrices.length && env.PLANIT_WEB_BILLING_ENABLED === 'true';
  return {
    enabled: native || web,
    nativeProducts,
    paddlePrices,
    access: {
      ...(native && { billingAvailable: true, storeProducts }),
      ...(web && { webBillingAvailable: true }),
      ...(sell && { webPriceId: prices[0] }),
    },
  };
}

function changePremium(db, uid, now, action, apply) {
  const ref = accountRef(db, uid);
  return db.runTransaction(async tx => {
    const [profile, deleted, security] = await Promise.all([
      tx.get(ref), tx.get(db.doc('deleted_accounts/' + uid)), tx.get(db.doc('account_security/' + uid)),
    ]);
    if (deleted.exists || !profile.data()?.publicId || security.data()?.restrictedUntil > now) return false;
    const account = profile.data();
    const result = apply(tx, ref, account.entitlements ?? {}, account, security.data());
    if (result && action) {
      notifyAccessChange(tx, db.doc('account_security/' + uid), security.data());
      tx.update(ref, { accessHistory: [...(account.accessHistory ?? []).slice(-19), { action, at: now }] });
    }
    return result;
  });
}

export function startPremiumTrial(db, uid, now = Date.now()) {
  return changePremium(db, uid, now, 'trial', (tx, ref, rights, account) => {
    if (account.webCheckoutUntil > now || rights.trialUntil || rights.subscriptionUsed
      || rights.billingIssue || rights.autoResumeAt > now || activePremiumUntil(rights, now)
      || (premiumSandboxEnabled() && rights.devSubscriptionUntil)) return false;
    tx.update(ref, { 'entitlements.trialUntil': now + WEEK });
    return true;
  });
}

// A lost HTTP response can be retried with the same persisted operation ID.
export function claimWeeklyPlan(db, uid, id, now = Date.now()) {
  const ref = accountRef(db, uid);
  return db.runTransaction(async tx => {
    const [profile, deleted, security] = await Promise.all([
      tx.get(ref), tx.get(db.doc('deleted_accounts/' + uid)), tx.get(db.doc('account_security/' + uid)),
    ]);
    if (deleted.exists || security.data()?.restrictedUntil > now) return null;
    const account = profile.data();
    if (account?.freePlanId === id) return { claimed: true };
    if (activePremiumUntil(account?.entitlements, now)) return { premium: true };
    if (account?.freePlanId) return { claimed: false };
    const settings = await tx.get(db.doc('users/' + uid + '/global/settings'));
    const used = settings.data()?.weeklyPlan?.usedFreePlan === true;
    tx.set(ref, { freePlanId: used ? 'legacy' : id }, { merge: true });
    return { claimed: !used };
  });
}

export const sandboxActions = new Set([
  'devBuy', 'devCancel', 'devRenew', 'devExpire', 'devReset', 'devRestore',
  'devPending', 'devDecline', 'devGrace', 'devRefund',
]);

// Keep month-end purchases in the following calendar month, including leap years.
function nextMonth(time) {
  const date = new Date(time);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() + 2, 0);
  date.setUTCDate(Math.min(day, date.getUTCDate()));
  return date.getTime();
}

export function simulateSubscription(db, uid, action, now = Date.now()) {
  if (!premiumSandboxEnabled() || !sandboxActions.has(action)) return false;
  return changePremium(db, uid, now, action === 'devRestore' ? null : action, (tx, ref, rights) => {
    const active = rights.devSubscriptionUntil > now;
    const pending = rights.devPendingUntil > now;
    if (action === 'devRestore') return { active };
    if (action === 'devPending') {
      if (pending || active || rights.subscriptionUntil > now || premiumUntil(rights, now)) return false;
      tx.update(ref, { 'entitlements.devPendingUntil': now + 15 * 60000 });
      return { ok: true };
    }
    if (action === 'devDecline') {
      if (!pending) return false;
      tx.update(ref, { 'entitlements.devPendingUntil': null });
      return { ok: true };
    }
    if (action === 'devGrace' || action === 'devRefund') {
      const grace = action === 'devGrace';
      if (!active || (grace && rights.devBillingIssue) || rights.subscriptionUntil > now) return false;
      tx.update(ref, {
        'entitlements.devSubscriptionUntil': grace ? now + 48 * 3600000 : now,
        'entitlements.devBillingIssue': grace,
        'entitlements.devRenewing': false,
      });
      return { ok: true };
    }
    if (action === 'devReset' || action === 'devExpire') {
      const reset = action === 'devReset';
      tx.update(ref, {
        'entitlements.devSubscriptionUntil': reset ? null : Math.min(rights.devSubscriptionUntil || 0, now),
        'entitlements.devRenewing': false,
        'entitlements.devPendingUntil': null,
        'entitlements.devBillingIssue': false,
        'entitlements.trialUntil': reset ? null : Math.min(rights.trialUntil || 0, now),
      });
    } else if (action === 'devCancel') {
      if (!active) return false;
      tx.update(ref, { 'entitlements.devRenewing': false });
    } else {
      if (premiumUntil(rights, now) || rights.subscriptionUntil > now || active !== (action === 'devRenew')) return false;
      const until = nextMonth(active && !rights.devBillingIssue ? rights.devSubscriptionUntil : now);
      if (!Number.isSafeInteger(until)) return false;
      tx.update(ref, {
        'entitlements.devSubscriptionUntil': until, 'entitlements.devRenewing': true,
        'entitlements.devPendingUntil': null, 'entitlements.devBillingIssue': false,
      });
    }
    return { ok: true };
  });
}

// The SDK never receives Firebase credentials, email or the shareable PlanIt ID.
export function prepareBilling(db, uid) {
  const ref = accountRef(db, uid);
  return db.runTransaction(async tx => {
    const [profile, deleted] = await Promise.all([tx.get(ref), tx.get(db.doc('deleted_accounts/' + uid))]);
    if (deleted.exists || !profile.data()?.publicId) return null;
    if (profile.data().billingId) return profile.data().billingId;
    const billingId = randomUUID();
    tx.update(ref, { billingId });
    return billingId;
  });
}

// Keep the original web field names so older tabs and both stores share one lock.
export function reserveCheckout(db, uid, billingId, now = Date.now()) {
  return changePremium(db, uid, now, null, (tx, ref, rights, account, security) => {
    if (account.billingId !== billingId || activePremiumUntil(rights, now) || rights.billingIssue
      || rights.autoResumeAt > now || account.billingFailureAt) return false;
    if (account.webCheckoutUntil > now) return { pending: true };
    const checkoutId = randomUUID();
    // Match the client pending window even if a store sheet outlives the app.
    tx.update(ref, { webCheckoutId: checkoutId, webCheckoutUntil: now + DAY });
    notifyAccessChange(tx, db.doc('account_security/' + uid), security);
    return { checkoutId, billingId };
  });
}

export function closeCheckout(db, uid, id) {
  const ref = accountRef(db, uid);
  return db.runTransaction(async tx => {
    if ((await tx.get(ref)).data()?.webCheckoutId === id) {
      const security = db.doc('account_security/' + uid);
      const state = await tx.get(security);
      tx.update(ref, { webCheckoutId: null, webCheckoutUntil: 0 });
      notifyAccessChange(tx, security, state.data());
    }
  });
}

function matchesProduct(record, product, paddlePrices, nativeProducts) {
  if (record.store === 'paddle') return paddlePrices.includes(product);
  // The v1 subscriber response separates the Play subscription ID and its base plan.
  if (record.store === 'play_store' && typeof record.product_plan_identifier !== 'string') return false;
  const id = record.store === 'play_store' ? product + ':' + record.product_plan_identifier : product;
  return nativeProducts[record.store]?.includes(id) === true;
}

export function subscriptionStatus(data, allowSandbox, paddlePrices = [], nativeProducts = {}) {
  const subscriber = data?.subscriber;
  if (!Number.isSafeInteger(data?.request_date_ms) || data.request_date_ms <= 0
    || ![subscriber?.entitlements, subscriber?.subscriptions].every(value =>
      value && typeof value === 'object' && !Array.isArray(value))) throw new Error('billing_invalid');
  const entitlement = subscriber.entitlements.premium;
  const inactive = { subscriptionUntil: 0, subscriptionStore: null, subscriptionProductId: null,
    renewing: false, billingIssue: false, graceUntil: 0, autoResumeAt: 0 };
  if (!Object.hasOwn(subscriber.entitlements, 'premium')) return inactive;
  if (typeof entitlement?.product_identifier !== 'string' || !entitlement.product_identifier
    || !Object.hasOwn(subscriber.subscriptions, entitlement.product_identifier)) throw new Error('billing_invalid');
  const record = subscriber.subscriptions[entitlement.product_identifier];
  if (!record || typeof record.store !== 'string' || !record.store
    || (stores.has(record.store) && typeof record.is_sandbox !== 'boolean')) throw new Error('billing_invalid');
  if (!stores.has(record.store) || record.is_sandbox !== allowSandbox
    || !matchesProduct(record, entitlement.product_identifier, paddlePrices, nativeProducts)
    || record.refunded_at || record.ownership_type === 'FAMILY_SHARED') return inactive;
  const end = parseExpiry(entitlement.expires_date);
  const graceDate = entitlement.grace_period_expires_date ?? record.grace_period_expires_date;
  const grace = graceDate == null ? 0 : parseExpiry(graceDate);
  const subscriptionUntil = Math.max(end, grace);
  const resume = record.auto_resume_date == null ? 0 : parseExpiry(record.auto_resume_date);
  const autoResumeAt = resume > data.request_date_ms ? resume : 0;
  const billingIssue = Boolean(record.billing_issues_detected_at || grace > data.request_date_ms);
  return {
    subscriptionUntil, subscriptionStore: record.store,
    subscriptionProductId: entitlement.product_identifier,
    graceUntil: grace > data.request_date_ms ? grace : 0,
    billingIssue, autoResumeAt, subscriptionUsed: true,
    renewing: subscriptionUntil > data.request_date_ms && !record.unsubscribe_detected_at && !billingIssue && !autoResumeAt,
  };
}

function parseExpiry(value) {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isSafeInteger(time) || time <= 0) throw new Error('billing_expiry');
  return time;
}

// Server reads the current receipt state even for delayed, duplicate and transfer events.
async function fetchSubscription(billingId, { apiKey, allowSandbox, paddlePrices = [], nativeProducts = {}, fetcher = fetch }) {
  const response = await fetcher('https://api.revenuecat.com/v1/subscribers/' + encodeURIComponent(billingId), {
    headers: { Authorization: 'Bearer ' + apiKey, Accept: 'application/json' },
    signal: AbortSignal.timeout(10000), redirect: 'error',
  });
  if (!response.ok) throw new Error('billing_unavailable');
  const data = await response.json();
  const status = subscriptionStatus(data, allowSandbox, paddlePrices, nativeProducts);
  const product = data.subscriber.entitlements.premium?.product_identifier;
  const record = data.subscriber.subscriptions[product];
  // A price omitted during a migration must not look like a verified refund or allow a second charge.
  if (stores.has(record?.store) && !record.refunded_at && !matchesProduct(record, product, paddlePrices, nativeProducts)) {
    throw new Error('billing_product');
  }
  // An entitlement can disappear before its store receipt stops renewing.
  if (status.subscriptionUntil <= data.request_date_ms && !status.billingIssue && !status.autoResumeAt) {
    for (const receipt of Object.values(data.subscriber.subscriptions)) {
      if (!stores.has(receipt?.store) || receipt.is_sandbox !== allowSandbox || receipt.refunded_at
        || receipt.ownership_type === 'FAMILY_SHARED') continue;
      if (receipt.billing_issues_detected_at || [receipt.expires_date, receipt.grace_period_expires_date, receipt.auto_resume_date]
        .some(date => date != null && parseExpiry(date) > data.request_date_ms)) throw new Error('billing_inconsistent');
    }
  }
  return { status, checkedAt: data.request_date_ms, subscriber: data.subscriber };
}

// Portal URLs may contain short-lived credentials. Never write one to an account or event log.
export async function getWebPortal(billingId, options) {
  const { status, subscriber } = await fetchSubscription(billingId, options);
  if (status.subscriptionStore !== 'paddle' || (status.subscriptionUntil <= Date.now() && !status.billingIssue)) return null;
  const receipt = subscriber.subscriptions[subscriber.entitlements.premium.product_identifier];
  const target = receipt.management_url || subscriber.management_url;
  const origin = options.allowSandbox ? 'https://sandbox-customer-portal.paddle.com' : 'https://customer-portal.paddle.com';
  if (typeof target !== 'string' || !URL.canParse(target)) return null;
  const url = new URL(target);
  return url.origin === origin && !url.username && !url.password ? url.href : null;
}

export async function syncSubscription(db, ref, billingId, options) {
  let snapshot;
  const startedAt = Date.now();
  try {
    snapshot = await fetchSubscription(billingId, options);
  } catch (error) {
    await db.runTransaction(async tx => {
      const account = (await tx.get(ref)).data();
      if (account?.billingId === billingId && !(account.billingCheckedAt >= startedAt)
        && !(account.billingFailureAt >= startedAt)) {
        tx.update(ref, { billingFailureAt: startedAt });
      }
    });
    throw error;
  }
  const { status, checkedAt } = snapshot;
  return db.runTransaction(async tx => {
    const security = db.doc('account_security/' + ref.id);
    const [profile, deleted, state] = await Promise.all([
      tx.get(ref), tx.get(db.doc('deleted_accounts/' + ref.id)), tx.get(security),
    ]);
    const account = profile.data();
    if (!account || account.billingId !== billingId || deleted.exists) return false;
    if (account.billingCheckedAt >= checkedAt) {
      return account.entitlements?.subscriptionUntil > Date.now();
    }
    const previous = account.entitlements ?? {};
    const active = status.subscriptionUntil > checkedAt;
    // The store may keep returning the same end date after a cancelled term has elapsed.
    const ended = !active && previous.subscriptionUntil > account.billingCheckedAt;
    const changed = ended || (previous.subscriptionUntil || 0) !== status.subscriptionUntil ||
      (previous.subscriptionStore ?? null) !== status.subscriptionStore ||
      (previous.subscriptionProductId ?? null) !== status.subscriptionProductId ||
      (previous.autoResumeAt || 0) !== status.autoResumeAt || (previous.graceUntil || 0) !== status.graceUntil ||
      !!previous.renewing !== status.renewing || !!previous.billingIssue !== status.billingIssue;
    const update = { entitlements: status, billingCheckedAt: checkedAt };
    if (active && account.webCheckoutId) {
      update.webCheckoutId = null;
      update.webCheckoutUntil = 0;
    }
    if (!(account.billingFailureAt > startedAt)) update.billingFailureAt = 0;
    if (active && !account.firstPurchaseAt) update.firstPurchaseAt = checkedAt;
    if (changed) {
      notifyAccessChange(tx, security, state.data());
      const action = !active ? 'storeEnded' : status.billingIssue ? 'billingIssue'
        : status.renewing ? 'storeActive' : 'storeCancelled';
      update.accessHistory = [...(account.accessHistory ?? []).slice(-19), { at: checkedAt, action }];
    }
    tx.set(ref, update, { merge: true });
    return status.subscriptionUntil > Date.now();
  });
}

export async function handleBillingEvent(request, response, db, options) {
  const received = Buffer.from(request.get('Authorization') || '');
  const expected = Buffer.from('Bearer ' + options.webhookSecret);
  if (!options.webhookSecret || !options.apiKey || received.length !== expected.length ||
    !timingSafeEqual(received, expected)) return response.status(403).end();
  const event = request.body?.event;
  if (!event || typeof event.type !== 'string') return response.status(400).end();
  const users = [event.app_user_id, event.original_app_user_id, event.aliases,
    event.transferred_from, event.transferred_to].flat();
  const ids = [...new Set(users.filter(id => typeof id === 'string' && /^[\da-f-]{36}$/i.test(id)))];
  for (let index = 0; index < ids.length; index += 30) {
    const matches = await db.collection('_internalAccounts').where('billingId', 'in', ids.slice(index, index + 30)).get();
    await Promise.all(matches.docs.map(profile => syncSubscription(db, profile.ref, profile.data().billingId, options)));
  }
  return response.status(204).end();
}

// The cursor advances past individual failures. A bad receipt cannot starve other accounts.
export async function reconcileSubscriptions(db, options) {
  const cursor = db.doc('_internalAdministration/billingCursor');
  const after = (await cursor.get()).data()?.after;
  let query = db.collection('_internalAccounts').orderBy('billingId').limit(100);
  if (after) query = query.startAfter(after);
  const { docs } = await query.get();
  let failures = 0;
  for (let i = 0; i < docs.length; i += 4) {
    const results = await Promise.allSettled(docs.slice(i, i + 4).map(profile =>
      syncSubscription(db, profile.ref, profile.data().billingId, options)));
    failures += results.filter(result => result.status === 'rejected').length;
    if (i + 4 < docs.length) await new Promise(resolve => setTimeout(resolve, 500));
  }
  await cursor.set({ after: docs.length === 100 ? docs.at(-1).data().billingId : null,
    checkedAt: Date.now(), checked: docs.length, failures });
  if (failures) console.warn('Subscription reconciliation failed for some accounts', { failures });
}
