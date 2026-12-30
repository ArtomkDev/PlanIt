import 'react-native-gesture-handler';
import React, { useEffect, useMemo, useState, useRef } from "react";
import { Platform, View } from 'react-native';
import { NavigationContainer, DarkTheme, DefaultTheme, getStateFromPath } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { onIdTokenChanged, signOut } from "firebase/auth";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { BottomSheetPresentationProvider } from "./context/BottomSheetPresentationContext";
import { AppDialogProvider } from "./context/AppDialogContext";
import { SafeAreaProvider } from "react-native-safe-area-context";
import * as LinkingExpo from 'expo-linking';

import { auth } from "./config/firebase";
import { trackScreenView } from "./utils/analytics/analytics";
import { setCrashlyticsUser, initGlobalErrorHandling } from "./utils/analytics/crashlytics";
import { setDiagnosticAccount } from "./utils/appLog";
import { ScheduleProvider, useScheduleData } from "./context/ScheduleProvider";
import { AttachmentImagePreviewProvider } from "./context/AttachmentImagePreviewContext";
import { registerDevice, listenForDeviceRemoval } from "./utils/deviceService";
import { consumeManualLogin, setManualLogin } from "./utils/authFlags";
import useAppLanguage from './hooks/useAppLanguage';
import { AccountAccessProvider } from './pages/Settings/AccountAccessContext';
import { AdsProvider } from './context/AdsContext';
import CookieConsentBanner from './components/privacy/CookieConsentBanner';
import WebThemeStyles from './components/ui/WebThemeStyles';
import NativeThemeStyles from './components/ui/NativeThemeStyles';
import useAppTheme from './hooks/useAppTheme';
import useNavigationPlacement from './hooks/useNavigationPlacement';
import useNetworkStatus from './hooks/useNetworkStatus';
import useSystemThemeColors from './hooks/useSystemThemeColors';
import StartupScreen from './components/ui/StartupScreen';
import { t } from './utils/i18n';
import { createPasswordResetNavigationUrl } from './auth/accountEmailService';
import { resolveWebAuthRedirectOnce } from './auth/authServices';
import { getLocalSchedule } from './utils/storage';
import { releaseAttachmentObjectUrls } from './services/attachmentService';
import { resumePendingAccountDeletions } from './services/localAccountDataService';
import { WEBSITE_URL, WEB_APP_URL } from './config/website.cjs';
import mainLayoutLinking from './navigation/mainLayoutLinking';
import { getSettingsRouteTitleKey } from './layouts/SettingsPresentationContext';
import { clearWidgetScheduleData, syncWidgetPushSubscription } from './widgets/widgetService';
import { readSharedScheduleImport, clearSharedScheduleImport, resolveSharedScheduleImportUrl } from './services/shareService';
import { claimEntryLegalAcceptance, hasLegalAcceptance } from './services/legalAcceptanceService';
import { clearRestoreCredential, restoreSignIn, syncRestoreCredential } from './services/restoreCredentialService';
import { clearAllLocalNotifications, getLaunchNotificationUrl, subscribeToNotificationUrls } from './services/notificationService';

initGlobalErrorHandling();
SplashScreen.preventAutoHideAsync().catch(() => {});

const Stack = createNativeStackNavigator();

const linking = {
  prefixes: [LinkingExpo.createURL('/'), 'planit://', WEBSITE_URL, WEB_APP_URL],
  getInitialURL: async () => {
    const notificationUrl = getLaunchNotificationUrl();
    if (notificationUrl) return notificationUrl;
    const url = await LinkingExpo.getInitialURL();
    return createPasswordResetNavigationUrl(url);
  },
  subscribe: (listener) => {
    const subscription = LinkingExpo.addEventListener('url', ({ url }) => {
      listener(createPasswordResetNavigationUrl(url));
    });
    const unsubscribeNotifications = subscribeToNotificationUrls(listener);

    return () => {
      subscription.remove();
      unsubscribeNotifications();
    };
  },
  config: {
    screens: {
      MainLayout: mainLayoutLinking,
      Auth: 'auth',
      PasswordReset: 'password-reset',
      LegalDocument: 'legal/:documentType',
      SharedSchedule: 'share/:code',
    },
  },
};

