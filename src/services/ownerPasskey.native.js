import { NativeModules, Platform } from 'react-native';
import { Passkey } from 'react-native-passkey';

export function getPasskeyIssue() {
  if (!NativeModules.Passkey) return 'passkey_build';
  return Passkey.isSupported() ? null : 'unsupported';
}

export async function requestPasskey(options, registering) {
  const issue = getPasskeyIssue();
  if (issue) throw new Error(issue);
  try {
    if (registering) return await Passkey.create(options);
    // Start with the iOS passkey provider. Manual selection also offers external security keys.
    if (Platform.OS === 'ios' && options.allowCredentials?.length) {
      return await Passkey.getPlatformKey(options);
    }
    return await Passkey.get(options);
  } catch (failure) {
    if (failure?.error === 'NotSupported') throw new Error('unsupported');
    if (failure?.error === 'BadConfiguration' || /not associated with domain|RP ID cannot be validated/i.test(failure?.message)) {
      throw new Error('passkey_configuration');
    }
    if (failure?.error === 'NoCredentials') throw new Error('passkey_missing');
    if (failure?.error === 'TimedOut') throw new Error('passkey_timeout');
    if (['UserCancelled', 'Aborted', 'Interrupted'].includes(failure?.error)) throw new Error('passkey_interrupted');
    throw new Error('passkey_request');
  }
}
