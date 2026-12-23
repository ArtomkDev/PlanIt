import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import {
  applyAvatarEffect, avatarOwner, changeAvatarByOwner, handleAccountAvatar, readAvatarState,
} from '../src/accountAvatars.js';

const image = async (width = 900, height = 600) =>
  (await sharp({ create: { width, height, channels: 3, background: '#3366cc' } }).jpeg().toBuffer()).toString('base64');

function fixture({ flagged = false } = {}) {
  const data = new Map();
  const files = new Map();
  const moderated = [];
  const snapshot = path => ({ exists: data.has(path), data: () => structuredClone(data.get(path)) });
  const doc = path => ({
    path,
    get: async () => snapshot(path),
    delete: async () => { data.delete(path); },
  });
  const db = {
    doc,
    runTransaction: async callback => {
      const writes = [];
      const result = await callback({
        get: async ref => snapshot(ref.path),
        getAll: async (...refs) => refs.map(ref => snapshot(ref.path)),
        set: (ref, record) => writes.push([ref.path, structuredClone(record)]),
      });
      for (const [path, record] of writes) data.set(path, record);
      return result;
    },
  };
  const bucket = {
    name: 'planit.test',
    file: path => ({
      save: async (buffer, options) => files.set(path, { buffer, token: options.metadata.metadata.firebaseStorageDownloadTokens }),
      delete: async () => { files.delete(path); },
      setMetadata: async ({ metadata }) => { files.get(path).token = metadata.firebaseStorageDownloadTokens; },
    }),
  };
  const fetchImpl = async (url, options) => {
    if (url.includes('googleusercontent.com')) {
      const body = Buffer.from(await image(96, 96), 'base64');
      return { ok: true, url, body: [body] };
    }
    const { input } = JSON.parse(options.body);
    moderated.push(input[0].image_url.url);
    return { ok: true, json: async () => ({ results: [{ flagged }] }) };
  };
  const call = async (body, uid = 'author', claims = {}) => {
    const response = { status(code) { this.code = code; return this; }, json(value) { return { code: this.code ?? 200, ...value }; } };
    return handleAccountAvatar({ body }, response, {
      db, bucket, apiKey: 'key', fetchImpl,
      verifyAccount: async () => ({ identity: { uid, email_verified: true, ...claims }, security: {} }),
      getUser: async () => ({ providerData: [{ providerId: 'google.com', photoURL: 'https://lh3.googleusercontent.com/a/photo=s96-c' }] }),
    });
  };
  return { data, files, moderated, call, db, bucket };
}

test('a photo is re-encoded and moderated before it becomes the published profile photo', async () => {
  const { data, files, moderated, call } = fixture();
  const result = await call({ action: 'upload', image: await image() });
  assert.equal(result.code, 200);
  assert.equal(moderated.length, 1);
  assert.match(moderated[0], /^data:image\/jpeg;base64,/);
  const state = data.get('_internalAvatars/author');
  const [path, file] = [...files][0];
  assert.equal(state.path, path);
  assert.equal(data.get('account_profiles/author').photoURL, result.photoURL);
  assert.ok(result.photoURL.endsWith('token=' + file.token));
  assert.deepEqual(avatarOwner(result.photoURL, 'planit.test'), { uid: 'author', path });
  assert.deepEqual(await sharp(file.buffer).metadata().then(({ width, height, exif }) => ({ width, height, exif })),
    { width: 512, height: 512, exif: undefined });

  const next = await call({ action: 'upload', image: await image() });
  assert.notEqual(next.photoURL, result.photoURL);
  assert.equal(files.size, 1, 'the replaced photo is deleted');
  assert.equal((await call({ action: 'remove' })).photoURL, '');
  assert.equal(files.size, 0);
  assert.equal(data.get('account_profiles/author').photoURL, '');
});

