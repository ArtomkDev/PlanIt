import { auth } from '../config/firebase';
import { Platform } from 'react-native';
import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  OAuthProvider,
  getAdditionalUserInfo,
  getRedirectResult,
  linkWithCredential,
  linkWithPopup,
  linkWithRedirect,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  reauthenticateWithRedirect,
  revokeAccessToken,
  signInWithCredential,
  signInWithPopup,
  signInWithRedirect,
  unlink,
  updateProfile,
} from 'firebase/auth';
import { setManualLogin } from '../utils/authFlags';
import {
  PENDING_WEB_AUTH_REDIRECT_KEY,
  formatAppleFullName,
  getAppleOAuthLocale,
  parsePendingWebRedirect,
  serializePendingWebRedirect,
  shouldFallbackToWebRedirect,
} from './appleAuthUtils';

const isExpoGo = () => isRunningInExpoGo?.() ?? (Constants?.executionEnvironment === 'storeClient');

export const ACCOUNT_REAUTH_MAX_AGE_MS = 5 * 60 * 1000;

const createAuthFlowError = (code, message) => {
  const error = new Error(message);
  error.code = code;
  return error;
};

export const createAppleOAuthProvider = (lang = 'en') => {
  const provider = new OAuthProvider('apple.com');
  provider.addScope?.('email');
  provider.addScope?.('name');
  provider.setCustomParameters?.({ locale: getAppleOAuthLocale(lang) });
  return provider;
};

export const applyAppleDisplayNameIfMissing = async (user, fullName) => {
  if (!user || (typeof user.displayName === 'string' && user.displayName.trim())) {
    return false;
  }
  const displayName = formatAppleFullName(fullName);
  if (!displayName || typeof updateProfile !== 'function') {
    return false;
  }
  try {
    await updateProfile(user, { displayName });
    return true;
  } catch {
    return false;
  }
};

export const isAppleSignInAvailable = async () => {
  if (Platform.OS === 'web') return true;
  if (Platform.OS !== 'ios') return false;
  if (isExpoGo()) return true;

  try {
    const AppleAuthentication = require('expo-apple-authentication');
    if (typeof AppleAuthentication?.isAvailableAsync !== 'function') {
      return true;
    }
    return Boolean(await AppleAuthentication.isAvailableAsync());
  } catch {
    return false;
  }
};

const savePendingWebRedirect = (entry) => {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.setItem(
      PENDING_WEB_AUTH_REDIRECT_KEY,
      serializePendingWebRedirect(entry),
    );
  } catch {
    // Redirect can still proceed without sessionStorage.
  }
};

const readPendingWebRedirect = () => {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    return parsePendingWebRedirect(
      window.sessionStorage.getItem(PENDING_WEB_AUTH_REDIRECT_KEY),
    );
  } catch {
    return null;
  }
};

const clearPendingWebRedirect = () => {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.removeItem(PENDING_WEB_AUTH_REDIRECT_KEY);
  } catch {
    // Ignore storage access errors.
  }
};

const resolveRedirectMode = (result, pending) => {
  if (result?.operationType === 'reauthenticate') return 'reauth';
  if (result?.operationType === 'link') return 'link';
  if (result?.operationType === 'signIn') return 'sign-in';
  return pending?.mode || 'sign-in';
};

let webRedirectResolutionPromise = null;
let cachedWebRedirectOutcome = null;

