const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const React = require('react');
const { act, create } = require('react-test-renderer');

global.IS_REACT_ACT_ENVIRONMENT = true;
global.__DEV__ = false;
const root = path.resolve(__dirname, '..');
const compiled = new Map();

function load(relative, mocks = {}) {
  const filename = path.resolve(root, relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = name => {
    if (name in mocks) return mocks[name];
    if (name.endsWith('/ui/AppButton')) return 'AppButton';
    if (name.endsWith('/ui/IconButton')) return 'IconButton';
    if (name.endsWith('/ui/AppTextInput')) return 'Input';
    if (!name.startsWith('.')) return original(name);
    const target = path.resolve(path.dirname(filename), name);
    const resolved = [target, target + '.js', target + '.jsx'].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
    return load(path.relative(root, resolved), mocks);
  };
  if (!compiled.has(filename)) compiled.set(filename, babel.transformFileSync(filename).code);
  mod._compile(compiled.get(filename), filename);
  return mod.exports;
}

const themes = load('src/config/themes.js').default;
const colors = themes.getColors('light', 'blue');
const flat = style => Object.assign({}, ...[].concat(style).flat(Infinity).filter(Boolean));
const byLabel = (type, label) => tree => tree.root.findAll(node => node.type === type && node.props.accessibilityLabel === label)[0];
const settle = () => act(async () => { await new Promise(resolve => setImmediate(resolve)); });

class AnimatedValue {
  setValue() {}
  stopAnimation() {}
  interpolate() { return 0; }
}
const animation = () => ({ start() {}, stop() {} });

function mountAuth(t, { onGuestLogin = () => {}, sendReset = async () => {}, signIn = async () => ({ user: { emailVerified: true } }), lang = 'uk', translate = key => key, os = 'android', reduceMotion = true } = {}) {
  const state = { guestEntries: 0, signIns: [], recorded: [], announcements: [], lang, layoutAnimations: 0 };
  const auth = { currentUser: null };
  const Component = load('src/auth/AuthScreen.jsx', {
    '../utils/appLog': require('../src/utils/appLog.js'),
    'react-native': {
      View: 'View', Text: 'Text', TouchableOpacity: 'Touchable', ScrollView: 'Scroll',
      StyleSheet: { create: value => value, absoluteFill: {}, hairlineWidth: 1 }, Platform: { OS: os, select: options => options[os] ?? options.default },
      LayoutAnimation: { configureNext() { state.layoutAnimations++; }, Types: { easeInEaseOut: 'e' }, Properties: { opacity: 'o' }, Presets: { easeInEaseOut: {} } },
      UIManager: {}, Easing: { inOut: value => value, out: value => value, sin: 1, quad: 1, exp: 1 },
      Animated: { Value: AnimatedValue, View: 'AnimatedView', ScrollView: 'Scroll', timing: animation, spring: animation, parallel: animation, sequence: animation, loop: animation },
      BackHandler: { addEventListener: () => ({ remove() {} }) },
      AccessibilityInfo: { announceForAccessibility: message => state.announcements.push(message) },
      PanResponder: { create: handlers => {
        state.swipe = handlers;
        return { panHandlers: { onStartShouldSetResponderCapture: handlers.onStartShouldSetPanResponderCapture } };
      } },
      Linking: { openURL: async () => {} },
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    'phosphor-react-native': new Proxy({}, { get: (_, key) => key }),
    'expo-status-bar': { StatusBar: 'StatusBar' },
    'firebase/auth': {
      signInWithEmailAndPassword: async (...args) => { state.signIns.push(args.slice(1)); return signIn(); },
      createUserWithEmailAndPassword: async () => ({ user: {} }), updateProfile: async () => {}, signOut: async () => {},
    },
    '../components/ui/GradientBackground': props => React.createElement('View', null, props.children),
    '../config/firebase': { auth },
    './components/SocialAuthButtons': 'Social',
    '../hooks/useAppTheme': () => ({ colors, colorScheme: 'light' }),
    '../hooks/useWindowClass': () => ({ width: 390, height: 844, windowClass: 'compact', isShort: false }),
    '../utils/scheduleWeekGrid': { buildWeekGrid: () => null },
    '../pages/Schedule/components/WeekGrid': 'WeekGrid',
    '../context/ScheduleProvider': { useScheduleData: () => ({ lang: state.lang, isLangLoading: false }) },
    '../components/ui/SignedOutHeader': Object.assign(props => React.createElement('Header', null, props.children), { SIGNED_OUT_HEADER_HEIGHT: 64 }),
    '../components/ui/EdgeGradientScrim': { __esModule: true, default: 'EdgeScrim', HEADER_FADE_EXTENT: 48 },
    '../hooks/useScrollEdgeBlur': () => null,
    '../hooks/useReducedMotionPreference': () => reduceMotion,
    '../utils/i18n': { t: translate },
    '../components/ui/KeyboardAvoidingView': 'Keyboard',
    '../components/ui/BlymLoader': 'Loader',
    '../components/ui/MorphingLoader': 'SmallLoader',
    '../components/privacy/TermsCheckbox': 'Terms',
    '../components/ui/PlanItWordmark': 'Wordmark',
    '../utils/authFlags': { setManualLogin() {} },
    '../utils/haptics': { triggerHaptic() {} },
    '../utils/legalDocumentLinks': { getLegalDocumentBrowserUrl: () => '' },
    '../services/legalAcceptanceService': { hasLegalAcceptance: async () => false, recordLegalAcceptance: async (_, scope) => { state.recorded.push(scope); } },
    '../services/shareService': {
      readSharedScheduleImport: async () => null, clearSharedScheduleImport: async () => {},
      prepareSharedScheduleImport: async () => ({}), normalizeShareCodeInput: value => value,
    },
    './accountEmailService': { requestEmailVerification: async () => {}, requestPasswordResetEmailForEmail: sendReset },
    './components/PasswordStrengthBar': 'Strength',
  }).default;
  const element = () => React.createElement(Component, { onGuestLogin: () => { state.guestEntries++; onGuestLogin(); }, navigation: {}, route: {} });
  let tree;
  return (async () => {
    await act(async () => {
      tree = create(element());
    });
    await settle();
    t.after(async () => act(async () => tree.unmount()));
    return {
      tree, state,
      setLang: async nextLang => {
        state.lang = nextLang;
        await act(async () => tree.update(element()));
      },
    };
  })();
}

test('welcome buttons are the shared primary, secondary and ghost buttons and still gate on the agreement', async t => {
  const { tree, state } = await mountAuth(t);
  const signIn = byLabel('AppButton', 'auth.signin.submit')(tree);
  const signUp = byLabel('AppButton', 'auth.signup.title')(tree);
  const guest = byLabel('AppButton', 'auth.welcome.guest_btn')(tree);

  assert.deepEqual([signIn.props.variant, signIn.props.size, signIn.props.fullWidth], [undefined, 'lg', true]);
  assert.deepEqual([signUp.props.variant, signUp.props.size, signUp.props.fullWidth], ['secondary', 'lg', true]);
  assert.deepEqual([guest.props.variant, guest.props.size], ['ghost', undefined]);
  for (const button of [signIn, signUp, guest]) {
    assert.equal(button.props.themeColors, colors);
    assert.equal(flat(button.props.style).opacity, 0.6, 'dimmed until the agreement is ticked');
    assert.equal(button.props.disabled, false, 'still pressable so the missing agreement is reported');
  }

  await act(async () => signIn.props.onPress());
  assert.equal(tree.root.findByType('Terms').props.error, 'auth.errors.accept_terms');
  await act(async () => guest.props.onPress());
  assert.equal(state.guestEntries, 0);
  assert.deepEqual(state.recorded, []);

  await act(async () => tree.root.findByType('Terms').props.onToggle());
  assert.equal(flat(byLabel('AppButton', 'auth.signin.submit')(tree).props.style).opacity, undefined);
  await act(async () => byLabel('AppButton', 'auth.welcome.guest_btn')(tree).props.onPress());
  assert.equal(state.guestEntries, 1);
  assert.deepEqual(state.recorded, ['guest']);
});

test('switching language updates visible terms and validation errors immediately', async t => {
  const ui = await mountAuth(t, { lang: 'en', translate: (key, currentLang) => `${currentLang}:${key}` });
  const guest = byLabel('AppButton', 'en:auth.welcome.guest_btn')(ui.tree);
  await act(async () => guest.props.onPress());
  assert.equal(ui.tree.root.findByType('Terms').props.error, 'en:auth.errors.accept_terms');

  await ui.setLang('uk');
  assert.equal(ui.tree.root.findByType('Terms').props.error, 'uk:auth.errors.accept_terms');
});

test('iOS puts sign in first and guest entry last, and announces the localized terms error', async t => {
  const { tree, state } = await mountAuth(t, { os: 'ios', translate: (key, lang) => `${lang}:${key}` });
  const buttons = tree.root.findAllByType('AppButton');
  assert.deepEqual(buttons.map(({ props }) => [props.accessibilityLabel, props.variant]), [
    ['uk:auth.signin.submit', undefined],
    ['uk:auth.signup.title', 'secondary'],
    ['uk:auth.welcome.guest_btn', 'ghost'],
  ]);
  const guest = buttons.at(-1);
  await act(async () => guest.props.onPress());
  assert.deepEqual(state.announcements, ['uk:auth.errors.accept_terms']);
  assert.equal(tree.root.findByType('Terms').props.error, state.announcements[0]);
  assert.equal(state.guestEntries, 0);
  assert.deepEqual(state.recorded, []);

  await act(async () => tree.root.findByType('Terms').props.onToggle());
  await act(async () => guest.props.onPress());
  assert.equal(state.guestEntries, 1);
  assert.deepEqual(state.recorded, ['guest']);
});

test('the native back swipe shares the form container and only claims a rightward edge drag', async t => {
  const { tree, state } = await mountAuth(t);
  await act(async () => tree.root.findByType('Terms').props.onToggle());
  await act(async () => byLabel('AppButton', 'auth.signin.submit')(tree).props.onPress());
  const swipe = state.swipe;
  const touch = pageX => ({ nativeEvent: { pageX } });
  const edge = touch(20);
  assert.ok(tree.root.findAll(node => node.type === 'View' && node.props.onStartShouldSetResponderCapture === swipe.onStartShouldSetPanResponderCapture)[0].findByType('Social'));
  assert.equal(swipe.onStartShouldSetPanResponder(), false);
  assert.equal(swipe.onStartShouldSetPanResponderCapture(edge), false);
  assert.equal(swipe.onMoveShouldSetPanResponder(edge, { dx: 12, dy: 0 }), false);
  assert.equal(swipe.onMoveShouldSetPanResponderCapture(edge, { dx: 25, dy: 20 }), false);
  assert.equal(swipe.onMoveShouldSetPanResponderCapture(edge, { dx: -25, dy: 0 }), false);
  const center = touch(180);
  swipe.onStartShouldSetPanResponderCapture(center);
  assert.equal(swipe.onMoveShouldSetPanResponderCapture(center, { dx: 40, dy: 0 }), false);
  swipe.onStartShouldSetPanResponderCapture(edge);
  assert.equal(swipe.onMoveShouldSetPanResponderCapture(edge, { dx: 25, dy: 4 }), true);
  await act(async () => swipe.onPanResponderRelease(edge, { dx: 55, dy: 5, vx: 0.7 }));
  assert.ok(byLabel('AppButton', 'auth.welcome.guest_btn')(tree));
});

test('web has no swipe handler, and reduced motion skips focus and blur layout animations', async t => {
  const { tree, state } = await mountAuth(t, { os: 'web' });
  await act(async () => tree.root.findByType('Terms').props.onToggle());
  await act(async () => byLabel('AppButton', 'auth.signin.submit')(tree).props.onPress());
  assert.equal(state.swipe, undefined);
  const emailInput = byLabel('Input', 'auth.fields.email')(tree);
  await act(async () => emailInput.props.onFocus());
  await act(async () => emailInput.props.onBlur());
  assert.equal(state.layoutAnimations, 0);
});

test('social auth consumes the web redirect once and delivers it to the latest callback', async t => {
  let resolveRedirect;
  const requests = [];
  const Component = load('src/auth/components/SocialAuthButtons.jsx', {
    'react-native': {
      View: 'View', Text: 'Text', TouchableOpacity: 'Touchable', StyleSheet: { create: value => value },
      Platform: { OS: 'web', select: options => options.web },
    },
    'expo-constants': {},
    'firebase/auth': {},
    '../../components/ui/BrandIcons': { AppleIcon: 'Apple', GoogleIcon: 'Google' },
    '../../hooks/useAppTheme': () => ({ colors, colorScheme: 'light' }),
    '../../context/AppDialogContext': { useAppDialog: () => ({}) },
    '../../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'en' }) },
    '../../components/ui/MorphingLoader': 'Loader',
    '../../config/firebase': { auth: {} },
    '../../utils/i18n': { t: key => key },
    '../../utils/authFlags': { setManualLogin() {} },
    '../../utils/haptics': { triggerHaptic() {} },
    '../authServices': { consumeWebAuthRedirect: (operation, isActive) => {
      requests.push({ operation, isActive });
      return new Promise(resolve => { resolveRedirect = resolve; });
    } },
    '../appleAuthUtils': { isCancelledSocialAuthError: () => false },
  }).default;
  const messages = [];
  const element = label => React.createElement(Component, { onAuthError: error => messages.push([label, error]) });
  let tree;
  await act(async () => { tree = create(element('before typing')); });
  t.after(() => act(async () => tree.unmount()));
  await act(async () => tree.update(element('after typing')));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].operation, 'sign-in');
  assert.equal(requests[0].isActive(), true);
  const error = new Error('redirect failed');
  await act(async () => resolveRedirect({ status: 'error', error }));
  assert.deepEqual(messages, [['after typing', error]]);
});

