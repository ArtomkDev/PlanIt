// Public Firebase app IDs and SHA-256 signing certificates. Keep the dev signer off the production domain.
module.exports = {
  'planitflow-dev': {
    web: '1:13958402718:web:9424fecd48d39a836d218f',
    ios: '1:13958402718:ios:0b4a9906a9c78b346d218f',
    android: '1:13958402718:android:920d70d3e56d65096d218f',
    fingerprints: ['C2:42:8E:CF:D7:6A:86:EC:5E:95:70:EC:AF:EC:70:EE:36:6A:E2:3A:59:AE:A4:23:8F:82:D4:C5:6A:46:F6:16'],
  },
  'planit-hub': {
    web: '1:310916970014:web:c33f5658b2e601d80d600f',
    ios: '1:310916970014:ios:6d365fe1b7658e350d600f',
    android: '1:310916970014:android:8be9cb809a86ee1f0d600f',
    fingerprints: [
      '88:14:E0:C8:18:35:85:57:C2:BD:12:82:9F:A4:11:B6:E1:F2:E5:07:38:2B:7D:D2:0B:4E:4E:D6:B6:BE:DA:5E',
      '84:78:40:2C:0E:73:64:2C:62:13:CB:A1:29:20:C4:91:5E:9F:02:EB:11:43:38:37:EE:86:24:8F:17:B3:4C:3A',
    ],
  },
};
