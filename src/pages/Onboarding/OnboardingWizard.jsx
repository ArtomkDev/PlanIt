import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ScrollView,
  Animated, Easing, KeyboardAvoidingView, Platform,
  PanResponder, useColorScheme, BackHandler, Keyboard
} from 'react-native';
import GradientBackground from '../../components/ui/GradientBackground';
import {
  CalendarDots, Clock,
  HandWaving, PencilSimple, CaretLeft,
  CaretRight, Check, Bell, DownloadSimple, ArrowCounterClockwise
} from 'phosphor-react-native';

import { useScheduleActions, useScheduleData } from '../../context/ScheduleProvider';
import { useAppDialog } from '../../context/AppDialogContext';
import { t } from '../../utils/i18n';
import { DEFAULT_SCHEDULE_NAME_KEY, getScheduleDisplayName } from '../../utils/scheduleDisplay';
import themes from '../../config/themes';
import defaultSchedule from '../../config/defaultSchedule';
import AppBlur from '../../components/ui/AppBlur';
import AppButton from '../../components/ui/AppButton';
import TabSwitcher from '../../components/ui/TabSwitcher';
import IconButton from '../../components/ui/IconButton';
import SettingsRow from '../../components/ui/SettingsKit/SettingsRow';
import { CONTROL_HEIGHT, RADIUS, SPACE, TYPE } from '../../config/uiTokens';
import ScheduleIdentityEditor from '../../components/ScheduleIdentityEditor';
import ScheduleCycleEditor from '../../components/ScheduleCycleEditor';
import SchedulePreferencesEditor from '../../components/SchedulePreferencesEditor';
import ScheduleTimeEditor from '../../components/ScheduleTimeEditor';
import { triggerHaptic } from '../../utils/haptics';
import { normalizeScheduleReminder } from '../../utils/reminderSettings';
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
const CONTENT_MAX_WIDTH = 560;
const CONTENT_GUTTER = 16;
const STEP_INDICES = Array.from({ length: TOTAL_STEPS }, (_, index) => index);
const INITIAL_STEP_HEIGHTS = Array.from({ length: TOTAL_STEPS }, () => 400);
const ICONS = [HandWaving, PencilSimple, CalendarDots, Clock, Bell];
const expandFirstOutputRange = (firstValue, restValue) => [
  firstValue,
  ...Array.from({ length: TOTAL_STEPS - 1 }, () => restValue),
];

