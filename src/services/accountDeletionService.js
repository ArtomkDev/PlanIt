import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocsFromServer,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import {
  deleteObject,
  listAll,
  ref as storageRef,
} from "firebase/storage";
import { db, storage } from "../config/firebase";

const FIRESTORE_DELETE_BATCH_SIZE = 400;
const STORAGE_DELETE_CONCURRENCY = 20;
const STORAGE_VERIFICATION_PASSES = 3;
const DELETION_RECEIPTS = "account_deletion_receipts";
const DELETION_RECEIPT_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const RECEIPT_LOOKUP_TIMEOUT_MS = 4000;

export const isAccountDeletionReceiptId = (value) => (
  typeof value === "string" && DELETION_RECEIPT_ID.test(value)
);

export const hasServerAccountDeletionReceipt = async (receiptId) => {
  if (!isAccountDeletionReceiptId(receiptId)) return false;

  let timeoutId;
  try {
    const snapshot = await Promise.race([
      getDocFromServer(doc(db, DELETION_RECEIPTS, receiptId)),
      new Promise((resolve) => { timeoutId = setTimeout(() => resolve(null), RECEIPT_LOOKUP_TIMEOUT_MS); }),
    ]);
    return snapshot?.data()?.accepted === true;
  } finally {
    clearTimeout(timeoutId);
  }
};

const getErrorCode = (error) => {
  if (typeof error?.code === "string" && error.code.trim()) {
    return error.code;
  }
  return "unknown";
};

const createStepError = (step, error) => ({
  step,
  code: getErrorCode(error),
});

export class AccountDataDeletionError extends Error {
  constructor(failures, report) {
    super("One or more account-data deletion steps failed.");
    this.name = "AccountDataDeletionError";
    this.code = "account-deletion/partial-failure";
    this.failures = failures;
    this.report = report;
  }
}

const deleteQueryInBatches = async (queryFactory) => {
  let deletedCount = 0;

  while (true) {
    const snapshot = await getDocsFromServer(queryFactory());
    if (snapshot.empty) {
      return deletedCount;
    }

    const batch = writeBatch(db);
    snapshot.docs.forEach((snapshotDoc) => {
      batch.delete(snapshotDoc.ref);
    });
    await batch.commit();
    deletedCount += snapshot.size;
  }
};

const deleteUserSubcollection = (userId, collectionName) =>
  deleteQueryInBatches(() =>
    query(
      collection(db, "users", userId, collectionName),
      limit(FIRESTORE_DELETE_BATCH_SIZE),
    ),
  );

const PUBLIC_SHARE_DELETE_BATCH_SIZE = 10;

const deleteOwnedShares = async (userId) => {
  let deletedCount = 0;

  while (true) {
    const snapshot = await getDocsFromServer(
      query(
        collection(db, "shared_schedules"),
        where("ownerId", "==", userId),
        // Each public projection delete triggers one get() in Firestore rules (max 20 per batch).
        limit(PUBLIC_SHARE_DELETE_BATCH_SIZE),
      ),
    );
    if (snapshot.empty) {
      return deletedCount;
    }

    const batch = writeBatch(db);
    snapshot.docs.forEach((snapshotDoc) => {
      if (snapshotDoc.data?.()?.publicProjection === true) {
        const shareCode = snapshotDoc.id || snapshotDoc.ref?.path?.split("/").pop();
        if (shareCode) {
          batch.delete(doc(db, "public_shared_schedules", shareCode));
        }
      }
      batch.delete(snapshotDoc.ref);
    });
    await batch.commit();
    deletedCount += snapshot.size;
  }
};

const ensureDeletionTombstone = async (userId, serverManaged = false, receiptId = null) => {
  const tombstoneReference = doc(db, "deleted_accounts", userId);
  const existingTombstone = await getDocFromServer(tombstoneReference);
  if (existingTombstone.exists()) {
    return existingTombstone.data()?.serverManaged === true;
  }

  try {
    const tombstone = {
      requestedAt: serverTimestamp(),
      ...(serverManaged ? { serverManaged: true } : {}),
    };
    if (receiptId) {
      const batch = writeBatch(db);
      batch.set(tombstoneReference, { ...tombstone, receiptId });
      batch.set(doc(db, DELETION_RECEIPTS, receiptId), { accepted: true });
      await batch.commit();
    } else {
      await setDoc(tombstoneReference, tombstone);
    }
  } catch (error) {
    // A concurrent deletion attempt may have created the immutable marker.
    const concurrentTombstone = await getDocFromServer(tombstoneReference);
    if (!concurrentTombstone.exists()) {
      throw error;
    }
    return concurrentTombstone.data()?.serverManaged === true;
  }

  return serverManaged;
};

