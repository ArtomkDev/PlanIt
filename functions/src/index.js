import { createHash } from 'node:crypto';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getAppCheck } from 'firebase-admin/app-check';
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore';
import { defineSecret, defineString } from 'firebase-functions/params';
import { onRequest } from 'firebase-functions/v2/https';
import { onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import nodemailer from 'nodemailer';
import {
  SignJWT,
  createRemoteJWKSet,
  importPKCS8,
  jwtVerify,
} from 'jose';

import {
  createAccountActionEmailContent,
  normalizeAccountEmailLocale,
} from './accountActionEmailTemplates.js';
import {
  ACCOUNT_ACTION_HANDLER_BASE_URL,
  SMTP_HOST,
  SMTP_PORT,
  SMTP_USER,
} from './accountEmailConfig.js';
import { restoreCredentials as restoreCredentialsHandler } from './restoreCredentials.js';
import { iosWidgetCloud as iosWidgetCloudHandler } from './iosWidgetCloud.js';
import { completeAccountDeletion as accountDeletionHandler } from './accountDeletion.js';
import { accountRef, deliverOrbitWelcome, getOrCreateAccountAccess, ownerRef } from './accountAccess.js';
import {
  billingConfiguration, claimWeeklyPlan, closeCheckout, getWebPortal, handleBillingEvent, paddlePricePattern,
  prepareBilling, reconcileSubscriptions, reserveCheckout, sandboxActions, simulateSubscription, startPremiumTrial,
  syncSubscription, transactionPattern,
} from './premium.js';
import {
  finishOrbitCancellation, needsCancellationCheck, orbitRefund, reconcileOrbitRequests, signalOrbitRefund, validRefundRequest,
} from './orbitRefunds.js';
import { handleAttachmentUpload } from './attachmentQuota.js';
import { isCollaborationAction, liveOperation } from './liveSchedules.js';
import { handleAccountAvatar } from './accountAvatars.js';
import { handleAccountDiagnostics } from './accountDiagnostics.js';
export { updateLiveSchedule, notifyLiveFollowers, removeCopyMembers, updateMemberPhoto } from './liveSchedules.js';
import { handleTaskAssistant } from './taskAssistant.js';
import { handleOwnerAccess, isOwnerSignIn, ownerStage } from './ownerAccess.js';
import { getClientIp, guardAccountRequest, hasValidSessionTime, MAX_FIREBASE_REAUTH_AGE_SECONDS } from './httpUtils.js';
import { handleRecognition } from './scheduleRecognition/handler.js';
import website from './website.generated.cjs';

if (getApps().length === 0) {
  initializeApp();
}

export { syncScheduleWidgets, syncScheduleSettings, dispatchScheduleSync } from './scheduleSync.js';
export { detachStalePushTokens, notifyScheduleAccess } from './devicePush.js';
export const restoreCredentials = restoreCredentialsHandler;
export const iosWidgetCloud = iosWidgetCloudHandler;
export const completeAccountDeletion = accountDeletionHandler;

const APPLE_CLIENT_ID = defineSecret('APPLE_CLIENT_ID');
const APPLE_KEY_ID = defineSecret('APPLE_KEY_ID');
const APPLE_PRIVATE_KEY = defineSecret('APPLE_PRIVATE_KEY');
const APPLE_TEAM_ID = defineSecret('APPLE_TEAM_ID');
const isDevelopmentProject = process.env.GCLOUD_PROJECT === 'planitflow-dev';
// Only the Dev mail handlers require this secret. Declaring a global parameter
// would also require it during discovery of unrelated Dev functions.
const SMTP_APP_PASSWORD = isDevelopmentProject ? 'DEV_SMTP_APP_PASSWORD' : defineSecret('SMTP_APP_PASSWORD');
const DEV_SMTP_USER = defineString('DEV_SMTP_USER', { default: '' });
const DEV_ACCOUNT_ACTION_ORIGIN = defineString('DEV_ACCOUNT_ACTION_ORIGIN', { default: '' });
const PASSWORD_RESET_CONTINUE_URL = defineString(
  'PASSWORD_RESET_CONTINUE_URL',
  { default: '' },
);

const APPLE_ISSUER = 'https://appleid.apple.com';
const APPLE_KEYS_URL = new URL(`${APPLE_ISSUER}/auth/keys`);
const APPLE_TOKEN_URL = `${APPLE_ISSUER}/auth/token`;
const APPLE_REVOKE_URL = `${APPLE_ISSUER}/auth/revoke`;
const APPLE_JWKS = createRemoteJWKSet(APPLE_KEYS_URL);
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_AUTHORIZATION_CODE_LENGTH = 4096;
const ACCOUNT_EMAIL_COOLDOWN_MS = 60 * 1000;
const IOS_BUNDLE_ID = 'com.artomk.planit';
const ANDROID_PACKAGE_NAME = 'com.artomk.planit';
const NESTED_ACTION_LINK_PARAMS = ['link', 'deep_link_id'];
let smtpTransporter = null;

class PublicFunctionError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.publicCode = code;
  }
}

const postAppleForm = async (url, parameters) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(parameters),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  return response;
};

const createAppleClientSecret = async () => {
  const privateKeyValue = APPLE_PRIVATE_KEY.value().replace(/\\n/g, '\n');
  const privateKey = await importPKCS8(privateKeyValue, 'ES256');

  return new SignJWT({})
    .setProtectedHeader({
      alg: 'ES256',
      kid: APPLE_KEY_ID.value(),
    })
    .setIssuer(APPLE_TEAM_ID.value())
    .setSubject(APPLE_CLIENT_ID.value())
    .setAudience(APPLE_ISSUER)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
};

