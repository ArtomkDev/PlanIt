import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = 'planit.dev.screenshotMode';
const defaults = { adsHidden: false, activeLesson: false, frozenAt: null, language: null };
const listeners = new Set();
let flags = defaults;

export const CONTENT_DATE = new Date(2026, 9, 26, 9, 22).getTime();

function normalize(options) {
  const frozenAt = Number.isSafeInteger(options?.frozenAt) && Number.isFinite(new Date(options.frozenAt).getTime())
    ? options.frozenAt : null;
  return {
    adsHidden: options?.adsHidden === true,
    activeLesson: frozenAt == null && options?.activeLesson === true,
    frozenAt,
    language: ['en', 'uk'].includes(options?.language) ? options.language : null,
  };
}

const notify = () => listeners.forEach(listener => listener());
const subscribe = listener => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

AsyncStorage.getItem(STORAGE_KEY)
  .then(stored => {
    if (!stored || flags !== defaults) return;
    flags = normalize(JSON.parse(stored));
    notify();
  })
  .catch(() => console.warn('Could not restore dev screenshot settings.'));

export function setScreenshotOptions(options) {
  flags = normalize({ ...flags, ...options });
  notify();
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(flags))
    .catch(() => console.warn('Could not save dev screenshot settings.'));
}

export function selectContentLanguage(language) {
  setScreenshotOptions({
    language,
    frozenAt: flags.language ? flags.frozenAt : flags.frozenAt ?? CONTENT_DATE,
    adsHidden: flags.language ? flags.adsHidden : true,
  });
}

export const resetScreenshotOptions = () => setScreenshotOptions(defaults);

const getSnapshot = () => flags;
const getClock = () => flags.frozenAt;
const getAdsHidden = () => flags.adsHidden;
const getLessonTimeLeft = () => flags.activeLesson ? 28 : null;

export const plannerNow = () => flags.frozenAt ?? Date.now();
export const usePlannerClock = () => useSyncExternalStore(subscribe, getClock, getClock);
export const useScreenshotFlags = () => useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
export const useDevAdsHidden = () => useSyncExternalStore(subscribe, getAdsHidden, getAdsHidden);
export const useDevActiveLessonTimeLeft = () => useSyncExternalStore(subscribe, getLessonTimeLeft, getLessonTimeLeft);
