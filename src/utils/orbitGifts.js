import { orbitGiftReason } from '../../shared/orbitGiftContract.cjs';
import { getLocale, t } from './i18n';

export const orbitGiftReadsKey = uid => `orbit_gift_reads:${encodeURIComponent(uid)}`;
export const orbitGiftAlertsKey = uid => `orbit_gift_alerts:${encodeURIComponent(uid)}`;

export function parseOrbitGiftReceipts(raw) {
  try {
    const receipts = JSON.parse(raw);
    if (!receipts || typeof receipts !== 'object' || Array.isArray(receipts)) return {};
    return Object.fromEntries(Object.entries(receipts).filter(([, at]) => Number.isSafeInteger(at) && at > 0));
  } catch {
    return {};
  }
}

export function orbitGiftReasonLabel(reason, lang) {
  return t('premium.gift_reasons.' + orbitGiftReason(reason), lang);
}

export function orbitGiftDeadline(claimUntil, lang) {
  return t('premium.gift_deadline', lang, {
    date: new Date(claimUntil - 1).toLocaleDateString(getLocale(lang), { dateStyle: 'long', timeZone: 'UTC' }),
  });
}

export function describeOrbitGift(gift, lang, giftUntil) {
  return {
    title: t('premium.gift_days', lang, { count: gift.days }),
    reason: orbitGiftReasonLabel(gift.reason, lang),
    deadline: giftUntil ? t('premium.gift_active', lang, {
      time: new Date(giftUntil).toLocaleString(getLocale(lang), { dateStyle: 'medium', timeStyle: 'short' }),
    }) : orbitGiftDeadline(gift.claimUntil, lang),
  };
}
