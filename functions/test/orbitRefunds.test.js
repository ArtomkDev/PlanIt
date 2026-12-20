import assert from 'node:assert/strict';
import test from 'node:test';
import {
  declineOrbitRequest, finishOrbitCancellation, needsCancellationCheck, orbitRefund, pendingOrbitRequests,
  reconcileOrbitRequests, signalOrbitRefund, withinRefundWindow,
} from '../src/orbitRefunds.js';

const price = 'pri_' + 'b'.repeat(26);
const id = 'txn_' + 'a'.repeat(26);
const now = Date.now();
const preview = { action: 'refundPreview' };
const submit = { action: 'requestRefund', id, reason: 'technical', renewal: 'off' };

function setup() {
  const profile = { billingId: 'private', paddlePortalId: 'portal' };
  const receipt = { store: 'paddle', is_sandbox: false, store_transaction_id: id,
    purchase_date: new Date(now).toISOString(), expires_date: new Date(now - 1).toISOString() };
  const transaction = { id, status: 'completed', subscription_id: 'sub_' + 'c'.repeat(26), customer_id: 'ctm_' + 'd'.repeat(26),
    items: [{ price: { id: price } }], custom_data: { rc_user_id: 'private' }, currency_code: 'USD',
    details: { totals: { grand_total: '199' } }, payments: [{ status: 'captured', captured_at: new Date(now).toISOString() }] };
  const entitlements = {};
  const options = { apiKey: 'rc', paddlePrices: [price], allowSandbox: false, portalKey: 'paddle', fetcher: async (url, init) => {
    assert.equal(init.body, undefined);
    if (url === 'https://api.revenuecat.com/v1/subscribers/private') {
      return Response.json({ request_date_ms: now, subscriber: { entitlements, subscriptions: { [price]: receipt } } });
    }
    assert.equal(url, 'https://api.paddle.com/transactions/' + transaction.id);
    assert.equal(init.headers.Authorization, 'Bearer paddle');
    assert.equal(init.method, 'GET');
    return Response.json({ data: transaction });
  } };
  const data = new Map([['_internalAccounts/user', profile]]);
  const doc = path => ({ path, id: path.split('/')[1], get: async () => ({
    exists: data.has(path), data: () => data.get(path), ref: doc(path), id: doc(path).id,
  }), update: async fields => Object.assign(data.get(path), fields) });
  let serial = Promise.resolve();
  const db = {
    doc, runTransaction: fn => {
      const run = serial.then(() => fn({
        get: ref => ref.get(), update: (ref, fields) => ref.update(fields),
        delete: ref => data.delete(ref.path),
        create: (ref, fields) => { assert.equal(data.has(ref.path), false); data.set(ref.path, fields); },
      }));
      serial = run.catch(() => {});
      return run;
    },
    collection(name) {
      let paths = [...data.keys()].filter(path => path.startsWith(name + '/'));
      return {
        where(field, operator, value) {
          paths = paths.filter(path => {
            const actual = data.get(path)[field];
            return operator === '==' ? actual === value : operator === '>' ? actual > value : actual <= value;
          });
          return this;
        },
        limit(n) { paths = paths.slice(0, n); return this; },
        get: async () => ({ docs: await Promise.all(paths.map(path => doc(path).get())) }),
      };
    },
  };
  return { db, data, options, entitlements, receipt, transaction, request: body => orbitRefund(db, 'user', body, options, now) };
}

test('expired web receipt without an entitlement allows exactly one request and no disclosure of billing identity', async () => {
  const { db, request, transaction, receipt } = setup();
  assert.deepEqual(await request(preview), { payment: { id, amount: 199, currency: 'USD', paidAt: now, renewal: 'off', renewalAt: null, status: null }, history: [] });
  const results = await Promise.all([request(submit), request({ ...submit, reason: 'other' })]);
  assert.equal(results[0].payment.status, 'review');
  assert.deepEqual(results[1], results[0]);
  const pending = await pendingOrbitRequests(db);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].reason, 'technical');
  assert.equal((await request(preview)).payment.status, 'review');
  transaction.id = receipt.store_transaction_id = 'txn_' + 'f'.repeat(26);
  assert.equal(await request(submit), null);
  assert.equal((await request(preview)).history[0].status, 'review');
  await declineOrbitRequest(db, id);
  assert.equal((await request(preview)).history[0].status, 'declined');
  await assert.rejects(declineOrbitRequest(db, id), /review_unavailable/);
});

