import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { 
  View, Text, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ScrollView, LayoutAnimation, UIManager,
  Animated, Easing, BackHandler, PanResponder, Linking, AccessibilityInfo
} from 'react-native';
import TextInput from '../components/ui/AppTextInput';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { 
  Planet, RocketLaunch, Compass, Fingerprint, IdentificationCard, ShieldCheck, 
  UserPlus, CalendarBlank, PencilSimple, EnvelopeOpen, PaperPlaneRight, CheckCircle,
  Eye, EyeClosed, ArrowLeft, User, EnvelopeSimple, LockKey, WarningCircle, DownloadSimple, X
} from 'phosphor-react-native';
import { StatusBar } from 'expo-status-bar';
import tinycolor from 'tinycolor2';
import { 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword, 
  updateProfile,
  signOut
} from 'firebase/auth';
import GradientBackground from '../components/ui/GradientBackground';
import EdgeGradientScrim, { HEADER_FADE_EXTENT } from '../components/ui/EdgeGradientScrim';
import AppButton from '../components/ui/AppButton';
import IconButton from '../components/ui/IconButton';

import { auth } from '../config/firebase';
import SocialAuthButtons from './components/SocialAuthButtons';
import useAppTheme from '../hooks/useAppTheme';
import { TYPE } from '../config/uiTokens';
import { isWindowAtLeast } from '../config/layoutMetrics';
import useWindowClass from '../hooks/useWindowClass';
import { useScheduleData } from '../context/ScheduleProvider';
import SignedOutHeader, { SIGNED_OUT_HEADER_HEIGHT } from '../components/ui/SignedOutHeader';
import useReducedMotionPreference from '../hooks/useReducedMotionPreference';
import useScrollEdgeBlur from '../hooks/useScrollEdgeBlur';
import { t } from '../utils/i18n';
import MorphingLoader from '../components/ui/MorphingLoader';
import TermsCheckbox from '../components/privacy/TermsCheckbox';
import PlanItWordmark from '../components/ui/PlanItWordmark';
import { setManualLogin } from '../utils/authFlags';
import { triggerHaptic } from '../utils/haptics';
import { getLegalDocumentBrowserUrl } from '../utils/legalDocumentLinks';
import { hasLegalAcceptance, recordLegalAcceptance } from '../services/legalAcceptanceService';
import { readSharedScheduleImport, clearSharedScheduleImport, prepareSharedScheduleImport, normalizeShareCodeInput } from '../services/shareService';
import {
  requestEmailVerification,
  requestPasswordResetEmailForEmail,
} from './accountEmailService';
import PasswordStrengthBar from './components/PasswordStrengthBar';
import {
  MAX_PASSWORD_LENGTH,
  getPasswordPolicyMessage,
  isPasswordAllowed,
} from './passwordPolicy';
import { getSocialAuthErrorKey } from './appleAuthUtils';

if (
  Platform.OS === 'android' && 
  UIManager.setLayoutAnimationEnabledExperimental && 
  global._IS_FABRIC !== true
) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const AUTH_LAYOUT_ANIMATION = {
  duration: 240,
  create: {
    type: LayoutAnimation.Types.easeInEaseOut,
    property: LayoutAnimation.Properties.opacity,
  },
  update: {
    type: LayoutAnimation.Types.easeInEaseOut,
  },
  delete: {
    type: LayoutAnimation.Types.easeInEaseOut,
    property: LayoutAnimation.Properties.opacity,
  },
};

const configureAuthLayoutAnimation = (reduceMotion = false) => {
  if (!reduceMotion) LayoutAnimation.configureNext(AUTH_LAYOUT_ANIMATION);
};

const getIconConfig = (vw, vh) => {
  const cx = (pct) => vw * pct - 140; 
  const cy = (pct) => vh * pct - 140;

  return {
    welcome: [
      { id: 0, IconComponent: Planet, x: cx(0.1), y: cy(0.15), scale: 1.1, rotate: -15, opacity: 0.05 },
      { id: 1, IconComponent: RocketLaunch, x: cx(0.85), y: cy(0.85), scale: 0.9, rotate: 45, opacity: 0.06 },
      { id: 2, IconComponent: Compass, x: cx(0.8), y: cy(0.2), scale: 0.7, rotate: 10, opacity: 0.04 },
    ],
    signin: [
      { id: 0, IconComponent: Fingerprint, x: cx(0.85), y: cy(0.15), scale: 1.2, rotate: 0, opacity: 0.05 },
      { id: 1, IconComponent: IdentificationCard, x: cx(0.15), y: cy(0.8), scale: 0.85, rotate: -20, opacity: 0.04 },
      { id: 2, IconComponent: ShieldCheck, x: cx(0.7), y: cy(0.85), scale: 0.75, rotate: 15, opacity: 0.06 },
    ],
    signup: [
      { id: 0, IconComponent: UserPlus, x: cx(0.25), y: cy(0.15), scale: 1.1, rotate: 15, opacity: 0.06 },
      { id: 1, IconComponent: CalendarBlank, x: cx(0.85), y: cy(0.5), scale: 0.9, rotate: -15, opacity: 0.05 },
      { id: 2, IconComponent: PencilSimple, x: cx(0.15), y: cy(0.85), scale: 0.85, rotate: 35, opacity: 0.04 },
    ],
    verify: [
      { id: 0, IconComponent: EnvelopeOpen, x: cx(0.15), y: cy(0.15), scale: 1.15, rotate: -15, opacity: 0.06 },
      { id: 1, IconComponent: PaperPlaneRight, x: cx(0.85), y: cy(0.25), scale: 0.9, rotate: 25, opacity: 0.05 },
      { id: 2, IconComponent: CheckCircle, x: cx(0.5), y: cy(0.85), scale: 0.95, rotate: 10, opacity: 0.04 },
    ]
  };
};

const getAuthPalettes = (isDark) => ({
  welcome: { secondary: isDark ? '#2a0f18' : '#f6e3e8', accent: isDark ? '#e2537a' : '#e895ab' },
  signin: { secondary: isDark ? '#0a1a33' : '#e1e9f7', accent: isDark ? '#2563eb' : '#6b9be8' },
  signup: { secondary: isDark ? '#06302c' : '#e2f1ef', accent: isDark ? '#14b8a6' : '#5eb8ad' },
  verify: { secondary: isDark ? '#2b1608' : '#f7e8dc', accent: isDark ? '#ea7a2f' : '#eba373' },
});

// The background runs from the base color at the top left to the view's color at the bottom right,
// so each edge fade takes the color the background has along that edge.
const getAuthEdgeColors = (currentView, baseColor, isDark) => {
  const palette = getAuthPalettes(isDark)[currentView] || getAuthPalettes(isDark).welcome;
  return {
    top: tinycolor.mix(baseColor, palette.secondary, 25).toHexString(),
    bottom: tinycolor.mix(tinycolor.mix(baseColor, palette.secondary, 75), palette.accent, isDark ? 7 : 4).toHexString(),
  };
};

