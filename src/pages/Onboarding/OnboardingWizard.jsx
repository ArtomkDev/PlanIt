import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ScrollView,
  Animated, Easing, Platform,
  PanResponder, BackHandler, Keyboard, AccessibilityInfo
} from 'react-native';
import GradientBackground from '../../components/ui/GradientBackground';
import {
  ArrowLeft, CalendarDots, Clock,
  HandWaving, PencilSimple, CaretLeft,
  CaretRight, Check, Bell, DownloadSimple, ArrowCounterClockwise, Scan
} from 'phosphor-react-native';

import { useScheduleActions, useScheduleData } from '../../context/ScheduleProvider';
import { useAppDialog } from '../../context/AppDialogContext';
import useGuestSignIn from '../../hooks/useGuestSignIn';
import useKeyboardInset from '../../hooks/useKeyboardInset';
import { t } from '../../utils/i18n';
import { DEFAULT_SCHEDULE_NAME_KEY, getScheduleDisplayName } from '../../utils/scheduleDisplay';
import useAppTheme from '../../hooks/useAppTheme';
import { LanguageSwitcher } from '../../components/ui/SignedOutPreferenceButtons';
import defaultSchedule from '../../config/defaultSchedule';
import { showScheduleRecognition } from '../../config/scheduleRecognition';
import AppBlur from '../../components/ui/AppBlur';
import EdgeGradientScrim, { HEADER_FADE_EXTENT } from '../../components/ui/EdgeGradientScrim';
import ScrollEdgeBackground from '../../components/ui/ScrollEdgeBackground';
import AppButton from '../../components/ui/AppButton';
import { revealFocusedField } from '../../components/ui/AppTextInput';
import PaginationDots, { paginationWidth } from '../../components/ui/PaginationDots';
import SectionLabel from '../../components/ui/SectionLabel';
import TabSwitcher from '../../components/ui/TabSwitcher';
import IconButton from '../../components/ui/IconButton';
import SettingsRow from '../../components/ui/SettingsKit/SettingsRow';
import { getSafeBottomPadding } from '../../config/layoutMetrics';
import { DURATION } from '../../config/motion';
import { CONTROL_HEIGHT, RADIUS, SPACE, TYPE } from '../../config/uiTokens';
import ScheduleIdentityEditor from '../../components/ScheduleIdentityEditor';
import ScheduleCycleEditor from '../../components/ScheduleCycleEditor';
import SchedulePreferencesEditor from '../../components/SchedulePreferencesEditor';
import ScheduleTimeEditor from '../../components/ScheduleTimeEditor';
import { triggerHaptic } from '../../utils/haptics';
import { getTaskAutoLinkMode } from '../../utils/taskLessonLinking';
import {
  getLastMondayISODate,
  getScheduleWeekNumbers,
  normalizeScheduleRepeat,
  buildScheduleSlots,
  createScheduleTimingDraft,
} from '../../utils/scheduleTime';
import { generateId } from '../../utils/idGenerator';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import useReducedMotionPreference from '../../hooks/useReducedMotionPreference';
import useWindowClass from '../../hooks/useWindowClass';
import { buildWeekGrid, getCycleWeekStart } from '../../utils/scheduleWeekGrid';
import WeekGrid from '../Schedule/components/WeekGrid';

const TOTAL_STEPS = 5;
const QUICK_STEPS = 2;
const EXPANSION_SHIFT = (paginationWidth(TOTAL_STEPS) - paginationWidth(QUICK_STEPS)) / 2;
const CONTENT_MAX_WIDTH = 560;
const CONTENT_GUTTER = 16;
const SOFT_EDGES = Platform.OS === 'ios';
const STEP_INDICES = Array.from({ length: TOTAL_STEPS }, (_, index) => index);
const INITIAL_STEP_HEIGHTS = Array.from({ length: TOTAL_STEPS }, () => 400);
const ICONS = [HandWaving, PencilSimple, CalendarDots, Clock, Bell];
const STEP_TITLE_KEYS = ['onboarding.welcome_main_title', 'onboarding.welcome_title', 'onboarding.step2_title', 'onboarding.step3_title', 'onboarding.step4_title'];
const expandFirstOutputRange = (firstValue, restValue) => [
  firstValue,
  ...Array.from({ length: TOTAL_STEPS - 1 }, () => restValue),
];

