import { DEFAULT_DAILY_MICROS, RESERVE_MICROS } from './usage.js';
import { aiState } from '../aiAvailability.js';
import { accountRef, activePremiumUntil, aiAllowance } from '../accountAccess.js';
import contract from './contract.cjs';
import { createHmac } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';

const DAY = 86_400_000;
export const { MAX_FILES, MAX_BYTES, RecognitionError } = contract;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validateEnvelope(body) {
  if (body.action === 'quota') {
    if (Object.keys(body).length !== 2 || typeof body.installation !== 'string' || !UUID.test(body.installation)) {
      throw new RecognitionError('invalid');
    }
    return;
  }
  const report = body.action === 'report';
  const fields = report ? ['action', 'installation', 'requestId']
    : ['action', 'installation', 'requestId', 'adult', 'consent', 'files'];
  if (Object.keys(body).some(key => !fields.includes(key))
    || ![body.installation, body.requestId].every(value => typeof value === 'string' && UUID.test(value))) {
    throw new RecognitionError('invalid');
  }
  if (report) return;
  if (body.action !== 'recognize' || body.adult !== true || body.consent !== contract.RECOGNITION_CONSENT) {
    throw new RecognitionError('consent', 403);
  }
  if (!Array.isArray(body.files) || !body.files.length || body.files.length > MAX_FILES) {
    throw new RecognitionError('size', 413);
  }
  let bytes = 0;
  for (const file of body.files) {
    if (typeof file !== 'string' || !file.length || file.length % 4 || /[^A-Za-z0-9+/=]/.test(file)) {
      throw new RecognitionError('invalid');
    }
    bytes += Buffer.byteLength(file, 'base64');
    if (bytes > MAX_BYTES) throw new RecognitionError('size', 413);
  }
}

const GUEST_LIMIT = 3;
const { RECOGNITION_LIMITS } = contract;

function currentWindow(data, now) {
  if (!data || (data.resetAt === null && data.count === 0 && !data.unlimitedCount)) return { count: 0, resetAt: null };
  if (!Number.isSafeInteger(data.resetAt)) throw new RecognitionError('unavailable', 503);
  if (data.resetAt <= now) return { count: 0, resetAt: null };
  if (!Number.isSafeInteger(data.count) || data.count < 0) throw new RecognitionError('unavailable', 503);
  return data;
}

function personalQuota(uid, { unlimited, deviceLimit, bonusUntil, restrictedUntil }, actor, device) {
  const limit = unlimited ? null : uid ? deviceLimit : GUEST_LIMIT;
  const used = actor.count + (unlimited ? actor.unlimitedCount || 0 : 0);
  const quota = { used, limit, resetAt: actor.resetAt };
  if (!unlimited && bonusUntil) quota.bonusUntil = bonusUntil;
  if (restrictedUntil) quota.restrictedUntil = restrictedUntil;
  if (!unlimited && (deviceLimit - device.count < limit - used
    || (device.count >= deviceLimit && device.resetAt > actor.resetAt))) {
    quota.device = { used: device.count, limit: deviceLimit, resetAt: device.resetAt };
  }
  return quota;
}

function recognitionRefs(db, { uid, body, salt }) {
  const collection = db.collection('_internalRecognition');
  const ref = key => collection.doc(createHmac('sha256', salt).update(key).digest('hex'));
  const key = uid ? 'user:' + uid : 'guest:' + body.installation;
  const actor = ref(key);
  const device = ref('device:' + body.installation);
  return {
    ref, actor, device,
    personal: [actor, device, ...(uid ? [accountRef(db, uid), db.doc('account_security/' + uid)] : [])],
    receipt: body.requestId && ref('request:' + key + ':' + body.requestId),
    settings: collection.doc('settings'), budget: collection.doc('budget'),
  };
}

function personalLimits([actor, device, profile, security], uid, now) {
  const access = profile?.data()?.entitlements ?? {};
  const restrictedUntil = security?.data()?.restrictedUntil;
  const planLimit = activePremiumUntil(access, now) ? RECOGNITION_LIMITS.premium : RECOGNITION_LIMITS.free;
  const { unlimited, bonusCount, bonusUntil } = aiAllowance(access, 'recognition', now);
  const rights = {
    unlimited, bonusUntil, deviceLimit: planLimit + bonusCount,
    restrictedUntil: restrictedUntil > now ? restrictedUntil : 0,
  };
  const personal = currentWindow(actor.data(), now);
  const installation = currentWindow(device.data(), now);
  return {
    personal, installation, rights,
    locked: actor.data()?.lockedUntil > now || device.data()?.lockedUntil > now,
    quota: personalQuota(uid, rights, personal, installation),
  };
}

function requireRecognition(settings, reporting = false) {
  const state = aiState(settings);
  if (state === 'disabled') throw new RecognitionError('unavailable', 503);
  if (state === 'paused' && !reporting) throw new RecognitionError('paused', 503);
}

export function getRecognitionQuota(db, input, now = Date.now()) {
  const refs = recognitionRefs(db, input);
  return db.runTransaction(async tx => {
    const [settings, ...counters] = await tx.getAll(refs.settings, ...refs.personal);
    requireRecognition(settings.data());
    return personalLimits(counters, input.uid, now).quota;
  }, { readOnly: true });
}

