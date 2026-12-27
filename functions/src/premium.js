import { randomUUID, timingSafeEqual } from 'node:crypto';
import { accountRef, activePremiumUntil, canUpgradeTrial, notifyAccessChange, premiumSandboxEnabled, premiumUntil, queueOrbitWelcome } from './accountAccess.js';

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
  const iosKey = env.PLANIT_REVENUECAT_IOS_PUBLIC_KEY;
  const iosPublicKey = typeof iosKey === 'string' && /^appl_[a-zA-Z0-9]{10,80}$/.test(iosKey) ? iosKey : undefined;
  const playSales = env.PLANIT_BILLING_ENABLED === 'true';
  const appleSales = env.PLANIT_APP_STORE_BILLING_ENABLED === 'true'
    || (development && env.PLANIT_APP_STORE_BILLING_ENABLED == null && playSales);
  const nativeProducts = {};
  const storeProducts = {};
  for (const [store, setting, sales] of [
    ['app_store', env.PLANIT_APP_STORE_PRODUCT_IDS, appleSales],
    ['play_store', env.PLANIT_PLAY_STORE_PRODUCT_IDS, playSales],
  ]) {
    if (simulator || !setting) continue;
    const ids = setting.split(',').map(id => id.trim());
    const valid = ids.filter(id => storePatterns[store].test(id));
    if (!valid.length) continue;
    nativeProducts[store] = valid;
    // Existing Dev clients can supply their own public SDK key.
    if (store === 'app_store' && !iosPublicKey && (!development || iosKey)) continue;
    // A paused store can still restore purchases. Never promote a retired SKU on a typo.
    storeProducts[store] = sales && valid.length === ids.length ? ids[0] : null;
  }
  const iosConfigured = iosPublicKey && nativeProducts.app_store;
  const appStoreSandboxUids = new Set(iosConfigured && !development
    ? (env.PLANIT_APP_STORE_SANDBOX_UIDS || '').split(',').map(uid => uid.trim()).filter(Boolean) : []);
  const prices = (env.PLANIT_PADDLE_PRICE_IDS || '').split(',').map(id => id.trim());
  const paddlePrices = simulator ? [] : prices.filter(id => paddlePricePattern.test(id));
  const web = paddlePrices.length > 0;
  const sell = web && prices.length === paddlePrices.length && env.PLANIT_WEB_BILLING_ENABLED === 'true';
  return {
    enabled: Object.keys(nativeProducts).length > 0 || web,
    iosPublicKey: iosConfigured ? iosPublicKey : undefined,
    appStoreSandboxUids,
    nativeProducts,
    paddlePrices,
    access: {
      ...(Object.keys(storeProducts).length > 0 && { billingAvailable: true, storeProducts }),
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
    queueOrbitWelcome(tx, ref, rights, now);
    tx.update(ref, { 'entitlements.trialUntil': now + WEEK, trialStartedAt: now });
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
    if (account?.freePlanId === id && account.freePlanResetAt > now) {
      return { claimed: true, resetAt: account.freePlanResetAt };
    }
    if (activePremiumUntil(account?.entitlements, now)) return { premium: true };
    if (account?.freePlanResetAt > now) return { claimed: false, resetAt: account.freePlanResetAt };
    const resetAt = now + WEEK;
    tx.set(ref, { freePlanId: id, freePlanResetAt: resetAt }, { merge: true });
    notifyAccessChange(tx, db.doc('account_security/' + uid), security.data());
    return { claimed: true, resetAt };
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

// Keep the unspent grant after the paid term. A late renewal can cover time since the last expiry.
function rescheduleGrant(tx, ref, account, previousUntil, nextUntil, now, purchasedAt) {
  const { manualStartedAt: start, entitlements } = account;
  const end = entitlements?.manualPremiumUntil;
  if (previousUntil === nextUntil || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return;
  const queued = start === previousUntil;
  if (!(nextUntil > now) && !(queued && start > now)) return;
  const possibleRenewal = queued && end > now && !(account.billingCheckedAt >= start);
  const paidFrom = purchasedAt ?? (possibleRenewal ? start : now);
  const remaining = end - Math.max(start, paidFrom);
  if (remaining <= 0) return;
  const resume = nextUntil > now ? nextUntil : now;
  tx.update(ref, { manualStartedAt: resume, 'entitlements.manualPremiumUntil': resume + remaining });
}

export function simulateSubscription(db, uid, action, now = Date.now()) {
  if (!premiumSandboxEnabled() || !sandboxActions.has(action)) return false;
  return changePremium(db, uid, now, action === 'devRestore' ? null : action, (tx, ref, rights, account) => {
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
      const until = grace ? now + 48 * 3600000 : now;
      rescheduleGrant(tx, ref, account, rights.devSubscriptionUntil, until, now);
      tx.update(ref, {
        'entitlements.devSubscriptionUntil': until,
        'entitlements.devBillingIssue': grace,
        'entitlements.devRenewing': false,
      });
      return { ok: true };
    }
    if (action === 'devReset' || action === 'devExpire') {
      const reset = action === 'devReset';
      if (active && !(rights.subscriptionUntil > now)) {
        rescheduleGrant(tx, ref, account, rights.devSubscriptionUntil, now, now);
      }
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
      const manual = premiumUntil(rights, now);
      if ((manual && (!active || manual === 'lifetime')) || rights.subscriptionUntil > now
        || active !== (action === 'devRenew')) return false;
      const until = nextMonth(active && !rights.devBillingIssue ? rights.devSubscriptionUntil : now);
      if (!Number.isSafeInteger(until)) return false;
      queueOrbitWelcome(tx, ref, rights, now);
      rescheduleGrant(tx, ref, account, rights.devSubscriptionUntil, until, now);
      tx.update(ref, {
        'entitlements.devSubscriptionUntil': until, 'entitlements.devRenewing': true, devStartedAt: now,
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
export function reserveCheckout(db, uid, billingId, now = Date.now(), store, product) {
  return changePremium(db, uid, now, null, (tx, ref, rights, account, security) => {
    const upgrade = store === 'paddle' && canUpgradeTrial(rights, now);
    if (account.billingId !== billingId || (!upgrade && activePremiumUntil(rights, now)) || rights.billingIssue
      || rights.autoResumeAt > now || account.billingFailureAt) return false;
    if (account.webCheckoutUntil > now) return { pending: true };
    const checkoutId = randomUUID();
    // Match the client pending window even if a store sheet outlives the app.
    tx.update(ref, {
      webCheckoutId: checkoutId, webCheckoutUntil: now + DAY,
      checkoutStore: store ?? null, checkoutProduct: product ?? null, checkoutOutcome: null,
    });
    notifyAccessChange(tx, db.doc('account_security/' + uid), security);
    return { checkoutId, billingId };
  });
}

function closedCheckout(reason, until) {
  return {
    webCheckoutId: null, webCheckoutUntil: 0, checkoutStore: null, checkoutProduct: null,
    checkoutOutcome: { reason, until },
  };
}

export function closeCheckout(db, uid, id) {
  const ref = accountRef(db, uid);
  return db.runTransaction(async tx => {
    const account = (await tx.get(ref)).data();
    if (id && account?.webCheckoutId === id) {
      const security = db.doc('account_security/' + uid);
      const state = await tx.get(security);
      tx.update(ref, closedCheckout('cancelled', account.webCheckoutUntil));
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

function matchesEnvironment(record, allowSandbox, appleTester) {
  return record.is_sandbox === allowSandbox || (appleTester && record.store === 'app_store' && record.is_sandbox === true);
}

// A missing entitlement alone can mean that the store has not delivered the purchase yet.
function checkoutOutcome(account, { subscriber, checkedAt, status }, options, appleTester) {
  const { checkoutStore, checkoutProduct, webCheckoutUntil } = account;
  if (!stores.has(checkoutStore) || typeof checkoutProduct !== 'string' || !(webCheckoutUntil > checkedAt)
    || status.billingIssue || status.autoResumeAt) return null;
  const product = checkoutStore === 'play_store' ? checkoutProduct.split(':')[0] : checkoutProduct;
  const receipt = subscriber.subscriptions[product];
  if (receipt?.store !== checkoutStore || typeof receipt.is_sandbox !== 'boolean'
    || receipt.ownership_type === 'FAMILY_SHARED'
    || (checkoutStore === 'play_store' && product + ':' + receipt.product_plan_identifier !== checkoutProduct)) return null;
  const purchase = Date.parse(receipt.purchase_date);
  const startedAt = webCheckoutUntil - DAY;
  if (!(purchase >= startedAt && purchase <= checkedAt)) return null;
  if (!matchesEnvironment(receipt, options.allowSandbox, appleTester)) {
    const original = Date.parse(receipt.original_purchase_date);
    if (options.allowSandbox !== false || !receipt.is_sandbox || checkoutStore === 'paddle'
      || !(original >= startedAt && original <= purchase)) return null;
    return 'sandbox';
  }
  if (receipt.refunded_at) {
    const refund = Date.parse(receipt.refunded_at);
    return refund >= purchase && refund <= checkedAt ? 'refunded' : null;
  }
  const expiry = Date.parse(receipt.expires_date);
  if (expiry >= purchase && expiry <= checkedAt) return 'expired';
  return null;
}

export function subscriptionStatus(data, allowSandbox, paddlePrices = [], nativeProducts = {}, appleTester = false) {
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
  if (!stores.has(record.store) || !matchesEnvironment(record, allowSandbox, appleTester)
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
async function fetchSubscription(billingId, { apiKey, allowSandbox, paddlePrices = [], nativeProducts = {}, fetcher = fetch },
  appleTester = false) {
  const response = await fetcher('https://api.revenuecat.com/v1/subscribers/' + encodeURIComponent(billingId), {
    headers: { Authorization: 'Bearer ' + apiKey, Accept: 'application/json' },
    signal: AbortSignal.timeout(10000), redirect: 'error',
  });
  if (!response.ok) throw new Error('billing_unavailable');
  const data = await response.json();
  const status = subscriptionStatus(data, allowSandbox, paddlePrices, nativeProducts, appleTester);
  const product = data.subscriber.entitlements.premium?.product_identifier;
  const record = data.subscriber.subscriptions[product];
  // A price omitted during a migration must not look like a verified refund or allow a second charge.
  if (stores.has(record?.store) && !record.refunded_at && !matchesProduct(record, product, paddlePrices, nativeProducts)) {
    throw new Error('billing_product');
  }
  // An entitlement can disappear before its store receipt stops renewing.
  if (status.subscriptionUntil <= data.request_date_ms && !status.billingIssue && !status.autoResumeAt) {
    for (const receipt of Object.values(data.subscriber.subscriptions)) {
      if (!stores.has(receipt?.store) || !matchesEnvironment(receipt, allowSandbox, appleTester) || receipt.refunded_at
        || receipt.ownership_type === 'FAMILY_SHARED') continue;
      if (receipt.billing_issues_detected_at || [receipt.expires_date, receipt.grace_period_expires_date, receipt.auto_resume_date]
        .some(date => date != null && parseExpiry(date) > data.request_date_ms)) throw new Error('billing_inconsistent');
    }
  }
  return { status, checkedAt: data.request_date_ms, subscriber: data.subscriber };
}

const portalOrigin = sandbox => sandbox ? 'https://sandbox-customer-portal.paddle.com' : 'https://customer-portal.paddle.com';
const portalIdPattern = /^cpl_[a-z0-9]{26}$/;
const portalActions = {
  manageWeb: 'view_subscription',
  cancelWeb: 'cancel_subscription',
  updatePaymentWeb: 'update_subscription_payment_method',
  methodsWeb: 'overview',
};

function receiptPortal({ status, subscriber }, sandbox) {
  if (status.subscriptionStore !== 'paddle') return null;
  const receipt = subscriber.subscriptions[status.subscriptionProductId];
  const target = receipt.management_url || subscriber.management_url;
  if (typeof target !== 'string' || !URL.canParse(target)) return null;
  const url = new URL(target);
  return url.protocol === 'https:' && url.origin === portalOrigin(sandbox) && !url.username && !url.password ? url : null;
}

function publicPortalId(url) {
  const id = url?.pathname.slice(1).replace(/\/$/, '');
  return portalIdPattern.test(id) ? id : null;
}

async function paddleRequest(path, key, { fetcher = fetch }, body) {
  const response = await fetcher('https://api.paddle.com' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'Paddle-Version': '1' },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(4000), redirect: 'error',
  });
  if (!response.ok) throw new Error('portal_unavailable');
  return (await response.json()).data;
}

export const transactionPattern = /^txn_[a-z0-9]{26}$/;

export async function readOrbitTransaction(billingId, transactionId, options, adjustments = false) {
  if (!billingId || !transactionPattern.test(transactionId) || !options.portalKey || options.allowSandbox) return null;
  // Paddle rejects included adjustments with 403 once a refund exists. Only the worker can read them.
  const transaction = await paddleRequest('/transactions/' + transactionId, options.portalKey, options);
  if (transaction?.id !== transactionId || transaction.status !== 'completed' || transaction.custom_data?.rc_user_id !== billingId
    || !/^sub_[a-z0-9]{26}$/.test(transaction.subscription_id) || !/^ctm_[a-z0-9]{26}$/.test(transaction.customer_id)
    || !transaction.items?.some(item => options.paddlePrices.includes(item.price?.id))) return null;
  if (adjustments && options.refundKey) {
    const entries = await paddleRequest('/adjustments?transaction_id=' + transactionId, options.refundKey, options);
    if (!Array.isArray(entries) || entries.some(item => item.transaction_id !== transactionId)) {
      throw new Error('adjustments_unavailable');
    }
    if (entries.length || !transaction.adjustments?.length) transaction.adjustments = entries;
  }
  return transaction;
}

export async function submitOrbitRefund(transactionId, options) {
  if (!transactionPattern.test(transactionId) || !options.refundKey || options.allowSandbox !== false) {
    throw new Error('refund_unavailable');
  }
  const adjustment = await paddleRequest('/adjustments', options.refundKey, options, {
    action: 'refund', type: 'full', transaction_id: transactionId, reason: 'PlanIt Orbit customer refund request',
  });
  if (adjustment?.transaction_id !== transactionId || adjustment.action !== 'refund' || adjustment.type !== 'full'
    || !/^adj_[a-z0-9]{26}$/.test(adjustment.id)) throw new Error('refund_unconfirmed');
  return adjustment;
}

// A refund can arrive after the customer has renewed or undone a scheduled cancellation.
export async function cancelRefundedTerm(transaction, options, now) {
  const id = transaction.subscription_id;
  if (!options.cancelKey || options.allowSandbox !== false || !/^sub_[a-z0-9]{26}$/.test(id)) {
    throw new Error('cancellation_unavailable');
  }
  const path = '/subscriptions/' + id;
  const subscription = await paddleRequest(path, options.cancelKey, options);
  if (subscription?.id !== id || subscription.customer_id !== transaction.customer_id
    || subscription.custom_data?.rc_user_id !== transaction.custom_data.rc_user_id) {
    throw new Error('subscription_mismatch');
  }
  if (subscription.status === 'canceled') return 'canceled';
  const change = subscription.scheduled_change;
  if (subscription.status !== 'active' || change?.action !== 'cancel' || subscription.next_billed_at !== null) {
    return 'not_scheduled';
  }
  const term = subscription.current_billing_period;
  const start = Date.parse(transaction.billing_period?.starts_at);
  const end = Date.parse(transaction.billing_period?.ends_at);
  if (!(start <= now && now < end) || Date.parse(term?.starts_at) !== start || Date.parse(term?.ends_at) !== end
    || Date.parse(change.effective_at) !== end || subscription.items?.length !== 1
    || subscription.items[0].quantity !== 1 || subscription.items[0].price?.id !== transaction.items[0].price.id) {
    return 'term_changed';
  }
  const result = await paddleRequest(path + '/cancel', options.cancelKey, options, { effective_from: 'immediately' });
  if (result?.id !== id || result.status !== 'canceled' || result.customer_id !== transaction.customer_id) {
    throw new Error('cancellation_unconfirmed');
  }
  return 'canceled';
}

export async function latestOrbitTransaction(billingId, options) {
  return orbitTransactionFromSnapshot(billingId, options, await fetchSubscription(billingId, options));
}

async function orbitTransactionFromSnapshot(billingId, options, { subscriber, checkedAt, status }) {
  // RevenueCat may remove the entitlement after expiry or a refund while retaining the store receipt.
  const receipts = options.paddlePrices.map(price => ({ price, record: subscriber.subscriptions[price] }))
    .filter(({ record }) => record?.store === 'paddle' && record.is_sandbox === false
      && record.ownership_type !== 'FAMILY_SHARED' && transactionPattern.test(record.store_transaction_id))
    .sort((a, b) => Date.parse(b.record.purchase_date) - Date.parse(a.record.purchase_date));
  if (!receipts.length) return null;
  const { price, record } = receipts[0];
  const transaction = await readOrbitTransaction(billingId, record.store_transaction_id, options, true);
  if (!transaction || transaction.items.length !== 1 || transaction.items[0].price.id !== price) return null;
  const end = Date.parse(record.expires_date);
  const cancelledAt = Date.parse(record.unsubscribe_detected_at) || null;
  const stopped = !!cancelledAt || (end <= checkedAt && !record.billing_issues_detected_at
    && !status.billingIssue && !status.autoResumeAt);
  const renewal = stopped ? 'off' : status.renewing && status.subscriptionProductId === price ? 'on' : 'unknown';
  return { transaction, refunded: !!record.refunded_at, renewal,
    renewalAt: renewal === 'on' ? status.subscriptionUntil : null, cancelledAt };
}

async function openPaddleSession(billingId, snapshot, url, action, options) {
  const { status, subscriber } = snapshot;
  const transactionId = subscriber.subscriptions[status.subscriptionProductId].store_transaction_id;
  const subscriptionId = url.searchParams.get('subscription_id');
  const portalId = publicPortalId(url);
  if (!portalId || !/^sub_[a-z0-9]{26}$/.test(subscriptionId)) return null;
  if (action === 'cancelWeb' && (!status.renewing || transactionId !== options.expectedTransaction)) return null;

  // Bind the portal to the paid receipt, never to an email or a customer ID supplied by the browser.
  const transaction = await readOrbitTransaction(billingId, transactionId, options);
  if (!transaction || transaction.subscription_id !== subscriptionId
    || !transaction.items.some(item => item.price?.id === status.subscriptionProductId)) return null;

  return createPortalLink(transaction, portalId, action, options);
}

async function createPortalLink(transaction, portalId, action, options) {
  const subscriptionId = transaction.subscription_id;
  const session = await paddleRequest('/customers/' + transaction.customer_id + '/portal-sessions', options.portalKey, options,
    action === 'methodsWeb' ? {} : { subscription_ids: [subscriptionId] });
  if (session?.customer_id !== transaction.customer_id) return null;
  const subscription = session.urls?.subscriptions?.find(item => item.id === subscriptionId);
  const page = portalActions[action];
  const target = action === 'methodsWeb' ? session.urls?.general?.overview : subscription?.[page];
  if (typeof target !== 'string' || !URL.canParse(target)) return null;
  const destination = new URL(target);
  const params = destination.searchParams;
  if (destination.origin !== portalOrigin(false) || destination.protocol !== 'https:' || destination.username || destination.password
    || publicPortalId(destination) !== portalId || !params.get('token') || params.get('action') !== page
    || (action === 'methodsWeb' ? params.has('subscription_id') : params.get('subscription_id') !== subscriptionId)) return null;
  return destination.href;
}

export async function getWebPortal(billingId, options, action = 'manageWeb', portalId) {
  if (!Object.hasOwn(portalActions, action)) return null;
  if (action === 'cancelWeb' && (options.allowSandbox || !options.portalKey)) return null;
  const snapshot = await fetchSubscription(billingId, options);
  const { status } = snapshot;
  const url = receiptPortal(snapshot, options.allowSandbox);
  const current = status.subscriptionUntil > Date.now() || status.billingIssue || status.autoResumeAt > Date.now();
  // Expiry and refunds can remove the entitlement and its management URL. Reverify the original buyer.
  if (action === 'methodsWeb' && (!current || !url)) {
    const id = publicPortalId(url) || portalId;
    if (options.allowSandbox || !options.portalKey || !portalIdPattern.test(id)) return null;
    const latest = await orbitTransactionFromSnapshot(billingId, options, snapshot);
    return latest ? createPortalLink(latest.transaction, id, action, options) : null;
  }
  if (current && status.subscriptionStore === 'paddle' && !options.allowSandbox) {
    if (options.portalKey) return url ? openPaddleSession(billingId, snapshot, url, action, options) : null;
    if (!url?.searchParams.get('token')) return null;
  }
  if (!url || !current || action === 'cancelWeb') return null;
  if (action === 'manageWeb') return url.href;
  const subscription = url.searchParams.get('subscription_id');
  if (action === 'updatePaymentWeb' && /^sub_[a-z0-9]{26}$/.test(subscription)) {
    url.searchParams.set('action', 'update_subscription_payment_method');
  } else {
    url.searchParams.set('action', 'overview');
    url.searchParams.delete('subscription_id');
  }
  return url.href;
}

export async function syncSubscription(db, ref, billingId, options) {
  let snapshot;
  const startedAt = Date.now();
  const appleTester = options.appStoreSandboxUids?.has(ref.id) === true;
  try {
    snapshot = await fetchSubscription(billingId, options, appleTester);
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
  if (options.onRefund && options.allowSandbox === false) {
    for (const price of options.paddlePrices) {
      const receipt = snapshot.subscriber.subscriptions[price];
      if (receipt?.store === 'paddle' && receipt.is_sandbox === false && receipt.refunded_at
        && receipt.ownership_type !== 'FAMILY_SHARED' && transactionPattern.test(receipt.store_transaction_id)) {
        await options.onRefund(db, billingId, receipt.store_transaction_id);
      }
    }
  }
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
    const portalId = publicPortalId(receiptPortal(snapshot, options.allowSandbox));
    if (portalId) update.paddlePortalId = portalId;
    if (account.webCheckoutId) {
      const outcome = active ? 'completed' : checkoutOutcome(account, snapshot, options, appleTester);
      if (outcome) {
        Object.assign(update, closedCheckout(outcome, account.webCheckoutUntil));
        if (!changed) notifyAccessChange(tx, security, state.data());
      }
    } else if (active && account.checkoutOutcome && account.checkoutOutcome.reason !== 'completed') {
      update.checkoutOutcome = { ...account.checkoutOutcome, reason: 'completed' };
    }
    if (!(account.billingFailureAt > startedAt)) update.billingFailureAt = 0;
    if (active && !account.firstPurchaseAt) update.firstPurchaseAt = checkedAt;
    if (active) {
      const purchase = Date.parse(snapshot.subscriber.subscriptions[status.subscriptionProductId]?.purchase_date);
      update.subscriptionStartedAt = purchase > 0 && purchase <= checkedAt ? purchase : null;
      // A renewal may reach us after the previous term expired, even though access was continuous.
      const renewal = previous.subscriptionUntil > 0 && purchase <= previous.subscriptionUntil;
      if (changed && !renewal) queueOrbitWelcome(tx, ref, previous, checkedAt);
    }
    if (changed) {
      rescheduleGrant(tx, ref, account, previous.subscriptionUntil, status.subscriptionUntil, checkedAt, update.subscriptionStartedAt);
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
  if (!options.webhookSecret || received.length !== expected.length ||
    !timingSafeEqual(received, expected)) return response.status(403).end();
  const event = request.body?.event;
  if (!event || typeof event.type !== 'string') return response.status(400).end();
  if (event.type === 'TEST') return response.status(200).end();
  if (!options.apiKey) return response.status(503).end();
  const users = [event.app_user_id, event.original_app_user_id, event.aliases,
    event.transferred_from, event.transferred_to].flat();
  const ids = [...new Set(users.filter(id => typeof id === 'string' && /^[\da-f-]{36}$/i.test(id)))];
  for (let index = 0; index < ids.length; index += 30) {
    const matches = await db.collection('_internalAccounts').where('billingId', 'in', ids.slice(index, index + 30)).get();
    await Promise.all(matches.docs.map(profile => syncSubscription(db, profile.ref, profile.data().billingId, options)));
  }
  return response.status(200).end();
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