test('rejects fake, free, sandbox, shared, foreign or deleted account payments', async () => {
  for (const change of [
    s => { s.options.allowSandbox = true; }, s => { s.receipt.is_sandbox = true; },
    s => { s.receipt.ownership_type = 'FAMILY_SHARED'; }, s => { s.transaction.status = 'pending'; },
    s => { s.transaction.custom_data.rc_user_id = 'other'; }, s => { s.transaction.customer_id = 'invalid'; },
    s => { s.transaction.details.totals.grand_total = '0'; }, s => { s.transaction.payments = []; },
    s => { s.transaction.items[0].price.id = 'different'; }, s => { s.data.set('deleted_accounts/user', {}); },
  ]) {
    const s = setup();
    change(s);
    assert.equal(await s.request(submit), null);
    assert.deepEqual(await pendingOrbitRequests(s.db), []);
  }
});

test('existing Paddle adjustments block duplicate requests, including refunds made outside PlanIt', async () => {
  for (const [action, status, type, expected] of [
    ['refund', 'approved', 'full', 'approved'], ['refund', 'approved', 'partial', 'partial'],
    ['refund', 'rejected', 'full', 'rejected'], ['refund', 'pending_approval', 'full', 'paddle'],
    ['chargeback', 'approved', 'full', 'disputed'],
  ]) {
    const s = setup();
    s.transaction.adjustments = [{ action, status, type }];
    assert.equal((await s.request(preview)).payment.status, expected);
    assert.equal((await s.request(submit)).payment.status, expected);
    assert.deepEqual(await pendingOrbitRequests(s.db), []);
  }
});

test('review worker leases each request once, retries notification failures and tracks Paddle decisions', async t => {
  const { db, transaction, options, request } = setup();
  t.mock.method(console, 'warn', () => {});
  const interval = 1800000;
  await request(submit);
  const alerts = [];
  const run = index => reconcileOrbitRequests(db, options, async entry => {
    alerts.push(entry);
    if (index === 0) throw new Error('mail offline');
  }, now + index * interval);
  await run(0);
  await Promise.all([run(1), run(1)]);
  await run(2);
  assert.equal(alerts.length, 2);
  assert.equal(alerts[1].id, id);
  transaction.adjustments = [{ action: 'refund', status: 'pending_approval', type: 'full' }];
  await run(3);
  assert.deepEqual(await pendingOrbitRequests(db), []);
  await assert.rejects(declineOrbitRequest(db, id), /review_unavailable/);
  transaction.adjustments[0].status = 'approved';
  await run(4);
  assert.equal((await request(preview)).payment.status, 'approved');
  assert.equal(alerts.length, 2);
});

function activeSubscription() {
  const s = setup();
  s.receipt.expires_date = new Date(now + 86400000 * 5).toISOString();
  s.entitlements.premium = { product_identifier: price, expires_date: s.receipt.expires_date };
  return s;
}

test('combined flow waits for verified cancellation and preserves the original payment', async () => {
  const s = activeSubscription();
  const stop = { ...submit, renewal: 'stop' };
  assert.equal((await s.request(preview)).payment.renewal, 'on');
  assert.equal(await s.request(submit), null);
  assert.equal((await s.request(stop)).payment.status, 'waiting');
  assert.equal((await s.request(preview)).payment.status, 'waiting');
  const alerts = [];
  const run = at => reconcileOrbitRequests(s.db, s.options, async entry => alerts.push(entry), at);
  await run(now);
  assert.deepEqual(await pendingOrbitRequests(s.db), []);
  assert.equal(alerts.length, 0);
  s.receipt.unsubscribe_detected_at = new Date(now).toISOString();
  await run(now + 1800000);
  assert.equal((await s.request(preview)).payment.renewal, 'off');
  assert.equal((await s.request(preview)).payment.status, 'review');
  await run(now + 3600000);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].id, id);
});

