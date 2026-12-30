import React, { useEffect, useEffectEvent, useRef, useState } from 'react';
import { AppState, Linking, Platform, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { ShieldCheck } from 'phosphor-react-native';
import AppButton from '../../../../components/ui/AppButton';
import AppSwitch from '../../../../components/ui/AppSwitch';
import TextInput from '../../../../components/ui/AppTextInput';
import SettingsGroup from '../../../../components/ui/SettingsKit/SettingsGroup';
import SettingsRow from '../../../../components/ui/SettingsKit/SettingsRow';
import { app } from '../../../../config/firebase';
import { FIREBASE_DEVELOPMENT_PROJECT_ID } from '../../../../config/firebaseProjects.cjs';
import { WEB_APP_URL } from '../../../../config/website.cjs';
import { useAppDialog } from '../../../../context/AppDialogContext';
import { useOwnerSession } from '../../../../context/OwnerSessionContext';
import { getPasskeyIssue } from '../../../../services/ownerPasskey';
import { t } from '../../../../utils/i18n';
import { getAccountFormStyles } from '../AccountSettings/components/accountFormStyles';
import AccessControls from './AccessControls';
import AvatarReports from './AvatarReports';
import OwnerAudit from './OwnerAudit';
import PremiumMetrics from './PremiumMetrics';
import PremiumMembers from './PremiumMembers';
import SystemControls from './SystemControls';

const ownerOrigin = app.options.projectId === FIREBASE_DEVELOPMENT_PROJECT_ID
  ? 'https://planitflow-dev.firebaseapp.com' : WEB_APP_URL;
const setupErrors = ['unsupported', 'passkey_build', 'passkey_configuration',
  'app_check', 'app_check_throttled', 'app_check_recaptcha', 'app_check_timeout'];
const pickerErrors = ['verification', 'wrong_key', 'passkey_missing', 'passkey_timeout', 'passkey_interrupted', 'passkey_request'];
const errors = [...pickerErrors, ...setupErrors, 'not_found', 'review_required', 'too_many_requests', 'premium_duration',
  'announcements_disabled', 'announcements_full', 'announcement_image_invalid', 'announcement_rejected',
  'announcement_stale', 'announcement_review_limit', 'publication_limit', 'ai_state_changed',
  'gifts_full', 'gift_duplicate', 'gift_stale', 'gift_deadline'];
const sections = ['systemSettings', 'audit', 'members', 'metrics', 'avatarReports'];
const refreshLabels = {
  systemSettings: Platform.OS === 'ios' ? 'system_refresh_ios' : 'system_refresh', audit: 'audit_refresh', members: 'members_refresh',
};
const lookups = ['status', 'diagnostics', ...sections];
const quotaActions = ['grant', 'revoke', 'bonus', 'removeBonus'];

export default function OwnerPanel({ uid, ownId, stage, lang, themeColors }) {
  const session = useOwnerSession();
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(null);
  const [enrolled, setEnrolled] = useState(false);
  const currentStage = enrolled && stage === 'setup' ? 'pending' : stage;
  const dialog = useAppDialog();
  const external = Platform.OS === 'web' && globalThis.location?.origin !== ownerOrigin;
  const issue = getPasskeyIssue();
  const active = ready && !session.ending && session.expiresAt > Date.now();
  const copy = (key, params) => t('settings.account_settings.owner.' + key, lang, params);
  const { begin } = session;

  useEffect(() => {
    if (external || issue) return;
    const controller = new AbortController();
    setReady(null);
    begin(uid, controller.signal).then(ok => {
      if (!controller.signal.aborted) setReady(ok);
    }).catch(() => {
      if (!controller.signal.aborted) setReady(false);
    });
    return () => controller.abort();
  }, [begin, uid, external, issue, attempt]);

  const openSite = async () => {
    try {
      await Linking.openURL(ownerOrigin + '/settings/admin');
    } catch {
      dialog.alert({ title: t('common.error', lang), message: copy('open_failed') });
    }
  };
  const website = <AppButton label={copy('browser')} themeColors={themeColors} onPress={openSite} />;
  if (external) return website;
  if (issue) return <>
    <SettingsGroup themeColors={themeColors}>
      <SettingsRow icon={ShieldCheck} label={copy('key')} desc={copy(issue)} themeColors={themeColors} showCaret={false} />
    </SettingsGroup>
    {Platform.OS !== 'web' && website}
  </>;
  if (!active) return <AppButton label={t('common.retry', lang)} themeColors={themeColors}
    loading={ready === null || session.ending} onPress={() => setAttempt(value => value + 1)} />;

  return <>
    <SettingsGroup themeColors={themeColors}>
      <SettingsRow icon={ShieldCheck} label={copy('session')} desc={copy('session_hint')}
        themeColors={themeColors} showCaret={false}
        rightContent={<Countdown until={session.expiresAt} color={themeColors.accentTextColor} copy={copy} />} />
    </SettingsGroup>
    <OwnerControls key={ownId + ':' + currentStage} uid={uid} ownId={ownId} stage={currentStage}
      session={session} onRegistered={() => setEnrolled(true)} lang={lang}
      themeColors={themeColors} copy={copy} dialog={dialog} onOpenSite={openSite} />
  </>;
}

function Countdown({ until, color, copy }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((until - now) / 1000));
  const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  return <Text accessibilityLabel={copy('time_left', { time })}
    style={{ color, fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{time}</Text>;
}

function OwnerControls({ uid, ownId, stage, onRegistered, lang, themeColors, copy, dialog, session, onOpenSite }) {
  const [view, setView] = useState(null);
  const [settings, setSettings] = useState(null);
  const [ticket, setTicket] = useState(null);
  const [id, setId] = useState('');
  const [pending, setPending] = useState(null);
  const [error, setError] = useState(null);
  const [systemError, setSystemError] = useState(null);
  const [fingerprint, setFingerprint] = useState(null);
  const [chooseKey, setChooseKey] = useState(false);
  const [copied, setCopied] = useState(false);
  const request = useRef(null);
  const styles = getAccountFormStyles(themeColors);
  const target = id.trim().toUpperCase();
  const status = view?.status;
  const busy = !!pending && !lookups.includes(pending);

  const clearReview = () => {
    if (request.current?.action === 'diagnostics') {
      request.current.controller.abort();
      request.current = null;
      setPending(null);
    }
    setView(null);
  };
  const clearAccess = () => {
    setSystemError(null);
    setView(null);
    setSettings(null);
    setTicket(null);
    setId('');
    setFingerprint(null);
    setCopied(false);
  };
  const unlock = useEffectEvent(() => perform('unlock'));
  useEffect(() => {
    if (stage === 'active' && AppState.currentState !== 'background') unlock();
    const subscription = AppState.addEventListener('change', state => {
      // Android may put PlanIt in the background while the system credential picker is open.
      if (state !== 'background') return;
      if (Platform.OS === 'android' && request.current?.prompting) {
        request.current.backgrounded = true;
        return;
      }
      request.current?.controller.abort();
      request.current = null;
      clearAccess();
      setPending(null);
      setError(null);
    });
    return () => {
      subscription.remove();
      request.current?.controller.abort();
      request.current = null;
    };
  }, [stage]);

  useEffect(() => {
    if (!ticket) return;
    return () => {
      const { lockOwnerSession } = require('../../../../services/ownerAccessService');
      lockOwnerSession(uid, ticket);
    };
  }, [uid, ticket]);

  useEffect(() => {
    if (!status) return;
    const premiumEnd = status.premiumUntil === 'lifetime' ? Infinity : status.premiumUntil || Infinity;
    const deadline = Math.min(status.reviewUntil || Date.now() + 180000, status.bonusUntil || Infinity,
      status.restrictedUntil || Infinity, premiumEnd);
    const timer = setTimeout(() => {
      clearReview();
      setError('review_required');
    }, Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [status]);

  const perform = async (action, parameters = {}, publicId = target, summary) => {
    const browsing = lookups.includes(action);
    if (request.current) {
      if (!request.current.browsing || !browsing || request.current.action === action) return;
      request.current.controller.abort();
    }
    const system = publicId === null;
    const controller = new AbortController();
    const operation = { action, browsing, controller, prompting: false, backgrounded: false };
    request.current = operation;
    if (action === 'status' || (sections.includes(action) && action !== view?.action)) setView(null);
    setPending(action);
    setError(null);
    setSystemError(null);
    const timer = setTimeout(() => {
      if (request.current !== operation) return;
      controller.abort();
      if (browsing) {
        request.current = null;
        setPending(null);
        setError('load_failed');
      }
    }, browsing ? 35000 : 120000);
    controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    try {
      if (stage === 'active' && !browsing && action !== 'unlock' && action !== 'reviewAnnouncement') {
        const replacing = action === 'setPremium' && !!status.premiumUntil;
        const disableAssistant = action === 'setLimits' && parameters.dailyLimitMicros === 0;
        let message = summary;
        if (quotaActions.includes(action)) message = copy('ai_shared');
        if (action === 'setLimits') message = copy('limits_summary', Object.fromEntries(
          Object.entries(parameters).map(([key, value]) => [key, value / 1e6])));
        if (disableAssistant) message += '\n' + copy('limit_zero');
        const confirmed = await dialog.confirm({
          title: copy('confirm_' + action, { id: publicId, count: parameters.days, percent: parameters.percent }),
          message: message ?? copy(action === 'restrict' ? 'scope' : replacing ? 'replace_warning' : 'verification_hint'),
          confirmLabel: copy(action),
          destructive: replacing || disableAssistant || ['restrict', 'revoke', 'removeBonus', 'removePremium', 'removeAvatar', 'blockAvatar',
            'pauseAi', 'withdrawAnnouncement', 'withdrawOrbitGift'].includes(action),
        });
        if (!confirmed || controller.signal.aborted) return;
      }
      if (Date.now() >= session.expiresAt) return session.expire();
      const { authorizeAccountAction, lockOwnerSession } = require('../../../../services/ownerAccessService');
      const result = await authorizeAccountAction(uid, action, publicId, controller.signal, {
        chooseKey, ticket, parameters,
        onPrompt: visible => { operation.prompting = visible; },
      });
      if (request.current !== operation || controller.signal.aborted || AppState.currentState === 'background') {
        if (result.ticket) lockOwnerSession(uid, result.ticket);
        if (request.current === operation) clearAccess();
        return;
      }
      if (action === 'systemSettings') {
        setSettings(result);
        setView({ action });
      } else if (system || action === 'diagnostics') return result;
      else if (result.ticket) setTicket(result.ticket);
      else if (result.status) setView({ action: 'status', status: result.status });
      else if (browsing) setView({ action, data: result[action], previous: parameters.cursor ? view : null });
      else if (result.updated) {
        const { guest, free, premium, dailyLimitMicros } = parameters;
        setView({ ...view, data: { ...view.data, limits: { guest, free, premium }, dailyLimitMicros } });
      } else if (result.registered) onRegistered();
      else if (result.fingerprint) setFingerprint(result.fingerprint);
    } catch (failure) {
      if (request.current !== operation) return;
      if (failure.message === 'recent_sign_in') return session.expire();
      const locked = operation.backgrounded || ['locked', 'verification', 'forbidden', 'account_changed'].includes(failure.message);
      if (locked) clearAccess();
      else if (status && (!browsing || failure.message === 'review_required')) setView(null);
      const report = system && !locked && !browsing ? setSystemError : setError;
      const code = failure.message === 'app_check' && failure.reason ? 'app_check_' + failure.reason : failure.message;
      report(errors.includes(code) ? code
        : failure.name === 'NotAllowedError' ? 'verification' : browsing && !locked ? 'load_failed'
          : system && !locked ? 'system_unavailable' : 'unavailable');
    } finally {
      clearTimeout(timer);
      if (request.current === operation) {
        request.current = null;
        setPending(null);
      }
    }
  };
  const copyFingerprint = async () => {
    try {
      const success = await Clipboard.setStringAsync(fingerprint);
      setCopied(success !== false);
      setError(success === false ? 'copy_failed' : null);
    } catch {
      setError('copy_failed');
    }
  };
  const button = (action, variant = 'secondary', disabled = false, parameters) => (
    <AppButton label={copy(action)} themeColors={themeColors} variant={variant} fullWidth
      loading={pending === action} disabled={!!pending || disabled} onPress={() => perform(action, parameters)} />
  );

  const valid = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/.test(target);
  const changeId = text => {
    const normalized = text.toUpperCase().trim().replace(/[–—]/g, '-');
    setId(normalized.replace(/^([A-HJ-NP-Z2-9]{4})([A-HJ-NP-Z2-9]{1,4})$/, '$1-$2'));
    if (status) clearReview();
    setError(null);
  };
  const openAccount = publicId => {
    changeId(publicId);
    perform('status', {}, publicId);
  };
  const page = {
    data: view?.data, copy, themeColors, lang, busy: !!pending,
    onPrevious: view?.previous ? () => setView(view.previous) : null,
    onLoad: cursor => perform(view.action, { cursor }),
    onClose: () => setView(null),
  };

  return <>
    <SettingsGroup title={copy(ticket ? 'search' : 'key')} themeColors={themeColors}>
      <View style={{ padding: 16, gap: 10 }}>
        {ticket ? <>
          <TextInput accessibilityLabel={copy('target')} style={[styles.input, { marginBottom: 0 }]}
            value={id} editable={!busy && pending !== 'status'} autoCapitalize="characters" autoCorrect={false}
            autoComplete="off" maxLength={16} placeholder={copy('target')} placeholderTextColor={themeColors.textColor2}
            onChangeText={changeId} onSubmitEditing={() => valid && perform('status')} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <AppButton label={copy('status')} themeColors={themeColors} style={{ flexGrow: 1 }}
              loading={pending === 'status'} disabled={busy || !valid} onPress={() => perform('status')} />
            <AppButton label={copy(id ? 'clear' : 'own_id')} variant="secondary" themeColors={themeColors}
              disabled={busy || pending === 'status'} onPress={() => changeId(id ? '' : ownId)} />
          </View>
        </> : stage === 'active' ? button('unlock', 'primary') : fingerprint ? <>
          <Text style={styles.infoText}>{copy('activate')}</Text>
          <Text selectable style={[styles.infoTitle, { fontSize: 14, userSelect: 'text', overflowWrap: 'anywhere' }]}>
            {fingerprint}
          </Text>
          <AppButton label={copied ? t('common.copied', lang) : copy('copy_fingerprint')} themeColors={themeColors}
            fullWidth onPress={copyFingerprint} />
        </> : stage === 'setup' ? button('register', 'primary') : <>
          <Text style={styles.infoText}>{copy('pending')}</Text>
          {button('confirmKey', 'primary')}
        </>}
        {error && <Text accessibilityRole="alert" style={styles.errorText}>{copy(error)}</Text>}
        {Platform.OS !== 'web' && (error === 'passkey_configuration' || (Platform.OS === 'ios' && error === 'passkey_request')) &&
          <AppButton label={copy('browser')} themeColors={themeColors} variant="secondary" fullWidth onPress={onOpenSite} />}
      </View>
      {stage !== 'setup' && !fingerprint && !setupErrors.includes(error)
        && (!ticket || chooseKey || pickerErrors.includes(error)) &&
        <SettingsRow label={copy('choose_key')} desc={copy('choose_key_hint')}
          themeColors={themeColors} showCaret={false} accessibilityRole="switch" disabled={!!pending}
          accessibilityState={{ checked: chooseKey }} aria-checked={chooseKey} rightContentPointerEvents="none"
          onPress={() => setChooseKey(value => !value)}
          rightContent={<AppSwitch value={chooseKey} themeColors={themeColors} interactive={false} />} />}
    </SettingsGroup>
    {ticket && <SettingsGroup themeColors={themeColors}>
      <View style={{ padding: 12, flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {sections.map(action => {
          const selected = view?.action === action;
          const refresh = selected && refreshLabels[action] ? copy(refreshLabels[action]) : undefined;
          const label = action === 'systemSettings' && Platform.OS === 'ios' ? copy('system_ios') : copy(action);
          return <AppButton key={action} label={label} accessibilityLabel={refresh} tooltip={refresh}
            themeColors={themeColors} style={{ flexGrow: 1 }} variant={selected ? 'tinted' : 'secondary'}
            disabled={busy} loading={pending === action} aria-expanded={selected}
            onPress={() => perform(action, {}, action === 'systemSettings' ? null : target)} />;
        })}
      </View>
    </SettingsGroup>}
    {settings && <View style={view?.action !== 'systemSettings' && { display: 'none' }}>
      <SystemControls {...{ copy, themeColors, lang, pending, onOpenSite, settings, setSettings }} error={systemError}
        onAction={(action, parameters, summary) => perform(action, parameters, null, summary)} />
    </View>}
    {view?.action === 'audit' && <OwnerAudit {...page} />}
    {view?.action === 'members' && <PremiumMembers {...page} onOpen={openAccount} />}
    {view?.action === 'metrics' && <PremiumMetrics data={view.data} button={button} copy={copy} themeColors={themeColors}
      busy={!!pending} lang={lang} />}
    {view?.action === 'avatarReports' && <AvatarReports data={view.data} copy={copy} themeColors={themeColors}
      busy={!!pending} onOpen={openAccount} />}
    {ticket && status && app.options.projectId === FIREBASE_DEVELOPMENT_PROJECT_ID &&
      button('resetAssistant', 'dangerSoft')}
    {status && <AccessControls key={status.publicId} status={status} ownId={ownId} busy={!!pending}
      onDiagnostics={() => perform('diagnostics', {}, status.publicId)} loadingDiagnostics={pending === 'diagnostics'}
      copy={copy} lang={lang} themeColors={themeColors} button={button} />}
  </>;
}
