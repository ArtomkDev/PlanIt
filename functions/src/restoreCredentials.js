import { createHash } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { onRequest } from 'firebase-functions/v2/https';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';

import { getClientIp } from './httpUtils.js';
import website from './website.generated.cjs';

const RP_ID = new URL(website.WEBSITE_URL).hostname;
const PLAY_SIGNING_CERT = '88:14:E0:C8:18:35:85:57:C2:BD:12:82:9F:A4:11:B6:E1:F2:E5:07:38:2B:7D:D2:0B:4E:4E:D6:B6:BE:DA:5E';
const DEV_SIGNING_CERT = 'C2:42:8E:CF:D7:6A:86:EC:5E:95:70:EC:AF:EC:70:EE:36:6A:E2:3A:59:AE:A4:23:8F:82:D4:C5:6A:46:F6:16';
const defaultSigningCert = process.env.GCLOUD_PROJECT === 'planitflow-dev' ? DEV_SIGNING_CERT : PLAY_SIGNING_CERT;
const EXPECTED_ORIGINS = [defaultSigningCert, ...(process.env.RESTORE_CREDENTIAL_SIGNING_CERTS || '').split(',')]
  .map(cert => cert.trim().replaceAll(':', ''))
  .filter(cert => /^[0-9a-f]{64}$/i.test(cert))
  .map(cert => 'android:apk-key-hash:' + Buffer.from(cert, 'hex').toString('base64url'));
const SUPPORTED_ALGORITHM_IDS = [-7, -257];
const CHALLENGES_COLLECTION = '_internalRestoreCredentialChallenges';
const CREDENTIALS_COLLECTION = '_internalRestoreCredentials';
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
// Clients re-register monthly, so only keys of abandoned installations expire.
const CREDENTIAL_TTL_MS = 400 * 24 * 60 * 60 * 1000;
const MAX_WEBAUTHN_USER_ID_BYTES = 64;
const MAX_CREDENTIAL_ID_LENGTH = 1024;
const CREDENTIAL_ID_RE = /^[A-Za-z0-9_-]+$/;
const DEVICE_ID_RE = /^[a-zA-Z0-9_-]{16,96}$/;
const REQUEST_LIMIT_WINDOW_MS = 60_000;
const MAX_REQUEST_BYTES = 32 * 1024;
const MAX_ENROLLMENT_AUTH_AGE_SECONDS = 10 * 60;

class RestoreCredentialError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.publicCode = code;
  }
}

const hashChallenge = (challenge) => createHash('sha256').update(challenge).digest('hex');

const getBearerIdentity = async (request, { allowExpiredAuthAge = false } = {}) => {
  const match = String(request.get('Authorization') || '').match(/^Bearer ([A-Za-z0-9._~-]+)$/);
  if (!match) throw new RestoreCredentialError(401, 'unauthenticated');
  let identity;
  try {
    identity = await getAuth().verifyIdToken(match[1], true);
  } catch {
    throw new RestoreCredentialError(401, 'invalid_firebase_token');
  }
  if (!identity.email_verified || !Number.isInteger(identity.auth_time)) {
    throw new RestoreCredentialError(403, 'verified_email_required');
  }
  const authAge = Math.floor(Date.now() / 1000) - identity.auth_time;
  if (authAge < -30 || (!allowExpiredAuthAge && authAge > MAX_ENROLLMENT_AUTH_AGE_SECONDS)) {
    throw new RestoreCredentialError(403, 'recent_sign_in_required');
  }
  return { ...identity, authAge };
};

const limitRequests = async (scope, limit) => {
  const db = getFirestore();
  const reference = db.collection(CHALLENGES_COLLECTION).doc(`limit-${hashChallenge(scope)}`);
  const now = Date.now();
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const stored = snapshot.data();
    const active = stored?.expiresAt.toMillis() > now;
    const count = active ? stored.count : 0;
    if (count >= limit) throw new RestoreCredentialError(429, 'too_many_requests');
    transaction.set(reference, {
      count: count + 1,
      expiresAt: active ? stored.expiresAt : Timestamp.fromMillis(now + REQUEST_LIMIT_WINDOW_MS),
    });
  });
};

const storeChallenge = async (challenge, purpose, uid = null, metadata = {}) => {
  await getFirestore().collection(CHALLENGES_COLLECTION).doc(hashChallenge(challenge)).set({
    purpose,
    uid,
    ...metadata,
    expiresAt: Timestamp.fromMillis(Date.now() + CHALLENGE_TTL_MS),
  });
};

const readClientChallenge = (response) => {
  try {
    const clientData = JSON.parse(
      Buffer.from(response.response.clientDataJSON, 'base64url').toString('utf8'),
    );
    if (typeof clientData.challenge === 'string' && clientData.challenge) {
      return clientData.challenge;
    }
  } catch {
    // Reported below as an invalid credential response.
  }
  throw new RestoreCredentialError(400, 'restore_credential_invalid');
};