test('flagged, invalid, unverified and over-limit photos are never published', async () => {
  const flagged = fixture({ flagged: true });
  assert.deepEqual(await flagged.call({ action: 'upload', image: await image() }), { code: 422, error: 'rejected' });
  assert.equal(flagged.files.size, 0);
  assert.equal(flagged.data.get('account_profiles/author'), undefined);

  const { call, files } = fixture();
  assert.equal((await call({ action: 'upload', image: Buffer.from('not an image').toString('base64') })).error, 'invalid_image');
  assert.equal((await call({ action: 'upload', image: await image() }, 'author', { email_verified: false })).code, 403);
  assert.equal((await call({ action: 'upload', image: 'x'.repeat(800_000) })).code, 400);
  assert.equal((await call({ action: 'upload', image: await image(), photoURL: 'https://evil.example/a.jpg' })).code, 400);
  for (let index = 1; index < 10; index++) assert.equal((await call({ action: 'upload', image: await image() })).code, 200);
  assert.deepEqual(await call({ action: 'upload', image: await image() }), { code: 429, error: 'too_many_requests' });
  assert.equal(files.size, 1);

  const disabled = fixture();
  const response = { status(code) { this.code = code; return this; }, json: value => value };
  await handleAccountAvatar({ body: { action: 'google' } }, response, {
    db: disabled.db, bucket: disabled.bucket, apiKey: '', verifyAccount: async () => ({ identity: { uid: 'author', email_verified: true } }),
  });
  assert.equal(response.code, 503);
});

test('a Google photo is used only on request and passes the same moderation', async () => {
  const { call, moderated, data } = fixture();
  assert.equal(data.get('account_profiles/author'), undefined);
  const result = await call({ action: 'google' });
  assert.equal(result.code, 200);
  assert.equal(moderated.length, 1);
  assert.equal(data.get('_internalAvatars/author').source, 'google');
});

test('a Google preview leaves the profile and upload allowance alone', async () => {
  const { call, data, files, moderated } = fixture({ flagged: true });
  const preview = await call({ action: 'googlePreview' });
  assert.equal(preview.code, 200);
  const { width, height } = await sharp(Buffer.from(preview.image, 'base64')).metadata();
  assert.deepEqual([width, height], [96, 96]);
  assert.equal(data.size, 0);
  assert.equal(files.size, 0);
  assert.equal(moderated.length, 0);
  assert.equal((await call({ action: 'upload', image: preview.image })).error, 'rejected');
  assert.equal(files.size, 0);
  assert.equal((await call({ action: 'googlePreview' }, 'author', { email_verified: false })).code, 403);
  data.set('_internalAvatars/author', { blocked: true });
  assert.equal((await call({ action: 'googlePreview' })).error, 'avatar_blocked');
});

test('distinct reports hide a photo, and the owner can restore or remove it', async () => {
  const { call, data, files, db, bucket } = fixture();
  const { photoURL } = await call({ action: 'upload', image: await image() });
  const [path] = [...files.keys()];
  assert.equal((await call({ action: 'report', photoURL }, 'author')).code, 400);
  assert.equal((await call({ action: 'report', photoURL: 'https://example.com/a.jpg' }, 'reader')).code, 400);
  for (const reader of ['one', 'one', 'two']) assert.equal((await call({ action: 'report', photoURL }, reader)).reported, true);
  assert.equal(data.get('_internalAvatars/author').reportCount, 2);
  assert.equal(data.get('account_profiles/author').photoURL, photoURL);
  await call({ action: 'report', photoURL }, 'three');
  assert.equal(data.get('_internalAvatars/author').hidden, true);
  assert.equal(data.get('account_profiles/author').photoURL, '');
  assert.ok(!photoURL.endsWith(files.get(path).token), 'the published URL stops working');
  assert.equal((await call({ action: 'report', photoURL }, 'four')).reported, true);
  assert.equal(data.get('_internalAvatars/author').reportCount, 3);

  const restored = await db.runTransaction(async tx =>
    changeAvatarByOwner(tx, db, 'author', await readAvatarState(tx, db, 'author'), 'dismissAvatarReports'));
  await applyAvatarEffect(restored.effect, bucket);
  const restoredURL = data.get('account_profiles/author').photoURL;
  assert.ok(restoredURL.endsWith('token=' + files.get(path).token));
  assert.equal(restored.status.avatarReports, 0);

  const blocked = await db.runTransaction(async tx =>
    changeAvatarByOwner(tx, db, 'author', await readAvatarState(tx, db, 'author'), 'blockAvatar'));
  await applyAvatarEffect(blocked.effect, bucket);
  assert.equal(files.size, 0);
  assert.deepEqual(data.get('account_profiles/author'), { photoURL: '', avatarBlocked: true });
  assert.deepEqual(await call({ action: 'upload', image: await image() }), { code: 403, error: 'avatar_blocked' });
  assert.equal(await db.runTransaction(async tx =>
    changeAvatarByOwner(tx, db, 'author', await readAvatarState(tx, db, 'author'), 'blockAvatar')), null);
});
