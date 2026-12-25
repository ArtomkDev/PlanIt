const getAndroidVersionCode = (version, { reservedCode } = {}) => {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Invalid app version: ${version}`);
  const [major, minor, patch] = version.split('.').map(Number);
  const code = major * 1000000 + minor * 10000 + patch;
  if (minor > 99 || patch > 9999 || !Number.isSafeInteger(code) || code < 1 || code > 2100000000) {
    throw new Error(`App version is outside the Android version-code range: ${version}`);
  }
  // Plain Expo previews have no reservation. Store builds always use the allocated code.
  if (reservedCode === undefined) return code;
  const reserved = Number(reservedCode);
  if (!/^[1-9]\d*$/.test(reservedCode) || reserved < 30006 || reserved > 2100000000) {
    throw new Error('Invalid PLANIT_ANDROID_VERSION_CODE.');
  }
  return reserved;
};

module.exports = { getAndroidVersionCode };
