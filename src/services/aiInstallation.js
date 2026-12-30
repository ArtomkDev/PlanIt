import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomUUID } from 'expo-crypto';

// Reuse existing installations when upgrading from recognition-only guest access.
const INSTALLATION_KEY = 'planit_recognition_installation';
let pendingInstallation;

async function loadInstallation() {
  let installation = await AsyncStorage.getItem(INSTALLATION_KEY);
  if (!installation) {
    installation = randomUUID();
    await AsyncStorage.setItem(INSTALLATION_KEY, installation);
  }
  return installation;
}

export async function getAiInstallation(signal) {
  const { getRecognitionToken } = require('./recognitionAppCheck');
  pendingInstallation ??= loadInstallation().finally(() => { pendingInstallation = null; });
  const [installation, verification] = await Promise.all([pendingInstallation, getRecognitionToken(signal)]);
  if (!verification || signal.aborted) throw new Error('verification');
  return { installation, verification };
}
