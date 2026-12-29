import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import test from 'node:test';
import sharp from 'sharp';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { retirePublicId } from '../src/accountAccess.js';
import { configureAnnouncementBoard, configureOwner, handleOwnerAccess, ownerStage } from '../src/ownerAccess.js';

const apps = { web: 'web', ios: 'ios', android: 'android', fingerprints: [Array(32).fill('0A').join(':')] };
const origin = 'https://planit.example.org';
const ownId = 'AAAA-2222';
const targetId = 'BBBB-3333';
const ownerPath = '_internalAdministration/owner';
const userPath = '_internalAccounts/user';
const sha = value => createHash('sha256').update(value).digest();
const encode = value => Buffer.from(value).toString('base64url');

function testAuthenticator() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' });
  const cose = isoCBOR.encode(new Map([[1, 2], [3, -7], [-1, 1],
    [-2, Buffer.from(x, 'base64url')], [-3, Buffer.from(y, 'base64url')]]));
  const raw = randomBytes(32);
  return (options, userVerified = true, clientOrigin = origin, clientData = {}) => {
    const create = !!options.user;
    const client = Buffer.from(JSON.stringify({
      type: create ? 'webauthn.create' : 'webauthn.get', origin: clientOrigin, challenge: options.challenge, ...clientData,
    }));
    const flags = (create ? 0x41 : 1) | (userVerified ? 4 : 0);
    const header = Buffer.concat([sha(new URL(origin).hostname), Buffer.from([flags, 0, 0, 0, 0])]);
    const response = { clientDataJSON: encode(client) };
    if (create) {
      const auth = Buffer.concat([header, Buffer.alloc(17), Buffer.of(raw.length), raw, cose]);
      response.attestationObject = encode(isoCBOR.encode(new Map([
        ['fmt', 'none'], ['authData', auth], ['attStmt', new Map()],
      ])));
    } else {
      response.authenticatorData = encode(header);
      response.signature = encode(sign('sha256', Buffer.concat([header, sha(client)]), privateKey));
    }
    return { id: encode(raw), rawId: encode(raw), type: 'public-key', response };
  };
}

function fixture() {
  const data = new Map();
  for (const [uid, publicId] of [['owner', ownId], ['user', targetId]]) {
    data.set('_internalAccounts/' + uid, { publicId });
    data.set('_internalPublicIds/' + publicId, { uid });
  }
  const db = {
    doc: key => key,
    collection: name => ({
      doc: id => name + '/' + id,
      orderBy: (field, direction) => ({ limit: count => ({ name, field, direction, count }) }),
    }),
    runTransaction: async callback => {
      const next = structuredClone(data);
      let written = false;
      const write = (path, record) => { written = true; next.set(path, record); };
      const result = await callback({
        get: async path => {
          assert.equal(written, false, 'Firestore requires reads before writes');
          if (path.name === '_internalOwnerAudit') {
            assert.equal(path.field, 'at');
            assert.equal(path.direction, 'desc');
            const docs = [...next].filter(([key]) => key.startsWith(path.name + '/')).reverse()
              .slice(0, path.count).map(([key, value]) => ({ id: key.split('/')[1], data: () => value }));
            return { docs };
          }
          return { exists: next.has(path), data: () => structuredClone(next.get(path)) };
        },
        set: (path, record, options) => write(path, options?.merge ? { ...next.get(path), ...record } : record),
        create: (path, record) => { assert(!next.has(path)); write(path, record); },
        delete: path => { written = true; next.delete(path); },
        update: (path, patch) => {
          const record = next.get(path);
          for (const [key, value] of Object.entries(patch)) {
            if (key.startsWith('entitlements.')) (record.entitlements ??= {})[key.split('.')[1]] = value;
            else record[key] = value;
          }
          write(path, record);
        },
      });
      data.clear();
      for (const [key, value] of next) data.set(key, value);
      return result;
    },
  };
  const identity = {
    uid: 'owner', email_verified: true, firebase: { sign_in_provider: 'password' }, auth_time: Math.floor(Date.now() / 1000),
  };
  const bucket = {
    removed: [],
    tokens: {},
    file: path => ({
      delete: async () => { bucket.removed.push(path); },
      setMetadata: async ({ metadata }) => { bucket.tokens[path] = metadata.firebaseStorageDownloadTokens; },
      download: async () => { throw new Error('offline'); },
    }),
  };
  const deployed = { assistant: true, recognition: true, announcements: true };
  const call = async (body, claims = {}, headers = {}, moderation) => {
    const response = { status(code) { this.code = code; return this; }, json(value) { return { code: this.code ?? 200, ...value }; } };
    const request = { body, headers, get: name => ({ Origin: origin, Authorization: 'Bearer owner-token', 'X-Firebase-AppCheck': 'fresh', ...headers })[name] };
    return handleOwnerAccess(request, response, { db, bucket, origin, apps, salt: 'test', moderation,
      deployed,
      verifyIdentity: async () => ({ ...identity, ...claims }),
      verifyApp: async token => ({ appId: token === 'fresh' ? apps.web : token, alreadyConsumed: token === 'used' }),
    });
  };
  const authenticator = testAuthenticator();
  let ticket;
  const finish = credential => call({ action: 'finish', credential, ticket });
  const open = async () => {
    const result = await finish(authenticator((await call({ action: 'unlock' })).options));
    assert.equal(result.code, 200);
    ticket = result.ticket;
    return ticket;
  };
  const prepare = () => configureOwner(db, ownId, 'prepare', 'owner');
  const enroll = async () => {
    await prepare();
    const registration = authenticator((await call({ action: 'register' })).options);
    assert.equal((await finish(registration)).registered, true);
    const attestation = sha(registration.response.attestationObject).toString('hex').slice(0, 32);
    assert.equal(data.get(ownerPath).fingerprint, undefined);
    await assert.rejects(configureOwner(db, ownId, 'activate', attestation));
    const assertion = authenticator((await call({ action: 'confirmKey' })).options);
    assert.equal((await finish(assertion)).registered, true);
    return sha(assertion.response.signature).toString('hex').slice(0, 32);
  };
  const activate = async () => configureOwner(db, ownId, 'activate', await enroll());
  const action = async (action, publicId = targetId, parameters = {}) => {
    if (!ticket) await open();
    const first = await call({ action, publicId, ticket, ...parameters });
    return first.options ? finish(authenticator(first.options)) : first;
  };
  return { db, data, deployed, bucket, call, finish, prepare, enroll, activate, open, action, authenticator };
}

const boardPath = 'public_announcements/current';
const sampleNotice = () => ({
  link: 'website', days: 7, translations: {
    uk: { title: 'Нове в PlanIt', body: 'У п’ятницю оновимо розклад.' },
    en: { title: 'New in PlanIt', body: 'We’ll update the schedule on Friday.' },
  },
});

async function systemFixture() {
  const env = fixture();
  const { data, call, activate, open, finish, authenticator } = env;
  await activate();
  await configureAnnouncementBoard(env.db, 'enable', ownId);
  const ticket = await open();
  const checks = [];
  const review = (draft, options = {}) => call({ action: 'reviewAnnouncement', draft, ticket }, {}, {}, {
    apiKey: 'test', fetchImpl: async (url, request) => {
      assert.match(url, /\/v1\/moderations$/);
      assert.equal(request.redirect, 'error');
      const { input } = JSON.parse(request.body);
      checks.push(input);
      return { ok: true, json: async () => ({ results: [{ flagged: false }] }) };
    }, ...options,
  });
  const change = async (action, params) => {
    const start = await call({ action, ticket, ...params });
    assert.ok(start.options, JSON.stringify(start));
    return finish(authenticator(start.options));
  };
  return { ...env, ticket, review, checks, change };
}

