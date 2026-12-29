const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const { randomUUID } = require('node:crypto');
const { setTestTimeZone } = require('./testTimeZone.cjs');
const { getAttachmentStorageLimit } = require('../functions/src/attachmentLimits.cjs');
const babel = require('@babel/core');
const { IDBFactory, IDBObjectStore } = require('fake-indexeddb');
const JSZip = require('jszip');
const React = require('react');
const { act, create } = require('react-test-renderer');
global.IS_REACT_ACT_ENVIRONMENT = true;

const compiled = new Map();
function load(relative, mocks = {}) {
  const filename = path.resolve(__dirname, '..', relative);
  if (!compiled.has(filename)) compiled.set(filename, babel.transformFileSync(filename, { plugins: ['@babel/plugin-transform-dynamic-import'] }).code);
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = loaded.require.bind(loaded);
  loaded.require = name => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name.endsWith('/ui/AppTextInput')) return 'Input';
    if (name.startsWith('.')) {
      const target = path.resolve(path.dirname(filename), name);
      const resolved = [target, target + '.js', target + '.jsx'].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
      if (resolved && /\.jsx?$/.test(resolved)) return load(path.relative(path.resolve(__dirname, '..'), resolved), mocks);
    }
    return original(name);
  };
  loaded._compile(compiled.get(filename), filename);
  return loaded.exports;
}

const i18n = load('src/utils/i18n.js', {
  '../locales/en.js': load('src/locales/en.js'), '../locales/uk.js': load('src/locales/uk.js'),
});
const scheduleTime = load('src/utils/scheduleTime.js');
const documentBranding = load('src/config/documentBranding.js');
const exportsUtil = load('src/utils/scheduleExport.js', {
  './scheduleTime': scheduleTime, './i18n': i18n, './contactData': load('src/utils/contactData.js'),
  '../config/documentBranding': documentBranding,
  './scheduleDisplay': load('src/utils/scheduleDisplay.js', { './i18n': i18n }),
});
const spreadsheetUtil = load('src/utils/scheduleSpreadsheet.js', {
  './i18n': i18n, './scheduleExport': exportsUtil, '../config/documentBranding': documentBranding,
});

function environment(platform = 'android') {
  const files = new Map();
  const settings = new Map();
  const shared = [];
  const removed = [];
  let failCopy = false;
  const fs = {
    documentDirectory: 'file:///documents/', cacheDirectory: 'file:///cache/',
    EncodingType: { Base64: 'base64', UTF8: 'utf8' },
    makeDirectoryAsync: async () => {},
    getInfoAsync: async uri => ({ exists: files.has(uri) || [...files.keys()].some(key => key.startsWith(uri)), size: files.get(uri)?.length }),
    copyAsync: async ({ from, to }) => {
      if (failCopy || !files.has(from)) throw new Error('copy failed');
      files.set(to, files.get(from));
    },
    moveAsync: async ({ from, to }) => { files.set(to, files.get(from)); files.delete(from); },
    deleteAsync: async uri => {
      removed.push(uri);
      for (const key of files.keys()) if (key.startsWith(uri)) files.delete(key);
    },
    writeAsStringAsync: async (uri, data, options) => files.set(uri, Buffer.from(data, options.encoding)),
    readDirectoryAsync: async uri => [...new Set([...files.keys()].filter(key => key.startsWith(uri)).map(key => key.slice(uri.length).split('/')[0]))],
    getContentUriAsync: async uri => 'content://planit/' + uri.split('/').pop(),
  };
  const mocks = {
    'react-native': { Platform: { OS: platform }, Linking: {}, Image: {}, Share: { share: async value => shared.push(value) } },
    '@react-native-async-storage/async-storage': {
      getItem: async key => settings.get(key) || null,
      setItem: async (key, value) => { await new Promise(resolve => setImmediate(resolve)); settings.set(key, value); },
      removeItem: async key => settings.delete(key),
      getAllKeys: async () => [...settings.keys()],
      multiRemove: async keys => { keys.forEach(key => settings.delete(key)); },
    },
    'expo-document-picker': {}, 'expo-image-picker': {}, 'expo-image-manipulator': {},
    'expo-constants': { sessionId: 'first-launch' },
    'expo-crypto': { randomUUID },
    'expo-file-system/legacy': fs,
    'expo-file-system': { File: class {
      constructor(uri) { this.uri = uri; }
      async bytes() { return Uint8Array.from(files.get(this.uri)); }
      async write(bytes) { files.set(this.uri, Buffer.from(bytes)); }
    } },
    'expo-intent-launcher': { startActivityAsync: async (...args) => shared.push(args) },
    'expo-sharing': { isAvailableAsync: async () => true, shareAsync: async (uri, options) => shared.push({ uri, options, bytes: files.get(uri) }) },
    'expo-print': { printToFileAsync: async options => {
      shared.push(options); files.set('file:///cache/print.pdf', Buffer.from('%PDF-1.7'));
      return { uri: 'file:///cache/print.pdf' };
    } },
    'firebase/storage': new Proxy({}, { get: (_, key) => {
      if (key === '__esModule') return false;
      return () => { throw new Error('Unexpected Firebase call: ' + key); };
    } }),
    '../config/firebase': { auth: { currentUser: null }, storage: {}, storageBucketName: 'test' },
    '../config/attachmentQuota': { getAccountStorageLimit: getAttachmentStorageLimit },
    './accountAccessService': { postAccountRequest: async () => ({ ok: true }) },
    '../utils/idGenerator': { generateId: randomUUID },
    '../utils/i18n': i18n,
    '../utils/scheduleExport': exportsUtil,
    '../utils/scheduleSpreadsheet': spreadsheetUtil,
    '../config/documentBranding': documentBranding,
  };
  mocks['./fileSharingService'] = load('src/services/fileSharingService.js', mocks);
  mocks['./schedulePdfService'] = load(platform === 'web' ? 'src/services/schedulePdfService.web.js' : 'src/services/schedulePdfService.js', mocks);
  return { files, settings, shared, removed, fs, mocks, failCopies: () => { failCopy = true; },
    attachments: () => load('src/services/attachmentService.js', mocks),
    exports: () => load('src/services/scheduleExportService.js', mocks),
  };
}

function nativeDraft(env, id = 'document') {
  const uri = 'file:///picker/' + id + '.pdf';
  env.files.set(uri, Buffer.from('%PDF-1.7 local bytes'));
  return { id, name: id + '.pdf', mimeType: 'application/pdf', size: env.files.get(uri).length, localUri: uri, createdAt: 100 };
}

function webExportEnvironment(t, navigator = {}) {
  const document = global.document;
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(global, 'navigator');
  const downloads = [], blobs = new Map();
  const originalTimeout = global.setTimeout;
  t.mock.method(global, 'setTimeout', (callback, delay, ...args) => (
    delay === 60000 ? 0 : originalTimeout(callback, delay, ...args)
  ));
  t.mock.method(URL, 'createObjectURL', blob => {
    const url = 'blob:export-' + blobs.size;
    blobs.set(url, blob);
    return url;
  });
  Object.defineProperty(global, 'navigator', { configurable: true, value: navigator });
  global.document = {
    body: { appendChild() {} },
    createElement: tag => {
      assert.equal(tag, 'a', 'exports download files without an HTML print frame');
      const node = { tag, style: {}, remove() {} };
      if (tag === 'a') node.click = () => downloads.push({ name: node.download, blob: blobs.get(node.href) });
      return node;
    },
  };
  t.after(() => {
    global.document = document;
    if (navigatorDescriptor) Object.defineProperty(global, 'navigator', navigatorDescriptor);
    else delete global.navigator;
  });
  return { downloads, service: environment('web').exports() };
}

test('resolving many task attachments indexes the library lazily once per revision', () => {
  const service = environment().attachments();
  let reads = 0;
  const file = { id: 'file', name: 'Plan.pdf', size: 123, get createdAt() { reads++; return 1; } };
  const resolve = service.createAttachmentResolver([file]);
  const reference = [{ id: 'ref', fileId: 'file' }];
  assert.deepEqual(resolve(), []);
  assert.deepEqual(resolve([]), []);
  assert.equal(reads, 0);
  assert.equal(resolve(reference)[0].name, 'Plan.pdf');
  const afterFirst = reads;
  assert.ok(afterFirst > 0);
  for (let i = 0; i < 100; i++) assert.equal(resolve(reference)[0].size, 123);
  assert.equal(reads, afterFirst);
  const updated = service.createAttachmentResolver([{ ...file, name: 'New.pdf' }]);
  assert.equal(updated(reference)[0].name, 'New.pdf');
});

test('native guest file survives normalization, a restart, rename, and picker cache removal', async () => {
  const env = environment();
  let service = env.attachments();
  const draft = nativeDraft(env);
  const [saved] = await service.storeAttachmentDrafts([draft]);
  assert.equal(saved.storageMode, 'local');
  assert.equal(saved.storagePath, null);
  env.files.delete(draft.localUri);
  const renamed = service.renameAttachmentDisplayName(saved, 'Навчальний матеріал');
  const library = service.normalizeAttachmentLibrary([renamed]);
  assert.equal(library[0].localUri, undefined);
  service = env.attachments();
  const [reference] = service.resolveAttachmentList([service.createAttachmentReference(library[0])], library);
  const local = await service.ensureLocalAttachment(reference);
  assert.deepEqual(env.files.get(local.localUri), Buffer.from('%PDF-1.7 local bytes'));
  assert.equal(service.getAttachmentLibraryUsage(library), 0);
  await service.openAttachment(reference);
  assert.equal(env.shared[0][0], 'android.intent.action.VIEW');
  assert.equal(env.shared[0][1].type, 'application/pdf');
  assert.equal(env.shared[0][1].flags, 1);
});

test('concurrent native writes keep both manifest entries after files are renamed', async () => {
  const env = environment();
  const service = env.attachments();
  const results = await Promise.all(['one', 'two'].map(id => service.storeAttachmentDrafts([nativeDraft(env, id)])));
  const renamed = results.flat().map(file => service.renameAttachmentDisplayName(file, 'renamed-' + file.id));
  const reloaded = env.attachments();
  for (const file of service.normalizeAttachmentLibrary(renamed)) assert.equal((await reloaded.getAttachmentCacheState(file)).status, 'local');
});

test('a failed cache replacement preserves the original local file and its manifest entry', async () => {
  const env = environment();
  const service = env.attachments();
  const [existing] = await service.storeAttachmentDrafts([nativeDraft(env, 'replace')]);
  const original = Buffer.from(env.files.get(existing.localUri));
  env.failCopies();
  await assert.rejects(
    service.cacheAttachmentFromLocalUri(existing, 'file:///missing.pdf', { required: true }),
    { attachmentCode: 'cache_unavailable' },
  );
  assert.deepEqual(env.files.get(existing.localUri), original);
  assert.equal((await service.getAttachmentCacheState(existing)).uri, existing.localUri);
});

test('renamed local files remain recoverable when the native cache manifest is corrupted', async () => {
  const env = environment();
  const service = env.attachments();
  const [existing] = await service.storeAttachmentDrafts([nativeDraft(env, 'recover')]);
  const [renamed] = service.normalizeAttachmentLibrary([service.renameAttachmentDisplayName(existing, 'renamed.pdf')]);
  env.settings.set('planit_attachment_cache_manifest_v1', '{broken');
  const recovered = await env.attachments().ensureLocalAttachment(renamed);
  assert.equal(recovered.localUri, existing.localUri);
  assert.deepEqual(env.files.get(recovered.localUri), Buffer.from('%PDF-1.7 local bytes'));
  assert.equal(JSON.parse(env.settings.get('planit_attachment_cache_manifest_v1'))[renamed.cacheKey].uri, existing.localUri);
});

test('native attachment cache operations stay inside the file directory with invalid metadata', async () => {
  const env = environment();
  const service = env.attachments();
  const [first, second] = await service.storeAttachmentDrafts([nativeDraft(env, 'first'), nativeDraft(env, 'second')]);

  for (const cacheKey of ['.', '..']) {
    await service.deleteLocalAttachmentCache({ id: 'missing', name: 'document.pdf', cacheKey });
  }
  assert.equal(env.removed.length, 2);
  assert.ok(env.removed.every(uri => {
    const directory = new URL(uri).pathname;
    return /^\/documents\/attachments\/[^/]+\/$/.test(directory);
  }));
  assert.ok(env.files.has(first.localUri));
  assert.ok(env.files.has(second.localUri));

  const manifestKey = 'planit_attachment_cache_manifest_v1';
  const manifest = JSON.parse(env.settings.get(manifestKey));
  manifest[first.cacheKey].uri = second.localUri;
  env.settings.set(manifestKey, JSON.stringify(manifest));
  assert.equal((await service.ensureLocalAttachment(first)).localUri, first.localUri);
  assert.ok(env.files.has(second.localUri));
});

test('deleting a native file by cache key removes its own directory and preserves the fallback directory', async () => {
  for (const platform of ['android', 'ios']) {
    const env = environment(platform);
    const service = env.attachments();
    const [selected, other] = await service.storeAttachmentDrafts([
      nativeDraft(env, 'first'), { ...nativeDraft(env, 'other'), cacheKey: 'attachment' },
    ]);
    await service.deleteLocalAttachmentCache('..');
    await service.deleteLocalAttachmentCache(selected.cacheKey);
    assert.equal((await service.getAttachmentCacheState(selected)).status, 'missing');
    assert.equal((await service.getAttachmentCacheState(other)).uri, other.localUri);
    assert.deepEqual(env.removed, [selected.localUri.slice(0, selected.localUri.lastIndexOf('/') + 1)]);
  }
});

test('legacy HTTPS sources require an offline copy even when stored in localUri or uri', async t => {
  const original = global.indexedDB;
  global.indexedDB = new IDBFactory();
  t.after(() => { global.indexedDB = original; });
  for (const platform of ['android', 'ios', 'web']) {
    const env = environment(platform);
    const service = env.attachments();
    t.after(() => service.releaseAttachmentObjectUrls());
    service.setAttachmentNetworkAvailable(false);
    const source = nativeDraft(env);
    for (const field of ['localUri', 'uri']) {
      const file = { id: field, name: 'document.pdf', size: source.size, [field]: 'https://example.invalid/document.pdf' };
      assert.equal((await service.getAttachmentCacheState(file)).status, 'remote');
      await assert.rejects(service.ensureLocalAttachment(file), { attachmentCode: 'offline_missing' });
      const saved = await service.cacheAttachmentFromLocalUri(file, source.localUri, {
        required: true, sourceBlob: new Blob([env.files.get(source.localUri)]),
      });
      const prepared = await service.ensureLocalAttachment(file);
      assert.equal(prepared.openUri, saved.localUri);
      assert.equal(prepared.cacheState, 'local');
    }
  }
});

for (const platform of ['android', 'web']) {
  test(platform + ': a cache entry for one cloud file is unavailable to a different cloud file', async t => {
    if (platform === 'web') {
      const original = global.indexedDB;
      global.indexedDB = new IDBFactory();
      t.after(() => { global.indexedDB = original; });
    }
    const env = environment(platform);
    const { auth } = env.mocks['../config/firebase'];
    auth.currentUser = { uid: 'account', emailVerified: true };
    const service = env.attachments();
    const draft = platform === 'web'
      ? { id: 'cached', name: 'cached.pdf', size: 3, file: new Blob(['pdf']) }
      : nativeDraft(env, 'cached');
    const file = { ...draft, storagePath: 'users/account/attachments/first/cached.pdf' };
    await service.cacheAttachmentFromLocalUri(file, draft.localUri, { required: true });
    assert.equal((await service.getAttachmentCacheState(file)).status, 'local');

    const differentFile = {
      ...file,
      cacheKey: service.normalizeAttachmentLibrary([file])[0].cacheKey,
      storagePath: 'users/another/attachments/second/cached.pdf',
    };
    assert.deepEqual(await service.getAttachmentCacheState(differentFile), {
      status: 'remote', uri: null, stale: false,
    });
    service.setAttachmentNetworkAvailable(false);
    const urls = platform === 'web' && t.mock.method(URL, 'createObjectURL');
    const read = service.ensureLocalAttachment(file);
    auth.currentUser = { uid: 'another', emailVerified: true };
    service.releaseAttachmentObjectUrls();
    await assert.rejects(read, { attachmentCode: 'auth_required' });
    if (urls) assert.equal(urls.mock.callCount(), 0, 'a late read must not reopen the previous account’s file');
    for (const user of [auth.currentUser, null, { uid: 'account', emailVerified: false }]) {
      auth.currentUser = user;
      assert.equal((await service.getAttachmentCacheState(file, { includeUri: true })).uri, null);
      await assert.rejects(service.ensureLocalAttachment(file), { attachmentCode: 'auth_required' });
    }
    auth.currentUser = { uid: 'account', emailVerified: true };
    assert.ok((await service.ensureLocalAttachment(file)).openUri);
    service.releaseAttachmentObjectUrls();
  });
}

test('native attachment downloads reject insecure URLs and embedded credentials', async () => {
  const service = environment('android').attachments();
  for (const url of ['http://example.org/file.pdf', 'https://user:password@example.org/file.pdf']) {
    for (const source of [{ downloadURL: url }, { localUri: url }]) {
      await assert.rejects(service.ensureLocalAttachment({ name: 'file.pdf', ...source }), { attachmentCode: 'open_failed' });
    }
  }
});

test('a failed manifest read cannot replace the index with an empty manifest', async () => {
  const env = environment();
  const service = env.attachments();
  const [existing] = await service.storeAttachmentDrafts([nativeDraft(env, 'keep')]);
  const manifest = env.settings.get('planit_attachment_cache_manifest_v1');
  env.mocks['@react-native-async-storage/async-storage'].getItem = async () => { throw new Error('Read failed'); };
  await assert.rejects(service.storeAttachmentDrafts([nativeDraft(env, 'new')]), { attachmentCode: 'cache_unavailable' });
  assert.equal(env.settings.get('planit_attachment_cache_manifest_v1'), manifest);
  assert.ok(env.files.has(existing.localUri));
});

test('failed and truncated authorized downloads preserve the usable offline attachment', async () => {
  const env = environment();
  env.mocks['../config/firebase'].auth.currentUser = { uid: 'account', emailVerified: true };
  let readBytes;
  env.mocks['firebase/storage'] = { ref: (_storage, location) => location, getBytes: () => readBytes() };
  const service = env.attachments();
  const { localUri, ...draft } = nativeDraft(env, 'download');
  const cloud = { ...draft, storageMode: 'cloud', storagePath: 'users/account/attachments/download/file.pdf' };
  const local = await service.cacheAttachmentFromLocalUri(cloud, localUri, { required: true });
  const original = Buffer.from(env.files.get(local.localUri));
  for (const read of [async () => { throw new Error('Offline'); }, async () => Uint8Array.of(1, 2).buffer]) {
    readBytes = read;
    const prepared = await service.ensureLocalAttachment(cloud, { forceDownload: true });
    assert.equal(prepared.localUri, local.localUri);
    assert.deepEqual(env.files.get(local.localUri), original);
    assert.equal((await service.getAttachmentCacheState(cloud)).uri, local.localUri);
    assert.equal([...env.files.keys()].filter(uri => uri.startsWith('file:///documents/')).length, 1);
  }
  readBytes = async () => { throw Object.assign(new Error('Unauthorized'), { code: 'storage/unauthorized' }); };
  await assert.rejects(service.ensureLocalAttachment(cloud, { forceDownload: true }), { attachmentCode: 'download_failed' });
});

test('a failed cloud deletion preserves the offline file, and a successful retry clears it', async () => {
  const env = environment();
  const [local] = await env.attachments().storeAttachmentDrafts([nativeDraft(env, 'delete')]);
  let denied = true;
  env.mocks['firebase/storage'] = {
    ref: (_storage, location) => location,
    deleteObject: async () => { if (denied) throw Object.assign(new Error('Offline'), { code: 'storage/retry-limit-exceeded' }); },
  };
  const service = env.attachments();
  const cloud = { ...local, storageMode: 'cloud', storagePath: 'users/account/attachments/file/document.pdf', downloadURL: 'https://example.com/file.pdf' };
  await assert.rejects(service.deleteStoredAttachment(cloud), /Offline/);
  assert.ok(env.files.has(local.localUri));
  denied = false;
  await service.deleteStoredAttachment(cloud);
  assert.equal(env.files.has(local.localUri), false);
});

for (const platform of ['android', 'ios', 'web']) {
  test(platform + ': deleting a file or clearing an account prevents a late download from restoring it', async t => {
    if (platform === 'web') {
      const original = global.indexedDB;
      global.indexedDB = new IDBFactory();
      t.after(() => { global.indexedDB = original; });
    }
    const env = environment(platform);
    env.mocks['../config/firebase'].auth.currentUser = { uid: 'account', emailVerified: true };
    const file = { id: 'file', name: 'file.pdf', size: 3, storagePath: 'users/account/attachments/file/rev/file.pdf' };
    const bytes = Uint8Array.of(1, 2, 3).buffer;
    let download;
    env.mocks['firebase/storage'] = { ref: (_, path) => path, getBytes: () => download() };
    const service = env.attachments();
    t.after(() => service.releaseAttachmentObjectUrls());

    for (const remove of [
      () => service.deleteLocalAttachmentCache(file),
      () => service.clearAllLocalAttachmentCaches({ ownerId: 'account' }),
    ]) {
      const started = Promise.withResolvers();
      const gate = Promise.withResolvers();
      download = () => { started.resolve(); return gate.promise; };
      const pending = service.ensureLocalAttachment(file);
      const shared = service.ensureLocalAttachment(file);
      await started.promise;
      await remove();
      gate.resolve(bytes);
      await Promise.all([pending, shared].map(read => assert.rejects(read, { attachmentCode: 'download_failed' })));
      assert.equal((await service.getAttachmentCacheState(file)).status, 'remote');
      assert.equal(env.files.size, 0);
    }

    download = async () => bytes;
    assert.equal((await service.ensureLocalAttachment(file)).cacheState, 'local');
  });
}

test('a native write finishing after deletion cannot replace a newer download', async () => {
  const env = environment();
  env.mocks['../config/firebase'].auth.currentUser = { uid: 'account', emailVerified: true };
  const started = Promise.withResolvers();
  const gate = Promise.withResolvers();
  let downloads = 0;
  env.mocks['firebase/storage'] = {
    ref: (_, path) => path, getBytes: async () => Uint8Array.of(1, 2, ++downloads).buffer,
  };
  env.mocks['expo-file-system'].File.prototype.write = async function (bytes) {
    if (bytes[2] === 1) { started.resolve(); await gate.promise; }
    env.files.set(this.uri, Buffer.from(bytes));
  };
  const service = env.attachments();
  const file = { id: 'file', name: 'file.pdf', size: 3, storagePath: 'users/account/attachments/file/rev/file.pdf' };
  const first = service.ensureLocalAttachment(file);
  await started.promise;
  await service.deleteLocalAttachmentCache(file);
  const second = service.ensureLocalAttachment(file);
  await new Promise(resolve => setImmediate(resolve));
  gate.resolve();
  await assert.rejects(first, { attachmentCode: 'download_failed' });
  const current = await second;
  assert.equal((await service.getAttachmentCacheState(file)).uri, current.localUri);
  assert.deepEqual([...env.files.values()], [Buffer.from([1, 2, 2])]);
});

test('account cleanup keeps pending downloads from other accounts and explicitly preserved files', async () => {
  const env = environment();
  env.mocks['../config/firebase'].auth.currentUser = { uid: 'account', emailVerified: true };
  const file = { id: 'file', name: 'file.pdf', size: 3, storagePath: 'users/account/attachments/file/rev/file.pdf' };
  const started = Promise.withResolvers();
  const gate = Promise.withResolvers();
  env.mocks['firebase/storage'] = { ref: (_, path) => path, getBytes: () => { started.resolve(); return gate.promise; } };
  const service = env.attachments();
  const pending = service.ensureLocalAttachment(file);
  await started.promise;
  await service.clearAllLocalAttachmentCaches({ ownerId: 'other' });
  await service.clearAllLocalAttachmentCaches({ ownerId: 'account', preserve: [file] });
  gate.resolve(Uint8Array.of(1, 2, 3).buffer);
  const result = await pending;
  assert.equal((await service.getAttachmentCacheState(file)).uri, result.localUri);
  assert.deepEqual([...env.files.values()], [Buffer.from([1, 2, 3])]);
});

test('a native manifest commit overlapping sign-out preserves the owner’s copy unless cleanup removes it', async () => {
  for (const clear of [false, true]) {
    const env = environment();
    const { auth } = env.mocks['../config/firebase'];
    const owner = { uid: 'account', emailVerified: true };
    auth.currentUser = owner;
    const file = { id: 'file', name: 'file.pdf', size: 3, storagePath: 'users/account/attachments/file/rev/file.pdf' };
    env.mocks['firebase/storage'] = { ref: (_, path) => path, getBytes: async () => Uint8Array.of(1, 2, 3).buffer };
    const service = env.attachments();
    if (!clear) await service.ensureLocalAttachment(file);
    const storage = env.mocks['@react-native-async-storage/async-storage'];
    const started = Promise.withResolvers();
    const gate = Promise.withResolvers();
    const setItem = storage.setItem;
    storage.setItem = async (...args) => {
      started.resolve();
      await gate.promise;
      return setItem(...args);
    };
    const pending = service.ensureLocalAttachment(file, { forceDownload: true });
    await started.promise;
    auth.currentUser = null;
    const cleanup = clear && service.clearAllLocalAttachmentCaches({ ownerId: owner.uid });
    await new Promise(resolve => setImmediate(resolve));
    gate.resolve();
    await Promise.all([cleanup, assert.rejects(pending, { attachmentCode: clear ? 'download_failed' : 'auth_required' })]);
    auth.currentUser = owner;
    assert.equal((await service.getAttachmentCacheState(file)).status, clear ? 'remote' : 'local');
    assert.equal(env.files.size, clear ? 0 : 1);
  }
});

test('deleting during a cache lookup also stops a queued forced refresh before it reaches storage', async () => {
  const env = environment();
  env.mocks['../config/firebase'].auth.currentUser = { uid: 'account', emailVerified: true };
  let downloads = 0;
  env.mocks['firebase/storage'] = {
    ref: (_, path) => path, getBytes: async () => { downloads++; return Uint8Array.of(1, 2, 3).buffer; },
  };
  const service = env.attachments();
  const file = { id: 'file', name: 'file.pdf', size: 3, storagePath: 'users/account/attachments/file/rev/file.pdf' };
  const pending = service.ensureLocalAttachment(file);
  const forced = service.ensureLocalAttachment(file, { forceDownload: true });
  await Promise.all([
    service.deleteLocalAttachmentCache(file),
    assert.rejects(pending, { attachmentCode: 'download_failed' }),
    assert.rejects(forced, { attachmentCode: 'download_failed' }),
  ]);
  assert.equal(downloads, 0);
  assert.equal(env.files.size, 0);
});

test('local-only conversion queues cloud cleanup only after local bytes and their index are durable', async () => {
  const env = environment();
  env.mocks['../config/firebase'].auth.currentUser = { uid: 'account', emailVerified: true };
  const [local] = await env.attachments().storeAttachmentDrafts([nativeDraft(env, 'convert')]);
  const bytes = Buffer.from(env.files.get(local.localUri));
  const file = { ...local, storageMode: 'cloud', storagePath: 'users/account/attachments/file/document.pdf', downloadURL: 'https://example.com/file.pdf' };
  let removed = false, updated, queued;
  env.mocks['firebase/storage'] = {
    ref: (_storage, location) => location, getBytes: async () => Uint8Array.from(bytes).buffer,
    deleteObject: async () => {
      const entry = JSON.parse(env.settings.get('planit_attachment_cache_manifest_v1'))[file.cacheKey];
      assert.equal(entry.storagePath, null);
      assert.deepEqual(env.files.get(entry.uri), bytes);
      removed = true;
    },
  };
  const service = env.attachments();
  const source = require('node:fs').readFileSync(path.resolve(__dirname, '../src/pages/Settings/components/FileLibraryScreen.jsx'), 'utf8');
  const ast = babel.parseSync(source, { configFile: false, babelrc: false, parserOpts: { plugins: ['jsx'] } });
  let handler;
  babel.traverse(ast, { VariableDeclarator({ node }) { if (node.id.name === 'makeLocalOnly') handler = source.slice(node.init.start, node.init.end); } });
  const convert = require('node:vm').runInNewContext('(' + handler + ')', {
    ...service, Date, setBusyFileId() {}, setError() {}, triggerHaptic() {}, rememberPhotoPreview() {},
    updateFileRecord: (value, cloudFile) => {
      const entry = JSON.parse(env.settings.get('planit_attachment_cache_manifest_v1'))[file.cacheKey];
      assert.equal(entry.storagePath, null);
      assert.deepEqual(env.files.get(entry.uri), bytes);
      updated = value;
      queued = cloudFile;
    },
    setFileError: error => { throw new Error(error); },
  });
  await convert(file);
  assert.equal(updated.storageMode, 'local');
  assert.equal(updated.storagePath, null);
  assert.equal(updated.downloadURL, null);
  assert.equal(removed, false);
  assert.equal(queued.storagePath, file.storagePath);
  assert.deepEqual(env.files.get((await service.ensureLocalAttachment(updated)).localUri), bytes);
});

test('failed local batches roll back only newly created files', async () => {
  const env = environment();
  const service = env.attachments();
  const [existing] = await service.storeAttachmentDrafts([nativeDraft(env, 'existing')]);
  const first = nativeDraft(env, 'new');
  const missing = { ...nativeDraft(env, 'missing'), localUri: 'file:///does-not-exist.pdf' };
  await assert.rejects(service.storeAttachmentDrafts([existing, first, missing]), { attachmentCode: 'cache_unavailable' });
  assert.ok(['local', 'source'].includes((await service.getAttachmentCacheState(existing)).status));
  assert.equal([...env.files.keys()].some(uri => uri.startsWith('file:///documents/attachments/new-')), false);
});

test('cloud uploads require authentication; local storage failures never report success', async () => {
  const env = environment();
  const service = env.attachments();
  await assert.rejects(service.storeAttachmentDrafts([nativeDraft(env)], { storageMode: 'cloud' }), { attachmentCode: 'auth_required' });
  env.failCopies();
  await assert.rejects(service.storeAttachmentDrafts([nativeDraft(env)]), { attachmentCode: 'cache_unavailable' });
});