const verifyFirebaseIdToken = async (request) => {
  const authorization = String(request.get('Authorization') || '');
  const match = authorization.match(/^Bearer ([A-Za-z0-9._~-]+)$/);
  if (!match) {
    throw new PublicFunctionError(401, 'unauthenticated');
  }

  try {
    return await getAuth().verifyIdToken(match[1], true);
  } catch {
    throw new PublicFunctionError(401, 'invalid_firebase_token');
  }
};

const getVerifiedAccount = async (request) => {
  const identity = await verifyFirebaseIdToken(request);
  const db = getFirestore();
  const [security, deletion] = await Promise.all([
    db.doc(`account_security/${identity.uid}`).get(),
    db.doc(`deleted_accounts/${identity.uid}`).get(),
  ]);
  if (deletion.exists || !hasValidSessionTime(identity, security.data()?.minAuthTime)) {
    throw new PublicFunctionError(401, 'invalid_firebase_token');
  }
  return { identity, security: security.data() };
};

const getVerifiedFirebaseIdentity = async request => (await getVerifiedAccount(request)).identity;

const recognitionEnabled = process.env.PLANIT_RECOGNITION_ENABLED === 'true';
const assistantEnabled = process.env.PLANIT_TASK_ASSISTANT_ENABLED === 'true';
const recognitionKey = recognitionEnabled || assistantEnabled
  ? defineSecret(isDevelopmentProject ? 'DEV_RECOGNITION_KEY' : 'RECOGNITION_KEY')
  : null;

const recognitionSalt = recognitionKey
  ? defineSecret(isDevelopmentProject ? 'DEV_RECOGNITION_SALT' : 'RECOGNITION_SALT')
  : null;

const assistantKey = assistantEnabled && process.env.PLANIT_ASSISTANT_DEDICATED_KEY === 'true'
  ? defineSecret(isDevelopmentProject ? 'DEV_ASSISTANT_KEY' : 'ASSISTANT_KEY') : recognitionKey;

const aiOptions = {
  region: 'europe-west1', maxInstances: 3,
  cors: isDevelopmentProject ? [
    /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/,
    'https://planitflow-dev.web.app', 'https://planitflow-dev.firebaseapp.com',
  ] : [website.WEB_APP_URL],
  ...(isDevelopmentProject && { serviceAccount: 'planit-recognition@planitflow-dev.iam.gserviceaccount.com' }),
};

export const recognizeSchedule = onRequest(
  { ...aiOptions, secrets: recognitionEnabled ? [recognitionKey, recognitionSalt] : [],
    concurrency: 1, memory: '1GiB', timeoutSeconds: 120 },
  guardAccountRequest((request, response) => handleRecognition(request, response, {
    apiKey: recognitionEnabled && recognitionKey.value(), salt: recognitionEnabled && recognitionSalt.value(),
    verifyIdentity: getVerifiedFirebaseIdentity,
  }), { maxBytes: 20 * 1024 * 1024 + 1024, burst: 4 }),
);

// Allow five 1,500-character excerpts and 40 subject names, including JSON escapes.
export const taskAssistant = onRequest(
  { ...aiOptions, secrets: assistantEnabled ? [assistantKey, recognitionSalt] : [],
    concurrency: 4, timeoutSeconds: 60 },
  guardAccountRequest((request, response) => handleTaskAssistant(request, response, {
    apiKey: assistantEnabled && assistantKey.value(), salt: assistantEnabled && recognitionSalt.value(),
    verifyIdentity: getVerifiedFirebaseIdentity,
  }), { maxBytes: 96 * 1024, burst: 6 }),
);

// Every photo passes moderation before anyone else can open it, so the endpoint stays closed without a key.
export const accountAvatar = onRequest(
  { region: 'europe-west1', cors: isDevelopmentProject ? true : [website.WEB_APP_URL],
    secrets: assistantKey ? [assistantKey] : [], maxInstances: 5, concurrency: 8, memory: '512MiB', timeoutSeconds: 60 },
  guardAccountRequest((request, response) => handleAccountAvatar(request, response, {
    db: getFirestore(), apiKey: assistantKey?.value(), verifyAccount: getVerifiedAccount,
  }), { maxBytes: 720 * 1024, burst: 6 }),
);

export const accountDiagnostics = onRequest(
  { region: 'europe-west1', cors: isDevelopmentProject ? true : [website.WEB_APP_URL],
    maxInstances: 5, timeoutSeconds: 30 },
  guardAccountRequest((request, response) => handleAccountDiagnostics(request, response, {
    db: getFirestore(), verifyAccount: getVerifiedAccount,
  }), { maxBytes: 96 * 1024, burst: 12 }),
);

export const reserveAttachmentUpload = onRequest(
  { region: 'europe-west1', cors: isDevelopmentProject ? true : [website.WEB_APP_URL],
    maxInstances: 10, timeoutSeconds: 30 },
  guardAccountRequest((request, response) => handleAttachmentUpload(request, response, getVerifiedFirebaseIdentity),
    { maxBytes: 1024 }),
);

