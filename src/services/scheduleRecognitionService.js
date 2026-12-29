import { orbitEnabled } from '../config/storeEdition.cjs';
import { editionQuota } from './aiQuota';
import { runAiRequest } from './aiDiagnostics';
import { MAX_FILES, MAX_BYTES, RECOGNITION_CONSENT, RECOGNITION_LIMITS } from '../../functions/src/scheduleRecognition/contract.cjs';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { File as NativeFile, FileMode } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import { app, auth } from '../config/firebase';
import { inferAttachmentMimeType } from './attachmentService';

export const MAX_PHOTOS = MAX_FILES;
const documents = ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
const photos = ['image/jpeg', 'image/png', 'image/webp'];
if (Platform.OS !== 'web') photos.push('image/heic', 'image/heif');
const INSTALLATION_KEY = 'planit_recognition_installation';

export async function releaseSource({ uri }) {
  if (Platform.OS === 'web') {
    if (uri?.startsWith('blob:')) URL.revokeObjectURL(uri);
  } else if (FileSystem.cacheDirectory && uri?.startsWith(FileSystem.cacheDirectory)) {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  }
}

async function checkSourceHeader(source) {
  const length = 512;
  let header;
  try {
    if (Platform.OS === 'web') {
      header = await source.file.slice(0, length).text();
    } else {
      const handle = new NativeFile(source.uri).open(FileMode.ReadOnly);
      try {
        header = new TextDecoder().decode(await handle.readBytes(length));
      } finally {
        handle.close();
      }
    }
  } catch {
    throw new Error('invalid');
  }
  if (/^\s*<(?:!doctype\s+html|html|head|body)\b/i.test(header)) throw new Error('webpage');
}

export async function pickRecognitionSource(source, selected, dropped) {
  if (source === 'camera' && Platform.OS !== 'web' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
    throw new Error('camera_denied');
  }
  const options = { mediaTypes: ['images'], quality: 1, exif: false, allowsEditing: false };
  let result;
  if (dropped) {
    if (dropped.length > MAX_PHOTOS - selected.length) throw new Error('size');
    result = { assets: Array.from(dropped, file => ({ file, uri: URL.createObjectURL(file) })) };
  } else if (source === 'photos' && Platform.OS === 'web') {
    // The web image picker decodes every selected file before it can enforce selectionLimit.
    result = await DocumentPicker.getDocumentAsync({ type: photos, multiple: true, base64: false });
  } else if (source === 'document') {
    result = await DocumentPicker.getDocumentAsync({ type: documents, multiple: false, copyToCacheDirectory: true, base64: false });
  } else if (source === 'camera') {
    result = await ImagePicker.launchCameraAsync({ ...options, cameraType: ImagePicker.CameraType.back });
  } else {
    result = await ImagePicker.launchImageLibraryAsync({
      ...options, allowsMultipleSelection: selected.length < MAX_PHOTOS - 1, selectionLimit: MAX_PHOTOS - selected.length,
    });
  }
  if (result.canceled) return [];
  try {
    if (result.assets.length > MAX_PHOTOS - selected.length) throw new Error('size');
    let total = selected.reduce((sum, file) => sum + file.size, 0);
    const next = [];
    for (const file of result.assets) {
      const name = file.file?.name || file.fileName || file.name;
      const type = inferAttachmentMimeType(name, file.file?.type || file.mimeType, source === 'camera' ? 'image/jpeg' : '');
      if (type === 'text/html' || type === 'application/xhtml+xml') throw new Error('webpage');
      const photo = photos.includes(type);
      if (!photo && (!documents.includes(type) || selected.length || result.assets.length !== 1)) throw new Error('invalid');
      const size = file.file?.size ?? file.size ?? file.fileSize ?? (await FileSystem.getInfoAsync(file.uri)).size;
      if (!Number.isSafeInteger(size) || size <= 0) throw new Error('invalid');
      total += size;
      if (total > MAX_BYTES || file.width * file.height > 32_000_000) throw new Error('size');
      next.push({ uri: file.uri, file: file.file, size, name, photo, type });
    }
    for (const item of next) await checkSourceHeader(item);
    return next;
  } catch (error) {
    await Promise.allSettled(result.assets.map(releaseSource));
    throw error;
  }
}

export async function encodeSource(source) {
  if (Platform.OS === 'web') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('invalid'));
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.readAsDataURL(source.file);
    });
  }
  if (source.type === 'image/heic' || source.type === 'image/heif') {
    const converted = await ImageManipulator.manipulateAsync(source.uri, [],
      { format: ImageManipulator.SaveFormat.JPEG, compress: 0.92, base64: true });
    try { return converted.base64; } finally { await releaseSource(converted); }
  }
  return FileSystem.readAsStringAsync(source.uri, { encoding: FileSystem.EncodingType.Base64 });
}

export async function editRecognitionPhoto(source, action, otherBytes = 0) {
  const format = source.type === 'image/jpeg' ? ImageManipulator.SaveFormat.JPEG : ImageManipulator.SaveFormat.PNG;
  const photo = await ImageManipulator.manipulateAsync(source.uri, [action], { format, compress: 0.98 });
  try {
    const file = Platform.OS === 'web' ? await (await fetch(photo.uri)).blob() : undefined;
    const size = file?.size ?? (await FileSystem.getInfoAsync(photo.uri)).size;
    if (!Number.isSafeInteger(size) || size <= 0 || otherBytes + size > MAX_BYTES) throw new Error('size');
    return { ...photo, name: source.name, file, type: 'image/' + format, photo: true, size };
  } catch (error) {
    await releaseSource(photo);
    throw error;
  }
}