test('premium changes only cloud capacity, preserving the per-file ceiling and local files after expiry', () => {
  const service = environment().attachments();
  const MIB = 1024 * 1024;
  const free = getAttachmentStorageLimit(false);
  const premium = getAttachmentStorageLimit(true);
  assert.equal(free, 50 * MIB);
  assert.equal(premium, 500 * MIB);
  assert.equal(service.MAX_ATTACHMENT_SIZE_BYTES, 20 * MIB);
  const large = { id: 'cloud', name: 'file.pdf', size: 20 * MIB, storageMode: 'cloud' };
  const library = Array.from({ length: 24 }, (_, index) => ({ ...large, id: String(index) }));
  assert.equal(service.checkAttachmentStorage(library, [large], premium), null);
  assert.equal(service.checkAttachmentStorage(library, [{ ...large, storageMode: 'local' }], free), null);
  assert.equal(service.checkAttachmentStorage(library, [large], free, true).attachmentCode, 'storage_limit_reached');
  const full = [...library, { ...large, size: 19 * MIB }];
  const photo = { ...large, name: 'image.jpg', mimeType: 'image/jpeg' };
  assert.equal(service.checkAttachmentStorage(full, [photo], premium, true), null);
  const error = service.checkAttachmentStorage(full, [photo], premium);
  assert.match(service.formatAttachmentError(error, 'en'), /500 MB/);
  assert.match(service.formatAttachmentError({ attachmentCode: 'file_too_large' }, 'uk'), /20 МБ/);
});

test('quota-enabled uploads reserve their exact size first, fail closed, and release unsuccessful transfers', async t => {
  const env = environment('web');
  delete env.mocks['./accountAccessService'];
  env.mocks['../config/firebase'].app = { options: { projectId: 'test' } };
  env.mocks['../config/firebase'].auth.currentUser = { uid: 'account', getIdToken: async () => 'token' };
  let approved = false;
  const calls = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(url, 'https://europe-west1-test.cloudfunctions.net/reserveAttachmentUpload');
    assert.equal(options.headers.Authorization, 'Bearer token');
    calls.push(JSON.parse(options.body));
    return { ok: approved, json: async () => approved ? { ok: true } : { error: 'storage_limit_reached', limit: 500 * 1024 * 1024 } };
  });
  env.mocks['firebase/storage'] = {
    ref: (_, location) => location,
    uploadBytesResumable: path => ({ on: (_event, _progress, fail) => {
      calls.push({ action: 'upload', path });
      fail(new Error('Transfer failed'));
    } }),
  };
  const upload = () => env.attachments().uploadAttachmentDraft(
    { id: 'file', name: 'notes.pdf', size: 3, file: new Blob(['pdf']) }, { userId: 'account', skipAuthRefresh: true });
  await assert.rejects(upload(), { attachmentCode: 'storage_limit_reached', params: { limit: 500 * 1024 * 1024 } });
  assert.deepEqual(calls.map(call => call.action), ['reserve']);
  approved = true;
  await assert.rejects(upload(), /Transfer failed/);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.map(call => call.action), ['reserve', 'reserve', 'upload', 'release']);
  assert.equal(calls[1].size, 3);
  assert.equal(calls[1].path, calls[2].path);
  assert.equal(calls[1].path, calls[3].path);
});

test('a rejected native upload closes its blob and does not retry the whole file as base64', async t => {
  const env = environment();
  const original = global.XMLHttpRequest;
  let closed = 0, fallbackUploads = 0;
  global.XMLHttpRequest = class {
    open() {}
    send() { this.response = { close: () => { closed++; } }; queueMicrotask(() => this.onload()); }
  };
  t.after(() => { if (original === undefined) delete global.XMLHttpRequest; else global.XMLHttpRequest = original; });
  env.mocks['firebase/storage'] = {
    ref: (_storage, location) => location,
    uploadBytesResumable: () => ({ on: (_event, _progress, fail) => fail(Object.assign(new Error('Upload rejected'), { code: 'storage/unauthorized' })) }),
    uploadString: async () => { fallbackUploads++; },
  };
  await assert.rejects(env.attachments().uploadAttachmentDraft(nativeDraft(env), { userId: 'account', skipAuthRefresh: true }), { code: 'storage/unauthorized' });
  assert.equal(fallbackUploads, 0);
  assert.equal(closed, 1);
});

test('native Base64 uploads validate the decoded length before sending a fallback read', async t => {
  const original = global.XMLHttpRequest;
  global.XMLHttpRequest = class {
    open() {}
    send() { queueMicrotask(() => this.onerror()); }
  };
  t.after(() => { if (original === undefined) delete global.XMLHttpRequest; else global.XMLHttpRequest = original; });
  for (const platform of ['android', 'ios']) {
    const env = environment(platform);
    const draft = nativeDraft(env);
    const uploads = [];
    let encoded = Buffer.from('x').toString('base64');
    env.mocks['../config/firebase'].auth.currentUser = { uid: 'account', emailVerified: true };
    env.mocks['expo-file-system/legacy'] = { ...env.fs, readAsStringAsync: async () => encoded };
    env.mocks['firebase/storage'] = {
      ref: (_, location) => location,
      uploadString: async (_, data, format) => uploads.push(Buffer.from(data, format)),
    };
    const service = env.attachments();
    const upload = () => service.uploadAttachmentDraft(draft, { userId: 'account', skipAuthRefresh: true });
    await assert.rejects(upload(), { attachmentCode: 'file_read_failed' });
    assert.equal(uploads.length, 0);
    encoded = env.files.get(draft.localUri).toString('base64');
    if (platform === 'ios') encoded += '\n';
    await upload();
    assert.deepEqual(uploads, [env.files.get(draft.localUri)]);
  }
});

for (const platform of ['android', 'web']) {
  for (const [scenario, size, rejectWebp, expectedEncodes] of [
    ['target reached', 300 * 1024, false, 1],
    ['complex image', 2 * 1024 * 1024, false, 4],
    ['JPEG fallback', 300 * 1024, true, 5],
  ]) {
    test(`${platform}: image preparation bounds expensive encodes (${scenario})`, async t => {
      const env = environment(platform);
      let encodes = 0;
      const draft = { id: 'photo', name: 'private-name.png', mimeType: 'image/png', size: 4 * 1024 * 1024 };
      if (platform === 'android') {
        draft.localUri = 'file:///picker/photo.png';
        env.files.set(draft.localUri, Buffer.from('original'));
        env.mocks['react-native'].Image.getSize = (_uri, done) => done(4000, 3000);
        env.mocks['expo-image-manipulator'] = {
          SaveFormat: { WEBP: 'webp', JPEG: 'jpeg' },
          manipulateAsync: async (_uri, _actions, options) => {
            if (!options.base64) {
              encodes++;
              if (rejectWebp && options.format === 'webp') throw new Error('Unsupported codec');
            }
            const uri = 'file:///cache/encoded-' + encodes + (options.base64 ? '-preview' : '');
            env.files.set(uri, Buffer.alloc(options.base64 ? 20 : size));
            return { uri, width: 1800, height: 1350, ...(options.base64 ? { base64: 'cHJldmlldw==' } : {}) };
          },
        };
      } else {
        const previous = { indexedDB: global.indexedDB, window: global.window, document: global.document };
        t.after(() => Object.assign(global, previous));
        global.indexedDB = new IDBFactory();
        global.window = { Image: class {
          constructor() { this.naturalWidth = 4000; this.naturalHeight = 3000; }
          set src(_value) { queueMicrotask(() => this.onload()); }
        } };
        global.document = { createElement: () => ({
          getContext: () => ({ fillRect() {}, clearRect() {}, drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(4000).fill(255) }) }),
          toDataURL: () => 'data:image/jpeg;base64,cHJldmlldw==',
          toBlob: (done, mimeType) => {
            encodes++;
            done(rejectWebp && mimeType === 'image/webp' ? null : new Blob([Buffer.alloc(size)], { type: mimeType }));
          },
        }) };
        draft.file = new Blob(['original'], { type: 'image/png' });
      }
      const [saved] = await env.attachments().storeAttachmentDrafts([draft]);
      assert.equal(encodes, expectedEncodes);
      assert.equal(saved.privacySanitized, true);
      assert.equal(saved.compression.metadataStripped, true);
      assert.equal(saved.compression.codec, rejectWebp ? 'jpeg' : 'webp');
      assert.ok(!saved.name.includes('private-name'));
      assert.ok(saved.imagePreview);
    });
  }
}

test('cloud batches overlap two transfers, preserve input order, and reuse a valid auth token', async () => {
  const env = environment('web');
  const transfers = [], tokenRequests = [];
  env.mocks['../config/firebase'].auth.currentUser = {
    uid: 'account', reload: async () => { throw new Error('Unnecessary reload'); },
    getIdTokenResult: async force => { tokenRequests.push(force); return { claims: { email_verified: true } }; },
  };
  env.mocks['firebase/storage'] = {
    ref: (_storage, location) => location,
    uploadBytesResumable: location => ({ on: (_event, _progress, fail, done) => transfers.push({ location, fail, done }) }),
    getDownloadURL: async location => 'https://example.com/' + location,
  };
  const drafts = ['a', 'b', 'c'].map(id => ({ id, name: id + '.pdf', mimeType: 'application/pdf', size: 3, file: new Blob(['pdf']) }));
  const pending = env.attachments().uploadAttachmentDrafts(drafts, { userId: 'account' });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  await flush();
  assert.equal(transfers.length, 2);
  transfers[1].done();
  await flush();
  assert.equal(transfers.length, 3);
  transfers[2].done();
  transfers[0].done();
  assert.deepEqual((await pending).map(file => file.id), ['a', 'b', 'c']);
  assert.deepEqual(tokenRequests, [undefined]);
});

test('batch failure waits for the other transfer and removes its result without starting queued files', async () => {
  const env = environment('web');
  const transfers = [], removed = [];
  env.mocks['../config/firebase'].auth.currentUser = { uid: 'account', getIdTokenResult: async () => ({ claims: { email_verified: true } }) };
  env.mocks['firebase/storage'] = {
    ref: (_storage, location) => location,
    uploadBytesResumable: location => ({ on: (_event, _progress, fail, done) => transfers.push({ location, fail, done }) }),
    getDownloadURL: async location => 'https://example.com/' + location,
    deleteObject: async location => removed.push(location),
  };
  const drafts = ['a', 'b', 'c'].map(id => ({ id, name: id + '.pdf', size: 3, file: new Blob(['pdf']) }));
  const failure = new Error('Transfer failed');
  let finished = false;
  const pending = env.attachments().uploadAttachmentDrafts(drafts, { userId: 'account' });
  const rejected = assert.rejects(pending, failure).then(() => { finished = true; });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  await flush();
  transfers[0].fail(failure);
  await flush();
  assert.equal(finished, false);
  transfers[1].done();
  await rejected;
  assert.equal(transfers.length, 2);
  assert.deepEqual(removed, [transfers[1].location]);
});

test('upload auth refreshes an unverified cached claim but rejects a session changed during refresh', async () => {
  for (const changeAccount of [false, true]) {
    const env = environment('web');
    const requests = [];
    const config = env.mocks['../config/firebase'];
    config.auth.currentUser = {
      uid: 'account',
      reload: async () => { if (changeAccount) config.auth.currentUser = { uid: 'other' }; },
      getIdTokenResult: async force => { requests.push(force); return { claims: { email_verified: force === true } }; },
    };
    env.mocks['firebase/storage'] = {
      ref: (_storage, location) => location,
      uploadBytesResumable: () => ({ on: (_event, _progress, _fail, done) => done() }),
      getDownloadURL: async location => 'https://example.com/' + location,
    };
    const pending = env.attachments().uploadAttachmentDraft({ id: 'a', name: 'a.pdf', size: 3, file: new Blob(['pdf']) }, { userId: 'account' });
    if (changeAccount) await assert.rejects(pending, { attachmentCode: 'auth_required' });
    else assert.equal((await pending).id, 'a');
    assert.deepEqual(requests, [undefined, true]);
  }
});

for (const platform of ['web', 'android', 'ios']) {
  test(platform + ': an upload cannot publish a local copy after the account changes', async t => {
    const env = environment(platform);
    const { auth } = env.mocks['../config/firebase'];
    const owner = { uid: 'account', emailVerified: true, getIdTokenResult: async () => ({ claims: { email_verified: true } }) };
    const switchAccount = () => { auth.currentUser = { uid: 'another', emailVerified: true }; };
    const transfer = Promise.withResolvers();
    let duringCache = false;
    const urls = t.mock.method(URL, 'createObjectURL');
    if (platform === 'web') {
      const original = global.indexedDB;
      global.indexedDB = new IDBFactory();
      t.after(() => { global.indexedDB = original; });
      const put = IDBObjectStore.prototype.put;
      t.mock.method(IDBObjectStore.prototype, 'put', function (...args) {
        if (duringCache) switchAccount();
        return put.apply(this, args);
      });
    } else {
      const original = global.XMLHttpRequest;
      global.XMLHttpRequest = class {
        open() {}
        send() { this.response = { close() {} }; queueMicrotask(() => this.onload()); }
      };
      t.after(() => { if (original === undefined) delete global.XMLHttpRequest; else global.XMLHttpRequest = original; });
      env.mocks['expo-file-system/legacy'] = { ...env.fs, copyAsync: async options => {
        await env.fs.copyAsync(options);
        if (duringCache) switchAccount();
      } };
    }
    env.mocks['firebase/storage'] = {
      ref: (_, location) => location,
      uploadBytesResumable: () => ({ on: (_event, _progress, _fail, done) => {
        if (duringCache) done();
        else transfer.resolve(done);
      } }),
    };
    const service = env.attachments();
    t.after(() => service.releaseAttachmentObjectUrls());
    const draft = platform === 'web'
      ? { id: 'file', name: 'file.pdf', size: 3, file: new Blob(['pdf']) }
      : nativeDraft(env);
    const initialFiles = [...env.files];
    const upload = () => service.uploadAttachmentDraft(draft, { userId: owner.uid });
    auth.currentUser = owner;
    const pending = upload();
    const finish = await transfer.promise;
    switchAccount();
    service.releaseAttachmentObjectUrls();
    await service.clearAllLocalAttachmentCaches({ ownerId: owner.uid });
    finish();
    await assert.rejects(pending, { attachmentCode: 'auth_required' });
    duringCache = true;
    auth.currentUser = owner;
    await assert.rejects(upload(), { attachmentCode: 'auth_required' });
    assert.equal(urls.mock.calls.length, 0);
    assert.deepEqual([...env.files], initialFiles);
  });
}

test('reuploading the same attachment creates an immutable path for each cloud revision', async t => {
  const env = environment();
  const original = global.XMLHttpRequest;
  global.XMLHttpRequest = class {
    open() {}
    send() { this.response = { close() {} }; queueMicrotask(() => this.onload()); }
  };
  t.after(() => { if (original === undefined) delete global.XMLHttpRequest; else global.XMLHttpRequest = original; });
  env.mocks['firebase/storage'] = {
    ref: (_storage, location) => location,
    uploadBytesResumable: () => ({ on: (_event, _progress, _fail, done) => done() }),
    getDownloadURL: async location => 'https://example.com/' + location,
  };
  const service = env.attachments();
  const draft = nativeDraft(env);
  const first = await service.uploadAttachmentDraft(draft, { userId: 'account', skipAuthRefresh: true });
  const second = await service.uploadAttachmentDraft(draft, { userId: 'account', skipAuthRefresh: true });
  assert.notEqual(first.storagePath, second.storagePath);
  assert.ok(first.storagePath.startsWith('users/account/attachments/' + draft.id + '/'));
  assert.ok(env.files.has(first.localUri));
  assert.ok(env.files.has(second.localUri));
});

for (const platform of ['web', 'android']) {
  test(platform + ': clearing account caches preserves guest files', async t => {
    const env = environment(platform);
    if (platform === 'web') {
      const original = global.indexedDB;
      global.indexedDB = new IDBFactory();
      t.after(() => { global.indexedDB = original; });
    }
    const service = env.attachments();
    const draft = id => platform === 'web'
      ? { id, name: id + '.pdf', mimeType: 'application/pdf', size: 5, file: new Blob(['%PDF-']) }
      : nativeDraft(env, id);
    const [guest, account] = await service.storeAttachmentDrafts([draft('guest'), draft('account')]);
    await service.clearAllLocalAttachmentCaches({ preserve: [guest] });
    const reloaded = env.attachments();
    const [guestFile, accountFile] = reloaded.normalizeAttachmentLibrary([guest, account]);
    assert.equal((await reloaded.getAttachmentCacheState(guestFile)).status, 'local');
    assert.equal((await reloaded.getAttachmentCacheState(accountFile)).status, 'missing');
    await assert.rejects(reloaded.ensureLocalAttachment(accountFile), { attachmentCode: 'local_missing' });
  });
}

test('native gallery reads one manifest for ten files and notices a later truncated copy', async t => {
  const env = environment();
  const drafts = Array.from({ length: 10 }, (_, i) => nativeDraft(env, 'batch-' + i));
  const saved = await env.attachments().storeAttachmentDrafts(drafts);
  const service = env.attachments();
  const files = service.normalizeAttachmentLibrary(saved);
  const reads = t.mock.method(env.mocks['@react-native-async-storage/async-storage'], 'getItem');
  const states = await Promise.all(files.map(file => service.getAttachmentCacheState(file)));
  assert.ok(states.every(state => state.status === 'local'));
  assert.equal(reads.mock.callCount(), 1);
  env.files.set(saved[2].localUri, Buffer.from('cut'));
  assert.equal((await service.getAttachmentCacheState(files[2])).status, 'missing');
  await assert.rejects(service.openAttachment(files[2]), { attachmentCode: 'local_missing' });
  assert.equal(env.shared.length, 0);
});

test('native picker infers missing sizes and preserves the type in long Unicode names', async () => {
  const env = environment();
  const pdf = nativeDraft(env);
  const longName = 'Конспект📓'.repeat(48) + '.pdf';
  env.mocks['expo-document-picker'].getDocumentAsync = async () => ({ assets: [
    { name: longName, mimeType: 'application/octet-stream', uri: pdf.localUri },
    { name: 'empty.pdf', uri: 'file:///cache/empty.pdf', size: 0 },
    { mimeType: 'application/pdf', uri: pdf.localUri, size: pdf.size },
  ] });
  const service = env.attachments();
  const { attachments, errors } = await service.pickAttachmentFiles();
  assert.equal(attachments.length, 2);
  assert.equal(errors[0].attachmentCode, 'file_read_failed');
  assert.equal(attachments[0].size, pdf.size);
  assert.ok(attachments.every(file => file.name.endsWith('.pdf')));
  const [saved] = await service.storeAttachmentDrafts(attachments);
  assert.ok(Buffer.byteLength(saved.localUri.split('/').at(-1)) <= 255);
  assert.match(saved.localUri, /\.pdf$/);
});

test('native cloud export uses a complete offline copy, repairs truncation online and opens without more reads', async () => {
  const env = environment();
  env.mocks['../config/firebase'].auth.currentUser = { uid: 'account', emailVerified: true };
  const pdf = nativeDraft(env);
  const bytes = env.files.get(pdf.localUri);
  const cloud = { id: pdf.id, name: pdf.name, mimeType: pdf.mimeType, size: pdf.size,
    storagePath: 'users/account/attachments/document/rev/file.pdf', cloudRevision: 5 };
  let downloads = 0;
  env.mocks['firebase/storage'] = {
    ref: (_, path) => path,
    getBytes: async () => { downloads++; return Uint8Array.from(bytes).buffer; },
  };
  let legacyReads = 0;
  env.fs.readAsStringAsync = async uri => { legacyReads++; return env.files.get(uri).toString('base64'); };
  env.fs.StorageAccessFramework = {
    requestDirectoryPermissionsAsync: async () => ({ granted: true, directoryUri: 'content://downloads/' }),
    createFileAsync: async (directory, name) => directory + name,
    writeAsStringAsync: env.fs.writeAsStringAsync,
  };
  env.mocks['expo-file-system/legacy'] = { ...env.fs };
  const cached = await env.attachments().cacheAttachmentFromLocalUri(cloud, pdf.localUri, { required: true });
  const service = env.attachments();
  const exported = await service.openAttachment(cloud, { download: true });
  assert.deepEqual(env.files.get(exported.downloadUri), bytes);
  assert.equal(downloads, 0);
  assert.equal(legacyReads, 0);
  env.mocks['expo-file-system'].File.prototype.bytes = async () => { throw new Error('Legacy provider'); };
  const fallback = await service.openAttachment(cloud, { download: true });
  assert.deepEqual(env.files.get(fallback.downloadUri), bytes);
  assert.equal(legacyReads, 1);
  assert.equal(downloads, 0);
  env.files.set(cached.localUri, bytes.subarray(0, 1));
  service.setAttachmentNetworkAvailable(false);
  await assert.rejects(service.openAttachment(cloud), { attachmentCode: 'offline_missing' });
  assert.equal(downloads, 0);
  service.setAttachmentNetworkAvailable(true);
  const repaired = await service.openAttachment(cloud);
  assert.deepEqual(env.files.get(repaired.localUri), bytes);
  service.setAttachmentNetworkAvailable(false);
  await service.openAttachment(cloud);
  assert.equal(downloads, 1);
  assert.equal(env.shared[0][1].type, 'application/pdf');
});

test('offline picker keeps a signed-in draft on device even if the connection dropped during selection', async () => {
  const env = environment();
  const service = env.attachments();
  const draft = nativeDraft(env);
  service.setAttachmentNetworkAvailable(false);
  const [saved] = await service.storeAttachmentDrafts([draft], { userId: 'user', storageMode: 'cloud' });
  assert.equal(saved.storageMode, 'local');
  env.files.delete(draft.localUri);
  const reloaded = env.attachments();
  const [file] = reloaded.normalizeAttachmentLibrary([saved]);
  reloaded.setAttachmentNetworkAvailable(false);
  const prepared = await reloaded.openAttachment(file);
  assert.equal(env.files.get(prepared.localUri).length, draft.size);
  reloaded.setAttachmentNetworkAvailable(true);
  assert.equal((await reloaded.ensureLocalAttachment(file)).storageMode, 'local');
});

test('web drag-and-drop uploads the same bytes that survive a restart without a URL', async t => {
  const original = global.indexedDB;
  global.indexedDB = new IDBFactory();
  t.after(() => { global.indexedDB = original; });
  const env = environment('web');
  env.mocks['../config/firebase'].auth.currentUser = { uid: 'account', emailVerified: true };
  const transfers = [];
  env.mocks['firebase/storage'] = {
    ref: (_, path) => path,
    uploadBytesResumable: (path, body, metadata) => {
      transfers.push({ body, metadata });
      return { on: (_event, _progress, _fail, complete) => complete() };
    },
  };
  const service = env.attachments();
  const types = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'zip', 'csv', 'md', 'txt', 'gif'];
  const uploads = [];
  for (const ext of types) {
    const file = new File(['bytes-' + ext], 'файл.' + ext, { type: 'application/octet-stream' });
    const { attachments, errors } = service.buildAttachmentPickResultFromWebFiles([file]);
    assert.equal(errors.length, 0, ext);
    const uploaded = await service.uploadAttachmentDraft(attachments[0], { userId: 'account', skipAuthRefresh: true });
    assert.equal(transfers.at(-1).body, file);
    assert.equal(transfers.at(-1).metadata.contentType, service.inferAttachmentMimeType(file.name));
    assert.equal(transfers.at(-1).metadata.cacheControl, 'private, no-store');
    assert.equal(uploaded.file, undefined);
    assert.equal(uploaded.cacheState, 'local');
    uploads.push(uploaded);
  }
  service.releaseAttachmentObjectUrls();
  const reloaded = env.attachments();
  reloaded.setAttachmentNetworkAvailable(false);
  const files = reloaded.normalizeAttachmentLibrary(uploads);
  for (const [index, file] of files.entries()) {
    const local = await reloaded.ensureLocalAttachment(file);
    const response = await fetch(local.openUri);
    assert.equal(response.headers.get('content-type'), file.mimeType);
    assert.equal(await response.text(), 'bytes-' + types[index]);
  }
  reloaded.releaseAttachmentObjectUrls();
});

test('web rejects truncated copies before upload or overwriting a good offline file', async t => {
  const original = global.indexedDB;
  global.indexedDB = new IDBFactory();
  t.after(() => { global.indexedDB = original; });
  const env = environment('web');
  env.mocks['firebase/storage'] = { ref: (_, path) => path };
  const service = env.attachments();
  const draft = { id: 'test', name: 'test.pdf', size: 4, file: new Blob(['data']) };
  const [saved] = await service.storeAttachmentDrafts([draft]);
  const cut = new Blob(['x']);
  await assert.rejects(service.cacheAttachmentFromLocalUri(saved, null, { required: true, sourceBlob: cut }),
    { attachmentCode: 'cache_unavailable' });
  await assert.rejects(service.uploadAttachmentDraft({ ...draft, file: cut },
    { userId: 'account', skipAuthRefresh: true }), { attachmentCode: 'file_read_failed' });
  const prepared = await service.ensureLocalAttachment(saved);
  assert.equal(await (await fetch(prepared.openUri)).text(), 'data');
  service.releaseAttachmentObjectUrls();
});

test('attachment formats match storage rules, including generic MIME, parameters and platform aliases', () => {
  const service = environment('web').attachments();
  const types = {
    bmp: 'image/bmp', heic: 'image/heic', heif: 'image/heif', gif: 'image/gif', jpeg: 'image/jpeg',
    jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf',
    txt: 'text/plain', csv: 'text/csv', md: 'text/markdown', zip: 'application/zip',
    doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  };
  const rules = fs.readFileSync(path.resolve(__dirname, '../storage.rules'), 'utf8');
  for (const [ext, mime] of Object.entries(types)) {
    const name = 'Конспект.' + ext.toUpperCase();
    assert.ok(rules.includes("'" + mime + "'"));
    assert.equal(service.inferAttachmentMimeType(name, 'application/octet-stream'), mime);
    assert.equal(service.inferAttachmentMimeType(name, mime.toUpperCase() + '; charset=UTF-8'), mime);
    assert.equal(service.isAttachmentMimeTypeAllowed(name), true);
    assert.equal(service.normalizeAttachmentDisplayNameForMimeType('Новий', mime), 'Новий.' + (ext === 'jpeg' ? 'jpg' : ext));
    assert.equal(service.isImageAttachment({ name }), mime.startsWith('image/'));
  }
  for (const [name, type, expected] of [
    ['a.csv', 'application/vnd.ms-excel', 'text/csv'], ['a.md', 'text/plain', 'text/markdown'],
    ['a.pdf', 'application/x-pdf', 'application/pdf'], ['a.png', 'image/x-png', 'image/png'],
    ['a.csv', 'text/x-csv', 'text/csv'], ['a.jpg', 'image/pjpeg', 'image/jpeg'],
  ]) assert.equal(service.inferAttachmentMimeType(name, type), expected);
  for (const [name, type] of [
    ['a.exe', 'application/octet-stream'], ['a.constructor', ''], ['a.html', 'text/html'],
    ['a.svg', 'image/svg+xml'], ['a.pdf', 'text/html'], ['empty.pdf', 'application/pdf'],
  ]) {
    const file = new File(name.startsWith('empty') ? [] : ['x'], name, { type });
    const { attachments, errors } = service.buildAttachmentPickResultFromWebFiles([file]);
    assert.equal(attachments.length, 0);
    assert.equal(errors.length, 1);
  }
});

test('web photo upload passes the encoded Blob to storage and reopens those exact bytes offline', async t => {
  const previous = { indexedDB: global.indexedDB, window: global.window, document: global.document };
  t.after(() => Object.assign(global, previous));
  global.indexedDB = new IDBFactory();
  global.window = { Image: class {
    constructor() { this.naturalWidth = 800; this.naturalHeight = 600; }
    set src(_value) { queueMicrotask(() => this.onload()); }
  } };
  global.document = { createElement: () => ({
    getContext: () => ({ clearRect() {}, drawImage() {}, getImageData: () => ({ data: [] }) }),
    toDataURL: () => 'data:image/jpeg;base64,cHJldmlldw==',
    toBlob: (done, type) => done(new Blob(['encoded'], { type })),
  }) };
  const env = environment('web');
  env.mocks['../config/firebase'].auth.currentUser = { uid: 'account', emailVerified: true };
  let uploadedBody;
  env.mocks['firebase/storage'] = {
    ref: (_, path) => path,
    uploadBytesResumable: (_path, body) => {
      uploadedBody = body;
      return { on: (_event, _progress, _fail, complete) => complete() };
    },
  };
  const service = env.attachments();
  const file = new File(['private original'], 'photo.png', { type: 'image/png' });
  const picked = service.buildAttachmentPickResultFromWebFiles([file]);
  const saved = await service.uploadAttachmentDraft(picked.attachments[0], { userId: 'account', skipAuthRefresh: true });
  assert.ok(uploadedBody instanceof Blob);
  assert.equal(await uploadedBody.text(), 'encoded');
  assert.equal(saved.mimeType, 'image/webp');
  assert.equal(saved.privacySanitized, true);
  service.releaseAttachmentObjectUrls();
  const reloaded = env.attachments();
  const [record] = reloaded.normalizeAttachmentLibrary([saved]);
  reloaded.setAttachmentNetworkAvailable(false);
  const opened = await reloaded.ensureLocalAttachment(record);
  const cached = await fetch(opened.openUri);
  assert.equal(await cached.text(), 'encoded');
  assert.equal(cached.headers.get('content-type'), saved.mimeType);
  reloaded.releaseAttachmentObjectUrls();
});

test('Android keeps GIF frames in the photo picker and reads the original file after restart', async () => {
  const env = environment();
  const bytes = Buffer.from('GIF89a-frame1-frame2');
  const uri = 'file:///cache/gallery/animation.gif';
  env.files.set(uri, bytes);
  env.mocks['expo-image-picker'] = {
    requestMediaLibraryPermissionsAsync: async () => ({ granted: true }),
    launchImageLibraryAsync: async options => {
      assert.equal(options.quality, 1);
      assert.equal(options.allowsEditing, false);
      return { assets: [{ uri, fileName: 'animated.gif', mimeType: 'image/gif', fileSize: bytes.length }] };
    },
  };
  const service = env.attachments();
  const { attachments } = await service.pickAttachmentPhotos();
  const [saved] = await service.storeAttachmentDrafts(attachments);
  env.files.delete(uri);
  const fresh = env.attachments();
  fresh.setAttachmentNetworkAvailable(false);
  const [record] = fresh.normalizeAttachmentLibrary([saved]);
  const prepared = await fresh.ensureLocalAttachment(record);
  assert.deepEqual(env.files.get(prepared.localUri), bytes);
  assert.equal(record.mimeType, 'image/gif');
});