const getFirebaseIdentity = async (request) => {
  const identity = await getVerifiedFirebaseIdentity(request);
  if (identity.firebase?.sign_in_provider === 'custom' || identity.restoreAuthTime != null) {
    throw new PublicFunctionError(401, 'recent_reauthentication_required');
  }
  const authAgeSeconds =
    Math.floor(Date.now() / 1000) - Number(identity.auth_time || 0);
  if (
    !Number.isFinite(authAgeSeconds) ||
    authAgeSeconds < -30 ||
    authAgeSeconds > MAX_FIREBASE_REAUTH_AGE_SECONDS
  ) {
    throw new PublicFunctionError(401, 'recent_reauthentication_required');
  }
  return identity;
};

const exchangeAuthorizationCode = async (
  authorizationCode,
  clientSecret,
) => {
  let response;
  try {
    response = await postAppleForm(APPLE_TOKEN_URL, {
      client_id: APPLE_CLIENT_ID.value(),
      client_secret: clientSecret,
      code: authorizationCode,
      grant_type: 'authorization_code',
    });
  } catch {
    throw new PublicFunctionError(502, 'apple_code_exchange_failed');
  }

  if (!response.ok) {
    throw new PublicFunctionError(502, 'apple_code_exchange_failed');
  }

  let tokenResponse;
  try {
    tokenResponse = await response.json();
  } catch {
    throw new PublicFunctionError(502, 'apple_token_response_invalid');
  }
  if (
    typeof tokenResponse.id_token !== 'string' ||
    (
      typeof tokenResponse.refresh_token !== 'string' &&
      typeof tokenResponse.access_token !== 'string'
    )
  ) {
    throw new PublicFunctionError(502, 'apple_token_response_invalid');
  }

  return tokenResponse;
};

const assertAppleIdentityMatchesFirebaseUser = async (
  firebaseUserId,
  appleIdentityToken,
) => {
  let appleIdentity;
  try {
    appleIdentity = await jwtVerify(appleIdentityToken, APPLE_JWKS, {
      audience: APPLE_CLIENT_ID.value(),
      issuer: APPLE_ISSUER,
    });
  } catch {
    throw new PublicFunctionError(502, 'apple_identity_invalid');
  }

  const firebaseUser = await getAuth().getUser(firebaseUserId);
  const linkedAppleProvider = firebaseUser.providerData.find(
    ({ providerId }) => providerId === 'apple.com',
  );

  if (
    !linkedAppleProvider ||
    linkedAppleProvider.uid !== appleIdentity.payload.sub
  ) {
    throw new PublicFunctionError(403, 'apple_identity_mismatch');
  }
};

const revokeAppleToken = async (tokenResponse, clientSecret) => {
  const isRefreshToken = typeof tokenResponse.refresh_token === 'string';
  const token = isRefreshToken
    ? tokenResponse.refresh_token
    : tokenResponse.access_token;
  let response;
  try {
    response = await postAppleForm(APPLE_REVOKE_URL, {
      client_id: APPLE_CLIENT_ID.value(),
      client_secret: clientSecret,
      token,
      token_type_hint: isRefreshToken ? 'refresh_token' : 'access_token',
    });
  } catch {
    throw new PublicFunctionError(502, 'apple_token_revocation_failed');
  }

  if (!response.ok) {
    throw new PublicFunctionError(502, 'apple_token_revocation_failed');
  }
};

const getAccountEmailRateLimitRef = (key) => (
  getFirestore().collection('_internalPasswordEmailRateLimits').doc(key)
);

const claimAccountEmailRateLimit = async (key, {
  cooldownMs = ACCOUNT_EMAIL_COOLDOWN_MS,
  maxRequests = 1,
} = {}) => {
  const rateLimitRef = getAccountEmailRateLimitRef(key);
  const now = Date.now();

  await getFirestore().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(rateLimitRef);
    const data = snapshot.data();
    const nextAllowedAt = Number(data?.nextAllowedAt) || 0;
    const activeWindow = nextAllowedAt > now;
    const requestCount = activeWindow ? Number(data?.requestCount) || 1 : 0;
    if (requestCount >= maxRequests) {
      throw new PublicFunctionError(429, 'too_many_requests');
    }
    transaction.set(rateLimitRef, {
      nextAllowedAt: activeWindow ? nextAllowedAt : now + cooldownMs,
      requestCount: requestCount + 1,
      updatedAt: now,
      expiresAt: Timestamp.fromMillis(now + cooldownMs + 86_400_000),
    });
  });
};

const getAccountActionContinueUrl = (locale, purpose) => {
  const configuredUrl = PASSWORD_RESET_CONTINUE_URL.value().trim();
  const fallbackUrl = getAccountActionOrigin() + '/';

  let continueUrl;
  try {
    continueUrl = new URL(configuredUrl || fallbackUrl);
  } catch {
    throw new PublicFunctionError(503, 'email_service_unavailable');
  }
  if (continueUrl.protocol !== 'https:' || (isDevelopmentProject
    && [ACCOUNT_ACTION_HANDLER_BASE_URL, website.WEB_APP_URL].includes(continueUrl.origin))) {
    throw new PublicFunctionError(503, 'email_service_unavailable');
  }

  continueUrl.searchParams.set('accountAction', purpose);
  if (purpose === 'addPassword' || purpose === 'resetPassword') {
    continueUrl.searchParams.set('passwordAction', purpose);
  } else {
    continueUrl.searchParams.delete('passwordAction');
  }
  continueUrl.searchParams.set('lang', locale);
  return continueUrl.toString();
};