const APP_TITLE = 'PlanIt';
const SECTION_TITLE_KEYS = {
  ScheduleTab: 'common.schedule',
  TasksTab: 'common.tasks',
  AssistantTab: 'task_assistant.title',
  SettingsTab: 'common.settings',
  SettingsOverview: 'common.settings',
  ScheduleEditorScreen: 'settings.layer.current_schedule',
  AboutApp: 'settings.sections.about',
  LegalDocument: 'settings.layer.legal',
  Auth: 'settings.layer.sign_in',
};

// Browser tabs name the open section, e.g. "Розклад · PlanIt" or "Теми · PlanIt".
export const getDocumentTitle = (routeName, lang, embedded) => {
  const key = SECTION_TITLE_KEYS[routeName] || getSettingsRouteTitleKey(routeName, embedded);
  return key ? `${t(key, lang)} · ${APP_TITLE}` : APP_TITLE;
};

// Reads the provider language and theme so a choice made in the app, including on the shared schedule
// preview before sign-in, also applies to the banner.
function AppCookieConsentBanner() {
  const { isLangLoading, lang } = useScheduleData();
  const { colorScheme } = useAppTheme();
  return isLangLoading ? null : <CookieConsentBanner lang={lang} isDark={colorScheme === 'dark'} />;
}

const ThemedNavigationContainer = React.forwardRef(function ThemedNavigationContainer(props, ref) {
  const { colorScheme, colors } = useAppTheme();
  const { isDevicePrefsReady, isLangLoading, lang } = useScheduleData();
  const embedded = useNavigationPlacement() !== 'bottom';
  const canRenderNavigation = isDevicePrefsReady && !isLangLoading;
  // Built inside ScheduleProvider so language switches update browser tab titles immediately.
  const documentTitle = useMemo(() => ({
    formatter: (_options, route) => getDocumentTitle(route?.name, lang, embedded),
  }), [lang, embedded]);
  const navigationTheme = useMemo(() => {
    const base = colorScheme === 'dark' ? DarkTheme : DefaultTheme;
    return { ...base, colors: { ...base.colors, primary: colors.accentColor,
      background: colors.backgroundColor, card: colors.backgroundColor2,
      text: colors.textColor, border: colors.borderColor, notification: colors.accentColor } };
  }, [colorScheme, colors]);

  if (!canRenderNavigation) return null;
  return (
    <View style={{ flex: 1, backgroundColor: colors.backgroundColor }}>
      <NavigationContainer {...props} ref={ref} theme={navigationTheme} documentTitle={documentTitle} />
    </View>
  );
});

