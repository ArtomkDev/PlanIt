import { getLimitedUseToken, initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { app } from '../config/firebase';
import { recognitionDebug, recognitionSiteKey } from '../config/scheduleRecognition';

let verifier;
let tokenQueue = Promise.resolve();

// The SDK runs every limited-use token request through the same invisible reCAPTCHA widget.
function readToken(signal) {
  const request = tokenQueue.then(async () => {
    if (signal?.aborted) throw new Error('request_aborted');
    let timer;
    try {
      const { token } = await Promise.race([
        getLimitedUseToken(verifier),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('verification_timeout')), 20_000);
        }),
      ]);
      if (signal?.aborted) throw new Error('request_aborted');
      if (typeof token !== 'string' || !token.trim()) throw new Error('verification');
      return token;
    } finally {
      clearTimeout(timer);
    }
  });
  tokenQueue = request.then(() => {}, () => {});
  return request;
}

function transientFailure(error) {
  if (error?.code === 'appCheck/recaptcha-error' || error?.code === 'appCheck/fetch-network-error') return true;
  return error?.code === 'appCheck/initial-throttle' && [500, 502, 503, 504].includes(error.customData?.httpStatus);
}

export async function getRecognitionToken(signal) {
  if (signal?.aborted) throw new Error('request_aborted');
  if (__DEV__ && recognitionDebug) {
    const token = await require('./development/metroAppCheck').getMetroToken();
    if (signal?.aborted) throw new Error('request_aborted');
    if (token) return token;
  }
  if (!recognitionSiteKey) throw new Error('verification');
  if (recognitionDebug && !verifier) {
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = localStorage.getItem('planitflow-dev:app-check') || true;
  }
  verifier ??= initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(recognitionSiteKey), isTokenAutoRefreshEnabled: false,
  });
  try {
    return await readToken(signal);
  } catch (error) {
    if (recognitionDebug || signal?.aborted || !transientFailure(error)) throw error;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', cancel);
        resolve();
      }, 2000);
      const cancel = () => {
        clearTimeout(timer);
        reject(new Error('request_aborted'));
      };
      signal?.addEventListener('abort', cancel, { once: true });
    });
    return readToken(signal);
  }
}
