const GOOGLE_DEMO_PUBLISHER_PREFIX = 'ca-app-pub-3940256099942544';
const PROD_BANNER_ID_PATTERN = /^ca-app-pub-\d{16}\/\d{10}$/;
const APP_ID_PATTERN = /^ca-app-pub-\d{16}~\d{10}$/;

const GOOGLE_DEMO_APP_IDS = {
  android: 'ca-app-pub-3940256099942544~3347511713',
  ios: 'ca-app-pub-3940256099942544~1458002511',
};

const GOOGLE_DEMO_BANNER_IDS = {
  android: 'ca-app-pub-3940256099942544/9214589741',
  ios: 'ca-app-pub-3940256099942544/2435281174',
};

function isProductionAppId(id) {
  return APP_ID_PATTERN.test(id) && !id.startsWith(GOOGLE_DEMO_PUBLISHER_PREFIX);
}

function isProductionBannerId(id) {
  return PROD_BANNER_ID_PATTERN.test(id) && !id.startsWith(GOOGLE_DEMO_PUBLISHER_PREFIX);
}

function isIosAdMobPair(appId, bannerId, androidAppId, androidBannerId) {
  return isProductionAppId(appId) && isProductionBannerId(bannerId)
    && appId.split('~')[0] === bannerId.split('/')[0]
    && appId !== androidAppId && bannerId !== androidBannerId;
}

module.exports = { GOOGLE_DEMO_APP_IDS, GOOGLE_DEMO_BANNER_IDS, isProductionAppId, isProductionBannerId, isIosAdMobPair };
