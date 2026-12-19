import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { auth } from '../config/firebase';

const AVATAR_SIZE = 512;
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

// Re-encoding also drops the photo's EXIF data, such as its location.
export async function pickAccountAvatar() {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1 });
  if (result.canceled) return null;
  const { uri, width, height } = result.assets[0];
  if (!width || !height) throw new Error('invalid_image');
  const side = Math.min(width, height);
  const output = Math.min(side, AVATAR_SIZE);
  const photo = await ImageManipulator.manipulateAsync(uri, [
    { crop: { originX: Math.floor((width - side) / 2), originY: Math.floor((height - side) / 2), width: side, height: side } },
    { resize: { width: output, height: output } },
  ], { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG, base64: true });
  if (!photo.base64 || photo.base64.length > Math.ceil(MAX_AVATAR_BYTES / 3) * 4) throw new Error('invalid_image');
  return photo.base64;
}

export const uploadAccountAvatar = image => requestAvatar({ action: 'upload', image });

export const applyGoogleAccountAvatar = () => requestAvatar({ action: 'google' });

export const removeAccountAvatar = () => requestAvatar({ action: 'remove' });

export const reportAccountAvatar = photoURL => requestAvatar({ action: 'report', photoURL });