function androidDownloadEnvironment(size) {
  const env = environment();
  const uri = 'file:///cache/archive.zip';
  const bytes = Buffer.alloc(size, 0x4a);
  for (let index = 0; index < bytes.length; index += 4093) bytes[index] = index % 251;
  env.files.set(uri, bytes);
  const reads = [];
  const closed = [];
  const created = [];
  const native = env.mocks['expo-file-system'];
  native.FileMode = { ReadOnly: 'r', WriteOnly: 'w' };
  native.File.prototype.open = function (mode) {
    if (mode === 'w' && env.failure === 'unsupported') throw new Error('No write handle');
    const data = mode === 'r' ? env.files.get(this.uri) : Buffer.alloc(bytes.length);
    if (mode === 'w') env.files.set(this.uri, data);
    let offset = 0;
    return {
      size: data.length,
      readBytes: async length => {
        reads.push(length);
        if (env.failure === 'empty' && offset) return Buffer.alloc(0);
        if (env.failure === 'short' && length === 3) length = 2;
        const chunk = data.subarray(offset, offset + length);
        offset += chunk.length;
        return chunk;
      },
      writeBytes: async chunk => {
        if (env.failure === 'write' && offset) throw new Error('storage full');
        offset += chunk.copy(data, offset);
      },
      close: () => {
        closed.push(mode);
        if (env.failure === 'close-' + mode) throw new Error('close failed');
      },
    };
  };
  env.mocks['expo-file-system/legacy'] = {
    ...env.fs,
    StorageAccessFramework: {
      requestDirectoryPermissionsAsync: async () => ({ granted: true, directoryUri: 'content://downloads/' }),
      createFileAsync: async (dir, name) => {
        const output = dir + (created.length ? created.length + '-' : '') + name;
        created.push(output);
        return output;
      },
      deleteAsync: env.fs.deleteAsync,
    },
  };
  const service = env.attachments();
  service.setAttachmentNetworkAvailable(false);
  const draft = { id: 'archive', name: 'archive.zip', size, localUri: uri, mimeType: 'application/zip' };
  return { env, bytes, reads, closed, created, service, draft };
}

test('Android binary export streams a full-size ZIP offline and removes a failed partial copy', async () => {
  const { env, bytes, reads, closed, created, service, draft } = androidDownloadEnvironment(20 * 1024 * 1024);
  const [saved] = await service.storeAttachmentDrafts([draft]);
  const exported = await service.openAttachment(saved, { download: true });
  assert.equal(exported.downloadUri, 'content://downloads/archive.zip');
  assert.equal(Buffer.compare(env.files.get(exported.downloadUri), bytes), 0);
  assert.equal(reads.reduce((sum, size) => sum + size, 0), bytes.length);
  assert.ok(Math.max(...reads) <= 1024 * 1024);
  assert.deepEqual(closed.sort(), ['r', 'w']);

  env.failure = 'write';
  closed.length = 0;
  await assert.rejects(service.openAttachment(saved, { download: true }), { attachmentCode: 'download_failed' });
  assert.deepEqual(closed.sort(), ['r', 'w']);
  assert.equal(created.length, 2);
  assert.equal(env.files.has(created[1]), false);
  assert.equal(Buffer.compare(env.files.get(exported.downloadUri), bytes), 0);
  assert.equal(Buffer.compare(env.files.get(saved.localUri), bytes), 0);
});

test('Android export handles the chunk boundary, short reads and providers without write handles', async () => {
  const chunk = 1024 * 1024;
  for (const [size, failure, expectedReads, expectedClosed] of [
    [chunk, null, [], []],
    [chunk + 1, null, [chunk, 1], ['r', 'w']],
    [chunk + 3, 'short', [chunk, 3, 1], ['r', 'w']],
    [chunk + 1, 'unsupported', [], ['r']],
  ]) {
    const { env, bytes, reads, closed, service, draft } = androidDownloadEnvironment(size);
    env.failure = failure;
    const result = await service.openAttachment(draft, { download: true });
    assert.equal(Buffer.compare(env.files.get(result.downloadUri), bytes), 0);
    assert.deepEqual(reads, expectedReads);
    assert.deepEqual(closed.sort(), expectedClosed);
  }
});

test('Android export closes both handles and discards the new document on early EOF or close failure', async () => {
  for (const failure of ['empty', 'close-r', 'close-w']) {
    const { env, bytes, closed, created, service, draft } = androidDownloadEnvironment(1024 * 1024 + 1);
    env.failure = failure;
    await assert.rejects(service.openAttachment(draft, { download: true }), { attachmentCode: 'download_failed' });
    assert.deepEqual(closed.sort(), ['r', 'w']);
    assert.equal(created.length, 1);
    assert.deepEqual(env.removed, created);
    assert.equal(env.files.has(created[0]), false);
    assert.equal(Buffer.compare(env.files.get(draft.localUri), bytes), 0);
  }
});

test('Android refuses a truncated legacy SAF export and removes the new document', async () => {
  const env = environment();
  const draft = nativeDraft(env);
  const removed = [];
  env.mocks['expo-file-system'].File.prototype.bytes = async () => { throw new Error('Legacy provider'); };
  env.fs.readAsStringAsync = async uri => env.files.get(uri).subarray(0, 1).toString('base64');
  env.fs.StorageAccessFramework = {
    requestDirectoryPermissionsAsync: async () => ({ granted: true, directoryUri: 'content://downloads/' }),
    createFileAsync: async (directory, name) => directory + name,
    deleteAsync: async uri => removed.push(uri),
    writeAsStringAsync: env.fs.writeAsStringAsync,
  };
  env.mocks['expo-file-system/legacy'] = { ...env.fs };
  const service = env.attachments();
  await assert.rejects(service.openAttachment(draft, { download: true }), { attachmentCode: 'download_failed' });
  assert.deepEqual(removed, ['content://downloads/' + draft.name]);
  assert.equal(env.files.size, 1);
});

test('web picker releases temporary URLs for accepted and rejected files while preserving offline data', async t => {
  const original = global.indexedDB;
  global.indexedDB = new IDBFactory();
  t.after(() => { global.indexedDB = original; });
  const env = environment('web');
  const assets = [new File(['hello'], 'notes.txt'), new File(['bad'], 'invalid.exe')].map(file => ({
    name: file.name, file, uri: URL.createObjectURL(file), size: file.size,
  }));
  env.mocks['expo-document-picker'] = { getDocumentAsync: async () => ({ assets }) };
  const service = env.attachments();
  const { attachments, errors } = await service.pickAttachmentFiles();
  assert.equal(attachments.length, 1);
  assert.equal(errors.length, 1);
  for (const { uri } of assets) await assert.rejects(fetch(uri));
  const [saved] = await service.storeAttachmentDrafts(attachments);
  assert.equal(await (await fetch(saved.localUri)).text(), 'hello');
  service.releaseAttachmentObjectUrls();
});

test('real PlanIt PDF, DOCX and XLSX exports survive an offline restart byte for byte on web and iOS', async t => {
  const original = global.indexedDB;
  global.indexedDB = new IDBFactory();
  t.after(() => { global.indexedDB = original; });
  const web = environment('web');
  const model = exportsUtil.buildScheduleExport(schedule(), 'uk');
  const documents = [
    ['pdf', Buffer.from(await web.mocks['./schedulePdfService'].createSchedulePdfDocument(model)), 'com.adobe.pdf'],
    ['docx', Buffer.from(await web.exports().createScheduleWordDocument(model), 'base64'), 'org.openxmlformats.wordprocessingml.document'],
    ['xlsx', Buffer.from(await spreadsheetUtil.createScheduleSpreadsheet(model), 'base64'), 'org.openxmlformats.spreadsheetml.sheet'],
  ];
  for (const env of [web, environment('ios')]) {
    const service = env.attachments();
    const drafts = documents.map(([ext, bytes]) => {
      const name = 'Розклад.' + ext;
      const localUri = 'file:///picker/' + name;
      const source = env === web ? { file: new File([bytes], name) } : { localUri };
      if (env !== web) env.files.set(localUri, bytes);
      return { ...source, name, size: bytes.length, id: ext };
    });
    const records = service.normalizeAttachmentLibrary(await service.storeAttachmentDrafts(drafts));
    service.releaseAttachmentObjectUrls();
    const restarted = env.attachments();
    restarted.setAttachmentNetworkAvailable(false);
    for (const [index, record] of records.entries()) {
      const [, bytes, uti] = documents[index];
      if (env === web) {
        const prepared = await restarted.ensureLocalAttachment(record);
        const response = await fetch(prepared.openUri);
        assert.equal(Buffer.compare(Buffer.from(await response.arrayBuffer()), bytes), 0);
      } else {
        await restarted.openAttachment(record);
        const shared = env.shared.at(-1);
        assert.equal(shared.options.UTI, uti);
        assert.equal(Buffer.compare(shared.bytes, bytes), 0);
      }
    }
    restarted.releaseAttachmentObjectUrls();
  }
});

test('web guest documents survive a service restart with bytes and inferred MIME type', async t => {
  const original = global.indexedDB;
  global.indexedDB = new IDBFactory();
  t.after(() => { global.indexedDB = original; });
  let service = environment('web').attachments();
  const blob = new Blob(['%PDF- Ukrainian bytes']);
  const [saved] = await service.storeAttachmentDrafts([{ id: 'pdf', name: 'Лекція.pdf', mimeType: 'application/pdf', size: blob.size, file: blob }]);
  const [record] = service.normalizeAttachmentLibrary([saved]);
  service = environment('web').attachments();
  const local = await service.ensureLocalAttachment(record);
  const response = await fetch(local.localUri);
  assert.equal(await response.text(), '%PDF- Ukrainian bytes');
  assert.equal(response.headers.get('content-type'), 'application/pdf');
});

test('an IndexedDB transaction aborted after put success does not acknowledge a saved file', async t => {
  const originalDb = global.indexedDB;
  const originalPut = IDBObjectStore.prototype.put;
  global.indexedDB = new IDBFactory();
  IDBObjectStore.prototype.put = function (...args) {
    const request = originalPut.apply(this, args);
    request.addEventListener('success', () => this.transaction.abort());
    return request;
  };
  t.after(() => { global.indexedDB = originalDb; IDBObjectStore.prototype.put = originalPut; });
  const service = environment('web').attachments();
  await assert.rejects(service.storeAttachmentDrafts([{ id: 'aborted', name: 'file.pdf', mimeType: 'application/pdf', file: new Blob(['pdf']), size: 3 }]), { attachmentCode: 'cache_unavailable' });
  assert.equal((await service.getAttachmentCacheState({ id: 'aborted', name: 'file.pdf' })).status, 'missing');
});

test('a web image upload releases its temporary URLs when IndexedDB rejects the cache write', async t => {
  const previous = { indexedDB: global.indexedDB, window: global.window, document: global.document };
  t.after(() => Object.assign(global, previous));
  global.indexedDB = new IDBFactory();
  t.mock.method(IDBObjectStore.prototype, 'put', () => { throw new Error('Cache full'); });
  const createUrl = t.mock.method(URL, 'createObjectURL');
  const revokeUrl = t.mock.method(URL, 'revokeObjectURL');
  global.window = { Image: class {
    constructor() { this.naturalWidth = 400; this.naturalHeight = 300; }
    set src(_value) { queueMicrotask(() => this.onload()); }
  } };
  global.document = { createElement: () => ({
    getContext: () => ({ fillRect() {}, clearRect() {}, drawImage() {}, getImageData: () => ({ data: [] }) }),
    toDataURL: () => 'data:image/jpeg;base64,cHJldmlldw==',
    toBlob: (done, type) => done(new Blob(['compressed image'], { type })),
  }) };
  const env = environment('web');
  env.mocks['firebase/storage'] = {
    ref: (_storage, location) => location,
    uploadBytesResumable: () => ({ on: (_event, _progress, _fail, complete) => complete() }),
  };
  const file = new Blob([Buffer.alloc(300 * 1024)], { type: 'image/png' });
  const uploaded = await env.attachments().uploadAttachmentDraft({
    id: 'photo', name: 'photo.png', mimeType: file.type, size: file.size, file,
  }, { userId: 'owner', skipAuthRefresh: true });

  assert.match(uploaded.storagePath, /^users\/owner\/attachments\//);
  assert.equal(uploaded.localUri, undefined);
  const temporaryUrls = createUrl.mock.calls.map(call => call.result);
  assert.equal(temporaryUrls.length, 2);
  assert.deepEqual(revokeUrl.mock.calls.map(call => call.arguments[0]), temporaryUrls);
});

test('account cleanup revokes cached web URLs whose IndexedDB records were removed by another tab', async t => {
  const original = global.indexedDB;
  global.indexedDB = new IDBFactory();
  t.after(() => { global.indexedDB = original; });
  const env = environment('web');
  const service = env.attachments();
  const otherTab = env.attachments();
  const blob = new Blob(['cached PDF'], { type: 'application/pdf' });
  const attachments = ['owner', 'other'].map(id => ({
    id, name: 'notes.pdf', mimeType: blob.type, size: blob.size, file: blob,
    storagePath: `users/${id}/attachments/notes/notes.pdf`,
  }));
  const cached = await Promise.all(attachments.map(attachment => service.cacheAttachmentFromLocalUri(attachment)));
  for (const attachment of attachments) await otherTab.deleteLocalAttachmentCache(attachment);

  const revokeUrl = t.mock.method(URL, 'revokeObjectURL');
  await service.clearAllLocalAttachmentCaches({ ownerId: 'owner' });
  assert.deepEqual(revokeUrl.mock.calls.map(call => call.arguments[0]), [cached[0].localUri]);
  service.releaseAttachmentObjectUrls();
});

test('without IndexedDB, web downloads reuse memory until refreshed and release URLs on file or account removal', async t => {
  const original = global.indexedDB;
  global.indexedDB = undefined;
  t.after(() => { global.indexedDB = original; });
  const env = environment('web');
  const { auth } = env.mocks['../config/firebase'];
  const owner = { uid: 'owner', emailVerified: true };
  const other = { uid: 'other', emailVerified: true };
  auth.currentUser = owner;
  const file = id => ({ id, name: 'file.pdf', size: 3, cloudRevision: 5,
    storagePath: 'users/' + id + '/attachments/file/rev/file.pdf' });
  let downloads = 0, fail = false;
  env.mocks['firebase/storage'] = {
    ref: (_, path) => path,
    getBytes: async () => {
      if (fail) throw new Error('Network error');
      return Uint8Array.of(1, 2, ++downloads).buffer;
    },
  };
  const service = env.attachments();
  t.after(() => service.releaseAttachmentObjectUrls());
  const attachment = file(owner.uid);
  const first = await service.ensureLocalAttachment(attachment);
  assert.equal(first.cacheState, 'memory');
  const again = await service.ensureLocalAttachment(attachment);
  assert.equal(again.openUri, first.openUri);
  assert.equal(downloads, 1);
  const refresh = () => service.ensureLocalAttachment(attachment, { forceDownload: true });
  fail = true;
  await assert.rejects(refresh(), { attachmentCode: 'download_failed' });
  assert.deepEqual(await (await fetch(first.openUri)).bytes(), Uint8Array.of(1, 2, 1));
  fail = false;
  const [refreshed, concurrent] = await Promise.all([refresh(), refresh()]);
  assert.equal(concurrent.openUri, refreshed.openUri);
  assert.deepEqual(await (await fetch(refreshed.openUri)).bytes(), Uint8Array.of(1, 2, 2));
  await assert.rejects(fetch(first.openUri));
  await service.deleteLocalAttachmentCache(attachment);
  await assert.rejects(fetch(refreshed.openUri));

  const restored = await service.ensureLocalAttachment(attachment);
  auth.currentUser = other;
  await assert.rejects(service.ensureLocalAttachment(attachment), { attachmentCode: 'auth_required' });
  const unrelated = await service.ensureLocalAttachment(file(other.uid));
  await service.clearAllLocalAttachmentCaches({ ownerId: owner.uid });
  await assert.rejects(fetch(restored.openUri));
  assert.deepEqual(await (await fetch(unrelated.openUri)).bytes(), Uint8Array.of(1, 2, 4));
});

test('a pending web download cannot create a file URL after sign-out during the cache write', async t => {
  const original = global.indexedDB;
  global.indexedDB = new IDBFactory();
  t.after(() => { global.indexedDB = original; });
  const env = environment('web');
  const { auth } = env.mocks['../config/firebase'];
  auth.currentUser = { uid: 'owner', emailVerified: true };
  env.mocks['firebase/storage'] = { ref: (_, path) => path, getBytes: async () => Uint8Array.of(1, 2, 3).buffer };
  const service = env.attachments();
  const put = IDBObjectStore.prototype.put;
  t.mock.method(IDBObjectStore.prototype, 'put', function (...args) {
    const request = put.apply(this, args);
    request.addEventListener('success', () => {
      auth.currentUser = null;
      service.releaseAttachmentObjectUrls();
    });
    return request;
  });
  const urls = t.mock.method(URL, 'createObjectURL');
  const file = { id: 'notes', name: 'file.pdf', size: 3, storagePath: 'users/owner/attachments/notes/rev/file.pdf' };
  await assert.rejects(service.ensureLocalAttachment(file), { attachmentCode: 'auth_required' });
  assert.equal(urls.mock.callCount(), 0);
});

test('web PDF preview reserves its tab before async work; Word downloads without opening a tab', async t => {
  const originals = { indexedDB: global.indexedDB, window: global.window, document: global.document, location: global.location };
  const opened = [], downloaded = [];
  global.indexedDB = new IDBFactory();
  global.location = { origin: 'null' };
  global.window = { open: () => {
    const page = { opener: 'parent', location: { replace: uri => { page.uri = uri; } }, close: () => { page.closed = true; } };
    opened.push(page);
    return page;
  } };
  global.document = { body: { appendChild() {} }, createElement: () => {
    const anchor = { style: {}, click: () => downloaded.push(anchor.download), remove() {} };
    return anchor;
  } };
  t.after(() => Object.assign(global, originals));
  const service = environment('web').attachments();
  const [pdf, word] = service.normalizeAttachmentLibrary(await service.storeAttachmentDrafts([
    { id: 'pdf', name: 'file.pdf', mimeType: 'application/pdf', size: 3, file: new Blob(['pdf']) },
    { id: 'word', name: 'file.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 4, file: new Blob(['docx']) },
  ]));
  const opening = service.openAttachment(pdf);
  assert.equal(opened.length, 1);
  await opening;
  assert.equal(opened[0].opener, null);
  assert.match(opened[0].uri, /^blob:/);
  await service.openAttachment(word);
  assert.equal(opened.length, 1);
  assert.deepEqual(downloaded, ['file.docx']);
  await assert.rejects(service.openAttachment({ storageMode: 'local', id: 'missing', name: 'missing.pdf', mimeType: 'application/pdf' }), { attachmentCode: 'local_missing' });
  assert.equal(opened[1].closed, true);
});

test('legacy web attachments reject unsupported addresses and download HTTPS fallbacks in a sandbox', async t => {
  const originals = { indexedDB: global.indexedDB, window: global.window, document: global.document, location: global.location };
  const pages = [];
  const downloads = [];
  const fetched = [];
  global.indexedDB = new IDBFactory();
  global.location = { origin: 'https://app.planit.example' };
  global.window = {
    open: () => {
      const page = { location: { replace: url => { page.url = url; } }, close: () => { page.closed = true; } };
      pages.push(page);
      return page;
    },
  };
  global.document = {
    body: { appendChild: node => downloads.push(node) },
    createElement: tag => ({ tag, style: {}, setAttribute(name, value) { this[name] = value; }, remove() {} }),
  };
  t.mock.method(global, 'fetch', async uri => {
    fetched.push(uri);
    throw new Error('Browser could not read the legacy file');
  });
  const scheduleTimeout = global.setTimeout;
  t.mock.method(global, 'setTimeout', (callback, delay, ...args) => (
    delay === 60000 ? 0 : scheduleTimeout(callback, delay, ...args)
  ));
  t.after(() => Object.assign(global, originals));
  const service = environment('web').attachments();
  const file = { id: 'legacy-file', name: 'document.pdf', mimeType: 'application/pdf' };
  for (const downloadURL of ['planit-test:document', 'blob:https://another.example/document']) {
    await assert.rejects(service.openAttachment({ ...file, downloadURL }), { attachmentCode: 'open_failed' });
  }
  assert.deepEqual(downloads, []);
  assert.deepEqual(fetched, []);

  const downloadURL = 'https://files.planit.example/document.pdf#page=2';
  await service.openAttachment({ ...file, downloadURL });
  assert.deepEqual(fetched, [downloadURL]);
  assert.ok(pages.every(page => page.closed && !page.url));
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].tag, 'iframe');
  assert.equal(downloads[0].sandbox, 'allow-downloads');
  const target = new URL(downloads[0].src);
  assert.equal(target.hash, '#page=2');
  assert.ok(target.searchParams.has('planitDownload'));
});

test('the web attachment cache serves unrecognized media types as binary downloads', async t => {
  const original = global.indexedDB;
  global.indexedDB = new IDBFactory();
  t.after(() => { global.indexedDB = original; });
  const service = environment('web').attachments();
  const file = new Blob(['attachment data'], { type: 'text/html' });
  const record = await service.cacheAttachmentFromLocalUri({
    id: 'legacy', name: 'legacy.html', mimeType: file.type, size: file.size, file,
  }, null, { required: true });
  const cached = await fetch(record.localUri);
  assert.equal(cached.headers.get('content-type'), 'application/octet-stream');
  assert.equal(await cached.text(), 'attachment data');
  service.releaseAttachmentObjectUrls();
});

test('iOS opens documents through the system sheet with the correct file type', async () => {
  const env = environment('ios');
  const service = env.attachments();
  const [file] = await service.storeAttachmentDrafts([nativeDraft(env)]);
  await service.openAttachment(service.renameAttachmentDisplayName(file, 'Лекція'));
  assert.equal(env.shared[0].options.UTI, 'com.adobe.pdf');
  assert.equal(env.shared[0].options.mimeType, 'application/pdf');
  assert.equal(env.shared[0].uri.endsWith('/Лекція.pdf'), true);
});

test('account cleanup checks backup ownership and preserves current and archived guest attachments', async () => {
  const env = environment();
  const service = env.attachments();
  const storage = load('src/utils/storage.js', env.mocks);
  const preferences = load('src/services/scheduleExportPreferences.js', env.mocks);
  const [guest, guestBackup, account, accountBackup, accountRecovery, otherAccount] = await service.storeAttachmentDrafts(
    ['guest', 'guest-backup', 'account', 'account-backup', 'account-recovery', 'other-account'].map(id => nativeDraft(env, id)),
  );
  const draft = files => ({ global: { fileLibrary: files }, schedules: [] });
  await storage.saveLocalSchedule(draft([guestBackup]));
  await storage.saveLocalSchedule(draft([guest]));
  await storage.saveLocalSchedule(draft([accountBackup]), 'account-id');
  await storage.saveLocalSchedule(draft([account, guestBackup]), 'account-id');
  await storage.saveScheduleRecoverySnapshot(draft([accountRecovery]), 'account-id');

  const snapshot = 'file:///cache/file-shares/temporary/file.pdf';
  env.files.set(snapshot, Buffer.from('shared snapshot'));
  const cleanup = load('src/services/localAccountDataService.js', {
    ...env.mocks,
    '../utils/storage': storage,
    './attachmentService': service,
    './scheduleExportPreferences': preferences,
    './legalAcceptanceService': { clearLegalAcceptance: async () => {} },
    './notificationService': { clearAllLocalNotifications: async () => {} },
    '../widgets/widgetService': { clearWidgetScheduleData: async () => {} },
  });
  const accountPreference = preferences.getScheduleExportPreferenceKey('account-id', 'schedule');
  const guestPreference = preferences.getScheduleExportPreferenceKey(null, 'schedule');
  const otherPreference = preferences.getScheduleExportPreferenceKey('account-id-other', 'schedule');
  await Promise.all([guestPreference, otherPreference].map(key => preferences.saveScheduleExportPreferences(key, { format: 'docx' })));
  const age = load('src/services/aiAgeStorage.js', env.mocks);
  await age.recordAiAge('account-id', true);
  await age.recordAiAge('account-id-other', true);
  const queuedWrite = preferences.saveScheduleExportPreferences(accountPreference, { format: 'docx' });
  await Promise.all([queuedWrite, cleanup.clearLocalAccountData('account-id')]);
  assert.deepEqual(await age.readAiAgeHistory('account-id'), []);
  assert.equal((await age.readAiAgeHistory('account-id-other'))[0].confirmed, true);
  assert.equal(env.settings.has(accountPreference), false);
  assert.equal(env.settings.has(guestPreference), true);
  assert.equal(env.settings.has(otherPreference), true);
  assert.deepEqual(await storage.getLocalScheduleCopies('account-id'), []);
  await assert.rejects(storage.saveLocalSchedule(draft([account]), 'account-id'), { code: 'local-storage/account-deleted' });
  assert.equal(env.files.has(snapshot), false);
  assert.equal(env.files.has(account.localUri), false);
  assert.equal(env.files.has(accountBackup.localUri), false);
  assert.equal(env.files.has(accountRecovery.localUri), false);
  assert.equal(env.files.has(otherAccount.localUri), true);
  assert.equal(env.files.has(guestBackup.localUri), true);
  assert.equal((await service.getAttachmentCacheState(service.normalizeAttachmentLibrary([guest])[0])).status, 'local');
});

test('a failed attachment cleanup blocks late schedule saves and preserves file ownership for the retry', async t => {
  const env = environment();
  let blockedFile;
  env.mocks['expo-file-system/legacy'] = {
    ...env.fs,
    deleteAsync: async uri => {
      if (blockedFile?.startsWith(uri)) throw new Error('Disk unavailable');
      return env.fs.deleteAsync(uri);
    },
  };
  const service = env.attachments();
  const storage = load('src/utils/storage.js', env.mocks);
  const [account, guest] = await service.storeAttachmentDrafts([nativeDraft(env, 'account'), nativeDraft(env, 'guest')]);
  const draft = file => ({ global: { fileLibrary: [file] }, schedules: [] });
  await storage.saveLocalSchedule(draft(account), 'deleted');
  await storage.saveLocalSchedule(draft(guest));
  const cleanup = load('src/services/localAccountDataService.js', {
    ...env.mocks,
    '../utils/storage': storage,
    './attachmentService': service,
    './legalAcceptanceService': { clearLegalAcceptance: async () => {} },
    './notificationService': { clearAllLocalNotifications: async () => {} },
    '../widgets/widgetService': { clearWidgetScheduleData: async () => {} },
  });
  blockedFile = account.localUri;
  t.mock.method(console, 'error', () => {});
  await assert.rejects(cleanup.finishLocalAccountDeletion('deleted'), { code: 'account-deletion/local-cleanup-failed' });
  assert.equal(env.settings.get('planit_pending_account_cleanup:deleted'), '1');
  assert.equal(env.files.has(account.localUri), true);
  await assert.rejects(storage.saveLocalSchedule(draft(guest), 'deleted'), { code: 'local-storage/account-deleted' });
  assert.equal(await storage.getLocalSchedule('deleted'), null);
  assert.deepEqual(await storage.getLocalScheduleCopies('deleted'), [draft(account)]);

  blockedFile = null;
  await cleanup.resumePendingAccountDeletions();
  assert.equal(env.settings.has('planit_pending_account_cleanup:deleted'), false);
  assert.equal(env.files.has(account.localUri), false);
  assert.equal(env.files.has(guest.localUri), true);
  assert.deepEqual(await storage.getLocalScheduleCopies('deleted'), []);
  await assert.rejects(storage.saveLocalSchedule(draft(account), 'deleted'), { code: 'local-storage/account-deleted' });
});

test('pending local account cleanup continues to the next account after a storage error', async () => {
  const env = environment();
  const blocked = 'planit_pending_account_cleanup:blocked';
  const available = 'planit_pending_account_cleanup:available';
  env.settings.set(blocked, '1');
  env.settings.set(available, '1');
  const cleared = [];
  const legalCleared = [];
  const cleanup = load('src/services/localAccountDataService.js', {
    ...env.mocks,
    '../utils/storage': {
      getLocalScheduleCopies: async (uid) => {
        if (uid === 'blocked') throw new Error('Storage temporarily unavailable');
        return [];
      },
      clearLocalSchedule: async (uid) => cleared.push(uid),
    },
    './attachmentService': env.attachments(),
    './legalAcceptanceService': { clearLegalAcceptance: async (uid) => legalCleared.push(uid) },
    './notificationService': { clearAllLocalNotifications: async () => {} },
    '../widgets/widgetService': { clearWidgetScheduleData: async () => {} },
  });
  await assert.rejects(cleanup.resumePendingAccountDeletions(), { code: 'account-deletion/local-cleanup-failed' });
  assert.deepEqual(cleared, ['available']);
  assert.deepEqual(legalCleared, ['blocked', 'available']);
  assert.equal(env.settings.has(blocked), true);
  assert.equal(env.settings.has(available), false);
});

test('a pending account deletion is cleaned up after restart only when its server receipt exists', async () => {
  const env = environment();
  const accepted = new Set();
  const cleared = [];
  const mocks = {
    ...env.mocks,
    '../utils/storage': {
      getLocalScheduleCopies: async () => [],
      clearLocalSchedule: async (uid) => cleared.push(uid),
    },
    './accountDeletionService': {
      isAccountDeletionReceiptId: value => typeof value === 'string' && value.length === 36,
      hasServerAccountDeletionReceipt: async id => accepted.has(id),
    },
    './attachmentService': env.attachments(),
    './legalAcceptanceService': { clearLegalAcceptance: async () => {} },
    './notificationService': { clearAllLocalNotifications: async () => {} },
    '../widgets/widgetService': { clearWidgetScheduleData: async () => {} },
  };
  const servicePath = 'src/services/localAccountDataService.js';
  const beforeRestart = load(servicePath, mocks);
  const pending = 'planit_pending_account_cleanup:owner';
  const receipt = await beforeRestart.prepareLocalAccountDeletion('owner');
  assert.equal(env.settings.get(pending), receipt);
  assert.equal(await beforeRestart.prepareLocalAccountDeletion('owner'), receipt);

  const afterRestart = load(servicePath, mocks);
  await afterRestart.resumePendingAccountDeletions();
  assert.deepEqual(cleared, []);
  assert.equal(env.settings.has(pending), true);
  accepted.add(receipt);
  await afterRestart.resumePendingAccountDeletions();
  assert.deepEqual(cleared, ['owner']);
  assert.equal(env.settings.has(pending), false);
});