test('switching language during password reset verification keeps the current request', async t => {
  const navigation = { canGoBack: () => false, replace() {} };
  const route = { params: { oobCode: 'reset-code' } };
  const requests = [];
  let rejectVerification;
  let lang = 'en';
  const Component = load('src/auth/PasswordResetScreen.jsx', {
    '../hooks/useAppTheme': () => ({ colors, colorScheme: 'light' }),
    'react-native': { Text: 'Text', View: 'View', StyleSheet: { create: value => value } },
    '@react-navigation/native': { useNavigation: () => navigation, useRoute: () => route },
    '../context/ScheduleProvider': { useScheduleData: () => ({ lang }) },
    '../layouts/SettingsScreenLayout': props => React.createElement('Settings', null, props.children),
    '../utils/i18n': { t: (key, currentLang) => `${currentLang}:${key}` },
    './accountEmailService': {
      PASSWORD_ACTION_ADD: 'add',
      verifyPasswordResetRequest: code => {
        requests.push(code);
        return new Promise((resolve, reject) => { rejectVerification = reject; });
      },
    },
    './components/PasswordStrengthBar': 'Strength',
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Component)); });
  t.after(() => act(async () => tree.unmount()));
  lang = 'uk';
  await act(async () => tree.update(React.createElement(Component)));
  assert.deepEqual(requests, ['reset-code']);
  await act(async () => rejectVerification({ code: 'auth/network-request-failed' }));
  const error = tree.root.findAllByType('Text').find(node => node.props.accessibilityRole === 'alert');
  assert.equal(error.props.children, 'uk:auth.password_reset.failed');
  await act(async () => byLabel('AppButton', 'uk:common.retry')(tree).props.onPress());
  assert.deepEqual(requests, ['reset-code', 'reset-code']);
});