export const requestServerAccountDeletion = (userId, receiptId) => ensureDeletionTombstone(userId, true, receiptId);

const collectStorageItems = async (rootReference) => {
  const pendingPrefixes = [rootReference];
  const items = [];

  while (pendingPrefixes.length > 0) {
    const prefix = pendingPrefixes.pop();
    const result = await listAll(prefix);
    items.push(...result.items);
    pendingPrefixes.push(...result.prefixes);
  }

  return items;
};

const deleteStorageItems = async (items) => {
  const failures = [];

  for (
    let offset = 0;
    offset < items.length;
    offset += STORAGE_DELETE_CONCURRENCY
  ) {
    const chunk = items.slice(offset, offset + STORAGE_DELETE_CONCURRENCY);
    const results = await Promise.allSettled(
      chunk.map((itemReference) => deleteObject(itemReference)),
    );

    results.forEach((result) => {
      if (
        result.status === "rejected" &&
        result.reason?.code !== "storage/object-not-found"
      ) {
        failures.push(result.reason);
      }
    });
  }

  if (failures.length > 0) {
    const error = new Error(
      `${failures.length} attachment object deletion(s) failed.`,
    );
    error.code = "account-deletion/storage-delete-failed";
    throw error;
  }
};

const deleteAttachmentStorage = async (userId) => {
  const rootReference = storageRef(
    storage,
    `users/${userId}/attachments`,
  );
  let deletedCount = 0;

  for (let pass = 0; pass < STORAGE_VERIFICATION_PASSES; pass += 1) {
    const items = await collectStorageItems(rootReference);
    if (items.length === 0) {
      return deletedCount;
    }

    await deleteStorageItems(items);
    deletedCount += items.length;
  }

  const remainingItems = await collectStorageItems(rootReference);
  if (remainingItems.length > 0) {
    const error = new Error(
      "Attachment storage was not empty after verification.",
    );
    error.code = "account-deletion/storage-not-empty";
    throw error;
  }

  return deletedCount;
};

/**
 * Deletes every known server-side resource owned by a Firebase user.
 *
 * The parent user document is deliberately deleted last. If any dependent
 * cleanup step fails, the parent and Firebase Auth user remain available so
 * the operation can be retried safely.
 */
export const deleteAllUserCloudData = async (userId) => {
  if (typeof userId !== "string" || !userId.trim()) {
    const error = new Error("A valid user id is required.");
    error.code = "account-deletion/invalid-user-id";
    throw error;
  }

  const report = {
    schedules: 0,
    notifications: 0,
    devices: 0,
    globalDocuments: 0,
    sharedSchedules: 0,
    legacyScheduleDocuments: 0,
    attachmentObjects: 0,
    deletionTombstone: 0,
    userDocument: 0,
  };
  const failures = [];

  try {
    await ensureDeletionTombstone(userId);
    report.deletionTombstone = 1;
  } catch (error) {
    failures.push(createStepError("deletionTombstone", error));
    throw new AccountDataDeletionError(failures, report);
  }

  const dependentSteps = [
    {
      name: "schedules",
      run: () => deleteUserSubcollection(userId, "schedules"),
    },
    {
      name: "notifications",
      run: () => deleteUserSubcollection(userId, "notifications"),
    },
    {
      name: "devices",
      run: () => deleteUserSubcollection(userId, "devices"),
    },
    {
      name: "globalDocuments",
      run: () => deleteUserSubcollection(userId, "global"),
    },
    {
      name: "sharedSchedules",
      run: () => deleteOwnedShares(userId),
    },
    {
      name: "legacyScheduleDocuments",
      run: async () => {
        await deleteDoc(doc(db, "schedules", userId));
        return 1;
      },
    },
    {
      name: "attachmentObjects",
      run: () => deleteAttachmentStorage(userId),
    },
  ];

  for (const step of dependentSteps) {
    try {
      report[step.name] = await step.run();
    } catch (error) {
      failures.push(createStepError(step.name, error));
    }
  }

  if (failures.length > 0) {
    throw new AccountDataDeletionError(failures, report);
  }

  try {
    await deleteDoc(doc(db, "users", userId));
    report.userDocument = 1;
  } catch (error) {
    failures.push(createStepError("userDocument", error));
    throw new AccountDataDeletionError(failures, report);
  }

  return report;
};
