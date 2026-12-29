import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as accountEmailConfig from '../src/accountEmailConfig.js';
import { accountRef, deliverOrbitWelcome, getOrCreateAccountAccess, ownerRef } from '../src/accountAccess.js';
import { handleAccountDiagnostics } from '../src/accountDiagnostics.js';
import * as refunds from '../src/orbitRefunds.js';
import * as premium from '../src/premium.js';
import { handleOwnerAccess, isOwnerSignIn, ownerStage } from '../src/ownerAccess.js';
import { isCollaborationAction } from '../src/liveSchedules.js';
import ownerApps from '../src/ownerApps.cjs';
import { getClientIp, guardAccountRequest, hasValidSessionTime, MAX_FIREBASE_REAUTH_AGE_SECONDS } from '../src/httpUtils.js';

import {
  createAccountActionEmailContent,
  normalizeAccountEmailLocale,
} from '../src/accountActionEmailTemplates.js';

const source = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const firebaseActionLink = 'https://planit-hub.firebaseapp.com/__/auth/action'
  + '?mode=resetPassword&oobCode=secret-code&apiKey=test-key';
const defaultUser = {
  uid: 'user-123',
  email: 'person@example.com',
  emailVerified: true,
  displayName: 'Артем',
  providerData: [{ providerId: 'google.com' }],
};

const loadHandlers = ({
  userRecord = defaultUser,
  lookupError,
  smtpError,
  generationError,
  onRevoke,
  authAgeSeconds = 0,
  tokenClaims = {},
  invalidToken = false,
  billingEnv = {},
  syncSubscription = premium.syncSubscription,
  actionLink = firebaseActionLink,
} = {}) => {
  const mail = [];
  const generatedLinks = [];
  const lookups = [];
  const limits = new Map();
  const revoked = [];
  const tokenChecks = [];
  let now = Date.now();
  const firebaseAuth = {
    verifyIdToken: async (token, checkRevoked) => {
      tokenChecks.push({ token, checkRevoked });
      if (invalidToken) throw new Error('Invalid token');
      return { uid: defaultUser.uid, auth_time: Math.floor(now / 1000) - authAgeSeconds, ...tokenClaims };
    },
    getUser: async () => userRecord,
    revokeRefreshTokens: async (uid) => {
      revoked.push(uid);
      await onRevoke?.(uid);
    },
    getUserByEmail: async (email) => {
      lookups.push(email);
      if (lookupError) throw lookupError;
      return userRecord;
    },
    generatePasswordResetLink: async (email, settings) => {
      if (generationError) throw generationError;
      generatedLinks.push({ email, settings });
      const url = new URL(actionLink);
      url.searchParams.set('continueUrl', settings.url);
      return url.toString();
    },
    generateEmailVerificationLink: async (email, settings) => {
      generatedLinks.push({ email, settings, mode: 'verifyEmail' });
      const url = new URL(firebaseActionLink);
      url.searchParams.set('mode', 'verifyEmail');
      url.searchParams.set('continueUrl', settings.url);
      return url.toString();
    },
    generateVerifyAndChangeEmailLink: async (email, newEmail, settings) => {
      if (generationError) throw generationError;
      generatedLinks.push({ email, newEmail, settings, mode: 'verifyAndChangeEmail' });
      const url = new URL(firebaseActionLink);
      url.searchParams.set('mode', 'verifyAndChangeEmail');
      url.searchParams.set('continueUrl', settings.url);
      return url.toString();
    },
  };
  const context = vm.createContext({
    URL,
    Date: { now: () => now },
    process: { env: { GCLOUD_PROJECT: 'planit-hub', ...billingEnv } },
    website: { WEB_APP_URL: 'https://app.planitflow.com' },
    console: { error: () => {} },
    createHash,
    getClientIp,
    guardAccountRequest,
    handleAccountDiagnostics,
    ...premium, ...refunds, syncSubscription, accountRef, deliverOrbitWelcome, getOrCreateAccountAccess, ownerRef, isOwnerSignIn, ownerStage,
    handleOwnerAccess: (request, response, options) => handleOwnerAccess(request, response, {
      ...options, apps: ownerApps['planit-hub'],
      verifyApp: async token => ({ appId: ownerApps['planit-hub'].web, alreadyConsumed: token !== 'fresh' }),
    }),
    hasValidSessionTime, MAX_FIREBASE_REAUTH_AGE_SECONDS,
    Timestamp: { fromMillis: (millis) => millis },
    FieldValue: { serverTimestamp: () => now },
    isCollaborationAction,
    getAppCheck: () => ({
      verifyToken: async (token, options) => {
        assert.equal(options.consume, true);
        if (token === 'invalid') throw new Error('invalid');
        return { alreadyConsumed: token === 'replayed' };
      },
    }),
    liveOperation: async (_db, uid, _body, profile) => ({ uid, ...profile }),
    iosWidgetCloudHandler: () => {},
    accountDeletionHandler: () => {},
    restoreCredentialsHandler: () => {},
    createAccountActionEmailContent,
    normalizeAccountEmailLocale,
    ...accountEmailConfig,
    getApps: () => [{}],
    getAuth: () => firebaseAuth,
    getFirestore: () => ({
      doc: (key) => ({ key, get: async () => ({ exists: limits.has(key), data: () => limits.get(key) }) }),
      collection: (path) => ({
        doc: (key) => key,
        select: (field) => ({ path, field }),
      }),
      runTransaction: async (callback) => callback({
        get: async (reference) => reference.path ? {
          docs: [...limits].filter(([key]) => key.startsWith(reference.path + '/'))
            .map(([ref, record]) => ({ ref, data: () => ({ [reference.field]: record[reference.field] }) })),
        } : { exists: limits.has(reference.key || reference), data: () => limits.get(reference.key || reference) },
        create: (reference, value) => limits.set(reference.key, value),
        update: (reference, value) => {
          const record = limits.get(reference.key);
          for (const [field, entry] of Object.entries(value)) {
            const [key, subkey] = field.split('.');
            if (subkey) (record[key] ??= {})[subkey] = entry;
            else record[key] = entry;
          }
        },
        set: (reference, value) => limits.set(reference.key || reference, value),
      }),
    }),
    defineSecret: name => ({ name, value: () => 'abcdefghijklmnop' }),
    defineString: () => ({ value: () => '' }),
    onRequest: (options, handler) => Object.assign(handler, { options }),
    onSchedule: (_options, handler) => handler,
    onDocumentUpdated: (_options, handler) => handler,
    createRemoteJWKSet: () => ({}),
    nodemailer: {
      createTransport: () => ({
        sendMail: async (message) => {
          if (smtpError) throw smtpError;
          mail.push(message);
        },
      }),
    },
  });
  const executable = source
    .replace(/^import[\s\S]*?from ['"][^'"]+['"];\r?\n/gm, '')
    .replace(/^export \{.*\} from .*;$/gm, '')
    .replace(/^export /gm, '');
  vm.runInContext(executable + '\nglobalThis.handlers = { liveSchedules, sendAddPasswordEmail, sendPasswordResetEmail, sendAccountVerificationEmail, sendEmailChangeEmail, revokeAccountSessions, getAccountPublicId, accountDiagnostics, manageAccountAccess, reviewAnnouncement, premiumAccess, premiumWebhook };', context);

  const invoke = async (name, {
    body = name === 'revokeAccountSessions' ? undefined : { email: defaultUser.email, locale: 'uk' },
    method = 'POST',
    ip = '192.0.2.1',
    headers = {},
    authorization,
  } = {}) => {
    const result = { status: 200, body: null, headers: {} };
    const response = {
      set: (key, value) => { result.headers[key] = value; },
      status: (status) => { result.status = status; return response; },
      json: (body) => { result.body = JSON.parse(JSON.stringify(body)); },
      send: () => {},
      end: () => {},
    };
    await context.handlers[name]({
      method, body, ip, rawBody: Buffer.from(JSON.stringify(body) ?? ''),
      headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
      get: name => name === 'Authorization' ? authorization : headers[name.toLowerCase()],
    }, response);
    return result;
  };

  const options = name => context.handlers[name].options;
  return { invoke, options, mail, generatedLinks, lookups, limits, revoked, tokenChecks, serverTime: now, advanceTime: (ms) => { now += ms; } };
};

