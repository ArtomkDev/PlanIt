import { connect } from 'node:http2';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { importPKCS8, SignJWT } from 'jose';
import { activeWidgetDevice } from './iosWidgetCloud.js';

const authorizations = new Map();
const MAX_EVENT_AGE_MS = 15 * 60000;

async function providerToken(sandbox) {
  const cached = authorizations.get(sandbox);
  if (cached?.expires > Date.now()) return cached.value;
  const credentials = JSON.parse(process.env.WIDGET_APNS);
  const { keyId, privateKey } = sandbox ? credentials.sandbox : credentials.production;
  const key = await importPKCS8(privateKey.replaceAll('\\n', '\n'), 'ES256');
  const value = await new SignJWT({}).setProtectedHeader({ alg: 'ES256', kid: keyId })
    .setIssuer(credentials.teamId).setIssuedAt().sign(key);
  authorizations.set(sandbox, { value, expires: Date.now() + 45 * 60000 });
  return value;
}

export function sendWidgetPush(token, sandbox, jwt) {
  const host = sandbox ? 'api.sandbox.push.apple.com' : 'api.push.apple.com';
  return new Promise((resolve, reject) => {
    const client = connect('https://' + host);
    const timer = setTimeout(() => client.destroy(new Error('APNs timeout')), 6000);
    client.once('close', () => {
      clearTimeout(timer);
      reject(new Error('APNs connection closed'));
    });
    client.once('error', reject);
    const stream = client.request({
      ':method': 'POST',
      ':path': '/3/device/' + token,
      authorization: 'bearer ' + jwt,
      'apns-topic': 'com.artomk.planit.push-type.widgets',
      'apns-push-type': 'widgets',
      'apns-priority': '5',
      'apns-collapse-id': 'planit-agenda',
      'apns-expiration': String(Math.floor(Date.now() / 1000) + 3600),
    });
    let status;
    let body = '';
    stream.on('response', headers => { status = headers[':status']; });
    stream.setEncoding('utf8');
    stream.on('data', chunk => { body += chunk; });
    stream.on('error', error => { client.destroy(); reject(error); });
    stream.on('end', () => {
      client.close();
      try {
        resolve({ status, reason: body && JSON.parse(body).reason });
      } catch (error) {
        reject(error);
      }
    });
    stream.end(JSON.stringify({ aps: { 'content-changed': true } }));
  });
}

async function deliver(snapshot, eventId) {
  const session = snapshot.data();
  const hasSandbox = !!JSON.parse(process.env.WIDGET_APNS).sandbox;
  let sandbox = hasSandbox && session.sandbox;
  let result = await sendWidgetPush(session.pushToken, sandbox, await providerToken(sandbox));
  if (result.reason === 'BadDeviceToken' && hasSandbox) {
    // Ad hoc development clients can be production-signed even with DEBUG set.
    sandbox = !sandbox;
    result = await sendWidgetPush(session.pushToken, sandbox, await providerToken(sandbox));
  }
  let patch;
  if (result.status === 200) {
    patch = { lastPushId: eventId, sandbox };
  } else if (result.status === 410 || result.reason === 'BadDeviceToken') {
    patch = { pushToken: FieldValue.delete(), scheduleIds: [] };
  } else if (result.status >= 400 && result.status < 500 && result.status !== 429
      && result.reason !== 'ExpiredProviderToken') {
    console.error('APNs rejected a widget invalidation', result.status, result.reason);
    return;
  } else {
    if (result.reason === 'ExpiredProviderToken') authorizations.delete(sandbox);
    throw new Error('APNs widget delivery failed: ' + result.status + ' ' + result.reason);
  }
  await snapshot.ref.update(patch, { lastUpdateTime: snapshot.updateTime })
    .catch(error => { if (error.code !== 9 && error.code !== 5) throw error; });
}

export const syncIosScheduleWidgets = onDocumentWritten({
  document: 'users/{userId}/schedules/{scheduleId}',
  region: 'europe-west1', memory: '256MiB', timeoutSeconds: 60, maxInstances: 10,
  secrets: ['WIDGET_APNS'], retry: true,
}, async event => {
  // The periodic timeline will recover stale data after a longer outage.
  if (Date.now() - Date.parse(event.time) >= MAX_EVENT_AGE_MS) return;
  const { userId, scheduleId } = event.params;
  const db = getFirestore();
  const user = db.doc('users/' + userId);
  const sessions = await user.collection('_internalWidgetSessions')
    .where('scheduleIds', 'array-contains', scheduleId).get();
  const targets = sessions.docs.filter(doc => {
    const session = doc.data();
    return session.pushToken && session.lastPushId !== event.id && session.expiresAt.toMillis() > Date.now();
  });
  if (!targets.length) return;
  const [deleted, security, ...devices] = await db.getAll(
    db.doc('deleted_accounts/' + userId), db.doc('account_security/' + userId),
    ...targets.map(doc => user.collection('devices').doc(doc.id)),
  );
  if (deleted.exists) return;
  const results = await Promise.allSettled(targets.map((doc, index) => {
    const session = doc.data();
    if (!activeWidgetDevice(devices[index].data(), session)
        || session.authTime < (security.data()?.minAuthTime || 0)) return;
    return deliver(doc, event.id);
  }));
  const failure = results.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
});
