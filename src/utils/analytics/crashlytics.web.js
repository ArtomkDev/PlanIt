import { recordLog } from '../appLog';

export const logCrashlyticsError = (error, context = '') => {
  if (__DEV__) console.error(`Error in ${context}:`, error);
  else recordLog('error', context, error);
};

export const setCrashlyticsUser = () => {};

export const logCrashlyticsMessage = () => {};

export const crashAppToTest = () => {};

let listening = false;

export const initGlobalErrorHandling = () => {
  if (listening) return;
  listening = true;
  window.addEventListener('error', event => recordLog('error', 'unhandled_js_error', event.error || event.message));
  window.addEventListener('unhandledrejection', event => recordLog('error', 'unhandled_rejection', event.reason));
};