test('RevenueCat delivery tests require authorization and never reconcile a receipt before launch', async () => {
  const { invoke, limits } = loadHandlers({ billingEnv: { PLANIT_REVENUECAT_WEBHOOK_TEST: 'true' } });
  const body = { event: { type: 'TEST', app_user_id: 'abcdabcd-1234-1234-1234-abcdabcdabcd' } };
  const authorization = 'Bearer abcdefghijklmnop';
  assert.equal((await loadHandlers().invoke('premiumWebhook', { body, authorization })).status, 503);
  assert.equal((await invoke('premiumWebhook', { body })).status, 403);
  assert.equal((await invoke('premiumWebhook', { body, authorization })).status, 200);
  assert.equal((await invoke('premiumWebhook', { authorization, body: { event: { type: 'INITIAL_PURCHASE' } } })).status, 503);
  assert.equal(limits.size, 0);
});

test('live schedule reads, follows and moderation use only verified, unrevoked token identities', async () => {
  const claims = { email_verified: true, name: 'Reader', picture: 'https://example.com/reader.jpg' };
  const signed = loadHandlers({ tokenClaims: claims });
  const invalid = loadHandlers({ invalidToken: true });
  const unverified = loadHandlers({ tokenClaims: { email_verified: false } });
  for (const action of ['read', 'follow', 'request', 'policy', 'approve', 'block', 'refreshMembers', 'syncProfile']) {
    const body = { action, uid: 'owner', displayName: 'Forged', photoURL: 'https://example.com/forged.jpg', email_verified: true };
    const options = { body, authorization: 'Bearer valid-token' };
    assert.equal((await signed.invoke('liveSchedules', { body })).status, 401);
    assert.equal((await invalid.invoke('liveSchedules', options)).status, 401);
    assert.equal((await unverified.invoke('liveSchedules', options)).status, 403);
    const result = await signed.invoke('liveSchedules', options);
    assert.deepEqual(result.body, { uid: defaultUser.uid, name: 'Reader' });
    assert.equal(result.headers['Cache-Control'], 'no-store');
    assert.equal(signed.tokenChecks.at(-1).checkRevoked, true);
  }
});

test('live editing, grants and history require a verified session and a single-use App Check token', async () => {
  for (const action of ['requestEdit', 'grantEdit', 'setEditPermissions', 'denyEdit', 'revokeEdit', 'addClass', 'updateClass', 'deleteClass',
    'collaboration', 'createBackup', 'restoreBackup', 'deleteBackup']) {
    const signed = loadHandlers({ tokenClaims: { email_verified: true } });
    const invoke = (token, authorization = 'Bearer valid-token') => signed.invoke('liveSchedules', {
      body: { action, uid: 'forged', identity: { uid: 'owner' } }, authorization, headers: { 'x-firebase-appcheck': token },
    });
    assert.equal((await invoke('fresh', null)).status, 401);
    for (const token of [undefined, 'invalid', 'replayed']) {
      const rejected = await invoke(token);
      assert.equal(rejected.status, 403);
      assert.equal(rejected.body.error, 'app_check');
    }
    const accepted = await invoke('fresh');
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.identity.uid, defaultUser.uid);
    assert.equal(signed.tokenChecks.at(-1).checkRevoked, true);
  }
});

test('the owner HTTP handler requires a recent, non-revoked login and a fresh App Check token', async () => {
  const tokenClaims = { email_verified: true, firebase: { sign_in_provider: 'apple.com' } };
  const headers = { origin: 'https://app.planitflow.com', 'x-firebase-appcheck': 'fresh' };
  const options = { body: { action: 'unlock' }, authorization: 'Bearer valid-token', headers };
  const invoke = (app, overrides) => app.invoke('manageAccountAccess', { ...options, ...overrides });
  for (const properties of [{ invalidToken: true }, { authAgeSeconds: 301 }]) {
    const app = loadHandlers({ tokenClaims, ...properties });
    const result = await invoke(app);
    assert.equal(result.status, 401);
    assert.deepEqual(result.body, { error: 'recent_sign_in' });
    assert.equal(result.headers['Cache-Control'], 'no-store');
    assert.deepEqual(app.tokenChecks, [{ token: 'valid-token', checkRevoked: true }]);
  }
  const app = loadHandlers({ tokenClaims });
  assert.equal((await invoke(app, { authorization: undefined })).status, 401);
  assert.equal((await invoke(app, { method: 'GET' })).status, 405);
  assert.equal((await invoke(app, { body: { payload: 'a'.repeat(32768) } })).status, 413);
  assert.equal((await invoke(app, { headers: { ...headers, 'content-type': 'text/plain' } })).status, 415);
  const uid = defaultUser.uid;
  const publicId = 'AAAA-2222';
  app.limits.set('_internalAccounts/' + uid, { publicId });
  app.limits.set('_internalPublicIds/' + publicId, { uid });
  app.limits.set('_internalAdministration/owner', { uid, publicId, stage: 'active', key: { id: 'a2V5' } });
  assert.equal((await invoke(app, { headers: { ...headers, 'x-firebase-appcheck': 'used' } })).status, 403);
  const result = await invoke(app);
  assert.equal(result.body.options.userVerification, 'required');
  assert.equal(result.body.options.rpId, 'app.planitflow.com');
  assert.equal(result.headers['Cache-Control'], 'no-store');
});

