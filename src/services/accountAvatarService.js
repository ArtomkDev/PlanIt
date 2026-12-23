import { ImageManipulator, manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { auth } from '../config/firebase';
import { ensureLocalAttachment } from './attachmentService';

const AVATAR_SIZE = 512;
const EDITOR_IMAGE_SIZE = 2048;
// Matches the accountAvatar function.
const MAX_AVATAR_BYTES = 512 * 1024;

// The server moderates the photo and publishes the URL on the account profile.
async function requestAvatar(operation) {
  const user = auth.currentUser;
  if (!user) throw new Error('auth_required');
  const { postAccountRequest } = require('./accountAccessService');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  try {
    return await postAccountRequest(user.uid, controller.signal, 'accountAvatar', operation);
  } finally {
    clearTimeout(timer);
  }
}

export async function releaseAvatarImage({ uri }) {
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

export async function pickAccountAvatar() {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
  if (result.canceled) return null;
  const asset = result.assets[0];
  try {
    return await prepareAvatarImage(asset.uri);
  } finally {
    await releaseAvatarImage(asset);
  }
}

export async function readLibraryAvatar(attachment) {
  const file = await ensureLocalAttachment(attachment);
  return prepareAvatarImage(file.localUri || file.openUri);
}

export async function readGoogleAvatar() {
  const { image } = await requestAvatar({ action: 'googlePreview' });
  if (!image) throw new Error('invalid_image');
  return prepareAvatarImage('data:image/jpeg;base64,' + image);
}

export async function cropAccountAvatar(source, { zoom, x, y }) {
  const visibleSide = Math.min(source.width, source.height) / zoom;
  const side = Math.max(1, Math.round(visibleSide));
  const origin = (length, offset) => Math.min(length - side,
    Math.max(0, Math.round((length - visibleSide) / 2 - offset * visibleSide)));
  const output = Math.min(side, AVATAR_SIZE);
  const photo = await manipulateAsync(source.uri, [
    { crop: { originX: origin(source.width, x), originY: origin(source.height, y), width: side, height: side } },
    { resize: { width: output, height: output } },
  ], { compress: 0.8, format: SaveFormat.JPEG, base64: true });
  await releaseAvatarImage(photo);
  if (!photo.base64 || photo.base64.length > Math.ceil(MAX_AVATAR_BYTES / 3) * 4) throw new Error('invalid_image');
  return photo.base64;
}

export async function uploadAccountAvatar(source, crop, uid) {
  const image = await cropAccountAvatar(source, crop);
  if (auth.currentUser?.uid !== uid) throw new Error('account_changed');
  return requestAvatar({ action: 'upload', image });
}

export const removeAccountAvatar = () => requestAvatar({ action: 'remove' });

export const reportAccountAvatar = photoURL => requestAvatar({ action: 'report', photoURL });
