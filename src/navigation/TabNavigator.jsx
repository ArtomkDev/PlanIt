import { orbitEnabled } from '../config/storeEdition.cjs';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeBottomTabNavigator } from '@react-navigation/bottom-tabs/unstable';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { ThemeProvider, useIsFocused, useTheme } from '@react-navigation/native';
import React, { useCallback, useMemo, useRef, useEffect, useState } from 'react';
import {
  PanResponder,
  Platform,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { CalendarDots, CheckSquare, GearSix, Sparkle } from 'phosphor-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Reanimated, {
  cancelAnimation,
  Easing,
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import themes from '../config/themes';
import { getTabBarHeight, RAIL_WIDTH, SIDEBAR_WIDTH } from '../config/layoutMetrics';
import { taskAssistantEnabled } from '../config/scheduleRecognition';
import { useScheduleData, useScheduleLayout } from '../context/ScheduleProvider';
import { useAppDialog } from '../context/AppDialogContext';
import { NotificationDrawerProvider } from '../context/NotificationDrawerContext';
import { TaskScheduleFilterProvider, useTaskScheduleFilter } from '../context/TaskScheduleFilterContext';
import { ScheduleDateProvider } from '../context/ScheduleDateContext';
import { StudyBackgroundContext } from '../context/StudyBackgroundContext';
import { formatBadge } from '../components/ui/MenuItem';
import { ScreenErrorBoundary } from '../components/ErrorBoundary';
import DeferredWindow from '../components/DeferredWindow';
import PlanItTabBar from './PlanItTabBar';
import PlanItSidebar from './PlanItSidebar';
import useGuestSignIn from '../hooks/useGuestSignIn';
import { usesNativeTabBar } from './navigationMetrics';
import {
  BOTTOM_BAR_PHOTO_TAB_TRANSITION, BOTTOM_BAR_TAB_TRANSITION, SIDEBAR_PHOTO_TAB_TRANSITION, SIDEBAR_TAB_TRANSITION,
} from './tabSceneTransition';
import FocusReveal, { supportsFocusBlur } from '../components/ui/FocusReveal';
import Popover from '../components/ui/Popover';
import useNavigationPlacement from '../hooks/useNavigationPlacement';
import useWindowClass from '../hooks/useWindowClass';
import { getSettingsBackdropTab, isSettingsDialog } from '../layouts/SettingsPresentationContext';
import { t } from '../utils/i18n';
import { canEditLiveSchedule } from '../../shared/livePermissions.cjs';
import Schedule from '../pages/Schedule/Schedule';
import { triggerHaptic } from '../utils/haptics';
import { getDisplayCornerRadius } from '../utils/displayCornerRadius';
import { supportsAppIcons } from '../services/appIconService';
import useReducedMotionPreference from '../hooks/useReducedMotionPreference';
import useReduceTransparencyPreference from '../hooks/useReduceTransparencyPreference';
import { resolveStudyBackground, STUDY_BACKGROUND_SCREENS } from '../utils/studyBackground';

const Tab = createBottomTabNavigator();
const NativeTab = Platform.OS === 'ios' ? createNativeBottomTabNavigator() : null;
const Stack = createNativeStackNavigator();
const TAB_BACKGROUNDS = { ScheduleTab: 'schedule', TasksTab: 'tasks', AssistantTab: 'assistant', SettingsTab: 'settings' };
const settingsAssistant = route => {
  const stack = route?.name === 'SettingsTab' && route.state;
  const screen = stack?.routes?.[stack.index];
  return screen?.name === 'TaskAssistant' ? screen : null;
};
const DRAWER_OPEN_DURATION = 360;
const DRAWER_CLOSE_DURATION = 240;
const DRAWER_MOTION_EASING = Easing.bezier(0.2, 0, 0, 1);
const isIOS = Platform.OS === 'ios';
// Without the native full-panel blur, only the inbox list comes into focus as the app slides away.
const INBOX_FAR_BLUR = 24;
// Beside the sidebar the inbox is a tall panel with room for its filters and two-line cards.
const NOTIFICATION_POPOVER_WIDTH = 460;
const NOTIFICATION_POPOVER_MAX_HEIGHT = 760;
const NOTIFICATION_POPOVER_MARGIN = 24;
const getNativeTabIcon = (name, selectedName = name) => ({ focused }) => ({
  type: 'sfSymbol',
  name: focused ? selectedName : name,
});
const EmptyScreen = () => null;
const getGeneralSettings = () => require('../pages/Settings/components/preferences/GeneralSettings').default;
const settingsScreenLayout = ({ route, children }) => (
  <ScreenErrorBoundary name={route.name}>{children}</ScreenErrorBoundary>
);

const TabWindow = ({ children }) => <DeferredWindow hidden={!useIsFocused()}>{children}</DeferredWindow>;

function NativeAssistantGesture({ state, navigation, children }) {
  const index = state.routes.findIndex(route => route.name === 'AssistantTab');
  const target = state.routes[index]?.key;
  useEffect(() => {
    if (!target) return;
    const { watchAssistantTab } = require('../services/assistantDictation');
    return watchAssistantTab(index, () => {
      triggerHaptic('longPress');
      navigation.emit({ type: 'tabLongPress', target });
    });
  }, [index, target, navigation]);
  return children;
}

function SettingsStack({ screenProps, navigation, route }) {
  const { global: globalSettings, lang } = useScheduleData();
  const embedded = useNavigationPlacement() !== 'bottom';
  const { supportsWideLayout } = useWindowClass();
  const reduceMotion = useReducedMotionPreference();
  const [mode, accent] = globalSettings?.theme || ["light", "blue"];
  const themeColors = themes.getColors(mode, accent);
  const SettingsLayer = require('../pages/Settings/SettingsLayer').default;
  const accountFormOptions = embedded ? { presentation: 'transparentModal', contentStyle: { backgroundColor: 'transparent' } } : undefined;
  // On a phone the overview shares the tab backdrop. Pushed pages carry their own copy.
  const background = React.useContext(StudyBackgroundContext);
  const seeThrough = !embedded && background;
  const stackAnimation = embedded || reduceMotion
    ? 'none'
    : (Platform.OS === 'ios' ? 'default' : 'slide_from_right');
  return (
    <SettingsLayer navigation={navigation} route={route} screenProps={screenProps} themeColors={themeColors} embedded={embedded}
      seeThrough={seeThrough} lang={lang}>
      <Stack.Navigator
        screenLayout={settingsScreenLayout}
        screenOptions={{
          headerShown: false,
          gestureEnabled: true,
          freezeOnBlur: false,
          animation: stackAnimation,
          contentStyle: { backgroundColor: themeColors.backgroundColor },
        }}
      >
        <Stack.Screen name="SettingsOverview" options={seeThrough ? { contentStyle: { backgroundColor: 'transparent' } } : undefined}>
          {props => {
            const Settings = require('../pages/Settings/Settings').default;
            return <Settings {...props} {...screenProps} />;
          }}
        </Stack.Screen>
        
        <Stack.Screen name="ScheduleSwitcher" getComponent={() => require('../pages/Settings/components/ScheduleSwitcher').default} />
        <Stack.Screen name="ScheduleEditorScreen" getComponent={() => require('../pages/Settings/components/ScheduleEditorScreen').default} />
        <Stack.Screen name="Theme" getComponent={() => require('../pages/Settings/components/preferences/ThemeSettings').default} />
        <Stack.Screen name="Navigation" getComponent={embedded ? getGeneralSettings : () => require('../pages/Settings/components/preferences/NavigationSettings').default} />
        {Platform.OS !== 'web' && supportsAppIcons && (
          <Stack.Screen name="AppIcon" getComponent={() => require('../pages/Settings/components/preferences/AppIconSettings').default} />
        )}
        <Stack.Screen name="Language" getComponent={embedded ? getGeneralSettings : () => require('../pages/Settings/components/preferences/LanguageSettings').default} />
        {supportsWideLayout && <Stack.Screen name="General" getComponent={getGeneralSettings} />}
        {supportsWideLayout && Platform.OS === 'web' && <Stack.Screen name="KeyboardShortcuts" getComponent={() => require('../pages/Settings/components/preferences/KeyboardShortcutsSettings').default} />}
        <Stack.Screen name="ResetDB" getComponent={() => require('../pages/Settings/components/ResetDB').default} />
        <Stack.Screen name="AboutApp" getComponent={() => require('../pages/Settings/components/AboutApp').default} />
        <Stack.Screen name="Diagnostics" getComponent={() => require('../pages/Settings/components/Diagnostics').default} />
        <Stack.Screen name="LegalDocument" getComponent={() => require('../pages/Settings/components/LegalDocumentScreen').default} />
        <Stack.Screen name="DeviceManagement" getComponent={() => require('../pages/Settings/components/managers/DeviceManagement').default} />
        <Stack.Screen name="NotificationsScreen" getComponent={() => require('../pages/Settings/components/NotificationsScreen').default} />
        <Stack.Screen name="FileLibrary" getComponent={() => require('../pages/Settings/components/FileLibraryScreen').default} />
        {orbitEnabled && <>
          <Stack.Screen name="Premium" getComponent={() => require('../pages/Settings/components/Premium/PremiumScreen').default} />
          <Stack.Screen name="WeeklyPlanner" getComponent={() => require('../pages/Settings/components/Premium/PremiumTool').default} />
          <Stack.Screen name="TaskAssistant" getComponent={() => require('../pages/Settings/components/Premium/PremiumTool').default} />
          <Stack.Screen name="Administration" getComponent={() => require('../pages/Settings/components/Administration/Administration').default} />
        </>}
        <Stack.Screen name="AccountSettings" getComponent={() => require('../pages/Settings/components/AccountSettings/AccountSettings').default} />
        <Stack.Screen name="DeleteAccount" options={accountFormOptions} getComponent={() => require('../pages/Settings/components/AccountSettings/components/DeleteAccountScreen').default} />
        <Stack.Screen name="ChangeName" options={accountFormOptions} getComponent={() => require('../pages/Settings/components/AccountSettings/components/ChangeNameScreen').default} />
        <Stack.Screen name="ChangeEmail" options={accountFormOptions} getComponent={() => require('../pages/Settings/components/AccountSettings/components/ChangeEmailScreen').default} />
        <Stack.Screen name="ChangePassword" options={accountFormOptions} getComponent={() => require('../pages/Settings/components/AccountSettings/components/ChangePasswordScreen').default} />
        <Stack.Screen name="SharedSchedulesManager" getComponent={() => require('../pages/Settings/components/SharedSchedulesManager').default} />
        <Stack.Screen name="SharedScheduleDetails" getComponent={() => require('../pages/Settings/components/SharedScheduleDetails').default} />
      </Stack.Navigator>
    </SettingsLayer>
  );
}

export default function TabNavigator(props) {
  return <TaskScheduleFilterProvider><AppTabs {...props} /></TaskScheduleFilterProvider>;
}

function AppTabs({ screenProps, onNotificationsPopoverVisibilityChange, onLayout, starting = false }) {
  const { global: globalSettings, lang, isLoading, accentPreview, schedule } = useScheduleData();
  const dialog = useAppDialog();
  const { pendingTaskCount, isPreferencesLoaded } = useTaskScheduleFilter();
  const assistantPending = screenProps?.assistantPending;
  const assistantCount = Object.values(assistantPending || {}).reduce((sum, count) => sum + count, 0);
  const { tabBarHeight, setTabBarHeight } = useScheduleLayout();
  const guestSignIn = useGuestSignIn(screenProps?.onExitGuest);
  const { width: screenWidth, height: screenHeight, windowClass } = useWindowClass();
  const reduceMotion = useReducedMotionPreference();
  const navigationPlacement = useNavigationPlacement();
  const usesSideNavigation = navigationPlacement !== 'bottom';
  const settingsDialog = isSettingsDialog(usesSideNavigation, windowClass);
  const insets = useSafeAreaInsets();
  const [mode, accent] = globalSettings?.theme || ["light", "blue"];
  const themeColors = themes.getColors(mode, accent);
  const hasAccentPreview = accentPreview != null;
  const useLiquidGlassTabs = Boolean(NativeTab) && usesNativeTabBar(globalSettings);
  const { landscape } = themeColors;
  const hasBackground = useCallback(screen => !!resolveStudyBackground(globalSettings?.appearance, screen, landscape),
    [globalSettings?.appearance, landscape]);
  const hasBackdrop = STUDY_BACKGROUND_SCREENS.some(hasBackground);
  const navigationTheme = useTheme();
  const tabsTheme = useMemo(() => (hasBackdrop
    ? { ...navigationTheme, colors: { ...navigationTheme.colors, background: 'transparent' } }
    : navigationTheme), [navigationTheme, hasBackdrop]);
  const StudyBackdrop = hasBackdrop ? require('../components/StudyBackground').StudyBackdrop : null;
  const tabLayout = useCallback(({ route, children }) => (
    <StudyBackgroundContext.Provider value={hasBackground(TAB_BACKGROUNDS[route.name])}>
      <TabWindow><ScreenErrorBoundary name={route.name}>{children}</ScreenErrorBoundary></TabWindow>
    </StudyBackgroundContext.Provider>
  ), [hasBackground]);
  const animatesTabs = !reduceMotion && globalSettings?.navigationAnimations !== false;
  const showLabels = globalSettings?.navigationLabels ?? true;
  const scheduleTabLabel = t('common.schedule', lang);
  const tasksTabLabel = t('common.tasks', lang);
  const settingsTabLabel = t('common.settings', lang);
  const giftCount = orbitEnabled && Platform.OS !== 'ios' ? screenProps?.orbitGiftCount : 0;
  const settingsLabel = taskAssistantEnabled && !usesSideNavigation
    ? t('settings.navigation_screen.settings_tab', lang) : settingsTabLabel;
  const assistantTabLabel = t('task_assistant.tab', lang);
  const createLabel = t('common.add', lang);
  const canAddClass = !schedule?.liveCode || (schedule.version > 0 && canEditLiveSchedule(schedule, 'addClass'));
  const createLabels = {
    ScheduleTab: t(canAddClass ? 'schedule.lesson_editor.new_lesson' : 'tasks.add_task', lang),
    TasksTab: t('tasks.add_task', lang),
    AssistantTab: t('task_assistant.new_chat', lang),
  };
  const drawerProgress = useSharedValue(0);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationsMounted, setNotificationsMounted] = useState(false);
  const [notificationsPopoverOpen, setNotificationsPopoverOpen] = useState(false);
  const notificationsAnchorRef = useRef(null);

  const drawerWidth = Math.min(
    430,
    Math.max(300, screenWidth * 0.82),
    Math.max(280, screenWidth - 86)
  );
  const drawerInset = screenWidth - drawerWidth;
  const appShellMotionStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateX: interpolate(
          drawerProgress.value,
          [0, 1],
          [0, -drawerWidth]
        ),
      },
    ],
  }));
  const appShellTargetRadius = Platform.OS === 'ios'
    ? (insets.bottom > 0 ? (insets.top >= 54 ? 44 : 38) : 20)
    : 20;
  const displayCornerRadius = getDisplayCornerRadius();
  // The shell slides at full size with the screen's own corners. Under a top ad banner it no longer
  // touches the screen's top edge, so its top corners stay square.
  const roundsTop = Platform.OS === 'web' || insets.top > 0;
  const appShellStyle = useAnimatedStyle(() => {
    const progress = drawerProgress.value;
    const radius = displayCornerRadius == null
      ? interpolate(progress, [0, 1], [0, appShellTargetRadius])
      : (progress > 0 ? displayCornerRadius : 0);
    return {
      borderTopLeftRadius: roundsTop ? radius : 0,
      borderTopRightRadius: roundsTop ? radius : 0,
      borderBottomLeftRadius: radius,
      borderBottomRightRadius: radius,
    };
  });
  const reduceTransparency = useReduceTransparencyPreference();
  const blursInbox = isIOS && (globalSettings?.blur ?? true) && !reduceTransparency;
  const blursWholeInbox = blursInbox && supportsFocusBlur();
  const blursInboxList = blursInbox && !blursWholeInbox;
  // The panel keeps its size: scaling it would pull the clipped ends of the list away from the screen edges.
  const inboxListMotionStyle = useAnimatedStyle(() => {
    const progress = drawerProgress.value;
    const moving = progress > 0 && progress < 1;
    return {
      filter: blursInboxList && moving ? [{ blur: interpolate(progress, [0, 1], [INBOX_FAR_BLUR, 0], Extrapolation.CLAMP) }] : [],
    };
  });
  const inactiveOverlayStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      drawerProgress.value,
      [0, 0.7, 1],
      [0, 0.1, 0.16]
    ),
  }));

  const animateNotifications = useCallback((open) => {
    triggerHaptic(open ? "open" : "sheetClose", { key: "notification-drawer" });
    if (open) {
      setNotificationsMounted(true);
    }

    setNotificationsOpen(open);
    cancelAnimation(drawerProgress);

    const toValue = open ? 1 : 0;
    const motionDuration = reduceMotion ? 0 : (open ? DRAWER_OPEN_DURATION : DRAWER_CLOSE_DURATION);
    drawerProgress.value = withTiming(toValue, {
      duration: motionDuration,
      easing: DRAWER_MOTION_EASING,
    });
  }, [drawerProgress, reduceMotion]);

  useEffect(() => () => {
    cancelAnimation(drawerProgress);
    onNotificationsPopoverVisibilityChange?.(false);
  }, [drawerProgress, onNotificationsPopoverVisibilityChange]);

  const openNotifications = useCallback(() => {
    animateNotifications(true);
  }, [animateNotifications]);

  const closeNotifications = useCallback(() => {
    animateNotifications(false);
  }, [animateNotifications]);

  const setNotificationsPopover = useCallback((open) => {
    setNotificationsPopoverOpen(open);
    onNotificationsPopoverVisibilityChange?.(open);
  }, [onNotificationsPopoverVisibilityChange]);

  const notificationDrawerValue = useMemo(() => ({
    isNotificationsOpen: notificationsOpen,
    openNotifications,
    closeNotifications,
    drawerProgress,
    drawerContentInset: 0,
  }), [closeNotifications, drawerProgress, notificationsOpen, openNotifications]);

  const drawerPanResponder = useMemo(
    () => PanResponder.create({
      onMoveShouldSetPanResponder: (_, gestureState) => (
        notificationsOpen &&
        Math.abs(gestureState.dx) > 8 &&
        Math.abs(gestureState.dx) > Math.abs(gestureState.dy) * 1.15
      ),
      onPanResponderMove: (_, gestureState) => {
        if (!notificationsOpen) return;

        const nextProgress = Math.max(
          0,
          Math.min(1, 1 - gestureState.dx / drawerWidth)
        );
        drawerProgress.value = nextProgress;
      },
      onPanResponderRelease: (_, gestureState) => {
        if (!notificationsOpen) return;

        const shouldClose = gestureState.dx > drawerWidth * 0.2 || gestureState.vx > 0.45;
        animateNotifications(!shouldClose);
      },
      onPanResponderTerminate: (_, gestureState) => {
        if (!notificationsOpen) return;

        const shouldClose = gestureState.dx > drawerWidth * 0.2 || gestureState.vx > 0.45;
        animateNotifications(!shouldClose);
      },
    }),
    [animateNotifications, drawerProgress, drawerWidth, notificationsOpen]
  );

  // The tab that had focus before the one showing now; the focus event of the new tab updates it after the switch.
  const lastFocusedTab = useRef(null);
  // Opening a settings dialog keeps the previous tab and its background in view.
  const [visibleTab, setVisibleTab] = useState('ScheduleTab');
  // UIKit selects the tab and React Navigation reuses its previous params. A new link must still take precedence.
  const [ignoredAssistantParams, setIgnoredAssistantParams] = useState(null);
  const assistantOverride = route => ignoredAssistantParams && ignoredAssistantParams === route.params
    ? { scheduleId: undefined } : null;
  const assistantParams = route => assistantOverride(route) ?? route.params;
  const renderAssistant = props => {
    const Assistant = require('../pages/Assistant/Assistant').default;
    return <Assistant {...props} tabParams={assistantOverride(props.route)} assistantPending={assistantPending} />;
  };
  const holdAssistant = (navigation, route) => {
    if (hasAccentPreview) return;
    navigation.navigate('AssistantTab', {
      scheduleId: navigation.isFocused() ? assistantParams(route)?.scheduleId : undefined,
      voiceRequest: Date.now(),
    });
  };
  const nativeAssistantListeners = ({ navigation, route }) => ({
    tabLongPress: () => holdAssistant(navigation, route),
    tabPress: () => {
      if (hasAccentPreview || navigation.isFocused()) return;
      if (route.params?.scheduleId != null || route.params?.voiceRequest != null || route.params?.createRequest != null) {
        setIgnoredAssistantParams(route.params);
      }
    },
    blur: () => setIgnoredAssistantParams(null),
  });
  const assistantListeners = ({ navigation, route }) => ({
    tabPress: event => {
      if (hasAccentPreview || navigation.isFocused()) return;
      event.preventDefault();
      navigation.navigate('AssistantTab', {});
    },
    tabLongPress: () => holdAssistant(navigation, route),
  });
  const createItem = async (navigation) => {
    if (hasAccentPreview) return;
    const { routes, index } = navigation.getState();
    const current = routes[index]?.name;
    if (current === 'AssistantTab') {
      return navigation.navigate(current, { scheduleId: assistantParams(routes[index])?.scheduleId, createRequest: Date.now() });
    }
    const assistant = settingsAssistant(routes[index]);
    if (assistant) {
      return navigation.navigate(current, { screen: assistant.name, params: { ...assistant.params, createRequest: Date.now() } });
    }
    const target = createLabels[current]
      ? current
      : await dialog.choose({
        title: createLabel,
        options: [
          ...(canAddClass ? [{ label: createLabels.ScheduleTab, value: 'ScheduleTab' }] : []),
          { label: t('tasks.editor.new_task', lang), value: 'TasksTab' },
          ...(taskAssistantEnabled ? [{ label: t('task_assistant.new_ai_chat', lang), value: 'AssistantTab' }] : []),
        ],
      });
    if (target === 'ScheduleTab' && !canAddClass) {
      return navigation.navigate('TasksTab', { createTaskIntent: { requestId: Date.now(), scheduleId: schedule.id } });
    }
    if (target) navigation.navigate(target, { createRequest: Date.now() });
  };
  const rememberFocusedTab = (name) => {
    lastFocusedTab.current = name;
    if (name !== 'SettingsTab' || !settingsDialog) setVisibleTab(name);
    if (name !== 'SettingsTab' && name !== 'AssistantTab') return;
    if (notificationsOpen) closeNotifications();
    if (notificationsPopoverOpen) setNotificationsPopover(false);
  };
  const screenPropsRef = useRef(screenProps);
  useEffect(() => {
    screenPropsRef.current = screenProps;
  }, [screenProps]);

  const SettingsStackWrapper = useCallback((props) => (
    <SettingsStack {...props} screenProps={screenPropsRef.current} />
  ), []);

  const handleLayout = useCallback((event) => {
    const { height } = event.nativeEvent.layout;
    if (height > 0) setTabBarHeight(height);
  }, [setTabBarHeight]);

  useEffect(() => {
    if (useLiquidGlassTabs) {
      setTabBarHeight((showLabels ? 64 : 56) + Math.max(insets?.bottom || 0, 0));
    }
  }, [insets?.bottom, setTabBarHeight, showLabels, useLiquidGlassTabs]);

  useEffect(() => {
    if (usesSideNavigation) setTabBarHeight(0);
  }, [setTabBarHeight, usesSideNavigation]);

  // Crossing the breakpoint closes whichever inbox the previous layout had open.
  useEffect(() => {
    if (usesSideNavigation && notificationsOpen) animateNotifications(false);
    if (!usesSideNavigation && notificationsPopoverOpen) setNotificationsPopover(false);
  }, [animateNotifications, notificationsOpen, notificationsPopoverOpen, setNotificationsPopover, usesSideNavigation]);

  if (isLoading) return null;

  const SnowScene = require('../components/snow/SnowScene').default;
  const sidebarWidth = usesSideNavigation
    ? (navigationPlacement === 'sidebar' ? SIDEBAR_WIDTH : RAIL_WIDTH) + insets.left : 0;
  const NotificationInboxPanel = notificationsMounted || notificationsPopoverOpen
    ? require('../pages/Schedule/components/NotificationInboxPanel').default
    : null;

  return (
    <ScheduleDateProvider>
    <NotificationDrawerProvider value={notificationDrawerValue}>
      <View
        style={[styles.drawerRoot, { backgroundColor: themeColors.backgroundColor }]}
        onLayout={onLayout}
        {...(notificationsOpen ? drawerPanResponder.panHandlers : {})}
      >
        <Reanimated.View
          pointerEvents={notificationsOpen ? 'auto' : 'none'}
          inert={Platform.OS === 'web' ? !notificationsOpen : undefined}
          style={[
            styles.notificationLayer,
            { width: drawerWidth, bottom: Platform.OS === 'ios' ? 0 : insets.bottom },
          ]}
        >
          {notificationsMounted && (
            <NotificationInboxPanel backgroundColor="transparent"
              listMotionStyle={inboxListMotionStyle} onClose={closeNotifications} />
          )}
          {isIOS && notificationsMounted && (
            <FocusReveal progress={drawerProgress} color={themeColors.backgroundColor} blurs={blursWholeInbox} />
          )}
        </Reanimated.View>

        <Reanimated.View
          style={[
            styles.appShellMotion,
            appShellMotionStyle,
          ]}
        >
          <Reanimated.View
            style={[
              styles.appShell,
              appShellStyle,
              {
                backgroundColor: themeColors.backgroundColor,
              },
            ]}
          >
            {StudyBackdrop && <StudyBackdrop screen={TAB_BACKGROUNDS[visibleTab]} landscape={landscape} />}
            <SnowScene tab={visibleTab} reduceMotion={reduceMotion || (Platform.OS === 'web' && starting)} left={sidebarWidth}
              bottom={usesSideNavigation ? 0 : getTabBarHeight(tabBarHeight, insets.bottom)}>
            <ThemeProvider value={tabsTheme}>
              {useLiquidGlassTabs ? (
                // UIKit updates the tab titles in place but keeps the old item layout until the bar is touched,
                // so turning the labels on or off rebuilds the bar. The tab and stack state live in the parent route and survive.
                <NativeTab.Navigator
                  key={showLabels ? 'labels' : 'icons'}
                  layout={props => <NativeAssistantGesture {...props} />}
                  initialRouteName={lastFocusedTab.current || 'ScheduleTab'}
                  screenLayout={tabLayout}
                  screenListeners={({ route }) => ({ focus: () => rememberFocusedTab(route.name) })}
                  screenOptions={{
                    lazy: true,
                    headerShown: false,
                    tabBarActiveTintColor: themeColors.accentTextColor,
                    tabBarBlurEffect: 'systemDefault',
                    tabBarControllerMode: 'tabBar',
                    tabBarMinimizeBehavior: 'none',
                    // UIKit takes the bar's badge appearance from the selected tab, so every tab carries the same colour.
                    tabBarBadgeStyle: { backgroundColor: themeColors.dangerFill },
                    // Screens reserve explicit bottom padding from `tabBarHeight`; disabling UIKit's
                    // automatic first-ScrollView adjustment prevents inconsistent double-padding.
                    overrideScrollViewContentInsetAdjustmentBehavior: false,
                  }}
                >
                  <NativeTab.Screen
                    name="ScheduleTab"
                    component={Schedule}
                    options={{
                      title: scheduleTabLabel,
                      tabBarLabel: showLabels ? scheduleTabLabel : '',
                      tabBarIcon: getNativeTabIcon('calendar'),
                      tabBarSelectionEnabled: !hasAccentPreview,
                    }}
                  />
                  <NativeTab.Screen
                    name="TasksTab"
                    getComponent={() => require('../pages/Tasks/Tasks').default}
                    options={{
                      title: tasksTabLabel,
                      // Native tabs prepare non-lazy screens in a deferred transition.
                      lazy: !isPreferencesLoaded || pendingTaskCount === 0,
                      tabBarLabel: showLabels ? tasksTabLabel : '',
                      tabBarIcon: getNativeTabIcon('checkmark.square', 'checkmark.square.fill'),
                      tabBarSelectionEnabled: !hasAccentPreview,
                      tabBarBadge: pendingTaskCount > 0 ? formatBadge(pendingTaskCount) : undefined,
                    }}
                  />
                  {taskAssistantEnabled && (
                    <NativeTab.Screen
                      name="AssistantTab"
                      listeners={nativeAssistantListeners}
                      options={{
                        title: assistantTabLabel,
                        tabBarLabel: showLabels ? assistantTabLabel : '',
                        tabBarIcon: getNativeTabIcon('sparkles'),
                        tabBarSelectionEnabled: !hasAccentPreview,
                        tabBarBadge: assistantCount > 0 ? formatBadge(assistantCount) : undefined,
                      }}
                    >
                      {renderAssistant}
                    </NativeTab.Screen>
                  )}
                  <NativeTab.Screen
                    name="SettingsTab"
                    component={SettingsStackWrapper}
                    options={{
                      title: settingsTabLabel,
                      tabBarLabel: showLabels ? settingsLabel : '',
                      tabBarIcon: getNativeTabIcon('gearshape', 'gearshape.fill'),
                    }}
                  />
                  {/* iOS 26 detaches the search item, iOS 27 the prominent item. */}
                  <NativeTab.Screen
                    name="CreateTab"
                    component={EmptyScreen}
                    listeners={({ navigation }) => ({ tabPress: () => createItem(navigation) })}
                    options={{
                      title: createLabel,
                      tabBarLabel: showLabels ? createLabel : '',
                      tabBarSystemItem: 'search',
                      tabBarRole: 'prominent',
                      tabBarIcon: getNativeTabIcon('plus'),
                      tabBarSelectionEnabled: false,
                    }}
                  />
                </NativeTab.Navigator>
              ) : (
                <Tab.Navigator
                  initialRouteName={lastFocusedTab.current || 'ScheduleTab'}
                  screenLayout={tabLayout}
                  detachInactiveScreens={true}
                  backBehavior={Platform.OS === 'web' || usesSideNavigation ? 'history' : 'firstRoute'}
                  layout={Platform.OS === 'web' ? ({ state, children }) => (
                    <View style={styles.navigationScene} inert={settingsDialog && state.routes[state.index]?.name === 'SettingsTab'}>
                      {children}
                    </View>
                  ) : undefined}
                  screenListeners={({ route }) => ({
                    tabPress: (event) => {
                      if (hasAccentPreview && route.name !== 'SettingsTab') event.preventDefault();
                    },
                    focus: () => rememberFocusedTab(route.name),
                  })}
                  tabBar={(props) => (usesSideNavigation ? (
                    <PlanItSidebar
                      {...props}
                      hidden={!settingsDialog && props.state.routes[props.state.index]?.name === 'SettingsTab'}
                      covered={props.state.routes[props.state.index]?.name === 'SettingsTab'}
                      insets={insets}
                      variant={navigationPlacement}
                      notificationsAnchorRef={notificationsAnchorRef}
                      onOpenNotifications={() => setNotificationsPopover(true)}
                      onSignIn={screenProps?.guest ? guestSignIn : undefined}
                    />
                  ) : (
                    <PlanItTabBar
                      {...props}
                      insets={insets}
                      onLayout={handleLayout}
                      onCreate={hasAccentPreview ? undefined : () => createItem(props.navigation)}
                      createLabel={settingsAssistant(props.state.routes[props.state.index]) ? createLabels.AssistantTab
                        : createLabels[props.state.routes[props.state.index]?.name] || createLabel}
                    />
                  ))}
                  screenOptions={({ route, navigation: tabNavigation }) => {
                    // Behind the settings dialog only the tab it was opened from shows, rendered even when a link
                    // opened settings first; the other kept tabs stay hidden.
                    const state = tabNavigation.getState();
                    const settingsOpen = settingsDialog && state.routes[state.index]?.name === 'SettingsTab';
                    const backdrop = settingsOpen && route.name === getSettingsBackdropTab(state);
                    // A transition would blank the tab that stays visible behind the settings dialog,
                    // so opening and closing the dialog switch tabs without one.
                    const leftSettings = settingsDialog && lastFocusedTab.current === 'SettingsTab' && state.routes[state.index]?.name !== 'SettingsTab';
                    const transition = animatesTabs && !settingsOpen && !leftSettings
                      ? (usesSideNavigation
                        ? (hasBackdrop ? SIDEBAR_PHOTO_TAB_TRANSITION : SIDEBAR_TAB_TRANSITION)
                        : (hasBackdrop ? BOTTOM_BAR_PHOTO_TAB_TRANSITION : BOTTOM_BAR_TAB_TRANSITION))
                      : { animation: 'none' };
                    let sceneStyle;
                    if (settingsOpen && route.name === 'SettingsTab') sceneStyle = { backgroundColor: 'transparent' };
                    else if (settingsOpen && !backdrop) sceneStyle = { display: 'none' };
                    return {
                      ...transition,
                      sceneStyle,
                      tabBarPosition: usesSideNavigation ? 'left' : 'bottom',
                      tabBarActiveTintColor: themeColors.accentColor,
                      tabBarInactiveTintColor: themeColors.textColor2,
                      tabBarHideOnKeyboard: true,
                      lazy: !backdrop,
                      // Freezing suspends Reanimated views; UI-thread updates made meanwhile are
                      // lost and the schedule pager shows stale positions after returning.
                      freezeOnBlur: false,
                      headerShown: false,
                    };
                  }}
                >
                  <Tab.Screen
                    name="ScheduleTab"
                    component={Schedule}
                    options={{
                      tabBarLabel: scheduleTabLabel,
                      tabBarIcon: ({ color, size, focused }) => (
                        <CalendarDots size={size} color={color} weight={focused ? 'fill' : 'regular'} />
                      ),
                    }}
                  />
                  <Tab.Screen
                    name="TasksTab"
                    getComponent={() => require('../pages/Tasks/Tasks').default}
                    options={{
                      tabBarLabel: tasksTabLabel,
                      tabBarBadge: pendingTaskCount,
                      tabBarAccessibilityLabel: pendingTaskCount > 0
                        ? `${tasksTabLabel}, ${t('tasks.pending_count', lang, { count: pendingTaskCount })}` : tasksTabLabel,
                      tabBarIcon: ({ color, size, focused }) => (
                        <CheckSquare size={size} color={color} weight={focused ? 'fill' : 'regular'} />
                      ),
                    }}
                  />
                  {taskAssistantEnabled && (
                    <Tab.Screen
                      name="AssistantTab"
                      listeners={assistantListeners}
                      options={{
                        tabBarLabel: assistantTabLabel,
                        tabBarBadge: assistantCount || undefined,
                        tabBarAccessibilityLabel: assistantCount
                          ? t('task_assistant.updates', lang, { count: assistantCount }) : t('task_assistant.title', lang),
                        tabBarIcon: ({ color, size, focused }) => (
                          <Sparkle size={size} color={color} weight={focused ? 'fill' : 'regular'} />
                        ),
                      }}
                    >
                      {renderAssistant}
                    </Tab.Screen>
                  )}
                  <Tab.Screen
                    name="SettingsTab"
                    component={SettingsStackWrapper}
                    options={{
                      tabBarLabel: settingsLabel,
                      tabBarBadge: giftCount || undefined,
                      tabBarAccessibilityLabel: giftCount
                        ? [settingsTabLabel, t('premium.gifts', lang), giftCount].join(', ') : settingsTabLabel,
                      tabBarIcon: ({ color, size, focused }) => (
                        <GearSix size={size} color={color} weight={focused ? 'fill' : 'regular'} />
                      ),
                    }}
                  />
                </Tab.Navigator>
              )}
            </ThemeProvider>
            </SnowScene>

            <Reanimated.View
              pointerEvents="none"
              style={[
                styles.inactiveOverlay,
                inactiveOverlayStyle,
                {
                  backgroundColor: themeColors.backgroundColor3 || '#000',
                },
              ]}
            />
          </Reanimated.View>
        </Reanimated.View>

        {usesSideNavigation && (
          <Popover
            visible={notificationsPopoverOpen}
            onClose={() => setNotificationsPopover(false)}
            anchorRef={notificationsAnchorRef}
            width={NOTIFICATION_POPOVER_WIDTH}
            height={Math.min(NOTIFICATION_POPOVER_MAX_HEIGHT, screenHeight - 2 * NOTIFICATION_POPOVER_MARGIN)}
            themeColors={themeColors}
            accessibilityLabel={t('settings.menu.notifications.title', lang)}
          >
            {NotificationInboxPanel && <NotificationInboxPanel compact onClose={() => setNotificationsPopover(false)} />}
          </Popover>
        )}

        {notificationsOpen && (
          <TouchableOpacity
            activeOpacity={1}
            accessibilityRole="button"
            accessibilityLabel={t('common.close', lang)}
            onPress={closeNotifications}
            style={[styles.closeTapTarget, { width: drawerInset }]}
          />
        )}

        {Platform.OS === 'android' && (
          <View
            pointerEvents="none"
            testID="system-navigation-background"
            style={[
              styles.systemNavigationBackground,
              {
                height: insets.bottom,
                backgroundColor: themeColors.backgroundColorTabNavigator,
              },
            ]}
          />
        )}
      </View>
    </NotificationDrawerProvider>
    </ScheduleDateProvider>
  );
}

const styles = StyleSheet.create({
  navigationScene: { flex: 1 },
  drawerRoot: {
    flex: 1,
    overflow: 'hidden',
  },
  appShellMotion: {
    flex: 1,
    zIndex: 2,
  },
  appShell: {
    flex: 1,
    overflow: 'hidden',
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' } : null),
  },
  inactiveOverlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 999,
  },
  notificationLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    zIndex: 1,
  },
  closeTapTarget: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    zIndex: 3,
    elevation: 17,
  },
  // Keep the system bar covered when Android rounds the transformed app shell.
  systemNavigationBackground: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 4,
  },
});