test('announcement moderation is off by default and never shares keys with the production owner handler', () => {
  assert.equal(loadHandlers().options('reviewAnnouncement').secrets.length, 0);
  const { options } = loadHandlers({ billingEnv: {
    PLANIT_ANNOUNCEMENTS_ENABLED: 'true', PLANIT_RECOGNITION_ENABLED: 'true',
    PLANIT_TASK_ASSISTANT_ENABLED: 'true', PLANIT_ASSISTANT_DEDICATED_KEY: 'true',
  } });
  const review = options('reviewAnnouncement');
  const manage = options('manageAccountAccess');
  assert.deepEqual(Array.from(review.secrets, entry => entry.name), ['ANNOUNCEMENT_MODERATION_KEY']);
  assert.equal(manage.secrets.length, 0);
  assert.equal(review.serviceAccount, 'planit-announcements@planit-hub.iam.gserviceaccount.com');
  assert.notEqual(review.serviceAccount, manage.serviceAccount);
  assert.deepEqual([...review.cors], ['https://app.planitflow.com']);
});

test('the moderation endpoint is isolated, authenticated, size limited and does not accept other owner actions', async () => {
  const tokenClaims = { email_verified: true, firebase: { sign_in_provider: 'password' } };
  const app = loadHandlers({ tokenClaims, billingEnv: { PLANIT_ANNOUNCEMENTS_ENABLED: 'true' } });
  const body = { action: 'reviewAnnouncement', ticket: 'x'.repeat(43), draft: {
    days: 1, link: 'none', translations: {
      uk: { title: 'Новини', body: 'Сьогодні оновлення.' }, en: { title: 'News', body: 'An update today.' },
    },
  } };
  const headers = { origin: 'https://app.planitflow.com', 'x-firebase-appcheck': 'fresh' };
  const invoke = options => app.invoke('reviewAnnouncement', { headers, body, authorization: 'Bearer valid-token', ...options });
  assert.equal((await invoke({ method: 'GET' })).status, 405);
  assert.equal((await invoke({ body: { payload: 'a'.repeat(288 * 1024) } })).status, 413);
  assert.equal((await invoke({ authorization: undefined })).status, 401);
  assert.equal((await invoke({ body: { action: 'unlock' } })).status, 400);
  assert.equal((await invoke({ headers: { ...headers, 'x-firebase-appcheck': 'used' } })).status, 403);
  const result = await invoke({});
  assert.equal(result.status, 403);
  assert.equal(result.headers['Cache-Control'], 'no-store');
  assert.equal(app.tokenChecks.at(-1).checkRevoked, true);
});

test('only the verified owner can get a stable public ID and no lookup or entitlement fields are accepted', async () => {
  const { invoke, limits, serverTime } = loadHandlers({ tokenClaims: { email_verified: true } });
  const options = { body: {}, authorization: 'Bearer valid-token' };
  assert.equal((await invoke('getAccountPublicId', { body: {} })).status, 401);
  assert.equal((await loadHandlers().invoke('getAccountPublicId', options)).status, 403);
  for (const body of [{ uid: 'other' }, { publicId: 'AAAA-BBBB' }, { unlimitedRecognition: true }]) {
    assert.equal((await invoke('getAccountPublicId', { ...options, body })).status, 400);
  }
  assert.equal(limits.size, 0);
  const response = await invoke('getAccountPublicId', options);
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { publicId: response.body.publicId, accessRevision: 0, serverTime });
  assert.match(response.body.publicId, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.deepEqual((await invoke('getAccountPublicId', options)).body, response.body);
  const profile = limits.get('_internalAccounts/' + defaultUser.uid);
  profile.entitlements = { manualPremiumUntil: 'lifetime', unlimitedRecognition: true };
  profile.accessHistory = [{ action: 'grant' }];
  assert.deepEqual((await invoke('getAccountPublicId', options)).body, { ...response.body, premiumUntil: 'lifetime' });
  profile.entitlements.manualPremiumUntil = Date.now() - 1;
  assert.deepEqual((await invoke('getAccountPublicId', options)).body, { ...response.body, premiumEnded: true });
  assert.equal(limits.get('_internalPublicIds/' + response.body.publicId).uid, defaultUser.uid);
  limits.set('deleted_accounts/' + defaultUser.uid, { serverManaged: true });
  assert.equal((await invoke('getAccountPublicId', options)).status, 401);
});

test('account diagnostics requires a verified session, caps uploads and never caches responses', async () => {
  const { invoke, limits, tokenChecks } = loadHandlers({ tokenClaims: { email_verified: true } });
  const options = { body: { action: 'status' }, authorization: 'Bearer valid-token' };
  assert.equal((await invoke('accountDiagnostics', { ...options, method: 'GET' })).status, 405);
  assert.equal((await invoke('accountDiagnostics', { body: { value: 'x'.repeat(96 * 1024) } })).status, 413);
  assert.equal((await invoke('accountDiagnostics', { body: options.body })).status, 401);
  assert.equal((await loadHandlers().invoke('accountDiagnostics', options)).status, 403);
  const result = await invoke('accountDiagnostics', options);
  assert.deepEqual(result.body, { expiresAt: 0 });
  assert.equal(result.headers['Cache-Control'], 'no-store');
  assert.deepEqual(tokenChecks, [{ token: 'valid-token', checkRevoked: true }]);
  limits.set('deleted_accounts/' + defaultUser.uid, {});
  assert.equal((await invoke('accountDiagnostics', options)).status, 401);
});