test('explicit keep is independent of cancellation and returning from Paddle checks the receipt', async () => {
  const s = activeSubscription();
  assert.equal((await s.request({ ...submit, renewal: 'keep' })).payment.status, 'review');
  assert.equal((await s.request(preview)).payment.renewal, 'on');
  const cancelled = activeSubscription();
  await cancelled.request({ ...submit, renewal: 'stop' });
  cancelled.receipt.unsubscribe_detected_at = new Date(now).toISOString();
  assert.equal((await cancelled.request(preview)).payment.status, 'review');
  assert.equal((await pendingOrbitRequests(cancelled.db)).length, 1);
});

test('abandoned cancellation drafts never enter the review queue', async () => {
  const s = activeSubscription();
  await s.request({ ...submit, renewal: 'stop' });
  await reconcileOrbitRequests(s.db, s.options, () => assert.fail(), now + 86400001);
  assert.equal((await s.request(preview)).payment.status, null);
  assert.deepEqual(await pendingOrbitRequests(s.db), []);
});

test('refund window uses full elapsed time, including the exact deadline across time zones and daylight saving', () => {
  const start = Date.parse('2026-03-25T23:59:59.762544+02:00');
  const hour = 3600000;
  const deadline = start + 360 * hour;
  assert.ok(withinRefundWindow(start, start + (13 * 24 + 9) * hour));
  assert.ok(withinRefundWindow(start, start + (14 * 24 + 23) * hour));
  assert.ok(withinRefundWindow(start, deadline - 1));
  assert.ok(withinRefundWindow(start, Date.parse('2026-04-10T00:59:59.762+03:00')));
  assert.ok(withinRefundWindow(start, deadline));
  assert.equal(withinRefundWindow(start, deadline + 1), false);
  assert.equal(withinRefundWindow(start, start - 1), false);
  assert.equal(withinRefundWindow(NaN, deadline), false);
});

function autoCase() {
  const s = setup();
  s.transaction.origin = 'api';
  s.transaction.items[0].quantity = 1;
  s.transaction.payments[0].amount = '199';
  const reads = s.options.fetcher;
  const writes = [];
  let response = () => Response.json({ data: {
    id: 'adj_' + 'a'.repeat(26), transaction_id: id, type: 'full', action: 'refund', status: 'pending_approval',
  } });
  Object.assign(s.options, { automaticRefunds: true, refundKey: 'adjustments-only', fetcher: async (url, init) => {
    if (url === 'https://api.paddle.com/adjustments?transaction_id=' + id) {
      assert.equal(init.method, 'GET');
      assert.equal(init.headers.Authorization, 'Bearer adjustments-only');
      return Response.json({ data: s.adjustments ?? [] });
    }
    if (url !== 'https://api.paddle.com/adjustments') {
      assert.notEqual(init.headers.Authorization, 'Bearer adjustments-only');
      return reads(url, init);
    }
    writes.push({ url, init });
    return response();
  } });
  const processAt = (at, notify) => reconcileOrbitRequests(s.db, s.options, notify, at);
  const requestAt = at => orbitRefund(s.db, 'user', submit, s.options, at);
  return { ...s, setAdjustments: entries => { s.adjustments = entries; }, writes, processAt, requestAt, respond: fn => { response = fn; } };
}

test('original request time controls a delayed full refund and simultaneous workers cannot repeat it', async () => {
  const s = autoCase();
  const deadline = now + 15 * 86400000;
  const result = await s.requestAt(deadline);
  assert.equal(result.payment.automaticUntil, deadline);
  assert.equal(result.payment.status, 'queued');
  await assert.rejects(declineOrbitRequest(s.db, id), /review_unavailable/);
  await Promise.all([s.processAt(deadline + 3600000), s.processAt(deadline + 3600000)]);
  assert.equal(s.writes.length, 1);
  const { init } = s.writes[0];
  assert.equal(init.method, 'POST');
  assert.equal(init.headers.Authorization, 'Bearer adjustments-only');
  assert.equal(init.redirect, 'error');
  assert.deepEqual(JSON.parse(init.body), { action: 'refund', type: 'full', transaction_id: id,
    reason: 'PlanIt Orbit customer refund request' });
  assert.equal((await s.request(preview)).payment.status, 'paddle');
  await s.processAt(deadline + 7200000);
  assert.equal(s.writes.length, 1);
});

