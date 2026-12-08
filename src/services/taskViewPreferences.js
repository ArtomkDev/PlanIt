import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  DEFAULT_TASK_VIEW_PREFERENCES,
  normalizeStringArray,
  normalizeTaskViewPreferences,
} from "../utils/taskViewFilter";

const pendingWrites = new Map();
const getStorageKey = (userId) => `task_view_preferences:${encodeURIComponent(userId || "guest")}`;

export const getTaskViewPreferenceKey = (userId) => getStorageKey(userId);

export const normalizePersistedTaskViewState = (raw) => {
  const source = raw && typeof raw === "object" ? raw : {};
  return {
    selectedScheduleIds: normalizeStringArray(source.selectedScheduleIds),
    ...normalizeTaskViewPreferences(source),
  };
};

export async function loadTaskViewPreferences(userId) {
  const key = getStorageKey(userId);
  await pendingWrites.get(key)?.catch(() => {});
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return { selectedScheduleIds: [], ...DEFAULT_TASK_VIEW_PREFERENCES };
    return normalizePersistedTaskViewState(JSON.parse(raw));
  } catch {
    return { selectedScheduleIds: [], ...DEFAULT_TASK_VIEW_PREFERENCES };
  }
}

export function saveTaskViewPreferences(userId, state) {
  const key = getStorageKey(userId);
  const normalized = normalizePersistedTaskViewState(state);
  const previous = pendingWrites.get(key) || Promise.resolve();
  const write = previous
    .catch(() => {})
    .then(() => AsyncStorage.setItem(key, JSON.stringify(normalized)));
  pendingWrites.set(key, write);
  return write.finally(() => {
    if (pendingWrites.get(key) === write) pendingWrites.delete(key);
  });
}

export async function clearAccountTaskViewPreferences(userId) {
  if (!userId) return;
  const key = getStorageKey(userId);
  await pendingWrites.get(key)?.catch(() => {});
  await AsyncStorage.removeItem(key);
}
