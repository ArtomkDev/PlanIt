import AsyncStorage from '@react-native-async-storage/async-storage';

export const aiAgeKey = uid => 'planit_ai_adult_v1:' + uid;

export async function readAiAgeHistory(uid) {
  const value = await AsyncStorage.getItem(aiAgeKey(uid));
  // The old switch didn't record acknowledgement of the rules or a timestamp.
  if (!value || value === '1') return [];
  let history;
  try {
    history = JSON.parse(value);
  } catch {
    return [];
  }
  return Array.isArray(history) && history.every(event => typeof event?.confirmed === 'boolean'
    && Number.isSafeInteger(event.at) && event.at > 0 && event.at <= 8.64e15) ? history : [];
}

export async function recordAiAge(uid, confirmed) {
  const event = { confirmed, at: Date.now() };
  const history = await readAiAgeHistory(uid);
  if ((history[0]?.confirmed ?? false) === confirmed) return history;
  const next = [event, ...history];
  await AsyncStorage.setItem(aiAgeKey(uid), JSON.stringify(next));
  return next;
}
