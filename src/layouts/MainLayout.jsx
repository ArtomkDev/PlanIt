import { orbitEnabled } from '../config/storeEdition.cjs';
import { StatusBar } from 'expo-status-bar';
import { requireOptionalNativeModule } from 'expo';
import * as SystemUI from 'expo-system-ui';
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { StyleSheet, View, Text, Animated, AppState, Easing, Appearance, Platform } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useNavigation, useNavigationState } from '@react-navigation/native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { GUEST_AI_OWNER } from '../services/aiQuota';
import { taskAssistantEnabled } from '../config/scheduleRecognition';
import NetworkStatusToast from '../components/NetworkStatusToast';
import { useAccountAccess } from '../pages/Settings/AccountAccessContext';
import PremiumNotice from '../pages/Settings/components/Premium/PremiumNotice';
import { useScheduleActions, useScheduleData, useScheduleSync } from '../context/ScheduleProvider';
import useAppTheme from '../hooks/useAppTheme';
import useGuestSignIn, { GuestSignInContext } from '../hooks/useGuestSignIn';
import { t } from '../utils/i18n';
import { getIOSBlurTint } from '../utils/iosGlass';
import MigrationModal from '../components/modals/MigrationModal';
import ImportScheduleModal from '../components/modals/ImportScheduleModal';
import AppBlur from '../components/ui/AppBlur';
import AppButton from '../components/ui/AppButton';
import BlymLoader, { BLYM_FINISH_MS } from '../components/ui/BlymLoader';
import AdBanner from '../components/AdBanner/AdBanner';
import { useBottomSheetPresentation } from '../context/BottomSheetPresentationContext';
import { useAttachmentImagePreview } from '../context/AttachmentImagePreviewContext';
import { KeyBindingsProvider } from '../context/KeyBindingsContext';
import { OwnerSessionProvider } from '../context/OwnerSessionContext';

import SyncConflictScreen from '../pages/SyncConflict/SyncConflictScreen';
import SchedulePickerSheet from '../pages/Schedule/components/SchedulePickerSheet';
import useReducedMotionPreference from '../hooks/useReducedMotionPreference';

const MainStack = createNativeStackNavigator();

const updateAndroidSystemBars = async (backgroundColor, style) => {
  if (AppState.currentState !== 'active') return;
  try {
    // Expo's public setStyle wrapper discards the native promise in this SDK.
    const navigationBar = requireOptionalNativeModule('ExpoNavigationBar');
    await Promise.all([
      SystemUI.setBackgroundColorAsync(backgroundColor),
      navigationBar?.setStyle(style),
    ]);
  } catch (error) {
    if (error?.code !== 'ERR_MISSING_ACTIVITY') console.warn('Unable to update Android system bars:', error);
  }
};

