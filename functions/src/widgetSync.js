import { createHash, randomUUID } from 'node:crypto';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';

const INVALID_TOKEN_CODES = new Set([
  'messaging/invalid-registration-token',
  'messaging/registration-token-not-registered',
  'messaging/mismatched-credential',
  'messaging/invalid-argument',
]);

const DEVICE_WIDGET_FIELDS = ['platform', 'widgetScheduleId', 'widgetPushToken'];
const INVALID_TOKEN_CLEANUP_BATCH_SIZE = 20;
const WIDGET_SYNC_TIMEOUT_SECONDS = 60;
const DELIVERY_LEASE_MS = 2 * WIDGET_SYNC_TIMEOUT_SECONDS * 1000;
// Keep receipts beyond the second-generation trigger retry window.
const CHECKPOINT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export const syncScheduleWidgets = onDocumentWritten({
  document: 'users/{userId}/schedules/{scheduleId}',
  region: 'europe-west1',
  memory: '256MiB',
  timeoutSeconds: WIDGET_SYNC_TIMEOUT_SECONDS,
  maxInstances: 10,
  retry: true,
}, async (event) => {
  const { userId, scheduleId } = event.params;
  const db = getFirestore();
  const deletedAccountRef = db.doc(`deleted_accounts/${userId}`);
  if ((await deletedAccountRef.get()).exists) return;

  let devicesQuery = db.collection(`users/${userId}/devices`)
    .where('status', '==', 'active');
  if (typeof devicesQuery.select === 'function') {
    devicesQuery = devicesQuery.select(...DEVICE_WIDGET_FIELDS);
  }
  const devices = await devicesQuery.get();
  const targets = [];
  for (const snapshot of devices.docs) {
    const device = snapshot.data();
    if (
      typeof device?.platform === 'string' && device.platform.toLowerCase() === 'android'
      && device.widgetScheduleId === scheduleId
      && typeof device.widgetPushToken === 'string' && device.widgetPushToken.length > 0
    ) {
      const key = createHash('sha256').update(JSON.stringify([snapshot.id, device.widgetPushToken])).digest('base64url');
      targets.push({ ref: snapshot.ref, token: device.widgetPushToken, key });
    }
  }
  // CloudEvent times are UTC, with variable precision. Pad them for chronological comparison.
  const eventTime = event.time.replace(/(?:\.(\d+))?Z$/, (_, fraction = '') => `.${fraction.padEnd(9, '0')}Z`);
  const eventOrder = `${eventTime}/${event.id}`;
  // Keep delivery receipts out of client-validated device documents.
  const checkpointRef = db.doc(`users/${userId}/_internalWidgetSync/${scheduleId}`);
  const leaseId = randomUUID();
  const pending = await db.runTransaction(async (transaction) => {
    const [checkpoint, deletedAccount] = await transaction.getAll(checkpointRef, deletedAccountRef);
    if (deletedAccount.exists) return [];

    const stored = checkpoint.data();
    const now = Date.now();
    const expired = stored?.expiresAt?.toMillis() <= now;
    const deliveries = expired ? {} : stored?.deliveries ?? {};
    const unsent = targets.filter(({ key }) => !(deliveries[key] >= eventOrder));
    const expiresAt = Timestamp.fromMillis(now + CHECKPOINT_RETENTION_MS);
    if (unsent.length === 0) {
      if (expired) transaction.delete(checkpointRef);
      else if (stored && !stored.expiresAt) transaction.update(checkpointRef, { expiresAt });
      return [];
    }

    if (stored?.lease?.expiresAt > now) {
      throw new Error('Widget delivery is already in progress.');
    }
    transaction.set(checkpointRef, { deliveries, expiresAt, lease: { id: leaseId, expiresAt: now + DELIVERY_LEASE_MS } });
    return unsent;
  });
  if (pending.length === 0) return;

  try {
    const after = event.data?.after.data();
    const before = event.data?.before.data();
    const version = Number(after?.version) || (Number(before?.version) || 0) + 1;
    const data = { type: 'widget_schedule_changed', userId, scheduleId, version: String(version) };
    // Silent cache invalidations use normal priority; high priority is for visible alerts.
    const android = { priority: 'normal', collapseKey: 'planit-widget-sync', ttl: 60 * 60 * 1000 };
    const targetKeys = new Set(targets.map(({ key }) => key));
    const messaging = getMessaging();
    let transientError;
    for (let offset = 0; offset < pending.length; offset += 500) {
      const batch = pending.slice(offset, offset + 500);
      let result;
      try {
        result = await messaging.sendEach(batch.map(({ token }) => ({ token, data, android })));
      } catch (error) {
        transientError ??= error;
        continue;
      }

      const deliveredKeys = [];
      const invalidTargets = [];
      result.responses.forEach((response, index) => {
        const target = batch[index];
        if (response.success) {
          deliveredKeys.push(target.key);
          return;
        }
        if (!INVALID_TOKEN_CODES.has(response.error?.code)) {
          transientError ??= response.error ?? new Error('Widget push delivery failed.');
          return;
        }
        invalidTargets.push(target);
      });
      if (deliveredKeys.length > 0) {
        try {
          await db.runTransaction(async (transaction) => {
            const [checkpoint, deletedAccount] = await transaction.getAll(checkpointRef, deletedAccountRef);
            const stored = checkpoint.data();
            if (deletedAccount.exists || stored?.lease?.id !== leaseId) return;
            const deliveries = Object.fromEntries(Object.entries(stored.deliveries).filter(([key, order]) => (
              targetKeys.has(key) || order >= eventOrder
            )));
            for (const key of deliveredKeys) {
              if (!(deliveries[key] >= eventOrder)) deliveries[key] = eventOrder;
            }
            transaction.update(checkpointRef, { deliveries });
          });
        } catch (error) {
          transientError ??= error;
        }
      }
      for (let start = 0; start < invalidTargets.length; start += INVALID_TOKEN_CLEANUP_BATCH_SIZE) {
        const cleanupBatch = invalidTargets.slice(start, start + INVALID_TOKEN_CLEANUP_BATCH_SIZE);
        try {
          await db.runTransaction(async (transaction) => {
            const current = await transaction.getAll(...cleanupBatch.map(({ ref }) => ref));
            cleanupBatch.forEach(({ ref, token }, index) => {
              if (current[index].data()?.widgetPushToken === token) {
                transaction.update(ref, { widgetPushToken: FieldValue.delete() });
              }
            });
          });
        } catch (error) {
          transientError ??= error;
        }
      }
    }
    if (transientError) throw transientError;
  } finally {
    await db.runTransaction(async (transaction) => {
      const checkpoint = await transaction.get(checkpointRef);
      if (checkpoint.data()?.lease?.id === leaseId) {
        transaction.update(checkpointRef, { lease: FieldValue.delete() });
      }
    });
  }
});
