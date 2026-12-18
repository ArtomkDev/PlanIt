import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';

const key = uid => 'planit_background:' + uid;
const opacities = { low: 0.08, medium: 0.14, high: 0.26 };
export const studyBackgroundLevels = Object.keys(opacities);

export const studyBackgroundOpacity = level => opacities[level] ?? opacities.medium;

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

export async function readStudyBackground(uid) {
  if (!uid) return null;
  const uri = await AsyncStorage.getItem(key(uid));
  return uri?.startsWith('data:image/jpeg;base64,') ? uri : null;
}

export function saveStudyBackground(uid, uri) {
  return uri ? AsyncStorage.setItem(key(uid), uri) : AsyncStorage.removeItem(key(uid));
}