test('membership responses reject client-provided access fields', async () => {
  const { invoke, limits } = loadHandlers({ tokenClaims: { email_verified: true } });
  for (const body of [{ accessRevision: 7 }, { premiumUntil: 'lifetime' }, { serverTime: Date.now() }]) {
    const result = await invoke('getAccountPublicId', { authorization: 'Bearer valid-token', body });
    assert.equal(result.status, 400);
  }
  assert.equal(limits.size, 0);
});

test('add-password mail requires authentication, a verified email, and no password provider', async () => {
  const unauthenticated = loadHandlers();
  assert.equal((await unauthenticated.invoke('sendAddPasswordEmail')).status, 401);
  assert.equal(unauthenticated.mail.length, 0);

  for (const [userRecord, status] of [
    [{ ...defaultUser, emailVerified: false }, 403],
    [{ ...defaultUser, providerData: [{ providerId: 'password' }] }, 409],
  ]) {
    const app = loadHandlers({ userRecord });
    assert.equal((await app.invoke('sendAddPasswordEmail', { authorization: 'Bearer valid-token' })).status, status);
    assert.equal(app.mail.length, 0);
  }
});

test('session revocation updates the caller’s access cutoff and revokes Firebase sessions', async () => {
  const app = loadHandlers();
  const prefix = 'users/' + defaultUser.uid + '/devices/';
  app.limits.set(prefix + 'phone', { status: 'active', expoPushToken: 'push', widgetPushToken: 'widget' });
  app.limits.set(prefix + 'legacy', { name: 'Old browser' });
  app.limits.set(prefix + 'expired', { status: 'expired' });
  app.limits.set('users/other/devices/phone', { status: 'active' });
  assert.equal((await app.invoke('revokeAccountSessions')).status, 401);
  assert.deepEqual(app.revoked, []);
  const result = await app.invoke('revokeAccountSessions', { authorization: 'Bearer valid-token' });
  assert.equal(result.status, 204);
  assert.deepEqual(app.revoked, [defaultUser.uid]);
  assert.ok(Number.isInteger(app.limits.get('account_security/' + defaultUser.uid)?.minAuthTime));
  for (const id of ['phone', 'legacy']) {
    const record = app.limits.get(prefix + id);
    assert.deepEqual(Object.keys(record).sort(), ['revokedAt', 'revokedReason', 'status']);
    assert.equal(record.status, 'revoked');
    assert.equal(record.revokedReason, 'logout_all');
    assert.ok(record.revokedAt > 0);
  }
  assert.equal(app.limits.get(prefix + 'expired').status, 'expired');
  assert.equal(app.limits.get('users/other/devices/phone').status, 'active');
});

test('a failed Firebase Auth revocation leaves the session able to retry', async () => {
  let attempts = 0;
  const app = loadHandlers({ onRevoke: () => {
    if (++attempts === 1) throw new Error('Unavailable');
  } });
  const options = { authorization: 'Bearer valid-token' };
  const securityKey = 'account_security/' + defaultUser.uid;
  const existingCutoff = { minAuthTime: 1 };
  app.limits.set(securityKey, existingCutoff);
  assert.equal((await app.invoke('revokeAccountSessions', options)).status, 500);
  assert.equal(app.limits.get(securityKey), existingCutoff);
  assert.equal((await app.invoke('revokeAccountSessions', options)).status, 204);
  assert.ok(app.limits.get(securityKey).minAuthTime > existingCutoff.minAuthTime);
  assert.equal((await app.invoke('sendAddPasswordEmail', options)).status, 401);
  assert.equal((await app.invoke('revokeAccountSessions', options)).status, 401);
  assert.deepEqual(app.revoked, [defaultUser.uid, defaultUser.uid]);
  assert.equal(app.mail.length, 0);
});

test('session revocation preserves a newer cutoff written by another request', async () => {
  const securityKey = 'account_security/' + defaultUser.uid;
  const newerCutoff = { minAuthTime: Math.floor(Date.now() / 1000) + 60 };
  const app = loadHandlers({ onRevoke: () => app.limits.set(securityKey, newerCutoff) });
  const result = await app.invoke('revokeAccountSessions', { authorization: 'Bearer valid-token' });
  assert.equal(result.status, 204);
  assert.equal(app.limits.get(securityKey), newerCutoff);
});

test('add-password mail keeps the branded template, website, and action context', async () => {
  const app = loadHandlers();
  const result = await app.invoke('sendAddPasswordEmail', { authorization: 'Bearer valid-token' });

  assert.equal(result.status, 204);
  assert.equal(result.body, null);
  assert.equal(app.mail[0].subject, 'Створіть пароль для PlanIt');
  assert.match(app.mail[0].html, /https:\/\/planitflow\.com\/uk\/auth\/action\?/);
  assert.equal(new URL(app.generatedLinks[0].settings.url).searchParams.get('passwordAction'), 'addPassword');
});

test('public reset sends a localized branded email to the account owner without authentication', async () => {
  const app = loadHandlers({ userRecord: { ...defaultUser, providerData: [{ providerId: 'password' }] } });
  const result = await app.invoke('sendPasswordResetEmail', {
    body: {
      email: ' Person@Example.com ',
      locale: 'uk-UA',
      continueUrl: 'https://attacker.example',
      to: 'attacker@example.com',
    },
  });

  assert.equal(result.status, 204);
  assert.equal(result.body, null);
  assert.equal(result.headers['Cache-Control'], 'no-store');
  assert.deepEqual(app.lookups, ['person@example.com']);
  assert.equal(app.mail[0].to, defaultUser.email);
  assert.equal(app.mail[0].subject, 'Відновіть пароль для PlanIt');
  assert.equal(app.mail[0].from.address, 'planit.app.support@gmail.com');
  assert.match(app.mail[0].html, /<h1\b/);
  assert.match(app.mail[0].html, /<img src="cid:planit-wordmark"/);
  assert.deepEqual(app.mail[0].attachments.map((logo) => logo.cid), ['planit-wordmark', 'planit-wordmark-dark']);
  assert.doesNotMatch(app.mail[0].text, /attacker|додавання пароля/);

  const link = new URL(app.mail[0].text.split('\n').find((line) => line.startsWith('https://')));
  assert.equal(link.origin + link.pathname, 'https://planitflow.com/uk/auth/action');
  assert.equal(new URL(link.searchParams.get('continueUrl')).origin, 'https://planitflow.com');
  assert.equal(link.searchParams.get('mode'), 'resetPassword');
  assert.equal(link.searchParams.get('oobCode'), 'secret-code');
  assert.equal(link.searchParams.get('apiKey'), 'test-key');
  assert.equal(link.searchParams.get('lang'), 'uk');
  assert.equal(new URL(link.searchParams.get('continueUrl')).searchParams.get('passwordAction'), 'resetPassword');
});

