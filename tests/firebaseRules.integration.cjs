const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test, before, beforeEach, after } = require('node:test');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, setDoc, getDoc, deleteDoc, deleteField, updateDoc, serverTimestamp, Timestamp, collection, query, where, getDocs, writeBatch, runTransaction } = require('firebase/firestore');
const { ref, uploadBytes, getBytes, getMetadata, deleteObject } = require('firebase/storage');

let environment;
const context = (uid = 'owner', verified = true, authAge = 0) => environment.authenticatedContext(uid, {
  email_verified: verified,
  firebase: { sign_in_provider: 'password' },
  auth_time: Math.floor(Date.now() / 1000) - authAge,
});
const scheduleRef = db => doc(db, 'users/owner/schedules/schedule');
const schedule = (version = 1) => ({ name: 'Private timetable', version, lastModified: Date.now(), subjects: [], schedule: [] });

before(async () => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_STORAGE_EMULATOR_HOST, 'Run npm run test:rules to start isolated emulators.');
  environment = await initializeTestEnvironment({
    projectId: 'demo-planit-release',
    firestore: { rules: fs.readFileSync(path.resolve(__dirname, '../firestore.rules'), 'utf8') },
    storage: { rules: fs.readFileSync(path.resolve(__dirname, '../storage.rules'), 'utf8') },
  });
});
beforeEach(async () => { await environment.clearFirestore(); await environment.clearStorage(); });
after(async () => { await environment?.cleanup(); });

test('only the verified owner can read and write private schedules', async () => {
  const owner = context().firestore();
  await assertSucceeds(setDoc(scheduleRef(owner), schedule()));
  for (const other of [context('other').firestore(), context('owner', false).firestore(), environment.unauthenticatedContext().firestore()]) {
    await assertFails(getDoc(scheduleRef(other)));
    await assertFails(setDoc(scheduleRef(other), schedule(2)));
  }
  assert.equal((await getDoc(scheduleRef(owner))).data().name, 'Private timetable');
});

test('a stale schedule version cannot overwrite the committed cloud draft', async () => {
  const db = context().firestore();
  await setDoc(scheduleRef(db), schedule());
  await assertSucceeds(updateDoc(scheduleRef(db), { version: 2, name: 'Committed update' }));
  await assertFails(setDoc(scheduleRef(db), { ...schedule(2), name: 'Stale overwrite' }));
  assert.equal((await getDoc(scheduleRef(db))).data().name, 'Committed update');
  await assertFails(updateDoc(scheduleRef(db), { version: 4 }));
});

test('widget push metadata stays private and cannot revive a revoked installation', async () => {
  const db = context().firestore();
  await environment.withSecurityRulesDisabled(admin =>
    setDoc(doc(admin.firestore(), 'account_security/owner'), { minAuthTime: Math.floor(Date.now() / 1000) - 60 }));
  const location = 'users/owner/devices/installation_1234567890';
  const now = Timestamp.now();
  const registration = {
    status: 'active', name: 'Phone', platform: 'android', brand: 'Brand', model: 'Model',
    createdAt: now, lastLogin: now, lastSeenAt: now,
    widgetPushToken: 'native-fcm-token', widgetScheduleId: 'schedule',
    expoPushToken: 'expo-token', language: 'uk', pushTokenPlatform: 'android',
    pushPermissionStatus: 'granted', pushTokenUpdatedAt: now, pushTokenError: null,
    lastIpAddress: '192.0.2.1', lastIpUpdatedAt: now, lastLoginNotificationAt: now,
  };
  await assertSucceeds(setDoc(doc(db, location), registration));
  const scheduleSync = { scheduleId: 'schedule', version: 1, settingsVersion: 3, lessons: true, live: false, summary: true };
  await assertSucceeds(updateDoc(doc(db, location), { scheduleSync }));
  await assertSucceeds(updateDoc(doc(db, location), { scheduleSync: {
    ...scheduleSync, versions: { schedule: 1, another: 3 }, allSchedules: false,
  } }));
  for (const invalid of [{ scheduleId: 'other/path' }, { version: -1 }, { versions: {} }, { allSchedules: true },
    { versions: [], allSchedules: true }, { summary: 'true' }, { extra: 'data' }]) {
    await assertFails(updateDoc(doc(db, location), { scheduleSync: { ...scheduleSync, ...invalid } }));
  }
  await assertSucceeds(updateDoc(doc(db, location), { scheduleSync: null }));
  const pending = doc(db, 'users/owner/_internalScheduleSync/pending');
  await assertFails(setDoc(pending, { changes: [] }));
  await assertFails(getDoc(pending));
  const other = context('other').firestore();
  await assertFails(getDoc(doc(other, location)));
  await assertFails(updateDoc(doc(other, location), { widgetPushToken: 'stolen' }));
  await assertFails(updateDoc(doc(other, location), { scheduleSync }));
  await assertFails(updateDoc(doc(db, location), { widgetPushToken: 'x'.repeat(4097) }));
  await assertFails(updateDoc(doc(db, location), { lastSyncTime: now }));
  await assertSucceeds(updateDoc(doc(db, location), { lastSyncTime: serverTimestamp() }));
  await assertFails(updateDoc(doc(db, location), { lastSyncTime: deleteField() }));
  await assertFails(updateDoc(doc(db, location), { status: 'revoked', revokedAt: now, revokedReason: 'user' }));
  await assertSucceeds(setDoc(doc(db, location), { status: 'revoked', revokedAt: serverTimestamp(), revokedReason: 'user' }));
  await assertFails(updateDoc(doc(db, location), { widgetPushToken: 'replacement' }));
  const restored = environment.authenticatedContext('owner', {
    email_verified: true, firebase: { sign_in_provider: 'custom' },
    auth_time: now.seconds, restoreAuthTime: now.seconds,
  });
  const reactivate = { ...registration, revokedAt: deleteField(), revokedReason: deleteField() };
  await assertFails(updateDoc(doc(db, location), reactivate));
  await environment.withSecurityRulesDisabled(admin =>
    updateDoc(doc(admin.firestore(), location), { revokedAt: Timestamp.fromMillis(Date.now() - 10_000) }));
  await assertFails(updateDoc(doc(restored.firestore(), location), reactivate));
  await assertSucceeds(updateDoc(doc(context().firestore(), location), reactivate));
});

