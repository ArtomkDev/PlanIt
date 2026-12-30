import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { validDraft } from '../../shared/announcementContract.cjs';
import { validSharedReport } from '../../shared/diagnosticsContract.cjs';
import { requestAccountAccess } from './accountAccessService';
import { requestPasskey } from './ownerPasskey';

export async function lockOwnerSession(uid, ticket) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    await requestAccountAccess(uid, controller.signal, { action: 'lock', ticket });
  } catch {
    // The app may already be offline or signed out. The server enforces the original deadline.
  } finally {
    clearTimeout(timer);
  }
}

export async function authorizeAccountAction(uid, action, publicId, signal, {
  chooseKey = false, ticket, parameters, onPrompt,
} = {}) {
  const send = operation => requestAccountAccess(uid, signal, operation);
  if (action === 'systemSettings') {
    const result = await send({ action, ticket });
    if (!result.ai || !Array.isArray(result.board?.items)) throw new Error('unavailable');
    return result;
  }
  if (action === 'reviewAnnouncement') {
    const result = await send({ action, ticket, draft: parameters.draft });
    if (!result.preview?.id || !validDraft(result.preview.draft)) throw new Error('unavailable');
    return result;
  }
  if (action === 'members' || action === 'audit') {
    const result = await send({ action, ticket, cursor: parameters?.cursor });
    if (!Array.isArray(result[action]?.items)) throw new Error('unavailable');
    return result;
  }
  if (action === 'metrics' || action === 'avatarReports') {
    const result = await send({ action, ticket });
    const metrics = result.metrics;
    if (action === 'metrics' ? !metrics?.limits?.guest || !metrics.totals || !Array.isArray(metrics.reports)
      : !Array.isArray(result.avatarReports)) throw new Error('unavailable');
    return result;
  }
  if (action === 'status') {
    const result = await send({ action, publicId, ticket });
    if (result.status?.publicId !== publicId) throw new Error('unavailable');
    return result;
  }
  if (action === 'diagnostics') {
    const result = await send({ action, publicId, ticket });
    const report = result.diagnostics;
    if (result.publicId !== publicId || (report !== null && !validSharedReport(report))) throw new Error('unavailable');
    return result;
  }
  const registering = action === 'register';
  const enrolling = registering || action === 'confirmKey';
  const announcement = action === 'publishAnnouncement' || action === 'withdrawAnnouncement';
  const gift = action === 'publishOrbitGift' || action === 'withdrawOrbitGift';
  const ai = action === 'pauseAi' || action === 'resumeAi';
  const operation = enrolling || action === 'unlock' ? { action }
    : announcement ? { action, announcementId: parameters.announcementId, ticket }
    : ai ? { action, service: parameters.service, ticket }
    : action === 'publishOrbitGift' ? { action, days: parameters.days, claimUntil: parameters.claimUntil, reason: parameters.reason, ticket }
    : action === 'withdrawOrbitGift' ? { action, giftId: parameters.giftId, ticket }
    : { ...parameters, action, ...(action !== 'setLimits' && { publicId }), ticket };
  const { options } = await send(operation);
  // Manual selection may show other credentials, but only the registered ID can be submitted.
  const expectedId = options.allowCredentials?.[0]?.id;
  const request = chooseKey && !registering ? { ...options, allowCredentials: [] } : options;
  let credential;
  onPrompt?.(true);
  try {
    credential = await requestPasskey(request, registering, signal);
  } finally {
    onPrompt?.(false);
  }
  if (signal.aborted) throw new Error('verification');
  if (!registering && credential.id !== expectedId) throw new Error('wrong_key');
  const data = await send({ action: 'finish', credential, ...(operation.ticket && { ticket }) });
  if (enrolling) {
    if (!data.registered) throw new Error('verification');
    if (registering) return { registered: true };
    const digest = await digestStringAsync(CryptoDigestAlgorithm.SHA256, credential.response.signature);
    return { fingerprint: digest.slice(0, 32) };
  }
  if (action === 'unlock') {
    if (!data.ticket) throw new Error('verification');
  } else if (announcement) {
    if (!Array.isArray(data.board?.items)) throw new Error('unavailable');
  } else if (gift) {
    if (!Array.isArray(data.orbitGifts)) throw new Error('unavailable');
  } else if (ai) {
    if (data.ai?.[parameters.service] !== (action === 'pauseAi' ? 'paused' : 'running')) throw new Error('unavailable');
  } else if (action === 'setLimits') {
    if (!data.updated) throw new Error('unavailable');
  } else if (data.status?.publicId !== publicId) throw new Error('unavailable');
  return data;
}
