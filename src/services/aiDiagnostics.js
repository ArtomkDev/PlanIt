import { recordLog } from '../utils/appLog';

// Server and file errors can include private content. Only record known failure codes.
const failureCodes = new Set([
  'app_check', 'dev_app_check', 'verification', 'consent', 'invalid', 'unavailable', 'paused', 'busy',
  'exhausted', 'limit', 'restricted', 'rejected', 'demo_limit', 'empty', 'incomplete', 'duplicate', 'delivery_expired',
  'size', 'convert', 'cache_miss', 'not_schedule', 'unreadable', 'webpage', 'camera_denied', 'slot_time', 'download_failed',
  'invalid-queue', 'invalid-chat', 'cache_unavailable', 'camera_permission_denied', 'camera_unavailable',
  'file_read_failed', 'file_too_large', 'file_type_unsupported', 'image_privacy_cleanup_failed',
  'local_missing', 'media_permission_denied', 'network_failed', 'offline_missing', 'picker_failed', 'too_many',
]);

export function aiFailureCode(error) {
  if (error instanceof SyntaxError) return 'invalid_json';
  const code = error?.attachmentCode ?? error?.message;
  return failureCodes.has(code) ? code : 'unknown';
}

// A lost reply or an unconfirmed server commit can hide an already charged request.
export function isAiDeliveryUncertain(trace, error) {
  return trace.stage === 'network' || trace.stage === 'response'
    || (trace.stage === 'http' && trace.status >= 500 && (trace.deliveryUncertain || error instanceof SyntaxError));
}

export async function runAiRequest(feature, action, signal, run) {
  const start = Date.now();
  const label = `AI ${feature} ${action}`;
  const trace = { stage: 'prepare', attempts: 0 };
  const details = () => ({
    ...(Number.isInteger(trace.status) && { status: trace.status }),
    ...(trace.attempts > 1 && { attempts: trace.attempts }),
    durationMs: Date.now() - start,
  });
  const onAbort = () => {
    if (signal.reason?.message === 'timeout') {
      recordLog('error', label + ' failed', { stage: trace.stage, code: 'timeout', ...details() });
    }
  };
  signal?.addEventListener('abort', onAbort);
  try {
    const result = await run(trace);
    if (!signal?.aborted && (action !== 'quota' || trace.attempts > 1)) {
      recordLog('info', label + (result?.reused ? ' cached' : ' completed'), details());
    }
    return result;
  } catch (error) {
    if (!signal?.aborted) {
      const code = trace.stage === 'network' ? 'network' : aiFailureCode(error);
      recordLog('error', label + ' failed', { stage: trace.stage, code, ...details() });
    }
    throw error;
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}
