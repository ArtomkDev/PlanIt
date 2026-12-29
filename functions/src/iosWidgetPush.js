import { connect } from 'node:http2';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { importPKCS8, SignJWT } from 'jose';
import { activeWidgetDevice } from './iosWidgetCloud.js';

const authorizations = new Map();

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

function sendApplePush(token, sandbox, jwt, headers, payload) {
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
      ...headers,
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
    stream.end(JSON.stringify(payload));
  });
}

export function sendWidgetPush(token, sandbox, jwt) {
  return sendApplePush(token, sandbox, jwt, {
    'apns-topic': 'com.artomk.planit.push-type.widgets',
    'apns-push-type': 'widgets', 'apns-priority': '5', 'apns-collapse-id': 'planit-agenda',
    'apns-expiration': String(Math.floor(Date.now() / 1000) + 3600),
  }, { aps: { 'content-changed': true } });
}

export async function sendClassPush(token, preferSandbox, aps) {
  const hasSandbox = !!JSON.parse(process.env.WIDGET_APNS).sandbox;
  const quietEdit = aps.event === 'update' && !aps.alert && aps['content-state']?.lesson.kind !== 'break';
  const headers = {
    'apns-topic': 'com.artomk.planit.push-type.liveactivity',
    'apns-push-type': 'liveactivity', 'apns-priority': quietEdit ? '5' : '10',
    'apns-expiration': String(aps.event === 'end' ? aps.timestamp + 3600
      : Math.min(aps['stale-date'], aps.timestamp + 120)),
  };
  let sandbox = hasSandbox && preferSandbox;
  const send = async () => sendApplePush(token, sandbox, await providerToken(sandbox), headers, { aps });
  let result = await send();
  if (result.reason === 'BadDeviceToken' && hasSandbox) {
    sandbox = !sandbox;
    result = await send();
  }
  if (result.status === 200) return true;
  if (result.status === 410 || result.reason === 'BadDeviceToken') return false;
  if (result.reason === 'ExpiredProviderToken') authorizations.delete(sandbox);
  throw new Error('ActivityKit rejected ' + aps.event + ': ' + (result.reason || result.status));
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

export async function deliverIosWidgets(userId, changes, key) {
  const db = getFirestore();
  const user = db.doc('users/' + userId);
  const ids = changes.map(change => change.id);
  const sessions = new Map();
  for (let i = 0; i < ids.length; i += 30) {
    const page = await user.collection('_internalWidgetSessions')
      .where('scheduleIds', 'array-contains-any', ids.slice(i, i + 30)).get();
    for (const doc of page.docs) sessions.set(doc.id, doc);
  }
  const targets = [...sessions.values()].filter(doc => {
    const session = doc.data();
    return session.pushToken && session.lastPushId !== key && session.expiresAt.toMillis() > Date.now();
  });
  if (!targets.length) return;
  const [deleted, security, ...devices] = await db.getAll(
    db.doc('deleted_accounts/' + userId), db.doc('account_security/' + userId),
    ...targets.map(doc => user.collection('devices').doc(doc.id)),
  );
  if (deleted.exists) return;
  const results = await Promise.allSettled(targets.map((doc, index) => {
    const session = doc.data();
    const device = devices[index].data();
    if (!activeWidgetDevice(device, session)
        || session.authTime < (security.data()?.minAuthTime || 0)) return;
    const sub = device.scheduleSync;
    if (sub && !changes.some(change => session.scheduleIds.includes(change.id)
        && (change.id !== sub.scheduleId || change.version > sub.version))) return;
    return deliver(doc, key);
  }));
  const failure = results.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
}