const schedule = () => ({
  name: 'Розклад <науки>', repeat: 2, start_time: '08:30', duration: 45, slotDurations: [45, 90, 45], breaks: [10, 20],
  subjects: [{ id: 's', name: 'Математика', room: '204', teachers: ['teacher'], links: ['link'], note: 'Private note', attachments: [{ fileId: 'private-file' }] }],
  teachers: [{ id: 'teacher', name: 'Олена', phone: 'PRIVATE PHONE', contacts: [{ value: 'PRIVATE EMAIL' }] }],
  links: [{ id: 'link', url: 'https://example.org/class' }],
  tasks: [{ text: 'PRIVATE TASK' }],
  schedule: [{ week1: [null, { subjectId: 's', timeMode: 'slot', slotNumber: 2 }, { subjectId: 's', timeMode: 'custom', startTime: '07:00', endTime: '07:40', teachers: [], links: [], note: '' }], week2: ['s'] }],
});

test('export follows schedule timing, sorting, all cycle weeks, and empty instance overrides', () => {
  const model = exportsUtil.buildScheduleExport(schedule(), 'uk');
  assert.equal(model.weeks.length, 2);
  assert.equal(model.weeks[0].days[0].title, 'Понеділок');
  const rows = model.weeks[0].days[0].lessons;
  assert.equal(rows[0].time, '07:00 – 07:40');
  assert.deepEqual(rows[0].details, ['204']);
  assert.equal(rows[1].time, '09:25 – 10:55');
  assert.equal(rows[1].details.includes('Олена'), true);
  assert.equal(model.weeks[1].days[0].lessons[0].time, '08:30 – 09:15');
  assert.equal(model.weeks[0].days.length, 1);
  assert.equal(exportsUtil.buildScheduleExport(schedule(), 'uk', { showEmptyDays: true }).weeks[0].days[6].lessons.length, 0);
});

test('12-hour exports preserve chronological rows and numeric spreadsheet times', async () => {
  const input = schedule();
  input.schedule[0].week1.push({ subjectId: 's', timeMode: 'custom', startTime: '13:30', endTime: '14:45' });
  const model = exportsUtil.buildScheduleExport(input, 'uk', { is24Hour: false });
  const rows = exportsUtil.getScheduleExportRows(model.weeks[0]);
  assert.deepEqual(rows.map(row => row.start), ['07:00', '09:25', '13:30']);
  assert.match(exportsUtil.scheduleExportToText(model), /1:30 PM – 2:45 PM/);
  assert.match(exportsUtil.scheduleExportToHtml(model), /1:30 PM<br><span>2:45 PM/);
  assert.match(exportsUtil.scheduleExportToCsv(model), /"1:30 PM","2:45 PM"/);
  const workbook = await JSZip.loadAsync(await spreadsheetUtil.createScheduleSpreadsheet(model), { base64: true });
  assert.match(await workbook.file('xl/styles.xml').async('string'), /formatCode="h:mm AM\/PM"/);
  assert.match(await workbook.file('xl/worksheets/sheet1.xml').async('string'), /<v>0\.5625<\/v>/);
});

test('new schedules without a lesson grid export as empty cycle weeks', () => {
  for (const grid of [undefined, null, []]) {
    const input = { id: 'new-schedule', name: 'Без назви', repeat: 2, schedule: grid };
    const model = exportsUtil.buildScheduleExport(input, 'uk');
    assert.equal(model.title, 'Без назви');
    assert.equal(model.weeks.length, 2);
    assert.equal(model.weeks.every(week => week.days.length === 7 && week.days.every(day => day.lessons.length === 0)), true);
    assert.match(exportsUtil.scheduleExportToHtml(model), /Тижні 1, 2 — занять немає/);
    assert.match(exportsUtil.scheduleExportToText(model), /Тиждень 2/);
    assert.match(exportsUtil.scheduleExportToCsv(model), /Предмет/);
  }
});

test('export rejects a missing schedule and a malformed nonempty lesson grid', () => {
  for (const input of [null, undefined, 'schedule', [], { schedule: 'invalid' }, { schedule: { week1: ['lesson'] } }]) {
    assert.throws(() => exportsUtil.buildScheduleExport(input, 'uk'), /invalid_schedule/);
  }
});

test('all browser export formats handle a new schedule without a lesson grid', async t => {
  const { service, downloads } = webExportEnvironment(t);
  const input = { id: 'new-schedule', name: 'Без назви', repeat: 1 };
  for (const format of ['pdf', 'docx', 'xlsx', 'csv', 'text']) await service.exportSchedule(input, format, 'uk');
  assert.deepEqual(downloads.map(file => file.name), ['PlanIt-Без назви.pdf', 'PlanIt-Без назви.docx', 'PlanIt-Без назви.xlsx', 'PlanIt-Без назви.csv', 'PlanIt-Без назви.txt']);
  assert.equal(downloads[0].blob.type, 'application/pdf');
  assert.match(Buffer.from(await downloads[0].blob.arrayBuffer()).toString('latin1'), /^%PDF-/);
  const zip = await JSZip.loadAsync(await downloads[1].blob.arrayBuffer());
  assert.match(await zip.file('word/document.xml').async('string'), /Тиждень 1 — занять немає/);
  const workbook = await JSZip.loadAsync(await downloads[2].blob.arrayBuffer());
  assert.match(await workbook.file('xl/worksheets/sheet1.xml').async('string'), /Занять немає/);
  assert.match(await downloads[3].blob.text(), /Предмет/);
  assert.match(await downloads[4].blob.text(), /Тиждень 1/);
});

test('calendar export places every class on its real dates across the cycle, one-time days and the autumn clock change', async t => {
  const input = { ...schedule(), id: 'calendar', starting_week: '2026-08-31', dateLessons: [
    { date: '2026-10-21', lessons: [{ subjectId: 's', timeMode: 'custom', startTime: '12:00', endTime: '13:00', type: 'lecture' }] },
    { date: '2026-11-02', lessons: [] },
  ] };
  const options = { calendarFrom: '2026-10-19', calendarTo: '2026-11-09' };
  const calendar = overrides => exportsUtil.scheduleExportToCalendar(input, exportsUtil.buildScheduleExport(input, 'uk', { ...options, ...overrides }), options)
    .replaceAll('\r\n ', '');
  const file = calendar();
  const starts = [...file.matchAll(/DTSTART:(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z/g)].map(([, ...parts]) => Date.UTC(parts[0], parts[1] - 1, ...parts.slice(2)));
  assert.deepEqual(starts, [
    new Date(2026, 9, 19, 8, 30), new Date(2026, 9, 21, 12), new Date(2026, 9, 26, 7), new Date(2026, 9, 26, 9, 25), new Date(2026, 10, 9, 7), new Date(2026, 10, 9, 9, 25),
  ].map(Number));
  assert.equal(new Set(file.match(/UID:.+/g)).size, starts.length);
  assert.ok(file.includes('SUMMARY:Математика · Лекція'));
  assert.ok(file.includes('LOCATION:204'));
  assert.ok(file.includes('DESCRIPTION:Олена\\nexample.org: https://example.org/class'));
  assert.doesNotMatch(file, /Private note|PRIVATE/);
  assert.doesNotMatch(calendar({ shareTeachers: false, shareLinks: false, shareLocations: false }), /LOCATION|DESCRIPTION/);
  assert.equal(calendar({ selectedWeeks: [2] }).match(/BEGIN:VEVENT/g).length, 2);

  const { service, downloads } = webExportEnvironment(t);
  await service.exportSchedule(input, 'ics', 'uk', options);
  assert.equal(downloads[0].name, 'PlanIt-Розклад _науки_.ics');
  assert.equal(downloads[0].blob.type, 'text/calendar;charset=utf-8');
  assert.match(await downloads[0].blob.text(), /^BEGIN:VCALENDAR\r\n[\s\S]+END:VCALENDAR\r\n$/);
  await assert.rejects(service.exportSchedule(input, 'ics', 'uk', { calendarFrom: '2026-10-22', calendarTo: '2026-10-23' }), /no_calendar_classes/);
  await assert.rejects(service.exportSchedule({ ...input, starting_week: null }, 'ics', 'uk', options), /week_calendar_missing_anchor/);
});

test('calendar files share the same valid intervals through a skipped hour on every platform', async t => {
  setTestTimeZone(t, 'America/New_York');
  const lesson = (startTime, endTime) => ({ subjectId: 's', timeMode: 'custom', startTime, endTime });
  const input = { ...schedule(), id: 'calendar', repeat: 1, dateLessons: [
    { date: '2026-03-08', lessons: [
      lesson('02:00', '02:45'), lesson('02:30', '03:15'), lesson('08:00', '08:00'), lesson('23:10', '02:30'),
    ] },
  ] };
  const options = { calendarFrom: '2026-03-08', calendarTo: '2026-03-08' };
  const web = webExportEnvironment(t);
  await web.service.exportSchedule(input, 'ics', 'en', options);
  const files = [await web.downloads[0].blob.text()];
  for (const platform of ['android', 'ios']) {
    const native = environment(platform);
    await native.exports().exportSchedule(input, 'ics', 'en', options);
    files.push(native.shared[0].bytes.toString());
  }
  for (const file of files) {
    assert.deepEqual(file.match(/DT(?:START|END):.+/g), [
      'DTSTART:20260308T070000Z', 'DTEND:20260308T071500Z',
      'DTSTART:20260309T031000Z', 'DTEND:20260309T063000Z',
    ]);
  }
});

test('calendar exports keep the same first one-time change as the app and separate parallel classes', () => {
  const lesson = startTime => ({ subjectId: 's', timeMode: 'custom', startTime, endTime: '14:00' });
  const input = { ...schedule(), id: 'parallel', repeat: 1, dateLessons: [
    { date: '2026-12-14', lessons: [] },
    { date: '2026-12-14', lessons: [lesson('10:00')] },
    { date: '2026-12-15', lessons: [lesson('12:00'), lesson('13:00'), lesson('12:00')] },
  ] };
  const document = exportsUtil.buildScheduleExport(input, 'en');
  const calendar = exportsUtil.scheduleExportToCalendar(input, document, { calendarFrom: '2026-12-14', calendarTo: '2026-12-15' });
  assert.deepEqual(calendar.match(/UID:.+/g), [
    'UID:planit-parallel-2026-12-15-1200@planit.app',
    'UID:planit-parallel-2026-12-15-1200-1@planit.app',
    'UID:planit-parallel-2026-12-15-1300@planit.app',
  ]);
});

test('moving one of three parallel classes preserves the other calendar IDs across date filters and repeat exports', () => {
  const { planOneTimeClass, setOneTimeDay } = load('src/utils/oneTimeClasses.js');
  const ids = ['a', 'b', 'c', 'd'];
  const names = ['Math, 1; 2\n📚', 'Biology', 'Chemistry', 'Drama'];
  const slot = id => ({ subjectId: id, timeMode: 'slot', slotNumber: 1, recurrence: { id } });
  const input = { id: 'parallel', repeat: 1, start_time: '08:30', duration: 45,
    subjects: ids.map((id, index) => ({ id, name: names[index] })),
    schedule: [{ week1: ids.slice(0, 3).map(slot) }],
  };
  const now = new Date(2026, 11, 14);
  const source = '2026-12-14', target = '2026-12-21';
  const events = (item, calendarFrom = source, calendarTo = target) => {
    const document = exportsUtil.buildScheduleExport(item, 'en');
    const file = exportsUtil.scheduleExportToCalendar(item, document, { calendarFrom, calendarTo }).replaceAll('\r\n ', '');
    return [...file.matchAll(/BEGIN:VEVENT\r\n([\s\S]*?)END:VEVENT/g)].map(([, event]) => [
      event.match(/UID:(.+)/)[1], event.match(/SUMMARY:(.+)/)[1],
    ]);
  };
  const original = events(input);
  const moved = planOneTimeClass(input, {
    operation: 'moveClass', fromDate: source, date: target, lessonIndex: 0, start: '10:00', end: '10:45',
  }, now);
  const later = ['planit-parallel-2026-12-21-1000@planit.app', 'Math\\, 1\\; 2\\n📚'];
  assert.deepEqual(events(moved), [...original.slice(1), later]);
  assert.deepEqual(events(moved, target, target), [...original.slice(3), later]);
  const extra = setOneTimeDay(moved, source, [...moved.dateLessons[0].lessons, slot('d')], now);
  const firstDay = events(extra, source, source);
  assert.deepEqual(firstDay, [...original.slice(1, 3), ['planit-parallel-2026-12-14-0830-3@planit.app', 'Drama']]);
  const refreshed = events(structuredClone(extra));
  assert.deepEqual(refreshed, [...firstDay, ...original.slice(3), later]);
  assert.equal(new Set(refreshed.map(([uid]) => uid)).size, refreshed.length);
});

test('a parallel class entirely inside a skipped hour does not reserve an exported UID', t => {
  setTestTimeZone(t, 'America/New_York');
  const date = '2026-03-08';
  const lessons = ['02:45', '03:15'].map(endTime => ({ subjectId: 's', timeMode: 'custom', startTime: '02:30', endTime }));
  const input = { ...schedule(), id: 'clock', repeat: 1, schedule: Array.from({ length: 7 }, () => ({ week1: lessons })),
    dateLessons: [{ date, lessons: [null, lessons[1]] }] };
  const calendar = exportsUtil.scheduleExportToCalendar(input, exportsUtil.buildScheduleExport(input, 'en'),
    { calendarFrom: date, calendarTo: date });
  assert.deepEqual(calendar.match(/UID:.+/g), ['UID:planit-clock-2026-03-08-0230@planit.app']);
});

test('calendar folding keeps an emoji intact on either side of the 75-byte limit', () => {
  const { createCalendarFile } = load('src/utils/calendarFile.js');
  const start = new Date('2026-09-21T08:30:00Z');
  const end = new Date('2026-09-21T09:15:00Z');
  const prefix = 'ї'.repeat(31);
  const file = createCalendarFile('Schedule', [
    { uid: 'one', start, end, title: prefix + 'x📚z', description: 'План, 1; 2\r\nПримітка' },
    { uid: 'two', start: +start, end: +end, title: prefix + 'xx📚z' },
  ], start);
  assert.ok(file.includes('SUMMARY:' + prefix + 'x📚\r\n z\r\n'));
  assert.ok(file.includes('SUMMARY:' + prefix + 'xx\r\n 📚z\r\n'));
  assert.ok(file.includes('DESCRIPTION:План\\, 1\\; 2\\nПримітка\r\n'));
  assert.equal(file.match(/DTSTAMP:20260921T083000Z/g).length, 2);
  assert.ok(file.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
});

test('browser text export downloads a file when system sharing is denied', async t => {
  const { service, downloads } = webExportEnvironment(t, {
    share: async () => { throw new DOMException('Permission denied', 'NotAllowedError'); },
  });
  await service.exportSchedule(schedule(), 'text', 'uk');
  assert.equal(downloads.length, 1);
  assert.match(downloads[0].name, /\.txt$/);
  assert.match(await downloads[0].blob.text(), /Математика/);
});

test('browser text export never waits for an unavailable system share dialog', async t => {
  let shares = 0;
  const { service, downloads } = webExportEnvironment(t, {
    share: () => { shares++; return new Promise(() => {}); },
  });
  await service.exportSchedule(schedule(), 'text', 'uk');
  assert.equal(shares, 0);
  assert.equal(downloads.length, 1);
  assert.match(downloads[0].name, /\.txt$/);
});

test('export privacy excludes attachments, tasks, teacher contacts, and disabled details', () => {
  const model = exportsUtil.buildScheduleExport(schedule(), 'en', { shareTeachers: false, shareNotes: false, shareLinks: false, shareAuthorName: false, authorName: 'PRIVATE AUTHOR' });
  for (const output of [exportsUtil.scheduleExportToText(model), exportsUtil.scheduleExportToHtml(model), exportsUtil.scheduleExportToCsv(model)]) {
    assert.doesNotMatch(output, /PRIVATE|Private note|Олена|private-file|example.org/);
  }
});

test('HTML escapes markup and CSV prevents formula interpretation while preserving Unicode', () => {
  const input = schedule();
  input.subjects[0].name = '=HYPERLINK("https://example.org")';
  input.subjects[0].note = '<script>bad()</script>\nДруга стрічка';
  const model = exportsUtil.buildScheduleExport(input, 'uk', { shareNotes: true });
  const html = exportsUtil.scheduleExportToHtml(model);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
  const csv = exportsUtil.scheduleExportToCsv(model);
  assert.equal(csv.charCodeAt(0), 0xFEFF);
  assert.match(csv, /"'=HYPERLINK\(""https:/);
  assert.match(csv, /Друга стрічка/);
});

test('Word export creates a real DOCX package containing Ukrainian tables and cycle weeks', async () => {
  const service = environment().exports();
  const model = exportsUtil.buildScheduleExport(schedule(), 'uk', { shareNotes: false });
  const base64 = await service.createScheduleWordDocument(model);
  const zip = await JSZip.loadAsync(base64, { base64: true });
  const xml = await zip.file('word/document.xml').async('string');
  assert.match(xml, /Математика/);
  assert.match(xml, /Тижні 1 і 2/);
  assert.match(xml, /09:25/);
  assert.match(xml, /<w:tbl>/);
  assert.doesNotMatch(xml, /PRIVATE|Private note|private-file/);
});

const combinedSchedule = () => {
  const input = schedule();
  const shared = { subjectId: 's', timeMode: 'slot', slotNumber: 1 };
  input.schedule = [{
    week1: [shared, { ...shared, slotNumber: 2, note: 'First week only' }],
    week2: [{ ...shared }, { ...shared, slotNumber: 2, note: 'Second week only', teachers: [] }],
  }];
  return input;
};

test('combined grid merges identical sessions but retains week-specific details, gaps and both times', () => {
  const document = exportsUtil.buildScheduleExport(combinedSchedule(), 'en', { layout: 'combined', shareNotes: true });
  const [section] = exportsUtil.getScheduleExportContent(document).sections;
  assert.equal(section.title, 'Weeks 1 and 2');
  assert.equal(document.settings.orientation, 'landscape');
  const rows = exportsUtil.getScheduleExportCombinedRows(section);
  assert.deepEqual(rows.map(row => [row.start, row.weeks, row.timeRowSpan]), [
    ['08:30', [1, 2], 1], ['09:25', [1], 2], ['09:25', [2], 0],
  ]);
  assert.equal(rows[1].cells[0].lessons[0].note, 'First week only');
  assert.equal(rows[2].cells[0].lessons[0].note, 'Second week only');
  const html = exportsUtil.scheduleExportToHtml(document);
  assert.equal((html.match(/<table /g) || []).length, 1);
  assert.match(html, /class="cycle-week">1<\/th>/);
  assert.match(html, /class="cycle-week">2<\/th>/);
  assert.match(html, /rowspan="2" class="time"/);
  assert.match(html, /First week only/);
  assert.match(html, /Second week only/);
  assert.equal((html.match(/href="https:\/\/example.org\/class"/g) || []).length, 3);
  const sparse = combinedSchedule();
  sparse.schedule[0].week2 = [];
  sparse.schedule.push({ week2: ['s'] });
  const [sparseSection] = exportsUtil.getScheduleExportContent(exportsUtil.buildScheduleExport(sparse, 'en', { layout: 'combined' })).sections;
  const sparseRows = exportsUtil.getScheduleExportCombinedRows(sparseSection);
  assert.deepEqual(sparseRows.map(row => row.weeks), [[1], [2], [1], [2]]);
  assert.ok(sparseRows.filter(row => row.weeks[0] === 2).every(row => row.cells[0].lessons.length === 0));
  assert.ok(sparseRows.filter(row => row.weeks[0] === 1).every(row => row.cells[0].lessons.length === 1));
});

test('combined week rows keep opposite-day gaps aligned and merge only identical cells across formats', async () => {
  const input = schedule();
  input.subjects.push({ id: 'other', name: 'Second subject' });
  input.schedule = [
    { week1: [], week2: ['s'] },
    { week1: ['other'], week2: [] },
    { week1: ['s'], week2: ['s'] },
  ];
  const document = exportsUtil.buildScheduleExport(input, 'en', { layout: 'combined' });
  const rows = exportsUtil.getScheduleExportCombinedRows(exportsUtil.getScheduleExportContent(document).sections[0]);
  assert.deepEqual(rows.map(row => row.weeks), [[1], [2]]);
  assert.deepEqual(rows.map(row => row.cells.map(cell => cell.lessons.map(lesson => lesson.title))), [
    [[], ['Second subject'], ['Математика']], [['Математика'], [], []],
  ]);
  assert.deepEqual(rows.map(row => row.cells.map(cell => cell.rowSpan)), [[1, 1, 2], [1, 1, 0]]);
  const html = exportsUtil.scheduleExportToHtml(document);
  assert.equal((html.match(/class="dash">—/g) || []).length, 2);
  assert.equal((html.match(/Математика<\/div>/g) || []).length, 2);
  assert.match(html, /<td rowspan="2" class="">/);

  const word = await JSZip.loadAsync(await environment().exports().createScheduleWordDocument(document), { base64: true });
  const xml = await word.file('word/document.xml').async('string');
  const wordRows = [...xml.matchAll(/<w:tr>.*?<\/w:tr>/g)].map(row => [...row[0].matchAll(/<w:tc>.*?<\/w:tc>/g)].map(cell => cell[0]));
  assert.deepEqual(wordRows.map(row => row.length), [5, 5, 5]);
  assert.match(wordRows[1][0], /w:vMerge w:val="restart"/);
  assert.match(wordRows[2][0], /w:vMerge w:val="continue"/);
  assert.match(wordRows[1][1], />1<\/w:t>/);
  assert.match(wordRows[2][1], />2<\/w:t>/);
  assert.match(wordRows[1][2], />—<\/w:t>/);
  assert.match(wordRows[2][2], /Математика/);
  assert.match(wordRows[1][3], /Second subject/);
  assert.match(wordRows[2][3], />—<\/w:t>/);
  assert.match(wordRows[1][4], /w:vMerge w:val="restart"/);
  assert.match(wordRows[2][4], /w:vMerge w:val="continue"/);

  let definition;
  const service = load('src/services/schedulePdfService.web.js', {
    'pdfmake/build/pdfmake': { addVirtualFileSystem() {}, createPdf: value => {
      definition = value;
      return { getBuffer: async () => new Uint8Array() };
    } },
    'pdfmake/build/vfs_fonts': {}, '../utils/scheduleExport': exportsUtil, '../utils/i18n': i18n,
    '../config/documentBranding': documentBranding, './fileSharingService': {},
  });
  await service.createSchedulePdfDocument(document);
  const outerTable = definition.content.find(item => item.table).table;
  assert.equal(outerTable.headerRows, 1);
  assert.equal(outerTable.dontBreakRows, true);
  assert.equal(outerTable.body.length, 2);
  const table = outerTable.body[1][0].table;
  assert.equal(table.widths.length, 5);
  assert.deepEqual(table.body.map(row => row.length), [5, 5]);
  assert.equal(table.body[0][0].rowSpan, 2);
  assert.deepEqual(table.body[1][0], {});
  assert.equal(table.body[0][1].text, '1');
  assert.equal(table.body[1][1].text, '2');
  assert.equal(table.body[0][2].text, '—');
  assert.match(JSON.stringify(table.body[1][2]), /Математика/);
  assert.match(JSON.stringify(table.body[0][3]), /Second subject/);
  assert.equal(table.body[1][3].text, '—');
  assert.equal(table.body[0][4].rowSpan, 2);
  assert.deepEqual(table.body[1][4], {});
});

test('combined layout pairs only selected weeks, supports one or an odd count, and never merges more than two', () => {
  const input = combinedSchedule();
  input.repeat = 5;
  for (let week = 3; week <= 5; week++) input.schedule[0][`week${week}`] = input.schedule[0].week1;
  const { sections } = exportsUtil.getScheduleExportContent(exportsUtil.buildScheduleExport(input, 'uk', { layout: 'combined' }));
  assert.deepEqual(sections.map(section => section.weeks?.map(week => week.number) || [section.number]), [[1, 2], [3, 4], [5]]);
  const selected = exportsUtil.buildScheduleExport(input, 'en', { layout: 'combined', selectedWeeks: [2, 5] });
  const [selectedSection] = exportsUtil.getScheduleExportContent(selected).sections;
  assert.equal(selectedSection.title, 'Weeks 2 and 5');
  const selectedRows = exportsUtil.getScheduleExportCombinedRows(selectedSection);
  assert.ok(selectedRows.length > 0);
  assert.ok(selectedRows.every(row => row.weeks.length > 0 && row.weeks.every(week => week === 2 || week === 5)));
  assert.equal((exportsUtil.scheduleExportToHtml(exportsUtil.buildScheduleExport(input, 'en', { layout: 'combined', selectedWeeks: [3] })).match(/<table /g) || []).length, 1);
  const empty = exportsUtil.buildScheduleExport({ repeat: 2 }, 'uk', { layout: 'combined' });
  assert.match(exportsUtil.scheduleExportToHtml(empty), /Тижні 1, 2 — занять немає/);
});

test('paginated exports summarize selected empty weeks without adding pages or changing the date calendar', async t => {
  const { service, downloads } = webExportEnvironment(t);
  const input = {
    ...schedule(), repeat: 12, starting_week: '2026-11-02T12:00:00',
    schedule: [{ week2: ['s'], week4: [null], week9: ['s'] }],
  };
  const cases = [
    { layout: 'combined', selectedWeeks: [1, 2, 4, 9, 12], titles: ['Weeks 2 and 9'], summary: 'No classes in weeks 1, 4, 12', includeWeekCalendar: true },
    { layout: 'grid', selectedWeeks: [1, 2, 9], titles: ['Week 2', 'Week 9'], summary: 'No classes in week 1' },
    { layout: 'agenda', selectedWeeks: [2, 9, 12], titles: ['Week 2', 'Week 9'], summary: 'No classes in week 12', showEmptyDays: true },
    { layout: 'combined', selectedWeeks: [1, 4, 5, 12], titles: [], summary: 'No classes in weeks 1, 4, 5, 12' },
    { layout: 'combined', selectedWeeks: [1, 4, 5, 12], titles: [], summary: 'No classes in weeks 1, 4, 5, 12', includeWeekCalendar: true },
  ];
  for (const { titles, summary, ...options } of cases) {
    const exportOptions = { ...options, calendarFrom: '2026-11-02', calendarTo: '2026-11-29' };
    const model = exportsUtil.buildScheduleExport(input, 'en', exportOptions);
    const content = exportsUtil.getScheduleExportContent(model);
    assert.equal(content.emptyWeeksSummary, summary);
    assert.deepEqual(content.sections.map(section => section.title), titles);
    const calendarPages = options.includeWeekCalendar ? 1 : 0;
    if (calendarPages) assert.deepEqual(model.weekCalendar.rows.map(row => row.week), [1, 2, 3, 4]);
    const pageCount = Math.max(1, titles.length + calendarPages);
    const html = exportsUtil.scheduleExportToHtml(model);
    assert.equal(html.split(summary).length - 1, 1);
    assert.equal([...html.matchAll(/<section class="week(?: week-calendar)?">/g)].length, pageCount);
    if (titles.length) assert.ok(html.indexOf(summary) < html.indexOf('<h2>' + titles[0]));
    if (calendarPages) assert.ok(html.indexOf(summary) < html.indexOf('<h2>Week calendar'));
    if (options.showEmptyDays) assert.match(html, /<h3>Tuesday<\/h3><p class="empty">No classes/);

    const word = await JSZip.loadAsync(await service.createScheduleWordDocument(model), { base64: true });
    const xml = await word.file('word/document.xml').async('string');
    assert.equal(xml.split(summary).length - 1, 1);
    assert.equal([...xml.matchAll(/<w:pageBreakBefore\/>/g)].length, pageCount - 1);
    if (!titles.length) assert.equal([...xml.matchAll(/<w:tbl>/g)].length, calendarPages);

    await service.exportSchedule(input, 'pdf', 'en', exportOptions);
    const pdf = Buffer.from(await downloads.at(-1).blob.arrayBuffer()).toString('latin1');
    assert.equal([...pdf.matchAll(/\/Type\s*\/Page\b/g)].length, pageCount);
  }
});

test('week calendar follows the timetable cycle and computes the reference semester without gaps or reversed dates', () => {
  const input = { ...schedule(), starting_week: '2026-08-31T12:00:00', repeat: 2 };
  assert.equal(exportsUtil.buildScheduleExport(input, 'uk').weekCalendar, null);
  const calendar = exportsUtil.buildScheduleExport(input, 'uk', {
    includeWeekCalendar: true, calendarFrom: '2026-09-02', calendarTo: '2026-12-13', selectedWeeks: [2],
  }).weekCalendar;
  assert.equal(calendar.rows.length, 15);
  assert.deepEqual(calendar.rows.map(row => [row.from, row.to, row.week]).slice(0, 3), [
    ['2026-09-02', '2026-09-06', 1], ['2026-09-07', '2026-09-13', 2], ['2026-09-14', '2026-09-20', 1],
  ]);
  assert.deepEqual(calendar.rows.slice(-4).map(row => [row.from, row.to, row.week]), [
    ['2026-11-16', '2026-11-22', 2], ['2026-11-23', '2026-11-29', 1],
    ['2026-11-30', '2026-12-06', 2], ['2026-12-07', '2026-12-13', 1],
  ]);
  assert.match(calendar.selectionNote, /весь цикл/);
  assert.match(calendar.rows[0].period, /2026/);
  assert.match(calendar.description, /31 серпня 2026/);
  assert.equal(calendar.columns[2], 'Тиждень циклу');
});

test('calendar respects non-Monday cycle boundaries, dates before the anchor, one-week cycles and year changes', () => {
  const input = { starting_week: '2026-09-02T12:00:00', repeat: 3 };
  const calendar = exportsUtil.buildScheduleWeekCalendar(input, 'en', { includeWeekCalendar: true, calendarFrom: '2026-09-01', calendarTo: '2026-09-17' });
  assert.deepEqual(calendar.rows.map(row => [row.from, row.to, row.week]), [
    ['2026-09-01', '2026-09-01', 3], ['2026-09-02', '2026-09-08', 1],
    ['2026-09-09', '2026-09-15', 2], ['2026-09-16', '2026-09-17', 3],
  ]);
  assert.equal(calendar.title, 'Week calendar');
  const single = exportsUtil.buildScheduleWeekCalendar({ starting_week: '2026-12-28T12:00:00', repeat: 1 }, 'en', {
    includeWeekCalendar: true, calendarFrom: '2026-12-30', calendarTo: '2027-01-10',
  });
  assert.deepEqual(single.rows.map(row => [row.from, row.to, row.week]), [['2026-12-30', '2027-01-03', 1], ['2027-01-04', '2027-01-10', 1]]);
  assert.match(single.rows[0].period, /2026.*2027/);
  const daylightSaving = exportsUtil.buildScheduleWeekCalendar({ starting_week: '2026-10-12T12:00:00', repeat: 2 }, 'uk', {
    includeWeekCalendar: true, calendarFrom: '2026-10-19', calendarTo: '2026-11-08',
  });
  assert.deepEqual(daylightSaving.rows.map(row => [row.from, row.to, row.week]), [
    ['2026-10-19', '2026-10-25', 2], ['2026-10-26', '2026-11-01', 1], ['2026-11-02', '2026-11-08', 2],
  ]);
});

test('calendar presets preserve calendar dates and validation rejects impossible or excessive ranges only when enabled', () => {
  const input = { starting_week: '2026-08-31T12:00:00', repeat: 2 };
  assert.deepEqual(exportsUtil.getScheduleExportCalendarRange(input, 4, '2026-09-02'), { calendarFrom: '2026-09-02', calendarTo: '2026-09-29' });
  assert.deepEqual(exportsUtil.getScheduleExportCalendarRange(input, 8, new Date('2026-09-02T12:00:00')), { calendarFrom: '2026-09-02', calendarTo: '2026-10-27' });
  for (const [calendarFrom, calendarTo] of [['2026-02-30', '2026-03-05'], ['2026-09-08', '2026-09-01'], ['2026-01-01', '2027-01-02'], ['bad', '2026-09-01']]) {
    assert.throws(() => exportsUtil.buildScheduleWeekCalendar(input, 'uk', { includeWeekCalendar: true, calendarFrom, calendarTo }), /invalid_week_calendar_range/);
    assert.equal(exportsUtil.buildScheduleWeekCalendar(input, 'uk', { calendarFrom, calendarTo }), null);
  }
  assert.throws(() => exportsUtil.buildScheduleWeekCalendar({ repeat: 2 }, 'en', { includeWeekCalendar: true }), /week_calendar_missing_anchor/);
  const oneDay = exportsUtil.buildScheduleWeekCalendar(input, 'en', { includeWeekCalendar: true, calendarFrom: '2026-09-08', calendarTo: '2026-09-08' });
  assert.equal(oneDay.rows[0].week, 2);
  assert.equal(oneDay.rows[0].from, oneDay.rows[0].to);
  assert.equal(exportsUtil.buildScheduleWeekCalendar(input, 'en', { includeWeekCalendar: true, calendarFrom: '2028-01-01', calendarTo: '2028-12-31' }).rows.at(-1).to, '2028-12-31');
});

test('PDF, Word, native HTML and Excel append the same optional calendar with localised dates and printable tables', async t => {
  const input = { ...combinedSchedule(), starting_week: '2026-08-31T12:00:00' };
  const options = { layout: 'combined', includeWeekCalendar: true, calendarFrom: '2026-09-02', calendarTo: '2026-12-13', color: 'mono' };
  const model = exportsUtil.buildScheduleExport(input, 'en', options);
  const html = exportsUtil.scheduleExportToHtml(model);
  assert.match(html, /class="week week-calendar"/);
  assert.ok(html.lastIndexOf('Week calendar') > html.indexOf('Weeks 1 and 2'));
  assert.doesNotMatch(html, /PRIVATE|Private note|private-file/);
  const word = await JSZip.loadAsync(await environment().exports().createScheduleWordDocument(model), { base64: true });
  const xml = await word.file('word/document.xml').async('string');
  assert.equal((xml.match(/<w:tbl>/g) || []).length, 2);
  assert.equal((xml.match(/<w:tblHeader\/>/g) || []).length, 2);
  assert.ok(xml.lastIndexOf('Week calendar') > xml.indexOf('Weeks 1 and 2'));
  const workbook = await JSZip.loadAsync(await spreadsheetUtil.createScheduleSpreadsheet(model), { base64: true });
  assert.match(await workbook.file('xl/workbook.xml').async('string'), /name="Week calendar" sheetId="2"/);
  assert.match(await workbook.file('xl/worksheets/sheet2.xml').async('string'), /<autoFilter ref="A5:D20"/);
  assert.match(await workbook.file('xl/worksheets/sheet2.xml').async('string'), /<pane ySplit="5"/);
  assert.match(await workbook.file('xl/styles.xml').async('string'), /formatCode="dd.mm.yyyy"/);
  assert.doesNotMatch(await workbook.file('xl/worksheets/sheet2.xml').async('string'), /PRIVATE|Олена|example.org/);
  const web = webExportEnvironment(t);
  await web.service.exportSchedule(input, 'pdf', 'en', options);
  const bytes = Buffer.from(await web.downloads[0].blob.arrayBuffer()).toString('latin1');
  assert.equal((bytes.match(/\/MediaBox \[0 0 841.89 595.28\]/g) || []).length, 2);
  for (const platform of ['android', 'ios']) {
    const env = environment(platform);
    await env.exports().exportSchedule(input, 'pdf', 'en', options);
    assert.match(env.shared.find(item => item.html).html, /class="week week-calendar"/);
  }
});

test('combined Word keeps shared lessons once and separates week variants into labelled rows with active links', async () => {
  const document = exportsUtil.buildScheduleExport(combinedSchedule(), 'uk', { layout: 'combined', shareNotes: true });
  const zip = await JSZip.loadAsync(await environment().exports().createScheduleWordDocument(document), { base64: true });
  const xml = await zip.file('word/document.xml').async('string');
  assert.equal((xml.match(/<w:tbl>/g) || []).length, 1);
  assert.equal((xml.match(/<w:tr>/g) || []).length, 4);
  assert.equal((xml.match(/<w:cantSplit\/>/g) || []).length, 3);
  assert.match(xml, />Тиждень<\/w:t>/);
  assert.match(xml, />1, 2<\/w:t>/);
  assert.match(xml, /Тижні 1 і 2/);
  assert.match(xml, /First week only/);
  assert.match(xml, /Second week only/);
  assert.equal((xml.match(/<w:hyperlink /g) || []).length, 3);
  assert.match(xml, /w:orient="landscape"/);
});

test('combined web PDF and native HTML preserve links and landscape orientation in a single table', async t => {
  const input = combinedSchedule();
  const web = webExportEnvironment(t);
  await web.service.exportSchedule(input, 'pdf', 'en', { layout: 'combined', shareNotes: true });
  const bytes = Buffer.from(await web.downloads[0].blob.arrayBuffer()).toString('latin1');
  assert.equal((bytes.match(/\/MediaBox \[0 0 841.89 595.28\]/g) || []).length, 1);
  assert.equal((bytes.match(/\/URI \(https:\/\/example.org\/class\)/g) || []).length, 3);
  for (const platform of ['android', 'ios']) {
    const env = environment(platform);
    await env.exports().exportSchedule(input, 'pdf', 'uk', { layout: 'combined', shareNotes: true });
    const print = env.shared.find(item => item.html);
    assert.equal(print.orientation, 'landscape');
    assert.equal((print.html.match(/<table /g) || []).length, 1);
    assert.match(print.html, /class="cycle-week">1<\/th>/);
    assert.match(print.html, /class="cycle-week">2<\/th>/);
  }
});

test('export language, selected weeks, and content settings apply across formats', () => {
  const model = exportsUtil.buildScheduleExport(schedule(), 'en', {
    selectedWeeks: [2], shareLocations: false, shareTypes: false, shareTeachers: false,
    shareLinks: false, showNumbers: false, shareNotes: true, layout: 'agenda', paper: 'letter', density: 'large',
  });
  assert.deepEqual(model.weeks.map(week => week.number), [2]);
  assert.equal(model.weeks[0].days[0].title, 'Monday');
  assert.equal(model.settings.orientation, 'portrait');
  assert.equal(model.settings.width, 612);
  assert.equal(model.settings.fontSize, 12);
  for (const output of [exportsUtil.scheduleExportToText(model), exportsUtil.scheduleExportToHtml(model), exportsUtil.scheduleExportToCsv(model)]) {
    assert.doesNotMatch(output, /Тиждень|Week 1|204|Олена|example.org/);
    assert.match(output, /Private note/);
    assert.match(output, /Математика/);
  }
  assert.deepEqual(model.csvColumns.map(column => column.key), ['week_column', 'day', 'start', 'end', 'subject', 'notes']);
  assert.throws(() => exportsUtil.buildScheduleExport(schedule(), 'uk', { selectedWeeks: [] }), /no_export_weeks/);
});

test('PDF and Word retain page size and orientation for automatic and explicit layouts', async t => {
  const web = webExportEnvironment(t);
  for (const [paper, portraitSize] of [['a4', [595.28, 841.89]], ['letter', [612, 792]]]) {
    for (const layout of ['grid', 'combined', 'agenda']) {
      for (const orientation of ['auto', 'portrait', 'landscape']) {
        await t.test(`${paper}, ${layout}, ${orientation}`, async () => {
          const resolved = orientation === 'auto' ? layout === 'agenda' ? 'portrait' : 'landscape' : orientation;
          const [width, height] = resolved === 'landscape' ? [...portraitSize].reverse() : portraitSize;
          const options = { paper, layout, orientation };
          const model = exportsUtil.buildScheduleExport(schedule(), 'uk', options);
          assert.equal(model.settings.orientation, resolved);
          assert.equal(model.settings.width, width);
          assert.equal(model.settings.height, height);
          const pageRule = `@page { size: ${width}pt ${height}pt;`;
          await web.service.exportSchedule(schedule(), 'pdf', 'uk', options);
          const downloaded = web.downloads.at(-1);
          assert.equal(downloaded.blob.type, 'application/pdf');
          const pdf = Buffer.from(await downloaded.blob.arrayBuffer()).toString('latin1');
          assert.match(pdf, /^%PDF-/);
          const pages = [...pdf.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)];
          assert.ok(pages.length >= (layout === 'combined' ? 1 : 2));
          for (const page of pages) {
            assert.equal(Number(page[1]), width);
            assert.equal(Number(page[2]), height);
          }
          assert.doesNotMatch(pdf, /\/Rotate (90|180|270)/);
          assert.match(pdf, /\/Subtype \/Link/);
          assert.match(pdf, /\/URI \(https:\/\/example.org\/class\)/);
          for (const platform of ['android', 'ios']) {
            const env = environment(platform);
            await env.exports().exportSchedule(schedule(), 'pdf', 'uk', options);
            const printed = env.shared.find(item => item.html);
            assert.ok(printed.html.includes(pageRule));
            assert.equal(printed.orientation, resolved);
            assert.equal(printed.width, Math.round(width));
            assert.equal(printed.height, Math.round(height));
          }
          const zip = await JSZip.loadAsync(await web.service.createScheduleWordDocument(model), { base64: true });
          const xml = await zip.file('word/document.xml').async('string');
          const pageSize = xml.match(/<w:pgSz\b[^>]*\/>/)[0];
          assert.ok(pageSize.includes(`w:w="${Math.round(width * 20)}"`));
          assert.ok(pageSize.includes(`w:h="${Math.round(height * 20)}"`));
          assert.ok(pageSize.includes(`w:orient="${resolved}"`));
        });
      }
    }
  }
  assert.equal(web.downloads.length, 18);
});

test('browser PDF generation errors propagate without opening a print fallback', async () => {
  const failure = new Error('PDF generation failed');
  const service = load('src/services/schedulePdfService.web.js', {
    'pdfmake/build/pdfmake': { addVirtualFileSystem() {}, createPdf: () => ({ getBuffer: async () => { throw failure; } }) },
    'pdfmake/build/vfs_fonts': {}, '../utils/scheduleExport': exportsUtil, '../utils/i18n': i18n, '../config/documentBranding': documentBranding,
    './fileSharingService': { downloadWebFile() { assert.fail('A failed export must not download a file'); } },
  });
  await assert.rejects(service.exportSchedulePdf(exportsUtil.buildScheduleExport(schedule(), 'uk'), 'schedule.pdf'), error => error === failure);
});

test('PDF, HTML, Word, and Excel embed the same colored or monochrome PlanIt. wordmark', async () => {
  let definition;
  const pdfService = load('src/services/schedulePdfService.web.js', {
    'pdfmake/build/pdfmake': { addVirtualFileSystem() {}, createPdf: value => {
      definition = value;
      return { getBuffer: async () => new Uint8Array() };
    } },
    'pdfmake/build/vfs_fonts': {}, '../utils/scheduleExport': exportsUtil, '../utils/i18n': i18n,
    '../config/documentBranding': documentBranding, './fileSharingService': {},
  });
  for (const color of ['accent', 'mono']) {
    const model = exportsUtil.buildScheduleExport(schedule(), 'uk', { color });
    const brand = documentBranding.getDocumentBranding(color === 'accent');
    const image = Buffer.from(brand.base64, 'base64');
    assert.equal(brand.name, 'PlanIt.');
    assert.equal(brand.color, color === 'accent' ? '3EF7D2' : '000000');
    const html = exportsUtil.scheduleExportToHtml(model);
    assert.ok(html.includes(`src="${brand.image}" alt="PlanIt."`));
    assert.match(html, /img-src data:/);
    await pdfService.createSchedulePdfDocument(model);
    assert.equal(definition.content[0].columns[1].image, brand.image);
    assert.equal(definition.footer(1, 2).columns.some(column => column.image), false);
    assert.equal(definition.info.creator, 'PlanIt.');
    const word = await JSZip.loadAsync(await environment().exports().createScheduleWordDocument(model), { base64: true });
    const pictures = word.file(/^word\/media\/.*\.png$/);
    assert.ok(pictures.length > 0);
    for (const picture of pictures) assert.deepEqual(await picture.async('nodebuffer'), image);
    assert.match(await word.file('word/document.xml').async('string'), /descr="PlanIt\."/);
    const workbook = await JSZip.loadAsync(await spreadsheetUtil.createScheduleSpreadsheet(model), { base64: true });
    assert.deepEqual(await workbook.file('xl/media/planit-wordmark.png').async('nodebuffer'), image);
    assert.match(await workbook.file('xl/drawings/drawing1.xml').async('string'), /descr="PlanIt\."/);
    assert.match(await workbook.file('xl/worksheets/sheet1.xml').async('string'), /<drawing r:id="brandLogo"/);
    if (color === 'mono') assert.doesNotMatch(await workbook.file('xl/styles.xml').async('string'), /176B78|086A85|F0F5F7/);
  }
});

test('unbranded exports omit the logo and filename prefix while keeping the calendar and links', async t => {
  const web = webExportEnvironment(t);
  const input = { ...schedule(), starting_week: '2026-08-31T12:00:00' };
  const options = { showBranding: false, showClassCount: false, margins: 'wide', includeWeekCalendar: true };
  const model = exportsUtil.buildScheduleExport(input, 'en', options);
  const html = exportsUtil.scheduleExportToHtml(model);
  assert.doesNotMatch(html, /<img|\d+ classes<\/span>/);
  assert.match(html, /margin: 40pt 48pt 44pt/);
  assert.match(html, /Week calendar/);
  for (const format of ['pdf', 'docx', 'xlsx']) {
    await web.service.exportSchedule(input, format, 'en', options);
    assert.equal(web.downloads.at(-1).name.startsWith('PlanIt-'), false);
    assert.equal(web.downloads.at(-1).name.endsWith('.' + format), true);
  }
  const [pdf, word, excel] = await Promise.all(web.downloads.map(({ blob }) => blob.arrayBuffer()));
  const pdfBytes = Buffer.from(pdf).toString('latin1');
  assert.match(pdfBytes, /^%PDF-/);
  assert.doesNotMatch(pdfBytes, /\/Subtype \/Image/);
  const wordZip = await JSZip.loadAsync(word);
  assert.equal(wordZip.file(/^word\/media\/.+\.png$/).length, 0);
  const body = await wordZip.file('word/document.xml').async('string');
  assert.match(body, /w:top="800"[^>]*w:right="960"[^>]*w:bottom="880"[^>]*w:left="960"/);
  assert.doesNotMatch(body, /\d+ classes<\/w:t>/);
  assert.match(body, /Week calendar/);
  const workbook = await JSZip.loadAsync(excel);
  assert.equal(workbook.file('xl/media/planit-wordmark.png'), null);
  assert.equal(workbook.file('xl/drawings/drawing1.xml'), null);
  assert.ok(workbook.file('xl/worksheets/sheet2.xml'));
  const sheet = await workbook.file('xl/worksheets/sheet1.xml').async('string');
  assert.doesNotMatch(sheet, /<drawing/);
  assert.match(sheet, /<hyperlink /);
  assert.match(await workbook.file('xl/worksheets/_rels/sheet1.xml.rels').async('string'), /https:\/\/example\.org\/class/);
});

test('direct PDF follows language, privacy, and week selection without leaking source data', async () => {
  let definition;
  const service = load('src/services/schedulePdfService.web.js', {
    'pdfmake/build/pdfmake': { addVirtualFileSystem() {}, createPdf: value => {
      definition = value;
      return { getBuffer: async () => new Uint8Array() };
    } },
    'pdfmake/build/vfs_fonts': {}, '../utils/scheduleExport': exportsUtil, '../utils/i18n': i18n, '../config/documentBranding': documentBranding, './fileSharingService': {},
  });
  const model = exportsUtil.buildScheduleExport(schedule(), 'en', {
    selectedWeeks: [2], shareTeachers: false, shareLinks: false, shareLocations: false, shareNotes: false,
  });
  await service.createSchedulePdfDocument(model);
  const content = JSON.stringify(definition.content);
  assert.match(content, /Week 2|Monday/);
  assert.match(content, /Математика/);
  assert.doesNotMatch(content, /Week 1|Тиждень|Олена|204|example.org|PRIVATE|Private note|private-file/);
});

test('long PDF notes have an internal destination and do not displace lesson links', async () => {
  const env = environment('web');
  const service = env.mocks['./schedulePdfService'];
  const input = schedule();
  input.subjects[0].note = 'Довга нотатка '.repeat(500) + 'Кінець нотатки';
  for (const layout of ['grid', 'agenda']) {
    const model = exportsUtil.buildScheduleExport(input, 'uk', { layout, shareNotes: true });
    const bytes = await service.createSchedulePdfDocument(model);
    const pdf = Buffer.from(bytes).toString('latin1');
    assert.match(pdf, /\/Dests/);
    assert.match(pdf, /note-1/);
    const expectedLinks = model.weeks.flatMap(week => week.days.flatMap(day => day.lessons.flatMap(lesson => lesson.links))).length;
    assert.equal([...pdf.matchAll(/\/URI \(https:\/\/example.org\/class\)/g)].length, expectedLinks);
  }
});

test('full PDF addresses wrap within the page and retain their complete clickable destinations', async t => {
  const service = environment('web').mocks['./schedulePdfService'];
  const input = schedule();
  const urls = [
    'https://us04web.zoom.us/j/6635209883?pwd=K0NCS0hrZnI4d3U1RExUWlVTbVNQQT09',
    'https://example.org/' + 'LongResourceToken'.repeat(20) + '?key=' + 'Ab9'.repeat(40),
  ];
  input.links = [];
  input.schedule = Array.from({ length: 7 }, (_, day) => {
    const links = urls.map((url, index) => ({ id: `link-${day}-${index}`, url: `${url}&day=${day}` }));
    input.links.push(...links);
    const lesson = { subjectId: 's', links: links.map(link => link.id) };
    return { week1: [lesson], week2: [lesson] };
  });
  const secondWeekLinks = input.links.slice(0, 2).map(link => ({ id: link.id + '-week2', url: link.url + '&week=2' }));
  input.links.push(...secondWeekLinks);
  input.schedule[0].week2 = [{ subjectId: 's', links: secondWeekLinks.map(link => link.id) }];
  for (const layout of ['grid', 'combined', 'agenda']) {
    for (const orientation of ['portrait', 'landscape']) {
      await t.test(`${layout}, ${orientation}`, async () => {
        const model = exportsUtil.buildScheduleExport(input, 'uk', { layout, orientation, linkStyle: 'full', density: 'compact' });
        const pdf = Buffer.from(await service.createSchedulePdfDocument(model)).toString('latin1');
        const annotations = [...pdf.matchAll(/\/Subtype \/Link\s[\s\S]*?\/Rect \[([^\]]+)\]/g)];
        assert.ok(annotations.length > 0);
        assert.deepEqual(new Set([...pdf.matchAll(/\/URI \(([^)]*)\)/g)].map(item => item[1])), new Set(input.links.map(link => link.url)));
        for (const annotation of annotations) {
          const [left, bottom, right, top] = annotation[1].trim().split(/\s+/).map(Number);
          assert.ok(left >= 34 && right <= model.settings.width - 34 + 0.01,
            `Link extends beyond the printable page: ${left}–${right}`);
          assert.ok(bottom >= 32 && top <= model.settings.height - 28 + 0.01);
        }
      });
    }
  }
});