const getAccountActionOrigin = () => {
  if (!isDevelopmentProject) return ACCOUNT_ACTION_HANDLER_BASE_URL;
  try {
    const url = new URL(DEV_ACCOUNT_ACTION_ORIGIN.value());
    if (url.protocol === 'https:' && url.origin !== ACCOUNT_ACTION_HANDLER_BASE_URL && url.origin !== website.WEB_APP_URL) {
      return url.origin;
    }
  } catch {
    // Development mail stays unavailable until its own handler is configured.
  }
  throw new PublicFunctionError(503, 'email_service_unavailable');
};

const findAccountActionUrl = (url, depth = 0) => {
  if (url.searchParams.get('mode') && url.searchParams.get('oobCode')) {
    return url;
  }
  if (depth >= 2) return null;

  for (const paramName of NESTED_ACTION_LINK_PARAMS) {
    const nestedLink = url.searchParams.get(paramName);
    if (!nestedLink) continue;

    try {
      const nestedUrl = new URL(nestedLink);
      const actionUrl = findAccountActionUrl(nestedUrl, depth + 1);
      if (actionUrl) return actionUrl;
    } catch {
      // Ignore malformed nested links and fail with a public error below.
    }
  }

  return null;
};

const buildAccountActionLink = (firebaseActionLink, locale) => {
  let generatedUrl;
  let actionUrl;
  try {
    generatedUrl = new URL(firebaseActionLink);
    actionUrl = new URL(
      '/' + locale + '/auth/action',
      getAccountActionOrigin(),
    );
  } catch {
    throw new PublicFunctionError(503, 'email_service_unavailable');
  }

  const accountActionUrl = findAccountActionUrl(generatedUrl);
  if (!accountActionUrl) {
    throw new PublicFunctionError(503, 'email_service_unavailable');
  }

  for (const [key, value] of accountActionUrl.searchParams) {
    actionUrl.searchParams.append(key, value);
  }
  actionUrl.searchParams.set('lang', locale);

  for (const requiredParam of ['mode', 'oobCode', 'apiKey']) {
    if (!actionUrl.searchParams.get(requiredParam)) {
      throw new PublicFunctionError(503, 'email_service_unavailable');
    }
  }

  return actionUrl.toString();
};

const getSmtpTransporter = (sender) => {
  if (smtpTransporter) return smtpTransporter;

  const password = isDevelopmentProject ? process.env[SMTP_APP_PASSWORD] : SMTP_APP_PASSWORD.value();
  const appPassword = (password ?? '').replace(/\s/g, '');
  if (!/^[A-Za-z0-9]{16}$/.test(appPassword)) {
    throw new PublicFunctionError(503, 'email_service_unavailable');
  }

  smtpTransporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: true,
    auth: {
      user: sender,
      pass: appPassword,
    },
    connectionTimeout: REQUEST_TIMEOUT_MS,
    greetingTimeout: REQUEST_TIMEOUT_MS,
    socketTimeout: REQUEST_TIMEOUT_MS,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return smtpTransporter;
};