export const resolveWebAuthRedirectOnce = () => {
  if (Platform.OS !== 'web' || typeof getRedirectResult !== 'function') {
    return Promise.resolve(null);
  }
  if (webRedirectResolutionPromise) {
    return webRedirectResolutionPromise;
  }

  const pending = readPendingWebRedirect();
  webRedirectResolutionPromise = (async () => {
    try {
      const result = await getRedirectResult(auth);
      clearPendingWebRedirect();
      if (!result) {
        cachedWebRedirectOutcome = null;
        return null;
      }

      const mode = resolveRedirectMode(result, pending);
      const providerId =
        result.providerId === 'apple.com' || result.providerId === 'google.com'
          ? result.providerId
          : pending?.providerId || result.user?.providerData?.[0]?.providerId || null;

      if (mode === 'sign-in') {
        setManualLogin(true);
        if (providerId === 'apple.com' && typeof getAdditionalUserInfo === 'function') {
          await applyAppleDisplayNameIfMissing(
            result.user,
            getAdditionalUserInfo(result)?.profile,
          );
        }
        cachedWebRedirectOutcome = {
          mode,
          providerId,
          status: 'completed',
          user: result.user,
        };
        return cachedWebRedirectOutcome;
      }

      if (mode === 'link') {
        if (providerId === 'apple.com' && typeof getAdditionalUserInfo === 'function') {
          await applyAppleDisplayNameIfMissing(
            result.user,
            getAdditionalUserInfo(result)?.profile,
          );
        }
        cachedWebRedirectOutcome = {
          mode,
          providerId,
          status: 'completed',
          user: result.user,
        };
        return cachedWebRedirectOutcome;
      }

      if (mode === 'reauth') {
        const appleAccessToken =
          providerId === 'apple.com'
            ? OAuthProvider.credentialFromResult(result)?.accessToken
            : undefined;
        if (providerId === 'apple.com' && !appleAccessToken) {
          cachedWebRedirectOutcome = {
            mode,
            providerId,
            status: 'error',
            error: createAuthFlowError(
              'account-deletion/missing-provider-token',
              'Apple did not return an access token.',
            ),
          };
          return cachedWebRedirectOutcome;
        }
        cachedWebRedirectOutcome = {
          mode,
          providerId,
          status: 'completed',
          verification: {
            providerId,
            userId: result.user.uid,
            verifiedAt: Date.now(),
            ...(appleAccessToken ? { appleAccessToken } : {}),
          },
        };
        return cachedWebRedirectOutcome;
      }

      return null;
    } catch (error) {
      clearPendingWebRedirect();
      cachedWebRedirectOutcome = {
        mode: pending?.mode || 'sign-in',
        providerId: pending?.providerId || null,
        status: 'error',
        error,
      };
      return cachedWebRedirectOutcome;
    }
  })();

  return webRedirectResolutionPromise;
};

export const consumeWebAuthRedirect = async (
  expectedMode,
  isStillActive = () => true,
) => {
  await resolveWebAuthRedirectOnce();
  if (!isStillActive()) {
    return null;
  }
  if (!cachedWebRedirectOutcome || cachedWebRedirectOutcome.mode !== expectedMode) {
    return null;
  }
  const outcome = cachedWebRedirectOutcome;
  cachedWebRedirectOutcome = null;
  return outcome;
};

export const signInWithGoogleWeb = async ({
  lang = 'en',
  isLinking = false,
  user = auth.currentUser,
} = {}) => {
  auth.languageCode = lang === 'uk' ? 'uk' : 'en';
  const provider = new GoogleAuthProvider();
  try {
    const result = isLinking
      ? await linkWithPopup(user, provider)
      : await signInWithPopup(auth, provider);
    return { status: 'completed', userCredential: result };
  } catch (error) {
    if (shouldFallbackToWebRedirect(error)) {
      savePendingWebRedirect({
        mode: isLinking ? 'link' : 'sign-in',
        providerId: 'google.com',
        startedAt: Date.now(),
      });
      try {
        if (isLinking) {
          await linkWithRedirect(user, provider);
        } else {
          await signInWithRedirect(auth, provider);
        }
      } catch (redirectError) {
        clearPendingWebRedirect();
        throw redirectError;
      }
      return { status: 'redirecting' };
    }
    throw error;
  }
};

export const signInWithAppleWeb = async ({
  lang = 'en',
  isLinking = false,
  user = auth.currentUser,
} = {}) => {
  auth.languageCode = lang === 'uk' ? 'uk' : 'en';
  const provider = createAppleOAuthProvider(lang);
  try {
    const result = isLinking
      ? await linkWithPopup(user, provider)
      : await signInWithPopup(auth, provider);
    if (typeof getAdditionalUserInfo === 'function') {
      await applyAppleDisplayNameIfMissing(
        result.user,
        getAdditionalUserInfo(result)?.profile,
      );
    }
    return { status: 'completed', userCredential: result };
  } catch (error) {
    if (shouldFallbackToWebRedirect(error)) {
      savePendingWebRedirect({
        mode: isLinking ? 'link' : 'sign-in',
        providerId: 'apple.com',
        startedAt: Date.now(),
      });
      try {
        if (isLinking) {
          await linkWithRedirect(user, provider);
        } else {
          await signInWithRedirect(auth, provider);
        }
      } catch (redirectError) {
        clearPendingWebRedirect();
        throw redirectError;
      }
      return { status: 'redirecting' };
    }
    throw error;
  }
};