// Challenges are single use: they are deleted before the response is verified.
const consumeChallenge = async (challenge, purpose, uid = null) => {
  const db = getFirestore();
  const reference = db.collection(CHALLENGES_COLLECTION).doc(hashChallenge(challenge));
  const stored = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists) return null;
    transaction.delete(reference);
    return snapshot.data();
  });
  if (
    !stored
    || stored.purpose !== purpose
    || stored.uid !== uid
    || stored.expiresAt.toMillis() < Date.now()
  ) {
    throw new RestoreCredentialError(400, 'challenge_invalid');
  }
  return stored;
};

const readCredentialResponse = (body, field = 'response') => {
  const response = body?.[field];
  if (
    !response
    || typeof response.id !== 'string'
    || response.id.length > MAX_CREDENTIAL_ID_LENGTH
    || !CREDENTIAL_ID_RE.test(response.id)
    || Buffer.from(response.id, 'base64url').toString('base64url') !== response.id
    || !response.response
    || typeof response.response !== 'object'
    || Array.isArray(response.response)
  ) {
    throw new RestoreCredentialError(400, 'restore_credential_invalid');
  }
  return response;
};

const verifyOrReject = async (verify) => {
  try {
    const result = await verify();
    if (result.verified) return result;
  } catch {
    // Library errors describe a malformed or forged response.
  }
  throw new RestoreCredentialError(400, 'restore_credential_invalid');
};

const createRegistrationOptions = async (uid, metadata = {}) => {
  const userId = Buffer.from(uid, 'utf8');
  if (userId.length > MAX_WEBAUTHN_USER_ID_BYTES) {
    throw new RestoreCredentialError(409, 'restore_credential_unsupported');
  }
  const options = await generateRegistrationOptions({
    rpName: 'PlanIt',
    rpID: RP_ID,
    userName: uid,
    userID: new Uint8Array(userId),
    attestationType: 'none',
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    supportedAlgorithmIDs: SUPPORTED_ALGORITHM_IDS,
  });
  await storeChallenge(options.challenge, 'registration', uid, metadata);
  return options;
};

const verifyRenewalAssertion = async (uid, deviceId, body) => {
  if (!DEVICE_ID_RE.test(deviceId) || !body?.renewalAssertion) {
    throw new RestoreCredentialError(403, 'recent_sign_in_required');
  }
  const response = readCredentialResponse(body, 'renewalAssertion');
  const challenge = readClientChallenge(response);
  await consumeChallenge(challenge, 'authentication');

  const db = getFirestore();
  const reference = db.collection(CREDENTIALS_COLLECTION).doc(response.id);
  const snapshot = await reference.get();
  const stored = snapshot.data();
  if (!snapshot.exists || stored.uid !== uid || stored.deviceId !== deviceId
    || !(stored.expiresAt?.toMillis() > Date.now())) {
    throw new RestoreCredentialError(403, 'recent_sign_in_required');
  }
  const userHandle = typeof response.response.userHandle === 'string'
    ? Buffer.from(response.response.userHandle, 'base64url').toString('utf8')
    : '';
  if (userHandle !== uid) {
    throw new RestoreCredentialError(403, 'recent_sign_in_required');
  }

  const { authenticationInfo } = await verifyOrReject(() => verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: EXPECTED_ORIGINS,
    expectedRPID: RP_ID,
    credential: {
      id: snapshot.id,
      publicKey: new Uint8Array(Buffer.from(stored.publicKey, 'base64url')),
      counter: stored.counter,
    },
    requireUserVerification: false,
    advancedFIDOConfig: { userVerification: 'discouraged' },
  }));

  const user = await getRestorableUser(uid);
  if (!user?.emailVerified || user.disabled) {
    throw new RestoreCredentialError(403, 'recent_sign_in_required');
  }
  const enrolledAt = stored.enrolledAuthTime == null
    ? stored.createdAt?.toMillis()
    : stored.enrolledAuthTime * 1000;
  const validAfter = Date.parse(user.tokensValidAfterTime);
  const accepted = await db.runTransaction(async (transaction) => {
    const [current, device, deleted, security] = await Promise.all([
      transaction.get(reference),
      transaction.get(db.doc(`users/${uid}/devices/${deviceId}`)),
      transaction.get(db.doc(`deleted_accounts/${uid}`)),
      transaction.get(db.doc(`account_security/${uid}`)),
    ]);
    const currentKey = current.data();
    if (!currentKey || currentKey.uid !== uid || currentKey.deviceId !== deviceId
      || currentKey.publicKey !== stored.publicKey || currentKey.counter !== stored.counter
      || deleted.exists || device.data()?.status !== 'active'
      || !Number.isFinite(enrolledAt)
      || (Number.isFinite(validAfter) && enrolledAt < validAfter)
      || enrolledAt < (security.data()?.minAuthTime || 0) * 1000
      || !(currentKey.expiresAt?.toMillis() > Date.now())) {
      return false;
    }
    transaction.update(reference, {
      counter: authenticationInfo.newCounter,
      lastUsedAt: Timestamp.now(),
    });
    return true;
  });
  if (!accepted) throw new RestoreCredentialError(403, 'recent_sign_in_required');
};

