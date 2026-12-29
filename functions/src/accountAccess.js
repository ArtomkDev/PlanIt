import { randomInt, randomUUID } from 'node:crypto';
import { appendOwnerAudit } from './ownerAudit.js';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const accountRef = (db, uid) => db.doc('_internalAccounts/' + uid);
const publicIdRef = (db, id) => db.doc('_internalPublicIds/' + id);
export const ownerRef = db => db.doc('_internalAdministration/owner');
export const publicIdPattern = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

function generatePublicId() {
  const block = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return block() + '-' + block();
}

// The client can observe this revision, but only the authenticated endpoint returns access.
export function notifyAccessChange(tx, security, state) {
  tx.set(security, { minAuthTime: state?.minAuthTime ?? 0, accessRevision: (state?.accessRevision ?? 0) + 1 }, { merge: true });
}

export function premiumUntil(entitlements, now) {
  const until = entitlements?.manualPremiumUntil;
  return until === 'lifetime' || (Number.isSafeInteger(until) && until > now) ? until : 0;
}

const future = (value, now) => Number.isSafeInteger(value) && value > now ? value : 0;

export const premiumSandboxEnabled = () => process.env.GCLOUD_PROJECT === 'planitflow-dev'
  && process.env.PLANIT_PREMIUM_SANDBOX === 'true' && process.env.PLANIT_BILLING_ENABLED !== 'true'
  && process.env.PLANIT_APP_STORE_BILLING_ENABLED !== 'true'
  && process.env.PLANIT_WEB_BILLING_ENABLED !== 'true';

export function activeSubscriptionUntil(entitlements, now) {
  return Math.max(future(entitlements?.subscriptionUntil, now),
    premiumSandboxEnabled() ? future(entitlements?.devSubscriptionUntil, now) : 0);
}

// Administration manages only the manual grant. Revoking it must not cancel a paid term.
export function activePremiumUntil(entitlements, now = Date.now()) {
  const manual = premiumUntil(entitlements, now);
  return manual === 'lifetime' ? manual : Math.max(manual,
    future(entitlements?.trialUntil, now), activeSubscriptionUntil(entitlements, now));
}

// Write the event in the grant transaction. Another overlapping term is still the same activation.
export function queueOrbitWelcome(tx, ref, previous, now) {
  if (!activePremiumUntil(previous, now)) tx.update(ref, { orbitWelcome: { id: randomUUID() } });
}

// A device that vanishes before presenting the modal must not consume the welcome forever.
export function deliverOrbitWelcome(db, uid, action, id) {
  const ref = accountRef(db, uid);
  return db.runTransaction(async tx => {
    const [profile, deleted] = await Promise.all([tx.get(ref), tx.get(db.doc('deleted_accounts/' + uid))]);
    const account = profile.data();
    const event = account?.orbitWelcome;
    const now = Date.now();
    if (deleted.exists || !event || !activePremiumUntil(account.entitlements, now)) return {};
    if (action === 'confirmOrbitWelcome') {
      if (event.receipt && event.receipt === id) tx.update(ref, { orbitWelcome: null });
      return {};
    }
    if (action !== 'reserveOrbitWelcome' || event.id !== id) return {};
    if (event.reservedUntil > now) return { retryAfterMs: event.reservedUntil - now };
    const receipt = randomUUID();
    tx.update(ref, { orbitWelcome: { id, receipt, reservedUntil: now + 60000 } });
    return { receipt };
  });
}

export function canUpgradeTrial(rights, now) {
  return !!future(rights?.trialUntil, now) && !premiumUntil(rights, now)
    && !future(rights.subscriptionUntil, now) && !rights.billingIssue && !future(rights.autoResumeAt, now)
    && !premiumSandboxEnabled();
}

const unlimitedField = { recognition: 'unlimitedRecognition', assistant: 'unlimitedAssistant' };