test('the sign-in form keeps the back and password buttons and shows request progress on the submit button', async t => {
  let release;
  const { tree, state } = await mountAuth(t, { signIn: () => new Promise(resolve => { release = () => resolve({ user: { emailVerified: true } }); }) });
  await act(async () => tree.root.findByType('Terms').props.onToggle());
  await act(async () => byLabel('AppButton', 'auth.signin.submit')(tree).props.onPress());

  const back = byLabel('IconButton', 'common.back')(tree);
  assert.equal(back.props.size, undefined, 'default 44 touch target');
  assert.equal(back.props.themeColors, colors);
  const eye = byLabel('IconButton', 'auth.fields.show_password')(tree);
  assert.equal(eye.props.haptic, 'selection');
  assert.equal(eye.props.accessibilityHint, 'auth.fields.password_visibility_hint');
  assert.equal(flat(eye.props.style).marginRight, -12);
  await act(async () => eye.props.onPress());
  assert.ok(byLabel('IconButton', 'auth.fields.hide_password')(tree));

  const submit = () => tree.root.findAll(node => node.type === 'AppButton' && node.props.accessibilityLabel === 'auth.signin.submit')[0];
  assert.deepEqual([submit().props.size, submit().props.fullWidth, submit().props.loading], ['lg', true, false]);
  await act(async () => submit().props.onPress());
  assert.deepEqual(state.signIns, [], 'empty fields are rejected before any request');
  const emailInput = tree.root.findAll(node => node.type === 'Input' && node.props.accessibilityLabel === 'auth.fields.email')[0];
  assert.equal(emailInput.props.accessibilityHint, 'auth.errors.email_required');
  assert.equal(flat(emailInput.parent.props.style).borderColor, colors.dangerColor);

  await act(async () => emailInput.props.onChangeText('person@example.com'));
  const passwordInput = tree.root.findAll(node => node.type === 'Input' && node.props.accessibilityLabel === 'auth.fields.password')[0];
  await act(async () => passwordInput.props.onChangeText('secret'));
  await act(async () => { submit().props.onPress(); });
  assert.equal(submit().props.loading, true);
  assert.deepEqual(state.signIns, [['person@example.com', 'secret']]);
  await act(async () => { release(); });
  assert.equal(submit().props.loading, false);
});