test('weekly grid aligns actual time ranges and keeps duplicate and custom-time lessons', () => {
  const input = schedule();
  input.schedule.push({ week1: [{ subjectId: 's', timeMode: 'slot', slotNumber: 2 }, { subjectId: 's', timeMode: 'slot', slotNumber: 2 }] });
  const week = exportsUtil.buildScheduleExport(input, 'uk').weeks[0];
  const rows = exportsUtil.getScheduleExportRows(week);
  assert.deepEqual(rows.map(row => row.start), ['07:00', '09:25']);
  assert.deepEqual(rows[1].cells.map(cell => cell.lessons.length), [1, 2]);
  assert.equal(rows.flatMap(row => row.cells.flatMap(cell => cell.lessons)).length, 4);
});

const longClassSchedule = () => {
  const own = (startTime, endTime, extra) => ({ subjectId: 'lab', timeMode: 'custom', startTime, endTime, ...extra });
  const slot = slotNumber => ({ subjectId: 's', timeMode: 'slot', slotNumber });
  const input = schedule();
  input.subjects = [{ id: 's', name: 'Математика' }, { id: 'lab', name: 'Лабораторна' }];
  input.schedule = [
    { week1: [own('08:45', '10:30')], week2: [own('08:45', '10:30')] },
    { week1: [slot(1), slot(2), own('08:30', '09:15')], week2: [slot(1), slot(2)] },
    { week1: [own('23:00', '00:30')], week2: [] },
  ];
  return input;
};

