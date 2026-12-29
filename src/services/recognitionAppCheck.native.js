import { getApp } from '@react-native-firebase/app';
import { Platform } from 'react-native';
import { isDevice } from 'expo-device';
import {
  getLimitedUseToken, initializeAppCheck, ReactNativeFirebaseAppCheckProvider,
} from '@react-native-firebase/app-check';
import { recognitionDebug } from '../config/scheduleRecognition';

let verifier;

// RNFirebase reports all Android token failures as token-error. Only retry known transport failures.
const transientFailure = /java\.net\.(?:UnknownHost|Connect|SocketTimeout)Exception|Integrity API error \(-(?:3|12|17|100)\)|Error returned from API\. code: 50[0234]\b/i;

async function readToken(app, signal) {
  if (!verifier) {
    const provider = new ReactNativeFirebaseAppCheckProvider();
    provider.configure({
      apple: { provider: recognitionDebug && isDevice === false ? 'debug' : 'appAttest' },
      android: { provider: recognitionDebug ? 'debug' : 'playIntegrity' },
    });
    verifier = initializeAppCheck(app, { provider, isTokenAutoRefreshEnabled: false })
      .catch(error => { verifier = null; throw error; });
  }
  const instance = await verifier;
  if (signal?.aborted) throw new Error('request_aborted');
  const { token } = await getLimitedUseToken(instance);
  if (typeof token !== 'string' || !token.trim()) throw new Error('verification');
  return token;
}

export async function getRecognitionToken(signal) {
  if (signal?.aborted) throw new Error('request_aborted');
  const app = getApp();
  if (app.options.projectId !== process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID) throw new Error('verification');
  if (__DEV__ && recognitionDebug && (Platform.OS === 'android' || isDevice === false)) {
    const token = await require('./development/metroAppCheck').getMetroToken();
    if (token) return token;
  }
  try {
    return await readToken(app, signal);
  } catch (error) {
    if (Platform.OS !== 'android' || recognitionDebug || signal?.aborted || !transientFailure.test(error.message)) throw error;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', cancel);
        resolve();
      }, 5000);
      const cancel = () => {
        clearTimeout(timer);
        reject(new Error('request_aborted'));
      };
      signal?.addEventListener('abort', cancel, { once: true });
    });
    return readToken(app, signal);
  }
}