test('sending a password reset email shows the loader on its own link, not on the sign-in button', async t => {
  let release;
  const { tree } = await mountAuth(t, { sendReset: () => new Promise(resolve => { release = resolve; }) });
  await act(async () => tree.root.findByType('Terms').props.onToggle());
  await act(async () => byLabel('AppButton', 'auth.signin.submit')(tree).props.onPress());
  const emailInput = tree.root.findAll(node => node.type === 'Input' && node.props.accessibilityLabel === 'auth.fields.email')[0];
  await act(async () => emailInput.props.onChangeText('person@example.com'));
  const link = () => byLabel('Touchable', 'auth.signin.forgot_password')(tree);
  const submit = () => byLabel('AppButton', 'auth.signin.submit')(tree);
  await act(async () => { link().props.onPress(); });
  assert.equal(link().findAllByType('SmallLoader').length, 1);
  assert.equal(link().props.accessibilityState.busy, true);
  assert.deepEqual([submit().props.loading, submit().props.disabled], [false, true]);
  await act(async () => { release(); });
  assert.equal(link().findAllByType('SmallLoader').length, 0);
  assert.deepEqual([submit().props.loading, submit().props.disabled], [false, false]);
});

test('a failed sign-in is reported in the theme danger colors', async t => {
  const { tree } = await mountAuth(t, { signIn: async () => { throw Object.assign(new Error('no'), { code: 'auth/invalid-credential' }); } });
  await act(async () => tree.root.findByType('Terms').props.onToggle());
  await act(async () => byLabel('AppButton', 'auth.signin.submit')(tree).props.onPress());
  const email = tree.root.findAll(node => node.type === 'Input' && node.props.accessibilityLabel === 'auth.fields.email')[0];
  const password = tree.root.findAll(node => node.type === 'Input' && node.props.accessibilityLabel === 'auth.fields.password')[0];
  await act(async () => email.props.onChangeText('person@example.com'));
  await act(async () => password.props.onChangeText('secret'));
  await act(async () => byLabel('AppButton', 'auth.signin.submit')(tree).props.onPress());
  await settle();

  const alert = tree.root.findAll(node => node.type === 'View' && node.props.accessibilityRole === 'alert')[0];
  assert.equal(flat(alert.props.style).backgroundColor, colors.dangerSoft);
  const message = alert.findByType('Text');
  assert.equal(message.props.children, 'auth.errors.wrong_credentials');
  const logged = require('../src/utils/appLog.js').getLogEntries().at(-1);
  assert.equal(logged.level, 'error');
  assert.equal(logged.message, 'Auth sign-in failed {code: auth/invalid-credential}');
  assert.equal(flat(message.props.style).color, colors.dangerColor);
});

