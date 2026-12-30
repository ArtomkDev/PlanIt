import { NativeModules, Platform } from 'react-native';
import { isRunningInExpoGo, requireOptionalNativeModule } from 'expo';
import { auth } from '../config/firebase';
import { platformStore, premiumSandboxEnabled, requestPremiumAccess } from './accountAccessService';

const ios = Platform.OS === 'ios';
const androidKey = process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY;
const play = Platform.OS === 'android' && /^goog_[a-zA-Z0-9]{10,80}$/.test(androidKey);
const native = !premiumSandboxEnabled && !isRunningInExpoGo();
export const storeAvailable = Boolean(native && (ios || play) && NativeModules.RNPurchases);

const testStore = ios && native && requireOptionalNativeModule('PlanItStoreTest');
export const appleTest = testStore?.enabled ? { price: appleTestPrice, purchase: testApplePurchase } : null;

async function appleTestPrice(uid) {
  checkUser(uid);
  const price = await testStore.monthlyPrice();
  checkUser(uid);
  return price;
}

async function testApplePurchase(uid, price) {
  if (!price || inFlight) throw new Error('store_unavailable');
  checkUser(uid);
  const result = testStore.testPurchase(price);
  inFlight = { uid, offer: price, result };
  try {
    const status = await result;
    checkUser(uid);
    return status;
  } finally {
    inFlight = null;
  }
}

function checkUser(uid) {
  if (!uid || auth.currentUser?.uid !== uid) throw new Error('account_changed');
}

let session = Promise.resolve();
let configuredKey;
function withStore(uid, operation) {
  // A store sheet can outlive its screen. Never swap SDK users during a purchase.
  const run = async () => {
    if (!storeAvailable) throw new Error('store_unavailable');
    checkUser(uid);
    const { billingId, storeProducts, iosPublicKey } = await requestPremiumAccess(uid, 'prepare');
    checkUser(uid);
    if (!billingId || !Object.hasOwn(storeProducts ?? {}, platformStore)) throw new Error('store_unavailable');
    const apiKey = ios ? iosPublicKey ?? process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY : androidKey;
    if (ios && (typeof apiKey !== 'string' || !/^appl_[a-zA-Z0-9]{10,80}$/.test(apiKey))) {
      throw new Error('store_unavailable');
    }
    const Purchases = require('react-native-purchases').default;
    if (!await Purchases.isConfigured()) {
      // CocoaPods builds use RevenueCat 11, which predates the collection mode enum.
      const privacy = Purchases.DEVICE_IDENTIFIER_COLLECTION_MODE
        ? { deviceIdentifierCollectionMode: Purchases.DEVICE_IDENTIFIER_COLLECTION_MODE.MANUAL_ONLY }
        : { automaticDeviceIdentifierCollectionEnabled: false };
      Purchases.configure({ apiKey, appUserID: billingId, ...privacy });
      configuredKey = apiKey;
    } else if (configuredKey && apiKey !== configuredKey) {
      throw new Error('store_unavailable');
    } else if (await Purchases.getAppUserID() !== billingId) {
      await Purchases.logIn(billingId);
    }
    if (await Purchases.getAppUserID() !== billingId) throw new Error('account_changed');
    checkUser(uid);
    return operation(Purchases, billingId, storeProducts[platformStore]);
  };
  session = session.then(run, run);
  return session;
}

function monthlyPackage(item, productId) {
  const product = item?.product;
  if (!productId || product?.identifier !== productId || product.productCategory !== 'SUBSCRIPTION'
    || product.subscriptionPeriod !== 'P1M' || !product.priceString || !(product.price > 0)) {
    throw new Error('store_unavailable');
  }
  if (ios) {
    if (product.introPrice || product.installmentsInfo || product.productType !== 'AUTO_RENEWABLE_SUBSCRIPTION') {
      throw new Error('store_unavailable');
    }
    return { price: product.priceString, amount: product.price, currency: product.currencyCode };
  }
  // Play's default option may be a personalized offer. Buy the advertised recurring base plan.
  const option = product.subscriptionOptions?.find(plan => plan.storeProductId === productId
    && plan.productId + ':' + plan.id === productId && plan.isBasePlan && !plan.isPrepaid
    && !plan.freePhase && !plan.introPhase && !plan.installmentsInfo);
  const price = option?.fullPricePhase?.price;
  if (!price?.formatted || !(price.amountMicros > 0) || option.billingPeriod?.iso8601 !== 'P1M') {
    throw new Error('store_unavailable');
  }
  return { price: price.formatted, amount: price.amountMicros, currency: price.currencyCode, option };
}

