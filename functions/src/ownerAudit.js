import { randomUUID } from 'node:crypto';
import { getClientIp } from './httpUtils.js';

const collection = '_internalOwnerAudit';
const pageSize = 15;

function text(value, limit) {
  return typeof value === 'string'
    ? value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim().slice(0, limit) : '';
}

// Optional diagnostics from the client. Never use these fields to establish identity or access.
function clientInfo(header) {
  if (!header || header.length > 4096) return {};
  let client;
  try {
    client = JSON.parse(decodeURIComponent(header));
  } catch {
    return {};
  }
  if (!client || typeof client !== 'object') return {};
  const info = {};
  for (const field of ['brand', 'model', 'os', 'osVersion', 'osBuild', 'version', 'build']) {
    const value = text(client[field], 120);
    if (value) info[field] = value;
  }
  if (typeof client.deviceId === 'string' && /^[\w-]{16,96}$/.test(client.deviceId)) info.deviceId = client.deviceId;
  return info;
}

export function requestAudit(request) {
  return {
    source: 'app', requestId: randomUUID(), ip: getClientIp(request),
    client: clientInfo(request.get('X-PlanIt-Client')),
    userAgent: text(request.get('User-Agent'), 384),
  };
}

// Only validated operation parameters. In particular, never persist a challenge, credential or ticket.
export function auditIntent(intent) {
  const fields = { action: intent.action };
  for (const field of ['publicId', 'count', 'days', 'premium', 'free', 'dailyLimitMicros', 'cursor', 'service', 'announcementId']) {
    if (intent[field] !== undefined) fields[field] = intent[field];
  }
  if (intent.requestId) fields.startedBy = intent.requestId;
  return fields;
}

export function appendOwnerAudit(db, tx, event) {
  tx.create(db.doc(collection + '/' + randomUUID()), { ...event, at: Date.now() });
}

export async function recordOwnerFailure(db, event) {
  try {
    await db.runTransaction(async tx => appendOwnerAudit(db, tx, event));
  } catch {
    console.error('Owner audit unavailable', event);
  }
}

export async function ownerAuditPage(db, tx, cursor) {
  let query = db.collection(collection).orderBy('at', 'desc');
  if (cursor) {
    const last = await tx.get(db.doc(collection + '/' + cursor));
    if (!last.exists) return null;
    query = query.startAfter(last);
  }
  const { docs } = await tx.get(query.limit(pageSize + 1));
  const items = docs.slice(0, pageSize).map(doc => ({ id: doc.id, ...doc.data() }));
  return { items, next: docs.length > pageSize ? items.at(-1).id : null };
}
