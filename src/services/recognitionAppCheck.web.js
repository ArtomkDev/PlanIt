import { getLimitedUseToken, initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { app } from '../config/firebase';
import { recognitionDebug, recognitionSiteKey } from '../config/scheduleRecognition';

let verifier;

export async function getRecognitionToken() {
  if (__DEV__ && recognitionDebug) {
    const token = await require('./development/metroAppCheck').getMetroToken();
    if (token) return token;
  }
  if (!recognitionSiteKey) throw new Error('verification');
  if (recognitionDebug && !verifier) {
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = localStorage.getItem('planitflow-dev:app-check') || true;
  }
  verifier ??= initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(recognitionSiteKey), isTokenAutoRefreshEnabled: false,
  });
  return (await getLimitedUseToken(verifier)).token;
}