test('unknown and disabled accounts return the same empty success without email', async () => {
  for (const options of [
    { lookupError: { code: 'auth/user-not-found' } },
    { userRecord: { ...defaultUser, disabled: true } },
  ]) {
    const app = loadHandlers(options);
    const result = await app.invoke('sendPasswordResetEmail');
    assert.equal(result.status, 204);
    assert.equal(result.body, null);
    assert.equal(app.mail.length, 0);
    assert.equal(app.generatedLinks.length, 0);
  }
});

test('recipient cooldown is shared across IP addresses without revealing account existence', async () => {
  for (const options of [{}, { lookupError: { code: 'auth/user-not-found' } }]) {
    const app = loadHandlers(options);
    assert.equal((await app.invoke('sendPasswordResetEmail')).status, 204);
    assert.equal((await app.invoke('sendPasswordResetEmail', { ip: '192.0.2.2' })).status, 204);
    assert.equal(app.lookups.length, 1);
    assert.equal(app.mail.length, options.lookupError ? 0 : 1);
    app.advanceTime(60_001);
    assert.equal((await app.invoke('sendPasswordResetEmail')).status, 204);
    assert.equal(app.lookups.length, 2);
  }
});

test('add-password and reset-password requests share the account cooldown', async () => {
  const app = loadHandlers();
  assert.equal((await app.invoke('sendAddPasswordEmail', { authorization: 'Bearer valid-token' })).status, 204);
  assert.equal((await app.invoke('sendPasswordResetEmail')).status, 204);
  assert.equal(app.mail.length, 1);
});

test('public reset limits requests per IP and stores hashed recipient and IP keys', async t => {
  const clock = t.mock.method(Date, 'now', () => 1000000);
  const app = loadHandlers({ lookupError: { code: 'auth/user-not-found' } });
  for (let index = 0; index < 10; index += 1) {
    assert.equal((await app.invoke('sendPasswordResetEmail', {
      body: { email: `person${index}@example.com` },
    })).status, 204);
  }
  const blocked = await app.invoke('sendPasswordResetEmail');
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error, 'too_many_requests');
  assert.equal(blocked.headers['Retry-After'], '10');
  clock.mock.mockImplementation(() => 1010000);
  app.advanceTime(10_000);
  assert.equal((await app.invoke('sendPasswordResetEmail')).status, 429);
  assert.equal(app.lookups.length, 10);
  for (const key of app.limits.keys()) {
    assert.match(key, /^reset-(?:ip|email)-[a-f0-9]{64}$/);
  }
  app.advanceTime(10 * 60 * 1000 + 1);
  assert.equal((await app.invoke('sendPasswordResetEmail')).status, 204);
});

test('the per-instance limit sheds a burst from distinct addresses before database access and recovers', async t => {
  let now = 1000000;
  t.mock.method(Date, 'now', () => now);
  const app = loadHandlers({ lookupError: { code: 'auth/user-not-found' } });
  for (let index = 1; index <= 50; index++) {
    assert.equal((await app.invoke('sendPasswordResetEmail', {
      ip: `192.0.2.${index}`, body: { email: `person${index}@example.com` },
    })).status, 204);
  }
  const before = app.limits.size;
  const blocked = await app.invoke('sendPasswordResetEmail', { ip: '192.0.2.51' });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers['Retry-After'], '1');
  assert.equal(app.limits.size, before);
  now += 1000;
  assert.equal((await app.invoke('sendPasswordResetEmail', { ip: '192.0.2.51' })).status, 204);
});

test('account endpoints reject unexpected bodies before touching credentials or quotas', async () => {
  const app = loadHandlers();
  const authorization = 'Bearer valid-token';
  for (const [name, options, status] of [
    ['sendPasswordResetEmail', { body: { email: defaultUser.email, padding: 'x'.repeat(8192) } }, 413],
    ['sendAddPasswordEmail', { headers: { 'content-type': 'text/plain' } }, 415],
    ['sendEmailChangeEmail', { body: [] }, 400],
    ['revokeAccountSessions', { body: { uid: 'another' } }, 413],
  ]) {
    const result = await app.invoke(name, { authorization, ...options });
    assert.equal(result.status, status);
    assert.equal(result.headers['Cache-Control'], 'no-store');
  }
  assert.equal(app.limits.size, 0);
  assert.deepEqual([...app.mail, ...app.lookups, ...app.revoked], []);
});

test('deleting accounts cannot receive account links or use authenticated actions', async () => {
  const app = loadHandlers();
  app.limits.set('deleted_accounts/' + defaultUser.uid, { serverManaged: true });
  for (const name of ['sendAddPasswordEmail', 'sendEmailChangeEmail', 'revokeAccountSessions']) {
    assert.equal((await app.invoke(name, { authorization: 'Bearer valid-token' })).status, 401);
  }
  assert.equal((await app.invoke('sendPasswordResetEmail')).status, 204);
  assert.deepEqual([...app.generatedLinks, ...app.mail, ...app.revoked], []);
});

test('public reset rejects unsupported methods and invalid addresses before account lookup', async () => {
  const app = loadHandlers();
  assert.equal((await app.invoke('sendPasswordResetEmail', { method: 'GET' })).status, 405);
  for (const email of [undefined, {}, '', 'bad-address', 'a\r\nb@example.com', 'a'.repeat(255) + '@example.com']) {
    const result = await app.invoke('sendPasswordResetEmail', { body: { email } });
    assert.equal(result.status, 400);
    assert.equal(result.body.error, 'invalid_email');
  }
  assert.equal(app.lookups.length, 0);
  assert.equal(app.mail.length, 0);
});

test('SMTP failures never expose codes or release the recipient cooldown', async () => {
  const app = loadHandlers({ smtpError: new Error('smtp-secret') });
  const result = await app.invoke('sendPasswordResetEmail');
  assert.equal(result.status, 500);
  assert.deepEqual(result.body, { error: 'internal_error' });
  assert.equal((await app.invoke('sendPasswordResetEmail')).status, 204);
  assert.equal(app.generatedLinks.length, 1);
});