test('a class longer than its slot takes every row it lasts through and keeps its own time', async () => {
  const document = exportsUtil.buildScheduleExport(longClassSchedule(), 'uk', { layout: 'grid' });
  const rows = exportsUtil.getScheduleExportRows(document.weeks[0]);
  assert.deepEqual(rows.map(row => [row.start, row.end]), [['08:30', '09:15'], ['09:25', '10:55'], ['23:00', '00:30']],
    'the slots make the rows, and a class at a time of its own gets one only where no slot is');
  const titles = lessons => lessons.map(lesson => lesson.title);
  assert.deepEqual(rows.map(row => row.cells.map(cell => [titles(cell.lessons), titles(cell.continued)])), [
    [[['Лабораторна'], []], [['Математика', 'Лабораторна'], []], [[], []]],
    [[[], ['Лабораторна']], [['Математика'], []], [[], []]],
    [[[], []], [[], []], [['Лабораторна'], []]],
  ]);
  const html = exportsUtil.scheduleExportToHtml(document);
  assert.match(html, /Лабораторна<\/div>\s*<div class="own-time">08:45 – 10:30<\/div>/);
  assert.match(html, /<div class="lesson continued"><div>Лабораторна<\/div><div class="own-time">до 10:30<\/div>/);
  assert.doesNotMatch(html, /own-time">(08:30 – 09:15|23:00 – 00:30)/, 'the row already says it');
  const word = await JSZip.loadAsync(await environment().exports().createScheduleWordDocument(document), { base64: true });
  const xml = await word.file('word/document.xml').async('string');
  assert.match(xml, />08:45 – 10:30<\/w:t>/);
  assert.match(xml, />до 10:30<\/w:t>/);
});

test('combined weeks continue a long class only in the week that has it, and merged cells keep their height in PDF', async () => {
  const input = longClassSchedule();
  input.schedule[0].week2 = [];
  const document = exportsUtil.buildScheduleExport(input, 'uk', { layout: 'combined' });
  const rows = exportsUtil.getScheduleExportCombinedRows(exportsUtil.getScheduleExportContent(document).sections[0]);
  assert.deepEqual(rows.slice(2, 4).map(row => [row.start, row.weeks, row.cells[0].lessons.length, row.cells[0].continued.length]),
    [['09:25', [1], 0, 1], ['09:25', [2], 0, 0]]);
  let definition;
  await load('src/services/schedulePdfService.web.js', {
    'pdfmake/build/pdfmake': { addVirtualFileSystem() {}, createPdf: value => { definition = value; return { getBuffer: async () => new Uint8Array() }; } },
    'pdfmake/build/vfs_fonts': {}, '../utils/scheduleExport': exportsUtil, '../utils/i18n': i18n,
    '../config/documentBranding': documentBranding, './fileSharingService': {},
  }).createSchedulePdfDocument(document);
  const { table } = definition.content.find(item => item.table);
  assert.equal(table.dontBreakRows, true);
  assert.ok(table.body.every(([group]) => group.table.dontBreakRows === false));
  assert.match(JSON.stringify(table.body[2][0].table.body[0][2]), /до 10:30/);
  assert.equal(table.body[2][0].table.body[1][2].text, '—');
});

test('PDF markup and Word contain active links with short labels and safe destinations', async () => {
  const input = schedule();
  input.links[0] = { id: 'link', label: 'Join <class>', url: 'https://example.org/class?a=1&b=2' };
  const model = exportsUtil.buildScheduleExport(input, 'uk');
  const html = exportsUtil.scheduleExportToHtml(model);
  assert.match(html, /<a href="https:\/\/example.org\/class\?a=1&amp;b=2">Join &lt;class&gt;<\/a>/);
  assert.doesNotMatch(html, />https:\/\/example.org/);
  const full = exportsUtil.scheduleExportToHtml(exportsUtil.buildScheduleExport(input, 'uk', { linkStyle: 'full' }));
  assert.match(full, />https:\/\/example.org/);
  const zip = await JSZip.loadAsync(await environment().exports().createScheduleWordDocument(model), { base64: true });
  const xml = await zip.file('word/document.xml').async('string');
  const relations = await zip.file('word/_rels/document.xml.rels').async('string');
  assert.match(xml, /<w:hyperlink /);
  assert.match(xml, /Join &lt;class&gt;/);
  assert.match(relations, /Target="https:\/\/example.org\/class\?a=1&amp;b=2" TargetMode="External"/);
  assert.match(xml, /w:w="16838" w:h="11906"/);
  input.links[0].url = 'javascript:alert(1)';
  assert.equal(exportsUtil.buildScheduleExport(input, 'uk').weeks[0].days[0].lessons[1].links.length, 0);
});

test('CSV has independent data columns and supports all selectable separators', () => {
  for (const [csvSeparator, separator] of [['comma', ','], ['semicolon', ';'], ['tab', '\t']]) {
    const model = exportsUtil.buildScheduleExport(schedule(), 'en', { csvSeparator });
    const csv = exportsUtil.scheduleExportToCsv(model);
    assert.match(csv, /"Start"/);
    assert.ok(csv.includes('"Start"' + separator + '"End"'));
    assert.ok(csv.includes('"09:25"' + separator + '"10:55"'));
    assert.equal(model.csvColumns.some(column => column.key === 'notes'), false);
    assert.match(csv, /"https:\/\/example.org\/class"/);
  }
});

test('Excel workbook stores typed times, safe text, filters, frozen headers, and one hyperlink per resource', async () => {
  const input = schedule();
  input.subjects[0].name = '=2+2';
  input.subjects[0].links.push('second');
  input.links.push({ id: 'second', url: 'https://example.org/second?a=1&b=2', label: 'Second class' });
  const model = exportsUtil.buildScheduleExport(input, 'uk');
  const zip = await JSZip.loadAsync(await spreadsheetUtil.createScheduleSpreadsheet(model), { base64: true });
  const xml = await zip.file('xl/worksheets/sheet1.xml').async('string');
  const relations = await zip.file('xl/worksheets/_rels/sheet1.xml.rels').async('string');
  const styles = await zip.file('xl/styles.xml').async('string');
  assert.match(xml, /<pane ySplit="4" topLeftCell="A5"/);
  assert.match(xml, /<autoFilter ref="A4:K7"/);
  assert.match(xml, /t="inlineStr"><is><t xml:space="preserve">=2\+2<\/t>/);
  assert.doesNotMatch(xml, /<f[ >]/);
  assert.match(xml, /<c r="C5" s="5"><v>0.2916666666666667<\/v>/);
  assert.equal((xml.match(/<hyperlink /g) || []).length, 4);
  assert.match(relations, /second\?a=1&amp;b=2/);
  assert.match(styles, /formatCode="hh:mm"/);
  const privateZip = await JSZip.loadAsync(await spreadsheetUtil.createScheduleSpreadsheet(exportsUtil.buildScheduleExport(input, 'en', { shareLinks: false, shareTeachers: false })), { base64: true });
  assert.doesNotMatch(await privateZip.file('xl/worksheets/_rels/sheet1.xml.rels').async('string'), /\/hyperlink/);
  assert.doesNotMatch(await privateZip.file('xl/worksheets/sheet1.xml').async('string'), /Олена|example.org|PRIVATE/);
});

test('study blocks open native calendar editors and fall back to iCalendar when no editor is available', async t => {
  const event = ['Review', Date.UTC(2026, 11, 14, 9), Date.UTC(2026, 11, 14, 10)];
  const android = environment('android');
  assert.equal(await android.exports().openPlanEvent(...event), true);
  assert.deepEqual(android.shared, [['android.intent.action.INSERT', {
    data: 'content://com.android.calendar/events', extra: { title: event[0], beginTime: event[1], endTime: event[2] },
  }]]);
  const ios = environment('ios');
  const openCalendarEvent = t.mock.fn(async () => true);
  const module = { openCalendarEvent };
  ios.mocks.expo = { requireOptionalNativeModule: name => name === 'PlanItWidget' ? module : null };
  const service = ios.exports();
  assert.equal(await service.openPlanEvent(...event), true);
  assert.deepEqual(openCalendarEvent.mock.calls[0].arguments, event);
  delete module.openCalendarEvent;
  assert.equal(await service.openPlanEvent(...event), false);
  const content = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n';
  await service.exportPlanCalendar(content);
  assert.equal(ios.shared[0].options.mimeType, 'text/calendar');
  assert.equal(ios.shared[0].bytes.toString(), content);
  const web = webExportEnvironment(t);
  assert.equal(await web.service.openPlanEvent(...event), false);
  await web.service.exportPlanCalendar(content);
  assert.equal(web.downloads[0].name, 'PlanIt.ics');
  assert.equal(await web.downloads[0].blob.text(), content);
});

test('native exports retain shared files for receivers and remove expired export caches', async () => {
  const env = environment();
  const service = env.exports();
  const expired = 'file:///cache/file-shares/' + (Date.now() - 25 * 60 * 60 * 1000) + '-expired/file.pdf';
  env.files.set(expired, Buffer.from('old export'));
  for (const format of ['pdf', 'docx', 'xlsx', 'csv', 'text']) await service.exportSchedule(schedule(), format, 'uk', { shareNotes: false });
  const fileShares = env.shared.filter(item => item.uri);
  assert.deepEqual(fileShares.map(item => item.options.mimeType), ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv']);
  assert.equal(fileShares.every(item => item.bytes?.length > 0), true);
  assert.equal(env.files.has(expired), false);
  assert.equal(env.files.has('file:///cache/print.pdf'), false);
  assert.equal(fileShares.every(item => env.files.has(item.uri)), true);
  assert.match(env.shared.find(item => item.html).html, /Математика/);
  assert.ok(env.shared.find(item => item.html).width > env.shared.find(item => item.html).height);
  assert.match(env.shared.find(item => item.message).message, /Математика/);
});

test('schedule transfers retain file metadata when the destination library is empty', async () => {
  const env = environment();
  const service = env.attachments();
  const [file] = await service.storeAttachmentDrafts([nativeDraft(env)]);
  const source = schedule();
  source.subjects[0].attachments = [service.createAttachmentReference(file)];
  const transferred = service.resolveScheduleAttachments(source, [file]);
  const [attachment] = service.resolveAttachmentList(transferred.subjects[0].attachments, []);
  assert.equal((await service.getAttachmentCacheState(attachment)).status, 'local');
  assert.equal(service.getScheduleAttachmentFiles(transferred)[0].id, file.id);
});

test('deferred cleanup recognizes legacy attachment paths and unresolved file references', () => {
  const service = environment().attachments();
  const storagePath = 'users/account/attachments/file/first/document.pdf';
  const newerPath = 'users/account/attachments/file/second/document.pdf';
  const intent = { storagePath };
  const draft = {
    global: { fileLibrary: [{ id: 'file', storagePath: newerPath }] },
    schedules: [{ tasks: [{ attachments: [{ fileId: 'file', storagePath }] }] }],
  };
  assert.equal(service.isCloudAttachmentReferenced(draft, intent), true);

  draft.schedules[0].tasks[0].attachments = [{ fileId: 'file' }];
  assert.equal(service.isCloudAttachmentReferenced(draft, intent), false);
  draft.global.fileLibrary = [];
  assert.equal(service.isCloudAttachmentReferenced(draft, intent), true);
  assert.equal(service.isCloudAttachmentReferenced(draft, { fileId: 'file' }), true);
  assert.equal(service.isCloudAttachmentReferenced(draft, { storagePath: { bad: 'path' } }), false);
  assert.equal(service.isCloudAttachmentReferenced(draft, { storagePath: newerPath, fileId: 'different-id' }), false);

  draft.global.fileLibrary = [{ id: 'file', storageMode: 'local' }];
  assert.equal(service.isCloudAttachmentReferenced(draft, intent), false);
});

test('deleting a task clears its own cached files and preserves both library reference formats', () => {
  const inline = { id: 'inline' };
  const task = { id: 'task', attachments: [inline, { fileId: 'shared' }, { libraryId: 'legacy' }] };
  let data = { schedules: [{ id: 'schedule', tasks: [task] }] };
  const cleared = [];
  const { normalizeAttachmentDraftList } = environment().attachments();
  const { default: useTaskActions } = load('src/hooks/useTaskActions.js', {
    react: { useCallback: callback => callback },
    '../context/ScheduleProvider': { useScheduleActions: () => ({ setData: update => { data = update(data); } }) },
    '../services/attachmentService': {
      normalizeAttachmentDraftList,
      deleteLocalAttachmentCaches: async attachments => { cleared.push(...attachments); },
    },
  });
  useTaskActions().deleteTask('schedule', task);
  assert.deepEqual(data.schedules[0].tasks, []);
  assert.deepEqual(cleared, [inline]);
});

for (const platform of ['android', 'ios', 'web']) {
  test(platform + ': deleting a task keeps offline files referenced by classes, other tasks or the library', async t => {
    if (platform === 'web') {
      const original = global.indexedDB;
      global.indexedDB = new IDBFactory();
      t.after(() => { global.indexedDB = original; });
    }
    const env = environment(platform);
    const service = env.attachments();
    t.after(() => service.releaseAttachmentObjectUrls());
    const drafts = ['dated', 'regular', 'other', 'library', 'trash', 'unique'].map(id => platform === 'web'
      ? { id, name: id + '.pdf', size: 3, file: new Blob(['pdf']) }
      : nativeDraft(env, id));
    const files = (await service.storeAttachmentDrafts(drafts)).map(({ fileId, localUri, ...file }) => file);
    const [dated, regular, other, library, trash, unique] = files;
    const task = { id: 'task', attachments: files };
    const second = {
      id: 'second',
      dateLessons: [{ date: '2026-12-27', lessons: [{ attachments: [{ ...dated, id: 'copy' }] }] }],
      schedule: [{ week1: [{ attachments: [{ ...regular, id: 'regular-copy' }] }] }],
      tasks: [{ id: 'another-task', attachments: [{ libraryId: other.id }] }],
    };
    let data = {
      global: { fileLibrary: [library] },
      schedules: [{ id: 'first', tasks: [task] }, second,
        { id: 'trash', isDeleted: true, subjects: [{ attachments: [{ fileId: trash.id }] }] }],
    };
    let cleanup;
    const { default: useTaskActions } = load('src/hooks/useTaskActions.js', {
      react: { useCallback: callback => callback },
      '../context/ScheduleProvider': { useScheduleActions: () => ({ setData: update => { data = update(data); } }) },
      '../services/attachmentService': { ...service, deleteLocalAttachmentCaches: (...args) => {
        cleanup = service.deleteLocalAttachmentCaches(...args);
        return cleanup;
      } },
    });
    useTaskActions().deleteTask('first', task);
    await cleanup;
    assert.deepEqual(data.schedules[0].tasks, []);
    assert.equal(data.schedules[1], second);
    service.setAttachmentNetworkAvailable(false);
    for (const file of [dated, regular, other, library, trash]) {
      assert.equal((await service.ensureLocalAttachment(file)).cacheState, 'local', file.id);
    }
    await assert.rejects(service.ensureLocalAttachment(unique), { attachmentCode: 'local_missing' });
    await service.deleteLocalAttachmentCaches([dated]);
    await assert.rejects(service.ensureLocalAttachment(dated), { attachmentCode: 'local_missing' });
  });
}

async function verifyLocalLessonDeletion(t, mode) {
  const env = environment('android');
  const service = env.attachments();
  t.after(() => service.releaseAttachmentObjectUrls());
  const [{ fileId, localUri, ...file }] = await service.storeAttachmentDrafts([nativeDraft(env, 'notes')]);
  env.files.delete('file:///picker/notes.pdf');
  const date = mode === 'dated' ? new Date(2026, 10, 2) : undefined;
  const lesson = { subjectId: 'math', timeMode: 'slot', slotNumber: 1, attachments: [file] };
  if (mode === 'alias' || mode === 'occurrence') lesson.recurrence = { id: 'series', mode: 'all' };
  const second = { ...lesson };
  if (mode === 'alias') second.attachments = [{ ...file, id: 'copy' }];
  if (mode === 'occurrence') delete second.attachments;
  const before = { id: 'main', repeat: 2, subjects: [{ id: 'math', name: 'Math' }],
    start_time: '09:00', duration: 45, slotDurations: [45],
    schedule: [date ? { week1: [], week2: [] } : { week1: [lesson], week2: [second] }],
    ...(date && { dateLessons: [{ date: '2026-11-02', lessons: [lesson] }] }) };
  let current = before, settings = {}, cleanup;
  const mocks = {
    'expo-crypto': { randomUUID },
    react: { useCallback: callback => callback },
    '../context/ScheduleProvider': {
      useScheduleData: () => ({ schedule: current, lang: 'en' }),
      useScheduleActions: () => ({
        setScheduleDraft: update => {
          current = update(current);
          return { schedules: [current], global: settings };
        },
        setGlobalDraft: update => { settings = update(settings); },
      }),
    },
    '../context/AppDialogContext': { useAppDialog: () => ({
      choose: async () => mode === 'occurrence' ? 'occurrence' : 'series', confirm: async () => true,
    }) },
    '../services/attachmentService': { ...service, deleteLocalAttachmentCaches: (...args) => {
      cleanup = service.deleteLocalAttachmentCaches(...args);
      return cleanup;
    } },
    '../utils/haptics': { triggerHaptic() {} },
  };
  const recorded = [];
  const remove = load('src/hooks/useLessonDeletion.js', mocks).default((...args) => recorded.push(args));
  const { undoLessonMove } = load('src/utils/scheduleLessonMove.js', mocks);
  assert.equal(await remove({ index: 0, subjectId: 'math', data: lesson }, 0, 1, date), true);
  await cleanup;
  assert.equal(recorded.length, 1);
  const [source, change] = recorded[0];
  assert.equal(source, before);
  assert.equal(change.after, current);
  assert.equal(change.text, i18n.t('schedule.scope.deleted', 'en'));
  assert.deepEqual(change.requiredFiles[0], { id: file.id, cacheKey: file.cacheKey });
  if (mode === 'alias') assert.deepEqual(change.requiredFiles[1], { id: 'copy', cacheKey: file.cacheKey });
  if (date) assert.equal(current.dateLessons[0].lessons[0], null);
  else if (mode === 'occurrence') {
    assert.equal(current.schedule[0].week1.length, 0);
    assert.equal(current.schedule[0].week2.length, 1);
  } else assert.deepEqual(current.schedule[0], { week1: [], week2: [] });
  const restored = undoLessonMove(current, { before: source, ...change });
  service.setAttachmentNetworkAvailable(false);
  const [restoredFile] = (date ? restored.dateLessons[0].lessons[0] : restored.schedule[0].week1[0]).attachments;
  assert.equal((await service.ensureLocalAttachment(restoredFile)).cacheState, 'local');
  if (mode === 'alias') assert.equal((await service.ensureLocalAttachment(restored.schedule[0].week2[0].attachments[0])).cacheState, 'local');
  assert.equal(settings.fileLibrary.length, 1);
  assert.equal(settings.fileLibrary[0].cacheKey, restoredFile.cacheKey);
  assert.equal(settings.fileLibrary[0].localUri, undefined);
  assert.equal(settings.fileLibrary[0].storageMode, 'local');
}

test('undoing deletion of a legacy series keeps the original local-only file readable', t => verifyLocalLessonDeletion(t, 'series'));
test('deleting a series with two IDs for the same local file keeps one copy in the library', t => verifyLocalLessonDeletion(t, 'alias'));
test('deleting a single week preserves its only local file for undo', t => verifyLocalLessonDeletion(t, 'occurrence'));
test('deleting a one-time class preserves its only local file for undo', t => verifyLocalLessonDeletion(t, 'dated'));

test('an unresolved reference to one removed alias preserves every copy sharing its cache key', async () => {
  const env = environment();
  const service = env.attachments();
  const [source] = await service.storeAttachmentDrafts([nativeDraft(env)]);
  const first = { id: 'one', cacheKey: source.cacheKey, name: source.name, storageMode: 'local' };
  const alias = { ...first, id: 'two' };
  await service.deleteLocalAttachmentCaches([first, alias], {
    schedules: [{ tasks: [{ attachments: [{ fileId: alias.id }] }] }],
  });
  assert.equal((await service.getAttachmentCacheState(source)).status, 'local');
});

test('a pending task move or deletion cannot remove the source attachments after the schedule goes to trash', () => {
  const service = environment().attachments();
  const task = { id: 'task', text: 'Read', attachments: [{ id: 'original', storageMode: 'local' }] };
  const original = { schedules: [{ id: 'first', isDeleted: true, tasks: [task] }, { id: 'second', tasks: [] }] };
  let data = original;
  let cleared = false;
  const actions = load('src/hooks/useTaskActions.js', {
    react: { useCallback: callback => callback },
    '../context/ScheduleProvider': { useScheduleActions: () => ({ setData: update => { data = update(data); } }) },
    '../services/attachmentService': { ...service, deleteLocalAttachmentCaches: async () => { cleared = true; } },
  }).default();
  actions.deleteTask('first', task);
  assert.equal(data, original);
  assert.equal(cleared, false);
  const result = actions.saveTask({ scheduleId: 'second', task: { id: task.id, text: 'Edit' }, returnData: true }, 'first');
  assert.equal(result, false);
  assert.equal(data, original);
});

test('saving a task can return the committed attachment references and protects aliases of a cloud path', async () => {
  const env = environment();
  env.mocks['../config/firebase'].auth.currentUser = { uid: 'account', emailVerified: true };
  const service = env.attachments();
  const draft = nativeDraft(env);
  const cloud = { id: draft.id, name: draft.name, size: draft.size, storagePath: 'users/account/attachments/document/v1/doc.pdf' };
  await service.cacheAttachmentFromLocalUri(cloud, draft.localUri, { required: true });
  const task = { id: 'task', text: 'Read', attachments: [cloud] };
  const alias = { ...cloud, id: 'alias', cacheKey: 'other-key' };
  let data = { global: { fileLibrary: [] }, schedules: [
    { id: 'first', tasks: [task] }, { id: 'second', tasks: [] },
  ] };
  const actions = load('src/hooks/useTaskActions.js', {
    react: { useCallback: callback => callback },
    '../context/ScheduleProvider': { useScheduleActions: () => ({ setData: update => { data = update(data); } }) },
    '../services/attachmentService': service,
  }).default();
  data.schedules[1].dateLessons = [{ date: '2026-12-27', lessons: [{ attachments: [alias] }] }];
  const request = { scheduleId: 'second', task: { id: task.id, text: 'Modified' }, returnData: true };
  const saved = actions.saveTask(request, 'first');
  assert.equal(saved.schedules, data.schedules);
  assert.equal(saved.global, data.global);
  assert.deepEqual(saved.schedules[0].tasks, []);
  assert.equal(saved.schedules[1].tasks[0].attachments, undefined);
  assert.equal(actions.saveTask(request, 'first'), false);
  await service.deleteLocalAttachmentCaches([cloud], { schedules: saved.schedules, fileLibrary: saved.global.fileLibrary });
  assert.equal((await service.getAttachmentCacheState(cloud)).status, 'local');
  await service.deleteLocalAttachmentCaches([cloud], { schedules: [{ tasks: [] }], fileLibrary: [] });
  assert.equal((await service.getAttachmentCacheState(cloud)).status, 'remote');
});

test('transferring a schedule copies local bytes so deleting the source cannot erase the destination', async () => {
  const env = environment();
  const service = env.attachments();
  const [file] = await service.storeAttachmentDrafts([nativeDraft(env)]);
  const input = schedule();
  input.subjects[0].attachments = [service.createAttachmentReference(file)];
  const transferred = await service.copyScheduleAttachments(input, [file]);
  assert.notEqual(transferred.files[0].id, file.id);
  await service.deleteLocalAttachmentCache(file);
  const [attachment] = service.resolveAttachmentList(transferred.schedule.subjects[0].attachments, []);
  assert.equal((await service.getAttachmentCacheState(attachment)).status, 'local');
});

test('a transfer copies one-time class files and reuses a single copy across dates and regular classes', async () => {
  const env = environment();
  const service = env.attachments();
  const files = await service.storeAttachmentDrafts([nativeDraft(env, 'once'), nativeDraft(env, 'shared')]);
  const [once, shared] = files;
  const regular = { subjectId: 's', attachments: [service.createAttachmentReference(shared)] };
  const changed = { subjectId: 's', attachments: files.map(service.createAttachmentReference) };
  const cancelled = { date: '2026-12-21', lessons: [] };
  const input = {
    schedule: [{ week1: [regular] }],
    dateLessons: [cancelled, { date: '2026-12-28', lessons: [null, changed] }],
  };
  assert.equal(service.isCloudAttachmentReferenced({ schedules: [input] }, { fileId: once.id }), true);
  const transferred = await service.copyScheduleAttachments(input, files);
  assert.equal(transferred.files.length, 2);
  const { schedule: grid, dateLessons } = transferred.schedule;
  assert.equal(dateLessons[0], cancelled);
  assert.equal(dateLessons[1].lessons[0], null);
  const copies = dateLessons[1].lessons[1].attachments;
  assert.notEqual(copies[0].fileId, once.id);
  assert.equal(copies[1].fileId, grid[0].week1[0].attachments[0].fileId);
  assert.notEqual(copies[1].fileId, shared.id);
  assert.equal(changed.attachments[0].fileId, once.id);
  await service.deleteLocalAttachmentCaches(files);
  for (const file of service.resolveAttachmentList(copies, [])) {
    assert.equal((await service.getAttachmentCacheState(file)).status, 'local');
  }
});

const theme = { backgroundColor: '#ffffff', backgroundColor2: '#f2f5fa', backgroundColor3: '#e8edf3', borderColor: '#dde4ef', textColor: '#17283c', textColor2: '#576879', textColor3: '#768797', accentColor: '#3674ba', accentTextColor: '#2362a0', textOnAccent: '#ffffff' };
const uiMocks = {
  '../AccountAccessContext': { useAccountAccess: () => ({ isPremium: false }) },
  '../../pages/Settings/AccountAccessContext': { useAccountAccess: () => ({ isPremium: false }) },
  'react-native': { View: 'View', Text: 'Text', TouchableOpacity: 'Button', Pressable: 'Button', TextInput: 'Input', Platform: { OS: 'android' }, StyleSheet: { create: value => value, hairlineWidth: 1 },
    useWindowDimensions: () => ({ width: 390, height: 844 }), Dimensions: { get: () => ({ width: 390, height: 844 }) } },
  'react-native-safe-area-context': { useSafeAreaFrame: () => ({ width: 390, height: 844 }) },
  'phosphor-react-native': new Proxy({}, { get: (_, name) => name === '__esModule' ? false : name }),
  '../../../components/ui/AppButton': 'Button', '../../../components/ui/IconButton': 'Button',
  '../../../components/ui/MorphingLoader': 'Loader', '../ui/MorphingLoader': 'Loader', '../MorphingLoader': 'Loader',
};

test('web settings rows expose radio and expanded states to assistive technology', async t => {
  const { default: Row } = load('src/components/ui/SettingsKit/SettingsRow.jsx', {
    ...uiMocks,
    'react-native': { ...uiMocks['react-native'], Platform: { OS: 'web' } },
    '../../../utils/haptics': { triggerHaptic() {} },
  });
  let tree, presses = 0;
  await act(async () => { tree = create(React.createElement(Row, {
    label: 'PDF', themeColors: theme, onPress() { presses++; }, accessibilityRole: 'radio', accessibilityState: { checked: true, expanded: true },
  })); });
  t.after(async () => { await act(async () => tree.unmount()); });
  const row = tree.root.findByType('Button');
  assert.equal(row.props['aria-checked'], true);
  assert.equal(row.props['aria-expanded'], true);
  assert.equal(row.props['aria-disabled'], false);
  await act(async () => row.props.onKeyDown({ key: ' ', preventDefault() {}, stopPropagation() {} }));
  assert.equal(presses, 1);
});

function shareUIEnvironment({ user = null, lang = 'uk', platform = 'android', liveService, accountPhoto = '', dialog } = {}) {
  const exported = [];
  const shared = [];
  const signIns = [];
  const clipboard = [];
  const settings = new Map();
  const { default: Modal } = load('src/components/modals/ShareScheduleModal.jsx', {
    '../ui/AppButton': 'Button',
    '../ui/IconButton': 'IconButton',
    '../../context/AppDialogContext': { useAppDialog: () => dialog },
    '../ui/CloseButton': 'Button',
    '../schedule/ScheduleCodeReveal': props => React.createElement('Text', {}, props.code),
    '../../hooks/useGuestSignIn': { __esModule: true, default: () => intent => signIns.push(intent) },
    ...uiMocks,
    'react-native': { ...uiMocks['react-native'], Platform: { OS: platform }, useWindowDimensions: () => ({ width: 390, height: 844 }) },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    '../../context/BottomSheetPresentationContext': { useBottomSheetPresentation: () => ({ usesDialogs: false }) },
    '../../services/liveScheduleService': liveService,
    '../schedule/LiveScheduleMembers': { __esModule: true, default: 'Members' },
    '../../context/ScheduleProvider': { useScheduleData: () => ({ global: {}, lang, user, schedules: [{ id: 'share-ui' }] }), useScheduleActions: () => ({ saveNow: async () => true }) },
    '../../hooks/useAppTheme': () => ({ colors: theme }),
    '../../config/themes': { getColors: () => theme }, '../../utils/i18n': i18n,
    '../../utils/haptics': { triggerHaptic() {} },
    '../../utils/analytics/crashlytics': { logCrashlyticsError() {} },
    '../../services/shareService': {
      createSharedSchedule: async (...args) => { shared.push(args); return 'SHARE123'; },
      createSharedSchedulePath: code => `/share/${code}`,
      createSharedScheduleLink: code => `${require('../src/config/website.cjs').WEB_APP_URL}/share/${code}`,
    },
    '../../services/scheduleExportService': { exportSchedule: async (...args) => exported.push(args) },
    '@react-native-async-storage/async-storage': {
      getItem: async key => settings.get(key) ?? null,
      setItem: async (key, value) => { settings.set(key, value); },
      removeItem: async key => { settings.delete(key); },
    },
    '../../utils/scheduleValidation': { sanitizeSharedSchedule: value => value },
    '../../utils/scheduleExport': exportsUtil,
    '../ui/TabSwitcher': 'TabSwitcher', '../ui/AppSwitch': 'Switch',
    '../CalendarSheet/CalendarSheet': 'CalendarSheet',
    '../ui/SettingsKit/SettingsGroup': 'Group',
    '../ui/SettingsKit/SettingsRow': props => React.createElement('Row', props, props.rightContent, props.trailingAction),
    '../ui/MorphingLoader': 'Loader', '../ui/BottomSheet': { __esModule: true, default: 'Sheet', SheetScrollView: 'Scroll' },
    '../ui/AccountAvatar': { CurrentAccountIcon: 'CurrentAccountIcon' },
    '../../hooks/useAccountProfile': () => user && { uid: user.uid, photoURL: accountPhoto },
    'expo-clipboard': { setStringAsync: async text => clipboard.push(text) },
  });
  return { Modal, exported, shared, signIns, clipboard };
}

test('mobile document sharing fits the measured form through the export footer', async t => {
  const { Modal } = shareUIEnvironment();
  const input = { ...schedule(), id: 'share-height' };
  let tree;
  await act(async () => { tree = create(React.createElement(Modal, { visible: true, scheduleToShare: input, onClose() {} })); });
  t.after(async () => { await act(async () => tree.unmount()); });
  const sheet = () => tree.root.findByType('Sheet').props;
  const scroll = tree.root.findByType('Scroll');
  assert.deepEqual(sheet().snapPoints, [824]);

  await act(async () => {
    const [footer] = tree.root.findAllByType('View').filter(node => node.props.onLayout);
    sheet().header.props.onLayout({ nativeEvent: { layout: { height: 57 } } });
    footer.props.onLayout({ nativeEvent: { layout: { height: 84 } } });
    scroll.props.onContentSizeChange(390, 615);
  });
  assert.equal(sheet().snapPoints[sheet().initialSnapIndex], 800);
  await act(async () => scroll.props.onContentSizeChange(390, 880));
  assert.equal(sheet().snapPoints[sheet().initialSnapIndex], 824);
});

test('guest share UI exports Word without creating a public schedule and explains code sign-in', async t => {
  const { Modal, exported, shared } = shareUIEnvironment();
  let tree;
  const input = { ...schedule(), id: 'share-ui', starting_week: '2026-08-31T12:00:00' };
  await act(async () => { tree = create(React.createElement(Modal, { visible: true, scheduleToShare: input, onClose() {} })); });
  t.after(async () => { await act(async () => tree.unmount()); });
  const row = label => tree.root.findAllByType('Row').find(item => item.props.label === label);
  const chooseFormat = async label => {
    await act(async () => row('Формат файлу').props.onPress());
    await act(async () => row(label).props.onPress());
  };
  assert.equal(row('Word (.docx)'), undefined);
  assert.equal(row('Імена викладачів'), undefined, 'content controls stay collapsed');
  assert.equal(row('Графік тижнів').props.accessibilityState.checked, true);
  assert.equal(row('Мова документа').props.accessibilityState.expanded, false);
  await chooseFormat('Word (.docx)');
  const exportButton = tree.root.findAllByType('Button').find(button => button.props.loading !== undefined);
  await act(async () => exportButton.props.onPress());
  assert.equal(exported[0][1], 'docx');
  assert.equal(exported[0][2], 'uk');
  assert.equal(exported[0][3].shareNotes, false);
  assert.equal(exported[0][3].layout, 'combined');
  assert.equal(exported[0][3].includeWeekCalendar, true);
  await act(async () => row('Вигляд розкладу').props.onPress());
  await act(async () => tree.root.findAllByType('Button').find(button => button.props.accessibilityLabel === 'Тижні окремо').props.onPress());
  await act(async () => exportButton.props.onPress());
  assert.equal(exported.pop()[3].layout, 'grid');
  const calendarSwitch = () => row('Графік тижнів');
  await act(async () => row('Дати графіка').props.onPress());
  await act(async () => tree.root.findAllByType('Button').find(button => button.props.accessibilityLabel === '4 тижні').props.onPress());
  await act(async () => tree.root.findAllByType('Row').find(row => row.props.label === 'Початок періоду').props.onPress());
  await act(async () => tree.root.findByType('CalendarSheet').props.onDateSelect(new Date('2026-09-02T12:00:00')));
  await act(async () => tree.root.findAllByType('Row').find(row => row.props.label === 'Кінець періоду').props.onPress());
  await act(async () => tree.root.findByType('CalendarSheet').props.onDateSelect(new Date('2026-08-01T12:00:00')));
  assert.equal(exportButton.props.disabled, true);
  await act(async () => tree.root.findAllByType('Row').find(row => row.props.label === 'Кінець періоду').props.onPress());
  await act(async () => tree.root.findByType('CalendarSheet').props.onDateSelect(new Date('2026-12-13T12:00:00')));
  await act(async () => exportButton.props.onPress());
  assert.deepEqual([exported.at(-1)[3].calendarFrom, exported.at(-1)[3].calendarTo], ['2026-09-02', '2026-12-13']);
  assert.equal(exported.pop()[3].includeWeekCalendar, true);
  await chooseFormat('CSV (.csv)');
  assert.equal(calendarSwitch(), undefined);
  await act(async () => exportButton.props.onPress());
  assert.equal(exported.pop()[3].includeWeekCalendar, false);
  await chooseFormat('Word (.docx)');
  await act(async () => calendarSwitch().props.onPress());
  await act(async () => row('Мова документа').props.onPress());
  await act(async () => tree.root.findAllByType('Button').find(button => button.props.accessibilityLabel === 'English').props.onPress());
  await act(async () => row('Які тижні додати').props.onPress());
  await act(async () => tree.root.findAllByType('Button').find(button => button.props.accessibilityLabel === 'Тиждень 1').props.onPress());
  await act(async () => exportButton.props.onPress());
  assert.equal(exported[1][2], 'en');
  assert.deepEqual(exported[1][3].selectedWeeks, [2]);
  await act(async () => tree.update(React.createElement(Modal, { visible: false, scheduleToShare: input, onClose() {} })));
  await act(async () => tree.update(React.createElement(Modal, { visible: true, scheduleToShare: input, onClose() {} })));
  await act(async () => exportButton.props.onPress());
  assert.equal(exported[2][1], 'docx');
  assert.equal(exported[2][2], 'en');
  assert.deepEqual(exported[2][3].selectedWeeks, [2]);
  assert.equal(exported[2][3].layout, 'grid');
  assert.equal(exported[2][3].includeWeekCalendar, false);
  assert.equal(row('Дати графіка'), undefined);
  assert.equal(shared.length, 0);
  await act(async () => tree.root.findByType('TabSwitcher').props.onTabPress('code'));
  assert.equal(tree.root.findAllByType('Text').some(text => text.props.children === i18n.t('share.code_auth_hint', 'uk')), true);
  assert.equal(tree.root.findAllByType('Button').some(button => button.findAllByType('Text').some(text => text.props.children === 'Згенерувати код')), false);
});

test('calendar export starts today, asks only for what a calendar can hold and explains a missing cycle start', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 24, 15) });
  const { Modal, exported } = shareUIEnvironment();
  let tree;
  const render = input => React.createElement(Modal, { visible: true, scheduleToShare: input, onClose() {} });
  await act(async () => { tree = create(render({ ...schedule(), id: 'calendar', starting_week: '2026-08-31' })); });
  t.after(async () => { await act(async () => tree.unmount()); });
  const row = label => tree.root.findAllByType('Row').find(item => item.props.label === label);
  const submit = () => tree.root.findAllByType('Button').find(item => item.props.loading !== undefined);
  const chooseCalendar = async () => {
    await act(async () => row('Формат файлу').props.onPress());
    await act(async () => row('Календар (.ics)').props.onPress());
  };
  await chooseCalendar();
  assert.equal(row('Графік тижнів'), undefined);
  assert.match(row('Дати занять').props.value, /^24 грудня 2026.+14 квітня 2027/);
  await act(async () => row('Дати занять').props.onPress());
  await act(async () => tree.root.findAllByType('Button').find(item => item.props.accessibilityLabel === '4 тижні').props.onPress());
  await act(async () => submit().props.onPress());
  assert.equal(exported.at(-1)[1], 'ics');
  assert.deepEqual([exported.at(-1)[3].calendarFrom, exported.at(-1)[3].calendarTo], ['2026-12-24', '2027-01-20']);
  assert.equal(exported.at(-1)[3].includeWeekCalendar, false);
  await act(async () => row(i18n.t('share.document_content', 'uk')).props.onPress());
  assert.ok(row('Імена викладачів'));
  for (const key of ['show_numbers', 'show_empty_days', 'show_cycle_start']) assert.equal(row(i18n.t('share.' + key, 'uk')), undefined, key);

  await act(async () => tree.update(render({ ...schedule(), id: 'future', starting_week: '2027-02-01' })));
  await chooseCalendar();
  assert.match(row('Дати занять').props.value, /^1 лютого 2027/);
  await act(async () => tree.update(render({ ...schedule(), id: 'no-anchor' })));
  await chooseCalendar();
  assert.equal(submit().props.disabled, true);
  assert.ok(tree.root.findAllByType('Text').some(item => item.props.children === i18n.t('share.calendar_missing_anchor', 'uk')));
});