test('file metadata and deferred deletion intent commit together and reject stale overwrites', async () => {
  const owner = context();
  const settings = doc(owner.firestore(), 'users/owner/global/settings');
  const storagePath = 'users/owner/attachments/file/generation/document.pdf';
  await assertSucceeds(uploadBytes(ref(owner.storage(), storagePath), new Uint8Array([1]), { contentType: 'application/pdf' }));
  await setDoc(settings, { version: 1, lastModified: 1, fileLibrary: [{ id: 'file', storagePath }] });
  await assertSucceeds(updateDoc(settings, {
    version: 2, lastModified: 2, fileLibrary: [], attachmentDeletionQueue: [{ storagePath }],
  }));
  await assertFails(updateDoc(settings, { version: 2, attachmentDeletionQueue: [] }));
  assert.deepEqual((await getDoc(settings)).data().attachmentDeletionQueue, [{ storagePath }]);
  await assertFails(getDoc(doc(context('other').firestore(), settings.path)));
  await assertSucceeds(deleteObject(ref(owner.storage(), storagePath)));
  await assertSucceeds(updateDoc(settings, { version: 3, lastModified: 3, attachmentDeletionQueue: [] }));
});

test('an attachment removal transaction can update its references across many schedules', async () => {
  const db = context().firestore();
  const settings = doc(db, 'users/owner/global/settings');
  const storagePath = 'users/owner/attachments/file/generation/document.pdf';
  const schedules = Array.from({ length: 24 }, (_, index) => doc(db, `users/owner/schedules/schedule-${index}`));
  await environment.withSecurityRulesDisabled(async admin => {
    await setDoc(doc(admin.firestore(), 'account_security/owner'), { minAuthTime: Math.floor(Date.now() / 1000) - 60 });
  });
  await setDoc(settings, { version: 1, lastModified: 1, fileLibrary: [{ id: 'file', storagePath }] });
  await Promise.all(schedules.map(record => setDoc(record, {
    ...schedule(), tasks: [{ attachments: [{ fileId: 'file' }] }],
  })));

  await assertSucceeds(runTransaction(db, async transaction => {
    const current = await Promise.all([settings, ...schedules].map(record => transaction.get(record)));
    transaction.update(settings, {
      version: current[0].data().version + 1, fileLibrary: [], attachmentDeletionQueue: [{ storagePath, fileId: 'file' }],
    });
    schedules.forEach((record, index) => transaction.update(record, {
      version: current[index + 1].data().version + 1, tasks: [],
    }));
  }));
  assert.deepEqual((await getDoc(settings)).data().attachmentDeletionQueue, [{ storagePath, fileId: 'file' }]);
  assert.ok((await Promise.all(schedules.map(getDoc))).every(record => record.data().tasks.length === 0));
});

