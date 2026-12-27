import assert from 'node:assert/strict';
import test from 'node:test';
import { accountRef, activePremiumUntil, deliverOrbitWelcome, getOrCreateAccountAccess, premiumUntil } from '../src/accountAccess.js';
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
    PLANIT_BILLING_ENABLED: 'false', PLANIT_APP_STORE_BILLING_ENABLED: 'false', PLANIT_PREMIUM_TRIAL_ENABLED: 'true',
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
  assert.equal(account.trialStartedAt, now);
  assert.deepEqual(await run('devBuy'), { ok: true });
  assert.equal(account.devStartedAt, now);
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
  process.env.PLANIT_PREMIUM_SANDBOX = 'true';
  process.env.PLANIT_APP_STORE_BILLING_ENABLED = 'true';
  assert.equal(activePremiumUntil(account.entitlements), 0);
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

test('Dev renewals and grace keep the gift intact and ending the simulation releases it immediately', async t => {
  sandbox(t);
  t.mock.method(Date, 'now', () => now);
  for (const end of ['devRefund', 'devReset', 'devExpire']) {
    const { db, account } = records({ devSubscriptionUntil: expires, devRenewing: true, manualPremiumUntil: expires + 7 * day });
    account.manualStartedAt = expires;
    const read = () => getOrCreateAccountAccess(db, uid);
    for (const action of ['devCancel', 'devRenew', 'devGrace', 'devRenew']) {
      assert.deepEqual(await simulateSubscription(db, uid, action, now), { ok: true });
      const access = await read();
      assert.equal(access.savedOrbitDays, 7);
      assert.equal(access.premiumUntil, access.subscriptionUntil + 7 * day);
    }
    await simulateSubscription(db, uid, end, now);
    const released = await read();
    assert.equal(released.savedOrbitDays, undefined);
    assert.equal(released.premiumUntil, now + 7 * day);
    assert.equal(await simulateSubscription(db, uid, 'devBuy', now), false);
  }
});

test('a paid plan never consumes the Free allowance and the first Free save survives retries and expiry', async () => {
  const { db, account } = records({ trialUntil: now + day });
  const claim = (id, time) => claimWeeklyPlan(db, uid, id, time);
  assert.deepEqual(await claim('paid', now), { premium: true });
  assert.equal(account.freePlanId, undefined);
  assert.deepEqual(await claim('first', now + day), { claimed: true, resetAt: now + 8 * day });
  assert.deepEqual(await claim('first', now + day), { claimed: true, resetAt: now + 8 * day });
  assert.deepEqual(await claim('second', now + day), { claimed: false, resetAt: now + 8 * day });
  assert.equal((await getOrCreateAccountAccess(db, uid)).freePlanId, 'first');
  assert.equal((await claim('second', now + 8 * day - 1)).claimed, false);
  assert.deepEqual(await claim('second', now + 8 * day), { claimed: true, resetAt: now + 15 * day });
  assert.deepEqual(account.entitlements, { trialUntil: now + day });
});

test('each new weekly allowance refreshes other devices once, including reused legacy IDs', async () => {
  const { db, data, account } = records();
  const security = 'account_security/sample';
  data.set(security, { minAuthTime: 5, accessRevision: 2 });
  account.freePlanId = 'legacy';
  for (const offset of [0, 7 * day]) {
    const resetAt = now + offset + 7 * day;
    for (const time of [now + offset, resetAt - 1]) {
      assert.deepEqual(await claimWeeklyPlan(db, uid, 'legacy', time), { claimed: true, resetAt });
      assert.deepEqual(await claimWeeklyPlan(db, uid, 'other', time), { claimed: false, resetAt });
    }
    assert.deepEqual(data.get(security), { minAuthTime: 5, accessRevision: offset ? 4 : 3 });
  }
});

test('synced legacy plans, restrictions and deleted accounts are respected when claiming the free plan', async () => {
  const { db, data, account } = records();
  data.set('users/sample/global/settings', { weeklyPlan: { usedFreePlan: true } });
  account.freePlanId = 'legacy';
  assert.deepEqual(await claimWeeklyPlan(db, uid, 'new', now), { claimed: true, resetAt: now + 7 * day });
  data.delete('users/sample/global/settings');
  assert.deepEqual(await claimWeeklyPlan(db, uid, 'again', now), { claimed: false, resetAt: now + 7 * day });
  assert.equal(account.freePlanId, 'new');
  data.set('account_security/sample', { restrictedUntil: now + day });
  assert.equal(await claimWeeklyPlan(db, uid, 'new', now), null);
  data.delete('account_security/sample');
  data.set('deleted_accounts/sample', {});
  data.delete('_internalAccounts/sample');
  assert.equal(await claimWeeklyPlan(db, uid, 'new', now), null);
  assert.ok(!data.has('_internalAccounts/sample'));
});