test('an expired window, missing capture time or unusual transaction goes to review without rejection', async () => {
  for (const change of [
    s => { s.transaction.origin = 'subscription_update'; },
    s => { s.transaction.billed_at = new Date(now).toISOString(); delete s.transaction.payments[0].captured_at; },
    s => { s.transaction.items[0].quantity = 2; },
    s => { s.transaction.adjustments = [{ action: 'credit' }]; },
    s => { s.transaction.payments[0].amount = '99'; },
    s => { s.options.automaticRefunds = false; },
  ]) {
    const s = autoCase();
    change(s);
    assert.equal((await s.requestAt(now + 1)).payment.status, 'review');
    await s.processAt(now + 1000);
    assert.equal(s.writes.length, 0);
  }
  const late = autoCase();
  assert.equal((await late.requestAt(now + 15 * 86400000 + 1)).payment.status, 'review');
  assert.equal((await pendingOrbitRequests(late.db)).length, 1);
});

test('unknown result of a Paddle write is reconciled by reading and never replayed', async t => {
  t.mock.method(console, 'warn', () => {});
  for (const accepted of [true, false]) {
    const s = autoCase();
    const notices = [];
    s.respond(() => { throw new Error('timeout'); });
    await s.requestAt(now);
    await s.processAt(now);
    assert.equal((await s.request(preview)).payment.status, 'verifying');
    if (accepted) s.transaction.adjustments = [{ type: 'full', action: 'refund', status: 'approved' }];
    await s.processAt(now + 1800000, async entry => notices.push(entry));
    assert.equal((await s.request(preview)).payment.status, accepted ? 'approved' : 'review');
    assert.equal(notices.length, accepted ? 0 : 1);
    await s.processAt(now + 3600000);
    assert.equal(s.writes.length, 1);
  }
});

test('external changes and lack of a write key prevent an automatic adjustment', async () => {
  for (const change of [
    s => { s.transaction.adjustments = [{ type: 'full', action: 'refund', status: 'pending_approval' }]; },
    s => { s.transaction.details.totals.grand_total = '200'; },
    s => { s.options.refundKey = undefined; },
    s => { s.transaction.currency_code = 'EUR'; },
    s => { s.transaction.payments[0].captured_at = new Date(now - 1000).toISOString(); },
  ]) {
    const s = autoCase();
    await s.requestAt(now);
    change(s);
    await s.processAt(now);
    assert.equal(s.writes.length, 0);
  }
});

test('a monthly renewal is eligible, but enabling automation never replays existing reviews', async () => {
  const renewal = autoCase();
  renewal.transaction.origin = 'subscription_recurring';
  assert.equal((await renewal.requestAt(now + 13 * 86400000 + 9 * 3600000)).payment.status, 'queued');
  await renewal.processAt(now + 16 * 86400000);
  assert.equal(renewal.writes.length, 1);

  const legacy = autoCase();
  legacy.options.automaticRefunds = false;
  await legacy.requestAt(now);
  legacy.options.automaticRefunds = true;
  await legacy.processAt(now + 1);
  assert.equal(legacy.writes.length, 0);
  assert.equal((await legacy.request(preview)).payment.status, 'review');
});

test('an adjustment visible only to the worker prevents a duplicate refund', async () => {
  const s = autoCase();
  await s.requestAt(now);
  s.setAdjustments([{ transaction_id: id, action: 'refund', type: 'full', status: 'approved' }]);
  await s.processAt(now);
  assert.equal(s.writes.length, 0);
  assert.equal(s.data.get('_internalOrbitRefunds/' + id).status, 'approved');
});

