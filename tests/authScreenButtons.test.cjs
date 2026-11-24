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

function mountAuth(t, { onGuestLogin = () => {}, signIn = async () => ({ user: { emailVerified: true } }) } = {}) {
  const state = { guestEntries: 0, signIns: [], recorded: [] };
  const auth = { currentUser: null };
  const Component = load('src/auth/AuthScreen.jsx', {
    'react-native': {
      View: 'View', Text: 'Text', TouchableOpacity: 'Touchable', KeyboardAvoidingView: 'Keyboard', ScrollView: 'Scroll',
      StyleSheet: { create: value => value, absoluteFill: {}, hairlineWidth: 1 }, Platform: { OS: 'android', select: options => options.android ?? options.default },
      LayoutAnimation: { configureNext() {}, Types: { easeInEaseOut: 'e' }, Properties: { opacity: 'o' }, Presets: { easeInEaseOut: {} } },
      UIManager: {}, Easing: { inOut: value => value, out: value => value, sin: 1, quad: 1, exp: 1 },
      Animated: { Value: AnimatedValue, View: 'AnimatedView', timing: animation, spring: animation, parallel: animation, sequence: animation, loop: animation },
      BackHandler: { addEventListener: () => ({ remove() {} }) }, PanResponder: { create: () => ({ panHandlers: {} }) }, Linking: { openURL: async () => {} },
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
    '../context/ScheduleProvider': { useScheduleData: () => ({ lang: 'uk', isLangLoading: false }) },
    '../components/ui/SignedOutHeader': props => React.createElement('Header', null, props.children),
    '../hooks/useReducedMotionPreference': () => true,
    '../utils/i18n': { t: key => key },
    '../components/ui/MorphingLoader': 'Loader',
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
    './accountEmailService': { requestEmailVerification: async () => {}, requestPasswordResetEmailForEmail: async () => {} },
    './components/PasswordStrengthBar': 'Strength',
  }).default;
  let tree;
  return (async () => {
    await act(async () => {
      tree = create(React.createElement(Component, { onGuestLogin: () => { state.guestEntries++; onGuestLogin(); }, navigation: {}, route: {} }));
    });
    await settle();
    t.after(async () => act(async () => tree.unmount()));
    return { tree, state };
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
  assert.equal(flat(message.props.style).color, colors.dangerColor);
});

test('the password reset action is the shared primary button and keeps the recovery flow', async t => {
  const calls = [];
  const navigation = { canGoBack: () => true, goBack: () => calls.push('back'), replace() {} };
  const Component = load('src/auth/PasswordResetScreen.jsx', {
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
  assert.equal(elements('src/auth/PasswordResetScreen.jsx', 'AppButton').length, 2);
});