test('invalid generated links fail without sending mail or exposing a code', async () => {
  const app = loadHandlers({ actionLink: 'https://example.com/?mode=resetPassword&oobCode=secret-code' });
  const result = await app.invoke('sendPasswordResetEmail');
  assert.equal(result.status, 503);
  assert.deepEqual(result.body, { error: 'email_service_unavailable' });
  assert.equal(app.mail.length, 0);
});

test('nested Firebase mobile links are rewritten to the English website handler', async () => {
  const app = loadHandlers({
    actionLink: 'https://planit-hub.firebaseapp.com/__/auth/links?link=' + encodeURIComponent(firebaseActionLink),
  });
  const result = await app.invoke('sendPasswordResetEmail', { body: { email: defaultUser.email, locale: 'de' } });
  assert.equal(result.status, 204);
  assert.equal(app.mail[0].subject, 'Reset your PlanIt password');
  assert.match(app.mail[0].text, /https:\/\/planitflow\.com\/en\/auth\/action\?/);
});

test('registration verification uses the authenticated account email and the branded handler', async () => {
  const app = loadHandlers({ userRecord: { ...defaultUser, emailVerified: false } });
  const result = await app.invoke('sendAccountVerificationEmail', {
    authorization: 'Bearer valid-token',
    body: { locale: 'uk', email: 'attacker@example.com' },
  });
  assert.equal(result.status, 204);
  assert.equal(app.mail[0].to, defaultUser.email);
  assert.equal(app.mail[0].subject, 'Підтвердьте вашу пошту для PlanIt');
  assert.match(app.mail[0].text, /\/uk\/auth\/action\?mode=verifyEmail/);
  const continueUrl = new URL(app.generatedLinks[0].settings.url);
  assert.equal(continueUrl.searchParams.get('accountAction'), 'verifyEmail');
  assert.equal(continueUrl.searchParams.has('passwordAction'), false);
  assert.equal((await app.invoke('sendAccountVerificationEmail', { authorization: 'Bearer valid-token' })).status, 429);
});

test('verification rejects missing or invalid authentication and skips verified accounts', async () => {
  const app = loadHandlers();
  assert.equal((await app.invoke('sendAccountVerificationEmail')).status, 401);
  const invalid = loadHandlers({ invalidToken: true });
  assert.equal((await invalid.invoke('sendAccountVerificationEmail', { authorization: 'Bearer invalid-token' })).status, 401);
  assert.equal((await app.invoke('sendAccountVerificationEmail', { authorization: 'Bearer valid-token' })).status, 204);
  assert.equal(app.mail.length, 0);
});

test('email change requires recent reauthentication and a verified account', async () => {
  for (const [options, status] of [
    [{ authAgeSeconds: 301 }, 401],
    [{ userRecord: { ...defaultUser, emailVerified: false } }, 403],
    [{ userRecord: { ...defaultUser, disabled: true } }, 403],
  ]) {
    const app = loadHandlers(options);
    const result = await app.invoke('sendEmailChangeEmail', {
      authorization: 'Bearer valid-token',
      body: { newEmail: 'new@example.com' },
    });
    assert.equal(result.status, status);
    assert.equal(app.generatedLinks.length, 0);
  }
});

test('public reset uses the rightmost X-Forwarded-For IP so spoofed prefixes cannot bypass rate limits', async () => {
  const app = loadHandlers({ lookupError: { code: 'auth/user-not-found' } });
  for (let index = 0; index < 10; index += 1) {
    const result = await app.invoke('sendPasswordResetEmail', {
      body: { email: `spoof${index}@example.com` },
      ip: `198.51.100.${index}`,
      headers: { 'x-forwarded-for': `198.51.100.${index}, 203.0.113.9` },
    });
    assert.equal(result.status, 204);
  }
  const blocked = await app.invoke('sendPasswordResetEmail', {
    body: { email: 'spoof10@example.com' },
    ip: '198.51.100.99',
    headers: { 'x-forwarded-for': '198.51.100.99, 203.0.113.9' },
  });
  assert.equal(blocked.status, 429);
});

test('email change sends a confirmation only to the normalized new address', async () => {
  const app = loadHandlers();
  const result = await app.invoke('sendEmailChangeEmail', {
    authorization: 'Bearer valid-token',
    body: { newEmail: ' New@Example.com ', locale: 'uk' },
  });
  assert.equal(result.status, 204);
  assert.equal(result.body, null);
  assert.equal(app.mail.length, 1);
  assert.equal(app.mail[0].to, 'new@example.com');
  assert.equal(app.mail[0].subject, 'Підтвердьте нову пошту для PlanIt');
  assert.match(app.mail[0].text, /\/uk\/auth\/action\?mode=verifyAndChangeEmail/);
  assert.equal(app.generatedLinks[0].email, defaultUser.email);
  assert.equal(app.generatedLinks[0].newEmail, 'new@example.com');
});

test('email change rejects invalid or unchanged addresses and normalizes conflicts', async () => {
  const app = loadHandlers();
  for (const newEmail of ['', 'bad-address', defaultUser.email, {}, 'a\r\nb@example.com']) {
    assert.equal((await app.invoke('sendEmailChangeEmail', {
      authorization: 'Bearer valid-token', body: { newEmail },
    })).status, 400);
  }
  assert.equal(app.mail.length, 0);
  const conflicting = loadHandlers({ generationError: { code: 'auth/email-already-exists' } });
  const result = await conflicting.invoke('sendEmailChangeEmail', {
    authorization: 'Bearer valid-token', body: { newEmail: 'taken@example.com' },
  });
  assert.equal(result.status, 409);
  assert.equal(result.body.error, 'email_already_in_use');
});

test('session management rejects a missing, malformed or revoked original sign-in time', async () => {
  const cutoff = Math.floor(Date.now() / 1000) - 60;
  for (const claims of [{}, { restoreAuthTime: String(cutoff) }, { restoreAuthTime: cutoff - 1 }]) {
    const app = loadHandlers({ tokenClaims: { firebase: { sign_in_provider: 'custom' }, ...claims } });
    app.limits.set('account_security/' + defaultUser.uid, { minAuthTime: cutoff });
    assert.equal((await app.invoke('revokeAccountSessions', { authorization: 'Bearer valid-token' })).status, 401);
    assert.deepEqual(app.revoked, []);
  }
});