// All instances reserve the same limits before decoding, moderation or paid inference.
export async function reserveRecognition(db, input, now = Date.now()) {
  const { uid, ip, body, salt, token } = input;
  if (!salt || !token) throw new RecognitionError('verification', 403);
  const refs = recognitionRefs(db, input);
  const { ref, actor, device, receipt, budget } = refs;
  const attestation = ref('appcheck:' + token);
  const network = ref('network:' + ip);
  const expiresAt = Timestamp.fromMillis(now + 2 * DAY);
  const lease = await db.runTransaction(async tx => {
    const [settings, prior, check] = await tx.getAll(refs.settings, receipt, ...(body.action === 'report' ? [] : [attestation]));
    const config = settings.data();
    requireRecognition(config, body.action === 'report');
    const previous = prior.data();
    if (body.action === 'report') {
      if (!previous?.completed) throw new RecognitionError('invalid');
      if (!previous.reported) tx.update(receipt, { reported: true });
      return null;
    }
    if (previous) throw new RecognitionError('duplicate', 409);
    // Claim the verified token atomically with the quota, even if App Check hasn't propagated consumption yet.
    if (check.data()) throw new RecognitionError('verification', 403);
    const [ipSnapshot, budgetSnapshot, ...counters] = await tx.getAll(network, budget, ...refs.personal);
    const { personal, installation, rights, locked, quota } = personalLimits(counters, uid, now);
    const shared = currentWindow(ipSnapshot.data(), now);
    const project = currentWindow(budgetSnapshot.data(), now);
    const estimatedMicros = (project.estimatedMicros ?? 0) + RESERVE_MICROS;
    const cap = config.dailyLimitMicros ?? DEFAULT_DAILY_MICROS;
    if (rights.restrictedUntil || (!rights.unlimited && (personal.count >= quota.limit || installation.count >= rights.deviceLimit))
      || locked || shared.count >= 30 || project.count >= 200
      || !Number.isSafeInteger(cap) || !Number.isSafeInteger(estimatedMicros) || estimatedMicros > cap) {
      throw Object.assign(new RecognitionError('limit', 429), { quota });
    }

    const { unlimited } = rights;
    const increment = (counter, charge = true) => ({
      count: counter.count + (charge ? 1 : 0), resetAt: counter.resetAt ?? now + DAY, expiresAt,
    });
    const lock = { lockedUntil: now + 125_000, owner: receipt.id };
    // A grant neither spends the ordinary allowance nor clears earlier reservations on revocation.
    const nextActor = {
      ...increment(personal, !unlimited), ...lock,
      unlimitedCount: (personal.unlimitedCount || 0) + (unlimited ? 1 : 0),
    };
    const nextDevice = { ...(unlimited ? installation : increment(installation)), ...lock, expiresAt };
    const nextBudget = { ...increment(project), estimatedMicros };
    tx.set(actor, nextActor);
    tx.set(device, nextDevice);
    tx.set(network, increment(shared));
    tx.set(budget, nextBudget);
    tx.set(attestation, { expiresAt });
    tx.set(receipt, { consent: body.consent, adult: true, acceptedAt: Timestamp.fromMillis(now), expiresAt });
    return {
      quota: personalQuota(uid, rights, nextActor, nextDevice), rights,
      windows: [nextActor.resetAt, nextDevice.resetAt],
      resetAt: nextBudget.resetAt,
    };
  });
  if (!lease) return null;
  const locks = [actor, device];
  const release = (completed, usage = null, serviceFailure = false) => db.runTransaction(async tx => {
    const [budgetSnapshot, previous, ...snapshots] = await tx.getAll(budget, receipt, ...locks);
    const balance = budgetSnapshot.data();
    if (previous.data()?.completed !== undefined) return;
    if (usage && balance?.resetAt === lease.resetAt) {
      tx.update(budget, { estimatedMicros: balance.estimatedMicros - RESERVE_MICROS + usage.estimatedMicros });
    }
    const refund = serviceFailure && !completed;
    const counters = snapshots.map((snapshot, index) => {
      const counter = snapshot.data() ?? {};
      const patch = counter.owner === receipt.id ? { lockedUntil: 0, owner: null } : {};
      // A delayed failure may arrive after a new request or even a new window.
      if (refund && counter.resetAt === lease.windows[index] && (!lease.rights.unlimited || index === 0)) {
        const key = lease.rights.unlimited ? 'unlimitedCount' : 'count';
        patch[key] = Math.max(0, (counter[key] ?? 0) - 1);
        if (!patch[key] && !(key === 'count' ? counter.unlimitedCount : counter.count)) patch.resetAt = null;
      }
      if (Object.keys(patch).length) tx.update(locks[index], patch);
      return { ...counter, ...patch };
    });
    tx.update(receipt, { completed, usage, reservedMicros: usage ? 0 : RESERVE_MICROS, refunded: refund });
    if (refund) return personalQuota(uid, lease.rights, ...counters);
  });
  return { release, quota: lease.quota };
}