const registerCredential = async ({ uid, auth_time: authTime, restoreAuthTime = authTime, authAge = 0 }, body) => {
  const response = readCredentialResponse(body);
  const deviceId = typeof body.deviceId === 'string' ? body.deviceId : '';
  if (!DEVICE_ID_RE.test(deviceId)) {
    throw new RestoreCredentialError(400, 'device_id_invalid');
  }
  const challenge = readClientChallenge(response);
  const storedChallenge = await consumeChallenge(challenge, 'registration', uid);
  if (authAge > MAX_ENROLLMENT_AUTH_AGE_SECONDS
    && !(storedChallenge.renewed === true && storedChallenge.deviceId === deviceId)) {
    throw new RestoreCredentialError(403, 'recent_sign_in_required');
  }
  const { registrationInfo } = await verifyOrReject(() => verifyRegistrationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: EXPECTED_ORIGINS,
    expectedRPID: RP_ID,
    // Restore keys are created silently, without a user gesture.
    requireUserPresence: false,
    requireUserVerification: false,
    supportedAlgorithmIDs: SUPPORTED_ALGORITHM_IDS,
  }));

  const { credential } = registrationInfo;
  const db = getFirestore();
  const credentials = db.collection(CREDENTIALS_COLLECTION);
  const reference = credentials.doc(credential.id);
  const now = Date.now();
  const enrolledAuthTime = Math.min(authTime, restoreAuthTime);
  await db.runTransaction(async (transaction) => {
    const [existing, replaced, device, deleted, security] = await Promise.all([
      transaction.get(reference),
      transaction.get(credentials.where('uid', '==', uid).where('deviceId', '==', deviceId)),
      transaction.get(db.doc(`users/${uid}/devices/${deviceId}`)),
      transaction.get(db.doc(`deleted_accounts/${uid}`)),
      transaction.get(db.doc(`account_security/${uid}`)),
    ]);
    if (deleted.exists || device.data()?.status !== 'active' || !Number.isInteger(restoreAuthTime)
      || enrolledAuthTime < (security.data()?.minAuthTime || 0)) {
      throw new RestoreCredentialError(403, 'restore_device_unavailable');
    }
    if (existing.exists && existing.data().uid !== uid) {
      throw new RestoreCredentialError(409, 'restore_credential_conflict');
    }
    replaced.docs.forEach((snapshot) => {
      if (snapshot.id !== credential.id) transaction.delete(snapshot.ref);
    });
    transaction.set(reference, {
      uid,
      deviceId,
      publicKey: Buffer.from(credential.publicKey).toString('base64url'),
      counter: credential.counter,
      enrolledAuthTime,
      createdAt: Timestamp.fromMillis(now),
      expiresAt: Timestamp.fromMillis(now + CREDENTIAL_TTL_MS),
    });
  });
};

const createAuthenticationOptions = async () => {
  const options = await generateAuthenticationOptions({
    rpID: RP_ID,
    allowCredentials: [],
    userVerification: 'discouraged',
  });
  await storeChallenge(options.challenge, 'authentication');
  return options;
};

const getRestorableUser = async (uid) => {
  try {
    return await getAuth().getUser(uid);
  } catch (error) {
    if (error?.code === 'auth/user-not-found') return null;
    throw error;
  }
};

