const { MAX_ATTACHMENT_SIZE_BYTES, MAX_ATTACHMENTS_PER_ENTITY } = require('./attachmentLimits.cjs');
const { EXTENSION_BY_MIME } = require('./attachmentTypes.cjs');

// Schedule attachments stay private until the sharing and review workflow ships.
const scheduleFileSharing = { enabled: false };
const MAX_SHARED_FILES = 300;
const validSharedFileKey = key => typeof key === 'string' && /^[a-f0-9-]{32,64}$/.test(key);
const ownerAttachmentPath = (path, uid) => typeof path === 'string' && path.length <= 700
  && path.startsWith('users/' + uid + '/attachments/')
  && path.split('/').slice(3).every(part => part && part !== '.' && part !== '..' && !/[\\\x00-\x1f]/.test(part));

function sharedFileLibrary(global, uid) {
  const queued = new Set(Array.isArray(global?.attachmentDeletionQueue) ? global.attachmentDeletionQueue.map(file => file?.storagePath) : []);
  const files = Array.isArray(global?.fileLibrary) ? global.fileLibrary : [];
  return files.filter(file => file?.storageMode !== 'local' && ownerAttachmentPath(file?.storagePath, uid)
    && !queued.has(file.storagePath) && Number.isSafeInteger(file.size) && file.size > 0
    && file.size <= MAX_ATTACHMENT_SIZE_BYTES && Object.hasOwn(EXTENSION_BY_MIME, file.mimeType)
    && EXTENSION_BY_MIME[file.mimeType] !== 'zip');
}

// The same projection runs while sanitizing a snapshot and while resolving a live schedule.
function createSharedFileProjection(files, createKey) {
  const byId = new Map(files.filter(file => file.id).map(file => [file.id, file]));
  const byPath = new Map(files.map(file => [file.storagePath, file]));
  const keys = new Map();
  const selected = new Map();

  const projectFiles = entity => {
    if (!Array.isArray(entity.attachments)) return undefined;
    const result = new Set();
    for (const ref of entity.attachments.slice(0, MAX_ATTACHMENTS_PER_ENTITY)) {
      const id = ref?.fileId || ref?.libraryId;
      const file = id ? byId.get(id) : byPath.get(ref?.storagePath);
      if (!file || (ref?.storagePath && ref.storagePath !== file.storagePath)) continue;
      if (!keys.has(file.storagePath)) {
        const key = createKey(file.storagePath);
        if (!validSharedFileKey(key)) throw new Error('invalid_file_key');
        selected.set(key, file);
        keys.set(file.storagePath, key);
      }
      result.add(keys.get(file.storagePath));
    }
    // An empty override suppresses files inherited from the subject.
    return [...result];
  };
  return { projectFiles, selected };
}

function projectedFileKeys(schedule) {
  const keys = new Set();
  const add = entity => {
    if (!Array.isArray(entity?.sharedFileKeys)) return;
    for (const key of entity.sharedFileKeys.slice(0, MAX_ATTACHMENTS_PER_ENTITY)) {
      if (validSharedFileKey(key)) keys.add(key);
    }
  };
  for (const subject of schedule.subjects || []) add(subject);
  for (const day of schedule.schedule || []) {
    for (const lessons of Object.values(day || {})) {
      if (Array.isArray(lessons)) lessons.forEach(add);
    }
  }
  for (const date of schedule.dateLessons || []) date?.lessons?.forEach(add);
  for (const task of schedule.tasks || []) add(task);
  return keys;
}

module.exports = {
  scheduleFileSharing, MAX_SHARED_FILES, validSharedFileKey, ownerAttachmentPath, sharedFileLibrary, createSharedFileProjection, projectedFileKeys,
};
