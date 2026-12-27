import { createHash, randomBytes } from 'node:crypto';
import { getAppCheck } from 'firebase-admin/app-check';
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { z } from 'zod';
import {
  activeSubscriptionUntil, notifyAccessChange, ownerRef, premiumUntil, publicIdPattern, queueOrbitWelcome,
  recognitionBonus, resolveAccount, setUnlimited,
} from './accountAccess.js';
import { DEFAULT_DAILY_MICROS } from './scheduleRecognition/usage.js';
import { assistantAccountKey, assistantLimits, memberSources, premiumMembers, premiumMetrics } from './premiumMetrics.js';
import {
  applyAvatarEffect, AVATAR_ACTIONS, avatarPreview, avatarStatus, changeAvatarByOwner, readAvatarState, reportedAvatars,
} from './accountAvatars.js';
import { appendOwnerAudit, auditIntent, ownerAuditPage, recordOwnerFailure, requestAudit } from './ownerAudit.js';
import ownerApps from './ownerApps.cjs';
import { hasValidSessionTime, MAX_FIREBASE_REAUTH_AGE_SECONDS } from './httpUtils.js';

const DAY = 86400000;
const MAX_PREMIUM_DAYS = 36500;
const publicId = z.string().regex(publicIdPattern);
const ticket = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const digest = value => createHash('sha256').update(value).digest('hex');
const requestSchema = z.union([
  z.strictObject({ action: z.enum(['register', 'confirmKey', 'unlock']) }),
  z.strictObject({ action: z.enum(['lock', 'metrics', 'avatarReports']), ticket }),
  z.strictObject({ action: z.literal('audit'), ticket, cursor: z.uuidv4().optional() }),
  z.strictObject({ action: z.literal('members'), ticket,
    cursor: z.strictObject({ source: z.enum(memberSources), publicId }).optional() }),
  z.strictObject({ action: z.literal('setLimits'), ticket,
    free: z.int().min(1).max(100), premium: z.int().min(1).max(100),
    dailyLimitMicros: z.int().min(0).max(100_000_000) }),
  z.strictObject({
    action: z.enum(['status', 'grant', 'revoke', 'removeBonus', 'restrict', 'restore', 'lifetime', 'removePremium', 'resetAssistant',
      ...AVATAR_ACTIONS]),
    publicId, ticket,
  }),
  z.strictObject({ action: z.literal('bonus'), publicId, ticket, count: z.int().min(1).max(10).default(5) }),
  z.strictObject({ action: z.enum(['setPremium', 'extendPremium']), publicId, ticket, days: z.int().min(1).max(MAX_PREMIUM_DAYS) }),
  z.strictObject({
    action: z.literal('finish'), ticket: ticket.optional(),
    credential: z.looseObject({ id: z.string().min(1).max(2048) }),
  }),
]);

export function isOwnerSignIn(identity) {
  return !!identity.uid && identity.email_verified === true && identity.restoreAuthTime === undefined
    && identity.firebase?.tenant == null
    && ['password', 'google.com', 'apple.com'].includes(identity.firebase?.sign_in_provider);
}

export function ownerStage(owner, uid, id, now = Date.now()) {
  if (!owner || owner.uid !== uid || owner.publicId !== id) return null;
  if (owner.stage === 'active' && owner.key) return 'active';
  if (owner.expiresAt > now && ['setup', 'pending'].includes(owner.stage)) return owner.stage;
  return null;
}

// Invoked only from the trusted operator CLI. Web registration alone never enables a key.
export function configureOwner(db, id, command, proof, now = Date.now()) {
  const event = { source: 'cli', action: command, publicId: id };
  return db.runTransaction(async tx => {
    const ref = ownerRef(db);
    const snapshot = await tx.get(ref);
    const owner = snapshot.data();
    if (command === 'disable' && owner?.publicId === id && !proof) {
      appendOwnerAudit(db, tx, { ...event, targetUid: owner.uid, outcome: 'success' });
      tx.delete(ref);
      return;
    }
    const { uid } = await resolveAccount(db, tx, id);
    // All accounts contend for this one document, including while a key is being enrolled.
    if (command === 'prepare' && uid === proof && !snapshot.exists) {
      appendOwnerAudit(db, tx, { ...event, targetUid: uid, outcome: 'success' });
      tx.create(ref, { uid, publicId: id, stage: 'setup', expiresAt: now + 15 * 60_000 });
      return;
    }
    if (command === 'activate' && ownerStage(owner, uid, id, now) === 'pending'
      && owner.key && owner.keyVerified === true && proof && owner.fingerprint === proof) {
      appendOwnerAudit(db, tx, { ...event, targetUid: uid, outcome: 'success' });
      tx.set(ref, { uid, publicId: id, stage: 'active', key: owner.key });
      return;
    }
    throw new Error('owner_configuration_rejected');
  }).catch(async error => {
    await recordOwnerFailure(db, { ...event, outcome: 'denied' });
    throw error;
  });
}

