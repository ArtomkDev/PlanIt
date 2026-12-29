import Constants, { ExecutionEnvironment } from 'expo-constants';
import { recordLog } from '../appLog';
import { sanitizeText, summarizeValue } from '../logSanitizer';

const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

let crashlyticsModule = null;
let crashlytics = null;
let hasPatchedGlobalHandler = false;

if (!isExpoGo) {
  try {
    crashlyticsModule = require('@react-native-firebase/crashlytics');
    crashlytics = crashlyticsModule.getCrashlytics();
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
  if (!crashlytics) return;

  try {
    crashlyticsModule.setAttribute(crashlytics, 'error_context', sanitizeText(context, 100))
      .catch(err => recordLog('warn', 'Crashlytics error context', err));
    crashlyticsModule.recordError(crashlytics, createSanitizedError(error));
  } catch (err) {
    console.warn('Failed to log error to Crashlytics:', err); 
  }
};

export const setCrashlyticsUser = async (userId) => {
  if (!crashlytics) return;
  try {
    await crashlyticsModule.setUserId(crashlytics, userId);
  } catch (error) {
    console.warn('Crashlytics setUserId error:', error);
  }
};

export const logCrashlyticsMessage = (message) => {
  if (!crashlytics) return;
  crashlyticsModule.log(crashlytics, sanitizeText(message));
};

export const crashAppToTest = () => {
  if (!crashlytics) return;
  crashlyticsModule.crash(crashlytics);
};

async function setBuildAttributes() {
  const { number, commit } = Constants.expoConfig?.extra?.build || {};
  const attributes = {};
  if (Number.isSafeInteger(number) && number > 0) attributes.build_number = String(number);
  if (typeof commit === 'string' && commit.trim()) attributes.commit = commit.trim();
  if (Object.keys(attributes).length) await crashlyticsModule.setAttributes(crashlytics, attributes);
}

export const initGlobalErrorHandling = () => {
  if (!global.ErrorUtils || hasPatchedGlobalHandler) return;

  hasPatchedGlobalHandler = true;
  const defaultErrorHandler = global.ErrorUtils.getGlobalHandler();
  global.ErrorUtils.setGlobalHandler((error, isFatal) => {
    logCrashlyticsError(error, isFatal ? 'fatal_js_error' : 'unhandled_js_error');
    defaultErrorHandler?.(error, isFatal);
  });
  // React Native already installs its own Hermes rejection tracker in development.
  if (typeof __DEV__ !== 'undefined' && !__DEV__ && global.HermesInternal?.hasPromise?.()) {
    global.HermesInternal.enablePromiseRejectionTracker?.({
      allRejections: true,
      onUnhandled: (_id, reason) => recordLog('error', 'unhandled_rejection', reason),
    });
  }
  if (crashlytics) setBuildAttributes().catch(error => recordLog('warn', 'Crashlytics build attributes', error));
};