test('trial lasts exactly seven days, cannot be restarted, and preserves unrelated rights', async t => {
  let clock = now;
  t.mock.method(Date, 'now', () => clock);
  const { account, db } = records({ unlimitedRecognition: true });
  assert.equal(await startPremiumTrial(db, uid, now), true);
  assert.equal(await startPremiumTrial(db, uid, now + 7 * day), false);
  assert.equal(await startPremiumTrial(db, uid, now + 8 * day), false);
  assert.equal(account.trialStartedAt, now);
  assert.equal(account.entitlements.unlimitedRecognition, true);
  assert.equal(activePremiumUntil(account.entitlements, now + 7 * day - 1), now + 7 * day);
  assert.equal(activePremiumUntil(account.entitlements, now + 7 * day), 0);
  assert.deepEqual(await getOrCreateAccountAccess(db, uid), {
    publicId: account.publicId, trialUntil: now + 7 * day, premiumUntil: now + 7 * day, webTrialUpgrade: true,
    orbitWelcomeId: account.orbitWelcome.id,
  });
  clock += 7 * day;
  const expired = await getOrCreateAccountAccess(db, uid);
  assert.equal(expired.trialAvailable, undefined);
  assert.equal(expired.premiumEnded, true);
});

test('a welcome waits offline, reserves one foreground device and recovers a lost reservation', async t => {
  let clock = now;
  t.mock.method(Date, 'now', () => clock);
  const { db, data, account } = records();
  const read = () => getOrCreateAccountAccess(db, uid);
  await startPremiumTrial(db, uid);
  clock += day;
  const id = (await read()).orbitWelcomeId;
  assert.ok(id);
  assert.equal((await read()).orbitWelcomeId, id);
  const reserve = () => deliverOrbitWelcome(db, uid, 'reserveOrbitWelcome', id);
  const confirm = receipt => deliverOrbitWelcome(db, uid, 'confirmOrbitWelcome', receipt);
  const first = await reserve();
  assert.ok(first.receipt);
  assert.ok((await reserve()).retryAfterMs > 0);
  assert.equal((await read()).receipt, undefined);
  clock += 61000;
  const second = await reserve();
  assert.ok(second.receipt);
  await confirm(first.receipt);
  assert.equal((await read()).orbitWelcomeId, id);
  await confirm(second.receipt);
  assert.equal((await read()).orbitWelcomeId, undefined);
  assert.deepEqual(await reserve(), {});
  assert.equal(data.get('account_security/sample').accessRevision, 1);
  assert.equal(account.entitlements.trialUntil, now + 7 * day);
});

test('expired and replaced welcomes cannot be claimed, and old paid accounts do not get a retroactive welcome', async t => {
  sandbox(t);
  const { db } = records();
  const read = () => getOrCreateAccountAccess(db, uid);
  await simulateSubscription(db, uid, 'devBuy');
  const id = (await read()).orbitWelcomeId;
  assert.ok(id);
  await simulateSubscription(db, uid, 'devExpire');
  assert.equal((await read()).orbitWelcomeId, undefined);
  assert.deepEqual(await deliverOrbitWelcome(db, uid, 'reserveOrbitWelcome', id), {});
  await simulateSubscription(db, uid, 'devBuy');
  assert.notEqual((await read()).orbitWelcomeId, id);
  assert.deepEqual(await deliverOrbitWelcome(db, uid, 'reserveOrbitWelcome', id), {});
  assert.equal((await getOrCreateAccountAccess(records({ manualPremiumUntil: 'lifetime' }).db, uid)).orbitWelcomeId, undefined);
});

