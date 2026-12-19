import { Platform } from 'react-native';
import { getLocales } from 'expo-localization';
import { getLocale } from '../utils/i18n';

const nativeSpeech = Platform.OS === 'web' ? null : require('expo').requireOptionalNativeModule('PlanItSpeech');
const browserSpeech = () => globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;

export const supportsNativeAssistantHold = !!nativeSpeech?.setAssistantTab;

export function watchAssistantTab(index, listener) {
  if (!supportsNativeAssistantHold) return;
  const subscription = nativeSpeech.addListener('onAssistantHold', listener);
  nativeSpeech.setAssistantTab(index);
  return () => {
    subscription.remove();
    nativeSpeech.setAssistantTab(null);
  };
}

export const voiceLocales = [
  'uk-UA', 'en-US', 'en-GB', 'en-IN', 'en-AU', 'pl-PL', 'ro-RO', 'de-DE', 'fr-FR', 'fr-CA',
  'es-ES', 'es-MX', 'pt-BR', 'pt-PT', 'it-IT', 'nl-NL', 'cs-CZ', 'sk-SK', 'hu-HU', 'bg-BG',
  'ru-RU', 'hr-HR', 'sl-SI', 'sr-RS', 'lt-LT', 'lv-LV', 'et-EE', 'fi-FI', 'sv-SE', 'da-DK',
  'nb-NO', 'is-IS', 'ca-ES', 'el-GR', 'tr-TR', 'ka-GE', 'hy-AM', 'az-AZ', 'kk-KZ', 'uz-UZ',
  'ar-SA', 'ar-EG', 'he-IL', 'fa-IR', 'hi-IN', 'bn-IN', 'ur-PK', 'ta-IN', 'te-IN', 'mr-IN',
  'gu-IN', 'kn-IN', 'ml-IN', 'ne-NP', 'th-TH', 'vi-VN', 'id-ID', 'ms-MY', 'fil-PH', 'zh-CN',
  'zh-TW', 'zh-HK', 'ja-JP', 'ko-KR', 'af-ZA', 'sw-KE',
];

export function deviceVoiceLocale(lang) {
  return getLocales()[0]?.languageTag || getLocale(lang);
}

export function hasDictation() {
  return Platform.OS === 'android' || !!nativeSpeech || !!browserSpeech();
}

function localHints(groups) {
  const phrases = new Set();
  for (const { entry, aliases } of groups) {
    for (const name of [...(entry.subjects || []).flatMap(item => [item.name, item.fullName]),
      ...aliases.map(alias => alias.name)]) {
      if (name?.trim() && name.length <= 80) phrases.add(name.trim());
      if (phrases.size === 50) return [...phrases];
    }
  }
  return [...phrases];
}

const spokenLetters = {
  о: 'О', бе: 'Б', ве: 'В', ге: 'Г', де: 'Д', же: 'Ж', зе: 'З', ка: 'К', ел: 'Л', ель: 'Л',
  ем: 'М', ен: 'Н', пе: 'П', ер: 'Р', ес: 'С', те: 'Т', еф: 'Ф', ха: 'Х', це: 'Ц', че: 'Ч', ша: 'Ш',
};

function joinInitials(text, matches) {
  let code = '';
  let start = 0;
  let end = 0;
  const known = () => code.length >= 2 && code.length <= 6 && matches(code).length === 1;
  for (const { 0: word, index } of text.matchAll(/[\p{L}\p{M}]+/gu)) {
    const name = word.toLowerCase();
    const letter = Object.hasOwn(spokenLetters, name) ? spokenLetters[name] : /^\p{Lu}$/u.test(word) ? word : null;
    if (!letter || !/^\s+$/u.test(text.slice(end, index))) {
      if (known()) return text.slice(0, start) + code + text.slice(end);
      code = '';
    }
    if (!letter) continue;
    if (!code) start = index;
    code += letter;
    end = index + word.length;
  }
  if (known()) return text.slice(0, start) + code + text.slice(end);
  return null;
}

