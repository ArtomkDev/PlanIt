import assert from 'node:assert/strict';
import test from 'node:test';
import { accountRef, activePremiumUntil, getOrCreateAccountAccess, premiumUntil } from '../src/accountAccess.js';
import {
  billingConfiguration, claimWeeklyPlan, closeCheckout, getWebPortal, handleBillingEvent, prepareBilling,
  reconcileSubscriptions, reserveCheckout, sandboxActions,
  simulateSubscription, startPremiumTrial, subscriptionStatus, syncSubscription,
} from '../src/premium.js';

const nativeProducts = { play_store: ['monthly:standard'], app_store: ['monthly'] };
const uid = 'sample';
const now = Date.now();
const day = 86400000;
const expires = now + 30 * day;

function records(entitlements = {}) {
  const account = { publicId: 'ABCD-2345', entitlements };
  const data = new Map([['_internalAccounts/sample', account]]);
  const db = {
    doc: path => ({ path, id: path.split('/').at(-1) }),
    runTransaction: callback => callback({
      get: async ref => ({ exists: data.has(ref.path), data: () => data.get(ref.path) }),
      update(ref, fields) {
        const target = data.get(ref.path);
        for (const [key, value] of Object.entries(fields)) {
          if (key.startsWith('entitlements.')) target.entitlements[key.split('.')[1]] = value;
          else target[key] = value;
        }
      },
      set(ref, patch, options) {
        assert.deepEqual(options, { merge: true });
        const target = data.get(ref.path);
        if (ref.path.startsWith('account_security/')) {
          data.set(ref.path, { ...target, ...patch });
          return;
        }
        const { entitlements, ...other } = patch;
        Object.assign(target.entitlements, entitlements);
        Object.assign(target, other);
      },
    }),
  };
  return { account, db, data, ref: accountRef(db, uid) };
}

function subscriber(updated, patch = {}) {
  return {
    request_date_ms: updated,
    subscriber: {
      entitlements: { premium: { product_identifier: 'monthly', expires_date: new Date(expires).toISOString() } },
      subscriptions: { monthly: { store: 'play_store', product_plan_identifier: 'standard', is_sandbox: false, ...patch } },
    },
  };
}

