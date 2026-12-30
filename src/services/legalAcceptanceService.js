import AsyncStorage from '@react-native-async-storage/async-storage';
import legalMetadata from '../config/legalMetadata.generated.json';
import { normalizeLanguage } from '../utils/i18n';

const KEY = 'planit_legal_acceptance_v1';
const ENTRY_LIFETIME = 24 * 60 * 60 * 1000;
const versions = { terms: legalMetadata.terms.version, privacy: legalMetadata.privacy.version };

const readAcceptance = async (scope) => {
  const raw = await AsyncStorage.getItem(`${KEY}:${scope}`);
  if (!raw) return null;
  let receipt;
  try { receipt = JSON.parse(raw); } catch { return null; }
  const valid = receipt?.terms === versions.terms && receipt?.privacy === versions.privacy
    && Number.isFinite(receipt.acceptedAt) && receipt.acceptedAt <= Date.now()
    && (scope !== 'entry' || Date.now() - receipt.acceptedAt < ENTRY_LIFETIME);
  return valid ? receipt : null;
};

export const hasLegalAcceptance = async (scope, since = 0) => {
  const receipt = await readAcceptance(scope);
  return !!receipt && receipt.acceptedAt >= since;
};

export const recordLegalAcceptance = async (lang, scope = 'entry') => {
  await AsyncStorage.setItem(`${KEY}:${scope}`, JSON.stringify({ ...versions, acceptedAt: Date.now(), language: normalizeLanguage(lang) }));
};

export const claimEntryLegalAcceptance = async (userId) => {
  const receipt = await readAcceptance('entry');
  if (!receipt) return;
  await AsyncStorage.setItem(`${KEY}:user:${userId}`, JSON.stringify(receipt));
  await AsyncStorage.removeItem(`${KEY}:entry`);
};

export const clearLegalAcceptance = async (userId) => {
  await AsyncStorage.multiRemove([`${KEY}:user:${userId}`, `${KEY}:entry`]);
};
