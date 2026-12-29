const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { test, before, beforeEach, after } = require('node:test');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, setDoc, getDoc, getDocFromServer, onSnapshot, deleteDoc, deleteField, updateDoc, serverTimestamp, Timestamp, collection, query, where, getDocs, writeBatch, runTransaction } = require('firebase/firestore');
const { ref, uploadBytes, getBytes, getMetadata, deleteObject } = require('firebase/storage');

let environment;
const context = (uid = 'owner', verified = true, authAge = 0) => environment.authenticatedContext(uid, {
  email_verified: verified,
  firebase: { sign_in_provider: 'password' },
  auth_time: Math.floor(Date.now() / 1000) - authAge,
});
const scheduleRef = db => doc(db, 'users/owner/schedules/schedule');
const schedule = (version = 1) => ({ name: 'Private timetable', version, lastModified: Date.now(), subjects: [], schedule: [] });

const grantUpload = (location, size, until = Date.now() + 60000) => environment.withSecurityRulesDisabled(admin =>
  setDoc(doc(admin.firestore(), 'account_security/owner'), {
    minAuthTime: 0,
    uploads: { [createHash('sha256').update(location).digest('hex').toUpperCase()]: { size, until } },
  }, { merge: true }));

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

test('guests and accounts can only get the published board and live image, never list, author or alter them', async () => {
  const board = 'public_announcements/current';
  const image = 'announcement_images/live';
  const draft = '_internalAnnouncementDrafts/live';
  const live = { hasImage: true, createdAt: Date.now() - 1000, expiresAt: Date.now() + 60000 };
  const approved = { expiresAt: Timestamp.fromMillis(live.expiresAt), items: { live, old: { ...live, expiresAt: 1 },
    future: { ...live, createdAt: Date.now() + 30000 }, noImage: { ...live, hasImage: false } } };
  const picture = { image: 'image', expiresAt: Timestamp.fromMillis(live.expiresAt) };
  const clients = [environment.unauthenticatedContext(), context(), context('other')].map(client => client.firestore());
  assert.equal((await assertSucceeds(getDoc(doc(clients[0], board)))).exists(), false);
  await environment.withSecurityRulesDisabled(async admin => {
    const db = admin.firestore();
    await setDoc(doc(db, board), approved);
    await setDoc(doc(db, draft), { draft: {} });
    await setDoc(doc(db, image), picture);
    await setDoc(doc(db, 'announcement_images/unlisted'), picture);
    await setDoc(doc(db, 'announcement_images/old'), { ...picture, expiresAt: Timestamp.fromMillis(1) });
    await setDoc(doc(db, 'announcement_images/future'), picture);
    await setDoc(doc(db, 'announcement_images/noImage'), picture);
  });
  for (const db of clients) {
    await assertSucceeds(getDoc(doc(db, board)));
    await assertSucceeds(getDoc(doc(db, image)));
    for (const name of ['public_announcements', 'announcement_images']) {
      await assertFails(getDocs(collection(db, name)));
    }
    for (const path of [draft, 'public_announcements/other', 'announcement_images/unlisted', 'announcement_images/old',
      'announcement_images/future', 'announcement_images/noImage']) {
      await assertFails(getDoc(doc(db, path)));
    }
    for (const path of [board, image, draft, 'public_announcements/other', 'announcement_images/new']) {
      await assertFails(setDoc(doc(db, path), approved));
      await assertFails(deleteDoc(doc(db, path)));
    }
  }
  await environment.withSecurityRulesDisabled(admin => updateDoc(doc(admin.firestore(), board), { enabled: false }));
  for (const db of clients) {
    await assertFails(getDoc(doc(db, board)));
    await assertFails(getDoc(doc(db, image)));
  }
  const cleared = { expiresAt: Timestamp.now(), items: {} };
  await environment.withSecurityRulesDisabled(admin => setDoc(doc(admin.firestore(), board), cleared));
  for (const db of clients) {
    assert.deepEqual((await assertSucceeds(getDoc(doc(db, board)))).data(), cleared);
    await assertFails(getDoc(doc(db, image)));
  }
  await environment.withSecurityRulesDisabled(async admin => {
    await setDoc(doc(admin.firestore(), board), { ...approved, ticket: 'private' });
  });
  await assertFails(getDoc(doc(clients[0], board)));
  await assertFails(getDoc(doc(clients[0], image)));
});

test('one guest listener sees the real server transaction once, then loses the withdrawn image', { timeout: 60000 }, async t => {
  const { Firestore } = serverRequire('@google-cloud/firestore');
  const sharp = serverRequire('sharp');
  const { announcementBoard, reviewAnnouncement, saveAnnouncementReview, changeAnnouncement } =
    await import('../functions/src/announcements.js');
  const { BOARD_PATH, IMAGE_COLLECTION, activeAnnouncements } = require('../functions/src/announcementContract.cjs');
  const db = new Firestore({ projectId: 'demo-planit-release' });
  const guest = environment.unauthenticatedContext().firestore();
  let update = Promise.withResolvers();
  const next = async () => {
    const messages = await update.promise;
    update = Promise.withResolvers();
    return messages;
  };
  const stop = onSnapshot(doc(guest, BOARD_PATH), { includeMetadataChanges: true }, snapshot => {
    if (!snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites) {
      update.resolve(activeAnnouncements(snapshot.data(), Date.now()));
    }
  }, error => update.reject(error));
  t.after(async () => { stop(); await db.terminate(); });
  assert.deepEqual(await next(), []);
  const draft = {
    days: 1, link: 'store', translations: {
      uk: { title: 'Новини', body: 'Нове оновлення.', alt: 'Синій фон' },
      en: { title: 'News', body: 'New update.', alt: 'Blue background' },
    },
    image: (await sharp({ create: { width: 32, height: 32, channels: 3, background: 'blue' } }).jpeg().toBuffer()).toString('base64'),
  };
  const preview = await reviewAnnouncement(draft, { apiKey: 'test',
    fetchImpl: async () => ({ ok: true, json: async () => ({ results: [{ flagged: false }] }) }) });
  const lookup = { sessionId: 'moderated', expiresAt: Date.now() + 60000 };
  await db.runTransaction(async tx => saveAnnouncementReview(db, tx, preview, lookup));
  const change = action => db.runTransaction(async tx => {
    const now = Date.now();
    const board = await announcementBoard(db, tx, now, true);
    return changeAnnouncement(db, tx, { lookup }, { action, announcementId: preview.id }, board, now);
  });
  const results = await Promise.all([change('publishAnnouncement'), change('publishAnnouncement')]);
  assert.equal(results.filter(result => result.board).length, 1);
  assert.equal(results.filter(result => result.error === 'announcement_stale').length, 1);
  const items = await next();
  assert.equal(items.length, 1);
  assert.equal(items[0].id, preview.id);
  assert.deepEqual(items[0].translations, draft.translations);
  assert.equal(items[0].hasImage, true);
  const image = doc(guest, IMAGE_COLLECTION, preview.id);
  const stored = (await db.doc(image.path).get()).data();
  assert.equal(stored.expiresAt.toMillis(), items[0].expiresAt);
  assert.equal(stored.image, preview.draft.image);
  const readImage = () => runTransaction(guest, tx => tx.get(image), { maxAttempts: 1 });
  const published = await readImage();
  assert.equal(published.metadata.hasPendingWrites, false);
  assert.equal(published.metadata.fromCache, false);
  assert.equal(published.data().image, stored.image);
  await change('withdrawAnnouncement');
  assert.deepEqual(await next(), []);
  assert.equal((await db.doc(image.path).get()).get('image'), undefined);
  await assertFails(readImage());
  await assertFails(getDocFromServer(image));
});

test('recognition quotas, account rights and ID mappings are server-only for guests and signed-in users', async () => {
  const paths = ['_internalTaskAssistant/settings', '_internalTaskAssistant/budget',
    '_internalTaskAssistant/usage-2026-12-16', '_internalAdministration/billingCursor', '_internalRecognition/settings', '_internalRecognition/budget', '_internalRecognition/receipt',
    '_internalAccounts/owner', '_internalPublicIds/ABCD-2345', '_internalAdministration/owner', '_internalOwnerAudit/event',
    '_internalAvatars/owner', '_internalDiagnostics/owner'];
  await environment.withSecurityRulesDisabled(async admin => {
    for (const location of paths) await setDoc(doc(admin.firestore(), location), { enabled: true });
  });
  for (const client of [context(), context('other'), context('owner', false), environment.unauthenticatedContext()]) {
    const db = client.firestore();
    for (const name of ['_internalTaskAssistant', '_internalRecognition', '_internalAccounts', '_internalPublicIds', '_internalAdministration',
      '_internalOwnerAudit', '_internalAvatars', '_internalDiagnostics', 'account_profiles']) {
      await assertFails(getDocs(collection(db, name)));
    }
    for (const location of paths) {
      const record = doc(db, location);
      await assertFails(getDoc(record));
      await assertFails(setDoc(record, { enabled: false, count: 0 }));
      await assertFails(deleteDoc(record));
    }
    await assertFails(setDoc(doc(db, '_internalRecognition/new'), { completed: true }));
    await assertFails(setDoc(doc(db, '_internalAccounts/new'), { entitlements: { unlimitedRecognition: true } }));
    await assertFails(setDoc(doc(db, '_internalPublicIds/AAAA-2222'), { uid: 'owner' }));
    await assertFails(setDoc(doc(db, '_internalOwnerAudit/new'), { action: 'unlock' }));
    await assertFails(setDoc(doc(db, '_internalDiagnostics/new'), { entries: [] }));
    await assertFails(setDoc(doc(db, '_internalAdministration/new'), { uid: 'owner', stage: 'active' }));
    await assertFails(setDoc(doc(db, '_internalAdministration/owner/keys/new'), { enabled: true }));
  }
});

test('concurrent owner setup reserves one account and audit pagination survives simultaneous events', async t => {
  const { Firestore } = serverRequire('@google-cloud/firestore');
  const { configureOwner } = await import('../functions/src/ownerAccess.js');
  const { appendOwnerAudit, ownerAuditPage } = await import('../functions/src/ownerAudit.js');
  const db = new Firestore({ projectId: 'demo-planit-release' });
  t.after(() => db.terminate());
  const candidates = [['owner', 'AAAA-2222'], ['other', 'BBBB-3333']];
  for (const [uid, publicId] of candidates) {
    await db.doc('_internalAccounts/' + uid).set({ publicId });
    await db.doc('_internalPublicIds/' + publicId).set({ uid });
  }
  const attempts = await Promise.allSettled(candidates.map(([uid, id]) => configureOwner(db, id, 'prepare', uid)));
  assert.equal(attempts.filter(item => item.status === 'fulfilled').length, 1);
  const winner = candidates[attempts.findIndex(item => item.status === 'fulfilled')];
  assert.equal((await db.doc('_internalAdministration/owner').get()).data().uid, winner[0]);
  await db.runTransaction(async tx => {
    for (let i = 0; i < 20; i++) appendOwnerAudit(db, tx, { action: 'status', outcome: 'success' });
  });
  const page = cursor => db.runTransaction(tx => ownerAuditPage(db, tx, cursor));
  const first = await page();
  assert.ok(first.next);
  await configureOwner(db, winner[1], 'disable');
  const second = await page(first.next);
  assert.equal(second.next, null);
  const ids = new Set([...first.items, ...second.items].map(item => item.id));
  assert.equal(ids.size, 22);
  assert.equal((await db.collection('_internalOwnerAudit').get()).size, 23);
});

