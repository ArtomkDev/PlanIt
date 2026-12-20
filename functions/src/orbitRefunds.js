import { accountRef } from './accountAccess.js';
import { cancelRefundedTerm, latestOrbitTransaction, readOrbitTransaction, submitOrbitRefund, transactionPattern } from './premium.js';

const collection = '_internalOrbitRefunds';
const day = 86_400_000;
const draftLifetime = day;
const refundWindow = 15 * day;
const reasons = {
  accidental: 'Випадкова покупка',
  technical: 'Технічні проблеми',
  expectations: 'Не відповідає очікуванням',
  other: 'Інша причина',
};

export function validRefundRequest(body) {
  const keys = Object.keys(body).length;
  if (body.action === 'refundPreview') return keys === 1;
  return body.action === 'requestRefund' && keys === 4 && ['stop', 'keep', 'off'].includes(body.renewal)
    && typeof body.id === 'string'
    && transactionPattern.test(body.id) && typeof body.reason === 'string' && Object.hasOwn(reasons, body.reason);
}

function adjustmentStatus(transaction) {
  const adjustments = transaction.adjustments ?? [];
  if (adjustments.some(item => ['chargeback', 'chargeback_warning', 'chargeback_reverse'].includes(item.action))) return 'disputed';
  const refunds = adjustments.filter(item => item.action === 'refund');
  if (!refunds.length) return null;
  if (refunds.some(item => item.status === 'pending_approval')) return 'paddle';
  const approved = refunds.filter(item => item.status === 'approved');
  if (approved.length) return approved.some(item => item.type === 'full') ? 'approved' : 'partial';
  return refunds.every(item => item.status === 'rejected') ? 'rejected' : 'paddle';
}

// Use the provider's capture instant and the first server receipt time. Never round elapsed days.
export function withinRefundWindow(paidAt, requestedAt) {
  return Number.isSafeInteger(paidAt) && paidAt > 0 && Number.isSafeInteger(requestedAt)
    && requestedAt >= paidAt && requestedAt - paidAt <= refundWindow;
}

function paymentDetails({ transaction, renewal, renewalAt }) {
  const amount = Number(transaction.details?.totals?.grand_total);
  const currency = transaction.currency_code;
  const captured = transaction.payments?.filter(payment => payment.status === 'captured');
  if (!captured?.length) return null;
  const paidAt = Math.max(...captured.map(payment => Date.parse(payment.captured_at || transaction.billed_at)));
  if (!Number.isSafeInteger(amount) || amount <= 0 || !/^[A-Z]{3}$/.test(currency) || !(paidAt > 0)) return null;
  return { id: transaction.id, amount, currency, paidAt, renewal, renewalAt };
}

function automaticDeadline(transaction, options) {
  if (!options.automaticRefunds || options.allowSandbox !== false || !transaction
    || transaction.adjustments?.length || transaction.items?.length !== 1 || transaction.items[0].quantity !== 1
    || !options.paddlePrices.includes(transaction.items[0].price?.id)) return null;
  if (!['api', 'web', 'subscription_recurring'].includes(transaction.origin)) return null;
  const payments = transaction.payments?.filter(payment => payment.status === 'captured');
  if (payments?.length !== 1 || payments[0].amount !== transaction.details?.totals?.grand_total) return null;
  const capturedAt = Date.parse(payments[0].captured_at);
  if (!Number.isSafeInteger(capturedAt) || capturedAt <= 0) return null;
  return capturedAt + refundWindow;
}

function publicRequest(record) {
  const { amount, currency, paidAt, status, requestedAt } = record;
  return { amount, currency, paidAt, status, requestedAt };
}

// Only a confirmed cancellation of the same paid term can release a saved draft.
async function checkDraft(db, ref, latest, now) {
  return db.runTransaction(async tx => {
    const record = (await tx.get(ref)).data();
    if (record?.status !== 'waiting') return record?.status;
    if (latest?.transaction.id === ref.id && latest.cancelledAt
      && latest.cancelledAt <= record.requestedAt + draftLifetime && !latest.refunded) {
      const status = adjustmentStatus(latest.transaction) || (record.automaticUntil ? 'queued' : 'review');
      tx.update(ref, { status, confirmedAt: now, nextCheckAt: now });
      return status;
    }
    if (record.requestedAt + draftLifetime <= now || latest?.transaction.id !== ref.id) {
      tx.delete(ref);
      return null;
    }
    return 'waiting';
  });
}

