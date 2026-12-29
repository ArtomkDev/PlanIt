const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const babel = require('@babel/core');

const servicePath = path.resolve(
  __dirname,
  '../src/auth/authServices.js',
);

test('only one account deletion confirmation runs at a time and leaving the screen cancels it', async () => {
  const filename = path.resolve(__dirname, '../src/pages/Settings/components/AccountSettings/components/DeleteAccountScreen.jsx');
  const source = fs.readFileSync(filename, 'utf8');
  const ast = babel.parseSync(source, { configFile: false, babelrc: false, parserOpts: { plugins: ['jsx'] } });
  let handler;
  babel.traverse(ast, {
    VariableDeclarator({ node }) {
      if (node.id.name === 'handleDelete') handler = source.slice(node.init.start, node.init.end);
    },
  });

  let resolveConfirmation;
  let finishDeletion;
  const confirmations = [];
  const deletions = [];
  const verification = { token: 'proof' };
  const mountedRef = { current: true };
  const context = {
    busy: false, mountedRef, deleteInFlightRef: { current: false }, verification, lang: 'en',
    needsManualAppleRevocation: false, deletionMessage: 'settings.account_settings.delete_screen.alert_msg',
    auth: { currentUser: { uid: 'account' } }, isAccountDeletionVerificationValid: () => true,
    t: key => key,
    dialog: { confirm: options => {
      confirmations.push(options);
      return new Promise(resolve => { resolveConfirmation = resolve; });
    } },
    executeDeletion: result => {
      deletions.push(result);
      return new Promise(resolve => { finishDeletion = resolve; });
    },
  };
  const handleDelete = vm.runInNewContext(`(${handler})`, context);

  let pending = handleDelete();
  await handleDelete();
  assert.equal(confirmations.length, 1);
  assert.equal(confirmations[0].message, 'settings.account_settings.delete_screen.alert_msg');
  resolveConfirmation(false);
  await pending;

  pending = handleDelete();
  resolveConfirmation(true);
  await Promise.resolve();
  await handleDelete();
  assert.equal(confirmations.length, 2);
  assert.deepEqual(deletions, [verification]);
  finishDeletion();
  await pending;

  pending = handleDelete();
  assert.equal(confirmations.length, 3);
  mountedRef.current = false;
  resolveConfirmation(true);
  await pending;
  assert.deepEqual(deletions, [verification]);

  mountedRef.current = true;
  context.needsManualAppleRevocation = true;
  pending = handleDelete();
  assert.match(confirmations[3].message, /\n\nsettings\.account_settings\.delete_screen\.apple_manual_revoke$/);
  resolveConfirmation(false);
  await pending;
});