test('only the server can establish an owner binding or change the session cutoff', async () => {
  const db = context().firestore();
  const binding = doc(db, '_internalAdministration/owner');
  const security = doc(db, 'account_security/owner');
  await assertFails(setDoc(binding, { uid: 'owner', stage: 'active' }));
  await assertFails(setDoc(security, { minAuthTime: 0 }));
  await environment.withSecurityRulesDisabled(async admin => {
    await setDoc(doc(admin.firestore(), binding.path), { uid: 'owner', stage: 'active' });
    await setDoc(doc(admin.firestore(), security.path), { minAuthTime: 1 });
  });
  await assertFails(updateDoc(binding, { key: { id: 'replacement' } }));
  await assertFails(updateDoc(security, { minAuthTime: 0 }));
  await assertFails(updateDoc(security, { accessRevision: 1, premiumUntil: 'lifetime' }));
  await assertFails(deleteDoc(security));
  await assertFails(getDoc(doc(context('other').firestore(), security.path)));
});

test('a cloud restriction blocks new content and uploads but preserves export and user-initiated deletion', async () => {
  const user = context();
  const db = user.firestore();
  const security = 'account_security/owner';
  const file = ref(user.storage(), 'users/owner/attachments/file/restriction.pdf');
  const upload = () => uploadBytes(file, Uint8Array.of(1), { contentType: 'application/pdf' });
  const restrict = restrictedUntil => environment.withSecurityRulesDisabled(admin =>
    setDoc(doc(admin.firestore(), security), { minAuthTime: 0, restrictedUntil }, { merge: true }));
  await grantUpload(file.fullPath, 1);
  await setDoc(scheduleRef(db), schedule());
  await restrict(Date.now() + 60000);
  await assertFails(updateDoc(doc(db, security), { restrictedUntil: 0 }));
  await assertFails(updateDoc(scheduleRef(db), { version: 2 }));
  await assertFails(setDoc(doc(db, 'users/owner/schedules/new'), schedule()));
  await assertFails(upload());
  await assertSucceeds(getDoc(scheduleRef(db)));
  await restrict(Date.now() - 1000);
  await assertSucceeds(updateDoc(scheduleRef(db), { version: 2 }));
  await assertSucceeds(upload());
  await restrict(Date.now() + 60000);
  await assertSucceeds(getBytes(file));
  await assertSucceeds(setDoc(doc(db, 'deleted_accounts/owner'), { requestedAt: serverTimestamp(), serverManaged: true }));
});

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
  await assertSucceeds(updateDoc(doc(db, location), { scheduleSync: { ...scheduleSync, tasks: true } }));
  await assertSucceeds(updateDoc(doc(db, location), { scheduleSync: {
    ...scheduleSync, versions: { schedule: 1, another: 3 }, allSchedules: false,
  } }));
  for (const invalid of [{ scheduleId: 'other/path' }, { version: -1 }, { versions: {} }, { allSchedules: true },
    { versions: [], allSchedules: true }, { summary: 'true' }, { tasks: 'true' }, { extra: 'data' }]) {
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
  await grantUpload(storagePath, 1);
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
  const file = ref(owner.storage(), 'users/owner/attachments/file/deletion.pdf');
  await grantUpload(file.fullPath, 3);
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
  const location = 'users/owner/attachments/file/cutoff.pdf';
  await setDoc(scheduleRef(fresh.firestore()), schedule());
  await grantUpload(location, 1);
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
  const location = 'users/owner/attachments/file/restore.pdf';
  await setDoc(scheduleRef(owner.firestore()), schedule());
  await grantUpload(location, 1);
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
  const file = ref(owner.storage(), 'users/owner/attachments/file/server-managed.pdf');
  await setDoc(scheduleRef(db), schedule());
  await grantUpload(file.fullPath, 1);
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

test('each attachment upload needs an unexpired grant for exactly that path and size', async () => {
  const owner = context().storage();
  const location = 'users/owner/attachments/file/revision/Лекція 1.pdf';
  const upload = (path = location, size = 2) => uploadBytes(ref(owner, path), new Uint8Array(size), { contentType: 'application/pdf' });
  await assertFails(upload());
  await grantUpload(location, 2, Date.now() - 1000);
  await assertFails(upload());
  await grantUpload(location, 2);
  await assertFails(upload(location + '.pdf'));
  await assertFails(upload(location, 3));
  await assertFails(upload(location, 1));
  await assertSucceeds(upload());
  await assertFails(upload());
  await grantUpload(location, 2, Date.now() - 1000);
  await assertSucceeds(getBytes(ref(owner, location)));
  await assertSucceeds(deleteObject(ref(owner, location)));
});

test('attachment bytes are private and unsupported uploads are rejected', async () => {
  const owner = context().storage();
  const location = 'users/owner/attachments/file/document.pdf';
  await grantUpload(location, 3);
  await grantUpload('users/owner/attachments/file/program.exe', 1);
  await grantUpload('users/owner/attachments/file/page.html', 1);
  await grantUpload('users/owner/attachments/file/empty.pdf', 0);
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

  await environment.withSecurityRulesDisabled(admin =>
    setDoc(doc(admin.firestore(), 'account_security/owner'), { minAuthTime: 0, restrictedUntil: Date.now() + 60000 }));
  const restricted = writeBatch(owner);
  restricted.set(doc(owner, privatePath), { ...privateShare, publicProjection: true });
  restricted.set(doc(owner, publicPath), publicShare);
  await assertFails(restricted.commit());
  await environment.withSecurityRulesDisabled(admin => deleteDoc(doc(admin.firestore(), 'account_security/owner')));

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

test('a share can show the name and photo its owner chose, and nothing else about the owner', async () => {
  const owner = context().firestore();
  const anonymous = environment.unauthenticatedContext().firestore();
  const code = 'A'.repeat(26);
  const author = { name: 'Olena', photoURL: 'https://firebasestorage.googleapis.com/v0/b/demo/o/a.jpg?alt=media&token=t' };
  const publicShare = {
    id: code, scheduleName: 'Public schedule',
    scheduleData: { name: 'Public schedule', repeat: 1, duration: 45, start_time: '08:00', subjects: [], schedule: [] },
    expiresAt: Timestamp.fromMillis(Date.now() + 86400000), isActive: true,
  };
  const privateShare = { ...publicShare, ownerId: 'owner', ownerName: 'Olena', createdAt: Date.now(), publicProjection: true };
  const write = (privateData, publicData) => {
    const batch = writeBatch(owner);
    batch.set(doc(owner, `shared_schedules/${code}`), privateData);
    batch.set(doc(owner, `public_shared_schedules/${code}`), publicData);
    return batch.commit();
  };
  // Before moderation publishes the photo, the owner cannot attach it.
  await assertFails(write({ ...privateShare, author }, { ...publicShare, author }));
  await environment.withSecurityRulesDisabled(admin =>
    setDoc(doc(admin.firestore(), 'account_profiles/owner'), { photoURL: author.photoURL }));
  assert.equal((await assertSucceeds(getDoc(doc(owner, 'account_profiles/owner')))).data().photoURL, author.photoURL);
  await assertFails(getDoc(doc(context('other').firestore(), 'account_profiles/owner')));
  await assertFails(setDoc(doc(owner, 'account_profiles/owner'), { photoURL: 'https://example.com/a.jpg' }));
  for (const invalid of [{ name: '' }, { name: 'Olena', photoURL: 'https://example.com/a.jpg' }, { name: 'Olena', uid: 'owner' }]) {
    await assertFails(write({ ...privateShare, author: invalid }, { ...publicShare, author: invalid }));
  }
  await assertFails(write({ ...privateShare, author }, { ...publicShare, author: { ...author, name: 'Someone else' } }));
  await assertFails(write(privateShare, { ...publicShare, author }));
  await assertSucceeds(write({ ...privateShare, author }, { ...publicShare, author }));
  assert.deepEqual((await assertSucceeds(getDoc(doc(anonymous, `public_shared_schedules/${code}`)))).data().author, author);
});

const serverRequire = require('node:module').createRequire(path.resolve(__dirname, '../functions/package.json'));

test('three concurrent Orbit trial requests share one grant and cannot restart it after expiry', async t => {
  const { Firestore } = serverRequire('@google-cloud/firestore');
  const { accountRef, getOrCreateAccountAccess } = await import('../functions/src/accountAccess.js');
  const { startPremiumTrial } = await import('../functions/src/premium.js');
  const db = new Firestore({ projectId: 'demo-planit-release' });
  t.after(() => db.terminate());
  const uid = 'owner';
  await getOrCreateAccountAccess(db, uid);
  const now = Date.now();
  const attempts = [now, now + 1, now + 2];
  const results = await Promise.all(attempts.map(time => startPremiumTrial(db, uid, time)));
  assert.equal(results.filter(Boolean).length, 1);
  const started = attempts[results.indexOf(true)];
  const until = started + 7 * 86400000;
  assert.equal((await getOrCreateAccountAccess(db, uid)).trialUntil, until);
  await assertFails(updateDoc(doc(context().firestore(), '_internalAccounts/owner'), {
    'entitlements.trialUntil': deleteField(),
  }));
  assert.equal(await startPremiumTrial(db, uid, until + 1), false);
  const account = (await accountRef(db, uid).get()).data();
  assert.equal(account.trialStartedAt, started);
  assert.equal(account.entitlements.trialUntil, until);
  assert.deepEqual(account.accessHistory.filter(entry => entry.action === 'trial'), [{ action: 'trial', at: started }]);
});

test('only one concurrent Free plan is granted and its receipt survives reinstall and conflicting settings writes', async t => {
  const { initializeApp, deleteApp } = serverRequire('firebase-admin/app');
  const { getFirestore } = serverRequire('firebase-admin/firestore');
  const { claimWeeklyPlan } = await import('../functions/src/premium.js');
  const { getOrCreateAccountAccess } = await import('../functions/src/accountAccess.js');
  const app = initializeApp({ projectId: 'demo-planit-release' }, 'plan-test');
  t.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = 'owner';
  const claim = id => claimWeeklyPlan(db, uid, id);
  const ids = ['device-one', 'device-two'];
  const grants = await Promise.all(ids.map(claim));
  assert.equal(grants.filter(result => result.claimed).length, 1);
  const winner = ids[grants.findIndex(result => result.claimed)];
  const resetAt = grants[ids.indexOf(winner)].resetAt;
  assert.deepEqual(await claim(winner), { claimed: true, resetAt });
  const first = context().firestore();
  await setDoc(doc(first, 'users/owner/global/settings'), { version: 1, lastModified: 1, weeklyPlan: { usedFreePlan: false } });
  await assertFails(updateDoc(doc(first, '_internalAccounts/owner'), { freePlanId: deleteField() }));
  assert.deepEqual(await claim('another'), { claimed: false, resetAt });
  assert.equal((await getOrCreateAccountAccess(db, uid)).freePlanId, winner);
  assert.equal((await claimWeeklyPlan(db, 'other', 'another')).claimed, true);
});

test('two devices share study data and a fresh sign-in retains it after a refund', async t => {
  const { initializeApp, deleteApp } = serverRequire('firebase-admin/app');
  const { getFirestore } = serverRequire('firebase-admin/firestore');
  const { getOrCreateAccountAccess, accountRef } = await import('../functions/src/accountAccess.js');
  const { prepareBilling, syncSubscription } = await import('../functions/src/premium.js');
  const app = initializeApp({ projectId: 'demo-planit-release' }, 'refund-test');
  t.after(() => deleteApp(app));
  const db = getFirestore(app);
  const access = () => getOrCreateAccountAccess(db, 'owner');
  const { publicId } = await access();
  const billingId = await prepareBilling(db, 'owner');
  const now = Date.now();
  const expires = now + 86400000;
  const sync = refunded => syncSubscription(db, accountRef(db, 'owner'), billingId, {
    allowSandbox: true, apiKey: 'emulated', nativeProducts: { app_store: ['monthly'] },
    fetcher: async () => Response.json({
      request_date_ms: now + Number(refunded),
      subscriber: {
        entitlements: { premium: { product_identifier: 'monthly', expires_date: new Date(expires).toISOString() } },
        subscriptions: { monthly: { store: 'app_store', is_sandbox: true, refunded_at: refunded ? new Date().toISOString() : null } },
      },
    }),
  });
  assert.equal(await sync(false), true);
  assert.equal((await access()).premiumUntil, expires);
  const first = context().firestore();
  const second = context().firestore();
  const revision = async () => (await getDoc(doc(first, 'account_security/owner'))).data().accessRevision;
  assert.equal(await revision(), 1);
  await assertFails(updateDoc(doc(first, '_internalAccounts/owner'), { 'entitlements.manualPremiumUntil': 'lifetime' }));
  const settings = 'users/owner/global/settings';
  const block = { key: JSON.stringify(['schedule', 'task']), start: now, end: now + 1800000, pinned: true };
  const global = {
    version: 1, lastModified: now, widgetStyle: 'ocean', appearance: { lesson: 'framed', task: 'plain' },
    weeklyPlan: { usedFreePlan: true, blocks: [block], copies: [{ usedFreePlan: true, blocks: [block] }] },
    focus: { history: [{ id: 'focus', taskId: 'task', start: now - 60000, end: now, duration: 60000 }] },
  };
  const task = { id: 'task', text: 'Example', priority: 'high', estimatedMinutes: 30, reminderMinutes: [15, 60],
    tags: ['project'], subtasks: [{ id: 'part', title: 'Outline', completed: true }] };
  await setDoc(doc(first, settings), global);
  await setDoc(scheduleRef(first), { ...schedule(), tasks: [task] });
  assert.deepEqual((await getDoc(doc(second, settings))).data(), global);
  await updateDoc(doc(second, settings), { version: 2, 'weeklyPlan.blocks': [{ ...block, done: true }] });
  await assertFails(updateDoc(doc(first, settings), { version: 2, weeklyPlan: null }));
  assert.equal(await sync(true), false);
  assert.equal(await revision(), 2);
  const restored = await access();
  assert.equal(restored.publicId, publicId);
  assert.equal(restored.premiumEnded, true);
  assert.equal(restored.premiumUntil, undefined);
  const fresh = context().firestore();
  assert.deepEqual((await getDoc(doc(fresh, settings))).data(), {
    ...global, version: 2, weeklyPlan: { ...global.weeklyPlan, blocks: [{ ...block, done: true }] },
  });
  assert.deepEqual((await getDoc(scheduleRef(fresh))).data().tasks, [task]);
  await assertFails(getDoc(doc(context('other').firestore(), settings)));
  await assertFails(getDoc(scheduleRef(context('other').firestore())));
});

test('simultaneous device reservations cannot overbook storage and expiry preserves objects', async t => {
  const { initializeApp, deleteApp } = serverRequire('firebase-admin/app');
  const { getFirestore } = serverRequire('firebase-admin/firestore');
  const { getStorage } = serverRequire('firebase-admin/storage');
  const { updateAttachmentGrant } = await import('../functions/src/attachmentQuota.js');
  const first = context('quota-owner').storage();
  const second = context('quota-owner').storage();
  const app = initializeApp({ projectId: 'demo-planit-release', storageBucket: ref(first).bucket }, 'grant-test');
  t.after(() => deleteApp(app));
  const db = getFirestore(app);
  const bucket = getStorage(app).bucket();
  const MiB = 1024 * 1024;
  const identity = { uid: 'quota-owner', email_verified: true, auth_time: Math.floor(Date.now() / 1000) };
  const path = id => 'users/quota-owner/attachments/' + id + '/rev/notes.pdf';
  const reserve = (id, size) => updateAttachmentGrant(db, bucket, identity, { action: 'reserve', size, path: path(id) });
  for (const id of ['existing1', 'existing2']) {
    assert.equal((await reserve(id, 15 * MiB)).ok, true);
    await uploadBytes(ref(first, path(id)), new Uint8Array(15 * MiB), { contentType: 'application/pdf' });
  }
  const reservations = await Promise.all([reserve('one', 11 * MiB), reserve('two', 11 * MiB)]);
  const index = reservations.findIndex(result => result.ok);
  assert.notEqual(index, -1);
  assert.equal(reservations[1 - index].error, 'storage_limit_reached');
  const ids = ['one', 'two'];
  const upload = (client, id) => uploadBytes(ref(client, path(id)), new Uint8Array(11 * MiB), { contentType: 'application/pdf' });
  const account = db.doc('_internalAccounts/quota-owner');
  await account.set({ entitlements: { subscriptionUntil: Date.now() + 60000 } });
  assert.equal((await reserve(ids[1 - index], 11 * MiB)).ok, true);
  await Promise.all([upload(first, 'one'), upload(second, 'two')]);
  const listing = async () => {
    const [files] = await bucket.getFiles({ prefix: 'users/quota-owner/attachments/', fields: 'items(name,size),nextPageToken', autoPaginate: false });
    return files.map(item => [item.name, Number(item.size)]).sort();
  };
  const existing = ['existing1', 'existing2'].map(id => [path(id), 15 * MiB]);
  assert.deepEqual(await listing(), [...existing, ...ids.map(id => [path(id), 11 * MiB])]);
  await account.update({ 'entitlements.subscriptionUntil': Date.now() - 1 });
  assert.equal((await reserve('after', 1)).error, 'storage_limit_reached');
  assert.deepEqual((await db.doc('account_security/quota-owner').get()).data().uploads, {});
  assert.equal((await getMetadata(ref(second, path('one')))).size, 11 * MiB);
  assert.equal((await getMetadata(ref(first, path('two')))).size, 11 * MiB);
  await deleteObject(ref(second, path('one')));
  assert.deepEqual(await listing(), [...existing, [path('two'), 11 * MiB]]);
  assert.deepEqual(await reserve('after', 9 * MiB), { ok: true });
});

test('Orbit members page through equal expiry dates, merge active grants and exclude deleted accounts', async t => {
  const { initializeApp, deleteApp } = serverRequire('firebase-admin/app');
  const { getFirestore } = serverRequire('firebase-admin/firestore');
  const { premiumMembers } = await import('../functions/src/premiumMetrics.js');
  const app = initializeApp({ projectId: 'demo-planit-release' }, 'members-test');
  t.after(() => deleteApp(app));
  const db = getFirestore(app);
  const now = Date.now();
  const batch = db.batch();
  const add = (uid, publicId, entitlements, extra = {}) => batch.set(db.doc('_internalAccounts/' + uid),
    { publicId, entitlements, billingId: 'private', ...extra });
  const ids = Array.from('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', letter => 'ACCT-222' + letter);
  ids.forEach((id, i) => add('paid' + i, id, {
    subscriptionUntil: now + 5000, subscriptionStore: 'app_store',
    ...(i === 0 && { manualPremiumUntil: 'lifetime', trialUntil: now }),
  }, { subscriptionStartedAt: now - 5000 }));
  add('trial', 'AAAA-2222', { trialUntil: now + 1000 }, { accessHistory: [{ action: 'trial', at: now - 200 }] });
  add('manual', 'BBBB-3333', { manualPremiumUntil: now + 2000 },
    { accessHistory: [{ action: 'setPremium', at: now - 300 }, { action: 'extendPremium', at: now - 100 }] });
  add('forever', 'CCCC-4444', { manualPremiumUntil: 'lifetime' }, { manualStartedAt: now - 400 });
  add('ended', 'DDDD-5555', { subscriptionUntil: now, trialUntil: now - 100 });
  add('deleted', 'EEEE-6666', { trialUntil: now + 100 });
  batch.set(db.doc('deleted_accounts/deleted'), { serverManaged: true });
  await batch.commit();
  const first = await premiumMembers(db, undefined, now);
  assert.equal(first.items.length, 30);
  assert.equal(first.next.source, 'subscription');
  const second = await premiumMembers(db, first.next, now);
  assert.equal(second.next, null);
  const all = [...first.items, ...second.items];
  assert.deepEqual(all.map(m => m.publicId).sort(), [...ids, 'AAAA-2222', 'BBBB-3333', 'CCCC-4444'].sort());
  assert.deepEqual(all.find(m => m.publicId === ids[0]), { publicId: ids[0], terms: [
    { source: 'subscription', store: 'app_store', startedAt: now - 5000, until: now + 5000 },
    { source: 'lifetime', store: null, startedAt: null, until: 'lifetime' },
  ] });
  assert.deepEqual(all.slice(-3).map(m => m.terms[0].startedAt), [now - 200, now - 300, now - 400]);
  assert.doesNotMatch(JSON.stringify([first, second]), /private|paid\d|EEEE-6666/);
});

test('owner metrics separate successful drafts, failed requests, reports and provider charges', async t => {
  const { initializeApp, deleteApp } = serverRequire('firebase-admin/app');
  const { getFirestore } = serverRequire('firebase-admin/firestore');
  const { premiumMetrics, recordAssistantUsage } = await import('../functions/src/premiumMetrics.js');
  const app = initializeApp({ projectId: 'demo-planit-release' }, 'metrics-test');
  t.after(() => deleteApp(app));
  const db = getFirestore(app);
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  const collection = db.collection('_internalTaskAssistant');
  await db.doc('_internalAccounts/paid').set({
    firstPurchaseAt: now - 86400000, entitlements: { subscriptionUsed: true, subscriptionUntil: now + 5000 },
  });
  await db.doc('_internalAdministration/billingCursor').set({
    after: 'private-billing-id', checkedAt: now - 60000, failures: 2, checked: 19,
  });
  await db.doc('_internalAccounts/trial').set({ entitlements: { trialUntil: now + 5000 }, billingFailureAt: now });
  await collection.doc('usage-' + day).set({ billedMicros: 900 });
  await collection.doc('reported').set({ reportedAt: now, reason: 'unsafe', tier: 'free', taskCount: 1, private: 'hidden' });
  await db.runTransaction(async tx => {
    recordAssistantUsage(tx, collection, { now, tier: 'free', demo: true, success: true,
      taskCount: 2, usage: { estimatedMicros: 0 } });
    recordAssistantUsage(tx, collection, { now, tier: 'premium', demo: false, success: false, taskCount: 0, usage: null });
  });
  const metrics = await premiumMetrics(db, now);
  for (const key of ['active', 'trials', 'started', 'conversions', 'recent', 'failures', 'billedDays', 'billedRequests']) {
    assert.equal(metrics[key], 1, key);
  }
  assert.equal(metrics.billedMicros, 900);
  assert.deepEqual(metrics.reconciliation, { checkedAt: now - 60000, failures: 2, checked: 19 });
  await db.doc('_internalAccounts/paid').update({ firstPurchaseAt: now - 30 * 86400000 });
  const older = await premiumMetrics(db, now);
  assert.equal(older.recent, 0);
  assert.equal(older.conversions, 1);
  assert.equal(metrics.maxTasks, 5);
  assert.equal(metrics.unmatchedCharges, false);
  assert.equal(metrics.totals.estimatedMicros, 0);
  assert.equal(metrics.totals.successes, 1);
  assert.equal(metrics.totals.unknown, 1);
  assert.equal(metrics.totals.tasks, 2);
  assert.equal(metrics.reports[0].reason, 'unsafe');
  assert.equal(JSON.stringify(metrics).includes('hidden'), false);
  const previous = collection.doc('usage-' + new Date(now - 86400000).toISOString().slice(0, 10));
  await previous.set({ billedMicros: 0, demo: 1 });
  assert.equal((await premiumMetrics(db, now)).unmatchedCharges, false);
  await previous.update({ billedMicros: 350 });
  const inconsistent = await premiumMetrics(db, now);
  assert.equal(inconsistent.unmatchedCharges, true);
  assert.equal(inconsistent.billedMicros, 1250);
  assert.equal(inconsistent.billedRequests, 1);
});

test('only one concurrent Paddle checkout is reserved and no client can read or clear the reservation', async t => {
  const { initializeApp, deleteApp } = serverRequire('firebase-admin/app');
  const { getFirestore } = serverRequire('firebase-admin/firestore');
  const { getOrCreateAccountAccess } = await import('../functions/src/accountAccess.js');
  const { closeCheckout, prepareBilling, reserveCheckout, startPremiumTrial } = await import('../functions/src/premium.js');
  const app = initializeApp({ projectId: 'demo-planit-release' }, 'web-billing-test');
  t.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = 'owner';
  await getOrCreateAccountAccess(db, uid);
  const billingId = await prepareBilling(db, uid);
  const results = await Promise.all([reserveCheckout(db, uid, billingId), reserveCheckout(db, uid, billingId)]);
  assert.equal(results.filter(result => result.pending === true).length, 1);
  const checkout = results.find(result => result.checkoutId);
  assert.equal(checkout.billingId, billingId);
  const ref = doc(context().firestore(), '_internalAccounts/owner');
  await assertFails(getDoc(ref));
  await assertFails(updateDoc(ref, { webCheckoutId: null, webCheckoutUntil: 0 }));
  await closeCheckout(db, uid, checkout.checkoutId);
  const retry = await reserveCheckout(db, uid, billingId);
  assert.ok(retry.checkoutId);
  await closeCheckout(db, uid, retry.checkoutId);
  assert.equal(await startPremiumTrial(db, uid), true);
  const upgrade = () => reserveCheckout(db, uid, billingId, Date.now(), 'paddle');
  const upgrades = await Promise.all([upgrade(), upgrade()]);
  assert.equal(upgrades.filter(result => result.pending).length, 1);
  assert.equal(upgrades.filter(result => result.checkoutId).length, 1);
  const access = await getOrCreateAccountAccess(db, uid);
  assert.equal(access.premiumUntil, access.trialUntil);
  assert.ok(access.webCheckoutUntil > Date.now());
});

test('live codes grant filtered reads only, fan out versions and revoke without copying schedules', async t => {
  const { initializeApp, deleteApp } = serverRequire('firebase-admin/app');
  const { getFirestore } = serverRequire('firebase-admin/firestore');
  const { liveOperation, updateLiveSchedule, notifyLiveFollowers, resolveLiveReference } =
    await import('../functions/src/liveSchedules.js');
  const { scheduleChannels } = await import('../functions/src/scheduleSync.js');
  const app = initializeApp({ projectId: 'demo-planit-release' });
  t.after(() => deleteApp(app));
  const db = getFirestore(app);
  const owner = context().firestore();
  const other = context('other').firestore();
  const guest = environment.unauthenticatedContext().firestore();
  const source = db.doc('users/owner/schedules/schedule');
  const publish = allowTasks => liveOperation(db, 'owner', { action: 'publish', scheduleId: 'schedule', allowTasks });
  const stop = code => liveOperation(db, 'owner', { action: 'stop', scheduleId: 'schedule', code });
  const follow = (code, includeTasks) => liveOperation(db, 'other', { action: 'follow', code, includeTasks });
  const read = (code, includeTasks) => liveOperation(db, 'other', { action: 'read', code, includeTasks });
  const notify = async code => notifyLiveFollowers.run({ params: { code },
    data: { before: { exists: true }, after: await db.doc('live_updates/' + code).get() } });
  await setDoc(scheduleRef(owner), {
    ...schedule(), repeat: 1, duration: 45, start_time: '08:00',
    subjects: [{ id: 'math', name: 'Math', note: 'SECRET' }], schedule: [{ week1: ['math'] }],
    teachers: [{ id: 'a', name: 'Taylor', phone: 'SECRET' }],
    tasks: [{ id: 'one', text: 'Page 14', attachments: ['SECRET'], reminderMinutes: [15],
      lessonRef: { scheduleId: 'schedule', date: '2027-01-04' } },
    { id: 'two', text: 'SECRET', isDeleted: true }, { id: 'three', text: 'SECRET', template: true }],
    links: [{ id: 'link', url: 'https://example.com/SECRET' }],
  });
  const first = await publish(false);
  assert.deepEqual(await publish(true), first);
  assert.match(first.code, /^LIVE[A-F0-9]{28}$/);
  assert.equal(await liveOperation(db, null, { action: 'read', code: first.code }), null);
  assert.equal(await liveOperation(db, null, { action: 'follow', code: first.code }), null);
  assert.equal((await read(first.code, true)).scheduleData, undefined);
  assert.equal((await follow(first.code, true)).includeTasks, false);
  assert.equal((await read(first.code, true)).scheduleData.tasks, undefined);
  assert.equal(await liveOperation(db, 'other', { action: 'stop', scheduleId: 'schedule', code: first.code }), null);
  assert.equal(await liveOperation(db, 'owner', { action: 'follow', code: first.code }), null);
  const preview = () => liveOperation(db, null, { action: 'preview', code: first.code, includeTasks: true });
  assert.equal(await preview(), null);
  const policy = requireApproval => liveOperation(db, 'owner', {
    action: 'policy', scheduleId: 'schedule', code: first.code, requireSignIn: false, requireApproval,
  });
  await policy(false);
  await assertSucceeds(getDoc(doc(guest, 'live_updates/' + first.code)));
  const visible = await preview();
  assert.equal(visible.scheduleData.name, 'Private timetable');
  assert.equal(visible.scheduleData.tasks, undefined);
  assert.equal(JSON.stringify(visible).includes('SECRET'), false);
  assert.equal((await policy(true)).requireSignIn, true);
  assert.equal(await preview(), null);
  await assertFails(getDoc(doc(guest, 'live_updates/' + first.code)));
  await stop(first.code);
  await notify(first.code);
  assert.equal(await read(first.code, true), null);
  assert.equal(await follow(first.code, true), null);

  const { code } = await publish(true);
  assert.notEqual(code, first.code);
  const signal = 'live_updates/' + code;
  await assertFails(getDoc(doc(guest, signal)));
  await assertFails(getDoc(doc(context('other', false).firestore(), signal)));
  assert.deepEqual((await getDoc(doc(other, signal))).data(), { version: 1 });
  await assertFails(getDocs(collection(guest, 'live_updates')));
  await assertFails(setDoc(doc(other, signal), { version: 9 }));
  await assertFails(getDoc(doc(other, '_liveCodes/' + code)));
  await assertFails(getDoc(doc(other, 'users/owner/liveShares/schedule')));
  await assertFails(getDoc(scheduleRef(other)));
  await assertFails(updateDoc(scheduleRef(other), { version: 2, name: 'Changed' }));
  const classes = await follow(code, false);
  assert.equal((await resolveLiveReference(db, 'other', classes)).tasks, undefined);
  const pointer = await follow(code, true);
  assert.equal(pointer.id, classes.id);
  assert.deepEqual(await follow(code, true), pointer);
  const path = 'users/other/schedules/' + pointer.id;
  const ref = doc(other, path);
  const stored = (await getDoc(ref)).data();
  assert.deepEqual(Object.keys(stored).sort(), ['allowTasks', 'includeTasks', 'lastModified', 'liveCode', 'sourceVersion', 'version']);
  await assertFails(updateDoc(ref, { version: stored.version + 1, includeTasks: false }));
  await assertFails(setDoc(ref, schedule(stored.version + 1)));
  await assertFails(setDoc(doc(other, 'users/other/schedules/fake'), stored));
  const displayed = await resolveLiveReference(db, 'other', pointer);
  assert.deepEqual(displayed.tasks.map(item => item.text), ['Page 14']);
  assert.equal(displayed.tasks[0].lessonRef.scheduleId, pointer.id);
  assert.equal(displayed.tasks[0].reminderMinutes, undefined);
  assert.ok(!JSON.stringify(displayed).includes('SECRET'));
  const write = async patch => {
    const before = await source.get();
    await source.update(patch);
    const after = await source.get();
    await updateLiveSchedule.run({ params: { userId: 'owner', scheduleId: 'schedule' },
      time: new Date().toISOString(), data: { before, after } });
    await notify(code);
  };
  await write({ version: 2, name: 'New timetable' });
  await notify(code);
  const updated = (await getDoc(ref)).data();
  assert.equal(updated.version, stored.version + 1);
  assert.ok(scheduleChannels(stored, updated).includes('widget'));
  assert.equal((await resolveLiveReference(db, 'other', { id: pointer.id, ...updated })).name, 'New timetable');
  const mine = { id: 'mine', text: 'Mine' };
  await assertFails(updateDoc(ref, { version: updated.version + 1, tasks: [mine], includeTasks: false }));
  const progress = [{ id: 'one', completedAt: 1 }];
  await assertSucceeds(updateDoc(ref, { version: updated.version + 1, tasks: [mine], completedOwnerTasks: progress }));
  const withOwn = (await getDoc(ref)).data();
  const shown = (await resolveLiveReference(db, 'other', { id: pointer.id, ...withOwn })).tasks;
  assert.deepEqual(shown.map(item => [item.text, item.completed === true]), [['Page 14', true], ['Mine', false]]);
  assert.equal((await source.get()).data().tasks[0].completed, undefined, 'the owner never sees the follower’s progress');
  const kept = await follow(code, false);
  assert.deepEqual([kept.tasks, kept.completedOwnerTasks], [[mine], progress], 'the server keeps the follower’s fields');
  await liveOperation(db, 'other', { action: 'unfollow', code });
  assert.equal((await getDoc(ref)).data().isDeleted, true);
  assert.equal((await follow(code, false)).id, pointer.id);
  await write({ version: 3, isDeleted: true });
  assert.equal(await read(code, true), null);
  assert.equal((await getDoc(ref)).data().isDeleted, true);
  assert.equal((await getDoc(doc(other, signal))).exists(), false);
});

test('live edits serialize concurrent editors, protect private data and keep server-only backups and attribution', async t => {
  const { initializeApp, deleteApp } = serverRequire('firebase-admin/app');
  const { getFirestore } = serverRequire('firebase-admin/firestore');
  const { liveOperation, updateLiveSchedule } = await import('../functions/src/liveSchedules.js');
  const app = initializeApp({ projectId: 'demo-planit-release' });
  t.after(() => deleteApp(app));
  const db = getFirestore(app);
  const owner = context().firestore();
  const editor = context('editor').firestore();
  const source = db.doc('users/owner/schedules/schedule');
  const member = id => db.doc('users/owner/liveShares/schedule/liveMembers/' + id);
  const tasks = [{ id: 'a', text: 'SECRET', completed: true,
    lessonRef: { scheduleId: 'schedule', dayIndex: 0, weekKey: 'week1', lessonIndex: 0, subjectId: 'a', date: '2027-01-04' } }];
  const original = [{ week1: [{ subjectId: 'a', note: 'SECRET' }, 'b'] }];
  await setDoc(scheduleRef(owner), {
    ...schedule(), repeat: 1, duration: 45, start_time: '08:00', tasks,
    subjects: [{ id: 'a', name: 'Arts', note: 'SECRET' }, { id: 'b', name: 'Biology' }], schedule: original,
    dateLessons: [{ date: '2027-01-05', lessons: [null, { subjectId: 'a', startTime: '15:00', endTime: '16:00' }] }],
  });
  const { code } = await liveOperation(db, 'owner', { action: 'publish', scheduleId: 'schedule', allowTasks: true });
  const run = (id, action, options) => liveOperation(db, id, { code, action, ...options });
  const decide = async (id, action, actor = 'owner') =>
    run(actor, action, { memberId: id, revision: (await member(id).get()).get('revision') });
  const feed = id => run(id, 'collaboration');
  const target = { sourceVersion: 1, week: 1, dayIndex: 0, index: 0 };
  const edit = { ...target, values: { room: 'A1' } };
  assert.equal(await run('outsider', 'requestEdit', { memberId: 'owner' }), null);
  assert.equal(await run('outsider', 'updateClass', { ...edit, uid: 'owner' }), null);
  const pointer = await run('editor', 'follow');
  const pointerRef = doc(editor, 'users/editor/schedules/' + pointer.id);
  await assertFails(updateDoc(pointerRef, { version: 2, editAccess: 'editor' }));
  await assertFails(setDoc(doc(editor, member('editor').path), { editAccess: 'editor' }, { merge: true }));
  await assertFails(updateDoc(doc(owner, member('editor').path), { editAccess: 'editor' }));
  await assertFails(updateDoc(scheduleRef(editor), { version: 2, schedule: [] }));
  assert.equal(await feed('editor'), null);
  assert.equal(await decide('editor', 'grantEdit', 'editor'), null);
  const revision = (await member('editor').get()).get('revision');
  await run('editor', 'requestEdit');
  const request = await db.doc('users/owner/notifications/' + (await member('editor').get()).get('notificationId')).get();
  assert.equal(request.get('edit'), true);
  assert.equal(request.get('code'), code);
  await run('editor', 'follow', { includeTasks: true });
  assert.ok((await request.ref.get()).exists);
  assert.equal((await getDoc(pointerRef)).data().editAccess, 'requested');
  assert.equal(await run('editor', 'updateClass', edit), null);
  await assert.rejects(run('owner', 'grantEdit', { memberId: 'editor', revision }), /stale_version/);
  await decide('editor', 'denyEdit');
  assert.equal((await request.ref.get()).exists, false);
  assert.equal((await db.collection('users/editor/notifications').get()).docs[0].get('decision'), 'declined');
  await run('editor', 'unfollow');
  await run('editor', 'follow');
  await assert.rejects(run('editor', 'requestEdit'), /limit_reached/);
  await decide('editor', 'grantEdit');
  const publicId = (await member('editor').get()).get('publicId');
  assert.equal((await getDoc(pointerRef)).data().editAccess, 'editor');
  assert.equal((await run('editor', 'follow', { includeTasks: true })).editAccess, 'editor');
  assert.equal((await run('editor', 'follow', { includeTasks: false })).editAccess, 'editor');
  await run('second', 'follow');
  await decide('second', 'grantEdit');
  const secondId = (await member('second').get()).get('publicId');
  assert.notEqual(secondId, publicId);
  const security = db.doc('account_security/editor');
  await security.set({ restrictedUntil: Date.now() + 30000, minAuthTime: 0 });
  assert.equal(await run('editor', 'updateClass', edit), null);
  await security.set({ minAuthTime: 200 });
  assert.equal(await liveOperation(db, 'editor', { code, action: 'updateClass', ...edit }, { identity: { auth_time: 100 } }), null);
  await security.delete();
  for (const values of [{ note: 'bad' }, { room: 'A', tasks: [] }, { subjectId: 'unknown' },
    { startTime: '99:00', endTime: '00:00' }, { startTime: '08:45', endTime: '10:30' }, {}]) {
    await assert.rejects(run('editor', 'updateClass', { ...target, values }), /invalid_class/);
  }
  await assert.rejects(run('editor', 'deleteClass', target), /protected_class/);
  await assert.rejects(run('editor', 'updateClass', { ...target, values: { subjectId: 'b' } }), /protected_class/);
  assert.equal((await feed('owner')).backups.length, 0);
  const manual = await run('editor', 'createBackup', { sourceVersion: 1 });
  const before = await source.get();
  const writes = await Promise.allSettled([
    run('editor', 'updateClass', edit),
    run('second', 'updateClass', { ...edit, values: { room: 'B2' } }),
  ]);
  assert.equal(writes.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(writes.find(result => result.status === 'rejected').reason.message, 'stale_version');
  const winner = writes[0].status === 'fulfilled' ? 'editor' : 'second';
  const result = writes.find(item => item.status === 'fulfilled').value;
  assert.equal(result.sourceVersion, 2);
  assert.ok(!JSON.stringify(result).includes('SECRET'));
  const after = await source.get();
  assert.equal(after.get('schedule')[0].week1[0].note, 'SECRET');
  assert.deepEqual(after.get('tasks'), tasks);
  const trigger = (before, after) => updateLiveSchedule.run({ params: { userId: 'owner', scheduleId: 'schedule' },
    time: new Date().toISOString(), data: { before, after } });
  await trigger(before, after);
  await trigger(before, after);
  const history = await feed('owner');
  assert.equal(history.events.filter(item => item.version === 2).length, 1);
  const saved = history.events.find(item => item.id === 'v2');
  assert.equal(saved.actor, winner === 'editor' ? publicId : secondId);
  assert.equal(saved.action, 'updateClass');
  assert.match(saved.detail, /Arts.*→.*(A1|B2)/);
  assert.ok(!JSON.stringify(history).includes('SECRET'));
  assert.equal(history.backups.length, 2);
  const automatic = history.backups.find(item => item.automatic);
  assert.equal(automatic.version, 1);
  const root = source.path + '/liveHistory/' + code;
  for (const path of [root, root + '/events/v2', root + '/backups/' + manual.backupId]) {
    assert.ok(!JSON.stringify((await db.doc(path).get()).data()).includes('SECRET'));
    for (const client of [owner, editor]) {
      await assertFails(getDoc(doc(client, path)));
      await assertFails(setDoc(doc(client, path), { actor: 'forged' }));
      await assertFails(deleteDoc(doc(client, path)));
    }
  }
  const restore = { backupId: automatic.id, sourceVersion: 2 };
  await assert.rejects(run('editor', 'deleteBackup', restore), /not_found/);
  await assert.rejects(run(winner === 'editor' ? 'second' : 'editor', 'restoreBackup', restore), /backup_unavailable/);
  assert.equal((await run(winner, 'restoreBackup', restore)).sourceVersion, 3);
  await assert.rejects(run('owner', 'restoreBackup', restore), /stale_version/);
  assert.deepEqual((await source.get()).get('schedule'), original);
  const values = { subjectId: 'a', startTime: '12:30', endTime: '13:15', type: 'Lab' };
  await run('editor', 'addClass', { sourceVersion: 3, week: 1, dayIndex: 0, values });
  await run('editor', 'deleteClass', { ...target, index: 2, sourceVersion: 4 });
  await run('second', 'updateClass', { ...target, date: '2027-01-05', dayIndex: 1, index: 1, sourceVersion: 5, values: { room: '12' } });
  assert.equal((await source.get()).get('dateLessons')[0].lessons[1].room, '12');
  await run('owner', 'restoreBackup', { sourceVersion: 6, backupId: manual.backupId });
  assert.equal((await source.get()).get('dateLessons')[0].lessons[1].room, undefined);
  assert.deepEqual((await source.get()).get('tasks'), tasks);
  await run('owner', 'deleteBackup', { sourceVersion: 7, backupId: manual.backupId });
  assert.equal((await db.doc(root + '/backups/' + manual.backupId).get()).exists, false);
  const prior = await source.get();
  await source.update({ version: 8, schedule: [{ week1: [...original[0].week1, 'a'] }] });
  await trigger(prior, await source.get());
  const ownerEvent = (await feed('owner')).events.find(item => item.id === 'v8');
  assert.equal(ownerEvent.actor, 'owner');
  assert.deepEqual(ownerEvent.counts, { added: 1, changed: 0, removed: 0 });
  await decide('editor', 'revokeEdit');
  assert.equal((await getDoc(pointerRef)).data().editAccess, undefined);
  assert.equal(await run('editor', 'updateClass', { ...edit, sourceVersion: 8 }), null);
  assert.equal(await feed('editor'), null);
  await decide('second', 'block');
  assert.equal(await feed('second'), null);
  assert.equal(await run('second', 'updateClass', { ...edit, sourceVersion: 8 }), null);
  assert.equal((await source.get()).get('version'), 8);
  const archive = (uid, action, options) => liveOperation(db, uid, { action, scheduleId: 'schedule', ...options });
  assert.equal(await archive('owner', 'collaboration'), null);
  await run('owner', 'stop', { scheduleId: 'schedule' });
  assert.equal(await feed('owner'), null);
  const closed = await archive('owner', 'collaboration');
  assert.equal(closed.archiveCode, code);
  assert.equal(closed.archives.length, 1);
  assert.ok(closed.events.some(item => item.action === 'revokeEdit'));
  const recovery = { sourceVersion: 8, archiveCode: code, backupId: automatic.id };
  assert.equal(await archive('editor', 'restoreBackup', recovery), null);
  assert.equal((await archive('editor', 'collaboration')).backups.length, 0);
  assert.equal((await archive('owner', 'restoreBackup', recovery)).sourceVersion, 9);
  assert.deepEqual((await source.get()).get('schedule'), original);
  assert.equal((await db.doc('_liveCodes/' + code).get()).exists, false);
  const next = await liveOperation(db, 'owner', { action: 'publish', scheduleId: 'schedule' });
  assert.notEqual(next.code, code);
  assert.equal(await archive('owner', 'restoreBackup', { ...recovery, sourceVersion: 9 }), null);
  const fresh = await run('owner', 'collaboration', { code: next.code });
  assert.deepEqual(fresh.events, []);
  assert.deepEqual(fresh.backups, []);
  const joined = await run('editor', 'follow', { code: next.code });
  assert.equal(joined.editAccess, undefined);
  assert.equal(await run('editor', 'updateClass', { code: next.code, ...edit, sourceVersion: 9 }), null);
});

test('the live lesson editor applies slots, series, catalogs and dated overrides without exposing owner fields', async t => {
  const { initializeApp, deleteApp } = serverRequire('firebase-admin/app');
  const { getFirestore } = serverRequire('firebase-admin/firestore');
  const { liveOperation } = await import('../functions/src/liveSchedules.js');
  const app = initializeApp({ projectId: 'demo-planit-release' });
  t.after(() => deleteApp(app));
  const db = getFirestore(app);
  const source = db.doc('users/owner/schedules/schedule');
  const selection = { mode: 'all', weeks: [1, 2] };
  const arts = { subjectId: 'a', timeMode: 'slot', slotNumber: 1 };
  const original = { ...arts, recurrence: { id: 'series', ...selection } };
  const tasks = [{ id: 'task', text: 'PRIVATE', lessonRef: {
    scheduleId: 'schedule', dayIndex: 0, weekKey: 'week1', lessonIndex: 0, subjectId: 'a', seriesId: 'series',
  } }];
  const timing = { duration: 45, start_time: '08:00', slotDurations: [45, 45, 45], breaks: [5, 5] };
  const date = '2027-01-05';
  await source.set({ ...schedule(), ...timing, starting_week: '2027-01-04', repeat: 2, tasks,
    subjects: [{ id: 'a', name: 'Arts', note: 'PRIVATE' }],
    schedule: [{
      week1: [{ ...original, room: '101', attachments: [{ fileId: 'PRIVATE' }] }],
      week2: [{ ...original, room: '102', note: 'PRIVATE', links: ['PRIVATE'] }],
    }], dateLessons: [{ date, lessons: [null, { ...arts, note: 'PRIVATE' }] }],
  });
  const { code } = await liveOperation(db, 'owner', { action: 'publish', scheduleId: 'schedule' });
  const run = (action, options) => liveOperation(db, 'editor', { action, code, ...options });
  const grant = async editPermissions => {
    const member = await db.doc('users/owner/liveShares/schedule/liveMembers/editor').get();
    return liveOperation(db, 'owner', { action: 'setEditPermissions', code, memberId: 'editor',
      revision: member.get('revision'), editPermissions });
  };
  const save = (sourceVersion, edit, target = {}) => run('updateClass', {
    dayIndex: 0, week: 1, index: 0, sourceVersion, edit, ...target,
  });
  const add = (sourceVersion, edit) => run('addClass', { dayIndex: 0, week: 1, sourceVersion, edit });
  await run('follow');
  await grant(['addClass']);
  const lab = { subjectId: 'b', timeMode: 'slot', slotNumber: 2, teachers: ['teacher'] };
  const catalog = { subjects: [{ id: 'b', name: 'Biology' }], teachers: [{ id: 'teacher', name: 'Lee' }] };
  assert.equal(await add(1, { lesson: lab, catalog: { ...catalog, subjects: [{ id: 'a', name: 'Changed' }] } }), null);
  const added = await add(1, { lesson: lab, catalog, slotNumbers: [2, 3], selection });
  assert.equal(added.sourceVersion, 2);
  assert.ok(!JSON.stringify(added).includes('PRIVATE'));
  const both = added.scheduleData.schedule[0];
  for (const list of [both.week1, both.week2]) assert.deepEqual(list.map(item => item.slotNumber), [1, 2, 3]);
  assert.equal(both.week1[1].recurrence.id, both.week2[1].recurrence.id);
  assert.notEqual(both.week1[1].recurrence.id, both.week1[2].recurrence.id);
  assert.equal(await add(2, { lesson: arts, conflictActions: { 1: 'replace' } }), null);
  await grant(['updateClass']);
  for (const unsafe of [{ note: 'no' }, { recurrence: { id: 'forged' } }, { attachments: [] }, { links: [] },
    { reminder: {} }, { teachers: ['missing'] }, { gradient: 'missing' }]) {
    await assert.rejects(save(2, { lesson: { ...arts, ...unsafe } }), /invalid_class/);
  }
  assert.equal(await save(2, { lesson: { ...arts, timeMode: 'slot', slotNumber: 2 }, conflictActions: { 2: 'overlap' } }), null);
  const edited = await save(2, { lesson: { ...arts, room: '101', type: 'Seminar' }, editScope: 'series',
    unchangedFields: ['room'], selection });
  assert.equal(edited.sourceVersion, 3);
  const saved = (await source.get()).data();
  assert.deepEqual(saved.tasks, tasks);
  assert.equal(saved.schedule[0].week1[0].attachments[0].fileId, 'PRIVATE');
  assert.equal(saved.schedule[0].week2[0].note, 'PRIVATE');
  assert.equal(saved.schedule[0].week2[0].room, '102');
  assert.equal(saved.schedule[0].week2[0].type, 'Seminar');
  assert.ok(!JSON.stringify(edited).includes('PRIVATE'));
  const renamed = await save(3, { catalog: { subjects: [{ id: 'a', name: 'Art history' }] } });
  assert.equal(renamed.scheduleData.subjects[0].name, 'Art history');
  assert.equal((await source.get()).get('subjects')[0].note, 'PRIVATE');
  await grant(['changeTime']);
  const dated = { date, dayIndex: 1, week: 1, index: 1 };
  assert.equal(await save(4, { lesson: { ...arts, room: 'New' } }, dated), null);
  const moved = await save(4, { lesson: { ...arts, slotNumber: 2 }, editScope: 'week' }, dated);
  assert.equal(moved.scheduleData.dateLessons[0].lessons[0], null);
  assert.equal(moved.scheduleData.dateLessons[0].lessons[1].slotNumber, 2);
  assert.equal((await source.get()).get('dateLessons')[0].lessons[1].note, 'PRIVATE');
  const retimed = await save(5, { timing: { ...timing, start_time: '08:15' } });
  assert.equal(retimed.scheduleData.start_time, '08:15');
  await grant(['deleteClass']);
  const remove = index => run('deleteClass', { dayIndex: 0, week: 1, index, sourceVersion: 6, edit: { editScope: 'series' } });
  await assert.rejects(remove(0), /protected_class/);
  const removed = await remove(1);
  for (const list of Object.values(removed.scheduleData.schedule[0])) assert.deepEqual(list.map(item => item.slotNumber), [1, 3]);
  assert.deepEqual((await source.get()).get('tasks'), tasks);
  await grant(['changeTime']);
  const swap = { lesson: { ...arts, type: 'Seminar', room: '101', slotNumber: 3 },
    selection, editScope: 'week', slotNumbers: [3], conflictActions: { 3: 'swap' } };
  assert.equal((await save(7, swap)).sourceVersion, 8);
  const swapped = (await source.get()).data();
  assert.equal(swapped.schedule[0].week1[1].attachments[0].fileId, 'PRIVATE');
  assert.equal(swapped.schedule[0].week2[0].slotNumber, 1);
  assert.equal(swapped.tasks[0].lessonRef.lessonIndex, 1);
  assert.equal(swapped.tasks[0].lessonRef.seriesId, swapped.schedule[0].week1[1].recurrence.id);
  await grant(['addClass', 'deleteClass']);
  const beside = { lesson: { ...lab, slotNumber: 3 }, selection: { mode: 'selected', weeks: [1] } };
  await assert.rejects(add(8, { ...beside, conflictActions: { 3: 'replace' } }), /protected_class/);
  const overlap = await add(8, { ...beside, conflictActions: { 3: 'overlap' } });
  assert.deepEqual(overlap.scheduleData.schedule[0].week1.map(item => item.slotNumber), [1, 3, 3]);
  assert.ok(!JSON.stringify(overlap).includes('PRIVATE'));
});

test('live permissions apply per member and per changed field, independently of private tasks', async t => {
  const { initializeApp, deleteApp } = serverRequire('firebase-admin/app');
  const { getFirestore } = serverRequire('firebase-admin/firestore');
  const { liveOperation } = await import('../functions/src/liveSchedules.js');
  const app = initializeApp({ projectId: 'demo-planit-release' });
  t.after(() => deleteApp(app));
  const db = getFirestore(app);
  const source = db.doc('users/owner/schedules/schedule');
  await source.set({ ...schedule(), duration: 45, start_time: '08:00', repeat: 1,
    subjects: [{ id: 'a', name: 'Arts' }, { id: 'b', name: 'Biology' }], schedule: [{ week1: ['a'] }] });
  const { code } = await liveOperation(db, 'owner', { action: 'publish', scheduleId: 'schedule', allowTasks: true });
  const run = (action, body, uid = 'editor') => liveOperation(db, uid, { action, code, ...body });
  const member = db.doc('users/owner/liveShares/schedule/liveMembers/editor');
  const decide = async (editPermissions, action = 'setEditPermissions') =>
    run(action, { memberId: 'editor', revision: (await member.get()).get('revision'), editPermissions }, 'owner');
  const pointer = await run('follow');
  const subscription = doc(context('editor').firestore(), 'users/editor/schedules/' + pointer.id);
  const current = async () => (await getDoc(subscription)).data();
  const revision = (await member.get()).get('revision');
  for (const invalid of [undefined, null, [], 'addClass', ['addClass', 'addClass'], ['admin'], ['undoEdit'], ['createBackup']]) {
    assert.equal(await decide(invalid), null);
  }
  assert.equal(await decide(['changeTime'], 'grantEdit'), null);
  assert.equal(await run('setEditPermissions', { memberId: 'editor', revision, editPermissions: ['addClass'] }), null);
  assert.equal((await current()).editAccess, undefined);
  await decide(['changeTime']);
  await assert.rejects(run('setEditPermissions', { memberId: 'editor', revision, editPermissions: ['addClass'] }, 'owner'), /stale_version/);
  assert.equal(await decide(undefined, 'grantEdit'), null);
  const restricted = await current();
  assert.equal(restricted.editAccess, 'editor');
  assert.deepEqual(restricted.editPermissions, ['changeTime']);
  const version = restricted.version + 1;
  await assertFails(updateDoc(subscription, { version, editPermissions: ['addClass'] }));
  await assertFails(updateDoc(subscription, { version, editPermissions: deleteField() }));
  const tasks = [{ id: 'private', text: 'Bring a pencil' }];
  await assertSucceeds(updateDoc(subscription, { version, tasks }));
  const changed = await run('follow', { includeTasks: true, editPermissions: ['deleteClass'] });
  assert.deepEqual(changed.tasks, tasks);
  assert.deepEqual(changed.editPermissions, ['changeTime']);
  assert.deepEqual((await member.get()).get('editPermissions'), ['changeTime']);

  const target = { dayIndex: 0, week: 1, index: 0 };
  const time = { startTime: '09:00', endTime: '09:45' };
  const details = { subjectId: 'b', room: 'A1', type: 'Lab', building: 'Campus' };
  const update = (sourceVersion, values) => run('updateClass', { ...target, sourceVersion, values });
  const add = sourceVersion => run('addClass', { dayIndex: 0, week: 1, sourceVersion, values: { ...details, ...time } });
  assert.equal(await add(1), null);
  assert.equal(await run('deleteClass', { ...target, sourceVersion: 1 }), null);
  assert.equal(await update(1, details), null);
  assert.equal(await update(1, { ...time, room: 'A1' }), null);
  assert.equal((await update(1, time)).sourceVersion, 2);
  assert.equal(await run('collaboration', { editPermissions: ['history'] }), null);
  assert.equal(await run('createBackup', { sourceVersion: 2 }), null);
  await decide(['updateClass', 'history']);
  const page = await run('collaboration');
  const backup = { backupId: page.backups[0].id, sourceVersion: 2 };
  assert.equal(page.backups[0].canRestore, false);
  assert.equal(await run('restoreBackup', backup), null);
  assert.equal(await run('createBackup', { sourceVersion: 2 }), null);
  assert.equal(await update(2, { ...details, startTime: '09:15', endTime: '10:00' }), null);
  assert.equal(page.events.filter(event => event.action === 'grantEdit').length, 1);
  assert.equal(page.events.filter(event => event.action === 'setEditPermissions').length, 1);
  await decide(['history', 'undoEdit', 'createBackup']);
  assert.equal((await run('collaboration')).backups[0].canRestore, true);
  assert.ok((await run('createBackup', { sourceVersion: 2 })).backupId);
  assert.equal((await run('restoreBackup', backup)).sourceVersion, 3);
  assert.equal(await update(3, details), null);
  await decide(['updateClass']);
  assert.equal((await update(3, details)).sourceVersion, 4);
  await decide(['addClass']);
  assert.equal((await add(4)).sourceVersion, 5);
  const remove = { ...target, index: 1, sourceVersion: 5 };
  assert.equal(await run('deleteClass', remove), null);
  await decide(['deleteClass']);
  assert.equal((await run('deleteClass', remove)).sourceVersion, 6);
  assert.equal((await source.get()).get('tasks'), undefined);
  await decide(undefined, 'revokeEdit');
  assert.equal((await member.get()).get('editPermissions'), undefined);
  assert.equal((await current()).editPermissions, undefined);
  assert.deepEqual((await current()).tasks, tasks);
  assert.equal(await add(6), null);
  await decide(['addClass']);
  await decide(undefined, 'block');
  assert.equal((await member.get()).get('editPermissions'), undefined);
  assert.equal((await current()).editPermissions, undefined);
  assert.equal(await add(6), null);
  await decide(undefined, 'unblock');
  const again = await run('follow');
  assert.equal(again.editAccess, undefined);
  assert.equal(again.editPermissions, undefined);
});

test('live deletions have no daily quota and still protect task references and the last class', async t => {
  const { initializeApp, deleteApp } = serverRequire('firebase-admin/app');
  const { getFirestore } = serverRequire('firebase-admin/firestore');
  const { liveOperation } = await import('../functions/src/liveSchedules.js');
  const app = initializeApp({ projectId: 'demo-planit-release' });
  t.after(() => deleteApp(app));
  const db = getFirestore(app);
  const ref = db.doc('users/owner/schedules/schedule');
  await ref.set({ ...schedule(), duration: 45, start_time: '08:00', repeat: 1,
    subjects: [{ id: 'a', name: 'Arts' }], schedule: [{ week1: Array(6).fill('a') }] });
  const { code } = await liveOperation(db, 'owner', { action: 'publish', scheduleId: 'schedule', allowTasks: true });
  const run = (action, values) => liveOperation(db, 'editor', { action, code, ...values });
  const grant = async () => {
    const member = await db.doc('users/owner/liveShares/schedule/liveMembers/editor').get();
    await liveOperation(db, 'owner', { code, action: 'grantEdit', memberId: 'editor', revision: member.get('revision') });
  };
  const remove = (index, sourceVersion) => run('deleteClass', { index, sourceVersion, dayIndex: 0, week: 1 });
  await run('follow');
  await grant();
  await assert.rejects(remove(2, 1), /protected_class/);
  for (let i = 0; i < 3; i++) await remove(5 - i, i + 1);
  await run('follow', { includeTasks: true });
  assert.equal((await remove(2, 4)).sourceVersion, 5);
  const publicId = (await db.doc('users/owner/liveShares/schedule/liveMembers/editor').get()).get('publicId');
  const usage = ref.collection('liveHistory').doc(code).collection('usage').doc(publicId);
  assert.equal((await usage.get()).get('edits'), undefined);
  await usage.set({ day: Math.floor(Date.now() / 86400000), edits: 60, deletes: 3 }, { merge: true });
  await run('unfollow');
  await run('follow');
  await grant();
  await assert.rejects(run('updateClass', { index: 1, sourceVersion: 5, dayIndex: 0, week: 1, values: { room: 'A' } }), /limit_reached/);
  assert.equal((await remove(1, 5)).sourceVersion, 6);
  await assert.rejects(remove(0, 6), /protected_class/);
  assert.equal((await ref.get()).get('schedule')[0].week1.length, 1);
  assert.equal((await run('collaboration')).backups.length, 5);
});

test('live requests, owner decisions and schedule-specific blocks protect content, copies and widgets', async t => {
  const { initializeApp, deleteApp } = serverRequire('firebase-admin/app');
  const { getFirestore } = serverRequire('firebase-admin/firestore');
  const { liveOperation, resolveLiveReference, notifyLiveFollowers, updateLiveSchedule } = await import('../functions/src/liveSchedules.js');
  const app = initializeApp({ projectId: 'demo-planit-release' });
  t.after(() => deleteApp(app));
  const db = getFirestore(app);
  const owner = context().firestore();
  const other = context('other').firestore();
  await setDoc(scheduleRef(owner), { ...schedule(), tasks: [{ id: 'a', text: 'Private task' }] });
  const publish = requireApproval => liveOperation(db, 'owner', {
    action: 'publish', scheduleId: 'schedule', allowTasks: true, requireApproval,
  });
  let { code } = await publish(true);
  const photoURL = 'https://firebasestorage.googleapis.com/v0/b/demo/o/avatars%2Fother%2Fa.jpg?alt=media&token=t';
  await db.doc('account_profiles/other').set({ photoURL });
  const request = comment => liveOperation(db, 'other', { code, action: 'follow', includeTasks: true, uid: 'owner', comment }, { name: 'Reader' });
  const read = () => liveOperation(db, 'other', { code, action: 'read', includeTasks: true, ownerId: 'owner' });
  const path = 'users/owner/liveShares/schedule/liveMembers';
  const member = async () => (await getDoc(doc(owner, path, 'other'))).data();
  const decide = async (action, uid = 'owner', revision) => liveOperation(db, uid, {
    code, action, memberId: 'other', revision: revision || (await member()).revision,
  });
  const hidden = async status => {
    const info = await read();
    assert.equal(info.access, status);
    assert.equal(info.scheduleData, undefined);
    assert.equal(info.scheduleName, undefined);
    assert.equal(JSON.stringify(info).includes('Private'), false);
  };
  await hidden('request');
  assert.equal(await request('x'.repeat(301)), null);
  assert.equal(await request({ group: 'A' }), null);
  assert.equal(await member(), undefined);
  const comment = 'Олена Коваль\nКН-21';
  assert.deepEqual(await request('  ' + comment + '  '), { access: 'pending' });
  const pending = await member();
  assert.equal(pending.comment, comment);
  assert.equal((await read()).comment, undefined);
  assert.equal(pending.displayName, 'Reader');
  assert.equal(pending.photoURL, photoURL);
  assert.ok(pending.publicId);
  assert.equal(pending.status, 'pending');
  assert.equal(pending.email, undefined);
  await request('Duplicate');
  assert.deepEqual(await member(), pending);
  const inbox = collection(owner, 'users/owner/notifications');
  const notifications = await getDocs(inbox);
  assert.equal(notifications.size, 1);
  const notification = notifications.docs[0];
  assert.equal(notification.id, pending.notificationId);
  assert.equal(notification.data().type, 'schedule_access');
  assert.equal(notification.data().publicId, pending.publicId);
  assert.equal(notification.data().displayName, 'Reader');
  assert.equal(notification.data().photoURL, photoURL);
  assert.equal(notification.data().comment, comment);
  assert.equal(notification.data().scheduleName, 'Private timetable');
  assert.equal(notification.data().code, code);
  await assertFails(getDoc(doc(other, notification.ref.path)));
  await assertFails(setDoc(doc(owner, 'users/owner/notifications/fake'), notification.data()));
  await assertFails(updateDoc(notification.ref, { displayName: 'Forged' }));
  await assertSucceeds(updateDoc(notification.ref, { readAt: serverTimestamp() }));
  await hidden('pending');
  assert.equal((await getDocs(collection(other, 'users/other/schedules'))).empty, true);
  await assertFails(getDocs(collection(other, path)));
  await assertFails(getDoc(doc(context('owner', false).firestore(), path, 'other')));
  await assertFails(updateDoc(doc(other, path, 'other'), { status: 'active' }));
  await assertFails(deleteDoc(doc(owner, path, 'other')));
  const replies = async () => (await getDocs(collection(other, 'users/other/notifications'))).docs;
  assert.equal(await decide('approve', 'stranger'), null);
  assert.equal((await replies()).length, 0);
  await decide('decline');
  const [rejected] = await replies();
  assert.equal(rejected.data().type, 'schedule_access');
  assert.equal(rejected.data().decision, 'declined');
  assert.equal(rejected.data().code, code);
  assert.equal(rejected.data().scheduleName, undefined);
  assert.equal(rejected.data().comment, undefined);
  await assertFails(getDoc(doc(owner, rejected.ref.path)));
  await assertSucceeds(updateDoc(rejected.ref, { readAt: serverTimestamp() }));
  assert.equal((await member()).comment, undefined);
  assert.equal((await getDocs(inbox)).empty, true);
  await hidden('declined');
  await request('  \n ');
  assert.equal((await member()).comment, undefined);
  assert.equal((await getDocs(inbox)).docs[0].data().comment, undefined);
  assert.equal(await decide('approve', 'owner', pending.revision), null);
  assert.equal((await replies()).length, 1);
  await decide('approve');
  const approved = (await replies()).find(item => item.data().decision === 'approved').data();
  assert.equal(approved.scheduleName, 'Private timetable');
  assert.equal(approved.code, code);
  assert.equal(approved.readAt, null);
  assert.equal((await read()).scheduleData.tasks[0].text, 'Private task');
  const pointer = await request();
  assert.equal((await resolveLiveReference(db, 'other', pointer)).name, 'Private timetable');
  assert.equal(await resolveLiveReference(db, 'stranger', pointer), null);
  await decide('remove');
  assert.equal((await replies()).length, 2);
  await hidden('request');
  assert.equal((await getDoc(doc(other, 'users/other/schedules', pointer.id))).data().isDeleted, true);
  assert.equal(await resolveLiveReference(db, 'other', pointer), null);
  await request();
  await decide('approve');
  await decide('block');
  await hidden('blocked');
  assert.equal(await request(), null);
  assert.equal(await liveOperation(db, 'other', { code, action: 'unfollow' }), null);
  assert.equal(await resolveLiveReference(db, 'other', pointer), null);
  const oldCode = code;
  await liveOperation(db, 'owner', { code, action: 'stop', scheduleId: 'schedule' });
  code = (await publish(false)).code;
  await notifyLiveFollowers.run({ params: { code: oldCode }, data: { before: { exists: true }, after: { exists: false } } });
  await hidden('blocked');
  assert.equal(await request(), null);
  await decide('unblock');
  await hidden('open');
  assert.equal((await request()).liveCode, code);
  await liveOperation(db, 'owner', { code, action: 'policy', requireApproval: true, scheduleId: 'schedule' });
  await hidden('request');
  await notifyLiveFollowers.run({ params: { code }, data: {
    before: { exists: true }, after: await db.doc('live_updates/' + code).get(),
  } });
  assert.equal(await member(), undefined);
  await request();
  await decide('approve');
  assert.equal((await read()).access, 'active');
  await liveOperation(db, 'other', { code, action: 'unfollow' });
  assert.equal(await member(), undefined);
  await hidden('request');
  await request();
  await decide('approve');
  const reset = await request();
  const pathToPointer = 'users/other/schedules/' + reset.id;
  const before = await db.doc(pathToPointer).get();
  await assertSucceeds(updateDoc(doc(other, pathToPointer), { version: reset.version + 1,
    isDeleted: true, deletedAt: Date.now(), lastModified: Date.now(), deletionCommittedAt: serverTimestamp() }));
  const after = await db.doc(pathToPointer).get();
  await updateLiveSchedule.run({ params: { userId: 'other', scheduleId: reset.id }, data: { before, after } });
  assert.equal(await member(), undefined);
  await hidden('request');
});

test('current member profiles update existing requests and subscriptions without changing access', async t => {
  const { initializeApp, deleteApp } = serverRequire('firebase-admin/app');
  const { getAuth } = serverRequire('firebase-admin/auth');
  const { getFirestore } = serverRequire('firebase-admin/firestore');
  const { liveOperation, updateMemberPhoto } = await import('../functions/src/liveSchedules.js');
  const app = initializeApp({ projectId: 'demo-planit-release' });
  t.after(() => deleteApp(app));
  const db = getFirestore(app);
  const owner = context().firestore();
  const reader = 'other';
  const profile = db.doc('account_profiles/' + reader);
  const lookups = [];
  let name = ' New name ';
  let duringLookup;
  t.mock.method(getAuth(app), 'getUsers', async ids => {
    lookups.push(ids);
    if (duringLookup) {
      const action = duringLookup;
      duringLookup = null;
      await action();
    }
    return { users: [{ uid: reader, displayName: name, email: 'private@example.com', photoURL: 'unmoderated' }] };
  });
  await setDoc(scheduleRef(owner), schedule());
  const { code } = await liveOperation(db, 'owner', { action: 'publish', scheduleId: 'schedule', requireApproval: true });
  await liveOperation(db, reader, { code, action: 'follow', comment: 'Group 1' }, { name: 'Old' });
  const member = db.doc('users/owner/liveShares/schedule/liveMembers/other');
  const initial = (await member.get()).data();
  const request = db.doc('users/owner/notifications/' + initial.notificationId);
  const refresh = (uid, memberIds = [reader]) => liveOperation(db, uid, { action: 'refreshMembers', code, memberIds });
  await profile.set({ photoURL: 'published', avatarBlocked: false });
  await assertFails(getDoc(doc(owner, profile.path)));
  assert.equal(await refresh(reader), null);
  assert.equal(await refresh('stranger'), null);
  assert.equal(await refresh('owner', ['../other']), null);
  assert.equal(await refresh('owner', Array(51).fill(reader)), null);
  assert.deepEqual(lookups, []);
  await refresh('owner', [reader, reader, 'unrelated']);
  assert.deepEqual(lookups, [[{ uid: reader }]]);
  assert.deepEqual((await member.get()).data(), { ...initial, displayName: 'New name', photoURL: 'published' });
  const pending = (await request.get()).data();
  assert.equal(pending.displayName, 'New name');
  assert.equal(pending.photoURL, 'published');
  assert.equal(pending.comment, 'Group 1');
  const decide = (action, revision) => liveOperation(db, 'owner', { code, action, memberId: reader, revision });
  name = 'Approved reader';
  duringLookup = () => decide('approve', initial.revision);
  await refresh('owner');
  assert.equal((await member.get()).get('displayName'), name);
  assert.equal((await member.get()).get('status'), 'active');
  assert.equal((await request.get()).exists, false);
  await decide('grantEdit', (await member.get()).get('revision'));
  const editor = (await member.get()).data();
  assert.equal(editor.editAccess, 'editor');
  name = 'Editor';
  await liveOperation(db, 'stranger', { action: 'syncProfile', uid: reader });
  assert.deepEqual((await member.get()).data(), editor);
  await liveOperation(db, reader, { action: 'syncProfile', displayName: 'Forged', photoURL: 'forged' });
  assert.deepEqual((await member.get()).data(), { ...editor, displayName: name });
  const before = await profile.get();
  await profile.set({ photoURL: '', avatarBlocked: true });
  const event = { params: { uid: reader }, data: { before, after: await profile.get() } };
  await updateMemberPhoto.run(event);
  assert.equal((await member.get()).get('photoURL'), undefined);
  assert.equal((await request.get()).exists, false);
  await profile.set({ photoURL: 'second' });
  await updateMemberPhoto.run(event);
  assert.deepEqual((await member.get()).data(), { ...editor, displayName: name, photoURL: 'second' });
  await decide('block', editor.revision);
  const blocked = (await member.get()).data();
  assert.equal(blocked.status, 'blocked');
  name = 'Private';
  await liveOperation(db, reader, { action: 'syncProfile' });
  await refresh('owner');
  assert.deepEqual((await member.get()).data(), blocked);
});

test('restricted copies expose only access settings until the owner approves this account', async t => {
  const { initializeApp, deleteApp } = serverRequire('firebase-admin/app');
  const { getFirestore } = serverRequire('firebase-admin/firestore');
  const { liveOperation, removeCopyMembers } = await import('../functions/src/liveSchedules.js');
  const app = initializeApp({ projectId: 'demo-planit-release' });
  t.after(() => deleteApp(app));
  const db = getFirestore(app);
  const owner = context().firestore();
  const guest = environment.unauthenticatedContext().firestore();
  const reader = context('other').firestore();
  const code = 'P'.repeat(26);
  const path = 'shared_schedules/' + code;
  const visible = 'public_shared_schedules/' + code;
  const info = { id: code, isActive: true, expiresAt: Timestamp.fromMillis(Date.now() + 3600000),
    requireApproval: true, requireSignIn: true };
  const share = { ...info, publicProjection: true, ownerId: 'owner', ownerName: 'Owner', createdAt: Date.now(),
    scheduleData: { name: 'Private timetable', repeat: 1, duration: 45, start_time: '08:00', subjects: [], schedule: [] },
    scheduleName: 'Private timetable' };
  const create = projection => {
    const batch = writeBatch(owner);
    batch.set(doc(owner, path), share);
    batch.set(doc(owner, visible), projection);
    return batch.commit();
  };
  await assertFails(create({ ...info, scheduleData: share.scheduleData }));
  await assertSucceeds(create(info));
  assert.deepEqual((await getDoc(doc(guest, visible))).data(), info);
  for (const client of [guest, reader]) {
    await assertFails(getDoc(doc(client, path)));
    await assertFails(getDocs(collection(client, 'users/owner/codeShares/' + code + '/liveMembers')));
    await assertFails(setDoc(doc(client, 'users/owner/codeShares/' + code + '/liveMembers/other'), { status: 'active' }));
  }
  const run = (uid, action, options) => liveOperation(db, uid, { action, code, ...options }, { name: 'Reader' });
  const read = () => run('other', 'read');
  const notifications = collection(owner, 'users/owner/notifications');
  assert.equal(await run(null, 'preview'), null);
  assert.equal(await run(null, 'read'), null);
  assert.equal((await read()).access, 'request');
  assert.equal((await read()).scheduleName, undefined);
  assert.equal((await read()).scheduleData, undefined);
  assert.equal(await run('other', 'policy', { requireSignIn: false, requireApproval: false }), null);
  const comment = 'A'.repeat(300);
  await Promise.all([run('other', 'request', { comment }), run('other', 'request', { comment })]);
  assert.equal((await read()).access, 'pending');
  assert.equal((await read()).comment, undefined);
  assert.equal((await read()).scheduleData, undefined);
  assert.equal((await getDocs(notifications)).size, 1);
  const member = async () => (await getDoc(doc(owner, 'users/owner/codeShares/' + code + '/liveMembers/other'))).data();
  const { getAuth } = serverRequire('firebase-admin/auth');
  let displayName = 'New reader';
  t.mock.method(getAuth(app), 'getUsers', async () => ({ users: [{ uid: 'other', displayName }] }));
  await run('owner', 'refreshMembers', { memberIds: ['other'] });
  assert.equal((await member()).displayName, 'New reader');
  const decision = async () => ({ memberId: 'other', revision: (await member()).revision });
  const first = await decision();
  const replies = async () => (await getDocs(collection(reader, 'users/other/notifications'))).docs.map(item => item.data());
  assert.equal((await member()).comment, comment);
  assert.equal((await getDocs(notifications)).docs[0].data().comment, comment);
  assert.equal(await run('stranger', 'approve', first), null);
  await run('owner', 'decline', first);
  displayName = 'Private';
  await run('other', 'syncProfile');
  assert.equal((await member()).displayName, 'New reader');
  assert.equal((await replies())[0].decision, 'declined');
  assert.equal((await replies())[0].scheduleName, undefined);
  assert.equal((await read()).access, 'declined');
  await run('other', 'request', { comment: 'New group' });
  assert.equal((await member()).comment, 'New group');
  assert.equal(await run('owner', 'approve', first), null);
  await run('owner', 'approve', await decision());
  const responses = await replies();
  assert.equal(responses.length, 2);
  const approved = responses.find(item => item.decision === 'approved');
  assert.equal(approved.code, code);
  assert.equal(approved.scheduleName, share.scheduleName);
  assert.equal(approved.expiresAt.toMillis(), info.expiresAt.toMillis());
  assert.equal(approved.comment, undefined);
  assert.equal((await member()).comment, undefined);
  assert.equal((await read()).scheduleData.name, 'Private timetable');
  assert.equal((await run('stranger', 'read')).scheduleData, undefined);
  assert.equal((await getDocs(notifications)).empty, true);
  assert.equal((await getDocs(collection(reader, 'users/other/schedules'))).empty, true);
  await run('owner', 'remove', await decision());
  assert.equal((await read()).scheduleData, undefined);
  await run('owner', 'policy', { requireSignIn: true, requireApproval: false });
  assert.equal((await read()).scheduleName, 'Private timetable');
  assert.equal((await getDoc(doc(guest, visible))).data().scheduleData, undefined);
  await run('owner', 'policy', { requireSignIn: false, requireApproval: false });
  assert.equal((await getDoc(doc(guest, visible))).data().scheduleName, 'Private timetable');
  await run('owner', 'policy', { requireSignIn: false, requireApproval: true });
  assert.equal((await getDoc(doc(guest, visible))).data().scheduleData, undefined);
  await run('other', 'request');
  const original = await db.doc(path).get();
  await db.doc(path).update({ expiresAt: new Date(0) });
  const expired = await member();
  displayName = 'After expiry';
  await run('other', 'syncProfile');
  assert.equal(await run('owner', 'refreshMembers', { memberIds: ['other'] }), null);
  assert.deepEqual(await member(), expired);
  assert.equal(await read(), null);
  assert.equal(await run('owner', 'approve', await decision()), null);
  await db.doc(path).delete();
  await removeCopyMembers.run({ data: original });
  assert.equal(await member(), undefined);
  assert.equal((await getDocs(notifications)).empty, true);
});