const AnimatedGradientBackground = ({ currentView, colors, isDark }) => {
  const reduceMotion = useReducedMotionPreference();
  const useNativeDriver = Platform.OS !== 'web';
  const welcomeOpacity = useRef(new Animated.Value(currentView === 'welcome' ? 1 : 0)).current;
  const signinOpacity = useRef(new Animated.Value(currentView === 'signin' ? 1 : 0)).current;
  const signupOpacity = useRef(new Animated.Value(currentView === 'signup' ? 1 : 0)).current;
  const verifyOpacity = useRef(new Animated.Value(currentView === 'verify' ? 1 : 0)).current;

  useEffect(() => {
    const animation = Animated.parallel([
      Animated.timing(welcomeOpacity, { toValue: currentView === 'welcome' ? 1 : 0, duration: reduceMotion ? 0 : 240, useNativeDriver }),
      Animated.timing(signinOpacity, { toValue: currentView === 'signin' ? 1 : 0, duration: reduceMotion ? 0 : 240, useNativeDriver }),
      Animated.timing(signupOpacity, { toValue: currentView === 'signup' ? 1 : 0, duration: reduceMotion ? 0 : 240, useNativeDriver }),
      Animated.timing(verifyOpacity, { toValue: currentView === 'verify' ? 1 : 0, duration: reduceMotion ? 0 : 240, useNativeDriver }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [currentView, reduceMotion, signinOpacity, signupOpacity, useNativeDriver, verifyOpacity, welcomeOpacity]);

  const baseColor = colors.backgroundColor;
  const palettes = getAuthPalettes(isDark);

  const renderLayer = (opacityAnim, palette) => (
    <GradientBackground
      component={Animated.View}
      colors={[baseColor, palette.secondary]}
      angle={45}
      fallbackColor={baseColor}
      style={[StyleSheet.absoluteFill, { opacity: opacityAnim }]}
      pointerEvents="none"
    >
      <GradientBackground
        component={Animated.View}
        colors={['transparent', palette.accent]}
        angle={135}
        gradientOpacity={isDark ? 0.22 : 0.12}
        fallbackColor="transparent"
        style={[StyleSheet.absoluteFill, { opacity: 0.65 }]}
        pointerEvents="none"
      />
    </GradientBackground>
  );

  return (
    <View style={StyleSheet.absoluteFill}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: baseColor }]} />
      {renderLayer(welcomeOpacity, palettes.welcome)}
      {renderLayer(signinOpacity, palettes.signin)}
      {renderLayer(signupOpacity, palettes.signup)}
      {renderLayer(verifyOpacity, palettes.verify)}
    </View>
  );
};

const AnimatedIconSlot = ({ targetConfig, isDark }) => {
  const reduceMotion = useReducedMotionPreference();
  const animX = useRef(new Animated.Value(targetConfig.x)).current;
  const animY = useRef(new Animated.Value(targetConfig.y)).current;
  const animScale = useRef(new Animated.Value(targetConfig.scale)).current;
  const animRotate = useRef(new Animated.Value(targetConfig.rotate)).current;
  const animOpacity = useRef(new Animated.Value(targetConfig.opacity)).current;
  
  const fadeAnim = useRef(new Animated.Value(1)).current;
  const [ActiveIcon, setActiveIcon] = useState(() => targetConfig.IconComponent);
  const activeIconRef = useRef(targetConfig.IconComponent);
  const useNativeDriver = Platform.OS !== 'web';

  useEffect(() => {
    if (reduceMotion) {
      activeIconRef.current = targetConfig.IconComponent;
      setActiveIcon(() => targetConfig.IconComponent);
      animX.setValue(targetConfig.x);
      animY.setValue(targetConfig.y);
      animScale.setValue(targetConfig.scale);
      animRotate.setValue(targetConfig.rotate);
      animOpacity.setValue(targetConfig.opacity);
      fadeAnim.setValue(1);
      return undefined;
    }
    let cancelled = false;
    let fadeOutAnim = null;
    let fadeInAnim = null;
    if (activeIconRef.current !== targetConfig.IconComponent) {
      fadeOutAnim = Animated.timing(fadeAnim, { toValue: 0, duration: 150, useNativeDriver });
      fadeOutAnim.start(({ finished }) => {
        if (cancelled || !finished) return;
        activeIconRef.current = targetConfig.IconComponent;
        setActiveIcon(() => targetConfig.IconComponent);
        fadeInAnim = Animated.timing(fadeAnim, { toValue: 1, duration: 250, useNativeDriver });
        fadeInAnim.start();
      });
    }

    const moveAnim = Animated.parallel([
      Animated.spring(animX, { toValue: targetConfig.x, friction: 8, tension: 25, useNativeDriver }),
      Animated.spring(animY, { toValue: targetConfig.y, friction: 8, tension: 25, useNativeDriver }),
      Animated.spring(animScale, { toValue: targetConfig.scale, friction: 8, tension: 35, useNativeDriver }),
      Animated.timing(animRotate, { toValue: targetConfig.rotate, duration: 280, easing: Easing.out(Easing.exp), useNativeDriver }),
      Animated.timing(animOpacity, { toValue: targetConfig.opacity, duration: 220, useNativeDriver }),
    ]);
    moveAnim.start();
    return () => {
      cancelled = true;
      fadeOutAnim?.stop();
      fadeInAnim?.stop();
      moveAnim.stop();
    };
  }, [animOpacity, animRotate, animScale, animX, animY, fadeAnim, reduceMotion, targetConfig, useNativeDriver]);

  const spin = animRotate.interpolate({ inputRange: [-360, 360], outputRange: ['-360deg', '360deg'] });

  return (
    <Animated.View style={[styles.backgroundIconWrapper, { transform: [{ translateX: animX }, { translateY: animY }, { scale: animScale }, { rotate: spin }], opacity: animOpacity }]}>
      <Animated.View style={{ opacity: fadeAnim }}>
        {ActiveIcon && <ActiveIcon size={280} color={isDark ? 'rgba(255,255,255,0.7)' : 'rgba(0,0,0,0.6)'} weight="regular" />}
      </Animated.View>
    </Animated.View>
  );
};

const InputField = ({
  ref,
  InputIcon,
  placeholder,
  accessibilityLabel,
  secureTextEntry,
  value,
  onChangeText,
  isPasswordButton,
  isPasswordVisible,
  setIsPasswordVisible,
  passwordToggleLabel,
  passwordToggleHint,
  autoCapitalize="none",
  keyboardType="default",
  autoComplete,
  textContentType,
  maxLength,
  returnKeyType,
  onSubmitEditing,
  error,
  hint,
  children,
  colors,
  isDark,
  reduceMotion,
}) => {
  const [isFocused, setIsFocused] = useState(false);
  const iconColor = error ? colors.dangerColor : isFocused ? colors.accentColor : colors.textColor2;

  return (
    <View>
      <View style={[
        styles.inputContainer,
        {
          backgroundColor: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(0, 0, 0, 0.02)',
          borderColor: error ? colors.dangerColor : isFocused ? colors.accentColor : (isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.08)')
        }
      ]}>
        {InputIcon && <InputIcon size={20} color={iconColor} style={styles.inputIcon} weight={isFocused ? "fill" : "regular"} />}
        <TextInput
          ref={ref}
          accessibilityLabel={accessibilityLabel || placeholder}
          accessibilityHint={error || hint}
          style={[styles.input, { color: colors.textColor }]}
          placeholder={placeholder}
          placeholderTextColor={colors.textColor2}
          secureTextEntry={secureTextEntry}
          autoCorrect={!secureTextEntry && keyboardType !== 'email-address'}
          spellCheck={!secureTextEntry && keyboardType !== 'email-address'}
          value={value}
          onChangeText={onChangeText}
          autoCapitalize={autoCapitalize}
          keyboardType={keyboardType}
          autoComplete={autoComplete}
          textContentType={textContentType}
          maxLength={maxLength}
          returnKeyType={returnKeyType}
          submitBehavior={returnKeyType === 'next' ? 'submit' : 'blurAndSubmit'}
          onSubmitEditing={onSubmitEditing}
          onFocus={() => {
            if (!reduceMotion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
            setIsFocused(true);
          }}
          onBlur={() => {
            if (!reduceMotion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
            setIsFocused(false);
          }}
        />
        {isPasswordButton && (
          <IconButton
            icon={isPasswordVisible ? EyeClosed : Eye}
            iconSize={22}
            iconColor={colors.textColor2}
            themeColors={colors}
            accessibilityLabel={passwordToggleLabel}
            accessibilityHint={passwordToggleHint}
            haptic="selection"
            onPress={() => setIsPasswordVisible(!isPasswordVisible)}
            style={styles.eyeButton}
          />
        )}
      </View>
      {children}
      {error ? (
        <Text accessibilityLiveRegion="polite" style={[styles.fieldError, { color: colors.dangerColor }]}>{error}</Text>
      ) : hint ? (
        <Text style={[styles.fieldHint, { color: colors.textColor2 }]}>{hint}</Text>
      ) : null}
    </View>
  );
};

const AuthMorphingLoader = ({ compact }) => {
  const reduceMotion = useReducedMotionPreference();
  const targetScale = compact ? 0.58 : 1;
  const scale = useRef(new Animated.Value(targetScale)).current;
  const opacity = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const useNativeDriver = Platform.OS !== 'web';

  useEffect(() => {
    if (reduceMotion) {
      scale.setValue(targetScale);
      opacity.setValue(1);
      return undefined;
    }
    const animation = Animated.parallel([
      Animated.spring(scale, {
        toValue: targetScale,
        friction: 9,
        tension: 72,
        useNativeDriver,
      }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: 180,
        easing: Easing.out(Easing.quad),
        useNativeDriver,
      }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [opacity, reduceMotion, scale, targetScale, useNativeDriver]);

  return (
    <Animated.View style={[styles.authLoaderMotion, { opacity, transform: [{ scale }] }]}>
      <MorphingLoader size={70} />
    </Animated.View>
  );
};

const PendingImportNotice = ({ following, colors, lang, onBack, onSkip, disabled }) => (
  <View style={[styles.importNotice, { backgroundColor: colors.accentColorLight, borderColor: colors.accentColor + '33' }]}>
    <View style={[styles.importNoticeIcon, { backgroundColor: colors.accentColor }]}>
      <DownloadSimple size={16} weight="bold" color={colors.textOnAccent} />
    </View>
    <View style={styles.importNoticeBody}>
      <Text style={[styles.importNoticeText, { color: colors.textColor }]}>{t(following ? 'share.follow_session' : 'share.auth_continue_hint', lang)}</Text>
      <View style={styles.importNoticeActions}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ disabled }} aria-disabled={disabled}
          disabled={disabled}
          hitSlop={8}
          onPress={onBack}
          style={styles.importNoticeAction}
        >
          <ArrowLeft size={16} weight="bold" color={colors.accentTextColor} style={styles.importNoticeActionIcon} />
          <Text style={[styles.importNoticeActionText, { color: colors.accentTextColor }]}>{t('share.back_to_preview', lang)}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ disabled }} aria-disabled={disabled}
          disabled={disabled}
          hitSlop={8}
          onPress={onSkip}
          style={styles.importNoticeAction}
        >
          <X size={16} weight="bold" color={colors.dangerColor} style={styles.importNoticeActionIcon} />
          <Text style={[styles.importNoticeActionText, { color: colors.dangerColor }]}>{t(following ? 'common.skip' : 'share.skip_copy', lang)}</Text>
        </TouchableOpacity>
      </View>
    </View>
  </View>
);

const FormErrorBox = ({ message, colors, style }) => (
  <View
    accessibilityRole="alert"
    accessibilityLiveRegion="assertive"
    style={[styles.errorBox, { backgroundColor: colors.dangerSoft, borderColor: colors.dangerColor + '4D' }, style]}>
    <WarningCircle size={20} color={colors.dangerColor} weight="fill" />
    <Text style={[styles.errorText, { color: colors.dangerColor }]}>{message}</Text>
  </View>
);

const WelcomeContent = ({ onNavigate, colors, lang, onGuestLogin, acceptedTerms, onToggleTerms, onTermsMissing, termsRef, termsError, isDark, formError, onOpenLegalDocument, busy, notice, wide }) => {
  const checkTerms = (action) => {
    if (!acceptedTerms) {
      onTermsMissing();
      return;
    }
    action();
  };

  return (
    <View style={[styles.contentBlock, wide && styles.wideWelcome]}>
      <View style={[styles.welcomeHeader, wide && styles.wideWelcomeHeader]}>
        <PlanItWordmark fontSize={52} color={colors.textColor} isDark={isDark} style={styles.welcomeTitle} />
        <Text style={[styles.welcomeSubtitle, { color: colors.textColor2 }]}>{t('auth.welcome.subtitle', lang)}</Text>
      </View>
      <View style={[styles.glassCard, { backgroundColor: isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(255, 255, 255, 0.4)', borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)' }]}>
        {notice}
        {formError ? <FormErrorBox message={formError} colors={colors} style={{ marginBottom: 16 }} /> : null}

        {/* The buttons stay dimmed until this is ticked, so it comes first. */}
        <View style={{ marginBottom: 16 }}>
          <TermsCheckbox ref={termsRef} disabled={busy} acceptedTerms={acceptedTerms} onToggle={onToggleTerms} error={termsError} colors={colors} lang={lang} onOpenDocument={onOpenLegalDocument} />
        </View>
        {/* Dimmed rather than disabled: pressing before the terms are ticked still reports the missing agreement. */}
        <AppButton
          label={t('auth.signin.submit', lang)}
          accessibilityLabel={t('auth.signin.submit', lang)}
          themeColors={colors}
          size="lg"
          fullWidth
          disabled={busy}
          style={!acceptedTerms && styles.dimmed}
          onPress={() => checkTerms(() => onNavigate('signin'))}
        />
        <AppButton
          label={t('auth.signup.title', lang)}
          accessibilityLabel={t('auth.signup.title', lang)}
          variant="secondary"
          themeColors={colors}
          size="lg"
          fullWidth
          disabled={busy}
          style={[styles.secondaryAction, !acceptedTerms && styles.dimmed]}
          onPress={() => checkTerms(() => onNavigate('signup'))}
        />
        <AppButton
          label={t('auth.welcome.guest_btn', lang)}
          accessibilityLabel={t('auth.welcome.guest_btn', lang)}
          variant="ghost"
          themeColors={colors}
          fullWidth
          disabled={busy}
          style={[styles.guestAction, !acceptedTerms && styles.dimmed]}
          onPress={() => checkTerms(onGuestLogin)}
        />
      </View>
    </View>
  );
};

const AuthScreen = ({ onGuestLogin, onReturnToGuest, navigation, route }) => {
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotionPreference();
  const { width: vw, height: vh, windowClass, supportsWideLayout } = useWindowClass();
  const { lang, isLangLoading, global: globalSettings } = useScheduleData();
  const edges = useScrollEdgeBlur({ enabled: globalSettings?.blur !== false });
  const Scroll = Platform.OS === 'ios' ? Animated.ScrollView : ScrollView;
  const { colors, colorScheme } = useAppTheme();
  const isDark = colorScheme === 'dark';
  
  const [currentView, setCurrentView] = useState(() => {
    if (auth.currentUser && !auth.currentUser.emailVerified) return 'verify';
    return 'welcome';
  }); 

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [isPasswordVisible, setIsPasswordVisible] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  // A guest already accepted these document versions on this device, so signing in starts with them accepted.
  useEffect(() => {
    if (!onReturnToGuest) return undefined;
    let active = true;
    hasLegalAcceptance('guest').then(accepted => { if (active && accepted) setAcceptedTerms(true); }).catch(() => {});
    return () => { active = false; };
  }, [onReturnToGuest]);
  const [pendingImport, setPendingImport] = useState(null);
  const [entryBusy, setEntryBusy] = useState(false);
  const entryBusyRef = useRef(false);
  const [isLoading, setIsLoading] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [passwordResetCooldown, setPasswordResetCooldown] = useState(0);
  
  const [formError, setFormError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [successMessage, setSuccessMessage] = useState('');
  const currentViewRef = useRef(currentView);
  currentViewRef.current = currentView;
  const shareParam = route?.params?.share;
  useEffect(() => {
    let active = true;
    (async () => {
      const stored = await readSharedScheduleImport();
      let linkedCode = null;
      try { if (shareParam) linkedCode = normalizeShareCodeInput(shareParam); } catch {}
      // The link keeps the share code, so the continuation survives cleared storage or a new tab.
      const intent = linkedCode && (stored?.code !== linkedCode || stored.stage !== 'auth')
        ? await prepareSharedScheduleImport(linkedCode, { stage: 'auth', scope: null })
        : stored;
      if (!active || intent?.stage !== 'auth') return;
      setPendingImport(intent);
      const accepted = await hasLegalAcceptance('entry');
      if (!active) return;
      setAcceptedTerms(accepted);
      if (!auth.currentUser || auth.currentUser.emailVerified) setCurrentView(intent.authView === 'signup' ? 'signup' : 'signin');
    })().catch(() => { if (active) setFormError('common.action_failed'); });
    return () => { active = false; };
  }, [shareParam]);

  const beforeAuth = async (scope = 'entry') => {
    if (!acceptedTerms) { handleTermsMissing(); return false; }
    try { await recordLegalAcceptance(lang, scope); return true; }
    catch { setFormError('common.action_failed'); return false; }
  };
  const enterGuest = async () => {
    if (entryBusyRef.current) return;
    entryBusyRef.current = true;
    setEntryBusy(true);
    try {
      if (!await beforeAuth('guest')) return;
      if (pendingImport?.follow) await clearSharedScheduleImport(pendingImport.copyId);
      else if (pendingImport) await prepareSharedScheduleImport(pendingImport.code, { stage: 'ready', scope: 'guest' });
      (onReturnToGuest || onGuestLogin)?.();
    } catch { setFormError('common.action_failed'); }
    finally { entryBusyRef.current = false; setEntryBusy(false); }
  };
  const cancelImport = async () => {
    try {
      await clearSharedScheduleImport(pendingImport.copyId);
      navigation.navigate('SharedSchedule', { code: pendingImport.code });
    } catch { setFormError('common.action_failed'); }
  };
  const skipImport = async () => {
    try {
      await clearSharedScheduleImport(pendingImport.copyId);
      configureAuthLayoutAnimation(reduceMotion);
      setPendingImport(null);
      navigation?.setParams?.({ share: undefined });
    } catch { setFormError('common.action_failed'); }
  };
  useEffect(() => navigation?.addListener?.('beforeRemove', event => {
    if (pendingImport && ['POP', 'GO_BACK'].includes(event.data.action.type)) clearSharedScheduleImport(pendingImport.copyId).catch(console.error);
  }), [navigation, pendingImport]);
  const fieldRefs = {
    name: useRef(null),
    email: useRef(null),
    password: useRef(null),
  };
  const termsRef = useRef(null);

  const validateEmail = (emailText) => {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailText);
  };

  const clearMessages = () => {
    setFormError('');
    setSuccessMessage('');
  };

  const clearFieldError = (field) => {
    if (fieldErrors[field]) setFieldErrors((prev) => ({ ...prev, [field]: '' }));
  };

  const showFieldErrors = (errors) => {
    triggerHaptic("warning");
    configureAuthLayoutAnimation(reduceMotion);
    clearMessages();
    setFieldErrors(errors);
    const firstInvalidField = ['name', 'email', 'password'].find((field) => errors[field]);
    if (firstInvalidField) {
      fieldRefs[firstInvalidField].current?.focus();
    } else if (errors.terms) {
      if (Platform.OS === 'web') termsRef.current?.focus();
      if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(t(errors.terms, lang));
    }
  };

  const handleTextChange = (field, setter) => (text) => {
    setter(text);
    clearFieldError(field);
    if (formError || successMessage) clearMessages();
  };

  const handleToggleTerms = () => {
    setAcceptedTerms((accepted) => !accepted);
    clearFieldError('terms');
    setFormError('');
  };

  const handleTermsMissing = () => showFieldErrors({ terms: 'auth.errors.accept_terms' });

  const handleNavigate = (view) => {
    triggerHaptic(view === 'welcome' ? "navigateBack" : "navigation");
    configureAuthLayoutAnimation(reduceMotion);
    clearMessages();
    setFieldErrors({});
    setCurrentView(view);
  };
  const navigateRef = useRef(handleNavigate);
  navigateRef.current = handleNavigate;

  const openLegalDocument = (documentType) => {
    if (Platform.OS === 'web') {
      Linking.openURL(getLegalDocumentBrowserUrl(documentType, lang)).catch(() => {
        setFormError('settings.about_screen.link_open_failed');
      });
      return;
    }

    navigation?.navigate?.('LegalDocument', { documentType, lang });
  };

  useEffect(() => {
    const backAction = () => {
      if (currentView === 'verify') return true;
      if (currentView !== 'welcome') {
        handleNavigate('welcome');
        return true; 
      }
      if (pendingImport) { cancelImport(); return true; }
      return false;
    };
    const backHandler = BackHandler.addEventListener('hardwareBackPress', backAction);
    return () => backHandler.remove();
  }, [currentView, pendingImport]);

  useEffect(() => {
    let interval;
    let active = true;
    let checking = false;
    if (currentView === 'verify') {
      interval = setInterval(async () => {
        const verifyingUser = auth.currentUser;
        if (!active || checking || !verifyingUser) return;
        checking = true;
        try {
          await verifyingUser.reload();
          if (!active || auth.currentUser?.uid !== verifyingUser.uid) return;
          setFormError('');
          if (verifyingUser.emailVerified) {
            setManualLogin(true);
            await verifyingUser.getIdToken(true);
            clearInterval(interval);
          }
        } catch {
          if (active) {
            setManualLogin(false);
            setFormError('common.action_failed');
          }
        } finally {
          checking = false;
        }
      }, 4000);
    }
    return () => { active = false; clearInterval(interval); };
  }, [currentView, lang]);

  useEffect(() => {
    let timer;
    if (resendCooldown > 0) {
      timer = setTimeout(() => setResendCooldown(resendCooldown - 1), 1000);
    }
    return () => clearTimeout(timer);
  }, [resendCooldown]);

  useEffect(() => {
    if (passwordResetCooldown <= 0) return undefined;
    const timer = setTimeout(
      () => setPasswordResetCooldown((seconds) => Math.max(0, seconds - 1)),
      1000,
    );
    return () => clearTimeout(timer);
  }, [passwordResetCooldown]);

  const edgeSwipeHandlers = useMemo(() => {
    if (Platform.OS === 'web') return undefined;
    let startX;
    const canStartSwipe = (_, { dx, dy }) => (
      startX <= insets.left + 45 && dx > 12 && Math.abs(dx) > Math.abs(dy) * 1.5
    );
    return PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onStartShouldSetPanResponderCapture: ({ nativeEvent }) => {
        startX = nativeEvent.pageX;
        return false;
      },
      onMoveShouldSetPanResponder: canStartSwipe,
      onMoveShouldSetPanResponderCapture: canStartSwipe,
      onPanResponderRelease: (evt, gestureState) => {
        if (canStartSwipe(evt, gestureState) && (gestureState.dx > 45 || gestureState.vx > 0.5)) {
          if (currentViewRef.current !== 'verify') navigateRef.current('welcome');
        }
      },
    }).panHandlers;
  }, [insets.left]);

  const getFormErrors = (isSignUp) => {
    const errors = {};
    const trimmedEmail = email.trim();

    if (isSignUp && !name.trim()) errors.name = 'auth.errors.name_required';
    if (!trimmedEmail) errors.email = 'auth.errors.email_required';
    else if (!validateEmail(trimmedEmail)) errors.email = 'auth.errors.invalid_email';
    if (!password) errors.password = 'auth.errors.password_required';
    else if (isSignUp && !isPasswordAllowed(password)) errors.password = 'auth.password_requirements';
    if (!acceptedTerms) errors.terms = 'auth.errors.accept_terms';

    return errors;
  };

  const handleSignIn = async () => {
    if (isLoading) return;
    const errors = getFormErrors(false);
    if (Object.keys(errors).length) return showFieldErrors(errors);

    configureAuthLayoutAnimation(reduceMotion);
    setFieldErrors({});
    setIsLoading(true);
    try {
      if (!await beforeAuth()) return;
      setManualLogin(true);
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      triggerHaptic("success");
      if (!cred.user.emailVerified) {
        handleNavigate('verify');
      }
    } catch (error) {
      triggerHaptic("error");
      setManualLogin(false);
      let errorKey = 'auth.errors.wrong_credentials';
      if (error.code === 'auth/too-many-requests') errorKey = 'auth.errors.too_many_requests';
      if (error.code === 'auth/network-request-failed') errorKey = 'auth.errors.network_failed';
      setFormError(errorKey);
    } finally {
      configureAuthLayoutAnimation(reduceMotion);
      setIsLoading(false);
    }
  };

  const handleSignUp = async () => {
    if (isLoading) return;
    const errors = getFormErrors(true);
    if (Object.keys(errors).length) return showFieldErrors(errors);

    configureAuthLayoutAnimation(reduceMotion);
    setFieldErrors({});
    setIsLoading(true);
    try {
      if (!await beforeAuth()) return;
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      await updateProfile(cred.user, { displayName: name.trim() });
      handleNavigate('verify');
      await requestEmailVerification({ user: cred.user, lang });
      setResendCooldown(60);
      triggerHaptic("success");
    } catch (error) {
      if (error.code === 'auth/email-already-in-use') {
        return showFieldErrors({ email: 'auth.errors.email_in_use' });
      }
      if (error.code === 'auth/invalid-email') {
        return showFieldErrors({ email: 'auth.errors.invalid_email' });
      }
      if (error.code === 'auth/weak-password') {
        return showFieldErrors({ password: 'auth.password_requirements' });
      }
      triggerHaptic("error");
      let errorKey = 'auth.errors.signup_failed';
      if (error.code === 'auth/network-request-failed') errorKey = 'auth.errors.network_failed';
      if (error.code?.startsWith('account-email/')) errorKey = 'common.action_failed';
      if (error.code === 'account-email/too-many-requests') {
        setResendCooldown(60);
        errorKey = 'auth.errors.too_many_requests';
      }
      setFormError(errorKey);
    } finally {
      configureAuthLayoutAnimation(reduceMotion);
      setIsLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    const trimmedEmail = email.trim();
    if (passwordResetCooldown > 0 || isLoading) {
      return;
    }
    if (!trimmedEmail) {
      showFieldErrors({ email: 'auth.forgot_password.req_email' });
      return;
    }
    if (!validateEmail(trimmedEmail)) {
      showFieldErrors({ email: 'auth.errors.invalid_email' });
      return;
    }

    setIsLoading(true);
    setFormError('');
    setSuccessMessage('');
    try {
      await requestPasswordResetEmailForEmail({ email: trimmedEmail, lang });
      triggerHaptic("success");
      setPasswordResetCooldown(60);
      setSuccessMessage('auth.forgot_password.success_msg');
    } catch (error) {
      if (error.code === 'account-email/invalid-email') {
        showFieldErrors({ email: 'auth.errors.invalid_email' });
        return;
      }
      triggerHaptic("error");
      const isRateLimited = error.code === 'account-email/too-many-requests';
      if (isRateLimited) {
        setPasswordResetCooldown(60);
      }
      setFormError(isRateLimited ? 'auth.errors.too_many_requests' : 'auth.errors.reset_failed');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSocialAuthError = useCallback((error) => {
    const errorKey = getSocialAuthErrorKey(error);
    if (!errorKey) return;
    setFormError(errorKey);
  }, []);

  const handleCancelVerification = async () => {
    if (isLoading) return;
    setIsLoading(true);
    triggerHaptic("warning");
    try {
      if (auth.currentUser) {
        await signOut(auth);
      }
      handleNavigate('welcome');
      setEmail('');
      setPassword('');
      setName('');
      setFormError('');
      setSuccessMessage('');
    } catch {
      setFormError('common.action_failed');
    } finally {
      setIsLoading(false);
    }
  };

  const handleResendEmail = async () => {
    if (resendCooldown > 0 || isLoading) {
      triggerHaptic("warning");
      return;
    }
    if (auth.currentUser) {
      setIsLoading(true);
      setFormError('');
      try {
        await requestEmailVerification({ user: auth.currentUser, lang });
        triggerHaptic("success");
        setResendCooldown(60);
      } catch (error) {
        triggerHaptic("error");
        if (error.code === 'account-email/too-many-requests') {
          setResendCooldown(60);
        }
        setFormError(error.code === 'account-email/too-many-requests'
          ? 'auth.errors.too_many_requests'
          : 'common.action_failed');
      } finally {
        setIsLoading(false);
      }
    }
  };

  const resolveMessage = (key) => {
    if (!key) return '';
    if (key === 'auth.password_requirements') return getPasswordPolicyMessage(lang);
    return t(key, lang);
  };
  const resolvedFormError = resolveMessage(formError);
  const resolvedSuccessMessage = resolveMessage(successMessage);
  const resolvedFieldErrors = {
    name: resolveMessage(fieldErrors.name),
    email: resolveMessage(fieldErrors.email),
    password: resolveMessage(fieldErrors.password),
    terms: resolveMessage(fieldErrors.terms),
  };

  const currentConfigs = getIconConfig(vw, vh)[currentView] || getIconConfig(vw, vh).welcome;
  const statusBar = <StatusBar style={isDark ? 'light' : 'dark'} />;
  const importNotice = pendingImport ? (
    <PendingImportNotice following={pendingImport.follow} colors={colors} lang={lang} onBack={cancelImport} onSkip={skipImport} disabled={isLoading || entryBusy} />
  ) : null;

  const renderFormElements = () => {
    const elements = [];

    if (currentView === 'verify') {
      elements.push(
        <View key="loader" style={styles.verifyLoaderContainer}>
          <AuthMorphingLoader compact={false} />
        </View>
      );
      elements.push(
        <View key="verifyText" style={styles.verifyTextContainer}>
          <Text style={[styles.formTitle, { color: colors.textColor, textAlign: 'center', fontSize: 24, lineHeight: 30 }]}>
            {t('auth.verify.title', lang)}
          </Text>
          <Text style={[styles.formSubtitle, { color: colors.textColor2, textAlign: 'center', marginTop: 16, lineHeight: 24 }]}>
            {t('auth.verify.subtitle', lang, { email: email || auth.currentUser?.email || '' })}
          </Text>
          
          <View style={[styles.spamBox, { backgroundColor: isDark ? 'rgba(245, 158, 11, 0.1)' : 'rgba(245, 158, 11, 0.15)', borderColor: 'rgba(245, 158, 11, 0.3)' }]}>
            <WarningCircle size={24} color={isDark ? '#fbbf24' : '#d97706'} weight="fill" />
            <Text style={[styles.spamText, { color: isDark ? '#fbbf24' : '#d97706' }]}>
              {t('auth.verify.spam_warning', lang)}
            </Text>
          </View>

          <AppButton
            label={resendCooldown > 0 ? t('auth.verify.resend_wait', lang, { time: resendCooldown }) : t('auth.verify.resend_btn', lang)}
            accessibilityLabel={t('auth.verify.resend_btn', lang)}
            themeColors={colors}
            size="lg"
            fullWidth
            disabled={isLoading || resendCooldown > 0}
            style={styles.resendButton}
            onPress={handleResendEmail}
          />
          {!!resolvedFormError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.errorText, { color: colors.dangerColor }]}>{resolvedFormError}</Text>}
          <AppButton
            label={t('common.cancel', lang)}
            accessibilityLabel={t('common.cancel', lang)}
            variant="ghost"
            themeColors={colors}
            fullWidth
            disabled={isLoading}
            style={styles.cancelVerification}
            onPress={handleCancelVerification}
          />
        </View>
      );
    } else {
      elements.push(
        <View key="header" style={styles.formHeader}>
          <IconButton
            icon={ArrowLeft}
            iconSize={22}
            themeColors={colors}
            accessibilityLabel={t('common.back', lang)}
            onPress={() => handleNavigate('welcome')}
            style={[styles.backBtn, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)' }]}
          />
          <Text style={[styles.formTitle, { color: colors.textColor }]}>
            {currentView === 'signup' ? t('auth.signup.title', lang) : t(onReturnToGuest ? 'auth.signin.guest_title' : 'auth.signin.title', lang)}
          </Text>
          <Text style={[styles.formSubtitle, { color: colors.textColor2 }]}>
            {onReturnToGuest ? t('auth.guest_move_hint', lang)
              : currentView === 'signin' ? t('auth.signin.subtitle', lang) : t('auth.signup.subtitle', lang)}
          </Text>
        </View>
      );

      if (importNotice) elements.push(<React.Fragment key="importNotice">{importNotice}</React.Fragment>);

      elements.push(
        <View key="inputs" style={styles.formGroup}>
          {currentView === 'signup' && (
            <InputField
              ref={fieldRefs.name}
              InputIcon={User}
              placeholder={t('auth.fields.name', lang)}
              value={name}
              onChangeText={handleTextChange('name', setName)}
              autoCapitalize="words"
              autoComplete="name"
              textContentType="name"
              returnKeyType="next"
              onSubmitEditing={() => fieldRefs.email.current?.focus()}
              error={resolvedFieldErrors.name}
              colors={colors}
              isDark={isDark}
              reduceMotion={reduceMotion}
            />
          )}
          <InputField
            ref={fieldRefs.email}
            InputIcon={EnvelopeSimple}
            placeholder={t('auth.fields.email', lang)}
            value={email}
            onChangeText={handleTextChange('email', setEmail)}
            keyboardType="email-address"
            autoComplete="email"
            textContentType="emailAddress"
            returnKeyType="next"
            onSubmitEditing={() => fieldRefs.password.current?.focus()}
            error={resolvedFieldErrors.email}
            colors={colors}
            isDark={isDark}
            reduceMotion={reduceMotion}
          />
          <InputField
            ref={fieldRefs.password}
            InputIcon={LockKey}
            placeholder={t('auth.fields.password', lang)}
            secureTextEntry={!isPasswordVisible}
            value={password}
            onChangeText={handleTextChange('password', setPassword)}
            isPasswordButton
            isPasswordVisible={isPasswordVisible}
            setIsPasswordVisible={setIsPasswordVisible}
            passwordToggleLabel={isPasswordVisible ? t('auth.fields.hide_password', lang) : t('auth.fields.show_password', lang)}
            passwordToggleHint={t('auth.fields.password_visibility_hint', lang)}
            autoComplete={currentView === 'signup' ? 'new-password' : 'current-password'}
            textContentType={currentView === 'signup' ? 'newPassword' : 'password'}
            maxLength={MAX_PASSWORD_LENGTH}
            returnKeyType="go"
            onSubmitEditing={currentView === 'signin' ? handleSignIn : handleSignUp}
            error={resolvedFieldErrors.password}
            hint={currentView === 'signup' ? getPasswordPolicyMessage(lang) : undefined}
            colors={colors}
            isDark={isDark}
            reduceMotion={reduceMotion}
          >
            {currentView === 'signup' && (
              <PasswordStrengthBar password={password} isDark={isDark} />
            )}
          </InputField>

          {currentView === 'signin' && (
            <TouchableOpacity
              style={styles.forgotPassword}
              accessibilityRole="button"
              accessibilityLabel={t('auth.signin.forgot_password', lang)}
              accessibilityState={{ disabled: isLoading || passwordResetCooldown > 0 }} aria-disabled={isLoading || passwordResetCooldown > 0}
              hitSlop={8}
              onPress={handleForgotPassword}
              disabled={isLoading || passwordResetCooldown > 0}
            >
              <Text style={[styles.forgotPasswordText, { color: colors.accentTextColor, opacity: passwordResetCooldown > 0 ? 0.6 : 1 }]}>
                {passwordResetCooldown > 0
                  ? `${t('auth.signin.forgot_password', lang)} (${passwordResetCooldown})`
                  : t('auth.signin.forgot_password', lang)}
              </Text>
            </TouchableOpacity>
          )}

          <TermsCheckbox ref={termsRef} disabled={isLoading} acceptedTerms={acceptedTerms} onToggle={handleToggleTerms} error={resolvedFieldErrors.terms} colors={colors} lang={lang} onOpenDocument={openLegalDocument} />

          {resolvedFormError ? <FormErrorBox message={resolvedFormError} colors={colors} /> : null}

          {resolvedSuccessMessage ? (
            <View
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              style={styles.successBox}>
              <CheckCircle size={20} color="#10b981" weight="fill" />
              <Text style={styles.successText}>{resolvedSuccessMessage}</Text>
            </View>
          ) : null}
        </View>
      );

      // Dimmed rather than disabled while the form is incomplete: pressing it still reports what is missing.
      const submitDimmed = !acceptedTerms || (currentView === 'signup' && !isPasswordAllowed(password));
      elements.push(
        <AppButton
          key="submit"
          label={currentView === 'signin' ? t('auth.signin.submit', lang) : t("auth.signup.title", lang)}
          accessibilityLabel={currentView === 'signin' ? t('auth.signin.submit', lang) : t("auth.signup.title", lang)}
          themeColors={colors}
          size="lg"
          fullWidth
          loading={isLoading}
          style={[styles.submitButton, submitDimmed && styles.dimmed]}
          onPress={currentView === 'signin' ? handleSignIn : handleSignUp}
        />
      );

      elements.push(
        <View key="social" style={styles.socialGroup}>
          <View style={{ opacity: acceptedTerms ? 1 : 0.6 }}>
            <SocialAuthButtons disabled={isLoading} onBeforeAuth={beforeAuth} onAuthError={handleSocialAuthError} />
          </View>
          <View style={styles.footer}>
            <Text style={[styles.footerText, { color: colors.textColor2 }]}>
              {currentView === 'signin' ? t('auth.signin.no_account', lang) : t('auth.signup.already_have_account', lang)}
            </Text>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel={currentView === 'signin' ? t('auth.signin.signup_link', lang) : t('auth.signin.submit', lang)} onPress={() => handleNavigate(currentView === 'signin' ? 'signup' : 'signin')}>
              <Text style={[styles.footerLink, { color: colors.accentTextColor }]}>
                {' '}{currentView === 'signin' ? t('auth.signin.signup_link', lang) : t("auth.signin.submit", lang)}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      );
    }

    return elements;
  };

  const edgeColors = getAuthEdgeColors(currentView, colors.backgroundColor, isDark);

  if (isLangLoading) {
    return (
      <View style={[styles.loadingWrapper, { backgroundColor: colors.backgroundColor }]}>
        {statusBar}
        <MorphingLoader size={70} />
      </View>
    );
  }

  return (
    <View style={[styles.container, { paddingLeft: insets.left, paddingRight: insets.right }]}
      {...(currentView !== 'welcome' && currentView !== 'verify' ? edgeSwipeHandlers : undefined)}>
      {statusBar}
      <KeyboardAvoidingView behavior="padding" enabled={Platform.OS === 'ios'} style={styles.container}>
        
        <AnimatedGradientBackground currentView={currentView} colors={colors} isDark={isDark} />

        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          {currentConfigs.map((config) => (
            <AnimatedIconSlot key={config.id} targetConfig={config} isDark={isDark} />
          ))}
        </View>

        <Scroll
          {...edges?.scrollProps}
          showsVerticalScrollIndicator={false} 
          contentContainerStyle={[
            styles.scrollContent, 
            { paddingTop: insets.top + SIGNED_OUT_HEADER_HEIGHT, paddingBottom: insets.bottom + 20 },
            currentView === 'verify' && { flexGrow: 1, justifyContent: 'center' }
          ]} 
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.responsiveContainer}>
            {currentView === 'welcome' && (
              <WelcomeContent 
                onNavigate={handleNavigate} 
                colors={colors} 
                lang={lang} 
                onGuestLogin={enterGuest}
                busy={entryBusy}
                acceptedTerms={acceptedTerms}
                onToggleTerms={handleToggleTerms}
                onTermsMissing={handleTermsMissing}
                termsRef={termsRef}
                termsError={resolvedFieldErrors.terms}
                isDark={isDark}
                formError={resolvedFormError}
                onOpenLegalDocument={openLegalDocument}
                notice={importNotice}
                wide={supportsWideLayout && isWindowAtLeast(windowClass, 'expanded')}
              />
            )}

            {currentView !== 'welcome' && (
              <View style={[
                styles.formBlock, 
                styles.glassCard,
                { backgroundColor: isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(255, 255, 255, 0.45)', borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)' },
                currentView === 'verify' ? styles.verifyFormBlock : styles.formBlockSpacing
              ]}>
                {renderFormElements()}
              </View>
            )}
          </View>
        </Scroll>

        {/* The form scrolls under the header and past the bottom edge, so both edges fade out instead of cutting it off. */}
        <EdgeGradientScrim edge="bottom" color={edgeColors.bottom} height={insets.bottom + 24} intensity="subtle" iosOnly={false} />
        <View style={styles.header} pointerEvents="box-none">
          <EdgeGradientScrim edge="top" color={edgeColors.top} height={insets.top + SIGNED_OUT_HEADER_HEIGHT + HEADER_FADE_EXTENT}
            headerTop={insets.top} intensity="header" blurOpacity={edges?.top} iosOnly={false} />
          <SignedOutHeader style={{ marginTop: insets.top }}>
            {currentView !== 'welcome' ? <PlanItWordmark fontSize={24} color={colors.textColor} isDark={isDark} /> : onReturnToGuest && (
              <AppButton variant="glass" icon={ArrowLeft} label={t('auth.welcome.back_to_guest', lang)}
                themeColors={colors} onPress={onReturnToGuest} />
            )}
          </SignedOutHeader>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
};

const styles = StyleSheet.create({
  header: { position: 'absolute', top: 0, left: 0, right: 0 },
  container: { flex: 1, overflow: 'hidden' },
  loadingWrapper: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  backgroundIconWrapper: { position: 'absolute', top: 0, left: 0 },
  scrollContent: { flexGrow: 1, paddingHorizontal: 20, alignItems: 'center' },
  responsiveContainer: { width: '100%', maxWidth: 440, flex: 1, justifyContent: 'center' },
  contentBlock: { flex: 1, justifyContent: 'space-between', paddingBottom: 20 },
  wideWelcome: { justifyContent: 'center', gap: 36 },
  formBlock: { width: '100%', paddingBottom: 24, paddingHorizontal: 20, borderRadius: 24, borderWidth: 1 },
  glassCard: { padding: 20, borderRadius: 24, borderWidth: 1 },
  formBlockSpacing: { marginTop: 12 },
  verifyFormBlock: { width: '100%', justifyContent: 'center', paddingVertical: 40 },
  welcomeHeader: { alignItems: 'center', marginTop: '15%', marginBottom: '10%' },
  wideWelcomeHeader: { marginTop: 0, marginBottom: 0 },
  welcomeTitle: { marginBottom: 18 },
  welcomeSubtitle: { fontSize: 16, textAlign: 'center', lineHeight: 24, maxWidth: '85%', marginHorizontal: 'auto' },
  dimmed: { opacity: 0.6 },
  secondaryAction: { marginTop: 12 },
  guestAction: { marginTop: 4 },
  submitButton: { marginTop: 14 },
  resendButton: { marginTop: 40 },
  cancelVerification: { marginTop: 12 },
  formHeader: { marginTop: 10, marginBottom: 24 },
  backBtn: { marginBottom: 16 },
  formTitle: { ...TYPE.display, marginBottom: 6, letterSpacing: 0 },
  formSubtitle: { fontSize: 15, lineHeight: 22 },
  formGroup: { gap: 14 },
  inputContainer: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, height: 54 },
  inputIcon: { marginRight: 10 },
  // The container border already shows focus; drop the browser's inner outline.
  input: { flex: 1, height: '100%', fontSize: 16, ...Platform.select({ web: { outlineStyle: 'none' } }) },
  // Pulls the 44px button into the field padding so the eye sits as far from the right edge as the lock icon does from the left.
  eyeButton: { marginRight: -12 },
  fieldError: { fontSize: 13, lineHeight: 18, fontWeight: '500', marginTop: 6, marginHorizontal: 4 },
  fieldHint: { fontSize: 13, lineHeight: 18, marginTop: 6, marginHorizontal: 4 },
  forgotPassword: { alignSelf: 'flex-end', marginTop: -6 },
  forgotPasswordText: { fontSize: 14, fontWeight: '500' },
  footer: { flexDirection: 'row', justifyContent: 'center', marginTop: 24 },
  footerText: { fontSize: 14 },
  footerLink: { fontSize: 14, fontWeight: '600' },
  authLoaderMotion: { width: 70, height: 70, alignItems: 'center', justifyContent: 'center' },
  verifyLoaderContainer: { minHeight: 86, alignItems: 'center', justifyContent: 'center', alignSelf: 'stretch', marginBottom: 24 },
  verifyTextContainer: { alignItems: 'center', width: '100%' },
  socialGroup: { marginTop: 14 },
  errorBox: { flexDirection: 'row', alignItems: 'center', padding: 12, borderRadius: 12, borderWidth: 1, gap: 10 },
  errorText: { fontSize: 14, fontWeight: '500', flex: 1 },
  successBox: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(16, 185, 129, 0.1)', padding: 12, borderRadius: 12, borderWidth: 1, borderColor: 'rgba(16, 185, 129, 0.3)', gap: 10 },
  successText: { color: '#10b981', fontSize: 14, fontWeight: '500', flex: 1 },
  spamBox: { flexDirection: 'row', alignItems: 'center', padding: 14, borderRadius: 12, borderWidth: 1, marginTop: 20, gap: 12, width: '100%' },
  spamText: { fontSize: 14, fontWeight: '600', flex: 1, lineHeight: 20 },
  importNotice: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, padding: 14, borderRadius: 16, borderWidth: 1, marginBottom: 20 },
  importNoticeIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  importNoticeBody: { flex: 1, gap: 8 },
  importNoticeText: { fontSize: 14, lineHeight: 20 },
  // Always stacked: a row that wraps only in longer languages would change the card height on a language switch.
  importNoticeActions: { gap: 8 },
  importNoticeAction: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', minHeight: 24 },
  importNoticeActionText: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  // Cyrillic text sits below its line-box center, so the glyph is nudged down to look centered.
  importNoticeActionIcon: { marginTop: 1 },
});

export default AuthScreen;
