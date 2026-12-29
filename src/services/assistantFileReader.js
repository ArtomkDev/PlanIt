import { Platform } from 'react-native';
import { File as NativeFile, FileMode } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import { unzipSync } from 'fflate';
import { MAX_BYTES } from '../../functions/src/scheduleRecognition/contract.cjs';
import { assistantFileKind, fileExcerpt, looksLikeTimetable } from '../utils/assistantFiles';
import { recordLog } from '../utils/appLog';
import { aiFailureCode } from './aiDiagnostics';
import { ensureLocalAttachment } from './attachmentService';

const TEXT_BYTES = 64 * 1024;
const PART_BYTES = 4 * 1024 * 1024;
const READ_TIMEOUT = 45_000;
const OFFICE = {
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    { part: name => name === 'word/document.xml', breaks: /<\/w:p>/g },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation':
    { part: name => /^ppt\/slides\/slide\d+\.xml$/.test(name), breaks: /<\/a:p>/g },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
    { part: name => name === 'xl/sharedStrings.xml', breaks: /<\/si>/g },
};
const ARCHIVES = ['application/zip', 'application/x-zip-compressed'];
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

async function readBytes(draft, limit) {
  if (Platform.OS === 'web') return new Uint8Array(await draft.file.slice(0, limit).arrayBuffer());
  const handle = new NativeFile(draft.localUri).open(FileMode.ReadOnly);
  try {
    return await handle.readBytes(Math.min(limit, draft.size || limit));
  } finally {
    handle.close();
  }
}

const character = code => code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';

function xmlText(xml, breaks) {
  return xml.replace(breaks, '\n').replace(/<(?:w|a):tab\/>/g, ' ').replace(/<[^>]*>/g, '')
    .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (match, decimal, hex, name) => decimal ? character(Number(decimal))
      : hex ? character(parseInt(hex, 16)) : ENTITIES[name] ?? match);
}

function readOffice(bytes, { part, breaks }) {
  const parts = unzipSync(bytes, { filter: entry => part(entry.name) && entry.originalSize <= PART_BYTES });
  return Object.keys(parts).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map(name => xmlText(new TextDecoder().decode(parts[name]), breaks)).join('\n');
}

function listArchive(bytes) {
  const names = [];
  unzipSync(bytes, { filter: entry => {
    if (names.length < 60 && !entry.name.endsWith('/') && !entry.name.startsWith('__MACOSX/')) names.push(entry.name);
    return false;
  } });
  return names.join('\n');
}

async function recognize(source, signal, setJob) {
  if (!(source.size <= MAX_BYTES)) return { text: '' };
  const { readLocalSchedule } = require('./recognition/localSchedule');
  return readLocalSchedule([source], signal, setJob, null, true);
}

const loadThumbnails = () => {
  try {
    return require('expo-video-thumbnails');
  } catch {
    return null;
  }
};

const once = (target, event) => new Promise((resolve, reject) => {
  target.addEventListener(event, resolve, { once: true });
  target.addEventListener('error', reject, { once: true });
});

// The browser reads the length of a recording and draws one early frame of a video.
async function readWebMedia(draft, video) {
  const url = URL.createObjectURL(draft.file);
  const media = document.createElement(video ? 'video' : 'audio');
  media.preload = 'metadata';
  media.muted = true;
  try {
    media.src = url;
    await once(media, 'loadedmetadata');
    const duration = Number.isFinite(media.duration) ? media.duration : 0;
    if (!video || !media.videoWidth) return { duration };
    media.currentTime = Math.min(2, duration / 2);
    await once(media, 'seeked');
    const canvas = document.createElement('canvas');
    canvas.width = media.videoWidth;
    canvas.height = media.videoHeight;
    canvas.getContext('2d').drawImage(media, 0, 0);
    const frame = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    return { duration, frame };
  } finally {
    media.removeAttribute('src');
    media.load();
    URL.revokeObjectURL(url);
  }
}