export default function RootApp() {
  const [user, setUser] = useState(null);
  const [accessChange, setAccessChange] = useState(null);
  const isOnline = useNetworkStatus();
  const [guest, setGuest] = useState(false);
  // A guest who opened sign-in from the app can go back to the same guest session until an account signs in.
  const [guestExited, setGuestExited] = useState(false);
  const [pendingShareSchedule, setPendingShareSchedule] = useState(null);
  const [authResolved, setAuthResolved] = useState(false);
  const [navigationReady, setNavigationReady] = useState(false);
  const [initialRoute, setInitialRoute] = useState(null);
  const [mainReady, setMainReady] = useState(false);
  const [startupVisible, setStartupVisible] = useState(true);
  const { lang, isLangLoading } = useAppLanguage();
  const langRef = useRef(lang);
  langRef.current = lang;
  const { colors: systemColors, isDark } = useSystemThemeColors();

  const navigationRef = useRef();
  const routeNameRef = useRef();
  // Android keeps returning the launch link for the whole process, so a navigation remounted for a
  // new session would open that link again.
  const launchUrlHandledRef = useRef(false);
  const navigationLinking = useMemo(() => ({
    ...linking,
    getInitialURL: async () => (launchUrlHandledRef.current ? null : linking.getInitialURL()),
  }), []);
  const sessionScope = user ? `user:${user.uid}` : guest ? 'guest' : null;
  const [initialNavigation, setInitialNavigation] = useState(null);
  useEffect(() => {
    if (!authResolved) return;
    setNavigationReady(false);
    setInitialRoute(null);
    setMainReady(false);
    setStartupVisible(true);
    let active = true;
    (async () => {
      const [url, intent] = await Promise.all([
        navigationLinking.getInitialURL().catch(() => null), readSharedScheduleImport().catch(() => null),
      ]);
      const resolved = resolveSharedScheduleImportUrl(url, intent, sessionScope);
      const initialState = resolved !== url && resolved?.startsWith('planit://')
        ? getStateFromPath(resolved.slice('planit://'.length), linking.config) : undefined;
      if (active) setInitialNavigation({ scope: sessionScope, initialState });
    })();
    return () => { active = false; };
  }, [authResolved, sessionScope]);

  useEffect(() => () => releaseAttachmentObjectUrls(), [user?.uid, guest]);

  useEffect(() => {
    let deviceListenerUnsubscribe = () => {};
    let active = true;
    let sessionGeneration = 0;
    let activeVerifiedUser = null;
    let signedInUid = null;
    let switchingAccount = false;
    let startupResolved = false;
    const pendingCleanup = resumePendingAccountDeletions().catch(console.error);
    const pendingRedirect = resolveWebAuthRedirectOnce().catch(() => null);

    const authUnsubscribe = onIdTokenChanged(auth, async (firebaseUser) => {
      if (firebaseUser?.emailVerified && activeVerifiedUser === firebaseUser) {
        setUser(firebaseUser);
        return;
      }
      activeVerifiedUser = null;
      const generation = ++sessionGeneration;
      const isCurrentSession = () => active && generation === sessionGeneration;
      deviceListenerUnsubscribe();
      deviceListenerUnsubscribe = () => {};
      const leftAccount = signedInUid !== null && (!firebaseUser?.emailVerified || signedInUid !== firebaseUser.uid);
      const endedSession = !firebaseUser?.emailVerified && (leftAccount || switchingAccount);
      if (leftAccount || !firebaseUser?.emailVerified) setCrashlyticsUser('');
      if (leftAccount || endedSession) {
        // Keep push registered during a direct switch unless the new sign-in is interrupted.
        switchingAccount = !!firebaseUser?.emailVerified;
        clearAllLocalNotifications({ unregisterPush: endedSession }).catch(console.error);
      }
      if (leftAccount) {
        signedInUid = null;
        setDiagnosticAccount(null);
        // Token and storage checks for the next account can stall while offline.
        setAuthResolved(false);
        setUser(null);
        setAccessChange(null);
        setPendingShareSchedule(null);
        clearRestoreCredential().catch(console.error);
        clearWidgetScheduleData().catch(console.error);
      }
      if (endedSession) clearSharedScheduleImport().catch(console.error);
      await pendingCleanup;
      await pendingRedirect;
      if (!isCurrentSession()) return;

      const handleSignOut = () => {
        if (isCurrentSession() && auth.currentUser === firebaseUser) {
          signOut(auth).catch(console.error);
        }
      };

      const attachDeviceListener = async () => {
        if (!isCurrentSession()) return;
        const unsubscribe = await listenForDeviceRemoval(firebaseUser.uid, handleSignOut, (revision, restrictedUntil, quotaRevision) => {
          if (!isCurrentSession()) return;
          const uid = firebaseUser.uid;
          setAccessChange(previous => previous?.uid === uid && previous.revision === revision
            && previous.restrictedUntil === restrictedUntil && previous.quotaRevision === quotaRevision
            ? previous : { uid, revision, restrictedUntil, quotaRevision });
        });
        if (!isCurrentSession()) return unsubscribe();
        deviceListenerUnsubscribe = unsubscribe;
      };
      
      if (firebaseUser) {
        if (firebaseUser.emailVerified) {
          // reload() reports the verified email before the ID token carries the claim that
          // Firestore rules check, so a stale token would fail the first schedule load.
          const tokenResult = await firebaseUser.getIdTokenResult().catch(() => null);
          if (!isCurrentSession()) return;
          if (tokenResult && tokenResult.claims.email_verified !== true) {
            await firebaseUser.getIdToken(true).catch(console.error);
            if (!isCurrentSession()) return;
          }
          await claimEntryLegalAcceptance(firebaseUser.uid).catch(console.error);
          if (!isCurrentSession()) return;
          signedInUid = firebaseUser.uid;
          setDiagnosticAccount(signedInUid);
          switchingAccount = false;
          startupResolved = true;
          const shouldCreateLoginNotification = consumeManualLogin();
          setUser(firebaseUser);
          setGuest(false);
          setGuestExited(false);
          setAuthResolved(true); 
          setCrashlyticsUser(firebaseUser.uid);
          
          if (!shouldCreateLoginNotification) {
            try {
              await attachDeviceListener().catch(attachDeviceListener);
            } catch (error) {
              console.error(error);
              handleSignOut();
              return;
            }
            if (!isCurrentSession()) return;
          }
          try {
            await registerDevice(firebaseUser.uid, {
              isCurrentSession,
              createLoginNotification: shouldCreateLoginNotification,
              allowReactivation: shouldCreateLoginNotification
                && !!tokenResult && tokenResult.claims.firebase?.sign_in_provider !== 'custom'
                && tokenResult.claims.restoreAuthTime === undefined,
              lang: langRef.current,
            });
            if (isCurrentSession()) {
              syncRestoreCredential(firebaseUser).catch(console.error);
              syncWidgetPushSubscription();
            }
            if (shouldCreateLoginNotification) await attachDeviceListener();
            if (isCurrentSession()) activeVerifiedUser = firebaseUser;
          } catch (error) {
            if (!isCurrentSession()) return;
            if (error?.code === 'device/revoked') {
              handleSignOut();
              return;
            }
            console.error(error);
            if (shouldCreateLoginNotification) await attachDeviceListener().catch(handleSignOut);
          }
        } else {
          startupResolved = true;
          setManualLogin(false);
          setUser(null);
          setGuest(false); 
          setAuthResolved(true);
        }
      } else {
        setUser(null);
        if (startupResolved) {
          if (endedSession) setGuest(false);
          setAuthResolved(true);
        } else {
          // Only startup restores a session: leaving guest mode signs out again, and restoring the
          // guest then would undo the exit. A successful restore signs in, which emits the restored
          // user to this listener.
          if (await restoreSignIn(isCurrentSession).catch((error) => { console.error(error); return false; })) return;
          if (!isCurrentSession()) return;
          try {
            const localSchedule = await getLocalSchedule(null);
            const pendingImport = await readSharedScheduleImport().catch(() => null);
            const guestImport = pendingImport?.stage === 'ready' && pendingImport.scope === 'guest';
            let resumeGuest = !!localSchedule || guestImport;
            if (resumeGuest && Platform.OS === 'android') {
              // Android can restore both a schedule and an old guest choice after reinstall.
              const installed = await require('expo-application').getInstallationTimeAsync();
              resumeGuest = await hasLegalAcceptance('guest', installed.getTime());
            } else if (!localSchedule && guestImport) {
              resumeGuest = await hasLegalAcceptance('guest');
            }
            if (!isCurrentSession()) return;
            setGuest(resumeGuest);
          } catch (e) {
            if (!isCurrentSession()) return;
            if (e?.code === 'local-storage/corrupt-data') setGuest(true);
            console.warn(e);
          } finally {
            if (isCurrentSession()) {
              startupResolved = true;
              setAuthResolved(true);
            }
          }
        }
      }
    });

    return () => {
      active = false;
      sessionGeneration += 1;
      setDiagnosticAccount(null);
      authUnsubscribe();
      deviceListenerUnsubscribe();
    };
  }, []);

  const appIsReady = authResolved && !isLangLoading && initialNavigation?.scope === sessionScope;

  const showStartup = !appIsReady || startupVisible;
  const hasFirstFrame = appIsReady && navigationReady && initialRoute !== null;

  const handleExitGuest = (intent) => {
    if (intent?.shareSchedule?.id) setPendingShareSchedule(intent.shareSchedule);
    setGuest(false);
    setGuestExited(true);
  };

  const returnToGuest = () => {
    setGuestExited(false);
    setGuest(true);
  };

  const content = appIsReady && (
      <SafeAreaProvider>
        {/* Base of the status bar stack: system-themed screens follow the device theme, and
            screens with an app theme mount their own StatusBar on top of this one. */}
        <StatusBar style="auto" />
        <AttachmentImagePreviewProvider key={user?.uid || (guest ? 'guest' : 'signed-out')}>
          <AccountAccessProvider uid={user?.uid} sessionStart={user?.metadata?.lastSignInTime}
            isOnline={isOnline} change={accessChange}>
            <ScheduleProvider guest={guest} user={user} isOnline={isOnline}>
              <WebThemeStyles />
              <NativeThemeStyles />
              <AppDialogProvider>
              <BottomSheetPresentationProvider>
                <ThemedNavigationContainer
                ref={navigationRef}
                linking={navigationLinking}
                initialState={initialNavigation.initialState}
                onReady={() => {
                  setNavigationReady(true);
                  launchUrlHandledRef.current = true;
                  if (navigationRef.current) {
                    routeNameRef.current = navigationRef.current.getCurrentRoute()?.name;
                  }
                }}
                onStateChange={async () => {
                  const previousRouteName = routeNameRef.current;
                  const currentRouteName = navigationRef.current?.getCurrentRoute()?.name;

                  if (previousRouteName !== currentRouteName && currentRouteName) {
                    trackScreenView(currentRouteName);
                  }
                  routeNameRef.current = currentRouteName;
                }}
                >
                  <Stack.Navigator
                    screenOptions={{ headerShown: false, animation: startupVisible ? 'none' : 'fade', animationDuration: 500 }}
                    screenLayout={({ children, route, navigation }) => (
                      <View style={{ flex: 1 }} onLayout={() => {
                        if (startupVisible && navigation.isFocused()) setInitialRoute(route.name);
                      }}>{children}</View>
                    )}
                  >
                  {user || guest ? (
                    <Stack.Screen name="MainLayout">
                      {(props) => {
                        const MainLayout = require('./layouts/MainLayout').default;
                        return (
                          <AdsProvider>
                            <MainLayout
                              {...props}
                              guest={guest}
                              onStartupReady={startupVisible ? setMainReady : undefined}
                              onExitGuest={handleExitGuest}
                              pendingShareSchedule={pendingShareSchedule}
                              onClosePendingShare={() => setPendingShareSchedule(null)}
                            />
                          </AdsProvider>
                        );
                      }}
                    </Stack.Screen>
                  ) : (
                    <Stack.Screen name="Auth">
                      {(props) => {
                        const AuthScreen = require('./auth/AuthScreen').default;
                        return <AuthScreen {...props} onGuestLogin={() => setGuest(true)}
                          onReturnToGuest={guestExited ? returnToGuest : undefined} />;
                      }}
                    </Stack.Screen>
                  )}
                  <Stack.Screen name="PasswordReset">
                    {(props) => {
                      const PasswordResetScreen = require('./auth/PasswordResetScreen').default;
                      return <PasswordResetScreen
                        {...props}
                        fallbackRoute={user || guest ? 'MainLayout' : 'Auth'}
                      />;
                    }}
                  </Stack.Screen>
                  <Stack.Screen name="LegalDocument" getComponent={() => require('./pages/Settings/components/LegalDocumentScreen').default} />
                  <Stack.Screen name="SharedSchedule">
                    {(props) => {
                      const SharedScheduleScreen = require('./pages/Schedule/SharedScheduleScreen').default;
                      return <SharedScheduleScreen {...props} onExitGuest={handleExitGuest} fallbackRoute={user || guest ? 'MainLayout' : 'Auth'} onGuestLogin={() => setGuest(true)} />;
                    }}
                  </Stack.Screen>
                  </Stack.Navigator>
                </ThemedNavigationContainer>
              </BottomSheetPresentationProvider>
              </AppDialogProvider>
              <AppCookieConsentBanner />
            </ScheduleProvider>
          </AccountAccessProvider>
        </AttachmentImagePreviewProvider>
      </SafeAreaProvider>
  );

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: systemColors.backgroundColor }}>
      <View style={{ flex: 1 }} accessibilityElementsHidden={showStartup}
        importantForAccessibility={showStartup ? 'no-hide-descendants' : 'auto'}
        inert={Platform.OS === 'web' ? showStartup : undefined}>
        {content}
      </View>
      {showStartup && (
        <StartupScreen
          lang={lang}
          dark={isDark}
          hasFirstFrame={hasFirstFrame}
          ready={hasFirstFrame && (initialRoute !== 'MainLayout' || mainReady)}
          onVisibilityChange={setStartupVisible}
        />
      )}
    </GestureHandlerRootView>
  );
}