test('restored custom-token sessions are rejected by sensitive account endpoints', async () => {
  const app = loadHandlers({
    tokenClaims: {
      restoreAuthTime: Math.floor(Date.now() / 1000),
      firebase: { sign_in_provider: 'custom' },
    },
  });
  const result = await app.invoke('sendEmailChangeEmail', {
    authorization: 'Bearer valid-token',
    body: { newEmail: 'new@example.com', locale: 'en' },
  });
  assert.equal(result.status, 401);
  assert.equal(result.body.error, 'recent_reauthentication_required');
  assert.equal(app.mail.length, 0);
});

test('account settings only expose the enrollment state to the mapped owner and never include key material', async () => {
  const tokenClaims = { email_verified: true, firebase: { sign_in_provider: 'password' } };
  const { invoke, limits, serverTime } = loadHandlers({ tokenClaims });
  const read = async () => (await invoke('getAccountPublicId', { body: {}, authorization: 'Bearer valid-token' })).body;
  const { publicId } = await read();
  const expected = { publicId, accessRevision: 0, serverTime };
  const owner = { uid: 'another', publicId, stage: 'active', key: { publicKey: 'private metadata' } };
  limits.set('_internalAdministration/owner', owner);
  assert.deepEqual(await read(), expected);
  owner.uid = defaultUser.uid;
  assert.deepEqual(await read(), { ...expected, administration: 'active' });
  for (const provider of ['anonymous', undefined]) {
    tokenClaims.firebase.sign_in_provider = provider;
    assert.deepEqual(await read(), expected);
  }
  tokenClaims.firebase.sign_in_provider = 'custom';
  assert.deepEqual(await read(), { error: 'invalid_firebase_token' });
  tokenClaims.restoreAuthTime = Math.floor(Date.now() / 1000);
  assert.deepEqual(await read(), expected);
  delete tokenClaims.restoreAuthTime;
  tokenClaims.firebase.sign_in_provider = 'google.com';
  const restrictedUntil = Date.now() + 60_000;
  limits.set('account_security/' + defaultUser.uid, { restrictedUntil, accessRevision: 7 });
  assert.deepEqual(await read(), { ...expected, accessRevision: 7, restrictedUntil });
  limits.delete('account_security/' + defaultUser.uid);
  assert.deepEqual(await read(), { ...expected, administration: 'active' });
  owner.publicId = 'wrong';
  assert.deepEqual(await read(), expected);
});

test('one trial per verified account is shared by native and web clients in either activation order', async t => {
  const previous = process.env.PLANIT_PREMIUM_TRIAL_ENABLED;
  process.env.PLANIT_PREMIUM_TRIAL_ENABLED = 'true';
  t.after(() => {
    if (previous === undefined) delete process.env.PLANIT_PREMIUM_TRIAL_ENABLED;
    else process.env.PLANIT_PREMIUM_TRIAL_ENABLED = previous;
  });
  const billingEnv = { PLANIT_PREMIUM_TRIAL_ENABLED: 'true' };
  const { invoke } = loadHandlers({ billingEnv, tokenClaims: { email_verified: true } });
  const auth = { authorization: 'Bearer valid-token' };
  const native = {};
  const web = { origin: 'https://app.planitflow.com' };
  const body = { action: 'trial' };
  assert.equal((await invoke('premiumAccess', { body })).status, 401);
  assert.equal((await loadHandlers({ billingEnv }).invoke('premiumAccess', { ...auth, body })).status, 403);
  assert.equal((await invoke('premiumAccess', { ...auth, body: { ...body, uid: 'other' } })).status, 400);
  const disabled = loadHandlers({ tokenClaims: { email_verified: true } });
  assert.equal((await disabled.invoke('premiumAccess', { ...auth, body })).status, 409);

  const second = loadHandlers({ billingEnv, tokenClaims: { email_verified: true } });
  for (const [request, first, other] of [[invoke, native, web], [second.invoke, web, native]]) {
    const account = async headers => (await request('getAccountPublicId', { ...auth, headers, body: {} })).body;
    const trial = headers => request('premiumAccess', { ...auth, headers, body });
    assert.equal((await account(first)).trialAvailable, true);
    assert.equal((await account(other)).trialAvailable, true);
    assert.equal((await trial(first)).status, 200);
    const active = await account(other);
    assert.ok(active.trialUntil > Date.now());
    assert.equal(active.premiumUntil, active.trialUntil);
    assert.equal(active.trialAvailable, undefined);
    assert.equal((await trial(other)).status, 409);
    assert.equal((await trial(first)).status, 409);
    assert.equal((await account(first)).trialUntil, active.trialUntil);
  }
  const account = async () => (await invoke('getAccountPublicId', { ...auth, body: {} })).body;
  const id = (await account()).orbitWelcomeId;
  const reserve = { action: 'reserveOrbitWelcome', id };
  assert.equal((await invoke('premiumAccess', { body: reserve })).status, 401);
  assert.equal((await invoke('premiumAccess', { ...auth, body: { ...reserve, uid: 'other' } })).status, 400);
  const { receipt } = (await invoke('premiumAccess', { ...auth, body: reserve })).body;
  assert.ok(receipt);
  assert.equal((await invoke('premiumAccess', { ...auth, body: { action: 'confirmOrbitWelcome', id: receipt } })).status, 200);
  assert.equal((await account()).orbitWelcomeId, undefined);
});

test('web-only billing authenticates the owner and refuses client identities, prices, and mobile checkout', async () => {
  const price = 'pri_01hv8y5ehszzq0yv20ttx3166y';
  const billingEnv = { PLANIT_WEB_BILLING_ENABLED: 'true', PLANIT_PADDLE_PRICE_IDS: price };
  const auth = { authorization: 'Bearer valid-token' };
  const { invoke, limits } = loadHandlers({ billingEnv, tokenClaims: { email_verified: true } });
  const call = body => invoke('premiumAccess', { ...auth, body });
  assert.equal((await invoke('premiumAccess', { body: { action: 'prepareWeb' } })).status, 401);
  assert.equal((await loadHandlers({ billingEnv }).invoke('premiumAccess', { ...auth, body: { action: 'prepareWeb' } })).status, 403);
  const account = (await invoke('getAccountPublicId', { ...auth, body: {} })).body;
  assert.equal(account.webPriceId, price);
  assert.equal(account.webBillingAvailable, true);
  assert.equal(account.billingAvailable, undefined);
  assert.equal((await call({ action: 'prepare' })).status, 503);
  assert.equal((await call({ action: 'manageWeb', billingId: 'someone-else' })).status, 400);
  assert.equal((await call({ action: 'checkoutWeb', id: 'pri_01j7zbyqs3vah3aafp4jf62qaw' })).status, 503);
  assert.equal((await call({ action: 'checkoutWeb', id: price, amount: 1 })).status, 400);
  assert.equal((await call({ action: 'closeWeb', id: 'wrong' })).status, 400);
  const response = await call({ action: 'prepareWeb' });
  assert.equal(response.headers['Cache-Control'], 'no-store');
  assert.equal(response.body.priceId, price);
  assert.equal(response.body.billingId, limits.get('_internalAccounts/' + defaultUser.uid).billingId);
  assert.notEqual(response.body.billingId, account.publicId);
  limits.set('account_security/' + defaultUser.uid, { restrictedUntil: Date.now() + 60000 });
  assert.equal((await call({ action: 'prepareWeb' })).status, 503);
});