export async function orbitRefund(db, uid, body, options, now = Date.now()) {
  if (!validRefundRequest(body) || !options.portalKey || options.allowSandbox) return null;
  const account = accountRef(db, uid);
  const profile = (await account.get()).data();
  if (!profile?.billingId || !(profile.paddlePortalId || profile.entitlements?.subscriptionStore === 'paddle')) return null;
  const { billingId } = profile;
  const latest = await latestOrbitTransaction(billingId, options);
  const payment = latest && paymentDetails(latest);
  const deadline = payment && automaticDeadline(latest.transaction, options);
  if (deadline) payment.automaticUntil = deadline;
  const external = payment && (adjustmentStatus(latest.transaction) || (latest.refunded ? 'approved' : null));
  if (body.action === 'refundPreview') {
    const { docs } = await db.collection(collection).where('billingId', '==', billingId).get();
    const history = docs.filter(doc => doc.id !== payment?.id && doc.data().status !== 'waiting').map(doc => publicRequest(doc.data()))
      .sort((a, b) => b.requestedAt - a.requestedAt);
    const request = docs.find(doc => doc.id === payment?.id);
    let status = external || request?.data().status || null;
    if (status === 'waiting') status = await checkDraft(db, request.ref, latest, now);
    return { payment: payment && { ...payment, status }, history };
  }
  // A renewal between opening and submitting the form must never move the request to a different payment.
  if (!payment || payment.id !== body.id) return null;
  if (external) return { payment: { ...payment, status: external } };
  const ref = db.doc(collection + '/' + payment.id);
  return db.runTransaction(async tx => {
    const [current, deleted, existing] = await Promise.all([
      tx.get(account), tx.get(db.doc('deleted_accounts/' + uid)), tx.get(ref),
    ]);
    if (current.data()?.billingId !== billingId || deleted.exists) return null;
    const previous = existing.data();
    if (previous && previous.billingId !== billingId) return null;
    if (previous) return { payment: { ...payment, status: previous.status } };
    if ((body.renewal === 'off' && payment.renewal !== 'off')
      || (body.renewal === 'stop' && payment.renewal === 'unknown')) return null;
    const eligible = deadline && withinRefundWindow(payment.paidAt, now);
    const status = body.renewal === 'stop' && payment.renewal === 'on' ? 'waiting' : eligible ? 'queued' : 'review';
    tx.create(ref, { billingId, amount: payment.amount, currency: payment.currency, paidAt: payment.paidAt,
      ...(eligible && { automaticUntil: deadline }),
      reason: body.reason, renewal: body.renewal, requestedAt: now, status, nextCheckAt: now });
    return { payment: { ...payment, status } };
  });
}

export async function declineOrbitRequest(db, id, now = Date.now()) {
  if (!transactionPattern.test(id)) throw new Error('invalid_transaction');
  const ref = db.doc(collection + '/' + id);
  await db.runTransaction(async tx => {
    if ((await tx.get(ref)).data()?.status !== 'review') throw new Error('review_unavailable');
    tx.update(ref, { status: 'declined', reviewedAt: now, nextCheckAt: null });
  });
}

export async function pendingOrbitRequests(db) {
  const { docs } = await db.collection(collection).where('status', '==', 'review').get();
  return docs.map(doc => ({ id: doc.id, ...publicRequest(doc.data()), reason: doc.data().reason, renewal: doc.data().renewal }))
    .sort((a, b) => a.requestedAt - b.requestedAt);
}

function requestedCancellation(record) {
  return (record?.renewal === 'off' || record?.renewal === 'stop')
    && ['review', 'queued', 'verifying', 'paddle', 'approved'].includes(record.status)
    && !record.cancellationResult;
}

// RevenueCat wakes the private worker. Only a fresh Paddle adjustment can authorize cancellation.
export async function signalOrbitRefund(db, billingId, id) {
  if (!transactionPattern.test(id)) return;
  const ref = db.doc(collection + '/' + id);
  await db.runTransaction(async tx => {
    const record = (await tx.get(ref)).data();
    if (!requestedCancellation(record) || record.billingId !== billingId || record.refundDetectedAt) return;
    tx.update(ref, { refundDetectedAt: Date.now() });
  });
}

export function needsCancellationCheck(before, after) {
  return requestedCancellation(after) && ((after.status === 'approved' && before.status !== 'approved')
    || (after.refundDetectedAt && !before.refundDetectedAt));
}

function fullRefundMatches(transaction, record) {
  const payment = paymentDetails({ transaction });
  const adjustments = transaction.adjustments;
  if (!payment || payment.amount !== record.amount || payment.paidAt !== record.paidAt
    || payment.currency !== record.currency || transaction.items.length !== 1 || transaction.items[0].quantity !== 1
    || !['api', 'web', 'subscription_recurring'].includes(transaction.origin)
    || adjustments?.length !== 1 || adjustmentStatus(transaction) !== 'approved') return false;
  const refund = adjustments[0];
  return refund.transaction_id === transaction.id && refund.subscription_id === transaction.subscription_id
    && refund.customer_id === transaction.customer_id && (!record.adjustmentId || refund.id === record.adjustmentId)
    && refund.currency_code === payment.currency && refund.totals?.total === transaction.details.totals.grand_total;
}

