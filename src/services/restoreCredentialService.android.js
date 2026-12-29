import { NativeModules } from 'react-native';
import { signInWithCustomToken } from 'firebase/auth';

import { auth } from '../config/firebase';
import { WEBSITE_URL } from '../config/website.cjs';
import { setManualLogin } from '../utils/authFlags';
import { getDeviceId } from '../utils/deviceService';

const RestoreCredentials = NativeModules.RestoreCredentials;
const isSupported = RestoreCredentials?.isSupported === true;
const RP_ID = new URL(WEBSITE_URL).hostname;
const REFRESH_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 12_000;
// Only detects whether a restore key exists; this assertion is never sent.
const PROBE_CHALLENGE = 'cGxhbml0LXJlc3RvcmUtcHJvYmU';
let pendingSync = null;
let credentialQueue = Promise.resolve();

const runCredentialOperation = (run) => {
  const operation = credentialQueue.then(run);
  credentialQueue = operation.catch(() => {});
  return operation;
};

const createRestoreCredentialError = (code) => {
  const error = new Error(code);
  error.code = 'restore-credentials/' + code;
  return error;
};

const getEndpoint = () => {
  const projectId = process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID?.trim();
  if (!projectId) throw createRestoreCredentialError('service-unavailable');
  return 'https://europe-west1-' + projectId + '.cloudfunctions.net/restoreCredentials';
};

const requestRestoreCredentials = async (body, user = null) => {
  const endpoint = getEndpoint();
  const idToken = user ? await user.getIdToken() : null;
  const abortController = new AbortController();
  const timeoutId = setTimeout(() => abortController.abort(), REQUEST_TIMEOUT_MS);
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        ...(idToken ? { Authorization: 'Bearer ' + idToken } : {}),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: abortController.signal,
    });
  } catch {
    throw createRestoreCredentialError('network-failed');
  } finally {
    clearTimeout(timeoutId);
  }

  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const code = typeof result?.error === 'string' ? result.error.replaceAll('_', '-') : `http-${response.status}`;
    throw createRestoreCredentialError(code);
  }
  if (!result) throw createRestoreCredentialError('invalid-response');
  return result;
};

// The state lives outside Auto Backup. Its absence means this installation has
// never had a session or restore check, which is when a transferred key can exist.
const readState = async () => {
  const state = await RestoreCredentials.readState();
  if (state === null) return null;
  try {
    return JSON.parse(state);
  } catch {
    return {};
  }
};

const writeState = (state) => RestoreCredentials.writeState(JSON.stringify(state));

const registerRestoreCredential = async (user) => {
  const state = await readState();
  if (state?.uid === user.uid && Date.now() - state.syncedAt < REFRESH_INTERVAL_MS) return;

  const deviceId = await getDeviceId();
  let options;
  try {
    ({ options } = await requestRestoreCredentials({ action: 'registrationOptions', deviceId }, user));
  } catch (error) {
    if (error?.code !== 'restore-credentials/recent-sign-in-required') throw error;
    if (state?.uid !== user.uid) return;
    // Renew an enrolled key after the initial sign-in window by proving possession of the existing key.
    const { options: authOptions } = await requestRestoreCredentials({ action: 'authenticationOptions' });
    const assertionJson = await RestoreCredentials.get(JSON.stringify(authOptions));
    if (!assertionJson) return;
    try {
      ({ options } = await requestRestoreCredentials({
        action: 'registrationOptions',
        deviceId,
        renewalAssertion: JSON.parse(assertionJson),
      }, user));
    } catch (renewalError) {
      if (renewalError?.code === 'restore-credentials/recent-sign-in-required') return;
      throw renewalError;
    }
  }
  const registrationJson = await RestoreCredentials.create(JSON.stringify(options));
  if (!registrationJson) {
    await writeState({ uid: user.uid });
    return;
  }
  await requestRestoreCredentials({
    action: 'register',
    deviceId,
    response: JSON.parse(registrationJson),
  }, user);
  await writeState({ uid: user.uid, syncedAt: Date.now() });
};

export const syncRestoreCredential = (user) => {
  if (!isSupported) return Promise.resolve();
  if (pendingSync?.uid === user.uid) return pendingSync.operation;
  const operation = runCredentialOperation(() => registerRestoreCredential(user)).finally(() => {
    if (pendingSync?.operation === operation) pendingSync = null;
  });
  pendingSync = { uid: user.uid, operation };
  return operation;
};

export const clearRestoreCredential = async () => {
  if (!isSupported) return;
  pendingSync = null;
  await runCredentialOperation(async () => {
    await writeState({});
    await RestoreCredentials.clear();
  });
};

const restoreSignInFromCredential = async (isCurrentSession) => {
  const canRestore = () => !auth.currentUser && isCurrentSession();
  if ((await readState()) !== null || !canRestore()) return false;

  const hasRestoreKey = await RestoreCredentials.get(JSON.stringify({
    challenge: PROBE_CHALLENGE,
    rpId: RP_ID,
    allowCredentials: [],
    userVerification: 'discouraged',
  }));
  if (!canRestore()) return false;
  if (!hasRestoreKey) {
    await writeState({});
    return false;
  }

  try {
    const { options } = await requestRestoreCredentials({ action: 'authenticationOptions' });
    if (!canRestore()) return false;
    const authenticationJson = await RestoreCredentials.get(JSON.stringify(options));
    if (!canRestore()) return false;
    if (!authenticationJson) throw createRestoreCredentialError('missing-credential');
    const { customToken } = await requestRestoreCredentials({
      action: 'signIn',
      response: JSON.parse(authenticationJson),
    });
    if (!canRestore()) return false;
    // A transferred key signs in on a new device and should trigger a login notification.
    setManualLogin(true);
    await signInWithCustomToken(auth, customToken);
    return true;
  } catch (error) {
    if (!canRestore()) return false;
    setManualLogin(false);
    // Keep the key when the request fails before the server can make a decision about it.
    if ([
      'restore-credentials/restore-credential-unknown',
      'restore-credentials/restore-credential-invalid',
      'restore-credentials/user-disabled',
    ].includes(error?.code)) {
      await writeState({});
      await RestoreCredentials.clear().catch(() => {});
    }
    throw error;
  }
};

export const restoreSignIn = (isCurrentSession = () => true) => (
  isSupported ? runCredentialOperation(() => restoreSignInFromCredential(isCurrentSession)) : Promise.resolve(false)
);