class AccessError extends Error {
  constructor(code = 'forbidden', status = 403) {
    super(code);
    this.status = status;
  }
}

function requiredStage(action) {
  if (action === 'register') return 'setup';
  if (action === 'confirmKey') return 'pending';
  return 'active';
}

function countAttempt(owner, now) {
  const attempts = (owner.attempts ?? []).filter(time => time > now - 60_000);
  if (attempts.length >= 10) throw new AccessError('too_many_requests', 429);
  owner.attempts = [...attempts, now];
}

function requireReview(owner, id, now) {
  const review = owner.review;
  if (!review || review.publicId !== id || !(review.expiresAt > now)) throw new AccessError('review_required', 409);
  return review;
}

function lock(owner) {
  delete owner.lookup;
  delete owner.pending;
  delete owner.review;
}

async function start(owner, intent, rpID, now, binding, expiresAt) {
  const registering = intent.action === 'register';
  countAttempt(owner, now);
  if (intent.publicId) requireReview(owner, intent.publicId, now);
  if (intent.action === 'unlock') lock(owner);
  const options = registering
    ? await generateRegistrationOptions({
      rpID, rpName: 'PlanIt', userName: 'PlanIt Admin ' + owner.publicId, attestationType: 'none',
      authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' },
      supportedAlgorithmIDs: [-7, -257], timeout: 90000,
    })
    : await generateAuthenticationOptions({
      rpID, userVerification: 'required', allowCredentials: [{ id: owner.key.id }], timeout: 90000,
    });
  owner.pending = {
    ...intent, binding, challenge: options.challenge, expiresAt: Math.min(expiresAt, now + 120000),
    ...(registering && { userHandle: options.user.id }),
  };
  return { options };
}

async function verify(owner, intent, credential, origin, expectedOrigin) {
  const options = {
    response: credential, expectedOrigin, expectedRPID: new URL(origin).hostname,
    expectedChallenge: intent.challenge, requireUserVerification: true,
  };
  try {
    const client = JSON.parse(Buffer.from(credential.response.clientDataJSON, 'base64url').toString());
    if ((client.crossOrigin !== undefined && client.crossOrigin !== false) || 'topOrigin' in client) {
      throw new AccessError();
    }
    if (intent.action === 'register') {
      const result = await verifyRegistrationResponse({ ...options, supportedAlgorithmIDs: [-7, -257] });
      if (!result.verified) throw new AccessError();
      const { id, publicKey, counter } = result.registrationInfo.credential;
      if (credential.id !== id || Buffer.from(id, 'base64url').length > 1023) throw new AccessError();
      owner.key = { id, publicKey: Buffer.from(publicKey).toString('base64url'), counter, userHandle: intent.userHandle };
      owner.stage = 'pending';
    } else {
      const { userHandle } = credential.response;
      if (credential.id !== owner.key.id) throw new AccessError();
      if (owner.key.userHandle && userHandle != null && userHandle !== owner.key.userHandle) throw new AccessError();
      const result = await verifyAuthenticationResponse({
        ...options, credential: { ...owner.key, publicKey: Buffer.from(owner.key.publicKey, 'base64url') },
      });
      if (!result.verified) throw new AccessError();
      owner.key.counter = result.authenticationInfo.newCounter;
    }
    if (intent.action === 'confirmKey') {
      owner.keyVerified = true;
      owner.fingerprint = digest(credential.response.signature).slice(0, 32);
    }
  } catch {
    throw new AccessError('verification');
  }
}

function nextPremiumUntil(previous, { action, days }, start) {
  if (action === 'lifetime' && previous !== 'lifetime') return 'lifetime';
  if (action === 'removePremium' && previous) return 0;
  if (action === 'setPremium') return start + days * DAY;
  if (action === 'extendPremium' && Number.isSafeInteger(previous) && previous > 0) {
    const until = Math.max(previous, start) + days * DAY;
    if (until > start + MAX_PREMIUM_DAYS * DAY) throw new AccessError('premium_duration', 400);
    return until;
  }
  throw new AccessError('review_required', 409);
}

