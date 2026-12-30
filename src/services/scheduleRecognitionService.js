import { orbitEnabled } from '../config/storeEdition.cjs';
import { AI_QUOTA_HEADER, LEGACY_QUOTA_STEPS, RECEIPT_TTL_MS } from '../../shared/aiBudgetContract.cjs';
import { editionQuota, GUEST_AI_OWNER, validAiQuota } from './aiQuota';
import { getAiInstallation } from './aiInstallation';
import { isAiDeliveryUncertain, runAiRequest } from './aiDiagnostics';
import { MAX_FILES, MAX_BYTES, RECOGNITION_CONSENT } from '../../shared/scheduleRecognition/contract.cjs';
import { Platform } from 'react-native';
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

async function submit(payload, guest, signal, trace, receiptExpiresAt) {
  trace.stage = 'verification';
  trace.status = undefined;
  const user = auth.currentUser;
  if (!guest && !user) throw new Error('verification');
  const headers = { 'Content-Type': 'application/json', [AI_QUOTA_HEADER]: 'percent' };
  let installation;
  try {
    const [device, token] = await Promise.all([getAiInstallation(signal), !guest && user.getIdToken()]);
    installation = device.installation;
    headers['X-Firebase-AppCheck'] = device.verification;
    if (!orbitEnabled) headers['X-PlanIt-Free-Edition'] = '1';
    if (!guest) headers.Authorization = 'Bearer ' + token;
  } catch (error) {
    if (error?.message === 'verification_timeout') trace.stage = 'app_check_timeout';
    else if (error?.code?.startsWith?.('appCheck/')) trace.stage = 'app_check';
    throw new Error('verification');
  }
  if (signal.aborted || (!guest && user !== auth.currentUser)) throw new Error('verification');
  if (receiptExpiresAt != null && receiptExpiresAt <= Date.now()) throw new Error('duplicate');
  trace.stage = 'network';
  const response = await fetch('https://europe-west1-' + app.options.projectId + '.cloudfunctions.net/recognizeSchedule', {
    method: 'POST', signal, headers, body: JSON.stringify({ installation, ...payload }),
  });
  trace.status = response.status;
  trace.stage = response.ok ? 'response' : 'http';
  if (!guest && user !== auth.currentUser) throw new Error('verification');
  if (response.status === 413) throw new Error('size');
  const data = await response.json();
  trace.deliveryUncertain = data?.deliveryUncertain === true;
  if (signal.aborted || (!guest && user !== auth.currentUser)) throw new Error('verification');
  if (data.quota) {
    data.quota = validAiQuota(data.quota, 'recognition') ? editionQuota(data.quota, LEGACY_QUOTA_STEPS.recognition) : undefined;
  }
  if (!response.ok) {
    const code = response.status === 429 ? 'limit' : data.error;
    throw Object.assign(new Error(code), { quota: data.quota, deliveryUncertain: trace.deliveryUncertain });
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

function remember(cache, key, entry) {
  cache.set(key, entry);
  if (cache.size > 3) cache.delete(cache.keys().next().value);
}

async function scan(sources, { guest, uid, adult, consent, signal, cache, retry, cacheOnly, recoverOnly }, trace) {
  if (!adult || (!consent && !cacheOnly)) throw new Error('consent');
  if (!sources.length || sources.length > MAX_PHOTOS) throw new Error('size');
  if (!guest && (!uid || uid !== auth.currentUser?.uid)) throw new Error('verification');
  const actor = guest ? GUEST_AI_OWNER : uid;
  const files = [];
  let length = 0;
  for (const source of sources) {
    if (signal.aborted) throw new Error('unavailable');
    const encoded = await encodeSource(source);
    length += encoded.length;
    if (length > MAX_BYTES * 4 / 3 + 8) throw new Error('size');
    files.push(encoded);
  }
  const fingerprint = cache && actor + ':' + await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256, files.join('.'));
  if (signal.aborted || (!guest && actor !== auth.currentUser?.uid)) throw new Error('verification');
  const cached = cache?.get(fingerprint);
  const recovery = cached?.recovery;
  if (!retry && cached?.draft && (!recovery || cacheOnly)) {
    return { draft: cached.draft, requestId: cached.requestId, reused: true };
  }
  if (cacheOnly || (recoverOnly && !recovery)) throw new Error('cache_miss');
  const clearRecovery = () => {
    if (cached.draft) delete cached.recovery;
    else cache.delete(fingerprint);
  };
  if (recovery && recovery.expiresAt <= Date.now()) {
    clearRecovery();
    throw new Error('duplicate');
  }
  if (!orbitEnabled && !guest) {
    const quota = await readQuota(false, signal, actor, trace);
    trace.stage = 'quota';
    if (!(recovery && quota.unit === 'percent') && (quota.used >= quota.limit || quota.device?.used >= quota.device?.limit)) {
      throw Object.assign(new Error('limit'), { quota });
    }
  }
  if (signal.aborted || (!guest && actor !== auth.currentUser?.uid)) throw new Error('verification');
  const requestId = recovery?.requestId ?? Crypto.randomUUID();
  const payload = { action: 'recognize', consent: RECOGNITION_CONSENT, adult, requestId, files, ...(recovery && { recover: true }) };
  const expiresAt = Date.now() + RECEIPT_TTL_MS;
  try {
    const { draft, quota } = await submit(payload, guest, signal, trace, recovery?.expiresAt);
    if (!Array.isArray(draft?.slots) || !Array.isArray(draft?.lessons)) {
      throw Object.assign(new Error('unavailable'), { quota });
    }
    if (fingerprint) remember(cache, fingerprint, { draft, requestId });
    return { draft, requestId, quota };
  } catch (error) {
    if (fingerprint && !recovery && isAiDeliveryUncertain(trace, error)) {
      remember(cache, fingerprint, { ...cached, recovery: { requestId, expiresAt } });
    } else if (recovery && (error.message === 'duplicate' || trace.status === 409 || trace.status === 400)) {
      clearRecovery();
    }
    throw error;
  }
}

export const reportRecognition = (requestId, guest, signal) => runAiRequest('recognition', 'report', signal, trace =>
  submit({ action: 'report', requestId }, guest, signal, trace));