test('a store purchase creates a welcome and continuous renewals do not recreate it', async () => {
  const { db, ref, account } = records();
  const id = await prepareBilling(db, uid);
  const sync = payload => syncSubscription(db, ref, id, { apiKey: 'local', allowSandbox: false,
    nativeProducts, fetcher: async () => Response.json(payload) });
  await sync(subscriber(now));
  const event = account.orbitWelcome.id;
  const { receipt } = await deliverOrbitWelcome(db, uid, 'reserveOrbitWelcome', event);
  await deliverOrbitWelcome(db, uid, 'confirmOrbitWelcome', receipt);
  await sync(subscriber(now + 1, { unsubscribe_detected_at: 'cancelled' }));
  const renewal = subscriber(expires + 1000, { purchase_date: new Date(expires).toISOString() });
  renewal.subscriber.entitlements.premium.expires_date = new Date(expires + 30 * day).toISOString();
  await sync(renewal);
  assert.equal(account.subscriptionStartedAt, expires);
  assert.equal(account.orbitWelcome, null);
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

test('saved Orbit days survive a delayed renewal and start once at the actual end of paid access', async t => {
  let clock = now;
  t.mock.method(Date, 'now', () => clock);
  const { db, ref, account } = records({ subscriptionUntil: expires, subscriptionStore: 'play_store', renewing: true,
    manualPremiumUntil: expires + 30 * day });
  account.manualStartedAt = expires;
  account.billingCheckedAt = now;
  const id = await prepareBilling(db, uid);
  const read = () => getOrCreateAccountAccess(db, uid);
  const sync = payload => syncSubscription(db, ref, id, { allowSandbox: false, nativeProducts,
    fetcher: async () => Response.json(payload) });
  assert.equal((await read()).savedOrbitDays, 30);
  clock = expires + day;
  assert.equal((await read()).recheckSubscription, true);
  const renewal = subscriber(clock, { purchase_date: new Date(expires).toISOString() });
  const paidUntil = expires + 31 * day;
  renewal.subscriber.entitlements.premium.expires_date = new Date(paidUntil).toISOString();
  await sync(renewal);
  await sync(renewal);
  await sync(subscriber(now + 1));
  assert.equal(account.manualStartedAt, paidUntil);
  const renewed = await read();
  assert.equal(renewed.savedOrbitDays, 30);
  assert.equal(renewed.premiumUntil, paidUntil + 30 * day);
  assert.equal(renewed.renewing, true);
  assert.equal(renewed.orbitWelcomeId, undefined);
  renewal.request_date_ms = ++clock;
  renewal.subscriber.subscriptions.monthly.unsubscribe_detected_at = 'cancelled';
  await sync(renewal);
  assert.equal((await read()).renewing, false);
  assert.equal((await read()).savedOrbitDays, 30);
  clock = paidUntil;
  renewal.request_date_ms = clock;
  await sync(renewal);
  const released = await read();
  assert.equal(released.savedOrbitDays, undefined);
  assert.equal(released.subscriptionUntil, undefined);
  assert.equal(released.recheckSubscription, undefined);
  assert.equal(released.premiumUntil, paidUntil + 30 * day);
  assert.equal(activePremiumUntil(account.entitlements, released.premiumUntil - 1), released.premiumUntil);
  assert.equal(activePremiumUntil(account.entitlements, released.premiumUntil), 0);
});

test('a receipt without a purchase date cannot replay gift days after a confirmed lapse', async t => {
  t.mock.method(Date, 'now', () => now);
  const start = now - 5 * day;
  const { db, ref, account } = records({ subscriptionUntil: start, manualPremiumUntil: start + 30 * day });
  account.manualStartedAt = start;
  account.billingCheckedAt = start + day;
  const id = await prepareBilling(db, uid);
  await syncSubscription(db, ref, id, { allowSandbox: false, nativeProducts, fetcher: async () => Response.json(subscriber(now)) });
  assert.equal((await getOrCreateAccountAccess(db, uid)).savedOrbitDays, 25);
  assert.equal(account.entitlements.manualPremiumUntil, expires + 25 * day);
});

test('an early refund releases the grant once and a new paid term pauses only the unused time', async t => {
  let clock = now;
  t.mock.method(Date, 'now', () => clock);
  const { db, ref, account } = records({ subscriptionUntil: expires, manualPremiumUntil: expires + 30 * day });
  account.manualStartedAt = expires;
  const id = await prepareBilling(db, uid);
  const sync = patch => syncSubscription(db, ref, id, { allowSandbox: false, nativeProducts,
    fetcher: async () => Response.json(subscriber(clock, patch)) });
  const read = () => getOrCreateAccountAccess(db, uid);
  await sync({ refunded_at: 'refunded' });
  clock += day;
  await sync({ refunded_at: 'refunded' });
  assert.equal((await read()).premiumUntil, now + 30 * day);
  assert.equal((await read()).savedOrbitDays, undefined);
  clock += 2 * day;
  await sync({ purchase_date: new Date(now + 2 * day).toISOString() });
  assert.equal((await read()).savedOrbitDays, 28);
  assert.equal((await read()).premiumUntil, expires + 28 * day);
  account.entitlements.manualPremiumUntil = 'lifetime';
  clock += day;
  await sync({ grace_period_expires_date: new Date(expires + day).toISOString() });
  assert.equal((await read()).premiumUntil, 'lifetime');
  assert.equal((await read()).savedOrbitDays, undefined);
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
  assert.equal(await send('Bearer test'), 200);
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
  assert.equal(code, 200);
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
  assert.deepEqual(billingConfiguration({ PLANIT_APP_STORE_BILLING_ENABLED: 'true', PLANIT_APP_STORE_PRODUCT_IDS: 'monthly',
    PLANIT_REVENUECAT_IOS_PUBLIC_KEY: 'appl_publictestkey' }, false).access,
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

test('a Play test receipt settles only its own production checkout, even after cancellation or expiry', async () => {
  const purchase = new Date(now + 5000).toISOString();
  const receipt = { is_sandbox: true, purchase_date: purchase, original_purchase_date: purchase,
    expires_date: new Date(now + 305000).toISOString() };
  for (const offset of [6000, 310000]) {
    const { db, ref, account, data } = records();
    const id = await prepareBilling(db, uid);
    const reserve = at => reserveCheckout(db, uid, id, at, 'play_store', 'monthly:standard');
    const first = await reserve(now);
    const payload = subscriber(now + offset, receipt);
    if (offset > 305000) {
      payload.subscriber.subscriptions.monthly.unsubscribe_detected_at = new Date(now + 9000).toISOString();
      payload.subscriber.entitlements = {};
    }
    const sync = () => syncSubscription(db, ref, id, {
      apiKey: 'local', allowSandbox: false, nativeProducts, appStoreSandboxUids: new Set([uid]),
      fetcher: async () => Response.json(payload),
    });
    assert.equal(await sync(), false);
    const access = await getOrCreateAccountAccess(db, uid);
    assert.equal(access.checkoutOutcome, 'sandbox');
    assert.equal(access.webCheckoutUntil, undefined);
    assert.equal(access.premiumUntil, undefined);
    assert.equal(account.entitlements.subscriptionUsed, undefined);
    assert.equal(account.firstPurchaseAt, undefined);
    assert.equal(account.orbitWelcome, undefined);
    assert.equal(account.accessHistory, undefined);
    assert.equal(account.webCheckoutId, null);
    assert.equal(account.checkoutProduct, null);
    assert.equal(data.get('account_security/sample').accessRevision, 2);
    payload.request_date_ms++;
    await sync();
    assert.equal(data.get('account_security/sample').accessRevision, 2);
    const next = await reserve(now + offset + 2);
    assert.ok(next.checkoutId);
    assert.equal((await getOrCreateAccountAccess(db, uid)).checkoutOutcome, undefined);
    await closeCheckout(db, uid, first.checkoutId);
    payload.request_date_ms += 1000;
    await sync();
    assert.equal(account.webCheckoutId, next.checkoutId);
    assert.deepEqual(await reserve(now + offset + 2000), { pending: true });
  }
});

test('unrelated, late and ambiguous receipts leave double-charge protection in place', async () => {
  const purchase = new Date(now + 5000).toISOString();
  const receipt = { is_sandbox: true, purchase_date: purchase, original_purchase_date: purchase };
  for (const patch of [null, { store: 'app_store' }, { purchase_date: null }, { original_purchase_date: 'invalid' },
    { ownership_type: 'FAMILY_SHARED' }, { original_purchase_date: new Date(now - 1).toISOString() },
    { product_plan_identifier: 'other' }, { purchase_date: new Date(now + 20000).toISOString() }]) {
    const { db, ref, account } = records();
    const id = await prepareBilling(db, uid);
    const lock = await reserveCheckout(db, uid, id, now, 'play_store', 'monthly:standard');
    const payload = subscriber(now + 6000, { ...receipt, ...patch });
    payload.subscriber.entitlements = {};
    if (!patch) payload.subscriber.subscriptions = {};
    const options = { apiKey: 'local', allowSandbox: false, nativeProducts };
    await assert.rejects(syncSubscription(db, ref, id, { ...options, fetcher: async () => Response.error() }), /billing_unavailable/);
    assert.equal(await syncSubscription(db, ref, id, { ...options, fetcher: async () => Response.json(payload) }), false);
    assert.equal(account.webCheckoutId, lock.checkoutId);
    assert.equal(account.checkoutOutcome, null);
    assert.deepEqual(await reserveCheckout(db, uid, id, now + 7000, 'paddle', price), { pending: true });
  }
});

test('store cancellation keeps paid access until expiry while a verified refund or expiry ends checkout', async () => {
  const purchase = new Date(now + 1000).toISOString();
  for (const outcome of ['completed', 'expired', 'refunded', 'dev', 'apple']) {
    const { db, ref, account } = records();
    const id = await prepareBilling(db, uid);
    const apple = outcome === 'apple';
    const store = apple ? 'app_store' : 'play_store';
    await reserveCheckout(db, uid, id, now, store, apple ? 'monthly' : 'monthly:standard');
    const payload = subscriber(now + 5000, {
      store, is_sandbox: apple || outcome === 'dev', purchase_date: purchase, original_purchase_date: purchase,
      unsubscribe_detected_at: new Date(now + 2000).toISOString(),
      expires_date: new Date(outcome === 'expired' ? now + 3000 : expires).toISOString(),
      refunded_at: outcome === 'refunded' ? new Date(now + 4000).toISOString() : null,
    });
    if (outcome === 'expired') payload.subscriber.entitlements = {};
    const active = await syncSubscription(db, ref, id, {
      apiKey: 'local', allowSandbox: outcome === 'dev', nativeProducts, appStoreSandboxUids: new Set([uid]),
      fetcher: async () => Response.json(payload),
    });
    const expected = ['completed', 'dev', 'apple'].includes(outcome);
    assert.equal(active, expected);
    assert.equal(account.webCheckoutUntil, 0);
    assert.equal(account.entitlements.renewing, false);
    assert.equal(account.entitlements.subscriptionUntil, expected ? expires : 0);
    assert.equal((await getOrCreateAccountAccess(db, uid)).checkoutOutcome, expected ? undefined : outcome);
  }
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

test('a trial permits a single web checkout, keeps the original expiry and never overrides a grant', async () => {
  const { db, account, ref } = records();
  const billingId = await prepareBilling(db, uid);
  await startPremiumTrial(db, uid, now);
  const read = () => getOrCreateAccountAccess(db, uid);
  const reserve = store => reserveCheckout(db, uid, billingId, now + 1, store);
  for (const store of ['app_store', 'play_store', undefined]) assert.equal(await reserve(store), false);
  for (const grant of ['lifetime', now + day]) {
    account.entitlements.manualPremiumUntil = grant;
    assert.equal((await read()).webTrialUpgrade, undefined);
    assert.equal(await reserve('paddle'), false);
  }
  delete account.entitlements.manualPremiumUntil;
  const cancelled = await reserve('paddle');
  assert.ok(cancelled.checkoutId);
  assert.deepEqual(await reserve('paddle'), { pending: true });
  await closeCheckout(db, uid, cancelled.checkoutId);
  assert.equal((await read()).premiumUntil, now + 7 * day);
  assert.ok((await reserve('paddle')).checkoutId);
  await syncSubscription(db, ref, billingId, {
    allowSandbox: false, paddlePrices: [price], fetcher: async () => Response.json(paddle(now + 2)),
  });
  const access = await read();
  assert.equal(access.premiumUntil, expires);
  assert.equal(access.trialUntil, now + 7 * day);
  assert.equal(access.webTrialUpgrade, undefined);
  assert.equal(access.webCheckoutUntil, undefined);
  assert.equal(access.renewing, true);
  assert.equal(await reserve('paddle'), false);
  assert.equal(await startPremiumTrial(db, uid, expires + day), false);
});

test('Paddle payment updates use the verified subscription and a public portal ID alone cannot authenticate an expired account', async () => {
  const { db, ref, account } = records();
  const billingId = await prepareBilling(db, uid);
  const portalId = 'cpl_01hv8y5ehszzq0yv20ttx3166y';
  const publicUrl = 'https://customer-portal.paddle.com/' + portalId;
  const sub = 'sub_01hv8y5ehszzq0yv20ttx3166y';
  let data = paddle(now, { management_url: publicUrl + '?action=cancel_subscription&subscription_id=' + sub + '&token=private' });
  const options = { allowSandbox: false, paddlePrices: [price], fetcher: async () => Response.json(data) };
  const portal = action => getWebPortal(billingId, options, action, account.paddlePortalId);
  await syncSubscription(db, ref, billingId, options);
  assert.equal(account.paddlePortalId, portalId);
  assert.equal(JSON.stringify(account).includes('private'), false);
  assert.equal(await portal('updatePaymentWeb'), publicUrl + '?action=update_subscription_payment_method&subscription_id=' + sub + '&token=private');
  assert.equal(await portal('methodsWeb'), publicUrl + '?action=overview&token=private');
  data = paddle(now + 1, { refunded_at: 'today' });
  await syncSubscription(db, ref, billingId, options);
  assert.equal(await portal('methodsWeb'), null);
  assert.equal(await portal('updatePaymentWeb'), null);
  assert.equal(await portal('manageWeb'), null);
  assert.equal(await getWebPortal(billingId, options, 'methodsWeb', '../bad'), null);
  const access = await getOrCreateAccountAccess(db, uid);
  assert.equal(access.webBillingHistory, true);
  assert.equal(access.paddlePortalId, undefined);
  assert.equal(access.subscriptionStore, undefined);
});

test('live Orbit opens a fresh Paddle session for each action using only the verified transaction', async () => {
  const portal = 'https://customer-portal.paddle.com/cpl_01hv8y5ehszzq0yv20ttx3166y';
  const sub = 'sub_01hv8y5ehszzq0yv20ttx3166y';
  const customer = 'ctm_01hv8y5ehszzq0yv20ttx3166y';
  const txn = 'txn_01hv8y5ehszzq0yv20ttx3166y';
  const receipt = { management_url: portal + '?subscription_id=' + sub, store_transaction_id: txn };
  const transaction = { id: txn, customer_id: customer, subscription_id: sub, status: 'completed',
    custom_data: { rc_user_id: 'buyer' }, items: [{ price: { id: price } }] };
  let sessions = 0;
  let changeSession = () => {};
  const link = action => portal + '?action=' + action + (action === 'overview' ? '' : '&subscription_id=' + sub) + '&token=session' + sessions;
  const fetcher = async (url, options) => {
    assert.equal(options.redirect, 'error');
    if (url === 'https://api.revenuecat.com/v1/subscribers/buyer') {
      assert.equal(options.headers.Authorization, 'Bearer rc');
      return Response.json(paddle(now, receipt));
    }
    assert.equal(options.headers.Authorization, 'Bearer paddle');
    if (url === 'https://api.paddle.com/transactions/' + txn) {
      assert.equal(options.method, 'GET');
      return Response.json({ data: transaction });
    }
    assert.equal(url, 'https://api.paddle.com/customers/' + customer + '/portal-sessions');
    assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), sessions === 1 ? {} : { subscription_ids: [sub] });
    sessions++;
    const session = { customer_id: customer, urls: {
      general: { overview: link('overview') },
      subscriptions: [{ id: sub, view_subscription: link('view_subscription'), cancel_subscription: link('cancel_subscription'),
        update_subscription_payment_method: link('update_subscription_payment_method') }],
    } };
    changeSession(session);
    return Response.json({ data: session });
  };
  const options = { apiKey: 'rc', allowSandbox: false, paddlePrices: [price], fetcher };
  const open = action => getWebPortal('buyer', options, action);
  assert.equal(await open('manageWeb'), null);
  options.portalKey = 'paddle';
  for (const [action, page] of [['manageWeb', 'view_subscription'], ['methodsWeb', 'overview'],
    ['updatePaymentWeb', 'update_subscription_payment_method'], ['manageWeb', 'view_subscription']]) {
    assert.equal(await open(action), link(page));
  }
  assert.equal(sessions, 4);
  assert.equal(await open('cancelWeb'), null);
  assert.equal(await getWebPortal('buyer', { ...options, expectedTransaction: 'txn_' + 'z'.repeat(26) }, 'cancelWeb'), null);
  assert.equal(await getWebPortal('buyer', { ...options, expectedTransaction: txn }, 'cancelWeb'), link('cancel_subscription'));
  assert.equal(sessions, 5);
  for (const patch of [{ subscription_id: 'sub_' + 'b'.repeat(26) }, { customer_id: '../other' },
    { custom_data: { rc_user_id: 'someone-else' } }, { custom_data: null },
    { items: [{ price: { id: oldPrice } }] }, { id: 'other' }, { status: 'draft' }]) {
    const saved = { ...transaction };
    Object.assign(transaction, patch);
    assert.equal(await open('manageWeb'), null);
    Object.assign(transaction, saved);
  }
  assert.equal(sessions, 5);
  for (const invalid of [
    session => { session.customer_id = 'other'; },
    session => { session.urls.subscriptions[0].id = 'other'; },
    session => { session.urls.subscriptions[0].view_subscription = portal; },
    session => { session.urls.subscriptions[0].view_subscription = link('view_subscription').replace('paddle.com', 'paddle.com.example.org'); },
    session => { session.urls.subscriptions[0].view_subscription = link('cancel_subscription'); },
    session => { session.urls.subscriptions[0].view_subscription = link('view_subscription').replace(sub, 'other'); },
  ]) {
    changeSession = invalid;
    assert.equal(await open('manageWeb'), null);
  }
  receipt.refunded_at = 'today';
  assert.equal(await open('manageWeb'), null);
  assert.equal(sessions, 11);
});

test('expired and refunded buyers get fresh overview sessions only for their verified Orbit payment', async () => {
  const portalId = 'cpl_' + 'p'.repeat(26);
  const portal = 'https://customer-portal.paddle.com/' + portalId;
  const id = 'txn_' + 'a'.repeat(26);
  const customer = 'ctm_' + 'b'.repeat(26);
  const receipt = { expires_date: new Date(now - 1000).toISOString(), store_transaction_id: id };
  const transaction = { id, customer_id: customer, subscription_id: 'sub_' + 'c'.repeat(26), status: 'completed',
    custom_data: { rc_user_id: 'buyer' }, items: [{ price: { id: price } }] };
  let sessions = 0;
  let destination = portal;
  const options = { allowSandbox: false, portalKey: 'secret', paddlePrices: [price], fetcher: async (url, init) => {
    if (url === 'https://api.revenuecat.com/v1/subscribers/buyer') {
      const result = paddle(now, receipt);
      result.subscriber.entitlements = {};
      return Response.json(result);
    }
    assert.equal(init.headers.Authorization, 'Bearer secret');
    if (url === 'https://api.paddle.com/transactions/' + id) return Response.json({ data: transaction });
    assert.equal(url, 'https://api.paddle.com/customers/' + customer + '/portal-sessions');
    assert.equal(init.method, 'POST');
    assert.deepEqual(JSON.parse(init.body), {});
    sessions++;
    return Response.json({ data: { customer_id: customer, urls: {
      general: { overview: destination + '?action=overview&token=session' + sessions },
    } } });
  } };
  const open = (action = 'methodsWeb') => getWebPortal('buyer', options, action, portalId);
  assert.equal(await open(), portal + '?action=overview&token=session1');
  receipt.refunded_at = new Date(now).toISOString();
  assert.equal(await open(), portal + '?action=overview&token=session2');
  for (const action of ['manageWeb', 'updatePaymentWeb', 'cancelWeb']) assert.equal(await open(action), null);
  transaction.custom_data.rc_user_id = 'another';
  assert.equal(await open(), null);
  transaction.custom_data.rc_user_id = 'buyer';
  receipt.ownership_type = 'FAMILY_SHARED';
  assert.equal(await open(), null);
  delete receipt.ownership_type;
  assert.equal(sessions, 2);
  destination = portal.replace(portalId, 'cpl_' + 'x'.repeat(26));
  assert.equal(await open(), null);
  destination = portal.replace('paddle.com', 'paddle.com.example.org');
  assert.equal(await open(), null);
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
  for (const url of [sandbox, 'javascript:alert(1)', 'blob:https://customer-portal.paddle.com/abc', 'https://customer-portal.paddle.com.example.org/', 'https://user@customer-portal.paddle.com/', 'http://customer-portal.paddle.com/']) {
    assert.equal(await portal(paddle(now, { management_url: url })), null);
  }
});

test('production Apple sales need a public iOS key and an independent switch, without interrupting verification', () => {
  const env = { PLANIT_APP_STORE_PRODUCT_IDS: 'monthly', PLANIT_APP_STORE_BILLING_ENABLED: 'true',
    PLANIT_APP_STORE_SANDBOX_UIDS: uid, PLANIT_WEB_BILLING_ENABLED: 'true', PLANIT_PADDLE_PRICE_IDS: price };
  for (const key of [undefined, 'sk_privatekey', 'goog_androidkey', 'appl_']) {
    const config = billingConfiguration({ ...env, PLANIT_REVENUECAT_IOS_PUBLIC_KEY: key }, false);
    assert.deepEqual(config.access, { webBillingAvailable: true, webPriceId: price });
    assert.deepEqual(config.nativeProducts.app_store, ['monthly']);
    assert.equal(config.iosPublicKey, undefined);
    assert.equal(config.appStoreSandboxUids.size, 0);
  }
  env.PLANIT_REVENUECAT_IOS_PUBLIC_KEY = 'appl_publictestkey';
  const ready = billingConfiguration(env, false);
  assert.equal(ready.iosPublicKey, env.PLANIT_REVENUECAT_IOS_PUBLIC_KEY);
  assert.deepEqual(ready.access.storeProducts, { app_store: 'monthly' });
  assert.equal(ready.access.webPriceId, price);
  delete env.PLANIT_APP_STORE_BILLING_ENABLED;
  env.PLANIT_BILLING_ENABLED = 'true';
  assert.deepEqual(billingConfiguration(env, false).access.storeProducts, { app_store: null });
});

test('only server-listed reviewers can use verified Apple sandbox receipts on production', async () => {
  const { db, ref, account } = records();
  const billingId = await prepareBilling(db, uid);
  const sync = (updated, testers, patch = {}) => {
    const config = billingConfiguration({ PLANIT_APP_STORE_PRODUCT_IDS: 'monthly',
      PLANIT_REVENUECAT_IOS_PUBLIC_KEY: 'appl_publictestkey', PLANIT_APP_STORE_SANDBOX_UIDS: testers,
      PLANIT_PLAY_STORE_PRODUCT_IDS: 'monthly:standard' }, false);
    const data = subscriber(updated, { store: 'app_store', is_sandbox: true, ...patch });
    return syncSubscription(db, ref, billingId, { ...config, apiKey: 'local', allowSandbox: false,
      fetcher: async () => Response.json(data) });
  };
  assert.equal(await sync(now, undefined), false);
  assert.equal(await sync(now + 1, uid + '2'), false);
  assert.equal(await sync(now + 2, uid, { store: 'play_store' }), false);
  assert.equal(await sync(now + 3, uid, { refunded_at: 'today' }), false);
  assert.equal(await sync(now + 4, 'other, ' + uid), true);
  assert.equal(account.entitlements.subscriptionUntil, expires);
  assert.equal(await sync(now + 5, ''), false);
  assert.equal(account.entitlements.subscriptionUntil, 0);
  assert.equal(await sync(now + 6, '', { is_sandbox: false }), true);
});

test('native products are scoped to the configured store, renewal plan and receipt environment', () => {
  const env = { PLANIT_BILLING_ENABLED: 'true', PLANIT_APP_STORE_PRODUCT_IDS: 'monthly,legacy',
    PLANIT_REVENUECAT_IOS_PUBLIC_KEY: 'appl_publictestkey',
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

test('only a verified refunded Live receipt signals the private cancellation worker', async () => {
  const { db, ref } = records();
  const billingId = await prepareBilling(db, uid);
  const id = 'txn_' + 'a'.repeat(26);
  const calls = [];
  const receipt = { store_transaction_id: id };
  const options = { allowSandbox: false, paddlePrices: [price], onRefund: (...args) => calls.push(args),
    fetcher: async () => Response.json(paddle(now, receipt)) };
  await syncSubscription(db, ref, billingId, options);
  assert.equal(calls.length, 0);
  receipt.refunded_at = new Date(now).toISOString();
  await syncSubscription(db, ref, billingId, options);
  assert.deepEqual(calls, [[db, billingId, id]]);
  receipt.is_sandbox = true;
  await syncSubscription(db, ref, billingId, options);
  assert.equal(calls.length, 1);
});