export default function OnboardingWizard({ onImportSchedule, onRecognizeSchedule, onLayout }) {
  const { width: windowWidth, windowClass, isShort } = useWindowClass();
  const insets = useSafeAreaInsets();
  const availableWidth = windowWidth - insets.left - insets.right;
  const wide = !isShort && ['expanded', 'large', 'xlarge'].includes(windowClass);
  const width = wide ? Math.min(560, Math.round(availableWidth * 0.44)) : availableWidth;
  const reduceMotion = useReducedMotionPreference();
  const { lang, guest, deletedSchedules = [] } = useScheduleData();
  const dialog = useAppDialog();
  const requestGuestSignIn = useGuestSignIn();
  const { addSchedule, setGlobalDraft, restoreSchedule } = useScheduleActions();
  const [restoringId, setRestoringId] = useState(null);
  const restoringRef = useRef(false);
  const restorable = useMemo(() => [...deletedSchedules]
    .sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0)), [deletedSchedules]);

  const { mode, colors: themeColors, colorScheme } = useAppTheme();

  const [step, setStep] = useState(0);
  const previousStep = useRef(step);
  const stepHeading = useRef(null);
  const [stepHeights, setStepHeights] = useState(INITIAL_STEP_HEIGHTS);
  const [isFinishing, setIsFinishing] = useState(false);
  // The quick path ends on the identity step, so the dots count the optional steps only once they are opened.
  const [optionalStepsOpened, setOptionalStepsOpened] = useState(false);
  const expanded = optionalStepsOpened || step >= QUICK_STEPS;
  const dotCount = expanded ? TOTAL_STEPS : QUICK_STEPS;
  const expansionOffset = useRef(new Animated.Value(EXPANSION_SHIFT)).current;
  const groupShift = expanded && !wide && !reduceMotion ? expansionOffset : 0;
  useEffect(() => {
    if (!expanded) return;
    setOptionalStepsOpened(true);
    if (reduceMotion || wide) {
      expansionOffset.setValue(0);
      return;
    }
    const animation = Animated.timing(expansionOffset, {
      toValue: 0, duration: DURATION.base, easing: Easing.out(Easing.cubic), useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [expanded, expansionOffset, reduceMotion, wide]);
  const finishStartedRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);

  const scrollY = useRef(new Animated.Value(0)).current;
  const scrollViewRef = useRef(null);
  const scrollMetrics = useRef({ offset: 0, height: 0 }).current;
  const keyboard = useKeyboardInset();
  const position = useRef(new Animated.Value(0)).current;
  const currentPosRef = useRef(0);
  const swipeStartPos = useRef(0);

  useEffect(() => {
    scrollViewRef.current?.scrollTo({ y: 0, animated: false });
    scrollY.setValue(0);
    Keyboard.dismiss();
  }, [step, scrollY]);

  useEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    if (Platform.OS === 'web') {
      stepHeading.current?.focus({ preventScroll: true });
    } else {
      AccessibilityInfo.announceForAccessibility(t(STEP_TITLE_KEYS[step], lang));
    }
  }, [step, lang]);

  const exitAnim = useRef(new Animated.Value(1)).current;

  const exitOpacity = exitAnim;
  const exitScale = exitAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.95, 1],
    extrapolate: 'clamp'
  });
  const exitTranslateY = exitAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [20, 0],
    extrapolate: 'clamp'
  });

  // The first step offers its own choices, so the Back/Next bar comes in from the second.
  const showNavButtons = step > 0;
  const navBottomPadding = getSafeBottomPadding(keyboard.visible ? 0 : insets.bottom, 16, 10);
  const [navHeight, setNavHeight] = useState(0);
  const nextLabelKey = step === 1 ? 'onboarding.create_schedule' : step === TOTAL_STEPS - 1 ? 'common.done' : 'onboarding.next';
  const navAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduceMotion) {
      navAnim.stopAnimation();
      navAnim.setValue(showNavButtons ? 1 : 0);
      return;
    }
    // Short and without overshoot: the bar must be in place by the time a finger reaches it.
    Animated.timing(navAnim, {
      toValue: showNavButtons ? 1 : 0,
      duration: 200,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [showNavButtons, navAnim, reduceMotion]);

  const navTranslateY = navAnim.interpolate({ inputRange: [0, 1], outputRange: [150, 0] });
  const navOpacity = navAnim.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0, 0, 1] });

  useEffect(() => {
    const id = position.addListener(({ value }) => {
      currentPosRef.current = value;
      const closestStep = Math.round(value);
      if (closestStep !== step && closestStep >= 0 && closestStep < TOTAL_STEPS) {
        triggerHaptic("swipe", { key: "onboarding-step" });
        setStep(closestStep);
      }
    });
    return () => position.removeListener(id);
  }, [step, position]);

  const [draft, setDraft] = useState(() => ({
    ...defaultSchedule,
    name: '',
    color: themeColors.accentColor,
    icon: null,
    repeat: '1',
    starting_week: getLastMondayISODate(),
    ...createScheduleTimingDraft(),
  }));
  const [previewWeek, setPreviewWeek] = useState(1);
  const previewWeeks = getScheduleWeekNumbers(draft.repeat);
  const activePreviewWeek = Math.min(previewWeek, previewWeeks.length);
  const previewGrid = useMemo(() => wide ? buildWeekGrid(
    {
      repeat: draft.repeat,
      starting_week: draft.starting_week,
      start_time: draft.start_time,
      duration: draft.duration,
      breaks: draft.breaks,
      slotDurations: draft.slotDurations,
    },
    getCycleWeekStart(draft, activePreviewWeek),
    undefined,
    { showAllSlots: true },
  ) : null, [
    wide,
    draft.repeat,
    draft.starting_week,
    draft.start_time,
    draft.duration,
    draft.breaks,
    draft.slotDurations,
    activePreviewWeek,
  ]);
  const handleImportSchedule = useCallback(() => {
    triggerHaptic('open');
    onImportSchedule?.();
  }, [onImportSchedule]);

  const handleRestore = async (scheduleId) => {
    if (restoringRef.current) return;
    restoringRef.current = true;
    setRestoringId(scheduleId);
    try {
      await restoreSchedule(scheduleId);
      triggerHaptic('success');
    } catch {
      triggerHaptic('error');
      dialog.alert({ title: t('common.error', lang), message: t('common.action_failed', lang) });
    } finally {
      restoringRef.current = false;
      setRestoringId(null);
    }
  };

  const handleFinishRef = useRef();
  const navigateToStepRef = useRef();
  const widthRef = useRef(width);
  widthRef.current = width;

  const handleFinish = async () => {
    try {
      triggerHaptic("success");
      const finalRepeat = normalizeScheduleRepeat(draft.repeat);
      const scheduleId = generateId();
      await addSchedule({
        ...draft,
        id: scheduleId,
        name: draft.name.trim() || t(DEFAULT_SCHEDULE_NAME_KEY, lang),
        repeat: finalRepeat,
        duration: Number(draft.slotDurations[0]),
        slotDurations: draft.slotDurations.map(Number),
        breaks: draft.breaks.map(Number),
        starting_week: draft.starting_week,
        taskAutoLinkMode: getTaskAutoLinkMode(draft),
        color: draft.color,
      });
      setGlobalDraft(prev => ({ ...prev, currentScheduleId: scheduleId }));
    } catch {
      finishStartedRef.current = false;
      setIsFinishing(false);
      exitAnim.setValue(1);
      triggerHaptic("error");
      dialog.alert({ title: t('common.error', lang), message: t('common.action_failed', lang) });
    }
  };
  handleFinishRef.current = handleFinish;

  const navigateToStep = (newStep) => {
    if (newStep < 0 || finishStartedRef.current) return;
    
    if (newStep >= TOTAL_STEPS) {
      if (buildScheduleSlots(draft.start_time, draft.duration, draft.breaks, draft.slotDurations).length === 0) {
        dialog.alert({ title: t('schedule.main_screen.time', lang), message: t('settings.schedule_editor.timing.invalid', lang) });
        navigateToStepRef.current(3);
        return;
      }
      finishStartedRef.current = true;
      setIsFinishing(true);
      if (reduceMotion) {
        handleFinishRef.current();
        return;
      }
      const exit = Animated.timing(exitAnim, {
        toValue: 0,
        duration: 200,
        useNativeDriver: Platform.OS !== 'web'
      });
      // Finishing early skips the optional steps instead of sliding through them.
      const onLastStep = Math.round(currentPosRef.current) === TOTAL_STEPS - 1;
      Animated.parallel(onLastStep ? [
        Animated.spring(position, {
          toValue: TOTAL_STEPS,
          useNativeDriver: false,
          bounciness: 0,
          speed: 16
        }),
        exit,
      ] : [exit]).start(({ finished }) => {
        if (!mountedRef.current) return;
        if (!finished) {
          finishStartedRef.current = false;
          setIsFinishing(false);
          exitAnim.setValue(1);
          return;
        }
        handleFinishRef.current();
      });
      return;
    }
    
    if (reduceMotion) {
      position.stopAnimation();
      position.setValue(newStep);
      return;
    }
    Animated.spring(position, {
      toValue: newStep,
      useNativeDriver: false,
      bounciness: 0,
      speed: 16
    }).start();
  };
  navigateToStepRef.current = navigateToStep;

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (finishStartedRef.current) return true;
      if (currentPosRef.current < 0.5) return false;
      navigateToStepRef.current(Math.max(0, Math.round(currentPosRef.current) - 1));
      return true;
    });
    return () => subscription.remove();
  }, []);

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: (evt, gestureState) => {
        if (finishStartedRef.current) return false;
        return Math.abs(gestureState.dx) > 15 && Math.abs(gestureState.dx) > Math.abs(gestureState.dy) * 2;
      },
      onPanResponderGrant: () => {
        triggerHaptic("dragStart", { key: "onboarding-swipe" });
        position.stopAnimation();
        swipeStartPos.current = currentPosRef.current;
      },
      onPanResponderMove: (evt, gestureState) => {
        let newPos = swipeStartPos.current - (gestureState.dx / widthRef.current);
        if (newPos < 0) newPos = newPos * 0.25;
        if (newPos > TOTAL_STEPS - 1) newPos = (TOTAL_STEPS - 1) + (newPos - (TOTAL_STEPS - 1)) * 0.4;
        position.setValue(newPos);
      },
      onPanResponderRelease: (evt, gestureState) => {
        const { dx, vx } = gestureState;
        let targetStep = Math.round(currentPosRef.current);

        if (dx > 50 || vx > 0.5) targetStep = Math.floor(currentPosRef.current);
        else if (dx < -50 || vx < -0.5) targetStep = Math.ceil(currentPosRef.current);

        targetStep = Math.max(0, Math.min(TOTAL_STEPS - 1, targetStep));
        navigateToStepRef.current(targetStep);
      },
      onPanResponderTerminate: () => {
        navigateToStepRef.current(Math.max(0, Math.min(TOTAL_STEPS - 1, Math.round(currentPosRef.current))));
      }
    })
  ).current;

  const dynamicContainerHeight = position.interpolate({
      inputRange: STEP_INDICES,
      outputRange: stepHeights,
      extrapolate: 'clamp'
    });

  const firstHeaderHeight = 148 + insets.top;
  const compactH = 64 + insets.top;
  const compactIconTop = insets.top - 12;
  const compactDotsTop = insets.top + (64 - CONTROL_HEIGHT.md) / 2;
  const compactContentSpacerHeight = compactH + (Platform.OS === 'ios' ? 14 : 18);
  const compactInputRange = [0, 0.4, ...STEP_INDICES.slice(1)];
  const dotsWidth = paginationWidth(dotCount);
  const compactGroupStart = (width - (40 + 12 + dotsWidth)) / 2;
  const compactIconLeft = wide ? width / 2 - 40 : compactGroupStart - 20;
  const compactDotsLeft = compactGroupStart + 40 + 12;
  const headerHeight = position.interpolate({ inputRange: STEP_INDICES, outputRange: expandFirstOutputRange(firstHeaderHeight, compactH), extrapolate: 'clamp' });
  const contentTopSpacerHeight = position.interpolate({
    inputRange: [0, 0.35, 1, ...STEP_INDICES.slice(2)],
    outputRange: [
      firstHeaderHeight,
      firstHeaderHeight,
      compactContentSpacerHeight,
      ...Array.from({ length: TOTAL_STEPS - 2 }, () => compactContentSpacerHeight),
    ],
    extrapolate: 'clamp'
  });
  const dynamicBorderColor = scrollY.interpolate({ inputRange: [0, 20], outputRange: ['transparent', SOFT_EDGES ? 'transparent' : themeColors.borderColor], extrapolate: 'clamp' });
  const headerFadeOpacity = scrollY.interpolate({ inputRange: [0, 20], outputRange: [0, 1], extrapolate: 'clamp' });

  const iconTop = position.interpolate({ inputRange: STEP_INDICES, outputRange: expandFirstOutputRange(28 + insets.top, compactIconTop), extrapolate: 'clamp' });
  const iconLeft = position.interpolate({ inputRange: compactInputRange, outputRange: [width / 2 - 40, ...Array.from({ length: TOTAL_STEPS }, () => compactIconLeft)], extrapolate: 'clamp' });
  const iconScale = position.interpolate({ inputRange: STEP_INDICES, outputRange: expandFirstOutputRange(1, 0.5), extrapolate: 'clamp' });

  const dotsTop = position.interpolate({ inputRange: STEP_INDICES, outputRange: expandFirstOutputRange(firstHeaderHeight - CONTROL_HEIGHT.md, compactDotsTop), extrapolate: 'clamp' });
  const dotsLeft = position.interpolate({ inputRange: STEP_INDICES, outputRange: expandFirstOutputRange(width / 2 - dotsWidth / 2, compactDotsLeft), extrapolate: 'clamp' });

  const renderStepHeading = (index, style) => (
    <Text
      accessibilityRole="header"
      {...(Platform.OS === 'web' && { tabIndex: -1, ref: index === step ? stepHeading : undefined })}
      style={[styles.title, { color: themeColors.textColor }, style]}
    >
      {t(STEP_TITLE_KEYS[index], lang)}
    </Text>
  );

  const renderStep0 = () => (
    <View style={styles.stepContent}>
      {renderStepHeading(0, styles.welcomeTitle)}
      <Text style={[styles.subtitle, styles.welcomeSubtitle, { color: themeColors.textColor2 }]}>{t(showScheduleRecognition ? 'recognition.welcome' : 'onboarding.welcome_main_desc', lang)}</Text>
      {showScheduleRecognition && <AppButton label={t('recognition.add_schedule', lang)} icon={Scan}
        onPress={onRecognizeSchedule} testID="onboarding-recognize"
        themeColors={themeColors} fullWidth size="lg" style={{ marginTop: 20 }} />}
      <AppButton label={t('onboarding.create_manually', lang)} variant={showScheduleRecognition ? 'secondary' : 'primary'} onPress={() => navigateToStep(1)}
        themeColors={themeColors} fullWidth size="lg" style={{ marginTop: 20 }} />
      <TouchableOpacity
        style={[
          styles.importScheduleCard,
          {
            backgroundColor: themeColors.accentColor + '12',
            borderColor: themeColors.accentColor + '45',
          },
        ]}
        onPress={handleImportSchedule}
        activeOpacity={0.76}
        accessibilityRole="button"
        accessibilityLabel={t('onboarding.import_friend_title', lang)}
        testID="onboarding-import-schedule"
      >
        <View style={[styles.importScheduleIcon, { backgroundColor: themeColors.accentColor + '20' }]}>
          <DownloadSimple size={25} color={themeColors.accentTextColor} weight="bold" />
        </View>
        <View style={styles.importScheduleText}>
          <Text style={[styles.importScheduleTitle, { color: themeColors.textColor }]}>
            {t('onboarding.import_friend_title', lang)}
          </Text>
          <Text style={[styles.importScheduleDesc, { color: themeColors.textColor2 }]}>
            {t('onboarding.import_friend_desc', lang)}
          </Text>
        </View>
        <CaretRight size={20} color={themeColors.accentTextColor} weight="bold" />
      </TouchableOpacity>
      {restorable.length > 0 && (
        <View style={styles.restoreSection} testID="onboarding-deleted-schedules">
          <Text accessibilityRole="header" style={[styles.restoreTitle, { color: themeColors.textColor2 }]}>
            {t('settings.schedule_switcher.deleted_schedules', lang)}
          </Text>
          {restorable.map(item => (
            <SettingsRow
              key={item.id}
              icon={ArrowCounterClockwise}
              label={t('settings.schedule_switcher.restore_schedule', lang, { name: getScheduleDisplayName(item, lang) })}
              onPress={() => handleRestore(item.id)}
              themeColors={themeColors}
              showCaret={false}
              disabled={!!restoringId}
            />
          ))}
        </View>
      )}
      {__DEV__ && (
        <View style={styles.devTools}>
          {React.createElement(require('../../components/development/DevScreenshotToggles').default, { themeColors, quickStart: true })}
          {React.createElement(require('../../components/development/CreateTestScheduleButton').default, { themeColors })}
        </View>
      )}
    </View>
  );

  const renderStep1 = () => (
    <View style={styles.stepContent}>
      {renderStepHeading(1, styles.step1Title)}
      <ScheduleIdentityEditor value={draft} onChange={setDraft} themeColors={themeColors} lang={lang} active={step === 1} />
      <View style={{ width: '100%' }}>
        <SectionLabel themeColors={themeColors} style={styles.durationTitle}>{t('settings.menu.duration.title', lang)}</SectionLabel>
        <TabSwitcher tabs={[45, 80, 90].map(minutes => ({ id: String(minutes), label: `${minutes} ${t('schedule.main_screen.minutes', lang)}` }))}
          activeTab={String(draft.duration)} onTabPress={value => setDraft(previous => ({ ...previous,
            duration: Number(value), slotDurations: previous.slotDurations.map(() => Number(value)),
          }))} themeColors={themeColors} />
        <AppButton variant="tinted" icon={CalendarDots} label={t('onboarding.customize_schedule', lang)} themeColors={themeColors}
          fullWidth onPress={() => navigateToStep(2)} style={{ marginTop: 16 }} />
      </View>
    </View>
  );

  const renderStep2 = () => (
    <View style={styles.stepContent}>
      {renderStepHeading(2)}
      <Text style={[styles.subtitle, { color: themeColors.textColor2, marginBottom: 20 }]}>{t('onboarding.step2_desc', lang)}</Text>
      <ScheduleCycleEditor value={draft} onChange={setDraft} themeColors={themeColors} lang={lang} active={step === 2} title={null} />
    </View>
  );

  const renderStep3 = () => (
    <View style={styles.stepContent}>
      {renderStepHeading(3, styles.centeredTitle)}
      <Text style={[styles.subtitle, { color: themeColors.textColor2, textAlign: 'center', marginBottom: 20 }]}>{t('onboarding.step3_desc', lang)}</Text>
      
      <ScheduleTimeEditor value={draft} onChange={setDraft} themeColors={themeColors} lang={lang} mode={mode} active={step === 3} />
    </View>
  );

  const renderStep4 = () => (
    <View style={styles.stepContent}>
      {renderStepHeading(4, styles.centeredTitle)}
      <Text style={[styles.subtitle, { color: themeColors.textColor2, textAlign: 'center', marginBottom: 20 }]}>{t('onboarding.step4_desc', lang)}</Text>

      <View style={{ width: '100%' }}>
        <SchedulePreferencesEditor value={draft} onChange={setDraft} themeColors={themeColors} lang={lang}
          active={step === 4} />
      </View>

    </View>
  );

  const stepsRenderers = [renderStep0, renderStep1, renderStep2, renderStep3, renderStep4];
  const stepLabels = ['onboarding.welcome_badge', ...STEP_TITLE_KEYS.slice(1)];
  const SnowScene = Platform.OS !== 'web' && !reduceMotion
    ? require('../../components/snow/SnowScene').default : null;

  return (
    <View
      ref={keyboard.ref}
      style={[styles.container, { backgroundColor: themeColors.backgroundColor, paddingLeft: insets.left, paddingRight: insets.right, paddingBottom: keyboard.inset }]}
      onLayout={(event) => {
        keyboard.onLayout?.();
        onLayout?.(event);
      }}
      {...panResponder.panHandlers}
    >
      {SnowScene && <SnowScene />}
      <Animated.View style={[styles.columns, { opacity: exitOpacity, transform: [{ scale: exitScale }, { translateY: exitTranslateY }] }]}>
      <View style={[styles.formColumn, { width }]}>
        
        <Animated.ScrollView
          ref={scrollViewRef}
          // The buttons stay above the keyboard, so the fields need the room they take.
          style={keyboard.visible && showNavButtons && { marginBottom: navHeight + 16 + navBottomPadding }}
          contentContainerStyle={[styles.scrollContent, { paddingBottom: showNavButtons ? Math.max(navHeight + 16 + getSafeBottomPadding(insets.bottom, 16, 10) + 12, 118 + insets.bottom) : getSafeBottomPadding(insets.bottom, 24, 16) }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'web' ? 'none' : 'on-drag'}
          scrollEventThrottle={Platform.OS === 'android' ? 32 : 16}
          removeClippedSubviews={Platform.OS === 'android'}
          onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
            useNativeDriver: false,
            listener: (event) => { scrollMetrics.offset = event.nativeEvent.contentOffset.y; },
          })}
          onLayout={Platform.OS === 'ios' ? (event) => {
            const { height } = event.nativeEvent.layout;
            if (height < scrollMetrics.height) revealFocusedField(scrollViewRef.current, scrollMetrics.offset, height);
            scrollMetrics.height = height;
          } : undefined}
        >
          <Animated.View style={{ height: contentTopSpacerHeight }} />
          {wide && (
            <View style={styles.stepList}>
              {stepLabels.map((key, index) => (
                <TouchableOpacity key={key} accessibilityRole="button" accessibilityState={{ selected: step === index }} aria-selected={step === index}
                  disabled={isFinishing} onPress={() => navigateToStep(index)}
                  style={[styles.stepLink, { backgroundColor: step === index ? themeColors.accentColorLight : 'transparent' }]}>
                  <Text style={{ color: step === index ? themeColors.accentTextColor : themeColors.textColor2, fontWeight: '600' }}>{t(key, lang)}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}

          <Animated.View style={[styles.contentContainer, { width, height: dynamicContainerHeight }]}>
            {stepsRenderers.map((renderItem, idx) => {
              const isActive = step === idx;
              const opacity = position.interpolate({
                inputRange: [idx - 0.6, idx, idx + 0.6],
                outputRange: [0, 1, 0],
                extrapolate: 'clamp'
              });
              const translateX = position.interpolate({
                inputRange: [idx - 1, idx, idx + 1],
                outputRange: [width * 0.5, 0, -width * 0.5],
                extrapolate: 'clamp'
              });
              const scale = position.interpolate({
                inputRange: [idx - 1, idx, idx + 1],
                outputRange: [0.85, 1, 0.85],
                extrapolate: 'clamp'
              });

              return (
                <Animated.View
                  key={idx}
                  onLayout={(e) => {
                    const h = e.nativeEvent.layout.height;
                    if (Math.abs(stepHeights[idx] - h) > 2) {
                      setStepHeights(prev => {
                        const next = [...prev];
                        next[idx] = h;
                        return next;
                      });
                    }
                  }}
                  style={[styles.stepWrapper, { width, opacity, transform: [{ translateX }, { scale }], zIndex: isActive ? 10 : 0 },
                    Platform.OS === 'web' && { visibility: isActive ? 'visible' : 'hidden' }]}
                  renderToHardwareTextureAndroid={Platform.OS === 'android' && isActive}
                  pointerEvents={isActive ? 'auto' : 'none'}
                  accessibilityElementsHidden={!isActive}
                  aria-hidden={!isActive}
                  importantForAccessibility={isActive ? 'auto' : 'no-hide-descendants'}
                >
                  {renderItem()}
                </Animated.View>
              );
            })}
          </Animated.View>
        </Animated.ScrollView>

        {/* On iOS scrolled content fades out under the header instead of meeting a line. */}
        {SOFT_EDGES && (
          <Animated.View pointerEvents="none" style={[styles.headerFade, { top: headerHeight, opacity: headerFadeOpacity }]}>
            <EdgeGradientScrim edge="top" color={themeColors.backgroundColor} height={HEADER_FADE_EXTENT} intensity="tail" />
          </Animated.View>
        )}
        <Animated.View style={[styles.header, { height: headerHeight, backgroundColor: themeColors.backgroundColor, borderBottomColor: dynamicBorderColor }]}>
          {step === 0 && (
            <View style={[styles.topUtilityBar, { top: insets.top + 10 }]} pointerEvents="box-none">
              <View style={styles.topUtilityStart}>
                {guest && requestGuestSignIn && (
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={t('settings.layer.sign_in', lang)}
                    onPress={() => {
                      triggerHaptic('navigateBack');
                      requestGuestSignIn();
                    }}
                    style={[styles.signInPill, { backgroundColor: themeColors.backgroundColor2, borderColor: themeColors.borderColor }]}
                  >
                    <ArrowLeft size={16} color={themeColors.textColor} weight="bold" />
                    <Text numberOfLines={1} style={[styles.signInPillText, { color: themeColors.textColor }]}>
                      {t('settings.layer.sign_in', lang)}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
              <LanguageSwitcher lang={lang} themeColors={themeColors}
                onChange={(language) => setGlobalDraft(prev => ({ ...prev, language }))} />
            </View>
          )}
          {/* Wide windows list the steps by name, so the progress dots would repeat them. */}
          {!wide && (
            <Animated.View style={[styles.dotsWrapper, { top: dotsTop, left: dotsLeft, transform: [{ translateX: groupShift }] }]}>
              <PaginationDots themeColors={themeColors} labels={stepLabels.slice(0, dotCount).map(key => t(key, lang))}
                activeIndex={step} position={!reduceMotion && position} disabled={isFinishing} onSelect={navigateToStep} />
            </Animated.View>
          )}

          <GradientBackground
            component={Animated.View}
            colors={[themeColors.accentColor + '30', themeColors.accentColor + '05']}
            angle={90}
            fallbackColor={themeColors.accentColor + '18'}
            style={[styles.iconCircle, { top: iconTop, left: iconLeft, transform: [{ translateX: groupShift }, { scale: iconScale }] }]}
          >
            {ICONS.map((Icon, idx) => {
              const opacity = position.interpolate({ inputRange: [idx - 1, idx, idx + 1], outputRange: [0, 1, 0], extrapolate: 'clamp' });
              const bounce = position.interpolate({ inputRange: [idx - 1, idx, idx + 1], outputRange: [0.5, 1, 0.5], extrapolate: 'clamp' });
              return (
                <Animated.View key={idx} style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', opacity, transform: [{ scale: bounce }] }]} pointerEvents="none">
                  <Icon size={40} color={themeColors.accentTextColor} weight="fill" />
                </Animated.View>
              );
            })}
          </GradientBackground>
        </Animated.View>

        <Animated.View
          style={[
            styles.bottomNavContainer,
            SOFT_EDGES && styles.softBottomNav,
            { 
              borderTopColor: themeColors.borderColor,
              paddingBottom: navBottomPadding,
              opacity: navOpacity,
              transform: [{ translateY: navTranslateY }]
            }
          ]}
          pointerEvents={showNavButtons ? 'auto' : 'none'}
          accessibilityElementsHidden={!showNavButtons}
          importantForAccessibility={showNavButtons ? 'auto' : 'no-hide-descendants'}
          aria-hidden={!showNavButtons}
          {...(Platform.OS === 'web' ? { inert: !showNavButtons } : {})}
        >
          {SOFT_EDGES ? <ScrollEdgeBackground edge="bottom" color={themeColors.backgroundColor} /> : (
            <View style={StyleSheet.absoluteFill}>
              <AppBlur style={StyleSheet.absoluteFill} />
            </View>
          )}
          <View
            style={styles.navRow}
            onLayout={(event) => {
              const measured = Math.ceil(event.nativeEvent.layout.height);
              if (measured > 0 && Math.abs(measured - navHeight) > 2) setNavHeight(measured);
            }}
          >
            <IconButton
              icon={CaretLeft}
              iconWeight="bold"
              size={CONTROL_HEIGHT.lg}
              themeColors={themeColors}
              accessibilityLabel={t('common.back', lang)}
              disabled={step === 0 || isFinishing}
              style={[styles.navBack, { backgroundColor: themeColors.backgroundColor2 }]}
              onPress={() => navigateToStep(step - 1)}
            />

            <AppButton
              label={t(nextLabelKey, lang)}
              accessibilityLabel={t(nextLabelKey, lang)}
              icon={step === TOTAL_STEPS - 1 ? Check : undefined}
              themeColors={themeColors}
              size="lg"
              fullWidth
              disabled={isFinishing}
              style={styles.navNext}
              onPress={() => navigateToStep(step === 1 ? TOTAL_STEPS : step + 1)}
            />
          </View>
        </Animated.View>
      </View>
      {previewGrid && (
        <ScrollView style={[styles.previewColumn, { borderColor: themeColors.borderColor }]}
          contentContainerStyle={[styles.previewContent, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}>
          <Text accessibilityRole="header" style={[styles.previewTitle, { color: themeColors.textColor }]}>
            {draft.name.trim() || t(DEFAULT_SCHEDULE_NAME_KEY, lang)}
          </Text>
          {previewWeeks.length > 1 && (
            <View style={styles.previewWeeks}>
              {previewWeeks.map(week => (
                <TouchableOpacity key={week} accessibilityRole="button" accessibilityState={{ selected: activePreviewWeek === week }} aria-selected={activePreviewWeek === week}
                  onPress={() => setPreviewWeek(week)} style={[styles.stepLink, { backgroundColor: activePreviewWeek === week ? themeColors.accentColorLight : themeColors.backgroundColor2 }]}>
                  <Text style={{ color: themeColors.textColor }}>{t('common.week', lang, { week })}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
          <WeekGrid grid={previewGrid} embedded showDates={false} previewSchedule={draft} isDark={colorScheme === 'dark'} lang={lang} themeColors={themeColors} />
        </ScrollView>
      )}
      </Animated.View>

    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  columns: { flex: 1, flexDirection: 'row' },
  formColumn: { flexShrink: 0, minHeight: 0 },
  stepList: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignSelf: 'center', maxWidth: CONTENT_MAX_WIDTH, paddingHorizontal: CONTENT_GUTTER, gap: 6, marginBottom: 8 },
  stepLink: { minHeight: 44, paddingHorizontal: 12, borderRadius: 10, justifyContent: 'center' },
  previewColumn: { flex: 1, minWidth: 0, borderLeftWidth: StyleSheet.hairlineWidth },
  previewContent: { paddingHorizontal: 16, gap: 12 },
  previewTitle: { fontSize: 24, fontWeight: '700' },
  previewWeeks: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  header: { position: 'absolute', top: 0, left: 0, right: 0, borderBottomWidth: StyleSheet.hairlineWidth, overflow: 'hidden', backgroundColor: 'transparent', zIndex: 30 },
  headerFade: { position: 'absolute', left: 0, right: 0, height: HEADER_FADE_EXTENT, zIndex: 29 },
  topUtilityBar: { position: 'absolute', left: CONTENT_GUTTER, right: CONTENT_GUTTER, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', zIndex: 40 },
  topUtilityStart: { flexShrink: 1 },
  signInPill: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, borderRadius: 22, borderWidth: 1 },
  signInPillText: { fontSize: 14, fontWeight: '700' },
  dotsWrapper: { position: 'absolute' },
  iconCircle: { position: 'absolute', width: 80, height: 80, borderRadius: 40, alignItems: 'center', justifyContent: 'center' },
  scrollContent: { flexGrow: 1 },
  contentContainer: { position: 'relative', paddingTop: 20, ...(Platform.OS === 'web' && { overflow: 'hidden' }) },
  stepWrapper: { position: 'absolute', top: 20, left: 0, paddingHorizontal: CONTENT_GUTTER },
  stepContent: { alignItems: 'center', alignSelf: 'center', width: '100%', maxWidth: CONTENT_MAX_WIDTH, paddingBottom: 20 },
  centeredTitle: { textAlign: 'center' },
  step1Title: { textAlign: 'center', marginBottom: 24 },
  durationTitle: { marginLeft: 16, marginBottom: 6 },
  title: { ...TYPE.display, textAlign: 'center', marginBottom: 12 },
  subtitle: { fontSize: 16, textAlign: 'center', marginBottom: 40, lineHeight: 24, paddingHorizontal: 10 },
  welcomeTitle: { marginBottom: 10 },
  welcomeSubtitle: { marginBottom: 8 },
  importScheduleCard: { width: '100%', minHeight: 80, borderRadius: 20, borderWidth: 1, padding: 14, marginTop: 20, flexDirection: 'row', alignItems: 'center' },
  importScheduleIcon: { width: 48, height: 48, borderRadius: 15, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  importScheduleText: { flex: 1, paddingRight: 10 },
  importScheduleTitle: { fontSize: 16, fontWeight: '800', marginBottom: 4 },
  importScheduleDesc: { fontSize: 13, lineHeight: 18 },
  restoreSection: { width: '100%', marginTop: 24, gap: 8 },
  restoreTitle: { fontSize: 13, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
  devTools: { width: '100%', marginTop: 16 },
  bottomNavContainer: { alignItems: 'center', paddingHorizontal: CONTENT_GUTTER, paddingTop: 16, paddingBottom: Platform.OS === 'ios' ? 36 : 20, borderTopWidth: StyleSheet.hairlineWidth, position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'transparent', overflow: 'hidden' },
  // The blur fades upward past the bar, so it is not clipped to it.
  softBottomNav: { borderTopWidth: 0, overflow: 'visible' },
  navRow: { flexDirection: 'row', alignItems: 'center', width: '100%', maxWidth: CONTENT_MAX_WIDTH },
  // Same height and corner radius as the 52px "Next" button beside it.
  navBack: { borderRadius: RADIUS.button },
  navNext: { flex: 1, marginLeft: SPACE.lg },
});
