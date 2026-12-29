import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import AppButton from '../../../components/ui/AppButton';
import SettingsGroup from '../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../components/ui/SettingsKit/SettingsRow';
import { postAccountRequest } from '../../../services/accountAccessService';
import { APP_VERSION, PLATFORM_NAME } from '../../../utils/appInfo';
import { getDiagnosticEntries } from '../../../utils/appLog';
import { getLocale, t } from '../../../utils/i18n';
import DiagnosticLog from './DiagnosticLog';

export default function DiagnosticSharing({ uid, lang, colors, children }) {
  const [preview, setPreview] = useState(null);
  const [expiresAt, setExpiresAt] = useState(null);
  const [pending, setPending] = useState(null);
  const [error, setError] = useState(null);
  const request = useRef(null);
  const copy = (key, params) => t('settings.diagnostics.' + key, lang, params);

  const run = useCallback(async operation => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(operation.action);
    if (operation.action === 'status') setExpiresAt(null);
    setError(null);
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const result = await postAccountRequest(uid, controller.signal, 'accountDiagnostics', operation);
      if (request.current !== controller) return;
      if (!Number.isSafeInteger(result.expiresAt) || result.expiresAt < 0
        || (operation.action === 'share' && !result.expiresAt)
        || (operation.action === 'remove' && result.expiresAt !== 0)) throw new Error('unavailable');
      setExpiresAt(result.expiresAt);
      setPreview(null);
    } catch (failure) {
      if (request.current !== controller) return;
      setError(failure.message === 'too_many_requests' ? 'rate_limit'
        : failure.message === 'forbidden' && operation.action === 'share' ? 'share_forbidden' : operation.action + '_failed');
    } finally {
      clearTimeout(timer);
      if (request.current === controller) {
        request.current = null;
        setPending(null);
      }
    }
  }, [uid]);

  useEffect(() => {
    run({ action: 'status' });
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [run]);

  useEffect(() => {
    if (!expiresAt) return;
    const timer = setTimeout(() => setExpiresAt(0), Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [expiresAt]);

  const review = () => {
    const entries = getDiagnosticEntries(uid);
    setError(entries.length ? null : 'session_empty');
    if (entries.length) setPreview({ entries, platform: Platform.OS, version: APP_VERSION });
  };
  const cancel = () => {
    setPreview(null);
    setError(null);
    if (error === 'share_failed') run({ action: 'status' });
  };
  const button = { themeColors: colors, fullWidth: true, disabled: !!pending };
  const notice = error && <Text accessibilityRole="alert" style={[styles.note, { color: colors.dangerColor }]}>
    {copy(error)}
  </Text>;

  if (preview) return <SettingsGroup title={copy('preview')} themeColors={colors}>
    <SettingsRow label={PLATFORM_NAME + ' · ' + preview.version} desc={copy('review_hint')}
      showCaret={false} themeColors={colors} />
    <DiagnosticLog entries={preview.entries} colors={colors} lang={lang} />
    <View style={styles.actions}>
      <Text style={[styles.note, { color: colors.textColor }]}>{copy('consent')}</Text>
      {notice}
      <AppButton {...button} label={copy('send')} loading={pending === 'share'}
        onPress={() => run({ action: 'share', ...preview })} />
      <AppButton {...button} label={t('common.cancel', lang)} variant="secondary" onPress={cancel} />
    </View>
  </SettingsGroup>;

  return <>
    <SettingsGroup title={copy('support')} themeColors={colors}>
      <View style={styles.actions}>
        {!!expiresAt && <Text accessibilityLiveRegion="polite" style={[styles.note, { color: colors.textColor }]}>
          {copy('available_until', { time: new Date(expiresAt).toLocaleString(getLocale(lang), { dateStyle: 'medium', timeStyle: 'short' }) })}
        </Text>}
        {notice}
        {expiresAt === null && error
          ? <AppButton {...button} label={t('common.retry', lang)} variant="secondary" onPress={() => run({ action: 'status' })} />
          : <AppButton {...button} label={copy('review')} loading={pending === 'status'} variant="secondary" onPress={review} />}
        {!!expiresAt && <AppButton {...button} label={copy('remove')} variant="dangerSoft"
          loading={pending === 'remove'} onPress={() => run({ action: 'remove' })} />}
      </View>
    </SettingsGroup>
    {children}
  </>;
}

const styles = StyleSheet.create({
  actions: { padding: 16, gap: 10 },
  note: { fontSize: 14, lineHeight: 20 },
});