const sendAccountActionMessage = async ({ userRecord, locale, purpose, newEmail }) => {
  const sender = isDevelopmentProject ? DEV_SMTP_USER.value().trim() : SMTP_USER;
  if (!sender || (isDevelopmentProject && sender.toLowerCase() === SMTP_USER.toLowerCase())) {
    throw new PublicFunctionError(503, 'email_service_unavailable');
  }
  const settings = {
    url: getAccountActionContinueUrl(locale, purpose),
    handleCodeInApp: true,
    iOS: {
      bundleId: IOS_BUNDLE_ID,
    },
    android: {
      packageName: ANDROID_PACKAGE_NAME,
      installApp: false,
    },
  };
  let firebaseActionLink;
  if (purpose === 'verifyEmail') {
    firebaseActionLink = await getAuth().generateEmailVerificationLink(userRecord.email, settings);
  } else if (purpose === 'verifyAndChangeEmail') {
    firebaseActionLink = await getAuth().generateVerifyAndChangeEmailLink(userRecord.email, newEmail, settings);
  } else {
    firebaseActionLink = await getAuth().generatePasswordResetLink(userRecord.email, settings);
  }
  const actionLink = buildAccountActionLink(firebaseActionLink, locale);
  const message = createAccountActionEmailContent({
    purpose,
    locale,
    displayName: userRecord.displayName,
    actionLink,
    inlineLogo: true,
  });
  await getSmtpTransporter(sender).sendMail({
    from: {
      name: 'PlanIt',
      address: sender,
    },
    to: purpose === 'verifyAndChangeEmail' ? newEmail : userRecord.email,
    subject: message.subject,
    text: message.text,
    html: message.html,
    attachments: message.attachments,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
};

const respondWithAccountEmailError = (error, response, functionName) => {
  if (error?.code === 'auth/email-already-exists') {
    error = new PublicFunctionError(409, 'email_already_in_use');
  }
  const isPublicError = error instanceof PublicFunctionError;
  if (!isPublicError) {
    console.error(functionName + ' failed', {
      code: error?.code || 'unknown',
      name: error?.name || 'Error',
    });
  }
  response.status(isPublicError ? error.status : 500).json({
    error: isPublicError ? error.publicCode : 'internal_error',
  });
};

const { enabled: billingEnabled, access: billingAccess, paddlePrices, nativeProducts, iosPublicKey, appStoreSandboxUids } =
  billingConfiguration(process.env, isDevelopmentProject);
const billingKey = billingEnabled && defineSecret(isDevelopmentProject ? 'DEV_REVENUECAT_API_KEY' : 'REVENUECAT_API_KEY');
const portalKey = !isDevelopmentProject && paddlePrices.length > 0 && defineSecret('PADDLE_PORTAL_KEY');
const webhookKey = (billingEnabled || process.env.PLANIT_REVENUECAT_WEBHOOK_TEST === 'true')
  && defineSecret(isDevelopmentProject ? 'DEV_REVENUECAT_WEBHOOK' : 'REVENUECAT_WEBHOOK');
const refundNotifications = !!portalKey && process.env.PLANIT_ORBIT_REFUND_NOTIFICATIONS === 'true';
const refundKey = refundNotifications && process.env.GCLOUD_PROJECT === 'planit-hub'
  && process.env.PLANIT_ORBIT_AUTO_REFUNDS === 'true' && defineSecret('PADDLE_REFUND_KEY');
const cancelKey = refundKey && process.env.PLANIT_ORBIT_CANCEL_REFUNDED === 'true' && defineSecret('PADDLE_CANCEL_KEY');
const billingOptions = () => ({
  apiKey: billingKey.value(), allowSandbox: isDevelopmentProject, paddlePrices, nativeProducts, appStoreSandboxUids,
});
const refundOptions = () => ({
  ...billingOptions(), portalKey: portalKey.value(),
  automaticRefunds: !!refundKey,
});
const operationId = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;

const collaborationErrors = new Map([
  ['invalid_class', 400], ['not_found', 404], ['protected_class', 409], ['stale_version', 409],
  ['backup_unavailable', 409], ['limit_reached', 429],
]);

export const liveSchedules = onRequest(
  { region: 'europe-west1', cors: isDevelopmentProject ? true : [website.WEB_APP_URL], maxInstances: 10 },
  guardAccountRequest(async (request, response) => {
    try {
      if (request.body.action === 'preview') {
        const preview = await liveOperation(getFirestore(), null, request.body);
        if (!preview) throw new PublicFunctionError(404, 'not_found');
        return response.json(preview);
      }
      const { identity, security } = await getVerifiedAccount(request);
      if (!identity.email_verified || security?.restrictedUntil > Date.now()) {
        throw new PublicFunctionError(403, 'forbidden');
      }
      const collaboration = isCollaborationAction(request.body.action);
      if (collaboration) {
        const token = request.get('X-Firebase-AppCheck');
        if (!token || token.length > 4096) throw new PublicFunctionError(403, 'app_check');
        const app = await getAppCheck().verifyToken(token, { consume: true }).catch(() => null);
        if (app?.alreadyConsumed !== false) throw new PublicFunctionError(403, 'app_check');
      }
      const result = await liveOperation(getFirestore(), identity.uid, request.body,
        { name: identity.name, ...(collaboration && { identity }) });
      if (!result) throw new PublicFunctionError(404, 'not_found');
      return response.json(result);
    } catch (error) {
      const status = collaborationErrors.get(error.message);
      respondWithAccountEmailError(status ? new PublicFunctionError(status, error.message) : error, response, 'liveSchedules');
    }
  }),
);

export const premiumAccess = onRequest(
  { region: 'europe-west1', cors: isDevelopmentProject ? true : [website.WEB_APP_URL], maxInstances: 5,
    timeoutSeconds: 30, secrets: [billingKey, portalKey].filter(Boolean) },
  guardAccountRequest(async (request, response) => {
    try {
      const receivedAt = Date.now();
      const { action, id } = request.body;
      const simulation = isDevelopmentProject && sandboxActions.has(action);
      const plan = action === 'claimPlan';
      const welcome = action === 'reserveOrbitWelcome' || action === 'confirmOrbitWelcome';
      const nativeCheckout = action === 'checkoutNative';
      const portal = ['manageWeb', 'methodsWeb', 'updatePaymentWeb', 'cancelWeb'].includes(action);
      const refund = action === 'refundPreview' || action === 'requestRefund';
      const idPattern = plan || welcome || action === 'closeWeb' || action === 'closeNative' ? operationId
        : action === 'cancelWeb' ? transactionPattern : action === 'checkoutWeb' ? paddlePricePattern
          : nativeCheckout ? /^(app_store|play_store)$/ : null;
      const fields = Object.keys(request.body).length;
      const valid = refund ? validRefundRequest(request.body)
        : idPattern ? fields === 2 && typeof id === 'string' && idPattern.test(id)
          : fields === 1 && (simulation || portal || ['trial', 'prepare', 'prepareWeb', 'sync'].includes(action));
      if (!valid) throw new PublicFunctionError(400, 'invalid_request');
      const { identity, security } = await getVerifiedAccount(request);
      if (!identity.email_verified) throw new PublicFunctionError(403, 'verified_email_required');
      const db = getFirestore();
      if (welcome) return response.json(await deliverOrbitWelcome(db, identity.uid, action, id));
      if (plan) {
        const result = await claimWeeklyPlan(db, identity.uid, request.body.id);
        if (!result) throw new PublicFunctionError(409, 'account_unavailable');
        return response.json(result);
      }
      if (simulation) {
        const result = await simulateSubscription(db, identity.uid, action);
        if (!result) throw new PublicFunctionError(409, 'sandbox_unavailable');
        return response.json(result);
      }
      if (action === 'trial') {
        if (process.env.PLANIT_PREMIUM_TRIAL_ENABLED !== 'true' || !await startPremiumTrial(db, identity.uid)) {
          throw new PublicFunctionError(409, 'trial_unavailable');
        }
        return response.json({ active: true });
      }
      if (!billingEnabled || (action === 'prepare' && !billingAccess.billingAvailable)
        || (nativeCheckout && (!billingAccess.storeProducts?.[id] || security?.restrictedUntil > Date.now()))
        || ((portal || refund) && !billingAccess.webBillingAvailable)
        || ((refund || action === 'cancelWeb') && (!portalKey || request.get('Origin') !== website.WEB_APP_URL))
        || (['prepareWeb', 'checkoutWeb'].includes(action) && (!billingAccess.webPriceId
          || security?.restrictedUntil > Date.now() || (action === 'checkoutWeb' && id !== billingAccess.webPriceId)))) {
        throw new PublicFunctionError(503, 'billing_disabled');
      }
      if (action === 'closeWeb' || action === 'closeNative') {
        await closeCheckout(db, identity.uid, id);
        return response.json({ ok: true });
      }
      if (refund) {
        const result = await orbitRefund(db, identity.uid, request.body, refundOptions(), receivedAt);
        if (!result) throw new PublicFunctionError(409, 'refund_unavailable');
        return response.json(result);
      }
      if (portal) {
        const account = (await accountRef(db, identity.uid).get()).data();
        if (!account?.billingId) throw new PublicFunctionError(409, 'portal_unavailable');
        const url = await getWebPortal(account.billingId, {
          ...billingOptions(), portalKey: portalKey && portalKey.value(), expectedTransaction: id,
        }, action, account.paddlePortalId);
        if (!url) throw new PublicFunctionError(409, 'portal_unavailable');
        return response.json({ url });
      }
      const billingId = await prepareBilling(db, identity.uid);
      if (!billingId) throw new PublicFunctionError(409, 'account_unavailable');
      if (action === 'prepare') return response.json({ billingId, storeProducts: billingAccess.storeProducts, iosPublicKey });
      if (action === 'prepareWeb') return response.json({ billingId, priceId: billingAccess.webPriceId });
      const active = await syncSubscription(db, accountRef(db, identity.uid), billingId, billingOptions());
      if ((action === 'checkoutWeb' || nativeCheckout) && !active) {
        const reservation = await reserveCheckout(db, identity.uid, billingId, Date.now(),
          nativeCheckout ? id : 'paddle', nativeCheckout ? billingAccess.storeProducts[id] : billingAccess.webPriceId);
        if (!reservation) throw new PublicFunctionError(409, 'account_unavailable');
        return response.json(nativeCheckout ? { ...reservation, productId: billingAccess.storeProducts[id] } : reservation);
      }
      return response.json({ active });
    } catch (error) {
      respondWithAccountEmailError(error, response, 'premiumAccess');
    }
  }, { maxBytes: 128, burst: 12 }),
);

export const reconcilePremium = onSchedule({
  schedule: 'every 30 minutes', region: 'europe-west1', timeoutSeconds: 480, maxInstances: 1,
  secrets: [billingKey, portalKey, refundKey, refundNotifications && SMTP_APP_PASSWORD].filter(Boolean),
}, async () => {
  if (!billingEnabled) return;
  const db = getFirestore();
  await reconcileSubscriptions(db, billingOptions());
  if (portalKey) {
    const notify = refundNotifications && (async ({ id, reason, paidAt, attempted }) => {
      await getSmtpTransporter(SMTP_USER).sendMail({
        from: SMTP_USER, to: SMTP_USER, subject: 'PlanIt Orbit — запит на повернення ' + id,
        text: [reason, 'Дата платежу (UTC) ' + new Date(paidAt).toISOString(), id,
          attempted ? 'Результат автоматичного запиту невідомий. Перевірте коригування в Paddle перед будь-якою дією.'
            : 'Перевірте платіж і попередні повернення в Paddle → Transactions перед рішенням.',
          'Для повернення скористайтеся Paddle. Для відмови скористайтеся командою orbit:refunds у PlanIt.'].join('\n'),
      });
    });
    await reconcileOrbitRequests(db, { ...refundOptions(), refundKey: refundKey && refundKey.value() }, notify);
  }
});

export const finishRefundedOrbit = cancelKey && onDocumentUpdated({
  document: '_internalOrbitRefunds/{transactionId}', region: 'europe-west1', retry: true,
  timeoutSeconds: 45, maxInstances: 3, secrets: [portalKey, refundKey, cancelKey],
}, async event => {
  if (!needsCancellationCheck(event.data.before.data(), event.data.after.data())) return;
  await finishOrbitCancellation(getFirestore(), event.params.transactionId, {
    allowSandbox: false, paddlePrices, portalKey: portalKey.value(), refundKey: refundKey.value(), cancelKey: cancelKey.value(),
  });
});

export const premiumWebhook = onRequest(
  { region: 'europe-west1', cors: false, maxInstances: 5, timeoutSeconds: 30,
    secrets: [billingKey, webhookKey].filter(Boolean) },
  guardAccountRequest(async (request, response) => {
    if (!webhookKey) return response.status(503).end();
    try {
      return await handleBillingEvent(request, response, getFirestore(), {
        ...(billingEnabled && billingOptions()), webhookSecret: webhookKey.value(),
        ...(cancelKey && { onRefund: signalOrbitRefund }),
      });
    } catch {
      return response.status(503).end();
    }
  }, { maxBytes: 131072 }),
);

export const getAccountPublicId = onRequest(
  {
    region: 'europe-west1',
    cors: isDevelopmentProject ? true : [website.WEB_APP_URL],
    maxInstances: 10, timeoutSeconds: 30,
  },
  guardAccountRequest(async (request, response) => {
    try {
      if (Object.keys(request.body).length) throw new PublicFunctionError(400, 'invalid_request');
      const { identity, security } = await getVerifiedAccount(request);
      if (!identity.email_verified) throw new PublicFunctionError(403, 'verified_email_required');
      const db = getFirestore();
      const [account, owner] = await Promise.all([getOrCreateAccountAccess(db, identity.uid), ownerRef(db).get()]);
      const restrictedUntil = security?.restrictedUntil;
      const administration = isOwnerSignIn(identity) && !(restrictedUntil > Date.now())
        && ownerStage(owner.data(), identity.uid, account.publicId);
      response.status(200).json({
        ...account, ...billingAccess, ...(administration && { administration }),
        accessRevision: security?.accessRevision ?? 0, serverTime: Date.now(),
        ...(restrictedUntil > Date.now() && { restrictedUntil }),
      });
    } catch (error) {
      respondWithAccountEmailError(error, response, 'getAccountPublicId');
    }
  }, { maxBytes: 64, burst: 10 }),
);

const ownerOrigin = isDevelopmentProject ? 'https://planitflow-dev.firebaseapp.com' : website.WEB_APP_URL;
const announcementsEnabled = process.env.PLANIT_ANNOUNCEMENTS_ENABLED === 'true';
const moderationKey = announcementsEnabled
  ? defineSecret(isDevelopmentProject ? 'DEV_ANNOUNCEMENT_MODERATION_KEY' : 'ANNOUNCEMENT_MODERATION_KEY')
  : null;
// The owner endpoint never receives the moderation key or a large upload.
export const reviewAnnouncement = onRequest(
  {
    secrets: moderationKey ? [moderationKey] : [],
    region: 'europe-west1', cors: [ownerOrigin], maxInstances: 2, concurrency: 2, timeoutSeconds: 45,
    serviceAccount: isDevelopmentProject
      ? 'planit-recognition@planitflow-dev.iam.gserviceaccount.com'
      : 'planit-announcements@planit-hub.iam.gserviceaccount.com',
  },
  guardAccountRequest((request, response) => handleOwnerAccess(request, response, {
    db: getFirestore(), origin: ownerOrigin, verifyIdentity: getFirebaseIdentity,
    moderation: { apiKey: moderationKey?.value() }, deployed: { announcements: announcementsEnabled },
  }), { maxBytes: 288 * 1024, burst: 4 }),
);

export const manageAccountAccess = onRequest(
  {
    secrets: isDevelopmentProject && assistantEnabled ? [recognitionSalt] : [],
    region: 'europe-west1', cors: [ownerOrigin], maxInstances: 2, concurrency: 4, timeoutSeconds: 30,
    serviceAccount: isDevelopmentProject
      ? 'planit-recognition@planitflow-dev.iam.gserviceaccount.com'
      : 'planit-access@planit-hub.iam.gserviceaccount.com',
  },
  guardAccountRequest((request, response) => handleOwnerAccess(request, response, {
    salt: isDevelopmentProject && assistantEnabled && recognitionSalt.value(),
    deployed: { assistant: assistantEnabled, recognition: recognitionEnabled, announcements: announcementsEnabled },
    db: getFirestore(), origin: ownerOrigin, verifyIdentity: getFirebaseIdentity,
  }), { maxBytes: 32768, burst: 12 }),
);

export const revokeAccountSessions = onRequest(
  {
    region: 'europe-west1',
    cors: isDevelopmentProject ? true : [website.WEB_APP_URL],
    maxInstances: 10,
    timeoutSeconds: 30,
  },
  guardAccountRequest(async (request, response) => {
    try {
      const identity = await getVerifiedFirebaseIdentity(request);
      const { uid } = identity;
      const db = getFirestore();
      const reference = db.doc(`account_security/${uid}`);
      await getAuth().revokeRefreshTokens(uid);
      const cutoff = Math.max(Math.floor(Date.now() / 1000), identity.auth_time) + 1;
      await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(reference);
        if (cutoff > (snapshot.data()?.minAuthTime || 0)) {
          const devices = await transaction.get(db.collection(`users/${uid}/devices`).select('status'));
          transaction.set(reference, { minAuthTime: cutoff }, { merge: true });
          for (const device of devices.docs) {
            if ((device.data().status || 'active') !== 'active') continue;
            transaction.set(device.ref, {
              status: 'revoked',
              revokedAt: FieldValue.serverTimestamp(),
              revokedReason: 'logout_all',
            });
          }
        }
      });
      response.status(204).send();
    } catch (error) {
      respondWithAccountEmailError(error, response, 'revokeAccountSessions');
    }
  }, { maxBytes: 0 }),
);

