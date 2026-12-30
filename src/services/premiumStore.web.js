import { auth } from '../config/firebase';
import { premiumSandboxEnabled, requestPremiumAccess } from './accountAccessService';

const apiKey = process.env.EXPO_PUBLIC_REVENUECAT_WEB_KEY;
export const appleTest = null;
export const storeAvailable = !premiumSandboxEnabled && /^pdl_(?:sb_)?[a-zA-Z0-9]{10,80}$/.test(apiKey || '');

let inFlight;
let session = Promise.resolve();

function checkUser(uid) {
  if (!uid || auth.currentUser?.uid !== uid) throw new Error('account_changed');
}

// RevenueCat has one browser session. Don't switch users while the payment sheet is open.
function withStore(uid, operation) {
  const run = async () => {
    if (!storeAvailable) throw new Error('store_unavailable');
    checkUser(uid);
    const [{ Purchases, ErrorCode }, { billingId, priceId }] = await Promise.all([
      import('@revenuecat/purchases-js'), requestPremiumAccess(uid, 'prepareWeb'),
    ]);
    checkUser(uid);
    if (!billingId || !priceId) throw new Error('store_unavailable');
    const sdk = Purchases.isConfigured() ? Purchases.getSharedInstance() : Purchases.configure({
      apiKey, appUserId: billingId, flags: { autoCollectUTMAsMetadata: false, collectAnalyticsEvents: false },
    });
    if (sdk.getAppUserId() !== billingId) await sdk.changeUser(billingId);
    checkUser(uid);
    if (sdk.getAppUserId() !== billingId) throw new Error('account_changed');
    return operation(sdk, billingId, priceId, ErrorCode);
  };
  const operationResult = session.then(run, run);
  session = operationResult.then(() => {}, () => {});
  return operationResult;
}

async function readOffer(uid, sdk, priceId) {
  const item = (await sdk.getOfferings()).current?.monthly;
  checkUser(uid);
  const product = item?.product;
  const option = product?.defaultSubscriptionOption;
  const price = product?.currentPrice;
  if (product?.identifier !== priceId || product.normalPeriodDuration !== 'P1M' || !option
    || option.trial || option.introPrice || !Number.isSafeInteger(price?.amountMicros) || price.amountMicros <= 0
    || !/^[A-Z]{3}$/.test(price.currency)) throw new Error('store_unavailable');
  const label = new Intl.NumberFormat(undefined, {
    style: 'currency', currency: price.currency, currencyDisplay: 'code',
  }).format(price.amountMicros / 1_000_000);
  return { item, price: label, amount: price.amountMicros, currency: price.currency };
}

export const monthlyOffer = uid => withStore(uid, async (sdk, billingId, priceId) => {
  const { price, amount, currency } = await readOffer(uid, sdk, priceId);
  return { priceId, billingId, price, amount, currency };
});

async function verify(uid, unconfirmedStatus) {
  const result = await requestPremiumAccess(uid, 'sync').catch(error => {
    if (!unconfirmedStatus) throw error;
    return null;
  });
  checkUser(uid);
  if (result?.active === true) return 'active';
  if (unconfirmedStatus) return unconfirmedStatus;
  if (result?.active === false) return 'not_found';
  throw new Error('store_unavailable');
}

function buy(uid, offer, lang) {
  return withStore(uid, async (sdk, billingId, priceId, errors) => {
    if (offer.billingId !== billingId || offer.priceId !== priceId) throw new Error('offer_changed');
    sdk.invalidateOfferingsCache();
    const current = await readOffer(uid, sdk, priceId);
    if (current.amount !== offer.amount || current.currency !== offer.currency) throw new Error('offer_changed');
    const reservation = await requestPremiumAccess(uid, 'checkoutWeb', priceId);
    checkUser(uid);
    if (reservation.active === true) return 'active';
    if (reservation.pending === true) return 'checkout_open';
    if (!reservation.checkoutId || reservation.billingId !== billingId) throw new Error('account_changed');
    try {
      await sdk.purchase({ rcPackage: current.item, selectedLocale: lang, defaultLocale: 'en', skipSuccessPage: true });
    } catch (error) {
      checkUser(uid);
      if (error.errorCode === errors.PaymentPendingError || error.errorCode === errors.ProductAlreadyPurchasedError) {
        return verify(uid, 'pending');
      }
      // Paddle can accept payment before the SDK times out. Keep the server reservation until verified.
      if ([errors.UnknownError, errors.NetworkError, errors.StoreProblemError].includes(error.errorCode)) {
        return verify(uid, 'checkout_open');
      }
      if (![errors.UserCancelledError, errors.PurchaseNotAllowedError, errors.ItemNotPurchasedError,
        errors.ProductNotAvailableForPurchaseError].includes(error.errorCode)) throw error;
      await requestPremiumAccess(uid, 'closeWeb', reservation.checkoutId);
      if (error.errorCode === errors.UserCancelledError) return 'cancelled';
      if (error.errorCode === errors.PurchaseNotAllowedError) return 'web_declined';
      throw error;
    }
    checkUser(uid);
    return verify(uid, 'pending');
  });
}

export function completePurchase(uid, offer, lang) {
  if (inFlight) {
    if (inFlight.uid === uid && inFlight.offer === offer) return inFlight.result;
    return Promise.reject(new Error('store_busy'));
  }
  const result = (offer ? buy(uid, offer, lang) : verify(uid)).finally(() => { inFlight = null; });
  inFlight = { uid, offer, result };
  return result;
}
