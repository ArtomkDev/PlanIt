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

const ownerOrigin = app.options.projectId === FIREBASE_DEVELOPMENT_PROJECT_ID
  ? 'https://planitflow-dev.firebaseapp.com' : WEB_APP_URL;
const setupErrors = ['unsupported', 'passkey_build', 'passkey_configuration', 'app_check'];
const pickerErrors = ['verification', 'wrong_key', 'passkey_missing', 'passkey_timeout', 'passkey_interrupted', 'passkey_request'];
const errors = [...pickerErrors, ...setupErrors, 'not_found', 'review_required', 'too_many_requests', 'premium_duration'];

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
  const [metrics, setMetrics] = useState(null);
  const [auditPages, setAuditPages] = useState([]);
  const [memberPages, setMemberPages] = useState([]);
  const [avatarReports, setAvatarReports] = useState(null);
  const [ticket, setTicket] = useState(null);
  const [id, setId] = useState('');
  const [status, setStatus] = useState(null);
  const [pending, setPending] = useState(null);
  const [error, setError] = useState(null);
  const [fingerprint, setFingerprint] = useState(null);
  const [chooseKey, setChooseKey] = useState(false);
  const [copied, setCopied] = useState(false);
  const request = useRef(null);
  const styles = getAccountFormStyles(themeColors);
  const target = id.trim().toUpperCase();

  const clearAccess = () => {
    setMetrics(null);
    setAuditPages([]);
    setMemberPages([]);
    setAvatarReports(null);
    setTicket(null);
    setStatus(null);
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
      setStatus(null);
      setError('review_required');
    }, Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [status]);

  const perform = async (action, parameters = {}, publicId = target) => {
    if (request.current) return;
    const controller = new AbortController();
    const operation = { controller, prompting: false, backgrounded: false };
    request.current = operation;
    setPending(action);
    setError(null);
    const timer = setTimeout(() => controller.abort(), 120000);
    try {
      if (stage === 'active' && !['unlock', 'status', 'metrics', 'members', 'avatarReports', 'audit'].includes(action)) {
        const replacing = action === 'setPremium' && !!status.premiumUntil;
        const confirmed = await dialog.confirm({
          title: copy('confirm_' + action, { id: publicId, count: parameters.days ?? parameters.count }),
          message: action === 'setLimits' ? copy('limits_summary', parameters) : copy(action === 'restrict' ? 'scope' : replacing ? 'replace_warning' : 'verification_hint'),
          confirmLabel: copy(action),
          destructive: replacing || ['restrict', 'revoke', 'removeBonus', 'removePremium', 'removeAvatar', 'blockAvatar'].includes(action),
        });
        if (!confirmed || controller.signal.aborted) return;
      }
      if (Date.now() >= session.expiresAt) return session.expire();
      const { authorizeAccountAction, lockOwnerSession } = require('../../../../services/ownerAccessService');
      const result = await authorizeAccountAction(uid, action, publicId, controller.signal, {
        chooseKey, ticket, parameters,
        onPrompt: visible => { operation.prompting = visible; },
      });
      if (controller.signal.aborted || AppState.currentState === 'background') {
        if (result.ticket) lockOwnerSession(uid, result.ticket);
        if (request.current === operation) clearAccess();
        return;
      }
      if (result.ticket) setTicket(result.ticket);
      else if (result.metrics) setMetrics(result.metrics);
      else if (result.audit) setAuditPages(pages => parameters.cursor ? [...pages, result.audit] : [result.audit]);
      else if (result.members) setMemberPages(pages => parameters.cursor ? [...pages, result.members] : [result.members]);
      else if (result.avatarReports) setAvatarReports(result.avatarReports);
      else if (result.updated) setMetrics(previous => ({ ...previous, limits: {
        free: parameters.free, premium: parameters.premium,
      }, dailyLimitMicros: parameters.dailyLimitMicros }));
      else if (result.registered) onRegistered();
      else if (result.fingerprint) setFingerprint(result.fingerprint);
      else { setMemberPages([]); setStatus(result.status); }
    } catch (failure) {
      if (request.current !== operation) return;
      if (failure.message === 'recent_sign_in') return session.expire();
      if (operation.backgrounded || ['locked', 'verification', 'forbidden', 'account_changed'].includes(failure.message)) {
        clearAccess();
      } else setStatus(null);
      setError(errors.includes(failure.message) ? failure.message
        : failure.name === 'NotAllowedError' ? 'verification' : 'unavailable');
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
    setStatus(null);
    setError(null);
  };
  const openAccount = publicId => {
    changeId(publicId);
    perform('status', {}, publicId);
  };

  return <>
    <SettingsGroup title={copy(ticket ? 'search' : 'key')} themeColors={themeColors}>
      <View style={{ padding: 16, gap: 10 }}>
        {ticket ? <>
          <TextInput accessibilityLabel={copy('target')} style={[styles.input, { marginBottom: 0 }]}
            value={id} editable={!pending} autoCapitalize="characters" autoCorrect={false}
            autoComplete="off" maxLength={16} placeholder={copy('target')} placeholderTextColor={themeColors.textColor2}
            onChangeText={changeId} onSubmitEditing={() => valid && perform('status')} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <AppButton label={copy('status')} themeColors={themeColors} style={{ flexGrow: 1 }}
              loading={pending === 'status'} disabled={!!pending || !valid} onPress={() => perform('status')} />
            <AppButton label={copy(id ? 'clear' : 'own_id')} variant="secondary" themeColors={themeColors}
              disabled={!!pending} onPress={() => changeId(id ? '' : ownId)} />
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
    {ticket && <OwnerAudit data={auditPages.at(-1)} copy={copy} themeColors={themeColors} lang={lang}
      busy={!!pending} loading={pending === 'audit'}
      onPrevious={auditPages.length > 1 ? () => setAuditPages(pages => pages.slice(0, -1)) : null}
      onLoad={cursor => perform('audit', { cursor })} onClose={() => setAuditPages([])} />}
    {ticket && <PremiumMembers data={memberPages.at(-1)} copy={copy} themeColors={themeColors} lang={lang}
      busy={!!pending} loading={pending === 'members'} onOpen={openAccount}
      onPrevious={memberPages.length > 1 ? () => setMemberPages(pages => pages.slice(0, -1)) : null}
      onLoad={cursor => perform('members', { cursor })} onClose={() => setMemberPages([])} />}
    {ticket && <PremiumMetrics data={metrics} button={button} copy={copy} themeColors={themeColors}
      busy={!!pending} lang={lang} />}
    {ticket && <AvatarReports data={avatarReports} button={button} copy={copy} themeColors={themeColors}
      busy={!!pending} onOpen={openAccount} />}
    {ticket && status && app.options.projectId === FIREBASE_DEVELOPMENT_PROJECT_ID &&
      button('resetAssistant', 'dangerSoft')}
    {status && <AccessControls key={status.publicId} status={status} ownId={ownId} busy={!!pending}
      copy={copy} lang={lang} themeColors={themeColors} button={button} />}
  </>;
}