async function applyAction(db, tx, owner, intent, salt, event) {
  const { publicId: id, action } = intent;
  let target;
  try {
    target = await resolveAccount(db, tx, id);
  } catch (error) {
    if (['unknown_public_id', 'inactive_account'].includes(error.message)) throw new AccessError('not_found', 404);
    throw error;
  }
  const security = db.doc('account_security/' + target.uid);
  const [state, avatar] = await Promise.all([
    tx.get(security).then(snapshot => snapshot.data()), readAvatarState(tx, db, target.uid),
  ]);
  const now = Date.now();
  const { unlimitedRecognition, recognitionBonusUntil } = target.entitlements;
  const bonusCount = recognitionBonus(target.entitlements, now);
  const status = {
    publicId: id, unlimited: unlimitedRecognition === true,
    bonusCount, bonusUntil: bonusCount ? recognitionBonusUntil : 0,
    premiumUntil: premiumUntil(target.entitlements, now),
    restrictedUntil: state?.restrictedUntil > now ? state.restrictedUntil : 0,
    ...avatarStatus(avatar),
  };
  let changes = target.accessHistory;
  let effect = null;
  if (action !== 'status') {
    const review = requireReview(owner, id, now);
    if (Object.keys(status).some(key => status[key] !== review[key])) throw new AccessError('review_required', 409);
    const history = (owner.history ?? []).filter(entry => entry.at > now - DAY);
    if (history.length >= 10 || (action === 'restrict' && history.filter(e => e.action === 'restrict').length >= 3)) {
      throw new AccessError('too_many_requests', 429);
    }
    event.before = { ...status };
    const change = { at: now, action };
    if (['setPremium', 'extendPremium', 'lifetime', 'removePremium'].includes(action)) {
      const paidUntil = activeSubscriptionUntil(target.entitlements, now);
      const start = intent.days && paidUntil ? paidUntil : now;
      status.premiumUntil = nextPremiumUntil(status.premiumUntil, intent, start);
      if (status.premiumUntil) queueOrbitWelcome(tx, target.ref, target.entitlements, now);
      if (intent.days) change.days = intent.days;
      tx.update(target.ref, {
        'entitlements.manualPremiumUntil': status.premiumUntil,
        ...((action !== 'extendPremium' || paidUntil) && { manualStartedAt: status.premiumUntil ? start : null }),
      });
      notifyAccessChange(tx, security, state);
    } else if (action === 'resetAssistant') {
      if (process.env.GCLOUD_PROJECT !== 'planitflow-dev' || !salt) throw new AccessError();
      const counter = db.collection('_internalTaskAssistant').doc(assistantAccountKey(target.uid, salt));
      const usage = (await tx.get(counter)).data();
      if (usage?.lockedUntil > now) throw new AccessError('too_many_requests', 429);
      event.before = { freeUsed: usage?.free?.used ?? 0, premiumUsed: usage?.premium?.used ?? 0 };
      event.after = { freeUsed: 0, premiumUsed: 0 };
      tx.delete(counter);
    } else if (action === 'grant' || action === 'revoke') {
      status.unlimited = action === 'grant';
      setUnlimited(tx, target, status.unlimited);
    } else if (action === 'bonus' || action === 'removeBonus') {
      if (action === 'bonus' && (status.unlimited || status.bonusUntil)) throw new AccessError();
      status.bonusUntil = action === 'bonus' ? now + DAY : 0;
      status.bonusCount = action === 'bonus' ? intent.count ?? 5 : 0;
      if (status.bonusCount) change.count = status.bonusCount;
      tx.update(target.ref, {
        'entitlements.recognitionBonusUntil': status.bonusUntil,
        'entitlements.recognitionBonusCount': status.bonusCount,
      });
    } else if (action === 'restrict' || action === 'restore') {
      if (target.uid === owner.uid || (action === 'restrict' && status.restrictedUntil)) throw new AccessError();
      status.restrictedUntil = action === 'restrict' ? now + DAY : 0;
      tx.set(security, { minAuthTime: state?.minAuthTime ?? 0, restrictedUntil: status.restrictedUntil }, { merge: true });
    } else if (AVATAR_ACTIONS.includes(action)) {
      const change = changeAvatarByOwner(tx, db, target.uid, avatar, action);
      if (!change) throw new AccessError();
      Object.assign(status, change.status);
      effect = change.effect;
    } else {
      throw new AccessError();
    }
    event.after ??= { ...status };
    owner.history = [...history, { at: now, action }];
    changes = [...changes.slice(-19), change];
    tx.update(target.ref, { accessHistory: changes });
  }
  owner.review = { ...status, expiresAt: Math.min(owner.lookup.expiresAt, now + 180000) };
  const history = changes.slice(-20).reverse().map(({ at, action, days, count }) => ({
    at, action, ...(days && { days }), ...(count && { count }),
  }));
  // Storage changes wait until the transaction commits.
  const preview = status.avatarPhoto && !effect?.remove ? avatar.path : '';
  return { status: { ...status, reviewUntil: owner.review.expiresAt, history }, avatar: { effect, preview } };
}

