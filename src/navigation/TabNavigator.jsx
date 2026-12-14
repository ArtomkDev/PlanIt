import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeBottomTabNavigator } from '@react-navigation/bottom-tabs/unstable';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React, { useCallback, useMemo, useRef, useEffect, useState } from 'react';
import {
  PanResponder,
  Platform,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { CalendarDots, CheckSquare, GearSix } from 'phosphor-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Reanimated, {
  cancelAnimation,
  Easing,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import themes from '../config/themes';
import { useScheduleData, useScheduleLayout } from '../context/ScheduleProvider';
import { NotificationDrawerProvider } from '../context/NotificationDrawerContext';
import { TaskScheduleFilterProvider, useTaskScheduleFilter } from '../context/TaskScheduleFilterContext';
import { ScheduleDateProvider } from '../context/ScheduleDateContext';
import MorphingLoader from '../components/ui/MorphingLoader';
import { formatBadge } from '../components/ui/MenuItem';
import PlanItTabBar from './PlanItTabBar';
import PlanItSidebar from './PlanItSidebar';
import useGuestSignIn from '../hooks/useGuestSignIn';
import { usesNativeCreateButton, usesNativeTabBar } from './navigationMetrics';
import Popover from '../components/ui/Popover';
import useNavigationPlacement from '../hooks/useNavigationPlacement';
import useWindowClass from '../hooks/useWindowClass';
import { getSettingsBackdropTab, isSettingsDialog } from '../layouts/SettingsPresentationContext';
import { t } from '../utils/i18n';
import Schedule from '../pages/Schedule/Schedule';
import { triggerHaptic } from '../utils/haptics';
import { getDisplayCornerRadius } from '../utils/displayCornerRadius';
import { supportsAppIcons } from '../services/appIconService';
import useReducedMotionPreference from '../hooks/useReducedMotionPreference';

const Tab = createBottomTabNavigator();
const NativeTab = Platform.OS === 'ios' ? createNativeBottomTabNavigator() : null;
const Stack = createNativeStackNavigator();
const DRAWER_OPEN_DURATION = 285;
const DRAWER_CLOSE_DURATION = 240;
const DRAWER_MOTION_EASING = Easing.bezier(0.2, 0, 0, 1);
const APP_SHELL_OPEN_SCALE = 0.975;
// Beside the sidebar the inbox is a tall panel with room for its filters and two-line cards.
const NOTIFICATION_POPOVER_WIDTH = 460;
const NOTIFICATION_POPOVER_MAX_HEIGHT = 760;
const NOTIFICATION_POPOVER_MARGIN = 24;
const getNativeTabIcon = (name, selectedName = name) => ({ focused }) => ({
  type: 'sfSymbol',
  name: focused ? selectedName : name,
});
const EmptyScreen = () => null;

function SettingsStack({ screenProps, navigation, route }) {
  const { global: globalSettings, lang } = useScheduleData();
  const embedded = useNavigationPlacement() !== 'bottom';
  const { supportsWideLayout } = useWindowClass();
  const reduceMotion = useReducedMotionPreference();
  const [mode, accent] = globalSettings?.theme || ["light", "blue"];
  const themeColors = themes.getColors(mode, accent);
  const SettingsLayer = require('../pages/Settings/SettingsLayer').default;
  const accountFormOptions = embedded ? { presentation: 'transparentModal', contentStyle: { backgroundColor: 'transparent' } } : undefined;
  const stackAnimation = embedded || reduceMotion
    ? 'none'
    : (Platform.OS === 'ios' ? 'default' : 'slide_from_right');
  return (
    <SettingsLayer navigation={navigation} route={route} screenProps={screenProps} themeColors={themeColors} embedded={embedded} lang={lang}>
      <Stack.Navigator
        screenOptions={{
          headerShown: false,
          gestureEnabled: true,
          freezeOnBlur: false,
          animation: stackAnimation,
          contentStyle: { backgroundColor: themeColors.backgroundColor },
        }}
      >
        <Stack.Screen name="SettingsOverview">
          {props => {
            const Settings = require('../pages/Settings/Settings').default;
            return <Settings {...props} {...screenProps} />;
          }}
        </Stack.Screen>
        
        <Stack.Screen name="ScheduleSwitcher" getComponent={() => require('../pages/Settings/components/ScheduleSwitcher').default} />
        <Stack.Screen name="ScheduleEditorScreen" getComponent={() => require('../pages/Settings/components/ScheduleEditorScreen').default} />
        <Stack.Screen name="Theme" getComponent={() => require('../pages/Settings/components/preferences/ThemeSettings').default} />
        <Stack.Screen name="Navigation" getComponent={() => require('../pages/Settings/components/preferences/NavigationSettings').default} />
        {supportsAppIcons && <Stack.Screen name="AppIcon" getComponent={() => require('../pages/Settings/components/preferences/AppIconSettings').default} />}
        <Stack.Screen name="Language" getComponent={() => require('../pages/Settings/components/preferences/LanguageSettings').default} />
        {supportsWideLayout && <Stack.Screen name="General" getComponent={() => require('../pages/Settings/components/preferences/GeneralSettings').default} />}
        {supportsWideLayout && Platform.OS === 'web' && <Stack.Screen name="KeyboardShortcuts" getComponent={() => require('../pages/Settings/components/preferences/KeyboardShortcutsSettings').default} />}
        <Stack.Screen name="ResetDB" getComponent={() => require('../pages/Settings/components/ResetDB').default} />
        <Stack.Screen name="AboutApp" getComponent={() => require('../pages/Settings/components/AboutApp').default} />
        <Stack.Screen name="LegalDocument" getComponent={() => require('../pages/Settings/components/LegalDocumentScreen').default} />
        <Stack.Screen name="DeviceManagement" getComponent={() => require('../pages/Settings/components/managers/DeviceManagement').default} />
        <Stack.Screen name="NotificationsScreen" getComponent={() => require('../pages/Settings/components/NotificationsScreen').default} />
        <Stack.Screen name="FileLibrary" getComponent={() => require('../pages/Settings/components/FileLibraryScreen').default} />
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

function AppTabs({ screenProps, onNotificationsVisibilityChange, onLayout }) {
  const { global: globalSettings, lang, isLoading, accentPreview } = useScheduleData();
  const { pendingTaskCount, isPreferencesLoaded } = useTaskScheduleFilter();
  const { setTabBarHeight } = useScheduleLayout();
  const guestSignIn = useGuestSignIn(screenProps?.onExitGuest);
  const { windowClass } = useWindowClass();
  const reduceMotion = useReducedMotionPreference();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const navigationPlacement = useNavigationPlacement();
  const usesSideNavigation = navigationPlacement !== 'bottom';
  const settingsDialog = isSettingsDialog(usesSideNavigation, windowClass);
  const insets = useSafeAreaInsets();
  const [mode, accent] = globalSettings?.theme || ["light", "blue"];
  const themeColors = themes.getColors(mode, accent);
  const hasAccentPreview = accentPreview != null;
  const useLiquidGlassTabs = Boolean(NativeTab) && usesNativeTabBar(globalSettings);
  const showNativeCreateButton = usesNativeCreateButton(globalSettings);
  const showLabels = globalSettings?.navigationLabels ?? true;
  const scheduleTabLabel = t('common.schedule', lang);
  const tasksTabLabel = t('common.tasks', lang);
  const settingsTabLabel = t('common.settings', lang);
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
      {
        scale: interpolate(drawerProgress.value, [0, 1], [1, APP_SHELL_OPEN_SCALE]),
      },
    ],
  }));
  const appShellTargetRadius = Platform.OS === 'ios'
    ? (insets.bottom > 0 ? (insets.top >= 54 ? 44 : 38) : 20)
    : 20;
  const displayCornerRadius = getDisplayCornerRadius();
  const appShellStyle = useAnimatedStyle(() => {
    const progress = drawerProgress.value;
    if (displayCornerRadius == null) {
      return { borderRadius: interpolate(progress, [0, 1], [0, appShellTargetRadius]) };
    }
    // A known screen radius stays for the whole slide, undoing the shell's scale so the corners match the glass.
    const scale = interpolate(progress, [0, 1], [1, APP_SHELL_OPEN_SCALE]);
    return { borderRadius: progress > 0 ? displayCornerRadius / scale : 0 };
  });
  const inactiveOverlayStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      drawerProgress.value,
      [0, 0.7, 1],
      [0, 0.1, 0.16]
    ),
  }));

  const animateNotifications = useCallback((open) => {
    if (open) onNotificationsVisibilityChange?.(true);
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
    }, (finished) => {
      if (finished && !open && onNotificationsVisibilityChange) {
        runOnJS(onNotificationsVisibilityChange)(false);
      }
    });
  }, [drawerProgress, onNotificationsVisibilityChange, reduceMotion]);

  useEffect(() => () => {
    cancelAnimation(drawerProgress);
    onNotificationsVisibilityChange?.(false);
  }, [drawerProgress, onNotificationsVisibilityChange]);

  const openNotifications = useCallback(() => {
    animateNotifications(true);
  }, [animateNotifications]);

  const closeNotifications = useCallback(() => {
    animateNotifications(false);
  }, [animateNotifications]);

  const setNotificationsPopover = useCallback((open) => {
    setNotificationsPopoverOpen(open);
    onNotificationsVisibilityChange?.(open);
  }, [onNotificationsVisibilityChange]);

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
  const rememberFocusedTab = (name) => {
    lastFocusedTab.current = name;
    if (name !== 'SettingsTab') return;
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

  if (isLoading) {
    return (
      <View style={{ flex: 1, backgroundColor: themeColors.backgroundColor, justifyContent: 'center', alignItems: 'center' }}>
        <MorphingLoader size={80} />
      </View>
    );
  }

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
        <View
          pointerEvents={notificationsOpen ? 'auto' : 'none'}
          inert={Platform.OS === 'web' ? !notificationsOpen : undefined}
          style={[styles.notificationLayer, { width: drawerWidth, bottom: Platform.OS === 'ios' ? 0 : insets.bottom }]}
        >
          {notificationsMounted && <NotificationInboxPanel backgroundColor="transparent" onClose={closeNotifications} />}
        </View>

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
            {useLiquidGlassTabs ? (
              // UIKit updates the tab titles in place but keeps the old item layout until the bar is touched,
              // so turning the labels on or off rebuilds the bar. The tab and stack state live in the parent route and survive.
              <NativeTab.Navigator
                key={showLabels ? 'labels' : 'icons'}
                initialRouteName={lastFocusedTab.current || 'ScheduleTab'}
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
                <NativeTab.Screen
                  name="SettingsTab"
                  component={SettingsStackWrapper}
                  options={{
                    title: settingsTabLabel,
                    tabBarLabel: showLabels ? settingsTabLabel : '',
                    tabBarIcon: getNativeTabIcon('gearshape', 'gearshape.fill'),
                  }}
                />
                {showNativeCreateButton && (
                  // A detached action, not a tab: it never gets selected and asks the current tab to create its item.
                  <NativeTab.Screen
                    name="CreateTab"
                    component={EmptyScreen}
                    listeners={({ navigation: tabNavigation }) => ({
                      tabPress: () => {
                        if (hasAccentPreview) return;
                        const tabState = tabNavigation.getState();
                        const target = tabState.routes[tabState.index]?.name === 'TasksTab' ? 'TasksTab' : 'ScheduleTab';
                        tabNavigation.navigate(target, { createRequest: Date.now() });
                      },
                    })}
                    options={{
                      title: t('common.create', lang),
                      tabBarLabel: t('common.create', lang),
                      tabBarSystemItem: 'search',
                      tabBarRole: 'prominent',
                      tabBarIcon: getNativeTabIcon('plus'),
                      tabBarSelectionEnabled: false,
                    }}
                  />
                )}
              </NativeTab.Navigator>
            ) : (
              <Tab.Navigator
                initialRouteName={lastFocusedTab.current || 'ScheduleTab'}
                detachInactiveScreens={true}
                backBehavior={usesSideNavigation ? 'history' : 'firstRoute'}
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
                  <PlanItTabBar {...props} insets={insets} onLayout={handleLayout} />
                ))}
                screenOptions={({ route, navigation: tabNavigation }) => {
                  // Behind the settings dialog only the tab it was opened from shows, rendered even when a link
                  // opened settings first; the other kept tabs stay hidden.
                  const state = tabNavigation.getState();
                  const settingsOpen = settingsDialog && state.routes[state.index]?.name === 'SettingsTab';
                  const backdrop = settingsOpen && route.name === getSettingsBackdropTab(state);
                  // Wide layouts fade between tabs. A fade would blank the tab that stays visible behind the settings dialog,
                  // so opening and closing the dialog switch tabs without one.
                  const leftSettings = settingsDialog && lastFocusedTab.current === 'SettingsTab' && state.routes[state.index]?.name !== 'SettingsTab';
                  const fadesBetweenTabs = usesSideNavigation && !reduceMotion && !settingsOpen && !leftSettings;
                  let sceneStyle;
                  if (settingsOpen && route.name === 'SettingsTab') sceneStyle = { backgroundColor: 'transparent' };
                  else if (settingsOpen && !backdrop) sceneStyle = { display: 'none' };
                  return {
                    sceneStyle,
                    tabBarPosition: usesSideNavigation ? 'left' : 'bottom',
                    tabBarActiveTintColor: themeColors.accentColor,
                    tabBarInactiveTintColor: themeColors.textColor2,
                    tabBarHideOnKeyboard: true,
                    lazy: !backdrop,
                    animation: fadesBetweenTabs ? 'fade' : 'none',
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
                <Tab.Screen
                  name="SettingsTab"
                  component={SettingsStackWrapper}
                  options={{
                    tabBarLabel: settingsTabLabel,
                    tabBarIcon: ({ color, size, focused }) => (
                      <GearSix size={size} color={color} weight={focused ? 'fill' : 'regular'} />
                    ),
                  }}
                />
              </Tab.Navigator>
            )}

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