test('account deletion blocks new writes while allowing the owner to complete cleanup', async () => {
  const owner = context();
  const db = owner.firestore();
  await setDoc(scheduleRef(db), schedule());
  const file = ref(owner.storage(), 'users/owner/attachments/file/document.pdf');
  await uploadBytes(file, new Uint8Array([1, 2, 3]), { contentType: 'application/pdf' });
  await assertSucceeds(setDoc(doc(db, 'deleted_accounts/owner'), { requestedAt: serverTimestamp() }));
  await assertFails(setDoc(scheduleRef(db), schedule(2)));
  await assertFails(uploadBytes(file, new Uint8Array([4]), { contentType: 'application/pdf' }));
  await assertFails(deleteDoc(doc(db, 'deleted_accounts/owner')));
  const deleting = context('owner', false);
  await assertSucceeds(deleteDoc(scheduleRef(deleting.firestore())));
  await assertSucceeds(deleteObject(ref(deleting.storage(), file.fullPath)));
});

test('a stale authentication session cannot start irreversible account deletion', async () => {
  await assertFails(setDoc(doc(context('owner', true, 600).firestore(), 'deleted_accounts/owner'), { requestedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(context('other').firestore(), 'deleted_accounts/owner'), { requestedAt: serverTimestamp() }));
});

test('the account session cutoff applies to Firestore and Storage without blocking a fresh sign-in', async () => {
  const previous = context('owner', true, 600);
  const fresh = context();
  const location = 'users/owner/attachments/file/document.pdf';
  await setDoc(scheduleRef(fresh.firestore()), schedule());
  await uploadBytes(ref(fresh.storage(), location), Uint8Array.of(1), { contentType: 'application/pdf' });
  await environment.withSecurityRulesDisabled(async admin => {
    await setDoc(doc(admin.firestore(), 'account_security/owner'), { minAuthTime: Math.floor(Date.now() / 1000) - 60 });
  });
  await assertSucceeds(getDoc(scheduleRef(fresh.firestore())));
  await assertSucceeds(getBytes(ref(fresh.storage(), location)));
  assert.equal((await assertSucceeds(getMetadata(ref(fresh.storage(), location)))).size, 1);
  await assertFails(getDoc(scheduleRef(previous.firestore())));
  await assertFails(getBytes(ref(previous.storage(), location)));
  await assertFails(getMetadata(ref(previous.storage(), location)));
  const notice = doc(previous.firestore(), 'account_security/owner');
  assert.ok(Number.isInteger((await assertSucceeds(getDoc(notice))).data().minAuthTime));
  await assertFails(getDocs(collection(fresh.firestore(), 'account_security')));
  await assertFails(getDoc(doc(context('other').firestore(), notice.path)));
  await assertFails(getDoc(doc(context('owner', false).firestore(), notice.path)));
  await assertFails(updateDoc(doc(fresh.firestore(), notice.path), { minAuthTime: 0 }));
});

test('restored sessions need the original sign-in time for private data and cannot authorize deletion', async () => {
  const now = Math.floor(Date.now() / 1000);
  const owner = context();
  const location = 'users/owner/attachments/file/document.pdf';
  await setDoc(scheduleRef(owner.firestore()), schedule());
  await uploadBytes(ref(owner.storage(), location), Uint8Array.of(1), {
    contentType: 'application/pdf', cacheControl: 'private, no-store',
  });
  await environment.withSecurityRulesDisabled(admin =>
    setDoc(doc(admin.firestore(), 'account_security/owner'), { minAuthTime: now - 60 }));
  const restored = claims => environment.authenticatedContext('owner', {
    email_verified: true, auth_time: now, firebase: { sign_in_provider: 'custom' }, ...claims,
  });
  for (const claims of [{}, { restoreAuthTime: now - 61 }, { restoreAuthTime: String(now) }]) {
    const denied = restored(claims);
    await assertFails(getDoc(scheduleRef(denied.firestore())));
    await assertFails(setDoc(scheduleRef(denied.firestore()), schedule(2)));
    await assertFails(getBytes(ref(denied.storage(), location)));
    await assertFails(deleteObject(ref(denied.storage(), location)));
    await assertFails(setDoc(doc(denied.firestore(), 'deleted_accounts/owner'), { requestedAt: serverTimestamp() }));
  }
  const valid = restored({ restoreAuthTime: now - 60 });
  await assertSucceeds(getDoc(scheduleRef(valid.firestore())));
  await assertSucceeds(getBytes(ref(valid.storage(), location)));
  await assertFails(setDoc(doc(valid.firestore(), 'deleted_accounts/owner'), { requestedAt: serverTimestamp() }));
});

test('active schedules are kept until a trusted deletion retention clock has elapsed', async () => {
  const owner = context().firestore();
  const record = scheduleRef(owner);
  await setDoc(record, schedule());
  await assertFails(deleteDoc(record));
  await assertSucceeds(updateDoc(record, {
    version: 2, isDeleted: true, deletedAt: Date.now(), deletionCommittedAt: serverTimestamp(),
  }));
  await assertFails(deleteDoc(record));
  await assertSucceeds(updateDoc(record, { version: 3, isDeleted: false, deletionCommittedAt: null }));
  assert.equal((await getDoc(record)).data().name, 'Private timetable');
});

test('server-managed deletion closes account access while the worker cleans up', async () => {
  const owner = context();
  const db = owner.firestore();
  const file = ref(owner.storage(), 'users/owner/attachments/file/document.pdf');
  await setDoc(scheduleRef(db), schedule());
  await uploadBytes(file, Uint8Array.of(1), { contentType: 'application/pdf' });
  const marker = doc(db, 'deleted_accounts/owner');
  await assertSucceeds(setDoc(marker, { requestedAt: serverTimestamp(), serverManaged: true }));
  await assertSucceeds(getDoc(marker));
  await assertFails(getDoc(scheduleRef(db)));
  await assertFails(getBytes(file));
});

test('a deletion receipt is accepted atomically and stays readable after sign-out without listing receipts', async () => {
  const owner = context().firestore();
  const signedOut = environment.unauthenticatedContext().firestore();
  const id = '8c5b0314-755e-4d4f-97d0-2ff726575d95';
  const marker = doc(owner, 'deleted_accounts/owner');
  const receipt = doc(owner, 'account_deletion_receipts', id);
  const request = () => ({ requestedAt: serverTimestamp(), serverManaged: true, receiptId: id });

  await assertFails(setDoc(marker, request()));
  await assertFails(setDoc(receipt, { accepted: true }));
  const batch = writeBatch(owner);
  batch.set(marker, request());
  batch.set(receipt, { accepted: true });
  await assertSucceeds(batch.commit());

  const publicReceipt = doc(signedOut, receipt.path);
  assert.deepEqual((await assertSucceeds(getDoc(publicReceipt))).data(), { accepted: true });
  await assertFails(getDoc(doc(signedOut, marker.path)));
  await assertFails(getDocs(collection(signedOut, 'account_deletion_receipts')));
  await assertFails(deleteDoc(receipt));
  await assertFails(updateDoc(receipt, { accepted: false }));
});

test('attachment bytes are private and unsupported uploads are rejected', async () => {
  const owner = context().storage();
  const location = 'users/owner/attachments/file/document.pdf';
  await assertSucceeds(uploadBytes(ref(owner, location), new Uint8Array([1, 2, 3]), { contentType: 'application/pdf' }));
  await assertSucceeds(getBytes(ref(owner, location)));
  for (const other of [context('other').storage(), environment.unauthenticatedContext().storage()]) {
    await assertFails(getBytes(ref(other, location)));
    await assertFails(deleteObject(ref(other, location)));
    await assertFails(uploadBytes(ref(other, location), new Uint8Array([1]), { contentType: 'application/pdf' }));
  }
  await assertFails(uploadBytes(ref(owner, 'users/owner/attachments/file/program.exe'), new Uint8Array([1]), { contentType: 'application/x-msdownload' }));
  await assertFails(uploadBytes(ref(owner, 'users/owner/attachments/file/page.html'), new Uint8Array([1]), { contentType: 'text/html' }));
  await assertFails(uploadBytes(ref(owner, 'users/owner/attachments/file/empty.pdf'), new Uint8Array(), { contentType: 'application/pdf' }));
});

test('existing legacy shares remain readable until expiry or revocation', async () => {
  const db = context().firestore();
  const share = {
    id: 'PUBLICSHARE123456', ownerId: 'owner', ownerName: 'Owner', scheduleName: 'Public schedule',
    scheduleData: { name: 'Public schedule', repeat: 1, duration: 45, start_time: '08:00', subjects: [], schedule: [] },
    createdAt: Date.now(), expiresAt: Timestamp.fromMillis(Date.now() + 86400000), isActive: true,
  };
  const location = `shared_schedules/${share.id}`;
  await assertFails(setDoc(doc(db, location), share));
  await environment.withSecurityRulesDisabled(admin => setDoc(doc(admin.firestore(), location), share));
  const anonymous = environment.unauthenticatedContext().firestore();
  await assertSucceeds(getDoc(doc(anonymous, location)));
  await assertFails(updateDoc(doc(db, location), { scheduleName: 'Replaced share' }));
  await assertFails(setDoc(doc(db, location), { ...share, scheduleName: 'Replaced share' }));
  await assertFails(setDoc(doc(context('other').firestore(), location), { ...share, ownerId: 'other', scheduleName: 'Taken code' }));
  assert.equal((await getDoc(doc(db, location))).data().scheduleName, 'Public schedule');
  await assertFails(getDocs(collection(anonymous, 'shared_schedules')));
  await assertFails(getDocs(query(collection(anonymous, 'shared_schedules'), where('ownerId', '==', 'owner'))));
  await assertFails(setDoc(doc(anonymous, 'shared_schedules/ANONYMOUS1234567'), { ...share, id: 'ANONYMOUS1234567' }));
  await assertFails(updateDoc(doc(anonymous, location), { scheduleName: 'Changed by visitor' }));
  await assertFails(deleteDoc(doc(anonymous, location)));
  await assertSucceeds(getDocs(query(collection(db, 'shared_schedules'), where('ownerId', '==', 'owner'))));
  await environment.withSecurityRulesDisabled(async admin => {
    await updateDoc(doc(admin.firestore(), location), { expiresAt: Timestamp.fromMillis(Date.now() - 1000) });
  });
  await assertFails(getDoc(doc(anonymous, location)));
  await assertSucceeds(getDoc(doc(db, location)));
  await assertFails(getDoc(doc(context('other').firestore(), location)));
  await environment.withSecurityRulesDisabled(async admin => {
    await updateDoc(doc(admin.firestore(), location), { expiresAt: Timestamp.fromMillis(Date.now() + 86400000), isActive: false });
  });
  await assertFails(getDoc(doc(anonymous, location)));
  await assertSucceeds(getDoc(doc(db, location)));
  await assertSucceeds(deleteDoc(doc(db, location)));
});

test('new shares require a long code and an atomic public projection without owner metadata', async () => {
  const owner = context().firestore();
  const anonymous = environment.unauthenticatedContext().firestore();
  const code = 'Q'.repeat(26);
  const publicShare = {
    id: code, scheduleName: 'Public schedule',
    scheduleData: { name: 'Public schedule', repeat: 1, duration: 45, start_time: '08:00', subjects: [], schedule: [] },
    expiresAt: Timestamp.fromMillis(Date.now() + 86400000), isActive: true,
  };
  const privatePath = `shared_schedules/${code}`;
  const publicPath = `public_shared_schedules/${code}`;
  const privateShare = { ...publicShare, ownerId: 'owner', ownerName: 'Test account', createdAt: Date.now() };
  await assertFails(setDoc(doc(owner, privatePath), privateShare));
  await assertFails(setDoc(doc(owner, privatePath), { ...privateShare, publicProjection: false }));
  await assertFails(setDoc(doc(owner, privatePath), { ...privateShare, publicProjection: true }));
  await assertFails(setDoc(doc(owner, publicPath), publicShare));

  const shortCode = 'SHORTCODE';
  const shortBatch = writeBatch(owner);
  shortBatch.set(doc(owner, `shared_schedules/${shortCode}`), { ...privateShare, id: shortCode, publicProjection: true });
  shortBatch.set(doc(owner, `public_shared_schedules/${shortCode}`), { ...publicShare, id: shortCode });
  await assertFails(shortBatch.commit());

  const exposedOwnerBatch = writeBatch(owner);
  exposedOwnerBatch.set(doc(owner, privatePath), { ...privateShare, publicProjection: true });
  exposedOwnerBatch.set(doc(owner, publicPath), { ...publicShare, ownerId: privateShare.ownerId });
  await assertFails(exposedOwnerBatch.commit());

  const batch = writeBatch(owner);
  batch.set(doc(owner, privatePath), { ...privateShare, publicProjection: true });
  batch.set(doc(owner, publicPath), publicShare);
  await assertSucceeds(batch.commit());
  await assertFails(getDoc(doc(anonymous, privatePath)));
  const projection = await assertSucceeds(getDoc(doc(anonymous, publicPath)));
  assert.deepEqual(projection.data(), publicShare);
  await assertSucceeds(deleteDoc(doc(owner, privatePath)));
  await assertFails(getDoc(doc(anonymous, publicPath)));
  await assertFails(setDoc(doc(owner, privatePath), { ...privateShare, publicProjection: true }));
});
