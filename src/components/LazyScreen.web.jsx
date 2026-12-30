import React, { lazy, Suspense, useEffect, useEffectEvent, useRef, useState } from 'react';
import { View } from 'react-native';
import { ScreenErrorBoundary } from './ErrorBoundary';
import AppButton from './ui/AppButton';
import BlymLoader from './ui/BlymLoader';
import { SPACE } from '../config/uiTokens';
import { useScheduleData } from '../context/ScheduleProvider';
import useAppTheme from '../hooks/useAppTheme';
import { t } from '../utils/i18n';

function ReloadPageButton() {
  const { colors } = useAppTheme();
  const { lang } = useScheduleData();
  return <AppButton label={t('common.reload_page', lang)} themeColors={colors} variant="secondary"
    onPress={() => window.location.reload()} />;
}

function LoadingScreen({ showLoader, allowPageReload, onUnavailable }) {
  const { lang } = useScheduleData();
  const [delayed, setDelayed] = useState(false);
  const reveal = useEffectEvent(() => {
    setDelayed(true);
    onUnavailable?.();
  });
  useEffect(() => {
    if (!allowPageReload) return;
    // A stalled Metro script can stay pending. Leave it mounted so a late response still works.
    const timer = setTimeout(reveal, 12000);
    return () => clearTimeout(timer);
  }, [allowPageReload]);

  if (!showLoader && !delayed) return null;
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: SPACE.lg }}>
      <View accessibilityRole="progressbar" accessibilityLabel={t('schedule.loading', lang)}>
        <BlymLoader />
      </View>
      {delayed && <ReloadPageButton />}
    </View>
  );
}

function ScreenContent({ load, screenProps, fallback }) {
  // React caches a rejected import. A retry must remount the lazy component inside the boundary.
  const [Screen] = useState(() => lazy(load));
  return (
    <Suspense fallback={fallback}>
      <Screen {...screenProps} />
    </Suspense>
  );
}

export default function LazyScreen({ name, load, screenProps, onUnavailable, showLoader = true, allowPageReload = false }) {
  const failedImports = useRef(0);
  const [offerReload, setOfferReload] = useState(false);
  const loadScreen = async () => {
    try {
      const screen = await load();
      failedImports.current = 0;
      return screen;
    } catch (error) {
      failedImports.current++;
      throw error;
    }
  };
  const onError = () => {
    if (allowPageReload) setOfferReload(failedImports.current >= 2);
    onUnavailable?.();
  };
  return (
    <ScreenErrorBoundary name={name} onError={onError} fallbackAction={offerReload && <ReloadPageButton />}>
      <ScreenContent load={allowPageReload ? loadScreen : load} screenProps={screenProps}
        fallback={<LoadingScreen showLoader={showLoader} allowPageReload={allowPageReload} onUnavailable={onUnavailable} />} />
    </ScreenErrorBoundary>
  );
}