export default function OnboardingWizard({ onImportSchedule, onLayout }) {
  const { width: windowWidth, windowClass, isShort } = useWindowClass();
  const insets = useSafeAreaInsets();
  const availableWidth = windowWidth - insets.left - insets.right;
  const wide = !isShort && ['expanded', 'large', 'xlarge'].includes(windowClass);
  const width = wide ? Math.min(560, Math.round(availableWidth * 0.44)) : availableWidth;
  const reduceMotion = useReducedMotionPreference();
  const colorScheme = useColorScheme();
  const { lang, global, deletedSchedules = [] } = useScheduleData();
  const dialog = useAppDialog();
  const { addSchedule, setGlobalDraft, restoreSchedule } = useScheduleActions();
  const [restoringId, setRestoringId] = useState(null);
  const restoringRef = useRef(false);
  const restorable = useMemo(() => [...deletedSchedules]
    .sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0)), [deletedSchedules]);

  const rawTheme = global?.theme?.[0];
  const defaultMode = colorScheme === 'dark' ? 'dark' : 'light';
  const mode = rawTheme === 'system' ? defaultMode : (rawTheme || defaultMode);
  const accent = global?.theme?.[1] || 'blue';
  const themeColors = useMemo(() => themes.getColors(mode, accent), [mode, accent]);

  const [step, setStep] = useState(0);
  const [stepHeights, setStepHeights] = useState(INITIAL_STEP_HEIGHTS);
  const [isFinishing, setIsFinishing] = useState(false);
  // The quick path ends on the identity step, so the dots count the optional steps only once they are opened.
  const [optionalStepsOpened, setOptionalStepsOpened] = useState(false);
  useEffect(() => { if (step >= 2) setOptionalStepsOpened(true); }, [step]);
  const dotCount = optionalStepsOpened ? TOTAL_STEPS : 2;
  const finishStartedRef = useRef(false);

  const scrollY = useRef(new Animated.Value(0)).current;
  const scrollViewRef = useRef(null);
  const position = useRef(new Animated.Value(0)).current;
  const currentPosRef = useRef(0);
  const swipeStartPos = useRef(0);

  useEffect(() => {
    scrollViewRef.current?.scrollTo({ y: 0, animated: false });
    scrollY.setValue(0);
    Keyboard.dismiss();
  }, [step, scrollY]);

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
      useNativeDriver: true,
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
    draft, getCycleWeekStart(draft, activePreviewWeek), undefined, { showAllSlots: true },
  ) : null, [wide, draft, activePreviewWeek]);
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
    triggerHaptic("success");
    const finalRepeat = normalizeScheduleRepeat(draft.repeat);
    const scheduleId = generateId();
    addSchedule({
      ...draft,
      id: scheduleId,
      name: draft.name.trim() || t(DEFAULT_SCHEDULE_NAME_KEY, lang),
      repeat: finalRepeat,
      duration: Number(draft.slotDurations[0]),
      slotDurations: draft.slotDurations.map(Number),
      breaks: draft.breaks.map(Number),
      starting_week: draft.starting_week,
      reminder: normalizeScheduleReminder(draft.reminder),
      taskAutoLinkMode: getTaskAutoLinkMode(draft),
      color: draft.color,
    });
    setGlobalDraft(prev => ({ ...prev, currentScheduleId: scheduleId }));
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
        useNativeDriver: true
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
        if (finished) handleFinishRef.current();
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

  const contentEdge = Math.max(CONTENT_GUTTER, (width - CONTENT_MAX_WIDTH) / 2);
  const firstHeaderHeight = 148 + insets.top;
  const compactH = 64 + insets.top;
  const compactIconTop = insets.top - 12;
  const compactDotsTop = insets.top + 25;
  const compactContentSpacerHeight = compactH + (Platform.OS === 'ios' ? 14 : 18);
  const compactInputRange = [0, 0.4, ...STEP_INDICES.slice(1)];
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
  const dynamicBorderColor = scrollY.interpolate({ inputRange: [0, 20], outputRange: ['transparent', themeColors.borderColor], extrapolate: 'clamp' });

  const iconTop = position.interpolate({ inputRange: STEP_INDICES, outputRange: expandFirstOutputRange(28 + insets.top, compactIconTop), extrapolate: 'clamp' });
  const iconLeft = position.interpolate({ inputRange: compactInputRange, outputRange: [width / 2 - 40, ...Array.from({ length: TOTAL_STEPS }, () => contentEdge - 12)], extrapolate: 'clamp' });
  const iconScale = position.interpolate({ inputRange: STEP_INDICES, outputRange: expandFirstOutputRange(1, 0.5), extrapolate: 'clamp' });

  const dotsTop = position.interpolate({ inputRange: STEP_INDICES, outputRange: expandFirstOutputRange(124 + insets.top, compactDotsTop), extrapolate: 'clamp' });
  const dotsLeft = position.interpolate({ inputRange: STEP_INDICES, outputRange: expandFirstOutputRange(width / 2 - (optionalStepsOpened ? 40 : 24), contentEdge + 68), extrapolate: 'clamp' });

  const renderStep0 = () => (
    <View style={styles.stepContent}>
      <Text style={[styles.title, styles.welcomeTitle, { color: themeColors.textColor }]}>{t('onboarding.welcome_main_title', lang)}</Text>
      <Text style={[styles.subtitle, styles.welcomeSubtitle, { color: themeColors.textColor2 }]}>{t('onboarding.welcome_main_desc', lang)}</Text>
      <AppButton label={t('onboarding.create_manually', lang)} onPress={() => navigateToStep(1)}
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
          {React.createElement(require('../../components/development/CreateTestScheduleButton').default, { themeColors })}
        </View>
      )}
    </View>
  );

  const renderStep1 = () => (
    <View style={styles.stepContent}>
      <Text style={[styles.title, { color: themeColors.textColor, textAlign: 'center' }]}>{t('onboarding.welcome_title', lang)}</Text>
      <Text style={[styles.subtitle, { color: themeColors.textColor2, textAlign: 'center', marginBottom: 30 }]}>{t('onboarding.welcome_subtitle', lang)}</Text>
      <ScheduleIdentityEditor value={draft} onChange={setDraft} themeColors={themeColors} lang={lang} active={step === 1} />
      <View style={{ width: '100%', marginTop: 20 }}>
        <Text style={{ color: themeColors.textColor2, marginBottom: 8 }}>{t('settings.menu.duration.title', lang)}</Text>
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
      <Text style={[styles.title, { color: themeColors.textColor }]}>{t('onboarding.step2_title', lang)}</Text>
      <Text style={[styles.subtitle, { color: themeColors.textColor2, marginBottom: 20 }]}>{t('onboarding.step2_desc', lang)}</Text>
      <ScheduleCycleEditor value={draft} onChange={setDraft} themeColors={themeColors} lang={lang} active={step === 2} title={null} />
    </View>
  );

  const renderStep3 = () => (
    <View style={styles.stepContent}>
      <Text style={[styles.title, { color: themeColors.textColor, textAlign: 'center' }]}>{t('onboarding.step3_title', lang)}</Text>
      <Text style={[styles.subtitle, { color: themeColors.textColor2, textAlign: 'center', marginBottom: 20 }]}>{t('onboarding.step3_desc', lang)}</Text>
      
      <ScheduleTimeEditor value={draft} onChange={setDraft} themeColors={themeColors} lang={lang} mode={mode} active={step === 3} />
    </View>
  );

  const renderStep4 = () => (
    <View style={styles.stepContent}>
      <Text style={[styles.title, { color: themeColors.textColor, textAlign: 'center' }]}>{t('onboarding.step4_title', lang)}</Text>
      <Text style={[styles.subtitle, { color: themeColors.textColor2, textAlign: 'center', marginBottom: 20 }]}>{t('onboarding.step4_desc', lang)}</Text>

      <View style={{ width: '100%' }}>
        <SchedulePreferencesEditor value={draft} onChange={setDraft} themeColors={themeColors} lang={lang}
          active={step === 4} />
      </View>

    </View>
  );

  const stepsRenderers = [renderStep0, renderStep1, renderStep2, renderStep3, renderStep4];
  const stepLabels = ['onboarding.welcome_badge', 'onboarding.welcome_title', 'onboarding.step2_title', 'onboarding.step3_title', 'onboarding.step4_title'];

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: themeColors.backgroundColor, paddingLeft: insets.left, paddingRight: insets.right }]}
      onLayout={onLayout}
      behavior="padding"
      enabled={Platform.OS === 'ios'}
      {...panResponder.panHandlers}
    >
      <Animated.View style={[styles.columns, { opacity: exitOpacity, transform: [{ scale: exitScale }, { translateY: exitTranslateY }] }]}>
      <View style={[styles.formColumn, { width }]}>
        
        <Animated.ScrollView
          ref={scrollViewRef}
          contentContainerStyle={[styles.scrollContent, { paddingBottom: (showNavButtons ? 110 : 24) + insets.bottom }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'web' ? 'none' : 'on-drag'}
          scrollEventThrottle={Platform.OS === 'android' ? 32 : 16}
          removeClippedSubviews={Platform.OS === 'android'}
          onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: false })}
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

        <Animated.View style={[styles.header, { height: headerHeight, backgroundColor: themeColors.backgroundColor, borderBottomColor: dynamicBorderColor }]}>
          {/* Wide windows list the steps by name, so the progress dots would repeat them. */}
          {!wide && (
            <Animated.View style={[styles.dotsWrapper, { top: dotsTop, left: dotsLeft }]}>
              {Array.from({ length: dotCount }).map((_, idx) => {
                const dotWidth = position.interpolate({ inputRange: [idx - 1, idx, idx + 1], outputRange: [8, 24, 8], extrapolate: 'clamp' });
                const dotColor = position.interpolate({ inputRange: [idx - 1, idx], outputRange: [themeColors.borderColor, themeColors.accentColor], extrapolate: 'clamp' });
                return <Animated.View key={idx} style={[styles.dot, { width: dotWidth, backgroundColor: dotColor }]} />;
              })}
            </Animated.View>
          )}

          <GradientBackground
            component={Animated.View}
            colors={[themeColors.accentColor + '30', themeColors.accentColor + '05']}
            angle={90}
            fallbackColor={themeColors.accentColor + '18'}
            style={[styles.iconCircle, { top: iconTop, left: iconLeft, transform: [{ scale: iconScale }] }]}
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
            { 
              borderTopColor: themeColors.borderColor,
              paddingBottom: Math.max(insets.bottom, 16),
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
          <View style={StyleSheet.absoluteFill}>
            <AppBlur style={StyleSheet.absoluteFill} />
          </View>
          <View style={styles.navRow}>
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
          <WeekGrid grid={previewGrid} embedded showDates={false} previewSchedule={draft} isDark={mode !== 'light'} lang={lang} themeColors={themeColors} />
        </ScrollView>
      )}
      </Animated.View>

    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  columns: { flex: 1, flexDirection: 'row' },
  formColumn: { flexShrink: 0, minHeight: 0 },
  stepList: { paddingHorizontal: CONTENT_GUTTER, gap: 2 },
  stepLink: { minHeight: 44, paddingHorizontal: 12, borderRadius: 10, justifyContent: 'center' },
  previewColumn: { flex: 1, minWidth: 0, borderLeftWidth: StyleSheet.hairlineWidth },
  previewContent: { paddingHorizontal: 16, gap: 12 },
  previewTitle: { fontSize: 24, fontWeight: '700' },
  previewWeeks: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  header: { position: 'absolute', top: 0, left: 0, right: 0, borderBottomWidth: StyleSheet.hairlineWidth, overflow: 'hidden', backgroundColor: 'transparent', zIndex: 30 },
  dotsWrapper: { position: 'absolute', flexDirection: 'row', alignItems: 'center' },
  dot: { height: 8, borderRadius: 4, marginHorizontal: 4 },
  iconCircle: { position: 'absolute', width: 80, height: 80, borderRadius: 40, alignItems: 'center', justifyContent: 'center' },
  scrollContent: { flexGrow: 1 },
  contentContainer: { position: 'relative', paddingTop: 20, ...(Platform.OS === 'web' && { overflow: 'hidden' }) },
  stepWrapper: { position: 'absolute', top: 20, left: 0, paddingHorizontal: CONTENT_GUTTER },
  stepContent: { alignItems: 'center', alignSelf: 'center', width: '100%', maxWidth: CONTENT_MAX_WIDTH, paddingBottom: 20 },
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
  navRow: { flexDirection: 'row', alignItems: 'center', width: '100%', maxWidth: CONTENT_MAX_WIDTH },
  // Same height and corner radius as the 52px "Next" button beside it.
  navBack: { borderRadius: RADIUS.button },
  navNext: { flex: 1, marginLeft: SPACE.lg },
});
