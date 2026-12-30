import { ImageManipulator, manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { File, FileMode } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { GIF_BYTES, GIF_MAX_SIDE, PHOTO_BYTES, avatarCrop } from '../../shared/avatarContract.cjs';
import { auth } from '../config/firebase';
import { ensureLocalAttachment } from './attachmentService';

const AVATAR_SIZE = 512;
const EDITOR_IMAGE_SIZE = 2048;

// The server moderates the photo and publishes the URL on the account profile.
async function requestAvatar(operation) {
  const user = auth.currentUser;
  if (!user) throw new Error('auth_required');
  const { postAccountRequest } = require('./accountAccessService');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), operation.action === 'uploadGif' ? 135000 : 60000);
  try {
    return await postAccountRequest(user.uid, controller.signal, 'accountAvatar', operation);
  } finally {
    clearTimeout(timer);
  }
}

export async function releaseAvatarImage({ uri, fromLibrary }) {
  if (fromLibrary) return;
  if (Platform.OS === 'web') {
    if (uri.startsWith('blob:')) URL.revokeObjectURL(uri);
  } else if (FileSystem.cacheDirectory && uri.startsWith(FileSystem.cacheDirectory)) {
    await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
  }
}

// Preview and crop the same decoded pixels, including the source's EXIF orientation.
async function prepareAvatarImage(uri) {
  const context = ImageManipulator.manipulate(uri, { maxWidth: EDITOR_IMAGE_SIZE, maxHeight: EDITOR_IMAGE_SIZE });
  let image;
  try {
    image = await context.renderAsync();
    return await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.95 });
  } catch {
    throw new Error('invalid_image');
  } finally {
    image?.release();
    context.release();
  }
}

async function imageHeader(file) {
  if (Platform.OS === 'web') return new Uint8Array(await file.slice(0, 10).arrayBuffer());
  const handle = file.open(FileMode.ReadOnly);
  try {
    return await handle.readBytes(10);
  } finally {
    handle.close();
  }
}

function encodeGif(file) {
  if (Platform.OS !== 'web') return file.base64();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('invalid_image'));
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.readAsDataURL(file);
  });
}

async function prepareSource(asset, fromLibrary) {
  const uri = asset.localUri || asset.openUri || asset.uri;
  const file = Platform.OS === 'web' ? asset.file || await fetch(uri).then(response => response.blob()) : new File(uri);
  const header = await imageHeader(file);
  const type = String.fromCharCode(...header.subarray(0, 6));
  if (type !== 'GIF89a' && type !== 'GIF87a') return prepareAvatarImage(uri);
  if (file.size > GIF_BYTES) throw new Error('gif_limit');
  const width = header[6] + header[7] * 256;
  const height = header[8] + header[9] * 256;
  if (!width || !height) throw new Error('invalid_image');
  if (width > GIF_MAX_SIDE || height > GIF_MAX_SIDE) throw new Error('gif_limit');
  return { uri, width, height, gif: await encodeGif(file), fromLibrary };
}

export async function pickAccountAvatar() {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsEditing: false });
  if (result.canceled) return null;
  const asset = result.assets[0];
  let source;
  try {
    source = await prepareSource(asset, false);
    return source;
  } finally {
    if (!source?.gif) await releaseAvatarImage(asset);
  }
}

export async function readLibraryAvatar(attachment) {
  const file = await ensureLocalAttachment(attachment);
  return prepareSource(file, true);
}

export async function readGoogleAvatar() {
  const { image } = await requestAvatar({ action: 'googlePreview' });
  if (!image) throw new Error('invalid_image');
  return prepareAvatarImage('data:image/jpeg;base64,' + image);
}

export async function cropAccountAvatar(source, crop) {
  const { left, top, width, height } = avatarCrop(source, crop);
  const output = Math.min(width, AVATAR_SIZE);
  const photo = await manipulateAsync(source.uri, [
    { crop: { originX: left, originY: top, width, height } },
    { resize: { width: output, height: output } },
  ], { compress: 0.8, format: SaveFormat.JPEG, base64: true });
  await releaseAvatarImage(photo);
  if (!photo.base64 || photo.base64.length > Math.ceil(PHOTO_BYTES / 3) * 4) throw new Error('invalid_image');
  return photo.base64;
}

export async function uploadAccountAvatar(source, crop, uid) {
  const image = source.gif || await cropAccountAvatar(source, crop);
  if (auth.currentUser?.uid !== uid) throw new Error('account_changed');
  return requestAvatar(source.gif ? { action: 'uploadGif', image, crop } : { action: 'upload', image });
}

export const requestAvatarPalette = () => requestAvatar({ action: 'palette' });

export const removeAccountAvatar = () => requestAvatar({ action: 'remove' });

export const reportAccountAvatar = photoURL => requestAvatar({ action: 'report', photoURL });
