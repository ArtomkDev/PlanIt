import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { FIREBASE_DEVELOPMENT_PROJECT_ID } from '../../config/firebaseProjects.cjs';

export async function getMetroToken() {
  let origin;
  if (Platform.OS === 'web') {
    origin = globalThis.location.origin;
  } else {
    const host = Constants.expoConfig?.hostUri;
    if (!host) return null;
    origin = 'http://127.0.0.1:' + (new URL('http://' + host).port || '8081');
  }
  const controller = new AbortController();
  // The first CLI registration can take 30 seconds before the token exchange.
  const timer = setTimeout(() => controller.abort(), 40_000);
  try {
    const response = await fetch(origin + '/_planit/app-check', {
      method: 'POST', headers: { 'X-PlanIt-Dev': FIREBASE_DEVELOPMENT_PROJECT_ID }, signal: controller.signal,
    });
    if (!response.ok) return null;
    const token = await response.text();
    return /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token) ? token : null;
  } catch {
    // A pre-enrolled SDK can still verify without a local Metro connection.
    return null;
  } finally {
    clearTimeout(timer);
  }
}