const onAccountEmailRequest = (functionName, handler, limits) => onRequest(
  {
    region: 'europe-west1',
    timeoutSeconds: 30,
    memory: '256MiB',
    maxInstances: 10,
    cors: isDevelopmentProject ? true : [website.WEB_APP_URL, ACCOUNT_ACTION_HANDLER_BASE_URL],
    secrets: [SMTP_APP_PASSWORD],
  },
  guardAccountRequest(async (request, response) => {
    try {
      await handler(request);
      response.status(204).send();
    } catch (error) {
      respondWithAccountEmailError(error, response, functionName);
    }
  }, limits),
);

export const sendAddPasswordEmail = onAccountEmailRequest('sendAddPasswordEmail', async (request) => {
  const firebaseIdentity = await getVerifiedFirebaseIdentity(request);
  const userRecord = await getAuth().getUser(firebaseIdentity.uid);
  if (!userRecord.email || userRecord.emailVerified !== true) {
    throw new PublicFunctionError(403, 'verified_email_required');
  }
  if (
    userRecord.providerData.some(
      ({ providerId }) => providerId === 'password',
    )
  ) {
    throw new PublicFunctionError(409, 'password_already_exists');
  }

  const locale = normalizeAccountEmailLocale(request.body?.locale);
  await claimAccountEmailRateLimit(userRecord.uid);
  await sendAccountActionMessage({
    userRecord,
    locale,
    purpose: 'addPassword',
  });
});

