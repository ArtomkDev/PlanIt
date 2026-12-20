import { Platform } from 'react-native';
import { FIREBASE_DEVELOPMENT_PROJECT_ID } from './firebaseProjects.cjs';

const flag = process.env.EXPO_PUBLIC_SCHEDULE_RECOGNITION;
export const recognitionSiteKey = process.env.EXPO_PUBLIC_RECOGNITION_RECAPTCHA_KEY?.trim();
const development = typeof __DEV__ !== 'undefined' && __DEV__ && flag !== 'false';
export const recognitionDevProject = process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID === FIREBASE_DEVELOPMENT_PROJECT_ID;
const localDev = typeof __DEV__ !== 'undefined' && __DEV__ && recognitionDevProject
  && (Platform.OS !== 'web' || ['localhost', '127.0.0.1', '[::1]'].includes(globalThis.location?.hostname));
const canVerify = Platform.OS !== 'web' || !!recognitionSiteKey || localDev;
const cloudEnabled = mode => canVerify && (
  mode === 'true' || (mode === 'web' && Platform.OS === 'web') || (localDev && !mode)
);
export const cloudRecognitionEnabled = cloudEnabled(flag);
export const taskAssistantEnabled = cloudEnabled(process.env.EXPO_PUBLIC_TASK_ASSISTANT);
export const recognitionDebug = localDev && (cloudRecognitionEnabled || taskAssistantEnabled);
export const localRecognitionEnabled = development || cloudRecognitionEnabled || flag === 'local';
export const showScheduleRecognition = cloudRecognitionEnabled || localRecognitionEnabled;
export const recognitionTitleKey = cloudRecognitionEnabled ? 'recognition.title'
  : localRecognitionEnabled ? 'recognition.local_title' : 'recognition.open_example';