test('store checkout checks the current subscriber and shares a reservation across Apple, Google and Paddle', async () => {
  const price = 'pri_01hv8y5ehszzq0yv20ttx3166y';
  const billingEnv = { PLANIT_BILLING_ENABLED: 'true', PLANIT_APP_STORE_PRODUCT_IDS: 'premium.monthly',
    PLANIT_APP_STORE_BILLING_ENABLED: 'true', PLANIT_REVENUECAT_IOS_PUBLIC_KEY: 'appl_publictestkey',
    PLANIT_APP_STORE_SANDBOX_UIDS: defaultUser.uid,
    PLANIT_PLAY_STORE_PRODUCT_IDS: 'premium:monthly', PLANIT_WEB_BILLING_ENABLED: 'true', PLANIT_PADDLE_PRICE_IDS: price };
  let subscribed = false;
  const { invoke, limits } = loadHandlers({ billingEnv, tokenClaims: { email_verified: true },
    syncSubscription: async (db, ref, id, options) => {
      assert.deepEqual(options.nativeProducts.play_store, ['premium:monthly']);
      assert.ok(options.appStoreSandboxUids.has(defaultUser.uid));
      assert.equal(id, limits.get('_internalAccounts/' + defaultUser.uid).billingId);
      return subscribed;
    } });
  const auth = { authorization: 'Bearer valid-token' };
  const call = body => invoke('premiumAccess', { ...auth, body });
  const profile = await invoke('getAccountPublicId', { ...auth, body: {} });
  assert.equal(profile.body.storeProducts.app_store, 'premium.monthly');
  assert.equal(profile.body.iosPublicKey, undefined);
  assert.equal(profile.body.appStoreSandboxUids, undefined);
  const prepared = await call({ action: 'prepare' });
  assert.equal(prepared.body.iosPublicKey, 'appl_publictestkey');
  assert.equal(prepared.body.appStoreSandboxUids, undefined);
  assert.equal((await call({ action: 'sync', appleTester: true })).status, 400);
  assert.equal(prepared.body.storeProducts.play_store, 'premium:monthly');
  const play = { action: 'checkoutNative', id: 'play_store' };
  const apple = { action: 'checkoutNative', id: 'app_store' };
  assert.equal((await call({ ...play, billingId: 'someone-else' })).status, 400);
  assert.equal((await call({ ...play, id: 'arbitrary_sku' })).status, 400);
  const first = await call(play);
  assert.equal(first.body.productId, 'premium:monthly');
  assert.equal(first.body.billingId, prepared.body.billingId);
  assert.equal((await call(apple)).body.pending, true);
  assert.equal((await call({ action: 'checkoutWeb', id: price })).body.pending, true);
  assert.equal((await call({ action: 'closeNative', id: first.body.checkoutId })).body.ok, true);
  assert.equal((await call(apple)).body.productId, 'premium.monthly');
  subscribed = true;
  assert.equal((await call(play)).body.active, true);
  limits.set('account_security/' + defaultUser.uid, { restrictedUntil: Date.now() + 60000 });
  assert.equal((await call(apple)).status, 503);
});

test('a disabled mobile store never creates a subscription or accepts another store as a fallback', async () => {
  const auth = { authorization: 'Bearer valid-token' };
  for (const enabled of [true, false]) {
    const billingEnv = { PLANIT_APP_STORE_PRODUCT_IDS: 'monthly', PLANIT_APP_STORE_BILLING_ENABLED: String(enabled),
      PLANIT_REVENUECAT_IOS_PUBLIC_KEY: 'appl_publictestkey' };
    const { invoke } = loadHandlers({ billingEnv, tokenClaims: { email_verified: true } });
    const call = body => invoke('premiumAccess', { ...auth, body });
    await invoke('getAccountPublicId', { ...auth, body: {} });
    assert.equal((await call({ action: 'prepare' })).body.storeProducts.app_store, enabled ? 'monthly' : null);
    assert.equal((await call({ action: 'checkoutNative', id: 'play_store' })).status, 503);
    if (!enabled) assert.equal((await call({ action: 'checkoutNative', id: 'app_store' })).status, 503);
  }
});

test('refund routes require a verified session, PlanIt web origin, live billing and a closed request schema', async () => {
  const billingEnv = { PLANIT_PADDLE_PRICE_IDS: 'pri_' + 'b'.repeat(26) };
  const auth = { authorization: 'Bearer valid-token', headers: { origin: 'https://app.planitflow.com' } };
  const { invoke } = loadHandlers({ billingEnv, tokenClaims: { email_verified: true } });
  const call = body => invoke('premiumAccess', { ...auth, body });
  const preview = { action: 'refundPreview' };
  const submit = { action: 'requestRefund', id: 'txn_' + 'a'.repeat(26), reason: 'expectations', renewal: 'off' };
  assert.equal((await invoke('premiumAccess', { body: preview })).status, 401);
  assert.equal((await invoke('premiumAccess', { authorization: auth.authorization, body: preview })).status, 503);
  assert.equal((await loadHandlers({ billingEnv }).invoke('premiumAccess', { ...auth, body: submit })).status, 403);
  assert.equal((await loadHandlers({ tokenClaims: { email_verified: true } }).invoke('premiumAccess', { ...auth, body: preview })).status, 503);
  assert.equal((await call(preview)).status, 409);
  assert.equal((await call(submit)).status, 409);
  for (const body of [{ ...preview, uid: 'other' }, { ...submit, id: '../other' }, { ...submit, reason: '__proto__' },
    { ...submit, reason: 'other', cost: 1 }, { action: 'cancelWeb' }, { action: 'cancelWeb', id: 'sub_unknown' }]) {
    assert.equal((await call(body)).status, 400);
  }
});