export const sendPasswordResetEmail = onAccountEmailRequest('sendPasswordResetEmail', async (request) => {
  const email = typeof request.body?.email === 'string'
    ? request.body.email.trim().toLowerCase()
    : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new PublicFunctionError(400, 'invalid_email');
  }

  const ipHash = createHash('sha256').update(getClientIp(request)).digest('hex');
  await claimAccountEmailRateLimit('reset-ip-' + ipHash, {
    cooldownMs: 10 * 60 * 1000,
    maxRequests: 10,
  });

  let userRecord;
  try {
    const emailHash = createHash('sha256').update(email).digest('hex');
    await claimAccountEmailRateLimit('reset-email-' + emailHash);
    userRecord = await getAuth().getUserByEmail(email);
    if (userRecord.disabled || (await getFirestore().doc(`deleted_accounts/${userRecord.uid}`).get()).exists) {
      return;
    }
    await claimAccountEmailRateLimit(userRecord.uid);
  } catch (error) {
    if (error?.code === 'auth/user-not-found' || error?.publicCode === 'too_many_requests') {
      // Unknown accounts and recipient cooldowns have the same public response.
      return;
    }
    throw error;
  }

  await sendAccountActionMessage({
    userRecord,
    locale: normalizeAccountEmailLocale(request.body?.locale),
    purpose: 'resetPassword',
  });
}, { burst: 10 });

