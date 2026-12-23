import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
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
  if (action === 'members' || action === 'audit') return send({ action, ticket, cursor: parameters?.cursor });
  if (action === 'metrics' || action === 'avatarReports') return send({ action, ticket });
  if (action === 'status') {
    const result = await send({ action, publicId, ticket });
    if (result.status?.publicId !== publicId) throw new Error('unavailable');
    return result;
  }
  const registering = action === 'register';
  const enrolling = registering || action === 'confirmKey';
  const operation = enrolling || action === 'unlock' ? { action }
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
  } else if (action === 'setLimits') {
    if (!data.updated) throw new Error('unavailable');
  } else if (data.status?.publicId !== publicId) throw new Error('unavailable');
  return data;
}
