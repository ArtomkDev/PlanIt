// RevenueCat 12 requires Swift Package Manager on iOS. Skip it in builds without a store.
module.exports = {
  dependencies: process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY ? {} : {
    'react-native-purchases': { platforms: { ios: null } },
  },
};