export const sendAccountVerificationEmail = onAccountEmailRequest('sendAccountVerificationEmail', async (request) => {
  const identity = await getVerifiedFirebaseIdentity(request);
  const userRecord = await getAuth().getUser(identity.uid);
  if (!userRecord.email || userRecord.disabled) {
    throw new PublicFunctionError(403, 'email_unavailable');
  }
  if (userRecord.emailVerified) {
    return;
  }
  await claimAccountEmailRateLimit(userRecord.uid);
  await sendAccountActionMessage({
    userRecord,
    locale: normalizeAccountEmailLocale(request.body?.locale),
    purpose: 'verifyEmail',
  });
});

export const sendEmailChangeEmail = onAccountEmailRequest('sendEmailChangeEmail', async (request) => {
  const identity = await getFirebaseIdentity(request);
  const userRecord = await getAuth().getUser(identity.uid);
  if (!userRecord.email || !userRecord.emailVerified || userRecord.disabled) {
    throw new PublicFunctionError(403, 'verified_email_required');
  }
  const newEmail = typeof request.body?.newEmail === 'string'
    ? request.body.newEmail.trim().toLowerCase()
    : '';
  if (newEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
    throw new PublicFunctionError(400, 'invalid_email');
  }
  if (newEmail === userRecord.email.toLowerCase()) {
    throw new PublicFunctionError(400, 'email_unchanged');
  }
  await claimAccountEmailRateLimit(userRecord.uid);
  const recipientHash = createHash('sha256').update(newEmail).digest('hex');
  await claimAccountEmailRateLimit('change-email-' + recipientHash);
  await sendAccountActionMessage({
    userRecord,
    newEmail,
    locale: normalizeAccountEmailLocale(request.body?.locale),
    purpose: 'verifyAndChangeEmail',
  });
});

export const revokeAppleAuthorization = onRequest(
  {
    region: 'europe-west1',
    timeoutSeconds: 30,
    memory: '256MiB',
    maxInstances: 10,
    secrets: [
      APPLE_CLIENT_ID,
      APPLE_KEY_ID,
      APPLE_PRIVATE_KEY,
      APPLE_TEAM_ID,
    ],
  },
  guardAccountRequest(async (request, response) => {
    try {
      const firebaseIdentity = await getFirebaseIdentity(request);
      const authorizationCode =
        typeof request.body?.authorizationCode === 'string'
          ? request.body.authorizationCode.trim()
          : '';

      if (
        !authorizationCode ||
        authorizationCode.length > MAX_AUTHORIZATION_CODE_LENGTH
      ) {
        throw new PublicFunctionError(400, 'authorization_code_invalid');
      }

      const clientSecret = await createAppleClientSecret();
      const tokenResponse = await exchangeAuthorizationCode(
        authorizationCode,
        clientSecret,
      );
      await assertAppleIdentityMatchesFirebaseUser(
        firebaseIdentity.uid,
        tokenResponse.id_token,
      );
      await revokeAppleToken(tokenResponse, clientSecret);

      response.status(204).send();
    } catch (error) {
      respondWithAccountEmailError(error, response, 'revokeAppleAuthorization');
    }
  }),
);