const signInWithCredential = async (body) => {
  const response = readCredentialResponse(body);
  const challenge = readClientChallenge(response);
  await consumeChallenge(challenge, 'authentication');

  const db = getFirestore();
  const reference = db.collection(CREDENTIALS_COLLECTION).doc(response.id);
  const snapshot = await reference.get();
  if (!snapshot.exists) {
    throw new RestoreCredentialError(401, 'restore_credential_unknown');
  }
  const stored = snapshot.data();
  const userHandle = typeof response.response.userHandle === 'string'
    ? Buffer.from(response.response.userHandle, 'base64url').toString('utf8')
    : '';
  if (userHandle !== stored.uid || stored.expiresAt?.toMillis() <= Date.now()
    || !stored.expiresAt || !DEVICE_ID_RE.test(stored.deviceId || '')) {
    throw new RestoreCredentialError(401, 'restore_credential_unknown');
  }

  const { authenticationInfo } = await verifyOrReject(() => verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: EXPECTED_ORIGINS,
    expectedRPID: RP_ID,
    credential: {
      id: snapshot.id,
      publicKey: new Uint8Array(Buffer.from(stored.publicKey, 'base64url')),
      counter: stored.counter,
    },
    requireUserVerification: false,
    // Android retrieves restore keys without UI, so UP and UV are both unset.
    advancedFIDOConfig: { userVerification: 'discouraged' },
  }));

  const user = await getRestorableUser(stored.uid);
  if (user?.disabled) {
    throw new RestoreCredentialError(403, 'user_disabled');
  }
  const enrolledAt = stored.enrolledAuthTime == null
    ? stored.createdAt?.toMillis()
    : stored.enrolledAuthTime * 1000;
  const validAfter = Date.parse(user?.tokensValidAfterTime);
  const accepted = await db.runTransaction(async (transaction) => {
    const [current, device, deleted, security] = await Promise.all([
      transaction.get(reference),
      transaction.get(db.doc(`users/${stored.uid}/devices/${stored.deviceId}`)),
      transaction.get(db.doc(`deleted_accounts/${stored.uid}`)),
      transaction.get(db.doc(`account_security/${stored.uid}`)),
    ]);
    const currentKey = current.data();
    if (!currentKey || currentKey.uid !== stored.uid || currentKey.deviceId !== stored.deviceId
      || currentKey.publicKey !== stored.publicKey || currentKey.counter !== stored.counter
      || currentKey.createdAt?.toMillis() !== stored.createdAt?.toMillis()) return false;
    if (!user || deleted.exists) {
      transaction.delete(reference);
      return false;
    }
    if (!user.emailVerified || device.data()?.status !== 'active' || !Number.isFinite(enrolledAt)
      || (Number.isFinite(validAfter) && enrolledAt < validAfter)
      || enrolledAt < (security.data()?.minAuthTime || 0) * 1000
      || !(currentKey.expiresAt?.toMillis() > Date.now())) return false;
    transaction.update(reference, {
      counter: authenticationInfo.newCounter,
      lastUsedAt: Timestamp.now(),
    });
    return true;
  });
  if (!accepted) throw new RestoreCredentialError(401, 'restore_credential_unknown');
  return { customToken: await getAuth().createCustomToken(user.uid, { restoreAuthTime: Math.floor(enrolledAt / 1000) }) };
};

export const restoreCredentials = onRequest(
  {
    region: 'europe-west1',
    timeoutSeconds: 30,
    memory: '256MiB',
    maxInstances: 10,
  },
  async (request, response) => {
    response.set('Cache-Control', 'no-store');
    response.set('Content-Type', 'application/json; charset=utf-8');
    if (request.method !== 'POST') {
      response.set('Allow', 'POST');
      response.status(405).json({ error: 'method_not_allowed' });
      return;
    }

    try {
      if (request.rawBody?.length > MAX_REQUEST_BYTES) {
        throw new RestoreCredentialError(413, 'request_too_large');
      }
      const action = request.body?.action;
      let result;
      if (action === 'registrationOptions') {
        const deviceId = typeof request.body?.deviceId === 'string' ? request.body.deviceId : '';
        const identity = await getBearerIdentity(request, { allowExpiredAuthAge: true });
        await limitRequests(`registration:${identity.uid}`, 12);
        let metadata = {};
        if (identity.authAge > MAX_ENROLLMENT_AUTH_AGE_SECONDS) {
          await verifyRenewalAssertion(identity.uid, deviceId, request.body);
          metadata = { renewed: true, deviceId };
        }
        result = { options: await createRegistrationOptions(identity.uid, metadata) };
      } else if (action === 'register') {
        const identity = await getBearerIdentity(request, { allowExpiredAuthAge: true });
        await limitRequests(`registration:${identity.uid}`, 12);
        await registerCredential(identity, request.body);
        result = { registered: true };
      } else if (action === 'authenticationOptions') {
        await limitRequests(`authentication:${getClientIp(request)}`, 40);
        result = { options: await createAuthenticationOptions() };
      } else if (action === 'signIn') {
        await limitRequests(`authentication:${getClientIp(request)}`, 40);
        result = await signInWithCredential(request.body);
      } else {
        throw new RestoreCredentialError(400, 'action_invalid');
      }
      response.status(200).json(result);
    } catch (error) {
      const isPublicError = error instanceof RestoreCredentialError;
      if (!isPublicError) {
        console.error('restoreCredentials failed', {
          code: error?.code || 'unknown',
          name: error?.name || 'Error',
        });
      }
      response.status(isPublicError ? error.status : 500).json({
        error: isPublicError ? error.publicCode : 'internal_error',
      });
    }
  },
);
