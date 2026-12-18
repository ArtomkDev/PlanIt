import { APP_ICONS } from '../config/appIcons.cjs';

export const supportsAppIcons = true;

const storageKey = 'planit.appIcon';
const listeners = new Set();

export function getAppIconId() {
  let id;
  try {
    id = window.localStorage.getItem(storageKey);
  } catch {
    // Browser privacy settings can block storage even on the first read.
    return APP_ICONS[0].id;
  }
  return APP_ICONS.find(icon => icon.id === id)?.id ?? APP_ICONS[0].id;
}

function notify() {
  for (const listener of listeners) listener();
}

function onStorage(event) {
  if (event.key === storageKey || event.key === null) notify();
}

export function subscribeAppIcon(listener) {
  if (!listeners.size) window.addEventListener('storage', onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener('storage', onStorage);
  };
}

export async function setAppIcon(id, isPremium = false) {
  if (!APP_ICONS.some(icon => icon.id === id && (!icon.premium || isPremium))) throw new Error('Unavailable app icon');
  window.localStorage.setItem(storageKey, id);
  notify();
}