export async function finishOrbitCancellation(db, id, options, now = Date.now()) {
  if (!transactionPattern.test(id) || options.allowSandbox !== false || !options.cancelKey || !options.refundKey) return;
  const ref = db.doc(collection + '/' + id);
  const record = (await ref.get()).data();
  if (!requestedCancellation(record)) return;
  const transaction = await readOrbitTransaction(record.billingId, id, options, true);
  if (!transaction || !fullRefundMatches(transaction, record)) return;

  // Firestore can redeliver the same event. After a timeout, re-read the subscription before any retry.
  const claimed = await db.runTransaction(async tx => {
    const current = (await tx.get(ref)).data();
    if (!requestedCancellation(current) || current.billingId !== record.billingId
      || current.requestedAt !== record.requestedAt || !fullRefundMatches(transaction, current)) return false;
    if (current.cancellationLeaseUntil > now) throw new Error('cancellation_in_progress');
    tx.update(ref, { cancellationLeaseUntil: now + 60_000 });
    return true;
  });
  if (!claimed) return;
  const result = await cancelRefundedTerm(transaction, options, now);
  await ref.update({ status: 'approved', checkedAt: now, nextCheckAt: null,
    cancellationResult: result, cancellationCheckedAt: now, cancellationLeaseUntil: null });
  return result;
}

async function sendQueuedRefund(db, ref, record, transaction, options, now) {
  const deadline = automaticDeadline(transaction, options);
  const payment = paymentDetails({ transaction });
  if (!options.refundKey || !payment || !deadline || deadline !== record.automaticUntil
    || payment.amount !== record.amount || payment.currency !== record.currency || payment.paidAt !== record.paidAt
    || !withinRefundWindow(record.paidAt, record.requestedAt)) {
    await ref.update({ status: 'review', nextCheckAt: now });
    return;
  }

  // Paddle has no general idempotency key. Persist the attempt before the POST and never replay an ambiguous write.
  const claimed = await db.runTransaction(async tx => {
    const current = (await tx.get(ref)).data();
    if (current?.status !== 'queued' || current.attemptedAt || current.requestedAt !== record.requestedAt
      || current.billingId !== record.billingId) return false;
    tx.update(ref, { attemptedAt: now, status: 'verifying' });
    return true;
  });
  if (!claimed) return;
  const adjustment = await submitOrbitRefund(ref.id, options);
  const status = adjustmentStatus({ adjustments: [adjustment] });
  await ref.update({ status, adjustmentId: adjustment.id, checkedAt: now,
    nextCheckAt: status === 'paddle' ? now + 30 * 60_000 : null });
}

export async function reconcileOrbitRequests(db, options, notify, now = Date.now()) {
  const due = await db.collection(collection).where('nextCheckAt', '>', 0).where('nextCheckAt', '<=', now).limit(30).get();
  for (const { ref, id } of due.docs) {
    try {
      const record = await db.runTransaction(async tx => {
        const data = (await tx.get(ref)).data();
        if (!(data?.nextCheckAt > 0 && data.nextCheckAt <= now)) return null;
        tx.update(ref, { nextCheckAt: now + 30 * 60_000 });
        return data;
      });
      if (!record) continue;
      if (record.status === 'waiting') {
        const latest = await latestOrbitTransaction(record.billingId, options);
        if (!latest && record.requestedAt + draftLifetime > now) continue;
        await checkDraft(db, ref, latest, now);
        continue;
      }
      const transaction = await readOrbitTransaction(record.billingId, id, options, true);
      if (!transaction) throw new Error('transaction_unavailable');
      const status = adjustmentStatus(transaction);
      if (status) {
        await ref.update({ status, checkedAt: now, nextCheckAt: status === 'paddle' ? now + 30 * 60_000 : null });
      } else if (record.status === 'queued') {
        await sendQueuedRefund(db, ref, record, transaction, options, now);
      } else if (record.status === 'verifying' || record.status === 'review') {
        if (record.status === 'verifying') await ref.update({ status: 'review' });
        if (record.notifiedAt || !notify) continue;
        await notify({ id, reason: reasons[record.reason], paidAt: record.paidAt, attempted: !!record.attemptedAt });
        await ref.update({ notifiedAt: now });
      }
    } catch {
      console.warn('Orbit refund sync failed. Status will be checked again.');
    }
  }
}