test('a cancellation confirmed after the deadline preserves the initial draft timestamp', async () => {
  const s = autoCase();
  const deadline = now + 15 * 86400000;
  s.receipt.expires_date = new Date(now + 30 * 86400000).toISOString();
  s.entitlements.premium = { product_identifier: price, expires_date: s.receipt.expires_date };
  const result = await orbitRefund(s.db, 'user', { ...submit, renewal: 'stop' }, s.options, deadline);
  assert.equal(result.payment.status, 'waiting');
  s.receipt.unsubscribe_detected_at = new Date(deadline + 1000).toISOString();
  await s.processAt(deadline + 2000);
  await s.processAt(deadline + 3000);
  assert.equal(s.writes.length, 1);
});

test('portal preview reads the recorded decision without adjustment permission, even after a refund', async () => {
  const s = autoCase();
  const portal = { ...s.options, refundKey: undefined };
  await orbitRefund(s.db, 'user', submit, portal, now);
  await s.processAt(now);
  const state = async () => (await orbitRefund(s.db, 'user', preview, portal, now)).payment.status;
  assert.equal(await state(), 'paddle');
  s.setAdjustments([{ transaction_id: id, action: 'refund', type: 'full', status: 'approved' }]);
  await s.processAt(now + 1800000);
  assert.equal(await state(), 'approved');
  assert.equal(s.writes.length, 1);
});

test('an unavailable or mismatched adjustment list blocks a financial write', async t => {
  t.mock.method(console, 'warn', () => {});
  for (const entries of [{}, [{ transaction_id: 'txn_' + 'c'.repeat(26) }]]) {
    const s = autoCase();
    await s.requestAt(now);
    s.setAdjustments(entries);
    await s.processAt(now);
    assert.equal(s.writes.length, 0);
    assert.equal(s.data.get('_internalOrbitRefunds/' + id).status, 'queued');
  }
});

async function cancellationCase(renewal = 'off') {
  const s = autoCase();
  await s.request({ ...submit, renewal });
  const record = s.data.get('_internalOrbitRefunds/' + id);
  record.status = 'paddle';
  const transaction = s.transaction;
  const term = { starts_at: new Date(now).toISOString(), ends_at: new Date(now + 30 * 86400000).toISOString() };
  transaction.billing_period = term;
  const subscription = { id: transaction.subscription_id, customer_id: transaction.customer_id,
    custom_data: { rc_user_id: 'private' }, items: structuredClone(transaction.items),
    status: 'active', next_billed_at: null, current_billing_period: { ...term },
    scheduled_change: { action: 'cancel', effective_at: term.ends_at } };
  const adjustment = { id: 'adj_' + 'a'.repeat(26), transaction_id: id,
    subscription_id: transaction.subscription_id, customer_id: transaction.customer_id,
    action: 'refund', type: 'full', status: 'approved', currency_code: 'USD', totals: { total: '199' } };
  s.setAdjustments([adjustment]);
  const requests = [];
  const path = 'https://api.paddle.com/subscriptions/' + transaction.subscription_id;
  const read = s.options.fetcher;
  s.options.cancelKey = 'subscription-only';
  s.options.fetcher = async (url, init) => {
    if (!url.startsWith(path)) {
      assert.notEqual(init.headers.Authorization, 'Bearer subscription-only');
      return read(url, init);
    }
    assert.equal(init.headers.Authorization, 'Bearer subscription-only');
    assert.equal(init.redirect, 'error');
    if (url === path) assert.equal(init.method, 'GET');
    else {
      requests.push(url);
      assert.equal(init.method, 'POST');
      assert.equal(url, path + '/cancel');
      assert.deepEqual(JSON.parse(init.body), { effective_from: 'immediately' });
      subscription.status = 'canceled';
    }
    return Response.json({ data: subscription });
  };
  const run = (at = now) => finishOrbitCancellation(s.db, id, s.options, at);
  return { ...s, requests, subscription, adjustment, record, run };
}

