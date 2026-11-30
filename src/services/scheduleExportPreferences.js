import AsyncStorage from "@react-native-async-storage/async-storage";

const pendingWrites = new Map();
const accountPrefix = (userId) => `schedule_export_preferences:${encodeURIComponent(userId || "")}:`;

export const getScheduleExportPreferenceKey = (userId, scheduleId) => accountPrefix(userId) + encodeURIComponent(scheduleId || "");

export async function loadScheduleExportPreferences(key) {
  await pendingWrites.get(key)?.catch(() => {});
  const raw = await AsyncStorage.getItem(key);
  try {
    return JSON.parse(raw) ?? {};
  } catch {
    return {};
  }
}

export function saveScheduleExportPreferences(key, preferences) {
  const previous = pendingWrites.get(key) || Promise.resolve();
  const write = previous.catch(() => {}).then(() => Object.keys(preferences).length
    ? AsyncStorage.setItem(key, JSON.stringify(preferences))
    : AsyncStorage.removeItem(key));
  pendingWrites.set(key, write);
  return write.finally(() => {
    if (pendingWrites.get(key) === write) pendingWrites.delete(key);
  });
}

export async function clearAccountScheduleExportPreferences(userId) {
  if (!userId) return;
  const prefix = accountPrefix(userId);
  await Promise.allSettled([...pendingWrites].filter(([key]) => key.startsWith(prefix)).map(([, write]) => write));
  const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(prefix));
  if (keys.length) await AsyncStorage.multiRemove(keys);
}
