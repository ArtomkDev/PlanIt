import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { STUDY_BACKGROUND_SLOTS } from '../utils/studyBackground';

// The shared photo keeps the key it had before screens could have their own.
const key = (uid, slot) => 'planit_background:' + uid + (slot === 'all' ? '' : ':' + slot);
const valid = uri => (uri?.startsWith('data:image/jpeg;base64,') ? uri : null);
// Every screen mounts its own background, and a stored photo is up to 1.5 MB of text.
const cache = new Map();

export async function pickStudyBackground() {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
  if (result.canceled) return null;
  const { uri, width, height } = result.assets[0];
  const actions = Math.max(width, height) > 1280
    ? [{ resize: width > height ? { width: 1280 } : { height: 1280 } }] : [];
  const photo = await ImageManipulator.manipulateAsync(uri, actions, {
    compress: 0.65, format: ImageManipulator.SaveFormat.JPEG, base64: true,
  });
  if (FileSystem.cacheDirectory && photo.uri !== uri && photo.uri.startsWith(FileSystem.cacheDirectory)) {
    await FileSystem.deleteAsync(photo.uri, { idempotent: true });
  }
  if (!photo.base64 || photo.base64.length > 1500000) throw new Error('invalid_background');
  return 'data:image/jpeg;base64,' + photo.base64;
}

// Undefined until the slot has been read on this run.
export const peekStudyBackground = (uid, slot) => (uid ? cache.get(key(uid, slot)) : null);

export async function readStudyBackground(uid, slot) {
  if (!uid) return null;
  const id = key(uid, slot);
  if (!cache.has(id)) cache.set(id, valid(await AsyncStorage.getItem(id)));
  return cache.get(id);
}

export async function saveStudyBackground(uid, slot, uri) {
  const id = key(uid, slot);
  await (uri ? AsyncStorage.setItem(id, uri) : AsyncStorage.removeItem(id));
  cache.set(id, uri);
}

export async function clearStudyBackgrounds(uid) {
  const ids = STUDY_BACKGROUND_SLOTS.map(slot => key(uid, slot));
  await AsyncStorage.multiRemove(ids);
  ids.forEach(id => cache.set(id, null));
}
