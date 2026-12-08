module.exports = {
  dependencies: {
    // First iOS release ships without AdMob; Android keeps native Mobile Ads autolinking.
    'react-native-google-mobile-ads': {
      platforms: {
        ios: null,
      },
    },
  },
};
