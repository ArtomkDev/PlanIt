import { createHash } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { onDocumentCreated, onDocumentWritten } from 'firebase-functions/v2/firestore';

// Expo can return the same token after a different account signs in or an installation ID changes.
export const detachStalePushTokens = onDocumentWritten({
  document: 'users/{userId}/devices/{deviceId}', region: 'europe-west1', retry: true, maxInstances: 10,
}, async ({ data }) => {
  const previous = data.before.data();
  const device = data.after.data();
  const token = device?.expoPushToken;
  if (device?.status !== 'active' || !/^(Expo|Exponent)PushToken\[[\w-]+\]$/.test(token)) return;
  if (previous?.expoPushToken === token && previous.status === 'active'
    && (!device.pushTokenUpdatedAt || device.pushTokenUpdatedAt.isEqual(previous.pushTokenUpdatedAt))) return;

  const db = data.after.ref.firestore;
  const registrations = db.collectionGroup('devices').where('expoPushToken', '==', token);
  await db.runTransaction(async tx => {
    const { docs } = await tx.get(registrations);
    const owner = docs.find(doc => doc.ref.path === data.after.ref.path);
    if (owner?.data().status !== 'active') return;
    for (const snapshot of docs) {
      // Events may arrive out of order. Only detach older registrations, never revoke a session.
      if (snapshot === owner || snapshot.updateTime >= data.after.updateTime
        || !/^users\/[^/]+\/devices\/[^/]+$/.test(snapshot.ref.path)) continue;
      tx.update(snapshot.ref, {
        expoPushToken: FieldValue.delete(), pushTokenError: 'TokenReassigned', pushTokenUpdatedAt: FieldValue.serverTimestamp(),
      });
    }
  });
});

export async function sendDevicePush(snapshot, message, send = fetch) {
  const response = await send('https://exp.host/--/api/v2/push/send', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(message), signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('Schedule push failed: ' + response.status);
  const { data } = await response.json();
  const ticket = Array.isArray(data) ? data[0] : data;
  if (ticket?.status === 'ok') return;
  if (ticket?.details?.error !== 'DeviceNotRegistered') throw new Error('Schedule push was rejected');
  await snapshot.ref.update({ expoPushToken: FieldValue.delete() }, { lastUpdateTime: snapshot.updateTime })
    .catch(error => { if (error.code !== 5 && error.code !== 9) throw error; });
}

export const notifyScheduleAccess = onDocumentCreated({
  document: 'users/{userId}/notifications/{notificationId}', region: 'europe-west1', retry: false, maxInstances: 10,
}, async ({ data, params: { userId, notificationId } }) => {
  if (data.data().type !== 'schedule_access') return;
  const db = data.ref.firestore;
  const [current, settings, deleted] = await db.getAll(data.ref,
    db.doc(`users/${userId}/global/settings`), db.doc('deleted_accounts/' + userId));
  const request = current.data();
  const preferences = settings.data()?.notificationPreferences?.pushByType;
  const enabled = preferences?.schedule_access
    ?? !(preferences?.account_login === false && preferences?.lesson_reminder === false);
  if (deleted.exists || request?.type !== 'schedule_access' || request.readAt
    || request.expiresAt.toMillis() <= Date.now() || Date.now() - request.createdAt.toMillis() >= 3600000
    || !enabled) return;

  const devices = await db.collection(`users/${userId}/devices`).where('status', '==', 'active').get();
  const sent = new Set(request.sent);
  const deliveries = [];
  for (const snapshot of devices.docs) {
    const { expoPushToken: to, pushTokenPlatform } = snapshot.data();
    if (!/^(Expo|Exponent)PushToken\[[\w-]+\]$/.test(to)) continue;
    const receipt = createHash('sha256').update(to).digest('hex');
    if (sent.has(receipt)) continue;
    sent.add(receipt);
    deliveries.push(sendDevicePush(snapshot, {
      to, contentAvailable: true, priority: pushTokenPlatform === 'android' ? 'high' : 'normal', ttl: 3600,
      data: { type: 'schedule_access_sync', userId, notificationId },
    }).then(() => data.ref.update({ sent: FieldValue.arrayUnion(receipt) })
      .catch(error => { if (error.code !== 5) throw error; })));
  }
  await Promise.all(deliveries);
});