export const signInWithAppleNative = async ({
  isLinking = false,
  user = auth.currentUser,
} = {}) => {
  if (Platform.OS !== 'ios') {
    throw createAuthFlowError(
      'account-deletion/provider-unavailable',
      'Apple sign-in is unavailable on this platform.',
    );
  }

  const targetUser = isLinking ? user : null;
  if (isLinking && !targetUser) {
    throw createAuthFlowError(
      'account-deletion/no-current-user',
      'No authenticated user is available.',
    );
  }

  const AppleAuthentication = require('expo-apple-authentication');
  if (typeof AppleAuthentication.isAvailableAsync === 'function') {
    const available = await AppleAuthentication.isAvailableAsync();
    if (!available) {
      throw createAuthFlowError(
        'account-deletion/provider-unavailable',
        'Apple sign-in is unavailable on this device.',
      );
    }
  }

  const { rawNonce, hashedNonce } = await createAppleSignInNonce();
  const credential = await AppleAuthentication.signInAsync({
    nonce: hashedNonce,
    requestedScopes: [
      AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
      AppleAuthentication.AppleAuthenticationScope.EMAIL,
    ],
  });

  if (!credential?.identityToken) {
    throw createAuthFlowError(
      'auth/missing-apple-identity-token',
      'Apple did not return an identity token.',
    );
  }

  if (isLinking) {
    if (!auth.currentUser || auth.currentUser.uid !== targetUser.uid) {
      throw createAuthFlowError(
        'auth/user-mismatch',
        'The signed-in account changed before Apple linking completed.',
      );
    }
    const linked = await linkAppleAccount(credential.identityToken, rawNonce, targetUser);
    await applyAppleDisplayNameIfMissing(linked?.user, credential.fullName);
    return linked;
  }

  const provider = new OAuthProvider('apple.com');
  const firebaseCredential = provider.credential({
    idToken: credential.identityToken,
    rawNonce,
  });
  const userCredential = await signInWithCredential(auth, firebaseCredential);
  await applyAppleDisplayNameIfMissing(userCredential?.user, credential.fullName);
  return { success: true, user: userCredential?.user };
};