function sandbox(t) {
  const keys = {
    GCLOUD_PROJECT: 'planitflow-dev', PLANIT_PREMIUM_SANDBOX: 'true',
    PLANIT_BILLING_ENABLED: 'false', PLANIT_PREMIUM_TRIAL_ENABLED: 'true',
  };
  for (const [key, value] of Object.entries(keys)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
}

test('Dev trial, monthly purchase, cancellation, renewal, restore and reset use the same account access', async t => {
  sandbox(t);
  const { db, account } = records({ unlimitedRecognition: true });
  const read = () => getOrCreateAccountAccess(db, uid);
  const run = action => simulateSubscription(db, uid, action, now);
  assert.deepEqual(await read(), { publicId: account.publicId, premiumSandbox: true, trialAvailable: true });
  assert.equal(await startPremiumTrial(db, uid, now), true);
  assert.deepEqual(await run('devBuy'), { ok: true });
  assert.equal(await run('devBuy'), false);
  const first = await read();
  assert.equal(first.subscriptionStore, 'planit_dev');
  assert.equal(first.renewing, true);
  assert.equal(first.premiumUntil, first.subscriptionUntil);
  assert.equal(first.premiumUntil, activePremiumUntil(account.entitlements, now));
  assert.equal((await run('devRestore')).active, true);
  await run('devCancel');
  assert.equal((await read()).renewing, false);
  assert.equal((await read()).premiumUntil, first.premiumUntil);
  await run('devRenew');
  assert.ok((await read()).premiumUntil > first.premiumUntil);
  assert.equal((await read()).renewing, true);
  await run('devExpire');
  assert.equal((await read()).premiumUntil, undefined);
  assert.equal((await run('devRestore')).active, false);
  assert.equal(await run('devRenew'), false);
  assert.equal(await startPremiumTrial(db, uid, now), false);
  await run('devReset');
  assert.equal((await read()).trialAvailable, true);
  assert.equal(await startPremiumTrial(db, uid, now), true);
  assert.equal(account.entitlements.unlimitedRecognition, true);
  assert.equal(account.billingId, undefined);
});

test('Dev payments can be pending, declined, approved, in grace, recovered or refunded without store credentials', async t => {
  sandbox(t);
  const { db, account } = records();
  const read = () => getOrCreateAccountAccess(db, uid);
  const run = action => simulateSubscription(db, uid, action, now);
  assert.equal(await run('devGrace'), false);
  assert.equal(await run('devRefund'), false);
  assert.equal(await run('devDecline'), false);
  await run('devPending');
  assert.equal((await read()).devPendingUntil, now + 900000);
  assert.equal((await read()).premiumUntil, undefined);
  assert.equal(await run('devPending'), false);
  await run('devDecline');
  assert.equal((await read()).devPendingUntil, undefined);
  assert.equal((await read()).trialAvailable, true);
  await run('devPending');
  await run('devBuy');
  const paid = await read();
  assert.equal(paid.devPendingUntil, undefined);
  assert.equal(await run('devPending'), false);
  await run('devGrace');
  const grace = await read();
  assert.equal(grace.graceUntil, now + 2 * day);
  assert.equal(grace.premiumUntil, grace.graceUntil);
  assert.equal(grace.billingIssue, true);
  assert.equal(grace.renewing, false);
  assert.equal(activePremiumUntil(account.entitlements, grace.graceUntil), 0);
  assert.equal(await run('devGrace'), false);
  await run('devRenew');
  assert.deepEqual(await read(), paid);
  await run('devRefund');
  assert.equal((await read()).premiumUntil, undefined);
  assert.equal((await read()).premiumEnded, true);
  assert.equal((await run('devRestore')).active, false);
  assert.equal(account.billingId, undefined);
  assert.deepEqual(account.accessHistory.map(item => item.action),
    ['devPending', 'devDecline', 'devPending', 'devBuy', 'devGrace', 'devRenew', 'devRefund']);
  await run('devReset');
  await startPremiumTrial(db, uid, now);
  await run('devBuy');
  await run('devRefund');
  assert.equal((await read()).premiumUntil, now + 7 * day);
});

test('test rights are ignored in production, with billing enabled or when the simulator is disabled', async t => {
  sandbox(t);
  const { db, account } = records({ devSubscriptionUntil: expires });
  for (const [project, enabled, billing] of [['planit-hub', 'true', 'false'], ['other', 'true', 'false'],
    ['planitflow-dev', 'true', 'true'], ['planitflow-dev', 'false', 'false']]) {
    process.env.GCLOUD_PROJECT = project;
    process.env.PLANIT_PREMIUM_SANDBOX = enabled;
    process.env.PLANIT_BILLING_ENABLED = billing;
    assert.equal(activePremiumUntil(account.entitlements), 0);
    assert.equal((await getOrCreateAccountAccess(db, uid)).premiumSandbox, undefined);
    assert.equal((await getOrCreateAccountAccess(db, uid)).subscriptionUntil, undefined);
    for (const action of sandboxActions) assert.equal(await simulateSubscription(db, uid, action), false);
  }
  assert.deepEqual(account.entitlements, { devSubscriptionUntil: expires });
});

test('Dev changes preserve grants and receipts and cannot touch restricted or deleted profiles', async t => {
  sandbox(t);
  const rights = { manualPremiumUntil: 'lifetime', subscriptionUntil: expires, subscriptionUsed: true };
  const { db, account, data } = records({ ...rights });
  assert.equal((await getOrCreateAccountAccess(db, uid)).manualPremiumUntil, 'lifetime');
  assert.equal(await simulateSubscription(db, uid, 'devBuy'), false);
  await simulateSubscription(db, uid, 'devReset');
  for (const [key, value] of Object.entries(rights)) assert.equal(account.entitlements[key], value);
  data.set('account_security/' + uid, { restrictedUntil: expires });
  assert.equal(await simulateSubscription(db, uid, 'devReset'), false);
  data.delete('account_security/' + uid);
  data.set('deleted_accounts/' + uid, {});
  assert.equal(await simulateSubscription(db, uid, 'devReset'), false);
});

test('Dev subscriptions use UTC calendar months including leap years', async t => {
  sandbox(t);
  for (const [year, end] of [[2027, 28], [2028, 29]]) {
    const { db, account } = records();
    await simulateSubscription(db, uid, 'devBuy', Date.UTC(year, 0, 31, 14));
    assert.equal(account.entitlements.devSubscriptionUntil, Date.UTC(year, 1, end, 14));
  }
});

test('a paid plan never consumes the Free allowance and the first Free save survives retries and expiry', async () => {
  const { db, account } = records({ trialUntil: now + day });
  const claim = (id, time) => claimWeeklyPlan(db, uid, id, time);
  assert.deepEqual(await claim('paid', now), { premium: true });
  assert.equal(account.freePlanId, undefined);
  assert.deepEqual(await claim('first', now + day), { claimed: true });
  assert.deepEqual(await claim('first', now + day), { claimed: true });
  assert.deepEqual(await claim('second', now + day), { claimed: false });
  assert.equal((await getOrCreateAccountAccess(db, uid)).freePlanId, 'first');
  assert.deepEqual(account.entitlements, { trialUntil: now + day });
});

test('synced legacy plans, restrictions and deleted accounts are respected when claiming the free plan', async () => {
  const { db, data, account } = records();
  data.set('users/sample/global/settings', { weeklyPlan: { usedFreePlan: true } });
  assert.deepEqual(await claimWeeklyPlan(db, uid, 'new', now), { claimed: false });
  data.delete('users/sample/global/settings');
  assert.deepEqual(await claimWeeklyPlan(db, uid, 'new', now), { claimed: false });
  assert.equal(account.freePlanId, 'legacy');
  data.set('account_security/sample', { restrictedUntil: now + day });
  assert.equal(await claimWeeklyPlan(db, uid, 'new', now), null);
  data.delete('account_security/sample');
  data.set('deleted_accounts/sample', {});
  data.delete('_internalAccounts/sample');
  assert.equal(await claimWeeklyPlan(db, uid, 'new', now), null);
  assert.ok(!data.has('_internalAccounts/sample'));
});

test('trial lasts exactly seven days, cannot be restarted, and preserves unrelated rights', async () => {
  const { account, db } = records({ unlimitedRecognition: true });
  assert.equal(await startPremiumTrial(db, uid, now), true);
  assert.equal(await startPremiumTrial(db, uid, now + 8 * day), false);
  assert.equal(account.entitlements.unlimitedRecognition, true);
  assert.equal(activePremiumUntil(account.entitlements, now + 7 * day - 1), now + 7 * day);
  assert.equal(activePremiumUntil(account.entitlements, now + 7 * day), 0);
  assert.deepEqual(await getOrCreateAccountAccess(db, uid), {
    publicId: account.publicId, trialUntil: now + 7 * day, premiumUntil: now + 7 * day,
  });
});

test('deleted, restricted, already subscribed and gifted accounts cannot start a trial', async () => {
  for (const rights of [{ manualPremiumUntil: 'lifetime' }, { subscriptionUsed: true }, { billingIssue: true }, { subscriptionUntil: expires }]) {
    assert.equal(await startPremiumTrial(records(rights).db, uid, now), false);
  }
  const { data, db } = records();
  data.set('account_security/sample', { restrictedUntil: now + day });
  assert.equal(await startPremiumTrial(db, uid, now), false);
  data.set('deleted_accounts/sample', {});
  assert.equal(await startPremiumTrial(db, uid, now + day), false);
  assert.equal(await prepareBilling(db, uid), null);
});

test('manual revocation never removes a trial or store subscription', () => {
  const rights = { manualPremiumUntil: 'lifetime', subscriptionUntil: expires, trialUntil: now + day };
  assert.equal(activePremiumUntil(rights, now), 'lifetime');
  rights.manualPremiumUntil = 0;
  assert.equal(premiumUntil(rights, now), 0);
  assert.equal(activePremiumUntil(rights, now), expires);
  rights.subscriptionUntil = 'lifetime';
  assert.equal(activePremiumUntil(rights, now), now + day);
  assert.equal(activePremiumUntil({ trialUntil: 'lifetime' }, now), 0);
});

test('production rejects sandbox or refunded purchases, honors cancellation periods and store grace', () => {
  for (const patch of [{ is_sandbox: true }, { refunded_at: 'today' }, { store: 'test_store' }]) {
    assert.equal(subscriptionStatus(subscriber(now, patch), false, [], nativeProducts).subscriptionUntil, 0);
  }
  assert.equal(subscriptionStatus(subscriber(now, { is_sandbox: true }), true, [], nativeProducts).subscriptionUntil, expires);
  const cancelled = subscriptionStatus(subscriber(now, { unsubscribe_detected_at: 'today' }), false, [], nativeProducts);
  assert.equal(cancelled.renewing, false);
  assert.equal(cancelled.subscriptionUntil, expires);
  const grace = new Date(expires + day).toISOString();
  assert.equal(subscriptionStatus(subscriber(now, { grace_period_expires_date: grace }), false, [], nativeProducts).subscriptionUntil, expires + day);
  assert.throws(() => subscriptionStatus({ subscriber: {} }, false), /billing_invalid/);
});

test('billing sync trusts the server snapshot, ignores older updates and does not recreate deleted accounts', async () => {
  const { db, ref, data, account } = records({ manualPremiumUntil: now + day });
  const billingId = await prepareBilling(db, uid);
  assert.match(billingId, /^[0-9a-f-]{36}$/);
  assert.equal(await prepareBilling(db, uid), billingId);
  const sync = payload => syncSubscription(db, ref, billingId, {
    apiKey: 'private', allowSandbox: false, nativeProducts,
    fetcher: async (url, options) => {
      assert.equal(url, 'https://api.revenuecat.com/v1/subscribers/' + billingId);
      assert.equal(options.headers.Authorization, 'Bearer private');
      return Response.json(payload);
    },
  });
  assert.equal(await sync(subscriber(now)), true);
  assert.equal(account.entitlements.subscriptionUntil, expires);
  assert.equal((await getOrCreateAccountAccess(db, uid)).subscriptionStore, 'play_store');
  await assert.rejects(sync({}), /billing_invalid/);
  assert.equal(account.entitlements.subscriptionUntil, expires);
  assert.equal(await sync(subscriber(now + 2, { refunded_at: 'today' })), false);
  assert.equal(account.entitlements.subscriptionProductId, null);
  assert.equal(await sync(subscriber(now + 1)), false);
  assert.equal(account.entitlements.subscriptionUsed, true);
  assert.equal(account.entitlements.manualPremiumUntil, now + day);
  data.delete(ref.path);
  assert.equal(await sync(subscriber(now + 3)), false);
  assert.equal(data.has(ref.path), false);
});

test('store changes with the same dates notify devices and never permit a second checkout', async () => {
  const { db, ref, account, data } = records();
  const id = await prepareBilling(db, uid);
  const sync = payload => syncSubscription(db, ref, id, { apiKey: 'local', allowSandbox: false,
    nativeProducts, paddlePrices: [price], fetcher: async () => Response.json(payload) });
  const revision = () => data.get('account_security/' + uid).accessRevision;
  for (const [index, receipt] of [subscriber(now), subscriber(now + 1, { store: 'app_store' }), paddle(now + 2)].entries()) {
    await sync(receipt);
    assert.equal(revision(), index + 1);
    assert.equal(await reserveCheckout(db, uid, id), false);
  }
  const inconsistent = subscriber(now + 3);
  inconsistent.subscriber.entitlements = {};
  inconsistent.subscriber.subscriptions.monthly.expires_date = new Date(expires).toISOString();
  await assert.rejects(sync(inconsistent), /billing_inconsistent/);
  assert.equal(account.entitlements.subscriptionStore, 'paddle');
  assert.equal(await reserveCheckout(db, uid, id, expires + 1), false);
});

test('a paused Play subscription and a payment hold prevent a second purchase without granting access', async () => {
  const { db, ref } = records();
  const id = await prepareBilling(db, uid);
  for (const [index, patch] of [{ auto_resume_date: new Date(expires).toISOString() },
    { billing_issues_detected_at: 'issue' }, {}].entries()) {
    const receipt = subscriber(now + index, patch);
    receipt.subscriber.entitlements.premium.expires_date = new Date(now - day).toISOString();
    await syncSubscription(db, ref, id, { apiKey: 'local', allowSandbox: false, nativeProducts,
      fetcher: async () => Response.json(receipt) });
    const access = await getOrCreateAccountAccess(db, uid);
    assert.equal(access.premiumUntil, undefined);
    if (index === 0) assert.equal(access.autoResumeAt, expires);
    if (index === 1) assert.equal(access.billingIssue, true);
    if (index < 2) {
      assert.equal(access.subscriptionStore, 'play_store');
      assert.equal(await reserveCheckout(db, uid, id), false);
    } else assert.ok((await reserveCheckout(db, uid, id)).checkoutId);
  }
});

test('a missed renewal triggers a receipt recheck only until the first post-expiry sync', async () => {
  const { db, ref, account } = records({ subscriptionUntil: now - 1000, subscriptionUsed: true });
  const id = await prepareBilling(db, uid);
  account.billingCheckedAt = now - day;
  assert.equal((await getOrCreateAccountAccess(db, uid)).recheckSubscription, true);
  await syncSubscription(db, ref, id, { apiKey: 'local', allowSandbox: false, nativeProducts,
    fetcher: async () => Response.json(subscriber(now)) });
  assert.equal((await getOrCreateAccountAccess(db, uid)).recheckSubscription, undefined);
});

test('webhook authenticates before lookup and reconciles both sides of transfers', async () => {
  const { db } = records();
  const billingId = await prepareBilling(db, uid);
  const old = 'abcdabcd-1234-1234-1234-abcdabcdabcd';
  let calls = 0;
  db.collection = collection => ({ where(field, op, ids) {
    assert.equal(collection, '_internalAccounts');
    assert.equal(field, 'billingId');
    assert.equal(op, 'in');
    assert.deepEqual(ids, [old, billingId]);
    calls++;
    return { get: () => ({ docs: [] }) };
  } });
  const send = header => handleBillingEvent({
    get: () => header, body: { event: { type: 'TRANSFER', transferred_from: [old], transferred_to: [billingId] } },
  }, { status: code => ({ end: () => code }) }, db, { apiKey: 'private', webhookSecret: 'test' });
  assert.equal(await send('Bearer nope'), 403);
  assert.equal(calls, 0);
  assert.equal(await send('Bearer test'), 204);
  assert.equal(calls, 1);
});

test('receipt verification keeps the last term when a provider response is incomplete', async () => {
  const { db, ref, account } = records();
  const billingId = await prepareBilling(db, uid);
  const sync = payload => syncSubscription(db, ref, billingId, {
    apiKey: 'local', allowSandbox: false, nativeProducts, fetcher: async () => Response.json(payload),
  });
  await sync(subscriber(now));
  const incomplete = subscriber(now + 1);
  incomplete.subscriber.subscriptions = {};
  await assert.rejects(sync(incomplete), /billing_invalid/);
  await assert.rejects(sync(subscriber(now + 1, { is_sandbox: null })), /billing_invalid/);
  await assert.rejects(sync(subscriber(now + 2, { grace_period_expires_date: 'invalid' })), /billing_expiry/);
  const malformed = subscriber(now + 3);
  malformed.subscriber.entitlements = [];
  await assert.rejects(sync(malformed), /billing_invalid/);
  assert.equal(account.entitlements.subscriptionUntil, expires);
  assert.equal(account.billingCheckedAt, now);
  assert.equal(account.accessHistory.length, 1);
  const revoked = subscriber(now + 4);
  revoked.subscriber.entitlements = {};
  assert.equal(await sync(revoked), false);
  assert.equal(account.entitlements.subscriptionUntil, 0);
  assert.equal(account.accessHistory.at(-1).action, 'storeEnded');
});

test('a cancelled term records its end once when the provider retains the original expiry', async () => {
  const { db, ref, account } = records();
  const billingId = await prepareBilling(db, uid);
  const sync = checked => syncSubscription(db, ref, billingId, {
    apiKey: 'local', allowSandbox: false, nativeProducts,
    fetcher: async () => Response.json(subscriber(checked, { unsubscribe_detected_at: 'cancelled' })),
  });
  for (const at of [now, expires - 1, expires, expires + day]) await sync(at);
  assert.deepEqual(account.accessHistory.map(entry => entry.action), ['storeCancelled', 'storeEnded']);
  assert.equal(account.firstPurchaseAt, now);
});

test('a delayed receipt cannot clear a newer verification error or resurrect stale rights', async t => {
  let clock = now;
  t.mock.method(Date, 'now', () => clock);
  const { db, ref, account } = records();
  const billingId = await prepareBilling(db, uid);
  const sync = fetcher => syncSubscription(db, ref, billingId, { apiKey: 'local', allowSandbox: false, nativeProducts, fetcher });
  let resolve;
  const slow = sync(() => new Promise(finish => { resolve = finish; }));
  clock += 1000;
  await assert.rejects(sync(async () => new Response(null, { status: 503 })), /billing_unavailable/);
  resolve(Response.json(subscriber(now)));
  await slow;
  assert.equal(account.billingFailureAt, clock);
  clock += 1000;
  await sync(async () => Response.json(subscriber(clock)));
  assert.equal(account.billingFailureAt, 0);
});

test('transfer reconciliation visits every unique billing ID across Firestore query batches', async () => {
  const { db } = records();
  const ids = Array.from({ length: 33 }, (_, i) => 'abcdabcd-1234-1234-abcd-' + String(i).padStart(12, '0'));
  const queries = [];
  db.collection = () => ({ where(field, op, batch) {
    queries.push(batch);
    return { get: () => ({ docs: [] }) };
  } });
  const code = await handleBillingEvent({
    get: () => 'Bearer local', body: { event: { type: 'TRANSFER', aliases: ids, transferred_to: ids.slice(30) } },
  }, { status: code => ({ end: () => code }) }, db, { apiKey: 'local', webhookSecret: 'local' });
  assert.equal(code, 204);
  assert.deepEqual(queries, [ids.slice(0, 30), ids.slice(30)]);
});

test('billing issues, grace and delayed recovery update the verified profile in order', async () => {
  const { account, db, ref } = records();
  const billingId = await prepareBilling(db, uid);
  const sync = payload => syncSubscription(db, ref, billingId, { apiKey: 'local', allowSandbox: false, nativeProducts,
    fetcher: async () => payload ? Response.json(payload) : new Response('', { status: 503 }) });
  await assert.rejects(sync(null), /billing_unavailable/);
  assert.ok(account.billingFailureAt);
  const grace = expires + day;
  await sync(subscriber(now, { billing_issues_detected_at: new Date(now).toISOString(),
    grace_period_expires_date: new Date(grace).toISOString() }));
  const access = await getOrCreateAccountAccess(db, uid);
  assert.equal(access.graceUntil, grace);
  assert.equal(access.billingIssue, true);
  assert.equal(access.renewing, false);
  assert.equal(account.billingFailureAt, 0);
  assert.equal(account.accessHistory.at(-1).action, 'billingIssue');
  await sync(subscriber(now + 2));
  const restored = await getOrCreateAccountAccess(db, uid);
  assert.equal(restored.billingIssue, undefined);
  assert.equal(restored.graceUntil, undefined);
  assert.equal(restored.renewing, true);
  assert.equal(account.accessHistory.at(-1).action, 'storeActive');
  await sync(subscriber(now + 3, { refunded_at: 'today' }));
  const refunded = await getOrCreateAccountAccess(db, uid);
  assert.equal(refunded.premiumEnded, true);
  assert.equal(refunded.premiumUntil, undefined);
  assert.equal(account.accessHistory.at(-1).action, 'storeEnded');
});

test('scheduled receipt reconciliation records failures and checks the rest of the batch', async () => {
  const { db, account, ref } = records();
  const billingId = await prepareBilling(db, uid);
  const cursor = { after: 'old' };
  const doc = db.doc;
  db.doc = path => path.endsWith('billingCursor') ? {
    get: async () => ({ data: () => cursor }), set: async patch => Object.assign(cursor, patch),
  } : doc(path);
  const query = {
    orderBy(key) { assert.equal(key, 'billingId'); return this; },
    limit(value) { assert.equal(value, 100); return this; },
    startAfter(value) { assert.equal(value, 'old'); return this; },
    get: async () => ({ docs: [{ data: () => ({ billingId: 'missing' }), ref }, { data: () => account, ref }] }),
  };
  db.collection = () => query;
  await reconcileSubscriptions(db, { apiKey: 'local', allowSandbox: false, nativeProducts,
    fetcher: async url => url.endsWith(billingId) ? Response.json(subscriber(now)) : new Response('', { status: 503 }) });
  assert.equal(cursor.after, null);
  assert.equal(cursor.failures, 1);
  assert.equal(cursor.checked, 2);
  assert.equal(account.entitlements.subscriptionUntil, expires);
});

const price = 'pri_01hv8y5ehszzq0yv20ttx3166y';
const oldPrice = 'pri_01j7zbyqs3vah3aafp4jf62qaw';
function paddle(at, patch = {}, id = price) {
  const data = subscriber(at, { store: 'paddle', ...patch });
  data.subscriber.entitlements.premium.product_identifier = id;
  data.subscriber.subscriptions = { [id]: data.subscriber.subscriptions.monthly };
  return data;
}

test('Paddle web sales are independent of mobile billing, the simulator and previously sold plans', () => {
  const env = { PLANIT_WEB_BILLING_ENABLED: 'true', PLANIT_PADDLE_PRICE_IDS: price + ', ' + oldPrice };
  const web = billingConfiguration(env, false);
  assert.deepEqual(web.access, { webBillingAvailable: true, webPriceId: price });
  assert.equal(web.enabled, true);
  assert.equal(billingConfiguration({ ...env, PLANIT_PREMIUM_SANDBOX: 'true' }, true).enabled, false);
  assert.equal(billingConfiguration({ ...env, PLANIT_PADDLE_PRICE_IDS: 'wrong' }, false).enabled, false);
  assert.deepEqual(billingConfiguration({ ...env, PLANIT_PADDLE_PRICE_IDS: 'wrong,' + oldPrice }, false).access,
    { webBillingAvailable: true });
  assert.deepEqual(billingConfiguration({ PLANIT_BILLING_ENABLED: 'true', PLANIT_APP_STORE_PRODUCT_IDS: 'monthly' }, false).access,
    { billingAvailable: true, storeProducts: { app_store: 'monthly' } });
  const paused = billingConfiguration({ ...env, PLANIT_WEB_BILLING_ENABLED: 'false' }, false);
  assert.deepEqual(paused.access, { webBillingAvailable: true });
  assert.equal(subscriptionStatus(paddle(now, {}, oldPrice), false, paused.paddlePrices).subscriptionUntil, expires);
  assert.equal(subscriptionStatus(paddle(now), false).subscriptionUntil, 0);
  assert.equal(subscriptionStatus(paddle(now, {}, oldPrice), false, [price]).subscriptionUntil, 0);
  assert.equal(subscriptionStatus(paddle(now), true, [price]).subscriptionUntil, 0);
  assert.equal(subscriptionStatus(paddle(now, { is_sandbox: true }), false, [price]).subscriptionUntil, 0);
  assert.equal(subscriptionStatus(paddle(now, { is_sandbox: true }), true, [price]).subscriptionUntil, expires);
});

test('web checkout reserves one payment across tabs, expires, and cannot cancel a newer reservation', async () => {
  const { db, account, data } = records();
  const id = await prepareBilling(db, uid);
  assert.equal(await reserveCheckout(db, uid, 'wrong', now), false);
  const first = await reserveCheckout(db, uid, id, now);
  assert.equal(first.billingId, id);
  const during = await getOrCreateAccountAccess(db, uid);
  assert.equal(during.webCheckoutUntil, now + day);
  assert.equal(during.webCheckoutId, undefined);
  assert.equal(during.premiumUntil, undefined);
  assert.equal(await startPremiumTrial(db, uid, now), false);
  assert.deepEqual(await reserveCheckout(db, uid, id, now + 1), { pending: true });
  assert.deepEqual(await reserveCheckout(db, uid, id, now + 900001), { pending: true });
  const second = await reserveCheckout(db, uid, id, now + day + 1);
  assert.notEqual(second.checkoutId, first.checkoutId);
  await closeCheckout(db, uid, first.checkoutId);
  assert.equal(account.webCheckoutId, second.checkoutId);
  await closeCheckout(db, uid, second.checkoutId);
  assert.equal(account.webCheckoutUntil, 0);
  data.set('account_security/sample', { restrictedUntil: now + day });
  assert.equal(await reserveCheckout(db, uid, id, now), false);
  data.delete('account_security/sample');
  data.set('deleted_accounts/sample', {});
  assert.equal(await reserveCheckout(db, uid, id, now), false);
});

test('Paddle activation, cancellation, payment failure, renewal and refund apply verified snapshots only', async () => {
  const { db, ref, account } = records();
  const id = await prepareBilling(db, uid);
  const sync = data => syncSubscription(db, ref, id, {
    apiKey: 'test', allowSandbox: false, paddlePrices: [price], fetcher: async () => Response.json(data),
  });
  await reserveCheckout(db, uid, id);
  const url = 'https://customer-portal.paddle.com/cpl_test?token=private';
  assert.equal(await sync(paddle(now, { management_url: url })), true);
  assert.equal(account.webCheckoutId, null);
  assert.equal(await reserveCheckout(db, uid, id), false);
  assert.equal(JSON.stringify(account).includes('private'), false);
  assert.equal(await sync(paddle(now + 1, { unsubscribe_detected_at: 'cancelled' })), true);
  const cancelled = await getOrCreateAccountAccess(db, uid);
  assert.equal(cancelled.renewing, false);
  assert.equal(cancelled.subscriptionStore, 'paddle');
  assert.equal(cancelled.premiumUntil, expires);
  await sync(paddle(now + 2, { billing_issues_detected_at: 'issue', grace_period_expires_date: new Date(expires + day).toISOString() }));
  const grace = await getOrCreateAccountAccess(db, uid);
  assert.equal(grace.billingIssue, true);
  assert.equal(grace.graceUntil, expires + day);
  const renewal = paddle(now + 3);
  renewal.subscriber.entitlements.premium.expires_date = new Date(expires + 30 * day).toISOString();
  await sync(renewal);
  assert.equal(account.entitlements.renewing, true);
  assert.equal(account.entitlements.subscriptionUntil, expires + 30 * day);
  await assert.rejects(sync(paddle(now + 4, {}, oldPrice)), /billing_product/);
  assert.equal(account.entitlements.subscriptionUntil, expires + 30 * day);
  assert.equal(account.billingCheckedAt, now + 3);
  assert.equal(await sync(paddle(now + 4, { refunded_at: 'today' })), false);
  assert.equal(await sync(renewal), false);
  assert.equal((await getOrCreateAccountAccess(db, uid)).premiumEnded, true);
  assert.deepEqual(account.accessHistory.map(entry => entry.action),
    ['storeActive', 'storeCancelled', 'billingIssue', 'storeActive', 'storeEnded']);
});

test('management is limited to the verified Paddle receipt and environment, with no open redirects', async () => {
  const portal = (data, allowSandbox = false) => getWebPortal('private', {
    apiKey: 'test', allowSandbox, nativeProducts, paddlePrices: [price], fetcher: async () => Response.json(data),
  });
  const good = 'https://customer-portal.paddle.com/cpl_example?token=x';
  const sandbox = good.replace('customer', 'sandbox-customer');
  assert.equal(await portal(paddle(now, { management_url: good })), good);
  const data = paddle(now);
  data.subscriber.management_url = good;
  assert.equal(await portal(data), good);
  assert.equal(await portal(paddle(now, { management_url: sandbox, is_sandbox: true }), true), sandbox);
  assert.equal(await portal(subscriber(now, { management_url: good })), null);
  for (const url of [sandbox, 'javascript:alert(1)', 'https://customer-portal.paddle.com.example.org/', 'https://user@customer-portal.paddle.com/', 'http://customer-portal.paddle.com/']) {
    assert.equal(await portal(paddle(now, { management_url: url })), null);
  }
});

test('native products are scoped to the configured store, renewal plan and receipt environment', () => {
  const env = { PLANIT_BILLING_ENABLED: 'true', PLANIT_APP_STORE_PRODUCT_IDS: 'monthly,legacy',
    PLANIT_PLAY_STORE_PRODUCT_IDS: 'monthly:standard,monthly:previous' };
  const config = billingConfiguration(env, true);
  assert.deepEqual(config.access.storeProducts, { app_store: 'monthly', play_store: 'monthly:standard' });
  assert.equal(billingConfiguration({ PLANIT_BILLING_ENABLED: 'true' }, true).enabled, false);
  assert.equal(billingConfiguration({ ...env, PLANIT_PREMIUM_SANDBOX: 'true' }, true).enabled, false);
  const paused = billingConfiguration({ ...env, PLANIT_BILLING_ENABLED: 'false' }, false);
  assert.equal(paused.enabled, true);
  assert.deepEqual(paused.access.storeProducts, { app_store: null, play_store: null });
  assert.equal(billingConfiguration({ ...env, PLANIT_PLAY_STORE_PRODUCT_IDS: 'missing,monthly:previous' },
    false).access.storeProducts.play_store, null);
  for (const store of ['app_store', 'play_store']) {
    for (const sandbox of [false, true]) {
      const receipt = subscriber(now, { store, is_sandbox: sandbox });
      const status = subscriptionStatus(receipt, sandbox, [], paused.nativeProducts);
      assert.equal(status.subscriptionUntil, expires);
      assert.equal(status.subscriptionStore, store);
      assert.equal(status.subscriptionProductId, 'monthly');
      assert.equal(subscriptionStatus(receipt, !sandbox, [], paused.nativeProducts).subscriptionUntil, 0);
      assert.equal(subscriptionStatus(receipt, sandbox, [], {}).subscriptionUntil, 0);
      assert.equal(subscriptionStatus(subscriber(now, { store, is_sandbox: sandbox, refunded_at: 'today' }),
        sandbox, [], paused.nativeProducts).subscriptionUntil, 0);
    }
  }
  const plan = id => subscriptionStatus(subscriber(now, { product_plan_identifier: id }), false, [], paused.nativeProducts);
  assert.equal(plan('previous').subscriptionUntil, expires);
  assert.equal(plan('annual').subscriptionUntil, 0);
  assert.equal(plan(null).subscriptionUntil, 0);
  assert.equal(plan(['standard']).subscriptionUntil, 0);
});

test('a missing Play base plan cannot silently revoke or extend a verified purchase', async () => {
  const { db, ref, account } = records();
  const billingId = await prepareBilling(db, uid);
  const sync = receipt => syncSubscription(db, ref, billingId, { apiKey: 'local', allowSandbox: false,
    nativeProducts, fetcher: async () => Response.json(receipt) });
  assert.equal(await sync(subscriber(now)), true);
  assert.equal((await getOrCreateAccountAccess(db, uid)).subscriptionProductId, 'monthly');
  await assert.rejects(sync(subscriber(now + 1, { product_plan_identifier: null })), /billing_product/);
  assert.equal(account.billingCheckedAt, now);
  assert.equal(account.entitlements.subscriptionUntil, expires);
  assert.equal(await sync(subscriber(now + 2, { store: 'app_store', unsubscribe_detected_at: 'today' })), true);
  const access = await getOrCreateAccountAccess(db, uid);
  assert.equal(access.subscriptionStore, 'app_store');
  assert.equal(access.subscriptionProductId, undefined);
  assert.equal(access.renewing, false);
});