test('review checks both translations and only the normalized image, and publication and withdrawal need separate keys', async () => {
  const { data, review, call, ticket, checks, finish, authenticator, change } = await systemFixture();
  const draft = sampleNotice();
  draft.image = (await sharp({ create: { width: 1280, height: 640, channels: 3, background: 'red' } })
    .jpeg().withMetadata().toBuffer()).toString('base64');
  draft.translations.uk.alt = 'Червоний фон';
  draft.translations.en.alt = 'Red background';
  const { preview } = await review(draft);
  const { id, draft: approved } = preview;
  const jpeg = await sharp(Buffer.from(approved.image, 'base64')).metadata();
  assert.equal(jpeg.exif, undefined);
  assert.equal(jpeg.width, 960);
  assert.equal(checks.length, 2);
  for (const [index, copy] of Object.values(draft.translations).entries()) {
    assert.equal(checks[index][0].text, [copy.title, copy.body, copy.alt].join('\n'));
    assert.equal(checks[index][1].image_url.url, 'data:image/jpeg;base64,' + approved.image);
  }
  const publish = { action: 'publishAnnouncement', ticket, announcementId: id };
  assert.equal((await call({ ...publish, draft })).code, 400);
  assert.equal((await call(publish, { uid: 'user' })).code, 403);
  assert.equal((await call(publish, {}, { 'X-Firebase-AppCheck': 'used' })).code, 403);
  const { options } = await call(publish);
  assert.equal(data.has(boardPath), false);
  const credential = authenticator(options);
  assert.equal((await call({ action: 'finish', credential })).error, 'locked');
  const { board } = await finish(credential);
  assert.equal(board.items.length, 1);
  assert.equal(board.items[0].id, id);
  assert.deepEqual(board.items[0].translations, draft.translations);
  assert.equal(board.items[0].expiresAt - board.items[0].createdAt, 7 * 86400000);
  assert.equal(data.get(boardPath).expiresAt.getTime(), board.items[0].expiresAt);
  assert.equal(data.get('announcement_images/' + id).image, approved.image);
  assert.equal(data.get('_internalAnnouncementDrafts/' + id).draft, undefined);
  assert.doesNotMatch(JSON.stringify(data.get(boardPath)), /sessionId|ticket|owner|jpeg|image"|uid/);
  assert.equal((await finish(credential)).code, 403);
  assert.equal((await change('publishAnnouncement', { announcementId: id })).error, 'announcement_stale');
  const result = await change('withdrawAnnouncement', { announcementId: id });
  assert.deepEqual(result.board.items, []);
  assert.ok(data.get(boardPath).expiresAt.getTime() <= Date.now());
  assert.equal(data.get('announcement_images/' + id).image, undefined);
  const events = [...data].filter(([key]) => key.startsWith('_internalOwnerAudit/')).map(([, event]) => event);
  for (const action of ['reviewAnnouncement', 'publishAnnouncement', 'withdrawAnnouncement']) {
    assert.ok(events.some(entry => entry.action === action && entry.outcome === 'success' && entry.announcementId === id));
  }
  assert.ok(!JSON.stringify(events).includes(draft.translations.en.body));
  assert.ok(!JSON.stringify(events).includes(approved.image));
});

test('malformed content, unknown destinations, unauthorized reviews and moderation failures cannot produce a preview', async () => {
  const { call, ticket, review, checks, data } = await systemFixture();
  const valid = sampleNotice();
  const request = { action: 'reviewAnnouncement', draft: valid, ticket };
  assert.equal((await call(request)).code, 400, 'the ordinary owner endpoint cannot perform a review');
  assert.equal((await call({ action: 'unlock' }, {}, {}, {})).code, 400);
  assert.equal((await call(request, { uid: 'user' }, {}, {})).code, 403);
  assert.equal((await call(request, {}, { 'X-Firebase-AppCheck': 'used' }, {})).code, 403);
  for (const patch of [
    { link: 'https://example.org' }, { days: 0 }, { days: 365 }, { url: 'https://example.org' },
    { translations: { en: valid.translations.en } }, { image: 'data:image/svg+xml,foo' },
    ...['', ' ', 'a'.repeat(601), '<script>', 'planit://settings', 'evil.test', 'mail@site.org', 'a\u202eb',
      'https:invalid', '192.0.2.1', 'bad。example', 'call +380 00 000 0000', 'a\u200bb'].map(body =>
      ({ translations: { ...valid.translations, uk: { title: 'Title', body } } })),
  ]) assert.equal((await review({ ...valid, ...patch })).code, 400);
  assert.equal(checks.length, 0);
  const flagged = await review(valid, { fetchImpl: async (url, { body }) => ({
    ok: true, json: async () => ({ results: [{ flagged: body.includes(valid.translations.uk.title) }] }),
  }) });
  assert.equal(flagged.error, 'announcement_rejected');
  for (const response of [{ ok: false }, { ok: true, json: async () => ({ results: [] }) }]) {
    assert.equal((await review(valid, { fetchImpl: async () => response })).code, 503);
  }
  assert.equal((await review(valid, { apiKey: '' })).error, 'announcements_disabled');
  assert.equal([...data.keys()].some(path => path.startsWith('_internalAnnouncementDrafts/')), false);
  assert.equal(data.has(boardPath), false);
});

test('an expired preview cannot be published even before Firestore deletes it', async () => {
  const { data, review, change } = await systemFixture();
  const draft = sampleNotice();
  draft.translations.uk.title = 'PlanIt: зміни у розкладі';
  const { preview } = await review(draft);
  const id = preview.id;
  data.get('_internalAnnouncementDrafts/' + id).expiresAt = new Date(0);
  assert.equal((await change('publishAnnouncement', { announcementId: id })).error, 'announcement_stale');
  assert.equal(data.has(boardPath), false);
});

test('a file with a JPEG prefix but no valid image never reaches moderation', async () => {
  const { review, checks } = await systemFixture();
  const draft = { ...sampleNotice(), image: '/9j/AAAA' };
  draft.translations.uk.alt = 'Анонс';
  draft.translations.en.alt = 'News';
  assert.equal((await review(draft)).error, 'announcement_image_invalid');
  assert.equal(checks.length, 0);
});

test('the active limit is checked again on publication and expired entries are pruned on the next write', async () => {
  const { review, change, data, checks } = await systemFixture();
  const { preview } = await review(sampleNotice());
  const createdAt = Date.now() - 1000;
  const expiresAt = createdAt + 86400000;
  const items = Object.fromEntries(Array.from({ length: 4 }, () => [randomUUID(), {
    translations: sampleNotice().translations, hasImage: false, link: 'none', createdAt, expiresAt,
  }]));
  data.set(boardPath, { items, expiresAt: new Date(expiresAt) });
  assert.equal((await review(sampleNotice())).error, 'announcements_full');
  assert.equal(checks.length, 2);
  const params = { announcementId: preview.id };
  assert.equal((await change('publishAnnouncement', params)).error, 'announcements_full');
  const id = Object.keys(items)[0];
  const past = data.get(boardPath).items[id];
  past.createdAt -= 86400000;
  past.expiresAt -= 86400000;
  assert.equal((await change('publishAnnouncement', params)).board.items.length, 4);
  assert.equal(data.get(boardPath).items[id], undefined);
});

test('only an operator can grant announcement access to the current enrolled owner', async () => {
  const { db, activate, call, open, data } = fixture();
  await assert.rejects(configureAnnouncementBoard(db, 'enable', ownId), /active_owner_required/);
  await activate();
  await assert.rejects(configureAnnouncementBoard(db, 'enable', targetId), /active_owner_required/);
  const ticket = await open();
  const settings = { action: 'systemSettings', ticket };
  assert.deepEqual((await call(settings)).board, { enabled: false, items: [] });
  assert.equal((await call({ action: 'enableAnnouncements', ticket })).code, 400);
  const attempt = await call({ action: 'reviewAnnouncement', draft: sampleNotice(), ticket }, {}, {}, { apiKey: 'unused' });
  assert.equal(attempt.error, 'announcements_disabled');
  await configureAnnouncementBoard(db, 'enable', ownId);
  assert.equal((await call(settings)).error, 'locked');
  assert.equal((await call({ ...settings, ticket: await open() })).board.enabled, true);
  assert.equal(data.has(boardPath), false);
  await configureOwner(db, ownId, 'disable');
  await activate();
  assert.equal((await call({ ...settings, ticket: await open() })).board.enabled, false);
});

test('the public document expires with its last active message and never holds publication permissions', async () => {
  const { review, change, data } = await systemFixture();
  const first = await review({ ...sampleNotice(), days: 30 });
  const id = first.preview.id;
  await change('publishAnnouncement', { announcementId: id });
  const second = await review({ ...sampleNotice(), days: 1 });
  await change('publishAnnouncement', { announcementId: second.preview.id });
  const full = data.get(boardPath);
  assert.deepEqual(Object.keys(full).sort(), ['expiresAt', 'items']);
  assert.equal(full.expiresAt.getTime(), full.items[id].expiresAt);
  await change('withdrawAnnouncement', { announcementId: id });
  assert.equal(data.get(boardPath).expiresAt.getTime(), full.items[second.preview.id].expiresAt);
});

test('an operator can shut down the inbox without the panel, erase active entries and invalidate outstanding approvals', async () => {
  const { db, call, data, ticket, review, change, finish, open, authenticator } = await systemFixture();
  const first = await review(sampleNotice());
  await change('publishAnnouncement', { announcementId: first.preview.id });
  await assert.rejects(configureAnnouncementBoard(db, 'enable', ownId), /already_enabled/);
  assert.equal(Object.keys(data.get(boardPath).items).length, 1);
  const second = await review(sampleNotice());
  const params = { announcementId: second.preview.id };
  const { options } = await call({ action: 'publishAnnouncement', ticket, ...params });
  const signed = authenticator(options);
  await configureAnnouncementBoard(db, 'disable');
  assert.deepEqual(data.get(boardPath).items, {});
  assert.equal(data.get(ownerPath).canPublishAnnouncements, false);
  assert.equal((await call({ action: 'systemSettings', ticket })).error, 'locked');
  assert.equal((await finish(signed)).code, 403);
  await configureAnnouncementBoard(db, 'enable', ownId);
  assert.deepEqual(data.get(boardPath).items, {});
  assert.equal(data.get(ownerPath).canPublishAnnouncements, true);
  const newTicket = await open();
  const pending = await call({ action: 'publishAnnouncement', ticket: newTicket, ...params });
  assert.equal((await finish(authenticator(pending.options))).error, 'announcement_stale');
  assert.deepEqual(data.get(boardPath).items, {});
  const changes = [...data.values()].filter(item => item.source === 'cli').map(item => item.action);
  assert.deepEqual(changes.slice(-2), ['disableAnnouncements', 'enableAnnouncements']);
  await configureOwner(db, ownId, 'disable');
  await configureAnnouncementBoard(db, 'disable');
  assert.deepEqual(data.get(boardPath).items, {});
  await assert.rejects(configureAnnouncementBoard(db, 'publish'), /invalid_board_action/);
});

test('moderation cannot save a preview after the owner session is locked', async () => {
  const { call, review, data, ticket } = await systemFixture();
  const waiting = Promise.withResolvers();
  const resumed = Promise.withResolvers();
  const job = review(sampleNotice(), { fetchImpl: async () => {
    waiting.resolve();
    await resumed.promise;
    return { ok: true, json: async () => ({ results: [{ flagged: false }] }) };
  } });
  await waiting.promise;
  assert.equal((await call({ action: 'lock', ticket })).locked, true);
  resumed.resolve();
  assert.equal((await job).error, 'locked');
  assert.equal([...data.keys()].some(key => key.startsWith('_internalAnnouncementDrafts/')), false);
});

test('review limits and deployment gates keep publishing closed without blocking withdrawals', async () => {
  const { data, deployed, call, ticket, review, change, checks } = await systemFixture();
  const { preview } = await review(sampleNotice());
  const params = { announcementId: preview.id };
  await change('publishAnnouncement', params);
  data.get(ownerPath).announcementReviews = Array(12).fill(Date.now());
  assert.equal((await review(sampleNotice())).error, 'announcement_review_limit');
  assert.equal(checks.length, 2);
  deployed.announcements = false;
  const settings = await call({ action: 'systemSettings', ticket });
  assert.equal(settings.board.enabled, false);
  assert.equal(settings.board.items.length, 1);
  assert.equal((await change('publishAnnouncement', params)).error, 'announcements_disabled');
  assert.deepEqual((await change('withdrawAnnouncement', params)).board, { enabled: false, items: [] });
  assert.deepEqual(data.get(boardPath).items, {});
  deployed.recognition = false;
  data.set('_internalRecognition/settings', { enabled: true });
  assert.equal((await call({ action: 'systemSettings', ticket })).ai.recognition, 'disabled');
});

test('a reviewed draft cannot cross sessions, outlast a disabled board, or bypass the rolling publication cap', async () => {
  const { data, review, call, authenticator, open } = await systemFixture();
  const { preview } = await review(sampleNotice());
  const ticket = await open();
  const publish = async () => {
    const { options } = await call({ action: 'publishAnnouncement', ticket, announcementId: preview.id });
    return call({ action: 'finish', ticket, credential: authenticator(options) });
  };
  assert.equal((await publish()).error, 'announcement_stale');
  data.get(ownerPath).canPublishAnnouncements = false;
  assert.equal((await publish()).error, 'announcements_disabled');
  data.get(ownerPath).canPublishAnnouncements = true;
  data.get(ownerPath).publications = Array(3).fill(Date.now());
  assert.equal((await publish()).error, 'publication_limit');
  assert.equal(data.has(boardPath), false);
});

test('AI controls require a verified change, preserve quotas, reject stale state and never enable an unconfigured service', async () => {
  const { call, data, change, ticket } = await systemFixture();
  const assistant = '_internalTaskAssistant/settings';
  const recognition = '_internalRecognition/settings';
  const existing = { enabled: true, dailyLimitMicros: 42, limits: { free: 3, premium: 8 } };
  data.set(assistant, existing);
  const read = { action: 'systemSettings', ticket };
  assert.deepEqual((await call(read)).ai, { assistant: 'running', recognition: 'disabled' });
  const request = { action: 'pauseAi', ticket, service: 'assistant' };
  assert.equal((await call({ ...request, enabled: true })).code, 400);
  assert.equal((await call({ ...request, service: 'unknown' })).code, 400);
  assert.equal((await call({ ...request, ticket: 'x'.repeat(43) })).error, 'locked');
  assert.equal((await change('resumeAi', { service: 'recognition' })).error, 'ai_state_changed');
  assert.equal(data.has(recognition), false);
  assert.deepEqual((await change('pauseAi', { service: 'assistant' })).ai, { assistant: 'paused' });
  assert.deepEqual(data.get(assistant), { ...existing, updatedAt: data.get(assistant).updatedAt, paused: true });
  assert.equal((await change('pauseAi', { service: 'assistant' })).error, 'ai_state_changed');
  assert.deepEqual((await change('resumeAi', { service: 'assistant' })).ai, { assistant: 'running' });
  data.set(recognition, { enabled: false, paused: true });
  assert.equal((await change('resumeAi', { service: 'recognition' })).error, 'ai_state_changed');
  assert.equal(data.get(recognition).enabled, false);
});

test('only a matching UID and console-pinned passkey can activate one owner', async () => {
  const { db, data, call, enroll } = fixture();
  await assert.rejects(configureOwner(db, ownId, 'prepare', 'user'));
  assert.equal((await call({ action: 'register' })).code, 403);
  const fingerprint = await enroll();
  assert.equal(ownerStage(data.get(ownerPath), 'owner', ownId), 'pending');
  assert.equal(ownerStage(data.get(ownerPath), 'user', ownId), null);
  await assert.rejects(configureOwner(db, targetId, 'prepare', 'user'));
  await assert.rejects(configureOwner(db, ownId, 'activate', 'wrong'));
  await assert.rejects(configureOwner(db, ownId, 'activate', fingerprint, Date.now() + 1000000));
  assert.equal((await call({ action: 'unlock' })).code, 403);
  await configureOwner(db, ownId, 'activate', fingerprint);
  assert.equal(ownerStage(data.get(ownerPath), 'owner', ownId), 'active');
  assert.equal((await call({ action: 'register' })).code, 403);
  await retirePublicId(db, 'owner');
  assert(!data.has(ownerPath));
});

test('non-owner, restored, unverified, revoked and untrusted clients never receive a challenge', async () => {
  const { data, call, activate } = fixture();
  await activate();
  const request = { action: 'unlock' };
  for (const claims of [
    { uid: 'user' }, { email_verified: false }, { email_verified: 'true' }, { restoreAuthTime: 1 },
    { firebase: { sign_in_provider: 'custom' } }, { firebase: { sign_in_provider: 'anonymous' } },
    { firebase: { sign_in_provider: 'password', tenant: 'another' } }, { firebase: undefined },
  ]) {
    assert.equal((await call(request, claims)).code, 403);
  }
  for (const headers of [{ Origin: 'https://elsewhere.example' }, { 'X-Firebase-AppCheck': '' }, { 'X-Firebase-AppCheck': 'used' }]) {
    assert.equal((await call(request, {}, headers)).code, 403);
  }
  for (const body of [{ action: 'delete', publicId: targetId }, { ...request, uid: 'owner' },
    { ...request, publicId: [targetId] }, { ...request, admin: true }, { ...request, publicId: '../path' }]) {
    assert.equal((await call(body)).code, 400);
  }
  data.set('account_security/owner', { restrictedUntil: Date.now() + 60_000 });
  assert.equal((await call(request)).code, 403);
  data.set('account_security/owner', { minAuthTime: Math.floor(Date.now() / 1000) + 60 });
  assert.equal((await call(request)).code, 403);
  assert.equal(data.get(ownerPath).pending, undefined);
});

test('a reviewed ID, live challenge and verified signature are mandatory even after console activation', async () => {
  const { data, db, call, finish, authenticator, activate, open, action } = fixture();
  await activate();
  const get = () => call({ action: 'unlock' });
  const { options } = await get();
  assert.equal((await finish(authenticator(options, false))).code, 403);
  assert.equal(data.get(ownerPath).pending, undefined);
  assert.equal((await finish(authenticator(options))).code, 403);
  const second = (await get()).options;
  assert.equal((await finish(testAuthenticator()(second))).code, 403);
  const third = (await get()).options;
  data.get(ownerPath).pending.expiresAt = Date.now() - 1;
  assert.equal((await finish(authenticator(third))).code, 403);
  const ticket = await open();
  assert.equal((await action('grant')).code, 409);
  assert.equal((await action('status')).status.unlimited, false);
  assert.equal((await action('grant', ownId)).code, 409);
  const grant = await call({ action: 'grant', publicId: targetId, ticket });
  await configureOwner(db, ownId, 'disable');
  assert.equal((await finish(authenticator(grant.options))).code, 403);
  assert.equal(data.get(userPath).entitlements, undefined);
});

test('individual changes preserve unrelated state, reject self-lockout and respect the daily cap', async () => {
  const { data, activate, action } = fixture();
  await activate();
  data.set('account_security/user', { minAuthTime: 42 });
  assert.equal((await action('status', ownId)).code, 200);
  assert.equal((await action('restrict', ownId)).code, 403);
  assert.equal((await action('status')).code, 200);
  assert.equal((await action('grant')).status.unlimited, true);
  assert.equal((await action('revoke')).status.unlimited, false);
  assert.ok((await action('bonus')).status.bonusUntil > Date.now());
  assert.equal((await action('removeBonus')).status.bonusUntil, 0);
  assert.ok((await action('restrict')).status.restrictedUntil > Date.now());
  assert.equal((await action('restore')).status.restrictedUntil, 0);
  assert.equal(data.get('account_security/user').minAuthTime, 42);
  assert.equal(data.get('account_security/user').quotaRevision, 4);
  assert.equal(data.get(ownerPath).history.length, 6);
  data.get(ownerPath).attempts = [];
  data.get(ownerPath).history = Array(10).fill({ action: 'grant', at: Date.now() });
  assert.equal((await action('grant')).code, 429);
  assert.equal(data.get(userPath).entitlements.unlimitedRecognition, false);
});

test('diagnostics disclose only the reviewed account’s live report and keep its content out of audit and status', async () => {
  const { data, activate, open, call, action } = fixture();
  await activate();
  const ticket = await open();
  const request = { action: 'diagnostics', publicId: targetId, ticket };
  assert.equal((await call({ ...request, uid: 'user' })).code, 400);
  assert.equal((await call({ ...request, ticket: 'x'.repeat(43) })).error, 'locked');
  assert.equal((await call(request, {}, { 'X-Firebase-AppCheck': 'used' })).error, 'verification');
  assert.equal((await call(request)).error, 'review_required');
  await action('status');
  assert.equal((await call({ ...request, publicId: ownId })).error, 'review_required');
  const empty = { code: 200, publicId: targetId, diagnostics: null };
  assert.deepEqual(await call(request), empty);
  const sharedAt = Date.now();
  const report = {
    entries: [{ at: sharedAt, level: 'warn', message: 'Diagnostic-only warning' }],
    platform: 'ios', version: '1.2.3', sharedAt, expiresAt: sharedAt + 86_400_000,
  };
  data.set('_internalDiagnostics/user', { ...report, expiresAt: new Date(report.expiresAt) });
  assert.doesNotMatch(JSON.stringify(await action('status')), /Diagnostic-only warning/);
  const review = data.get(ownerPath).review;
  assert.deepEqual(await call(request), { ...empty, diagnostics: report });
  assert.deepEqual(data.get(ownerPath).review, review);
  assert.equal(data.get(userPath).accessHistory, undefined);
  const audit = [...data].filter(([key]) => key.startsWith('_internalOwnerAudit/')).map(([, value]) => value);
  assert.ok(audit.some(event => event.action === 'diagnostics' && event.publicId === targetId && event.outcome === 'success'));
  assert.doesNotMatch(JSON.stringify([...audit, data.get(ownerPath)]), /Diagnostic-only warning/);
  const expired = sharedAt - 1;
  data.set('_internalDiagnostics/user', { ...report, sharedAt: expired - 86_400_000, expiresAt: new Date(expired) });
  assert.deepEqual(await call(request), empty);
  data.set('deleted_accounts/user', {});
  assert.equal((await call(request)).error, 'not_found');
  data.get(ownerPath).review.expiresAt = expired;
  assert.equal((await call(request)).error, 'review_required');
});

test('reported photos are reviewed, removed and blocked only through signed owner changes', async () => {
  const { data, bucket, activate, action } = fixture();
  await activate();
  const path = 'avatars/user/00000000-0000-4000-8000-000000000000.jpg';
  const url = 'https://firebasestorage.googleapis.com/v0/b/test/o/x?alt=media&token=old';
  data.set('_internalAvatars/user', { path, url, hidden: true, reporters: ['a', 'b', 'c'], reportCount: 3 });
  assert.equal((await action('removeAvatar')).code, 409);
  const { status } = await action('status');
  assert.deepEqual([status.avatarPhoto, status.avatarHidden, status.avatarReports, status.avatarBlocked], [true, true, 3, false]);
  assert.equal(status.avatarPreview, '');
  assert.equal((await action('unblockAvatar')).code, 403);
  await action('status');
  const restored = await action('dismissAvatarReports');
  assert.equal(restored.status.avatarHidden, false);
  assert.equal(data.get('account_profiles/user').photoURL, url.replace('old', bucket.tokens[path]));
  assert.equal((await action('blockAvatar')).status.avatarBlocked, true);
  assert.deepEqual(bucket.removed, [path]);
  assert.deepEqual(data.get('account_profiles/user'), { photoURL: '', avatarBlocked: true });
  assert.equal((await action('unblockAvatar')).status.avatarBlocked, false);
  assert.deepEqual(data.get('_internalAccounts/user').accessHistory.map(entry => entry.action),
    ['dismissAvatarReports', 'blockAvatar', 'unblockAvatar']);
});

test('manual Premium can be set, extended, made permanent, replaced and revoked independently', async t => {
  const now = 1800000000000;
  t.mock.method(Date, 'now', () => now);
  const { data, activate, action } = fixture();
  await activate();
  const rights = { unlimitedRecognition: true, futurePurchase: 'untouched' };
  data.get(userPath).entitlements = { ...rights };
  const premium = (actionName, days) => action(actionName, targetId, { days });
  assert.equal((await premium('setPremium', 7)).code, 409);
  assert.equal((await action('status')).status.premiumUntil, 0);
  assert.equal((await premium('setPremium', 7)).status.premiumUntil, now + 7 * 86400000);
  assert.equal(data.get(userPath).manualStartedAt, now);
  const welcome = data.get(userPath).orbitWelcome.id;
  assert.ok(welcome);
  assert.equal((await premium('extendPremium', 30)).status.premiumUntil, now + 37 * 86400000);
  assert.equal((await action('lifetime')).status.premiumUntil, 'lifetime');
  assert.equal(data.get(userPath).orbitWelcome.id, welcome);
  assert.equal((await premium('extendPremium', 1)).code, 409);
  assert.equal((await premium('setPremium', 1)).status.premiumUntil, now + 86400000);
  const result = (await action('removePremium')).status;
  assert.equal(result.premiumUntil, 0);
  assert.equal(data.get(userPath).manualStartedAt, null);
  assert.equal(result.unlimited, true);
  assert.deepEqual(result.history.map(item => item.action),
    ['removePremium', 'setPremium', 'lifetime', 'extendPremium', 'setPremium']);
  assert.equal(result.history[3].days, 30);
  assert.deepEqual(data.get(userPath).entitlements, { ...rights, manualPremiumUntil: 0 });
  assert.deepEqual(data.get('account_security/user'), { minAuthTime: 0, accessRevision: 5 });
});

test('gifted Orbit days wait for paid access to end and lifetime access leaves renewal intact', async t => {
  const now = 1800000000000;
  const day = 86400000;
  t.mock.method(Date, 'now', () => now);
  const { data, activate, action } = fixture();
  await activate();
  const subscriptionUntil = now + 20 * day;
  const paid = { subscriptionUntil, subscriptionStore: 'play_store', renewing: true };
  data.get(userPath).entitlements = { ...paid };
  data.get(userPath).subscriptionStartedAt = now - 10 * day;
  const subscription = { source: 'subscription', store: 'play_store', startedAt: now - 10 * day, until: subscriptionUntil };
  const grant = (name, days) => action(name, targetId, { days });
  const { status } = await action('status');
  assert.equal(status.premiumUntil, 0);
  assert.deepEqual(status.terms, [subscription]);
  assert.equal(data.get(ownerPath).review.terms, undefined);
  const gift = (await grant('setPremium', 30)).status;
  assert.equal(gift.premiumUntil, subscriptionUntil + 30 * day);
  assert.deepEqual(gift.terms, [subscription, {
    source: 'manual', store: null, startedAt: subscriptionUntil, until: subscriptionUntil + 30 * day,
  }]);
  assert.equal(data.get(userPath).manualStartedAt, subscriptionUntil);
  assert.deepEqual(data.get(userPath).entitlements, { ...paid, manualPremiumUntil: subscriptionUntil + 30 * day });
  assert.equal((await grant('extendPremium', 7)).status.premiumUntil, subscriptionUntil + 37 * day);
  assert.equal((await grant('setPremium', 5)).status.premiumUntil, subscriptionUntil + 5 * day);
  const lifetime = (await action('lifetime')).status;
  assert.equal(lifetime.premiumUntil, 'lifetime');
  assert.deepEqual(lifetime.terms, [subscription, { source: 'lifetime', store: null, startedAt: now, until: 'lifetime' }]);
  assert.equal(data.get(userPath).manualStartedAt, now);
  assert.deepEqual(data.get(userPath).entitlements, { ...paid, manualPremiumUntil: 'lifetime' });
  const removed = (await action('removePremium')).status;
  assert.equal(removed.premiumUntil, 0);
  assert.deepEqual(removed.terms, [subscription]);
  assert.equal(data.get(userPath).manualStartedAt, null);
  assert.deepEqual(data.get(userPath).entitlements, { ...paid, manualPremiumUntil: 0 });
  assert.equal(data.get(userPath).orbitWelcome, undefined);
});

test('remaining paid time with renewal off does not count toward the Orbit grant limit', async t => {
  const now = 1800000000000;
  const day = 86400000;
  t.mock.method(Date, 'now', () => now);
  const { data, activate, action } = fixture();
  await activate();
  const subscriptionUntil = now + 10 * day;
  const paid = { subscriptionUntil, subscriptionStore: 'paddle', renewing: false };
  data.get(userPath).entitlements = { ...paid };
  await action('status');
  const grant = await action('setPremium', targetId, { days: 36499 });
  assert.equal(grant.status.premiumUntil, subscriptionUntil + 36499 * day);
  const extend = () => action('extendPremium', targetId, { days: 1 });
  assert.equal((await extend()).status.premiumUntil, subscriptionUntil + 36500 * day);
  assert.equal((await extend()).error, 'premium_duration');
  assert.equal(data.get(userPath).manualStartedAt, subscriptionUntil);
  assert.deepEqual(data.get(userPath).entitlements, { ...paid, manualPremiumUntil: subscriptionUntil + 36500 * day });
});

test('durations are validated and bound to the signed operation, and concurrent or expired grants require review', async t => {
  let now = 1800000000000;
  t.mock.method(Date, 'now', () => now);
  const { data, activate, open, call, authenticator, finish, action } = fixture();
  await activate();
  const grant = { action: 'setPremium', publicId: targetId, ticket: await open() };
  for (const days of [undefined, null, 0, -1, 0.5, 36501, 'lifetime', '30', true]) {
    assert.equal((await call({ ...grant, days })).code, 400);
  }
  assert.equal((await call({ ...grant, action: 'lifetime', days: 7 })).code, 400);
  assert.equal((await call({ ...grant, days: 2 }, { uid: 'user' })).code, 403);
  await action('status');
  const credential = authenticator((await call({ ...grant, days: 2 })).options);
  assert.equal((await call({ action: 'finish', days: 30, credential, ticket: grant.ticket })).code, 400);
  assert.equal((await finish(credential)).status.premiumUntil, now + 2 * 86400000);
  const remove = authenticator((await call({ action: 'removePremium', publicId: targetId, ticket: grant.ticket })).options);
  data.get(userPath).entitlements.manualPremiumUntil = now + 500;
  assert.equal((await finish(remove)).error, 'review_required');
  await action('status');
  now += 500;
  assert.equal((await action('extendPremium', targetId, { days: 7 })).error, 'review_required');
  assert.equal((await action('status')).status.premiumUntil, 0);
});

test('a custom daily bonus is bounded, recorded and cannot stack', async () => {
  const { action, activate, data } = fixture();
  await activate();
  await action('status');
  for (const count of [0, -1, 11, '3', 1.1]) assert.equal((await action('bonus', targetId, { count })).code, 400);
  const { status } = await action('bonus', targetId, { count: 8 });
  assert.equal(status.bonusCount, 8);
  assert.equal(status.history[0].count, 8);
  assert.equal(status.history[0].service, 'recognition');
  assert.equal((await action('bonus')).code, 403);
  assert.equal(data.get(userPath).entitlements.recognitionBonusCount, 8);
  assert.equal((await action('removeBonus')).status.bonusCount, 0);
});

test('assistant changes require their own signature and keep recognition grants independent', async t => {
  const now = 1800000000000;
  t.mock.method(Date, 'now', () => now);
  const { action, activate, data, call, open, authenticator, finish } = fixture();
  await activate();
  const ticket = await open();
  const service = 'assistant';
  const security = 'account_security/user';
  data.set(security, { minAuthTime: 42, accessRevision: 8, quotaRevision: 2 });
  data.get(userPath).entitlements = { unlimitedRecognition: true, manualPremiumUntil: 'lifetime' };
  const start = (await action('status')).status;
  assert.equal(start.unlimited, true);
  assert.equal(start.assistantUnlimited, false);
  assert.equal(start.assistantBonusUntil, 0);
  assert.equal((await action('bonus', targetId, { service, count: 11 })).code, 400);
  assert.equal((await action('grant', targetId, { service: 'other' })).code, 400);
  assert.equal((await action('lifetime', targetId, { service })).code, 400);
  const { options } = await call({ action: 'bonus', ticket, publicId: targetId, service, count: 4 });
  const credential = authenticator(options);
  assert.equal((await call({ action: 'finish', ticket, service, credential })).code, 400);
  assert.equal(data.get(userPath).entitlements.assistantBonusCount, undefined);
  const { status } = await finish(credential);
  assert.equal(status.assistantBonusCount, 4);
  assert.equal(status.assistantBonusUntil, now + 86400000);
  assert.equal(status.bonusCount, 0);
  assert.deepEqual(status.history[0], { at: now, action: 'bonus', count: 4, service });
  assert.equal(auditEntries(data).at(-1).service, service);
  assert.equal(auditEntries(data).at(-1).after.assistantBonusCount, 4);
  assert.equal(data.get(userPath).entitlements.assistantBonusCount, 4);
  assert.equal((await action('bonus', targetId, { service, count: 2 })).code, 403);
  assert.equal((await action('removeBonus', targetId, { service })).status.assistantBonusUntil, 0);
  assert.equal((await action('grant', targetId, { service })).status.assistantUnlimited, true);
  assert.equal(data.get(userPath).entitlements.unlimitedAssistant, true);
  assert.equal((await action('bonus', targetId, { service, count: 4 })).code, 403);
  const revoked = (await action('revoke', targetId, { service })).status;
  assert.equal(revoked.assistantUnlimited, false);
  assert.equal(revoked.unlimited, true);
  assert.equal(revoked.premiumUntil, 'lifetime');
  assert.deepEqual(data.get(security), { minAuthTime: 42, accessRevision: 8, quotaRevision: 6 });
  assert.deepEqual(data.get(userPath).entitlements, {
    unlimitedRecognition: true, manualPremiumUntil: 'lifetime', unlimitedAssistant: false,
    assistantBonusUntil: 0, assistantBonusCount: 0,
  });
});

test('an expired assistant bonus invalidates a pending change before it can be applied', async t => {
  let now = 1800000000000;
  t.mock.method(Date, 'now', () => now);
  const { action, activate, data, call, open, authenticator, finish } = fixture();
  await activate();
  const ticket = await open();
  data.get(userPath).entitlements = { assistantBonusCount: 3, assistantBonusUntil: now + 1000 };
  assert.equal((await action('status')).status.assistantBonusCount, 3);
  const { options } = await call({ action: 'removeBonus', publicId: targetId, ticket, service: 'assistant' });
  now += 1000;
  assert.equal((await finish(authenticator(options))).error, 'review_required');
  assert.equal((await action('status')).status.assistantBonusCount, 0);
  assert.equal(data.has('account_security/user'), false);
});

test('only the originally registered key can replace a lost fingerprint, and console activation remains mandatory', async () => {
  const { db, data, call, finish, enroll, authenticator, action } = fixture();
  const original = await enroll();
  const { options } = await call({ action: 'confirmKey' });
  assert.equal((await finish(testAuthenticator()(options))).code, 403);
  assert.equal(data.get(ownerPath).fingerprint, original);
  const proof = authenticator((await call({ action: 'confirmKey' })).options);
  assert.deepEqual(await finish(proof), { code: 200, registered: true });
  assert.equal((await finish(proof)).code, 403);
  assert.equal((await call({ action: 'unlock' })).code, 403);
  await assert.rejects(configureOwner(db, ownId, 'activate', original));
  await configureOwner(db, ownId, 'activate', sha(proof.response.signature).toString('hex').slice(0, 32));
  assert.equal((await call({ action: 'confirmKey' })).code, 403);
  assert.equal((await action('status')).code, 200);
});

test('a ticket permits lookups on the same client, while changes still require fresh signatures', async () => {
  const { activate, data, call, finish, authenticator } = fixture();
  await activate();
  const open = async () => finish(authenticator((await call({ action: 'unlock' })).options));
  const { ticket } = await open();
  assert.equal(ticket.length, 43);
  assert(!JSON.stringify(data.get(ownerPath)).includes(ticket));
  const lookup = { action: 'status', publicId: targetId, ticket };
  assert.equal((await call(lookup)).status.publicId, targetId);
  assert.equal((await call({ action: 'status', publicId: targetId })).code, 400);
  assert.equal((await call({ action: 'lifetime', publicId: targetId })).code, 400);
  const change = await call({ ...lookup, action: 'lifetime' });
  assert.ok(change.options);
  assert.equal(data.get(userPath).entitlements, undefined);
  assert.equal((await call(lookup, { auth_time: 1 })).error, 'recent_sign_in');
  assert.equal((await call(lookup, {}, { Authorization: 'Bearer other-token' })).error, 'locked');
  assert.equal((await call(lookup, {}, { Origin: undefined, 'X-Firebase-AppCheck': 'ios' })).error, 'locked');
  await open();
  assert.equal((await call(lookup)).error, 'locked');
  assert.equal((await call({ action: 'finish', ticket, credential: authenticator(change.options) })).code, 403);
  const last = await open();
  data.get(ownerPath).lookup.expiresAt = Date.now();
  assert.equal((await call({ ...lookup, ticket: last.ticket })).error, 'locked');
});

test('the same verified token and ticket must authorize the reviewed change all the way through commit', async () => {
  const { activate, data, call, action, open, authenticator } = fixture();
  await activate();
  const ticket = await open();
  await action('status');
  const grant = { action: 'grant', publicId: targetId, ticket };
  const other = { Authorization: 'Bearer second-token' };
  assert.equal((await call(grant, {}, other)).error, 'locked');
  const { options } = await call(grant);
  const saved = JSON.stringify(data.get(ownerPath));
  assert.ok(!saved.includes(ticket));
  assert.ok(!saved.includes('owner-token'));
  const credential = authenticator(options);
  const finish = { action: 'finish', credential, ticket };
  assert.equal((await call(finish, {}, other)).error, 'verification');
  assert.equal((await call({ action: 'finish', credential })).error, 'locked');
  assert.equal((await call({ ...finish, ticket: encode(randomBytes(32)) })).error, 'locked');
  assert.equal(data.get(userPath).entitlements, undefined);
  assert.equal((await call(finish)).status.unlimited, true);
  assert.equal((await call(finish)).code, 403);
  assert.equal(data.get(userPath).accessHistory.length, 1);
});

test('locking invalidates pending writes and lookups, and a late lock cannot close a newer session', async () => {
  const { activate, data, call, action, open, authenticator } = fixture();
  await activate();
  const ticket = await open();
  await action('status');
  const { options } = await call({ action: 'grant', publicId: targetId, ticket });
  const lock = { action: 'lock', ticket };
  assert.equal((await call(lock)).locked, true);
  for (const key of ['lookup', 'pending', 'review']) assert.equal(data.get(ownerPath)[key], undefined);
  assert.equal((await call({ action: 'finish', credential: authenticator(options), ticket })).code, 403);
  assert.equal((await action('status')).error, 'locked');
  await open();
  assert.equal((await call(lock)).error, 'locked');
  assert.equal((await action('status')).status.unlimited, false);
});

test('failed write verification closes the panel and cannot be retried with the same signed challenge', async () => {
  const { activate, data, call, action, open, authenticator } = fixture();
  await activate();
  const ticket = await open();
  await action('status');
  const { options } = await call({ action: 'grant', publicId: targetId, ticket });
  const finish = credential => call({ action: 'finish', credential, ticket });
  assert.equal((await finish(authenticator(options, false))).error, 'verification');
  assert.equal((await finish(authenticator(options))).code, 403);
  assert.equal((await action('status')).error, 'locked');
  assert.equal(data.get(userPath).entitlements, undefined);
  assert.equal(data.get(ownerPath).review, undefined);
});

test('viewing sections has a separate rolling limit and cannot spend the allowance for signed changes', async t => {
  let now = 1800000000000;
  t.mock.method(Date, 'now', () => now);
  const { activate, open, action, call } = fixture();
  await activate();
  const ticket = await open();
  for (let i = 0; i < 30; i++) {
    const section = i % 2 ? 'systemSettings' : 'audit';
    assert.equal((await call({ action: section, ticket })).code, 200);
  }
  assert.equal((await call({ action: 'members', ticket })).code, 429);
  assert.equal((await action('status')).code, 200);
  assert.equal((await action('grant')).status.unlimited, true);
  now += 60000;
  assert.equal((await call({ action: 'audit', ticket })).code, 200);
});

test('failed passkey attempts share the rolling challenge limit', async t => {
  let now = 1800000000000;
  t.mock.method(Date, 'now', () => now);
  const { activate, call, finish, authenticator } = fixture();
  await activate();
  for (let i = 0; i < 10; i++) {
    const { options } = await call({ action: 'unlock' });
    assert.equal((await finish(authenticator(options, false))).error, 'verification');
  }
  assert.equal((await call({ action: 'unlock' })).code, 429);
  now += 60_000;
  assert.ok((await call({ action: 'unlock' })).options);
});

test('sign-in expiry bounds the ticket, review and signature even if the panel opened late', async t => {
  let now = 1800000000000;
  t.mock.method(Date, 'now', () => now);
  const { activate, data, call, open, action, authenticator } = fixture();
  await activate();
  const deadline = now + 300000;
  assert.equal((await call({ action: 'unlock' }, { auth_time: now / 1000 + 1 })).code, 401);
  now = deadline - 1000;
  const ticket = await open();
  assert.equal(data.get(ownerPath).lookup.expiresAt, deadline);
  assert.equal((await action('status')).status.reviewUntil, deadline);
  const grant = await call({ action: 'grant', publicId: targetId, ticket });
  assert.equal(data.get(ownerPath).pending.expiresAt, deadline);
  now = deadline;
  assert.equal((await call({ action: 'finish', ticket, credential: authenticator(grant.options) })).code, 401);
  assert.equal((await action('status')).code, 401);
  assert.equal((await call({ action: 'unlock' })).code, 401);
  assert.equal(data.get(userPath).entitlements, undefined);
});

test('unexpected frame origins, a mismatched user handle and invalid signatures consume their challenge', async () => {
  const { activate, data, call, finish, authenticator } = fixture();
  await activate();
  const handle = data.get(ownerPath).key.userHandle;
  assert.ok(handle);
  const get = async () => (await call({ action: 'unlock' })).options;
  for (const client of [{ crossOrigin: true }, { topOrigin: origin }, { topOrigin: '' }]) {
    const options = await get();
    assert.equal((await finish(authenticator(options, true, origin, client))).error, 'verification');
    assert.equal((await finish(authenticator(options))).code, 403);
  }
  for (const change of [{ userHandle: 'other' }, { signature: encode(randomBytes(64)) }]) {
    const options = await get();
    const credential = authenticator(options);
    Object.assign(credential.response, change);
    assert.equal((await finish(credential)).error, 'verification');
    assert.equal(data.get(ownerPath).pending, undefined);
    assert.equal((await finish(authenticator(options))).code, 403);
  }
  const valid = authenticator(await get());
  valid.response.userHandle = handle;
  assert.ok((await finish(valid)).ticket);
});

test('native passkeys bind the project app, signing origin and challenge to the same client', async () => {
  const { activate, call, authenticator } = fixture();
  await activate();
  const android = 'android:apk-key-hash:' + Buffer.alloc(32, 10).toString('base64url');
  const native = (appId, body) => call(body, {}, { Origin: undefined, 'X-Firebase-AppCheck': appId });
  const unlock = { action: 'unlock' };
  for (const app of ['fresh', 'unregistered']) assert.equal((await native(app, unlock)).code, 403);
  assert.equal((await call(unlock, {}, { 'X-Firebase-AppCheck': 'ios' })).code, 403);
  for (const [app, client] of [['ios', origin], ['android', android]]) {
    const challenge = async value => {
      const { options } = await native(app, unlock);
      return { action: 'finish', credential: authenticator(options, true, value) };
    };
    const invalid = await challenge(app === 'ios' ? android : origin);
    assert.equal((await call(invalid)).code, 403);
    assert.equal((await native(app, invalid)).code, 403);
    assert.equal((await native(app, await challenge(android + 'x'))).code, 403);
    const { ticket } = await native(app, await challenge(client));
    assert.ok(ticket);
    assert.equal((await native(app, { action: 'status', ticket, publicId: targetId })).status.publicId, targetId);
    const change = await native(app, { action: 'setPremium', publicId: targetId, ticket, days: 40 });
    const result = await native(app, { action: 'finish', ticket, credential: authenticator(change.options, true, client) });
    assert.ok(result.status.premiumUntil > Date.now());
  }
});

test('Orbit members require an unlocked owner session and a valid public cursor', async () => {
  const { call, activate, open } = fixture();
  await activate();
  assert.equal((await call({ action: 'members' })).code, 400);
  const request = { action: 'members', ticket: await open() };
  assert.equal((await call(request, { uid: 'user' })).code, 403);
  assert.equal((await call({ ...request, cursor: { source: 'other', publicId: targetId } })).code, 400);
  assert.equal((await call({ ...request, cursor: { source: 'manual', publicId: 'private-uid' } })).code, 400);
  assert.equal((await call(request, {}, { Authorization: 'Bearer other-session' })).error, 'locked');
  await call({ ...request, action: 'lock' });
  assert.equal((await call(request)).error, 'locked');
});

test('Orbit member previews use only published account photos and keep paths and tokens private', async () => {
  const { db, data, bucket, call, activate, open } = fixture();
  await activate();
  const ticket = await open();
  const until = Date.now() + 60_000;
  const accounts = new Map([
    ['customer', targetId], ['hidden', 'CCCC-4444'], ['missing', 'DDDD-5555'], ['mismatch', 'EEEE-6666'],
  ]);
  const docs = Array.from(accounts, ([id, publicId]) => ({
    id, data: () => ({ publicId, entitlements: { trialUntil: until }, billingId: 'private' }),
  }));
  db.collection = name => {
    assert.equal(name, '_internalAccounts');
    const where = field => {
      const rows = field === 'entitlements.trialUntil' ? docs : [];
      const query = {
        where: () => query, orderBy: () => query, limit: () => query,
        get: async () => ({ docs: rows, size: rows.length, empty: !rows.length }),
      };
      return query;
    };
    return { where };
  };
  bucket.name = 'planit.test';
  const image = await sharp({ create: { width: 512, height: 512, channels: 3, background: 'blue' } }).jpeg().toBuffer();
  const reads = [];
  bucket.file = path => ({ download: async () => {
    reads.push(path);
    if (path.startsWith('avatars/missing/')) throw new Error('offline');
    return [image];
  } });
  const path = uid => 'avatars/' + uid + '/00000000-0000-4000-8000-000000000000.jpg';
  const url = uid => 'https://firebasestorage.googleapis.com/v0/b/planit.test/o/'
    + encodeURIComponent(path(uid)) + '?alt=media&token=secret';
  const photos = { customer: url('customer'), hidden: '', missing: url('missing'), mismatch: url('customer') };
  db.getAll = async (...refs) => {
    if (refs[0].startsWith('deleted_accounts/')) return refs.map(() => ({ exists: false }));
    assert.deepEqual(refs.pop(), { fieldMask: ['photoURL'] });
    assert.deepEqual(refs, [...accounts.keys()].map(id => 'account_profiles/' + id));
    return Object.entries(photos).map(([id, photoURL]) => ({ id, data: () => ({ photoURL }) }));
  };
  const { members } = await call({ action: 'members', ticket });
  assert.deepEqual(members.items.map(item => item.publicId), [...accounts.values()]);
  assert.deepEqual(reads, [path('customer'), path('missing')]);
  const [first, ...others] = members.items;
  assert.deepEqual(first.terms, [{ source: 'trial', store: null, startedAt: null, until }]);
  assert.match(first.avatarPreview, /^data:image\/jpeg;base64,/);
  const { width, height } = await sharp(Buffer.from(first.avatarPreview.split(',')[1], 'base64')).metadata();
  assert.deepEqual([width, height], [160, 160]);
  assert.ok(others.every(item => item.avatarPreview === undefined));
  assert.doesNotMatch(JSON.stringify(members), /customer|hidden|missing|mismatch|avatars\/|token=|private/);
  assert.doesNotMatch(JSON.stringify([...data.values()]), /data:image|token=secret/);
});

test('assistant limits require an unlocked owner and signed challenge bound to the exact settings', async () => {
  const { data, call, activate, open, finish, authenticator } = fixture();
  const settings = '_internalTaskAssistant/settings';
  data.set(settings, { enabled: false });
  await activate();
  assert.equal((await call({ action: 'metrics' })).code, 400);
  const ticket = await open();
  const body = { action: 'setLimits', free: 2, premium: 24, dailyLimitMicros: 250000, ticket };
  assert.equal((await call({ ...body, free: 0 })).code, 400);
  assert.equal((await call({ ...body, premium: 101 })).code, 400);
  assert.equal((await call({ ...body, dailyLimitMicros: -1 })).code, 400);
  const challenge = await call(body);
  assert.deepEqual(data.get(settings), { enabled: false });
  const credential = authenticator(challenge.options);
  assert.equal((await call({ action: 'finish', credential, ticket, free: 10 })).code, 400);
  assert.equal((await finish(credential)).updated, true);
  assert.deepEqual(data.get(settings).limits, { free: 2, premium: 24 });
  assert.equal(data.get(settings).enabled, false);
  assert.equal(data.get(settings).dailyLimitMicros, 250000);
  assert.equal((await finish(credential)).code, 403);
});

test('account quota reset is Dev-only and leaves project budget and other users untouched', async t => {
  const { assistantAccountKey } = await import('../src/premiumMetrics.js');
  const saved = process.env.GCLOUD_PROJECT;
  t.after(() => {
    if (saved === undefined) delete process.env.GCLOUD_PROJECT;
    else process.env.GCLOUD_PROJECT = saved;
  });
  for (const project of ['planit-hub', 'planitflow-dev']) {
    process.env.GCLOUD_PROJECT = project;
    const { data, activate, action } = fixture();
    await activate();
    const key = '_internalTaskAssistant/' + assistantAccountKey('user', 'test');
    const budget = '_internalTaskAssistant/budget';
    data.set(key, { premium: { used: 25 } });
    data.set(budget, { used: 90 });
    await action('status');
    assert.equal((await action('resetAssistant')).code, project === 'planitflow-dev' ? 200 : 403);
    assert.equal(data.has(key), project !== 'planitflow-dev');
    assert.equal(data.get('account_security/user')?.quotaRevision, project === 'planitflow-dev' ? 1 : undefined);
    assert.deepEqual(data.get(budget), { used: 90 });
  }
});

const auditEntries = data => [...data].filter(([path]) => path.startsWith('_internalOwnerAudit/')).map(([, entry]) => entry);

test('owner audit links challenges to changes, uses verified identity and excludes secrets and injected fields', async () => {
  const { activate, open, call, data, authenticator } = fixture();
  await activate();
  const ticket = await open();
  const client = {
    deviceId: 'installation-00001', os: 'iOS', osVersion: '26', osBuild: '23A', version: '0.3.2',
    model: 'iPhone\n15', build: '9', uid: 'fake', platform: 'android', ip: 'fake', token: 'secret',
  };
  const headers = {
    'x-forwarded-for': '192.0.2.2, 203.0.113.7', 'X-PlanIt-Client': encodeURIComponent(JSON.stringify(client)),
    'User-Agent': 'test-agent',
  };
  assert.equal((await call({ action: 'status', publicId: targetId, ticket }, {}, headers)).code, 200);
  const { options } = await call({ action: 'setPremium', days: 7, publicId: targetId, ticket });
  const credential = authenticator(options);
  const result = await call({ action: 'finish', ticket, credential }, {}, headers);
  assert.equal(result.code, 200);
  const entries = auditEntries(data);
  const entry = entries.at(-1);
  assert.equal(entry.action, 'setPremium');
  assert.equal(entry.outcome, 'success');
  assert.equal(entry.days, 7);
  assert.equal(entry.before.premiumUntil, 0);
  assert.equal(entry.after.premiumUntil, result.status.premiumUntil);
  assert.equal(entry.publicId, targetId);
  assert.equal(entry.ownerId, ownId);
  assert.equal(entry.uid, 'owner');
  assert.equal(entry.ip, '203.0.113.7');
  assert.equal(entry.platform, 'web');
  assert.equal(entry.client.model, 'iPhone15');
  assert.equal(entry.client.osBuild, '23A');
  assert.equal(entry.client.build, '9');
  assert.equal(entry.client.deviceId, client.deviceId);
  assert.equal(entry.startedBy, entries.at(-2).requestId);
  assert.equal(entries.at(-2).outcome, 'challenge');
  assert.equal(entry.sessionId, entries.at(-3).sessionId);
  assert.equal(entries.at(-3).action, 'status');
  for (const secret of [ticket, 'owner-token', credential.id, credential.response.signature, options.challenge,
    'secret', 'fake', data.get(ownerPath).lookup.binding, data.get(ownerPath).key.publicKey]) {
    assert.ok(!JSON.stringify(entries).includes(secret));
  }
});

test('reading the audit is itself audited, requires the current owner ticket and cannot modify events', async () => {
  const { activate, open, call, data, db } = fixture();
  await activate();
  const ticket = await open();
  const read = { action: 'audit', ticket };
  assert.equal((await call({ action: 'audit' })).code, 400);
  assert.equal((await call(read, { uid: 'user' })).code, 403);
  assert.equal((await call({ ...read, cursor: '../owner' })).code, 400);
  assert.equal((await call({ ...read, action: 'deleteAudit' })).code, 400);
  const records = auditEntries(data);
  const { audit } = await call(read);
  assert.ok(audit.items.some(item => item.uid === 'user' && item.outcome === 'denied'));
  assert.equal(auditEntries(data).at(-1).action, 'audit');
  assert.equal(auditEntries(data).at(-1).outcome, 'success');
  await assert.rejects(configureOwner(db, targetId, 'prepare', 'user'));
  assert.equal((await call({ action: 'lock', ticket })).code, 200);
  assert.equal((await call(read)).error, 'locked');
  await configureOwner(db, ownId, 'disable');
  await configureOwner(db, targetId, 'prepare', 'user');
  assert.equal((await call(read)).code, 403);
  assert.equal((await call(read, { uid: 'user' })).code, 403);
  await retirePublicId(db, 'user');
  assert.equal(auditEntries(data).at(-1).action, 'retire');
  assert.deepEqual(auditEntries(data).slice(0, records.length), records);
});

test('an audit write failure rolls back a signed entitlement change', async t => {
  const { activate, open, call, data, db, action, authenticator } = fixture();
  await activate();
  const ticket = await open();
  await action('status');
  const { options } = await call({ action: 'grant', ticket, publicId: targetId });
  const transaction = db.runTransaction;
  t.mock.method(db, 'runTransaction', callback => transaction(tx => callback({
    ...tx, create: (key, record) => {
      if (key.startsWith('_internalOwnerAudit/') && record.outcome === 'success') throw new Error('offline');
      tx.create(key, record);
    },
  })));
  const result = await call({ action: 'finish', ticket, credential: authenticator(options) });
  assert.equal(result.code, 503);
  assert.equal(data.get(userPath).entitlements, undefined);
  assert.equal(data.get(userPath).accessHistory, undefined);
  assert.equal(auditEntries(data).at(-1).outcome, 'failure');
});

test('failed passkey responses retain intent and native platform without trusting client metadata', async () => {
  const { activate, call, data, authenticator } = fixture();
  await activate();
  const headers = { Origin: undefined, 'X-Firebase-AppCheck': 'ios', 'X-PlanIt-Client': '%invalid' };
  const { options } = await call({ action: 'unlock' }, {}, headers);
  const result = await call({ action: 'finish', credential: authenticator(options, false) }, {}, headers);
  assert.equal(result.code, 403);
  const event = auditEntries(data).at(-1);
  assert.equal(event.action, 'unlock');
  assert.equal(event.reason, 'verification');
  assert.equal(event.platform, 'ios');
  assert.deepEqual(event.client, {});
  assert.equal(event.outcome, 'denied');
});

test('a second unlock replaces the session, and a list in flight cannot outlive that binding', async () => {
  const { activate, db, data, open, call } = fixture();
  await activate();
  const first = await open();
  const second = await open();
  assert.equal((await call({ action: 'audit', ticket: first })).error, 'locked');
  const request = { action: 'avatarReports', ticket: second };
  let invalidate = false;
  db.collection = name => {
    assert.equal(name, '_internalAvatars');
    const query = {
      where: () => query, orderBy: () => query, limit: () => query,
      get: async () => {
        if (invalidate) await configureOwner(db, ownId, 'disable');
        return { docs: [] };
      },
    };
    return query;
  };
  assert.deepEqual((await call(request)).avatarReports, []);
  assert.deepEqual(auditEntries(data).slice(-2).map(entry => entry.outcome), ['authorized', 'success']);
  invalidate = true;
  const result = await call(request);
  assert.equal(result.code, 403);
  assert.equal(result.avatarReports, undefined);
  assert.equal(auditEntries(data).at(-1).outcome, 'postFailure');
});