test('a verified refund wakes cancellation once, keeps history and works with earlier or combined cancellation', async () => {
  for (const renewal of ['off', 'stop']) {
    const s = await cancellationCase(renewal);
    const before = { ...s.record };
    await signalOrbitRefund(s.db, 'another', id);
    assert.deepEqual(s.record, before);
    await signalOrbitRefund(s.db, 'private', id);
    assert.ok(needsCancellationCheck(before, s.record));
    assert.ok(needsCancellationCheck(before, { ...before, status: 'approved' }));
    const signaled = { ...s.record };
    await signalOrbitRefund(s.db, 'private', id);
    assert.ok(!needsCancellationCheck(signaled, s.record));
    assert.equal(await s.run(), 'canceled');
    assert.equal(s.record.status, 'approved');
    assert.equal(s.record.requestedAt, before.requestedAt);
    assert.equal(s.record.amount, before.amount);
    assert.equal(s.record.cancellationResult, 'canceled');
    assert.ok(!needsCancellationCheck(signaled, s.record));
    await s.run(now + 60001);
    assert.equal(s.requests.length, 1);
    assert.equal(s.writes.length, 0);
  }
});

test('partial, pending, mismatched, disputed or unconfirmed purchases never cancel a subscription', async () => {
  for (const change of [
    s => { s.record.renewal = 'keep'; }, s => { s.record.status = 'waiting'; },
    s => { s.adjustment.type = 'partial'; }, s => { s.adjustment.status = 'pending_approval'; },
    s => { s.adjustment.status = 'rejected'; }, s => { s.adjustment.totals.total = '99'; },
    s => { s.adjustment.currency_code = 'EUR'; }, s => { s.adjustment.subscription_id = 'another'; },
    s => { s.record.adjustmentId = 'other'; }, s => { s.adjustment.customer_id = 'other'; },
    s => { s.setAdjustments([s.adjustment, { transaction_id: id, action: 'chargeback' }]); },
    s => { s.transaction.custom_data.rc_user_id = 'another'; }, s => { s.record.amount = 99; },
    s => { s.options.allowSandbox = true; }, s => { s.options.cancelKey = null; },
  ]) {
    const s = await cancellationCase();
    change(s);
    await s.run();
    assert.equal(s.requests.length, 0);
    assert.equal(s.record.cancellationResult, undefined);
  }
});

test('changing term, product or renewal choice and already canceled subscriptions prevent another cancellation', async () => {
  for (const change of [
    s => { s.subscription.scheduled_change = null; }, s => { s.subscription.scheduled_change.action = 'pause'; },
    s => { s.subscription.next_billed_at = '2027-01-01'; }, s => { s.subscription.status = 'canceled'; },
    s => { s.subscription.current_billing_period.starts_at = new Date(now + 1).toISOString(); },
    s => { s.subscription.current_billing_period.ends_at = new Date(now + 86400000).toISOString(); },
    s => { s.subscription.items[0].price.id = 'other'; }, s => { s.transaction.billing_period = null; },
  ]) {
    const s = await cancellationCase();
    change(s);
    await s.run();
    assert.equal(s.requests.length, 0);
  }
  const expired = await cancellationCase();
  await expired.run(now + 30 * 86400000);
  assert.equal(expired.requests.length, 0);
  const foreign = await cancellationCase();
  foreign.subscription.customer_id = 'someone-else';
  await assert.rejects(foreign.run(), /subscription_mismatch/);
  assert.equal(foreign.requests.length, 0);
});

test('concurrent deliveries and lost confirmation never repeat a successful cancellation', async () => {
  const s = await cancellationCase();
  const fetcher = s.options.fetcher;
  s.options.fetcher = async (url, init) => {
    const result = await fetcher(url, init);
    if (url.endsWith('/cancel')) throw new Error('timeout');
    return result;
  };
  await assert.rejects(s.run(), /timeout/);
  await assert.rejects(s.run(), /cancellation_in_progress/);
  assert.equal(await s.run(now + 60001), 'canceled');
  assert.equal(s.requests.length, 1);
});
