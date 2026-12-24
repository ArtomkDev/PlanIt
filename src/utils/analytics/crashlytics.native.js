import Constants, { ExecutionEnvironment } from 'expo-constants';
import { recordLog } from '../appLog';
import { sanitizeText, summarizeValue } from '../logSanitizer';

const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

let crashlyticsModule = null;
let hasPatchedGlobalHandler = false;

if (!isExpoGo) {
  try {
    const rnFirebaseCrashlytics = require('@react-native-firebase/crashlytics');
    crashlyticsModule = rnFirebaseCrashlytics.default || rnFirebaseCrashlytics;
  } catch (error) {
    console.warn('Firebase Crashlytics native module load failed:', error);
  }
}

const createSanitizedError = (error, fallbackMessage = "Unknown error") => {
  if (error instanceof Error) {
    const safeError = new Error(sanitizeText(error.message || fallbackMessage));
    safeError.name = sanitizeText(error.name || "Error", 80);
    if (typeof error.stack === 'string') {
      safeError.stack = error.stack.split('\n').slice(0, 60)
        .map((line) => sanitizeText(line)).join('\n');
    }
    return safeError;
  }

  return new Error(sanitizeText(summarizeValue(error) || fallbackMessage));
};

export const logCrashlyticsError = (error, context = 'UnknownContext') => {
  recordLog('error', context, error);
  if (isExpoGo || !crashlyticsModule) return;

  try {
    crashlyticsModule().setAttribute('error_context', sanitizeText(context, 100));
    crashlyticsModule().recordError(createSanitizedError(error));
  } catch (err) {
    console.warn('Failed to log error to Crashlytics:', err); 
  }
};

export const setCrashlyticsUser = async (userId) => {
  if (isExpoGo || !crashlyticsModule) return;
  try {
    await crashlyticsModule().setUserId(userId);
  } catch (error) {
    console.warn('Crashlytics setUserId error:', error);
  }
};

export const logCrashlyticsMessage = (message) => {
  if (isExpoGo || !crashlyticsModule) return;
  crashlyticsModule().log(sanitizeText(message));
};

export const crashAppToTest = () => {
  if (isExpoGo || !crashlyticsModule) return;
  crashlyticsModule().crash();
};

export const initGlobalErrorHandling = () => {
  if (isExpoGo || !crashlyticsModule || !global.ErrorUtils || hasPatchedGlobalHandler) return;

  hasPatchedGlobalHandler = true;
  const { number, commit } = Constants.expoConfig?.extra?.build || {};
  if (number) crashlyticsModule().setAttribute('build_number', String(number));
  if (commit) crashlyticsModule().setAttribute('commit', commit);
  const defaultErrorHandler = global.ErrorUtils.getGlobalHandler();
  global.ErrorUtils.setGlobalHandler((error, isFatal) => {
    logCrashlyticsError(error, isFatal ? 'fatal_js_error' : 'unhandled_js_error');
    defaultErrorHandler?.(error, isFatal);
  });
};
