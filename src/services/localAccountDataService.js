import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomUUID } from 'expo-crypto';

import { clearLocalSchedule, getLocalScheduleCopies } from '../utils/storage';
import { hasServerAccountDeletionReceipt, isAccountDeletionReceiptId } from './accountDeletionService';
import { clearAllLocalAttachmentCaches, getScheduleAttachmentFiles } from './attachmentService';
import { clearSharedFileCache } from './fileSharingService';
import { clearAllLocalNotifications } from './notificationService';
import { clearWidgetScheduleData } from '../widgets/widgetService';
import { clearLegalAcceptance } from './legalAcceptanceService';
import { aiAgeKey } from './aiAgeStorage';
import { orbitGiftAlertsKey, orbitGiftReadsKey } from '../utils/orbitGifts';
import { clearAccountScheduleExportPreferences } from './scheduleExportPreferences';
import { clearAccountTaskViewPreferences } from './taskViewPreferences';
import { clearAccountAssistant } from './taskAssistantStorage';
import { clearAccountWeeklyPlan } from './weeklyPlanStorage';
import { clearStudyBackgrounds } from './studyBackground';

const LOCAL_ACCOUNT_KEYS = [
  'app_device_settings',
  'widget_intent',
  'planit_shared_schedule_import_v1',
];
const PENDING_ACCOUNT_CLEANUP_PREFIX = 'planit_pending_account_cleanup:';
const CLEANUP_CONFIRMED = '1';

const getLocalAccountFiles = (data) => [
  ...(data?.global?.fileLibrary || []),
  ...(data?.schedules || []).flatMap((schedule) => getScheduleAttachmentFiles(schedule, data?.global?.fileLibrary)),
];

const clearAccountSchedulesAndFiles = async (userId) => {
  const [guestCopies, accountCopies] = await Promise.all([
    getLocalScheduleCopies(),
    // No later autosave may replace the file references needed by a cleanup retry.
    getLocalScheduleCopies(userId, { preventWrites: true }),
  ]);
  await clearAllLocalAttachmentCaches({
    ownerId: userId,
    preserve: guestCopies.flatMap(getLocalAccountFiles),
    ownedFiles: accountCopies.flatMap(getLocalAccountFiles),
  });
  await clearLocalSchedule(userId, { throwOnError: true, preventWrites: true });
};

const throwCleanupFailures = (failures) => {
  if (failures.length > 0) {
    const error = new Error(
      `${failures.length} local account cleanup step(s) failed.`,
    );
    error.code = 'account-deletion/local-cleanup-failed';
    error.cause = failures[0];
    throw error;
  }
};

export const clearLocalAccountData = async (userId) => {
  const cleanupResults = await Promise.allSettled([
    clearLegalAcceptance(userId),
    clearAccountSchedulesAndFiles(userId),
    clearAccountScheduleExportPreferences(userId),
    clearAccountTaskViewPreferences(userId),
    clearAccountAssistant(userId),
    clearAccountWeeklyPlan(userId),
    clearSharedFileCache(),
    clearAllLocalNotifications(),
    clearWidgetScheduleData(),
    clearStudyBackgrounds(userId),
    AsyncStorage.multiRemove([...LOCAL_ACCOUNT_KEYS, 'planit_premium_until:' + userId, 'planit_purchase_pending:' + userId,
      aiAgeKey(userId), 'planit_premium_notice:' + userId, orbitGiftReadsKey(userId), orbitGiftAlertsKey(userId)]),
  ]);
  throwCleanupFailures(cleanupResults.flatMap((result) => result.status === 'rejected' ? [result.reason] : []));
};

export const prepareLocalAccountDeletion = async (userId) => {
  const key = PENDING_ACCOUNT_CLEANUP_PREFIX + userId;
  const pending = await AsyncStorage.getItem(key);
  if (isAccountDeletionReceiptId(pending)) return pending;

  const receiptId = randomUUID().toLowerCase();
  if (pending !== CLEANUP_CONFIRMED) await AsyncStorage.setItem(key, receiptId);
  return receiptId;
};

export const finishLocalAccountDeletion = async (userId) => {
  const key = PENDING_ACCOUNT_CLEANUP_PREFIX + userId;
  await AsyncStorage.setItem(key, CLEANUP_CONFIRMED);
  await clearLocalAccountData(userId);
  await AsyncStorage.removeItem(key);
};

export const resumePendingAccountDeletions = async () => {
  const keys = await AsyncStorage.getAllKeys();
  const pending = keys.filter((key) => key.startsWith(PENDING_ACCOUNT_CLEANUP_PREFIX));
  const lookups = await Promise.allSettled(pending.map(async (key) => {
    const userId = key.slice(PENDING_ACCOUNT_CLEANUP_PREFIX.length);
    if (!userId) return null;
    const value = await AsyncStorage.getItem(key);
    return (value === CLEANUP_CONFIRMED || await hasServerAccountDeletionReceipt(value)) ? userId : null;
  }));
  const failures = [];
  for (const lookup of lookups) {
    if (lookup.status === 'rejected') {
      failures.push(lookup.reason);
      continue;
    }
    if (!lookup.value) continue;
    try {
      await finishLocalAccountDeletion(lookup.value);
    } catch (error) {
      failures.push(error);
    }
  }
  throwCleanupFailures(failures);
};