test('the password reset action is the shared primary button and keeps the recovery flow', async t => {
  const calls = [];
  const navigation = { canGoBack: () => true, goBack: () => calls.push('back'), replace() {} };
  const Component = load('src/auth/PasswordResetScreen.jsx', {
    '../hooks/useAppTheme': () => ({ colors, colorScheme: 'light' }),
    'react-native': { StyleSheet: { create: value => value }, Text: 'Text', View: 'View' },
    '@react-navigation/native': { useNavigation: () => navigation, useRoute: () => ({ params: { oobCode: 'code' } }) },
    '../context/ScheduleProvider': { useScheduleData: () => ({ global: { theme: ['light', 'blue'] }, lang: 'uk' }) },
    '../layouts/SettingsScreenLayout': props => React.createElement('Layout', null, props.children),
    '../utils/i18n': { t: key => key },
    './accountEmailService': {
      PASSWORD_ACTION_ADD: 'add', verifyPasswordResetRequest: async () => 'person@example.com',
      completePasswordReset: async (...args) => { calls.push(args); },
    },
    './components/PasswordStrengthBar': 'Strength',
  }).default;
  let tree;
  await act(async () => { tree = create(React.createElement(Component)); });
  await settle();
  t.after(async () => act(async () => tree.unmount()));
  const action = () => tree.root.findByType('AppButton');

  assert.deepEqual([action().props.label, action().props.size, action().props.fullWidth, action().props.loading], ['auth.password_reset.save_btn', 'lg', true, false]);
  assert.equal(action().props.themeColors.accentColor, colors.accentColor);
  const inputs = tree.root.findAllByType('Input');
  await act(async () => inputs[0].props.onChangeText('StrongPass1'));
  await act(async () => inputs[1].props.onChangeText('Different1'));
  await act(async () => action().props.onPress());
  assert.deepEqual(calls, []);
  const error = tree.root.findAll(node => node.type === 'Text' && node.props.accessibilityRole === 'alert')[0];
  assert.equal(flat(error.props.style).color, colors.dangerColor);

  await act(async () => tree.root.findAllByType('Input')[1].props.onChangeText('StrongPass1'));
  await act(async () => action().props.onPress());
  assert.deepEqual(calls, [['code', 'StrongPass1']]);
  assert.equal(action().props.label, 'common.done');
  await act(async () => action().props.onPress());
  assert.equal(calls.at(-1), 'back');
});