export function aiAllowance(entitlements, service, now) {
  const until = entitlements?.[service + 'BonusUntil'];
  // Older recognition grants stored only an expiry and always added five attempts.
  const count = entitlements?.[service + 'BonusCount'] ?? (service === 'recognition' ? 5 : 0);
  const active = Number.isSafeInteger(until) && until > now && Number.isInteger(count) && count >= 1 && count <= 10;
  return {
    unlimited: entitlements?.[unlimitedField[service]] === true,
    bonusCount: active ? count : 0, bonusUntil: active ? until : 0,
  };
}

export function getOrCreateAccountAccess(db, uid, generate = generatePublicId) {
  const account = accountRef(db, uid);
  return db.runTransaction(async tx => {
    const [profile, deletion] = await Promise.all([tx.get(account), tx.get(db.doc('deleted_accounts/' + uid))]);
    if (deletion.exists) throw new Error('account_deleted');
    const existing = profile.data();
    const rights = existing?.entitlements;
    const now = Date.now();
    const until = activePremiumUntil(rights, now);
    const access = until ? { premiumUntil: until } : {};
    if (until && existing?.orbitWelcome?.id) access.orbitWelcomeId = existing.orbitWelcome.id;
    if (existing?.billingId) {
      access.billingLinked = true;
      if (existing.paddlePortalId || rights?.subscriptionStore === 'paddle') access.webBillingHistory = true;
      if (rights?.subscriptionUntil <= now && rights.subscriptionUntil > (existing.billingCheckedAt || 0)) {
        access.recheckSubscription = true;
      }
    }
    if (existing?.freePlanId) {
      access.freePlanId = existing.freePlanId;
      access.freePlanResetAt = existing.freePlanResetAt ?? 0;
    }
    if (future(existing?.webCheckoutUntil, now) && !future(rights?.subscriptionUntil, now)) {
      access.webCheckoutUntil = existing.webCheckoutUntil;
    } else if (future(existing?.checkoutOutcome?.until, now) && !future(rights?.subscriptionUntil, now)) {
      access.checkoutOutcome = existing.checkoutOutcome.reason;
    }
    const sandbox = premiumSandboxEnabled();
    if (sandbox) {
      access.premiumSandbox = true;
      if (future(rights?.devPendingUntil, now) && !future(rights?.subscriptionUntil, now)) {
        access.devPendingUntil = rights.devPendingUntil;
      }
      const manual = premiumUntil(rights, now);
      if (manual) access.manualPremiumUntil = manual;
    }
    if (future(rights?.trialUntil, now)) access.trialUntil = rights.trialUntil;
    if (canUpgradeTrial(rights, now)) access.webTrialUpgrade = true;
    if (future(rights?.autoResumeAt, now)) {
      access.autoResumeAt = rights.autoResumeAt;
      access.subscriptionStore = rights.subscriptionStore;
    }
    if (!until && !access.autoResumeAt && !access.webCheckoutUntil && !rights?.trialUntil
      && !rights?.subscriptionUsed && !rights?.billingIssue && !(sandbox && rights?.devSubscriptionUntil)
      && process.env.PLANIT_PREMIUM_TRIAL_ENABLED === 'true') {
      access.trialAvailable = true;
    }
    if (!until && (rights?.trialUntil || rights?.subscriptionUsed || rights?.manualPremiumUntil ||
      (sandbox && rights?.devSubscriptionUntil))) access.premiumEnded = true;
    if (rights?.billingIssue && rights.subscriptionStore) {
      access.billingIssue = true;
      access.subscriptionStore = rights.subscriptionStore;
      if (future(rights.graceUntil, now)) access.graceUntil = rights.graceUntil;
    }
    if (future(rights?.subscriptionUntil, now)) {
      access.subscriptionUntil = rights.subscriptionUntil;
      access.subscriptionStore = rights.subscriptionStore;
      access.renewing = rights.renewing === true;
    } else if (sandbox && future(rights?.devSubscriptionUntil, now)) {
      access.subscriptionUntil = rights.devSubscriptionUntil;
      access.subscriptionStore = 'planit_dev';
      access.renewing = rights.devRenewing === true;
      if (rights.devBillingIssue === true) {
        access.billingIssue = true;
        access.graceUntil = rights.devSubscriptionUntil;
      }
    }
    if (access.subscriptionStore === 'play_store' && rights?.subscriptionProductId) {
      access.subscriptionProductId = rights.subscriptionProductId;
    }
    if (access.subscriptionUntil && existing.manualStartedAt === access.subscriptionUntil
      && Number.isSafeInteger(rights.manualPremiumUntil) && rights.manualPremiumUntil > access.subscriptionUntil) {
      access.savedOrbitDays = Math.ceil((rights.manualPremiumUntil - access.subscriptionUntil) / 86400000);
    }
    if (existing?.publicId) return { publicId: existing.publicId, ...access };

    for (let attempt = 0; attempt < 5; attempt++) {
      const publicId = generate();
      const index = publicIdRef(db, publicId);
      if ((await tx.get(index)).exists) continue;
      tx.create(index, { uid });
      tx.set(account, { publicId }, { merge: true });
      return { publicId, ...access };
    }
    throw new Error('public_id_unavailable');
  });
}