function clientOrigin(requestOrigin, appId, apps, origin) {
  if (!apps || !appId) throw new AccessError();
  if (appId === apps.web && requestOrigin === origin) return origin;
  if (requestOrigin != null) throw new AccessError();
  if (appId === apps.ios) return origin;
  if (appId === apps.android) {
    return apps.fingerprints.map(hash =>
      'android:apk-key-hash:' + Buffer.from(hash.replaceAll(':', ''), 'hex').toString('base64url'));
  }
  throw new AccessError();
}

function requireTicket(owner, token, binding, now) {
  const lookup = owner.lookup;
  if (!token || !lookup || lookup.binding !== binding || !(lookup.expiresAt > now) || lookup.hash !== digest(token)) {
    throw new AccessError('locked');
  }
}

async function processRequest(db, identity, body, origin, expectedOrigin, binding, salt, audit) {
  const ref = ownerRef(db);
  const signedInAt = identity.auth_time * 1000;
  const expiresAt = signedInAt + MAX_FIREBASE_REAUTH_AGE_SECONDS * 1000;
  return db.runTransaction(async tx => {
    const owner = (await tx.get(ref)).data();
    if (!owner || owner.uid !== identity.uid) throw new AccessError();
    const event = { ...audit, ownerId: owner.publicId };
    const [account, security] = await Promise.all([
      resolveAccount(db, tx, owner.publicId), tx.get(db.doc('account_security/' + identity.uid)),
    ]);
    const now = Date.now();
    const stage = ownerStage(owner, account.uid, owner.publicId, now);
    const state = security.data();
    if (!stage || state?.restrictedUntil > now || !hasValidSessionTime(identity, state?.minAuthTime)) {
      throw new AccessError();
    }
    if (signedInAt > now || now >= expiresAt) throw new AccessError('recent_sign_in', 401);

    const { ticket, ...operation } = body;
    const finishing = operation.action === 'finish';
    const intent = finishing ? owner.pending : operation;
    if (!intent || (finishing && (intent.binding !== binding || !(intent.expiresAt > now)))) {
      throw new AccessError('verification');
    }
    Object.assign(event, auditIntent(intent));
    if (stage !== requiredStage(intent.action)) throw new AccessError();
    if (intent.publicId || ['lock', 'metrics', 'members', 'avatarReports', 'audit', 'setLimits'].includes(intent.action)) {
      requireTicket(owner, ticket, binding, now);
      if (owner.lookup.sessionId) event.sessionId = owner.lookup.sessionId;
    }

    const commit = (result, outcome = 'success') => {
      if (Date.now() >= expiresAt) throw new AccessError('recent_sign_in', 401);
      tx.set(ref, owner);
      appendOwnerAudit(db, tx, result.error
        ? { ...event, outcome: 'denied', reason: result.error }
        : { ...event, outcome });
      return { result, event };
    };
    if (intent.action === 'lock') {
      lock(owner);
      return commit({ locked: true });
    }
    if (intent.action === 'audit') {
      countAttempt(owner, now);
      const page = await ownerAuditPage(db, tx, intent.cursor);
      if (!page) throw new AccessError('invalid_request', 400);
      return commit({ audit: page });
    }
    if (['metrics', 'members', 'avatarReports'].includes(intent.action)) {
      countAttempt(owner, now);
      return commit({ [intent.action]: true }, 'authorized');
    }
    if (!finishing && intent.action !== 'status') {
      const result = await start(owner, intent, new URL(origin).hostname, now, binding, expiresAt);
      owner.pending.requestId = event.requestId;
      return commit(result, 'challenge');
    }

    // Commit consumption even on an invalid assertion or a failed account review.
    delete owner.pending;
    let result;
    try {
      if (finishing) {
        await verify(owner, intent, operation.credential, origin, expectedOrigin);
      } else {
        countAttempt(owner, now);
        delete owner.review;
      }
      if (intent.action === 'unlock') {
        const value = randomBytes(32).toString('base64url');
        event.sessionId = event.requestId;
        owner.lookup = { hash: digest(value), binding, expiresAt, sessionId: event.sessionId };
        result = { ticket: value };
      } else if (owner.stage === 'pending') {
        result = { registered: true };
      } else {
        if (intent.action === 'setLimits') {
          const { premium, free, dailyLimitMicros } = intent;
          const settings = db.doc('_internalTaskAssistant/settings');
          const previous = (await tx.get(settings)).data();
          event.before = { ...assistantLimits(previous), dailyLimitMicros: previous?.dailyLimitMicros ?? DEFAULT_DAILY_MICROS };
          event.after = { free, premium, dailyLimitMicros };
          tx.set(settings, {
            limits: { free, premium }, dailyLimitMicros, updatedAt: now,
          }, { merge: true });
          result = { updated: true };
        } else {
          result = await applyAction(db, tx, owner, intent, salt, event);
        }
      }
    } catch (error) {
      if (!(error instanceof AccessError)) throw error;
      if (error.message === 'verification') lock(owner);
      result = { error: error.message, code: error.status };
    }
    return commit(result);
  });
}

