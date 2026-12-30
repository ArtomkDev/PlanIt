const DAY = 86400000;
const MAX_OPEN_GIFTS = 10;
const ORBIT_GIFT_UPDATES_PATH = 'public_updates/orbitGifts';
const DEFAULT_ORBIT_GIFT_REASON = 'inconvenience';
const ORBIT_GIFT_REASONS = Object.freeze([DEFAULT_ORBIT_GIFT_REASON, 'outage', 'thanks', 'celebration', 'gift']);

function orbitGiftReason(value) {
  return ORBIT_GIFT_REASONS.includes(value) ? value : 'gift';
}

function validOrbitGiftId(value) {
  return typeof value === 'string' && /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(value);
}

function validGiftDays(days) {
  return Number.isInteger(days) && days >= 1 && days <= 365;
}

// The selected UTC date is inclusive. The stored deadline is the next midnight.
function validGiftDeadline(claimUntil, now) {
  return Number.isSafeInteger(claimUntil) && claimUntil % DAY === 0 &&
    claimUntil > now && claimUntil <= (Math.floor(now / DAY) + 366) * DAY;
}

module.exports = {
  MAX_OPEN_GIFTS, ORBIT_GIFT_UPDATES_PATH, DEFAULT_ORBIT_GIFT_REASON, ORBIT_GIFT_REASONS,
  orbitGiftReason, validOrbitGiftId, validGiftDays, validGiftDeadline,
};