async function readVideoFrame(draft, signal, setJob, duration) {
  if (Platform.OS === 'web') {
    const { frame } = await readWebMedia(draft, true);
    if (!frame) return '';
    const uri = URL.createObjectURL(frame);
    try {
      return (await recognize({ uri, file: frame, size: frame.size, photo: true, type: 'image/jpeg' }, signal, setJob)).text;
    } finally {
      URL.revokeObjectURL(uri);
    }
  }
  const thumbnails = loadThumbnails();
  if (!thumbnails) return '';
  const { uri } = await thumbnails.getThumbnailAsync(draft.localUri, { time: Math.min(2000, (duration || 0) * 500), quality: 0.8 });
  try {
    const { size } = await FileSystem.getInfoAsync(uri);
    return (await recognize({ uri, size, photo: true, type: 'image/jpeg' }, signal, setJob)).text;
  } finally {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  }
}

async function readContent(draft, kind, signal, setJob) {
  const type = draft.mimeType;
  if (type.startsWith('text/')) return { text: new TextDecoder().decode(await readBytes(draft, TEXT_BYTES)) };
  if (OFFICE[type]) return { text: readOffice(await readBytes(draft, draft.size), OFFICE[type]) };
  if (ARCHIVES.includes(type)) return { text: listArchive(await readBytes(draft, draft.size)) };
  if (kind === 'image' || kind === 'pdf') {
    const source = { uri: draft.localUri, file: draft.file, size: draft.size, name: draft.name, photo: kind === 'image', type };
    return recognize(source, signal, setJob);
  }
  if (kind === 'video' || kind === 'audio') {
    // The image picker reports milliseconds; the browser reads seconds from the file itself.
    let duration = draft.duration > 0 ? draft.duration / 1000 : 0;
    if (!duration && Platform.OS === 'web') duration = (await readWebMedia(draft, false)).duration;
    const text = kind === 'video' ? await readVideoFrame(draft, signal, setJob, duration) : '';
    return { text, duration };
  }
  return { text: '' };
}

function limited(signal) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, READ_TIMEOUT);
  return { signal: controller.signal, done: () => { clearTimeout(timer); signal.removeEventListener('abort', stop); } };
}

// Reads what the assistant may know about a picked file. A file it cannot read keeps only its name, type and size.
export async function analyzeAssistantFile(draft, { signal, setJob }) {
  const kind = assistantFileKind(draft.mimeType);
  const info = { kind };
  const scope = limited(signal);
  try {
    const { text, pages, duration } = await readContent(draft, kind, scope.signal, setJob);
    Object.assign(info, fileExcerpt(text));
    if (Number.isInteger(pages) && pages > 0) info.pages = pages;
    if (duration >= 1) info.duration = Math.min(86_400, Math.round(duration));
    if (['image', 'pdf', 'document'].includes(kind) && looksLikeTimetable(text, draft.name)) info.timetable = true;
  } catch (error) {
    if (signal.aborted) throw new Error('aborted');
    recordLog('warn', 'AI assistant file analysis failed', { code: scope.signal.aborted ? 'timeout' : aiFailureCode(error) });
  } finally {
    scope.done();
  }
  return info;
}

// Schedule recognition releases its sources when it closes, so it gets its own copy of the stored file.
export async function toRecognitionSource(file) {
  if (file.size > MAX_BYTES) throw new Error('size');
  const local = await ensureLocalAttachment(file);
  const photo = file.mimeType.startsWith('image/');
  if (Platform.OS === 'web') {
    const blob = await (await fetch(local.localUri)).blob();
    const copy = new File([blob], file.name, { type: file.mimeType });
    return { uri: URL.createObjectURL(copy), file: copy, size: copy.size, name: file.name, photo, type: file.mimeType };
  }
  const uri = FileSystem.cacheDirectory + 'assistant-' + Date.now() + '-' + file.name.replace(/[^\w.-]+/g, '_');
  await FileSystem.copyAsync({ from: local.localUri, to: uri });
  return { uri, size: file.size, name: file.name, photo, type: file.mimeType };
}
