import React, { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { SPACE, TYPE } from '../config/uiTokens';
import { useScheduleData } from '../context/ScheduleProvider';
import useAppLanguage from '../hooks/useAppLanguage';
import useAppTheme from '../hooks/useAppTheme';
import useSystemThemeColors from '../hooks/useSystemThemeColors';
import { logCrashlyticsError } from '../utils/analytics/crashlytics';
import { t } from '../utils/i18n';
import AppButton from './ui/AppButton';

function ErrorScreen({ colors, lang, onRetry, children }) {
  return (
    <View accessibilityRole="alert" accessibilityLiveRegion="polite"
      style={[styles.screen, { backgroundColor: colors.backgroundColor }]}>
      <Text style={[styles.title, { color: colors.textColor }]}>{t('common.error_title', lang)}</Text>
      <AppButton label={t('common.retry', lang)} themeColors={colors} onPress={onRetry} style={styles.button} />
      {children}
    </View>
  );
}

function ScreenError({ onRetry, children }) {
  const { lang } = useScheduleData();
  const { colors } = useAppTheme();
  return <ErrorScreen colors={colors} lang={lang} onRetry={onRetry}>{children}</ErrorScreen>;
}

// Replaces the app together with its providers, so it reads the saved language and the system theme itself.
function AppError({ onRetry }) {
  const { lang } = useAppLanguage();
  const { colors } = useSystemThemeColors();

  useEffect(() => {
    SplashScreen.hideAsync().catch(console.warn);
  }, []);

  return (
    <>
      <StatusBar style="auto" />
      <ErrorScreen colors={colors} lang={lang} onRetry={onRetry} />
    </>
  );
}

class ErrorBoundary extends React.Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    logCrashlyticsError(error, `render ${this.props.name}`);
    this.props.onError?.(error);
  }

  retry = () => this.setState({ failed: false });

  render() {
    const { fallback: Fallback, fallbackAction, children } = this.props;
    return this.state.failed ? <Fallback onRetry={this.retry}>{fallbackAction}</Fallback> : children;
  }
}

export const AppErrorBoundary = ({ children }) => (
  <ErrorBoundary name="App" fallback={AppError}>{children}</ErrorBoundary>
);

export const ScreenErrorBoundary = ({ name, children, onError, fallbackAction }) => (
  <ErrorBoundary name={name} fallback={ScreenError} onError={onError} fallbackAction={fallbackAction}>{children}</ErrorBoundary>
);

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: SPACE.lg, padding: SPACE.xl },
  title: { ...TYPE.title, textAlign: 'center' },
  button: { alignSelf: 'center' },
});