async function loadInstallation() {
  let installation = await AsyncStorage.getItem(INSTALLATION_KEY);
  if (!installation) {
    installation = Crypto.randomUUID();
    await AsyncStorage.setItem(INSTALLATION_KEY, installation);
  }
  return installation;
}

let pendingInstallation;
function getInstallation() {
  pendingInstallation ??= loadInstallation().finally(() => { pendingInstallation = null; });
  return pendingInstallation;
}

async function submit(payload, guest, signal, trace) {
  trace.stage = 'verification';
  trace.status = undefined;
  const user = auth.currentUser;
  if (!guest && !user) throw new Error('verification');
  const headers = { 'Content-Type': 'application/json' };
  let installation;
  try {
    const { getRecognitionToken } = require('./recognitionAppCheck');
    const [device, verification, token] = await Promise.all([
      getInstallation(), getRecognitionToken(signal), !guest && user.getIdToken(),
    ]);
    installation = device;
    headers['X-Firebase-AppCheck'] = verification;
    if (!guest) headers.Authorization = 'Bearer ' + token;
  } catch (error) {
    if (error?.message === 'verification_timeout') trace.stage = 'app_check_timeout';
    else if (error?.code?.startsWith?.('appCheck/')) trace.stage = 'app_check';
    throw new Error('verification');
  }
  if (signal.aborted || (!guest && user !== auth.currentUser)) throw new Error('verification');
  trace.stage = 'network';
  const response = await fetch('https://europe-west1-' + app.options.projectId + '.cloudfunctions.net/recognizeSchedule', {
    method: 'POST', signal, headers, body: JSON.stringify({ installation, ...payload }),
  });
  trace.status = response.status;
  trace.stage = response.ok ? 'response' : 'http';
  if (!guest && user !== auth.currentUser) throw new Error('verification');
  if (response.status === 413) throw new Error('size');
  const data = await response.json();
  if (signal.aborted || (!guest && user !== auth.currentUser)) throw new Error('verification');
  if (data.quota) data.quota = editionQuota(data.quota, RECOGNITION_LIMITS.free);
  if (!response.ok) {
    const code = response.status === 429 ? 'limit' : data.error;
    throw Object.assign(new Error(code), { quota: data.quota });
  }
  return data;
}

export function getRecognitionQuota(guest, signal, uid) {
  return runAiRequest('recognition', 'quota', signal, trace => readQuota(guest, signal, uid, trace));
}

async function readQuota(guest, signal, uid, trace) {
  if (!guest && auth.currentUser?.uid !== uid) throw new Error('verification');
  const { quota } = await submit({ action: 'quota' }, guest, signal, trace);
  if (!quota) throw new Error('unavailable');
  return quota;
}

export function recognizeSchedule(sources, options) {
  return runAiRequest('recognition', 'scan', options.signal, trace => scan(sources, options, trace));
}

async function scan(sources, { guest, adult, consent, signal, cache, retry = false, cacheOnly = false }, trace) {
  if (!adult || (!consent && !cacheOnly)) throw new Error('consent');
  if (!sources.length || sources.length > MAX_PHOTOS) throw new Error('size');
  const actor = guest ? 'guest' : auth.currentUser?.uid;
  const files = [];
  let length = 0;
  for (const source of sources) {
    if (signal.aborted) throw new Error('unavailable');
    const encoded = await encodeSource(source);
    length += encoded.length;
    if (length > MAX_BYTES * 4 / 3 + 8) throw new Error('size');
    files.push(encoded);
  }
  const fingerprint = cache && actor && actor + ':' + await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256, files.join('.'));
  if (signal.aborted || (!guest && actor !== auth.currentUser?.uid)) throw new Error('verification');
  if (!retry && fingerprint && cache.has(fingerprint)) return { ...cache.get(fingerprint), reused: true };
  if (cacheOnly) throw new Error('cache_miss');
  if (!orbitEnabled && !guest) {
    const quota = await readQuota(false, signal, actor, trace);
    trace.stage = 'quota';
    if (quota.used >= quota.limit || quota.device?.used >= quota.device?.limit) {
      throw Object.assign(new Error('limit'), { quota });
    }
  }
  const requestId = Crypto.randomUUID();
  const { draft, quota } = await submit({ action: 'recognize', consent: RECOGNITION_CONSENT, adult, requestId, files }, guest, signal, trace);
  if (!Array.isArray(draft?.slots) || !Array.isArray(draft?.lessons)) {
    throw Object.assign(new Error('unavailable'), { quota });
  }
  if (!signal.aborted && fingerprint) {
    cache.set(fingerprint, { draft, requestId });
    if (cache.size > 3) cache.delete(cache.keys().next().value);
  }
  return { draft, requestId, quota };
}

export const reportRecognition = (requestId, guest, signal) => runAiRequest('recognition', 'report', signal, trace =>
  submit({ action: 'report', requestId }, guest, signal, trace));
