import { getApp } from '@react-native-firebase/app';
import { Platform } from 'react-native';
import { isDevice } from 'expo-device';
import {
  getLimitedUseToken, initializeAppCheck, ReactNativeFirebaseAppCheckProvider,
} from '@react-native-firebase/app-check';
import { recognitionDebug } from '../config/scheduleRecognition';

let verifier;

export async function getRecognitionToken() {
  const app = getApp();
  if (app.options.projectId !== process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID) throw new Error('verification');
  if (__DEV__ && recognitionDebug && (Platform.OS === 'android' || isDevice === false)) {
    const token = await require('./development/metroAppCheck').getMetroToken();
    if (token) return token;
  }
  if (!verifier) {
    const provider = new ReactNativeFirebaseAppCheckProvider();
    provider.configure({
      apple: { provider: recognitionDebug && isDevice === false ? 'debug' : 'appAttest' },
      android: { provider: recognitionDebug ? 'debug' : 'playIntegrity' },
    });
    verifier = initializeAppCheck(app, { provider, isTokenAutoRefreshEnabled: false })
      .catch(error => { verifier = null; throw error; });
  }
  return (await getLimitedUseToken(await verifier)).token;
}