function browserDictation(locale, signal, onPartial, onStopReady, onState) {
  const Recognition = browserSpeech();
  const recognition = new Recognition();
  recognition.lang = locale;
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 3;
  return new Promise((resolve, reject) => {
    let silence;
    let segments = [];
    let stopping = false;
    let partial = false;
    const finish = error => {
      clearTimeout(silence);
      signal.removeEventListener('abort', cancel);
      globalThis.document?.removeEventListener('visibilitychange', onVisibility);
      recognition.onstart = recognition.onaudioend = recognition.onend = recognition.onresult = recognition.onerror = null;
      if (error && !segments.length) return reject(error);
      const text = segments.map(part => part[0]).join(' ').trim();
      const variants = [text];
      for (const [i, part] of segments.entries()) {
        for (const alt of part.slice(1)) {
          variants.push(segments.map((item, index) => index === i ? alt : item[0]).join(' ').trim());
        }
      }
      resolve({ results: variants, partial: partial || !!error });
    };
    const cancel = () => {
      segments = [];
      finish();
      recognition.abort();
    };
    const onVisibility = () => {
      if (globalThis.document.hidden) cancel();
    };
    const stop = () => {
      if (stopping) return;
      stopping = true;
      clearTimeout(silence);
      onState?.('transcribing');
      recognition.stop();
    };
    recognition.onstart = () => { if (!stopping) onState?.('listening'); };
    recognition.onaudioend = () => onState?.('transcribing');
    recognition.onresult = event => {
      partial = Array.from(event.results).some(result => !result.isFinal);
      segments = Array.from(event.results, result => Array.from(result, option => option.transcript.trim()));
      onPartial(segments.map(part => part[0]).join(' '));
      clearTimeout(silence);
      if (!stopping) silence = setTimeout(stop, 3500);
    };
    recognition.onerror = () => finish(new Error('voice'));
    recognition.onend = () => finish();
    recognition.start();
    globalThis.document?.addEventListener('visibilitychange', onVisibility);
    signal.addEventListener('abort', cancel, { once: true });
    onStopReady(stop);
  });
}

async function nativeDictation(locale, groups, signal, onPartial, onStopReady, onState, onLevel) {
  const cancel = () => nativeSpeech.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  let subscription;
  let levels;
  try {
    if (!nativeSpeech.dictateWithContext) return { results: [await nativeSpeech.dictate(locale)] };
    subscription = nativeSpeech.addListener('onPartial', event => {
      onState?.(event.finished ? 'transcribing' : 'listening');
      if (event.text != null) onPartial(event.text);
    });
    if (onLevel) levels = nativeSpeech.addListener('onLevel', event => onLevel(event.level));
    const pending = nativeSpeech.dictateWithContext(locale, localHints(groups));
    onStopReady(() => nativeSpeech.stop());
    return await pending;
  } finally {
    subscription?.remove();
    levels?.remove();
    signal.removeEventListener('abort', cancel);
  }
}

async function recognize(locale, groups, signal, onPartial, onStopReady, onState, onLevel) {
  if (nativeSpeech) {
    try {
      return await nativeDictation(locale, groups, signal, onPartial, onStopReady, onState, onLevel);
    } catch (error) {
      // Without microphone access or an on-device recognizer, Android still offers the system speech dialog.
      if (Platform.OS !== 'android' || error?.code !== 'ERR_DICTATION_UNAVAILABLE' || signal.aborted) throw error;
    }
  }
  if (Platform.OS === 'android') {
    const { startActivityAsync, ResultCode } = require('expo-intent-launcher');
    const { extra, resultCode } = await startActivityAsync('android.speech.action.RECOGNIZE_SPEECH', {
      extra: {
        'android.speech.extra.LANGUAGE_MODEL': 'free_form',
        'android.speech.extra.LANGUAGE': locale,
        'android.speech.extra.PREFER_OFFLINE': true,
        'android.speech.extra.MAX_RESULTS': 3,
      },
    });
    if (resultCode === ResultCode.Canceled) return { results: [] };
    if (resultCode !== ResultCode.Success) throw new Error('voice');
    return { results: extra?.['android.speech.extra.RESULTS'] || [] };
  }
  return browserDictation(locale, signal, onPartial, onStopReady, onState);
}

// `onLevel` receives the microphone level from 0 to 1 while the device recognizer listens.
export async function dictate({ locale, groups, signal, onPartial, onStopReady, onState, onLevel }) {
  const { results, partial } = await recognize(locale, groups, signal, onPartial, onStopReady, onState, onLevel);
  const [text = '', ...alternatives] = results.map(item => item.trim()).filter(Boolean);
  if (signal.aborted || !text || !groups.length) return { text, partial };

  // A different transcript can also change dates or numbers. Only offer it for review.
  const { createScheduleSubjectMatcher } = require('../utils/assistantClasses');
  const matchers = groups.map(({ entry, aliases }) => createScheduleSubjectMatcher(entry, aliases));
  const matches = value => matchers.flatMap(match => match({ text: value }));
  if (matches(text).length) return { text, partial };
  const suggestion = joinInitials(text, matches) || alternatives.find(value => matches(value).length === 1);
  return { text, partial, suggestion };
}