test('guest code sharing offers sign-in with the selected schedule and can return to document export', async t => {
  const { Modal, shared, signIns } = shareUIEnvironment();
  const input = { ...schedule(), id: 'guest-share' };
  let tree;
  await act(async () => { tree = create(React.createElement(Modal, { visible: true, scheduleToShare: input, initialMethod: 'code', onClose() {} })); });
  t.after(async () => { await act(async () => tree.unmount()); });
  assert.equal(tree.root.findByType('TabSwitcher').props.activeTab, 'code');
  const signIn = tree.root.findAllByType('Button').find(node => node.props.label === i18n.t('settings.layer.sign_in', 'uk'));
  assert.equal(signIn.props.disabled, false);
  await act(async () => signIn.props.onPress());
  assert.deepEqual(signIns, [{ shareSchedule: input }]);
  assert.deepEqual(shared, [], 'the auth handoff must not publish a schedule');
  const document = tree.root.findAllByType('Button').find(node => node.props.label === i18n.t('share.document_tab', 'uk'));
  await act(async () => document.props.onPress());
  assert.equal(tree.root.findByType('TabSwitcher').props.activeTab, 'document');
});

test('share defaults follow the cycle, retain at least one week, and recover from a missing calendar anchor', async t => {
  const { Modal, exported } = shareUIEnvironment();
  let tree;
  const render = input => React.createElement(Modal, { visible: true, scheduleToShare: input, onClose() {} });
  await act(async () => { tree = create(render({ ...schedule(), id: 'single', repeat: 1 })); });
  t.after(async () => { await act(async () => tree.unmount()); });
  const row = label => tree.root.findAllByType('Row').find(item => item.props.label === label);
  const button = label => tree.root.findAllByType('Button').find(item => item.props.accessibilityLabel === label);
  const submit = () => tree.root.findAllByType('Button').find(item => item.props.loading !== undefined);
  assert.equal(row('Графік тижнів'), undefined, 'one week has no week dates to chart');
  assert.equal(row('Які тижні додати'), undefined);
  assert.equal(submit().props.disabled, false);
  await act(async () => submit().props.onPress());
  assert.equal(exported.at(-1)[1], 'pdf');
  assert.equal(exported.at(-1)[3].includeWeekCalendar, false);

  await act(async () => tree.update(render({ ...schedule(), id: 'three', repeat: 3, starting_week: '2026-08-31T12:00:00' })));
  assert.equal(row('Графік тижнів').props.accessibilityState.checked, true);
  await act(async () => row('Які тижні додати').props.onPress());
  await act(async () => button('Тиждень 1').props.onPress());
  await act(async () => button('Тиждень 2').props.onPress());
  await act(async () => button('Тиждень 3').props.onPress());
  assert.equal(button('Тиждень 3').props.accessibilityState.checked, true);
  await act(async () => submit().props.onPress());
  assert.deepEqual(exported.at(-1)[3].selectedWeeks, [3]);
  assert.equal(exported.at(-1)[3].includeWeekCalendar, true);

  await act(async () => tree.update(render({ ...schedule(), id: 'missing-anchor' })));
  assert.equal(submit().props.disabled, true);
  assert.equal(tree.root.findAllByType('Text').some(item => item.props.children === i18n.t('share.week_calendar_missing_anchor', 'uk')), true);
  await act(async () => row('Графік тижнів').props.onPress());
  assert.equal(submit().props.disabled, false);
  await act(async () => submit().props.onPress());
  assert.equal(exported.at(-1)[3].includeWeekCalendar, false);
});

test('share details and appearance remain editable, and code sharing keeps its privacy choices', async t => {
  // Any client can set its Auth photo, so only the photo published after moderation is attached.
  const photoURL = 'https://firebasestorage.googleapis.com/v0/b/test/o/avatars%2Fauthor%2Fa.jpg?alt=media&token=t';
  const { Modal, exported, shared } = shareUIEnvironment({
    user: { uid: 'author', displayName: 'Олена', photoURL: 'https://example.com/forged.jpg' }, accountPhoto: photoURL, platform: 'web', lang: 'en',
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Modal, { visible: true, scheduleToShare: { ...schedule(), starting_week: '2026-08-31T12:00:00' }, onClose() {} })); });
  t.after(async () => { await act(async () => tree.unmount()); });
  const row = label => tree.root.findAllByType('Row').find(item => item.props.label === label);
  const button = label => tree.root.findAllByType('Button').find(item => item.props.accessibilityLabel === label);
  const submit = () => tree.root.findAllByType('Button').find(item => item.props.loading !== undefined);
  await act(async () => row('Document content').props.onPress());
  await act(async () => row('Include class notes').props.onPress());
  await act(async () => row('Teacher names').props.onPress());
  await act(async () => row('Page appearance').props.onPress());
  assert.equal(row('Include class notes'), undefined, 'opening a section collapses the previous section');
  await act(async () => button('Portrait').props.onPress());
  await act(async () => button('Black and white').props.onPress());
  await act(async () => submit().props.onPress());
  assert.equal(exported.at(-1)[3].shareNotes, true);
  assert.equal(exported.at(-1)[3].shareTeachers, false);
  assert.equal(exported.at(-1)[3].orientation, 'portrait');
  assert.equal(exported.at(-1)[3].color, 'mono');
  await act(async () => tree.root.findAllByType('TabSwitcher')[0].props.onTabPress('code'));
  await act(async () => tree.root.findAllByType('TabSwitcher')[1].props.onTabPress('30'));
  await act(async () => row('Privacy settings').props.onPress());
  assert.equal(row('Include class notes').props.accessibilityState.checked, false, 'document notes must not opt a public link into sharing notes');
  await act(async () => row('Include class notes').props.onPress());
  assert.equal(row('Include class notes').props.accessibilityState.checked, true);
  assert.equal(row('Show my name and photo').props.icon, 'CurrentAccountIcon');
  await act(async () => row('Show my name and photo').props.onPress());
  assert.equal(row('Require sign-in').props.accessibilityState.checked, false);
  await act(async () => row('Require my approval').props.onPress());
  assert.equal(row('Require sign-in').props.accessibilityState.checked, true);
  assert.equal(row('Require sign-in').props.disabled, true);
  await act(async () => submit().props.onPress());
  assert.equal(shared.length, 1);
  assert.equal(shared[0][0].displayName, 'Олена');
  assert.equal(shared[0][2], 30);
  assert.deepEqual(shared[0][3], { requireSignIn: true, requireApproval: true, author: { name: 'Олена', photoURL } });
  assert.equal(tree.root.findAllByType('Text').some(item => item.props.children === 'SHARE123'), true);
  assert.equal(button(i18n.t('share.view_link', 'en')).props.href, '/share/SHARE123');
});

