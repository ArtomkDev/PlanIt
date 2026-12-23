import { getAppCheck } from 'firebase-admin/app-check';
import { getFirestore } from 'firebase-admin/firestore';
import { getClientIp } from '../httpUtils.js';
import { getRecognitionQuota, RecognitionError, reserveRecognition, validateEnvelope } from './limits.js';
import { processUpload } from './documents.js';
import { extractSchedule } from './extract.js';

export async function handleRecognition(request, response, {
  apiKey, salt, verifyIdentity,
  verifyApp = token => getAppCheck().verifyToken(token, { consume: true }),
  readQuota = input => getRecognitionQuota(getFirestore(), input),
  reserve = input => reserveRecognition(getFirestore(), input),
  prepare = processUpload, extract = extractSchedule,
}) {
  let quota;
  try {
    if (!apiKey || !salt) throw new RecognitionError('unavailable', 503);
    const { body } = request;
    validateEnvelope(body);
    const token = request.get('X-Firebase-AppCheck');
    let uid;
    try {
      if (!token || token.length > 4096 || (await verifyApp(token)).alreadyConsumed !== false) {
        throw new RecognitionError('verification', 403);
      }
      if (request.get('Authorization')) {
        const identity = await verifyIdentity(request);
        if (!identity?.email_verified || !identity.uid) throw new RecognitionError('verification', 403);
        uid = identity.uid;
      }
    } catch {
      throw new RecognitionError('verification', 403);
    }
    if (body.action === 'quota') return response.json({ quota: await readQuota({ body, uid, salt }) });
    const reservation = await reserve({ body, uid, ip: getClientIp(request), salt, token });
    if (!reservation) return response.json({ reported: true });
    quota = reservation.quota;
    let draft;
    let usage = { estimatedMicros: 0 };
    try {
      draft = await extract(await prepare(body.files), apiKey, fetch, value => { usage = value; });
    } catch (error) {
      const serviceFailure = !(error instanceof RecognitionError) || error.status >= 500;
      quota = await reservation.release(false, usage, serviceFailure) ?? quota;
      throw error;
    }
    await reservation.release(true, usage);
    return response.json({ draft, quota });
  } catch (error) {
    if (error instanceof RecognitionError) {
      return response.status(error.status).json({ error: error.message, quota: error.quota ?? quota });
    }
    return response.status(503).json({ error: 'unavailable', quota });
  }
}