const loadAuthService = ({
  platform = 'web',
  currentUser,
  popupResult = null,
  popupError = null,
  redirectResult = null,
  redirectError = null,
  appleCredential = null,
  appleAvailable = true,
} = {}) => {
  const calls = {
    credentialReauth: [],
    popupReauth: [],
    popupSignIn: [],
    redirectSignIn: [],
    redirectReauth: [],
    credentialSignIn: [],
    updatedProfiles: [],
    revokedTokens: [],
    manualLogins: [],
  };
  const auth = { currentUser };

  class EmailAuthProvider {
    static credential(email, password) {
      return { kind: 'password', email, password };
    }
  }

  class GoogleAuthProvider {
    static credential(idToken) {
      return { kind: 'google', idToken };
    }
  }

  class OAuthProvider {
    constructor(providerId) {
      this.providerId = providerId;
      this.scopes = [];
      this.customParameters = {};
    }

    addScope(scope) {
      this.scopes.push(scope);
    }

    setCustomParameters(params) {
      this.customParameters = { ...this.customParameters, ...params };
    }

    credential(options) {
      return { kind: 'oauth', providerId: this.providerId, ...options };
    }

    static credentialFromResult(result) {
      return result?.credential || null;
    }
  }

  const firebaseAuth = {
    EmailAuthProvider,
    GoogleAuthProvider,
    OAuthProvider,
    getAdditionalUserInfo: (result) => result?.additionalUserInfo || null,
    getRedirectResult: async () => {
      if (redirectError) throw redirectError;
      return redirectResult;
    },
    linkWithCredential: async (user, credential) => {
      calls.linkedCredentials = calls.linkedCredentials || [];
      calls.linkedCredentials.push({ user, credential });
      return { user };
    },
    linkWithPopup: async (user, provider) => {
      if (popupError) throw popupError;
      calls.popupSignIn.push({ user, provider, link: true });
      return popupResult;
    },
    linkWithRedirect: async (user, provider) => {
      calls.redirectSignIn.push({ user, provider, link: true });
    },
    reauthenticateWithCredential: async (user, credential) => {
      calls.credentialReauth.push({ user, credential });
      return { user };
    },
    reauthenticateWithPopup: async (user, provider) => {
      calls.popupReauth.push({ user, provider });
      if (popupError) throw popupError;
      return popupResult;
    },
    reauthenticateWithRedirect: async (user, provider) => {
      calls.redirectReauth.push({ user, provider });
    },
    revokeAccessToken: async (_auth, token) => {
      calls.revokedTokens.push(token);
    },
    signInWithCredential: async (_auth, credential) => {
      calls.credentialSignIn.push(credential);
      return { user: currentUser };
    },
    signInWithPopup: async (_auth, provider) => {
      calls.popupSignIn.push({ provider });
      if (popupError) throw popupError;
      return popupResult;
    },
    signInWithRedirect: async (_auth, provider) => {
      calls.redirectSignIn.push({ provider });
    },
    unlink: async () => ({}),
    updateProfile: async (user, profile) => {
      calls.updatedProfiles.push({ user, profile });
      if (user) user.displayName = profile.displayName;
    },
  };

  const compileLocalModule = (targetPath) => {
    const src = fs.readFileSync(targetPath, 'utf8');
    const code = babel.transformSync(src, {
      filename: targetPath,
      plugins: ['@babel/plugin-transform-modules-commonjs'],
    }).code;
    const mod = new Module(targetPath, module);
    mod.filename = targetPath;
    mod.paths = Module._nodeModulePaths(path.dirname(targetPath));
    mod._compile(code, targetPath);
    return mod.exports;
  };

  const source = fs.readFileSync(servicePath, 'utf8');
  const transformed = babel.transformSync(source, {
    filename: servicePath,
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code;
  const testModule = new Module(servicePath, module);
  testModule.filename = servicePath;
  testModule.paths = Module._nodeModulePaths(path.dirname(servicePath));

  const originalLoad = Module._load;
  const mockedLoad = function mockedLoad(request, parent, isMain) {
    if (request === '../config/firebase') return { auth };
    if (request === '../utils/authFlags') {
      return { setManualLogin: (value) => calls.manualLogins.push(value) };
    }
    if (request === './appleAuthUtils') {
      return compileLocalModule(path.resolve(__dirname, '../src/auth/appleAuthUtils.js'));
    }
    if (request === 'firebase/auth') return firebaseAuth;
    if (request === 'react-native') return { Platform: { OS: platform } };
    if (request === 'expo') return {};
    if (request === 'expo-constants') {
      return { __esModule: true, default: { appOwnership: 'standalone' } };
    }
    if (request === 'expo-crypto') {
      return {
        CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
        digestStringAsync: async () => 'hashed-nonce',
        getRandomBytesAsync: async () => new Uint8Array(32),
      };
    }
    if (request === 'expo-apple-authentication') {
      return {
        AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
        isAvailableAsync: async () => appleAvailable,
        signInAsync: async (options) => {
          calls.appleSignInOptions = options;
          return appleCredential;
        },
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  Module._load = mockedLoad;

  try {
    testModule._compile(transformed, servicePath);
    return {
      service: testModule.exports,
      calls,
      runWithRuntimeMocks: async (callback) => {
        Module._load = mockedLoad;
        try {
          return await callback();
        } finally {
          Module._load = originalLoad;
        }
      },
    };
  } finally {
    Module._load = originalLoad;
  }
};

const makeUser = (providers = ['password']) => ({
  uid: 'user-1',
  email: 'person@example.com',
  providerData: providers.map((providerId) => ({ providerId })),
  getIdToken: async () => 'firebase-id-token',
});

test('discovers linked deletion providers in a stable order', () => {
  const user = makeUser(['apple.com', 'password', 'google.com', 'custom']);
  const { service } = loadAuthService({ currentUser: user });

  assert.deepEqual(service.getAccountDeletionProviders(user), [
    'password',
    'google.com',
    'apple.com',
  ]);
});

test('reauthenticates a password account and stamps a short-lived proof', async () => {
  const user = makeUser();
  const { service, calls } = loadAuthService({ currentUser: user });

  const verification = await service.reauthenticateForAccountDeletion({
    providerId: 'password',
    password: 'correct horse battery staple',
    user,
  });

  assert.equal(calls.credentialReauth.length, 1);
  assert.deepEqual(calls.credentialReauth[0].credential, {
    kind: 'password',
    email: user.email,
    password: 'correct horse battery staple',
  });
  assert.equal(verification.providerId, 'password');
  assert.equal(verification.userId, user.uid);
  assert.equal(
    service.isAccountDeletionVerificationValid(verification, user),
    true,
  );

  verification.verifiedAt -= service.ACCOUNT_REAUTH_MAX_AGE_MS + 1;
  assert.equal(
    service.isAccountDeletionVerificationValid(verification, user),
    false,
  );
});

test('reauthenticates Apple on web and revokes the returned access token', async () => {
  const user = makeUser(['apple.com']);
  const { service, calls } = loadAuthService({
    currentUser: user,
    popupResult: {
      credential: { accessToken: 'apple-access-token' },
    },
  });

  const verification = await service.reauthenticateForAccountDeletion({
    providerId: 'apple.com',
    user,
  });
  const revocation = await service.revokeAppleAuthorizationForDeletion(
    verification,
    user,
  );

  assert.equal(calls.popupReauth.length, 1);
  assert.equal(verification.appleAccessToken, 'apple-access-token');
  assert.deepEqual(calls.revokedTokens, ['apple-access-token']);
  assert.deepEqual(revocation, { status: 'revoked' });
});

test('refuses Apple deletion verification when no revocable token is returned', async () => {
  const user = makeUser(['apple.com']);
  const { service } = loadAuthService({
    currentUser: user,
    popupResult: { credential: {} },
  });

  await assert.rejects(
    () => service.reauthenticateForAccountDeletion({
      providerId: 'apple.com',
      user,
    }),
    (error) => error.code === 'account-deletion/missing-provider-token',
  );
});

test('fails closed when native Apple revocation is not configured', async () => {
  const previousEndpoint =
    process.env.EXPO_PUBLIC_APPLE_TOKEN_REVOCATION_ENDPOINT;
  const previousProjectId = process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;
  delete process.env.EXPO_PUBLIC_APPLE_TOKEN_REVOCATION_ENDPOINT;
  delete process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;

  try {
    const user = makeUser(['apple.com']);
    const { service } = loadAuthService({
      platform: 'ios',
      currentUser: user,
    });

    await assert.rejects(
      () => service.revokeAppleAuthorizationForDeletion(
        {
          providerId: 'apple.com',
          appleAuthorizationCode: 'apple-authorization-code',
        },
        user,
      ),
      (error) =>
        error.code === 'account-deletion/apple-revocation-config-missing',
    );
  } finally {
    if (previousEndpoint === undefined) {
      delete process.env.EXPO_PUBLIC_APPLE_TOKEN_REVOCATION_ENDPOINT;
    } else {
      process.env.EXPO_PUBLIC_APPLE_TOKEN_REVOCATION_ENDPOINT =
        previousEndpoint;
    }
    if (previousProjectId === undefined) {
      delete process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;
    } else {
      process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID = previousProjectId;
    }
  }
});

test('reauthenticates Google through a web popup', async () => {
  const user = makeUser(['google.com']);
  const { service, calls } = loadAuthService({
    currentUser: user,
    popupResult: { user },
  });

  const verification = await service.reauthenticateForAccountDeletion({
    providerId: 'google.com',
    user,
  });

  assert.equal(calls.popupReauth.length, 1);
  assert.equal(verification.providerId, 'google.com');
  assert.equal(verification.userId, user.uid);
});

test('reauthenticates native Apple with a hashed nonce and keeps the authorization code', async () => {
  const user = makeUser(['apple.com']);
  const { service, calls, runWithRuntimeMocks } = loadAuthService({
    platform: 'ios',
    currentUser: user,
    appleCredential: {
      identityToken: 'apple-identity-token',
      authorizationCode: 'apple-authorization-code',
    },
  });

  const verification = await runWithRuntimeMocks(() =>
    service.reauthenticateForAccountDeletion({
      providerId: 'apple.com',
      user,
    })
  );

  assert.equal(calls.appleSignInOptions.nonce, 'hashed-nonce');
  assert.deepEqual(calls.appleSignInOptions.requestedScopes, []);
  assert.equal(calls.credentialReauth.length, 1);
  assert.equal(
    calls.credentialReauth[0].credential.rawNonce,
    '00'.repeat(32),
  );
  assert.equal(
    verification.appleAuthorizationCode,
    'apple-authorization-code',
  );
});

test('configures Apple web provider with email/name scopes and localized locale', () => {
  const { service } = loadAuthService({ platform: 'web' });
  const ukProvider = service.createAppleOAuthProvider('uk');
  const enProvider = service.createAppleOAuthProvider('en');

  assert.deepEqual(ukProvider.scopes, ['email', 'name']);
  assert.deepEqual(ukProvider.customParameters, { locale: 'uk_UA' });
  assert.deepEqual(enProvider.customParameters, { locale: 'en_US' });
});

test('falls back to redirect when web popup is blocked for Apple sign-in and reauth', async () => {
  const user = makeUser(['apple.com']);
  const popupBlocked = Object.assign(new Error('Popup blocked'), { code: 'auth/popup-blocked' });
  const { service, calls } = loadAuthService({
    platform: 'web',
    currentUser: user,
    popupError: popupBlocked,
  });

  const signInOutcome = await service.signInWithAppleWeb({ lang: 'uk' });
  assert.deepEqual(signInOutcome, { status: 'redirecting' });
  assert.equal(calls.redirectSignIn.length, 1);
  assert.deepEqual(calls.redirectSignIn[0].provider.scopes, ['email', 'name']);
  assert.deepEqual(calls.redirectSignIn[0].provider.customParameters, { locale: 'uk_UA' });

  const reauthOutcome = await service.reauthenticateForAccountDeletion({
    providerId: 'apple.com',
    lang: 'en',
    user,
  });
  assert.equal(reauthOutcome.redirecting, true);
  assert.equal(calls.redirectReauth.length, 1);
});

test('resolves Apple web redirect sign-in, marks manual login, and saves first-login display name', async () => {
  const user = { ...makeUser(['apple.com']), displayName: '' };
  const { service, calls } = loadAuthService({
    platform: 'web',
    currentUser: user,
    redirectResult: {
      providerId: 'apple.com',
      user,
      additionalUserInfo: {
        profile: { name: { firstName: 'Olena', lastName: 'Koval' } },
      },
    },
  });

  const outcome = await service.consumeWebAuthRedirect('sign-in');
  assert.equal(outcome.status, 'completed');
  assert.deepEqual(calls.manualLogins, [true]);
  assert.equal(calls.updatedProfiles.length, 1);
  assert.deepEqual(calls.updatedProfiles[0].profile, { displayName: 'Olena Koval' });
  assert.equal(await service.consumeWebAuthRedirect('sign-in'), null);
});

test('native iOS Apple sign-in checks availability and saves first-login fullName without overwriting existing name', async () => {
  const newUser = { ...makeUser(['apple.com']), displayName: null };
  const firstRun = loadAuthService({
    platform: 'ios',
    currentUser: newUser,
    appleCredential: {
      identityToken: 'ios-id-token',
      fullName: { givenName: 'Taras', familyName: 'Shevchenko' },
    },
  });

  await firstRun.runWithRuntimeMocks(() => firstRun.service.signInWithAppleNative());
  assert.equal(firstRun.calls.credentialSignIn.length, 1);
  assert.equal(firstRun.calls.updatedProfiles.length, 1);
  assert.deepEqual(firstRun.calls.updatedProfiles[0].profile, { displayName: 'Taras Shevchenko' });

  const unavailableRun = loadAuthService({
    platform: 'ios',
    appleAvailable: false,
  });
  await assert.rejects(
    () => unavailableRun.runWithRuntimeMocks(() => unavailableRun.service.signInWithAppleNative()),
    (error) => error.code === 'account-deletion/provider-unavailable',
  );
});

test('web redirect honors operationType, preserves outcome for inactive callers, and tolerates restricted sessionStorage', async () => {
  const previousWindow = global.window;
  Object.defineProperty(global, 'window', {
    configurable: true,
    value: {
      get sessionStorage() {
        throw new Error('SecurityError');
      },
    },
  });

  try {
    const user = makeUser(['apple.com']);
    const { service } = loadAuthService({
      platform: 'web',
      currentUser: user,
      redirectResult: {
        operationType: 'reauthenticate',
        providerId: 'apple.com',
        user,
        credential: { accessToken: 'apple-redirect-token' },
      },
    });

    const inactive = await service.consumeWebAuthRedirect('reauth', () => false);
    assert.equal(inactive, null);

    const active = await service.consumeWebAuthRedirect('reauth', () => true);
    assert.equal(active.status, 'completed');
    assert.equal(active.verification.appleAccessToken, 'apple-redirect-token');
    assert.equal(await service.consumeWebAuthRedirect('reauth', () => true), null);
  } finally {
    if (previousWindow === undefined) {
      delete global.window;
    } else {
      Object.defineProperty(global, 'window', {
        configurable: true,
        value: previousWindow,
      });
    }
  }
});

test('native Apple linking verifies target user and saves first-authorization fullName', async () => {
  const user = { ...makeUser(['password']), displayName: '' };
  const run = loadAuthService({
    platform: 'ios',
    currentUser: user,
    appleCredential: {
      identityToken: 'apple-link-token',
      fullName: { givenName: 'Lesya', familyName: 'Ukrainka' },
    },
  });

  await run.runWithRuntimeMocks(() => run.service.signInWithAppleNative({ isLinking: true, user }));
  assert.equal(run.calls.linkedCredentials.length, 1);
  assert.equal(run.calls.linkedCredentials[0].user.uid, user.uid);
  assert.equal(run.calls.updatedProfiles.length, 1);
  assert.deepEqual(run.calls.updatedProfiles[0].profile, { displayName: 'Lesya Ukrainka' });

  const mismatchRun = loadAuthService({
    platform: 'ios',
    currentUser: { ...makeUser(['password']), uid: 'other-user' },
    appleCredential: { identityToken: 'apple-link-token' },
  });
  await assert.rejects(
    () => mismatchRun.runWithRuntimeMocks(() =>
      mismatchRun.service.signInWithAppleNative({ isLinking: true, user }),
    ),
    (error) => error.code === 'auth/user-mismatch',
  );
});