test('document export settings survive closing without exporting, stay scoped by schedule, and reset to defaults', async t => {
  const { Modal, exported } = shareUIEnvironment({ lang: 'en' });
  const input = { ...schedule(), id: 'saved-export', repeat: 3, starting_week: '2026-08-31T12:00:00' };
  const other = { ...input, id: 'other-export', repeat: 1 };
  const render = (value, visible = true) => React.createElement(Modal, { visible, scheduleToShare: value, onClose() {} });
  let tree;
  await act(async () => { tree = create(render(input)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  const row = label => tree.root.findAllByType('Row').find(item => item.props.label === label);
  const pressRow = label => act(async () => row(label).props.onPress());
  const pressChoice = label => act(async () => tree.root.findAllByType('Button').find(item => item.props.accessibilityLabel === label).props.onPress());
  const submit = () => act(async () => tree.root.findAllByType('Button').find(item => item.props.loading !== undefined).props.onPress());
  const pickDate = date => act(async () => tree.root.findByType('CalendarSheet').props.onDateSelect(new Date(date + 'T12:00:00')));

  await pressRow('File format');
  await pressRow('Word (.docx)');
  await pressRow('Schedule layout');
  await pressChoice('Separate weeks');
  await pressChoice('Weeks together');
  await pressRow('Week calendar');
  await pressRow('Week calendar');
  await pressRow('Calendar dates');
  await pressChoice('8 weeks');
  await pressRow('Period start');
  await pickDate('2026-09-03');
  await pressRow('Period end');
  await pickDate('2026-10-23');
  await pressRow('Which weeks to include');
  await pressChoice('Week 3');
  await pressRow('Page appearance');
  await pressChoice('Wide');
  await pressRow('PlanIt watermark');
  await pressRow('Document content');
  await pressRow('Class count');
  await pressRow('Include class notes');
  await pressRow('Document language');
  await pressChoice('Українська');
  assert.equal(exported.length, 0);

  await act(async () => tree.unmount());
  await act(async () => { tree = create(render(other)); });
  assert.equal(row('File format').props.value, 'PDF');
  assert.equal(row('Schedule layout').props.value, 'Separate weeks');
  assert.equal(row('Week calendar'), undefined);
  await act(async () => tree.update(render(input)));
  assert.equal(row('File format').props.value, 'Word (.docx)');
  assert.equal(row('Schedule layout').props.value, 'Weeks together');
  assert.equal(row('Week calendar').props.accessibilityState.checked, true);
  await submit();
  const [, format, language, options] = exported.at(-1);
  assert.equal(format, 'docx');
  assert.equal(language, 'uk');
  assert.equal(options.layout, 'combined');
  assert.equal(options.includeWeekCalendar, true);
  assert.equal(options.calendarPreset, 'custom');
  assert.equal(options.calendarFrom, '2026-09-03');
  assert.equal(options.calendarTo, '2026-10-23');
  assert.equal(options.margins, 'wide');
  assert.equal(options.showBranding, false);
  assert.equal(options.showClassCount, false);
  assert.equal(options.shareNotes, true);
  assert.deepEqual(options.selectedWeeks, [1, 2]);

  await pressRow('Restore export defaults');
  await act(async () => tree.update(render(input, false)));
  await act(async () => tree.update(render(input)));
  assert.equal(row('File format').props.value, 'PDF');
  await submit();
  assert.equal(exported.at(-1)[3].showBranding, true);
  assert.equal(exported.at(-1)[3].selectedWeeks, undefined);
  assert.equal(exported.at(-1)[3].calendarFrom, '2026-08-31');
});

test('guest library UI adds, searches, and renames a local PDF without authentication', async t => {
  const env = environment();
  const service = env.attachments();
  const draft = nativeDraft(env);
  const Context = React.createContext(null);
  let current;
  const { default: Library } = load('src/pages/Settings/components/FileLibraryScreen.jsx', {
    ...uiMocks,
    '../../../layouts/SettingsScreenLayout': 'Layout', '../../../components/ui/SettingsKit/SettingsGroup': 'Group',
    '../../../utils/scheduleDisplay': { getScheduleDisplayName: schedule => schedule.name },
    '../../../components/attachments/StagedAttachmentImage': 'Photo', '../../../components/ui/TabSwitcher': 'Tabs',
    '../../../context/ScheduleProvider': {
      useScheduleSync: () => ({ isOnline: true }),
      useScheduleData: () => React.useContext(Context).data,
      useScheduleActions: () => ({ setData: React.useContext(Context).setData }),
    },
    '../../../context/AttachmentImagePreviewContext': { useAttachmentImagePreview: () => ({ openImagePreview() {} }) },
    '../../../context/AppDialogContext': { useAppDialog: () => ({ confirm: async () => false }) },
    '../../../config/themes': { getColors: () => theme }, '../../../utils/i18n': i18n,
    '../../../utils/haptics': { triggerHaptic() {} },
    '../../../services/attachmentService': { ...service, pickAttachmentFiles: async () => ({ attachments: [draft] }) },
  });
  function Harness() {
    const [data, setData] = React.useState({ global: { fileLibrary: [] }, schedules: [], lang: 'uk', user: null });
    current = data;
    return React.createElement(Context.Provider, { value: { data, setData } }, React.createElement(Library));
  }
  let tree;
  await act(async () => { tree = create(React.createElement(Harness)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  await act(async () => tree.root.findAllByType('Button').find(button => button.props.accessibilityLabel === 'Файли').props.onPress());
  assert.equal(current.global.fileLibrary.length, 1);
  assert.equal(current.global.fileLibrary[0].storageMode, 'local');
  await act(async () => tree.root.findAllByType('Button').find(button => button.props.accessibilityLabel === i18n.t('attachments.rename', 'uk')).props.onPress());
  await act(async () => tree.root.findAllByType('Input').find(input => input.props.accessibilityLabel === i18n.t('attachments.rename_placeholder', 'uk')).props.onChangeText('Лекція'));
  await act(async () => tree.root.findAllByType('Input').find(input => input.props.accessibilityLabel === i18n.t('attachments.rename_placeholder', 'uk')).props.onSubmitEditing());
  assert.equal(current.global.fileLibrary[0].name, 'Лекція.pdf');
  const reloaded = env.attachments();
  assert.equal((await reloaded.getAttachmentCacheState(current.global.fileLibrary[0])).status, 'local');
  await act(async () => tree.root.findAllByType('Input').find(input => input.props.accessibilityLabel === i18n.t('settings.files.search', 'uk')).props.onChangeText('no-match'));
  assert.equal(tree.root.findAllByType('Text').some(text => text.props.children === i18n.t('settings.files.no_results', 'uk')), true);
});

for (const screen of ['library', 'attachments']) {
  for (const mode of ['default', 'local', 'guest', 'offline']) {
    test(`${screen}: ${mode} upload destination is explicit and cloud is the account default`, async t => {
      const env = environment();
      const service = env.attachments();
      const draft = nativeDraft(env);
      const userId = mode === 'guest' ? null : 'account';
      const uploads = [];
      const attachmentService = { ...service,
        pickAttachmentFiles: async () => ({ attachments: [draft] }),
        storeAttachmentDrafts: async (_drafts, options) => { uploads.push(options); return []; },
      };
      const useScheduleSync = () => ({ isOnline: mode !== 'offline' });
      const common = { ...uiMocks, '../../context/ScheduleProvider': { useScheduleSync } };
      let Component, props = {};
      if (screen === 'library') {
        Component = load('src/pages/Settings/components/FileLibraryScreen.jsx', {
          ...common,
          '../../../layouts/SettingsScreenLayout': 'Layout', '../../../components/ui/SettingsKit/SettingsGroup': 'Group',
          '../../../utils/scheduleDisplay': { getScheduleDisplayName: schedule => schedule.name },
          '../../../components/attachments/StagedAttachmentImage': 'Photo', '../../../components/ui/TabSwitcher': 'Tabs',
          '../../../context/ScheduleProvider': { useScheduleSync, useScheduleData: () => ({ global: {}, lang: 'uk', user: userId ? { uid: userId } : null }), useScheduleActions: () => ({ setData() {} }) },
          '../../../context/AttachmentImagePreviewContext': { useAttachmentImagePreview: () => ({}) },
          '../../../context/AppDialogContext': { useAppDialog: () => ({}) },
          '../../../config/themes': { getColors: () => theme }, '../../../utils/i18n': i18n,
          '../../../utils/haptics': { triggerHaptic() {} }, '../../../services/attachmentService': attachmentService,
        }).default;
      } else {
        Component = load('src/components/attachments/AttachmentManager.jsx', {
          ...common,
          '../ui/TabSwitcher': 'Tabs', '../../utils/i18n': i18n, '../../utils/haptics': { triggerHaptic() {} },
          '../../context/AttachmentImagePreviewContext': { useAttachmentImagePreview: () => ({}) },
          '../../services/attachmentService': attachmentService,
        }).default;
        props = { attachments: [], onChange() {}, userId, themeColors: theme, lang: 'uk' };
      }
      let tree;
      await act(async () => { tree = create(React.createElement(Component, props)); });
      t.after(async () => act(async () => tree.unmount()));
      if (mode === 'offline') {
        assert.ok(tree.root.findAllByType('Text').some(node => node.props.children === i18n.t('attachments.offline_hint', 'uk')));
        assert.equal(tree.root.findAllByType('Tabs').some(node => node.props.tabs.some(tab => tab.id === 'cloud')), false);
      } else if (userId) {
        const tabs = tree.root.findAllByType('Tabs').find(node => node.props.tabs.some(tab => tab.id === 'cloud'));
        assert.equal(tabs.props.activeTab, 'cloud');
        if (mode === 'local') await act(async () => tabs.props.onTabPress('local'));
      }
      const label = screen === 'library' ? 'Файли' : i18n.t('attachments.file', 'uk');
      await act(async () => tree.root.findAllByType('Button').find(button => button.props.accessibilityLabel === label).props.onPress());
      assert.equal(uploads.length, 1);
      assert.equal(uploads[0].storageMode, mode === 'default' ? 'cloud' : 'local');
    });
  }
}

for (const outcome of ['merged', 'full', 'signed out']) {
test(`a pending upload commits against the latest library before a rerender: ${outcome}`, async t => {
  const env = environment();
  const service = env.attachments();
  const draft = nativeDraft(env, 'upload');
  const uploaded = { ...draft, storagePath: 'users/account/attachments/new', storageMode: 'cloud' };
  const previous = [{ id: 'removed', name: 'old.pdf', storageMode: 'local' }];
  const concurrent = [{ id: 'concurrent', name: 'new.pdf', storageMode: 'cloud', size: outcome === 'full' ? 500 * 1024 * 1024 : 30 }];
  let files = previous, finish, picking, attached = [], tree;
  const removed = [];
  const Manager = load('src/components/attachments/AttachmentManager.jsx', {
    ...uiMocks, '../ui/TabSwitcher': 'Tabs', '../../utils/i18n': i18n,
    '../../context/ScheduleProvider': { useScheduleSync: () => ({ isOnline: true }) },
    '../../utils/haptics': { triggerHaptic() {} },
    '../../context/AttachmentImagePreviewContext': { useAttachmentImagePreview: () => ({}) },
    '../../services/attachmentService': { ...service,
      pickAttachmentFiles: async () => ({ attachments: [draft] }),
      storeAttachmentDrafts: () => new Promise(resolve => { finish = resolve; }),
      deleteStoredAttachments: async targets => removed.push(...targets),
    },
  }).default;
  await act(async () => {
    tree = create(React.createElement(Manager, {
      userId: 'account', attachments: [], fileLibrary: previous, lang: 'uk', themeColors: theme,
      onChange: items => { attached = items; },
      onFileLibraryChange: update => {
        if (outcome !== 'signed out') files = typeof update === 'function' ? update(files) : update;
      },
    }));
  });
  t.after(async () => act(async () => tree.unmount()));
  await act(async () => {
    picking = tree.root.findAllByType('Button').find(item => item.props.accessibilityLabel === i18n.t('attachments.file', 'uk')).props.onPress();
  });
  files = concurrent;
  await act(async () => { finish([uploaded]); await picking; });
  assert.deepEqual(files.map(file => file.id).sort(), outcome === 'merged' ? ['concurrent', 'upload'] : ['concurrent']);
  assert.deepEqual(attached.map(file => file.fileId), outcome === 'merged' ? ['upload'] : []);
  assert.deepEqual(removed, outcome === 'merged' ? [] : [uploaded]);
});
}

test('renaming an attachment keeps newer storage metadata and never revives or overwrites a changed library file', async t => {
  const service = environment().attachments();
  const original = { id: 'shared', name: 'notes.pdf', storageMode: 'local', cacheKey: 'initial' };
  const reference = service.createAttachmentReference(original);
  let files = [original], tree;
  const Manager = load('src/components/attachments/AttachmentManager.jsx', {
    ...uiMocks, '../ui/TabSwitcher': 'Tabs', '../../utils/i18n': i18n,
    '../../context/ScheduleProvider': { useScheduleSync: () => ({ isOnline: true }) },
    '../../utils/haptics': { triggerHaptic() {} },
    '../../context/AttachmentImagePreviewContext': { useAttachmentImagePreview: () => ({}) },
    '../../services/attachmentService': service,
  }).default;
  const render = () => React.createElement(Manager, {
    attachments: [reference], fileLibrary: files, lang: 'en', themeColors: theme,
    onFileLibraryChange: update => { files = update(files); },
  });
  const press = key => act(async () => {
    tree.root.findAllByType('Button').find(item => item.props.accessibilityLabel === i18n.t('attachments.' + key, 'en')).props.onPress();
  });
  const rename = async name => {
    await press('rename');
    await act(async () => tree.root.findByType('Input').props.onChangeText(name));
  };
  await act(async () => { tree = create(render()); });
  t.after(async () => act(async () => tree.unmount()));
  await rename('outline.pdf');
  files = [{ ...original, storageMode: 'cloud', storagePath: 'new', cacheKey: 'new' }, { id: 'other' }];
  await press('rename_save');
  assert.deepEqual(files.map(file => file.id).sort(), ['other', 'shared']);
  const renamed = files.find(file => file.id === 'shared');
  assert.equal(renamed.name, 'outline.pdf');
  assert.equal(renamed.storagePath, 'new');
  await act(async () => tree.update(render()));
  await rename('draft.pdf');
  files = [{ ...renamed, name: 'newer.pdf' }];
  await act(async () => tree.update(render()));
  await press('rename_save');
  assert.equal(files[0].name, 'newer.pdf');
  assert.equal(tree.root.findByType('Input').props.value, 'draft.pdf');
  files = [];
  await press('rename_save');
  assert.deepEqual(files, []);
});

test('simultaneous attachment uploads retain separate progress and block opening both pending files', async t => {
  const env = environment();
  const service = env.attachments();
  const drafts = [nativeDraft(env, 'first'), nativeDraft(env, 'second')];
  let callbacks, finish;
  const uploading = new Promise(resolve => { finish = resolve; });
  const Manager = load('src/components/attachments/AttachmentManager.jsx', {
    ...uiMocks, '../ui/TabSwitcher': 'Tabs', '../../utils/i18n': i18n,
    '../../context/ScheduleProvider': { useScheduleSync: () => ({ isOnline: true }) },
    '../../utils/haptics': { triggerHaptic() {} },
    '../../context/AttachmentImagePreviewContext': { useAttachmentImagePreview: () => ({}) },
    '../../services/attachmentService': { ...service,
      pickAttachmentFiles: async () => ({ attachments: drafts }),
      storeAttachmentDrafts: async (_drafts, options) => { callbacks = options; return uploading; },
    },
  }).default;
  function Harness() {
    const [attachments, onChange] = React.useState([]);
    return React.createElement(Manager, { attachments, onChange, userId: 'account', themeColors: theme, lang: 'uk' });
  }
  let tree, picking;
  await act(async () => { tree = create(React.createElement(Harness)); });
  t.after(async () => act(async () => tree.unmount()));
  await act(async () => {
    picking = tree.root.findAllByType('Button').find(button => button.props.accessibilityLabel === i18n.t('attachments.file', 'uk')).props.onPress();
  });
  await act(async () => {
    drafts.forEach(draft => callbacks.onAttachmentStart(draft));
    callbacks.onAttachmentProgress(drafts[0], 0.25);
    callbacks.onAttachmentProgress(drafts[1], 0.75);
  });
  const fileButtons = tree.root.findAllByType('Button').filter(button => drafts.some(draft => button.props.accessibilityLabel?.startsWith(draft.name + '.')));
  assert.equal(fileButtons.length, 2);
  assert.ok(fileButtons.every(button => button.props.disabled));
  assert.match(fileButtons[0].props.accessibilityLabel, /25%/);
  assert.match(fileButtons[1].props.accessibilityLabel, /75%/);
  await act(async () => { finish([]); await picking; });
});


test('browser backup download restores the schedule and tasks through the normal importer', async t => {
  const { service, downloads } = webExportEnvironment(t);
  const input = { ...schedule(), id: 'backup-test' };
  const validation = load('src/utils/scheduleValidation.js', environment('web').mocks);
  await service.exportSchedule(input, 'json', 'uk');
  assert.equal(downloads.length, 1);
  assert.match(downloads[0].name, /[.]json$/);
  assert.equal(downloads[0].blob.type, 'application/json');
  const restored = validation.sanitizeImportedSchedule(JSON.parse(await downloads[0].blob.text()));
  assert.equal(Object.hasOwn(restored, 'reminder'), false, 'Auto stays linked to the receiving account’s default');
  assert.equal(restored.name, input.name);
  assert.equal(restored.repeat, input.repeat);
  assert.equal(restored.tasks.filter(task => !task.completed).length, input.tasks.filter(task => !task.completed && !task.isDeleted && task.text.trim()).length);
  assert.notEqual(restored.id, input.id);
});

test('web getAttachmentCacheState is metadata-only by default and avoids creating object URLs', async t => {
  const original = global.indexedDB;
  global.indexedDB = new IDBFactory();
  t.after(() => { global.indexedDB = original; });
  const env = environment('web');
  const service = env.attachments();
  const blob = new Blob(['%PDF-1.7'], { type: 'application/pdf' });
  const [saved] = await service.storeAttachmentDrafts([{
    id: 'meta-check', name: 'notes.pdf', mimeType: 'application/pdf', size: blob.size, file: blob,
  }]);
  const [normalized] = service.normalizeAttachmentLibrary([saved]);
  const reloaded = env.attachments();
  const createUrlSpy = t.mock.method(URL, 'createObjectURL');

  const state = await reloaded.getAttachmentCacheState(normalized);
  assert.equal(state.status, 'local');
  assert.equal(state.uri, '');
  assert.equal(createUrlSpy.mock.callCount(), 0);

  const prepared = await reloaded.ensureLocalAttachment(normalized);
  assert.match(prepared.localUri, /^blob:/);
  assert.equal(createUrlSpy.mock.callCount(), 1);
  reloaded.releaseAttachmentObjectUrls();
});

for (const platform of ['android', 'web']) {
  test(`${platform}: concurrent ensureLocalAttachment calls share one download without invalidating the first URI`, async t => {
    if (platform === 'web') {
      const original = global.indexedDB;
      global.indexedDB = new IDBFactory();
      t.after(() => { global.indexedDB = original; });
    }
    const env = environment(platform);
    env.mocks['../config/firebase'].auth.currentUser = { uid: 'account', emailVerified: true };
    const bytes = Uint8Array.from(Buffer.from('shared-photo-bytes'));
    let downloads = 0;
    let releaseDownload;
    const downloadGate = new Promise(resolve => { releaseDownload = resolve; });
    env.mocks['firebase/storage'] = {
      ref: (_storage, location) => location,
      getBytes: async () => {
        downloads += 1;
        await downloadGate;
        return bytes.buffer;
      },
    };
    const revokedUrls = [];
    if (platform === 'web') {
      const originalRevoke = URL.revokeObjectURL;
      t.mock.method(URL, 'revokeObjectURL', (url) => {
        revokedUrls.push(url);
        return originalRevoke.call(URL, url);
      });
    }

    const service = env.attachments();
    const libraryRecord = {
      id: 'photo-1', fileId: 'photo-1', name: 'board.jpg', mimeType: 'image/jpeg',
      size: bytes.byteLength, storageMode: 'cloud',
      storagePath: 'users/account/attachments/photo-1/rev1/board.jpg',
      cacheKey: 'photo-1-board', cloudRevision: 42,
    };
    const referenceRecord = { ...libraryRecord, id: 'ref-1' };

    const first = service.ensureLocalAttachment(libraryRecord);
    const second = service.ensureLocalAttachment(referenceRecord);
    await new Promise(resolve => setImmediate(resolve));
    releaseDownload();

    const [firstResult, secondResult] = await Promise.all([first, second]);
    assert.equal(downloads, 1);
    assert.equal(firstResult.localUri, secondResult.localUri);
    assert.equal(firstResult.id, 'photo-1');
    assert.equal(secondResult.id, 'ref-1');
    if (platform === 'android') {
      assert.equal(env.files.has(firstResult.localUri), true);
      assert.equal(env.removed.includes(firstResult.localUri), false);
    } else {
      assert.equal(revokedUrls.includes(firstResult.localUri), false);
      service.releaseAttachmentObjectUrls();
    }
  });
}

test('native pickers delete rejected cache copies and preserve accepted and non-cache files', async () => {
  const env = environment('android');
  const acceptedUri = 'file:///cache/DocumentPicker/ok.pdf';
  const oversizedUri = 'file:///cache/DocumentPicker/huge.pdf';
  const badTypeUri = 'file:///cache/DocumentPicker/script.exe';
  const outsideUri = 'file:///documents/external/outside.exe';
  for (const uri of [acceptedUri, oversizedUri, badTypeUri, outsideUri]) {
    env.files.set(uri, Buffer.from('data'));
  }
  env.mocks['expo-document-picker'] = {
    getDocumentAsync: async () => ({
      canceled: false,
      assets: [
        { uri: acceptedUri, name: 'ok.pdf', mimeType: 'application/pdf', size: 1024 },
        { uri: oversizedUri, name: 'huge.pdf', mimeType: 'application/pdf', size: 25 * 1024 * 1024 },
        { uri: badTypeUri, name: 'script.exe', mimeType: 'application/octet-stream', size: 512 },
        { uri: outsideUri, name: 'outside.exe', mimeType: 'application/octet-stream', size: 512 },
      ],
    }),
  };
  const service = env.attachments();
  const result = await service.pickAttachmentFiles();
  assert.equal(result.attachments.length, 1);
  assert.equal(result.attachments[0].localUri, acceptedUri);
  assert.equal(result.errors.length, 3);
  assert.equal(env.files.has(acceptedUri), true);
  assert.equal(env.files.has(oversizedUri), false);
  assert.equal(env.files.has(badTypeUri), false);
  assert.equal(env.files.has(outsideUri), true);
});

test('ImportScheduleModal cleans up native picker cache copies and rejects missing or oversized file sizes', async t => {
  const env = environment('android');
  let nextAsset = null;
  let reads = 0;
  const fsMock = {
    ...env.fs,
    getInfoAsync: async (uri) => (env.files.has(uri) ? { exists: true, size: env.files.get(uri).length } : { exists: true }),
    readAsStringAsync: async (uri) => {
      reads += 1;
      return env.files.get(uri).toString('utf8');
    },
  };
  const { default: ImportModal } = load('src/components/modals/ImportScheduleModal.jsx', {
    ...uiMocks,
    'react-native': { ...uiMocks['react-native'], Keyboard: { dismiss() {} }, useWindowDimensions: () => ({ width: 390, height: 844 }) },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    '@gorhom/bottom-sheet': { BottomSheetTextInput: 'Input' },
    'expo-document-picker': {
      getDocumentAsync: async () => ({ canceled: false, assets: nextAsset ? [nextAsset] : [] }),
    },
    'expo-file-system/legacy': fsMock,
    '../../context/ScheduleProvider': {
      useScheduleData: () => ({ global: {}, lang: 'en', schedules: [] }),
      useScheduleActions: () => ({ addSchedule: async () => {} }),
    },
    '../../hooks/useAppTheme': () => ({ colors: theme }),
    '../../context/BottomSheetPresentationContext': { useBottomSheetPresentation: () => ({ usesDialogs: false }) },
    '../../services/shareService': { fetchSharedSchedule: async () => ({}), getSharedScheduleErrorKey: () => 'share.error', MIN_SHARE_CODE_LENGTH: 6 },
    '../../utils/scheduleValidation': { sanitizeImportedSchedule: (value) => ({ ...value, name: value.name || 'Imported', tasks: [] }) },
    '../../utils/scheduleDisplay': { getScheduleCopyName: ({ name }) => name },
    '../../config/themes': { getColors: () => theme },
    '../../utils/i18n': i18n,
    '../../utils/haptics': { triggerHaptic() {} },
    '../ui/BottomSheet': { __esModule: true, default: 'Sheet', SheetScrollView: 'Scroll' },
    '../ui/AppButton': 'Button',
    '../ui/CloseButton': 'Button',
    '../ui/IconButton': 'Button',
    '../ui/AppTextInput': 'Input',
    '../schedule/SharedSchedulePreview': 'Preview',
    '../schedule/ScheduleCodeReveal': 'CodeReveal',
    '../schedule/ShareAuthor': 'ShareAuthor',
  });

  let tree;
  await act(async () => { tree = create(React.createElement(ImportModal, { visible: true, onClose() {} })); });
  t.after(async () => act(async () => tree.unmount()));

  const pressPick = () => act(async () => {
    const button = tree.root.findAllByType('Button').find(node => (
      node.findAllByType('Text').some(text => text.props.children === i18n.t('share.import_file', 'en'))
    ));
    await button.props.onPress();
  });

  // 1. Missing/null size: rejected before reading, cache copy deleted.
  const missingSizeUri = 'file:///cache/DocumentPicker/no-size.json';
  nextAsset = { uri: missingSizeUri, size: null };
  await pressPick();
  assert.equal(reads, 0);
  assert.ok(env.removed.includes(missingSizeUri));
  assert.ok(tree.root.findAllByType('Text').some(node => node.props.children === i18n.t('share.import_file_invalid', 'en')));

  // 2. Oversized file: rejected before reading, cache copy deleted.
  const hugeUri = 'file:///cache/DocumentPicker/huge.json';
  env.files.set(hugeUri, Buffer.from('{}'));
  nextAsset = { uri: hugeUri, size: 9 * 1024 * 1024 };
  await pressPick();
  assert.equal(reads, 0);
  assert.equal(env.files.has(hugeUri), false);
  assert.ok(tree.root.findAllByType('Text').some(node => node.props.children === i18n.t('share.import_file_size', 'en')));

  // 3. Invalid JSON: read once, error shown, cache copy deleted.
  const brokenUri = 'file:///cache/DocumentPicker/broken.json';
  env.files.set(brokenUri, Buffer.from('{broken'));
  nextAsset = { uri: brokenUri, size: 7 };
  await pressPick();
  assert.equal(reads, 1);
  assert.equal(env.files.has(brokenUri), false);
  assert.ok(tree.root.findAllByType('Text').some(node => node.props.children === i18n.t('share.import_file_invalid', 'en')));

  // 4. Valid JSON: preview shown, cache copy deleted.
  const validUri = 'file:///cache/DocumentPicker/valid.json';
  env.files.set(validUri, Buffer.from(JSON.stringify({ name: 'Spring Term', schedules: [] })));
  nextAsset = { uri: validUri, size: env.files.get(validUri).length };
  await pressPick();
  assert.equal(reads, 2);
  assert.equal(env.files.has(validUri), false);
  assert.equal(tree.root.findAllByType('Preview').length, 1);
});

test('FileLibraryScreen limits photo preloading to visible slice, blocks double-tap, and checks latest cloud quota pre-upload', async t => {
  const env = environment('android');
  const service = env.attachments();
  const photos = Array.from({ length: 35 }, (_, index) => ({
    id: `photo-${index}`, fileId: `photo-${index}`, name: `photo-${index}.jpg`,
    mimeType: 'image/jpeg', size: 1024 * 1024, storageMode: 'cloud',
    storagePath: `users/account/attachments/photo-${index}/rev/photo-${index}.jpg`,
    cacheKey: `photo-${index}`, cloudRevision: 1, createdAt: 1000 - index,
  }));
  const loadedIds = [];
  const downloads = [];
  const pending = Promise.withResolvers();
  let isOnline = false;
  let pickerCalls = 0;
  let releasePicker;
  const pickerGate = new Promise(resolve => { releasePicker = resolve; });
  let storeCalls = 0;
  const largePdf = { ...nativeDraft(env, 'quota'), size: 19 * 1024 * 1024 };
  let isPremium = false;

  const Context = React.createContext(null);
  const { default: Library } = load('src/pages/Settings/components/FileLibraryScreen.jsx', {
    ...uiMocks,
    '../AccountAccessContext': { useAccountAccess: () => ({ isPremium }) },
    '../../../config/attachmentQuota': { getAccountStorageLimit: getAttachmentStorageLimit },
    '../../../layouts/SettingsScreenLayout': 'Layout',
    '../../../components/ui/SettingsKit/SettingsGroup': 'Group',
    '../../../utils/scheduleDisplay': { getScheduleDisplayName: item => item.name },
    '../../../components/attachments/StagedAttachmentImage': 'Photo',
    '../../../components/ui/TabSwitcher': 'Tabs',
    '../../../context/ScheduleProvider': {
      useScheduleSync: () => ({ isOnline }),
      useScheduleData: () => React.useContext(Context).data,
      useScheduleActions: () => ({ setData: React.useContext(Context).setData }),
    },
    '../../../context/AttachmentImagePreviewContext': { useAttachmentImagePreview: () => ({ openImagePreview() {} }) },
    '../../../context/AppDialogContext': { useAppDialog: () => ({ confirm: async () => false }) },
    '../../../config/themes': { getColors: () => theme },
    '../../../utils/i18n': i18n,
    '../../../utils/haptics': { triggerHaptic() {} },
    '../../../services/attachmentService': {
      ...service,
      getAttachmentCacheState: async (file) => {
        loadedIds.push(file.id);
        if (['photo-0', 'photo-1', 'photo-2'].includes(file.id)) return { status: 'remote' };
        return { status: 'local', uri: `file:///documents/attachments/${file.id}/photo.jpg` };
      },
      ensureLocalAttachment: async (file) => {
        downloads.push(file.id);
        await pending.promise;
        return { ...file, localUri: `file:///documents/attachments/${file.id}/photo.jpg` };
      },
      pickAttachmentFiles: async () => {
        pickerCalls += 1;
        await pickerGate;
        return { attachments: [largePdf], errors: [] };
      },
      storeAttachmentDrafts: async () => {
        storeCalls += 1;
        return [];
      },
    },
  });

  function Harness() {
    const [data, setData] = React.useState({
      global: { fileLibrary: photos }, schedules: [], lang: 'en', user: { uid: 'account' },
    });
    return React.createElement(Context.Provider, { value: { data, setData } }, React.createElement(Library));
  }

  let tree;
  await act(async () => { tree = create(React.createElement(Harness)); });
  t.after(async () => act(async () => tree.unmount()));

  // Only the first 30 visible photos are preloaded, not all 35.
  assert.equal(loadedIds.length, 30);
  assert.equal(loadedIds.includes('photo-34'), false);
  assert.equal(downloads.length, 0);
  const rows = () => tree.root.findAllByType('Text').map(node => String(node.props.children));
  assert.ok(rows().some(text => text.includes(i18n.t('attachments.available_offline', 'en'))));
  assert.ok(rows().some(text => text.includes(i18n.t('attachments.unavailable_offline', 'en'))));
  isOnline = true;
  await act(async () => tree.update(React.createElement(Harness)));
  assert.equal(downloads.length, 2);
  assert.ok(tree.root.findAllByType('Photo').some(node => node.props.uri?.includes('photo-29')));
  await act(async () => pending.resolve());
  assert.equal(downloads.length, 3);

  // Rapid double-tap on add button invokes picker only once and disables the button while active.
  const filesButton = () => tree.root.findAllByType('Button').find(button => button.props.accessibilityLabel === i18n.t('settings.files.add_files', 'en'));
  let firstPress;
  await act(async () => {
    firstPress = filesButton().props.onPress();
    filesButton().props.onPress();
  });
  assert.equal(pickerCalls, 1);
  assert.equal(filesButton().props.disabled, true);

  // Release picker: 35MB existing cloud + 19MB PDF exceeds 50MB quota pre-upload -> never calls storeAttachmentDrafts.
  await act(async () => {
    releasePicker();
    await firstPress;
  });
  assert.equal(storeCalls, 0);
  const expectedQuotaError = service.formatAttachmentError({ attachmentCode: 'storage_limit_reached' }, 'en');
  assert.ok(tree.root.findAllByType('Text').some(node => node.props.children === expectedQuotaError));

  isPremium = true;
  await act(async () => tree.update(React.createElement(Harness)));
  assert.ok(rows().some(text => text.includes('500 MB')));
  await act(async () => filesButton().props.onPress());
  assert.equal(storeCalls, 1);
  isPremium = false;
  await act(async () => tree.update(React.createElement(Harness)));
  assert.ok(rows().some(text => text.includes('50 MB')));
  await act(async () => filesButton().props.onPress());
  assert.equal(storeCalls, 1);
});

test('cloud duplicate scan compares storage hashes, skips other accounts and ignores similar names', async () => {
  const env = environment('web');
  const reads = [];
  env.mocks['../config/firebase'].auth.currentUser = { uid: 'account' };
  env.mocks['firebase/storage'] = {
    ref: (_, path) => path,
    getMetadata: async path => {
      reads.push(path);
      return { size: 3, md5Hash: path.endsWith('c') ? 'different' : 'same' };
    },
  };
  const files = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, name: 'notes.pdf', size: id === 'd' ? 4 : 3,
    storagePath: 'users/' + (id === 'e' ? 'other' : 'account') + '/attachments/' + id }));
  const groups = await env.attachments().findCloudDuplicates(files, 'account');
  assert.deepEqual(groups, [['a', 'b']]);
  assert.equal(reads.length, 3);
});

test('cloud duplicate scanning skips missing objects, keeps library order and stops on account changes', async () => {
  const env = environment();
  const auth = env.mocks['../config/firebase'].auth;
  auth.currentUser = { uid: 'account' };
  const files = ['a', 'missing', 'b'].map(id => ({
    id, size: 3, storagePath: 'users/account/attachments/' + id,
  }));
  let failure = 'storage/object-not-found';
  env.mocks['firebase/storage'] = {
    ref: (_, location) => location,
    getMetadata: async location => {
      if (location.endsWith('missing')) throw Object.assign(new Error('gone'), { code: failure });
      if (location.endsWith('a')) await new Promise(resolve => setImmediate(resolve));
      return { size: 3, md5Hash: 'same' };
    },
  };
  const service = env.attachments();
  assert.deepEqual(await service.findCloudDuplicates(files, 'account'), [['a', 'b']]);
  failure = 'storage/unauthorized';
  await assert.rejects(service.findCloudDuplicates(files, 'account'), { code: failure });
  failure = 'storage/object-not-found';
  const pending = service.findCloudDuplicates(files, 'account');
  auth.currentUser = { uid: 'new' };
  await assert.rejects(pending, { attachmentCode: 'auth_required' });
});

function loadLibraryForDeletion({ getDraftData, setData, confirm, service }) {
  return load('src/pages/Settings/components/FileLibraryScreen.jsx', {
    ...uiMocks,
    '../../../config/attachmentQuota': { getAccountStorageLimit: getAttachmentStorageLimit },
    '../../../layouts/SettingsScreenLayout': 'Layout',
    '../../../layouts/SettingsPresentationContext': { useSettingsPresentation: () => ({ split: false }) },
    '../../../components/ui/SettingsKit/SettingsGroup': 'Group',
    '../../../utils/scheduleDisplay': { getScheduleDisplayName: item => item.name },
    '../../../components/attachments/StagedAttachmentImage': 'Photo',
    '../../../components/ui/TabSwitcher': 'Tabs',
    '../../../context/ScheduleProvider': {
      useScheduleSync: () => ({ isOnline: true }),
      useScheduleData: () => {
        const current = getDraftData();
        return { global: current?.global || {}, lang: 'en', user: { uid: 'account' },
          schedules: current?.schedules.filter(item => !item.isDeleted), deletedSchedules: current?.schedules.filter(item => item.isDeleted) };
      },
      useScheduleActions: () => ({ setData, getDraftData }),
    },
    '../../../context/AttachmentImagePreviewContext': { useAttachmentImagePreview: () => ({}) },
    '../../../context/AppDialogContext': { useAppDialog: () => ({ confirm }) },
    '../../../config/themes': { getColors: () => theme },
    '../../../utils/i18n': i18n,
    '../../../utils/haptics': { triggerHaptic() {} },
    '../../../services/attachmentService': service,
  }).default;
}

test('deleting a library entry preserves offline aliases and observes references added while saving', async t => {
  for (const scenario of ['dated', 'library', 'undo', 'late', 'account', 'last']) {
    const env = environment();
    const service = env.attachments();
    const [file] = await service.storeAttachmentDrafts([nativeDraft(env, 'notes')]);
    const { fileId, localUri, ...standalone } = file;
    const alias = { ...standalone, id: 'alias' };
    const schedule = { id: 's', name: 'School', schedule: [{ week1: [] }] };
    const library = scenario === 'library' ? [file, alias] : [file];
    let current = { global: { fileLibrary: library }, schedules: [schedule] };
    if (scenario === 'dated') schedule.dateLessons = [{ date: '2026-12-27', lessons: [{ attachments: [alias] }] }];
    if (scenario === 'undo') schedule.schedule[0].week1 = [{ attachments: [alias] }];
    const gate = Promise.withResolvers();
    let cleanup;
    const Library = loadLibraryForDeletion({
      getDraftData: () => current,
      setData: (update, options) => {
        assert.equal(options.persistLocally, true);
        current = update(current);
        return gate.promise;
      },
      confirm: async () => true,
      service: { ...service, deleteLocalAttachmentCaches: (...args) => {
        cleanup = service.deleteLocalAttachmentCaches(...args);
        return cleanup;
      } },
    });
    let tree;
    await act(async () => { tree = create(React.createElement(Library)); });
    t.after(async () => act(async () => tree.unmount()));
    const tabs = tree.root.findAllByType('Tabs').find(node => node.props.tabs.some(tab => tab.id === 'files'));
    await act(async () => tabs.props.onTabPress('files'));
    const remove = tree.root.findAllByType('Button').find(node => node.props.accessibilityLabel === i18n.t('attachments.delete', 'en'));
    await act(async () => remove.props.onPress());
    assert.equal(current.global.fileLibrary.length, library.length - 1);
    assert.equal(cleanup, undefined);
    if (scenario === 'late') current = { ...current, schedules: [{ ...schedule, tasks: [{ attachments: [alias] }] }] };
    if (scenario === 'account') current = null;
    await act(async () => {
      gate.resolve();
      await new Promise(resolve => setImmediate(resolve));
      await cleanup;
    });
    service.setAttachmentNetworkAvailable(false);
    if (scenario === 'account') assert.equal(cleanup, undefined);
    if (scenario === 'last') await assert.rejects(service.ensureLocalAttachment(file), { attachmentCode: 'local_missing' });
    else assert.equal((await service.ensureLocalAttachment(alias)).cacheState, 'local', scenario);
  }
});

test('cleanup protects linked copies and rechecks the current schedules after confirmation', async t => {
  const env = environment();
  const fileLibrary = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(id => ({
    id, name: id + '.pdf', storagePath: 'users/account/attachments/' + id, size: 10, createdAt: 100,
  }));
  const original = { id: 'one', name: 'College', tasks: [{ attachments: [{ fileId: 'b' }] }] };
  const retained = { date: '2026-12-21', lessons: [{ attachments: [{ fileId: 'g' }] }] };
  const deleted = { id: 'two', name: 'Previous term', isDeleted: true,
    dateLessons: [retained, { date: '2026-12-28', lessons: [null, { attachments: [{ fileId: 'c' }, { fileId: 'g' }] }] }],
    schedule: [{ week1: [{ attachments: [{ id: 'old-link', storagePath: fileLibrary[2].storagePath }] }] }] };
  let current = { global: { fileLibrary }, schedules: [original, deleted] };
  const cleared = [];
  const searching = Promise.withResolvers();
  let confirm = async () => true;
  const Library = loadLibraryForDeletion({
    getDraftData: () => current,
    setData: updater => { current = updater(current); },
    confirm: () => confirm(),
    service: {
      ...env.attachments(),
      findCloudDuplicates: async () => { await searching.promise; return [['a', 'b', 'c'], ['d', 'e']]; },
      deleteLocalAttachmentCaches: async items => cleared.push(...items.map(item => item.id)),
    },
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Library)); });
  t.after(async () => act(async () => tree.unmount()));
  const button = key => tree.root.findAllByType('Button').find(node => node.props.label === i18n.t('settings.files.' + key, 'en'));
  const bulk = () => tree.root.findAllByType('Button').find(node => node.props.label?.startsWith('Delete ·'));
  const checks = () => tree.root.findAllByType('Button').filter(node => node.props.accessibilityRole === 'checkbox');
  const selected = () => checks().filter(node => node.props.accessibilityState.checked).map(node => node.props.accessibilityLabel[0]);
  await act(async () => button('unused').props.onPress());
  await act(async () => button('select_unused').props.onPress());
  assert.deepEqual(selected(), ['a', 'd', 'e', 'f']);
  const gate = Promise.withResolvers();
  confirm = () => gate.promise;
  const removing = bulk().props.onPress();
  const linked = { ...original, subjects: [{ attachments: [{ libraryId: 'f' }] }] };
  current = { ...current, schedules: [linked, deleted] };
  await act(async () => { gate.resolve(true); await removing; });
  assert.equal(current.global.fileLibrary, fileLibrary);
  assert.equal(current.schedules[0], linked);
  assert.equal(current.global.attachmentDeletionQueue, undefined);
  assert.deepEqual(cleared, []);
  assert.ok(tree.root.findAllByType('Text').some(node => node.props.children === i18n.t('attachments.errors.library_changed', 'en')));

  await act(async () => { button('duplicates').props.onPress(); });
  assert.equal(tree.root.findAllByType('Loader').length, 1);
  await act(async () => searching.resolve());
  assert.equal(tree.root.findAllByType('Loader').length, 0);
  await act(async () => button('select_copies').props.onPress());
  assert.deepEqual(selected(), ['a', 'e']);
  const linkedAgain = { ...linked, subjects: [{ attachments: [{ fileId: 'a' }, { fileId: 'f' }] }] };
  current = { ...current, schedules: [linkedAgain, deleted] };
  await act(async () => tree.update(React.createElement(Library)));
  assert.deepEqual(selected(), ['e']);
  confirm = async () => true;
  await act(async () => bulk().props.onPress());
  assert.deepEqual(cleared, ['e']);
  assert.deepEqual(current.global.fileLibrary.map(file => file.id), ['a', 'b', 'c', 'd', 'f', 'g']);
  assert.deepEqual(current.global.attachmentDeletionQueue, [{ storagePath: fileLibrary[4].storagePath, fileId: 'e' }]);
  assert.equal(current.schedules[0], linkedAgain);
  assert.equal(current.schedules[1], deleted);
  await act(async () => tree.update(React.createElement(Library)));
  await act(async () => button('largest').props.onPress());
  const legacy = checks().find(node => node.props.accessibilityLabel.startsWith('c.pdf'));
  await act(async () => legacy.props.onPress());
  confirm = async () => {
    current = { ...current, global: { ...current.global, fileLibrary: current.global.fileLibrary.map(file =>
      file.id === 'c' ? { ...file, name: 'renamed.pdf' } : file) } };
    return true;
  };
  await act(async () => bulk().props.onPress());
  assert.deepEqual(cleared, ['e']);
  assert.equal(current.schedules[1], deleted);
  await act(async () => tree.update(React.createElement(Library)));
  await act(async () => button('largest').props.onPress());
  const renamed = checks().find(node => node.props.accessibilityLabel.startsWith('renamed.pdf'));
  await act(async () => renamed.props.onPress());
  confirm = async () => true;
  await act(async () => bulk().props.onPress());
  assert.deepEqual(cleared, ['e', 'c']);
  assert.equal(current.schedules[1].schedule[0].week1[0].attachments, undefined);
  assert.equal(current.schedules[1].dateLessons[0], retained);
  assert.deepEqual(current.schedules[1].dateLessons[1].lessons, [null, { attachments: [{ fileId: 'g' }] }]);
});

test('Live sharing shows the owner only after they opt in', async t => {
  const calls = [];
  const { Modal } = shareUIEnvironment({ user: { uid: 'owner', displayName: 'Олена' }, liveService: {
    getLiveShare: async () => null,
    changeLiveSchedule: async (_uid, operation) => {
      calls.push(operation);
      return { code: 'LIVE' + 'C'.repeat(28), showAuthor: operation.showAuthor };
    },
  } });
  let tree;
  await act(async () => { tree = create(React.createElement(Modal, { visible: true, scheduleToShare: { ...schedule(), id: 'share-ui' }, onClose() {} })); });
  t.after(async () => { await act(async () => tree.unmount()); });
  await act(async () => tree.root.findAllByType('TabSwitcher')[0].props.onTabPress('live'));
  const author = () => tree.root.findAllByType('Row').find(item => item.props.label === 'Показувати моє ім’я та фото');
  assert.equal(author().props.accessibilityState.checked, false);
  await act(async () => author().props.onPress());
  await act(async () => tree.root.findAllByType('Button').find(item => item.props.label === 'Створити код підписки').props.onPress());
  assert.equal(calls[0].showAuthor, true);
});

test('Live sharing starts with classes only, reuses a code and asks before stopping it', async t => {
  let existing;
  const calls = [];
  const { Modal, shared, clipboard } = shareUIEnvironment({ user: { uid: 'owner' }, liveService: {
    getLiveShare: async () => existing,
    changeLiveSchedule: async (uid, operation) => {
      assert.equal(uid, 'owner');
      calls.push(operation);
      if (operation.action === 'collaboration') return { archives: [], backups: [], events: [] };
      existing = operation.action === 'publish' ? { code: 'LIVE' + 'B'.repeat(28), allowTasks: operation.allowTasks, requireApproval: operation.requireApproval } : null;
      return existing || { stopped: true };
    },
  } });
  const render = visible => React.createElement(Modal, { visible, scheduleToShare: { ...schedule(), id: 'share-ui' }, onClose() {} });
  let tree;
  await act(async () => { tree = create(render(true)); });
  t.after(async () => { await act(async () => tree.unmount()); });
  const liveTab = () => tree.root.findAllByType('TabSwitcher')[0].props.onTabPress('live');
  const row = label => tree.root.findAllByType('Row').find(item => item.props.label === label);
  await act(async () => liveTab());
  assert.equal(row('Показувати моє ім’я та фото'), undefined);
  assert.equal(row('Лише з мого дозволу').props.accessibilityState.checked, false);
  await act(async () => row('Лише з мого дозволу').props.onPress());
  assert.equal(row('Поширювати завдання').props.accessibilityState.checked, false);
  await act(async () => row('Поширювати завдання').props.onPress());
  await act(async () => tree.root.findAllByType('Button').find(item => item.props.label === 'Створити код підписки').props.onPress());
  await act(async () => row('Скопіювати код доступу').props.onPress());
  const code = 'LIVE' + 'B'.repeat(28);
  assert.deepEqual(clipboard, [code]);
  await act(async () => tree.root.findAllByType('Button').find(item => item.props.label === 'Скопіювати посилання').props.onPress());
  assert.equal(clipboard[1], require('../src/config/website.cjs').WEB_APP_URL + '/share/' + code);
  assert.equal(calls[0].scheduleId, 'share-ui');
  assert.equal(calls[0].allowTasks, true);
  assert.equal(calls[0].requireApproval, true);
  assert.equal(calls[0].showAuthor, false, 'an account without a name has nothing to show');
  assert.equal(tree.root.findByType('Members').props.requireApproval, true);
  assert.equal(row('Резервні копії й журнал змін'), undefined);
  assert.equal(shared.length, 0);
  await act(async () => tree.update(render(false)));
  await act(async () => tree.update(render(true)));
  await act(async () => liveTab());
  await act(async () => row('Припинити поширення').props.onPress());
  assert.equal(calls.length, 1);
  await act(async () => row('Відкликати код').props.onPress());
  assert.equal(calls[1].action, 'stop');
  assert.equal(calls[1].code, 'LIVE' + 'B'.repeat(28));
  await act(async () => row('Резервні копії й журнал змін').props.onPress());
  assert.deepEqual(calls[2], { action: 'collaboration', scheduleId: 'share-ui' });
  assert.ok(row('Для попередніх кодів немає записів'));
  assert.equal(row('Створити резервну копію'), undefined);
});

test('a delayed confirmation cannot restore or delete a backup after switching schedules', async t => {
  const archiveCode = 'LIVE' + 'B'.repeat(28);
  const at = Date.UTC(2026, 10, 8);
  const calls = [];
  let confirmation;
  const confirm = t.mock.fn(() => confirmation.promise);
  const { Modal } = shareUIEnvironment({ user: { uid: 'owner' }, lang: 'en', dialog: { confirm }, liveService: {
    getLiveShare: async () => null,
    changeLiveSchedule: async (uid, operation) => {
      calls.push(operation);
      return { archiveCode, archives: [{ code: archiveCode, at }], sourceVersion: 8, events: [],
        backups: [{ id: 'copy', version: 5, actor: 'owner', at }] };
    },
  } });
  const render = id => React.createElement(Modal, { visible: true, scheduleToShare: { ...schedule(), id }, onClose() {} });
  let tree;
  await act(async () => { tree = create(render('share-ui')); });
  t.after(async () => act(async () => tree.unmount()));
  for (const action of ['restore', 'delete']) {
    confirmation = Promise.withResolvers();
    await act(async () => tree.update(render('share-ui')));
    await act(async () => tree.root.findByType('TabSwitcher').props.onTabPress('live'));
    await act(async () => tree.root.findByProps({ label: 'Backups and change log' }).props.onPress());
    const control = action === 'restore' ? tree.root.findByProps({ label: 'Restore' })
      : tree.root.findByProps({ tooltip: 'Delete backup' });
    await act(async () => { void control.props.onPress(); void control.props.onPress(); });
    await act(async () => tree.update(render('other')));
    await act(async () => confirmation.resolve(true));
  }
  assert.equal(confirm.mock.callCount(), 2);
  assert.deepEqual(calls, Array(2).fill({ action: 'collaboration', scheduleId: 'share-ui' }));
});

test('owners can choose, inspect and recover a stopped live share without creating a code', async t => {
  const calls = [], confirmations = [], choices = [];
  const archives = [{ code: 'LIVE' + 'B'.repeat(28), at: Date.UTC(2026, 10, 8) },
    { code: 'LIVE' + 'A'.repeat(28), at: Date.UTC(2025, 10, 8) }];
  const older = archives[1].code;
  const backup = { id: 'copy', version: 5, actor: 'owner', at: archives[1].at };
  let sourceVersion = 8, selection, confirmed = false;
  const { Modal } = shareUIEnvironment({ user: { uid: 'owner' }, lang: 'en', dialog: {
    choose: async options => { choices.push(options); return selection; },
    confirm: async options => { confirmations.push(options); return confirmed; },
  }, liveService: {
    getLiveShare: async () => null,
    changeLiveSchedule: async (uid, operation) => {
      assert.equal(uid, 'owner');
      calls.push(operation);
      if (operation.action === 'restoreBackup') { sourceVersion++; return { updated: true }; }
      if (operation.action === 'deleteBackup') return { updated: true };
      const archiveCode = operation.archiveCode || archives[0].code;
      return { archives, archiveCode, sourceVersion, backups: archiveCode === older ? [backup] : [],
        nextCursor: !operation.cursor && 'first', events: operation.cursor ? [
          { id: 'v5', action: 'updateClass', actor: 'AA-01', at: backup.at },
        ] : [] };
    },
  } });
  let tree;
  await act(async () => { tree = create(React.createElement(Modal, {
    visible: true, scheduleToShare: { ...schedule(), id: 'share-ui' }, onClose() {},
  })); });
  t.after(async () => act(async () => tree.unmount()));
  const row = label => tree.root.findAllByType('Row').find(node => node.props.label === label);
  const press = label => act(async () => row(label).props.onPress());
  const tab = id => act(async () => tree.root.findAllByType('TabSwitcher')
    .find(node => node.props.tabs.some(item => item.id === id)).props.onTabPress(id));
  assert.equal(row('Backups and change log'), undefined);
  await tab('live');
  assert.deepEqual(calls, []);
  await press('Backups and change log');
  assert.match(row('Live code').props.value, /2026.*…BBBBBB$/);
  assert.ok(row('No backups yet'));
  assert.equal(row('Back up classes'), undefined);
  await press('Live code');
  assert.equal(calls.length, 1, 'dismissing the chooser makes no request');
  assert.match(choices[0].options[1].label, /2025.*…AAAAAA$/);
  assert.ok(!choices[0].options[1].label.includes(older));
  selection = older;
  await press('Live code');
  const target = { scheduleId: 'share-ui', archiveCode: older };
  assert.deepEqual(calls.at(-1), { action: 'collaboration', ...target });
  assert.match(row('Live code').props.value, /2025.*…AAAAAA$/);
  await tab('events');
  await press('Show earlier changes');
  assert.deepEqual(calls.at(-1), { action: 'collaboration', ...target, cursor: 'first' });
  assert.equal(row('Class changed').props.value, 'AA-01');
  await tab('backups');
  const restore = () => act(async () => tree.root.findAllByType('Button').find(node => node.props.label === 'Restore').props.onPress());
  await restore();
  assert.equal(calls.length, 3);
  assert.match(confirmations[0].message, /Sharing stays off/);
  confirmed = true;
  await restore();
  assert.deepEqual(calls.slice(-2), [
    { action: 'restoreBackup', ...target, sourceVersion: 8, backupId: backup.id },
    { action: 'collaboration', ...target },
  ]);
  await act(async () => tree.root.findAllByType('IconButton').find(node => node.props.tooltip === 'Delete backup').props.onPress());
  assert.deepEqual(calls.slice(-2), [
    { action: 'deleteBackup', ...target, sourceVersion: 9, backupId: backup.id },
    { action: 'collaboration', ...target },
  ]);
  assert.ok(confirmations.every(item => item.destructive));
});