export default function MainLayout({ guest, onStartupReady, onExitGuest, pendingShareSchedule, onClosePendingShare }) {
  const requestGuestSignIn = useGuestSignIn(onExitGuest);
  const ShareScheduleModal = pendingShareSchedule ? require('../components/modals/ShareScheduleModal').default : null;
  const reduceMotion = useReducedMotionPreference();
  const {
    user,
    schedule,
    schedules,
    isLoading,
    error,
    lang,
    widgetScheduleId,
    global: globalSettings,
  } = useScheduleData();
  const { availableGiftCount } = useAccountAccess();
  const {
    cloudSyncState,
    isOnline,
    conflictQueue,
    handleResolveConflict,
  } = useScheduleSync();
  const {
    retryInitialization,
    selectWidgetSchedule,
  } = useScheduleActions();

  const navigation = useNavigation();
  const activeRoute = useNavigationState((state) => {
    let route = state.routes[state.index ?? 0];
    while (route?.state) {
      route = route.state.routes[route.state.index ?? 0];
    }
    return route?.name;
  });
  const isBannerRoute = ['ScheduleTab', 'TasksTab', 'AssistantTab'].includes(activeRoute);
  const { hasPresentedSheets } = useBottomSheetPresentation();
  const { isImagePreviewOpen } = useAttachmentImagePreview();

  const [isFatalTimeout, setIsFatalTimeout] = useState(false);
  const [retrySequence, setRetrySequence] = useState(0);
  const [confirmedEmptyScope, setConfirmedEmptyScope] = useState(null);
  const [showWidgetConfig, setShowWidgetConfig] = useState(false);
  const [importModalVisible, setImportModalVisible] = useState(false);
  const [notificationsPopoverVisible, setNotificationsPopoverVisible] = useState(false);

  const [assistantUpdates, setAssistantUpdates] = useState(null);
  const onAssistantPending = useCallback((uid, id, count) => {
    setAssistantUpdates(previous => {
      const pending = previous?.uid === uid ? { ...previous.pending } : {};
      if (count) pending[id] = count;
      else delete pending[id];
      return { uid, pending };
    });
  }, []);
  const assistantOwner = guest ? GUEST_AI_OWNER : user?.emailVerified ? user.uid : null;
  const AssistantNotice = taskAssistantEnabled && assistantOwner
    ? require('../pages/Settings/components/Premium/AssistantNotice').default : null;
  const FocusUpdates = globalSettings?.focus?.run
    ? require('../pages/Tasks/components/FocusUpdates').default : null;
  const WeeklyPlanUpdates = orbitEnabled && globalSettings?.weeklyPlan?.options?.auto === true
    ? require('../pages/Settings/components/Premium/WeeklyPlanUpdates').default : null;
  const hasSchedules = schedules && schedules.length > 0;
  const hasUsableSchedule = hasSchedules && !!schedule;
  const emptyStateScope = guest ? 'guest' : (user?.uid || 'none');
  const hasConfirmedEmptyState = confirmedEmptyScope === emptyStateScope;
  // Network/sync errors must never hide an already loaded schedule behind the
  // destructive recovery screen. That screen is only for an actual unusable
  // data state; expected conflicts are handled by SyncConflictScreen.
  const hasFatalDataError = !!error && !hasUsableSchedule;
  const canConfirmEmptyState = (
    !isLoading
    && !hasSchedules
    && !hasFatalDataError
    && (guest || !user || cloudSyncState === 'synced' || cloudSyncState === 'offline')
  );
  // Once an authoritative empty state has been observed, keep onboarding
  // mounted through transient syncing/cache metadata changes. It is dismissed
  // only when the user actually creates (or receives) an active schedule.
  const showOnboarding = !hasSchedules && (hasConfirmedEmptyState || canConfirmEmptyState);
  const isInitialSync = (
    user
    && !guest
    && !hasSchedules
    && !hasConfirmedEmptyState
    && cloudSyncState === 'syncing'
  );
  const isBlocking = isLoading || isInitialSync || hasFatalDataError || (hasSchedules && !schedule);
  const isErrorState = hasFatalDataError || isFatalTimeout;

  const [showOverlay, setShowOverlay] = useState(true);
  const [contentLayout, setContentLayout] = useState(null);
  // Tabs can lay out before the first sync confirms that onboarding is the initial screen.
  const hasContentLayout = onStartupReady
    ? contentLayout === (showOnboarding ? 'Onboarding' : 'Tabs')
    : contentLayout !== null;
  const overlayOpacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    let active = true;
    const checkIntent = async () => {
      try {
        const intentStr = await AsyncStorage.getItem('widget_intent');
        if (!intentStr || !active) return;

        await AsyncStorage.removeItem('widget_intent');
        const intent = JSON.parse(intentStr);
        if (active && Date.now() - intent.timestamp < 5000 && intent.action === 'OPEN_SCHEDULE_SELECTOR') {
          setShowWidgetConfig(true);
        }
      } catch (e) {}
    };

    checkIntent();

    const subscription = AppState.addEventListener('change', (nextAppState) => {
      if (nextAppState === 'active') {
        checkIntent();
      }
    });

    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (hasSchedules) {
      setConfirmedEmptyScope(null);
      return;
    }
    if (canConfirmEmptyState) {
      setConfirmedEmptyScope(emptyStateScope);
    }
  }, [hasSchedules, canConfirmEmptyState, emptyStateScope]);

  useEffect(() => {
    let timer;
    if (isBlocking || !hasContentLayout) {
      timer = setTimeout(() => {
        setIsFatalTimeout(true);
      }, 12000);
      
      setShowOverlay(true);
      Animated.timing(overlayOpacity, {
        toValue: 1,
        duration: reduceMotion ? 0 : 160,
        useNativeDriver: Platform.OS !== 'web',
      }).start();
    } else {
      setIsFatalTimeout(false);
      if (onStartupReady) {
        setShowOverlay(false);
        return;
      }
      Animated.timing(overlayOpacity, {
        toValue: 0,
        duration: reduceMotion ? 0 : BLYM_FINISH_MS,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: Platform.OS !== 'web',
      }).start(({ finished }) => {
        if (finished) setShowOverlay(false);
      });
    }

    return () => {
      clearTimeout(timer);
      overlayOpacity.stopAnimation();
    };
  }, [isBlocking, hasContentLayout, overlayOpacity, reduceMotion, retrySequence, onStartupReady]);

  useEffect(() => {
    if (onStartupReady) onStartupReady(isErrorState || (!isBlocking && hasContentLayout && !showOverlay));
  }, [onStartupReady, isErrorState, isBlocking, hasContentLayout, showOverlay]);

  const handleRetry = () => {
    setIsFatalTimeout(false);
    setRetrySequence(sequence => sequence + 1);
    retryInitialization();
  };

  const handleAddScheduleFromWidgetPicker = () => {
    navigation.navigate("Tabs", {
      screen: "SettingsTab",
      params: {
        screen: "ScheduleEditorScreen",
        initial: false,
        params: { isNew: true },
      },
    });
  };

  const { colors: themeColors, colorScheme, mode } = useAppTheme();
  const parentInsets = useSafeAreaInsets();
  const [bannerOccupiesTop, setBannerOccupiesTop] = useState(false);
  const contentInsets = useMemo(
    () => (bannerOccupiesTop ? { ...parentInsets, top: 0 } : parentInsets),
    [bannerOccupiesTop, parentInsets],
  );
  const isLightMode = colorScheme === 'light';
  const isIOS = Platform.OS === 'ios';
  const shouldShowBanner = hasSchedules && isBannerRoute && !isBlocking && !showOverlay && conflictQueue.length === 0;
  const bannerVisible = shouldShowBanner && !hasPresentedSheets && !isImagePreviewOpen
    && !notificationsPopoverVisible && !importModalVisible && !showWidgetConfig;

  useEffect(() => {
    if (Platform.OS !== 'android') return;

    const apply = () => updateAndroidSystemBars(themeColors.backgroundColorTabNavigator, isLightMode ? 'dark' : 'light');
    apply();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') apply();
    });
    return () => subscription.remove();
  }, [themeColors.backgroundColorTabNavigator, isLightMode]);

  useEffect(() => {
    if (Platform.OS !== 'android') return;

    return () => {
      updateAndroidSystemBars(null, Appearance.getColorScheme() === 'dark' ? 'light' : 'dark');
    };
  }, []);

  return (
    <GuestSignInContext.Provider value={requestGuestSignIn}>
    <OwnerSessionProvider user={user} lang={lang}>
    <KeyBindingsProvider overrides={globalSettings?.keyBindings}>
      {orbitEnabled && user?.uid && !isLoading && <PremiumNotice key={`premium-${user.uid}`} uid={user.uid} lang={lang}
        canWelcome={isOnline && !onStartupReady && !showOverlay && !isBlocking && !conflictQueue.length
          && !hasPresentedSheets && !isImagePreviewOpen && !importModalVisible && !showWidgetConfig
          && !notificationsPopoverVisible && !pendingShareSchedule} />}
      {AssistantNotice && <AssistantNotice key={`assistant-${assistantOwner}`} uid={assistantOwner} lang={lang} schedules={schedules}
        onPending={onAssistantPending} />}
      {WeeklyPlanUpdates && <WeeklyPlanUpdates />}
      {FocusUpdates && <FocusUpdates />}
    <View style={{ flex: 1, backgroundColor: themeColors.backgroundColor }}>
      <StatusBar style={isLightMode ? 'dark' : 'light'} />

      <AdBanner visible={bannerVisible} reserveSpace={shouldShowBanner} onSpaceChange={setBannerOccupiesTop}
        showWithKeyboard={Platform.OS === 'android' && activeRoute === 'AssistantTab'} />

      {/* Reuse the root safe-area insets instead of nesting a native SafeAreaProvider inside the
          transformed sheet backdrop, which causes iOS to report shrunk/zero insets during sheet animations. */}
      <SafeAreaInsetsContext.Provider value={contentInsets}>
        <View style={styles.container} accessibilityElementsHidden={showOverlay || conflictQueue.length > 0}
          importantForAccessibility={showOverlay || conflictQueue.length > 0 ? 'no-hide-descendants' : 'auto'}>
          <View style={{ flex: 1 }}>
            <MainStack.Navigator
              screenOptions={{ headerShown: false, animation: reduceMotion || onStartupReady ? 'none' : 'fade', animationDuration: 220 }}
            >
              {showOnboarding ? (
                <MainStack.Screen name="Onboarding">
                  {() => {
                    const OnboardingWizard = require('../pages/Onboarding/OnboardingWizard').default;
                    return <OnboardingWizard
                      onLayout={() => setContentLayout('Onboarding')}
                      onImportSchedule={() => setImportModalVisible(true)}
                      onRecognizeSchedule={() => setImportModalVisible('recognition')}
                    />;
                  }}
                </MainStack.Screen>
              ) : (
                <MainStack.Screen name="Tabs">
                  {() => {
                    const TabNavigator = require('../navigation/TabNavigator').default;
                    return <TabNavigator starting={!!onStartupReady} screenProps={{ guest, onExitGuest,
                      orbitGiftCount: !guest && user?.emailVerified ? availableGiftCount : 0,
                      assistantPending: AssistantNotice && assistantUpdates?.uid === assistantOwner ? assistantUpdates.pending : undefined,
                    }} onNotificationsPopoverVisibilityChange={setNotificationsPopoverVisible}
                      onLayout={() => setContentLayout('Tabs')} />;
                  }}
                </MainStack.Screen>
              )}
            </MainStack.Navigator>
          </View>
          {/* Inside the content area so the capsule starts below a top ad banner instead of covering it. */}
          <NetworkStatusToast />
        </View>
      </SafeAreaInsetsContext.Provider>

      <SchedulePickerSheet
        visible={showWidgetConfig}
        onClose={() => setShowWidgetConfig(false)}
        selectedScheduleId={widgetScheduleId}
        onSelectSchedule={selectWidgetSchedule}
        onAddSchedule={handleAddScheduleFromWidgetPicker}
        variant="widget"
        testID="widget-schedule-sheet"
      />

      {showOverlay && (!onStartupReady || isErrorState) && (
        <Animated.View
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          accessibilityLabel={isErrorState ? t('main_layout.fatal_title', lang) : t('schedule.loading', lang)}
          accessibilityViewIsModal
          style={[StyleSheet.absoluteFill, styles.overlay, { backgroundColor: themeColors.backgroundColor, opacity: overlayOpacity }]}>
          {isErrorState ? (
            <>
              <AppBlur style={StyleSheet.absoluteFill} intensity={25}
                material={isIOS ? 'thick' : undefined}
                tint={isIOS ? getIOSBlurTint(mode, 'thick') : isLightMode ? 'light' : 'dark'} />
              <View style={[
                styles.overlayContent,
                { backgroundColor: isLightMode ? 'rgba(255,255,255,0.85)' : 'rgba(30,30,30,0.85)' },
                isIOS && [styles.iosOverlayContent, { borderColor: themeColors.borderColor }],
              ]}>
                <View style={styles.fatalBox}>
                  <Text style={[styles.fatalTitle, { color: themeColors.textColor }]}>
                    {t('main_layout.fatal_title', lang)}
                  </Text>
                  <Text style={[styles.fatalDesc, { color: themeColors.textColor2 }]}>
                    {t('main_layout.fatal_desc', lang)}
                  </Text>
                  <AppButton
                    variant="primary" size="lg" fullWidth themeColors={themeColors}
                    label={t('common.retry', lang)}
                    accessibilityLabel={t('common.retry', lang)}
                    onPress={handleRetry}
                  />
                </View>
              </View>
            </>
          ) : (
            <BlymLoader done={!isBlocking && hasContentLayout} />
          )}
        </Animated.View>
      )}

      {!guest && user?.uid && (
        <MigrationModal userId={user.uid} />
      )}

      <SyncConflictScreen 
        conflictQueue={conflictQueue}
        handleResolveConflict={handleResolveConflict}
        lang={lang}
      />

      <ImportScheduleModal
        visible={!!importModalVisible}
        initialRecognition={importModalVisible === 'recognition'}
        onClose={() => setImportModalVisible(false)}
      />
      {ShareScheduleModal && <ShareScheduleModal visible={!showOverlay && !isBlocking}
        scheduleToShare={pendingShareSchedule} initialMethod="code" onClose={onClosePendingShare} />}
    </View>
    </KeyBindingsProvider>
    </OwnerSessionProvider>
    </GuestSignInContext.Provider>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  overlay: { zIndex: 1000, justifyContent: 'center', alignItems: 'center' },
  overlayContent: { padding: 24, borderRadius: 20, alignItems: 'center', justifyContent: 'center', width: '85%', maxWidth: 400, elevation: 10 },
  iosOverlayContent: { borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth },
  fatalBox: { alignItems: 'center', width: '100%' },
  fatalTitle: { fontSize: 18, fontWeight: 'bold', marginBottom: 10, textAlign: 'center' },
  fatalDesc: { fontSize: 14, textAlign: 'center', marginBottom: 24, lineHeight: 20 },
});