export const monthlyOffer = uid => withStore(uid, async (store, billingId, productId) => {
  const item = (await store.getOfferings()).current?.monthly;
  checkUser(uid);
  const { price, amount, currency } = monthlyPackage(item, productId);
  return { productId, billingId, price, amount, currency };
});

async function verify(uid, fallback) {
  checkUser(uid);
  const result = await requestPremiumAccess(uid, 'sync').catch(() => null);
  checkUser(uid);
  if (result?.active === true) return 'active';
  if (fallback) return fallback;
  if (result?.active === false) return 'not_found';
  throw new Error('store_unavailable');
}

const complete = (uid, offer) => withStore(uid, async (store, billingId, productId) => {
  let reservation;
  let item;
  let option;
  if (offer) {
    if (offer.billingId !== billingId) throw new Error('account_changed');
    if (offer.productId !== productId) throw new Error('offer_changed');
    item = (await store.getOfferings()).current?.monthly;
    checkUser(uid);
    const current = monthlyPackage(item, productId);
    if (current.price !== offer.price || current.amount !== offer.amount || current.currency !== offer.currency) {
      throw new Error('offer_changed');
    }
    option = current.option;
    reservation = await requestPremiumAccess(uid, 'checkoutNative', platformStore);
    checkUser(uid);
    if (reservation.active === true) return 'active';
    if (reservation.pending === true) return 'checkout_open';
    if (!reservation.checkoutId || reservation.billingId !== billingId) throw new Error('account_changed');
    if (reservation.productId !== productId) {
      await requestPremiumAccess(uid, 'closeNative', reservation.checkoutId);
      throw new Error('offer_changed');
    }
  }
  try {
    if (!offer) await store.restorePurchases();
    else if (ios) await store.purchasePackage(item);
    else await store.purchaseSubscriptionOption(option);
  } catch (error) {
    checkUser(uid);
    const codes = store.PURCHASES_ERROR_CODE;
    const code = error.code;
    if (code == null) throw error;
    if (code === codes.PAYMENT_PENDING_ERROR || code === codes.PRODUCT_ALREADY_PURCHASED_ERROR) {
      return verify(uid, offer ? 'pending' : null);
    }
    if (offer && [codes.STORE_PROBLEM_ERROR, codes.NETWORK_ERROR, codes.UNKNOWN_ERROR].includes(code)) {
      return verify(uid, 'checkout_open');
    }
    const conflict = [codes.RECEIPT_ALREADY_IN_USE_ERROR, codes.RECEIPT_IN_USE_BY_OTHER_SUBSCRIBER_ERROR,
      codes.PURCHASE_BELONGS_TO_OTHER_USER].includes(code);
    if (reservation && (conflict || [codes.PURCHASE_CANCELLED_ERROR, codes.PURCHASE_NOT_ALLOWED_ERROR,
      codes.PRODUCT_NOT_AVAILABLE_FOR_PURCHASE_ERROR, codes.ITEM_NOT_PURCHASED_ERROR].includes(code))) {
      await requestPremiumAccess(uid, 'closeNative', reservation.checkoutId);
      checkUser(uid);
    }
    if (conflict) return 'store_account_conflict';
    if (code === codes.PURCHASE_CANCELLED_ERROR) return 'cancelled';
    throw error;
  }
  return verify(uid, offer ? 'pending' : null);
});

// A second screen can open before the first store sheet or its verification has finished.
let inFlight;
export function completePurchase(uid, offer) {
  if (inFlight) {
    if (inFlight.uid === uid && inFlight.offer === offer) return inFlight.result;
    return Promise.reject(new Error('store_busy'));
  }
  const result = complete(uid, offer).finally(() => { inFlight = null; });
  inFlight = { uid, offer, result };
  return result;
}