export function retirePublicId(db, uid) {
  const account = accountRef(db, uid);
  return db.runTransaction(async tx => {
    const [profile, owner] = await Promise.all([tx.get(account), tx.get(ownerRef(db))]);
    const publicId = profile.data()?.publicId;
    if (publicId) {
      const index = publicIdRef(db, publicId);
      const assignedUid = (await tx.get(index)).data()?.uid;
      if (assignedUid && assignedUid !== uid) throw new Error('public_id_mismatch');
      // Reserve the old code permanently without keeping a link to the deleted account.
      tx.set(index, { retired: true });
    }
    if (owner.data()?.uid === uid) {
      appendOwnerAudit(db, tx, {
        source: 'system', action: 'retire', outcome: 'success', targetUid: uid, publicId: owner.data().publicId,
      });
      tx.delete(ownerRef(db));
    }
    if (profile.exists) tx.delete(account);
  });
}

export async function readEntitlements(db, tx, uid) {
  if (!uid) return {};
  return (await tx.get(accountRef(db, uid))).data()?.entitlements ?? {};
}

export async function resolveAccount(db, tx, publicId) {
  if (typeof publicId !== 'string' || !publicIdPattern.test(publicId)) throw new Error('invalid_arguments');
  const uid = (await tx.get(publicIdRef(db, publicId))).data()?.uid;
  if (!uid) throw new Error('unknown_public_id');
  const ref = accountRef(db, uid);
  const [profile, deletion] = await Promise.all([tx.get(ref), tx.get(db.doc('deleted_accounts/' + uid))]);
  const account = profile.data();
  if (account?.publicId !== publicId || deletion.exists) throw new Error('inactive_account');
  const {
    entitlements = {}, accessHistory = [], subscriptionStartedAt, trialStartedAt, manualStartedAt, devStartedAt,
  } = account;
  return { uid, ref, entitlements, accessHistory, subscriptionStartedAt, trialStartedAt, manualStartedAt, devStartedAt };
}

export function setUnlimited(tx, account, unlimited, service = 'recognition') {
  tx.update(account.ref, { ['entitlements.' + unlimitedField[service]]: unlimited });
}

// Only trusted administration code can resolve an ID or change access.
export function manageRecognitionAccess(db, publicId, action) {
  if (typeof publicId !== 'string' || !publicIdPattern.test(publicId)
    || !['status', 'grant', 'revoke'].includes(action)) throw new Error('invalid_arguments');
  return db.runTransaction(async tx => {
    const account = await resolveAccount(db, tx, publicId);
    const previous = account.entitlements.unlimitedRecognition === true;
    appendOwnerAudit(db, tx, {
      source: 'cli', action, publicId, outcome: 'success',
      ...(action !== 'status' && { before: { unlimited: previous }, after: { unlimited: action === 'grant' } }),
    });
    if (action === 'status') return previous;
    const unlimited = action === 'grant';
    setUnlimited(tx, account, unlimited);
    return unlimited;
  });
}
