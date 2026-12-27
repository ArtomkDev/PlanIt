import React, { lazy, Suspense, useState } from 'react';
import { View } from 'react-native';
import { ScreenErrorBoundary } from '../../../components/ErrorBoundary';
import BlymLoader from '../../../components/ui/BlymLoader';
import { useScheduleData } from '../../../context/ScheduleProvider';
import { t } from '../../../utils/i18n';

function DocumentReader() {
  const { lang } = useScheduleData();
  // React caches a rejected lazy import. Retrying the boundary must start a fresh request.
  const [Reader] = useState(() => lazy(() => import('./LegalDocumentScreen.jsx')));
  return (
    <Suspense fallback={
      <View accessibilityRole="progressbar" accessibilityLabel={t('schedule.loading', lang)}
        style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <BlymLoader />
      </View>
    }>
      <Reader />
    </Suspense>
  );
}

export default function LegalDocumentScreen() {
  return <ScreenErrorBoundary name="LegalDocument"><DocumentReader /></ScreenErrorBoundary>;
}
