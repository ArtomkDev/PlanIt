import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { retirePublicId } from './accountAccess.js';
import { deleteAccountAvatar } from './accountAvatars.js';
import { diagnosticsRef } from './accountDiagnostics.js';

const deleteQuery = async (db, query, projectionCollection) => {
  const projected = typeof query.select === 'function' ? query.select() : query;
  while (true) {
    const page = await projected.limit(200).get();
    if (page.empty) return;
    const batch = db.batch();
    for (const document of page.docs) {
      batch.delete(document.ref);
      if (projectionCollection) batch.delete(db.collection(projectionCollection).doc(document.id));
    }
    await batch.commit();
  }
};

const RECEIPT_RETENTION_MS = 400 * 24 * 60 * 60 * 1000;

export const completeAccountDeletion = onDocumentCreated({
  document: 'deleted_accounts/{uid}',
  region: 'europe-west1',
  timeoutSeconds: 540,
  retry: true,
  maxInstances: 10,
}, async (event) => {
  const { uid } = event.params;
  const db = getFirestore();
  await deleteQuery(db, db.collectionGroup('liveMembers').where('uid', '==', uid));
  await deleteQuery(db, db.collection('_liveCodes').where('ownerId', '==', uid), 'live_updates');
  if (event.data?.data()?.serverManaged !== true) {
    await diagnosticsRef(db, uid).delete();
    await deleteAccountAvatar(db, uid);
    await retirePublicId(db, uid);
    return;
  }
  const auth = getAuth();
  const marker = db.doc(`deleted_accounts/${uid}`);
  const state = (await marker.get()).data();
  if (state?.serverManaged !== true || state.completedAt) return;

  await auth.revokeRefreshTokens(uid).catch((error) => {
    if (error.code !== 'auth/user-not-found') throw error;
  });

  await Promise.all([
    retirePublicId(db, uid),
    db.recursiveDelete(db.doc(`users/${uid}`)),
    db.doc(`schedules/${uid}`).delete(),
    deleteQuery(db, db.collection('shared_schedules').where('ownerId', '==', uid), 'public_shared_schedules'),
    deleteQuery(db, db.collection('_internalRestoreCredentials').where('uid', '==', uid)),
    deleteQuery(db, db.collection('_internalRestoreCredentialChallenges').where('uid', '==', uid)),
    db.doc(`_internalPasswordEmailRateLimits/${uid}`).delete(),
    diagnosticsRef(db, uid).delete(),
    getStorage().bucket().deleteFiles({ prefix: `users/${uid}/attachments/` }),
    deleteAccountAvatar(db, uid),
  ]);

  await auth.deleteUser(uid).catch((error) => {
    if (error.code !== 'auth/user-not-found') throw error;
  });
  await db.doc(`account_security/${uid}`).delete();
  if (state.receiptId) {
    await db.doc(`account_deletion_receipts/${state.receiptId}`).set({
      accepted: true,
      expiresAt: Timestamp.fromMillis(Date.now() + RECEIPT_RETENTION_MS),
    });
  }
  await marker.update({ completedAt: FieldValue.serverTimestamp() });
});