test('the weak level of the password strength bar follows the theme danger color', async t => {
  const policy = load('src/auth/passwordPolicy.js', { '../utils/i18n': { t: key => key } });
  assert.deepEqual(policy.getPasswordStrength('123456'), { width: '30%', color: '#ef4444' });
  assert.deepEqual(policy.getPasswordStrength('123456', '#123456'), { width: '30%', color: '#123456' });
  assert.deepEqual(policy.getPasswordStrength('StrongPass1!', '#123456'), { width: '100%', color: '#10b981' });

  const Bar = load('src/auth/components/PasswordStrengthBar.jsx', {
    'react-native': { StyleSheet: { create: value => value }, View: 'View' },
    '../../hooks/useAppTheme': () => ({ colors }),
    '../../utils/i18n': { t: key => key },
  }).default;
  const barColor = async password => {
    let tree;
    await act(async () => { tree = create(React.createElement(Bar, { password, isDark: false })); });
    t.after(async () => act(async () => tree.unmount()));
    return flat(tree.root.findAllByType('View')[1].props.style).backgroundColor;
  };
  assert.equal(await barColor('123456'), colors.dangerColor);
  assert.equal(await barColor('StrongPass1!'), '#10b981');
});

const parse = file => babel.parseSync(fs.readFileSync(path.join(root, file), 'utf8'), { configFile: false, babelrc: false, parserOpts: { plugins: ['jsx'] } });
const elements = (file, name) => {
  const found = [];
  babel.traverse(parse(file), {
    JSXOpeningElement({ node }) {
      if (node.name.name !== name) return;
      const source = fs.readFileSync(path.join(root, file), 'utf8');
      found.push(Object.fromEntries(node.attributes.filter(attribute => attribute.name).map(attribute => [
        attribute.name.name, attribute.value ? source.slice(attribute.value.start, attribute.value.end) : 'true',
      ])));
    },
  });
  return found;
};

test('onboarding navigation uses the shared buttons at the large control height', () => {
  const file = 'src/pages/Onboarding/OnboardingWizard.jsx';
  const [back] = elements(file, 'IconButton');
  assert.equal(back.size, '{CONTROL_HEIGHT.lg}', 'matches the 52px "Next" button');
  assert.equal(back.accessibilityLabel, "{t('common.back', lang)}");
  const buttons = elements(file, 'AppButton');
  const next = buttons.find(button => button.size === '"lg"' && button.disabled === '{isFinishing}');
  assert.equal(next.fullWidth, 'true');
  assert.equal(next.disabled, '{isFinishing}');
  assert.equal(buttons.some(button => button.variant === '"secondary"'), false, 'the Back/Next bar cannot be hidden');
});

test('entry screens keep text on accent colors and danger colors in the theme', () => {
  for (const file of ['src/auth/AuthScreen.jsx', 'src/auth/PasswordResetScreen.jsx', 'src/pages/Onboarding/OnboardingWizard.jsx', 'src/auth/components/PasswordStrengthBar.jsx']) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.doesNotMatch(source, /['"]#(?:fff|ffffff)['"]/i, `${file}: white text belongs to textOnAccent`);
    assert.doesNotMatch(source, /#(?:FF3B30|DC2626|EF4444|FF4444|FF453A|E5484D|FF6B6B|B91C1C)\b|239,\s?68,\s?68/i, `${file}: red belongs to the theme`);
  }
  assert.ok(elements('src/auth/AuthScreen.jsx', 'AppButton').length >= 5);
  assert.equal(elements('src/auth/PasswordResetScreen.jsx', 'AppButton').length, 4);
});