export async function handleOwnerAccess(request, response, {
  db, bucket, origin, salt, apps = ownerApps[process.env.GCLOUD_PROJECT], verifyIdentity,
  verifyApp = token => getAppCheck().verifyToken(token, { consume: true }),
}) {
  let audit = { ...requestAudit(request), action: 'invalid' };
  let committed = false;
  try {
    const requestOrigin = request.get('Origin');
    if (requestOrigin != null && requestOrigin !== origin) throw new AccessError();
    const body = requestSchema.safeParse(request.body);
    if (body.success) Object.assign(audit, auditIntent(body.data));
    const identity = await verifyIdentity(request);
    audit.uid = identity.uid;
    audit.provider = identity.firebase?.sign_in_provider ?? null;
    audit.signedInAt = Number.isInteger(identity.auth_time) ? identity.auth_time * 1000 : null;
    if (!body.success) throw new AccessError('invalid_request', 400);
    if (!isOwnerSignIn(identity)) throw new AccessError();
    const token = request.get('X-Firebase-AppCheck');
    if (!token || token.length > 4096) throw new AccessError('verification');
    const attestation = await verifyApp(token).catch(() => null);
    if (attestation?.alreadyConsumed !== false) throw new AccessError('verification');
    const { appId } = attestation;
    const expectedOrigin = clientOrigin(requestOrigin, appId, apps, origin);
    audit.platform = appId === apps.web ? 'web' : appId === apps.ios ? 'ios' : 'android';
    // Two Firebase sign-ins on the same app can share the same auth_time second.
    const binding = digest(JSON.stringify([identity.uid, appId, identity.auth_time, request.get('Authorization')]));
    const { result, event } = await processRequest(db, identity, body.data, origin, expectedOrigin, binding, salt, audit);
    audit = event;
    committed = true;
    if (result.metrics || result.members || result.avatarReports) {
      const data = result.metrics ? await premiumMetrics(db)
        : result.members ? await premiumMembers(db, body.data.cursor) : await reportedAvatars(db, bucket);
      const accounts = result.members ? data.items : result.avatarReports ? data : null;
      // A list can take several queries. Recheck the session before releasing the page.
      await db.runTransaction(async tx => {
        const owner = (await tx.get(ownerRef(db))).data();
        if (owner?.uid !== identity.uid) throw new AccessError();
        requireTicket(owner, body.data.ticket, binding, Date.now());
        appendOwnerAudit(db, tx, {
          ...event, outcome: 'success', ...(accounts && { viewed: accounts.map(item => item.publicId) }),
        });
      });
      return response.json({ [event.action]: data });
    }
    if (result.error) return response.status(result.code).json({ error: result.error });
    if (result.avatar) {
      const { avatar: { effect, preview }, ...rest } = result;
      await applyAvatarEffect(effect, bucket);
      if (preview) rest.status.avatarPreview = await avatarPreview(preview, bucket).catch(() => '');
      return response.json(rest);
    }
    return response.json(result);
  } catch (error) {
    const reason = error instanceof AccessError ? error.message : error.status === 401 ? 'recent_sign_in' : 'unavailable';
    const outcome = committed ? 'postFailure' : reason === 'unavailable' ? 'failure' : 'denied';
    const event = { ...audit, outcome, reason };
    if (audit.uid && audit.provider !== 'anonymous') await recordOwnerFailure(db, event);
    else console.warn('Unverified owner request', { action: audit.action, ip: audit.ip, reason });
    if (error instanceof AccessError) return response.status(error.status).json({ error: error.message });
    if (error.status === 401) return response.status(401).json({ error: 'recent_sign_in' });
    console.error('Owner access failed', { code: error.code || 'unknown' });
    return response.status(503).json({ error: 'unavailable' });
  }
}