export const createAppleSignInNonce = async () => {
  const randomBytes = await Crypto.getRandomBytesAsync(32);
  const rawNonce = Array.from(randomBytes, (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
  const hashedNonce = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    rawNonce,
  );

  return { rawNonce, hashedNonce };
};

const reauthenticateWithPassword = async (user, password) => {
  if (!password) {
    throw createAuthFlowError(
      'account-deletion/password-required',
      'A password is required to verify this account.',
    );
  }
  if (!user.email) {
    throw createAuthFlowError(
      'account-deletion/email-unavailable',
      'The account email is unavailable.',
    );
  }

  const credential = EmailAuthProvider.credential(user.email, password);
  await reauthenticateWithCredential(user, credential);
  return { providerId: 'password' };
};

let googleNativeConfigured = false;

export const requestNativeGoogleIdToken = async () => {
  const { GoogleSignin } = require('@react-native-google-signin/google-signin');
  if (!googleNativeConfigured) {
    GoogleSignin.configure({
      webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
      offlineAccess: true,
    });
    googleNativeConfigured = true;
  }
  if (Platform.OS === 'android') {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  }
  const response = await GoogleSignin.signIn();
  return response?.data?.idToken || response?.idToken;
};

const reauthenticateWithGoogle = async (user, lang = 'en') => {
  if (Platform.OS === 'web') {
    auth.languageCode = lang === 'uk' ? 'uk' : 'en';
    const provider = new GoogleAuthProvider();
    try {
      const result = await reauthenticateWithPopup(user, provider);
      return { providerId: 'google.com', userCredential: result };
    } catch (error) {
      if (shouldFallbackToWebRedirect(error)) {
        savePendingWebRedirect({
          mode: 'reauth',
          providerId: 'google.com',
          startedAt: Date.now(),
        });
        try {
          await reauthenticateWithRedirect(user, provider);
        } catch (redirectError) {
          clearPendingWebRedirect();
          throw redirectError;
        }
        return { providerId: 'google.com', redirecting: true };
      }
      throw error;
    }
  }

  if (isExpoGo()) {
    throw createAuthFlowError(
      'account-deletion/provider-unavailable',
      'Google verification is unavailable in Expo Go.',
    );
  }

  const idToken = await requestNativeGoogleIdToken();

  if (!idToken) {
    throw createAuthFlowError(
      'account-deletion/missing-provider-token',
      'Google did not return an identity token.',
    );
  }

  await reauthenticateWithCredential(
    user,
    GoogleAuthProvider.credential(idToken),
  );
  return { providerId: 'google.com' };
};

const reauthenticateWithApple = async (user, lang = 'en') => {
  if (Platform.OS === 'web') {
    auth.languageCode = lang === 'uk' ? 'uk' : 'en';
    const provider = createAppleOAuthProvider(lang);
    try {
      const result = await reauthenticateWithPopup(user, provider);
      const credential = OAuthProvider.credentialFromResult(result);
      if (!credential?.accessToken) {
        throw createAuthFlowError(
          'account-deletion/missing-provider-token',
          'Apple did not return an access token.',
        );
      }

      return {
        providerId: 'apple.com',
        appleAccessToken: credential.accessToken,
      };
    } catch (error) {
      if (shouldFallbackToWebRedirect(error)) {
        savePendingWebRedirect({
          mode: 'reauth',
          providerId: 'apple.com',
          startedAt: Date.now(),
        });
        try {
          await reauthenticateWithRedirect(user, provider);
        } catch (redirectError) {
          clearPendingWebRedirect();
          throw redirectError;
        }
        return { providerId: 'apple.com', redirecting: true };
      }
      throw error;
    }
  }

  if (Platform.OS !== 'ios') {
    throw createAuthFlowError(
      'account-deletion/provider-unavailable',
      'Apple verification is unavailable on this platform.',
    );
  }

  const AppleAuthentication = require('expo-apple-authentication');
  if (typeof AppleAuthentication.isAvailableAsync === 'function') {
    const available = await AppleAuthentication.isAvailableAsync();
    if (!available) {
      throw createAuthFlowError(
        'account-deletion/provider-unavailable',
        'Apple verification is unavailable on this device.',
      );
    }
  }

  const { rawNonce, hashedNonce } = await createAppleSignInNonce();
  const appleCredential = await AppleAuthentication.signInAsync({
    nonce: hashedNonce,
    requestedScopes: [],
  });

  if (!appleCredential.identityToken) {
    throw createAuthFlowError(
      'account-deletion/missing-provider-token',
      'Apple did not return an identity token.',
    );
  }
  if (!appleCredential.authorizationCode) {
    throw createAuthFlowError(
      'account-deletion/missing-provider-token',
      'Apple did not return an authorization code.',
    );
  }

  const provider = new OAuthProvider('apple.com');
  const firebaseCredential = provider.credential({
    idToken: appleCredential.identityToken,
    rawNonce,
  });
  await reauthenticateWithCredential(user, firebaseCredential);

  return {
    providerId: 'apple.com',
    appleAuthorizationCode: appleCredential.authorizationCode,
  };
};

export const getAccountDeletionProviders = (user = auth.currentUser) => {
  if (!user) return [];

  const linkedProviders = new Set(
    user.providerData.map(({ providerId }) => providerId),
  );
  return ['password', 'google.com', 'apple.com'].filter((providerId) =>
    linkedProviders.has(providerId)
  );
};

export const reauthenticateForAccountDeletion = async ({
  providerId,
  password = '',
  lang = 'en',
  user = auth.currentUser,
}) => {
  if (!user) {
    throw createAuthFlowError(
      'account-deletion/no-current-user',
      'No authenticated user is available.',
    );
  }

  let providerResult;
  if (providerId === 'password') {
    providerResult = await reauthenticateWithPassword(user, password);
  } else if (providerId === 'google.com') {
    providerResult = await reauthenticateWithGoogle(user, lang);
  } else if (providerId === 'apple.com') {
    providerResult = await reauthenticateWithApple(user, lang);
  } else {
    throw createAuthFlowError(
      'account-deletion/unsupported-provider',
      'This sign-in provider cannot verify account deletion.',
    );
  }

  if (providerResult?.redirecting) {
    return {
      ...providerResult,
      userId: user.uid,
    };
  }

  return {
    ...providerResult,
    userId: user.uid,
    verifiedAt: Date.now(),
  };
};

export const isAccountDeletionVerificationValid = (
  verification,
  user = auth.currentUser,
) => {
  if (!verification || !user || verification.userId !== user.uid) {
    return false;
  }

  const verificationAge = Date.now() - Number(verification.verifiedAt);
  return (
    Number.isFinite(verificationAge) &&
    verificationAge >= 0 &&
    verificationAge <= ACCOUNT_REAUTH_MAX_AGE_MS
  );
};

/**
 * Revokes Sign in with Apple authorization when the current platform exposes
 * enough credentials. Native Apple authorization codes must be handled by a
 * trusted backend because Apple's token endpoint requires a private secret.
 */
export const revokeAppleAuthorizationForDeletion = async (
  verification,
  user = auth.currentUser,
) => {
  if (verification?.providerId !== 'apple.com') {
    return { status: 'not-applicable' };
  }

  if (verification.appleAuthorizationRevoked === true) {
    return { status: 'revoked' };
  }

  if (verification.appleAccessToken) {
    try {
      await revokeAccessToken(auth, verification.appleAccessToken);
    } catch (cause) {
      const error = createAuthFlowError(
        'account-deletion/apple-revocation-failed',
        'The Apple authorization could not be revoked.',
      );
      error.cause = cause;
      throw error;
    }
    return { status: 'revoked' };
  }

  const authorizationCode = verification.appleAuthorizationCode;
  const configuredEndpoint =
    process.env.EXPO_PUBLIC_APPLE_TOKEN_REVOCATION_ENDPOINT?.trim();
  const firebaseProjectId =
    process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID?.trim();
  const endpoint = configuredEndpoint || (
    firebaseProjectId
      ? `https://europe-west1-${firebaseProjectId}.cloudfunctions.net/revokeAppleAuthorization`
      : ''
  );

  if (!authorizationCode) {
    throw createAuthFlowError(
      'account-deletion/apple-revocation-credential-missing',
      'Apple did not return an authorization code that can be revoked.',
    );
  }

  if (!endpoint) {
    throw createAuthFlowError(
      'account-deletion/apple-revocation-config-missing',
      'The Apple token revocation endpoint is not configured.',
    );
  }

  let endpointUrl;
  try {
    endpointUrl = new URL(endpoint);
  } catch {
    throw createAuthFlowError(
      'account-deletion/apple-revocation-config-invalid',
      'The Apple token revocation endpoint is invalid.',
    );
  }

  if (endpointUrl.protocol !== 'https:') {
    throw createAuthFlowError(
      'account-deletion/apple-revocation-config-invalid',
      'The Apple token revocation endpoint must use HTTPS.',
    );
  }

  if (!user) {
    throw createAuthFlowError(
      'account-deletion/no-current-user',
      'No authenticated user is available.',
    );
  }

  const firebaseIdToken = await user.getIdToken(true);
  const abortController =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = setTimeout(() => abortController?.abort(), 12_000);
  let response;

  try {
    response = await fetch(endpointUrl.toString(), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${firebaseIdToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ authorizationCode }),
      ...(abortController ? { signal: abortController.signal } : {}),
    });
  } catch {
    throw createAuthFlowError(
      'account-deletion/apple-revocation-failed',
      'The Apple authorization could not be revoked.',
    );
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    throw createAuthFlowError(
      'account-deletion/apple-revocation-failed',
      'The Apple authorization could not be revoked.',
    );
  }

  return { status: 'revoked' };
};

export const linkGoogleAccount = async (idToken) => {
  const credential = GoogleAuthProvider.credential(idToken);
  const userCredential = await linkWithCredential(auth.currentUser, credential);
  return { success: true, user: userCredential.user };
};

export const linkAppleAccount = async (idToken, rawNonce, user = auth.currentUser) => {
  const provider = new OAuthProvider('apple.com');
  const credential = provider.credential({ idToken, rawNonce });
  const userCredential = await linkWithCredential(user, credential);
  return { success: true, user: userCredential.user };
};

export const unlinkProvider = async (providerId) => {
  await unlink(auth.currentUser, providerId);
  return { success: true };
};

export const getLinkedProviders = () => {
  const user = auth.currentUser;
  if (!user) return [];
  return user.providerData.map(provider => provider.providerId);
};
